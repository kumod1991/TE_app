// CompareModule.jsx — FinEdge › Compare
//
// Pick 2–4 stocks and/or NSE indices and see them side by side:
//   snapshot cards, rebased price performance (3M–5Y), every stock_ratios metric with the
//   best value highlighted, and the promoter / FII / DII shareholding trend.
//
// Data:
//   ratios + search list  → ScreenerPro's cached loadRatios() (one shared, cached download)
//   technicals            → stock_analytics (selected tickers)
//   shareholding history  → shareholding_pattern (selected tickers)
//   prices                → stock_prices_daily (stocks) / index_prices (indices), 5 years, paged
//   returns & risk        → computed here from those prices (beta against Nifty 50)
//
// Other pages can add a stock with addToCompare("TCS"); it lands here next visit.

import { useState, useEffect, useMemo, useRef, useCallback, useContext } from "react";
import { OpenTickerContext } from "./StockDashboard";
import { METRICS, GROUPS, fmtValue, loadRatios } from "./ScreenerPro";

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;
const SANS = "'IBM Plex Sans', system-ui, sans-serif";
const MONO = "'IBM Plex Mono', ui-monospace, monospace";
const MAX = 4;
const LS_KEY = "te_compare_tickers";

const PRESETS = [
    { label: "Broad market", t: ["IDX:nifty_50", "IDX:nifty_500", "IDX:nifty_midcap_100", "IDX:nifty_smallcap_100"] },
    { label: "Bank vs IT vs Auto vs Pharma", t: ["IDX:nifty_bank", "IDX:nifty_it", "IDX:nifty_auto", "IDX:nifty_pharma"] },
    { label: "Defence vs Railways vs PSE", t: ["IDX:nifty_india_defence", "IDX:nifty_india_railways_psu", "IDX:nifty_pse", "IDX:nifty_50"] },
    { label: "IT services", t: ["TCS", "INFY", "HCLTECH", "WIPRO"] },
    { label: "Private banks", t: ["HDFCBANK", "ICICIBANK", "KOTAKBANK", "AXISBANK"] },
    { label: "Autos", t: ["MARUTI", "M&M", "TATAMOTORS", "BAJAJ-AUTO"] },
    { label: "FMCG", t: ["HINDUNILVR", "ITC", "NESTLEIND", "BRITANNIA"] },
    { label: "Cement", t: ["ULTRACEMCO", "SHREECEM", "AMBUJACEM", "ACC"] },
    { label: "Defence", t: ["HAL", "BEL", "BDL", "MAZDOCK"] },
];

const KEY_METRICS = [
    "overall_score", "quality_score", "growth_score", "value_score",
    "pe", "pb", "ev_ebitda", "peg", "pe_vs_industry_pct", "fcf_yield",
    "roce", "roe", "ebitda_margin", "pat_margin", "avg_roce_5y",
    "sales_cagr_3y", "profit_cagr_3y", "eps_cagr_3y", "sales_growth_yoy_q", "pat_growth_yoy_q",
    "debt_eq", "icr", "net_debt_ebitda", "cfo_pat_3y", "fcf_margin",
    "div_yld", "dividend_payout",
    "promoter_pct", "fii_pct", "dii_pct", "promoter_change_1y",
    "rs_rating", "trend", "market_cap_cr", "current_price",
];
const PERIODS = [["3M", 92], ["6M", 183], ["1Y", 366], ["3Y", 1096], ["5Y", 1827]];

// NSE indices in public.index_prices (one column per index). Ids look like "IDX:nifty_bank".
const INDEX_META = [
    ["nifty_50", "Nifty 50"], ["nifty_500", "Nifty 500"], ["nifty_midcap_100", "Nifty Midcap 100"], ["nifty_midcap_150", "Nifty Midcap 150"],
    ["nifty_smallcap_100", "Nifty Smallcap 100"], ["nifty_smallcap_250", "Nifty Smallcap 250"], ["nifty_midsmallcap_400", "Nifty MidSmallcap 400"],
    ["nifty_bank", "Nifty Bank"], ["nifty_private_bank", "Nifty Private Bank"], ["nifty_psu_bank", "Nifty PSU Bank"],
    ["nifty_financial_services", "Nifty Financial Services"], ["nifty_financial_services_ex_bank", "Nifty Fin Services Ex-Bank"], ["nifty_capital_markets", "Nifty Capital Markets"],
    ["nifty_it", "Nifty IT"], ["nifty_auto", "Nifty Auto"], ["nifty_fmcg", "Nifty FMCG"], ["nifty_pharma", "Nifty Pharma"], ["nifty_healthcare", "Nifty Healthcare"],
    ["nifty_energy", "Nifty Energy"], ["nifty_oil_gas", "Nifty Oil & Gas"], ["nifty_metal", "Nifty Metal"], ["nifty_realty", "Nifty Realty"], ["nifty_media", "Nifty Media"],
    ["nifty_chemicals", "Nifty Chemicals"], ["nifty_cement", "Nifty Cement"], ["nifty_consumer_durables", "Nifty Consumer Durables"], ["nifty_india_consumption", "Nifty India Consumption"],
    ["nifty_infrastructure", "Nifty Infrastructure"], ["nifty_commodities", "Nifty Commodities"], ["nifty_housing", "Nifty Housing"], ["nifty_mobility", "Nifty Mobility"],
    ["nifty_transportation_logistics", "Nifty Transportation & Logistics"], ["nifty_india_defence", "Nifty India Defence"], ["nifty_india_railways_psu", "Nifty India Railways PSU"],
    ["nifty_india_tourism", "Nifty India Tourism"], ["nifty_pse", "Nifty PSE"], ["nifty_cpse", "Nifty CPSE"], ["nifty_mnc", "Nifty MNC"], ["nifty_services_sector", "Nifty Services Sector"],
];
const INDEX_LABEL = Object.fromEntries(INDEX_META);
export const isIndexId = (id) => String(id).startsWith("IDX:");
const idxKey = (id) => String(id).slice(4);
const shortLabel = (id) => isIndexId(id) ? (INDEX_LABEL[idxKey(id)] || idxKey(id)) : id;
// [key, label, better (1 higher, -1 lower, 0 neither), format]
const RISK_ROWS = [
    ["r1m", "1M return", 1, "chg"], ["r3m", "3M return", 1, "chg"], ["r6m", "6M return", 1, "chg"], ["r1y", "1Y return", 1, "chg"],
    ["cagr3", "3Y CAGR", 1, "chg"], ["cagr5", "5Y CAGR", 1, "chg"],
    ["fromHi", "From 52W high", 1, "chg"], ["vol", "Volatility (1Y, ann.)", -1, "pct"], ["mdd", "Max drawdown (1Y)", 1, "chg"], ["beta", "Beta vs Nifty 50", 0, "x2"],
];
const BENCHMARKS = ["IDX:nifty_50", "IDX:nifty_500", "IDX:nifty_midcap_100", "IDX:nifty_smallcap_100"];

const num = v => (v == null || v === "" || isNaN(Number(v))) ? null : Number(v);
const STAGE = { stage1: "Stage 1", stage2: "Stage 2", stage3: "Stage 3", stage4: "Stage 4" };
const signed = (v, d = 1) => v == null ? "—" : `${v >= 0 ? "+" : "\u2212"}${Math.abs(v).toFixed(d)}%`;
const cr = v => {
    if (v == null) return "—";
    const a = Math.abs(v);
    if (a >= 1e5) return `\u20B9${(v / 1e5).toFixed(2)} L Cr`;
    return `\u20B9${Math.round(v).toLocaleString("en-IN")} Cr`;
};
const price = v => v == null ? "—" : `\u20B9${v.toLocaleString("en-IN", { maximumFractionDigits: v >= 1000 ? 0 : 2 })}`;

export function addToCompare(ticker) {
    const t = String(ticker || "").toUpperCase().trim();
    if (!t) return;
    let list = [];
    try { list = JSON.parse(localStorage.getItem(LS_KEY) || "[]"); } catch { list = []; }
    if (!list.includes(t)) list = [...list, t].slice(-MAX);
    try { localStorage.setItem(LS_KEY, JSON.stringify(list)); } catch { /* ignore */ }
    window.dispatchEvent(new CustomEvent("te-compare-changed", { detail: list }));
}

async function sb(path) {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
        headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
        signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
}
const inList = (ts) => `(${ts.map(t => `"${t.replace(/"/g, "")}"`).join(",")})`;

// Per-ticker caches so re-adding a stock or switching periods is instant.
const histCache = {};     // id -> [{d, c}] last ~5 years, ascending
const techCache = {};     // ticker -> row
const shpCache = {};      // ticker -> rows
const HIST_FROM = new Date(Date.now() - 1840 * 86400000).toISOString().slice(0, 10);

async function pagedRows(base) {
    const out = [];
    for (let off = 0; off < 8000; off += 1000) {
        const rows = await sb(`${base}&limit=1000&offset=${off}`);
        out.push(...rows);
        if (rows.length < 1000) break;
    }
    return out;
}
const inflight = {};
function loadHist(id) {
    if (histCache[id]) return Promise.resolve(histCache[id]);
    if (inflight[id]) return inflight[id];
    const p = (async () => {
        let pts = [];
        if (isIndexId(id)) {
            const col = idxKey(id).replace(/[^a-z0-9_]/g, "");
            const rows = await pagedRows(`index_prices?select=date,${col}&${col}=not.is.null&date=gte.${HIST_FROM}&order=date.asc`);
            pts = rows.map(r => ({ d: String(r.date).slice(0, 10), c: num(r[col]) }));
        } else {
            const rows = await pagedRows(`stock_prices_daily?ticker=eq.${encodeURIComponent(id)}&exchange=eq.NSE&date=gte.${HIST_FROM}&select=date,close&order=date.asc`);
            pts = rows.map(r => ({ d: String(r.date).slice(0, 10), c: num(r.close) }));
        }
        // de-duplicate dates (keep last) and drop bad values
        const byD = new Map();
        pts.forEach(p => { if (p.c && p.c > 0) byD.set(p.d, p); });
        histCache[id] = [...byD.values()].sort((a, b) => (a.d < b.d ? -1 : 1));
        return histCache[id];
    })().finally(() => { delete inflight[id]; });
    inflight[id] = p;
    return p;
}

// Returns & risk from a daily close series (ascending).
const atOrBefore = (pts, iso) => { let lo = 0, hi = pts.length - 1, ans = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (pts[m].d <= iso) { ans = m; lo = m + 1; } else hi = m - 1; } return ans; };
const daysAgo = (last, n) => new Date(new Date(last + "T00:00:00Z").getTime() - n * 86400000).toISOString().slice(0, 10);
export function seriesStats(pts, bench) {
    if (!pts || pts.length < 2) return null;
    const last = pts[pts.length - 1];
    const back = (n) => { const i = atOrBefore(pts, daysAgo(last.d, n)); return i >= 0 && pts[0].d <= daysAgo(last.d, n - 7) ? pts[i].c : null; };
    const ret = (n) => { const b = back(n); return b ? (last.c / b - 1) * 100 : null; };
    const cagr = (n, yrs) => { const b = back(n); return b ? (Math.pow(last.c / b, 1 / yrs) - 1) * 100 : null; };
    const y1 = pts.filter(p => p.d > daysAgo(last.d, 365));
    let vol = null, mdd = null, hi52 = null, lo52 = null, beta = null;
    if (y1.length > 30) {
        const r = []; for (let i = 1; i < y1.length; i++) r.push(y1[i].c / y1[i - 1].c - 1);
        const m = r.reduce((a, b) => a + b, 0) / r.length;
        vol = Math.sqrt(r.reduce((a, b) => a + (b - m) ** 2, 0) / (r.length - 1)) * Math.sqrt(252) * 100;
        let peak = -Infinity; mdd = 0;
        y1.forEach(p => { peak = Math.max(peak, p.c); mdd = Math.min(mdd, (p.c / peak - 1) * 100); });
        hi52 = Math.max(...y1.map(p => p.c)); lo52 = Math.min(...y1.map(p => p.c));
        if (bench && bench.length > 30) {
            const bm = new Map(bench.map(p => [p.d, p.c]));
            const xs = [], ys = [];
            for (let i = 1; i < y1.length; i++) {
                const b0 = bm.get(y1[i - 1].d), b1 = bm.get(y1[i].d);
                if (b0 && b1) { xs.push(b1 / b0 - 1); ys.push(y1[i].c / y1[i - 1].c - 1); }
            }
            if (xs.length > 30) {
                const mx = xs.reduce((a, b) => a + b, 0) / xs.length, my = ys.reduce((a, b) => a + b, 0) / ys.length;
                let cov = 0, vx = 0; xs.forEach((x, i) => { cov += (x - mx) * (ys[i] - my); vx += (x - mx) ** 2; });
                beta = vx > 0 ? cov / vx : null;
            }
        }
    }
    return {
        last: last.c, lastDate: last.d,
        r1m: ret(30), r3m: ret(91), r6m: ret(182), r1y: ret(365), cagr3: cagr(1095, 3), cagr5: cagr(1826, 5),
        vol, mdd, beta, hi52, lo52, fromHi: hi52 ? (last.c / hi52 - 1) * 100 : null,
    };
}

function periodKey(p) {
    const s = String(p || "");
    if (/^\d{4}-\d{2}/.test(s)) return s.slice(0, 7);
    const d = Date.parse(/^\d/.test(s) ? s : `1 ${s}`);
    if (!isNaN(d)) { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}`; }
    return s;
}
function periodLabel(k) {
    const m = /^(\d{4})-(\d{2})$/.exec(k);
    if (!m) return k;
    return `${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(m[2]) - 1]} '${m[1].slice(2)}`;
}

/* ── Price chart ──────────────────────────────────────────────────────────── */
function PerfChart({ series, colors, T, height = 300 }) {
    const wrap = useRef(null);
    const [w, setW] = useState(800);
    const [hover, setHover] = useState(null);
    useEffect(() => {
        if (!wrap.current) return;
        const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e.contentRect.width))));
        ro.observe(wrap.current);
        return () => ro.disconnect();
    }, []);
    // Common date axis: union of dates; each line rebased to 100 at its first point.
    const { dates, lines, lo, hi } = useMemo(() => {
        const set = new Set();
        series.forEach(s => s.pts.forEach(p => set.add(p.d)));
        const dates = [...set].sort();
        const idx = Object.fromEntries(dates.map((d, i) => [d, i]));
        let lo = Infinity, hi = -Infinity;
        const lines = series.map(s => {
            if (!s.pts.length) return { ...s, vals: [] };
            const base = s.pts[0].c;
            const vals = new Array(dates.length).fill(null);
            s.pts.forEach(p => { const v = (p.c / base) * 100; vals[idx[p.d]] = v; lo = Math.min(lo, v); hi = Math.max(hi, v); });
            for (let i = 1; i < vals.length; i++) if (vals[i] == null && vals[i - 1] != null) vals[i] = vals[i - 1]; // carry over holidays
            return { ...s, vals };
        });
        return { dates, lines, lo: isFinite(lo) ? lo : 90, hi: isFinite(hi) ? hi : 110 };
    }, [series]);
    const pad = { l: 46, r: 14, t: 12, b: 26 };
    const span = Math.max(hi - lo, 4);
    const y0 = lo - span * 0.06, y1 = hi + span * 0.06;
    const X = i => pad.l + (dates.length > 1 ? (i / (dates.length - 1)) * (w - pad.l - pad.r) : 0);
    const Y = v => pad.t + (1 - (v - y0) / (y1 - y0)) * (height - pad.t - pad.b);
    const ticks = useMemo(() => {
        const step = (y1 - y0) / 4;
        return Array.from({ length: 5 }, (_, i) => y0 + step * i);
    }, [y0, y1]);
    const xTicks = useMemo(() => {
        if (dates.length < 2) return [];
        const n = w < 520 ? 3 : 5;
        return Array.from({ length: n }, (_, i) => Math.round((i / (n - 1)) * (dates.length - 1)));
    }, [dates, w]);
    const fmtD = d => { const x = new Date(d + "T00:00:00"); return x.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: dates.length > 400 ? "2-digit" : undefined }); };
    const onMove = e => {
        const r = e.currentTarget.getBoundingClientRect();
        const x = (e.touches ? e.touches[0].clientX : e.clientX) - r.left;
        const i = Math.round(((x - pad.l) / (w - pad.l - pad.r)) * (dates.length - 1));
        setHover(i >= 0 && i < dates.length ? i : null);
    };
    return (
        <div ref={wrap} className="cmp-chart">
            <svg width={w} height={height} onMouseMove={onMove} onMouseLeave={() => setHover(null)} onTouchMove={onMove} onTouchEnd={() => setHover(null)} style={{ display: "block" }}>
                {ticks.map((v, i) => (
                    <g key={i}>
                        <line x1={pad.l} x2={w - pad.r} y1={Y(v)} y2={Y(v)} stroke={T.borderSubtle || T.border} />
                        <text x={pad.l - 8} y={Y(v) + 4} textAnchor="end" fontSize="10.5" fill={T.muted} fontFamily={MONO}>{signed(v - 100, 0)}</text>
                    </g>
                ))}
                {y0 < 100 && y1 > 100 && <line x1={pad.l} x2={w - pad.r} y1={Y(100)} y2={Y(100)} stroke={T.borderStrong || T.border} strokeDasharray="3 4" />}
                {xTicks.map((i, k) => (
                    <text key={k} x={X(i)} y={height - 8} textAnchor={k === 0 ? "start" : k === xTicks.length - 1 ? "end" : "middle"} fontSize="10.5" fill={T.muted} fontFamily={SANS}>{fmtD(dates[i])}</text>
                ))}
                {lines.map((l, li) => {
                    let d = "";
                    l.vals.forEach((v, i) => { if (v == null) return; d += `${d ? "L" : "M"}${X(i).toFixed(1)},${Y(v).toFixed(1)}`; });
                    return <path key={l.ticker} d={d} fill="none" stroke={colors[li]} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />;
                })}
                {hover != null && (
                    <g>
                        <line x1={X(hover)} x2={X(hover)} y1={pad.t} y2={height - pad.b} stroke={T.borderStrong || T.border} />
                        {lines.map((l, li) => l.vals[hover] != null && <circle key={l.ticker} cx={X(hover)} cy={Y(l.vals[hover])} r="4" fill={colors[li]} stroke={T.card || T.surface} strokeWidth="2" />)}
                    </g>
                )}
            </svg>
            {hover != null && (
                <div className="cmp-tip" style={{ left: Math.min(Math.max(X(hover) + 12, 8), w - 180) }}>
                    <div className="cmp-tip-d">{fmtD(dates[hover])}</div>
                    {lines.map((l, li) => l.vals[hover] != null && (
                        <div key={l.ticker} className="cmp-tip-r"><i style={{ background: colors[li] }} /><span>{l.label || l.ticker}</span><b style={{ color: l.vals[hover] >= 100 ? T.pos : T.neg }}>{signed(l.vals[hover] - 100)}</b></div>
                    ))}
                </div>
            )}
        </div>
    );
}

/* ── Shareholding mini chart ──────────────────────────────────────────────── */
function MiniLines({ title, keys, data, tickers, colors, T }) {
    const w = 320, h = 150, pad = { l: 34, r: 8, t: 10, b: 22 };
    let lo = Infinity, hi = -Infinity;
    tickers.forEach(t => keys.forEach(k => { const v = data[t]?.[k]; if (v != null) { lo = Math.min(lo, v); hi = Math.max(hi, v); } }));
    if (!isFinite(lo)) return (
        <div className="cmp-mini"><div className="cmp-mini-t">{title}</div><div className="cmp-muted" style={{ fontSize: 12, padding: "40px 0", textAlign: "center" }}>No data</div></div>
    );
    const span = Math.max(hi - lo, 2);
    const y0 = Math.max(0, lo - span * 0.15), y1 = Math.min(100, hi + span * 0.15);
    const X = i => pad.l + (keys.length > 1 ? (i / (keys.length - 1)) * (w - pad.l - pad.r) : (w - pad.l - pad.r) / 2);
    const Y = v => pad.t + (1 - (v - y0) / (y1 - y0 || 1)) * (h - pad.t - pad.b);
    return (
        <div className="cmp-mini">
            <div className="cmp-mini-t">{title}</div>
            <svg viewBox={`0 0 ${w} ${h}`} width="100%" style={{ display: "block" }}>
                {[y0, (y0 + y1) / 2, y1].map((v, i) => (
                    <g key={i}><line x1={pad.l} x2={w - pad.r} y1={Y(v)} y2={Y(v)} stroke={T.borderSubtle || T.border} />
                        <text x={pad.l - 6} y={Y(v) + 3.5} textAnchor="end" fontSize="10" fill={T.muted} fontFamily={MONO}>{v.toFixed(0)}%</text></g>
                ))}
                <text x={X(0)} y={h - 6} fontSize="10" fill={T.muted} fontFamily={SANS}>{periodLabel(keys[0])}</text>
                <text x={X(keys.length - 1)} y={h - 6} textAnchor="end" fontSize="10" fill={T.muted} fontFamily={SANS}>{periodLabel(keys[keys.length - 1])}</text>
                {tickers.map((t, ti) => {
                    let d = "";
                    keys.forEach((k, i) => { const v = data[t]?.[k]; if (v == null) return; d += `${d ? "L" : "M"}${X(i).toFixed(1)},${Y(v).toFixed(1)}`; });
                    const last = [...keys].reverse().find(k => data[t]?.[k] != null);
                    return (
                        <g key={t}>
                            <path d={d} fill="none" stroke={colors[ti]} strokeWidth="2" strokeLinejoin="round" />
                            {last && <circle cx={X(keys.indexOf(last))} cy={Y(data[t][last])} r="3" fill={colors[ti]} />}
                        </g>
                    );
                })}
            </svg>
            <div className="cmp-mini-vals">
                {tickers.map((t, ti) => {
                    const ks = keys.filter(k => data[t]?.[k] != null);
                    if (!ks.length) return <span key={t}><i style={{ background: colors[ti] }} />—</span>;
                    const v = data[t][ks[ks.length - 1]], first = data[t][ks[0]];
                    const ch = v - first;
                    return <span key={t}><i style={{ background: colors[ti] }} /><b>{v.toFixed(1)}%</b><em style={{ color: Math.abs(ch) < 0.05 ? T.muted : ch > 0 ? T.pos : T.neg }}>{ch >= 0 ? "+" : "\u2212"}{Math.abs(ch).toFixed(1)}</em></span>;
                })}
            </div>
        </div>
    );
}

/* ── Page ─────────────────────────────────────────────────────────────────── */
export default function CompareModule({ T }) {
    const openTicker = useContext(OpenTickerContext);
    const isDark = /^#(0|1)/.test(String(T.bg || ""));
    const COLORS = isDark ? ["#60a5fa", "#fbbf24", "#34d399", "#f472b6"] : ["#2563eb", "#d97706", "#059669", "#db2777"];

    const [ratios, setRatios] = useState(null);
    const [ratioErr, setRatioErr] = useState("");
    const [tickers, setTickers] = useState(() => {
        try { const l = JSON.parse(localStorage.getItem(LS_KEY) || "[]"); return Array.isArray(l) ? l.slice(0, MAX) : []; } catch { return []; }
    });
    const [tech, setTech] = useState({});
    const [shp, setShp] = useState({});
    const [hist, setHist] = useState({});           // id -> 5y daily closes
    const [period, setPeriod] = useState("1Y");
    const [pricesLoading, setPricesLoading] = useState(false);
    const [idxAvail, setIdxAvail] = useState(null);  // index columns that have data
    const [showAll, setShowAll] = useState(false);
    const [q, setQ] = useState("");
    const [qOpen, setQOpen] = useState(false);
    const [qIdx, setQIdx] = useState(0);
    const inputRef = useRef(null);

    useEffect(() => {
        let live = true;
        loadRatios(false).then(r => { if (live) setRatios(r || []); }).catch(e => { if (live) { setRatios([]); setRatioErr(String(e.message || e)); } });
        return () => { live = false; };
    }, []);
    useEffect(() => {
        try { localStorage.setItem(LS_KEY, JSON.stringify(tickers)); } catch { /* ignore */ }
    }, [tickers]);
    useEffect(() => {
        const on = e => { if (Array.isArray(e.detail)) setTickers(e.detail.slice(0, MAX)); };
        window.addEventListener("te-compare-changed", on);
        return () => window.removeEventListener("te-compare-changed", on);
    }, []);

    // Which index columns actually have recent data (some, like Midcap 150, may be empty).
    useEffect(() => {
        let live = true;
        sb("index_prices?select=*&order=date.desc&limit=5").then(rows => {
            const ok = new Set();
            (rows || []).forEach(r => INDEX_META.forEach(([k]) => { if (num(r[k]) != null) ok.add(k); }));
            if (live) setIdxAvail(ok.size ? ok : null);
        }).catch(() => { if (live) setIdxAvail(null); });
        return () => { live = false; };
    }, []);
    const stocks = useMemo(() => tickers.filter(t => !isIndexId(t)), [tickers]);

    const byTicker = useMemo(() => {
        const m = {};
        (ratios || []).forEach(r => { if (r.ticker) m[r.ticker] = r; });
        return m;
    }, [ratios]);

    // Technicals + shareholding for the selected tickers (cached per ticker).
    useEffect(() => {
        const need = stocks.filter(t => !techCache[t] || !shpCache[t]);
        const apply = () => {
            setTech(Object.fromEntries(stocks.map(t => [t, techCache[t] || null])));
            setShp(Object.fromEntries(stocks.map(t => [t, shpCache[t] || []])));
        };
        if (!need.length) { apply(); return; }
        let live = true;
        (async () => {
            const [ta, sp] = await Promise.all([
                sb(`stock_analytics?ticker=in.${encodeURIComponent(inList(need))}&select=*`).catch(() => []),
                sb(`shareholding_pattern?ticker=in.${encodeURIComponent(inList(need))}&select=*&order=period.desc&limit=${need.length * 16}`).catch(() => []),
            ]);
            need.forEach(t => { techCache[t] = (ta || []).find(r => r.ticker === t) || {}; shpCache[t] = (sp || []).filter(r => r.ticker === t); });
            if (live) apply();
        })();
        return () => { live = false; };
    }, [stocks]);

    // Five years of daily closes per item (stocks and indices), plus Nifty 50 for beta.
    useEffect(() => {
        if (!tickers.length) { setHist({}); return; }
        let live = true;
        const ids = [...new Set([...tickers, "IDX:nifty_50"])];
        if (!ids.every(id => histCache[id])) setPricesLoading(true);
        Promise.all(ids.map(id => loadHist(id).catch(() => [])))
            .then(list => { if (live) { setHist(Object.fromEntries(ids.map((id, i) => [id, list[i]]))); setPricesLoading(false); } });
        return () => { live = false; };
    }, [tickers]);

    // Chart series for the chosen period: the common window, so every line starts on the same day.
    const chartSeries = useMemo(() => {
        const days = PERIODS.find(p => p[0] === period)[1];
        const from = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
        const firsts = tickers.map(t => (hist[t] || []).find(p => p.d >= from)?.d).filter(Boolean);
        const start = firsts.length ? firsts.sort().slice(-1)[0] : from;
        return tickers.map(t => ({ ticker: t, label: shortLabel(t), pts: (hist[t] || []).filter(p => p.d >= start) }));
    }, [hist, tickers, period]);

    const stats = useMemo(() => Object.fromEntries(tickers.map(t => [t, seriesStats(hist[t], t === "IDX:nifty_50" ? null : hist["IDX:nifty_50"])])), [hist, tickers]);

    const add = useCallback((t) => {
        setTickers(list => (list.includes(t) || list.length >= MAX ? list : [...list, t]));
        setQ(""); setQOpen(false); setQIdx(0);
    }, []);
    const remove = t => setTickers(list => list.filter(x => x !== t));

    const results = useMemo(() => {
        const s = q.trim().toUpperCase();
        if (!s) return [];
        const words = s.split(/\s+/);
        const idx = INDEX_META
            .filter(([k]) => !idxAvail || idxAvail.has(k))
            .filter(([k, label]) => !tickers.includes(`IDX:${k}`) && words.every(w => label.toUpperCase().includes(w) || k.toUpperCase().includes(w)))
            .slice(0, s.length <= 2 ? 0 : 4)
            .map(([k, label]) => ({ ticker: `IDX:${k}`, name: label, index: true }));
        if (!ratios) return idx;
        const starts = [], has = [];
        for (const r of ratios) {
            if (tickers.includes(r.ticker)) continue;
            const T0 = String(r.ticker || "").toUpperCase(), N = String(r.name || "").toUpperCase();
            if (T0.startsWith(s)) starts.push(r);
            else if (T0.includes(s) || N.includes(s)) has.push(r);
            if (starts.length >= 8) break;
        }
        const st = [...starts, ...has];
        // "nifty bank" → indices first; "TCS" → stocks first.
        return (/^NIFTY|INDEX/.test(s) ? [...idx, ...st] : [...st.slice(0, 5), ...idx, ...st.slice(5)]).slice(0, 8);
    }, [q, ratios, tickers, idxAvail]);

    const presets = useMemo(() => PRESETS.map(p => ({ ...p, t: p.t.filter(t => isIndexId(t) ? (!idxAvail || idxAvail.has(idxKey(t))) : (!ratios || byTicker[t])) })).filter(p => p.t.length >= 2), [ratios, byTicker, idxAvail]);

    // Metric rows with best-value marks.
    const metricRows = useMemo(() => {
        const list = METRICS.filter(m => !m.derived && m.kind !== "text" && m.kind !== "flags" && (showAll || KEY_METRICS.includes(m.key)));
        return GROUPS.map(g => ({
            group: g,
            rows: list.filter(m => m.group === g).map(m => {
                const vals = stocks.map(t => byTicker[t]?.[m.key]);
                let best = -1;
                if (m.dir && stocks.length > 1 && !["stage", "bool"].includes(m.kind)) {
                    const nums = vals.map(num);
                    const valid = nums.map((v, i) => [v, i]).filter(([v]) => v != null && !(m.key === "pe" && v <= 0));
                    if (valid.length >= 2) {
                        valid.sort((a, b) => (b[0] - a[0]) * m.dir);
                        if (valid[0][0] !== valid[1][0]) best = valid[0][1];
                    }
                }
                return { m, vals, best, empty: vals.every(v => v == null || v === "") };
            }).filter(r => !r.empty),
        })).filter(g => g.rows.length);
    }, [stocks, byTicker, showAll]);

    // Returns & risk rows (every item, stocks and indices).
    const riskRows = useMemo(() => RISK_ROWS.map(([k, label, dir, kind]) => {
        const vals = tickers.map(t => stats[t]?.[k] ?? null);
        let best = -1;
        if (dir && tickers.length > 1) {
            const valid = vals.map((v, i) => [v, i]).filter(([v]) => v != null);
            if (valid.length >= 2) { valid.sort((a, b) => (b[0] - a[0]) * dir); if (valid[0][0] !== valid[1][0]) best = valid[0][1]; }
        }
        return { k, label, kind, vals, best };
    }).filter(r => r.vals.some(v => v != null)), [stats, tickers]);

    // "Best on N of M": fundamentals (stocks only) + returns & risk (everyone), mapped back to tickers.
    const wins = useMemo(() => {
        const w = Object.fromEntries(tickers.map(t => [t, 0])); let total = 0;
        metricRows.forEach(g => g.rows.forEach(r => { if (r.best >= 0) { w[stocks[r.best]]++; total++; } }));
        riskRows.forEach(r => { if (r.best >= 0) { w[tickers[r.best]]++; total++; } });
        return { w, total };
    }, [metricRows, riskRows, tickers, stocks]);

    // Shareholding table → {ticker: {periodKey: {promoter, fii, dii}}}
    const shpData = useMemo(() => {
        const out = { promoter: {}, fii: {}, dii: {} }; const keys = new Set();
        stocks.forEach(t => {
            (shp[t] || []).forEach(r => {
                const k = periodKey(r.period); keys.add(k);
                ["promoter", "fii", "dii"].forEach(f => {
                    const v = num(r[f] ?? r[`${f}_pct`]);
                    if (v != null) { out[f][t] = out[f][t] || {}; out[f][t][k] = v; }
                });
            });
        });
        const sorted = [...keys].filter(Boolean).sort().slice(-8);
        return { out, keys: sorted };
    }, [shp, stocks]);

    const perfReturns = useMemo(() => chartSeries.map(({ pts: p }) => (p.length > 1 ? ((p[p.length - 1].c / p[0].c) - 1) * 100 : null)), [chartSeries]);

    const css = `
    .cmp { flex:1; min-height:0; overflow:auto; background:${T.bg}; color:${T.text}; font-family:${SANS}; width:100%; min-width:0; max-width:100vw; overflow-x:clip; }
    .cmp *, .cmp *::before, .cmp *::after { box-sizing:border-box; }
    .cmp-shell { width:min(100%, 1440px); margin:0 auto; padding:26px 28px 64px; }
    .cmp-muted { color:${T.muted}; }
    .cmp-eyebrow { display:inline-flex; align-items:center; gap:8px; font-family:${MONO}; font-size:11px; font-weight:600; letter-spacing:.12em; text-transform:uppercase; color:${T.accent}; }
    .cmp-eyebrow i { width:6px; height:6px; border-radius:50%; background:${T.accent}; box-shadow:0 0 0 3px ${T.accentFill}; }
    .cmp-h1 { margin:10px 0 0; font-size:30px; line-height:1.15; font-weight:700; letter-spacing:-0.025em; }
    .cmp-lede { margin:8px 0 0; font-size:14px; line-height:1.6; color:${T.subtext}; max-width:640px; }
    .cmp-card { background:${T.card || T.surface}; border:1px solid ${T.border}; border-radius:16px; padding:20px 22px; min-width:0;
      box-shadow:0 1px 2px ${T.shadow || "rgba(0,0,0,.06)"}, 0 8px 24px -16px ${T.shadow || "rgba(0,0,0,.12)"}; margin-bottom:16px; }
    .cmp-card-head { display:flex; justify-content:space-between; align-items:flex-start; gap:12px; margin-bottom:14px; flex-wrap:wrap; }
    .cmp-card-title { margin:0; font-size:15.5px; font-weight:650; letter-spacing:-0.01em; }
    .cmp-card-sub { margin:4px 0 0; font-size:12.5px; color:${T.subtext}; line-height:1.5; }

    .cmp-picker { position:sticky; top:0; z-index:15; padding:10px 0 12px; background:${T.bg}; margin:18px 0 4px; }
    .cmp-pick-card { display:flex; align-items:center; gap:8px; flex-wrap:wrap; padding:10px 12px; border:1px solid ${T.border}; border-radius:14px; background:${T.card || T.surface};
      box-shadow:0 1px 2px ${T.shadow || "rgba(0,0,0,.06)"}; }
    .cmp-chip { display:inline-flex; align-items:center; gap:8px; height:34px; padding:0 6px 0 12px; border-radius:10px; border:1px solid ${T.border}; background:${T.cardAlt || T.bg};
      font-family:${MONO}; font-size:13px; font-weight:600; white-space:nowrap; }
    .cmp-chip i { width:9px; height:9px; border-radius:50%; }
    .cmp-chip button { width:24px; height:24px; border:0; border-radius:7px; background:transparent; color:${T.muted}; cursor:pointer; font-size:16px; line-height:1; }
    .cmp-chip button:hover { background:${T.hover || T.mutedFill}; color:${T.text}; }
    .cmp-search { position:relative; flex:1 1 220px; min-width:180px; }
    .cmp-search input { width:100%; height:34px; border-radius:10px; border:1px solid ${T.inputBorder || T.border}; background:${T.inputBg || T.cardAlt}; color:${T.text};
      padding:0 12px 0 34px; font:13px ${SANS}; outline:none; }
    .cmp-search input:focus { border-color:${T.inputFocus || T.accent}; box-shadow:0 0 0 3px ${T.accentFill}; }
    .cmp-search svg { position:absolute; left:11px; top:10px; color:${T.muted}; }
    .cmp-drop { position:absolute; left:0; right:0; top:40px; background:${T.card || T.surface}; border:1px solid ${T.border}; border-radius:12px; overflow:hidden; z-index:30;
      box-shadow:0 16px 40px -12px ${T.shadow || "rgba(0,0,0,.25)"}; }
    .cmp-drop button { display:flex; width:100%; align-items:center; justify-content:space-between; gap:10px; padding:9px 12px; border:0; background:transparent; color:${T.text};
      cursor:pointer; text-align:left; font:13px ${SANS}; }
    .cmp-drop button.on, .cmp-drop button:hover { background:${T.hover || T.mutedFill}; }
    .cmp-drop b { font-family:${MONO}; font-weight:600; }
    .cmp-drop span { color:${T.muted}; font-size:12px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .cmp-count { font-family:${MONO}; font-size:11.5px; color:${T.muted}; margin-left:auto; padding:0 4px; white-space:nowrap; }
    .cmp-presets { display:flex; gap:6px; flex-wrap:wrap; margin-top:10px; align-items:center; }
    .cmp-presets span { font-size:12px; color:${T.muted}; margin-right:2px; }
    .cmp-presets button { height:28px; padding:0 11px; border-radius:8px; border:1px solid ${T.border}; background:transparent; color:${T.subtext}; font:500 12px ${SANS}; cursor:pointer; }
    .cmp-presets button:hover { color:${T.text}; border-color:${T.borderStrong || T.border}; }

    .cmp-cols { display:grid; grid-template-columns:repeat(var(--n), minmax(0, 1fr)); gap:14px; margin-bottom:16px; }
    .cmp-snap { position:relative; padding:18px 18px 16px; border-radius:16px; border:1px solid ${T.border}; background:${T.card || T.surface}; min-width:0; cursor:pointer;
      box-shadow:0 1px 2px ${T.shadow || "rgba(0,0,0,.06)"}; transition:transform .15s, box-shadow .15s; overflow:hidden; }
    .cmp-snap:hover { transform:translateY(-2px); box-shadow:0 12px 28px -16px ${T.shadow || "rgba(0,0,0,.3)"}; }
    .cmp-snap::before { content:""; position:absolute; left:0; right:0; top:0; height:3px; background:var(--c); }
    .cmp-snap-tk { display:flex; align-items:center; gap:8px; font-family:${MONO}; font-size:15px; font-weight:600; }
    .cmp-snap-tk i { width:9px; height:9px; border-radius:50%; background:var(--c); }
    .cmp-snap-nm { font-size:12.5px; color:${T.subtext}; margin-top:2px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
    .cmp-snap-ind { font-size:11.5px; color:${T.muted}; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
    .cmp-snap-px { display:flex; align-items:baseline; gap:8px; margin:12px 0 10px; }
    .cmp-snap-px b { font-family:${MONO}; font-size:22px; font-weight:600; letter-spacing:-0.02em; }
    .cmp-snap-grid { display:grid; grid-template-columns:1fr 1fr; gap:8px 12px; font-size:12px; }
    .cmp-snap-grid span { color:${T.muted}; display:block; font-size:11px; }
    .cmp-snap-grid b { font-family:${MONO}; font-weight:600; font-size:13px; }
    .cmp-score { margin-top:12px; }
    .cmp-score-top { display:flex; justify-content:space-between; font-size:11.5px; color:${T.muted}; }
    .cmp-score-top b { font-family:${MONO}; color:${T.text}; }
    .cmp-bar { height:6px; border-radius:99px; background:${isDark ? "rgba(255,255,255,0.08)" : "rgba(18,22,31,0.07)"}; overflow:hidden; margin-top:5px; }
    .cmp-bar i { display:block; height:100%; border-radius:99px; background:var(--c); }
    .cmp-wins { margin-top:10px; font-size:11.5px; color:${T.subtext}; }
    .cmp-wins b { font-family:${MONO}; color:var(--c); }

    .cmp-tabs { display:flex; gap:2px; padding:3px; border-radius:10px; border:1px solid ${T.border}; background:${T.mutedFill || T.cardAlt}; }
    .cmp-tabs button { height:28px; padding:0 12px; border:0; border-radius:7px; background:transparent; color:${T.muted}; font:600 12px ${SANS}; cursor:pointer; }
    .cmp-tabs button.on { background:${T.card || T.surface}; color:${T.text}; box-shadow:0 1px 2px rgba(0,0,0,.12), 0 0 0 1px ${T.border}; }
    .cmp-chart { position:relative; width:100%; }
    .cmp-tip { position:absolute; top:8px; min-width:160px; padding:9px 11px; border-radius:10px; background:${T.card || T.surface}; border:1px solid ${T.border};
      box-shadow:0 12px 28px -12px ${T.shadow || "rgba(0,0,0,.3)"}; pointer-events:none; font-size:12px; }
    .cmp-tip-d { color:${T.muted}; font-size:11px; margin-bottom:5px; }
    .cmp-tip-r { display:grid; grid-template-columns:10px 1fr auto; gap:8px; align-items:center; padding:1px 0; }
    .cmp-tip-r i { width:8px; height:8px; border-radius:50%; }
    .cmp-tip-r span { font-family:${MONO}; }
    .cmp-tip-r b { font-family:${MONO}; font-weight:600; }
    .cmp-legend { display:flex; flex-wrap:wrap; gap:8px 18px; margin-top:10px; font-size:12.5px; }
    .cmp-legend span { display:inline-flex; align-items:center; gap:7px; }
    .cmp-legend i { width:14px; height:3px; border-radius:2px; }
    .cmp-legend b { font-family:${MONO}; font-weight:600; }

    .cmp-table-wrap { margin:0 -22px -20px; overflow-x:auto; border-top:1px solid ${T.border}; }
    .cmp-table { width:100%; border-collapse:separate; border-spacing:0; font-size:13px; min-width:calc(220px + var(--n) * 140px); }
    .cmp-table th, .cmp-table td { padding:9px 14px; border-bottom:1px solid ${T.borderSubtle || T.border}; text-align:right; white-space:nowrap; }
    .cmp-table th:first-child, .cmp-table td:first-child { text-align:left; padding-left:22px; position:sticky; left:0; background:${T.card || T.surface}; z-index:1; }
    .cmp-table td:last-child, .cmp-table th:last-child { padding-right:22px; }
    .cmp-table thead th { position:sticky; top:0; z-index:2; background:${T.tableHead || T.cardAlt}; font-family:${MONO}; font-size:12.5px; font-weight:600; }
    .cmp-table thead th:first-child { z-index:3; background:${T.tableHead || T.cardAlt}; font-family:${SANS}; font-size:10.5px; letter-spacing:.06em; text-transform:uppercase; color:${T.muted}; }
    .cmp-table thead th i { display:inline-block; width:8px; height:8px; border-radius:50%; margin-right:7px; vertical-align:middle; }
    .cmp-table .grp td { background:${T.cardAlt || T.bg}; font-size:10.5px; font-weight:600; letter-spacing:.08em; text-transform:uppercase; color:${T.muted}; padding-top:12px; }
    .cmp-table .grp td:first-child { background:${T.cardAlt || T.bg}; }
    .cmp-table td.v { font-family:${MONO}; font-variant-numeric:tabular-nums; }
    .cmp-table td.best { color:${T.pos}; font-weight:700; }
    .cmp-table td.best span { padding:2px 7px; border-radius:6px; background:${T.posFill}; }
    .cmp-table tbody tr:not(.grp):hover td { background:${T.tableHover || T.hover}; }
    .cmp-mlabel { color:${T.subtext}; }
    .cmp-toggle { display:inline-flex; align-items:center; gap:8px; font-size:12.5px; color:${T.subtext}; cursor:pointer; user-select:none; }
    .cmp-toggle input { accent-color:${T.accent}; }

    .cmp-minis { display:grid; grid-template-columns:repeat(3, minmax(0,1fr)); gap:14px; }
    .cmp-mini { padding:12px 14px; border-radius:14px; border:1px solid ${T.borderSubtle || T.border}; background:${T.cardAlt || T.bg}; min-width:0; }
    .cmp-mini-t { font-size:12.5px; font-weight:600; margin-bottom:6px; }
    .cmp-mini-vals { display:flex; flex-wrap:wrap; gap:4px 14px; margin-top:6px; font-size:12px; }
    .cmp-mini-vals span { display:inline-flex; align-items:center; gap:6px; }
    .cmp-mini-vals i { width:8px; height:8px; border-radius:50%; }
    .cmp-mini-vals b { font-family:${MONO}; font-weight:600; }
    .cmp-mini-vals em { font-style:normal; font-family:${MONO}; font-size:11px; }

    .cmp-chip.idx { font-family:${SANS}; font-weight:600; }
    .cmp-badge { flex-shrink:0; font-size:10.5px; font-weight:600; letter-spacing:.04em; text-transform:uppercase; padding:2px 7px; border-radius:6px;
      color:${T.accent}; background:${T.accentFill}; }
    .cmp-drop .cmp-idx-name { font-family:${SANS}; }
    .cmp-snap.idx { cursor:default; }
    .cmp-snap.idx:hover { transform:none; }
    .cmp-range { position:relative; height:6px; border-radius:99px; margin-top:7px;
      background:linear-gradient(90deg, ${T.negFill}, ${isDark ? "rgba(255,255,255,0.08)" : "rgba(18,22,31,0.07)"}, ${T.posFill}); }
    .cmp-range i { position:absolute; top:-3px; width:12px; height:12px; margin-left:-6px; border-radius:50%; background:var(--c); border:2px solid ${T.card || T.surface}; box-shadow:0 1px 3px rgba(0,0,0,.25); }
    .cmp-empty { text-align:center; padding:56px 20px 40px; }
    .cmp-empty h3 { margin:14px 0 6px; font-size:18px; }
    .cmp-empty p { margin:0 auto 18px; max-width:460px; color:${T.subtext}; font-size:13.5px; line-height:1.6; }
    .cmp-empty-ico { width:56px; height:56px; margin:0 auto; border-radius:16px; display:flex; align-items:center; justify-content:center; background:${T.accentFill}; color:${T.accent}; }
    .cmp-empty .cmp-presets { justify-content:center; }
    .cmp-skel { height:14px; border-radius:6px; background:${T.skeletonBase || T.mutedFill}; }

    @media (max-width: 1100px) { .cmp-minis { grid-template-columns:1fr 1fr; } }
    @media (max-width: 860px) {
      .cmp-cols { grid-auto-flow:column; grid-template-columns:none; grid-auto-columns:minmax(230px, 1fr); overflow-x:auto; scroll-snap-type:x mandatory; padding-bottom:4px; contain:inline-size; }
      .cmp-snap { scroll-snap-align:start; }
    }
    @media (max-width: 640px) {
      .cmp-shell { padding:18px 14px 48px; }
      .cmp-h1 { font-size:24px; }
      .cmp-lede { font-size:13px; }
      .cmp-card { padding:16px; border-radius:14px; }
      .cmp-picker { position:static; margin:14px 0 4px; padding:0 0 10px; }
      .cmp-pick-card { padding:8px; gap:6px; }
      .cmp-chip { height:30px; font-size:12px; padding:0 4px 0 10px; gap:6px; }
      .cmp-search { flex-basis:100%; }
      .cmp-table-wrap { margin:0 -16px -16px; contain:inline-size; }
      .cmp-table { font-size:12.5px; min-width:calc(124px + var(--n) * 92px); }
      .cmp-table th, .cmp-table td { padding:8px 10px; }
      .cmp-table th:first-child, .cmp-table td:first-child { padding-left:16px; width:124px; max-width:124px; white-space:normal; line-height:1.3; }
      .cmp-table thead th { font-size:11.5px; }
      .cmp-minis { grid-template-columns:1fr; }
      .cmp-snap:hover { transform:none; }
      .cmp-count { display:none; }
    }`;

    const n = tickers.length;
    const searchBox = (
        <div className="cmp-search">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
            <input ref={inputRef} value={q} disabled={n >= MAX}
                placeholder={n >= MAX ? "Remove one to add another" : "Add a stock or index — e.g. TCS, Nifty Bank"}
                onChange={e => { setQ(e.target.value); setQOpen(true); setQIdx(0); }}
                onFocus={() => setQOpen(true)} onBlur={() => setTimeout(() => setQOpen(false), 150)}
                onKeyDown={e => {
                    if (e.key === "ArrowDown") { e.preventDefault(); setQIdx(i => Math.min(i + 1, results.length - 1)); }
                    else if (e.key === "ArrowUp") { e.preventDefault(); setQIdx(i => Math.max(i - 1, 0)); }
                    else if (e.key === "Enter" && results[qIdx]) add(results[qIdx].ticker);
                    else if (e.key === "Escape") { setQ(""); setQOpen(false); }
                }}
                aria-label="Add a stock or index to compare" autoComplete="off" spellCheck={false} />
            {qOpen && results.length > 0 && (
                <div className="cmp-drop" role="listbox">
                    {results.map((r, i) => (
                        <button key={r.ticker} type="button" className={i === qIdx ? "on" : ""} onMouseDown={e => { e.preventDefault(); add(r.ticker); }}>
                            {r.index ? <><b className="cmp-idx-name">{r.name}</b><span className="cmp-badge">Index</span></> : <><b>{r.ticker}</b><span>{r.name}</span></>}
                        </button>
                    ))}
                </div>
            )}
        </div>
    );

    return (
        <div className="cmp"><style>{css}</style>
            <div className="cmp-shell">
                <header>
                    <div className="cmp-eyebrow"><i />FinEdge · Compare</div>
                    <h1 className="cmp-h1">Compare stocks & indices</h1>
                    <p className="cmp-lede">Put up to four companies or NSE indices side by side: price performance, returns and risk, valuation, growth, balance sheet, ownership trend and RS, with the best figure on each line highlighted.</p>
                </header>

                <div className="cmp-picker">
                    <div className="cmp-pick-card">
                        {tickers.map((t, i) => (
                            <span key={t} className={`cmp-chip${isIndexId(t) ? " idx" : ""}`}><i style={{ background: COLORS[i] }} />{shortLabel(t)}
                                <button type="button" aria-label={`Remove ${shortLabel(t)}`} onClick={() => remove(t)}>{"\u00d7"}</button>
                            </span>
                        ))}
                        {searchBox}
                        <span className="cmp-count">{n} / {MAX}</span>
                    </div>
                    {n > 0 && n < MAX && (
                        <div className="cmp-presets">
                            <span>{n < 2 ? "Add at least one more to compare, or a benchmark:" : "Add a benchmark:"}</span>
                            {BENCHMARKS.filter(b => !tickers.includes(b) && (!idxAvail || idxAvail.has(idxKey(b)))).map(b => (
                                <button key={b} type="button" onClick={() => add(b)}>+ {shortLabel(b)}</button>
                            ))}
                        </div>
                    )}
                </div>

                {ratioErr && <div className="cmp-card" style={{ color: T.neg, background: T.negFill }}>Couldn't load the stock list: {ratioErr}</div>}

                {n === 0 ? (
                    <div className="cmp-card cmp-empty">
                        <div className="cmp-empty-ico">
                            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 20V10M12 20V4M6 20v-6" /></svg>
                        </div>
                        <h3>Pick stocks or indices to compare</h3>
                        <p>Search above for 2 to 4 companies or NSE indices (try “Nifty Bank”), or start with a ready-made group.</p>
                        <div className="cmp-presets">
                            {presets.map(p => <button key={p.label} type="button" onClick={() => setTickers(p.t.slice(0, MAX))}>{p.label}</button>)}
                        </div>
                    </div>
                ) : (
                    <>
                        {/* Snapshot cards */}
                        <div className="cmp-cols" style={{ "--n": n }}>
                            {tickers.map((t, i) => {
                                if (isIndexId(t)) {
                                    const st = stats[t];
                                    const pos = st && st.hi52 > st.lo52 ? ((st.last - st.lo52) / (st.hi52 - st.lo52)) * 100 : null;
                                    const col = (v) => (v == null ? T.muted : v >= 0 ? T.pos : T.neg);
                                    return (
                                        <div key={t} className="cmp-snap idx" style={{ "--c": COLORS[i], cursor: "default" }}>
                                            <div className="cmp-snap-tk"><i />{shortLabel(t)}</div>
                                            <div className="cmp-snap-nm">NSE index</div>
                                            <div className="cmp-snap-ind">{st ? `Close on ${new Date(st.lastDate + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}` : "\u00a0"}</div>
                                            <div className="cmp-snap-px">
                                                <b>{st ? st.last.toLocaleString("en-IN", { maximumFractionDigits: 2 }) : "\u2014"}</b>
                                                <span style={{ fontFamily: MONO, fontSize: 12.5, color: col(st?.r1y) }}>{st?.r1y == null ? "" : `${signed(st.r1y)} 1Y`}</span>
                                            </div>
                                            <div className="cmp-snap-grid">
                                                <div><span>1M return</span><b style={{ color: col(st?.r1m) }}>{signed(st?.r1m ?? null)}</b></div>
                                                <div><span>3M return</span><b style={{ color: col(st?.r3m) }}>{signed(st?.r3m ?? null)}</b></div>
                                                <div><span>3Y CAGR</span><b style={{ color: col(st?.cagr3) }}>{signed(st?.cagr3 ?? null)}</b></div>
                                                <div><span>Volatility (1Y)</span><b>{st?.vol == null ? "\u2014" : `${st.vol.toFixed(1)}%`}</b></div>
                                                <div><span>From 52W high</span><b>{signed(st?.fromHi ?? null)}</b></div>
                                                <div><span>Max drawdown</span><b style={{ color: st?.mdd != null && st.mdd < -15 ? T.neg : T.text }}>{signed(st?.mdd ?? null)}</b></div>
                                            </div>
                                            <div className="cmp-score">
                                                <div className="cmp-score-top"><span>52-week range</span><b>{pos == null ? "\u2014" : `${Math.round(pos)}%`}</b></div>
                                                <div className="cmp-range"><i style={{ left: `${pos ?? 0}%` }} /></div>
                                                {st?.hi52 ? <div className="cmp-score-top" style={{ marginTop: 4 }}><span>{st.lo52.toLocaleString("en-IN", { maximumFractionDigits: 0 })}</span><span>{st.hi52.toLocaleString("en-IN", { maximumFractionDigits: 0 })}</span></div> : null}
                                            </div>
                                            {n > 1 && wins.total > 0 && <div className="cmp-wins">Best on <b>{wins.w[t]}</b> of {wins.total} metrics</div>}
                                        </div>
                                    );
                                }
                                const r = byTicker[t] || {}, a = tech[t] || {};
                                const px = num(a.close) ?? num(r.current_price);
                                const st = stats[t];   // same prices as the chart, so the numbers agree
                                const ret12 = st?.r1y ?? num(a.ret_12m), ret3 = st?.r3m ?? num(a.ret_3m), rs = num(a.rs_rating) ?? num(r.rs_rating);
                                const stage = (a.trend || r.trend || "").toString().toLowerCase();
                                const fromHi = st?.fromHi ?? num(a.pct_from_high);
                                const score = num(r.overall_score);
                                return (
                                    <div key={t} className="cmp-snap" style={{ "--c": COLORS[i] }} onClick={() => openTicker && openTicker(t)} role="button" tabIndex={0}
                                        onKeyDown={e => { if (e.key === "Enter" && openTicker) openTicker(t); }}>
                                        <div className="cmp-snap-tk"><i />{t}</div>
                                        <div className="cmp-snap-nm">{r.name || "\u2014"}</div>
                                        <div className="cmp-snap-ind">{[r.sector, r.industry].filter(Boolean).join(" · ") || "\u00a0"}</div>
                                        <div className="cmp-snap-px">
                                            <b>{price(px)}</b>
                                            <span style={{ fontFamily: MONO, fontSize: 12.5, color: ret12 == null ? T.muted : ret12 >= 0 ? T.pos : T.neg }}>{ret12 == null ? "" : `${signed(ret12)} 1Y`}</span>
                                        </div>
                                        <div className="cmp-snap-grid">
                                            <div><span>Market cap</span><b>{cr(num(r.market_cap_cr) ?? num(a.market_cap_cr))}</b></div>
                                            <div><span>3M return</span><b style={{ color: ret3 == null ? T.muted : ret3 >= 0 ? T.pos : T.neg }}>{signed(ret3)}</b></div>
                                            <div><span>RS rating</span><b style={{ color: rs == null ? T.muted : rs >= 70 ? T.pos : rs < 30 ? T.neg : T.text }}>{rs ?? "\u2014"}</b></div>
                                            <div><span>Stage</span><b style={{ color: stage === "stage2" ? T.pos : stage === "stage4" ? T.neg : T.text }}>{STAGE[stage] || "\u2014"}</b></div>
                                            <div><span>From 52W high</span><b>{fromHi == null ? "\u2014" : signed(fromHi)}</b></div>
                                            <div><span>P/E</span><b>{num(r.pe) == null ? "\u2014" : num(r.pe).toFixed(1)}</b></div>
                                        </div>
                                        <div className="cmp-score">
                                            <div className="cmp-score-top"><span>Overall score</span><b>{score == null ? "\u2014" : Math.round(score)}</b></div>
                                            <div className="cmp-bar"><i style={{ width: `${score ?? 0}%` }} /></div>
                                        </div>
                                        {n > 1 && wins.total > 0 && <div className="cmp-wins">Best on <b>{wins.w[t]}</b> of {wins.total} metrics</div>}
                                    </div>
                                );
                            })}
                        </div>

                        {/* Performance */}
                        <section className="cmp-card">
                            <div className="cmp-card-head">
                                <div>
                                    <h3 className="cmp-card-title">Price performance</h3>
                                    <p className="cmp-card-sub">Each line starts at 0% on the first day of the period, so the gaps show who did better.</p>
                                </div>
                                <div className="cmp-tabs" role="tablist">
                                    {PERIODS.map(([p]) => <button key={p} type="button" className={period === p ? "on" : ""} onClick={() => setPeriod(p)}>{p}</button>)}
                                </div>
                            </div>
                            {pricesLoading && !chartSeries.some(s => s.pts.length) ? <div className="cmp-skel" style={{ height: 300 }} /> : (
                                <div style={{ opacity: pricesLoading ? 0.55 : 1, transition: "opacity .2s" }}>
                                    <PerfChart T={T} colors={COLORS} series={chartSeries} height={window.innerWidth < 640 ? 230 : 300} />
                                </div>
                            )}
                            <div className="cmp-legend">
                                {tickers.map((t, i) => (
                                    <span key={t}><i style={{ background: COLORS[i] }} />{shortLabel(t)}
                                        <b style={{ color: perfReturns[i] == null ? T.muted : perfReturns[i] >= 0 ? T.pos : T.neg }}>{perfReturns[i] == null ? "no data" : signed(perfReturns[i])}</b>
                                    </span>
                                ))}
                            </div>
                        </section>

                        {/* Returns & risk (stocks and indices) */}
                        <section className="cmp-card">
                            <div className="cmp-card-head">
                                <div>
                                    <h3 className="cmp-card-title">Returns & risk</h3>
                                    <p className="cmp-card-sub">From daily closing prices. Index figures are price returns (no dividends). Beta: how much it has moved for each 1% move in the Nifty 50 over the last year.</p>
                                </div>
                            </div>
                            <div className="cmp-table-wrap">
                                <table className="cmp-table" style={{ "--n": n }}>
                                    <thead>
                                        <tr>
                                            <th>Metric</th>
                                            {tickers.map((t, i) => <th key={t}><i style={{ background: COLORS[i] }} />{shortLabel(t)}</th>)}
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {riskRows.length === 0 ? Array.from({ length: 6 }, (_, k) => (
                                            <tr key={k}><td><div className="cmp-skel" style={{ width: 120 }} /></td>{tickers.map(t => <td key={t}><div className="cmp-skel" style={{ width: 60, marginLeft: "auto" }} /></td>)}</tr>
                                        )) : riskRows.map(r => (
                                            <tr key={r.k}>
                                                <td className="cmp-mlabel">{r.label}</td>
                                                {r.vals.map((v, i) => (
                                                    <td key={tickers[i]} className={`v${i === r.best ? " best" : ""}`}>
                                                        {v == null ? <span className="cmp-muted">{"\u2014"}</span> : <span>{r.kind === "x2" ? v.toFixed(2) : r.kind === "pct" ? `${v.toFixed(1)}%` : signed(v)}</span>}
                                                    </td>
                                                ))}
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </section>

                        {/* Metrics (stocks only) */}
                        {stocks.length > 0 && <section className="cmp-card">
                            <div className="cmp-card-head">
                                <div>
                                    <h3 className="cmp-card-title">Fundamentals side by side</h3>
                                    <p className="cmp-card-sub">The best figure on each line is highlighted in green. P/E ignores loss-makers.{stocks.length < n ? " Indices aren't listed here, as they have no company financials." : ""}</p>
                                </div>
                                <label className="cmp-toggle"><input type="checkbox" checked={showAll} onChange={e => setShowAll(e.target.checked)} />Show all metrics</label>
                            </div>
                            <div className="cmp-table-wrap">
                                <table className="cmp-table" style={{ "--n": stocks.length }}>
                                    <thead>
                                        <tr>
                                            <th>Metric</th>
                                            {stocks.map(t => <th key={t}><i style={{ background: COLORS[tickers.indexOf(t)] }} />{t}</th>)}
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {!ratios ? Array.from({ length: 8 }, (_, k) => (
                                            <tr key={k}><td><div className="cmp-skel" style={{ width: 120 }} /></td>{stocks.map(t => <td key={t}><div className="cmp-skel" style={{ width: 60, marginLeft: "auto" }} /></td>)}</tr>
                                        )) : metricRows.map(g => [
                                            <tr className="grp" key={g.group}><td>{g.group}</td>{stocks.map(t => <td key={t} />)}</tr>,
                                            ...g.rows.map(({ m, vals, best }) => (
                                                <tr key={m.key}>
                                                    <td className="cmp-mlabel" title={m.desc}>{m.label}</td>
                                                    {vals.map((v, i) => {
                                                        const txt = fmtValue(m, v);
                                                        return <td key={stocks[i]} className={`v${i === best ? " best" : ""}`}>{txt ? <span>{txt}</span> : <span className="cmp-muted">{"\u2014"}</span>}</td>;
                                                    })}
                                                </tr>
                                            )),
                                        ])}
                                    </tbody>
                                </table>
                            </div>
                        </section>}

                        {/* Shareholding (stocks only) */}
                        {stocks.length > 0 && <section className="cmp-card">
                            <div className="cmp-card-head">
                                <div>
                                    <h3 className="cmp-card-title">Shareholding trend</h3>
                                    <p className="cmp-card-sub">
                                        {shpData.keys.length ? `Last ${shpData.keys.length} quarters, ${periodLabel(shpData.keys[0])} to ${periodLabel(shpData.keys[shpData.keys.length - 1])}. Small number = change over the period, in percentage points.` : "Quarterly shareholding filings."}
                                    </p>
                                </div>
                            </div>
                            {shpData.keys.length ? (
                                <div className="cmp-minis">
                                    <MiniLines title="Promoters" keys={shpData.keys} data={shpData.out.promoter} tickers={stocks} colors={stocks.map(t => COLORS[tickers.indexOf(t)])} T={T} />
                                    <MiniLines title="FIIs" keys={shpData.keys} data={shpData.out.fii} tickers={stocks} colors={stocks.map(t => COLORS[tickers.indexOf(t)])} T={T} />
                                    <MiniLines title="DIIs (mutual funds, insurers)" keys={shpData.keys} data={shpData.out.dii} tickers={stocks} colors={stocks.map(t => COLORS[tickers.indexOf(t)])} T={T} />
                                </div>
                            ) : <div className="cmp-muted" style={{ fontSize: 13 }}>No shareholding history for these stocks yet.</div>}
                        </section>}
                        <div className="cmp-muted" style={{ fontSize: 11.5 }}>Data from TradeEdge's end-of-day tables. For research only, not investment advice.</div>
                    </>
                )}
            </div>
        </div>
    );
}
