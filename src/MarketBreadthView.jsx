import { useState, useEffect, useMemo, useRef, useCallback, memo } from "react";
import { createPortal } from "react-dom";

/* ============================================================================
 * Market Breadth — TechEdge › Market Breadth (presentation only)
 * ----------------------------------------------------------------------------
 * App.jsx's MarketBreadthModule owns the data (market_breadth rows + the
 * industry map it shares with Screens) and renders this view with:
 *   rows        all loaded market_breadth rows, oldest → newest
 *   range       "3M" | "6M" | "1Y" | "2Y" | "3Y" | "5Y"
 *   onRange     setter
 *   loading     true only on a first load with nothing to show
 *   refreshing  background refresh in progress
 *   onRefresh   force a reload
 *   coverage    "5Y" once the long history has arrived (ranges switch instantly)
 * ============================================================================ */

export const BREADTH_RANGES = ["3M", "6M", "1Y", "2Y", "3Y", "5Y"];
export const BREADTH_RANGE_DAYS = { "3M": 92, "6M": 183, "1Y": 366, "2Y": 731, "3Y": 1096, "5Y": 1827 };

const METRICS = [
    { id: "sma20", key: "above_sma20", label: "Above 20 DMA", short: "20D", horizon: "Short term", cap: "sma20" },
    { id: "sma50", key: "above_sma50", label: "Above 50 DMA", short: "50D", horizon: "Medium term", cap: "sma50" },
    { id: "sma150", key: "above_sma150", label: "Above 150 DMA", short: "150D", horizon: "Intermediate", cap: "sma150" },
    { id: "sma200", key: "above_sma200", label: "Above 200 DMA", short: "200D", horizon: "Long term", cap: "sma200" },
    { id: "52high", key: "near_52w_high", label: "Near 52W high", short: "52W Hi", horizon: "New highs", cap: "near_52w_high", hl: true },
    { id: "52low", key: "near_52w_low", label: "Near 52W low", short: "52W Lo", horizon: "New lows", cap: "near_52w_low", hl: true, inverse: true },
];
const CAPS = [
    { id: "all", label: "All" },
    { id: "large", label: "Large" },
    { id: "mid", label: "Mid" },
    { id: "small", label: "Small" },
];
const capKey = (m, cap) => (cap === "all" ? m.key : m.id.startsWith("sma") ? `${cap}_cap_above_${m.id}` : `${cap}_cap_${m.cap}`);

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
        warn: dark ? "#fbbf24" : "#b45309",
        line: dark ? "rgba(255,255,255,0.06)" : "rgba(18,22,31,0.07)",
        grid: dark ? "rgba(148,163,184,0.10)" : "rgba(18,22,31,0.07)",
        series: dark
            ? { sma20: "#38bdf8", sma50: "#818cf8", sma150: "#2dd4bf", sma200: "#fbbf24", hi: "#34d399", lo: "#fb7185", large: "#818cf8", mid: "#fb923c", small: "#4ade80", all: "#e2eaf4", score: "#7aa2f7" }
            : { sma20: "#0284c7", sma50: "#4f46e5", sma150: "#0f766e", sma200: "#b45309", hi: "#0d7a5f", lo: "#b0273e", large: "#4f46e5", mid: "#ea580c", small: "#15803d", all: "#1e3a63", score: "#1e3a63" },
        mono: "'IBM Plex Mono', ui-monospace, monospace",
        sans: "'IBM Plex Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
    };
}
function alpha(hex, a) {
    const n = parseInt(String(hex).replace("#", ""), 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
const metricColor = (tk, m) => (m.id === "52high" ? tk.series.hi : m.id === "52low" ? tk.series.lo : tk.series[m.id]);

// ═════════════════════════════════════════════════════════════════════════════
//  Maths
// ═════════════════════════════════════════════════════════════════════════════

const num = v => (v === null || v === undefined || v === "" || !isFinite(+v) ? null : +v);
const scoreOf = r => {
    const v = [r.above_sma20, r.above_sma50, r.above_sma150, r.above_sma200].map(num).filter(x => x !== null);
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
};
function regime(tk, s) {
    if (s === null) return { label: "No data", tone: tk.muted, note: "" };
    if (s >= 70) return { label: "Broad advance", tone: tk.pos, note: "Most stocks are in uptrends across horizons. Strong participation, though readings above 80 often mark short-term exhaustion." };
    if (s >= 55) return { label: "Healthy", tone: tk.pos, note: "A majority of stocks are trending up. Participation supports the advance." };
    if (s >= 40) return { label: "Mixed", tone: tk.warn, note: "Participation is split. Leadership is narrowing — be selective." };
    if (s >= 25) return { label: "Weak", tone: tk.neg, note: "Most stocks are below their averages. Rallies are narrow; protect capital." };
    return { label: "Washed out", tone: tk.neg, note: "Extremely few stocks are in uptrends. Historically an oversold zone where bottoms form." };
}
const toneFor = (tk, v, inverse, hl) => {
    if (v === null) return tk.muted;
    if (inverse) return v >= 20 ? tk.neg : v >= 10 ? tk.warn : tk.pos;
    if (hl) return v >= 10 ? tk.pos : v >= 4 ? tk.warn : tk.neg;   // share near 52W highs
    return v >= 60 ? tk.pos : v >= 40 ? tk.warn : tk.neg;
};
const fmt = (v, d = 1) => (v === null || v === undefined || !isFinite(v) ? "—" : (+v).toFixed(d));
const fmtD = (v, d = 1) => (v === null || v === undefined || !isFinite(v) ? "—" : `${v > 0 ? "+" : v < 0 ? "\u2212" : "±"}${Math.abs(v).toFixed(d)}`);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dParts = s => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || "")); return m ? { y: +m[1], mo: +m[2] - 1, d: +m[3] } : null; };
const fmtDay = s => { const p = dParts(s); return p ? `${p.d} ${MONTHS[p.mo]} ${p.y}` : String(s || ""); };
const fmtTick = (s, long) => { const p = dParts(s); if (!p) return ""; return long ? `${MONTHS[p.mo]} '${String(p.y).slice(2)}` : `${p.d} ${MONTHS[p.mo]}`; };
function percentileOf(arr, v) {
    const a = arr.filter(x => x !== null);
    if (!a.length || v === null) return null;
    return (100 * a.filter(x => x <= v).length) / a.length;
}
function niceTicks(lo, hi, n = 4) {
    const span = hi - lo;
    if (!(span > 0)) return [lo];
    const raw = span / n, mag = Math.pow(10, Math.floor(Math.log10(raw))), nr = raw / mag;
    const step = (nr < 1.5 ? 1 : nr < 3 ? 2 : nr < 7 ? 5 : 10) * mag;
    const out = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(+v.toFixed(6));
    return out;
}

// ═════════════════════════════════════════════════════════════════════════════
//  Chart
// ═════════════════════════════════════════════════════════════════════════════

function useWidth() {
    const ref = useRef(null);
    const [w, setW] = useState(0);
    useEffect(() => {
        const el = ref.current;
        if (!el) return undefined;
        const m = () => setW(Math.round(el.clientWidth));
        m();
        if (typeof ResizeObserver === "undefined") { window.addEventListener("resize", m); return () => window.removeEventListener("resize", m); }
        const ro = new ResizeObserver(m);
        ro.observe(el);
        return () => ro.disconnect();
    }, []);
    return [ref, w];
}

/**
 * Responsive SVG line chart. Drawn at the container's real pixel width (no
 * viewBox stretching), so text stays crisp and the same size at every width.
 */
const LineChart = memo(function LineChart({ tk, rows, series, height = 260, domain = [0, 100], bands = [], refY = [], compact = false, area = false, valueSuffix = "%" }) {
    const [ref, w] = useWidth();
    const [hov, setHov] = useState(null);
    const raf = useRef(0);
    const PAD = compact ? { l: 30, r: 8, t: 8, b: 20 } : { l: 38, r: 14, t: 10, b: 24 };
    const n = rows.length;

    const [yLo, yHi] = useMemo(() => {
        if (domain !== "auto") return domain;
        let hi = 0;
        rows.forEach(r => series.forEach(s => { const v = num(r[s.key]); if (v !== null && v > hi) hi = v; }));
        const t = niceTicks(0, Math.max(5, hi * 1.1), 4);
        return [0, t[t.length - 1]];
    }, [rows, series, domain]);

    const cw = Math.max(10, w - PAD.l - PAD.r), ch = Math.max(10, height - PAD.t - PAD.b);
    const xOf = useCallback(i => PAD.l + (n <= 1 ? cw / 2 : (i / (n - 1)) * cw), [PAD.l, cw, n]);
    const yOf = useCallback(v => PAD.t + ch - ((v - yLo) / (yHi - yLo || 1)) * ch, [PAD.t, ch, yLo, yHi]);

    const paths = useMemo(() => {
        if (!w || !n) return [];
        // thin very long series to ~1 point per pixel (keeps the last point)
        const stepN = Math.max(1, Math.floor(n / Math.max(60, cw)));
        return series.map(s => {
            let d = "", started = false, first = null, last = null;
            for (let i = 0; i < n; i += stepN) {
                const v = num(rows[i][s.key]);
                if (v === null) { started = false; continue; }
                const x = xOf(i).toFixed(1), y = yOf(v).toFixed(1);
                d += `${started ? "L" : "M"}${x},${y}`; started = true;
                if (first === null) first = x; last = x;
            }
            if ((n - 1) % stepN !== 0) {
                const v = num(rows[n - 1][s.key]);
                if (v !== null) { const x = xOf(n - 1).toFixed(1); d += `${started ? "L" : "M"}${x},${yOf(v).toFixed(1)}`; last = x; if (first === null) first = x; }
            }
            const base = yOf(Math.max(yLo, 0)).toFixed(1);
            return { s, d, fill: (area || s.area) && first !== null ? `${d}L${last},${base}L${first},${base}Z` : null };
        });
    }, [rows, series, w, n, cw, xOf, yOf, yLo, area]);

    const yTicks = domain === "auto" ? niceTicks(yLo, yHi, compact ? 3 : 4) : (compact ? [0, 50, 100] : [0, 25, 50, 75, 100]).filter(v => v >= yLo && v <= yHi);
    const spanDays = n > 1 ? (new Date(rows[n - 1].date) - new Date(rows[0].date)) / 864e5 : 0;
    const xCount = Math.max(2, Math.floor(cw / (compact ? 90 : 110)));
    const xTicks = n > 1 ? Array.from({ length: xCount }, (_, k) => Math.round((k * (n - 1)) / (xCount - 1))) : [0];

    const onMove = e => {
        const rect = e.currentTarget.getBoundingClientRect();
        const px = e.clientX - rect.left;
        cancelAnimationFrame(raf.current);
        raf.current = requestAnimationFrame(() => {
            const i = Math.round(((px - PAD.l) / cw) * (n - 1));
            setHov(i < 0 || i > n - 1 ? null : i);
        });
    };
    useEffect(() => () => cancelAnimationFrame(raf.current), []);
    const hr = hov !== null ? rows[hov] : null;

    return (
        <div ref={ref} className="mb-chart" style={{ height }}>
            {w > 0 && n > 0 && (
                <svg width={w} height={height} onPointerMove={onMove} onPointerLeave={() => setHov(null)} role="img" aria-label={series.map(s => s.label).join(", ")}>
                    <defs>
                        {paths.map(p => p.fill && (
                            <linearGradient key={p.s.key} id={`mbg-${p.s.key}-${height}`} x1="0" y1="0" x2="0" y2="1">
                                <stop offset="0%" stopColor={p.s.color} stopOpacity={tk.dark ? 0.24 : 0.16} />
                                <stop offset="100%" stopColor={p.s.color} stopOpacity="0" />
                            </linearGradient>
                        ))}
                    </defs>
                    {bands.map((b, i) => {
                        const y1 = yOf(Math.min(b.to, yHi)), y2 = yOf(Math.max(b.from, yLo));
                        return y2 > y1 ? <rect key={i} x={PAD.l} y={y1} width={cw} height={y2 - y1} fill={b.color} /> : null;
                    })}
                    {yTicks.map(v => (
                        <g key={v}>
                            <line x1={PAD.l} x2={PAD.l + cw} y1={Math.round(yOf(v)) + 0.5} y2={Math.round(yOf(v)) + 0.5} stroke={tk.grid} />
                            <text x={PAD.l - 7} y={yOf(v) + 3.5} textAnchor="end" fontSize={compact ? 9.5 : 10.5} fill={tk.muted} fontFamily={tk.mono}>{v}</text>
                        </g>
                    ))}
                    {refY.map(r => r >= yLo && r <= yHi && (
                        <line key={r} x1={PAD.l} x2={PAD.l + cw} y1={Math.round(yOf(r)) + 0.5} y2={Math.round(yOf(r)) + 0.5} stroke={tk.muted} strokeOpacity="0.55" strokeDasharray="4 4" />
                    ))}
                    {xTicks.map((i, k) => (
                        <text key={i} x={xOf(i)} y={height - 6} textAnchor={k === 0 ? "start" : k === xTicks.length - 1 ? "end" : "middle"} fontSize={compact ? 9.5 : 10.5} fill={tk.muted} fontFamily={tk.mono}>
                            {fmtTick(rows[i]?.date, spanDays > 200)}
                        </text>
                    ))}
                    {paths.map(p => p.fill && <path key={`f-${p.s.key}`} d={p.fill} fill={`url(#mbg-${p.s.key}-${height})`} />)}
                    {paths.map(p => (
                        <path key={p.s.key} d={p.d} fill="none" stroke={p.s.color} strokeWidth={p.s.width || (compact ? 1.6 : 1.9)} strokeLinejoin="round" strokeLinecap="round" strokeDasharray={p.s.dash} opacity={p.s.opacity ?? 1} />
                    ))}
                    {hov !== null && (
                        <g>
                            <line x1={xOf(hov)} x2={xOf(hov)} y1={PAD.t} y2={PAD.t + ch} stroke={tk.muted} strokeOpacity="0.6" strokeDasharray="3 3" />
                            {series.map(s => { const v = num(hr[s.key]); return v === null ? null : <circle key={s.key} cx={xOf(hov)} cy={yOf(v)} r="3.5" fill={s.color} stroke={tk.card} strokeWidth="1.5" />; })}
                        </g>
                    )}
                </svg>
            )}
            {hr && (
                <div className="mb-tip" style={{ [xOf(hov) > w * 0.6 ? "right" : "left"]: xOf(hov) > w * 0.6 ? w - xOf(hov) + 12 : xOf(hov) + 12 }}>
                    <div className="mb-tip-d">{fmtDay(hr.date)}</div>
                    {series.map(s => (
                        <div key={s.key} className="mb-tip-r"><span><i style={{ background: s.color }} />{s.label}</span><b>{fmt(num(hr[s.key]))}{valueSuffix}</b></div>
                    ))}
                </div>
            )}
        </div>
    );
});

function Spark({ values, color, height = 30 }) {
    const pts = values.filter(v => v !== null);
    if (pts.length < 2) return <svg height={height} width="100%" />;
    const lo = Math.min(...pts), hi = Math.max(...pts), n = values.length;
    let d = "", started = false;
    values.forEach((v, i) => {
        if (v === null) { started = false; return; }
        d += `${started ? "L" : "M"}${((i / (n - 1)) * 100).toFixed(2)},${(height - 2 - ((v - lo) / (hi - lo || 1)) * (height - 4)).toFixed(2)}`;
        started = true;
    });
    return (
        <svg width="100%" height={height} viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" aria-hidden="true" style={{ display: "block", overflow: "visible" }}>
            <path d={d} fill="none" stroke={color} strokeWidth="1.6" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
        </svg>
    );
}

// ═════════════════════════════════════════════════════════════════════════════
//  Styles
// ═════════════════════════════════════════════════════════════════════════════

function Styles({ tk }) {
    const css = `
.mb{--bg:${tk.bg};--card:${tk.card};--bd:${tk.border};--bd2:${tk.borderStrong};--tx:${tk.text};--sub:${tk.sub};--mut:${tk.muted};--ac:${tk.accent};--acInk:${tk.accentInk};
  --line:${tk.line};--field:${tk.dark ? "rgba(255,255,255,.035)" : "#fafaf8"};--hover:${tk.dark ? "rgba(255,255,255,.03)" : "rgba(18,22,31,.025)"};
  --acFill:${tk.dark ? "rgba(122,162,247,.13)" : "rgba(30,58,99,.07)"};--skel:${tk.dark ? "rgba(255,255,255,.06)" : "rgba(18,22,31,.06)"};--skel2:${tk.dark ? "rgba(255,255,255,.11)" : "rgba(18,22,31,.1)"};
  --shadow:${tk.dark ? "0 1px 0 rgba(255,255,255,.03), 0 18px 40px rgba(0,0,0,.28)" : "0 1px 0 rgba(18,22,31,.02), 0 14px 36px rgba(18,22,31,.06)"};
  font-family:${tk.sans};color:var(--tx);background:var(--bg);flex:1;min-height:0;width:100%;overflow:auto;-webkit-font-smoothing:antialiased;font-size:14px}
.mb *{box-sizing:border-box}
.mb button{font-family:inherit}
.mb-wrap{max-width:1440px;margin:0 auto;padding:26px 28px 56px}
.mb-mono{font-family:${tk.mono};font-variant-numeric:tabular-nums}
.mb-eyebrow{font:600 10.5px/1 ${tk.mono};letter-spacing:.16em;text-transform:uppercase;color:var(--ac)}
.mb-head{display:flex;align-items:flex-end;justify-content:space-between;gap:24px;margin-bottom:20px;flex-wrap:wrap}
.mb-h1{font-size:30px;font-weight:600;letter-spacing:-.035em;line-height:1.1;margin:10px 0 8px}
.mb-lede{font-size:13.5px;line-height:1.65;color:var(--sub);max-width:620px;margin:0}
.mb-headr{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.mb-chip{display:inline-flex;align-items:center;gap:8px;height:34px;padding:0 13px;border-radius:9px;border:1px solid var(--bd);background:var(--card);font-size:12.5px;color:var(--sub);white-space:nowrap}
.mb-chip b{color:var(--tx);font:600 12px ${tk.mono}}
.mb-dot{width:7px;height:7px;border-radius:50%;background:${tk.pos}}
.mb-dot.busy{animation:mb-pulse 1.1s ease-in-out infinite}
@keyframes mb-pulse{50%{opacity:.25}}
.mb-btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;height:34px;padding:0 12px;border-radius:9px;border:1px solid var(--bd);background:var(--card);color:var(--tx);font-size:12.5px;font-weight:600;cursor:pointer;white-space:nowrap}
.mb-btn:hover{border-color:var(--bd2)}
.mb-btn.ico{width:30px;height:30px;padding:0;color:var(--sub)}
.mb-seg{display:inline-flex;padding:3px;border-radius:10px;background:var(--field);border:1px solid var(--bd);gap:2px}
.mb-seg button{height:28px;padding:0 11px;border:none;border-radius:7px;background:transparent;color:var(--sub);font-size:12px;font-weight:600;cursor:pointer;white-space:nowrap;display:inline-flex;align-items:center;gap:6px}
.mb-seg button:hover{color:var(--tx)}
.mb-seg button.on{background:var(--card);color:var(--tx);box-shadow:0 1px 2px rgba(0,0,0,.08),0 0 0 1px var(--bd)}
.mb-seg button i{width:8px;height:3px;border-radius:2px}
.mb-seg.sm button{height:24px;padding:0 9px;font-size:11.5px}

.mb-card{border:1px solid var(--bd);border-radius:14px;background:var(--card);box-shadow:var(--shadow);min-width:0;position:relative}
.mb-card-h{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:13px 16px;border-bottom:1px solid var(--line);flex-wrap:wrap}
.mb-card-t{font-size:14px;font-weight:600;letter-spacing:-.01em}
.mb-card-s{font-size:12px;color:var(--mut);margin-top:2px}
.mb-card-b{padding:14px 16px 12px}

/* top row */
.mb-top{display:grid;grid-template-columns:minmax(0,1.05fr) minmax(0,1.6fr);gap:14px;margin-bottom:14px}
.mb-reg{padding:18px 18px 16px;overflow:hidden}
.mb-reg-glow{position:absolute;inset:0;pointer-events:none;background:radial-gradient(110% 70% at 100% 0%,var(--rc) 0%,transparent 60%);opacity:${tk.dark ? .14 : .08};border-radius:14px}
.mb-reg-l{font:600 10.5px/1 ${tk.mono};letter-spacing:.14em;text-transform:uppercase;color:var(--mut)}
.mb-reg-main{display:flex;align-items:center;gap:16px;margin-top:14px;position:relative}
.mb-reg-v{font:600 40px/1 ${tk.mono};letter-spacing:-.05em}
.mb-reg-v small{font-size:15px;color:var(--mut);margin-left:2px;letter-spacing:0}
.mb-reg-name{font-size:17px;font-weight:600;letter-spacing:-.02em}
.mb-reg-d{display:flex;gap:10px;margin-top:5px;font:600 11.5px ${tk.mono}}
.mb-reg-note{font-size:12.5px;line-height:1.55;color:var(--sub);margin:12px 0 0;position:relative}
.mb-meter{position:relative;height:8px;border-radius:4px;margin-top:14px;background:linear-gradient(90deg,${tk.neg} 0%,${tk.neg} 25%,${tk.warn} 40%,${tk.warn} 55%,${tk.pos} 70%,${tk.pos} 100%);opacity:.9}
.mb-meter i{position:absolute;top:-4px;width:4px;height:16px;border-radius:2px;background:var(--tx);box-shadow:0 0 0 2px var(--card);transform:translateX(-50%)}
.mb-meter-l{display:flex;justify-content:space-between;font:500 10px ${tk.mono};color:var(--mut);margin-top:6px}
.mb-reg-spark{margin-top:12px;position:relative}
.mb-ins{list-style:none;margin:14px 0 0;padding:12px 0 0;border-top:1px solid var(--line);display:flex;flex-direction:column;gap:8px;position:relative}
.mb-ins li{display:flex;gap:9px;font-size:12.5px;line-height:1.5;color:var(--sub)}
.mb-ins li i{width:6px;height:6px;border-radius:50%;margin-top:7px;flex-shrink:0}
.mb-ins b{color:var(--tx);font-weight:600}

.mb-kpis{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
.mb-kpi{text-align:left;padding:13px 14px 10px;border-radius:12px;border:1px solid var(--bd);background:var(--card);box-shadow:var(--shadow);cursor:pointer;min-width:0;color:var(--tx);transition:border-color .15s,transform .15s;display:flex;flex-direction:column}
.mb-kpi:hover{border-color:var(--bd2);transform:translateY(-1px)}
.mb-kpi-top{display:flex;align-items:center;justify-content:space-between;gap:8px}
.mb-kpi-l{font-size:12px;font-weight:600;color:var(--sub);display:flex;align-items:center;gap:7px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mb-kpi-l i{width:8px;height:8px;border-radius:2px;flex-shrink:0}
.mb-kpi-h{font:500 10px ${tk.mono};letter-spacing:.08em;text-transform:uppercase;color:var(--mut);white-space:nowrap}
.mb-kpi-v{display:flex;align-items:baseline;gap:8px;margin-top:9px}
.mb-kpi-v b{font:600 24px/1 ${tk.mono};letter-spacing:-.04em}
.mb-kpi-v span{font:600 11.5px ${tk.mono}}
.mb-kpi-f{display:flex;justify-content:space-between;gap:6px;margin-top:8px;font:500 10.5px ${tk.mono};color:var(--mut)}
.mb-kpi-sp{margin-top:8px;flex:1;display:flex;align-items:center;min-height:30px}
.mb-kpi-sp>svg{height:100%;max-height:56px}

/* rows */
.mb-row2{display:grid;grid-template-columns:minmax(0,1.35fr) minmax(0,1fr);gap:14px;margin-top:14px}
.mb-chart{position:relative;width:100%;touch-action:pan-y}
.mb-chart svg{display:block;cursor:crosshair}
.mb-tip{position:absolute;top:6px;z-index:5;pointer-events:none;min-width:150px;padding:9px 11px;border-radius:10px;border:1px solid var(--bd);background:${tk.dark ? "rgba(11,20,36,.97)" : "rgba(255,255,255,.98)"};box-shadow:${tk.dark ? "0 12px 28px rgba(0,0,0,.5)" : "0 12px 28px rgba(18,22,31,.14)"}}
.mb-tip-d{font:600 10.5px ${tk.mono};letter-spacing:.06em;text-transform:uppercase;color:var(--mut);margin-bottom:6px}
.mb-tip-r{display:flex;justify-content:space-between;align-items:center;gap:14px;font-size:12px;padding:2px 0}
.mb-tip-r span{display:flex;align-items:center;gap:6px;color:var(--sub)}
.mb-tip-r i{width:8px;height:3px;border-radius:2px}
.mb-tip-r b{font:600 12px ${tk.mono}}
.mb-legend{display:flex;gap:14px;flex-wrap:wrap;font-size:11.5px;color:var(--sub);padding:0 16px 12px}
.mb-legend span{display:inline-flex;align-items:center;gap:6px}
.mb-legend i{width:14px;height:3px;border-radius:2px}
.mb-legend em{font-style:normal;font:600 11.5px ${tk.mono};color:var(--tx)}

/* cap heatmap */
.mb-heat{width:100%;border-collapse:separate;border-spacing:4px;font-size:12.5px;table-layout:fixed}
.mb-heat th{font:600 10px/1.2 ${tk.mono};letter-spacing:.06em;text-transform:uppercase;color:var(--mut);padding:2px 2px 6px;text-align:center;white-space:nowrap}
.mb-heat th:first-child{text-align:left;width:62px}
.mb-heat td{border-radius:8px;text-align:center;padding:9px 2px 7px;vertical-align:middle}
.mb-heat td:first-child{text-align:left;padding-left:2px;font-weight:600;font-size:12.5px}
.mb-heat td b{display:block;font:600 13px/1 ${tk.mono}}
.mb-heat td span{display:block;font:500 10px/1 ${tk.mono};margin-top:4px;opacity:.8}
.mb-note{font-size:11.5px;color:var(--mut);line-height:1.5;margin-top:8px}

/* small multiples */
.mb-sec-h{display:flex;align-items:flex-end;justify-content:space-between;gap:12px;margin:26px 2px 12px}
.mb-sec-t{font-size:15px;font-weight:600;letter-spacing:-.015em}
.mb-sec-s{font-size:12px;color:var(--mut);margin-top:3px}
.mb-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}
.mb-mini-h{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;padding:13px 14px 4px}
.mb-mini-t{font-size:12.5px;font-weight:600;color:var(--sub);display:flex;align-items:center;gap:7px}
.mb-mini-t i{width:8px;height:8px;border-radius:2px}
.mb-mini-v{display:flex;align-items:baseline;gap:8px;margin-top:6px}
.mb-mini-v b{font:600 20px/1 ${tk.mono};letter-spacing:-.03em}
.mb-mini-v span{font:600 11px ${tk.mono}}
.mb-mini-c{padding:0 10px 4px 6px}
.mb-mini-f{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 12px 12px}

/* modal */
.mb-ovl{position:fixed;inset:0;z-index:4000;background:${tk.dark ? "rgba(2,6,14,.7)" : "rgba(18,22,31,.4)"};backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:20px}
.mb-modal{width:min(1180px,100%);max-height:calc(100vh - 40px);overflow:auto;background:var(--card);border:1px solid var(--bd);border-radius:16px;box-shadow:0 30px 80px rgba(0,0,0,.35);animation:mb-in .18s ease both}
@keyframes mb-in{from{opacity:0;transform:translateY(8px) scale(.99)}to{opacity:1;transform:none}}

.mb-sk{border-radius:12px;background:linear-gradient(90deg,var(--skel) 25%,var(--skel2) 50%,var(--skel) 75%);background-size:200% 100%;animation:mb-sh 1.4s ease-in-out infinite}
@keyframes mb-sh{0%{background-position:200% 0}100%{background-position:-200% 0}}
.mb-foot{margin-top:16px;font-size:12px;line-height:1.6;color:var(--mut)}

@media (max-width:1180px){.mb-top{grid-template-columns:minmax(0,1fr)}.mb-row2{grid-template-columns:minmax(0,1fr)}.mb-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media (max-width:767px){
  .mb-wrap{padding:16px 12px 40px}
  .mb-head{flex-direction:column;align-items:stretch;gap:12px;margin-bottom:14px}
  .mb-h1{font-size:23px;margin:8px 0 6px}
  .mb-lede{font-size:13px}
  .mb-headr .mb-seg{width:100%}
  .mb-headr .mb-seg button{flex:1;justify-content:center}
  .mb-kpis{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
  .mb-kpi{padding:11px 12px 9px}
  .mb-kpi-v b{font-size:20px}
  .mb-kpi-h{display:none}
  .mb-reg-v{font-size:34px}
  .mb-grid{grid-template-columns:minmax(0,1fr)}
  .mb-card-h{padding:12px 14px}
  .mb-heat{border-spacing:3px}
  .mb-heat td b{font-size:12px}
  .mb-modal{border-radius:14px}
}
@media (prefers-reduced-motion:reduce){.mb *{animation:none!important;transition:none!important}}
`;
    return <style>{css}</style>;
}

const IC = {
    refresh: <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-3-6.7" /><polyline points="21 3 21 9 15 9" /></svg>,
    expand: <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" /></svg>,
    x: <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><line x1="6" y1="6" x2="18" y2="18" /><line x1="18" y1="6" x2="6" y2="18" /></svg>,
};

// ═════════════════════════════════════════════════════════════════════════════
//  Sections
// ═════════════════════════════════════════════════════════════════════════════

function CapToggle({ value, onToggle, small }) {
    return (
        <div className={`mb-seg${small ? " sm" : ""}`} role="group" aria-label="Market cap">
            {CAPS.map(c => (
                <button key={c.id} type="button" className={value.has(c.id) ? "on" : ""} aria-pressed={value.has(c.id)} onClick={() => onToggle(c.id)}>{c.label}</button>
            ))}
        </div>
    );
}
const capSeries = (tk, m, segs) => CAPS.filter(c => segs.has(c.id)).map(c => ({
    key: capKey(m, c.id), label: c.label, color: c.id === "all" ? metricColor(tk, m) : tk.series[c.id],
}));

function FullscreenModal({ tk, m, rows, segs, onToggle, onClose, range }) {
    useEffect(() => {
        const k = e => { if (e.key === "Escape") onClose(); };
        window.addEventListener("keydown", k);
        const prev = document.body.style.overflow;
        document.body.style.overflow = "hidden";
        return () => { window.removeEventListener("keydown", k); document.body.style.overflow = prev; };
    }, [onClose]);
    const series = capSeries(tk, m, segs);
    const last = rows[rows.length - 1];
    const prev = rows[rows.length - 2];
    const v = last ? num(last[m.key]) : null;
    const d = v !== null && prev ? v - num(prev[m.key]) : null;
    const h = typeof window !== "undefined" ? Math.max(320, Math.min(560, window.innerHeight - 260)) : 460;
    return createPortal(
        <div className="mb mb-ovl" style={{ overflow: "hidden", height: "100%" }} onClick={onClose}>
            <div className="mb-modal" role="dialog" aria-modal="true" aria-label={m.label} onClick={e => e.stopPropagation()}>
                <div className="mb-card-h">
                    <div>
                        <div className="mb-reg-l">{m.horizon} · {range}</div>
                        <div style={{ display: "flex", alignItems: "baseline", gap: 10, marginTop: 8 }}>
                            <span className="mb-card-t" style={{ fontSize: 18 }}>{m.label}</span>
                            <span className="mb-mono" style={{ fontSize: 20, fontWeight: 600, color: toneFor(tk, v, m.inverse, m.hl) }}>{fmt(v)}%</span>
                            <span className="mb-mono" style={{ fontSize: 12, fontWeight: 600, color: d === null ? tk.muted : (d >= 0) !== !!m.inverse ? tk.pos : tk.neg }}>{fmtD(d)} 1D</span>
                        </div>
                    </div>
                    <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                        <CapToggle value={segs} onToggle={onToggle} />
                        <button type="button" className="mb-btn ico" onClick={onClose} aria-label="Close">{IC.x}</button>
                    </div>
                </div>
                <div style={{ padding: "12px 8px 6px 4px" }}>
                    <LineChart tk={tk} rows={rows} series={series} height={h} domain={m.hl ? "auto" : [0, 100]} refY={m.hl ? [] : [50]} area={series.length === 1} />
                </div>
                <div className="mb-legend">{series.map(s => <span key={s.key}><i style={{ background: s.color }} />{s.label} <em>{fmt(num(last?.[s.key]))}%</em></span>)}</div>
            </div>
        </div>,
        document.body
    );
}

// ═════════════════════════════════════════════════════════════════════════════
//  View
// ═════════════════════════════════════════════════════════════════════════════

export default function MarketBreadthView({ T, rows: allRows, range, onRange, loading, refreshing, onRefresh, coverage }) {
    const tk = useMemo(() => makeTokens(T), [T]);
    const [lines, setLines] = useState(() => new Set(["sma20", "sma50", "sma200"]));
    const [segs, setSegs] = useState(() => Object.fromEntries(METRICS.map(m => [m.id, new Set(["all"])])));
    const [full, setFull] = useState(null);
    const [phone, setPhone] = useState(() => typeof window !== "undefined" && window.innerWidth < 768);
    useEffect(() => {
        const on = () => setPhone(window.innerWidth < 768);
        window.addEventListener("resize", on);
        return () => window.removeEventListener("resize", on);
    }, []);

    // rows for the selected range, measured back from the latest session
    const rows = useMemo(() => {
        const r = (allRows || []).filter(x => x && x.date);
        if (!r.length) return r;
        const end = new Date(r[r.length - 1].date);
        const from = new Date(end.getTime() - (BREADTH_RANGE_DAYS[range] || 366) * 864e5).toISOString().slice(0, 10);
        return r.filter(x => String(x.date).slice(0, 10) >= from);
    }, [allRows, range]);
    const withScore = useMemo(() => rows.map(r => ({ ...r, __score: scoreOf(r), __net: (num(r.near_52w_high) ?? 0) - (num(r.near_52w_low) ?? 0) })), [rows]);

    const last = withScore[withScore.length - 1] || null;
    const ago = k => withScore[Math.max(0, withScore.length - 1 - k)] || null;
    const score = last ? last.__score : null;
    const reg = regime(tk, score);
    const d1w = last && ago(5) ? score - ago(5).__score : null;
    const d1m = last && ago(21) ? score - ago(21).__score : null;

    const toggleSeg = useCallback((mid, cap) => setSegs(prev => {
        const cur = new Set(prev[mid]);
        if (cap === "all") return { ...prev, [mid]: new Set(["all"]) };
        cur.delete("all");
        if (cur.has(cap)) cur.delete(cap); else cur.add(cap);
        return { ...prev, [mid]: cur.size ? cur : new Set(["all"]) };
    }), []);
    const toggleLine = id => setLines(prev => {
        const n = new Set(prev);
        if (n.has(id)) { if (n.size > 1) n.delete(id); } else n.add(id);
        return n;
    });

    // insights
    const insights = useMemo(() => {
        if (!last) return [];
        const out = [];
        const v = k => num(last[k]);
        const s20 = v("above_sma20"), s200 = v("above_sma200");
        const w20 = ago(5) ? s20 - num(ago(5).above_sma20) : null;
        if (s20 !== null && s200 !== null) {
            if (s20 - s200 >= 12) out.push({ c: tk.pos, t: <>Short-term breadth is <b>ahead of the long-term trend</b> ({fmt(s20, 0)}% above 20 DMA vs {fmt(s200, 0)}% above 200 DMA) — a fresh thrust.</> });
            else if (s200 - s20 >= 12) out.push({ c: tk.neg, t: <>Short-term breadth is <b>lagging the long-term trend</b> ({fmt(s20, 0)}% vs {fmt(s200, 0)}%) — a pullback inside the trend.</> });
        }
        if (w20 !== null && Math.abs(w20) >= 8) out.push({ c: w20 > 0 ? tk.pos : tk.neg, t: <>Stocks above 20 DMA <b>{w20 > 0 ? "rose" : "fell"} {fmt(Math.abs(w20), 0)} pts</b> this week.</> });
        const hi = v("near_52w_high"), lo = v("near_52w_low");
        if (hi !== null && lo !== null) {
            const ratio = lo > 0 ? hi / lo : null;
            out.push({ c: hi >= lo ? tk.pos : tk.neg, t: hi >= lo
                ? <>Stocks near 52W highs <b>outnumber those near lows{ratio && ratio >= 1.5 ? ` ${fmt(ratio, 1)} to 1` : ""}</b> ({fmt(hi, 1)}% vs {fmt(lo, 1)}%).</>
                : <>Stocks near 52W lows <b>outnumber those near highs</b> ({fmt(lo, 1)}% vs {fmt(hi, 1)}%).</> });
        }
        const L = num(last.large_cap_above_sma200), S = num(last.small_cap_above_sma200);
        if (L !== null && S !== null && Math.abs(L - S) >= 10) out.push({ c: tk.series.large, t: <><b>{L > S ? "Large caps lead" : "Small caps lead"}</b> on the long-term trend: {fmt(Math.max(L, S), 0)}% above 200 DMA vs {fmt(Math.min(L, S), 0)}% for {L > S ? "small" : "large"} caps.</> });
        return out.slice(0, 4);
    }, [last, withScore]); // eslint-disable-line react-hooks/exhaustive-deps

    if (loading && !withScore.length) return (
        <div className="mb"><Styles tk={tk} />
            <div className="mb-wrap" aria-busy="true">
                <div className="mb-sk" style={{ width: 200, height: 12 }} /><div className="mb-sk" style={{ width: 320, height: 30, marginTop: 14 }} />
                <div className="mb-top" style={{ marginTop: 26 }}><div className="mb-sk" style={{ height: 360 }} /><div className="mb-sk" style={{ height: 360 }} /></div>
                <div className="mb-sk" style={{ height: 380 }} />
            </div>
        </div>
    );

    const mainSeries = METRICS.filter(m => !m.hl && lines.has(m.id)).map(m => ({ key: m.key, label: m.short, color: tk.series[m.id] }));
    const hlSeries = [
        { key: "near_52w_high", label: "Near 52W high", color: tk.series.hi, area: true },
        { key: "near_52w_low", label: "Near 52W low", color: tk.series.lo, area: true },
    ];
    const heatCols = METRICS;
    const heatRows = [
        { id: "large", label: "Large" }, { id: "mid", label: "Mid" }, { id: "small", label: "Small" }, { id: "all", label: "All" },
    ];
    const cellBg = (m, v) => {
        if (v === null) return "transparent";
        const t = m.hl ? Math.min(1, v / 30) : v / 100;
        const good = m.inverse ? 1 - t : t;
        const hue = Math.round(good * 140);
        return `hsla(${hue}, ${tk.dark ? 60 : 58}%, ${tk.dark ? 45 : 50}%, ${tk.dark ? 0.12 + 0.2 * Math.abs(good - 0.5) * 2 : 0.1 + 0.16 * Math.abs(good - 0.5) * 2})`;
    };
    const lastSessions = withScore.slice(-60);

    return (
        <div className="mb">
            <Styles tk={tk} />
            <div className="mb-wrap">
                <header className="mb-head">
                    <div>
                        <div className="mb-eyebrow">TechEdge · Market breadth</div>
                        <h1 className="mb-h1">Market Breadth</h1>
                        <p className="mb-lede">How many NSE stocks are actually taking part — trend participation across four horizons, new highs against new lows, and where it’s coming from by market cap.</p>
                    </div>
                    <div className="mb-headr">
                        <span className="mb-chip"><span className={`mb-dot${refreshing ? " busy" : ""}`} />As of <b>{last ? fmtDay(last.date) : "—"}</b></span>
                        <div className="mb-seg" role="tablist" aria-label="Range">
                            {BREADTH_RANGES.map(r => <button key={r} type="button" role="tab" aria-selected={range === r} className={range === r ? "on" : ""} onClick={() => onRange(r)}>{r}</button>)}
                        </div>
                        {!phone && <button type="button" className="mb-btn ico" onClick={onRefresh} aria-label="Refresh" title={coverage ? `History loaded: ${coverage}` : "Refresh"}>{IC.refresh}</button>}
                    </div>
                </header>

                {/* Regime + KPIs */}
                <div className="mb-top">
                    <section className="mb-card mb-reg" style={{ "--rc": reg.tone }} aria-label="Breadth regime">
                        <div className="mb-reg-glow" />
                        <div className="mb-reg-l" style={{ position: "relative" }}>Breadth score · participation regime</div>
                        <div className="mb-reg-main">
                            <div className="mb-reg-v" style={{ color: reg.tone }}>{fmt(score, 0)}<small>/100</small></div>
                            <div style={{ minWidth: 0 }}>
                                <div className="mb-reg-name">{reg.label}</div>
                                <div className="mb-reg-d">
                                    <span style={{ color: d1w === null ? tk.muted : d1w >= 0 ? tk.pos : tk.neg }}>{fmtD(d1w)} 1W</span>
                                    <span style={{ color: d1m === null ? tk.muted : d1m >= 0 ? tk.pos : tk.neg }}>{fmtD(d1m)} 1M</span>
                                </div>
                            </div>
                        </div>
                        <div className="mb-meter" aria-hidden="true"><i style={{ left: `${Math.max(0, Math.min(100, score ?? 0))}%` }} /></div>
                        <div className="mb-meter-l"><span>Washed out</span><span>Mixed</span><span>Broad advance</span></div>
                        <p className="mb-reg-note">{reg.note}</p>
                        <div className="mb-reg-spark" title="Breadth score, last 60 sessions">
                            <Spark values={lastSessions.map(r => r.__score)} color={reg.tone} height={34} />
                        </div>
                        {insights.length > 0 && (
                            <ul className="mb-ins">{insights.map((x, i) => <li key={i}><i style={{ background: x.c }} /><span>{x.t}</span></li>)}</ul>
                        )}
                    </section>

                    <div className="mb-kpis">
                        {METRICS.map(m => {
                            const vals = withScore.map(r => num(r[m.key]));
                            const v = last ? num(last[m.key]) : null;
                            const p1 = ago(1) ? num(ago(1)[m.key]) : null;
                            const p5 = ago(5) ? num(ago(5)[m.key]) : null;
                            const d1 = v !== null && p1 !== null ? v - p1 : null;
                            const d5 = v !== null && p5 !== null ? v - p5 : null;
                            const pct = percentileOf(vals, v);
                            const good = d => d === null ? tk.muted : (d >= 0) !== !!m.inverse ? tk.pos : tk.neg;
                            const c = metricColor(tk, m);
                            return (
                                <button key={m.id} type="button" className="mb-kpi" onClick={() => setFull(m.id)} title={`Open ${m.label}`}>
                                    <span className="mb-kpi-top">
                                        <span className="mb-kpi-l"><i style={{ background: c }} />{m.label}</span>
                                        <span className="mb-kpi-h">{m.horizon}</span>
                                    </span>
                                    <span className="mb-kpi-v">
                                        <b style={{ color: toneFor(tk, v, m.inverse, m.hl) }}>{fmt(v)}%</b>
                                        <span style={{ color: good(d1) }}>{fmtD(d1)}</span>
                                    </span>
                                    <span className="mb-kpi-sp"><Spark values={vals.slice(-60)} color={c} height={40} /></span>
                                    <span className="mb-kpi-f">
                                        <span style={{ color: good(d5) }}>1W {fmtD(d5)}</span>
                                        <span title={`Higher than ${fmt(pct, 0)}% of sessions in ${range}`}>{pct === null ? "—" : `P${fmt(pct, 0)} · ${range}`}</span>
                                    </span>
                                </button>
                            );
                        })}
                    </div>
                </div>

                {/* Trend participation */}
                <section className="mb-card" aria-label="Trend participation">
                    <div className="mb-card-h">
                        <div>
                            <div className="mb-card-t">Trend participation</div>
                            <div className="mb-card-s">% of stocks above each moving average · {range}</div>
                        </div>
                        <div className="mb-seg" role="group" aria-label="Lines">
                            {METRICS.filter(m => !m.hl).map(m => (
                                <button key={m.id} type="button" className={lines.has(m.id) ? "on" : ""} aria-pressed={lines.has(m.id)} onClick={() => toggleLine(m.id)}>
                                    <i style={{ background: tk.series[m.id] }} />{m.short}
                                </button>
                            ))}
                        </div>
                    </div>
                    <div style={{ padding: "12px 6px 4px 2px" }}>
                        <LineChart tk={tk} rows={withScore} series={mainSeries} height={phone ? 240 : 330} refY={[50]}
                            bands={[{ from: 80, to: 100, color: alpha(tk.pos, tk.dark ? 0.07 : 0.05) }, { from: 0, to: 20, color: alpha(tk.neg, tk.dark ? 0.07 : 0.05) }]} />
                    </div>
                    <div className="mb-legend">
                        {mainSeries.map(s => <span key={s.key}><i style={{ background: s.color }} />{s.label} <em>{fmt(num(last?.[s.key]))}%</em></span>)}
                        <span style={{ marginLeft: "auto", color: tk.muted }}>Shaded: above 80 overbought · below 20 oversold</span>
                    </div>
                </section>

                {/* Highs vs lows + cap heatmap */}
                <div className="mb-row2">
                    <section className="mb-card" aria-label="New highs versus new lows">
                        <div className="mb-card-h">
                            <div>
                                <div className="mb-card-t">New highs vs new lows</div>
                                <div className="mb-card-s">% of stocks near their 52-week high and low · {range}</div>
                            </div>
                            <span className="mb-mono" style={{ fontSize: 12.5, fontWeight: 600, color: last && last.__net >= 0 ? tk.pos : tk.neg }}>
                                Net {fmtD(last?.__net)} pts
                            </span>
                        </div>
                        <div style={{ padding: "12px 6px 4px 2px" }}>
                            <LineChart tk={tk} rows={withScore} series={hlSeries} height={phone ? 210 : 250} domain="auto" />
                        </div>
                        <div className="mb-legend">{hlSeries.map(s => <span key={s.key}><i style={{ background: s.color }} />{s.label} <em>{fmt(num(last?.[s.key]))}%</em></span>)}</div>
                    </section>

                    <section className="mb-card" aria-label="Breadth by market cap">
                        <div className="mb-card-h">
                            <div>
                                <div className="mb-card-t">Where participation is</div>
                                <div className="mb-card-s">Latest % by market cap · small figure = change over 1 week</div>
                            </div>
                        </div>
                        <div className="mb-card-b" style={{ overflowX: "auto" }}>
                            <table className="mb-heat">
                                <thead><tr><th>Cap</th>{heatCols.map(m => <th key={m.id}>{m.short}</th>)}</tr></thead>
                                <tbody>
                                    {heatRows.map(r => (
                                        <tr key={r.id}>
                                            <td style={{ color: r.id === "all" ? tk.text : tk.series[r.id] }}>{r.label}</td>
                                            {heatCols.map(m => {
                                                const k = capKey(m, r.id);
                                                const v = last ? num(last[k]) : null;
                                                const p = ago(5) ? num(ago(5)[k]) : null;
                                                const d = v !== null && p !== null ? v - p : null;
                                                return (
                                                    <td key={m.id} style={{ background: cellBg(m, v) }} title={`${r.label} caps · ${m.label}: ${fmt(v)}% (${fmtD(d)} over 1W)`}>
                                                        <b style={{ color: v === null ? tk.muted : tk.text }}>{v === null ? "—" : fmt(v, 0)}</b>
                                                        <span style={{ color: d === null ? tk.muted : (d >= 0) !== !!m.inverse ? tk.pos : tk.neg }}>{fmtD(d, 0)}</span>
                                                    </td>
                                                );
                                            })}
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                            <div className="mb-note">Green = healthy participation, red = weak (for 52W lows the scale is reversed).</div>
                        </div>
                    </section>
                </div>

                {/* Detail panels */}
                <div className="mb-sec-h">
                    <div>
                        <div className="mb-sec-t">Detail panels</div>
                        <div className="mb-sec-s">Each indicator on its own, split by market cap. Open any panel full screen.</div>
                    </div>
                </div>
                <div className="mb-grid">
                    {METRICS.map(m => {
                        const series = capSeries(tk, m, segs[m.id]);
                        const v = last ? num(last[m.key]) : null;
                        const p = ago(1) ? num(ago(1)[m.key]) : null;
                        const d = v !== null && p !== null ? v - p : null;
                        return (
                            <section key={m.id} className="mb-card" aria-label={m.label}>
                                <div className="mb-mini-h">
                                    <div style={{ minWidth: 0 }}>
                                        <div className="mb-mini-t"><i style={{ background: metricColor(tk, m) }} />{m.label}</div>
                                        <div className="mb-mini-v">
                                            <b style={{ color: toneFor(tk, v, m.inverse, m.hl) }}>{fmt(v)}%</b>
                                            <span style={{ color: d === null ? tk.muted : (d >= 0) !== !!m.inverse ? tk.pos : tk.neg }}>{fmtD(d)} 1D</span>
                                        </div>
                                    </div>
                                    <button type="button" className="mb-btn ico" onClick={() => setFull(m.id)} aria-label={`Open ${m.label} full screen`} title="Full screen">{IC.expand}</button>
                                </div>
                                <div className="mb-mini-c">
                                    <LineChart tk={tk} rows={withScore} series={series} height={150} compact domain={m.hl ? "auto" : [0, 100]} refY={m.hl ? [] : [50]} area={series.length === 1} />
                                </div>
                                <div className="mb-mini-f"><CapToggle value={segs[m.id]} onToggle={cap => toggleSeg(m.id, cap)} small /></div>
                            </section>
                        );
                    })}
                </div>

                <p className="mb-foot">
                    Breadth score = average share of stocks above their 20, 50, 150 and 200-day moving averages (0–100). P-values show where today’s reading ranks
                    among all sessions in the selected range (P90 = higher than 90% of them). Near 52W high/low counts stocks trading close to their 52-week extremes.
                </p>
            </div>
            {full && (
                <FullscreenModal tk={tk} m={METRICS.find(x => x.id === full)} rows={withScore} segs={segs[full]} range={range}
                    onToggle={cap => toggleSeg(full, cap)} onClose={() => setFull(null)} />
            )}
        </div>
    );
}
