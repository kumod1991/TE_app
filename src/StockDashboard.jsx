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

// ─── COMPANY NAMES (ticker → name, remembered across sessions) ───────────────
const _nameMap = new Map();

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

// ─── THEME (shared with other pages, unchanged) ──────────────────────────────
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

// ─── FORMATTERS ──────────────────────────────────────────────────────────────
const DASH = "–";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MINUS = "\u2212";

const fmt = (n, d = 2) => (n == null || !Number.isFinite(Number(n)) ? DASH
    : Number(n).toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d }));
const fmtSigned = (n, d = 2, unit = "") => {
    if (n == null || !Number.isFinite(Number(n))) return DASH;
    const v = Number(Number(n).toFixed(d));
    return `${v > 0 ? "+" : v < 0 ? MINUS : ""}${fmt(Math.abs(v), d)}${unit}`;
};
const fmtPct = (n, d = 2) => fmtSigned(n, d, "%");
const fmtCr = n => (n == null ? DASH : `${n < 0 ? MINUS : "+"}\u20B9${Math.round(Math.abs(n)).toLocaleString("en-IN")} Cr`);

const isoDay = raw => (/^\d{4}-\d{2}-\d{2}/.test(String(raw || "")) ? String(raw).slice(0, 10) : "");
function dayLabel(raw, withYear = false) {
    const iso = isoDay(raw);
    if (!iso) return "";
    const [y, m, d] = iso.split("-");
    return `${Number(d)} ${MONTHS[Number(m) - 1]}${withYear ? ` ${y}` : ""}`;
}
function monthLabel(raw) {
    const iso = isoDay(raw);
    return iso ? `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}` : "";
}
function fullDayLabel(raw) {
    const iso = isoDay(raw);
    if (!iso) return "";
    const wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date(`${iso}T00:00:00Z`).getUTCDay()];
    return `${wd}, ${dayLabel(iso, true)}`;
}
const mean = a => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : null);
const pctChange = (now, then) => (now != null && then ? ((now - then) / then) * 100 : null);

// ─── DATA SOURCES ────────────────────────────────────────────────────────────
// Every table the page reads is declared here. Panels never build their own
// URLs, so the warm-up below and the panels always share cache entries.
const MIN = 60 * 1000;
const TTL = { fast: 5 * MIN, medium: 30 * MIN, slow: 60 * MIN };

const INDEX_META = [
    ["nifty_50", "Nifty 50"], ["nifty_500", "Nifty 500"], ["nifty_bank", "Nifty Bank"],
    ["nifty_midcap_100", "Midcap 100"], ["nifty_midsmallcap_400", "MidSmallcap 400"],
    ["nifty_smallcap_100", "Smallcap 100"], ["nifty_smallcap_250", "Smallcap 250"],
    ["nifty_auto", "Auto"], ["nifty_it", "IT"], ["nifty_fmcg", "FMCG"], ["nifty_energy", "Energy"],
    ["nifty_financial_services", "Financial Services"], ["nifty_pharma", "Pharma"], ["nifty_healthcare", "Healthcare"],
    ["nifty_midcap_150", "Midcap 150"],
    ["nifty_private_bank", "Private Bank"], ["nifty_psu_bank", "PSU Bank"], ["nifty_realty", "Realty"],
    ["nifty_metal", "Metal"], ["nifty_media", "Media"], ["nifty_mnc", "MNC"], ["nifty_infrastructure", "Infrastructure"],
    ["nifty_commodities", "Commodities"], ["nifty_pse", "PSE"], ["nifty_cpse", "CPSE"],
    ["nifty_services_sector", "Services"], ["nifty_india_consumption", "Consumption"], ["nifty_oil_gas", "Oil & Gas"],
    ["nifty_capital_markets", "Capital Markets"], ["nifty_housing", "Housing"],
    ["nifty_consumer_durables", "Consumer Durables"], ["nifty_mobility", "Mobility"],
    ["nifty_india_defence", "Defence"], ["nifty_transportation_logistics", "Transport & Logistics"],
    ["nifty_india_railways_psu", "Railways PSU"], ["nifty_india_tourism", "Tourism"],
    ["nifty_chemicals", "Chemicals"], ["nifty_cement", "Cement"], ["nifty_financial_services_ex_bank", "Fin Services ex-Bank"],
];
const INDEX_LABEL = Object.fromEntries(INDEX_META);
const CORE_KEYS = ["nifty_50", "nifty_500", "nifty_bank", "nifty_midcap_100", "nifty_midsmallcap_400", "nifty_smallcap_100", "nifty_smallcap_250"];
const NOT_SECTORS = new Set([...CORE_KEYS.filter(k => k !== "nifty_bank"), "nifty_midcap_150"]);
const SECTOR_KEYS = INDEX_META.map(m => m[0]).filter(k => !NOT_SECTORS.has(k));

const MOVERS_SELECT = "symbol,name,ltp,pchange,volume,high_52w,low_52w,pct_from_high,pct_from_low,near_high,near_low,rank_gainer,rank_loser,created_at";
const movers = tail => `market_movers?select=${MOVERS_SELECT}&${tail}&limit=80`;

const SRC = {
    // Latest 25 sessions for every index: day / week / month moves and sparklines.
    indexRecent: "index_prices?select=*&order=date.desc&limit=25",
    // Long history, headline indices only, so this stays a small response.
    indexHistory: `index_prices?select=date,${CORE_KEYS.join(",")}&order=date.desc&limit=320`,
    indexOne: key => `index_prices?select=date,${key}&order=date.desc&limit=320`,
    breadth: "market_breadth?exchange=eq.NSE&select=date,above_sma50,above_sma200,near_52w_high,near_52w_low&order=date.desc&limit=130",
    flows: "fii_dii_activity?select=date,fii_net,dii_net&order=date.desc&limit=20",
    pe: "nifty50_pe?select=date,pe_ratio,close,updated_at&order=date.desc&limit=24",
    macro: `yahoo_macro_daily?select=observation_date,symbol,close_price&symbol=in.${toSupabaseInList(["USDINR=X", "BZ=F", "DX-Y.NYB"])}&order=observation_date.desc&limit=800`,
    metals: `precious_metal_prices?select=observation_date,symbol,price&symbol=in.${toSupabaseInList(["GC=F", "SI=F"])}&order=observation_date.desc&limit=530`,
    metalsIndia: "precious_metal_prices?select=observation_date,symbol,price&market=eq.India&order=observation_date.desc&limit=24",
    yields: "us_treasury_yields?select=observation_date,yield_2y,yield_10y&order=observation_date.desc&limit=265",
    // Newest first with no date in the URL, so the cache key is the same every day.
    sectorRs: [0, 1000, 2000, 3000].map(o => `sector_rs?select=date,sector,rs&order=date.desc,sector.asc&limit=1000&offset=${o}`),
    movers: {
        gainers: movers("rank_gainer=not.is.null&order=rank_gainer.asc.nullslast"),
        losers: movers("rank_loser=not.is.null&order=rank_loser.asc.nullslast"),
        volume: "volume_shocker?select=ticker,exchange,date,open,high,low,close,today_volume,avg_volume_20d,volume_ratio&order=volume_ratio.desc.nullslast&limit=80",
        near_high: movers("pct_from_high=not.is.null&order=pct_from_high.desc.nullslast"),
        near_low: movers("pct_from_low=not.is.null&order=pct_from_low.asc.nullslast"),
    },
    rsStocks: "rpc/get_top_rs_stocks",
    rsIndustries: "rpc/get_rs_industry_summary",
    rsRatings: "stock_ratios?select=ticker,rs_rating&rs_rating=not.is.null&order=rs_rating.desc,ticker.asc&limit=1000",
    // Strong business and strong chart together.
    quality: "stock_ratios?select=ticker,name,overall_score,rs_rating,pe,trend&overall_score=not.is.null&rs_rating=gte.80&market_cap_cr=gte.500&order=overall_score.desc&limit=40",
};

/** Called by App before the dashboard mounts, so the first screen paints from cache. */
let _warmPromise = null;
export async function warmStockDashboardCaches(userToken) {
    if (_warmPromise) return _warmPromise;
    const jobs = [
        [SRC.indexRecent, TTL.fast], [SRC.indexHistory, TTL.slow], [SRC.breadth, TTL.fast], [SRC.flows, TTL.medium],
        [SRC.movers.gainers, TTL.fast], [SRC.rsStocks, TTL.slow], [SRC.rsIndustries, TTL.slow],
    ];
    _warmPromise = Promise.all([
        Promise.resolve(ensureAllowedTickerSet()).catch(() => null),
        ...jobs.map(([p, ttl]) => sbFetch(p, userToken, { ttl }).catch(() => null)),
    ]).finally(() => { _warmPromise = null; });
    return _warmPromise;
}

// Earlier versions put today's date in the sector_rs URL, which left a new
// ~175 KB localStorage entry behind every day. Clear those out once.
(function dropDatedSectorCache() {
    try {
        Object.keys(localStorage)
            .filter(k => k.startsWith(`${LS_PREFIX}sector_rs?`) && k.includes("date=gte."))
            .forEach(k => localStorage.removeItem(k));
    } catch { /* storage unavailable */ }
})();

// ─── HOOKS ───────────────────────────────────────────────────────────────────
const NO_ROWS = [];

/**
 * One feed: paints from cache at once, refreshes in the background, then again
 * on an interval and whenever the tab becomes visible. `source` is a path or a
 * list of pages that are fetched together and joined in order.
 */
function useFeed(source, token, { ttl = TTL.fast, enabled = true } = {}) {
    const paths = Array.isArray(source) ? source : [source];
    const key = paths.join("|");
    const readCache = () => {
        const hits = paths.map(p => cacheGet(p, ttl));
        return hits.every(h => h && Array.isArray(h.data)) ? hits.flatMap(h => h.data) : null;
    };
    const [state, setState] = useState(() => ({ key, rows: readCache(), failed: false }));
    const [attempt, setAttempt] = useState(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const seeded = useMemo(() => (state.key === key ? null : readCache()), [key, state.key]);
    const current = state.key === key ? state : { key, rows: seeded, failed: false };

    useEffect(() => {
        if (!enabled) return undefined;
        let live = true;
        const load = () => Promise.all(paths.map(p => sbFetch(p, token, {
            ttl,
            onStale: () => { const rows = live && readCache(); if (rows) setState({ key, rows, failed: false }); },
        }))).then(pages => {
            if (!live) return;
            setState({ key, rows: pages.flatMap(p => (Array.isArray(p) ? p : [])), failed: false });
        }).catch(err => {
            console.warn("[dashboard]", paths[0].split("?")[0], err.message);
            if (live) setState(prev => ({ key, rows: prev.key === key ? prev.rows : null, failed: true }));
        });
        load();
        const timer = setInterval(() => { if (document.visibilityState === "visible") load(); }, Math.max(ttl, TTL.fast));
        const onVisible = () => { if (document.visibilityState === "visible") load(); };
        document.addEventListener("visibilitychange", onVisible);
        return () => { live = false; clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key, token, ttl, enabled, attempt]);

    return {
        rows: current.rows || NO_ROWS,
        loading: !current.rows && !current.failed,
        failed: !current.rows && current.failed,
        retry: () => { setState({ key, rows: null, failed: false }); setAttempt(n => n + 1); },
    };
}

function useAllowedSet() {
    const [set, setSet] = useState(() => getAllowedTickerSetSync());
    useEffect(() => {
        let live = true;
        Promise.resolve(ensureAllowedTickerSet()).then(s => { if (live) setSet(s); }).catch(() => { });
        return () => { live = false; };
    }, []);
    return set;
}

/** Fills in company names for tickers whose feed has none. */
function useNames(tickers, token) {
    const [, bump] = useState(0);
    const missing = tickers.filter(t => t && !_nameMap.has(t)).join(",");
    useEffect(() => {
        if (!missing) return undefined;
        let live = true;
        batchFetchCompanies(missing.split(","), token)
            .then(rows => { _updateNameMap(rows); if (live && rows.length) bump(n => n + 1); })
            .catch(err => console.warn("[dashboard] names", err.message));
        return () => { live = false; };
    }, [missing, token]);
}

/** Width of the element in `ref`. Also copes with an element that mounts later, once its data arrives. */
function useWidth(ref, initial = 0) {
    const [width, setWidth] = useState(initial);
    const watched = useRef({ el: null, ro: null });
    useLayoutEffect(() => {
        const w = watched.current;
        if (w.el === ref.current) return;
        w.ro?.disconnect();
        w.el = ref.current;
        if (!w.el) return;
        const read = () => { if (w.el) setWidth(Math.round(w.el.clientWidth)); };
        read();
        if (typeof ResizeObserver !== "undefined") { w.ro = new ResizeObserver(read); w.ro.observe(w.el); }
    });
    useEffect(() => { const w = watched.current; return () => { w.ro?.disconnect(); w.el = null; }; }, []);
    return width;
}

/** True once the element is within a screen of being visible; then stays true. */
function useNear(ref) {
    const [near, setNear] = useState(typeof IntersectionObserver === "undefined");
    useEffect(() => {
        if (near || !ref.current) return undefined;
        const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) setNear(true); }, { rootMargin: "600px" });
        io.observe(ref.current);
        return () => io.disconnect();
    }, [near, ref]);
    return near;
}

// ─── STYLES ──────────────────────────────────────────────────────────────────
function themeVars(D) {
    const dark = D.isDark;
    return {
        "--bg": D.shellBg, "--panel": D.panelBg, "--text": D.text, "--sub": D.subtext, "--muted": D.muted,
        "--line": D.panelBorder, "--hair": dark ? "rgba(226,232,240,0.07)" : "rgba(15,23,42,0.06)",
        "--accent": D.accent, "--accent-soft": withAlpha(D.accent, dark ? 0.18 : 0.08), "--on-accent": dark ? "#0b1220" : "#ffffff",
        "--pos": D.pos || (dark ? "#34d399" : "#0e7a53"), "--neg": D.neg || (dark ? "#f87171" : "#c23b3b"),
        "--fill": D.softFill, "--hover": D.hoverBg, "--ring": withAlpha(D.accent, 0.4),
        "--s1": dark ? "#818cf8" : "#4f46e5", "--s2": dark ? "#d08a1d" : "#d97706",
        "--tip-shadow": dark ? "0 10px 28px rgba(0,0,0,.5)" : "0 1px 2px rgba(15,23,42,.06),0 12px 28px -8px rgba(15,23,42,.22)",
        "--track": dark ? "rgba(148,163,184,.2)" : "rgba(15,23,42,.08)",
    };
}

const CSS = `
.te{flex:1;min-width:0;min-height:0;overflow-y:auto;overflow-x:hidden;background:var(--bg);color:var(--text);padding:0 28px 48px;font:400 13px/1.5 'IBM Plex Sans',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-variant-numeric:tabular-nums;-webkit-font-smoothing:antialiased}
.te *{box-sizing:border-box}
.te-wrap{max-width:1440px;margin:0 auto}
.te button{font:inherit;color:inherit;background:none;border:0;padding:0;margin:0;cursor:pointer;text-align:left}
.te button:focus-visible,.te tr:focus-visible,.te [tabindex]:focus-visible{outline:2px solid var(--ring);outline-offset:2px}
.te h1,.te h2,.te h3,.te p{margin:0}
.te .pos{color:var(--pos)}.te .neg{color:var(--neg)}.te .flat{color:var(--muted)}

.te-head{padding:28px 0 18px;display:flex;justify-content:space-between;align-items:flex-start;gap:32px}
.te-head h1{font-size:27px;line-height:1.24;font-weight:600;letter-spacing:-.022em;max-width:30em;text-wrap:balance}
.te-head p{margin-top:8px;font-size:14.5px;line-height:1.55;color:var(--sub);max-width:52em}
.te-date{flex:none;text-align:right;font-size:12.5px;color:var(--muted);padding-top:7px}
.te-date b{display:block;font-size:13.5px;font-weight:600;color:var(--text)}

.te-nav{position:sticky;top:0;z-index:20;display:flex;gap:24px;background:var(--bg);border-bottom:1px solid var(--line);margin:0 -28px 20px;padding:0 28px;overflow-x:auto;scrollbar-width:none}
.te-nav::-webkit-scrollbar,.te-scroll::-webkit-scrollbar{display:none}
.te-nav button{flex:none;height:44px;font-size:13.5px;font-weight:500;color:var(--sub);border-bottom:2px solid transparent;margin-bottom:-1px}
.te-nav button:hover{color:var(--text)}
.te-nav button[aria-current=true]{color:var(--text);font-weight:600;border-color:var(--accent)}
.te section{scroll-margin-top:60px;min-width:0}

.te-row{display:grid;gap:20px;margin-bottom:20px;min-width:0}
.te-row>*{min-width:0}
.te-panel{position:relative;background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:20px;min-width:0;display:flex;flex-direction:column}
.te-ph{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;margin-bottom:16px}
.te-ph h2{font-size:16px;line-height:1.3;font-weight:600;letter-spacing:-.012em}
.te-ph p{margin-top:3px;font-size:12.5px;color:var(--sub)}
.te button.te-link{flex:none;font-size:12.5px;font-weight:600;color:var(--accent);line-height:22px;white-space:nowrap}
.te button.te-link:hover{text-decoration:underline;text-underline-offset:3px}

.te-seg{display:inline-flex;gap:2px;padding:3px;border-radius:8px;background:var(--fill);max-width:100%;overflow-x:auto;scrollbar-width:none}
.te-seg::-webkit-scrollbar{display:none}
.te-seg button{flex:none;height:28px;padding:0 11px;border-radius:6px;font-size:12.5px;font-weight:500;color:var(--sub);white-space:nowrap}
.te-seg button:hover:not(:disabled){color:var(--text)}
.te-seg button[aria-pressed=true]{background:var(--panel);color:var(--text);font-weight:600;box-shadow:0 1px 2px rgba(15,23,42,.12)}
.te-seg button:disabled{opacity:.4;cursor:default}

.te-hero{display:grid;grid-template-columns:296px minmax(0,1fr) 300px;padding:0;overflow:hidden}
.te-hero>div{padding:20px;min-width:0}
.te-hero>div+div{border-left:1px solid var(--line)}
.te-hero>.te-ixcol{padding:14px 8px 8px;display:flex;flex-direction:column}
.te-ixcol .te-seg{margin:0 12px 8px;align-self:flex-start}
.te-ixlist{overflow-y:auto;max-height:392px;scrollbar-width:thin}
.te button.te-ix{width:100%;display:grid;grid-template-columns:minmax(0,1fr) 54px 74px;align-items:center;gap:10px;height:54px;padding:0 12px;border-radius:8px}
.te-ix:hover{background:var(--hover)}
.te button.te-ix[aria-pressed=true]{background:var(--accent-soft)}
.te-ix b{display:block;font-size:13px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.te-ix small{display:block;font-size:12px;color:var(--sub)}
.te-ix span:last-child{text-align:right;font-weight:600}

.te-quote{display:flex;align-items:flex-end;justify-content:space-between;gap:16px;flex-wrap:wrap;margin-bottom:14px}
.te-quote h2{font-size:14px;font-weight:600;color:var(--sub)}
.te-big{font-size:34px;line-height:1.1;font-weight:600;letter-spacing:-.028em;margin-top:2px}
.te-quote .te-chg{font-size:14px;font-weight:600;margin-top:5px}
.te-chg span{font-weight:400;color:var(--sub)}

.te-checks li,.te-checks{list-style:none;margin:0;padding:0}
.te-score{display:flex;align-items:baseline;gap:8px;margin:2px 0 10px}
.te-score b{font-size:26px;font-weight:600;letter-spacing:-.02em;line-height:1.1}
.te-score span{color:var(--sub);font-size:13px}
.te-meter{display:flex;gap:3px;margin-bottom:10px}
.te-meter i{flex:1;height:5px;border-radius:2px;background:var(--track)}
.te-meter i.on{background:var(--pos)}
.te .te-checks li{display:grid;grid-template-columns:16px minmax(0,1fr) auto;gap:8px;align-items:center;min-height:38px;border-top:1px solid var(--hair);font-size:12.5px;line-height:1.3}
.te-checks li>span:last-child{font-weight:600;white-space:nowrap}

.te-legend{display:flex;flex-wrap:wrap;gap:4px 16px;font-size:12px;color:var(--sub)}
.te-legend span{display:inline-flex;align-items:center;gap:6px}
.te-legend i{width:12px;height:3px;border-radius:2px;flex:none}
.te-legend i.sq{height:9px;width:9px}
.te-plot{position:relative;touch-action:pan-y}
.te-plot svg{display:block;overflow:visible}
.te-plot text{font-family:inherit;font-size:11px;fill:var(--muted)}
.te-tip{position:absolute;z-index:6;pointer-events:none;background:var(--panel);border:1px solid var(--line);border-radius:8px;box-shadow:var(--tip-shadow);padding:8px 11px;font-size:12px;white-space:nowrap;color:var(--sub);line-height:1.6}
.te-tip b{color:var(--text);font-weight:600}
.te-tip div{display:flex;justify-content:space-between;gap:18px}

.te-heat{display:grid;gap:4px;flex:1;grid-auto-rows:minmax(58px,1fr)}
.te button.te-cell{border-radius:6px;padding:9px 11px;display:flex;flex-direction:column;justify-content:space-between;min-width:0}
.te-cell:hover{box-shadow:inset 0 0 0 1.5px var(--text)}
.te-cell span{font-size:12px;line-height:1.25;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;width:100%}
.te-cell b{font-size:14px;font-weight:600}
.te-quads{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;margin-top:14px}
.te button.te-quad{border-radius:8px;padding:8px 10px;background:var(--fill);font-size:12px;color:var(--sub);min-width:0}
.te button.te-quad[aria-pressed=true]{box-shadow:inset 0 0 0 1.5px var(--text)}
.te-quad b{display:flex;align-items:center;gap:6px;font-size:16px;font-weight:600;color:var(--text)}
.te-quad i{width:8px;height:8px;border-radius:50%}

.te-3{grid-template-columns:repeat(3,minmax(0,1fr))}
.te-stat{display:flex;gap:28px;margin-bottom:14px;flex-wrap:wrap}
.te-stat div{font-size:12px;color:var(--sub)}
.te-stat b{display:block;font-size:20px;line-height:1.25;font-weight:600;letter-spacing:-.018em;color:var(--text)}
.te-stat b.pos{color:var(--pos)}.te-stat b.neg{color:var(--neg)}
.te-foot{margin-top:auto;padding-top:12px;font-size:12.5px;color:var(--sub)}
.te-foot b{color:var(--text);font-weight:600}

.te-macro{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));padding:0}
.te-macro>div{padding:16px 18px;min-width:0;border-left:1px solid var(--line)}
.te-macro>div:first-child{border-left:0}
.te-macro h3{font-size:12.5px;font-weight:600;color:var(--sub)}
.te-macro .v{font-size:19px;font-weight:600;letter-spacing:-.018em;margin:2px 0 1px;white-space:nowrap}
.te-macro .c{font-size:12px;font-weight:600;margin-bottom:10px;white-space:nowrap}
.te-macro .c span,.te-macro small{font-weight:400;color:var(--sub)}
.te-macro small{display:block;font-size:11.5px;margin-top:8px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}

.te-tbl{width:100%;border-collapse:collapse;table-layout:fixed}
.te .te-tbl th{background:none}
.te-tbl th{font-size:12px;font-weight:500;color:var(--muted);text-align:right;padding:0 8px 8px;border-bottom:1px solid var(--line);white-space:nowrap}
.te-tbl th button:hover,.te-tbl th[aria-sort] button{color:var(--text)}
.te-tbl td{height:46px;padding:0 8px;text-align:right;border-bottom:1px solid var(--hair);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:13px}
.te-tbl th:first-child,.te-tbl td:first-child{text-align:left;padding-left:4px}
.te-tbl th:last-child,.te-tbl td:last-child{padding-right:4px}
.te-tbl tbody tr{cursor:pointer}
.te-tbl tbody tr:hover td{background:var(--hover)}
.te-tbl tbody tr:last-child td{border-bottom:0}
.te-tbl .chg{font-weight:600}
.te-nm b{display:block;font-size:13.5px;line-height:1.3;font-weight:600;overflow:hidden;text-overflow:ellipsis}
.te-nm small{display:block;font-size:11.5px;line-height:1.35;color:var(--muted);overflow:hidden;text-overflow:ellipsis}
.te-rs{display:inline-block;min-width:32px;text-align:center;border-radius:5px;padding:2px 6px;font-weight:600;background:var(--fill)}
.te-rs.hi{background:var(--accent);color:var(--on-accent)}
.te-range{position:relative;height:4px;border-radius:2px;background:var(--track);display:block}
.te-range i{position:absolute;top:-3px;width:3px;height:10px;border-radius:2px;background:var(--text);transform:translateX(-50%)}
.te-bar{position:relative;height:6px;border-radius:3px;background:var(--track);display:block;overflow:hidden}
.te-bar i{position:absolute;inset:0 auto 0 0;background:var(--accent);border-radius:0 3px 3px 0}
.te-tags{display:flex;gap:4px;justify-content:flex-end;overflow:hidden}
.te-tags span{flex:none;font-size:11.5px;padding:2px 7px;border-radius:5px;background:var(--fill);color:var(--sub)}
.te-tfoot{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:auto;padding-top:12px;font-size:12px;color:var(--muted);min-height:34px}

.te-star b::after{content:"\\2605";margin-left:6px;color:var(--s2);font-size:12px}
.te .te-events{list-style:none;margin:0;padding:0}
.te-events li{padding:11px 0;border-top:1px solid var(--hair)}
.te-events li:first-child{border-top:0;padding-top:0}
.te-events .top{display:flex;align-items:baseline;gap:8px;min-width:0}
.te-events .top button{font-size:13.5px;font-weight:600;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.te-events .top button:hover{color:var(--accent);text-decoration:underline;text-underline-offset:3px}
.te-events .tag{flex:0 1 auto;min-width:0;max-width:45%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11.5px;padding:1px 7px;border-radius:5px;background:var(--fill);color:var(--sub)}
.te-events time{flex:none;margin-left:auto;font-size:12px;color:var(--muted)}
.te-events p{display:flex;gap:12px;align-items:baseline;margin-top:2px;font-size:12.5px;color:var(--sub)}
.te-events p span{flex:1;min-width:0;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.te-events a{flex:none;color:var(--accent);font-weight:600;text-decoration:none}
.te-events a:hover{text-decoration:underline;text-underline-offset:3px}
.te-news .te-events{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:40px}
.te-news .te-events li:nth-child(2){border-top:0;padding-top:0}
.te.sm .te-news .te-events{grid-template-columns:minmax(0,1fr)}
.te.sm .te-news .te-events li:nth-child(2){border-top:1px solid var(--hair);padding-top:11px}

.te-setups{display:grid;grid-template-columns:248px minmax(0,1fr);gap:24px;align-items:start}
.te-rail{display:flex;flex-direction:column;gap:2px;min-width:0}
.te-rail button{display:flex;justify-content:space-between;align-items:center;gap:10px;min-height:38px;padding:0 12px;border-radius:8px;font-size:13px;font-weight:500;color:var(--sub);white-space:nowrap}
.te-rail button:hover{background:var(--hover);color:var(--text)}
.te-rail button[aria-pressed=true]{background:var(--accent-soft);color:var(--text);font-weight:600}
.te-rail button:first-child{margin-bottom:6px}
.te-setups h3{font-size:14.5px;font-weight:600}
.te-setups h3+p{font-size:12.5px;color:var(--sub);margin:2px 0 14px}

.te-go{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px 40px}
.te-go h3{font-size:12.5px;font-weight:500;color:var(--muted);margin-bottom:4px}
.te button.te-goto{display:block;width:100%;padding:10px 0;border-top:1px solid var(--hair)}
.te-goto b{display:block;font-size:13.5px;font-weight:600}
.te-goto:hover b{color:var(--accent);text-decoration:underline;text-underline-offset:3px}
.te-goto span{font-size:12.5px;color:var(--sub)}

.te-state{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;flex:1;min-height:140px;text-align:center;color:var(--sub);padding:16px}
.te button.te-btn{height:32px;padding:0 14px;border-radius:8px;border:1px solid var(--line);font-size:12.5px;font-weight:600}
.te-btn:hover{background:var(--hover)}
.te-skel{border-radius:8px;background:var(--fill);animation:te-pulse 1.6s ease-in-out infinite}
@keyframes te-pulse{50%{opacity:.45}}
@media (prefers-reduced-motion:reduce){.te-skel{animation:none}}

.te.md .te-hero{grid-template-columns:292px minmax(0,1fr)}
.te.md .te-hero>.te-chkcol{grid-column:1/-1;border-left:0;border-top:1px solid var(--line)}
.te.md .te-checks{display:grid;grid-template-columns:1fr 1fr;column-gap:32px}
.te.md .te-macro{grid-template-columns:repeat(3,minmax(0,1fr))}
.te.md .te-macro>div:nth-child(4){border-left:0}
.te.md .te-macro>div:nth-child(n+4){border-top:1px solid var(--line)}
.te.md .te-3{grid-template-columns:repeat(2,minmax(0,1fr))}
.te.md .te-3>:last-child{grid-column:1/-1}
.te.md .te-2{grid-template-columns:minmax(0,1fr)!important}
.te.md .te-setups{grid-template-columns:200px minmax(0,1fr)}

.te.sm{padding:0 12px 32px}
.te.sm .te-head{display:block;padding:18px 4px 12px}
.te.sm .te-head h1{font-size:21px}
.te.sm .te-head p{font-size:13.5px}
.te.sm .te-date{text-align:left;padding:0 0 8px}
.te.sm .te-date b{display:inline;font-size:12.5px;color:var(--sub);font-weight:500}
.te.sm .te-nav{margin:0 -12px 14px;padding:0 16px;gap:20px}
.te.sm .te-row{gap:12px;margin-bottom:12px;grid-template-columns:minmax(0,1fr)!important}
.te.sm .te-panel{padding:16px 14px}
.te.sm .te-hero{display:flex;flex-direction:column;padding:0}
.te.sm .te-hero>div{padding:16px 14px;border-left:0;order:1}
.te.sm .te-hero>div+div{border-left:0}
.te.sm .te-hero>.te-ixcol{order:2;border-top:1px solid var(--line);padding:12px 4px 6px}
.te.sm .te-hero>.te-chkcol{order:3;border-top:1px solid var(--line)}
.te.sm .te-ixlist{max-height:380px}
.te.sm .te-big{font-size:30px}
.te.sm .te-macro{grid-template-columns:repeat(2,minmax(0,1fr));padding:0}
.te.sm .te-macro>div{padding:14px}
.te.sm .te-macro>div:nth-child(odd){border-left:0}
.te.sm .te-macro>div:nth-child(n+3){border-top:1px solid var(--line)}
.te.sm .te-heat{grid-auto-rows:56px}
.te.sm .te-ph .te-seg{flex:none}
.te.sm .te-seg button{padding:0 9px}
.te.sm .te-cell{padding:8px 9px}
.te.sm .te-setups{display:block}
.te.sm .te-rail{flex-direction:row;overflow-x:auto;margin:0 -14px 14px;padding:0 14px;scrollbar-width:none;gap:6px}
.te.sm .te-rail button{flex:none;margin:0;background:var(--fill)}
.te.sm .te-rail button[aria-pressed=true]{background:var(--accent-soft)}
.te.sm .te-go{grid-template-columns:minmax(0,1fr);gap:18px}
.te.sm .te-ph.stack{flex-direction:column;gap:12px}
.te.sm .te-quads{grid-template-columns:repeat(2,minmax(0,1fr))}
.te.sm .te-stat{gap:22px}
`;

// ─── SMALL PIECES ────────────────────────────────────────────────────────────
const toneClass = v => (v == null || Number(v) === 0 ? "flat" : v > 0 ? "pos" : "neg");
const Change = ({ v, d = 2 }) => <span className={toneClass(v == null ? null : Number(Number(v).toFixed(d)))}>{fmtPct(v, d)}</span>;

function PanelHead({ title, note, action, onAction, children, stack }) {
    return (
        <div className={`te-ph${stack ? " stack" : ""}`}>
            <div><h2>{title}</h2>{note && <p>{note}</p>}</div>
            {children}
            {action && <button type="button" className="te-link" onClick={onAction}>{action}</button>}
        </div>
    );
}

function Segmented({ label, options, value, onChange }) {
    return (
        <div className="te-seg" role="group" aria-label={label}>
            {options.map(o => (
                <button key={o.key} type="button" aria-pressed={value === o.key} disabled={o.disabled} onClick={() => onChange(o.key)}>{o.label}</button>
            ))}
        </div>
    );
}

/** Loading, failed and empty states for a panel body; renders children once there is data. */
function Body({ feed, height = 200, empty, isEmpty, children }) {
    if (feed.loading) return <div className="te-skel" aria-busy="true" aria-label="Loading" style={{ height, flex: "1 0 auto" }} />;
    if (feed.failed) return (
        <div className="te-state" style={{ minHeight: height }}>
            <span>This data didn't load. Check your connection, then try again.</span>
            <button type="button" className="te-btn" onClick={feed.retry}>Try again</button>
        </div>
    );
    if (isEmpty) return <div className="te-state" style={{ minHeight: height }}>{empty}</div>;
    return children;
}

function Sparkline({ values, width = 54, height = 24, color = "var(--accent)", stretch = false }) {
    if (!values || values.length < 2) return <span style={{ display: "block", height }} />;
    const lo = Math.min(...values), span = Math.max(...values) - lo || 1;
    const pts = values.map((v, i) => `${((i / (values.length - 1)) * width).toFixed(1)},${(2 + (1 - (v - lo) / span) * (height - 4)).toFixed(1)}`).join(" ");
    return (
        <svg width={stretch ? "100%" : width} height={height} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden="true" style={{ display: "block" }}>
            <polyline points={pts} fill="none" stroke={color} strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        </svg>
    );
}

function niceTicks(lo, hi, count = 4) {
    if (!(hi > lo)) return [lo];
    const raw = (hi - lo) / count, mag = 10 ** Math.floor(Math.log10(raw)), n = raw / mag;
    const step = (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * mag;
    const out = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-6; v += step) out.push(Number(v.toFixed(8)));
    return out;
}

/**
 * Line chart with a right-hand scale, crosshair and tooltip (mouse, touch and
 * arrow keys). dates and every series' values run oldest to newest and line up.
 */
function LineChart({ dates, series, height = 220, domain, refLine, tickFmt, valueFmt, xLabel = dayLabel, tipLabel = d => dayLabel(d, true), label }) {
    const ref = useRef(null);
    const width = useWidth(ref);
    const [hover, setHover] = useState(null);
    const n = dates.length;
    const all = series.flatMap(s => s.values).filter(v => v != null);
    if (refLine != null) all.push(refLine.value);
    const lo0 = Math.min(...all), hi0 = Math.max(...all), padV = (hi0 - lo0) * 0.06 || 1;
    const [lo, hi] = domain || [lo0 - padV, hi0 + padV];
    const padR = 50, padB = 24, padT = 8;
    const w = Math.max(width - padR, 1), h = height - padB - padT;
    const x = i => (n > 1 ? (i / (n - 1)) * w : w / 2);
    const y = v => padT + (1 - (v - lo) / (hi - lo)) * h;
    const line = values => {
        let d = "", pen = false;
        values.forEach((v, i) => { if (v == null) { pen = false; return; } d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`; pen = true; });
        return d;
    };
    const ticks = niceTicks(lo, hi, height > 260 ? 5 : 3);
    const xCount = Math.min(n, Math.max(2, Math.floor(w / 110)));
    const xTicks = [...new Set(Array.from({ length: xCount }, (_, k) => Math.round((k / (xCount - 1 || 1)) * (n - 1))))];
    const at = hover != null && hover < n ? hover : null;
    const move = e => {
        const r = ref.current.getBoundingClientRect();
        setHover(Math.max(0, Math.min(n - 1, Math.round(((e.clientX - r.left) / w) * (n - 1)))));
    };
    const onKey = e => {
        const step = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
        if (!step) return;
        e.preventDefault();
        setHover(i => Math.max(0, Math.min(n - 1, (i == null ? n - 1 : i) + step)));
    };
    const lead = series[0];
    return (
        <div className="te-plot" ref={ref} style={{ height }} role="img" aria-label={label} tabIndex={0}
            onPointerMove={move} onPointerDown={move} onPointerLeave={() => setHover(null)} onBlur={() => setHover(null)} onKeyDown={onKey}>
            {width > 0 && n > 1 && (
                <svg width={width} height={height} aria-hidden="true">
                    {ticks.map(t => (
                        <g key={t}>
                            <line x1="0" x2={w} y1={y(t)} y2={y(t)} stroke="var(--hair)" />
                            <text x={w + 8} y={y(t) + 4}>{tickFmt ? tickFmt(t) : t}</text>
                        </g>
                    ))}
                    {xTicks.map((i, k) => (
                        <text key={i} x={x(i)} y={height - 4} textAnchor={k === 0 ? "start" : k === xTicks.length - 1 ? "end" : "middle"}>{xLabel(dates[i])}</text>
                    ))}
                    {refLine && <line x1="0" x2={w} y1={y(refLine.value)} y2={y(refLine.value)} stroke="var(--muted)" strokeDasharray="4 4" />}
                    {lead.area && <path d={`${line(lead.values)}L${w},${padT + h}L0,${padT + h}Z`} fill={lead.color} opacity=".08" />}
                    {[...series].reverse().map(s => (
                        <path key={s.key} d={line(s.values)} fill="none" stroke={s.color} strokeWidth={s.thin ? 1.5 : 2} strokeLinejoin="round" strokeLinecap="round" />
                    ))}
                    {at != null && <line x1={x(at)} x2={x(at)} y1={padT} y2={padT + h} stroke="var(--muted)" />}
                    {series.map(s => {
                        const i = at ?? n - 1;
                        return s.values[i] == null || (s.thin && at == null) ? null
                            : <circle key={s.key} cx={x(i)} cy={y(s.values[i])} r="4" fill={s.color} stroke="var(--panel)" strokeWidth="2" />;
                    })}
                </svg>
            )}
            {at != null && (
                <div className="te-tip" style={{ top: 0, ...(x(at) > w / 2 ? { right: width - x(at) + 12 } : { left: x(at) + 12 }) }}>
                    {tipLabel(dates[at])}
                    {series.map(s => <div key={s.key}><span>{s.label}</span><b>{s.values[at] == null ? DASH : valueFmt(s.values[at])}</b></div>)}
                </div>
            )}
        </div>
    );
}

// ─── STOCK TABLE ─────────────────────────────────────────────────────────────
function StockName({ row }) {
    const name = _nameMap.get(row.ticker) || row.name;
    return <span className="te-nm"><b title={name || row.ticker}>{name || row.ticker}</b>{name && <small>{row.ticker}</small>}</span>;
}
const Rs = ({ v }) => (v == null ? DASH : <span className={`te-rs${v >= 90 ? " hi" : ""}`}>{Math.round(v)}</span>);

/** columns: [{ key, label, width, value(row), render(row) }]; a column with `value` can be sorted. */
function StockTable({ T, rows, columns, label }) {
    const { wrapRef, rowPreviewHandlers, PreviewPopover } = useChartRowPreview({ T, accentColor: T.accent });
    const openTicker = React.useContext(OpenTickerContext);
    const [sort, setSort] = useState(null);
    const sorted = useMemo(() => {
        const col = sort && columns.find(c => c.key === sort.key);
        if (!col?.value) return rows;
        return [...rows].sort((a, b) => {
            const x = col.value(a), y = col.value(b);
            if (x == null || y == null) return x == null ? (y == null ? 0 : 1) : -1;
            return (typeof x === "string" ? x.localeCompare(y) : x - y) * sort.dir;
        });
    }, [rows, columns, sort]);
    const tickers = sorted.slice(0, 10).map(r => r.ticker).join(",");
    useEffect(() => { if (tickers) prefetchWeeklyCharts(tickers.split(",")); }, [tickers]);
    const toggle = c => setSort(s => (s?.key === c.key ? { key: c.key, dir: -s.dir } : { key: c.key, dir: c.key === "name" ? 1 : -1 }));
    return (
        <div ref={wrapRef} style={{ position: "relative" }}>
            <table className="te-tbl" aria-label={label}>
                <colgroup>{columns.map(c => <col key={c.key} style={c.width ? { width: c.width } : undefined} />)}</colgroup>
                <thead><tr>{columns.map(c => {
                    const on = sort?.key === c.key;
                    return (
                        <th key={c.key} scope="col" aria-sort={on ? (sort.dir > 0 ? "ascending" : "descending") : undefined}>
                            {c.value ? <button type="button" onClick={() => toggle(c)}>{c.label}{on ? (sort.dir > 0 ? " \u2191" : " \u2193") : ""}</button> : c.label}
                        </th>
                    );
                })}</tr></thead>
                <tbody>{sorted.map(r => {
                    const p = rowPreviewHandlers(r.ticker, { ...r, name: _nameMap.get(r.ticker) || r.name }) || {};
                    return (
                        <tr key={r.id || r.ticker} tabIndex={0} onMouseEnter={p.onMouseEnter} onMouseLeave={p.onMouseLeave} onClick={p.onClick} onAuxClick={p.onAuxClick}
                            onKeyDown={e => { if (e.key === "Enter") openTickerFromEvent(e, r.ticker, openTicker); }}>
                            {columns.map((c, i) => <td key={c.key} data-preview-anchor={i === 0 ? "1" : undefined}>{c.render(r)}</td>)}
                        </tr>
                    );
                })}</tbody>
            </table>
            {PreviewPopover}
        </div>
    );
}

const nameCol = { key: "name", label: "Stock", value: r => _nameMap.get(r.ticker) || r.name || r.ticker, render: r => <StockName row={r} /> };

// ─── MARKET READING (headline and checks) ────────────────────────────────────
const num = v => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

/** Move in % over n sessions, from newest-first index rows. */
function indexMove(rows, key, n = 1) {
    return pctChange(num(rows[0]?.[key]), num(rows[n]?.[key]));
}

function buildHeadline({ index, breadth, flows }) {
    const latest = index[0];
    const day = indexMove(index, "nifty_50", 1);
    if (day == null) return null;
    const sectors = SECTOR_KEYS.map(k => ({ k, v: indexMove(index, k, 1) })).filter(s => s.v != null).sort((a, b) => b.v - a.v);
    const up = sectors.filter(s => s.v > 0).length;
    const size = Math.abs(day);
    const move = size < 0.05 ? "Nifty 50 is flat" : `Nifty 50 is ${day > 0 ? "up" : "down"} ${fmt(size)}%`;
    const title = sectors.length ? `${move}, with ${up} of ${sectors.length} sector indices rising` : move;

    const on = raw => (isoDay(raw) && isoDay(raw) !== isoDay(latest.date) ? ` (${dayLabel(raw)})` : "");
    const parts = [];
    if (sectors.length > 1) {
        const a = sectors[0], z = sectors[sectors.length - 1];
        parts.push(`${INDEX_LABEL[a.k]} leads at ${fmtPct(a.v)} and ${INDEX_LABEL[z.k]} trails at ${fmtPct(z.v)}.`);
    }
    const f = flows[0], fii = num(f?.fii_net), dii = num(f?.dii_net);
    const act = v => `${v >= 0 ? "bought" : "sold"} \u20B9${Math.round(Math.abs(v)).toLocaleString("en-IN")} Cr`;
    if (fii != null && dii != null) parts.push(`FIIs ${act(fii)} and DIIs ${act(dii)} net${on(f.date)}.`);
    const b50 = num(breadth[0]?.above_sma50);
    if (b50 != null) parts.push(`${Math.round(b50)}% of NSE stocks trade above their 50-day average${on(breadth[0].date)}.`);
    return { title, text: parts.join(" ") };
}

function buildChecks({ history, breadth, flows, sectorsGaining }) {
    const closes = history.map(r => num(r.nifty_50)).filter(v => v != null);
    const vsAvg = n => (closes.length >= n ? pctChange(closes[0], mean(closes.slice(0, n))) : null);
    const b = breadth[0] || {};
    const hi = num(b.near_52w_high), low = num(b.near_52w_low);
    const five = flows.slice(0, 5).map(r => num(r.fii_net)).filter(v => v != null);
    const fii5 = five.length ? five.reduce((s, v) => s + v, 0) : null;
    const pc = v => (v == null ? null : `${Math.round(v)}%`);
    const g = sectorsGaining;
    return [
        { label: "Nifty above 50-day average", v: vsAvg(50), ok: v => v > 0, text: v => fmtPct(v, 1) },
        { label: "Nifty above 200-day average", v: vsAvg(200), ok: v => v > 0, text: v => fmtPct(v, 1) },
        { label: "Stocks above 50-day average", v: num(b.above_sma50), ok: v => v > 50, text: pc },
        { label: "Stocks above 200-day average", v: num(b.above_sma200), ok: v => v > 50, text: pc },
        { label: "Highs outnumber lows", v: hi != null && low != null ? hi - low : null, ok: v => v > 0, text: () => `${fmt(hi, 1)}% vs ${fmt(low, 1)}%` },
        { label: "FIIs buying, 5 sessions", v: fii5, ok: v => v > 0, text: fmtCr },
        { label: "Sectors gaining, 1 month", v: g ? g.up / g.total : null, ok: v => v > 0.5, text: () => `${g.up} of ${g.total}` },
    ].filter(c => c.v != null).map(c => ({ label: c.label, ok: c.ok(c.v), text: c.text(c.v) }));
}

// ─── OVERVIEW: INDICES, CHART, CHECKS ────────────────────────────────────────
const CHECKS_NEEDED = 5; // too few readings to sum up the market below this
const RANGES = [["1M", 22], ["3M", 64], ["6M", 127], ["1Y", 251]];

function MarketHero({ token, index, history, selected, onSelect, checks, checksLoading }) {
    const [group, setGroup] = useState(NOT_SECTORS.has(selected) || selected === "nifty_bank" ? "core" : "sectors");
    const [range, setRange] = useState("6M");
    const isCore = CORE_KEYS.includes(selected);
    const single = useFeed(SRC.indexOne(selected), token, { ttl: TTL.slow, enabled: !isCore });
    useEffect(() => { if (!isCore) setGroup("sectors"); }, [isCore, selected]);

    const latest = index.rows[0] || {};
    const list = (group === "core" ? CORE_KEYS : SECTOR_KEYS.filter(k => k !== "nifty_bank")).filter(k => num(latest[k]) > 0);

    // Oldest to newest. Falls back to the 25-session feed until (or unless) the long one arrives.
    const points = useMemo(() => {
        const long = (isCore ? history.rows : single.rows).length > 25 ? (isCore ? history.rows : single.rows) : index.rows;
        return long.map(r => ({ date: r.date, v: num(r[selected]) })).filter(p => p.v > 0).reverse();
    }, [isCore, history.rows, single.rows, index.rows, selected]);
    const averages = useMemo(() => points.map((_, i) => (i >= 49 ? mean(points.slice(i - 49, i + 1).map(p => p.v)) : null)), [points]);
    const usable = RANGES.map(([key, n], i) => ({ key, label: key, disabled: i > 0 && points.length < RANGES[i - 1][1] * 1.6 }));
    const activeKey = usable.find(r => r.key === range && !r.disabled) ? range : [...usable].reverse().find(r => !r.disabled).key;
    const count = Math.min(points.length, RANGES.find(r => r[0] === activeKey)[1]);
    const shown = points.slice(-count);
    const avg = averages.slice(-count);
    const hasAvg = avg.some(v => v != null);

    const level = num(latest[selected]);
    const day = indexMove(index.rows, selected, 1);
    const prev = num(index.rows[1]?.[selected]);
    const period = shown.length > 1 ? pctChange(shown[shown.length - 1].v, shown[0].v) : null;
    const passed = checks.filter(c => c.ok).length;
    const mood = passed / checks.length >= 0.7 ? "Supportive" : passed / checks.length >= 0.4 ? "Mixed" : "Weak";

    return (
        <div className="te-panel te-hero">
            <div className="te-ixcol">
                <Segmented label="Index group" value={group} onChange={setGroup} options={[{ key: "core", label: "Market" }, { key: "sectors", label: "Sectors" }]} />
                <Body feed={index} height={370} isEmpty={!list.length} empty="No index prices for this session yet.">
                    <div className="te-ixlist">
                        {list.map(k => (
                            <button key={k} type="button" className="te-ix" aria-pressed={k === selected} onClick={() => onSelect(k)}>
                                <span style={{ minWidth: 0 }}><b>{INDEX_LABEL[k]}</b><small>{fmt(latest[k])}</small></span>
                                <Sparkline values={index.rows.map(r => num(r[k])).filter(v => v > 0).reverse()} color="var(--muted)" />
                                <Change v={indexMove(index.rows, k, 1)} />
                            </button>
                        ))}
                    </div>
                </Body>
            </div>

            <div>
                <div className="te-quote">
                    <div>
                        <h2>{INDEX_LABEL[selected]}</h2>
                        <div className="te-big">{fmt(level)}</div>
                        <div className="te-chg">
                            <Change v={day} /> <span>{level != null && prev != null ? `${fmtSigned(level - prev)} in 1 day` : ""}</span>
                            {period != null && <span style={{ marginLeft: 14 }}>{activeKey} <Change v={period} d={1} /></span>}
                        </div>
                    </div>
                    <Segmented label="Chart range" value={activeKey} onChange={setRange} options={usable} />
                </div>
                <Body feed={index} height={300} isEmpty={shown.length < 2} empty="Not enough history to draw this index yet.">
                    <LineChart
                        height={300}
                        dates={shown.map(p => p.date)}
                        series={[
                            { key: "v", label: INDEX_LABEL[selected], values: shown.map(p => p.v), color: "var(--accent)", area: true },
                            ...(hasAvg ? [{ key: "a", label: "50-day average", values: avg, color: "var(--s2)", thin: true }] : []),
                        ]}
                        tickFmt={t => t.toLocaleString("en-IN")}
                        valueFmt={v => fmt(v)}
                        label={`${INDEX_LABEL[selected]} over ${activeKey}, now ${fmt(level)}, ${fmtPct(period, 1)}`}
                    />
                    {hasAvg && (
                        <div className="te-legend" style={{ marginTop: 10 }}>
                            <span><i style={{ background: "var(--accent)" }} />{INDEX_LABEL[selected]}</span>
                            <span><i style={{ background: "var(--s2)" }} />50-day average</span>
                        </div>
                    )}
                </Body>
            </div>

            <div className="te-chkcol">
                <div className="te-ph" style={{ marginBottom: 8 }}><h2>Market checks</h2></div>
                {checksLoading ? <div className="te-skel" style={{ height: 320 }} /> : !checks.length ? <div className="te-state">No readings available yet.</div> : (
                    <>
                        <div className="te-score">
                            {checks.length >= CHECKS_NEEDED && <b>{mood}</b>}
                            <span>{passed} of {checks.length} positive{checks.length < CHECKS_NEEDED ? ". Other readings are missing." : ""}</span>
                        </div>
                        <div className="te-meter" aria-hidden="true">{checks.map((c, i) => <i key={c.label} className={i < passed ? "on" : ""} />)}</div>
                        <ul className="te-checks">
                            {checks.map(c => (
                                <li key={c.label}>
                                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={c.ok ? "pos" : "neg"} role="img" aria-label={c.ok ? "Positive" : "Negative"}>
                                        <path d={c.ok ? "M3.5 8.5l3 3 6-7" : "M4.5 4.5l7 7M11.5 4.5l-7 7"} />
                                    </svg>
                                    <span>{c.label}</span><span>{c.text}</span>
                                </li>
                            ))}
                        </ul>
                    </>
                )}
            </div>
        </div>
    );
}

// ─── SECTORS: HEATMAP ────────────────────────────────────────────────────────
const HEAT_RANGES = { "1D": { n: 1, cap: 2 }, "1W": { n: 5, cap: 5 }, "1M": { n: 21, cap: 10 } };

function SectorHeatmap({ D, index, size, onSelect }) {
    const [range, setRange] = useState("1D");
    const { n, cap } = HEAT_RANGES[range];
    const cells = SECTOR_KEYS.map(k => ({ k, v: indexMove(index.rows, k, n) })).filter(c => c.v != null).sort((a, b) => b.v - a.v);
    // Pick the column count that leaves the fewest gaps in the last row.
    const cols = { sm: [3], md: [6, 7, 8], lg: [5, 4, 6] }[size].reduce((a, b) => ((b - (cells.length % b)) % b < (a - (cells.length % a)) % a ? b : a));
    const pos = D.pos || (D.isDark ? "#34d399" : "#0e7a53"), neg = D.neg || (D.isDark ? "#f87171" : "#c23b3b");
    const bg = v => (Math.abs(v) < 0.005 ? "var(--fill)" : withAlpha(v > 0 ? pos : neg, 0.07 + Math.min(Math.abs(v) / cap, 1) * (D.isDark ? 0.43 : 0.35)));
    return (
        <div className="te-panel">
            <PanelHead title="Sector performance" note="Strongest first. Select a sector to chart it.">
                <Segmented label="Period" value={range} onChange={setRange} options={Object.keys(HEAT_RANGES).map(k => ({ key: k, label: k, disabled: index.rows.length <= HEAT_RANGES[k].n }))} />
            </PanelHead>
            <Body feed={index} height={420} isEmpty={!cells.length} empty="No sector index prices for this period yet.">
                <div className="te-heat" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
                    {cells.map(c => (
                        <button key={c.k} type="button" className="te-cell" title={`${INDEX_LABEL[c.k]}: ${fmtPct(c.v)}`} style={{ background: bg(c.v) }} onClick={() => onSelect(c.k)}>
                            <span>{INDEX_LABEL[c.k]}</span><b>{fmtPct(c.v)}</b>
                        </button>
                    ))}
                </div>
            </Body>
        </div>
    );
}

// ─── SECTORS: ROTATION MAP ───────────────────────────────────────────────────
// Same maths as the full Sector RRG page: strength is relative strength against
// its own average over the period, momentum is the change in relative strength.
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

const ROT_RANGES = [["10D", 10], ["1M", 21], ["3M", 63], ["6M", 126]];
const QUADS = {
    LEADING: { label: "Leading", tip: "Strong and rising" },
    WEAKENING: { label: "Weakening", tip: "Strong but losing momentum" },
    IMPROVING: { label: "Improving", tip: "Weak but gaining momentum" },
    LAGGING: { label: "Lagging", tip: "Weak and falling" },
};
const quadColor = (D, q) => ({
    LEADING: "var(--pos)", LAGGING: "var(--neg)",
    IMPROVING: D.isDark ? "#60a5fa" : "#2563eb", WEAKENING: D.isDark ? "#d08a1d" : "#d97706",
}[q]);

function groupSectorRs(rows) {
    const out = {};
    rows.forEach(r => {
        const rs = Number(r.rs);
        if (SECTOR_ROT_LABELS[r.sector] && rs > 0) (out[r.sector] || (out[r.sector] = [])).push({ date: r.date, rs });
    });
    Object.values(out).forEach(list => list.sort((a, b) => (a.date < b.date ? -1 : 1)));
    return out;
}
function rotationAt(pts, lookback, back = 0) {
    const n = pts.length - back;
    if (n < lookback + 1) return null;
    const now = pts[n - 1].rs;
    const avg = mean(pts.slice(n - lookback, n).map(p => p.rs));
    return { x: ((now - avg) / (avg || 1)) * 100, y: (now / pts[n - 1 - lookback].rs - 1) * 100 };
}
function computeRotation(bySector, lookback) {
    return Object.entries(bySector).map(([sector, pts]) => {
        const p = rotationAt(pts, lookback);
        if (!p) return null;
        const quad = p.x > 0 ? (p.y > 0 ? "LEADING" : "WEAKENING") : (p.y > 0 ? "IMPROVING" : "LAGGING");
        const tail = [10, 8, 6, 4, 2].map(b => rotationAt(pts, lookback, b)).filter(Boolean);
        return { sector, label: SECTOR_ROT_LABELS[sector], ...p, quad, tail: [...tail, p], date: pts[pts.length - 1].date };
    }).filter(Boolean);
}

function RotationMap({ D, feed, bySector, onNavigate }) {
    const [range, setRange] = useState("3M");
    const [focus, setFocus] = useState(null);   // sector under the pointer
    const [quad, setQuad] = useState(null);     // quadrant picked below the map
    const ref = useRef(null);
    const width = useWidth(ref);
    const points = useMemo(() => computeRotation(bySector, ROT_RANGES.find(r => r[0] === range)[1]), [bySector, range]);
    const H = width < 420 ? 330 : 390, pad = 6;
    const maxX = Math.max(0.5, ...points.map(p => Math.abs(p.x))) * 1.18;
    const maxY = Math.max(0.5, ...points.map(p => Math.abs(p.y))) * 1.18;
    const sx = v => pad + ((v + maxX) / (2 * maxX)) * (width - 2 * pad);
    const sy = v => pad + ((maxY - v) / (2 * maxY)) * (H - 2 * pad);

    // Label the outermost sectors first; skip any label that would overlap another label or dot.
    const labels = useMemo(() => {
        if (!width) return {};
        const dots = points.map(p => ({ p, cx: sx(p.x), cy: sy(p.y) }));
        const taken = dots.map(d => [d.cx - 6, d.cy - 6, d.cx + 6, d.cy + 6]);
        // keep the quadrant names clear
        taken.push([0, 0, 78, 22], [width - 60, 0, width, 22], [0, H - 22, 66, H], [width - 84, H - 22, width, H]);
        const out = {};
        [...dots].sort((a, b) => Math.hypot(b.p.x / maxX, b.p.y / maxY) - Math.hypot(a.p.x / maxX, a.p.y / maxY)).forEach(({ p, cx, cy }) => {
            const w = p.label.length * 6.3 + 4;
            const options = [["start", cx + 9, cy + 4], ["end", cx - 9, cy + 4], ["middle", cx, cy - 10], ["middle", cx, cy + 19]];
            for (const [anchor, lx, ly] of options) {
                const l = anchor === "start" ? lx : anchor === "end" ? lx - w : lx - w / 2;
                const box = [l, ly - 11, l + w, ly + 3];
                if (box[0] < 2 || box[2] > width - 2 || box[1] < 2 || box[3] > H - 2) continue;
                if (taken.some(t => box[0] < t[2] && box[2] > t[0] && box[1] < t[3] && box[3] > t[1])) continue;
                taken.push(box);
                out[p.sector] = { anchor, lx, ly };
                break;
            }
        });
        return out;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [points, width, H]);

    const active = points.find(p => p.sector === focus);
    const nearest = e => {
        const r = ref.current.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
        let best = null, dist = 28;
        points.forEach(p => { const d = Math.hypot(sx(p.x) - mx, sy(p.y) - my); if (d < dist) { best = p.sector; dist = d; } });
        setFocus(best);
    };
    const dim = p => (active ? active.sector !== p.sector : quad ? quad !== p.quad : false);
    const corner = (q, x, y, anchor) => <text x={x} y={y} textAnchor={anchor} style={{ fontWeight: 600, fill: "var(--sub)" }}>{QUADS[q].label}</text>;

    return (
        <div className="te-panel">
            <PanelHead title="Sector rotation" note="Right is stronger, up is gaining momentum" stack>
                <Segmented label="Period" value={range} onChange={setRange} options={ROT_RANGES.map(([k]) => ({ key: k, label: k }))} />
            </PanelHead>
            <Body feed={feed} height={420} isEmpty={!points.length} empty="Not enough history for this period yet. Try a shorter one.">
                <div className="te-plot" ref={ref} style={{ height: H }} role="img" onPointerMove={nearest} onPointerDown={nearest} onPointerLeave={() => setFocus(null)}
                    aria-label={Object.keys(QUADS).map(q => `${QUADS[q].label}: ${points.filter(p => p.quad === q).map(p => p.label).join(", ") || "none"}`).join(". ")}>
                    {width > 0 && (
                        <svg width={width} height={H} aria-hidden="true">
                            <rect x=".5" y=".5" width={width - 1} height={H - 1} rx="8" fill="var(--fill)" />
                            <line x1={sx(0)} x2={sx(0)} y1="0" y2={H} stroke="var(--line)" /><line x1="0" x2={width} y1={sy(0)} y2={sy(0)} stroke="var(--line)" />
                            {corner("IMPROVING", 10, 18, "start")}{corner("LEADING", width - 10, 18, "end")}
                            {corner("LAGGING", 10, H - 9, "start")}{corner("WEAKENING", width - 10, H - 9, "end")}
                            {active && <polyline points={active.tail.map(t => `${sx(Math.max(-maxX, Math.min(maxX, t.x)))},${sy(Math.max(-maxY, Math.min(maxY, t.y)))}`).join(" ")} fill="none" stroke={quadColor(D, active.quad)} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" opacity=".6" />}
                            {points.map(p => (
                                <g key={p.sector} opacity={dim(p) ? 0.22 : 1}>
                                    <circle cx={sx(p.x)} cy={sy(p.y)} r={focus === p.sector ? 6.5 : 5} fill={quadColor(D, p.quad)} stroke="var(--panel)" strokeWidth="2" />
                                    {labels[p.sector] && <text x={labels[p.sector].lx} y={labels[p.sector].ly} textAnchor={labels[p.sector].anchor} style={{ fill: "var(--text)" }}>{p.label}</text>}
                                </g>
                            ))}
                        </svg>
                    )}
                    {active && (
                        <div className="te-tip" style={{ top: Math.min(Math.max(sy(active.y) - 40, 4), H - 96), ...(active.x > 0 ? { right: width - sx(active.x) + 14 } : { left: sx(active.x) + 14 }) }}>
                            <b>{active.label}</b>
                            <div><span>Strength</span><b>{fmtPct(active.x, 1)}</b></div>
                            <div><span>Momentum</span><b>{fmtPct(active.y, 1)}</b></div>
                            {QUADS[active.quad].tip}
                        </div>
                    )}
                </div>
                <div className="te-quads">
                    {Object.keys(QUADS).map(q => (
                        <button key={q} type="button" className="te-quad" aria-pressed={quad === q} title={QUADS[q].tip} onClick={() => setQuad(quad === q ? null : q)}>
                            <b><i style={{ background: quadColor(D, q) }} />{points.filter(p => p.quad === q).length}</b>{QUADS[q].label}
                        </button>
                    ))}
                </div>
                <div className="te-tfoot">
                    <span>{dayLabel(points[0]?.date, true)}</span>
                    <button type="button" className="te-link" onClick={() => onNavigate?.("technical", "rotation")}>Open sector RRG</button>
                </div>
            </Body>
        </div>
    );
}

// ─── MONEY FLOW AND VALUATION ────────────────────────────────────────────────
function FlowPanel({ feed, onNavigate }) {
    const ref = useRef(null);
    const width = useWidth(ref);
    const [hover, setHover] = useState(null);
    const rows = feed.rows.map(r => ({ date: r.date, fii: num(r.fii_net), dii: num(r.dii_net) })).filter(r => r.fii != null || r.dii != null).reverse();
    const n = rows.length, last = rows[n - 1];
    const sum = (k, d) => rows.slice(-d).reduce((s, r) => s + (r[k] || 0), 0);
    const vals = rows.flatMap(r => [r.fii || 0, r.dii || 0]);
    const hi = Math.max(0, ...vals), lo = Math.min(0, ...vals), H = 188, padB = 22, padR = 44;
    const y = v => 6 + ((hi - v) / (hi - lo || 1)) * (H - padB - 12);
    const w = Math.max(width - padR, 1), slot = w / (n || 1), bw = Math.max(2, Math.min(9, (slot - 6) / 2));
    const bar = (v, x, c) => {
        if (!v) return null;
        const h = Math.max(1, Math.abs(y(v) - y(0))), r = Math.min(3, h, bw / 2), y0 = y(0), s = v > 0 ? -1 : 1;
        return <path d={`M${x},${y0}v${s * (h - r)}q0,${s * r} ${r},${s * r}h${bw - 2 * r}q${r},0 ${r},${-s * r}v${-s * (h - r)}z`} fill={c} />;
    };
    const at = hover != null ? rows[hover] : null;
    const show = i => setHover(Math.max(0, Math.min(n - 1, i)));
    const move = e => show(Math.floor((e.clientX - ref.current.getBoundingClientRect().left) / slot));
    return (
        <div className="te-panel">
            <PanelHead title="Institutional flows" note={last ? `Cash market, net, ${dayLabel(last.date)}` : "Cash market, net"} action="Open flow desk" onAction={() => onNavigate?.("financial", "fiidii")} />
            <Body feed={feed} height={290} isEmpty={!n} empty="No FII or DII figures published yet.">
                {last && <div className="te-stat">
                    <div><b className={toneClass(last.fii)}>{fmtCr(last.fii)}</b>FII</div>
                    <div><b className={toneClass(last.dii)}>{fmtCr(last.dii)}</b>DII</div>
                </div>}
                <div className="te-legend" style={{ marginBottom: 6 }}>
                    <span><i className="sq" style={{ background: "var(--s1)" }} />FII</span><span><i className="sq" style={{ background: "var(--s2)" }} />DII</span>
                </div>
                <div className="te-plot" ref={ref} style={{ height: H }} tabIndex={0} role="img" aria-label={`Daily FII and DII net flows, last ${n} sessions`}
                    onPointerMove={move} onPointerDown={move} onPointerLeave={() => setHover(null)} onBlur={() => setHover(null)}
                    onKeyDown={e => { const s = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (s) { e.preventDefault(); show((hover ?? n - 1) + (hover == null ? 0 : s)); } }}>
                    {width > 0 && (
                        <svg width={width} height={H} aria-hidden="true">
                            {niceTicks(lo, hi, 3).map(t => <g key={t}><line x1="0" x2={w} y1={y(t)} y2={y(t)} stroke={t === 0 ? "var(--muted)" : "var(--hair)"} /><text x={w + 8} y={y(t) + 4}>{t === 0 ? "0" : `${t < 0 ? MINUS : ""}${Math.abs(t / 1000)}k`}</text></g>)}
                            {rows.map((r, i) => {
                                const x = i * slot + (slot - 2 * bw - 2) / 2;
                                return <g key={r.date} opacity={hover == null || hover === i ? 1 : 0.35}>{bar(r.fii, x, "var(--s1)")}{bar(r.dii, x + bw + 2, "var(--s2)")}</g>;
                            })}
                            {n > 0 && <><text x="0" y={H - 3}>{dayLabel(rows[0].date)}</text><text x={w} y={H - 3} textAnchor="end">{dayLabel(last.date)}</text></>}
                        </svg>
                    )}
                    {at && <div className="te-tip" style={{ top: -8, ...(hover > n / 2 ? { right: width - hover * slot + 8 } : { left: (hover + 1) * slot + 8 }) }}>
                        {dayLabel(at.date, true)}<div><span>FII</span><b>{fmtCr(at.fii)}</b></div><div><span>DII</span><b>{fmtCr(at.dii)}</b></div>
                    </div>}
                </div>
                <div className="te-foot">Last {n} sessions: FII <b>{fmtCr(sum("fii", 20))}</b>, DII <b>{fmtCr(sum("dii", 20))}</b></div>
            </Body>
        </div>
    );
}

function BreadthPanel({ feed, onNavigate }) {
    const rows = useMemo(() => [...feed.rows].reverse(), [feed.rows]);
    const last = rows[rows.length - 1] || {};
    const month = rows[rows.length - 22];
    const delta = month ? num(last.above_sma50) - num(month.above_sma50) : null;
    return (
        <div className="te-panel">
            <PanelHead title="Market breadth" note="Share of NSE stocks above their averages" action="Open breadth" onAction={() => onNavigate?.("technical", "breadth")} />
            <Body feed={feed} height={290} isEmpty={!rows.length} empty="No breadth readings yet.">
                <div className="te-stat">
                    <div><b>{fmt(num(last.above_sma50), 1)}%</b>above 50-day</div>
                    <div><b>{fmt(num(last.above_sma200), 1)}%</b>above 200-day</div>
                </div>
                <div className="te-legend" style={{ marginBottom: 6 }}>
                    <span><i style={{ background: "var(--s1)" }} />50-day</span><span><i style={{ background: "var(--s2)" }} />200-day</span>
                </div>
                <LineChart height={188} domain={[0, 100]} dates={rows.map(r => r.date)} refLine={{ value: 50 }}
                    series={[
                        { key: "50", label: "Above 50-day", values: rows.map(r => num(r.above_sma50)), color: "var(--s1)" },
                        { key: "200", label: "Above 200-day", values: rows.map(r => num(r.above_sma200)), color: "var(--s2)" },
                    ]}
                    tickFmt={t => `${t}%`} valueFmt={v => `${fmt(v, 1)}%`} label="Share of stocks above their 50-day and 200-day averages" />
                <div className="te-foot">
                    Near 52-week high <b>{fmt(num(last.near_52w_high), 1)}%</b>, near low <b>{fmt(num(last.near_52w_low), 1)}%</b>
                    {delta != null && Number.isFinite(delta) && <>. 50-day reading <b>{fmtSigned(delta, 1)} pts</b> in a month</>}
                </div>
            </Body>
        </div>
    );
}

function ValuationPanel({ feed }) {
    const rows = useMemo(() => feed.rows.map(r => ({ date: r.date, v: num(r.pe_ratio) })).filter(r => r.v != null).reverse(), [feed.rows]);
    const values = rows.map(r => r.v);
    const now = values[values.length - 1], avg = mean(values), gap = pctChange(now, avg);
    const rank = values.length ? Math.round((values.filter(v => v <= now).length / values.length) * 100) : null;
    return (
        <div className="te-panel">
            <PanelHead title="Nifty 50 valuation" note="Trailing price to earnings, monthly" />
            <Body feed={feed} height={290} isEmpty={rows.length < 2} empty="No P/E readings yet.">
                <div className="te-stat">
                    <div><b>{fmt(now)}</b>P/E now</div>
                    <div><b>{fmt(avg)}</b>{rows.length}-month average</div>
                </div>
                <div className="te-legend" style={{ marginBottom: 6 }}>
                    <span><i style={{ background: "var(--accent)" }} />P/E</span><span><i style={{ background: "var(--muted)", height: 1 }} />Average</span>
                </div>
                <LineChart height={188} dates={rows.map(r => r.date)} refLine={{ value: avg }}
                    series={[{ key: "pe", label: "P/E", values, color: "var(--accent)", area: true }]}
                    tickFmt={t => fmt(t, t % 1 ? 1 : 0)} valueFmt={v => fmt(v)} xLabel={monthLabel} tipLabel={monthLabel} label={`Nifty 50 P/E, now ${fmt(now)}`} />
                <div className="te-foot">
                    {Math.abs(gap) < 1 ? "In line with its average" : <><b>{fmt(Math.abs(gap), 1)}%</b> {gap > 0 ? "above" : "below"} its average</>}, higher than or equal to <b>{rank}%</b> of these months
                </div>
            </Body>
        </div>
    );
}

// ─── GLOBAL CUES ─────────────────────────────────────────────────────────────
const MACRO = [
    { sym: "USDINR=X", label: "USD / INR", pre: "\u20B9", feed: "macro" },
    { sym: "BZ=F", label: "Brent crude", pre: "$", feed: "macro" },
    { sym: "DX-Y.NYB", label: "US dollar index", pre: "", feed: "macro" },
    { sym: "GC=F", label: "Gold, per oz", pre: "$", feed: "metals" },
    { sym: "SI=F", label: "Silver, per oz", pre: "$", feed: "metals" },
    { sym: "US10Y", label: "US 10-year yield", post: "%", feed: "yields" },
];

function GlobalCues({ token }) {
    const ref = useRef(null);
    const near = useNear(ref);
    const opt = { ttl: TTL.medium, enabled: near };
    const macro = useFeed(SRC.macro, token, opt), metals = useFeed(SRC.metals, token, opt);
    const yields = useFeed(SRC.yields, token, opt), india = useFeed(SRC.metalsIndia, token, opt);
    const feeds = { macro, metals, yields };

    const series = useMemo(() => {
        const out = {};
        const add = (sym, date, v) => { if (v != null && date) (out[sym] || (out[sym] = new Map())).set(date, v); };
        macro.rows.forEach(r => add(r.symbol, r.observation_date, num(r.close_price)));
        metals.rows.forEach(r => add(r.symbol, r.observation_date, num(r.price)));
        yields.rows.forEach(r => add("US10Y", r.observation_date, num(r.yield_10y)));
        return Object.fromEntries(Object.entries(out).map(([k, m]) => [k, [...m].sort((a, b) => (a[0] < b[0] ? -1 : 1)).slice(-260)]));
    }, [macro.rows, metals.rows, yields.rows]);

    const inr = sym => num(india.rows.find(r => r.symbol === sym && num(r.price) != null)?.price);
    const g24 = inr("GOLD_IN_24K"), silver = inr("SILVER_IN");
    const y = yields.rows[0], spread = num(y?.yield_10y) != null && num(y?.yield_2y) != null ? (y.yield_10y - y.yield_2y) * 100 : null;
    const extra = {
        "GC=F": g24 != null && `India 24K \u20B9${fmt(g24, 0)} per g`,
        "SI=F": silver != null && `India \u20B9${fmt(silver, 0)} per kg`,
        US10Y: spread != null && `10Y less 2Y ${fmtSigned(spread, 0, " bps")}`,
    };

    return (
        <div className="te-panel te-macro" ref={ref}>
            {MACRO.map(m => {
                const f = feeds[m.feed], s = series[m.sym] || [], v = s.map(p => p[1]);
                const now = v[v.length - 1], prev = v[v.length - 2], bps = m.sym === "US10Y";
                const day = prev == null ? null : bps ? (now - prev) * 100 : pctChange(now, prev);
                const lo = Math.min(...v), hi = Math.max(...v), at = hi > lo ? ((now - lo) / (hi - lo)) * 100 : 50;
                const m1 = v[v.length - 22];
                return (
                    <div key={m.sym}>
                        <h3>{m.label}</h3>
                        {f.loading ? <div className="te-skel" style={{ height: 104, marginTop: 8 }} /> : !v.length ? (
                            <small>{f.failed ? <button type="button" className="te-link" onClick={f.retry}>Try loading again</button> : "No prices yet"}</small>
                        ) : (
                            <>
                                <div className="v">{m.pre}{fmt(now)}{m.post}</div>
                                <div className="c">
                                    <span className={toneClass(day == null ? null : Number(day.toFixed(bps ? 0 : 2)))} style={{ fontWeight: 600, color: undefined }}>{bps ? fmtSigned(day, 0, " bps") : fmtPct(day)}</span>
                                    <span> {dayLabel(s[s.length - 1][0])}</span>
                                </div>
                                <Sparkline values={v} width={200} height={34} stretch />
                                <span className="te-range" style={{ marginTop: 12 }} title={`1-year range ${fmt(lo)} to ${fmt(hi)}`}><i style={{ left: `${at}%` }} /></span>
                                <small>{extra[m.sym] || (m1 ? `1M ${fmtPct(pctChange(now, m1), 1)}` : "\u00A0")}</small>
                            </>
                        )}
                    </div>
                );
            })}
        </div>
    );
}

// ─── STOCKS: MOVERS ──────────────────────────────────────────────────────────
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

const MOVER_TABS = [["gainers", "Gainers"], ["losers", "Losers"], ["volume", "Volume"], ["near_high", "52W high"], ["near_low", "52W low"]];
const MOVER_EMPTY = "No stocks to show for this session yet.";

function RangeCell({ row }) {
    const { ltp, low_52w: lo, high_52w: hi } = row;
    if (!(hi > lo)) return DASH;
    const at = Math.max(0, Math.min(100, ((ltp - lo) / (hi - lo)) * 100));
    return <span className="te-range" title={`52-week range ${fmt(lo)} to ${fmt(hi)}`}><i style={{ left: `${at}%` }} /></span>;
}

function MoversPanel({ D, token, allowed, small }) {
    const [tab, setTab] = useState("gainers");
    const [count, setCount] = useState(10);
    const feed = useFeed(SRC.movers[tab], token, { ttl: TTL.fast });
    const rows = useMemo(() => {
        const seen = new Set();
        const list = tab === "volume"
            ? feed.rows.map(r => ({ ...r, ltp: num(r.close), volume_ratio: num(r.volume_ratio), intraday: num(r.open) > 0 ? pctChange(num(r.close), num(r.open)) : null }))
                .filter(r => !isETF(r) && !isLiquidFund(r) && isAllowedTicker(r.ticker, allowed))
            : processMoversRows(tab, feed.rows, allowed);
        return list.filter(r => r.ticker && !seen.has(r.ticker) && seen.add(r.ticker));
    }, [feed.rows, tab, allowed]);
    const visible = useMemo(() => rows.slice(0, count), [rows, count]);
    useNames(visible.map(r => r.ticker), token);

    const columns = useMemo(() => {
        const price = { key: "ltp", label: "Price", width: small ? 84 : 104, value: r => r.ltp, render: r => fmt(r.ltp) };
        if (tab === "volume") return [
            nameCol, price,
            ...(small ? [] : [{ key: "intra", label: "From open", width: 100, value: r => r.intraday, render: r => <span className="chg"><Change v={r.intraday} /></span> }]),
            { key: "vr", label: "Volume vs 20-day", width: small ? 112 : 136, value: r => r.volume_ratio, render: r => (r.volume_ratio == null ? DASH : <b style={{ fontWeight: 600 }}>{fmt(r.volume_ratio, 1)}x</b>) },
        ];
        const near = tab === "near_high" || tab === "near_low";
        return [
            nameCol, price,
            { key: "chg", label: "Change", width: small ? 80 : 90, value: r => r.change_pct, render: r => <span className="chg"><Change v={r.change_pct} /></span> },
            ...(near ? [{ key: "dist", label: tab === "near_high" ? "From high" : "From low", width: small ? 78 : 88, value: r => r.dist_pct, render: r => fmtPct(r.dist_pct, 1) }] : []),
            ...(small ? [] : [{ key: "range", label: "52-week range", width: 128, render: r => <RangeCell row={r} /> }]),
        ];
    }, [tab, small]);

    return (
        <div className="te-panel">
            <PanelHead title="Market movers" stack>
                <Segmented label="Movers list" value={tab} onChange={k => { setTab(k); setCount(10); }} options={MOVER_TABS.map(([key, label]) => ({ key, label }))} />
            </PanelHead>
            <Body feed={feed} height={500} isEmpty={!rows.length} empty={MOVER_EMPTY}>
                <StockTable key={tab} T={D} rows={visible} columns={columns} label={`Market movers: ${MOVER_TABS.find(t => t[0] === tab)[1]}`} />
                <div className="te-tfoot">
                    <span>Showing {visible.length} of {rows.length}</span>
                    {visible.length < rows.length && <button type="button" className="te-link" onClick={() => setCount(c => c + 20)}>Show more</button>}
                </div>
            </Body>
        </div>
    );
}

// ─── STOCKS: RELATIVE STRENGTH LEADERS ───────────────────────────────────────
function LeadersPanel({ D, token, allowed, small, onNavigate }) {
    const [tab, setTab] = useState("stocks");
    const stocks = useFeed(SRC.rsStocks, token, { ttl: TTL.slow });
    const industries = useFeed(SRC.rsIndustries, token, { ttl: TTL.slow });
    const quality = useFeed(SRC.quality, token, { ttl: TTL.slow, enabled: tab === "quality" });
    const best = useMemo(() => quality.rows.filter(r => !isETF(r) && isAllowedTicker(r.ticker, allowed))
        .map(r => ({ ...r, rs_rating: num(r.rs_rating), overall_score: num(r.overall_score), pe: num(r.pe) })).slice(0, 10), [quality.rows, allowed]);
    const rows = useMemo(() => stocks.rows.filter(r => !isETF(r) && isAllowedTicker(r.ticker, allowed))
        .map(r => ({ ...r, rs_rating: num(r.rs_rating), ret_3m: num(r.ret_3m), ret_6m: num(r.ret_6m) })).slice(0, 10), [stocks.rows, allowed]);
    useNames(rows.map(r => r.ticker), token);
    // Share of an industry's stocks with RS of 85+. Tiny industries would top the list on one stock, so need five.
    const ranked = useMemo(() => industries.rows.map(r => {
        const count = num(r.count) || 0, total = num(r.total) || 0;
        return { name: String(r.industry || "").trim(), count, total, share: total ? (count / total) * 100 : 0 };
    }).filter(r => r.name && r.total >= 5 && r.count > 0).sort((a, b) => b.share - a.share).slice(0, 10), [industries.rows]);

    const columns = useMemo(() => [
        nameCol,
        { key: "rs", label: "RS", width: 58, value: r => r.rs_rating, render: r => <Rs v={r.rs_rating} /> },
        { key: "r3", label: "3M", width: 78, value: r => r.ret_3m, render: r => <Change v={r.ret_3m} d={1} /> },
        ...(small ? [] : [{ key: "r6", label: "6M", width: 78, value: r => r.ret_6m, render: r => <Change v={r.ret_6m} d={1} /> }]),
    ], [small]);
    const qualityCols = useMemo(() => [
        nameCol,
        { key: "score", label: "Score", width: 66, value: r => r.overall_score, render: r => <b style={{ fontWeight: 600 }}>{fmt(r.overall_score, 0)}</b> },
        { key: "rs", label: "RS", width: 58, value: r => r.rs_rating, render: r => <Rs v={r.rs_rating} /> },
        ...(small ? [] : [{ key: "pe", label: "P/E", width: 70, value: r => r.pe, render: r => fmt(r.pe, 1) }]),
    ], [small]);
    const byStock = tab === "stocks";
    return (
        <div className="te-panel">
            <PanelHead title="Strength leaders" stack={small}>
                <Segmented label="Leaders by" value={tab} onChange={setTab} options={[{ key: "stocks", label: "Stocks" }, { key: "quality", label: "Quality" }, { key: "industries", label: "Industries" }]} />
            </PanelHead>
            {byStock ? (
                <Body feed={stocks} height={500} isEmpty={!rows.length} empty="No relative strength ratings yet.">
                    <StockTable T={D} rows={rows} columns={columns} label="Stocks with the highest relative strength" />
                </Body>
            ) : tab === "quality" ? (
                <Body feed={quality} height={500} isEmpty={!best.length} empty="No stock has both a fundamental score and RS of 80 or higher right now.">
                    <StockTable T={D} rows={best} columns={qualityCols} label="High fundamental score with RS 80 or higher" />
                </Body>
            ) : (
                <Body feed={industries} height={500} isEmpty={!ranked.length} empty="No industry has a stock rated 85 or higher right now.">
                    <table className="te-tbl" aria-label="Industries by share of stocks with RS 85 or higher">
                        <colgroup><col /><col style={{ width: small ? 70 : 100 }} /><col style={{ width: 80 }} /></colgroup>
                        <thead><tr><th scope="col">Industry</th><th scope="col">Share</th><th scope="col">RS 85+</th></tr></thead>
                        <tbody>{ranked.map(r => (
                            <tr key={r.name} tabIndex={0} onClick={() => onNavigate?.("technical", "industries")} onKeyDown={e => { if (e.key === "Enter") onNavigate?.("technical", "industries"); }}>
                                <td title={r.name} style={{ fontWeight: 600 }}>{r.name}</td>
                                <td><span className="te-bar" title={`${fmt(r.share, 0)}%`}><i style={{ width: `${r.share}%` }} /></span></td>
                                <td>{r.count} of {r.total}</td>
                            </tr>
                        ))}</tbody>
                    </table>
                </Body>
            )}
            <div className="te-tfoot">
                <span>{byStock ? "RS compares price performance, 1 to 99" : tab === "quality" ? "Best overall score with RS 80+, above \u20B9500 Cr" : "Industries with five or more stocks"}</span>
                {tab === "quality" ? <button type="button" className="te-link" onClick={() => onNavigate?.("financial", "screener")}>Open screener</button>
                    : <button type="button" className="te-link" onClick={() => onNavigate?.("technical", "industries")}>Open industry ranks</button>}
            </div>
        </div>
    );
}

// ─── SETUPS ──────────────────────────────────────────────────────────────────
const LEAD_COLS = "ticker,name,close,rs_rating,ret_3m,ret_6m,ret_12m,rel_vol,pct_from_high,sma50,sma150,sma200";
const screen = s => {
    const dir = s.asc ? "asc" : "desc", limit = s.limit || 200;
    return { limit, ...s, path: `${s.table}?select=${s.select || `${LEAD_COLS},${s.score}`}${s.where || ""}&order=${s.score}.${dir}.nullslast&limit=${limit}` };
};
const SCREENS = [
    screen({ key: "trend", title: "Trend Template", short: "Trend", note: "Passes all 8 of Minervini's trend criteria", table: "minervini_screen", score: "rs_rating", limit: 500,
        select: "ticker,stock_name,rs_rating,rel_vol,ret_3m,ret_6m,ret_12m,adj_close,w52_high,w52_low,sma50,sma150,sma200,passes_all", where: "&passes_all=eq.true", price: "adj_close", hideScore: true }),
    screen({ key: "htf", title: "High Tight Flag", short: "HTF", note: "Sharp advance holding a shallow, tightening flag", table: "leadership_high_tight_flag", score: "high_tight_flag_score", scoreLabel: "Score" }),
    screen({ key: "vcp", title: "Volatility Contraction", short: "VCP", note: "Range tightening step by step on shrinking volume", table: "leadership_vcp", score: "vcp_score", scoreLabel: "Score" }),
    screen({ key: "tight", title: "Weekly Tight Base", short: "Tight base", note: "Four weeks of narrowing range on light volume", table: "leadership_weekly_tight", score: "weekly_tight_score", scoreLabel: "Score" }),
    screen({ key: "pullback", title: "Pullback to 50DMA", short: "Pullback", note: "Stage 2 leaders pulling back to a rising 50-day average", table: "pullback_to_50dma", score: "pct_from_50dma", scoreLabel: "From 50DMA", pct: true, asc: true }),
    screen({ key: "gap", title: "Fresh Gap Breakout", short: "Gap", note: "Gapped above a prior base on a volume surge", table: "fresh_gap_breakout", score: "current_vs_breakout_pct", scoreLabel: "Vs breakout", pct: true,
        select: "ticker,name,current_price,current_vs_breakout_pct,rs_rating,current_volume_ratio_10w", price: "current_price", vol: "current_volume_ratio_10w" }),
    screen({ key: "adx", title: "ADX Momentum", short: "ADX", note: "Strong trend with a widening +DI over \u2212DI", table: "adx_di_screen", score: "di_spread", scoreLabel: "DI spread", dp: 1 }),
    screen({ key: "rsi", title: "RSI Momentum", short: "RSI", note: "RSI rising over five sessions", table: "rsi_momentum_screen", score: "rsi_change_5d", scoreLabel: "RSI, 5D", signed: true }),
];
const SETUP_ROWS = 8;

function SetupsPanel({ D, token, allowed, small, size, onNavigate, onLogin }) {
    const ref = useRef(null);
    const near = useNear(ref);
    const [active, setActive] = useState("multi");
    // SCREENS is a constant list, so the number and order of these hooks never changes.
    // eslint-disable-next-line react-hooks/rules-of-hooks
    const feeds = SCREENS.map(s => useFeed(s.path, token, { ttl: TTL.slow, enabled: near }));
    const stamp = feeds.map(f => f.rows);

    // Some screen rows carry no RS rating. Fill those from stock_ratios, the app's main source for it.
    const rsMissing = feeds.some(f => f.rows.some(r => r.rs_rating == null));
    const ratings = useFeed(SRC.rsRatings, token, { ttl: TTL.slow, enabled: near && rsMissing });
    const rsByTicker = useMemo(() => new Map(ratings.rows.map(r => [r.ticker, num(r.rs_rating)])), [ratings.rows]);

    const lists = useMemo(() => Object.fromEntries(SCREENS.map((s, i) => {
        const seen = new Set();
        const rows = feeds[i].rows.filter(r => isAllowedTicker(r.ticker, allowed) && !seen.has(r.ticker) && seen.add(r.ticker)).map(r => ({
            ...r, name: r.stock_name || r.name || null, price: num(r[s.price || "close"]), rs: num(r.rs_rating) ?? rsByTicker.get(r.ticker) ?? null, vol: num(r[s.vol || "rel_vol"]), score: num(r[s.score]), r3: num(r.ret_3m),
        }));
        // Ranked by RS, so sort again now that the gaps are filled; unrated stocks go last.
        if (s.score === "rs_rating") rows.sort((a, b) => (b.rs ?? -1) - (a.rs ?? -1));
        return [s.key, rows];
        // eslint-disable-next-line react-hooks/exhaustive-deps
    })), [...stamp, allowed, rsByTicker]);

    // Stocks that qualify on two or more screens at once.
    const multi = useMemo(() => {
        const by = new Map();
        SCREENS.forEach(s => lists[s.key].forEach(r => {
            const m = by.get(r.ticker) || { ticker: r.ticker, name: null, price: null, rs: null, vol: null, r3: null, hits: [] };
            ["name", "price", "rs", "vol", "r3"].forEach(k => { if (m[k] == null) m[k] = r[k]; });
            m.hits.push(s.short);
            by.set(r.ticker, m);
        }));
        return [...by.values()].filter(m => m.hits.length > 1).sort((a, b) => b.hits.length - a.hits.length || (b.rs || 0) - (a.rs || 0));
    }, [lists]);

    const s = SCREENS.find(x => x.key === active);
    const pending = feeds.some(f => f.loading), failed = feeds.filter(f => f.failed);
    const feed = s ? feeds[SCREENS.indexOf(s)] : {
        loading: pending, failed: failed.length === feeds.length, retry: () => failed.forEach(f => f.retry()),
    };
    const rows = s ? lists[s.key] : multi;
    const visible = useMemo(() => rows.slice(0, SETUP_ROWS), [rows]);
    useNames(visible.map(r => r.ticker), token);
    const total = (key, i) => (feeds[i].loading ? "" : feeds[i].failed ? DASH : `${lists[key].length}${feeds[i].rows.length >= SCREENS[i].limit ? "+" : ""}`);

    const columns = useMemo(() => {
        const base = [nameCol, { key: "price", label: "Price", width: small ? 82 : 104, value: r => r.price, render: r => fmt(r.price, small ? 0 : 2) }];
        const rs = { key: "rs", label: "RS", width: 62, value: r => r.rs, render: r => <Rs v={r.rs} /> };
        const medium = size === "md";
        const rest = small ? [] : [
            ...(medium && !s ? [] : [{ key: "vol", label: "Rel. volume", width: 104, value: r => r.vol, render: r => (r.vol == null ? DASH : `${fmt(r.vol, 1)}x`) }]),
            { key: "r3", label: "3M", width: 84, value: r => r.r3, render: r => <Change v={r.r3} d={1} /> },
        ];
        if (!s) return [...base, rs, ...rest, {
            key: "hits", label: "Screens", width: small ? 74 : medium ? 200 : 300, value: r => r.hits.length,
            render: r => (small ? r.hits.length : <span className="te-tags" title={r.hits.join(", ")}>{r.hits.slice(0, medium ? 2 : 4).map(h => <span key={h}>{h}</span>)}{r.hits.length > (medium ? 2 : 4) && <span>+{r.hits.length - (medium ? 2 : 4)}</span>}</span>),
        }];
        const score = s.hideScore ? [] : [{
            key: "score", label: s.scoreLabel, width: small ? 88 : 108, value: r => r.score,
            render: r => (s.pct ? fmtPct(r.score, 1) : s.signed ? fmtSigned(r.score, 1) : fmt(r.score, s.dp || 0)),
        }];
        return [...base, rs, ...rest.filter(c => c.key !== "r3" || !s.select || s.select.includes("ret_3m")), ...score];
    }, [s, small, size]);

    const more = rows.length > visible.length;
    return (
        <div className="te-panel" ref={ref}>
            <PanelHead title="Chart setups" note="Your eight pattern screens, and the stocks that show up on more than one" />
            <div className="te-setups">
                <div className="te-rail" role="group" aria-label="Screens">
                    <button type="button" aria-pressed={!s} onClick={() => setActive("multi")}><span>On several screens</span><span>{pending ? "" : feed.failed && !s ? DASH : multi.length}</span></button>
                    {SCREENS.map((x, i) => (
                        <button key={x.key} type="button" aria-pressed={active === x.key} onClick={() => setActive(x.key)}><span>{x.title}</span><span>{total(x.key, i)}</span></button>
                    ))}
                </div>
                <div style={{ minWidth: 0 }}>
                    <h3>{s ? s.title : "On several screens"}</h3>
                    <p>{s ? s.note : "Ranked by how many screens each stock passes, then by RS"}{!s && failed.length > 0 && !feed.failed ? `. ${failed.length} of ${feeds.length} screens didn't load.` : ""}</p>
                    <Body feed={feed} height={400} isEmpty={!rows.length} empty={s ? "No stock qualifies for this screen today." : "No stock is on more than one screen today."}>
                        <StockTable key={active} T={D} rows={visible} columns={columns} label={s ? s.title : "Stocks on several screens"} />
                        <div className="te-tfoot">
                            <span>Showing {visible.length} of {rows.length}</span>
                            {token ? <button type="button" className="te-link" onClick={() => onNavigate?.("technical", "screens")}>Open all screens</button>
                                : more && <button type="button" className="te-link" onClick={() => onLogin?.()}>Log in to see all {rows.length}</button>}
                        </div>
                    </Body>
                </div>
            </div>
        </div>
    );
}

// ─── YOUR DESK: WATCHLIST AND WHAT HAPPENED TO IT ────────────────────────────
/** User id from the login token. Private feeds put it in the URL, so one user's cache is never shown to another. */
function userIdFrom(token) {
    try {
        const part = String(token).split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
        return JSON.parse(atob(part.padEnd(Math.ceil(part.length / 4) * 4, "="))).sub || null;
    } catch { return null; }
}

const inChunks = (list, n = 60) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));
const stageLabel = raw => { const m = /([1-4])/.exec(String(raw || "")); return m ? `Stage ${m[1]}` : DASH; };

/** Timestamps without a zone are read as IST. Returns { ms, label }. */
function whenIST(raw) {
    const s = String(raw || "");
    if (!isoDay(s)) return { ms: 0, label: "" };
    const hasTime = /\d{2}:\d{2}/.test(s), hasZone = /(Z|[+-]\d{2}(:?\d{2})?)$/.test(s.slice(10));
    if (!hasTime) return { ms: Date.parse(`${isoDay(s)}T00:00:00+05:30`), label: dayLabel(s) };
    const iso = s.replace(" ", "T").replace(/([+-]\d{2})$/, "$1:00");
    const ms = Date.parse(hasZone ? iso : `${iso}+05:30`);
    if (!Number.isFinite(ms)) return { ms: 0, label: dayLabel(s) };
    const ist = new Date(ms + 330 * MIN).toISOString();
    const time = ist.slice(11, 16);
    return { ms, label: time === "00:00" ? dayLabel(ist) : `${dayLabel(ist)}, ${time}` };
}
const safeUrl = u => (/^https?:\/\//i.test(String(u || "")) ? u : null);

/** items: [{ id, ticker, name, tag, text, ms, label, url }] */
function EventList({ items, linkLabel = "Open" }) {
    const openTicker = React.useContext(OpenTickerContext);
    return (
        <ul className="te-events">
            {items.map(e => (
                <li key={e.id}>
                    <div className="top">
                        <button type="button" onClick={ev => openTickerFromEvent(ev, e.ticker, openTicker)}>{_nameMap.get(e.ticker) || e.name || e.ticker}</button>
                        {e.tag && <span className="tag">{e.tag}</span>}
                        <time>{e.label}</time>
                    </div>
                    {(e.text || e.url) && <p><span title={e.text}>{e.text}</span>{e.url && <a href={e.url} target="_blank" rel="noopener noreferrer">{linkLabel}</a>}</p>}
                </li>
            ))}
        </ul>
    );
}

const ANN_COLS = "seq_id,symbol,company_name,category,announcement_text,announcement_datetime,attachment_url";
const announcementItem = r => ({
    id: `a${r.seq_id}`, ticker: r.symbol, name: r.company_name, tag: r.category, text: r.announcement_text === r.category ? "" : r.announcement_text,
    url: safeUrl(r.attachment_url), ...whenIST(r.announcement_datetime),
});

function DeskSection({ D, token, userId, small, onNavigate }) {
    const ref = useRef(null);
    const near = useNear(ref);
    const [picked, setPicked] = useState(null);
    const [count, setCount] = useState(10);
    // Short lifetime: an edit made on the Watchlist page shows up on the next visit.
    const lists = useFeed(`watchlists?select=id,name,sort_order&user_id=eq.${userId}&order=sort_order.asc.nullslast,created_at.asc`, token, { ttl: MIN / 4 });
    const active = lists.rows.find(l => l.id === picked) || lists.rows[0];
    const items = useFeed(`watchlist_items?select=ticker,is_starred,added_at&watchlist_id=eq.${active?.id}&order=is_starred.desc.nullslast,added_at.desc`, token, { ttl: MIN / 4, enabled: !!active });
    const tickers = useMemo(() => [...new Set(items.rows.map(r => String(r.ticker || "").trim().toUpperCase()).filter(Boolean))], [items.rows]);
    const chunks = tickers.length ? inChunks(tickers) : [["-"]];
    const on = { enabled: tickers.length > 0 };
    const paths = make => chunks.map(c => make(toSupabaseInList(c)));
    const ratios = useFeed(paths(q => `stock_ratios?select=ticker,name,current_price,rs_rating,trend,overall_score,pe&ticker=in.${q}`), token, { ttl: TTL.medium, ...on });
    const moves = useFeed(paths(q => `market_movers?select=symbol,ltp,pchange,pct_from_high&symbol=in.${q}`), token, { ttl: TTL.fast, ...on });
    const lazy = { ttl: TTL.fast, enabled: near && tickers.length > 0 };
    const news = useFeed(paths(q => `corporate_announcements?select=${ANN_COLS}&symbol=in.${q}&order=announcement_datetime.desc&limit=20`), token, lazy);
    const insiders = useFeed(paths(q => `rpc/get_dashboard_insiders?select=${INSIDER_COLS}&symbol=in.${q}&order=filed_at.desc&limit=20`), token, lazy);
    const alerts = useFeed(`alert_events?select=id,ticker,message,created_at&user_id=eq.${userId}&order=created_at.desc&limit=10`, token, { ttl: MIN, enabled: near });

    const rows = useMemo(() => {
        const r = new Map(ratios.rows.map(x => [x.ticker, x])), m = new Map(moves.rows.map(x => [x.symbol, x]));
        const starred = new Set(items.rows.filter(x => x.is_starred).map(x => String(x.ticker).trim().toUpperCase()));
        return tickers.map(t => {
            const a = r.get(t) || {}, b = m.get(t) || {};
            return { ticker: t, name: a.name || null, starred: starred.has(t), ltp: num(b.ltp) ?? num(a.current_price), change_pct: num(b.pchange), high: num(b.pct_from_high), rs: num(a.rs_rating), stage: stageLabel(a.trend), score: num(a.overall_score) };
        });
    }, [tickers, items.rows, ratios.rows, moves.rows]);
    const visible = useMemo(() => rows.slice(0, count), [rows, count]);
    useNames(visible.filter(r => !r.name).map(r => r.ticker), token);
    const up = rows.filter(r => r.change_pct > 0).length, down = rows.filter(r => r.change_pct < 0).length;

    const columns = useMemo(() => [
        { ...nameCol, render: r => <span className={r.starred ? "te-star" : undefined}><StockName row={r} /></span> },
        { key: "ltp", label: "Price", width: small ? 84 : 98, value: r => r.ltp, render: r => fmt(r.ltp) },
        { key: "chg", label: "Change", width: small ? 78 : 84, value: r => r.change_pct, render: r => <span className="chg"><Change v={r.change_pct} /></span> },
        ...(small ? [] : [
            { key: "high", label: "From high", width: 86, value: r => r.high, render: r => fmtPct(r.high, 1) },
            { key: "rs", label: "RS", width: 58, value: r => r.rs, render: r => <Rs v={r.rs} /> },
            { key: "stage", label: "Trend", width: 76, value: r => r.stage, render: r => r.stage },
            { key: "score", label: "Score", width: 62, value: r => r.score, render: r => fmt(r.score, 0) },
        ]),
    ], [small]);

    const events = useMemo(() => {
        const byTime = (a, b) => b.ms - a.ms;
        const alertItems = alerts.rows.map(a => ({ id: `u${a.id}`, ticker: a.ticker, tag: "Alert", text: a.message, ...whenIST(a.created_at) }));
        const tradeItems = (tickers.length ? insiders.rows : []).map(r => ({ r, side: insiderSide(r) })).filter(x => x.side).map(({ r, side }) => ({
            id: `i${r.app_id}-${r.seq}`, ticker: r.symbol, tag: side === "buy" ? "Insider bought" : "Insider sold",
            text: `${r.person || "Insider"}${num(r.cr) != null ? `, \u20B9${fmt(r.cr, num(r.cr) < 10 ? 2 : 0)} Cr` : ""}`, url: safeUrl(r.url), ...whenIST(r.filed_at),
        }));
        // Hold places for alerts and insider trades, or a busy day of routine filings would push them all out.
        const kept = [...alertItems.sort(byTime).slice(0, 2), ...tradeItems.sort(byTime).slice(0, 2)];
        const filings = (tickers.length ? news.rows : []).map(announcementItem).sort(byTime).slice(0, 8 - kept.length);
        return [...kept, ...filings].sort(byTime);
    }, [alerts.rows, news.rows, insiders.rows, tickers.length]);

    const table = lists.loading || lists.failed ? lists : !active ? { loading: false, failed: false } : items.loading || items.failed ? items : tickers.length && ratios.loading && moves.loading ? ratios : { loading: false, failed: false };
    const eventFeeds = tickers.length ? [alerts, news, insiders] : [alerts];
    const broken = eventFeeds.filter(f => f.failed);
    const eventState = {
        loading: !events.length && (table.loading || eventFeeds.some(f => f.loading)), failed: broken.length === eventFeeds.length,
        retry: () => broken.forEach(f => f.retry()),
    };
    const open = () => onNavigate?.("watchlist");
    return (
        <section id="te-desk" ref={ref} className="te-row te-2" aria-label="Your desk" style={{ gridTemplateColumns: "minmax(0,1.6fr) minmax(0,1fr)" }}>
            <div className="te-panel">
                <PanelHead title="Your watchlist" note={rows.length && up + down ? `${up} up, ${down} down` : null} action="Open watchlist" onAction={open} />
                {lists.rows.length > 1 && <div style={{ marginBottom: 14 }}><Segmented label="Watchlist" value={active.id} onChange={k => { setPicked(k); setCount(10); }} options={lists.rows.map(l => ({ key: l.id, label: l.name }))} /></div>}
                <Body feed={table} height={400} isEmpty={!rows.length} empty={<><span>{active ? `${active.name} has no stocks yet.` : "You have no watchlist yet."}</span><button type="button" className="te-btn" onClick={open}>Add stocks</button></>}>
                    <StockTable key={active?.id} T={D} rows={visible} columns={columns} label="Your watchlist" />
                    <div className="te-tfoot">
                        <span>Showing {visible.length} of {rows.length}</span>
                        {visible.length < rows.length && <button type="button" className="te-link" onClick={() => setCount(c => c + 20)}>Show more</button>}
                    </div>
                </Body>
            </div>
            <div className="te-panel">
                <PanelHead title="On your stocks" note="Alerts, filings and insider trades, newest first" />
                <Body feed={eventState} height={400} isEmpty={!events.length} empty="Nothing new on these stocks.">
                    <EventList items={events} />
                    {broken.length > 0 && <div className="te-tfoot"><span>Some updates didn't load.</span><button type="button" className="te-link" onClick={eventState.retry}>Try again</button></div>}
                </Body>
            </div>
        </section>
    );
}

// ─── SMART MONEY: INSIDERS ───────────────────────────────────────────────────
// Reads a small database function that returns open-market buys and sells only
// (insider_access.sql); the insider_clean table itself is not open to the app.
const INSIDER_COLS = "app_id,seq,symbol,person,pkey,grp,kind,cr,filed_at,url";
const INSIDER_GROUPS = { promoter: "Promoter", director: "Director", kmp: "Key manager", staff: "Staff", other: "Other insider" };
const insiderSide = r => ({ market_buy: "buy", market_sell: "sell" }[r.kind] || null);

function insiderWho({ people, groups }) {
    if (groups.has("promoter")) return people.size > 1 ? `Promoter +${people.size - 1}` : "Promoter";
    return people.size > 1 ? `${people.size} insiders` : INSIDER_GROUPS[[...groups][0]] || "1 insider";
}

function InsiderPanel({ D, token, allowed, small }) {
    const ref = useRef(null);
    const near = useNear(ref);
    const [side, setSide] = useState("buy");
    const feed = useFeed(`rpc/get_dashboard_insiders?select=${INSIDER_COLS}&order=filed_at.desc&limit=1000`, token, { ttl: TTL.medium, enabled: near });
    const { lists, since } = useMemo(() => {
        const trades = feed.rows.map(r => ({ ...r, side: insiderSide(r), ms: whenIST(r.filed_at).ms }));
        const newest = Math.max(0, ...trades.map(t => t.ms)), from = newest - 30 * 24 * 60 * MIN;
        const recent = trades.filter(t => t.ms >= from);
        const by = { buy: new Map(), sell: new Map() };
        recent.forEach(t => {
            const cr = num(t.cr);
            if (!t.side || !(cr > 0) || !isAllowedTicker(t.symbol, allowed)) return;
            const m = by[t.side].get(t.symbol) || { ticker: t.symbol, name: null, cr: 0, people: new Set(), groups: new Set(), last: t.filed_at };
            m.cr += cr; m.people.add(t.pkey || t.person);
            m.groups.add(t.grp);
            by[t.side].set(t.symbol, m);
        });
        const rank = m => [...m.values()].sort((a, b) => b.cr - a.cr).slice(0, 8);
        return { lists: { buy: rank(by.buy), sell: rank(by.sell) }, since: recent.length ? recent[recent.length - 1].filed_at : null };
    }, [feed.rows, allowed]);
    const rows = lists[side];
    useNames(rows.map(r => r.ticker), token);
    const columns = useMemo(() => [
        nameCol,
        { key: "cr", label: "Value", width: 100, value: r => r.cr, render: r => <b style={{ fontWeight: 600 }}>{"\u20B9"}{fmt(r.cr, r.cr < 10 ? 2 : 0)} Cr</b> },
        { key: "who", label: "Who", width: small ? 92 : 130, value: r => r.people.size, render: r => insiderWho(r) },
        ...(small ? [] : [{ key: "last", label: "Last filed", width: 84, value: r => String(r.last), render: r => dayLabel(r.last) }]),
    ], [small]);
    return (
        <div className="te-panel" ref={ref}>
            <PanelHead title="Insider trades" note={since ? `Open-market value by company, filed since ${dayLabel(since)}` : "Open-market value by company"} stack={small}>
                <Segmented label="Trade side" value={side} onChange={setSide} options={[{ key: "buy", label: "Buying" }, { key: "sell", label: "Selling" }]} />
            </PanelHead>
            <Body feed={feed} height={410} isEmpty={!rows.length} empty={`No open-market insider ${side === "buy" ? "buying" : "selling"} in this period.`}>
                <StockTable key={side} T={D} rows={rows} columns={columns} label={`Insider ${side === "buy" ? "buying" : "selling"}`} />
            </Body>
        </div>
    );
}

// ─── SMART MONEY: BIG INVESTORS ──────────────────────────────────────────────
function InvestorPanel({ D, token, allowed, small, onNavigate }) {
    const ref = useRef(null);
    const near = useNear(ref);
    const [tab, setTab] = useState("new");
    const feed = useFeed("v_investor_portfolio?select=investor_id,investor,symbol,company_name,quarter_end,pct,pct_change,status,value_cr&is_promoter=is.false&order=value_cr.desc.nullslast&limit=1000", token, { ttl: TTL.slow, enabled: near });
    const { lists, quarter } = useMemo(() => {
        const counts = {};
        feed.rows.forEach(r => { counts[r.quarter_end] = (counts[r.quarter_end] || 0) + 1; });
        const quarters = Object.keys(counts).sort().reverse();
        // Early in a results season only a few companies have filed; wait until there is a real sample.
        const q = quarters.find(k => counts[k] >= 20) || quarters[0];
        const rows = feed.rows.filter(r => r.quarter_end === q && isAllowedTicker(r.symbol, allowed)).map(r => {
            const pct = num(r.pct), delta = num(r.pct_change), value = num(r.value_cr);
            const isNew = r.status === "new_or_crossed_1pct";
            return { id: `${r.investor_id}-${r.symbol}`, ticker: r.symbol, name: r.company_name, investor: r.investor, pct, delta, value, isNew, size: value != null && pct ? Math.abs(value * ((isNew ? pct : delta || 0) / pct)) : 0 };
        });
        const top = f => rows.filter(f).sort((a, b) => b.size - a.size).slice(0, 8);
        return { quarter: q, lists: { new: top(r => r.isNew), up: top(r => !r.isNew && r.delta > 0), down: top(r => !r.isNew && r.delta < 0) } };
    }, [feed.rows, allowed]);
    const rows = lists[tab];
    const columns = useMemo(() => [
        nameCol,
        { key: "inv", label: "Investor", width: small ? 118 : 170, value: r => r.investor, render: r => <span title={r.investor}>{r.investor}</span> },
        ...(small ? [] : [{ key: "pct", label: "Stake", width: 68, value: r => r.pct, render: r => `${fmt(r.pct)}%` }]),
        tab === "new"
            ? { key: "value", label: "Value", width: 92, value: r => r.value, render: r => (r.value == null ? DASH : <b style={{ fontWeight: 600 }}>{"\u20B9"}{fmt(r.value, 0)} Cr</b>) }
            : { key: "delta", label: "Change", width: 92, value: r => r.delta, render: r => <span className={`chg ${toneClass(r.delta)}`}>{fmtSigned(r.delta, 2, " pts")}</span> },
    ], [small, tab]);
    return (
        <div className="te-panel" ref={ref}>
            <PanelHead title="Big investors" note={quarter ? `Largest changes, quarter to ${monthLabel(quarter)}` : "Largest changes last quarter"} stack={small}>
                <Segmented label="Change type" value={tab} onChange={setTab} options={[{ key: "new", label: "New" }, { key: "up", label: "Added" }, { key: "down", label: "Trimmed" }]} />
            </PanelHead>
            <Body feed={feed} height={410} isEmpty={!rows.length} empty="No changes of this kind in the latest quarter.">
                <StockTable key={tab} T={D} rows={rows} columns={columns} label="Big investor stake changes" />
                <div className="te-tfoot"><span>{tab === "new" ? "New stakes, or ones that crossed the 1% disclosure level" : "Change in stake, in percentage points"}</span><button type="button" className="te-link" onClick={() => onNavigate?.("financial", "investors")}>Open big investors</button></div>
            </Body>
        </div>
    );
}

// ─── NEWS: ANNOUNCEMENTS AND DOCUMENTS ───────────────────────────────────────
const NEWS_TABS = [
    ["all", "Latest"], ["results", "Results", /financial result|quarterly result|audited|earnings/i], ["orders", "Orders", /\border(s)?\b|contract|letter of (award|intent)|\bLOA\b/i],
    ["payout", "Dividends", /dividend|buy-?back|bonus issue|stock split|sub-?division/i], ["docs", "Reports & calls"],
];

function NewsPanel({ token, small, onNavigate }) {
    const ref = useRef(null);
    const near = useNear(ref);
    const [tab, setTab] = useState("all");
    const [count, setCount] = useState(10);
    const ann = useFeed(`corporate_announcements?select=${ANN_COLS}&order=announcement_datetime.desc&limit=300`, token, { ttl: TTL.fast, enabled: near });
    const docs = useFeed("nse_documents?select=id,symbol,company_name,doc_type,period,title,announced_at,source_url,external_url&order=announced_at.desc.nullslast&limit=60", token, { ttl: TTL.medium, enabled: near && tab === "docs" });
    const isDocs = tab === "docs", feed = isDocs ? docs : ann;
    const items = useMemo(() => {
        if (isDocs) return docs.rows.map(r => {
            const type = String(r.doc_type || "").replace(/_/g, " ");
            return { id: `d${r.id}`, ticker: r.symbol, name: r.company_name, tag: type && type[0].toUpperCase() + type.slice(1), text: r.title || r.period || "", url: safeUrl(r.external_url) || safeUrl(r.source_url), ...whenIST(r.announced_at) };
        });
        const re = NEWS_TABS.find(t => t[0] === tab)[2];
        return ann.rows.filter(r => !re || re.test(`${r.category || ""} ${r.announcement_text || ""}`)).map(announcementItem);
    }, [isDocs, tab, ann.rows, docs.rows]);
    const visible = items.slice(0, count);
    return (
        <div className="te-panel" ref={ref}>
            <PanelHead title="Company news" stack={small}>
                <Segmented label="News type" value={tab} onChange={k => { setTab(k); setCount(10); }} options={NEWS_TABS.map(([key, label]) => ({ key, label }))} />
            </PanelHead>
            <Body feed={feed} height={400} isEmpty={!items.length} empty={tab === "all" || isDocs ? "Nothing has been filed yet." : "Nothing of this kind among the latest 300 filings."}>
                <div className="te-news"><EventList items={visible} linkLabel="Open file" /></div>
                <div className="te-tfoot">
                    {visible.length < items.length ? <button type="button" className="te-link" onClick={() => setCount(c => c + 20)}>Show more</button> : <span />}
                    <button type="button" className="te-link" onClick={() => onNavigate?.("financial", "announcements")}>Open announcements</button>
                </div>
            </Body>
        </div>
    );
}

// ─── WHERE TO GO NEXT ────────────────────────────────────────────────────────
const PLACES = [
    ["Read the market", [
        ["Market breadth", "Participation, highs and lows over time", ["technical", "breadth"]],
        ["Sector RRG", "Full rotation graph with trails", ["technical", "rotation"]],
        ["Industry scan", "Every NSE industry ranked, with its leaders", ["technical", "industries"]],
        ["Flow desk", "FII and DII history and F&O positioning", ["financial", "fiidii"]],
    ]],
    ["Find a stock", [
        ["Technical screens", "Trend, base, breakout and pullback setups", ["technical", "screens"], true],
        ["Fundamental screener", "Filter on quality, growth and value", ["financial", "screener"]],
        ["Big investors", "What they bought and sold each quarter", ["financial", "investors"]],
        ["Announcements", "Results, board meetings and order wins", ["financial", "announcements"]],
    ]],
    ["Your desk", [
        ["Watchlist", "The stocks you track, side by side", ["watchlist"]],
        ["Journal", "Trades, P&L, capital gains and XIRR", ["tradevault", "dashboard"]],
        ["Learn", "Lessons from statements to stage analysis", ["learn"]],
    ]],
];

function Places({ token, onNavigate, onLogin }) {
    return (
        <div className="te-panel">
            <PanelHead title="Go deeper" />
            <div className="te-go">
                {PLACES.map(([group, links]) => (
                    <div key={group}>
                        <h3>{group}</h3>
                        {links.map(([title, note, route, gated]) => (
                            <button key={title} type="button" className="te-goto" onClick={() => (gated && !token ? onLogin?.() : onNavigate?.(...route))}>
                                <b>{title}</b><span>{note}{gated && !token ? " (login needed)" : ""}</span>
                            </button>
                        ))}
                    </div>
                ))}
            </div>
        </div>
    );
}

// ─── PAGE ────────────────────────────────────────────────────────────────────
const SECTIONS = [["overview", "Overview"], ["desk", "Your desk"], ["sectors", "Sectors"], ["money", "Money flow"], ["stocks", "Stocks"], ["setups", "Setups"], ["smart", "Smart money"], ["news", "News"], ["more", "Go deeper"]];

function SectionNav({ shellRef, sections }) {
    const [active, setActive] = useState("overview");
    useEffect(() => {
        const shell = shellRef.current;
        if (!shell) return undefined;
        let frame = 0;
        const read = () => {
            frame = 0;
            const top = shell.getBoundingClientRect().top + 140;
            let cur = sections[0][0];
            sections.forEach(([id]) => { const el = shell.querySelector(`#te-${id}`); if (el && el.getBoundingClientRect().top <= top) cur = id; });
            if (shell.scrollHeight > shell.clientHeight + 4 && shell.scrollTop + shell.clientHeight >= shell.scrollHeight - 4) cur = sections[sections.length - 1][0];
            setActive(cur);
        };
        const onScroll = () => { if (!frame) frame = requestAnimationFrame(read); };
        // capture: also hears a parent scrolling, if the app scrolls the page instead of this shell
        window.addEventListener("scroll", onScroll, { capture: true, passive: true });
        return () => { window.removeEventListener("scroll", onScroll, { capture: true }); if (frame) cancelAnimationFrame(frame); };
    }, [shellRef, sections]);
    return (
        <nav className="te-nav" aria-label="Dashboard sections">
            {sections.map(([id, label]) => (
                <button key={id} type="button" aria-current={active === id} onClick={() => scrollToSection(shellRef, id)}>{label}</button>
            ))}
        </nav>
    );
}
function scrollToSection(shellRef, id) {
    const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    shellRef.current?.querySelector(`#te-${id}`)?.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" });
}

export default function StockDashboard({ T, userToken, onLogin, onNavigate }) {
    const D = useMemo(() => buildDashboardTheme(T), [T]);
    const vars = useMemo(() => themeVars(D), [D]);
    const shellRef = useRef(null);
    const width = useWidth(shellRef, typeof window === "undefined" ? 1440 : window.innerWidth);
    const size = width < 720 ? "sm" : width < 1160 ? "md" : "lg";
    const small = size === "sm";
    const allowed = useAllowedSet();
    const [selected, setSelected] = useState("nifty_50");
    const userId = useMemo(() => userIdFrom(userToken), [userToken]);
    const sections = useMemo(() => SECTIONS.filter(x => x[0] !== "desk" || userId), [userId]);

    const index = useFeed(SRC.indexRecent, userToken, { ttl: TTL.fast });
    const history = useFeed(SRC.indexHistory, userToken, { ttl: TTL.slow });
    const breadth = useFeed(SRC.breadth, userToken, { ttl: TTL.fast });
    const flows = useFeed(SRC.flows, userToken, { ttl: TTL.medium });
    const pe = useFeed(SRC.pe, userToken, { ttl: TTL.slow });
    // sector_rs is read with the public key, as before.
    const sectorRs = useFeed(SRC.sectorRs, null, { ttl: TTL.slow });

    const bySector = useMemo(() => groupSectorRs(sectorRs.rows), [sectorRs.rows]);
    const sectorsGaining = useMemo(() => {
        const pts = computeRotation(bySector, 21);
        return pts.length ? { up: pts.filter(p => p.y > 0).length, total: pts.length } : null;
    }, [bySector]);
    const headline = useMemo(() => buildHeadline({ index: index.rows, breadth: breadth.rows, flows: flows.rows }), [index.rows, breadth.rows, flows.rows]);
    const checks = useMemo(() => buildChecks({ history: history.rows, breadth: breadth.rows, flows: flows.rows, sectorsGaining }), [history.rows, breadth.rows, flows.rows, sectorsGaining]);
    const checksLoading = [history, breadth, flows, sectorRs].some(f => f.loading);

    const chartSector = useCallback(key => { setSelected(key); scrollToSection(shellRef, "overview"); }, []);
    const panel = { D, token: userToken, allowed, small, size, onNavigate, onLogin };

    return (
        <div className={`te stock-dashboard-shell ${size}`} ref={shellRef} style={vars}>
            <style>{CSS}</style>
            <div className="te-wrap">
                <header className="te-head">
                    {small && index.rows[0] && <div className="te-date"><b>{fullDayLabel(index.rows[0].date)}</b></div>}
                    <div style={{ minWidth: 0, flex: 1 }}>
                        <h1>{headline ? headline.title : index.loading ? "Loading the market\u2026" : "Market dashboard"}</h1>
                        {headline?.text && <p>{headline.text}</p>}
                    </div>
                    {!small && index.rows[0] && <div className="te-date">Prices as of<b>{fullDayLabel(index.rows[0].date)}</b></div>}
                </header>
                <SectionNav shellRef={shellRef} sections={sections} />

                <section id="te-overview" className="te-row" aria-label="Overview">
                    <MarketHero token={userToken} index={index} history={history} selected={selected} onSelect={setSelected} checks={checks} checksLoading={checksLoading} />
                    <GlobalCues token={userToken} />
                </section>

                {userId && <DeskSection key={userId} {...panel} userId={userId} />}

                <section id="te-sectors" className="te-row te-2" aria-label="Sectors" style={{ gridTemplateColumns: "minmax(0,1.25fr) minmax(0,1fr)" }}>
                    <SectorHeatmap D={D} index={index} size={size} onSelect={chartSector} />
                    <RotationMap D={D} feed={sectorRs} bySector={bySector} onNavigate={onNavigate} />
                </section>

                <section id="te-money" className="te-row te-3" aria-label="Money flow">
                    <FlowPanel feed={flows} onNavigate={onNavigate} />
                    <BreadthPanel feed={breadth} onNavigate={onNavigate} />
                    <ValuationPanel feed={pe} />
                </section>

                <section id="te-stocks" className="te-row te-2" aria-label="Stocks" style={{ gridTemplateColumns: "minmax(0,1.35fr) minmax(0,1fr)" }}>
                    <MoversPanel {...panel} />
                    <LeadersPanel {...panel} />
                </section>

                <section id="te-setups" className="te-row" aria-label="Setups"><SetupsPanel {...panel} /></section>
                <section id="te-smart" className="te-row te-2" aria-label="Smart money" style={{ gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)" }}>
                    <InsiderPanel {...panel} />
                    <InvestorPanel {...panel} />
                </section>
                <section id="te-news" className="te-row" aria-label="News"><NewsPanel {...panel} /></section>
                <section id="te-more" aria-label="Go deeper"><Places token={userToken} onNavigate={onNavigate} onLogin={onLogin} /></section>
            </div>
        </div>
    );
}

StockDashboard.warmStockDashboardCaches = warmStockDashboardCaches;
