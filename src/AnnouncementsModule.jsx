import { useState, useEffect, useCallback, useRef, useMemo, memo } from "react";

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;
const ANNOUNCEMENTS_SELECT = "seq_id,symbol,company_name,category,announcement_text,announcement_datetime,attachment_url,industry,tags,priority";


function groupByDate(items) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);

    const groups = {};
    items.forEach((item) => {
        const d = new Date(item.announcement_datetime);
        d.setHours(0, 0, 0, 0);
        let label;
        if (d.getTime() === today.getTime()) label = "Today";
        else if (d.getTime() === yesterday.getTime()) label = "Yesterday";
        else {
            label = d.toLocaleDateString("en-IN", {
                day: "numeric",
                month: "long",
                year: "numeric",
            });
        }
        if (!groups[label]) groups[label] = [];
        groups[label].push(item);
    });
    return groups;
}

function formatTime(dt) {
    if (!dt) return "";
    const d = new Date(dt);
    return d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true });
}

// Tag pill colours
const TAG_COLORS = {
    "M&A":               { bg: "#fef3c7", color: "#92400e" },
    BOARD_MEETING:       { bg: "#dbeafe", color: "#1e40af" },
    MANAGEMENT_CHANGE:   { bg: "#fce7f3", color: "#9d174d" },
    INVESTOR_ACTIVITY:   { bg: "#d1fae5", color: "#065f46" },
    ORDER_FLOW:          { bg: "#ede9fe", color: "#5b21b6" },
    INSIDER_WINDOW:      { bg: "#fee2e2", color: "#991b1b" },
    GENERAL_UPDATE:      { bg: "#f1f5f9", color: "#475569" },
    OTHER:               { bg: "#f1f5f9", color: "#64748b" },
};

function TagPill({ tag, darkMode }) {
    const style = TAG_COLORS[tag] || TAG_COLORS.OTHER;
    return (
        <span style={{
            fontSize: 11,
            fontWeight: 600,
            letterSpacing: "0.07em",
            padding: "3px 10px",
            borderRadius: 99,
            background: darkMode ? "rgba(255,255,255,0.08)" : style.bg,
            color: darkMode ? "rgba(255,255,255,0.6)" : style.color,
            whiteSpace: "nowrap",
            textTransform: "uppercase",
        }}>
            {tag.replace(/_/g, " ")}
        </span>
    );
}

// ─── Add / Edit Filter Modal ─────────────────────────────────────────────────

const EXAMPLE_QUERIES = [
    "Mergers and de-mergers",
    "Capacity expansions",
    "Resignations",
    "Warnings",
    "Approvals and awards",
    "Concalls or presentations",
    "Electric vehicle",
    "Dividend",
    "QIP",
    "Buyback",
];

function FilterModal({ existing, onSave, onClose, T }) {
    const [query, setQuery] = useState(existing || "");
    const inputRef = useRef(null);

    useEffect(() => { inputRef.current?.focus(); }, []);

    return (
        <div style={{
            position: "fixed", inset: 0, zIndex: 9999,
            background: "rgba(0,0,0,0.45)", display: "flex",
            alignItems: "center", justifyContent: "center",
        }}
            onClick={onClose}
        >
            <div
                onClick={(e) => e.stopPropagation()}
                style={{
                    background: T.surface,
                    border: `1px solid ${T.border}`,
                    borderRadius: 14,
                    padding: "36px 40px 32px",
                    width: "min(580px, 94vw)",
                    boxShadow: "0 20px 60px rgba(0,0,0,0.25)",
                }}
            >
                <h2 style={{ margin: "0 0 8px", fontSize: 24, fontWeight: 700, color: T.text, letterSpacing: "-0.02em" }}>
                    {existing ? "Edit filter" : "Add new search filter"}
                </h2>
                <p style={{ margin: "0 0 28px", fontSize: 15, color: T.subtext, lineHeight: 1.6 }}>
                    Create a filter for tracking latest announcements.
                </p>

                <label style={{ fontSize: 14, fontWeight: 600, color: T.text, display: "block", marginBottom: 10, letterSpacing: "-0.01em" }}>
                    Query
                </label>
                <input
                    ref={inputRef}
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter" && query.trim()) onSave(query.trim()); }}
                    placeholder="e.g. merger OR acquisition"
                    style={{
                        width: "100%", padding: "13px 16px", borderRadius: 10,
                        border: `1.5px solid ${T.border}`, background: T.bg,
                        color: T.text, fontSize: 15, boxSizing: "border-box",
                        outline: "none",
                        transition: "border-color .15s",
                    }}
                    onFocus={(e) => e.target.style.borderColor = "#6366f1"}
                    onBlur={(e) => e.target.style.borderColor = T.border}
                />

                <button
                    onClick={() => query.trim() && onSave(query.trim())}
                    style={{
                        marginTop: 16, padding: "13px 26px", borderRadius: 10,
                        background: "#5b5bd6", color: "#fff",
                        border: "none", cursor: "pointer", fontWeight: 600,
                        fontSize: 14, display: "flex", alignItems: "center", gap: 6,
                        opacity: query.trim() ? 1 : 0.5,
                        letterSpacing: "0.04em",
                    }}
                >
                    SHOW RESULTS ›
                </button>

                <hr style={{ margin: "28px 0", border: "none", borderTop: `1px solid ${T.border}` }} />

                <p style={{ fontSize: 14, fontWeight: 600, color: T.text, marginBottom: 14, letterSpacing: "-0.01em" }}>Examples</p>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 24 }}>
                    {EXAMPLE_QUERIES.map((eq) => (
                        <button key={eq}
                            onClick={() => setQuery(eq)}
                            style={{
                                padding: "7px 15px", borderRadius: 8, fontSize: 13,
                                border: `1px solid ${T.border}`, background: "transparent",
                                color: T.text, cursor: "pointer",
                                transition: "background .12s",
                            }}
                            onMouseEnter={(e) => e.currentTarget.style.background = T.hover || "rgba(0,0,0,0.05)"}
                            onMouseLeave={(e) => e.currentTarget.style.background = "transparent"}
                        >
                            {eq}
                        </button>
                    ))}
                </div>

                <p style={{ fontSize: 14, fontWeight: 600, color: T.text, marginBottom: 10 }}>Query language</p>
                <ul style={{ margin: 0, padding: "0 0 0 18px", display: "flex", flexDirection: "column", gap: 8 }}>
                    {[
                        <>Results include derived words. Searching for <code>warning</code> will include <code>warned</code>.</>,
                        <>Results include partial words. Searching for <code>flag</code> will include <code>flagship</code>.</>,
                        <>Use double quotes for specific phrases: <code>"scheme of arrangement"</code>.</>,
                        <>Use <code>OR</code> to search for any of multiple terms.</>,
                        <>Prefix with <code>-</code> to exclude: <code>financial results -book -closer</code></>,
                    ].map((text, i) => (
                        <li key={i} style={{ fontSize: 13.5, color: T.subtext, lineHeight: 1.6 }}>
                            {text}
                        </li>
                    ))}
                </ul>
            </div>
        </div>
    );
}


const AnnouncementCard = memo(function AnnouncementCard({ item, T, darkMode, termRe, markStyle }) {
    const companyLabel = item.company_name
        ? (item.company_name.length > 40 ? item.company_name.slice(0, 40) + "…" : item.company_name)
        : item.symbol;
    const snippet = useMemo(() => snippetFor(item.announcement_text, termRe), [item.announcement_text, termRe]);
    const tags = useMemo(() => {
        try {
            return typeof item.tags === "string" ? JSON.parse(item.tags) : (item.tags || []);
        } catch { return []; }
    }, [item.tags]);

    return (
        <div style={{
            display: "flex", gap: 18, padding: "18px 20px",
            background: T.surface,
            border: `1px solid ${T.border}`,
            borderRadius: 14, alignItems: "flex-start",
            transition: "box-shadow .2s, border-color .2s",
            // Skip layout/paint work for cards scrolled out of view — the
            // browser treats them as roughly this size until they're near
            // the viewport, then renders them for real. Keeps long lists
            // cheap without needing a windowing library.
            contentVisibility: "auto",
            containIntrinsicSize: "0 96px",
        }}
            onMouseEnter={(e) => {
                e.currentTarget.style.boxShadow = darkMode ? "0 4px 24px rgba(0,0,0,0.45)" : "0 4px 20px rgba(0,0,0,0.09)";
                e.currentTarget.style.borderColor = darkMode ? "rgba(99,102,241,0.4)" : "#c7d2fe";
            }}
            onMouseLeave={(e) => {
                e.currentTarget.style.boxShadow = "none";
                e.currentTarget.style.borderColor = T.border;
            }}
        >
            {/* Icon / Avatar */}
            <div style={{
                width: 42, height: 42, borderRadius: 10, flexShrink: 0,
                background: darkMode ? "rgba(99,102,241,0.18)" : "#eef2ff",
                display: "flex", alignItems: "center", justifyContent: "center",
                border: `1px solid ${darkMode ? "rgba(99,102,241,0.3)" : "#c7d2fe"}`,
            }}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={darkMode ? "#818cf8" : "#6366f1"} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                    <polyline points="14 2 14 8 20 8" />
                    <line x1="16" y1="13" x2="8" y2="13" />
                    <line x1="16" y1="17" x2="8" y2="17" />
                    <polyline points="10 9 9 9 8 9" />
                </svg>
            </div>

            {/* Content */}
            <div style={{ flex: 1, minWidth: 0 }}>
                {/* Company + time row */}
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 5, flexWrap: "wrap" }}>
                    <span style={{ fontSize: 15, fontWeight: 700, color: T.text, letterSpacing: "-0.01em" }}>
                        <Highlight text={companyLabel} re={termRe} markStyle={markStyle} />
                    </span>
                    <span style={{
                        fontSize: 12, fontWeight: 600, color: "#6366f1",
                        background: darkMode ? "rgba(99,102,241,0.15)" : "#eef2ff",
                        padding: "2px 8px", borderRadius: 5,
                        letterSpacing: "0.02em",
                    }}>
                        <Highlight text={item.symbol} re={termRe} markStyle={markStyle} />
                    </span>
                    {item.industry && (
                        <span style={{ fontSize: 13, color: T.subtext }}>· {item.industry}</span>
                    )}
                    <span style={{ fontSize: 13, color: T.subtext, marginLeft: "auto", whiteSpace: "nowrap" }}>
                        {formatTime(item.announcement_datetime)}
                    </span>
                </div>

                {/* Category / title link */}
                <a
                    href={item.attachment_url || undefined}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{
                        fontSize: 15, fontWeight: 500,
                        color: "#5b5bd6",
                        textDecoration: "none",
                        display: "inline-flex", alignItems: "center", gap: 5,
                        lineHeight: 1.5,
                    }}
                    onMouseEnter={(e) => e.currentTarget.style.textDecoration = "underline"}
                    onMouseLeave={(e) => e.currentTarget.style.textDecoration = "none"}
                >
                    <Highlight text={item.category} re={termRe} markStyle={markStyle} />
                    {item.attachment_url && (
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0, opacity: 0.7 }}>
                            <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
                        </svg>
                    )}
                </a>

                {/* Announcement text summary */}
                {item.announcement_text && (
                    <p style={{
                        margin: "6px 0 0", fontSize: 13.5, color: T.subtext,
                        lineHeight: 1.65,
                        display: "-webkit-box",
                        WebkitLineClamp: 2,
                        WebkitBoxOrient: "vertical",
                        overflow: "hidden",
                    }}>
                        <Highlight text={snippet} re={termRe} markStyle={markStyle} />
                    </p>
                )}

                {/* Tags */}
                {tags.filter(t => t !== "OTHER").length > 0 && (
                    <div style={{ display: "flex", gap: 6, marginTop: 10, flexWrap: "wrap" }}>
                        {tags.filter(t => t !== "OTHER").map((tag) => (
                            <TagPill key={tag} tag={tag} darkMode={darkMode} />
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
});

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

// ─── Loading / error / empty states ──────────────────────────────────────────

function SkeletonCards({ T, darkMode, count = 5 }) {
    const base = darkMode ? "rgba(255,255,255,0.06)" : "rgba(15,23,42,0.06)";
    const shine = darkMode ? "rgba(255,255,255,0.12)" : "rgba(15,23,42,0.11)";
    const bar = (w, h = 12, extra = {}) => (
        <div style={{
            width: w, height: h, borderRadius: 6,
            background: `linear-gradient(90deg, ${base} 25%, ${shine} 50%, ${base} 75%)`,
            backgroundSize: "200% 100%", animation: "te-shimmer 1.4s ease-in-out infinite", ...extra,
        }} />
    );
    return (
        <div aria-hidden="true" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {Array.from({ length: count }).map((_, i) => (
                <div key={i} style={{
                    display: "flex", gap: 18, padding: "18px 20px", background: T.surface,
                    border: `1px solid ${T.border}`, borderRadius: 14, alignItems: "flex-start",
                    opacity: 1 - i * 0.12,
                }}>
                    {bar(42, 42, { borderRadius: 10, flexShrink: 0 })}
                    <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 10 }}>
                        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                            {bar(180, 15)}{bar(64, 18, { borderRadius: 5 })}
                        </div>
                        {bar("62%", 13)}
                        {bar("88%", 11)}
                    </div>
                </div>
            ))}
        </div>
    );
}

const primaryBtn = {
    padding: "10px 20px", borderRadius: 10, border: "none", cursor: "pointer",
    background: "linear-gradient(135deg,#6366f1,#5b5bd6)", color: "#fff",
    fontSize: 14, fontWeight: 600, letterSpacing: "0.01em",
    boxShadow: "0 10px 22px -12px rgba(99,102,241,0.9)",
};

function StateCard({ T, darkMode, tint, icon, title, body, children }) {
    return (
        <div role="status" style={{
            display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center",
            padding: "56px 24px", borderRadius: 18,
            border: `1px solid ${T.border}`,
            background: darkMode ? "rgba(255,255,255,0.02)" : "linear-gradient(180deg, rgba(99,102,241,0.035), transparent 60%)",
            animation: "te-pop .25s ease both",
        }}>
            <div style={{
                width: 56, height: 56, borderRadius: 16, display: "flex", alignItems: "center", justifyContent: "center",
                background: `${tint}1f`, border: `1px solid ${tint}40`, color: tint, marginBottom: 18,
            }}>{icon}</div>
            <div style={{ fontSize: 18, fontWeight: 650, color: T.text, letterSpacing: "-0.015em", marginBottom: 8 }}>{title}</div>
            <div style={{ fontSize: 14, color: T.subtext, lineHeight: 1.65, maxWidth: 440, marginBottom: 22 }}>{body}</div>
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap", justifyContent: "center" }}>{children}</div>
        </div>
    );
}

function ErrorState({ T, darkMode, error, searching, onRetry, onClear }) {
    const offline = error?.kind === "network";
    const icon = offline ? (
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <line x1="2" y1="2" x2="22" y2="22" /><path d="M8.5 16.4a5 5 0 0 1 7 0" /><path d="M2 8.8a15 15 0 0 1 4.2-2.6" /><path d="M10.7 5.1A15 15 0 0 1 22 8.8" /><path d="M5 12.9a10 10 0 0 1 5.2-2.8" /><path d="M13.8 10.1A10 10 0 0 1 19 12.9" /><line x1="12" y1="20" x2="12.01" y2="20" />
        </svg>
    ) : (
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" /><line x1="12" y1="9" x2="12" y2="13" /><line x1="12" y1="17" x2="12.01" y2="17" />
        </svg>
    );
    return (
        <StateCard T={T} darkMode={darkMode} tint={offline ? "#64748b" : "#f59e0b"} icon={icon}
            title={error?.title || "Announcements are temporarily unavailable"}
            body={error?.body || "Please try again."}>
            <button onClick={onRetry} style={primaryBtn}>Try again</button>
            {searching && (
                <button onClick={onClear} style={{
                    padding: "10px 18px", borderRadius: 10, cursor: "pointer", fontSize: 14, fontWeight: 500,
                    background: "transparent", color: T.text, border: `1.5px solid ${T.border}`,
                }}>Clear search</button>
            )}
        </StateCard>
    );
}

function EmptyState({ T, darkMode, term, canWiden, onClear, onWiden }) {
    return (
        <StateCard T={T} darkMode={darkMode} tint="#6366f1"
            icon={
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" /><line x1="8.5" y1="8.5" x2="13.5" y2="13.5" /><line x1="13.5" y1="8.5" x2="8.5" y2="13.5" />
                </svg>
            }
            title={term ? `No announcements found for “${term}”` : "No announcements yet"}
            body={term
                ? "Check the spelling, or try a ticker (e.g. RELIANCE), a company name, or a broader keyword."
                : "No announcements match the current filter."}>
            {term && <button onClick={onClear} style={primaryBtn}>Clear search</button>}
            {term && canWiden && (
                <button onClick={onWiden} style={{
                    padding: "10px 18px", borderRadius: 10, cursor: "pointer", fontSize: 14, fontWeight: 500,
                    background: "transparent", color: T.text, border: `1.5px solid ${T.border}`,
                }}>Search all announcements</button>
            )}
        </StateCard>
    );
}

export default function AnnouncementsModule({ T }) {
    const darkMode = T?.bg === "#0f1117" || T?.bg === "#111827" || (T?.bg && parseInt(T.bg.replace("#",""), 16) < 0x888888 * 3 / 3);
    const [isMobile, setIsMobile] = useState(() => window.innerWidth < 768);

    useEffect(() => {
        const handler = () => setIsMobile(window.innerWidth < 768);
        window.addEventListener("resize", handler);
        return () => window.removeEventListener("resize", handler);
    }, []);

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

    const grouped = useMemo(() => groupByDate(feed.items), [feed.items]);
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
    const markStyle = {
        background: darkMode ? "rgba(129,140,248,0.30)" : "rgba(99,102,241,0.16)",
        color: "inherit", borderRadius: 3, padding: "0 1px",
    };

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

    const filterBarStyle = {
        display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap",
        padding: "0 0 18px",
    };

    const tabStyle = (active) => ({
        padding: "8px 18px", borderRadius: 8, border: `1.5px solid ${active ? "#5b5bd6" : T.border}`,
        background: active ? (darkMode ? "rgba(91,91,214,0.18)" : "#eef2ff") : "transparent",
        color: active ? "#5b5bd6" : T.subtext,
        fontSize: 14, fontWeight: active ? 600 : 400,
        cursor: "pointer", transition: "all .15s",
        display: "flex", alignItems: "center", gap: 6,
    });

    return (
        <div style={{
            width: "100%", minHeight: "100%", overflowY: "auto",
            boxSizing: "border-box", fontFamily: "inherit",
            color: T.text, background: T.bg,
            padding: isMobile ? "0" : "22px 28px 36px",
        }}>
        <div style={{
            width: "100%", maxWidth: isMobile ? "100%" : 1400,
            margin: "0 auto", minHeight: "100%",
            background: T.shellBg || T.surface,
            border: isMobile ? "none" : `1px solid ${T.border}`,
            borderRadius: isMobile ? 0 : ((T.radiusLg || 16) + 6),
            boxShadow: T.shadow,
            overflow: "hidden",
            padding: isMobile ? "16px" : "28px 32px",
            boxSizing: "border-box",
        }}>
            {/* Header */}
            <div style={{ marginBottom: 32 }}>
                <div style={{ fontSize: 12, color: T.subtext, marginBottom: 8, display: "flex", gap: 6, letterSpacing: "0.02em" }}>
                    <span style={{ color: "#5b5bd6", cursor: "pointer" }}>Fundamentals</span>
                    <span>›</span>
                    <span>Announcements</span>
                </div>
                <h1 style={{ margin: 0, fontSize: 32, fontWeight: 700, color: T.text, letterSpacing: "-0.03em", lineHeight: 1.15 }}>
                    Latest Announcements
                </h1>
                <p style={{ margin: "8px 0 0", fontSize: 15, color: T.subtext, lineHeight: 1.6 }}>
                    Corporate disclosures and regulatory filings from listed companies
                </p>
            </div>

            {/* Filter bar */}
            <div style={{ marginBottom: 16 }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: T.subtext, marginBottom: 12, textTransform: "uppercase", letterSpacing: "0.09em" }}>
                    Filters
                </div>
                <div style={filterBarStyle}>
                    <button style={tabStyle(activeFilter === "all")} onClick={() => setActiveFilter("all")}>
                        All
                    </button>
                    <button style={tabStyle(activeFilter === "important")} onClick={() => setActiveFilter("important")}>
                        Important
                    </button>
                    <button style={tabStyle(activeFilter === "results")} onClick={() => setActiveFilter("results")}>
                        Results
                    </button>

                    {/* Custom filters */}
                    {customFilters.map((f, i) => (
                        <div key={i} style={{ position: "relative", display: "flex" }}>
                            <button
                                style={{ ...tabStyle(activeFilter === i), paddingRight: 8 }}
                                onClick={() => setActiveFilter(i)}
                            >
                                {f.length > 20 ? f.slice(0, 20) + "…" : f}
                            </button>
                            <button
                                title="Edit"
                                onClick={(e) => { e.stopPropagation(); setEditingFilter(i); setShowFilterModal(true); }}
                                style={{ marginLeft: -1, padding: "0 5px", borderTop: `1.5px solid ${activeFilter === i ? "#5b5bd6" : T.border}`, borderRight: `1.5px solid ${activeFilter === i ? "#5b5bd6" : T.border}`, borderBottom: `1.5px solid ${activeFilter === i ? "#5b5bd6" : T.border}`, borderLeft: "none", borderRadius: "0 7px 7px 0", background: "transparent", cursor: "pointer", color: T.subtext, fontSize: 12, transition: "background .12s" }}
                            >✎</button>
                            <button
                                title="Remove"
                                onClick={(e) => { e.stopPropagation(); removeFilter(i); }}
                                style={{ padding: "0 5px", borderTop: `1.5px solid ${activeFilter === i ? "#5b5bd6" : T.border}`, borderRight: `1.5px solid ${activeFilter === i ? "#5b5bd6" : T.border}`, borderBottom: `1.5px solid ${activeFilter === i ? "#5b5bd6" : T.border}`, borderLeft: "none", borderRadius: "0 7px 7px 0", marginLeft: -1, background: "transparent", cursor: "pointer", color: "#ef4444", fontSize: 12, transition: "background .12s" }}
                            >×</button>
                        </div>
                    ))}

                    <button
                        style={{ ...tabStyle(false), color: "#5b5bd6", borderStyle: "dashed" }}
                        onClick={() => { setEditingFilter(null); setShowFilterModal(true); }}
                    >
                        + Add Filter
                    </button>
                </div>

                {/* Context line */}
                <div style={{ fontSize: 13.5, color: T.subtext, marginBottom: 4, lineHeight: 1.6 }}>
                    {activeFilter === "important" && (
                        <>Showing <strong>non-recurring announcements</strong> identified by machine.</>
                    )}
                    {activeFilter === "all" && <>Showing all announcements.</>}
                    {activeFilter === "results" && <>Showing financial results announcements.</>}
                    {typeof activeFilter === "number" && (
                        <>Showing results for: <strong>{customFilters[activeFilter]}</strong></>
                    )}
                </div>
            </div>


            {/* Search — sticky on mobile so it stays reachable while scrolling a long list */}
            <style>{`
                @keyframes te-spin { to { transform: rotate(360deg); } }
                @keyframes te-shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }
                @keyframes te-bar { 0% { transform: translateX(-100%); } 100% { transform: translateX(350%); } }
                @keyframes te-pop { from { opacity: 0; transform: translateY(6px) scale(.985); } to { opacity: 1; transform: none; } }
                .te-ann-input::placeholder { color: ${T.subtext}; opacity: .75; }
                .te-ann-input::-webkit-search-cancel-button { display: none; }
                @media (prefers-reduced-motion: reduce) {
                    [style*="te-shimmer"], [style*="te-bar"], [style*="te-pop"] { animation: none !important; }
                }
            `}</style>
            <div role="search" style={{
                position: isMobile ? "sticky" : "relative",
                top: isMobile ? 0 : undefined,
                zIndex: isMobile ? 20 : 10,
                background: isMobile ? (T.shellBg || T.surface) : undefined,
                paddingTop: isMobile ? 6 : undefined,
                paddingBottom: isMobile ? 10 : undefined,
                maxWidth: isMobile ? "100%" : 580,
                marginBottom: isMobile ? 6 : 18,
            }}>
                <div style={{
                    position: "relative", display: "flex", alignItems: "center", height: 52,
                    borderRadius: 14, overflow: "hidden", background: T.surface,
                    border: `1.5px solid ${searchFocused ? "#6366f1" : T.border}`,
                    boxShadow: searchFocused
                        ? "0 0 0 4px rgba(99,102,241,0.14), 0 14px 34px -16px rgba(99,102,241,0.55)"
                        : (darkMode ? "none" : "0 1px 2px rgba(15,23,42,0.05)"),
                    transition: "border-color .15s, box-shadow .2s",
                }}>
                    <span aria-hidden="true" style={{ width: 48, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                        {showSpinnerIcon ? (
                            <span style={{
                                width: 16, height: 16, borderRadius: "50%",
                                border: `2px solid ${darkMode ? "rgba(129,140,248,0.3)" : "#c7d2fe"}`,
                                borderTopColor: "#6366f1", animation: "te-spin .7s linear infinite",
                            }} />
                        ) : (
                            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke={searchFocused ? "#6366f1" : T.subtext} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" style={{ transition: "stroke .15s" }}>
                                <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
                            </svg>
                        )}
                    </span>
                    <input
                        ref={inputRef}
                        className="te-ann-input"
                        type="search"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        onKeyDown={onSearchKeyDown}
                        onFocus={() => setSearchFocused(true)}
                        onBlur={() => setSearchFocused(false)}
                        placeholder="Search by ticker, company, or keyword…"
                        aria-label="Search announcements"
                        autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false}
                        enterKeyHint="search" maxLength={80}
                        style={{
                            flex: 1, minWidth: 0, height: "100%", border: "none", outline: "none",
                            background: "transparent", color: T.text, fontSize: 15.5,
                            fontFamily: "inherit", padding: 0,
                        }}
                    />
                    {searchQuery ? (
                        <button
                            type="button" onClick={clearSearch} aria-label="Clear search"
                            style={{
                                width: 24, height: 24, borderRadius: "50%", border: "none", margin: "0 14px 0 8px",
                                background: darkMode ? "rgba(255,255,255,0.12)" : "rgba(15,23,42,0.08)",
                                color: T.subtext, cursor: "pointer", padding: 0, flexShrink: 0,
                                display: "flex", alignItems: "center", justifyContent: "center",
                            }}
                        >
                            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round"><line x1="6" y1="6" x2="18" y2="18" /><line x1="18" y1="6" x2="6" y2="18" /></svg>
                        </button>
                    ) : !isMobile && (
                        <kbd aria-hidden="true" style={{
                            margin: "0 14px 0 8px", padding: "2px 8px", borderRadius: 6, fontSize: 12, fontFamily: "inherit",
                            color: T.subtext, border: `1px solid ${T.border}`, background: darkMode ? "rgba(255,255,255,0.04)" : "rgba(15,23,42,0.03)",
                        }}>/</kbd>
                    )}
                    {isFetching && (
                        <div aria-hidden="true" style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: 2, overflow: "hidden" }}>
                            <div style={{ width: "30%", height: "100%", background: "linear-gradient(90deg, transparent, #6366f1, transparent)", animation: "te-bar 1.1s ease-in-out infinite" }} />
                        </div>
                    )}
                </div>

                {typedTooShort && (
                    <div style={{ fontSize: 12.5, color: T.subtext, margin: "8px 4px 0" }}>Keep typing — at least 2 characters.</div>
                )}

                {/* Recent + suggested searches */}
                {menuOpen && menuItems.length > 0 && (
                    <div
                        onMouseDown={(e) => e.preventDefault()}
                        style={{
                            position: "absolute", top: 60, left: 0, right: 0, zIndex: 30, padding: 10,
                            background: T.surface, border: `1px solid ${T.border}`, borderRadius: 14,
                            boxShadow: darkMode ? "0 20px 50px -12px rgba(0,0,0,0.65)" : "0 20px 50px -14px rgba(15,23,42,0.28)",
                            animation: "te-pop .16s ease both",
                        }}
                    >
                        {recent.length > 0 && (
                            <>
                                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "4px 8px 6px" }}>
                                    <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.09em", textTransform: "uppercase", color: T.subtext }}>Recent</span>
                                    <button type="button" onClick={() => setRecent([])} style={{ background: "none", border: "none", color: "#6366f1", fontSize: 12, cursor: "pointer", padding: 0 }}>Clear</button>
                                </div>
                                {recent.map((text, i) => (
                                    <div
                                        key={text}
                                        role="button" tabIndex={-1}
                                        onClick={() => pickSearch(text)}
                                        onMouseEnter={() => setMenuIdx(i)}
                                        style={{
                                            display: "flex", alignItems: "center", gap: 10, padding: "9px 10px", borderRadius: 9, cursor: "pointer",
                                            background: menuIdx === i ? (darkMode ? "rgba(99,102,241,0.16)" : "#eef2ff") : "transparent",
                                            color: T.text, fontSize: 14,
                                        }}
                                    >
                                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={T.subtext} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" /></svg>
                                        <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{text}</span>
                                        <button
                                            type="button" aria-label={`Remove ${text}`}
                                            onClick={(e) => { e.stopPropagation(); setRecent((prev) => prev.filter((r) => r !== text)); }}
                                            style={{ background: "none", border: "none", color: T.subtext, cursor: "pointer", fontSize: 16, lineHeight: 1, padding: "0 4px" }}
                                        >×</button>
                                    </div>
                                ))}
                            </>
                        )}
                        <div style={{ padding: recent.length ? "12px 8px 6px" : "4px 8px 6px", fontSize: 11, fontWeight: 700, letterSpacing: "0.09em", textTransform: "uppercase", color: T.subtext }}>Try searching</div>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, padding: "2px 8px 6px" }}>
                            {menuItems.map((it, i) => it.kind === "suggested" && (
                                <button
                                    key={it.text} type="button" onClick={() => pickSearch(it.text)}
                                    onMouseEnter={() => setMenuIdx(i)}
                                    style={{
                                        padding: "6px 13px", borderRadius: 99, fontSize: 13, cursor: "pointer", color: T.text,
                                        border: `1px solid ${menuIdx === i ? "#6366f1" : T.border}`,
                                        background: menuIdx === i ? (darkMode ? "rgba(99,102,241,0.16)" : "#eef2ff") : "transparent",
                                        transition: "all .12s",
                                    }}
                                >{it.text}</button>
                            ))}
                        </div>
                    </div>
                )}
            </div>

            {/* Result summary */}
            {searchTerm && (
                <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", margin: "0 0 16px", fontSize: 13.5, color: T.subtext }}>
                    <span aria-live="polite">
                        Results for <strong style={{ color: T.text }}>“{searchTerm}”</strong>
                        {feed.status === "ready" && feed.term === searchTerm && feed.items.length > 0 && (
                            <> · {feed.items.length}{feed.hasMore ? "+" : ""} announcement{feed.items.length === 1 && !feed.hasMore ? "" : "s"}</>
                        )}
                    </span>
                    {feed.deep && (
                        <span style={{
                            display: "inline-flex", alignItems: "center", gap: 7, padding: "3px 11px", borderRadius: 99, fontSize: 12,
                            color: "#6366f1", background: darkMode ? "rgba(99,102,241,0.14)" : "#eef2ff",
                            border: `1px solid ${darkMode ? "rgba(99,102,241,0.3)" : "#c7d2fe"}`,
                        }}>
                            <span style={{ width: 10, height: 10, borderRadius: "50%", border: "2px solid rgba(99,102,241,0.3)", borderTopColor: "#6366f1", animation: "te-spin .7s linear infinite" }} />
                            Searching announcement text…
                        </span>
                    )}
                    <button type="button" onClick={clearSearch} style={{ background: "none", border: "none", color: "#6366f1", cursor: "pointer", fontSize: 13, padding: 0, marginLeft: "auto" }}>Clear search</button>
                </div>
            )}

            {/* Soft notice: full-text arm was unavailable, ticker/company matches are still shown */}
            {feed.notice === "deep-unavailable" && (
                <div role="status" style={{
                    display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 16, padding: "12px 16px", borderRadius: 12,
                    background: darkMode ? "rgba(245,158,11,0.10)" : "#fffbeb",
                    border: `1px solid ${darkMode ? "rgba(245,158,11,0.28)" : "#fde68a"}`,
                    color: darkMode ? "#fbbf24" : "#92400e", fontSize: 13.5, lineHeight: 1.5,
                }}>
                    <span style={{ flex: 1, minWidth: 220 }}>
                        <strong>Showing ticker &amp; company matches.</strong> Searching inside announcement text is busy right now.
                    </span>
                    <button type="button" onClick={() => load({ force: true })} style={{
                        padding: "6px 14px", borderRadius: 8, cursor: "pointer", fontSize: 13, fontWeight: 600,
                        background: "transparent", color: "inherit", border: "1px solid currentColor",
                    }}>Search again</button>
                </div>
            )}

            {/* Content */}
            {feed.status === "error" ? (
                <ErrorState T={T} darkMode={darkMode} error={feed.error} searching={!!searchTerm}
                    onRetry={() => load({ force: true })} onClear={clearSearch} />
            ) : feed.status === "loading" && feed.items.length === 0 ? (
                <div aria-busy="true" aria-live="polite">
                    <span style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }}>Loading announcements…</span>
                    <SkeletonCards T={T} darkMode={darkMode} count={6} />
                </div>
            ) : Object.keys(grouped).length === 0 ? (
                <EmptyState T={T} darkMode={darkMode} term={searchTerm} canWiden={activeFilter !== "all"}
                    onClear={clearSearch} onWiden={() => setActiveFilter("all")} />
            ) : (
                <div
                    aria-busy={feed.status === "loading"}
                    style={{
                        display: "flex", flexDirection: "column", gap: 28,
                        opacity: feed.status === "loading" ? 0.5 : 1, transition: "opacity .2s",
                    }}
                >
                    {Object.entries(grouped).map(([dateLabel, items]) => (
                        <div key={dateLabel} style={{ contentVisibility: "auto", containIntrinsicSize: "0 400px" }}>
                            {/* Date group header */}
                            <div style={{
                                fontSize: 13, fontWeight: 700, color: T.subtext,
                                marginBottom: 14, paddingBottom: 10,
                                borderBottom: `1px solid ${T.border}`,
                                letterSpacing: "0.06em", textTransform: "uppercase",
                            }}>
                                {dateLabel}
                            </div>

                            {/* Cards */}
                            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                                {items.map((item) => (
                                    <AnnouncementCard
                                        key={item.seq_id}
                                        item={item}
                                        T={T}
                                        darkMode={darkMode}
                                        termRe={termRe}
                                        markStyle={markStyle}
                                    />
                                ))}
                            </div>
                        </div>
                    ))}

                    {/* Load more — auto-fires ~600px before this scrolls into view */}
                    {feed.hasMore && !feed.deep && <div ref={sentinelRef} style={{ height: 1 }} />}
                    {feed.hasMore && !feed.deep && (
                        <div style={{ textAlign: "center", paddingTop: 4, paddingBottom: 16 }}>
                            {feed.loadingMore ? (
                                <SkeletonCards T={T} darkMode={darkMode} count={2} />
                            ) : feed.moreError ? (
                                <div style={{ fontSize: 14, color: T.subtext }}>
                                    Couldn’t load more announcements.{" "}
                                    <button type="button" onClick={loadMore} style={{ background: "none", border: "none", color: "#6366f1", cursor: "pointer", fontSize: 14, fontWeight: 600, padding: 0 }}>Try again</button>
                                </div>
                            ) : (
                                <button
                                    onClick={loadMore}
                                    style={{
                                        padding: "12px 32px", borderRadius: 10,
                                        border: `1.5px solid ${T.border}`,
                                        background: "transparent", color: T.text,
                                        cursor: "pointer", fontSize: 14, fontWeight: 500,
                                        transition: "background .15s", letterSpacing: "0.01em",
                                    }}
                                    onMouseEnter={(e) => (e.currentTarget.style.background = T.surface)}
                                    onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
                                >
                                    Load more
                                </button>
                            )}
                        </div>
                    )}
                    {!feed.hasMore && feed.status === "ready" && (
                        <div style={{ textAlign: "center", fontSize: 13, color: T.subtext, paddingBottom: 12 }}>
                            {searchTerm ? "End of results" : "You’re all caught up"}
                        </div>
                    )}
                </div>
            )}


            {/* Filter Modal */}
            {showFilterModal && (
                <FilterModal
                    existing={editingFilter !== null ? customFilters[editingFilter] : ""}
                    onSave={saveFilter}
                    onClose={() => { setShowFilterModal(false); setEditingFilter(null); }}
                    T={T}
                />
            )}
        </div>
        </div>
    );
}
