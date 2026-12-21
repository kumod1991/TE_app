import { useState, useEffect, useMemo, useRef, useCallback, memo } from "react";

/* ============================================================================
 * Sector Rotation (RRG) — TechEdge › Sector Rotation
 * ----------------------------------------------------------------------------
 * Own lazy-loaded file (was ~1,300 lines inside App.jsx).
 *
 * Speed:
 *  • One request when the get_sector_rotation RPC exists (see
 *    sector_rotation_backend.sql); otherwise the old two REST calls.
 *  • Cached data of any recent day paints instantly, then refreshes quietly.
 *  • prefetchSectorRotation() lets App warm data + code before the tab opens.
 *  • All maths is one pure, memoised pass per timeframe (no setState chains),
 *    trails use a rolling sum (O(n) instead of O(n × lookback)).
 *  • The chart's static layer (grid, quadrants, ticks) is drawn once into an
 *    offscreen canvas; hover only repaints dots, trails and labels, and all
 *    paints are coalesced into one animation frame. No per-dot shadow blur.
 * ============================================================================ */

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;
const HDR = { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}`, Accept: "application/json" };

// ═════════════════════════════════════════════════════════════════════════════
//  Reference data
// ═════════════════════════════════════════════════════════════════════════════

const SECTOR_LABELS = {
    nifty_bank: "Bank", nifty_it: "IT", nifty_auto: "Auto", nifty_fmcg: "FMCG", nifty_pharma: "Pharma", nifty_metal: "Metal",
    nifty_energy: "Energy", nifty_realty: "Realty", nifty_infra: "Infra", nifty_psu_bank: "PSU Bank", nifty_pvt_bank: "Pvt Bank",
    nifty_fin_services: "Fin Services", nifty_media: "Media", nifty_consumer_durable: "Cons Durables", nifty_defence: "Defence",
    nifty_chemicals: "Chemicals", nifty_capital_markets: "Cap Markets", nifty_transport: "Transport", nifty_tourism: "Tourism",
    nifty_housing: "Housing", nifty_railway_psu: "Railway PSU", nifty_cpse: "CPSE", nifty_cement: "Cement", nifty_healthcare: "Healthcare",
    bank: "Bank", pvt_bank: "Pvt Bank", fin_services: "Fin Services", it: "IT", fmcg: "FMCG", pharma: "Pharma",
    healthcare: "Healthcare", cons_dur: "Cons Durables", auto: "Auto", metal: "Metal", energy: "Energy", realty: "Realty",
    infra: "Infra", psu_bank: "PSU Bank", media: "Media", cement: "Cement", housing: "Housing", defence: "Defence",
    chemicals: "Chemicals", cap_markets: "Cap Markets", transport: "Transport", tourism: "Tourism", railway_psu: "Railway PSU", cpse: "CPSE",
};
const SECTOR_GROUPS = {
    bank: "core", pvt_bank: "core", fin_services: "cyclical", it: "core", fmcg: "core", pharma: "core", healthcare: "core",
    cons_dur: "core", auto: "cyclical", metal: "cyclical", energy: "cyclical", realty: "cyclical", infra: "cyclical",
    psu_bank: "cyclical", media: "cyclical", cement: "cyclical", housing: "cyclical", defence: "thematic", chemicals: "thematic",
    cap_markets: "thematic", transport: "thematic", tourism: "thematic", railway_psu: "thematic", cpse: "thematic",
};
const GROUP_LABEL = { core: "Core", cyclical: "Cyclical", thematic: "Thematic" };
const KNOWN_SECTORS = Object.keys(SECTOR_GROUPS);
const shortKey = s => String(s || "").replace(/^nifty_/, "");

const QUADS = ["LEADING", "IMPROVING", "WEAKENING", "LAGGING"];
const STATUS = {
    LEADING: { label: "Leading", desc: "Strong, and still rising", hint: "Strong & rising" },
    IMPROVING: { label: "Improving", desc: "Was weak, now gaining", hint: "Weak but gaining" },
    WEAKENING: { label: "Weakening", desc: "Was strong, now fading", hint: "Strong but fading" },
    LAGGING: { label: "Lagging", desc: "Weak, and still falling behind", hint: "Weak & falling" },
};
const STATUS_ORDER = { LEADING: 0, IMPROVING: 1, WEAKENING: 2, LAGGING: 3 };
const TIMEFRAMES = [
    { id: "10D", label: "10D", long: "10 days", n: 10 },
    { id: "1M", label: "1M", long: "1 month", n: 21 },
    { id: "3M", label: "3M", long: "3 months", n: 63 },
    { id: "6M", label: "6M", long: "6 months", n: 126 },
];
const TRAIL_LEN = 20;
const SHIFT_WINDOW = 5;

// ═════════════════════════════════════════════════════════════════════════════
//  Data layer — module cache, localStorage, single-flight fetch
// ═════════════════════════════════════════════════════════════════════════════

const LS_KEY = "te_sector_rot_v4";
const LS_OLD_KEYS = ["te_sector_cache_v3"];
const FRESH_MS = 5 * 60 * 1000;            // re-check the server after 5 min
const SHOW_STALE_MS = 7 * 24 * 3600 * 1000; // paint cached data up to a week old while refreshing
const RPC_MISSING_KEY = "te_sector_rot_rpc_missing";

let _cache = null;      // { snapshot: [...], hist: { sector: [{date, rs}] }, loadedAt }
let _inflight = null;

(function seed() {
    try {
        const s = JSON.parse(localStorage.getItem(LS_KEY) || "null");
        if (s && s.loadedAt && Date.now() - s.loadedAt < SHOW_STALE_MS && Array.isArray(s.snapshot) && s.hist) _cache = s;
    } catch { /* ignore */ }
})();

function persist(c) {
    try {
        LS_OLD_KEYS.forEach(k => localStorage.removeItem(k));
        // Compact form: [date, rs] pairs — about a third of the object form.
        const hist = {};
        Object.entries(c.hist).forEach(([k, pts]) => { hist[k] = pts.map(p => [p.date, p.rs]); });
        localStorage.setItem(LS_KEY, JSON.stringify({ snapshot: c.snapshot, hist, loadedAt: c.loadedAt, compact: true }));
    } catch { /* quota — ignore */ }
}
function expandHist(h, compact) {
    const out = {};
    Object.entries(h || {}).forEach(([k, pts]) => {
        if (!Array.isArray(pts)) return;
        const arr = [];
        for (const p of pts) {
            const date = compact || Array.isArray(p) ? p[0] : p.date;
            const rs = +(compact || Array.isArray(p) ? p[1] : p.rs);
            if (date && isFinite(rs) && rs > 0) arr.push({ date: String(date).slice(0, 10), rs });
        }
        if (arr.length) out[shortKey(k)] = arr;
    });
    return out;
}
if (_cache?.compact) _cache = { ..._cache, hist: expandHist(_cache.hist, true), compact: false };

function mapSnapshot(rows) {
    return rows.map(d => {
        const key = shortKey(d.sector);
        return {
            sector: key,
            date: d.date ? String(d.date).slice(0, 10) : null,
            label: SECTOR_LABELS[key] || SECTOR_LABELS[d.sector] || d.sector,
            group: SECTOR_GROUPS[key] || "core",
            rs_spread: +parseFloat(d.rs_spread ?? d.rs_ratio ?? 0) || 0,
            momentum: +parseFloat(d.momentum ?? 0) || 0,
            rs_velocity: +parseFloat(d.rs_velocity ?? 0) || 0,
            quadrant: QUADS.includes(String(d.quadrant || "").toUpperCase()) ? String(d.quadrant).toUpperCase() : null,
            _rank: +parseFloat(d.opportunity_score ?? 0) || 0,
        };
    });
}

async function getJson(url, init) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 20000);
    try {
        const r = await fetch(url, { ...init, signal: ctl.signal });
        if (!r.ok) {
            const err = new Error(`HTTP ${r.status}`);
            err.status = r.status;
            try { const b = await r.json(); err.code = b?.code; err.message = b?.message || err.message; } catch { /* ignore */ }
            throw err;
        }
        return await r.json();
    } finally { clearTimeout(t); }
}

async function fetchViaRpc(sinceStr) {
    const body = await getJson(`${SUPABASE_URL}/rest/v1/rpc/get_sector_rotation`, {
        method: "POST",
        headers: { ...HDR, "Content-Type": "application/json" },
        body: JSON.stringify({ p_since: sinceStr }),
    });
    const payload = Array.isArray(body) ? body[0] : body;
    if (!payload || !Array.isArray(payload.snapshot)) throw new Error("Bad RPC payload");
    return { snapshotRows: payload.snapshot, hist: expandHist(payload.hist, true) };
}

async function fetchViaRest(sinceStr) {
    const inList = `sector=in.(${KNOWN_SECTORS.map(encodeURIComponent).join(",")})`;
    const [snapshotRows, rows] = await Promise.all([
        getJson(`${SUPABASE_URL}/rest/v1/sector_rotation_snapshot?select=*&order=sector.asc`, { headers: HDR }),
        getJson(`${SUPABASE_URL}/rest/v1/sector_rs?select=date,sector,rs&${inList}&date=gte.${sinceStr}&order=date.asc&limit=10000`, { headers: HDR })
            .catch(() => []),
    ]);
    const hist = {};
    (Array.isArray(rows) ? rows : []).forEach(r => {
        const rs = +r.rs;
        if (!isFinite(rs) || rs <= 0) return;
        const k = shortKey(r.sector);
        (hist[k] || (hist[k] = [])).push({ date: String(r.date).slice(0, 10), rs });
    });
    return { snapshotRows, hist };
}

async function fetchSectorRotation() {
    const since = new Date();
    since.setDate(since.getDate() - 290); // 6M lookback (126 sessions) + 20-point trail + holidays
    const sinceStr = since.toISOString().slice(0, 10);
    let res = null;
    let rpcMissing = false;
    try { rpcMissing = sessionStorage.getItem(RPC_MISSING_KEY) === "1"; } catch { /* ignore */ }
    if (!rpcMissing) {
        try { res = await fetchViaRpc(sinceStr); }
        catch (e) {
            if (e.status === 404 || e.code === "PGRST202" || e.code === "42883") {
                try { sessionStorage.setItem(RPC_MISSING_KEY, "1"); } catch { /* ignore */ }
            }
        }
    }
    if (!res) res = await fetchViaRest(sinceStr);
    if (!Array.isArray(res.snapshotRows) || !res.snapshotRows.length) throw new Error("Sector data isn't ready yet.");
    return { snapshot: mapSnapshot(res.snapshotRows), hist: res.hist, loadedAt: Date.now() };
}

/** Warm the data (and, via dynamic import, the code) before the tab opens. */
export function prefetchSectorRotation({ force = false } = {}) {
    if (!force && _cache && Date.now() - _cache.loadedAt < FRESH_MS) return Promise.resolve(_cache);
    if (_inflight) return _inflight;
    _inflight = fetchSectorRotation()
        .then(c => { _cache = c; persist(c); return c; })
        .finally(() => { _inflight = null; });
    return _inflight;
}

// ═════════════════════════════════════════════════════════════════════════════
//  Maths — one pure pass per timeframe
// ═════════════════════════════════════════════════════════════════════════════

const quadOf = (x, y) => (x > 0 ? (y > 0 ? "LEADING" : "WEAKENING") : (y > 0 ? "IMPROVING" : "LAGGING"));

/**
 * Strength (x) = RS vs its own `lookback`-session average, as a fraction.
 * Momentum (y) = % change in RS over `lookback` sessions.
 * The same definition is used for the dot and every trail point, so a trail
 * always ends exactly on its dot.
 */
function computeModel(data, lookback) {
    const { snapshot, hist } = data;
    const trails = {};
    const bySector = {};
    Object.entries(hist).forEach(([sector, pts]) => {
        const n = pts.length;
        if (n < lookback + 1) return;
        // rolling sum over the `lookback` points ending at i (inclusive)
        const start = Math.max(lookback, n - TRAIL_LEN);
        let sum = 0;
        for (let j = start - lookback + 1; j <= start; j++) sum += pts[j].rs;
        const tr = [];
        for (let i = start; i < n; i++) {
            if (i > start) sum += pts[i].rs - pts[i - lookback].rs;
            const sma = sum / lookback;
            const x = (pts[i].rs - sma) / (sma || 1);
            const prev = pts[i - lookback].rs;
            const y = prev ? (pts[i].rs / prev - 1) * 100 : 0;
            if (isFinite(x) && isFinite(y)) tr.push({ x, y, date: pts[i].date, q: quadOf(x, y) });
        }
        if (!tr.length) return;
        trails[sector] = tr;
        const last = tr[tr.length - 1];
        const vel = pts[n - 1].rs - pts[Math.max(0, n - 6)].rs;
        const quadrant = last.q;
        let days = 1;
        for (let i = tr.length - 2; i >= 0 && tr[i].q === quadrant; i--) days++;
        const before = tr.length > SHIFT_WINDOW ? tr[tr.length - 1 - SHIFT_WINDOW] : null;
        const ref = tr[Math.max(0, tr.length - 6)];
        bySector[sector] = {
            rs_spread: last.x, momentum: last.y, rs_velocity: vel, quadrant,
            daysInQuad: days, daysCapped: days >= tr.length,
            prevQuad: before ? before.q : null,
            dx: last.x - ref.x, dy: last.y - ref.y,
            heading: Math.atan2(last.y - ref.y, (last.x - ref.x) * 100),
            lastDate: last.date,
            _rank: 0.35 * last.x + 0.25 * (last.y / 10) + 0.15 * vel
                + 0.15 * (quadrant === "LEADING" || quadrant === "IMPROVING" ? 1 : 0) + 0.10 * (last.x > 0 ? 1 : 0),
        };
    });

    const rows = snapshot.map(s => {
        const c = bySector[s.sector];
        if (!c) return { ...s, quadrant: s.quadrant || quadOf(s.rs_spread, s.momentum), insufficient: true, daysInQuad: null, prevQuad: null, dx: 0, dy: 0, heading: null };
        return { ...s, ...c, insufficient: false };
    });
    const lastDate = rows.reduce((m, r) => (r.lastDate && (!m || r.lastDate > m) ? r.lastDate : m), null)
        || snapshot.reduce((m, r) => (r.date && (!m || r.date > m) ? r.date : m), null);
    return { rows, trails, lastDate };
}

// ═════════════════════════════════════════════════════════════════════════════
//  Theme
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
    const h = hex.replace("#", "");
    const n = parseInt(h.length === 3 ? h.split("").map(c => c + c).join("") : h, 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

// ═════════════════════════════════════════════════════════════════════════════
//  RRG renderer (canvas)
// ═════════════════════════════════════════════════════════════════════════════

const PAD = { top: 18, right: 22, bottom: 42, left: 54 };

function chartPalette(tk) {
    return tk.dark ? {
        surface0: "#0b1424", surface1: "#0d1728",
        grid: "rgba(148,163,184,0.07)", frame: "rgba(148,163,184,0.14)", axis: "rgba(203,213,225,0.42)",
        tick: "rgba(148,163,184,0.9)", caption: "rgba(203,213,225,0.7)",
        ring: "#0b1424", labelBg: "rgba(11,20,36,0.86)", labelBorder: "rgba(148,163,184,0.2)", labelText: "#eef2f8", dim: "rgba(203,213,225,0.7)",
        qIn: 0.012, qOut: 0.15,
    } : {
        surface0: "#ffffff", surface1: "#fbfbf9",
        grid: "rgba(18,22,31,0.05)", frame: "rgba(18,22,31,0.10)", axis: "rgba(18,22,31,0.36)",
        tick: "rgba(60,66,80,0.85)", caption: "rgba(40,46,60,0.72)",
        ring: "#ffffff", labelBg: "rgba(255,255,255,0.94)", labelBorder: "rgba(18,22,31,0.12)", labelText: "#12161f", dim: "rgba(60,66,80,0.75)",
        qIn: 0.01, qOut: 0.11,
    };
}

function niceTicks(lo, hi, target) {
    const span = hi - lo;
    if (!(span > 0) || !isFinite(span)) return [];
    const raw = span / Math.max(2, target);
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const norm = raw / mag;
    const step = (norm < 1.5 ? 1 : norm < 3.2 ? 2 : norm < 7 ? 5 : 10) * mag;
    const out = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-6; v += step) out.push(Math.abs(v) < step * 1e-6 ? 0 : +v.toFixed(10));
    return out;
}
const tf = (mode, k) => (mode === "spread" ? { f: v => Math.asinh(v / k), inv: u => k * Math.sinh(u) } : { f: v => v, inv: u => u });
function medianAbs(arr, floor) {
    if (!arr.length) return floor;
    const s = arr.map(Math.abs).sort((a, b) => a - b);
    return Math.max(floor, s[Math.floor(s.length / 2)] || floor);
}

function buildProjection({ items, trails, W, H, scaleMode, view }) {
    const pw = Math.max(10, W - PAD.left - PAD.right);
    const ph = Math.max(10, H - PAD.top - PAD.bottom);
    const xs = [], ys = [];
    items.forEach(d => { if (isFinite(d.rs_spread)) xs.push(d.rs_spread); if (isFinite(d.momentum)) ys.push(d.momentum); });
    const tx = tf(scaleMode, medianAbs(xs, 0.004)), ty = tf(scaleMode, medianAbs(ys, 0.6));
    let hx = 0, hy = 0;
    items.forEach(d => {
        if (isFinite(d.rs_spread)) hx = Math.max(hx, Math.abs(tx.f(d.rs_spread)));
        if (isFinite(d.momentum)) hy = Math.max(hy, Math.abs(ty.f(d.momentum)));
        (trails[d.sector] || []).slice(-8).forEach(p => {
            hx = Math.max(hx, Math.abs(tx.f(p.x)) * 0.92);
            hy = Math.max(hy, Math.abs(ty.f(p.y)) * 0.92);
        });
    });
    hx = Math.max(hx * 1.18, tx.f(0.02)); hy = Math.max(hy * 1.18, ty.f(2));
    const z = Math.max(1, view.z || 1);
    const uxMin = (view.cx || 0) - hx / z, uxMax = (view.cx || 0) + hx / z;
    const uyMin = (view.cy || 0) - hy / z, uyMax = (view.cy || 0) + hy / z;
    const toX = v => PAD.left + ((tx.f(v) - uxMin) / (uxMax - uxMin)) * pw;
    const toY = v => PAD.top + ((uyMax - ty.f(v)) / (uyMax - uyMin)) * ph;
    return {
        pw, ph, W, H, toX, toY, hx, hy, z, uxMin, uxMax, uyMin, uyMax, cx: toX(0), cy: toY(0),
        xTicks: niceTicks(tx.inv(uxMin), tx.inv(uxMax), Math.max(4, Math.round(pw / 110))),
        yTicks: niceTicks(ty.inv(uyMin), ty.inv(uyMax), Math.max(4, Math.round(ph / 80))),
        pxToUx: (uxMax - uxMin) / pw, pxToUy: (uyMax - uyMin) / ph,
    };
}

function decimalsFor(ticks, scale) {
    for (let d = 0; d <= 3; d++) if (ticks.every(t => Math.abs(t * scale - Number((t * scale).toFixed(d))) < 1e-9)) return d;
    return 3;
}
const fmtX = (v, dec = 1) => { const p = v * 100; return (p > 0 ? "+" : p < 0 ? "\u2212" : "") + Math.abs(p).toFixed(dec) + "%"; };
const fmtY = (v, dec = 1) => (v > 0 ? "+" : v < 0 ? "\u2212" : "") + Math.abs(v).toFixed(dec) + "%";

function roundRect(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr); ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr); ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
}
function rgbOf(hex) {
    const n = parseInt(hex.replace("#", ""), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Static layer: surface, quadrant washes, grid, quadrant titles, axes, ticks, captions. */
function drawStatic(ctx, p, tk) {
    const C = chartPalette(tk);
    const { pw, ph, W, H, toX, toY } = p;
    const plot = { x: PAD.left, y: PAD.top, w: pw, h: ph };
    const cxp = Math.min(plot.x + plot.w, Math.max(plot.x, p.cx));
    const cyp = Math.min(plot.y + plot.h, Math.max(plot.y, p.cy));
    ctx.clearRect(0, 0, W, H);
    const bg = ctx.createLinearGradient(0, plot.y, 0, plot.y + plot.h);
    bg.addColorStop(0, C.surface0); bg.addColorStop(1, C.surface1);
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);

    ctx.save();
    ctx.beginPath(); ctx.rect(plot.x, plot.y, plot.w, plot.h); ctx.clip();
    [
        { k: "LEADING", x0: cxp, y0: plot.y, x1: plot.x + plot.w, y1: cyp, to: [plot.x + plot.w, plot.y] },
        { k: "WEAKENING", x0: cxp, y0: cyp, x1: plot.x + plot.w, y1: plot.y + plot.h, to: [plot.x + plot.w, plot.y + plot.h] },
        { k: "LAGGING", x0: plot.x, y0: cyp, x1: cxp, y1: plot.y + plot.h, to: [plot.x, plot.y + plot.h] },
        { k: "IMPROVING", x0: plot.x, y0: plot.y, x1: cxp, y1: cyp, to: [plot.x, plot.y] },
    ].forEach(q => {
        const w = q.x1 - q.x0, h = q.y1 - q.y0;
        if (w <= 0 || h <= 0) return;
        const [r, g, b] = rgbOf(tk.q[q.k]);
        const gr = ctx.createLinearGradient(cxp, cyp, q.to[0], q.to[1]);
        gr.addColorStop(0, `rgba(${r},${g},${b},${C.qIn})`);
        gr.addColorStop(1, `rgba(${r},${g},${b},${C.qOut})`);
        ctx.fillStyle = gr; ctx.fillRect(q.x0, q.y0, w, h);
    });
    ctx.lineWidth = 1; ctx.strokeStyle = C.grid;
    ctx.beginPath();
    p.xTicks.forEach(v => { if (v === 0) return; const x = Math.round(toX(v)) + 0.5; ctx.moveTo(x, plot.y); ctx.lineTo(x, plot.y + plot.h); });
    p.yTicks.forEach(v => { if (v === 0) return; const y = Math.round(toY(v)) + 0.5; ctx.moveTo(plot.x, y); ctx.lineTo(plot.x + plot.w, y); });
    ctx.stroke();
    ctx.strokeStyle = C.axis; ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(Math.round(p.cx) + 0.5, plot.y); ctx.lineTo(Math.round(p.cx) + 0.5, plot.y + plot.h);
    ctx.moveTo(plot.x, Math.round(p.cy) + 0.5); ctx.lineTo(plot.x + plot.w, Math.round(p.cy) + 0.5);
    ctx.stroke();
    ctx.restore();

    const title = (key, x, y, align) => {
        ctx.save();
        ctx.textAlign = align; ctx.textBaseline = "alphabetic";
        ctx.font = `600 11px ${tk.mono}`; ctx.fillStyle = tk.q[key]; ctx.globalAlpha = 0.95;
        ctx.fillText(STATUS[key].label.toUpperCase(), x, y);
        ctx.font = `500 11px ${tk.sans}`; ctx.globalAlpha = 0.7;
        ctx.fillText(STATUS[key].hint, x, y + 15);
        ctx.restore();
    };
    const rightW = plot.x + plot.w - cxp, leftW = cxp - plot.x, topH = cyp - plot.y, botH = plot.y + plot.h - cyp;
    const vis = (w, h) => w > 120 && h > 60;
    const tp = plot.y + 20, bp = plot.y + plot.h - 24;
    if (vis(rightW, topH)) title("LEADING", plot.x + plot.w - 14, tp, "right");
    if (vis(leftW, topH)) title("IMPROVING", plot.x + 14, tp, "left");
    if (vis(rightW, botH)) title("WEAKENING", plot.x + plot.w - 14, bp, "right");
    if (vis(leftW, botH)) title("LAGGING", plot.x + 14, bp, "left");

    ctx.strokeStyle = C.frame; ctx.lineWidth = 1;
    ctx.strokeRect(plot.x + 0.5, plot.y + 0.5, plot.w - 1, plot.h - 1);

    const decX = decimalsFor(p.xTicks, 100), decY = decimalsFor(p.yTicks, 1);
    ctx.font = `500 10.5px ${tk.mono}`; ctx.fillStyle = C.tick;
    ctx.textAlign = "center"; ctx.textBaseline = "top";
    p.xTicks.forEach(v => { const x = toX(v); if (x < plot.x + 14 || x > plot.x + plot.w - 14) return; ctx.fillText(v === 0 ? "0" : fmtX(v, decX), x, plot.y + plot.h + 7); });
    ctx.textAlign = "right"; ctx.textBaseline = "middle";
    p.yTicks.forEach(v => { const y = toY(v); if (y < plot.y + 8 || y > plot.y + plot.h - 8) return; ctx.fillText(v === 0 ? "0" : fmtY(v, decY), plot.x - 8, y); });
    ctx.font = `500 11px ${tk.sans}`; ctx.fillStyle = C.caption;
    ctx.textAlign = "center"; ctx.textBaseline = "alphabetic";
    ctx.fillText("\u2190 Weaker      Strength vs market      Stronger \u2192", plot.x + plot.w / 2, H - 8);
    ctx.save(); ctx.translate(14, plot.y + plot.h / 2); ctx.rotate(-Math.PI / 2);
    ctx.fillText("\u2190 Slowing      Momentum      Speeding up \u2192", 0, 0); ctx.restore();
}

const bubbleR = (d, st) => (st.focus === d.sector || st.hover === d.sector ? 10.5 : st.top3.includes(d.sector) ? 8.5 : 7);

/** Dynamic layer: trails, bubbles, arrows, labels. */
function drawDynamic(ctx, p, st, tk) {
    const C = chartPalette(tk);
    const { items, trails, hover, focus, top3, showTrails } = st;
    const { pw, ph, toX, toY } = p;
    const plot = { x: PAD.left, y: PAD.top, w: pw, h: ph };
    ctx.save();
    ctx.beginPath(); ctx.rect(plot.x, plot.y, plot.w, plot.h); ctx.clip();
    const spot = focus || hover;
    const col = d => tk.q[d.quadrant] || tk.q.LAGGING;
    const pr = d => (d.sector === focus ? 3 : d.sector === hover ? 2 : top3.includes(d.sector) ? 1 : 0);
    const order = [...items].sort((a, b) => pr(a) - pr(b));

    if (showTrails) order.forEach(d => {
        const isSpot = d.sector === spot;
        const all = trails[d.sector] || [];
        const pts = isSpot ? all : all.slice(-10);
        if (pts.length < 2) return;
        const c = col(d);
        const base = d.insufficient ? 0.12 : spot && !isSpot ? 0.14 : isSpot ? 1 : 0.6;
        ctx.save();
        ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.strokeStyle = c;
        for (let i = 1; i < pts.length; i++) {
            const t = i / (pts.length - 1);
            ctx.globalAlpha = base * (0.18 + 0.82 * t);
            ctx.lineWidth = (isSpot ? 1.4 : 1.1) + t * (isSpot ? 2.2 : 1.5);
            ctx.beginPath(); ctx.moveTo(toX(pts[i - 1].x), toY(pts[i - 1].y)); ctx.lineTo(toX(pts[i].x), toY(pts[i].y)); ctx.stroke();
        }
        if (isSpot) {
            ctx.globalAlpha = 0.95; ctx.fillStyle = C.ring; ctx.lineWidth = 1.4;
            for (let i = 0; i < pts.length - 1; i++) {
                ctx.beginPath(); ctx.arc(toX(pts[i].x), toY(pts[i].y), 2.6, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
            }
            ctx.fillStyle = C.dim; ctx.font = `500 10px ${tk.mono}`; ctx.textAlign = "center"; ctx.textBaseline = "bottom";
            const s = pts[0];
            if (s.date) ctx.fillText(String(s.date).slice(5).replace("-", "/"), toX(s.x), toY(s.y) - 7);
        }
        ctx.restore();
    });

    const placed = [
        { x: plot.x + plot.w - 130, y: plot.y + 4, w: 126, h: 40 }, { x: plot.x + 4, y: plot.y + 4, w: 126, h: 40 },
        { x: plot.x + plot.w - 130, y: plot.y + plot.h - 44, w: 126, h: 40 }, { x: plot.x + 4, y: plot.y + plot.h - 44, w: 126, h: 40 },
    ];
    const dots = order.map(d => ({ d, r: bubbleR(d, st), x: toX(d.rs_spread), y: toY(d.momentum) })).filter(o => isFinite(o.x) && isFinite(o.y));
    dots.forEach(({ d, r, x, y }) => {
        const c = col(d);
        const isSpot = d.sector === spot;
        const a = d.insufficient ? 0.28 : spot && !isSpot ? 0.36 : 1;
        const tr = trails[d.sector] || [];
        if (showTrails && tr.length >= 2) {
            const A = tr[tr.length - 2], B = tr[tr.length - 1];
            const dx = toX(B.x) - toX(A.x), dy = toY(B.y) - toY(A.y);
            if (Math.hypot(dx, dy) > 1.5) {
                const ang = Math.atan2(dy, dx);
                ctx.save(); ctx.globalAlpha = a * 0.95; ctx.fillStyle = c;
                ctx.translate(x + Math.cos(ang) * (r + 7), y + Math.sin(ang) * (r + 7)); ctx.rotate(ang);
                ctx.beginPath(); ctx.moveTo(5, 0); ctx.lineTo(-4, -4.2); ctx.lineTo(-1.5, 0); ctx.lineTo(-4, 4.2); ctx.closePath(); ctx.fill();
                ctx.restore();
            }
        }
        ctx.save();
        ctx.globalAlpha = a;
        if (isSpot) {
            ctx.fillStyle = c;
            ctx.globalAlpha = 0.14; ctx.beginPath(); ctx.arc(x, y, r + 9, 0, Math.PI * 2); ctx.fill();
            ctx.globalAlpha = 0.22; ctx.beginPath(); ctx.arc(x, y, r + 5, 0, Math.PI * 2); ctx.fill();
            ctx.globalAlpha = a;
        }
        // cheap drop shadow: one offset disc instead of shadowBlur
        ctx.fillStyle = tk.dark ? "rgba(0,0,0,0.45)" : "rgba(18,22,31,0.16)";
        ctx.beginPath(); ctx.arc(x, y + 1.6, r + 1.2, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = c;
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = "rgba(255,255,255,0.28)";
        ctx.beginPath(); ctx.arc(x - r * 0.3, y - r * 0.32, r * 0.42, 0, Math.PI * 2); ctx.fill();
        ctx.lineWidth = isSpot ? 2.8 : 2; ctx.strokeStyle = C.ring;
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
        ctx.restore();
        placed.push({ x: x - r - 2, y: y - r - 2, w: (r + 2) * 2, h: (r + 2) * 2 });
    });

    const prio = o => (o.d.sector === focus ? 1e9 : o.d.sector === hover ? 9e8 : top3.includes(o.d.sector) ? 5e8 : 0) + Math.hypot(o.x - p.cx, o.y - p.cy);
    const overlaps = (a, b) => !(a.x + a.w < b.x || b.x + b.w < a.x || a.y + a.h < b.y || b.y + b.h < a.y);
    [...dots].sort((a, b) => prio(b) - prio(a)).forEach(o => {
        const { d, r, x, y } = o;
        const isSpot = d.sector === spot;
        const forced = d.sector === focus || d.sector === hover;
        ctx.font = `${isSpot ? 600 : 500} ${isSpot ? 12.5 : 11.5}px ${tk.sans}`;
        const bw = ctx.measureText(d.label).width + 12, bh = 19, gap = r + 5;
        const cands = [
            [x - bw / 2, y - gap - bh], [x + gap, y - bh / 2], [x - gap - bw, y - bh / 2], [x - bw / 2, y + gap],
            [x + gap * 0.75, y - gap * 0.75 - bh], [x - gap * 0.75 - bw, y - gap * 0.75 - bh],
            [x + gap * 0.75, y + gap * 0.75], [x - gap * 0.75 - bw, y + gap * 0.75],
        ];
        let pick = null;
        for (const [bx, by] of cands) {
            const box = { x: bx, y: by, w: bw, h: bh };
            if (bx < plot.x + 2 || by < plot.y + 2 || bx + bw > plot.x + plot.w - 2 || by + bh > plot.y + plot.h - 2) continue;
            if (placed.some(pb => overlaps(box, pb))) continue;
            pick = box; break;
        }
        if (!pick && forced) pick = { x: Math.min(Math.max(plot.x + 2, cands[0][0]), plot.x + plot.w - bw - 2), y: Math.max(plot.y + 2, cands[0][1]), w: bw, h: bh };
        if (!pick) return;
        placed.push({ x: pick.x - 1, y: pick.y - 1, w: pick.w + 2, h: pick.h + 2 });
        ctx.save();
        ctx.globalAlpha = spot && !isSpot ? 0.5 : d.insufficient ? 0.45 : 1;
        roundRect(ctx, pick.x, pick.y, pick.w, pick.h, 6);
        ctx.fillStyle = C.labelBg; ctx.fill();
        ctx.lineWidth = 1; ctx.strokeStyle = isSpot ? col(d) : C.labelBorder; ctx.stroke();
        ctx.fillStyle = C.labelText; ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText(d.label, pick.x + pick.w / 2, pick.y + pick.h / 2 + 0.5);
        ctx.restore();
    });
    ctx.restore();
}

function hitTest(p, items, st, mx, my) {
    let best = null, bd = 1e9;
    for (const d of items) {
        const dist = Math.hypot(mx - p.toX(d.rs_spread), my - p.toY(d.momentum));
        if (dist <= bubbleR(d, st) + 6 && dist < bd) { best = d.sector; bd = dist; }
    }
    return best;
}

// ═════════════════════════════════════════════════════════════════════════════
//  UI
// ═════════════════════════════════════════════════════════════════════════════

const sv = (d, s = 15, w = 2) => <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;
const IC = {
    refresh: sv(<><path d="M21 12a9 9 0 1 1-3-6.7" /><polyline points="21 3 21 9 15 9" /></>, 14),
    plus: sv(<><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></>, 14, 2.4),
    minus: sv(<line x1="5" y1="12" x2="19" y2="12" />, 14, 2.4),
    fit: sv(<><polyline points="15 3 21 3 21 9" /><polyline points="9 21 3 21 3 15" /><polyline points="21 15 21 21 15 21" /><polyline points="3 9 3 3 9 3" /></>, 13),
    trail: sv(<><path d="M3 17c3-1 4-6 8-7s6 2 10-4" /><circle cx="21" cy="6" r="1.6" fill="currentColor" /></>, 14),
    arrow: sv(<><line x1="5" y1="12" x2="19" y2="12" /><polyline points="13 6 19 12 13 18" /></>, 12, 2.4),
    sort: sv(<><polyline points="8 9 12 5 16 9" /><polyline points="16 15 12 19 8 15" /></>, 10, 2.4),
};

function Styles({ tk }) {
    const css = `
.sr{--bg:${tk.bg};--card:${tk.card};--bd:${tk.border};--bd2:${tk.borderStrong};--tx:${tk.text};--sub:${tk.sub};--mut:${tk.muted};
  --ac:${tk.accent};--acInk:${tk.accentInk};--pos:${tk.pos};--neg:${tk.neg};
  --acFill:${tk.dark ? "rgba(122,162,247,.13)" : "rgba(30,58,99,.07)"};--hover:${tk.dark ? "rgba(255,255,255,.03)" : "rgba(18,22,31,.025)"};
  --line:${tk.dark ? "rgba(255,255,255,.06)" : "rgba(18,22,31,.07)"};--field:${tk.dark ? "rgba(255,255,255,.035)" : "#fafaf8"};
  --head:${tk.dark ? "#0d1828" : "#fafaf8"};--skel:${tk.dark ? "rgba(255,255,255,.06)" : "rgba(18,22,31,.06)"};--skel2:${tk.dark ? "rgba(255,255,255,.11)" : "rgba(18,22,31,.1)"};
  --shadow:${tk.dark ? "0 1px 0 rgba(255,255,255,.03), 0 18px 40px rgba(0,0,0,.28)" : "0 1px 0 rgba(18,22,31,.02), 0 14px 36px rgba(18,22,31,.06)"};
  --chartH:clamp(500px, calc(100vh - 330px), 740px);
  font-family:${tk.sans};color:var(--tx);background:var(--bg);flex:1;min-height:0;width:100%;overflow:auto;-webkit-font-smoothing:antialiased;font-size:14px}
.sr *{box-sizing:border-box}
.sr button{font-family:inherit}
.sr-wrap{max-width:1400px;margin:0 auto;padding:26px 28px 56px}
.sr-mono{font-family:${tk.mono};font-variant-numeric:tabular-nums}
.sr-eyebrow{font:600 10.5px/1 ${tk.mono};letter-spacing:.16em;text-transform:uppercase;color:var(--ac)}
.sr-head{display:flex;align-items:flex-end;justify-content:space-between;gap:24px;margin-bottom:20px}
.sr-h1{font-size:30px;font-weight:600;letter-spacing:-.035em;line-height:1.1;margin:10px 0 8px}
.sr-lede{font-size:13.5px;line-height:1.65;color:var(--sub);max-width:620px;margin:0}
.sr-headr{display:flex;align-items:center;gap:8px;flex-shrink:0}
.sr-asof{display:inline-flex;align-items:center;gap:8px;height:34px;padding:0 13px;border-radius:9px;border:1px solid var(--bd);background:var(--card);font-size:12.5px;color:var(--sub);white-space:nowrap}
.sr-asof b{color:var(--tx);font-weight:600;font-family:${tk.mono};font-size:12px}
.sr-btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;height:34px;padding:0 13px;border-radius:9px;border:1px solid var(--bd);background:var(--card);color:var(--tx);font-size:12.5px;font-weight:600;cursor:pointer;white-space:nowrap;transition:border-color .15s,background .15s}
.sr-btn:hover:not(:disabled){border-color:var(--bd2)}
.sr-btn:disabled{opacity:.45;cursor:default}
.sr-btn.ico{width:32px;padding:0;height:32px}
.sr-btn.on{color:var(--ac);border-color:var(--ac);background:var(--acFill)}
.sr-spin{display:inline-flex;animation:sr-spin .8s linear infinite}
@keyframes sr-spin{to{transform:rotate(360deg)}}
@keyframes sr-shimmer{0%{background-position:200% 0}100%{background-position:-200% 0}}
@keyframes sr-pop{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}

/* quadrant tiles */
.sr-tiles{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin-bottom:14px}
.sr-tile{position:relative;text-align:left;padding:14px 16px 14px;border-radius:14px;border:1px solid var(--bd);background:var(--card);box-shadow:var(--shadow);cursor:pointer;overflow:hidden;transition:border-color .15s,transform .15s;min-width:0;color:var(--tx)}
.sr-tile:hover{border-color:var(--bd2)}
.sr-tile.on{border-color:var(--qc)}
.sr-tile::before{content:"";position:absolute;left:0;top:0;right:0;height:3px;background:var(--qc);opacity:.85}
.sr-tile.dim{opacity:.55}
.sr-tile-top{display:flex;align-items:baseline;justify-content:space-between;gap:8px}
.sr-tile-l{font:600 10.5px/1 ${tk.mono};letter-spacing:.14em;text-transform:uppercase;color:var(--qc)}
.sr-tile-n{font:600 26px/1 ${tk.mono};letter-spacing:-.04em;color:var(--tx)}
.sr-tile-n small{font-size:12px;color:var(--mut);letter-spacing:0;margin-left:3px;font-weight:500}
.sr-tile-d{font-size:12px;color:var(--sub);margin-top:6px}
.sr-tile-names{display:flex;flex-wrap:wrap;gap:5px;margin-top:11px;min-height:22px}
.sr-tile-names span{font-size:11.5px;font-weight:500;padding:3px 8px;border-radius:999px;background:var(--qf);color:var(--tx);white-space:nowrap}
.sr-tile-names em{font-style:normal;font-size:11.5px;color:var(--mut);padding:3px 2px}

/* toolbar */
.sr-bar{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:8px;margin-bottom:14px;border:1px solid var(--bd);border-radius:14px;background:var(--card);box-shadow:var(--shadow)}
.sr-bar-l,.sr-bar-r{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.sr-seg{display:inline-flex;padding:3px;border-radius:10px;background:var(--field);border:1px solid var(--bd);gap:2px}
.sr-seg button{height:28px;padding:0 12px;border:none;border-radius:7px;background:transparent;color:var(--sub);font-size:12.5px;font-weight:600;cursor:pointer;transition:background .15s,color .15s;white-space:nowrap}
.sr-seg button:hover{color:var(--tx)}
.sr-seg button.on{background:var(--card);color:var(--tx);box-shadow:0 1px 2px rgba(0,0,0,.08),0 0 0 1px var(--bd)}
.sr-bar-note{font-size:12px;color:var(--mut);padding:0 4px}
.sr-vsep{width:1px;height:22px;background:var(--line);margin:0 2px}

/* main */
.sr-main{display:grid;grid-template-columns:minmax(0,1fr) 380px;gap:14px;align-items:start}
.sr-side{height:calc(var(--chartH) + 41px)}
.sr-card{border:1px solid var(--bd);border-radius:14px;background:var(--card);box-shadow:var(--shadow);overflow:hidden;min-width:0;display:flex;flex-direction:column}
.sr-card-h{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:13px 16px;border-bottom:1px solid var(--line)}
.sr-card-t{font-size:14px;font-weight:600;letter-spacing:-.01em}
.sr-card-s{font-size:12px;color:var(--mut);margin-top:2px}
.sr-chart{position:relative;height:var(--chartH);touch-action:none}
.sr-chart canvas{position:absolute;inset:0;width:100%;height:100%;display:block}
.sr-legend{display:flex;align-items:center;gap:16px;flex-wrap:wrap;padding:10px 16px;border-top:1px solid var(--line);font-size:11.5px;color:var(--sub)}
.sr-legend span{display:inline-flex;align-items:center;gap:6px}
.sr-legend .r{margin-left:auto;color:var(--mut)}

.sr-tip{position:absolute;z-index:3;pointer-events:none;width:236px;padding:12px 14px;border-radius:12px;background:${tk.dark ? "rgba(11,20,36,.97)" : "rgba(255,255,255,.98)"};border:1px solid var(--bd);box-shadow:${tk.dark ? "0 16px 36px rgba(0,0,0,.55)" : "0 16px 36px rgba(18,22,31,.16)"};animation:sr-pop .12s ease both}
.sr-tip-h{display:flex;align-items:center;justify-content:space-between;gap:8px}
.sr-tip-n{font-size:14px;font-weight:600}
.sr-tip-d{font-size:11.5px;color:var(--sub);margin:4px 0 9px;line-height:1.4}
.sr-tip-r{display:flex;justify-content:space-between;align-items:baseline;gap:10px;font-size:12px;padding:3px 0}
.sr-tip-r span:first-child{color:var(--sub)}
.sr-tip-r span:last-child{font:600 12.5px/1.2 ${tk.mono}}
.sr-tip-f{font-size:11.5px;color:var(--tx);margin-top:8px;padding-top:8px;border-top:1px solid var(--line);opacity:.9}
.sr-badge{display:inline-flex;align-items:center;gap:5px;height:21px;padding:0 8px;border-radius:999px;font-size:11px;font-weight:600;white-space:nowrap}
.sr-badge i{width:6px;height:6px;border-radius:50%}

/* table */
.sr-tbl-wrap{flex:1;min-height:0;overflow:auto}
.sr-tbl{width:100%;border-collapse:separate;border-spacing:0;font-size:13px;table-layout:fixed}
.sr-tbl th{position:sticky;top:0;z-index:1;background:var(--head);padding:9px 10px;font:600 10.5px/1 ${tk.mono};letter-spacing:.1em;text-transform:uppercase;color:var(--mut);text-align:right;border-bottom:1px solid var(--line);white-space:nowrap;cursor:pointer;user-select:none}
.sr-tbl th:first-child{text-align:left;padding-left:16px}
.sr-tbl th.on{color:var(--tx)}
.sr-tbl th .s{display:inline-flex;vertical-align:-1px;margin-left:3px;opacity:.5}
.sr-tbl td{padding:9px 10px;overflow:hidden;border-bottom:1px solid var(--line);text-align:right;white-space:nowrap}
.sr-tbl td:first-child{text-align:left;padding-left:16px}
.sr-tbl tr{cursor:pointer;transition:background .1s}
.sr-tbl tbody tr:hover,.sr-tbl tr.hov{background:var(--hover)}
.sr-tbl tr.foc{background:var(--acFill)}
.sr-tbl tr.ins{opacity:.42}
.sr-sec{display:flex;align-items:center;gap:9px;min-width:0}
.sr-sec i{width:8px;height:8px;border-radius:50%;flex-shrink:0}
.sr-sec .n{font-weight:600;font-size:13.5px;letter-spacing:-.01em;overflow:hidden;text-overflow:ellipsis}
.sr-sec .n{white-space:nowrap}
.sr-sec .g{font-size:11px;color:var(--mut);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sr-num{font:600 12.5px/1 ${tk.mono};font-variant-numeric:tabular-nums}
.sr-head-ic{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:7px}
.sr-days{font:500 11.5px/1 ${tk.mono};color:var(--sub)}
.sr-tbl-group td{background:var(--field);padding:6px 16px;font:600 10px/1 ${tk.mono};letter-spacing:.14em;text-transform:uppercase;cursor:default}

/* lower row */
.sr-lower{display:grid;grid-template-columns:minmax(0,1.6fr) minmax(0,1fr);gap:14px;margin-top:14px}
.sr-shifts{padding:6px 8px 10px}
.sr-shift{display:grid;grid-template-columns:minmax(0,1.1fr) auto 18px auto minmax(0,1fr);align-items:center;gap:10px;padding:9px 8px;border-radius:9px;cursor:pointer}
.sr-shift:hover{background:var(--hover)}
.sr-shift .n{font-weight:600;font-size:13.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sr-shift .ar{color:var(--mut);display:inline-flex;justify-content:center}
.sr-shift .m{font:500 11.5px/1.3 ${tk.mono};color:var(--sub);text-align:right;white-space:nowrap}
.sr-empty{padding:26px 16px;text-align:center;font-size:13px;color:var(--mut)}
.sr-guide{padding:14px 16px 16px;display:grid;grid-template-columns:1fr 1fr;gap:10px}
.sr-gq{padding:11px 12px;border-radius:10px;background:var(--field);border:1px solid var(--line)}
.sr-gq b{display:flex;align-items:center;gap:7px;font:600 10.5px/1 ${tk.mono};letter-spacing:.12em;text-transform:uppercase}
.sr-gq b i{width:7px;height:7px;border-radius:50%}
.sr-gq p{margin:7px 0 0;font-size:12px;line-height:1.5;color:var(--sub)}
.sr-guide-foot{grid-column:1/-1;font-size:12px;line-height:1.55;color:var(--sub);margin-top:2px}

/* states */
.sr-sk{border-radius:8px;background:linear-gradient(90deg,var(--skel) 25%,var(--skel2) 50%,var(--skel) 75%);background-size:200% 100%;animation:sr-shimmer 1.4s ease-in-out infinite}
.sr-state{display:flex;flex-direction:column;align-items:center;text-align:center;padding:64px 24px;border:1px solid var(--bd);border-radius:14px;background:var(--card);box-shadow:var(--shadow)}
.sr-state-t{font-size:17px;font-weight:600;margin:14px 0 8px}
.sr-state-b{font-size:13.5px;color:var(--sub);max-width:420px;line-height:1.6;margin-bottom:18px}

@media (max-width:1180px){.sr-main{grid-template-columns:minmax(0,1fr)}.sr-side{height:auto}.sr-lower{grid-template-columns:minmax(0,1fr)}}
@media (max-width:900px){.sr-tiles{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media (max-width:767px){
  .sr{--chartH:400px}
  .sr-wrap{padding:16px 12px 40px}
  .sr-head{flex-direction:column;align-items:flex-start;gap:12px;margin-bottom:14px}
  .sr-h1{font-size:23px;margin:8px 0 6px}
  .sr-lede{font-size:13px}
  .sr-tiles{gap:8px}
  .sr-tile{padding:12px 12px}
  .sr-tile-n{font-size:22px}
  .sr-tile-d{display:none}
  .sr-bar{padding:6px}
  .sr-bar-l,.sr-bar-r{width:100%}
  .sr-bar-l .sr-seg{flex:1}
  .sr-bar-l .sr-seg button{flex:1}
  .sr-bar-note,.sr-zoom,.sr-vsep{display:none}
  .sr-legend .r{display:none}
  .sr-tbl td,.sr-tbl th{padding-left:8px;padding-right:8px}
  .sr-tbl th{font-size:9.5px;letter-spacing:.06em}
  .sr-num{font-size:12px}
  .sr-shift{grid-template-columns:minmax(0,1fr) auto 14px auto}
  .sr-shift .m{display:none}
  .sr-guide{grid-template-columns:1fr}
}
@media (prefers-reduced-motion:reduce){.sr *{animation:none!important;transition:none!important}}
`;
    return <style>{css}</style>;
}

function Badge({ tk, q }) {
    const c = tk.q[q] || tk.q.LAGGING;
    return <span className="sr-badge" style={{ color: c, background: alpha(c, tk.dark ? 0.16 : 0.1) }}><i style={{ background: c }} />{STATUS[q]?.label || q}</span>;
}

function HeadingIcon({ tk, d }) {
    if (d.heading == null || d.insufficient) return <span className="sr-days">—</span>;
    const deg = -(d.heading * 180) / Math.PI;
    const toward = quadOf(d.dx, d.dy);
    const c = tk.q[toward];
    return (
        <span className="sr-head-ic" title={`Heading toward ${STATUS[toward].label}`} style={{ color: c, background: alpha(c, tk.dark ? 0.14 : 0.08) }}>
            <span style={{ display: "inline-flex", transform: `rotate(${deg}deg)` }}>{IC.arrow}</span>
        </span>
    );
}

const fmtDate = s => {
    if (!s) return "Latest session";
    const d = new Date(`${s}T00:00:00`);
    return isNaN(d) ? s : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
};

const SectorTable = memo(function SectorTable({ tk, rows, sort, setSort, hover, focus, onHover, onFocus, grouped }) {
    const cols = [
        { id: "sector", label: "Sector" },
        { id: "strength", label: "Strength", w: 86 },
        { id: "momentum", label: "Mom.", w: 72 },
        { id: "heading", label: "Dir.", w: 52 },
    ];
    const clickSort = id => setSort(s => (s.id === id ? { id, dir: -s.dir } : { id, dir: id === "sector" ? 1 : -1 }));
    let lastQ = null;
    return (
        <div className="sr-tbl-wrap">
            <table className="sr-tbl">
                <thead>
                    <tr>
                        {cols.map(c => (
                            <th key={c.id} className={`${c.cls || ""}${sort.id === c.id ? " on" : ""}`} onClick={() => clickSort(c.id)} style={c.w ? { width: c.w } : undefined}
                                aria-sort={sort.id === c.id ? (sort.dir > 0 ? "ascending" : "descending") : "none"}>
                                {c.label}<span className="s">{IC.sort}</span>
                            </th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {rows.map(d => {
                        const showGroup = grouped && d.quadrant !== lastQ;
                        lastQ = d.quadrant;
                        const c = tk.q[d.quadrant];
                        return [
                            showGroup && (
                                <tr key={`g-${d.quadrant}`} className="sr-tbl-group"><td colSpan={4} style={{ color: c }}>{STATUS[d.quadrant].label}</td></tr>
                            ),
                            <tr key={d.sector}
                                className={`${hover === d.sector ? "hov" : ""}${focus === d.sector ? " foc" : ""}${d.insufficient ? " ins" : ""}`}
                                onMouseEnter={() => onHover(d.sector)} onMouseLeave={() => onHover(null)}
                                onClick={() => onFocus(d.sector)}
                                title={d.insufficient ? "Not enough history for this timeframe" : `${STATUS[d.quadrant].label} · ${STATUS[d.quadrant].desc}`}>
                                <td>
                                    <div className="sr-sec">
                                        <i style={{ background: c }} />
                                        <div style={{ minWidth: 0 }}>
                                            <div className="n">{d.label}</div>
                                            <div className="g">{GROUP_LABEL[d.group] || ""}{d.daysInQuad ? ` · ${d.daysCapped ? `${d.daysInQuad}+` : d.daysInQuad}d in ${STATUS[d.quadrant].label.toLowerCase()}` : ""}</div>
                                        </div>
                                    </div>
                                </td>
                                <td><span className="sr-num" style={{ color: d.rs_spread >= 0 ? tk.pos : tk.neg }}>{fmtX(d.rs_spread, 2)}</span></td>
                                <td><span className="sr-num" style={{ color: d.momentum >= 0 ? tk.pos : tk.neg }}>{fmtY(d.momentum, 1)}</span></td>
                                <td><HeadingIcon tk={tk} d={d} /></td>
                            </tr>,
                        ];
                    })}
                </tbody>
            </table>
            {rows.length === 0 && <div className="sr-empty">No sectors in this group right now.</div>}
        </div>
    );
});

function RotationChart({ tk, items, trails, top3, hover, focus, setHover, setFocus, scaleMode, showTrails, view, setView, size, setSize }) {
    const wrapRef = useRef(null);
    const canvasRef = useRef(null);
    const staticRef = useRef({ canvas: null, key: null });
    const rafRef = useRef(0);
    const dragRef = useRef(null);
    const live = useRef({});

    // measure
    useEffect(() => {
        const node = wrapRef.current;
        if (!node) return;
        const measure = () => {
            const w = Math.round(node.clientWidth), h = Math.round(node.clientHeight);
            setSize(s => (s.w === w && s.h === h ? s : { w, h }));
        };
        measure();
        const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
        if (ro) ro.observe(node); else window.addEventListener("resize", measure);
        return () => { if (ro) ro.disconnect(); else window.removeEventListener("resize", measure); };
    }, [setSize]);

    const proj = useMemo(() => (size.w < 60 || size.h < 60 ? null : buildProjection({ items, trails, W: size.w, H: size.h, scaleMode, view })),
        [items, trails, size, scaleMode, view]);

    const st = useMemo(() => ({ items, trails, hover, focus, top3, showTrails }), [items, trails, hover, focus, top3, showTrails]);
    live.current = { proj, st };

    // paint (coalesced into one frame; static layer reused across hovers)
    useEffect(() => {
        if (!proj) return;
        cancelAnimationFrame(rafRef.current);
        rafRef.current = requestAnimationFrame(() => {
            const canvas = canvasRef.current;
            if (!canvas) return;
            const dpr = Math.min(2, window.devicePixelRatio || 1);
            const W = Math.round(size.w * dpr), H = Math.round(size.h * dpr);
            if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
            const key = `${W}x${H}|${tk.dark}|${proj.uxMin}|${proj.uxMax}|${proj.uyMin}|${proj.uyMax}|${scaleMode}`;
            const S = staticRef.current;
            if (S.key !== key) {
                const off = S.canvas || document.createElement("canvas");
                off.width = W; off.height = H;
                const octx = off.getContext("2d");
                octx.setTransform(dpr, 0, 0, dpr, 0, 0);
                drawStatic(octx, proj, tk);
                staticRef.current = { canvas: off, key };
            }
            const ctx = canvas.getContext("2d");
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.clearRect(0, 0, W, H);
            ctx.drawImage(staticRef.current.canvas, 0, 0);
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            drawDynamic(ctx, proj, st, tk);
        });
        return () => cancelAnimationFrame(rafRef.current);
    }, [proj, st, tk, size, scaleMode]);

    const zoomAt = useCallback((mx, my, factor) => {
        const p = live.current.proj;
        if (!p) return;
        setView(v => {
            const nz = Math.min(12, Math.max(1, v.z * factor));
            if (nz === v.z) return v;
            if (nz <= 1.001) return { z: 1, cx: 0, cy: 0 };
            const fx = (mx - PAD.left) / p.pw, fy = (my - PAD.top) / p.ph;
            const ux = p.uxMin + (mx - PAD.left) * p.pxToUx;
            const uy = p.uyMax - (my - PAD.top) * p.pxToUy;
            return {
                z: nz,
                cx: Math.max(-p.hx, Math.min(p.hx, ux - (fx * 2 - 1) * (p.hx / nz))),
                cy: Math.max(-p.hy, Math.min(p.hy, uy + (fy * 2 - 1) * (p.hy / nz))),
            };
        });
    }, [setView]);
    live.current.zoomAt = zoomAt;

    // wheel zoom (non-passive) — throttled to one zoom per frame
    useEffect(() => {
        const node = wrapRef.current;
        if (!node) return;
        let acc = 0, pending = null, raf = 0;
        const onWheel = e => {
            if (!live.current.proj) return;
            e.preventDefault();
            const r = node.getBoundingClientRect();
            acc += e.deltaY; pending = { x: e.clientX - r.left, y: e.clientY - r.top };
            if (raf) return;
            raf = requestAnimationFrame(() => { raf = 0; const f = Math.exp(-acc * 0.0018); acc = 0; live.current.zoomAt(pending.x, pending.y, f); });
        };
        node.addEventListener("wheel", onWheel, { passive: false });
        return () => { node.removeEventListener("wheel", onWheel); cancelAnimationFrame(raf); };
    }, []);

    const pt = e => { const r = canvasRef.current.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const hitState = { focus, hover, top3 };
    const onDown = e => {
        if (!proj || (e.pointerType === "mouse" && e.button !== 0)) return;
        const q = pt(e);
        dragRef.current = { sx: q.x, sy: q.y, cx: view.cx, cy: view.cy, moved: false, type: e.pointerType };
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    };
    const onMove = e => {
        if (!proj) return;
        const q = pt(e);
        const dr = dragRef.current;
        if (dr && dr.type === "mouse") {
            const dx = q.x - dr.sx, dy = q.y - dr.sy;
            if (!dr.moved && Math.hypot(dx, dy) > 4) dr.moved = true;
            if (dr.moved && view.z > 1) {
                setHover(null);
                setView(v => ({ ...v, cx: Math.max(-proj.hx, Math.min(proj.hx, dr.cx - dx * proj.pxToUx)), cy: Math.max(-proj.hy, Math.min(proj.hy, dr.cy + dy * proj.pxToUy)) }));
                return;
            }
        }
        if (e.pointerType === "mouse") {
            const h = hitTest(proj, items, hitState, q.x, q.y);
            if (h !== hover) setHover(h);
        }
    };
    const onUp = e => {
        const dr = dragRef.current;
        dragRef.current = null;
        if (!proj || !dr || dr.moved) return;
        const q = pt(e);
        const hit = hitTest(proj, items, hitState, q.x, q.y);
        setFocus(f => (f === hit ? null : hit));
        if (e.pointerType !== "mouse") setHover(null);
    };

    const active = focus || hover;
    const d = active && proj ? items.find(x => x.sector === active) : null;
    let tip = null;
    if (d) {
        const bx = proj.toX(d.rs_spread), by = proj.toY(d.momentum);
        if (isFinite(bx) && isFinite(by) && bx >= PAD.left && bx <= size.w - PAD.right && by >= PAD.top && by <= size.h - PAD.bottom) {
            const CW = 236, CH = 176;
            const left = bx + 24 + CW > size.w - 6 ? Math.max(6, bx - 24 - CW) : bx + 24;
            const top = Math.max(6, Math.min(size.h - CH - 6, by - 52));
            const toward = d.heading != null ? quadOf(d.dx, d.dy) : null;
            tip = (
                <div className="sr-tip" style={{ left, top, borderColor: alpha(tk.q[d.quadrant], 0.45) }}>
                    <div className="sr-tip-h"><span className="sr-tip-n">{d.label}</span><Badge tk={tk} q={d.quadrant} /></div>
                    <div className="sr-tip-d">{d.insufficient ? "Not enough history for this timeframe — showing the latest snapshot." : STATUS[d.quadrant].desc}</div>
                    <div className="sr-tip-r"><span>Strength vs market</span><span style={{ color: d.rs_spread >= 0 ? tk.pos : tk.neg }}>{fmtX(d.rs_spread, 2)}</span></div>
                    <div className="sr-tip-r"><span>Momentum</span><span style={{ color: d.momentum >= 0 ? tk.pos : tk.neg }}>{fmtY(d.momentum, 1)}</span></div>
                    {d.daysInQuad != null && <div className="sr-tip-r"><span>Time in {STATUS[d.quadrant].label.toLowerCase()}</span><span>{d.daysCapped ? `${d.daysInQuad}+` : d.daysInQuad} sessions</span></div>}
                    {toward && <div className="sr-tip-f">{"\u2192"} {d.dx >= 0 ? "Gaining strength" : "Losing strength"}, {d.dy >= 0 ? "speeding up" : "slowing"}</div>}
                    {focus === d.sector && <div className="sr-tip-d" style={{ margin: "6px 0 0" }}>Pinned · click again to release</div>}
                </div>
            );
        }
    }

    return (
        <div ref={wrapRef} className="sr-chart">
            <canvas ref={canvasRef} role="img" aria-label="Relative rotation graph: each sector's strength versus the market and its momentum"
                style={{ cursor: hover ? "pointer" : view.z > 1 ? "grab" : "default", touchAction: "pan-y" }}
                onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp}
                onPointerCancel={() => { dragRef.current = null; }}
                onPointerLeave={() => { dragRef.current = null; if (hover) setHover(null); }}
                onDoubleClick={() => setView({ z: 1, cx: 0, cy: 0 })} />
            {tip}
        </div>
    );
}

function Skeleton() {
    return (
        <div className="sr-wrap" aria-busy="true">
            <div className="sr-head"><div style={{ flex: 1 }}><div className="sr-sk" style={{ width: 170, height: 10 }} /><div className="sr-sk" style={{ width: 280, height: 30, marginTop: 14 }} /><div className="sr-sk" style={{ width: "60%", height: 12, marginTop: 12 }} /></div></div>
            <div className="sr-tiles">{[0, 1, 2, 3].map(i => <div key={i} className="sr-sk" style={{ height: 112, borderRadius: 14 }} />)}</div>
            <div className="sr-sk" style={{ height: 50, borderRadius: 14, marginBottom: 14 }} />
            <div className="sr-main"><div className="sr-sk" style={{ height: "var(--chartH)", borderRadius: 14 }} /><div className="sr-sk" style={{ height: "var(--chartH)", borderRadius: 14 }} /></div>
        </div>
    );
}

export default function SectorRotationModule({ T }) {
    const tk = useMemo(() => makeTokens(T), [T]);
    const [data, setData] = useState(_cache);
    const [status, setStatus] = useState(_cache ? "ready" : "loading");
    const [refreshing, setRefreshing] = useState(false);
    const [error, setError] = useState(null);
    const [timeframe, setTimeframe] = useState("3M");
    const [filter, setFilter] = useState("all");
    const [hover, setHover] = useState(null);
    const [focus, setFocus] = useState(null);
    const [scaleMode, setScaleMode] = useState("spread");
    const [showTrails, setShowTrails] = useState(true);
    const [view, setView] = useState({ z: 1, cx: 0, cy: 0 });
    const [size, setSize] = useState({ w: 0, h: 0 });
    const [sort, setSort] = useState({ id: "status", dir: 1 });

    const load = useCallback(async (force = false) => {
        if (!force && _cache && Date.now() - _cache.loadedAt < FRESH_MS) { setData(_cache); setStatus("ready"); return; }
        const had = !!_cache;
        if (had) setRefreshing(true); else setStatus("loading");
        setError(null);
        try {
            const c = await prefetchSectorRotation({ force });
            setData(c); setStatus("ready");
        } catch (e) {
            if (!had) { setError(e?.message || "Could not load sector data."); setStatus("error"); }
            else console.warn("[SectorRotation] background refresh failed:", e?.message);
        } finally { setRefreshing(false); }
    }, []);

    useEffect(() => {
        load(false);
        // EOD data: re-check only when the tab comes back into view and the cache is old
        const onVis = () => { if (document.visibilityState === "visible" && _cache && Date.now() - _cache.loadedAt > FRESH_MS) load(false); };
        document.addEventListener("visibilitychange", onVis);
        return () => document.removeEventListener("visibilitychange", onVis);
    }, [load]);

    const lookback = (TIMEFRAMES.find(t => t.id === timeframe) || TIMEFRAMES[2]).n;
    const model = useMemo(() => (data ? computeModel(data, lookback) : null), [data, lookback]);

    useEffect(() => { setView({ z: 1, cx: 0, cy: 0 }); }, [timeframe, filter, scaleMode]);

    const allRows = useMemo(() => model?.rows || [], [model]);
    const counts = useMemo(() => {
        const c = { LEADING: [], IMPROVING: [], WEAKENING: [], LAGGING: [] };
        [...allRows].filter(r => !r.insufficient).sort((a, b) => b._rank - a._rank).forEach(r => c[r.quadrant]?.push(r));
        return c;
    }, [allRows]);
    const chartItems = useMemo(() => (filter === "all" ? allRows : allRows.filter(r => r.quadrant === filter)), [allRows, filter]);
    const top3 = useMemo(() => [...allRows].filter(r => !r.insufficient).sort((a, b) => b._rank - a._rank).slice(0, 3).map(r => r.sector), [allRows]);

    const tableRows = useMemo(() => {
        const arr = [...chartItems];
        const k = sort.id;
        const val = r => (k === "sector" ? r.label : k === "strength" ? r.rs_spread : k === "momentum" ? r.momentum : k === "heading" ? (r.dx * 100 + r.dy / 10) : 0);
        if (k === "status") arr.sort((a, b) => (STATUS_ORDER[a.quadrant] - STATUS_ORDER[b.quadrant]) || (a.insufficient - b.insufficient) || (b._rank - a._rank));
        else arr.sort((a, b) => { const va = val(a), vb = val(b); return (typeof va === "string" ? va.localeCompare(vb) : va - vb) * sort.dir || (a.insufficient - b.insufficient); });
        return arr;
    }, [chartItems, sort]);

    const shifts = useMemo(() => {
        const prio = { LEADING: 0, IMPROVING: 1, WEAKENING: 2, LAGGING: 3 };
        return allRows.filter(r => !r.insufficient && r.prevQuad && r.prevQuad !== r.quadrant)
            .sort((a, b) => prio[a.quadrant] - prio[b.quadrant] || b._rank - a._rank);
    }, [allRows]);

    const onFocusRow = useCallback(s => setFocus(f => (f === s ? null : s)), []);
    const tfMeta = TIMEFRAMES.find(t => t.id === timeframe);
    const lastDate = model?.lastDate;

    if (status === "loading" && !data) return <div className="sr"><Styles tk={tk} /><Skeleton /></div>;
    if (status === "error" && !data) return (
        <div className="sr"><Styles tk={tk} />
            <div className="sr-wrap">
                <div className="sr-state" role="alert">
                    <span className="sr-head-ic" style={{ width: 52, height: 52, borderRadius: 14, color: tk.q.WEAKENING, background: alpha(tk.q.WEAKENING, 0.12) }}>{sv(<><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" /><line x1="12" y1="9" x2="12" y2="13" /><line x1="12" y1="17" x2="12.01" y2="17" /></>, 22)}</span>
                    <div className="sr-state-t">Sector rotation is unavailable</div>
                    <div className="sr-state-b">Sector data couldn't be loaded right now. It is usually ready shortly after the market closes.</div>
                    {error && <div className="sr-mono" style={{ fontSize: 11, color: tk.muted, marginBottom: 16 }}>{error}</div>}
                    <button type="button" className="sr-btn" onClick={() => load(true)}>{IC.refresh} Try again</button>
                </div>
            </div>
        </div>
    );

    return (
        <div className="sr">
            <Styles tk={tk} />
            <div className="sr-wrap">
                <header className="sr-head">
                    <div>
                        <div className="sr-eyebrow">TechEdge · Sector rotation</div>
                        <h1 className="sr-h1">Sector Rotation</h1>
                        <p className="sr-lede">Where each NSE sector stands against the market and which way it is moving — leaders, laggards and the groups turning in between.</p>
                    </div>
                    <div className="sr-headr">
                        <span className="sr-asof">As of <b>{fmtDate(lastDate)}</b></span>
                        <button type="button" className="sr-btn" onClick={() => load(true)} disabled={refreshing} title="Refresh">
                            <span className={refreshing ? "sr-spin" : ""} style={{ display: "inline-flex" }}>{IC.refresh}</span>{refreshing ? "Updating" : "Refresh"}
                        </button>
                    </div>
                </header>

                {/* Quadrant tiles double as filters */}
                <div className="sr-tiles" role="tablist" aria-label="Filter by status">
                    {QUADS.map(q => {
                        const list = counts[q];
                        const c = tk.q[q];
                        const on = filter === q;
                        return (
                            <button key={q} type="button" role="tab" aria-selected={on}
                                className={`sr-tile${on ? " on" : ""}${filter !== "all" && !on ? " dim" : ""}`}
                                style={{ "--qc": c, "--qf": alpha(c, tk.dark ? 0.15 : 0.09) }}
                                onClick={() => setFilter(f => (f === q ? "all" : q))}>
                                <div className="sr-tile-top">
                                    <span className="sr-tile-l">{STATUS[q].label}</span>
                                    <span className="sr-tile-n">{list.length}<small>/{allRows.filter(r => !r.insufficient).length}</small></span>
                                </div>
                                <div className="sr-tile-d">{STATUS[q].desc}</div>
                                <div className="sr-tile-names">
                                    {list.slice(0, 3).map(r => <span key={r.sector}>{r.label}</span>)}
                                    {list.length > 3 && <em>+{list.length - 3}</em>}
                                    {list.length === 0 && <em>None right now</em>}
                                </div>
                            </button>
                        );
                    })}
                </div>

                {/* Toolbar */}
                <div className="sr-bar">
                    <div className="sr-bar-l">
                        <div className="sr-seg" role="tablist" aria-label="Timeframe">
                            {TIMEFRAMES.map(t => (
                                <button key={t.id} type="button" role="tab" aria-selected={timeframe === t.id} className={timeframe === t.id ? "on" : ""} onClick={() => setTimeframe(t.id)} title={t.long}>{t.label}</button>
                            ))}
                        </div>
                        <span className="sr-bar-note">Compared over {tfMeta.long} · {tfMeta.n} sessions</span>
                    </div>
                    <div className="sr-bar-r">
                        {filter !== "all" && <button type="button" className="sr-btn" onClick={() => setFilter("all")}>Show all sectors</button>}
                        <div className="sr-seg" role="group" aria-label="Chart scale">
                            <button type="button" className={scaleMode === "spread" ? "on" : ""} onClick={() => setScaleMode("spread")} title="Stretches the crowded centre so sectors stay apart. Axis values stay true.">Spread</button>
                            <button type="button" className={scaleMode === "linear" ? "on" : ""} onClick={() => setScaleMode("linear")} title="True linear scale">Linear</button>
                        </div>
                        <button type="button" className={`sr-btn${showTrails ? " on" : ""}`} aria-pressed={showTrails} onClick={() => setShowTrails(s => !s)}>{IC.trail}Trails</button>
                        <span className="sr-vsep" />
                        <span className="sr-zoom" style={{ display: "inline-flex", gap: 4 }}>
                            <button type="button" className="sr-btn ico" aria-label="Zoom out" title="Zoom out" disabled={view.z <= 1} onClick={() => setView(v => (v.z / 1.5 <= 1.001 ? { z: 1, cx: 0, cy: 0 } : { ...v, z: v.z / 1.5 }))}>{IC.minus}</button>
                            <button type="button" className="sr-btn ico" aria-label="Zoom in" title="Zoom in" onClick={() => setView(v => ({ ...v, z: Math.min(12, v.z * 1.5) }))}>{IC.plus}</button>
                            <button type="button" className="sr-btn ico" aria-label="Fit all sectors" title="Fit all sectors (or double-click the chart)" disabled={view.z === 1} onClick={() => setView({ z: 1, cx: 0, cy: 0 })}>{IC.fit}</button>
                        </span>
                    </div>
                </div>

                {/* Chart + table */}
                <div className="sr-main">
                    <section className="sr-card" aria-label="Rotation chart">
                        <RotationChart tk={tk} items={chartItems} trails={model.trails} top3={top3}
                            hover={hover} focus={focus} setHover={setHover} setFocus={setFocus}
                            scaleMode={scaleMode} showTrails={showTrails} view={view} setView={setView} size={size} setSize={setSize} />
                        <div className="sr-legend">
                            <span><span style={{ width: 9, height: 9, borderRadius: "50%", background: tk.q.LEADING, boxShadow: `0 0 0 2px ${tk.card}, 0 0 0 3px ${alpha(tk.q.LEADING, 0.4)}` }} />Dot: today</span>
                            <span><span style={{ width: 22, height: 3, borderRadius: 2, background: `linear-gradient(90deg, ${alpha(tk.q.LEADING, 0.15)}, ${tk.q.LEADING})` }} />Tail: last {TRAIL_LEN} sessions</span>
                            <span>{"\u27A4"} Arrow: direction of travel</span>
                            <span className="r">Hover to inspect · click to pin · scroll to zoom</span>
                        </div>
                    </section>
                    <section className="sr-card sr-side" aria-label="Sector table">
                        <div className="sr-card-h">
                            <div>
                                <div className="sr-card-t">{filter === "all" ? "All sectors" : STATUS[filter].label}</div>
                                <div className="sr-card-s">{sort.id === "status" ? "Grouped by status, strongest first" : "Click a header again to flip the order"}</div>
                            </div>
                            {sort.id !== "status"
                                ? <button type="button" className="sr-btn" style={{ height: 28, fontSize: 12 }} onClick={() => setSort({ id: "status", dir: 1 })}>Group</button>
                                : <span className="sr-mono" style={{ fontSize: 11.5, color: tk.muted }}>{tableRows.length}</span>}
                        </div>
                        <SectorTable tk={tk} rows={tableRows} sort={sort} setSort={setSort} grouped={sort.id === "status"}
                            hover={hover} focus={focus} onHover={setHover} onFocus={onFocusRow} />
                    </section>
                </div>

                {/* Shifts + guide */}
                <div className="sr-lower">
                    <section className="sr-card">
                        <div className="sr-card-h">
                            <div>
                                <div className="sr-card-t">Rotation shifts</div>
                                <div className="sr-card-s">Sectors that changed status in the last {SHIFT_WINDOW} sessions</div>
                            </div>
                            <span className="sr-mono" style={{ fontSize: 11.5, color: tk.muted }}>{shifts.length}</span>
                        </div>
                        {shifts.length === 0 ? <div className="sr-empty">No sector changed status in the last {SHIFT_WINDOW} sessions.</div> : (
                            <div className="sr-shifts">
                                {shifts.map(r => (
                                    <div key={r.sector} className="sr-shift" role="button" tabIndex={0}
                                        onClick={() => onFocusRow(r.sector)} onKeyDown={e => { if (e.key === "Enter") onFocusRow(r.sector); }}
                                        onMouseEnter={() => setHover(r.sector)} onMouseLeave={() => setHover(null)}>
                                        <span className="n">{r.label}</span>
                                        <Badge tk={tk} q={r.prevQuad} />
                                        <span className="ar">{IC.arrow}</span>
                                        <Badge tk={tk} q={r.quadrant} />
                                        <span className="m">{fmtX(r.rs_spread, 2)} · {fmtY(r.momentum, 1)}</span>
                                    </div>
                                ))}
                            </div>
                        )}
                    </section>
                    <section className="sr-card">
                        <div className="sr-card-h"><div><div className="sr-card-t">How to read it</div><div className="sr-card-s">Sectors usually rotate clockwise</div></div></div>
                        <div className="sr-guide">
                            {["IMPROVING", "LEADING", "WEAKENING", "LAGGING"].map(q => (
                                <div key={q} className="sr-gq">
                                    <b style={{ color: tk.q[q] }}><i style={{ background: tk.q[q] }} />{STATUS[q].label}</b>
                                    <p>{q === "IMPROVING" ? "Still weaker than the market, but catching up. Early-turn watchlist."
                                        : q === "LEADING" ? "Beating the market and still accelerating. Where strength lives."
                                            : q === "WEAKENING" ? "Still ahead of the market but losing pace. Watch for exits."
                                                : "Behind the market and falling further. Usually best avoided."}</p>
                                </div>
                            ))}
                            <div className="sr-guide-foot">Right of centre = stronger than the market; above centre = gaining speed. The usual path runs Improving → Leading → Weakening → Lagging.</div>
                        </div>
                    </section>
                </div>
            </div>
        </div>
    );
}
