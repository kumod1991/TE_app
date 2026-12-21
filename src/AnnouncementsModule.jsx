import { useState, useEffect, useCallback, useRef, useMemo, useContext, memo } from "react";
import { OpenTickerContext, openTickerFromEvent } from "./StockDashboard";

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;
const ANNOUNCEMENTS_SELECT = "seq_id,symbol,company_name,category,announcement_text,announcement_datetime,attachment_url,industry,tags,priority";

// ═════════════════════════════════════════════════════════════════════════════
//  Theme tokens (same scheme as the Screener and Ownership modules)
// ═════════════════════════════════════════════════════════════════════════════

function isDarkBg(hex) {
    const h = String(hex || "").replace("#", "");
    if (h.length < 6) return false;
    const [r, g, b] = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16));
    return (0.299 * r + 0.587 * g + 0.114 * b) < 128;
}

function makeTokens(T) {
    const dark = isDarkBg(T?.bg);
    return {
        dark,
        bg: T?.bg || (dark ? "#060d1a" : "#f2f2f0"),
        card: T?.card || T?.surface || (dark ? "#0f1a2b" : "#ffffff"),
        border: T?.border || (dark ? "#1e293b" : "#e3e1da"),
        borderStrong: T?.borderStrong || (dark ? "#2d3f55" : "#c7c3b6"),
        text: T?.text || (dark ? "#e2eaf4" : "#12161f"),
        sub: T?.subtext || (dark ? "#9aa8bf" : "#5c6270"),
        muted: T?.muted || (dark ? "#7d93ab" : "#6b6d66"),
        accent: dark ? "#7aa2f7" : (T?.accent || "#1e3a63"),
        accentInk: dark ? "#0b1120" : "#ffffff",
        pos: T?.posText || T?.pos || (dark ? "#34d399" : "#0d7a5f"),
        neg: T?.negText || T?.neg || (dark ? "#fb7185" : "#b0273e"),
        amber: T?.amber || (dark ? "#f59e0b" : "#b4650a"),
        mono: "'IBM Plex Mono', ui-monospace, monospace",
        sans: "'IBM Plex Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
    };
}

const hueColor = (tk, hue, a = 1) => (hue == null
    ? (tk.dark ? `rgba(154,168,191,${a})` : `rgba(92,98,112,${a})`)
    : `hsla(${hue}, ${tk.dark ? 70 : 58}%, ${tk.dark ? 68 : 40}%, ${a})`);

// ─── Icons ───────────────────────────────────────────────────────────────────
const sv = (d, size = 16, w = 2) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>
);
const IC = {
    search: sv(<><circle cx="11" cy="11" r="7.5" /><line x1="20.5" y1="20.5" x2="16.4" y2="16.4" /></>, 16, 2.2),
    x: sv(<><line x1="6" y1="6" x2="18" y2="18" /><line x1="18" y1="6" x2="6" y2="18" /></>, 12, 2.6),
    clock: sv(<><circle cx="12" cy="12" r="9" /><polyline points="12 7 12 12 15.5 14" /></>, 14),
    pdf: sv(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="9" y1="15" x2="15" y2="15" /></>, 14),
    ext: sv(<><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" /><polyline points="15 3 21 3 21 9" /><line x1="10" y1="14" x2="21" y2="3" /></>, 13),
    chev: sv(<polyline points="6 9 12 15 18 9" />, 15),
    arrow: sv(<><line x1="5" y1="12" x2="19" y2="12" /><polyline points="13 6 19 12 13 18" /></>, 13),
    plus: sv(<><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></>, 13, 2.4),
    edit: sv(<><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></>, 11),
    refresh: sv(<><path d="M21 12a9 9 0 1 1-3-6.7" /><polyline points="21 3 21 9 15 9" /></>, 14),
    filter: sv(<path d="M3 4h18l-7 8.5V19l-4 2v-8.5z" />, 13),
    // kind icons
    chart: sv(<><path d="M3 3v18h18" /><path d="M7 15l4-4 3 3 5-6" /></>),
    users: sv(<><path d="M17 21v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2" /><circle cx="10" cy="7" r="4" /><path d="M21 21v-2a4 4 0 0 0-3-3.9" /></>),
    coin: sv(<><circle cx="12" cy="12" r="9" /><path d="M9 8h6M9 12h6M12 12c2.5 0 3 4-1 4" /></>),
    brief: sv(<><rect x="3" y="7" width="18" height="13" rx="2" /><path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2" /></>),
    merge: sv(<><circle cx="6" cy="6" r="2.5" /><circle cx="6" cy="18" r="2.5" /><circle cx="18" cy="12" r="2.5" /><path d="M6 8.5v7M8.3 7l7.4 4M8.3 17l7.4-4" /></>),
    user: sv(<><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></>),
    mic: sv(<><rect x="9" y="2" width="6" height="12" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v4" /></>),
    lock: sv(<><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></>),
    layers: sv(<><polygon points="12 2 2 7 12 12 22 7 12 2" /><polyline points="2 17 12 22 22 17" /><polyline points="2 12 12 17 22 12" /></>),
    doc: sv(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="8" y1="13" x2="16" y2="13" /><line x1="8" y1="17" x2="13" y2="17" /></>),
};

// ─── Filing kinds — derived from category text, then the AI tags ─────────────
const KINDS = [
    { id: "results", label: "Results", hue: 158, icon: "chart", re: /financial result|quarterly result|annual result|audited|unaudited|\bresults?\b/i },
    { id: "deal", label: "M&A", hue: 22, icon: "merge", re: /acqui|merger|amalgamat|demerger|scheme of arrangement|takeover|divest/i },
    { id: "order", label: "Orders", hue: 266, icon: "brief", re: /\border|contract|award|bagg|letter of (intent|award)/i },
    { id: "dividend", label: "Dividend", hue: 40, icon: "coin", re: /dividend|record date|book closure/i },
    { id: "capital", label: "Capital", hue: 196, icon: "layers", re: /allotment|preferential|\bqip\b|rights issue|buy-?back|warrant|esop|esos|split|bonus|fund rais/i },
    { id: "people", label: "Management", hue: 330, icon: "user", re: /resign|appoint|cessation|re-?designat|director|\bceo\b|\bcfo\b|auditor|key managerial|company secretary/i },
    { id: "investor", label: "Investor meet", hue: 214, icon: "mic", re: /investor|analyst|conference call|earnings call|con-?call|presentation|transcript/i },
    { id: "board", label: "Board meeting", hue: 238, icon: "users", re: /board meeting|outcome of board|meeting of the board/i },
    { id: "window", label: "Trading window", hue: 0, icon: "lock", re: /trading window|insider|\bsast\b|pledge|encumbr/i },
];
const OTHER_KIND = { id: "other", label: "Other filings", hue: null, icon: "doc" };
const TAG_TO_KIND = { "M&A": "deal", ORDER_FLOW: "order", MANAGEMENT_CHANGE: "people", INVESTOR_ACTIVITY: "investor", BOARD_MEETING: "board", INSIDER_WINDOW: "window" };
const KIND_BY_ID = Object.fromEntries([...KINDS, OTHER_KIND].map(k => [k.id, k]));

const TAG_META = {
    "M&A": { label: "M&A", hue: 22 },
    BOARD_MEETING: { label: "Board meeting", hue: 238 },
    MANAGEMENT_CHANGE: { label: "Management", hue: 330 },
    INVESTOR_ACTIVITY: { label: "Investor activity", hue: 214 },
    ORDER_FLOW: { label: "Order flow", hue: 266 },
    INSIDER_WINDOW: { label: "Trading window", hue: 0 },
    GENERAL_UPDATE: { label: "Update", hue: null },
};

function parseTags(raw) {
    try {
        const t = typeof raw === "string" ? JSON.parse(raw) : (raw || []);
        return Array.isArray(t) ? t.filter(x => typeof x === "string" && x !== "OTHER") : [];
    } catch { return []; }
}

function kindOf(item) {
    const cat = item.category || "";
    for (const k of KINDS) if (k.re.test(cat)) return k;
    for (const t of parseTags(item.tags)) if (TAG_TO_KIND[t]) return KIND_BY_ID[TAG_TO_KIND[t]];
    const head = String(item.announcement_text || "").slice(0, 220);
    for (const k of KINDS) if (k.re.test(head)) return k;
    return OTHER_KIND;
}

const titleCase = s => {
    const t = String(s || "").trim();
    if (!t || /[a-z]/.test(t)) return t;
    return t.toLowerCase().replace(/(^|[\s(/&.-])([a-z])/g, (_, p, c) => p + c.toUpperCase())
        .replace(/\b(Ltd|Pvt|Llp)\b/g, m => m)
        .replace(/\b(Ii|Iii|Iv)\b/g, m => m.toUpperCase());
};

function dayKey(d) { return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; }

function groupByDay(items) {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const yest = new Date(today); yest.setDate(yest.getDate() - 1);
    const out = [];
    const idx = new Map();
    for (const item of items) {
        const d = new Date(item.announcement_datetime);
        if (Number.isNaN(d.getTime())) continue;
        const k = dayKey(d);
        if (!idx.has(k)) {
            const d0 = new Date(d); d0.setHours(0, 0, 0, 0);
            const label = d0.getTime() === today.getTime() ? "Today"
                : d0.getTime() === yest.getTime() ? "Yesterday"
                    : d0.toLocaleDateString("en-IN", { weekday: "long" });
            const sub = d0.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
            idx.set(k, out.length);
            out.push({ key: k, label, sub, isToday: label === "Today", items: [] });
        }
        out[idx.get(k)].items.push(item);
    }
    return out;
}

function formatTime(dt) {
    if (!dt) return "";
    const d = new Date(dt);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true }).toUpperCase();
}

function agoText(dt, now) {
    const ms = now - new Date(dt).getTime();
    if (!(ms >= 0)) return "";
    const m = Math.floor(ms / 60000);
    if (m < 1) return "just now";
    if (m < 60) return `${m}m ago`;
    const h = Math.floor(m / 60);
    if (h < 24) return `${h}h ago`;
    return "";
}

// ─── Saved-filter modal ──────────────────────────────────────────────────────

const EXAMPLE_QUERIES = [
    "Mergers and de-mergers", "Capacity expansions", "Resignations", "Warnings",
    "Approvals and awards", "Concalls or presentations", "Electric vehicle",
    "Dividend", "QIP", "Buyback",
];

function FilterModal({ existing, onSave, onClose }) {
    const [query, setQuery] = useState(existing || "");
    const inputRef = useRef(null);
    useEffect(() => { inputRef.current?.focus(); }, []);
    useEffect(() => {
        const onKey = e => { if (e.key === "Escape") onClose(); };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [onClose]);
    const ok = !!query.trim();
    return (
        <div className="an-ovl" onClick={onClose}>
            <div className="an-modal" role="dialog" aria-modal="true" aria-labelledby="an-modal-title" onClick={e => e.stopPropagation()}>
                <div className="an-modal-head">
                    <div>
                        <div className="an-eyebrow">Saved filter</div>
                        <h2 id="an-modal-title" className="an-modal-title">{existing ? "Edit filter" : "Track a topic"}</h2>
                        <p className="an-modal-sub">Save a query as a tab. New filings that match show up whenever you open it.</p>
                    </div>
                    <button type="button" className="an-icobtn" aria-label="Close" onClick={onClose}>{IC.x}</button>
                </div>

                <label className="an-label" htmlFor="an-filter-q">Query</label>
                <div className="an-sbox an-sbox-modal">
                    <span className="an-sico">{IC.filter}</span>
                    <input
                        id="an-filter-q" ref={inputRef} value={query}
                        onChange={e => setQuery(e.target.value)}
                        onKeyDown={e => { if (e.key === "Enter" && ok) onSave(query.trim()); }}
                        placeholder="e.g. merger OR acquisition"
                        className="an-input" autoComplete="off" spellCheck={false}
                    />
                </div>

                <div className="an-label" style={{ marginTop: 18 }}>Examples</div>
                <div className="an-chips">
                    {EXAMPLE_QUERIES.map(eq => (
                        <button key={eq} type="button" className={`an-pill${query === eq ? " on" : ""}`} onClick={() => setQuery(eq)}>{eq}</button>
                    ))}
                </div>

                <div className="an-help">
                    <div className="an-label" style={{ marginBottom: 8 }}>Query language</div>
                    <div className="an-help-grid">
                        <code>"scheme of arrangement"</code><span>Exact phrase</span>
                        <code>order OR contract</code><span>Any of the terms</span>
                        <code>results -book -closer</code><span>Exclude words with a minus</span>
                        <code>flag</code><span>Partial words match too (flagship)</span>
                    </div>
                </div>

                <div className="an-modal-foot">
                    <button type="button" className="an-btn" onClick={onClose}>Cancel</button>
                    <button type="button" className="an-btn pri" disabled={!ok} onClick={() => ok && onSave(query.trim())}>
                        {existing ? "Save changes" : "Save & show results"} {IC.arrow}
                    </button>
                </div>
            </div>
        </div>
    );
}

// ═════════════════════════════════════════════════════════════════════════════
//  Data layer (unchanged)
// ═════════════════════════════════════════════════════════════════════════════

// ─── Main Module ─────────────────────────────────────────────────────────────

// ─── PostgREST server-side filter builder ────────────────────────────────────
// Builds the query params object that will be sent to Supabase REST API
// so ALL filtering/searching happens on the database, not in the browser.

const IMPORTANT_TAGS_FILTER = ["M&A", "BOARD_MEETING", "MANAGEMENT_CHANGE", "INVESTOR_ACTIVITY", "ORDER_FLOW"];
const RESULTS_CATEGORY_KEYWORDS = ["Financial Results", "Quarterly Results", "Annual Results", "Unaudited Financial Results", "Audited Financial Results", "Outcome of Board Meeting"];

const PAGE_SIZE = 25;
const MIN_SEARCH_CHARS = 2;
const MAX_SEARCH_CHARS = 60;

/**
 * Sanitise whatever the user typed before it goes anywhere near a PostgREST
 * filter. Commas, brackets, quotes, backslashes and asterisks are grammar
 * inside `or(...)` / `and(...)` groups — a stray one (e.g. "tata, motors" or
 * "L&T (India)") used to produce a 400 "failed to parse logic tree" error,
 * which is one of the reasons search "sometimes" failed.
 */
function cleanSearchTerm(raw) {
    return String(raw || "")
        .replace(/[,()"\\*]/g, " ")
        .replace(/[\u0000-\u001f]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, MAX_SEARCH_CHARS)
        .trim();
}

// Escape ILIKE wildcards so user-typed % or _ are treated literally.
function escapeIlikeLiteral(term) {
    return term.replace(/%/g, "\\%").replace(/_/g, "\\_");
}

/**
 * One OR-group covering every way someone would search for an announcement.
 *
 *  mode "fast" – ticker prefix + company name + category only. These are
 *                short columns, so the query is cheap and almost never hits
 *                the database statement timeout.
 *  mode "full" – "fast" plus a substring match on announcement_text and a
 *                full-text arm on search_vector. This is the arm that can be
 *                slow on a big table, so the UI treats it as an upgrade over
 *                the fast result rather than a hard requirement.
 */
function termSearchGroup(term, mode = "full") {
    const safe = escapeIlikeLiteral(term);
    const identity = `symbol.ilike.${safe}*,company_name.ilike.*${safe}*,category.ilike.*${safe}*`;
    if (mode === "fast") return `or(${identity})`;
    return `or(${identity},announcement_text.ilike.*${safe}*,search_vector.plfts(english).${safe})`;
}

function buildServerParams(activeFilter, customFilters, search, mode = "full") {
    const base = {
        select: ANNOUNCEMENTS_SELECT,
        order: "announcement_datetime.desc",
    };

    // filterPairs: array of [paramKey, paramValue] appended to the URL
    // Multiple pairs AND together in PostgREST.
    const filterPairs = [];

    // ── Tab filters ──
    if (activeFilter === "important") {
        // All "important" rows have priority >= 2 (M&A=12, BOARD_MEETING=4,
        // MANAGEMENT_CHANGE=2, INVESTOR_ACTIVITY=3, ORDER_FLOW=4-5).
        filterPairs.push(["priority", "gte.2"]);

    } else if (activeFilter === "results") {
        const catOr = RESULTS_CATEGORY_KEYWORDS
            .map(k => `category.ilike.*${k}*`)
            .join(",");
        filterPairs.push(["or", `(${catOr})`]);

    } else if (typeof activeFilter === "number") {
        const rawQuery = customFilters[activeFilter] || "";
        if (rawQuery.trim()) {
            const orParts = rawQuery.split(/\s+OR\s+/i).map(s => s.trim()).filter(Boolean);
            const orConditions = orParts.map(part => {
                const words = part.match(/"[^"]+"|\S+/g) || [];
                const andParts = words.map(w => {
                    const exclude = w.startsWith("-");
                    const term = cleanSearchTerm(w.replace(/^-/, "").replace(/^"|"$/g, ""));
                    if (!term) return null;
                    const cols = termSearchGroup(term, "full");
                    return exclude ? `not.${cols}` : cols;
                }).filter(Boolean);
                if (andParts.length === 0) return null;
                return andParts.length === 1 ? andParts[0] : `and(${andParts.join(",")})`;
            }).filter(Boolean);

            if (orConditions.length === 1) {
                filterPairs.push(["and", `(${orConditions[0]})`]);
            } else if (orConditions.length > 1) {
                filterPairs.push(["or", `(${orConditions.join(",")})`]);
            }
        }
    }

    // ── Search box ── ANDed with whatever tab or custom filter is active.
    if (search && search.trim()) {
        filterPairs.push(["and", `(${termSearchGroup(search.trim(), mode)})`]);
    }

    return { ...base, _filterPairs: filterPairs };
}

// ─── Module-level cache (persists across tab navigations) ────────────────────
// Key: stringified {activeFilter, search, customFilter}
// Value: { announcements: [], offset: number, hasMore: boolean }
// Only complete ("full") results are cached, so a degraded result is never
// served as if it were the real thing. Capped (LRU) so long sessions of
// searching can't grow memory without bound.
const announcementsCache = new Map();
const CACHE_MAX_ENTRIES = 40;
const ANNOUNCEMENTS_LS_KEY = "te_announcements_cache_v2";
const ANNOUNCEMENTS_LS_MAX_AGE_MS = 6 * 60 * 60 * 1000;

function getCacheKey(activeFilter, search, customFilters = []) {
    const customFilter = typeof activeFilter === "number" ? (customFilters[activeFilter] || "") : "";
    return JSON.stringify({ activeFilter, q: search || "", customFilter });
}

function isPersistableKey(key) {
    try { return JSON.parse(key).q === ""; } catch { return false; }
}

function readStoredAnnouncementsCache() {
    if (typeof window === "undefined") return;
    try {
        const raw = window.localStorage.getItem(ANNOUNCEMENTS_LS_KEY);
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (!parsed || Date.now() - (parsed.ts || 0) > ANNOUNCEMENTS_LS_MAX_AGE_MS) return;
        Object.entries(parsed.entries || {}).forEach(([key, value]) => {
            if (Array.isArray(value?.announcements)) announcementsCache.set(key, value);
        });
    } catch {}
}

function writeStoredAnnouncementsCache() {
    if (typeof window === "undefined") return;
    try {
        // Persist only the first page of search-less views — small, and it
        // is all that's needed for an instant first paint next visit.
        const entries = {};
        announcementsCache.forEach((value, key) => {
            if (!isPersistableKey(key)) return;
            entries[key] = {
                announcements: value.announcements.slice(0, PAGE_SIZE),
                offset: PAGE_SIZE,
                hasMore: !!value.hasMore || value.announcements.length > PAGE_SIZE,
                mode: "full",
            };
        });
        window.localStorage.setItem(ANNOUNCEMENTS_LS_KEY, JSON.stringify({ ts: Date.now(), entries }));
    } catch {}
}

function cacheSet(key, value) {
    announcementsCache.delete(key);
    announcementsCache.set(key, value);
    while (announcementsCache.size > CACHE_MAX_ENTRIES) {
        announcementsCache.delete(announcementsCache.keys().next().value);
    }
    writeStoredAnnouncementsCache();
}

readStoredAnnouncementsCache();

// ─── Resilient fetching ──────────────────────────────────────────────────────

function makeErr(message, props = {}) {
    return Object.assign(new Error(message), props);
}

function isTimeoutText(text) {
    return /statement timeout|canceling statement|cancelling statement|timeout|timed out/i.test(String(text || ""));
}

function sleep(ms, signal) {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) { reject(makeErr("aborted", { aborted: true })); return; }
        let t;
        const onAbort = () => { clearTimeout(t); reject(makeErr("aborted", { aborted: true })); };
        t = setTimeout(() => { signal?.removeEventListener("abort", onAbort); resolve(); }, ms);
        signal?.addEventListener("abort", onAbort, { once: true });
    });
}

/**
 * One request. Every failure is turned into an Error carrying:
 *   aborted   – cancelled by us (a newer search superseded it): ignore silently
 *   retryable – timeout, network drop, 408/425/429/5xx: worth another go
 *   code      – "TIMEOUT" | "NETWORK" | undefined
 *   status    – HTTP status, if any
 */
async function fetchAnnouncementsPage({ activeFilter, customFilters, search, offset = 0, mode = "full", signal, timeoutMs }) {
    const { _filterPairs, ...baseParams } = buildServerParams(activeFilter, customFilters, search, mode);
    const url = new URL(`${SUPABASE_URL}/rest/v1/corporate_announcements`);
    Object.entries({ ...baseParams, limit: PAGE_SIZE, offset })
        .forEach(([k, v]) => url.searchParams.append(k, String(v)));
    (_filterPairs || []).forEach(([k, v]) => url.searchParams.append(k, v));

    if (signal?.aborted) throw makeErr("aborted", { aborted: true });

    const controller = new AbortController();
    let timedOut = false;
    const onAbort = () => controller.abort();
    signal?.addEventListener("abort", onAbort, { once: true });
    const limit = timeoutMs ?? (search && mode === "full" ? 12000 : 9000);
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, limit);

    try {
        const resp = await fetch(url.toString(), {
            signal: controller.signal,
            headers: {
                apikey: SUPABASE_ANON_KEY,
                Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
                Accept: "application/json",
                // NOTE: Prefer: count=exact intentionally omitted — it forces a full
                // COUNT(*) scan on every request. We paginate by page-length instead.
            },
        });
        if (!resp.ok) {
            let message = `Server error ${resp.status}`;
            let body = null;
            try { body = await resp.json(); } catch { /* ignore */ }
            if (body?.message) message = body.message;
            else if (body?.hint) message = body.hint;
            else if (body?.details) message = body.details;
            const timeoutish = body?.code === "57014" || isTimeoutText(message);
            throw makeErr(message, {
                status: resp.status,
                code: timeoutish ? "TIMEOUT" : undefined,
                retryable: timeoutish || [408, 425, 429].includes(resp.status) || resp.status >= 500,
            });
        }
        const data = await resp.json();
        if (!Array.isArray(data)) throw makeErr(data?.message || "Unexpected response from server", { retryable: true });
        return data;
    } catch (e) {
        if (e?.retryable !== undefined || e?.aborted) throw e;      // already classified above
        if (timedOut) throw makeErr("Request timed out", { code: "TIMEOUT", retryable: true });
        if (signal?.aborted) throw makeErr("aborted", { aborted: true });
        throw makeErr(e?.message || "Network error", { code: "NETWORK", retryable: true });
    } finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
    }
}

// Retries transient failures with exponential backoff + jitter. Superseded
// (aborted) requests are never retried.
async function fetchWithRetry(args, retries = 2) {
    for (let attempt = 0; ; attempt++) {
        try {
            return await fetchAnnouncementsPage(args);
        } catch (e) {
            if (e?.aborted || !e?.retryable || attempt >= retries) throw e;
            await sleep(350 * (attempt + 1) ** 2 + Math.random() * 150, args.signal);
        }
    }
}

// Turn any failure into friendly, non-technical copy. Raw server messages
// are logged for debugging but never shown to the consumer.
function describeError(e) {
    // eslint-disable-next-line no-console
    console.warn("[announcements] request failed:", e);
    const offline = typeof navigator !== "undefined" && navigator.onLine === false;
    if (offline || e?.code === "NETWORK") {
        return { kind: "network", title: "You appear to be offline", body: "Check your connection — announcements will reload automatically once you're back online." };
    }
    if (e?.code === "TIMEOUT") {
        return { kind: "slow", title: "This is taking longer than usual", body: "Our servers are busy right now. Nothing is wrong with your search — please try again in a moment." };
    }
    if (e?.status === 400) {
        return { kind: "query", title: "We couldn't run that search", body: "Try something simpler — a ticker like RELIANCE, a company name, or a single keyword." };
    }
    return { kind: "server", title: "Announcements are temporarily unavailable", body: "Something went wrong on our side. Please try again." };
}

function dedupeBySeq(rows) {
    const seen = new Set();
    const out = [];
    for (const r of rows) {
        const id = r?.seq_id;
        if (id !== undefined && id !== null) {
            if (seen.has(id)) continue;
            seen.add(id);
        }
        out.push(r);
    }
    return out;
}

export function prefetchAnnouncementsData() {
    const cacheKey = getCacheKey("all", "", []);
    if (announcementsCache.has(cacheKey)) return Promise.resolve(announcementsCache.get(cacheKey));
    return fetchWithRetry({ activeFilter: "all", customFilters: [], search: "", offset: 0, mode: "full" }, 1)
        .then(data => {
            const cached = { announcements: data, offset: PAGE_SIZE, hasMore: data.length === PAGE_SIZE, mode: "full" };
            cacheSet(cacheKey, cached);
            return cached;
        })
        .catch(() => null);
}

// ─── Search helpers (highlighting, recent searches) ──────────────────────────

const RECENT_KEY = "te_ann_recent_searches";
const SUGGESTED_SEARCHES = ["Dividend", "Board meeting", "Order win", "Acquisition", "Resignation", "Buyback"];

function readRecent() {
    try {
        const a = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]");
        return Array.isArray(a) ? a.filter(s => typeof s === "string").slice(0, 6) : [];
    } catch { return []; }
}
function writeRecent(list) {
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(list)); } catch {}
}

function escapeRegExp(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }

function buildHighlightRegex(term) {
    if (!term) return null;
    const words = term.split(/\s+/).filter(w => w.length >= 2);
    const parts = Array.from(new Set([term, ...words])).sort((a, b) => b.length - a.length).map(escapeRegExp);
    try { return new RegExp(`(${parts.join("|")})`, "ig"); } catch { return null; }
}

function Highlight({ text, re, markStyle }) {
    if (!text) return null;
    if (!re) return text;
    const out = [];
    let last = 0;
    let m;
    re.lastIndex = 0;
    while ((m = re.exec(text)) !== null) {
        if (m[0].length === 0) { re.lastIndex++; continue; }
        if (m.index > last) out.push(text.slice(last, m.index));
        out.push(<mark key={m.index} style={markStyle}>{m[0]}</mark>);
        last = m.index + m[0].length;
    }
    re.lastIndex = 0;
    if (last < text.length) out.push(text.slice(last));
    return out;
}

// If the match sits deep inside a long body, show the part around it so the
// reader sees *why* the announcement matched instead of an unrelated opening.
function snippetFor(text, re) {
    if (!text || !re) return text || "";
    re.lastIndex = 0;
    const m = re.exec(text);
    re.lastIndex = 0;
    if (!m || m.index < 140) return text;
    const start = Math.max(0, m.index - 50);
    return "…" + text.slice(start, start + 260).trimStart();
}

// ═════════════════════════════════════════════════════════════════════════════
//  UI
// ═════════════════════════════════════════════════════════════════════════════

function AnnStyles({ tk }) {
    const css = `
.an{--bg:${tk.bg};--card:${tk.card};--bd:${tk.border};--bd2:${tk.borderStrong};--tx:${tk.text};--sub:${tk.sub};--mut:${tk.muted};
  --ac:${tk.accent};--acInk:${tk.accentInk};--pos:${tk.pos};--neg:${tk.neg};--amber:${tk.amber};
  --acFill:${tk.dark ? "rgba(122,162,247,.13)" : "rgba(30,58,99,.07)"};--acRing:${tk.dark ? "rgba(122,162,247,.22)" : "rgba(30,58,99,.12)"};
  --hover:${tk.dark ? "rgba(255,255,255,.028)" : "rgba(18,22,31,.022)"};--line:${tk.dark ? "rgba(255,255,255,.06)" : "rgba(18,22,31,.07)"};
  --field:${tk.dark ? "rgba(255,255,255,.035)" : "#fafaf8"};--skel:${tk.dark ? "rgba(255,255,255,.06)" : "rgba(18,22,31,.06)"};--skel2:${tk.dark ? "rgba(255,255,255,.12)" : "rgba(18,22,31,.11)"};
  --shadow:${tk.dark ? "0 1px 0 rgba(255,255,255,.03), 0 18px 40px rgba(0,0,0,.28)" : "0 1px 0 rgba(18,22,31,.02), 0 14px 36px rgba(18,22,31,.06)"};
  --pop:${tk.dark ? "0 24px 60px -12px rgba(0,0,0,.7)" : "0 24px 60px -16px rgba(18,22,31,.3)"};
  font-family:${tk.sans};color:var(--tx);background:var(--bg);width:100%;height:100%;overflow:auto;-webkit-font-smoothing:antialiased;font-size:14px}
.an *{box-sizing:border-box}
.an button{font-family:inherit}
.an-wrap{max-width:1360px;margin:0 auto;padding:26px 28px 56px}
.an-mono{font-family:${tk.mono};font-variant-numeric:tabular-nums}
.an-eyebrow{font:600 10.5px/1 ${tk.mono};letter-spacing:.16em;text-transform:uppercase;color:var(--ac)}
.an-head{display:flex;align-items:flex-end;justify-content:space-between;gap:24px;margin-bottom:18px}
.an-h1{font-size:30px;font-weight:600;letter-spacing:-.035em;line-height:1.1;margin:10px 0 8px}
.an-lede{font-size:13.5px;line-height:1.65;color:var(--sub);max-width:600px;margin:0}
.an-headr{display:flex;align-items:center;gap:10px;flex-shrink:0}
.an-live{display:inline-flex;align-items:center;gap:8px;height:34px;padding:0 13px;border-radius:999px;border:1px solid var(--bd);background:var(--card);font:600 11px/1 ${tk.mono};letter-spacing:.08em;text-transform:uppercase;color:var(--sub);white-space:nowrap}
.an-dot{width:7px;height:7px;border-radius:50%;background:var(--pos);box-shadow:0 0 0 0 var(--pos);animation:an-pulse 2s ease-out infinite}
@keyframes an-pulse{0%{box-shadow:0 0 0 0 ${tk.dark ? "rgba(52,211,153,.5)" : "rgba(13,122,95,.4)"}}70%{box-shadow:0 0 0 7px rgba(0,0,0,0)}100%{box-shadow:0 0 0 0 rgba(0,0,0,0)}}

.an-btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;height:34px;padding:0 14px;border-radius:9px;border:1px solid var(--bd);background:var(--card);color:var(--tx);font-size:12.5px;font-weight:600;cursor:pointer;white-space:nowrap;transition:border-color .15s,background .15s,transform .1s}
.an-btn:hover{border-color:var(--bd2)}
.an-btn:active{transform:translateY(1px)}
.an-btn.pri{background:var(--ac);color:var(--acInk);border-color:transparent;box-shadow:0 8px 18px -10px var(--ac)}
.an-btn.pri:hover{filter:brightness(1.07)}
.an-btn:disabled{opacity:.45;cursor:not-allowed}
.an-btn.ghost{background:transparent}
.an-btn .spin{animation:an-spin .8s linear infinite;display:inline-flex}
.an-icobtn{width:30px;height:30px;border-radius:8px;border:1px solid var(--bd);background:transparent;color:var(--sub);display:inline-flex;align-items:center;justify-content:center;cursor:pointer;flex-shrink:0}
.an-icobtn:hover{color:var(--tx);border-color:var(--bd2)}
.an-link{background:none;border:none;padding:0;color:var(--ac);font-size:12.5px;font-weight:600;cursor:pointer}
.an-link:hover{text-decoration:underline}

/* toolbar */
.an-bar{position:sticky;top:0;z-index:30;padding:10px 0 12px;margin:0 -6px;padding-left:6px;padding-right:6px;background:linear-gradient(var(--bg) 78%, ${tk.dark ? "rgba(6,13,26,0)" : "rgba(242,242,240,0)"})}
.an-barcard{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:8px;border:1px solid var(--bd);border-radius:14px;background:var(--card);box-shadow:var(--shadow)}
.an-search{position:relative;flex:1 1 360px;min-width:0}
.an-sbox{position:relative;display:flex;align-items:center;height:40px;border-radius:10px;border:1px solid var(--bd);background:var(--field);overflow:hidden;transition:border-color .15s,box-shadow .2s}
.an-sbox.focus{border-color:var(--ac);box-shadow:0 0 0 3px var(--acRing);background:var(--card)}
.an-sico{width:40px;display:flex;align-items:center;justify-content:center;color:var(--mut);flex-shrink:0}
.an-sbox.focus .an-sico{color:var(--ac)}
.an-input{flex:1;min-width:0;height:100%;border:none;outline:none;background:transparent;color:var(--tx);font-size:14px;font-family:inherit;padding:0}
.an-input::placeholder{color:var(--mut)}
.an-input::-webkit-search-cancel-button{display:none}
.an-kbd{margin:0 10px 0 6px;min-width:22px;height:22px;display:inline-flex;align-items:center;justify-content:center;border-radius:6px;font:600 11px/1 ${tk.mono};color:var(--mut);border:1px solid var(--bd);background:var(--card)}
.an-clear{width:22px;height:22px;border-radius:50%;border:none;margin:0 10px 0 6px;background:var(--skel);color:var(--sub);display:flex;align-items:center;justify-content:center;cursor:pointer;flex-shrink:0;padding:0}
.an-spinner{width:14px;height:14px;border-radius:50%;border:2px solid var(--acRing);border-top-color:var(--ac);animation:an-spin .7s linear infinite}
.an-progress{position:absolute;left:0;right:0;bottom:0;height:2px;overflow:hidden}
.an-progress>i{display:block;width:30%;height:100%;background:linear-gradient(90deg,transparent,var(--ac),transparent);animation:an-bar 1.1s ease-in-out infinite}
@keyframes an-spin{to{transform:rotate(360deg)}}
@keyframes an-bar{0%{transform:translateX(-100%)}100%{transform:translateX(350%)}}
@keyframes an-shimmer{0%{background-position:200% 0}100%{background-position:-200% 0}}
@keyframes an-pop{from{opacity:0;transform:translateY(6px) scale(.985)}to{opacity:1;transform:none}}

.an-seg{display:inline-flex;padding:3px;border-radius:10px;background:var(--field);border:1px solid var(--bd);gap:2px;flex-shrink:0}
.an-seg button{height:32px;padding:0 14px;border:none;border-radius:7px;background:transparent;color:var(--sub);font-size:12.5px;font-weight:600;cursor:pointer;display:inline-flex;align-items:center;gap:7px;transition:background .15s,color .15s}
.an-seg button:hover{color:var(--tx)}
.an-seg button.on{background:var(--card);color:var(--tx);box-shadow:0 1px 2px rgba(0,0,0,.08),0 0 0 1px var(--bd)}
.an-seg .sw{width:6px;height:6px;border-radius:50%}

.an-saved{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:10px}
.an-saved-l{font:600 10.5px/1 ${tk.mono};letter-spacing:.12em;text-transform:uppercase;color:var(--mut);margin-right:2px}
.an-sf{display:inline-flex;align-items:center;height:30px;border-radius:8px;border:1px solid var(--bd);background:var(--card);overflow:hidden;max-width:260px}
.an-sf.on{border-color:var(--ac);background:var(--acFill)}
.an-sf>button{height:100%;border:none;background:transparent;cursor:pointer;color:var(--sub);display:inline-flex;align-items:center}
.an-sf .lbl{padding:0 10px;font-size:12.5px;font-weight:600;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:block;line-height:30px}
.an-sf.on .lbl{color:var(--ac)}
.an-sf .mini{width:26px;justify-content:center;border-left:1px solid var(--line)}
.an-sf .mini:hover{color:var(--tx);background:var(--hover)}
.an-sf .mini.rm:hover{color:var(--neg)}
.an-addf{height:30px;border-radius:8px;border:1px dashed var(--bd2);background:transparent;color:var(--ac);font-size:12.5px;font-weight:600;padding:0 11px;cursor:pointer;display:inline-flex;align-items:center;gap:6px}
.an-addf:hover{background:var(--acFill)}

/* dropdown */
.an-menu{position:absolute;top:46px;left:0;right:0;z-index:40;padding:8px;background:var(--card);border:1px solid var(--bd);border-radius:12px;box-shadow:var(--pop);animation:an-pop .16s ease both}
.an-menu-h{display:flex;justify-content:space-between;align-items:center;padding:6px 8px;font:600 10.5px/1 ${tk.mono};letter-spacing:.12em;text-transform:uppercase;color:var(--mut)}
.an-menu-row{display:flex;align-items:center;gap:10px;padding:8px 10px;border-radius:8px;cursor:pointer;color:var(--tx);font-size:13.5px}
.an-menu-row.on{background:var(--acFill)}
.an-menu-row .t{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.an-menu-row .ic{color:var(--mut);display:inline-flex}
.an-menu-row .rm{background:none;border:none;color:var(--mut);cursor:pointer;padding:2px 4px;display:inline-flex}
.an-chips{display:flex;flex-wrap:wrap;gap:6px}
.an-menu .an-chips{padding:2px 8px 6px}
.an-pill{height:28px;padding:0 11px;border-radius:999px;border:1px solid var(--bd);background:transparent;color:var(--tx);font-size:12.5px;cursor:pointer;transition:border-color .12s,background .12s;white-space:nowrap}
.an-pill:hover,.an-pill.on{border-color:var(--ac);background:var(--acFill)}
.an-hint{font-size:12px;color:var(--mut);margin:6px 4px 0}

/* meta line */
.an-meta{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:2px 2px 14px;font-size:13px;color:var(--sub);min-height:24px}
.an-meta strong{color:var(--tx);font-weight:600}
.an-badge{display:inline-flex;align-items:center;gap:7px;height:24px;padding:0 10px;border-radius:999px;font-size:11.5px;font-weight:600;color:var(--ac);background:var(--acFill)}
.an-badge .an-spinner{width:10px;height:10px;border-width:1.5px}
.an-notice{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:14px;padding:11px 14px;border-radius:12px;font-size:13px;line-height:1.5;
  background:${tk.dark ? "rgba(245,158,11,.09)" : "#fffbeb"};border:1px solid ${tk.dark ? "rgba(245,158,11,.26)" : "#fde68a"};color:${tk.dark ? "#fbbf24" : "#92400e"}}
.an-notice .an-btn{height:30px;background:transparent;color:inherit;border-color:currentColor}

/* layout */
.an-grid{display:grid;grid-template-columns:minmax(0,1fr) 296px;gap:22px;align-items:start}
.an-aside{position:sticky;top:78px;margin-top:27px;display:flex;flex-direction:column;gap:14px}
.an-feed{display:flex;flex-direction:column;gap:22px;transition:opacity .2s;min-width:0}
.an-feed.dim{opacity:.5}

.an-day{content-visibility:auto;contain-intrinsic-size:0 520px}
.an-dayh{display:flex;align-items:center;gap:10px;margin:0 2px 10px}
.an-dayh .l{font-size:13px;font-weight:600;color:var(--tx);letter-spacing:-.01em}
.an-dayh .s{font:500 11.5px/1 ${tk.mono};color:var(--mut)}
.an-dayh .rule{flex:1;height:1px;background:var(--line)}
.an-dayh .n{font:600 11px/1 ${tk.mono};color:var(--mut);letter-spacing:.04em}
.an-list{border:1px solid var(--bd);border-radius:14px;background:var(--card);box-shadow:var(--shadow);overflow:hidden}

/* row */
.an-row{position:relative;display:grid;grid-template-columns:70px 36px minmax(0,1fr) auto;column-gap:14px;padding:15px 18px 15px 16px;cursor:pointer;transition:background .12s;content-visibility:auto;contain-intrinsic-size:0 104px}
.an-row+.an-row{border-top:1px solid var(--line)}
.an-row:hover{background:var(--hover)}
.an-row:focus-visible{outline:2px solid var(--ac);outline-offset:-2px}
.an-row.imp::before{content:"";position:absolute;left:0;top:14px;bottom:14px;width:3px;border-radius:0 3px 3px 0;background:var(--amber)}
.an-row.open{background:var(--hover);content-visibility:visible}
.an-tm{padding-top:2px}
.an-tm .t{font:600 12.5px/1.2 ${tk.mono};color:var(--tx);font-variant-numeric:tabular-nums;white-space:nowrap}
.an-tm .a{font:500 11px/1.2 ${tk.mono};color:var(--mut);margin-top:5px;white-space:nowrap}
.an-ico{width:36px;height:36px;border-radius:10px;display:flex;align-items:center;justify-content:center}
.an-body{min-width:0}
.an-l1{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0}
.an-co{font-size:14.5px;font-weight:600;letter-spacing:-.012em;color:var(--tx);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%}
.an-sym{font:600 11px/1 ${tk.mono};letter-spacing:.02em;padding:4px 7px;border-radius:6px;color:var(--ac);background:var(--acFill);border:none;cursor:pointer;white-space:nowrap}
.an-sym:hover{box-shadow:inset 0 0 0 1px var(--ac)}
.an-sym[disabled]{cursor:default;box-shadow:none}
.an-ind{font-size:12px;color:var(--mut);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.an-tin{display:none}
.an-cat{display:flex;align-items:center;gap:8px;margin-top:5px;font-size:13.5px;font-weight:500;color:var(--tx);line-height:1.45}
.an-kind{font:600 10px/1 ${tk.mono};letter-spacing:.1em;text-transform:uppercase;padding:4px 6px;border-radius:5px;white-space:nowrap;flex-shrink:0}
.an-cat .c{min-width:0}
.an-snip{margin:5px 0 0;font-size:13px;line-height:1.6;color:var(--sub);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}
.an-tags{display:flex;gap:6px;flex-wrap:wrap;margin-top:9px}
.an-tag{font-size:10.5px;font-weight:600;letter-spacing:.05em;text-transform:uppercase;padding:3px 8px;border-radius:999px;white-space:nowrap}
.an-act{display:flex;flex-direction:column;align-items:flex-end;gap:8px;padding-top:1px}
.an-pdf{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 10px;border-radius:8px;border:1px solid var(--bd);background:var(--card);color:var(--sub);font-size:12px;font-weight:600;text-decoration:none;white-space:nowrap}
.an-pdf:hover{color:var(--ac);border-color:var(--ac)}
.an-chev{width:28px;height:28px;border-radius:8px;display:inline-flex;align-items:center;justify-content:center;color:var(--mut);transition:transform .2s,color .15s}
.an-row:hover .an-chev{color:var(--tx)}
.an-row.open .an-chev{transform:rotate(180deg);color:var(--ac)}
.an-exp{grid-column:3 / -1;margin-top:12px;cursor:default;animation:an-pop .18s ease both}
.an-full{font-size:13.5px;line-height:1.75;color:var(--tx);white-space:pre-wrap;overflow-wrap:anywhere;max-height:360px;overflow:auto;padding:14px 16px;border-radius:10px;background:var(--field);border:1px solid var(--line)}
.an-exp-act{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}
.an-exp-act .an-btn{height:32px;font-size:12px}
mark.an-mark{background:${tk.dark ? "rgba(122,162,247,.28)" : "rgba(250,204,21,.38)"};color:inherit;border-radius:3px;padding:0 1px}

/* aside */
.an-side{border:1px solid var(--bd);border-radius:14px;background:var(--card);box-shadow:var(--shadow);padding:16px}
.an-side-h{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:12px}
.an-side-t{font:600 10.5px/1 ${tk.mono};letter-spacing:.14em;text-transform:uppercase;color:var(--mut)}
.an-side-n{font-size:11px;color:var(--mut)}
.an-kpis{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.an-kpi{padding:10px 11px;border-radius:10px;background:var(--field);border:1px solid var(--line);min-width:0}
.an-kpi .v{font:600 19px/1 ${tk.mono};letter-spacing:-.03em;color:var(--tx);font-variant-numeric:tabular-nums}
.an-kpi .k{font-size:11px;color:var(--mut);margin-top:6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.an-mix{display:flex;flex-direction:column;gap:9px}
.an-mixr{display:grid;grid-template-columns:18px minmax(0,1fr) 30px;align-items:center;gap:9px;font-size:12.5px}
.an-mixr .ic{display:inline-flex}
.an-mixr .nm{display:flex;flex-direction:column;gap:4px;min-width:0}
.an-mixr .nm span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--tx)}
.an-mixr .tr{height:4px;border-radius:2px;background:var(--skel);overflow:hidden}
.an-mixr .tr i{display:block;height:100%;border-radius:2px}
.an-mixr .c{font:600 11.5px/1 ${tk.mono};color:var(--sub);text-align:right}
.an-top{display:flex;flex-direction:column}
.an-topr{display:flex;align-items:center;gap:10px;padding:8px 6px;margin:0 -6px;border-radius:8px;border:none;background:transparent;cursor:pointer;text-align:left;color:var(--tx);width:calc(100% + 12px)}
.an-topr:hover{background:var(--hover)}
.an-topr .s{font:600 11.5px/1 ${tk.mono};color:var(--ac);min-width:0;flex:0 0 auto;max-width:110px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.an-topr .nm{flex:1;min-width:0;font-size:12.5px;color:var(--sub);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.an-topr .c{font:600 11.5px/1 ${tk.mono};color:var(--mut)}

/* states */
.an-state{display:flex;flex-direction:column;align-items:center;text-align:center;padding:56px 24px;border-radius:14px;border:1px solid var(--bd);background:var(--card);box-shadow:var(--shadow);animation:an-pop .25s ease both}
.an-state-ic{width:52px;height:52px;border-radius:14px;display:flex;align-items:center;justify-content:center;margin-bottom:16px}
.an-state-t{font-size:17px;font-weight:600;letter-spacing:-.015em;margin-bottom:8px}
.an-state-b{font-size:13.5px;color:var(--sub);line-height:1.65;max-width:440px;margin-bottom:20px}
.an-state-a{display:flex;gap:8px;flex-wrap:wrap;justify-content:center}
.an-sk{border-radius:6px;background:linear-gradient(90deg,var(--skel) 25%,var(--skel2) 50%,var(--skel) 75%);background-size:200% 100%;animation:an-shimmer 1.4s ease-in-out infinite}
.an-more{display:flex;justify-content:center;padding:4px 0 6px}
.an-end{text-align:center;font:500 11.5px/1 ${tk.mono};letter-spacing:.1em;text-transform:uppercase;color:var(--mut);padding:6px 0 10px}

/* modal */
.an-ovl{position:fixed;inset:0;z-index:9999;background:${tk.dark ? "rgba(2,6,14,.66)" : "rgba(18,22,31,.38)"};backdrop-filter:blur(3px);display:flex;align-items:center;justify-content:center;padding:16px;font-family:${tk.sans}}
.an-modal{width:min(560px,100%);max-height:calc(100vh - 32px);overflow:auto;background:var(--card);border:1px solid var(--bd);border-radius:16px;box-shadow:var(--pop);padding:24px 26px 20px;color:var(--tx);animation:an-pop .2s ease both}
.an-modal-head{display:flex;justify-content:space-between;gap:16px;margin-bottom:18px}
.an-modal-title{margin:9px 0 6px;font-size:21px;font-weight:600;letter-spacing:-.025em}
.an-modal-sub{margin:0;font-size:13px;color:var(--sub);line-height:1.6}
.an-label{display:block;font-size:12px;font-weight:600;color:var(--sub);margin-bottom:8px}
.an-sbox-modal:focus-within{border-color:var(--ac);box-shadow:0 0 0 3px var(--acRing);background:var(--card)}
.an-sbox-modal .an-input{font-size:14.5px}
.an-help{margin-top:18px;padding:14px 16px;border-radius:12px;background:var(--field);border:1px solid var(--line)}
.an-help-grid{display:grid;grid-template-columns:auto 1fr;gap:8px 14px;align-items:center;font-size:12.5px;color:var(--sub)}
.an-help-grid code{font:500 12px/1.4 ${tk.mono};color:var(--tx);background:var(--card);border:1px solid var(--bd);padding:2px 7px;border-radius:6px;white-space:nowrap}
.an-modal-foot{display:flex;justify-content:flex-end;gap:8px;margin-top:20px}

@media (max-width:1180px){.an-grid{grid-template-columns:minmax(0,1fr)}.an-aside{display:none}}
@media (max-width:767px){
  .an-wrap{padding:16px 12px 40px}
  .an-head{flex-direction:column;align-items:flex-start;gap:12px;margin-bottom:12px}
  .an-h1{font-size:23px;margin:8px 0 6px}
  .an-lede{font-size:13px}
  .an-headr{width:100%}
  .an-bar{margin:0 -12px;padding:8px 12px 10px}
  .an-barcard{padding:6px;gap:6px;border-radius:12px}
  .an-search{flex-basis:100%}
  .an-seg{width:100%}
  .an-seg button{flex:1;justify-content:center;padding:0 8px}
  .an-row{grid-template-columns:minmax(0,1fr);padding:13px 14px}
  .an-tm,.an-ico{display:none}
  .an-tin{display:inline;margin-left:auto;font:500 11px/1 ${tk.mono};color:var(--mut);white-space:nowrap}
  .an-l1{flex-wrap:nowrap}
  .an-co{font-size:14px;flex:0 1 auto}
  .an-sym{flex-shrink:0}
  .an-tin{flex-shrink:0}
  .an-ind{display:none}
  .an-act{flex-direction:row;justify-content:space-between;align-items:center;margin-top:10px}
  .an-exp{grid-column:1}
  .an-list{border-radius:12px}
  .an-modal{padding:20px 18px 16px}
  .an-help-grid{grid-template-columns:1fr;gap:4px}
  .an-help-grid span{margin-bottom:6px}
}
@media (prefers-reduced-motion:reduce){.an *{animation:none!important;transition:none!important}}
`;
    return <style>{css}</style>;
}

function HighlightMark({ text, re }) {
    if (!text) return null;
    if (!re) return text;
    const out = [];
    let last = 0;
    let m;
    re.lastIndex = 0;
    while ((m = re.exec(text)) !== null) {
        if (m[0].length === 0) { re.lastIndex++; continue; }
        if (m.index > last) out.push(text.slice(last, m.index));
        out.push(<mark key={m.index} className="an-mark">{m[0]}</mark>);
        last = m.index + m[0].length;
    }
    re.lastIndex = 0;
    if (last < text.length) out.push(text.slice(last));
    return out;
}

const AnnouncementRow = memo(function AnnouncementRow({ item, tk, termRe, now, isToday, expanded, onToggle, openTicker }) {
    const kind = useMemo(() => kindOf(item), [item]);
    const tags = useMemo(() => parseTags(item.tags).filter(t => t !== "GENERAL_UPDATE" && TAG_TO_KIND[t] !== kind.id), [item.tags, kind]);
    const company = titleCase(item.company_name) || item.symbol;
    const snippet = useMemo(() => snippetFor(item.announcement_text, termRe), [item.announcement_text, termRe]);
    const time = formatTime(item.announcement_datetime);
    const ago = isToday ? agoText(item.announcement_datetime, now) : "";
    const important = Number(item.priority) >= 2;
    const fullText = String(item.announcement_text || "").trim();
    const hasMoreText = fullText.length > 0;

    const toggle = () => onToggle(item.seq_id);
    const stop = e => e.stopPropagation();

    return (
        <div
            className={`an-row${important ? " imp" : ""}${expanded ? " open" : ""}`}
            role="button" tabIndex={0} aria-expanded={expanded}
            onClick={toggle}
            onKeyDown={e => { if ((e.key === "Enter" || e.key === " ") && e.target === e.currentTarget) { e.preventDefault(); toggle(); } }}
        >
            <div className="an-tm">
                <div className="t">{time}</div>
                {ago && <div className="a">{ago}</div>}
            </div>
            <div className="an-ico" style={{ color: hueColor(tk, kind.hue), background: hueColor(tk, kind.hue, tk.dark ? 0.14 : 0.09), border: `1px solid ${hueColor(tk, kind.hue, tk.dark ? 0.28 : 0.18)}` }} title={kind.label}>
                {IC[kind.icon]}
            </div>
            <div className="an-body">
                <div className="an-l1">
                    <span className="an-co" title={company}><HighlightMark text={company} re={termRe} /></span>
                    {item.symbol && (
                        <button
                            type="button" className="an-sym" disabled={!openTicker}
                            title={openTicker ? `Open ${item.symbol}` : item.symbol}
                            onClick={e => { stop(e); openTickerFromEvent(e, item.symbol, openTicker); }}
                        ><HighlightMark text={item.symbol} re={termRe} /></button>
                    )}
                    {item.industry && <span className="an-ind">{item.industry}</span>}
                    <span className="an-tin">{time}{ago ? ` · ${ago}` : ""}</span>
                </div>
                <div className="an-cat">
                    <span className="an-kind" style={{ color: hueColor(tk, kind.hue), background: hueColor(tk, kind.hue, tk.dark ? 0.14 : 0.09) }}>{kind.id === "other" ? "Filing" : kind.label}</span>
                    <span className="c"><HighlightMark text={item.category || "Announcement"} re={termRe} /></span>
                </div>
                {!expanded && snippet && <p className="an-snip"><HighlightMark text={snippet} re={termRe} /></p>}
                {tags.length > 0 && (
                    <div className="an-tags">
                        {tags.map(t => {
                            const m = TAG_META[t] || { label: t.replace(/_/g, " ").toLowerCase(), hue: null };
                            return <span key={t} className="an-tag" style={{ color: hueColor(tk, m.hue), background: hueColor(tk, m.hue, tk.dark ? 0.13 : 0.08) }}>{m.label}</span>;
                        })}
                        {important && <span className="an-tag" style={{ color: tk.amber, background: hueColor(tk, 36, tk.dark ? 0.13 : 0.09) }}>Important</span>}
                    </div>
                )}
            </div>
            <div className="an-act">
                {item.attachment_url ? (
                    <a className="an-pdf" href={item.attachment_url} target="_blank" rel="noopener noreferrer" onClick={stop} title="Open the filing (PDF)">
                        {IC.pdf}PDF
                    </a>
                ) : <span />}
                {hasMoreText && <span className="an-chev" aria-hidden="true">{IC.chev}</span>}
            </div>
            {expanded && (
                <div className="an-exp" onClick={stop}>
                    {hasMoreText && <div className="an-full"><HighlightMark text={fullText} re={termRe} /></div>}
                    <div className="an-exp-act">
                        {item.attachment_url && (
                            <a className="an-btn pri" href={item.attachment_url} target="_blank" rel="noopener noreferrer" style={{ textDecoration: "none" }}>Open filing {IC.ext}</a>
                        )}
                        {openTicker && item.symbol && (
                            <button type="button" className="an-btn" onClick={e => openTickerFromEvent(e, item.symbol, openTicker)}>Open {item.symbol} {IC.arrow}</button>
                        )}
                        <button type="button" className="an-btn ghost" onClick={toggle}>Collapse</button>
                    </div>
                </div>
            )}
        </div>
    );
});

function SkeletonList({ count = 5 }) {
    return (
        <div className="an-list" aria-hidden="true">
            {Array.from({ length: count }).map((_, i) => (
                <div key={i} className="an-row" style={{ cursor: "default", opacity: 1 - i * 0.12 }}>
                    <div className="an-tm"><div className="an-sk" style={{ width: 54, height: 12 }} /></div>
                    <div className="an-ico an-sk" style={{ borderRadius: 10 }} />
                    <div className="an-body" style={{ display: "flex", flexDirection: "column", gap: 9 }}>
                        <div style={{ display: "flex", gap: 8 }}><div className="an-sk" style={{ width: 190, height: 14 }} /><div className="an-sk" style={{ width: 62, height: 16 }} /></div>
                        <div className="an-sk" style={{ width: "58%", height: 12 }} />
                        <div className="an-sk" style={{ width: "86%", height: 10 }} />
                    </div>
                    <div />
                </div>
            ))}
        </div>
    );
}

function StateCard({ tk, hue, icon, title, body, children }) {
    return (
        <div className="an-state" role="status">
            <div className="an-state-ic" style={{ color: hueColor(tk, hue), background: hueColor(tk, hue, 0.12), border: `1px solid ${hueColor(tk, hue, 0.25)}` }}>{icon}</div>
            <div className="an-state-t">{title}</div>
            <div className="an-state-b">{body}</div>
            <div className="an-state-a">{children}</div>
        </div>
    );
}

function ErrorState({ tk, error, searching, onRetry, onClear }) {
    const offline = error?.kind === "network";
    const icon = offline
        ? sv(<><line x1="2" y1="2" x2="22" y2="22" /><path d="M8.5 16.4a5 5 0 0 1 7 0" /><path d="M2 8.8a15 15 0 0 1 4.2-2.6" /><path d="M10.7 5.1A15 15 0 0 1 22 8.8" /><line x1="12" y1="20" x2="12.01" y2="20" /></>, 22)
        : sv(<><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" /><line x1="12" y1="9" x2="12" y2="13" /><line x1="12" y1="17" x2="12.01" y2="17" /></>, 22);
    return (
        <StateCard tk={tk} hue={offline ? null : 36} icon={icon}
            title={error?.title || "Announcements are temporarily unavailable"} body={error?.body || "Please try again."}>
            <button type="button" className="an-btn pri" onClick={onRetry}>{IC.refresh} Try again</button>
            {searching && <button type="button" className="an-btn" onClick={onClear}>Clear search</button>}
        </StateCard>
    );
}

function EmptyState({ tk, term, canWiden, onClear, onWiden }) {
    return (
        <StateCard tk={tk} hue={214} icon={sv(<><circle cx="11" cy="11" r="7.5" /><line x1="20.5" y1="20.5" x2="16.4" y2="16.4" /><line x1="8.5" y1="8.5" x2="13.5" y2="13.5" /><line x1="13.5" y1="8.5" x2="8.5" y2="13.5" /></>, 22)}
            title={term ? `No announcements for “${term}”` : "No announcements yet"}
            body={term ? "Check the spelling, or try a ticker (RELIANCE), a company name, or a broader keyword." : "Nothing matches the current filter."}>
            {term && <button type="button" className="an-btn pri" onClick={onClear}>Clear search</button>}
            {term && canWiden && <button type="button" className="an-btn" onClick={onWiden}>Search all announcements</button>}
        </StateCard>
    );
}

function FeedAside({ tk, items, onSearch }) {
    const stats = useMemo(() => {
        const cos = new Map();
        const kinds = new Map();
        let imp = 0, pdf = 0;
        for (const it of items) {
            if (Number(it.priority) >= 2) imp++;
            if (it.attachment_url) pdf++;
            const k = kindOf(it);
            kinds.set(k.id, (kinds.get(k.id) || 0) + 1);
            if (it.symbol) {
                const c = cos.get(it.symbol) || { symbol: it.symbol, name: titleCase(it.company_name) || it.symbol, n: 0 };
                c.n++; cos.set(it.symbol, c);
            }
        }
        const mix = [...kinds.entries()].map(([id, n]) => ({ k: KIND_BY_ID[id], n })).sort((a, b) => b.n - a.n).slice(0, 7);
        const top = [...cos.values()].filter(c => c.n > 1).sort((a, b) => b.n - a.n).slice(0, 5);
        return { total: items.length, companies: cos.size, imp, pdf, mix, top };
    }, [items]);
    const maxMix = stats.mix[0]?.n || 1;
    if (!items.length) return null;
    return (
        <aside className="an-aside" aria-label="Feed summary">
            <div className="an-side">
                <div className="an-side-h"><span className="an-side-t">In this feed</span><span className="an-side-n">Loaded so far</span></div>
                <div className="an-kpis">
                    <div className="an-kpi"><div className="v">{stats.total}</div><div className="k">Filings</div></div>
                    <div className="an-kpi"><div className="v">{stats.companies}</div><div className="k">Companies</div></div>
                    <div className="an-kpi"><div className="v" style={{ color: stats.imp ? tk.amber : undefined }}>{stats.imp}</div><div className="k">Important</div></div>
                    <div className="an-kpi"><div className="v">{stats.pdf}</div><div className="k">With PDF</div></div>
                </div>
            </div>
            <div className="an-side">
                <div className="an-side-h"><span className="an-side-t">By type</span></div>
                <div className="an-mix">
                    {stats.mix.map(({ k, n }) => (
                        <div key={k.id} className="an-mixr">
                            <span className="ic" style={{ color: hueColor(tk, k.hue) }}>{IC[k.icon]}</span>
                            <span className="nm"><span>{k.label}</span><span className="tr"><i style={{ width: `${(n / maxMix) * 100}%`, background: hueColor(tk, k.hue, 0.85) }} /></span></span>
                            <span className="c">{n}</span>
                        </div>
                    ))}
                </div>
            </div>
            {stats.top.length > 0 && (
                <div className="an-side">
                    <div className="an-side-h"><span className="an-side-t">Most active</span></div>
                    <div className="an-top">
                        {stats.top.map(c => (
                            <button key={c.symbol} type="button" className="an-topr" onClick={() => onSearch(c.symbol)} title={`Search ${c.symbol}`}>
                                <span className="s">{c.symbol}</span><span className="nm">{c.name}</span><span className="c">{c.n}</span>
                            </button>
                        ))}
                    </div>
                </div>
            )}
            <div className="an-side">
                <div className="an-side-h"><span className="an-side-t">Quick searches</span></div>
                <div className="an-chips">
                    {SUGGESTED_SEARCHES.map(s => <button key={s} type="button" className="an-pill" onClick={() => onSearch(s)}>{s}</button>)}
                </div>
            </div>
        </aside>
    );
}

export default function AnnouncementsModule({ T }) {
    const tk = useMemo(() => makeTokens(T), [T]);
    const openTicker = useContext(OpenTickerContext);
    const [isMobile, setIsMobile] = useState(() => typeof window !== "undefined" && window.innerWidth < 768);
    useEffect(() => {
        const handler = () => setIsMobile(window.innerWidth < 768);
        window.addEventListener("resize", handler);
        return () => window.removeEventListener("resize", handler);
    }, []);
    const rootRef = useRef(null);
    const [expanded, setExpanded] = useState(() => new Set());
    const toggleRow = useCallback(id => setExpanded(prev => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id); else next.add(id);
        return next;
    }), []);
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => { const t = setInterval(() => setNow(Date.now()), 60000); return () => clearInterval(t); }, []);

    // ── Data / search logic (unchanged) ──────────────────────────────────
    const [activeFilter, setActiveFilter] = useState("all");
    const [customFilters, setCustomFilters] = useState(() => {
        try { return JSON.parse(localStorage.getItem("te_ann_filters") || "[]"); } catch { return []; }
    });
    const [showFilterModal, setShowFilterModal] = useState(false);
    const [editingFilter, setEditingFilter] = useState(null);

    // ── Search state ──────────────────────────────────────────────────────
    // searchQuery  = exactly what is in the box (updates every keystroke)
    // searchTerm   = the cleaned term the server is actually asked about.
    // They are decoupled so typing never fires half-formed queries, and a
    // single stray character never replaces the list with a full-table scan.
    const [searchQuery, setSearchQuery] = useState("");
    const [searchTerm, setSearchTerm] = useState("");
    const [searchFocused, setSearchFocused] = useState(false);
    const [recent, setRecent] = useState(readRecent);
    const [menuIdx, setMenuIdx] = useState(-1);
    const inputRef = useRef(null);

    useEffect(() => {
        const cleaned = cleanSearchTerm(searchQuery);
        if (cleaned === searchTerm) return;
        if (cleaned.length === 0) { setSearchTerm(""); return; }       // cleared → instant
        if (cleaned.length < MIN_SEARCH_CHARS) return;                  // keep previous results
        const t = setTimeout(() => setSearchTerm(cleaned), 300);
        return () => clearTimeout(t);
    }, [searchQuery, searchTerm]);

    const commitSearchNow = useCallback((raw) => {
        const cleaned = cleanSearchTerm(raw);
        if (cleaned.length === 0 || cleaned.length >= MIN_SEARCH_CHARS) setSearchTerm(cleaned);
    }, []);

    // ── Feed state ────────────────────────────────────────────────────────
    const [feed, setFeed] = useState({
        items: [],            // announcements on screen
        term: "",             // search term those items belong to (drives highlighting)
        mode: "full",         // "full" | "fast" (fast = ticker/company matches only)
        hasMore: false,
        status: "loading",    // "loading" | "ready" | "error"
        error: null,
        notice: null,         // "deep-unavailable" → soft, non-blocking message
        deep: false,          // fast results are showing while the full-text search is still running
        revalidating: false,  // cached results showing while a fresh copy loads
        loadingMore: false,
        moreError: false,
    });
    const feedRef = useRef(feed);
    feedRef.current = feed;
    const patch = useCallback((p) => setFeed((f) => ({ ...f, ...p })), []);

    const reqIdRef = useRef(0);          // bumps on every new query; older responses are discarded
    const abortRef = useRef(null);       // cancels the in-flight request of the previous query
    const offsetRef = useRef(0);
    const scopeRef = useRef("");

    const queryKey = useMemo(
        () => getCacheKey(activeFilter, searchTerm, customFilters),
        [activeFilter, searchTerm, customFilters]
    );

    const load = useCallback(async ({ force = false } = {}) => {
        const myId = ++reqIdRef.current;
        abortRef.current?.abort();
        const controller = new AbortController();
        abortRef.current = controller;
        const { signal } = controller;
        const stale = () => reqIdRef.current !== myId || signal.aborted;

        const key = getCacheKey(activeFilter, searchTerm, customFilters);
        const cached = force ? null : announcementsCache.get(key);
        const searching = !!searchTerm;
        const baseArgs = { activeFilter, customFilters, search: searchTerm, offset: 0, signal };

        // While the user keeps typing inside the same tab, leave the previous
        // results on screen (dimmed) instead of flashing a blank spinner.
        // Switching tabs/filters starts clean.
        const scope = JSON.stringify({ f: activeFilter, c: typeof activeFilter === "number" ? customFilters[activeFilter] : "" });
        const keepStale = scopeRef.current === scope && feedRef.current.items.length > 0;
        scopeRef.current = scope;

        if (cached) {
            offsetRef.current = cached.offset;
            patch({
                items: cached.announcements, term: searchTerm, mode: "full", hasMore: cached.hasMore,
                status: "ready", error: null, notice: null, deep: false,
                revalidating: true, loadingMore: false, moreError: false,
            });
        } else {
            patch({
                ...(keepStale || force ? {} : { items: [], hasMore: false }),
                status: "loading", error: null, notice: null, deep: false,
                revalidating: false, loadingMore: false, moreError: false,
            });
        }

        const commit = (rows, mode, extra = {}) => {
            const items = dedupeBySeq(rows);
            const hasMore = rows.length === PAGE_SIZE;
            offsetRef.current = PAGE_SIZE;
            if (mode === "full") cacheSet(key, { announcements: items, offset: PAGE_SIZE, hasMore, mode });
            patch({
                items, term: searchTerm, mode, hasMore,
                status: "ready", error: null, revalidating: false, loadingMore: false, moreError: false,
                ...extra,
            });
        };

        let fastP = null;
        let fullSettled = false;
        try {
            if (!searching) {
                const rows = await fetchWithRetry({ ...baseArgs, mode: "full" }, 2);
                if (stale()) return;
                commit(rows, "full", { notice: null, deep: false });
                return;
            }

            // Search: run the cheap ticker/company query and the thorough
            // full-text query in parallel. Show whichever lands first; the
            // full result (a superset) replaces the fast one when it arrives.
            fastP = fetchWithRetry({ ...baseArgs, mode: "fast" }, 2)
                .then((rows) => ({ ok: true, rows }), (err) => ({ ok: false, err }));
            fastP.then((r) => {
                if (stale() || fullSettled || !r.ok) return;
                commit(r.rows, "fast", { deep: true, notice: null });
            });

            const rows = await fetchWithRetry({ ...baseArgs, mode: "full" }, 1);
            fullSettled = true;
            if (stale()) return;
            commit(rows, "full", { deep: false, notice: null });
        } catch (e) {
            fullSettled = true;
            if (stale() || e?.aborted) return;
            // Full-text search failed. If the fast query worked, the user
            // still gets real results plus a gentle note — never a red error.
            const fast = fastP ? await fastP : null;
            if (stale()) return;
            if (fast?.ok) {
                commit(fast.rows, "fast", { deep: false, notice: "deep-unavailable" });
                return;
            }
            if (cached) { patch({ status: "ready", revalidating: false, deep: false }); return; }
            patch({ status: "error", error: describeError(fast?.err || e), revalidating: false, deep: false, items: [], hasMore: false });
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activeFilter, customFilters, searchTerm, patch]);

    // (Re)load whenever the effective query changes — including when the
    // active custom filter's text is edited (previously that never refetched).
    useEffect(() => { load(); }, [queryKey]); // eslint-disable-line react-hooks/exhaustive-deps

    // Cancel everything on unmount; auto-recover when the connection returns.
    useEffect(() => () => { reqIdRef.current++; abortRef.current?.abort(); }, []);
    useEffect(() => {
        const onOnline = () => { if (feedRef.current.status === "error") load({ force: true }); };
        window.addEventListener("online", onOnline);
        return () => window.removeEventListener("online", onOnline);
    }, [load]);

    const loadMore = useCallback(async () => {
        const f = feedRef.current;
        if (f.loadingMore || !f.hasMore || f.deep || f.status !== "ready") return;
        const myId = reqIdRef.current;
        const signal = abortRef.current?.signal;
        patch({ loadingMore: true, moreError: false });
        try {
            const rows = await fetchWithRetry({
                activeFilter, customFilters, search: f.term ? searchTerm : "", offset: offsetRef.current,
                mode: f.mode, signal,
            }, 2);
            if (reqIdRef.current !== myId) return;
            offsetRef.current += PAGE_SIZE;
            const hasMore = rows.length === PAGE_SIZE;
            const merged = dedupeBySeq([...feedRef.current.items, ...rows]);
            if (f.mode === "full") {
                cacheSet(getCacheKey(activeFilter, searchTerm, customFilters),
                    { announcements: merged, offset: offsetRef.current, hasMore, mode: "full" });
            }
            patch({ items: merged, hasMore, loadingMore: false });
        } catch (e) {
            if (reqIdRef.current !== myId || e?.aborted) return;
            patch({ loadingMore: false, moreError: true });
        }
    }, [activeFilter, customFilters, searchTerm, patch]);

    // Auto-load the next page when the sentinel at the bottom scrolls into view.
    const sentinelRef = useRef(null);
    const canAutoLoad = feed.hasMore && feed.status === "ready" && !feed.deep && !feed.loadingMore && !feed.moreError;
    useEffect(() => {
        if (!canAutoLoad) return;
        const node = sentinelRef.current;
        if (!node || typeof IntersectionObserver === "undefined") return;
        const observer = new IntersectionObserver((entries) => {
            if (entries[0]?.isIntersecting) loadMore();
        }, { rootMargin: "600px 0px" });
        observer.observe(node);
        return () => observer.disconnect();
    }, [canAutoLoad, feed.items.length, loadMore]);

    // Remember searches that actually produced results.
    useEffect(() => {
        if (feed.status !== "ready" || !feed.term || feed.items.length === 0 || feed.deep || feed.revalidating) return;
        setRecent((prev) => {
            if (prev[0]?.toLowerCase() === feed.term.toLowerCase()) return prev;
            return [feed.term, ...prev.filter((r) => r.toLowerCase() !== feed.term.toLowerCase())].slice(0, 6);
        });
    }, [feed.status, feed.term, feed.items.length, feed.deep, feed.revalidating]);
    useEffect(() => { writeRecent(recent); }, [recent]);

    // "/" focuses the search box from anywhere on the page.
    useEffect(() => {
        const onKey = (e) => {
            if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
            const tag = (e.target?.tagName || "").toLowerCase();
            if (tag === "input" || tag === "textarea" || e.target?.isContentEditable) return;
            e.preventDefault();
            inputRef.current?.focus();
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, []);

    const grouped = useMemo(() => groupByDay(feed.items), [feed.items]);
    const termRe = useMemo(() => buildHighlightRegex(feed.term), [feed.term]);
    const isFetching = feed.status === "loading" || feed.revalidating || feed.deep;
    const showSpinnerIcon = isFetching && !!searchTerm;

    // Dropdown (recent + suggested searches) — shown when the empty box is focused.
    const menuOpen = searchFocused && searchQuery.trim() === "";
    const menuItems = useMemo(() => {
        const rec = recent.map((text) => ({ text, kind: "recent" }));
        const sug = SUGGESTED_SEARCHES
            .filter((s) => !recent.some((r) => r.toLowerCase() === s.toLowerCase()))
            .map((text) => ({ text, kind: "suggested" }));
        return [...rec, ...sug];
    }, [recent]);
    useEffect(() => { setMenuIdx(-1); }, [menuOpen, recent.length]);

    const pickSearch = (text) => {
        setSearchQuery(text);
        commitSearchNow(text);
        inputRef.current?.blur();
    };
    const clearSearch = () => {
        setSearchQuery("");
        setSearchTerm("");
        inputRef.current?.focus();
    };
    const onSearchKeyDown = (e) => {
        if (e.key === "ArrowDown" && menuOpen && menuItems.length) {
            e.preventDefault(); setMenuIdx((i) => (i + 1) % menuItems.length);
        } else if (e.key === "ArrowUp" && menuOpen && menuItems.length) {
            e.preventDefault(); setMenuIdx((i) => (i <= 0 ? menuItems.length - 1 : i - 1));
        } else if (e.key === "Enter") {
            e.preventDefault();
            if (menuOpen && menuIdx >= 0 && menuItems[menuIdx]) pickSearch(menuItems[menuIdx].text);
            else { commitSearchNow(searchQuery); inputRef.current?.blur(); }
        } else if (e.key === "Escape") {
            if (searchQuery) clearSearch(); else inputRef.current?.blur();
        }
    };

    const typedTooShort = cleanSearchTerm(searchQuery).length === 1;

    const saveFilter = (query) => {
        const next = [...customFilters];
        if (editingFilter !== null) {
            next[editingFilter] = query;
        } else {
            next.push(query);
        }
        setCustomFilters(next);
        try { localStorage.setItem("te_ann_filters", JSON.stringify(next)); } catch {}
        const newIdx = editingFilter !== null ? editingFilter : next.length - 1;
        setActiveFilter(newIdx);
        setShowFilterModal(false);
        setEditingFilter(null);
        // fetchPage will fire automatically via the activeFilter useEffect
    };

    const removeFilter = (idx) => {
        const next = customFilters.filter((_, i) => i !== idx);
        setCustomFilters(next);
        try { localStorage.setItem("te_ann_filters", JSON.stringify(next)); } catch {}
        if (activeFilter === idx) setActiveFilter("all");
    };

    // New query → collapse any open rows and return to the top of the feed.
    useEffect(() => { setExpanded(new Set()); }, [queryKey]);

    const searchFor = useCallback((text) => {
        setSearchQuery(text);
        commitSearchNow(text);
        rootRef.current?.scrollTo?.({ top: 0, behavior: "smooth" });
    }, [commitSearchNow]);

    const closeModal = useCallback(() => { setShowFilterModal(false); setEditingFilter(null); }, []);

    const tabs = [
        { id: "all", label: "All" },
        { id: "important", label: "Important", sw: tk.amber },
        { id: "results", label: "Results", sw: hueColor(tk, 158) },
    ];
    const scopeText = activeFilter === "important" ? "Showing non-recurring filings flagged as important"
        : activeFilter === "results" ? "Showing financial results"
            : typeof activeFilter === "number" ? <>Saved filter <strong>{customFilters[activeFilter]}</strong></>
                : "Showing every filing, newest first";
    const loadedCount = feed.items.length;
    const refreshing = feed.revalidating || (feed.status === "loading" && loadedCount > 0);

    return (
        <div className="an" ref={rootRef}>
            <AnnStyles tk={tk} />
            <div className="an-wrap">
                {/* ── Header ── */}
                <header className="an-head">
                    <div>
                        <div className="an-eyebrow">FinEdge · Corporate filings</div>
                        <h1 className="an-h1">Announcements</h1>
                        <p className="an-lede">Results, board outcomes, orders, deals and management changes from listed companies, as they are filed.</p>
                    </div>
                    <div className="an-headr">
                        <span className="an-live"><span className="an-dot" />Live feed</span>
                        <button type="button" className="an-btn" onClick={() => load({ force: true })} disabled={feed.status === "loading" && !loadedCount} title="Refresh">
                            <span className={refreshing ? "spin" : ""}>{IC.refresh}</span>Refresh
                        </button>
                    </div>
                </header>

                {/* ── Sticky toolbar ── */}
                <div className="an-bar">
                    <div className="an-barcard">
                        <div className="an-search" role="search">
                            <div className={`an-sbox${searchFocused ? " focus" : ""}`}>
                                <span className="an-sico">{showSpinnerIcon ? <span className="an-spinner" /> : IC.search}</span>
                                <input
                                    ref={inputRef} className="an-input" type="search"
                                    value={searchQuery}
                                    onChange={(e) => setSearchQuery(e.target.value)}
                                    onKeyDown={onSearchKeyDown}
                                    onFocus={() => setSearchFocused(true)}
                                    onBlur={() => setSearchFocused(false)}
                                    placeholder={isMobile ? "Ticker, company or keyword" : "Search by ticker, company or keyword…"}
                                    aria-label="Search announcements"
                                    autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false}
                                    enterKeyHint="search" maxLength={80}
                                />
                                {searchQuery ? (
                                    <button type="button" className="an-clear" onClick={clearSearch} aria-label="Clear search">{IC.x}</button>
                                ) : !isMobile && <kbd className="an-kbd" aria-hidden="true">/</kbd>}
                                {isFetching && <div className="an-progress" aria-hidden="true"><i /></div>}
                            </div>
                            {typedTooShort && <div className="an-hint">Keep typing — at least 2 characters.</div>}

                            {menuOpen && menuItems.length > 0 && (
                                <div className="an-menu" onMouseDown={(e) => e.preventDefault()}>
                                    {recent.length > 0 && (
                                        <>
                                            <div className="an-menu-h"><span>Recent</span><button type="button" className="an-link" onClick={() => setRecent([])}>Clear</button></div>
                                            {recent.map((text, i) => (
                                                <div key={text} role="button" tabIndex={-1}
                                                    className={`an-menu-row${menuIdx === i ? " on" : ""}`}
                                                    onClick={() => pickSearch(text)} onMouseEnter={() => setMenuIdx(i)}>
                                                    <span className="ic">{IC.clock}</span>
                                                    <span className="t">{text}</span>
                                                    <button type="button" className="rm" aria-label={`Remove ${text}`}
                                                        onClick={(e) => { e.stopPropagation(); setRecent((prev) => prev.filter((r) => r !== text)); }}>{IC.x}</button>
                                                </div>
                                            ))}
                                        </>
                                    )}
                                    {menuItems.some(it => it.kind === "suggested") && (
                                        <>
                                            <div className="an-menu-h" style={{ marginTop: recent.length ? 6 : 0 }}><span>Try searching</span></div>
                                            <div className="an-chips">
                                                {menuItems.map((it, i) => it.kind === "suggested" && (
                                                    <button key={it.text} type="button" className={`an-pill${menuIdx === i ? " on" : ""}`}
                                                        onClick={() => pickSearch(it.text)} onMouseEnter={() => setMenuIdx(i)}>{it.text}</button>
                                                ))}
                                            </div>
                                        </>
                                    )}
                                </div>
                            )}
                        </div>

                        <div className="an-seg" role="tablist" aria-label="Feed">
                            {tabs.map(t => (
                                <button key={t.id} type="button" role="tab" aria-selected={activeFilter === t.id}
                                    className={activeFilter === t.id ? "on" : ""} onClick={() => setActiveFilter(t.id)}>
                                    {t.sw && <span className="sw" style={{ background: t.sw }} />}{t.label}
                                </button>
                            ))}
                        </div>
                    </div>

                    <div className="an-saved">
                        {customFilters.length > 0 && <span className="an-saved-l">Saved</span>}
                        {customFilters.map((f, i) => (
                            <span key={`${i}-${f}`} className={`an-sf${activeFilter === i ? " on" : ""}`}>
                                <button type="button" onClick={() => setActiveFilter(i)} title={f} style={{ minWidth: 0 }}><span className="lbl">{f}</span></button>
                                <button type="button" className="mini" title="Edit filter" aria-label={`Edit ${f}`}
                                    onClick={() => { setEditingFilter(i); setShowFilterModal(true); }}>{IC.edit}</button>
                                <button type="button" className="mini rm" title="Remove filter" aria-label={`Remove ${f}`}
                                    onClick={() => removeFilter(i)}>{IC.x}</button>
                            </span>
                        ))}
                        <button type="button" className="an-addf" onClick={() => { setEditingFilter(null); setShowFilterModal(true); }}>
                            {IC.plus}{customFilters.length ? "New filter" : "Track a topic"}
                        </button>
                    </div>
                </div>

                {/* ── Meta line ── */}
                <div className="an-meta" aria-live="polite">
                    {searchTerm ? (
                        <span>
                            Results for <strong>“{searchTerm}”</strong>
                            {feed.status === "ready" && feed.term === searchTerm && loadedCount > 0 && (
                                <> · <span className="an-mono">{loadedCount}{feed.hasMore ? "+" : ""}</span> filing{loadedCount === 1 && !feed.hasMore ? "" : "s"}</>
                            )}
                        </span>
                    ) : <span>{scopeText}</span>}
                    {feed.deep && <span className="an-badge"><span className="an-spinner" />Searching filing text…</span>}
                    {!feed.deep && refreshing && <span className="an-badge"><span className="an-spinner" />Updating</span>}
                    {searchTerm && <button type="button" className="an-link" style={{ marginLeft: "auto" }} onClick={clearSearch}>Clear search</button>}
                </div>

                {feed.notice === "deep-unavailable" && (
                    <div className="an-notice" role="status">
                        <span style={{ flex: 1, minWidth: 220 }}><strong>Showing ticker &amp; company matches.</strong> Searching inside filing text is busy right now.</span>
                        <button type="button" className="an-btn" onClick={() => load({ force: true })}>Search again</button>
                    </div>
                )}

                {/* ── Feed + aside ── */}
                <div className="an-grid">
                    <div style={{ minWidth: 0 }}>
                        {feed.status === "error" ? (
                            <ErrorState tk={tk} error={feed.error} searching={!!searchTerm} onRetry={() => load({ force: true })} onClear={clearSearch} />
                        ) : feed.status === "loading" && loadedCount === 0 ? (
                            <div aria-busy="true">
                                <span style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }}>Loading announcements…</span>
                                <SkeletonList count={6} />
                            </div>
                        ) : grouped.length === 0 ? (
                            <EmptyState tk={tk} term={searchTerm} canWiden={activeFilter !== "all"} onClear={clearSearch} onWiden={() => setActiveFilter("all")} />
                        ) : (
                            <div className={`an-feed${feed.status === "loading" ? " dim" : ""}`} aria-busy={feed.status === "loading"}>
                                {grouped.map(g => (
                                    <section key={g.key} className="an-day">
                                        <div className="an-dayh">
                                            <span className="l">{g.label}</span>
                                            <span className="s">{g.sub}</span>
                                            <span className="rule" />
                                            <span className="n">{g.items.length} {g.items.length === 1 ? "FILING" : "FILINGS"}</span>
                                        </div>
                                        <div className="an-list">
                                            {g.items.map(item => (
                                                <AnnouncementRow
                                                    key={item.seq_id ?? `${item.symbol}-${item.announcement_datetime}`}
                                                    item={item} tk={tk} termRe={termRe} now={now} isToday={g.isToday}
                                                    expanded={expanded.has(item.seq_id)} onToggle={toggleRow} openTicker={openTicker}
                                                />
                                            ))}
                                        </div>
                                    </section>
                                ))}

                                {feed.hasMore && !feed.deep && <div ref={sentinelRef} style={{ height: 1 }} />}
                                {feed.hasMore && !feed.deep && (
                                    feed.loadingMore ? <SkeletonList count={2} />
                                        : feed.moreError ? (
                                            <div className="an-more" style={{ gap: 10, alignItems: "center", fontSize: 13, color: tk.sub }}>
                                                Couldn’t load more announcements.
                                                <button type="button" className="an-link" onClick={loadMore}>Try again</button>
                                            </div>
                                        ) : (
                                            <div className="an-more"><button type="button" className="an-btn" onClick={loadMore}>Load more {IC.chev}</button></div>
                                        )
                                )}
                                {!feed.hasMore && feed.status === "ready" && (
                                    <div className="an-end">{searchTerm ? "End of results" : "You’re all caught up"}</div>
                                )}
                            </div>
                        )}
                    </div>
                    {feed.status !== "error" && <FeedAside tk={tk} items={feed.items} onSearch={searchFor} />}
                </div>
            </div>

            {showFilterModal && (
                <FilterModal
                    existing={editingFilter !== null ? customFilters[editingFilter] : ""}
                    onSave={saveFilter}
                    onClose={closeModal}
                />
            )}
        </div>
    );
}
