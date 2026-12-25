import React, { useState, useEffect, useLayoutEffect, useMemo, useRef, useCallback } from "react";

import { ensureAllowedTickerSet, getAllowedTickerSetSync, isAllowedTicker } from "./marketUniverse";
import { useChartRowPreview as useChartRowPreviewBase, prefetchWeeklyCharts } from "./ChartPreviewPopover";

// ─── OPEN TICKER ON ROW CLICK ────────────────────────────────────────────────
// App.jsx provides navigateToTicker through this context, so every stock table
// (here and in App's Screens pages) can open PremiumTickerDashboard without
// threading an onOpenTicker prop through each card.
//   • Mouse / trackpad: hover shows the chart preview, click opens the ticker page
//     (Ctrl / Cmd / middle-click opens it in a new browser tab).
//   • Touch (no hover): first tap shows the preview, a second tap on the same row
//     opens the ticker page.
export const OpenTickerContext = React.createContext(null);

export function canHoverPointer() {
    return typeof window !== "undefined" && typeof window.matchMedia === "function"
        && !window.matchMedia("(hover: none)").matches;
}

export function openTickerFromEvent(e, ticker, openTicker) {
    const sym = String(ticker || "").trim().toUpperCase();
    if (!sym || !openTicker) return false;
    if (e && (e.metaKey || e.ctrlKey || e.button === 1) && typeof window !== "undefined") {
        window.open(`/ticker/${encodeURIComponent(sym)}`, "_blank", "noopener");
        return true;
    }
    openTicker(sym);
    return true;
}

// Drop-in replacement for useChartRowPreview: same return shape, but the row's
// onClick now opens the ticker page (see rules above).
function useChartRowPreview(opts) {
    const base = useChartRowPreviewBase(opts);
    const openTicker = React.useContext(OpenTickerContext);
    const lastTapRef = useRef(null);
    const baseHandlers = base.rowPreviewHandlers;
    const rowPreviewHandlers = useCallback((ticker, row) => {
        const h = baseHandlers(ticker, row) || {};
        if (!openTicker || !ticker) return h;
        return {
            ...h,
            onClick: e => {
                if (canHoverPointer()) { openTickerFromEvent(e, ticker, openTicker); return; }
                if (lastTapRef.current === ticker) {
                    lastTapRef.current = null;
                    openTickerFromEvent(e, ticker, openTicker);
                    return;
                }
                lastTapRef.current = ticker;
                h.onClick?.(e);
            },
            onAuxClick: e => { if (e.button === 1) openTickerFromEvent(e, ticker, openTicker); },
        };
    }, [baseHandlers, openTicker]);
    return { ...base, rowPreviewHandlers };
}

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;
// ─── TWO-LEVEL CACHE  (memory + sessionStorage)  ────────────────────────────────
//
//  Layer 1 – in-memory Map  : sub-millisecond reads, survives re-renders.
//  Layer 2 – sessionStorage : survives hard-refresh / new tab in same browser session.
//
//  Stale-While-Revalidate (SWR):
//    • If cached data is stale (older than TTL), it is returned immediately so
//      the UI never shows a loading spinner for known data.  A background fetch
//      then silently updates both layers; callers may pass onStale(freshData) to
//      react to the refresh without blocking the render.
//    • On a truly cold first load (nothing in either layer) the fetch is awaited
//      normally – this is the only case where the user sees a skeleton.
//
//  sessionStorage keys are namespaced under "sbd:" to avoid collisions.
// ─────────────────────────────────────────────────────────────────────────────────
const SS_PREFIX = "sbd:";
const LS_PREFIX = "sbd-persist:";
const NAME_MAP_LS_KEY = "sbd-persist:name-map"; // flat { ticker: name } object – survives sessions
const _memCache = new Map();   // key → { data, ts, ttl }
const _pending = new Map();   // key → Promise  (dedup concurrent requests)
let _stockDashboardWarmPromise = null;

// ── sessionStorage helpers ────────────────────────────────────────────────────
function _ssKey(key) { return SS_PREFIX + key; }

function _ssGet(key) {
    try {
        const raw = sessionStorage.getItem(_ssKey(key));
        if (!raw) return null;
        return JSON.parse(raw);   // { data, ts, ttl }
    } catch { return null; }
}

function _ssSet(key, entry) {
    try {
        sessionStorage.setItem(_ssKey(key), JSON.stringify(entry));
    } catch {
        // QuotaExceededError – evict oldest 30 % of our entries then retry
        try {
            const toRemove = [];
            for (let i = 0; i < sessionStorage.length; i++) {
                const k = sessionStorage.key(i);
                if (k && k.startsWith(SS_PREFIX)) toRemove.push(k);
            }
            toRemove
                .map(k => { try { return { k, ts: JSON.parse(sessionStorage.getItem(k) || "{}").ts || 0 }; } catch { return { k, ts: 0 }; } })
                .sort((a, b) => a.ts - b.ts)
                .slice(0, Math.ceil(toRemove.length * 0.3))
                .forEach(({ k }) => sessionStorage.removeItem(k));
            try { sessionStorage.setItem(_ssKey(key), JSON.stringify(entry)); } catch { /* give up */ }
        } catch { /* private/incognito – ignore silently */ }
    }
}

function _lsKey(key) { return LS_PREFIX + key; }

function _lsGet(key) {
    if (typeof localStorage === "undefined") return null;
    try {
        const raw = localStorage.getItem(_lsKey(key));
        return raw ? JSON.parse(raw) : null;
    } catch { return null; }
}

function _lsSet(key, entry) {
    if (typeof localStorage === "undefined") return;
    try { localStorage.setItem(_lsKey(key), JSON.stringify(entry)); } catch { }
}

// ── Two-level read: returns { data, stale } or null ──────────────────────────
function cacheGet(key, ttl) {
    // 1. Check memory layer first (fastest)
    const mem = _memCache.get(key);
    if (mem) {
        const stale = Date.now() - mem.ts > mem.ttl;
        if (!stale) return { data: mem.data, stale: false };
        // Memory entry is stale – fall through to check sessionStorage for a
        // potentially fresher copy (could have been written by another tab).
    }

    // 2. Check sessionStorage layer
    const ss = _ssGet(key);
    if (ss && ss.data !== undefined) {
        const effectiveTtl = ttl ?? ss.ttl ?? 0;
        const stale = Date.now() - ss.ts > effectiveTtl;
        // Promote into memory so subsequent reads are instant
        _memCache.set(key, { data: ss.data, ts: ss.ts, ttl: ss.ttl ?? effectiveTtl });
        return { data: ss.data, stale };
    }

    // 3. Check persistent storage so a browser restart can still paint instantly.
    const ls = _lsGet(key);
    if (ls && ls.data !== undefined) {
        const effectiveTtl = ttl ?? ls.ttl ?? 0;
        const stale = Date.now() - (ls.ts || 0) > effectiveTtl;
        const entry = { data: ls.data, ts: ls.ts || 0, ttl: ls.ttl ?? effectiveTtl };
        _memCache.set(key, entry);
        _ssSet(key, entry);
        return { data: ls.data, stale };
    }

    // 4. Memory stale but sessionStorage/localStorage empty – surface the stale memory value
    if (mem) return { data: mem.data, stale: true };

    return null;  // cache miss
}

function cacheSet(key, data, ttl = 5 * 60 * 1000) {
    const entry = { data, ts: Date.now(), ttl };
    _memCache.set(key, entry);
    _ssSet(key, entry);
    _lsSet(key, entry);

    // Trim memory cache ceiling
    if (_memCache.size > 150) {
        const keys = [..._memCache.keys()];
        keys.slice(0, Math.floor(keys.length * 0.2)).forEach(k => _memCache.delete(k));
    }
}

function persistentCacheGet(key, ttl) {
    const now = Date.now();
    const mem = _memCache.get(key);
    if (mem && now - mem.ts <= ttl) return { data: mem.data, stale: false };
    const ls = _lsGet(key);
    if (ls?.data !== undefined) {
        _memCache.set(key, { data: ls.data, ts: ls.ts || 0, ttl });
        return { data: ls.data, stale: now - (ls.ts || 0) > ttl };
    }
    return mem ? { data: mem.data, stale: true } : null;
}

function persistentCacheSet(key, data, ttl) {
    const entry = { data, ts: Date.now(), ttl };
    _memCache.set(key, entry);
    _lsSet(key, entry);
}

// ─── SUPABASE FETCH  (SWR-aware) ─────────────────────────────────────────────
//
//  Options:
//    ttl     – cache lifetime ms (default 5 min)
//    noCache – bypass read+write entirely
//    onStale – callback(freshData) invoked when a background SWR refresh
//              completes; use this to silently push updated state to the UI.
//
async function sbFetch(path, token, { ttl = 5 * 60 * 1000, noCache = false, onStale } = {}) {
    const key = path;

    if (!noCache) {
        const hit = cacheGet(key, ttl);
        if (hit) {
            if (!hit.stale) {
                // Fresh hit – return instantly, zero network cost.
                return hit.data;
            }
            // Stale hit – return cached data NOW (no spinner for the user)
            // and silently re-fetch in the background.
            _backgroundFetch(path, token, ttl, onStale);
            return hit.data;
        }
    }

    // True cache miss (first-ever load or noCache) – await the network call.
    return _doFetch(path, token, ttl, noCache);
}

// Internal: deduplicated network fetch; writes to both cache layers on success.
function _doFetch(path, token, ttl, noCache) {
    const key = path;
    if (_pending.has(key)) return _pending.get(key);

    const promise = (async () => {
        const url = `${SUPABASE_URL}/rest/v1/${path}`;
        console.log("[sbFetch]", url);
        const res = await fetch(url, {
            headers: {
                "Content-Type": "application/json",
                apikey: SUPABASE_ANON_KEY,
                Authorization: `Bearer ${token || SUPABASE_ANON_KEY}`,
            },
        });
        const raw = await res.text();
        if (!res.ok) { console.error("[sbFetch]", res.status, raw); throw new Error(`Supabase ${res.status}: ${raw}`); }
        let data;
        try { data = JSON.parse(raw); } catch { throw new Error("Invalid JSON from Supabase"); }
        if (data && !Array.isArray(data) && data.code) {
            console.error("[sbFetch] error body:", data);
            throw new Error(data.message || data.hint || JSON.stringify(data));
        }
        console.log("[sbFetch]", path.split("?")[0], "->", Array.isArray(data) ? `${data.length} rows` : data);
        if (!noCache) cacheSet(key, data, ttl);
        return data;
    })().finally(() => _pending.delete(key));

    _pending.set(key, promise);
    return promise;
}

// Internal: fire-and-forget background SWR refresh.
function _backgroundFetch(path, token, ttl, onStale) {
    if (_pending.has(path)) {
        // Piggyback on the already in-flight request
        if (onStale) _pending.get(path).then(onStale).catch(() => { });
        return;
    }
    _doFetch(path, token, ttl, false)
        .then(fresh => { if (onStale) onStale(fresh); })
        .catch(err => console.warn("[sbFetch SWR bg]", path.split("?")[0], err.message));
}

async function sbFetchAll(path, token, { ttl = 5 * 60 * 1000, pageSize = 1000, onStale } = {}) {
    const rows = [];
    const refreshedPages = new Map();
    const expectedOffsets = new Set();
    let initialPagingComplete = false;
    const emitStaleAll = () => {
        if (!onStale || !initialPagingComplete || refreshedPages.size !== expectedOffsets.size) return;
        const merged = [];
        [...expectedOffsets].sort((a, b) => a - b).forEach(key => merged.push(...(refreshedPages.get(key) || [])));
        onStale(merged);
    };
    let offset = 0;

    while (true) {
        const separator = path.includes("?") ? "&" : "?";
        const pageOffset = offset;
        expectedOffsets.add(pageOffset);
        const page = await sbFetch(
            `${path}${separator}limit=${pageSize}&offset=${offset}`,
            token,
            {
                ttl,
                onStale: freshPage => {
                    if (!Array.isArray(freshPage)) return;
                    refreshedPages.set(pageOffset, freshPage);
                    emitStaleAll();
                },
            }
        );

        if (!Array.isArray(page) || !page.length) break;
        rows.push(...page);
        if (page.length < pageSize) break;
        offset += pageSize;
    }

    initialPagingComplete = true;
    emitStaleAll();
    return rows;
}

function cacheGetAllPages(path, ttl, pageSize = 1000, maxPages = 20) {
    const rows = [];
    for (let offset = 0, pageIndex = 0; pageIndex < maxPages; offset += pageSize, pageIndex += 1) {
        const separator = path.includes("?") ? "&" : "?";
        const hit = cacheGet(`${path}${separator}limit=${pageSize}&offset=${offset}`, ttl);
        if (!hit || !Array.isArray(hit.data) || hit.data.length === 0) break;
        rows.push(...hit.data);
        if (hit.data.length < pageSize) break;
    }
    return rows.length ? rows : null;
}

// ─── GLOBAL NAME MAP  (ticker → company name) ────────────────────────────────
//
//  Built synchronously at module load by scanning all bhav_copy entries already
//  in sessionStorage / localStorage.  On any revisit – or hard refresh when
//  localStorage is warm – names are available before the first render, so the
//  movers table paints ticker+name together with zero flicker.
//  Updated eagerly whenever batchFetchBhavNames resolves new rows.
// ─────────────────────────────────────────────────────────────────────────────
const _nameMap = new Map(); // ticker → name
const MOVERS_BATCH_SIZE = 20;
const VOLUME_SHOCKERS_BATCH_SIZE = 20;
const MOVERS_TTL = 5 * 60 * 1000;
const VOLUME_SHOCKERS_TTL = 5 * 60 * 1000;
const MOVERS_SELECT = "symbol,name,ltp,pchange,volume,high_52w,low_52w,pct_from_high,pct_from_low,near_high,near_low,rank_gainer,rank_loser,created_at";
// Each Market Movers tab is backed by its own correctly-ordered, independently
// paginated query — no more fetching one shared batch and slicing it four ways.
//   Gainers:   ORDER BY rank_gainer
//   Losers:    ORDER BY rank_loser
//   Near High: ORDER BY pct_from_high DESC
//   Near Low:  ORDER BY pct_from_low
//
// Near High / Near Low used to filter on the DB's `near_high`/`near_low`
// boolean flags, which use a fixed (and apparently quite tight) cutoff —
// on days when few stocks cross that cutoff the tab could come back with
// just 1-2 rows. We now rank ALL stocks by proximity to their 52W high/low
// and simply take the top MOVERS_BATCH_SIZE, so the tab is always full
// (as long as the underlying table has that many rows) instead of being
// gated by a hard threshold.
const MOVERS_TAB_PATHS = {
    gainers: `market_movers?select=${MOVERS_SELECT}&rank_gainer=not.is.null&order=rank_gainer.asc.nullslast`,
    losers: `market_movers?select=${MOVERS_SELECT}&rank_loser=not.is.null&order=rank_loser.asc.nullslast`,
    near_high: `market_movers?select=${MOVERS_SELECT}&pct_from_high=not.is.null&order=pct_from_high.desc.nullslast`,
    near_low: `market_movers?select=${MOVERS_SELECT}&pct_from_low=not.is.null&order=pct_from_low.asc.nullslast`,
};
const VOLUME_SHOCKERS_BASE_PATH = "volume_shocker?select=ticker,exchange,date,open,high,low,close,today_volume,avg_volume_20d,volume_ratio&order=volume_ratio.desc.nullslast";

function withPageParams(path, limit, offset = 0) {
    const separator = path.includes("?") ? "&" : "?";
    return `${path}${separator}limit=${limit}&offset=${offset}`;
}

function dedupeByTicker(rows) {
    const seen = new Set();
    const out = [];
    for (const row of rows || []) {
        const ticker = row?.ticker || row?.symbol;
        const key = String(ticker || "").trim();
        if (!key || seen.has(key)) continue;
        seen.add(key);
        out.push(row);
    }
    return out;
}

function mergeUniqueByTicker(prevRows, nextRows) {
    return dedupeByTicker([...(prevRows || []), ...(nextRows || [])]);
}

function _seedNameMapFromCache() {
    // ── Layer 1: dedicated flat name-map (single localStorage read, always fresh) ──
    // Written by _persistNameMap() after every batchFetchBhavNames call.
    // This is the fast path: O(1) read regardless of how many tickers are known.
    try {
        const raw = localStorage.getItem(NAME_MAP_LS_KEY);
        if (raw) {
            const obj = JSON.parse(raw); // { ticker: name, … }
            for (const [ticker, name] of Object.entries(obj)) {
                if (ticker && name) _nameMap.set(ticker, name);
            }
        }
    } catch { /* storage unavailable or malformed – fall through */ }

    // ── Layer 2: legacy scan of bhav_copy chunk cache entries ─────────────────
    // Picks up any tickers that were cached before the flat map existed, or in
    // another tab that hasn't yet called _persistNameMap.
    const scanEntries = (storage) => {
        try {
            for (let i = 0; i < storage.length; i++) {
                const k = storage.key(i);
                if (!k || !k.includes("bhav_copy")) continue;
                try {
                    const entry = JSON.parse(storage.getItem(k) || "{}");
                    if (Array.isArray(entry.data)) {
                        for (const row of entry.data) {
                            if (row.ticker && row.name && !_nameMap.has(row.ticker))
                                _nameMap.set(row.ticker, row.name);
                        }
                    }
                } catch { /* malformed – skip */ }
            }
        } catch { /* storage unavailable */ }
    };
    try { scanEntries(sessionStorage); } catch { }
    try { scanEntries(localStorage); } catch { }
}
_seedNameMapFromCache();

/** Persist the entire _nameMap to a single localStorage key so future sessions
 *  can load all known names in one read instead of scanning bhav_copy chunks. */
function _persistNameMap() {
    try {
        const obj = Object.fromEntries(_nameMap);
        localStorage.setItem(NAME_MAP_LS_KEY, JSON.stringify(obj));
    } catch {
        // QuotaExceededError – evict half of the known names (oldest by insertion order)
        // and retry once; the map will self-heal on the next successful fetch.
        try {
            const entries = [..._nameMap.entries()];
            const keep = entries.slice(Math.floor(entries.length / 2));
            localStorage.setItem(NAME_MAP_LS_KEY, JSON.stringify(Object.fromEntries(keep)));
        } catch { /* give up silently */ }
    }
}

function _updateNameMap(nameRows) {
    let changed = false;
    for (const row of nameRows) {
        if (row.ticker && row.name && !_nameMap.has(row.ticker)) {
            _nameMap.set(row.ticker, row.name);
            changed = true;
        }
    }
    // Persist the enriched map so the next session (or hard-refresh) sees names instantly.
    if (changed) _persistNameMap();
}

// ─── GLOBAL NAME MAP PREFETCH  ───────────────────────────────────────────────
//
//  On a cold start (new device / cleared storage), names arrive *after* the
//  first render because each table only fetches names for the tickers it sees.
//  This function eagerly bulk-fetches ALL company names from company_financials
//  in one shot and writes them to _nameMap + localStorage so that:
//    • The current session has instant names after the prefetch resolves.
//    • Every future session on this device (and the rest of the current session)
//      reads names from localStorage at module load – zero network cost.
//
//  A session-level flag (sessionStorage key "sbd:names-prefetched") prevents
//  the bulk fetch from running more than once per browser session.
// ─────────────────────────────────────────────────────────────────────────────
const _NAME_PREFETCH_SS_KEY = "sbd:names-prefetched";

async function prefetchGlobalNameMap(userToken) {
    // Skip if already done this session or if map is already large (warm cache)
    try {
        if (sessionStorage.getItem(_NAME_PREFETCH_SS_KEY)) return;
    } catch { /* private mode – ignore */ }

    // If localStorage already has a reasonably populated name map, mark as done
    // and skip the network call for this session.
    if (_nameMap.size >= 100) {
        try { sessionStorage.setItem(_NAME_PREFETCH_SS_KEY, "1"); } catch { }
        return;
    }

    try {
        // Paginate through all company_financials rows (ticker + name only).
        // Each page is 1000 rows; typical NSE universe is ~2000–5000 rows so
        // this is usually 2–5 fast requests, run in parallel after the first page.
        const PAGE = 500;
        const firstPage = await sbFetch(
            `company_financials?select=ticker,name&order=ticker.asc&limit=${PAGE}&offset=0`,
            userToken,
            { ttl: 24 * 60 * 60 * 1000 }   // names are stable – cache 24 h
        );
        if (!Array.isArray(firstPage) || firstPage.length === 0) return;

        _updateNameMap(firstPage);

        // If the first page was full, fetch remaining pages in parallel
        if (firstPage.length === PAGE) {
            // Optimistically fetch up to 9 more pages (covers 10 000 tickers)
            const remainingPages = await Promise.all(
                Array.from({ length: 9 }, (_, i) => {
                    const offset = (i + 1) * PAGE;
                    return sbFetch(
                        `company_financials?select=ticker,name&order=ticker.asc&limit=${PAGE}&offset=${offset}`,
                        userToken,
                        { ttl: 24 * 60 * 60 * 1000 }
                    ).catch(() => []);
                })
            );
            for (const page of remainingPages) {
                if (Array.isArray(page) && page.length) _updateNameMap(page);
            }
        }

        console.log("[prefetchGlobalNameMap] name map size:", _nameMap.size);
        try { sessionStorage.setItem(_NAME_PREFETCH_SS_KEY, "1"); } catch { }
    } catch (err) {
        console.warn("[prefetchGlobalNameMap] failed:", err.message);
    }
}

/** Enrich rows with names from the global map – instant when map is warm. */
function applyNamesFromMap(rows) {
    return rows.map(r => ({ ...r, name: _nameMap.get(r.ticker) || r.name || null }));
}


// â”€â”€â”€ BATCH FETCH (splits large ticker lists to avoid query timeouts) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
const BATCH_SIZE = 50;

function toSupabaseInList(values) {
    if (!Array.isArray(values)) return "()";
    const encoded = values
        .map(v => {
            const s = String(v || "").trim();
            if (!s) return null;
            return `"${encodeURIComponent(s)}"`;
        })
        .filter(Boolean)
        .join(",");
    return `(${encoded})`;
}

async function batchFetchIndicators(tickers, userToken, extraFilter = "") {
    if (!tickers.length) return [];
    const chunks = [];
    for (let i = 0; i < tickers.length; i += BATCH_SIZE) {
        chunks.push(tickers.slice(i, i + BATCH_SIZE));
    }
    const results = await Promise.all(
        chunks.map(chunk => {
            const tickersIn = toSupabaseInList(chunk);
            return sbFetch(
                `indicators?select=ticker,rs_rating,rs_score,sma20,sma50,sma200,w52_high,w52_low&ticker=in.${tickersIn}${extraFilter}`,
                userToken,
                { ttl: 5 * 60 * 1000 }
            );
        })
    );
    return results.flat();
}

async function batchFetchCompanies(tickers, userToken) {
    if (!tickers.length) return [];
    const chunks = [];
    for (let i = 0; i < tickers.length; i += BATCH_SIZE) {
        chunks.push(tickers.slice(i, i + BATCH_SIZE));
    }
    const results = await Promise.all(
        chunks.map(chunk => {
            const tickersIn = toSupabaseInList(chunk);
            return sbFetch(
                `company_financials?select=ticker,name&ticker=in.${tickersIn}`,
                userToken,
                { ttl: 10 * 60 * 1000 }
            );
        })
    );
    return results.flat();
}

async function batchFetchTickerIndustryRs(tickers, userToken) {
    if (!tickers.length) return [];
    const chunks = [];
    for (let i = 0; i < tickers.length; i += BATCH_SIZE) {
        chunks.push(tickers.slice(i, i + BATCH_SIZE));
    }
    const results = await Promise.all(
        chunks.map(chunk => {
            const tickersIn = toSupabaseInList(chunk);
            return sbFetch(
                `ticker_industry_rs?select=ticker,industry,rs_rating,updated_at&ticker=in.${tickersIn}`,
                userToken,
                { ttl: 60 * 60 * 1000 }
            );
        })
    );
    return results.flat();
}

async function batchFetchBhavNames(tickers, userToken) {
    if (!tickers.length) return [];
    const chunks = [];
    for (let i = 0; i < tickers.length; i += BATCH_SIZE) {
        chunks.push(tickers.slice(i, i + BATCH_SIZE));
    }
    const allRows = [];
    // Fetch sequentially per chunk to avoid racing cache writes
    for (const chunk of chunks) {
        const tickersIn = toSupabaseInList(chunk);
        try {
            // order=ticker.asc,date.desc → for each ticker, latest date row first
            const path = `bhav_copy?select=ticker,name&ticker=in.${tickersIn}&order=ticker.asc,date.desc`;
            const rows = await sbFetch(
                path,
                userToken,
                { ttl: 60 * 60 * 1000 }
            );
            if (Array.isArray(rows)) allRows.push(...rows);
        } catch (e) {
            console.warn("[batchFetchBhavNames] chunk failed:", e.message);
        }
    }
    // Deduplicate: keep only the first (= latest-date) row per ticker
    const seen = new Set();
    const deduped = [];
    for (const row of allRows) {
        if (!row || !row.ticker || seen.has(row.ticker)) continue;
        seen.add(row.ticker);
        if (row.name) deduped.push({ ticker: row.ticker, name: row.name });
    }
    console.log("[batchFetchBhavNames] resolved", deduped.length, "names for", tickers.length, "tickers");
    // Keep global name map up-to-date so subsequent renders are instant
    _updateNameMap(deduped);
    return deduped;
}

async function batchFetchStockReturns(tickers, userToken) {
    if (!tickers.length) return [];
    const chunks = [];
    for (let i = 0; i < tickers.length; i += BATCH_SIZE) {
        chunks.push(tickers.slice(i, i + BATCH_SIZE));
    }
    const results = await Promise.all(
        chunks.map(chunk => {
            const tickersIn = toSupabaseInList(chunk);
            return sbFetch(
                `stock_returns?select=ticker,latest_date,ret_3m,ret_6m,ret_12m&ticker=in.${tickersIn}`,
                userToken,
                { ttl: 10 * 60 * 1000 }
            );
        })
    );
    const rows = results.flat();
    // stock_returns has one row per ticker per exchange (BSE/NSE).
    // Keep the row with the most recent latest_date for each ticker.
    const best = new Map();
    for (const r of rows) {
        if (!r.ticker) continue;
        const prev = best.get(r.ticker);
        if (!prev || (r.latest_date || "") > (prev.latest_date || "")) {
            best.set(r.ticker, r);
        }
    }
    return [...best.values()];
}

async function fetchAllStock52wVolume(userToken) {
    // Fetch full stock_52w table (ticker + volume_ma20 only) paginated.
    // Avoids long IN(...) filter URLs that exceed PostgREST limits.
    return sbFetchAll(
        "stock_52w?select=ticker,volume_ma20",
        userToken,
        { ttl: 10 * 60 * 1000 }
    );
}

// â”€â”€â”€ FORMATTERS â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
const EMPTY_VALUE = "-";
const DEFAULT_VISIBLE_ITEMS = 6;
const DEFAULT_TABLE_MAX_HEIGHT = 44 + DEFAULT_VISIBLE_ITEMS * 49;
// Desktop Market Movers tables are taller so the card matches the Sector Rotation card beside it (~6 full rows).
const MOVERS_DESKTOP_TABLE_MAX_HEIGHT = 440;
const MOVERS_INITIAL_ROWS = 20;
const MOVERS_LOAD_MORE_ROWS = 20;
const TREND_TEMPLATE_PREVIEW_ROWS = 5;
// Fixed height for the 5-row preview tables (Trend Template Filter + the
// leadership screen cards) so every card reserves the same vertical space
// regardless of how many stocks actually qualify — a screen with only 1-2
// results still renders as tall as a full 5-row card, keeping every card in
// the 2-column grid aligned instead of collapsing to a short, uneven card.
const PT_HEAD_H = 36;   // premium data table: header height
const PT_ROW_H = 48;    // desktop row height
const PT_ROW_H_C = 46;  // compact row height
const LEADERSHIP_TABLE_MIN_HEIGHT = PT_HEAD_H + TREND_TEMPLATE_PREVIEW_ROWS * PT_ROW_H + 2;
const MOVERS_VISIBLE_ROWS = 8;         // desktop movers rows before the table scrolls
const MOVERS_VISIBLE_ROWS_COMPACT = 6;

const fmt = (n, d = 2) => n == null ? EMPTY_VALUE : Number(n).toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d });
const fmtPct = (n) => n == null ? EMPTY_VALUE : `${Number(n) > 0 ? "+" : ""}${fmt(n)}%`;
const fmtSigned = (n, d = 2) => n == null ? EMPTY_VALUE : `${Number(n) > 0 ? "+" : ""}${fmt(n, d)}`;
const fmtVol = (n) => {
    if (n == null) return EMPTY_VALUE;
    if (n >= 1e7) return `${(n / 1e7).toFixed(2)}Cr`;
    if (n >= 1e5) return `${(n / 1e5).toFixed(2)}L`;
    if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
    return String(n);
};

function normalizeIndustryName(value) {
    return String(value || "")
        .replace(/\s+/g, " ")
        .trim();
}

function normalizeIndustryKey(value) {
    return normalizeIndustryName(value).toUpperCase();
}

function hexToRgb(hex) {
    if (!hex || typeof hex !== "string") return null;
    const value = hex.trim().replace("#", "");
    const normalized = value.length === 3
        ? value.split("").map(ch => ch + ch).join("")
        : value;
    if (!/^[0-9a-fA-F]{6}$/.test(normalized)) return null;
    const num = parseInt(normalized, 16);
    return {
        r: (num >> 16) & 255,
        g: (num >> 8) & 255,
        b: num & 255,
    };
}

export function withAlpha(color, alpha) {
    if (!color || typeof color !== "string") return `rgba(15, 23, 42, ${alpha})`;
    if (color.startsWith("rgba")) {
        return color.replace(/rgba\(([^,]+),([^,]+),([^,]+),[^)]+\)/, `rgba($1,$2,$3,${alpha})`);
    }
    if (color.startsWith("rgb(")) {
        return color.replace("rgb(", "rgba(").replace(")", `, ${alpha})`);
    }
    const rgb = hexToRgb(color);
    if (rgb) return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${alpha})`;
    return color;
}

function luminance(color) {
    const rgb = hexToRgb(color);
    if (!rgb) return 1;
    const channel = c => {
        const v = c / 255;
        return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * channel(rgb.r) + 0.7152 * channel(rgb.g) + 0.0722 * channel(rgb.b);
}

export function buildDashboardTheme(T = {}) {
    const bg = T.bg || "#f6f7f5";
    const isDark = luminance(bg) < 0.32;
    // Deep navy/indigo accent for buttons, active states, links.
    // Gain/loss colors (pos/neg) stay green/red regardless of accent.
    const accent = T.accent || (isDark ? "#7fa8db" : "#1e3a5f");
    const accentAlt = T.pos || "#0e7a53";
    const surface = T.surface || (isDark ? "#12161d" : "#ffffff");
    const card = T.card || surface;
    const text = T.text || (isDark ? "#f4f5f3" : "#14181f");
    const muted = T.muted || (isDark ? "#9aa1ab" : "#6b7280");
    const subtext = T.subtext || muted;
    const border = T.border || (isDark ? "rgba(226,232,240,0.10)" : "rgba(15,23,42,0.08)");

    return {
        ...T,
        bg,
        card,
        surface,
        text,
        muted,
        subtext,
        border,
        accent,
        isDark,
        // Flat surfaces only — no layered gradients. A card is just its
        // background color; depth comes from a single soft shadow.
        panelBg: card,
        shellBg: bg,
        panelBorder: isDark ? withAlpha("#e2e8f0", 0.12) : withAlpha("#0f172a", 0.08),
        insetBorder: "transparent",
        softFill: isDark ? withAlpha("#94a3b8", 0.08) : withAlpha("#e2e8f0", 0.45),
        hoverBg: isDark ? withAlpha(accent, 0.1) : withAlpha(accent, 0.05),
        tableHeadBg: isDark ? withAlpha("#0b0e13", 0.9) : "#fafaf8",
        shadowLg: isDark ? "0 12px 32px rgba(0,0,0,0.34)" : "0 1px 2px rgba(15,23,42,0.04), 0 12px 28px rgba(15,23,42,0.05)",
        shadowMd: isDark ? "0 8px 20px rgba(0,0,0,0.28)" : "0 1px 2px rgba(15,23,42,0.03), 0 8px 20px rgba(15,23,42,0.04)",
        ring: withAlpha(accent, isDark ? 0.32 : 0.18),
        pillBg: isDark ? "#181d26" : "#f1f2ef",
        pillBorder: isDark ? withAlpha("#e2e8f0", 0.1) : withAlpha("#0f172a", 0.07),
        posSoft: withAlpha(T.pos || "#0e7a53", isDark ? 0.15 : 0.08),
        negSoft: withAlpha(T.neg || "#c23b3b", isDark ? 0.15 : 0.07),
    };
}

// ─── STOCK AVATARS & INDUSTRY ICONS ──────────────────────────────────────────
// Deterministic per-ticker color so the same stock always gets the same
// avatar color across sessions/tables (no server data needed).
const AVATAR_PALETTE = [
    "#7c3aed", "#059669", "#2563eb", "#ea580c", "#dc2626",
    "#0891b2", "#c026d3", "#65a30d", "#4f46e5", "#0d9488",
];

function hashString(str) {
    let hash = 0;
    const s = String(str || "");
    for (let i = 0; i < s.length; i++) {
        hash = (hash << 5) - hash + s.charCodeAt(i);
        hash |= 0;
    }
    return Math.abs(hash);
}

function avatarColorFor(seed) {
    return AVATAR_PALETTE[hashString(seed) % AVATAR_PALETTE.length];
}

function StockAvatar({ T, name, ticker, size = 32 }) {
    const label = (name || ticker || "?").trim();
    const letter = label.charAt(0).toUpperCase() || "?";
    const color = avatarColorFor(ticker || name || "?");
    return (
        <div style={{
            width: size,
            height: size,
            minWidth: size,
            borderRadius: Math.round(size * 0.32),
            background: withAlpha(color, T?.isDark ? 0.24 : 0.14),
            color,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontWeight: 600,
            fontSize: Math.round(size * 0.42),
            fontFamily: "'IBM Plex Sans', -apple-system, sans-serif",
            flexShrink: 0,
            lineHeight: 1,
        }}>
            {letter}
        </div>
    );
}

// Shared "avatar + name + ticker" cell used by every stock table (Movers,
// Volume Shockers, Trend Template, RS tables) so the layout is identical
// everywhere instead of each table hand-rolling its own name column.
function NameCell({ T, name, ticker, size = 32, nameFontSize = 15.5, tickerFontSize = 13.5, tickerOnly = false }) {
    if (tickerOnly) {
        return (
            <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                <StockAvatar T={T} name={name} ticker={ticker} size={size} />
                <span style={{
                    fontWeight: 600, fontSize: nameFontSize, color: T.text, minWidth: 0,
                    whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
                    fontFamily: "'IBM Plex Sans', -apple-system, sans-serif", letterSpacing: "0.01em",
                }}>{ticker || name}</span>
            </div>
        );
    }
    return (
        <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
            <StockAvatar T={T} name={name} ticker={ticker} size={size} />
            <div style={{ minWidth: 0 }}>
                <div style={{
                    fontWeight: 600,
                    fontSize: nameFontSize,
                    color: T.text,
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    lineHeight: 1.3,
                    fontFamily: "'IBM Plex Sans', -apple-system, sans-serif",
                }}>{name || ticker}</div>
                {name && (
                    <div style={{
                        fontFamily: "'IBM Plex Mono', monospace",
                        fontSize: tickerFontSize,
                        color: T.muted,
                        marginTop: 2,
                        letterSpacing: "0.03em",
                    }}>{ticker}</div>
                )}
            </div>
        </div>
    );
}

// Keyword → icon/color map for the RS Rating industry list. Falls back to a
// neutral generic icon for industries that don't match a known keyword.
function industryIconSpec(industry) {
    const name = String(industry || "").toLowerCase();
    if (name.includes("chemical")) return {
        color: "#7c3aed",
        path: <path d="M9 3h6M10 3v5l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3" />,
    };
    if (name.includes("pharma") || name.includes("biotech") || name.includes("health")) return {
        color: "#059669",
        path: <><rect x="3" y="3" width="18" height="18" rx="6" /><path d="M9 12h6M12 9v6" /></>,
    };
    if (name.includes("auto")) return {
        color: "#ea580c",
        path: <><path d="M3 17V11l2-5h10l4 5v6" /><path d="M5 17h14" /><circle cx="7" cy="17" r="2" /><circle cx="17" cy="17" r="2" /></>,
    };
    if (name.includes("electronic") || name.includes("tech") || name.includes("software") || name.includes(" it")) return {
        color: "#2563eb",
        path: <><rect x="6" y="6" width="12" height="12" rx="2" /><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3" /></>,
    };
    if (name.includes("capital goods") || name.includes("industrial") || name.includes("engineering") || name.includes("machinery")) return {
        color: "#4f46e5",
        path: <><path d="M3 21h18" /><path d="M5 21V9l7-5 7 5v12" /><path d="M9 21v-6h6v6" /></>,
    };
    if (name.includes("bank") || name.includes("financ") || name.includes("insurance") || name.includes("nbfc")) return {
        color: "#0891b2",
        path: <><path d="M3 10l9-6 9 6" /><path d="M4 10v9M20 10v9M9 10v9M15 10v9" /><path d="M2 21h20" /></>,
    };
    if (name.includes("metal") || name.includes("mining") || name.includes("steel") || name.includes("cement")) return {
        color: "#b45309",
        path: <><path d="M4 20h16" /><path d="M6 20V10l6-6 6 6v10" /></>,
    };
    if (name.includes("fmcg") || name.includes("consumer") || name.includes("food") || name.includes("beverage")) return {
        color: "#db2777",
        path: <><path d="M6 2h12l-1 5H7L6 2z" /><path d="M5 7h14l-1.5 13a2 2 0 0 1-2 1.8H8.5a2 2 0 0 1-2-1.8L5 7z" /></>,
    };
    if (name.includes("energy") || name.includes("oil") || name.includes("power") || name.includes("gas") || name.includes("utilit")) return {
        color: "#d97706",
        path: <path d="M13 2 3 14h7l-1 8 11-14h-8l1-6z" />,
    };
    if (name.includes("realt") || name.includes("construction") || name.includes("infra") || name.includes("cement")) return {
        color: "#0d9488",
        path: <><path d="M3 21h18" /><path d="M5 21V7l7-4 7 4v14" /><path d="M9 9h.01M9 13h.01M15 9h.01M15 13h.01" /></>,
    };
    if (name.includes("textile") || name.includes("apparel")) return {
        color: "#c026d3",
        path: <path d="M6 3l3 2 3-2 3 2 3-2v6l-3 2v10H9V11L6 9V3z" />,
    };
    return {
        color: "#64748b",
        path: <><rect x="4" y="4" width="16" height="16" rx="3" /><path d="M8 12h8M12 8v8" /></>,
    };
}

function IndustryIcon({ industry, size = 32 }) {
    const { color, path } = industryIconSpec(industry);
    return (
        <span style={{
            width: size,
            height: size,
            minWidth: size,
            borderRadius: 10,
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            background: withAlpha(color, 0.12),
            color,
            flexShrink: 0,
        }}>
            <svg width={Math.round(size * 0.52)} height={Math.round(size * 0.52)} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                {path}
            </svg>
        </span>
    );
}

function useViewportFlags() {
    const getWidth = () => (typeof window === "undefined" ? 1440 : window.innerWidth);
    const [width, setWidth] = useState(getWidth);

    useEffect(() => {
        if (typeof window === "undefined") return undefined;
        const onResize = () => setWidth(window.innerWidth);
        window.addEventListener("resize", onResize);
        return () => window.removeEventListener("resize", onResize);
    }, []);

    return {
        width,
        isCompact: width < 768,
        isTablet: width >= 768 && width < 1180,
    };
}

function SectionCard({ T, children, style = {}, className = "" }) {
    return (
        <div
            className={`sd-card ${className}`.trim()}
            style={{
                background: T.panelBg,
                border: `1px solid ${T.panelBorder}`,
                boxShadow: T.shadowMd,
                borderRadius: 12,
                padding: 20,
                marginBottom: 18,
                position: "relative",
                ...style,
            }}
        >
            {children}
        </div>
    );
}

// ─── MOMENTUM & LEADERSHIP PANEL ─────────────────────────────────────────────
// Shared parent surface for everything from Market Movers down to the pattern
// screens. Mirrors the "Market Snapshot" hero shell (same tinted surface,
// radius, shadow and heading scale) so the two bookend the dashboard, with the
// inner SectionCards sitting on it like the hero's white tiles.
function LeadershipPanel({ D, isCompact, children }) {
    const font = "'IBM Plex Sans', -apple-system, sans-serif";
    return (
        <section
            aria-label="Momentum and leadership"
            style={{
                marginTop: isCompact ? 14 : 18,
                marginBottom: isCompact ? 14 : 18,
                borderRadius: 10,
                border: `1px solid ${D.panelBorder}`,
                background: D.isDark ? D.panelBg : "#f6f8fa",
                boxShadow: D.shadowLg,
                position: "relative",
                minWidth: 0,
            }}
        >
            <div style={{ padding: isCompact ? "14px 10px" : "24px 26px", minWidth: 0 }}>
                <div style={{
                    display: "flex", alignItems: "center", gap: 12,
                    marginBottom: isCompact ? 14 : 18,
                    paddingBottom: isCompact ? 14 : 16,
                    borderBottom: `1px solid ${D.panelBorder}`,
                }}>
                    <span aria-hidden="true" style={{
                        width: 36, height: 36, flexShrink: 0, borderRadius: 10,
                        display: "inline-flex", alignItems: "center", justifyContent: "center",
                        color: D.accent,
                        background: withAlpha(D.accent, D.isDark ? 0.16 : 0.08),
                        border: `1px solid ${withAlpha(D.accent, D.isDark ? 0.28 : 0.16)}`,
                    }}>
                        <DashboardLensIcon type="leaders" size={18} />
                    </span>
                    <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 15, fontWeight: 600, letterSpacing: "-0.01em", color: D.text, fontFamily: font }}>Momentum &amp; Leadership</div>
                        <div style={{ fontSize: 13, color: D.subtext, marginTop: 3, fontFamily: font }}>Top movers, sector strength and high-conviction chart setups</div>
                    </div>
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: isCompact ? 14 : 16, minWidth: 0 }}>
                    {children}
                </div>
            </div>
        </section>
    );
}

function DashboardLensIcon({ type, size = 16 }) {
    const common = { width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "2", strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true };
    if (type === "flow") return <svg {...common}><path d="M3 17l6-6 4 4 8-8" /><path d="M14 7h7v7" /></svg>;
    if (type === "learn") return <svg {...common}><path d="M2 9l10-5 10 5-10 5L2 9z" /><path d="M6 11.5V16c0 1.4 2.7 3 6 3s6-1.6 6-3v-4.5" /><path d="M22 9v6" /></svg>;
    if (type === "ownership") return <svg {...common}><path d="M12 3l8 4v6c0 4.5-3.1 7.4-8 8-4.9-.6-8-3.5-8-8V7l8-4z" /><path d="M9 12l2 2 4-5" /></svg>;
    if (type === "investors") return <svg {...common}><circle cx="9" cy="7.5" r="3.5" /><path d="M2.5 20v-1.5A4.5 4.5 0 0 1 7 14h4" /><path d="M14 20v-3" /><path d="M17.5 20v-6" /><path d="M21 20v-9" /></svg>;
    if (type === "watchlist") return <svg {...common}><path d="M4 5h16" /><path d="M4 12h10" /><path d="M4 19h7" /><path d="M18 14v6" /><path d="M15 17h6" /></svg>;
    if (type === "journal") return <svg {...common}><path d="M7 3h8l4 4v14H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" /><path d="M14 3v5h5" /><path d="M9 14h6" /></svg>;
    if (type === "screens") return <svg {...common}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M7 9h10" /><path d="M7 14h6" /></svg>;
    if (type === "rotation") return <svg {...common}><path d="M21 12a9 9 0 1 1-3-6.7" /><path d="M21 3v6h-6" /></svg>;
    if (type === "rrg") return <svg {...common}><path d="M12 3v18" /><path d="M3 12h18" /><circle cx="17" cy="7" r="1.8" fill="currentColor" stroke="none" /><path d="M7.5 15.5c1.5-3 4-5.5 8-7.5" /></svg>;
    if (type === "industry") return <svg {...common}><path d="M4 20h16" /><rect x="5" y="11" width="3.5" height="9" rx="1" /><rect x="10.25" y="6" width="3.5" height="14" rx="1" /><rect x="15.5" y="13.5" width="3.5" height="6.5" rx="1" /><path d="M12 2.5l.9 1.8 2 .3-1.45 1.4.35 2-1.8-.95-1.8.95.35-2L9.1 4.6l2-.3z" fill="currentColor" stroke="none" /></svg>;
    if (type === "finscreen") return <svg {...common}><path d="M3 4h18l-7 8.5V19l-4 2v-8.5z" /><path d="M17.5 15.5h4" /><path d="M17.5 19h4" /></svg>;
    if (type === "movers") return <svg {...common}><path d="M7 4v16" /><path d="M3 8l4-4 4 4" /><path d="M17 20V4" /><path d="M13 16l4 4 4-4" /></svg>;
    if (type === "trend") return <svg {...common}><path d="M4 20h16" /><path d="M5 16c3-1 4-6 7-7s5 1 7-4" /><path d="M16 5h3v3" /></svg>;
    if (type === "leaders") return <svg {...common}><path d="M3 17l6-6 4 4 8-8" /><path d="M14 7h7v7" /><circle cx="19" cy="5" r="1.5" fill="currentColor" stroke="none" /></svg>;
    if (type === "breakouts") return <svg {...common}><path d="M4 19h16" /><path d="M4 15l4-4 3 3 5-6 4 4" /><path d="M20 8v4h-4" /></svg>;
    if (type === "pullbacks") return <svg {...common}><path d="M4 8l5 5 3-3 8 8" /><path d="M4 4v4h4" /></svg>;
    if (type === "legend") return <svg {...common}><circle cx="12" cy="8" r="5" /><path d="M8.5 12.5L7 21l5-3 5 3-1.5-8.5" /></svg>;
    if (type === "patterns") return <svg {...common}><path d="M6 4v4" /><rect x="4" y="8" width="4" height="6" rx="1" /><path d="M6 14v6" /><path d="M13 3v3" /><rect x="11" y="6" width="4" height="9" rx="1" /><path d="M13 15v6" /><path d="M19 9v3" /><rect x="17" y="12" width="4" height="5" rx="1" /><path d="M19 17v4" /></svg>;
    return <svg {...common}><path d="M4 19V5" /><path d="M9 19v-7" /><path d="M14 19V8" /><path d="M19 19v-4" /></svg>;
}

// ─── FII / DII FLOW PANEL ────────────────────────────────────────────────────
// Premium treatment for the hero "FII / DII Daily Flow" tile: diverging bars
// around a true zero line (net buying up, net selling down), fixed entity
// colors (FII navy, DII gold) so green/red is reserved for the numbers, an
// interactive day readout (hover / focus / tap) and a FII + DII net tile.
const FLOW_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const FLOW_DII_COLOR = "#c9973a";

function flowNum(v) {
    if (v == null || v === "") return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
}

function flowDateLabel(raw) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(raw || ""));
    if (!m) return raw ? String(raw).slice(5) : "";
    return `${m[3]} ${FLOW_MONTHS[Number(m[2]) - 1] || ""}`.trim();
}

// raw DB values are already in Crores
function flowFmt(v) {
    if (v == null) return null;
    const abs = Math.abs(v);
    const rounded = Math.round(abs);
    const sign = v < 0 && (rounded > 0 || abs >= 1e5) ? "\u2212" : "+";
    const body = abs >= 1e5 ? `${(abs / 1e5).toFixed(1)}L` : rounded.toLocaleString("en-IN");
    return `${sign}${body}`;
}

function FlowArrow({ up }) {
    return (
        <svg width="7" height="7" viewBox="0 0 8 8" aria-hidden="true" style={{ flexShrink: 0 }}>
            <path d={up ? "M4 1L7.5 7H.5Z" : "M4 7L.5 1H7.5Z"} fill="currentColor" />
        </svg>
    );
}

// Shared pieces so every Market Snapshot card follows one structure:
// header (icon + title | status chip) → headline figure + caption → visual → summary tiles.
function heroFigureSize(bare, isCompact) {
    return bare ? 26 : isCompact ? 28 : 26;
}

function HeroStatusChip({ D, tone, dot = true, children }) {
    const c = tone || D.muted;
    const neutral = !tone;
    return (
        <span style={{
            display: "inline-flex", alignItems: "center", gap: 5, height: 20, padding: dot ? "0 7px 0 6px" : "0 7px", borderRadius: 999, flexShrink: 0,
            background: neutral ? D.softFill : withAlpha(c, D.isDark ? 0.16 : 0.09),
            border: `1px solid ${neutral ? D.panelBorder : withAlpha(c, 0.22)}`,
            color: neutral ? D.subtext : c,
            fontSize: 10, fontWeight: 600, lineHeight: 1, letterSpacing: "0.05em", textTransform: "uppercase",
            fontFamily: "'IBM Plex Sans', -apple-system, sans-serif", whiteSpace: "nowrap",
        }}>
            {dot && <span style={{ width: 5, height: 5, borderRadius: "50%", background: neutral ? D.muted : c }} />}
            {children}
        </span>
    );
}

// Small label / value tile used in the footer row of every desktop card.
function HeroStatTile({ D, label, value, tone, unit, swatch, compact = false }) {
    return (
        <div style={{ minWidth: 0, background: D.softFill, borderRadius: 8, padding: compact ? "7px 10px" : "7px 9px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 5, marginBottom: 4, minWidth: 0 }}>
                {swatch && <span style={{ width: 7, height: 7, borderRadius: 2, flexShrink: 0, ...swatch }} />}
                <span style={{ fontSize: 10, color: D.muted, fontWeight: 600, letterSpacing: "0.07em", textTransform: "uppercase", fontFamily: "'IBM Plex Sans', -apple-system, sans-serif", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{label}</span>
            </div>
            <div style={{ display: "flex", alignItems: "baseline", gap: 3, color: tone || D.text, fontFamily: "'IBM Plex Mono', monospace", fontSize: 12.5, fontWeight: 600, lineHeight: 1, letterSpacing: "-0.02em", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap", overflow: "hidden" }}>
                {value}
                {unit && value !== EMPTY_VALUE && <span style={{ fontSize: "0.8em", opacity: 0.6, letterSpacing: 0 }}>{unit}</span>}
            </div>
        </div>
    );
}

const FiiDiiPanel = React.memo(function FiiDiiPanel({ D, isCompact, data, bare = false }) {
    const reduceMotion = typeof window !== "undefined" && typeof window.matchMedia === "function"
        && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const [ready, setReady] = useState(reduceMotion);
    const [active, setActive] = useState(null);
    const [width, setWidth] = useState(0);
    const rootRef = useRef(null);

    useEffect(() => {
        if (reduceMotion) return undefined;
        const id = requestAnimationFrame(() => setReady(true));
        return () => cancelAnimationFrame(id);
    }, [reduceMotion]);

    useEffect(() => {
        const el = rootRef.current;
        if (!el || typeof ResizeObserver === "undefined") return undefined;
        const ro = new ResizeObserver(entries => {
            const w = entries[0]?.contentRect?.width;
            if (Number.isFinite(w)) setWidth(Math.round(w));
        });
        ro.observe(el);
        return () => ro.disconnect();
    }, []);

    // data: fii_dii_activity rows sorted desc by date -> last 7 sessions, oldest→newest
    const rows = useMemo(() => (data || []).slice(0, 7).reverse().map(r => ({
        date: r.date,
        fii: flowNum(r.fii_net),
        dii: flowNum(r.dii_net),
    })), [data]);

    // Combined FII + DII net over the last 5 sessions (independent of hover).
    const net5 = useMemo(() => {
        const last = (data || []).slice(0, 5);
        if (!last.length) return null;
        let sum = 0, any = false;
        last.forEach(r => {
            const f = flowNum(r.fii_net), d = flowNum(r.dii_net);
            if (f != null) { sum += f; any = true; }
            if (d != null) { sum += d; any = true; }
        });
        return any ? sum : null;
    }, [data]);

    const fiiColor = D.accent || "#1e3a5f";
    const diiColor = FLOW_DII_COLOR;
    const posColor = D.pos || "#0e7a53";
    const negColor = D.neg || "#c23b3b";
    const narrow = width > 0 && width < (bare ? 270 : 230);

    const lastIdx = rows.length - 1;
    const idx = active != null && active <= lastIdx ? active : lastIdx;
    const showing = rows[idx];
    const isLatest = idx === lastIdx;

    // ── scale: shared unit, zero line positioned by data range ──────────────
    const H = bare ? 60 : isCompact ? 72 : 76;
    const vals = rows.flatMap(r => [r.fii, r.dii]).filter(v => v != null);
    const posMax = Math.max(0, ...vals);
    const negMax = Math.max(0, ...vals.map(v => -v));
    const span = Math.max(posMax + negMax, 1);
    const unit = (H - 8) / span;
    const zeroY = 4 + posMax * unit;
    const barW = isCompact ? 11 : 11;
    const barGap = isCompact ? 2 : 3;
    const zeroLine = D.isDark ? withAlpha("#e2e8f0", 0.22) : withAlpha("#0f172a", 0.2);

    const net = showing && (showing.fii != null || showing.dii != null) ? (showing.fii || 0) + (showing.dii || 0) : null;
    const tone = net == null ? null : net >= 0 ? posColor : negColor;
    const signColor = v => (v == null ? D.muted : v >= 0 ? posColor : negColor);
    const figSize = heroFigureSize(bare, isCompact);
    const netTxt = flowFmt(net);

    const stats = [
        { key: "fii", label: "FII", v: showing?.fii, swatch: { background: fiiColor } },
        { key: "dii", label: "DII", v: showing?.dii, swatch: { background: diiColor } },
        ...(narrow ? [] : [{ key: "n5", label: "5D Net", v: net5, swatch: { border: `1.5px solid ${D.muted}`, boxSizing: "border-box" } }]),
    ];

    const renderBar = (v, color, i) => {
        if (v == null) return <div key="empty" style={{ flex: 1, maxWidth: barW }} />;
        const pos = v >= 0;
        const h = Math.max(2, Math.round(Math.abs(v) * unit));
        return (
            <div key={pos ? "p" : "n"} style={{ flex: 1, maxWidth: barW, position: "relative" }}>
                <div style={{
                    position: "absolute", left: 0, right: 0,
                    [pos ? "bottom" : "top"]: pos ? H - zeroY : zeroY,
                    height: h, background: color,
                    borderRadius: pos ? "3px 3px 1px 1px" : "1px 1px 3px 3px",
                    transformOrigin: pos ? "bottom" : "top",
                    transform: `scaleY(${ready ? 1 : 0})`,
                    transition: reduceMotion ? "none" : "transform .6s cubic-bezier(.22,1,.36,1)",
                    transitionDelay: reduceMotion ? "0ms" : `${i * 45}ms`,
                }} />
            </div>
        );
    };

    return (
        <div ref={rootRef} style={{
            position: "relative", minWidth: 0, width: "100%", maxWidth: "100%", height: "100%",
            boxSizing: "border-box", overflow: "hidden", display: "flex", flexDirection: "column",
            gap: bare ? 9 : 8,
            padding: bare ? "14px 14px 12px" : isCompact ? "18px 18px 14px" : "16px 16px 14px",
            ...(bare ? { borderRadius: 0, background: "transparent", border: "none" } : heroSurface(D)),
            ...(isCompact && !bare ? { gridColumn: "1 / -1" } : {}),
        }}>
            {tone && (
                <div aria-hidden="true" style={{ position: "absolute", top: 0, left: bare ? 14 : 16, right: bare ? 14 : 16, height: 2, borderRadius: "0 0 2px 2px", background: withAlpha(tone, D.isDark ? 0.75 : 0.6) }} />
            )}

            {/* header: icon + title | session chip (follows hover) */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, minHeight: bare ? 22 : 24 }}>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                    {!bare && <HeroIconTile D={D} type="flow" />}
                    <HeroCardTitle D={D} bare={bare} style={{ overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 }}>{bare ? "FII / DII Flow" : "Institutional Flows"}</HeroCardTitle>
                </span>
                {showing && (
                    <span aria-live="polite">
                        <HeroStatusChip D={D} tone={isLatest ? D.accent : null}>{isLatest && !narrow && !(width > 0 && width < 340) ? "Latest \u00b7 " : ""}{flowDateLabel(showing.date)}</HeroStatusChip>
                    </span>
                )}
            </div>

            {!rows.length ? (
                <div style={{ color: D.muted, fontSize: 13 }}>waiting for data</div>
            ) : (
                <>
                    {/* headline: combined net for the session in focus */}
                    <div>
                        <div style={{ display: "flex", alignItems: "baseline", gap: 6, color: tone || D.text, fontFamily: "'IBM Plex Mono', monospace", fontWeight: 600, fontSize: figSize, lineHeight: 1, letterSpacing: "-0.03em", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                            {netTxt ?? EMPTY_VALUE}
                            {netTxt && <span style={{ fontSize: "0.5em", fontWeight: 600, opacity: 0.6, letterSpacing: 0 }}>Cr</span>}
                        </div>
                        <div style={{ fontSize: 12, color: D.subtext, marginTop: 5, fontFamily: "'IBM Plex Sans', -apple-system, sans-serif" }}>
                            FII + DII net{bare ? "" : " \u00b7 cash market, \u20B9 crore"}
                        </div>
                    </div>

                    {/* diverging bars, one pair per session */}
                    <div style={{ position: "relative", width: "100%", minWidth: 0, marginTop: "auto" }}>
                        <div aria-hidden="true" style={{ position: "absolute", left: 0, right: 0, top: zeroY, height: 1, background: zeroLine, pointerEvents: "none" }} />
                        <div style={{ display: "flex", alignItems: "stretch", gap: isCompact ? 3 : 3, width: "100%", minWidth: 0 }}>
                            {rows.map((r, i) => {
                                const hl = i === idx;
                                const dim = active != null && !hl;
                                return (
                                    <div
                                        key={`${r.date}-${i}`}
                                        tabIndex={0}
                                        role="group"
                                        aria-label={`${flowDateLabel(r.date)}: FII ${flowFmt(r.fii) ?? "n/a"} crore, DII ${flowFmt(r.dii) ?? "n/a"} crore`}
                                        onMouseEnter={() => setActive(i)}
                                        onMouseLeave={() => setActive(null)}
                                        onFocus={() => setActive(i)}
                                        onBlur={() => setActive(null)}
                                        onClick={() => setActive(i)}
                                        style={{ flex: 1, minWidth: 0, position: "relative", display: "flex", flexDirection: "column", alignItems: "center", gap: 6, outline: "none", cursor: "default" }}
                                    >
                                        <div aria-hidden="true" style={{ position: "absolute", inset: 0, borderRadius: 6, background: hl ? withAlpha(fiiColor, D.isDark ? 0.12 : 0.06) : "transparent", transition: "background .15s ease" }} />
                                        <div style={{ position: "relative", display: "flex", justifyContent: "center", gap: barGap, width: "100%", height: H, opacity: dim ? 0.5 : 1, transition: "opacity .15s ease" }}>
                                            {renderBar(r.fii, fiiColor, i)}
                                            {renderBar(r.dii, diiColor, i)}
                                        </div>
                                        <div style={{
                                            position: "relative", width: "100%", textAlign: "center", whiteSpace: "nowrap", paddingBottom: 3,
                                            fontSize: bare ? 11 : 10, fontFamily: "'IBM Plex Mono', monospace", letterSpacing: "-0.02em",
                                            fontWeight: hl ? 600 : 500, color: hl ? D.text : D.muted, transition: "color .15s ease",
                                        }}>{width > 0 && width < (bare ? 340 : 270) ? String(flowDateLabel(r.date)).split(" ")[0] : flowDateLabel(r.date)}</div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>

                    {/* FII · DII (session in focus) · 5-session combined net */}
                    <div style={{ display: "grid", gridTemplateColumns: `repeat(${stats.length}, minmax(0, 1fr))`, gap: 6, width: "100%", minWidth: 0 }}>
                        {stats.map(st => {
                            const txt = flowFmt(st.v);
                            return (
                                <HeroStatTile
                                    key={st.key}
                                    D={D}
                                    compact={bare}
                                    label={st.label}
                                    swatch={st.swatch}
                                    tone={signColor(st.v)}
                                    unit="Cr"
                                    value={txt == null ? EMPTY_VALUE : (
                                        <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                                            <FlowArrow up={st.v >= 0} />{txt}
                                        </span>
                                    )}
                                />
                            );
                        })}
                    </div>
                </>
            )}
        </div>
    );
});

function NiftyPePanel({ D, isCompact, data, card = false }) {
    const [hoverIdx, setHoverIdx] = React.useState(null);
    const rows = (data || [])
        .filter(r => r && r.pe_ratio != null && Number.isFinite(Number(r.pe_ratio)))
        .slice()
        .sort((a, b) => new Date(a.date) - new Date(b.date));

    if (!rows.length) {
        return (
            <div style={{ minWidth: 0, display: "flex", flexDirection: "column", justifyContent: "center", height: "100%" }}>
                <div style={{
                    fontSize: 12, fontWeight: 600, letterSpacing: "0.08em", textTransform: "uppercase",
                    color: D.muted, fontFamily: "'IBM Plex Sans', -apple-system, sans-serif",
                }}>
                    Nifty 50 &middot; P/E (TTM)
                </div>
                <div style={{ color: D.muted, fontSize: 13, marginTop: 10 }}>waiting for data</div>
            </div>
        );
    }

    const values = rows.map(r => Number(r.pe_ratio));
    const latest = rows[rows.length - 1];
    const prev = rows.length > 1 ? rows[rows.length - 2] : null;
    const pe = values[values.length - 1];
    const delta = prev ? pe - Number(prev.pe_ratio) : null;
    const deltaPct = prev && Number(prev.pe_ratio) ? (delta / Number(prev.pe_ratio)) * 100 : null;
    const avg = values.reduce((a, b) => a + b, 0) / values.length;
    const min = Math.min(...values);
    const max = Math.max(...values);

    const zone = pe >= avg * 1.08 ? "Rich" : pe <= avg * 0.92 ? "Cheap" : "Fair";
    const zoneColor = zone === "Rich" ? (D.neg || "#ef4444") : zone === "Cheap" ? (D.pos || "#10b981") : D.accent;
    const zoneBg = zone === "Rich" ? D.negSoft : zone === "Cheap" ? D.posSoft : withAlpha(D.accent, D.isDark ? 0.16 : 0.09);

    let dateLabel = latest.updated_at || latest.date;
    try {
        dateLabel = new Date(latest.updated_at || latest.date).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
    } catch { /* keep raw date on parse failure */ }

    // per-point "Mon YYYY" labels for the hover tooltip
    const monthLabels = rows.map(r => {
        try { return new Date(r.date).toLocaleDateString("en-IN", { month: "short", year: "numeric" }); }
        catch { return String(r.date); }
    });

    // ── sparkline geometry (hand-rolled SVG, no chart lib) ──────────────────
    const vw = 300;
    const vh = isCompact ? 44 : card ? 74 : 80;
    const padY = 6;
    const range = Math.max(max - min, 0.01);
    const stepX = values.length > 1 ? vw / (values.length - 1) : vw;
    const points = values.map((v, i) => [
        i * stepX,
        padY + (1 - (v - min) / range) * (vh - padY * 2),
    ]);
    const linePath = points.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
    const areaPath = `${linePath} L${vw},${vh} L0,${vh} Z`;
    const avgY = padY + (1 - (avg - min) / range) * (vh - padY * 2);
    const last = points[points.length - 1];
    const lineColor = D.accent || "#2563eb";
    const hovered = hoverIdx != null ? points[hoverIdx] : null;

    // ── low/avg/high range-bar geometry ──────────────────────────────────────
    const barPct = v => Math.min(100, Math.max(0, ((v - min) / range) * 100));
    const avgPct = barPct(avg);
    const currentPct = barPct(pe);

    return (
        <div style={{
            minWidth: 0, display: "flex", flexDirection: "column", height: "100%",
            ...(card ? {
                position: "relative", overflow: "hidden", boxSizing: "border-box",
                padding: "16px 16px 14px", ...heroSurface(D),
            } : {}),
        }}>
            {card && (
                <div aria-hidden="true" style={{ position: "absolute", top: 0, left: 16, right: 16, height: 2, borderRadius: "0 0 2px 2px", background: withAlpha(zoneColor, D.isDark ? 0.75 : 0.6) }} />
            )}
            {/* Header row — title top-left, valuation badge top-right (desktop card + mobile) */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "nowrap", minHeight: card ? 24 : 18, marginBottom: card ? 8 : 14 }}>
                {card ? (
                    <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                        <HeroIconTile D={D} type="pe" />
                        <HeroCardTitle D={D}>Nifty 50 P/E</HeroCardTitle>
                    </div>
                ) : (
                    <HeroCardTitle D={D} bare>Nifty 50 P/E</HeroCardTitle>
                )}
                <HeroStatusChip D={D} tone={zoneColor}>{zone === "Fair" ? "Fair value" : `${zone} vs 2Y avg`}</HeroStatusChip>
            </div>

            <div style={{ display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
                <span style={{
                    fontSize: isCompact ? 28 : card ? 26 : 42, fontWeight: 600, letterSpacing: "-0.03em",
                    color: D.text, fontFamily: "'IBM Plex Mono', monospace", lineHeight: 1,
                }}>{pe.toFixed(2)}</span>
                {delta != null && (
                    <span style={{
                        fontSize: card ? 11.5 : 13, fontWeight: 600, fontFamily: "'IBM Plex Mono', monospace",
                        color: delta >= 0 ? (D.pos || "#10b981") : (D.neg || "#ef4444"),
                        ...(card ? {
                            display: "inline-flex", alignItems: "center", gap: 5, padding: "3px 7px", borderRadius: 6, whiteSpace: "nowrap",
                            background: delta >= 0 ? D.posSoft : D.negSoft,
                        } : {}),
                    }}>
                        {card && delta !== 0 && <FlowArrow up={delta > 0} />}
                        {delta >= 0 ? "+" : "\u2212"}{Math.abs(delta).toFixed(2)}
                        {deltaPct != null ? ` (${deltaPct >= 0 ? "+" : ""}${deltaPct.toFixed(1)}%)` : ""}
                    </span>
                )}
            </div>
            <div style={{ fontSize: card ? 12 : 13, color: D.subtext, marginTop: card ? 5 : 4, fontFamily: "'IBM Plex Sans', -apple-system, sans-serif" }}>
                Price / earnings (TTM) &middot; {card ? String(dateLabel).replace(/-/g, " ") : dateLabel}
            </div>

            <div style={{ marginTop: "auto", paddingTop: isCompact ? 8 : card ? 10 : 14 }}>
                {card && (
                    <HeroTrendChart D={D} points={rows.map(r => ({ date: r.date, value: Number(r.pe_ratio) }))} dp={2} height={84} gid="pe" avgLabel="2Y AVG" tipLabel={heroMonthYear} />
                )}
                <div style={{ position: "relative", display: card ? "none" : "block" }}>
                    <svg
                        viewBox={`0 0 ${vw} ${vh}`}
                        width="100%"
                        height={vh}
                        preserveAspectRatio="none"
                        style={{ display: "block", overflow: "visible" }}
                        onMouseLeave={() => setHoverIdx(null)}
                    >
                        <defs>
                            <linearGradient id="niftyPeGrad" x1="0" y1="0" x2="0" y2="1">
                                <stop offset="0%" stopColor={lineColor} stopOpacity="0.28" />
                                <stop offset="100%" stopColor={lineColor} stopOpacity="0" />
                            </linearGradient>
                        </defs>
                        <line x1="0" y1={avgY} x2={vw} y2={avgY} stroke={D.muted} strokeOpacity="0.35" strokeWidth="1" strokeDasharray="3,3" />
                        <path d={areaPath} fill="url(#niftyPeGrad)" stroke="none" />
                        <path d={linePath} fill="none" stroke={lineColor} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                        {hovered && (
                            <line x1={hovered[0]} y1="0" x2={hovered[0]} y2={vh} stroke={D.muted} strokeOpacity="0.4" strokeWidth="1" strokeDasharray="2,2" />
                        )}
                        {last && <circle cx={last[0]} cy={last[1]} r="3.2" fill={lineColor} stroke={D.panelBg} strokeWidth="1.5" />}
                        {hovered && <circle cx={hovered[0]} cy={hovered[1]} r="4" fill={lineColor} stroke={D.panelBg} strokeWidth="2" />}
                        {/* invisible per-month hit targets, one column per data point */}
                        {points.map(([x], i) => (
                            <rect
                                key={i}
                                x={Math.max(0, x - stepX / 2)}
                                y="0"
                                width={Math.max(stepX, 4)}
                                height={vh}
                                fill="transparent"
                                onMouseEnter={() => setHoverIdx(i)}
                                style={{ cursor: "crosshair" }}
                            />
                        ))}
                    </svg>
                    {hovered && (
                        <div style={{
                            position: "absolute",
                            left: `${(hovered[0] / vw) * 100}%`,
                            top: `${(hovered[1] / vh) * 100}%`,
                            transform: `translate(${hoverIdx === 0 ? "-4px" : hoverIdx === points.length - 1 ? "calc(-100% + 4px)" : "-50%"}, calc(-100% - 10px))`,
                            background: D.panelBg,
                            border: `1px solid ${D.panelBorder}`,
                            borderRadius: 6,
                            padding: "5px 9px",
                            boxShadow: D.shadowMd || "0 6px 16px rgba(0,0,0,0.16)",
                            fontSize: 11,
                            fontFamily: "'IBM Plex Sans', -apple-system, sans-serif",
                            color: D.subtext,
                            whiteSpace: "nowrap",
                            pointerEvents: "none",
                            zIndex: 5,
                        }}>
                            {monthLabels[hoverIdx]}{"  "}
                            <span style={{ fontFamily: "'IBM Plex Mono', monospace", fontWeight: 600, color: D.text }}>
                                {values[hoverIdx].toFixed(2)}
                            </span>
                        </div>
                    )}
                </div>

                {/* low → high range bar, colored cheap(green) → rich(red), with a marker at the current reading */}
                <div style={{ marginTop: card ? 12 : 14 }}>
                    <div style={{
                        position: "relative", height: 6, borderRadius: 999,
                        background: `linear-gradient(90deg, ${D.pos || "#10b981"} 0%, #eab308 50%, ${D.neg || "#ef4444"} 100%)`,
                    }}>
                        <div title={`2Y average ${avg.toFixed(2)}`} style={{
                            position: "absolute", left: `${avgPct}%`, top: -3, bottom: -3, width: 2,
                            background: D.panelBg, opacity: 0.85, transform: "translateX(-50%)",
                        }} />
                        <div title={`Now ${pe.toFixed(2)} — ${zone}`} style={{
                            position: "absolute", left: `${currentPct}%`, top: -5, width: 4, height: 16, borderRadius: 2,
                            background: zoneColor, border: `1.5px solid ${D.panelBg}`, transform: "translateX(-50%)",
                            boxShadow: "0 1px 3px rgba(0,0,0,0.35)",
                        }} />
                    </div>
                    <div style={{
                        display: "flex", justifyContent: "space-between", marginTop: 6,
                        fontSize: 11, color: D.muted, fontFamily: "'IBM Plex Mono', monospace",
                    }}>
                        <span>Low {min.toFixed(1)}</span>
                        <span>Avg {avg.toFixed(1)}</span>
                        <span>High {max.toFixed(1)}</span>
                    </div>
                </div>
            </div>
        </div>
    );
}

// ─── BREADTH PANEL ───────────────────────────────────────────────────────────
// Premium treatment for the hero "Breadth" tile: regime chip, proportional
// meter rails (with a 50% reference tick on the SMA rows), split-weight
// numerals, and an as-of footer. Flat surfaces only, per the design system.
const BREADTH_REGIME_STRONG = 60;   // avg(above 50D, above 200D) >= this -> "Strong"
const BREADTH_REGIME_MIXED = 40;    // avg >= this -> "Mixed", otherwise "Weak"

const BreadthMeterRow = React.memo(function BreadthMeterRow({ D, isCompact, item, ready, reduceMotion }) {
    const ok = Number.isFinite(item.raw);
    const pct = ok ? Math.max(0, Math.min(100, item.raw)) : 0;
    const railColor = item.color === D.text ? D.muted : item.color;
    const trackColor = D.isDark ? withAlpha("#94a3b8", 0.16) : withAlpha("#0f172a", 0.07);
    const tickColor = D.isDark ? withAlpha("#e2e8f0", 0.5) : withAlpha("#0f172a", 0.32);
    return (
        <div style={{ minWidth: 0 }}>
            <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8, marginBottom: isCompact ? 3 : 2 }}>
                <span style={{
                    color: D.subtext, fontSize: isCompact ? 11.5 : 12, lineHeight: 1.2, fontWeight: 500,
                    whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
                    fontFamily: "'IBM Plex Sans', -apple-system, sans-serif",
                }}>{isCompact && item.short ? item.short : item.label}</span>
                <span style={{
                    color: item.color, fontFamily: "'IBM Plex Mono', monospace", fontSize: isCompact ? 15 : 13,
                    fontWeight: 600, lineHeight: 1, letterSpacing: "-0.02em", fontVariantNumeric: "tabular-nums", flexShrink: 0,
                }}>
                    {ok ? item.raw.toFixed(1) : EMPTY_VALUE}
                    {ok && <span style={{ fontSize: "0.72em", fontWeight: 600, marginLeft: 1, opacity: 0.6, letterSpacing: 0 }}>%</span>}
                </span>
            </div>
            <div
                role="meter"
                aria-label={item.label}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={ok ? Number(item.raw.toFixed(1)) : undefined}
                style={{ position: "relative", height: isCompact ? 8 : 6 }}
            >
                <div style={{ position: "absolute", left: 0, right: 0, top: isCompact ? 2 : 1, height: 4, borderRadius: 999, background: trackColor, overflow: "hidden" }}>
                    <div style={{
                        height: "100%", width: `${ready ? pct : 0}%`, borderRadius: 999, background: railColor,
                        transition: reduceMotion ? "none" : "width .7s cubic-bezier(.22,1,.36,1)",
                    }} />
                </div>
                {item.ref50 && (
                    <div title="50% line" style={{ position: "absolute", left: "50%", top: 0, width: 1, height: isCompact ? 8 : 6, background: tickColor, transform: "translateX(-0.5px)", borderRadius: 1 }} />
                )}
            </div>
        </div>
    );
});

const BreadthPanel = React.memo(function BreadthPanel({ D, isCompact, snapshot, bare = false }) {
    const reduceMotion = typeof window !== "undefined" && typeof window.matchMedia === "function"
        && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const [ready, setReady] = useState(reduceMotion);
    useEffect(() => {
        if (reduceMotion) return undefined;
        const id = requestAnimationFrame(() => setReady(true));
        return () => cancelAnimationFrame(id);
    }, [reduceMotion]);

    const high = Number(snapshot?.near_52w_high);
    const low = Number(snapshot?.near_52w_low);
    const sma50 = Number(snapshot?.above_sma50);
    const sma200 = Number(snapshot?.above_sma200);
    const posColor = D.pos || "#0e7a53";
    const negColor = D.neg || "#c23b3b";

    const items = [
        { label: "Near 52W high", short: "52W high", raw: high, color: high >= low ? posColor : D.text },
        { label: "Near 52W low", short: "52W low", raw: low, color: low > high ? negColor : D.text },
        { label: "Above 50DMA", short: "> 50DMA", raw: sma50, color: sma50 >= 50 ? posColor : negColor, ref50: true },
        { label: "Above 200DMA", short: "> 200DMA", raw: sma200, color: sma200 >= 50 ? posColor : negColor, ref50: true },
    ];

    // Headline: participation = share of NSE stocks above their 50 and 200 DMA (average of the two).
    const participation = Number.isFinite(sma50) && Number.isFinite(sma200) ? (sma50 + sma200) / 2 : null;
    let regime = null;
    if (participation != null) {
        regime = participation >= BREADTH_REGIME_STRONG
            ? { text: "Strong", tone: posColor }
            : participation >= BREADTH_REGIME_MIXED
                ? { text: "Mixed", tone: D.accent }
                : { text: "Weak", tone: negColor };
    }
    const netHighs = Number.isFinite(high) && Number.isFinite(low) ? high - low : null;
    const trendGap = Number.isFinite(sma50) && Number.isFinite(sma200) ? sma50 - sma200 : null;
    const pts = v => (v == null ? EMPTY_VALUE : `${v >= 0 ? "+" : "\u2212"}${Math.abs(v).toFixed(1)}`);
    const toneOf = v => (v == null || Math.abs(v) < 0.05 ? D.muted : v > 0 ? posColor : negColor);

    let asOf = null;
    if (snapshot?.date) {
        try {
            asOf = new Date(snapshot.date).toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
            if (asOf === "Invalid Date") asOf = null;
        } catch { asOf = null; }
    }
    const figSize = heroFigureSize(bare, isCompact);
    const twoByTwo = isCompact;

    return (
        <div style={{
            position: "relative", minWidth: 0, width: "100%", maxWidth: "100%", height: "100%",
            boxSizing: "border-box", overflow: "hidden", display: "flex", flexDirection: "column",
            gap: bare ? 9 : 8,
            padding: bare ? "14px 14px 12px" : isCompact ? "18px 18px 14px" : "16px 16px 14px",
            ...(bare ? { borderRadius: 0, background: "transparent", border: "none" } : heroSurface(D)),
        }}>
            {regime && (
                <div aria-hidden="true" style={{ position: "absolute", top: 0, left: bare ? 14 : 16, right: bare ? 14 : 16, height: 2, borderRadius: "0 0 2px 2px", background: withAlpha(regime.tone, D.isDark ? 0.75 : 0.6) }} />
            )}

            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, minHeight: bare ? 22 : 24 }}>
                {bare ? (
                    <HeroCardTitle D={D} bare>Breadth</HeroCardTitle>
                ) : (
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                        <HeroIconTile D={D} type="breadth" />
                        <HeroCardTitle D={D}>Market Breadth</HeroCardTitle>
                    </span>
                )}
                {regime && <HeroStatusChip D={D} tone={regime.tone}>{regime.text}</HeroStatusChip>}
            </div>

            {/* headline participation figure */}
            <div>
                <div style={{ display: "flex", alignItems: "baseline", gap: 3, color: D.text, fontFamily: "'IBM Plex Mono', monospace", fontWeight: 600, fontSize: figSize, lineHeight: 1, letterSpacing: "-0.03em", fontVariantNumeric: "tabular-nums" }}>
                    {participation != null ? participation.toFixed(1) : EMPTY_VALUE}
                    {participation != null && <span style={{ fontSize: "0.55em", fontWeight: 600, opacity: 0.55, letterSpacing: 0 }}>%</span>}
                </div>
                <div style={{ fontSize: 12, color: D.subtext, marginTop: 5, fontFamily: "'IBM Plex Sans', -apple-system, sans-serif", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {bare ? "Participation" : "Participation \u00b7 above 50 & 200 DMA"}{asOf ? ` \u00b7 ${asOf}` : ""}
                </div>
            </div>

            {/* four meters */}
            <div style={{ marginTop: bare ? 6 : "auto" }}>
                {twoByTwo ? (
                    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)", columnGap: 16, rowGap: 10 }}>
                        {items.map(it => <BreadthMeterRow key={it.label} D={D} isCompact item={it} ready={ready} reduceMotion={reduceMotion} />)}
                    </div>
                ) : (
                    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                        {items.slice(0, 2).map(it => <BreadthMeterRow key={it.label} D={D} isCompact={false} item={it} ready={ready} reduceMotion={reduceMotion} />)}
                        <div aria-hidden="true" style={{ height: 1, background: D.panelBorder, margin: "0" }} />
                        {items.slice(2).map(it => <BreadthMeterRow key={it.label} D={D} isCompact={false} item={it} ready={ready} reduceMotion={reduceMotion} />)}
                    </div>
                )}
            </div>

            {/* derived spreads (desktop) */}
            {!bare && (
                <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 6 }}>
                    <HeroStatTile D={D} label={"Highs \u2212 Lows"} value={pts(netHighs)} unit="pts" tone={toneOf(netHighs)} />
                    <HeroStatTile D={D} label={"50D \u2212 200D"} value={pts(trendGap)} unit="pts" tone={toneOf(trendGap)} />
                </div>
            )}
        </div>
    );
});


// ─── MACRO CARDS (USD/INR · BRENT CRUDE · US DOLLAR INDEX) ───────────────────
// Premium tiles that sit under the P/E · Breadth · FII/DII row. Backed by
// `yahoo_macro_daily` (one row per symbol per day). Same visual language as the
// panels above: regime chip, hairline tone bar, mono numerals, true-pixel
// sparkline with hover/tap scrub and a 2Y range rail.
const MACRO_YEARS = 2;      // lookback for the sparkline, range rail and average
const MACRO_MAX_ROWS = 560; // ~2Y of daily sessions per symbol (stays under PostgREST's 1000-row cap)
const YAHOO_MACRO_CARDS = [
    { key: "usdinr", symbol: "USDINR=X", label: "USD / INR", sub: "Rupees per US dollar", prefix: "\u20B9", icon: "fx", dp: 2 },
    { key: "brent", symbol: "BZ=F", label: "Brent Crude", sub: "Futures \u00B7 USD per barrel", prefix: "$", icon: "oil", dp: 2 },
    { key: "dxy", symbol: "DX-Y.NYB", label: "US Dollar Index", sub: "ICE \u00B7 index points", prefix: "", icon: "dxy", dp: 2 },
];
const MACRO_SYMBOLS = YAHOO_MACRO_CARDS.map(c => c.symbol);

// Third row: Gold, Silver (precious_metal_prices) and the US 10Y yield (us_treasury_yields).
// `tint` gives the metals a restrained metallic accent (icon tile, chip, chart line);
// drop it to fall back to the theme accent. `bps` renders the day change in basis points.
const EXTRA_MACRO_CARDS = [
    { key: "gold", symbol: "GC=F", label: "Gold", sub: "COMEX futures \u00B7 USD per troy oz", prefix: "$", icon: "gold", dp: 2, tint: { light: "#a8741a", dark: "#e0b64a" } },
    { key: "silver", symbol: "SI=F", label: "Silver", sub: "COMEX futures \u00B7 USD per troy oz", prefix: "$", icon: "silver", dp: 2, tint: { light: "#64748b", dark: "#a9b6c9" } },
    { key: "us10y", symbol: "US10Y", label: "US 10Y Yield", sub: "10-year Treasury \u00B7 FRED", suffix: "%", icon: "yield", dp: 2, bps: true },
];
const MACRO_CARDS = [...YAHOO_MACRO_CARDS, ...EXTRA_MACRO_CARDS];

// Feeds for the extra cards. International metals + yields give the 2Y chart; the India
// metal rows (IBJA, INR) only need the latest print per symbol.
const metalPath = sym => `precious_metal_prices?select=observation_date,symbol,price,previous_price,change_value,change_percent&symbol=eq.${encodeURIComponent(sym)}&order=observation_date.desc&limit=${MACRO_MAX_ROWS}`;
const EXTRA_MACRO_FEEDS = [
    { key: "gold", path: metalPath("GC=F") },
    { key: "silver", path: metalPath("SI=F") },
    { key: "india", path: "precious_metal_prices?select=observation_date,symbol,price,change_percent,source_status&market=eq.India&order=observation_date.desc&limit=24" },
    { key: "yields", path: `us_treasury_yields?select=observation_date,yield_3m,yield_2y,yield_10y,yield_30y,change_3m,change_2y,change_10y,change_30y&order=observation_date.desc&limit=${MACRO_MAX_ROWS}` },
];

// rows (desc by observation_date, any symbol mix) -> { [symbol]: points[] oldest -> newest }
function buildMacroSeries(rows) {
    const bucket = {};
    (Array.isArray(rows) ? rows : []).forEach(r => {
        if (!r || !r.symbol || !r.observation_date) return;
        const close = flowNum(r.close_price);
        if (close == null) return;
        const b = bucket[r.symbol] || (bucket[r.symbol] = { seen: new Set(), list: [] });
        if (b.seen.has(r.observation_date)) return;
        b.seen.add(r.observation_date);
        b.list.push({
            date: r.observation_date,
            close,
            prev: flowNum(r.previous_close),
            change: flowNum(r.change_value),
            pct: flowNum(r.change_percent),
        });
    });
    const out = {};
    Object.keys(bucket).forEach(sym => {
        // list is newest-first; keep only the trailing MACRO_YEARS from the latest date
        const latest = new Date(`${bucket[sym].list[0].date}T00:00:00Z`);
        latest.setUTCFullYear(latest.getUTCFullYear() - MACRO_YEARS);
        const cutoff = Number.isNaN(latest.getTime()) ? "" : latest.toISOString().slice(0, 10);
        const list = bucket[sym].list.filter(p => !cutoff || String(p.date) >= cutoff).reverse();
        if (list.length) out[sym] = list;
    });
    return out;
}

// Gold / Silver / US10Y rows -> the same { [symbol]: points[] } shape as buildMacroSeries.
function buildExtraMacroSeries(rows) {
    const r = rows || {};
    const metal = list => (Array.isArray(list) ? list : []).map(x => ({
        symbol: x.symbol, observation_date: x.observation_date,
        close_price: x.price, previous_close: x.previous_price,
        change_value: x.change_value, change_percent: x.change_percent,
    }));
    const yields = (Array.isArray(r.yields) ? r.yields : []).map(x => {
        const close = flowNum(x.yield_10y);
        const ch = flowNum(x.change_10y);
        const prev = close != null && ch != null ? close - ch : null;
        return {
            symbol: "US10Y", observation_date: x.observation_date, close_price: close,
            previous_close: prev, change_value: ch, change_percent: prev ? (ch / prev) * 100 : null,
        };
    });
    return buildMacroSeries([...metal(r.gold), ...metal(r.silver), ...yields]);
}

// Footer content for the extra cards: INR prices for gold/silver, tenor strip for yields.
// Shape: { caption: { left, right: { text, sign } }, tiles: [{ label, text, delta?: { text, sign } }], cols }
function buildMacroExtras(rows) {
    const r = rows || {};
    const out = {};
    const sgn = v => (v > 0 ? 1 : v < 0 ? -1 : 0);
    const signed = (v, dp, unit = "") => `${v >= 0 ? "+" : "\u2212"}${Math.abs(v).toFixed(dp)}${unit}`;
    const inr = v => `\u20B9${Number(v).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;

    const latest = {};
    (Array.isArray(r.india) ? r.india : []).forEach(x => {
        if (!x || !x.symbol || flowNum(x.price) == null) return;
        const cur = latest[x.symbol];
        if (!cur || String(x.observation_date) > String(cur.observation_date)) latest[x.symbol] = x;
    });
    const caption = row => {
        const pct = flowNum(row.change_percent);
        return {
            left: `India \u00B7 IBJA${String(row.source_status || "").toLowerCase() === "provisional" ? " \u00B7 provisional" : ""}`,
            right: pct != null ? { text: signed(pct, 2, "%"), sign: sgn(pct) } : null,
        };
    };
    const goldTiles = [["GOLD_IN_24K", "24K / g"], ["GOLD_IN_22K", "22K / g"], ["GOLD_IN_18K", "18K / g"]]
        .filter(([sym]) => latest[sym])
        .map(([sym, label]) => ({ label, text: inr(flowNum(latest[sym].price)) }));
    if (goldTiles.length) out.gold = { caption: caption(latest.GOLD_IN_24K || latest[Object.keys(latest).find(k => k.startsWith("GOLD_IN"))]), tiles: goldTiles };
    if (latest.SILVER_IN) {
        const kg = flowNum(latest.SILVER_IN.price);
        out.silver = { caption: caption(latest.SILVER_IN), tiles: [{ label: "Per kg", text: inr(kg) }, { label: "Per 10 g", text: inr(kg / 100) }] };
    }

    const y = (Array.isArray(r.yields) ? r.yields : []).reduce((a, x) => (!a || String(x.observation_date) > String(a.observation_date) ? x : a), null);
    if (y && flowNum(y.yield_10y) != null) {
        const tile = (label, vKey, cKey) => {
            const v = flowNum(y[vKey]);
            if (v == null) return null;
            const c = flowNum(y[cKey]);
            return { label, text: `${v.toFixed(2)}%`, delta: c != null ? { text: signed(c * 100, 0, "bp"), sign: sgn(c) } : null };
        };
        const tiles = [tile("3M", "yield_3m", "change_3m"), tile("2Y", "yield_2y", "change_2y"), tile("30Y", "yield_30y", "change_30y")].filter(Boolean);
        const y2 = flowNum(y.yield_2y);
        const spread = y2 != null ? flowNum(y.yield_10y) - y2 : null;
        out.us10y = {
            caption: {
                left: spread == null ? "Yield curve" : `Yield curve \u00B7 ${spread < 0 ? "Inverted" : spread < 0.25 ? "Flat" : "Normal"}`,
                right: spread != null ? { text: `10Y\u20132Y ${signed(spread * 100, 0, " bps")}`, sign: sgn(spread) } : null,
            },
            tiles,
        };
    }
    return out;
}

// Monotone cubic (Fritsch-Carlson) so the curve never overshoots the data.
function macroSmoothPath(pts) {
    const n = pts.length;
    if (n < 2) return "";
    const f = v => v.toFixed(1);
    if (n === 2) return `M${f(pts[0][0])},${f(pts[0][1])} L${f(pts[1][0])},${f(pts[1][1])}`;
    const dx = [], m = [], t = [];
    for (let i = 0; i < n - 1; i++) {
        dx[i] = pts[i + 1][0] - pts[i][0];
        m[i] = (pts[i + 1][1] - pts[i][1]) / (dx[i] || 1);
    }
    t[0] = m[0];
    t[n - 1] = m[n - 2];
    for (let i = 1; i < n - 1; i++) t[i] = m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2;
    for (let i = 0; i < n - 1; i++) {
        if (m[i] === 0) { t[i] = 0; t[i + 1] = 0; continue; }
        const a = t[i] / m[i], b = t[i + 1] / m[i], s = a * a + b * b;
        if (s > 9) { const k = 3 / Math.sqrt(s); t[i] = k * a * m[i]; t[i + 1] = k * b * m[i]; }
    }
    let d = `M${f(pts[0][0])},${f(pts[0][1])}`;
    for (let i = 0; i < n - 1; i++) {
        const h = dx[i] / 3;
        d += ` C${f(pts[i][0] + h)},${f(pts[i][1] + t[i] * h)} ${f(pts[i + 1][0] - h)},${f(pts[i + 1][1] - t[i + 1] * h)} ${f(pts[i + 1][0])},${f(pts[i + 1][1])}`;
    }
    return d;
}

function macroLinePath(pts) {
    return pts.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
}

function macroDateLabel(raw) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(raw || ""));
    if (!m) return raw ? String(raw) : "";
    return `${m[3]} ${FLOW_MONTHS[Number(m[2]) - 1] || ""} ${m[1]}`.trim();
}

// ─── SHARED HERO CARD PRIMITIVES (desktop "Market Snapshot" cards) ───────────
const HERO_SANS = "'IBM Plex Sans', -apple-system, sans-serif";
const HERO_MONO = "'IBM Plex Mono', monospace";

// One elevated surface for all six cards: white, hairline border, layered soft shadow.
function heroSurface(D) {
    return {
        background: D.panelBg,
        border: `1px solid ${D.panelBorder}`,
        borderRadius: 10,
        boxShadow: D.isDark
            ? "0 8px 20px rgba(0,0,0,0.28)"
            : "0 1px 2px rgba(15,23,42,0.04), 0 10px 24px -14px rgba(15,23,42,0.20)",
    };
}

// Desktop: sentence-case title (same voice as the "Indices" heading). Mobile carousel keeps the tracked caps label.
function HeroCardTitle({ D, bare = false, style, children }) {
    return (
        <span style={bare
            ? { fontSize: 12, color: D.muted, fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.11em", fontFamily: HERO_SANS, whiteSpace: "nowrap", ...style }
            : { fontSize: 14, color: D.text, fontWeight: 600, letterSpacing: "-0.01em", fontFamily: HERO_SANS, whiteSpace: "nowrap", ...style }}>
            {children}
        </span>
    );
}

function heroMonthYear(raw) {
    const m = /^(\d{4})-(\d{2})/.exec(String(raw || ""));
    if (!m) return raw ? String(raw) : "";
    return `${FLOW_MONTHS[Number(m[2]) - 1] || ""} ${m[1]}`.trim();
}

// 2-4 "nice" round tick values inside (min, max)
function heroNiceTicks(min, max, count = 3) {
    if (!(max > min)) return [];
    const rawStep = (max - min) / count;
    const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
    const norm = rawStep / mag;
    const step = (norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10) * mag;
    const out = [];
    for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-6; v += step) out.push(Number(v.toFixed(10)));
    return out;
}

// Trend chart with a right-hand value axis, dashed average line, a "current value" tag,
// a 3-point time axis and hover/tap scrub. Used by the P/E card and the three macro cards.
const HeroTrendChart = React.memo(function HeroTrendChart({ D, points, dp = 2, height = 100, gid = "c", avgLabel = "2Y AVG", xLabel = heroMonthYear, tipLabel = macroDateLabel }) {
    const reduceMotion = typeof window !== "undefined" && typeof window.matchMedia === "function"
        && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const [ready, setReady] = useState(reduceMotion);
    const [hoverIdx, setHoverIdx] = useState(null);
    const [width, setWidth] = useState(0);
    const plotRef = useRef(null);

    useEffect(() => {
        if (reduceMotion) return undefined;
        const id = requestAnimationFrame(() => setReady(true));
        return () => cancelAnimationFrame(id);
    }, [reduceMotion]);

    useEffect(() => {
        const el = plotRef.current;
        if (!el || typeof ResizeObserver === "undefined") return undefined;
        const ro = new ResizeObserver(entries => {
            const w = entries[0]?.contentRect?.width;
            if (Number.isFinite(w)) setWidth(Math.round(w));
        });
        ro.observe(el);
        return () => ro.disconnect();
    }, []);

    const n = Array.isArray(points) ? points.length : 0;
    const values = n ? points.map(p => p.value) : [];
    const min = n ? Math.min(...values) : 0;
    const max = n ? Math.max(...values) : 0;
    const avg = n ? values.reduce((a, b) => a + b, 0) / n : 0;
    const flat = !(max - min > 0);

    const gutter = width >= 240 ? 56 : 0;           // right-hand axis gutter; dropped on very narrow cards
    const plotW = Math.max(width - gutter, 0);
    const padT = 9;
    const padB = 6;
    const yOf = v => (flat ? height / 2 : padT + (1 - (v - min) / (max - min)) * (height - padT - padB));
    const pts = n && plotW > 0 ? values.map((v, i) => [n > 1 ? (i * plotW) / (n - 1) : plotW / 2, yOf(v)]) : [];
    const linePath = pts.length > 1 ? (pts.length > 90 ? macroLinePath(pts) : macroSmoothPath(pts)) : "";
    const areaPath = linePath ? `${linePath} L${plotW},${height} L0,${height} Z` : "";
    const ticks = gutter && !flat ? heroNiceTicks(min, max, 3) : [];
    const tickStep = ticks.length > 1 ? ticks[1] - ticks[0] : 1;
    const tickDp = tickStep >= 1 ? 0 : Math.min(3, Math.ceil(-Math.log10(tickStep)));
    const lastPt = pts.length ? pts[pts.length - 1] : null;
    // Axis labels never crowd each other, the AVG label or the current-value tag.
    const avgLabelShown = gutter > 0 && !(lastPt && Math.abs(yOf(avg) - lastPt[1]) < 12);
    const tickLabels = [];
    ticks.slice().sort((a, b) => b - a).forEach(t => {
        const y = yOf(t);
        if (lastPt && Math.abs(y - lastPt[1]) < 13) return;
        if (avgLabelShown && Math.abs(y - yOf(avg)) < 12) return;
        if (tickLabels.some(k => Math.abs(yOf(k) - y) < 14)) return;
        tickLabels.push(t);
    });
    const hoverPt = hoverIdx != null && pts[hoverIdx] ? pts[hoverIdx] : null;
    const avgY = yOf(avg);

    const lineColor = D.accent || "#1e3a5f";
    const gridColor = D.isDark ? withAlpha("#e2e8f0", 0.08) : withAlpha("#0f172a", 0.06);
    const surface = D.isDark ? (D.card || D.panelBg) : D.panelBg;
    const gradId = `heroTrend-${gid}`;

    const onMove = e => {
        const el = plotRef.current;
        if (!el || n < 2 || !plotW) return;
        const rect = el.getBoundingClientRect();
        const x = e.clientX - rect.left;
        setHoverIdx(Math.max(0, Math.min(n - 1, Math.round((x / plotW) * (n - 1)))));
    };

    if (n < 2) return <div style={{ height }} />;

    const tipLeft = hoverPt ? Math.min(Math.max(hoverPt[0], 64), Math.max(plotW - 64, 64)) : 0;
    const tipBelow = hoverPt ? hoverPt[1] < 40 : false;
    const pillTop = lastPt ? Math.min(Math.max(lastPt[1] - 9, 0), height - 18) : 0;

    return (
        <div style={{ width: "100%", minWidth: 0 }}>
            <div
                ref={plotRef}
                role="img"
                aria-label={`Trend, latest ${values[n - 1].toFixed(dp)}, average ${avg.toFixed(dp)}`}
                onPointerMove={onMove}
                onPointerDown={onMove}
                onPointerLeave={() => setHoverIdx(null)}
                onPointerCancel={() => setHoverIdx(null)}
                style={{ position: "relative", height, touchAction: "pan-x pan-y" }}
            >
                {pts.length > 1 && (
                    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} style={{ display: "block", overflow: "visible" }} aria-hidden="true">
                        <defs>
                            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                                <stop offset="0%" stopColor={lineColor} stopOpacity="0.20" />
                                <stop offset="100%" stopColor={lineColor} stopOpacity="0" />
                            </linearGradient>
                        </defs>
                        {ticks.map(t => <line key={`g${t}`} x1="0" y1={yOf(t)} x2={plotW} y2={yOf(t)} stroke={gridColor} strokeWidth="1" />)}
                        {tickLabels.map(t => (
                            <text key={`t${t}`} x={plotW + 8} y={yOf(t) + 3.5} fontSize="10" fontFamily={HERO_MONO} fill={D.muted}>{t.toFixed(tickDp)}</text>
                        ))}
                        <line x1="0" y1={avgY} x2={plotW} y2={avgY} stroke={D.muted} strokeOpacity="0.45" strokeWidth="1" strokeDasharray="3,3" />
                        {gutter > 0 ? (
                            avgLabelShown && (
                                <text x={plotW + 8} y={avgY + 3.5} fontSize="9.5" fontFamily={HERO_MONO} fill={D.muted} fontWeight="700">{`AVG ${avg.toFixed(dp)}`}</text>
                            )
                        ) : (
                            <text x="0" y={avgY > 16 ? avgY - 5 : avgY + 12} fontSize="9.5" fontFamily={HERO_MONO} fill={D.muted} style={{ letterSpacing: "0.05em" }}>{`${avgLabel} ${avg.toFixed(dp)}`}</text>
                        )}
                        <path d={areaPath} fill={`url(#${gradId})`} stroke="none" style={{ opacity: ready ? 1 : 0, transition: reduceMotion ? "none" : "opacity .9s ease .15s" }} />
                        <path
                            d={linePath}
                            fill="none"
                            stroke={lineColor}
                            strokeWidth="1.8"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            pathLength="1"
                            style={{ strokeDasharray: 1, strokeDashoffset: ready ? 0 : 1, transition: reduceMotion ? "none" : "stroke-dashoffset .9s cubic-bezier(.22,.8,.3,1)" }}
                        />
                        {hoverPt && <line x1={hoverPt[0]} y1="0" x2={hoverPt[0]} y2={height} stroke={D.muted} strokeOpacity="0.4" strokeWidth="1" strokeDasharray="2,2" />}
                        {lastPt && <circle cx={lastPt[0]} cy={lastPt[1]} r="3.6" fill={lineColor} stroke={surface} strokeWidth="1.6" />}
                        {hoverPt && <circle cx={hoverPt[0]} cy={hoverPt[1]} r="4.4" fill={lineColor} stroke={surface} strokeWidth="2" />}
                    </svg>
                )}

                {gutter > 0 && lastPt && (
                    <div style={{
                        position: "absolute", left: plotW + 6, top: pillTop, height: 18, padding: "0 6px", borderRadius: 6,
                        display: "inline-flex", alignItems: "center", background: lineColor, color: D.isDark ? "#0b1220" : "#ffffff",
                        fontFamily: HERO_MONO, fontSize: 11, fontWeight: 600, letterSpacing: "-0.01em", whiteSpace: "nowrap", pointerEvents: "none",
                    }}>{values[n - 1].toFixed(dp)}</div>
                )}

                {hoverPt && (
                    <div style={{
                        position: "absolute", left: tipLeft, top: tipBelow ? hoverPt[1] + 14 : hoverPt[1] - 10,
                        transform: tipBelow ? "translateX(-50%)" : "translate(-50%, -100%)",
                        background: D.panelBg, border: `1px solid ${D.panelBorder}`, borderRadius: 6, padding: "5px 9px",
                        boxShadow: D.shadowMd || "0 6px 16px rgba(0,0,0,0.16)", fontSize: 11, fontFamily: HERO_SANS, color: D.subtext,
                        whiteSpace: "nowrap", pointerEvents: "none", zIndex: 5,
                    }}>
                        {tipLabel(points[hoverIdx].date)}{"  "}
                        <span style={{ fontFamily: HERO_MONO, fontWeight: 600, color: D.text }}>{values[hoverIdx].toFixed(dp)}</span>
                    </div>
                )}
            </div>

            {plotW > 0 && (
                <div style={{ display: "flex", justifyContent: "space-between", width: plotW, marginTop: 6, fontSize: 10.5, color: D.muted, fontFamily: HERO_MONO, whiteSpace: "nowrap" }}>
                    <span>{xLabel(points[0].date)}</span>
                    <span>{xLabel(points[Math.floor((n - 1) / 2)].date)}</span>
                    <span>{xLabel(points[n - 1].date)}</span>
                </div>
            )}
        </div>
    );
});

// Shared 26px icon tile used in the header of every desktop hero card so the
// six cards (P/E, Breadth, FII/DII, USD/INR, Brent, DXY) read as one set.
function HeroIconTile({ D, type }) {
    return (
        <span style={{
            display: "inline-flex", alignItems: "center", justifyContent: "center", width: 24, height: 24, borderRadius: 6, flexShrink: 0,
            background: withAlpha(D.accent, D.isDark ? 0.18 : 0.10), color: D.accent,
        }}>
            <MacroIcon type={type} size={14} />
        </span>
    );
}

function MacroIcon({ type, size = 15 }) {
    const common = { width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "2", strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true };
    if (type === "fx") return <svg {...common}><path d="M4 8h14" /><path d="M14 4l4 4-4 4" /><path d="M20 16H6" /><path d="M10 12l-4 4 4 4" /></svg>;
    if (type === "oil") return <svg {...common}><path d="M12 3s6 6.2 6 10.5a6 6 0 0 1-12 0C6 9.2 12 3 12 3z" /><path d="M9.5 14.5a2.6 2.6 0 0 0 2.5 2.2" /></svg>;
    if (type === "gold") return <svg {...common}><path d="M4 18l2.2-7h11.6L20 18z" /><path d="M8.6 14.5h6.8" /><path d="M9.5 7.5h5" /></svg>;
    if (type === "silver") return <svg {...common}><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="4.5" /></svg>;
    if (type === "yield") return <svg {...common}><path d="M3 4v16h18" /><path d="M7 15.5c2-4.5 5-6.5 11-7.5" /></svg>;
    if (type === "pe") return <svg {...common}><path d="M5 19L19 5" /><circle cx="7.5" cy="7.5" r="2.5" /><circle cx="16.5" cy="16.5" r="2.5" /></svg>;
    if (type === "breadth") return <svg {...common}><path d="M4 19V5" /><path d="M9 19v-7" /><path d="M14 19V8" /><path d="M19 19v-4" /></svg>;
    if (type === "flow") return <svg {...common}><path d="M3 17l6-6 4 4 8-8" /><path d="M14 7h7v7" /></svg>;
    return <svg {...common}><circle cx="12" cy="12" r="9" /><path d="M14.6 9.3c-.4-1-1.4-1.6-2.6-1.6-1.5 0-2.5.8-2.5 1.9 0 2.7 5.2 1.4 5.2 4.1 0 1.2-1.1 2-2.6 2-1.3 0-2.3-.7-2.7-1.7" /><path d="M12 5.8v1.9M12 16.3v1.9" /></svg>;
}

const MacroPanel = React.memo(function MacroPanel({ D: Dbase, isCompact, bare = false, hideSub = false, card, series, gid, extras }) {
    // Optional per-card accent (metals) — applied to icon tile, chip and chart line.
    const tintHex = card.tint ? (Dbase.isDark ? card.tint.dark : card.tint.light) : null;
    const D = React.useMemo(() => (tintHex ? { ...Dbase, accent: tintHex } : Dbase), [Dbase, tintHex]);
    const posColor = D.pos || "#0e7a53";
    const negColor = D.neg || "#c23b3b";
    const signColor = v => (v == null || v === 0 ? D.muted : v > 0 ? posColor : negColor);
    const fmt = v => (v == null ? EMPTY_VALUE : v.toLocaleString("en-US", { minimumFractionDigits: card.dp, maximumFractionDigits: card.dp }));
    const fmtPct = v => (v == null ? EMPTY_VALUE : `${v >= 0 ? "+" : "\u2212"}${Math.abs(v).toFixed(2)}%`);
    const fmtDelta = v => (v == null ? EMPTY_VALUE
        : card.bps ? `${v >= 0 ? "+" : "\u2212"}${Math.abs(v * 100).toFixed(0)} bps`
        : `${v >= 0 ? "+" : "\u2212"}${Math.abs(v).toFixed(card.dp)}`);

    const has = Array.isArray(series) && series.length > 0;
    const n = has ? series.length : 0;
    const values = has ? series.map(p => p.close) : [];
    const lastRow = has ? series[n - 1] : null;
    const price = lastRow ? lastRow.close : null;
    const prevClose = lastRow ? (lastRow.prev != null ? lastRow.prev : n > 1 ? series[n - 2].close : null) : null;
    const rawDelta = lastRow ? (lastRow.change != null ? lastRow.change : prevClose != null ? price - prevClose : null) : null;
    const rawPct = lastRow ? (lastRow.pct != null ? lastRow.pct : prevClose ? (rawDelta / prevClose) * 100 : null) : null;
    // Round to display precision first so a tiny move renders as a neutral 0.00, never a red "−0.00".
    const delta = rawDelta == null ? null : Number(rawDelta.toFixed(card.bps ? 4 : card.dp)) || 0;
    const pct = rawPct == null ? null : delta === 0 ? 0 : Number(rawPct.toFixed(2)) || 0;
    const tone = signColor(delta);
    // Desktop cards keep value + change on one line: long prices show the % change only.
    const longFigure = !bare && `${card.prefix || ""}${fmt(price)}${fmtDelta(delta)}`.length > 13;

    const min = has ? Math.min(...values) : 0;
    const max = has ? Math.max(...values) : 0;
    const avg = has ? values.reduce((a, b) => a + b, 0) / n : 0;
    const flat = !(max - min > 0);
    const posPct = has ? (flat ? 50 : Math.min(100, Math.max(0, ((price - min) / (max - min)) * 100))) : 0;
    const position = posPct >= 85 ? `Near ${MACRO_YEARS}Y High` : posPct <= 15 ? `Near ${MACRO_YEARS}Y Low` : "Mid-Range";
    const asOf = lastRow ? (flowDateLabel(lastRow.date) || null) : null;
    const chartPoints = has ? series.map(p => ({ date: p.date, value: p.close })) : [];

    // Mobile carousel cards that carry an extras strip (Gold / Silver / US 10Y) are the tallest in the
    // track (every card stretches to the tallest), so they get a denser layout to keep the carousel short.
    const dense = bare && !!(extras && extras.tiles && extras.tiles.length > 0);

    const tiles = [
        { key: "lo", label: `${MACRO_YEARS}Y Low`, v: min },
        { key: "av", label: `${MACRO_YEARS}Y Avg`, v: avg },
        { key: "hi", label: `${MACRO_YEARS}Y High`, v: max },
    ];

    return (
        <div style={{
            position: "relative",
            minWidth: 0,
            width: "100%",
            maxWidth: "100%",
            height: "100%",
            boxSizing: "border-box",
            overflow: "hidden",
            display: "flex",
            flexDirection: "column",
            gap: dense ? 8 : bare ? 10 : 8,
            padding: dense ? "12px 14px 10px" : bare ? "14px 14px 12px" : isCompact ? "18px 18px 14px" : "16px 16px 14px",
            ...(bare ? { borderRadius: 0, background: "transparent", border: "none" } : heroSurface(D)),
        }}>
            {has && (
                <div aria-hidden="true" style={{ position: "absolute", top: 0, left: bare ? 16 : 16, right: bare ? 16 : 16, height: 2, borderRadius: "0 0 2px 2px", background: withAlpha(delta === 0 ? D.muted : tone, D.isDark ? 0.75 : 0.6) }} />
            )}

            {/* header: icon tile + title  |  range-position chip */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: bare ? "wrap" : "nowrap", minHeight: 24 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                    <HeroIconTile D={D} type={card.icon} />
                    <HeroCardTitle D={D} bare={bare} style={{ overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 }}>{card.label}</HeroCardTitle>
                </div>
                {has && <HeroStatusChip D={D} tone={D.accent}>{position}</HeroStatusChip>}
            </div>

            {/* value + day change */}
            <div>
                {has ? (
                    <>
                        <div style={{ display: "flex", alignItems: "baseline", gap: 10, flexWrap: bare ? "wrap" : "nowrap", minWidth: 0 }}>
                            <span style={{ fontFamily: HERO_MONO, fontWeight: 600, letterSpacing: "-0.03em", lineHeight: 1, color: D.text, fontSize: bare ? 26 : isCompact ? 28 : 26, fontVariantNumeric: "tabular-nums" }}>
                                {card.prefix && <span style={{ fontSize: "0.62em", fontWeight: 600, opacity: 0.55, marginRight: 3, letterSpacing: 0 }}>{card.prefix}</span>}
                                {fmt(price)}
                                {card.suffix && <span style={{ fontSize: "0.62em", fontWeight: 600, opacity: 0.55, marginLeft: 3, letterSpacing: 0 }}>{card.suffix}</span>}
                            </span>
                            <span style={{
                                display: "inline-flex", alignItems: "center", gap: 5, padding: "3px 7px", borderRadius: 6,
                                background: delta > 0 ? D.posSoft : delta < 0 ? D.negSoft : D.softFill,
                                color: tone, fontFamily: HERO_MONO, fontSize: 11.5, fontWeight: 600, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums",
                            }}>
                                {delta !== 0 && delta != null && <FlowArrow up={delta > 0} />}
                                {longFigure && !card.bps ? fmtPct(pct) : fmtDelta(delta)}
                                {!card.bps && !longFigure && <span style={{ opacity: 0.85 }}>({fmtPct(pct)})</span>}
                            </span>
                        </div>
                        {!hideSub && (
                            <div style={{ fontSize: 12, color: D.subtext, marginTop: 5, fontFamily: HERO_SANS, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                                {card.sub}{asOf ? ` \u00B7 ${asOf}` : ""}
                            </div>
                        )}
                    </>
                ) : (
                    <>
                        <div style={{ fontFamily: HERO_MONO, fontWeight: 600, fontSize: bare ? 26 : isCompact ? 28 : 26, lineHeight: 1, color: D.muted, opacity: 0.5 }}>{EMPTY_VALUE}</div>
                        <div style={{ fontSize: 13, color: D.subtext, marginTop: 6, fontFamily: HERO_SANS }}>{card.sub} &middot; waiting for data</div>
                    </>
                )}
            </div>

            {/* chart with value axis, average line, current-value tag and time axis */}
            <div style={{ marginTop: "auto" }}>
                {has && <HeroTrendChart D={D} points={chartPoints} dp={card.dp} height={dense ? 68 : isCompact ? 96 : 80} gid={gid || card.key} avgLabel={`${MACRO_YEARS}Y AVG`} />}
            </div>

            {/* extras footer: India INR prices (metals) / tenor strip (yields) — desktop + mobile */}
            {has && extras && extras.tiles && extras.tiles.length > 0 && (
                <div style={{ minWidth: 0 }}>
                    <div style={{ display: "grid", gridTemplateColumns: `repeat(${extras.tiles.length}, minmax(0, 1fr))`, gap: 6 }}>
                                {extras.tiles.map(t => (
                            <div key={t.label} style={{ minWidth: 0, background: D.softFill, borderRadius: 8, padding: bare ? "6px 9px" : "7px 9px" }}>
                                <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 4, marginBottom: bare ? 3 : 4 }}>
                                    <span style={{ fontSize: 10, color: D.muted, fontWeight: 600, letterSpacing: "0.07em", textTransform: "uppercase", fontFamily: HERO_SANS, whiteSpace: "nowrap" }}>{t.label}</span>
                                    {t.delta && <span style={{ fontSize: 10, color: signColor(t.delta.sign), fontFamily: HERO_MONO, fontWeight: 600, whiteSpace: "nowrap" }}>{t.delta.text}</span>}
                                </div>
                                <div style={{ color: D.text, fontFamily: HERO_MONO, fontSize: 12, fontWeight: 600, lineHeight: 1, letterSpacing: "-0.02em", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{t.text}</div>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            {/* 2Y low / avg / high tiles (desktop only; the mobile carousel omits them) */}
            {has && !bare && !(extras && extras.tiles && extras.tiles.length > 0) && (
                <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 6 }}>
                    {tiles.map(t => (
                        <HeroStatTile key={t.key} D={D} label={t.label} value={`${card.prefix || ""}${fmt(t.v)}${card.suffix || ""}`} />
                    ))}
                </div>
            )}
        </div>
    );
});

// ─── MOBILE HERO CAROUSEL (dark, swipeable) ─────────────────────────────────
// Mirrors the Journal/Dashboard `HeroMobileCarousel` look: navy gradient cards,
// snap scrolling, pill dots. Panels render with a dark theme + `bare` surfaces.
const HERO_DARK_THEME_INPUT = {
    bg: "#0a1424",
    card: "#0e1b31",
    surface: "#0e1b31",
    text: "#e2e8f0",
    muted: "#8795ab",
    subtext: "#a5b2c6",
    accent: "#7fa8db",
    pos: "#4ade80",
    neg: "#f87171",
};
const HERO_DARK_CARD_CSS = `
.sd-hero-track{display:flex;gap:12px;overflow-x:auto;scroll-snap-type:x mandatory;-webkit-overflow-scrolling:touch;scrollbar-width:none;overscroll-behavior-x:contain;padding:0 0 14px;margin:0 0 -10px}
.sd-hero-track::-webkit-scrollbar{display:none}
.sd-hero-card{flex:0 0 100%;box-sizing:border-box;scroll-snap-align:start;scroll-snap-stop:always;min-width:0;display:flex;flex-direction:column;position:relative;overflow:hidden;border-radius:18px;background:linear-gradient(150deg,#0e1b31 0%,#0a1424 100%);border:1px solid rgba(148,163,184,0.14);box-shadow:0 4px 12px rgba(3,8,20,0.28)}
.sd-hero-card>*{flex:1 1 auto;min-width:0}
.sd-hero-dots{display:flex;align-items:center;justify-content:center;gap:6px;margin-top:12px}
@media (max-width:480px){.sd-hero-card{border-radius:10px}.sd-hero-card>*{font-size:inherit}}
.sd-hero-dot{display:block;flex:none;width:6px;height:6px;border-radius:50%;cursor:pointer;transition:all .15s ease}
.sd-hero-dot.active{width:16px;border-radius:6px}
`;

const HeroDarkCarousel = React.memo(function HeroDarkCarousel({ D, DD, isCompact, breadthSnapshot, fiiDiiData, niftyPeData, macroSeries, macroExtras }) {
    const trackRef = useRef(null);
    const [active, setActive] = useState(0);
    const COUNT = 3 + MACRO_CARDS.length;

    const slideStep = () => {
        const el = trackRef.current;
        const first = el && el.children[0];
        if (!el || !first) return 0;
        return first.getBoundingClientRect().width + 12; // card width + gap
    };
    const handleScroll = () => {
        const el = trackRef.current;
        const step = slideStep();
        if (!el || !step) return;
        setActive(Math.max(0, Math.min(COUNT - 1, Math.round(el.scrollLeft / step))));
    };
    const goTo = i => {
        const el = trackRef.current;
        const step = slideStep();
        if (el && step) el.scrollTo({ left: i * step, behavior: "smooth" });
    };

    return (
        <div style={{ marginBottom: 14 }}>
            <style>{HERO_DARK_CARD_CSS}</style>
            <div className="sd-hero-track" ref={trackRef} onScroll={handleScroll}>
                <div className="sd-hero-card" style={{ padding: "12px 14px 12px" }}>
                    <NiftyPePanel D={DD} isCompact={isCompact} data={niftyPeData} />
                </div>
                <div className="sd-hero-card">
                    <BreadthPanel D={DD} isCompact={isCompact} snapshot={breadthSnapshot} bare />
                </div>
                <div className="sd-hero-card">
                    <FiiDiiPanel D={DD} isCompact={isCompact} data={fiiDiiData} bare />
                </div>
                {MACRO_CARDS.map(card => (
                    <div className="sd-hero-card" key={card.key}>
                        <MacroPanel D={DD} isCompact={isCompact} bare hideSub card={card} series={macroSeries?.[card.symbol]} extras={macroExtras?.[card.key]} gid={`${card.key}-m`} />
                    </div>
                ))}
            </div>
            <div className="sd-hero-dots" role="tablist" aria-label="Market snapshot cards">
                {["Nifty P/E", "Breadth", "FII / DII", ...MACRO_CARDS.map(c => c.label)].map((name, i) => (
                    <span
                        key={name}
                        role="tab"
                        aria-label={name}
                        aria-selected={i === active}
                        className={`sd-hero-dot${i === active ? " active" : ""}`}
                        style={{ background: i === active ? D.accent : (D.isDark ? "rgba(148,163,184,0.35)" : "rgba(100,116,139,0.35)") }}
                        onClick={() => goTo(i)}
                    />
                ))}
            </div>
        </div>
    );
});

// ─── DESKTOP HERO CAROUSEL (light, swipeable, premium) ──────────────────────
// Replaces the old "View more" expander: all nine Market Snapshot cards live in
// one horizontally scrolling, snap-aligned track. Three cards are fully visible
// with a sliver of the next one peeking in (the swipe affordance). Navigation:
// trackpad / touch swipe, mouse drag, edge arrows, keyboard, or the progress rail.
const HERO_DESK_CSS = `
.sd-dc{position:relative}
.sd-dc-track{display:flex;gap:var(--sd-dc-gap,16px);overflow-x:auto;overflow-y:hidden;scroll-snap-type:x mandatory;scroll-padding-inline:4px;-webkit-overflow-scrolling:touch;scrollbar-width:none;overscroll-behavior-x:contain;padding:6px 4px 22px;margin:-6px -4px -10px;cursor:grab;outline:none}
.sd-dc-track::-webkit-scrollbar{display:none}
.sd-dc-track.dragging{scroll-snap-type:none;cursor:grabbing;user-select:none}
.sd-dc-track.dragging *{pointer-events:none}
.sd-dc-item{flex:0 0 var(--sd-dc-w,320px);min-width:0;scroll-snap-align:start;display:flex;flex-direction:column}
.sd-dc-item>*{flex:1 1 auto;min-width:0}
.sd-dc-ph{min-height:420px;border-radius:10px;background:rgba(148,163,184,0.10);border:1px solid rgba(148,163,184,0.18);animation:sdPulse 1.5s ease-in-out infinite}
.sd-dc-fade{position:absolute;top:0;bottom:12px;width:64px;pointer-events:none;z-index:2;transition:opacity .25s ease}
.sd-dc-arrow{position:absolute;top:calc(50% - 22px);z-index:3;width:38px;height:38px;border-radius:50%;display:flex;align-items:center;justify-content:center;cursor:pointer;padding:0;transition:opacity .2s ease,transform .2s cubic-bezier(.2,.8,.2,1),box-shadow .2s ease}
.sd-dc-arrow:hover{transform:scale(1.07)}
.sd-dc-arrow:active{transform:scale(.96)}
.sd-dc-arrow:focus-visible,.sd-dc-track:focus-visible{outline:2px solid currentColor;outline-offset:2px}
@media (hover:none){.sd-dc-arrow{display:none}}
.sd-dc-rail{position:relative;height:4px;width:132px;border-radius:999px;cursor:pointer}
.sd-dc-rail::before{content:"";position:absolute;inset:-9px 0}
.sd-dc-thumb{position:absolute;top:0;bottom:0;border-radius:999px;transition:left .12s linear,width .2s ease}
@media (prefers-reduced-motion:reduce){.sd-dc-arrow,.sd-dc-thumb,.sd-dc-fade{transition:none}}
`;

const HeroDesktopCarousel = React.memo(function HeroDesktopCarousel({ D, items, cardMin = 340, maxPerView = 3, gap = 16, peek = 0.2, lazy = false, fadeBg, ariaLabel = "Market snapshot cards" }) {
    const trackRef = useRef(null);
    const rafRef = useRef(0);
    const drag = useRef({ down: false, moved: false, startX: 0, startLeft: 0, swallow: false });
    const reachRef = useRef(0);
    const count = items.length;
    const [st, setSt] = useState({ canPrev: false, canNext: count > maxPerView, first: 1, last: Math.min(maxPerView, count), thumbW: 100, thumbL: 0, k: maxPerView, reach: Math.min(maxPerView, Math.max(count - 1, 0)) });

    const metrics = () => {
        const el = trackRef.current;
        const first = el && el.children[0];
        if (!el || !first) return null;
        const g = parseFloat(getComputedStyle(el).columnGap) || gap;
        return { el, step: first.getBoundingClientRect().width + g };
    };

    const measure = useCallback(() => {
        const m = metrics();
        if (!m) return;
        const { el, step } = m;
        // how many cards fit fully at this width (the next one then peeks in)
        const inner = el.clientWidth - 8;
        const k = Math.max(1, Math.min(maxPerView, Math.floor((inner + gap) / (cardMin + gap))));
        const max = Math.max(el.scrollWidth - el.clientWidth, 0);
        const left = el.scrollLeft;
        const visible = Math.max(1, Math.floor((el.clientWidth + 4) / step));
        const first = Math.max(0, Math.min(count - 1, Math.round(left / step)));
        const last = Math.min(count - 1, first + visible - 1);
        const thumbW = max > 0 ? Math.max(18, Math.min(100, (el.clientWidth / el.scrollWidth) * 100)) : 100;
        const thumbL = max > 0 ? (left / max) * (100 - thumbW) : 0;
        reachRef.current = Math.max(reachRef.current, Math.min(count - 1, last + 1));
        const next = {
            reach: Math.max(reachRef.current, Math.min(maxPerView, count - 1)),
            canPrev: left > 4,
            canNext: left < max - 4,
            first: first + 1,
            last: last + 1,
            thumbW: Math.round(thumbW * 10) / 10,
            thumbL: Math.round(thumbL * 10) / 10,
            k,
        };
        setSt(prev => (Object.keys(next).every(k => prev[k] === next[k]) ? prev : next));
    }, [count, cardMin, maxPerView, gap]);

    const schedule = useCallback(() => {
        if (rafRef.current) return;
        rafRef.current = requestAnimationFrame(() => { rafRef.current = 0; measure(); });
    }, [measure]);

    useLayoutEffect(() => { measure(); }, [measure]);
    useEffect(() => {
        const el = trackRef.current;
        if (!el || typeof ResizeObserver === "undefined") return undefined;
        const ro = new ResizeObserver(schedule);
        ro.observe(el);
        return () => { ro.disconnect(); if (rafRef.current) cancelAnimationFrame(rafRef.current); };
    }, [measure, schedule]);

    const scrollToIndex = i => {
        const m = metrics();
        if (!m) return;
        const idx = Math.max(0, Math.min(count - 1, i));
        m.el.scrollTo({ left: idx * m.step, behavior: "smooth" });
    };
    const page = dir => {
        const m = metrics();
        if (!m) return;
        const visible = Math.max(1, Math.floor((m.el.clientWidth + 4) / m.step));
        scrollToIndex(Math.round(m.el.scrollLeft / m.step) + dir * visible);
    };

    // Mouse drag-to-scroll (touch and trackpads already scroll natively)
    const onPointerDown = e => {
        if (e.pointerType !== "mouse" || e.button !== 0) return;
        const el = trackRef.current;
        if (!el) return;
        drag.current = { down: true, moved: false, startX: e.clientX, startLeft: el.scrollLeft, swallow: false };
    };
    const onPointerMove = e => {
        const d = drag.current;
        const el = trackRef.current;
        if (!d.down || !el) return;
        const dx = e.clientX - d.startX;
        if (!d.moved && Math.abs(dx) > 6) {
            d.moved = true;
            el.classList.add("dragging");
            try { el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
        }
        if (d.moved) el.scrollLeft = d.startLeft - dx;
    };
    const endDrag = e => {
        const d = drag.current;
        const el = trackRef.current;
        if (!d.down) return;
        d.down = false;
        if (d.moved && el) {
            d.swallow = true;
            el.classList.remove("dragging");
            try { el.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
            const m = metrics();
            if (m) {
                const target = Math.round(el.scrollLeft / m.step);
                scrollToIndex(target);
            }
        }
    };
    const onKeyDown = e => {
        if (e.key === "ArrowRight") { e.preventDefault(); page(1); }
        else if (e.key === "ArrowLeft") { e.preventDefault(); page(-1); }
    };
    const onRailClick = e => {
        const el = trackRef.current;
        if (!el) return;
        const r = e.currentTarget.getBoundingClientRect();
        const ratio = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
        el.scrollTo({ left: ratio * (el.scrollWidth - el.clientWidth), behavior: "smooth" });
    };

    const bg = fadeBg || (D.isDark ? D.panelBg : "#f6f8fa");
    const accent = D.accent || "#1e3a5f";
    const arrow = (dir, enabled) => (
        <button
            type="button"
            className="sd-dc-arrow"
            aria-label={dir < 0 ? "Previous cards" : "Next cards"}
            tabIndex={enabled ? 0 : -1}
            onClick={() => page(dir)}
            style={{
                [dir < 0 ? "left" : "right"]: -19,
                color: accent,
                background: D.panelBg,
                border: `1px solid ${D.panelBorder}`,
                boxShadow: D.isDark ? "0 6px 18px rgba(0,0,0,0.4)" : "0 1px 2px rgba(15,23,42,0.06), 0 8px 20px -6px rgba(15,23,42,0.22)",
                opacity: enabled ? 1 : 0,
                pointerEvents: enabled ? "auto" : "none",
            }}
        >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d={dir < 0 ? "M15 6l-6 6 6 6" : "M9 6l6 6-6 6"} />
            </svg>
        </button>
    );
    const pad = n => String(n).padStart(2, "0");

    return (
        <div className="sd-dc">
            <style>{HERO_DESK_CSS}</style>
            <div
                ref={trackRef}
                className="sd-dc-track"
                role="region"
                aria-roledescription="carousel"
                aria-label={ariaLabel}
                tabIndex={0}
                style={{ "--sd-dc-gap": `${gap}px`, "--sd-dc-w": `calc((100% - ${(count > st.k ? st.k : Math.max(count, 1) - 1) * gap}px) / ${count > st.k ? st.k + peek : Math.max(Math.min(count, st.k), 1)})` }}
                onScroll={schedule}
                onKeyDown={onKeyDown}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
                onClickCapture={e => { if (drag.current.swallow) { e.preventDefault(); e.stopPropagation(); drag.current.swallow = false; } }}
            >
                {items.map((it, i) => (
                    <div key={it.key} className="sd-dc-item" role="group" aria-roledescription="slide" aria-label={`${i + 1} of ${count}: ${it.label}`}>
                        {!lazy || i <= st.reach ? it.node : <div className="sd-dc-ph" aria-hidden="true" />}
                    </div>
                ))}
            </div>

            <div aria-hidden="true" className="sd-dc-fade" style={{ left: -4, opacity: st.canPrev ? 1 : 0, background: `linear-gradient(90deg, ${bg} 0%, ${withAlpha(bg, 0)} 100%)` }} />
            <div aria-hidden="true" className="sd-dc-fade" style={{ right: -4, opacity: st.canNext ? 1 : 0, background: `linear-gradient(270deg, ${bg} 0%, ${withAlpha(bg, 0)} 100%)` }} />
            {arrow(-1, st.canPrev)}
            {arrow(1, st.canNext)}

            {(st.canPrev || st.canNext) && (
            <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 14, marginTop: 14 }}>
                <span style={{ fontFamily: HERO_MONO, fontSize: 11, fontWeight: 600, letterSpacing: "0.04em", color: D.muted, fontVariantNumeric: "tabular-nums", minWidth: 64, textAlign: "right" }}>
                    {pad(st.first)}{st.last > st.first ? `–${pad(st.last)}` : ""}
                </span>
                <div
                    className="sd-dc-rail"
                    role="presentation"
                    onClick={onRailClick}
                    style={{ background: D.isDark ? withAlpha("#e2e8f0", 0.12) : withAlpha("#0f172a", 0.09) }}
                >
                    <div className="sd-dc-thumb" style={{ left: `${st.thumbL}%`, width: `${st.thumbW}%`, background: accent }} />
                </div>
                <span style={{ fontFamily: HERO_MONO, fontSize: 11, fontWeight: 600, letterSpacing: "0.04em", color: D.muted, fontVariantNumeric: "tabular-nums", minWidth: 64 }}>
                    / {pad(count)}
                </span>
            </div>
            )}
        </div>
    );
});

// Where the Big Investors tile and promo card go: onNavigate(tab, subPage).
// Must match the tab / sub-page keys App.jsx uses for the Big Investors page.
const BIG_INVESTORS_ROUTE = ["financial", "investors"];

// ─── QUICK-ACCESS LENS TILES (bottom of the Market Snapshot hero) ───────────
// Same language as the hero cards: elevated surface, hairline tint bar, 34px
// icon tile, mono read-outs. Each tile carries its own tint (matching the
// Explore promo cards), a live stat chip where data exists, and a footer CTA
// whose arrow fills with the tint on hover. Hover/focus live in CSS so the
// tiles don't re-render on mouse movement.
const LENS_CSS = `
.sd-lens{position:relative;overflow:hidden;min-width:0;display:flex;flex-direction:column;align-items:stretch;text-align:left;cursor:pointer;font-family:inherit;margin:0;padding:13px 13px 0;border-radius:10px;height:100%;border:1px solid var(--lens-border);background:var(--lens-bg);color:var(--lens-text);box-shadow:var(--lens-shadow);transition:transform .22s cubic-bezier(.2,.8,.2,1),box-shadow .22s ease,border-color .22s ease}
.sd-lens::before{content:"";position:absolute;top:0;left:14px;right:14px;height:2px;border-radius:0 0 2px 2px;background:linear-gradient(90deg,var(--lens-tint),var(--lens-tint-0));opacity:.55;transition:opacity .22s ease}
.sd-lens::after{content:"";position:absolute;top:-70px;right:-70px;width:180px;height:180px;border-radius:50%;background:radial-gradient(circle,var(--lens-glow) 0%,var(--lens-tint-0) 70%);opacity:0;transition:opacity .3s ease;pointer-events:none}
.sd-lens>*{position:relative;z-index:1}
.sd-lens:hover{transform:translateY(-2px);border-color:var(--lens-border-hi);box-shadow:var(--lens-shadow-hi)}
.sd-lens:hover::before,.sd-lens:focus-visible::before{opacity:1}
.sd-lens:hover::after{opacity:1}
.sd-lens:focus-visible{outline:none;border-color:var(--lens-border-hi);box-shadow:0 0 0 3px var(--lens-ring) !important}
.sd-lens:active{transform:translateY(0) scale(.985)}
.sd-lens-go{background:var(--lens-go-bg);color:var(--lens-tint);transition:transform .2s ease,background .2s ease,color .2s ease}
.sd-lens:hover .sd-lens-go,.sd-lens:focus-visible .sd-lens-go{transform:translateX(2px);background:var(--lens-tint);color:var(--lens-on)}
@media (hover:none){.sd-lens:hover{transform:none;box-shadow:var(--lens-shadow);border-color:var(--lens-border)}.sd-lens:hover::after{opacity:0}.sd-lens:hover .sd-lens-go{transform:none;background:var(--lens-go-bg);color:var(--lens-tint)}}
@media (prefers-reduced-motion:reduce){.sd-lens,.sd-lens-go,.sd-lens::before,.sd-lens::after{transition:none}.sd-lens:hover,.sd-lens:active{transform:none}}
`;

function LensLockIcon({ size = 11 }) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="4.5" y="10.5" width="15" height="10" rx="2.5" />
            <path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" />
        </svg>
    );
}

const DashboardLensTile = React.memo(function DashboardLensTile({ D, lens, locked, isCompact }) {
    const tint = lens.tint;
    const posColor = D.pos || "#0e7a53";
    const negColor = D.neg || "#c23b3b";
    const vars = {
        "--lens-tint": tint,
        "--lens-tint-0": withAlpha(tint, 0),
        "--lens-glow": withAlpha(tint, D.isDark ? 0.22 : 0.12),
        "--lens-ring": withAlpha(tint, 0.28),
        "--lens-border": D.panelBorder,
        "--lens-border-hi": withAlpha(tint, D.isDark ? 0.5 : 0.36),
        "--lens-bg": D.panelBg,
        "--lens-text": D.text,
        "--lens-on": luminance(tint) > 0.4 ? "#0b1220" : "#ffffff",
        "--lens-go-bg": withAlpha(tint, D.isDark ? 0.18 : 0.1),
        "--lens-shadow": heroSurface(D).boxShadow,
        "--lens-shadow-hi": D.isDark
            ? "0 14px 30px rgba(0,0,0,0.42)"
            : `0 1px 2px rgba(15,23,42,0.05), 0 18px 32px -16px ${withAlpha(tint, 0.45)}`,
    };
    const cta = locked ? "Login to unlock" : lens.action;
    const stat = lens.stat;
    const chipBase = {
        flexShrink: 0, display: "inline-flex", alignItems: "center", gap: isCompact ? 3 : 5, height: isCompact ? 20 : 22, padding: isCompact ? "0 6px" : "0 8px", borderRadius: 999,
        fontSize: isCompact ? 10.5 : 11, fontWeight: 600, lineHeight: 1, whiteSpace: "nowrap",
    };

    return (
        <button
            type="button"
            className="sd-lens"
            onClick={lens.onClick}
            aria-label={`${lens.title}, ${lens.meta}. ${cta}`}
            style={{ ...vars, minHeight: isCompact ? 124 : 136, ...(isCompact ? { padding: "11px 11px 0" } : null) }}
        >
            {/* icon tile | live stat / lock */}
            <span style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 8, minWidth: 0 }}>
                <span style={{
                    width: isCompact ? 30 : 32, height: isCompact ? 30 : 32, minWidth: isCompact ? 30 : 32, borderRadius: 9, display: "inline-flex", alignItems: "center", justifyContent: "center",
                    color: tint, background: withAlpha(tint, D.isDark ? 0.18 : 0.1), border: `1px solid ${withAlpha(tint, D.isDark ? 0.32 : 0.18)}`,
                }}>
                    <DashboardLensIcon type={lens.type} size={17} />
                </span>
                {locked ? (
                    <span style={{ ...chipBase, color: D.muted, background: D.softFill, border: `1px solid ${D.panelBorder}`, fontFamily: HERO_SANS, letterSpacing: "0.06em", textTransform: "uppercase" }}>
                        <LensLockIcon size={10} />
                        Pro
                    </span>
                ) : stat ? (
                    <span title={lens.key === "flow" ? "FII + DII net, latest session" : "Stocks above their 50-day average"} style={{
                        ...chipBase, color: stat.tone, fontFamily: HERO_MONO, fontVariantNumeric: "tabular-nums", letterSpacing: "-0.01em",
                        background: stat.tone === posColor ? D.posSoft : stat.tone === negColor ? D.negSoft : D.softFill,
                        border: `1px solid ${withAlpha(stat.tone, 0.2)}`,
                    }}>
                        <FlowArrow up={stat.up} />
                        {isCompact && stat.short ? stat.short : stat.text}
                    </span>
                ) : null}
            </span>

            {/* title + meta */}
            <span style={{ display: "block", minWidth: 0, marginTop: 11, marginBottom: 12 }}>
                <span style={{ display: "block", fontSize: isCompact ? 14 : 14.5, fontWeight: 600, letterSpacing: "-0.01em", color: D.text, fontFamily: HERO_SANS, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{lens.title}</span>
                <span style={{ display: "block", marginTop: 3, fontSize: isCompact ? 11.5 : 12.5, color: D.subtext, fontFamily: HERO_SANS, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{lens.meta}</span>
            </span>

            {/* footer CTA */}
            <span style={{
                marginTop: "auto", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8,
                padding: "9px 0 11px", borderTop: `1px solid ${D.isDark ? "rgba(226,232,240,0.08)" : "rgba(15,23,42,0.06)"}`,
            }}>
                <span style={{ minWidth: 0, fontSize: isCompact ? 11.5 : 12, fontWeight: 600, letterSpacing: "0.01em", color: locked ? D.subtext : tint, fontFamily: HERO_SANS, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{cta}</span>
                <span className="sd-lens-go" aria-hidden="true" style={{
                    flexShrink: 0, width: 24, height: 24, borderRadius: "50%", display: "inline-flex", alignItems: "center", justifyContent: "center",
                }}>
                    {locked ? <LensLockIcon size={11} /> : <ExploreArrow size={12} />}
                </span>
            </span>
        </button>
    );
});

const PremiumDashboardHero = React.memo(function PremiumDashboardHero({ D, isCompact, breadthSnapshot, gainers, losers, allHighRsStocks, fiiDiiData, niftyPeData, macroSeries, macroExtras, onNavigate, userToken, onLogin }) {
    const highPct = Number(breadthSnapshot?.near_52w_high);
    const lowPct = Number(breadthSnapshot?.near_52w_low);
    const sma50Pct = Number(breadthSnapshot?.above_sma50);
    const sma200Pct = Number(breadthSnapshot?.above_sma200);
    const DD = useMemo(() => buildDashboardTheme(HERO_DARK_THEME_INPUT), []);
    const lensTint = {
        breadth: D.isDark ? "#22d3ee" : "#0e7490",
        techlens: D.isDark ? "#818cf8" : "#4338ca",
        rrg: D.isDark ? "#38bdf8" : "#0369a1",
        industry: D.isDark ? "#4ade80" : "#15803d",
        finscreen: D.isDark ? "#e0b354" : "#96721f",
        flow: D.isDark ? "#e0b64a" : "#a8741a",
        investors: D.isDark ? "#f472b6" : "#be185d",
        learn: D.accent || "#1e3a5f",
        watchlist: D.isDark ? "#a78bfa" : "#6d28d9",
        journal: D.pos || "#0e7a53",
    };

    // Live read-outs on the two data-backed tiles (no extra fetches: both feeds are already loaded for the hero).
    const breadthStat = Number.isFinite(sma50Pct)
        ? { text: `${sma50Pct.toFixed(0)}% > 50D`, short: `${sma50Pct.toFixed(0)}%`, tone: sma50Pct >= 50 ? (D.pos || "#0e7a53") : (D.neg || "#c23b3b"), up: sma50Pct >= 50 }
        : null;
    const flowLatest = Array.isArray(fiiDiiData) && fiiDiiData.length ? fiiDiiData[0] : null;
    const flowNet = flowLatest ? (() => {
        const f = flowNum(flowLatest.fii_net);
        const d = flowNum(flowLatest.dii_net);
        return f == null && d == null ? null : (f || 0) + (d || 0);
    })() : null;
    const flowStat = flowNet != null
        ? { text: `${flowFmt(flowNet)} Cr`, short: flowFmt(flowNet), tone: flowNet >= 0 ? (D.pos || "#0e7a53") : (D.neg || "#c23b3b"), up: flowNet >= 0 }
        : null;

    const lenses = [
        { key: "breadth", type: "breadth", tint: lensTint.breadth, title: "Breadth", meta: "Market participation", action: "Market Breadth", stat: breadthStat, onClick: () => onNavigate?.("technical", "breadth") },
        { key: "techlens", type: "leaders", tint: lensTint.techlens, title: "TechScreens", meta: "Identify leaders", action: "Tech Screens", locked: true, onClick: () => (userToken ? onNavigate?.("technical", "screens") : onLogin?.()) },
        { key: "rrg", type: "rrg", tint: lensTint.rrg, title: "Sector RRG", meta: "Sector rotation", action: "Open RRG", onClick: () => onNavigate?.("technical", "rotation") },
        { key: "industry", type: "industry", tint: lensTint.industry, title: "Industry Scan", meta: "Leading industries", action: "Industry ranks", onClick: () => onNavigate?.("technical", "industries") },
        { key: "finscreen", type: "finscreen", tint: lensTint.finscreen, title: "FinScreen", meta: "Fundamental screens", action: "Open screener", onClick: () => onNavigate?.("financial", "screener") },
        { key: "flow", type: "flow", tint: lensTint.flow, title: "Institutions", meta: "FII / DII flows", action: "Flow Desk", stat: flowStat, onClick: () => onNavigate?.("financial", "fiidii") },
        { key: "investors", type: "investors", tint: lensTint.investors, title: "Big Investors", meta: "Stake changes", action: "Portfolios", onClick: () => onNavigate?.(...BIG_INVESTORS_ROUTE) },
        { key: "learn", type: "learn", tint: lensTint.learn, title: "Learn", meta: "Guided lessons", action: "Start learning", onClick: () => onNavigate?.("learn") },
        { key: "watchlist", type: "watchlist", tint: lensTint.watchlist, title: "Watchlist", meta: "Saved setups", action: "Open lists", onClick: () => onNavigate?.("watchlist") },
        { key: "journal", type: "journal", tint: lensTint.journal, title: "Journal", meta: "P&L and execution", action: "Review trades", onClick: () => onNavigate?.("tradevault", "dashboard") },
    ];

    const lensItems = lenses.map(lens => ({
        key: lens.key,
        label: lens.title,
        node: <DashboardLensTile D={D} lens={lens} locked={!!lens.locked && !userToken} isCompact={isCompact} />,
    }));

    const lensGrid = (
        <div style={{ marginTop: isCompact ? 0 : 28 }}>
            <style>{LENS_CSS}</style>
            <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: isCompact ? 12 : 14 }}>
                <span style={{ fontSize: 11, fontWeight: 600, letterSpacing: "0.11em", textTransform: "uppercase", color: D.muted, fontFamily: HERO_SANS, whiteSpace: "nowrap" }}>Quick access</span>
                <span aria-hidden="true" style={{ flex: 1, height: 1, background: D.panelBorder }} />
            </div>
            {/* Swipeable row: as many tiles as fit (up to all of them), the next one peeking in */}
            <HeroDesktopCarousel
                D={D}
                items={lensItems}
                cardMin={isCompact ? 132 : 168}
                maxPerView={isCompact ? 3 : lenses.length}
                gap={isCompact ? 10 : 12}
                peek={isCompact ? 0.25 : 0.4}
                fadeBg={isCompact ? D.panelBg : (D.isDark ? D.panelBg : "#f6f8fa")}
                ariaLabel="Quick access"
            />
        </div>
    );

    if (isCompact) {
        return (
            <>
                <HeroDarkCarousel D={D} DD={DD} isCompact={isCompact} breadthSnapshot={breadthSnapshot} fiiDiiData={fiiDiiData} niftyPeData={niftyPeData} macroSeries={macroSeries} macroExtras={macroExtras} />
                <section style={{
                    marginBottom: 14,
                    borderRadius: 10,
                    border: `1px solid ${D.panelBorder}`,
                    background: D.panelBg,
                    boxShadow: D.shadowLg,
                    padding: "14px 12px",
                }}>
                    {lensGrid}
                </section>
            </>
        );
    }

    return (
        <section style={{
            marginBottom: isCompact ? 14 : 18,
            borderRadius: 10,
            border: `1px solid ${D.panelBorder}`,
            background: D.isDark ? D.panelBg : "#f6f8fa",
            boxShadow: D.shadowLg,
            position: "relative",
        }}>
            <div style={{ padding: isCompact ? "18px 16px" : "24px 26px" }}>
                {!isCompact && (
                    <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 12, flexWrap: "wrap", marginBottom: 14 }}>
                        <div>
                            <div style={{ fontSize: 15, fontWeight: 600, letterSpacing: "-0.01em", color: D.text, fontFamily: "'IBM Plex Sans', -apple-system, sans-serif" }}>Market Snapshot</div>
                            <div style={{ fontSize: 13, color: D.subtext, marginTop: 3, fontFamily: "'IBM Plex Sans', -apple-system, sans-serif" }}>Valuation, breadth, institutional flows, macro cues, metals and yields</div>
                        </div>
                        {(() => {
                            const raw = breadthSnapshot?.date ? String(breadthSnapshot.date).slice(0, 10) : "";
                            if (!raw) return null;
                            let label = flowDateLabel(raw);
                            try {
                                const d = new Date(`${raw}T00:00:00`);
                                if (!Number.isNaN(d.getTime())) label = `${d.toLocaleDateString("en-IN", { weekday: "short" })}, ${macroDateLabel(raw)}`;
                            } catch { /* keep short label */ }
                            if (!label) return null;
                            return (
                                <span style={{
                                    display: "inline-flex", alignItems: "center", gap: 8, padding: "6px 12px", borderRadius: 999,
                                    border: `1px solid ${D.panelBorder}`, background: D.panelBg, boxShadow: D.shadowMd,
                                    fontSize: 12, fontWeight: 600, color: D.text, fontFamily: "'IBM Plex Sans', -apple-system, sans-serif", whiteSpace: "nowrap",
                                }}>
                                    <span aria-hidden="true" style={{ width: 6, height: 6, borderRadius: "50%", background: D.accent }} />
                                    <span style={{ fontSize: 11, fontWeight: 600, letterSpacing: "0.06em", textTransform: "uppercase", color: D.muted }}>As of</span>
                                    {label}
                                </span>
                            );
                        })()}
                    </div>
                )}
                <HeroDesktopCarousel
                    D={D}
                    cardMin={300}
                    maxPerView={4}
                    gap={14}
                    peek={0.16}
                    items={[
                        { key: "pe", label: "Nifty 50 P/E", node: <NiftyPePanel D={D} isCompact={false} data={niftyPeData} card /> },
                        { key: "breadth", label: "Market Breadth", node: <BreadthPanel D={D} isCompact={false} snapshot={breadthSnapshot} /> },
                        { key: "fiidii", label: "Institutional Flows", node: <FiiDiiPanel D={D} isCompact={false} data={fiiDiiData} /> },
                        ...MACRO_CARDS.map(card => ({
                            key: card.key,
                            label: card.label,
                            node: <MacroPanel D={D} isCompact={false} card={card} series={macroSeries?.[card.symbol]} extras={macroExtras?.[card.key]} gid={`${card.key}-d`} />,
                        })),
                    ]}
                />

                {lensGrid}
            </div>
        </section>
    );
});

function exportCSV(data, filename) {
    if (!data.length) return;
    const headers = Object.keys(data[0]);
    const rows = data.map(r => headers.map(h => JSON.stringify(r[h] ?? "")).join(","));
    const blob = new Blob([[headers.join(","), ...rows].join("\n")], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    URL.revokeObjectURL(a.href);
}

// â”€â”€â”€ MARKET OVERVIEW (Index Cards with Sparklines) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
// Exact columns from index_prices table schema, in preferred display order.
// The component will auto-skip any column whose latest value is null/missing.
const INDEX_META = [
    { key: "nifty_50", label: "Nifty 50" },
    { key: "nifty_500", label: "Nifty 500" },
    { key: "nifty_bank", label: "Nifty Bank" },
    { key: "nifty_auto", label: "Nifty Auto" },
    { key: "nifty_it", label: "Nifty IT" },
    { key: "nifty_fmcg", label: "Nifty FMCG" },
    { key: "nifty_energy", label: "Nifty Energy" },
    { key: "nifty_financial_services", label: "Nifty Financial Services" },
    { key: "nifty_pharma", label: "Nifty Pharma" },
    { key: "nifty_healthcare", label: "Nifty Healthcare" },
    { key: "nifty_midcap_100", label: "Nifty Midcap 100" },
    { key: "nifty_midcap_150", label: "Nifty Midcap 150" },
    { key: "nifty_smallcap_100", label: "Nifty Smallcap 100" },
    { key: "nifty_smallcap_250", label: "Nifty Smallcap 250" },
    { key: "nifty_midsmallcap_400", label: "Nifty MidSmallcap 400" },
    { key: "nifty_private_bank", label: "Nifty Private Bank" },
    { key: "nifty_psu_bank", label: "Nifty PSU Bank" },
    { key: "nifty_realty", label: "Nifty Realty" },
    { key: "nifty_metal", label: "Nifty Metal" },
    { key: "nifty_media", label: "Nifty Media" },
    { key: "nifty_mnc", label: "Nifty MNC" },
    { key: "nifty_infrastructure", label: "Nifty Infrastructure" },
    { key: "nifty_commodities", label: "Nifty Commodities" },
    { key: "nifty_pse", label: "Nifty PSE" },
    { key: "nifty_cpse", label: "Nifty CPSE" },
    { key: "nifty_services_sector", label: "Nifty Services Sector" },
    { key: "nifty_india_consumption", label: "Nifty India Consumption" },
    { key: "nifty_oil_gas", label: "Nifty Oil & Gas" },
    { key: "nifty_capital_markets", label: "Nifty Capital Markets" },
    { key: "nifty_housing", label: "Nifty Housing" },
    { key: "nifty_consumer_durables", label: "Nifty Consumer Durables" },
    { key: "nifty_mobility", label: "Nifty Mobility" },
    { key: "nifty_india_defence", label: "Nifty India Defence" },
    { key: "nifty_transportation_logistics", label: "Nifty Transportation & Logistics" },
    { key: "nifty_india_railways_psu", label: "Nifty India Railways PSU" },
    { key: "nifty_india_tourism", label: "Nifty India Tourism" },
    { key: "nifty_chemicals", label: "Nifty Chemicals" },
    { key: "nifty_cement", label: "Nifty Cement" },
    { key: "nifty_financial_services_ex_bank", label: "Nifty Fin Services Ex-Bank" },
];

const CORE_INDEX_KEYS = [
    "nifty_50",
    "nifty_500",
    "nifty_midcap_100",
    "nifty_midsmallcap_400",
    "nifty_smallcap_100",
    "nifty_smallcap_250",
];

const IX_CSS = `
.sd-ix-card{transition:transform .22s cubic-bezier(.2,.8,.2,1),box-shadow .22s ease,border-color .22s ease}
.sd-ix-card:hover{transform:translateY(-2px)}
@media (prefers-reduced-motion:reduce){.sd-ix-card{transition:none}.sd-ix-card:hover{transform:none}}
`;

// Premium sparkline: smooth stroke, soft area, dashed session-open reference,
// and a glowing "now" dot. Path is stretched (non-scaling stroke) while the dot
// is an HTML element so it stays perfectly round at any card width.
function MiniSparkline({ values, tone, width = 216, height = 56, gid = "ix", D }) {
    if (!values || values.length < 2) return <div style={{ width: "100%", height }} />;
    const min = Math.min(...values);
    const max = Math.max(...values);
    const flat = !(max - min > 0);
    const padX = 3, padT = 5, padB = 4;
    const W = width, H = height;
    const xOf = i => padX + (i / (values.length - 1)) * (W - padX * 2);
    const yOf = v => (flat ? H / 2 : padT + (1 - (v - min) / (max - min)) * (H - padT - padB));
    const pts = values.map((v, i) => [xOf(i), yOf(v)]);
    const line = macroSmoothPath(pts);
    const area = `${line} L${pts[pts.length - 1][0].toFixed(1)},${H} L${pts[0][0].toFixed(1)},${H} Z`;
    const last = pts[pts.length - 1];
    const baseY = yOf(values[0]);
    const surface = D.panelBg;
    const id = `ixg-${gid}`;
    return (
        <div style={{ position: "relative", width: "100%", height: H }}>
            <svg width="100%" height={H} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" style={{ display: "block", overflow: "visible" }} aria-hidden="true">
                <defs>
                    <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={tone} stopOpacity={D.isDark ? 0.30 : 0.22} />
                        <stop offset="100%" stopColor={tone} stopOpacity="0" />
                    </linearGradient>
                </defs>
                {!flat && <line x1={padX} x2={W - padX} y1={baseY} y2={baseY} stroke={D.isDark ? "rgba(226,232,240,0.16)" : "rgba(15,23,42,0.13)"} strokeWidth="1" strokeDasharray="3 4" vectorEffect="non-scaling-stroke" />}
                <path d={area} fill={`url(#${id})`} />
                <path d={line} fill="none" stroke={tone} strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
            </svg>
            <span aria-hidden="true" style={{
                position: "absolute",
                left: `${(last[0] / W) * 100}%`,
                top: last[1],
                width: 7, height: 7, marginLeft: -3.5, marginTop: -3.5, borderRadius: "50%",
                background: tone,
                border: `1.5px solid ${surface}`,
                boxShadow: `0 0 0 3px ${withAlpha(tone, 0.18)}`,
            }} />
        </div>
    );
}

// Index card — compact, horizontal rhythm (~150px tall):
//   Nifty 50                    ▲ 0.27%
//   25,728.55
//   +68.30 1D              15D −1.61%
//   ╱╲__╱‾╲_╱  (15-session sparkline)
function IndexCard({ T, label, value, prevValue, changePct, sparkData, compact = false, gid }) {
    const has = changePct != null && Number.isFinite(changePct);
    const isPos = has ? changePct >= 0 : true;
    const posC = T.pos || "#0e7a53";
    const negC = T.neg || "#c23b3b";
    const tone = !has ? T.muted : isPos ? posC : negC;
    const cur = Number(value);
    const prev = Number(prevValue);
    const pts = has && Number.isFinite(cur) && Number.isFinite(prev) ? cur - prev : null;
    const fmt2 = n => Number(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const sp = Array.isArray(sparkData) && sparkData.length > 1 ? sparkData : null;
    const periodPct = sp && sp[0] ? ((sp[sp.length - 1] - sp[0]) / sp[0]) * 100 : null;
    const periodTone = periodPct == null ? T.muted : periodPct >= 0 ? posC : negC;
    const signed = (v, d = 2) => `${v >= 0 ? "+" : "\u2212"}${Math.abs(v).toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
    const shadowRest = T.isDark ? "0 1px 2px rgba(0,0,0,0.30)" : "0 1px 2px rgba(15,23,42,0.04), 0 4px 14px -8px rgba(15,23,42,0.14)";
    const shadowHover = T.isDark ? "0 10px 24px rgba(0,0,0,0.38)" : "0 2px 4px rgba(15,23,42,0.05), 0 14px 28px -14px rgba(15,23,42,0.26)";
    const mono = { fontFamily: HERO_MONO, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" };
    return (
        <div className="sd-ix-card" style={{
            position: "relative",
            display: "flex",
            flexDirection: "column",
            minWidth: 0,
            height: "100%",
            boxSizing: "border-box",
            overflow: "hidden",
            padding: compact ? "12px 14px 10px" : "14px 16px 12px",
            borderRadius: 12,
            border: `1px solid ${T.panelBorder}`,
            background: `linear-gradient(180deg, ${withAlpha(tone, T.isDark ? 0.08 : 0.04)} 0%, ${T.panelBg} 70%)`,
            boxShadow: shadowRest,
        }}
            onMouseEnter={e => { e.currentTarget.style.boxShadow = shadowHover; e.currentTarget.style.borderColor = withAlpha(tone, 0.34); }}
            onMouseLeave={e => { e.currentTarget.style.boxShadow = shadowRest; e.currentTarget.style.borderColor = T.panelBorder; }}
        >
            <div aria-hidden="true" style={{ position: "absolute", top: 0, left: 0, right: 0, height: 2, background: withAlpha(tone, T.isDark ? 0.7 : 0.55) }} />

            {/* name + 1D % */}
            <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8 }}>
                <span title={label} style={{
                    minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
                    fontSize: compact ? 12 : 12.5, fontWeight: 600, color: T.subtext || T.text, fontFamily: HERO_SANS,
                }}>{label}</span>
                <span style={{ ...mono, flex: "none", display: "inline-flex", alignItems: "center", gap: 4, fontSize: compact ? 11.5 : 12, fontWeight: 600, color: tone }}>
                    {has && (
                        <svg width="8" height="8" viewBox="0 0 10 10" aria-hidden="true" style={{ transform: isPos ? "none" : "rotate(180deg)" }}>
                            <path d="M5 1.5L9 8H1L5 1.5Z" fill="currentColor" />
                        </svg>
                    )}
                    {has ? `${Math.abs(changePct).toFixed(2)}%` : EMPTY_VALUE}
                </span>
            </div>

            {/* level */}
            <div style={{
                ...mono, marginTop: compact ? 6 : 8, fontSize: compact ? 19 : 22, fontWeight: 600, lineHeight: 1.15,
                letterSpacing: "-0.03em", color: T.text, overflow: "hidden", textOverflow: "ellipsis",
            }}>
                {Number.isFinite(cur) ? fmt2(cur) : EMPTY_VALUE}
            </div>

            {/* 1D points · 15D trend */}
            <div style={{ ...mono, marginTop: 4, display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8, fontSize: 11.5 }}>
                <span style={{ display: "inline-flex", alignItems: "baseline", gap: 5, minWidth: 0 }}>
                    <span style={{ color: tone, fontWeight: 600 }}>{pts == null ? EMPTY_VALUE : signed(pts)}</span>
                    <span style={{ color: T.muted, fontWeight: 600, fontSize: 10.5, letterSpacing: "0.04em" }}>1D</span>
                </span>
                <span title={sp ? `Change over the last ${sp.length} sessions` : undefined} style={{ display: "inline-flex", alignItems: "baseline", gap: 5 }}>
                    <span style={{ color: T.muted, fontWeight: 600, fontSize: 10.5, letterSpacing: "0.04em" }}>{sp ? `${sp.length}D` : "TREND"}</span>
                    <span style={{ color: periodTone, fontWeight: 600 }}>{periodPct == null ? EMPTY_VALUE : `${signed(periodPct)}%`}</span>
                </span>
            </div>

            <div style={{ marginTop: "auto", paddingTop: compact ? 8 : 10 }}>
                <MiniSparkline values={sp} tone={tone} height={compact ? 32 : 38} gid={gid} D={T} />
            </div>
        </div>
    );
}

function MarketOverview({ T, userToken, isCompact, isTablet, isSideBySide = false, style = {} }) {
    const IDX_PATH = "index_prices?select=*&order=date.desc&limit=20";
    const IDX_TTL = 5 * 60 * 1000;

    // Seed state from cache immediately so there's no blank frame on re-visit.
    const [rows, setRows] = useState(() => {
        const hit = cacheGet(IDX_PATH, IDX_TTL);
        return hit ? hit.data || [] : [];
    });
    // Only show skeleton when there is truly no cached data at all.
    const [loading, setLoading] = useState(() => {
        const hit = cacheGet(IDX_PATH, IDX_TTL);
        return !hit;
    });
    const [activeIndexTab, setActiveIndexTab] = useState("core");

    useEffect(() => {
        (async () => {
            try {
                // sbFetch returns cached data (fresh or stale) instantly.
                // If stale it also kicks a background re-fetch via onStale.
                const data = await sbFetch(IDX_PATH, userToken, {
                    ttl: IDX_TTL,
                    onStale: fresh => setRows(fresh || []),
                });
                setRows(data || []);
            } catch (e) {
                console.warn("MarketOverview fetch failed:", e);
            } finally {
                setLoading(false);
            }
        })();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [userToken]);

    // rows[0] = latest (most recent date), rows[1] = previous trading day
    const latest = rows[0];
    const prev = rows[1];

    // Chronological order for sparklines (oldest to newest)
    const chrono = useMemo(() => [...rows].reverse().slice(-15), [rows]);

    // Only show indices that exist in the latest row with a non-null numeric value
    const visibleMeta = useMemo(() => {
        if (!latest) return [];
        return INDEX_META.filter(idx => {
            const v = latest[idx.key];
            return v != null && !isNaN(Number(v)) && Number(v) > 0;
        });
    }, [latest]);

    function changePct(key) {
        if (!latest || !prev) return null;
        const cur = Number(latest[key]);
        const old = Number(prev[key]);
        if (!old || isNaN(cur) || isNaN(old)) return null;
        return ((cur - old) / old) * 100;
    }

    function sparkFor(key) {
        return chrono.map(r => Number(r[key])).filter(v => !isNaN(v) && v > 0);
    }

    const coreIndices = useMemo(
        () => visibleMeta.filter(idx => CORE_INDEX_KEYS.includes(idx.key)),
        [visibleMeta]
    );

    const sectoralIndices = useMemo(
        () => visibleMeta.filter(idx => !CORE_INDEX_KEYS.includes(idx.key)),
        [visibleMeta]
    );

    const activeIndices = activeIndexTab === "core" ? coreIndices : sectoralIndices;

    const asOfLabel = (() => {
        const raw = latest?.date ? String(latest.date).slice(0, 10) : "";
        if (!raw) return "";
        try {
            const d = new Date(`${raw}T00:00:00`);
            if (!Number.isNaN(d.getTime())) return `${d.toLocaleDateString("en-IN", { weekday: "short" })}, ${macroDateLabel(raw)}`;
        } catch { /* fall through */ }
        return macroDateLabel(raw);
    })();

    const items = useMemo(() => activeIndices.map(idx => ({
        key: idx.key,
        label: idx.label,
        node: (
            <IndexCard
                T={T}
                gid={idx.key}
                label={idx.label}
                value={latest?.[idx.key]}
                prevValue={prev?.[idx.key]}
                changePct={changePct(idx.key)}
                sparkData={sparkFor(idx.key)}
                compact={isCompact}
            />
        ),
    })), [activeIndices, latest, prev, chrono, isCompact, T]); // eslint-disable-line react-hooks/exhaustive-deps

    return (
        <SectionCard T={T} style={{ padding: isCompact ? 18 : 24, marginBottom: isSideBySide ? 0 : undefined, ...style }}>
            <style>{IX_CSS}</style>
            <div style={{
                display: "flex",
                alignItems: isCompact ? "flex-start" : "flex-end",
                justifyContent: "space-between",
                marginBottom: 14,
                gap: 12,
                flexWrap: "wrap",
            }}>
                <div>
                    <div style={{ fontSize: 15, fontWeight: 600, letterSpacing: "-0.01em", color: T.text, fontFamily: HERO_SANS }}>Indices</div>
                    <div style={{ fontSize: 13, color: T.subtext || T.muted, marginTop: 3, fontFamily: HERO_SANS }}>1-day move with 15-session trend</div>
                </div>
                {asOfLabel && (
                    <span style={{
                        display: "inline-flex", alignItems: "center", gap: 8, padding: "6px 12px", borderRadius: 999,
                        border: `1px solid ${T.panelBorder}`, background: T.panelBg, boxShadow: T.shadowMd,
                        fontSize: 12, fontWeight: 600, color: T.text, fontFamily: HERO_SANS, whiteSpace: "nowrap",
                    }}>
                        <span aria-hidden="true" style={{ width: 6, height: 6, borderRadius: "50%", background: T.accent }} />
                        <span style={{ fontSize: 11, fontWeight: 600, letterSpacing: "0.06em", textTransform: "uppercase", color: T.muted }}>As of</span>
                        {asOfLabel}
                    </span>
                )}
            </div>

            <TabBar T={T} style={{ marginBottom: 16, flexWrap: "wrap" }}>
                <TabButton T={T} active={activeIndexTab === "core"} label="Core Indices" count={coreIndices.length} onClick={() => setActiveIndexTab("core")} />
                <TabButton T={T} active={activeIndexTab === "sectoral"} label="Sectoral Indices" count={sectoralIndices.length} onClick={() => setActiveIndexTab("sectoral")} />
            </TabBar>

            {loading ? (
                <div style={{ display: "flex", gap: 12, overflow: "hidden" }}>
                    {[...Array(isCompact ? 2 : 6)].map((_, i) => (
                        <Skeleton key={i} T={T} h={isCompact ? 132 : 150} style={{ borderRadius: 12, flex: `1 0 ${isCompact ? 180 : 196}px` }} />
                    ))}
                </div>
            ) : visibleMeta.length === 0 ? (
                <div style={{ padding: "24px 0", textAlign: "center", color: T.muted, fontSize: 15 }}>
                    No index data available
                </div>
            ) : items.length === 0 ? (
                <div style={{ padding: "20px 4px 4px", textAlign: "center", color: T.muted, fontSize: 15 }}>
                    No indices available in this group
                </div>
            ) : (
                <HeroDesktopCarousel
                    key={activeIndexTab}
                    D={T}
                    items={items}
                    cardMin={isCompact ? 172 : 196}
                    maxPerView={6}
                    gap={12}
                    fadeBg={T.panelBg}
                    ariaLabel={activeIndexTab === "core" ? "Core indices" : "Sectoral indices"}
                />
            )}
        </SectionCard>
    );
}
function Skeleton({ T, h = 16, w = "100%", style = {} }) {
    return (
        <div style={{
            height: h, width: w, borderRadius: 10,
            background: T.skeletonBase || T.softFill || T.mutedFill || "#eef2f7",
            animation: "sdPulse 1.5s ease-in-out infinite",
            ...style,
        }} />
    );
}

function SortIcon({ dir }) {
    return (
        <span style={{ display: "inline-flex", flexDirection: "column", gap: 1.5, marginLeft: 5, flexShrink: 0, opacity: dir ? 1 : 0 }}>
            <svg width="7" height="4" viewBox="0 0 7 4" fill="none" style={{ display: "block" }}>
                <path d="M3.5 0L7 4H0L3.5 0Z" fill={dir === "asc" ? "currentColor" : "rgba(100,116,139,0.35)"} />
            </svg>
            <svg width="7" height="4" viewBox="0 0 7 4" fill="none" style={{ display: "block" }}>
                <path d="M3.5 4L0 0H7L3.5 4Z" fill={dir === "desc" ? "currentColor" : "rgba(100,116,139,0.35)"} />
            </svg>
        </span>
    );
}

// ─── SHARED PREMIUM TABLE SHELL ───────────────────────────────────────────────
function PremiumTableShell({ T, children, minWidth, minHeight, maxHeight, isScrollable }) {
    return (
        <div style={{
            overflowX: "auto",
            overflowY: isScrollable ? "auto" : "visible",
            maxHeight: isScrollable ? maxHeight : "none",
            minHeight,
            borderRadius: 10,
            border: `1px solid ${T.panelBorder}`,
            background: T.panelBg,
            // Without this, dragging past the horizontal (or vertical, when
            // isScrollable) edge on mobile lets the elastic bounce chain up to
            // the page itself — the table visually detaches/floats past its
            // own rounded border. `contain` keeps the rubber-band effect
            // local to this box instead of propagating to the parent scroll.
            overscrollBehavior: "contain",
            WebkitOverflowScrolling: "touch",
        }}>
            <table style={{
                width: "100%",
                borderCollapse: "separate",
                borderSpacing: 0,
                minWidth,
                tableLayout: "auto",
                fontFamily: "'IBM Plex Sans', -apple-system, sans-serif",
                fontSize: 13,
            }}>
                {children}
            </table>
        </div>
    );
}

// Card header shared by every card in Momentum & Leadership: 32px tinted icon
// tile, title + count chip, one-line subtitle (full text on hover), right slot.
function CardHeader({ T, title, count, right, subtitle, icon, style = {} }) {
    const accent = T.accent;
    return (
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 16, gap: 12, flexWrap: "wrap", ...style }}>
            <div style={{ display: "flex", alignItems: subtitle ? "flex-start" : "center", gap: 12, minWidth: 0, flex: "1 1 220px" }}>
                {icon && (
                    <span aria-hidden="true" style={{
                        width: 32, height: 32, minWidth: 32, borderRadius: 9, display: "inline-flex", alignItems: "center", justifyContent: "center",
                        color: accent, background: withAlpha(accent, T.isDark ? 0.16 : 0.08), border: `1px solid ${withAlpha(accent, T.isDark ? 0.28 : 0.14)}`,
                    }}>
                        <DashboardLensIcon type={icon} size={16} />
                    </span>
                )}
                <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                        <span className="sd-card-title" style={{
                            fontSize: 15.5, fontWeight: 600, letterSpacing: "-0.015em", lineHeight: 1.3,
                            color: T.text, fontFamily: HERO_SANS,
                            overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0,
                        }}>{title}</span>
                        {typeof count === "number" && (
                            <span style={{
                                flexShrink: 0, display: "inline-flex", alignItems: "center", height: 20, padding: "0 7px", borderRadius: 999,
                                fontSize: 11, fontWeight: 600, color: accent, fontFamily: HERO_MONO, fontVariantNumeric: "tabular-nums",
                                background: withAlpha(accent, T.isDark ? 0.16 : 0.08),
                                border: `1px solid ${withAlpha(accent, 0.2)}`,
                            }}>{count}</span>
                        )}
                    </div>
                    {subtitle && (
                        <div title={subtitle} style={{
                            marginTop: 2, fontSize: 12.5, lineHeight: 1.45, color: T.subtext || T.muted, fontFamily: HERO_SANS,
                            whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
                        }}>{subtitle}</div>
                    )}
                </div>
            </div>
            {right}
        </div>
    );
}

// ─── PREMIUM DATA TABLE (Momentum & Leadership) ──────────────────────────────
// One table for Movers, Volume Shockers, Trend Template and every pattern
// screen: fixed layout with explicit column widths (so it always fits its card,
// no sideways scroll on phones), 36px header, 48px rows, hairline dividers on
// the cells (row borders don't render with border-collapse: separate), and
// row hover in CSS (.sd-pt rules in the dashboard stylesheet).
//
// columns: [{ key, label, align = "right", width, sortKey, anchor, sans, title, render(row, i) }]
function PremiumDataTable({ T, columns, rows, rowKey, isCompact, index = false, sortKey, sortDir, onSort, rowProps, maxRows, minRows, ariaLabel }) {
    const rowH = isCompact ? PT_ROW_H_C : PT_ROW_H;
    const hair = T.isDark ? "rgba(226,232,240,0.07)" : "rgba(15,23,42,0.06)";
    const scroll = !!maxRows && rows.length > maxRows;
    const cols = index
        ? [{ key: "__i", label: "#", align: "left", width: 40, indexCol: true, render: (_, i) => i + 1 }, ...columns]
        : columns;
    const padFor = ci => `0 ${ci === cols.length - 1 ? 14 : 10}px 0 ${ci === 0 ? 14 : 10}px`;
    return (
        <div style={{
            position: "relative",
            overflowY: scroll ? "auto" : "hidden",
            overflowX: "hidden",
            maxHeight: scroll ? PT_HEAD_H + maxRows * rowH + 2 : undefined,
            minHeight: minRows ? PT_HEAD_H + minRows * rowH + 2 : undefined,
            borderRadius: 10,
            border: `1px solid ${T.panelBorder}`,
            background: T.panelBg,
            overscrollBehavior: "contain",
            WebkitOverflowScrolling: "touch",
        }}>
            <table className="sd-pt" aria-label={ariaLabel} style={{
                "--pt-hover": T.isDark ? "rgba(255,255,255,0.035)" : withAlpha(T.accent, 0.035),
                "--pt-text": T.text,
                fontFamily: HERO_SANS,
            }}>
                <colgroup>{cols.map(c => <col key={c.key} style={c.width ? { width: c.width } : undefined} />)}</colgroup>
                <thead>
                    <tr>
                        {cols.map((c, ci) => {
                            const sortable = !!(onSort && c.sortKey);
                            const active = sortable && sortKey === c.sortKey;
                            const align = c.align || "right";
                            return (
                                <th
                                    key={c.key}
                                    scope="col"
                                    className={sortable ? "sortable" : undefined}
                                    title={c.title || c.label}
                                    aria-sort={active ? (sortDir === "asc" ? "ascending" : "descending") : undefined}
                                    onClick={sortable ? () => onSort(c.sortKey) : undefined}
                                    style={{
                                        height: PT_HEAD_H, padding: padFor(ci), textAlign: align,
                                        fontSize: 10.5, fontWeight: 600, letterSpacing: "0.07em", textTransform: "uppercase",
                                        color: active ? T.text : T.muted, fontFamily: HERO_SANS,
                                        background: T.tableHeadBg, borderBottom: `1px solid ${T.panelBorder}`,
                                        position: "sticky", top: 0, zIndex: 2,
                                        whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
                                    }}
                                >
                                    {sortable ? (
                                        <span style={{ display: "inline-flex", alignItems: "center", gap: 1, maxWidth: "100%" }}>
                                            <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{c.label}</span>
                                            <SortIcon dir={active ? sortDir : null} />
                                        </span>
                                    ) : c.label}
                                </th>
                            );
                        })}
                    </tr>
                </thead>
                <tbody>
                    {rows.map((r, i) => {
                        const rp = rowProps ? rowProps(r) : null;
                        return (
                            <tr key={rowKey(r)} onMouseEnter={rp?.onMouseEnter} onMouseLeave={rp?.onMouseLeave} onClick={rp?.onClick} onAuxClick={rp?.onAuxClick}>
                                {cols.map((c, ci) => (
                                    <td
                                        key={c.key}
                                        data-preview-anchor={c.anchor ? "1" : undefined}
                                        style={{
                                            height: rowH, padding: padFor(ci), textAlign: c.align || "right",
                                            borderBottom: `1px solid ${hair}`,
                                            fontFamily: c.sans ? HERO_SANS : HERO_MONO,
                                            fontSize: c.indexCol ? 12 : 13, fontWeight: 500,
                                            color: c.indexCol ? T.muted : T.text,
                                            fontVariantNumeric: "tabular-nums", letterSpacing: c.sans ? 0 : "-0.01em",
                                            whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
                                        }}
                                    >{c.render(r, i)}</td>
                                ))}
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </div>
    );
}

function PremiumTableSkeleton({ T, rows = 5, isCompact }) {
    const rowH = isCompact ? PT_ROW_H_C : PT_ROW_H;
    const hair = T.isDark ? "rgba(226,232,240,0.07)" : "rgba(15,23,42,0.06)";
    return (
        <div aria-busy="true" aria-label="Loading" style={{ borderRadius: 10, border: `1px solid ${T.panelBorder}`, background: T.panelBg, overflow: "hidden" }}>
            <div style={{ height: PT_HEAD_H, background: T.tableHeadBg, borderBottom: `1px solid ${T.panelBorder}` }} />
            {Array.from({ length: rows }).map((_, i) => (
                <div key={i} style={{ height: rowH, display: "flex", alignItems: "center", gap: 10, padding: "0 14px", borderBottom: i < rows - 1 ? `1px solid ${hair}` : "none" }}>
                    <Skeleton T={T} h={28} w={28} style={{ borderRadius: 8, flexShrink: 0 }} />
                    <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 6 }}>
                        <Skeleton T={T} h={9} w={`${46 - (i % 3) * 8}%`} style={{ borderRadius: 4 }} />
                        <Skeleton T={T} h={7} w="22%" style={{ borderRadius: 4 }} />
                    </div>
                    <Skeleton T={T} h={22} w={64} style={{ borderRadius: 6 }} />
                </div>
            ))}
        </div>
    );
}

function PremiumEmptyState({ T, text, minHeight }) {
    return (
        <div style={{
            minHeight, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 10,
            padding: "28px 20px", textAlign: "center", borderRadius: 10, border: `1px dashed ${T.panelBorder}`, background: T.softFill,
        }}>
            <span aria-hidden="true" style={{ width: 36, height: 36, borderRadius: 10, display: "inline-flex", alignItems: "center", justifyContent: "center", color: T.muted, background: T.panelBg, border: `1px solid ${T.panelBorder}` }}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
            </span>
            <span style={{ fontSize: 13, color: T.muted, fontFamily: HERO_SANS, maxWidth: 260, lineHeight: 1.5 }}>{text}</span>
        </div>
    );
}

// Signed % change as a tinted pill with a direction caret.
function ChangePill({ T, value, dp = 2 }) {
    if (value == null || !Number.isFinite(Number(value))) return <span style={{ color: T.muted }}>{EMPTY_VALUE}</span>;
    const v = Number(value);
    const tone = v > 0 ? (T.pos || "#0e7a53") : v < 0 ? (T.neg || "#c23b3b") : T.muted;
    return (
        <span style={{
            display: "inline-flex", alignItems: "center", justifyContent: "flex-end", gap: 4, height: 24, padding: "0 8px", borderRadius: 6,
            background: withAlpha(tone, T.isDark ? 0.18 : 0.09), color: tone,
            fontFamily: HERO_MONO, fontSize: 12.5, fontWeight: 600, fontVariantNumeric: "tabular-nums", letterSpacing: "-0.01em",
        }}>
            {v !== 0 && <FlowArrow up={v > 0} />}
            {Math.abs(v).toFixed(dp)}%
        </span>
    );
}

// Neutral metric pill (RS rating, screen scores). tone defaults by RS band.
function MetricPill({ T, children, tone, minWidth = 30 }) {
    const c = tone || T.accent;
    return (
        <span style={{
            display: "inline-flex", alignItems: "center", justifyContent: "center", minWidth, height: 22, padding: "0 7px", borderRadius: 6,
            background: withAlpha(c, T.isDark ? 0.18 : 0.09), border: `1px solid ${withAlpha(c, T.isDark ? 0.3 : 0.18)}`, color: c,
            fontFamily: HERO_MONO, fontSize: 12, fontWeight: 600, fontVariantNumeric: "tabular-nums",
        }}>{children}</span>
    );
}

function rsTone(T, v) {
    if (v == null) return T.muted;
    if (v >= 90) return T.pos || "#0e7a53";
    if (v >= 80) return T.accent;
    return T.muted;
}

function RelVolText({ T, value }) {
    if (value == null) return <span style={{ color: T.muted }}>{EMPTY_VALUE}</span>;
    const v = Number(value);
    const hot = v >= 2;
    return (
        <span style={{ color: hot ? (T.pos || "#0e7a53") : T.text, fontWeight: hot ? 600 : 500 }}>
            {v.toFixed(2)}<span style={{ opacity: 0.55, marginLeft: 1 }}>x</span>
        </span>
    );
}

// Footer row shared by every card: muted meta on the left, action on the right.
function CardFooter({ T, meta, children }) {
    return (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, marginTop: 12, minHeight: 32 }}>
            <span style={{ minWidth: 0, fontSize: 12, color: T.muted, fontFamily: HERO_SANS, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", fontVariantNumeric: "tabular-nums" }}>{meta}</span>
            {children}
        </div>
    );
}

function CardActionButton({ T, label, onClick, icon = "arrow", disabled = false }) {
    const accent = T.accent || "#1e3a5f";
    const glyph = icon === "lock"
        ? <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="4.5" y="10.5" width="15" height="10" rx="2.5" /><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" /></svg>
        : icon === "down"
            ? <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
            : <ExploreArrow size={12} />;
    return (
        <button
            type="button"
            className="sd-card-action"
            onClick={onClick}
            disabled={disabled}
            style={{
                "--ca-hover": withAlpha(accent, T.isDark ? 0.2 : 0.1),
                flexShrink: 0, display: "inline-flex", alignItems: "center", gap: 6, height: 32, padding: "0 12px",
                borderRadius: 8, border: `1px solid ${withAlpha(accent, T.isDark ? 0.32 : 0.2)}`,
                background: withAlpha(accent, T.isDark ? 0.12 : 0.05), color: accent,
                fontFamily: HERO_SANS, fontSize: 12.5, fontWeight: 600, cursor: disabled ? "default" : "pointer",
                opacity: disabled ? 0.6 : 1, whiteSpace: "nowrap",
            }}
        >
            {label}
            <span className="sd-card-action-ico" style={{ display: "inline-flex" }}>{glyph}</span>
        </button>
    );
}

function TabButton({ T, active, label, count, onClick, hideCount }) {
    const accent = T.accent;
    return (
        <button
            className="sd-tab"
            onClick={onClick}
            style={{
                position: "relative",
                flex: "0 0 auto",
                padding: "8px 16px",
                fontSize: 13,
                fontWeight: active ? 600 : 600,
                letterSpacing: "-0.005em",
                color: active ? T.text : T.muted,
                background: active ? T.card : "transparent",
                border: "none",
                borderRadius: 10,
                cursor: "pointer",
                transition: "color 0.18s ease, background 0.18s ease, box-shadow 0.18s ease",
                fontFamily: "'IBM Plex Sans', -apple-system, sans-serif",
                whiteSpace: "nowrap",
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                outline: "none",
                boxShadow: active ? T.shadowMd.split(",")[0] : "none",
            }}
        >
            {label}
            {!hideCount && typeof count === "number" && (
                <span style={{
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    minWidth: 19,
                    height: 17,
                    padding: "0 5px",
                    borderRadius: 999,
                    fontSize: 11,
                    fontWeight: 600,
                    fontFamily: "'IBM Plex Mono', monospace",
                    letterSpacing: "0.02em",
                    color: active ? accent : T.muted,
                    background: active
                        ? withAlpha(accent, T.isDark ? 0.18 : 0.1)
                        : withAlpha(T.muted, T.isDark ? 0.12 : 0.08),
                    transition: "background 0.18s, color 0.18s",
                }}>{count}</span>
            )}
        </button>
    );
}

// ─── TAB BAR WRAPPER (replaces bare flex div) ────────────────────────────────
// Wraps TabButtons in a consistent premium container. Use instead of the
// inline `display:flex + background + border` pattern at each call-site.
function TabBar({ T, children, style = {} }) {
    return (
        <div style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 2,
            padding: "4px",
            background: T.pillBg,
            borderRadius: 10,
            border: `1px solid ${T.panelBorder}`,
            ...style,
        }}>
            {children}
        </div>
    );
}

// â”€â”€â”€ INDUSTRY SUMMARY TABLE â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
function RsIndustrySummaryTable({ T, data, loading, onIndustryClick, isCompact }) {
    if (loading) {
        return (
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                {[...Array(6)].map((_, i) => <Skeleton key={i} T={T} h={52} />)}
            </div>
        );
    }

    if (!data.length) {
        return (
            <div style={{
                padding: "48px 20px",
                textAlign: "center",
                color: T.muted,
                fontSize: 15,
                fontFamily: "'IBM Plex Sans', -apple-system, sans-serif",
            }}>
                No industries with RS &gt; 85 stocks
            </div>
        );
    }

    const rows = data.slice(0, TREND_TEMPLATE_PREVIEW_ROWS);

    if (isCompact) {
        return (
            <div style={{
                display: "grid",
                gap: 12,
                maxHeight: rows.length > DEFAULT_VISIBLE_ITEMS ? DEFAULT_VISIBLE_ITEMS * 108 : "none",
                overflowY: rows.length > DEFAULT_VISIBLE_ITEMS ? "auto" : "visible",
                paddingRight: rows.length > DEFAULT_VISIBLE_ITEMS ? 4 : 0,
            }}>
                {rows.map(row => {
                    return (
                        <button
                            key={row.industry}
                            onClick={() => onIndustryClick(row.industry)}
                            style={{
                                textAlign: "left",
                                padding: 16,
                                borderRadius: 10,
                                border: `1px solid ${T.panelBorder}`,
                                background: T.pillBg,
                                color: T.text,
                                cursor: "pointer",
                            }}
                        >
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
                                <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                                    <IndustryIcon industry={row.industry} size={30} />
                                    <div style={{ fontWeight: 600, lineHeight: 1.4, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{row.industry}</div>
                                </div>
                                <div style={{ fontFamily: "'IBM Plex Mono', monospace", fontWeight: 600, fontSize: 15, color: T.text, flexShrink: 0 }}>
                                    {row.count} <span style={{ color: T.muted, fontWeight: 500, fontSize: 13 }}>RS &gt; 85</span>
                                </div>
                            </div>
                        </button>
                    );
                })}
            </div>
        );
    }

    const thStyle = {
        padding: "10px 14px",
        textAlign: "left",
        fontWeight: 600,
        fontSize: 12,
        color: T.muted,
        textTransform: "uppercase",
        letterSpacing: "0.12em",
        fontFamily: "'IBM Plex Sans', -apple-system, sans-serif",
        background: T.tableHeadBg,
        borderBottom: `1px solid ${T.panelBorder}`,
        whiteSpace: "nowrap",
        position: "sticky",
        top: 0,
        zIndex: 1,
    };

    return (
        <PremiumTableShell T={T} minWidth={520} isScrollable={rows.length > DEFAULT_VISIBLE_ITEMS} maxHeight={DEFAULT_TABLE_MAX_HEIGHT}>
            <thead>
                <tr>
                    <th style={{ ...thStyle }}>Industry</th>
                    <th style={{ ...thStyle, textAlign: "right", width: 160 }}>RS &gt; 85</th>
                </tr>
            </thead>
            <tbody>
                {rows.map((row, i) => {
                    const isLast = i === rows.length - 1;
                    return (
                        <tr
                            key={row.industry}
                            onClick={() => onIndustryClick(row.industry)}
                            style={{
                                borderBottom: isLast ? "none" : `1px solid ${T.isDark ? "rgba(51,65,85,0.5)" : "rgba(226,232,240,0.7)"}`,
                                cursor: "pointer",
                                transition: "background 0.12s ease",
                            }}
                            onMouseEnter={e => {
                                e.currentTarget.style.background = T.isDark ? "rgba(255,255,255,0.03)" : "rgba(248,250,252,0.84)";
                            }}
                            onMouseLeave={e => { e.currentTarget.style.background = "transparent"; }}
                        >
                            <td style={{ padding: "11px 14px", color: T.text, fontWeight: 600, fontSize: 15, fontFamily: "'IBM Plex Sans', -apple-system, sans-serif" }}>
                                <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                                    <IndustryIcon industry={row.industry} size={30} />
                                    <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{row.industry}</span>
                                </div>
                            </td>
                            <td style={{ padding: "11px 14px", textAlign: "right" }}>
                                <span style={{
                                    fontFamily: "'IBM Plex Mono', monospace", fontWeight: 600,
                                    fontSize: 16, color: T.text,
                                }}>{row.count}</span>
                            </td>
                        </tr>
                    );
                })}
            </tbody>
        </PremiumTableShell>
    );
}

function RsTable({ T, data, loading, isCompact }) {
    const [sortKey, setSortKey] = useState("rs_rating");
    const [sortDir, setSortDir] = useState("desc");
    const { wrapRef, rowPreviewHandlers, PreviewPopover } = useChartRowPreview({ T, accentColor: T.accent });

    // Pre-warm chart cache for visible rows so hover popover is instant
    useEffect(() => {
        if (!data || data.length === 0) return;
        prefetchWeeklyCharts(data.map(r => r.ticker));
    }, [data]);

    const handleSort = key => {
        if (sortKey === key) {
            setSortDir(prev => prev === "asc" ? "desc" : "asc");
        } else {
            setSortKey(key);
            setSortDir(key === "rs_rating" ? "desc" : "asc");
        }
    };

    const sorted = useMemo(() => {
        if (!data.length) return [];
        return [...data].sort((a, b) => {
            const aVal = a[sortKey];
            const bVal = b[sortKey];
            const cmp = typeof aVal === "number" && typeof bVal === "number"
                ? aVal - bVal
                : String(aVal || "").localeCompare(String(bVal || ""));
            return sortDir === "asc" ? cmp : -cmp;
        });
    }, [data, sortKey, sortDir]);
    const visibleRows = useMemo(() => sorted.slice(0, TREND_TEMPLATE_PREVIEW_ROWS), [sorted]);

    if (loading) {
        return (
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                {[...Array(8)].map((_, i) => <Skeleton key={i} T={T} h={52} />)}
            </div>
        );
    }

    if (!data.length) {
        return (
            <div style={{
                padding: "48px 20px",
                textAlign: "center",
                color: T.muted,
                fontSize: 15,
                fontFamily: "'IBM Plex Sans', -apple-system, sans-serif",
            }}>
                No stocks with RS &gt; 85 in this industry
            </div>
        );
    }

    const thBaseRT = {
        fontWeight: 600,
        fontSize: 12,
        color: T.muted,
        textTransform: "uppercase",
        letterSpacing: "0.12em",
        cursor: "pointer",
        userSelect: "none",
        whiteSpace: "nowrap",
        fontFamily: "'IBM Plex Sans', -apple-system, sans-serif",
        background: T.tableHeadBg,
        borderBottom: `1px solid ${T.panelBorder}`,
        position: "sticky",
        top: 0,
        zIndex: 1,
    };

    const RTTh = ({ k, label }) => {
        const a = k === "ticker" ? "left" : "right";
        return (
            <th onClick={() => handleSort(k)} style={{ ...thBaseRT, padding: "11px 16px", textAlign: a }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: a === "left" ? "flex-start" : "flex-end", gap: 2 }}>
                    <span style={{ color: sortKey === k ? T.text : T.muted, transition: "color 0.15s" }}>{label}</span>
                    <SortIcon dir={sortKey === k ? sortDir : null} />
                </div>
            </th>
        );
    };

    return (
        <div ref={wrapRef} style={{ position: "relative" }}>
        <PremiumTableShell T={T} minWidth={580} isScrollable={visibleRows.length > DEFAULT_VISIBLE_ITEMS} maxHeight={DEFAULT_TABLE_MAX_HEIGHT}>
            <thead>
                <tr>
                    <RTTh k="ticker" label="Ticker" />
                    <RTTh k="rs_rating" label="RS" />
                    <RTTh k="ret_3m" label="3M" />
                    <RTTh k="ret_6m" label="6M" />
                    <RTTh k="ret_12m" label="12M" />
                </tr>
            </thead>
            <tbody>
                {visibleRows.map((row, i) => {
                    const preview = rowPreviewHandlers(row.ticker, row);
                    return (
                    <tr
                        key={row.ticker}
                        style={{
                            borderBottom: i < visibleRows.length - 1
                                ? `1px solid ${T.isDark ? "rgba(51,65,85,0.5)" : "rgba(226,232,240,0.7)"}`
                                : "none",
                            cursor: "pointer",
                            transition: "background 0.12s ease",
                        }}
                        onMouseEnter={e => { e.currentTarget.style.background = T.isDark ? "rgba(255,255,255,0.03)" : "rgba(248,250,252,0.84)"; preview.onMouseEnter(e); }}
                        onMouseLeave={e => { e.currentTarget.style.background = "transparent"; preview.onMouseLeave(e); }}
                        onClick={preview.onClick}
                        onAuxClick={preview.onAuxClick}
                    >
                        {/* Name + ticker cell – mirrors MoversTable layout */}
                        <td data-preview-anchor="1" style={{ padding: "11px 14px", maxWidth: 260, minWidth: 180 }}>
                            <NameCell T={T} name={row.name} ticker={row.ticker} size={30} nameFontSize={15} tickerFontSize={13} />
                        </td>
                        <td style={{ padding: "11px 14px", textAlign: "right" }}>
                            <span style={{
                                display: "inline-block",
                                padding: "3px 8px",
                                borderRadius: 999,
                                background: withAlpha(T.pos || "#0ea67a", T.isDark ? 0.18 : 0.10),
                                border: `1px solid ${withAlpha(T.pos || "#0ea67a", 0.28)}`,
                                color: T.pos || "#0ea67a",
                                fontFamily: "'IBM Plex Mono', monospace",
                                fontWeight: 600,
                                fontSize: 15,
                                fontVariantNumeric: "tabular-nums",
                            }}>{row.rs_rating != null ? row.rs_rating : EMPTY_VALUE}</span>
                        </td>
                        {[["ret_3m", row.ret_3m], ["ret_6m", row.ret_6m], ["ret_12m", row.ret_12m]].map(([key, val]) => (
                            <td key={key} style={{
                                padding: "11px 14px",
                                textAlign: "right",
                                color: val != null ? (val >= 0 ? (T.pos || "#0ea67a") : (T.neg || "#ef4444")) : T.muted,
                                fontWeight: 600,
                                fontFamily: "'IBM Plex Mono', monospace",
                                fontSize: 15,
                            }}>{val != null ? fmtPct(val) : EMPTY_VALUE}</td>
                        ))}
                    </tr>
                    );
                })}
            </tbody>
        </PremiumTableShell>
        {PreviewPopover}
        </div>
    );
}


// --- ALL RS TABLE (Top 50 stocks by RS Rating from indicators) ---
const AllRsTable = React.memo(function AllRsTable({ T, data, loading, isCompact }) {
    const [sortKey, setSortKey] = useState("rs_rating");
    const [sortDir, setSortDir] = useState("desc");
    const { wrapRef, rowPreviewHandlers, PreviewPopover } = useChartRowPreview({ T, accentColor: T.accent });

    // Pre-warm chart cache for visible rows so hover popover is instant
    useEffect(() => {
        if (!data || data.length === 0) return;
        prefetchWeeklyCharts(data.map(r => r.ticker));
    }, [data]);

    const handleSort = key => {
        if (sortKey === key) {
            setSortDir(prev => prev === "asc" ? "desc" : "asc");
        } else {
            setSortKey(key);
            setSortDir(key === "rs_rating" ? "desc" : "asc");
        }
    };

    const sorted = useMemo(() => {
        if (!data.length) return [];
        return [...data].sort((a, b) => {
            const aVal = a[sortKey];
            const bVal = b[sortKey];
            const cmp = typeof aVal === "number" && typeof bVal === "number"
                ? aVal - bVal
                : String(aVal || "").localeCompare(String(bVal || ""));
            return sortDir === "asc" ? cmp : -cmp;
        });
    }, [data, sortKey, sortDir]);
    const visibleRows = useMemo(() => sorted.slice(0, TREND_TEMPLATE_PREVIEW_ROWS), [sorted]);

    if (loading) {
        return (
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                {[...Array(8)].map((_, i) => <Skeleton key={i} T={T} h={52} />)}
            </div>
        );
    }

    if (!data.length) {
        return (
            <div style={{ padding: "40px 20px", textAlign: "center", color: T.muted, fontSize: 15 }}>
                No data available
            </div>
        );
    }

    const capColor = (cap) => {
        if (!cap) return T.muted;
        const c = String(cap).toLowerCase();
        if (c === "large") return T.accent || "#2563eb";
        if (c === "mid") return "#f59e0b";
        if (c === "small") return T.pos || "#10b981";
        return T.muted;
    };


    const thBaseAR = {
        fontWeight: 600,
        fontSize: 12,
        color: T.muted,
        textTransform: "uppercase",
        letterSpacing: "0.12em",
        cursor: "pointer",
        userSelect: "none",
        whiteSpace: "nowrap",
        fontFamily: "'IBM Plex Sans', -apple-system, sans-serif",
        fontVariantNumeric: "tabular-nums",
        background: T.tableHeadBg,
        borderBottom: `1px solid ${T.panelBorder}`,
        position: "sticky",
        top: 0,
        zIndex: 1,
    };

    const ARTh = ({ k, label, align = "right" }) => (
        <th onClick={() => handleSort(k)} style={{ ...thBaseAR, padding: "11px 16px", textAlign: align }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: align === "left" ? "flex-start" : "flex-end", gap: 2 }}>
                <span style={{ color: sortKey === k ? T.text : T.muted, transition: "color 0.15s" }}>{label}</span>
                <SortIcon dir={sortKey === k ? sortDir : null} />
            </div>
        </th>
    );

    return (
        <div ref={wrapRef} style={{ position: "relative" }}>
        <PremiumTableShell T={T} minWidth={540} isScrollable={visibleRows.length > DEFAULT_VISIBLE_ITEMS} maxHeight={DEFAULT_TABLE_MAX_HEIGHT}>
            <thead>
                <tr>
                    <th style={{ ...thBaseAR, padding: "11px 16px", textAlign: "left", width: 36 }}>#</th>
                    <ARTh k="name" label="Name" align="left" />
                    <ARTh k="rs_rating" label="RS" />
                    <ARTh k="ret_3m" label="3M" />
                    <ARTh k="ret_6m" label="6M" />
                </tr>
            </thead>
            <tbody>
                {visibleRows.map((row, i) => {
                    const preview = rowPreviewHandlers(row.ticker, row);
                    return (
                    <tr
                        key={row.ticker}
                        style={{
                            borderBottom: i < visibleRows.length - 1
                                ? `1px solid ${T.isDark ? "rgba(51,65,85,0.5)" : "rgba(226,232,240,0.7)"}`
                                : "none",
                            cursor: "pointer",
                            transition: "background 0.12s ease",
                        }}
                        onMouseEnter={e => { e.currentTarget.style.background = T.isDark ? "rgba(255,255,255,0.03)" : "rgba(248,250,252,0.84)"; preview.onMouseEnter(e); }}
                        onMouseLeave={e => { e.currentTarget.style.background = "transparent"; preview.onMouseLeave(e); }}
                        onClick={preview.onClick}
                        onAuxClick={preview.onAuxClick}
                    >
                        <td style={{ padding: "11px 14px", color: T.muted, fontSize: 13, fontFamily: "'IBM Plex Mono', monospace", textAlign: "left", width: 36, fontVariantNumeric: "tabular-nums" }}>{i + 1}</td>
                        {/* Name + ticker cell – mirrors MoversTable layout */}
                        <td data-preview-anchor="1" style={{ padding: "11px 14px", maxWidth: 260, minWidth: 180 }}>
                            <NameCell T={T} name={row.name} ticker={row.ticker} size={30} nameFontSize={15} tickerFontSize={13} />
                        </td>
                        <td style={{ padding: "11px 14px", textAlign: "right" }}>
                            <span style={{
                                display: "inline-block",
                                padding: "3px 8px",
                                borderRadius: 999,
                                background: withAlpha(T.pos || "#0ea67a", T.isDark ? 0.18 : 0.10),
                                border: `1px solid ${withAlpha(T.pos || "#0ea67a", 0.28)}`,
                                color: T.pos || "#0ea67a",
                                fontFamily: "'IBM Plex Mono', monospace",
                                fontWeight: 600,
                                fontSize: 15,
                                fontVariantNumeric: "tabular-nums",
                            }}>{row.rs_rating != null ? row.rs_rating : EMPTY_VALUE}</span>
                        </td>
                        {[["ret_3m", row.ret_3m], ["ret_6m", row.ret_6m]].map(([key, val]) => (
                            <td key={key} style={{
                                padding: "11px 14px",
                                textAlign: "right",
                                color: val != null ? (val >= 0 ? (T.pos || "#0ea67a") : (T.neg || "#ef4444")) : T.muted,
                                fontWeight: 600,
                                fontFamily: "'IBM Plex Mono', monospace",
                                fontSize: 15,
                            }}>{val != null ? fmtPct(val) : EMPTY_VALUE}</td>
                        ))}
                    </tr>
                    );
                })}
            </tbody>
        </PremiumTableShell>
        {PreviewPopover}
        </div>
    );
});

// ─── TREND TEMPLATE (MINERVINI) CARD ──────────────────────────────────────────
// Self-contained: fetches minervini_screen directly (passes_all=true, RS-sorted)
// rather than threading through the page's shared Market Movers / RS state.
// Explicit column list instead of select=* — if a column (e.g. stock_name) was
// added to minervini_screen after Supabase's PostgREST last reloaded its schema
// cache, select=* can silently omit it even though the data exists in Postgres.
// Naming columns explicitly matches how it's queried in the SQL editor and is
// more resilient to that stale-cache class of bug.
const MINERVINI_SELECT_COLS = "ticker,stock_name,rs_rating,rel_vol,ret_3m,ret_6m,ret_12m,adj_close,w52_high,w52_low,sma50,sma150,sma200,passes_all";
const MINERVINI_PATH = `minervini_screen?select=${MINERVINI_SELECT_COLS}&passes_all=eq.true&order=rs_rating.desc&limit=500`;
const MINERVINI_TTL = 60 * 60 * 1000; // table is refreshed once daily by the sync pipeline

function normalizeMinerviniRow(r) {
    const close = Number(r.adj_close);
    const high = Number(r.w52_high);
    const low = Number(r.w52_low);
    return {
        ...r,
        close,
        // minervini_screen stores the company name as stock_name, but every other
        // table/column in the dashboard reads name — normalize the key.
        name: r.stock_name || r.name || null,
        pct_from_52w_high: high > 0 ? ((close - high) / high) * 100 : null,
        pct_from_52w_low: low > 0 ? ((close - low) / low) * 100 : null,
        // minervini_screen stores this as rel_vol; normalize to rel_volume so it
        // matches every other table/column key in the dashboard.
        rel_volume: r.rel_vol != null ? Number(r.rel_vol) : null,
    };
}

function TrendTemplateCard({ T, userToken, isCompact, onNavigate, onLogin }) {
    const _cached = useMemo(() => {
        const hit = cacheGet(MINERVINI_PATH, MINERVINI_TTL);
        return hit ? hit.data || [] : null;
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    const [rawRows, setRawRows] = useState(() => _cached || []);
    const [loading, setLoading] = useState(() => !_cached);
    const [sortKey, setSortKey] = useState("rs_rating");
    const [sortDir, setSortDir] = useState("desc");
    const { wrapRef, rowPreviewHandlers, PreviewPopover } = useChartRowPreview({ T, accentColor: T.accent });

    useEffect(() => {
        let cancelled = false;
        (async () => {
            try {
                if (!_cached) setLoading(true);
                const rows = await sbFetch(MINERVINI_PATH, userToken, {
                    ttl: MINERVINI_TTL,
                    onStale: fresh => { if (!cancelled && Array.isArray(fresh)) setRawRows(fresh); },
                });
                if (Array.isArray(rows) && rows.length && !("stock_name" in rows[0])) {
                    // If this fires, the API genuinely isn't returning stock_name for this
                    // request (even with an explicit column select) — that points to a
                    // Postgres-side grant/permission issue on the column for the anon/
                    // authenticated role, not a frontend bug. Reload the PostgREST schema
                    // cache (Supabase dashboard → Settings → API → "Reload schema") or run
                    // NOTIFY pgrst, 'reload schema'; and re-check GRANT SELECT on the column.
                    console.warn("[TrendTemplateCard] API response is missing stock_name — check Supabase PostgREST schema cache / column grants", rows[0]);
                }
                if (!cancelled && Array.isArray(rows)) setRawRows(rows);
            } catch (e) {
                if (!cancelled) console.error("[TrendTemplateCard] fetch failed:", e);
            } finally {
                if (!cancelled) setLoading(false);
            }
        })();
        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [userToken]);

    const rows = useMemo(() => {
        const allowedSet = getAllowedTickerSetSync();
        return (rawRows || [])
            .filter(r => isAllowedTicker(r.ticker, allowedSet))
            .map(normalizeMinerviniRow);
    }, [rawRows]);

    const sorted = useMemo(() => {
        if (!rows.length) return [];
        return [...rows].sort((a, b) => {
            const aVal = a[sortKey], bVal = b[sortKey];
            const cmp = typeof aVal === "number" && typeof bVal === "number"
                ? aVal - bVal
                : String(aVal || "").localeCompare(String(bVal || ""));
            return sortDir === "asc" ? cmp : -cmp;
        });
    }, [rows, sortKey, sortDir]);

    const visibleRows = useMemo(() => sorted.slice(0, TREND_TEMPLATE_PREVIEW_ROWS), [sorted]);

    // Pre-warm chart cache for visible rows so hover popover is instant
    useEffect(() => {
        if (!visibleRows || visibleRows.length === 0) return;
        prefetchWeeklyCharts(visibleRows.map(r => r.ticker));
    }, [visibleRows]);

    const handleSort = key => {
        if (sortKey === key) {
            setSortDir(prev => prev === "asc" ? "desc" : "asc");
        } else {
            setSortKey(key);
            setSortDir(key === "name" ? "asc" : "desc");
        }
    };

    const columns = [
        { key: "name", label: "Name", align: "left", sans: true, anchor: true, sortKey: "name",
          render: row => <NameCell T={T} name={row.name} ticker={row.ticker} tickerOnly={isCompact} size={isCompact ? 24 : 28} nameFontSize={13.5} tickerFontSize={11.5} /> },
        { key: "price", label: "Price", width: isCompact ? 78 : 104, sortKey: "close",
          render: row => (row.close != null && Number.isFinite(row.close) ? `\u20B9${fmt(row.close, isCompact ? 0 : 2)}` : EMPTY_VALUE) },
        { key: "rs", label: "RS", width: isCompact ? 58 : 62, sortKey: "rs_rating",
          render: row => row.rs_rating != null ? <MetricPill T={T} tone={rsTone(T, row.rs_rating)}>{Math.round(row.rs_rating)}</MetricPill> : EMPTY_VALUE },
        ...(isCompact ? [] : [
            { key: "high", label: "From High", width: 106, sortKey: "pct_from_52w_high", title: "Distance from 52-week high",
              render: row => row.pct_from_52w_high != null ? <span style={{ color: T.subtext || T.muted }}>{Number(row.pct_from_52w_high).toFixed(1)}%</span> : EMPTY_VALUE },
            { key: "rv", label: "Rel Vol", width: 90, sortKey: "rel_volume", title: "Relative volume",
              render: row => <RelVolText T={T} value={row.rel_volume} /> },
        ]),
    ];

    return (
        <SectionCard T={T} style={{ marginBottom: 0, minWidth: 0, height: "100%", display: "flex", flexDirection: "column" }}>
            <CardHeader T={T} icon="trend" title="Trend Template" count={sorted.length} subtitle="Passing all 8 of Minervini's Trend Template criteria" />
            <div style={{ flex: 1, minWidth: 0 }}>
                {loading ? (
                    <PremiumTableSkeleton T={T} rows={TREND_TEMPLATE_PREVIEW_ROWS} isCompact={isCompact} />
                ) : !sorted.length ? (
                    <PremiumEmptyState T={T} minHeight={LEADERSHIP_TABLE_MIN_HEIGHT} text="No stocks pass all 8 criteria today" />
                ) : (
                    <div ref={wrapRef} style={{ position: "relative" }}>
                        <PremiumDataTable
                            T={T}
                            columns={columns}
                            rows={visibleRows}
                            rowKey={r => r.ticker}
                            isCompact={isCompact}
                            index={!isCompact}
                            sortKey={sortKey}
                            sortDir={sortDir}
                            onSort={handleSort}
                            rowProps={r => rowPreviewHandlers(r.ticker, r)}
                            minRows={TREND_TEMPLATE_PREVIEW_ROWS}
                            ariaLabel="Trend Template stocks"
                        />
                        {PreviewPopover}
                    </div>
                )}
            </div>
            <ViewAllInScreensLink T={T} onNavigate={onNavigate} totalCount={sorted.length} shown={visibleRows.length} label="Legend Screens" userToken={userToken} onLogin={onLogin} />
        </SectionCard>
    );
}

// Generic "View all N in <category> → Screens" CTA shared by the Trend Template
// card above and the leadership preview cards below — every preview card here
// only ever shows TREND_TEMPLATE_PREVIEW_ROWS rows, with the rest one tap away
// on the matching category of the TechLens → Screens page.
function ViewAllInScreensLink({ T, onNavigate, totalCount, shown, meta, userToken, onLogin, subPage = "screens", ctaLabel = "View all" }) {
    const locked = !userToken;
    const autoMeta = totalCount
        ? (shown != null && shown < totalCount ? `Top ${shown} of ${totalCount}` : `${totalCount} ${totalCount === 1 ? "stock" : "stocks"}`)
        : "";
    return (
        <CardFooter T={T} meta={meta != null ? meta : autoMeta}>
            <CardActionButton
                T={T}
                label={locked ? "Login to view all" : ctaLabel}
                icon={locked ? "lock" : "arrow"}
                onClick={() => (userToken ? onNavigate?.("technical", subPage) : onLogin?.())}
            />
        </CardFooter>
    );
}

// ─── SECTOR ROTATION GIST CARD ───────────────────────────────────────────────
// Replaces the old "Sectoral Leaders" card. It is the at-a-glance version of
// TechLens → Sector Rotation: for each timeframe (10D / 1M / 3M / 6M) it shows
// how many sectors are Leading / Improving / Weakening / Lagging and the most
// notable sectors in each bucket.
//
// The four buckets are laid out like the RRG itself (strength vs market runs
// left → right, momentum runs bottom → top):
//      Improving | Leading
//      Lagging   | Weakening
//
// Maths is a 1:1 port of computeForLookback() in App.jsx's SectorRotationModule
// (RS vs its own SMA for "strength", RS change over the lookback for "momentum"),
// so the buckets here always agree with the full page. Data comes from one
// sector_rs query (cached through sbFetchAll), all four timeframes are computed
// client-side from it.
const SECTOR_ROT_TTL = 10 * 60 * 1000;
const SECTOR_ROT_HISTORY_DAYS = 205; // ≈ 146 sessions — covers the 6M lookback (126) + margin for holidays
const SECTOR_ROT_TIMEFRAMES = [
    { key: "10D", long: "10 Days", lookback: 10 },
    { key: "1M", long: "1 Month", lookback: 21 },
    { key: "3M", long: "3 Months", lookback: 63 },
    { key: "6M", long: "6 Months", lookback: 126 },
];
const SECTOR_ROT_LABELS = {
    bank: "Bank", pvt_bank: "Pvt Bank", fin_services: "Fin Services",
    it: "IT", fmcg: "FMCG", pharma: "Pharma",
    healthcare: "Healthcare", cons_dur: "Cons Dur",
    auto: "Auto", metal: "Metal", energy: "Energy",
    realty: "Realty", infra: "Infra", psu_bank: "PSU Bank",
    media: "Media", cement: "Cement", housing: "Housing",
    defence: "Defence", chemicals: "Chemicals", cap_markets: "Cap Markets",
    transport: "Transport", tourism: "Tourism", railway_psu: "Railway PSU",
    cpse: "CPSE",
};
const SECTOR_ROT_STATUS = {
    LEADING: { label: "Leading", short: "Strong & rising", hint: "Strong, and still rising" },
    IMPROVING: { label: "Improving", short: "Gaining strength", hint: "Was weak, now gaining strength" },
    WEAKENING: { label: "Weakening", short: "Losing steam", hint: "Was strong, now losing steam" },
    LAGGING: { label: "Lagging", short: "Weak & falling", hint: "Weak, and still falling behind" },
};
// Strongest → weakest (distribution bar, single-column order)
const SECTOR_ROT_ORDER = ["LEADING", "IMPROVING", "WEAKENING", "LAGGING"];
// RRG geometry (two-column order): top-left, top-right, bottom-left, bottom-right
const SECTOR_ROT_GRID_ORDER = ["IMPROVING", "LEADING", "LAGGING", "WEAKENING"];

let _sectorRotRawCache = null; // { sector: [{ date, rs }] } — survives dashboard remounts

function sectorRotTone(T, status) {
    const dark = !!T.isDark;
    if (status === "LEADING") return T.pos || (dark ? "#22c55e" : "#0e7a53");
    if (status === "LAGGING") return T.neg || (dark ? "#ef4444" : "#c23b3b");
    if (status === "IMPROVING") return dark ? "#eab308" : "#c27803";
    return dark ? "#f97316" : "#d9582b"; // WEAKENING
}

function sectorRotGroupRows(rows) {
    const raw = {};
    (Array.isArray(rows) ? rows : []).forEach(row => {
        const rs = parseFloat(row.rs);
        if (!row.sector || !isFinite(rs) || rs <= 0) return;
        (raw[row.sector] || (raw[row.sector] = [])).push({ date: row.date, rs });
    });
    return Object.keys(raw).length ? raw : null;
}

function computeSectorRotation(rawHist, lookback) {
    const out = [];
    Object.entries(rawHist || {}).forEach(([sector, pts]) => {
        const n = pts.length;
        if (n < lookback + 1) return; // not enough history for this timeframe → excluded (same guard as the full page)
        const rsNow = pts[n - 1].rs;
        let sum = 0;
        for (let i = n - lookback; i < n; i++) sum += pts[i].rs;
        const sma = sum / lookback;
        const spread = (rsNow - sma) / (sma || 1);
        const rsPrev = pts[n - 1 - lookback].rs;
        const momentum = rsPrev ? ((rsNow / rsPrev) - 1) * 100 : 0;
        const velocity = rsNow - pts[Math.max(0, n - 6)].rs;
        const quadrant =
            spread > 0 && momentum > 0 ? "LEADING" :
                spread > 0 && momentum <= 0 ? "WEAKENING" :
                    spread <= 0 && momentum > 0 ? "IMPROVING" : "LAGGING";
        const rank =
            0.35 * spread + 0.25 * (momentum / 10) + 0.15 * velocity +
            0.15 * (quadrant === "LEADING" || quadrant === "IMPROVING" ? 1 : 0) +
            0.10 * (spread > 0 ? 1 : 0);
        out.push({
            sector,
            label: SECTOR_ROT_LABELS[sector] || sector.replace(/_/g, " ").replace(/\b\w/g, c => c.toUpperCase()),
            momentum, quadrant, rank, date: pts[n - 1].date,
        });
    });
    return out;
}

function sectorRotDateLabel(raw) {
    if (!raw) return "";
    const d = new Date(`${String(raw).slice(0, 10)}T00:00:00`);
    if (isNaN(d.getTime())) return String(raw);
    return d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

function useSectorRotationRaw() {
    const [raw, setRaw] = useState(_sectorRotRawCache);
    const [loading, setLoading] = useState(!_sectorRotRawCache);
    const [error, setError] = useState(null);
    const [nonce, setNonce] = useState(0);

    useEffect(() => {
        let cancelled = false;
        const apply = (rows) => {
            const grouped = sectorRotGroupRows(rows);
            if (!grouped || cancelled) return false;
            _sectorRotRawCache = grouped;
            setRaw(grouped);
            return true;
        };
        (async () => {
            setError(null);
            if (!_sectorRotRawCache) setLoading(true);
            try {
                const since = new Date();
                since.setDate(since.getDate() - SECTOR_ROT_HISTORY_DAYS);
                const sinceStr = since.toISOString().split("T")[0];
                const sectorIn = Object.keys(SECTOR_ROT_LABELS).map(encodeURIComponent).join(",");
                // Deterministic order (date, sector) so offset pagination can never duplicate/skip rows on ties.
                const path = `sector_rs?select=date,sector,rs&sector=in.(${sectorIn})&date=gte.${sinceStr}&order=date.asc,sector.asc`;
                const rows = await sbFetchAll(path, null, {
                    ttl: SECTOR_ROT_TTL,
                    onStale: fresh => apply(fresh), // silent SWR refresh
                });
                if (cancelled) return;
                if (!apply(rows) && !_sectorRotRawCache) setError("No sector data available");
            } catch (e) {
                if (!cancelled && !_sectorRotRawCache) setError(e?.message || "Could not load sector data");
                else console.warn("[SectorRotationCard]", e?.message);
            } finally {
                if (!cancelled) setLoading(false);
            }
        })();
        return () => { cancelled = true; };
    }, [nonce]);

    return { raw, loading, error, retry: () => setNonce(n => n + 1) };
}

const SectorRotationTile = React.memo(function SectorRotationTile({ T, status, items, maxRows, dense = false, fixedRows = false }) {
    const meta = SECTOR_ROT_STATUS[status];
    const tone = sectorRotTone(T, status);
    const shown = items.slice(0, maxRows);
    const extra = items.length - shown.length;
    const font = "'IBM Plex Sans', -apple-system, sans-serif";
    const mono = "'IBM Plex Mono', monospace";
    const hairline = T.isDark ? "rgba(148,163,184,0.14)" : "rgba(15,23,42,0.07)";
    const pos = T.pos || "#0e7a53";
    const neg = T.neg || "#c23b3b";

    return (
        <div
            role="group"
            aria-label={`${meta.label}: ${items.length} sectors`}
            title={meta.hint}
            style={{
                minWidth: 0,
                display: "flex",
                flexDirection: "column",
                flex: "1 1 auto",
                padding: dense ? "11px 12px 6px" : "13px 14px 8px",
                borderRadius: 10,
                border: `1px solid ${withAlpha(tone, T.isDark ? 0.26 : 0.2)}`,
                background: withAlpha(tone, T.isDark ? 0.07 : 0.045),
                fontFamily: font,
            }}
        >
            <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0, marginBottom: 6 }}>
                <span aria-hidden="true" style={{
                    width: 8, height: 8, borderRadius: "50%", background: tone, flexShrink: 0,
                    boxShadow: `0 0 0 3px ${withAlpha(tone, T.isDark ? 0.2 : 0.14)}`,
                }} />
                <span style={{ fontSize: dense ? 13 : 15, fontWeight: 600, letterSpacing: "-0.01em", color: T.text, flexShrink: 0 }}>{meta.label}</span>
                <span style={{
                    fontSize: dense ? 11 : 12, color: T.muted, flex: 1, minWidth: 0,
                    overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
                }}>{meta.short}</span>
                <span style={{
                    fontSize: 12, fontWeight: 600, fontFamily: mono, color: tone, flexShrink: 0,
                    padding: "1px 8px", borderRadius: 999,
                    background: withAlpha(tone, T.isDark ? 0.18 : 0.1),
                    border: `1px solid ${withAlpha(tone, 0.28)}`,
                }}>{items.length}</span>
            </div>

            {(shown.length === 0 && !fixedRows) ? (
                <div style={{ padding: dense ? "8px 0 8px" : "14px 0 12px", fontSize: 13, color: T.muted, opacity: 0.8 }}>No sectors right now</div>
            ) : (
                <div style={{ display: "flex", flexDirection: "column" }}>
                    {shown.map((s, i) => {
                        const up = s.momentum >= 0;
                        const c = up ? pos : neg;
                        return (
                            <div key={s.sector} style={{
                                display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10,
                                padding: dense ? "5px 0" : "6px 0",
                                minHeight: fixedRows ? 34 : undefined,
                                borderTop: i === 0 ? `1px solid ${hairline}` : `1px solid ${hairline}`,
                            }}>
                                <span style={{
                                    fontSize: dense ? 13 : 13, fontWeight: 600, color: T.text, minWidth: 0,
                                    overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
                                }}>{s.label}</span>
                                <span style={{
                                    flexShrink: 0, fontFamily: mono, fontWeight: 600, fontSize: dense ? 12 : 12,
                                    fontVariantNumeric: "tabular-nums", color: c,
                                    padding: dense ? "2px 6px" : "2px 7px", borderRadius: 6,
                                    background: withAlpha(c, T.isDark ? 0.18 : 0.1),
                                }}>
                                    {up ? "\u2191" : "\u2193"} {Math.abs(s.momentum).toFixed(1)}%
                                </span>
                            </div>
                        );
                    })}
                    {fixedRows && Array.from({ length: Math.max(0, maxRows - shown.length) }).map((_, k) => (
                        <div key={`ph${k}`} style={{
                            minHeight: 34, display: "flex", alignItems: "center",
                            borderTop: `1px solid ${hairline}`, fontSize: 13, color: T.muted, opacity: 0.8,
                        }}>{shown.length === 0 && k === 0 ? "No sectors right now" : ""}</div>
                    ))}
                </div>
            )}

            {fixedRows ? (
                <div style={{ paddingTop: 6, fontSize: 12, color: T.muted, fontFamily: mono, minHeight: 18 }}>{extra > 0 ? `+${extra} more` : "\u00A0"}</div>
            ) : extra > 0 && (
                <div style={{ paddingTop: 6, fontSize: 12, color: T.muted, fontFamily: mono }}>+{extra} more</div>
            )}
        </div>
    );
});

function SectorRotationCardView({ T, raw, loading, error, onRetry, isCompact, userToken, onNavigate, onLogin }) {
    const font = "'IBM Plex Sans', -apple-system, sans-serif";
    const mono = "'IBM Plex Mono', monospace";
    const [tf, setTf] = useState("3M"); // same default as the Sector Rotation page

    // Measure the card body so the 2×2 RRG layout collapses to one column when narrow
    // (tablet-width halves, phones) instead of squeezing names and pills.
    const gridRef = useRef(null);
    const [gridW, setGridW] = useState(0);
    useEffect(() => {
        const el = gridRef.current;
        if (!el || typeof ResizeObserver === "undefined") return undefined;
        const ro = new ResizeObserver(entries => {
            const w = Math.round(entries[0].contentRect.width);
            setGridW(prev => (prev === w ? prev : w));
        });
        ro.observe(el);
        return () => ro.disconnect();
    }, []);
    const twoCol = gridW ? gridW >= 440 : !isCompact;
    // Narrow layouts swipe between the four buckets (5 fixed rows each) instead of stacking them.
    const carousel = !twoCol;
    const maxRows = carousel ? 5 : 3;
    const trackRef = useRef(null);
    const [slide, setSlide] = useState(0);
    const onTrackScroll = () => {
        const el = trackRef.current;
        if (!el || !el.clientWidth) return;
        const idx = Math.max(0, Math.min(SECTOR_ROT_ORDER.length - 1, Math.round(el.scrollLeft / (el.clientWidth + 10))));
        setSlide(prev => (prev === idx ? prev : idx));
    };
    const goSlide = i => {
        const el = trackRef.current;
        if (el) el.scrollTo({ left: i * (el.clientWidth + 10), behavior: "smooth" });
    };

    // All four timeframes are cheap (≈24 sectors) — compute once per data change so tab switches are instant.
    const byTf = useMemo(() => {
        if (!raw) return null;
        const out = {};
        SECTOR_ROT_TIMEFRAMES.forEach(({ key, lookback }) => { out[key] = computeSectorRotation(raw, lookback); });
        return out;
    }, [raw]);

    const rows = byTf ? byTf[tf] || [] : [];
    const groups = useMemo(() => {
        const g = { LEADING: [], IMPROVING: [], WEAKENING: [], LAGGING: [] };
        rows.forEach(r => g[r.quadrant].push(r));
        // Leading / Improving: best first. Weakening / Lagging: weakest (most negative momentum) first.
        g.LEADING.sort((a, b) => b.rank - a.rank);
        g.IMPROVING.sort((a, b) => b.rank - a.rank);
        g.WEAKENING.sort((a, b) => a.momentum - b.momentum);
        g.LAGGING.sort((a, b) => a.momentum - b.momentum);
        return g;
    }, [rows]);

    const total = rows.length;
    const gaining = groups.LEADING.length + groups.IMPROVING.length;
    const asOf = useMemo(() => {
        let latest = "";
        rows.forEach(r => { if (r.date > latest) latest = r.date; });
        return sectorRotDateLabel(latest);
    }, [rows]);

    const order = twoCol ? SECTOR_ROT_GRID_ORDER : SECTOR_ROT_ORDER;

    let body;
    if (loading && !raw) {
        body = (
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                <Skeleton T={T} h={8} style={{ borderRadius: 999 }} />
                <div style={{ display: "grid", gridTemplateColumns: twoCol ? "minmax(0, 1fr) minmax(0, 1fr)" : "minmax(0, 1fr)", gap: 10 }}>
                    {[...Array(twoCol ? 4 : 1)].map((_, i) => <Skeleton key={i} T={T} h={twoCol ? 150 : 236} />)}
                </div>
            </div>
        );
    } else if (error && !raw) {
        body = (
            <div style={{ padding: "44px 20px", textAlign: "center", color: T.muted, fontSize: 15, fontFamily: font }}>
                <div style={{ marginBottom: 12 }}>Sector rotation is unavailable right now.</div>
                <button type="button" onClick={onRetry} style={{
                    padding: "7px 16px", borderRadius: 999, cursor: "pointer", fontFamily: font, fontSize: 13, fontWeight: 600,
                    color: T.text, background: T.pillBg, border: `1px solid ${T.pillBorder}`,
                }}>Retry</button>
            </div>
        );
    } else if (!total) {
        body = (
            <div style={{ padding: "44px 20px", textAlign: "center", color: T.muted, fontSize: 15, fontFamily: font }}>
                Not enough history yet for this timeframe.
            </div>
        );
    } else {
        body = (
            <div key={tf} style={{ animation: "sdFadeIn 0.28s ease" }}>
                {/* Headline + distribution bar */}
                <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 10, marginBottom: 9, flexWrap: "wrap" }}>
                    <div style={{ fontSize: isCompact ? 13 : 13, color: T.subtext || T.muted, fontFamily: font }}>
                        <span style={{ fontFamily: mono, fontWeight: 600, color: T.text }}>{gaining}</span>
                        {" of "}
                        <span style={{ fontFamily: mono, fontWeight: 600, color: T.text }}>{total}</span>
                        {" sectors gaining strength"}
                    </div>
                </div>
                <div
                    role="img"
                    aria-label={SECTOR_ROT_ORDER.map(s => `${groups[s].length} ${SECTOR_ROT_STATUS[s].label.toLowerCase()}`).join(", ")}
                    style={{ display: "flex", gap: 3, height: 8, marginBottom: 16 }}
                >
                    {SECTOR_ROT_ORDER.filter(s => groups[s].length > 0).map(s => (
                        <span
                            key={s}
                            title={`${SECTOR_ROT_STATUS[s].label}: ${groups[s].length}`}
                            style={{
                                flex: groups[s].length, minWidth: 6, borderRadius: 999,
                                background: sectorRotTone(T, s), opacity: T.isDark ? 0.9 : 0.85,
                                transition: "flex 0.4s ease",
                            }}
                        />
                    ))}
                </div>

                {carousel ? (
                    <>
                        <div
                            className="sd-sector-track"
                            ref={trackRef}
                            onScroll={onTrackScroll}
                            style={{ display: "flex", gap: 10, overflowX: "auto", scrollSnapType: "x mandatory", overscrollBehaviorX: "contain", WebkitOverflowScrolling: "touch" }}
                        >
                            {SECTOR_ROT_ORDER.map(s => (
                                <div key={s} style={{ flex: "0 0 100%", minWidth: 0, display: "flex", scrollSnapAlign: "start", scrollSnapStop: "always" }}>
                                    <SectorRotationTile T={T} status={s} items={groups[s]} maxRows={maxRows} dense fixedRows />
                                </div>
                            ))}
                        </div>
                        <div role="tablist" aria-label="Sector buckets" style={{ display: "flex", justifyContent: "center", alignItems: "center", marginTop: 4 }}>
                            {SECTOR_ROT_ORDER.map((s, i) => (
                                <button
                                    key={s}
                                    type="button"
                                    role="tab"
                                    aria-selected={i === slide}
                                    aria-label={SECTOR_ROT_STATUS[s].label}
                                    onClick={() => goSlide(i)}
                                    style={{ width: i === slide ? 26 : 16, height: 22, padding: 0, border: "none", background: "transparent", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}
                                >
                                    <span style={{
                                        display: "block", height: 6, width: i === slide ? 18 : 6, borderRadius: 999,
                                        background: i === slide ? sectorRotTone(T, s) : withAlpha(T.muted, 0.35),
                                        transition: "all .15s ease",
                                    }} />
                                </button>
                            ))}
                        </div>
                    </>
                ) : (
                    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)", gap: 10 }}>
                        {order.map(s => (
                            <SectorRotationTile key={s} T={T} status={s} items={groups[s]} maxRows={maxRows} dense={false} />
                        ))}
                    </div>
                )}
            </div>
        );
    }

    return (
        <SectionCard T={T} style={{ marginBottom: 0, minWidth: 0, display: "flex", flexDirection: "column" }}>
            <CardHeader T={T} icon="rotation" title="Sector Rotation" count={total || undefined} subtitle="Sector strength vs momentum, RRG-style" />
            <div style={{
                display: "flex", alignItems: "center", justifyContent: "space-between",
                gap: 10, flexWrap: "wrap", marginBottom: 16,
            }}>
                <TabBar T={T}>
                    {SECTOR_ROT_TIMEFRAMES.map(({ key, long }) => (
                        <TabButton
                            key={key}
                            T={T}
                            active={tf === key}
                            label={isCompact ? key : long}
                            onClick={() => setTf(key)}
                            hideCount
                        />
                    ))}
                </TabBar>
            </div>

            <div ref={gridRef} style={{ minWidth: 0, flex: 1 }}>{body}</div>

            <ViewAllInScreensLink
                T={T}
                onNavigate={onNavigate}
                totalCount={total}
                meta={asOf ? `As of ${asOf}` : ""}
                subPage="rotation"
                ctaLabel="View full rotation"
                userToken={userToken}
                onLogin={onLogin}
            />
        </SectionCard>
    );
}

function SectorRotationCard({ T, userToken, isCompact, onNavigate, onLogin }) {
    const { raw, loading, error, retry } = useSectorRotationRaw();
    return (
        <SectorRotationCardView
            T={T}
            raw={raw}
            loading={loading}
            error={error}
            onRetry={retry}
            isCompact={isCompact}
            userToken={userToken}
            onNavigate={onNavigate}
            onLogin={onLogin}
        />
    );
}

// ─── LEADERSHIP SCREEN PREVIEW CARDS ──────────────────────────────────────────
// Four lightweight "preview" cards, same visual language as the Trend Template
// card above: each fetches its own leadership_* table directly, shows only the
// top TREND_TEMPLATE_PREVIEW_ROWS rows (already ordered by that screen's own
// score column), and links out to its category on TechLens → Screens for the
// full list — High Tight Flag / Volatility Contraction / Weekly Tight Base
// live under the "Tight Bases" category there; Pullback to 50DMA lives under
// "Pullbacks".
const LEADERSHIP_SCREEN_TTL = 60 * 60 * 1000; // these tables refresh once daily
const LEADERSHIP_BASE_SELECT = "ticker,name,close,rs_rating,ret_3m,ret_6m,ret_12m,rel_vol,pct_from_high,sma50,sma150,sma200";

const LEADERSHIP_SCREEN_CONFIGS = [
    {
        key: "htf",
        title: "High Tight Flag",
        icon: "breakouts",
        subtitle: "Sharp advance holding a shallow, tightening flag",
        table: "leadership_high_tight_flag",
        scoreKey: "high_tight_flag_score",
        scoreLabel: "HTF",
        navLabel: "Tight Bases",
    },
    {
        key: "vcp",
        title: "Volatility Contraction",
        icon: "patterns",
        subtitle: "Range tightening step by step on shrinking volume",
        table: "leadership_vcp",
        scoreKey: "vcp_score",
        scoreLabel: "VCP",
        navLabel: "Tight Bases",
    },
    {
        key: "weekly_tight",
        title: "Weekly Tight Base",
        icon: "screens",
        subtitle: "Four weeks of narrowing range on light volume",
        table: "leadership_weekly_tight",
        scoreKey: "weekly_tight_score",
        scoreLabel: "Score",
        navLabel: "Tight Bases",
    },
    {
        key: "pullback_50dma",
        title: "Pullback to 50DMA",
        icon: "pullbacks",
        subtitle: "Stage-2 leaders pulling back to a rising 50DMA",
        table: "pullback_to_50dma",
        scoreKey: "pct_from_50dma",
        scoreLabel: "From 50DMA",
        scoreIsPct: true,
        sortDir: "asc",
        navLabel: "Pullbacks",
    },
    {
        key: "fresh_gap_breakout",
        title: "Fresh Gap Breakout",
        icon: "breakouts",
        subtitle: "Gapping above a prior base on a volume surge",
        table: "fresh_gap_breakout",
        select: "ticker,name,current_price,current_vs_breakout_pct,rs_rating,current_volume_ratio_10w",
        priceKey: "current_price",
        scoreKey: "current_vs_breakout_pct",
        scoreLabel: "vs BO",
        scoreTitle: "% above breakout level",
        scoreIsPct: true,
        relVolKey: "current_volume_ratio_10w",
        navLabel: "Breakouts",
    },
    {
        key: "adx_momentum",
        title: "ADX Momentum",
        icon: "flow",
        subtitle: "Strong trends with a widening +DI / \u2212DI spread",
        table: "adx_di_screen",
        scoreKey: "di_spread",
        scoreLabel: "DI Spread",
        scoreDecimals: 1,
        navLabel: "Momentum",
    },
    {
        key: "rsi_momentum",
        title: "RSI Momentum",
        icon: "leaders",
        subtitle: "RSI rising over 5 sessions, momentum building",
        table: "rsi_momentum_screen",
        scoreKey: "rsi_change_5d",
        scoreLabel: "RSI \u0394 5D",
        scoreTitle: "RSI change over 5 sessions",
        scoreIsSigned: true,
        navLabel: "Momentum",
    },
];

function normalizeLeadershipRow(r, scoreKey, priceKey, rsKey, relVolKey) {
    const num = v => (v == null || v === "" ? null : Number(v));
    return {
        ...r,
        [priceKey]: num(r[priceKey]),
        [rsKey]: num(r[rsKey]),
        [relVolKey]: num(r[relVolKey]),
        [scoreKey]: num(r[scoreKey]),
    };
}

function LeadershipScreenCard({ T, userToken, isCompact, onNavigate, config, onLogin }) {
    const { table, scoreKey, scoreLabel, scoreTitle, scoreIsPct, scoreIsSigned, scoreDecimals, title, subtitle, icon } = config;
    const sortDir = config.sortDir || "desc";
    const priceKey = config.priceKey || "close";
    const rsKey = config.rsKey || "rs_rating";
    const relVolKey = config.relVolKey || "rel_vol";
    const select = config.select || `${LEADERSHIP_BASE_SELECT},${scoreKey}`;
    const path = `${table}?select=${select}&order=${scoreKey}.${sortDir}.nullslast&limit=200`;

    const _cached = useMemo(() => {
        const hit = cacheGet(path, LEADERSHIP_SCREEN_TTL);
        return hit ? hit.data || [] : null;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [path]);

    const [rawRows, setRawRows] = useState(() => _cached || []);
    const [loading, setLoading] = useState(() => !_cached);
    const { wrapRef, rowPreviewHandlers, PreviewPopover } = useChartRowPreview({ T, accentColor: T.accent });

    useEffect(() => {
        let cancelled = false;
        (async () => {
            try {
                if (!_cached) setLoading(true);
                const rows = await sbFetch(path, userToken, {
                    ttl: LEADERSHIP_SCREEN_TTL,
                    onStale: fresh => { if (!cancelled && Array.isArray(fresh)) setRawRows(fresh); },
                });
                if (!cancelled && Array.isArray(rows)) setRawRows(rows);
            } catch (e) {
                if (!cancelled) console.error(`[LeadershipScreenCard:${config.key}] fetch failed:`, e);
            } finally {
                if (!cancelled) setLoading(false);
            }
        })();
        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [path, userToken]);

    const rows = useMemo(() => {
        const allowedSet = getAllowedTickerSetSync();
        return (rawRows || [])
            .filter(r => isAllowedTicker(r.ticker, allowedSet))
            .map(r => normalizeLeadershipRow(r, scoreKey, priceKey, rsKey, relVolKey));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [rawRows]);

    const visibleRows = useMemo(() => rows.slice(0, TREND_TEMPLATE_PREVIEW_ROWS), [rows]);

    useEffect(() => {
        if (!visibleRows || visibleRows.length === 0) return;
        prefetchWeeklyCharts(visibleRows.map(r => r.ticker));
    }, [visibleRows]);

    const pos = T.pos || "#0e7a53";
    const neg = T.neg || "#c23b3b";
    const renderScore = row => {
        const v = row[scoreKey];
        if (v == null) return EMPTY_VALUE;
        if (scoreIsPct) return <span style={{ color: v >= 0 ? pos : neg, fontWeight: 600 }}>{fmtPct(v)}</span>;
        if (scoreIsSigned) return <span style={{ color: v >= 0 ? pos : neg, fontWeight: 600 }}>{fmtSigned(v, scoreDecimals ?? 2)}</span>;
        return <MetricPill T={T}>{scoreDecimals ? Number(v).toFixed(scoreDecimals) : Math.round(v)}</MetricPill>;
    };
    const columns = [
        { key: "name", label: "Name", align: "left", sans: true, anchor: true,
          render: row => <NameCell T={T} name={row.name} ticker={row.ticker} tickerOnly={isCompact} size={isCompact ? 24 : 28} nameFontSize={13.5} tickerFontSize={11.5} /> },
        { key: "price", label: "Price", width: isCompact ? 78 : 104,
          render: row => (row[priceKey] != null ? `\u20B9${fmt(row[priceKey], isCompact ? 0 : 2)}` : EMPTY_VALUE) },
        { key: "score", label: scoreLabel, title: scoreTitle || scoreLabel, width: isCompact ? 66 : 76, render: renderScore },
        ...(isCompact ? [] : [
            { key: "rs", label: "RS", width: 56,
              render: row => row[rsKey] != null ? <MetricPill T={T} tone={rsTone(T, row[rsKey])}>{Math.round(row[rsKey])}</MetricPill> : EMPTY_VALUE },
            { key: "rv", label: "Rel Vol", width: 80, title: "Relative volume",
              render: row => <RelVolText T={T} value={row[relVolKey]} /> },
        ]),
    ];

    return (
        <SectionCard T={T} style={{ marginBottom: 0, minWidth: 0, height: "100%", display: "flex", flexDirection: "column" }}>
            <CardHeader T={T} icon={icon || "screens"} title={title} count={rows.length} subtitle={subtitle} />
            <div style={{ flex: 1, minWidth: 0 }}>
                {loading ? (
                    <PremiumTableSkeleton T={T} rows={TREND_TEMPLATE_PREVIEW_ROWS} isCompact={isCompact} />
                ) : !rows.length ? (
                    <PremiumEmptyState T={T} minHeight={LEADERSHIP_TABLE_MIN_HEIGHT} text="No stocks qualify for this screen today" />
                ) : (
                    <div ref={wrapRef} style={{ position: "relative" }}>
                        <PremiumDataTable
                            T={T}
                            columns={columns}
                            rows={visibleRows}
                            rowKey={r => r.ticker}
                            isCompact={isCompact}
                            index={!isCompact}
                            rowProps={r => rowPreviewHandlers(r.ticker, r)}
                            minRows={TREND_TEMPLATE_PREVIEW_ROWS}
                            ariaLabel={`${title} stocks`}
                        />
                        {PreviewPopover}
                    </div>
                )}
            </div>
            <ViewAllInScreensLink T={T} onNavigate={onNavigate} totalCount={rows.length} shown={visibleRows.length} userToken={userToken} onLogin={onLogin} />
        </SectionCard>
    );
}

// Trend Template Filter + every pattern screen (High Tight Flag, VCP, Weekly
// Tight Base, Pullback to 50DMA, ...) sit in one swipeable row, two cards per
// view on desktop with the next one peeking in. Cards are mounted lazily: a
// screen only fetches its data once it is visible or next in line, so the old
// "View more" gate's saving on Supabase calls is kept.
function LeadershipCarousel({ T, userToken, isCompact, onNavigate, onLogin }) {
    const items = useMemo(() => [
        {
            key: "trend-template",
            label: "Trend Template Filter",
            node: <TrendTemplateCard T={T} userToken={userToken} isCompact={isCompact} onNavigate={onNavigate} onLogin={onLogin} />,
        },
        ...LEADERSHIP_SCREEN_CONFIGS.map(config => ({
            key: config.key,
            label: config.title,
            node: <LeadershipScreenCard T={T} userToken={userToken} isCompact={isCompact} onNavigate={onNavigate} config={config} onLogin={onLogin} />,
        })),
    ], [T, userToken, isCompact, onNavigate, onLogin]);
    return (
        <HeroDesktopCarousel
            D={T}
            items={items}
            lazy
            cardMin={isCompact ? 300 : 500}
            maxPerView={isCompact ? 1 : 2}
            peek={isCompact ? 0.1 : 0.2}
            ariaLabel="Trend template and pattern screens"
        />
    );
}


// â”€â”€â”€ MOVERS TABLE â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
const MoversTable = React.memo(function MoversTable({ T, data, loading, type, isCompact, hasMore = false, loadingMore = false, onLoadMore, maxRows }) {
    const [visibleCount, setVisibleCount] = useState(MOVERS_INITIAL_ROWS);
    const { wrapRef, rowPreviewHandlers, PreviewPopover } = useChartRowPreview({ T, accentColor: T.accent });
    const [sortKey, setSortKey] = useState(() => {
        if (type === "gainers" || type === "losers") return "change_pct";
        if (type === "near_high" || type === "near_low") return "dist_pct";
        return "change_pct";
    });
    const [sortDir, setSortDir] = useState(() => {
        if (type === "losers") return "asc";
        return "desc";
    });

    useEffect(() => {
        if (type === "gainers" || type === "losers") {
            setSortKey("change_pct");
            setSortDir(type === "losers" ? "asc" : "desc");
        } else {
            setSortKey("dist_pct");
            setSortDir(type === "near_low" ? "asc" : "desc");
        }
        setVisibleCount(MOVERS_INITIAL_ROWS);
    }, [type]);

    const handleSort = key => {
        if (sortKey === key) {
            setSortDir(prev => prev === "asc" ? "desc" : "asc");
        } else {
            setSortKey(key);
            setSortDir("desc");
        }
    };

    const sorted = useMemo(() => {
        if (!data.length) return [];
        return [...data].sort((a, b) => {
            const aVal = a[sortKey];
            const bVal = b[sortKey];
            const cmp = typeof aVal === "number" && typeof bVal === "number"
                ? aVal - bVal
                : String(aVal || "").localeCompare(String(bVal || ""));
            return sortDir === "asc" ? cmp : -cmp;
        });
    }, [data, sortKey, sortDir]);
    const visibleRows = useMemo(() => sorted.slice(0, visibleCount), [sorted, visibleCount]);
    const loadMoreRows = async () => {
        if (visibleCount < sorted.length) {
            setVisibleCount(prev => Math.min(prev + MOVERS_LOAD_MORE_ROWS, sorted.length));
            return;
        }
        if (!hasMore || loadingMore || !onLoadMore) return;
        await onLoadMore();
        setVisibleCount(prev => prev + MOVERS_LOAD_MORE_ROWS);
    };

    // Pre-warm chart cache for visible rows so hover popover is instant
    useEffect(() => {
        if (!visibleRows || visibleRows.length === 0) return;
        prefetchWeeklyCharts(visibleRows.map(r => r.ticker));
    }, [visibleRows]);

    if (loading) return <PremiumTableSkeleton T={T} rows={isCompact ? 6 : 8} isCompact={isCompact} />;
    if (!data.length) return <PremiumEmptyState T={T} minHeight={240} text="No movers available right now" />;

    const showDist = type === "near_high" || type === "near_low";
    const columns = [
        { key: "name", label: "Name", align: "left", sans: true, anchor: true, sortKey: "name",
          render: row => <NameCell T={T} name={row.name} ticker={row.ticker} size={28} nameFontSize={13.5} tickerFontSize={11.5} /> },
        { key: "ltp", label: "LTP", width: isCompact ? 82 : 116, sortKey: "ltp", render: row => fmt(row.ltp) },
        { key: "chg", label: "Chg %", width: isCompact ? 90 : 108, sortKey: "change_pct", render: row => <ChangePill T={T} value={row.change_pct} /> },
        ...(showDist ? [{ key: "dist", label: type === "near_high" ? "From High" : "From Low", width: 96, sortKey: "dist_pct",
            render: row => (row.dist_pct != null ? `${fmt(row.dist_pct, 1)}%` : EMPTY_VALUE) }] : []),
    ];

    return (
        <div ref={wrapRef} style={{ position: "relative" }}>
            <PremiumDataTable
                T={T}
                columns={columns}
                rows={visibleRows}
                rowKey={r => `${type}:${r.ticker}`}
                isCompact={isCompact}
                index={!isCompact}
                sortKey={sortKey}
                sortDir={sortDir}
                onSort={handleSort}
                rowProps={r => rowPreviewHandlers(r.ticker, r)}
                maxRows={maxRows}
                ariaLabel="Market movers"
            />
            <LoadMoreRowsButton T={T} visibleCount={visibleRows.length} totalCount={sorted.length} hasMore={hasMore} loading={loadingMore} onLoadMore={loadMoreRows} />
            {PreviewPopover}
        </div>
    );
});


// ─── VOLUME SHOCKERS TABLE ───────────────────────────────────────────────────
const VolumeShockersTable = React.memo(function VolumeShockersTable({ T, data, loading, isCompact, hasMore = false, loadingMore = false, onLoadMore, maxRows }) {
    const [visibleCount, setVisibleCount] = useState(MOVERS_INITIAL_ROWS);
    const { wrapRef, rowPreviewHandlers, PreviewPopover } = useChartRowPreview({ T, accentColor: T.accent });
    const [sortKey, setSortKey] = useState("volume_ratio");
    const [sortDir, setSortDir] = useState("desc");

    const handleSort = key => {
        if (sortKey === key) {
            setSortDir(prev => prev === "asc" ? "desc" : "asc");
        } else {
            setSortKey(key);
            setSortDir("desc");
        }
        setVisibleCount(MOVERS_INITIAL_ROWS);
    };

    const sorted = useMemo(() => {
        if (!data.length) return [];
        return [...data].sort((a, b) => {
            const aVal = a[sortKey];
            const bVal = b[sortKey];
            const cmp = typeof aVal === "number" && typeof bVal === "number"
                ? aVal - bVal
                : String(aVal || "").localeCompare(String(bVal || ""));
            return sortDir === "asc" ? cmp : -cmp;
        });
    }, [data, sortKey, sortDir]);
    const visibleRows = useMemo(() => sorted.slice(0, visibleCount), [sorted, visibleCount]);
    const loadMoreRows = async () => {
        if (visibleCount < sorted.length) {
            setVisibleCount(prev => Math.min(prev + MOVERS_LOAD_MORE_ROWS, sorted.length));
            return;
        }
        if (!hasMore || loadingMore || !onLoadMore) return;
        await onLoadMore();
        setVisibleCount(prev => prev + MOVERS_LOAD_MORE_ROWS);
    };

    // Pre-warm chart cache for visible rows so hover popover is instant
    useEffect(() => {
        if (!visibleRows || visibleRows.length === 0) return;
        prefetchWeeklyCharts(visibleRows.map(r => r.ticker));
    }, [visibleRows]);

    if (loading) return <PremiumTableSkeleton T={T} rows={isCompact ? 6 : 8} isCompact={isCompact} />;
    if (!data.length) return <PremiumEmptyState T={T} minHeight={240} text="No volume shockers right now" />;

    const amber = T.isDark ? "#f59e0b" : "#b45309";
    const columns = [
        { key: "name", label: "Name", align: "left", sans: true, anchor: true, sortKey: "name",
          render: row => <NameCell T={T} name={row.name} ticker={row.ticker} size={28} nameFontSize={13.5} tickerFontSize={11.5} /> },
        { key: "ltp", label: "LTP", width: isCompact ? 82 : 116, sortKey: "close", render: row => fmt(row.close) },
        { key: "rv", label: "Rel Vol", width: isCompact ? 90 : 108, sortKey: "volume_ratio", title: "Volume vs 20-day average",
          render: row => {
              const vr = row.volume_ratio;
              if (vr == null) return EMPTY_VALUE;
              const tone = vr >= 10 ? (T.pos || "#0e7a53") : vr >= 5 ? amber : T.accent;
              return <MetricPill T={T} tone={tone} minWidth={56}>{Number(vr).toFixed(2)}x</MetricPill>;
          } },
    ];

    return (
        <div ref={wrapRef} style={{ position: "relative" }}>
            <PremiumDataTable
                T={T}
                columns={columns}
                rows={visibleRows}
                rowKey={r => `volume_shockers:${r.ticker}`}
                isCompact={isCompact}
                index={!isCompact}
                sortKey={sortKey}
                sortDir={sortDir}
                onSort={handleSort}
                rowProps={r => rowPreviewHandlers(r.ticker, r)}
                maxRows={maxRows}
                ariaLabel="Volume shockers"
            />
            <LoadMoreRowsButton T={T} visibleCount={visibleRows.length} totalCount={sorted.length} hasMore={hasMore} loading={loadingMore} onLoadMore={loadMoreRows} />
            {PreviewPopover}
        </div>
    );
});

// ─── RS LOGIN GATE ────────────────────────────────────────────────────────────

function RsLoginGate({ T, isLocked, onLogin, children }) {
    if (isLocked) {
        return (
            <div style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                padding: "48px 24px 40px",
                gap: 16,
                minHeight: 280,
            }}>
                <div style={{
                    width: 96,
                    height: 96,
                    borderRadius: "50%",
                    background: withAlpha(T.accent || "#2563eb", 0.10),
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    marginBottom: 4,
                }}>
                    <svg width="44" height="44" viewBox="0 0 24 24" fill="none">
                        <rect x="3" y="3" width="18" height="18" rx="3" stroke={T.accent || "#2563eb"} strokeWidth="1.8" fill={withAlpha(T.accent || "#2563eb", 0.12)} />
                        <line x1="3" y1="9" x2="21" y2="9" stroke={T.accent || "#2563eb"} strokeWidth="1.6" />
                        <line x1="9" y1="9" x2="9" y2="21" stroke={T.accent || "#2563eb"} strokeWidth="1.6" />
                        <circle cx="17" cy="17" r="4" fill={T.accent || "#2563eb"} />
                        <line x1="15.6" y1="17" x2="18.4" y2="17" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" />
                        <line x1="17" y1="15.6" x2="17" y2="18.4" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" />
                    </svg>
                </div>
                <div style={{ textAlign: "center", maxWidth: 280 }}>
                    <div style={{ fontSize: 15, fontWeight: 600, color: T.text, marginBottom: 8 }}>
                        Login to access RS Table
                    </div>
                    <div style={{ fontSize: 15, color: T.muted, lineHeight: 1.6 }}>
                        Login to view, filter, and analyse RS ratings across all sectors and industries.
                    </div>
                </div>
                <button
                    onClick={() => onLogin && onLogin()}
                    style={{
                        marginTop: 4,
                        padding: "11px 32px",
                        borderRadius: 999,
                        background: T.accent || "#2563eb",
                        color: "#fff",
                        border: "none",
                        fontSize: 15,
                        fontWeight: 600,
                        cursor: "pointer",
                        fontFamily: "inherit",
                        letterSpacing: "0.02em",
                        boxShadow: `0 4px 16px ${withAlpha(T.accent || "#2563eb", 0.28)}`,
                        transition: "opacity 0.15s ease",
                    }}
                    onMouseEnter={e => e.currentTarget.style.opacity = "0.88"}
                    onMouseLeave={e => e.currentTarget.style.opacity = "1"}
                >
                    Login
                </button>
            </div>
        );
    }
    return children;
}


// ─── PURE DATA HELPERS  (used both in useState initialisers and useEffect) ────
// Kept outside the component so they're stable references and can be called
// synchronously during the lazy-init phase of useState.

/** Returns true if a row should be excluded because it is an ETF. */
function isETF(r) {
    const etfRe = /etf/i;
    return etfRe.test(r.ticker || "") || etfRe.test(r.name || "");
}

/** Returns true if a row should be excluded because its ticker looks like a liquid fund (e.g. LIQUIDBEES, LIQID). */
function isLiquidFund(r) {
    const liquidRe = /liqu?id/i;
    return liquidRe.test(r.ticker || "");
}

// Number(x) ?? null is a no-op guard: Number(null) is 0 and Number(undefined)
// is NaN, and neither is nullish, so ?? never fires. That silently turned real
// DB nulls (e.g. no 52w high on record yet, unknown day-change) into a false
// 0 / 0.00 in the movers tables instead of the "—" empty state.
function numOrNull(v) {
    if (v === null || v === undefined || v === "") return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
}

/** Map a raw market_movers row into the shape the movers tables render. */
function mapMoverRow(p) {
    return {
        ticker: p.symbol,
        name: p.name || _nameMap.get(p.symbol) || null,
        ltp: Number(p.ltp) || 0,
        change_pct: numOrNull(p.pchange),
        high_52w: numOrNull(p.high_52w),
        low_52w: numOrNull(p.low_52w),
        dist_high: numOrNull(p.pct_from_high),
        dist_low: numOrNull(p.pct_from_low),
        dist_pct: numOrNull(p.pct_from_high),
        rank_gainer: p.rank_gainer,
        rank_loser: p.rank_loser,
        near_high: p.near_high,
        near_low: p.near_low,
    };
}

// Outlier / circuit-filter rules kept client-side per tab (gain > 50% or loss > 20%
// are excluded as data artifacts, not genuine moves). The row ordering itself now
// comes straight from the per-tab SQL query, not from client-side sorting.
const MOVERS_TAB_ROW_FILTERS = {
    gainers: r => r.change_pct == null || r.change_pct <= 50,
    losers: r => r.change_pct == null || r.change_pct >= -20,
    near_high: r => r.change_pct == null || (r.change_pct <= 50 && r.change_pct >= -20),
    near_low: r => r.change_pct == null || (r.change_pct <= 50 && r.change_pct >= -20),
};

/** Turn a page of raw rows from one movers tab's query into display-ready rows. */
function processMoversRows(tabKey, rawRows, allowedSet = getAllowedTickerSetSync()) {
    const rowFilter = MOVERS_TAB_ROW_FILTERS[tabKey] || (() => true);
    return (rawRows || [])
        .map(mapMoverRow)
        .filter(r => rowFilter(r) && !isETF(r) && !isLiquidFund(r) && isAllowedTicker(r.ticker, allowedSet))
        .map(r => {
            if (tabKey === "near_high") return { ...r, dist_pct: r.dist_high };
            if (tabKey === "near_low") return { ...r, dist_pct: r.dist_low };
            return r;
        });
}

/** Read a movers tab's first page straight from cache (for instant seed on mount). */
function seedMoversTabFromCache(tabKey) {
    const path = withPageParams(MOVERS_TAB_PATHS[tabKey], MOVERS_BATCH_SIZE, 0);
    const hit = cacheGet(path, MOVERS_TTL);
    const rawRows = hit ? hit.data || [] : null;
    return {
        rawRows,
        data: rawRows ? processMoversRows(tabKey, rawRows) : [],
        hasMore: (rawRows?.length || 0) >= MOVERS_BATCH_SIZE,
    };
}

// buildReturnsMap() (dedupe stock_returns by ticker) and enrichRsStocks()
// (join ticker_industry_rs + returns) used to live here. Both are now done in
// Postgres by the get_rs_stocks_enriched() RPC — see migration.sql. Removed
// rather than kept as dead code; restore from git history if you ever need
// to fall back to the client-side join.

// Call a Postgres function through PostgREST (Supabase's RPC endpoint), using
// the same sbFetch cache/SWR plumbing as regular table reads. Replaces the
// three raw-table fetches + client-side joins that used to live here — see
// migration.sql (get_rs_industry_summary / get_rs_stocks_by_industry /
// get_top_rs_stocks) for the backend side of this.
function rpcPath(fnName, params = {}) {
    const qs = Object.entries(params)
        .filter(([, v]) => v !== undefined && v !== null && v !== "")
        .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
        .join("&");
    return qs ? `rpc/${fnName}?${qs}` : `rpc/${fnName}`;
}

export async function warmStockDashboardCaches(userToken) {
    if (_stockDashboardWarmPromise) return _stockDashboardWarmPromise;

    const RS_SUMMARY_CACHE_KEY = "dashboard-rs-industry-summary-v1";
    const ALL_RS_STOCKS_CACHE_KEY = "dashboard-all-rs-stocks-v1";
    const RS_TTL = 60 * 60 * 1000;
    const ALL_RS_TTL = 10 * 60 * 1000;

    const headers = userToken ? userToken : null;

    _stockDashboardWarmPromise = (async () => {
        try {
            const allowedSetPromise = ensureAllowedTickerSet();
            // Warm the first page of each movers tab independently — each tab has its
            // own ordering (rank_gainer / rank_loser / pct_from_high / pct_from_low),
            // so there's no single shared batch to slice anymore.
            const moversTabEntries = Object.entries(MOVERS_TAB_PATHS);
            const moversTabPromises = moversTabEntries.map(([tabKey, path]) =>
                sbFetch(withPageParams(path, MOVERS_BATCH_SIZE, 0), headers, { ttl: MOVERS_TTL }).catch(() => null)
            );

            // These two RPCs replace ticker_industry_rs (x2) + stock_returns raw
            // fetches and all of buildReturnsMap/enrichRsStocks/industry-count math —
            // the join, dedup, and aggregation now happen in Postgres.
            const rsSummaryPromise = sbFetch(rpcPath("get_rs_industry_summary"), headers, { ttl: RS_TTL }).catch(() => []);
            const topRsPromise = sbFetch(rpcPath("get_top_rs_stocks"), headers, { ttl: ALL_RS_TTL }).catch(() => []);

            const [moversResults, rsSummary, topRsStocks] = await Promise.all([
                Promise.all(moversTabPromises),
                rsSummaryPromise,
                topRsPromise,
            ]);
            const allowedSet = await allowedSetPromise;

            moversTabEntries.forEach(([tabKey, path], idx) => {
                const rawRows = moversResults[idx];
                if (Array.isArray(rawRows) && rawRows.length > 0) {
                    cacheSet(withPageParams(path, MOVERS_BATCH_SIZE, 0), rawRows, MOVERS_TTL);
                }
            });

            if (Array.isArray(rsSummary) && rsSummary.length > 0) {
                persistentCacheSet(RS_SUMMARY_CACHE_KEY, rsSummary, RS_TTL);
            }

            if (Array.isArray(topRsStocks) && topRsStocks.length > 0) {
                // Allowed-ticker exclusion stays client-side until allowed_tickers is a
                // real table the RPC can filter on server-side (see migration.sql TODO).
                const enriched = topRsStocks
                    .filter(r => isAllowedTicker(r.ticker, allowedSet))
                    .map(r => ({ ...r, name: null }));
                persistentCacheSet(ALL_RS_STOCKS_CACHE_KEY, enriched, ALL_RS_TTL);
            }
        } catch (err) {
            console.warn("[StockDashboard warmup] failed:", err);
        } finally {
            _stockDashboardWarmPromise = null;
        }
    })();

    return _stockDashboardWarmPromise;
}

// ─── EXPLORE CARDS (LEARN · JOURNAL) ─────────────────────────────────────────
// Two promo tiles at the very bottom of the dashboard. Same visual language as the hero
// cards: hairline border, soft layered shadow, 2px accent bar, tracked-caps eyebrow, mono
// numerals. The whole card is the click target; the pill is the visual affordance.
function ExploreArrow({ size = 14 }) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M5 12h14" /><path d="M13 6l6 6-6 6" />
        </svg>
    );
}

// Layout is driven by a container query on each card's own width, not the viewport:
//   • ≥ 540px (desktop 2-up, tablet 1-up): split — copy on the left, sample visual on the right,
//     so the card is ~290px tall instead of ~590px.
//   • narrower (mobile): stacked, with the visual capped at a fixed height.
// Every visual fills whatever height it is given (no empty dead space), and hover / focus
// states live in CSS so the cards don't re-render on mouse movement.
const EXPLORE_CSS = `
.sd-xp{container-type:inline-size;display:flex;min-width:0;height:100%}
.sd-xp-card{position:relative;overflow:hidden;flex:1 1 auto;min-width:0;display:grid;grid-template-columns:minmax(0,1fr);gap:16px;padding:18px 18px 18px;border-radius:12px;cursor:pointer;outline:none;background:var(--xp-bg);border:1px solid var(--xp-border);box-shadow:var(--xp-shadow);color:var(--xp-text);transition:transform .24s cubic-bezier(.2,.8,.2,1),box-shadow .24s ease,border-color .24s ease}
.sd-xp-card::before{content:"";position:absolute;top:0;left:20px;right:20px;height:2px;border-radius:0 0 2px 2px;background:linear-gradient(90deg,var(--xp-tint),var(--xp-tint-0));opacity:.7;transition:opacity .24s ease;z-index:2}
.sd-xp-glow{position:absolute;top:-120px;left:-80px;width:340px;height:340px;border-radius:50%;pointer-events:none;background:radial-gradient(circle,var(--xp-glow) 0%,var(--xp-tint-0) 68%);opacity:.65;transition:opacity .3s ease}
.sd-xp-card>*:not(.sd-xp-glow){position:relative;z-index:1}
.sd-xp-card:hover{transform:translateY(-2px);border-color:var(--xp-border-hi);box-shadow:var(--xp-shadow-hi)}
.sd-xp-card:hover::before{opacity:1}
.sd-xp-card:hover .sd-xp-glow{opacity:1}
.sd-xp-card:focus-visible{border-color:var(--xp-border-hi);box-shadow:0 0 0 3px var(--xp-ring)}
.sd-xp-body{display:flex;flex-direction:column;min-width:0}
.sd-xp-title{margin-top:14px;font-size:18px;font-weight:600;letter-spacing:-.02em;line-height:1.25;color:var(--xp-text)}
.sd-xp-blurb{margin-top:8px;font-size:13px;line-height:1.55;color:var(--xp-sub);display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.sd-xp-chips{margin-top:14px;display:flex;flex-wrap:wrap;gap:6px;max-height:26px;overflow:hidden}
.sd-xp-foot{margin-top:auto;padding-top:16px;display:flex;align-items:center;gap:12px}
.sd-xp-cta{display:inline-flex;align-items:center;gap:8px;height:36px;padding:0 14px 0 16px;border-radius:999px;background:var(--xp-tint);color:var(--xp-on);font-size:13px;font-weight:600;white-space:nowrap;box-shadow:0 8px 18px -10px var(--xp-cta-shadow);transition:box-shadow .2s ease}
.sd-xp-cta-arrow{display:inline-flex;transition:transform .2s ease}
.sd-xp-card:hover .sd-xp-cta{box-shadow:0 10px 22px -8px var(--xp-cta-shadow)}
.sd-xp-card:hover .sd-xp-cta-arrow,.sd-xp-card:focus-visible .sd-xp-cta-arrow{transform:translateX(3px)}
.sd-xp-vis{display:flex;min-width:0;height:184px}
.sd-xp-panel{flex:1 1 auto;min-width:0;min-height:0;display:flex;flex-direction:column;padding:12px 14px;border-radius:10px;background:var(--xp-panel);border:1px solid var(--xp-border)}
.sd-xp-fill{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;margin-top:10px}
@container (min-width:540px){
  .sd-xp-card{grid-template-columns:minmax(0,1fr) minmax(0,1.05fr);gap:22px;padding:22px 22px 22px 24px;min-height:286px}
  .sd-xp-vis{height:auto}
  .sd-xp-title{font-size:20px}
  .sd-xp-blurb{font-size:13.5px}
}
@media (hover:none){.sd-xp-card:hover{transform:none;box-shadow:var(--xp-shadow);border-color:var(--xp-border)}.sd-xp-card:hover .sd-xp-cta-arrow{transform:none}}
@media (prefers-reduced-motion:reduce){.sd-xp-card,.sd-xp-card::before,.sd-xp-glow,.sd-xp-cta,.sd-xp-cta-arrow{transition:none}.sd-xp-card:hover{transform:none}}
`;

function ExplorePromoCard({ D, tint, eyebrow, icon, title, blurb, chips, cta, onOpen, children }) {
    const onTint = luminance(tint) > 0.4 ? "#0b1220" : "#ffffff";
    const vars = {
        "--xp-tint": tint,
        "--xp-tint-0": withAlpha(tint, 0),
        "--xp-glow": withAlpha(tint, D.isDark ? 0.16 : 0.08),
        "--xp-ring": withAlpha(tint, 0.26),
        "--xp-on": onTint,
        "--xp-cta-shadow": withAlpha(tint, 0.6),
        "--xp-bg": D.panelBg,
        "--xp-panel": D.isDark ? withAlpha("#94a3b8", 0.06) : "#f7f8fa",
        "--xp-text": D.text,
        "--xp-sub": D.subtext,
        "--xp-border": D.panelBorder,
        "--xp-border-hi": withAlpha(tint, D.isDark ? 0.5 : 0.32),
        "--xp-shadow": heroSurface(D).boxShadow,
        "--xp-shadow-hi": D.isDark ? "0 16px 36px rgba(0,0,0,0.42)" : `0 1px 2px rgba(15,23,42,0.04), 0 22px 40px -20px ${withAlpha(tint, 0.42)}`,
    };
    const open = () => onOpen && onOpen();
    return (
        <div className="sd-xp">
            <div
                className="sd-xp-card"
                role="link"
                tabIndex={0}
                aria-label={`${title}. ${cta}`}
                onClick={open}
                onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } }}
                style={{ ...vars, fontFamily: HERO_SANS }}
            >
                <div className="sd-xp-glow" aria-hidden="true" />

                <div className="sd-xp-body">
                    <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                        <span style={{
                            width: 32, height: 32, minWidth: 32, borderRadius: 9, display: "inline-flex", alignItems: "center", justifyContent: "center",
                            color: tint, background: withAlpha(tint, D.isDark ? 0.18 : 0.1), border: `1px solid ${withAlpha(tint, D.isDark ? 0.32 : 0.2)}`,
                        }}>{icon}</span>
                        <span style={{ fontSize: 11, color: D.muted, fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.12em", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{eyebrow}</span>
                    </div>
                    <div className="sd-xp-title">{title}</div>
                    <div className="sd-xp-blurb">{blurb}</div>
                    <div className="sd-xp-chips">
                        {chips.map(c => (
                            <span key={c} style={{
                                height: 24, display: "inline-flex", alignItems: "center", padding: "0 9px", borderRadius: 999,
                                fontSize: 11.5, fontWeight: 600, whiteSpace: "nowrap", color: D.subtext, background: D.softFill, border: `1px solid ${D.panelBorder}`,
                            }}>{c}</span>
                        ))}
                    </div>
                    <div className="sd-xp-foot">
                        <span className="sd-xp-cta">
                            {cta}
                            <span className="sd-xp-cta-arrow"><ExploreArrow size={13} /></span>
                        </span>
                    </div>
                </div>

                <div className="sd-xp-vis">{children}</div>
            </div>
        </div>
    );
}

// ── Sample visuals (static, no data fetch). Each fills the height it is given. ──
function PromoSampleTag({ D }) {
    return <span style={{ fontSize: 10, color: D.muted, fontWeight: 600, letterSpacing: "0.08em", textTransform: "uppercase", padding: "2px 7px", borderRadius: 999, border: `1px solid ${D.panelBorder}`, background: D.panelBg }}>Sample</span>;
}
function PromoPanelHead({ D, label, right }) {
    return (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, minWidth: 0 }}>
            <span style={{ fontSize: 10.5, color: D.muted, fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.12em", whiteSpace: "nowrap" }}>{label}</span>
            {right || <PromoSampleTag D={D} />}
        </div>
    );
}

// Learn: a vertical 4-step path that spreads evenly over the panel height.
function LearnPathVisual({ D, tint }) {
    const steps = [
        { label: "Basics", sub: "How markets and stocks work" },
        { label: "Statements", sub: "P&L, balance sheet, cash flow" },
        { label: "Ratios", sub: "Valuation and quality" },
        { label: "Stage analysis", sub: "Weinstein stages, CAN SLIM" },
    ];
    const onTint = luminance(tint) > 0.4 ? "#0b1220" : "#fff";
    return (
        <div className="sd-xp-panel">
            <PromoPanelHead D={D} label="Learning path" right={<span style={{ fontSize: 10.5, fontWeight: 600, color: tint, letterSpacing: "0.04em" }}>Start from zero</span>} />
            <div className="sd-xp-fill" style={{ justifyContent: "space-between" }}>
                {steps.map((s, i) => {
                    const first = i === 0;
                    const last = i === steps.length - 1;
                    return (
                        <div key={s.label} style={{ position: "relative", display: "flex", alignItems: "center", gap: 11, minWidth: 0, flex: last ? "0 0 auto" : "1 1 0", minHeight: 0 }}>
                            {!last && <span aria-hidden="true" style={{ position: "absolute", left: 10.25, top: 22, bottom: -2, width: 1.5, borderRadius: 2, background: first ? `linear-gradient(${tint}, ${withAlpha(D.muted, 0.28)})` : withAlpha(D.muted, 0.28) }} />}
                            <span style={{
                                alignSelf: "flex-start", width: 22, height: 22, minWidth: 22, borderRadius: "50%", display: "inline-flex", alignItems: "center", justifyContent: "center",
                                fontFamily: HERO_MONO, fontSize: 11, fontWeight: 600,
                                background: first ? tint : D.panelBg, color: first ? onTint : D.muted,
                                border: `1.5px solid ${first ? tint : withAlpha(D.muted, 0.38)}`,
                                boxShadow: first ? `0 0 0 4px ${withAlpha(tint, D.isDark ? 0.2 : 0.13)}` : "none",
                            }}>{i + 1}</span>
                            <span style={{ alignSelf: "flex-start", minWidth: 0, marginTop: 1 }}>
                                <span style={{ display: "block", fontSize: 12.5, fontWeight: 600, lineHeight: 1.25, color: first ? D.text : D.subtext }}>{s.label}</span>
                                <span style={{ display: "block", marginTop: 1, fontSize: 11.5, lineHeight: 1.3, color: D.muted, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{s.sub}</span>
                            </span>
                        </div>
                    );
                })}
            </div>
        </div>
    );
}

// Journal: illustrative equity curve (stretches to fill) + three stat tiles.
function JournalPreviewVisual({ D, tint }) {
    const line = "M0,62 C20,60 30,48 50,52 S80,58 100,44 S130,30 150,36 S185,46 205,28 S245,14 270,20 S290,10 300,8";
    const gid = "explore-journal-eq";
    const stats = [
        { label: "Win rate", value: "58%" },
        { label: "Expectancy", value: "+0.8R" },
        { label: "Net P&L", value: "+\u20B942.6K" },
    ];
    return (
        <div className="sd-xp-panel">
            <PromoPanelHead D={D} label="Equity curve" />
            <div className="sd-xp-fill">
                <div style={{ position: "relative", flex: "1 1 auto", minHeight: 56 }}>
                    <svg width="100%" height="100%" viewBox="0 0 300 80" preserveAspectRatio="none" aria-hidden="true" style={{ position: "absolute", inset: 0, display: "block", overflow: "visible" }}>
                        <defs>
                            <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
                                <stop offset="0%" stopColor={tint} stopOpacity={D.isDark ? 0.34 : 0.22} />
                                <stop offset="100%" stopColor={tint} stopOpacity="0" />
                            </linearGradient>
                        </defs>
                        <line x1="0" x2="300" y1="62" y2="62" stroke={D.muted} strokeOpacity="0.4" strokeDasharray="3 4" vectorEffect="non-scaling-stroke" />
                        <path d={`${line} L300,80 L0,80 Z`} fill={`url(#${gid})`} />
                        <path d={line} fill="none" stroke={tint} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
                    </svg>
                    <span aria-hidden="true" style={{ position: "absolute", right: -4, top: "10%", marginTop: -4, width: 8, height: 8, borderRadius: "50%", background: tint, boxShadow: `0 0 0 4px ${withAlpha(tint, 0.2)}` }} />
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 6, marginTop: 10 }}>
                    {stats.map(t => (
                        <div key={t.label} style={{ minWidth: 0, padding: "6px 8px", borderRadius: 8, background: D.panelBg, border: `1px solid ${D.panelBorder}` }}>
                            <div style={{ fontSize: 10, color: D.muted, fontWeight: 600, letterSpacing: "0.07em", textTransform: "uppercase", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{t.label}</div>
                            <div style={{ marginTop: 3, fontFamily: HERO_MONO, fontSize: 12.5, fontWeight: 600, color: D.text, letterSpacing: "-0.02em", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{t.value}</div>
                        </div>
                    ))}
                </div>
            </div>
        </div>
    );
}

// FII / DII: diverging daily net-flow bars (FII indigo, DII amber — same identity
// colours as the FII·DII module) over three 20-session read-outs.
function FiiDiiPreviewVisual({ D, tint }) {
    const fiiC = D.isDark ? "#818cf8" : "#4f46e5";
    const diiC = D.isDark ? "#fbbf24" : "#d97706";
    const posC = D.pos || "#0e7a53";
    const negC = D.neg || "#c23b3b";
    // ₹ '000 crore, oldest → newest (illustrative)
    const days = [[-2.1, 1.6], [-0.8, 1.1], [1.2, -0.4], [-3.0, 2.4], [-1.5, 1.9], [0.6, 0.9], [-2.4, 2.8], [-1.1, 1.7]];
    const max = 3.2;
    const stats = [
        { label: "FII \u00b7 20D", value: "\u221238.6K", tone: negC },
        { label: "DII \u00b7 20D", value: "+29.4K", tone: posC },
        { label: "DII cover", value: "76%", tone: D.text },
    ];
    const bar = (v, color, left, last) => {
        const h = `${(Math.abs(v) / max) * 50}%`;
        return (
            <span style={{
                position: "absolute", left, width: "38%", height: h, top: v >= 0 ? `calc(50% - ${h})` : "50%",
                borderRadius: v >= 0 ? "3px 3px 0 0" : "0 0 3px 3px",
                background: color, opacity: last ? 1 : 0.78,
            }} />
        );
    };
    return (
        <div className="sd-xp-panel">
            <PromoPanelHead D={D} label="Daily net flow" />
            <div className="sd-xp-fill">
                <div style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 10.5, fontWeight: 600, color: D.muted, letterSpacing: "0.04em" }}>
                    {[["FII", fiiC], ["DII", diiC]].map(([l, c]) => (
                        <span key={l} style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                            <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: 2, background: c }} />{l}
                        </span>
                    ))}
                    <span style={{ marginLeft: "auto", fontFamily: HERO_MONO, fontWeight: 500, letterSpacing: 0 }}>{"\u20B9 crore"}</span>
                </div>
                <div style={{ position: "relative", flex: "1 1 auto", minHeight: 60, marginTop: 6, display: "flex", gap: 6 }}>
                    <span aria-hidden="true" style={{ position: "absolute", left: 0, right: 0, top: "50%", height: 1, background: withAlpha(D.muted, 0.4) }} />
                    {days.map(([f, d], i) => (
                        <div key={i} aria-hidden="true" style={{ position: "relative", flex: "1 1 0", minWidth: 0 }}>
                            {bar(f, fiiC, "8%", i === days.length - 1)}
                            {bar(d, diiC, "54%", i === days.length - 1)}
                        </div>
                    ))}
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 6, marginTop: 10 }}>
                    {stats.map(t => (
                        <div key={t.label} style={{ minWidth: 0, padding: "6px 8px", borderRadius: 8, background: D.panelBg, border: `1px solid ${D.panelBorder}` }}>
                            <div style={{ fontSize: 10, color: D.muted, fontWeight: 600, letterSpacing: "0.07em", textTransform: "uppercase", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{t.label}</div>
                            <div style={{ marginTop: 3, fontFamily: HERO_MONO, fontSize: 12.5, fontWeight: 600, color: t.tone, letterSpacing: "-0.02em", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{t.value}</div>
                        </div>
                    ))}
                </div>
            </div>
        </div>
    );
}

// Big Investors: a sample quarter of stake changes. Holdings are labelled by industry,
// not by real investor or stock names, so nobody reads the sample as an actual trade.
function BigInvestorsPreviewVisual({ D, tint }) {
    const pos = D.pos || "#0e7a53";
    const neg = D.neg || "#c23b3b";
    const rows = [
        { act: "New", name: "Defence", from: 0, to: 1.8, c: tint },
        { act: "Added", name: "Chemicals", from: 2.1, to: 3.4, c: pos },
        { act: "Trimmed", name: "Textiles", from: 4.2, to: 2.9, c: neg },
    ];
    const max = 5;
    const stats = [
        { label: "Holdings", value: "24" },
        { label: "Value", value: "\u20B9940 Cr" },
        { label: "New buys", value: "3" },
    ];
    return (
        <div className="sd-xp-panel">
            <PromoPanelHead D={D} label="Stake changes" />
            <div className="sd-xp-fill" style={{ justifyContent: "space-between", gap: 5 }}>
                {rows.map(x => (
                    <div key={x.act} style={{ flex: "1 1 0", minHeight: 25, maxHeight: 46, display: "grid", gridTemplateColumns: "58px minmax(0,1fr) 36px 38px", alignItems: "center", gap: 7, padding: "0 10px 0 7px", borderRadius: 9, background: D.panelBg, border: `1px solid ${D.panelBorder}`, minWidth: 0 }}>
                        <span style={{ fontSize: 10.5, fontWeight: 600, textAlign: "center", color: x.c, background: withAlpha(x.c, D.isDark ? 0.18 : 0.1), borderRadius: 999, padding: "2px 0", whiteSpace: "nowrap" }}>{x.act}</span>
                        <span style={{ minWidth: 0, fontSize: 12.5, fontWeight: 600, color: D.text, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{x.name}</span>
                        {/* stake now (bar) against last quarter (tick) */}
                        <span aria-hidden="true" style={{ position: "relative", height: 4, borderRadius: 2, background: withAlpha(D.muted, D.isDark ? 0.3 : 0.22) }}>
                            <span style={{ display: "block", width: `${(x.to / max) * 100}%`, height: "100%", borderRadius: 2, background: x.c }} />
                            {x.from > 0 && <span style={{ position: "absolute", left: `${(x.from / max) * 100}%`, top: -3, width: 1.5, height: 10, borderRadius: 1, background: D.muted }} />}
                        </span>
                        <span style={{ fontFamily: HERO_MONO, fontSize: 11.5, fontWeight: 600, color: D.text, textAlign: "right", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{x.to.toFixed(1)}%</span>
                    </div>
                ))}
                <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 6, marginTop: 3 }}>
                    {stats.map(t => (
                        <div key={t.label} style={{ minWidth: 0, padding: "5px 8px", borderRadius: 8, background: D.panelBg, border: `1px solid ${D.panelBorder}` }}>
                            <div style={{ fontSize: 10, color: D.muted, fontWeight: 600, letterSpacing: "0.05em", textTransform: "uppercase", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{t.label}</div>
                            <div style={{ marginTop: 2, fontFamily: HERO_MONO, fontSize: 12, fontWeight: 600, color: D.text, letterSpacing: "-0.02em", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{t.value}</div>
                        </div>
                    ))}
                </div>
            </div>
        </div>
    );
}

// Watchlist: three saved lists with RS and stock count.
function WatchlistPreviewVisual({ D, tint }) {
    const lists = [
        { name: "Breakout ideas", n: 12, stage2: true, rs: 91 },
        { name: "Long-term holds", n: 8, stage2: true, rs: 84 },
        { name: "Earnings watch", n: 5, stage2: false, rs: 72 },
    ];
    return (
        <div className="sd-xp-panel">
            <PromoPanelHead D={D} label="Saved lists" />
            <div className="sd-xp-fill" style={{ justifyContent: "center", gap: 8 }}>
                {lists.map(l => (
                    <div key={l.name} style={{ flex: "1 1 0", maxHeight: 48, minHeight: 34, display: "flex", alignItems: "center", gap: 9, padding: "0 10px", borderRadius: 9, background: D.panelBg, border: `1px solid ${D.panelBorder}`, minWidth: 0 }}>
                        <span aria-hidden="true" title={l.stage2 ? "Stage 2" : "Stage 1"} style={{ width: 7, height: 7, minWidth: 7, borderRadius: "50%", background: l.stage2 ? (D.pos || "#0e7a53") : withAlpha(D.muted, 0.6) }} />
                        <span style={{ flex: 1, minWidth: 0, fontSize: 12.5, fontWeight: 600, color: D.text, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{l.name}</span>
                        <span style={{ fontFamily: HERO_MONO, fontSize: 10.5, fontWeight: 600, color: tint, background: withAlpha(tint, D.isDark ? 0.18 : 0.1), borderRadius: 6, padding: "2px 6px", whiteSpace: "nowrap" }}>RS {l.rs}</span>
                        <span style={{ fontFamily: HERO_MONO, fontSize: 12, fontWeight: 600, color: D.muted, minWidth: 18, textAlign: "right" }}>{l.n}</span>
                    </div>
                ))}
            </div>
        </div>
    );
}

// Announcements: a short feed of category pills over skeleton lines.
function AnnouncementsPreviewVisual({ D, tint }) {
    const rows = [
        { cat: "Results", t: "2h", w: "82%" },
        { cat: "Board meet", t: "4h", w: "64%" },
        { cat: "Dividend", t: "1d", w: "74%" },
        { cat: "Order win", t: "1d", w: "56%" },
    ];
    const bar = (w, a) => <div aria-hidden="true" style={{ height: 6, width: w, borderRadius: 4, background: withAlpha(D.muted, a) }} />;
    return (
        <div className="sd-xp-panel">
            <PromoPanelHead D={D} label="Latest filings" />
            <div className="sd-xp-fill" style={{ justifyContent: "space-between" }}>
                {rows.map((r, i) => (
                    <div key={r.cat} style={{ flex: "1 1 0", minHeight: 0, display: "flex", alignItems: "center", gap: 10, borderTop: i ? `1px dashed ${D.panelBorder}` : "none", minWidth: 0 }}>
                        <span style={{ flex: "0 0 84px", fontSize: 10.5, fontWeight: 600, textAlign: "center", color: tint, background: withAlpha(tint, D.isDark ? 0.18 : 0.1), border: `1px solid ${withAlpha(tint, D.isDark ? 0.32 : 0.2)}`, borderRadius: 999, padding: "3px 6px", whiteSpace: "nowrap" }}>{r.cat}</span>
                        <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 5 }}>{bar(r.w, 0.32)}{bar("42%", 0.18)}</div>
                        <span style={{ fontFamily: HERO_MONO, fontSize: 10.5, color: D.muted, fontWeight: 600 }}>{r.t}</span>
                    </div>
                ))}
            </div>
        </div>
    );
}

// Sector Rotation: a miniature relative rotation graph with four labelled quadrants.
function RotationPreviewVisual({ D, tint }) {
    const pos = D.pos || "#0e7a53";
    const neg = D.neg || "#c23b3b";
    const amber = "#d97706";
    const q = (x, y, c, label, anchor) => (
        <g key={label}>
            <rect x={x} y={y} width="150" height="75" fill={c} fillOpacity={D.isDark ? 0.12 : 0.08} />
            <text x={anchor === "end" ? x + 144 : x + 7} y={y === 0 ? 14 : y + 68} textAnchor={anchor} fontSize="9" fontWeight="600" letterSpacing="0.08em" fill={c} fillOpacity="0.9">{label}</text>
        </g>
    );
    const trails = [
        { d: "M196,50 C210,42 224,38 236,28", x: 236, y: 28, c: pos },
        { d: "M96,98 C90,84 88,70 98,56", x: 98, y: 56, c: tint },
        { d: "M206,70 C220,82 222,96 214,112", x: 214, y: 112, c: amber },
        { d: "M70,120 C56,114 50,106 52,96", x: 52, y: 96, c: neg },
    ];
    return (
        <div className="sd-xp-panel">
            <PromoPanelHead D={D} label="Relative rotation" />
            <div className="sd-xp-fill" style={{ borderRadius: 8, overflow: "hidden", border: `1px solid ${D.panelBorder}`, background: D.panelBg }}>
                <svg viewBox="0 0 300 150" width="100%" height="100%" preserveAspectRatio="none" style={{ display: "block", flex: "1 1 auto" }} aria-hidden="true">
                    {q(0, 0, tint, "IMPROVING", "start")}
                    {q(150, 0, pos, "LEADING", "end")}
                    {q(0, 75, neg, "LAGGING", "start")}
                    {q(150, 75, amber, "WEAKENING", "end")}
                    <line x1="150" x2="150" y1="0" y2="150" stroke={D.muted} strokeOpacity="0.35" vectorEffect="non-scaling-stroke" />
                    <line x1="0" x2="300" y1="75" y2="75" stroke={D.muted} strokeOpacity="0.35" vectorEffect="non-scaling-stroke" />
                    {trails.map((t, i) => (
                        <g key={i}>
                            <path d={t.d} fill="none" stroke={t.c} strokeWidth="1.8" strokeLinecap="round" strokeOpacity="0.6" strokeDasharray="1 4" vectorEffect="non-scaling-stroke" />
                            <circle cx={t.x} cy={t.y} r="5" fill={t.c} stroke={D.panelBg} strokeWidth="2" />
                        </g>
                    ))}
                </svg>
            </div>
        </div>
    );
}

// Technical Screens: the pattern screens as a tile grid that fills the panel.
function ScreensPreviewVisual({ D, tint }) {
    const names = ["Trend Template", "VCP", "High Tight Flag", "Tight Base", "50DMA Pullback", "RS Leaders"];
    return (
        <div className="sd-xp-panel">
            <PromoPanelHead D={D} label="Pattern screens" />
            <div className="sd-xp-fill" style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gridAutoRows: "1fr", gap: 6 }}>
                {names.map(n => (
                    <div key={n} style={{ display: "flex", alignItems: "center", gap: 7, padding: "0 9px", minHeight: 30, borderRadius: 8, background: D.panelBg, border: `1px solid ${D.panelBorder}`, minWidth: 0 }}>
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke={tint} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flex: "0 0 auto" }}><path d="M5 12l5 5L20 7" /></svg>
                        <span style={{ fontSize: 12, fontWeight: 600, color: D.text, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{n}</span>
                    </div>
                ))}
            </div>
        </div>
    );
}

// Fundamental Screener (FinEdge › Screens): a pre-built scanner with three filter rows,
// each showing a mini distribution with the passing range shaded, over its top matches.
function ScreenerPreviewVisual({ D, tint }) {
    const filters = [
        { label: "ROCE", rule: "> 20%", pass: "1,184", bars: [2, 4, 7, 11, 14, 12, 9, 7, 5, 4, 3, 2], from: 7 },
        { label: "Sales CAGR", rule: "> 15%", pass: "1,652", bars: [3, 5, 9, 13, 14, 11, 8, 6, 4, 3, 2, 1], from: 6 },
        { label: "Debt / Equity", rule: "< 0.5", pass: "2,310", bars: [14, 11, 8, 6, 5, 4, 3, 3, 2, 2, 1, 1], to: 4 },
    ];
    const rows = [
        { t: "BEL", s: 94 },
        { t: "TRENT", s: 88 },
        { t: "HAL", s: 83 },
    ];
    const max = 14;
    const dim = withAlpha(D.muted, D.isDark ? 0.3 : 0.24);
    return (
        <div className="sd-xp-panel">
            <PromoPanelHead D={D} label="Quality compounders" right={<span style={{ fontFamily: HERO_MONO, fontSize: 10.5, fontWeight: 600, color: tint }}>28 matches</span>} />
            <div className="sd-xp-fill" style={{ justifyContent: "space-between", gap: 6 }}>
                {filters.map(f => (
                    <div key={f.label} style={{ flex: "1 1 0", minHeight: 30, maxHeight: 44, display: "flex", alignItems: "center", gap: 9, padding: "0 10px", borderRadius: 9, background: D.panelBg, border: `1px solid ${D.panelBorder}`, minWidth: 0 }}>
                        <span style={{ flex: 1, minWidth: 0, fontSize: 12, fontWeight: 600, color: D.text, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                            {f.label} <span style={{ fontFamily: HERO_MONO, fontWeight: 600, color: tint }}>{f.rule}</span>
                        </span>
                        <span aria-hidden="true" style={{ display: "inline-flex", alignItems: "flex-end", gap: 1.5, height: 18, flex: "0 0 auto" }}>
                            {f.bars.map((b, i) => {
                                const on = f.from != null ? i >= f.from : i < f.to;
                                return <span key={i} style={{ width: 3, height: `${Math.max(12, (b / max) * 100)}%`, borderRadius: 1, background: on ? tint : dim }} />;
                            })}
                        </span>
                        <span style={{ fontFamily: HERO_MONO, fontSize: 10.5, fontWeight: 600, color: D.muted, minWidth: 38, textAlign: "right", whiteSpace: "nowrap" }}>{f.pass}</span>
                    </div>
                ))}
                <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 6, marginTop: 4 }}>
                    {rows.map(r => (
                        <div key={r.t} style={{ minWidth: 0, padding: "6px 8px", borderRadius: 8, background: D.panelBg, border: `1px solid ${D.panelBorder}` }}>
                            <div style={{ fontFamily: HERO_MONO, fontSize: 11, fontWeight: 600, color: D.text, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{r.t}</div>
                            <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 5 }}>
                                <span aria-hidden="true" style={{ flex: 1, height: 4, borderRadius: 2, background: dim, overflow: "hidden" }}>
                                    <span style={{ display: "block", width: `${r.s}%`, height: "100%", borderRadius: 2, background: D.pos || "#0e7a53" }} />
                                </span>
                                <span style={{ fontFamily: HERO_MONO, fontSize: 10.5, fontWeight: 600, color: D.muted }}>{r.s}</span>
                            </div>
                        </div>
                    ))}
                </div>
            </div>
        </div>
    );
}

// Industry Scan: four ranked industries with a strength bar, status dot and the top stock.
function IndustryScanVisual({ D, tint }) {
    const pos = D.pos || "#0e7a53";
    const amber = "#d97706";
    const rows = [
        { r: 1, name: "Aerospace & Defense", s: 92, q: pos, t: "HAL", d: 7 },
        { r: 2, name: "Capital Markets", s: 86, q: pos, t: "BSE", d: 3 },
        { r: 3, name: "Electrical Equipment", s: 81, q: amber, t: "CGPOWER", d: -1 },
        { r: 4, name: "Auto Components", s: 77, q: pos, t: "SONACOMS", d: 5 },
    ];
    return (
        <div className="sd-xp-panel">
            <PromoPanelHead D={D} label="Industry ranks" />
            <div className="sd-xp-fill" style={{ justifyContent: "space-between", gap: 6 }}>
                {rows.map(x => (
                    <div key={x.name} style={{ flex: "1 1 0", minHeight: 32, maxHeight: 46, display: "grid", gridTemplateColumns: "14px minmax(0,1fr) 44px auto", alignItems: "center", gap: 8, padding: "0 10px", borderRadius: 9, background: D.panelBg, border: `1px solid ${D.panelBorder}`, minWidth: 0 }}>
                        <span style={{ fontFamily: HERO_MONO, fontSize: 11.5, fontWeight: 600, color: x.r === 1 ? tint : D.muted, textAlign: "center" }}>{x.r}</span>
                        <span style={{ minWidth: 0, display: "flex", alignItems: "center", gap: 7 }}>
                            <span aria-hidden="true" style={{ width: 7, height: 7, minWidth: 7, borderRadius: "50%", background: x.q }} />
                            <span style={{ fontSize: 12.5, fontWeight: 600, color: D.text, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{x.name}</span>
                        </span>
                        <span style={{ display: "flex", alignItems: "center", gap: 4 }}>
                            <span aria-hidden="true" style={{ flex: 1, height: 4, borderRadius: 2, background: withAlpha(D.muted, D.isDark ? 0.3 : 0.22), overflow: "hidden" }}>
                                <span style={{ display: "block", width: `${x.s}%`, height: "100%", borderRadius: 2, background: tint }} />
                            </span>
                            <span style={{ fontFamily: HERO_MONO, fontSize: 11, fontWeight: 600, color: D.text }}>{x.s}</span>
                        </span>
                        <span style={{ fontFamily: HERO_MONO, fontSize: 10, fontWeight: 600, color: tint, background: withAlpha(tint, D.isDark ? 0.18 : 0.1), borderRadius: 6, padding: "2px 5px", whiteSpace: "nowrap" }}>{x.t}</span>
                    </div>
                ))}
            </div>
        </div>
    );
}

// Learn, Stock Screener, Journal, Big Investors, FII / DII Flows, Watchlist, Announcements, Sector Rotation and Technical Screens
// share one swipeable row (same carousel as the cards above): two per view on
// desktop with the next card peeking in, one per view on compact screens.
const ExploreCards = React.memo(function ExploreCards({ D, isCompact, onNavigate, userToken, onLogin }) {
    const learnTint = D.accent || "#1e3a5f";
    const journalTint = D.pos || "#0e7a53";
    const watchTint = D.isDark ? "#a78bfa" : "#6d28d9";
    const annTint = D.isDark ? "#fb923c" : "#c2410c";
    const rotTint = D.isDark ? "#22d3ee" : "#0e7490";
    const screenTint = D.isDark ? "#818cf8" : "#4338ca";
    const flowTint = D.isDark ? "#2dd4bf" : "#0f766e";
    const screenerTint = D.isDark ? "#e0b354" : "#96721f";
    const industryTint = D.isDark ? "#4ade80" : "#15803d";
    const investorTint = D.isDark ? "#f472b6" : "#be185d";
    const iconProps = { width: 18, height: 18, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true" };
    const items = useMemo(() => [
        {
            key: "learn",
            label: "Learn",
            node: (
                <ExplorePromoCard
                    D={D}
                    isCompact={isCompact}
                    tint={learnTint}
                    eyebrow="Learn"
                    icon={<svg {...iconProps}><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" /><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" /></svg>}
                    title="Learn to read the business and the chart"
                    blurb="Bite-sized lessons from financial statements to stage analysis and CAN SLIM, built for beginners."
                    chips={["P&L", "Balance sheet", "Cash flow", "Stage analysis", "CAN SLIM"]}
                    cta="Start learning"
                    onOpen={() => onNavigate && onNavigate("learn")}
                >
                    <LearnPathVisual D={D} tint={learnTint} />
                </ExplorePromoCard>
            ),
        },
        {
            key: "fundamental-screener",
            label: "Stock Screener",
            node: (
                <ExplorePromoCard
                    D={D}
                    isCompact={isCompact}
                    tint={screenerTint}
                    eyebrow="FinScreen · Fundamentals"
                    icon={<svg {...iconProps}><path d="M3 3v18h18" /><rect x="7" y="12" width="3" height="5" rx="0.5" /><rect x="12" y="8" width="3" height="9" rx="0.5" /><rect x="17" y="5" width="3" height="12" rx="0.5" /></svg>}
                    title="Find the next compounder"
                    blurb="Screen every NSE company on 120+ fundamentals, or start from 20 ready-made scanners."
                    chips={["Quality", "Growth", "Value", "Techno-Funda", "Forensic"]}
                    cta="Open Screener"
                    onOpen={() => onNavigate && onNavigate("financial", "screener")}
                >
                    <ScreenerPreviewVisual D={D} tint={screenerTint} />
                </ExplorePromoCard>
            ),
        },
        {
            key: "industry-scan",
            label: "Industry Scan",
            node: (
                <ExplorePromoCard
                    D={D}
                    isCompact={isCompact}
                    tint={industryTint}
                    eyebrow="Industry Scan"
                    icon={<svg {...iconProps}><path d="M4 20h16" /><rect x="5" y="11" width="3.5" height="9" rx="1" /><rect x="10.25" y="6" width="3.5" height="14" rx="1" /><rect x="15.5" y="13.5" width="3.5" height="6.5" rx="1" /></svg>}
                    title="Spot the industries leading the market"
                    blurb="Every NSE industry ranked on relative strength, trend breadth and earnings growth, with the stocks leading each one."
                    chips={["Industry ranks", "Stage 2 breadth", "Leaders", "Heatmap"]}
                    cta="Open Industry Scan"
                    onOpen={() => onNavigate && onNavigate("technical", "industries")}
                >
                    <IndustryScanVisual D={D} tint={industryTint} />
                </ExplorePromoCard>
            ),
        },
        {
            key: "sector-rotation",
            label: "Sector Rotation",
            node: (
                <ExplorePromoCard
                    D={D}
                    isCompact={isCompact}
                    tint={rotTint}
                    eyebrow="Sector RRG"
                    icon={<svg {...iconProps}><path d="M21 12a9 9 0 1 1-3-6.7" /><polyline points="21 3 21 9 15 9" /></svg>}
                    title="See where the money is moving"
                    blurb="A relative rotation graph of which sectors are leading, improving, weakening or lagging the market."
                    chips={["Leading", "Improving", "Weakening", "Lagging"]}
                    cta="Open Sector RRG"
                    onOpen={() => onNavigate && onNavigate("technical", "rotation")}
                >
                    <RotationPreviewVisual D={D} tint={rotTint} />
                </ExplorePromoCard>
            ),
        },
        {
            key: "journal",
            label: "Journal",
            node: (
                <ExplorePromoCard
                    D={D}
                    isCompact={isCompact}
                    tint={journalTint}
                    eyebrow="Journal"
                    icon={<svg {...iconProps}><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /></svg>}
                    title="Find your edge, one trade at a time"
                    blurb="Log every trade and see what really works: win rate, expectancy, FY capital gains, XIRR and dividends."
                    chips={["Trade log", "Analytics", "Capital gains", "Funds & XIRR", "Dividends"]}
                    cta="Open Journal"
                    onOpen={() => onNavigate && onNavigate("tradevault", "dashboard")}
                >
                    <JournalPreviewVisual D={D} tint={journalTint} />
                </ExplorePromoCard>
            ),
        },
        {
            key: "big-investors",
            label: "Big Investors",
            node: (
                <ExplorePromoCard
                    D={D}
                    isCompact={isCompact}
                    tint={investorTint}
                    eyebrow="Big Investors"
                    icon={<DashboardLensIcon type="investors" size={18} />}
                    title="See what the big investors are buying"
                    blurb="Portfolios of India's best-known investors, with what they bought, added, trimmed or sold each quarter."
                    chips={["Portfolios", "New buys", "Added", "Trimmed", "Exits"]}
                    cta="Open Big Investors"
                    onOpen={() => onNavigate && onNavigate(...BIG_INVESTORS_ROUTE)}
                >
                    <BigInvestorsPreviewVisual D={D} tint={investorTint} />
                </ExplorePromoCard>
            ),
        },
        {
            key: "fii-dii",
            label: "FII / DII Flows",
            node: (
                <ExplorePromoCard
                    D={D}
                    isCompact={isCompact}
                    tint={flowTint}
                    eyebrow="FII / DII Flows"
                    icon={<svg {...iconProps}><path d="M7 4v16" /><path d="M3 8l4-4 4 4" /><path d="M17 20V4" /><path d="M13 16l4 4 4-4" /></svg>}
                    title="Follow the institutional money"
                    blurb="Daily FII and DII cash flows with 20-day trends, a monthly flow map and FII positioning in index futures."
                    chips={["Daily net", "20D rolling", "Monthly map", "DII cover", "F&O positioning"]}
                    cta="Open Flow Desk"
                    onOpen={() => onNavigate && onNavigate("financial", "fiidii")}
                >
                    <FiiDiiPreviewVisual D={D} tint={flowTint} />
                </ExplorePromoCard>
            ),
        },
        {
            key: "watchlist",
            label: "Watchlist",
            node: (
                <ExplorePromoCard
                    D={D}
                    isCompact={isCompact}
                    tint={watchTint}
                    eyebrow="Watchlist"
                    icon={<svg {...iconProps}><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7z" /><circle cx="12" cy="12" r="3" /></svg>}
                    title="Keep every setup in one place"
                    blurb="Save the stocks you track into lists, with relative strength, stage, returns and volume side by side."
                    chips={["Saved lists", "RS rating", "Stage", "52W high", "Rel. volume"]}
                    cta="Open Watchlist"
                    onOpen={() => onNavigate && onNavigate("watchlist")}
                >
                    <WatchlistPreviewVisual D={D} tint={watchTint} />
                </ExplorePromoCard>
            ),
        },
        {
            key: "announcements",
            label: "Announcements",
            node: (
                <ExplorePromoCard
                    D={D}
                    isCompact={isCompact}
                    tint={annTint}
                    eyebrow="Announcements"
                    icon={<svg {...iconProps}><path d="M4 11v2a1 1 0 0 0 1 1h2l5 4V6L7 10H5a1 1 0 0 0-1 1z" /><path d="M16 9a4 4 0 0 1 0 6" /><path d="M18.5 6.5a8 8 0 0 1 0 11" /></svg>}
                    title="Never miss a filing"
                    blurb="NSE and BSE corporate filings as they land: results, board meetings, dividends and order wins."
                    chips={["Results", "Board meetings", "Dividends", "Orders", "Presentations"]}
                    cta="View announcements"
                    onOpen={() => onNavigate && onNavigate("financial", "announcements")}
                >
                    <AnnouncementsPreviewVisual D={D} tint={annTint} />
                </ExplorePromoCard>
            ),
        },
        {
            key: "technical-screens",
            label: "Technical Screens",
            node: (
                <ExplorePromoCard
                    D={D}
                    isCompact={isCompact}
                    tint={screenTint}
                    eyebrow="Technical Screens"
                    icon={<svg {...iconProps}><path d="M3 4h18l-7 8.5V19l-4 2v-8.5z" /></svg>}
                    title="Find leaders before the crowd"
                    blurb="Trend template and classic pattern screens that surface breakouts, tight bases and pullbacks in strong stocks."
                    chips={["Trend Template", "VCP", "High Tight Flag", "Tight Base", "Pullbacks"]}
                    cta="Open Screens"
                    onOpen={() => (userToken ? onNavigate && onNavigate("technical", "screens") : onLogin && onLogin())}
                >
                    <ScreensPreviewVisual D={D} tint={screenTint} />
                </ExplorePromoCard>
            ),
        },
    ], [D, isCompact, onNavigate, userToken, onLogin, learnTint, journalTint, flowTint, screenerTint, industryTint, investorTint, watchTint, annTint, rotTint, screenTint]);
    return (
        <div style={{ minWidth: 0, marginTop: isCompact ? 14 : 18 }}>
            <style>{EXPLORE_CSS}</style>
            <HeroDesktopCarousel
                D={D}
                items={items}
                cardMin={isCompact ? 300 : 540}
                maxPerView={isCompact ? 1 : 2}
                gap={isCompact ? 12 : 16}
                peek={isCompact ? 0.1 : 0.2}
                fadeBg={D.shellBg}
                ariaLabel="Learn, FinScreen, Industry Scan, Sector RRG, journal, Big Investors, FII / DII flows, watchlist, announcements and technical screens"
            />
        </div>
    );
});

export default function StockDashboard({ T, userToken, onLogin, onNavigate }) {
    const D = useMemo(() => buildDashboardTheme(T), [T]);
    const { isCompact, isTablet } = useViewportFlags();
    // â”€â”€â”€ STATE â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    const [error, setError] = useState(null);
    const [lastUpdated, setLastUpdated] = useState(null);

    // ── Cache-key constants (same paths used in sbFetch calls below) ──────────
    const MOVERS_TTL = 5 * 60 * 1000;

    // The RS>=85 dataset (industry-tagged, returns-joined) and the top-100
    // ranked list now come from Postgres RPCs (get_rs_stocks_enriched,
    // get_rs_industry_summary, get_top_rs_stocks — see migration.sql) instead
    // of three raw-table fetches joined client-side. RPC_RS_PATH etc. below
    // are just the PostgREST /rpc/<fn> cache keys for those calls.
    const RPC_RS_ENRICHED_PATH = "rpc/get_rs_stocks_enriched";
    const RPC_RS_SUMMARY_PATH = "rpc/get_rs_industry_summary";
    const RPC_TOP_RS_PATH = "rpc/get_top_rs_stocks";
    const BREADTH_LATEST_PATH = "market_breadth?exchange=eq.NSE&select=date,above_sma50,above_sma200,near_52w_high,near_52w_low&order=date.desc&limit=1";
    const RS_SUMMARY_CACHE_KEY = "dashboard-rs-industry-summary-v1";
    const ALL_RS_STOCKS_CACHE_KEY = "dashboard-all-rs-stocks-v1";
    const RS_TTL = 60 * 60 * 1000;
    const ALL_RS_TTL = 10 * 60 * 1000;

    // ── Market Movers – seed from cache so first paint is instant ────────────
    // Each tab (gainers / losers / near_high / near_low) has its own query, its own
    // cache entry, and — below — its own offset/hasMore/loading state, so tabs no
    // longer share one fetch and one pagination cursor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const _seedGainers = useMemo(() => seedMoversTabFromCache("gainers"), []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const _seedLosers = useMemo(() => seedMoversTabFromCache("losers"), []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const _seedNearHigh = useMemo(() => seedMoversTabFromCache("near_high"), []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const _seedNearLow = useMemo(() => seedMoversTabFromCache("near_low"), []);

    // Apply names from the global map at init – if map is warm (revisit), names appear instantly.
    const [gainers, setGainers] = useState(() => _seedGainers.data);
    const [losers, setLosers] = useState(() => _seedLosers.data);
    const [nearHigh, setNearHigh] = useState(() => _seedNearHigh.data);
    const [nearLow, setNearLow] = useState(() => _seedNearLow.data);

    const [gainersHasMore, setGainersHasMore] = useState(() => _seedGainers.hasMore);
    const [losersHasMore, setLosersHasMore] = useState(() => _seedLosers.hasMore);
    const [nearHighHasMore, setNearHighHasMore] = useState(() => _seedNearHigh.hasMore);
    const [nearLowHasMore, setNearLowHasMore] = useState(() => _seedNearLow.hasMore);

    const [loadingGainers, setLoadingGainers] = useState(() => !_seedGainers.rawRows);
    const [loadingLosers, setLoadingLosers] = useState(() => !_seedLosers.rawRows);
    const [loadingNearHigh, setLoadingNearHigh] = useState(() => !_seedNearHigh.rawRows);
    const [loadingNearLow, setLoadingNearLow] = useState(() => !_seedNearLow.rawRows);

    const [loadingMoreGainers, setLoadingMoreGainers] = useState(false);
    const [loadingMoreLosers, setLoadingMoreLosers] = useState(false);
    const [loadingMoreNearHigh, setLoadingMoreNearHigh] = useState(false);
    const [loadingMoreNearLow, setLoadingMoreNearLow] = useState(false);

    const gainersOffsetRef = useRef(_seedGainers.rawRows?.length || 0);
    const losersOffsetRef = useRef(_seedLosers.rawRows?.length || 0);
    const nearHighOffsetRef = useRef(_seedNearHigh.rawRows?.length || 0);
    const nearLowOffsetRef = useRef(_seedNearLow.rawRows?.length || 0);

    // Tracks whether each tab's first page has been fetched at least once this session.
    const gainersLoadedRef = useRef(!!_seedGainers.rawRows);
    const losersLoadedRef = useRef(!!_seedLosers.rawRows);
    const nearHighLoadedRef = useRef(!!_seedNearHigh.rawRows);
    const nearLowLoadedRef = useRef(!!_seedNearLow.rawRows);
    const [volumeShockers, setVolumeShockers] = useState(() => {
        // Seed from cache so the Volume Shockers tab renders instantly on revisit
        const VS_PATH = withPageParams(VOLUME_SHOCKERS_BASE_PATH, VOLUME_SHOCKERS_BATCH_SIZE, 0);
        const hit = cacheGet(VS_PATH, VOLUME_SHOCKERS_TTL);
        if (!hit || !Array.isArray(hit.data)) return [];
        const allowedSet = getAllowedTickerSetSync();
        return applyNamesFromMap(hit.data.map(r => ({
            ...r,
            name: _nameMap.get(r.ticker) || null,
            change_pct: r.open > 0 ? ((r.close - r.open) / r.open) * 100 : null,
        })).filter(r => !isETF(r) && isAllowedTicker(r.ticker, allowedSet)));
    });
    const [loadingVolumeShockers, setLoadingVolumeShockers] = useState(() => {
        const VS_PATH = withPageParams(VOLUME_SHOCKERS_BASE_PATH, VOLUME_SHOCKERS_BATCH_SIZE, 0);
        const hit = cacheGet(VS_PATH, VOLUME_SHOCKERS_TTL);
        return !(hit && Array.isArray(hit.data) && hit.data.length > 0);
    });
    const [volumeShockersHasMore, setVolumeShockersHasMore] = useState(() => {
        const VS_PATH = withPageParams(VOLUME_SHOCKERS_BASE_PATH, VOLUME_SHOCKERS_BATCH_SIZE, 0);
        const hit = cacheGet(VS_PATH, VOLUME_SHOCKERS_TTL);
        return !!(hit && Array.isArray(hit.data) && hit.data.length >= VOLUME_SHOCKERS_BATCH_SIZE);
    });
    const [loadingMoreVolumeShockers, setLoadingMoreVolumeShockers] = useState(false);

    const [breadthSnapshot, setBreadthSnapshot] = useState(() => {
        const hit = cacheGet(BREADTH_LATEST_PATH, MOVERS_TTL);
        return hit?.data?.[0] || null;
    });

    // ── FII / DII daily flow ─────────────────────────────────────────────────
    const FII_DII_PATH = "fii_dii_activity?select=date,fii_buy,fii_sell,fii_net,dii_buy,dii_sell,dii_net&order=date.desc&limit=10";
    const FII_DII_TTL = 30 * 60 * 1000;
    const [fiiDiiData, setFiiDiiData] = useState(() => {
        const hit = cacheGet(FII_DII_PATH, FII_DII_TTL);
        return hit?.data || [];
    });

    // ── Nifty 50 P/E (monthly) ────────────────────────────────────────────────
    const NIFTY_PE_PATH = "nifty50_pe?select=date,pe_ratio,close,updated_at&order=date.desc&limit=24";
    const NIFTY_PE_TTL = 60 * 60 * 1000;
    const [niftyPeData, setNiftyPeData] = useState(() => {
        const hit = cacheGet(NIFTY_PE_PATH, NIFTY_PE_TTL);
        return hit?.data || [];
    });

    // ── Macro indicators: USD/INR, Brent, DXY (yahoo_macro_daily) ────────────
    const macroPath = sym => `yahoo_macro_daily?select=observation_date,symbol,close_price,previous_close,change_value,change_percent&symbol=eq.${encodeURIComponent(sym)}&order=observation_date.desc&limit=${MACRO_MAX_ROWS}`;
    const MACRO_TTL = 30 * 60 * 1000;
    const [macroRows, setMacroRows] = useState(() => {
        const init = {};
        MACRO_SYMBOLS.forEach(sym => {
            const hit = cacheGet(macroPath(sym), MACRO_TTL);
            if (hit?.data) init[sym] = hit.data;
        });
        return init;
    });
    // ── Gold / Silver (precious_metal_prices) + US 10Y (us_treasury_yields) ──
    const [extraRows, setExtraRows] = useState(() => {
        const init = {};
        EXTRA_MACRO_FEEDS.forEach(f => {
            const hit = cacheGet(f.path, MACRO_TTL);
            if (hit?.data) init[f.key] = hit.data;
        });
        return init;
    });
    const macroSeries = useMemo(
        () => ({ ...buildMacroSeries(Object.values(macroRows).flat()), ...buildExtraMacroSeries(extraRows) }),
        [macroRows, extraRows]
    );
    const macroExtras = useMemo(() => buildMacroExtras(extraRows), [extraRows]);
    const [activeMoversTab, setActiveMoversTab] = useState("gainers");

    const volumeShockersOffsetRef = useRef(0);

    // ── RS stocks – seed from cache ──────────────────────────────────────────
    // get_rs_stocks_enriched() already returns an industry-tagged, returns-joined,
    // ETF-excluded RS>=85 list, so there's no client-side join/dedup left to do here.
    const _cachedRs = useMemo(() => {
        const hit = cacheGet(RPC_RS_ENRICHED_PATH, RS_TTL);
        return hit ? hit.data || [] : null;
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    const [rsStocks, setRsStocks] = useState(() => {
        if (!_cachedRs) return [];
        const allowedSet = getAllowedTickerSetSync();
        return _cachedRs.filter(r => isAllowedTicker(r.ticker, allowedSet));
    });
    const [loadingRs, setLoadingRs] = useState(() => !_cachedRs);
    const [industry, setIndustry] = useState("");

    // ── Top 100 RS stocks directly from indicators table ──────────────────────
    const [allRsStocks, setAllRsStocks] = useState(() => {
        const hit = persistentCacheGet(ALL_RS_STOCKS_CACHE_KEY, ALL_RS_TTL);
        if (!hit?.data?.length) return [];
        // Apply names from global map – instant on any revisit where bhav cache is warm
        return applyNamesFromMap(hit.data).filter(r => !isETF(r) && isAllowedTicker(r.ticker, getAllowedTickerSetSync()));
    });
    const [loadingAllRs, setLoadingAllRs] = useState(() => {
        const hit = persistentCacheGet(ALL_RS_STOCKS_CACHE_KEY, ALL_RS_TTL);
        return !hit?.data?.length;
    });
    // industries / industryTotals now derive from the already-aggregated
    // get_rs_industry_summary() result (industry, count, total, pct) instead of
    // a separate full-table TIRS_ALL_PATH fetch + client-side group-by.
    const _cachedRsSummary = (() => {
        const hit = persistentCacheGet(RS_SUMMARY_CACHE_KEY, RS_TTL);
        return hit?.data || [];
    })();
    const [industries, setIndustries] = useState(() =>
        [...new Set(_cachedRsSummary.map(r => r.industry).filter(Boolean))].sort()
    );
    const [loadingIndustries, setLoadingIndustries] = useState(() => !_cachedRsSummary.length);
    const [industryTotals, setIndustryTotals] = useState(() => {
        const m = new Map();
        _cachedRsSummary.forEach(r => {
            const key = normalizeIndustryKey(r.industry);
            if (key) m.set(key, r.total || r.count || 0);
        });
        return m;
    }); // total stocks per industry (all ratings) — comes straight from the RPC now
    const [cachedRsIndustrySummary, setCachedRsIndustrySummary] = useState(_cachedRsSummary);

    // RS Tab: "sector" | "all"
    const [activeRsTab, setActiveRsTab] = useState("sector");

    const prefetchRef = useRef(null);
    const stockReturnsMapRef = useRef(new Map()); // ticker -> {ret_3m, ret_6m, ret_12m}

    // ── Per-tab config: each Market Movers tab owns its query, its cache, its
    // offset, its hasMore flag, and its loading flags. Nothing here is shared
    // across tabs anymore, so paginating one tab can never affect another's data.
    const MOVERS_TAB_CONFIG = {
        gainers: {
            path: MOVERS_TAB_PATHS.gainers,
            setData: setGainers, offsetRef: gainersOffsetRef, loadedRef: gainersLoadedRef,
            hasMore: gainersHasMore, setHasMore: setGainersHasMore,
            loading: loadingGainers, setLoading: setLoadingGainers,
            loadingMore: loadingMoreGainers, setLoadingMore: setLoadingMoreGainers,
        },
        losers: {
            path: MOVERS_TAB_PATHS.losers,
            setData: setLosers, offsetRef: losersOffsetRef, loadedRef: losersLoadedRef,
            hasMore: losersHasMore, setHasMore: setLosersHasMore,
            loading: loadingLosers, setLoading: setLoadingLosers,
            loadingMore: loadingMoreLosers, setLoadingMore: setLoadingMoreLosers,
        },
        near_high: {
            path: MOVERS_TAB_PATHS.near_high,
            setData: setNearHigh, offsetRef: nearHighOffsetRef, loadedRef: nearHighLoadedRef,
            hasMore: nearHighHasMore, setHasMore: setNearHighHasMore,
            loading: loadingNearHigh, setLoading: setLoadingNearHigh,
            loadingMore: loadingMoreNearHigh, setLoadingMore: setLoadingMoreNearHigh,
        },
        near_low: {
            path: MOVERS_TAB_PATHS.near_low,
            setData: setNearLow, offsetRef: nearLowOffsetRef, loadedRef: nearLowLoadedRef,
            hasMore: nearLowHasMore, setHasMore: setNearLowHasMore,
            loading: loadingNearLow, setLoading: setLoadingNearLow,
            loadingMore: loadingMoreNearLow, setLoadingMore: setLoadingMoreNearLow,
        },
    };

    // Fetches page(s) for one movers tab. isLoadMore=false always starts at
    // offset 0 (used for the initial load and for cache revalidation);
    // isLoadMore=true continues from that tab's own offset.
    //
    // A single MOVERS_BATCH_SIZE page of raw rows can shrink well below that
    // once ETFs, liquid funds, and disallowed tickers are filtered out client-
    // side (processMoversRows) — e.g. a "gainers" page stuffed with ETFs could
    // leave only a handful of real stocks. Rather than surface that half-empty
    // page, keep pulling subsequent pages until we've collected at least
    // MOVERS_INITIAL_ROWS (initial load) / MOVERS_LOAD_MORE_ROWS (load more)
    // *filtered* rows, or the table genuinely runs out. Capped at 6 pages
    // (~120 raw rows) so a tab that's almost entirely filtered can't loop
    // forever on every load.
    const fetchMoversTabPage = async (tabKey, { isLoadMore = false, isCancelled = () => false } = {}) => {
        const cfg = MOVERS_TAB_CONFIG[tabKey];
        if (!cfg) return;
        if (isLoadMore) {
            if (cfg.loadingMore || !cfg.hasMore) return;
            cfg.setLoadingMore(true);
        } else if (!cfg.loadedRef.current) {
            // Only show the skeleton on a genuine first load for this tab (no
            // cached data yet). On every later call — including the mount-time
            // revalidation that runs even when cache seeding already painted
            // rows — skip flipping loading back to true, so the table doesn't
            // flash skeleton->data on every navigation to the page. Data still
            // updates seamlessly via cfg.setData() below/in applyFreshPage.
            cfg.setLoading(true);
        }
        try {
            const allowedSet = await ensureAllowedTickerSet();
            let offset = isLoadMore ? cfg.offsetRef.current : 0;
            const target = isLoadMore ? MOVERS_LOAD_MORE_ROWS : MOVERS_INITIAL_ROWS;

            const applyFreshPage = fresh => {
                if (isCancelled() || !Array.isArray(fresh)) return;
                const processed = processMoversRows(tabKey, fresh, allowedSet);
                cfg.setData(processed);
                cfg.offsetRef.current = fresh.length;
                cfg.setHasMore(fresh.length >= MOVERS_BATCH_SIZE);
                cfg.loadedRef.current = true;
                if (fresh[0]?.created_at) {
                    setLastUpdated(new Date(fresh[0].created_at).toLocaleString("en-IN", {
                        day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true,
                    }));
                }
            };

            let accumulated = [];
            let hasMoreRaw = true;
            let firstRawRows = null;
            let page = 0;
            while (accumulated.length < target && hasMoreRaw && page < 6) {
                const pagePath = withPageParams(cfg.path, MOVERS_BATCH_SIZE, offset);
                // Only the very first page participates in SWR background
                // revalidation (onStale) — matches the previous single-page
                // behavior for cache freshness without complicating the
                // backfill loop's later pages.
                const rawRows = page === 0
                    ? await sbFetch(pagePath, userToken, {
                        ttl: MOVERS_TTL,
                        onStale: isLoadMore ? undefined : applyFreshPage,
                    })
                    : await sbFetch(pagePath, userToken, { ttl: MOVERS_TTL });

                if (isCancelled() || !Array.isArray(rawRows)) break;
                if (page === 0) firstRawRows = rawRows;
                offset += rawRows.length;
                hasMoreRaw = rawRows.length >= MOVERS_BATCH_SIZE;
                accumulated = accumulated.concat(processMoversRows(tabKey, rawRows, allowedSet));
                page++;
            }

            if (isCancelled()) return;

            if (isLoadMore) {
                cfg.setData(prev => mergeUniqueByTicker(prev, accumulated));
            } else {
                cfg.setData(accumulated);
            }
            cfg.offsetRef.current = offset;
            cfg.setHasMore(hasMoreRaw);
            cfg.loadedRef.current = true;
            if (!isLoadMore && firstRawRows?.[0]?.created_at) {
                setLastUpdated(new Date(firstRawRows[0].created_at).toLocaleString("en-IN", {
                    day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true,
                }));
            }
        } catch (err) {
            if (!isCancelled()) {
                console.error(`Error fetching movers (${tabKey}):`, err);
                if (!isLoadMore) setError(`Failed to load market movers: ${err.message}`);
            }
        } finally {
            if (!isCancelled()) {
                if (isLoadMore) cfg.setLoadingMore(false);
                else cfg.setLoading(false);
            }
        }
    };

    // ─────────────────────────────────────────────────────────────────────────
    // FETCH MARKET MOVERS — first page of all four tabs, in parallel, each via
    // its own query. Cheap (MOVERS_BATCH_SIZE rows each) and keeps hero-level
    // gainer/loser counts accurate without loading the whole market_movers table.
    // ─────────────────────────────────────────────────────────────────────────
    useEffect(() => {
        let cancelled = false;
        setError(null);
        const fetchAllTabs = () => Promise.all(
            Object.keys(MOVERS_TAB_CONFIG).map(tabKey =>
                fetchMoversTabPage(tabKey, { isLoadMore: false, isCancelled: () => cancelled })
            )
        );
        fetchAllTabs();

        // Long-lived tabs never remount, so without this the effect above only
        // ever runs once and the UI is frozen on whatever was fetched at mount
        // — sbFetch's TTL is only checked when sbFetch is actually called again.
        // Re-invoke on the same cadence as MOVERS_TTL so a stale tab self-heals
        // once the DB's market_movers snapshot is recomputed, and also
        // revalidate whenever the tab regains focus/visibility (covers the
        // common case of a laptop sleeping/backgrounding past the interval).
        const intervalId = setInterval(fetchAllTabs, MOVERS_TTL);
        const onVisible = () => { if (document.visibilityState === "visible") fetchAllTabs(); };
        document.addEventListener("visibilitychange", onVisible);
        window.addEventListener("focus", onVisible);

        return () => {
            cancelled = true;
            clearInterval(intervalId);
            document.removeEventListener("visibilitychange", onVisible);
            window.removeEventListener("focus", onVisible);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [userToken]);

    // ─────────────────────────────────────────────────────────────────────────
    // FETCH VOLUME SHOCKERS
    // ─────────────────────────────────────────────────────────────────────────
    useEffect(() => {
        let cancelled = false;
        (async () => {
            try {
                const mapRow = r => ({
                    ...r,
                    name: _nameMap.get(r.ticker) || r.name || null,
                    change_pct: r.open > 0 ? ((r.close - r.open) / r.open) * 100 : null,
                });
                const allowedSet = await ensureAllowedTickerSet();
                const applyFilter = rows => (rows || []).map(mapRow).filter(r => !isETF(r) && isAllowedTicker(r.ticker, allowedSet));

                const enrichNames = async rows => {
                    try {
                        const allTickers = [...new Set((rows || []).map(r => r.ticker).filter(Boolean))];
                        const missingTickers = allTickers.filter(t => !_nameMap.has(t));
                        if (missingTickers.length) {
                            const nameRows = await batchFetchBhavNames(missingTickers, userToken);
                            if (nameRows.length && !cancelled) {
                                setVolumeShockers(prev => applyNamesFromMap(prev).filter(r => !isETF(r) && isAllowedTicker(r.ticker, allowedSet)));
                            }
                        }
                    } catch (nameErr) {
                        console.warn("Could not enrich volume shocker names from bhav_copy:", nameErr.message);
                    }
                };

                // A single VOLUME_SHOCKERS_BATCH_SIZE page can shrink well below
                // that once ETFs / disallowed tickers are filtered out — keep
                // pulling subsequent pages until we've collected at least
                // MOVERS_INITIAL_ROWS filtered rows, or the table runs out
                // (capped at 6 pages, matching the movers tabs' backfill).
                let offset = 0;
                let accumulatedRaw = [];
                let accumulatedFiltered = [];
                let hasMoreRaw = true;
                let page = 0;
                while (accumulatedFiltered.length < MOVERS_INITIAL_ROWS && hasMoreRaw && page < 6) {
                    const pagePath = withPageParams(VOLUME_SHOCKERS_BASE_PATH, VOLUME_SHOCKERS_BATCH_SIZE, offset);
                    // Only the very first page participates in SWR background
                    // revalidation (onStale), matching the previous single-page
                    // behavior for cache freshness.
                    const vsData = page === 0
                        ? await sbFetch(pagePath, userToken, {
                            ttl: VOLUME_SHOCKERS_TTL,
                            // Stale cache is returned instantly above, but this fires a
                            // background refetch and pushes the fresh DB rows into state
                            // once they land — otherwise a stale localStorage snapshot
                            // could be shown indefinitely even after the DB updates.
                            onStale: fresh => {
                                if (cancelled) return;
                                setVolumeShockers(applyFilter(fresh));
                                setVolumeShockersHasMore((fresh || []).length >= VOLUME_SHOCKERS_BATCH_SIZE);
                                volumeShockersOffsetRef.current = (fresh || []).length;
                                enrichNames(fresh);
                            },
                        })
                        : await sbFetch(pagePath, userToken, { ttl: VOLUME_SHOCKERS_TTL });

                    if (cancelled || !Array.isArray(vsData)) break;
                    accumulatedRaw = accumulatedRaw.concat(vsData);
                    accumulatedFiltered = accumulatedFiltered.concat(applyFilter(vsData));
                    offset += vsData.length;
                    hasMoreRaw = vsData.length >= VOLUME_SHOCKERS_BATCH_SIZE;
                    page++;
                }

                if (cancelled) return;
                setVolumeShockers(accumulatedFiltered);
                setVolumeShockersHasMore(hasMoreRaw);
                volumeShockersOffsetRef.current = offset;
                await enrichNames(accumulatedRaw);
            } catch (err) {
                if (!cancelled) console.error("Error fetching volume shockers:", err);
            } finally {
                if (!cancelled) setLoadingVolumeShockers(false);
            }
        })();
        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [userToken]);


    // â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€â"€
    useEffect(() => {
        (async () => {
            try {
                const rows = await sbFetch(BREADTH_LATEST_PATH, userToken, {
                    ttl: MOVERS_TTL,
                    onStale: fresh => setBreadthSnapshot(fresh?.[0] || null),
                });
                setBreadthSnapshot(rows?.[0] || null);
            } catch (err) {
                console.warn("Latest breadth snapshot fetch failed:", err);
            }
        })();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [userToken]);


    // ── FII / DII fetch ──────────────────────────────────────────────────────
    useEffect(() => {
        (async () => {
            try {
                const rows = await sbFetch(FII_DII_PATH, userToken, {
                    ttl: FII_DII_TTL,
                    onStale: fresh => setFiiDiiData(Array.isArray(fresh) ? fresh : []),
                });
                if (Array.isArray(rows)) setFiiDiiData(rows);
            } catch (err) {
                console.warn("FII/DII fetch failed:", err);
            }
        })();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [userToken]);

    // ── Nifty 50 P/E fetch ───────────────────────────────────────────────────
    useEffect(() => {
        let cancelled = false;
        const fetchNiftyPe = () => sbFetch(NIFTY_PE_PATH, userToken, {
            ttl: NIFTY_PE_TTL,
            onStale: fresh => { if (!cancelled && Array.isArray(fresh)) setNiftyPeData(fresh); },
        })
            .then(rows => { if (!cancelled && Array.isArray(rows)) setNiftyPeData(rows); })
            .catch(err => console.warn("Nifty 50 PE fetch failed:", err));

        fetchNiftyPe();

        // Long-lived app sessions (in particular the Android wrapped-webview build,
        // which is kept alive in the background rather than reloading the page the
        // way a PWA/browser tab tends to) never remount this component, so without
        // an interval + focus/visibility revalidation this effect only ever fires
        // once and the card is frozen on whatever was cached at first mount.
        const intervalId = setInterval(fetchNiftyPe, NIFTY_PE_TTL);
        const onVisible = () => { if (document.visibilityState === "visible") fetchNiftyPe(); };
        document.addEventListener("visibilitychange", onVisible);
        window.addEventListener("focus", onVisible);

        return () => {
            cancelled = true;
            clearInterval(intervalId);
            document.removeEventListener("visibilitychange", onVisible);
            window.removeEventListener("focus", onVisible);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [userToken]);
    // ── Macro indicators fetch (daily data; revalidate on focus / visibility) ──
    useEffect(() => {
        let cancelled = false;
        const fetchMacro = () => Promise.all(MACRO_SYMBOLS.map(sym => sbFetch(macroPath(sym), userToken, {
            ttl: MACRO_TTL,
            onStale: fresh => { if (!cancelled && Array.isArray(fresh)) setMacroRows(prev => ({ ...prev, [sym]: fresh })); },
        })
            .then(rows => { if (!cancelled && Array.isArray(rows)) setMacroRows(prev => ({ ...prev, [sym]: rows })); })
            .catch(err => console.warn("Macro indicators fetch failed:", sym, err))));

        fetchMacro();
        const intervalId = setInterval(fetchMacro, MACRO_TTL);
        const onVisible = () => { if (document.visibilityState === "visible") fetchMacro(); };
        document.addEventListener("visibilitychange", onVisible);
        window.addEventListener("focus", onVisible);
        return () => {
            cancelled = true;
            clearInterval(intervalId);
            document.removeEventListener("visibilitychange", onVisible);
            window.removeEventListener("focus", onVisible);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [userToken]);

    // ── Gold / Silver / US yields fetch (daily data; same cadence as macro) ───
    useEffect(() => {
        let cancelled = false;
        const fetchExtra = () => Promise.all(EXTRA_MACRO_FEEDS.map(f => sbFetch(f.path, userToken, {
            ttl: MACRO_TTL,
            onStale: fresh => { if (!cancelled && Array.isArray(fresh)) setExtraRows(prev => ({ ...prev, [f.key]: fresh })); },
        })
            .then(rows => { if (!cancelled && Array.isArray(rows)) setExtraRows(prev => ({ ...prev, [f.key]: rows })); })
            .catch(err => console.warn("Metals/yields fetch failed:", f.key, err))));

        fetchExtra();
        const intervalId = setInterval(fetchExtra, MACRO_TTL);
        const onVisible = () => { if (document.visibilityState === "visible") fetchExtra(); };
        document.addEventListener("visibilitychange", onVisible);
        window.addEventListener("focus", onVisible);
        return () => {
            cancelled = true;
            clearInterval(intervalId);
            document.removeEventListener("visibilitychange", onVisible);
            window.removeEventListener("focus", onVisible);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [userToken]);

    // ── RS data — now backed by Postgres RPCs (see migration.sql) ─────────────
    // get_rs_stocks_enriched() and get_rs_industry_summary() replace the old
    // TIRS_RS85_PATH + TIRS_ALL_PATH + RETURNS_PATH raw fetches and all of
    // buildReturnsMap/enrichRsStocks/the per-industry count-inside-map logic.
    // get_top_rs_stocks() replaces the indicators+returns join+rank assignment
    // that used to happen here for allRsStocks.
    useEffect(() => {
        let allowedSet = getAllowedTickerSetSync();

        function applyRsData(enrichedRows, summaryRows) {
            const filtered = (enrichedRows || []).filter(r => isAllowedTicker(r.ticker, allowedSet));
            setRsStocks(filtered);

            const returnsMap = new Map();
            filtered.forEach(r => returnsMap.set(r.ticker, { ret_3m: r.ret_3m, ret_6m: r.ret_6m, ret_12m: r.ret_12m }));
            stockReturnsMapRef.current = returnsMap;

            const uniqueInds = [...new Set(filtered.map(r => r.industry).filter(Boolean))].sort();
            setIndustries(uniqueInds);
            setLoadingIndustries(false);

            if (Array.isArray(summaryRows) && summaryRows.length) {
                setCachedRsIndustrySummary(summaryRows);
                persistentCacheSet(RS_SUMMARY_CACHE_KEY, summaryRows, RS_TTL);

                const totalsMap = new Map();
                summaryRows.forEach(r => {
                    const key = normalizeIndustryKey(r.industry);
                    if (key) totalsMap.set(key, r.total || r.count || 0);
                });
                setIndustryTotals(totalsMap);
            }
        }

        (async () => {
            // loadingRs / loadingIndustries are false when cache was available at mount.
            setError(null);
            try {
                allowedSet = await ensureAllowedTickerSet();

                const [enrichedRows, summaryRows] = await Promise.all([
                    sbFetch(RPC_RS_ENRICHED_PATH, userToken, {
                        ttl: RS_TTL,
                        onStale: fresh => applyRsData(fresh, cachedRsIndustrySummary),
                    }),
                    sbFetch(RPC_RS_SUMMARY_PATH, userToken, {
                        ttl: RS_TTL,
                        onStale: fresh => applyRsData(_cachedRs, fresh),
                    }),
                ]);
                applyRsData(enrichedRows, summaryRows);
                setLoadingRs(false);

                // ── Top 100 RS stocks — now one RPC call, joined+ranked server-side ──
                const buildAllRsStocks = topRows =>
                    (topRows || []).map(r => ({ ...r, name: _nameMap.get(r.ticker) || null }));

                const topRsRows = await sbFetch(RPC_TOP_RS_PATH, userToken, {
                    ttl: ALL_RS_TTL,
                    onStale: fresh => {
                        const enriched = buildAllRsStocks(fresh).filter(r => isAllowedTicker(r.ticker, allowedSet));
                        setAllRsStocks(enriched);
                        persistentCacheSet(ALL_RS_STOCKS_CACHE_KEY, enriched, ALL_RS_TTL);
                    },
                });

                const enriched = buildAllRsStocks(topRsRows).filter(r => isAllowedTicker(r.ticker, allowedSet));
                setAllRsStocks(enriched);
                persistentCacheSet(ALL_RS_STOCKS_CACHE_KEY, enriched, ALL_RS_TTL);

                // ── Enrich allRsStocks with names (only missing tickers) ──────
                try {
                    const allTickers = (topRsRows || []).map(r => r.ticker).filter(Boolean);
                    const missingTickers = [...new Set(allTickers)].filter(t => !_nameMap.has(t));
                    if (missingTickers.length) {
                        const nameRows = await batchFetchBhavNames(missingTickers, userToken);
                        if (nameRows.length) {
                            // _updateNameMap already called inside batchFetchBhavNames
                            setAllRsStocks(prev => applyNamesFromMap(prev).filter(r => isAllowedTicker(r.ticker, allowedSet)));
                        }
                    }
                } catch (nameErr) {
                    console.warn("Could not enrich allRsStocks names:", nameErr.message);
                }
            } catch (err) {
                console.error("Error fetching RS stocks:", err);
                setError(`Failed to load RS stocks: ${err.message}`);
            } finally {
                setLoadingRs(false);
                setLoadingAllRs(false);
            }
        })();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [userToken]);




    // â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    // PREFETCH adjacent industries
    // â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    useEffect(() => {
        if (!industry || !industries.length) return;
        if (prefetchRef.current) clearTimeout(prefetchRef.current);
        prefetchRef.current = setTimeout(() => {
            const idx = industries.indexOf(industry);
            [industries[idx - 1], industries[idx + 1]].filter(Boolean).forEach(ind => {
                sbFetch(`company_financials?select=ticker,name&industry=eq.${encodeURIComponent(ind)}`, userToken, { ttl: 10 * 60 * 1000 }).catch(() => { });
            });
        }, 800);
        return () => clearTimeout(prefetchRef.current);
    }, [industry, industries, userToken]);


    // ────────────────────────────────────────────────────────────────────────────
    // LAZY LOAD company names when user drills into an industry
    // (returns are already populated at startup from the full stock_returns fetch)
    // ────────────────────────────────────────────────────────────────────────────
    useEffect(() => {
        if (!industry) return;
        (async () => {
            try {
                const compData = await sbFetch(
                    `company_financials?select=ticker,name&industry=eq.${encodeURIComponent(industry)}`,
                    userToken, { ttl: 10 * 60 * 1000 }
                );
                const nameMap = new Map(compData.map(c => [c.ticker, c.name]));
                setRsStocks(prev => prev.map(row => {
                    if (normalizeIndustryKey(row.industry) !== normalizeIndustryKey(industry)) return row;
                    return { ...row, name: nameMap.get(row.ticker) || row.name };
                }));
            } catch (e) {
                console.error("Error fetching industry names:", e);
            }
        })();
    }, [industry, userToken]);
    // â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    // RENDER
    // â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    const currentMoversData = {
        gainers: gainers,
        losers: losers,
        near_high: nearHigh,
        near_low: nearLow,
        volume_shockers: volumeShockers,
    }[activeMoversTab] || [];

    // These reflect whichever movers tab is currently active, sourced from that
    // tab's own independent state (see MOVERS_TAB_CONFIG above).
    const activeMoversTabCfg = MOVERS_TAB_CONFIG[activeMoversTab];
    const loadingMovers = activeMoversTabCfg?.loading ?? false;
    const moversHasMore = activeMoversTabCfg?.hasMore ?? false;
    const loadingMoreMovers = activeMoversTabCfg?.loadingMore ?? false;

    // A tab that hasn't fetched its first page yet (e.g. lazily revisited after
    // an error) gets one; otherwise this just pages that tab forward.
    const loadMoreMovers = async () => {
        if (!activeMoversTabCfg) return;
        if (!activeMoversTabCfg.loadedRef.current) {
            await fetchMoversTabPage(activeMoversTab, { isLoadMore: false });
        } else {
            await fetchMoversTabPage(activeMoversTab, { isLoadMore: true });
        }
    };

    const loadMoreVolumeShockers = async () => {
        if (loadingMoreVolumeShockers || !volumeShockersHasMore) return;
        setLoadingMoreVolumeShockers(true);
        try {
            const allowedSet = await ensureAllowedTickerSet();
            const applyFilter = rows => (rows || []).map(r => ({
                ...r,
                name: _nameMap.get(r.ticker) || r.name || null,
                change_pct: r.open > 0 ? ((r.close - r.open) / r.open) * 100 : null,
            })).filter(r => !isETF(r) && isAllowedTicker(r.ticker, allowedSet));

            // Same backfill logic as the initial load: an ETF/disallowed-heavy
            // raw page can leave far fewer than MOVERS_LOAD_MORE_ROWS filtered
            // rows, so keep paging until we've added a full batch or the table
            // runs out (capped at 6 pages).
            let offset = volumeShockersOffsetRef.current;
            let accumulatedRaw = [];
            let accumulatedFiltered = [];
            let hasMoreRaw = true;
            let page = 0;
            while (accumulatedFiltered.length < MOVERS_LOAD_MORE_ROWS && hasMoreRaw && page < 6) {
                const pagePath = withPageParams(VOLUME_SHOCKERS_BASE_PATH, VOLUME_SHOCKERS_BATCH_SIZE, offset);
                const batch = await sbFetch(pagePath, userToken, { ttl: VOLUME_SHOCKERS_TTL });
                if (!Array.isArray(batch) || batch.length === 0) { hasMoreRaw = false; break; }
                accumulatedRaw = accumulatedRaw.concat(batch);
                accumulatedFiltered = accumulatedFiltered.concat(applyFilter(batch));
                offset += batch.length;
                hasMoreRaw = batch.length >= VOLUME_SHOCKERS_BATCH_SIZE;
                page++;
            }

            if (accumulatedRaw.length === 0) {
                setVolumeShockersHasMore(false);
                return;
            }

            setVolumeShockers(prev => mergeUniqueByTicker(prev, accumulatedFiltered));
            volumeShockersOffsetRef.current = offset;
            setVolumeShockersHasMore(hasMoreRaw);

            try {
                const allTickers = [...new Set(accumulatedRaw.map(r => r.ticker).filter(Boolean))];
                const missingTickers = allTickers.filter(t => !_nameMap.has(t));
                if (missingTickers.length) {
                    await batchFetchBhavNames(missingTickers, userToken);
                    setVolumeShockers(prev => applyNamesFromMap(prev).filter(r => !isETF(r) && isAllowedTicker(r.ticker, allowedSet)));
                }
            } catch (nameErr) {
                console.warn("Could not enrich additional volume shocker names from bhav_copy:", nameErr.message);
            }
        } catch (err) {
            console.error("Error loading more volume shockers:", err);
        } finally {
            setLoadingMoreVolumeShockers(false);
        }
    };

    const rsIndustrySummary = useMemo(() => {
        if (!rsStocks.length && cachedRsIndustrySummary.length) {
            return cachedRsIndustrySummary;
        }
        const counts = new Map();
        const labels = new Map();

        rsStocks.forEach(row => {
            const key = normalizeIndustryKey(row.industry);
            if (!key) return;

            labels.set(key, normalizeIndustryName(row.industry));
            counts.set(key, (counts.get(key) || 0) + 1);
        });

        return [...counts.entries()]
            .map(([industryKey, count]) => {
                const total = industryTotals.get(industryKey) || 0;
                const safeTotal = total > 0 ? total : count;
                const pct = safeTotal > 0 ? (count / safeTotal) * 100 : 0;
                return {
                    industry: labels.get(industryKey) || industryKey,
                    count,
                    total: safeTotal,
                    pct,
                };
            })
            .sort((a, b) => (b.count || 0) - (a.count || 0) || a.industry.localeCompare(b.industry));
    }, [rsStocks, industryTotals]);

    const rsIndustryStocks = useMemo(() => {
        return industry
            ? rsStocks
                .filter(row => normalizeIndustryKey(row.industry) === normalizeIndustryKey(industry))
                .sort((a, b) => (Number(b.rs_rating) || 0) - (Number(a.rs_rating) || 0) || (a.ticker || "").localeCompare(b.ticker || ""))
            : [];
    }, [industry, rsStocks]);

    // Top 100 stocks by rs_rating — fetched directly from indicators table (same as DB query)
    // allRsStocks is populated via ALL_RS_PATH fetch, NOT derived from rsStocks (which is RS>85 only)
    const allHighRsStocks = allRsStocks;

    return (
        <div className={`stock-dashboard-shell ${D.isDark ? "is-dark" : "is-light"} ${isCompact ? "is-compact" : ""}`} style={{
            // minWidth: 0 is the fix here: this shell is itself a flex item (flex: 1)
            // in the outer page layout (sidebar + content row). Without it, the
            // default min-width: auto on a flex item means the shell can't shrink
            // below its content's intrinsic width — so a wide table anywhere inside
            // pushes the whole shell (and with it the page/header) wider than the
            // viewport, and the browser scrolls the entire page horizontally instead
            // of the swipe being caught by the table's own internal overflowX: auto.
            flex: 1, minWidth: 0, minHeight: 0,
            overflowY: "auto", overflowX: "hidden",
            background: D.shellBg, padding: isCompact ? "12px 10px 24px" : "20px 20px 32px",
            fontFamily: "'IBM Plex Sans', 'Segoe UI', sans-serif",
            animation: "sdFadeIn 0.3s ease",
        }}>

            {/* â”€â”€ ERROR BANNER â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */}
            <div style={{ width: "100%", maxWidth: 1400, margin: "0 auto" }}>
                {error && (
                    <div style={{
                        display: "flex", alignItems: "flex-start", gap: 10,
                        padding: "12px 16px", marginBottom: 16, borderRadius: 10,
                        background: D.negSoft,
                        border: `1px solid ${withAlpha(D.neg || "#ef4444", 0.22)}`,
                        fontSize: 15, color: D.negText || D.neg,
                        boxShadow: D.shadowMd,
                    }}>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
                            style={{ flexShrink: 0, marginTop: 1 }}>
                            <circle cx="12" cy="12" r="10" />
                            <line x1="12" y1="8" x2="12" y2="12" />
                            <line x1="12" y1="16" x2="12.01" y2="16" />
                        </svg>
                        <span style={{ flex: 1 }}>{String(error || "")}</span>
                        <button onClick={() => setError(null)} style={{
                            background: "none", border: "none", cursor: "pointer",
                            color: "inherit", fontSize: 20, lineHeight: 1, padding: 0,
                        }}>x</button>
                    </div>
                )}

                <PremiumDashboardHero
                    D={D}
                    isCompact={isCompact}
                    breadthSnapshot={breadthSnapshot}
                    gainers={gainers}
                    losers={losers}
                    allHighRsStocks={allHighRsStocks}
                    fiiDiiData={fiiDiiData}
                    niftyPeData={niftyPeData}
                    macroSeries={macroSeries}
                    macroExtras={macroExtras}
                    onNavigate={onNavigate}
                    userToken={userToken}
                    onLogin={onLogin}
                />

                {/* ── MARKET OVERVIEW (Index Cards) — full width, horizontally scrollable ── */}
                <MarketOverview T={D} userToken={userToken} isCompact={isCompact} isTablet={isTablet} style={{ marginBottom: 18 }} />

                <LeadershipPanel D={D} isCompact={isCompact}>
                {/* ── MARKET MOVERS + SECTOR ROTATION — two halves, single row ── */}
                <div style={{
                    display: "grid",
                    gridTemplateColumns: isCompact ? "minmax(0, 1fr)" : "minmax(0, 1fr) minmax(0, 1fr)",
                    gap: 18,
                    alignItems: "stretch",
                    minWidth: 0,
                }}>
                    {/* Market Movers */}
                    <SectionCard T={D} style={{ marginBottom: 0, minWidth: 0 }}>
                        <CardHeader
                            T={D}
                            icon="movers"
                            title="Market Movers"
                            count={currentMoversData.length}
                            subtitle="Biggest moves and volume spikes on NSE"
                        />
                        <TabBar T={D} style={{ marginBottom: 16, flexWrap: "wrap" }}>
                            <TabButton T={D} active={activeMoversTab === "gainers"} label={isCompact ? "Gainers" : "Top Gainers"} count={gainers.length} onClick={() => setActiveMoversTab("gainers")} hideCount={isCompact} />
                            <TabButton T={D} active={activeMoversTab === "losers"} label={isCompact ? "Losers" : "Top Losers"} count={losers.length} onClick={() => setActiveMoversTab("losers")} hideCount={isCompact} />
                            {/*<TabButton T={D} active={activeMoversTab === "near_high"} label={isCompact ? "52W High" : "Near 52W High"} count={nearHigh.length} onClick={() => setActiveMoversTab("near_high")} hideCount={isCompact} />*/}
                            {/*<TabButton T={D} active={activeMoversTab === "near_low"} label={isCompact ? "52W Low" : "Near 52W Low"} count={nearLow.length} onClick={() => setActiveMoversTab("near_low")} hideCount={isCompact} />*/}
                            <TabButton T={D} active={activeMoversTab === "volume_shockers"} label={isCompact ? "Vol Shockers" : "Volume Shockers"} count={volumeShockers.length} onClick={() => setActiveMoversTab("volume_shockers")} hideCount={isCompact} />
                        </TabBar>
        {activeMoversTab === "volume_shockers"
            ? <VolumeShockersTable key="volume_shockers" T={D} data={volumeShockers} loading={loadingVolumeShockers} isCompact={isCompact} maxRows={isCompact ? MOVERS_VISIBLE_ROWS_COMPACT : MOVERS_VISIBLE_ROWS} hasMore={volumeShockersHasMore} loadingMore={loadingMoreVolumeShockers} onLoadMore={loadMoreVolumeShockers} />
            : <MoversTable T={D} data={currentMoversData} loading={loadingMovers} type={activeMoversTab} isCompact={isCompact} maxRows={isCompact ? MOVERS_VISIBLE_ROWS_COMPACT : MOVERS_VISIBLE_ROWS} hasMore={moversHasMore} loadingMore={loadingMoreMovers} onLoadMore={loadMoreMovers} />
        }
                    </SectionCard>

                    {/* -- SECTOR ROTATION GIST (TechLens -> Sector Rotation) -- */}
                    <SectorRotationCard T={D} userToken={userToken} isCompact={isCompact} onNavigate={onNavigate} onLogin={onLogin} />
                </div>

                {/* ── TREND TEMPLATE (MINERVINI) + LEADERSHIP SCREEN PREVIEWS ────────
                    Trend Template Filter, High Tight Flag, Volatility Contraction,
                    Weekly Tight Base, and Pullback to 50DMA — shown regardless of
                    which mobile tab (pulse/movers/leaders) is active, since these
                    aren't part of the tabbed panels above. Now that each card's
                    table is down to a handful of columns, scroll them horizontally,
                    two per view on desktop, instead of stacking or a View more toggle. */}
                <div style={{ minWidth: 0 }}>
                    <LeadershipCarousel T={D} userToken={userToken} isCompact={isCompact} onNavigate={onNavigate} onLogin={onLogin} />
                </div>
                </LeadershipPanel>

                {/* ── LEARN / JOURNAL / WATCHLIST / ANNOUNCEMENTS / ROTATION / SCREENS PROMO CARDS ─────────────────────────────────── */}
                <ExploreCards D={D} isCompact={isCompact} onNavigate={onNavigate} userToken={userToken} onLogin={onLogin} />

                <style>{`
                .stock-dashboard-shell * {
                    box-sizing: border-box;
                }
                .stock-dashboard-shell {
                    font-family: 'IBM Plex Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif;
                    font-size: 13px;
                    line-height: 1.5;
                    color: ${D.text};
                    -webkit-font-smoothing: antialiased;
                    -moz-osx-font-smoothing: grayscale;
                }
                .stock-dashboard-shell button {
                    outline: none;
                }
                .stock-dashboard-shell button:focus-visible {
                    box-shadow: 0 0 0 3px ${withAlpha(D.accent, 0.18)};
                }
                .stock-dashboard-shell ::-webkit-scrollbar {
                    height: 9px;
                    width: 9px;
                }
                .stock-dashboard-shell ::-webkit-scrollbar-thumb {
                    background: ${withAlpha(D.muted, 0.34)};
                    border-radius: 999px;
                }
                .stock-dashboard-shell ::-webkit-scrollbar-track {
                    background: transparent;
                }
                @media (max-width: 480px) {
                    .stock-dashboard-shell .sd-card { padding: 16px 14px !important; border-radius: 10px !important; }
                    .stock-dashboard-shell .sd-card-title { font-size: 15px !important; }
                    .stock-dashboard-shell .sd-tab { padding: 7px 11px !important; font-size: 13px !important; }
                }
                .stock-dashboard-shell .sd-sector-track { scrollbar-width: none; }
                .sd-pt { width: 100%; table-layout: fixed; border-collapse: separate; border-spacing: 0; }
                .sd-pt tbody tr { cursor: pointer; }
                .sd-pt tbody td { transition: background .12s ease; }
                .sd-pt tbody tr:hover td { background: var(--pt-hover); }
                .sd-pt tbody tr:last-child td { border-bottom: none !important; }
                .sd-pt th.sortable { cursor: pointer; user-select: none; transition: color .15s ease; }
                .sd-pt th.sortable:hover { color: var(--pt-text) !important; }
                .sd-pt th.sortable:hover svg { opacity: 1; }
                .sd-card-action { transition: background .15s ease, border-color .15s ease; }
                .sd-card-action:hover:not(:disabled) { background: var(--ca-hover) !important; }
                .sd-card-action-ico { transition: transform .18s ease; }
                .sd-card-action:hover:not(:disabled) .sd-card-action-ico { transform: translateX(2px); }
                @media (prefers-reduced-motion: reduce) { .sd-pt tbody td, .sd-card-action, .sd-card-action-ico { transition: none; } }
                .stock-dashboard-shell .sd-sector-track::-webkit-scrollbar { display: none; }
                @keyframes sdFadeIn {
                    from { opacity: 0; transform: translateY(6px); }
                    to { opacity: 1; transform: translateY(0); }
                }
                @keyframes sdPulse {
                    0%, 100% { opacity: 0.42; }
                    50% { opacity: 0.16; }
                }
            `}</style>
            </div>
        </div>
    );
}

StockDashboard.warmStockDashboardCaches = warmStockDashboardCaches;

function LoadMoreRowsButton({ T, visibleCount, totalCount, hasMore = false, loading = false, onLoadMore }) {
    const canMore = visibleCount < totalCount || hasMore;
    const meta = totalCount > visibleCount ? `Showing ${visibleCount} of ${totalCount}` : `Showing ${visibleCount}`;
    return (
        <CardFooter T={T} meta={meta}>
            {canMore && (
                <CardActionButton T={T} label={loading ? "Loading\u2026" : "Show more"} icon="down" disabled={loading} onClick={onLoadMore} />
            )}
        </CardFooter>
    );
}
