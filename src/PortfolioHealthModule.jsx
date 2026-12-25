// PortfolioHealthModule.jsx — Journal › Portfolio Health
//
// Ties the user's open holdings to TradeEdge's market data:
//   sector / industry concentration (vs Nifty 500), holdings in lagging industries,
//   200-DMA breaks, weighted P/E · ROE · ROCE · D/E · yield · beta vs Nifty 500,
//   a 0–100 health score and a "what to review" list.
//
// Data: holdings from the `portfolio` table (or open trades / a sample in demo mode),
// market data from one RPC: get_holdings_health(p_tickers) — see portfolio_health_backend.sql.

import { useState, useEffect, useMemo, useCallback, useContext, useRef } from "react";
import { OpenTickerContext } from "./StockDashboard";

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;

const SANS = "'IBM Plex Sans', system-ui, sans-serif";
const MONO = "'IBM Plex Mono', ui-monospace, monospace";

// Shown in demo mode (the demo journal has no open trades).
const DEMO_HOLDINGS = [
    { ticker: "HDFCBANK", qty: 120, cost: 1520 }, { ticker: "RELIANCE", qty: 60, cost: 2450 },
    { ticker: "TCS", qty: 25, cost: 3650 }, { ticker: "INFY", qty: 70, cost: 1480 },
    { ticker: "BEL", qty: 400, cost: 210 }, { ticker: "TATAMOTORS", qty: 90, cost: 780 },
    { ticker: "DIXON", qty: 8, cost: 9800 }, { ticker: "SUNPHARMA", qty: 50, cost: 1180 },
    { ticker: "ITC", qty: 200, cost: 410 }, { ticker: "POLYCAB", qty: 14, cost: 5200 },
];

const num = (v) => (v === null || v === undefined || v === "" || !isFinite(Number(v)) ? null : Number(v));
const clamp = (v, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, v));
const inr = (v) => v === null ? "—" : "\u20B9" + Math.round(v).toLocaleString("en-IN");
const inrCompact = (v) => {
    if (v === null) return "—";
    const a = Math.abs(v);
    if (a >= 1e7) return `\u20B9${(v / 1e7).toFixed(2)} Cr`;
    if (a >= 1e5) return `\u20B9${(v / 1e5).toFixed(2)} L`;
    return inr(v);
};
const pct = (v, d = 1) => v === null ? "—" : `${v.toFixed(d)}%`;
const signed = (v, d = 1, unit = "%") => v === null ? "—" : `${v >= 0 ? "+" : "\u2212"}${Math.abs(v).toFixed(d)}${unit}`;
const STAGE = { stage1: "Stage 1", stage2: "Stage 2", stage3: "Stage 3", stage4: "Stage 4" };
const QUAD = { LEADING: "Leading", IMPROVING: "Improving", WEAKENING: "Weakening", LAGGING: "Lagging" };

/* ── Data loading ─────────────────────────────────────────────────────────── */
async function sbFetch(path, token, opts = {}) {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
        ...opts,
        headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token || SUPABASE_ANON_KEY}`, "Content-Type": "application/json", ...(opts.headers || {}) },
        signal: AbortSignal.timeout(15000),
    });
    const text = await res.text();
    if (!res.ok) {
        let msg = text;
        try { msg = JSON.parse(text).message || text; } catch { /* plain text */ }
        throw new Error(msg || `HTTP ${res.status}`);
    }
    return text ? JSON.parse(text) : null;
}

// Last result per user, so the page opens instantly and refreshes in the background.
const CACHE_VER = "te_ph_cache_v2_";
const memCache = {};
function readCache(key) {
    if (memCache[key]) return memCache[key];
    try {
        const raw = localStorage.getItem(CACHE_VER + key);
        if (!raw) return null;
        const c = JSON.parse(raw);
        if (!c || !Array.isArray(c.positions) || !c.health) return null;
        memCache[key] = c;
        return c;
    } catch { return null; }
}
function writeCache(key, c) {
    memCache[key] = c;
    try { localStorage.setItem(CACHE_VER + key, JSON.stringify(c)); } catch { /* storage full or blocked */ }
}
const fetchHealth = (tickers) =>
    sbFetch("rpc/get_holdings_health", null, { method: "POST", body: JSON.stringify({ p_tickers: tickers }) });

// Industry status and rank come from the Industry Rotation module, so both pages always show the same label.
// (get_holdings_health returns industry_rotation_mv.quadrant, which compares industries with a cap-weighted
// index and marks nearly all of them Lagging.) Loaded on demand; shares that page's 10-minute cache.
const fetchRotation = () => Promise.race([
    import("./IndustryRotationModule").then(m => m.prefetchIndustryRotation()).then(d => d?.industries || null),
    new Promise(resolve => setTimeout(() => resolve(null), 10000)),
]).catch(() => null);
export function applyIndustryStatus(health, industries) {
    if (!health || !Array.isArray(health.holdings)) return health;
    const by = new Map((industries || []).map(i => [String(i.industry).trim(), i]));
    return {
        ...health,
        holdings: health.holdings.map(h => {
            const i = by.get(String(h.industry || "").trim());
            // No match (or rotation unavailable): show "No data" rather than the unreliable stored label.
            return { ...h, ind_quadrant: i?.quadrant || null, ind_rank: i ? i.rank : h.ind_rank, ind_total: i ? industries.length : h.ind_total };
        }),
    };
}
const sameTickers = (a, b) => a.length === b.length && [...a].sort().join(",") === [...b].sort().join(",");

function openPositionsFromTrades(trades) {
    const by = {};
    (trades || []).filter(t => !t.exit_date && t.ticker).forEach(t => {
        const k = String(t.ticker).toUpperCase().trim();
        const q = Number(t.buy_qty) || 0, p = Number(t.buy_price) || 0;
        if (!by[k]) by[k] = { ticker: k, qty: 0, costAmt: 0 };
        by[k].qty += q; by[k].costAmt += q * p;
    });
    return Object.values(by).filter(h => h.qty > 0).map(h => ({ ticker: h.ticker, qty: h.qty, cost: h.costAmt / h.qty }));
}

/* ── Analysis ─────────────────────────────────────────────────────────────── */
export function analyse(positions, health) {
    const byT = {};
    (health?.holdings || []).forEach(h => { byT[h.ticker] = h; });
    const bench = health?.benchmark || null;

    const rows = positions.map(p => {
        const h = byT[p.ticker] || {};
        const close = num(p.price) ?? num(h.close) ?? num(p.cost);
        const value = num(p.value) ?? (close !== null ? close * p.qty : 0);
        const invested = num(p.cost) !== null ? p.cost * p.qty : null;
        const sma200 = num(h.sma200), sma50 = num(h.sma50);
        const lastClose = num(h.close) ?? close;
        return {
            ticker: p.ticker, name: h.name || p.name || p.ticker, qty: p.qty, cost: num(p.cost), close, value, invested,
            pnlPct: invested ? ((value - invested) / invested) * 100 : null,
            sector: h.sector || "Unclassified", industry: h.industry || null,
            mcap: num(h.mcap), rs: num(h.rs), trend: h.trend || null,
            ret3m: num(h.ret_3m), ret12m: num(h.ret_12m), fromHigh: num(h.pct_from_high),
            vs200: sma200 && lastClose ? ((lastClose - sma200) / sma200) * 100 : null,
            vs50: sma50 && lastClose ? ((lastClose - sma50) / sma50) * 100 : null,
            sessionsBelow: num(h.sessions_below),
            pe: num(h.pe), peVsInd: num(h.pe_vs_ind), roe: num(h.roe), roce: num(h.roce), de: num(h.debt_eq),
            yld: num(h.div_yld), fin: !!h.is_financial, overall: num(h.overall), quality: num(h.quality),
            beta: num(h.beta), vol: num(h.vol_pct),
            indRank: num(h.ind_rank), indTotal: num(h.ind_total), quad: h.ind_quadrant || null,
            known: !!byT[p.ticker] && (h.close !== null && h.close !== undefined || h.sector),
        };
    }).filter(r => r.value > 0);

    const total = rows.reduce((s, r) => s + r.value, 0);
    rows.forEach(r => { r.w = total > 0 ? (r.value / total) * 100 : 0; });
    rows.sort((a, b) => b.w - a.w);

    const wsum = (pred) => rows.filter(pred).reduce((s, r) => s + r.w, 0);
    const wavg = (get, pred = () => true) => {
        const list = rows.filter(r => pred(r) && get(r) !== null);
        const ww = list.reduce((s, r) => s + r.w, 0);
        return ww > 0 ? { v: list.reduce((s, r) => s + get(r) * r.w, 0) / ww, cover: ww } : { v: null, cover: 0 };
    };
    // Aggregate P/E = value ÷ earnings (harmonic), only over profitable holdings with a P/E.
    const peList = rows.filter(r => r.pe !== null && r.pe > 0);
    const peCover = peList.reduce((s, r) => s + r.w, 0);
    const pe = peCover > 0 ? peCover / peList.reduce((s, r) => s + r.w / r.pe, 0) : null;

    const invested = rows.reduce((s, r) => s + (r.invested || 0), 0);
    const hhi = rows.reduce((s, r) => s + (r.w / 100) ** 2, 0);
    const effN = hhi > 0 ? 1 / hhi : 0;

    // Sectors (portfolio vs Nifty 500)
    const secMap = {};
    rows.forEach(r => { secMap[r.sector] = (secMap[r.sector] || 0) + r.w; });
    const benchSec = bench?.sectors || {};
    const sectors = Object.keys({ ...secMap, ...benchSec })
        .map(s => ({ sector: s, w: secMap[s] || 0, b: num(benchSec[s]) ?? 0 }))
        .filter(s => s.w > 0 || s.b >= 3)
        .sort((a, b) => b.w - a.w || b.b - a.b);
    const classified = sectors.filter(s => s.sector !== "Unclassified");
    const maxSector = classified.length ? classified.reduce((m, s) => (s.w > m.w ? s : m), classified[0]) : null;

    // Industries
    const quad = { LEADING: wsum(r => r.quad === "LEADING"), IMPROVING: wsum(r => r.quad === "IMPROVING"),
        WEAKENING: wsum(r => r.quad === "WEAKENING"), LAGGING: wsum(r => r.quad === "LAGGING"), NA: wsum(r => !r.quad) };
    const indMap = {};
    rows.forEach(r => {
        const k = r.industry || "Unclassified";
        if (!indMap[k]) indMap[k] = { industry: k, w: 0, quad: r.quad, rank: r.indRank, total: r.indTotal, tickers: [] };
        indMap[k].w += r.w; indMap[k].tickers.push(r.ticker);
    });
    const industries = Object.values(indMap).sort((a, b) => b.w - a.w);

    // Trend
    const trendKnown = wsum(r => r.vs200 !== null);
    const above200 = wsum(r => r.vs200 !== null && r.vs200 >= 0);
    const stage4 = wsum(r => r.trend === "stage4");
    const freshBreaks = rows.filter(r => r.vs200 !== null && r.vs200 < 0 && r.sessionsBelow !== null && r.sessionsBelow >= 1 && r.sessionsBelow <= 10);

    const m = {
        roe: wavg(r => r.roe), roce: wavg(r => r.roce, r => !r.fin), de: wavg(r => r.de, r => !r.fin),
        yld: wavg(r => r.yld), beta: wavg(r => r.beta), vol: wavg(r => r.vol), rs: wavg(r => r.rs),
        pe: { v: pe, cover: peCover },
    };

    // ── Score (0–100) ──
    const topW = rows[0]?.w || 0;
    const sDiv = rows.length ? clamp(((Math.min(effN, 15) - 1) / 11) * 100 - Math.max(0, (maxSector?.w || 0) - 35) * 1.5 - Math.max(0, topW - 20) * 2) : 0;
    const sTrend = trendKnown > 0.5 ? clamp((above200 / trendKnown) * 100 - stage4 * 0.6) : null;
    const indKnown = 100 - quad.NA;
    const sInd = indKnown > 0.5 ? clamp(((quad.LEADING + quad.IMPROVING * 0.85 + quad.WEAKENING * 0.45) / indKnown) * 100) : null;
    let sQual = null;
    if (m.roe.v !== null) {
        const bRoe = num(bench?.roe) ?? 15;
        sQual = 55 + (m.roe.v - bRoe) * 2.5;
        if (m.de.v !== null) sQual -= Math.max(0, m.de.v - 1) * 15;
        if (m.pe.v !== null && num(bench?.pe)) sQual -= Math.max(0, m.pe.v / bench.pe - 1.4) * 25;
        sQual = clamp(sQual);
    }
    const parts = [
        { key: "div", label: "Diversification", v: sDiv, w: 0.25, note: `${effN.toFixed(1)} effective holdings · top ${pct(topW, 0)}` },
        { key: "trend", label: "Trend", v: sTrend, w: 0.30, note: trendKnown ? `${pct(above200 / trendKnown * 100, 0)} of value above 200 DMA` : "No trend data" },
        { key: "ind", label: "Industry tailwind", v: sInd, w: 0.20, note: indKnown ? `${pct((quad.LEADING + quad.IMPROVING) / indKnown * 100, 0)} in leading / improving industries` : "No industry data" },
        { key: "qual", label: "Quality & valuation", v: sQual, w: 0.25, note: m.roe.v !== null ? `ROE ${pct(m.roe.v)} vs ${pct(num(bench?.roe))} Nifty 500` : "No ratio data" },
    ];
    const used = parts.filter(p => p.v !== null);
    const score = used.length ? used.reduce((s, p) => s + p.v * p.w, 0) / used.reduce((s, p) => s + p.w, 0) : null;

    // ── What to review ──
    const review = [];
    rows.forEach(r => {
        const flags = [];
        const add = (sev, label, detail) => flags.push({ sev, label, detail });
        if (r.vs200 !== null && r.vs200 < 0 && r.sessionsBelow !== null && r.sessionsBelow >= 1 && r.sessionsBelow <= 10)
            add(3, "Broke below 200 DMA", `${r.sessionsBelow} session${r.sessionsBelow === 1 ? "" : "s"} ago · ${signed(r.vs200)} vs 200 DMA`);
        else if (r.vs200 !== null && r.vs200 < -3)
            add(2, "Below 200 DMA", `${signed(r.vs200)} vs 200 DMA${r.sessionsBelow === null ? " · 30+ sessions" : ""}`);
        if (r.trend === "stage4") add(3, "Stage 4 downtrend", "Price below a falling 30-week average");
        if (r.w > 20) add(3, "Oversized position", `${pct(r.w)} of the portfolio`);
        else if (r.w > 12) add(1, "Large position", `${pct(r.w)} of the portfolio`);
        if (r.quad === "LAGGING") add(r.indRank && r.indTotal && r.indRank > r.indTotal * 0.66 ? 2 : 1, "Lagging industry", `${r.industry} · rank ${r.indRank ?? "—"}${r.indTotal ? ` of ${r.indTotal}` : ""}`);
        // Weakening = still a stronger industry, losing pace. Only worth a flag once it ranks in the lower half.
        else if (r.quad === "WEAKENING" && r.indRank && r.indTotal && r.indRank > r.indTotal / 2) add(1, "Weakening industry", `${r.industry} · rank ${r.indRank ?? "—"}${r.indTotal ? ` of ${r.indTotal}` : ""}`);
        if (r.rs !== null && r.rs < 30) add(2, "Weak relative strength", `RS rating ${r.rs}`);
        if (r.pnlPct !== null && r.pnlPct <= -20) add(2, "Deep drawdown from cost", `${signed(r.pnlPct)} on cost`);
        if (!r.fin && r.de !== null && r.de > 1.5) add(1, "High debt", `Debt/equity ${r.de.toFixed(2)}`);
        if (!r.fin && r.roe !== null && r.roe < 8) add(1, "Low ROE", `ROE ${pct(r.roe)}`);
        if (r.peVsInd !== null && r.peVsInd > 100) add(1, "Pricey vs peers", `P/E ${signed(r.peVsInd, 0)} vs industry median`);
        if (!r.known) add(1, "No market data", "Ticker not found in TradeEdge data");
        if (flags.length) {
            flags.sort((a, b) => b.sev - a.sev);
            const top = flags[0].sev;
            review.push({ row: r, flags, sev: top, rank: top * 100 + flags.length * 5 + r.w });
        }
    });
    review.sort((a, b) => b.rank - a.rank);

    return { rows, total, invested, effN, topW, sectors, maxSector, quad, industries, trendKnown, above200, stage4, freshBreaks, m, bench, parts, score, review };
}

/* ── UI pieces ────────────────────────────────────────────────────────────── */
function ScoreRing({ score, color, size = 132 }) {
    const r = (size - 14) / 2, c = 2 * Math.PI * r;
    const v = score === null ? 0 : clamp(score);
    return (
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="ph-ring" aria-hidden="true">
            <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--ph-track)" strokeWidth="10" />
            <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth="10" strokeLinecap="round"
                strokeDasharray={`${(v / 100) * c} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} style={{ transition: "stroke-dasharray .6s ease" }} />
        </svg>
    );
}

function Section({ title, sub, right, children, className = "" }) {
    return (
        <section className={`ph-card ${className}`}>
            <div className="ph-card-head">
                <div style={{ minWidth: 0 }}>
                    <h3 className="ph-card-title">{title}</h3>
                    {sub ? <p className="ph-card-sub">{sub}</p> : null}
                </div>
                {right}
            </div>
            {children}
        </section>
    );
}

const SORTS = {
    w: r => r.w, ticker: r => r.ticker, pnl: r => r.pnlPct ?? -1e9, rs: r => r.rs ?? -1, vs200: r => r.vs200 ?? -1e9,
    pe: r => r.pe ?? 1e9, roe: r => r.roe ?? -1e9, beta: r => r.beta ?? -1, ind: r => r.indRank ?? 1e9,
};

/* ── Page ─────────────────────────────────────────────────────────────────── */
export default function PortfolioHealth({ T, session, isDemo, trades, getToken, Hero }) {
    const openTicker = useContext(OpenTickerContext);
    const isDark = /^#(0|1)/.test(String(T.bg || "")) || String(T.bg || "").startsWith("rgb(1");
    const cacheKey = isDemo ? "demo" : (session?.user?.id || "guest");
    const [cached] = useState(() => readCache(cacheKey));
    const [positions, setPositions] = useState(cached?.positions ?? null);
    const [source, setSource] = useState(cached?.source ?? "");
    const [health, setHealth] = useState(cached?.health ?? null);
    const [loading, setLoading] = useState(!cached);          // nothing to show yet
    const [refreshing, setRefreshing] = useState(false);      // showing cached data, updating behind it
    const [error, setError] = useState("");
    const [stamp, setStamp] = useState(cached?.ts ? new Date(cached.ts) : null);
    const [sort, setSort] = useState({ k: "w", dir: -1 });
    const [reviewAll, setReviewAll] = useState(false);

    // Latest props in refs, so a parent re-render (new getToken function, new trades array)
    // doesn't trigger another load. Loads happen on open, on user change and on Refresh.
    const live = useRef({ session, isDemo, trades, getToken });
    live.current = { session, isDemo, trades, getToken };

    const load = useCallback(async () => {
        const { session, isDemo, trades, getToken } = live.current;
        const prev = readCache(cacheKey);
        if (prev) setRefreshing(true); else setLoading(true);
        setError("");
        // Start the market-data call with last time's tickers while holdings load.
        const prevTickers = prev?.positions?.map(p => p.ticker) || null;
        const rotation = fetchRotation();
        const early = prevTickers && prevTickers.length ? fetchHealth(prevTickers).catch(() => null) : null;
        try {
            let pos = [], src = "";
            if (isDemo || !session?.user?.id) {
                pos = openPositionsFromTrades(trades);
                src = pos.length ? "Open trades in the demo journal" : "Sample portfolio (demo)";
                if (!pos.length) pos = DEMO_HOLDINGS.map(h => ({ ...h }));
            } else {
                const token = (getToken && (await getToken())) || session.access_token;
                let rows = [];
                try {
                    rows = await sbFetch(`portfolio?select=symbol,stock_name,cur_price,cur_value,buy_price,shares&user_id=eq.${session.user.id}`, token) || [];
                } catch { rows = []; }
                pos = rows.filter(r => r.symbol && Number(r.shares) > 0).map(r => ({
                    ticker: String(r.symbol).toUpperCase().trim(), name: r.stock_name, qty: Number(r.shares),
                    cost: num(r.buy_price), price: num(r.cur_price), value: num(r.cur_value),
                }));
                src = "Portfolio holdings";
                if (!pos.length) { pos = openPositionsFromTrades(trades); src = "Open trades in your journal"; }
            }
            let data = null;
            if (pos.length) {
                const tickers = pos.map(p => p.ticker);
                data = (early && sameTickers(prevTickers, tickers) ? await early : null) || await fetchHealth(tickers);
                data = applyIndustryStatus(data, await rotation);
            }
            setPositions(pos); setSource(src); setHealth(data);
            const now = new Date();
            setStamp(now);
            if (data) writeCache(cacheKey, { positions: pos, source: src, health: data, ts: now.getTime() });
        } catch (e) {
            const msg = String(e.message || e);
            setError(/get_holdings_health|function .* does not exist|PGRST202/i.test(msg)
                ? "The Portfolio Health backend isn't installed yet. Run portfolio_health_backend.sql in the Supabase SQL editor."
                : `Couldn't load market data: ${msg}`);
        }
        setLoading(false); setRefreshing(false);
    }, [cacheKey]);

    useEffect(() => { load(); }, [load]);

    const a = useMemo(() => (positions && positions.length && health ? analyse(positions, health) : null), [positions, health]);

    const scoreColor = (v) => v === null ? T.muted : v >= 60 ? T.pos : v >= 45 ? (T.amber || "#b4650a") : T.neg;
    const grade = (v) => v === null ? "Not enough data" : v >= 75 ? "Strong" : v >= 60 ? "Healthy" : v >= 45 ? "Fair" : "Needs attention";
    const QC = {
        LEADING: T.pos, IMPROVING: isDark ? "#60a5fa" : "#2563eb",
        WEAKENING: T.amber || "#b4650a", LAGGING: T.neg, NA: isDark ? "rgba(255,255,255,0.18)" : "rgba(0,0,0,0.14)",
    };
    const open = (t) => { if (openTicker) openTicker(t); };

    const css = `
    .ph { font-family:${SANS}; color:${T.text}; --ph-track:${isDark ? "rgba(255,255,255,0.08)" : "rgba(18,22,31,0.07)"}; }
    .ph *, .ph *::before, .ph *::after { box-sizing:border-box; }
    .ph-grid { display:grid; gap:16px; margin-bottom:16px; min-width:0; }
    .ph-g-top { grid-template-columns: minmax(300px, 380px) minmax(0, 1fr); }
    .ph-g-2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .ph-card { background:${T.card || T.surface}; border:1px solid ${T.border}; border-radius:16px; padding:20px 22px; min-width:0;
      box-shadow:0 1px 2px ${T.shadow || "rgba(0,0,0,.06)"}, 0 8px 24px -16px ${T.shadow || "rgba(0,0,0,.12)"}; }
    .ph-card-head { display:flex; align-items:flex-start; justify-content:space-between; gap:12px; margin-bottom:16px; }
    .ph-card-title { margin:0; font-size:15.5px; font-weight:650; letter-spacing:-0.01em; color:${T.text}; }
    .ph-card-sub { margin:4px 0 0; font-size:12.5px; line-height:1.5; color:${T.subtext}; }
    .ph-muted { color:${T.muted}; }
    .ph-mono { font-family:${MONO}; font-variant-numeric:tabular-nums; }

    .ph-score { display:flex; flex-direction:column; gap:18px; }
    .ph-score-top { display:flex; align-items:center; gap:18px; }
    .ph-ring-wrap { position:relative; width:132px; height:132px; flex-shrink:0; }
    .ph-ring-num { position:absolute; inset:0; display:flex; flex-direction:column; align-items:center; justify-content:center; }
    .ph-ring-num b { font-family:${MONO}; font-size:34px; font-weight:600; letter-spacing:-0.03em; line-height:1; }
    .ph-ring-num span { font-size:11px; color:${T.muted}; margin-top:4px; }
    .ph-grade { font-size:20px; font-weight:650; letter-spacing:-0.02em; }
    .ph-grade-sub { font-size:12.5px; color:${T.subtext}; line-height:1.5; margin-top:4px; }
    .ph-parts { display:flex; flex-direction:column; gap:12px; }
    .ph-part-top { display:flex; justify-content:space-between; align-items:baseline; gap:8px; font-size:13px; }
    .ph-part-top b { font-family:${MONO}; font-weight:600; font-size:13px; }
    .ph-bar { height:6px; border-radius:99px; background:var(--ph-track); overflow:hidden; margin:6px 0 4px; }
    .ph-bar i { display:block; height:100%; border-radius:99px; transition:width .5s ease; }
    .ph-part-note { font-size:11.5px; color:${T.muted}; }

    .ph-rev { display:flex; flex-direction:column; }
    .ph-rev-item { display:grid; grid-template-columns: 10px minmax(110px, 160px) minmax(0, 1fr) auto; gap:14px; align-items:start;
      padding:12px 4px; border-top:1px solid ${T.borderSubtle || T.border}; cursor:pointer; border-radius:8px; }
    .ph-rev-item:first-child { border-top:0; }
    .ph-rev-item:hover { background:${T.hover || T.cardAlt}; }
    .ph-sev { width:8px; height:8px; border-radius:50%; margin-top:6px; }
    .ph-rev-tk { font-family:${MONO}; font-weight:600; font-size:13.5px; }
    .ph-rev-nm { font-size:11.5px; color:${T.muted}; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
    .ph-flags { display:flex; flex-wrap:wrap; gap:6px; }
    .ph-flag { display:inline-flex; flex-direction:column; gap:1px; padding:5px 9px; border-radius:8px; font-size:12px; line-height:1.3;
      background:var(--fb); color:var(--fc); }
    .ph-flag b { font-weight:600; }
    .ph-flag small { font-size:11px; opacity:.85; }
    .ph-rev-w { font-family:${MONO}; font-size:12px; color:${T.subtext}; text-align:right; white-space:nowrap; }
    .ph-more { margin-top:8px; align-self:flex-start; background:transparent; border:1px solid ${T.border}; color:${T.text}; border-radius:9px;
      height:32px; padding:0 14px; font:500 12.5px ${SANS}; cursor:pointer; }
    .ph-ok { display:flex; align-items:center; gap:10px; padding:14px; border-radius:12px; background:${T.posFill}; color:${T.pos}; font-size:13px; font-weight:500; }

    .ph-sec-row { display:grid; grid-template-columns: minmax(90px, 160px) minmax(0, 1fr) 96px; gap:12px; align-items:center; padding:6px 0; font-size:12.5px; }
    .ph-sec-name { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
    .ph-sec-bars { position:relative; height:18px; }
    .ph-sec-bars i { position:absolute; left:0; border-radius:4px; }
    .ph-sec-bars .p { top:0; height:10px; background:${T.accent}; }
    .ph-sec-bars .b { top:12px; height:4px; background:${isDark ? "rgba(255,255,255,0.28)" : "rgba(18,22,31,0.22)"}; }
    .ph-sec-num { font-family:${MONO}; text-align:right; white-space:nowrap; }
    .ph-legend { display:flex; gap:14px; font-size:11.5px; color:${T.muted}; flex-wrap:wrap; }
    .ph-legend i { display:inline-block; width:10px; height:6px; border-radius:2px; margin-right:6px; vertical-align:middle; }

    .ph-hold-row { display:grid; grid-template-columns: 90px minmax(0, 1fr) 54px; gap:10px; align-items:center; padding:5px 0; font-size:12.5px; cursor:pointer; }
    .ph-hold-row:hover .ph-hold-tk { color:${T.accent}; }
    .ph-hold-tk { font-family:${MONO}; font-weight:600; }
    .ph-hbar { height:8px; border-radius:99px; background:var(--ph-track); overflow:hidden; }
    .ph-hbar i { display:block; height:100%; background:${T.accent}; border-radius:99px; }
    .ph-conc-kpis { display:grid; grid-template-columns:repeat(3, minmax(0,1fr)); gap:10px; margin-bottom:16px; }
    .ph-mini { padding:10px 12px; border-radius:12px; background:${T.cardAlt || T.bg}; border:1px solid ${T.borderSubtle || T.border}; min-width:0; }
    .ph-mini span { display:block; font-size:11px; color:${T.muted}; white-space:nowrap; }
    .ph-mini b { display:block; font-family:${MONO}; font-size:17px; font-weight:600; margin-top:2px; }

    .ph-stack { display:flex; height:12px; border-radius:99px; overflow:hidden; background:var(--ph-track); margin:4px 0 10px; }
    .ph-stack i { display:block; height:100%; }
    .ph-stack-leg { display:flex; flex-wrap:wrap; gap:6px 14px; font-size:12px; color:${T.subtext}; margin-bottom:14px; }
    .ph-stack-leg span { display:inline-flex; align-items:center; gap:6px; }
    .ph-stack-leg i { width:8px; height:8px; border-radius:50%; }
    .ph-stack-leg b { font-family:${MONO}; font-weight:600; color:${T.text}; }
    .ph-ind-row { display:grid; grid-template-columns: minmax(0,1fr) auto 56px; gap:10px; align-items:center; padding:7px 0;
      border-top:1px solid ${T.borderSubtle || T.border}; font-size:12.5px; }
    .ph-ind-row:first-of-type { border-top:0; }
    .ph-ind-name { min-width:0; }
    .ph-ind-name div { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
    .ph-ind-name small { color:${T.muted}; font-family:${MONO}; font-size:11px; }
    .ph-chip { display:inline-flex; align-items:center; height:22px; padding:0 8px; border-radius:7px; font-size:11.5px; font-weight:600; white-space:nowrap;
      color:var(--c); background:color-mix(in srgb, var(--c) 13%, transparent); }

    .ph-cmp { display:grid; grid-template-columns:repeat(6, minmax(0,1fr)); gap:12px; }
    .ph-cmp-tile { padding:14px; border-radius:14px; background:${T.cardAlt || T.bg}; border:1px solid ${T.borderSubtle || T.border}; min-width:0; }
    .ph-cmp-l { font-size:11.5px; color:${T.muted}; white-space:nowrap; }
    .ph-cmp-v { font-family:${MONO}; font-size:22px; font-weight:600; letter-spacing:-0.02em; margin:4px 0 2px; }
    .ph-cmp-b { font-size:11.5px; color:${T.subtext}; white-space:nowrap; }
    .ph-cmp-d { font-family:${MONO}; font-size:11.5px; font-weight:600; white-space:nowrap; }
    .ph-cmp-cov { font-size:10.5px; color:${T.muted}; margin-top:6px; }

    .ph-table-wrap { overflow-x:auto; margin:0 -22px -20px; border-top:1px solid ${T.border}; }
    .ph-table { width:100%; border-collapse:collapse; font-size:12.5px; min-width:980px; }
    .ph-table th { position:sticky; top:0; background:${T.tableHead || T.cardAlt}; text-align:right; font-weight:600; font-size:10.5px; letter-spacing:.06em;
      text-transform:uppercase; color:${T.muted}; padding:10px 12px; cursor:pointer; white-space:nowrap; user-select:none; border-bottom:1px solid ${T.border}; }
    .ph-table th:first-child, .ph-table td:first-child { text-align:left; padding-left:22px; }
    .ph-table th:last-child, .ph-table td:last-child { padding-right:22px; }
    .ph-table th.on { color:${T.text}; }
    .ph-table td { padding:10px 12px; text-align:right; border-bottom:1px solid ${T.borderSubtle || T.border}; font-family:${MONO}; white-space:nowrap; }
    .ph-table td.l { text-align:left; font-family:${SANS}; }
    .ph-table tr { cursor:pointer; }
    .ph-table tbody tr:hover td { background:${T.tableHover || T.hover}; }
    .ph-tk { font-family:${MONO}; font-weight:600; font-size:13px; }
    .ph-nm { font-size:11px; color:${T.muted}; max-width:180px; overflow:hidden; text-overflow:ellipsis; font-family:${SANS}; }

    .ph-note { font-size:11.5px; color:${T.muted}; margin-top:14px; line-height:1.6; }
    .ph-empty { text-align:center; padding:48px 20px; }
    .ph-empty h3 { margin:0 0 8px; font-size:17px; }
    .ph-empty p { margin:0 auto; max-width:460px; font-size:13px; color:${T.subtext}; line-height:1.6; }
    .ph-err { padding:14px 16px; border-radius:12px; background:${T.negFill}; color:${T.neg}; font-size:13px; margin-bottom:16px; }
    .ph-skel { height:220px; border-radius:16px; background:linear-gradient(90deg, ${T.skeletonBase || T.mutedFill} 25%, ${T.skeletonShimmer || T.border} 50%, ${T.skeletonBase || T.mutedFill} 75%);
      background-size:800px 100%; animation:ph-sh 1.4s ease infinite; }
    @keyframes ph-sh { from { background-position:-400px 0; } to { background-position:400px 0; } }

    @media (max-width: 1180px) {
      .ph-g-top { grid-template-columns: 1fr; }
      .ph-score { flex-direction:row; flex-wrap:wrap; }
      .ph-score-top { flex:1 1 260px; }
      .ph-parts { flex:2 1 320px; }
      .ph-cmp { grid-template-columns:repeat(3, minmax(0,1fr)); }
    }
    @media (max-width: 900px) { .ph-g-2 { grid-template-columns: 1fr; } }
    @media (max-width: 640px) {
      .ph-card { padding:16px; border-radius:14px; }
      .ph-grid { gap:12px; margin-bottom:12px; }
      .ph-score { flex-direction:column; }
      .ph-score-top, .ph-parts { flex:none; }
      .ph-cmp-b { white-space:normal; }
      .ph-ring-wrap { width:112px; height:112px; }
      .ph-ring { width:112px; height:112px; }
      .ph-ring-num b { font-size:28px; }
      .ph-rev-item { grid-template-columns: 10px minmax(0,1fr) auto; gap:4px 10px; }
      .ph-rev-item .ph-flags { grid-column: 2 / -1; grid-row: 2; }
      .ph-rev-item .ph-rev-w { grid-column: 3; grid-row: 1; }
      .ph-cmp { grid-template-columns:repeat(2, minmax(0,1fr)); gap:8px; }
      .ph-cmp-v { font-size:19px; }
      .ph-conc-kpis { gap:8px; }
      .ph-mini b { font-size:15px; }
      .ph-sec-row { grid-template-columns: minmax(70px, 110px) minmax(0,1fr) 78px; gap:8px; }
      .ph-table-wrap { margin:0 -16px -16px; contain:inline-size; }
      .ph-table th:first-child, .ph-table td:first-child { padding-left:16px; }
    }`;

    const heroActions = (
        <button className="btn-add" onClick={load} disabled={loading || refreshing} style={{ opacity: loading || refreshing ? 0.6 : 1 }}>
            {loading ? "Checking\u2026" : refreshing ? "Updating\u2026" : "Refresh"}
        </button>
    );
    const HeroC = Hero || (({ title }) => <h1>{title}</h1>);

    if (loading && !a) {
        return (
            <div className="ph"><style>{css}</style>
                <HeroC T={T} kicker="Journals / Portfolio Health" title="Portfolio health check" subtitle="Reading your holdings and matching them with market data\u2026" actions={heroActions} />
                <div className="ph-grid ph-g-top"><div className="ph-skel" /><div className="ph-skel" /></div>
                <div className="ph-grid ph-g-2"><div className="ph-skel" /><div className="ph-skel" /></div>
            </div>
        );
    }

    if (!a) {
        return (
            <div className="ph"><style>{css}</style>
                <HeroC T={T} kicker="Journals / Portfolio Health" title="Portfolio health check" actions={heroActions} />
                {error ? <div className="ph-err">{error}</div> : null}
                {positions && positions.length > 0 ? (
                    <div className="ph-card ph-empty">
                        <h3>{positions.length} holdings found</h3>
                        <p>The market data for the health check couldn't be loaded. Press Refresh to try again.</p>
                    </div>
                ) : <div className="ph-card ph-empty">
                    <h3>No open holdings to check</h3>
                    <p>Portfolio Health reads your open positions. Add buys in the Trade Journal (or refresh holdings on the Dashboard) and they'll show up here with sector, trend, industry and valuation checks.</p>
                </div>}
            </div>
        );
    }

    const { rows, total, invested, effN, topW, sectors, maxSector, quad, industries, trendKnown, above200, stage4, freshBreaks, m, bench, parts, score, review } = a;
    const unreal = invested > 0 ? total - invested : null;
    const sevColor = (s) => s >= 3 ? T.neg : s === 2 ? (T.amber || "#b4650a") : (isDark ? "#60a5fa" : "#2563eb");
    const shownReview = reviewAll ? review : review.slice(0, 6);
    const secMax = Math.max(1, ...sectors.map(s => Math.max(s.w, s.b)));
    const sortedRows = [...rows].sort((x, y) => {
        const f = SORTS[sort.k] || SORTS.w;
        const A = f(x), B = f(y);
        return (A > B ? 1 : A < B ? -1 : 0) * sort.dir;
    });
    const th = (k, label, title) => (
        <th className={sort.k === k ? "on" : ""} title={title} onClick={() => setSort(s => ({ k, dir: s.k === k ? -s.dir : (k === "ticker" ? 1 : -1) }))}>
            {label}{sort.k === k ? (sort.dir > 0 ? " \u2191" : " \u2193") : ""}
        </th>
    );
    const cmp = (label, v, b, d, unit, better, cover) => {
        const diff = v !== null && b !== null ? v - b : null;
        const good = diff === null ? null : better === "high" ? diff >= 0 : better === "low" ? diff <= 0 : null;
        return (
            <div className="ph-cmp-tile" key={label}>
                <div className="ph-cmp-l">{label}</div>
                <div className="ph-cmp-v">{v === null ? "—" : `${v.toFixed(d)}${unit}`}</div>
                <div className="ph-cmp-b">
                    Nifty 500 {b === null ? "—" : `${b.toFixed(d)}${unit}`}
                    {diff !== null ? <> · <span className="ph-cmp-d" style={{ color: good === null ? T.subtext : good ? T.pos : T.neg }}>{diff >= 0 ? "+" : "\u2212"}{Math.abs(diff).toFixed(d)}{unit === "%" ? "\u00a0pp" : unit}</span></> : null}
                </div>
                {cover !== undefined && cover < 95 ? <div className="ph-cmp-cov">covers {cover.toFixed(0)}% of value</div> : null}
            </div>
        );
    };
    const stamped = stamp ? stamp.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }) : "";

    return (
        <div className="ph"><style>{css}</style>
            <HeroC
                T={T}
                kicker="Journals / Portfolio Health"
                title="Portfolio health check"
                subtitle={`${rows.length} holdings checked against sectors, industry rotation, trend and fundamentals${health?.as_of ? ` · prices as of ${new Date(health.as_of).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}` : ""}.`}
                metrics={[
                    { label: "Health score", value: score === null ? "—" : `${Math.round(score)} / 100`, tone: score === null ? "neutral" : score >= 60 ? "positive" : score < 45 ? "negative" : "neutral", sub: grade(score) },
                    { label: "Holdings value", value: inrCompact(total), sub: unreal !== null ? `${signed(unreal / invested * 100)} on cost` : `${rows.length} holdings` },
                    { label: "Effective holdings", value: effN.toFixed(1), sub: `Top holding ${pct(topW)}` },
                    { label: "Portfolio beta", value: m.beta.v === null ? "—" : m.beta.v.toFixed(2), sub: bench?.beta ? `Nifty 500 ${Number(bench.beta).toFixed(2)}` : "vs Nifty 500" },
                ]}
                actions={heroActions}
            />
            {error ? <div className="ph-err">{error}</div> : null}

            {/* Score + review */}
            <div className="ph-grid ph-g-top">
                <section className="ph-card ph-score">
                    <div className="ph-score-top">
                        <div className="ph-ring-wrap">
                            <ScoreRing score={score} color={scoreColor(score)} />
                            <div className="ph-ring-num"><b style={{ color: scoreColor(score) }}>{score === null ? "—" : Math.round(score)}</b><span>out of 100</span></div>
                        </div>
                        <div style={{ minWidth: 0 }}>
                            <div className="ph-grade" style={{ color: scoreColor(score) }}>{grade(score)}</div>
                            <div className="ph-grade-sub">
                                {review.filter(r => r.sev >= 3).length
                                    ? `${review.filter(r => r.sev >= 3).length} holding${review.filter(r => r.sev >= 3).length === 1 ? "" : "s"} need a look now.`
                                    : review.length ? "Nothing urgent — a few things to keep an eye on." : "No warnings on any holding."}
                            </div>
                        </div>
                    </div>
                    <div className="ph-parts">
                        {parts.map(p => (
                            <div key={p.key}>
                                <div className="ph-part-top"><span>{p.label}</span><b style={{ color: scoreColor(p.v) }}>{p.v === null ? "—" : Math.round(p.v)}</b></div>
                                <div className="ph-bar"><i style={{ width: `${p.v ?? 0}%`, background: scoreColor(p.v) }} /></div>
                                <div className="ph-part-note">{p.note}</div>
                            </div>
                        ))}
                    </div>
                </section>

                <Section title="What to review" sub="Holdings with warning signs, most important first. Tap one to open its chart and data."
                    right={<span className="ph-muted ph-mono" style={{ fontSize: 12, whiteSpace: "nowrap" }}>{review.length} of {rows.length}</span>}>
                    {review.length === 0 ? (
                        <div className="ph-ok">
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6L9 17l-5-5" /></svg>
                            Every holding is above its 200 DMA, in a healthy industry and sized sensibly.
                        </div>
                    ) : (
                        <div className="ph-rev">
                            {shownReview.map(({ row, flags, sev }) => (
                                <div className="ph-rev-item" key={row.ticker} onClick={() => open(row.ticker)} role="button" tabIndex={0}
                                    onKeyDown={e => { if (e.key === "Enter") open(row.ticker); }}>
                                    <span className="ph-sev" style={{ background: sevColor(sev) }} />
                                    <div style={{ minWidth: 0 }}>
                                        <div className="ph-rev-tk">{row.ticker}</div>
                                        <div className="ph-rev-nm">{row.name}</div>
                                    </div>
                                    <div className="ph-flags">
                                        {flags.slice(0, 3).map((f, i) => (
                                            <span key={i} className="ph-flag" style={{ "--fc": sevColor(f.sev), "--fb": `color-mix(in srgb, ${sevColor(f.sev)} 11%, transparent)` }}>
                                                <b>{f.label}</b><small>{f.detail}</small>
                                            </span>
                                        ))}
                                        {flags.length > 3 ? <span className="ph-muted" style={{ fontSize: 12, alignSelf: "center" }}>+{flags.length - 3} more</span> : null}
                                    </div>
                                    <div className="ph-rev-w">{pct(row.w)}</div>
                                </div>
                            ))}
                            {review.length > 6 && (
                                <button type="button" className="ph-more" onClick={() => setReviewAll(v => !v)}>
                                    {reviewAll ? "Show fewer" : `Show all ${review.length}`}
                                </button>
                            )}
                        </div>
                    )}
                </Section>
            </div>

            {/* Concentration */}
            <div className="ph-grid ph-g-2">
                <Section title="Sector concentration" sub={maxSector ? `Largest exposure: ${maxSector.sector} at ${pct(maxSector.w)}${maxSector.b ? ` (Nifty 500: ${pct(maxSector.b)})` : ""}.` : ""}
                    right={<div className="ph-legend"><span><i style={{ background: T.accent }} />Portfolio</span><span><i style={{ background: isDark ? "rgba(255,255,255,0.28)" : "rgba(18,22,31,0.22)" }} />Nifty 500</span></div>}>
                    {sectors.slice(0, 12).map(s => {
                        const diff = s.w - s.b;
                        return (
                            <div className="ph-sec-row" key={s.sector}>
                                <span className="ph-sec-name" title={s.sector}>{s.sector}</span>
                                <span className="ph-sec-bars">
                                    <i className="p" style={{ width: `${(s.w / secMax) * 100}%` }} />
                                    <i className="b" style={{ width: `${(s.b / secMax) * 100}%` }} />
                                </span>
                                <span className="ph-sec-num">
                                    {pct(s.w, 1)}{" "}
                                    <span style={{ color: Math.abs(diff) < 3 ? T.muted : diff > 0 ? (T.amber || "#b4650a") : T.muted, fontSize: 11 }}>
                                        {Math.abs(diff) < 0.5 ? "" : `${diff > 0 ? "+" : "\u2212"}${Math.abs(diff).toFixed(0)}`}
                                    </span>
                                </span>
                            </div>
                        );
                    })}
                    <div className="ph-note">The small number is the gap to Nifty 500 in percentage points. Weights use current value.</div>
                </Section>

                <Section title="Position sizing" sub="How much each holding weighs in the portfolio.">
                    <div className="ph-conc-kpis">
                        <div className="ph-mini"><span>Top holding</span><b>{pct(topW)}</b></div>
                        <div className="ph-mini"><span>Top 5</span><b>{pct(rows.slice(0, 5).reduce((s, r) => s + r.w, 0))}</b></div>
                        <div className="ph-mini"><span>Effective count</span><b>{effN.toFixed(1)}</b></div>
                    </div>
                    {rows.slice(0, 10).map(r => (
                        <div className="ph-hold-row" key={r.ticker} onClick={() => open(r.ticker)}>
                            <span className="ph-hold-tk">{r.ticker}</span>
                            <span className="ph-hbar"><i style={{ width: `${(r.w / Math.max(1, rows[0].w)) * 100}%`, background: r.w > 20 ? T.neg : r.w > 12 ? (T.amber || "#b4650a") : T.accent }} /></span>
                            <span className="ph-mono" style={{ textAlign: "right" }}>{pct(r.w)}</span>
                        </div>
                    ))}
                    {rows.length > 10 ? <div className="ph-note">+ {rows.length - 10} smaller holdings ({pct(rows.slice(10).reduce((s, r) => s + r.w, 0))}).</div> : null}
                    <div className="ph-note">Effective count = 1 ÷ sum of squared weights: 10 equal holdings score 10, one big position pulls it down.</div>
                </Section>
            </div>

            {/* Industry + trend */}
            <div className="ph-grid ph-g-2">
                <Section title="Industry rotation" sub="How your holdings' industries compare with the others. Leading means ahead of most industries, not necessarily rising.">
                    <div className="ph-stack">
                        {["LEADING", "IMPROVING", "WEAKENING", "LAGGING", "NA"].map(k => quad[k] > 0 && <i key={k} style={{ width: `${quad[k]}%`, background: QC[k] }} title={`${QUAD[k] || "No data"} ${pct(quad[k])}`} />)}
                    </div>
                    <div className="ph-stack-leg">
                        {["LEADING", "IMPROVING", "WEAKENING", "LAGGING"].map(k => <span key={k}><i style={{ background: QC[k] }} />{QUAD[k]} <b>{pct(quad[k], 0)}</b></span>)}
                        {quad.NA > 0.5 ? <span><i style={{ background: QC.NA }} />No data <b>{pct(quad.NA, 0)}</b></span> : null}
                    </div>
                    <div>
                        {industries.slice(0, 8).map(i => (
                            <div className="ph-ind-row" key={i.industry}>
                                <div className="ph-ind-name">
                                    <div>{i.industry}</div>
                                    <small>{i.rank ? `Rank ${i.rank}${i.total ? ` of ${i.total}` : ""} · ` : ""}{i.tickers.slice(0, 3).join(", ")}{i.tickers.length > 3 ? ` +${i.tickers.length - 3}` : ""}</small>
                                </div>
                                {i.quad ? <span className="ph-chip" style={{ "--c": QC[i.quad] }}>{QUAD[i.quad]}</span> : <span className="ph-muted" style={{ fontSize: 12 }}>—</span>}
                                <span className="ph-mono" style={{ textAlign: "right" }}>{pct(i.w)}</span>
                            </div>
                        ))}
                    </div>
                </Section>

                <Section title="Trend check" sub="Price against the 200-day moving average, the line most long-term investors watch.">
                    <div className="ph-conc-kpis">
                        <div className="ph-mini"><span>Above 200 DMA</span><b style={{ color: trendKnown && above200 / trendKnown >= 0.6 ? T.pos : T.neg }}>{trendKnown ? pct(above200 / trendKnown * 100, 0) : "—"}</b></div>
                        <div className="ph-mini"><span>Fresh breaks</span><b style={{ color: freshBreaks.length ? T.neg : T.text }}>{freshBreaks.length}</b></div>
                        <div className="ph-mini"><span>Stage 4 weight</span><b style={{ color: stage4 > 10 ? T.neg : T.text }}>{pct(stage4, 0)}</b></div>
                    </div>
                    {rows.filter(r => r.vs200 !== null).sort((x, y) => x.vs200 - y.vs200).slice(0, 8).map(r => {
                        const fresh = r.vs200 < 0 && r.sessionsBelow !== null && r.sessionsBelow >= 1 && r.sessionsBelow <= 10;
                        const span = 30;
                        const pos = clamp(50 + (r.vs200 / span) * 50, 2, 98);
                        return (
                            <div className="ph-hold-row" key={r.ticker} onClick={() => open(r.ticker)} style={{ gridTemplateColumns: "90px minmax(0,1fr) 64px" }}>
                                <span className="ph-hold-tk">{r.ticker}</span>
                                <span style={{ position: "relative", height: 16 }}>
                                    <span style={{ position: "absolute", left: "50%", top: 0, bottom: 0, width: 1, background: T.borderStrong || T.border }} />
                                    <span style={{ position: "absolute", top: 4, height: 8, borderRadius: 4, background: r.vs200 >= 0 ? T.pos : T.neg, opacity: 0.85,
                                        left: r.vs200 >= 0 ? "50%" : `${pos}%`, width: `${Math.abs(pos - 50)}%` }} />
                                    {fresh ? <span title="Fresh break" style={{ position: "absolute", left: `calc(${pos}% - 5px)`, top: 3, width: 10, height: 10, borderRadius: "50%", border: `2px solid ${T.neg}`, background: T.card || T.surface }} /> : null}
                                </span>
                                <span className="ph-mono" style={{ textAlign: "right", color: r.vs200 >= 0 ? T.pos : T.neg }}>{signed(r.vs200)}</span>
                            </div>
                        );
                    })}
                    <div className="ph-note">Weakest eight shown, centre line = 200 DMA, scale ±30%. A ring marks a break in the last 10 sessions.</div>
                </Section>
            </div>

            {/* Valuation & quality */}
            <div className="ph-grid">
                <Section title="Valuation & quality vs Nifty 500" sub="Your holdings weighted by value, against the cap-weighted Nifty 500. P/E is value ÷ earnings across profitable holdings; ROCE and debt exclude banks and NBFCs.">
                    <div className="ph-cmp">
                        {cmp("P/E", m.pe.v, num(bench?.pe), 1, "", "low", m.pe.cover)}
                        {cmp("ROE", m.roe.v, num(bench?.roe), 1, "%", "high", m.roe.cover)}
                        {cmp("ROCE", m.roce.v, num(bench?.roce), 1, "%", "high")}
                        {cmp("Debt / equity", m.de.v, num(bench?.debt_eq), 2, "", "low")}
                        {cmp("Dividend yield", m.yld.v, num(bench?.div_yld), 2, "%", "high", m.yld.cover)}
                        {cmp("Beta", m.beta.v, num(bench?.beta), 2, "", null, m.beta.cover)}
                    </div>
                    <div className="ph-note">
                        Beta is measured on one year of daily returns against an equal-weighted Nifty 500; 1.20 means the holding has tended to move about 20% more than the market.
                        {m.vol.v !== null ? ` Weighted annual volatility of your holdings: ${pct(m.vol.v)}.` : ""}
                    </div>
                </Section>
            </div>

            {/* Table */}
            <div className="ph-grid">
                <Section title="Holdings detail" sub="Tap a column to sort, tap a row to open the stock." right={stamped ? <span className="ph-muted" style={{ fontSize: 11.5, whiteSpace: "nowrap" }}>Checked {stamped}</span> : null}>
                    <div className="ph-table-wrap">
                        <table className="ph-table">
                            <thead>
                                <tr>
                                    {th("ticker", "Stock")}
                                    {th("w", "Weight")}
                                    {th("pnl", "P&L")}
                                    {th("rs", "RS", "Relative strength rating, 1–99")}
                                    <th style={{ cursor: "default" }}>Stage</th>
                                    {th("vs200", "vs 200D")}
                                    {th("ind", "Industry")}
                                    {th("pe", "P/E")}
                                    {th("roe", "ROE")}
                                    {th("beta", "Beta")}
                                </tr>
                            </thead>
                            <tbody>
                                {sortedRows.map(r => (
                                    <tr key={r.ticker} onClick={() => open(r.ticker)}>
                                        <td className="l"><div className="ph-tk">{r.ticker}</div><div className="ph-nm">{r.name}</div></td>
                                        <td>{pct(r.w)}</td>
                                        <td style={{ color: r.pnlPct === null ? T.muted : r.pnlPct >= 0 ? T.pos : T.neg }}>{signed(r.pnlPct)}</td>
                                        <td style={{ color: r.rs === null ? T.muted : r.rs >= 70 ? T.pos : r.rs < 30 ? T.neg : T.text }}>{r.rs ?? "—"}</td>
                                        <td className="l" style={{ textAlign: "right", color: r.trend === "stage2" ? T.pos : r.trend === "stage4" ? T.neg : T.subtext }}>{STAGE[r.trend] || "—"}</td>
                                        <td style={{ color: r.vs200 === null ? T.muted : r.vs200 >= 0 ? T.pos : T.neg }}>{signed(r.vs200)}</td>
                                        <td className="l" style={{ textAlign: "right" }}>
                                            {r.quad ? <span className="ph-chip" style={{ "--c": QC[r.quad] }} title={r.industry || ""}>{QUAD[r.quad]}{r.indRank ? ` · #${r.indRank}` : ""}</span> : <span className="ph-muted">—</span>}
                                        </td>
                                        <td>{r.pe === null ? "—" : r.pe.toFixed(1)}</td>
                                        <td style={{ color: r.roe === null ? T.muted : r.roe >= 15 ? T.pos : r.roe < 8 ? T.neg : T.text }}>{r.roe === null ? "—" : pct(r.roe)}</td>
                                        <td>{r.beta === null ? "—" : r.beta.toFixed(2)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </Section>
            </div>
            <div className="ph-note" style={{ marginTop: 0 }}>
                Source: {source}. Market data from TradeEdge's daily end-of-day tables. This is an analytical check, not investment advice.
            </div>
        </div>
    );
}
