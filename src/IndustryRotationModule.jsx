import { useState, useEffect, useMemo, useRef, useCallback, useContext, memo, useDeferredValue } from "react";
import { OpenTickerContext, openTickerFromEvent } from "./StockDashboard";

/* ============================================================================
 * Industry Rotation — TechEdge › Industry Rotation
 * ----------------------------------------------------------------------------
 * Groups every company by company_financials.industry and ranks the groups on
 * technicals (stock_analytics) + fundamentals (stock_ratios); inside each group
 * ranks the stocks by a 0–100 leader score.
 *
 * Data: get_industry_rotation / get_industry_members RPCs (see
 * industry_rotation_backend.sql) — one small request each. If the RPCs are not
 * installed yet, the same numbers are computed here from the three tables.
 * ============================================================================ */

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;
const HDR = { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}`, Accept: "application/json" };

// ═════════════════════════════════════════════════════════════════════════════
//  Data layer
// ═════════════════════════════════════════════════════════════════════════════

const LS_KEY = "te_industry_rot_v2";
const FRESH_MS = 10 * 60 * 1000;
const SHOW_STALE_MS = 7 * 24 * 3600 * 1000;
const RPC_MISSING_KEY = "te_industry_rot_rpc_missing";

let _cache = null;                 // { asOf, industries, loadedAt, source }
let _inflight = null;
const _members = new Map();        // industry -> stocks[]
const _membersInflight = new Map();
let _localStocks = null;           // fallback mode: all stocks, grouped later

(function seed() {
    try {
        const s = JSON.parse(localStorage.getItem(LS_KEY) || "null");
        if (s && Array.isArray(s.industries) && Date.now() - (s.loadedAt || 0) < SHOW_STALE_MS) _cache = s;
    } catch { /* ignore */ }
})();

async function getJson(url, init = {}) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 25000);
    try {
        const r = await fetch(url, { ...init, headers: { ...HDR, ...(init.headers || {}) }, signal: ctl.signal });
        if (!r.ok) {
            const e = new Error(`HTTP ${r.status}`);
            e.status = r.status;
            try { const b = await r.json(); e.code = b?.code; e.message = b?.message || e.message; } catch { /* ignore */ }
            throw e;
        }
        return await r.json();
    } finally { clearTimeout(t); }
}
const rpc = (fn, body = {}) => getJson(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const isMissing = e => e && (e.status === 404 || e.code === "PGRST202" || e.code === "42883" || e.code === "42P01");
const rpcMissing = () => { try { return sessionStorage.getItem(RPC_MISSING_KEY) === "1"; } catch { return false; } };
const markRpcMissing = () => { try { sessionStorage.setItem(RPC_MISSING_KEY, "1"); } catch { /* ignore */ } };

async function fetchAllRows(table, select, filter = "") {
    const PAGE = 1000, PAR = 4;
    const out = [];
    for (let start = 0; ; start += PAGE * PAR) {
        const pages = await Promise.all(Array.from({ length: PAR }, (_, i) =>
            getJson(`${SUPABASE_URL}/rest/v1/${table}?select=${select}${filter}&order=ticker.asc&limit=${PAGE}&offset=${start + i * PAGE}`)));
        let short = false;
        for (const p of pages) { out.push(...p); if (p.length < PAGE) short = true; }
        if (short) break;
    }
    return out;
}

// ── Client-side fallback: same maths as industry_rotation_backend.sql ─────────
const num = v => (v === null || v === undefined || v === "" ? null : (isFinite(+v) ? +v : null));
const median = arr => {
    const a = arr.filter(v => v !== null && isFinite(v)).sort((x, y) => x - y);
    if (!a.length) return null;
    const m = (a.length - 1) / 2;
    return (a[Math.floor(m)] + a[Math.ceil(m)]) / 2;
};
const avgBool = arr => { const a = arr.filter(v => v !== null); return a.length ? (100 * a.filter(Boolean).length) / a.length : null; };
const capw = (rows, k) => {
    let s = 0, w = 0;
    rows.forEach(r => { if (r[k] !== null && r.mcap) { s += r[k] * r.mcap; w += r.mcap; } });
    return w ? s / w : null;
};
function percentRank(rows, key) { // SQL percent_rank() ... nulls first
    const n = rows.length;
    const vals = rows.map(r => r[key]);
    return vals.map(v => {
        if (n < 2) return 0;
        const below = vals.filter(x => (v === null ? false : x === null || x < v)).length;
        return below / (n - 1);
    });
}
const round = (v, d = 1) => (v === null || !isFinite(v) ? null : +(+v).toFixed(d));

// ── Rotation status ──────────────────────────────────────────────────────────
// Every industry is compared with the median industry, never with a cap-weighted index: when a few large
// caps carry the index, the median stock trails it almost everywhere and nearly every industry reads "Lagging".
//   strength  average percentile of median RS rating and median 6-month return
//   momentum  last 3 months' return minus the 3 months before that
// Applied to server and local data alike, so it replaces the quadrant stored in industry_rotation_mv.
function withStatus(list) {
    const rows = list.map(d => {
        const r3 = num(d.ret_3m), r6 = num(d.ret_6m);
        const prior = r3 === null || r6 === null || r3 <= -100 ? null : ((1 + r6 / 100) / (1 + r3 / 100) - 1) * 100;
        return { ...d, median_rs: num(d.median_rs), ret_6m: r6, momentum: prior === null ? null : round(r3 - prior, 2) };
    });
    const pct = key => {
        const have = rows.filter(d => d[key] !== null);
        const p = percentRank(have, key);
        return new Map(have.map((d, i) => [d.industry, p[i]]));
    };
    const pRs = pct("median_rs"), pR6 = pct("ret_6m");
    rows.forEach(d => {
        const p = [pRs.get(d.industry), pR6.get(d.industry)].filter(v => v !== undefined);
        d.strength = p.length ? round((100 * p.reduce((a, b) => a + b, 0)) / p.length, 1) : null;
    });
    const midS = median(rows.map(d => d.strength)), midM = median(rows.map(d => d.momentum));
    rows.forEach(d => {
        if (d.strength === null || d.momentum === null) { d.quadrant = null; return; }
        const strong = d.strength >= midS, gaining = d.momentum >= midM;
        d.quadrant = strong ? (gaining ? "LEADING" : "WEAKENING") : gaining ? "IMPROVING" : "LAGGING";
    });
    return rows;
}

async function computeLocally() {
    const cfP = fetchAllRows("company_financials", "ticker,name,sector,industry", "&industry=not.is.null");
    const saP = fetchAllRows("stock_analytics", "ticker,name,close,ret_3m,ret_6m,ret_12m,rs_rating,rs_3m,rs_6m,sma50,sma200,pct_from_high,market_cap_cr,rel_vol,trend");
    const srP = fetchAllRows("stock_ratios", "ticker,market_cap_cr,trend,overall_score,quality_score,growth_score,value_score,sales_growth_yoy_q,pat_growth_yoy_q,roce,pe")
        .catch(() => fetchAllRows("stock_ratios", "ticker,market_cap_cr,roce,pe").catch(() => []));
    const [cf, sa, sr] = await Promise.all([cfP, saP, srP]);
    const saBy = new Map(sa.map(r => [r.ticker, r]));
    const srBy = new Map(sr.map(r => [r.ticker, r]));
    const stocks = [];
    for (const c of cf) {
        const industry = String(c.industry || "").trim();
        if (!industry) continue;
        const a = saBy.get(c.ticker) || {}, f = srBy.get(c.ticker) || {};
        const mcap = num(a.market_cap_cr) ?? num(f.market_cap_cr);
        const close = num(a.close);
        if (!(mcap >= 100) || close === null) continue;
        const trend = String(a.trend || f.trend || "").toLowerCase() || null;
        const pe = num(f.pe);
        const s = {
            ticker: c.ticker, name: (c.name || a.name || c.ticker).trim(), industry, sector: (c.sector || "").trim() || "Other",
            mcap, close, rs: num(a.rs_rating), trend,
            ret_3m: num(a.ret_3m), ret_6m: num(a.ret_6m), ret_12m: num(a.ret_12m), rs_3m: num(a.rs_3m), rs_6m: num(a.rs_6m),
            sma50: num(a.sma50), sma200: num(a.sma200), pct_from_high: num(a.pct_from_high), rel_vol: num(a.rel_vol),
            overall: num(f.overall_score), quality: num(f.quality_score), growth: num(f.growth_score), value: num(f.value_score),
            sales_q: num(f.sales_growth_yoy_q), pat_q: num(f.pat_growth_yoy_q), roce: num(f.roce), pe: pe > 0 && pe < 500 ? pe : null,
        };
        const stage = { stage2: 100, stage1: 50, stage3: 35, stage4: 0 }[trend] ?? null;
        const high = s.pct_from_high === null ? null : Math.max(0, Math.min(100, 100 + 2 * s.pct_from_high));
        const parts = [[s.rs, 0.35], [stage, 0.15], [high, 0.10], [s.overall, 0.25], [s.growth, 0.15]].filter(([v]) => v !== null);
        const w = parts.reduce((x, [, k]) => x + k, 0);
        s.leader_score = w ? round(parts.reduce((x, [v, k]) => x + v * k, 0) / w, 1) : null;
        s.above50 = s.sma50 === null ? null : close > s.sma50;
        s.above200 = s.sma200 === null ? null : close > s.sma200;
        stocks.push(s);
    }
    const byInd = new Map();
    stocks.forEach(s => { (byInd.get(s.industry) || byInd.set(s.industry, []).get(s.industry)).push(s); });
    _members.clear();
    const aggs = [];
    byInd.forEach((rows, industry) => {
        rows.sort((a, b) => (b.leader_score ?? -1) - (a.leader_score ?? -1) || b.mcap - a.mcap);
        rows.forEach((r, i) => { r.rank = i + 1; });
        _members.set(industry, rows);
        if (rows.length < 3) return;
        const secCount = {};
        rows.forEach(r => { secCount[r.sector] = (secCount[r.sector] || 0) + 1; });
        const sector = Object.entries(secCount).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
        const g = k => rows.map(r => r[k]);
        aggs.push({
            industry, sector, n: rows.length, mcap: Math.round(rows.reduce((x, r) => x + r.mcap, 0)),
            median_rs: median(g("rs")), capw_rs: capw(rows, "rs"),
            pct_stage2: avgBool(rows.map(r => (r.trend ? r.trend === "stage2" : null))),
            pct_stage4: avgBool(rows.map(r => (r.trend ? r.trend === "stage4" : null))),
            pct_above_50: avgBool(g("above50")), pct_above_200: avgBool(g("above200")),
            pct_near_high: avgBool(rows.map(r => (r.pct_from_high === null ? null : r.pct_from_high >= -10))),
            ret_3m: median(g("ret_3m")), ret_6m: median(g("ret_6m")), ret_12m: median(g("ret_12m")), capw_ret_3m: capw(rows, "ret_3m"),
            rs_3m: median(g("rs_3m")), rs_6m: median(g("rs_6m")),
            sales_q: median(g("sales_q")), pat_q: median(g("pat_q")), roce: median(g("roce")), pe: median(g("pe")), overall: median(g("overall")),
            leaders: rows.slice(0, 5).map(r => ({ t: r.ticker, n: r.name, s: r.leader_score, rs: r.rs, tr: r.trend, r3: round(r.ret_3m, 1) })),
        });
    });
    const P = k => percentRank(aggs, k);
    const [prs, pst, p50, pr3, pr6, phi, psq, ppq] = ["median_rs", "pct_stage2", "pct_above_50", "ret_3m", "ret_6m", "pct_near_high", "sales_q", "pat_q"].map(P);
    aggs.forEach((a, i) => {
        a.score = round(100 * (0.30 * prs[i] + 0.15 * pst[i] + 0.10 * p50[i] + 0.15 * pr3[i] + 0.10 * pr6[i] + 0.10 * phi[i] + 0.10 * (psq[i] + ppq[i]) / 2), 1);
        ["median_rs", "capw_rs", "pct_stage2", "pct_stage4", "pct_above_50", "pct_above_200", "pct_near_high", "sales_q", "pat_q", "roce", "pe", "overall"].forEach(k => { a[k] = round(a[k], 1); });
        ["ret_3m", "ret_6m", "ret_12m", "capw_ret_3m"].forEach(k => { a[k] = round(a[k], 2); });
        a.rank_chg_1w = null; a.rank_chg_1m = null;
    });
    aggs.sort((a, b) => b.score - a.score || (b.median_rs ?? 0) - (a.median_rs ?? 0));
    aggs.forEach((a, i) => { a.rank = i + 1; });
    _localStocks = stocks;
    return { asOf: new Date().toISOString(), industries: aggs, source: "local" };
}

async function fetchIndustryRotation() {
    if (!rpcMissing()) {
        try {
            const d = await rpc("get_industry_rotation");
            const p = Array.isArray(d) ? d[0] : d;
            if (p && Array.isArray(p.industries) && p.industries.length) return { asOf: p.as_of, industries: p.industries, source: "rpc" };
        } catch (e) { if (isMissing(e)) markRpcMissing(); }
    }
    return computeLocally();
}

export function prefetchIndustryRotation({ force = false } = {}) {
    if (!force && _cache && Date.now() - _cache.loadedAt < FRESH_MS) return Promise.resolve(_cache);
    if (_inflight) return _inflight;
    _inflight = fetchIndustryRotation()
        .then(d => {
            _cache = { ...d, industries: withStatus(d.industries), loadedAt: Date.now() };
            if (force) _members.forEach((_, k) => { if (d.source === "rpc") _members.delete(k); });
            try { localStorage.setItem(LS_KEY, JSON.stringify(_cache)); } catch { /* ignore */ }
            return _cache;
        })
        .finally(() => { _inflight = null; });
    return _inflight;
}

function loadMembers(industry) {
    if (_members.has(industry)) return Promise.resolve(_members.get(industry));
    if (_membersInflight.has(industry)) return _membersInflight.get(industry);
    const p = (async () => {
        if (!rpcMissing() && _cache?.source !== "local") {
            try {
                const rows = await rpc("get_industry_members", { p_industry: industry });
                if (Array.isArray(rows)) { _members.set(industry, rows); return rows; }
            } catch (e) { if (isMissing(e)) markRpcMissing(); }
        }
        if (!_localStocks) await computeLocally();
        return _members.get(industry) || [];
    })().finally(() => _membersInflight.delete(industry));
    _membersInflight.set(industry, p);
    return p;
}

// ═════════════════════════════════════════════════════════════════════════════
//  Theme + formatting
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
        pos: dark ? "#34d399" : "#0d7a5f",
        neg: dark ? "#fb7185" : "#b0273e",
        q: dark
            ? { LEADING: "#22c55e", IMPROVING: "#eab308", WEAKENING: "#f97316", LAGGING: "#ef4444" }
            : { LEADING: "#15803d", IMPROVING: "#b7791f", WEAKENING: "#c2410c", LAGGING: "#b91c1c" },
        mono: "'IBM Plex Mono', ui-monospace, monospace",
        sans: "'IBM Plex Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
    };
}
function alpha(hex, a) {
    const n = parseInt(hex.replace("#", ""), 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
// 0 → red, 50 → amber, 100 → green
const scoreHue = s => Math.max(0, Math.min(140, (s ?? 0) * 1.4));
const scoreColor = (tk, s, a = 1) => `hsla(${scoreHue(s)}, ${tk.dark ? 62 : 58}%, ${tk.dark ? 58 : 36}%, ${a})`;

const QUAD = {
    LEADING: { label: "Leading", desc: "Stronger than most industries, and gaining pace" },
    IMPROVING: { label: "Improving", desc: "Weaker than most industries, but gaining pace" },
    WEAKENING: { label: "Weakening", desc: "Stronger than most industries, but losing pace" },
    LAGGING: { label: "Lagging", desc: "Weaker than most industries, and losing pace" },
};
const QUADS = ["LEADING", "IMPROVING", "WEAKENING", "LAGGING"];
const STAGE = {
    stage1: { label: "Stage 1", hint: "Basing" },
    stage2: { label: "Stage 2", hint: "Uptrend" },
    stage3: { label: "Stage 3", hint: "Topping" },
    stage4: { label: "Stage 4", hint: "Downtrend" },
};
const stageColor = (tk, st) => ({ stage2: tk.q.LEADING, stage1: tk.muted, stage3: tk.q.WEAKENING, stage4: tk.q.LAGGING }[st] || tk.muted);

const fmtPct = (v, d = 1, sign = true) => (v === null || v === undefined || !isFinite(v) ? "—" : `${sign && v > 0 ? "+" : v < 0 ? "\u2212" : ""}${Math.abs(v).toFixed(d)}%`);
const fmtNum = (v, d = 0) => (v === null || v === undefined || !isFinite(v) ? "—" : (+v).toFixed(d));
const fmtCr = v => {
    if (!isFinite(v)) return "—";
    if (v >= 1e5) return `₹${(v / 1e5).toFixed(v >= 1e6 ? 1 : 2)}L Cr`;
    return `₹${Math.round(v).toLocaleString("en-IN")} Cr`;
};
const titleCase = s => {
    const t = String(s || "").trim();
    if (!t || /[a-z]/.test(t)) return t;
    return t.toLowerCase().replace(/(^|[\s(/&.-])([a-z])/g, (_, p, c) => p + c.toUpperCase());
};
const fmtAsOf = s => {
    if (!s) return "—";
    const d = new Date(s);
    return isNaN(d) ? String(s) : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
};

// ═════════════════════════════════════════════════════════════════════════════
//  Styles
// ═════════════════════════════════════════════════════════════════════════════

function Styles({ tk }) {
    const css = `
.ir{--bg:${tk.bg};--card:${tk.card};--bd:${tk.border};--bd2:${tk.borderStrong};--tx:${tk.text};--sub:${tk.sub};--mut:${tk.muted};
  --ac:${tk.accent};--acInk:${tk.accentInk};--pos:${tk.pos};--neg:${tk.neg};
  --acFill:${tk.dark ? "rgba(122,162,247,.13)" : "rgba(30,58,99,.07)"};--acRing:${tk.dark ? "rgba(122,162,247,.22)" : "rgba(30,58,99,.12)"};
  --hover:${tk.dark ? "rgba(255,255,255,.03)" : "rgba(18,22,31,.025)"};--line:${tk.dark ? "rgba(255,255,255,.06)" : "rgba(18,22,31,.07)"};
  --field:${tk.dark ? "rgba(255,255,255,.035)" : "#fafaf8"};--head:${tk.dark ? "#0d1828" : "#fafaf8"};
  --skel:${tk.dark ? "rgba(255,255,255,.06)" : "rgba(18,22,31,.06)"};--skel2:${tk.dark ? "rgba(255,255,255,.11)" : "rgba(18,22,31,.1)"};
  --shadow:${tk.dark ? "0 1px 0 rgba(255,255,255,.03), 0 18px 40px rgba(0,0,0,.28)" : "0 1px 0 rgba(18,22,31,.02), 0 14px 36px rgba(18,22,31,.06)"};
  --pop:${tk.dark ? "0 24px 60px -12px rgba(0,0,0,.7)" : "0 24px 60px -16px rgba(18,22,31,.3)"};
  font-family:${tk.sans};color:var(--tx);background:var(--bg);flex:1;min-height:0;width:100%;overflow:auto;-webkit-font-smoothing:antialiased;font-size:14px}
.ir *{box-sizing:border-box}
.ir button,.ir input,.ir select{font-family:inherit}
.ir-wrap{max-width:1440px;margin:0 auto;padding:26px 28px 56px}
.ir-mono{font-family:${tk.mono};font-variant-numeric:tabular-nums}
.ir-eyebrow{font:600 10.5px/1 ${tk.mono};letter-spacing:.16em;text-transform:uppercase;color:var(--ac)}
.ir-head{display:flex;align-items:flex-end;justify-content:space-between;gap:24px;margin-bottom:20px}
.ir-h1{font-size:30px;font-weight:600;letter-spacing:-.035em;line-height:1.1;margin:10px 0 8px}
.ir-lede{font-size:13.5px;line-height:1.65;color:var(--sub);max-width:640px;margin:0}
.ir-headr{display:flex;align-items:center;gap:8px;flex-shrink:0}
.ir-chip{display:inline-flex;align-items:center;gap:8px;height:34px;padding:0 13px;border-radius:9px;border:1px solid var(--bd);background:var(--card);font-size:12.5px;color:var(--sub);white-space:nowrap}
.ir-chip b{color:var(--tx);font:600 12px ${tk.mono}}
.ir-btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;height:34px;padding:0 13px;border-radius:9px;border:1px solid var(--bd);background:var(--card);color:var(--tx);font-size:12.5px;font-weight:600;cursor:pointer;white-space:nowrap;transition:border-color .15s,background .15s}
.ir-btn:hover:not(:disabled){border-color:var(--bd2)}
.ir-btn:disabled{opacity:.5;cursor:default}
.ir-btn.sm{height:28px;font-size:12px;padding:0 10px}
.ir-btn.pri{background:var(--ac);color:var(--acInk);border-color:transparent}
.ir-spin{display:inline-flex;animation:ir-spin .8s linear infinite}
@keyframes ir-spin{to{transform:rotate(360deg)}}
@keyframes ir-shimmer{0%{background-position:200% 0}100%{background-position:-200% 0}}
@keyframes ir-pop{from{opacity:0;transform:translateY(5px)}to{opacity:1;transform:none}}
@keyframes ir-up{from{transform:translateY(100%)}to{transform:none}}

/* podium */
.ir-top{display:grid;grid-template-columns:repeat(3,minmax(0,1fr)) minmax(0,1.05fr);gap:12px;margin-bottom:14px}
.ir-pod{position:relative;text-align:left;padding:16px 16px 14px;border-radius:14px;border:1px solid var(--bd);background:var(--card);box-shadow:var(--shadow);cursor:pointer;overflow:hidden;min-width:0;color:var(--tx);transition:border-color .15s}
.ir-pod:hover{border-color:var(--bd2)}
.ir-pod.on{border-color:var(--ac)}
.ir-pod-glow{position:absolute;inset:0;pointer-events:none;background:radial-gradient(120% 80% at 100% 0%,var(--pc) 0%,transparent 55%);opacity:${tk.dark ? .16 : .09}}
.ir-pod-r{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;position:relative}
.ir-pod-rank{font:600 10.5px/1 ${tk.mono};letter-spacing:.14em;text-transform:uppercase;color:var(--mut)}
.ir-pod-name{font-size:16px;font-weight:600;letter-spacing:-.02em;line-height:1.25;margin-top:8px;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;min-height:40px}
.ir-pod-sec{font-size:12px;color:var(--mut);margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ir-pod-stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;margin-top:12px;position:relative}
.ir-pod-stat{padding:7px 8px;border-radius:8px;background:var(--field);border:1px solid var(--line);min-width:0}
.ir-pod-stat .k{font-size:10.5px;color:var(--mut);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ir-pod-stat .v{font:600 13px/1 ${tk.mono};margin-top:4px}
.ir-pod-lead{display:flex;flex-wrap:wrap;gap:5px;margin-top:11px;position:relative}
.ir-tk{display:inline-flex;align-items:center;gap:5px;height:24px;padding:0 8px;border-radius:7px;background:var(--acFill);color:var(--ac);font:600 11px/1 ${tk.mono};border:none;cursor:pointer;white-space:nowrap}
.ir-tk:hover{box-shadow:inset 0 0 0 1px var(--ac)}
.ir-tk span{color:var(--mut);font-weight:500}
.ir-score{position:relative;width:48px;height:48px;flex-shrink:0}
.ir-score svg{display:block}
.ir-score b{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font:600 14px/1 ${tk.mono}}

.ir-snap{padding:16px;border-radius:14px;border:1px solid var(--bd);background:var(--card);box-shadow:var(--shadow);min-width:0}
.ir-snap-t{font:600 10.5px/1 ${tk.mono};letter-spacing:.14em;text-transform:uppercase;color:var(--mut)}
.ir-stack{display:flex;height:8px;border-radius:4px;overflow:hidden;margin:14px 0 10px;gap:2px}
.ir-stack i{display:block;height:100%}
.ir-snap-q{display:grid;grid-template-columns:1fr 1fr;gap:6px 12px}
.ir-snap-q button{display:flex;align-items:center;gap:7px;border:none;background:none;padding:3px 0;cursor:pointer;color:var(--sub);font-size:12.5px;text-align:left}
.ir-snap-q button:hover{color:var(--tx)}
.ir-snap-q i{width:7px;height:7px;border-radius:50%;flex-shrink:0}
.ir-snap-q b{margin-left:auto;font:600 12.5px ${tk.mono};color:var(--tx)}
.ir-snap-f{margin-top:12px;padding-top:11px;border-top:1px solid var(--line);font-size:12px;color:var(--sub);line-height:1.5}
.ir-snap-f b{color:var(--tx);font-weight:600}

/* toolbar */
.ir-bar{position:sticky;top:0;z-index:20;display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:8px;margin:0 0 14px;border:1px solid var(--bd);border-radius:14px;background:var(--card);box-shadow:var(--shadow)}
.ir-search{position:relative;flex:1 1 240px;min-width:0;display:flex;align-items:center;height:34px;border-radius:9px;border:1px solid var(--bd);background:var(--field)}
.ir-search:focus-within{border-color:var(--ac);box-shadow:0 0 0 3px var(--acRing);background:var(--card)}
.ir-search svg{margin:0 9px 0 11px;color:var(--mut);flex-shrink:0}
.ir-search input{flex:1;min-width:0;height:100%;border:none;outline:none;background:transparent;color:var(--tx);font-size:13.5px}
.ir-search input::placeholder{color:var(--mut)}
.ir-select{height:34px;border-radius:9px;border:1px solid var(--bd);background:var(--field);color:var(--tx);font-size:12.5px;font-weight:600;padding:0 30px 0 11px;cursor:pointer;max-width:220px;appearance:none;
  background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='10' viewBox='0 0 24 24' fill='none' stroke='%23888' stroke-width='3'%3E%3Cpolyline points='6 9 12 15 18 9'/%3E%3C/svg%3E");background-repeat:no-repeat;background-position:right 11px center}
.ir-seg{display:inline-flex;padding:3px;border-radius:10px;background:var(--field);border:1px solid var(--bd);gap:2px}
.ir-seg button{height:26px;padding:0 11px;border:none;border-radius:7px;background:transparent;color:var(--sub);font-size:12px;font-weight:600;cursor:pointer;white-space:nowrap;display:inline-flex;align-items:center;gap:6px}
.ir-seg button:hover{color:var(--tx)}
.ir-seg button.on{background:var(--card);color:var(--tx);box-shadow:0 1px 2px rgba(0,0,0,.08),0 0 0 1px var(--bd)}
.ir-seg i{width:6px;height:6px;border-radius:50%}

/* layout */
.ir-main{display:grid;grid-template-columns:minmax(0,1fr) 410px;gap:14px;align-items:start}
.ir-card{border:1px solid var(--bd);border-radius:14px;background:var(--card);box-shadow:var(--shadow);overflow:hidden;min-width:0}
.ir-card-h{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:13px 16px;border-bottom:1px solid var(--line)}
.ir-card-t{font-size:14px;font-weight:600;letter-spacing:-.01em}
.ir-card-s{font-size:12px;color:var(--mut);margin-top:2px}

/* rankings table */
.ir-tbl-wrap{overflow-x:auto}
.ir-tbl{width:100%;border-collapse:separate;border-spacing:0;font-size:13px;min-width:780px}
.ir-tbl th{position:sticky;top:0;background:var(--head);padding:9px 10px;font:600 10.5px/1 ${tk.mono};letter-spacing:.08em;text-transform:uppercase;color:var(--mut);text-align:right;border-bottom:1px solid var(--line);white-space:nowrap;cursor:pointer;user-select:none}
.ir-tbl th.l{text-align:left}
.ir-tbl th.on{color:var(--tx)}
.ir-tbl td{padding:10px 10px;border-bottom:1px solid var(--line);text-align:right;white-space:nowrap;vertical-align:middle}
.ir-tbl td.l{text-align:left}
.ir-tbl tbody tr{cursor:pointer;transition:background .1s}
.ir-tbl tbody tr:hover{background:var(--hover)}
.ir-tbl tbody tr.on{background:var(--acFill)}
.ir-tbl tbody tr.on td:first-child{box-shadow:inset 3px 0 0 var(--ac)}
.ir-rk{display:inline-flex;flex-direction:column;align-items:flex-start;gap:3px;min-width:30px}
.ir-rk b{font:600 13px/1 ${tk.mono}}
.ir-dl{font:600 10.5px/1 ${tk.mono}}
.ir-ind .n{font-weight:600;font-size:13.5px;letter-spacing:-.01em;max-width:210px;overflow:hidden;text-overflow:ellipsis}
.ir-ind .s{font-size:11.5px;color:var(--mut);margin-top:3px;max-width:210px;overflow:hidden;text-overflow:ellipsis}
.ir-bar-sc{display:inline-flex;align-items:center;gap:8px}
.ir-bar-sc .tr{width:50px;height:6px;border-radius:3px;background:var(--skel);overflow:hidden}
.ir-bar-sc .tr i{display:block;height:100%;border-radius:3px}
.ir-bar-sc b{font:600 12.5px/1 ${tk.mono};min-width:30px;text-align:right}
.ir-badge{display:inline-flex;align-items:center;gap:5px;height:21px;padding:0 8px;border-radius:999px;font-size:11px;font-weight:600;white-space:nowrap}
.ir-badge i{width:6px;height:6px;border-radius:50%}
.ir-n{font:600 12.5px/1 ${tk.mono}}
.ir-tops{display:inline-flex;gap:4px}

/* mobile list */
.ir-mrow{display:grid;grid-template-columns:28px minmax(0,1fr) auto;gap:10px;align-items:center;padding:12px 14px;border-bottom:1px solid var(--line);cursor:pointer}
.ir-mrow:active{background:var(--hover)}

/* heatmap */
.ir-heat{padding:14px 16px 18px;display:flex;flex-direction:column;gap:18px}
.ir-hs-h{display:flex;align-items:baseline;justify-content:space-between;gap:10px;margin-bottom:8px}
.ir-hs-h b{font-size:13px;font-weight:600}
.ir-hs-h span{font:500 11.5px ${tk.mono};color:var(--mut)}
.ir-tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(168px,1fr));gap:8px}
.ir-tile{position:relative;text-align:left;padding:11px 12px 10px;border-radius:11px;border:1px solid transparent;cursor:pointer;min-height:88px;display:flex;flex-direction:column;justify-content:space-between;color:var(--tx);transition:transform .12s,box-shadow .15s}
.ir-tile:hover{transform:translateY(-1px);box-shadow:var(--shadow)}
.ir-tile.on{box-shadow:0 0 0 2px var(--ac)}
.ir-tile .n{font-size:12.5px;font-weight:600;line-height:1.3;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.ir-tile .f{display:flex;align-items:flex-end;justify-content:space-between;gap:6px;margin-top:8px}
.ir-tile .sc{font:600 18px/1 ${tk.mono};letter-spacing:-.03em}
.ir-tile .ld{font:600 10.5px/1 ${tk.mono};opacity:.85;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ir-tile .r{position:absolute;top:9px;right:10px;font:600 10px/1 ${tk.mono};opacity:.6}
.ir-legend{display:flex;align-items:center;gap:10px;font-size:11.5px;color:var(--mut)}
.ir-legend .g{width:120px;height:6px;border-radius:3px}

/* detail */
.ir-det{position:sticky;top:66px;max-height:calc(100vh - 80px);display:flex;flex-direction:column}
.ir-det-body{overflow:auto;flex:1;min-height:0}
.ir-det-h{padding:16px 16px 14px;border-bottom:1px solid var(--line)}
.ir-det-top{display:flex;align-items:flex-start;gap:12px}
.ir-det-n{font-size:18px;font-weight:600;letter-spacing:-.025em;line-height:1.25}
.ir-det-s{font-size:12px;color:var(--mut);margin-top:4px}
.ir-det-tags{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}
.ir-sec{padding:14px 16px;border-bottom:1px solid var(--line)}
.ir-sec-t{font:600 10.5px/1 ${tk.mono};letter-spacing:.14em;text-transform:uppercase;color:var(--mut);margin-bottom:11px;display:flex;justify-content:space-between;gap:8px}
.ir-br{display:grid;grid-template-columns:136px minmax(0,1fr) 42px;align-items:center;gap:10px;font-size:12.5px;padding:4px 0}
.ir-br span{color:var(--sub)}
.ir-br .tr{height:6px;border-radius:3px;background:var(--skel);overflow:hidden}
.ir-br .tr i{display:block;height:100%;border-radius:3px}
.ir-br b{font:600 12px ${tk.mono};text-align:right}
.ir-kv{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}
.ir-kv>div{padding:8px 9px;border-radius:9px;background:var(--field);border:1px solid var(--line);min-width:0}
.ir-kv .k{font-size:10.5px;color:var(--mut);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ir-kv .v{font:600 13px/1 ${tk.mono};margin-top:5px}
.ir-lead{display:grid;grid-template-columns:22px minmax(0,1fr) 74px 42px 66px;align-items:center;gap:8px;padding:8px 6px;margin:0 -6px;border-radius:8px;cursor:pointer}
.ir-lead:hover{background:var(--hover)}
.ir-lead .rk{font:600 11.5px ${tk.mono};color:var(--mut);text-align:center}
.ir-lead .rk.g{color:${tk.dark ? "#fbbf24" : "#a16207"}}
.ir-lead .t{font:600 12.5px/1.2 ${tk.mono};color:var(--tx)}
.ir-lead .nm{font-size:11.5px;color:var(--mut);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:2px}
.ir-lead .lb{display:flex;align-items:center;gap:6px}
.ir-lead .lb .tr{flex:1;height:5px;border-radius:3px;background:var(--skel);overflow:hidden}
.ir-lead .lb .tr i{display:block;height:100%;border-radius:3px}
.ir-lead .lb b{font:600 11.5px ${tk.mono};min-width:24px;text-align:right}
.ir-lead .rs{font:600 12px ${tk.mono};text-align:right}
.ir-lead-h{display:grid;grid-template-columns:22px minmax(0,1fr) 74px 42px 66px;gap:8px;padding:0 0 6px;font:600 10px/1 ${tk.mono};letter-spacing:.08em;text-transform:uppercase;color:var(--mut)}
.ir-lead-h span:nth-child(n+3){text-align:right}
.ir-stg{display:inline-flex;align-items:center;justify-content:center;height:20px;padding:0 6px;border-radius:6px;font:600 10.5px/1 ${tk.mono};white-space:nowrap}
.ir-note{font-size:11.5px;color:var(--mut);line-height:1.5;margin-top:10px}

.ir-sheet{position:fixed;inset:0;z-index:9999;background:${tk.dark ? "rgba(2,6,14,.6)" : "rgba(18,22,31,.36)"};display:flex;align-items:flex-end}
.ir-sheet-in{width:100%;max-height:88vh;display:flex;flex-direction:column;animation:ir-up .22s ease both}
.ir-sheet .ir-det{position:static;max-height:88vh;border-radius:18px 18px 0 0;border-bottom:none}

.ir-sk{border-radius:8px;background:linear-gradient(90deg,var(--skel) 25%,var(--skel2) 50%,var(--skel) 75%);background-size:200% 100%;animation:ir-shimmer 1.4s ease-in-out infinite}
.ir-empty{padding:36px 16px;text-align:center;color:var(--mut);font-size:13px}
.ir-state{display:flex;flex-direction:column;align-items:center;text-align:center;padding:64px 24px;border:1px solid var(--bd);border-radius:14px;background:var(--card);box-shadow:var(--shadow)}
.ir-foot{margin-top:14px;font-size:12px;line-height:1.6;color:var(--mut)}

@media (max-width:1280px){.ir-top{grid-template-columns:repeat(3,minmax(0,1fr))}.ir-snap{grid-column:1/-1}}
@media (max-width:1100px){.ir-main{grid-template-columns:minmax(0,1fr)}.ir-det-col{display:none}}
@media (max-width:900px){.ir-top{grid-template-columns:minmax(0,1fr)}.ir-pod-name{min-height:0}}
@media (max-width:767px){
  .ir-wrap{padding:16px 12px 40px}
  .ir-head{flex-direction:column;align-items:flex-start;gap:12px;margin-bottom:14px}
  .ir-h1{font-size:23px;margin:8px 0 6px}
  .ir-lede{font-size:13px}
  .ir-top{display:flex;overflow-x:auto;scroll-snap-type:x mandatory;margin:0 -12px 14px;padding:0 12px 4px;gap:10px}
  .ir-pod,.ir-snap{flex:0 0 84%;scroll-snap-align:start}
  .ir-bar{padding:6px;border-radius:12px}
  .ir-search{flex-basis:100%}
  .ir-select{flex:1;max-width:none}
  .ir-tiles{grid-template-columns:repeat(2,minmax(0,1fr))}
  .ir-kv{grid-template-columns:repeat(2,minmax(0,1fr))}
}
@media (prefers-reduced-motion:reduce){.ir *{animation:none!important;transition:none!important}}
`;
    return <style>{css}</style>;
}

// ═════════════════════════════════════════════════════════════════════════════
//  Small components
// ═════════════════════════════════════════════════════════════════════════════

const sv = (d, s = 14, w = 2) => <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;
const IC = {
    refresh: sv(<><path d="M21 12a9 9 0 1 1-3-6.7" /><polyline points="21 3 21 9 15 9" /></>),
    search: sv(<><circle cx="11" cy="11" r="7.5" /><line x1="20.5" y1="20.5" x2="16.4" y2="16.4" /></>, 15, 2.2),
    x: sv(<><line x1="6" y1="6" x2="18" y2="18" /><line x1="18" y1="6" x2="6" y2="18" /></>, 14, 2.4),
    list: sv(<><line x1="8" y1="6" x2="21" y2="6" /><line x1="8" y1="12" x2="21" y2="12" /><line x1="8" y1="18" x2="21" y2="18" /><circle cx="3.5" cy="6" r="1" /><circle cx="3.5" cy="12" r="1" /><circle cx="3.5" cy="18" r="1" /></>, 13),
    grid: sv(<><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></>, 13),
    trophy: sv(<><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z" /><path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3" /></>, 13),
};

function ScoreRing({ tk, score, size = 48 }) {
    const r = size / 2 - 4, c = 2 * Math.PI * r;
    const col = scoreColor(tk, score);
    return (
        <div className="ir-score" style={{ width: size, height: size }} title={`Strength score ${fmtNum(score, 1)} / 100`}>
            <svg width={size} height={size}>
                <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={tk.dark ? "rgba(255,255,255,.08)" : "rgba(18,22,31,.08)"} strokeWidth="4" />
                <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={col} strokeWidth="4" strokeLinecap="round"
                    strokeDasharray={`${(c * Math.max(0, Math.min(100, score ?? 0))) / 100} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
            </svg>
            <b style={{ color: col, fontSize: size > 52 ? 17 : 14 }}>{fmtNum(score, 0)}</b>
        </div>
    );
}
function QBadge({ tk, q }) {
    const c = tk.q[q] || tk.muted;
    return <span className="ir-badge" title={QUAD[q]?.desc} style={{ color: c, background: alpha(c, tk.dark ? 0.16 : 0.1) }}><i style={{ background: c }} />{QUAD[q]?.label || "—"}</span>;
}
function StageChip({ tk, st }) {
    const c = stageColor(tk, st);
    if (!st) return <span className="ir-stg" style={{ color: tk.muted }}>—</span>;
    return <span className="ir-stg" title={STAGE[st]?.hint} style={{ color: c, background: alpha(c.startsWith("#") ? c : "#888888", tk.dark ? 0.16 : 0.1) }}>{STAGE[st]?.label.replace("Stage ", "S") || st}</span>;
}
function RankDelta({ tk, v }) {
    if (v === null || v === undefined) return null;
    if (v === 0) return <span className="ir-dl" style={{ color: tk.muted }}>{"\u2022"} 0</span>;
    return <span className="ir-dl" style={{ color: v > 0 ? tk.pos : tk.neg }}>{v > 0 ? "\u25B2" : "\u25BC"} {Math.abs(v)}</span>;
}
const pctColor = (tk, v) => (v === null || v === undefined ? tk.muted : v >= 0 ? tk.pos : tk.neg);

// ═════════════════════════════════════════════════════════════════════════════
//  Sections
// ═════════════════════════════════════════════════════════════════════════════

function Podium({ tk, industries, selected, onSelect, onTicker, onQuad }) {
    const top = industries.slice(0, 3);
    const counts = QUADS.map(q => [q, industries.filter(i => i.quadrant === q).length]);
    const total = industries.length || 1;
    const climbers = industries.filter(i => i.rank_chg_1w > 0).sort((a, b) => b.rank_chg_1w - a.rank_chg_1w).slice(0, 3);
    // Market health is stated on its own: status only says who is ahead of whom.
    const withSt2 = industries.filter(i => num(i.pct_stage2) !== null && i.n);
    const nStocks = withSt2.reduce((x, i) => x + i.n, 0);
    const st2 = nStocks ? withSt2.reduce((x, i) => x + i.pct_stage2 * i.n, 0) / nStocks : null;
    const up3 = industries.filter(i => i.ret_3m > 0).length;
    const mood = st2 === null ? null : st2 < 25 ? ["Weak market", tk.neg] : st2 < 40 ? ["Mixed market", tk.q.IMPROVING] : ["Healthy market", tk.pos];
    return (
        <div className="ir-top">
            {top.map((d, i) => (
                <button key={d.industry} type="button" className={`ir-pod${selected === d.industry ? " on" : ""}`} style={{ "--pc": scoreColor(tk, d.score) }} onClick={() => onSelect(d.industry)}>
                    <div className="ir-pod-glow" />
                    <div className="ir-pod-r">
                        <div style={{ minWidth: 0 }}>
                            <div className="ir-pod-rank" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                                <span style={{ color: i === 0 ? (tk.dark ? "#fbbf24" : "#a16207") : undefined, display: "inline-flex" }}>{IC.trophy}</span>
                                Rank #{d.rank}
                                <RankDelta tk={tk} v={d.rank_chg_1w} />
                            </div>
                            <div className="ir-pod-name">{d.industry}</div>
                            <div className="ir-pod-sec">{d.sector} · {d.n} stocks</div>
                        </div>
                        <ScoreRing tk={tk} score={d.score} />
                    </div>
                    <div className="ir-pod-stats">
                        <div className="ir-pod-stat"><div className="k">Median RS</div><div className="v">{fmtNum(d.median_rs)}</div></div>
                        <div className="ir-pod-stat"><div className="k">In Stage 2</div><div className="v">{fmtNum(d.pct_stage2)}%</div></div>
                        <div className="ir-pod-stat"><div className="k">3M median</div><div className="v" style={{ color: pctColor(tk, d.ret_3m) }}>{fmtPct(d.ret_3m)}</div></div>
                    </div>
                    <div className="ir-pod-lead">
                        {(d.leaders || []).slice(0, 3).map(l => (
                            <span key={l.t} role="button" tabIndex={0} className="ir-tk" title={titleCase(l.n)}
                                onClick={e => { e.stopPropagation(); onTicker(e, l.t); }}
                                onKeyDown={e => { if (e.key === "Enter") { e.stopPropagation(); onTicker(e, l.t); } }}>
                                {l.t}<span>RS {fmtNum(l.rs)}</span>
                            </span>
                        ))}
                    </div>
                </button>
            ))}
            <div className="ir-snap">
                <div className="ir-snap-t">Rotation snapshot</div>
                <div className="ir-stack" aria-hidden="true">
                    {counts.map(([q, n]) => n > 0 && <i key={q} style={{ width: `${(n / total) * 100}%`, background: tk.q[q] }} />)}
                </div>
                <div className="ir-snap-q">
                    {counts.map(([q, n]) => (
                        <button key={q} type="button" onClick={() => onQuad(q)} title={QUAD[q].desc}>
                            <i style={{ background: tk.q[q] }} />{QUAD[q].label}<b>{n}</b>
                        </button>
                    ))}
                </div>
                <div className="ir-snap-f">
                    {mood && <><b style={{ color: mood[1] }}>{mood[0]}:</b> <b>{fmtNum(st2)}%</b> of stocks are in Stage 2 and <b>{up3} of {industries.length}</b> industries rose over 3 months. Status shows who is ahead of the others, not whether prices are rising.</>}
                    {climbers.length > 0 && <> Climbing this week: {climbers.map((c, i) => <span key={c.industry}>{i ? ", " : " "}<b>{c.industry}</b> <span style={{ color: tk.pos }}>{"\u25B2"}{c.rank_chg_1w}</span></span>)}.</>}
                </div>
            </div>
        </div>
    );
}

const COLS = [
    { id: "rank", label: "#", l: true },
    { id: "industry", label: "Industry", l: true },
    { id: "score", label: "Score" },
    { id: "quadrant", label: "Status", l: true },
    { id: "median_rs", label: "Med RS" },
    { id: "pct_stage2", label: "Stage 2" },
    { id: "ret_3m", label: "3M" },
    { id: "ret_6m", label: "6M" },
    { id: "sales_q", label: "Sales Q" },
    { id: "leaders", label: "Leaders", l: true },
];

const RankTable = memo(function RankTable({ tk, rows, sort, setSort, selected, onSelect, onTicker, compact }) {
    const click = id => { if (id === "leaders") return; setSort(s => (s.id === id ? { id, dir: -s.dir } : { id, dir: id === "rank" || id === "industry" || id === "quadrant" ? 1 : -1 })); };
    if (compact) return (
        <div>
            {rows.map(d => (
                <div key={d.industry} className="ir-mrow" onClick={() => onSelect(d.industry)}>
                    <div className="ir-rk"><b>{d.rank}</b><RankDelta tk={tk} v={d.rank_chg_1w} /></div>
                    <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 600, fontSize: 14, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{d.industry}</div>
                        <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 5, flexWrap: "wrap" }}>
                            <QBadge tk={tk} q={d.quadrant} />
                            <span className="ir-mono" style={{ fontSize: 11.5, color: tk.sub }}>RS {fmtNum(d.median_rs)} · S2 {fmtNum(d.pct_stage2)}% · <span style={{ color: pctColor(tk, d.ret_3m) }}>{fmtPct(d.ret_3m)}</span></span>
                        </div>
                    </div>
                    <ScoreRing tk={tk} score={d.score} size={40} />
                </div>
            ))}
        </div>
    );
    return (
        <div className="ir-tbl-wrap">
            <table className="ir-tbl">
                <thead>
                    <tr>
                        {COLS.map(c => (
                            <th key={c.id} className={`${c.l ? "l" : ""}${sort.id === c.id ? " on" : ""}`} onClick={() => click(c.id)}
                                aria-sort={sort.id === c.id ? (sort.dir > 0 ? "ascending" : "descending") : "none"}>
                                {c.label}{sort.id === c.id ? (sort.dir > 0 ? " \u2191" : " \u2193") : ""}
                            </th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {rows.map(d => (
                        <tr key={d.industry} className={selected === d.industry ? "on" : ""} onClick={() => onSelect(d.industry)}>
                            <td className="l"><div className="ir-rk"><b>{d.rank}</b><RankDelta tk={tk} v={d.rank_chg_1w} /></div></td>
                            <td className="l"><div className="ir-ind"><div className="n" title={d.industry}>{d.industry}</div><div className="s">{d.sector} · {d.n} stocks</div></div></td>
                            <td><span className="ir-bar-sc"><span className="tr"><i style={{ width: `${d.score}%`, background: scoreColor(tk, d.score) }} /></span><b style={{ color: scoreColor(tk, d.score) }}>{fmtNum(d.score, 0)}</b></span></td>
                            <td className="l"><QBadge tk={tk} q={d.quadrant} /></td>
                            <td><span className="ir-n">{fmtNum(d.median_rs)}</span></td>
                            <td><span className="ir-n">{fmtNum(d.pct_stage2)}%</span></td>
                            <td><span className="ir-n" style={{ color: pctColor(tk, d.ret_3m) }}>{fmtPct(d.ret_3m)}</span></td>
                            <td><span className="ir-n" style={{ color: pctColor(tk, d.ret_6m) }}>{fmtPct(d.ret_6m)}</span></td>
                            <td><span className="ir-n" style={{ color: pctColor(tk, d.sales_q) }}>{fmtPct(d.sales_q, 0)}</span></td>
                            <td className="l">
                                <span className="ir-tops">
                                    {(d.leaders || []).slice(0, 2).map(l => (
                                        <button key={l.t} type="button" className="ir-tk" title={`${titleCase(l.n)} · leader score ${fmtNum(l.s)}`} onClick={e => { e.stopPropagation(); onTicker(e, l.t); }}>{l.t}</button>
                                    ))}
                                </span>
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>
            {rows.length === 0 && <div className="ir-empty">No industries match these filters.</div>}
        </div>
    );
});

const Heatmap = memo(function Heatmap({ tk, rows, selected, onSelect }) {
    const groups = useMemo(() => {
        const m = new Map();
        rows.forEach(r => { (m.get(r.sector) || m.set(r.sector, []).get(r.sector)).push(r); });
        return [...m.entries()].map(([sector, list]) => ({
            sector, list: list.sort((a, b) => b.score - a.score),
            avg: list.reduce((x, r) => x + r.score, 0) / list.length,
        })).sort((a, b) => b.avg - a.avg);
    }, [rows]);
    if (!rows.length) return <div className="ir-empty">No industries match these filters.</div>;
    return (
        <div className="ir-heat">
            <div className="ir-legend">
                <span>Weak</span>
                <span className="g" style={{ background: `linear-gradient(90deg, ${scoreColor(tk, 0)}, ${scoreColor(tk, 50)}, ${scoreColor(tk, 100)})` }} />
                <span>Strong</span>
                <span style={{ marginLeft: "auto" }}>Sectors ordered by average industry score</span>
            </div>
            {groups.map(g => (
                <div key={g.sector}>
                    <div className="ir-hs-h"><b>{g.sector}</b><span>avg {fmtNum(g.avg, 0)} · {g.list.length} {g.list.length === 1 ? "industry" : "industries"}</span></div>
                    <div className="ir-tiles">
                        {g.list.map(d => {
                            const c = scoreColor(tk, d.score);
                            return (
                                <button key={d.industry} type="button" className={`ir-tile${selected === d.industry ? " on" : ""}`}
                                    title={`${d.industry} · score ${fmtNum(d.score, 1)} · ${QUAD[d.quadrant]?.label || "no status"}`}
                                    style={{ background: scoreColor(tk, d.score, tk.dark ? 0.16 : 0.11), borderColor: scoreColor(tk, d.score, tk.dark ? 0.32 : 0.24) }}
                                    onClick={() => onSelect(d.industry)}>
                                    <span className="r">#{d.rank}</span>
                                    <span className="n" style={{ paddingRight: 26 }}>{d.industry}</span>
                                    <span className="f">
                                        <span className="sc" style={{ color: c }}>{fmtNum(d.score, 0)}</span>
                                        <span className="ld" style={{ color: tk.q[d.quadrant] }}>{d.leaders?.[0]?.t || ""}</span>
                                    </span>
                                </button>
                            );
                        })}
                    </div>
                </div>
            ))}
        </div>
    );
});

function Detail({ tk, d, onTicker, onClose }) {
    const [members, setMembers] = useState(null);
    const [err, setErr] = useState(false);
    const [all, setAll] = useState(false);
    const bodyRef = useRef(null);
    useEffect(() => {
        if (!d) return;
        let live = true;
        setMembers(null); setErr(false); setAll(false);
        bodyRef.current?.scrollTo?.({ top: 0 });
        loadMembers(d.industry).then(r => { if (live) setMembers(r); }).catch(() => { if (live) setErr(true); });
        return () => { live = false; };
    }, [d]);
    if (!d) return <div className="ir-card ir-det"><div className="ir-empty">Select an industry to see its leaders.</div></div>;
    const breadth = [
        ["Stage 2 · uptrend", d.pct_stage2, tk.q.LEADING],
        ["Above 50 DMA", d.pct_above_50, tk.accent],
        ["Above 200 DMA", d.pct_above_200, tk.accent],
        ["Within 10% of high", d.pct_near_high, tk.q.IMPROVING],
        ["Stage 4 · downtrend", d.pct_stage4, tk.q.LAGGING],
    ];
    const shown = members ? (all ? members : members.slice(0, 12)) : [];
    return (
        <div className="ir-card ir-det">
            <div className="ir-det-h">
                <div className="ir-det-top">
                    <ScoreRing tk={tk} score={d.score} size={56} />
                    <div style={{ minWidth: 0, flex: 1 }}>
                        <div className="ir-pod-rank">Rank #{d.rank} of industries</div>
                        <div className="ir-det-n" style={{ marginTop: 5 }}>{d.industry}</div>
                        <div className="ir-det-s">{d.sector} · {d.n} stocks · {fmtCr(d.mcap)}</div>
                    </div>
                    {onClose && <button type="button" className="ir-btn sm" aria-label="Close" onClick={onClose} style={{ width: 30, padding: 0 }}>{IC.x}</button>}
                </div>
                <div className="ir-det-tags">
                    <QBadge tk={tk} q={d.quadrant} />
                    {d.rank_chg_1w !== null && d.rank_chg_1w !== undefined && <span className="ir-badge" style={{ background: "var(--field)", color: tk.sub }}>1W <RankDelta tk={tk} v={d.rank_chg_1w} /></span>}
                    {d.rank_chg_1m !== null && d.rank_chg_1m !== undefined && <span className="ir-badge" style={{ background: "var(--field)", color: tk.sub }}>1M <RankDelta tk={tk} v={d.rank_chg_1m} /></span>}
                </div>
            </div>
            <div className="ir-det-body" ref={bodyRef}>
                <div className="ir-sec">
                    <div className="ir-sec-t"><span>Trend breadth</span><span>% of stocks</span></div>
                    {breadth.map(([k, v, c]) => (
                        <div key={k} className="ir-br"><span>{k}</span><span className="tr"><i style={{ width: `${Math.max(0, Math.min(100, v ?? 0))}%`, background: c }} /></span><b>{fmtNum(v)}%</b></div>
                    ))}
                </div>
                <div className="ir-sec">
                    <div className="ir-sec-t"><span>Momentum & fundamentals</span><span>medians</span></div>
                    <div className="ir-kv">
                        <div><div className="k">Median RS</div><div className="v">{fmtNum(d.median_rs)}</div></div>
                        <div><div className="k">Cap-wt RS</div><div className="v">{fmtNum(d.capw_rs)}</div></div>
                        <div><div className="k">3M return</div><div className="v" style={{ color: pctColor(tk, d.ret_3m) }}>{fmtPct(d.ret_3m)}</div></div>
                        <div><div className="k">6M return</div><div className="v" style={{ color: pctColor(tk, d.ret_6m) }}>{fmtPct(d.ret_6m)}</div></div>
                        <div><div className="k">12M return</div><div className="v" style={{ color: pctColor(tk, d.ret_12m) }}>{fmtPct(d.ret_12m)}</div></div>
                        <div><div className="k">Sales YoY (Q)</div><div className="v" style={{ color: pctColor(tk, d.sales_q) }}>{fmtPct(d.sales_q, 0)}</div></div>
                        <div><div className="k">Profit YoY (Q)</div><div className="v" style={{ color: pctColor(tk, d.pat_q) }}>{fmtPct(d.pat_q, 0)}</div></div>
                        <div><div className="k">ROCE</div><div className="v">{fmtPct(d.roce, 1, false)}</div></div>
                        <div><div className="k">P/E</div><div className="v">{d.pe ? `${fmtNum(d.pe, 1)}x` : "—"}</div></div>
                    </div>
                </div>
                <div className="ir-sec" style={{ borderBottom: "none" }}>
                    <div className="ir-sec-t"><span>Leaders in {d.industry}</span><span>{members ? members.length : ""}</span></div>
                    <div className="ir-lead-h"><span>#</span><span>Stock</span><span>Leader</span><span>RS</span><span>3M</span></div>
                    {!members && !err && Array.from({ length: 6 }).map((_, i) => <div key={i} className="ir-sk" style={{ height: 34, margin: "6px 0" }} />)}
                    {err && <div className="ir-empty">Couldn’t load the stocks. <button type="button" className="ir-btn sm" onClick={() => { setErr(false); loadMembers(d.industry).then(setMembers).catch(() => setErr(true)); }}>Retry</button></div>}
                    {shown.map(s => (
                        <div key={s.ticker} className="ir-lead" role="button" tabIndex={0} title={`${titleCase(s.name)} · ${STAGE[s.trend]?.label || "no stage"} · ${fmtPct(s.pct_from_high)} from 52W high`}
                            onClick={e => onTicker(e, s.ticker)} onKeyDown={e => { if (e.key === "Enter") onTicker(e, s.ticker); }}>
                            <span className={`rk${s.rank <= 3 ? " g" : ""}`}>{s.rank}</span>
                            <div style={{ minWidth: 0 }}>
                                <div className="t" style={{ display: "flex", alignItems: "center", gap: 6 }}>{s.ticker}<StageChip tk={tk} st={s.trend} /></div>
                                <div className="nm">{titleCase(s.name)} · {fmtCr(s.mcap)}</div>
                            </div>
                            <span className="lb"><span className="tr"><i style={{ width: `${s.leader_score ?? 0}%`, background: scoreColor(tk, s.leader_score) }} /></span><b>{fmtNum(s.leader_score)}</b></span>
                            <span className="rs">{fmtNum(s.rs)}</span>
                            <span className="rs" style={{ color: pctColor(tk, s.ret_3m) }}>{fmtPct(s.ret_3m)}</span>
                        </div>
                    ))}
                    {members && members.length > 12 && (
                        <div style={{ display: "flex", justifyContent: "center", marginTop: 10 }}>
                            <button type="button" className="ir-btn sm" onClick={() => setAll(a => !a)}>{all ? "Show top 12" : `Show all ${members.length}`}</button>
                        </div>
                    )}
                    <div className="ir-note">Leader score blends RS rating (35%), fundamentals score (25%), growth score (15%), trend stage (15%) and distance from the 52-week high (10%).</div>
                </div>
            </div>
        </div>
    );
}

function Skeleton() {
    return (
        <div className="ir-wrap" aria-busy="true">
            <div className="ir-head"><div style={{ flex: 1 }}><div className="ir-sk" style={{ width: 180, height: 10 }} /><div className="ir-sk" style={{ width: 300, height: 30, marginTop: 14 }} /><div className="ir-sk" style={{ width: "55%", height: 12, marginTop: 12 }} /></div></div>
            <div className="ir-top">{[0, 1, 2, 3].map(i => <div key={i} className="ir-sk" style={{ height: 196, borderRadius: 14 }} />)}</div>
            <div className="ir-sk" style={{ height: 52, borderRadius: 14, marginBottom: 14 }} />
            <div className="ir-main"><div className="ir-sk" style={{ height: 620, borderRadius: 14 }} /><div className="ir-sk ir-det-col" style={{ height: 620, borderRadius: 14 }} /></div>
        </div>
    );
}

// ═════════════════════════════════════════════════════════════════════════════
//  Page
// ═════════════════════════════════════════════════════════════════════════════

export default function IndustryRotationModule({ T }) {
    const tk = useMemo(() => makeTokens(T), [T]);
    const openTicker = useContext(OpenTickerContext);
    const [data, setData] = useState(_cache);
    const [status, setStatus] = useState(_cache ? "ready" : "loading");
    const [refreshing, setRefreshing] = useState(false);
    const [error, setError] = useState(null);
    const [view, setView] = useState("rank");
    const [quad, setQuad] = useState("all");
    const [sector, setSector] = useState("all");
    const [query, setQuery] = useState("");
    const dq = useDeferredValue(query);
    const [sort, setSort] = useState({ id: "rank", dir: 1 });
    const [selected, setSelected] = useState(null);
    const [sheet, setSheet] = useState(false);
    const [narrow, setNarrow] = useState(() => typeof window !== "undefined" && window.innerWidth < 1100);
    const [phone, setPhone] = useState(() => typeof window !== "undefined" && window.innerWidth < 768);

    useEffect(() => {
        const on = () => { setNarrow(window.innerWidth < 1100); setPhone(window.innerWidth < 768); };
        window.addEventListener("resize", on);
        return () => window.removeEventListener("resize", on);
    }, []);

    const load = useCallback(async (force = false) => {
        if (!force && _cache && Date.now() - _cache.loadedAt < FRESH_MS) { setData(_cache); setStatus("ready"); return; }
        const had = !!_cache;
        if (had) setRefreshing(true); else setStatus("loading");
        setError(null);
        try { const c = await prefetchIndustryRotation({ force }); setData(c); setStatus("ready"); }
        catch (e) { if (!had) { setError(e?.message || "Could not load"); setStatus("error"); } }
        finally { setRefreshing(false); }
    }, []);
    useEffect(() => { load(false); }, [load]);

    const industries = useMemo(() => data?.industries || [], [data]);
    useEffect(() => { if (!selected && industries.length && !narrow) setSelected(industries[0].industry); }, [industries, selected, narrow]);

    const sectors = useMemo(() => [...new Set(industries.map(i => i.sector))].sort(), [industries]);
    const rows = useMemo(() => {
        const q = dq.trim().toLowerCase();
        let r = industries.filter(i =>
            (quad === "all" || i.quadrant === quad) && (sector === "all" || i.sector === sector) &&
            (!q || i.industry.toLowerCase().includes(q) || i.sector.toLowerCase().includes(q) || (i.leaders || []).some(l => l.t.toLowerCase().includes(q) || String(l.n || "").toLowerCase().includes(q))));
        const k = sort.id;
        if (k !== "rank") {
            r = [...r].sort((a, b) => {
                if (k === "industry") return a.industry.localeCompare(b.industry) * sort.dir;
                if (k === "quadrant") return ((QUADS.indexOf(a.quadrant) - QUADS.indexOf(b.quadrant)) || (a.rank - b.rank)) * sort.dir;
                const va = a[k] ?? -Infinity, vb = b[k] ?? -Infinity;
                return (va - vb) * sort.dir || a.rank - b.rank;
            });
        } else if (sort.dir < 0) r = [...r].reverse();
        return r;
    }, [industries, quad, sector, dq, sort]);

    const selRow = useMemo(() => industries.find(i => i.industry === selected) || null, [industries, selected]);
    const onSelect = useCallback(ind => { setSelected(ind); if (window.innerWidth < 1100) setSheet(true); }, []);
    const onTicker = useCallback((e, t) => { if (openTicker) openTickerFromEvent(e, t, openTicker); }, [openTicker]);
    const onQuad = useCallback(q => setQuad(cur => (cur === q ? "all" : q)), []);

    if (status === "loading" && !data) return <div className="ir"><Styles tk={tk} /><Skeleton /></div>;
    if (status === "error" && !data) return (
        <div className="ir"><Styles tk={tk} />
            <div className="ir-wrap"><div className="ir-state" role="alert">
                <div style={{ fontSize: 17, fontWeight: 600, marginBottom: 8 }}>Industry rotation is unavailable</div>
                <div style={{ fontSize: 13.5, color: tk.sub, maxWidth: 420, lineHeight: 1.6, marginBottom: 14 }}>The industry data couldn’t be loaded right now. Please try again in a moment.</div>
                {error && <div className="ir-mono" style={{ fontSize: 11, color: tk.muted, marginBottom: 16 }}>{error}</div>}
                <button type="button" className="ir-btn" onClick={() => load(true)}>{IC.refresh} Try again</button>
            </div></div>
        </div>
    );

    const filtered = quad !== "all" || sector !== "all" || !!dq.trim();
    return (
        <div className="ir">
            <Styles tk={tk} />
            <div className="ir-wrap">
                <header className="ir-head">
                    <div>
                        <div className="ir-eyebrow">TechEdge · Industry rotation</div>
                        <h1 className="ir-h1">Industry Rotation</h1>
                        <p className="ir-lede">Every NSE industry ranked by relative strength, trend breadth, momentum and earnings growth — and the stocks leading each one.</p>
                    </div>
                    <div className="ir-headr">
                        <span className="ir-chip">Updated <b>{fmtAsOf(data?.asOf)}</b></span>
                        <button type="button" className="ir-btn" onClick={() => load(true)} disabled={refreshing}>
                            <span className={refreshing ? "ir-spin" : ""} style={{ display: "inline-flex" }}>{IC.refresh}</span>{refreshing ? "Updating" : "Refresh"}
                        </button>
                    </div>
                </header>

                <Podium tk={tk} industries={industries} selected={selected} onSelect={onSelect} onTicker={onTicker} onQuad={onQuad} />

                <div className="ir-bar">
                    <label className="ir-search">
                        {IC.search}
                        <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Find an industry, sector or stock…" aria-label="Search industries" />
                        {query && <button type="button" className="ir-btn sm" style={{ border: "none", background: "transparent" }} onClick={() => setQuery("")} aria-label="Clear">{IC.x}</button>}
                    </label>
                    <select className="ir-select" value={sector} onChange={e => setSector(e.target.value)} aria-label="Sector">
                        <option value="all">All sectors</option>
                        {sectors.map(s => <option key={s} value={s}>{s}</option>)}
                    </select>
                    {!phone && (
                        <div className="ir-seg" role="tablist" aria-label="Status">
                            <button type="button" className={quad === "all" ? "on" : ""} onClick={() => setQuad("all")}>All</button>
                            {QUADS.map(q => <button key={q} type="button" className={quad === q ? "on" : ""} onClick={() => onQuad(q)}><i style={{ background: tk.q[q] }} />{QUAD[q].label}</button>)}
                        </div>
                    )}
                    {phone && (
                        <select className="ir-select" value={quad} onChange={e => setQuad(e.target.value)} aria-label="Status">
                            <option value="all">All statuses</option>
                            {QUADS.map(q => <option key={q} value={q}>{QUAD[q].label}</option>)}
                        </select>
                    )}
                    <div className="ir-seg" role="tablist" aria-label="View" style={{ marginLeft: phone ? 0 : "auto" }}>
                        <button type="button" className={view === "rank" ? "on" : ""} onClick={() => setView("rank")}>{IC.list}Rankings</button>
                        <button type="button" className={view === "heat" ? "on" : ""} onClick={() => setView("heat")}>{IC.grid}Heatmap</button>
                    </div>
                </div>

                <div className="ir-main">
                    <section className="ir-card" aria-label="Industries">
                        <div className="ir-card-h">
                            <div>
                                <div className="ir-card-t">{view === "rank" ? "Industry rankings" : "Industry heatmap"}</div>
                                <div className="ir-card-s">{rows.length} of {industries.length} industries{filtered ? " · filtered" : ""} · click one to see its leaders</div>
                            </div>
                            {filtered && <button type="button" className="ir-btn sm" onClick={() => { setQuad("all"); setSector("all"); setQuery(""); }}>Clear filters</button>}
                        </div>
                        {view === "rank"
                            ? <RankTable tk={tk} rows={rows} sort={sort} setSort={setSort} selected={selected} onSelect={onSelect} onTicker={onTicker} compact={phone} />
                            : <Heatmap tk={tk} rows={rows} selected={selected} onSelect={onSelect} />}
                    </section>
                    {!narrow && <div className="ir-det-col"><Detail tk={tk} d={selRow} onTicker={onTicker} /></div>}
                </div>

                <p className="ir-foot">
                    Score (0–100) ranks each industry against the others: median RS rating 30%, share of stocks in Stage 2 15%, median 3-month return 15%,
                    6-month return 10%, share above the 50-day average 10%, share near 52-week highs 10%, and quarterly sales and profit growth 10%.
                    Status compares each industry with the median industry: strength is its median RS rating and 6-month return, and momentum is the last 3 months’ return against the 3 months before. Only industries with at least three listed stocks above ₹100 Cr are ranked.
                </p>
            </div>

            {narrow && sheet && selRow && (
                <div className="ir-sheet" onClick={() => setSheet(false)}>
                    <div className="ir-sheet-in" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={selRow.industry}>
                        <Detail tk={tk} d={selRow} onTicker={onTicker} onClose={() => setSheet(false)} />
                    </div>
                </div>
            )}
        </div>
    );
}
