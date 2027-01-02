import { memo, useEffect, useMemo, useRef, useState } from "react";

/*
 * LearnTerms — the Terms pages inside Learn: TermIndex, TermPage and TermSide.
 * Loaded on demand by LearnModule. Text comes from Supabase (lrn_terms); the interactive part of a
 * page is chosen here by slug: a live chart, a calculator, a payoff graph or the option lab.
 * A term with no entry in those registries simply shows no interactive part.
 */

const CATS = [
    ["value", "Valuation"], ["profit", "Profitability"], ["health", "Debt and liquidity"], ["acct", "Financial statements"],
    ["bank", "Banks and insurers"], ["sector", "Business metrics"], ["ind", "Technical indicators"], ["chart", "Charts and patterns"],
    ["fno", "Futures and options"], ["risk", "Returns and risk"], ["fund", "Funds and bonds"], ["mkt", "Markets and companies"], ["eco", "The economy"],
];
const CAT_NAME = Object.fromEntries(CATS);

const CSS = `
.lm{--s1:#2f62a8;--s2:#b4650a}
.lm[data-dark]{--s1:#3b82f6;--s2:#c98500}
.lt{max-width:1360px;margin:0 auto;padding:44px 28px 80px}
.lt>h1{font-size:34px;line-height:1.15;font-weight:600;letter-spacing:-.025em}
.lt-find{display:block;max-width:620px;margin-top:24px}
.lm .lt-find .lm-input{height:50px;padding-left:44px;font-size:16px;border-radius:10px;border-color:var(--line2);background:var(--raise)}
.lt-find svg{left:15px!important}
.lt-day{display:grid;grid-template-columns:minmax(0,5fr) minmax(0,7fr);gap:44px;align-items:center;margin-top:40px;padding:30px 32px;border-radius:14px;background:var(--fill)}
.lt-day h2{margin-top:4px;font-size:27px;font-weight:600;letter-spacing:-.02em;line-height:1.2}
.lt-day p{font-size:16px;line-height:1.55;color:var(--sub)}
.lt-day h2+p{margin:8px 0 20px}
.lt-sec{margin-top:60px;scroll-margin-top:20px}
.lt-two{display:grid;grid-template-columns:212px minmax(0,1fr);gap:0 56px;margin-top:28px}
.lt-two .lt-sec:first-child{margin-top:0}
.lt-nav{position:sticky;top:20px;align-self:start;display:flex;flex-direction:column;border-left:1px solid var(--line)}
.lm .lt-nav button{display:flex;justify-content:space-between;gap:12px;margin-left:-1px;padding:6px 0 6px 16px;border-left:2px solid transparent;font-size:14.5px;line-height:1.45;color:var(--sub)}
.lt-nav button span{color:var(--mute);font-size:13px;font-variant-numeric:tabular-nums}
.lt-nav button:hover{color:var(--ink)}
.lm .lt-nav button[aria-current=true]{color:var(--ink);font-weight:600;border-left-color:var(--ink)}
.lt-mode{display:flex;gap:8px;margin-top:44px}
.lt-grp{content-visibility:auto;contain-intrinsic-size:auto 420px}
.lt-grp h3{padding:22px 0 2px;font-size:14px;font-weight:600;color:var(--mute)}
.lt-grp+.lt-grp h3{padding-top:30px}
.lt-abc{position:sticky;top:0;z-index:5;display:flex;flex-wrap:wrap;gap:2px;margin:20px 0 0 -8px;padding:10px 0;background:var(--paper);border-bottom:1px solid var(--line)}
.lm .lt-abc button{min-width:30px;height:30px;padding:0 7px;border-radius:6px;text-align:center;font-size:14px;font-weight:550;color:var(--sub)}
.lt-abc button:hover{background:var(--hover);color:var(--ink)}
.lt-let{display:grid;grid-template-columns:72px minmax(0,1fr);padding:22px 0;border-bottom:1px solid var(--line);scroll-margin-top:52px;content-visibility:auto;contain-intrinsic-size:auto 320px}
.lt-let h2{font-size:28px;font-weight:600;letter-spacing:-.02em;line-height:1.15}
.lt-let ul{columns:3;column-gap:36px;list-style:none}
.lt-let li{break-inside:avoid}
.lm .lt-let li button{padding:5px 0;font-size:15px;line-height:1.4;font-weight:500}
.lt-let li button:hover{text-decoration:underline;text-underline-offset:4px}
.lt-let li span{font-weight:400;color:var(--mute);font-size:13.5px}
.lt-ex{margin:34px 0 8px;padding:20px 22px;border-radius:12px;background:var(--fill);scroll-margin-top:20px}
.lm .lt-ex h2{margin:0 0 6px!important;font-size:16px;letter-spacing:0}
.lm .lt-ex p{margin:0}
.lm-txt ol.lt-use{list-style:none;padding:0;counter-reset:u}
.lm-txt ol.lt-use li{position:relative;margin:0;padding:12px 0 12px 42px;border-bottom:1px solid var(--line);counter-increment:u}
.lm-txt ol.lt-use li:first-child{border-top:1.5px solid var(--ink)}
.lt-use li::before{content:counter(u);position:absolute;left:0;top:13px;width:25px;height:25px;border-radius:50%;background:var(--accent-soft);color:var(--accent);font-size:13px;font-weight:600;line-height:25px;text-align:center}
.lt-tabs{display:flex;flex-wrap:wrap;gap:8px;padding:14px 20px 4px}
.lm .lt-tabs .lm-btn{min-height:32px;padding:0 12px;font-size:13.5px}
.lt-acc{padding:14px 12px 14px}
.lt-acc.two{display:grid;grid-template-columns:1fr 1fr;gap:0 16px}
.lt-acc h4{margin:0;padding:0 8px 6px;font-size:13px;font-weight:600;color:var(--mute)}
.lm .lt-ln{position:relative;display:flex;justify-content:space-between;gap:12px;width:100%;padding:7px 8px 8px;font-size:14.5px;line-height:1.35;border-radius:6px;color:var(--sub)}
.lt-ln>span,.lt-ln>b{position:relative;z-index:1}
.lt-ln>b{font-weight:500;font-variant-numeric:tabular-nums}
.lt-ln i{position:absolute;left:8px;bottom:2px;height:2px;max-width:calc(100% - 16px);border-radius:1px;background:var(--track)}
.lm .lt-ln.t{color:var(--ink);font-weight:600}.lt-ln.t>b{font-weight:600}
button.lt-ln:hover{background:var(--hover)}
.lm .lt-ln.on{background:var(--accent-soft);color:var(--ink);font-weight:600}
.lt-ln.on i{background:var(--accent)}
.lt-sec>h2{display:flex;align-items:baseline;justify-content:space-between;padding-bottom:11px;border-bottom:2px solid var(--ink);font-size:20px;font-weight:600;letter-spacing:-.015em}
.lt-sec>h2 span{font-size:13px;font-weight:500;letter-spacing:0;color:var(--mute)}
.lt-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));column-gap:32px}
.lm .lt-grid button{display:flex;flex-direction:column;justify-content:flex-start;padding:15px 0 14px;border-bottom:1px solid var(--line);align-self:stretch}
.lt-grid b{display:block;font-size:16px;font-weight:600;line-height:1.35}
.lt-grid button:hover b{text-decoration:underline;text-decoration-thickness:1.5px;text-underline-offset:4px}
.lt-grid span{display:block;margin-top:4px;font-size:14px;line-height:1.5;color:var(--sub)}
.lt-defs>div{display:grid;grid-template-columns:minmax(0,250px) minmax(0,1fr);gap:4px 36px;padding:12px 0;border-bottom:1px solid var(--line);font-size:15px;line-height:1.55;content-visibility:auto;contain-intrinsic-size:auto 50px}
.lt-defs dt{font-weight:600}.lt-defs dd{color:var(--sub)}
.lt-aka{margin-top:8px;font-size:14px;color:var(--mute)}
.lt-short{margin-top:16px;font-size:20px;line-height:1.5;color:var(--ink);text-wrap:pretty}
.lm-txt.lt-txt{padding-top:0}
.lt-txt h2{margin-top:44px!important}
.lt-read{border-top:1.5px solid var(--ink)}
.lt-read>div{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,3fr);gap:4px 28px;padding:12px 0;border-bottom:1px solid var(--line);font-size:16px;line-height:1.5}
.lt-read dt{font-weight:600}.lt-read dd{color:var(--sub)}
.lm .lt-vs{display:block;width:100%;padding:18px 20px;border-radius:10px;background:var(--fill)}
.lt-vs:hover b{text-decoration:underline;text-underline-offset:4px}
.lt-vs b{display:block;font-size:16.5px;font-weight:600}
.lt-vs span{display:block;margin-top:3px;font-size:15.5px;line-height:1.6;color:var(--sub)}
.lt-links{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 28px;border-top:1px solid var(--line)}
.lm .lt-links button{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 0;border-bottom:1px solid var(--line);font-size:15.5px;font-weight:500;line-height:1.4}
.lt-links button:hover{color:var(--accent)}
.lt-links svg{color:var(--mute)}
.lt-links small{display:block;font-size:13px;font-weight:400;color:var(--mute)}

/* interactive panel */
.lt-try{margin:28px 0 36px;border:1px solid var(--line2);border-radius:14px;background:var(--raise);overflow:hidden}
.lt-try>header{padding:18px 20px 0}
.lt-try>header b{display:block;font-size:16.5px;font-weight:600}
.lt-try>header span{display:block;margin-top:1px;font-size:14px;color:var(--sub)}
.lt-ctl{display:flex;flex-wrap:wrap;gap:14px 28px;padding:16px 20px 18px;border-top:1px solid var(--line)}
.lt-ctl.four{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}
.lt-ctl label{flex:1 1 190px;min-width:0;font-size:13.5px;color:var(--sub)}
.lt-ctl label>span{display:flex;justify-content:space-between;gap:10px}
.lt-ctl label b{font-weight:600;color:var(--ink);font-variant-numeric:tabular-nums}
.lt-ctl input[type=range]{display:block;width:100%;height:24px;margin:2px 0 0;accent-color:var(--accent);cursor:pointer}
.lt-say{padding:0 20px 18px;font-size:14.5px;line-height:1.55;color:var(--sub)}
.lt-say b{font-weight:600;color:var(--ink)}
.lt-key{display:flex;flex-wrap:wrap;gap:2px 18px;min-height:24px;padding:10px 20px 4px;font-size:13px;color:var(--sub);font-variant-numeric:tabular-nums}
.lt-key span{display:inline-flex;align-items:center;gap:7px;white-space:nowrap}
.lt-key i{width:14px;height:0;border-top:2.5px solid var(--c)}
.lt-key b{font-weight:600;color:var(--ink)}
.lt-svg{display:block;width:100%;touch-action:pan-y;font-family:var(--sans)}
.lt-svg text{font-size:11.5px;fill:var(--mute);font-variant-numeric:tabular-nums}
.lt-calc{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:24px 32px;padding:18px 20px 22px}
.lt-in{display:grid;gap:10px;align-content:start}
.lt-in label{display:grid;grid-template-columns:minmax(0,1fr) 124px;align-items:center;gap:12px;font-size:14px;line-height:1.35;color:var(--sub)}
.lm .lt-in .lm-input{height:38px;padding:0 11px;text-align:right;font-size:14.5px;font-variant-numeric:tabular-nums}
.lt-out{display:flex;flex-direction:column;justify-content:center;min-width:0}
.lt-out>span{font-size:14px;color:var(--sub)}
.lt-out>strong{font-size:40px;line-height:1.15;font-weight:600;letter-spacing:-.03em;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.lt-out>em{font-style:normal;font-size:15px;font-weight:600;margin-top:2px}
.lt-out>p{margin-top:8px;font-size:14.5px;line-height:1.55;color:var(--sub)}
.lt-gauge{position:relative;display:flex;gap:2px;margin-top:20px;padding-top:9px}
.lt-gauge i{height:7px;background:var(--g);opacity:.85}
.lt-gauge i:first-child{border-radius:4px 0 0 4px}.lt-gauge i:nth-last-child(2){border-radius:0 4px 4px 0}
.lt-gauge u{position:absolute;top:0;width:3px;height:25px;margin-left:-1.5px;border-radius:2px;background:var(--ink);box-shadow:0 0 0 2px var(--raise);transition:left .15s}
.lt-ticks{position:relative;height:18px;margin-top:11px;font-size:12px;color:var(--mute);font-variant-numeric:tabular-nums}
.lt-ticks span{position:absolute;transform:translateX(-50%)}
.lt-side h2{padding:0 10px 8px;font-size:13.5px;font-weight:600}
@media (max-width:1100px){.lt-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media (max-width:860px){
  .lm .lt-crumb{display:block;margin-bottom:10px}
  .lt{padding:26px 16px 64px}
  .lt>h1{font-size:27px}
  .lt-two{display:block;margin-top:16px}
  .lt-nav{top:0;z-index:5;flex-direction:row;gap:20px;margin:0 -16px 8px;padding:0 16px;overflow-x:auto;scrollbar-width:none;border-left:0;border-bottom:1px solid var(--line);background:var(--paper)}
  .lm .lt-nav button{flex:0 0 auto;margin:0;padding:12px 0 10px;border-left:0;border-bottom:2px solid transparent;white-space:nowrap}
  .lm .lt-nav button[aria-current=true]{border-bottom-color:var(--ink)}
  .lt-nav button span{display:none}
  .lt-sec{scroll-margin-top:56px}
  .lt-mode{margin-top:30px}
  .lt-let{display:block;scroll-margin-top:96px}
  .lt-let ul{columns:1;margin-top:6px}
  .lt-acc.two{display:block}
  .lt-acc.two>div+div{margin-top:18px}
  .lt-tabs{padding-left:16px;padding-right:16px}
  .lt-day{display:block;margin:26px -16px 0;padding:24px 16px;border-radius:0}
  .lt-day .lt-mini{margin-top:20px}
  .lt-grid,.lt-links{grid-template-columns:minmax(0,1fr)}
  .lt-sec{margin-top:38px}
  .lt-defs>div,.lt-read>div{display:block}
  .lt-short{font-size:18px}
  .lt-calc{display:block;padding:16px}
  .lt-out{margin-top:22px;padding-top:18px;border-top:1px solid var(--line)}
  .lt-try>header,.lt-ctl,.lt-say,.lt-key{padding-left:16px;padding-right:16px}
}
`;

/* ── Numbers ─────────────────────────────────────────────────────────────── */
const nf = (v, max = 2, min = 0) => (v == null || !Number.isFinite(v) ? "—" : (Object.is(Math.round(v * 1e6), -0) ? 0 : v).toLocaleString("en-IN", { minimumFractionDigits: min, maximumFractionDigits: max }).replace("-", "−"));
const rs = (v, d = 2) => (v == null || !Number.isFinite(v) ? "—" : `${v < 0 ? "−" : ""}₹${nf(Math.abs(v), d)}`);
const num = (s) => { const n = Number(String(s ?? "").replace(/,/g, "").trim()); return Number.isFinite(n) ? n : 0; };
const div = (a, b) => (b === 0 || !Number.isFinite(a / b) ? null : a / b);

/* ── Sample prices: fixed, invented series, so every reader sees the same chart ── */
function rng(seed) { let a = seed; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function series(seed, legs, start = 400, vol = 0.011) {
    const r = rng(seed), out = [];
    let c = start;
    legs.forEach(([n, drift, v = 1, jump = 0]) => {
        for (let i = 0; i < n; i++) {
            const o = c * (1 + (i === 0 ? jump : (r() - 0.5) * vol * 0.5));
            c = o * (1 + drift + (r() + r() - 1) * vol * 1.5);
            const h = Math.max(o, c) * (1 + r() * vol * 0.6), l = Math.min(o, c) * (1 - r() * vol * 0.6);
            out.push({ o, h, l, c, v: Math.round((0.7 + r() * 0.6) * v * (1 + Math.abs(c / o - 1) * 28) * 100) });
        }
    });
    return out;
}
const memoed = (fn) => { let v; return () => (v ??= fn()); };
const DAILY = memoed(() => series(845, [[110, 0.0004], [36, 0.0030, 1.25], [24, -0.0006], [30, -0.0040, 1.3], [14, 0.0006], [36, 0.0032, 1.2]], 400, 0.016));
const INTRADAY = memoed(() => series(5, [[12, 0.0011, 2], [22, -0.0005, 0.9], [18, 0.0009, 0.8], [23, -0.0003, 1.5]], 512, 0.0036));
const RANGE = memoed(() => {        // a range between two prices, then a break upwards
    const r = rng(21), out = []; let c = 204;
    for (let i = 0; i < 120; i++) {
        const target = i < 88 ? 205 + 5.4 * Math.sin(i / 5.6) : 211 + (i - 88) * 0.75;
        const o = c; c = o + (target - o) * 0.42 + (r() - 0.5) * 4.2;
        if (i < 88) c = Math.min(209.9, Math.max(200.1, c));
        out.push({ o, c, h: Math.min(i < 88 ? 210.4 : 999, Math.max(o, c) + r() * 0.9), l: Math.max(i < 88 ? 199.6 : 0, Math.min(o, c) - r() * 0.9), v: Math.round((i >= 87 && i < 93 ? 260 : 80) + r() * 55) });
    }
    return out;
});
const GAPPED = memoed(() => series(8, [[40, 0.0002, 0.8], [24, 0.002, 2.4, 0.062]], 300));
const INDEX = memoed(() => series(44, [[130, 0.0004], [60, -0.0016], [60, 0.0008]], 1000, 0.007));

/* ── Indicator arithmetic ────────────────────────────────────────────────── */
const closes = (b) => b.map(x => x.c);
function sma(a, n) { let s = 0; return a.map((x, i) => { s += x ?? 0; if (i >= n) s -= a[i - n] ?? 0; return i >= n - 1 && a[i - n + 1] != null ? s / n : null; }); }
function ema(a, n) {
    const k = 2 / (n + 1), out = []; let e = null, first = a.findIndex(x => x != null), s = 0;
    a.forEach((x, i) => {
        if (x == null) { out.push(null); return; }
        if (e == null) { s += x; if (i - first === n - 1) e = s / n; out.push(e); return; }
        e = x * k + e * (1 - k); out.push(e);
    });
    return out;
}
function wilder(a, n) {
    const out = []; let e = null, s = 0; const first = a.findIndex(x => x != null);
    a.forEach((x, i) => {
        if (x == null) { out.push(null); return; }
        if (e == null) { s += x; if (i - first === n - 1) e = s / n; out.push(e); return; }
        e = (e * (n - 1) + x) / n; out.push(e);
    });
    return out;
}
function rsi(c, n) {
    const up = wilder(c.map((x, i) => (i ? Math.max(0, x - c[i - 1]) : null)), n), dn = wilder(c.map((x, i) => (i ? Math.max(0, c[i - 1] - x) : null)), n);
    return up.map((u, i) => (u == null ? null : dn[i] === 0 ? 100 : 100 - 100 / (1 + u / dn[i])));
}
const trueRange = (b) => b.map((x, i) => (i ? Math.max(x.h - x.l, Math.abs(x.h - b[i - 1].c), Math.abs(x.l - b[i - 1].c)) : x.h - x.l));
const atr = (b, n) => wilder(trueRange(b), n);
function adx(b, n) {
    const p = b.map((x, i) => { if (!i) return null; const u = x.h - b[i - 1].h, d = b[i - 1].l - x.l; return u > d && u > 0 ? u : 0; });
    const m = b.map((x, i) => { if (!i) return null; const u = x.h - b[i - 1].h, d = b[i - 1].l - x.l; return d > u && d > 0 ? d : 0; });
    const tr = wilder(trueRange(b).map((x, i) => (i ? x : null)), n), sp = wilder(p, n), sm = wilder(m, n);
    const pdi = sp.map((x, i) => (x == null ? null : (x / tr[i]) * 100)), mdi = sm.map((x, i) => (x == null ? null : (x / tr[i]) * 100));
    return { pdi, mdi, adx: wilder(pdi.map((x, i) => (x == null ? null : x + mdi[i] === 0 ? 0 : (Math.abs(x - mdi[i]) / (x + mdi[i])) * 100)), n) };
}
function rolling(a, n, fn) { return a.map((_, i) => (i >= n - 1 ? fn(a.slice(i - n + 1, i + 1)) : null)); }
const stdev = (a) => { const m = a.reduce((s, x) => s + x, 0) / a.length; return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / a.length); };
function supertrend(b, n, k) {
    const a = atr(b, n), line = [], up = []; let hi = null, lo = null, dir = 1;
    b.forEach((x, i) => {
        if (a[i] == null) { line.push(null); up.push(null); return; }
        const mid = (x.h + x.l) / 2, u = mid + k * a[i], d = mid - k * a[i], pc = i ? b[i - 1].c : x.c;
        hi = hi == null || u < hi || pc > hi ? u : hi;
        lo = lo == null || d > lo || pc < lo ? d : lo;
        if (dir === 1 && x.c < lo) dir = -1; else if (dir === -1 && x.c > hi) dir = 1;
        line.push(dir === 1 ? lo : hi); up.push(dir === 1);
    });
    return { line, up };
}

/* ── Charts ──────────────────────────────────────────────────────────────── */
function useWidth() {
    const ref = useRef(null);
    const [w, setW] = useState(0);
    useEffect(() => {
        const el = ref.current;
        const set = () => setW(Math.round(el.clientWidth));
        set();
        if (typeof ResizeObserver === "undefined") return undefined;
        const ro = new ResizeObserver(set);
        ro.observe(el);
        return () => ro.disconnect();
    }, []);
    return [ref, w];
}
function ticks(lo, hi, n) {
    const span = hi - lo || 1, raw = span / n, p = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].map(m => m * p).find(s => s >= raw) || raw;
    const out = [];
    for (let t = Math.ceil(lo / step) * step; t <= hi + step * 1e-6; t += step) out.push(Math.abs(t) < step * 1e-6 ? 0 : t);
    return out;
}
const path = (vals, x, y) => { let d = "", pen = false; vals.forEach((v, i) => { if (v == null) { pen = false; return; } d += `${pen ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`; pen = true; }); return d; };
const extent = (arrs) => { let lo = Infinity, hi = -Infinity; arrs.forEach(a => a.forEach(v => { if (v != null) { if (v < lo) lo = v; if (v > hi) hi = v; } })); return lo > hi ? [0, 1] : [lo, hi]; };

/* Price on top, optional pane below, crosshair with readout. spec:
   { bars, from, candles, lines:[{name,color,v,d}], fill:[upper,lower], levels:[{v,label}], zones, pane:{name,lines,hist,levels,range,digits} } */
const PriceChart = memo(function PriceChart({ spec, label, mini }) {
    const [ref, w] = useWidth();
    const [at, setAt] = useState(null);
    const { from = 0, pane } = spec;
    const cut = (a) => a.slice(from);
    const bars = cut(spec.bars), n = bars.length;
    const lines = (spec.lines || []).map(l => ({ ...l, v: cut(l.v) }));
    const pl = pane ? (pane.lines || []).map(l => ({ ...l, v: cut(l.v) })) : [];
    const hist = pane?.hist && cut(pane.hist);
    const R = mini ? 0 : 46, H1 = mini ? (pane ? 128 : 210) : 236, gap = 18, H2 = pane ? (mini ? 74 : 112) : 0, H = H1 + (pane ? gap + H2 : 0) + 6;
    const pw = Math.max(10, w - R - (mini ? 0 : 20)), x0 = mini ? 0 : 20, bw = pw / n;
    const x = (i) => x0 + bw * (i + 0.5);
    const [lo0, hi0] = extent([bars.map(b => b.h), bars.map(b => b.l), ...lines.map(l => l.v), (spec.levels || []).map(l => l.v)]);
    const pad = (hi0 - lo0) * 0.05, lo = lo0 - pad, hi = hi0 + pad;
    const y = (v) => 6 + (H1 - 10) * (1 - (v - lo) / (hi - lo));
    let py = null, pr = null;
    if (pane) {
        pr = pane.range || extent([...pl.map(l => l.v), hist || [], (pane.levels || []), pane.zero ? [0] : []]);
        const p2 = pane.range ? 0 : (pr[1] - pr[0]) * 0.06; pr = [pane.zero === "floor" ? 0 : pr[0] - p2, pr[1] + p2];
        py = (v) => H1 + gap + H2 * (1 - (v - pr[0]) / (pr[1] - pr[0]));
    }
    const i = at == null ? n - 1 : at;
    const move = (e) => { const r = e.currentTarget.getBoundingClientRect(); setAt(Math.max(0, Math.min(n - 1, Math.floor((e.clientX - r.left - x0) / bw)))); };
    const key = (e) => { const s = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0; if (s) { e.preventDefault(); e.stopPropagation(); setAt(Math.max(0, Math.min(n - 1, i + s))); } };
    const cw = Math.max(1, Math.min(9, bw * 0.62));
    const [vlo, vhi] = pane?.bars ? extent([hist]) : [0, 1]; void vlo;
    return (
        <div ref={ref}>
            {!mini && (
                <div className="lt-key">
                    <span>{spec.candles ? null : <i style={{ "--c": "var(--ink)" }} />}Price <b>{nf(bars[i].c, 1, 1)}</b></span>
                    {[...lines, ...pl].filter(l => l.name).map(l => <span key={l.name}><i style={{ "--c": l.color }} />{l.name} <b>{nf(l.v[i], l.d ?? 1, l.d ?? 1)}</b></span>)}
                    {hist && pane.histName && <span>{pane.histName} <b>{nf(hist[i], pane.digits ?? 1)}</b></span>}
                </div>
            )}
            <svg className="lt-svg" height={H} viewBox={`0 0 ${w || 1} ${H}`} role="img" aria-label={label} tabIndex={mini ? undefined : 0} onPointerMove={mini ? undefined : move} onPointerDown={mini ? undefined : move} onPointerLeave={() => setAt(null)} onKeyDown={mini ? undefined : key} onBlur={() => setAt(null)}>
                {w > 0 && <>
                    {!mini && ticks(lo, hi, 4).map(t => <g key={t}><line x1={x0} x2={x0 + pw} y1={y(t)} y2={y(t)} stroke="var(--line)" /><text x={x0 + pw + 8} y={y(t) + 4}>{nf(t, 0)}</text></g>)}
                    {(spec.zones || []).map((z, k) => <g key={k}><rect x={x0} width={pw} y={y(z.hi)} height={Math.max(2, y(z.lo) - y(z.hi))} fill={z.color} opacity=".18" />{!mini && <text x={x0 + 4} y={z.below ? y(z.lo) + 15 : y(z.hi) - 6} style={{ fill: "var(--sub)", fontWeight: 600 }}>{z.label}</text>}</g>)}
                    {spec.fill && <path d={`${path(cut(spec.fill[0]), x, y)}${[...cut(spec.fill[1])].map((v, k) => [v, k]).filter(q => q[0] != null).reverse().map(([v, k]) => `L${x(k).toFixed(1)} ${y(v).toFixed(1)}`).join("")}Z`} fill="var(--s1)" opacity=".09" />}
                    {(spec.levels || []).map(l => <g key={l.label}><line x1={x0} x2={x0 + pw} y1={y(l.v)} y2={y(l.v)} stroke="var(--s2)" strokeDasharray="4 4" /><text x={x0 + 4} y={y(l.v) - 5} style={{ fill: "var(--sub)" }}>{l.label}</text></g>)}
                    {spec.candles
                        ? bars.map((b, k) => { const u = b.c >= b.o, c = u ? "var(--pos)" : "var(--neg)", t = y(Math.max(b.o, b.c)), h = Math.max(1, y(Math.min(b.o, b.c)) - t); return <g key={k} opacity={lines.length ? 0.75 : 1}><line x1={x(k)} x2={x(k)} y1={y(b.h)} y2={y(b.l)} stroke={c} /><rect x={x(k) - cw / 2} y={t} width={cw} height={h} fill={c} /></g>; })
                        : <path d={path(bars.map(b => b.c), x, y)} fill="none" stroke="var(--ink)" strokeWidth={mini ? 1.75 : 1.5} strokeLinejoin="round" />}
                    {spec.profile && spec.profile.map((p, k) => <rect key={k} x={x0} y={y(p.hi) + 1} width={p.w * pw * 0.42} height={Math.max(1, y(p.lo) - y(p.hi) - 2)} rx="2" fill={p.top ? "var(--s2)" : "var(--s1)"} opacity={p.top ? 0.45 : 0.2} />)}
                    {lines.map((l, k) => l.dots ? l.v.map((v, i2) => v != null && <circle key={`${k}-${i2}`} cx={x(i2)} cy={y(v)} r="1.9" fill={l.color} />) : <path key={k} d={path(l.v, x, y)} fill="none" stroke={l.color} strokeWidth="2" strokeLinejoin="round" />)}
                    {pane && <>
                        {!mini && <text x={x0} y={H1 + 11} style={{ fill: "var(--sub)", fontWeight: 600 }}>{pane.name}</text>}
                        {!mini && !pane.levels && ticks(pr[0], pr[1], 2).map(t => <g key={t}><line x1={x0} x2={x0 + pw} y1={py(t)} y2={py(t)} stroke="var(--line)" /><text x={x0 + pw + 8} y={py(t) + 4}>{Math.abs(t) >= 10000 ? `${nf(t / 1000, 0)}k` : nf(t, 1)}</text></g>)}
                        {pane.band && <rect x={x0} width={pw} y={py(pane.band[1])} height={py(pane.band[0]) - py(pane.band[1])} fill="var(--s1)" opacity=".08" />}
                        {(pane.levels || []).map(t => <g key={t}><line x1={x0} x2={x0 + pw} y1={py(t)} y2={py(t)} stroke="var(--line2)" strokeDasharray="3 4" />{!mini && <text x={x0 + pw + 8} y={py(t) + 4}>{t}</text>}</g>)}
                        {hist && hist.map((v, k) => { if (v == null) return null; const z = py(Math.max(pr[0], 0)), t = py(v); return <rect key={k} x={x(k) - cw / 2} width={cw} y={Math.min(z, t)} height={Math.max(0.5, Math.abs(z - t))} fill={pane.histColor ? pane.histColor(k + from) : "var(--track)"} />; })}
                        {pl.map((l, k) => <path key={k} d={path(l.v, x, py)} fill="none" stroke={l.color} strokeWidth="2" strokeLinejoin="round" />)}
                    </>}
                    {at != null && <g pointerEvents="none"><line x1={x(i)} x2={x(i)} y1="4" y2={H - 4} stroke="var(--mute)" strokeDasharray="2 3" />
                        {lines.concat([]).map((l, k) => l.v[i] != null && <circle key={k} cx={x(i)} cy={y(l.v[i])} r="4" fill={l.color} stroke="var(--raise)" strokeWidth="2" />)}
                        {pl.map((l, k) => l.v[i] != null && <circle key={`p${k}`} cx={x(i)} cy={py(l.v[i])} r="4" fill={l.color} stroke="var(--raise)" strokeWidth="2" />)}</g>}
                </>}
            </svg>
        </div>
    );
});

/* One or two lines over a numeric x axis: payoffs, option curves. */
function XYChart({ xs, lines, xName, yName, xFmt, yFmt, mark, split, marks = [], label, mini }) {
    const [ref, w] = useWidth();
    const [at, setAt] = useState(null);
    const n = xs.length, H = mini ? 210 : 270, L = mini ? 0 : 20, R = mini ? 0 : 58, B = mini ? 4 : 40, pw = Math.max(10, w - L - R);
    const [lo0, hi0] = extent([...lines.map(l => l.v), split ? [0] : []]);
    const pad = (hi0 - lo0 || 1) * 0.08, lo = lo0 - (split || lo0 < 0 ? pad : Math.min(pad, lo0)), hi = hi0 + pad;
    const X = (v) => L + ((v - xs[0]) / (xs[n - 1] - xs[0])) * pw, y = (v) => 8 + (H - 8 - B) * (1 - (v - lo) / (hi - lo));
    const near = mark == null ? n - 1 : xs.reduce((b, v, k) => (Math.abs(v - mark) < Math.abs(xs[b] - mark) ? k : b), 0);
    const i = at == null ? near : at;
    const set = (k) => setAt(Math.max(0, Math.min(n - 1, k)));
    const move = (e) => { const r = e.currentTarget.getBoundingClientRect(); set(Math.round(((e.clientX - r.left - L) / pw) * (n - 1))); };
    const key = (e) => { const s = e.key === "ArrowLeft" ? -2 : e.key === "ArrowRight" ? 2 : 0; if (s) { e.preventDefault(); e.stopPropagation(); set(i + s); } };
    const l0 = lines[0].v, px = (k) => X(xs[k]), z = y(0);
    const area = split && `${path(l0, px, y)}L${X(xs[n - 1])} ${z}L${X(xs[0])} ${z}Z`;
    const id = useMemo(() => `lt${Math.random().toString(36).slice(2, 8)}`, []);
    return (
        <div ref={ref}>
            {!mini && <div className="lt-key"><span>{xName} <b>{xFmt(xs[i])}</b></span>{lines.map(l => <span key={l.name}><i style={{ "--c": l.color }} />{l.name} <b>{yFmt(l.v[i])}</b></span>)}</div>}
            <svg className="lt-svg" height={H} viewBox={`0 0 ${w || 1} ${H}`} role="img" aria-label={label} tabIndex={mini ? undefined : 0} onPointerMove={mini ? undefined : move} onPointerDown={mini ? undefined : move} onPointerLeave={() => setAt(null)} onKeyDown={mini ? undefined : key} onBlur={() => setAt(null)}>
                {w > 0 && <>
                    {!mini && ticks(lo, hi, 4).map(t => <g key={t}><line x1={L} x2={L + pw} y1={y(t)} y2={y(t)} stroke="var(--line)" /><text x={L + pw + 8} y={y(t) + 4}>{yFmt(t)}</text></g>)}
                    {!mini && ticks(xs[0], xs[n - 1], w < 500 ? 3 : 6).map(t => <text key={t} x={X(t)} y={H - 21} textAnchor="middle">{xFmt(t)}</text>)}
                    {!mini && <text x={L + pw / 2} y={H - 5} textAnchor="middle">{xName}{yName ? `, with ${yName} on the right` : ""}</text>}
                    {split && <><clipPath id={`${id}a`}><rect x="0" y="0" width={w} height={Math.max(0, z)} /></clipPath><clipPath id={`${id}b`}><rect x="0" y={z} width={w} height={H} /></clipPath>
                        <path d={area} fill="var(--pos)" opacity=".16" clipPath={`url(#${id}a)`} /><path d={area} fill="var(--neg)" opacity=".14" clipPath={`url(#${id}b)`} />
                        <line x1={L} x2={L + pw} y1={z} y2={z} stroke="var(--line2)" strokeWidth="1.5" /></>}
                    {marks.filter(m => m.x >= xs[0] && m.x <= xs[n - 1]).map(m => <g key={m.label}><line x1={X(m.x)} x2={X(m.x)} y1="16" y2={H - B} stroke="var(--line2)" strokeDasharray="3 4" />{!mini && <text x={X(m.x)} y="12" textAnchor={m.side || (X(m.x) > w - 110 ? "end" : X(m.x) < 90 ? "start" : "middle")} dx={m.side === "end" ? -4 : m.side === "start" ? 4 : 0} style={{ fill: "var(--sub)" }}>{m.label}</text>}</g>)}
                    {lines.map(l => <path key={l.name} d={path(l.v, px, y)} fill="none" stroke={l.color} strokeWidth="2" strokeLinejoin="round" />)}
                    {(mark != null || at != null) && lines.map(l => <circle key={l.name} cx={px(i)} cy={y(l.v[i])} r="5" fill={l.color} stroke="var(--raise)" strokeWidth="2" />)}
                    {at != null && <line x1={px(i)} x2={px(i)} y1="6" y2={H - B} stroke="var(--mute)" strokeDasharray="2 3" pointerEvents="none" />}
                </>}
            </svg>
        </div>
    );
}

function Sliders({ params, vals, set }) {
    if (!params.length) return null;
    return <div className={`lt-ctl${params.length === 4 ? " four" : ""}`}>{params.map(([k, label, , min, max, step, f]) => <label key={k}><span>{label}<b>{f ? f(vals[k]) : vals[k]}</b></span><input type="range" min={min} max={max} step={step} value={vals[k]} onChange={e => { const v = Number(e.target.value); set(p => ({ ...p, [k]: v })); }} /></label>)}</div>;
}
const initial = (params) => Object.fromEntries(params.map(p => [p[0], p[2]]));
const B = ({ children }) => <b>{children}</b>;

/* ── Live charts: params are [key, label, default, min, max, step] ───────── */
const S1 = "var(--s1)", S2 = "var(--s2)", FROM = 110;
const count = (a, fn) => a.slice(FROM).filter(v => v != null && fn(v)).length;
const crossings = (a, b, from = FROM) => { let n = 0; for (let i = from + 1; i < a.length; i++) if (a[i - 1] != null && b[i - 1] != null && Math.sign(a[i] - b[i]) !== Math.sign(a[i - 1] - b[i - 1])) n++; return n; };
const times = (n) => (n === 1 ? "once" : n === 2 ? "twice" : `${n} times`);
const hhv = (a, n) => rolling(a, n, w => Math.max(...w)), llv = (a, n) => rolling(a, n, w => Math.min(...w));
const highs = (b) => b.map(x => x.h), lows = (b) => b.map(x => x.l), typical = (b) => b.map(x => (x.h + x.l + x.c) / 3);
const wma = (a, n) => rolling(a, n, w => (w.some(v => v == null) ? null : w.reduce((s, v, i) => s + v * (i + 1), 0) / (n * (n + 1) / 2)));
const combine = (a, b, fn) => a.map((v, i) => (v == null || b[i] == null ? null : fn(v, b[i], i)));
const flow = (x) => (x.h === x.l ? 0 : (x.c - x.l - (x.h - x.c)) / (x.h - x.l));
function parabolic(b, step, cap) {
    const out = [null], up = [true]; let bull = true, sar = b[0].l, ep = b[0].h, af = step;
    for (let i = 1; i < b.length; i++) {
        sar += af * (ep - sar);
        if (bull) sar = Math.min(sar, b[i - 1].l, b[Math.max(0, i - 2)].l); else sar = Math.max(sar, b[i - 1].h, b[Math.max(0, i - 2)].h);
        if (bull ? b[i].l < sar : b[i].h > sar) { bull = !bull; sar = ep; ep = bull ? b[i].h : b[i].l; af = step; }
        else if (bull ? b[i].h > ep : b[i].l < ep) { ep = bull ? b[i].h : b[i].l; af = Math.min(cap, af + step); }
        out.push(sar); up.push(bull);
    }
    return { v: out, up };
}
const osc = (title, n, run) => ({ title, params: [["n", "Look-back days", n, 5, 50, 1]], run });
const LIVE = {
    wma: { title: "WMA against a simple average", params: [["n", "Days", 30, 5, 80, 1]], run: ({ n }) => { const b = DAILY(), c = closes(b); return { spec: { bars: b, from: FROM, lines: [{ name: `WMA ${n}`, color: S1, v: wma(c, n) }, { name: `SMA ${n}`, color: S2, v: sma(c, n) }] }, say: "Both use the same days. The WMA turns first because the newest day counts the most." }; } },
    "hull-moving-average": { title: "Hull average against a simple one", params: [["n", "Days", 30, 9, 70, 1]], run: ({ n }) => { const b = DAILY(), c = closes(b), h = wma(combine(wma(c, Math.round(n / 2)), wma(c, n), (x, y) => 2 * x - y), Math.round(Math.sqrt(n))); return { spec: { bars: b, from: FROM, lines: [{ name: `HMA ${n}`, color: S1, v: h }, { name: `SMA ${n}`, color: S2, v: sma(c, n) }] }, say: "The Hull line stays close to the price, and still looks smooth. Watch it overshoot slightly after the sharp turns." }; } },
    "ichimoku-cloud": { title: "Ichimoku on a sample stock", sub: "Invented daily prices. The shaded area is the cloud.", params: [], run: () => { const b = DAILY(), mid = (n) => combine(hhv(highs(b), n), llv(lows(b), n), (x, y) => (x + y) / 2), t = mid(9), k = mid(26), sh = (a) => a.map((_, i) => (i >= 26 ? a[i - 26] : null)), A = sh(combine(t, k, (x, y) => (x + y) / 2)), B2 = sh(mid(52)), i = b.length - 1, c = b[i].c; const where = c > Math.max(A[i], B2[i]) ? "above" : c < Math.min(A[i], B2[i]) ? "below" : "inside"; return { spec: { bars: b, from: FROM, fill: [A, B2], lines: [{ name: "Conversion", color: S1, v: t }, { name: "Base", color: S2, v: k }] }, say: <>On the last day price is <B>{where} the cloud</B>{where === "above" ? ", so the trend is up." : where === "below" ? ", so the trend is down." : ", so there is no clear trend."}</> }; } },
    "parabolic-sar": { title: "Parabolic SAR on a sample stock", params: [["s", "Step", 0.02, 0.005, 0.05, 0.005], ["m", "Maximum", 0.2, 0.05, 0.4, 0.05]], run: ({ s, m }) => { const b = DAILY(), p = parabolic(b, s, m); let f = 0; for (let i = FROM + 1; i < b.length; i++) if (p.up[i] !== p.up[i - 1]) f++; return { spec: { bars: b, from: FROM, candles: true, lines: [{ name: "Below price", color: S1, dots: true, v: p.v.map((v, i) => (p.up[i] ? v : null)) }, { name: "Above price", color: S2, dots: true, v: p.v.map((v, i) => (p.up[i] ? null : v)) }] }, say: <>The dots change side <B>{times(f)}</B>. A smaller step follows more loosely and changes less often.</> }; } },
    aroon: { title: "Aroon on a sample stock", params: [["n", "Days", 25, 10, 50, 1]], run: ({ n }) => { const b = DAILY(), f = (a, best) => a.map((_, i) => { if (i < n) return null; const w = a.slice(i - n, i + 1), v = best(...w); return (w.lastIndexOf(v) / n) * 100; }), u = f(highs(b), Math.max), d = f(lows(b), Math.min); return { spec: { bars: b, from: FROM, pane: { name: "Aroon", range: [0, 100], levels: [30, 70], lines: [{ name: "Up", color: S1, v: u, d: 0 }, { name: "Down", color: S2, v: d, d: 0 }] } }, say: <>Aroon Up was above 70 on <B>{count(u, v => v > 70)} days</B> and Aroon Down on <B>{count(d, v => v > 70)}</B>.</> }; } },
    "chandelier-exit": { title: "A stop that only moves up", params: [["n", "Days for the high", 22, 10, 50, 1], ["k", "ATR multiple", 3, 1, 5, 0.5]], run: ({ n, k }) => { const b = DAILY(), v = combine(hhv(highs(b), n), atr(b, n), (h, a) => h - k * a); let hits = 0; for (let i = FROM + 1; i < b.length; i++) if (b[i].c < v[i] && b[i - 1].c >= v[i - 1]) hits++; return { spec: { bars: b, from: FROM, lines: [{ name: "Exit level", color: S2, v }] }, say: <>Price closed below the exit level <B>{times(hits)}</B>. A larger multiple gives more room and gives back more profit.</> }; } },
    dmi: { title: "+DI and −DI on a sample stock", params: [["n", "Days", 14, 5, 30, 1]], run: ({ n }) => { const b = DAILY(), a = adx(b, n); return { spec: { bars: b, from: FROM, pane: { name: "Directional lines", zero: true, lines: [{ name: "+DI", color: S1, v: a.pdi }, { name: "−DI", color: S2, v: a.mdi }] } }, say: <>The lines cross <B>{times(crossings(a.pdi, a.mdi))}</B>. +DI leads in the rises and −DI in the fall.</> }; } },
    "rate-of-change": osc("Rate of change on a sample stock", 20, ({ n }) => { const b = DAILY(), c = closes(b), v = c.map((x, i) => (i >= n ? (x / c[i - n] - 1) * 100 : null)); return { spec: { bars: b, from: FROM, pane: { name: "Rate of change, %", zero: true, levels: [0], lines: [{ name: `ROC ${n}`, color: S1, v }] } }, say: <>The fastest gain over {n} days was <B>{nf(Math.max(...v.slice(FROM)), 1)}%</B> and the fastest fall <B>{nf(-Math.min(...v.slice(FROM)), 1)}%</B>.</> }; }),
    "momentum-indicator": osc("Momentum on a sample stock", 10, ({ n }) => { const b = DAILY(), c = closes(b), v = c.map((x, i) => (i >= n ? x - c[i - n] : null)); return { spec: { bars: b, from: FROM, pane: { name: "Momentum, ₹", zero: true, levels: [0], lines: [{ name: `Momentum ${n}`, color: S1, v }] } }, say: "Compare the tops. Momentum often turns down before price does." }; }),
    cci: osc("CCI on a sample stock", 20, ({ n }) => { const b = DAILY(), t = typical(b), v = rolling(t, n, w => { const m = w.reduce((s, x) => s + x, 0) / n, d = w.reduce((s, x) => s + Math.abs(x - m), 0) / n; return d ? (w[n - 1] - m) / (0.015 * d) : 0; }); return { spec: { bars: b, from: FROM, pane: { name: "CCI", levels: [-100, 100], band: [-100, 100], lines: [{ name: `CCI ${n}`, color: S1, v, d: 0 }] } }, say: <>CCI was outside ±100 on <B>{count(v, x => Math.abs(x) > 100)} of {b.length - FROM} days</B>. In a trending stock that is normal.</> }; }),
    "williams-r": osc("Williams %R on a sample stock", 14, ({ n }) => { const b = DAILY(), H = hhv(highs(b), n), L = llv(lows(b), n), v = b.map((x, i) => (H[i] == null ? null : ((H[i] - x.c) / (H[i] - L[i])) * -100)); return { spec: { bars: b, from: FROM, pane: { name: "Williams %R", range: [-100, 0], levels: [-80, -20], band: [-80, -20], lines: [{ name: "%R", color: S1, v }] } }, say: <>%R was above −20 on <B>{count(v, x => x > -20)} days</B>, mostly during the strongest part of the rise.</> }; }),
    "stochastic-rsi": osc("Stochastic RSI on a sample stock", 14, ({ n }) => { const b = DAILY(), q = rsi(closes(b), n), v = q.map((x, i) => { const w = q.slice(Math.max(0, i - n + 1), i + 1); if (w.length < n || w.some(y => y == null)) return null; const h = Math.max(...w), l = Math.min(...w); return h === l ? 50 : ((x - l) / (h - l)) * 100; }), s = sma(v, 3); return { spec: { bars: b, from: FROM, pane: { name: "StochRSI, 3-day average", range: [0, 100], levels: [20, 80], band: [20, 80], lines: [{ name: "StochRSI", color: S1, v: s }] } }, say: <>It reached 80 or 20 on <B>{count(s, x => x > 80 || x < 20)} days</B>. RSI itself was beyond 70 or 30 on only {count(q, x => x > 70 || x < 30)}.</> }; }),
    "donchian-channel": osc("Donchian Channels on a sample stock", 20, ({ n }) => { const b = DAILY(), sh = (a) => [null, ...a.slice(0, -1)], u = sh(hhv(highs(b), n)), l = sh(llv(lows(b), n)), k = b.slice(FROM).filter((x, i) => x.c > u[i + FROM]).length; return { spec: { bars: b, from: FROM, fill: [u, l], lines: [{ name: `${n}-day high`, color: S1, v: u }, { name: `${n}-day low`, color: S2, v: l }] }, say: <>Price closed above the previous {n}-day high on <B>{k} days</B>. Each of those was a buy signal in the Turtle system.</> }; }),
    "keltner-channel": { title: "Keltner Channels on a sample stock", params: [["n", "Days", 20, 10, 50, 1], ["k", "ATR multiple", 2, 1, 4, 0.5]], run: ({ n, k }) => { const b = DAILY(), m = ema(closes(b), n), a = atr(b, n), u = combine(m, a, (x, y) => x + k * y), l = combine(m, a, (x, y) => x - k * y), out = b.slice(FROM).filter((x, i) => x.c > u[i + FROM] || x.c < l[i + FROM]).length; return { spec: { bars: b, from: FROM, fill: [u, l], lines: [{ name: "Upper", color: S1, v: u }, { name: "EMA", color: S2, v: m }, { name: "Lower", color: S1, v: l }] }, say: <>Price closed outside the channel on <B>{out} days</B>. The width changes slowly, unlike Bollinger Bands.</> }; } },
    "percent-b": { title: "Bandwidth on a sample stock", params: [["n", "Days", 20, 10, 50, 1]], run: ({ n }) => { const b = DAILY(), c = closes(b), m = sma(c, n), s = rolling(c, n, stdev), w = combine(m, s, (x, y) => (4 * y / x) * 100), u = combine(m, s, (x, y) => x + 2 * y), l = combine(m, s, (x, y) => x - 2 * y), i = b.length - 1; return { spec: { bars: b, from: FROM, fill: [u, l], lines: [{ name: "Upper", color: S1, v: u }, { name: "Lower", color: S1, v: l }], pane: { name: "Bandwidth, %", zero: "floor", lines: [{ name: "Bandwidth", color: S2, v: w }] } }, say: <>On the last day %B is <B>{nf((c[i] - l[i]) / (u[i] - l[i]), 2)}</B>. The low points in bandwidth are the squeezes. Large moves follow them.</> }; } },
    "money-flow-index": osc("MFI against RSI", 14, ({ n }) => { const b = DAILY(), t = typical(b), q = rsi(closes(b), n), v = b.map((_, i) => { if (i < n) return null; let p = 0, m = 0; for (let j = i - n + 1; j <= i; j++) { const f = t[j] * b[j].v; if (t[j] > t[j - 1]) p += f; else m += f; } return m === 0 ? 100 : 100 - 100 / (1 + p / m); }); return { spec: { bars: b, from: FROM, pane: { name: "MFI and RSI", range: [0, 100], levels: [20, 80], lines: [{ name: "MFI", color: S1, v }, { name: "RSI", color: S2, v: q }] } }, say: "Where the two part company, volume is telling a different story from price." }; }),
    "chaikin-money-flow": osc("Chaikin money flow on a sample stock", 20, ({ n }) => { const b = DAILY(), mv = sma(b.map(x => flow(x) * x.v), n), vv = sma(b.map(x => x.v), n), v = combine(mv, vv, (x, y) => x / y); return { spec: { bars: b, from: FROM, pane: { name: "CMF", zero: true, levels: [0], lines: [{ name: `CMF ${n}`, color: S1, v, d: 2 }] } }, say: <>CMF was above zero on <B>{count(v, x => x > 0)} of {b.length - FROM} days</B>.</> }; }),
    "accumulation-distribution": { title: "Accumulation/distribution line on a sample stock", params: [], run: () => { const b = DAILY(); let s = 0; const v = b.map(x => (s += flow(x) * x.v)); return { spec: { bars: b, from: FROM, pane: { name: "A/D line", lines: [{ name: "A/D", color: S1, v, d: 0 }] } }, say: "Follow the direction and ignore the number. The line should rise with price in a healthy advance." }; } },
    "anchored-vwap": { title: "Choose the day to start from", params: [["a", "Start on day", 78, 0, 120, 1]], run: ({ a }) => { const b = DAILY(); let p = 0, q = 0; const v = b.map((x, i) => { if (i < FROM + a) return null; p += ((x.h + x.l + x.c) / 3) * x.v; q += x.v; return p / q; }), i = b.length - 1; return { spec: { bars: b, from: FROM, lines: [{ name: "Anchored VWAP", color: S1, v }] }, say: <>The average buyer since day {a} paid <B>{rs(v[i])}</B> and is now {b[i].c >= v[i] ? "in profit" : "at a loss"} by {nf(Math.abs(b[i].c / v[i] - 1) * 100, 1)}%.</> }; } },
    "volume-profile": { title: "Volume at each price", sub: "Invented daily prices. Longer bars mean more shares changed hands there.", params: [["k", "Number of price zones", 16, 8, 30, 1]], run: ({ k }) => { const b = DAILY(), s = b.slice(FROM), lo = Math.min(...lows(s)), hi = Math.max(...highs(s)), w = (hi - lo) / k, t = Array(k).fill(0); s.forEach(x => { t[Math.min(k - 1, Math.floor(((x.h + x.l + x.c) / 3 - lo) / w))] += x.v; }); const m = Math.max(...t), top = t.indexOf(m), sum = t.reduce((a, x) => a + x, 0); return { spec: { bars: b, from: FROM, profile: t.map((v, i) => ({ lo: lo + i * w, hi: lo + (i + 1) * w, w: v / m, top: i === top })) }, say: <>The busiest zone is <B>{rs(lo + top * w, 0)} to {rs(lo + (top + 1) * w, 0)}</B>, with {nf((m / sum) * 100, 0)}% of all volume.</> }; } },
    "pivot-points": { title: "Today's levels from yesterday's prices", sub: "Invented prices, 5-minute bars", params: [["h", "Yesterday's high", 518, 512, 530, 1], ["l", "Yesterday's low", 506, 495, 511, 1]], run: ({ h, l }) => { const c = 512, p = (h + l + c) / 3; return { spec: { bars: INTRADAY(), candles: true, levels: [["R1", 2 * p - l], ["Pivot", p], ["S1", 2 * p - h]].map(([n, v]) => ({ v, label: `${n}  ${nf(v, 1)}` })) }, say: <>With a close of ₹512, the pivot is <B>{rs(p, 1)}</B>. A wider range yesterday spreads the levels further apart today.</> }; } },
    "heikin-ashi": { title: "The same stock in Heikin Ashi candles", params: [["s", "Show", 1, 0, 1, 1, v => (v ? "Heikin Ashi" : "Ordinary candles")]], run: ({ s }) => { const b = DAILY(); let po = b[0].o, pc = b[0].c; const h = b.map(x => { const c = (x.o + x.h + x.l + x.c) / 4, o = (po + pc) / 2; po = o; pc = c; return { o, c, h: Math.max(x.h, o, c), l: Math.min(x.l, o, c), v: x.v }; }), u = s ? h : b; let f = 0; for (let i = FROM + 1; i < u.length; i++) if ((u[i].c >= u[i].o) !== (u[i - 1].c >= u[i - 1].o)) f++; return { spec: { bars: u, from: FROM, candles: true }, say: <>The candles change colour <B>{times(f)}</B>. Move the slider to compare the two.</> }; } },
    "moving-average": { title: "Change the length and watch the line", params: [["n", "Days averaged", 20, 5, 100, 1]], run: ({ n }) => { const b = DAILY(), m = sma(closes(b), n); return { spec: { bars: b, from: FROM, lines: [{ name: `${n}-day average`, color: S1, v: m }] }, say: <>With {n} days, price crosses the average <B>{times(crossings(closes(b), m))}</B>. Fewer days means more crossings, and more false ones.</> }; } },
    ema: { title: "EMA against a simple average of the same length", params: [["n", "Days", 30, 5, 80, 1]], run: ({ n }) => { const b = DAILY(), c = closes(b); return { spec: { bars: b, from: FROM, lines: [{ name: `EMA ${n}`, color: S1, v: ema(c, n) }, { name: `SMA ${n}`, color: S2, v: sma(c, n) }] }, say: "Look at the turns. The EMA bends first because recent prices count for more." }; } },
    rsi: { title: "RSI on a sample stock", params: [["n", "Look-back days", 14, 3, 40, 1]], run: ({ n }) => { const b = DAILY(), r = rsi(closes(b), n); return { spec: { bars: b, from: FROM, pane: { name: "RSI", lines: [{ name: `RSI ${n}`, color: S1, v: r }], levels: [30, 70], band: [30, 70], range: [0, 100] } }, say: <>RSI spent <B>{count(r, v => v > 70)} days above 70</B> and <B>{count(r, v => v < 30)} below 30</B>. Shorten the look-back and it reaches the extremes far more often.</> }; } },
    macd: { title: "MACD on a sample stock", params: [["f", "Fast EMA", 12, 3, 20, 1], ["s", "Slow EMA", 26, 21, 60, 1], ["g", "Signal", 9, 3, 20, 1]], run: ({ f, s, g }) => { const b = DAILY(), c = closes(b), e1 = ema(c, f), e2 = ema(c, s), m = e1.map((x, i) => (x == null || e2[i] == null ? null : x - e2[i])), sg = ema(m, g), h = m.map((x, i) => (x == null || sg[i] == null ? null : x - sg[i])); return { spec: { bars: b, from: FROM, pane: { name: "MACD", zero: true, hist: h, lines: [{ name: "MACD", color: S1, v: m, d: 2 }, { name: "Signal", color: S2, v: sg, d: 2 }] } }, say: <>The two lines cross <B>{times(crossings(m, sg))}</B> here. The bars show the gap between them.</> }; } },
    "bollinger-bands": { title: "Widen or tighten the bands", params: [["n", "Days", 20, 10, 50, 1], ["k", "Standard deviations", 2, 1, 3, 0.1]], run: ({ n, k }) => { const b = DAILY(), c = closes(b), m = sma(c, n), s = rolling(c, n, stdev), u = m.map((x, i) => (x == null ? null : x + k * s[i])), l = m.map((x, i) => (x == null ? null : x - k * s[i])); const out = c.slice(FROM).filter((v, i) => v > u[i + FROM] || v < l[i + FROM]).length; return { spec: { bars: b, from: FROM, fill: [u, l], lines: [{ name: "Upper", color: S1, v: u }, { name: "Average", color: S2, v: m }, { name: "Lower", color: S1, v: l }] }, say: <>Price closed outside the bands on <B>{out} of {c.length - FROM} days</B>.</> }; } },
    atr: { title: "ATR on a sample stock", params: [["n", "Days", 14, 5, 40, 1]], run: ({ n }) => { const b = DAILY(), a = atr(b, n), last = a[a.length - 1], p = b[b.length - 1].c; return { spec: { bars: b, from: FROM, candles: true, pane: { name: "ATR", lines: [{ name: `ATR ${n}`, color: S1, v: a, d: 2 }] } }, say: <>This stock moves about <B>{rs(last)}</B> a day, or {nf((last / p) * 100, 1)}% of its price. A stop two ATRs away would sit {rs(last * 2)} below entry.</> }; } },
    adx: { title: "ADX with the two direction lines", params: [["n", "Days", 14, 5, 30, 1]], run: ({ n }) => { const b = DAILY(), a = adx(b, n), i = a.adx.length - 1; return { spec: { bars: b, from: FROM, pane: { name: "ADX", zero: true, levels: [25], lines: [{ name: "ADX", color: "var(--ink)", v: a.adx }, { name: "+DI", color: S1, v: a.pdi }, { name: "−DI", color: S2, v: a.mdi }] } }, say: <>On the last day ADX is <B>{nf(a.adx[i], 0)}</B> and {a.pdi[i] > a.mdi[i] ? "+DI" : "−DI"} is on top. ADX rose in the fall as well as in the rise.</> }; } },
    stochastic: { title: "Stochastic on a sample stock", params: [["n", "Look-back days", 14, 5, 40, 1]], run: ({ n }) => { const b = DAILY(), k = b.map((x, i) => { if (i < n - 1) return null; const w = b.slice(i - n + 1, i + 1), hi = Math.max(...w.map(q => q.h)), lo = Math.min(...w.map(q => q.l)); return ((x.c - lo) / (hi - lo)) * 100; }), d = sma(k, 3); return { spec: { bars: b, from: FROM, pane: { name: "Stochastic", range: [0, 100], levels: [20, 80], band: [20, 80], lines: [{ name: "%K", color: S1, v: k }, { name: "%D", color: S2, v: d }] } }, say: <>%K spent <B>{count(k, v => v > 80)} days above 80</B>. In the strong rises it stays there, so 80 alone is no reason to sell.</> }; } },
    vwap: { title: "VWAP through one trading day", sub: "Invented prices, 5-minute bars", params: [], run: () => { const b = INTRADAY(); let pv = 0, v = 0; const w = b.map(x => { pv += ((x.h + x.l + x.c) / 3) * x.v; v += x.v; return pv / v; }); return { spec: { bars: b, candles: true, lines: [{ name: "VWAP", color: S1, v: w }], pane: { name: "Volume", zero: "floor", hist: b.map(x => x.v), histName: "Volume" } }, say: "The line settles as the day goes on, because each new bar is a smaller part of the total." }; } },
    obv: { title: "On-balance volume on a sample stock", params: [], run: () => { const b = DAILY(); let s = 0; const o = b.map((x, i) => { if (i) s += Math.sign(x.c - b[i - 1].c) * x.v; return s; }); return { spec: { bars: b, from: FROM, pane: { name: "OBV", lines: [{ name: "OBV", color: S1, v: o, d: 0 }] } }, say: "Compare the slopes. OBV should rise when price rises. When it does not, ask why." }; } },
    supertrend: { title: "Supertrend on a sample stock", params: [["n", "ATR days", 10, 5, 30, 1], ["k", "Multiplier", 3, 1, 6, 0.1]], run: ({ n, k }) => { const b = DAILY(), s = supertrend(b, n, k); let flips = 0; for (let i = FROM + 1; i < b.length; i++) if (s.up[i] !== s.up[i - 1]) flips++; return { spec: { bars: b, from: FROM, candles: true, lines: [{ name: "Uptrend", color: S1, v: s.line.map((v, i) => (s.up[i] ? v : null)) }, { name: "Downtrend", color: S2, v: s.line.map((v, i) => (s.up[i] === false ? v : null)) }] }, say: <>The trend flips <B>{times(flips)}</B>. A smaller multiplier follows price more closely and flips more.</> }; } },
    "relative-strength": { title: "A stock against its index", params: [], run: () => { const b = DAILY(), ix = INDEX(), k = 100 / (b[FROM].c / ix[FROM].c), r = b.map((x, i) => (x.c / ix[i].c) * k); return { spec: { bars: b, from: FROM, pane: { name: "Relative strength, 100 at the start", lines: [{ name: "Stock ÷ index", color: S1, v: r }] } }, say: "When the lower line climbs, the stock is beating the index, whatever the price itself is doing." }; } },
    "golden-cross": { title: "Two averages crossing", params: [["a", "Fast average", 20, 5, 50, 1], ["b", "Slow average", 50, 51, 110, 1]], defaults: { b: 55 }, run: ({ a, b: s }) => { const b = DAILY(), c = closes(b), f = sma(c, a), g = sma(c, s); return { spec: { bars: b, from: FROM, lines: [{ name: `${a}-day`, color: S1, v: f }, { name: `${s}-day`, color: S2, v: g }] }, say: <>The averages cross <B>{times(crossings(f, g))}</B>. Each cross comes well after the turn in price. The classic pair is 50 and 200; shorter ones are used here to fit the sample.</> }; } },
    "standard-deviation": { title: "Volatility over time", params: [["n", "Days", 20, 10, 60, 1]], run: ({ n }) => { const b = DAILY(), c = closes(b), r = c.map((x, i) => (i ? Math.log(x / c[i - 1]) : 0)), v = rolling(r, n, stdev).map(x => (x == null ? null : x * Math.sqrt(252) * 100)); return { spec: { bars: b, from: FROM, pane: { name: "Yearly volatility, %", lines: [{ name: "Volatility", color: S1, v }] } }, say: "Volatility says how much price is moving about. It does not say which way." }; } },
    drawdown: { title: "Drawdown on a sample stock", params: [], run: () => { const b = DAILY(); let p = 0; const d = b.map((x, i) => { if (i === FROM) p = 0; p = Math.max(p, x.c); return (x.c / p - 1) * 100; }), m = Math.min(...d.slice(FROM)); return { spec: { bars: b, from: FROM, pane: { name: "Fall from the highest point, %", lines: [{ name: "Drawdown", color: S2, v: d }], zero: true } }, say: <>The deepest fall was <B>{nf(-m, 1)}%</B>. Getting back from there takes a gain of <B>{nf((1 / (1 + m / 100) - 1) * 100, 1)}%</B>.</> }; } },
    "support-resistance": { title: "A stock held between two zones", params: [], run: () => ({ spec: { bars: RANGE().slice(0, 100), candles: true, zones: [{ lo: 199.4, hi: 201.2, color: S1, label: "Support", below: true }, { lo: 208.9, hi: 210.6, color: S2, label: "Resistance" }] }, say: "Buyers appear near 200 and sellers near 210, again and again, until the sellers run out." }) },
    breakout: { title: "The end of a range", params: [], run: () => { const b = RANGE(); return { spec: { bars: b, candles: true, levels: [{ v: 210.6, label: "Top of the range" }], pane: { name: "Volume", zero: "floor", hist: b.map(x => x.v), histName: "Volume", histColor: (i) => (b[i].v > 220 ? S1 : "var(--track)") } }, say: "The close above 210 comes with volume well above normal, shown by the blue bars. That is the confirmation to look for." }; } },
    volume: { title: "Volume under price", params: [], run: () => { const b = DAILY(), m = sma(b.map(x => x.v), 20); return { spec: { bars: b, from: FROM, candles: true, pane: { name: "Volume", zero: "floor", hist: b.map(x => x.v), histName: "Volume", histColor: (i) => (b[i].c >= b[i].o ? "var(--pos)" : "var(--neg)"), lines: [{ name: "20-day average", color: S2, v: m, d: 0 }] } }, say: "The trending stretches trade above the average. The quiet stretch in the middle does not." }; } },
    gap: { title: "A gap out of a quiet range", params: [], run: () => { const b = GAPPED(), a = b[39].h, z = b[40].l; return { spec: { bars: b, candles: true, zones: z > a ? [{ lo: a, hi: z, color: S1, label: "Gap" }] : [], pane: { name: "Volume", zero: "floor", hist: b.map(x => x.v), histName: "Volume" } }, say: "No trades took place inside the shaded band. A stop-loss placed there would have filled on the far side." }; } },
    "fibonacci-retracement": { title: "How much of the rise was given back", params: [], run: () => { const b = DAILY(), s = b.slice(FROM), hiI = s.slice(0, 60).reduce((m, x, i) => (x.h > s[m].h ? i : m), 0), hi = s[hiI].h, lo = Math.min(...s.slice(0, hiI).map(x => x.l)); return { spec: { bars: b, from: FROM, levels: [0, 0.382, 0.5, 0.618, 1].map(q => ({ v: hi - (hi - lo) * q, label: `${nf(q * 100, 1)}%  ${nf(hi - (hi - lo) * q, 0)}` })) }, say: "0% is the top of the rise and 100% is where it began." }; } },
    "52-week-high": { title: "Distance from the high", params: [["n", "Days in the window", 60, 20, 110, 5]], run: ({ n }) => { const b = DAILY(), h = b.map((_, i) => (i >= n - 1 ? Math.max(...b.slice(i - n + 1, i + 1).map(x => x.h)) : null)), i = b.length - 1; return { spec: { bars: b, from: FROM, lines: [{ name: `${n}-day high`, color: S1, v: h }] }, say: <>Price is <B>{nf((1 - b[i].c / h[i]) * 100, 1)}%</B> below its {n}-day high. A real 52-week high uses about 250 trading days.</> }; } },
};
function LiveChart({ slug, mini }) {
    const d = LIVE[slug];
    const [vals, setVals] = useState(() => ({ ...initial(d.params), ...d.defaults }));
    const res = useMemo(() => d.run(vals), [d, vals]);
    if (mini) return <PriceChart spec={res.spec} label={d.title} mini />;
    return (
        <Panel title={d.title} sub={d.sub || "Invented daily prices. Move across the chart to read values."}>
            <PriceChart spec={res.spec} label={`${d.title}. Use the left and right arrow keys to read values.`} />
            <Sliders params={d.params} vals={vals} set={setVals} />
            <p className="lt-say" style={d.params.length ? undefined : { paddingTop: 14 }}>{res.say}</p>
        </Panel>
    );
}
function Panel({ title, sub, children }) {
    return <section className="lt-try" aria-label={title}><header><b>{title}</b>{sub && <span>{sub}</span>}</header>{children}</section>;
}

/* ── Payoffs at expiry ───────────────────────────────────────────────────── */
const Pm = [["k", "Strike", 500, 400, 600, 10, v => `₹${v}`], ["p", "Premium", 15, 2, 60, 1, v => `₹${v}`], ["q", "Shares per lot", 500, 100, 2000, 100]];
const PAYOFF = {
    "call-option": { title: "Buying a call", params: Pm, f: (s, v) => Math.max(s - v.k, 0) - v.p, be: v => [v.k + v.p], say: v => <>You lose at most <B>{rs(v.p * v.q)}</B>. You start to profit above <B>{rs(v.k + v.p)}</B>.</> },
    "put-option": { title: "Buying a put", params: Pm, f: (s, v) => Math.max(v.k - s, 0) - v.p, be: v => [v.k - v.p], say: v => <>You lose at most <B>{rs(v.p * v.q)}</B>. You start to profit below <B>{rs(v.k - v.p)}</B>.</> },
    straddle: { title: "Buying a straddle", params: [Pm[0], ["p", "Both premiums together", 40, 10, 90, 1, v => `₹${v}`], Pm[2]], f: (s, v) => Math.abs(s - v.k) - v.p, be: v => [v.k - v.p, v.k + v.p], say: v => <>Price must move more than <B>{nf((v.p / v.k) * 100, 1)}%</B> either way before you profit. Between the two break-evens the seller wins.</> },
    "covered-call": { title: "Shares bought at ₹500, with a call sold", params: [["k", "Strike sold", 530, 500, 600, 10, v => `₹${v}`], ["p", "Premium received", 12, 2, 40, 1, v => `₹${v}`], Pm[2]], f: (s, v) => Math.min(s, v.k) - 500 + v.p, be: v => [500 - v.p], say: v => <>The most you can make is <B>{rs((v.k - 500 + v.p) * v.q)}</B>. The premium protects you down to {rs(500 - v.p)}, and no further.</> },
    futures: { title: "Buying one futures lot", params: [["k", "Entry price", 500, 420, 580, 5, v => `₹${v}`], Pm[2], ["m", "Margin", 20, 10, 40, 1, v => `${v}%`]], f: (s, v) => s - v.k, be: v => [v.k], say: v => <>A 5% fall costs <B>{rs(v.k * 0.05 * v.q)}</B>, which is <B>{nf((5 / v.m) * 100, 0)}%</B> of the {rs((v.k * v.q * v.m) / 100, 0)} you put down.</> },
    "option-writing": { title: "Selling a call", params: [["k", "Strike sold", 520, 480, 580, 10, v => `₹${v}`], ["p", "Premium received", 8, 2, 40, 1, v => `₹${v}`], Pm[2]], f: (s, v) => v.p - Math.max(s - v.k, 0), be: v => [v.k + v.p], say: v => <>You keep at most <B>{rs(v.p * v.q)}</B>. At ₹{v.k + 60} you would lose <B>{rs((60 - v.p) * v.q)}</B>, and it has no limit.</> },
    "bull-call-spread": { title: "Bull call spread", range: [430, 600], params: [["k", "Strike bought", 500, 460, 520, 10, v => `₹${v}`], ["w", "Distance to strike sold", 30, 10, 60, 10, v => `₹${v}`], ["p", "Net cost", 10, 2, 30, 1, v => `₹${v}`], Pm[2]], f: (s, v) => Math.min(Math.max(s - v.k, 0), v.w) - v.p, be: v => (v.p < v.w ? [v.k + v.p] : []), say: v => (v.p < v.w ? <>Risk <B>{rs(v.p * v.q)}</B> to make at most <B>{rs((v.w - v.p) * v.q)}</B>, or {nf((v.w - v.p) / v.p, 1)} to 1.</> : "A spread that costs more than its width can never profit.") },
    "bear-put-spread": { title: "Bear put spread", range: [400, 560], params: [["k", "Strike bought", 500, 480, 540, 10, v => `₹${v}`], ["w", "Distance to strike sold", 30, 10, 60, 10, v => `₹${v}`], ["p", "Net cost", 9, 2, 30, 1, v => `₹${v}`], Pm[2]], f: (s, v) => Math.min(Math.max(v.k - s, 0), v.w) - v.p, be: v => (v.p < v.w ? [v.k - v.p] : []), say: v => (v.p < v.w ? <>Risk <B>{rs(v.p * v.q)}</B> to make at most <B>{rs((v.w - v.p) * v.q)}</B>, or {nf((v.w - v.p) / v.p, 1)} to 1.</> : "A spread that costs more than its width can never profit.") },
    "credit-spread": { title: "Bull put spread", range: [420, 560], params: [["k", "Put sold", 480, 450, 500, 10, v => `₹${v}`], ["w", "Distance to put bought", 20, 10, 50, 10, v => `₹${v}`], ["p", "Net premium received", 5, 1, 20, 1, v => `₹${v}`], Pm[2]], f: (s, v) => v.p - Math.min(Math.max(v.k - s, 0), v.w), be: v => (v.p < v.w ? [v.k - v.p] : []), say: v => (v.p < v.w ? <>You can make {rs(v.p * v.q)} and lose {rs((v.w - v.p) * v.q)}. You must win <B>{nf((1 - v.p / v.w) * 100, 0)}%</B> of the time to break even.</> : "Nobody would pay you more than the width of the spread.") },
    strangle: { title: "Buying a strangle", params: [["k", "Call strike", 520, 510, 560, 10, v => `₹${v}`], ["j", "Put strike", 480, 440, 490, 10, v => `₹${v}`], ["p", "Both premiums together", 15, 4, 50, 1, v => `₹${v}`], Pm[2]], f: (s, v) => Math.max(s - v.k, 0) + Math.max(v.j - s, 0) - v.p, be: v => [v.j - v.p, v.k + v.p], say: v => <>From ₹500, price must fall {nf((1 - (v.j - v.p) / 500) * 100, 1)}% or rise {nf(((v.k + v.p) / 500 - 1) * 100, 1)}% before you profit.</> },
    "iron-condor": { title: "Iron condor", range: [420, 580], params: [["d", "Sold strikes, distance from ₹500", 20, 10, 40, 10, v => `₹${v}`], ["w", "Width of each spread", 20, 10, 40, 10, v => `₹${v}`], ["p", "Net premium received", 9, 1, 30, 1, v => `₹${v}`], Pm[2]], f: (s, v) => v.p - Math.min(Math.max(Math.abs(s - 500) - v.d, 0), v.w), be: v => (v.p < v.w ? [500 - v.d - v.p, 500 + v.d + v.p] : []), say: v => (v.p < v.w ? <>You keep {rs(v.p * v.q)} if price ends between ₹{500 - v.d} and ₹{500 + v.d}. The most you can lose is <B>{rs((v.w - v.p) * v.q)}</B>.</> : "Nobody would pay you more than the width of a spread.") },
    "butterfly-spread": { title: "Long call butterfly", range: [440, 560], params: [["w", "Distance between strikes", 20, 10, 40, 10, v => `₹${v}`], ["p", "Net cost", 4, 1, 15, 1, v => `₹${v}`], Pm[2]], f: (s, v) => Math.max(v.w - Math.abs(s - 500), 0) - v.p, be: v => (v.p < v.w ? [500 - v.w + v.p, 500 + v.w - v.p] : []), say: v => (v.p < v.w ? <>It costs {rs(v.p * v.q)} and pays at most <B>{rs((v.w - v.p) * v.q)}</B>, but only if the stock ends at ₹500.</> : "A butterfly that costs more than the distance between strikes can never profit.") },
    "protective-put": { title: "Shares bought at ₹500, with a put", params: [["k", "Put strike", 480, 420, 500, 10, v => `₹${v}`], ["p", "Premium paid", 9, 1, 40, 1, v => `₹${v}`], Pm[2]], f: (s, v) => Math.max(s, v.k) - 500 - v.p, be: v => [500 + v.p], say: v => <>You cannot lose more than <B>{rs((500 - v.k + v.p) * v.q)}</B>. In return, the first ₹{v.p} of any rise goes to pay for the insurance.</> },
    collar: { title: "Shares bought at ₹500, with a collar", range: [420, 590], params: [["j", "Put strike", 480, 440, 500, 10, v => `₹${v}`], ["k", "Call strike", 530, 510, 580, 10, v => `₹${v}`], ["p", "Net cost", 0, -5, 15, 1, v => rs(v)], Pm[2]], f: (s, v) => Math.min(Math.max(s, v.j), v.k) - 500 - v.p, be: v => [500 + v.p], say: v => <>Until expiry you can lose at most <B>{rs((500 - v.j + v.p) * v.q)}</B> and gain at most <B>{rs((v.k - 500 - v.p) * v.q)}</B>.</> },
    "short-selling": { title: "Selling first, buying later", params: [["k", "Price sold at", 500, 420, 580, 5, v => `₹${v}`], ["q", "Shares", 100, 10, 1000, 10]], f: (s, v) => v.k - s, be: v => [v.k], say: v => <>If the price rises 20%, you lose <B>{rs(v.k * 0.2 * v.q)}</B>. The most you can ever make is {rs(v.k * v.q)}, if it falls to zero.</> },
};
const SPOTS = Array.from({ length: 151 }, (_, i) => 350 + i * 2);
function Payoff({ slug, mini }) {
    const d = PAYOFF[slug];
    const [v, set] = useState(() => initial(d.params));
    const xs = d.range ? SPOTS.filter(s => s >= d.range[0] && s <= d.range[1]) : SPOTS;
    const ys = xs.map(s => d.f(s, v) * v.q);
    const chart = <XYChart xs={xs} lines={[{ name: "Profit or loss", color: S1, v: ys }]} split mini={mini} xName={slug === "short-selling" ? "Price you buy back at" : slug === "futures" ? "Price when you exit" : "Price at expiry"} xFmt={x => rs(x, 0)} yFmt={y => (Math.abs(y) >= 1000 ? `${y < 0 ? "−" : ""}₹${nf(Math.abs(y) / 1000, 1)}k` : rs(y, 0))}
        marks={d.be(v).map((x, i) => ({ x, side: d.be(v).length > 1 ? (i ? "start" : "end") : undefined, label: `Break-even ${rs(x, 0)}` }))} label={`${d.title}: profit or loss at each price`} />;
    if (mini) return chart;
    return <Panel title={d.title} sub="Profit or loss at each price, before brokerage and taxes">{chart}<Sliders params={d.params} vals={v} set={set} /><p className="lt-say">{d.say(v)}</p></Panel>;
}

/* ── Option lab: Black-Scholes, no dividend ──────────────────────────────── */
const pdf = (x) => Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI);
function cdf(x) { const t = 1 / (1 + 0.2316419 * Math.abs(x)), p = pdf(x) * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429)))); return x >= 0 ? 1 - p : p; }
export function option(S, K, days, iv, r = 0.065) {
    const T = Math.max(days, 0.01) / 365, s = iv / 100, q = Math.sqrt(T), d1 = (Math.log(S / K) + (r + s * s / 2) * T) / (s * q), d2 = d1 - s * q, df = Math.exp(-r * T);
    const call = S * cdf(d1) - K * df * cdf(d2);
    return { call, put: call - S + K * df, delta: cdf(d1), gamma: pdf(d1) / (S * s * q), theta: (-(S * pdf(d1) * s) / (2 * q) - r * K * df * cdf(d2)) / 365, vega: (S * pdf(d1) * q) / 100 };
}
const OPT = [["s", "Stock price", 500, 400, 600, 5, v => `₹${v}`], ["k", "Strike", 500, 400, 600, 10, v => `₹${v}`], ["d", "Days to expiry", 20, 1, 60, 1], ["iv", "Implied volatility", 28, 10, 80, 1, v => `${v}%`]];
const span = (a, b, n) => Array.from({ length: n }, (_, i) => a + ((b - a) * i) / (n - 1));
const LAB = {
    delta: { title: "Delta across prices", x: "s", xs: span(400, 600, 101), xName: "Stock price", y: "delta", yName: "Call delta", yf: v => nf(v, 2, 2), say: (v, o) => <>If the stock rises ₹1, this call gains about <B>{rs(o.delta)}</B> and the matching put loses about <B>{rs(1 - o.delta)}</B>.</> },
    gamma: { title: "Gamma across prices", x: "s", xs: span(400, 600, 101), xName: "Stock price", y: "gamma", yName: "Gamma", yf: v => nf(v, 4, 4), say: (v, o) => <>A ₹10 move would change delta by about <B>{nf(o.gamma * 10, 2, 2)}</B>. Bring days to expiry down to 1 and watch the peak shoot up.</> },
    theta: { title: "Watching an option lose value", x: "d", xs: span(60, 0, 121), xName: "Days left", y: "call", yName: "Call price", yf: v => rs(v), say: (v, o) => <>With {v.d} days left this call loses about <B>{rs(-o.theta)}</B> a day if nothing else changes.</> },
    vega: { title: "Vega across prices", x: "s", xs: span(400, 600, 101), xName: "Stock price", y: "vega", yName: "Vega", yf: v => nf(v, 2, 2), say: (v, o) => <>If implied volatility drops 5 points, this option loses about <B>{rs(o.vega * 5)}</B>, even with the stock unchanged.</> },
    "implied-volatility": { title: "The same option at different volatilities", x: "iv", xs: span(10, 80, 71), xName: "Implied volatility, %", y: "call", yName: "Call price", yf: v => rs(v), say: (v, o) => <>This call costs <B>{rs(o.call)}</B>. At half the volatility it would cost {rs(option(v.s, v.k, v.d, v.iv / 2).call)}.</> },
    "strike-price": { title: "Price of a call at each strike", x: "k", xs: span(400, 600, 101), xName: "Strike", y: "call", yName: "Call price", yf: v => rs(v), say: (v, o) => <>The ₹{v.k} call costs <B>{rs(o.call)}</B>. Of that, {rs(Math.max(0, v.s - v.k))} is value you could take today and {rs(o.call - Math.max(0, v.s - v.k))} is paid for time.</> },
};
function OptionLab({ slug, mini }) {
    const d = LAB[slug];
    const [v, set] = useState(() => initial(OPT));
    const o = option(v.s, v.k, v.d, v.iv);
    const ys = d.xs.map(x => { const p = { ...v, [d.x]: x }; return option(p.s, p.k, p.d, p.iv)[d.y]; });
    const chart = <XYChart xs={d.xs} lines={[{ name: d.yName, color: S1, v: ys }]} mark={v[d.x]} mini={mini} xName={d.xName} xFmt={x => (d.x === "s" || d.x === "k" ? rs(x, 0) : nf(x, 0))} yFmt={d.yf} marks={d.x === "s" ? [{ x: v.k, label: "Strike" }] : d.x === "k" ? [{ x: v.s, label: "Stock price" }] : []} label={`${d.title}: ${d.yName} by ${d.xName}`} />;
    if (mini) return chart;
    return <Panel title={d.title} sub="Worked out with the Black-Scholes formula and a 6.5% interest rate">{chart}<Sliders params={OPT} vals={v} set={set} /><p className="lt-say">{d.say(v, o)}</p></Panel>;
}

function Diversify() {
    const P = [["n", "Number of stocks", 8, 1, 50, 1], ["c", "How alike they are", 0.3, 0, 0.9, 0.05, v => (v < 0.2 ? "Very different" : v < 0.5 ? "Somewhat alike" : "Much the same")]];
    const [v, set] = useState(() => initial(P));
    const risk = (n) => 35 * Math.sqrt(1 / n + (1 - 1 / n) * v.c);
    const xs = span(1, 50, 50);
    return <Panel title="Risk as you add stocks" sub="Each stock is assumed to have a yearly volatility of 35%"><XYChart xs={xs} lines={[{ name: "Portfolio volatility", color: S1, v: xs.map(risk) }]} mark={v.n} xName="Stocks held" xFmt={x => nf(x, 0)} yFmt={y => `${nf(y, 0)}%`} label="Portfolio volatility by number of stocks" /><Sliders params={P} vals={v} set={set} /><p className="lt-say">With {v.n} {v.n === 1 ? "stock" : "stocks"} the portfolio's volatility is <B>{nf(risk(v.n), 1)}%</B>. {v.c > 0 ? <>However many you add, it will not go below {nf(35 * Math.sqrt(v.c), 1)}%.</> : "Truly unrelated stocks would keep lowering it, but real stocks are never unrelated."}</p></Panel>;
}

function MaxPain() {
    const strikes = span(460, 540, 9), ce = [12, 20, 34, 58, 96, 140, 168, 120, 90], pe = [84, 110, 152, 138, 104, 66, 38, 20, 12];
    const pay = strikes.map(s => strikes.reduce((t, k, i) => t + Math.max(0, s - k) * ce[i] + Math.max(0, k - s) * pe[i], 0));
    const best = pay.indexOf(Math.min(...pay)), top = Math.max(...pay);
    const [at, setAt] = useState(best);
    return (
        <Panel title="Total payout at each closing price" sub="Invented open interest. Choose a strike to see what buyers would collect there.">
            <div style={{ display: "flex", alignItems: "flex-end", gap: 6, height: 170, margin: "20px 20px 0", borderBottom: "1px solid var(--line2)" }}>
                {pay.map((p, i) => <button key={i} type="button" aria-label={`Close at ${strikes[i]}`} aria-pressed={at === i} onPointerEnter={() => setAt(i)} onFocus={() => setAt(i)} onClick={() => setAt(i)} style={{ flex: 1, height: "100%", display: "flex", alignItems: "flex-end" }}><i style={{ width: "100%", height: `${(p / top) * 100}%`, borderRadius: "4px 4px 0 0", background: i === best ? "var(--s2)" : at === i ? "var(--s1)" : "var(--track)" }} /></button>)}
            </div>
            <div style={{ display: "flex", gap: 6, margin: "6px 20px 0", fontSize: 12, color: "var(--mute)" }}>{strikes.map(s => <span key={s} style={{ flex: 1, textAlign: "center" }}>{s}</span>)}</div>
            <p className="lt-say" style={{ paddingTop: 14 }}>If the stock closes at <B>₹{strikes[at]}</B>, option buyers collect <B>{nf(pay[at], 0)}</B> units{at === best ? ". That is the smallest total, so this strike is max pain." : `, against ${nf(pay[best], 0)} at max pain (₹${strikes[best]}).`}</p>
        </Panel>
    );
}

function CandleBuilder() {
    const P = [["o", "Open", 100, 90, 120, 1], ["c", "Close", 110, 90, 120, 1], ["h", "High", 116, 90, 120, 1], ["l", "Low", 95, 90, 120, 1]];
    const [v, set] = useState(() => initial(P));
    const hi = Math.max(v.h, v.o, v.c), lo = Math.min(v.l, v.o, v.c), y = (p) => 14 + (120 - p) * 6.7, up = v.c >= v.o, body = Math.abs(v.c - v.o), rng2 = hi - lo || 1, top = Math.max(v.o, v.c), bot = Math.min(v.o, v.c);
    const c = up ? "var(--pos)" : "var(--neg)";
    const read = body / rng2 < 0.1 ? "The open and close are almost equal, so neither side won. This is a doji."
        : (bot - lo) / rng2 > 0.55 ? "The long lower wick shows sellers pushed the price down and buyers brought it back."
            : (hi - top) / rng2 > 0.55 ? "The long upper wick shows buyers pushed the price up and could not hold it."
                : body / rng2 > 0.8 ? `The body fills nearly the whole range: ${up ? "buyers" : "sellers"} were in charge all day.`
                    : `${up ? "Buyers" : "Sellers"} finished ahead, after some back and forth.`;
    const tag = (p, t, side) => <g key={t}><line x1={side < 0 ? 118 : 182} x2={side < 0 ? 134 : 166} y1={y(p)} y2={y(p)} stroke="var(--line2)" /><text x={side < 0 ? 112 : 188} y={y(p) + 4} textAnchor={side < 0 ? "end" : "start"} style={{ fill: "var(--sub)", fontSize: 13 }}>{t} {p}</text></g>;
    return <Panel title="Build a candle" sub="Move the four prices and read what the shape says"><svg className="lt-svg" height="230" viewBox="0 0 300 230" role="img" aria-label={`Candle: open ${v.o}, high ${hi}, low ${lo}, close ${v.c}`}><line x1="150" x2="150" y1={y(hi)} y2={y(lo)} stroke={c} strokeWidth="2.5" /><rect x="134" width="32" y={y(top)} height={Math.max(2, y(bot) - y(top))} rx="2" fill={c} />{tag(hi, "High", 1)}{tag(lo, "Low", 1)}{tag(v.o, "Open", -1)}{Math.abs(y(v.c) - y(v.o)) > 14 || v.c === v.o ? tag(v.c, "Close", v.c === v.o ? 1 : -1) : tag(v.c, "Close", 1)}</svg><Sliders params={P} vals={v} set={set} /><p className="lt-say"><B>{up ? "Up candle." : "Down candle."}</B> {read}</p></Panel>;
}

/* ── Chart patterns, drawn as a clean outline ─────────────────────────────────
   p: points (x, y from 0 to 100, y upwards); from: index where the pattern has broken out;
   lines: [x1, y1, x2, y2, label]; tags: [x, y, text, anchor] ── */
const UPC = "var(--pos)", DNC = "var(--neg)";
const PATTERN = {
    "head-and-shoulders": [["Top", { p: [[2, 18], [20, 62], [32, 40], [47, 88], [62, 40], [75, 64], [85, 40], [98, 8]], from: 6, dir: -1, lines: [[26, 40, 98, 40, "Neckline"]], tags: [[20, 67, "Left shoulder"], [47, 93, "Head"], [75, 69, "Right shoulder"]] }, "The right shoulder failed to reach the head. The pattern counts only once price closes below the neckline."],
        ["Inverse", { p: [[2, 82], [20, 38], [32, 60], [47, 12], [62, 60], [75, 36], [85, 60], [98, 92]], from: 6, dir: 1, lines: [[26, 60, 98, 60, "Neckline"]], tags: [[20, 30, "Left shoulder"], [47, 4, "Head"], [75, 28, "Right shoulder"]] }, "The same shape upside down, after a fall. A close above the neckline completes it."]],
    "double-top": [["Double top", { p: [[2, 15], [26, 82], [48, 46], [70, 81], [84, 46], [98, 12]], from: 4, dir: -1, lines: [[16, 84, 80, 84, "Resistance"], [40, 46, 98, 46, "Confirmation level"]] }, "Two failures at one price. Nothing is confirmed until the low between them gives way."]],
    "double-bottom": [["Double bottom", { p: [[2, 88], [26, 20], [48, 54], [70, 21], [84, 54], [98, 88]], from: 4, dir: 1, lines: [[16, 17, 80, 17, "Support"], [40, 54, 98, 54, "Confirmation level"]] }, "Sellers failed twice at one price. The rise above the middle high completes it."]],
    wedge: [["Rising wedge", { p: [[2, 14], [14, 48], [24, 34], [38, 62], [48, 51], [60, 72], [68, 64], [76, 77], [84, 66], [98, 28]], from: 8, dir: -1, lines: [[8, 44, 86, 82], [2, 14, 86, 78]] }, "New highs keep coming, but each adds less. The usual break is downwards."],
        ["Falling wedge", { p: [[2, 86], [14, 52], [24, 66], [38, 38], [48, 49], [60, 28], [68, 36], [76, 23], [84, 34], [98, 72]], from: 8, dir: 1, lines: [[2, 86, 86, 22], [8, 56, 86, 18]] }, "Each low is only a little lower. Sellers are tiring, and the usual break is upwards."]],
    "triangle-pattern": [["Ascending", { p: [[2, 20], [18, 70], [32, 36], [46, 70], [58, 49], [68, 70], [76, 60], [82, 70], [98, 96]], from: 7, dir: 1, lines: [[10, 72, 92, 72, "Flat top"], [22, 26, 88, 70, "Rising lows"]] }, "Buyers pay a little more each time. The flat top is usually what gives way."],
        ["Descending", { p: [[2, 80], [18, 30], [32, 64], [46, 30], [58, 51], [68, 30], [76, 40], [82, 30], [98, 4]], from: 7, dir: -1, lines: [[10, 28, 92, 28, "Flat bottom"], [22, 74, 88, 30, "Falling highs"]] }, "Sellers accept a little less each time. The flat bottom is usually what gives way."],
        ["Symmetrical", { p: [[2, 12], [16, 78], [30, 30], [44, 69], [56, 39], [66, 61], [74, 46], [80, 58], [98, 92]], from: 7, dir: 1, lines: [[16, 79, 90, 54], [30, 29, 90, 50]] }, "Neither side is winning. It more often continues the trend that came before."]],
    "flag-pattern": [["Bull flag", { p: [[2, 8], [30, 72], [37, 60], [44, 67], [51, 55], [58, 62], [65, 51], [72, 62], [98, 97]], from: 7, dir: 1, lines: [[30, 73, 72, 61], [37, 59, 72, 49]], tags: [[12, 50, "Pole", "end"], [52, 40, "Flag"]] }, "A steep rise, then a small tidy drift on light volume. Holders are not selling."],
        ["Pennant", { p: [[2, 8], [30, 74], [38, 56], [46, 69], [53, 59], [60, 66], [66, 61], [72, 66], [98, 97]], from: 7, dir: 1, lines: [[30, 75, 74, 64], [38, 55, 74, 62]], tags: [[12, 50, "Pole", "end"], [52, 44, "Pennant"]] }, "The same rest, with lines that close in on each other."]],
    "cup-and-handle": [["Cup and handle", { p: [[2, 30], [10, 74], [18, 52], [28, 32], [38, 24], [48, 26], [58, 42], [68, 73], [74, 62], [80, 58], [86, 74], [98, 97]], from: 10, dir: 1, smooth: true, lines: [[6, 75, 98, 75, "Old high"]], tags: [[40, 12, "Cup"], [78, 47, "Handle"]] }, "A slow change from sellers to buyers, one last shake, then a new high."]],
    "dow-theory": [["Uptrend", { p: [[2, 10], [18, 40], [30, 24], [48, 60], [60, 42], [78, 82], [88, 66], [98, 92]], tags: [[18, 46, "High"], [30, 14, "Low"], [48, 66, "Higher high"], [60, 32, "Higher low"], [78, 88, "Higher high"], [88, 56, "Higher low"]] }, "Every peak and every dip is above the one before."],
        ["The first break", { p: [[2, 20], [18, 54], [30, 38], [48, 84], [62, 58], [76, 76], [88, 46], [98, 30]], from: 5, dir: -1, lines: [[52, 58, 98, 58, "Last higher low"]], tags: [[48, 90, "High"], [76, 82, "Lower high"]] }, "A lower high, and then a fall through the last low. The uptrend is over by definition."]],
    trendline: [["Uptrend line", { p: [[2, 12], [14, 38], [24, 25], [40, 58], [52, 43], [66, 78], [78, 60], [86, 74], [98, 38]], from: 7, dir: -1, lines: [[2, 12, 98, 74, "Trendline"]] }, "Three lows make the line worth believing. The close below it says the pace has changed."]],
    "chart-channel": [["Rising channel", { p: [[2, 14], [14, 44], [26, 27], [40, 62], [52, 42], [66, 79], [78, 58], [92, 95]], lines: [[2, 14, 98, 69, "Buyers step in"], [6, 40, 98, 99]], tags: [[38, 76, "Sellers step in"]] }, "The lines are parallel. The lower one is for buying, the upper one for taking profit."]],
    pullback: [["Healthy pullback", { p: [[2, 8], [16, 30], [22, 24], [46, 80], [54, 70], [60, 74], [70, 55], [78, 64], [98, 96]], from: 6, dir: 1, lines: [[40, 54, 92, 54, "Old breakout level"]], tags: [[62, 86, "Falling volume"]] }, "Price gives back about a third of the rise, rests on an old level, and goes on."],
        ["Reversal", { p: [[2, 8], [20, 44], [46, 84], [56, 58], [64, 66], [74, 36], [82, 44], [98, 10]], from: 3, dir: -1, lines: [[40, 46, 92, 46, "Half of the rise"]] }, "Price gives back more than half on heavy selling. That is not a dip to buy."]],
    consolidation: [["Range, then a move", { p: [[2, 6], [20, 62], [28, 44], [36, 60], [44, 45], [52, 59], [60, 47], [68, 58], [75, 49], [81, 60], [98, 96]], from: 9, dir: 1, lines: [[16, 62, 90, 62, "Top of the range"], [22, 43, 90, 43, "Bottom of the range"]] }, "The swings get smaller as the range goes on. Early buyers are handing over to new ones."]],
    "false-breakout": [["Bull trap", { p: [[2, 30], [14, 62], [26, 38], [40, 62], [52, 40], [64, 60], [72, 78], [80, 55], [98, 14]], from: 6, dir: -1, lines: [[8, 65, 92, 65, "Resistance"]], tags: [[72, 85, "Buyers trapped here"]] }, "Price breaks out, cannot hold, and falls back into the range. Trapped buyers sell and speed up the fall."]],
    "volatility-contraction": [["Three contractions", { p: [[2, 20], [14, 72], [28, 26], [42, 71], [53, 45], [63, 71], [70, 60], [77, 71], [82, 66], [86, 73], [98, 97]], from: 9, dir: 1, lines: [[8, 73, 94, 73, "Buy point"]], tags: [[28, 16, "25%"], [53, 35, "12%"], [70, 50, "5%"]] }, "Each dip is about half the last. When nobody is left to sell, a little buying goes a long way."]],
    "stage-analysis": [["The four stages", { p: [[1, 40], [6, 30], [11, 38], [16, 29], [22, 37], [27, 32], [34, 52], [39, 46], [47, 74], [52, 67], [58, 88], [63, 78], [68, 87], [73, 77], [77, 84], [83, 58], [87, 64], [99, 24]], vlines: [28, 59, 79], tags: [[14, 6, "1  Base"], [43, 6, "2  Rise"], [69, 6, "3  Top"], [90, 6, "4  Fall"]] }, "Own shares in stage 2. Leave in stage 3. Never buy stage 4 because it looks cheap."]],
    "rsi-divergence": [["Bearish", { p: [[2, 58], [22, 84], [44, 66], [66, 95], [80, 72], [98, 56]], from: 3, dir: -1, lines: [[22, 86, 66, 97, "Price: higher high"]], second: [[2, 18], [22, 40], [44, 20], [66, 30], [80, 15], [98, 8]], secondLine: [22, 42, 66, 32, "RSI: lower high"] }, "The second push reached a higher price with less force behind it."],
        ["Bullish", { p: [[2, 92], [22, 66], [44, 82], [66, 55], [80, 74], [98, 94]], from: 3, dir: 1, lines: [[22, 64, 66, 53, "Price: lower low"]], second: [[2, 34], [22, 8], [44, 30], [66, 18], [80, 34], [98, 42]], secondLine: [22, 6, 66, 16, "RSI: higher low"] }, "Price fell further, but with less force. Sellers are running out."]],
    "short-squeeze": [["A squeeze", { p: [[2, 78], [14, 62], [22, 68], [36, 44], [44, 50], [58, 24], [66, 30], [74, 62], [80, 96], [88, 74], [98, 66]], from: 6, dir: 1, tags: [[30, 84, "Shorts build up"], [66, 62, "News", "end"], [84, 50, "Shorts are out", "start"]] }, "Falling price brings in short sellers. One surprise, and they all need to buy at once."]],
};
PATTERN.divergence = PATTERN["rsi-divergence"];
function curve(pts) {        // smooth path through the points
    let d = `M${pts[0][0]} ${pts[0][1]}`;
    for (let i = 0; i < pts.length - 1; i++) { const a = pts[i - 1] || pts[i], b = pts[i], c = pts[i + 1], e = pts[i + 2] || c; d += `C${b[0] + (c[0] - a[0]) / 6} ${b[1] + (c[1] - a[1]) / 6} ${c[0] - (e[0] - b[0]) / 6} ${c[1] - (e[1] - b[1]) / 6} ${c[0]} ${c[1]}`; }
    return d;
}
const poly = (pts) => `M${pts.map(p => p.join(" ")).join("L")}`;
function Tabs({ names, at, set }) { return names.length > 1 ? <div className="lt-tabs" role="group">{names.map((n, i) => <button key={n} type="button" className="lm-btn" aria-pressed={i === at} onClick={() => set(i)}>{n}</button>)}</div> : null; }
function Pattern({ slug }) {
    const list = PATTERN[slug];
    const [k, setK] = useState(0);
    const [ref, w] = useWidth();
    const [, d, say] = list[k], H = 290, X = (x) => 20 + (x / 100) * (w - 40), Y = (y) => 14 + (1 - y / 100) * (H - 28), pt = (q) => q.map(([x, y]) => [X(x), Y(y)]);
    const pts = pt(d.p), draw = d.smooth ? curve : poly, cut = d.from ?? pts.length - 1, col = d.dir === 1 ? UPC : DNC;
    const line = ([x1, y1, x2, y2, t], i) => <g key={i}><line x1={X(x1)} y1={Y(y1)} x2={X(x2)} y2={Y(y2)} stroke="var(--s2)" strokeWidth="1.5" strokeDasharray="5 4" />{t && <text x={X(x1) + (y2 - y1 > 1 && y1 >= 50 ? -6 : 2)} y={Y(y1) + (y1 < 50 && y2 >= y1 ? 17 : -7)} textAnchor={y2 - y1 > 1 && y1 >= 50 ? "end" : "start"} style={{ fill: "var(--sub)" }}>{t}</text>}</g>;
    return (
        <Panel title={list.length > 1 ? "What it looks like" : list[0][0]} sub="A clean outline. Real charts are rougher.">
            <Tabs names={list.map(x => x[0])} at={k} set={setK} />
            <div ref={ref}>
                <svg className="lt-svg" height={H} viewBox={`0 0 ${w || 1} ${H}`} role="img" aria-label={`${list[k][0]}. ${say}`}>{w > 0 && <>
                    {(d.vlines || []).map(x => <line key={x} x1={X(x)} x2={X(x)} y1="10" y2={H - 10} stroke="var(--line2)" strokeDasharray="3 4" />)}
                    {(d.lines || []).map(line)}{d.secondLine && line(d.secondLine, "s")}
                    <path d={draw(pts.slice(0, cut + 1))} fill="none" stroke="var(--ink)" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
                    {d.from != null && <path d={draw(pts.slice(cut))} fill="none" stroke={col} strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />}
                    {d.second && <path d={poly(pt(d.second))} fill="none" stroke="var(--s1)" strokeWidth="2.25" strokeLinejoin="round" />}
                    {(d.tags || []).map(([x, y, t, a]) => <text key={t + x} x={X(x)} y={Y(y)} textAnchor={a || "middle"} style={{ fill: "var(--sub)", fontWeight: 500, fontSize: w < 420 ? 11 : 12.5 }}>{t}</text>)}
                </>}</svg>
            </div>
            <p className="lt-say" style={{ paddingTop: 10 }}>{say}</p>
        </Panel>
    );
}

/* Candle patterns: [open, high, low, close]; the last `mark` candles are the pattern. */
const CANDLES = {
    doji: [["After a rise", [[20, 32, 18, 30], [30, 43, 28, 41], [41, 56, 39, 54], [54, 72, 52, 69], [70, 84, 57, 70.5]], 1, "Buyers and sellers ended level, just when buyers had been winning every day."], ["After a fall", [[82, 84, 68, 70], [70, 72, 56, 58], [58, 60, 42, 45], [45, 47, 28, 31], [30, 44, 17, 30.5]], 1, "Sellers could not finish lower. Wait for the next candle to confirm."]],
    hammer: [["Hammer", [[84, 86, 70, 72], [72, 74, 58, 60], [60, 62, 46, 48], [44, 51, 16, 50], [51, 66, 49, 64]], 1, "Price fell a long way during the day and came all the way back. The next candle confirms it.", 3], ["Hanging man", [[18, 32, 16, 30], [30, 46, 28, 44], [44, 60, 42, 58], [64, 66, 32, 60], [58, 60, 42, 45]], 1, "The same shape after a rise. Sellers showed for the first time that they can move the price.", 3]],
    "shooting-star": [["Shooting star", [[16, 30, 14, 28], [28, 44, 26, 42], [42, 58, 40, 56], [58, 90, 55, 61], [58, 60, 42, 44]], 1, "Buyers pushed far up and lost nearly all of it by the close.", 3]],
    "engulfing-pattern": [["Bullish", [[86, 88, 72, 74], [74, 76, 60, 62], [62, 64, 50, 52], [52, 54, 40, 43], [39, 64, 37, 61]], 2, "The second body covers the first completely. Yesterday's sellers are all losing."], ["Bearish", [[16, 30, 14, 28], [28, 42, 26, 40], [40, 54, 38, 52], [52, 63, 50, 61], [65, 67, 40, 43]], 2, "The second body covers the first completely. Yesterday's buyers are all losing."]],
    "morning-star": [["Morning star", [[88, 90, 76, 78], [78, 80, 64, 66], [66, 68, 36, 39], [34, 40, 27, 32], [37, 64, 35, 61]], 3, "Selling, hesitation, buying. The third candle recovers more than half of the first."], ["Evening star", [[12, 26, 10, 24], [24, 38, 22, 36], [36, 66, 34, 63], [68, 75, 62, 70], [65, 67, 38, 41]], 3, "Buying, hesitation, selling. The third candle gives back more than half of the first."]],
    harami: [["Bullish", [[90, 92, 78, 80], [80, 82, 66, 68], [68, 70, 54, 56], [56, 58, 24, 27], [36, 44, 33, 42]], 2, "A small candle inside a large one. The selling has paused, and that is all we know so far."], ["Bearish", [[10, 24, 8, 22], [22, 36, 20, 34], [34, 46, 32, 44], [44, 76, 42, 73], [64, 67, 57, 59]], 2, "A small candle inside a large one. The buying has paused."]],
    marubozu: [["Up", [[34, 42, 30, 38], [38, 43, 31, 34], [34, 42, 31, 39], [39, 42, 33, 36], [37, 82, 37, 82]], 1, "Opened at the low, closed at the high. Buyers were in charge all day."], ["Down", [[66, 72, 60, 64], [64, 70, 60, 68], [68, 71, 61, 63], [63, 69, 60, 66], [65, 65, 18, 18]], 1, "Opened at the high, closed at the low. Sellers were in charge all day."]],
};
function CandlePattern({ slug }) {
    const list = CANDLES[slug], [k, setK] = useState(0), [, cs, mark, say, at] = list[k];
    const y = (v) => 12 + (100 - v) * 2.1, end = at != null ? at + 1 : cs.length, from = end - mark;
    return (
        <Panel title="What it looks like" sub="The pattern is the shaded part">
            <Tabs names={list.map(x => x[0])} at={k} set={setK} />
            <svg className="lt-svg" height="236" viewBox="0 0 330 236" role="img" aria-label={`${list[k][0]}. ${say}`}>
                <rect x={from * 62 + 13} y="4" width={mark * 62 - 6} height="228" rx="8" fill="var(--accent-soft)" />
                {cs.map(([o, h, l, c], i) => { const x = i * 62 + 41, col = c >= o ? UPC : DNC; return <g key={i} opacity={i >= from && i < end ? 1 : 0.5}><line x1={x} x2={x} y1={y(h)} y2={y(l)} stroke={col} strokeWidth="2.5" /><rect x={x - 14} width="28" y={y(Math.max(o, c))} height={Math.max(2.5, Math.abs(y(o) - y(c)))} rx="2" fill={col} /></g>; })}
            </svg>
            <p className="lt-say" style={{ paddingTop: 10 }}>{say}</p>
        </Panel>
    );
}

/* ── One invented company's accounts. Every line opens its own page. ──────────── [label, amount, slugs, style] */
const ACCOUNTS = {
    pl: ["Profit and loss account", [[["Revenue", 1000, "revenue revenue-recognition", "t"], ["Cost of goods sold", -600, "cost-of-goods-sold"], ["Gross profit", 400, "gross-profit gross-margin", "t"], ["Staff and other costs", -220, "fixed-variable-costs"], ["EBITDA", 180, "ebitda operating-profit ebitda-margin", "t"], ["Depreciation and amortisation", -40, "depreciation amortisation"], ["Other income", 10, "other-income"], ["EBIT", 150, "ebit ebit-margin", "t"], ["Finance cost", -30, "finance-cost"], ["Profit before tax", 120, "pbt pretax-margin exceptional-items", "t"], ["Tax", -30, "effective-tax-rate"], ["Profit after tax", 90, "pat net-margin eps", "t"]]]],
    bs: ["Balance sheet", [[["Fixed assets", 480, ""], ["Capital work in progress", 40, "cwip"], ["Goodwill", 50, "goodwill"], ["Other intangible assets", 30, "intangible-assets"], ["Inventory", 120, "inventory"], ["Trade receivables", 150, "trade-receivables"], ["Cash and equivalents", 90, "cash-equivalents"], ["Other current assets", 40, ""], ["Total assets", 1000, "total-assets", "t"]], [["Share capital", 20, "share-capital"], ["Retained earnings and reserves", 480, "retained-earnings"], ["Minority interest", 20, "minority-interest"], ["Long-term loans", 180, "total-debt"], ["Lease liabilities", 30, "lease-liabilities"], ["Deferred tax", 20, "deferred-tax"], ["Long-term provisions", 20, "provisions"], ["Short-term loans", 70, "total-debt"], ["Trade payables", 110, "trade-payables"], ["Other current liabilities", 50, ""], ["Total equity and liabilities", 1000, "", "t"]]], ["What it owns", "Who paid for it"]],
    cf: ["Cash flow statement", [[["Profit before tax", 120, "pbt"], ["Add back depreciation", 40, "depreciation"], ["Add back interest, less other income", 20, ""], ["Increase in working capital", -25, "working-capital"], ["Tax paid", -30, ""], ["Operating cash flow", 125, "operating-cash-flow", "t"], ["Capital expenditure", -80, "capex"], ["Interest received", 10, "other-income"], ["Investing cash flow", -70, "investing-cash-flow", "t"], ["New loans", 40, ""], ["Loans repaid", -25, ""], ["Interest paid", -30, "finance-cost"], ["Dividends paid", -27, "dividend"], ["Financing cash flow", -42, "financing-cash-flow", "t"], ["Change in cash", 13, "", "t"]]]],
};
const GROUPED = { "current-assets": ["inventory", "trade-receivables", "cash-equivalents", "Other current assets"], "current-liabilities": ["Short-term loans", "trade-payables", "Other current liabilities"], "total-liabilities": ["Long-term loans", "lease-liabilities", "deferred-tax", "provisions", "Short-term loans", "trade-payables", "Other current liabilities"], "shareholders-equity": ["share-capital", "retained-earnings"], "book-value": ["share-capital", "retained-earnings"], "working-capital": ["inventory", "trade-receivables", "cash-equivalents", "Other current assets", "Short-term loans", "trade-payables", "Other current liabilities"], "free-cash-flow": ["operating-cash-flow", "capex"], "total-debt": ["Long-term loans", "Short-term loans"], "net-debt": ["Long-term loans", "Short-term loans", "cash-equivalents"] };
const PLACE = { "working-capital": "bs", "free-cash-flow": "cf", dividend: "", eps: "", "fixed-variable-costs": "", "revenue-recognition": "", goodwill: "bs", "gross-margin": "", "ebitda-margin": "", "net-margin": "", "ebit-margin": "", "pretax-margin": "", "book-value": "", "total-debt": "bs", "net-debt": "bs", depreciation: "pl", "finance-cost": "pl", "other-income": "pl", pbt: "pl" };
const sheetOf = (slug) => { if (slug in PLACE) return PLACE[slug] || null; if (GROUPED[slug]) return "bs"; for (const k of ["pl", "bs", "cf"]) if (ACCOUNTS[k][1].some(c => c.some(r => r[2].split(" ").includes(slug)))) return k; return null; };
function Accounts({ slug, go }) {
    const [name, cols, heads] = ACCOUNTS[sheetOf(slug)], set = GROUPED[slug];
    const on = (r) => (set ? set.includes(r[0]) || r[2].split(" ").some(x => x && set.includes(x)) : r[2].split(" ").includes(slug));
    return (
        <Panel title="Where it sits in the accounts" sub={`${name} of an invented company, in ₹ crore. Choose a line to open its page.`}>
            <div className={`lt-acc${cols.length > 1 ? " two" : ""}`}>
                {cols.map((c, i) => <div key={i}>{heads && <h4>{heads[i]}</h4>}{c.map(r => {
                    const first = r[2].split(" ")[0], act = on(r), link = first && first !== slug;
                    const inner = <><span>{r[0]}</span><b>{r[1] < 0 ? `(${nf(-r[1])})` : nf(r[1])}</b><i style={{ width: `${Math.abs(r[1]) / 10}%` }} /></>;
                    return link ? <button key={r[0]} type="button" className={`lt-ln${r[3] ? " t" : ""}${act ? " on" : ""}`} onClick={() => go({ kind: "term", id: first })}>{inner}</button> : <div key={r[0]} className={`lt-ln${r[3] ? " t" : ""}${act ? " on" : ""}`}>{inner}</div>;
                })}</div>)}
            </div>
        </Panel>
    );
}

/* ── Curves: one line over years, yields or correlation ──────────────────── */
const lakh = (v) => (Math.abs(v) >= 1e7 ? `₹${nf(v / 1e7, 2)} crore` : Math.abs(v) >= 1e5 ? `₹${nf(v / 1e5, 1)} lakh` : rs(v, 0));
const CURVE = {
    compounding: { title: "Watch money grow", params: [["a", "Amount invested", 100000, 10000, 1000000, 10000, lakh], ["r", "Yearly return", 12, 4, 20, 0.5, v => `${v}%`], ["y", "Years", 20, 1, 40, 1]], x: [0, 40, 81], at: "y", f: (x, v) => v.a * (1 + v.r / 100) ** x, xName: "Years", yName: "Value", yf: lakh, say: v => { const t = v.a * (1 + v.r / 100) ** v.y, h = v.a * (1 + v.r / 100) ** (v.y / 2); return <>After {v.y} years you have <B>{lakh(t)}</B>. {nf(((t - h) / (t - v.a)) * 100, 0)}% of the gain came in the second half of the period.</>; } },
    sip: { title: "What a monthly SIP could become", params: [["a", "Each month", 10000, 1000, 100000, 1000, lakh], ["r", "Yearly return", 12, 4, 18, 0.5, v => `${v}%`], ["y", "Years", 20, 1, 35, 1]], x: [0, 35, 71], at: "y", f: (x, v) => { const i = v.r / 1200, n = x * 12; return (v.a * ((1 + i) ** n - 1)) / i * (1 + i); }, xName: "Years", yName: "Value", yf: lakh, extra: ["You put in", (x, v) => v.a * 12 * x], say: v => { const i = v.r / 1200, n = v.y * 12, t = (v.a * ((1 + i) ** n - 1)) / i * (1 + i); return <>You put in {lakh(v.a * n)} and would have about <B>{lakh(t)}</B>. Returns are never this smooth.</>; } },
    inflation: { title: "What ₹1,00,000 will buy", params: [["r", "Inflation", 6, 2, 12, 0.5, v => `${v}%`], ["y", "Years", 15, 1, 30, 1]], x: [0, 30, 61], at: "y", f: (x, v) => 100000 / (1 + v.r / 100) ** x, xName: "Years", yName: "Buying power", yf: lakh, say: v => <>In {v.y} years, ₹1 lakh kept as cash will buy only what <B>{lakh(100000 / (1 + v.r / 100) ** v.y)}</B> buys today.</> },
    correlation: { title: "Two stocks held half and half", sub: "Each has a yearly volatility of 30%", params: [["c", "Correlation", 0.3, -1, 1, 0.05]], x: [-1, 1, 81], at: "c", f: (x) => 30 * Math.sqrt(0.5 + 0.5 * x), xName: "Correlation", yName: "Portfolio volatility", yf: v => `${nf(v, 0)}%`, xf: v => nf(v, 1), say: v => <>At a correlation of {nf(v.c, 2)}, the pair has a volatility of <B>{nf(30 * Math.sqrt(0.5 + 0.5 * v.c), 1)}%</B>, against 30% for either one alone.</> },
    bond: { title: "Bond price as interest rates move", params: [["c", "Coupon", 7, 4, 10, 0.25, v => `${v}%`], ["n", "Years to maturity", 10, 1, 30, 1], ["y", "Market yield", 7, 3, 12, 0.25, v => `${v}%`]], x: [3, 12, 91], at: "y", f: (x, v) => { let p = 0; for (let t = 1; t <= v.n; t++) p += (v.c * 10) / (1 + x / 100) ** t; return p + 1000 / (1 + x / 100) ** v.n; }, xName: "Market yield, %", yName: "Price", yf: v => rs(v, 0), say: (v, f) => <>At a yield of {v.y}% this bond is worth <B>{rs(f(v.y, v), 0)}</B>. If yields rise one point it loses {nf((1 - f(v.y + 1, v) / f(v.y, v)) * 100, 1)}%.</> },
    "risk-of-ruin": { title: "What a losing streak costs", params: [["r", "Risk per trade", 2, 0.5, 15, 0.5, v => `${v}%`], ["n", "Losses in a row", 10, 1, 20, 1]], x: [0, 20, 21], at: "n", f: (x, v) => 100 * (1 - v.r / 100) ** x, xName: "Losses in a row", yName: "Capital left", yf: v => `${nf(v, 0)}%`, say: v => { const l = (1 - v.r / 100) ** v.n; return <>After {v.n} losses you have <B>{nf(l * 100, 0)}%</B> left, and need a gain of {nf((1 / l - 1) * 100, 0)}% to recover.</>; } },
};
CURVE["time-value-of-money"] = { ...CURVE.inflation, title: "₹1,00,000 promised later, in today's money", params: [["r", "Return you could earn", 10, 2, 18, 0.5, v => `${v}%`], ["y", "Years until you get it", 5, 1, 30, 1]], yName: "Worth today", say: v => <>₹1 lakh in {v.y} years is worth <B>{lakh(100000 / (1 + v.r / 100) ** v.y)}</B> today.</> };
CURVE.duration = CURVE.bond;
function Curve({ slug }) {
    const d = CURVE[slug], [v, set] = useState(() => initial(d.params)), xs = span(...d.x);
    const lines = [{ name: d.yName, color: S1, v: xs.map(x => d.f(x, v)) }];
    if (d.extra) lines.push({ name: d.extra[0], color: S2, v: xs.map(x => d.extra[1](x, v)) });
    return <Panel title={d.title} sub={d.sub}><XYChart xs={xs} lines={lines} mark={v[d.at]} xName={d.xName} xFmt={d.xf || (x => nf(x, 1))} yFmt={d.yf} label={d.title} /><Sliders params={d.params} vals={v} set={set} /><p className="lt-say">{d.say(v, d.f)}</p></Panel>;
}

/* ── Calculators ─────────────────────────────────────────────────────────────
   in: [key, label, default]; out: v => number; bands: [upper limit, label, tone], scale: [min, max] */
const G = "var(--pos)", W = "var(--amber)", X = "var(--neg)", N1 = "var(--line2)", N2 = "var(--s1)";
const x1 = v => `${nf(v, 1, 1)}x`, x2 = v => `${nf(v, 2, 2)}x`, pc = v => `${nf(v, 1, 1)}%`, dd = v => `${nf(v, 0)} days`, cr = v => (v == null || !Number.isFinite(v) ? "—" : `${v < 0 ? "−" : ""}₹${nf(Math.abs(v), Math.abs(v) >= 1000 ? 0 : 2)} cr`);
const INF = Infinity;
const ratio = (a, b, k = 100) => (v) => div(v[a] * k, v[b]);
const CRL = (l) => `${l} (₹ cr)`;
const CALC = {
    "trailing-pe": { in: [["p", "Share price (₹)", 225], ["a", "EPS, latest quarter", 2.5], ["b", "EPS, one quarter back", 2.3], ["c", "EPS, two quarters back", 2.2], ["d", "EPS, three quarters back", 2]], out: v => { const e = v.a + v.b + v.c + v.d; return e > 0 ? v.p / e : null; }, f: x1, say: (r, v) => <>EPS for the last four quarters is {rs(v.a + v.b + v.c + v.d)}.</> },
    "forward-pe": { in: [["p", "Share price (₹)", 225], ["e", "EPS, last 12 months (₹)", 9], ["n", "EPS expected, next 12 months (₹)", 11.25]], out: v => (v.n > 0 ? v.p / v.n : null), f: x1, say: (r, v) => (v.e > 0 ? <>Trailing P/E is {nf(v.p / v.e, 1)}. The estimate assumes profit {v.n >= v.e ? "growth" : "falls"} of <B>{nf(Math.abs(v.n / v.e - 1) * 100, 0)}%</B>.</> : null) },
    "normalised-pe": { in: [["p", "Share price (₹)", 480], ["e", "EPS reported (₹)", 80], ["n", "EPS in a typical year (₹)", 30]], out: v => (v.n > 0 ? v.p / v.n : null), f: x1, say: (r, v) => (v.e > 0 ? <>The reported P/E is {nf(v.p / v.e, 1)}. {v.e > v.n ? "Profit is above normal, so the share is dearer than it looks." : "Profit is below normal, so the share is cheaper than it looks."}</> : null) },
    "ev-ebit": { in: [["m", CRL("Market cap"), 2250], ["d", CRL("Total debt"), 250], ["c", CRL("Cash"), 90], ["a", "EBITDA (₹ cr)", 180], ["e", "EBIT (₹ cr)", 150]], out: v => (v.e > 0 ? (v.m + v.d - v.c) / v.e : null), f: x1, say: (r, v) => (v.a > 0 ? <>EV/EBITDA is {nf((v.m + v.d - v.c) / v.a, 1)}. The gap is the cost of wearing out machines.</> : null) },
    "ev-sales": { in: [["m", CRL("Market cap"), 2250], ["d", CRL("Total debt"), 250], ["c", CRL("Cash"), 90], ["s", CRL("Revenue"), 1000], ["g", "EBITDA margin you expect (%)", 18]], out: v => div(v.m + v.d - v.c, v.s), f: x2, say: (r, v) => (v.g > 0 && r ? <>At a margin of {nf(v.g)}%, that equals <B>{nf(r / (v.g / 100), 1)} times EBITDA</B>.</> : null) },
    "price-to-fcf": { in: [["m", CRL("Market cap"), 2250], ["o", CRL("Cash from operations"), 125], ["c", CRL("Capital expenditure"), 80], ["n", CRL("Net profit"), 90]], out: v => (v.o > v.c ? v.m / (v.o - v.c) : null), f: x1, say: (r, v) => (r == null ? "There is no free cash flow, so this ratio cannot be used." : v.n > 0 ? <>The P/E is {nf(v.m / v.n, 1)}.</> : null) },
    "fcf-yield": { in: [["f", CRL("Free cash flow"), 45], ["m", CRL("Market cap"), 2250], ["d", CRL("Dividends paid"), 27]], out: ratio("f", "m"), f: v => `${nf(v, 2, 2)}%`, say: (r, v) => (v.f >= v.d ? "Free cash flow covers the dividend." : "The dividend is larger than free cash flow.") },
    "pegy-ratio": { in: [["p", "P/E ratio", 12], ["g", "Expected profit growth (%)", 7], ["y", "Dividend yield (%)", 5]], out: v => (v.g + v.y > 0 ? v.p / (v.g + v.y) : null), f: v => nf(v, 2, 2), scale: [0, 3], bands: [[1, "Cheap for growth and income", G], [2, "Mostly priced in", W], [INF, "Expensive", X]], say: (r, v) => (v.g > 0 ? <>Without the dividend, PEG is {nf(v.p / v.g, 2)}.</> : null) },
    "price-to-tangible-book": { in: [["m", CRL("Market cap"), 2250], ["e", CRL("Shareholders' equity"), 500], ["g", CRL("Goodwill and intangibles"), 80]], out: v => (v.e > v.g ? v.m / (v.e - v.g) : null), f: x1, say: (r, v) => (v.e > 0 ? <>Ordinary P/B is {nf(v.m / v.e, 1)}.</> : null) },
    "price-to-cash-flow": { in: [["m", CRL("Market cap"), 2250], ["o", CRL("Cash from operations"), 125], ["n", CRL("Net profit"), 90]], out: v => (v.o > 0 ? v.m / v.o : null), f: x1, say: (r, v) => (v.n > 0 ? (v.o >= v.n ? "Cash is running ahead of profit, which is healthy." : "Cash is running behind profit. Find out why.") : null) },
    "reverse-dcf": { in: [["m", CRL("Market cap"), 2250], ["c", CRL("Free cash flow"), 45], ["t", "Growth after 10 years (%)", 5], ["r", "Discount rate (%)", 12]], label: "Growth the price assumes, for 10 years", out: v => { if (!(v.r > v.t && v.c > 0 && v.m > 0)) return null; const val = g => CALC["intrinsic-value"].out({ c: v.c, g, t: v.t, r: v.r }); let lo = -50, hi = 100; if (val(hi) < v.m || val(lo) > v.m) return null; for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (val(m) < v.m) lo = m; else hi = m; } return lo; }, f: v => `${nf(v, 1, 1)}% a year`, say: () => "Compare this with what the company has managed over the last ten years." },
    "terminal-value": { in: [["c", "Final year cash flow (₹ cr)", 100], ["g", "Growth for ever (%)", 5], ["r", "Discount rate (%)", 12]], out: v => (v.r > v.g ? (v.c * (1 + v.g / 100)) / ((v.r - v.g) / 100) : null), f: cr, say: (r, v) => { if (r == null) return "Growth must be lower than the discount rate."; const u = CALC["terminal-value"].out({ ...v, g: v.g + 0.5 }); return u ? <>Add half a point of growth and it rises {nf((u / r - 1) * 100, 0)}%.</> : null; } },
    "margin-of-safety": { in: [["v", "Your estimate of value (₹)", 400], ["p", "Share price (₹)", 280]], out: v => div((v.v - v.p) * 100, v.v), f: pc, scale: [-20, 60], bands: [[0, "You are paying more than it is worth", X], [20, "Little room for error", W], [INF, "Room to be wrong", G]], say: (r, v) => (r > 0 && v.p > 0 ? <>If you are right, the share could rise {nf((v.v / v.p - 1) * 100, 0)}%.</> : null) },
    "holding-company-discount": { in: [["h", CRL("Value of what it owns"), 10000], ["d", CRL("Its own net debt"), 0], ["m", CRL("Its market cap"), 4500]], out: v => div((v.h - v.d - v.m) * 100, v.h - v.d), f: pc },
    "sum-of-the-parts": { in: [["a", CRL("Business one"), 2000], ["b", CRL("Business two"), 1500], ["c", CRL("Listed stake"), 800], ["h", "Discount on the stake (%)", 20], ["d", CRL("Net debt"), 600], ["m", CRL("Market cap today"), 2800]], out: v => v.a + v.b + v.c * (1 - v.h / 100) - v.d, f: cr, label: "Sum of the parts", say: (r, v) => (r > 0 ? <>The market price is {nf(Math.abs(1 - v.m / r) * 100, 0)}% {v.m < r ? "below" : "above"} that.</> : null) },
    "dividend-discount-model": { in: [["d", "Next year's dividend (₹)", 10], ["r", "Return you want (%)", 12], ["g", "Dividend growth (%)", 7]], out: v => (v.r > v.g ? v.d / ((v.r - v.g) / 100) : null), f: rs, label: "Value of the share", say: (r) => (r == null ? "The return you want must be higher than the growth rate." : "Move growth by one point and see how far the answer jumps.") },
    "graham-number": { in: [["e", "EPS (₹)", 9], ["b", "Book value per share (₹)", 50], ["p", "Share price (₹)", 225]], out: v => (v.e > 0 && v.b > 0 ? Math.sqrt(22.5 * v.e * v.b) : null), f: rs, say: (r, v) => (r == null ? "It needs positive earnings and book value." : v.p <= r ? "The price passes this test." : <>The price is {nf((v.p / r - 1) * 100, 0)}% above it.</>) },
    "cost-of-equity": { in: [["f", "Risk-free rate (%)", 7], ["b", "Beta", 1.2], ["p", "Equity risk premium (%)", 5.5]], out: v => v.f + v.b * v.p, f: pc, say: () => "ROE needs to be above this for shareholders to gain from growth." },
    wacc: { in: [["e", CRL("Market value of equity"), 2250], ["d", CRL("Debt"), 250], ["k", "Cost of equity (%)", 13.6], ["i", "Interest rate (%)", 9], ["t", "Tax rate (%)", 25]], out: v => (v.e + v.d > 0 ? (v.e * v.k + v.d * v.i * (1 - v.t / 100)) / (v.e + v.d) : null), f: pc, say: (r, v) => <>After tax, debt costs {nf(v.i * (1 - v.t / 100), 1)}%.</> },
    "replacement-cost": { in: [["e", CRL("Enterprise value"), 6000], ["c", "Capacity (million tonnes)", 10], ["n", "Cost of a new plant (₹ per tonne)", 8000]], out: v => div(v.e * 10, v.c), f: v => `₹${nf(v, 0)} per tonne`, label: "What the market pays", say: (r, v) => (v.n > 0 && r ? <>That is {nf(Math.abs(1 - r / v.n) * 100, 0)}% {r < v.n ? "below" : "above"} the cost of building new.</> : null) },
    "dividend-payout-ratio": { in: [["d", CRL("Dividends"), 27], ["n", CRL("Net profit"), 90], ["f", CRL("Free cash flow"), 45]], out: v => (v.n > 0 ? (v.d / v.n) * 100 : null), f: pc, scale: [0, 120], bands: [[20, "Keeps most of its profit", N1], [60, "Balanced", N2], [90, "Generous", N1], [INF, "Little room if profit falls", X]], say: (r, v) => (v.f > 0 ? <>It takes {nf((v.d / v.f) * 100, 0)}% of free cash flow.</> : "Free cash flow does not cover it.") },
    "ebit-margin": { in: [["r", CRL("Revenue"), 1000], ["e", CRL("EBIT"), 150], ["a", "EBITDA (₹ cr)", 180]], out: ratio("e", "r"), f: pc, say: (r, v) => (v.r ? <>Depreciation, less other income, takes {nf(((v.a - v.e) / v.r) * 100, 1)} points off the EBITDA margin.</> : null) },
    "pretax-margin": { in: [["r", CRL("Revenue"), 1000], ["p", CRL("Profit before tax"), 120]], out: ratio("p", "r"), f: pc },
    "contribution-margin": { in: [["p", "Price per unit (₹)", 50], ["c", "Variable cost per unit (₹)", 30], ["f", "Fixed costs a month (₹)", 1000000]], out: v => div((v.p - v.c) * 100, v.p), f: pc, say: (r, v) => (v.p > v.c ? <>It must sell <B>{nf(Math.ceil(v.f / (v.p - v.c)), 0)} units</B> a month to break even.</> : "Each sale loses money, so selling more makes it worse.") },
    "cash-flow-margin": { in: [["o", CRL("Cash from operations"), 125], ["r", CRL("Revenue"), 1000], ["n", CRL("Net profit"), 90]], out: ratio("o", "r"), f: pc, say: (r, v) => <>Net margin is {nf(div(v.n * 100, v.r), 1)}%.</> },
    "fcf-margin": { in: [["o", CRL("Cash from operations"), 125], ["c", CRL("Capital expenditure"), 80], ["r", CRL("Revenue"), 1000]], out: v => div((v.o - v.c) * 100, v.r), f: pc },
    "ebitda-growth": { in: [["a", "EBITDA a year ago (₹ cr)", 150], ["b", "EBITDA now (₹ cr)", 180], ["c", "Revenue a year ago (₹ cr)", 909], ["d", "Revenue now (₹ cr)", 1000]], out: v => (v.a > 0 ? (v.b / v.a - 1) * 100 : null), f: pc, say: (r, v) => (v.c > 0 && v.d > 0 ? <>Sales grew {nf((v.d / v.c - 1) * 100, 1)}%. The margin went from {nf((v.a / v.c) * 100, 1)}% to {nf((v.b / v.d) * 100, 1)}%.</> : null) },
    "eps-growth": { in: [["a", "EPS at the start (₹)", 4.5], ["b", "EPS now (₹)", 9], ["y", "Years", 5]], out: v => (v.a > 0 && v.b > 0 && v.y > 0 ? ((v.b / v.a) ** (1 / v.y) - 1) * 100 : null), f: v => `${nf(v, 1, 1)}% a year`, say: (r) => (r == null ? "Growth has no meaning when it starts from zero or a loss." : null) },
    "sustainable-growth": { in: [["r", "ROE (%)", 18], ["p", "Payout ratio (%)", 30]], out: v => v.r * (1 - v.p / 100), f: v => `${nf(v, 1, 1)}% a year`, say: () => "Growing faster than this needs new shares or more debt." },
    roic: { in: [["b", CRL("EBIT"), 150], ["t", "Tax rate (%)", 25], ["e", "Equity and minority interest (₹ cr)", 520], ["d", CRL("Debt"), 250], ["c", CRL("Cash"), 90], ["w", "WACC (%)", 12.9]], out: v => (v.e + v.d - v.c > 0 ? (v.b * (100 - v.t)) / (v.e + v.d - v.c) : null), f: pc, say: (r, v) => (r == null ? null : r > v.w ? <>It earns {nf(r - v.w, 1)} points more than its capital costs. Growth adds value.</> : <>It earns {nf(v.w - r, 1)} points less than its capital costs. Growth destroys value.</>) },
    "roic-vs-wacc": { in: [["r", "ROIC (%)", 16.5], ["w", "WACC (%)", 12.9], ["c", CRL("Invested capital"), 680]], out: v => ((v.r - v.w) / 100) * v.c, f: cr, label: "Economic profit for the year", say: r => (r > 0 ? "Each rupee reinvested becomes worth more than a rupee." : "Each rupee reinvested becomes worth less than a rupee.") },
    "incremental-roce": { in: [["a", "EBIT then (₹ cr)", 110], ["b", "EBIT now (₹ cr)", 150], ["c", "Capital employed then (₹ cr)", 500], ["d", "Capital employed now (₹ cr)", 750]], out: v => div((v.b - v.a) * 100, v.d - v.c), f: pc, say: (r, v) => <>ROCE went from {nf(div(v.a * 100, v.c), 1)}% to {nf(div(v.b * 100, v.d), 1)}%.</> },
    "dupont-analysis": { in: [["n", CRL("Net profit"), 90], ["r", CRL("Revenue"), 1000], ["a", CRL("Total assets"), 1000], ["e", CRL("Shareholders' equity"), 500]], out: v => (v.e > 0 ? (v.n / v.e) * 100 : null), f: pc, label: "ROE", say: (r, v) => <><B>{nf(div(v.n * 100, v.r), 1)}%</B> margin × <B>{nf(div(v.r, v.a), 2)}</B> asset turnover × <B>{nf(div(v.a, v.e), 2)}</B> leverage. Without any leverage it would be {nf(div(v.n * 100, v.a), 1)}%.</> },
    "earnings-quality": { in: [["o", "Operating cash flow, 5 years (₹ cr)", 430], ["n", "Net profit, 5 years (₹ cr)", 400]], out: v => (v.n > 0 ? v.o / v.n : null), f: x2, label: "Cash for each ₹1 of profit", scale: [0, 1.5], bands: [[0.5, "A serious warning", X], [0.8, "Ask questions", W], [INF, "Backed by cash", G]] },
    "fixed-variable-costs": { in: [["s", CRL("Sales"), 100], ["f", CRL("Fixed costs"), 60], ["v", CRL("Variable costs"), 30], ["c", "Change in sales (%)", -10]], out: v => v.s * (1 + v.c / 100) - v.f - v.v * (1 + v.c / 100), f: cr, label: "Profit after the change", say: (r, v) => { const b = v.s - v.f - v.v; return b > 0 ? <>Profit was {cr(b)}, so it {r >= b ? "rises" : "falls"} by {nf(Math.abs(r / b - 1) * 100, 0)}%.</> : null; } },
    "net-debt": { in: [["l", CRL("Long-term loans"), 180], ["s", CRL("Short-term loans"), 70], ["c", CRL("Cash and liquid investments"), 90]], out: v => v.l + v.s - v.c, f: cr, say: r => (r < 0 ? "The company is net cash." : null) },
    "debt-to-assets": { in: [["d", CRL("Total debt"), 250], ["a", CRL("Total assets"), 1000]], out: ratio("d", "a"), f: pc, scale: [0, 80], bands: [[20, "Lightly borrowed", G], [40, "Moderate", N1], [50, "High", W], [INF, "Lenders own more than shareholders", X]] },
    "long-term-debt-to-equity": { in: [["l", CRL("Long-term loans"), 180], ["s", CRL("Short-term loans"), 70], ["e", CRL("Shareholders' equity"), 500]], out: v => (v.e > 0 ? v.l / v.e : null), f: x2, scale: [0, 2], bands: [[0.3, "Conservative", G], [1, "Moderate", W], [INF, "High", X]], say: (r, v) => (v.e > 0 ? <>With short-term loans it is {nf((v.l + v.s) / v.e, 2)}.</> : null) },
    "equity-multiplier": { in: [["a", CRL("Total assets"), 1000], ["e", CRL("Shareholders' equity"), 500]], out: v => (v.e > 0 ? v.a / v.e : null), f: x1, say: r => (r > 1 ? <>A {nf(100 / r, 0)}% fall in the value of its assets would wipe out the owners.</> : null) },
    dscr: { in: [["e", "EBITDA (₹ cr)", 180], ["i", CRL("Interest"), 30], ["p", CRL("Loans due this year"), 25]], out: v => (v.i + v.p > 0 ? v.e / (v.i + v.p) : null), f: x2, scale: [0, 4], bands: [[1, "Cannot pay from its own cash", X], [1.25, "Tight", W], [INF, "Covered", G]], say: (r, v) => (v.i > 0 ? <>On interest alone, EBITDA covers {nf(v.e / v.i, 1)} times.</> : null) },
    "fixed-charge-coverage": { in: [["e", CRL("EBIT"), 150], ["l", CRL("Lease payments"), 10], ["i", CRL("Interest"), 30]], out: v => (v.i + v.l > 0 ? (v.e + v.l) / (v.i + v.l) : null), f: x1, scale: [0, 6], bands: [[1.25, "Little room", X], [2, "Watch closely", W], [INF, "Comfortable", G]] },
    "cash-ratio": { in: [["c", CRL("Cash and short-term investments"), 90], ["l", CRL("Current liabilities"), 230]], out: ratio("c", "l", 1), f: x2, scale: [0, 1.2], bands: [[0.2, "Depends on collections or bank limits", W], [0.5, "Normal", N2], [INF, "Strong", G]] },
    "operating-cash-flow-ratio": { in: [["o", CRL("Cash from operations"), 125], ["l", CRL("Current liabilities"), 230]], out: ratio("o", "l", 1), f: x2, scale: [0, 1], bands: [[0.2, "Weak", X], [0.5, "Ordinary", N1], [INF, "Strong", G]] },
    "defensive-interval": { in: [["c", CRL("Cash and short-term investments"), 90], ["r", CRL("Receivables"), 150], ["e", "Yearly running costs (₹ cr)", 820]], out: v => div((v.c + v.r) * 365, v.e), f: dd, say: (r, v) => <>On cash alone it would last {nf(div(v.c * 365, v.e), 0)} days.</> },
    "altman-z-score": { in: [["w", CRL("Working capital"), 170], ["r", CRL("Retained earnings"), 480], ["e", CRL("EBIT"), 150], ["m", CRL("Market cap"), 2250], ["l", CRL("Total liabilities"), 480], ["s", CRL("Sales"), 1000], ["a", CRL("Total assets"), 1000]], out: v => (v.a > 0 && v.l > 0 ? (1.2 * v.w + 1.4 * v.r + 3.3 * v.e + v.s) / v.a + (0.6 * v.m) / v.l : null), f: v => nf(v, 2, 2), scale: [0, 6], bands: [[1.8, "Distress zone", X], [3, "Grey zone", W], [INF, "Safe zone", G]] },
    "payable-days": { in: [["p", CRL("Trade payables"), 110], ["c", CRL("Cost of goods sold"), 600]], out: v => div(v.p * 365, v.c), f: dd },
    "inventory-turnover": { in: [["c", CRL("Cost of goods sold"), 600], ["i", CRL("Average inventory"), 120]], out: ratio("c", "i", 1), f: v => `${nf(v, 1, 1)} times a year`, say: r => (r ? <>Each round takes about {nf(365 / r, 0)} days.</> : null) },
    "receivables-turnover": { in: [["s", CRL("Revenue"), 1000], ["r", CRL("Average receivables"), 150]], out: ratio("s", "r", 1), f: v => `${nf(v, 1, 1)} times a year`, say: r => (r ? <>Customers take about {nf(365 / r, 0)} days to pay.</> : null) },
    "payables-turnover": { in: [["c", CRL("Cost of goods sold"), 600], ["p", CRL("Average payables"), 110]], out: ratio("c", "p", 1), f: v => `${nf(v, 1, 1)} times a year`, say: r => (r ? <>Suppliers wait about {nf(365 / r, 0)} days.</> : null) },
    "working-capital-turnover": { in: [["s", CRL("Revenue"), 1000], ["w", CRL("Working capital"), 170]], out: v => (v.w > 0 ? v.s / v.w : null), f: x1, say: r => (r == null ? "With zero or negative working capital the ratio has no meaning." : <>Each extra ₹100 of sales needs about ₹{nf(100 / r, 0)} of working capital.</>) },
    "diluted-eps": { in: [["n", CRL("Net profit"), 90], ["s", "Shares today (cr)", 10], ["x", "Shares that could be created (cr)", 0.5]], out: v => div(v.n, v.s + v.x), f: rs, say: (r, v) => (v.s > 0 ? <>Basic EPS is {rs(v.n / v.s)}. Your share of profit would shrink by {nf((v.x / (v.s + v.x)) * 100, 1)}%.</> : null) },
    "equity-dilution": { in: [["y", "Shares you own", 1000], ["s", "Shares today", 100000], ["n", "New shares issued to others", 25000]], out: v => div(v.y * 100, v.s + v.n), f: v => `${nf(v, 2, 2)}%`, label: "You will own", say: (r, v) => (v.s > 0 ? <>You own {nf((v.y / v.s) * 100, 2)}% now. Profit must grow {nf((v.n / v.s) * 100, 0)}% for EPS to stay level.</> : null) },
    "accrual-accounting": { in: [["n", CRL("Net profit"), 90], ["o", CRL("Cash from operations"), 125], ["a", CRL("Total assets"), 1000]], out: v => div((v.n - v.o) * 100, v.a), f: pc, label: "Accruals ratio", scale: [-15, 20], bands: [[0, "Cash is ahead of profit", G], [10, "Normal", N1], [INF, "Much of the profit is only on paper", X]] },
    capex: { in: [["c", CRL("Capex"), 80], ["d", CRL("Depreciation"), 40], ["o", CRL("Cash from operations"), 125]], out: ratio("c", "d", 1), f: x1, label: "Capex to depreciation", say: (r, v) => (v.o > 0 ? <>Capex takes {nf((v.c / v.o) * 100, 0)}% of operating cash flow.</> : null) },
    "retained-earnings": { in: [["o", CRL("Opening balance"), 417], ["p", CRL("Profit for the year"), 90], ["d", CRL("Dividends"), 27]], out: v => v.o + v.p - v.d, f: cr, label: "Closing balance" },
    "option-premium": { in: [["s", "Stock price (₹)", 520], ["k", "Call strike (₹)", 500], ["p", "Premium (₹)", 32]], out: v => v.p - Math.max(v.s - v.k, 0), f: rs, label: "Time value", say: (r, v) => <>Intrinsic value is {rs(Math.max(v.s - v.k, 0))}. {r < 0 ? "A premium below intrinsic value is not realistic." : <>If nothing moves, {rs(r)} is what you lose by expiry.</>}</> },
    "lot-size": { in: [["l", "Lot size", 500], ["p", "Price (₹)", 1600], ["m", "Price move (%)", 1]], out: v => v.l * v.p, f: v => rs(v, 0), label: "Contract value", say: (r, v) => <>A {nf(v.m)}% move is worth <B>{rs((r * v.m) / 100, 0)}</B>.</> },
    rollover: { in: [["a", "This month's future (₹)", 1000], ["b", "Next month's future (₹)", 1007]], out: v => div((v.b - v.a) * 100, v.a), f: v => `${nf(v, 2, 2)}%`, label: "Cost of rolling a long position" },
    "mark-to-market": { in: [["y", "Yesterday's settlement (₹)", 1000], ["t", "Today's settlement (₹)", 985], ["l", "Lot size", 500]], out: v => (v.t - v.y) * v.l, f: v => rs(v, 0), label: "Added to your account today" },
    hedging: { in: [["p", "Portfolio value (₹)", 3000000], ["b", "Portfolio beta", 1.2], ["i", "Index level", 24000], ["l", "Index lot size", 75]], out: v => div(v.p * v.b, v.i * v.l), f: v => `${nf(v, 1)} lots`, label: "Index futures to sell", say: (r, v) => <>One contract is worth {lakh(v.i * v.l)}. Round to a whole number, and check the current lot size.</> },
    leverage: { in: [["m", "Your money (₹)", 100000], ["p", "Position (₹)", 500000], ["c", "Price change (%)", -10]], out: v => div((v.p * v.c) / 100 * 100, v.m), f: pc, label: "Gain or loss on your money", say: (r, v) => <>You are using {nf(div(v.p, v.m), 1)} times leverage. That is {rs((v.p * v.c) / 100, 0)}.</> },
    "put-call-parity": { in: [["s", "Stock price (₹)", 500], ["k", "Strike (₹)", 500], ["d", "Days to expiry", 30], ["r", "Interest rate (%)", 6.5], ["c", "Call price (₹)", 15]], out: v => v.c - v.s + v.k / (1 + v.r / 100) ** (v.d / 365), f: rs, label: "What the put should cost" },
    "cash-futures-arbitrage": { in: [["s", "Share price (₹)", 1000], ["f", "Futures price (₹)", 1007], ["d", "Days to expiry", 30], ["c", "Costs, both ways (₹)", 1.5]], out: v => (v.s > 0 && v.d > 0 ? (((v.f - v.s - v.c) / v.s) * 36500) / v.d : null), f: v => `${nf(v, 1, 1)}% a year`, label: "Return after costs" },
    "iv-rank": { in: [["n", "IV today (%)", 30], ["l", "Lowest in a year (%)", 20], ["h", "Highest in a year (%)", 60]], out: v => div((v.n - v.l) * 100, v.h - v.l), f: v => nf(v, 0), scale: [0, 100], bands: [[25, "Options are cheap for this stock", N2], [75, "Ordinary", N1], [INF, "Options are dear for this stock", N2]] },
    "absolute-return": { in: [["b", "Cost (₹)", 200], ["s", "Value now (₹)", 260], ["d", "Dividends received (₹)", 6], ["y", "Years held", 4]], out: v => div((v.s + v.d - v.b) * 100, v.b), f: pc, say: (r, v) => (r > -100 && v.y > 0 ? <>That is {nf(((1 + r / 100) ** (1 / v.y) - 1) * 100, 1)}% a year.</> : null) },
    "real-return": { in: [["r", "Return (%)", 12], ["t", "Tax on the gain (%)", 12.5], ["i", "Inflation (%)", 6]], out: v => ((1 + (v.r * (1 - v.t / 100)) / 100) / (1 + v.i / 100) - 1) * 100, f: pc, label: "Real return after tax" },
    "rule-of-72": { in: [["r", "Yearly return (%)", 12]], out: v => (v.r > 0 ? 72 / v.r : null), f: v => `${nf(v, 1, 1)} years`, label: "Time to double", say: (r, v) => (r ? <>The exact answer is {nf(Math.log(2) / Math.log(1 + v.r / 100), 1)} years.</> : null) },
    "sortino-ratio": { in: [["r", "Yearly return (%)", 15], ["f", "Risk-free rate (%)", 6.5], ["d", "Downside deviation (%)", 8], ["s", "Standard deviation (%)", 14]], out: v => (v.d > 0 ? (v.r - v.f) / v.d : null), f: v => nf(v, 2, 2), say: (r, v) => (v.s > 0 ? <>The Sharpe ratio is {nf((v.r - v.f) / v.s, 2)}.</> : null) },
    "calmar-ratio": { in: [["r", "Yearly return (%)", 18], ["d", "Maximum drawdown (%)", 15]], out: ratio("r", "d", 1), f: v => nf(v, 2, 2), scale: [0, 2], bands: [[0.5, "Painful for what it pays", X], [1, "Reasonable", W], [INF, "Good", G]] },
    "treynor-ratio": { in: [["r", "Fund return (%)", 16], ["f", "Risk-free rate (%)", 6.5], ["b", "Beta", 1.2], ["m", "Market return (%)", 12]], out: v => (v.b > 0 ? (v.r - v.f) / v.b : null), f: v => nf(v, 1, 1), say: (r, v) => <>The market scores {nf(v.m - v.f, 1)}.</> },
    "information-ratio": { in: [["r", "Fund return (%)", 15], ["b", "Benchmark return (%)", 12], ["t", "Tracking error (%)", 5]], out: v => (v.t > 0 ? (v.r - v.b) / v.t : null), f: v => nf(v, 2, 2) },
    "value-at-risk": { in: [["p", "Portfolio value (₹)", 2000000], ["s", "Typical daily move (%)", 1.2]], out: v => v.p * (v.s / 100) * 1.65, f: v => rs(v, 0), label: "One-day VaR at 95%", say: r => <>About one day in twenty could be worse than this. For a 10-day period, allow about {rs(r * Math.sqrt(10), 0)}.</> },
    "win-rate": { in: [["w", "Win rate (%)", 40], ["a", "Average win (₹)", 3000], ["l", "Average loss (₹)", 1000]], out: v => v.w * v.a - (100 - v.w) * v.l, f: v => rs(v, 0), label: "Result over 100 trades", say: (r, v) => (v.a + v.l > 0 ? <>With these sizes you need to win {nf((v.l / (v.a + v.l)) * 100, 0)}% of the time to break even.</> : null) },
    "profit-factor": { in: [["w", "Total won (₹)", 240000], ["l", "Total lost (₹)", 150000]], out: ratio("w", "l", 1), f: v => nf(v, 2, 2), scale: [0, 3], bands: [[1, "Losing", X], [1.3, "Too thin once costs are counted", W], [INF, "Profitable", G]] },
    "kelly-criterion": { in: [["w", "Win rate (%)", 45], ["a", "Average win (₹)", 2000], ["l", "Average loss (₹)", 1000]], out: v => (v.a > 0 && v.l > 0 ? v.w - (100 - v.w) / (v.a / v.l) : null), f: pc, label: "Full Kelly", say: r => (r == null ? null : r <= 0 ? "There is no edge here. Do not trade it." : <>A quarter of it is {nf(r / 4, 1)}%, and even that is bold.</>) },
    slippage: { in: [["p", "Price expected (₹)", 250], ["s", "Slippage each way (₹)", 0.5], ["n", "Trades a year", 100]], out: v => div(v.s * 2 * v.n * 100, v.p), f: pc, label: "Yearly cost, as a share of one position" },
    "averaging-down": { in: [["a", "First purchase, shares", 100], ["p", "At price (₹)", 200], ["b", "Second purchase, shares", 100], ["q", "At price (₹)", 120]], out: v => div(v.a * v.p + v.b * v.q, v.a + v.b), f: rs, label: "New average price", say: (r, v) => (r && v.q > 0 ? <>Price must rise {nf((r / v.q - 1) * 100, 0)}% from the second purchase to break even. You now have {rs(v.a * v.p + v.b * v.q, 0)} in it.</> : null) },
    nav: { in: [["m", "Money invested (₹)", 10000], ["a", "NAV of fund A (₹)", 10], ["b", "NAV of fund B (₹)", 500], ["g", "Both gain (%)", 10]], out: v => v.m * (1 + v.g / 100), f: v => rs(v, 0), label: "Value in either fund", say: (r, v) => <>You would hold {nf(div(v.m, v.a), 0)} units of A or {nf(div(v.m, v.b), 0)} of B. The result is the same.</> },
    "expense-ratio": { in: [["a", "Invested (₹)", 1000000], ["r", "Return before costs (%)", 12], ["x", "Lower fee (%)", 0.2], ["y", "Higher fee (%)", 1.5], ["n", "Years", 20]], out: v => v.a * ((1 + (v.r - v.x) / 100) ** v.n - (1 + (v.r - v.y) / 100) ** v.n), f: lakh, label: "What the higher fee costs you", say: (r, v) => <>You would end with {lakh(v.a * (1 + (v.r - v.x) / 100) ** v.n)} or {lakh(v.a * (1 + (v.r - v.y) / 100) ** v.n)}.</> },
    etf: { in: [["p", "Market price (₹)", 256], ["n", "Live value, iNAV (₹)", 250]], out: v => div((v.p - v.n) * 100, v.n), f: v => `${nf(v, 2, 2)}%`, label: "Premium over its real value" },
    "asset-allocation": { in: [["a", "Shares (%)", 60], ["b", "Bonds (%)", 30], ["c", "Gold (%)", 10], ["d", "If shares fall by (%)", 50]], out: v => (v.a * 12 + v.b * 7 + v.c * 8) / 100, f: pc, label: "Return to expect", say: (r, v) => <>{v.a + v.b + v.c !== 100 ? `These add up to ${nf(v.a + v.b + v.c)}%, not 100%. ` : ""}In that fall, the whole portfolio would lose about <B>{nf((v.a * v.d) / 100, 0)}%</B>. Assumes 12% from shares, 7% from bonds and 8% from gold.</> },
    rebalancing: { in: [["s", "Shares now (₹)", 720000], ["b", "Bonds now (₹)", 280000], ["t", "Shares in your plan (%)", 60]], out: v => v.s - ((v.s + v.b) * v.t) / 100, f: v => rs(Math.abs(v), 0), label: "Amount to move", say: r => (r > 0 ? "From shares to bonds." : r < 0 ? "From bonds to shares." : "You are on plan.") },
    "bond-yield": { in: [["f", "Face value (₹)", 1000], ["c", "Yearly coupon (₹)", 70], ["p", "Market price (₹)", 950], ["y", "Years left", 5]], out: v => { const n = Math.min(60, Math.round(v.y)); if (!(v.p > 0 && n > 0)) return null; const px = r => { let s = 0; for (let i = 1; i <= n; i++) s += v.c / (1 + r) ** i; return s + v.f / (1 + r) ** n; }; let lo = -0.5, hi = 2; for (let i = 0; i < 80; i++) { const m = (lo + hi) / 2; if (px(m) > v.p) lo = m; else hi = m; } return lo * 100; }, f: v => `${nf(v, 2, 2)}%`, label: "Yield to maturity", say: (r, v) => (v.p > 0 ? <>Current yield is {nf((v.c / v.p) * 100, 2)}%.</> : null) },
    "growth-investing": { in: [["p", "P/E today", 60], ["g", "Profit growth a year (%)", 20], ["y", "Years", 3], ["q", "P/E at the end", 30]], out: v => (v.p > 0 && v.y > 0 ? (((1 + v.g / 100) ** v.y * v.q / v.p) ** (1 / v.y) - 1) * 100 : null), f: v => `${nf(v, 1, 1)}% a year`, label: "Your return", say: (r, v) => <>Profit grows {nf(((1 + v.g / 100) ** v.y - 1) * 100, 0)}% in total. The change in P/E does the rest.</> },
    "market-breadth": { in: [["a", "Shares that rose", 900], ["d", "Shares that fell", 1800]], out: ratio("a", "d", 1), f: v => nf(v, 2, 2), scale: [0, 3], bands: [[0.5, "Broad weakness", X], [2, "Mixed", N1], [INF, "Broad strength", G]] },
    "merger-acquisition": { in: [["h", "Shares you hold", 100], ["a", "New shares", 3], ["b", "For every", 5], ["p", "Buyer's share price (₹)", 500]], out: v => (v.b > 0 ? Math.floor((v.h * v.a) / v.b + 1e-9) : null), f: v => (v == null ? "—" : `${nf(v, 0)} shares`), label: "You receive", say: (r, v) => (v.b > 0 ? <>That values each old share at {rs((v.a / v.b) * v.p)}.</> : null) },
    "face-value": { in: [["f", "Face value (₹)", 2], ["d", "Dividend declared (%)", 400], ["p", "Share price (₹)", 3000]], out: v => (v.f * v.d) / 100, f: rs, label: "Dividend per share", say: (r, v) => (v.p > 0 ? <>That is a yield of only {nf((r / v.p) * 100, 2)}%.</> : null) },
    "grey-market-premium": { in: [["i", "Issue price (₹)", 200], ["g", "GMP quoted (₹)", 60]], out: ratio("g", "i"), f: pc, label: "Listing gain it suggests", say: () => "This is unofficial, and can vanish before listing." },
    "net-interest-margin": { in: [["e", CRL("Interest earned"), 9000], ["p", CRL("Interest paid"), 5000], ["a", CRL("Average earning assets"), 100000]], out: v => div((v.e - v.p) * 100, v.a), f: v => `${nf(v, 2, 2)}%`, scale: [0, 7], bands: [[2.5, "Thin", W], [5, "Healthy", G], [INF, "High, so look at the risk", W]] },
    "casa-ratio": { in: [["c", CRL("Current and savings deposits"), 40000], ["t", CRL("Total deposits"), 100000]], out: ratio("c", "t"), f: pc, scale: [0, 60], bands: [[30, "Depends on costly deposits", W], [45, "Good", G], [INF, "Excellent", G]] },
    "credit-deposit-ratio": { in: [["l", CRL("Loans"), 80000], ["d", CRL("Deposits"), 100000]], out: ratio("l", "d"), f: pc, scale: [40, 110], bands: [[70, "Cautious", N1], [85, "Balanced", G], [INF, "Needs more deposits to grow", W]] },
    "cost-to-income": { in: [["c", CRL("Operating costs"), 2500], ["n", CRL("Net interest income"), 4000], ["o", CRL("Fees and other income"), 1500]], out: v => div(v.c * 100, v.n + v.o), f: pc, scale: [20, 80], bands: [[40, "Very efficient", G], [50, "Normal", N1], [INF, "Expensive", W]] },
    npa: { in: [["b", CRL("Bad loans"), 2000], ["p", CRL("Set aside for them"), 1500], ["t", CRL("Total loans"), 80000]], out: v => (v.t > v.p ? ((v.b - v.p) / (v.t - v.p)) * 100 : null), f: v => `${nf(v, 2, 2)}%`, label: "Net NPA", scale: [0, 5], bands: [[1, "Healthy", G], [3, "Watch", W], [INF, "Serious", X]], say: (r, v) => <>Gross NPA is {nf(div(v.b * 100, v.t), 2)}%.</> },
    "provision-coverage": { in: [["p", CRL("Provisions"), 1500], ["b", CRL("Gross NPA"), 2000]], out: ratio("p", "b"), f: pc, scale: [0, 100], bands: [[50, "Future profit is at risk", X], [70, "Adequate", W], [INF, "Comfortable", G]] },
    "credit-cost": { in: [["p", CRL("Provisions this year"), 800], ["l", CRL("Average loans"), 80000]], out: ratio("p", "l"), f: v => `${nf(v, 2, 2)}%`, scale: [0, 4], bands: [[0.5, "Very low", G], [1.5, "Normal", N1], [2, "High", W], [INF, "Very high", X]] },
    "capital-adequacy": { in: [["c", CRL("Capital"), 11000], ["r", CRL("Risk-weighted assets"), 70000], ["g", "Growth next year (%)", 20], ["p", CRL("Profit kept"), 1200]], out: ratio("c", "r"), f: pc, say: (r, v) => <>After a year of that growth it would be {nf(div((v.c + v.p) * 100, v.r * (1 + v.g / 100)), 1)}%.</> },
    "assets-under-management": { in: [["a", CRL("Average AUM"), 200000], ["f", "Fee rate (%)", 0.45]], out: v => (v.a * v.f) / 100, f: cr, label: "Yearly fee income" },
    "combined-ratio": { in: [["p", CRL("Premium"), 1000], ["c", CRL("Claims"), 720], ["e", CRL("Costs and commission"), 330]], out: v => div((v.c + v.e) * 100, v.p), f: pc, scale: [80, 130], bands: [[100, "Makes money on insurance", G], [110, "Depends on investments", W], [INF, "Loses heavily on insurance", X]] },
    "embedded-value": { in: [["m", CRL("Market cap"), 80000], ["e", CRL("Embedded value"), 40000]], out: ratio("m", "e", 1), f: x1, say: (r, v) => (v.m > v.e ? <>{nf((1 - v.e / v.m) * 100, 0)}% of the price is for policies not yet sold.</> : null) },
    "capacity-utilisation": { in: [["o", "Output (lakh tonnes)", 6], ["c", "Capacity (lakh tonnes)", 10], ["f", CRL("Fixed costs"), 120]], out: ratio("o", "c"), f: pc, say: (r, v) => (v.o > 0 && v.c > 0 ? <>Fixed cost is ₹{nf((v.f * 100) / v.o, 0)} a tonne. At full capacity it would be ₹{nf((v.f * 100) / v.c, 0)}.</> : null) },
    "order-book": { in: [["o", CRL("Order book"), 6000], ["s", CRL("Yearly revenue"), 2000]], out: ratio("o", "s", 1), f: v => `${nf(v, 1, 1)} years of work` },
    "same-store-sales": { in: [["a", "Old stores, last year (₹ cr)", 500], ["b", "Old stores, this year (₹ cr)", 515], ["n", "New stores (₹ cr)", 110]], out: v => (v.a > 0 ? (v.b / v.a - 1) * 100 : null), f: pc, say: (r, v) => (v.a > 0 ? <>Total sales grew {nf(((v.b + v.n) / v.a - 1) * 100, 0)}%.</> : null) },
    arpu: { in: [["r", "Monthly revenue (₹ cr)", 7000], ["u", "Users (cr)", 35], ["x", "Increase per user (₹)", 20]], out: ratio("r", "u", 1), f: rs, label: "ARPU, per month", say: (r, v) => <>That increase adds {cr(v.x * v.u * 12)} a year.</> },
    "unit-economics": { in: [["c", "Cost to win a customer (₹)", 600], ["m", "Yearly contribution (₹)", 400], ["y", "Years they stay", 3]], out: v => div(v.m * v.y, v.c), f: x1, label: "Lifetime value to cost", scale: [0, 5], bands: [[1, "Loses money on every customer", X], [3, "Getting there", W], [INF, "Healthy", G]], say: (r, v) => (v.m > 0 ? <>It takes {nf((v.c / v.m) * 12, 0)} months to earn back the cost.</> : null) },
    gmv: { in: [["g", "GMV (₹ cr)", 50000], ["t", "Take rate (%)", 12]], out: v => (v.g * v.t) / 100, f: cr, label: "Revenue" },
    "ebitda-per-tonne": { in: [["e", "EBITDA (₹ cr)", 1200], ["t", "Tonnes sold (lakh)", 120]], out: v => div(v.e * 100, v.t), f: v => `₹${nf(v, 0)}` },
    gdp: { in: [["r", "Real growth (%)", 6.5], ["i", "Price rise (%)", 4]], out: v => ((1 + v.r / 100) * (1 + v.i / 100) - 1) * 100, f: pc, label: "Nominal growth", say: r => (r > 0 ? <>At this rate the economy doubles in rupees in {nf(Math.log(2) / Math.log(1 + r / 100), 1)} years.</> : null) },
    "market-cap-to-gdp": { in: [["m", "Listed companies (₹ lakh cr)", 450], ["g", "GDP (₹ lakh cr)", 350]], out: ratio("m", "g"), f: v => `${nf(v, 0)}%` },
    "repo-rate": { in: [["p", "Home loan (₹)", 5000000], ["y", "Years", 20], ["r", "Interest rate (%)", 8.5], ["c", "Change in rate (%)", 0.5]], out: v => { const n = v.y * 12, i = v.r / 1200; return n > 0 && i > 0 ? (v.p * i) / (1 - (1 + i) ** -n) : null; }, f: v => rs(v, 0), label: "Monthly payment", say: (r, v) => { const b = CALC["repo-rate"].out({ ...v, r: v.r + v.c }); return r && b ? <>After the change it is {rs(b, 0)}, or {rs(Math.abs(b - r), 0)} {b >= r ? "more" : "less"} each month.</> : null; } },
    "crr-slr": { in: [["d", "Deposits (₹)", 100], ["c", "CRR (%)", 4], ["s", "SLR (%)", 18]], out: v => v.d * (1 - v.c / 100 - v.s / 100), f: rs, label: "Free to lend", say: () => "These rates are an example. Check the current ones with the Reserve Bank." },
    "government-bond-yield": { in: [["y", "Bond yield (%)", 7], ["p", "Index P/E", 22]], out: v => (v.p > 0 ? 100 / v.p - v.y : null), f: v => `${v < 0 ? "−" : "+"}${nf(Math.abs(v), 1, 1)} points`, label: "Earnings yield less bond yield", say: (r, v) => <>The earnings yield is {nf(100 / v.p, 1)}%.</> },
    "fiscal-deficit": { in: [["s", "Spending (₹ lakh cr)", 50], ["i", "Income (₹ lakh cr)", 34], ["g", "GDP (₹ lakh cr)", 350]], out: v => div((v.s - v.i) * 100, v.g), f: v => `${nf(v, 1, 1)}% of GDP` },
    "exchange-rate": { in: [["d", "Dollar income ($ million)", 100], ["a", "Rate before (₹)", 83], ["b", "Rate now (₹)", 86]], out: v => (v.d * (v.b - v.a)) / 10, f: cr, label: "Change in rupee income" },
    "pe-ratio": { in: [["p", "Share price (₹)", 225], ["e", "EPS, last 12 months (₹)", 9]], out: v => (v.e > 0 ? v.p / v.e : null), f: x1, say: (r, v) => (r == null ? "P/E has no meaning when EPS is zero or negative." : <>You pay ₹{nf(r, 1)} for each ₹1 of yearly profit. If profit never grew, it would take about {nf(r, 0)} years to earn back {rs(v.p)}.</>) },
    "pb-ratio": { in: [["m", "Market cap (₹ cr)", 2250], ["e", "Shareholders' equity (₹ cr)", 500]], out: v => (v.e > 0 ? v.m / v.e : null), f: x1, scale: [0, 8], bands: [[1, "Below its net assets", N2], [3, "Typical of lenders and heavy industry", N1], [5, "Above average", N1], [INF, "Priced for strong returns", N2]] },
    "ps-ratio": { in: [["m", "Market cap (₹ cr)", 2250], ["s", "Yearly revenue (₹ cr)", 1000], ["n", "Net margin (%)", 9]], out: v => div(v.m, v.s), f: x1, say: (r, v) => (v.n > 0 && r != null ? <>At a net margin of {nf(v.n)}%, this equals a P/E of <B>{nf(r / (v.n / 100), 1)}</B>.</> : null) },
    "ev-ebitda": { in: [["m", "Market cap (₹ cr)", 2250], ["d", "Total debt (₹ cr)", 250], ["c", "Cash (₹ cr)", 90], ["e", "EBITDA (₹ cr)", 180]], out: v => (v.e > 0 ? (v.m + v.d - v.c) / v.e : null), f: x1, scale: [0, 25], bands: [[8, "Low end", N2], [15, "Broad middle range", N1], [INF, "Growth or quality priced in", N2]], say: (r, v) => <>Enterprise value is {cr(v.m + v.d - v.c)}.</> },
    "peg-ratio": { in: [["p", "P/E ratio", 30], ["g", "Expected yearly profit growth (%)", 20]], out: v => (v.g > 0 ? v.p / v.g : null), f: v => nf(v, 2, 2), scale: [0, 3], bands: [[1, "Paying less than the growth rate", G], [2, "Growth is mostly priced in", W], [INF, "Expensive for its growth", X]] },
    "dividend-yield": { in: [["d", "Dividend per share, yearly (₹)", 12], ["p", "Share price (₹)", 400]], out: v => div(v.d * 100, v.p), f: v => `${nf(v, 2, 2)}%`, say: (r, v) => (r ? <>₹1 lakh invested at this price would pay about <B>{rs(1000 * r, 0)}</B> a year, before tax.</> : null) },
    "earnings-yield": { in: [["e", "EPS (₹)", 20], ["p", "Share price (₹)", 500], ["b", "10-year bond yield (%)", 7]], out: v => div(v.e * 100, v.p), f: v => `${nf(v, 2, 2)}%`, say: (r, v) => (r == null ? null : r >= v.b ? "That is at or above the bond yield, before any growth." : <>That is {nf(v.b - r, 1)} points below the bond yield. Profit growth has to make up the difference.</>) },
    eps: { in: [["n", "Net profit (₹ cr)", 90], ["f", "Preference dividend (₹ cr)", 0], ["s", "Shares (cr)", 10]], out: v => div(v.n - v.f, v.s), f: rs },
    "market-cap": { in: [["p", "Share price (₹)", 225], ["s", "Total shares (cr)", 10]], out: v => v.p * v.s, f: cr },
    "enterprise-value": { in: [["m", "Market cap (₹ cr)", 2250], ["d", "Total debt (₹ cr)", 250], ["c", "Cash (₹ cr)", 90]], out: v => v.m + v.d - v.c, f: cr, say: (r, v) => (v.d > v.c ? `Net debt adds ${cr(v.d - v.c)} to the price of the business.` : `Net cash takes ${cr(v.c - v.d)} off the price of the business.`) },
    "book-value": { in: [["a", "Total assets (₹ cr)", 1000], ["l", "Total liabilities (₹ cr)", 500], ["s", "Shares (cr)", 10]], out: v => div(v.a - v.l, v.s), f: rs, label: "Book value per share", say: (r, v) => `Shareholders' equity is ${cr(v.a - v.l)}.` },
    "intrinsic-value": { in: [["c", "Free cash flow this year (₹ cr)", 100], ["g", "Growth for 10 years (%)", 12], ["t", "Growth after that (%)", 5], ["r", "Discount rate (%)", 12]], label: "Value of the business today",
        out: v => { if (v.r <= v.t) return null; let c = v.c, s = 0; for (let i = 1; i <= 10; i++) { c *= 1 + v.g / 100; s += c / (1 + v.r / 100) ** i; } return s + (c * (1 + v.t / 100)) / ((v.r - v.t) / 100) / (1 + v.r / 100) ** 10; }, f: cr,
        say: (r, v) => { if (r == null) return "The discount rate must be higher than the long-term growth rate."; const d = CALC["intrinsic-value"].out({ ...v, r: v.r + 1 }); return <>Raise the discount rate by one point and the value drops to <B>{cr(d)}</B>, or {nf((1 - d / r) * 100, 0)}% less. That is why this is a range, not a number.</>; } },
    "gross-margin": { in: [["r", "Revenue (₹ cr)", 1000], ["c", "Cost of goods sold (₹ cr)", 600]], out: v => div((v.r - v.c) * 100, v.r), f: pc },
    "ebitda-margin": { in: [["r", "Revenue (₹ cr)", 1000], ["e", "EBITDA (₹ cr)", 180]], out: v => div(v.e * 100, v.r), f: pc },
    "net-margin": { in: [["r", "Revenue (₹ cr)", 1000], ["n", "Net profit (₹ cr)", 90]], out: v => div(v.n * 100, v.r), f: pc, say: r => (r == null ? null : <>From every ₹100 of sales, {r >= 0 ? <>₹{nf(r, 1)} is left for shareholders</> : <>₹{nf(-r, 1)} is lost</>}.</>) },
    roe: { in: [["n", "Net profit (₹ cr)", 90], ["r", "Revenue (₹ cr)", 1000], ["a", "Total assets (₹ cr)", 1000], ["e", "Shareholders' equity (₹ cr)", 500]], out: v => (v.e > 0 ? (v.n / v.e) * 100 : null), f: pc, scale: [0, 30], bands: [[10, "Low", X], [15, "Acceptable", W], [INF, "Good, if it lasts", G]], say: (r, v) => <>Net margin {nf(div(v.n * 100, v.r), 1)}% × asset turnover {nf(div(v.r, v.a), 2)} × leverage {nf(div(v.a, v.e), 2)}.</> },
    roce: { in: [["b", "EBIT (₹ cr)", 150], ["e", "Shareholders' equity (₹ cr)", 500], ["d", "Borrowings (₹ cr)", 250], ["i", "Interest rate on loans (%)", 10]], out: v => div(v.b * 100, v.e + v.d), f: pc, scale: [0, 30], bands: [[10, "Low", X], [15, "Fair", W], [INF, "Good", G]], say: (r, v) => (r == null ? null : r > v.i ? "It earns more than its loans cost, so borrowing to grow helps shareholders." : "It earns less than its loans cost, so borrowing to grow hurts shareholders.") },
    roa: { in: [["n", "Net profit (₹ cr)", 150], ["a", "Average total assets (₹ cr)", 10000]], out: v => div(v.n * 100, v.a), f: v => `${nf(v, 2, 2)}%` },
    "asset-turnover": { in: [["r", "Revenue (₹ cr)", 1000], ["a", "Average total assets (₹ cr)", 1000]], out: v => div(v.r, v.a), f: x2, say: r => (r == null ? null : <>Each ₹1 of assets produces ₹{nf(r, 2)} of sales a year.</>) },
    "debt-to-equity": { in: [["d", "Total borrowings (₹ cr)", 250], ["e", "Shareholders' equity (₹ cr)", 500]], out: v => (v.e > 0 ? v.d / v.e : null), f: x2, scale: [0, 3], bands: [[0.5, "Conservative", G], [1, "Moderate", G], [2, "Needs steady cash flow", W], [INF, "High for most companies", X]] },
    "interest-coverage": { in: [["e", "EBIT (₹ cr)", 150], ["i", "Interest expense (₹ cr)", 30]], out: v => (v.i > 0 ? v.e / v.i : null), f: x1, scale: [0, 8], bands: [[1.5, "Fragile", X], [3, "Watch closely", W], [INF, "Comfortable", G]], say: r => (r == null ? "No interest to cover." : r > 1 ? <>Operating profit could fall by <B>{nf((1 - 1 / r) * 100, 0)}%</B> before it no longer covered the interest.</> : "Operating profit does not cover the interest bill.") },
    "current-ratio": { in: [["a", "Current assets (₹ cr)", 400], ["l", "Current liabilities (₹ cr)", 230]], out: v => div(v.a, v.l), f: x2, scale: [0, 4], bands: [[1, "Bills exceed short-term assets", X], [1.2, "Tight", W], [3, "Comfortable", G], [INF, "Money may be sitting idle", W]] },
    "quick-ratio": { in: [["a", "Current assets (₹ cr)", 400], ["i", "Inventory (₹ cr)", 120], ["l", "Current liabilities (₹ cr)", 230]], out: v => div(v.a - v.i, v.l), f: x2, scale: [0, 2], bands: [[0.5, "Depends on selling stock", X], [1, "Common in manufacturing", W], [INF, "Covers bills from liquid assets", G]], say: (r, v) => <>With inventory included, the current ratio is {nf(div(v.a, v.l), 2, 2)}x.</> },
    "net-debt-ebitda": { in: [["d", "Borrowings (₹ cr)", 250], ["c", "Cash (₹ cr)", 90], ["e", "EBITDA (₹ cr)", 180]], out: v => (v.e > 0 ? (v.d - v.c) / v.e : null), f: x1, scale: [-1, 6], bands: [[0, "More cash than debt", G], [2, "Comfortable", G], [3.5, "Watch closely", W], [INF, "Heavy", X]] },
    "inventory-days": { in: [["i", "Inventory (₹ cr)", 120], ["c", "Cost of goods sold (₹ cr)", 600]], out: v => div(v.i * 365, v.c), f: dd, say: r => (r ? <>Stock turns over about {nf(365 / r, 1)} times a year.</> : null) },
    "receivable-days": { in: [["r", "Trade receivables (₹ cr)", 150], ["s", "Revenue (₹ cr)", 1000]], out: v => div(v.r * 365, v.s), f: dd, say: (r, v) => (r ? <>Collecting 10 days sooner would free up <B>{cr((v.s * 10) / 365)}</B> of cash.</> : null) },
    "cash-conversion-cycle": { in: [["i", "Inventory days", 73], ["r", "Receivable days", 55], ["p", "Payable days", 67]], out: v => v.i + v.r - v.p, f: dd, say: r => (r < 0 ? "Suppliers are funding the business." : <>The company funds each sale for {nf(r, 0)} days before the cash returns.</>) },
    ebitda: { in: [["r", "Revenue (₹ cr)", 1000], ["m", "Materials (₹ cr)", 600], ["s", "Salaries (₹ cr)", 120], ["o", "Other operating costs (₹ cr)", 100]], out: v => v.r - v.m - v.s - v.o, f: cr, say: (r, v) => <>That is a margin of {nf(div(r * 100, v.r), 1)}%.</> },
    ebit: { in: [["e", "EBITDA (₹ cr)", 180], ["o", "Other income (₹ cr)", 10], ["d", "Depreciation (₹ cr)", 40]], out: v => v.e + v.o - v.d, f: cr },
    "working-capital": { in: [["a", "Current assets (₹ cr)", 400], ["l", "Current liabilities (₹ cr)", 230], ["g", "Sales growth next year (%)", 20]], out: v => v.a - v.l, f: cr, say: (r, v) => (r > 0 && v.g > 0 ? <>If it grows in step with sales, the company must find another <B>{cr((r * v.g) / 100)}</B> next year.</> : null) },
    "free-cash-flow": { in: [["o", "Cash from operations (₹ cr)", 125], ["c", "Capital expenditure (₹ cr)", 80], ["n", "Net profit (₹ cr)", 90]], out: v => v.o - v.c, f: cr, say: (r, v) => (v.n > 0 ? <>That is {nf((r / v.n) * 100, 0)}% of reported profit.</> : null) },
    depreciation: { in: [["c", "Cost (₹ lakh)", 50], ["s", "Scrap value (₹ lakh)", 5], ["y", "Useful life (years)", 10]], out: v => div(v.c - v.s, v.y), f: v => (v == null ? "—" : `₹${nf(v)} lakh`), label: "Depreciation each year" },
    goodwill: { in: [["p", "Price paid (₹ cr)", 900], ["a", "Fair value of net assets (₹ cr)", 550], ["e", "Buyer's equity (₹ cr)", 2000]], out: v => v.p - v.a, f: cr, say: (r, v) => (v.e > 0 && r > 0 ? <>A full write-off would remove {nf((r / v.e) * 100, 0)}% of the buyer's equity.</> : null) },
    "operating-leverage": { in: [["s", "Sales (₹ cr)", 1000], ["v", "Costs that move with sales (₹ cr)", 500], ["f", "Fixed costs (₹ cr)", 350]], out: v => (v.s - v.v - v.f > 0 ? (v.s - v.v) / (v.s - v.v - v.f) : null), f: x1, say: r => (r == null ? "There is no operating profit to magnify." : <>If sales rise 10%, EBIT rises about <B>{nf(r * 10, 0)}%</B>. If they fall 10%, it drops by the same.</>) },
    margin: { in: [["p", "Contract value (₹)", 750000], ["m", "Margin (₹)", 150000], ["d", "Price moves against you (%)", 4]], out: v => div(v.p, v.m), f: x1, label: "Leverage", say: (r, v) => (r == null ? null : <>You would lose <B>{rs((v.p * v.d) / 100, 0)}</B>, which is {nf(r * v.d, 0)}% of your margin.</>) },
    basis: { in: [["f", "Futures price (₹)", 1008], ["s", "Spot price (₹)", 1000], ["d", "Days to expiry", 25]], out: v => v.f - v.s, f: rs, say: (r, v) => (v.s > 0 && v.d > 0 ? <>As a yearly rate, that is {nf(((r / v.s) * 36500) / v.d, 1)}%.</> : null) },
    "put-call-ratio": { in: [["p", "Total put open interest", 1150000], ["c", "Total call open interest", 1000000]], out: v => div(v.p, v.c), f: v => nf(v, 2, 2), scale: [0, 2], bands: [[0.7, "Cautious or bearish", N2], [1.2, "Balanced", N1], [1.5, "Bullish", N1], [INF, "Very bullish, maybe overdone", N2]] },
    "india-vix": { in: [["v", "India VIX", 15], ["n", "Nifty level", 25000]], out: v => v.v / Math.sqrt(12), f: v => `±${nf(v, 1, 1)}%`, label: "Expected move over 30 days", say: (r, v) => <>That is a range of about {nf(v.n * (1 - r / 100), 0)} to {nf(v.n * (1 + r / 100), 0)}. Prices are expected to stay inside it roughly two times out of three.</> },
    cagr: { in: [["a", "Starting value (₹)", 100000], ["b", "Ending value (₹)", 250000], ["y", "Years", 6]], out: v => (v.a > 0 && v.b > 0 && v.y > 0 ? ((v.b / v.a) ** (1 / v.y) - 1) * 100 : null), f: pc, say: r => (r > 0 ? <>At this rate money doubles in about {nf(Math.log(2) / Math.log(1 + r / 100), 1)} years.</> : null) },
    xirr: { in: [["s", "Monthly SIP (₹)", 10000], ["n", "Months invested", 60], ["b", "Value today (₹)", 820000]], label: "Yearly return", out: v => { const n = Math.min(600, Math.round(v.n)); if (!(v.s > 0 && n > 0 && v.b > 0)) return null; const fv = (r) => { let t = 0; for (let i = 1; i <= n; i++) t += v.s * (1 + r) ** (i / 12); return t; }; let lo = -0.95, hi = 5; if (fv(hi) < v.b || fv(lo) > v.b) return null; for (let i = 0; i < 80; i++) { const m = (lo + hi) / 2; if (fv(m) < v.b) lo = m; else hi = m; } return lo * 100; }, f: pc, say: (r, v) => <>You put in {rs(v.s * v.n, 0)}. The simple gain is {nf(div((v.b - v.s * v.n) * 100, v.s * v.n), 0)}%, but most of the money was invested for only part of the time.</> },
    beta: { in: [["b", "Beta", 1.3], ["m", "Market move (%)", -10]], out: v => v.b * v.m, f: v => `${v > 0 ? "+" : v < 0 ? "−" : ""}${nf(Math.abs(v), 1, 1)}%`, label: "Move to expect from the stock", say: () => "This is the average tendency. Company news can overwhelm it on any given day." },
    alpha: { in: [["r", "Portfolio return (%)", 16], ["f", "Risk-free rate (%)", 6.5], ["m", "Market return (%)", 12], ["b", "Beta", 1.2]], out: v => v.r - (v.f + v.b * (v.m - v.f)), f: v => `${v > 0 ? "+" : v < 0 ? "−" : ""}${nf(Math.abs(v), 1, 1)}%`, say: (r, v) => <>The risk taken should have earned {nf(v.f + v.b * (v.m - v.f), 1)}%.</> },
    "sharpe-ratio": { in: [["r", "Yearly return (%)", 15], ["f", "Risk-free rate (%)", 6.5], ["s", "Standard deviation (%)", 14]], out: v => (v.s > 0 ? (v.r - v.f) / v.s : null), f: v => nf(v, 2, 2), scale: [0, 2], bands: [[0.5, "Poor pay for the risk", X], [1, "Reasonable", W], [INF, "Good", G]] },
    "stop-loss": { in: [["p", "Entry price (₹)", 640], ["a", "ATR (₹)", 14], ["k", "Number of ATRs", 2]], out: v => v.p - v.a * v.k, f: rs, label: "Stop-loss price", say: (r, v) => (v.p > 0 ? <>You would be risking {rs(v.p - r)} a share, or {nf(((v.p - r) / v.p) * 100, 1)}%.</> : null) },
    "position-sizing": { in: [["c", "Trading capital (₹)", 500000], ["k", "Risk per trade (%)", 1], ["e", "Entry price (₹)", 640], ["s", "Stop-loss (₹)", 612]], out: v => (v.e > v.s ? Math.floor((v.c * v.k) / 100 / (v.e - v.s) + 1e-9) : null), f: v => (v == null ? "—" : `${nf(v, 0)} shares`), label: "Buy at most", say: (r, v) => (r == null ? "The stop-loss must be below the entry price." : <>That costs {rs(r * v.e, 0)}{v.c > 0 ? `, or ${nf((r * v.e * 100) / v.c, 0)}% of your capital` : ""}. If the stop is hit you lose about <B>{rs(r * (v.e - v.s), 0)}</B>.{r * v.e > v.c ? " This is more than your capital, so buy fewer." : ""}</>) },
    "risk-reward": { in: [["e", "Entry price (₹)", 640], ["s", "Stop-loss (₹)", 612], ["t", "Target (₹)", 710]], out: v => (v.e > v.s ? (v.t - v.e) / (v.e - v.s) : null), f: v => (v == null ? "—" : `${nf(v, 1, 1)} to 1`), label: "Reward to risk", say: r => (r > 0 ? <>You break even if you are right <B>{nf(100 / (1 + r), 0)}%</B> of the time, before costs.</> : "Set the stop below entry and the target above it.") },
    expectancy: { in: [["w", "Win rate (%)", 42], ["a", "Average win (₹)", 6000], ["l", "Average loss (₹)", 3000]], out: v => (v.w / 100) * v.a - (1 - v.w / 100) * v.l, f: rs, label: "Average result per trade", say: r => <>Over 100 trades that comes to about {rs(r * 100, 0)}, before costs.</> },
    dividend: { in: [["f", "Face value (₹)", 2], ["d", "Dividend declared (%)", 500], ["s", "Shares you own", 200]], out: v => (v.f * v.d) / 100, f: rs, label: "Dividend per share", say: (r, v) => <>You would receive {rs(r * v.s, 0)}, before tax.</> },
    "bonus-issue": { in: [["a", "Bonus shares", 1], ["b", "For every shares held", 2], ["p", "Price before (₹)", 900], ["s", "Shares you own", 100]], out: v => (v.a + v.b > 0 ? (v.p * v.b) / (v.a + v.b) : null), f: rs, label: "Price after the bonus", say: (r, v) => (v.b > 0 && r != null ? <>You would hold {nf(Math.floor(v.s * (1 + v.a / v.b)), 0)} shares. The total value stays near {rs(v.s * v.p, 0)}.</> : null) },
    "stock-split": { in: [["a", "Old face value (₹)", 10], ["b", "New face value (₹)", 2], ["p", "Price before (₹)", 2500], ["s", "Shares you own", 20]], out: v => (v.a > 0 ? (v.p * v.b) / v.a : null), f: rs, label: "Price after the split", say: (r, v) => (v.b > 0 ? <>Your {nf(v.s, 0)} shares become {nf((v.s * v.a) / v.b, 0)}. The value stays near {rs(v.s * v.p, 0)}.</> : null) },
    "rights-issue": { in: [["a", "Rights shares", 1], ["b", "For every shares held", 4], ["i", "Issue price (₹)", 300], ["p", "Market price (₹)", 400]], out: v => (v.a + v.b > 0 ? (v.b * v.p + v.a * v.i) / (v.a + v.b) : null), f: rs, label: "Expected price after rights", say: (r, v) => (r > v.i ? <>Each entitlement is worth roughly {rs(r - v.i)}. Letting it lapse gives that away.</> : "The issue price is not below the expected price, so there is little reason to subscribe.") },
    buyback: { in: [["n", "Net profit (₹ cr)", 300], ["s", "Shares before (cr)", 20], ["b", "Shares bought back (cr)", 1]], out: v => (v.s > v.b ? v.n / (v.s - v.b) : null), f: rs, label: "EPS after the buyback", say: (r, v) => (r && v.s > 0 && v.n > 0 ? <>EPS was {rs(v.n / v.s)}, so it rises {nf((r / (v.n / v.s) - 1) * 100, 1)}% with no change in profit.</> : null) },
    "promoter-pledge": { in: [["p", "Pledged promoter shares (cr)", 1.2], ["t", "Total promoter shares (cr)", 10]], out: v => div(v.p * 100, v.t), f: pc, scale: [0, 100], bands: [[10, "Usually manageable", G], [50, "Keep watching", W], [INF, "Serious risk", X]] },
    "free-float": { in: [["m", "Market cap (₹ cr)", 20000], ["p", "Promoter and locked-in holding (%)", 62]], out: v => v.m * (1 - v.p / 100), f: cr, label: "Free-float market cap" },
    "delivery-percentage": { in: [["d", "Delivered quantity", 420000], ["t", "Traded quantity", 1000000]], out: v => div(v.d * 100, v.t), f: pc },
    liquidity: { in: [["b", "Highest bid (₹)", 249.5], ["a", "Lowest ask (₹)", 250.5], ["q", "Shares you trade", 500]], out: v => (v.a + v.b > 0 ? ((v.a - v.b) / ((v.a + v.b) / 2)) * 100 : null), f: v => `${nf(v, 2, 2)}%`, label: "Bid-ask spread", say: (r, v) => <>Buying and selling straight away would cost you {rs((v.a - v.b) * v.q, 0)} before brokerage.</> },
};
CALC.dcf = CALC["intrinsic-value"];
CALC["operating-profit"] = CALC.ebitda;
function Calculator({ slug, name }) {
    const d = CALC[slug];
    const [raw, setRaw] = useState(() => Object.fromEntries(d.in.map(([k, , v]) => [k, String(v)])));
    const v = Object.fromEntries(d.in.map(([k]) => [k, num(raw[k])]));
    const r = d.out(v), ok = r != null && Number.isFinite(r);
    const band = ok && d.bands ? d.bands.find(b => r <= b[0]) : null;
    const [lo, hi] = d.scale || [0, 1], pos = (q) => Math.max(0, Math.min(100, ((q - lo) / (hi - lo)) * 100));
    return (
        <Panel title={`${name} calculator`} sub="The figures are an example. Put in your own.">
            <div className="lt-calc">
                <div className="lt-in">{d.in.map(([k, label]) => <label key={k}>{label}<input type="text" inputMode="decimal" className="lm-input" value={raw[k]} onChange={e => { const x = e.target.value; setRaw(p => ({ ...p, [k]: x })); }} /></label>)}</div>
                <div className="lt-out" role="status">
                    <span>{d.label || name}</span>
                    <strong>{ok ? d.f(r) : "—"}</strong>
                    {band && <em style={{ color: band[2] === G ? "var(--postxt)" : band[2] === X ? "var(--negtxt)" : band[2] === W ? "var(--amber)" : "var(--ink)" }}>{band[1]}</em>}
                    {d.bands && <>
                        <div className="lt-gauge" aria-hidden="true">{d.bands.map((b, i) => <i key={i} style={{ "--g": b[2], width: `${pos(Math.min(b[0], hi)) - pos(i ? d.bands[i - 1][0] : lo)}%` }} />)}{ok ? <u style={{ left: `${pos(r)}%` }} /> : <b />}</div>
                        <div className="lt-ticks" aria-hidden="true">{d.bands.slice(0, -1).map(b => <span key={b[0]} style={{ left: `${pos(b[0])}%` }}>{b[0]}</span>)}</div>
                    </>}
                    {d.say && d.say(r, v) && <p>{d.say(r, v)}</p>}
                </div>
            </div>
        </Panel>
    );
}

function Interactive({ slug, name, go }) {
    if (slug === "candlestick") return <CandleBuilder />;
    if (slug === "max-pain") return <MaxPain />;
    if (slug === "diversification") return <Diversify />;
    return <>
        {LIVE[slug] && <LiveChart slug={slug} />}
        {PAYOFF[slug] && <Payoff slug={slug} />}
        {LAB[slug] && <OptionLab slug={slug} />}
        {PATTERN[slug] && <Pattern slug={slug} />}
        {CANDLES[slug] && <CandlePattern slug={slug} />}
        {CURVE[slug] && <Curve slug={slug} />}
        {sheetOf(slug) && <Accounts slug={slug} go={go} />}
        {CALC[slug] && <Calculator slug={slug} name={name} />}
    </>;
}
function Mini({ slug }) { return <div className="lt-mini">{LIVE[slug] ? <LiveChart slug={slug} mini /> : PAYOFF[slug] ? <Payoff slug={slug} mini /> : <OptionLab slug={slug} mini />}</div>; }

/* ── Index ───────────────────────────────────────────────────────────────── */
function rank(t, s) {
    const n = t.term.toLowerCase();
    if (n === s) return 0;
    const a = [...(t.aka || []), ...(t.also || [])].map(x => x.toLowerCase());
    if (a.includes(s)) return 1;
    if (n.startsWith(s) || a.some(x => x.startsWith(s))) return 2;
    if (n.includes(s) || a.some(x => x.includes(s))) return 3;
    return s.length > 2 && t.def.toLowerCase().includes(s) ? 4 : 9;
}
const byLetter = (list) => { const m = new Map(); list.forEach(e => { const c = e.name[0].toUpperCase(), k = /[A-Z]/.test(c) ? c : "0–9"; if (!m.has(k)) m.set(k, []); m.get(k).push(e); }); return [...m.entries()].sort((a, b) => (a[0] === "0–9" ? -1 : b[0] === "0–9" ? 1 : a[0] < b[0] ? -1 : 1)); };
/* Well-known terms with a chart that reads at a glance, one a day. */
const DAILY_PICKS = ["rsi", "call-option", "bollinger-bands", "drawdown", "macd", "straddle", "moving-average", "breakout", "theta", "support-resistance", "iron-condor", "supertrend", "put-option", "fibonacci-retracement", "ichimoku-cloud", "covered-call", "relative-strength", "volume-profile", "bull-call-spread", "atr", "delta", "donchian-channel", "protective-put", "obv", "ema", "anchored-vwap", "gamma", "stochastic", "short-selling", "52-week-high", "implied-volatility"];
let lastMode = "subject";              // remembered while moving between the index and term pages

export function TermIndex({ guides, extras, go, Icon, initial: q0, status, onRetry, warm, scrollRef }) {
    const [q, setQ] = useState(q0 || "");
    const [mode, setModeRaw] = useState(lastMode);
    const setMode = (m) => { lastMode = m; setModeRaw(m); };
    const [active, setActive] = useState(null);
    const s = q.trim().toLowerCase();
    const day = useMemo(() => { const v = DAILY_PICKS.map(x => guides.find(g => g.slug === x)).filter(Boolean); return v.length ? v[Math.floor(Date.now() / 864e5) % v.length] : null; }, [guides]);
    const hits = useMemo(() => { if (!s) return null; const f = (l) => l.map(t => [rank(t, s), t]).filter(x => x[0] < 9).sort((a, b) => a[0] - b[0]).map(x => x[1]); return { g: f(guides), e: f(extras) }; }, [s, guides, extras]);
    const cats = useMemo(() => CATS.map(([id, name]) => {
        const list = guides.filter(g => g.category === id), groups = [];
        list.forEach(g => { const n = g.group || ""; let x = groups.find(y => y[0] === n); if (!x) groups.push(x = [n, []]); x[1].push(g); });
        return { id, name, n: list.length, groups };
    }).filter(c => c.n), [guides]);
    /* A to Z lists every name a term goes by, so OPM and EBITDA margin are both findable. */
    const az = useMemo(() => {
        const out = [], seen = new Set(), add = (name, slug, see) => { const k = name.toLowerCase(); if (!seen.has(k)) { seen.add(k); out.push({ name, slug, see }); } };
        guides.forEach(g => add(g.term, g.slug));
        guides.forEach(g => g.aka.forEach(a => { if (/^[A-Z0-9]/i.test(a)) add(a, g.slug, g.term); }));
        extras.forEach(e => add(e.term, null));
        return byLetter(out.sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" })));
    }, [guides, extras]);
    useEffect(() => {
        const root = scrollRef.current;
        if (hits || mode !== "subject" || !root || typeof IntersectionObserver === "undefined") return undefined;
        const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) setActive(e.target.id.slice(3)); }), { root, rootMargin: "-12% 0px -80% 0px" });
        cats.forEach(c => { const n = document.getElementById(`lt-${c.id}`); if (n) io.observe(n); });
        return () => io.disconnect();
    }, [cats, hits, mode, scrollRef]);
    const open = (slug) => go({ kind: "term", id: slug });
    const hover = (e) => { const x = e.target.closest?.("[data-t]"); if (x) warm([x.dataset.t]); };
    const jump = (id) => document.getElementById(id)?.scrollIntoView({ behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    const grid = (list) => <div className="lt-grid">{list.map(g => <button key={g.slug} type="button" data-t={g.slug} onClick={() => open(g.slug)}><b>{g.term}</b><span>{g.def}</span></button>)}</div>;
    const defs = (list) => <dl className="lt-defs">{list.map(g => <div key={g.kind + g.term}><dt>{g.term}</dt><dd>{g.def}</dd></div>)}</dl>;
    return (
        <div className="lt" onPointerOver={hover} onFocus={hover}>
            <style>{CSS}</style>
            <h1>Investing terms, explained</h1>
            <p className="lm-lede">{guides.length ? `${guides.length} terms in plain words, most with a worked example and a live chart, calculator or drawing to try.` : "Plain definitions of the words used across the courses."}</p>
            <label className="lm-findbox lt-find"><Icon name="search" size={18} /><input type="search" className="lm-input" value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && hits?.g.length) open(hits.g[0].slug); }} placeholder="RSI, quick ratio, NPA, iron condor…" aria-label="Search terms" /></label>
            {status === "error" && <div role="alert" className="lm-msg"><span>The full explanations did not load, so only short definitions are shown.</span><button type="button" className="lm-btn" onClick={onRetry}>Try again</button></div>}
            {hits ? <>
                {hits.g.length > 0 && <section className="lt-sec" style={{ marginTop: 32 }}><h2>Explained in full<span>{hits.g.length}</span></h2>{grid(hits.g)}</section>}
                {hits.e.length > 0 && <section className="lt-sec" style={{ marginTop: 32 }}><h2>Short definitions<span>{hits.e.length}</span></h2>{defs(hits.e)}</section>}
                {!hits.g.length && !hits.e.length && <p className="lm-empty">No term matches “{q}”. Try a shorter word or the abbreviation.</p>}
            </> : <>
                {day && <section className="lt-day" aria-label="Term of the day"><div><p>Term of the day</p><h2>{day.term}</h2><p>{day.def}</p><button type="button" className="lm-cta" data-t={day.slug} onClick={() => open(day.slug)}>Read and try it<Icon name="right" size={16} stroke={2.4} /></button></div><Mini key={day.slug} slug={day.slug} /></section>}
                {guides.length > 0 && <div className="lt-mode" role="group" aria-label="Arrange terms">{[["subject", "By subject"], ["az", "A to Z"]].map(([id, n]) => <button key={id} type="button" className="lm-btn" aria-pressed={mode === id} onClick={() => setMode(id)}>{n}</button>)}</div>}
                {mode === "az" || !guides.length ? <>
                    <nav className="lt-abc" aria-label="Letters">{az.map(([l]) => <button key={l} type="button" onClick={() => jump(`lt-az-${l}`)}>{l}</button>)}</nav>
                    {guides.length ? az.map(([l, list]) => <section key={l} id={`lt-az-${l}`} className="lt-let"><h2>{l}</h2><ul>{list.map(e => <li key={e.name}>{e.slug ? <button type="button" data-t={e.slug} onClick={() => open(e.slug)}>{e.name}{e.see && <span> see {e.see}</span>}</button> : <button type="button" onClick={() => { setQ(e.name); scrollRef.current?.scrollTo({ top: 0 }); }}>{e.name}</button>}</li>)}</ul></section>) : defs(extras)}
                </> : <div className="lt-two">
                    <nav className="lt-nav" aria-label="Subjects">{cats.map(c => <button key={c.id} type="button" aria-current={active === c.id ? "true" : undefined} onClick={() => jump(`lt-${c.id}`)}>{c.name}<span>{c.n}</span></button>)}{extras.length > 0 && <button type="button" onClick={() => jump("lt-more")}>Short definitions<span>{extras.length}</span></button>}</nav>
                    <div>
                        {cats.map(c => <section key={c.id} id={`lt-${c.id}`} className="lt-sec"><h2>{c.name}<span>{c.n} terms</span></h2>{c.groups.map(([n, list]) => <div key={n} className="lt-grp">{n && c.groups.length > 1 && <h3>{n}</h3>}{grid(list)}</div>)}</section>)}
                        {extras.length > 0 && <section id="lt-more" className="lt-sec"><h2>Short definitions<span>{extras.length} terms</span></h2>{defs(extras)}</section>}
                    </div>
                </div>}
            </>}
        </div>
    );
}

/* ── One term ────────────────────────────────────────────────────────────── */
export function termHeads(b) {
    return [["what", "What it means", b.what?.length], ["example", "Worked example", b.example], ["formula", "Formula", b.formula], ["read", "How to read it", b.read?.length], ["use", "How to use it", b.use?.length], ["india", "In India", b.india], ["mistakes", "Common mistakes", b.mistakes?.length], ["versus", "Often compared with", b.versus], ["next", "Keep reading", true]].filter(h => h[2]).map(h => ({ id: `lt-h-${h[0]}`, text: h[1] }));
}
export function TermPage({ guide: g, body: b, bySlug, lessons, go, Icon, foot }) {
    const vs = b.versus && bySlug.get(b.versus.slug), rel = (b.related || []).map(s => bySlug.get(s)).filter(Boolean);
    const aka = g.aka.filter(a => !g.term.toLowerCase().includes(a.toLowerCase())).slice(0, 4);
    const go2 = (slug) => go({ kind: "term", id: slug });
    return (
        <article className="lm-art">
            <style>{CSS}</style>
            <div className="lm-crumb lt-crumb"><button type="button" onClick={() => go({ kind: "terms" })}>Terms</button> / {CAT_NAME[g.category]}</div>
            <h1 tabIndex={-1} id="lm-title">{g.term}</h1>
            {aka.length > 0 && <p className="lt-aka">Also called {aka.join(", ")}</p>}
            <p className="lt-short">{g.def}</p>
            <Interactive key={g.slug} slug={g.slug} name={g.term} go={go} />
            <div className="lm-txt lt-txt">
                {b.what?.length > 0 && <><h2 id="lt-h-what">What it means</h2>{b.what.map((p, i) => <p key={i}>{p}</p>)}</>}
                {b.example && <section id="lt-h-example" className="lt-ex"><h2>Worked example</h2><p>{b.example}</p></section>}
                {b.formula && <><h2 id="lt-h-formula">Formula</h2><figure className="lm-formula" style={{ marginTop: 14 }}><pre style={{ marginTop: 0 }}>{b.formula}</pre>{b.note && <p>{b.note}</p>}</figure></>}
                {b.read?.length > 0 && <><h2 id="lt-h-read">How to read it</h2><dl className="lt-read">{b.read.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></>}
                {b.use?.length > 0 && <><h2 id="lt-h-use">How to use it</h2><ol className="lt-use">{b.use.map((u, i) => <li key={i}>{u}</li>)}</ol></>}
                {b.india && <aside id="lt-h-india" className="lm-note" style={{ "--nb": "var(--gold-soft)", "--nc": "var(--gold)", marginTop: 36, scrollMarginTop: 20 }}><Icon name="pin" size={18} /><div><b className="h">In India</b>{b.india}</div></aside>}
                {b.mistakes?.length > 0 && <><h2 id="lt-h-mistakes">Common mistakes</h2><ul>{b.mistakes.map((m, i) => <li key={i}>{m}</li>)}</ul></>}
                {vs && <><h2 id="lt-h-versus">Often compared with</h2><button type="button" className="lt-vs" onClick={() => go2(vs.slug)}><b>{g.term} and {vs.term}</b><span>{b.versus.text}</span></button></>}
                <h2 id="lt-h-next">Keep reading</h2>
                <div className="lt-links">
                    {rel.map(r => <button key={r.slug} type="button" onClick={() => go2(r.slug)}>{r.term}<Icon name="right" size={15} /></button>)}
                    {lessons.map(l => <button key={l.id} type="button" onClick={() => go({ kind: "lesson", id: l.id })}><span>{l.title}<small>Lesson, {l.minutes} min</small></span><Icon name="right" size={15} /></button>)}
                </div>
            </div>
            <p className="lm-foot">{foot || "For learning only. Nothing here is a recommendation to buy or sell."}</p>
        </article>
    );
}
export const TermSide = memo(function TermSide({ guide, guides, go, Icon, warm }) {
    const list = guides.filter(g => g.category === guide.category), groups = [...new Set(list.map(g => g.group || ""))];
    return (
        <nav className="lt-side" aria-label="Terms on this subject" onPointerOver={e => { const x = e.target.closest?.("[data-t]"); if (x) warm([x.dataset.t]); }}>
            <button type="button" className="lm-all" style={{ marginBottom: 16 }} onClick={() => go({ kind: "terms" })}><Icon name="list" size={15} />All terms</button>
            <h2>{CAT_NAME[guide.category]}</h2>
            {groups.map(n => <div key={n}>{groups.length > 1 && <div className="lm-gt">{n}</div>}{list.filter(g => (g.group || "") === n).map(g => <button key={g.slug} type="button" data-t={g.slug} className="lm-ln" aria-current={g.slug === guide.slug ? "page" : undefined} onClick={() => go({ kind: "term", id: g.slug })}><span>{g.term}</span></button>)}</div>)}
        </nav>
    );
});
