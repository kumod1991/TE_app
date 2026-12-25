// ============================================================
//  WatchlistDashboard.jsx  — v7  (Institutional Redesign)
//
//  v8 — premium pass: one type scale (FS/FM), responsive table columns,
//  KPI strip, shared detail header, SVG icon set, scoped stylesheet.
//  ⚡ DESIGN SYSTEM: strict T.* token-only usage
//  📐 LAYOUT: Sidebar 248px | Table flex (responsive columns) | Detail 440px
//  🏗 COMPONENTS:
//     WatchlistSidebar · WatchlistTable · StockRow · DetailPanel
//
//  ✅ RETAINED (unchanged):
//     - All data fetching (loadWatchlistRows, fetchPrices, etc.)
//     - Cache layer (watchlistCache, dedupedFetch)
//     - All REST helpers (GET/POST/PATCH/DELETE/RPC)
//     - All state management and callbacks
//     - Keyboard navigation, event system, sparklines
//  ✅ REDESIGNED:
//     - StockRow → multi-line card layout
//     - Status pills → minimal [S2] [BO] [VOL] style
//     - Sidebar → thin left-border active state
//     - Detail panel → clean, borderLeft only
//     - Removed duplicate metrics, bright colors, thick borders
// ============================================================

import React, { useState, useEffect, useCallback, useMemo, useRef, memo } from "react";
import { MansfieldRSChart, fetchMansfieldRSFromDB } from "./ChartPreviewPopover";
import { OpenTickerContext } from "./StockDashboard";

// ─── Type system ──────────────────────────────────────────────
// One font stack for UI text and one for figures/tickers, used everywhere.
const FS = "'IBM Plex Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
const FM = "'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, monospace";
const NUM = { fontVariantNumeric: "tabular-nums" };

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;

const PAGE_SIZE = 100;
// Stable fallbacks (module-level so React.memo rows don't see a new function every render)
const _DEF_MARKET_LIVE = () => false;
const _DEF_BEST_PRICE = (_, bhav) => bhav != null ? { price: bhav, source: "bhav" } : null;
const _DEF_PRICE_PENDING = () => false;
const _DEF_FETCH_CACHE = () => Promise.resolve();
const MAX_WATCHLISTS = 25;

// ─── Event Intelligence ────────────────────────────────────────
const EVENTS_CACHE_KEY = "events_cache";
const EVENTS_CACHE_TTL = 5 * 60 * 1000;
const seenSeqIds = new Set();

const EVENT_BADGE_MAP = {
    EARNINGS: { abbr: "E", color: "#dc2626", bg: "rgba(220,38,38,0.12)", border: "rgba(220,38,38,0.3)" },
    RESULTS: { abbr: "E", color: "#dc2626", bg: "rgba(220,38,38,0.12)", border: "rgba(220,38,38,0.3)" },
    MERGER: { abbr: "M", color: "#9333ea", bg: "rgba(147,51,234,0.12)", border: "rgba(147,51,234,0.3)" },
    ACQUISITION: { abbr: "M", color: "#9333ea", bg: "rgba(147,51,234,0.12)", border: "rgba(147,51,234,0.3)" },
    ORDER: { abbr: "O", color: "#16a34a", bg: "rgba(22,163,74,0.12)", border: "rgba(22,163,74,0.3)" },
    CONTRACT: { abbr: "O", color: "#16a34a", bg: "rgba(22,163,74,0.12)", border: "rgba(22,163,74,0.3)" },
    CAPEX: { abbr: "C", color: "#2563eb", bg: "rgba(37,99,235,0.12)", border: "rgba(37,99,235,0.3)" },
    EXPANSION: { abbr: "C", color: "#2563eb", bg: "rgba(37,99,235,0.12)", border: "rgba(37,99,235,0.3)" },
    INVESTOR_MEET: { abbr: "I", color: "#d97706", bg: "rgba(217,119,6,0.10)", border: "rgba(217,119,6,0.25)" },
    ANALYST: { abbr: "I", color: "#d97706", bg: "rgba(217,119,6,0.10)", border: "rgba(217,119,6,0.25)" },
    BOARD: { abbr: "B", color: "#64748b", bg: "rgba(100,116,139,0.10)", border: "rgba(100,116,139,0.25)" },
    DEFAULT: { abbr: "•", color: "#475569", bg: "rgba(71,85,105,0.08)", border: "rgba(71,85,105,0.2)" },
};

function getEventBadge(category = "") {
    const cat = category.toUpperCase().replace(/[\s_-]+/g, "_");
    for (const [key, val] of Object.entries(EVENT_BADGE_MAP)) {
        if (cat.includes(key)) return val;
    }
    return EVENT_BADGE_MAP.DEFAULT;
}
function slope(arr) {
    return arr[arr.length - 1] - arr[0];
}

// ─── Weekly Candlestick Chart Helpers ─────────────────────────
const _wlWeeklyChartCache = new Map(); // ticker → candles[] | null
const _wlWeeklyChartInFlight = new Map(); // ticker → Promise

function _wlAggregateToWeekly(rows) {
    const weeks = {};
    for (const r of rows) {
        const d = new Date(r.date);
        const diff = (d.getDay() === 0 ? -6 : 1) - d.getDay();
        const mon = new Date(d); mon.setDate(d.getDate() + diff);
        const key = mon.toISOString().slice(0, 10);
        // Adjustment factor: ratio of adj_close to raw close (handles splits/dividends).
        // Fall back to 1 if adj_close is missing or close is 0.
        const factor = (r.adj_close != null && r.close) ? r.adj_close / r.close : 1;
        const adjO = r.open * factor;
        const adjH = r.high * factor;
        const adjL = r.low * factor;
        const adjC = r.adj_close ?? r.close;
        if (!weeks[key]) {
            weeks[key] = { date: key, o: adjO, h: adjH, l: adjL, c: adjC, v: r.volume ?? 0 };
        } else {
            const w = weeks[key];
            if (adjH > w.h) w.h = adjH;
            if (adjL < w.l) w.l = adjL;
            w.c = adjC;
            w.v += r.volume ?? 0;
        }
    }
    return Object.values(weeks).sort((a, b) => (a.date < b.date ? -1 : 1));
}

async function fetchWlWeeklyOHLC(ticker) {
    const cached = _wlWeeklyChartCache.get(ticker);
    if (cached !== undefined && cached !== "loading") return cached;
    if (_wlWeeklyChartInFlight.has(ticker)) return _wlWeeklyChartInFlight.get(ticker);

    const promise = (async () => {
        try {
            const cutoff = new Date();
            cutoff.setFullYear(cutoff.getFullYear() - 1);
            const cutoffStr = cutoff.toISOString().slice(0, 10);
            const url = `${SUPABASE_URL}/rest/v1/stock_prices_daily`
                + `?ticker=eq.${encodeURIComponent(ticker)}`
                + `&exchange=eq.NSE`
                + `&date=gte.${cutoffStr}`
                + `&select=date,open,high,low,close,adj_close,volume`
                + `&order=date.asc`
                + `&limit=400`;
            const r = await fetch(url, {
                headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
                signal: AbortSignal.timeout(8000),
            });
            if (!r.ok) { _wlWeeklyChartCache.set(ticker, null); return null; }
            const rows = await r.json();
            if (!Array.isArray(rows) || rows.length < 5) { _wlWeeklyChartCache.set(ticker, null); return null; }
            const candles = _wlAggregateToWeekly(rows);
            _wlWeeklyChartCache.set(ticker, candles);
            return candles;
        } catch {
            _wlWeeklyChartCache.set(ticker, null);
            return null;
        } finally {
            _wlWeeklyChartInFlight.delete(ticker);
        }
    })();

    _wlWeeklyChartInFlight.set(ticker, promise);
    return promise;
}

// ─── Mini Candlestick Chart (weekly, SVG) ─────────────────────
function WlMiniCandleChart({ candles, T, width = 280, height = 120 }) {
    if (!candles || candles.length < 4) return null;
    const isDark = T.surface !== "#ffffff" && T.surface !== "#f8fafc";

    const volH = 30;
    const gap = 4;
    const pad = { l: 4, r: 36, t: 6, b: 14 };
    const totalH = height + volH + gap;
    const W = width - pad.l - pad.r;
    const H = height - pad.t - pad.b;

    const valid = candles.filter(c => c.h != null && c.l != null && c.l > 0);
    const pMin = Math.min(...valid.map(c => c.l));
    const pMax = Math.max(...valid.map(c => c.h));

    // Logarithmic price scale
    const logMin = Math.log(pMin);
    const logMax = Math.log(pMax);
    const logRange = logMax - logMin || 1;

    const py = v => pad.t + H - ((Math.log(Math.max(v, 0.0001)) - logMin) / logRange) * H;
    const n = candles.length;
    const slotW = W / n;
    const bodyW = Math.max(1.5, slotW * 0.58);

    const posClr = isDark ? "#4ade80" : "#16a34a";
    const negClr = isDark ? "#fb7185" : "#e11d48";

    const volTop = pad.t + H + pad.b + gap;
    const volInnerH = volH - 2;
    const vols = candles.map(c => c.v || 0);
    const vMax = Math.max(...vols, 1);
    const vy = v => volTop + volInnerH - (v / vMax) * volInnerH;

    const volMaPoints = candles.map((c, i) => {
        if (i < 19) return null;
        const avg = candles.slice(i - 19, i + 1).reduce((s, x) => s + (x.v || 0), 0) / 20;
        return `${pad.l + (i + 0.5) * slotW},${vy(avg)}`;
    }).filter(Boolean).join(" ");

    // 10WMA in log space for correct placement on the log scale
    const maPoints = candles.map((c, i) => {
        if (i < 9 || !c.c) return null;
        const logAvg = candles.slice(i - 9, i + 1).reduce((s, x) => s + Math.log(Math.max(x.c, 0.0001)), 0) / 10;
        return `${pad.l + (i + 0.5) * slotW},${pad.t + H - ((logAvg - logMin) / logRange) * H}`;
    }).filter(Boolean).join(" ");

    const priceFmt = v => v >= 1000 ? `${(v / 1000).toFixed(1)}k` : Math.round(v).toString();
    const volFmt = v => v >= 1e7 ? `${(v / 1e7).toFixed(1)}Cr` : v >= 1e5 ? `${(v / 1e5).toFixed(0)}L` : v >= 1000 ? `${(v / 1000).toFixed(0)}K` : String(v);
    // Axis ticks: min, geometric mean, max — evenly spaced on the log scale
    const axisVals = [pMin, Math.exp((logMin + logMax) / 2), pMax];

    return (
        <svg viewBox={`0 0 ${width} ${totalH}`} width="100%" height={totalH} preserveAspectRatio="xMidYMid meet" style={{ display: "block", overflow: "visible" }}>
            {axisVals.map((v, i) => (
                <line key={i} x1={pad.l} x2={pad.l + W} y1={py(v)} y2={py(v)}
                    stroke={T.border} strokeWidth="0.5" strokeDasharray="3,3" opacity="0.5" />
            ))}
            {candles.map((c, i) => {
                if (!c.o || !c.h || !c.l || !c.c) return null;
                const bull = c.c >= c.o;
                const clr = bull ? posClr : negClr;
                const cx = pad.l + (i + 0.5) * slotW;
                const bodyT = py(Math.max(c.o, c.c));
                const bodyB = py(Math.min(c.o, c.c));
                const bH = Math.max(1, bodyB - bodyT);
                return (
                    <g key={i}>
                        <line x1={cx} x2={cx} y1={py(c.h)} y2={py(c.l)} stroke={clr} strokeWidth="0.7" opacity="0.7" />
                        <rect x={cx - bodyW / 2} y={bodyT} width={bodyW} height={bH}
                            fill={clr} opacity={bull ? 0.82 : 0.88} rx="0.4" />
                    </g>
                );
            })}
            {maPoints && (
                <polyline points={maPoints} fill="none"
                    stroke={isDark ? "#f59e0b" : "#d97706"}
                    strokeWidth="1.1" opacity="0.85"
                    strokeLinejoin="round" strokeLinecap="round" />
            )}
            {axisVals.map((v, i) => (
                <text key={i} x={pad.l + W + 3} y={py(v) + 3.5}
                    fontSize="7.5" fill={T.subtext}
                    fontFamily={FM}
                    textAnchor="start" opacity="0.75">
                    {priceFmt(v)}
                </text>
            ))}
            <text x={pad.l + 3} y={pad.t + H + 11}
                fontSize="7" fill={T.subtext}
                fontFamily={FM}
                textAnchor="start" opacity="0.55">
                {candles.length}W · 10WMA
            </text>
            <line x1={pad.l} x2={pad.l + W} y1={volTop - 2} y2={volTop - 2}
                stroke={T.border} strokeWidth="0.5" opacity="0.4" />
            {candles.map((c, i) => {
                const bull = (c.c ?? 0) >= (c.o ?? 0);
                const clr = bull ? posClr : negClr;
                const cx = pad.l + (i + 0.5) * slotW;
                const barH = Math.max(1, (c.v || 0) / vMax * volInnerH);
                return (
                    <rect key={i}
                        x={cx - bodyW / 2} y={volTop + volInnerH - barH}
                        width={bodyW} height={barH}
                        fill={clr} opacity={0.45} rx="0.4" />
                );
            })}
            {volMaPoints && (
                <polyline points={volMaPoints} fill="none"
                    stroke={isDark ? "#94a3b8" : "#64748b"}
                    strokeWidth="0.9" opacity="0.75"
                    strokeLinejoin="round" strokeLinecap="round"
                    strokeDasharray="2,2" />
            )}
            <text x={pad.l + W + 3} y={volTop + 5}
                fontSize="7" fill={T.subtext}
                fontFamily={FM}
                textAnchor="start" opacity="0.65">
                {volFmt(vMax)}
            </text>
            <text x={pad.l + 3} y={volTop + volInnerH - 1}
                fontSize="7" fill={T.subtext}
                fontFamily={FM}
                textAnchor="start" opacity="0.5">
                VOL · 20W avg
            </text>
        </svg>
    );
}

// ─── Latest indicators-table snapshot (extra technicals not carried on the
// stock_analytics row: sma20, intraday/weekly pivot ladder, rs_score,
// rs_ratio, rs_base, mansfield_rs, cap_category). Fetched lazily per ticker
// when the detail panel opens, cached like the weekly-chart data. ─────────
const _wlIndicatorsCache = new Map(); // ticker → row | null
const _wlIndicatorsInFlight = new Map(); // ticker → Promise

async function fetchWlIndicatorsSnapshot(ticker, token) {
    const cached = _wlIndicatorsCache.get(ticker);
    if (cached !== undefined) return cached;
    if (_wlIndicatorsInFlight.has(ticker)) return _wlIndicatorsInFlight.get(ticker);

    const promise = (async () => {
        try {
            const rows = await GET(
                `indicators?ticker=eq.${encodeURIComponent(ticker)}&exchange=eq.NSE`
                + `&select=sma20,sma50,sma150,sma200,rs_3m,rs_6m,rs_12m,rs_score,rs_rating,`
                + `pivot_high_10d,pivot_high_20d,pivot_high_10w,pivot_high_20w,rs_ratio,rs_base,`
                + `mansfield_rs,market_cap_cr,cap_category,w52_high,w52_low,date`
                + `&order=date.desc&limit=1`,
                token
            );
            const row = Array.isArray(rows) && rows.length ? rows[0] : null;
            _wlIndicatorsCache.set(ticker, row);
            return row;
        } catch {
            _wlIndicatorsCache.set(ticker, null);
            return null;
        } finally {
            _wlIndicatorsInFlight.delete(ticker);
        }
    })();

    _wlIndicatorsInFlight.set(ticker, promise);
    return promise;
}

// ─── Quarterly financials snapshot (company_quarterly_financials) — last
// several quarters of revenue with QoQ/YoY growth for revenue and PAT
// (net income). Fetched lazily per ticker when the detail panel opens,
// cached the same way as the indicators snapshot above. Note: the table
// only carries PAT *growth*, not an absolute PAT/net-income rupee value,
// so the card shows PAT QoQ/YoY growth rather than a PAT amount column. ──
const _wlQtrFinCache = new Map(); // ticker → rows[] | null
const _wlQtrFinInFlight = new Map(); // ticker → Promise

async function fetchWlQuarterlyFinancials(ticker, token) {
    const cached = _wlQtrFinCache.get(ticker);
    if (cached !== undefined) return cached;
    if (_wlQtrFinInFlight.has(ticker)) return _wlQtrFinInFlight.get(ticker);

    const promise = (async () => {
        try {
            const rows = await GET(
                `company_quarterly_financials?ticker=eq.${encodeURIComponent(ticker)}`
                + `&select=period,quarter,revenue,qoq_rev_growth,yoy_rev_growth,qoq_pat_growth,yoy_pat_growth`
                + `&order=period.desc&limit=5`,
                token
            );
            const data = Array.isArray(rows) ? rows : null;
            _wlQtrFinCache.set(ticker, data);
            return data;
        } catch {
            _wlQtrFinCache.set(ticker, null);
            return null;
        } finally {
            _wlQtrFinInFlight.delete(ticker);
        }
    })();

    _wlQtrFinInFlight.set(ticker, promise);
    return promise;
}

// ─── Candlestick section (used in both desktop panel and mobile sheet) ────
function WlCandleSection({ ticker, T, width }) {
    const [candles, setCandles] = useState(null);
    const [loading, setLoading] = useState(true);
    const innerRef = useRef(null);
    const [measuredWidth, setMeasuredWidth] = useState(width || 260);

    useEffect(() => {
        const el = innerRef.current;
        if (!el) return;

        // Measure immediately on mount — don't rely solely on the RO callback timing.
        const rect = el.getBoundingClientRect();
        if (rect.width > 40) setMeasuredWidth(Math.round(rect.width));

        if (typeof ResizeObserver === "undefined") return;
        const ro = new ResizeObserver(entries => {
            const w = entries[0]?.contentRect?.width;
            if (w && w > 40) setMeasuredWidth(Math.round(w));
        });
        ro.observe(el);
        return () => ro.disconnect();
    }, []);

    useEffect(() => {
        if (!ticker) return;
        let cancelled = false;
        setLoading(true);
        setCandles(null);
        fetchWlWeeklyOHLC(ticker).then(data => {
            if (!cancelled) { setCandles(data); setLoading(false); }
        });
        return () => { cancelled = true; };
    }, [ticker]);

    const hasChart = Array.isArray(candles) && candles.length >= 4;

    return (
        <div style={{
            background: T.card, border: `1px solid ${T.border}`, borderRadius: 12,
            padding: "13px 14px 11px", overflow: "hidden", width: "100%",
            boxSizing: "border-box", boxShadow: T.shadow || "none",
            flexShrink: 0,
        }}>
            <div style={{
                fontSize: 11, color: T.muted ?? T.subtext, fontWeight: 600, textTransform: "uppercase",
                letterSpacing: "0.08em", marginBottom: 10, fontFamily: FS
            }}>
                Weekly Chart · 52W
            </div>
            {/* Unpadded measuring div — matches the exact plottable width, no double-counted padding */}
            <div ref={innerRef} style={{ width: "100%" }}>
                {loading ? (
                    <div style={{
                        height: 80, display: "flex", flexDirection: "column", alignItems: "center",
                        justifyContent: "center", gap: 6, opacity: 0.45
                    }}>
                        <div style={{
                            width: 14, height: 14, border: `1.5px solid ${T.border}`,
                            borderTopColor: T.green, borderRadius: "50%",
                            animation: "wlChartSpin 0.7s linear infinite"
                        }} />
                        <span style={{ fontSize: 11, color: T.subtext }}>Loading chart</span>
                    </div>
                ) : hasChart ? (
                    <WlMiniCandleChart candles={candles} T={T} width={Math.max(150, measuredWidth)} height={110} />
                ) : (
                    <div style={{
                        height: 70, display: "flex", alignItems: "center", justifyContent: "center",
                        color: T.subtext, fontSize: 11, opacity: 0.4
                    }}>
                        Chart data unavailable
                    </div>
                )}
            </div>
        </div>
    );
}

// ─── RS Line section — Mansfield relative-strength trend ──────
// Reuses MansfieldRSChart / fetchMansfieldRSFromDB from ChartPreviewPopover.jsx,
// the same component that powers the RS line under the TechLens/Screens
// hover-preview chart, so the two stay visually identical.
function WlRsLineSection({ ticker, T, width }) {
    const [series, setSeries] = useState(null);
    const [loading, setLoading] = useState(true);
    const innerRef = useRef(null);
    const [measuredWidth, setMeasuredWidth] = useState(width || 260);

    useEffect(() => {
        const el = innerRef.current;
        if (!el) return;

        const rect = el.getBoundingClientRect();
        if (rect.width > 40) setMeasuredWidth(Math.round(rect.width));

        if (typeof ResizeObserver === "undefined") return;
        const ro = new ResizeObserver(entries => {
            const w = entries[0]?.contentRect?.width;
            if (w && w > 40) setMeasuredWidth(Math.round(w));
        });
        ro.observe(el);
        return () => ro.disconnect();
    }, []);

    useEffect(() => {
        if (!ticker) return;
        let cancelled = false;
        setLoading(true);
        setSeries(null);
        fetchMansfieldRSFromDB(ticker).then(data => {
            if (!cancelled) { setSeries(Array.isArray(data) ? data : null); setLoading(false); }
        }).catch(() => {
            if (!cancelled) { setSeries(null); setLoading(false); }
        });
        return () => { cancelled = true; };
    }, [ticker]);

    const hasChart = Array.isArray(series) && series.length >= 2;

    return (
        <div style={{
            background: T.card, border: `1px solid ${T.border}`, borderRadius: 12,
            padding: "13px 14px 11px", overflow: "hidden", width: "100%",
            boxSizing: "border-box", boxShadow: T.shadow || "none",
            flexShrink: 0,
        }}>
            <div style={{
                fontSize: 11, color: T.muted ?? T.subtext, fontWeight: 600, textTransform: "uppercase",
                letterSpacing: "0.08em", marginBottom: 10, fontFamily: FS
            }}>
                RS Line · Mansfield
            </div>
            <div ref={innerRef} style={{ width: "100%" }}>
                {loading ? (
                    <div style={{
                        height: 54, display: "flex", flexDirection: "column", alignItems: "center",
                        justifyContent: "center", gap: 6, opacity: 0.45
                    }}>
                        <div style={{
                            width: 14, height: 14, border: `1.5px solid ${T.border}`,
                            borderTopColor: T.green, borderRadius: "50%",
                            animation: "wlChartSpin 0.7s linear infinite"
                        }} />
                        <span style={{ fontSize: 11, color: T.subtext }}>Loading RS line</span>
                    </div>
                ) : hasChart ? (
                    <MansfieldRSChart series={series} T={T} width={Math.max(150, measuredWidth)} height={54} />
                ) : (
                    <div style={{
                        height: 40, display: "flex", alignItems: "center", justifyContent: "center",
                        color: T.subtext, fontSize: 11, opacity: 0.4
                    }}>
                        RS data unavailable
                    </div>
                )}
            </div>
        </div>
    );
}

async function fetchAnnouncements(symbols, token) {
    if (!symbols || symbols.length === 0) return {};
    try {
        const raw = localStorage.getItem(EVENTS_CACHE_KEY);
        if (raw) {
            const cached = JSON.parse(raw);
            if (Date.now() - cached.ts < EVENTS_CACHE_TTL) {
                const allCovered = symbols.every(s => s in cached.data);
                if (allCovered) return cached.data;
            }
        }
    } catch { }
    try {
        const symIn = `(${symbols.map(s => `"${encodeURIComponent(s)}"`).join(",")})`;
        const r = await fetch(
            `${SUPABASE_URL}/rest/v1/corporate_announcements?symbol=in.${symIn}&select=symbol,company_name,announcement_datetime,category,announcement_text,tags,priority,seq_id,attachment_url&order=announcement_datetime.desc`,
            { headers: { ...hdrs(token), "Range-Unit": "items", Range: "0-9999" } }
        );
        if (!r.ok) return {};
        const data = await r.json();
        // map[symbol] = LATEST single row (for eventsMap badges/toasts)
        // also return full list keyed by symbol for display
        const map = {};
        for (const row of (data || [])) {
            if (!row?.symbol) continue;
            if (!map[row.symbol]) {
                map[row.symbol] = {
                    symbol: row.symbol,
                    company_name: row.company_name || "",
                    tags: row.tags || [],
                    priority: row.priority ?? 0,
                    announcement_text: row.announcement_text || "",
                    category: row.category || "",
                    datetime: row.announcement_datetime,
                    announcement_datetime: row.announcement_datetime,
                    seq_id: row.seq_id,
                    attachment_url: row.attachment_url || null,
                };
            }
        }
        try { localStorage.setItem(EVENTS_CACHE_KEY, JSON.stringify({ ts: Date.now(), data: map })); } catch { }
        return map;
    } catch { return {}; }
}



// ─── Cache Layer ───────────────────────────────────────────────
const watchlistCache = new Map();
const inFlightRequests = new Map();
const CACHE_TTL = 60 * 1000;

// ─── Persistent SWR Helpers (localStorage) ────────────────────
// Rows cache: key = `wl_rows_<watchlistId>`, TTL = 24h (stale-but-usable)
// Fresh threshold = 90s — if data is newer than this, skip background refetch
const LS_ROWS_TTL = 24 * 60 * 60 * 1000; // 24h — stale but usable
const LS_ROWS_FRESH_TTL = 90 * 1000;       // 90s — skip background fetch
const LS_FEED_TTL = 24 * 60 * 60 * 1000;
const LS_FEED_FRESH_TTL = 120 * 1000;

function lsGet(key) {
    try { const s = localStorage.getItem(key); return s ? JSON.parse(s) : null; } catch { return null; }
}
function lsSet(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { }
}

function getRowsCacheKey(watchlistId) { return `wl_rows_v3_${watchlistId}`; }
function getFeedCacheKey(userId) { return `wl_feed_v2_${userId}`; }

function clearWatchlistCaches(watchlistId) {
    if (!watchlistId) return;
    for (const [key] of watchlistCache) {
        try {
            const parsed = JSON.parse(key);
            if (parsed?.watchlistId === watchlistId) watchlistCache.delete(key);
        } catch {
            watchlistCache.delete(key);
        }
    }
    invalidateWatchlistAnalyticsCache(watchlistId);
    try { localStorage.removeItem(getRowsCacheKey(watchlistId)); } catch { }
}

function getStarCacheKey(watchlistId) { return `wl_starred_v1_${watchlistId}`; }
function getPersistedStarSet(watchlistId) {
    if (!watchlistId) return new Set();
    try {
        const raw = localStorage.getItem(getStarCacheKey(watchlistId));
        const arr = raw ? JSON.parse(raw) : [];
        return new Set(Array.isArray(arr) ? arr.map(t => String(t).toUpperCase()) : []);
    } catch {
        return new Set();
    }
}
function setPersistedStarSet(watchlistId, set) {
    if (!watchlistId) return;
    try { localStorage.setItem(getStarCacheKey(watchlistId), JSON.stringify(Array.from(set || []))); } catch { }
}
function updatePersistedStarSet(watchlistId, ticker, starred) {
    const next = getPersistedStarSet(watchlistId);
    const t = (ticker || "").toUpperCase();
    if (!t) return next;
    if (starred) next.add(t);
    else next.delete(t);
    setPersistedStarSet(watchlistId, next);
    return next;
}

function getPersistedRows(watchlistId) {
    const c = lsGet(getRowsCacheKey(watchlistId));
    if (!c || !c.rows || Date.now() - c.ts > LS_ROWS_TTL) return null;
    // Strip any optimistic/phantom rows that may have been persisted from a
    // previous session. Optimistic rows have loading:true or _optimistic:true
    // and no real data — they must never survive a cache read.
    const cleaned = c.rows.filter(r => !r._optimistic && !r.loading);
    return { ...c, rows: cleaned };
}
function setPersistedRows(watchlistId, rows, total) {
    // Never persist optimistic placeholder rows
    const clean = rows.filter(r => !r._optimistic && !r.loading);
    lsSet(getRowsCacheKey(watchlistId), { rows: clean, total, ts: Date.now() });
}

// Ticker-list cache — short TTL, lets the announcements feed skip the
// watchlist_items round trip on repeat visits (SWR: serve stale instantly,
// refresh in background). Watchlist membership rarely changes second-to-second,
// so a 5-minute window is plenty fresh while eliminating the wait almost always.
const LS_TICKERS_TTL = 5 * 60 * 1000;
function getTickersCacheKey(watchlistId) { return `wl_tickers_v1_${watchlistId}`; }
function getPersistedTickers(watchlistId) {
    const c = lsGet(getTickersCacheKey(watchlistId));
    if (!c || !c.tickers) return null;
    return { ...c, isFresh: Date.now() - c.ts < LS_TICKERS_TTL };
}
function setPersistedTickers(watchlistId, tickers) {
    lsSet(getTickersCacheKey(watchlistId), { tickers, ts: Date.now() });
}

// Batched, on-demand fetch of full announcement_text for just the rows
// currently visible in the feed — keeps the bulk list query lightweight
// (see fetchAnnouncements above / the feed effect below, which both omit
// announcement_text from their select).
async function fetchAnnouncementTexts(seqIds, token) {
    if (!seqIds || !seqIds.length) return {};
    try {
        const idIn = `(${seqIds.join(",")})`;
        const r = await fetch(
            `${SUPABASE_URL}/rest/v1/corporate_announcements?seq_id=in.${idIn}&select=seq_id,announcement_text`,
            { headers: { ...hdrs(token), "Range-Unit": "items", Range: "0-199" } }
        );
        if (!r.ok) return {};
        const data = await r.json();
        const map = {};
        for (const row of (data || [])) {
            if (row?.seq_id != null) map[row.seq_id] = row.announcement_text || "";
        }
        return map;
    } catch { return {}; }
}

function getPersistedFeed(userId, watchlistId) {
    // Strictly watchlist-scoped — never fall back to a cross-watchlist key.
    // The old wl_feed_v2_<userId> fallback was the root cause of showing
    // a different watchlist's announcements when the per-WL key was cold.
    //
    // v3 -> v4: bumped so any cache written before the announcement_text
    // trim + 150-row cap (previously up to 1000 rows, with full text) gets
    // silently invalidated on next load instead of being served stale for
    // up to LS_FEED_TTL (24h) on devices that already had a v3 entry.
    if (!userId || !watchlistId) return null;
    const c = lsGet(`wl_feed_v4_${userId}_${watchlistId}`);
    if (!c || !c.data || Date.now() - c.ts > LS_FEED_TTL) return null;
    return c; // { data, ts }
}
function setPersistedFeed(userId, watchlistId, data) {
    // Only write to the watchlist-scoped key — never pollute a shared userId key.
    if (!userId || !watchlistId) return;
    lsSet(`wl_feed_v4_${userId}_${watchlistId}`, { data, ts: Date.now() });
}
function getCacheKey(params) { return JSON.stringify(params); }
function getCached(params) {
    const key = getCacheKey(params);
    const cached = watchlistCache.get(key);
    if (!cached || Date.now() - cached.ts > CACHE_TTL) return null;
    return cached;
}
function setCache(params, data) {
    watchlistCache.set(getCacheKey(params), { ...data, ts: Date.now() });
}
async function dedupedFetch(params, fn) {
    const key = getCacheKey(params);
    if (inFlightRequests.has(key)) return inFlightRequests.get(key);
    const p = fn().finally(() => inFlightRequests.delete(key));
    inFlightRequests.set(key, p);
    return p;
}

// ─── Auth / REST ───────────────────────────────────────────────
function hdrs(token) {
    return { "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token || SUPABASE_ANON_KEY}` };
}
async function GET(path, token) {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { headers: hdrs(token) });
    if (!r.ok) throw new Error(await r.text());
    return r.json();
}
async function POST(path, body, token) {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { method: "POST", headers: { ...hdrs(token), Prefer: "return=representation" }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error(await r.text());
    return r.json();
}
async function PATCH(path, body, token) {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { method: "PATCH", headers: { ...hdrs(token), Prefer: "return=representation" }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error(await r.text());
    return r.json();
}
async function DELETE(path, token) {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { method: "DELETE", headers: hdrs(token) });
    if (!r.ok) throw new Error(await r.text());
}
async function RPC(fn, params, token) {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, { method: "POST", headers: hdrs(token), body: JSON.stringify(params) });
    if (!r.ok) throw new Error(await r.text());
    return r.json();
}

// ─── Data Loader ──────────────────────────────────────────────
// Trend staging, breakout/pullback/vol-spike signals, relative volume,
// pivots, market cap etc. are all precomputed in Postgres (stock_analytics
// matview). A single SECURITY INVOKER RPC (get_watchlist_analytics) joins
// watchlist_items -> stock_analytics server-side, so loading a watchlist
// is exactly 1 network round trip (not per page — see wlAnalyticsCache
// below) instead of the old 2-REST-call fetch. RLS on watchlist_items
// still applies since the RPC is SECURITY INVOKER, so a user can only
// ever pull rows for watchlists they own.

const wlAnalyticsCache = new Map(); // watchlistId -> { ts, rows: rawRow[] }
const WL_ANALYTICS_TTL = 60_000; // 60s — independent of the page/filter-keyed cache above

// Bust the raw-analytics cache for one watchlist (or all, if called with no arg).
// Call this whenever watchlist_items changes (add/remove stock) so stale
// membership doesn't linger for WL_ANALYTICS_TTL.
function invalidateWatchlistAnalyticsCache(watchlistId) {
    if (watchlistId) wlAnalyticsCache.delete(watchlistId);
    else wlAnalyticsCache.clear();
}

// Persisted (localStorage) SWR snapshot of the raw analytics rows, keyed
// per-user per-watchlist. Lets a returning visit paint instantly from the
// last-seen numbers while a background refetch brings them current — this
// cache survives filter/sort changes, unlike the page/filter-keyed
// watchlistCache above, since it's keyed on watchlistId alone.
const LS_ANALYTICS_TTL = 24 * 60 * 60 * 1000; // 24h — stale but usable
function getAnalyticsCacheKey(userId, watchlistId) { return `wl_analytics_v1_${userId}_${watchlistId}`; }
function getPersistedAnalytics(userId, watchlistId) {
    if (!userId || !watchlistId) return null;
    const c = lsGet(getAnalyticsCacheKey(userId, watchlistId));
    if (!c || !c.rows || Date.now() - c.ts > LS_ANALYTICS_TTL) return null;
    return c; // { rows, ts }
}
function setPersistedAnalytics(userId, watchlistId, rows) {
    if (!userId || !watchlistId) return;
    lsSet(getAnalyticsCacheKey(userId, watchlistId), { rows, ts: Date.now() });
}

// Single-round-trip fetch via the get_watchlist_analytics RPC.
async function fetchWatchlistAnalyticsFresh(watchlistId, token) {
    const rows = await RPC("get_watchlist_analytics", { p_watchlist_id: watchlistId }, token);
    const localStars = getPersistedStarSet(watchlistId);
    let sawFallback = false;
    const normalized = (rows || []).map(r => {
        // r.is_starred is `false` when the column exists and is genuinely
        // false, or `null` when the RPC's undefined_column fallback fired
        // server-side (e.g. PostgREST/pg schema cache stale after a
        // migration) — in the null case, defer to localStorage, matching
        // the old two-call fetchItems() fallback behavior.
        if (r.is_starred === null) sawFallback = true;
        return {
            ...r,
            is_starred: r.is_starred ?? localStars.has((r.ticker || "").toUpperCase()),
        };
    });
    if (sawFallback) {
        console.warn("[Watchlist] is_starred column unavailable server-side; using localStorage star cache");
    }
    wlAnalyticsCache.set(watchlistId, { ts: Date.now(), rows: normalized });
    return normalized;
}

// Stale-while-revalidate entry point:
// 1. In-memory cache hit (<WL_ANALYTICS_TTL) → return instantly, no network.
// 2. Else a localStorage snapshot exists → return it instantly, and kick off
//    a background refetch that updates both caches and notifies the caller
//    via onBackgroundUpdate so it can re-render with fresh numbers.
// 3. Else (nothing cached anywhere) → await the network fetch directly.
async function fetchWatchlistAnalytics(watchlistId, token, { userId, onBackgroundUpdate } = {}) {
    const cached = wlAnalyticsCache.get(watchlistId);
    if (cached && Date.now() - cached.ts < WL_ANALYTICS_TTL) return cached.rows;

    const persisted = userId ? getPersistedAnalytics(userId, watchlistId) : null;
    if (persisted?.rows) {
        fetchWatchlistAnalyticsFresh(watchlistId, token)
            .then(fresh => {
                if (userId) setPersistedAnalytics(userId, watchlistId, fresh);
                onBackgroundUpdate?.(fresh);
            })
            .catch(() => { });
        wlAnalyticsCache.set(watchlistId, { ts: Date.now(), rows: persisted.rows });
        return persisted.rows;
    }

    const fresh = await fetchWatchlistAnalyticsFresh(watchlistId, token);
    if (userId) setPersistedAnalytics(userId, watchlistId, fresh);
    return fresh;
}

const numOrNull = v => (v == null ? null : (typeof v === "number" ? v : parseFloat(v)));

// Normalize + filter + sort + paginate raw analytics rows into display rows.
// Factored out so both the initial load and a background SWR update (which
// arrives via onBackgroundUpdate, outside the async loadWatchlistRows call)
// can share the exact same pipeline.
function deriveDisplayRows(raw, { page, pageSize, sortCol, sortAsc, filters }) {
    const f = filters || {};

    // Normalize once — PostgREST returns `numeric` columns as strings.
    let rows = raw.map(r => ({
        ticker: r.ticker,
        name: r.name ?? null,
        ret_3m: numOrNull(r.ret_3m),
        ret_6m: numOrNull(r.ret_6m),
        ret_12m: numOrNull(r.ret_12m),
        rs_rating: numOrNull(r.rs_rating),
        pct_from_high: numOrNull(r.pct_from_high),
        pct_from_low: numOrNull(r.pct_from_low),
        pivot_20w: numOrNull(r.pivot_high_20w),
        high_52w: numOrNull(r.high_52w),
        low_52w: numOrNull(r.low_52w),
        close: numOrNull(r.close),
        rel_vol: numOrNull(r.rel_vol),
        trend: r.trend ?? null,
        signals: r.signals || [],
        sma50: numOrNull(r.sma50),
        sma150: numOrNull(r.sma150),
        sma200: numOrNull(r.sma200),
        market_cap_cr: numOrNull(r.market_cap_cr),
        is_starred: !!r.is_starred,
    }));

    // ── Filters (mirrors get_watchlist_rows semantics) ──────────────
    if (f.rs_min != null) rows = rows.filter(r => r.rs_rating != null && r.rs_rating >= f.rs_min);
    if (f.pct_high_min != null) rows = rows.filter(r => r.pct_from_high != null && r.pct_from_high >= f.pct_high_min);
    if (f.ret3m_min != null) rows = rows.filter(r => r.ret_3m != null && r.ret_3m >= f.ret3m_min);
    if (f.ret6m_min != null) rows = rows.filter(r => r.ret_6m != null && r.ret_6m >= f.ret6m_min);
    if (f.ret12m_min != null) rows = rows.filter(r => r.ret_12m != null && r.ret_12m >= f.ret12m_min);
    if (f.relvol_min != null) rows = rows.filter(r => r.rel_vol != null && r.rel_vol >= f.relvol_min);
    if (f.price_gt_sma50) rows = rows.filter(r => r.close != null && r.sma50 != null && r.close > r.sma50);
    if (f.sma50_gt_sma150) rows = rows.filter(r => r.sma50 != null && r.sma150 != null && r.sma50 > r.sma150);
    if (f.sma50_gt_sma200) rows = rows.filter(r => r.sma50 != null && r.sma200 != null && r.sma50 > r.sma200);
    if (f.sma150_gt_sma200) rows = rows.filter(r => r.sma150 != null && r.sma200 != null && r.sma150 > r.sma200);
    if (f.starredOnly) rows = rows.filter(r => r.is_starred);
    // f.quick: not currently wired to any button (setQuickFilter is never called
    // anywhere in this file), so there's no defined semantics to port — left as a no-op.

    // ── Sort — nulls always last, regardless of direction ────────────
    const col = sortCol || "rs_rating";
    const dir = sortAsc ? 1 : -1;
    rows.sort((a, b) => {
        const av = a[col], bv = b[col];
        if (av == null && bv == null) return 0;
        if (av == null) return 1;
        if (bv == null) return -1;
        return (av - bv) * dir;
    });

    const total = rows.length;
    const start = page * pageSize;
    return { rows: rows.slice(start, start + pageSize), total };
}

async function loadWatchlistRows({ watchlistId, token, page, pageSize, sortCol, sortAsc, filters, userId, onBackgroundUpdate }) {
    const raw = await fetchWatchlistAnalytics(watchlistId, token, {
        userId,
        onBackgroundUpdate: onBackgroundUpdate
            ? (freshRaw) => onBackgroundUpdate(deriveDisplayRows(freshRaw, { page, pageSize, sortCol, sortAsc, filters }))
            : undefined,
    });
    return deriveDisplayRows(raw, { page, pageSize, sortCol, sortAsc, filters });
}

// Market cap now rides along in the same get_watchlist_analytics RPC call
// (stock_analytics.market_cap_cr) — no separate stock_ratios fetch needed.
// See market_cap_cr on each row returned by loadWatchlistRows/deriveDisplayRows.

// ─── Ticker/Company search (autocomplete "Add Stocks") ─────────
// company_financials.name isn't consistently cased in the DB (unlike
// bhav_copy.name) — some rows come back all-lowercase. We title-case on
// display so suggestions always look right regardless of source casing.
// Keeps short connector words lowercase ("of", "and", "&") unless they're
// the first word, and leaves existing all-caps tokens (e.g. "NSE", "IT")
// alone rather than mangling them.
const NAME_MINOR_WORDS = new Set(["of", "and", "the", "for", "&", "in", "on", "at", "to"]);
function toTitleCaseCompanyName(name) {
    if (!name) return name;
    return name
        .split(" ")
        .map((word, i) => {
            if (!word) return word;
            // Leave tokens that are already mixed/upper-case as-is (e.g. "IT", "NCD", "Ltd.")
            if (/[A-Z]/.test(word) && !/^[a-z]/.test(word)) return word;
            const lower = word.toLowerCase();
            if (i > 0 && NAME_MINOR_WORDS.has(lower)) return lower;
            return lower.charAt(0).toUpperCase() + lower.slice(1);
        })
        .join(" ");
}

// Matches on ticker OR company name, then dedupes same-company rows that
// exist on both NSE and BSE — keeping the NSE listing as the canonical one.
// Strips common company-suffix variants ("Limited", "Ltd", "Ltd.", "Pvt Ltd",
// "Private Limited", etc.) plus punctuation/whitespace differences, so
// "Pajson Agro India" and "Pajson Agro India Limited" normalize to the same
// dedupe key even though only one of the NSE/BSE rows carries the suffix.
function normalizeCompanyName(name) {
    return name
        .toLowerCase()
        .replace(/[.,()]/g, "")
        .replace(/\b(private|pvt)\b/g, "")
        .replace(/\b(limited|ltd)\b/g, "")
        .replace(/\s+/g, " ")
        .trim();
}

async function searchCompanies(q, token) {
    if (!q || !q.trim()) return [];
    const term = q.trim();
    try {
        const filter = `or=(ticker.ilike.${encodeURIComponent(term)}*,name.ilike.*${encodeURIComponent(term)}*,nse_code.ilike.${encodeURIComponent(term)}*,bse_code.ilike.${encodeURIComponent(term)}*)`;
        const data = await GET(
            `company_financials?${filter}&select=ticker,name,exchange,current_price&limit=25&order=ticker.asc`,
            token
        );
        // Dedupe by normalized company name — the same company can appear
        // once under NSE and once under BSE, sometimes with a "Limited"/"Ltd"
        // suffix on only one of the two rows. We keep the NSE row when both
        // exist for a given company.
        const byName = new Map(); // normalized name → chosen row
        for (const row of (data || [])) {
            if (!row.ticker || !row.name) continue;
            const key = normalizeCompanyName(row.name);
            if (!key) continue;
            const existing = byName.get(key);
            if (!existing || (row.exchange === "NSE" && existing.exchange !== "NSE")) {
                byName.set(key, row);
            }
        }
        return Array.from(byName.values())
            .slice(0, 10)
            .map(row => ({ ...row, name: toTitleCaseCompanyName(row.name) }));
    } catch {
        return [];
    }
}

// ─── Bulk add: "RELIANCE, TCS, INFY" ───────────────────────────
const isTickerList = v => /[,;]/.test(v || "");

// Uppercases, dedupes, and drops an exchange prefix ("NSE:TCS" → "TCS").
function parseTickerList(v) {
    const seen = new Set();
    for (const part of (v || "").split(/[,;]+/)) {
        const t = part.replace(/["'\\]/g, "").trim().toUpperCase().replace(/^(NSE|BSE):\s*/, "");
        if (t) seen.add(t);
    }
    return [...seen];
}

const BULK_CHUNK = 100; // keeps `in.(…)` URLs and insert bodies small

// Returns { added, existing, unknown, failed } — arrays of tickers.
// One bad ticker never blocks the rest of the list.
async function bulkAddTickers(watchlistId, tickers, token) {
    const out = { added: [], existing: [], unknown: [], failed: [] };
    for (let i = 0; i < tickers.length; i += BULK_CHUNK) {
        const chunk = tickers.slice(i, i + BULK_CHUNK);
        const tickerIn = `(${chunk.map(t => `"${encodeURIComponent(t)}"`).join(",")})`;
        const lookup = path => GET(path, token).then(d => (d || []).map(r => r.ticker)).catch(() => null);
        const [inList, companies, priced] = await Promise.all([
            lookup(`watchlist_items?watchlist_id=eq.${watchlistId}&ticker=in.${tickerIn}&select=ticker`),
            lookup(`company_financials?ticker=in.${tickerIn}&select=ticker`),
            lookup(`stock_52w?ticker=in.${tickerIn}&select=ticker`),
        ]);
        const existing = new Set(inList || []);
        // Only call a ticker unknown when both lookups actually answered.
        const known = companies && priced ? new Set([...companies, ...priced]) : null;
        const toAdd = [];
        for (const t of chunk) {
            if (existing.has(t)) out.existing.push(t);
            else if (known && !known.has(t)) out.unknown.push(t);
            else toAdd.push(t);
        }
        if (!toAdd.length) continue;
        try {
            await POST("watchlist_items", toAdd.map(ticker => ({ watchlist_id: watchlistId, ticker })), token);
            out.added.push(...toAdd);
        } catch (e) {
            // fetch() itself failed (offline) — retrying one by one won't help.
            if (e instanceof TypeError) { out.failed.push(...toAdd); continue; }
            // The insert is all-or-nothing, so retry individually to save the good ones.
            for (let j = 0; j < toAdd.length; j += 10) {
                await Promise.all(toAdd.slice(j, j + 10).map(ticker =>
                    POST("watchlist_items", { watchlist_id: watchlistId, ticker }, token)
                        .then(() => { out.added.push(ticker); })
                        .catch(err => { (/23505|duplicate key/.test(err?.message || "") ? out.existing : out.failed).push(ticker); })
                ));
            }
        }
    }
    return out;
}

// ─── Default-Watchlist Seeding ────────────────────────────────
// When a brand-new user has zero watchlists we clone kumodiit@gmail.com's
// watchlists (names + tickers) into their account as a starting point.
// The seed runs exactly once, guarded by a localStorage flag.
//
// ⚠️  SETUP: replace the placeholder below with the real UUID of
//     kumodiit@gmail.com from your Supabase Auth → Users dashboard.
// ─── Default Watchlist Seeding ───────────────────────────────────────────────
// Copies the template user's watchlists+tickers to a brand-new user via a
// SECURITY DEFINER Postgres RPC that bypasses RLS entirely — the only reliable
// way to read another user's rows from the client.
//
// ⚠️  ONE-TIME SETUP: Run this SQL in Supabase → SQL Editor before deploying:
//
//   CREATE OR REPLACE FUNCTION clone_template_watchlists(
//     p_template_user_id uuid,
//     p_new_user_id      uuid
//   )
//   RETURNS void
//   LANGUAGE plpgsql
//   SECURITY DEFINER          -- runs as postgres superuser, bypasses RLS
//   SET search_path = public
//   AS $$
//   DECLARE
//     src  RECORD;
//     new_wl_id uuid;
//   BEGIN
//     FOR src IN
//       SELECT id, name FROM watchlists WHERE user_id = p_template_user_id ORDER BY created_at
//     LOOP
//       INSERT INTO watchlists (user_id, name)
//         VALUES (p_new_user_id, src.name)
//         RETURNING id INTO new_wl_id;
//
//       INSERT INTO watchlist_items (watchlist_id, ticker)
//         SELECT new_wl_id, ticker
//         FROM   watchlist_items
//         WHERE  watchlist_id = src.id
//         ORDER  BY added_at;
//     END LOOP;
//   END;
//   $$;
//
//   -- Allow any logged-in user to call it (safe — they can only seed themselves)
//   GRANT EXECUTE ON FUNCTION clone_template_watchlists(uuid, uuid) TO authenticated;

// UUID of kumodiit@gmail.com — copy from Supabase Auth → Users dashboard
const TEMPLATE_USER_ID = "d185de46-d490-422d-9b74-cd715d236771";
const SEED_FLAG_KEY = (uid) => `wl_seeded_v3_${uid}`;

// Module-level in-memory guard — blocks duplicate concurrent calls within the
// same page session (e.g. React StrictMode double-invoke, token refresh re-run).
const _seedBusy = new Set();

async function seedDefaultWatchlists(newUserId, token) {
    // Already done this session
    if (_seedBusy.has(newUserId)) return;

    // Already done in a previous session (localStorage flag)
    try { if (localStorage.getItem(SEED_FLAG_KEY(newUserId))) return; } catch { }

    _seedBusy.add(newUserId);
    try {
        // Call the SECURITY DEFINER RPC — it runs as postgres and bypasses all RLS.
        // This is the only reliable way to read another user's rows from the browser.
        const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/clone_template_watchlists`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                apikey: SUPABASE_ANON_KEY,
                Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
                p_template_user_id: TEMPLATE_USER_ID,
                p_new_user_id: newUserId,
            }),
        });

        if (!r.ok) {
            const err = await r.text();
            console.warn("[TradeEdge] clone_template_watchlists RPC failed:", err);
            return;
        }

        // Persist flag so we never seed this user again
        try { localStorage.setItem(SEED_FLAG_KEY(newUserId), "1"); } catch { }
        console.log("[TradeEdge] Default watchlists seeded successfully for", newUserId);
    } catch (err) {
        console.warn("[TradeEdge] Seed failed:", err?.message);
    } finally {
        _seedBusy.delete(newUserId);
    }
}

// ─── Price Cache ───────────────────────────────────────────────
const priceCache = {};
async function fetchPrices(tickers, token) {
    const missing = tickers.filter(t => !priceCache[t]);
    if (missing.length) {
        try {
            const tickerIn = `(${missing.map(t => `"${encodeURIComponent(t)}"`).join(",")})`;
            const r = await fetch(`${SUPABASE_URL}/rest/v1/stock_52w?ticker=in.${tickerIn}&select=ticker,close,pct_from_high`, { headers: { ...hdrs(token), "Range-Unit": "items", Range: "0-9999" } });
            for (const row of (r.ok ? await r.json() : [])) { priceCache[row.ticker] = { price: row.close ?? null, change: row.pct_from_high ?? null }; }
        } catch { }
        missing.forEach(t => { if (!priceCache[t]) priceCache[t] = { price: null, change: null }; });
    }
    return { ...priceCache };
}

// ─── Earnings Date Fetcher ────────────────────────────────────
// Returns a map: { [ticker]: "YYYY-MM-DD" } for the next upcoming earnings date
async function fetchEarningsDates(tickers, token) {
    if (!tickers || tickers.length === 0) return {};
    try {
        const today = new Date().toISOString().slice(0, 10);
        const tickerIn = `(${tickers.map(t => `"${encodeURIComponent(t)}"`).join(",")})`;
        const r = await fetch(
            `${SUPABASE_URL}/rest/v1/earnings_calendar?ticker=in.${tickerIn}&result_date=gte.${today}&select=ticker,result_date&order=result_date.asc`,
            { headers: { ...hdrs(token), "Range-Unit": "items", Range: "0-999" } }
        );
        if (!r.ok) return {};
        const data = await r.json();
        // Keep only the nearest upcoming date per ticker
        const map = {};
        for (const row of (data || [])) {
            if (!row?.ticker || !row?.result_date) continue;
            if (!map[row.ticker]) map[row.ticker] = row.result_date;
        }
        return map;
    } catch { return {}; }
}

// ─── Corporate Action Fetcher (on-demand, per expanded ticker) ─
// corporate_actions.ticker is stored as "NSE:<TICKER>". Returns the single
// most relevant record: nearest UPCOMING ex_date if one exists, else the
// most recent PAST ex_date. Returns null if no records at all.
const CORP_ACTION_LABELS = { DIVIDEND: "Dividend", BONUS: "Bonus", SPLIT: "Split" };
const CORP_ACTION_COLORS = { DIVIDEND: "#22c55e", BONUS: "#8b5cf6", SPLIT: "#f59e0b" };
async function fetchCorporateAction(ticker, token) {
    if (!ticker) return null;
    try {
        const nseTicker = `NSE:${ticker}`;
        const r = await fetch(
            `${SUPABASE_URL}/rest/v1/corporate_actions?ticker=eq.${encodeURIComponent(nseTicker)}&select=ex_date,action_type,ratio,raw_text&order=ex_date.asc`,
            { headers: hdrs(token) }
        );
        if (!r.ok) return null;
        const rows = await r.json();
        if (!rows || rows.length === 0) return null;
        const today = new Date().toISOString().slice(0, 10);
        const upcoming = rows.filter(x => x.ex_date >= today);
        if (upcoming.length) return { ...upcoming[0], isUpcoming: true };
        const past = rows.filter(x => x.ex_date < today).sort((a, b) => b.ex_date.localeCompare(a.ex_date));
        if (past.length) return { ...past[0], isUpcoming: false };
        return null;
    } catch { return null; }
}

// ─── Result-date Fetcher w/ past fallback (on-demand, per expanded ticker) ──
// Nearest UPCOMING result_date if one exists, else the most recent PAST one.
async function fetchResultDateInfo(ticker, token) {
    if (!ticker) return null;
    try {
        const r = await fetch(
            `${SUPABASE_URL}/rest/v1/earnings_calendar?ticker=eq.${encodeURIComponent(ticker)}&select=result_date&order=result_date.asc`,
            { headers: hdrs(token) }
        );
        if (!r.ok) return null;
        const rows = await r.json();
        if (!rows || rows.length === 0) return null;
        const today = new Date().toISOString().slice(0, 10);
        const upcoming = rows.filter(x => x.result_date >= today);
        if (upcoming.length) return { date: upcoming[0].result_date, isUpcoming: true };
        const past = rows.filter(x => x.result_date < today).sort((a, b) => b.result_date.localeCompare(a.result_date));
        if (past.length) return { date: past[0].result_date, isUpcoming: false };
        return null;
    } catch { return null; }
}

// ─── Upcoming results-date badge (shared: header pill + Quality row) ──
function earningsBadgeInfo(resultDateStr) {
    if (!resultDateStr) return null;
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const d = new Date(resultDateStr + "T00:00:00");
    if (isNaN(d)) return null;
    const daysLeft = Math.round((d - today) / 86400000);
    const suffix = daysLeft === 0 ? " (Today)" : daysLeft === 1 ? " (Tomorrow)" : daysLeft > 1 ? ` (in ${daysLeft}d)` : "";
    const color = daysLeft <= 0 ? "#f59e0b" : daysLeft <= 3 ? "#f87171" : daysLeft <= 7 ? "#fb923c" : daysLeft <= 14 ? "#22c55e" : null;
    const shortLabel = d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
    const fullLabel = d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) + suffix;
    return { daysLeft, color, shortLabel, fullLabel };
}

// ─── Corporate Actions card (Detail Panel — shared mobile + desktop) ──
// Shows: 1) the closest corporate action (dividend/bonus/split) — upcoming
// if one exists, else the most recent past one. 2) the closest result date,
// same upcoming-else-past logic. Renders nothing until data has loaded, and
// nothing at all if the ticker has no corporate-action or result-date history.
function fmtCaDate(dateStr) {
    if (!dateStr) return "—";
    const d = new Date(dateStr + "T00:00:00");
    if (isNaN(d)) return "—";
    return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}
function CorpActionsCard({ T, caInfo, compact }) {
    if (!caInfo) return null; // still loading
    const { action, resultInfo } = caInfo;
    if (!action && !resultInfo) return null; // nothing on record for this ticker
    const labelSize = compact ? 13 : 12;
    const titleSize = compact ? 10 : 10;
    const pad = compact ? "12px 16px 12px" : "12px 14px 12px";
    const radius = 12;
    return (
        <div style={{
            background: T.card, border: `1px solid ${T.border}`, borderRadius: radius,
            padding: pad, boxShadow: T.shadow || "none", flexShrink: 0,
        }}>
            <div style={{ fontSize: 11, color: T.muted ?? T.subtext, fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 9, fontFamily: FS }}>
                Corporate Actions
            </div>
            {action ? (
                <div style={{ paddingBottom: 10, marginBottom: 10, borderBottom: `1px solid ${T.border}` }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 5, gap: 8 }}>
                        <span style={{
                            fontSize: compact ? 12 : 11, fontWeight: 600, padding: "2px 8px", borderRadius: 6, flexShrink: 0,
                            color: CORP_ACTION_COLORS[action.action_type] || T.text,
                            background: `${CORP_ACTION_COLORS[action.action_type] || T.subtext}18`,
                            border: `1px solid ${CORP_ACTION_COLORS[action.action_type] || T.border}45`,
                            fontFamily: FS, letterSpacing: "0.03em",
                        }}>
                            {CORP_ACTION_LABELS[action.action_type] || action.action_type}
                        </span>
                        <span style={{ fontSize: compact ? 13 : 11, fontWeight: 600, color: T.subtext, fontFamily: FM, whiteSpace: "nowrap" }}>
                            {fmtCaDate(action.ex_date)}{action.isUpcoming ? " · Upcoming" : ""}
                        </span>
                    </div>
                    <div style={{ fontSize: labelSize, color: T.text, fontFamily: FS, lineHeight: 1.4 }}>
                        {action.raw_text}
                    </div>
                </div>
            ) : (
                <div style={{ fontSize: labelSize, color: T.subtext, opacity: 0.6, paddingBottom: 10 }}>No dividend/bonus/split on record</div>
            )}
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: compact ? "4px 0" : "2px 0" }}>
                <span style={{ fontSize: labelSize, color: T.subtext, fontFamily: FS, opacity: 0.7 }}>Result Date</span>
                <span style={{ fontSize: labelSize, fontWeight: 600, color: T.text, fontFamily: FM }}>
                    {resultInfo ? `${fmtCaDate(resultInfo.date)}${resultInfo.isUpcoming ? " · Upcoming" : " · Reported"}` : "—"}
                </span>
            </div>
        </div>
    );
}

// ─── Formatters ───────────────────────────────────────────────
const fmt = {
    pct: v => v == null ? "—" : (isNaN(+v) ? "—" : ((+v >= 0 ? "+" : "") + ((+v).toFixed(1)) + "%")),
    pctRound: v => v == null ? "—" : (isNaN(+v) ? "—" : ((+v >= 0 ? "+" : "") + Math.round(+v) + "%")),
    price: v => v == null ? "—" : isNaN(+v) ? "—" : "₹" + (+v).toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 0 }),
    priceFull: v => v == null ? "—" : isNaN(+v) ? "—" : "₹" + (+v).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    // v is in crores (₹1 Cr = ₹1e7). Renders "₹1,234 Cr" or "₹24.67T" style.
    marketCap: v => {
        if (v == null || isNaN(+v)) return "—";
        const cr = +v;
        if (cr >= 1e5) return "₹" + (cr / 1e5).toFixed(2) + "L Cr";
        return "₹" + Math.round(cr).toLocaleString("en-IN") + " Cr";
    },
    num: (v, d = 2) => v == null || isNaN(+v) ? "—" : (+v).toFixed(d),
};

// ═══════════════════════════════════════════════════════════════
//  PREMIUM TECHNICALS DETAIL — shared by mobile sheet + desktop panel
//  Merges the stock_analytics row (`row`) with the latest indicators-table
//  snapshot (`ind`) into a clean, densely-informative but minimal set of
//  metric cards. Every numeric value is computed once and reused across
//  the visual (gauge/bar) and the printed figure so they can never disagree.
// ═══════════════════════════════════════════════════════════════

// Thin uppercase section label — the only "chrome" a card gets.
function TechLabel({ children, T, right }) {
    return (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 8 }}>
            <div style={{
                fontSize: 11, color: T.muted ?? T.subtext, fontWeight: 600, textTransform: "uppercase",
                letterSpacing: "0.08em", fontFamily: FS,
            }}>{children}</div>
            {right}
        </div>
    );
}

// One metric line: label left, mono value right, optional small sub-label.
function TechRow({ label, value, color, sub, T, last }) {
    return (
        <div style={{
            display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 10,
            padding: "7px 0", borderBottom: last ? "none" : `1px solid ${T.border}`,
        }}>
            <span style={{ fontSize: 12, color: T.subtext, fontFamily: FS }}>{label}</span>
            <span style={{ display: "flex", alignItems: "baseline", gap: 7 }}>
                {sub != null && <span style={{ fontSize: 11.5, fontFamily: FM, color: color || T.subtext, opacity: 0.8, ...NUM }}>{sub}</span>}
                <span style={{ fontSize: 12.5, fontWeight: 600, color: color || T.text, fontFamily: FM, ...NUM }}>{value}</span>
            </span>
        </div>
    );
}

function TechCard({ title, T, children, right }) {
    return (
        <div style={{
            background: T.card, border: `1px solid ${T.border}`, borderRadius: 12,
            padding: "13px 14px 6px", boxShadow: T.shadow || "none", flexShrink: 0,
        }}>
            <TechLabel T={T} right={right}>{title}</TechLabel>
            {children}
        </div>
    );
}

// RS Rating gauge — a slim 0–99 bar, red→amber→green, with a marker dot.
// Reads instantly next to the raw number, the way an institutional RS
// rating strip does.
function RsGauge({ value, T, width = 84 }) {
    if (value == null || isNaN(+value)) return null;
    const v = Math.max(1, Math.min(99, +value));
    const pct = v / 99;
    const color = v >= 80 ? (T.green ?? "#22c55e") : v >= 50 ? (T.gold ?? T.amber ?? "#d97706") : (T.neg ?? "#e11d48");
    return (
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <div style={{ position: "relative", width, height: 4, borderRadius: 99, background: T.border, opacity: 0.9 }}>
                <div style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: `${pct * 100}%`, borderRadius: 99, background: color }} />
            </div>
        </div>
    );
}

// 52-week range position bar — shows where close sits between the low and
// high, so "From High" / "From Low" percentages get a visual anchor.
function RangeBar({ low, high, close, T, width = 108 }) {
    if (low == null || high == null || close == null) return null;
    const lo = +low, hi = +high, c = +close;
    if (!(hi > lo)) return null;
    const pct = Math.max(0, Math.min(1, (c - lo) / (hi - lo)));
    const color = pct >= 0.8 ? (T.green ?? "#22c55e") : pct <= 0.2 ? (T.neg ?? "#e11d48") : (T.gold ?? T.amber ?? "#d97706");
    return (
        <div style={{ position: "relative", width, height: 4, borderRadius: 99, background: T.border, opacity: 0.9, margin: "2px 0 8px" }}>
            <div style={{
                position: "absolute", left: `calc(${pct * 100}% - 3px)`, top: -2, width: 8, height: 8,
                borderRadius: "50%", background: color, border: `2px solid ${T.card}`, boxShadow: "0 0 0 1px " + T.border,
            }} />
        </div>
    );
}

// Small structural check row — is price above/below a given MA — used to
// give the moving-average ladder an at-a-glance read, not just raw numbers.
function TrendDot({ above, T }) {
    if (above == null) return null;
    const color = above ? (T.green ?? "#22c55e") : (T.neg ?? "#e11d48");
    return <span style={{ width: 6, height: 6, borderRadius: "50%", background: color, display: "inline-block", flexShrink: 0 }} />;
}

// Full technicals body: Performance, Trend & Moving Averages, Relative
// Strength, Pivot Levels, 52-Week Range, Volume & Size. `row` is the
// stock_analytics record already on hand; `ind` is the (optionally still
// loading — pass null) latest indicators-table snapshot with the deeper
// fields stock_analytics doesn't carry.
// Quarterly Financials card — a compact results-strip table: Quarter,
// Revenue, Revenue QoQ/YoY growth, PAT ("Net Income") QoQ/YoY growth.
// `rows` is the array from company_quarterly_financials (already sorted
// period.desc), or null/undefined while loading / on no-data.
function QuarterlyFinancialsCard({ rows, T }) {
    if (rows === undefined) return null; // not requested yet (no ticker)
    const th = { padding: "0 4px 5px", fontFamily: FS, fontSize: 10.5, fontWeight: 600, color: T.muted ?? T.subtext, textTransform: "uppercase", letterSpacing: "0.06em", textAlign: "right", whiteSpace: "nowrap" };
    const td = { padding: "7px 4px", fontFamily: FM, fontSize: 12, textAlign: "right", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" };
    const gc = v => (v == null || isNaN(+v)) ? T.subtext : (+v >= 0 ? (T.green ?? "#22c55e") : (T.neg ?? "#e11d48"));

    return (
        <TechCard title="Quarterly Financials" T={T}>
            {rows === null && (
                <div style={{ padding: "8px 0", fontSize: 11, color: T.subtext, opacity: 0.6 }}>Loading…</div>
            )}
            {Array.isArray(rows) && rows.length === 0 && (
                <div style={{ padding: "8px 0", fontSize: 11, color: T.subtext, opacity: 0.6 }}>No data</div>
            )}
            {Array.isArray(rows) && rows.length > 0 && (
                <div style={{ overflowX: "auto", margin: "0 -2px" }}>
                    <table style={{ borderCollapse: "collapse", width: "100%", minWidth: 340 }}>
                        <thead>
                            <tr>
                                <th style={{ ...th, textAlign: "left" }}>Quarter</th>
                                <th style={th}>Revenue</th>
                                <th style={th} colSpan={2}>Rev Growth</th>
                                <th style={th} colSpan={2}>PAT Growth</th>
                            </tr>
                            <tr>
                                <th style={{ ...th, textAlign: "left", padding: "0 4px 6px" }} />
                                <th style={{ ...th, padding: "0 4px 6px" }} />
                                <th style={{ ...th, padding: "0 4px 6px" }}>QoQ</th>
                                <th style={{ ...th, padding: "0 4px 6px" }}>YoY</th>
                                <th style={{ ...th, padding: "0 4px 6px" }}>QoQ</th>
                                <th style={{ ...th, padding: "0 4px 6px" }}>YoY</th>
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map((r, i) => (
                                <tr key={r.period ?? i} style={{ borderTop: `1px solid ${T.border}` }}>
                                    <td style={{ ...td, textAlign: "left", color: T.text, fontWeight: 600 }}>{r.quarter ?? "—"}</td>
                                    <td style={{ ...td, color: T.text }}>{fmt.num(r.revenue, 0)}</td>
                                    <td style={{ ...td, color: gc(r.qoq_rev_growth) }}>{fmt.pct(r.qoq_rev_growth)}</td>
                                    <td style={{ ...td, color: gc(r.yoy_rev_growth) }}>{fmt.pct(r.yoy_rev_growth)}</td>
                                    <td style={{ ...td, color: gc(r.qoq_pat_growth) }}>{fmt.pct(r.qoq_pat_growth)}</td>
                                    <td style={{ ...td, color: gc(r.yoy_pat_growth), fontWeight: 600 }}>{fmt.pct(r.yoy_pat_growth)}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </TechCard>
    );
}

function TechnicalsDetail({ row, ind, T, resultInfo, qtrFin }) {
    const rc = v => retColor(v, T);
    const close = row.close;

    // Trend & Moving Averages — prefer the indicators snapshot for sma20
    // (not on stock_analytics) and fall back to stock_analytics for the rest
    // so the section renders immediately, then fills in as `ind` arrives.
    const sma20 = ind?.sma20 ?? null;
    const sma50 = row.sma50 ?? ind?.sma50 ?? null;
    const sma150 = row.sma150 ?? ind?.sma150 ?? null;
    const sma200 = row.sma200 ?? ind?.sma200 ?? null;
    const distPct = (ma) => (close != null && ma) ? `${close >= ma ? "+" : ""}${(((close - ma) / ma) * 100).toFixed(1)}%` : null;

    // Relative Strength — rs_3m/6m/12m + rs_score are RS-vs-benchmark scores
    // (not the same as ret_3m/6m/12m raw returns shown in Performance).
    const rs3 = row.rs_3m ?? ind?.rs_3m ?? null;
    const rs6 = row.rs_6m ?? ind?.rs_6m ?? null;
    const rs12 = row.rs_12m ?? ind?.rs_12m ?? null;

    // Pivot ladder — 20W pivot already rides on stock_analytics; the rest
    // (10D/20D/10W) only exist in the indicators table.
    const p10d = ind?.pivot_high_10d ?? null;
    const p20d = ind?.pivot_high_20d ?? null;
    const p10w = ind?.pivot_high_10w ?? null;
    const p20w = row.pivot_20w ?? ind?.pivot_high_20w ?? null;

    const marketCap = row.market_cap_cr ?? ind?.market_cap_cr ?? null;
    const capCategory = ind?.cap_category ?? row.cap_category ?? null;

    return (
        <>
            {/* Trend & Moving Averages */}
            <TechCard title="Trend & Moving Averages" T={T}>
                {[["20 DMA", sma20], ["50 DMA", sma50], ["150 DMA", sma150], ["200 DMA", sma200]].map(([label, ma], i, arr) => (
                    <TechRow key={label} T={T} last={i === arr.length - 1}
                        label={<span style={{ display: "flex", alignItems: "center", gap: 6 }}><TrendDot T={T} above={ma != null && close != null ? close >= ma : null} />{label}</span>}
                        value={fmt.priceFull(ma)}
                        sub={ma != null ? distPct(ma) : null}
                        color={ma != null && close != null ? (close >= ma ? T.green : (T.neg ?? "#e11d48")) : undefined}
                    />
                ))}
            </TechCard>

            {/* Relative Strength */}
            <TechCard title="Relative Strength" T={T}
                right={row.rs_rating != null ? <RsGauge T={T} value={row.rs_rating} /> : null}>
                <TechRow T={T} label="RS Rating" value={row.rs_rating != null ? Math.round(row.rs_rating) : "—"} color={T.green} />
                <TechRow T={T} label="RS 3 Month" value={fmt.num(rs3)} />
                <TechRow T={T} label="RS 6 Month" value={fmt.num(rs6)} />
                <TechRow T={T} label="RS 12 Month" value={fmt.num(rs12)} last />
            </TechCard>

            {/* Pivot Levels */}
            <TechCard title="Pivot Levels" T={T}>
                <TechRow T={T} label="10-Day High" value={fmt.priceFull(p10d)} />
                <TechRow T={T} label="20-Day High" value={fmt.priceFull(p20d)} />
                <TechRow T={T} label="10-Week High" value={fmt.priceFull(p10w)} />
                <TechRow T={T} label="20-Week High" value={fmt.priceFull(p20w)}
                    sub={p20w != null && close != null ? `${close >= p20w ? "+" : ""}${(((close - p20w) / p20w) * 100).toFixed(1)}%` : null}
                    color={p20w != null && close != null ? (close >= p20w ? T.green : undefined) : undefined} last />
            </TechCard>

            {/* 52-Week Range */}
            <TechCard title="52-Week Range" T={T}>
                <RangeBar T={T} low={row.low_52w} high={row.high_52w} close={close} />
                <TechRow T={T} label="52W High" value={fmt.priceFull(row.high_52w)} />
                <TechRow T={T} label="52W Low" value={fmt.priceFull(row.low_52w)} />
                <TechRow T={T} label="From High" value={fmt.pct(row.pct_from_high)} color={rc(row.pct_from_high)} />
                <TechRow T={T} label="From Low" value={row.pct_from_low != null ? `+${Math.round(row.pct_from_low)}%` : "—"} color={T.green} last />
            </TechCard>

            {/* Volume & Size */}
            <TechCard title="Volume & Size" T={T}>
                <TechRow T={T} label="Rel Volume" value={row.rel_vol != null ? `${row.rel_vol.toFixed(1)}×` : "—"} color={row.rel_vol >= 2 ? T.pos : undefined} />
                <TechRow T={T} label="Market Cap" value={fmt.marketCap(marketCap)} />
                <TechRow T={T} label="Cap Category" value={capCategory ? capCategory[0].toUpperCase() + capCategory.slice(1) : "—"} last />
            </TechCard>

            {/* Quarterly Financials */}
            <QuarterlyFinancialsCard rows={qtrFin} T={T} />
        </>
    );
}

// ─── Screen-membership pill config (shared: table + card rows) ─
// Solid-tint, high-legibility badges — matches the flat "TAGS / FILTERS" style.
const SCREEN_PILL_CFG = {
    "RS Leader": { color: "#3b82f6", bg: "rgba(59,130,246,0.14)", border: "rgba(59,130,246,0.32)" },
    "Near 52W High": { color: "#3b82f6", bg: "rgba(59,130,246,0.14)", border: "rgba(59,130,246,0.32)" },
    "Multi-TF RS": { color: "#6366f1", bg: "rgba(99,102,241,0.14)", border: "rgba(99,102,241,0.32)" },
    "RS Accel": { color: "#6366f1", bg: "rgba(99,102,241,0.14)", border: "rgba(99,102,241,0.32)" },
    "52W High BO": { color: "#16a34a", bg: "rgba(22,163,74,0.14)", border: "rgba(22,163,74,0.32)" },
    "Vol Breakout": { color: "#16a34a", bg: "rgba(22,163,74,0.14)", border: "rgba(22,163,74,0.32)" },
    "Pivot BO": { color: "#0ea5e9", bg: "rgba(14,165,233,0.14)", border: "rgba(14,165,233,0.32)" },
    "Pullback 50DMA": { color: "#f59e0b", bg: "rgba(245,158,11,0.14)", border: "rgba(245,158,11,0.32)" },
    "Shallow PB": { color: "#f59e0b", bg: "rgba(245,158,11,0.14)", border: "rgba(245,158,11,0.32)" },
    "Weekly PB": { color: "#f59e0b", bg: "rgba(245,158,11,0.14)", border: "rgba(245,158,11,0.32)" },
    "Vol Dry-up": { color: "#94a3b8", bg: "rgba(148,163,184,0.14)", border: "rgba(148,163,184,0.30)" },
    "Large Cap": { color: "#64748b", bg: "rgba(100,116,139,0.12)", border: "rgba(100,116,139,0.28)" },
};
const SCREEN_PRIORITY = ["RS Leader", "52W High BO", "Pivot BO", "Vol Breakout", "Pullback 50DMA", "Shallow PB", "Weekly PB", "Vol Dry-up", "Large Cap"];

// Derives the screen/tag pills for a row from its raw fields — single
// source of truth used by the mobile card row.
function deriveRowScreens(row) {
    const rs = row.rs_rating ?? 0;
    const cl = row.close ?? 0;
    const s50 = row.sma50 ?? 0;
    const s200 = row.sma200 ?? 0;
    const pctH = row.pct_from_high ?? 0;
    const rv = row.rel_vol ?? 0;
    const p20w = row.pivot_20w ?? 0;

    const rowScreens = [];
    if (rs >= 85) rowScreens.push("RS Leader");
    if (pctH >= -5 && cl > s50 && cl > s200) rowScreens.push("Near 52W High");
    if (rs >= 70 && rv >= 2.0 && cl > s50 && cl > s200) rowScreens.push("Vol Breakout");
    if (pctH >= -7 && cl > s50 && cl > s200 && rs >= 80) rowScreens.push("52W High BO");
    if (p20w > 0 && cl >= p20w * 0.97 && cl > s50 && s200 > 0) rowScreens.push("Pivot BO");
    if (s50 > 0 && Math.abs(cl - s50) / s50 < 0.03 && cl > s200 && rs >= 70) rowScreens.push("Pullback 50DMA");
    if (p20w > 0 && cl < p20w && cl >= p20w * 0.95 && cl > s50 && rs >= 80) rowScreens.push("Shallow PB");
    if (p20w > 0 && cl >= p20w * 0.95 && cl > s50 && rs >= 75) rowScreens.push("Weekly PB");
    if (rv > 0 && rv < 0.7 && cl > s50 && cl > s200 && rs >= 60) rowScreens.push("Vol Dry-up");
    if (rowScreens.length === 0 && (row.market_cap_cr ?? 0) >= 20000) rowScreens.push("Large Cap");

    return [...rowScreens].sort((a, b) => {
        const ai = SCREEN_PRIORITY.indexOf(a), bi = SCREEN_PRIORITY.indexOf(b);
        return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
    });
}

// ─── Sparkline (mini) ─────────────────────────────────────────
// Direction is taken from the series itself (first vs last close) unless `positive` is passed.
const Sparkline = memo(({ data, positive, width = 60, height = 24, pos = "#22c55e", neg = "#f87171", fill = false, strokeWidth = 1.4, opacity = 1 }) => {
    const vals = Array.isArray(data) ? data.map(d => +d.close).filter(v => isFinite(v)) : [];
    if (vals.length < 2) return <svg width={width} height={height} aria-hidden="true" style={{ display: "block" }} />;
    const mn = Math.min(...vals), mx = Math.max(...vals), rng = mx - mn || 1;
    const up = positive ?? vals[vals.length - 1] >= vals[0];
    const pts = vals.map((v, i) => `${((i / (vals.length - 1)) * width).toFixed(1)},${(height - ((v - mn) / rng) * (height - 4) - 2).toFixed(1)}`).join(" ");
    const color = up ? pos : neg;
    const gid = `wlsp-${up ? "u" : "d"}`;
    return (
        <svg width={width} height={height} aria-hidden="true" style={{ overflow: "visible", opacity, display: "block" }}>
            {fill && (
                <defs>
                    <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={color} stopOpacity="0.2" />
                        <stop offset="100%" stopColor={color} stopOpacity="0" />
                    </linearGradient>
                </defs>
            )}
            {fill && <polygon points={`0,${height} ${pts} ${width},${height}`} fill={`url(#${gid})`} />}
            <polyline points={pts} fill="none" stroke={color} strokeWidth={strokeWidth} strokeLinejoin="round" strokeLinecap="round" />
        </svg>
    );
});

// ─── Sidebar watchlist icon (star for active, folder otherwise) ───────
const WlIcon = memo(({ active, color }) => {
    const common = { width: 14, height: 14, viewBox: "0 0 24 24", fill: "none", stroke: color, strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" };
    if (active) {
        return (
            <svg {...common} fill={color} stroke="none">
                <polygon points="12 2 15.09 8.63 22 9.27 16.5 14.14 18.18 21 12 17.27 5.82 21 7.5 14.14 2 9.27 8.91 8.63 12 2" />
            </svg>
        );
    }
    return (
        <svg {...common}>
            <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
        </svg>
    );
});

// ─── Minimal Status Pills ─────────────────────────────────────
// Replaces colorful badges with dim bordered pills: [S2] [BO] [VOL]
const StatusPills = memo(({ row, screenMembership, T }) => {
    const pills = [];
    if (row.trend === "stage2") pills.push({ label: "Stage 2", title: "Stage 2 — Above 50 & 200 DMA" });
    else if (row.trend === "stage1") pills.push({ label: "Stage 1", title: "Stage 1 — Above 200 DMA" });
    if (row.signals?.includes("breakout")) pills.push({ label: "Near 52w High", title: "Near 52W High Breakout" });
    if (row.signals?.includes("vol_spike")) pills.push({ label: "Volume Spike", title: "Volume Spike ≥1.5×" });
    if (row.signals?.includes("pullback")) pills.push({ label: "Pullback to 50DMA", title: "Pullback to 50 DMA" });
    const screens = screenMembership[row.ticker] || [];
    if (screens.includes("RS Leader") || screens.includes("RS Accel")) pills.push({ label: "RS Accelerating", title: "RS Leader or Accelerating" });
    const pillStyle = {
        fontSize: "11px", padding: "2px 5px", borderRadius: "6px",
        border: `1px solid ${T.border}`, color: T.subtext,
        background: "transparent", cursor: "default", whiteSpace: "nowrap",
        letterSpacing: "0.03em", fontWeight: 500,
    };
    return (
        <div style={{ display: "flex", gap: 3, alignItems: "center", flexWrap: "nowrap", overflow: "hidden" }}>
            {pills.slice(0, 4).map(p => (
                <span key={p.label} title={p.title} style={pillStyle}>{p.label}</span>
            ))}
        </div>
    );
});

// ─── Return Color (uses T tokens) ─────────────────────────────
const retColor = (v, T) => v == null ? T.subtext : +v >= 0 ? T.pos : T.neg;

// ─── Skeletons ────────────────────────────────────────────────
const wlShimmer = T => ({
    borderRadius: 6,
    background: `linear-gradient(90deg, ${T.mutedFill ?? T.border} 25%, ${T.hover} 50%, ${T.mutedFill ?? T.border} 75%)`,
    backgroundSize: "200% 100%", animation: "shimmer 1.4s ease-in-out infinite",
});
const SkeletonRow = ({ T, card }) => card ? (
    <div style={{ padding: "13px 14px", border: `1px solid ${T.border}`, borderRadius: 12, marginBottom: 8, background: T.card }}>
        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 9 }}>
            <div style={{ ...wlShimmer(T), width: 110, height: 14 }} />
            <div style={{ ...wlShimmer(T), width: 72, height: 14 }} />
        </div>
        <div style={{ ...wlShimmer(T), width: 150, height: 11, marginBottom: 10 }} />
        <div style={{ ...wlShimmer(T), width: 200, height: 11 }} />
    </div>
) : (
    <div style={{ display: "flex", alignItems: "center", gap: 14, height: 52, padding: "0 16px", borderBottom: `1px solid ${T.border}` }}>
        <div style={{ ...wlShimmer(T), width: 18, height: 18, borderRadius: 5 }} />
        <div style={{ flex: "0 0 180px" }}>
            <div style={{ ...wlShimmer(T), width: 84, height: 12, marginBottom: 6 }} />
            <div style={{ ...wlShimmer(T), width: 130, height: 10 }} />
        </div>
        <div style={{ ...wlShimmer(T), width: 34, height: 12 }} />
        <div style={{ flex: 1 }} />
        {[78, 60, 48, 48, 52].map((w, i) => <div key={i} style={{ ...wlShimmer(T), width: w, height: 12 }} />)}
    </div>
);

// ─── Sort Icon ────────────────────────────────────────────────
const SortIco = ({ active, asc }) => (
    <span style={{ marginLeft: 3, fontSize: 11, opacity: active ? 1 : 0.35, color: "inherit" }}>
        {active ? (asc ? "▲" : "▼") : "⬍"}
    </span>
);

// ─── Filter Panel ─────────────────────────────────────────────
function FilterPanel({ filters, onChange, onApply, onClear, visible, T, isMobile }) {
    if (!visible) return null;
    const NumField = (label, key, ph) => (
        <div style={{ display: "flex", flexDirection: "column", gap: isMobile ? 6 : 7, minWidth: 0 }}>
            <label style={{ fontSize: isMobile ? 11 : 11, fontWeight: 500, color: T.subtext, textTransform: "uppercase", letterSpacing: isMobile ? "0.08em" : "0.1em" }}>{label}</label>
            <input type="number" value={filters[key] ?? ""} placeholder={ph}
                onChange={e => onChange(key, e.target.value === "" ? null : +e.target.value)}
                style={{
                    padding: isMobile ? "12px 12px" : "10px 12px",
                    background: T.card, border: `1px solid ${T.border}`,
                    borderRadius: isMobile ? 10 : 10, color: T.text, fontSize: isMobile ? 15 : 13,
                    minHeight: isMobile ? 46 : 40,
                    fontFamily: FM, outline: "none", width: "100%", boxSizing: "border-box"
                }}
            />
        </div>
    );
    const SMA_FILTERS = [
        { key: "price_gt_sma50", label: "Price > 50 SMA" },
        { key: "sma50_gt_sma150", label: "50 > 150 SMA" },
        { key: "sma50_gt_sma200", label: "50 > 200 SMA" },
        { key: "sma150_gt_sma200", label: "150 > 200 SMA" },
    ];

    const content = (
        <>
            {isMobile && (
                <div style={{ display: "flex", justifyContent: "center", paddingTop: 10, paddingBottom: 8, flexShrink: 0 }}>
                    <div style={{ width: 42, height: 5, borderRadius: 99, background: T.border, opacity: 0.8 }} />
                </div>
            )}
            <div style={{ padding: isMobile ? "0 16px 0" : 18, overflowY: isMobile ? "auto" : "visible", flex: isMobile ? 1 : "none" }}>
                {isMobile && (
                    <div style={{ marginBottom: 18 }}>
                        <div style={{ fontSize: 20, fontWeight: 500, color: T.text, marginBottom: 4, letterSpacing: "-0.03em", fontFamily: FS }}>Filters</div>
                        <div style={{ fontSize: 12, color: T.subtext, lineHeight: 1.45, fontFamily: FS }}>Refine quality, momentum, and trend structure for this watchlist.</div>
                    </div>
                )}
                {!isMobile && (
                    <div style={{ marginBottom: 14 }}>
                        <div style={{ fontSize: 11, fontWeight: 500, color: T.subtext, textTransform: "uppercase", letterSpacing: "0.12em", marginBottom: 6 }}>Filters</div>
                        <div style={{ fontSize: 13, fontWeight: 500, color: T.text, fontFamily: FS }}>Screen for leaders with cleaner structure</div>
                    </div>
                )}
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: isMobile ? 12 : 12, marginBottom: isMobile ? 18 : 14 }}>
                    {NumField("RS ≥", "rs_min", "80")}
                    {NumField("Rel Vol ≥", "relvol_min", "1.5")}
                    {NumField("Ret 3M ≥", "ret3m_min", "0")}
                    {NumField("Ret 6M ≥", "ret6m_min", "20")}
                    {NumField("Ret 12M ≥", "ret12m_min", "50")}
                    {NumField("52W High ≥%", "pct_high_min", "-10")}
                </div>
                <div style={{ borderTop: `1px solid ${T.border}`, paddingTop: isMobile ? 16 : 14, marginBottom: isMobile ? 18 : 12 }}>
                    <div style={{ fontSize: isMobile ? 11 : 11, fontWeight: 600, color: T.subtext, textTransform: "uppercase", letterSpacing: "0.1em", marginBottom: isMobile ? 12 : 8 }}>SMA Conditions</div>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: isMobile ? 10 : 8 }}>
                        {SMA_FILTERS.map(({ key, label }) => {
                            const active = !!filters[key];
                            return (
                                <button key={key} onClick={() => onChange(key, active ? null : true)}
                                    style={{
                                        padding: isMobile ? "12px 10px" : "10px 10px", fontSize: isMobile ? 12 : 11, fontWeight: 600,
                                        background: active ? `${T.accent}15` : "transparent",
                                        color: active ? T.accent : T.subtext,
                                        border: `1px solid ${active ? T.accent : T.border}`,
                                        borderRadius: isMobile ? 10 : 10, cursor: "pointer", textAlign: "left", fontFamily: FS,
                                        minHeight: isMobile ? 52 : 44, lineHeight: 1.3
                                    }}>
                                    {label}
                                </button>
                            );
                        })}
                    </div>
                </div>
                <div style={{ display: "flex", gap: 10, flexWrap: "nowrap", position: isMobile ? "sticky" : "static", bottom: 0, background: isMobile ? T.surface : "transparent", padding: isMobile ? "14px 0 calc(14px + env(safe-area-inset-bottom, 0px))" : 0, marginTop: isMobile ? 0 : 6, borderTop: isMobile ? `1px solid ${T.border}` : "none" }}>
                    <button onClick={onApply} style={{
                        flex: 1, padding: isMobile ? "12px 0" : "10px 0",
                        background: T.text, color: T.surface,
                        border: `1px solid ${T.text}`, borderRadius: isMobile ? 10 : 10,
                        minHeight: isMobile ? 48 : 40,
                        fontSize: isMobile ? 13 : 12, fontWeight: 600, cursor: "pointer",
                        boxShadow: "0 10px 24px rgba(15,23,42,0.16)",
                        fontFamily: FS
                    }}>Apply</button>
                    <button onClick={onClear} style={{
                        flex: 1, padding: isMobile ? "12px 0" : "10px 0",
                        background: "transparent", color: T.subtext,
                        border: `1px solid ${T.border}`, borderRadius: isMobile ? 10 : 10,
                        minHeight: isMobile ? 48 : 40,
                        fontSize: isMobile ? 13 : 12, cursor: "pointer",
                        fontFamily: FS
                    }}>Clear</button>
                </div>
            </div>
        </>
    );

    if (isMobile) {
        return (
            <>
                <div onClick={onClear}
                    style={{ position: "fixed", inset: 0, zIndex: 290, background: "rgba(0,0,0,0.45)" }} />
                <div style={{
                    position: "fixed", left: 0, right: 0, bottom: "calc(58px + env(safe-area-inset-bottom, 0px))", zIndex: 300,
                    background: T.surface, borderTop: `1px solid ${T.border}`,
                    borderRadius: "20px 20px 0 0",
                    display: "flex", flexDirection: "column",
                    maxHeight: "calc(86vh - 58px)",
                    animation: "slideInBottom 0.22s cubic-bezier(0.4,0,0.2,1)",
                    boxShadow: "0 -2px 12px rgba(0,0,0,0.3)",
                }}>
                    {content}
                </div>
            </>
        );
    }

    return (
        <div style={{
            position: "absolute", top: "calc(100% + 6px)", right: 0, zIndex: 300,
            width: 360,
            background: T.surface, border: `1px solid ${T.border}`, borderRadius: 12,
            boxShadow: "0 20px 50px rgba(0,0,0,0.22)", animation: "slideUp 0.15s ease",
            overflow: "hidden",
        }}>
            {content}
        </div>
    );
}

// ─── Ticker/Company Autocomplete ────────────────────────────────
function TickerSearch({ value, onChange, onSelect, onSubmit, addError, T, compact, isMobile = false, token, chromeMode = false }) {
    const [sugg, setSugg] = useState([]);
    const [open, setOpen] = useState(false);
    const [hi, setHi] = useState(-1);
    const [busy, setBusy] = useState(false);
    const ref = useRef(null);
    const reqId = useRef(0);
    useEffect(() => {
        const h = e => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
        // Capture phase: this must run BEFORE the suggestion's own onMouseDown
        // handler fires and unmounts the row (picking a suggestion removes it
        // from the DOM), otherwise e.target is already detached by the time a
        // bubble-phase listener checks .contains() and this closes wrongly.
        document.addEventListener("mousedown", h, true); return () => document.removeEventListener("mousedown", h, true);
    }, []);
    const search = useCallback(async q => {
        if (!q || q.length < 1) { setSugg([]); setOpen(false); return; }
        // A comma-separated list isn't a search term; also discard any response still in flight.
        if (isTickerList(q)) { reqId.current++; setSugg([]); setOpen(false); setHi(-1); setBusy(false); return; }
        const myReq = ++reqId.current;
        setBusy(true);
        try {
            const data = await searchCompanies(q, token);
            if (myReq !== reqId.current) return; // stale response — a newer keystroke has fired since
            setSugg(data); setOpen(data.length > 0);
        } catch { if (myReq === reqId.current) setSugg([]); }
        if (myReq === reqId.current) setBusy(false);
    }, [token]);
    // Selecting a suggestion stores the ticker (used for the API call / value)
    // but hands the company name up too, so the caller can show it immediately.
    const pick = s => { onChange(s.ticker); onSelect(s.ticker, s.name); setSugg([]); setOpen(false); setHi(-1); };
    const onKD = e => {
        if (e.key === "ArrowDown") { e.preventDefault(); setHi(h => Math.min(h + 1, sugg.length - 1)); }
        else if (e.key === "ArrowUp") { e.preventDefault(); setHi(h => Math.max(h - 1, 0)); }
        else if (e.key === "Enter") { if (hi >= 0 && sugg[hi]) { pick(sugg[hi]); } else { setOpen(false); onSubmit(); } }
        else if (e.key === "Escape") { setOpen(false); }
    };
    return (
        <div ref={ref} style={{ position: "relative" }}>
            <div style={{ display: "flex", gap: isMobile ? 8 : 6, alignItems: "center" }}>
                <div style={{ flex: 1, position: "relative" }}>
                    <input
                        value={value}
                        onChange={e => { onChange(e.target.value); search(e.target.value); }}
                        onKeyDown={onKD}
                        onFocus={() => sugg.length > 0 && setOpen(true)}
                        placeholder="Add ticker or company…"
                        style={{
                            width: "100%", padding: isMobile ? "12px 38px 12px 13px" : "8px 32px 8px 10px",
                            background: chromeMode ? "rgba(255,255,255,0.06)" : T.card,
                            border: `1px solid ${addError ? "#f87171" : (chromeMode ? "rgba(255,255,255,0.12)" : T.border)}`,
                            borderRadius: isMobile ? 10 : 6, color: chromeMode ? "#e7ecf5" : T.text, fontSize: isMobile ? 16 : 12, outline: "none",
                            fontFamily: FM, textTransform: "uppercase",
                            letterSpacing: "0.04em",
                            boxShadow: addError ? "none" : "inset 0 1px 0 rgba(255,255,255,0.04)",
                            transition: "border-color 0.16s ease, box-shadow 0.16s ease, background 0.16s ease",
                        }}
                        onFocusCapture={e => {
                            e.currentTarget.style.borderColor = addError ? "#f87171" : `${T.accent}90`;
                            e.currentTarget.style.boxShadow = `0 0 0 3px ${T.accent}22`;
                            if (sugg.length > 0) setOpen(true);
                        }}
                        onBlur={e => {
                            e.currentTarget.style.borderColor = addError ? "#f87171" : (chromeMode ? "rgba(255,255,255,0.12)" : T.border);
                            e.currentTarget.style.boxShadow = addError ? "none" : "inset 0 1px 0 rgba(255,255,255,0.04)";
                        }}
                    />
                    <span style={{ position: "absolute", right: isMobile ? 12 : 9, top: "50%", transform: "translateY(-50%)", fontSize: busy ? 11 : 12, color: chromeMode ? "rgba(255,255,255,0.4)" : T.subtext, animation: busy ? "spin 0.8s linear infinite" : "none", display: "inline-block", pointerEvents: "none", opacity: 0.7 }}>{busy ? "..." : "+"}</span>
                </div>
                {compact && (
                    <button onClick={onSubmit} disabled={!value.trim()}
                        style={{
                            width: isMobile ? 42 : 32,
                            height: isMobile ? 42 : 32,
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            background: value.trim() ? T.accent : "transparent",
                            color: value.trim() ? "#ffffff" : (chromeMode ? "rgba(255,255,255,0.4)" : T.subtext),
                            border: `1px solid ${value.trim() ? T.accent : (chromeMode ? "rgba(255,255,255,0.12)" : T.border)}`,
                            borderRadius: isMobile ? 10 : 6,
                            fontSize: 16,
                            fontWeight: 600,
                            cursor: !value.trim() ? "not-allowed" : "pointer",
                            opacity: !value.trim() ? 0.45 : 1,
                            flexShrink: 0,
                            transition: "transform 0.14s ease, opacity 0.14s ease, background 0.14s ease",
                        }}>+</button>
                )}
            </div>
            {open && sugg.length > 0 && (
                <div style={{ position: "absolute", top: "calc(100% + 6px)", left: 0, zIndex: 400, background: chromeMode ? "#111a2b" : T.surface, border: `1px solid ${chromeMode ? "rgba(255,255,255,0.1)" : T.border}`, borderRadius: 10, minWidth: "100%", maxHeight: 260, overflowY: "auto", boxShadow: "0 18px 44px rgba(0,0,0,0.28)", overflow: "hidden" }}>
                    {sugg.map((s, i) => (
                        <div key={s.ticker} onMouseDown={() => pick(s)} onMouseEnter={() => setHi(i)}
                            style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, padding: isMobile ? "10px 12px" : "8px 10px", cursor: "pointer", background: i === hi ? (chromeMode ? "rgba(255,255,255,0.06)" : T.hover) : "transparent", borderBottom: `1px solid ${chromeMode ? "rgba(255,255,255,0.08)" : T.border}` }}>
                            <div style={{ display: "flex", flexDirection: "column", gap: 1, minWidth: 0 }}>
                                <span style={{
                                    fontWeight: 600, fontSize: 12, color: chromeMode ? "#e7ecf5" : T.text,
                                    fontFamily: FS, textTransform: "none",
                                    whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: 200,
                                }}>{s.name}</span>
                                <span style={{ fontSize: 11, color: chromeMode ? "rgba(255,255,255,0.42)" : T.subtext, fontFamily: FM, letterSpacing: "0.03em" }}>
                                    {s.ticker}
                                </span>
                            </div>
                            {s.current_price != null && (
                                <span style={{ fontSize: 11, color: chromeMode ? "rgba(255,255,255,0.42)" : T.subtext, fontFamily: FM, flexShrink: 0 }}>
                                    ₹{(+s.current_price).toLocaleString("en-IN", { maximumFractionDigits: 0 })}
                                </span>
                            )}
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}

// ─── Small shared cells ───────────────────────────────────────
const STAGE_META = {
    stage1: { label: "Stage 1", tone: T => T.subtext },
    stage2: { label: "Stage 2", tone: T => T.greenText ?? T.green },
    stage3: { label: "Stage 3", tone: T => T.gold ?? T.amber ?? "#d97706" },
    stage4: { label: "Stage 4", tone: T => T.redText ?? T.neg },
};
function StageTag({ trend, T, compact }) {
    const m = STAGE_META[trend];
    if (!m) return <span style={{ color: T.muted ?? T.subtext, fontSize: 12.5 }}>—</span>;
    const tone = m.tone(T);
    return (
        <span title={m.label} style={{
            display: "inline-flex", alignItems: "center", gap: 6, fontSize: compact ? 11.5 : 12.5, fontWeight: 500,
            color: tone, whiteSpace: "nowrap", fontFamily: FS,
        }}>
            <span style={{ width: 6, height: 6, borderRadius: "50%", background: tone, flexShrink: 0 }} />
            {m.label}
        </span>
    );
}

const rsToneOf = (v, T) => v >= 90 ? T.green : v >= 70 ? T.accent : v >= 50 ? (T.gold ?? T.amber ?? "#d97706") : (T.neg ?? "#e11d48");

// RS value with a hairline 0–99 meter underneath.
function RsCell({ v, T }) {
    if (v == null) return <span style={{ color: T.muted ?? T.subtext, fontSize: 13 }}>—</span>;
    return (
        <div title={`RS Rating ${v}`} style={{ display: "inline-flex", flexDirection: "column", gap: 5, width: 36 }}>
            <span style={{ fontFamily: FM, fontSize: 13.5, fontWeight: 600, lineHeight: 1, color: v >= 90 ? (T.greenText ?? T.green) : v >= 50 ? T.text : T.subtext, ...NUM }}>{v}</span>
            <span style={{ height: 2, borderRadius: 2, background: T.mutedFill ?? T.border, overflow: "hidden", display: "block" }}>
                <span style={{ display: "block", height: "100%", width: `${Math.max(4, Math.min(100, v))}%`, background: rsToneOf(v, T), borderRadius: 2 }} />
            </span>
        </div>
    );
}

function RsPill({ v, T }) {
    if (v == null) return null;
    const tone = rsToneOf(v, T);
    return (
        <span style={{
            display: "inline-flex", alignItems: "center", height: 20, padding: "0 7px", borderRadius: 6,
            fontFamily: FM, fontSize: 11, fontWeight: 600, letterSpacing: "0.02em", whiteSpace: "nowrap",
            color: v >= 90 ? (T.greenText ?? T.green) : T.text, background: `color-mix(in srgb, ${tone} 13%, transparent)`, ...NUM,
        }}>RS {v}</span>
    );
}

// 52-week range: position of the close between the low and high, plus distance from the high.
function RangeMini({ low, high, close, pctFromHigh, T, width = 52 }) {
    const ok = low != null && high != null && close != null && +high > +low;
    const pct = ok ? Math.max(0, Math.min(1, (+close - +low) / (+high - +low))) : null;
    const tone = pct == null ? T.subtext : pct >= 0.85 ? T.pos : pct <= 0.25 ? T.neg : (T.gold ?? T.amber ?? "#d97706");
    const fh = pctFromHigh != null ? Math.round(+pctFromHigh) : null;
    return (
        <div title={ok ? `52W range ${fmt.priceFull(low)} – ${fmt.priceFull(high)}` : undefined}
            style={{ display: "flex", alignItems: "center", gap: 9, minWidth: 0 }}>
            <div style={{ position: "relative", width, height: 4, borderRadius: 99, background: T.mutedFill ?? T.border, flexShrink: 0 }}>
                {pct != null && (
                    <span style={{
                        position: "absolute", left: `calc(${pct * 100}% - 4px)`, top: -2, width: 8, height: 8, borderRadius: "50%",
                        background: tone, boxShadow: `0 0 0 2px ${T.card}`,
                    }} />
                )}
            </div>
            <span style={{ fontFamily: FM, fontSize: 12, color: fh != null && fh >= -3 ? T.pos : T.subtext, whiteSpace: "nowrap", ...NUM }}>
                {fh == null ? "—" : fh >= 0 ? "High" : `${MINUS_SIGN}${Math.abs(fh)}%`}
            </span>
        </div>
    );
}
const MINUS_SIGN = "\u2212";

// Results-date chip, shown only for results due in the next 14 days.
function ResultsChip({ date, T, long }) {
    const eb = earningsBadgeInfo(date);
    if (!eb || eb.daysLeft < 0 || eb.daysLeft > 14 || !eb.color) return null;
    const c = eb.color;
    const when = eb.daysLeft === 0 ? "Today" : eb.daysLeft === 1 ? "Tomorrow" : long ? `${eb.shortLabel} · ${eb.daysLeft}d` : `${eb.daysLeft}d`;
    return (
        <span title={`Results ${eb.fullLabel}`} style={{
            display: "inline-flex", alignItems: "center", gap: 4, height: 18, padding: "0 6px", borderRadius: 5,
            fontSize: 10.5, fontWeight: 600, color: c, background: `${c}16`, fontFamily: FS, whiteSpace: "nowrap", flexShrink: 0,
        }}>
            <WlSvg size={10} sw={2.2}>{WL_ICON.calendar}</WlSvg>{long ? `Results ${when}` : when}
        </span>
    );
}

// ═══════════════════════════════════════════════════════════════
//  STOCK CARD — phones (the table is used from 768px up)
//    [★] TICKER  RS 92                     ₹1,234.50
//        Company name                      ╱╲╱ 3M
//        3M +12%  6M +24%  12M +48%  ● Stage 2   [Results 3d]  ✕
// ═══════════════════════════════════════════════════════════════
const StockRow = memo(({ row, price, sparkData, companyName, onRemove, onToggleStar, onExpand, isExpanded, isKeySelected, T, bestPriceFn, isPricePendingFn, isMarketLiveFn, livePx, livePending, rowIndex, earningsDate }) => {
    const _bp = bestPriceFn ? bestPriceFn(row.ticker, price?.price ?? row.close) : null;
    const p = livePx ?? _bp?.price ?? price?.price ?? row.close;
    const isPending = livePending ?? (isMarketLiveFn?.() && isPricePendingFn?.(row.ticker) && (price?.price ?? row.close) != null);
    const rsVal = row.rs_rating != null ? Math.round(+row.rs_rating) : null;
    const isStarred = !!row.is_starred;
    const starTone = T.gold ?? "#f59e0b";

    return (
        <div
            className={`wl-card${isExpanded ? " is-open" : ""}`}
            onClick={() => onExpand(row.ticker, rowIndex)}
            style={{
                display: "flex", gap: 10, alignItems: "flex-start",
                background: isExpanded ? `color-mix(in srgb, ${T.accent} 7%, ${T.card})` : T.card,
                border: `1px solid ${isExpanded ? `${T.accent}66` : isKeySelected ? T.subtext : T.border}`,
                borderRadius: 12, padding: "12px 12px 11px 10px", marginBottom: 8, cursor: "pointer",
                boxShadow: isStarred ? `inset 3px 0 0 ${starTone}` : "none",
                maxWidth: 900, marginLeft: "auto", marginRight: "auto",
                contentVisibility: "auto", containIntrinsicSize: "auto 96px",
            }}
        >
            <button
                onClick={e => { e.stopPropagation(); onToggleStar?.(row.ticker, !isStarred); }}
                title={isStarred ? "Unstar this stock" : "Star this stock"}
                aria-label={isStarred ? `Unstar ${row.ticker}` : `Star ${row.ticker}`}
                aria-pressed={isStarred}
                style={{
                    width: 28, height: 28, marginTop: -3, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center",
                    borderRadius: 8, border: "none", background: "transparent", padding: 0,
                    color: isStarred ? starTone : (T.muted ?? T.subtext), cursor: "pointer",
                }}
            >
                <WlSvg size={15} sw={1.7} fill={isStarred ? "currentColor" : "none"}>{WL_ICON.star}</WlSvg>
            </button>

            <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                    <span style={{ fontSize: 14, fontWeight: 600, color: T.text, fontFamily: FM, letterSpacing: "0.01em", whiteSpace: "nowrap" }}>{row.ticker}</span>
                    <RsPill v={rsVal} T={T} />
                    <div style={{ flex: 1 }} />
                    <span style={{ fontSize: 14.5, fontWeight: 600, color: T.text, fontFamily: FM, whiteSpace: "nowrap", ...NUM }}>
                        {p != null ? fmt.priceFull(p) : "—"}
                        {isPending && <span title="Fetching live price…" className="wl-live-dot" style={{ background: T.green }} />}
                    </span>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 3, minWidth: 0 }}>
                    <span style={{ flex: 1, minWidth: 0, fontSize: 12, color: T.subtext, fontFamily: FS, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                        {companyName || row.name || " "}
                    </span>
                    <ResultsChip date={earningsDate} T={T} />
                    <Sparkline data={sparkData} width={60} height={18} pos={T.pos} neg={T.neg} strokeWidth={1.3} />
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 9, minWidth: 0 }}>
                    {[["3M", row.ret_3m], ["6M", row.ret_6m], ["12M", row.ret_12m]].map(([l, v]) => {
                        const c = wlRetCell(v, T);
                        return (
                            <span key={l} style={{ display: "inline-flex", alignItems: "baseline", gap: 4, whiteSpace: "nowrap" }}>
                                <span style={{ fontSize: 10.5, fontWeight: 600, color: T.muted ?? T.subtext, fontFamily: FS, letterSpacing: "0.04em" }}>{l}</span>
                                <span style={{ fontSize: 12.5, fontWeight: 600, color: c.color, fontFamily: FM, ...NUM }}>{c.text}</span>
                            </span>
                        );
                    })}
                    {row.trend && STAGE_META[row.trend] && <StageTag trend={row.trend} T={T} compact />}
                    <div style={{ flex: 1 }} />
                    <button
                        className="wl-remove-btn"
                        onClick={e => { e.stopPropagation(); onRemove(row.ticker); }}
                        title="Remove from watchlist" aria-label={`Remove ${row.ticker} from watchlist`}
                        style={{
                            width: 26, height: 26, margin: "-6px -4px -6px 0", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center",
                            background: "none", border: "none", borderRadius: 6, cursor: "pointer", color: T.muted ?? T.subtext, padding: 0,
                        }}
                    ><WlSvg size={12} sw={2.2}>{WL_ICON.close}</WlSvg></button>
                </div>
            </div>
        </div>
    );
});

// ─── Inline icons — one consistent stroke set (replaces ad-hoc ★ ☆ ↺ ↓ ✕ ✎ glyphs) ───
const WlSvg = ({ size = 14, sw = 1.8, fill = "none", children, style, className }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={fill} stroke="currentColor" strokeWidth={sw}
        strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" className={className}
        style={{ flexShrink: 0, display: "block", ...style }}>{children}</svg>
);
const WL_ICON = {
    panelLeft: <><rect x="3" y="4" width="18" height="16" rx="3.5" /><line x1="9" y1="4" x2="9" y2="20" /></>,
    filter: <path d="M3.5 5h17l-6.6 7.8V19l-3.8 1.8v-8L3.5 5z" />,
    star: <polygon points="12 2.8 14.9 8.9 21.6 9.7 16.7 14.3 18 21 12 17.7 6 21 7.3 14.3 2.4 9.7 9.1 8.9" />,
    refresh: <><path d="M20.5 12a8.5 8.5 0 1 1-2.5-6" /><polyline points="20.5 3.5 20.5 8.5 15.5 8.5" /></>,
    download: <><path d="M12 3.5v11" /><polyline points="7.5 10.5 12 15 16.5 10.5" /><path d="M4.5 19.5h15" /></>,
    bell: <><path d="M6 9a6 6 0 0 1 12 0c0 6.5 2.5 8 2.5 8h-17S6 15.5 6 9" /><path d="M10.2 20.5a2 2 0 0 0 3.6 0" /></>,
    calendar: <><rect x="3.5" y="4.5" width="17" height="16" rx="3" /><line x1="3.5" y1="9.5" x2="20.5" y2="9.5" /><line x1="8" y1="2.5" x2="8" y2="6.5" /><line x1="16" y1="2.5" x2="16" y2="6.5" /></>,
    plus: <><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></>,
    close: <><line x1="6" y1="6" x2="18" y2="18" /><line x1="18" y1="6" x2="6" y2="18" /></>,
    ext: <><path d="M7 17 17 7" /><polyline points="8.5 7 17 7 17 15.5" /></>,
    pencil: <><path d="M4 20h4L19.2 8.8a2.1 2.1 0 0 0-3-3L5 17v3z" /><path d="M14.5 7.5l3 3" /></>,
    gauge: <><path d="M4.5 16.5a8 8 0 1 1 15 0" /><path d="M12 14.5l3.6-3.6" /><circle cx="12" cy="14.5" r="1.1" /></>,
    trophy: <><path d="M8 4h8v5a4 4 0 0 1-8 0V4z" /><path d="M8 6H5.5a1.5 1.5 0 0 0 0 4c.9 0 1.8-.3 2.5-.9" /><path d="M16 6h2.5a1.5 1.5 0 0 1 0 4c-.9 0-1.8-.3-2.5-.9" /><path d="M12 13v4" /><path d="M8.5 20h7" /></>,
    trend: <><polyline points="3 17 9 11 13 15 21 7" /><polyline points="15 7 21 7 21 13" /></>,
    bars: <><line x1="6" y1="20" x2="6" y2="11" /><line x1="12" y1="20" x2="12" y2="5" /><line x1="18" y1="20" x2="18" y2="14" /></>,
    search: <><circle cx="11" cy="11" r="6.5" /><line x1="16" y1="16" x2="20.5" y2="20.5" /></>,
    chevLeft: <polyline points="15 5 8 12 15 19" />,
    chevRight: <polyline points="9 5 16 12 9 19" />,
    chevUp: <polyline points="6 15 12 9 18 15" />,
    chevDown: <polyline points="6 9 12 15 18 9" />,
    grip: <><circle cx="9" cy="6" r="1.2" /><circle cx="15" cy="6" r="1.2" /><circle cx="9" cy="12" r="1.2" /><circle cx="15" cy="12" r="1.2" /><circle cx="9" cy="18" r="1.2" /><circle cx="15" cy="18" r="1.2" /></>,
    list: <><line x1="8" y1="6" x2="20" y2="6" /><line x1="8" y1="12" x2="20" y2="12" /><line x1="8" y1="18" x2="20" y2="18" /><circle cx="4" cy="6" r="0.6" /><circle cx="4" cy="12" r="0.6" /><circle cx="4" cy="18" r="0.6" /></>,
    check: <polyline points="5 12.5 10 17 19 7.5" />,
};

// Return-% cell. Colour follows the *displayed* (rounded) value, so a -0.3% move that
// renders as "0%" is neutral grey instead of a misleading red.
const wlRetCell = (v, T) => {
    if (v == null || isNaN(+v)) return { text: "—", color: T.muted };
    const r = Math.round(+v);
    if (r === 0) return { text: "0%", color: T.subtext };
    return { text: `${r > 0 ? "+" : "−"}${Math.abs(r)}%`, color: r > 0 ? T.pos : T.neg };
};

// Announcement category filters (shared by the feed's list + its per-filter counts)
const wlAnnMatches = (a, key) => {
    const cat = (a.category || "").toLowerCase();
    if (key === "results") return cat.includes("result") || cat.includes("earning") || cat.includes("financial");
    if (key === "orders") return cat.includes("order") || cat.includes("contract") || cat.includes("bagging");
    if (key === "investor") return cat.includes("investor") || cat.includes("analyst") || cat.includes("meet");
    return true;
};

// ─── Desktop / tablet table — responsive column set ───────────
// Columns are chosen from the width the table actually has (sidebar and side panels
// open or closed), so it never squeezes: lower-priority columns drop out first.
const WL_COLS = {
    rank:  { w: "28px", label: "#" },
    star:  { w: "28px", label: "", align: "center" },
    stock: { w: "minmax(168px,1.8fr)", label: "Stock" },
    rs:    { w: "52px", label: "RS", sort: "rs_rating" },
    stage: { w: "82px", label: "Stage" },
    price: { w: "minmax(92px,0.9fr)", label: "Price", sort: "close", align: "right" },
    spark: { w: "80px", label: "3M Trend", align: "center" },
    r3:    { w: "60px", label: "3M", sort: "ret_3m", align: "right" },
    r6:    { w: "60px", label: "6M", sort: "ret_6m", align: "right" },
    r12:   { w: "64px", label: "12M", sort: "ret_12m", align: "right" },
    range: { w: "106px", label: "52W Range", sort: "pct_from_high" },
    mcap:  { w: "minmax(90px,0.8fr)", label: "Mkt Cap", sort: "market_cap_cr", align: "right" },
    act:   { w: "24px", label: "" },
};
function wlColsFor(width) {
    // Thresholds = sum of each set's minimum column widths + gaps + a little air.
    if (width >= 1064) return ["rank", "star", "stock", "rs", "stage", "price", "spark", "r3", "r6", "r12", "range", "mcap", "act"];
    if (width >= 924) return ["star", "stock", "rs", "stage", "price", "spark", "r3", "r6", "r12", "range", "act"];
    if (width >= 834) return ["star", "stock", "rs", "stage", "price", "r3", "r6", "r12", "range", "act"];
    if (width >= 716) return ["star", "stock", "rs", "stage", "price", "r3", "r6", "r12", "act"];
    return ["star", "stock", "rs", "price", "r3", "r12", "act"];
}
const WL_COL_GAP = 10;

const SortArrow = ({ asc, T }) => (
    <span style={{ display: "inline-flex", color: T.accent }}>
        <WlSvg size={11} sw={2.4}>{asc ? WL_ICON.chevUp : WL_ICON.chevDown}</WlSvg>
    </span>
);

const WlTableHeader = memo(({ T, sortCol, sortAsc, onSort, cols, grid }) => (
    <div role="row" style={{
        display: "grid", gridTemplateColumns: grid, columnGap: WL_COL_GAP, alignItems: "center",
        // 17px = row padding (16) + the row's 1px border, so headings sit exactly over the cells
        padding: "0 17px 9px", borderBottom: `1px solid ${T.border}`,
    }}>
        {cols.map(k => {
            const c = WL_COLS[k];
            const active = !!c.sort && sortCol === c.sort;
            const right = c.align === "right";
            return (
                <div key={k} role="columnheader"
                    className={c.sort ? "wl-th" : undefined}
                    onClick={c.sort ? () => onSort(c.sort) : undefined}
                    aria-sort={active ? (sortAsc ? "ascending" : "descending") : undefined}
                    style={{
                        display: "flex", alignItems: "center", gap: 3, minWidth: 0,
                        justifyContent: right ? "flex-end" : c.align === "center" ? "center" : "flex-start",
                        cursor: c.sort ? "pointer" : "default", userSelect: "none", whiteSpace: "nowrap",
                        fontSize: 11, fontWeight: 600, letterSpacing: "0.06em", textTransform: "uppercase",
                        color: active ? T.text : (T.muted ?? T.subtext), fontFamily: FS, transition: "color 0.12s ease",
                    }}>
                    {right && active && <SortArrow asc={sortAsc} T={T} />}
                    {c.label}
                    {!right && active && <SortArrow asc={sortAsc} T={T} />}
                </div>
            );
        })}
    </div>
));

const WlTableRow = memo(({ row, rank, price, marketCap, companyName, sparkData, earningsDate, onRemove, onToggleStar, onExpand, isExpanded, isKeySelected, T, bestPriceFn, isPricePendingFn, isMarketLiveFn, cols, grid }) => {
    const _bp = bestPriceFn ? bestPriceFn(row.ticker, price?.price ?? row.close) : null;
    const p = _bp?.price ?? price?.price ?? row.close;
    const isPending = isMarketLiveFn?.() && isPricePendingFn?.(row.ticker) && (price?.price ?? row.close) != null;
    const rsVal = row.rs_rating != null ? Math.round(+row.rs_rating) : null;
    const isStarred = !!row.is_starred;
    const starTone = T.gold ?? "#f59e0b";
    const numCell = { textAlign: "right", fontFamily: FM, ...NUM, whiteSpace: "nowrap" };

    const cell = k => {
        switch (k) {
            case "rank":
                return <div key={k} style={{ fontSize: 12, color: T.muted ?? T.subtext, fontFamily: FM, ...NUM }}>{rank}</div>;
            case "star":
                return (
                    <div key={k} style={{ display: "flex", justifyContent: "center" }}>
                        <button
                            className={`wl-star${isStarred ? " on" : ""}`}
                            onClick={e => { e.stopPropagation(); onToggleStar?.(row.ticker, !isStarred); }}
                            title={isStarred ? "Unstar this stock" : "Star this stock"}
                            aria-label={isStarred ? `Unstar ${row.ticker}` : `Star ${row.ticker}`}
                            aria-pressed={isStarred}
                            style={{
                                width: 26, height: 26, display: "flex", alignItems: "center", justifyContent: "center",
                                borderRadius: 7, border: "none", background: "transparent", padding: 0, cursor: "pointer",
                                color: isStarred ? starTone : (T.muted ?? T.subtext),
                            }}
                        ><WlSvg size={14} sw={1.7} fill={isStarred ? "currentColor" : "none"}>{WL_ICON.star}</WlSvg></button>
                    </div>
                );
            case "stock":
                return (
                    <div key={k} style={{ minWidth: 0 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 7, minWidth: 0 }}>
                            <span style={{ fontSize: 13.5, fontWeight: 600, color: T.text, fontFamily: FM, letterSpacing: "0.01em", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                                {row.ticker}
                            </span>
                            <ResultsChip date={earningsDate} T={T} />
                        </div>
                        <div style={{ fontSize: 12, color: T.subtext, fontFamily: FS, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", marginTop: 2 }}>
                            {companyName || row.name || " "}
                        </div>
                    </div>
                );
            case "rs":
                return <div key={k}><RsCell v={rsVal} T={T} /></div>;
            case "stage":
                return <div key={k}><StageTag trend={row.trend} T={T} /></div>;
            case "price":
                return (
                    <div key={k} style={{ ...numCell, fontSize: 13.5, fontWeight: 500, color: T.text }}>
                        {fmt.priceFull(p)}
                        {isPending && <span title="Fetching live price…" className="wl-live-dot" style={{ background: T.green }} />}
                    </div>
                );
            case "spark":
                return (
                    <div key={k} style={{ display: "flex", justifyContent: "center" }}>
                        <Sparkline data={sparkData} width={64} height={22} pos={T.pos} neg={T.neg} fill strokeWidth={1.3} />
                    </div>
                );
            case "r3": case "r6": case "r12": {
                const c = wlRetCell(row[k === "r3" ? "ret_3m" : k === "r6" ? "ret_6m" : "ret_12m"], T);
                return <div key={k} style={{ ...numCell, fontSize: 13, fontWeight: 500, color: c.color }}>{c.text}</div>;
            }
            case "range":
                return <div key={k}><RangeMini low={row.low_52w} high={row.high_52w} close={p ?? row.close} pctFromHigh={row.pct_from_high} T={T} /></div>;
            case "mcap":
                return <div key={k} style={{ ...numCell, fontSize: 12.5, color: T.subtext }}>{marketCap != null ? fmt.marketCap(marketCap) : "—"}</div>;
            case "act":
                return (
                    <button key={k}
                        className="wl-remove-btn"
                        onClick={e => { e.stopPropagation(); onRemove(row.ticker); }}
                        title="Remove from watchlist" aria-label={`Remove ${row.ticker} from watchlist`}
                        style={{
                            opacity: 0, transition: "opacity 0.15s, color 0.15s, background 0.15s",
                            background: "none", border: "none", cursor: "pointer", color: T.subtext, padding: 0,
                            width: 24, height: 24, borderRadius: 6, display: "flex", alignItems: "center", justifyContent: "center",
                        }}
                    ><WlSvg size={12} sw={2.2}>{WL_ICON.close}</WlSvg></button>
                );
            default:
                return <div key={k} />;
        }
    };

    return (
        <div
            role="row"
            className={`wl-trow${isExpanded ? " is-open" : ""}${isKeySelected ? " is-key" : ""}`}
            onClick={() => onExpand(row.ticker)}
            style={{
                display: "grid", gridTemplateColumns: grid, columnGap: WL_COL_GAP, alignItems: "center",
                minHeight: 52, padding: "7px 16px", borderRadius: 9, cursor: "pointer",
                border: `1px solid ${isExpanded ? `${T.accent}45` : "transparent"}`,
                ...(isExpanded ? { backgroundColor: `color-mix(in srgb, ${T.accent} 8%, transparent)` } : null),
                // Inset bars (not borderLeft) so the row width never changes and columns stay aligned with the header
                boxShadow: isExpanded ? `inset 3px 0 0 ${T.accent}` : isStarred ? `inset 2px 0 0 ${starTone}` : "none",
            }}
        >
            {cols.map(cell)}
        </div>
    );
});

// ─── Compare Panel ────────────────────────────────────────────
function ComparePanel({ watchlists, token, onClose, T }) {
    const [sel, setSel] = useState([]);
    const [data, setData] = useState([]);
    const [busy, setBusy] = useState(false);
    const toggle = id => setSel(s => s.includes(id) ? s.filter(x => x !== id) : [...s, id]);
    const run = useCallback(async () => {
        if (sel.length < 2) return;
        setBusy(true);
        try { setData(await RPC("compare_watchlists", { p_watchlist_ids: sel }, token) || []); }
        catch { setData([]); }
        setBusy(false);
    }, [sel, token]);
    const wlMap = useMemo(() => { const m = {}; watchlists.forEach(w => { m[w.id] = w.name; }); return m; }, [watchlists]);
    return (
        <div style={{ position: "fixed", inset: 0, zIndex: 500, background: "rgba(0,0,0,0.5)", display: "flex", alignItems: "center", justifyContent: "center" }}
            onClick={e => e.target === e.currentTarget && onClose()}>
            <div style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: 10, padding: 22, width: 580, maxHeight: "80vh", overflow: "auto" }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 16 }}>
                    <h3 style={{ fontSize: 13, fontWeight: 500, color: T.text, margin: 0 }}>Compare Watchlists</h3>
                    <button onClick={onClose} style={{ background: T.card, border: `1px solid ${T.border}`, borderRadius: 6, color: T.subtext, cursor: "pointer", fontSize: 12, padding: "4px 8px" }}>✕</button>
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 5, marginBottom: 12 }}>
                    {watchlists.map(w => (
                        <button key={w.id} onClick={() => toggle(w.id)}
                            style={{
                                padding: "3px 11px", borderRadius: 10, fontSize: 11, cursor: "pointer",
                                background: sel.includes(w.id) ? `${T.accent}18` : "transparent",
                                color: sel.includes(w.id) ? T.accent : T.subtext,
                                border: `1px solid ${sel.includes(w.id) ? T.accent : T.border}`
                            }}>{w.name}</button>
                    ))}
                </div>
                <button onClick={run} disabled={sel.length < 2 || busy}
                    style={{ padding: "5px 16px", background: T.accent, color: T.surface, border: "none", borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: sel.length < 2 ? "not-allowed" : "pointer", opacity: sel.length < 2 ? 0.5 : 1, marginBottom: 16 }}>
                    {busy ? "Comparing…" : "Compare"}</button>
                {data.length > 0 && (
                    <div style={{ display: "grid", gridTemplateColumns: `repeat(${Math.min(data.length, 3)},1fr)`, gap: 8 }}>
                        {data.map(d => (
                            <div key={d.watchlist_id} style={{ background: T.card, border: `1px solid ${T.border}`, borderRadius: 6, padding: 10 }}>
                                <div style={{ fontSize: 11, fontWeight: 600, color: T.text, marginBottom: 8, borderBottom: `1px solid ${T.border}`, paddingBottom: 6 }}>{wlMap[d.watchlist_id] || "—"}</div>
                                {[["Stocks", d.stock_count, T.text], ["Avg RS", d.avg_rs, T.green], ["Avg 3M", fmt.pct(d.avg_ret_3m), retColor(d.avg_ret_3m, T)], ["Avg 6M", fmt.pct(d.avg_ret_6m), retColor(d.avg_ret_6m, T)], ["Avg 12M", fmt.pct(d.avg_ret_12m), retColor(d.avg_ret_12m, T)]].map(([l, v, c]) => (
                                    <div key={l} style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                                        <span style={{ fontSize: 11, color: T.subtext }}>{l}</span>
                                        <span style={{ fontSize: 11, fontWeight: 600, color: c, fontFamily: FM }}>{v}</span>
                                    </div>
                                ))}
                            </div>
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
}

// ═══════════════════════════════════════════════════════════════
//  DETAIL PANEL — Right panel (320px)
//  Structure: Header · Chart · Performance · Levels
// ═══════════════════════════════════════════════════════════════
function DetailPanel({ row, sparkData, onClose, T }) {
    if (!row) return null;
    const rc = v => retColor(v, T);
    const isUp = (row.ret_3m ?? 0) >= 0;
    const SparkChart = () => {
        if (!sparkData || sparkData.length < 2)
            return <div style={{ height: 120, display: "flex", alignItems: "center", justifyContent: "center", color: T.subtext, fontSize: 11 }}>No chart data</div>;
        const vals = sparkData.map(d => +d.close);
        const mn = Math.min(...vals), mx = Math.max(...vals), rng = mx - mn || 1;
        const W = 290, H = 120;
        const pts = vals.map((v, i) => `${(i / (vals.length - 1)) * W},${H - ((v - mn) / rng) * (H - 6) - 3}`).join(" ");
        const color = isUp ? T.pos : T.neg;
        return (
            <svg width="100%" viewBox={`0 0 ${W} ${H + 6}`} preserveAspectRatio="none">
                <defs><linearGradient id="dp-grad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={color} stopOpacity="0.15" />
                    <stop offset="100%" stopColor={color} stopOpacity="0" />
                </linearGradient></defs>
                <polygon points={`0,${H + 6} ${pts} ${W},${H + 6}`} fill="url(#dp-grad)" />
                <polyline points={pts} fill="none" stroke={color} strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
            </svg>
        );
    };
    const MetricRow = ({ label, value, color }) => (
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "7px 0", borderBottom: `1px solid ${T.border}` }}>
            <span style={{ fontSize: 11, color: T.subtext }}>{label}</span>
            <span style={{ fontSize: 12, fontWeight: 600, color: color || T.text, fontFamily: FM }}>{value}</span>
        </div>
    );
    return (
        <div style={{ position: "fixed", inset: 0, zIndex: 500, display: "flex", justifyContent: "flex-end" }}
            onClick={e => e.target === e.currentTarget && onClose()}>
            <div style={{
                background: T.surface,
                borderLeft: `1px solid ${T.border}`,
                width: 320, height: "100%", overflow: "auto",
                padding: "18px 16px", display: "flex", flexDirection: "column", gap: 16,
                animation: "slideInRight 0.18s ease",
            }}>
                {/* Header */}
                <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between" }}>
                    <div>
                        <div style={{ fontSize: 20, fontWeight: 600, color: T.text, fontFamily: FM, letterSpacing: "0.01em" }}>{row.ticker}</div>
                        <div style={{ fontSize: 20, fontWeight: 600, color: T.text, fontFamily: FM, marginTop: 2 }}>{fmt.priceFull(row.close)}</div>
                        <div style={{ display: "flex", gap: 8, marginTop: 5, alignItems: "center" }}>
                            {row.rs_rating != null && (
                                <span style={{ fontSize: 11, fontWeight: 600, color: T.green, fontFamily: FM }}>RS {Math.round(row.rs_rating)}</span>
                            )}
                            {row.trend && (
                                <span style={{
                                    fontSize: 11, padding: "2px 6px", borderRadius: 6,
                                    border: `1px solid ${T.border}`, color: T.subtext,
                                }}>
                                    {row.trend === "stage2" ? "Stage 2 ↑" : row.trend === "stage1" ? "Stage 1 →" : "Stage 4 ↓"}
                                </span>
                            )}
                        </div>
                    </div>
                    <button onClick={onClose} style={{ background: "transparent", border: `1px solid ${T.border}`, borderRadius: 6, padding: "4px 8px", cursor: "pointer", color: T.subtext, fontSize: 12 }}>✕</button>
                </div>

                {/* Chart */}
                <div style={{ background: T.card, borderRadius: 6, padding: "10px 10px 6px", overflow: "hidden" }}>
                    <div style={{ fontSize: 11, color: T.subtext, fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 8 }}>90-Day Chart</div>
                    <SparkChart />
                </div>

                {/* Performance */}
                <div>
                    <div style={{ fontSize: 11, color: T.subtext, fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.1em", marginBottom: 4 }}>Performance</div>
                    <MetricRow label="3 Month" value={fmt.pct(row.ret_3m)} color={rc(row.ret_3m)} />
                    <MetricRow label="6 Month" value={fmt.pct(row.ret_6m)} color={rc(row.ret_6m)} />
                    <MetricRow label="12 Month" value={fmt.pct(row.ret_12m)} color={rc(row.ret_12m)} />
                </div>

                {/* Levels */}
                <div>
                    <div style={{ fontSize: 11, color: T.subtext, fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.1em", marginBottom: 4 }}>Levels</div>
                    <MetricRow label="52W High" value={fmt.priceFull(row.high_52w)} />
                    <MetricRow label="52W Low" value={fmt.priceFull(row.low_52w)} />
                    <MetricRow label="50 DMA" value={fmt.priceFull(row.sma50)} />
                    <MetricRow label="200 DMA" value={fmt.priceFull(row.sma200)} />
                    {row.pivot_20w != null && <MetricRow label="20W Pivot" value={fmt.priceFull(row.pivot_20w)} />}
                </div>

                {/* Quality */}
                <div>
                    <div style={{ fontSize: 11, color: T.subtext, fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.1em", marginBottom: 4 }}>Quality</div>
                    <MetricRow label="RS Rating" value={row.rs_rating != null ? Math.round(row.rs_rating) : "—"} color={T.green} />
                    <MetricRow label="Rel Volume" value={row.rel_vol != null ? `${row.rel_vol.toFixed(1)}×` : "—"} color={row.rel_vol >= 2 ? T.pos : undefined} />
                    {row.pct_from_high != null && <MetricRow label="From 52W High" value={fmt.pct(row.pct_from_high)} color={rc(row.pct_from_high)} />}
                    {row.pct_from_low != null && <MetricRow label="From 52W Low" value={`+${Math.round(row.pct_from_low)}%`} color={T.pos} />}
                </div>
            </div>
        </div>
    );
}

// ═══════════════════════════════════════════════════════════════
//  KPI STRIP — one card, six figures for the list on screen
// ═══════════════════════════════════════════════════════════════
function KpiStrip({ rows, marketCaps, T, perRow }) {
    const s = useMemo(() => {
        const n = rows.length;
        const med = arr => {
            if (!arr.length) return null;
            const v = [...arr].sort((a, b) => a - b), m = Math.floor(v.length / 2);
            return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
        };
        const rsVals = rows.map(r => r.rs_rating).filter(v => v != null);
        const r3 = rows.map(r => r.ret_3m).filter(v => v != null && isFinite(+v)).map(Number);
        const with50 = rows.filter(r => r.close != null && r.sma50 != null);
        const caps = rows.map(r => marketCaps[r.ticker]).filter(v => v != null && isFinite(+v)).map(Number);
        return {
            n,
            avgRS: rsVals.length ? Math.round(rsVals.reduce((a, v) => a + v, 0) / rsVals.length) : null,
            leaders: rows.filter(r => (r.rs_rating ?? 0) >= 90).length,
            stage2: rows.filter(r => r.trend === "stage2").length,
            above50: with50.filter(r => r.close > r.sma50).length, den50: with50.length,
            med3m: med(r3), pos3m: r3.filter(v => v > 0).length, n3: r3.length,
            medCap: med(caps), avgCap: caps.length ? caps.reduce((a, v) => a + v, 0) / caps.length : null,
        };
    }, [rows, marketCaps]);

    const gold = T.gold ?? T.amber ?? "#d97706";
    const pctOf = (v, d) => (d ? Math.round((v / d) * 100) : 0);
    const tier = s.avgRS == null ? null
        : s.avgRS >= 80 ? { label: "Very strong", tone: T.green }
            : s.avgRS >= 60 ? { label: "Strong", tone: T.green }
                : s.avgRS >= 40 ? { label: "Average", tone: gold }
                    : { label: "Weak", tone: T.neg };
    const b50 = s.den50 ? pctOf(s.above50, s.den50) : null;
    const m3 = s.med3m != null ? wlRetCell(s.med3m, T) : null;

    const cells = [
        { k: "rs", label: "Avg RS", value: s.avgRS ?? "—", tone: tier?.tone, chip: tier?.label, meter: s.avgRS != null ? s.avgRS / 100 : null, meterTone: tier?.tone, sub: "Rating out of 99" },
        { k: "ld", label: "RS Leaders", value: s.leaders, meter: s.n ? s.leaders / s.n : 0, meterTone: gold, sub: `RS ≥ 90 · ${pctOf(s.leaders, s.n)}% of list` },
        { k: "s2", label: "Stage 2", value: s.stage2, tone: T.greenText ?? T.green, meter: s.n ? s.stage2 / s.n : 0, meterTone: T.green, sub: `${pctOf(s.stage2, s.n)}% in an uptrend` },
        { k: "b50", label: "Above 50 DMA", value: b50 != null ? `${b50}%` : "—", meter: b50 != null ? b50 / 100 : null,
          meterTone: b50 == null ? T.subtext : b50 >= 60 ? T.green : b50 >= 40 ? gold : T.neg, sub: `${s.above50} of ${s.den50} stocks` },
        { k: "r3", label: "Median 3M Return", value: m3 ? m3.text : "—", tone: m3?.color, sub: `${s.pos3m} of ${s.n3} positive` },
        { k: "mc", label: "Median Mkt Cap", value: fmt.marketCap(s.medCap), sub: s.avgCap != null ? `Average ${fmt.marketCap(s.avgCap)}` : null },
    ];

    return (
        <div role="list" aria-label="Watchlist summary" style={{
            display: "grid", gridTemplateColumns: `repeat(${perRow}, minmax(0, 1fr))`, gap: 1,
            background: T.border, border: `1px solid ${T.border}`, borderRadius: 12, overflow: "hidden",
            boxShadow: T.shadow || "none",
        }}>
            {cells.map(c => (
                <div key={c.k} role="listitem" style={{ background: T.card, padding: "12px 16px 13px", minWidth: 0, display: "flex", flexDirection: "column" }}>
                    <div style={{ fontSize: 11, fontWeight: 600, color: T.muted ?? T.subtext, letterSpacing: "0.07em", textTransform: "uppercase", fontFamily: FS, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{c.label}</div>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 7, minWidth: 0 }}>
                        <span style={{ fontSize: 21, fontWeight: 600, lineHeight: 1.1, letterSpacing: "-0.02em", color: c.tone ?? T.text, fontFamily: FM, whiteSpace: "nowrap", ...NUM }}>{c.value}</span>
                        {c.chip && (
                            <span style={{ fontSize: 11, fontWeight: 600, color: c.tone, background: `color-mix(in srgb, ${c.tone} 12%, transparent)`, borderRadius: 6, padding: "2px 7px", fontFamily: FS, whiteSpace: "nowrap" }}>{c.chip}</span>
                        )}
                    </div>
                    <div style={{ marginTop: "auto", paddingTop: 9 }}>
                        {c.meter != null && (
                            <div style={{ height: 3, borderRadius: 3, background: T.mutedFill ?? T.border, overflow: "hidden", marginBottom: 7 }}>
                                <div className="wl-meter-fill" style={{ width: `${Math.max(2, Math.min(100, c.meter * 100))}%`, height: "100%", borderRadius: 3, background: c.meterTone }} />
                            </div>
                        )}
                        {c.sub && <div style={{ fontSize: 11.5, color: T.subtext, fontFamily: FS, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", ...NUM }}>{c.sub}</div>}
                    </div>
                </div>
            ))}
        </div>
    );
}

// ═══════════════════════════════════════════════════════════════
//  DETAIL HEADER — shared by the desktop panel and the mobile sheet
// ═══════════════════════════════════════════════════════════════
// "Full analysis" link → PremiumTickerDashboard. Uses App's OpenTickerContext (in-app
// navigation, same as the dashboard tables); Ctrl/Cmd/middle-click opens a new tab,
// and without the context it falls back to a real /ticker/<SYM> link.
function OpenTickerLink({ ticker, onOpenTicker, T, mobile }) {
    const ctxOpen = React.useContext(OpenTickerContext);
    const open = onOpenTicker || ctxOpen;
    const sym = String(ticker || "").trim().toUpperCase();
    const href = `/ticker/${encodeURIComponent(sym)}`;
    const onClick = e => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1 || !open) return; // browser handles it
        e.preventDefault();
        open(sym);
    };
    return (
        <a href={href} onClick={onClick} className="wl-open-ticker"
            aria-label={`Open full analysis for ${sym}`}
            style={{
                marginTop: 12, display: "flex", alignItems: "center", gap: 10, minHeight: mobile ? 44 : 38, padding: "0 12px",
                borderRadius: 10, textDecoration: "none", cursor: "pointer",
                background: T.accentSoft ?? `${T.accent}14`, border: `1px solid ${T.accent}33`, color: T.accent,
                fontFamily: FS, transition: "background .15s ease, border-color .15s ease",
            }}>
            <WlSvg size={14} sw={2}><path d="M3 3v18h18" /><path d="M7 15l4-4 3 3 5-6" /></WlSvg>
            <span style={{ flex: 1, minWidth: 0, display: "flex", alignItems: "baseline", gap: 8, overflow: "hidden" }}>
                <span style={{ fontSize: 13, fontWeight: 600, whiteSpace: "nowrap" }}>Full analysis</span>
                <span style={{ fontSize: 11.5, color: T.subtext, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>Fundamentals · technicals · peers</span>
            </span>
            <span className="wl-open-arrow" style={{ display: "inline-flex", transition: "transform .15s ease" }}>
                <WlSvg size={14} sw={2.2}><path d="M5 12h14" /><path d="M13 6l6 6-6 6" /></WlSvg>
            </span>
        </a>
    );
}

function DetailHeader({ row, name, price, earningsDate, onClose, T, mobile, onOpenTicker }) {
    const rs = row.rs_rating != null ? Math.round(+row.rs_rating) : null;
    const stats = [["3M", row.ret_3m], ["6M", row.ret_6m], ["12M", row.ret_12m], ["From High", row.pct_from_high]];
    return (
        <div style={{
            background: T.card, border: `1px solid ${T.border}`, borderRadius: 14,
            padding: mobile ? "16px 16px 14px" : "16px 16px 14px", boxShadow: T.shadow || "none", flexShrink: 0,
        }}>
            <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
                <div style={{ minWidth: 0 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                        <span style={{ fontSize: 18, fontWeight: 600, color: T.text, fontFamily: FM, letterSpacing: "0.01em" }}>{row.ticker}</span>
                        {STAGE_META[row.trend] && <StageTag trend={row.trend} T={T} compact />}
                    </div>
                    {name && (
                        <div style={{ fontSize: 12.5, color: T.subtext, fontFamily: FS, marginTop: 3, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{name}</div>
                    )}
                </div>
                <button onClick={onClose} aria-label="Close details" title="Close" className="wl-ctl"
                    style={{
                        width: mobile ? 34 : 30, height: mobile ? 34 : 30, flexShrink: 0, borderRadius: 8, padding: 0,
                        display: "flex", alignItems: "center", justifyContent: "center",
                        background: "transparent", border: `1px solid ${T.border}`, color: T.subtext, cursor: "pointer",
                    }}><WlSvg size={13} sw={2.2}>{WL_ICON.close}</WlSvg></button>
            </div>

            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, marginTop: 12, flexWrap: "wrap" }}>
                <span style={{ fontSize: 26, fontWeight: 600, color: T.text, fontFamily: FM, letterSpacing: "-0.02em", lineHeight: 1.1, ...NUM }}>{fmt.priceFull(price)}</span>
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                    <RsPill v={rs} T={T} />
                    <ResultsChip date={earningsDate} T={T} long />
                </div>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0,1fr))", marginTop: 14, paddingTop: 12, borderTop: `1px solid ${T.border}` }}>
                {stats.map(([l, v], i) => {
                    const isHigh = l === "From High";
                    const c = isHigh ? { text: v == null ? "—" : fmt.pct(v).replace("-", MINUS_SIGN), color: T.text } : wlRetCell(v, T);
                    return (
                        <div key={l} style={{ paddingLeft: i ? 12 : 0, borderLeft: i ? `1px solid ${T.border}` : "none", minWidth: 0 }}>
                            <div style={{ fontSize: 10.5, fontWeight: 600, color: T.muted ?? T.subtext, letterSpacing: "0.07em", textTransform: "uppercase", fontFamily: FS, whiteSpace: "nowrap" }}>{l}</div>
                            <div style={{ fontSize: 14, fontWeight: 600, color: c.color, fontFamily: FM, marginTop: 4, ...NUM }}>{c.text}</div>
                        </div>
                    );
                })}
            </div>

            <OpenTickerLink ticker={row.ticker} onOpenTicker={onOpenTicker} T={T} mobile={mobile} />
        </div>
    );
}

// ═══════════════════════════════════════════════════════════════
//  MAIN COMPONENT
// ═══════════════════════════════════════════════════════════════
export default function WatchlistDashboard({ T, session, getToken, darkMode: darkModeProp, onToggleDark, onNavigateToScreen, onTechnoFunda, onOpenTicker,
    fetchAndCachePrice, bestPrice, isPricePending, isMarketLive }) {
    // ── Fallback stubs so the component works standalone (e.g. storybook / tests) ──
    const _isMarketLive = isMarketLive ?? _DEF_MARKET_LIVE;
    const _bestPrice = bestPrice ?? _DEF_BEST_PRICE;
    const _isPricePending = isPricePending ?? _DEF_PRICE_PENDING;
    const _fetchAndCache = fetchAndCachePrice ?? _DEF_FETCH_CACHE;
    const token = session?.access_token || null;
    const userId = session?.user?.id || null;

    // ── Mobile detection ─────────────────────────────────────────
    const [isMobile, setIsMobile] = useState(() => typeof window !== "undefined" && window.innerWidth < 768);
    // Tablet band: too narrow for the desktop table (~1000px min) plus inline side panels.
    const [isTablet, setIsTablet] = useState(() => typeof window !== "undefined" && window.innerWidth >= 768 && window.innerWidth < 1100);
    // Cards on phones only — the table picks its columns from the width it actually has.
    const useCards = isMobile;
    useEffect(() => {
        const handler = () => {
            setIsMobile(window.innerWidth < 768);
            setIsTablet(window.innerWidth >= 768 && window.innerWidth < 1100);
        };
        window.addEventListener("resize", handler);
        return () => window.removeEventListener("resize", handler);
    }, []);

    // State
    const [watchlists, setWatchlists] = useState([]);
    const [activeWl, setActiveWl] = useState(null);
    const [wlLoading, setWlLoading] = useState(false);
    const [newWlName, setNewWlName] = useState("");
    const [creatingWl, setCreatingWl] = useState(false);
    const [wlError, setWlError] = useState("");
    // Inline "new watchlist" composer (desktop sidebar) — replaces the dim input that was pinned
    // at the bottom of a long list and had no Enter-to-submit.
    const [wlComposerOpen, setWlComposerOpen] = useState(false);
    useEffect(() => { setWlComposerOpen(false); }, [watchlists.length]);
    // Width of the rows scroller's scrollbar (0 for overlay scrollbars). The column header lives
    // outside that scroller, so without this its right-aligned columns drift left of the cells.
    const [scrollbarW, setScrollbarW] = useState(0);
    const [renamingId, setRenamingId] = useState(null);
    const [renameVal, setRenameVal] = useState("");
    const [rows, setRows] = useState([]);
    const [totalCount, setTotalCount] = useState(0);
    const [tableLoading, setTableLoading] = useState(false);
    const [page, setPage] = useState(0);
    const [sortCol, setSortCol] = useState("rs_rating");
    const [sortAsc, setSortAsc] = useState(false);
    const [refreshKey, setRefreshKey] = useState(0);
    const [addTicker, setAddTicker] = useState("");
    const [addCompanyName, setAddCompanyName] = useState("");
    const [addError, setAddError] = useState("");
    const [addLoading, setAddLoading] = useState(false);
    const [addNotice, setAddNotice] = useState(""); // bulk-add progress / result
    // ticker → company name, sourced directly from stock_analytics (already
    // fetched into `rows`) — no separate network call needed anymore.
    const companyNames = useMemo(() => {
        const m = {};
        for (const r of rows) if (r.ticker && r.name) m[r.ticker] = r.name;
        return m;
    }, [rows]);
    const [prices, setPrices] = useState({});
    const [priceLoading, setPriceLoading] = useState(false);
    const [sparklines, setSparklines] = useState({});
    const [filterDraft, setFilterDraft] = useState({});
    const [filtersApplied, setFiltersApplied] = useState({});
    const [filterOpen, setFilterOpen] = useState(false);
    const [showStarredOnly, setShowStarredOnly] = useState(false);
    const [addStocksOpen, setAddStocksOpen] = useState(false);
    const [quickFilter, setQuickFilter] = useState(null);
    const [listQuery, setListQuery] = useState(""); // client-side "find in list"
    // Measured widths: the table area (drives the column set) and the toolbar (drives label density).
    const [tableAreaEl, setTableAreaEl] = useState(null);
    const [toolbarEl, setToolbarEl] = useState(null);
    const [tableW, setTableW] = useState(1200);
    const [barW, setBarW] = useState(1200);
    useEffect(() => {
        const pairs = [[tableAreaEl, setTableW], [toolbarEl, setBarW]].filter(([el]) => el);
        if (!pairs.length || typeof ResizeObserver === "undefined") return;
        const ros = pairs.map(([el, set]) => {
            set(Math.round(el.getBoundingClientRect().width));
            const ro = new ResizeObserver(es => { const w = Math.round(es[0].contentRect.width); if (w > 0) set(p => (Math.abs(p - w) < 2 ? p : w)); });
            ro.observe(el);
            return ro;
        });
        return () => ros.forEach(r => r.disconnect());
    }, [tableAreaEl, toolbarEl]);
    const [expandedTicker, setExpandedTicker] = useState(null);
    const [keySelectedIdx, setKeySelectedIdx] = useState(-1);
    const [compareOpen, setCompareOpen] = useState(false);
    const [marketCaps, setMarketCaps] = useState({});
    // Seeded synchronously from the module-level cache (memory + localStorage)
    // so previously-seen company names render on the very first paint.
    const [eventsMap, setEventsMap] = useState({});
    const [earningsMap, setEarningsMap] = useState({});
    const [caDetailMap, setCaDetailMap] = useState({}); // ticker → { action, resultInfo } — loaded on-demand when a stock's detail panel is opened
    const [eventFilter, setEventFilter] = useState("all");
    const [sidebarOpen, setSidebarOpen] = useState(() => typeof window === "undefined" || window.innerWidth >= 1100);
    const [feedOpen, setFeedOpen] = useState(() => typeof window === "undefined" || window.innerWidth >= 1280);
    const [earningsOpen, setEarningsOpen] = useState(false);
    const [feedAnnouncements, setFeedAnnouncements] = useState([]);
    const [feedLoading, setFeedLoading] = useState(true); // true until first cache/network resolves
    // Incremented each time a batch of live prices lands — forces StockRow re-renders
    const [livePriceTick, setLivePriceTick] = useState(0);

    // ── Watchlist drag-to-reorder ────────────────────────────────
    // Order is persisted to the `sort_order` column on the `watchlists` table
    // (not localStorage) so a reorder made on desktop shows up on mobile and
    // vice versa. localStorage is still used as an instant-paint cache for
    // the initial load, but the backend value is always the source of truth.
    const [dragWlId, setDragWlId] = useState(null);   // id currently being dragged
    const [dragLiveOrder, setDragLiveOrder] = useState(null);   // live-reordered ids while dragging
    const dragMeta = useRef({ id: null, startY: 0, startIndex: 0, itemHeight: 56, moved: false });
    const wlItemRefs = useRef({});
    const justDraggedRef = useRef(false);

    const dark = darkModeProp ?? true;
    const filterRef = useRef(null);
    const addStocksRef = useRef(null);
    const prevActiveWlRef = useRef(null);

    useEffect(() => { setAddNotice(""); }, [activeWl, addStocksOpen]);

    // ── Scroll refs for keyboard navigation per panel ────────────
    const sidebarScrollRef = useRef(null);
    const newWlInputRef = useRef(null);
    const stocksScrollRef = useRef(null);
    const measureScrollbar = useCallback(() => {
        const el = stocksScrollRef.current;
        const w = el ? Math.max(0, el.offsetWidth - el.clientWidth) : 0;
        setScrollbarW(p => (p === w ? p : w));
    }, []);
    useEffect(() => { measureScrollbar(); });
    useEffect(() => {
        window.addEventListener("resize", measureScrollbar);
        return () => window.removeEventListener("resize", measureScrollbar);
    }, [measureScrollbar]);
    const announcScrollRef = useRef(null);
    const earningsScrollRef = useRef(null);
    const hoveredPanelRef = useRef("stocks"); // "sidebar"|"stocks"|"announcements"|"earnings"

    // ── Effects ─────────────────────────────────────────────────
    useEffect(() => {
        const h = e => { if (filterRef.current && !filterRef.current.contains(e.target)) setFilterOpen(false); };
        document.addEventListener("mousedown", h);
        return () => document.removeEventListener("mousedown", h);
    }, []);

    useEffect(() => {
        const h = e => { if (addStocksRef.current && !addStocksRef.current.contains(e.target)) setAddStocksOpen(false); };
        // Capture phase — see note in TickerSearch: picking a suggestion inside
        // this popover unmounts the suggestion row on mousedown, so a bubble-phase
        // listener here would see a detached e.target and wrongly close the whole
        // "Add Stocks" popover before the person can click the submit button.
        document.addEventListener("mousedown", h, true);
        return () => document.removeEventListener("mousedown", h, true);
    }, []);

    useEffect(() => {
        const SCROLL_STEP = 80; // px per arrow key press
        const h = e => {
            if (e.key !== "ArrowDown" && e.key !== "ArrowUp" &&
                e.key !== "Enter" && e.key !== "Escape") return;

            const panel = hoveredPanelRef.current;

            // Arrow keys on the stocks panel: scroll the list OR navigate selected row
            if (panel === "stocks") {
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                    if (!rows.length) return;
                    e.preventDefault();
                    if (e.key === "ArrowDown") setKeySelectedIdx(i => Math.min(i + 1, rows.length - 1));
                    else setKeySelectedIdx(i => Math.max(i - 1, 0));
                    // Also scroll the container to keep selected row visible
                    if (stocksScrollRef.current) {
                        const dir = e.key === "ArrowDown" ? 1 : -1;
                        stocksScrollRef.current.scrollBy({ top: dir * SCROLL_STEP, behavior: "smooth" });
                    }
                    return;
                }
                if (e.key === "Enter" && keySelectedIdx >= 0) {
                    setExpandedTicker(rows[keySelectedIdx]?.ticker || null);
                    return;
                }
                if (e.key === "Escape") { setExpandedTicker(null); setKeySelectedIdx(-1); return; }
            }

            // Arrow keys on sidebar, announcements, earnings — just scroll the container
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                const refMap = {
                    sidebar: sidebarScrollRef,
                    announcements: announcScrollRef,
                    earnings: earningsScrollRef,
                };
                const ref = refMap[panel];
                if (ref?.current) {
                    e.preventDefault();
                    const dir = e.key === "ArrowDown" ? 1 : -1;
                    ref.current.scrollBy({ top: dir * SCROLL_STEP, behavior: "smooth" });
                }
            }
        };
        document.addEventListener("keydown", h);
        return () => document.removeEventListener("keydown", h);
    }, [rows, keySelectedIdx]);

    // Cache-first watchlist load
    useEffect(() => {
        if (!userId) return;
        let hasCached = false;
        try {
            const raw = localStorage.getItem(`wl_list_${userId}`);
            if (raw) {
                const cached = JSON.parse(raw);
                if (cached && Array.isArray(cached.data) && Date.now() - cached.ts < 30 * 60 * 1000) {
                    setWatchlists(cached.data);
                    setActiveWl(prev => prev ?? (cached.data?.[0]?.id || null));
                    hasCached = true;
                }
            }
        } catch { }
        if (!hasCached) setWlLoading(true);
        GET(`watchlists?user_id=eq.${userId}&order=sort_order.asc.nullslast,created_at.asc&select=*`, token)
            .then(async data => {
                // Only seed brand-new users — those with zero watchlists AND no seed flag.
                // Never touch existing users' data.
                const alreadySeeded = (() => { try { return !!localStorage.getItem(SEED_FLAG_KEY(userId)); } catch { return false; } })();
                const isNewUser = Array.isArray(data) && data.length === 0 && !alreadySeeded;
                if (isNewUser) {
                    await seedDefaultWatchlists(userId, token);
                    // Re-fetch after seeding so the UI sees the freshly populated watchlists
                    data = await GET(`watchlists?user_id=eq.${userId}&order=sort_order.asc.nullslast,created_at.asc&select=*`, token).catch(() => []);
                }
                setWatchlists(data || []);
                setActiveWl(prev => prev ?? (data?.[0]?.id || null));
                try { localStorage.setItem(`wl_list_${userId}`, JSON.stringify({ ts: Date.now(), data: data || [] })); } catch { }
            }).catch(() => { }).finally(() => setWlLoading(false));
    }, [userId, token]);

    // Reconcile order against the live watchlist list: rows with a sort_order
    // are sorted by it; rows without one (e.g. pre-migration or brand-new)
    // fall back to created_at and are appended after the ordered ones.
    const orderedWatchlists = useMemo(() => {
        return [...watchlists].sort((a, b) => {
            const ao = a.sort_order ?? Infinity;
            const bo = b.sort_order ?? Infinity;
            if (ao !== bo) return ao - bo;
            return new Date(a.created_at) - new Date(b.created_at);
        });
    }, [watchlists]);

    // Persist a new drag order: optimistically reflect it in `watchlists`
    // (so the sidebar + local cache update instantly) and push each
    // watchlist's new sort_order to Supabase so every device picks it up.
    const persistWlOrder = useCallback((idsArr) => {
        const orderMap = new Map(idsArr.map((id, idx) => [id, idx]));
        setWatchlists(prev => {
            const next = prev.map(w => orderMap.has(w.id) ? { ...w, sort_order: orderMap.get(w.id) } : w);
            if (userId) {
                try { localStorage.setItem(`wl_list_${userId}`, JSON.stringify({ ts: Date.now(), data: next })); } catch { }
            }
            return next;
        });
        if (!token) return;
        // Fire off one PATCH per watchlist — the list is small (a handful of
        // watchlists per user) so this stays cheap, and failures here are
        // non-fatal: the optimistic local order still reflects the drag.
        Promise.all(
            idsArr.map((id, idx) =>
                PATCH(`watchlists?id=eq.${id}`, { sort_order: idx }, token).catch(() => { })
            )
        );
    }, [userId, token]);

    // Live-reordered list while a drag is in progress; falls back to the saved order otherwise.
    const displayWatchlists = useMemo(() => {
        if (!dragLiveOrder) return orderedWatchlists;
        const byId = new Map(orderedWatchlists.map(w => [w.id, w]));
        return dragLiveOrder.map(id => byId.get(id)).filter(Boolean);
    }, [orderedWatchlists, dragLiveOrder]);

    // ── Drag-to-reorder handlers (Pointer Events — works for mouse, touch, pen) ──
    const handleWlDragMove = useCallback((e) => {
        const meta = dragMeta.current;
        if (!meta.id) return;
        const deltaY = e.clientY - meta.startY;
        if (Math.abs(deltaY) > 4) meta.moved = true;
        const moveBy = Math.round(deltaY / meta.itemHeight);
        setDragLiveOrder(prev => {
            if (!prev) return prev;
            const curIndex = prev.indexOf(meta.id);
            let newIndex = meta.startIndex + moveBy;
            newIndex = Math.max(0, Math.min(prev.length - 1, newIndex));
            if (newIndex === curIndex) return prev;
            const next = [...prev];
            next.splice(curIndex, 1);
            next.splice(newIndex, 0, meta.id);
            return next;
        });
    }, []);

    const handleWlDragEnd = useCallback(() => {
        window.removeEventListener("pointermove", handleWlDragMove);
        window.removeEventListener("pointerup", handleWlDragEnd);
        window.removeEventListener("pointercancel", handleWlDragEnd);
        const moved = dragMeta.current.moved;
        setDragLiveOrder(prev => {
            if (prev && moved) persistWlOrder(prev);
            return null;
        });
        setDragWlId(null);
        dragMeta.current = { id: null, startY: 0, startIndex: 0, itemHeight: 56, moved: false };
        if (moved) {
            justDraggedRef.current = true;
            setTimeout(() => { justDraggedRef.current = false; }, 200);
        }
    }, [handleWlDragMove, persistWlOrder]);

    const handleWlDragStart = useCallback((e, id) => {
        e.stopPropagation();
        e.preventDefault();
        const idsNow = orderedWatchlists.map(w => w.id);
        const startIndex = idsNow.indexOf(id);
        const itemEl = wlItemRefs.current[id];
        const itemHeight = itemEl?.offsetHeight ? itemEl.offsetHeight + 6 : 56;
        dragMeta.current = { id, startY: e.clientY, startIndex, itemHeight, moved: false };
        setDragWlId(id);
        setDragLiveOrder(idsNow);
        window.addEventListener("pointermove", handleWlDragMove);
        window.addEventListener("pointerup", handleWlDragEnd);
        window.addEventListener("pointercancel", handleWlDragEnd);
    }, [orderedWatchlists, handleWlDragMove, handleWlDragEnd]);

    useEffect(() => () => {
        window.removeEventListener("pointermove", handleWlDragMove);
        window.removeEventListener("pointerup", handleWlDragEnd);
        window.removeEventListener("pointercancel", handleWlDragEnd);
    }, [handleWlDragMove, handleWlDragEnd]);

    // ── Lock background scroll while a mobile bottom-sheet is open ──
    // Prevents the page behind fixed-position sheets (filters, announcements,
    // earnings, stock detail) from scrolling, which was pushing sheet content
    // (e.g. the "Show more" button) out of the visible viewport on mobile.
    useEffect(() => {
        if (!isMobile) return;
        const anySheetOpen = filterOpen || feedOpen || earningsOpen || compareOpen || !!expandedTicker || sidebarOpen;
        if (!anySheetOpen) return;
        const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent);
        if (!isIOS) {
            // Android / Chrome WebView: overflow:hidden is enough, and unlike
            // position:fixed it does NOT force a full-page relayout on open/close.
            const html = document.documentElement;
            const prevBodyOv = document.body.style.overflow;
            const prevHtmlOv = html.style.overflow;
            document.body.style.overflow = "hidden";
            html.style.overflow = "hidden";
            return () => {
                document.body.style.overflow = prevBodyOv;
                html.style.overflow = prevHtmlOv;
            };
        }
        const prevOverflow = document.body.style.overflow;
        const prevPosition = document.body.style.position;
        const prevWidth = document.body.style.width;
        const scrollY = window.scrollY;
        document.body.style.overflow = "hidden";
        document.body.style.position = "fixed";
        document.body.style.top = `-${scrollY}px`;
        document.body.style.width = "100%";
        return () => {
            document.body.style.overflow = prevOverflow;
            document.body.style.position = prevPosition;
            document.body.style.top = "";
            document.body.style.width = prevWidth;
            window.scrollTo(0, scrollY);
        };
    }, [isMobile, filterOpen, feedOpen, earningsOpen, compareOpen, expandedTicker, sidebarOpen]);

    // While a mobile sheet is animating/open, don't re-render the whole dashboard
    // on every live-price batch — flush one update when the sheet closes.
    const sheetOpenRef = useRef(false);
    const pendingTickRef = useRef(false);
    sheetOpenRef.current = isMobile && (filterOpen || feedOpen || earningsOpen || compareOpen || !!expandedTicker || sidebarOpen);
    useEffect(() => {
        if (!sheetOpenRef.current && pendingTickRef.current) {
            pendingTickRef.current = false;
            setLivePriceTick(n => n + 1);
        }
    }, [filterOpen, feedOpen, earningsOpen, compareOpen, expandedTicker, sidebarOpen]);

    // Cache-first row load (persistent SWR)
    useEffect(() => {
        if (!activeWl) return;
        let cancelled = false;

        const isSameWl = prevActiveWlRef.current === activeWl;
        prevActiveWlRef.current = activeWl;

        const params = {
            watchlistId: activeWl, token, page, pageSize: PAGE_SIZE, sortCol, sortAsc,
            filters: quickFilter ? { ...filtersApplied, quick: quickFilter, starredOnly: showStarredOnly } : { ...filtersApplied, starredOnly: showStarredOnly }
        };

        // 1. Serve from in-memory cache (fastest)
        const memCached = getCached(params);
        if (memCached) { setRows(memCached.rows); setTotalCount(memCached.total); }

        // 2. Serve from localStorage (instant on first page load, even if in-memory is cold)
        if (!memCached) {
            const persisted = getPersistedRows(activeWl);
            if (persisted) { setRows(persisted.rows); setTotalCount(persisted.total); }
            else if (!isSameWl) {
                // Only blank the list when switching to a genuinely different (empty) watchlist.
                // When refreshKey bumps after add/remove on the SAME watchlist, keep current
                // rows visible — this is what causes the blink if we call setRows([]) here.
                setRows([]);
            }
            // isSameWl + no cache = add/remove just busted the cache; rows already set optimistically
        }
        // 3. Show loading spinner only when switching to a watchlist with no stale data
        const hasStale = memCached || getPersistedRows(activeWl);
        setTableLoading(!hasStale && !isSameWl);

        // 4. Skip network fetch if data is very fresh (in-memory < 90s or persisted < 90s)
        const persisted = getPersistedRows(activeWl);
        const isFresh = (memCached && Date.now() - memCached.ts < LS_ROWS_FRESH_TTL)
            || (persisted && Date.now() - persisted.ts < LS_ROWS_FRESH_TTL);
        if (isFresh && memCached) { return () => { cancelled = true; }; }

        const paramsWithUser = {
            ...params,
            userId,
            onBackgroundUpdate: ({ rows: freshRows, total: freshTotal }) => {
                // Fires when the analytics-level SWR cache served a stale
                // localStorage snapshot above and the background refetch has
                // now landed — patch in the current numbers without another
                // loading-spinner flash.
                if (cancelled) return;
                setRows(freshRows); setTotalCount(freshTotal);
                setCache(params, { rows: freshRows, total: freshTotal });
                if (page === 0) setPersistedRows(activeWl, freshRows, freshTotal);
            },
        };

        dedupedFetch(params, () => loadWatchlistRows(paramsWithUser))
            .then(({ rows, total }) => {
                if (cancelled) return;
                setRows(rows); setTotalCount(total);
                setCache(params, { rows, total });
                // Persist to localStorage for instant load on next visit (page=0 only to keep storage lean)
                if (page === 0) setPersistedRows(activeWl, rows, total);
            }).catch(console.error).finally(() => { if (!cancelled) setTableLoading(false); });
        return () => { cancelled = true; };
    }, [activeWl, page, sortCol, sortAsc, filtersApplied, quickFilter, showStarredOnly, token, refreshKey, userId]);

    // Prefetch next page
    useEffect(() => {
        if (!activeWl) return;
        const nextParams = {
            watchlistId: activeWl, token, page: page + 1, pageSize: PAGE_SIZE, sortCol, sortAsc,
            filters: quickFilter ? { ...filtersApplied, quick: quickFilter, starredOnly: showStarredOnly } : { ...filtersApplied, starredOnly: showStarredOnly }
        };
        if (getCached(nextParams)) return;
        dedupedFetch(nextParams, () => loadWatchlistRows(nextParams)).then(res => setCache(nextParams, res)).catch(() => { });
    }, [page, activeWl, sortCol, sortAsc, filtersApplied, quickFilter, showStarredOnly]);

    useEffect(() => { setPage(0); setKeySelectedIdx(-1); }, [activeWl, filtersApplied, quickFilter, showStarredOnly]);
    useEffect(() => { setListQuery(""); }, [activeWl]);

    useEffect(() => {
        if (!rows.length) return;
        const missing = rows.map(r => r.ticker).filter(t => !sparklines[t]);
        if (!missing.length) return;
        RPC("get_sparklines", { p_tickers: missing }, token)
            .then(data => {
                const g = {};
                for (const d of (data || [])) { if (!g[d.ticker]) g[d.ticker] = []; g[d.ticker].push(d); }
                setSparklines(prev => ({ ...prev, ...g }));
            }).catch(() => { });
    }, [rows, token]);

    // ── Live price overlay — identical pattern to Screener / Peer Analysis ──────
    // During market hours (9:15 AM – 7:00 PM IST) we batch-fetch Yahoo quotes for
    // every ticker currently visible.  Prices are stored in the shared module-level
    // _sessionPriceCache (via the `fetchAndCachePrice` prop from App.jsx) so tickers
    // already fetched by the Screener are NOT re-fetched here — instant display.
    // Outside market hours we fall back to the bhav_copy close from `rows` unchanged.
    // `livePriceTick` is bumped after every batch to force StockRow re-renders.
    // Prices clear on page refresh (session cache), so users always get a fresh
    // Yahoo hit on next load — exactly the behaviour requested.
    useEffect(() => {
        if (!rows.length) return;
        // Always sync the legacy priceCache with bhav prices so the DetailPanel / fallback
        // paths still have a value for tickers not reached by Yahoo.
        fetchPrices(rows.map(r => r.ticker), token).then(p => setPrices({ ...p })).catch(() => { });

        // Live-price overlay: only fires during market hours and when helper is wired up.
        if (!_isMarketLive()) return;
        let cancelled = false;
        const bhavMap = Object.fromEntries(rows.map(r => [r.ticker?.toUpperCase(), r.close ?? null]));
        // Skip tickers already resolved to a Yahoo price in the session cache
        // (_bestPrice returns source:"yahoo" once the fetch has landed).
        const newOnes = rows.map(r => r.ticker).filter(Boolean)
            .filter(t => _bestPrice(t, bhavMap[t.toUpperCase()])?.source !== "yahoo");
        if (!newOnes.length) return;
        const BATCH = 5;
        let batchIdx = 0;
        const runBatch = async () => {
            if (cancelled) return;
            const batch = newOnes.slice(batchIdx, batchIdx + BATCH);
            if (!batch.length) return;
            batchIdx += BATCH;
            await Promise.allSettled(batch.map(t => _fetchAndCache(t, bhavMap[t.toUpperCase()])));
            if (!cancelled) {
                if (sheetOpenRef.current) pendingTickRef.current = true; else setLivePriceTick(n => n + 1); // re-render with freshly cached Yahoo prices
                setTimeout(runBatch, 600);    // 600 ms stagger — mirrors Screener pattern
            }
        };
        runBatch();
        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [rows, token]);

    // market_cap_cr now arrives directly on each row from the
    // get_watchlist_analytics RPC (stock_analytics.market_cap_cr) — no
    // separate fetch needed, just derive the ticker -> cap map for the
    // stat cards / Market Cap column, which key off `marketCaps` below.
    useEffect(() => {
        const next = {};
        for (const r of rows) {
            if (r.ticker && r.market_cap_cr != null) next[r.ticker] = r.market_cap_cr;
        }
        setMarketCaps(prev => ({ ...prev, ...next }));
    }, [rows]);

    // ── Background pre-warm: on first login, silently populate feed caches for ALL watchlists ──
    // This ensures the announcements panel feels instant on every watchlist switch.
    useEffect(() => {
        if (!userId || !token || !watchlists.length) return;
        // Only pre-warm watchlists whose cache is absent or stale
        const stale = watchlists.filter(w => {
            const c = getPersistedFeed(userId, w.id);
            return !c || Date.now() - c.ts > LS_FEED_TTL / 2;
        });
        if (!stale.length) return;
        // Stagger requests to avoid thundering herd
        stale.forEach((w, i) => {
            setTimeout(async () => {
                try {
                    const items = await fetch(
                        `${SUPABASE_URL}/rest/v1/watchlist_items?watchlist_id=eq.${w.id}&select=ticker`,
                        { headers: { ...hdrs(token), "Range-Unit": "items", Range: "0-999" } }
                    ).then(r => r.ok ? r.json() : []);
                    const syms = (items || []).map(x => x.ticker);
                    if (!syms.length) return;
                    // Populate the ticker cache too, so the main feed effect
                    // (below) can skip this same watchlist_items round trip
                    // entirely when the user actually opens this watchlist.
                    setPersistedTickers(w.id, syms);
                    const symIn = `(${syms.map(s => `"${encodeURIComponent(s)}"`).join(",")})`;
                    // (A) Capped at 150 rows — matches what the feed can realistically
                    // page through, instead of pulling up to 1000 per watchlist.
                    // (C) announcement_text dropped — fetched lazily per-visible-row
                    // by AnnouncementsFeed via fetchAnnouncementTexts().
                    const data = await fetch(
                        `${SUPABASE_URL}/rest/v1/corporate_announcements?symbol=in.${symIn}&select=symbol,company_name,announcement_datetime,category,attachment_url,seq_id,priority&order=announcement_datetime.desc`,
                        { headers: { ...hdrs(token), "Range-Unit": "items", Range: "0-149" } }
                    ).then(r => r.ok ? r.json() : []);
                    setPersistedFeed(userId, w.id, data || []);
                } catch { }
            }, i * 400); // 400ms stagger between watchlists
        });
    }, [userId, token, watchlists.length]); // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => {
        if (!rows.length) return;
        const symbols = rows.map(r => r.ticker);
        try {
            const raw = localStorage.getItem(EVENTS_CACHE_KEY);
            if (raw) {
                const cached = JSON.parse(raw);
                if (Date.now() - cached.ts < EVENTS_CACHE_TTL && cached.data) {
                    const partial = {};
                    symbols.forEach(s => { if (cached.data[s]) partial[s] = cached.data[s]; });
                    if (Object.keys(partial).length > 0) setEventsMap(prev => ({ ...prev, ...partial }));
                }
            }
        } catch { }
        fetchAnnouncements(symbols, token).then(map => {
            if (!map || Object.keys(map).length === 0) return;
            setEventsMap(prev => ({ ...prev, ...map }));
            for (const [sym, ev] of Object.entries(map)) {
                if (ev.seq_id != null && !seenSeqIds.has(ev.seq_id)) {
                    seenSeqIds.add(ev.seq_id);
                }
            }
        }).catch(() => { });
    }, [rows, token]);

    // ── Fetch upcoming earnings dates for all watchlist rows ────
    useEffect(() => {
        if (!rows.length) return;
        const tickers = rows.map(r => r.ticker).filter(Boolean);
        fetchEarningsDates(tickers, token).then(map => {
            if (!map || Object.keys(map).length === 0) return;
            setEarningsMap(prev => ({ ...prev, ...map }));
        }).catch(() => { });
    }, [rows, token]);

    // ── Fetch corporate action + result date detail for the currently-expanded stock only ──
    useEffect(() => {
        if (!expandedTicker || caDetailMap[expandedTicker] !== undefined) return;
        let cancelled = false;
        const tick = expandedTicker;
        (async () => {
            const [action, resultInfo] = await Promise.all([
                fetchCorporateAction(tick, token),
                earningsMap[tick]
                    ? Promise.resolve({ date: earningsMap[tick], isUpcoming: true })
                    : fetchResultDateInfo(tick, token),
            ]);
            if (!cancelled) setCaDetailMap(prev => ({ ...prev, [tick]: { action, resultInfo } }));
        })();
        return () => { cancelled = true; };
    }, [expandedTicker, token, earningsMap, caDetailMap]);

    // Full feed: fetch ALL announcements for current watchlist tickers — decoupled from rows.
    // Fires on activeWl change. Always clears stale data first so we never show
    // a previous watchlist's announcements while the new one loads.
    useEffect(() => {
        if (!activeWl) return;
        let cancelled = false;

        // ── PHASE 1: Clear previous watchlist's data immediately, then serve cache if available ──
        // Always reset first to prevent cross-watchlist bleed.
        setFeedAnnouncements([]);
        setFeedLoading(true);

        const persistedFeed = userId ? getPersistedFeed(userId, activeWl) : null;
        if (persistedFeed && persistedFeed.data && persistedFeed.data.length > 0) {
            if (!cancelled) setFeedAnnouncements(persistedFeed.data);
            // If fresh enough, skip network fetch entirely
            if (Date.now() - persistedFeed.ts < LS_FEED_FRESH_TTL) {
                if (!cancelled) setFeedLoading(false);
                return () => { cancelled = true; };
            }
            // else: show stale instantly, refresh quietly in background (no full-screen spinner)
            if (!cancelled) setFeedLoading(false);
        }

        // ── PHASE 2: Get ALL tickers for this watchlist from watchlist_items.
        // NEVER use `rows` here — rows is a paginated slice (e.g. 20 of 50 stocks).
        // Using rows would silently drop announcements for stocks on other pages.
        //
        // (B) SWR on the ticker list itself: on a warm cache (repeat visit to a
        // watchlist within LS_TICKERS_TTL, or pre-warmed by the background
        // effect above) this skips the watchlist_items round trip entirely —
        // the announcements query fires immediately off the cached ticker list.
        // Only a genuinely cold cache pays for the two sequential round trips.
        const fetchSymbolsFresh = async () => {
            try {
                const items = await fetch(
                    `${SUPABASE_URL}/rest/v1/watchlist_items?watchlist_id=eq.${activeWl}&select=ticker&order=added_at.asc`,
                    { headers: { ...hdrs(token), "Range-Unit": "items", Range: "0-9999" } }
                ).then(r => r.ok ? r.json() : []);
                const syms = (items || []).map(i => i.ticker);
                if (syms.length) setPersistedTickers(activeWl, syms);
                return syms;
            } catch { return []; }
        };

        const runAnnouncementsFetch = symbols => {
            if (cancelled || !symbols.length) {
                if (!cancelled && !symbols.length) { setFeedAnnouncements([]); setFeedLoading(false); }
                return;
            }
            const symIn = `(${symbols.map(s => `"${encodeURIComponent(s)}"`).join(",")})`;
            // (A) Capped at 150 rows instead of pulling the full history every
            // load — the feed only ever renders FEED_PAGE_SIZE (8) at a time via
            // client-side "Show more", so 150 is a generous working set.
            // (C) announcement_text dropped from this bulk query — the feed
            // lazily fetches full text only for the rows actually rendered
            // (see AnnouncementsFeed / fetchAnnouncementTexts).
            fetch(
                `${SUPABASE_URL}/rest/v1/corporate_announcements?symbol=in.${symIn}&select=symbol,company_name,announcement_datetime,category,attachment_url,seq_id,priority&order=announcement_datetime.desc`,
                { headers: { ...hdrs(token), "Range-Unit": "items", Range: "0-149" } }
            ).then(r => r.ok ? r.json() : [])
                .then(data => {
                    if (cancelled) return;
                    const list = data || [];
                    setFeedAnnouncements(list);
                    if (userId) setPersistedFeed(userId, activeWl, list);
                    setFeedLoading(false);
                }).catch(() => { if (!cancelled) setFeedLoading(false); });
        };

        const tickerCache = getPersistedTickers(activeWl);
        if (tickerCache && tickerCache.tickers.length) {
            // Warm ticker list — fire the announcements query immediately,
            // no waiting on watchlist_items at all.
            runAnnouncementsFetch(tickerCache.tickers);
            // If the ticker cache itself is stale, refresh it quietly in the
            // background so the NEXT visit (or a genuine add/remove) is caught,
            // without blocking what's already on screen.
            if (!tickerCache.isFresh) fetchSymbolsFresh();
        } else {
            // Cold ticker cache — only path that pays for both round trips
            // sequentially.
            fetchSymbolsFresh().then(runAnnouncementsFetch);
        }

        return () => { cancelled = true; };
    }, [activeWl, token, userId]); // NOTE: intentionally NOT in rows dep — rows used opportunistically inside

    // ── Callbacks (memoized) ─────────────────────────────────────
    const refreshPrices = useCallback(async () => {
        if (!rows.length) return;
        setPriceLoading(true);
        const tickers = rows.map(r => r.ticker);
        tickers.forEach(t => delete priceCache[t]);
        setPrices({ ...(await fetchPrices(tickers, token)) });
        setPriceLoading(false);
    }, [rows, token]);

    const createWatchlist = useCallback(async () => {
        const name = newWlName.trim();
        if (!name || !userId) return;
        if (watchlists.length >= MAX_WATCHLISTS) { setWlError(`Max ${MAX_WATCHLISTS} watchlists.`); return; }
        setWlError(""); setCreatingWl(true);
        try {
            const res = await POST("watchlists", { user_id: userId, name }, token);
            const created = Array.isArray(res) ? res[0] : res;
            const updated = [...watchlists, created];
            setWatchlists(updated); setActiveWl(created.id); setNewWlName("");
            try { localStorage.setItem(`wl_list_${userId}`, JSON.stringify({ ts: Date.now(), data: updated })); } catch { };
        } catch (e) { setWlError(e.message?.includes("Maximum") ? e.message : "Failed to create."); }
        setCreatingWl(false);
    }, [newWlName, userId, token, watchlists]);

    const deleteWatchlist = useCallback(async id => {
        if (!window.confirm("Delete this watchlist?")) return;
        await DELETE(`watchlists?id=eq.${id}`, token);
        const rem = watchlists.filter(w => w.id !== id);
        setWatchlists(rem); setWlError("");
        if (activeWl === id) setActiveWl(rem[0]?.id || null);
        try { if (userId) localStorage.setItem(`wl_list_${userId}`, JSON.stringify({ ts: Date.now(), data: rem })); } catch { };
    }, [token, activeWl, watchlists]);

    const renameWatchlist = useCallback(async id => {
        const name = renameVal.trim();
        if (!name) { setRenamingId(null); return; }
        await PATCH(`watchlists?id=eq.${id}`, { name }, token);
        const updated = watchlists.map(w => w.id === id ? { ...w, name } : w);
        setWatchlists(updated); setRenamingId(null);
        try { if (userId) localStorage.setItem(`wl_list_${userId}`, JSON.stringify({ ts: Date.now(), data: updated })); } catch { };
    }, [renameVal, token, userId, watchlists]);

    const addStocksBulk = useCallback(async () => {
        const raw = addTicker;
        const targetWl = activeWl;
        const tickers = parseTickerList(raw);
        if (!tickers.length || !targetWl || addLoading) return;
        setAddError(""); setAddLoading(true);
        setAddNotice(`Adding ${tickers.length} ${tickers.length === 1 ? "ticker" : "tickers"}…`);

        const { added, existing, unknown, failed } = await bulkAddTickers(targetWl, tickers, token);

        if (added.length) {
            clearWatchlistCaches(targetWl);
            // Drop the saved analytics snapshot too, so the reload shows the new stocks straight away.
            try { localStorage.removeItem(getAnalyticsCacheKey(userId, targetWl)); } catch { }
            setTimeout(() => { setRefreshKey(k => k + 1); }, 50);
        }
        setAddNotice([
            added.length ? `Added ${added.length} ${added.length === 1 ? "stock" : "stocks"}.` : "",
            existing.length ? `${existing.length} already in this list.` : "",
        ].filter(Boolean).join(" "));
        setAddError([
            unknown.length ? `Not found: ${unknown.join(", ")}.` : "",
            failed.length ? `Couldn't add: ${failed.join(", ")}.` : "",
        ].filter(Boolean).join(" "));
        // Leave only the rejected tickers in the box, ready to correct — unless it was edited meanwhile.
        const left = [...unknown, ...failed].join(", ");
        setAddTicker(cur => (cur === raw ? left : cur));
        setAddCompanyName("");
        setAddLoading(false);
    }, [addTicker, activeWl, addLoading, token, userId]);

    const addStock = useCallback(async () => {
        if (isTickerList(addTicker)) return addStocksBulk();
        const ticker = addTicker.trim().toUpperCase();
        if (!ticker || !activeWl) return;
        setAddError(""); setAddLoading(true);

        // Capture the watchlist we're adding to at call-time so a mid-flight
        // watchlist switch can't corrupt a different list's rows.
        const targetWl = activeWl;
        // Name captured from the picked suggestion, if any — attached directly
        // to the optimistic row (companyNames is now derived from `rows`, so
        // this is what makes the name show up immediately, before the real
        // stock_analytics row lands on next fetch/refresh).
        const pickedName = addCompanyName;

        // Optimistic update — scoped to the target watchlist only.
        // We tag the row with targetWl so it can be safely removed on error.
        setRows(prev => {
            // Only inject if we're still viewing the same watchlist
            if (targetWl !== activeWl) return prev;
            // Prevent duplicate phantom rows
            if (prev.some(r => r.ticker === ticker)) return prev;
            return [{ ticker, name: pickedName || null, loading: true, ret_3m: null, ret_6m: null, ret_12m: null, is_starred: false, _optimistic: true }, ...prev];
        });

        try {
            await POST("watchlist_items", { watchlist_id: targetWl, ticker }, token);
            clearWatchlistCaches(targetWl);
            setAddTicker("");
            setAddCompanyName("");
            setTimeout(() => { setRefreshKey(k => k + 1); }, 50);
        } catch (e) {
            setAddError("Failed to add — ticker may not exist or is already in this list");
            // Roll back the optimistic row for the target watchlist only
            setRows(prev => prev.filter(r => !(r.ticker === ticker && r._optimistic)));
        }
        setAddLoading(false);
    }, [addTicker, addCompanyName, activeWl, token, addStocksBulk]);

    const removeStock = useCallback(async (ticker) => {
        if (!activeWl) return;
        // Optimistic remove from UI immediately
        setRows(prev => prev.filter(r => r.ticker !== ticker));
        try {
            await DELETE(`watchlist_items?watchlist_id=eq.${activeWl}&ticker=eq.${ticker}`, token);
            clearWatchlistCaches(activeWl);
            setTimeout(() => { setRefreshKey(k => k + 1); }, 50);
        }
        catch { setRefreshKey(k => k + 1); }
    }, [activeWl, token]);

    const toggleStarStock = useCallback(async (ticker, nextStar) => {
        if (!activeWl) return;
        const targetWl = activeWl;
        updatePersistedStarSet(targetWl, ticker, nextStar);
        setRows(prev => prev.map(r => r.ticker === ticker ? { ...r, is_starred: nextStar } : r));
        if (showStarredOnly) {
            setTotalCount(c => Math.max(0, c + (nextStar ? 1 : -1)));
        }
        try {
            await PATCH(`watchlist_items?watchlist_id=eq.${targetWl}&ticker=eq.${ticker}`, { is_starred: nextStar }, token);
            // Clear caches so the NEXT natural load (page reload, switching
            // watchlists and back, cache TTL expiry) picks up the true server
            // state — but don't force an immediate re-fetch here. The optimistic
            // update above + updatePersistedStarSet (localStorage) already fully
            // represent the new state, and racing a network round-trip against
            // it is what was causing the star to instantly revert.
            clearWatchlistCaches(targetWl);
        } catch {
            // Keep the local star state even if the backend update is unavailable.
            // The next successful load will reconcile it from Supabase when the
            // `is_starred` column exists and is writable.
            console.warn("[Watchlist] star sync failed; keeping local state only");
        }
    }, [activeWl, showStarredOnly, token]);

    // Stable props so memo(AnnouncementsFeed / EarningsCalendar) can skip re-renders
    const closeFeed = useCallback(() => setFeedOpen(false), []);
    const closeEarnings = useCallback(() => setEarningsOpen(false), []);
    const onFeedPanelEnter = useCallback(() => { hoveredPanelRef.current = "announcements"; }, []);
    const onEarningsPanelEnter = useCallback(() => { hoveredPanelRef.current = "earnings"; }, []);
    const rowTickers = useMemo(() => rows.map(r => r.ticker), [rows]);

    // Stable identity so memo(StockRow) can actually skip re-renders
    const handleExpand = useCallback((ticker, idx) => {
        setExpandedTicker(t => t === ticker ? null : ticker);
        if (idx != null) setKeySelectedIdx(idx);
    }, []);

    const toggleSort = useCallback(col => {
        const colToField = { from_high: "pct_from_high", from_low: "pct_from_low" };
        const field = colToField[col] || col;
        if (sortCol === field) setSortAsc(a => !a);
        else { setSortCol(field); setSortAsc(false); }
        setPage(0);
    }, [sortCol]);

    const exportCSV = useCallback(() => {
        const h = ["Ticker", "Price", "3M%", "6M%", "12M%", "RS", "Trend", "52W High%", "Rel Vol"];
        const r = rows.map(r => [r.ticker, prices[r.ticker]?.price ?? "", r.ret_3m ?? "", r.ret_6m ?? "", r.ret_12m ?? "", r.rs_rating ?? "", r.trend ?? "", r.pct_from_high ?? "", r.rel_vol ?? ""]);
        const blob = new Blob([[h, ...r].map(x => x.join(",")).join("\n")], { type: "text/csv" });
        const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: `${activeWlName || "watchlist"}.csv` });
        a.click(); URL.revokeObjectURL(a.href);
    }, [rows, prices]);

    // ── Derived ──────────────────────────────────────────────────
    const totalPages = Math.ceil(totalCount / PAGE_SIZE);
    const activeFiltersCount = Object.values(filtersApplied).filter(v => v != null).length + (showStarredOnly ? 1 : 0);
    const activeWlName = watchlists.find(w => w.id === activeWl)?.name || "";
    const atWatchlistLimit = watchlists.length >= MAX_WATCHLISTS;
    const expandedRow = rows.find(r => r.ticker === expandedTicker) || null;

    // Latest indicators-table snapshot for the ticker currently open in the
    // detail panel — carries the deeper technicals (sma20, daily/weekly pivot
    // ladder, rs_score, rs_ratio/base, mansfield_rs, cap_category) that don't
    // ride on the stock_analytics row. Fetched lazily on expand, cached after.
    const [expandedIndicators, setExpandedIndicators] = useState(null);
    useEffect(() => {
        if (!expandedTicker) { setExpandedIndicators(null); return; }
        let cancelled = false;
        setExpandedIndicators(_wlIndicatorsCache.get(expandedTicker) ?? null);
        fetchWlIndicatorsSnapshot(expandedTicker, token).then(snap => {
            if (!cancelled) setExpandedIndicators(snap);
        });
        return () => { cancelled = true; };
    }, [expandedTicker, token]);

    // Quarterly financials (revenue + PAT growth) for the ticker currently
    // open in the detail panel. Same lazy-fetch-and-cache pattern as the
    // indicators snapshot above; undefined = not yet requested, null =
    // requested but still loading / fetch failed with no cached data.
    const [expandedQtrFin, setExpandedQtrFin] = useState(undefined);
    useEffect(() => {
        if (!expandedTicker) { setExpandedQtrFin(undefined); return; }
        let cancelled = false;
        setExpandedQtrFin(_wlQtrFinCache.get(expandedTicker) ?? null);
        fetchWlQuarterlyFinancials(expandedTicker, token).then(data => {
            if (!cancelled) setExpandedQtrFin(data);
        });
        return () => { cancelled = true; };
    }, [expandedTicker, token]);

    const avgRS = useMemo(() => rows.length ? Math.round(rows.reduce((a, r) => a + (r.rs_rating ?? 0), 0) / rows.length) : null, [rows]);
    const leaders = useMemo(() => rows.filter(r => (r.rs_rating ?? 0) >= 90).length, [rows]);
    const stage2Count = useMemo(() => rows.filter(r => r.trend === "stage2").length, [rows]);
    const avgMarketCap = useMemo(() => {
        const vals = rows.map(r => marketCaps[r.ticker]).filter(v => v != null);
        return vals.length ? vals.reduce((a, v) => a + v, 0) / vals.length : null;
    }, [rows, marketCaps]);

    const medianMarketCap = useMemo(() => {
        const vals = rows.map(r => marketCaps[r.ticker]).filter(v => v != null && !isNaN(+v)).map(Number).sort((a, b) => a - b);
        if (!vals.length) return null;
        const mid = Math.floor(vals.length / 2);
        return vals.length % 2 ? vals[mid] : (vals[mid - 1] + vals[mid]) / 2;
    }, [rows, marketCaps]);

    const displayRows = useMemo(() => {
        const base = eventFilter === "high"
            ? rows.filter(r => (eventsMap[r.ticker]?.priority ?? 0) >= 4)
            : rows;
        const starred = showStarredOnly ? base.filter(r => r.is_starred) : base;
        const q = listQuery.trim().toLowerCase();
        if (!q) return starred;
        return starred.filter(r => (r.ticker || "").toLowerCase().includes(q) || (r.name || companyNames[r.ticker] || "").toLowerCase().includes(q));
    }, [rows, eventFilter, eventsMap, showStarredOnly, listQuery, companyNames]);

    // Responsive table columns: 36px = the rows scroller's horizontal padding.
    const tableCols = useMemo(() => wlColsFor(tableW - 36 - scrollbarW), [tableW, scrollbarW]);
    const tableGrid = useMemo(() => tableCols.map(k => WL_COLS[k].w).join(" "), [tableCols]);

    const QUICK_FILTERS = [
        { key: "stage2", label: "Stage 2" },
        { key: "pullback", label: "Pullback" },
        { key: "leaders", label: "Leaders" },
    ];

    // No-auth state
    if (!session) return (
        <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", background: T.bg, flexDirection: "column", gap: 12 }}>
            <div style={{ width: 48, height: 48, borderRadius: 14, background: T.mutedFill ?? T.hover, display: "flex", alignItems: "center", justifyContent: "center", color: T.subtext }}>
                <WlSvg size={22} sw={1.6}>{WL_ICON.star}</WlSvg>
            </div>
            <div style={{ textAlign: "center" }}>
                <div style={{ fontSize: 15, fontWeight: 600, color: T.text, marginBottom: 4, fontFamily: FS }}>Sign in to use Watchlists</div>
                <div style={{ fontSize: 13, color: T.subtext, fontFamily: FS }}>Track and analyse your favourite stocks.</div>
            </div>
        </div>
    );

    // Sidebar chrome — a quiet dark-ink rail (mirrors the top nav) gives the
    // page real hierarchy instead of "everything is the same white panel".
    const sc = {
        bg: T.chromeBg ?? T.surface,
        bgAlt: T.chromeBgAlt ?? T.surface,
        border: T.chromeBorder ?? T.border,
        text: T.chromeText ?? T.text,
        textMuted: T.chromeTextMuted ?? T.subtext,
        hover: T.chromeHover ?? T.hover,
        activeBg: T.chromeActiveBg ?? `${T.green}22`,
        activeBorder: T.chromeActiveBorder ?? `${T.green}60`,
        activeText: T.chromeActiveText ?? T.text,
    };
    const starTone = T.gold ?? "#f59e0b";
    const panelFilterCount = Object.values(filtersApplied).filter(v => v != null).length;
    // One shared look for every toolbar control: same height, radius, type and icon rhythm.
    const ctlBtn = (extra = {}) => ({
        height: 32, padding: "0 12px", display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 7,
        borderRadius: 8, border: `1px solid ${T.border}`, background: "transparent", color: T.text,
        fontSize: 12.5, fontWeight: 600, fontFamily: FS,
        letterSpacing: "0.005em", cursor: "pointer", whiteSpace: "nowrap", flexShrink: 0, ...extra,
    });

    return (
        <>
            <style>{`
        @keyframes shimmer{0%{background-position:200% 0}100%{background-position:-200% 0}}
        @keyframes spin{to{transform:rotate(360deg)}}
        @keyframes slideUp{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:translateY(0)}}
        @keyframes slideInRight{from{opacity:0;transform:translateX(18px)}to{opacity:1;transform:translateX(0)}}
        @keyframes slideInBottom{from{opacity:0;transform:translateY(100%)}to{opacity:1;transform:translateY(0)}}
        @keyframes fadeIn{from{opacity:0}to{opacity:1}}
        @keyframes wlPricePulse{0%,100%{opacity:0.35}50%{opacity:1}}
        @keyframes wlChartSpin{to{transform:rotate(360deg)}}
        @keyframes wlGrow{from{transform:scaleX(0)}to{transform:scaleX(1)}}
        /* Everything below is scoped to the watchlist — nothing leaks into the rest of the app */
        .wl-scope, .wl-scope *, .wl-scope *::before, .wl-scope *::after{box-sizing:border-box}
        .wl-scope{-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale;font-family:${FS}}
        .wl-scope ::-webkit-scrollbar{width:8px;height:8px}
        .wl-scope ::-webkit-scrollbar-track{background:transparent}
        .wl-scope ::-webkit-scrollbar-thumb{background:${T.border};border-radius:8px;border:2px solid transparent;background-clip:padding-box}
        .wl-scope ::-webkit-scrollbar-thumb:hover{background:${T.subtext};background-clip:padding-box}
        .wl-scope input::placeholder{color:${T.subtext};opacity:0.65}
        .wl-scope button{font-family:inherit}
        /* Table rows */
        .wl-trow{transition:background-color 0.12s ease,border-color 0.12s ease}
        .wl-trow:not(.is-open):hover,.wl-trow.is-key:not(.is-open){background-color:${T.hover}}
        .wl-trow{background-image:linear-gradient(${T.border},${T.border});background-repeat:no-repeat;background-size:calc(100% - 32px) 1px;background-position:center bottom}
        .wl-trow:hover,.wl-trow.is-open,.wl-trow.is-key{background-image:none}
        .wl-trow:hover .wl-remove-btn,.wl-trow.is-key .wl-remove-btn{opacity:0.6!important}
        .wl-remove-btn:hover{opacity:1!important;color:#ef4444!important;background:rgba(239,68,68,0.10)!important}
        .wl-star:hover{background:${T.hover}!important;color:${T.gold ?? "#f59e0b"}!important}
        .wl-card{transition:border-color 0.15s ease,background 0.15s ease}
        .wl-card:active{transform:scale(0.995)}
        .wl-live-dot{display:inline-block;width:5px;height:5px;border-radius:50%;margin-left:5px;vertical-align:middle;animation:wlPricePulse 1.2s ease-in-out infinite}
        /* Sidebar */
        .wl-sidebar-item:hover{background:${T.chromeHover ?? T.hover}!important}
        .wl-sidebar-item:hover .wl-item-actions{opacity:1!important}
        .wl-drag-handle{opacity:0;transition:opacity 0.15s;touch-action:none}
        .wl-sidebar-item:hover .wl-drag-handle{opacity:0.55}
        .wl-drag-handle:hover{opacity:1!important}
        @media (hover: hover) {
          .wl-sidebar-item:not(:hover):not(.wl-dragging) .wl-drag-handle{display:none!important}
          .wl-sidebar-item:hover .wl-item-icon,.wl-sidebar-item.wl-dragging .wl-item-icon{display:none!important}
          .wl-sidebar-item:not(:hover) .wl-item-actions{display:none!important}
        }
        .wl-sidebar-item.wl-dragging{opacity:0.9;cursor:grabbing!important;background:${T.chromeActiveBg ?? T.chromeHover}!important}
        .wl-sidebar-scroll{scrollbar-width:thin;scrollbar-color:rgba(148,163,184,0.30) transparent}
        .wl-sidebar-scroll::-webkit-scrollbar{width:6px}
        .wl-sidebar-scroll::-webkit-scrollbar-thumb{background:rgba(148,163,184,0.30);border-radius:6px;border:none}
        /* Toolbar controls */
        .wl-toolbar-btn:hover{background:${T.hover}!important;color:${T.text}!important}
        .wl-add-stocks-btn:hover{filter:brightness(1.08);box-shadow:0 6px 18px -6px ${T.accent}, inset 0 1px 0 rgba(255,255,255,0.15)!important}
        .wl-ctl{transition:background 0.14s ease,border-color 0.14s ease,color 0.14s ease,box-shadow 0.14s ease,transform 0.14s ease}
        .wl-open-ticker:hover{background:color-mix(in srgb, ${T.accent} 14%, transparent)!important;border-color:color-mix(in srgb, ${T.accent} 45%, transparent)!important}
        .wl-open-ticker:hover .wl-open-arrow{transform:translateX(3px)}
        .wl-open-ticker:focus-visible{outline:2px solid ${T.accent};outline-offset:2px}
        .wl-ctl:hover:not(:disabled){background:${T.hover}!important;border-color:color-mix(in srgb, ${T.subtext} 40%, transparent)!important;color:${T.text}!important}
        .wl-ctl:active:not(:disabled){transform:translateY(0.5px)}
        .wl-ctl:disabled{opacity:0.45;cursor:not-allowed!important}
        .wl-scope :is(.wl-ctl,.wl-toolbar-btn,.wl-add-stocks-btn,.wl-announce-row,.wl-trow,.wl-card,.wl-star,.wl-remove-btn):focus-visible{outline:2px solid ${T.accent};outline-offset:2px}
        .wl-search:focus-within{border-color:${T.accent}90!important;box-shadow:0 0 0 3px ${T.accent}22}
        .wl-th:hover{color:${T.text}!important}
        .wl-spin{animation:spin 0.8s linear infinite}
        .wl-meter-fill{transform-origin:left center;animation:wlGrow 0.75s cubic-bezier(0.22,1,0.36,1) both}
        .wl-announce-row:hover{background:${T.hover}!important}
        .wl-premium-shell{position:relative}
        @media (prefers-reduced-motion: reduce){.wl-meter-fill,.wl-spin,.wl-live-dot{animation:none!important}}
        @media (max-width: 767px) {
          .wl-scope input, .wl-scope select, .wl-scope textarea { font-size: 16px !important; } /* iOS: no zoom on focus */
          .wl-mobile-bottom-bar { position: fixed; bottom: 0; left: 0; right: 0; z-index: 200; }
          .wl-mobile-sidebar-shell { will-change: transform; }
          .wl-toolbar-btn { min-width: 36px; min-height: 36px; }
        }
        @media (prefers-reduced-motion: reduce) {
          .wl-mobile-sidebar-shell, .wl-mobile-backdrop, .wl-toolbar-btn { transition: none !important; }
        }
      `}</style>

            {/* ROOT: Sidebar + Main */}
            <div className="wl-premium-shell wl-scope" style={{
                flex: 1,
                display: "flex",
                overflow: "hidden",
                background: T.bg,
                height: "100%",
                minHeight: 0,
                fontSize: 13,
                position: "relative",
                padding: isMobile ? 0 : 12,
                gap: isMobile ? 0 : 12,
            }}>

                {/* ── MOBILE OVERLAY BACKDROP ───────────────────────── */}
                {isMobile && (
                    <div
                        onClick={() => setSidebarOpen(false)}
                        className="wl-mobile-backdrop"
                        style={{
                            position: "fixed", inset: 0, zIndex: 150,
                            background: dark ? "rgba(2,6,23,0.58)" : "rgba(15,23,42,0.30)",
                            opacity: sidebarOpen ? 1 : 0,
                            pointerEvents: sidebarOpen ? "auto" : "none",
                            transition: "opacity 0.24s ease",
                        }}
                    />
                )}

                {/* ══ SIDEBAR ═══════════════════════════════════════════ */}
                <div className={isMobile ? "wl-mobile-sidebar-shell" : undefined} style={{
                    width: isMobile ? "min(86vw, 340px)" : (sidebarOpen ? 248 : 0),
                    maxWidth: isMobile ? 340 : 248,
                    flexShrink: 0,
                    background: T.chromeBg ?? T.surface,
                    border: `1px solid ${T.chromeBorder ?? T.border}`,
                    borderRadius: isMobile ? 0 : 14,
                    display: "flex",
                    flexDirection: "column",
                    overflow: "hidden",
                    transition: isMobile
                        ? "transform 0.28s cubic-bezier(0.22,1,0.36,1)"
                        : "width 0.22s cubic-bezier(0.4,0,0.2,1), margin-right 0.22s cubic-bezier(0.4,0,0.2,1), opacity 0.18s ease",
                    boxShadow: isMobile ? "none" : (T.shadowMd ?? (dark ? "0 8px 20px rgba(0,0,0,0.28)" : "0 1px 2px rgba(15,23,42,0.03), 0 8px 20px rgba(15,23,42,0.04)")),

                    ...(isMobile ? {
                        position: "fixed",
                        top: 0,
                        left: 0,

                        // 🔥 KEY FIX: stop above the bottom action bar (~60px) so
                        //    the "New Watchlist" footer is never hidden behind it.
                        //    Falls back gracefully on older Safari via the -webkit-fill-available chain.
                        height: "calc(100dvh - 60px - env(safe-area-inset-bottom, 0px))",
                        bottom: "auto",

                        zIndex: 200,
                        width: "min(86vw, 340px)",
                        maxWidth: 340,
                        willChange: "transform",
                        transform: sidebarOpen ? "translate3d(0,0,0)" : "translate3d(-104%,0,0)",
                        pointerEvents: sidebarOpen ? "auto" : "none",
                        boxShadow: sidebarOpen
                            ? (dark ? "18px 0 46px rgba(2,6,23,0.50)" : "18px 0 42px rgba(15,23,42,0.18)")
                            : "none"
                    } : {
                        // Collapsed: take the 12px flex gap and the 1px border with it (no ghost sliver)
                        marginRight: sidebarOpen ? 0 : -12,
                        borderWidth: sidebarOpen ? 1 : 0,
                        opacity: sidebarOpen ? 1 : 0,
                        pointerEvents: sidebarOpen ? "auto" : "none",
                    }),

                }}>

                    {/* HEADER */}
                    <div style={{
                        flexShrink: 0,
                        padding: isMobile ? "14px 14px 13px" : "16px 14px 12px",
                        borderBottom: `1px solid ${sc.border}`,
                        background: isMobile ? sc.bgAlt : "transparent"
                    }}>
                        <div style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            marginBottom: isMobile ? 12 : 10,
                        }}>
                            <span style={{
                                fontSize: 11,
                                fontWeight: 600,
                                color: sc.textMuted,
                                textTransform: "uppercase",
                                letterSpacing: "0.16em"
                            }}>
                                Watchlists
                            </span>

                            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                <span style={{
                                    fontSize: 11,
                                    fontWeight: 600,
                                    color: atWatchlistLimit ? "#fb7185" : sc.textMuted,
                                    opacity: 0.9,
                                    fontFamily: FM, fontVariantNumeric: "tabular-nums",
                                    padding: isMobile ? "4px 8px" : 0,
                                    borderRadius: isMobile ? 999 : 0,
                                    border: isMobile ? `1px solid ${sc.border}` : "none",
                                    background: isMobile ? sc.hover : "transparent"
                                }}>
                                    {watchlists.length}/{MAX_WATCHLISTS}
                                </span>

                                {isMobile && (
                                    <button onClick={() => setSidebarOpen(false)} aria-label="Close watchlists"
                                        style={{
                                            background: sc.hover,
                                            border: `1px solid ${sc.border}`,
                                            borderRadius: 10,
                                            width: 34,
                                            height: 34,
                                            color: sc.text,
                                            display: "flex", alignItems: "center", justifyContent: "center", padding: 0,
                                        }}>
                                        <WlSvg size={13} sw={2.2}>{WL_ICON.close}</WlSvg>
                                    </button>
                                )}
                            </div>
                        </div>

                        {/* Add Watchlist — opens an inline composer right where the user is looking */}
                        {!isMobile && (wlComposerOpen ? (
                            <div style={{ marginTop: 2 }}>
                                <div style={{
                                    display: "flex", alignItems: "center", gap: 6, padding: "3px 3px 3px 11px",
                                    borderRadius: 10, background: "rgba(255,255,255,0.05)",
                                    border: `1px solid ${wlError ? "#fb7185" : `${T.accent}90`}`,
                                    boxShadow: `0 0 0 3px ${wlError ? "#fb718522" : `${T.accent}22`}`,
                                    transition: "border-color 0.16s ease, box-shadow 0.16s ease",
                                }}>
                                    <input
                                        ref={newWlInputRef}
                                        autoFocus
                                        value={newWlName}
                                        onChange={e => { setNewWlName(e.target.value); setWlError(""); }}
                                        onKeyDown={e => {
                                            if (e.key === "Enter") createWatchlist();
                                            if (e.key === "Escape") { setWlComposerOpen(false); setNewWlName(""); setWlError(""); }
                                        }}
                                        onBlur={() => { if (!newWlName.trim() && !creatingWl) { setWlComposerOpen(false); setWlError(""); } }}
                                        placeholder="Name your watchlist"
                                        aria-label="New watchlist name"
                                        style={{
                                            flex: 1, minWidth: 0, background: "transparent", border: "none", outline: "none",
                                            color: sc.text, fontSize: 12, padding: "6px 0",
                                            fontFamily: FS,
                                        }}
                                    />
                                    <button
                                        onMouseDown={e => e.preventDefault()}
                                        onClick={createWatchlist}
                                        disabled={!newWlName.trim() || creatingWl}
                                        style={{
                                            height: 28, padding: "0 12px", borderRadius: 6, border: "none", flexShrink: 0,
                                            background: T.accent, color: "#fff", fontSize: 11, fontWeight: 600, letterSpacing: "0.02em",
                                            cursor: !newWlName.trim() || creatingWl ? "not-allowed" : "pointer",
                                            opacity: !newWlName.trim() || creatingWl ? 0.45 : 1,
                                            transition: "opacity 0.15s ease",
                                            fontFamily: FS,
                                        }}
                                    >{creatingWl ? "…" : "Create"}</button>
                                </div>
                                <div style={{ marginTop: 6, paddingLeft: 2, fontSize: 11, color: wlError ? "#fb7185" : sc.textMuted, fontFamily: FS }}>
                                    {wlError || "Enter to create · Esc to cancel"}
                                </div>
                            </div>
                        ) : (
                            <button
                                onClick={() => setWlComposerOpen(true)}
                                disabled={atWatchlistLimit}
                                style={{
                                    display: "flex", alignItems: "center", justifyContent: "center", gap: 7,
                                    width: "100%", height: 34, padding: "0 10px", marginTop: 2,
                                    borderRadius: 10, border: `1px dashed ${sc.border}`,
                                    background: "transparent", color: atWatchlistLimit ? sc.textMuted : sc.text,
                                    fontSize: 12, fontWeight: 600, cursor: atWatchlistLimit ? "not-allowed" : "pointer",
                                    opacity: atWatchlistLimit ? 0.45 : 1,
                                    fontFamily: FS,
                                    transition: "background 0.14s ease, border-color 0.14s ease",
                                }}
                                onMouseEnter={e => { if (!atWatchlistLimit) { e.currentTarget.style.background = sc.hover; e.currentTarget.style.borderColor = `${T.accent}80`; } }}
                                onMouseLeave={e => { e.currentTarget.style.background = "transparent"; e.currentTarget.style.borderColor = sc.border; }}
                            >
                                <WlSvg size={13} sw={2.2}>{WL_ICON.plus}</WlSvg> {atWatchlistLimit ? "Watchlist limit reached" : "New watchlist"}
                            </button>
                        ))}

                        {/* Add-ticker search — mobile only; desktop uses the "+ Add Stocks" button in the toolbar */}
                        {isMobile && (
                            <TickerSearch
                                value={addTicker}
                                onChange={v => { setAddTicker(v); setAddCompanyName(""); setAddError(""); setAddNotice(""); }}
                                onSelect={(t, name) => { setAddTicker(t); setAddCompanyName(name || ""); setAddError(""); }}
                                onSubmit={addStock}
                                addError={addError}
                                T={T}
                                compact
                                isMobile={isMobile}
                                token={token}
                                chromeMode
                            />
                        )}
                        {isMobile && (
                            <div aria-live="polite" style={{ marginTop: 7, fontSize: 11, lineHeight: 1.45, fontFamily: FS, overflowWrap: "anywhere", maxHeight: 96, overflowY: "auto" }}>
                                {addNotice && <div style={{ color: sc.text }}>{addNotice}</div>}
                                {addError && <div style={{ color: "#fb7185" }}>{addError}</div>}
                                {!addNotice && !addError && <div style={{ color: sc.textMuted }}>Add several at once: RELIANCE, TCS, INFY</div>}
                            </div>
                        )}
                    </div>

                    {/* LIST */}
                    <div
                        ref={sidebarScrollRef}
                        className="wl-sidebar-scroll"
                        style={{
                            flex: 1,
                            minHeight: 0,
                            overflowY: "auto",
                            overflowX: "hidden",

                            // 🔥 IMPORTANT FIX
                            padding: isMobile ? "10px 0 92px" : "6px 0 10px",

                            WebkitOverflowScrolling: "touch"
                        }}
                    >
                        {displayWatchlists.map((w) => {
                            const isActive = w.id === activeWl;
                            const isRenaming = renamingId === w.id;
                            const isDragging = dragWlId === w.id;

                            return (
                                <div key={w.id}
                                    ref={el => { wlItemRefs.current[w.id] = el; }}
                                    className={`wl-sidebar-item${isDragging ? " wl-dragging" : ""}`}
                                    onClick={() => {
                                        if (justDraggedRef.current) return;
                                        if (isRenaming) return;
                                        setActiveWl(w.id);
                                        if (isMobile) setSidebarOpen(false);
                                    }}
                                    onMouseEnter={e => { if (!isActive && !isDragging) e.currentTarget.style.background = sc.hover; }}
                                    onMouseLeave={e => { if (!isActive && !isDragging) e.currentTarget.style.background = isMobile ? sc.bgAlt : "transparent"; }}
                                    style={{
                                        margin: isMobile ? "0 10px 6px" : "1px 8px",
                                        padding: isMobile ? "12px 12px" : "8px 8px 8px 6px",
                                        borderRadius: isMobile ? 12 : 9,
                                        cursor: isDragging ? "grabbing" : "pointer",
                                        position: "relative",
                                        zIndex: isDragging ? 5 : "auto",

                                        background: isActive
                                            ? sc.activeBg
                                            : (isMobile ? sc.bgAlt : "transparent"),

                                        border: `1px solid ${isActive ? sc.activeBorder : (isMobile ? sc.border : "transparent")}`,
                                        // Active accent is an inset bar. It used to be `borderLeft`, but the `border`
                                        // shorthand that followed silently overrode it, so the green bar never showed.
                                        boxShadow: isDragging
                                            ? "0 14px 28px rgba(2,6,23,0.4)"
                                            : [isActive ? `inset 3px 0 0 #60a5fa` : null, isMobile && isActive ? "0 10px 22px rgba(2,6,23,0.16)" : null].filter(Boolean).join(", ") || "none",
                                        transition: isDragging ? "none" : "background 0.12s ease, border-color 0.12s ease"
                                    }}
                                >
                                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                                        {/* Drag handle — press and drag to reorder */}
                                        <span
                                            className="wl-drag-handle"
                                            title="Drag to reorder"
                                            onPointerDown={e => handleWlDragStart(e, w.id)}
                                            onClick={e => e.stopPropagation()}
                                            style={{
                                                flexShrink: 0,
                                                cursor: "grab",
                                                color: sc.textMuted,
                                                fontSize: isMobile ? 15 : 13,
                                                lineHeight: 1,
                                                width: isMobile ? undefined : 20,
                                                padding: isMobile ? "6px 4px" : 0,
                                                display: "flex",
                                                alignItems: "center",
                                                justifyContent: "center",
                                                userSelect: "none",
                                            }}
                                        >
                                            <WlSvg size={14} sw={0} fill="currentColor">{WL_ICON.grip}</WlSvg>
                                        </span>

                                        {!isRenaming && (
                                            <span className="wl-item-icon" style={{ flexShrink: 0, display: "flex", alignItems: "center", width: 20, justifyContent: "center", opacity: isActive ? 1 : 0.6 }}>
                                                <WlIcon active={isActive} color={isActive ? "#60a5fa" : sc.textMuted} />
                                            </span>
                                        )}

                                        {isRenaming ? (
                                            <>
                                                <input
                                                    autoFocus
                                                    value={renameVal}
                                                    onChange={e => setRenameVal(e.target.value)}
                                                    onClick={e => e.stopPropagation()}
                                                    enterKeyHint="done"
                                                    inputMode="text"
                                                    onKeyDown={e => {
                                                        if (e.key === "Enter") renameWatchlist(w.id);
                                                        if (e.key === "Escape") setRenamingId(null);
                                                    }}
                                                    onBlur={() => renameWatchlist(w.id)}
                                                    style={{
                                                        flex: 1,
                                                        minWidth: 0,
                                                        fontSize: isMobile ? 13 : 13,
                                                        fontWeight: 600,
                                                        color: sc.text,
                                                        background: "rgba(255,255,255,0.07)",
                                                        border: `1px solid #60a5fa80`,
                                                        borderRadius: 6,
                                                        padding: isMobile ? "5px 7px" : "2px 6px",
                                                        outline: "none",
                                                        fontFamily: FS,
                                                    }}
                                                />
                                                {/* Confirm — explicit tap target so mobile (no hardware Enter key) can finish editing */}
                                                <button
                                                    title="Save"
                                                    onClick={e => e.stopPropagation()}
                                                    onMouseDown={e => { e.preventDefault(); e.stopPropagation(); renameWatchlist(w.id); }}
                                                    onTouchStart={e => { e.preventDefault(); e.stopPropagation(); renameWatchlist(w.id); }}
                                                    style={{
                                                        flexShrink: 0,
                                                        background: "none",
                                                        border: "none",
                                                        cursor: "pointer",
                                                        color: "#60a5fa",
                                                        fontSize: isMobile ? 15 : 13,
                                                        fontWeight: 600,
                                                        padding: isMobile ? "4px 6px" : "2px 4px",
                                                        borderRadius: 6,
                                                        lineHeight: 1,
                                                        display: "flex",
                                                        alignItems: "center",
                                                        justifyContent: "center",
                                                    }}
                                                >
                                                    <WlSvg size={13} sw={2.4}>{WL_ICON.check}</WlSvg>
                                                </button>
                                                {/* Cancel */}
                                                <button
                                                    title="Cancel"
                                                    onClick={e => e.stopPropagation()}
                                                    onMouseDown={e => { e.preventDefault(); e.stopPropagation(); setRenamingId(null); }}
                                                    onTouchStart={e => { e.preventDefault(); e.stopPropagation(); setRenamingId(null); }}
                                                    style={{
                                                        flexShrink: 0,
                                                        background: "none",
                                                        border: "none",
                                                        cursor: "pointer",
                                                        color: sc.textMuted,
                                                        fontSize: isMobile ? 13 : 12,
                                                        padding: isMobile ? "4px 6px" : "2px 4px",
                                                        borderRadius: 6,
                                                        lineHeight: 1,
                                                        display: "flex",
                                                        alignItems: "center",
                                                        justifyContent: "center",
                                                    }}
                                                >
                                                    <WlSvg size={12} sw={2.2}>{WL_ICON.close}</WlSvg>
                                                </button>
                                            </>
                                        ) : (
                                            <span
                                                onDoubleClick={e => {
                                                    if (isMobile) return;
                                                    e.stopPropagation();
                                                    setRenamingId(w.id); setRenameVal(w.name);
                                                }}
                                                style={{
                                                    flex: 1,
                                                    minWidth: 0,
                                                    display: "flex",
                                                    flexDirection: "column",
                                                    gap: isMobile ? 2 : 1,
                                                }}>
                                                <span style={{
                                                    fontSize: isMobile ? 13 : 13,
                                                    letterSpacing: "0.01em",
                                                    color: isActive ? sc.activeText : sc.textMuted,
                                                    fontWeight: isActive ? 600 : 500,
                                                    overflow: "hidden",
                                                    textOverflow: "ellipsis",
                                                    whiteSpace: "nowrap",
                                                }}>
                                                    {w.name}
                                                </span>
                                                {w.stock_count != null && (
                                                    <span style={{
                                                        fontSize: 11,
                                                        color: sc.textMuted,
                                                        fontFamily: FS, fontVariantNumeric: "tabular-nums",
                                                    }}>
                                                        {w.stock_count} {w.stock_count === 1 ? "stock" : "stocks"}
                                                    </span>
                                                )}
                                            </span>
                                        )}

                                        {!isRenaming && (
                                            <>
                                                {/* Rename button — hover-reveal on desktop, always visible on mobile */}
                                                <button
                                                    className="wl-item-actions"
                                                    title="Rename watchlist"
                                                    aria-label="Rename watchlist"
                                                    onClick={e => { e.stopPropagation(); setRenamingId(w.id); setRenameVal(w.name); }}
                                                    style={{
                                                        opacity: isMobile ? 0.45 : 0,
                                                        transition: "opacity 0.15s",
                                                        flexShrink: 0,
                                                        background: "none",
                                                        border: "none",
                                                        cursor: "pointer",
                                                        color: sc.textMuted,
                                                        fontSize: isMobile ? 13 : 11,
                                                        padding: isMobile ? "4px 6px" : "2px 4px",
                                                        borderRadius: 6,
                                                        lineHeight: 1,
                                                        display: "flex",
                                                        alignItems: "center",
                                                        justifyContent: "center",
                                                    }}
                                                    onMouseEnter={e => { e.currentTarget.style.color = "#60a5fa"; e.currentTarget.style.opacity = "1"; }}
                                                    onMouseLeave={e => { e.currentTarget.style.color = sc.textMuted; e.currentTarget.style.opacity = isMobile ? "0.45" : "0"; }}
                                                >
                                                    <WlSvg size={12} sw={2}>{WL_ICON.pencil}</WlSvg>
                                                </button>

                                                {/* Delete button — hover-reveal on desktop, always visible on mobile */}
                                                <button
                                                    className="wl-item-actions"
                                                    title="Delete watchlist"
                                                    aria-label="Delete watchlist"
                                                    onClick={e => { e.stopPropagation(); deleteWatchlist(w.id); }}
                                                    style={{
                                                        opacity: isMobile ? 0.45 : 0,
                                                        transition: "opacity 0.15s",
                                                        flexShrink: 0,
                                                        background: "none",
                                                        border: "none",
                                                        cursor: "pointer",
                                                        color: sc.textMuted,
                                                        fontSize: isMobile ? 13 : 12,
                                                        padding: isMobile ? "4px 6px" : "2px 4px",
                                                        borderRadius: 6,
                                                        lineHeight: 1,
                                                        display: "flex",
                                                        alignItems: "center",
                                                        justifyContent: "center",
                                                    }}
                                                    onMouseEnter={e => { e.currentTarget.style.color = "#fb7185"; e.currentTarget.style.opacity = "1"; }}
                                                    onMouseLeave={e => { e.currentTarget.style.color = sc.textMuted; e.currentTarget.style.opacity = isMobile ? "0.45" : "0"; }}
                                                >
                                                    <WlSvg size={12} sw={2.2}>{WL_ICON.close}</WlSvg>
                                                </button>
                                            </>
                                        )}
                                    </div>
                                </div>
                            );
                        })}
                    </div>

                    {/* FOOTER — mobile only. Desktop creates watchlists inline from the header button. */}
                    {isMobile && (
                    <div style={{
                        flexShrink: 0,
                        position: "sticky",
                        bottom: 0,
                        zIndex: 20,
                        background: isMobile ? sc.bgAlt : sc.bg,
                        borderTop: `1px solid ${sc.border}`,

                        // 🔥 CRITICAL SAFE AREA FIX
                        padding: isMobile
                            ? "12px 12px calc(16px + env(safe-area-inset-bottom))"
                            : "10px",

                        boxShadow: isMobile
                            ? (dark ? "0 -10px 28px rgba(2,6,23,0.28)" : "0 -8px 24px rgba(15,23,42,0.10)")
                            : "none"
                    }}>
                        {isMobile && (
                            <div style={{
                                fontSize: 11,
                                fontWeight: 600,
                                color: sc.textMuted,
                                textTransform: "uppercase",
                                letterSpacing: "0.16em",
                                marginBottom: 8,
                                opacity: 0.85,
                            }}>
                                Create Collection
                            </div>
                        )}
                        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                            <input
                                ref={newWlInputRef}
                                value={newWlName}
                                onChange={e => { setNewWlName(e.target.value); setWlError(""); }}
                                onKeyDown={e => { if (e.key === "Enter") createWatchlist(); }}
                                placeholder={atWatchlistLimit ? "Limit reached" : "New watchlist"}
                                disabled={atWatchlistLimit}
                                style={{
                                    flex: 1,
                                    padding: isMobile ? "12px 13px" : "8px 10px",
                                    borderRadius: isMobile ? 10 : 6,
                                    border: `1px solid ${wlError ? "#fb7185" : sc.border}`,
                                    background: "rgba(255,255,255,0.05)",
                                    color: atWatchlistLimit ? sc.textMuted : sc.text,
                                    opacity: atWatchlistLimit ? 0.45 : 1,
                                    outline: "none",
                                    fontFamily: FS,
                                    fontSize: isMobile ? 15 : 12,
                                    transition: "border-color 0.16s ease, box-shadow 0.16s ease",
                                }}
                                onFocus={e => {
                                    e.currentTarget.style.borderColor = wlError ? "#fb7185" : `${T.accent}90`;
                                    e.currentTarget.style.boxShadow = `0 0 0 3px ${T.accent}25`;
                                }}
                                onBlur={e => {
                                    e.currentTarget.style.borderColor = wlError ? "#fb7185" : sc.border;
                                    e.currentTarget.style.boxShadow = "none";
                                }}
                            />

                            <button onClick={createWatchlist}
                                disabled={!newWlName.trim() || creatingWl || atWatchlistLimit}
                                style={{
                                    width: isMobile ? 44 : 34,
                                    height: isMobile ? 44 : 34,
                                    display: "flex",
                                    alignItems: "center",
                                    justifyContent: "center",
                                    background: newWlName.trim() && !creatingWl && !atWatchlistLimit ? T.accent : "transparent",
                                    color: newWlName.trim() && !creatingWl && !atWatchlistLimit ? "#ffffff" : sc.textMuted,
                                    border: `1px solid ${newWlName.trim() && !creatingWl && !atWatchlistLimit ? T.accent : sc.border}`,
                                    borderRadius: isMobile ? 10 : 6,
                                    fontWeight: 600,
                                    cursor: !newWlName.trim() || creatingWl || atWatchlistLimit ? "not-allowed" : "pointer",
                                    opacity: !newWlName.trim() || creatingWl || atWatchlistLimit ? 0.45 : 1,
                                    transition: "background 0.16s ease, opacity 0.16s ease, border-color 0.16s ease",
                                }}>
                                <WlSvg size={15} sw={2.2}>{WL_ICON.plus}</WlSvg>
                            </button>
                        </div>
                        {wlError && (
                            <div style={{ marginTop: 7, fontSize: 11, color: "#fb7185", fontFamily: FS }}>
                                {wlError}
                            </div>
                        )}
                    </div>
                    )}
                </div>


                {/* ══ MAIN AREA ═════════════════════════════════════════ */}
                <div style={{
                    flex: 1,
                    display: "flex",
                    flexDirection: "column",

                    minWidth: 0,
                    minHeight: 0,
                    overflow: "hidden",
                    borderRadius: isMobile ? 0 : 14,
                    border: isMobile ? "none" : `1px solid ${T.border}`,
                    background: isMobile ? "transparent" : T.card,
                    boxShadow: isMobile ? "none" : (dark ? "0 8px 20px rgba(0,0,0,0.28)" : "0 1px 2px rgba(15,23,42,0.03), 0 8px 20px rgba(15,23,42,0.04)"),
                }}>
                    {/* ── TOOLBAR ─────────────────────────────────────────── */}
                    <div ref={setToolbarEl} style={{
                        flexShrink: 0,
                        minHeight: isMobile ? 56 : 60,
                        background: isMobile ? T.surface : "transparent",
                        borderBottom: `1px solid ${isMobile ? T.border : (dark ? "rgba(148,163,184,0.10)" : "rgba(148,163,184,0.14)")}`,
                        display: "flex",
                        alignItems: "center",
                        gap: isMobile ? 8 : 8,
                        padding: isMobile ? "8px 10px" : "10px 16px",
                    }}>

                        {/* Sidebar toggle */}
                        <button className="wl-toolbar-btn" onClick={() => setSidebarOpen(o => !o)}
                            aria-label={sidebarOpen ? "Hide watchlists" : "Show watchlists"}
                            aria-expanded={sidebarOpen}
                            style={{
                                width: isMobile ? 38 : 32,
                                height: isMobile ? 38 : 32,
                                padding: 0,
                                background: sidebarOpen && isMobile ? `${T.accent}12` : "transparent",
                                border: `1px solid ${sidebarOpen && isMobile ? `${T.accent}55` : T.border}`,
                                borderRadius: 8,
                                cursor: "pointer",
                                color: sidebarOpen && isMobile ? T.green : (sidebarOpen ? T.text : T.subtext),
                                flexShrink: 0,
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "center",
                                transition: "background 0.16s ease, border-color 0.16s ease, color 0.16s ease, transform 0.16s ease",
                            }}
                            title={sidebarOpen ? "Hide sidebar" : "Show sidebar"}>
                            <WlSvg size={16}>{WL_ICON.panelLeft}</WlSvg>
                        </button>

                        {/* Watchlist name + count */}
                        {activeWl && (
                            <div style={{ display: "flex", flexDirection: isMobile ? "column" : "row", alignItems: isMobile ? "flex-start" : "center", gap: isMobile ? 1 : 9, minWidth: 0, flex: isMobile ? 1 : "0 0 auto", marginLeft: isMobile ? 0 : 4 }}>
                                <span style={{ maxWidth: "100%",
                                    fontSize: isMobile ? 15 : 17, fontWeight: 600, color: T.text, fontFamily: FS,
                                    whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
                                    ...(isMobile ? null : { maxWidth: barW < 980 ? 180 : 280 }), letterSpacing: "-0.015em",
                                }}>{activeWlName}</span>
                                {totalCount > 0 && isMobile && (
                                    <span style={{ fontSize: 11.5, color: T.subtext, fontFamily: FS, fontVariantNumeric: "tabular-nums" }}>
                                        {totalCount} {totalCount === 1 ? "stock" : "stocks"}
                                    </span>
                                )}
                                {totalCount > 0 && !isMobile && (
                                    <span style={{
                                        display: "inline-flex", alignItems: "center", height: 22, padding: "0 8px", borderRadius: 6, flexShrink: 0,
                                        fontSize: 11.5, fontWeight: 500, color: T.subtext, fontFamily: FM, fontVariantNumeric: "tabular-nums",
                                        background: T.mutedFill ?? (dark ? "rgba(255,255,255,0.05)" : "rgba(15,23,42,0.04)"),
                                    }}>{totalCount} {totalCount === 1 ? "stock" : "stocks"}</span>
                                )}
                            </div>
                        )}

                        {/* Spacer — on phones the title itself takes the free space */}
                        {!isMobile && <div style={{ flex: 1 }} />}

                        {/* Actions */}
                        {activeWl && (
                            <>
                                {/* Find in list — desktop/tablet */}
                                {!isMobile && barW >= 800 && (
                                    <label className="wl-search" style={{
                                        display: "flex", alignItems: "center", gap: 7, height: 32, flexShrink: 1, minWidth: 110,
                                        width: barW >= 1060 ? 220 : 160, marginRight: 4, padding: "0 8px 0 10px", borderRadius: 8,
                                        border: `1px solid ${T.border}`, background: "transparent", color: T.subtext, cursor: "text",
                                        transition: "border-color 0.15s ease, box-shadow 0.15s ease",
                                    }}>
                                        <WlSvg size={13}>{WL_ICON.search}</WlSvg>
                                        <input
                                            value={listQuery}
                                            onChange={e => setListQuery(e.target.value)}
                                            onKeyDown={e => { if (e.key === "Escape") { setListQuery(""); e.currentTarget.blur(); } }}
                                            placeholder="Find in list"
                                            aria-label="Find a stock in this watchlist"
                                            style={{ flex: 1, minWidth: 0, border: "none", outline: "none", background: "transparent", color: T.text, fontSize: 12.5, fontFamily: FS, padding: 0 }}
                                        />
                                        {listQuery && (
                                            <button onClick={() => setListQuery("")} aria-label="Clear search"
                                                style={{ width: 18, height: 18, padding: 0, border: "none", borderRadius: 5, background: "transparent", color: T.subtext, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>
                                                <WlSvg size={10} sw={2.4}>{WL_ICON.close}</WlSvg>
                                            </button>
                                        )}
                                    </label>
                                )}
                                {/* Filter */}
                                <div style={{ position: "relative" }} ref={filterRef}>
                                    <button className="wl-ctl" onClick={() => setFilterOpen(o => !o)}
                                        aria-haspopup="dialog" aria-expanded={filterOpen}
                                        style={ctlBtn({
                                            padding: isMobile ? (panelFilterCount > 0 ? "0 8px 0 10px" : 0) : "0 12px", minWidth: isMobile ? 38 : undefined, height: isMobile ? 38 : 32,
                                            background: panelFilterCount > 0 ? `${T.green}10` : "transparent",
                                            border: `1px solid ${panelFilterCount > 0 ? `${T.green}50` : T.border}`,
                                            color: panelFilterCount > 0 ? T.green : T.text,
                                        })}>
                                        <WlSvg size={14}>{WL_ICON.filter}</WlSvg>
                                        {!isMobile && "Filter"}
                                        {panelFilterCount > 0 && (
                                            <span style={{
                                                minWidth: 18, height: 18, padding: "0 5px", borderRadius: 10, display: "inline-flex",
                                                alignItems: "center", justifyContent: "center", fontSize: 11, fontWeight: 600,
                                                fontFamily: FM, background: T.green, color: "#fff",
                                            }}>{panelFilterCount}</span>
                                        )}
                                    </button>

                                    <FilterPanel
                                        filters={filterDraft}
                                        T={T}
                                        onChange={(k, v) => setFilterDraft(p => ({ ...p, [k]: v }))}
                                        onApply={() => { setFiltersApplied({ ...filterDraft }); setFilterOpen(false); }}
                                        onClear={() => { setFilterDraft({}); setFiltersApplied({}); setFilterOpen(false); }}
                                        visible={filterOpen}
                                        isMobile={isMobile}
                                    />
                                </div>

                                {/* Starred only */}
                                <button
                                    className="wl-ctl"
                                    onClick={() => setShowStarredOnly(v => !v)}
                                    aria-pressed={showStarredOnly}
                                    title="Show starred stocks only"
                                    style={ctlBtn({
                                        padding: isMobile ? 0 : (barW >= 940 ? "0 12px" : 0), width: isMobile ? 38 : barW < 940 ? 32 : undefined, height: isMobile ? 38 : 32,
                                        background: showStarredOnly ? `${starTone}12` : "transparent",
                                        border: `1px solid ${showStarredOnly ? `${starTone}55` : T.border}`,
                                        color: showStarredOnly ? starTone : T.text,
                                    })}
                                >
                                    <WlSvg size={14} sw={1.7} fill={showStarredOnly ? "currentColor" : "none"}>{WL_ICON.star}</WlSvg>
                                    {isMobile ? null : (barW >= 940 ? "Starred" : null)}
                                </button>

                                {/* Refresh */}
                                <button className="wl-ctl" onClick={refreshPrices}
                                    disabled={priceLoading || !rows.length}
                                    title="Refresh prices" aria-label="Refresh prices"
                                    style={ctlBtn({ width: isMobile ? 38 : 32, height: isMobile ? 38 : 32, padding: 0, color: T.subtext })}>
                                    <WlSvg size={14} className={priceLoading ? "wl-spin" : undefined}>{WL_ICON.refresh}</WlSvg>
                                </button>

                                {/* Export — desktop only */}
                                {!isMobile && (
                                    <button className="wl-ctl" onClick={exportCSV}
                                        disabled={!rows.length}
                                        title="Export CSV" aria-label="Export CSV"
                                        style={ctlBtn({ width: 32, padding: 0, color: T.subtext })}>
                                        <WlSvg size={14}>{WL_ICON.download}</WlSvg>
                                    </button>
                                )}

                                {/* Side panels — one segmented control (DESKTOP ONLY; moved to bottom bar on mobile) */}
                                {!isMobile && (
                                    <>
                                        <div aria-hidden="true" style={{ width: 1, height: 20, background: T.border, flexShrink: 0, margin: "0 2px" }} />
                                        <div role="group" aria-label="Side panels" style={{
                                            display: "inline-flex", alignItems: "center", gap: 2, padding: 2, height: 32, flexShrink: 0,
                                            borderRadius: 8, border: `1px solid ${T.border}`,
                                            background: dark ? "rgba(255,255,255,0.04)" : "rgba(15,23,42,0.035)",
                                        }}>
                                            <button className="wl-ctl" onClick={() => { if (isTablet) setEarningsOpen(false); setFeedOpen(o => !o); }} aria-pressed={feedOpen}
                                                title="Announcements" aria-label="Announcements"
                                                style={ctlBtn({
                                                    height: 26, padding: barW >= 1120 ? "0 10px" : "0 8px", borderRadius: 6, fontSize: 12,
                                                    background: feedOpen ? T.accentFill : "transparent",
                                                    border: `1px solid ${feedOpen ? `${T.accent}66` : "transparent"}`,
                                                    color: feedOpen ? T.accent : T.subtext,
                                                })}>
                                                <WlSvg size={14}>{WL_ICON.bell}</WlSvg>
                                                {barW >= 1120 && "Announcements"}
                                            </button>
                                            <button className="wl-ctl" onClick={() => { if (isTablet) setFeedOpen(false); setEarningsOpen(o => !o); }} aria-pressed={earningsOpen}
                                                title="Earnings calendar" aria-label="Earnings calendar"
                                                style={ctlBtn({
                                                    height: 26, padding: barW >= 1120 ? "0 10px" : "0 8px", borderRadius: 6, fontSize: 12,
                                                    background: earningsOpen ? (T.goldFill ?? T.amberFill) : "transparent",
                                                    border: `1px solid ${earningsOpen ? `${T.gold ?? T.amber}66` : "transparent"}`,
                                                    color: earningsOpen ? (T.gold ?? T.amber) : T.subtext,
                                                })}>
                                                <WlSvg size={14}>{WL_ICON.calendar}</WlSvg>
                                                {barW >= 1120 && "Earnings"}
                                            </button>
                                        </div>
                                    </>
                                )}

                                {/* Add Stocks — desktop only, dedicated button (mobile uses sidebar search) */}
                                {!isMobile && (
                                    <div style={{ position: "relative" }} ref={addStocksRef}>
                                        <button className="wl-add-stocks-btn" onClick={() => setAddStocksOpen(o => !o)}
                                            aria-haspopup="dialog" aria-expanded={addStocksOpen}
                                            style={{
                                                display: "flex", alignItems: "center", gap: 7, whiteSpace: "nowrap", flexShrink: 0,
                                                height: 32, padding: "0 14px 0 8px",
                                                backgroundColor: T.accent,
                                                backgroundImage: "linear-gradient(180deg, rgba(255,255,255,0.16) 0%, rgba(255,255,255,0) 60%)",
                                                border: `1px solid ${T.accent}`,
                                                borderRadius: 8,
                                                color: "#ffffff",
                                                fontSize: 12.5,
                                                fontWeight: 600,
                                                letterSpacing: "0.01em",
                                                cursor: "pointer",
                                                fontFamily: FS,
                                                boxShadow: `inset 0 1px 0 rgba(255,255,255,0.18), 0 6px 16px -8px ${T.accent}`,
                                                transition: "transform 0.14s ease, filter 0.14s ease, box-shadow 0.14s ease",
                                            }}>
                                            <span style={{
                                                display: "flex", alignItems: "center", justifyContent: "center",
                                                width: 18, height: 18, borderRadius: 5, background: "rgba(255,255,255,0.18)",
                                            }}><WlSvg size={12} sw={2.4}>{WL_ICON.plus}</WlSvg></span>
                                            Add Stocks
                                        </button>

                                        {addStocksOpen && (
                                            <div style={{
                                                position: "absolute", top: "calc(100% + 8px)", right: 0, zIndex: 400,
                                                background: T.surface, border: `1px solid ${T.border}`, borderRadius: 12,
                                                width: 320, padding: 14,
                                                boxShadow: dark ? "0 18px 44px rgba(0,0,0,0.4)" : "0 18px 44px rgba(15,23,42,0.14)",
                                            }}>
                                                <div style={{
                                                    fontSize: 11, fontWeight: 600, color: T.muted, textTransform: "uppercase",
                                                    letterSpacing: "0.09em", marginBottom: 10,
                                                    fontFamily: FS,
                                                }}>
                                                    Add to {activeWlName || "watchlist"}
                                                </div>
                                                <TickerSearch
                                                    value={addTicker}
                                                    onChange={v => { setAddTicker(v); setAddCompanyName(""); setAddError(""); setAddNotice(""); }}
                                                    onSelect={(t, name) => { setAddTicker(t); setAddCompanyName(name || ""); setAddError(""); }}
                                                    onSubmit={addStock}
                                                    addError={addError}
                                                    T={T}
                                                    compact
                                                    token={token}
                                                />
                                                <div aria-live="polite" style={{ marginTop: 8, fontSize: 11.5, lineHeight: 1.45, fontFamily: FS, overflowWrap: "anywhere", maxHeight: 140, overflowY: "auto" }}>
                                                    {addNotice && <div style={{ color: T.text }}>{addNotice}</div>}
                                                    {addError && <div style={{ color: "#dc2626" }}>{addError}</div>}
                                                    {!addNotice && !addError && <div style={{ color: T.subtext }}>Add several at once: RELIANCE, TCS, INFY, then Enter</div>}
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                )}
                            </>
                        )}
                    </div>

                    {/* ── CONTENT ──────────────────────────────────────────── */}
                    {!activeWl ? (
                        <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", flexDirection: "column", gap: 12 }}>
                            <div style={{
                                width: 48, height: 48, borderRadius: 14, background: T.mutedFill ?? T.hover,
                                display: "flex", alignItems: "center", justifyContent: "center", color: T.subtext,
                            }}><WlSvg size={22} sw={1.6}>{WL_ICON.list}</WlSvg></div>
                            <div style={{ textAlign: "center" }}>
                                <div style={{ fontSize: 15, fontWeight: 600, color: T.text, marginBottom: 4, fontFamily: FS }}>No watchlist selected</div>
                                <div style={{ fontSize: 13, color: T.subtext, fontFamily: FS }}>Create or pick a watchlist to get started.</div>
                            </div>
                        </div>
                    ) : (
                        <div style={{ flex: 1, display: "flex", overflow: "hidden", flexDirection: isMobile ? "column" : "row", position: "relative" }}>
                            {/* ── TABLE (flex) ───────────────────────────── */}
                            <div ref={setTableAreaEl} style={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden", minWidth: 0, paddingBottom: isMobile ? 8 : 0 }}>
                                {/* ── KPI STRIP — desktop / tablet ── */}
                                {!isMobile && rows.length > 0 && (
                                    <div style={{ flexShrink: 0, padding: "16px 18px 0" }}>
                                        <KpiStrip rows={rows} marketCaps={marketCaps} T={T} perRow={tableW >= 900 ? 6 : tableW >= 560 ? 3 : 2} />
                                    </div>
                                )}
                                {/* Column headers — desktop table only */}
                                {!useCards && !tableLoading && displayRows.length > 0 && (
                                    <div style={{ flexShrink: 0, padding: `18px ${18 + scrollbarW}px 0 18px` }}>
                                        <WlTableHeader T={T} sortCol={sortCol} sortAsc={sortAsc} onSort={toggleSort} cols={tableCols} grid={tableGrid} />
                                    </div>
                                )}
                                {/* Rows */}
                                <div
                                    ref={stocksScrollRef}
                                    onMouseEnter={() => { hoveredPanelRef.current = "stocks"; }}
                                    style={{ flex: 1, overflowY: "auto", padding: isMobile ? "10px 12px 8px" : "6px 18px 18px" }}
                                    onTouchStart={e => { if (!isMobile) return; const t = e.touches[0]; stocksScrollRef._swipeStartX = t.clientX; stocksScrollRef._swipeStartY = t.clientY; }}
                                    onTouchEnd={e => {
                                        if (!isMobile || stocksScrollRef._swipeStartX == null) return;
                                        const dx = e.changedTouches[0].clientX - stocksScrollRef._swipeStartX;
                                        const dy = e.changedTouches[0].clientY - stocksScrollRef._swipeStartY;
                                        stocksScrollRef._swipeStartX = null;
                                        if (Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
                                        if (dx < 0 && page < totalPages - 1) { setPage(p => p + 1); if (stocksScrollRef.current) stocksScrollRef.current.scrollTop = 0; }
                                        else if (dx > 0 && page > 0) { setPage(p => p - 1); if (stocksScrollRef.current) stocksScrollRef.current.scrollTop = 0; }
                                    }}
                                >
                                    {tableLoading ? (
                                        Array.from({ length: 10 }).map((_, i) => <SkeletonRow key={i} T={T} card={useCards} />)
                                    ) : displayRows.length === 0 ? ((() => {
                                        const q = listQuery.trim();
                                        const filtered = activeFiltersCount > 0 || !!quickFilter;
                                        const [icon, title, sub] = eventFilter === "high" ? [WL_ICON.bell, "No high-impact events", "Nothing in the current view has a high-priority announcement."]
                                            : q ? [WL_ICON.search, `No stocks match “${q}”`, "Try a ticker or part of the company name."]
                                                : filtered ? [WL_ICON.filter, "No stocks match these filters", "Loosen a condition or clear the filters to see the full list."]
                                                    : [WL_ICON.plus, "This watchlist is empty", isMobile ? "Open the watchlists menu to search and add tickers." : "Add tickers to start tracking momentum, trend and results."];
                                        return (
                                            <div style={{ padding: "64px 24px", display: "flex", flexDirection: "column", alignItems: "center", gap: 10, textAlign: "center" }}>
                                                <span style={{ width: 48, height: 48, borderRadius: 14, display: "flex", alignItems: "center", justifyContent: "center", background: T.mutedFill ?? T.hover, color: T.subtext }}>
                                                    <WlSvg size={20} sw={1.7}>{icon}</WlSvg>
                                                </span>
                                                <div style={{ fontSize: 15, fontWeight: 600, color: T.text, fontFamily: FS, marginTop: 4 }}>{title}</div>
                                                <div style={{ fontSize: 13, color: T.subtext, fontFamily: FS, maxWidth: 340, lineHeight: 1.5 }}>{sub}</div>
                                                {q ? (
                                                    <button className="wl-ctl" onClick={() => setListQuery("")} style={ctlBtn({ marginTop: 6 })}>Clear search</button>
                                                ) : filtered ? (
                                                    <button className="wl-ctl" onClick={() => { setFilterDraft({}); setFiltersApplied({}); setShowStarredOnly(false); setQuickFilter(null); }} style={ctlBtn({ marginTop: 6 })}>Clear filters</button>
                                                ) : eventFilter !== "high" && (
                                                    <button className="wl-ctl" onClick={() => { if (isMobile) setSidebarOpen(true); else setAddStocksOpen(true); }}
                                                        style={ctlBtn({ marginTop: 6, background: T.accent, border: `1px solid ${T.accent}`, color: "#fff" })}>
                                                        <WlSvg size={13} sw={2.4}>{WL_ICON.plus}</WlSvg> Add stocks
                                                    </button>
                                                )}
                                            </div>
                                        );
                                    })()
                                    ) : useCards ? displayRows.map((row, i) => (
                                        <StockRow
                                            key={row.ticker}
                                            row={row}
                                            price={prices[row.ticker]}
                                            sparkData={sparklines[row.ticker]}
                                            companyName={companyNames[row.ticker]}
                                            onRemove={removeStock}
                                            onToggleStar={toggleStarStock}
                                            onExpand={handleExpand}
                                            isExpanded={expandedTicker === row.ticker}
                                            isKeySelected={keySelectedIdx === i}
                                            T={T}
                                            rowIndex={i}
                                            latestEvent={eventsMap[row.ticker]}
                                            earningsDate={earningsMap[row.ticker]}
                                            bestPriceFn={_bestPrice}
                                            isPricePendingFn={_isPricePending}
                                            isMarketLiveFn={_isMarketLive}
                                            livePx={_bestPrice(row.ticker, prices[row.ticker]?.price ?? row.close)?.price}
                                            livePending={!!(_isMarketLive() && _isPricePending(row.ticker) && (prices[row.ticker]?.price ?? row.close) != null)}
                                        />
                                    )) : displayRows.map((row, i) => (
                                        <WlTableRow
                                            key={row.ticker}
                                            row={row}
                                            rank={page * PAGE_SIZE + i + 1}
                                            price={prices[row.ticker]}
                                            marketCap={marketCaps[row.ticker]}
                                            companyName={companyNames[row.ticker]}
                                            sparkData={sparklines[row.ticker]}
                                            earningsDate={earningsMap[row.ticker]}
                                            onRemove={removeStock}
                                            onToggleStar={toggleStarStock}
                                            onExpand={ticker => { setExpandedTicker(t => t === ticker ? null : ticker); setKeySelectedIdx(i); }}
                                            isExpanded={expandedTicker === row.ticker}
                                            isKeySelected={keySelectedIdx === i}
                                            cols={tableCols}
                                            grid={tableGrid}
                                            T={T}
                                            bestPriceFn={_bestPrice}
                                            isPricePendingFn={_isPricePending}
                                            isMarketLiveFn={_isMarketLive}
                                        />
                                    ))}
                                </div>

                                {/* Pagination — desktop only; mobile uses swipe left/right */}
                                {totalPages > 1 && !isMobile && (
                                    <div style={{
                                        flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "space-between",
                                        gap: 12, padding: "10px 18px", borderTop: `1px solid ${T.border}`,
                                    }}>
                                        <span style={{ fontSize: 12, color: T.subtext, fontFamily: FS, fontVariantNumeric: "tabular-nums" }}>
                                            {page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, totalCount)} of {totalCount} stocks
                                        </span>
                                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                            <button className="wl-ctl" onClick={() => setPage(p => Math.max(p - 1, 0))} disabled={page === 0}
                                                aria-label="Previous page" style={ctlBtn({ width: 32, padding: 0, color: T.subtext })}>
                                                <WlSvg size={14} sw={2}>{WL_ICON.chevLeft}</WlSvg>
                                            </button>
                                            <span style={{ fontSize: 12, color: T.text, fontFamily: FM, fontVariantNumeric: "tabular-nums", minWidth: 44, textAlign: "center" }}>
                                                {page + 1} / {totalPages}
                                            </span>
                                            <button className="wl-ctl" onClick={() => setPage(p => Math.min(p + 1, totalPages - 1))} disabled={page === totalPages - 1}
                                                aria-label="Next page" style={ctlBtn({ width: 32, padding: 0, color: T.subtext })}>
                                                <WlSvg size={14} sw={2}>{WL_ICON.chevRight}</WlSvg>
                                            </button>
                                        </div>
                                    </div>
                                )}
                            </div>

                            {/* ── DETAIL PANEL — inline on desktop, bottom sheet on mobile ───────────── */}
                            {expandedTicker && expandedRow && (
                                isMobile ? (
                                    // Mobile bottom sheet
                                    <>
                                        <div onClick={() => setExpandedTicker(null)}
                                            style={{ position: "fixed", inset: 0, zIndex: 210, background: "rgba(0,0,0,0.5)" }} />
                                        <div style={{
                                            position: "fixed", left: 0, right: 0, bottom: 0, zIndex: 220,
                                            background: T.surface, borderTop: `1px solid ${T.border}`,
                                            borderRadius: "20px 20px 0 0",
                                            maxHeight: "80vh", overflowY: "auto",
                                            animation: "slideInBottom 0.25s cubic-bezier(0.32,0.72,0,1)",
                                            paddingBottom: "env(safe-area-inset-bottom, 20px)",
                                            boxShadow: "0 -2px 12px rgba(0,0,0,0.3)",
                                        }}>
                                            {/* Drag handle */}
                                            <div style={{ display: "flex", justifyContent: "center", paddingTop: 12, paddingBottom: 6 }}>
                                                <div style={{ width: 40, height: 4, borderRadius: 99, background: T.border, opacity: 0.6 }} />
                                            </div>
                                            <div style={{ padding: "8px 14px 24px", display: "flex", flexDirection: "column", gap: 10 }}>
                                                <DetailHeader
                                                    row={expandedRow} T={T} mobile
                                                    name={companyNames[expandedRow.ticker]}
                                                    price={_bestPrice(expandedRow.ticker, prices[expandedRow.ticker]?.price ?? expandedRow.close)?.price ?? prices[expandedRow.ticker]?.price ?? expandedRow.close}
                                                    earningsDate={earningsMap[expandedRow.ticker]}
                                                    onClose={() => setExpandedTicker(null)}
                                                    onOpenTicker={onOpenTicker}
                                                />
                                                {/* Candlestick Chart — mobile */}
                                                <WlCandleSection ticker={expandedRow.ticker} T={T} />
                                                {/* RS Line Chart — mobile */}
                                                <WlRsLineSection ticker={expandedRow.ticker} T={T} />
                                                <TechnicalsDetail
                                                    row={expandedRow}
                                                    ind={expandedIndicators}
                                                    qtrFin={expandedQtrFin}
                                                    resultInfo={earningsBadgeInfo(earningsMap[expandedRow.ticker])}
                                                    T={T}
                                                />
                                                <CorpActionsCard T={T} caInfo={caDetailMap[expandedRow.ticker]} compact />
                                            </div>
                                        </div>
                                    </>
                                ) : (
                                    // Desktop panel — overlays the announcements slot instead of
                                    // sitting inline in the flex row, so it doesn't squeeze the table
                                    // and gets the full announcements-panel width to breathe in.
                                    <div style={{
                                        position: "absolute", top: 0, right: 0, bottom: 0,
                                        width: "min(440px, 100%)",
                                        zIndex: 30,
                                        background: T.surface,
                                        borderLeft: `1px solid ${T.border}`,
                                        boxShadow: T.shadowLg ?? "-8px 0 24px rgba(15,23,42,0.12)",
                                        display: "flex", flexDirection: "column",
                                        overflow: "auto",
                                        animation: "slideInRight 0.18s ease",
                                    }}>
                                        <div style={{ padding: "14px 14px 18px", display: "flex", flexDirection: "column", gap: 10, minHeight: "100%" }}>
                                            <DetailHeader
                                                row={expandedRow} T={T}
                                                name={companyNames[expandedRow.ticker]}
                                                price={_bestPrice(expandedRow.ticker, prices[expandedRow.ticker]?.price ?? expandedRow.close)?.price ?? prices[expandedRow.ticker]?.price ?? expandedRow.close}
                                                earningsDate={earningsMap[expandedRow.ticker]}
                                                onClose={() => setExpandedTicker(null)}
                                                onOpenTicker={onOpenTicker}
                                            />

                                            {/* Candlestick Chart */}
                                            <WlCandleSection ticker={expandedRow.ticker} T={T} />

                                            {/* RS Line Chart */}
                                            <WlRsLineSection ticker={expandedRow.ticker} T={T} />

                                            <TechnicalsDetail
                                                row={expandedRow}
                                                ind={expandedIndicators}
                                                qtrFin={expandedQtrFin}
                                                resultInfo={earningsBadgeInfo(earningsMap[expandedRow.ticker])}
                                                T={T}
                                            />
                                            <CorpActionsCard T={T} caInfo={caDetailMap[expandedRow.ticker]} />

                                        </div>
                                    </div>
                                )
                            )}

                            {/* ── ANNOUNCEMENTS FEED — right panel on desktop, bottom sheet on mobile ─── */}
                            {feedOpen && activeWl && (
                                isMobile ? (
                                    <>
                                        <div onClick={() => setFeedOpen(false)}
                                            style={{ position: "fixed", inset: 0, zIndex: 210, background: "rgba(0,0,0,0.5)" }} />
                                        <div style={{
                                            position: "fixed", left: 0, right: 0, bottom: 0, zIndex: 220,
                                            background: T.surface, borderTop: `1px solid ${T.border}`,
                                            borderRadius: "20px 20px 0 0", height: "90dvh", maxHeight: "90dvh",
                                            display: "flex", flexDirection: "column", overflow: "hidden",
                                            animation: "slideInBottom 0.25s cubic-bezier(0.32,0.72,0,1)",
                                            paddingBottom: "env(safe-area-inset-bottom, 2px)",
                                            boxShadow: "0 -2px 12px rgba(0,0,0,0.3)",
                                        }}>
                                            <div style={{ display: "flex", justifyContent: "center", paddingTop: 12, paddingBottom: 6, flexShrink: 0 }}>
                                                <div style={{ width: 40, height: 4, borderRadius: 99, background: T.border, opacity: 0.6 }} />
                                            </div>
                                            <AnnouncementsFeed
                                                announcements={feedAnnouncements}
                                                loading={feedLoading && feedAnnouncements.length === 0}
                                                refreshing={feedLoading && feedAnnouncements.length > 0}
                                                T={T}
                                                onClose={closeFeed}
                                                scrollRef={announcScrollRef}
                                                onPanelEnter={onFeedPanelEnter}
                                                isMobile={true}
                                                token={token}
                                            />
                                        </div>
                                    </>
                                ) : (
                                    <PanelSlot overlay={isTablet} T={T}>
                                        <AnnouncementsFeed
                                        announcements={feedAnnouncements}
                                        loading={feedLoading && feedAnnouncements.length === 0}
                                        refreshing={feedLoading && feedAnnouncements.length > 0}
                                        T={T}
                                        onClose={closeFeed}
                                        scrollRef={announcScrollRef}
                                        onPanelEnter={onFeedPanelEnter}
                                        token={token}
                                    />
                                    </PanelSlot>
                                )
                            )}

                            {/* ── EARNINGS CALENDAR — right panel on desktop, bottom sheet on mobile ─── */}
                            {earningsOpen && activeWl && (
                                isMobile ? (
                                    <>
                                        <div onClick={() => setEarningsOpen(false)}
                                            style={{ position: "fixed", inset: 0, zIndex: 210, background: "rgba(0,0,0,0.5)" }} />
                                        <div style={{
                                            position: "fixed", left: 0, right: 0, bottom: 0, zIndex: 220,
                                            background: T.surface, borderTop: `1px solid ${T.border}`,
                                            borderRadius: "20px 20px 0 0", height: "82dvh", maxHeight: "82dvh",
                                            display: "flex", flexDirection: "column", overflow: "hidden",
                                            animation: "slideInBottom 0.25s cubic-bezier(0.32,0.72,0,1)",
                                            paddingBottom: "env(safe-area-inset-bottom, 0px)",
                                            boxShadow: "0 -2px 12px rgba(0,0,0,0.3)",
                                        }}>
                                            <div style={{ display: "flex", justifyContent: "center", paddingTop: 12, paddingBottom: 6, flexShrink: 0 }}>
                                                <div style={{ width: 40, height: 4, borderRadius: 99, background: T.border, opacity: 0.6 }} />
                                            </div>
                                            <EarningsCalendar
                                                T={T}
                                                token={token}
                                                watchlistTickers={rowTickers}
                                                onClose={closeEarnings}
                                                scrollRef={earningsScrollRef}
                                                onPanelEnter={onEarningsPanelEnter}
                                                isMobile={true}
                                            />
                                        </div>
                                    </>
                                ) : (
                                    <PanelSlot overlay={isTablet} T={T}>
                                        <EarningsCalendar
                                        T={T}
                                        token={token}
                                        watchlistTickers={rowTickers}
                                        onClose={closeEarnings}
                                        scrollRef={earningsScrollRef}
                                        onPanelEnter={onEarningsPanelEnter}
                                    />
                                    </PanelSlot>
                                )
                            )}
                        </div>
                    )}
                </div>
            </div>

            {/* ── MOBILE BOTTOM ACTION BAR ──────────────────────────────── */}
            {isMobile && activeWl && !feedOpen && !earningsOpen && (
                <div className="wl-mobile-bottom-bar wl-scope" style={{
                    background: T.surface,
                    borderTop: `1px solid ${T.border}`,
                    display: "flex",
                    alignItems: "center",
                    padding: "8px 12px",
                    gap: 8,
                    paddingBottom: "calc(8px + env(safe-area-inset-bottom, 0px))",
                    boxShadow: "0 -1px 0 rgba(255,255,255,0.04)",
                }}>
                    {[
                        { k: "feed", label: "Announcements", icon: WL_ICON.bell, on: feedOpen, tone: T.accent, fill: T.accentFill,
                          act: () => { setFeedOpen(o => !o); setEarningsOpen(false); } },
                        { k: "earn", label: "Earnings", icon: WL_ICON.calendar, on: earningsOpen, tone: T.gold ?? T.amber, fill: T.goldFill ?? T.amberFill,
                          act: () => { setEarningsOpen(o => !o); setFeedOpen(false); } },
                    ].map(b => (
                        <button key={b.k} onClick={b.act} aria-pressed={b.on}
                            style={{
                                flex: 1, height: 42, padding: "0 10px",
                                background: b.on ? b.fill : "transparent",
                                border: `1px solid ${b.on ? b.tone : T.border}`,
                                borderRadius: 10, color: b.on ? b.tone : T.text,
                                fontSize: 13, fontWeight: 600, cursor: "pointer", fontFamily: FS,
                                display: "flex", alignItems: "center", justifyContent: "center", gap: 7,
                            }}>
                            <WlSvg size={15}>{b.icon}</WlSvg>{b.label}
                        </button>
                    ))}
                </div>
            )}

            {/* Compare Panel */}
            {compareOpen && (
                <ComparePanel watchlists={watchlists} token={token} onClose={() => setCompareOpen(false)} T={T} />
            )}
        </>
    );
}


// ═══════════════════════════════════════════════════════════════
//  ANNOUNCEMENTS FEED — Screener-style right panel
// ═══════════════════════════════════════════════════════════════
const FEED_PAGE_SIZE = 8; // announcements revealed per "Show more" click

// Right-hand panel slot. On desktop the panel sits inline in the flex row; on
// tablets it floats over the list (like the ticker detail panel) so it can't
// squeeze the watchlist.
function PanelSlot({ overlay, T, children }) {
    if (!overlay) return children;
    return (
        <div style={{
            position: "absolute", top: 0, right: 0, bottom: 0,
            width: "min(440px, 100%)", zIndex: 25, display: "flex",
            boxShadow: T.shadowLg ?? "-8px 0 24px rgba(15,23,42,0.18)",
        }}>
            {children}
        </div>
    );
}
const AnnouncementsFeed = memo(AnnouncementsFeedImpl);
function AnnouncementsFeedImpl({ announcements, loading, refreshing, T, onClose, scrollRef, onPanelEnter, isMobile, token }) {
    const [filter, setFilter] = useState("all");
    const [visibleCount, setVisibleCount] = useState(FEED_PAGE_SIZE);

    // (C) announcement_text is no longer part of the bulk `announcements` fetch —
    // it's loaded lazily here, in small batches, for only the rows currently
    // rendered (grouped.entries below), instead of shipping full text for up
    // to 150 rows when the user will only ever look at a handful.
    const [textMap, setTextMap] = useState({});
    const fetchedSeqIdsRef = useRef(new Set());

    // Reset pagination whenever the filter or announcement list changes
    useEffect(() => { setVisibleCount(FEED_PAGE_SIZE); }, [filter, announcements]);

    // Group by date — only the currently visible slice
    const grouped = useMemo(() => {
        const allFiltered = filter === "all" ? announcements
            : announcements.filter(a => {
                const cat = (a.category || "").toLowerCase();
                if (filter === "results") return cat.includes("result") || cat.includes("earning") || cat.includes("financial");
                if (filter === "orders") return cat.includes("order") || cat.includes("contract") || cat.includes("bagging");
                if (filter === "investor") return cat.includes("investor") || cat.includes("analyst") || cat.includes("meet");
                return true;
            });

        const totalFiltered = allFiltered.length;
        const filtered = allFiltered.slice(0, visibleCount);
        const hasMore = visibleCount < totalFiltered;
        const remaining = totalFiltered - visibleCount;

        const groups = {};
        for (const a of filtered) {
            const dt = a.announcement_datetime ? new Date(a.announcement_datetime) : null;
            const today = new Date();
            const yesterday = new Date(today); yesterday.setDate(today.getDate() - 1);
            let label = "Older";
            if (dt) {
                if (dt.toDateString() === today.toDateString()) label = "Today";
                else if (dt.toDateString() === yesterday.toDateString()) label = "Yesterday";
                else label = dt.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
            }
            if (!groups[label]) groups[label] = [];
            groups[label].push(a);
        }
        // Sort group keys: Today first, then Yesterday, then rest by date desc
        const order = k => k === "Today" ? 0 : k === "Yesterday" ? 1 : 2;
        const entries = Object.entries(groups).sort((a, b) => order(a[0]) - order(b[0]));
        return { entries, hasMore, remaining };
    }, [announcements, filter, visibleCount]);

    // Lazily fetch full announcement_text for whatever is actually visible
    // right now — fires whenever the visible set grows (filter change, or
    // "Show more"). Already-fetched seq_ids are tracked in a ref so switching
    // filters back and forth never re-fetches text we already have.
    useEffect(() => {
        const visibleSeqIds = grouped.entries
            .flatMap(([, items]) => items)
            .map(a => a.seq_id)
            .filter(id => id != null && !fetchedSeqIdsRef.current.has(id));
        if (!visibleSeqIds.length) return;
        visibleSeqIds.forEach(id => fetchedSeqIdsRef.current.add(id));
        let cancelled = false;
        fetchAnnouncementTexts(visibleSeqIds, token).then(map => {
            if (cancelled || !Object.keys(map).length) return;
            setTextMap(prev => ({ ...prev, ...map }));
        });
        return () => { cancelled = true; };
    }, [grouped.entries, token]);

    const FILTERS = [
        { key: "all", label: "All" },
        { key: "results", label: "Results" },
        { key: "orders", label: "Orders" },
        { key: "investor", label: "Investor" },
    ];

    const fmtTime = dt => {
        if (!dt) return "";
        try {
            return new Date(dt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true });
        } catch { return ""; }
    };

    // Derive badge color from category — now sourced from the theme's own
    // semantic palette (T.*) so it stays coherent with the rest of the app
    // instead of a hardcoded rainbow of ad-hoc hexes.
    const catColor = cat => {
        const c = (cat || "").toUpperCase();
        if (c.includes("RESULT") || c.includes("EARNING") || c.includes("FINANCIAL")) return { color: T.redText ?? T.red, bg: T.negFill ?? `${T.red}12`, dot: T.red };
        if (c.includes("ORDER") || c.includes("CONTRACT") || c.includes("BAGGING")) return { color: T.greenText ?? T.green, bg: T.posFill ?? `${T.green}12`, dot: T.green };
        if (c.includes("MERGER") || c.includes("ACQUI")) return { color: "#7c5cbf", bg: "rgba(124,92,191,0.10)", dot: "#7c5cbf" };
        if (c.includes("INVESTOR") || c.includes("ANALYST") || c.includes("MEET")) return { color: T.gold ?? T.amber, bg: T.goldFill ?? T.amberFill, dot: T.gold ?? T.amber };
        if (c.includes("BOARD")) return { color: T.accent, bg: T.accentFill, dot: T.accent };
        if (c.includes("PRESS") || c.includes("MEDIA")) return { color: "#7c5cbf", bg: "rgba(124,92,191,0.10)", dot: "#7c5cbf" };
        return { color: T.subtext, bg: T.mutedFill, dot: T.muted };
    };

// NSE category strings are long ("Analysts/Institutional Investor Meet/Con. Call Updates").
    // Map the common ones to short, readable labels instead of chopping mid-word with "…".
    const shortCat = cat => {
        const raw = (cat || "").replace(/\(.*?\)/g, "").replace(/\s+/g, " ").trim();
        if (!raw) return "Update";
        const aliases = [
            [/analyst.*(investor|institution)|investor.*meet|con\.?\s*call/i, "Analyst / Investor Meet"],
            [/outcome of board/i, "Board Outcome"],
            [/board meeting/i, "Board Meeting"],
            [/financial results?|unaudited|audited/i, "Financial Results"],
            [/investor presentation/i, "Investor Presentation"],
            [/general updates?/i, "General Update"],
            [/press release|media/i, "Press Release"],
            [/^updates?$/i, "Update"],
        ];
        for (const [re, label] of aliases) if (re.test(raw)) return label;
        if (raw.length <= 26) return raw;
        const cut = raw.slice(0, 25);
        return cut.slice(0, Math.max(cut.lastIndexOf(" "), 12)).trimEnd() + "…";
    };

    const counts = useMemo(() => ({
        all: announcements.length,
        results: announcements.filter(a => wlAnnMatches(a, "results")).length,
        orders: announcements.filter(a => wlAnnMatches(a, "orders")).length,
        investor: announcements.filter(a => wlAnnMatches(a, "investor")).length,
    }), [announcements]);

    const bar = (w, h, mb = 0) => ({
        width: w, height: h, marginBottom: mb, borderRadius: 6,
        background: `linear-gradient(90deg, ${T.mutedFill ?? T.border} 25%, ${T.hover} 50%, ${T.mutedFill ?? T.border} 75%)`,
        backgroundSize: "200% 100%", animation: "shimmer 1.4s ease-in-out infinite",
    });
    const openAnn = ann => { if (ann.attachment_url) window.open(ann.attachment_url, "_blank", "noopener,noreferrer"); };

    return (
        <div
            onMouseEnter={onPanelEnter}
            style={{
                width: isMobile ? "100%" : 420,
                flexShrink: 0,
                flex: isMobile ? 1 : "none",
                minHeight: 0,
                position: isMobile ? "static" : "relative",
                zIndex: isMobile ? "auto" : 10,
                background: T.surface,
                borderLeft: isMobile ? "none" : `1px solid ${T.border}`,
                display: "flex", flexDirection: "column",
                overflow: "hidden",
                animation: isMobile ? "none" : "slideInRight 0.18s ease",
            }}>
            {/* Feed Header */}
            <div style={{ flexShrink: 0, padding: isMobile ? "12px 18px 14px" : "16px 18px 14px", borderBottom: `1px solid ${T.border}`, background: T.surface }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 9, minWidth: 0 }}>
                        <span style={{
                            width: 28, height: 28, borderRadius: 8, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center",
                            background: T.accentFill, color: T.accent,
                        }}><WlSvg size={15}>{WL_ICON.bell}</WlSvg></span>
                        <span style={{ fontSize: isMobile ? 16 : 15, fontWeight: 600, color: T.text, fontFamily: FS, letterSpacing: "-0.01em" }}>
                            Announcements
                        </span>
                        {announcements.length > 0 && (
                            <span style={{
                                fontSize: isMobile ? 12 : 11, fontWeight: 600, color: T.subtext,
                                fontFamily: FM, fontVariantNumeric: "tabular-nums", background: T.mutedFill,
                                borderRadius: 20, padding: "2px 9px",
                            }}>{announcements.length}</span>
                        )}
                        {refreshing && !loading && (
                            <span title="Refreshing…" style={{ color: T.subtext, display: "inline-flex" }}>
                                <WlSvg size={13} className="wl-spin">{WL_ICON.refresh}</WlSvg>
                            </span>
                        )}
                    </div>
                    <button onClick={onClose} aria-label="Close announcements" title="Close"
                        style={{
                            background: "none", border: `1px solid ${T.border}`, borderRadius: 8, cursor: "pointer", color: T.subtext,
                            width: isMobile ? 34 : 30, height: isMobile ? 34 : 30, padding: 0, flexShrink: 0,
                            display: "flex", alignItems: "center", justifyContent: "center", transition: "all 0.15s",
                        }}
                        onMouseEnter={e => { e.currentTarget.style.borderColor = T.text; e.currentTarget.style.color = T.text; e.currentTarget.style.background = T.hover; }}
                        onMouseLeave={e => { e.currentTarget.style.borderColor = T.border; e.currentTarget.style.color = T.subtext; e.currentTarget.style.background = "transparent"; }}
                    ><WlSvg size={13} sw={2.2}>{WL_ICON.close}</WlSvg></button>
                </div>
                {/* Category filters (with live counts) */}
                <div role="tablist" aria-label="Announcement categories" style={{ display: "flex", gap: 6, overflowX: "auto", scrollbarWidth: "none" }}>
                    {FILTERS.map(f => {
                        const active = filter === f.key;
                        return (
                            <button key={f.key} role="tab" aria-selected={active} onClick={() => setFilter(f.key)}
                                style={{
                                    display: "inline-flex", alignItems: "center", gap: 7, flexShrink: 0,
                                    height: isMobile ? 32 : 28, padding: isMobile ? "0 14px" : "0 12px", fontSize: isMobile ? 13 : 12,
                                    fontWeight: 600, borderRadius: 20, cursor: "pointer",
                                    background: active ? T.accent : "transparent",
                                    color: active ? "#ffffff" : T.subtext,
                                    border: `1px solid ${active ? T.accent : T.border}`,
                                    boxShadow: active ? `0 4px 12px -6px ${T.accent}` : "none",
                                    transition: "all 0.15s", fontFamily: FS,
                                    letterSpacing: "0.01em",
                                }}
                                onMouseEnter={e => { if (!active) { e.currentTarget.style.background = T.hover; e.currentTarget.style.color = T.text; } }}
                                onMouseLeave={e => { if (!active) { e.currentTarget.style.background = "transparent"; e.currentTarget.style.color = T.subtext; } }}>
                                {f.label}
                                {counts[f.key] > 0 && f.key !== "all" && (
                                    <span style={{
                                        fontSize: 11, fontFamily: FM, fontVariantNumeric: "tabular-nums",
                                        opacity: active ? 0.85 : 0.7,
                                    }}>{counts[f.key]}</span>
                                )}
                            </button>
                        );
                    })}
                </div>
            </div>

            {/* Feed Body */}
            <div ref={scrollRef} style={{ flex: 1, minHeight: 0, overflowY: "auto", WebkitOverflowScrolling: "touch", overscrollBehavior: "contain", padding: "10px 12px" }}>
                {loading ? (
                    <div aria-busy="true" style={{ display: "flex", flexDirection: "column", gap: 6, paddingTop: 6 }}>
                        {[0, 1, 2, 3, 4].map(i => (
                            <div key={i} style={{ padding: "12px 13px", borderRadius: 10, border: `1px solid ${T.border}`, background: T.card, opacity: 1 - i * 0.14 }}>
                                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 10 }}>
                                    <div style={bar(90, 12)} /><div style={bar(46, 10)} />
                                </div>
                                <div style={bar(110, 16, 10)} />
                                <div style={bar("100%", 10, 6)} />
                                <div style={bar(`${[80, 60, 90, 70, 50][i]}%`, 10)} />
                            </div>
                        ))}
                    </div>
                ) : grouped.entries.length === 0 ? (
                    <div style={{ padding: "48px 20px", textAlign: "center", display: "flex", flexDirection: "column", alignItems: "center", gap: 12 }}>
                        <span style={{
                            width: 44, height: 44, borderRadius: 10, display: "flex", alignItems: "center", justifyContent: "center",
                            background: T.mutedFill, color: T.subtext,
                        }}><WlSvg size={20} sw={1.6}>{WL_ICON.bell}</WlSvg></span>
                        <div style={{ fontSize: 15, color: T.subtext, lineHeight: 1.55, fontFamily: FS, maxWidth: 260 }}>
                            {announcements.length === 0 ? "No announcements found for watchlist stocks." : "No announcements match this filter."}
                        </div>
                        {announcements.length > 0 && filter !== "all" && (
                            <button onClick={() => setFilter("all")} style={{
                                background: "none", border: `1px solid ${T.border}`, borderRadius: 10, padding: "6px 14px", cursor: "pointer",
                                color: T.text, fontSize: 12, fontWeight: 600, fontFamily: FS,
                            }}>Show all</button>
                        )}
                    </div>
                ) : (
                    <>
                        {grouped.entries.map(([dateLabel, items]) => (
                            <div key={dateLabel}>
                                {/* Date separator */}
                                <div style={{ padding: "8px 6px 8px", position: "sticky", top: -10, zIndex: 2, background: T.surface }}>
                                    <span style={{ fontSize: 11, fontWeight: 600, color: T.subtext, textTransform: "uppercase", letterSpacing: "0.12em", fontFamily: FS }}>
                                        {dateLabel}
                                    </span>
                                </div>

                                {/* Items */}
                                <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 8 }}>
                                    {items.map((ann, idx) => {
                                        const badge = catColor(ann.category);
                                        const clickable = !!ann.attachment_url;
                                        return (
                                            <div key={ann.seq_id ?? idx}
                                                className="wl-announce-row"
                                                role={clickable ? "link" : undefined}
                                                tabIndex={clickable ? 0 : undefined}
                                                aria-label={clickable ? `Open ${ann.symbol} filing` : undefined}
                                                style={{
                                                    padding: "12px 14px 12px 15px",
                                                    borderRadius: 10,
                                                    border: `1px solid ${T.border}`,
                                                    // inset bar keeps the card's content aligned (no border-width shift)
                                                    boxShadow: `inset 3px 0 0 ${badge.dot}`,
                                                    background: T.card,
                                                    transition: "background 0.14s ease, border-color 0.14s ease",
                                                    cursor: clickable ? "pointer" : "default",
                                                }}
                                                onClick={clickable ? () => openAnn(ann) : undefined}
                                                onKeyDown={clickable ? e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openAnn(ann); } } : undefined}
                                                onMouseEnter={e => { e.currentTarget.style.background = T.hover; }}
                                                onMouseLeave={e => { e.currentTarget.style.background = T.card; }}
                                            >
                                                {/* Symbol + company name + time */}
                                                <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 8, gap: 8 }}>
                                                    <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
                                                        <span style={{ fontSize: 13, fontWeight: 600, color: T.text, fontFamily: FM, letterSpacing: "0.02em" }}>
                                                            {ann.symbol}
                                                        </span>
                                                        {ann.company_name && (
                                                            <span style={{
                                                                fontSize: 11, fontWeight: 400, color: T.muted || T.subtext,
                                                                fontFamily: FS, letterSpacing: "0.005em",
                                                                whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
                                                            }}>
                                                                {ann.company_name}
                                                            </span>
                                                        )}
                                                    </div>
                                                    <span style={{
                                                        display: "inline-flex", alignItems: "center", gap: 5, fontSize: 12, color: T.muted,
                                                        fontFamily: FM, fontVariantNumeric: "tabular-nums", flexShrink: 0, whiteSpace: "nowrap",
                                                    }}>
                                                        {fmtTime(ann.announcement_datetime)}
                                                        {clickable && <span style={{ opacity: 0.6, display: "inline-flex" }}><WlSvg size={11} sw={2.2}>{WL_ICON.ext}</WlSvg></span>}
                                                    </span>
                                                </div>

                                                {/* Category chip — full name on hover */}
                                                <div style={{ marginBottom: 8 }}>
                                                    <span title={ann.category || undefined} style={{
                                                        display: "inline-flex", alignItems: "center", gap: 6, maxWidth: "100%",
                                                        padding: "3px 9px 3px 8px", borderRadius: 6, background: badge.bg,
                                                        fontSize: 11, fontWeight: 600, color: badge.color,
                                                        letterSpacing: "0.06em", textTransform: "uppercase", fontFamily: FS,
                                                    }}>
                                                        <span style={{ width: 5, height: 5, borderRadius: "50%", background: badge.dot, flexShrink: 0 }} />
                                                        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{shortCat(ann.category)}</span>
                                                    </span>
                                                </div>

                                                {/* Text — lazily loaded per visible row, see textMap effect above */}
                                                {textMap[ann.seq_id] !== undefined ? (
                                                    <div style={{
                                                        fontSize: 13, color: T.subtext, lineHeight: 1.55, fontFamily: FS,
                                                        display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical", overflow: "hidden", wordBreak: "break-word",
                                                    }}>
                                                        {(textMap[ann.seq_id] || "").slice(0, 400)}
                                                    </div>
                                                ) : (
                                                    <div aria-hidden="true">
                                                        <div style={bar("100%", 10, 6)} />
                                                        <div style={bar("70%", 10)} />
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        ))}

                        {/* Show More button */}
                        {grouped.hasMore && (
                            <div style={{ padding: isMobile ? "6px 2px calc(20px + env(safe-area-inset-bottom, 0px))" : "6px 2px 8px" }}>
                                <button
                                    onClick={() => setVisibleCount(c => c + FEED_PAGE_SIZE)}
                                    style={{
                                        width: "100%", height: 38,
                                        background: "transparent",
                                        border: `1px dashed ${T.border}`,
                                        borderRadius: 10, color: T.subtext,
                                        fontSize: 13, fontWeight: 600,
                                        cursor: "pointer", fontFamily: FS,
                                        letterSpacing: "0.02em", transition: "color 0.15s, border-color 0.15s, background 0.15s",
                                    }}
                                    onMouseEnter={e => { e.currentTarget.style.color = T.green; e.currentTarget.style.borderColor = `${T.green}50`; e.currentTarget.style.background = `${T.green}0a`; }}
                                    onMouseLeave={e => { e.currentTarget.style.color = T.subtext; e.currentTarget.style.borderColor = T.border; e.currentTarget.style.background = "transparent"; }}
                                >
                                    Show {grouped.remaining} more
                                </button>
                            </div>
                        )}
                    </>
                )}
            </div>
        </div>
    );
}

// ═══════════════════════════════════════════════════════════════
//  EARNINGS CALENDAR — Right panel, toggled via toolbar
//  Fetches from earnings_calendar table in Supabase
//  Shows upcoming results for all companies or watchlist stocks
//  Includes company name search filter
// ═══════════════════════════════════════════════════════════════
const EarningsCalendar = memo(EarningsCalendarImpl);
function EarningsCalendarImpl({ T, token, watchlistTickers = [], onClose, scrollRef, onPanelEnter, isMobile }) {
    const [entries, setEntries] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);
    const [search, setSearch] = useState("");
    const [mode, setMode] = useState("all"); // "all" | "watchlist"
    const [visibleCount, setVisibleCount] = useState(30);
    const searchRef = useRef(null);

    // Fetch earnings calendar on mount
    useEffect(() => {
        let cancelled = false;
        setLoading(true);
        setError(null);

        const today = new Date().toISOString().slice(0, 10);
        // Fetch next 90 days of earnings, ordered by result_date ascending
        const url = `${SUPABASE_URL}/rest/v1/earnings_calendar?result_date=gte.${today}&select=*&order=result_date.asc`;

        fetch(url, {
            headers: {
                "Content-Type": "application/json",
                apikey: SUPABASE_ANON_KEY,
                Authorization: `Bearer ${token || SUPABASE_ANON_KEY}`,
                "Range-Unit": "items",
                Range: "0-499",
            },
        })
            .then(r => {
                if (!r.ok) throw new Error(`HTTP ${r.status}`);
                return r.json();
            })
            .then(data => {
                if (!cancelled) {
                    setEntries(Array.isArray(data) ? data : []);
                    setLoading(false);
                }
            })
            .catch(err => {
                if (!cancelled) {
                    setError("Could not load earnings calendar.");
                    setLoading(false);
                }
            });

        return () => { cancelled = true; };
    }, [token]);

    // Filtered + searched list
    const filtered = useMemo(() => {
        let list = entries;

        // Mode filter — watchlist only
        if (mode === "watchlist" && watchlistTickers.length > 0) {
            const tickerSet = new Set(watchlistTickers.map(t => t.toUpperCase()));
            list = list.filter(e => tickerSet.has((e.ticker || "").toUpperCase()));
        }

        // Search filter
        if (search.trim()) {
            const q = search.trim().toLowerCase();
            list = list.filter(e =>
                (e.ticker || "").toLowerCase().includes(q) ||
                (e.company_name || "").toLowerCase().includes(q)
            );
        }

        return list;
    }, [entries, mode, search, watchlistTickers]);

    // Group by date
    const grouped = useMemo(() => {
        const slice = filtered.slice(0, visibleCount);
        const hasMore = visibleCount < filtered.length;
        const remaining = filtered.length - visibleCount;

        const groups = {};
        for (const e of slice) {
            const raw = e.result_date;
            if (!groups[raw]) groups[raw] = [];
            groups[raw].push(e);
        }

        const entries_sorted = Object.entries(groups).sort((a, b) =>
            a[0] > b[0] ? 1 : -1
        );

        return { entries: entries_sorted, hasMore, remaining };
    }, [filtered, visibleCount]);

    // Format date for group header
    const fmtDate = raw => {
        if (!raw) return "—";
        try {
            const d = new Date(raw + "T00:00:00");
            const today = new Date();
            const tomorrow = new Date(today); tomorrow.setDate(today.getDate() + 1);
            if (d.toDateString() === today.toDateString()) return "Today";
            if (d.toDateString() === tomorrow.toDateString()) return "Tomorrow";
            return d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
        } catch { return raw; }
    };

    // Days from today
    const daysUntil = raw => {
        if (!raw) return null;
        try {
            const d = new Date(raw + "T00:00:00");
            const today = new Date(); today.setHours(0, 0, 0, 0);
            const diff = Math.round((d - today) / 86400000);
            return diff;
        } catch { return null; }
    };

    // Color coding for urgency — tonal, drawn from the theme palette
    const urgencyColor = days => {
        if (days === null) return T.subtext;
        if (days === 0) return T.redText ?? T.red;
        if (days <= 3) return T.redText ?? T.red;
        if (days <= 7) return T.gold ?? T.amber;
        if (days <= 14) return T.greenText ?? T.green;
        return T.subtext;
    };

    const isInWatchlist = ticker =>
        watchlistTickers.some(t => t.toUpperCase() === (ticker || "").toUpperCase());

    return (
        <div
            onMouseEnter={onPanelEnter}
            style={{
                width: isMobile ? "100%" : 420,
                flexShrink: 0,
                flex: isMobile ? 1 : "none",
                minHeight: 0,
                background: T.surface,
                borderLeft: isMobile ? "none" : `1px solid ${T.border}`,
                display: "flex",
                flexDirection: "column",
                overflow: "hidden",
                animation: isMobile ? "none" : "slideInRight 0.18s ease",
            }}>
            {/* Header */}
            <div style={{ flexShrink: 0, padding: isMobile ? "12px 18px 14px" : "16px 18px 12px", borderBottom: `1px solid ${T.border}` }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: isMobile ? 12 : 12 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <span style={{ fontSize: isMobile ? 16 : 15, fontWeight: 600, color: T.text, fontFamily: FS, letterSpacing: "-0.01em" }}>
                            Earnings Calendar
                        </span>
                        {!loading && (
                            <span style={{
                                fontSize: isMobile ? 12 : 11, fontWeight: 600, color: T.subtext,
                                fontFamily: FM, background: T.mutedFill,
                                borderRadius: 20, padding: "2px 9px",
                            }}>{filtered.length}</span>
                        )}
                    </div>
                    <button onClick={onClose} aria-label="Close earnings calendar" title="Close"
                        style={{
                            background: "none", border: `1px solid ${T.border}`, borderRadius: 8, cursor: "pointer", color: T.subtext,
                            width: isMobile ? 34 : 30, height: isMobile ? 34 : 30, padding: 0, flexShrink: 0,
                            display: "flex", alignItems: "center", justifyContent: "center", transition: "all 0.15s",
                        }}
                        onMouseEnter={e => { e.currentTarget.style.borderColor = T.text; e.currentTarget.style.color = T.text; e.currentTarget.style.background = T.hover; }}
                        onMouseLeave={e => { e.currentTarget.style.borderColor = T.border; e.currentTarget.style.color = T.subtext; e.currentTarget.style.background = "transparent"; }}
                    ><WlSvg size={13} sw={2.2}>{WL_ICON.close}</WlSvg></button>
                </div>

                {/* Mode toggle + Search */}
                <div style={{ display: "flex", gap: 6, marginBottom: isMobile ? 12 : 10 }}>
                    {[["all", "All Companies"], ["watchlist", "My Watchlist"]].map(([k, l]) => (
                        <button key={k} onClick={() => setMode(k)}
                            style={{
                                padding: isMobile ? "6px 14px" : "5px 12px", fontSize: isMobile ? 13 : 12, fontWeight: 600, borderRadius: 20, cursor: "pointer",
                                background: mode === k ? T.accentFill : "transparent",
                                color: mode === k ? T.accent : T.subtext,
                                border: `1px solid ${mode === k ? T.accent : T.border}`,
                                transition: "all 0.15s", fontFamily: FS, letterSpacing: "0.01em",
                                opacity: mode === k ? 1 : (k === "watchlist" && watchlistTickers.length === 0 ? 0.35 : 1)
                            }}>
                            {l}
                        </button>
                    ))}
                </div>

                {/* Search box */}
                <div style={{ position: "relative" }}>
                    <input
                        ref={searchRef}
                        value={search}
                        onChange={e => { setSearch(e.target.value); setVisibleCount(30); }}
                        placeholder="Search company or ticker…"
                        style={{
                            width: "100%", padding: isMobile ? "10px 32px 10px 12px" : "8px 30px 8px 11px",
                            background: T.card, border: `1px solid ${T.border}`,
                            borderRadius: isMobile ? 10 : 6, color: T.text,
                            fontSize: isMobile ? 15 : 12,
                            outline: "none", fontFamily: FS, transition: "border-color 0.15s, box-shadow 0.15s",
                            boxSizing: "border-box"
                        }}
                        onFocus={e => { e.currentTarget.style.borderColor = `${T.accent}90`; e.currentTarget.style.boxShadow = `0 0 0 3px ${T.accent}18`; }}
                        onBlur={e => { e.currentTarget.style.borderColor = T.border; e.currentTarget.style.boxShadow = "none"; }}
                    />
                    {search && (
                        <button onClick={() => setSearch("")} aria-label="Clear search"
                            style={{
                                position: "absolute", right: 8, top: "50%", transform: "translateY(-50%)",
                                background: "none", border: "none", cursor: "pointer", color: T.subtext,
                                padding: 0, width: 18, height: 18, display: "flex", alignItems: "center", justifyContent: "center",
                            }}><WlSvg size={10} sw={2.4}>{WL_ICON.close}</WlSvg></button>
                    )}
                </div>
            </div>

            {/* Body */}
            <div ref={scrollRef} style={{ flex: 1, minHeight: 0, overflowY: "auto", WebkitOverflowScrolling: "touch", overscrollBehavior: "contain", padding: "8px 14px 14px" }}>
                {loading ? (
                    <div style={{ padding: "24px 4px", display: "flex", flexDirection: "column", gap: 10 }}>
                        {[70, 90, 60, 80, 75, 55].map((w, i) => (
                            <div key={i} style={{ display: "flex", alignItems: "center", gap: 10 }}>
                                <div style={{ width: 44, height: 14, borderRadius: 6, background: T.border, opacity: 0.5 }} />
                                <div style={{ flex: 1, height: 12, borderRadius: 6, background: T.border, opacity: 0.3 }} />
                                <div style={{ width: `${w * 0.3}px`, height: 10, borderRadius: 6, background: T.border, opacity: 0.2 }} />
                            </div>
                        ))}
                    </div>
                ) : error ? (
                    <div style={{ padding: "32px 16px", textAlign: "center", color: T.redText ?? T.red, fontSize: 13, fontFamily: FS }}>
                        {error}
                    </div>
                ) : filtered.length === 0 ? (
                    <div style={{ padding: "32px 16px", textAlign: "center", color: T.subtext, fontSize: 13, fontFamily: FS }}>
                        {mode === "watchlist" ? "No upcoming earnings for your watchlist stocks." : search ? "No results match your search." : "No upcoming earnings found."}
                    </div>
                ) : (
                    <>
                        {grouped.entries.map(([dateKey, items]) => {
                            const days = daysUntil(dateKey);
                            const urgColor = urgencyColor(days);
                            return (
                                <div key={dateKey}>
                                    {/* Date group header */}
                                    <div style={{
                                        padding: "8px 6px 8px", position: "sticky", top: 0, zIndex: 2,
                                        background: T.surface,
                                        display: "flex", alignItems: "center", justifyContent: "space-between"
                                    }}>
                                        <span style={{
                                            fontSize: 11, fontWeight: 600, color: T.subtext,
                                            textTransform: "uppercase", letterSpacing: "0.12em", fontFamily: FS, opacity: 0.7
                                        }}>
                                            {fmtDate(dateKey)}
                                        </span>
                                        {days !== null && (
                                            <span style={{
                                                fontSize: 11, fontWeight: 600, color: urgColor,
                                                fontFamily: FM, letterSpacing: "0.02em"
                                            }}>
                                                {days === 0 ? "Today" : days === 1 ? "Tomorrow" : `in ${days}d`}
                                            </span>
                                        )}
                                    </div>

                                    {/* Earnings rows */}
                                    <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 8 }}>
                                        {items.map((item, idx) => {
                                            const inWl = isInWatchlist(item.ticker);
                                            return (
                                                <div key={item.id ?? `${dateKey}-${idx}`}
                                                    className="wl-announce-row"
                                                    style={{
                                                        padding: "10px 13px 10px 12px",
                                                        borderRadius: 10,
                                                        border: `1px solid ${T.border}`,
                                                        borderLeft: `2px solid ${inWl ? T.green : T.border}`,
                                                        background: T.card,
                                                        transition: "background 0.14s ease",
                                                        cursor: "default",
                                                    }}
                                                    onMouseEnter={e => { e.currentTarget.style.background = T.hover; }}
                                                    onMouseLeave={e => { e.currentTarget.style.background = T.card; }}
                                                >
                                                    <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 8 }}>
                                                        {/* Left: ticker + company */}
                                                        <div style={{ minWidth: 0, flex: 1 }}>
                                                            <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 2 }}>
                                                                <span style={{
                                                                    fontSize: 13, fontWeight: 600, color: T.text,
                                                                    fontFamily: FM, letterSpacing: "0.02em", flexShrink: 0
                                                                }}>
                                                                    {item.ticker || "—"}
                                                                </span>
                                                                {inWl && (
                                                                    <span style={{
                                                                        fontSize: 11, fontWeight: 600, padding: "1px 6px", borderRadius: 20,
                                                                        background: T.posFill ?? `${T.green}15`,
                                                                        color: T.greenText ?? T.green, textTransform: "uppercase", letterSpacing: "0.06em",
                                                                        fontFamily: FS, flexShrink: 0
                                                                    }}>
                                                                        WL
                                                                    </span>
                                                                )}
                                                            </div>
                                                            <div style={{
                                                                fontSize: 12, color: T.subtext, fontFamily: FS,
                                                                whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis"
                                                            }}>
                                                                {item.company_name || "—"}
                                                            </div>
                                                        </div>

                                                    {/* Right: date + meta */}
                                                    <div style={{ textAlign: "right", flexShrink: 0 }}>
                                                        {item.meeting_type && (
                                                            <div style={{
                                                                fontSize: 11, fontWeight: 600, color: T.gold ?? T.amber,
                                                                fontFamily: FS, letterSpacing: "0.04em",
                                                                textTransform: "uppercase", marginBottom: 2
                                                            }}>
                                                                {item.meeting_type}
                                                            </div>
                                                        )}
                                                        {item.result_type && (
                                                            <div style={{ fontSize: 11, color: T.subtext, fontFamily: FS }}>
                                                                {item.result_type}
                                                            </div>
                                                        )}
                                                    </div>
                                                </div>

                                                {/* Exchange + market cap row if available */}
                                                {(item.exchange || item.market_cap_category) && (
                                                    <div style={{ display: "flex", gap: 6, marginTop: 4, flexWrap: "wrap" }}>
                                                        {item.exchange && (
                                                            <span style={{
                                                                fontSize: 11, fontWeight: 500, padding: "1px 5px", borderRadius: 6,
                                                                background: T.card, border: `1px solid ${T.border}`, color: T.subtext,
                                                                fontFamily: FS, textTransform: "uppercase", letterSpacing: "0.05em"
                                                            }}>
                                                                {item.exchange}
                                                            </span>
                                                        )}
                                                        {item.market_cap_category && (
                                                            <span style={{
                                                                fontSize: 11, fontWeight: 500, padding: "1px 5px", borderRadius: 6,
                                                                background: T.card, border: `1px solid ${T.border}`, color: T.subtext,
                                                                fontFamily: FS
                                                            }}>
                                                                {item.market_cap_category}
                                                            </span>
                                                        )}
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })}
                                    </div>
                                </div>
                            );
                        })}

                        {grouped.hasMore && (
                            <div style={{ padding: isMobile ? "6px 2px calc(20px + env(safe-area-inset-bottom, 0px))" : "6px 2px 8px" }}>
                                <button
                                    onClick={() => setVisibleCount(c => c + 30)}
                                    style={{
                                        width: "100%", padding: "9px 0", background: "transparent",
                                        border: `1px dashed ${T.border}`, borderRadius: 10, color: T.subtext,
                                        fontSize: 13, fontWeight: 600, cursor: "pointer",
                                        fontFamily: FS, letterSpacing: "0.02em",
                                        transition: "color 0.15s, border-color 0.15s, background 0.15s"
                                    }}
                                    onMouseEnter={e => { e.currentTarget.style.color = T.accent; e.currentTarget.style.borderColor = `${T.accent}50`; e.currentTarget.style.background = T.accentFill; }}
                                    onMouseLeave={e => { e.currentTarget.style.color = T.subtext; e.currentTarget.style.borderColor = T.border; e.currentTarget.style.background = "transparent"; }}
                                >
                                    Show {grouped.remaining} more
                                </button>
                            </div>
                        )}
                    </>
                )}
            </div>
        </div>
    );
}
