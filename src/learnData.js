/*
 * learnData — backend data layer for LearnModule.
 *
 *  - Catalog (sections, groups, tracks, lesson titles, glossary): one RPC, kept in localStorage and
 *    served stale-while-revalidate. Parsed and indexed once per page load, not once per mount.
 *  - Lesson bodies (blocks + quiz): memory first, then IndexedDB, then network. An older saved copy is
 *    shown straight away and swapped when the new version arrives. Neighbouring lessons are fetched
 *    together in one request, so moving through a track does not wait on the network.
 *
 * Public content only: uses the anon key. All writes happen server-side with the service role.
 */
import { useCallback, useEffect, useState } from "react";

/* ── Config: the same project App.jsx uses ───────────────────────────────── */
const API = {
    url: String(import.meta.env.VITE_SUPABASE_URL || "").replace(/\/+$/, ""),
    anonKey: import.meta.env.VITE_SUPABASE_ANON_KEY,
};
export function configureLearnApi({ url, anonKey }) {
    if (url) API.url = String(url).replace(/\/+$/, "");
    if (anonKey) API.anonKey = anonKey;
}

const CATALOG_LS_KEY = "te_learn_catalog_v1";
const RECHECK_MS = 5 * 60 * 1000;      // reopening the tab within this window does not refetch the catalog
/* Sections whose tracks are grouped into levels (the level is shown on each lesson). */
const LEVELED_SECTIONS = new Set(["tech", "fno"]);

/* ── Transport ───────────────────────────────────────────────────────────── */
async function sb(path, { method = "GET", body } = {}) {
    const res = await fetch(`${API.url}/rest/v1/${path}`, {
        method,
        headers: { apikey: API.anonKey, Authorization: `Bearer ${API.anonKey}`, "Content-Type": "application/json", Accept: "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`Learn API ${res.status}`);
    return res.json();
}

/* ── Raw catalog → indexed structures ────────────────────────────────────── */
export function buildCatalog(raw) {
    const sections = raw.sections || [];
    const rawGroups = raw.groups || [];
    const secOrder = new Map(sections.map((s, i) => [s.id, i]));
    const groupById = new Map(rawGroups.map(g => [g.id, g]));

    const TRACKS = [...raw.tracks].sort((a, b) => (secOrder.get(a.sectionId) ?? 99) - (secOrder.get(b.sectionId) ?? 99));
    const trackSection = Object.fromEntries(TRACKS.map(t => [t.id, t.sectionId]));
    const sectionOf = (trackId) => trackSection[trackId] || "course";

    const LESSONS = [];
    const LESSON_INDEX = {};
    const built = TRACKS.map(tr => {
        const lessons = (tr.lessons || []).map(l => {
            const full = { ...l, trackId: tr.id, trackTitle: tr.title, sectionId: tr.sectionId };
            LESSON_INDEX[l.id] = LESSONS.length;
            LESSONS.push(full);
            return full;
        });
        return { ...tr, lessons };
    });

    const SECTIONS = {};
    sections.forEach(s => {
        const own = built.filter(t => t.sectionId === s.id && t.lessons.length);
        const gs = rawGroups.filter(g => g.sectionId === s.id)
            .map(g => ({ ...g, tracks: own.filter(t => t.groupId === g.id) }))
            .filter(g => g.tracks.length);
        // Tracks with no group are listed after the grouped ones.
        const loose = own.filter(t => !t.groupId || !groupById.has(t.groupId));
        const groups = gs.length ? (loose.length ? [...gs, { id: `${s.id}-more`, title: "More", tracks: loose }] : gs) : null;
        const tracks = groups ? groups.flatMap(g => g.tracks) : own;
        SECTIONS[s.id] = {
            id: s.id, title: s.title, foot: s.footer, tracks, groups,
            lessons: tracks.flatMap(t => t.lessons),
            sub: (n) => String(s.subtitle || "").replace("{n}", n),
        };
    });

    const LEVEL_OF = {};
    built.forEach(t => { if (LEVELED_SECTIONS.has(t.sectionId) && groupById.has(t.groupId)) LEVEL_OF[t.id] = groupById.get(t.groupId).title; });

    const ALL_TERMS = (raw.glossary || []).map(g => ({ term: g.term, def: g.def, kind: g.kind }))
        .sort((a, b) => a.term.localeCompare(b.term));

    return {
        version: raw.version, LESSONS, LESSON_INDEX, SECTIONS, LEVEL_OF, ALL_TERMS, sectionOf,
        SECTION_IDS: sections.map(s => s.id).filter(id => SECTIONS[id].lessons.length),
    };
}

/* ── Catalog store: shared by every mount ────────────────────────────────── */
let store = null;                       // { raw, catalog, status }
let checkedAt = 0;
let catalogInflight = null;
const catalogSubs = new Set();

function readCachedCatalog() {
    try {
        const c = JSON.parse(localStorage.getItem(CATALOG_LS_KEY) || "null");
        return c && Array.isArray(c.tracks) && Array.isArray(c.sections) ? c : null;
    } catch { return null; }
}
function getStore() {
    if (!store) {
        const raw = readCachedCatalog();
        let catalog = null;
        try { catalog = raw ? buildCatalog(raw) : null; } catch { /* unreadable copy: fetch a fresh one */ }
        store = { catalog, status: catalog ? "ready" : "loading" };
    }
    return store;
}
function setStore(next) {
    store = next;
    catalogSubs.forEach(fn => fn());
}

export function refreshCatalog(force = false) {
    const cur = getStore();
    if (catalogInflight) return catalogInflight;
    if (!force && cur.catalog && Date.now() - checkedAt < RECHECK_MS) return Promise.resolve(cur.catalog);
    if (cur.status === "error") setStore({ catalog: null, status: "loading" });
    catalogInflight = sb("rpc/lrn_get_catalog", { method: "POST", body: {} })
        .then(fresh => {
            checkedAt = Date.now();
            const have = getStore().catalog;
            if (have && have.version === fresh.version) return have;
            const catalog = buildCatalog(fresh);
            try { localStorage.setItem(CATALOG_LS_KEY, JSON.stringify(fresh)); } catch { /* quota or private mode */ }
            setStore({ catalog, status: "ready" });
            return catalog;
        })
        .catch(() => {
            // Offline or a server error: keep what we have, otherwise show the retry screen.
            const have = getStore().catalog;
            if (!have) setStore({ catalog: null, status: "error" });
            return have;
        })
        .finally(() => { catalogInflight = null; });
    return catalogInflight;
}

export function useLearnCatalog() {
    const [, tick] = useState(0);
    useEffect(() => {
        const fn = () => tick(n => n + 1);
        catalogSubs.add(fn);
        fn();                           // pick up anything that landed between render and this effect
        refreshCatalog();
        return () => { catalogSubs.delete(fn); };
    }, []);
    const reload = useCallback(() => { refreshCatalog(true); }, []);
    const s = getStore();
    return { catalog: s.catalog, status: s.status, reload };
}

/* ── Lesson bodies ───────────────────────────────────────────────────────── */
const NOT_FOUND = "LESSON_NOT_FOUND";
const bodies = new Map();               // id → { version, data: { blocks, quiz } }
const inflight = new Map();             // id → promise
const bodySubs = new Map();             // id → Set(fn)

/* version null means "fetched this session before the catalog told us its version", which is current. */
const isCurrent = (id, version) => { const e = bodies.get(id); return !!e && (e.version === null || e.version === version); };
const notify = (id) => { const s = bodySubs.get(id); if (s) s.forEach(fn => fn()); };

/* IndexedDB copy, so lessons already read open instantly after a reload and work offline. */
let dbPromise = null;
function openDb() {
    if (!dbPromise) {
        dbPromise = new Promise((resolve) => {
            try {
                const req = indexedDB.open("te_learn", 1);
                req.onupgradeneeded = () => { req.result.createObjectStore("bodies", { keyPath: "id" }); };
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => resolve(null);
                req.onblocked = () => resolve(null);
            } catch { resolve(null); }
        });
    }
    return dbPromise;
}
let hydration = null;
function hydrate() {
    if (!hydration) {
        const read = openDb().then(db => db && new Promise((resolve) => {
            try {
                const req = db.transaction("bodies").objectStore("bodies").getAll();
                req.onsuccess = () => {
                    (req.result || []).forEach(r => {
                        if (r && r.data && !bodies.has(r.id)) { bodies.set(r.id, { version: r.version, data: r.data }); notify(r.id); }
                    });
                    resolve();
                };
                req.onerror = () => resolve();
            } catch { resolve(); }
        }));
        // A slow disk must never hold up the network request.
        hydration = Promise.race([read, new Promise(r => setTimeout(r, 120))]);
    }
    return hydration;
}
function persist(records) {
    openDb().then(db => {
        if (!db) return;
        try {
            const os = db.transaction("bodies", "readwrite").objectStore("bodies");
            records.forEach(r => os.put(r));
        } catch { /* storage full or closed: memory copy still works */ }
    });
}

function loadBodies(ids, version) {
    const want = ids.filter(id => id && !isCurrent(id, version) && !inflight.has(id));
    if (want.length) {
        const filter = want.length === 1
            ? `eq.${encodeURIComponent(want[0])}`
            : `in.(${encodeURIComponent(want.map(id => `"${id}"`).join(","))})`;
        const req = sb(`lrn_lessons?id=${filter}&select=id,blocks,quiz`).then(rows => {
            const known = version ?? getStore().catalog?.version ?? null;
            rows.forEach(r => bodies.set(r.id, { version: version ?? null, data: { blocks: r.blocks || [], quiz: r.quiz || [] } }));
            if (known !== null) persist(rows.map(r => ({ id: r.id, version: known, data: bodies.get(r.id).data })));
            return new Set(rows.map(r => r.id));
        });
        want.forEach(id => {
            const p = req.then(got => { if (!got.has(id)) throw new Error(NOT_FOUND); notify(id); })
                .finally(() => { inflight.delete(id); });
            p.catch(() => { /* reported by whoever is waiting for this lesson */ });
            inflight.set(id, p);
        });
    }
}

const saveData = () => { try { return !!navigator.connection?.saveData; } catch { return false; } };

/* Best effort. Several ids go out as one request. */
export function prefetchLessonBodies(ids, version) {
    if (saveData()) return;
    hydrate().then(() => loadBodies(ids, version));
}

/* Returns { status: "loading" | "ready" | "error", data, notFound, retry }. Saved bodies render synchronously. */
export function useLessonBody(id, version) {
    const [, tick] = useState(0);
    const [err, setErr] = useState(null);      // { id, notFound }
    const [attempt, setAttempt] = useState(0);
    const entry = bodies.get(id);

    useEffect(() => {
        let alive = true;
        const fn = () => { if (alive) tick(n => n + 1); };
        if (!bodySubs.has(id)) bodySubs.set(id, new Set());
        bodySubs.get(id).add(fn);
        if (bodies.get(id) !== entry) fn();
        if (!isCurrent(id, version)) {
            hydrate().then(() => {
                if (!alive || isCurrent(id, version)) return undefined;
                loadBodies([id], version);
                return inflight.get(id);
            }).catch(e => { if (alive) setErr({ id, notFound: e.message === NOT_FOUND }); });
        }
        return () => { alive = false; bodySubs.get(id)?.delete(fn); };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [id, version, attempt]);

    const retry = useCallback(() => { setErr(null); setAttempt(a => a + 1); }, []);
    if (entry) return { status: "ready", data: entry.data, retry };
    if (err && err.id === id) return { status: "error", notFound: err.notFound, retry };
    return { status: "loading", retry };
}

/* ── Warm-up: call on hover of the Learn tab ─────────────────────────────── */
export function prefetchLearn(lessonId) {
    hydrate();
    refreshCatalog();
    // From a direct link the lesson id is already known, so do not wait for the catalog.
    if (lessonId) hydrate().then(() => { if (!bodies.has(lessonId)) loadBodies([lessonId], null); });
}

/* ── Explained terms (lrn_terms) ─────────────────────────────────────────────
   The index (names, one-line definitions) is one small request. Each page's text is fetched on hover or
   on opening, several at a time, and kept in IndexedDB under its updated_at, like lesson bodies. ── */
const TERMS_ID = "__terms_index__";
let terms = { list: null, status: "idle" };      // idle | loading | ready | error
let termsCheckedAt = 0;
let termsInflight = null;
const termSubs = new Set();
function setTerms(next) { terms = next; termSubs.forEach(fn => fn()); }

export function loadTerms(force = false) {
    if (termsInflight) return termsInflight;
    if (!force && terms.list && Date.now() - termsCheckedAt < RECHECK_MS) return Promise.resolve();
    if (!terms.list) setTerms({ list: null, status: "loading" });
    const req = sb("lrn_terms?select=slug,term,aka,category,short,rev:updated_at,group:body->>group,also:body->also&order=sort");
    hydrate().then(() => {
        const saved = bodies.get(TERMS_ID);
        if (saved && !terms.list) setTerms({ list: saved.data, status: "ready" });
    });
    termsInflight = req.then(rows => {
        termsCheckedAt = Date.now();
        const list = rows.map(r => ({ ...r, aka: r.aka || [], also: r.also || [] }));
        if (terms.list && JSON.stringify(terms.list) === JSON.stringify(list)) return;
        persist([{ id: TERMS_ID, version: 0, data: list }]);
        setTerms({ list, status: "ready" });
    }).catch(() => { if (!terms.list) setTerms({ list: null, status: "error" }); })
        .finally(() => { termsInflight = null; });
    return termsInflight;
}
export function useTerms() {
    const [, tick] = useState(0);
    useEffect(() => {
        const fn = () => tick(n => n + 1);
        termSubs.add(fn);
        fn();
        return () => { termSubs.delete(fn); };
    }, []);
    return terms;
}

const termKey = (slug) => `term:${slug}`;
function loadTermBodies(slugs) {
    const revOf = new Map((terms.list || []).map(t => [t.slug, t.rev]));
    const want = [...new Set(slugs)].filter(s => s && !isCurrent(termKey(s), revOf.get(s)) && !inflight.has(termKey(s))).slice(0, 30);
    if (!want.length) return;
    const req = sb(`lrn_terms?slug=in.(${encodeURIComponent(want.map(s => `"${s}"`).join(","))})&select=slug,rev:updated_at,body`).then(rows => {
        const recs = rows.map(r => ({ id: termKey(r.slug), version: r.rev, data: r.body || {} }));
        recs.forEach(r => bodies.set(r.id, { version: r.version, data: r.data }));
        persist(recs);
        return new Set(rows.map(r => r.slug));
    });
    want.forEach(s => {
        const k = termKey(s);
        const p = req.then(got => { if (!got.has(s)) throw new Error(NOT_FOUND); notify(k); }).finally(() => { inflight.delete(k); });
        p.catch(() => { /* reported by whoever is waiting for this page */ });
        inflight.set(k, p);
    });
}
export function prefetchTerms(slugs) { if (!saveData()) hydrate().then(() => loadTermBodies(slugs)); }

/* { status, data, retry } for one term's text. A saved copy renders at once; an outdated one is replaced quietly. */
export function useTermBody(slug, rev) {
    const [, tick] = useState(0);
    const [failed, setFailed] = useState(null);
    const [attempt, setAttempt] = useState(0);
    const k = slug ? termKey(slug) : null;
    const entry = k ? bodies.get(k) : null;
    useEffect(() => {
        if (!k) return undefined;
        let alive = true;
        const fn = () => { if (alive) tick(n => n + 1); };
        if (!bodySubs.has(k)) bodySubs.set(k, new Set());
        bodySubs.get(k).add(fn);
        if (bodies.get(k) !== entry) fn();
        if (!isCurrent(k, rev)) {
            hydrate().then(() => {
                if (!alive || isCurrent(k, rev)) return undefined;
                loadTermBodies([slug]);
                return inflight.get(k);
            }).catch(() => { if (alive) setFailed(k); });
        }
        return () => { alive = false; bodySubs.get(k)?.delete(fn); };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [k, rev, attempt]);
    const retry = useCallback(() => { setFailed(null); setAttempt(a => a + 1); }, []);
    return { status: entry ? "ready" : failed === k && k ? "error" : "loading", data: entry ? entry.data : null, retry };
}
