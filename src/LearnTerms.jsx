import { memo, useEffect, useMemo, useRef, useState } from "react";

/*
 * LearnTerms — the Terms pages inside Learn: TermIndex, TermPage and TermSide.
 * Loaded on demand by LearnModule. Text comes from Supabase (lrn_terms); the interactive part of a
 * page is chosen here by slug: a live chart, a calculator, a payoff graph or the option lab.
 * A term with no entry in those registries simply shows no interactive part.
 */

const CATS = [
    ["value", "Valuation"], ["profit", "Profitability"], ["health", "Debt and liquidity"], ["acct", "Financial statements"],
    ["ind", "Technical indicators"], ["chart", "Price and chart patterns"], ["fno", "Futures and options"], ["risk", "Returns and risk"], ["mkt", "Market basics"],
];
const CAT_NAME = Object.fromEntries(CATS);

const CSS = `
.lm{--s1:#2f62a8;--s2:#b4650a}
.lm[data-dark]{--s1:#3b82f6;--s2:#c98500}
.lt{max-width:1120px;margin:0 auto;padding:44px 28px 80px}
.lt>h1{font-size:34px;line-height:1.15;font-weight:600;letter-spacing:-.025em}
.lt-find{display:block;max-width:620px;margin-top:24px}
.lm .lt-find .lm-input{height:50px;padding-left:44px;font-size:16px;border-radius:10px;border-color:var(--line2);background:var(--raise)}
.lt-find svg{left:15px!important}
.lt-cats{display:flex;flex-wrap:wrap;gap:4px 20px;margin-top:18px}
.lm .lt-cats button{padding:4px 0;font-size:14px;color:var(--sub);border-bottom:1.5px solid transparent}
.lt-cats button:hover{color:var(--ink);border-color:var(--line2)}
.lt-day{display:grid;grid-template-columns:minmax(0,5fr) minmax(0,7fr);gap:44px;align-items:center;margin-top:40px;padding:30px 32px;border-radius:14px;background:var(--fill)}
.lt-day h2{margin-top:4px;font-size:27px;font-weight:600;letter-spacing:-.02em;line-height:1.2}
.lt-day p{font-size:16px;line-height:1.55;color:var(--sub)}
.lt-day h2+p{margin:8px 0 20px}
.lt-sec{margin-top:52px;scroll-margin-top:12px}
.lt-sec>h2{display:flex;align-items:baseline;justify-content:space-between;padding-bottom:11px;border-bottom:2px solid var(--ink);font-size:20px;font-weight:600;letter-spacing:-.015em}
.lt-sec>h2 span{font-size:13px;font-weight:500;letter-spacing:0;color:var(--mute)}
.lt-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));column-gap:36px}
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
  .lt-cats{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none;margin:16px -16px 0;padding:0 16px}
  .lm .lt-cats button{flex:0 0 auto}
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
const nf = (v, max = 2, min = 0) => (v == null || !Number.isFinite(v) ? "—" : (Object.is(Math.round(v * 1e6), -0) ? 0 : v).toLocaleString("en-IN", { minimumFractionDigits: min, maximumFractionDigits: max }));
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
                    {lines.map((l, k) => <path key={k} d={path(l.v, x, y)} fill="none" stroke={l.color} strokeWidth="2" strokeLinejoin="round" />)}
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
const LIVE = {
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
    "short-selling": { title: "Selling first, buying later", params: [["k", "Price sold at", 500, 420, 580, 5, v => `₹${v}`], ["q", "Shares", 100, 10, 1000, 10]], f: (s, v) => v.k - s, be: v => [v.k], say: v => <>If the price rises 20%, you lose <B>{rs(v.k * 0.2 * v.q)}</B>. The most you can ever make is {rs(v.k * v.q)}, if it falls to zero.</> },
};
const SPOTS = Array.from({ length: 151 }, (_, i) => 350 + i * 2);
function Payoff({ slug, mini }) {
    const d = PAYOFF[slug];
    const [v, set] = useState(() => initial(d.params));
    const ys = SPOTS.map(s => d.f(s, v) * v.q);
    const chart = <XYChart xs={SPOTS} lines={[{ name: "Profit or loss", color: S1, v: ys }]} split mini={mini} xName={slug === "short-selling" ? "Price you buy back at" : slug === "futures" ? "Price when you exit" : "Price at expiry"} xFmt={x => rs(x, 0)} yFmt={y => (Math.abs(y) >= 1000 ? `${y < 0 ? "−" : ""}₹${nf(Math.abs(y) / 1000, 1)}k` : rs(y, 0))}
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

/* ── Calculators ─────────────────────────────────────────────────────────────
   in: [key, label, default]; out: v => number; bands: [upper limit, label, tone], scale: [min, max] */
const G = "var(--pos)", W = "var(--amber)", X = "var(--neg)", N1 = "var(--line2)", N2 = "var(--s1)";
const x1 = v => `${nf(v, 1, 1)}x`, x2 = v => `${nf(v, 2, 2)}x`, pc = v => `${nf(v, 1, 1)}%`, dd = v => `${nf(v, 0)} days`, cr = v => (v == null || !Number.isFinite(v) ? "—" : `${v < 0 ? "−" : ""}₹${nf(Math.abs(v), Math.abs(v) >= 1000 ? 0 : 2)} cr`);
const INF = Infinity;
const CALC = {
    "pe-ratio": { in: [["p", "Share price (₹)", 500], ["e", "EPS, last 12 months (₹)", 25]], out: v => (v.e > 0 ? v.p / v.e : null), f: x1, say: (r, v) => (r == null ? "P/E has no meaning when EPS is zero or negative." : <>You pay ₹{nf(r, 1)} for each ₹1 of yearly profit. If profit never grew, it would take about {nf(r, 0)} years to earn back {rs(v.p)}.</>) },
    "pb-ratio": { in: [["m", "Market cap (₹ cr)", 6000], ["e", "Shareholders' equity (₹ cr)", 2000]], out: v => (v.e > 0 ? v.m / v.e : null), f: x1, scale: [0, 8], bands: [[1, "Below its net assets", N2], [3, "Typical of lenders and heavy industry", N1], [5, "Above average", N1], [INF, "Priced for strong returns", N2]] },
    "ps-ratio": { in: [["m", "Market cap (₹ cr)", 3000], ["s", "Yearly revenue (₹ cr)", 1500], ["n", "Net margin (%)", 8]], out: v => div(v.m, v.s), f: x1, say: (r, v) => (v.n > 0 && r != null ? <>At a net margin of {nf(v.n)}%, this equals a P/E of <B>{nf(r / (v.n / 100), 1)}</B>.</> : null) },
    "ev-ebitda": { in: [["m", "Market cap (₹ cr)", 8000], ["d", "Total debt (₹ cr)", 2500], ["c", "Cash (₹ cr)", 500], ["e", "EBITDA (₹ cr)", 1000]], out: v => (v.e > 0 ? (v.m + v.d - v.c) / v.e : null), f: x1, scale: [0, 25], bands: [[8, "Low end", N2], [15, "Broad middle range", N1], [INF, "Growth or quality priced in", N2]], say: (r, v) => <>Enterprise value is {cr(v.m + v.d - v.c)}.</> },
    "peg-ratio": { in: [["p", "P/E ratio", 30], ["g", "Expected yearly profit growth (%)", 20]], out: v => (v.g > 0 ? v.p / v.g : null), f: v => nf(v, 2, 2), scale: [0, 3], bands: [[1, "Paying less than the growth rate", G], [2, "Growth is mostly priced in", W], [INF, "Expensive for its growth", X]] },
    "dividend-yield": { in: [["d", "Dividend per share, yearly (₹)", 12], ["p", "Share price (₹)", 400]], out: v => div(v.d * 100, v.p), f: v => `${nf(v, 2, 2)}%`, say: (r, v) => (r ? <>₹1 lakh invested at this price would pay about <B>{rs(1000 * r, 0)}</B> a year, before tax.</> : null) },
    "earnings-yield": { in: [["e", "EPS (₹)", 20], ["p", "Share price (₹)", 500], ["b", "10-year bond yield (%)", 7]], out: v => div(v.e * 100, v.p), f: v => `${nf(v, 2, 2)}%`, say: (r, v) => (r == null ? null : r >= v.b ? "That is at or above the bond yield, before any growth." : <>That is {nf(v.b - r, 1)} points below the bond yield. Profit growth has to make up the difference.</>) },
    eps: { in: [["n", "Net profit (₹ cr)", 240], ["f", "Preference dividend (₹ cr)", 0], ["s", "Shares (cr)", 12]], out: v => div(v.n - v.f, v.s), f: rs },
    "market-cap": { in: [["p", "Share price (₹)", 850], ["s", "Total shares (cr)", 40]], out: v => v.p * v.s, f: cr },
    "enterprise-value": { in: [["m", "Market cap (₹ cr)", 5000], ["d", "Total debt (₹ cr)", 1800], ["c", "Cash (₹ cr)", 600]], out: v => v.m + v.d - v.c, f: cr, say: (r, v) => (v.d > v.c ? `Net debt adds ${cr(v.d - v.c)} to the price of the business.` : `Net cash takes ${cr(v.c - v.d)} off the price of the business.`) },
    "book-value": { in: [["a", "Total assets (₹ cr)", 5000], ["l", "Total liabilities (₹ cr)", 3200], ["s", "Shares (cr)", 20]], out: v => div(v.a - v.l, v.s), f: rs, label: "Book value per share", say: (r, v) => `Shareholders' equity is ${cr(v.a - v.l)}.` },
    "intrinsic-value": { in: [["c", "Free cash flow this year (₹ cr)", 100], ["g", "Growth for 10 years (%)", 12], ["t", "Growth after that (%)", 5], ["r", "Discount rate (%)", 12]], label: "Value of the business today",
        out: v => { if (v.r <= v.t) return null; let c = v.c, s = 0; for (let i = 1; i <= 10; i++) { c *= 1 + v.g / 100; s += c / (1 + v.r / 100) ** i; } return s + (c * (1 + v.t / 100)) / ((v.r - v.t) / 100) / (1 + v.r / 100) ** 10; }, f: cr,
        say: (r, v) => { if (r == null) return "The discount rate must be higher than the long-term growth rate."; const d = CALC["intrinsic-value"].out({ ...v, r: v.r + 1 }); return <>Raise the discount rate by one point and the value drops to <B>{cr(d)}</B>, or {nf((1 - d / r) * 100, 0)}% less. That is why this is a range, not a number.</>; } },
    "gross-margin": { in: [["r", "Revenue (₹ cr)", 1000], ["c", "Cost of goods sold (₹ cr)", 620]], out: v => div((v.r - v.c) * 100, v.r), f: pc },
    "ebitda-margin": { in: [["r", "Revenue (₹ cr)", 1000], ["e", "EBITDA (₹ cr)", 180]], out: v => div(v.e * 100, v.r), f: pc },
    "net-margin": { in: [["r", "Revenue (₹ cr)", 1000], ["n", "Net profit (₹ cr)", 90]], out: v => div(v.n * 100, v.r), f: pc, say: r => (r == null ? null : <>From every ₹100 of sales, {r >= 0 ? <>₹{nf(r, 1)} is left for shareholders</> : <>₹{nf(-r, 1)} is lost</>}.</>) },
    roe: { in: [["n", "Net profit (₹ cr)", 180], ["r", "Revenue (₹ cr)", 2000], ["a", "Total assets (₹ cr)", 1800], ["e", "Shareholders' equity (₹ cr)", 1000]], out: v => (v.e > 0 ? (v.n / v.e) * 100 : null), f: pc, scale: [0, 30], bands: [[10, "Low", X], [15, "Acceptable", W], [INF, "Good, if it lasts", G]], say: (r, v) => <>Net margin {nf(div(v.n * 100, v.r), 1)}% × asset turnover {nf(div(v.r, v.a), 2)} × leverage {nf(div(v.a, v.e), 2)}.</> },
    roce: { in: [["b", "EBIT (₹ cr)", 300], ["e", "Shareholders' equity (₹ cr)", 1200], ["d", "Borrowings (₹ cr)", 600], ["i", "Interest rate on loans (%)", 9]], out: v => div(v.b * 100, v.e + v.d), f: pc, scale: [0, 30], bands: [[10, "Low", X], [15, "Fair", W], [INF, "Good", G]], say: (r, v) => (r == null ? null : r > v.i ? "It earns more than its loans cost, so borrowing to grow helps shareholders." : "It earns less than its loans cost, so borrowing to grow hurts shareholders.") },
    roa: { in: [["n", "Net profit (₹ cr)", 150], ["a", "Average total assets (₹ cr)", 10000]], out: v => div(v.n * 100, v.a), f: v => `${nf(v, 2, 2)}%` },
    "asset-turnover": { in: [["r", "Revenue (₹ cr)", 2400], ["a", "Average total assets (₹ cr)", 1600]], out: v => div(v.r, v.a), f: x2, say: r => (r == null ? null : <>Each ₹1 of assets produces ₹{nf(r, 2)} of sales a year.</>) },
    "debt-to-equity": { in: [["d", "Total borrowings (₹ cr)", 800], ["e", "Shareholders' equity (₹ cr)", 1000]], out: v => (v.e > 0 ? v.d / v.e : null), f: x2, scale: [0, 3], bands: [[0.5, "Conservative", G], [1, "Moderate", G], [2, "Needs steady cash flow", W], [INF, "High for most companies", X]] },
    "interest-coverage": { in: [["e", "EBIT (₹ cr)", 250], ["i", "Interest expense (₹ cr)", 60]], out: v => (v.i > 0 ? v.e / v.i : null), f: x1, scale: [0, 8], bands: [[1.5, "Fragile", X], [3, "Watch closely", W], [INF, "Comfortable", G]], say: r => (r == null ? "No interest to cover." : r > 1 ? <>Operating profit could fall by <B>{nf((1 - 1 / r) * 100, 0)}%</B> before it no longer covered the interest.</> : "Operating profit does not cover the interest bill.") },
    "current-ratio": { in: [["a", "Current assets (₹ cr)", 900], ["l", "Current liabilities (₹ cr)", 600]], out: v => div(v.a, v.l), f: x2, scale: [0, 4], bands: [[1, "Bills exceed short-term assets", X], [1.2, "Tight", W], [3, "Comfortable", G], [INF, "Money may be sitting idle", W]] },
    "quick-ratio": { in: [["a", "Current assets (₹ cr)", 900], ["i", "Inventory (₹ cr)", 350], ["l", "Current liabilities (₹ cr)", 600]], out: v => div(v.a - v.i, v.l), f: x2, scale: [0, 2], bands: [[0.5, "Depends on selling stock", X], [1, "Common in manufacturing", W], [INF, "Covers bills from liquid assets", G]], say: (r, v) => <>With inventory included, the current ratio is {nf(div(v.a, v.l), 2, 2)}x.</> },
    "net-debt-ebitda": { in: [["d", "Borrowings (₹ cr)", 1500], ["c", "Cash (₹ cr)", 300], ["e", "EBITDA (₹ cr)", 500]], out: v => (v.e > 0 ? (v.d - v.c) / v.e : null), f: x1, scale: [-1, 6], bands: [[0, "More cash than debt", G], [2, "Comfortable", G], [3.5, "Watch closely", W], [INF, "Heavy", X]] },
    "inventory-days": { in: [["i", "Inventory (₹ cr)", 200], ["c", "Cost of goods sold (₹ cr)", 1200]], out: v => div(v.i * 365, v.c), f: dd, say: r => (r ? <>Stock turns over about {nf(365 / r, 1)} times a year.</> : null) },
    "receivable-days": { in: [["r", "Trade receivables (₹ cr)", 250], ["s", "Revenue (₹ cr)", 1500]], out: v => div(v.r * 365, v.s), f: dd, say: (r, v) => (r ? <>Collecting 10 days sooner would free up <B>{cr((v.s * 10) / 365)}</B> of cash.</> : null) },
    "cash-conversion-cycle": { in: [["i", "Inventory days", 60], ["r", "Receivable days", 45], ["p", "Payable days", 40]], out: v => v.i + v.r - v.p, f: dd, say: r => (r < 0 ? "Suppliers are funding the business." : <>The company funds each sale for {nf(r, 0)} days before the cash returns.</>) },
    ebitda: { in: [["r", "Revenue (₹ cr)", 1000], ["m", "Materials (₹ cr)", 550], ["s", "Salaries (₹ cr)", 120], ["o", "Other operating costs (₹ cr)", 130]], out: v => v.r - v.m - v.s - v.o, f: cr, say: (r, v) => <>That is a margin of {nf(div(r * 100, v.r), 1)}%.</> },
    ebit: { in: [["e", "EBITDA (₹ cr)", 200], ["o", "Other income (₹ cr)", 10], ["d", "Depreciation (₹ cr)", 60]], out: v => v.e + v.o - v.d, f: cr },
    "working-capital": { in: [["a", "Current assets (₹ cr)", 900], ["l", "Current liabilities (₹ cr)", 600], ["g", "Sales growth next year (%)", 20]], out: v => v.a - v.l, f: cr, say: (r, v) => (r > 0 && v.g > 0 ? <>If it grows in step with sales, the company must find another <B>{cr((r * v.g) / 100)}</B> next year.</> : null) },
    "free-cash-flow": { in: [["o", "Cash from operations (₹ cr)", 400], ["c", "Capital expenditure (₹ cr)", 250], ["n", "Net profit (₹ cr)", 220]], out: v => v.o - v.c, f: cr, say: (r, v) => (v.n > 0 ? <>That is {nf((r / v.n) * 100, 0)}% of reported profit.</> : null) },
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

function Interactive({ slug, name }) {
    if (slug === "candlestick") return <CandleBuilder />;
    if (slug === "max-pain") return <MaxPain />;
    if (slug === "diversification") return <Diversify />;
    return <>
        {LIVE[slug] && <LiveChart slug={slug} />}
        {PAYOFF[slug] && <Payoff slug={slug} />}
        {LAB[slug] && <OptionLab slug={slug} />}
        {CALC[slug] && <Calculator slug={slug} name={name} />}
    </>;
}
function Mini({ slug }) { return <div className="lt-mini">{LIVE[slug] ? <LiveChart slug={slug} mini /> : PAYOFF[slug] ? <Payoff slug={slug} mini /> : <OptionLab slug={slug} mini />}</div>; }

/* ── Index ───────────────────────────────────────────────────────────────── */
function rank(t, s) {
    const n = t.term.toLowerCase();
    if (n === s) return 0;
    const a = [...(t.aka || []), ...(t.body?.also || [])].map(x => x.toLowerCase());
    if (a.includes(s)) return 1;
    if (n.startsWith(s) || a.some(x => x.startsWith(s))) return 2;
    if (n.includes(s) || a.some(x => x.includes(s))) return 3;
    return s.length > 2 && t.def.toLowerCase().includes(s) ? 4 : 9;
}
export function TermIndex({ guides, extras, go, Icon, initial: q0, status, onRetry }) {
    const [q, setQ] = useState(q0 || "");
    const s = q.trim().toLowerCase();
    const day = useMemo(() => { const v = guides.filter(g => LIVE[g.slug] || PAYOFF[g.slug] || LAB[g.slug]); return v.length ? v[Math.floor(Date.now() / 864e5) % v.length] : null; }, [guides]);
    const hits = useMemo(() => { if (!s) return null; const f = (l) => l.map(t => [rank(t, s), t]).filter(x => x[0] < 9).sort((a, b) => a[0] - b[0]).map(x => x[1]); return { g: f(guides), e: f(extras) }; }, [s, guides, extras]);
    const open = (slug) => go({ kind: "term", id: slug });
    const grid = (list) => <div className="lt-grid">{list.map(g => <button key={g.slug} type="button" onClick={() => open(g.slug)}><b>{g.term}</b><span>{g.def}</span></button>)}</div>;
    const defs = (list) => <dl className="lt-defs">{list.map(g => <div key={g.kind + g.term}><dt>{g.term}</dt><dd>{g.def}</dd></div>)}</dl>;
    const cats = CATS.map(([id, name]) => [id, name, guides.filter(g => g.category === id)]).filter(c => c[2].length);
    return (
        <div className="lt">
            <style>{CSS}</style>
            <h1>Investing terms, explained</h1>
            <p className="lm-lede">{guides.length ? "Look up any term. Each page says what it means in plain words and how to read it. Most have a live chart or a calculator to try." : "Plain definitions of the words used across the courses."}</p>
            <label className="lm-findbox lt-find"><Icon name="search" size={18} /><input type="search" className="lm-input" value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && hits?.g.length) open(hits.g[0].slug); }} placeholder="RSI, quick ratio, open interest…" aria-label="Search terms" /></label>
            {status === "error" && <div role="alert" className="lm-msg"><span>The full explanations did not load, so only short definitions are shown.</span><button type="button" className="lm-btn" onClick={onRetry}>Try again</button></div>}
            {hits ? <>
                {hits.g.length > 0 && <section className="lt-sec" style={{ marginTop: 32 }}><h2>Explained in full<span>{hits.g.length}</span></h2>{grid(hits.g)}</section>}
                {hits.e.length > 0 && <section className="lt-sec" style={{ marginTop: 32 }}><h2>Short definitions<span>{hits.e.length}</span></h2>{defs(hits.e)}</section>}
                {!hits.g.length && !hits.e.length && <p className="lm-empty">No term matches “{q}”. Try a shorter word or the abbreviation.</p>}
            </> : <>
                {cats.length > 0 && <div className="lt-cats" role="group" aria-label="Jump to a subject">{cats.map(([id, name]) => <button key={id} type="button" onClick={() => document.getElementById(`lt-${id}`)?.scrollIntoView({ behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })}>{name}</button>)}</div>}
                {day && <section className="lt-day" aria-label="Term of the day"><div><p>Term of the day</p><h2>{day.term}</h2><p>{day.def}</p><button type="button" className="lm-cta" onClick={() => open(day.slug)}>Read and try it<Icon name="right" size={16} stroke={2.4} /></button></div><Mini key={day.slug} slug={day.slug} /></section>}
                {cats.map(([id, name, list]) => <section key={id} id={`lt-${id}`} className="lt-sec"><h2>{name}<span>{list.length} terms</span></h2>{grid(list)}</section>)}
                {extras.length > 0 && <section className="lt-sec"><h2>{guides.length ? "More short definitions" : "All terms"}<span>{extras.length}</span></h2>{defs(extras)}</section>}
            </>}
        </div>
    );
}

/* ── One term ────────────────────────────────────────────────────────────── */
export function termHeads(g) {
    const b = g.body;
    return [["what", "What it tells you", b.what?.length], ["formula", "Formula", b.formula], ["read", "How to read it", b.read?.length], ["india", "In India", b.india], ["mistakes", "Common mistakes", b.mistakes?.length], ["versus", "Often compared with", b.versus], ["next", "Keep reading", true]].filter(h => h[2]).map(h => ({ id: `lt-h-${h[0]}`, text: h[1] }));
}
export function TermPage({ guide: g, bySlug, lessons, go, Icon, foot }) {
    const b = g.body, vs = b.versus && bySlug.get(b.versus.slug), rel = (b.related || []).map(s => bySlug.get(s)).filter(Boolean);
    const aka = g.aka.filter(a => !g.term.toLowerCase().includes(a.toLowerCase())).slice(0, 4);
    const go2 = (slug) => go({ kind: "term", id: slug });
    return (
        <article className="lm-art">
            <style>{CSS}</style>
            <div className="lm-crumb lt-crumb"><button type="button" onClick={() => go({ kind: "terms" })}>Terms</button> / {CAT_NAME[g.category]}</div>
            <h1 tabIndex={-1} id="lm-title">{g.term}</h1>
            {aka.length > 0 && <p className="lt-aka">Also called {aka.join(", ")}</p>}
            <p className="lt-short">{g.def}</p>
            <Interactive key={g.slug} slug={g.slug} name={g.term} />
            <div className="lm-txt lt-txt">
                {b.what?.length > 0 && <><h2 id="lt-h-what">What it tells you</h2>{b.what.map((p, i) => <p key={i}>{p}</p>)}</>}
                {b.formula && <><h2 id="lt-h-formula">Formula</h2><figure className="lm-formula" style={{ marginTop: 14 }}><pre style={{ marginTop: 0 }}>{b.formula}</pre>{b.note && <p>{b.note}</p>}</figure></>}
                {b.read?.length > 0 && <><h2 id="lt-h-read">How to read it</h2><dl className="lt-read">{b.read.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></>}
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
export const TermSide = memo(function TermSide({ guide, guides, go, Icon }) {
    return (
        <nav className="lt-side" aria-label="Terms on this subject">
            <button type="button" className="lm-all" style={{ marginBottom: 16 }} onClick={() => go({ kind: "terms" })}><Icon name="list" size={15} />All terms</button>
            <h2>{CAT_NAME[guide.category]}</h2>
            {guides.filter(g => g.category === guide.category).map(g => <button key={g.slug} type="button" className="lm-ln" aria-current={g.slug === guide.slug ? "page" : undefined} onClick={() => go({ kind: "term", id: g.slug })}><span>{g.term}</span></button>)}
        </nav>
    );
});
