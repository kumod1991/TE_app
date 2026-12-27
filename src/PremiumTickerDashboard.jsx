import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { STOCK_PAGES, resolveStockPage, stockPath } from "./stockPages";
import { StatementCard, StatementTable, RatioTable, HoldingCard, KeyRatios, useValuationHistory, useHoldingHistory, holdingView } from "./StockStatements";
import StockDocuments from "./StockDocuments";
const StockSegments = React.lazy(() => import("./StockSegments")); // fetched only when the Segments page is opened

// ─── SUPABASE CONFIG ──────────────────────────────────────────────────────────
const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;

// ─── TYPOGRAPHY (matches rest of TradeEdge: IBM Plex, numerics in Mono) ──────
const SANS = "'IBM Plex Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
const MONO = "'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, monospace";

// ─── COLOUR HELPERS ───────────────────────────────────────────────────────────
function hexToRgb(hex) {
    if (!hex || typeof hex !== "string") return null;
    const value = hex.trim().replace("#", "");
    const normalized = value.length === 3 ? value.split("").map(ch => ch + ch).join("") : value;
    if (!/^[0-9a-fA-F]{6}$/.test(normalized)) return null;
    const num = parseInt(normalized, 16);
    return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 };
}
function withAlpha(color, alpha) {
    if (!color) return `rgba(15, 23, 42, ${alpha})`;
    if (color.startsWith("rgba")) return color.replace(/rgba\(([^,]+),([^,]+),([^,]+),[^)]+\)/, `rgba($1,$2,$3,${alpha})`);
    if (color.startsWith("rgb(")) return color.replace("rgb(", "rgba(").replace(")", `, ${alpha})`);
    const rgb = hexToRgb(color);
    return rgb ? `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${alpha})` : color;
}
function luminance(color) {
    const rgb = hexToRgb(color);
    if (!rgb) return 1;
    const ch = c => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * ch(rgb.r) + 0.7152 * ch(rgb.g) + 0.0722 * ch(rgb.b);
}

// Token-driven theme. No glass / blur: flat surfaces, hairline borders, soft shadow.
// Key names panelBorder / subtext / isDark are kept because MarkdownLite reads them.
function buildDashboardTheme(T = {}) {
    const bg = T.bg || "#f4f6f9";
    const isDark = luminance(bg) < 0.35;
    const card = T.card || T.surface || (isDark ? "#101a2c" : "#ffffff");
    const text = T.text || (isDark ? "#f1f5f9" : "#0f172a");
    const muted = T.muted || (isDark ? "#94a3b8" : "#64748b");
    const subtext = T.subtext || muted;
    const border = T.border || (isDark ? "rgba(148,163,184,0.18)" : "rgba(15,23,42,0.09)");
    const accent = T.accent || (isDark ? "#7dd3fc" : "#2563eb");
    return {
        ...T, bg, card, text, muted, subtext, border, accent, isDark,
        panelBorder: border,
        soft: isDark ? "rgba(148,163,184,0.08)" : "rgba(15,23,42,0.035)",
        hover: isDark ? "rgba(148,163,184,0.10)" : "rgba(15,23,42,0.045)",
        shadow: isDark ? "0 1px 2px rgba(0,0,0,0.30), 0 10px 28px -12px rgba(0,0,0,0.45)" : "0 1px 2px rgba(15,23,42,0.03), 0 18px 40px -28px rgba(15,23,42,0.18)",
        ring: withAlpha(accent, isDark ? 0.38 : 0.25),
    };
}

// Status palette (good / ok / weak) + chart palette
function buildColorPalette(isDark) {
    return {
        blue: isDark ? "#60a5fa" : "#2563eb",
        purple: isDark ? "#a78bfa" : "#7c3aed",
        green: isDark ? "#34d399" : "#059669",
        amber: isDark ? "#fbbf24" : "#d97706",
        rose: isDark ? "#fb7185" : "#e11d48",
        cyan: isDark ? "#22d3ee" : "#0891b2",
        indigo: isDark ? "#818cf8" : "#4f46e5",
    };
}
const statusColor = (C, s) => s === "good" ? C.green : s === "ok" ? C.amber : s === "weak" ? C.rose : "#94a3b8";
const statusWord = s => s === "good" ? "Strong" : s === "ok" ? "Fair" : s === "weak" ? "Weak" : "n/a";

// ─── MATH HELPERS ─────────────────────────────────────────────────────────────
const CR = 1e7;
function n(v) { return v != null && v !== "" && !isNaN(Number(v)) ? Number(v) : null; }
function ratio(a, b, d = 2) { return n(a) != null && n(b) != null && Number(b) !== 0 ? Number((Number(a) / Number(b)).toFixed(d)) : null; }
function pct(a, b, d = 2) { return n(a) != null && n(b) != null && Number(b) !== 0 ? Number((((Number(a) / Number(b)) * 100)).toFixed(d)) : null; }
function growth(curr, prev, d = 1) {
    return n(curr) != null && n(prev) != null && Number(prev) !== 0
        ? Number((((Number(curr) - Number(prev)) / Math.abs(Number(prev))) * 100).toFixed(d))
        : null;
}
function fmt(v, kind = "pct", d = 2) {
    if (v == null || isNaN(Number(v))) return "--";
    if (kind === "pct") return `${Number(v).toFixed(d)}%`;
    if (kind === "x") return `${Number(v).toFixed(d)}x`;
    if (kind === "days") return `${Number(v).toFixed(1)}d`;
    if (kind === "cr") return `${Math.round(Number(v)).toLocaleString("en-IN")} Cr`;
    return Number(v).toFixed(d);
}
function ebitdaOf(row) {
    if (!row) return null;
    if (row.EBITDA != null) return Number(row.EBITDA);
    if (row.EBIT != null && row.Depreciation != null) return Number(row.EBIT) + Number(row.Depreciation);
    return null;
}
// company_financials already stores figures in ₹ Crore — do NOT rescale
const toCr = v => (n(v) != null ? Number(v) : null);
const avg = arr => { const v = arr.filter(x => x != null && !isNaN(x)); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
const sgn = (v, d = 1, suf = "%") => (v == null ? "--" : `${v >= 0 ? "+" : ""}${Number(v).toFixed(d)}${suf}`);
const inr = (v, d = 2) => (v == null ? "--" : `₹${Number(v).toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d })}`);
const compact = v => (v == null ? "" : Math.abs(v) >= 1000 ? Math.round(v).toLocaleString("en-IN") : Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(1));
function cagr(first, last, years) {
    if (first == null || last == null || first <= 0 || last <= 0 || years <= 0) return null;
    return (Math.pow(last / first, 1 / years) - 1) * 100;
}
const monthYear = p => {
    if (!p) return "";
    const d = new Date(String(p).slice(0, 10) + "T00:00:00Z");
    if (isNaN(d)) return String(p).slice(0, 7);
    return d.toLocaleString("en-US", { month: "short", timeZone: "UTC" }) + " " + String(d.getUTCFullYear()).slice(2);
};

// Piecewise-linear 0-100 score. (lo, mid, hi): lo → 0, mid → 60, hi → 100.
// Pass lo > hi for "lower is better" metrics (e.g. debt/equity).
function scoreBand(v, lo, mid, hi) {
    if (v == null || isNaN(v)) return null;
    const f = lo > hi ? -1 : 1;
    const x = v * f, a = lo * f, b = mid * f, c = hi * f;
    if (x <= a) return 0;
    if (x >= c) return 100;
    return x <= b ? ((x - a) / (b - a)) * 60 : 60 + ((x - b) / (c - b)) * 40;
}
const statusOf = s => (s == null ? "na" : s >= 70 ? "good" : s >= 45 ? "ok" : "weak");

// ─── TECHNICALS FROM THE BACKEND SNAPSHOT ─────────────────────────────────────
// get_ticker_technicals() returns pre-computed indicators (technical_snapshot) plus the last
// 12 months of [date, close, sma50, sma200]. Nothing is calculated from raw prices in the browser.
function techFromSnapshot(sn, rows) {
    if (!sn || !rows || rows.length < 30) return null;
    const L = rows.length - 1;
    const cl = rows.map(r => r.close), s50 = rows.map(r => r.sma50), s200 = rows.map(r => r.sma200);
    const num = k => n(sn[k]);
    // 50/200-DMA crossovers inside the chart window (markers only; the latest cross comes from the snapshot)
    const crosses = [];
    for (let i = 1; i <= L; i++) {
        if (s50[i] == null || s200[i] == null || s50[i - 1] == null || s200[i - 1] == null) continue;
        const a = s50[i - 1] - s200[i - 1], b = s50[i] - s200[i];
        if (a <= 0 && b > 0) crosses.push({ i, type: "golden" });
        else if (a >= 0 && b < 0) crosses.push({ i, type: "death" });
    }
    return {
        L, price: num("close") ?? cl[L], dates: rows.map(r => r.date), cl, s50, s200,
        sma: { 20: num("sma20"), 50: num("sma50"), 150: num("sma150"), 200: num("sma200") },
        slope200: num("slope200"), rsi: num("rsi"), rsi5: num("rsi5"),
        macd: num("macd"), macdSig: num("macd_sig"), hist: num("hist"), histPrev: num("hist_prev"),
        relVol: num("rel_vol"), acc: num("acc"), avgMove: num("avg_move"),
        hi52: num("hi52"), lo52: num("lo52"), dayChg: num("day_chg"), ret3m: num("ret_3m"), ret6m: num("ret_6m"),
        crosses, lastCross: sn.cross_type ? { type: sn.cross_type, ago: Number(sn.cross_ago) } : null,
    };
}

// ─── HOOKS ────────────────────────────────────────────────────────────────────
function useViewportFlags() {
    const getWidth = () => (typeof window === "undefined" ? 1440 : window.innerWidth);
    const [width, setWidth] = useState(getWidth);
    useEffect(() => {
        if (typeof window === "undefined") return;
        let raf = null;
        const onResize = () => {
            if (raf != null) return;
            raf = requestAnimationFrame(() => { raf = null; setWidth(window.innerWidth); });
        };
        window.addEventListener("resize", onResize);
        return () => { window.removeEventListener("resize", onResize); if (raf != null) cancelAnimationFrame(raf); };
    }, []);
    return { width, isPhone: width <= 640, isTablet: width > 640 && width <= 1080 };
}

function useMeasure() {
    const ref = useRef(null);
    const [w, setW] = useState(0);
    useLayoutEffect(() => {
        const el = ref.current;
        if (!el) return;
        setW(el.clientWidth);
        if (typeof ResizeObserver === "undefined") return;
        const ro = new ResizeObserver(es => {
            const cw = Math.floor(es[0].contentRect.width);
            setW(p => (p === cw ? p : cw));
        });
        ro.observe(el);
        return () => ro.disconnect();
    }, []);
    return [ref, w];
}


// ─── PRIMITIVES ───────────────────────────────────────────────────────────────
function Card({ D, children, style = {}, pad = "clamp(16px, 1.6vw, 20px)", id }) {
    return (
        <section id={id} style={{
            background: D.card, border: `1px solid ${D.border}`, borderRadius: 16,
            boxShadow: D.shadow, padding: pad, minWidth: 0, scrollMarginTop: 72, ...style,
        }}>{children}</section>
    );
}

function CardTitle({ D, title, sub, right }) {
    return (
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, marginBottom: 14 }}>
            <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 18, fontWeight: 600, letterSpacing: "-0.015em", color: D.text, lineHeight: 1.25 }}>{title}</div>
                {sub && <div style={{ fontSize: 12.5, color: D.subtext, marginTop: 4, lineHeight: 1.5 }}>{sub}</div>}
            </div>
            {right && <div style={{ flexShrink: 0 }}>{right}</div>}
        </div>
    );
}

// Text button with a chevron, used wherever a list or panel opens in place.
function MoreButton({ open, onClick, more, less = "Show less", D, style = {} }) {
    return (
        <button onClick={onClick} aria-expanded={open} className="ptd-more" style={{ color: D.accent, ...style }}>
            {open ? less : more}<Chevron open={open} />
        </button>
    );
}
function Chevron({ open, size = 14 }) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
            style={{ transform: open ? "rotate(180deg)" : "none", transition: "transform .25s ease", flexShrink: 0 }}><path d="M6 9l6 6 6-6" /></svg>
    );
}
// Secondary detail, closed by default. Children mount only once opened, so closed panels cost nothing.
function Fold({ title, hint, D, children }) {
    const [open, setOpen] = useState(false);
    return (
        <div>
            <button onClick={() => setOpen(o => !o)} aria-expanded={open} className="ptd-fold">
                <span style={{ minWidth: 0 }}>
                    <span style={{ display: "block", fontSize: 14.5, fontWeight: 600, color: D.text }}>{title}</span>
                    {hint && <span style={{ display: "block", fontSize: 12.5, color: D.subtext, marginTop: 3, lineHeight: 1.5 }}>{hint}</span>}
                </span>
                <Chevron open={open} size={18} />
            </button>
            {open && <div style={{ display: "flex", flexDirection: "column", gap: 16, marginTop: 16 }}>{children}</div>}
        </div>
    );
}

function Chip({ color, children, solid = false, style = {} }) {
    return (
        <span style={{
            display: "inline-flex", alignItems: "center", gap: 6, padding: "4px 10px", borderRadius: 999,
            fontSize: 11.5, fontWeight: 600, whiteSpace: "nowrap", lineHeight: 1.3,
            color: solid ? "#fff" : color, background: solid ? color : withAlpha(color, 0.12),
            border: `1px solid ${withAlpha(color, solid ? 0 : 0.28)}`, ...style,
        }}>{children}</span>
    );
}

// ─── SPARKLINE (inline SVG, hover shows value; no external chart lib) ─────────
function Spark({ values, labels, color, height = 44, fmtVal, strokeW = 1.75, fill = true }) {
    const gid = useRef("sp" + Math.random().toString(36).slice(2, 9)).current;
    const [hi, setHi] = useState(null);
    const pairs = (values || []).map((v, i) => ({ v: n(v), l: labels ? labels[i] : null })).filter(p => p.v != null);
    if (pairs.length < 2) return <div style={{ height }} />;
    const vals = pairs.map(p => p.v);
    const W = 100, pad = 5;
    const mn = Math.min(...vals), mx = Math.max(...vals), rg = mx - mn || 1;
    const pts = vals.map((v, i) => [(i / (vals.length - 1)) * W, pad + (1 - (v - mn) / rg) * (height - pad * 2)]);
    const line = pts.map(p => `${p[0].toFixed(2)},${p[1].toFixed(2)}`).join(" ");
    const cur = hi != null ? hi : vals.length - 1;
    const [cx, cy] = pts[cur];
    const move = clientX => (e) => {
        const r = e.currentTarget.getBoundingClientRect();
        if (!r.width) return;
        const f = (clientX(e) - r.left) / r.width;
        setHi(Math.max(0, Math.min(vals.length - 1, Math.round(f * (vals.length - 1)))));
    };
    return (
        <div style={{ position: "relative", height }}
            onMouseMove={move(e => e.clientX)} onTouchMove={move(e => e.touches[0].clientX)}
            onMouseLeave={() => setHi(null)} onTouchEnd={() => setHi(null)}>
            <svg viewBox={`0 0 ${W} ${height}`} preserveAspectRatio="none" style={{ width: "100%", height, display: "block", overflow: "visible" }}>
                <defs>
                    <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={color} stopOpacity="0.22" />
                        <stop offset="100%" stopColor={color} stopOpacity="0" />
                    </linearGradient>
                </defs>
                {fill && <polygon points={`0,${height} ${line} ${W},${height}`} fill={`url(#${gid})`} />}
                <polyline points={line} fill="none" stroke={color} strokeWidth={strokeW} vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
            </svg>
            <div style={{
                position: "absolute", left: `${cx}%`, top: cy, width: 8, height: 8, borderRadius: "50%", background: color,
                transform: "translate(-50%,-50%)", boxShadow: `0 0 0 3px ${withAlpha(color, 0.22)}`, pointerEvents: "none",
            }} />
            {hi != null && (
                <div style={{
                    position: "absolute", top: -30, left: `${Math.min(Math.max(cx, 14), 86)}%`, transform: "translateX(-50%)",
                    background: "#0b1220", color: "#fff", padding: "4px 9px", borderRadius: 6, fontSize: 11, fontWeight: 600,
                    fontFamily: MONO, whiteSpace: "nowrap", pointerEvents: "none", zIndex: 5, boxShadow: "0 6px 18px rgba(0,0,0,0.35)",
                }}>
                    {pairs[hi].l ? <span style={{ opacity: 0.65, marginRight: 6 }}>{pairs[hi].l}</span> : null}
                    {fmtVal ? fmtVal(pairs[hi].v) : Number(pairs[hi].v).toFixed(2)}
                </div>
            )}
        </div>
    );
}

// ─── CHARTS ───────────────────────────────────────────────────────────────────
function Legend({ series, D }) {
    return (
        <div style={{ display: "flex", gap: 14, flexWrap: "wrap", marginBottom: 8 }}>
            {series.map(s => (
                <span key={s.name} style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 11.5, color: D.subtext, fontWeight: 500 }}>
                    <span style={{ width: 9, height: 9, borderRadius: 3, background: s.color }} />{s.name}
                </span>
            ))}
        </div>
    );
}

function Tip({ x, w, children }) {
    return (
        <div style={{
            position: "absolute", top: 0, left: Math.min(Math.max(x, 64), Math.max(w - 64, 64)), transform: "translateX(-50%)",
            background: "#0b1220", color: "#fff", padding: "7px 10px", borderRadius: 8, fontSize: 11.5, lineHeight: 1.55,
            fontFamily: MONO, pointerEvents: "none", zIndex: 6, boxShadow: "0 8px 22px rgba(0,0,0,0.35)", whiteSpace: "nowrap",
        }}>{children}</div>
    );
}

function GroupedBars({ labels, series, D, height = 190, fmtVal = compact }) {
    const [ref, w] = useMeasure();
    const [hi, setHi] = useState(null);
    const cnt = labels.length;
    const padL = 6, padR = 6, padT = 22, padB = 24;
    const vals = series.flatMap(s => s.values).filter(v => v != null);
    if (!cnt || !vals.length) return <div style={{ height, display: "flex", alignItems: "center", justifyContent: "center", color: D.muted, fontSize: 12 }}>No data</div>;
    const vmax = Math.max(0, ...vals), vmin = Math.min(0, ...vals), rg = vmax - vmin || 1;
    const plotH = height - padT - padB, plotW = Math.max(0, w - padL - padR);
    const y = v => padT + ((vmax - v) / rg) * plotH;
    const y0 = y(0);
    const gw = plotW / cnt, gap = 3;
    const bw = Math.max(4, Math.min(28, (gw * 0.7 - gap * (series.length - 1)) / series.length));
    const showLabels = gw / series.length >= 34;
    return (
        <div>
            <Legend series={series} D={D} />
            <div ref={ref} style={{ position: "relative", width: "100%" }} onMouseLeave={() => setHi(null)}>
                {w > 0 && (
                    <svg width={w} height={height} style={{ display: "block", overflow: "visible" }}>
                        <line x1={padL} x2={w - padR} y1={y0} y2={y0} stroke={D.border} strokeWidth="1" />
                        {labels.map((lb, i) => {
                            const groupW = bw * series.length + gap * (series.length - 1);
                            const gx = padL + i * gw + (gw - groupW) / 2;
                            return (
                                <g key={i}>
                                    {hi === i && <rect x={padL + i * gw + 2} y={padT - 8} width={gw - 4} height={plotH + 12} rx="8" fill={D.soft} />}
                                    {series.map((s, j) => {
                                        const v = s.values[i];
                                        if (v == null) return null;
                                        const bx = gx + j * (bw + gap), top = Math.min(y(v), y0), bh = Math.max(1.5, Math.abs(y(v) - y0));
                                        return (
                                            <g key={s.name}>
                                                <rect x={bx} y={top} width={bw} height={bh} rx="3" fill={s.color} opacity={hi == null || hi === i ? 1 : 0.55} />
                                                {showLabels && (
                                                    <text x={bx + bw / 2} y={v >= 0 ? top - 5 : top + bh + 11} textAnchor="middle" fontSize="9.5" fontFamily={MONO} fill={D.subtext}>{fmtVal(v)}</text>
                                                )}
                                            </g>
                                        );
                                    })}
                                    <text x={padL + i * gw + gw / 2} y={height - 6} textAnchor="middle" fontSize="10.5" fontFamily={SANS} fill={hi === i ? D.text : D.muted}>{lb}</text>
                                    <rect x={padL + i * gw} y={0} width={gw} height={height} fill="transparent" onMouseEnter={() => setHi(i)} onTouchStart={() => setHi(i)} />
                                </g>
                            );
                        })}
                    </svg>
                )}
                {hi != null && w > 0 && (
                    <Tip x={padL + (hi + 0.5) * gw} w={w}>
                        <div style={{ opacity: 0.6 }}>{labels[hi]}</div>
                        {series.map(s => <div key={s.name}><span style={{ color: s.color }}>●</span> {s.name} {s.values[hi] == null ? "--" : fmtVal(s.values[hi])}</div>)}
                    </Tip>
                )}
            </div>
        </div>
    );
}

function MultiLine({ labels, series, D, height = 190, fmtVal = v => `${v.toFixed(1)}%`, fmtAxis = v => `${v.toFixed(0)}%` }) {
    const [ref, w] = useMeasure();
    const [hi, setHi] = useState(null);
    const all = series.flatMap(s => s.values).filter(v => v != null);
    if (labels.length < 2 || !all.length) return <div style={{ height, display: "flex", alignItems: "center", justifyContent: "center", color: D.muted, fontSize: 12 }}>Not enough history</div>;
    const padL = 36, padR = 14, padT = 14, padB = 24;
    const mn = Math.min(...all), mx = Math.max(...all), span = mx - mn || 1;
    let lo = mn - span * 0.2, hiV = mx + span * 0.2;
    if (mn >= 0 && lo < 0) lo = 0;
    const plotW = Math.max(0, w - padL - padR), plotH = height - padT - padB;
    const x = i => padL + (i / (labels.length - 1)) * plotW;
    const y = v => padT + ((hiV - v) / (hiV - lo)) * plotH;
    const grid = [lo, (lo + hiV) / 2, hiV];
    return (
        <div>
            <Legend series={series} D={D} />
            <div ref={ref} style={{ position: "relative", width: "100%" }} onMouseLeave={() => setHi(null)}>
                {w > 0 && (
                    <svg width={w} height={height} style={{ display: "block", overflow: "visible" }}>
                        {grid.map((g, i) => (
                            <g key={i}>
                                <line x1={padL} x2={w - padR} y1={y(g)} y2={y(g)} stroke={D.border} strokeDasharray={i === 0 ? "0" : "3 4"} />
                                <text x={padL - 6} y={y(g) + 3.5} textAnchor="end" fontSize="9.5" fontFamily={MONO} fill={D.muted}>{fmtAxis(g)}</text>
                            </g>
                        ))}
                        {hi != null && <line x1={x(hi)} x2={x(hi)} y1={padT} y2={padT + plotH} stroke={D.muted} strokeDasharray="3 3" opacity=".6" />}
                        {series.map(s => {
                            let d = "";
                            s.values.forEach((v, i) => { if (v == null) return; d += (d && s.values[i - 1] != null ? "L" : "M") + x(i).toFixed(1) + "," + y(v).toFixed(1) + " "; });
                            return (
                                <g key={s.name}>
                                    <path d={d} fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
                                    {s.values.map((v, i) => v == null ? null : <circle key={i} cx={x(i)} cy={y(v)} r={i === s.values.length - 1 || hi === i ? 4 : 2.5} fill={D.card} stroke={s.color} strokeWidth="2" />)}
                                </g>
                            );
                        })}
                        {labels.map((lb, i) => (
                            <g key={i}>
                                <text x={x(i)} y={height - 6} textAnchor="middle" fontSize="10.5" fontFamily={SANS} fill={hi === i ? D.text : D.muted}>{lb}</text>
                                <rect x={x(i) - plotW / (labels.length - 1) / 2} y={0} width={plotW / (labels.length - 1)} height={height} fill="transparent" onMouseEnter={() => setHi(i)} onTouchStart={() => setHi(i)} />
                            </g>
                        ))}
                    </svg>
                )}
                {hi != null && w > 0 && (
                    <Tip x={x(hi)} w={w}>
                        <div style={{ opacity: 0.6 }}>{labels[hi]}</div>
                        {series.map(s => <div key={s.name}><span style={{ color: s.color }}>●</span> {s.name} {s.values[hi] == null ? "--" : fmtVal(s.values[hi])}</div>)}
                    </Tip>
                )}
            </div>
        </div>
    );
}

// ─── SCORECARD ROW ────────────────────────────────────────────────────────────
function PillarRow({ pillar, C, D }) {
    const st = statusOf(pillar.score);
    const col = statusColor(C, st);
    return (
        <div style={{ padding: "12px 0", borderBottom: `1px solid ${D.border}` }}>
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <div style={{ width: 104, flexShrink: 0, fontSize: 13, fontWeight: 600, color: D.text }}>{pillar.label}</div>
                <div style={{ flex: 1, position: "relative", height: 8, borderRadius: 4, background: D.soft }}>
                    <div style={{ width: `${pillar.score == null ? 0 : Math.max(pillar.score, 3)}%`, height: "100%", borderRadius: 4, background: col, transition: "width .8s cubic-bezier(.4,0,.2,1)" }} />
                    {[45, 70].map(t => <div key={t} style={{ position: "absolute", top: -2, bottom: -2, left: `${t}%`, width: 1, background: D.border }} />)}
                </div>
                <div style={{ width: 78, flexShrink: 0, textAlign: "right", display: "flex", alignItems: "baseline", justifyContent: "flex-end", gap: 6 }}>
                    <span style={{ fontFamily: MONO, fontSize: 14, fontWeight: 600, color: D.text }}>{pillar.score == null ? "--" : Math.round(pillar.score)}</span>
                    <span style={{ fontSize: 11, fontWeight: 600, color: col }}>{statusWord(st)}</span>
                </div>
            </div>
            {pillar.drivers.length > 0 && (
                <div style={{ marginTop: 6, marginLeft: 116, fontSize: 11.5, color: D.subtext, fontFamily: MONO, lineHeight: 1.55 }}>{pillar.drivers.join("  ·  ")}</div>
            )}
        </div>
    );
}

function SignalItem({ s, C, D }) {
    const col = s.tone === "pos" ? C.green : C.rose;
    return (
        <div style={{ display: "flex", gap: 12, padding: "10px 0", alignItems: "flex-start" }}>
            <div style={{
                width: 22, height: 22, borderRadius: 7, flexShrink: 0, marginTop: 1, display: "flex", alignItems: "center", justifyContent: "center",
                background: withAlpha(col, 0.14), color: col, fontSize: 12, fontWeight: 700,
            }}>{s.tone === "pos" ? "✓" : "!"}</div>
            <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 13.5, fontWeight: 600, color: D.text, lineHeight: 1.4 }}>{s.title}</div>
                <div style={{ fontSize: 12.5, color: D.subtext, lineHeight: 1.5, marginTop: 2 }}>{s.detail}</div>
            </div>
        </div>
    );
}

// Strongest signals first; the rest open in place.
function SignalList({ items, empty, C, D, limit = 3 }) {
    const [open, setOpen] = useState(false);
    if (!items.length) return <div style={{ padding: "14px 0", fontSize: 12.5, color: D.muted }}>{empty}</div>;
    return (
        <>
            {items.slice(0, open ? 8 : limit).map(s => <SignalItem key={s.tag + s.title} s={s} C={C} D={D} />)}
            {items.length > limit && <MoreButton open={open} onClick={() => setOpen(o => !o)} more={`${Math.min(items.length, 8) - limit} more`} D={D} style={{ marginTop: 6 }} />}
        </>
    );
}

// ─── VALUATION TILE ───────────────────────────────────────────────────────────
function Tile({ label, value, band, status, C, D }) {
    const col = statusColor(C, status);
    return (
        <div style={{ padding: "14px 14px 12px", borderRadius: 12, background: D.soft, border: `1px solid ${D.border}`, minWidth: 0 }}>
            <div style={{ fontSize: 10.5, fontWeight: 600, letterSpacing: ".12em", textTransform: "uppercase", color: D.muted }}>{label}</div>
            <div style={{ fontFamily: MONO, fontSize: 22, fontWeight: 600, color: D.text, letterSpacing: "-0.02em", margin: "6px 0 6px" }}>{value}</div>
            <div style={{ fontSize: 11.5, fontWeight: 600, color: status ? col : D.muted, display: "flex", alignItems: "center", gap: 6 }}>
                {status && <span style={{ width: 6, height: 6, borderRadius: "50%", background: col }} />}{band || " "}
            </div>
        </div>
    );
}

// ─── OWNERSHIP ────────────────────────────────────────────────────────────────
function OwnershipBlock({ own, C, D }) {
    const rows = [
        { key: "promoter", label: "Promoters", color: C.blue },
        { key: "fii", label: "FIIs", color: C.purple },
        { key: "dii", label: "DIIs", color: C.green },
        { key: "other", label: "Public & others", color: D.isDark ? "#475569" : "#cbd5e1" },
    ];
    return (
        <div>
            <div style={{ display: "flex", height: 14, borderRadius: 7, overflow: "hidden", background: D.soft, marginBottom: 16 }}>
                {rows.map(r => own[r.key] != null && own[r.key] > 0 && <div key={r.key} title={`${r.label} ${own[r.key].toFixed(1)}%`} style={{ width: `${own[r.key]}%`, background: r.color }} />)}
            </div>
            {rows.map(r => {
                const d = own.delta?.[r.key];
                const up = d != null && d > 0.05, dn = d != null && d < -0.05;
                // promoter / institutional increases read as positive; public increase is neutral
                const good = r.key === "other" ? null : up ? true : dn ? false : null;
                const dc = good == null ? D.muted : good ? C.green : C.rose;
                return (
                    <div key={r.key} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 0", borderBottom: `1px solid ${D.border}` }}>
                        <span style={{ width: 10, height: 10, borderRadius: 3, background: r.color, flexShrink: 0 }} />
                        <span style={{ flex: 1, fontSize: 13, color: D.text, fontWeight: 500 }}>{r.label}</span>
                        <span style={{ fontFamily: MONO, fontSize: 13.5, fontWeight: 600, color: D.text, width: 62, textAlign: "right" }}>{own[r.key] == null ? "--" : `${own[r.key].toFixed(1)}%`}</span>
                        <span style={{ fontFamily: MONO, fontSize: 11.5, fontWeight: 600, color: dc, width: 70, textAlign: "right" }}>
                            {d == null ? "" : `${up ? "▲" : dn ? "▼" : "•"} ${Math.abs(d).toFixed(1)}pp`}
                        </span>
                    </div>
                );
            })}
            {own.window && <div style={{ fontSize: 11.5, color: D.muted, marginTop: 10 }}>Change is {own.window}. Latest filing: {own.asOf}.</div>}
        </div>
    );
}

// ─── RATIO DEEP-DIVE CARD ─────────────────────────────────────────────────────
const LOWER_BETTER = new Set(["Debt / Equity", "LT Debt / Equity", "ST Debt / Equity", "Financial Leverage", "Debtor Days", "Inventory Days", "Cash Conversion Cycle", "Dep / Sales", "Receivables / Sales", "Inventory / Sales"]);
const NEUTRAL = new Set(["Payable Days", "Asset Turns", "CE Turnover"]);

// ─── RATIO MINI-CHART ─────────────────────────────────────────────────────────
// kind: "line"    trend of a %-metric (margins): line + area, dots per period
//       "bars"    discrete annual levels (turns, days, leverage)
//       "bench"   bars coloured against a benchmark (refValue) with a dashed reference line
//       "diverge" growth: bars above/below zero, green when growing, red when shrinking
function RatioChart({ kind = "line", values, labels, color, refValue = null, refOk = null, lowerBetter = false, fmtVal, C, D, height = 104 }) {
    const [ref, w] = useMeasure();
    const [hi, setHi] = useState(null);
    const N = values.length;
    const padT = 16, padB = 18, padX = 2;
    const plotH = height - padT - padB, plotW = Math.max(0, w - padX * 2);
    let body = null, tipX = 0;
    if (N >= 1 && w > 0) {
        const isBar = kind !== "line";
        const extra = refValue != null ? [refValue] : [];
        let lo = Math.min(...values, ...extra), top = Math.max(...values, ...extra);
        if (isBar) { lo = Math.min(0, lo); top = Math.max(0, top); const sp = top - lo || 1; top += sp * 0.12; if (lo < 0) lo -= sp * 0.12; }
        else { const sp = top - lo || Math.abs(top) || 1; lo -= sp * 0.18; top += sp * 0.22; }
        if (top === lo) top = lo + 1;
        const y = v => padT + ((top - v) / (top - lo)) * plotH;
        const slot = plotW / N, cx = i => padX + slot * (i + 0.5);
        const L = N - 1, y0 = y(Math.max(lo, Math.min(0, top)));
        const okT = refOk != null ? refOk : refValue == null ? null : lowerBetter ? refValue * 1.5 : refValue * 0.7;
        const status = v => (refValue == null ? null : lowerBetter ? (v <= refValue ? "good" : v <= okT ? "ok" : "weak") : (v >= refValue ? "good" : v >= okT ? "ok" : "weak"));
        const colOf = v => (kind === "bench" ? statusColor(C, status(v)) : kind === "diverge" ? ((v >= 0) !== lowerBetter ? C.green : C.rose) : color);
        const every = N <= 6 || slot >= 34 ? 1 : 2;
        const showX = i => i === L || (L - i) % every === 0;
        const bw = Math.max(6, Math.min(26, slot * 0.6));
        tipX = hi != null ? cx(hi) : 0;
        const gid = `rc${String(color).replace(/[^a-z0-9]/gi, "")}${N}${kind}`;
        let line = "";
        if (!isBar) values.forEach((v, i) => { line += `${i ? "L" : "M"}${cx(i).toFixed(1)},${y(v).toFixed(1)} `; });
        body = (
            <svg width={w} height={height} style={{ display: "block", overflow: "visible" }}>
                {!isBar && (
                    <defs>
                        <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor={color} stopOpacity="0.22" />
                            <stop offset="100%" stopColor={color} stopOpacity="0" />
                        </linearGradient>
                    </defs>
                )}
                {isBar && <line x1={padX} x2={w - padX} y1={y0} y2={y0} stroke={D.border} strokeWidth="1" />}
                {hi != null && <rect x={cx(hi) - slot / 2 + 1} y={padT - 6} width={slot - 2} height={plotH + 8} rx="6" fill={D.soft} />}
                {refValue != null && <line x1={padX} x2={w - padX} y1={y(refValue)} y2={y(refValue)} stroke={withAlpha(D.muted, 0.75)} strokeDasharray="4 3" />}
                {isBar && values.map((v, i) => {
                    const c = colOf(v), yv = y(v), t = Math.min(yv, y0), h = Math.max(2, Math.abs(yv - y0));
                    const latest = i === L;
                    return (
                        <g key={i}>
                            <rect x={cx(i) - bw / 2} y={t} width={bw} height={h} rx={Math.min(4, bw / 3)} fill={c}
                                opacity={hi == null ? (latest ? 1 : 0.55) : hi === i ? 1 : 0.35} style={{ transition: "opacity .12s" }} />
                            {latest && kind === "bars" && <rect x={cx(i) - bw / 2} y={t} width={bw} height={h} rx={Math.min(4, bw / 3)} fill="none" stroke={withAlpha(D.text, 0.25)} strokeWidth="1" />}
                            {latest && hi == null && (
                                <text x={cx(i)} y={v >= 0 ? t - 4 : t + h + 10} textAnchor="middle" fontSize="9.5" fontFamily={MONO} fontWeight="700" fill={c}>{fmtVal(v)}</text>
                            )}
                        </g>
                    );
                })}
                {!isBar && (
                    <g>
                        <path d={`${line}L${cx(L).toFixed(1)},${padT + plotH} L${cx(0).toFixed(1)},${padT + plotH} Z`} fill={`url(#${gid})`} />
                        <path d={line} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
                        {values.map((v, i) => (
                            <circle key={i} cx={cx(i)} cy={y(v)} r={i === L || hi === i ? 4 : 2.5} fill={i === L ? color : D.card} stroke={color} strokeWidth="2" />
                        ))}
                        {hi == null && (
                            <text x={cx(L)} y={y(values[L]) - 8} textAnchor={N > 1 ? "end" : "middle"} fontSize="9.5" fontFamily={MONO} fontWeight="700" fill={color}
                                stroke={D.card} strokeWidth="3" paintOrder="stroke">{fmtVal(values[L])}</text>
                        )}
                    </g>
                )}
                {labels.map((lb, i) => showX(i) && (
                    <text key={`l${i}`} x={cx(i)} y={height - 3} textAnchor="middle" fontSize="9.5" fontFamily={SANS}
                        fontWeight={i === L ? 700 : 500} fill={i === L || hi === i ? D.subtext : D.muted}>{lb}</text>
                ))}
                {values.map((_, i) => (
                    <rect key={`h${i}`} x={cx(i) - slot / 2} y={0} width={slot} height={height} fill="transparent"
                        onMouseEnter={() => setHi(i)} onTouchStart={() => setHi(i)} />
                ))}
            </svg>
        );
    }
    return (
        <div ref={ref} style={{ position: "relative", width: "100%", height }} onMouseLeave={() => setHi(null)}>
            {N === 0 ? <div style={{ height, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 11.5, color: D.muted }}>No history</div> : body}
            {hi != null && w > 0 && (
                <div style={{
                    position: "absolute", top: -26, left: Math.min(Math.max(tipX, 46), w - 46), transform: "translateX(-50%)",
                    background: "#0b1220", color: "#fff", padding: "4px 9px", borderRadius: 6, fontSize: 11, fontWeight: 600,
                    fontFamily: MONO, whiteSpace: "nowrap", pointerEvents: "none", zIndex: 5, boxShadow: "0 6px 18px rgba(0,0,0,0.35)",
                }}>
                    <span style={{ opacity: 0.6, marginRight: 6 }}>{labels[hi]}</span>{fmtVal(values[hi])}
                </div>
            )}
        </div>
    );
}

function RatioCard({ card, C, D }) {
    const pairs = (card.series || []).map((v, i) => ({ v: n(v), l: card.labels ? card.labels[i] : "" })).filter(p => p.v != null);
    const s = pairs.map(p => p.v);
    const last = s.length > 1 ? s[s.length - 1] : null, prev = s.length > 1 ? s[s.length - 2] : null;
    const d = last != null && prev != null ? last - prev : null;
    const val = String(card.value);
    const unit = val.endsWith("%") ? "%" : val.endsWith("x") ? "x" : val.endsWith("d") ? "d" : "";
    const suffix = unit === "%" ? "pp" : unit;
    const lowerBetter = LOWER_BETTER.has(card.title), neutral = NEUTRAL.has(card.title);
    const improving = d == null || Math.abs(d) < 1e-9 ? null : lowerBetter ? d < 0 : d > 0;
    const dc = neutral || improving == null ? D.muted : improving ? C.green : C.rose;
    const fmtV = v => (unit === "%" ? `${v.toFixed(Math.abs(v) >= 100 ? 0 : 1)}%` : unit === "x" ? `${v.toFixed(Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 10 ? 1 : 2)}x` : unit === "d" ? `${Math.round(v)}d` : v.toFixed(2));
    const hist = s.length > 1 ? s.slice(0, -1) : s;
    const avgV = hist.length ? hist.reduce((a, b) => a + b, 0) / hist.length : null;
    const span = pairs.length > 1 ? `${pairs[0].l}–${pairs[pairs.length - 2].l}` : null;
    // Headline colour follows the verdict on benchmark cards (vs the benchmark) and growth cards (sign).
    const lastV = s.length ? s[s.length - 1] : null;
    let valCol = card.color;
    if (card.chart === "bench" && card.ref != null && lastV != null) {
        const okT = card.refOk ?? (lowerBetter ? card.ref * 1.5 : card.ref * 0.7);
        valCol = statusColor(C, lowerBetter ? (lastV <= card.ref ? "good" : lastV <= okT ? "ok" : "weak") : (lastV >= card.ref ? "good" : lastV >= okT ? "ok" : "weak"));
    } else if (card.chart === "diverge" && lastV != null) valCol = lastV >= 0 ? C.green : C.rose;
    return (
        <div style={{ padding: "16px 16px 12px", borderRadius: 14, border: `1px solid ${D.border}`, background: D.card, minWidth: 0 }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "flex-start" }}>
                <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 10.5, fontWeight: 600, letterSpacing: ".12em", textTransform: "uppercase", color: D.muted }}>{card.title}</div>
                    <div style={{ fontSize: 11.5, color: D.subtext, marginTop: 2, lineHeight: 1.4 }}>{card.subtitle}</div>
                </div>
                {d != null && (
                    <span title={`Change vs ${pairs[pairs.length - 2].l}`} style={{ fontFamily: MONO, fontSize: 11, fontWeight: 600, color: dc, background: withAlpha(dc, 0.1), padding: "3px 7px", borderRadius: 6, whiteSpace: "nowrap" }}>
                        {d > 0 ? "▲" : d < 0 ? "▼" : "•"} {Math.abs(d).toFixed(Math.abs(d) >= 10 ? 1 : 2)}{suffix}
                    </span>
                )}
            </div>
            <div style={{ fontFamily: MONO, fontSize: 26, fontWeight: 600, color: valCol, letterSpacing: "-0.03em", margin: "10px 0 16px" }}>{card.value}</div>
            <RatioChart kind={card.chart} values={s} labels={pairs.map(p => p.l)} color={card.color} refValue={card.ref ?? null} refOk={card.refOk ?? null}
                lowerBetter={lowerBetter} fmtVal={fmtV} C={C} D={D} />
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8, marginTop: 8, paddingTop: 8, borderTop: `1px solid ${D.border}`, fontSize: 11, color: D.muted }}>
                <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {avgV != null && span ? <>Avg {span} <span style={{ fontFamily: MONO, fontWeight: 600, color: D.subtext }}>{fmtV(avgV)}</span></> : " "}
                </span>
                {card.ref != null && (
                    <span style={{ whiteSpace: "nowrap" }}>{lowerBetter ? "Below" : "Above"} <span style={{ fontFamily: MONO, fontWeight: 600, color: D.subtext }}>{fmtV(card.ref)}</span> is healthy</span>
                )}
            </div>
        </div>
    );
}

// ─── PRICE + 50/200-DMA CHART (inline SVG, hover tooltip, crossover markers) ──
function PriceMAChart({ labels, price, s50, s200, crosses, D, C, height = 250 }) {
    const [ref, w] = useMeasure();
    const [hi, setHi] = useState(null);
    const gid = useRef("pm" + Math.random().toString(36).slice(2, 9)).current;
    const N = price.length;
    const padL = 54, padR = 12, padT = 14, padB = 26;
    const all = [...price, ...s50, ...s200].filter(v => v != null);
    const mn = Math.min(...all), mx = Math.max(...all), span = mx - mn || 1;
    const lo = Math.max(0, mn - span * 0.06), top = mx + span * 0.06;
    const plotW = Math.max(0, w - padL - padR), plotH = height - padT - padB;
    const x = i => padL + (i / (N - 1)) * plotW;
    const y = v => padT + ((top - v) / (top - lo)) * plotH;
    const path = arr => {
        let d = "";
        arr.forEach((v, i) => { if (v == null) return; d += (d && arr[i - 1] != null ? "L" : "M") + x(i).toFixed(1) + "," + y(v).toFixed(1) + " "; });
        return d;
    };
    const grid = [0, 1, 2, 3].map(k => lo + ((top - lo) * k) / 3);
    const ticks = [0, 1, 2, 3, 4].map(k => Math.round((k / 4) * (N - 1)));
    const move = clientX => {
        const r = ref.current ? ref.current.getBoundingClientRect() : null;
        if (!r || !r.width || plotW <= 0) return;
        const f = (clientX - r.left - padL) / plotW;
        setHi(Math.max(0, Math.min(N - 1, Math.round(f * (N - 1)))));
    };
    const fmtY = v => (v >= 100 ? Math.round(v).toLocaleString("en-IN") : v.toFixed(1));
    return (
        <div>
            <Legend D={D} series={[{ name: "Price", color: C.blue }, { name: "50-DMA", color: C.amber }, { name: "200-DMA", color: C.purple }]} />
            <div ref={ref} style={{ position: "relative", width: "100%" }}
                onMouseMove={e => move(e.clientX)} onTouchMove={e => move(e.touches[0].clientX)}
                onMouseLeave={() => setHi(null)} onTouchEnd={() => setHi(null)}>
                {w > 0 && (
                    <svg width={w} height={height} style={{ display: "block", overflow: "visible" }}>
                        <defs>
                            <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
                                <stop offset="0%" stopColor={C.blue} stopOpacity="0.16" />
                                <stop offset="100%" stopColor={C.blue} stopOpacity="0" />
                            </linearGradient>
                        </defs>
                        {grid.map((g, i) => (
                            <g key={i}>
                                <line x1={padL} x2={w - padR} y1={y(g)} y2={y(g)} stroke={D.border} strokeDasharray={i === 0 ? "0" : "3 4"} />
                                <text x={padL - 8} y={y(g) + 3.5} textAnchor="end" fontSize="9.5" fontFamily={MONO} fill={D.muted}>{fmtY(g)}</text>
                            </g>
                        ))}
                        <path d={`${path(price)}L${x(N - 1).toFixed(1)},${padT + plotH} L${x(0).toFixed(1)},${padT + plotH} Z`} fill={`url(#${gid})`} />
                        <path d={path(s200)} fill="none" stroke={C.purple} strokeWidth="1.75" strokeLinejoin="round" strokeLinecap="round" />
                        <path d={path(s50)} fill="none" stroke={C.amber} strokeWidth="1.75" strokeLinejoin="round" strokeLinecap="round" />
                        <path d={path(price)} fill="none" stroke={C.blue} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
                        {crosses.map(c => s200[c.i] == null ? null : (
                            <g key={c.i}>
                                <circle cx={x(c.i)} cy={y(s200[c.i])} r="5" fill={D.card} stroke={c.type === "golden" ? C.green : C.rose} strokeWidth="2" />
                                <title>{c.type === "golden" ? "Golden cross: 50-DMA crossed above 200-DMA" : "Death cross: 50-DMA crossed below 200-DMA"} ({labels[c.i]})</title>
                            </g>
                        ))}
                        {hi != null && (
                            <g>
                                <line x1={x(hi)} x2={x(hi)} y1={padT} y2={padT + plotH} stroke={D.muted} strokeDasharray="3 3" opacity=".6" />
                                <circle cx={x(hi)} cy={y(price[hi])} r="4" fill={D.card} stroke={C.blue} strokeWidth="2" />
                            </g>
                        )}
                        {ticks.map((t, k) => (
                            <text key={k} x={x(t)} y={height - 6} textAnchor={k === 0 ? "start" : k === ticks.length - 1 ? "end" : "middle"} fontSize="10.5" fontFamily={SANS} fill={D.muted}>{monthYear(labels[t])}</text>
                        ))}
                    </svg>
                )}
                {hi != null && w > 0 && (
                    <Tip x={x(hi)} w={w}>
                        <div style={{ opacity: 0.6 }}>{labels[hi]}</div>
                        <div><span style={{ color: C.blue }}>●</span> Price {inr(price[hi])}</div>
                        <div><span style={{ color: C.amber }}>●</span> 50-DMA {s50[hi] == null ? "--" : inr(s50[hi])}</div>
                        <div><span style={{ color: C.purple }}>●</span> 200-DMA {s200[hi] == null ? "--" : inr(s200[hi])}</div>
                    </Tip>
                )}
            </div>
        </div>
    );
}

// ─── TREND-TEMPLATE CHECKLIST ROW ─────────────────────────────────────────────
function TemplateRow({ item, C, D }) {
    const col = item.ok == null ? D.muted : item.ok ? C.green : C.rose;
    return (
        <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "4px 12px", padding: "10px 0", borderBottom: `1px solid ${D.border}` }}>
            <span style={{ width: 20, height: 20, borderRadius: 6, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", background: withAlpha(col, 0.14), color: col, fontSize: 11.5, fontWeight: 700 }}>
                {item.ok == null ? "–" : item.ok ? "✓" : "✕"}
            </span>
            <span style={{ flex: "1 1 170px", minWidth: 0, fontSize: 13, color: D.text, fontWeight: 500, lineHeight: 1.35 }}>{item.label}</span>
            <span style={{ fontFamily: MONO, fontSize: 11.5, color: D.subtext, whiteSpace: "nowrap" }}>{item.detail || "n/a"}</span>
        </div>
    );
}

// ─── SCREEN FOOTPRINT ROW ─────────────────────────────────────────────────────
function FootprintRow({ group, hits, total, color, D }) {
    return (
        <div className="ptd-foot-row">
            <div>
                <div style={{ fontSize: 13, fontWeight: 600, color: D.text }}>{group.label}</div>
                <div style={{ fontFamily: MONO, fontSize: 11.5, color: hits.length ? color : D.muted, marginTop: 2 }}>{hits.length} of {total}</div>
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, minWidth: 0, alignItems: "center" }}>
                {hits.length
                    ? hits.map(s => <Chip key={s.id} color={color}>{s.label}</Chip>)
                    : <span style={{ fontSize: 12.5, color: D.muted }}>Not flagged</span>}
            </div>
        </div>
    );
}

// ─── FULL ANALYSIS READER ─────────────────────────────────────────────────────
// Opens inside the About card. Each analysis field becomes a tab, its headings become an index, and one
// topic is shown at a time.
const ANALYSIS_TABS = [
    { key: "business_overview", label: "Overview" },
    { key: "financial_analysis", label: "Financials" },
    { key: "investment_thesis", label: "Thesis" },
    { key: "risks_and_outlook", label: "Risks and outlook" },
];

// "Quarterly Trend (₹ Crore)" → { title: "Quarterly Trend", note: "₹ Crore" }; table names never reach the reader.
function topicHead(line) {
    const t = line.replace(/^#+\s*/, "").replace(/\*\*/g, "").replace(/:\s*$/, "").trim();
    const m = t.match(/^(.{3,}?)\s*\(([^()]+)\)$/);
    const note = m ? m[2].split(/[,;]\s*/).filter(x => !/company_financials|stock_ratios|stored/i.test(x)).join(", ") : "";
    const base = m ? m[1] : t;
    const d = base.indexOf(" — ");
    return { title: d > 3 ? base.slice(0, d) : base, note: [d > 3 ? base.slice(d + 3) : "", note].filter(Boolean).join(", ") };
}

function splitTopics(md) {
    const lines = String(md || "").replace(/\r/g, "").trim().split("\n");
    if (/^##?\s/.test(lines[0] || "")) lines.shift(); // "## Business Overview — Company": the tab already says this
    const hash = l => /^\s*#{2,3}\s/.test(l), bold = l => /^\s*\*\*[^*]{3,90}\*\*:?\s*$/.test(l);
    const isHead = lines.filter(hash).length >= 2 ? hash : l => hash(l) || bold(l);
    const out = [{ title: "Summary", note: "", body: [] }];
    lines.forEach(l => { if (isHead(l)) out.push({ ...topicHead(l), body: [] }); else out[out.length - 1].body.push(l); });
    return out.map(t => ({ ...t, body: t.body.join("\n").replace(/^[\s-]*\n|\n\s*---\s*$/g, "").trim() })).filter(t => t.body);
}

function AnalysisReader({ analysis, D }) {
    const tabs = useMemo(() => ANALYSIS_TABS.map(t => ({ ...t, topics: splitTopics(analysis[t.key]) })).filter(t => t.topics.length), [analysis]);
    const [ti, setTi] = useState(0);
    const [pi, setPi] = useState(0);
    if (!tabs.length) return null;
    const topics = tabs[ti].topics, topic = topics[pi] || topics[0];
    return (
        <>
            <div className="ptd-rtabs" role="tablist" aria-label="Analysis">
                {tabs.map((t, i) => <button key={t.key} role="tab" aria-selected={ti === i} onClick={() => { setTi(i); setPi(0); }}>{t.label}</button>)}
            </div>
            <div className="ptd-reader" key={tabs[ti].key}>
                <nav className="ptd-rindex" aria-label={`${tabs[ti].label} topics`}>
                    {topics.map((t, i) => <button key={i} aria-current={topic === t} onClick={() => setPi(i)}>{t.title}</button>)}
                </nav>
                <article key={pi} style={{ minWidth: 0, animation: "ptdReveal .22s ease both" }}>
                    <h3 style={{ margin: 0, fontSize: 16, fontWeight: 600, letterSpacing: "-0.015em", lineHeight: 1.3, color: D.text }}>{topic.title}</h3>
                    {topic.note && <div style={{ fontSize: 13, color: D.muted, marginTop: 5 }}>{topic.note}</div>}
                    <div style={{ marginTop: 14 }}><MarkdownLite text={topic.body} /></div>
                </article>
            </div>
        </>
    );
}

// ─── MARKDOWN-LITE RENDERER (styles: .ptd-md) ─────────────────────────────────
const mdInline = str => str.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((s, i) => (
    s.startsWith("**") && s.endsWith("**") && s.length > 4 ? <strong key={i} style={{ fontWeight: 600 }}>{s.slice(2, -2)}</strong>
        : s.startsWith("`") && s.endsWith("`") && s.length > 2 ? <code key={i} style={{ fontFamily: MONO, fontSize: "0.9em" }}>{s.slice(1, -1)}</code> : s
));
const mdCells = row => row.trim().replace(/^\||\|$/g, "").split("|").map(c => c.trim());
const mdNumeric = c => /^[~<>≈+\-–−₹$(]*\s*[₹$]?\s*[\d.,]+/.test(c.replace(/\*/g, "")) && c.replace(/\*/g, "").length <= 18;

function MarkdownLite({ text }) {
    const lines = String(text || "").replace(/\r/g, "").split("\n");
    const out = [];
    const isBullet = l => /^\s*[-*•]\s+/.test(l), isNum = l => /^\s*\d+[.)]\s+/.test(l);
    let i = 0;
    while (i < lines.length) {
        const l = lines[i], t = l.trim(), key = i;
        if (!t || /^-{3,}$/.test(t)) { i++; continue; }
        if (t.startsWith("|")) {
            const rows = [];
            while (i < lines.length && lines[i].trim().startsWith("|")) { if (!/^[\s|:-]+$/.test(lines[i])) rows.push(mdCells(lines[i])); i++; }
            const [head = [], ...body] = rows;
            // A column is right-aligned when most of its filled cells are numbers.
            const num = head.map((_, c) => { const v = body.map(r => r[c]).filter(x => x && !/^[—–-]$/.test(x)); return c > 0 && v.length > 0 && v.filter(mdNumeric).length >= v.length * 0.6; });
            out.push(
                <div className="tbl" key={key}><table>
                    <thead><tr>{head.map((h, c) => <th key={c} className={num[c] ? "num" : undefined}>{mdInline(h)}</th>)}</tr></thead>
                    <tbody>{body.map((r, ri) => <tr key={ri}>{r.map((c, ci) => <td key={ci} className={num[ci] ? "num" : undefined}>{mdInline(c)}</td>)}</tr>)}</tbody>
                </table></div>
            );
            continue;
        }
        if (isBullet(l) || isNum(l)) {
            const test = isNum(l) ? isNum : isBullet, items = [];
            const startAt = isNum(l) ? Number(t.match(/^\d+/)[0]) : 1;
            while (i < lines.length && (test(lines[i]) || (!lines[i].trim() && test(lines[i + 1] || "")))) { if (lines[i].trim()) items.push(lines[i].trim().replace(/^(?:[-*•]|\d+[.)])\s+/, "")); i++; }
            const kids = items.map((x, k) => <li key={k}>{mdInline(x)}</li>);
            out.push(test === isNum ? <ol key={key} start={startAt}>{kids}</ol> : <ul key={key}>{kids}</ul>);
            continue;
        }
        if (/^#{1,6}\s/.test(t) || /^\*\*[^*]+\*\*:?$/.test(t)) out.push(<h4 key={key}>{t.replace(/^#+\s*|\*\*/g, "").replace(/:$/, "")}</h4>);
        else if (/^\*[^*\s]/.test(t)) out.push(<p key={key} className="note">{mdInline(t.replace(/^\*([^*]+)\*$/, "$1"))}</p>);
        else out.push(<p key={key}>{mdInline(t)}</p>);
        i++;
    }
    return <div className="ptd-md">{out}</div>;
}

// ─── ABOUT THE COMPANY ────────────────────────────────────────────────────────
// Condensed profile built from company_analyses.business_overview (markdown). Two layouts exist in the table:
//   narrative  "What the Company Does" paragraph, then segments as a table or list
//   snapshot   "Company Snapshot" Item/Detail table, then a segments table (no opening paragraph)
// Dated results, peer tables and milestones are left to the Research section, which shows the full text.
const ABOUT_SEG_RE = /segment|business mix|business structure|vertical|product|division|portfolio|revenue mix|revenue stream|format|loan mix|lending|group structure|assets|technolog|sales channel|distribution mix/i;
const ABOUT_NOT_SEG_RE = /headline|peer|competitive|moat|milestone|snapshot|geograph|financial data|strategic|license/i;
const ABOUT_FACT_SKIP = /market cap|m-?cap|\bshares\b|implied price|listing price|revenue|\bp\/e\b|^Q\d\b/i; // moves daily or shown live elsewhere on the page
const ABOUT_INLINE_FACT = /^(geography|key (?:oem )?customers|key oem relationships|customers|manufacturing|capacity|key capacity|operations|ownership|promoter|scale|market position)\b/i;
const aboutPlain = s => String(s || "").replace(/\*\*|`/g, "").replace(/\s+/g, " ").trim();
const aboutHead = s => aboutPlain(s).replace(/^#+\s*/, "").replace(/:$/, "").trim();

function parseAboutBlocks(md) {
    const lines = String(md || "").replace(/\r/g, "").split("\n").map(l => l.trim());
    const secs = [{ title: "", paras: [], rows: [], items: [], inline: [] }];
    let after = null; // what the previous line was, so wrapped list text is not mistaken for a paragraph
    lines.forEach(l => {
        const cur = secs[secs.length - 1];
        if (!l || l === "---") { after = null; return; }
        if (/^#{1,6}\s/.test(l) || /^\*\*[^*]+\*\*:?$/.test(l)) {
            secs.push({ title: aboutHead(l), paras: [], rows: [], items: [], inline: [] });
            after = null;
        } else if (l.startsWith("|")) {
            if (after !== "table" && cur.rows.length) { // a second table under one heading: keep it apart from the first
                secs.push({ title: "", paras: [], rows: [], items: [], inline: [] });
                after = "table";
                return;
            }
            if (!/^[\s|:-]+$/.test(l)) cur.rows.push(l.replace(/^\||\|$/g, "").split("|").map(aboutPlain));
            after = "table";
        } else if (/^(?:[-*•]|\d+[.)])\s+/.test(l)) {
            cur.items.push(l.replace(/^(?:[-*•]|\d+[.)])\s+/, ""));
            after = "list";
        } else {
            const m = l.match(/^\*\*([^*]{2,60}?):?\*\*:?\s+(.+)$/);
            if (m && /:\*\*|\*\*:/.test(l.slice(0, m[1].length + 6))) cur.inline.push([aboutPlain(m[1]), aboutPlain(m[2])]);
            else if (after !== "list") cur.paras.push(aboutPlain(l));
            after = "para";
        }
    });
    return secs;
}

// "**Name (30%):** detail" / "Name: detail" / "**Name** — detail" → { name, desc }
function aboutItem(raw) {
    const m = raw.match(/^\*\*(.+?)\*\*\s*(.*)$/) || raw.match(/^([^:]{2,70}):\s+(.+)$/);
    if (!m) {
        const t = aboutPlain(raw), sp = t.length > 45 ? t.match(/^(.{4,60}?)(?:\s+—\s+|\s+(?=\())(.+)$/) : null;
        return sp ? { name: sp[1], desc: sp[2].replace(/^\(([^()]*)\)$/, "$1") } : { name: t, desc: "" };
    }
    let name = aboutPlain(m[1]).replace(/:$/, ""), desc = aboutPlain(m[2]);
    const par = desc.match(/^(\([^)]*\)):\s*(.*)$/); // "**Name** (~80% revenue): detail"
    if (par) { name += ` ${par[1]}`; desc = par[2]; }
    return { name, desc: desc.replace(/^[:—–-]\s*/, "") };
}

function aboutSegments(sec) {
    if (sec.rows.length >= 3) { // header + at least two rows
        const [head, ...body] = sec.rows;
        const cut = body.findIndex((r, i) => i > 1 && r.slice(1).every(c => !c)); // a label-only row starts a second table (e.g. "Geography")
        const rows = (cut > 0 ? body.slice(0, cut) : body).filter(r => r[0] && !/^(?:total\b|Q\d\b)/i.test(r[0]));
        const cells = i => rows.map(r => r[i] || "");
        const wordy = i => cells(i).filter(c => (c.match(/[A-Za-z]{3,}/g) || []).length >= 1 && !/^[~₹$+\-–\d]/.test(c)).length >= rows.length * 0.6;
        const dated = h => /\bQ\d\b|growth|margin|ebitda|yoy|result|trend|outlook|ebit\b/i.test(h);
        const idx = head.map((_, i) => i).slice(1);
        const di = idx.find(i => !dated(head[i]) && wordy(i));
        const si = idx.find(i => i !== di && /share|mix|%|contribution|weight/i.test(head[i]) && !/growth|margin|ebitda|market share/i.test(head[i]) && cells(i).filter(c => /\d.*%/.test(c) && c.length <= 16).length >= rows.length * 0.6);
        return rows.map(r => ({ name: r[0], desc: di ? r[di] || "" : "", stat: si && /\d.*%/.test(r[si] || "") && r[si].length <= 16 ? r[si] : "", statLabel: si ? head[si] : "" }));
    }
    return sec.items.length >= 2 ? sec.items.filter(t => !/^no\s/i.test(t)).map(aboutItem) : [];
}

function buildAbout(analysis) {
    if (!analysis || !analysis.business_overview) return null;
    const secs = parseAboutBlocks(analysis.business_overview);
    const does = secs.find(s => /what the company/i.test(s.title));
    const snap = secs.find(s => /company snapshot/i.test(s.title));

    let lead = does ? does.paras[0] || "" : "";
    if (!lead && !snap) lead = (secs.find(s => !/^note\b/i.test(s.title) && s.paras.some(p => p.length > 90)) || { paras: [] }).paras.find(p => p.length > 90) || "";
    lead = lead.replace(/:$/, ".");

    const facts = [];
    const pushFact = (k, v) => { if (k && v && !ABOUT_FACT_SKIP.test(k) && !/\bstored\b|company_financials/i.test(v) && !facts.some(f => f[0].toLowerCase() === k.toLowerCase())) facts.push([k, v]); };
    if (snap) snap.rows.slice(1).forEach(r => pushFact(r[0], r[1]));
    secs.forEach(s => s.inline.forEach(([k, v]) => { if (ABOUT_INLINE_FACT.test(k)) pushFact(k, v); }));

    // Named segment sections first, then a list inside "What the Company Does", then bare revenue splits.
    const named = secs.filter(s => s !== does && ABOUT_SEG_RE.test(s.title) && !ABOUT_NOT_SEG_RE.test(s.title));
    const isMix = s => /^(?:post-\S+ )?(?:revenue|loan) mix/i.test(s.title);
    const cands = [...named.filter(s => !isMix(s)), ...(does ? [does] : []), ...named.filter(isMix)];
    let segments = [], segTitle = "";
    for (const s of cands) {
        const list = aboutSegments(s);
        if (list.length >= 2) { segments = list; segTitle = s === does ? "What it offers" : s.title; break; }
    }

    const pos = secs.find(s => /^competitive position|^market position/i.test(s.title) && (s.paras.length || s.items.length));
    const position = pos ? { title: pos.title, text: pos.paras[0] || "", items: pos.paras.length ? [] : pos.items.slice(0, 4).map(aboutPlain) } : null;
    if (!lead && !facts.length && !segments.length) return null;
    return { lead, facts: facts.slice(0, 7), segments, segTitle, position };
}

// Opening line: whole sentences up to ~300 characters, so the card stays a quick read.
function aboutIntro(text) {
    const parts = String(text || "").match(/[^.!?]+(?:[.!?](?!\s|$)[^.!?]*)*[.!?]*\s*/g) || [];
    let out = "";
    for (const s of parts) { if (out && (out + s).length > 300 && !/\b(?:Ltd|Inc|Co|Dr|Mr|vs|No|approx|[A-Z])\.\s*$/.test(out)) break; out += s; }
    return out.trim();
}
const ABOUT_FACT_ORDER = [/^(?:headquarters|hq\b)/i, /^(?:ownership|promoter|parent|group|major shareholders|key shareholder)/i, /^(?:md|ceo|country md|founder|executive chairman|chairman|management)/i, /^(?:founded|formed|listed|in india since|origin)/i];
function aboutFacts(about) {
    const picked = [];
    ABOUT_FACT_ORDER.forEach(re => { const f = about.facts.find(x => re.test(x[0]) && !picked.includes(x)); if (f) picked.push(f); });
    about.facts.forEach(f => { if (picked.length < 4 && !picked.includes(f)) picked.push(f); });
    return picked.slice(0, 4);
}

function AboutCard({ analysis, raw, symbol, D }) {
    const about = useMemo(() => buildAbout(analysis), [analysis]);
    const name = analysis?.company_name || shortName(raw?.name) || symbol;
    const sector = String(analysis?.sector || raw?.sector || "").trim();
    const wrap = { padding: "clamp(16px, 1.6vw, 20px)" };
    const intro = { margin: 0, fontSize: 14, lineHeight: 1.65, color: D.text, maxWidth: "110ch" };
    const cutAt = sector.indexOf(" — ");
    const area = cutAt > 0 ? sector.slice(0, cutAt) : sector;

    if (!about) {
        return (
            <Card D={D} id="ptd-about" pad={0}>
                <div style={wrap}>
                    <CardTitle D={D} title={`About ${name}`} sub={sector || null} />
                    <p style={{ ...intro, fontSize: 13, color: D.muted }}>A written profile isn't available for this company yet.</p>
                </div>
            </Card>
        );
    }

    const lead = cap1(aboutIntro(about.lead) || (cutAt > 0 ? sector.slice(cutAt + 3) : sector));
    const facts = aboutFacts(about);
    const segNames = about.segments.map(s => s.name.replace(/\s*\([^)]*\)\s*$/, ""));
    const segText = segNames.slice(0, 5).join(", ") + (segNames.length > 5 ? ` and ${segNames.length - 5} more` : "");
    const date = analysis.analyzed_at ? parseIst(String(analysis.analyzed_at).replace(/([+-]\d{2})$/, "$1:00")) : null;
    const asOf = date ? `${date.d} ${MONTHS[date.mo]} ${date.y}` : null;
    const fact = (k, v, wide) => (
        <div key={k} className={wide ? "wide" : undefined} style={{ minWidth: 0 }}>
            <dt style={{ fontSize: 12, color: D.muted }}>{k}</dt>
            <dd className="ptd-clamp" title={v} style={{ margin: "4px 0 0", fontSize: 13, fontWeight: 500, lineHeight: 1.5, color: D.text }}>{v}</dd>
        </div>
    );
    return (
        <Card D={D} id="ptd-about" pad={0}>
            <div style={wrap}>
                <CardTitle D={D} title={`About ${name}`} sub={lead === sector ? null : area}
                    right={asOf && <span style={{ fontSize: 12.5, color: D.muted }}>Updated {asOf}</span>} />
                <p style={intro}>{lead}</p>
                <dl className="ptd-facts" style={{ "--n": Math.max(1, facts.length + (segText ? 2 : 0)) }}>
                    {segText && fact("Businesses", segText, true)}
                    {facts.map(([k, v]) => fact(k, v))}
                </dl>
            </div>
            <AnalysisReader analysis={analysis} D={D} />
        </Card>
    );
}
// One-sentence version for the overview
function aboutLead(analysis) {
    const about = buildAbout(analysis);
    return about ? cap1(aboutIntro(about.lead)) || null : null;
}

// ─── SHAREHOLDING / PRICE PARSERS ─────────────────────────────────────────────
const MONTH_IDX = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
function parseQuarterLabel(s) {
    const str = String(s || "");
    const m = str.match(/([A-Za-z]{3})[A-Za-z]*[\s,'\-]*(\d{4})/);
    if (m && MONTH_IDX[m[1].toLowerCase()] != null) return Date.UTC(Number(m[2]), MONTH_IDX[m[1].toLowerCase()], 1);
    const t = Date.parse(str);
    return isNaN(t) ? NaN : t;
}
function parseHolding(q) {
    let arr = q;
    if (typeof arr === "string") { try { arr = JSON.parse(arr); } catch { arr = null; } }
    if (!Array.isArray(arr)) return [];
    return arr
        .map(r => ({ date: r?.date, t: parseQuarterLabel(r?.date), promoter: n(r?.promoters), fii: n(r?.fiis), dii: n(r?.diis) }))
        .filter(r => !isNaN(r.t) && (r.promoter != null || r.fii != null || r.dii != null))
        .sort((a, b) => a.t - b.t);
}

// ─── TECHLENS SCREEN FOOTPRINT ────────────────────────────────────────────────
// Matches come from the screen_flags materialized view (one row per ticker + screen id, ids = table names).
// Names and groupings mirror the Screens tab.
const SCREEN_GROUPS = [
    { key: "breakouts", label: "Breakouts", colorKey: "green" },
    { key: "postgap", label: "Post-breakout (weekly)", colorKey: "cyan" },
    { key: "pullbacks", label: "Pullbacks", colorKey: "blue" },
    { key: "bases", label: "Tight bases", colorKey: "purple" },
    { key: "trend", label: "Trend & strength", colorKey: "indigo" },
    { key: "momentum", label: "Momentum", colorKey: "amber" },
    { key: "bearish", label: "Bearish", colorKey: "rose" },
];
const SCREEN_DEFS = [
    { id: "fresh_breakout", table: "fresh_breakout", label: "Fresh Breakout", group: "breakouts" },
    { id: "fresh_breakout_weekly", table: "fresh_breakout_weekly", label: "Fresh Breakout (Weekly)", group: "breakouts" },
    { id: "high_52w_breakout", table: "high_52w_breakout", label: "52W High Breakout", group: "breakouts" },
    { id: "pivot_breakout", table: "pivot_breakout", label: "Pivot Breakout", group: "breakouts" },
    { id: "volume_breakout", table: "volume_breakout", label: "Volume Breakout", group: "breakouts" },
    { id: "fresh_gap_breakout", table: "fresh_gap_breakout", label: "Fresh Gap Breakout (Weekly)", group: "breakouts" },
    { id: "multiyear_high_breakout", table: "multiyear_high_breakout", label: "Multiyear High Breakout", group: "breakouts" },
    { id: "multiyear_high_soon", table: "multiyear_high_soon", label: "Multiyear High Soon", group: "breakouts" },
    { id: "weekly_breakout_soon", table: "weekly_breakout_soon", label: "Weekly Breakout Soon", group: "breakouts" },

    { id: "post_gap_tight_base", table: "post_gap_tight_base", label: "Post Breakout Tight Base", group: "postgap" },
    { id: "post_gap_consolidation", table: "post_gap_consolidation", label: "Post Breakout Consolidation", group: "postgap" },
    { id: "post_gap_extended", table: "post_gap_extended", label: "Post Breakout Extended", group: "postgap" },

    { id: "pullback_to_50dma", table: "pullback_to_50dma", label: "Pullback to 50 DMA", group: "pullbacks" },
    { id: "pivot_retest", table: "pivot_retest", label: "Pivot Retest", group: "pullbacks" },
    { id: "shallow_pullback", table: "shallow_pullback", label: "Shallow Pullback", group: "pullbacks" },
    { id: "weekly_pullback", table: "weekly_pullback", label: "Weekly Pullback", group: "pullbacks" },
    { id: "volume_dryup_pullback", table: "volume_dryup_pullback", label: "Volume Dry-up Pullback", group: "pullbacks" },
    { id: "multiyear_breakout_pullback", table: "multiyear_breakout_pullback", label: "Multiyear High + Pullback", group: "pullbacks" },

    { id: "leadership_tight_base", table: "leadership_tight_base", label: "Strict Tight Base", group: "bases" },
    { id: "leadership_vcp", table: "leadership_vcp", label: "Volatility Contraction", group: "bases" },
    { id: "leadership_near_breakout", table: "leadership_near_breakout", label: "Tight Near Breakout", group: "bases" },
    { id: "leadership_weekly_tight", table: "leadership_weekly_tight", label: "Weekly Tight Base", group: "bases" },
    { id: "leadership_high_tight_flag", table: "leadership_high_tight_flag", label: "High Tight Flag", group: "bases" },

    { id: "minervini_screen", table: "minervini_screen", extra: "&passes_all=eq.true", label: "Trend Template: all 8", group: "trend" },
    { id: "trend_template_7of8", table: "trend_template_7of8", label: "Trend Template: 7 of 8", group: "trend" },
    { id: "power_trend", table: "power_trend", label: "Power Trend", group: "trend" },
    { id: "stage2_early", table: "stage2_early", label: "Stage 2 Early", group: "trend" },
    { id: "rs_rating_leaders", table: "rs_rating_leaders", label: "RS Rating Leaders", group: "trend" },
    { id: "rs_improving", table: "rs_improving", label: "RS Improving", group: "trend" },

    { id: "adx_di_screen", table: "adx_di_screen", label: "ADX / DI Momentum", group: "momentum" },
    { id: "rsi_momentum_screen", table: "rsi_momentum_screen", label: "RSI Momentum", group: "momentum" },
    { id: "volume_momentum_screen", table: "volume_momentum_screen", label: "Volume Momentum", group: "momentum" },

    { id: "stage4_downtrend", table: "stage4_downtrend", label: "Stage 4 Downtrend", group: "bearish" },
    { id: "fresh_breakdown", table: "fresh_breakdown", label: "Fresh Breakdown", group: "bearish" },
    { id: "bearish_tight_base", table: "bearish_tight_base", label: "Bearish Tight Base", group: "bearish" },
];

// ─── CORPORATE ANNOUNCEMENTS · DATA LAYER ─────────────────────────────────────
// Source: public.corporate_announcements (NSE feed). The query selects only the columns the UI needs;
// search_vector, isin, created_at and the pipeline flags (priority/processed/status) never leave the server.
// Paging is keyset-based on (announcement_datetime, seq_id) so each page is a single index range scan.
const ANN_PAGE = 100;
const ANN_PREVIEW = 6; // rows shown before "Show all"
const ANN_COLS = "seq_id,category,announcement_text,announcement_datetime,attachment_url,attachment_size,tags";
const ANN_TTL = 5 * 60 * 1000;
const ANN_CACHE = new Map(); // symbol -> { rows, hasMore, ts }  (revisits within 5 min are instant)
const IST_MS = 330 * 60000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

// Buckets are derived from NSE's free-text `category` first, then the filing text. The `tags` / `priority`
// columns are only a last-resort fallback: they are noisy (e.g. trading-window notices are tagged ORDER_FLOW,
// voting results are tagged EARNINGS).
const ANN_BUCKETS = [
    { key: "results",  label: "Results & board",      tone: "blue" },
    { key: "deals",    label: "Deals & orders",       tone: "green" },
    { key: "capital",  label: "Capital & ratings",    tone: "amber" },
    { key: "people",   label: "Management",           tone: "purple" },
    { key: "risk",     label: "Risk & legal",         tone: "rose" },
    { key: "investor", label: "Investor comms",       tone: "cyan" },
    { key: "meetings", label: "Shareholder meetings", tone: "indigo" },
    { key: "routine",  label: "Routine",              tone: "slate" },
];
const ANN_BUCKET_BY_KEY = Object.fromEntries(ANN_BUCKETS.map(b => [b.key, b]));
const annColor = (C, key) => { const t = ANN_BUCKET_BY_KEY[key] && ANN_BUCKET_BY_KEY[key].tone; return (t && C[t]) || "#94a3b8"; };

const ANN_CAT_RULES = [
    [/newspaper|trading window|loss of share|duplicate share/i, "routine", "low"],
    [/fraud|default|arrest|insolvency|litigation|dispute|action\(s\) taken|orders? passed|penalt|disciplinary|winding|liquidation|resolution plan/i, "risk", "high"],
    [/outcome of board|financial results?|earnings|integrated filing/i, "results", "high"],
    [/board meeting/i, "results", "med"],
    [/resignation/i, "people", "high"],
    [/appointment|cessation|change in management|directorate|key managerial|auditor/i, "people", "med"],
    [/dividend|record date|bonus|split|sub-?division|buy-?back|rights|consolidation|capital reduction/i, "capital", "high"],
    [/esop|esos|esps|allotment|employee stock/i, "capital", "low"],
    [/rating/i, "capital", "med"],
    [/bagging|receiving of orders|acquisition|merger|amalgamation|demerger|arrangement|restructuring|joint venture|divest|disposal|slump|fund raising|preferential|qip|ncd|debenture/i, "deals", "high"],
    [/launch|new project|capacity|expansion|commissioning/i, "deals", "med"],
    [/shareholders? meeting|general meeting|postal ballot|voting|scrutini/i, "meetings", "med"],
    [/analysts|investor|con\.? call|presentation|transcript/i, "investor", "med"],
];
const ANN_TEXT_RULES = [
    [/tax(?:es)? at source|\btds\b|not registered|e-?mail (?:ids?|addresses)|machine[- ]readable|legible|updation of cin|\bcin\b|dispatch of|loss of share|duplicate/i, "routine", "low"],
    [/\b(?:fire|explosion|penalty|show[- ]cause|raid|search and seizure|fraud|default|strike|lockout|cyber|insolvency|nclt|nclat|aptel|tribunal|litigation|sebi order|gst (?:notice|order|demand)|income[- ]tax (?:notice|order|demand))\b/i, "risk", "high"],
    [/\b(?:acqui(?:re|sition|red)|merger|amalgamation|demerger|joint venture|slump sale|divest)/i, "deals", "high"],
    [/\b(?:orders?|contracts?|letter of award|loi|awarded|bidder|h-?1|mou|partnership|launch(?:ed|es)?|commission(?:ed|ing)|capacity|expansion)\b/i, "deals", "med"],
    [/\b(?:dividend|bonus|buy-?back|stock split|sub-?division|record date|rights issue|fund ?raising|ncds?|debentures?|qip|preferential|warrants?)\b/i, "capital", "high"],
    [/reclassif|promoter (?:holding|group)|pledge|encumbr|block deal|open offer/i, "capital", "med"],
    [/\b(?:credit rating|crisil|icra|care ratings|india ratings|acuit[eé])\b/i, "capital", "med"],
    [/\b(?:ceo|cfo|chief (?:executive|financial)|managing director|chairman|resign(?:ed|ation)?)\b/i, "people", "high"],
    [/\b(?:appoint(?:ed|ment)?|re-?appoint(?:ed|ment)?|cessation|key managerial|auditors?)\b/i, "people", "med"],
    [/\b(?:financial results?|quarter ended|unaudited|audited|earnings|q[1-4] ?fy ?\d{2})\b/i, "results", "med"],
    [/\b(?:transcript|presentation)\b/i, "investor", "med"],
    [/\b(?:institutional investors?|analysts?|investor meet|conference|con\.? call)\b/i, "investor", "low"],
    [/\b(?:agm|annual general meeting|egm|postal ballot|e-?voting)\b/i, "meetings", "med"],
];
const ANN_TAG_FALLBACK = {
    EARNINGS: ["results", "med"], BOARD_MEETING: ["results", "med"], MANAGEMENT_CHANGE: ["people", "med"],
    DIVIDEND: ["capital", "med"], CORPORATE_ACTION: ["capital", "med"], "M&A": ["deals", "high"],
    ORDER_FLOW: ["deals", "med"], TRANSCRIPT: ["investor", "med"], INVESTOR_ACTIVITY: ["investor", "low"],
};

function classifyAnn(row) {
    const cat = String(row.category || "").trim();
    const text = String(row.announcement_text || "");
    let bucket = null, imp = "low";
    for (const [re, b, i] of ANN_CAT_RULES) if (re.test(cat)) { bucket = b; imp = i; break; }
    if (bucket === "investor" && /analysts|institutional/i.test(cat)) {
        imp = /transcript|audio|recording|earnings call|presentation/i.test(text) ? "med" : "low";
    }
    if (!bucket) { // generic categories: Updates / General Updates / Press Release / Other
        for (const [re, b, i] of ANN_TEXT_RULES) if (re.test(text)) { bucket = b; imp = i; break; }
    }
    if (!bucket && /press release/i.test(cat)) { bucket = "investor"; imp = "med"; }
    if (!bucket) {
        const tags = Array.isArray(row.tags) ? row.tags : [];
        if (!tags.includes("INSIDER_WINDOW")) {
            for (const t of tags) if (ANN_TAG_FALLBACK[t]) { [bucket, imp] = ANN_TAG_FALLBACK[t]; break; }
        }
    }
    if (!bucket) { bucket = "routine"; imp = "low"; }
    if (bucket === "people" && /\b(?:ceo|cfo|chief (?:executive|financial)|managing director|chairman)\b/i.test(text)) imp = "high";
    return { bucket, imp };
}

const ANN_PRETTY_CAT = [
    [/analysts\/institutional/i, "Analyst / investor meet"], [/outcome of board meeting/i, "Board meeting outcome"],
    [/copy of newspaper/i, "Newspaper publication"], [/bagging\/receiving/i, "Order / contract"],
    [/pendency of litigation/i, "Litigation / dispute"], [/action\(s\) taken/i, "Regulatory action"],
    [/resignation of director/i, "Director / KMP resignation"], [/corporate insolvency/i, "Insolvency process (CIRP)"],
    [/credit rating/i, "Credit rating"], [/shareholders meeting/i, "Shareholder meeting"],
    [/esop\/esos/i, "ESOP allotment"], [/^change in management/i, "Change in management"],
];
const prettyCat = c => { const s = String(c || "").trim(); for (const [re, v] of ANN_PRETTY_CAT) if (re.test(s)) return v; return s; };
const ANN_SPECIAL = {
    "schedule of meet": "Schedule of analyst / investor meet", "transcript": "Conference call transcript",
    "investor presentation": "Investor presentation", "general updates": "General update", "general update": "General update", "updates": "Update",
};
const annNorm = s => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const cap1 = s => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

// NSE's `announcement_text` is mostly "<Company> has informed the Exchange about <Category>" — strip that
// boilerplate, pull the quoted subject/title where one exists, and fall back to a readable category label.
function cleanAnn(row) {
    const cat = String(row.category || "").trim();
    let t = String(row.announcement_text || "").replace(/\s+/g, " ").trim();
    t = t.replace(/^.{0,140}?\bhas\s+(?:informed|submitted|intimated|updated)\s+(?:to\s+)?the\s+Exchange\b[,.]?\s*(?:about|regarding|that)?\s*/i, "");
    let quoted = null;
    if (/^(?:updates?|general updates?|press release)/i.test(cat)) {
        const m = t.match(/[“"‘]([^“”"‘’]{14,}?)[”"’]|(?:^|[\s(])'([^']{14,}?)'(?=[\s.,;)]|$)/);
        if (m) quoted = (m[1] || m[2]).trim();
    }
    t = t.replace(/^['"‘’“”.,:;\s-]+/, "").replace(/^General Updates?\s*[-–:]\s*/i, "").replace(/['"‘’“”]+(\.)?$/, "$1").trim();
    const head = (quoted || t).replace(/^the\s+(?=\w)/i, "");
    const remN = annNorm(head), catN = annNorm(cat);
    let headline;
    if (ANN_SPECIAL[remN]) headline = ANN_SPECIAL[remN];
    else if (!remN || catN === remN || (remN.length >= 4 && catN.includes(remN))) headline = ANN_SPECIAL[catN] || prettyCat(cat) || "Announcement";
    else headline = cap1(head);
    return { headline };
}

function parseIst(s) {
    if (!s) return null;
    const str = String(s).trim();
    let ms;
    if (/(?:Z|[+-]\d{2}(?::?\d{2})?)$/.test(str.slice(10))) ms = Date.parse(str.replace(" ", "T"));
    else {
        const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/.exec(str);
        if (!m) return null;
        ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)) - IST_MS; // feed timestamps are NSE / IST wall-clock
    }
    if (isNaN(ms)) return null;
    const d = new Date(ms + IST_MS), pad = x => String(x).padStart(2, "0");
    return { ms, y: d.getUTCFullYear(), mo: d.getUTCMonth(), d: d.getUTCDate(), dow: d.getUTCDay(),
        day: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`, hm: `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}` };
}
function relTime(ms, now = Date.now()) {
    const s = Math.max(0, Math.round((now - ms) / 1000));
    if (s < 60) return "just now";
    if (s < 3600) return `${Math.floor(s / 60)}m ago`;
    if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
    const d = Math.floor(s / 86400);
    if (d < 14) return `${d}d ago`;
    if (d < 63) return `${Math.floor(d / 7)}w ago`;
    return `${Math.floor(d / 30)}mo ago`;
}
function istDayKey(offsetDays = 0) {
    const d = new Date(Date.now() + IST_MS - offsetDays * 86400000);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}
function tidySize(s) {
    const m = /^([\d.]+)\s*(KB|MB|GB)$/i.exec(String(s || "").trim());
    if (!m) return "";
    const v = parseFloat(m[1]), u = m[2].toUpperCase();
    return u === "KB" ? `${Math.round(v)} KB` : `${v.toFixed(1)} ${u}`;
}

function enrichAnn(row) {
    const p = parseIst(row.announcement_datetime);
    const { bucket, imp } = classifyAnn(row);
    const { headline } = cleanAnn(row);
    const url = /^https?:\/\//i.test(row.attachment_url || "") ? row.attachment_url : null;
    const ext = url ? ((url.split(/[?#]/)[0].match(/\.([a-z0-9]{2,4})$/i) || [])[1] || "file").toUpperCase() : null;
    return {
        id: row.seq_id, dtRaw: row.announcement_datetime, p, ms: p ? p.ms : 0, bucket, imp, headline,
        cat: prettyCat(row.category), url, ext, size: tidySize(row.attachment_size),
        search: `${headline} ${row.category || ""} ${ANN_BUCKET_BY_KEY[bucket].label}`.toLowerCase(),
    };
}

async function fetchAnnPage(sym, cursor, signal) {
    let url = `${SUPABASE_URL}/rest/v1/corporate_announcements?select=${ANN_COLS}&symbol=eq.${encodeURIComponent(sym)}`
        + `&order=announcement_datetime.desc,seq_id.desc&limit=${ANN_PAGE + 1}`;
    if (cursor) {
        const dt = String(cursor.dtRaw).replace(/"/g, "");
        url += `&or=${encodeURIComponent(`(announcement_datetime.lt."${dt}",and(announcement_datetime.eq."${dt}",seq_id.lt.${Number(cursor.id)}))`)}`;
    }
    const res = await fetch(url, { signal, headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` } });
    if (!res.ok) throw new Error(`Filings request failed (HTTP ${res.status})`);
    const data = await res.json();
    const hasMore = data.length > ANN_PAGE;
    return { rows: (hasMore ? data.slice(0, ANN_PAGE) : data).map(enrichAnn), hasMore };
}


// ─── CORPORATE ANNOUNCEMENTS · UI ─────────────────────────────────────────────
function AnnIcon({ name, size = 14 }) {
    const p = { width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true };
    if (name === "search") return <svg {...p}><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" /></svg>;
    if (name === "file") return <svg {...p}><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /><path d="M9 14h6M9 17h4" /></svg>;
    if (name === "check") return <svg {...p}><path d="M5 12l5 5L20 7" /></svg>;
    return null;
}

const AnnRow = React.memo(function AnnRow({ r, D, C }) {
    const [open, setOpen] = useState(false);
    const col = annColor(C, r.bucket);
    const b = ANN_BUCKET_BY_KEY[r.bucket];
    const long = r.headline.length > 130;
    const dot = r.imp === "high" ? 11 : 9;
    const low = r.imp === "low";
    return (
        <div className="ptd-ann-row">
            <div className="ptd-ann-time" style={{ fontFamily: MONO, fontSize: 11.5, color: D.muted, paddingTop: 3, textAlign: "right" }}>{r.p ? r.p.hm : "--"}</div>
            <div style={{ position: "relative" }}>
                <span style={{ position: "absolute", left: "50%", top: 0, bottom: 0, width: 1, background: D.border, transform: "translateX(-50%)" }} />
                <span style={{
                    position: "absolute", left: "50%", top: 5, width: dot, height: dot, borderRadius: "50%", transform: "translateX(-50%)",
                    background: low ? D.card : col, border: `2px solid ${low ? withAlpha(col, 0.55) : col}`,
                    boxShadow: r.imp === "high" ? `0 0 0 4px ${withAlpha(col, 0.18)}` : "none",
                }} />
            </div>
            <div style={{ minWidth: 0 }}>
                <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "4px 8px", marginBottom: 4 }}>
                    <Chip color={col} style={{ padding: "2px 8px", fontSize: 10.5 }}>{b.label}</Chip>
                    <span style={{ fontSize: 11.5, color: D.muted, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.cat}</span>
                    {r.imp === "high" && <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: ".1em", textTransform: "uppercase", color: C.amber }}>Material</span>}
                    <span className="ptd-ann-inlinetime" style={{ fontFamily: MONO, fontSize: 11, color: D.muted }}>{r.p ? r.p.hm : ""}</span>
                </div>
                <div style={{
                    fontSize: 14, lineHeight: 1.45, fontWeight: low ? 500 : 600, color: low ? D.subtext : D.text, wordBreak: "break-word",
                    ...(open ? {} : { display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }),
                }}>{r.headline}</div>
                {long && (
                    <button onClick={() => setOpen(o => !o)} style={{ border: "none", background: "none", padding: 0, marginTop: 4, cursor: "pointer", fontSize: 11.5, fontWeight: 600, color: D.accent }}>
                        {open ? "Show less" : "Show more"}
                    </button>
                )}
            </div>
            {r.url && (
                <div className="ptd-ann-attachcell">
                    <a className="ptd-ann-attach" href={r.url} target="_blank" rel="noopener noreferrer" title="Open the original filing on NSE" aria-label={`Open original filing (${r.ext})`}>
                        <AnnIcon name="file" size={13} />
                        <span>{r.ext}{r.size ? ` · ${r.size}` : ""}</span>
                    </a>
                </div>
            )}
        </div>
    );
});

function AnnouncementsSection({ symbol, company, D, C }) {
    const sym = String(symbol || "").trim().toUpperCase();
    const rootRef = useRef(null);
    const abortRef = useRef(null);
    const [st, setSt] = useState(() => {
        const c = ANN_CACHE.get(sym);
        return c && Date.now() - c.ts < ANN_TTL
            ? { status: "ready", rows: c.rows, hasMore: c.hasMore, error: "" }
            : { status: "idle", rows: [], hasMore: false, error: "" };
    });
    const [paging, setPaging] = useState(false);
    const [bucket, setBucket] = useState("all");
    const [q, setQ] = useState("");
    const [material, setMaterial] = useState(false);
    const [showRoutine, setShowRoutine] = useState(false);
    const [allRows, setAllRows] = useState(false);

    const start = useCallback(() => {
        if (abortRef.current) abortRef.current.abort();
        const ac = new AbortController();
        abortRef.current = ac;
        setSt(s => ({ ...s, status: "loading", error: "" }));
        fetchAnnPage(sym, null, ac.signal)
            .then(({ rows, hasMore }) => {
                if (ac.signal.aborted) return;
                ANN_CACHE.set(sym, { rows, hasMore, ts: Date.now() });
                setSt({ status: "ready", rows, hasMore, error: "" });
            })
            .catch(e => {
                if (ac.signal.aborted || (e && e.name === "AbortError")) return;
                setSt(s => ({ ...s, status: "error", error: String((e && e.message) || e) }));
            });
    }, [sym]);

    // Lazy: nothing is requested until the section is within ~700px of the viewport (or the nav jumps to it).
    useEffect(() => {
        if (st.status !== "idle") return undefined;
        const el = rootRef.current;
        if (!el || typeof IntersectionObserver === "undefined") { start(); return undefined; }
        const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { io.disconnect(); start(); } }, { rootMargin: "700px 0px" });
        io.observe(el);
        return () => io.disconnect();
    }, [st.status, start]);
    useEffect(() => () => { if (abortRef.current) abortRef.current.abort(); }, []);

    const loadMore = () => {
        const last = st.rows[st.rows.length - 1];
        if (!last || paging) return;
        if (abortRef.current) abortRef.current.abort();
        const ac = new AbortController();
        abortRef.current = ac;
        setPaging(true);
        setSt(s => ({ ...s, error: "" }));
        fetchAnnPage(sym, last, ac.signal)
            .then(({ rows, hasMore }) => {
                if (ac.signal.aborted) return;
                const seen = new Set(st.rows.map(r => r.id));
                const merged = st.rows.concat(rows.filter(r => !seen.has(r.id)));
                ANN_CACHE.set(sym, { rows: merged, hasMore, ts: Date.now() });
                setSt({ status: "ready", rows: merged, hasMore, error: "" });
                setPaging(false);
            })
            .catch(e => {
                if (ac.signal.aborted || (e && e.name === "AbortError")) return;
                setPaging(false);
                setSt(s => ({ ...s, error: String((e && e.message) || e) }));
            });
    };

    // ── summary numbers, bucket counts and the 6-month activity strip ──
    const view = useMemo(() => {
        const rows = st.rows;
        const now = Date.now(), cutoff = now - 90 * 86400000;
        const counts = {}; let high = 0, n90 = 0, h90 = 0;
        rows.forEach(r => {
            counts[r.bucket] = (counts[r.bucket] || 0) + 1;
            if (r.imp === "high") high++;
            if (r.ms >= cutoff) { n90++; if (r.imp === "high") h90++; }
        });
        const oldest = rows.length ? rows[rows.length - 1] : null;
        const lastResults = rows.find(r => r.bucket === "results" && r.imp === "high") || rows.find(r => r.bucket === "results") || null;
        const nonRoutine = rows.find(r => r.bucket !== "routine") || rows[0] || null;

        const nowIst = new Date(now + IST_MS);
        const list = [];
        for (let i = 5; i >= 0; i--) {
            const dt = new Date(Date.UTC(nowIst.getUTCFullYear(), nowIst.getUTCMonth() - i, 1));
            list.push({ key: `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}`, label: MONTHS[dt.getUTCMonth()], total: 0, high: 0, partial: false });
        }
        const idx = new Map(list.map((m, i) => [m.key, i]));
        rows.forEach(r => { if (!r.p) return; const i = idx.get(r.p.day.slice(0, 7)); if (i != null) { list[i].total++; if (r.imp === "high") list[i].high++; } });
        let from = 0;
        if (st.hasMore && oldest && oldest.p) { const oi = idx.get(oldest.p.day.slice(0, 7)); if (oi != null) { from = oi; list[oi].partial = true; } }
        return { counts, high, n90, h90, cutoff, oldest, lastResults, nonRoutine, months: list.slice(from), now };
    }, [st.rows, st.hasMore]);

    // ── filter + group by IST day ──
    const list = useMemo(() => {
        const needle = q.trim().toLowerCase();
        const rows = st.rows.filter(r => {
            if (bucket !== "all" && r.bucket !== bucket) return false;
            if (bucket === "all" && r.bucket === "routine" && !showRoutine) return false;
            if (material && r.imp !== "high") return false;
            if (needle && !r.search.includes(needle)) return false;
            return true;
        });
        const today = istDayKey(0), yest = istDayKey(1);
        const groups = [];
        rows.forEach(r => {
            const key = r.p ? r.p.day : "unknown";
            let g = groups[groups.length - 1];
            if (!g || g.key !== key) {
                const label = !r.p ? "Undated"
                    : key === today ? `Today · ${DOW[r.p.dow]}, ${r.p.d} ${MONTHS[r.p.mo]}`
                    : key === yest ? `Yesterday · ${DOW[r.p.dow]}, ${r.p.d} ${MONTHS[r.p.mo]}`
                    : `${DOW[r.p.dow]}, ${r.p.d} ${MONTHS[r.p.mo]} ${r.p.y}`;
                g = { key, label, items: [] };
                groups.push(g);
            }
            g.items.push(r);
        });
        return { rows, groups };
    }, [st.rows, bucket, q, material, showRoutine]);

    const shown = useMemo(() => {
        if (allRows) return list.groups;
        let left = ANN_PREVIEW;
        const out = [];
        for (const g of list.groups) { if (left <= 0) break; out.push({ ...g, items: g.items.slice(0, left) }); left -= g.items.length; }
        return out;
    }, [list, allRows]);
    const foldedN = allRows ? 0 : Math.max(0, list.rows.length - ANN_PREVIEW);

    const routineN = view.counts.routine || 0;
    const hiddenRoutine = bucket === "all" && !showRoutine ? routineN : 0;
    const filtersOn = bucket !== "all" || q.trim() !== "" || material;
    const clearFilters = () => { setBucket("all"); setQ(""); setMaterial(false); };

    const pill = (on, color) => ({
        display: "inline-flex", alignItems: "center", gap: 7, flexShrink: 0, cursor: "pointer", padding: "6px 12px", borderRadius: 999,
        fontSize: 12.5, fontWeight: on ? 600 : 500, whiteSpace: "nowrap", transition: "all .12s",
        border: `1px solid ${on ? withAlpha(color, 0.5) : D.border}`, background: on ? withAlpha(color, 0.12) : "transparent", color: on ? color : D.subtext,
    });
    const kpi = (label, value, hint) => (
        <div style={{ padding: "12px 14px", borderRadius: 12, border: `1px solid ${D.border}`, background: D.soft, minWidth: 0 }}>
            <div style={{ fontSize: 10.5, fontWeight: 600, letterSpacing: ".1em", textTransform: "uppercase", color: D.muted, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{label}</div>
            <div style={{ fontFamily: MONO, fontSize: 20, fontWeight: 600, margin: "5px 0 3px", color: D.text, letterSpacing: "-0.02em" }}>{value}</div>
            <div style={{ fontSize: 11.5, color: D.subtext, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{hint}</div>
        </div>
    );

    const ready = st.status === "ready";
    const maxBar = Math.max(1, ...view.months.map(m => m.total));

    return (
        <div ref={rootRef} id="ptd-announcements" style={{ scrollMarginTop: 72 }}>
            <Card D={D}>
                <CardTitle D={D} title="Corporate announcements"
                    sub={`Every NSE disclosure by ${company || sym}, newest first, grouped by what it means for the stock. Open any row's file for the original filing.`}
                    right={<Chip color={D.accent}>NSE feed</Chip>} />

                {(st.status === "idle" || st.status === "loading") && (
                    <div style={{ display: "grid", gap: 10 }}>
                        {[0, 1, 2, 3, 4].map(i => <div key={i} style={{ height: 58, borderRadius: 12, background: D.soft, animation: "ptdPulse 1.4s ease-in-out infinite", animationDelay: `${i * 0.1}s` }} />)}
                    </div>
                )}

                {st.status === "error" && (
                    <div style={{ padding: "22px 16px", textAlign: "center", borderRadius: 12, border: `1px solid ${withAlpha(C.rose, 0.25)}`, background: withAlpha(C.rose, 0.07) }}>
                        <div style={{ fontSize: 13.5, color: D.text, fontWeight: 600 }}>Could not load announcements</div>
                        <div style={{ fontSize: 12, color: D.subtext, margin: "4px 0 12px" }}>{st.error}</div>
                        <button onClick={start} style={{ ...pill(true, D.accent), margin: "0 auto" }}>Try again</button>
                    </div>
                )}

                {ready && st.rows.length === 0 && (
                    <div style={{ padding: "34px 12px", textAlign: "center", color: D.muted, fontSize: 13 }}>
                        No exchange filings on record for {sym} yet.
                    </div>
                )}

                {ready && st.rows.length > 0 && (
                    <>
                        <div className="ptd-ann-kpis">
                            {kpi("Filings · 90 days", `${view.n90}${st.hasMore && view.oldest && view.oldest.ms >= view.cutoff ? "+" : ""}`, `${view.h90} material`)}
                            {kpi("Latest filing", st.rows[0].ms ? relTime(st.rows[0].ms, view.now) : "--", st.rows[0].cat)}
                            {kpi("Latest results", view.lastResults && view.lastResults.p ? `${view.lastResults.p.d} ${MONTHS[view.lastResults.p.mo]}` : "--", view.lastResults ? relTime(view.lastResults.ms, view.now) : "none in loaded filings")}
                            {kpi("Material, all loaded", String(view.high), `of ${st.rows.length}${st.hasMore ? "+" : ""} filings`)}
                        </div>

                        <div style={{ margin: "12px 0 16px", padding: "12px 14px 10px", borderRadius: 12, border: `1px solid ${D.border}`, background: D.soft }}>
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, marginBottom: 8 }}>
                                <span style={{ fontSize: 10.5, fontWeight: 600, letterSpacing: ".1em", textTransform: "uppercase", color: D.muted }}>Filing activity by month</span>
                                <span style={{ display: "inline-flex", gap: 12, fontSize: 11, color: D.subtext }}>
                                    <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}><span style={{ width: 8, height: 8, borderRadius: 2, background: C.amber }} />Material</span>
                                    <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}><span style={{ width: 8, height: 8, borderRadius: 2, background: withAlpha(D.muted, 0.45) }} />Other</span>
                                </span>
                            </div>
                            <div style={{ display: "flex", alignItems: "flex-end", gap: 8, height: 64 }}>
                                {view.months.map(m => {
                                    const h = m.total ? Math.max(4, (m.total / maxBar) * 40) : 2;
                                    const hh = m.total ? (m.high / m.total) * h : 0;
                                    return (
                                        <div key={m.key} title={`${m.label}: ${m.total} filings, ${m.high} material${m.partial ? " (partial month)" : ""}`} style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "flex-end", height: "100%" }}>
                                            <span style={{ fontFamily: MONO, fontSize: 10.5, color: D.muted, marginBottom: 3 }}>{m.total || ""}</span>
                                            <div style={{ width: "100%", maxWidth: 46, height: h, borderRadius: 4, overflow: "hidden", display: "flex", flexDirection: "column-reverse", background: withAlpha(D.muted, m.total ? 0.45 : 0.18) }}>
                                                <div style={{ height: hh, background: C.amber }} />
                                            </div>
                                            <span style={{ fontSize: 10.5, color: D.muted, marginTop: 4 }}>{m.label}{m.partial ? "*" : ""}</span>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>

                        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", marginBottom: 12 }}>
                            <div style={{ position: "relative", flex: "1 1 220px", minWidth: 0 }}>
                                <span style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", color: D.muted, display: "flex" }}><AnnIcon name="search" size={15} /></span>
                                <input className="ptd-ann-input" value={q} onChange={e => setQ(e.target.value)} placeholder="Search filings, e.g. dividend, order, AGM"
                                    aria-label="Search announcements"
                                    style={{ width: "100%", padding: "9px 12px 9px 34px", borderRadius: 10, border: `1px solid ${D.border}`, background: "transparent", color: D.text, fontSize: 13, fontFamily: SANS }} />
                            </div>
                            <button onClick={() => setMaterial(m => !m)} style={pill(material, C.amber)} aria-pressed={material}>
                                {material && <AnnIcon name="check" size={12} />}Material only
                            </button>
                            {routineN > 0 && bucket === "all" && (
                                <button onClick={() => setShowRoutine(s => !s)} style={pill(showRoutine, D.accent)} aria-pressed={showRoutine}>
                                    {showRoutine && <AnnIcon name="check" size={12} />}Routine ({routineN})
                                </button>
                            )}
                        </div>

                        <div style={{ display: "flex", gap: 6, overflowX: "auto", scrollbarWidth: "none", paddingBottom: 10 }}>
                            <button onClick={() => setBucket("all")} style={pill(bucket === "all", D.accent)}>
                                All <span style={{ fontFamily: MONO, fontSize: 11.5, opacity: 0.8 }}>{st.rows.length}</span>
                            </button>
                            {ANN_BUCKETS.filter(b => view.counts[b.key]).map(b => {
                                const col = annColor(C, b.key);
                                return (
                                    <button key={b.key} onClick={() => setBucket(bucket === b.key ? "all" : b.key)} style={pill(bucket === b.key, col)}>
                                        <span style={{ width: 7, height: 7, borderRadius: "50%", background: col }} />
                                        {b.label} <span style={{ fontFamily: MONO, fontSize: 11.5, opacity: 0.8 }}>{view.counts[b.key]}</span>
                                    </button>
                                );
                            })}
                        </div>

                        {list.groups.length === 0 ? (
                            <div style={{ padding: "30px 12px", textAlign: "center", color: D.muted, fontSize: 13, borderTop: `1px solid ${D.border}` }}>
                                Nothing matches these filters.{" "}
                                {filtersOn && <button onClick={clearFilters} style={{ border: "none", background: "none", cursor: "pointer", color: D.accent, fontWeight: 600, fontSize: 13, padding: 0 }}>Clear filters</button>}
                            </div>
                        ) : (
                            <div style={{ borderTop: `1px solid ${D.border}` }}>
                                {shown.map(g => (
                                    <div key={g.key}>
                                        <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "14px 8px 4px" }}>
                                            <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: ".12em", textTransform: "uppercase", color: D.muted, whiteSpace: "nowrap" }}>{g.label}</span>
                                            <span style={{ flex: 1, height: 1, background: D.border }} />
                                            <span style={{ fontFamily: MONO, fontSize: 11, color: D.muted }}>{g.items.length}</span>
                                        </div>
                                        {g.items.map(r => <AnnRow key={r.id} r={r} D={D} C={C} />)}
                                    </div>
                                ))}
                            </div>
                        )}

                        {(foldedN > 0 || (allRows && list.rows.length > ANN_PREVIEW)) && (
                            <MoreButton open={allRows} onClick={() => setAllRows(v => !v)} more={`Show all ${list.rows.length} filings`} less="Show latest only" D={D} style={{ margin: "14px 0 0 8px" }} />
                        )}

                        {foldedN === 0 && hiddenRoutine > 0 && list.groups.length > 0 && (
                            <div style={{ marginTop: 10, padding: "10px 12px", borderRadius: 10, background: D.soft, fontSize: 12, color: D.subtext, display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", justifyContent: "space-between" }}>
                                <span>{hiddenRoutine} routine filings hidden (trading-window notices, newspaper copies, letters to shareholders).</span>
                                <button onClick={() => setShowRoutine(true)} style={{ border: "none", background: "none", cursor: "pointer", color: D.accent, fontWeight: 600, fontSize: 12, padding: 0 }}>Show them</button>
                            </div>
                        )}

                        <div style={{ marginTop: 14, display: "flex", flexDirection: "column", alignItems: "center", gap: 8 }}>
                            {st.error && <div style={{ fontSize: 12, color: C.rose }}>{st.error}</div>}
                            {foldedN > 0 ? null : st.hasMore ? (
                                <button onClick={loadMore} disabled={paging} style={{ ...pill(false, D.accent), padding: "9px 18px", opacity: paging ? 0.6 : 1 }}>
                                    {paging ? "Loading…" : "Load older filings"}
                                </button>
                            ) : (
                                <div style={{ fontSize: 11.5, color: D.muted }}>
                                    All {st.rows.length} filings on record{view.oldest && view.oldest.p ? ` · oldest ${view.oldest.p.d} ${MONTHS[view.oldest.p.mo]} ${view.oldest.p.y}` : ""}
                                </div>
                            )}
                            <div style={{ fontSize: 11, color: D.muted, textAlign: "center", lineHeight: 1.6, maxWidth: 640 }}>
                                Categories and the Material flag are assigned automatically from NSE's category and the filing text to help you scan. Always read the original filing. {st.hasMore ? "* Month counts reflect loaded filings only." : ""}
                            </div>
                        </div>
                    </>
                )}
            </Card>
        </div>
    );
}

// ─── TECHNICAL INSIGHT ENGINE (shared by the Technicals tab and the P2P technical view) ─────
// ti = techFromSnapshot(...), ta = { sa: { rs_rating }, ws: weinstein row }, foot = { ids: screen ids }
function buildTechInsight(ti, ta, foot) {
    if (!ti) return null;
    const sa = ta?.sa, ws = ta?.ws;
    const rs = n(sa?.rs_rating) ?? n(ws?.rs_rating);
    const mans = n(ws?.mansfield_rs), mansSlope = n(ws?.mansfield_rs_slope);
    const stageLabel = ws?.stage_label ? String(ws.stage_label) : null;
    const stageM = stageLabel ? stageLabel.match(/([1-4])/) : null;
    const stage = stageM ? Number(stageM[1]) : null;
    const sma = ti.sma, px = ti.price, L = ti.L;
    const hi = ti.hi52, lo = ti.lo52;
    const fromHigh = growth(px, hi, 2), aboveLow = growth(px, lo, 1);
    const vs200 = sma[200] ? growth(px, sma[200]) : null;
    const ext50 = sma[50] ? growth(px, sma[50]) : null;
    const dayChg = ti.dayChg, ret3m = ti.ret3m, ret6m = ti.ret6m;
    const rising = ti.hist != null && ti.histPrev != null ? ti.hist > ti.histPrev : null;
    const f0 = v => Math.round(v).toLocaleString("en-IN");

    // ── Minervini-style trend template (8 criteria) ──
    const have = (...v) => v.every(x => x != null);
    const tmpl = [
        { key: "p", label: "Price above 150- and 200-DMA", ok: have(sma[150], sma[200]) ? px > sma[150] && px > sma[200] : null, detail: have(sma[150], sma[200]) ? `${f0(px)} vs ${f0(sma[150])} / ${f0(sma[200])}` : null },
        { key: "x", label: "150-DMA above 200-DMA", ok: have(sma[150], sma[200]) ? sma[150] > sma[200] : null, detail: have(sma[150], sma[200]) ? `${f0(sma[150])} vs ${f0(sma[200])}` : null },
        { key: "r", label: "200-DMA rising for a month", ok: ti.slope200 != null ? ti.slope200 > 0 : null, detail: ti.slope200 != null ? `${sgn(ti.slope200, 1)} in 1M` : null },
        { key: "f", label: "50-DMA above 150- and 200-DMA", ok: have(sma[50], sma[150], sma[200]) ? sma[50] > sma[150] && sma[50] > sma[200] : null, detail: have(sma[50], sma[150], sma[200]) ? `${f0(sma[50])} vs ${f0(sma[150])} / ${f0(sma[200])}` : null },
        { key: "p50", label: "Price above 50-DMA", ok: sma[50] != null ? px > sma[50] : null, detail: sma[50] != null ? `${f0(px)} vs ${f0(sma[50])}` : null },
        { key: "low", label: "At least 30% above 52-week low", ok: aboveLow != null ? aboveLow >= 30 : null, detail: aboveLow != null ? `${aboveLow.toFixed(0)}% above low` : null },
        { key: "high", label: "Within 25% of 52-week high", ok: fromHigh != null ? fromHigh >= -25 : null, detail: fromHigh != null ? (fromHigh >= -0.05 ? "At 52W high" : `${Math.abs(fromHigh).toFixed(1)}% below high`) : null },
        { key: "rs", label: "RS Rating of 70 or more", ok: rs != null ? rs >= 70 : null, detail: rs != null ? `RS ${Math.round(rs)}` : "Not rated" },
    ];
    const met = tmpl.filter(t => t.ok === true).length, evaluated = tmpl.filter(t => t.ok != null).length;

    // ── scorecard ──
    const rsiScore = r => (r == null ? null : r <= 70 ? scoreBand(r, 35, 55, 70) : Math.max(35, 100 - (r - 70) * 2.5));
    const extScore = e => (e == null ? null : e < -3 ? Math.max(0, 100 - (-3 - e) * (100 / 17)) : e <= 10 ? 100 : e <= 30 ? 100 - (e - 10) * 4 : 20);
    const macdScore = ti.hist == null ? null : ti.hist > 0 ? (rising ? 90 : 70) : (rising ? 40 : 15);
    const stageScore = stage == null ? null : stage === 2 ? 100 : stage === 1 ? 45 : stage === 3 ? 30 : 0;
    const mansScore = mans == null ? null : mans > 0 ? (mansSlope != null && mansSlope > 0 ? 95 : 70) : (mansSlope != null && mansSlope > 0 ? 45 : 15);
    const relVolScore = ti.relVol != null && dayChg != null ? (dayChg >= 0 ? scoreBand(ti.relVol, 0.6, 1, 2) : scoreBand(ti.relVol, 2, 1, 0.6)) : null;
    const pillars = [
        { key: "trend", label: "Trend", w: 0.30, score: avg([evaluated >= 5 ? scoreBand((met / evaluated) * 8, 3, 6, 8) : null, scoreBand(vs200, -10, 5, 25), stageScore]),
          drivers: [evaluated >= 5 && `Template ${met}/${evaluated}`, vs200 != null && `${sgn(vs200, 1)} vs 200-DMA`, stageLabel].filter(Boolean) },
        { key: "mom", label: "Momentum", w: 0.20, score: avg([rsiScore(ti.rsi), scoreBand(ret3m, -5, 8, 25), macdScore]),
          drivers: [ti.rsi != null && `RSI ${ti.rsi.toFixed(0)}`, ret3m != null && `3M ${sgn(ret3m, 1)}`, ti.hist != null && `MACD ${ti.hist > 0 ? "positive" : "negative"}`].filter(Boolean) },
        { key: "rs", label: "Relative strength", w: 0.25, score: avg([rs != null ? scoreBand(rs, 40, 70, 90) : null, mansScore]),
          drivers: [rs != null && `RS Rating ${Math.round(rs)}`, mans != null && `Mansfield RS ${mans.toFixed(2)}`].filter(Boolean) },
        { key: "struct", label: "Price structure", w: 0.15, score: avg([scoreBand(fromHigh, -40, -15, -2), extScore(ext50)]),
          drivers: [fromHigh != null && (fromHigh >= -0.05 ? "At 52W high" : `${Math.abs(fromHigh).toFixed(1)}% below high`), ext50 != null && `${sgn(ext50, 1)} vs 50-DMA`].filter(Boolean) },
        { key: "vol", label: "Volume", w: 0.10, score: avg([ti.acc != null ? scoreBand(ti.acc, 0.7, 1.1, 1.8) : null, relVolScore]),
          drivers: [ti.acc != null && `Up/down volume ${ti.acc.toFixed(2)}x`, ti.relVol != null && `Today ${ti.relVol.toFixed(2)}x average`].filter(Boolean) },
    ];
    const avail = pillars.filter(p => p.score != null);
    const wSum = avail.reduce((a, p) => a + p.w, 0);
    const overall = wSum ? avail.reduce((a, p) => a + p.score * p.w, 0) / wSum : null;
    const oStatus = statusOf(overall);
    const verdict = overall == null ? "Not enough data"
        : overall >= 70 ? "Strong technical setup" : overall >= 55 ? "Constructive" : overall >= 40 ? "Neutral, mixed signals" : "Weak technicals";

    // ── signals ──
    const sig = [];
    const add = (tone, w, tag, title, detail) => sig.push({ tone, w, tag, title, detail });
    const f1 = (v, d = 1) => Number(v).toFixed(d);
    if (evaluated >= 7) {
        if (met === evaluated) add("pos", 3.4, "Full trend template", `All ${evaluated} trend-template criteria are met`, "Price, moving averages and relative strength are aligned in a Stage 2 uptrend.");
        else if (met >= evaluated - 1) add("pos", 2.2, "Near-complete uptrend", `${met} of ${evaluated} trend-template criteria are met`, "The structure of an uptrend is in place, with one condition still missing.");
        else if (met <= 3) add("neg", 3.2, "Trend not established", `Only ${met} of ${evaluated} trend-template criteria are met`, "Price and moving averages are not lined up for a healthy uptrend.");
    }
    if (stage === 2) add("pos", 2, "Stage 2 advance", `Weinstein stage: ${stageLabel}`, "In the advancing phase, where most large trend gains tend to happen.");
    else if (stage === 4) add("neg", 3.4, "Stage 4 decline", `Weinstein stage: ${stageLabel}`, "In the declining phase. Rallies in this phase tend to fail.");
    else if (stage === 3) add("neg", 1.8, "Stage 3 topping", `Weinstein stage: ${stageLabel}`, "The advance has stalled. Watch for a break below the 150-DMA.");
    if (sma[200] != null && px < sma[200]) add("neg", 2.4, "Below 200-DMA", `Trading ${f1(Math.abs(vs200))}% below its 200-day average`, "Price is in a long-term downtrend.");
    if (ti.lastCross && ti.lastCross.ago <= 30) {
        if (ti.lastCross.type === "golden") add("pos", 1.8, "Recent golden cross", `50-DMA crossed above 200-DMA ${ti.lastCross.ago} sessions ago`, "A medium-term trend turning up through the long-term trend.");
        else add("neg", 2.4, "Recent death cross", `50-DMA crossed below 200-DMA ${ti.lastCross.ago} sessions ago`, "A medium-term trend turning down through the long-term trend.");
    }
    if (ti.rsi != null) {
        if (ti.rsi >= 75) add("neg", 1.8, "Overbought", `RSI(14) is ${f1(ti.rsi, 0)}`, "Strong stocks can stay overbought, but a short-term pause becomes more likely.");
        else if (ti.rsi <= 30) add("neg", 1.6, "Oversold", `RSI(14) is ${f1(ti.rsi, 0)}`, "Selling pressure is heavy. Wait for price to stabilise before treating it as value.");
        else if (ti.rsi >= 55 && ti.hist != null && ti.hist > 0) add("pos", 1.2, "Positive momentum", `RSI(14) of ${f1(ti.rsi, 0)} with MACD above its signal line`, "Momentum is supporting the trend without being stretched.");
    }
    if (ext50 != null && ext50 > 25) add("neg", 2.2, "Extended from 50-DMA", `${f1(ext50)}% above its 50-day average`, "Moves this stretched often pause or pull back before the next leg.");
    if (fromHigh != null) {
        if (fromHigh >= -3) add("pos", 1.8, "Near 52-week high", fromHigh >= -0.05 ? "Trading at its 52-week high" : `Within ${f1(Math.abs(fromHigh))}% of its 52-week high`, "Stocks near highs have no overhead supply from trapped buyers.");
        else if (fromHigh <= -40) add("neg", 2, "Deep drawdown", `${f1(Math.abs(fromHigh))}% below its 52-week high`, "A long way back to the prior peak, with overhead resistance on the way.");
    }
    if (rs != null) {
        if (rs >= 85) add("pos", 2.6, "Relative-strength leader", `RS Rating of ${Math.round(rs)}`, "Outperforming the large majority of stocks in the TradeEdge universe.");
        else if (rs <= 30) add("neg", 2.2, "Relative-strength laggard", `RS Rating of only ${Math.round(rs)}`, "Underperforming most of the market.");
    }
    if (ti.acc != null) {
        if (ti.acc >= 1.4) add("pos", 1.6, "Accumulation", `Up-day volume is ${f1(ti.acc, 2)}x down-day volume over 20 sessions`, "Buyers have been more active than sellers.");
        else if (ti.acc <= 0.7) add("neg", 1.8, "Distribution", `Down-day volume is ${f1(1 / ti.acc, 2)}x up-day volume over 20 sessions`, "Sellers have been more active than buyers.");
    }
    if (ti.relVol != null && dayChg != null) {
        if (ti.relVol >= 1.5 && dayChg >= 1) add("pos", 1.4, "Volume-backed move", `Up ${f1(dayChg, 1)}% on ${f1(ti.relVol, 1)}x average volume`, "A rise on heavy volume is more likely to hold.");
        else if (ti.relVol >= 1.5 && dayChg <= -1) add("neg", 1.6, "Heavy-volume selling", `Down ${f1(Math.abs(dayChg), 1)}% on ${f1(ti.relVol, 1)}x average volume`, "A fall on heavy volume points to real selling pressure.");
    }
    // live TechLens screen matches
    const ids = new Set(foot?.ids || []);
    const inGroup = g => SCREEN_DEFS.filter(s => s.group === g && ids.has(s.id));
    const names = arr => arr.slice(0, 2).map(s => s.label).join(" and ") + (arr.length > 2 ? ` +${arr.length - 2} more` : "");
    const plural = arr => (arr.length > 1 ? "s" : "");
    const brk = inGroup("breakouts"), pbk = inGroup("pullbacks"), bas = inGroup("bases"), bear = inGroup("bearish");
    if (brk.length) add("pos", 2.6 + Math.min(brk.length, 3) * 0.2, "Breakout signal", `On ${brk.length} breakout screen${plural(brk)}: ${names(brk)}`, "These scans look for price clearing a recent or long-term resistance level.");
    if (pbk.length) add("pos", 1.8, "Pullback setup", `On ${pbk.length} pullback screen${plural(pbk)}: ${names(pbk)}`, "These scans look for orderly pullbacks within established uptrends.");
    if (bas.length) add("pos", 1.9, "Tight base forming", `On ${bas.length} tight-base screen${plural(bas)}: ${names(bas)}`, "These scans look for tight, low-volatility ranges with falling volume near highs.");
    if (bear.length) add("neg", 3.4, "Bearish screen flagged", `On ${bear.length} bearish screen${plural(bear)}: ${names(bear)}`, "These scans look for downtrends, breakdowns below support, and tight bases sitting just above support.");

    const strengths = sig.filter(s => s.tone === "pos").sort((a, b) => b.w - a.w);
    const watch = sig.filter(s => s.tone === "neg").sort((a, b) => b.w - a.w);
    return {
        ti, rs, mans, mansSlope, stage, stageLabel, ext50, vs200, fromHigh, aboveLow, dayChg, hi, lo, ret3m, ret6m, rising,
        tmpl, met, evaluated, pillars, overall, oStatus, verdict, strengths, watch,
    };
}

// ─── PEER-TO-PEER (P2P) ANALYSIS ──────────────────────────────────────────────
// Backend RPCs: get_stock_peers (target + closest-by-size peers in the same industry, with industry
// percentiles, pillar scores and benchmark medians) and get_peer_trends (annual series for charts).
// All ranking / percentile maths runs in Postgres (mv_peer_base); the browser only lays it out.
const PEER_LIMIT = 8;
const PEER_TTL = 10 * 60 * 1000;
const PEER_CACHE = new Map(); // symbol -> { data, trends, ts }

// Metric registry. dir: 1 = higher is better, -1 = lower is better, 0 = neutral (never shaded/ranked).
const PM = {
    market_cap_cr: { label: "Market cap", unit: "cr", dir: 0 },
    pe: { label: "P/E", unit: "x", dir: -1, med: "median_pe" },
    pb: { label: "P/B", unit: "x", dir: -1, med: "median_pb" },
    ps: { label: "P/S", unit: "x", dir: -1 },
    ev_ebitda: { label: "EV/EBITDA", unit: "x", dir: -1, med: "median_ev_ebitda" },
    div_yield_pct: { label: "Div. yield", unit: "pct", dir: 1, med: "median_div_yield_pct" },
    fcf_yield_pct: { label: "FCF yield", unit: "pct", dir: 1 },
    roe: { label: "ROE", unit: "pct", dir: 1, med: "median_roe" },
    roce: { label: "ROCE", unit: "pct", dir: 1, med: "median_roce" },
    roa: { label: "ROA", unit: "pct", dir: 1 },
    ebitda_margin: { label: "EBITDA margin", unit: "pct", dir: 1, med: "median_ebitda_margin" },
    pat_margin: { label: "Net margin", unit: "pct", dir: 1, med: "median_pat_margin" },
    rev_cagr_3y: { label: "Sales CAGR 3Y", unit: "pct", dir: 1, med: "median_rev_cagr_3y" },
    pat_cagr_3y: { label: "Profit CAGR 3Y", unit: "pct", dir: 1, med: "median_pat_cagr_3y" },
    eps_cagr_3y: { label: "EPS CAGR 3Y", unit: "pct", dir: 1 },
    rev_growth_fy: { label: "Sales growth FY", unit: "pct", dir: 1 },
    q_rev_yoy: { label: "Qtr sales YoY", unit: "pct", dir: 1, med: "median_q_rev_yoy" },
    q_pat_yoy: { label: "Qtr profit YoY", unit: "pct", dir: 1 },
    debt_eq: { label: "Debt / Equity", unit: "x2", dir: -1, med: "median_debt_eq" },
    interest_cover: { label: "Interest cover", unit: "x", dir: 1 },
    current_ratio: { label: "Current ratio", unit: "x2", dir: 1 },
    cfo_pat: { label: "CFO / PAT", unit: "x2", dir: 1 },
    promoter_pct: { label: "Promoter %", unit: "pct", dir: 0 },
    peer_score: { label: "Peer score", unit: "score", dir: 1 },
};
const PEER_VIEWS = [
    { id: "overview", label: "Overview", cols: ["market_cap_cr", "pe", "ev_ebitda", "roe", "roce", "rev_cagr_3y", "debt_eq", "peer_score"] },
    { id: "valuation", label: "Valuation", cols: ["market_cap_cr", "pe", "pb", "ps", "ev_ebitda", "div_yield_pct", "fcf_yield_pct"] },
    { id: "profitability", label: "Profitability", cols: ["roe", "roce", "roa", "ebitda_margin", "pat_margin", "cfo_pat"] },
    { id: "growth", label: "Growth", cols: ["rev_cagr_3y", "pat_cagr_3y", "eps_cagr_3y", "rev_growth_fy", "q_rev_yoy", "q_pat_yoy"] },
    { id: "balance", label: "Balance sheet", cols: ["debt_eq", "interest_cover", "current_ratio", "cfo_pat", "promoter_pct"] },
];
const PEER_STRIP = [
    { label: "Valuation", keys: ["pe", "pb", "ev_ebitda"] },
    { label: "Profitability", keys: ["roe", "roce", "ebitda_margin", "pat_margin"] },
    { label: "Growth", keys: ["rev_cagr_3y", "pat_cagr_3y", "q_rev_yoy"] },
    { label: "Balance sheet", keys: ["debt_eq", "interest_cover"] },
];
const PEER_PILLARS = [
    { k: "valuation_score", label: "Valuation" },
    { k: "growth_score", label: "Growth" },
    { k: "profitability_score", label: "Profitability" },
    { k: "balance_sheet_score", label: "Balance sheet" },
];
// Quadrant labels are written for: x right = better, y top = higher value.
const PEER_SCATTERS = [
    { id: "qv", label: "Quality vs valuation", x: "roe", y: "pe", q: { tr: "Quality, priced in", br: "Quality at a discount", tl: "Pricey, weaker returns", bl: "Cheap, weaker returns" } },
    { id: "gv", label: "Growth vs valuation", x: "rev_cagr_3y", y: "pe", q: { tr: "Growth, priced in", br: "Growth at a discount", tl: "Pricey, slower growth", bl: "Cheap, slower growth" } },
    { id: "mr", label: "Margins vs returns", x: "ebitda_margin", y: "roce", q: { tr: "Fat margins, high returns", br: "Fat margins, low returns", tl: "Lean margins, high returns", bl: "Lean margins, low returns" } },
];
const PEER_TREND_METRICS = [
    { id: "rev", label: "Revenue", sub: "Indexed: first year in view = 100" },
    { id: "ebitda_margin", label: "EBITDA margin", sub: "% of revenue" },
    { id: "pat_margin", label: "Net margin", sub: "% of revenue" },
];
const peerPalette = C => [C.purple, C.amber, C.cyan, C.rose, C.green, C.indigo, "#94a3b8", "#f472b6", "#a3e635"];

function fmtReg(reg, k, v) {
    const u = reg[k] ? reg[k].unit : null, x = n(v);
    if (x == null) return "--";
    if (u === "spct") return sgn(x, 1);
    if (u === "num0") return String(Math.round(x));
    if (u === "num2") return x.toFixed(2);
    if (u === "tmpl") return `${Math.round(x)}/8`;
    if (u === "stage") return `Stage ${Math.round(x)}`;
    if (u === "cr") return x >= 1e5 ? `₹${(x / 1e5).toFixed(2)}L Cr` : `₹${Math.round(x).toLocaleString("en-IN")} Cr`;
    if (u === "x") return `${x.toFixed(Math.abs(x) >= 100 ? 0 : 1)}x`;
    if (u === "x2") return `${x.toFixed(2)}x`;
    if (u === "pct") return `${x.toFixed(1)}%`;
    if (u === "score") return String(Math.round(x));
    return x.toFixed(2);
}
const fmtPM = (k, v) => fmtReg(PM, k, v);
function fmtAxis(reg, k, v) {
    const u = reg[k] && reg[k].unit, num = +v.toFixed(Math.abs(v) < 10 ? 1 : 0);
    if (u === "pct" || u === "spct") return `${num}%`;
    if (u === "score" || u === "num0") return String(Math.round(v));
    return `${num}x`;
}
// Rank of each company on each directional metric inside a set. t: 1 = best, 0 = worst (needs 3+ values).
function rankStat(list, reg, val) {
    const stat = {};
    Object.keys(reg).forEach(k => {
        const dir = reg[k].dir;
        if (!dir) return;
        const vals = list.map(r => ({ t: r.ticker, v: n(val(r, k)) })).filter(x => x.v != null).sort((a, b) => (dir > 0 ? b.v - a.v : a.v - b.v));
        if (vals.length < 3) return;
        stat[k] = { map: new Map(vals.map((x, i) => [x.t, 1 - i / (vals.length - 1)])), best: vals[0].t, worst: vals[vals.length - 1].t, n: vals.length };
    });
    return stat;
}
const pctlWord = p => (p == null ? "Not ranked" : p >= 80 ? "Top 20%" : p >= 60 ? "Above median" : p > 40 ? "Around median" : p > 20 ? "Below median" : "Bottom 20%");
const peerVerdict = s => (s == null ? "Not ranked" : s >= 70 ? "Industry leader" : s >= 55 ? "Ahead of the pack" : s >= 40 ? "Middle of the pack" : "Lagging peers");
const fyLabel = p => { const s = String(p || ""), y = Number(s.slice(0, 4)), m = Number(s.slice(5, 7)); return y ? `FY${String(m >= 4 ? y + 1 : y).slice(2)}` : s; };
const titleCase = s => s.split(" ").map(w => (w.replace(/[^A-Za-z]/g, "").length <= 3 && w === w.toUpperCase() && !/^(THE|AND|OF)$/.test(w) ? w : w.charAt(0) + w.slice(1).toLowerCase())).join(" ");
function shortName(s) {
    let t = String(s || "").replace(/\s+/g, " ").trim();
    t = t.replace(/\b(LIMITED|LTD\.?)$/i, "").replace(/[\s.,]+$/, "").trim();
    if (t && t === t.toUpperCase()) t = titleCase(t);
    return t.replace(/\bIND$/i, "India");
}
// "Nice" axis ticks (1/2/5 steps) for linear scales, and round multiples for log scales.
function niceTicks(lo, hi, count = 4) {
    const span = hi - lo;
    if (!(span > 0)) return [lo];
    const raw = span / count, mag = 10 ** Math.floor(Math.log10(raw)), norm = raw / mag;
    const step = (norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10) * mag;
    const out = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(Number(v.toFixed(10)));
    return out;
}
const LOG_NICE = [1, 2, 3, 5, 7.5, 10, 15, 20, 30, 50, 75, 100, 150, 200, 300, 500, 750, 1000, 1500, 2000, 3000];
function logTicks(lo, hi) {
    let t = LOG_NICE.filter(v => v >= lo && v <= hi);
    while (t.length > 5) t = t.filter((_, i) => i % 2 === 0);
    return t.length >= 2 ? t : [lo, hi];
}

async function peerRpc(name, body, signal) {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
        method: "POST", signal,
        headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`Peer data request failed (HTTP ${res.status})`);
    return res.json();
}

// Retries transient failures (statement timeout -> HTTP 500/503/504, 408, 429, network blips) with backoff.
// A 4xx other than 408/429 is final and comes back as null.
async function rpcWithRetry(name, body, signal, tries = 3) {
    let lastErr = null;
    for (let i = 0; i < tries; i++) {
        if (signal && signal.aborted) throw new DOMException("Aborted", "AbortError");
        try {
            const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
                method: "POST", signal,
                headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}`, "Content-Type": "application/json" },
                body: JSON.stringify(body),
            });
            if (res.ok) return res.json();
            if (res.status < 500 && res.status !== 408 && res.status !== 429) return null;
            lastErr = new Error(`HTTP ${res.status}`);
        } catch (e) {
            if (e && e.name === "AbortError") throw e;
            lastErr = e;
        }
        await new Promise(r => setTimeout(r, 350 * Math.pow(3, i)));
    }
    throw lastErr || new Error("request failed");
}

// Per-ticker technicals cache, shared across peer sections (5 min).
const PEER_TECH_CACHE = new Map();
const PEER_TECH_TTL = 5 * 60 * 1000;

// Technicals for one peer: tries ticker, then NSE symbol, then BSE code (same order as get_peer_technicals).
async function techForPeer(peer, signal) {
    const hit = PEER_TECH_CACHE.get(peer.ticker);
    if (hit && Date.now() - hit.ts < PEER_TECH_TTL) return hit.v;
    const cands = [...new Set([peer.ticker, peer.nse_code, peer.bse_code].filter(x => x != null && x !== "").map(String))];
    let v = { ticker: peer.ticker, found: false };
    for (const c of cands) {
        const r = await rpcWithRetry("get_ticker_technicals", { p_ticker: c }, signal);
        if (r && r.found) { v = { ...r, ticker: peer.ticker }; break; }
    }
    PEER_TECH_CACHE.set(peer.ticker, { v, ts: Date.now() });
    return v;
}

// Everything the section renders, derived once from the RPC payload.
function buildPeerModel(d, C) {
    if (!d || !d.target) return null;
    const pal = peerPalette(C);
    let pi = 0;
    const rows = (Array.isArray(d.peers) ? d.peers : []).map(r => ({ ...r }));
    if (!rows.some(r => r.is_target)) rows.unshift({ ...d.target, is_target: true });
    rows.sort((a, b) => (b.is_target ? 1 : 0) - (a.is_target ? 1 : 0));
    rows.forEach(r => { r._color = r.is_target ? C.blue : pal[pi++ % pal.length]; r._name = shortName(r.name) || r.ticker; });
    const T = rows[0];
    const bench = d.benchmark || {};
    const clean = rows.filter(r => r.dq_ok);
    const ranked = bench.companies != null ? Number(bench.companies) - Number(bench.flagged_companies || 0) : clean.length;

    // Rank of each company on each metric inside this peer set (clean rows only). t: 1 = best, 0 = worst.
    const stat = rankStat(clean, PM, (r, k) => r[k]);

    // ── rule-based takeaways ──
    const sig = [];
    const add = (tone, w, tag, title, detail) => sig.push({ tone, w, tag, title, detail });
    const f1 = (v, d = 1) => Number(v).toFixed(d);
    const val = k => n(T[k]), med = k => (PM[k].med ? n(bench[PM[k].med]) : null);
    if (T.dq_ok) {
        const pe = val("pe"), mpe = med("pe");
        if (pe != null && mpe != null && mpe > 0) {
            const prem = (pe / mpe - 1) * 100;
            if (prem <= -20) add("pos", 2.6, "Valuation discount", `P/E of ${f1(pe)}x is ${f1(Math.abs(prem), 0)}% below the industry median of ${f1(mpe)}x`,
                n(T.profitability_score) >= 55 ? "Cheaper than peers even though profitability is above the industry median." : "Cheaper than peers. Check whether weaker growth or returns explain the gap.");
            else if (prem >= 30) add("neg", 2.4, "Valuation premium", `P/E of ${f1(pe)}x is ${f1(prem, 0)}% above the industry median of ${f1(mpe)}x`,
                n(T.growth_score) != null && n(T.growth_score) < 50 ? "The premium is not backed by above-median growth." : "The market is paying up for better growth or quality than peers.");
        }
        const gap = (k, thr, pos, neg) => {
            const a = val(k), b = med(k);
            if (a == null || b == null) return;
            const dlt = a - b;
            if (dlt >= thr) add("pos", pos[0], pos[1], `${PM[k].label} of ${fmtPM(k, a)} vs industry median ${fmtPM(k, b)}`, pos[2]);
            else if (dlt <= -thr) add("neg", neg[0], neg[1], `${PM[k].label} of ${fmtPM(k, a)} vs industry median ${fmtPM(k, b)}`, neg[2]);
        };
        gap("roe", 5, [2.4, "Superior returns", "Generates more profit per rupee of equity than a typical peer."], [2.4, "Below-par returns", "Earns less on shareholder funds than a typical peer."]);
        gap("rev_cagr_3y", 5, [2.2, "Outgrowing peers", "Taking share or riding a faster-growing niche over three years."], [2.2, "Growing slower than peers", "Sales are compounding more slowly than the industry."]);
        gap("ebitda_margin", 4, [1.8, "Margin leader", "Wider operating margins usually point to pricing power or scale."], [1.8, "Thinner margins", "Less operating profit per rupee of sales than peers."]);
        gap("q_rev_yoy", 10, [1.4, "Latest quarter ahead of peers", "Recent sales momentum is stronger than the industry's."], [1.6, "Latest quarter behind peers", "Recent sales momentum is weaker than the industry's."]);
        const de = val("debt_eq"), mde = med("debt_eq");
        if (de != null && mde != null) {
            if (de <= 0.1 && mde >= 0.3) add("pos", 1.8, "Cleaner balance sheet", `Debt/Equity of ${f1(de, 2)}x vs industry median ${f1(mde, 2)}x`, "Carries far less debt than a typical peer.");
            else if (de >= Math.max(1, mde * 2)) add("neg", 2.2, "More leveraged than peers", `Debt/Equity of ${f1(de, 2)}x vs industry median ${f1(mde, 2)}x`, "Earnings are more exposed to interest costs than peers.");
        }
        const peerN = clean.length;
        const bestOn = Object.keys(stat).filter(k => k !== "peer_score" && stat[k].best === T.ticker).map(k => PM[k].label);
        const worstOn = Object.keys(stat).filter(k => k !== "peer_score" && stat[k].worst === T.ticker).map(k => PM[k].label);
        if (bestOn.length) add("pos", 1.5 + bestOn.length * 0.3, "Best in peer set", `Best of ${peerN} on ${bestOn.slice(0, 3).join(", ")}${bestOn.length > 3 ? ` +${bestOn.length - 3}` : ""}`, "Ranked first among the companies compared here.");
        if (worstOn.length) add("neg", 1.4 + worstOn.length * 0.3, "Weakest in peer set", `Last of ${peerN} on ${worstOn.slice(0, 3).join(", ")}${worstOn.length > 3 ? ` +${worstOn.length - 3}` : ""}`, "Ranked last among the companies compared here.");
        if (Number(T.mcap_rank) === 1 && Number(T.industry_count) > 1) add("pos", 1.1, "Industry heavyweight", `Largest of ${T.industry_count} companies in ${bench.industry || "its industry"} by market cap`, "Scale tends to bring purchasing power and better access to capital.");
    }
    return {
        rows, T, bench, clean, ranked, stat, basis: d.basis, group: d.group_name,
        strengths: sig.filter(s => s.tone === "pos").sort((a, b) => b.w - a.w),
        watch: sig.filter(s => s.tone === "neg").sort((a, b) => b.w - a.w),
        priceDate: T.price_date || null,
    };
}

const kickerCss = D => ({ fontSize: 10.5, fontWeight: 600, letterSpacing: ".14em", textTransform: "uppercase", color: D.muted });

// ── Header banner: who is being compared with whom + Fundamentals / Technicals switch ──
function PeerHeader({ model, rows, mode, setMode, breadth, D, C }) {
    const { T, bench, basis, group } = model;
    const peers = rows.filter(r => !r.is_target);
    const tech = mode === "tech";
    return (
        <Card D={D} pad={0} style={{ overflow: "hidden", background: `linear-gradient(135deg, ${withAlpha(tech ? C.purple : C.blue, D.isDark ? 0.14 : 0.07)} 0%, ${D.card} 55%)` }}>
            <div style={{ padding: "22px 24px 18px" }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 16, flexWrap: "wrap", alignItems: "flex-start" }}>
                    <div style={{ minWidth: 0, flex: "1 1 420px" }}>
                        <div style={{ ...kickerCss(D), marginBottom: 6 }}>P2P analysis · {tech ? "Technical view" : "Fundamental view"}</div>
                        <div style={{ fontSize: 22, fontWeight: 600, letterSpacing: "-0.02em", color: D.text, lineHeight: 1.25 }}>
                            {T._name} <span style={{ color: D.muted, fontWeight: 500 }}>vs</span> {peers.length} closest peer{peers.length === 1 ? "" : "s"}
                        </div>
                        <div style={{ fontSize: 12.5, color: D.subtext, marginTop: 6, lineHeight: 1.55, maxWidth: 720 }}>
                            {tech
                                ? `The same peer set, compared on trend, momentum, relative strength and volume from end-of-day prices. Ranks are within the ${rows.length} companies shown, except RS Rating, which is market-wide.`
                                : `Companies in the same ${basis === "sector" ? "sector" : "industry"}, nearest in market cap. Trailing-twelve-month figures, ranked against all ${bench.companies ?? "--"} companies in ${bench.industry || group}.`}
                        </div>
                        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
                            <Chip color={tech ? C.purple : C.blue}>{group}</Chip>
                            {basis === "sector" && <Chip color={C.amber}>Sector view · few industry peers</Chip>}
                            {!tech && n(bench.industry_pe) != null && <Chip color={D.muted}>Industry P/E {n(bench.industry_pe).toFixed(1)}x</Chip>}
                            {tech && breadth && breadth.n > 0 && (
                                <Chip color={breadth.above200 / breadth.n >= 0.5 ? C.green : C.rose}>{breadth.above200} of {breadth.n} above 200-DMA</Chip>
                            )}
                            {tech && breadth && breadth.n > 0 && <Chip color={D.muted}>{breadth.stage2} of {breadth.n} in Stage 2</Chip>}
                        </div>
                    </div>
                    <div className="ptd-peer-seg" role="tablist" aria-label="Comparison type">
                        {[["fund", "Fundamentals"], ["tech", "Technicals"]].map(([k, l]) => (
                            <button key={k} role="tab" aria-selected={mode === k} data-on={mode === k ? "1" : "0"} onClick={() => setMode(k)}>{l}</button>
                        ))}
                    </div>
                </div>
            </div>
            <div style={{ display: "flex", gap: 8, overflowX: "auto", scrollbarWidth: "none", padding: "12px 24px 16px", borderTop: `1px solid ${D.border}` }}>
                {rows.map(r => {
                    const accent = tech ? C.purple : C.blue;
                    const r1y = r._t ? n(r._t.m.ret1y) : null;
                    return (
                        <div key={r.ticker} style={{
                            flexShrink: 0, display: "flex", alignItems: "center", gap: 9, padding: "7px 12px 7px 10px", borderRadius: 11,
                            border: `1px solid ${r.is_target ? withAlpha(accent, 0.5) : D.border}`, background: r.is_target ? withAlpha(accent, 0.10) : D.card,
                            opacity: (tech ? !!r._t : r.dq_ok) ? 1 : 0.6,
                        }}>
                            <span style={{ width: 8, height: 8, borderRadius: "50%", background: r._color }} />
                            <div style={{ lineHeight: 1.25 }}>
                                <div style={{ fontFamily: MONO, fontSize: 12, fontWeight: 600, color: D.text }}>{r.nse_code || r.ticker}</div>
                                {tech
                                    ? <div style={{ fontFamily: MONO, fontSize: 10.5, color: r1y == null ? D.muted : r1y >= 0 ? C.green : C.rose }}>{r1y == null ? "no price data" : `${sgn(r1y)} 1Y`}</div>
                                    : <div style={{ fontFamily: MONO, fontSize: 10.5, color: D.muted }}>{fmtPM("market_cap_cr", r.market_cap_cr)}</div>}
                            </div>
                        </div>
                    );
                })}
            </div>
        </Card>
    );
}

// ── Positioning: industry rank, peer score, four pillars with peer dots ──
function PeerPillarRow({ label, value, peers, C, D }) {
    const col = statusColor(C, statusOf(value));
    return (
        <div style={{ display: "grid", gridTemplateColumns: "104px minmax(0, 1fr) 40px", gap: 12, alignItems: "center", padding: "12px 0", borderBottom: `1px solid ${D.border}` }}>
            <span style={{ fontSize: 13, fontWeight: 600, color: D.text }}>{label}</span>
            <div style={{ position: "relative", height: 18 }}>
                <div style={{ position: "absolute", left: 0, right: 0, top: 5, height: 8, borderRadius: 4, background: D.soft }} />
                <div style={{ position: "absolute", left: 0, top: 5, height: 8, borderRadius: 4, width: `${value == null ? 0 : Math.max(value, 2)}%`, background: col, transition: "width .8s cubic-bezier(.4,0,.2,1)" }} />
                <div style={{ position: "absolute", left: "50%", top: 0, bottom: 0, width: 1, background: withAlpha(D.muted, 0.5) }} />
                {peers.map(p => p.v == null ? null : (
                    <span key={p.t} title={`${p.t}: ${Math.round(p.v)}`} style={{
                        position: "absolute", left: `${p.v}%`, top: 9, width: 8, height: 8, borderRadius: "50%",
                        background: p.c, border: `1.5px solid ${D.card}`, transform: "translate(-50%,-50%)",
                    }} />
                ))}
            </div>
            <span style={{ fontFamily: MONO, fontSize: 14, fontWeight: 600, color: D.text, textAlign: "right" }}>{value == null ? "--" : Math.round(value)}</span>
        </div>
    );
}

function DqNotice({ D, C }) {
    return (
        <div style={{ padding: "14px 16px", borderRadius: 12, border: `1px solid ${withAlpha(C.amber, 0.35)}`, background: withAlpha(C.amber, 0.08), fontSize: 12.5, color: D.subtext, lineHeight: 1.55 }}>
            <span style={{ fontWeight: 600, color: D.text }}>Data under review.</span> This stock's market cap doesn't match its price × shares, so it isn't ranked against peers until the source data is corrected. Peer figures below are still shown for reference.
        </div>
    );
}

function PeerPositioning({ model, D, C }) {
    const { T, rows, ranked, bench } = model;
    const sc = n(T.peer_score), col = statusColor(C, statusOf(sc));
    const others = rows.filter(r => !r.is_target && r.dq_ok);
    return (
        <Card D={D}>
            <CardTitle D={D} title={`Standing in ${bench.industry || model.group}`}
                sub="Each pillar is the stock's average percentile in its industry: 0 is the weakest company, 100 the strongest. The line marks the median." />
            {!T.dq_ok ? <DqNotice D={D} C={C} /> : (
                <>
                    <div style={{ display: "flex", gap: 22, alignItems: "stretch", flexWrap: "wrap", padding: "2px 0 16px" }}>
                        <div>
                            <div style={kickerCss(D)}>Industry rank</div>
                            <div style={{ display: "flex", alignItems: "baseline", gap: 7, marginTop: 6 }}>
                                <span style={{ fontFamily: MONO, fontSize: 40, fontWeight: 600, letterSpacing: "-0.04em", color: D.text, lineHeight: 1 }}>#{T.peer_rank ?? "--"}</span>
                                <span style={{ fontSize: 13, color: D.subtext }}>of {ranked}</span>
                            </div>
                        </div>
                        <div style={{ width: 1, background: D.border }} />
                        <div style={{ flex: "1 1 180px", minWidth: 0 }}>
                            <div style={kickerCss(D)}>Peer score</div>
                            <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 6, flexWrap: "wrap" }}>
                                <span style={{ fontFamily: MONO, fontSize: 28, fontWeight: 600, color: col, letterSpacing: "-0.03em", lineHeight: 1 }}>{sc == null ? "--" : Math.round(sc)}</span>
                                <Chip color={col}>{peerVerdict(sc)}</Chip>
                            </div>
                            <div style={{ position: "relative", height: 6, borderRadius: 3, background: D.soft, marginTop: 12 }}>
                                <div style={{ width: `${sc ?? 0}%`, height: "100%", borderRadius: 3, background: `linear-gradient(90deg, ${withAlpha(col, 0.45)}, ${col})`, transition: "width .8s cubic-bezier(.4,0,.2,1)" }} />
                            </div>
                        </div>
                    </div>
                    <div style={{ borderTop: `1px solid ${D.border}` }}>
                        {PEER_PILLARS.map(p => (
                            <PeerPillarRow key={p.k} label={p.label} value={n(T[p.k])} C={C} D={D}
                                peers={others.map(r => ({ t: r.ticker, v: n(r[p.k]), c: r._color }))} />
                        ))}
                    </div>
                    <div style={{ display: "flex", gap: 14, flexWrap: "wrap", marginTop: 12, fontSize: 11.5, color: D.subtext }}>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><span style={{ width: 18, height: 6, borderRadius: 3, background: `linear-gradient(90deg, ${C.rose}, ${C.amber}, ${C.green})` }} />{T.nse_code || T.ticker} (coloured by strength)</span>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><span style={{ width: 8, height: 8, borderRadius: "50%", background: D.muted }} />Peers shown above</span>
                    </div>
                </>
            )}
        </Card>
    );
}

function PeerTakeaways({ strengths, watch, paused, D, C, title = "What the comparison says",
    sub = "Rule-based reads against the industry median and the companies compared here.",
    posHead = "Edge over peers", negHead = "Behind peers",
    emptyPos = "No clear edge over the industry median.", emptyNeg = "Not trailing the industry on the metrics checked." }) {
    return (
        <Card D={D}>
            <CardTitle D={D} title={title} sub={sub} />
            {paused ? <div style={{ fontSize: 12.5, color: D.muted }}>{paused}</div> : (
                <div className="ptd-signals">
                    <div>
                        <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: ".12em", textTransform: "uppercase", color: C.green, paddingBottom: 6, borderBottom: `1px solid ${D.border}` }}>{posHead}</div>
                        {strengths.length ? strengths.slice(0, 4).map(s => <SignalItem key={s.tag} s={s} C={C} D={D} />)
                            : <div style={{ padding: "14px 0", fontSize: 12.5, color: D.muted }}>{emptyPos}</div>}
                    </div>
                    <div>
                        <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: ".12em", textTransform: "uppercase", color: C.rose, paddingBottom: 6, borderBottom: `1px solid ${D.border}` }}>{negHead}</div>
                        {watch.length ? watch.slice(0, 4).map(s => <SignalItem key={s.tag} s={s} C={C} D={D} />)
                            : <div style={{ padding: "14px 0", fontSize: 12.5, color: D.muted }}>{emptyNeg}</div>}
                    </div>
                </div>
            )}
        </Card>
    );
}

// ── Percentile map: one track per metric, right is always "better" ──
function PeerStripRow({ k, rows, bench, D, C }) {
    const [hov, setHov] = useState(null);
    const pk = `${k}_pctl`;
    const T = rows[0];
    const tp = n(T[pk]);
    const med = PM[k].med ? n(bench[PM[k].med]) : null;
    const pts = rows.filter(r => !r.is_target && n(r[pk]) != null).map((r, i) => ({ r, p: n(r[pk]), lane: (i % 3) - 1 }));
    const tcol = tp == null ? D.muted : statusColor(C, statusOf(tp));
    const hr = hov ? rows.find(r => r.ticker === hov) : null;
    const hp = hr ? n(hr[pk]) : null;
    return (
        <div className="ptd-strip-row">
            <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: D.text, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{PM[k].label}</div>
                <div style={{ fontSize: 11, fontWeight: 600, color: tcol, marginTop: 2 }}>{pctlWord(tp)}</div>
            </div>
            <div style={{ position: "relative", height: 36 }} onMouseLeave={() => setHov(null)}>
                <div style={{ position: "absolute", left: 0, right: 0, top: "50%", height: 8, transform: "translateY(-50%)", borderRadius: 4,
                    background: `linear-gradient(90deg, ${withAlpha(C.rose, 0.18)}, ${withAlpha(D.muted, 0.08)} 50%, ${withAlpha(C.green, 0.2)})` }} />
                {[25, 50, 75].map(t => <div key={t} style={{ position: "absolute", left: `${t}%`, top: 9, bottom: 9, width: 1, background: t === 50 ? withAlpha(D.muted, 0.55) : D.border }} />)}
                {pts.map(({ r, p, lane }) => (
                    <span key={r.ticker} onMouseEnter={() => setHov(r.ticker)} onTouchStart={() => setHov(r.ticker)} style={{
                        position: "absolute", left: `${p}%`, top: `calc(50% + ${lane * 7}px)`, width: hov === r.ticker ? 12 : 9, height: hov === r.ticker ? 12 : 9,
                        borderRadius: "50%", background: r._color, border: `1.5px solid ${D.card}`, transform: "translate(-50%,-50%)",
                        transition: "width .12s, height .12s", zIndex: hov === r.ticker ? 3 : 1, cursor: "default",
                    }} />
                ))}
                {tp != null && (
                    <span onMouseEnter={() => setHov(T.ticker)} onTouchStart={() => setHov(T.ticker)} style={{
                        position: "absolute", left: `${tp}%`, top: "50%", width: 17, height: 17, borderRadius: "50%", background: C.blue,
                        border: `3px solid ${D.card}`, boxShadow: `0 0 0 2px ${withAlpha(C.blue, 0.45)}, 0 4px 12px ${withAlpha(C.blue, 0.35)}`,
                        transform: "translate(-50%,-50%)", zIndex: 4, transition: "left .8s cubic-bezier(.4,0,.2,1)",
                    }} />
                )}
                {hr && hp != null && (
                    <div style={{
                        position: "absolute", bottom: "calc(100% - 4px)", left: `${Math.min(Math.max(hp, 14), 86)}%`, transform: "translateX(-50%)",
                        background: "#0b1220", color: "#fff", padding: "5px 9px", borderRadius: 7, fontSize: 11, fontFamily: MONO, whiteSpace: "nowrap",
                        zIndex: 6, pointerEvents: "none", boxShadow: "0 6px 18px rgba(0,0,0,0.35)",
                    }}>
                        <span style={{ color: hr._color }}>●</span> {hr.nse_code || hr.ticker} {fmtPM(k, hr[k])} <span style={{ opacity: 0.6 }}>· P{Math.round(hp)}</span>
                    </div>
                )}
            </div>
            <div style={{ textAlign: "right", fontFamily: MONO, fontSize: 13.5, fontWeight: 600, color: D.text }}>{fmtPM(k, T[k])}</div>
            <div className="ptd-strip-med" style={{ textAlign: "right", fontFamily: MONO, fontSize: 12.5, color: D.subtext }}>{med == null ? "--" : fmtPM(k, med)}</div>
        </div>
    );
}

function PeerStrip({ model, D, C }) {
    const { rows, bench, T } = model;
    return (
        <Card D={D}>
            <CardTitle D={D} title="Where it ranks on each metric"
                sub={`Position among all ${bench.companies ?? ""} companies in ${bench.industry || model.group}. Right is always better, so low valuations and low debt sit on the right. Hover a dot for the peer.`}
                right={<span style={{ display: "inline-flex", alignItems: "center", gap: 7, fontSize: 11.5, color: D.subtext }}>
                    <span style={{ width: 12, height: 12, borderRadius: "50%", background: C.blue, boxShadow: `0 0 0 2px ${withAlpha(C.blue, 0.35)}` }} />{T.nse_code || T.ticker}
                </span>} />
            {!T.dq_ok && <div style={{ marginBottom: 12 }}><DqNotice D={D} C={C} /></div>}
            <div className="ptd-strip-row ptd-strip-head" style={{ paddingTop: 0, paddingBottom: 8, borderBottom: `1px solid ${D.border}` }}>
                <span />
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10.5, fontWeight: 600, letterSpacing: ".1em", textTransform: "uppercase", color: D.muted }}>
                    <span style={{ color: C.rose, whiteSpace: "nowrap" }}>← Weaker</span><span className="ptd-strip-med">Median</span><span style={{ color: C.green, whiteSpace: "nowrap" }}>Stronger →</span>
                </div>
                <span style={{ ...kickerCss(D), textAlign: "right", letterSpacing: ".1em" }}>Value</span>
                <span className="ptd-strip-med" style={{ ...kickerCss(D), textAlign: "right", letterSpacing: ".1em" }}>Median</span>
            </div>
            {PEER_STRIP.filter(g => g.keys.some(k => rows.filter(r => n(r[`${k}_pctl`]) != null).length >= 3)).map(g => (
                <div key={g.label}>
                    <div style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: ".14em", textTransform: "uppercase", color: D.muted, padding: "14px 0 2px" }}>{g.label}</div>
                    {g.keys.filter(k => rows.filter(r => n(r[`${k}_pctl`]) != null).length >= 3).map(k => <PeerStripRow key={k} k={k} rows={rows} bench={bench} D={D} C={C} />)}
                </div>
            ))}
        </Card>
    );
}

// ── Scatter: two metrics against each other, bubble = market cap, cross-hair = industry medians ──
function PeerScatter({ model, D, C, presets = PEER_SCATTERS, reg = PM, val = (r, k) => r[k],
    title = "How it stacks up", sub = "Bubble size is market cap. Dashed lines are the industry medians." }) {
    const [pid, setPid] = useState(presets[0].id);
    const [ref, w] = useMeasure();
    const [hov, setHov] = useState(null);
    const P = presets.find(s => s.id === pid) || presets[0];
    const { rows, bench } = model;
    const yMult = !P.fixed && reg[P.y].dir < 0 && reg[P.y].unit !== "spct"; // valuation multiples: only positive values are meaningful
    const pts = rows.map(r => ({ r, x: n(val(r, P.x)), y: n(val(r, P.y)), m: n(r.market_cap_cr) }))
        .filter(p => p.x != null && p.y != null && (!yMult || p.y > 0));
    const mx = P.fixed ? 50 : reg[P.x].med ? n(bench[reg[P.x].med]) : null;
    const myRaw = P.fixed ? 50 : reg[P.y].med ? n(bench[reg[P.y].med]) : null;
    const my = myRaw != null && (!yMult || myRaw > 0) ? myRaw : null;
    const height = 320, padL = 46, padR = 18, padT = 18, padB = 40;
    const plotW = Math.max(0, w - padL - padR), plotH = height - padT - padB;
    const missing = rows.length - pts.length;
    let chart = null;
    if (pts.length >= 2 && w > 0) {
        const xs = pts.map(p => p.x).concat(mx != null ? [mx] : []), ys = pts.map(p => p.y).concat(my != null ? [my] : []);
        let x0 = Math.min(...xs), x1 = Math.max(...xs);
        const xp = (x1 - x0 || Math.abs(x1) || 1) * 0.14; x0 -= xp; x1 += xp;
        const yMin = Math.min(...ys), yMax = Math.max(...ys);
        const logY = !P.fixed && yMin > 0 && yMax / yMin > 6;
        const ty = v => (logY ? Math.log(v) : v);
        let Y0 = ty(yMin), Y1 = ty(yMax);
        const yp = (Y1 - Y0 || 1) * 0.14; Y0 -= yp; Y1 += yp;
        if (P.fixed) { x0 = -4; x1 = 104; Y0 = -4; Y1 = 104; }
        const X = v => padL + ((v - x0) / (x1 - x0)) * plotW;
        const Y = v => padT + (1 - (ty(v) - Y0) / (Y1 - Y0)) * plotH;
        const mMax = Math.max(1, ...pts.map(p => p.m || 0));
        const rad = m => (m > 0 ? 6 + 15 * Math.sqrt(m / mMax) : 6);
        const xt = niceTicks(x0, x1, 4);
        const yt = logY ? logTicks(Math.exp(Y0), Math.exp(Y1)) : niceTicks(Y0, Y1, 4);
        const cx = mx != null ? X(mx) : padL + plotW / 2, cy = my != null ? Y(my) : padT + plotH / 2;
        const ordered = [...pts].sort((a, b) => (a.r.is_target ? 1 : 0) - (b.r.is_target ? 1 : 0) || (b.m || 0) - (a.m || 0));
        // Place ticker labels: right of the bubble (left near the edge), nudged vertically to avoid overlaps.
        // Labels avoid other labels AND other bubbles: try the preferred side, then the other, at a few vertical offsets.
        const bubbles = pts.map(p => ({ t: p.r.ticker, cx: X(p.x), cy: Y(p.y), r: rad(p.m) + (p.r.is_target ? 6 : 0) }));
        const placed = [], lab = {};
        const hitsBubble = (t, a, b, yy) => bubbles.some(o => o.t !== t && a < o.cx + o.r && b > o.cx - o.r && yy - 9 < o.cy + o.r && yy + 3 > o.cy - o.r);
        const hitsLabel = (a, b, yy) => placed.some(o => a < o.x1 && b > o.x0 && Math.abs(yy - o.y) < 12);
        [...pts].sort((a, b) => (b.r.is_target ? 1 : 0) - (a.r.is_target ? 1 : 0)).forEach(p => {
            const r0 = rad(p.m), px = X(p.x), py = Y(p.y), txt = p.r.nse_code || p.r.ticker, tw = txt.length * 6.6 + 4;
            const prefLeft = px > padL + plotW - tw - 20;
            const xAt = side => (side === "l" ? px - r0 - 5 - tw : px + r0 + 5);
            let best = null;
            for (const side of prefLeft ? ["l", "r"] : ["r", "l"]) {
                const a = xAt(side);
                if (a < padL - 30 || a + tw > padL + plotW + 16) continue;
                for (const dy of [0, -13, 13, -24, 24]) {
                    const yy = py + 3.5 + dy;
                    if (!hitsLabel(a, a + tw, yy) && !hitsBubble(p.r.ticker, a, a + tw, yy)) { best = { side, a, yy }; break; }
                }
                if (best) break;
            }
            if (!best) { const side = prefLeft ? "l" : "r"; best = { side, a: xAt(side), yy: py + 3.5 }; }
            placed.push({ x0: best.a, x1: best.a + tw, y: best.yy });
            lab[p.r.ticker] = { x: best.side === "l" ? px - r0 - 5 : px + r0 + 5, y: best.yy, anchor: best.side === "l" ? "end" : "start" };
        });
        const qStyle = { fontSize: 10.5, fontFamily: SANS, fontWeight: 600, fill: D.muted, letterSpacing: ".02em" };
        const hp = hov ? pts.find(p => p.r.ticker === hov) : null;
        chart = (
            <>
                <svg width={w} height={height} style={{ display: "block", overflow: "visible" }}>
                    <rect x={cx} y={padT} width={Math.max(0, padL + plotW - cx)} height={Math.max(0, cy - padT)} fill={withAlpha(D.muted, 0.04)} />
                    {xt.map((v, i) => (
                        <g key={`x${i}`}>
                            <line x1={X(v)} x2={X(v)} y1={padT} y2={padT + plotH} stroke={D.border} strokeDasharray="2 5" />
                            <text x={X(v)} y={height - 22} textAnchor="middle" fontSize="10" fontFamily={MONO} fill={D.muted}>{fmtAxis(reg, P.x, v)}</text>
                        </g>
                    ))}
                    {yt.map((v, i) => (
                        <g key={`y${i}`}>
                            <line x1={padL} x2={padL + plotW} y1={Y(v)} y2={Y(v)} stroke={D.border} strokeDasharray="2 5" />
                            <text x={padL - 8} y={Y(v) + 3.5} textAnchor="end" fontSize="10" fontFamily={MONO} fill={D.muted}>{fmtAxis(reg, P.y, v)}</text>
                        </g>
                    ))}
                    {mx != null && <line x1={cx} x2={cx} y1={padT} y2={padT + plotH} stroke={withAlpha(D.muted, 0.7)} strokeDasharray="5 4" />}
                    {my != null && <line x1={padL} x2={padL + plotW} y1={cy} y2={cy} stroke={withAlpha(D.muted, 0.7)} strokeDasharray="5 4" />}
                    <text x={padL + plotW - 6} y={padT + 13} textAnchor="end" style={qStyle}>{P.q.tr}</text>
                    <text x={padL + 6} y={padT + 13} textAnchor="start" style={qStyle}>{P.q.tl}</text>
                    <text x={padL + plotW - 6} y={padT + plotH - 7} textAnchor="end" style={qStyle}>{P.q.br}</text>
                    <text x={padL + 6} y={padT + plotH - 7} textAnchor="start" style={qStyle}>{P.q.bl}</text>
                    {ordered.map(p => {
                        const isT = p.r.is_target, r0 = rad(p.m), px = X(p.x), py = Y(p.y), on = hov === p.r.ticker;
                        const L = lab[p.r.ticker];
                        return (
                            <g key={p.r.ticker} onMouseEnter={() => setHov(p.r.ticker)} onTouchStart={() => setHov(p.r.ticker)} style={{ cursor: "default" }}>
                                {isT && <circle cx={px} cy={py} r={r0 + 6} fill={withAlpha(C.blue, 0.14)} />}
                                <circle cx={px} cy={py} r={r0} fill={withAlpha(p.r._color, isT ? 0.9 : on ? 0.75 : 0.5)} stroke={isT ? D.card : p.r._color} strokeWidth={isT ? 2.5 : 1.5} />
                                <text x={L.x} y={L.y} textAnchor={L.anchor} fontSize={isT ? 11.5 : 10.5}
                                    fontFamily={MONO} fontWeight={isT ? 700 : 500} fill={isT ? D.text : D.subtext}>{p.r.nse_code || p.r.ticker}</text>
                            </g>
                        );
                    })}
                    <text x={padL + plotW / 2} y={height - 4} textAnchor="middle" fontSize="11" fontFamily={SANS} fontWeight="600" fill={D.subtext}>{reg[P.x].label} →</text>
                    <text x={padL - 38} y={padT - 6} textAnchor="start" fontSize="11" fontFamily={SANS} fontWeight="600" fill={D.subtext}>{reg[P.y].label}{logY ? " (log)" : ""}</text>
                </svg>
                {hp && (
                    <Tip x={X(hp.x)} w={w}>
                        <div style={{ opacity: 0.65 }}>{hp.r._name}</div>
                        <div>{reg[P.x].label} {fmtReg(reg, P.x, hp.x)}</div>
                        <div>{reg[P.y].label} {fmtReg(reg, P.y, hp.y)}</div>
                        <div style={{ opacity: 0.65 }}>Mkt cap {fmtPM("market_cap_cr", hp.m)}</div>
                    </Tip>
                )}
            </>
        );
    }
    return (
        <Card D={D}>
            <CardTitle D={D} title={title} sub={sub} />
            <div style={{ display: presets.length > 1 ? "flex" : "none", gap: 6, flexWrap: "wrap", marginBottom: 12 }}>
                {presets.map(s => (
                    <button key={s.id} onClick={() => { setPid(s.id); setHov(null); }} className="ptd-peer-pill" data-on={pid === s.id ? "1" : "0"}>{s.label}</button>
                ))}
            </div>
            <div ref={ref} style={{ position: "relative", width: "100%", minHeight: height }} onMouseLeave={() => setHov(null)}>
                {pts.length < 2 ? <div style={{ height, display: "flex", alignItems: "center", justifyContent: "center", color: D.muted, fontSize: 12.5 }}>Not enough comparable data for this view</div> : chart}
            </div>
            {missing > 0 && pts.length >= 2 && (
                <div style={{ fontSize: 11.5, color: D.muted, marginTop: 6 }}>
                    {missing} compan{missing === 1 ? "y" : "ies"} not plotted (missing data{yMult ? " or loss-making" : ""}).
                </div>
            )}
        </Card>
    );
}

// ── Multi-company line chart (shared by the trend card) ──
function PeerLineChart({ labels, series, D, height = 236, yFmt = v => v.toFixed(0), refLine = null, dots = true, tickEvery = 1, fmtLabel = l => l, fmtTip = l => l }) {
    const [ref, w] = useMeasure();
    const [hi, setHi] = useState(null);
    const all = series.flatMap(s => s.values).filter(v => v != null);
    const ok = labels.length >= 2 && all.length > 0;
    const padL = 46, padR = 14, padT = 12, padB = 26;
    let body = null;
    if (ok && w > 0) {
        const mn = Math.min(...all, refLine ?? Infinity), mx = Math.max(...all, refLine ?? -Infinity), span = mx - mn || 1;
        const lo = mn - span * 0.12, top = mx + span * 0.12;
        const plotW = w - padL - padR, plotH = height - padT - padB;
        const x = i => padL + (i / (labels.length - 1)) * plotW;
        const y = v => padT + ((top - v) / (top - lo)) * plotH;
        const grid = niceTicks(lo, top, 4);
        const every = Math.max(tickEvery, Math.ceil(labels.length / Math.max(2, Math.floor(plotW / 66)))); // width-aware x labels
        const drawOrder = [...series].sort((a, b) => (a.bold ? 1 : 0) - (b.bold ? 1 : 0));
        body = (
            <>
                <svg width={w} height={height} style={{ display: "block", overflow: "visible" }}>
                    {grid.map((g, i) => (
                        <g key={i}>
                            <line x1={padL} x2={w - padR} y1={y(g)} y2={y(g)} stroke={D.border} strokeDasharray={i === 0 ? "0" : "3 4"} />
                            <text x={padL - 8} y={y(g) + 3.5} textAnchor="end" fontSize="9.5" fontFamily={MONO} fill={D.muted}>{yFmt(g)}</text>
                        </g>
                    ))}
                    {refLine != null && <line x1={padL} x2={w - padR} y1={y(refLine)} y2={y(refLine)} stroke={withAlpha(D.muted, 0.8)} strokeDasharray="5 4" />}
                    {hi != null && <line x1={x(hi)} x2={x(hi)} y1={padT} y2={padT + plotH} stroke={D.muted} strokeDasharray="3 3" opacity=".6" />}
                    {drawOrder.map(s => {
                        let d = "";
                        s.values.forEach((v, i) => { if (v == null) return; d += (d && s.values[i - 1] != null ? "L" : "M") + x(i).toFixed(1) + "," + y(v).toFixed(1) + " "; });
                        return (
                            <g key={s.name} opacity={s.bold || hi == null ? 1 : 0.85}>
                                <path d={d} fill="none" stroke={s.color} strokeWidth={s.bold ? 2.75 : 1.75} strokeLinejoin="round" strokeLinecap="round" />
                                {s.values.map((v, i) => v == null || (!dots && i !== hi && !(s.bold && i === s.values.length - 1)) ? null : (
                                    <circle key={i} cx={x(i)} cy={y(v)} r={s.bold ? (hi === i ? 5 : 3.5) : hi === i ? 4 : 2.25} fill={s.bold ? s.color : D.card} stroke={s.color} strokeWidth="2" />
                                ))}
                            </g>
                        );
                    })}
                    {labels.map((lb, i) => (
                        <g key={lb}>
                            {i % every === 0 && <text x={x(i)} y={height - 6} textAnchor={i === 0 && every > 1 ? "start" : "middle"} fontSize="10.5" fontFamily={SANS} fill={hi === i ? D.text : D.muted}>{fmtLabel(lb)}</text>}
                            <rect x={x(i) - plotW / (labels.length - 1) / 2} y={0} width={plotW / (labels.length - 1)} height={height} fill="transparent" onMouseEnter={() => setHi(i)} onTouchStart={() => setHi(i)} />
                        </g>
                    ))}
                </svg>
                {hi != null && (
                    <Tip x={x(hi)} w={w}>
                        <div style={{ opacity: 0.6 }}>{fmtTip(labels[hi])}</div>
                        {[...series].sort((a, b) => (b.values[hi] ?? -Infinity) - (a.values[hi] ?? -Infinity)).map(s => (
                            <div key={s.name} style={{ fontWeight: s.bold ? 700 : 400 }}><span style={{ color: s.color }}>●</span> {s.name} {s.values[hi] == null ? "--" : yFmt(s.values[hi])}</div>
                        ))}
                    </Tip>
                )}
            </>
        );
    }
    return (
        <div ref={ref} style={{ position: "relative", width: "100%", minHeight: height }} onMouseLeave={() => setHi(null)}>
            {ok ? body : <div style={{ height, display: "flex", alignItems: "center", justifyContent: "center", color: D.muted, fontSize: 12.5 }}>Not enough history</div>}
        </div>
    );
}

function PeerTrends({ model, trends, D, C }) {
    const { rows, T } = model;
    const [mid, setMid] = useState("rev");
    const [sel, setSel] = useState(() => new Set(rows.slice(0, 4).map(r => r.ticker)));
    const byT = useMemo(() => {
        const m = new Map();
        (trends || []).forEach(t => {
            if (!m.has(t.ticker)) m.set(t.ticker, new Map());
            m.get(t.ticker).set(fyLabel(t.period), t);
        });
        return m;
    }, [trends]);
    const avail = rows.filter(r => byT.has(r.ticker));
    const active = avail.filter(r => sel.has(r.ticker));
    const labelSet = new Set();
    active.forEach(r => byT.get(r.ticker).forEach((_, k) => labelSet.add(k)));
    const labels = [...labelSet].sort().slice(-5);
    const field = mid === "rev" ? "revenue" : mid;
    const series = active.map(r => {
        const mp = byT.get(r.ticker);
        let vals = labels.map(l => n(mp.get(l)?.[field]));
        if (mid === "rev") {
            const base = vals.find(v => v != null && v > 0);
            vals = vals.map(v => (v != null && base ? (v / base) * 100 : null));
        }
        return { name: r.nse_code || r.ticker, color: r._color, values: vals, bold: r.is_target };
    });
    const M = PEER_TREND_METRICS.find(m => m.id === mid);
    const toggle = t => setSel(s => {
        const nx = new Set(s);
        if (nx.has(t)) { if (nx.size > 1) nx.delete(t); } else if (nx.size < 6) nx.add(t);
        return nx;
    });
    // Rank of the target on the last point of the window
    const lastVals = series.map(s => ({ s, v: [...s.values].reverse().find(v => v != null) })).filter(x => x.v != null).sort((a, b) => b.v - a.v);
    const tPos = lastVals.findIndex(x => x.s.bold);
    return (
        <Card D={D}>
            <CardTitle D={D} title="Growth and margin paths" sub={`${M.sub}. Financial years. Tap a company to add or remove it (up to 6).`} />
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
                {PEER_TREND_METRICS.map(m => (
                    <button key={m.id} onClick={() => setMid(m.id)} className="ptd-peer-pill" data-on={mid === m.id ? "1" : "0"}>{m.label}</button>
                ))}
            </div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 }}>
                {avail.map(r => {
                    const on = sel.has(r.ticker);
                    return (
                        <button key={r.ticker} onClick={() => toggle(r.ticker)} aria-pressed={on} style={{
                            display: "inline-flex", alignItems: "center", gap: 6, padding: "4px 10px", borderRadius: 999, cursor: "pointer",
                            fontFamily: MONO, fontSize: 11.5, fontWeight: 600, transition: "all .12s",
                            border: `1px solid ${on ? withAlpha(r._color, 0.55) : D.border}`, background: on ? withAlpha(r._color, 0.12) : "transparent", color: on ? D.text : D.muted,
                        }}>
                            <span style={{ width: 8, height: 8, borderRadius: "50%", background: on ? r._color : withAlpha(D.muted, 0.4) }} />{r.nse_code || r.ticker}
                        </button>
                    );
                })}
            </div>
            <PeerLineChart labels={labels} series={series} D={D}
                yFmt={mid === "rev" ? v => String(+v.toFixed(0)) : v => `${+v.toFixed(1)}%`} refLine={mid === "rev" ? 100 : null} />
            {tPos >= 0 && lastVals.length > 1 && (
                <div style={{ fontSize: 12.5, color: D.subtext, marginTop: 10 }}>
                    {T.nse_code || T.ticker} ranks <span style={{ fontFamily: MONO, fontWeight: 600, color: tPos === 0 ? C.green : tPos === lastVals.length - 1 ? C.rose : D.text }}>#{tPos + 1} of {lastVals.length}</span>{" "}
                    on {mid === "rev" ? "revenue growth across this window" : `${M.label.toLowerCase()} in the latest year`}.
                </div>
            )}
        </Card>
    );
}

// ── Comparison table: target pinned, sortable, each column shaded by rank inside the peer set.
//    Shared by the fundamental view (PM registry) and the technical view (TM registry).
function PeerTable({ rows, reg = PM, views = PEER_VIEWS, stat, val = (r, k) => r[k], median, medianLabel = "Industry median",
    isOk = r => r.dq_ok, rowNote = r => (!r.dq_ok ? "data under review" : null), defaultSort = { k: "market_cap_cr", dir: -1 },
    title = "Peer comparison table",
    sub = "Shading ranks each column within this peer set: greener is better, redder is weaker. Click a column to sort.",
    D, C, onSelectTicker }) {
    const [view, setView] = useState(views[0].id);
    const [sort, setSort] = useState(defaultSort);
    const V = views.find(v => v.id === view) || views[0];
    const T = rows[0];
    const sortK = V.cols.includes(sort.k) ? sort.k : V.cols[0];
    const others = rows.slice(1).sort((a, b) => {
        const av = n(val(a, sortK)), bv = n(val(b, sortK));
        if (av == null && bv == null) return 0;
        if (av == null) return 1;
        if (bv == null) return -1;
        return (av - bv) * sort.dir;
    });
    const ordered = [T, ...others];
    const clickSort = k => setSort(s => (s.k === k ? { k, dir: -s.dir } : { k, dir: reg[k].dir < 0 ? 1 : -1 }));
    const heat = (k, r) => {
        const s = stat[k];
        if (!s || !isOk(r)) return "transparent";
        const t = s.map.get(r.ticker);
        if (t == null) return "transparent";
        return t >= 0.5 ? withAlpha(C.green, 0.04 + 0.16 * (t - 0.5) * 2) : withAlpha(C.rose, 0.04 + 0.12 * (0.5 - t) * 2);
    };
    const th = { padding: "11px 14px", fontSize: 10.5, fontWeight: 600, letterSpacing: ".1em", textTransform: "uppercase", color: D.muted, borderBottom: `1px solid ${D.border}`, whiteSpace: "nowrap", background: D.card };
    const td = { padding: "11px 14px", borderBottom: `1px solid ${D.border}`, whiteSpace: "nowrap" };
    return (
        <Card D={D}>
            <CardTitle D={D} title={title} sub={sub}
                right={<span style={{ fontFamily: MONO, fontSize: 11.5, color: D.muted }}>{ordered.length} companies</span>} />
            <div style={{ display: "flex", gap: 6, overflowX: "auto", scrollbarWidth: "none", paddingBottom: 12 }}>
                {views.map(v => <button key={v.id} onClick={() => setView(v.id)} className="ptd-peer-pill" data-on={view === v.id ? "1" : "0"}>{v.label}</button>)}
            </div>
            <div style={{ overflowX: "auto", border: `1px solid ${D.border}`, borderRadius: 12 }}>
                <table style={{ width: "100%", borderCollapse: "separate", borderSpacing: 0, minWidth: 240 + V.cols.length * 108, fontSize: 13 }}>
                    <thead>
                        <tr>
                            <th className="ptd-pt-sticky" style={{ ...th, textAlign: "left" }}>Company</th>
                            {V.cols.map(k => (
                                <th key={k} onClick={() => clickSort(k)} style={{ ...th, textAlign: "right", cursor: "pointer", color: sortK === k ? D.accent : D.muted, userSelect: "none" }}>
                                    {reg[k].label}<span style={{ opacity: sortK === k ? 1 : 0.25, marginLeft: 4 }}>{sortK === k ? (sort.dir < 0 ? "↓" : "↑") : "↕"}</span>
                                </th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {ordered.map(r => {
                            const note = rowNote(r);
                            return (
                                <tr key={r.ticker} className="ptd-pt-row">
                                    <td className="ptd-pt-sticky" style={{ ...td, background: D.card, boxShadow: r.is_target ? `inset 3px 0 0 ${C.blue}` : "none" }}>
                                        <div className="ptd-pt-namebox" style={{ display: "flex", alignItems: "center", gap: 10 }}>
                                            <span style={{ width: 8, height: 8, borderRadius: "50%", background: r._color, flexShrink: 0 }} />
                                            <div style={{ minWidth: 0 }}>
                                                <div style={{ display: "flex", alignItems: "center", gap: 7, minWidth: 0 }}>
                                                    {onSelectTicker && !r.is_target
                                                        ? <button onClick={() => onSelectTicker(r.nse_code || r.ticker)} className="ptd-pt-link" title={`Open ${r._name}`}>{r._name}</button>
                                                        : <span style={{ fontWeight: r.is_target ? 700 : 600, color: D.text, overflow: "hidden", textOverflow: "ellipsis" }}>{r._name}</span>}
                                                    {r.is_target && <Chip color={C.blue} style={{ padding: "1px 7px", fontSize: 10 }}>Viewing</Chip>}
                                                </div>
                                                <div style={{ fontFamily: MONO, fontSize: 11, color: D.muted, marginTop: 2 }}>
                                                    {r.nse_code || r.ticker}{note && <span style={{ color: C.amber }}> · {note}</span>}
                                                </div>
                                            </div>
                                        </div>
                                    </td>
                                    {V.cols.map(k => {
                                        const v = n(val(r, k));
                                        const best = stat[k] && stat[k].best === r.ticker && isOk(r);
                                        const cc = reg[k].color && v != null ? reg[k].color(v, C) : null;
                                        return (
                                            <td key={k} style={{ ...td, textAlign: "right", fontFamily: MONO, background: heat(k, r), color: best ? C.green : cc || (isOk(r) ? D.text : D.muted), fontWeight: best || r.is_target ? 700 : 500 }}>
                                                {fmtReg(reg, k, v)}
                                            </td>
                                        );
                                    })}
                                </tr>
                            );
                        })}
                    </tbody>
                    {median && (
                        <tfoot>
                            <tr>
                                <td className="ptd-pt-sticky" style={{ ...td, background: D.soft, borderBottom: "none", fontSize: 12, fontWeight: 600, color: D.subtext }}>{medianLabel}</td>
                                {V.cols.map(k => (
                                    <td key={k} style={{ ...td, background: D.soft, borderBottom: "none", textAlign: "right", fontFamily: MONO, fontSize: 12.5, color: D.subtext }}>
                                        {fmtReg(reg, k, median(k))}
                                    </td>
                                ))}
                            </tr>
                        </tfoot>
                    )}
                </table>
            </div>
        </Card>
    );
}

// ─── P2P · TECHNICAL VIEW ─────────────────────────────────────────────────────
// Every peer is scored with buildTechInsight(), the same engine as the Technicals tab, from the
// get_peer_technicals() payload (a per-peer call of get_ticker_technicals on the server).
const TM = {
    tech_score: { label: "Tech score", unit: "score", dir: 1 },
    ret1m: { label: "1M return", unit: "spct", dir: 1 },
    ret3m: { label: "3M return", unit: "spct", dir: 1 },
    ret6m: { label: "6M return", unit: "spct", dir: 1 },
    ret1y: { label: "1Y return", unit: "spct", dir: 1 },
    vs50: { label: "vs 50-DMA", unit: "spct", dir: 0 },
    vs200: { label: "vs 200-DMA", unit: "spct", dir: 1 },
    from_high: { label: "From 52W high", unit: "spct", dir: 1 },
    rsi: { label: "RSI (14)", unit: "num0", dir: 0, color: (v, C) => (v >= 75 ? C.amber : v <= 30 ? C.rose : null) },
    rs_rating: { label: "RS Rating", unit: "num0", dir: 1 },
    mansfield: { label: "Mansfield RS", unit: "num2", dir: 1 },
    stage: { label: "Stage", unit: "stage", dir: 0, color: (v, C) => (v === 2 ? C.green : v === 4 ? C.rose : C.amber) },
    template: { label: "Trend template", unit: "tmpl", dir: 1 },
    acc: { label: "Up/down vol", unit: "x2", dir: 1 },
    rel_vol: { label: "Vol vs 20D", unit: "x2", dir: 0 },
    avg_move: { label: "Avg daily move", unit: "pct", dir: 0 },
    bull_screens: { label: "Bullish screens", unit: "num0", dir: 1 },
    bear_screens: { label: "Bearish screens", unit: "num0", dir: -1 },
};
const REG_ALL = { ...PM, ...TM };
const TECH_VIEWS = [
    { id: "overview", label: "Overview", cols: ["tech_score", "ret3m", "ret1y", "vs200", "from_high", "rs_rating", "stage", "template"] },
    { id: "returns", label: "Returns", cols: ["ret1m", "ret3m", "ret6m", "ret1y", "from_high"] },
    { id: "trend", label: "Trend", cols: ["vs50", "vs200", "stage", "template", "mansfield"] },
    { id: "momentum", label: "Momentum & volume", cols: ["rsi", "rs_rating", "acc", "rel_vol", "avg_move"] },
    { id: "screens", label: "Screens", cols: ["bull_screens", "bear_screens", "tech_score"] },
];
const PEER_SCATTERS_FT = [
    { id: "ft", label: "Fundamentals vs technicals", x: "peer_score", y: "tech_score", fixed: true,
        q: { tr: "Strong on both", br: "Strong business only", tl: "Strong chart only", bl: "Weak on both" } },
];
const TMPL_SHORT = { p: "Above 150 & 200", x: "150 > 200", r: "200 rising", f: "50 > 150 & 200", p50: "Above 50-DMA", low: "30%+ off low", high: "Near 52W high", rs: "RS ≥ 70" };
const SCREEN_SHORT = { breakouts: "Breakouts", postgap: "Post-gap", pullbacks: "Pullbacks", bases: "Bases", trend: "Trend", momentum: "Momentum", bearish: "Bearish" };
const REL_RANGES = [["1M", 21], ["3M", 63], ["6M", 126], ["1Y", 400]];
const fmtDay = d => { const x = new Date(String(d).slice(0, 10) + "T00:00:00Z"); return isNaN(x) ? String(d) : `${x.getUTCDate()} ${MONTHS[x.getUTCMonth()]}`; };
const fmtDayY = d => { const x = new Date(String(d).slice(0, 10) + "T00:00:00Z"); return isNaN(x) ? String(d) : `${x.getUTCDate()} ${MONTHS[x.getUTCMonth()]} ${x.getUTCFullYear()}`; };
const techVal = (r, k) => (k in TM ? (r._t ? r._t.m[k] : null) : r[k]);

function buildPeerTech(e) {
    if (!e || !e.found || !e.snapshot) return null;
    const rows = Array.isArray(e.series)
        ? e.series.map(([date, close, sma50, sma200]) => ({ date: String(date).slice(0, 10), close: Number(close), sma50: n(sma50), sma200: n(sma200) })).filter(r => r.close > 0)
        : [];
    const ti = techFromSnapshot(e.snapshot, rows);
    if (!ti) return null;
    const ids = Array.isArray(e.screens) ? e.screens : [];
    const ins = buildTechInsight(ti, { sa: { rs_rating: e.snapshot.rs_rating }, ws: e.weinstein || null }, { ids });
    if (!ins) return null;
    const cl = ti.cl, L = cl.length - 1, px = ti.price;
    const back = k => (L - k >= 0 ? cl[L - k] : null);
    const byGroup = {};
    ids.forEach(id => { const d = SCREEN_DEFS.find(s => s.id === id); if (d) (byGroup[d.group] = byGroup[d.group] || []).push(d); });
    const bear = (byGroup.bearish || []).length;
    const bull = Object.keys(byGroup).filter(g => g !== "bearish").reduce((a, g) => a + byGroup[g].length, 0);
    return {
        ins, ti, byGroup,
        m: {
            tech_score: ins.overall,
            ret1m: growth(px, back(21)), ret3m: ti.ret3m ?? growth(px, back(63)), ret6m: ti.ret6m ?? growth(px, back(126)),
            ret1y: L >= 200 ? growth(px, cl[0]) : null,
            vs50: ins.ext50, vs200: ins.vs200, from_high: ins.fromHigh, rsi: ti.rsi, rs_rating: ins.rs, mansfield: ins.mans,
            stage: ins.stage, template: ins.evaluated >= 5 ? ins.met : null,
            acc: ti.acc, rel_vol: ti.relVol, avg_move: ti.avgMove, bull_screens: bull, bear_screens: bear,
        },
    };
}

function buildTechModel(model, techData) {
    if (!model || !Array.isArray(techData)) return null;
    const byT = new Map();
    techData.forEach(e => { if (e && e.ticker) byT.set(e.ticker, buildPeerTech(e)); });
    const rows = model.rows.map(r => ({ ...r, _t: byT.get(r.ticker) || null }));
    const have = rows.filter(r => r._t);
    const val = (r, k) => (r._t ? r._t.m[k] : null);
    const stat = rankStat(have, TM, val);
    const T = rows[0], Tm = T._t ? T._t.m : null;
    const scored = have.filter(r => r._t.m.tech_score != null).sort((a, b) => b._t.m.tech_score - a._t.m.tech_score);
    const rank = Tm ? scored.findIndex(r => r.ticker === T.ticker) + 1 : null;
    const med = k => {
        const v = have.map(r => n(val(r, k))).filter(x => x != null).sort((a, b) => a - b);
        if (!v.length) return null;
        const h = Math.floor(v.length / 2);
        return v.length % 2 ? v[h] : (v[h - 1] + v[h]) / 2;
    };
    const cnt = f => have.filter(r => f(r._t.m)).length;
    const breadth = {
        n: have.length,
        above200: cnt(m => m.vs200 != null && m.vs200 > 0), stage2: cnt(m => m.stage === 2), stage4: cnt(m => m.stage === 4),
        withBull: cnt(m => m.bull_screens > 0), withBear: cnt(m => m.bear_screens > 0),
    };

    // ── rule-based, peer-relative technical signals ──
    const sig = [];
    const add = (tone, w, tag, title, detail) => sig.push({ tone, w, tag, title, detail });
    const nP = have.length;
    if (Tm && nP >= 3) {
        if (Tm.rs_rating != null && stat.rs_rating) {
            if (stat.rs_rating.best === T.ticker) add("pos", 2.6, "Strongest in group", `RS Rating ${Math.round(Tm.rs_rating)}, the highest of ${stat.rs_rating.n}`, "The market is rewarding this stock more than any peer compared here.");
            else if (stat.rs_rating.worst === T.ticker) add("neg", 2.4, "Weakest in group", `RS Rating ${Math.round(Tm.rs_rating)}, the lowest of ${stat.rs_rating.n}`, "Peers are attracting more buying interest.");
        }
        const m3 = med("ret3m");
        if (Tm.ret3m != null && m3 != null) {
            const d = Tm.ret3m - m3;
            if (d >= 10) add("pos", 2.2, "Outperforming peers", `3M return ${sgn(Tm.ret3m)} vs peer median ${sgn(m3)}`, "Price momentum is running ahead of the group.");
            else if (d <= -10) add("neg", 2.2, "Underperforming peers", `3M return ${sgn(Tm.ret3m)} vs peer median ${sgn(m3)}`, "The stock is lagging its own group, not just the market.");
        }
        const { stage2: s2, stage4: s4, above200: a2 } = breadth;
        if (Tm.stage === 2 && s2 <= nP / 2) add("pos", 2, "Leading the group", `In Stage 2 while only ${s2} of ${nP} peers are`, "An early leader can show where the group heads next.");
        else if (Tm.stage === 2) add("pos", 1.6, "Group tailwind", `${s2} of ${nP} companies are in a Stage 2 uptrend`, "Stocks in a rising group tend to find it easier to keep rising.");
        else if (Tm.stage === 4 && s2 >= nP / 2) add("neg", 2.6, "Lagging a rising group", `In Stage 4 while ${s2} of ${nP} peers are in Stage 2`, "Weakness here looks specific to the company rather than the industry.");
        if (s4 > nP / 2) add("neg", 2, "Group headwind", `${s4} of ${nP} companies are in a Stage 4 downtrend`, "The whole group is under pressure.");
        if (Tm.vs200 != null) {
            if (Tm.vs200 > 0 && a2 <= nP / 2) add("pos", 1.6, "Holding up better", `Above its 200-DMA while ${nP - a2} of ${nP} are below theirs`, "Relative resilience while the group is weak.");
            else if (Tm.vs200 < 0 && a2 >= nP * 0.6) add("neg", 2, "Below 200-DMA, peers above", `Below its 200-DMA while ${a2} of ${nP} are above`, "The long-term trend is weaker than the group's.");
        }
        if (stat.template && stat.template.best === T.ticker && Tm.template >= 6) add("pos", 1.8, "Best trend structure", `Meets ${Tm.template} of 8 trend-template criteria, the most in the group`, "Price and moving averages are lined up better than any peer's.");
        if (stat.from_high && Tm.from_high != null) {
            if (stat.from_high.best === T.ticker) add("pos", 1.4, "Closest to 52-week high", Tm.from_high >= -0.05 ? "At its 52-week high, the nearest in the group" : `${Math.abs(Tm.from_high).toFixed(1)}% below its high, the nearest in the group`, "Less overhead supply than peers sitting further from their highs.");
            else if (stat.from_high.worst === T.ticker) add("neg", 1.6, "Deepest drawdown in group", `${Math.abs(Tm.from_high).toFixed(1)}% below its 52-week high`, "Further from its high than any peer compared here.");
        }
        const m50 = med("vs50");
        if (Tm.vs50 != null && m50 != null && Tm.vs50 > 20 && Tm.vs50 - m50 > 10) add("neg", 1.6, "Most stretched", `${sgn(Tm.vs50)} vs its 50-DMA; peer median ${sgn(m50)}`, "Extended moves often pause before the next leg.");
        if (Tm.bull_screens > 0 && stat.bull_screens && stat.bull_screens.best === T.ticker) add("pos", 1.8, "Most active on screens", `On ${Tm.bull_screens} bullish TechLens screen${Tm.bull_screens > 1 ? "s" : ""}, the most in the group`, "Setups are appearing here before they appear in peers.");
        if (Tm.bear_screens > 0) add("neg", 2, "On bearish screens", `Flagged by ${Tm.bear_screens} bearish screen${Tm.bear_screens > 1 ? "s" : ""}${breadth.withBear <= 1 ? ", the only one in the group" : ""}`, "Downtrend, breakdown or distribution patterns are present.");
    }
    return {
        rows, have, val, stat, T, rank, scoredN: scored.length, med, breadth,
        strengths: sig.filter(s => s.tone === "pos").sort((a, b) => b.w - a.w),
        watch: sig.filter(s => s.tone === "neg").sort((a, b) => b.w - a.w),
    };
}

function TechPositioning({ tm, D, C }) {
    const T = tm.rows[0], t = T._t;
    const others = tm.have.filter(r => !r.is_target);
    const b = tm.breadth;
    return (
        <Card D={D}>
            <CardTitle D={D} title="Standing in this peer group"
                sub="The same five-pillar model as the Technicals tab, applied to every peer. Rank is within the companies compared here." />
            {!t ? <div style={{ fontSize: 12.5, color: D.muted, padding: "6px 0 10px" }}>Price history isn't available for this stock, so it can't be ranked technically. Peer readings are shown for reference.</div> : (() => {
                const sc = t.ins.overall, col = statusColor(C, t.ins.oStatus);
                return (
                    <>
                        <div style={{ display: "flex", gap: 22, alignItems: "stretch", flexWrap: "wrap", padding: "2px 0 16px" }}>
                            <div>
                                <div style={kickerCss(D)}>Peer rank</div>
                                <div style={{ display: "flex", alignItems: "baseline", gap: 7, marginTop: 6 }}>
                                    <span style={{ fontFamily: MONO, fontSize: 40, fontWeight: 600, letterSpacing: "-0.04em", color: D.text, lineHeight: 1 }}>#{tm.rank || "--"}</span>
                                    <span style={{ fontSize: 13, color: D.subtext }}>of {tm.scoredN}</span>
                                </div>
                            </div>
                            <div style={{ width: 1, background: D.border }} />
                            <div style={{ flex: "1 1 180px", minWidth: 0 }}>
                                <div style={kickerCss(D)}>Technical score</div>
                                <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 6, flexWrap: "wrap" }}>
                                    <span style={{ fontFamily: MONO, fontSize: 28, fontWeight: 600, color: col, letterSpacing: "-0.03em", lineHeight: 1 }}>{sc == null ? "--" : Math.round(sc)}</span>
                                    <Chip color={col}>{t.ins.verdict}</Chip>
                                </div>
                                <div style={{ position: "relative", height: 6, borderRadius: 3, background: D.soft, marginTop: 12 }}>
                                    <div style={{ width: `${sc ?? 0}%`, height: "100%", borderRadius: 3, background: `linear-gradient(90deg, ${withAlpha(col, 0.45)}, ${col})`, transition: "width .8s cubic-bezier(.4,0,.2,1)" }} />
                                </div>
                            </div>
                        </div>
                        <div style={{ borderTop: `1px solid ${D.border}` }}>
                            {t.ins.pillars.map(p => (
                                <PeerPillarRow key={p.key} label={p.label} value={p.score} C={C} D={D}
                                    peers={others.map(r => { const q = r._t.ins.pillars.find(x => x.key === p.key); return { t: r.ticker, v: q ? q.score : null, c: r._color }; })} />
                            ))}
                        </div>
                    </>
                );
            })()}
            <div className="ptd-health">
                {[["Above 200-DMA", b.above200], ["In Stage 2", b.stage2], ["Bullish screens", b.withBull]].map(([l, v]) => {
                    const f = b.n ? v / b.n : 0, c = f >= 0.6 ? C.green : f >= 0.4 ? C.amber : C.rose;
                    return (
                        <div key={l} style={{ padding: "11px 12px", borderRadius: 11, background: D.soft, border: `1px solid ${D.border}`, minWidth: 0 }}>
                            <div style={{ fontSize: 10, fontWeight: 600, letterSpacing: ".08em", textTransform: "uppercase", color: D.muted, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{l}</div>
                            <div style={{ display: "flex", alignItems: "baseline", gap: 4, margin: "5px 0 7px" }}>
                                <span style={{ fontFamily: MONO, fontSize: 18, fontWeight: 600, color: D.text }}>{v}</span>
                                <span style={{ fontSize: 11.5, color: D.muted }}>/ {b.n}</span>
                            </div>
                            <div style={{ height: 4, borderRadius: 2, background: withAlpha(D.muted, 0.15) }}>
                                <div style={{ width: `${f * 100}%`, height: "100%", borderRadius: 2, background: c }} />
                            </div>
                        </div>
                    );
                })}
            </div>
            <div style={{ fontSize: 11.5, color: D.muted, marginTop: 8 }}>Group health across the {b.n} companies with price data.</div>
        </Card>
    );
}

function TechRelPerf({ tm, D, C }) {
    const { have, rows } = tm;
    const T = rows[0];
    const [range, setRange] = useState("6M");
    const [sel, setSel] = useState(() => new Set(have.slice(0, 5).map(r => r.ticker)));
    const ref0 = (T._t || have[0]._t).ti;
    const N = REL_RANGES.find(r => r[0] === range)[1];
    const labels = ref0.dates.slice(Math.max(0, ref0.dates.length - 1 - N));
    const perf = have.map(r => {
        const mp = new Map(r._t.ti.dates.map((d, i) => [d, r._t.ti.cl[i]]));
        let last = null;
        const raw = labels.map(d => { const v = mp.get(d); if (v != null) last = v; return last; }); // forward-fill holidays
        const base = raw.find(v => v != null && v > 0);
        const vals = raw.map(v => (v != null && base ? (v / base - 1) * 100 : null));
        return { r, vals, last: [...vals].reverse().find(v => v != null) ?? null };
    });
    const ranked = perf.filter(p => p.last != null).sort((a, b) => b.last - a.last);
    const maxAbs = Math.max(1, ...ranked.map(p => Math.abs(p.last)));
    const series = perf.filter(p => sel.has(p.r.ticker)).map(p => ({ name: p.r.nse_code || p.r.ticker, color: p.r._color, values: p.vals, bold: p.r.is_target }));
    const toggle = t => setSel(s => {
        const nx = new Set(s);
        if (nx.has(t)) { if (nx.size > 1) nx.delete(t); } else if (nx.size < 6) nx.add(t);
        return nx;
    });
    const tPos = ranked.findIndex(p => p.r.is_target);
    return (
        <Card D={D}>
            <CardTitle D={D} title="Price return vs peers"
                sub="Cumulative return from the start of the window, end-of-day closes. Tap a company in the leaderboard to add or remove it from the chart (up to 6)."
                right={<div className="ptd-peer-seg small">{REL_RANGES.map(([k]) => <button key={k} data-on={range === k ? "1" : "0"} onClick={() => setRange(k)}>{k}</button>)}</div>} />
            <div className="ptd-relperf">
                <div style={{ minWidth: 0 }}>
                    <PeerLineChart labels={labels} series={series} D={D} height={272} dots={false} refLine={0}
                        yFmt={v => `${v > 0 ? "+" : ""}${+v.toFixed(Math.abs(v) < 10 ? 1 : 0)}%`}
                        tickEvery={Math.max(1, Math.ceil(labels.length / 6))} fmtLabel={N <= 63 ? fmtDay : monthYear} fmtTip={fmtDayY} />
                </div>
                <div style={{ minWidth: 0 }}>
                    <div style={{ ...kickerCss(D), marginBottom: 8 }}>{range} leaderboard</div>
                    {ranked.map((p, i) => {
                        const on = sel.has(p.r.ticker), v = p.last, col = v >= 0 ? C.green : C.rose, w = (Math.abs(v) / maxAbs) * 50;
                        return (
                            <button key={p.r.ticker} onClick={() => toggle(p.r.ticker)} className="ptd-lb-row" aria-pressed={on}
                                style={{ background: p.r.is_target ? withAlpha(C.blue, 0.08) : "transparent" }}>
                                <span style={{ fontFamily: MONO, fontSize: 11, color: D.muted, width: 14, textAlign: "right", flexShrink: 0 }}>{i + 1}</span>
                                <span style={{ width: 8, height: 8, borderRadius: "50%", background: p.r._color, opacity: on ? 1 : 0.3, flexShrink: 0 }} />
                                <span style={{ fontFamily: MONO, fontSize: 12, fontWeight: p.r.is_target ? 700 : 600, color: on ? D.text : D.muted, width: 88, flexShrink: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", textAlign: "left" }}>{p.r.nse_code || p.r.ticker}</span>
                                <span style={{ flex: 1, position: "relative", height: 6, borderRadius: 3, background: D.soft, minWidth: 40 }}>
                                    <span style={{ position: "absolute", top: 0, bottom: 0, left: v >= 0 ? "50%" : `${50 - w}%`, width: `${w}%`, borderRadius: 3, background: col, opacity: on ? 1 : 0.45 }} />
                                    <span style={{ position: "absolute", left: "50%", top: -2, bottom: -2, width: 1, background: withAlpha(D.muted, 0.6) }} />
                                </span>
                                <span style={{ fontFamily: MONO, fontSize: 12, fontWeight: 600, color: col, width: 62, textAlign: "right", flexShrink: 0 }}>{sgn(v)}</span>
                            </button>
                        );
                    })}
                    {tPos >= 0 && ranked.length > 1 && (
                        <div style={{ fontSize: 12.5, color: D.subtext, marginTop: 10, lineHeight: 1.5 }}>
                            {T.nse_code || T.ticker} is <span style={{ fontFamily: MONO, fontWeight: 600, color: tPos === 0 ? C.green : tPos === ranked.length - 1 ? C.rose : D.text }}>#{tPos + 1} of {ranked.length}</span> over {range}.
                        </div>
                    )}
                </div>
            </div>
        </Card>
    );
}

function TechTemplateMatrix({ tm, D, C }) {
    const list = [tm.rows[0], ...tm.have.filter(r => !r.is_target).sort((a, b) => (b._t.ins.met - a._t.ins.met) || ((b._t.m.tech_score ?? 0) - (a._t.m.tech_score ?? 0)))].filter(r => r._t);
    const keys = Object.keys(TMPL_SHORT);
    const th = { padding: "0 3px 8px", fontSize: 9.5, fontWeight: 600, letterSpacing: ".05em", textTransform: "uppercase", color: D.muted, textAlign: "center", lineHeight: 1.25, verticalAlign: "bottom" };
    return (
        <Card D={D}>
            <CardTitle D={D} title="Who is in a confirmed uptrend?" sub="The eight Stage 2 conditions from the Technicals tab, checked for every peer. Hover a cell for the numbers." />
            <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "separate", borderSpacing: "0 4px", minWidth: 600 }}>
                    <thead>
                        <tr>
                            <th style={{ ...th, textAlign: "left", paddingLeft: 0 }}>Company</th>
                            {keys.map(k => <th key={k} style={{ ...th, width: 62 }}>{TMPL_SHORT[k]}</th>)}
                            <th style={{ ...th, width: 56 }}>Met</th>
                        </tr>
                    </thead>
                    <tbody>
                        {list.map(r => {
                            const ins = r._t.ins, byKey = Object.fromEntries(ins.tmpl.map(t => [t.key, t]));
                            const col = ins.met >= 7 ? C.green : ins.met >= 5 ? C.amber : C.rose;
                            const stc = ins.stage != null ? TM.stage.color(ins.stage, C) : null;
                            return (
                                <tr key={r.ticker}>
                                    <td style={{ padding: "0 10px 0 0", whiteSpace: "nowrap" }}>
                                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                            <span style={{ width: 8, height: 8, borderRadius: "50%", background: r._color, flexShrink: 0 }} />
                                            <span style={{ fontFamily: MONO, fontSize: 12, fontWeight: r.is_target ? 700 : 600, color: D.text }}>{r.nse_code || r.ticker}</span>
                                            {stc && <span title={ins.stageLabel || ""} style={{ fontSize: 10, fontWeight: 700, color: stc, background: withAlpha(stc, 0.13), padding: "1px 6px", borderRadius: 5 }}>S{ins.stage}</span>}
                                        </div>
                                    </td>
                                    {keys.map(k => {
                                        const it = byKey[k], ok = it ? it.ok : null, c = ok == null ? D.muted : ok ? C.green : C.rose;
                                        return (
                                            <td key={k} style={{ padding: "0 3px" }}>
                                                <div title={it ? `${it.label}: ${it.detail || "n/a"}` : ""} style={{
                                                    height: 30, borderRadius: 8, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12.5, fontWeight: 700, color: c,
                                                    background: ok == null ? D.soft : withAlpha(c, ok ? 0.16 : 0.09),
                                                    boxShadow: r.is_target ? `inset 0 0 0 1.5px ${withAlpha(c, 0.45)}` : "none",
                                                }}>{ok == null ? "–" : ok ? "✓" : "✕"}</div>
                                            </td>
                                        );
                                    })}
                                    <td style={{ textAlign: "center", fontFamily: MONO, fontSize: 13, fontWeight: 700, color: col }}>{ins.met}/{ins.evaluated}</td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
        </Card>
    );
}

function TechScreensMatrix({ tm, D, C }) {
    const list = [tm.rows[0], ...tm.have.filter(r => !r.is_target).sort((a, b) => (b._t.m.bull_screens - b._t.m.bear_screens) - (a._t.m.bull_screens - a._t.m.bear_screens))].filter(r => r._t);
    const th = { padding: "0 3px 8px", fontSize: 9.5, fontWeight: 600, letterSpacing: ".05em", textTransform: "uppercase", color: D.muted, textAlign: "center", verticalAlign: "bottom" };
    return (
        <Card D={D}>
            <CardTitle D={D} title="Screen footprint across peers" sub="Live screen matches today, by group. Hover a cell to see which screens." />
            <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "separate", borderSpacing: "0 4px", minWidth: 480 }}>
                    <thead>
                        <tr>
                            <th style={{ ...th, textAlign: "left", paddingLeft: 0 }}>Company</th>
                            {SCREEN_GROUPS.map(g => <th key={g.key} style={th}>{SCREEN_SHORT[g.key] || g.label}</th>)}
                        </tr>
                    </thead>
                    <tbody>
                        {list.map(r => (
                            <tr key={r.ticker}>
                                <td style={{ padding: "0 10px 0 0", whiteSpace: "nowrap" }}>
                                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                        <span style={{ width: 8, height: 8, borderRadius: "50%", background: r._color, flexShrink: 0 }} />
                                        <span style={{ fontFamily: MONO, fontSize: 12, fontWeight: r.is_target ? 700 : 600, color: D.text }}>{r.nse_code || r.ticker}</span>
                                    </div>
                                </td>
                                {SCREEN_GROUPS.map(g => {
                                    const hits = r._t.byGroup[g.key] || [], k = hits.length, col = C[g.colorKey];
                                    return (
                                        <td key={g.key} style={{ padding: "0 3px" }}>
                                            <div title={k ? hits.map(h => h.label).join(", ") : `No ${g.label.toLowerCase()} screens`} style={{
                                                height: 30, borderRadius: 8, display: "flex", alignItems: "center", justifyContent: "center",
                                                fontFamily: MONO, fontSize: 12.5, fontWeight: 700, color: k ? col : withAlpha(D.muted, 0.6),
                                                background: k ? withAlpha(col, 0.10 + 0.12 * Math.min(k, 3)) : D.soft,
                                                boxShadow: r.is_target && k ? `inset 0 0 0 1.5px ${withAlpha(col, 0.5)}` : "none",
                                            }}>{k || "·"}</div>
                                        </td>
                                    );
                                })}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </Card>
    );
}

function TechView({ model, tm, D, C, onSelectTicker }) {
    if (tm.have.length < 2) {
        return (
            <Card D={D}>
                <CardTitle D={D} title="Not enough price data" />
                <div style={{ fontSize: 13, color: D.muted, padding: "4px 0 8px" }}>
                    Price history is available for {tm.have.length} of {tm.rows.length} companies in this peer set, which isn't enough for a technical comparison.
                </div>
            </Card>
        );
    }
    const missing = tm.rows.length - tm.have.length;
    return (
        <>
            <div className="ptd-snap">
                <TechPositioning tm={tm} D={D} C={C} />
                <PeerTakeaways strengths={tm.strengths} watch={tm.watch} D={D} C={C}
                    paused={!tm.T._t ? "Technical signals need this stock's price history, which isn't available yet." : null}
                    title="What the charts say" sub="Rule-based reads on trend, momentum and relative strength against the peer group."
                    posHead="Ahead of peers" negHead="Behind peers" emptyPos="No clear technical edge over this peer group." emptyNeg="Not trailing the group on the checks run." />
            </div>
            <TechRelPerf tm={tm} D={D} C={C} />
            <PeerTable rows={tm.rows} reg={TM} views={TECH_VIEWS} stat={tm.stat} val={tm.val} median={k => (k === "stage" ? null : tm.med(k))} medianLabel="Peer median"
                isOk={r => !!r._t} rowNote={r => (!r._t ? "no price data" : null)} defaultSort={{ k: "tech_score", dir: -1 }}
                title="Technical comparison table"
                sub="Shading ranks each column within this peer set: greener is better. RSI, volume and distance from the 50-DMA aren't ranked, since higher isn't simply better."
                D={D} C={C} onSelectTicker={onSelectTicker} />
            <Fold D={D} title="Explore the charts" hint="Fundamentals against technicals, screen matches and trend-template checks">
            <div className="ptd-peer-pair">
                <PeerScatter model={{ rows: tm.rows, bench: model.bench }} presets={PEER_SCATTERS_FT} reg={REG_ALL} val={techVal} D={D} C={C}
                    title="Fundamentals vs technicals"
                    sub="Fundamental peer score (industry percentile) against technical score. Bubble size is market cap; lines mark 50." />
                <TechScreensMatrix tm={tm} D={D} C={C} />
            </div>
            <TechTemplateMatrix tm={tm} D={D} C={C} />
            </Fold>
            <div style={{ fontSize: 11.5, color: D.muted, lineHeight: 1.6, padding: "0 4px" }}>
                Technical readings use end-of-day, split-adjusted prices and the same scoring as the Technicals tab. RS Rating compares each stock with the whole market; every other rank is within this peer set.
                {missing > 0 ? ` ${missing} compan${missing === 1 ? "y has" : "ies have"} no price history and ${missing === 1 ? "is" : "are"} left out of the technical ranks.` : ""}
            </div>
        </>
    );
}

function PeerSection({ symbol, D, C, onSelectTicker }) {
    const sym = String(symbol || "").trim().toUpperCase();
    const rootRef = useRef(null);
    const abortRef = useRef(null);
    const techAbortRef = useRef(null);
    const techStarted = useRef(false);
    const cached = PEER_CACHE.get(sym);
    const fresh = cached && Date.now() - cached.ts < PEER_TTL ? cached : null;
    const [st, setSt] = useState(() => (fresh
        ? { status: "ready", data: fresh.data, trends: fresh.trends, error: "" }
        : { status: "idle", data: null, trends: [], error: "" }));
    const [techSt, setTechSt] = useState(() => (fresh && fresh.tech ? { status: "ready", data: fresh.tech, error: "" } : { status: "idle", data: null, error: "" }));
    const [mode, setModeRaw] = useState(() => {
        try { return typeof localStorage !== "undefined" && localStorage.getItem("ptd-peer-mode") === "tech" ? "tech" : "fund"; } catch { return "fund"; }
    });
    const setMode = m => { setModeRaw(m); try { localStorage.setItem("ptd-peer-mode", m); } catch { /* storage unavailable */ } };

    const start = useCallback(() => {
        if (abortRef.current) abortRef.current.abort();
        const ac = new AbortController();
        abortRef.current = ac;
        setSt(s => ({ ...s, status: "loading", error: "" }));
        (async () => {
            const data = await peerRpc("get_stock_peers", { p_ticker: sym, p_limit: PEER_LIMIT, p_min_peers: 3, p_include_target: true }, ac.signal);
            if (ac.signal.aborted) return;
            if (!data || data.error || !data.target) { setSt({ status: "empty", data: null, trends: [], error: "" }); return; }
            const tickers = (data.peers || []).map(p => p.ticker).slice(0, 10);
            const trends = tickers.length
                ? await peerRpc("get_peer_trends", { p_tickers: tickers, p_freq: "A", p_periods: 5 }, ac.signal).catch(() => [])
                : [];
            if (ac.signal.aborted) return;
            const tr = Array.isArray(trends) ? trends : [];
            PEER_CACHE.set(sym, { data, trends: tr, ts: Date.now() });
            setSt({ status: "ready", data, trends: tr, error: "" });
        })().catch(e => {
            if (ac.signal.aborted || (e && e.name === "AbortError")) return;
            setSt(s => ({ ...s, status: "error", error: String((e && e.message) || e) }));
        });
    }, [sym]);

    // Technicals for the whole peer set, fetched in the background once the peer list is known.
    // Each peer is its own small get_ticker_technicals call, run in parallel with retries. One big
    // server-side loop over every peer could exceed the anon statement timeout on a cold cache (HTTP 500).
    // A peer that still fails is shown as "no price data"; the section only errors if every peer fails.
    const loadTech = useCallback(() => {
        if (!st.data) return;
        if (techAbortRef.current) techAbortRef.current.abort();
        const ac = new AbortController();
        techAbortRef.current = ac;
        setTechSt({ status: "loading", data: null, error: "" });
        const peers = (st.data.peers || []).slice(0, 10);
        Promise.allSettled(peers.map(p => techForPeer(p, ac.signal)))
            .then(results => {
                if (ac.signal.aborted) return;
                const arr = results.map((r, i) => (r.status === "fulfilled" ? r.value : { ticker: peers[i].ticker, found: false }));
                const failed = results.filter(r => r.status === "rejected");
                if (peers.length && failed.length === peers.length) {
                    const e = failed[0].reason;
                    setTechSt({ status: "error", data: null, error: `Peer technicals request failed (${String((e && e.message) || e)})` });
                    return;
                }
                const c = PEER_CACHE.get(sym);
                if (c) c.tech = arr;
                setTechSt({ status: "ready", data: arr, error: "" });
            });
    }, [st.data, sym]);

    // Lazy: nothing is requested until the section is within ~800px of the viewport (or the nav jumps to it).
    useEffect(() => {
        if (st.status !== "idle") return undefined;
        const el = rootRef.current;
        if (!el || typeof IntersectionObserver === "undefined") { start(); return undefined; }
        const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { io.disconnect(); start(); } }, { rootMargin: "800px 0px" });
        io.observe(el);
        return () => io.disconnect();
    }, [st.status, start]);
    useEffect(() => {
        if (st.status === "ready" && st.data && techSt.status === "idle" && !techStarted.current) { techStarted.current = true; loadTech(); }
    }, [st.status, st.data, techSt.status, loadTech]);
    useEffect(() => () => {
        if (abortRef.current) abortRef.current.abort();
        if (techAbortRef.current) techAbortRef.current.abort();
    }, []);

    const model = useMemo(() => buildPeerModel(st.data, C), [st.data, C]);
    const tm = useMemo(() => buildTechModel(model, techSt.data), [model, techSt.data]);

    return (
        <div ref={rootRef} id="ptd-peers" style={{ scrollMarginTop: 72, display: "flex", flexDirection: "column", gap: 16 }}>
            {(st.status === "idle" || st.status === "loading") && (
                <Card D={D}>
                    <div style={{ ...kickerCss(D), marginBottom: 6 }}>P2P analysis</div>
                    <div style={{ fontSize: 17, fontWeight: 600, color: D.text, marginBottom: 16 }}>Finding the closest peers…</div>
                    <div style={{ display: "grid", gap: 10 }}>
                        {[70, 160, 220].map((h, i) => <div key={i} style={{ height: h, borderRadius: 12, background: D.soft, animation: "ptdPulse 1.4s ease-in-out infinite", animationDelay: `${i * 0.12}s` }} />)}
                    </div>
                </Card>
            )}
            {st.status === "error" && (
                <Card D={D}>
                    <CardTitle D={D} title="Peer comparison" />
                    <div style={{ padding: "22px 16px", textAlign: "center", borderRadius: 12, border: `1px solid ${withAlpha(C.rose, 0.25)}`, background: withAlpha(C.rose, 0.07) }}>
                        <div style={{ fontSize: 13.5, color: D.text, fontWeight: 600 }}>Could not load peer data</div>
                        <div style={{ fontSize: 12, color: D.subtext, margin: "4px 0 12px" }}>{st.error}</div>
                        <button onClick={start} className="ptd-peer-pill" data-on="1">Try again</button>
                    </div>
                </Card>
            )}
            {st.status === "empty" && (
                <Card D={D}>
                    <CardTitle D={D} title="Peer comparison" />
                    <div style={{ padding: "26px 12px", textAlign: "center", color: D.muted, fontSize: 13 }}>
                        Peer data isn't available for {sym} yet. It appears once the company has an industry classification and reported financials.
                    </div>
                </Card>
            )}
            {st.status === "ready" && model && (
                <>
                    <PeerHeader model={model} rows={tm ? tm.rows : model.rows} mode={mode} setMode={setMode} breadth={tm ? tm.breadth : null} D={D} C={C} />
                    {mode === "fund" ? (
                        <>
                            <div className="ptd-snap">
                                <PeerPositioning model={model} D={D} C={C} />
                                <PeerTakeaways strengths={model.strengths} watch={model.watch} D={D} C={C}
                                    paused={!model.T.dq_ok ? "Signals are paused while this stock's data is under review." : null} />
                            </div>
                            <PeerTable rows={model.rows} stat={model.stat} median={k => (PM[k].med ? model.bench[PM[k].med] : null)} D={D} C={C} onSelectTicker={onSelectTicker} />
                            <Fold D={D} title="Explore the comparison" hint="Industry percentiles, valuation maps, and growth and margin paths">
                                <PeerStrip model={model} D={D} C={C} />
                                <div className="ptd-peer-pair">
                                    <PeerScatter model={model} D={D} C={C} />
                                    <PeerTrends key={model.T.ticker} model={model} trends={st.trends} D={D} C={C} />
                                </div>
                            </Fold>
                            <div style={{ fontSize: 11.5, color: D.muted, lineHeight: 1.6, padding: "0 4px" }}>
                                Peers are companies in the same industry, closest in market cap. Percentiles and medians use every company in the industry whose data passes a consistency check
                                {n(model.bench.flagged_companies) > 0 ? ` (${model.bench.flagged_companies} excluded while under review)` : ""}.
                                {model.priceDate ? ` Valuations use prices as of ${fmtDayY(model.priceDate)}.` : ""}
                            </div>
                        </>
                    ) : (
                        <>
                            {(techSt.status === "idle" || techSt.status === "loading") && (
                                <Card D={D}>
                                    <div style={{ fontSize: 15, fontWeight: 600, color: D.text, marginBottom: 14 }}>Scoring every peer's chart…</div>
                                    <div style={{ display: "grid", gap: 10 }}>
                                        {[220, 280, 200].map((h, i) => <div key={i} style={{ height: h, borderRadius: 12, background: D.soft, animation: "ptdPulse 1.4s ease-in-out infinite", animationDelay: `${i * 0.12}s` }} />)}
                                    </div>
                                </Card>
                            )}
                            {techSt.status === "error" && (
                                <Card D={D}>
                                    <div style={{ padding: "22px 16px", textAlign: "center", borderRadius: 12, border: `1px solid ${withAlpha(C.rose, 0.25)}`, background: withAlpha(C.rose, 0.07) }}>
                                        <div style={{ fontSize: 13.5, color: D.text, fontWeight: 600 }}>Could not load peer technicals</div>
                                        <div style={{ fontSize: 12, color: D.subtext, margin: "4px 0 12px" }}>{techSt.error}</div>
                                        <button onClick={loadTech} className="ptd-peer-pill" data-on="1">Try again</button>
                                    </div>
                                </Card>
                            )}
                            {techSt.status === "ready" && tm && <TechView model={model} tm={tm} D={D} C={C} onSelectTicker={onSelectTicker} />}
                        </>
                    )}
                </>
            )}
        </div>
    );
}

// Compact score for the masthead: ring, label and verdict on one line
function MiniScore({ score, color, label, verdict, href, onClick }) {
    const r = 21, circ = 2 * Math.PI * r;
    return (
        <a className="stk-score" href={href} onClick={onClick}>
            <svg width="50" height="50" viewBox="0 0 50 50" aria-hidden="true">
                <circle cx="25" cy="25" r={r} fill="none" stroke="rgba(255,255,255,0.13)" strokeWidth="4" />
                <circle cx="25" cy="25" r={r} fill="none" stroke={color} strokeWidth="4" strokeLinecap="round" strokeDasharray={`${Math.min(Math.max(score / 100, 0), 1) * circ} ${circ}`} transform="rotate(-90 25 25)" />
                <text x="25" y="30.5" textAnchor="middle" fontFamily={MONO} fontSize="16" fontWeight="600" fill="#fff">{Math.round(score)}</text>
            </svg>
            <span><span className="stk-score-label">{label}</span><span style={{ color }}>{verdict}</span></span>
        </a>
    );
}

// ─── MAIN COMPONENT ───────────────────────────────────────────────────────────
// page / sub come from the URL (see stockPages.js); onNavigate(page, sub) changes it.
export default function PremiumTickerDashboard({ symbol, page: pageProp, sub: subProp, T, onNavigate, onSelectTicker, onSetAlert }) {
    const { page, sub } = resolveStockPage(pageProp, subProp);
    const rootRef = useRef(null), mastRef = useRef(null), tabsRef = useRef(null);
    const [stuck, setStuck] = useState(false); // masthead scrolled away: tabs carry the name and price
    const [ids, setIds] = useState({});        // { bse, website, divYld, basis }
    const [raw, setRaw] = useState(null);
    const [fin, setFin] = useState(null);
    const [analysis, setAnalysis] = useState(null);
    const [nseCode, setNseCode] = useState(null);
    const [tech, setTech] = useState(null);       // { closes: [{date, close}], ind }
    const [holding, setHolding] = useState(null); // quarterly shareholding, oldest → newest
    const [techStatus, setTechStatus] = useState("loading"); // loading | ready | none
    const [ta, setTa] = useState(null);     // { sa: stock_analytics row, ws: weinstein_stages row }
    const [foot, setFoot] = useState(null); // TechLens screen footprint: { ids, done, checked }
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [ratioView, setRatioViewRaw] = useState(() => { try { return localStorage.getItem("ptd-ratio-view") === "table" ? "table" : "charts"; } catch { return "charts"; } });
    const setRatioView = v => { setRatioViewRaw(v); try { localStorage.setItem("ptd-ratio-view", v); } catch { /* storage unavailable */ } };

    const { isPhone } = useViewportFlags();
    const D = useMemo(() => buildDashboardTheme(T || {}), [T]);
    const isDark = D.isDark;
    const C = useMemo(() => buildColorPalette(isDark), [isDark]);

    // ── Data fetch ──────────────────────────────────────────────
    useEffect(() => {
        if (!symbol) return;
        let cancelled = false;
        const sym = symbol.trim().toUpperCase();
        const enc = encodeURIComponent(sym);
        const H = { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` };
        // soft = secondary data: never surfaces an error, just comes back empty
        const get = (path, soft = false) => {
            const p = fetch(`${SUPABASE_URL}/rest/v1/${path}`, { headers: H }).then(r => (r.ok ? r.json() : []));
            return soft ? p.catch(() => []) : p;
        };
        // ── all technicals in ONE round trip: snapshot + 12-month chart series + matching screens ──
        fetch(`${SUPABASE_URL}/rest/v1/rpc/get_ticker_technicals`, { method: "POST", headers: { ...H, "Content-Type": "application/json" }, body: JSON.stringify({ p_ticker: sym }) })
            .then(r => (r.ok ? r.json() : r.text().then(t => ({ __err: r.status, __msg: t.slice(0, 240) }))))
            .catch(e => ({ __err: "network", __msg: String(e && e.message || e) }))
            .then(res => {
                if (cancelled) return;
                if (res && res.__err) {
                    // surfaced in the console so a missing/blocked RPC is easy to tell apart from "stock not in snapshot"
                    console.warn("[TradeEdge] get_ticker_technicals failed:", res.__err, res.__msg);
                    setTechStatus("error");
                    return;
                }
                const snap = res && res.found ? res.snapshot : null;
                const rows = Array.isArray(res?.series)
                    ? res.series.map(([date, close, sma50, sma200]) => ({ date: String(date).slice(0, 10), close: Number(close), sma50: n(sma50), sma200: n(sma200) })).filter(r => r.close > 0)
                    : [];
                if (!snap || rows.length < 30) { setTechStatus("none"); return; }
                setTech({ closes: rows, rows, snap, ind: { sma50: n(snap.sma50), sma150: n(snap.sma150), sma200: n(snap.sma200) } });
                setTa({ sa: { rs_rating: snap.rs_rating }, ws: res.weinstein || null });
                setFoot({ ids: Array.isArray(res.screens) ? res.screens : [], done: true, checked: SCREEN_DEFS.length });
                setTechStatus("ready");
            });
        (async () => {
            setLoading(true); setError(""); setIds({}); setTech(null); setHolding(null); setNseCode(null); setTechStatus("loading"); setTa(null); setFoot(null);
            try {
                const finCols = "inc_annual,bs_annual,cf_annual,inc_quarterly,bs_quarterly";
                const [ratioRows, finRowsA, analysisRows] = await Promise.all([
                    get(`stock_ratios?ticker=eq.${enc}&select=*&limit=1`),
                    get(`company_financials?ticker=eq.${enc}&select=nse_code,${finCols}&limit=1`),
                    get(`company_analyses?ticker=eq.${enc}&select=*&limit=1`),
                ]);
                // nse_code is only needed for price lookups; never let it block the financials
                const finRows = finRowsA?.[0] ? finRowsA : await get(`company_financials?ticker=eq.${enc}&select=${finCols}&limit=1`, true);
                if (cancelled) return;
                const parse = v => Array.isArray(v) ? v : (typeof v === "string" ? JSON.parse(v || "[]") : []);
                setRaw(ratioRows?.[0] || null);
                setAnalysis(analysisRows?.[0] || null);
                setFin(finRows?.[0] ? {
                    incAnn: parse(finRows[0].inc_annual),
                    bsAnn: parse(finRows[0].bs_annual),
                    cfAnn: parse(finRows[0].cf_annual),
                    incQtr: parse(finRows[0].inc_quarterly),
                    bsQtr: parse(finRows[0].bs_quarterly),
                } : null);
                if (!ratioRows?.[0]) setError(`No data found for ${symbol}`);

                // ── secondary, non-blocking: shareholding (technicals load via the RPC above) ──
                const nse = String(finRows?.[0]?.nse_code || "").trim() || null;
                setNseCode(nse);
                // Listing details. Asked for separately because some of these columns may not exist everywhere.
                const put = o => { if (!cancelled) setIds(p => ({ ...p, ...o })); };
                get(`company_financials?ticker=eq.${enc}&select=bse_code,div_yld&limit=1`, true).then(r => r?.[0] && put({ divYld: n(r[0].div_yld), ...(r[0].bse_code ? { bse: String(r[0].bse_code).trim() } : {}) }));
                get(`company_financials?ticker=eq.${enc}&select=stmt_type&limit=1`, true).then(r => r?.[0]?.stmt_type && put({ basis: r[0].stmt_type === "s" ? "Standalone" : "Consolidated" }));
                get(`bse_tickers?or=(nse_symbol.eq.${enc},ticker.eq.${enc})&select=bse_code&limit=1`, true).then(async r => {
                    const code = r?.[0]?.bse_code;
                    if (!code) return;
                    put({ bse: String(code) });
                    const w = await get(`bse_tickers?bse_code=eq.${encodeURIComponent(code)}&select=website&limit=1`, true);
                    if (w?.[0]?.website) put({ website: w[0].website });
                });
                get(`company_shareholding?ticker=eq.${enc}&select=quarterly&limit=1`, true).then(rows => {
                    if (!cancelled) setHolding(parseHolding(rows?.[0]?.quarterly));
                });
            } catch (e) {
                if (!cancelled) setError(e.message || "Unable to load dashboard.");
            } finally {
                if (!cancelled) setLoading(false);
            }
        })();
        return () => { cancelled = true; };
    }, [symbol]);

    // ── Derived financials (unchanged calculation block) ─────────
    const incAnn = useMemo(() => [...(fin?.incAnn || [])].sort((a, b) => String(a._period || "").localeCompare(String(b._period || ""))), [fin?.incAnn]);
    const bsAnn  = useMemo(() => [...(fin?.bsAnn  || [])].sort((a, b) => String(a._period || "").localeCompare(String(b._period || ""))), [fin?.bsAnn]);
    const cfAnn  = useMemo(() => [...(fin?.cfAnn  || [])].sort((a, b) => String(a._period || "").localeCompare(String(b._period || ""))), [fin?.cfAnn]);
    const incQtr = useMemo(() => [...(fin?.incQtr || [])].sort((a, b) => String(b._period || "").localeCompare(String(a._period || ""))), [fin?.incQtr]);
    const bsQtr  = useMemo(() => [...(fin?.bsQtr  || [])].sort((a, b) => String(b._period || "").localeCompare(String(a._period || ""))), [fin?.bsQtr]);

    const sharedTtm = useMemo(() => {
        const q = incQtr.slice(0, 4);
        if (!q.length) return null;
        const out = {};
        ["Revenue","COGS","GrossProfit","EBIT","Depreciation","InterestExpense","PBT","Tax","NetIncome"].forEach(k => {
            const vals = q.map(r => r[k]).filter(v => v != null && !isNaN(Number(v)));
            out[k] = vals.length ? vals.reduce((a, b) => a + Number(b), 0) : null;
        });
        out.EBITDA = ebitdaOf(out);
        out.EPS = q.map(r => r.EPS).filter(v => v != null && !isNaN(Number(v))).reduce((a, b) => a + Number(b), 0) || null;
        return out;
    }, [incQtr]);

    // All ratio/row computations below only re-run when the underlying
    // financial data changes (incAnn/bsAnn/cfAnn/bsQtr/sharedTtm/raw) —
    // not on every render (e.g. switching analytics tabs or resizing the
    // window no longer re-triggers this whole block).
    const derived = useMemo(() => {
        // O(1) year lookups instead of re-scanning bsAnn/cfAnn/incAnn with
        // .find() inside every row .map() below.
        const bsByYear = new Map(bsAnn.map(b => [b._period ? b._period.slice(0, 4) : null, b]));
        const cfByYear = new Map(cfAnn.map(c => [c._period ? c._period.slice(0, 4) : null, c]));
        const incByYear = new Map(incAnn.map(r => [r._period ? r._period.slice(0, 4) : null, r]));
        const getBs = period => period ? bsByYear.get(period.slice(0, 4)) || null : null;
        const getCf = period => period ? cfByYear.get(period.slice(0, 4)) || null : null;
        const getInc = period => period ? incByYear.get(period.slice(0, 4)) || null : null;
        const latestQtrWith = key => bsQtr.find(b => b[key] != null && Number(b[key]) !== 0) || bsQtr.find(b => b[key] != null) || null;

        const marginSeries = {
            gpm:    [...incAnn.map(r => pct(r.GrossProfit, r.Revenue)).filter(v => v != null),   raw?.gpm           ?? pct(sharedTtm?.GrossProfit, sharedTtm?.Revenue)],
            ebitda: [...incAnn.map(r => pct(ebitdaOf(r), r.Revenue)).filter(v => v != null),     raw?.ebitda_margin ?? pct(ebitdaOf(sharedTtm), sharedTtm?.Revenue)],
            ebit:   [...incAnn.map(r => pct(r.EBIT, r.Revenue)).filter(v => v != null),          raw?.ebit_margin   ?? pct(sharedTtm?.EBIT, sharedTtm?.Revenue)],
            pat:    [...incAnn.map(r => pct(r.NetIncome, r.Revenue)).filter(v => v != null),      raw?.pat_margin    ?? pct(sharedTtm?.NetIncome, sharedTtm?.Revenue)],
        };

        const ttmBs = latestQtrWith("TotalAssets");
        const ttmNpm = ratio(sharedTtm?.NetIncome, sharedTtm?.Revenue, 6);
        const ttmAssetTurns = ratio(sharedTtm?.Revenue, ttmBs?.TotalAssets, 6);
        const ttmFinLev = ratio(ttmBs?.TotalAssets, ttmBs?.StockholderEquity ?? ttmBs?.TotalEquity, 6);
        const ttmCurrentRatio = ratio(latestQtrWith("TotalCurrentAssets")?.TotalCurrentAssets, latestQtrWith("TotalCurrentLiab")?.TotalCurrentLiab);
        const ttmQuickRatio = (() => {
            const ca = latestQtrWith("TotalCurrentAssets")?.TotalCurrentAssets;
            const cl = latestQtrWith("TotalCurrentLiab")?.TotalCurrentLiab;
            const inv = latestQtrWith("Inventories")?.Inventories ?? 0;
            return n(ca) != null && n(cl) != null && Number(cl) !== 0 ? Number(((Number(ca) - Number(inv)) / Number(cl)).toFixed(2)) : null;
        })();
        const ttmInvTurn = ratio(sharedTtm?.COGS, latestQtrWith("Inventories")?.Inventories);
        const ttmCcc = (() => {
            const rec = latestQtrWith("TradeReceivables")?.TradeReceivables ?? latestQtrWith("AccountsReceivable-TradeNet")?.["AccountsReceivable-TradeNet"] ?? null;
            const inv = latestQtrWith("Inventories")?.Inventories ?? null;
            const pay = latestQtrWith("TradePayables")?.TradePayables ?? null;
            const debtor    = sharedTtm?.Revenue && rec != null ? (365 * Number(rec)) / Number(sharedTtm.Revenue) : null;
            const inventory = sharedTtm?.COGS    && inv != null ? (365 * Number(inv)) / Number(sharedTtm.COGS)   : null;
            const payable   = sharedTtm?.COGS    && pay != null ? (365 * Number(pay)) / Number(sharedTtm.COGS)   : null;
            return debtor != null && inventory != null && payable != null ? Number((debtor + inventory - payable).toFixed(1)) : raw?.ccc ?? null;
        })();
        const latestAnnual = incAnn[incAnn.length - 1];
        const latestReceivables = (() => {
            const q = latestQtrWith("TradeReceivables") || latestQtrWith("AccountsReceivable-TradeNet");
            if (q) return q.TradeReceivables ?? q["AccountsReceivable-TradeNet"] ?? null;
            const a = [...bsAnn].reverse().find(b =>
                (b.TradeReceivables != null && Number(b.TradeReceivables) !== 0) ||
                (b["AccountsReceivable-TradeNet"] != null && Number(b["AccountsReceivable-TradeNet"]) !== 0)
            );
            return a ? (a.TradeReceivables ?? a["AccountsReceivable-TradeNet"] ?? null) : null;
        })();
        const latestInventory = (() => {
            const q = latestQtrWith("Inventories");
            if (q) return q.Inventories ?? null;
            const a = [...bsAnn].reverse().find(b => b.Inventories != null && Number(b.Inventories) !== 0);
            return a?.Inventories ?? null;
        })();
        const ttmDepSales = pct(sharedTtm?.Depreciation, sharedTtm?.Revenue);
        const ttmRecSales = pct(latestReceivables, sharedTtm?.Revenue);
        const ttmInvSales = pct(latestInventory, sharedTtm?.Revenue);

        const calcCapitalEmployed = bs => {
            if (!bs) return null;
            const equity = bs.TotalEquity ?? bs.StockholderEquity ?? null;
            const debt = bs.TotalDebt ?? ((bs.BorrowingsCurrent ?? 0) + (bs.LongTermDebt ?? 0));
            const cash = bs.CashAndShortTerm ?? bs.Cash ?? 0;
            const ltInv = bs.LongTermInvestments ?? 0;
            if (equity == null) return null;
            return Number(equity) + Number(debt) - Number(cash) - Number(ltInv);
        };
        const latestPayables = latestQtrWith("TradePayables")?.TradePayables ?? null;
        const latestCf = cfAnn.at(-1);
        const returnBreakdownRows = incAnn.map(r => {
            const bs = getBs(r._period);
            const ce = calcCapitalEmployed(bs);
            const npm = ratio(r.NetIncome, r.Revenue, 6);
            const assetTurns = ratio(r.Revenue, bs?.TotalAssets, 6);
            const finLev = ratio(bs?.TotalAssets, bs?.StockholderEquity ?? bs?.TotalEquity, 6);
            const ebitMargin = ratio(r.EBIT, r.Revenue, 6);
            const ceTurnover = ratio(r.Revenue, ce, 6);
            return {
                roa: npm != null && assetTurns != null ? Number((npm * assetTurns * 100).toFixed(2)) : null,
                roe: npm != null && assetTurns != null && finLev != null ? Number((npm * assetTurns * finLev * 100).toFixed(2)) : null,
                roce: ebitMargin != null && ceTurnover != null ? Number((ebitMargin * ceTurnover * 100).toFixed(2)) : null,
                npm: npm != null ? Number((npm * 100).toFixed(2)) : null,
                assetTurns: assetTurns != null ? Number(assetTurns.toFixed(2)) : null,
                finLev: finLev != null ? Number(finLev.toFixed(2)) : null,
                ebitMargin: ebitMargin != null ? Number((ebitMargin * 100).toFixed(2)) : null,
                ceTurnover: ceTurnover != null ? Number(ceTurnover.toFixed(2)) : null,
            };
        });
        const ttmCapitalEmployed = calcCapitalEmployed(latestQtrWith("TotalEquity") || latestQtrWith("StockholderEquity"));
        const ttmNpmPct = pct(sharedTtm?.NetIncome, sharedTtm?.Revenue);
        const ttmEbitMarginPct = pct(sharedTtm?.EBIT, sharedTtm?.Revenue);
        const ttmFinLevRatio = ratio(ttmBs?.TotalAssets, ttmBs?.StockholderEquity ?? ttmBs?.TotalEquity);
        const ttmCeTurnover = ratio(sharedTtm?.Revenue, ttmCapitalEmployed);
        const leverageRows = bsAnn.map(r => {
            const eq = r.TotalEquity ?? r.StockholderEquity ?? null;
            const ltDebt = r.LongTermDebt ?? 0;
            const stDebt = r.BorrowingsCurrent ?? 0;
            const inc = getInc(r._period);
            return {
                debtEq: ratio(ltDebt + stDebt, eq),
                ltDebtEq: ratio(ltDebt, eq),
                stDebtEq: ratio(stDebt, eq),
                icr: ratio(Math.abs(Number(inc?.EBIT ?? 0)), Math.abs(Number(inc?.InterestExpense ?? 0))),
            };
        });
        const ttmLeverageBs = latestQtrWith("TotalEquity") || latestQtrWith("StockholderEquity");
        const ttmDebtEq = ratio((ttmLeverageBs?.LongTermDebt ?? 0) + (ttmLeverageBs?.BorrowingsCurrent ?? 0), ttmLeverageBs?.TotalEquity ?? ttmLeverageBs?.StockholderEquity);
        const ttmLtDebtEq = ratio(ttmLeverageBs?.LongTermDebt, ttmLeverageBs?.TotalEquity ?? ttmLeverageBs?.StockholderEquity);
        const ttmStDebtEq = ratio(ttmLeverageBs?.BorrowingsCurrent, ttmLeverageBs?.TotalEquity ?? ttmLeverageBs?.StockholderEquity);
        const turnoverRows = bsAnn.map(r => ({
            assetTurn: ratio(getInc(r._period)?.Revenue, r.TotalAssets),
            invTurn: ratio(getInc(r._period)?.COGS, r.Inventories),
        }));
        const growthRows = {
            sales: incAnn.slice(1).map((r, i) => growth(r.Revenue, incAnn[i].Revenue)).filter(v => v != null).concat(growth(sharedTtm?.Revenue, latestAnnual?.Revenue)),
            ebitda: incAnn.slice(1).map((r, i) => growth(ebitdaOf(r), ebitdaOf(incAnn[i]))).filter(v => v != null).concat(growth(ebitdaOf(sharedTtm), ebitdaOf(latestAnnual))),
            ebit: incAnn.slice(1).map((r, i) => growth(r.EBIT, incAnn[i].EBIT)).filter(v => v != null).concat(growth(sharedTtm?.EBIT, latestAnnual?.EBIT)),
            pat: incAnn.slice(1).map((r, i) => growth(r.NetIncome, incAnn[i].NetIncome)).filter(v => v != null).concat(growth(sharedTtm?.NetIncome, latestAnnual?.NetIncome)),
            eps: incAnn.slice(1).map((r, i) => growth(r.EPS, incAnn[i].EPS)).filter(v => v != null).concat(growth(sharedTtm?.EPS, latestAnnual?.EPS)),
        };
        const cashConversionRows = incAnn.map(r => {
            const bs = getBs(r._period);
            const rev = Number(r.Revenue ?? 0);
            const cogs = Number(r.COGS ?? 0);
            const rec = bs?.TradeReceivables ?? bs?.["AccountsReceivable-TradeNet"] ?? null;
            const inv = bs?.Inventories ?? null;
            const pay = bs?.TradePayables ?? null;
            const debtorDays = rev && rec != null ? Number(((365 * Number(rec)) / rev).toFixed(1)) : null;
            const inventoryDays = cogs && inv != null ? Number(((365 * Number(inv)) / cogs).toFixed(1)) : null;
            const payableDays = cogs && pay != null ? Number(((365 * Number(pay)) / cogs).toFixed(1)) : null;
            return {
                debtorDays,
                inventoryDays,
                payableDays,
                ccc: debtorDays != null && inventoryDays != null && payableDays != null ? Number((debtorDays + inventoryDays - payableDays).toFixed(1)) : null,
            };
        });
        const forensicRows = incAnn.map(r => {
            const cf = getCf(r._period);
            const bs = getBs(r._period);
            const rev = r.Revenue != null ? Number(r.Revenue) : null;
            const depr = r.Depreciation != null ? Number(r.Depreciation) : null;
            const cfo = cf?.OperatingCF != null ? Number(cf.OperatingCF) : null;
            const rec = bs?.TradeReceivables ?? bs?.["AccountsReceivable-TradeNet"] ?? null;
            const inv = bs?.Inventories ?? null;
            return {
                cfoPat: ratio(cfo, r.NetIncome),
                cfoEbitda: ratio(cfo, ebitdaOf(r)),
                depSales: pct(depr, rev),
                recSales: pct(rec, rev),
                invSales: pct(inv, rev),
            };
        });
        const ttmCfoPat = ratio(latestCf?.OperatingCF, sharedTtm?.NetIncome);
        const ttmCfoEbitda = ratio(latestCf?.OperatingCF, ebitdaOf(sharedTtm));
        const ttmDebtorDays = sharedTtm?.Revenue && latestReceivables != null ? Number(((365 * Number(latestReceivables)) / Number(sharedTtm.Revenue)).toFixed(1)) : null;
        const ttmInventoryDays = sharedTtm?.COGS && latestInventory != null ? Number(((365 * Number(latestInventory)) / Number(sharedTtm.COGS)).toFixed(1)) : null;
        const ttmPayableDays = sharedTtm?.COGS && latestPayables != null ? Number(((365 * Number(latestPayables)) / Number(sharedTtm.COGS)).toFixed(1)) : null;

        return {
            marginSeries, returnBreakdownRows, leverageRows, turnoverRows, growthRows, cashConversionRows, forensicRows,
            ttmBs, ttmNpm, ttmAssetTurns, ttmFinLev, ttmCurrentRatio, ttmQuickRatio, ttmInvTurn, ttmCcc, latestAnnual,
            latestReceivables, latestInventory, ttmDepSales, ttmRecSales, ttmInvSales,
            ttmCapitalEmployed, ttmNpmPct, ttmEbitMarginPct, ttmFinLevRatio, ttmCeTurnover,
            ttmLeverageBs, ttmDebtEq, ttmLtDebtEq, ttmStDebtEq,
            ttmCfoPat, ttmCfoEbitda, ttmDebtorDays, ttmInventoryDays, ttmPayableDays,
        };
    }, [incAnn, bsAnn, cfAnn, bsQtr, sharedTtm, raw]);

    const {
        marginSeries, returnBreakdownRows, leverageRows, turnoverRows, growthRows, cashConversionRows, forensicRows,
        ttmBs, ttmNpm, ttmAssetTurns, ttmFinLev, ttmCurrentRatio, ttmQuickRatio, ttmInvTurn, ttmCcc, latestAnnual,
        latestReceivables, latestInventory, ttmDepSales, ttmRecSales, ttmInvSales,
        ttmCapitalEmployed, ttmNpmPct, ttmEbitMarginPct, ttmFinLevRatio, ttmCeTurnover,
        ttmLeverageBs, ttmDebtEq, ttmLtDebtEq, ttmStDebtEq,
        ttmCfoPat, ttmCfoEbitda, ttmDebtorDays, ttmInventoryDays, ttmPayableDays,
    } = derived;

    // ── Ratio cards. Each series keeps its period labels (FY.. + TTM/Latest) and picks a chart that suits the metric:
    //    line = margin-type trends, bench = judged against a benchmark, diverge = growth, bars = discrete annual levels.
    const ser = (list, get, latest, latestLabel = "TTM") => {
        const series = [], labels = [];
        list.forEach(r => { const v = n(get(r)); if (v != null) { series.push(v); labels.push(fyLabel(r._period)); } });
        if (n(latest) != null) { series.push(n(latest)); labels.push(latestLabel); }
        return { series, labels };
    };
    const withInc = rows => rows.map((x, i) => ({ ...x, _period: incAnn[i]?._period }));
    const withBs = rows => rows.map((x, i) => ({ ...x, _period: bsAnn[i]?._period }));
    const RB = withInc(returnBreakdownRows), CCR = withInc(cashConversionRows), FR = withInc(forensicRows);
    const LV = withBs(leverageRows), TO = withBs(turnoverRows);
    const GR = incAnn.slice(1).map((r, i) => {
        const p = incAnn[i];
        return { _period: r._period, sales: growth(r.Revenue, p.Revenue), ebitda: growth(ebitdaOf(r), ebitdaOf(p)), ebit: growth(r.EBIT, p.EBIT), pat: growth(r.NetIncome, p.NetIncome), eps: growth(r.EPS, p.EPS) };
    });
    const ttmRoa = raw?.roa ?? (ttmNpm && ttmAssetTurns ? ttmNpm * ttmAssetTurns * 100 : null);
    const ttmRoe = raw?.roe ?? (ttmNpm && ttmAssetTurns && ttmFinLev ? ttmNpm * ttmAssetTurns * ttmFinLev * 100 : null);
    const ttmRoce = raw?.roce ?? (ttmEbitMarginPct != null && ttmCeTurnover != null ? (ttmEbitMarginPct / 100) * ttmCeTurnover * 100 : null);
    const quickOf = r => (r.TotalCurrentAssets && r.TotalCurrentLiab ? (Number(r.TotalCurrentAssets) - Number(r.Inventories ?? 0)) / Number(r.TotalCurrentLiab) : null);

    const marginCards = [
        { title: "Gross Margin", subtitle: "Gross Profit / Revenue", value: fmt(raw?.gpm ?? marginSeries.gpm.at(-1), "pct"), color: C.green, chart: "line",
            ...ser(incAnn, r => pct(r.GrossProfit, r.Revenue), raw?.gpm ?? pct(sharedTtm?.GrossProfit, sharedTtm?.Revenue)) },
        { title: "EBITDA Margin", subtitle: "EBITDA / Revenue", value: fmt(raw?.ebitda_margin ?? marginSeries.ebitda.at(-1), "pct"), color: C.blue, chart: "line",
            ...ser(incAnn, r => pct(ebitdaOf(r), r.Revenue), raw?.ebitda_margin ?? pct(ebitdaOf(sharedTtm), sharedTtm?.Revenue)) },
        { title: "EBIT Margin", subtitle: "EBIT / Revenue", value: fmt(raw?.ebit_margin ?? marginSeries.ebit.at(-1), "pct"), color: C.amber, chart: "line",
            ...ser(incAnn, r => pct(r.EBIT, r.Revenue), raw?.ebit_margin ?? pct(sharedTtm?.EBIT, sharedTtm?.Revenue)) },
        { title: "PAT Margin", subtitle: "Net Income / Revenue", value: fmt(raw?.pat_margin ?? marginSeries.pat.at(-1), "pct"), color: C.rose, chart: "line",
            ...ser(incAnn, r => pct(r.NetIncome, r.Revenue), raw?.pat_margin ?? pct(sharedTtm?.NetIncome, sharedTtm?.Revenue)) },
    ];
    const premiumTabs = [
        {
            id: "margin", title: "Margin Ratios", shortTitle: "Margin Ratios",
            subtitle: "How much of each rupee of sales is kept at each level of the P&L. Lines show the trend across years.",
            cards: marginCards,
        },
        {
            id: "return", title: "Return Ratios", shortTitle: "Return Ratios",
            subtitle: "DuPont breakdown. Returns are judged against a benchmark (bars turn green above it); the drivers show why returns moved.",
            cards: [
                { title: "Du-Pont RoA", subtitle: "NPM x Asset Turns", value: fmt(ttmRoa, "pct"), color: C.green, chart: "bench", ref: 5, ...ser(RB, r => r.roa, ttmRoa) },
                { title: "NPM", subtitle: "Net Profit Margin", value: fmt(ttmNpmPct, "pct"), color: C.blue, chart: "line", ...ser(RB, r => r.npm, ttmNpmPct) },
                { title: "Asset Turns", subtitle: "Revenue / assets", value: fmt(raw?.asset_turnover ?? ttmAssetTurns, "x"), color: C.indigo, chart: "bars", ...ser(RB, r => r.assetTurns, raw?.asset_turnover ?? ttmAssetTurns) },
                { title: "Du-Pont RoE", subtitle: "NPM x turns x leverage", value: fmt(ttmRoe, "pct"), color: C.purple, chart: "bench", ref: 15, refOk: 10, ...ser(RB, r => r.roe, ttmRoe) },
                { title: "Financial Leverage", subtitle: "Assets / equity", value: fmt(ttmFinLevRatio, "x"), color: C.rose, chart: "bars", ...ser(RB, r => r.finLev, ttmFinLevRatio) },
                { title: "Du-Pont ROCE", subtitle: "EBIT margin x CE turnover", value: fmt(ttmRoce, "pct"), color: C.cyan, chart: "bench", ref: 15, refOk: 10, ...ser(RB, r => r.roce, ttmRoce) },
                { title: "EBIT Margin", subtitle: "EBIT / revenue", value: fmt(ttmEbitMarginPct, "pct"), color: C.amber, chart: "line", ...ser(RB, r => r.ebitMargin, ttmEbitMarginPct) },
                { title: "CE Turnover", subtitle: "Revenue / capital employed", value: fmt(ttmCeTurnover, "x"), color: C.green, chart: "bars", ...ser(RB, r => r.ceTurnover, ttmCeTurnover) },
            ],
        },
        {
            id: "liquidity", title: "Liquidity Ratios", shortTitle: "Liquidity Ratios",
            subtitle: "Short-term balance-sheet strength. Bars are green above 1.0x, when current assets cover current liabilities.",
            cards: [
                { title: "Current Ratio", subtitle: "Current assets / liabilities", value: fmt(ttmCurrentRatio, "x"), color: C.blue, chart: "bench", ref: 1, refOk: 0.8,
                    ...ser(bsAnn, r => ratio(r.TotalCurrentAssets, r.TotalCurrentLiab), ttmCurrentRatio, "Latest") },
                { title: "Quick Ratio", subtitle: "(CA - Inventory) / CL", value: fmt(ttmQuickRatio, "x"), color: C.green, chart: "bench", ref: 1, refOk: 0.7,
                    ...ser(bsAnn, quickOf, ttmQuickRatio, "Latest") },
            ],
        },
        {
            id: "leverage", title: "Leverage Ratios", shortTitle: "Leverage Ratios",
            subtitle: "Debt profile and solvency. Debt bars turn red above the benchmark; interest cover turns green above 3x.",
            cards: [
                { title: "Debt / Equity", subtitle: "Total debt / equity", value: fmt(raw?.debt_eq ?? ttmDebtEq, "x"), color: C.rose, chart: "bench", ref: 1, refOk: 1.5,
                    ...ser(LV, r => r.debtEq, raw?.debt_eq ?? ttmDebtEq, "Latest") },
                { title: "LT Debt / Equity", subtitle: "Long-term debt / equity", value: fmt(ttmLtDebtEq, "x"), color: C.amber, chart: "bars", ...ser(LV, r => r.ltDebtEq, ttmLtDebtEq, "Latest") },
                { title: "ST Debt / Equity", subtitle: "Short-term debt / equity", value: fmt(ttmStDebtEq, "x"), color: C.indigo, chart: "bars", ...ser(LV, r => r.stDebtEq, ttmStDebtEq, "Latest") },
                { title: "Interest Coverage", subtitle: "EBIT / interest", value: fmt(raw?.icr, "x"), color: C.green, chart: "bench", ref: 3, refOk: 1.5, ...ser(LV, r => r.icr, raw?.icr) },
            ],
        },
        {
            id: "turnover", title: "Turnover Ratios", shortTitle: "Turnover Ratios",
            subtitle: "How hard the asset base works. Each bar is one financial year; the outlined bar is the latest reading.",
            cards: [
                { title: "Asset Turnover", subtitle: "Revenue / total assets", value: fmt(raw?.asset_turnover ?? ttmAssetTurns, "x"), color: C.blue, chart: "bars",
                    ...ser(TO, r => r.assetTurn, raw?.asset_turnover ?? ttmAssetTurns) },
                { title: "Inventory Turnover", subtitle: "COGS / inventory", value: fmt(raw?.inv_turnover ?? ttmInvTurn, "x"), color: C.green, chart: "bars",
                    ...ser(TO, r => r.invTurn, raw?.inv_turnover ?? ttmInvTurn) },
            ],
        },
        {
            id: "growth", title: "Growth Ratios", shortTitle: "Growth Ratios",
            subtitle: "Year-on-year growth. Bars rise green when the line item grew and drop red when it shrank.",
            cards: [
                { title: "Sales Growth", subtitle: "Revenue growth", value: fmt(growth(sharedTtm?.Revenue, latestAnnual?.Revenue), "pct", 1), color: C.green, chart: "diverge",
                    ...ser(GR, r => r.sales, growth(sharedTtm?.Revenue, latestAnnual?.Revenue)) },
                { title: "EBITDA Growth", subtitle: "EBITDA growth", value: fmt(growth(ebitdaOf(sharedTtm), ebitdaOf(latestAnnual)), "pct", 1), color: C.blue, chart: "diverge",
                    ...ser(GR, r => r.ebitda, growth(ebitdaOf(sharedTtm), ebitdaOf(latestAnnual))) },
                { title: "EBIT Growth", subtitle: "EBIT growth", value: fmt(growth(sharedTtm?.EBIT, latestAnnual?.EBIT), "pct", 1), color: C.amber, chart: "diverge",
                    ...ser(GR, r => r.ebit, growth(sharedTtm?.EBIT, latestAnnual?.EBIT)) },
                { title: "PAT Growth", subtitle: "Net income growth", value: fmt(growth(sharedTtm?.NetIncome, latestAnnual?.NetIncome), "pct", 1), color: C.rose, chart: "diverge",
                    ...ser(GR, r => r.pat, growth(sharedTtm?.NetIncome, latestAnnual?.NetIncome)) },
                { title: "EPS Growth", subtitle: "EPS growth", value: fmt(growth(sharedTtm?.EPS, latestAnnual?.EPS), "pct", 1), color: C.indigo, chart: "diverge",
                    ...ser(GR, r => r.eps, growth(sharedTtm?.EPS, latestAnnual?.EPS)) },
            ],
        },
        {
            id: "cash_conversion", title: "Cash Conversion", shortTitle: "Cash Conversion",
            subtitle: "Working-capital cycle in days. Fewer debtor and inventory days, and a shorter cycle, free up cash.",
            cards: [
                { title: "Debtor Days", subtitle: "365 x receivables / sales", value: fmt(ttmDebtorDays, "days"), color: C.cyan, chart: "bars", ...ser(CCR, r => r.debtorDays, ttmDebtorDays) },
                { title: "Inventory Days", subtitle: "365 x inventory / COGS", value: fmt(ttmInventoryDays, "days"), color: C.blue, chart: "bars", ...ser(CCR, r => r.inventoryDays, ttmInventoryDays) },
                { title: "Payable Days", subtitle: "365 x payables / COGS", value: fmt(ttmPayableDays, "days"), color: C.amber, chart: "bars", ...ser(CCR, r => r.payableDays, ttmPayableDays) },
                { title: "Cash Conversion Cycle", subtitle: "Debtor + inventory - payable", value: fmt(ttmCcc, "days"), color: C.rose, chart: "bars", ...ser(CCR, r => r.ccc, ttmCcc) },
            ],
        },
        {
            id: "forensic", title: "Forensic Check", shortTitle: "Forensic Check",
            subtitle: "Is profit turning into cash? Cash ratios are judged against a benchmark; the % lines flag creeping receivables, inventory or depreciation.",
            cards: [
                { title: "CFO / PAT", subtitle: "Cash flow from ops / PAT", value: fmt(ttmCfoPat ?? raw?.cfo_pat, "x"), color: C.green, chart: "bench", ref: 1, refOk: 0.7,
                    ...ser(FR, r => r.cfoPat, ttmCfoPat ?? raw?.cfo_pat) },
                { title: "CFO / EBITDA", subtitle: "Cash flow from ops / EBITDA", value: fmt(ttmCfoEbitda, "x"), color: C.blue, chart: "bench", ref: 0.7, refOk: 0.5,
                    ...ser(FR, r => r.cfoEbitda, ttmCfoEbitda) },
                { title: "Dep / Sales", subtitle: "Depreciation / sales", value: fmt(ttmDepSales, "pct"), color: C.amber, chart: "line", ...ser(FR, r => r.depSales, ttmDepSales) },
                { title: "Receivables / Sales", subtitle: "Trade receivables / sales", value: fmt(ttmRecSales, "pct"), color: C.cyan, chart: "line", ...ser(FR, r => r.recSales, ttmRecSales, "Latest") },
                { title: "Inventory / Sales", subtitle: "Inventory / sales", value: fmt(ttmInvSales, "pct"), color: C.indigo, chart: "line", ...ser(FR, r => r.invSales, ttmInvSales, "Latest") },
            ],
        },
    ];

    // ═════════════════════════════════════════════════════════════
    //  INSIGHT ENGINE — turns the raw numbers into a first-look read
    // ═════════════════════════════════════════════════════════════

    // Price action: day move, returns, 52-week range, trend vs moving averages
    const price = useMemo(() => {
        const cl = tech?.closes || [];
        const cur = n(raw?.current_price) ?? cl.at(-1)?.close ?? null;
        if (cur == null) return null;
        const last = cl.at(-1), prev = cl.at(-2);
        const iso = days => { const d = new Date(); d.setDate(d.getDate() - days); return d.toISOString().slice(0, 10); };
        const since = days => cl.find(r => r.date >= iso(days));
        const yr = cl.filter(r => r.date >= iso(365));
        const hi = yr.length ? Math.max(cur, ...yr.map(r => r.close)) : null;
        const lo = yr.length ? Math.min(cur, ...yr.map(r => r.close)) : null;
        const ind = tech?.ind;
        const s50 = n(ind?.sma50), s200 = n(ind?.sma200);
        return {
            cur, hasHistory: cl.length > 20,
            dayChg: last && prev ? growth(last.close, prev.close, 2) : null,
            ret3m: since(91) ? growth(cur, since(91).close) : null,
            ret6m: since(182) ? growth(cur, since(182).close) : null,
            ret1y: yr.length > 150 ? growth(cur, yr[0].close) : null,
            hi, lo, pos: hi != null && hi > lo ? (cur - lo) / (hi - lo) : null,
            fromHigh: hi ? growth(cur, hi) : null,
            vs200: s200 ? growth(cur, s200) : null,
            above200: s200 ? cur > s200 : null,
            golden: s50 && s200 ? s50 > s200 : null,
            series: yr.map(r => r.close), labels: yr.map(r => r.date),
        };
    }, [raw, tech]);

    // ═════════════════════════════════════════════════════════════
    //  TECHNICAL ENGINE — indicators, trend template, scorecard, signals
    //  (`T` is the theme prop, so snapshot data lives in `ti`)
    // ═════════════════════════════════════════════════════════════
    const ti = useMemo(() => techFromSnapshot(tech?.snap, tech?.rows), [tech]);

    // Last ~12 months of price + moving averages for the chart
    const maChart = useMemo(() => {
        if (!ti) return null;
        const cnt = Math.min(ti.cl.length, 252), s = ti.cl.length - cnt;
        if (cnt < 20) return null;
        return {
            labels: ti.dates.slice(s), price: ti.cl.slice(s), s50: ti.s50.slice(s), s200: ti.s200.slice(s),
            crosses: ti.crosses.filter(c => c.i >= s).map(c => ({ ...c, i: c.i - s })),
        };
    }, [ti]);

    const techInsight = useMemo(() => buildTechInsight(ti, ta, foot), [ti, ta, foot]);

    // Shareholding: latest mix + change over up to 4 quarters
    const own = useMemo(() => {
        const rows = holding && holding.length ? holding : null;
        const latest = rows ? rows[rows.length - 1] : null;
        const promoter = latest?.promoter ?? n(raw?.promoter_pct);
        const fii = latest?.fii ?? n(raw?.fii_pct);
        const dii = latest?.dii ?? n(raw?.dii_pct);
        if (promoter == null && fii == null && dii == null) return null;
        const other = Math.max(0, 100 - ((promoter || 0) + (fii || 0) + (dii || 0)));
        let delta = null, window = null;
        if (rows && rows.length >= 2) {
            const bi = Math.max(0, rows.length - 5), base = rows[bi], q = rows.length - 1 - bi;
            const d = (a, b) => (a != null && b != null ? a - b : null);
            const baseOther = Math.max(0, 100 - ((base.promoter || 0) + (base.fii || 0) + (base.dii || 0)));
            delta = { promoter: d(latest.promoter, base.promoter), fii: d(latest.fii, base.fii), dii: d(latest.dii, base.dii), other: other - baseOther };
            window = q === 4 ? "vs 4 quarters ago" : `vs ${q} quarter${q > 1 ? "s" : ""} ago`;
        }
        return { promoter, fii, dii, other, delta, window, asOf: latest?.date || "--" };
    }, [holding, raw]);

    // Latest reported quarter vs same quarter last year
    const quarter = useMemo(() => {
        const q0 = incQtr[0];
        if (!q0?._period) return null;
        const yy = Number(String(q0._period).slice(0, 4)), mm = String(q0._period).slice(5, 7);
        const py = incQtr.find(r => r._period && String(r._period).slice(5, 7) === mm && Number(String(r._period).slice(0, 4)) === yy - 1);
        return {
            label: monthYear(q0._period), prevLabel: py ? monthYear(py._period) : null,
            rev: toCr(q0.Revenue), pat: toCr(q0.NetIncome),
            revYoy: py ? growth(q0.Revenue, py.Revenue) : null,
            patYoy: py ? growth(q0.NetIncome, py.NetIncome) : null,
            ebitdaM: pct(ebitdaOf(q0), q0.Revenue), ebitdaMPrev: py ? pct(ebitdaOf(py), py.Revenue) : null,
            patM: pct(q0.NetIncome, q0.Revenue), patMPrev: py ? pct(py.NetIncome, py.Revenue) : null,
        };
    }, [incQtr]);

    // Chart series (last 5 annual periods)
    const trend = useMemo(() => {
        const I = incAnn.slice(-5);
        const labels = I.map(r => monthYear(r._period));
        const k = Math.min(3, incAnn.length - 1), L = incAnn.length - 1;
        const revAll = incAnn.map(r => toCr(r.Revenue)), patAll = incAnn.map(r => toCr(r.NetIncome));
        const ebitdaM = incAnn.map(r => pct(ebitdaOf(r), r.Revenue));
        const patM = incAnn.map(r => pct(r.NetIncome, r.Revenue));
        const gpm = incAnn.map(r => pct(r.GrossProfit, r.Revenue));
        const mk = Math.min(2, incAnn.length - 1);
        const C5 = cfAnn.slice(-5);
        const patFor = c => { const y = String(c._period || "").slice(0, 4); const r = incAnn.find(x => String(x._period || "").slice(0, 4) === y); return r ? toCr(r.NetIncome) : null; };
        const cfo = C5.map(c => toCr(c.OperatingCF)), cpat = C5.map(patFor);
        const cfoPatPairs = cfo.map((v, i) => (v != null && cpat[i] != null && cpat[i] > 0 ? v / cpat[i] : null)).filter(v => v != null);
        return {
            labels, k,
            rev: I.map(r => toCr(r.Revenue)), pat: I.map(r => toCr(r.NetIncome)),
            revCagr: k >= 1 ? cagr(revAll[L - k], revAll[L], k) : null,
            patCagr: k >= 1 ? cagr(patAll[L - k], patAll[L], k) : null,
            mLabels: labels,
            ebitdaM: ebitdaM.slice(-5), patM: patM.slice(-5), gpm: gpm.slice(-5),
            ebitdaDelta: mk >= 1 && ebitdaM[L] != null && ebitdaM[L - mk] != null ? ebitdaM[L] - ebitdaM[L - mk] : null, mk,
            cfLabels: C5.map(c => monthYear(c._period)), cfo, fcf: C5.map(c => toCr(c.FreeCF)), cpat,
            cfoPatAvg: cfoPatPairs.length ? avg(cfoPatPairs) : null, cfN: cfoPatPairs.length,
        };
    }, [incAnn, cfAnn]);

    // Fundamental scorecard + rule-based signals
    const insight = useMemo(() => {
        if (!raw) return null;
        const L = incAnn.length - 1;
        const last3Cfo = forensicRows.slice(-3).map(r => r.cfoPat).filter(v => v != null);
        const m = {
            roce: n(raw.roce) ?? returnBreakdownRows.at(-1)?.roce ?? null,
            roe: n(raw.roe) ?? returnBreakdownRows.at(-1)?.roe ?? null,
            avgRoe5: n(raw.avg_roe_5y),
            patMargin: n(raw.pat_margin) ?? pct(sharedTtm?.NetIncome, sharedTtm?.Revenue),
            debtEq: n(raw.debt_eq) ?? ttmDebtEq,
            icr: n(raw.icr),
            currentRatio: ttmCurrentRatio,
            cfoPat: last3Cfo.length ? avg(last3Cfo) : (ttmCfoPat ?? n(raw.cfo_pat)), cfoPatYears: last3Cfo.length,
            cfoEbitda: ttmCfoEbitda,
            pe: n(raw.pe), peg: n(raw.peg), evEbitda: n(raw.ev_ebitda),
            revCagr: trend.revCagr, patCagr: trend.patCagr,
        };
        const vs = (v, a, b, c) => (v == null ? null : v <= 0 ? 0 : scoreBand(v, a, b, c)); // ≤0 multiple = no earnings → worst
        const pillars = [
            { key: "prof", label: "Profitability", w: 0.25, score: avg([scoreBand(m.roce, 8, 15, 25), scoreBand(m.roe, 8, 15, 22), scoreBand(m.patMargin, 3, 8, 15)]),
              drivers: [m.roce != null && `ROCE ${fmt(m.roce, "pct", 1)}`, m.roe != null && `ROE ${fmt(m.roe, "pct", 1)}`, m.patMargin != null && `PAT margin ${fmt(m.patMargin, "pct", 1)}`].filter(Boolean) },
            { key: "growth", label: "Growth", w: 0.25, score: avg([scoreBand(m.revCagr, 0, 10, 20), scoreBand(m.patCagr, 0, 12, 25)]),
              drivers: [m.revCagr != null && `Sales ${trend.k}Y CAGR ${fmt(m.revCagr, "pct", 1)}`, m.patCagr != null && `PAT ${trend.k}Y CAGR ${fmt(m.patCagr, "pct", 1)}`].filter(Boolean) },
            { key: "bal", label: "Balance sheet", w: 0.20, score: avg([scoreBand(m.debtEq, 1.5, 0.5, 0.1), scoreBand(m.icr, 1.5, 4, 10), scoreBand(m.currentRatio, 0.8, 1.2, 2)]),
              drivers: [m.debtEq != null && `D/E ${fmt(m.debtEq, "x")}`, m.icr != null && `Interest cover ${fmt(m.icr, "x", 1)}`, m.currentRatio != null && `Current ratio ${fmt(m.currentRatio, "x")}`].filter(Boolean) },
            { key: "cash", label: "Cash quality", w: 0.15, score: avg([scoreBand(m.cfoPat, 0.5, 0.9, 1.2), scoreBand(m.cfoEbitda, 0.4, 0.7, 1.0)]),
              drivers: [m.cfoPat != null && `CFO/PAT ${fmt(m.cfoPat, "x")}`, m.cfoEbitda != null && `CFO/EBITDA ${fmt(m.cfoEbitda, "x")}`].filter(Boolean) },
            { key: "val", label: "Valuation", w: 0.15, score: avg([vs(m.pe, 50, 25, 12), vs(m.peg, 2.5, 1.5, 0.8), vs(m.evEbitda, 30, 15, 8)]),
              drivers: [m.pe != null && `P/E ${fmt(m.pe, "x", 1)}`, m.peg != null && `PEG ${fmt(m.peg, "x")}`, m.evEbitda != null && `EV/EBITDA ${fmt(m.evEbitda, "x", 1)}`].filter(Boolean) },
        ];
        const avail = pillars.filter(p => p.score != null);
        const wSum = avail.reduce((a, p) => a + p.w, 0);
        const overall = wSum ? avail.reduce((a, p) => a + p.score * p.w, 0) / wSum : null;
        const oStatus = statusOf(overall);
        const verdict = overall == null ? "Not enough data"
            : overall >= 70 ? "Strong fundamentals" : overall >= 55 ? "Decent, with trade-offs" : overall >= 40 ? "Mixed picture" : "Weak fundamentals";

        // ── signals ──
        const sig = [];
        const add = (tone, w, tag, title, detail) => sig.push({ tone, w, tag, title, detail });
        const f1 = (v, d = 1) => Number(v).toFixed(d);

        if (m.roce != null) {
            if (m.roce >= 20) add("pos", 3 + (m.roce - 20) / 10, "High ROCE", `ROCE of ${f1(m.roce)}% — a high-return business`, "Earns well above the ~15% bar that usually marks efficient use of capital.");
            else if (m.roce >= 15) add("pos", 1.5, "Healthy ROCE", `ROCE of ${f1(m.roce)}% clears the 15% bar`, "Capital is being put to productive use.");
            else if (m.roce < 10) add("neg", 3 + (10 - m.roce) / 5, "Low ROCE", `ROCE of ${f1(m.roce)}% is below 10%`, "Returns on capital are thin, close to typical borrowing costs.");
        }
        if (m.avgRoe5 != null && m.avgRoe5 >= 15) add("pos", 1.6, "Consistent returns", `5-year average ROE is ${f1(m.avgRoe5)}%`, "Returns have held up over a full cycle, not just in the latest year.");
        if (m.debtEq != null) {
            if (m.debtEq <= 0.1) add("pos", 2.8, "Near debt-free", `Debt/Equity of ${f1(m.debtEq, 2)}x — almost no borrowings`, "Little financial risk from interest costs or refinancing.");
            else if (m.debtEq <= 0.4) add("pos", 1.8, "Low debt", `Debt/Equity of ${f1(m.debtEq, 2)}x — conservatively financed`, "Debt is small relative to shareholder funds.");
            else if (m.debtEq > 1) add("neg", 3.2, "High leverage", `Debt/Equity of ${f1(m.debtEq, 2)}x — more debt than equity`, "Profits are more sensitive to interest rates and slowdowns.");
            else if (m.debtEq > 0.7) add("neg", 1.6, "Elevated debt", `Debt/Equity of ${f1(m.debtEq, 2)}x is on the high side`, "Worth tracking whether it is falling or rising.");
        }
        if (m.icr != null) {
            if (m.icr >= 8) add("pos", 1.4, "Strong interest cover", `Interest cover of ${f1(m.icr)}x`, "Operating profit comfortably covers interest payments.");
            else if (m.icr < 3) add("neg", 3, "Thin interest cover", `Interest cover of only ${f1(m.icr)}x`, "A fall in operating profit could quickly strain debt servicing.");
        }
        const debtSeries = bsAnn.map(b => n(b.TotalDebt)).filter(v => v != null);
        if (debtSeries.length >= 3) {
            const d0 = debtSeries.at(-3), d1 = debtSeries.at(-1), eq = n(bsAnn.at(-1)?.TotalEquity) || 0;
            if (d1 > d0 * 2 && d1 - d0 > 0.05 * eq) add("neg", 2.2, "Debt climbing", `Total debt rose from ₹${compact(d0)} Cr to ₹${compact(d1)} Cr in 2 years`, "Borrowings are funding growth and capex. Watch whether profit and cash flow keep pace.");
        }
        if (m.cfoPat != null) {
            const yrs = m.cfoPatYears > 1 ? `averaged over the last ${m.cfoPatYears} years` : "in the latest year";
            if (m.cfoPat >= 0.9) add("pos", 2.5, "Cash-backed profits", `Operating cash flow is ${f1(m.cfoPat, 2)}x of net profit`, `Reported profit is turning into cash (${yrs}).`);
            else if (m.cfoPat < 0.7) add("neg", 3, "Weak cash conversion", `Operating cash flow is only ${f1(m.cfoPat, 2)}x of net profit`, `Profit isn't converting to cash (${yrs}). Check receivables and inventory.`);
        }
        const fcfLast = n(cfAnn.at(-1)?.FreeCF);
        if (fcfLast != null && fcfLast < 0) add("neg", 1.8, "Negative free cash flow", "Free cash flow was negative in the latest year", "Capex exceeded operating cash flow. This can be growth investment, but it has to be funded.");
        if (m.revCagr != null) {
            if (m.revCagr >= 15) add("pos", 2.6, "Fast growth", `Revenue compounding at ${f1(m.revCagr)}% a year (${trend.k}Y)`, "Top-line growth is well ahead of typical nominal GDP growth.");
            else if (m.revCagr >= 10) add("pos", 1.4, "Steady growth", `Revenue growing ${f1(m.revCagr)}% a year (${trend.k}Y)`, "Consistent double-digit expansion.");
            else if (m.revCagr < 0) add("neg", 3, "Shrinking revenue", `Revenue has declined ${f1(Math.abs(m.revCagr))}% a year (${trend.k}Y)`, "The business is getting smaller, not bigger.");
            else if (m.revCagr < 5) add("neg", 1.8, "Slow growth", `Revenue growing only ${f1(m.revCagr)}% a year (${trend.k}Y)`, "Growth is lagging inflation-plus levels.");
        }
        const patLast = incAnn[L]?.NetIncome;
        if (n(patLast) != null && Number(patLast) < 0) add("neg", 4, "Loss-making", "Net profit was negative in the latest financial year", "Earnings-based ratios (P/E, PEG, ROE) are not meaningful until profits turn positive.");
        else if (m.patCagr != null) {
            if (m.patCagr >= 20) add("pos", 2.2, "Profits compounding", `Net profit growing ${f1(m.patCagr)}% a year (${trend.k}Y)`, "Earnings are growing faster than sales, which usually means operating leverage.");
            else if (m.patCagr < 0) add("neg", 3, "Profits shrinking", `Net profit down ${f1(Math.abs(m.patCagr))}% a year (${trend.k}Y)`, "Earnings are moving the wrong way.");
        }
        if (trend.ebitdaDelta != null) {
            if (trend.ebitdaDelta >= 1.5) add("pos", 2, "Margins expanding", `EBITDA margin up ${f1(trend.ebitdaDelta)}pp over ${trend.mk}Y`, "The business is keeping more of each rupee of sales.");
            else if (trend.ebitdaDelta <= -2) add("neg", 2.5, "Margins squeezed", `EBITDA margin down ${f1(Math.abs(trend.ebitdaDelta))}pp over ${trend.mk}Y`, "Costs are growing faster than sales or pricing power is weakening.");
        }
        const cccArr = cashConversionRows.map(r => r.ccc).filter(v => v != null);
        if (cccArr.length >= 3) {
            const dC = cccArr.at(-1) - cccArr.at(-3);
            if (dC >= 15) add("neg", 2, "Working capital stretching", `Cash conversion cycle up ${f1(dC, 0)} days in 2 years`, "More cash is getting tied up in receivables and inventory.");
            else if (dC <= -15) add("pos", 1.2, "Tighter working capital", `Cash conversion cycle down ${f1(Math.abs(dC), 0)} days in 2 years`, "Cash is being released from the operating cycle.");
        }
        if (m.pe != null && m.pe > 0 && m.pe <= 15 && m.roce != null && m.roce >= 15) add("pos", 2.2, "Quality at a modest price", `P/E of ${f1(m.pe)}x for a ${f1(m.roce)}% ROCE business`, "A high return on capital that isn't priced as if it were exceptional.");
        else if ((m.pe != null && m.pe > 50) || (m.peg != null && m.peg > 2.5)) add("neg", 2.2, "Rich valuation", m.pe > 50 ? `P/E of ${f1(m.pe)}x is demanding` : `PEG of ${f1(m.peg, 2)} is high`, "The price already assumes years of strong growth. Little room for disappointment.");
        if (m.peg != null && m.peg > 0 && m.peg < 1) add("pos", 1.6, "Growth at a fair price", `PEG of ${f1(m.peg, 2)}`, "Price is low relative to the earnings growth rate.");
        if (quarter && quarter.revYoy != null && quarter.patYoy != null) {
            if (quarter.patYoy >= 20 && quarter.revYoy >= 8) add("pos", 2, "Strong latest quarter", `${quarter.label}: revenue ${sgn(quarter.revYoy)}, net profit ${sgn(quarter.patYoy)} YoY`, "Momentum is building in the most recent results.");
            else if (quarter.patYoy <= -15) add("neg", 2.4, "Weak latest quarter", `${quarter.label}: net profit ${sgn(quarter.patYoy)} YoY`, "Most recent results are weaker than the same quarter last year.");
            else if (quarter.revYoy <= -5) add("neg", 2, "Falling quarterly sales", `${quarter.label}: revenue ${sgn(quarter.revYoy)} YoY`, "Sales are contracting year-on-year.");
        }
        if (own) {
            if (own.promoter != null && own.promoter >= 50) add("pos", 1, "Promoter-backed", `Promoters hold ${f1(own.promoter)}%`, "A large owner-operator stake aligns management with shareholders.");
            if (own.delta?.promoter != null) {
                if (own.delta.promoter <= -2) add("neg", 2.6, "Promoters reducing stake", `Promoter holding down ${f1(Math.abs(own.delta.promoter))}pp ${own.window}`, "Insiders selling is worth understanding. Check for pledges or block deals.");
                else if (own.delta.promoter >= 1) add("pos", 1.6, "Promoters adding", `Promoter holding up ${f1(own.delta.promoter)}pp ${own.window}`, "Insiders increasing their stake is a vote of confidence.");
            }
            const inst = own.delta && own.delta.fii != null && own.delta.dii != null ? own.delta.fii + own.delta.dii : null;
            if (inst != null && inst >= 2) add("pos", 1.5, "Institutions accumulating", `FII + DII holding up ${f1(inst)}pp ${own.window}`, "Large institutions have been net buyers.");
            else if (inst != null && inst <= -2) add("neg", 1.5, "Institutions trimming", `FII + DII holding down ${f1(Math.abs(inst))}pp ${own.window}`, "Large institutions have been net sellers.");
        }
        if (price?.above200 != null) {
            if (price.above200) add("pos", 1, "Uptrend", `Trading ${f1(price.vs200)}% above its 200-day average`, "Price is in a long-term uptrend.");
            else add("neg", 1.5, "Below 200-day average", `Trading ${f1(Math.abs(price.vs200))}% below its 200-day average`, "Price is in a long-term downtrend. Fundamentals alone may not lift it.");
        }
        const strengths = sig.filter(s => s.tone === "pos").sort((a, b) => b.w - a.w);
        const watch = sig.filter(s => s.tone === "neg").sort((a, b) => b.w - a.w);

        const kpi = (label, value, sc, hint) => ({ label, value, status: statusOf(sc), hint });
        const kpis = [
            kpi("ROCE", fmt(m.roce, "pct", 1), scoreBand(m.roce, 8, 15, 25), "benchmark 15%"),
            kpi("ROE", fmt(m.roe, "pct", 1), scoreBand(m.roe, 8, 15, 22), "benchmark 15%"),
            kpi("P/E", fmt(m.pe, "x", 1), vs(m.pe, 50, 25, 12), "absolute, not sector-adjusted"),
            kpi("Debt / Equity", fmt(m.debtEq, "x"), scoreBand(m.debtEq, 1.5, 0.5, 0.1), "lower is safer"),
            kpi(`Sales CAGR ${trend.k || ""}Y`.replace("  ", " "), fmt(m.revCagr, "pct", 1), scoreBand(m.revCagr, 0, 10, 20), "annual growth"),
            kpi("CFO / PAT", fmt(m.cfoPat, "x"), scoreBand(m.cfoPat, 0.5, 0.9, 1.2), "cash backing of profit"),
        ];
        return { m, pillars, overall, oStatus, verdict, strengths, watch, kpis, vs };
    }, [raw, incAnn, cfAnn, bsAnn, forensicRows, returnBreakdownRows, cashConversionRows, sharedTtm, ttmDebtEq, ttmCurrentRatio, ttmCfoPat, ttmCfoEbitda, trend, quarter, own, price]);

    const activeGroup = premiumTabs.find(g => g.id.replace("_", "-") === sub) || premiumTabs[0];

    const valuation = useValuationHistory({ symbol: page === "valuation" ? String(symbol || "").trim().toUpperCase() : null, fin, raw });
    const holdings = useHoldingHistory(page === "ownership" ? String(symbol || "").trim().toUpperCase() : null);

    // ─── Page navigation ────────────────────────────────────────
    const nav = (p, s2 = null) => e => {
        // Leave modified clicks to the browser, so a page can be opened in a new tab
        if (e && (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button > 0)) return;
        if (e) e.preventDefault();
        if (onNavigate) onNavigate(p, s2);
    };
    const hrefOf = (p, s2) => stockPath(symbol, p, s2);
    // A new page starts at its top. If the masthead was already scrolled away it stays away.
    const shownPage = useRef(page);
    useLayoutEffect(() => {
        if (shownPage.current === page) return;
        shownPage.current = page;
        const root = rootRef.current, mast = mastRef.current;
        if (root && mast && root.scrollTop > mast.offsetHeight) root.scrollTop = mast.offsetHeight;
    }, [page]);
    useEffect(() => { if (rootRef.current) rootRef.current.scrollTop = 0; }, [symbol]);
    useEffect(() => {
        const root = rootRef.current, mast = mastRef.current;
        if (loading || !root || !mast || typeof IntersectionObserver === "undefined") return undefined;
        const io = new IntersectionObserver(es => setStuck(!es[es.length - 1].isIntersecting), { root });
        io.observe(mast);
        return () => io.disconnect();
    }, [loading, symbol]);
    // Keep the active tab in view when the tab strip scrolls sideways
    useEffect(() => {
        const bar = tabsRef.current, on = bar && bar.querySelector('[aria-current="page"]');
        if (on) bar.scrollLeft = on.offsetLeft - (bar.clientWidth - on.offsetWidth) / 2;
    }, [page, loading, stuck]);

    // ─── Styles shared by every return path ─────────────────────
    const css = `
        .ptd-root *, .ptd-root *::before, .ptd-root *::after { box-sizing: border-box; }
        .ptd-root button { outline: none; font-family: inherit; }
        .ptd-root button:focus-visible { box-shadow: 0 0 0 3px ${D.ring}; }
        .ptd-root ::-webkit-scrollbar { height: 8px; width: 8px; }
        .ptd-root ::-webkit-scrollbar-thumb { background: ${withAlpha(D.muted, 0.30)}; border-radius: 999px; }
        .ptd-root ::-webkit-scrollbar-track { background: transparent; }
        .ptd-hero-lower { display: grid; grid-template-columns: minmax(0, 1.05fr) minmax(0, 1fr); gap: 14px; }
        .ptd-hero-lower.single { grid-template-columns: minmax(0, 1fr); }
        .ptd-kpis { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
        .ptd-kpis.wide { grid-template-columns: repeat(6, minmax(0, 1fr)); }
        .ptd-more { display: inline-flex; align-items: center; gap: 5px; border: none; background: none; padding: 4px 0; cursor: pointer; font-size: 13px; font-weight: 600; text-align: left; border-radius: 6px; }
        .ptd-fold { width: 100%; display: flex; align-items: center; justify-content: space-between; gap: 20px; padding: 14px clamp(16px, 1.6vw, 20px); border: 1px solid ${D.border}; border-radius: 16px; background: ${D.card}; color: ${D.subtext}; cursor: pointer; text-align: left; transition: background .15s; }
        .ptd-fold:hover { background: ${D.hover}; }
        .ptd-facts { display: grid; grid-template-columns: repeat(var(--n, 4), minmax(0, 1fr)); gap: 14px 28px; margin: 16px 0 0; padding-top: 14px; border-top: 1px solid ${D.border}; }
        .ptd-facts .wide { grid-column: span 2; }
        .ptd-clamp { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
        .ptd-reader { display: grid; grid-template-columns: 200px minmax(0, 1fr); gap: 32px; padding: 20px clamp(16px, 1.6vw, 20px) 24px; animation: ptdReveal .28s ease both; }
        .ptd-rtabs { display: flex; gap: 28px; overflow-x: auto; scrollbar-width: none; padding: 0 clamp(16px, 1.6vw, 20px); border-top: 1px solid ${D.border}; border-bottom: 1px solid ${D.border}; }
        .ptd-rtabs::-webkit-scrollbar, .ptd-rindex::-webkit-scrollbar { display: none; }
        .ptd-rtabs button { border: none; background: none; cursor: pointer; padding: 13px 0 11px; font-size: 13px; font-weight: 500; color: ${D.subtext}; white-space: nowrap; border-bottom: 2px solid transparent; transition: color .15s; }
        .ptd-rtabs button:hover { color: ${D.text}; }
        .ptd-rtabs button[aria-selected="true"] { color: ${D.text}; font-weight: 600; border-bottom-color: ${D.text}; }
        .ptd-rindex { display: flex; flex-direction: column; gap: 2px; align-self: start; position: sticky; top: 76px; }
        .ptd-rindex button { border: none; background: none; cursor: pointer; text-align: left; padding: 8px 12px; border-radius: 9px; font-size: 13.5px; line-height: 1.4; color: ${D.subtext}; transition: color .15s, background .15s; }
        .ptd-rindex button:hover { color: ${D.text}; }
        .ptd-rindex button[aria-current="true"] { color: ${D.text}; font-weight: 600; background: ${D.soft}; }
        .ptd-md { font-size: 14px; line-height: 1.65; color: ${D.text}; }
        .ptd-md p, .ptd-md li { max-width: 84ch; }
        .ptd-md p { margin: 0 0 16px; }
        .ptd-md ul, .ptd-md ol { margin: 0 0 18px; padding-left: 20px; }
        .ptd-md li { margin-bottom: 10px; padding-left: 4px; }
        .ptd-md li::marker { color: ${D.muted}; }
        .ptd-md h4 { margin: 28px 0 10px; font-size: 15px; font-weight: 600; letter-spacing: -0.01em; }
        .ptd-md > :first-child { margin-top: 0; }
        .ptd-md .note { font-size: 12.5px; color: ${D.subtext}; line-height: 1.6; }
        .ptd-md .tbl { overflow-x: auto; margin: 0 0 24px; }
        .ptd-md table { width: 100%; border-collapse: collapse; font-size: 13.5px; line-height: 1.5; font-variant-numeric: tabular-nums; }
        .ptd-md th { padding: 0 20px 10px 0; text-align: left; font-size: 12.5px; font-weight: 500; color: ${D.muted}; border-bottom: 1px solid ${D.border}; white-space: nowrap; }
        .ptd-md td { padding: 10px 20px 10px 0; vertical-align: top; color: ${D.subtext}; border-bottom: 1px solid ${D.border}; min-width: 72px; }
        .ptd-md td:first-child { color: ${D.text}; font-weight: 500; }
        .ptd-md .num { text-align: right; white-space: nowrap; }
        .ptd-md th:last-child, .ptd-md td:last-child { padding-right: 0; }
        .ptd-md tr:last-child td { border-bottom: none; }
        @keyframes ptdReveal { from { opacity: 0; } to { opacity: 1; } }
        @media (max-width: 760px) {
            .ptd-facts { grid-template-columns: repeat(2, minmax(0, 1fr)); }
            .ptd-reader { grid-template-columns: minmax(0, 1fr); gap: 22px; padding-top: 18px; padding-bottom: 28px; }
            .ptd-rindex { position: static; flex-direction: row; gap: 6px; overflow-x: auto; scrollbar-width: none; }
            .ptd-rindex button { margin-left: 0; white-space: nowrap; }
        }
        @media (prefers-reduced-motion: reduce) { .ptd-root * { animation: none !important; transition: none !important; } }
        .ptd-snap { display: grid; grid-template-columns: minmax(0, 5fr) minmax(0, 6fr); gap: 16px; }
        .ptd-signals { display: grid; grid-template-columns: 1fr 1fr; gap: 0 24px; }
        .ptd-qstrip { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
        .ptd-charts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
        .ptd-valown { display: grid; grid-template-columns: minmax(0, 7fr) minmax(0, 5fr); gap: 16px; }
        .ptd-tiles { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
        .ptd-ratio-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 14px; }
        @media (max-width: 1100px) {
            .ptd-kpis.wide { grid-template-columns: repeat(3, minmax(0, 1fr)); }
        }
        @media (max-width: 900px) {
            .ptd-hero-lower, .ptd-snap, .ptd-valown { grid-template-columns: minmax(0, 1fr); }
            .ptd-charts { grid-template-columns: minmax(0, 1fr); }
            .ptd-qstrip { grid-template-columns: repeat(2, minmax(0, 1fr)); }
        }
        @media (max-width: 680px) {
            .ptd-signals { grid-template-columns: 1fr; }
            .ptd-tiles { grid-template-columns: repeat(2, minmax(0, 1fr)); }
            .ptd-maladder { grid-template-columns: repeat(2, minmax(0, 1fr)); }
            .ptd-foot-row { grid-template-columns: minmax(0, 1fr); gap: 8px; }
            .ptd-kpis, .ptd-kpis.wide { grid-template-columns: repeat(2, minmax(0, 1fr)); }
        }
        .ptd-maladder { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin-top: 16px; }
        .ptd-foot-row { display: grid; grid-template-columns: 180px minmax(0, 1fr); gap: 16px; padding: 12px 0; border-bottom: 1px solid ${D.border}; align-items: start; }
        .ptd-foot-row:last-child { border-bottom: none; }
        .ptd-ann-kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
        .ptd-ann-row { display: grid; grid-template-columns: 46px 16px minmax(0, 1fr) auto; column-gap: 10px; padding: 11px 8px; border-radius: 12px; transition: background .12s; }
        .ptd-ann-row:hover { background: ${D.hover}; }
        .ptd-ann-inlinetime { display: none; }
        .ptd-ann-attachcell { display: flex; align-items: flex-start; padding-top: 1px; }
        .ptd-ann-attach { display: inline-flex; align-items: center; gap: 7px; padding: 6px 11px; border-radius: 9px; border: 1px solid ${D.border}; color: ${D.subtext}; font-size: 11.5px; font-weight: 600; font-family: ${MONO}; text-decoration: none; white-space: nowrap; transition: all .12s; }
        .ptd-ann-attach:hover { background: ${withAlpha(D.accent, 0.12)}; border-color: ${withAlpha(D.accent, 0.45)}; color: ${D.accent}; }
        .ptd-ann-input { outline: none; transition: border-color .12s, box-shadow .12s; }
        .ptd-ann-input:focus { border-color: ${withAlpha(D.accent, 0.6)}; box-shadow: 0 0 0 3px ${D.ring}; }
        .ptd-ann-input::placeholder { color: ${D.muted}; }
        @media (max-width: 900px) { .ptd-ann-kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
        @media (max-width: 680px) {
            .ptd-ann-row { grid-template-columns: 14px minmax(0, 1fr); column-gap: 8px; }
            .ptd-ann-time { display: none; }
            .ptd-ann-inlinetime { display: inline; }
            .ptd-ann-attachcell { grid-column: 2; margin-top: 8px; }
        }
        .ptd-peer-pair { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 16px; }
        .ptd-strip-row { display: grid; grid-template-columns: 136px minmax(0, 1fr) 86px 86px; gap: 16px; align-items: center; padding: 5px 0; }
        .ptd-peer-pill { display: inline-flex; align-items: center; gap: 6px; flex-shrink: 0; cursor: pointer; padding: 6px 13px; border-radius: 999px; font-size: 12.5px; font-weight: 500; white-space: nowrap; transition: all .12s; border: 1px solid ${D.border}; background: transparent; color: ${D.subtext}; }
        .ptd-peer-pill:hover { color: ${D.text}; background: ${D.hover}; }
        .ptd-peer-pill[data-on="1"] { font-weight: 600; border-color: ${withAlpha(D.accent, 0.45)}; background: ${withAlpha(D.accent, 0.12)}; color: ${D.accent}; }
        .ptd-pt-sticky { position: sticky; left: 0; z-index: 1; }
        .ptd-pt-namebox { max-width: 230px; }
        .ptd-pt-row td { transition: box-shadow .12s; }
        .ptd-pt-row:hover td:not(.ptd-pt-sticky) { box-shadow: inset 0 0 0 999px ${D.hover}; }
        .ptd-pt-link { border: none; background: none; padding: 0; cursor: pointer; font-size: 13px; font-weight: 600; color: ${D.text}; text-align: left; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 170px; }
        .ptd-pt-link:hover { color: ${D.accent}; text-decoration: underline; text-underline-offset: 3px; }
        .ptd-peer-seg { display: inline-flex; padding: 4px; gap: 2px; border-radius: 12px; background: ${D.soft}; border: 1px solid ${D.border}; flex-shrink: 0; }
        .ptd-peer-seg button { border: none; background: transparent; cursor: pointer; padding: 8px 18px; border-radius: 9px; font-size: 13px; font-weight: 600; color: ${D.subtext}; transition: all .15s; white-space: nowrap; }
        .ptd-peer-seg button:hover { color: ${D.text}; }
        .ptd-peer-seg button[data-on="1"] { background: ${D.card}; color: ${D.text}; box-shadow: 0 1px 2px rgba(15,23,42,0.08), 0 6px 16px -8px rgba(15,23,42,0.35); }
        .ptd-peer-seg.small button { padding: 5px 11px; font-size: 12px; font-family: ${MONO}; }
        .ptd-relperf { display: grid; grid-template-columns: minmax(0, 1fr) 300px; gap: 24px; align-items: start; }
        .ptd-lb-row { display: flex; align-items: center; gap: 8px; width: 100%; border: none; cursor: pointer; padding: 7px 8px; border-radius: 8px; transition: background .12s; font-family: inherit; }
        .ptd-lb-row:hover { background: ${D.hover} !important; }
        .ptd-health { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; margin-top: 14px; }
        @media (max-width: 900px) { .ptd-peer-pair, .ptd-relperf { grid-template-columns: minmax(0, 1fr); } }
        @media (max-width: 680px) {
            .ptd-strip-row { grid-template-columns: 92px minmax(0, 1fr) 68px; gap: 10px; }
            .ptd-strip-med { display: none; }
            .ptd-pt-namebox { max-width: 140px; }
            .ptd-pt-link { max-width: 104px; }
        }

        /* ── Masthead and page tabs ── */
        .stk-in { max-width: 1280px; margin: 0 auto; padding-left: 28px; padding-right: 28px; }
        .stk-dark { background: #0c1628; color: #fff; }
        .stk-mast { background: linear-gradient(100deg, #0a1120 0%, #0f1b31 62%, #0d2433 100%); color: #fff; }
        .stk-mast-row { display: flex; align-items: center; justify-content: space-between; gap: 24px 40px; padding-top: 26px; padding-bottom: 22px; }
        .stk-mast h1 { margin: 0; font-size: 28px; font-weight: 600; letter-spacing: -0.025em; line-height: 1.15; text-wrap: balance; }
        .stk-ids { display: flex; flex-wrap: wrap; gap: 4px 16px; margin-top: 8px; font-size: 12.5px; color: rgba(255,255,255,0.62); }
        .stk-ids b { font-family: ${MONO}; font-weight: 500; color: rgba(255,255,255,0.9); }
        .stk-quote { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 14px; margin-top: 16px; font-family: ${MONO}; font-size: 14px; font-weight: 600; }
        .stk-quote strong { font-size: 34px; font-weight: 600; letter-spacing: -0.035em; line-height: 1; }
        .stk-quote span span { color: rgba(255,255,255,0.55); font-family: ${SANS}; font-size: 13px; font-weight: 400; }
        .stk-mast-side { display: flex; flex-direction: column; align-items: flex-end; gap: 16px; flex-shrink: 0; }
        .stk-scores { display: flex; gap: 10px; }
        .stk-score { display: flex; align-items: center; gap: 12px; padding: 9px 18px 9px 10px; border-radius: 14px; border: 1px solid rgba(255,255,255,0.10); background: rgba(255,255,255,0.04); color: #fff; text-decoration: none; font-size: 13px; font-weight: 600; line-height: 1.35; transition: background .15s, border-color .15s; }
        .stk-score:hover { background: rgba(255,255,255,0.08); border-color: rgba(255,255,255,0.2); }
        .stk-score > span > span { display: block; }
        .stk-score-label { font-size: 12px; font-weight: 400; color: rgba(255,255,255,0.6); }
        .stk-alert { display: inline-flex; align-items: center; gap: 8px; height: 36px; padding: 0 15px; border: 0; border-radius: 10px; background: #34d399; color: #04261a; font-size: 13px; font-weight: 600; cursor: pointer; white-space: nowrap; transition: background .15s; }
        .stk-alert:hover { background: #5be0b0; }
        .stk-bar { position: sticky; top: 0; z-index: 20; background: #0c1628; border-top: 1px solid rgba(255,255,255,0.08); }
        .stk-bar .stk-in { display: flex; align-items: center; }
        .stk-mini { display: none; align-items: baseline; gap: 10px; flex-shrink: 0; margin-right: 22px; padding-right: 22px; border-right: 1px solid rgba(255,255,255,0.14); font-family: ${MONO}; font-size: 13px; font-weight: 600; color: #fff; }
        .stk-bar[data-stuck="1"] .stk-mini { display: flex; animation: ptdReveal .2s ease both; }
        .stk-bar[data-stuck="1"] { box-shadow: 0 10px 24px -16px rgba(2,8,20,0.8); }
        .stk-mini i { font-style: normal; font-weight: 500; color: rgba(255,255,255,0.75); }
        .stk-tabs { display: flex; gap: 26px; overflow-x: auto; scrollbar-width: none; min-width: 0; flex: 1; position: relative; }
        .stk-tabs::-webkit-scrollbar, .stk-subs::-webkit-scrollbar { display: none; }
        .stk-tabs a { flex-shrink: 0; padding: 15px 0 13px; border-bottom: 2px solid transparent; font-size: 13.5px; font-weight: 500; color: rgba(255,255,255,0.62); text-decoration: none; transition: color .12s; }
        .stk-tabs a:hover { color: #fff; }
        .stk-tabs a[aria-current="page"] { color: #fff; font-weight: 600; border-bottom-color: #34d399; }
        .ptd-root a:focus-visible, .ptd-root button:focus-visible, .stmt-wrap:focus-visible { outline: 2px solid ${D.isDark ? "#60a5fa" : D.accent}; outline-offset: 2px; }
        .stk-dark a:focus-visible, .stk-mast a:focus-visible, .stk-mast button:focus-visible, .stk-bar a:focus-visible { outline-color: #34d399; outline-offset: -2px; }

        /* ── Page body ── */
        .stk-body { padding-top: 30px; padding-bottom: 48px; }
        .stk-page { display: flex; flex-direction: column; gap: 16px; animation: ptdReveal .22s ease both; }
        .stk-title { display: flex; align-items: flex-end; justify-content: space-between; flex-wrap: wrap; gap: 14px 32px; margin-bottom: 6px; }
        .stk-title h2 { margin: 0; font-size: 25px; font-weight: 600; letter-spacing: -0.025em; line-height: 1.2; }
        .stk-title p { margin: 6px 0 0; max-width: 74ch; font-size: 14px; line-height: 1.55; color: ${D.subtext}; text-wrap: pretty; }
        .stk-subs { display: flex; gap: 4px; overflow-x: auto; scrollbar-width: none; max-width: 100%; }
        .stk-subs a { flex-shrink: 0; padding: 8px 14px; border-radius: 10px; font-size: 13px; font-weight: 500; color: ${D.subtext}; text-decoration: none; transition: background .12s, color .12s; }
        .stk-subs a:hover { background: ${D.hover}; color: ${D.text}; }
        .stk-subs a[aria-current="true"] { background: ${D.isDark ? "rgba(148,163,184,0.18)" : "#12203a"}; color: #fff; font-weight: 600; }
        .stk-link { color: ${D.accent}; font-size: 13px; font-weight: 600; text-decoration: none; white-space: nowrap; }
        .stk-link:hover { text-decoration: underline; text-underline-offset: 3px; }
        .stk-lead { display: flex; align-items: baseline; justify-content: space-between; gap: 12px 40px; padding: 0 2px 10px; }
        .stk-lead p { margin: 0; max-width: 88ch; font-size: 15px; line-height: 1.6; text-wrap: pretty; }
        .stk-next { display: grid; grid-template-columns: 1fr 1fr; margin-top: 16px; border-top: 1px solid ${D.border}; }
        .stk-next a { padding: 18px 2px; font-size: 12.5px; color: ${D.muted}; text-decoration: none; }
        .stk-next a b { display: block; margin-top: 2px; font-size: 15px; font-weight: 600; color: ${D.text}; }
        .stk-next a:hover b { color: ${D.accent}; }
        .stk-next a:last-child { grid-column: 2; text-align: right; }

        /* ── Cards that hold tables ── */
        .stk-card { background: ${D.card}; border: 1px solid ${D.border}; border-radius: 16px; box-shadow: ${D.shadow}; min-width: 0; overflow: hidden; }
        .stk-card-head { display: flex; align-items: flex-start; justify-content: space-between; flex-wrap: wrap; gap: 12px 24px; padding: 18px 20px 14px; }
        .stk-card-head h3 { margin: 0; font-size: 18px; font-weight: 600; letter-spacing: -0.015em; line-height: 1.25; }
        .stk-card-head p { margin: 4px 0 0; font-size: 12.5px; line-height: 1.5; color: ${D.subtext}; }
        .stk-controls { display: flex; flex-wrap: wrap; gap: 8px; }
        .stk-seg button { font-family: ${SANS} !important; }
        .stk-empty { margin: 0; padding: 14px 20px 26px; font-size: 13px; color: ${D.muted}; }
        .stk-skel { margin: 0 20px 20px; border-radius: 12px; background: ${D.soft}; animation: ptdPulse 1.4s ease-in-out infinite; }
        .stk-keys { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); margin: 0; border-top: 1px solid ${D.border}; }
        .stk-keys > div { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; margin: 0 20px; padding: 12px 0; box-shadow: 0 1px 0 ${D.border}; }
        .stk-keys dt { font-size: 13px; color: ${D.subtext}; }
        .stk-keys dd { margin: 0; font-family: ${MONO}; font-size: 13.5px; font-weight: 600; white-space: nowrap; }
        .stk-picker { display: grid; gap: 14px; padding: 4px 20px 20px; }
        .stk-picker fieldset { display: flex; flex-wrap: wrap; gap: 6px; margin: 0; padding: 0; border: 0; min-width: 0; }
        .stk-picker legend { padding: 0; margin-bottom: 8px; font-size: 12.5px; font-weight: 600; color: ${D.subtext}; }
        .stk-details { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 18px 28px; margin: 0; }
        .stk-details dt { font-size: 12px; color: ${D.muted}; }
        .stk-details dd { margin: 4px 0 0; font-size: 13.5px; font-weight: 500; overflow-wrap: anywhere; }

        /* ── Statement table ── */
        .stmt-wrap { overflow-x: auto; border-top: 1px solid ${D.border}; }
        .stmt { width: 100%; border-collapse: separate; border-spacing: 0; font-size: 13px; font-variant-numeric: tabular-nums; }
        .stmt th, .stmt td { padding: 10px 14px; text-align: right; white-space: nowrap; border-bottom: 1px solid ${D.isDark ? "rgba(148,163,184,0.10)" : "#efede7"}; font-weight: 400; }
        .stmt thead th { padding-top: 11px; padding-bottom: 11px; font-size: 12.5px; font-weight: 600; letter-spacing: 0; text-transform: none; color: ${D.subtext}; background: ${D.tableHead || D.soft}; border-bottom-color: ${D.border}; }
        .stmt .stmt-name { position: sticky; left: 0; z-index: 2; width: 270px; min-width: 230px; padding-left: 20px; text-align: left; background: ${D.card}; }
        .stmt thead .stmt-name { background: ${D.isDark ? "#142033" : "#f7f7f4"}; }
        .stmt .stmt-trend { width: 80px; text-align: center; padding-left: 8px; padding-right: 8px; }
        .stmt td:last-child, .stmt th:last-child { padding-right: 20px; }
        .stmt.is-wide th, .stmt.is-wide td { padding-left: 9px; padding-right: 9px; }
        .stmt.is-wide td:last-child, .stmt.is-wide th:last-child { padding-right: 20px; }
        .stmt.is-wide .stmt-name { width: 190px; min-width: 190px; padding-left: 20px; }
        .stmt.is-wide .is-sub .stmt-name { padding-left: 36px; }
        .stmt-name button { display: flex; align-items: center; justify-content: space-between; gap: 12px; width: 100%; padding: 0; border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
        .stmt-name svg { flex-shrink: 0; color: ${D.muted}; opacity: 0; transition: opacity .12s; }
        .stmt-row:hover .stmt-name svg, .stmt-row.is-open .stmt-name svg, .stmt-name button:focus-visible svg { opacity: 1; }
        .stmt-row:hover td, .stmt-row:hover .stmt-name { background: ${D.isDark ? "#142033" : "#f7f6f2"}; }
        .stmt-row.is-total th, .stmt-row.is-total td { font-weight: 600; }
        .stmt-row.is-sub .stmt-name { padding-left: 36px; }
        .stmt-row.is-sub th, .stmt-row.is-sub td { color: ${D.subtext}; }
        .stmt .is-latest { background: ${withAlpha(isDark ? "#34d399" : "#0f9d75", isDark ? 0.08 : 0.06)}; border-left: 1px solid ${D.border}; }
        .stmt-row td.is-latest { font-weight: 600; color: ${D.text}; }
        .stmt-section th, .stmt-section td { padding-top: 20px; padding-bottom: 7px; }
        .stmt-section .stmt-name { font-size: 12.5px; font-weight: 600; color: ${isDark ? "#34d399" : "#0d7a5f"}; }
        .stmt-bars td, .stmt-bars th { padding-top: 14px; padding-bottom: 14px; }
        @media (hover: none) { .stmt-name svg { opacity: .5; } }
        @media (max-width: 1000px) {
            .stk-mast-row { flex-direction: column; align-items: flex-start; }
            .stk-mast-side { flex-direction: row; align-items: center; flex-wrap: wrap; }
            .stk-keys, .stk-details { grid-template-columns: repeat(2, minmax(0, 1fr)); }
        }
        @media (max-width: 680px) {
            .stk-in { padding-left: 16px; padding-right: 16px; }
            .stk-mast-row { padding-top: 20px; padding-bottom: 18px; }
            .stk-mast h1 { font-size: 23px; }
            .stk-mast-side, .stk-scores { width: 100%; }
            .stk-score { flex: 1; min-width: 0; padding: 8px 10px 8px 8px; gap: 9px; font-size: 12px; }
            .stk-alert { width: 100%; justify-content: center; height: 42px; }
            .stk-tabs { gap: 22px; }
            .stk-mini { margin-right: 14px; padding-right: 14px; }
            .stk-mini i, .stk-mini em { display: none; }
            .stk-body { padding-top: 22px; padding-bottom: 36px; }
            .stk-lead { flex-direction: column; }
            .stk-card-head { padding-left: 16px; padding-right: 16px; }
            .stk-keys { grid-template-columns: minmax(0, 1fr); }
            .stk-keys > div { margin: 0 16px; }
            .stmt .stmt-name { width: 150px; min-width: 150px; max-width: 150px; padding-left: 16px; padding-right: 8px; white-space: normal; }
            .stmt.is-wide .stmt-name { width: 150px; min-width: 150px; padding-left: 16px; }
            .stmt .stmt-row.is-sub .stmt-name { padding-left: 24px; }
            .stmt-name svg, .stmt .stmt-trend { display: none; }
        }
        @keyframes ptdSpin { to { transform: rotate(360deg); } }
        @keyframes ptdPulse { 0%, 100% { opacity: .5; } 50% { opacity: .2; } }
        @keyframes ptdFadeIn { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: translateY(0); } }
    `;

    // ─── LOADING ────────────────────────────────────────────────
    if (loading) {
        const sk = (h, extra = {}) => <div style={{ height: h, borderRadius: 14, background: D.border, animation: "ptdPulse 1.4s ease-in-out infinite", ...extra }} />;
        return (
            <div className="ptd-root" style={{ flex: 1, minHeight: "60vh", background: D.bg, fontFamily: SANS }}>
                <style>{css}</style>
                <div style={{ background: "linear-gradient(135deg,#0b1220,#13213a)", padding: "40px 28px 36px" }}>
                    <div style={{ maxWidth: 1280, margin: "0 auto" }}>
                        <div style={{ width: 90, height: 11, borderRadius: 4, background: "rgba(255,255,255,0.15)", marginBottom: 14 }} />
                        <div style={{ width: "42%", height: 34, borderRadius: 6, background: "rgba(255,255,255,0.15)", marginBottom: 18 }} />
                        <div style={{ width: 200, height: 40, borderRadius: 6, background: "rgba(255,255,255,0.12)" }} />
                        <div style={{ color: "rgba(255,255,255,0.6)", fontSize: 12.5, marginTop: 24, display: "flex", alignItems: "center", gap: 10 }}>
                            <div style={{ width: 16, height: 16, border: "2px solid rgba(255,255,255,0.25)", borderTopColor: "#fff", borderRadius: "50%", animation: "ptdSpin .75s linear infinite" }} />
                            Loading analytics for <span style={{ fontFamily: MONO, fontWeight: 600, color: "#fff" }}>{symbol}</span>
                        </div>
                    </div>
                </div>
                <div style={{ maxWidth: 1280, margin: "0 auto", padding: "20px 24px", display: "grid", gap: 16, gridTemplateColumns: "5fr 6fr" }}>
                    {sk(300)}{sk(300)}
                </div>
            </div>
        );
    }

    // ─── ERROR ──────────────────────────────────────────────────
    if (error && !raw) {
        return (
            <div className="ptd-root" style={{ flex: 1, background: D.bg, padding: 24, fontFamily: SANS }}>
                <style>{css}</style>
                <Card D={D} style={{ maxWidth: 520, margin: "40px auto", textAlign: "center" }}>
                    <div style={{ fontSize: 16, fontWeight: 600, color: D.neg || C.rose, marginBottom: 6 }}>Couldn't load this stock</div>
                    <div style={{ fontSize: 13, color: D.subtext }}>{error}</div>
                </Card>
            </div>
        );
    }

    // ─── RENDER ─────────────────────────────────────────────────
    const HP = "#34d399", HN = "#fb7185", HA = "#fbbf24";
    const heroCol = s => (s === "good" ? HP : s === "ok" ? HA : s === "weak" ? HN : "rgba(255,255,255,0.35)");
    const chgCol = v => (v == null ? "rgba(255,255,255,0.6)" : v >= 0 ? HP : HN);
    const m = insight?.m || {};
    const stand = insight ? [
        ...insight.strengths.slice(0, 2).map(s => ({ tag: s.tag, tone: "pos" })),
        ...insight.watch.slice(0, 2).map(s => ({ tag: s.tag, tone: "neg" })),
    ] : [];
    const heroCard = { background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.10)", borderRadius: 14 };

    // Valuation tiles
    const bandPE = v => v == null ? [null, null] : v <= 0 ? ["Loss-making", "weak"] : v < 15 ? ["Cheap", "good"] : v < 25 ? ["Reasonable", "good"] : v < 40 ? ["Pricey", "ok"] : ["Very rich", "weak"];
    const bandEV = v => v == null ? [null, null] : v <= 0 ? ["Negative EBITDA", "weak"] : v < 8 ? ["Cheap", "good"] : v < 15 ? ["Reasonable", "good"] : v < 25 ? ["Pricey", "ok"] : ["Very rich", "weak"];
    const bandPEG = v => v == null ? [null, null] : v <= 0 ? ["No earnings growth", "weak"] : v < 1 ? ["Cheap for its growth", "good"] : v < 1.5 ? ["Fair", "good"] : v < 2.5 ? ["Pricey", "ok"] : ["Rich", "weak"];
    const [peB, peS] = bandPE(n(raw?.pe)), [evB, evS] = bandEV(n(raw?.ev_ebitda)), [pgB, pgS] = bandPEG(n(raw?.peg));
    const peN = n(raw?.pe);
    const tiles = [
        { label: "Market cap", value: n(raw?.market_cap_cr) != null ? `₹${Math.round(raw.market_cap_cr).toLocaleString("en-IN")} Cr` : "--", band: "Size of the company" },
        { label: "P/E", value: fmt(raw?.pe, "x", 1), band: peB, status: peS },
        { label: "PEG", value: fmt(raw?.peg, "x"), band: pgB || "P/E relative to growth", status: pgS },
        { label: "EV / EBITDA", value: fmt(raw?.ev_ebitda, "x", 1), band: evB, status: evS },
        { label: "P/B", value: fmt(raw?.pb, "x"), band: "Price to book value" },
        { label: "P/S", value: fmt(raw?.ps, "x"), band: "Price to sales" },
        { label: "Price / OCF", value: fmt(raw?.price_ocf, "x", 1), band: "Price to operating cash flow" },
        { label: "Price / FCF", value: fmt(raw?.price_fcf, "x", 1), band: "Price to free cash flow" },
        { label: "Earnings yield", value: peN != null && peN > 0 ? fmt(100 / peN, "pct", 1) : "--", band: "Profit per ₹100 of price" },
    ];

    const qItems = quarter ? [
        { label: "Revenue", value: `₹${compact(quarter.rev)} Cr`, d: quarter.revYoy, txt: quarter.revYoy != null ? `${sgn(quarter.revYoy)} YoY` : null },
        { label: "EBITDA margin", value: fmt(quarter.ebitdaM, "pct", 1), d: quarter.ebitdaM != null && quarter.ebitdaMPrev != null ? quarter.ebitdaM - quarter.ebitdaMPrev : null, txt: quarter.ebitdaM != null && quarter.ebitdaMPrev != null ? `${sgn(quarter.ebitdaM - quarter.ebitdaMPrev, 1, "pp")} YoY` : null },
        { label: "Net profit", value: `₹${compact(quarter.pat)} Cr`, d: quarter.patYoy, txt: quarter.patYoy != null ? `${sgn(quarter.patYoy)} YoY` : null },
        { label: "Net margin", value: fmt(quarter.patM, "pct", 1), d: quarter.patM != null && quarter.patMPrev != null ? quarter.patM - quarter.patMPrev : null, txt: quarter.patM != null && quarter.patMPrev != null ? `${sgn(quarter.patM - quarter.patMPrev, 1, "pp")} YoY` : null },
    ] : [];

    const footIds = new Set(foot?.ids || []);
    const techTiles = techInsight ? (() => {
        const tx = techInsight, t = tx.ti;
        const rsi = t.rsi;
        const [rsiB, rsiS] = rsi == null ? [null, null] : rsi >= 75 ? ["Overbought", "ok"] : rsi >= 60 ? ["Strong momentum", "good"] : rsi >= 45 ? ["Neutral", "ok"] : rsi >= 30 ? ["Weak momentum", "weak"] : ["Oversold", "weak"];
        const up = tx.rising;
        const [macdB, macdS] = t.hist == null ? [null, null]
            : t.hist > 0 ? [up ? "Above signal, strengthening" : "Above signal, fading", up ? "good" : "ok"]
            : [up ? "Below signal, recovering" : "Below signal, weakening", up ? "ok" : "weak"];
        const rs = tx.rs;
        const [rsB, rsS] = rs == null ? ["Not rated", null] : rs >= 90 ? ["Elite leader", "good"] : rs >= 80 ? ["Leader", "good"] : rs >= 70 ? ["Strong", "good"] : rs >= 50 ? ["Average", "ok"] : ["Laggard", "weak"];
        const mUp = tx.mansSlope != null && tx.mansSlope > 0;
        const [mB, mS] = tx.mans == null ? ["Not available", null]
            : tx.mans > 0 ? [mUp ? "Outperforming, improving" : "Outperforming, fading", mUp ? "good" : "ok"]
            : [mUp ? "Lagging, improving" : "Lagging the market", mUp ? "ok" : "weak"];
        const rv = t.relVol, down = tx.dayChg != null && tx.dayChg < 0;
        const [rvB, rvS] = rv == null ? [null, null] : rv >= 1.5 ? [down ? "Heavy selling volume" : "Heavy volume", down ? "weak" : "good"] : rv >= 0.8 ? ["Normal volume", "ok"] : ["Light volume", "ok"];
        const acc = t.acc;
        const [aB, aS] = acc == null ? [null, null] : acc >= 1.3 ? ["Buyers in control", "good"] : acc >= 0.9 ? ["Balanced", "ok"] : ["Sellers in control", "weak"];
        const ex = tx.ext50;
        const [eB, eS] = ex == null ? [null, null] : ex < 0 ? ["Below the 50-DMA", "weak"] : ex <= 12 ? ["Close to trend", "good"] : ex <= 25 ? ["Stretched", "ok"] : ["Extended, chase risk", "weak"];
        const fh = tx.fromHigh;
        const [hB, hS] = fh == null ? [null, null] : fh >= -5 ? ["Near highs", "good"] : fh >= -15 ? ["Within range", "ok"] : fh >= -30 ? ["Well below high", "ok"] : ["Deep below high", "weak"];
        const am = t.avgMove;
        const vB = am == null ? null : am < 1.5 ? "Low volatility" : am < 3 ? "Moderate volatility" : "High volatility";
        return [
            { label: "RSI (14)", value: rsi == null ? "--" : rsi.toFixed(0), band: rsiB, status: rsiS },
            { label: "MACD", value: t.hist == null ? "--" : t.hist > 0 ? "Bullish" : "Bearish", band: macdB, status: macdS },
            { label: "RS Rating", value: rs == null ? "--" : String(Math.round(rs)), band: rsB, status: rsS },
            { label: "Mansfield RS", value: tx.mans == null ? "--" : tx.mans.toFixed(2), band: mB, status: mS },
            { label: "Volume vs 20D avg", value: rv == null ? "--" : `${rv.toFixed(2)}x`, band: rvB, status: rvS },
            { label: "Up / down volume", value: acc == null ? "--" : `${acc.toFixed(2)}x`, band: aB, status: aS },
            { label: "Vs 50-DMA", value: ex == null ? "--" : sgn(ex, 1), band: eB, status: eS },
            { label: "From 52W high", value: fh == null ? "--" : fh >= -0.05 ? "At high" : `${fh.toFixed(1)}%`, band: hB, status: hS },
            { label: "Avg daily move", value: am == null ? "--" : `${am.toFixed(1)}%`, band: vB, status: null },
        ];
    })() : [];

    // ─── Per-page data ──────────────────────────────────────────
    const at = STOCK_PAGES.findIndex(p => p.id === page), def = STOCK_PAGES[at];
    const prevPage = STOCK_PAGES[at - 1], nextPage = STOCK_PAGES[at + 1];
    const cr = (rows, get) => rows.slice(-5).map(r => toCr(get(r)));
    const bsLabels = bsAnn.slice(-5).map(r => monthYear(r._period));
    const lastBs = bsAnn.at(-1);
    const keyValues = {
        lt_debt_eq: ttmLtDebtEq, st_debt_eq: ttmStDebtEq, current_ratio: ttmCurrentRatio, quick_ratio: ttmQuickRatio, asset_turnover: ttmAssetTurns, inv_turnover: ttmInvTurn,
        gpm: marginSeries.gpm.at(-1), ebitda_margin: marginSeries.ebitda.at(-1), ebit_margin: marginSeries.ebit.at(-1), pat_margin: marginSeries.pat.at(-1), roa: ttmRoa, eps: sharedTtm?.EPS,
        promoter_pct: own?.promoter, fii_pct: own?.fii, dii_pct: own?.dii,
        ...Object.fromEntries(Object.entries(raw || {}).filter(([, v]) => v != null)),
        sales_growth: growthRows.sales.at(-1), ebitda_growth: growthRows.ebitda.at(-1), ebit_growth: growthRows.ebit.at(-1), eps_growth: growthRows.eps.at(-1),
        face_value: ratio(lastBs?.EquityCapital, lastBs?.SharesOutstanding, 0),
        div_yld: ids.divYld != null ? ids.divYld / 100 : null, // stored in basis points
    };
    const move = v => (v == null ? "" : Math.abs(v) < 0.05 ? "unchanged" : `${v > 0 ? "up" : "down"} ${Math.abs(v).toFixed(1)} points`);
    const list = parts => parts.filter(Boolean).join(", ");
    // One line under each page title that answers "so what?"
    const takeaway = {
        about: "What the company does, how its businesses fit together, and the full research note.",
        financials: list([
            trend.revCagr != null && `Sales have ${trend.revCagr >= 0 ? "grown" : "shrunk"} ${Math.abs(trend.revCagr).toFixed(1)}% a year over ${trend.k} years`,
            trend.patCagr != null && `net profit ${trend.patCagr >= 0 ? "up" : "down"} ${Math.abs(trend.patCagr).toFixed(1)}% a year`,
        ]).replace(/(.)$/, "$1.") || "Reported statements by year and quarter.",
        segments: "Which businesses bring in the money, which ones earn it, and how that is changing.",
        ratios: activeGroup.subtitle,
        valuation: peN != null && peN > 0
            ? `The stock trades at ${peN.toFixed(1)} times earnings${valuation.avgPe != null ? `, against a ${valuation.years}-year average of ${valuation.avgPe.toFixed(1)}` : ""}.`
            : "What the market is paying for each rupee of earnings, sales, assets and cash flow.",
        ownership: own?.promoter != null ? `Promoters hold ${own.promoter.toFixed(1)}%${own.delta?.promoter != null ? `, ${move(own.delta.promoter)} ${own.window}` : ""}.` : "Who owns the company and how that is changing.",
        technicals: techInsight?.verdict ? `${techInsight.verdict}. ${techInsight.evaluated >= 5 ? `It meets ${techInsight.met} of ${techInsight.evaluated} conditions for a confirmed uptrend.` : ""}` : "Trend, momentum, relative strength and volume.",
        peers: "The closest listed companies in the same industry, side by side on fundamentals and price strength.",
        announcements: "Exchange filings, sorted so the ones that matter stand out.",
        documents: "Annual reports, call transcripts and recordings, all in one place.",
    }[page];
    const site = ids.website ? (/^https?:/i.test(ids.website) ? ids.website : `https://${ids.website}`) : null;
    const nseSym = nseCode || symbol;
    const details = [
        ["NSE symbol", nseSym], ["BSE code", ids.bse], ["Sector", raw?.sector], ["Industry", raw?.industry],
        ["Website", site && <a className="stk-link" href={site} target="_blank" rel="noopener noreferrer">{site.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/.*$/, "")}</a>],
        ["Statements", ids.basis],
        ["NSE filings", <a className="stk-link" href={`https://www.nseindia.com/companies-listing/corporate-filings-announcements?symbol=${encodeURIComponent(nseSym)}`} target="_blank" rel="noopener noreferrer">Open on nseindia.com</a>],
        ["BSE filings", ids.bse && <a className="stk-link" href={`https://www.bseindia.com/stock-share-price/${String(raw?.name || symbol).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}/${encodeURIComponent(nseSym)}/${ids.bse}/`} target="_blank" rel="noopener noreferrer">Open on bseindia.com</a>],
    ].filter(([, v]) => v);
    const resScore = n(analysis?.score);
    const lead = page === "overview" ? aboutLead(analysis) : null;
    const holdCols = page === "ownership" ? holdingView(holdings.rows, "quarterly") : [];
    const xFmt = v => `${v.toFixed(1)}x`;

    return (
        <div className="ptd-root" ref={rootRef} style={{ flex: 1, minHeight: 0, minWidth: 0, overflowY: "auto", background: D.bg, fontFamily: SANS, color: D.text }}>
            <style>{css}</style>

            {/* ══ MASTHEAD — the same on every page, always dark ═══════════════ */}
            <header className="stk-mast" ref={mastRef}>
                <div className="stk-in stk-mast-row">
                    <div style={{ minWidth: 0 }}>
                        <h1>{raw?.name || symbol}</h1>
                        <div className="stk-ids">
                            <span>NSE <b>{nseSym}</b></span>
                            {ids.bse && <span>BSE <b>{ids.bse}</b></span>}
                            {raw?.sector && <span>{raw.sector}</span>}
                            {n(raw?.market_cap_cr) != null && <span>Market cap <b>₹{Math.round(raw.market_cap_cr).toLocaleString("en-IN")} Cr</b></span>}
                        </div>
                        <div className="stk-quote">
                            <strong>{inr(price?.cur)}</strong>
                            {price?.dayChg != null && <span style={{ color: chgCol(price.dayChg) }}>{sgn(price.dayChg, 2)} <span>today</span></span>}
                            {price?.ret1y != null && <span style={{ color: chgCol(price.ret1y) }}>{sgn(price.ret1y)} <span>1 year</span></span>}
                        </div>
                    </div>
                    <div className="stk-mast-side">
                        {(insight?.overall != null || techInsight?.overall != null) && (
                            <div className="stk-scores">
                                {insight?.overall != null && <MiniScore score={insight.overall} color={heroCol(insight.oStatus)} label="Fundamentals" verdict={insight.verdict} href={hrefOf("overview")} onClick={nav("overview")} />}
                                {techInsight?.overall != null && <MiniScore score={techInsight.overall} color={heroCol(techInsight.oStatus)} label="Technicals" verdict={techInsight.verdict} href={hrefOf("technicals")} onClick={nav("technicals")} />}
                            </div>
                        )}
                        {onSetAlert && (
                            <button type="button" className="stk-alert" onClick={() => onSetAlert(symbol)}>
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.73 21a2 2 0 0 1-3.46 0" /></svg>
                                Set alert
                            </button>
                        )}
                    </div>
                </div>
            </header>

            {/* ══ PAGE TABS ════════════════════════════════════════════════════ */}
            <div className="stk-bar" data-stuck={stuck ? "1" : "0"}>
                <div className="stk-in">
                    <div className="stk-mini" aria-hidden="true">{nseSym} <i>{inr(price?.cur)}</i>{price?.dayChg != null && <em style={{ fontStyle: "normal", color: chgCol(price.dayChg) }}>{sgn(price.dayChg, 2)}</em>}</div>
                    <nav className="stk-tabs" ref={tabsRef} aria-label={`${symbol} pages`}>
                        {STOCK_PAGES.map(p => <a key={p.id} href={hrefOf(p.id)} onClick={nav(p.id)} aria-current={p.id === page ? "page" : undefined}>{p.label}</a>)}
                    </nav>
                </div>
            </div>

            {/* The overview opens with price and headline numbers on the same dark surface */}
            {page === "overview" && (
                <div className="stk-dark">
                    <div className="stk-in" style={{ paddingTop: 22, paddingBottom: 28 }}>
                        {stand.length > 0 && (
                            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 16 }}>
                                {stand.map(s => <Chip key={s.tag} color={s.tone === "pos" ? HP : HN}>{s.tag}</Chip>)}
                            </div>
                        )}
                    <div className={`ptd-hero-lower${price?.hasHistory ? "" : " single"}`}>
                        {price?.hasHistory && (
                            <div style={{ ...heroCard, padding: "16px 18px 16px" }}>
                                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, gap: 8, flexWrap: "wrap" }}>
                                    <span style={{ fontSize: 10.5, fontWeight: 600, letterSpacing: ".14em", textTransform: "uppercase", color: "rgba(255,255,255,0.5)" }}>Price · last 12 months</span>
                                    <span style={{ display: "flex", gap: 12, fontFamily: MONO, fontSize: 11.5 }}>
                                        {[["3M", price.ret3m], ["6M", price.ret6m]].map(([l, v]) => v != null && <span key={l} style={{ color: chgCol(v) }}>{sgn(v)} <span style={{ color: "rgba(255,255,255,0.45)" }}>{l}</span></span>)}
                                    </span>
                                </div>
                                <Spark values={price.series} labels={price.labels} color={chgCol(price.ret1y ?? 0)} height={74} fmtVal={v => inr(v)} />
                                {price.pos != null && (
                                    <div style={{ marginTop: 16 }}>
                                        <div style={{ display: "flex", justifyContent: "space-between", fontFamily: MONO, fontSize: 11, color: "rgba(255,255,255,0.6)", marginBottom: 6 }}>
                                            <span>{inr(price.lo, 0)}</span>
                                            <span style={{ fontFamily: SANS, color: "rgba(255,255,255,0.45)" }}>52-week range{price.fromHigh != null && price.fromHigh < -0.05 ? ` · ${Math.abs(price.fromHigh).toFixed(1)}% below high` : price.fromHigh != null ? " · at 52-week high" : ""}</span>
                                            <span>{inr(price.hi, 0)}</span>
                                        </div>
                                        <div style={{ position: "relative", height: 6, borderRadius: 3, background: "rgba(255,255,255,0.12)" }}>
                                            <div style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: `${price.pos * 100}%`, borderRadius: 3, background: "linear-gradient(90deg, rgba(255,255,255,0.18), rgba(255,255,255,0.45))" }} />
                                            <div style={{ position: "absolute", left: `${price.pos * 100}%`, top: "50%", width: 12, height: 12, borderRadius: "50%", background: "#fff", transform: "translate(-50%,-50%)", boxShadow: "0 0 0 3px rgba(255,255,255,0.25)" }} />
                                        </div>
                                    </div>
                                )}
                                {(price.above200 != null || price.golden != null) && (
                                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 14 }}>
                                        {price.above200 != null && <Chip color={price.above200 ? HP : HN}>{price.above200 ? "Above" : "Below"} 200-DMA ({sgn(price.vs200)})</Chip>}
                                        {price.golden != null && <Chip color={price.golden ? HP : HA}>50-DMA {price.golden ? "above" : "below"} 200-DMA</Chip>}
                                    </div>
                                )}
                            </div>
                        )}
                        {insight && (
                            <div className={`ptd-kpis${price?.hasHistory ? "" : " wide"}`}>
                                {insight.kpis.map(k => (
                                    <div key={k.label} style={{ ...heroCard, padding: "13px 14px", minWidth: 0 }}>
                                        <div style={{ fontSize: 10.5, fontWeight: 600, letterSpacing: ".1em", textTransform: "uppercase", color: "rgba(255,255,255,0.55)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{k.label}</div>
                                        <div style={{ fontFamily: MONO, fontSize: 21, fontWeight: 600, margin: "6px 0 6px", letterSpacing: "-0.02em" }}>{k.value}</div>
                                        <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, color: "rgba(255,255,255,0.55)" }}>
                                            <span style={{ width: 7, height: 7, borderRadius: "50%", background: heroCol(k.status), flexShrink: 0 }} />
                                            <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{k.hint}</span>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                    </div>
                </div>
            )}

            <main className="stk-in stk-body">
                <div className="stk-page" key={page}>
                    {error && raw && (
                        <div style={{ padding: "11px 14px", borderRadius: 12, border: `1px solid ${withAlpha(C.rose, 0.25)}`, background: withAlpha(C.rose, 0.08), color: D.subtext, fontSize: 12.5 }}>
                            Partial data: {error}
                        </div>
                    )}

                    {page !== "overview" && (
                        <div className="stk-title">
                            <div><h2>{def.label}</h2>{takeaway && <p>{takeaway}</p>}</div>
                            {page === "about" && resScore != null && <Chip color={C.green}>Research score {resScore.toFixed(1)} / 10</Chip>}
                            {page === "ratios" && (
                                <div className="ptd-peer-seg small stk-seg" role="group" aria-label="View">
                                    {[["charts", "Charts"], ["table", "Table"]].map(([id, l]) => <button key={id} type="button" data-on={ratioView === id ? "1" : "0"} aria-pressed={ratioView === id} onClick={() => setRatioView(id)}>{l}</button>)}
                                </div>
                            )}
                            {def.subs && (
                                <nav className="stk-subs" aria-label={`${def.label} sections`}>
                                    {def.subs.map(x => <a key={x.id} href={hrefOf(page, x.id)} onClick={nav(page, x.id)} aria-current={x.id === sub ? "true" : undefined}>{x.label}</a>)}
                                </nav>
                            )}
                        </div>
                    )}

                    {page === "overview" && (
                        <>
                            {lead && (
                                <div className="stk-lead">
                                    <p>{lead}</p>
                                    <a className="stk-link" href={hrefOf("about")} onClick={nav("about")}>Read the full profile</a>
                                </div>
                            )}
                            {insight && (
                                <div className="ptd-snap">
                        <Card D={D}>
                            <CardTitle D={D} title="How the business scores"
                                sub="Five pillars, each scored 0–100 from reported numbers. Markers show the 45 and 70 cut-offs."
                                right={insight.overall != null && <span style={{ fontFamily: MONO, fontSize: 22, fontWeight: 600, color: statusColor(C, insight.oStatus) }}>{Math.round(insight.overall)}</span>} />
                            <div style={{ borderTop: `1px solid ${D.border}` }}>
                                {insight.pillars.map(p => <PillarRow key={p.key} pillar={p} C={C} D={D} />)}
                            </div>
                        </Card>
                        <Card D={D}>
                            <CardTitle D={D} title="What the numbers are saying" sub="Rule-based checks on growth, returns, debt, cash flow, valuation and ownership." />
                            <div className="ptd-signals">
                                <div>
                                    <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: ".12em", textTransform: "uppercase", color: C.green, paddingBottom: 6, borderBottom: `1px solid ${D.border}` }}>Working in its favour</div>
                                    <SignalList items={insight.strengths} empty="No standout strengths flagged." C={C} D={D} />
                                </div>
                                <div>
                                    <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: ".12em", textTransform: "uppercase", color: C.rose, paddingBottom: 6, borderBottom: `1px solid ${D.border}` }}>Worth watching</div>
                                    <SignalList items={insight.watch} empty="No red flags raised by the automated checks." C={C} D={D} />
                                </div>
                            </div>
                        </Card>
                                </div>
                            )}
                    {quarter && qItems.length > 0 && (
                        <Card D={D}>
                            <CardTitle D={D} title={`Results for ${quarter.label}`}
                                sub={quarter.prevLabel ? `Compared with the same quarter a year ago (${quarter.prevLabel}).` : "No year-ago quarter available for comparison."}
                                right={<a className="stk-link" href={hrefOf("financials")} onClick={nav("financials")}>All financials</a>} />
                            <div className="ptd-qstrip">
                                {qItems.map(q => (
                                    <div key={q.label} style={{ padding: "14px 16px", borderRadius: 12, background: D.soft, border: `1px solid ${D.border}`, minWidth: 0 }}>
                                        <div style={{ fontSize: 10.5, fontWeight: 600, letterSpacing: ".12em", textTransform: "uppercase", color: D.muted }}>{q.label}</div>
                                        <div style={{ fontFamily: MONO, fontSize: 21, fontWeight: 600, margin: "6px 0 4px", letterSpacing: "-0.02em" }}>{q.value}</div>
                                        <div style={{ fontFamily: MONO, fontSize: 12, fontWeight: 600, color: q.d == null ? D.muted : q.d >= 0 ? C.green : C.rose }}>{q.txt || "—"}</div>
                                    </div>
                                ))}
                            </div>
                        </Card>
                    )}
                            <KeyRatios values={keyValues} />
                        </>
                    )}

                    {page === "about" && (
                        <>
                            <AboutCard key={symbol} analysis={analysis} raw={raw} symbol={symbol} D={D} />
                            <Card D={D}>
                                <CardTitle D={D} title="Listing details" />
                                <dl className="stk-details">{details.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
                            </Card>
                        </>
                    )}

                    {page === "financials" && (
                        <>
                            {sub === "profit-loss" && incAnn.length >= 2 && (
                                <div className="ptd-charts">
                            <Card D={D}>
                                <CardTitle D={D} title="Revenue & net profit" sub="₹ Cr, financial years"
                                    right={trend.revCagr != null && <Chip color={trend.revCagr >= 0 ? C.green : C.rose}>Sales {sgn(trend.revCagr)} CAGR</Chip>} />
                                <GroupedBars labels={trend.labels} D={D} series={[{ name: "Revenue", color: C.blue, values: trend.rev }, { name: "Net profit", color: C.green, values: trend.pat }]} />
                                {trend.patCagr != null && <div style={{ fontSize: 12.5, color: D.subtext, marginTop: 10 }}>Net profit {trend.k}Y CAGR <span style={{ fontFamily: MONO, fontWeight: 600, color: trend.patCagr >= 0 ? C.green : C.rose }}>{sgn(trend.patCagr)}</span></div>}
                            </Card>
                            <Card D={D}>
                                <CardTitle D={D} title="Margin trend" sub="% of revenue"
                                    right={trend.ebitdaDelta != null && <Chip color={trend.ebitdaDelta >= 0 ? C.green : C.rose}>EBITDA {sgn(trend.ebitdaDelta, 1, "pp")}</Chip>} />
                                <MultiLine labels={trend.mLabels} D={D} series={[
                                    { name: "Gross", color: C.green, values: trend.gpm },
                                    { name: "EBITDA", color: C.blue, values: trend.ebitdaM },
                                    { name: "Net", color: C.rose, values: trend.patM },
                                ].filter(s => s.values.some(v => v != null))} />
                                {trend.ebitdaDelta != null && <div style={{ fontSize: 12.5, color: D.subtext, marginTop: 10 }}>EBITDA margin change over {trend.mk}Y</div>}
                            </Card>
                                </div>
                            )}
                            {sub === "balance-sheet" && bsAnn.length >= 2 && (
                                <div className="ptd-charts">
                                    <Card D={D}>
                                        <CardTitle D={D} title="How it is funded" sub="₹ Cr, at each year-end"
                                            right={m.debtEq != null && <Chip color={statusColor(C, statusOf(scoreBand(m.debtEq, 1.5, 0.5, 0.1)))}>Debt / equity {m.debtEq.toFixed(2)}x</Chip>} />
                                        <GroupedBars labels={bsLabels} D={D} series={[
                                            { name: "Equity", color: C.blue, values: cr(bsAnn, r => r.TotalEquity ?? r.StockholderEquity) },
                                            { name: "Debt", color: C.rose, values: cr(bsAnn, r => r.TotalDebt ?? ((r.LongTermDebt ?? 0) + (r.BorrowingsCurrent ?? 0))) },
                                        ]} />
                                    </Card>
                                    <Card D={D}>
                                        <CardTitle D={D} title="Where the money sits" sub="₹ Cr, at each year-end" />
                                        <GroupedBars labels={bsLabels} D={D} series={[
                                            { name: "Fixed assets", color: C.indigo, values: cr(bsAnn, r => r.FixedAssets) },
                                            { name: "Long-term investments", color: C.cyan, values: cr(bsAnn, r => r.LongTermInvestments) },
                                            { name: "Current assets", color: C.green, values: cr(bsAnn, r => r.TotalCurrentAssets) },
                                        ].filter(x => x.values.some(v => v != null))} />
                                    </Card>
                                </div>
                            )}
                            {sub === "cash-flow" && cfAnn.length >= 2 && (
                                <div className="ptd-charts">
                            <Card D={D}>
                                <CardTitle D={D} title="Cash flow vs profit" sub="₹ Cr, financial years"
                                    right={trend.cfoPatAvg != null && <Chip color={trend.cfoPatAvg >= 0.9 ? C.green : trend.cfoPatAvg >= 0.7 ? C.amber : C.rose}>CFO/PAT {trend.cfoPatAvg.toFixed(2)}x</Chip>} />
                                {trend.cfLabels.length ? (
                                    <GroupedBars labels={trend.cfLabels} D={D} series={[
                                        { name: "Operating CF", color: C.green, values: trend.cfo },
                                        { name: "Net profit", color: C.blue, values: trend.cpat },
                                        { name: "Free CF", color: C.amber, values: trend.fcf },
                                    ]} />
                                ) : <div style={{ height: 190, display: "flex", alignItems: "center", justifyContent: "center", color: D.muted, fontSize: 12 }}>No cash flow data</div>}
                                {trend.cfoPatAvg != null && <div style={{ fontSize: 12.5, color: D.subtext, marginTop: 10 }}>Operating cash flow covered net profit {trend.cfoPatAvg.toFixed(2)}x on average over {trend.cfN} year{trend.cfN > 1 ? "s" : ""}.</div>}
                            </Card>
                                    <Card D={D}>
                                        <CardTitle D={D} title="Where cash came from and went" sub="₹ Cr, financial years. Bars below the line are cash going out." />
                                        <GroupedBars labels={trend.cfLabels} D={D} series={[
                                            { name: "Operations", color: C.green, values: trend.cfo },
                                            { name: "Investing", color: C.indigo, values: cr(cfAnn, r => r.InvestingCF) },
                                            { name: "Financing", color: C.amber, values: cr(cfAnn, r => r.FinancingCF) },
                                        ]} />
                                    </Card>
                                </div>
                            )}
                            <StatementCard key={`${symbol}-${sub}`} kind={sub} fin={fin} ttm={incQtr.length >= 4 ? sharedTtm : null} D={D} C={C} />
                        </>
                    )}

                    {page === "segments" && (
                        <React.Suspense fallback={<div className="stk-skel" style={{ height: 420, margin: 0, borderRadius: 16 }} />}>
                            <StockSegments key={nseSym} symbol={nseSym} company={raw?.name} sector={raw?.sector} D={D} C={C} incQtr={fin?.incQtr} incAnn={fin?.incAnn} isPhone={isPhone} />
                        </React.Suspense>
                    )}

                    {page === "ratios" && (ratioView === "table" ? (
                        <section className="stk-card" aria-label={activeGroup.title}><div style={{ marginTop: -1 }}><RatioTable cards={activeGroup.cards} lowerBetter={LOWER_BETTER} neutral={NEUTRAL} D={D} C={C} /></div></section>
                    ) : (
                        <>
                            <div key={activeGroup.id} className="ptd-ratio-grid">
                                {activeGroup.cards.map(card => <RatioCard key={card.title} card={card} C={C} D={D} />)}
                            </div>
                            <div style={{ fontSize: 12.5, color: D.muted, lineHeight: 1.6 }}>Dashed lines mark benchmarks. Arrows show the change from the previous period; green means improving.</div>
                        </>
                    ))}

                    {page === "valuation" && (
                        <>
                            <div className="ptd-valown">
                                <Card D={D}>
                                    <CardTitle D={D} title="What you're paying" sub="Bands are absolute, not sector-adjusted."
                                        right={<a className="stk-link" href={hrefOf("peers")} onClick={nav("peers")}>Compare with peers</a>} />
                                    <div className="ptd-tiles">
                                        {tiles.map(t => <Tile key={t.label} label={t.label} value={t.value} band={t.band} status={t.status} C={C} D={D} />)}
                                    </div>
                                </Card>
                                <Card D={D}>
                                    <CardTitle D={D} title="Multiples over time" sub="At each financial year-end, and now" />
                                    {valuation.status === "loading" ? <div style={{ height: 260, borderRadius: 12, background: D.soft, animation: "ptdPulse 1.4s ease-in-out infinite" }} />
                                        : valuation.status === "ready" ? <MultiLine height={280} labels={valuation.labels} D={D} fmtVal={xFmt} fmtAxis={v => `${v.toFixed(0)}x`}
                                            series={[{ name: "P/E", color: C.blue, values: valuation.pe }, { name: "EV / EBITDA", color: C.green, values: valuation.ev }].filter(x => x.values.some(v => v != null))} />
                                        : <div style={{ padding: "24px 0", color: D.muted, fontSize: 13 }}>Year-end prices aren't available for this stock yet.</div>}
                                </Card>
                            </div>
                            {valuation.status === "ready" && (
                                <section className="stk-card" aria-label="Valuation history">
                                    <div className="stk-card-head"><div><h3>Valuation history</h3><p>Year-end price against that year's results. Past market caps use today's share count.</p></div></div>
                                    <StatementTable label="Valuation history" unit="Multiple" columns={valuation.columns} rows={valuation.rows} D={D} C={C} />
                                </section>
                            )}
                        </>
                    )}

                    {page === "ownership" && (
                        <>
                            <div className="ptd-valown">
                                <Card D={D}>
                                    <CardTitle D={D} title="How holdings have moved" sub="% of shares, by quarter" />
                                    {holdings.status === "loading" ? <div style={{ height: 240, borderRadius: 12, background: D.soft, animation: "ptdPulse 1.4s ease-in-out infinite" }} />
                                        : <MultiLine height={250} labels={(isPhone ? holdCols.slice(-6) : holdCols).map(r => r.label)} D={D} series={[
                                            { name: "Promoters", color: C.blue, key: "promoter" }, { name: "FIIs", color: C.purple, key: "fii" }, { name: "DIIs", color: C.green, key: "dii" }, { name: "Public", color: "#94a3b8", key: "public_retail" },
                                        ].map(x => ({ ...x, values: (isPhone ? holdCols.slice(-6) : holdCols).map(r => r[x.key]) })).filter(x => x.values.some(v => v != null))} />}
                                </Card>
                                <Card D={D}>
                                    <CardTitle D={D} title="Who holds the stock" sub="Latest filing and the change over the past year." />
                                    {own ? <OwnershipBlock own={own} C={C} D={D} /> : <div style={{ padding: "24px 0", color: D.muted, fontSize: 13 }}>Shareholding data isn't available yet.</div>}
                                </Card>
                            </div>
                            <HoldingCard st={holdings} D={D} C={C} />
                        </>
                    )}

                    {page === "technicals" && (
                        <>
                    {!techInsight && techStatus === "loading" && (
                        <div className="ptd-snap">
                            <Card D={D}><div style={{ height: 300, borderRadius: 12, background: D.soft, animation: "ptdPulse 1.4s ease-in-out infinite" }} /></Card>
                            <Card D={D}><div style={{ height: 300, borderRadius: 12, background: D.soft, animation: "ptdPulse 1.4s ease-in-out infinite" }} /></Card>
                        </div>
                    )}
                    {!techInsight && techStatus !== "loading" && (
                        <Card D={D}>
                            <CardTitle D={D} title="Technical overview" sub="Trend, momentum, relative strength and volume from daily price history." />
                            <div style={{ padding: "14px 0 6px", color: D.muted, fontSize: 13 }}>{techStatus === "error" ? "Technical data couldn't be loaded right now. Please try again shortly." : "Technical data isn't available for this stock yet."}</div>
                        </Card>
                    )}
                    {techInsight && (
                        <>
                            <div className="ptd-snap">
                                <Card D={D}>
                                    <CardTitle D={D} title="How the chart scores"
                                        sub="Five pillars, each scored 0–100 from price, volume and relative strength. Markers show the 45 and 70 cut-offs."
                                        right={techInsight.overall != null && <span style={{ fontFamily: MONO, fontSize: 22, fontWeight: 600, color: statusColor(C, techInsight.oStatus) }}>{Math.round(techInsight.overall)}</span>} />
                                    <div style={{ borderTop: `1px solid ${D.border}` }}>
                                        {techInsight.pillars.map(p => <PillarRow key={p.key} pillar={p} C={C} D={D} />)}
                                    </div>
                                </Card>
                                <Card D={D}>
                                    <CardTitle D={D} title="What the chart is saying" sub="Rule-based checks on trend, momentum, relative strength, volume and live TechLens screens." />
                                    <div className="ptd-signals">
                                        <div>
                                            <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: ".12em", textTransform: "uppercase", color: C.green, paddingBottom: 6, borderBottom: `1px solid ${D.border}` }}>Working in its favour</div>
                                            <SignalList items={techInsight.strengths} empty="No standout technical strengths flagged." C={C} D={D} />
                                        </div>
                                        <div>
                                            <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: ".12em", textTransform: "uppercase", color: C.rose, paddingBottom: 6, borderBottom: `1px solid ${D.border}` }}>Worth watching</div>
                                            <SignalList items={techInsight.watch} empty="No technical red flags raised by the automated checks." C={C} D={D} />
                                        </div>
                                    </div>
                                </Card>
                            </div>

                            <div className="ptd-valown">
                                <Card D={D}>
                                    <CardTitle D={D} title="Price vs moving averages" sub="Last 12 months, split-adjusted closes. Circles mark 50/200-DMA crossovers."
                                        right={techInsight.vs200 != null && <Chip color={techInsight.vs200 >= 0 ? C.green : C.rose}>{sgn(techInsight.vs200, 1)} vs 200-DMA</Chip>} />
                                    {maChart
                                        ? <PriceMAChart key={symbol} labels={maChart.labels} price={maChart.price} s50={maChart.s50} s200={maChart.s200} crosses={maChart.crosses} D={D} C={C} />
                                        : <div style={{ height: 200, display: "flex", alignItems: "center", justifyContent: "center", color: D.muted, fontSize: 12 }}>Not enough history</div>}
                                    <div className="ptd-maladder">
                                        {[["20-DMA", techInsight.ti.sma[20]], ["50-DMA", techInsight.ti.sma[50]], ["150-DMA", techInsight.ti.sma[150]], ["200-DMA", techInsight.ti.sma[200]]].map(([lb, v]) => {
                                            const d = v != null ? growth(techInsight.ti.price, v, 1) : null;
                                            const col = d == null ? D.muted : d >= 0 ? C.green : C.rose;
                                            return (
                                                <div key={lb} style={{ padding: "12px 14px", borderRadius: 12, background: D.soft, border: `1px solid ${D.border}`, minWidth: 0 }}>
                                                    <div style={{ fontSize: 10.5, fontWeight: 600, letterSpacing: ".12em", textTransform: "uppercase", color: D.muted }}>{lb}</div>
                                                    <div style={{ fontFamily: MONO, fontSize: 17, fontWeight: 600, margin: "5px 0 3px", letterSpacing: "-0.02em" }}>{v == null ? "--" : inr(v, 0)}</div>
                                                    <div style={{ fontFamily: MONO, fontSize: 11.5, fontWeight: 600, color: col }}>{d == null ? "n/a" : `Price ${sgn(d, 1)}`}</div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                </Card>
                                <Card D={D}>
                                    <CardTitle D={D} title="Is it in a confirmed uptrend?" sub="Eight conditions that together describe a healthy Stage 2 advance."
                                        right={techInsight.evaluated >= 5 && <Chip color={techInsight.met >= techInsight.evaluated - 1 ? C.green : techInsight.met >= 5 ? C.amber : C.rose}>{techInsight.met} of {techInsight.evaluated}</Chip>} />
                                    <div style={{ borderTop: `1px solid ${D.border}` }}>
                                        {techInsight.tmpl.map(t => <TemplateRow key={t.key} item={t} C={C} D={D} />)}
                                    </div>
                                    {(techInsight.stageLabel || techInsight.mans != null) && (
                                        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 14 }}>
                                            {techInsight.stageLabel && <Chip color={techInsight.stage === 2 ? C.green : techInsight.stage === 4 ? C.rose : C.amber}>Weinstein: {techInsight.stageLabel}</Chip>}
                                            {techInsight.mans != null && <Chip color={techInsight.mans > 0 ? C.green : C.rose}>Mansfield RS {techInsight.mans.toFixed(2)}</Chip>}
                                        </div>
                                    )}
                                    {techInsight.evaluated < 8 && (
                                        <div style={{ fontSize: 11.5, color: D.muted, marginTop: 10, lineHeight: 1.5 }}>
                                            {8 - techInsight.evaluated} of 8 conditions can't be checked because the data isn't available for this stock.
                                        </div>
                                    )}
                                </Card>
                            </div>

                            <Fold D={D} title="More technical detail" hint={foot?.done ? `Momentum and volume readings, and ${foot.ids.length} active TechLens screen${foot.ids.length === 1 ? "" : "s"}` : "Momentum and volume readings, and TechLens screens"}>
                            <Card D={D}>
                                <CardTitle D={D} title="Latest technical readings"
                                    sub="Bands are general rules of thumb and are not adjusted for the stock's sector or volatility." />
                                <div className="ptd-tiles">
                                    {techTiles.map(t => <Tile key={t.label} label={t.label} value={t.value} band={t.band} status={t.status} C={C} D={D} />)}
                                </div>
                            </Card>

                            <Card D={D}>
                                <CardTitle D={D} title="Where it shows up"
                                    sub={`Live matches across the ${SCREEN_DEFS.length} technical screens in TechLens, Screens. Groups mirror that tab.`}
                                    right={foot && <Chip color={foot.done && foot.ids.length ? C.blue : D.muted}>{foot.done ? `${foot.ids.length} active` : `Checking ${foot.checked}/${SCREEN_DEFS.length}`}</Chip>} />
                                <div style={{ borderTop: `1px solid ${D.border}` }}>
                                    {SCREEN_GROUPS.map(g => {
                                        const defs = SCREEN_DEFS.filter(s => s.group === g.key);
                                        return <FootprintRow key={g.key} group={g} hits={defs.filter(s => footIds.has(s.id))} total={defs.length} color={C[g.colorKey]} D={D} />;
                                    })}
                                </div>
                                {foot?.done && foot.ids.length === 0 && (
                                    <div style={{ fontSize: 12.5, color: D.muted, marginTop: 12, lineHeight: 1.5 }}>Not flagged by any screen today. That is common, since most stocks don't meet any one set of criteria on a given day.</div>
                                )}
                            </Card>
                            </Fold>
                        </>
                    )}
                        </>
                    )}

                    {page === "peers" && <PeerSection key={symbol} symbol={symbol} D={D} C={C} onSelectTicker={onSelectTicker} />}

                    {page === "announcements" && <AnnouncementsSection key={nseSym} symbol={nseSym} company={raw?.name} D={D} C={C} />}

                    {page === "documents" && (
                        <StockDocuments key={nseSym} symbol={nseSym} company={raw?.name} D={D}
                            fyEnd={Number(String(latestAnnual?._period || "").slice(5, 7)) || 3} />
                    )}

                    <nav className="stk-next" aria-label="Continue reading">
                        {prevPage && <a href={hrefOf(prevPage.id)} onClick={nav(prevPage.id)}>Previous<b>{prevPage.label}</b></a>}
                        {nextPage && <a href={hrefOf(nextPage.id)} onClick={nav(nextPage.id)}>Next<b>{nextPage.label}</b></a>}
                    </nav>
                <div style={{ fontSize: 11.5, color: D.muted, lineHeight: 1.6, padding: "4px 4px 0" }}>
                    Scores and signals are generated automatically from reported financials and end-of-day, split-adjusted prices using fixed thresholds that are not adjusted for sector or business model. Technical readings describe past price behaviour and do not predict future moves. They are for information only and are not investment advice. TradeEdge is not SEBI registered.
                </div>
                </div>
            </main>
        </div>
    );
}
