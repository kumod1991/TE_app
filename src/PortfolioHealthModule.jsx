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
import { Btn, DASH, Empty, Head, Icon, Panel, Seg, Strip, Th, Val, money, niceDate, pct as spct, plural, pn, signed as inrSigned, sortBy } from "./JournalKit";

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;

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
        { key: "div", label: "Diversification", v: sDiv, w: 0.25, note: `Largest holding ${pct(topW, 0)}${maxSector ? `, largest sector ${pct(maxSector.w, 0)}` : ""}` },
        { key: "trend", label: "Trend", v: sTrend, w: 0.30, note: trendKnown ? `${pct(above200 / trendKnown * 100, 0)} of value above the 200 DMA` : "No trend data" },
        { key: "ind", label: "Industry tailwind", v: sInd, w: 0.20, note: indKnown ? `${pct((quad.LEADING + quad.IMPROVING) / indKnown * 100, 0)} in leading or improving industries` : "No industry data" },
        { key: "qual", label: "Quality & valuation", v: sQual, w: 0.25, note: m.roe.v !== null ? `ROE ${pct(m.roe.v)} against ${pct(num(bench?.roe))} for the Nifty 500` : "No ratio data" },
    ];
    const used = parts.filter(p => p.v !== null);
    const score = used.length ? used.reduce((s, p) => s + p.v * p.w, 0) / used.reduce((s, p) => s + p.w, 0) : null;

    // ── What to review ──
    const review = [];
    rows.forEach(r => {
        const flags = [];
        const add = (sev, label, detail) => flags.push({ sev, label, detail });
        if (r.vs200 !== null && r.vs200 < 0 && r.sessionsBelow !== null && r.sessionsBelow >= 1 && r.sessionsBelow <= 10)
            add(3, "Broke below 200 DMA", `${r.sessionsBelow} session${r.sessionsBelow === 1 ? "" : "s"} ago, ${signed(r.vs200)} from it`);
        else if (r.vs200 !== null && r.vs200 < -3)
            add(2, "Below 200 DMA", `${signed(r.vs200)} from it${r.sessionsBelow === null ? ", for 30+ sessions" : ""}`);
        if (r.trend === "stage4") add(3, "Stage 4 downtrend", "Price below a falling 30-week average");
        if (r.w > 20) add(3, "Oversized position", `${pct(r.w)} of the portfolio, ${money(r.value - total * 0.12)} above a 12% weight`);
        else if (r.w > 12) add(1, "Large position", `${pct(r.w)} of the portfolio, ${money(r.value - total * 0.12)} above a 12% weight`);
        if (r.quad === "LAGGING") add(r.indRank && r.indTotal && r.indRank > r.indTotal * 0.66 ? 2 : 1, "Lagging industry", `${r.industry}${r.indRank ? `, rank ${r.indRank}${r.indTotal ? ` of ${r.indTotal}` : ""}` : ""}`);
        // Weakening = still a stronger industry, losing pace. Only worth a flag once it ranks in the lower half.
        else if (r.quad === "WEAKENING" && r.indRank && r.indTotal && r.indRank > r.indTotal / 2) add(1, "Weakening industry", `${r.industry}${r.indRank ? `, rank ${r.indRank}${r.indTotal ? ` of ${r.indTotal}` : ""}` : ""}`);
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

/* ── Page ─────────────────────────────────────────────────────────────────── */
const GRADE = (v) => (v === null ? "Not enough data" : v >= 75 ? "Strong" : v >= 60 ? "Healthy" : v >= 45 ? "Fair" : "Needs attention");
const LEVEL = { 3: ["Act soon", "neg"], 2: ["Watch", "warn"], 1: ["Note", "info"] };
const VIEWS = [["overview", "Overview"], ["trend", "Trend"], ["fund", "Fundamentals"]];

function Ring({ score, color }) {
    const r = 56, c = 2 * Math.PI * r;
    return (
        <div className="ph-ring"><svg width="128" height="128" viewBox="0 0 128 128" aria-hidden="true"><circle cx="64" cy="64" r={r} fill="none" stroke="var(--track)" strokeWidth="9" /><circle cx="64" cy="64" r={r} fill="none" stroke={color} strokeWidth="9" strokeLinecap="round" strokeDasharray={`${((score ?? 0) / 100) * c} ${c}`} transform="rotate(-90 64 64)" /></svg>
            <p><b className="jx-n">{score === null ? DASH : Math.round(score)}</b><span>of 100</span></p></div>
    );
}

export default function PortfolioHealth({ T, session, isDemo, trades, getToken }) {
    const openTicker = useContext(OpenTickerContext);
    const isDark = T.bg === "#060d1a";
    const cacheKey = isDemo ? "demo" : (session?.user?.id || "guest");
    const [cached] = useState(() => readCache(cacheKey));
    const [positions, setPositions] = useState(cached?.positions ?? null);
    const [source, setSource] = useState(cached?.source ?? "");
    const [health, setHealth] = useState(cached?.health ?? null);
    const [loading, setLoading] = useState(!cached);          // nothing to show yet
    const [refreshing, setRefreshing] = useState(false);      // showing cached data, updating behind it
    const [error, setError] = useState("");
    const [stamp, setStamp] = useState(cached?.ts ? new Date(cached.ts) : null);
    const [sort, setSort] = useState({ k: "w", d: -1 });
    const [view, setView] = useState("overview"), [level, setLevel] = useState("all"), [more, setMore] = useState(false);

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

    // On a direct visit the trades can arrive after the first check found nothing.
    const hasOpen = (trades || []).some(t => !t.exit_date);
    const empty = !loading && !refreshing && !error && positions !== null && positions.length === 0;
    useEffect(() => { if (hasOpen && empty) load(); }, [hasOpen, empty, load]);

    const a = useMemo(() => (positions && positions.length && health ? analyse(positions, health) : null), [positions, health]);
    const amber = isDark ? "#fbbf24" : "#c77a12", blue = isDark ? "#60a5fa" : "#2f6fc2", track = isDark ? "rgba(255,255,255,.08)" : "rgba(18,22,31,.07)";
    const color = (v) => (v === null ? T.muted : v >= 60 ? T.green : v >= 45 ? amber : T.red);
    const QC = { LEADING: T.green, IMPROVING: blue, WEAKENING: amber, LAGGING: T.red, NA: isDark ? "#475569" : "#c9c7bf" };
    const open = (t) => { if (openTicker) openTicker(t); };
    const busy = loading || refreshing;
    const head = (sub) => <Head title="Portfolio Health" sub={sub}><Btn icon="refresh" onClick={load} disabled={busy}>{loading ? "Checking" : refreshing ? "Updating" : "Refresh"}</Btn></Head>;
    const style = <style>{phCss(T, track, blue)}</style>;
    const bad = error && <div className="jx-note bad" role="alert"><span>{error}</span></div>;

    if (loading && !a) return <div className="jx">{style}{head("Matching your holdings with market data.")}<div className="ph-skel" style={{ height: 330 }} /><div className="ph-skel" style={{ height: 90 }} /><div className="jx-two"><div className="ph-skel" /><div className="ph-skel" /></div></div>;
    if (!a) return <div className="jx">{style}{head("How sound your open holdings are.")}{bad}<Panel>{error ? <Empty icon="health" title="The check could not be completed" text="Your holdings are safe. Only the market data for this page failed to load."><Btn icon="refresh" onClick={load}>Try again</Btn></Empty> : <Empty icon="health" title="No open holdings to check" text="Add a buy in the Trade Journal and it will be checked here for size, trend, industry and valuation." />}</Panel></div>;

    const { rows, total, invested, effN, topW, sectors, maxSector, quad, industries, trendKnown, above200, stage4, freshBreaks, m, bench, parts, score, review } = a;
    const unreal = invested > 0 ? total - invested : null;
    const urgent = review.filter(r => r.sev >= 3).length, nLevel = (l) => review.filter(r => Math.min(r.sev, 3) === l).length;
    const lvl = level !== "all" && nLevel(Number(level)) ? level : "all";
    const picked = lvl === "all" ? review : review.filter(r => Math.min(r.sev, 3) === Number(lvl));
    const secMax = Math.max(1, ...sectors.map(s => Math.max(s.w, s.b))), top5 = rows.slice(0, 5).reduce((s, r) => s + r.w, 0), rest = rows.slice(10);
    const weak = rows.filter(r => r.vs200 !== null).sort((x, y) => x.vs200 - y.vs200).slice(0, 10);
    const S = { sort, setSort }, dash = (v, f) => (v === null ? DASH : f(v));
    const plain = (v, d = 1) => v.toFixed(d).replace("-", "\u2212");
    const table = sortBy(rows.map(r => ({ ...r, stage: STAGE[r.trend] || null, below: r.vs200 !== null && r.vs200 < 0 ? r.sessionsBelow ?? 31 : null })), sort);
    const cmp = (label, x, b, d, unit, better) => {
        const v = x.v, diff = v !== null && b !== null ? v - b : null, good = !better || diff === null || Math.abs(diff) < 0.05 ? null : better === "high" ? diff > 0 : diff < 0;
        return { label, value: dash(v, n => `${plain(n, d)}${unit}`), tone: good === null ? "" : good ? "pos" : "neg", sub: `${b === null ? "No Nifty 500 figure" : `Nifty 500 ${plain(b, d)}${unit}`}${x.cover < 95 && v !== null ? `, on ${x.cover.toFixed(0)}% of value` : ""}` };
    };
    const quadTag = (k, extra = "") => (k ? <span className="ph-q"><i style={{ background: QC[k] }} />{QUAD[k]}{extra}</span> : DASH);
    const cols = {
        overview: [["value", "Value", r => money(r.value)], ["w", "Weight", r => pct(r.w)], ["pnlPct", "Return", r => <Val v={r.pnlPct}>{spct(r.pnlPct, 1)}</Val>], ["rs", "RS rating", r => dash(r.rs, v => v)], ["stage", "Stage", r => r.stage || DASH], ["vs200", "From 200 DMA", r => <Val v={r.vs200}>{spct(r.vs200, 1)}</Val>], ["indRank", "Industry", r => quadTag(r.quad, r.indRank ? `, ${r.indRank}` : "")]],
        trend: [["vs50", "From 50 DMA", r => <Val v={r.vs50}>{spct(r.vs50, 1)}</Val>], ["vs200", "From 200 DMA", r => <Val v={r.vs200}>{spct(r.vs200, 1)}</Val>], ["below", "Days below 200 DMA", r => (r.below === null ? DASH : r.below > 30 ? "30+" : r.below)], ["stage", "Stage", r => r.stage || DASH], ["rs", "RS rating", r => dash(r.rs, v => v)], ["beta", "Beta", r => dash(r.beta, v => plain(v, 2))], ["vol", "Volatility", r => dash(r.vol, v => pct(v, 0))]],
        fund: [["pe", "P/E", r => dash(r.pe, v => plain(v))], ["peVsInd", "P/E vs industry", r => spct(r.peVsInd, 0)], ["roe", "ROE", r => dash(r.roe, v => `${plain(v)}%`)], ["roce", "ROCE", r => (r.fin ? "Financial" : dash(r.roce, v => `${plain(v)}%`))], ["de", "Debt / equity", r => (r.fin ? "Financial" : dash(r.de, v => plain(v, 2)))], ["yld", "Dividend yield", r => dash(r.yld, v => `${plain(v, 2)}%`)]],
    }[view];
    const changeView = (v) => { setView(v); setSort({ k: "w", d: -1 }); };

    return (
        <div className="jx">{style}
            {head(`${plural(rows.length, "holding")}${health?.as_of ? `, prices of ${niceDate(health.as_of)}` : ""}.`)}
            {bad}
            <section className="jx-panel jx-lead ph-lead">
                <div className="jx-lead-l">
                    <div className="ph-top"><Ring score={score} color={color(score)} /><div><h2>{GRADE(score)}</h2><p>{urgent ? `${plural(urgent, "holding")} need${urgent === 1 ? "s" : ""} a look soon.` : review.length ? "Nothing urgent. A few things to watch." : "No warnings on any holding."}</p></div></div>
                    <div className="ph-parts">{parts.map(p => <div key={p.key}><p><span>{p.label}</span><b className="jx-n">{p.v === null ? DASH : Math.round(p.v)}</b></p><div><i style={{ width: `${p.v ?? 0}%`, background: color(p.v) }} /></div><small>{p.note}</small></div>)}</div>
                </div>
                <div className="jx-lead-r ph-rev">
                    <header><div><h2>What to review</h2><p>{review.length ? `${review.length} of ${plural(rows.length, "holding")} flagged, most important first.` : "Every holding was checked."}</p></div>{review.length > 0 && <Seg label="Importance" value={lvl} onChange={v => { setLevel(v); setMore(false); }} options={[["all", "All", review.length], ...[3, 2, 1].filter(nLevel).map(l => [String(l), LEVEL[l][0], nLevel(l)])]} />}</header>
                    {!review.length ? <Empty icon="check" title="All clear" text="Nothing is oversized, in a downtrend, in a weak industry or missing data." /> : <ul>{(more ? picked : picked.slice(0, 6)).map(({ row, flags, sev }) => <li key={row.ticker}><button type="button" onClick={() => open(row.ticker)}><em className={LEVEL[Math.min(sev, 3)][1]} title={LEVEL[Math.min(sev, 3)][0]} /><span className="n"><b>{row.ticker}</b><small className="jx-n">{pct(row.w)} of portfolio</small></span><span className="f">{flags.slice(0, 3).map(f => <span key={f.label}><b>{f.label}</b><small>{f.detail}</small></span>)}{flags.length > 3 && <small className="m">and {flags.length - 3} more</small>}</span><Icon n="chev" s={14} /></button></li>)}</ul>}
                    {picked.length > 6 && <Btn onClick={() => setMore(!more)}>{more ? "Show fewer" : `Show all ${picked.length}`}</Btn>}
                </div>
            </section>
            <Strip items={[
                { label: "Holdings value", value: money(total), sub: unreal !== null ? `${inrSigned(unreal)} (${spct((unreal / invested) * 100, 1)})` : "" },
                { label: "Above the 200 DMA", value: trendKnown ? pct((above200 / trendKnown) * 100, 0) : DASH, sub: "Share of value" },
                { label: "Largest holding", value: pct(topW), sub: rows[0].ticker },
                { label: "Portfolio beta", value: dash(m.beta.v, v => v.toFixed(2)), sub: num(bench?.beta) !== null ? `Nifty 500 ${num(bench.beta).toFixed(2)}` : "Against the Nifty 500" },
                { label: "If the market falls 10%", value: dash(m.beta.v, v => inrSigned(-total * v * 0.1)), sub: "Typical move, going by beta", tone: m.beta.v === null ? "" : pn(-m.beta.v) },
            ]} />
            <div className="jx-two">
                <Panel title="Sector weights" sub={maxSector ? `${maxSector.sector} is your largest at ${pct(maxSector.w)}${maxSector.b ? `, against ${pct(maxSector.b)} in the Nifty 500` : ""}.` : ""}>
                    <p className="ph-key"><span><i className="p" />You</span><span><i className="b" />Nifty 500</span></p>
                    <div className="ph-sec">{sectors.slice(0, 12).map(s => { const d = Math.round(s.w - s.b); return <div key={s.sector} title={`${s.sector}: ${pct(s.w)} of your holdings, ${pct(s.b)} of the Nifty 500`}><span>{s.sector}</span><div><i className="p" style={{ width: `${(s.w / secMax) * 100}%` }} /><i className="b" style={{ width: `${(s.b / secMax) * 100}%` }} /></div><b className="jx-n">{pct(s.w)}</b><small className="jx-n">{d ? `${d > 0 ? "+" : "\u2212"}${Math.abs(d)} pts` : "in line"}</small></div>; })}</div>
                </Panel>
                <Panel title="Position sizes" sub={`Spread like ${effN.toFixed(1)} equal holdings. The top five are ${pct(top5, 0)}.`}>
                    <div className="ph-rows">{rows.slice(0, 10).map(r => <button key={r.ticker} type="button" onClick={() => open(r.ticker)}><b>{r.ticker}</b><span className="t"><i style={{ width: `${(r.w / rows[0].w) * 100}%`, background: r.w > 20 ? T.red : r.w > 12 ? amber : blue }} /></span><span className="jx-n">{pct(r.w)}</span></button>)}</div>
                    <p className="jx-quiet">{rest.length ? `${plural(rest.length, "smaller holding")} make up the other ${pct(rest.reduce((s, r) => s + r.w, 0))}. ` : ""}Amber is above 12% of the portfolio, red above 20%.</p>
                </Panel>
            </div>
            <div className="jx-two">
                <Panel title="Industry strength" sub="How your holdings' industries rank against all others." flush>
                    <div className="ph-pad"><div className="ph-stack">{Object.keys(QC).map(k => quad[k] > 0 && <i key={k} style={{ width: `${quad[k]}%`, background: QC[k] }} title={`${QUAD[k] || "No data"} ${pct(quad[k])}`} />)}</div>
                        <p className="ph-key">{Object.keys(QC).filter(k => k !== "NA" || quad.NA > 0.5).map(k => <span key={k}><i style={{ background: QC[k] }} />{QUAD[k] || "No data"} <b className="jx-n">{pct(quad[k], 0)}</b></span>)}</p></div>
                    <div className="jx-scroll"><table className="jx-table"><thead><tr><th>Industry</th><th>Status</th><th className="r">Rank</th><th className="r">Weight</th></tr></thead><tbody>{industries.slice(0, 8).map(i => <tr key={i.industry}><td className="ph-ind"><b>{i.industry}</b><small>{i.tickers.slice(0, 3).join(", ")}{i.tickers.length > 3 ? ` and ${i.tickers.length - 3} more` : ""}</small></td><td>{quadTag(i.quad)}</td><td className="r">{i.rank ? `${i.rank}${i.total ? ` of ${i.total}` : ""}` : DASH}</td><td className="r">{pct(i.w)}</td></tr>)}</tbody></table></div>
                </Panel>
                <Panel title="Distance from the 200 DMA" sub={`${freshBreaks.length ? `${plural(freshBreaks.length, "holding")} broke below in the last 10 sessions` : "No breaks below it in the last 10 sessions"}. ${pct(stage4, 0)} of value is in a stage 4 downtrend.`}>
                    {weak.length ? <><div className="ph-rows mid">{weak.map(r => { const w = Math.min(Math.abs(r.vs200), 30) / 30 * 50, fresh = freshBreaks.includes(r); return <button key={r.ticker} type="button" onClick={() => open(r.ticker)}><b>{r.ticker}</b><span className="t"><i style={{ left: r.vs200 < 0 ? `${50 - w}%` : "50%", width: `${w}%`, background: r.vs200 < 0 ? T.red : T.green }} /></span><span className="jx-n">{fresh && <em title="Broke below in the last 10 sessions">New</em>}<Val v={r.vs200}>{spct(r.vs200, 1)}</Val></span></button>; })}</div><p className="jx-quiet">Weakest first. Bars stop at 30% either side.</p></> : <p className="jx-quiet">No moving-average data for these holdings.</p>}
                </Panel>
            </div>
            <Panel title="Quality and valuation" sub="Weighted by value, against the Nifty 500. Green is the better side." flush>
                <Strip className="inset" items={[cmp("P/E", m.pe, num(bench?.pe), 1, "", "low"), cmp("ROE", m.roe, num(bench?.roe), 1, "%", "high"), cmp("ROCE", m.roce, num(bench?.roce), 1, "%", "high"), cmp("Debt / equity", m.de, num(bench?.debt_eq), 2, "", "low"), cmp("Dividend yield", m.yld, num(bench?.div_yld), 2, "%", "high"), { label: "Yearly volatility", value: dash(m.vol.v, v => pct(v, 0)), sub: "Average of your holdings" }]} />
                <p className="jx-quiet pad">P/E covers profitable holdings only. ROCE and debt leave out banks and NBFCs. Beta uses one year of daily returns against an equal-weighted Nifty 500.</p>
            </Panel>
            <Panel title="Every holding" sub={stamp ? `Checked at ${stamp.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}. Select a row to open the stock.` : "Select a row to open the stock."} right={<Seg label="Columns" options={VIEWS} value={view} onChange={changeView} />} flush>
                <div className="jx-scroll"><table className="jx-table"><thead><tr><Th k="ticker" left {...S}>Stock</Th>{cols.map(([k, l]) => <Th key={k} k={k} {...S}>{l}</Th>)}</tr></thead><tbody>{table.map(r => <tr key={r.ticker} className="click" onClick={() => open(r.ticker)}><td><button type="button" className="jx-link"><span><b>{r.ticker}</b>{r.name !== r.ticker && <small>{r.name}</small>}</span></button></td>{cols.map(([k, , f]) => <td key={k} className="r">{f(r)}</td>)}</tr>)}</tbody></table></div>
            </Panel>
            <p className="jx-quiet">Source: {source.charAt(0).toLowerCase() + source.slice(1)} and end-of-day market data. This is a check, not investment advice.</p>
        </div>
    );
}

function phCss(T, track, blue) {
    return `
.jx .ph-lead{grid-template-columns:minmax(320px,.85fr) 2fr;--track:${track}}
.ph-top{display:flex;align-items:center;gap:20px;margin-bottom:24px}.ph-top h2{font-size:22px!important;letter-spacing:-.025em!important}.ph-top div>p{font-size:13.5px;line-height:1.5;margin-top:4px;color:${T.bg === "#060d1a" ? "#93a7bd" : T.subtext}}
.ph-ring{position:relative;width:128px;height:128px;flex-shrink:0}.jx .ph-ring p{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;margin:0}.jx .ph-ring b{font-size:36px;font-weight:600;letter-spacing:-.04em;line-height:1;color:${T.text}}.ph-ring span{font-size:12px;margin-top:4px}
.ph-parts{display:grid;gap:15px}.ph-parts p{display:flex;justify-content:space-between;font-size:13.5px}.ph-parts div>div{height:5px;border-radius:3px;background:${track};margin:6px 0 5px;overflow:hidden}.ph-parts i{display:block;height:100%;border-radius:3px}
.ph-rev{display:flex;flex-direction:column}.ph-rev>.jx-btn{align-self:flex-start;margin:10px 0 8px}.ph-rev li{border-top:1px solid ${track}}.ph-rev li button{display:grid;grid-template-columns:8px 128px 1fr 14px;gap:14px;align-items:start;width:100%;border:0;background:none;color:${T.text};padding:12px 6px;text-align:left;cursor:pointer;font-size:13px;border-radius:6px}.ph-rev li button:hover{background:${T.hover}}
.ph-rev em{width:8px;height:8px;border-radius:50%;margin-top:5px;background:${blue}}.ph-rev small{display:block;line-height:1.45;margin-top:1px}.ph-rev .f{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px 18px}.ph-rev .f>span>b{font-weight:600}.ph-rev .m{align-self:center}.ph-rev svg{opacity:.5;margin-top:3px}
.jx .ph-key{display:flex;gap:6px 18px;flex-wrap:wrap;font-size:12.5px;margin-bottom:10px}.ph-key span{display:inline-flex;align-items:center;gap:6px}.ph-key i{width:9px;height:9px;border-radius:3px}.ph-key .p,.ph-sec .p{background:${blue}}.ph-key .b,.ph-sec .b{background:${T.bg === "#060d1a" ? "#64748b" : "#b9b6ac"}}
.ph-sec>div{display:grid;grid-template-columns:minmax(90px,170px) 1fr 50px 54px;gap:12px;align-items:center;padding:6px 0;font-size:13px}.ph-sec span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.ph-sec i{display:block;height:8px;border-radius:0 3px 3px 0}.ph-sec .b{height:4px;margin-top:2px}.ph-sec b,.ph-sec small{text-align:right}
.ph-rows button{display:grid;grid-template-columns:112px 1fr 62px;gap:12px;align-items:center;width:100%;border:0;background:none;color:${T.text};padding:7px 0;font-size:13px;text-align:left;cursor:pointer;border-radius:5px}.ph-rows button:hover{background:${T.hover}}.ph-rows>button>span:last-child{text-align:right;white-space:nowrap}.ph-rows b{overflow:hidden;text-overflow:ellipsis}.ph-rows .t{position:relative;height:12px}.ph-rows .t i{position:absolute;top:0;height:12px;border-radius:0 4px 4px 0;min-width:2px}.ph-rows.mid button{grid-template-columns:112px 1fr 104px}.ph-rows.mid .t::before{content:"";position:absolute;left:50%;top:-6px;bottom:-6px;width:1px;background:${T.borderStrong}}.ph-rows.mid .t i{border-radius:2px}.ph-rows em{font-style:normal;font-size:11px;font-weight:600;padding:2px 7px;border-radius:5px;margin-right:8px;background:${T.negFill};color:${T.neg}}.ph-rows+.jx-quiet{margin-top:12px}
.ph-pad{padding:4px 20px 6px}.ph-stack{display:flex;gap:2px;height:10px;border-radius:5px;overflow:hidden;margin-bottom:11px}.ph-q{display:inline-flex;align-items:center;gap:7px}.ph-q i{width:8px;height:8px;border-radius:50%;flex-shrink:0}.jx-table .ph-ind{white-space:normal;min-width:150px}
.ph-skel{height:220px;border-radius:14px;background:linear-gradient(90deg,${T.mutedFill} 25%,${T.border} 50%,${T.mutedFill} 75%);background-size:800px 100%;animation:ph-sh 1.4s linear infinite}@keyframes ph-sh{from{background-position:-400px 0}to{background-position:400px 0}}
@media (max-width:1080px){.jx .ph-lead{grid-template-columns:minmax(0,1fr)}}
@media (max-width:720px){.ph-top{gap:14px}.ph-rev li button{grid-template-columns:8px 1fr 14px;gap:6px 10px}.ph-rev .f{grid-column:2;grid-row:2;grid-template-columns:1fr}.ph-sec>div{grid-template-columns:92px 1fr 44px 48px;gap:8px;font-size:12.5px}.ph-rows button{grid-template-columns:96px 1fr 52px}.ph-rows.mid button{grid-template-columns:96px 1fr 92px}}
@media (prefers-reduced-motion:reduce){.ph-skel{animation:none}}
`;
}
