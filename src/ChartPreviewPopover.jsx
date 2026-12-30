import { useState, useEffect, useLayoutEffect, useRef, useMemo, useId } from "react";
import { createPortal } from "react-dom";

// ─────────────────────────────────────────────────────────────────────────
// Shared stock chart: the "hover a row → see the chart" card on every stock
// table (TechLens Screens, Market Movers, Volume Shockers, RS Leaders, Trend
// Template) and the large interactive chart on the ticker page.
//
// This file is the single source of truth for:
//   - fetchWeeklyOHLCFromDB(ticker)   last 53 weekly candles, with averages
//   - fetchMansfieldRSFromDB / fetchQuarterlyFinancialsFromDB
//   - ChartCanvas                     the one renderer: price, volume, RS line
//   - MiniCandleChart                 small static version (price + volume)
//   - MansfieldRSChart                the RS line on its own (Watchlist)
//   - StockPriceChart                 large version: ranges, crosshair, readout
//   - QuarterlyPerformance            last four quarters
//   - ChartPreviewPopover             the floating card (portal to <body>)
//   - useChartRowPreview()            hover (desktop) / tap (touch) wiring
// ─────────────────────────────────────────────────────────────────────────

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;

const MONO = "'IBM Plex Mono', ui-monospace, Menlo, monospace";
const SANS = "'IBM Plex Sans', system-ui, sans-serif";

// Theme objects differ in shape between callers: StockDashboard's
// buildDashboardTheme() sets an explicit `T.isDark` boolean, while App.jsx's
// theme objects don't — they only carry `T.bg` and compare it against a
// known light-mode background. This resolver supports both without either
// caller needing to be reshaped, and without importing from either caller
// (which would create a circular import).
function _resolveIsDark(T) {
    if (typeof T?.isDark === "boolean") return T.isDark;
    const rgb = _hexToRgb(T?.bg);
    if (!rgb) return false;
    const channel = c => {
        const v = c / 255;
        return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    const luminance = 0.2126 * channel(rgb.r) + 0.7152 * channel(rgb.g) + 0.0722 * channel(rgb.b);
    return luminance < 0.32;
}

function _hexToRgb(hex) {
    if (!hex || typeof hex !== "string") return null;
    const m = hex.replace("#", "").match(/^([0-9a-f]{3}|[0-9a-f]{6})$/i);
    if (!m) return null;
    let h = m[1];
    if (h.length === 3) h = h.split("").map(c => c + c).join("");
    const num = parseInt(h, 16);
    return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 };
}

function _palette(isDark) {
    return isDark
        ? { pos: "#34d399", neg: "#fb7185", fast: "#f59e0b", slow: "#818cf8", onTag: "#07131f" }
        : { pos: "#16a34a", neg: "#e11d48", fast: "#d97706", slow: "#4f46e5", onTag: "#ffffff" };
}

// ─── DATA ─────────────────────────────────────────────────────────────────
// Every series is cached per ticker and concurrent callers share one request.
// "No data" (null) is cached; a failed request is not, so a network blip or
// timeout clears itself on the next hover instead of lasting the session.
function _makeSource(load) {
    const cache = new Map(), inFlight = new Map();
    const get = ticker => {
        if (cache.has(ticker)) return Promise.resolve(cache.get(ticker));
        if (inFlight.has(ticker)) return inFlight.get(ticker);
        const p = load(ticker)
            .then(v => { cache.set(ticker, v); return v; })
            .catch(() => null)
            .finally(() => inFlight.delete(ticker));
        inFlight.set(ticker, p);
        return p;
    };
    return { cache, inFlight, get };
}

async function _rest(path) {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
        headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
        signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const rows = await r.json();
    return Array.isArray(rows) ? rows : [];
}

// Most tickers trade on NSE, so try that first; fall back to BSE for
// BSE-only small/micro caps (e.g. OOONE).
async function _nseThenBse(pathFor, minRows) {
    for (const ex of ["NSE", "BSE"]) {
        const rows = await _rest(pathFor(ex));
        if (rows.length >= minRows) return rows;
    }
    return null;
}

function _monthsAgo(m) {
    const d = new Date();
    d.setMonth(d.getMonth() - m);
    return d.toISOString().slice(0, 10);
}

// Monday of the week a YYYY-MM-DD date falls in. UTC throughout, so the
// week never shifts with the viewer's time zone.
function _weekKey(date) {
    const d = new Date(`${String(date).slice(0, 10)}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    return d.toISOString().slice(0, 10);
}

// Daily rows → adjusted bars, oldest first.
//
// Back-adjusts O/H/L for splits/bonuses using adj_close / close. Without this
// a bonus shows up as a fake overnight crash: CUPID's 4:1 bonus (record date
// 9-Mar-2026) made the raw close jump from ~₹527 to ~₹105. The adjClose > 0
// check guards against bad upstream rows, one of which would otherwise drag
// the log scale to zero and squash every real candle.
function _adjustDaily(rows) {
    return [...rows].sort((a, b) => (a.date < b.date ? -1 : 1)).map(r => {
        const raw = Number(r.close), adj = r.adj_close != null ? Number(r.adj_close) : 0;
        const f = adj > 0 && raw > 0 ? adj / raw : 1;
        return {
            date: String(r.date).slice(0, 10),
            o: Number(r.open) * f, h: Number(r.high) * f, l: Number(r.low) * f,
            c: adj > 0 ? adj : raw, v: Number(r.volume) || 0,
        };
    }).filter(b => b.c > 0);
}

function _toWeekly(daily) {
    const out = [];
    for (const b of daily) {
        const key = _weekKey(b.date), w = out[out.length - 1];
        if (!w || w.date !== key) { out.push({ ...b, date: key }); continue; }
        if (b.h > w.h) w.h = b.h;
        if (b.l > 0 && b.l < w.l) w.l = b.l;
        w.c = b.c;
        w.v += b.v;
    }
    return out;
}

// Adds maFast / maSlow (average close) and vTyp (typical volume) to each bar.
// vTyp is a median, so one block deal does not distort it for the next 20 bars.
function _withAverages(bars, fast, slow, vol = 20) {
    const roll = (k, len) => {
        let sum = 0;
        return bars.map((b, i) => {
            sum += b[k];
            if (i >= len) sum -= bars[i - len][k];
            return i >= len - 1 ? sum / len : null;
        });
    };
    const f = roll("c", fast), s = roll("c", slow);
    const v = bars.map((_, i) => (i >= vol - 1 ? bars.slice(i - vol + 1, i + 1).map(b => b.v).sort((a, b) => a - b)[vol >> 1] : null));
    return bars.map((b, i) => ({ ...b, maFast: f[i], maSlow: s[i], vTyp: v[i] }));
}

// ~20 months of daily rows gives a year on screen plus the run-up that the
// 30-week and 200-day averages need, so the lines start at the left edge.
const _prices = _makeSource(async ticker => {
    const rows = await _nseThenBse(ex => `stock_prices_daily?ticker=eq.${encodeURIComponent(ticker)}&exchange=eq.${ex}`
        + `&date=gte.${_monthsAgo(20)}&select=date,open,high,low,close,adj_close,volume&order=date.desc&limit=450`, 5);
    if (!rows) return null;
    const daily = _adjustDaily(rows);
    if (daily.length < 5) return null;
    const yearAgo = _weekKey(_monthsAgo(12));
    return {
        daily: _withAverages(daily, 50, 200),
        weekly: _withAverages(_toWeekly(daily), 10, 30).filter(w => w.date >= yearAgo),
    };
});

const _mansfield = _makeSource(async ticker => {
    const rows = await _nseThenBse(ex => `indicators?ticker=eq.${encodeURIComponent(ticker)}&exchange=eq.${ex}`
        + `&date=gte.${_monthsAgo(12)}&select=date,mansfield_rs&order=date.asc&limit=400`, 2);
    const series = (rows || [])
        .filter(r => r.mansfield_rs != null && Number.isFinite(Number(r.mansfield_rs)))
        .map(r => ({ date: String(r.date).slice(0, 10), v: Number(r.mansfield_rs) }));
    return series.length >= 2 ? series : null;
});

// Growth comes from company_quarterly_financials. That table has no profit
// amount, and its profit growth has the wrong sign whenever the earlier quarter
// was a loss (loss to profit is stored as a fall), so the amounts are read from
// company_financials and matched by quarter. If that lookup fails, the strip
// falls back to the stored percentages.
const _qLabel = period => {
    const y = Number(String(period).slice(0, 4)), m = Number(String(period).slice(5, 7));
    return y && m ? `Q${Math.floor(((m + 8) % 12) / 3) + 1} FY${String(m >= 4 ? y + 1 : y).slice(2)}` : null;
};
const _qName = r => String(r.quarter || _qLabel(r.period) || "–").replace(/\s*FY\s*(?:20)?(?=\d\d)/i, " FY");

const _quarters = _makeSource(async ticker => {
    const enc = encodeURIComponent(ticker);
    const [rows, fin] = await Promise.all([
        _rest(`company_quarterly_financials?ticker=eq.${enc}&select=period,quarter,revenue,qoq_rev_growth,yoy_rev_growth,qoq_pat_growth,yoy_pat_growth&order=period.desc&limit=4`),
        _rest(`company_financials?ticker=eq.${enc}&select=inc_quarterly&limit=1`).catch(() => []),
    ]);
    if (!rows.length) return null;
    let inc = fin[0]?.inc_quarterly;
    if (typeof inc === "string") { try { inc = JSON.parse(inc); } catch { inc = null; } }
    const pat = new Map((Array.isArray(inc) ? inc : []).filter(q => _num(q.NetIncome) != null).map(q => [_qLabel(q._period), Number(q.NetIncome)]));
    const back = (label, k) => { // the quarter k quarters before label
        const m = /^Q(\d) FY(\d\d)$/.exec(label);
        if (!m) return null;
        const i = Number(m[2]) * 4 + Number(m[1]) - 1 - k;
        return pat.get(`Q${(i % 4) + 1} FY${String(Math.floor(i / 4)).padStart(2, "0")}`) ?? null;
    };
    return rows.map(r => {
        const label = _qName(r);
        return { ...r, pat: pat.get(label) ?? null, patPrevQ: back(label, 1), patPrevY: back(label, 4) };
    });
});

export const fetchWeeklyOHLCFromDB = ticker => _prices.get(ticker).then(d => d?.weekly ?? null);
export const fetchMansfieldRSFromDB = ticker => _mansfield.get(ticker);
export const fetchQuarterlyFinancialsFromDB = ticker => _quarters.get(ticker);

// Start all three requests for a ticker page before its chart mounts.
export function warmStockChart(ticker) {
    if (!ticker) return;
    _prices.get(ticker); _mansfield.get(ticker); _quarters.get(ticker);
}

// True if this ticker's candles are cached or already being fetched.
export function isWeeklyChartWarm(ticker) {
    return _prices.cache.has(ticker) || _prices.inFlight.has(ticker);
}

// Reads the cache during render, so a warm ticker paints on the first frame
// and one ticker's data can never flash under another ticker's name.
function useSource(source, ticker) {
    const [settled, setSettled] = useState(null);
    useEffect(() => {
        if (!ticker || source.cache.has(ticker)) return undefined;
        let off = false;
        source.get(ticker).then(() => { if (!off) setSettled(ticker); });
        return () => { off = true; };
    }, [source, ticker]);
    if (source.cache.has(ticker)) return { data: source.cache.get(ticker), loading: false };
    return { data: null, loading: !!ticker && settled !== ticker };
}

// ── Global prefetch queue ───────────────────────────────────────────────
// Every caller (TechLens/Screens tables, Market Movers, Volume Shockers, RS
// Leaders, Trend Template) routes through ONE shared queue instead of each
// firing its own independent staggered burst of requests. This matters most
// on the Dashboard page, where several of these tables mount at the same
// time (Movers + RS Leaders + Trend Template all render together on
// desktop) — without a shared queue, each table's prefetch effect would
// fire its own 80ms-staggered burst in parallel, multiplying total
// concurrent requests by however many tables happen to be mounted. Routing
// everything through one queue means the total number of in-flight
// prefetch requests stays bounded no matter how many tables ask at once.
const _prefetchQueue = [];
const _prefetchQueued = new Set(); // tickers already queued (or in-flight), so repeat calls across tables don't double-enqueue
let _prefetchPumpTimer = null;
const PREFETCH_STAGGER_MS = 90;

function _pumpPrefetchQueue() {
    if (_prefetchQueue.length === 0) { _prefetchPumpTimer = null; return; }
    const ticker = _prefetchQueue.shift();
    _prefetchQueued.delete(ticker);
    if (!isWeeklyChartWarm(ticker)) fetchWeeklyOHLCFromDB(ticker);
    _prefetchPumpTimer = setTimeout(_pumpPrefetchQueue, PREFETCH_STAGGER_MS);
}

// Queue weekly candles to be pre-fetched for a list of tickers so the hover
// popover feels instant. Call from a useEffect keyed on the visible rows.
//
// - Deduped and rate-limited through one shared, cross-table queue (see
//   above) rather than firing an independent burst per caller.
// - Skipped entirely on touch devices by default: touch has no hover, so
//   the popover there only opens on tap — pre-warming buys nothing and just
//   spends the person's mobile data. Pass `skipOnTouch: false` to override.
export function prefetchWeeklyCharts(tickers, { limit = 10, skipOnTouch = true } = {}) {
    if (skipOnTouch && typeof window !== "undefined" && window.matchMedia?.("(hover: none)").matches) {
        return;
    }
    (tickers || []).slice(0, limit).filter(Boolean).forEach(ticker => {
        if (isWeeklyChartWarm(ticker) || _prefetchQueued.has(ticker)) return;
        _prefetchQueued.add(ticker);
        _prefetchQueue.push(ticker);
    });
    if (!_prefetchPumpTimer && _prefetchQueue.length > 0) {
        _prefetchPumpTimer = setTimeout(_pumpPrefetchQueue, PREFETCH_STAGGER_MS);
    }
}

// ─── FORMATTING ───────────────────────────────────────────────────────────
const _MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const _num = v => (v != null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
const _price = v => Number(v).toLocaleString("en-IN", { maximumFractionDigits: v >= 1000 ? 0 : v >= 100 ? 1 : 2 });
const _axis = v => Number(v).toLocaleString("en-IN", { maximumFractionDigits: v >= 100 ? 0 : v >= 10 ? 1 : 2 });
const _vol = v => (v >= 1e7 ? `${(v / 1e7).toFixed(1)}Cr` : v >= 1e5 ? `${(v / 1e5).toFixed(1)}L` : v >= 1000 ? `${(v / 1000).toFixed(0)}K` : String(Math.round(v)));
const _signed = (v, d = 1) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(d)}`;
const _pct = (v, d = 1) => `${_signed(v, d)}%`;
const _day = s => `${Number(s.slice(8, 10))} ${_MON[Number(s.slice(5, 7)) - 1]} ${s.slice(0, 4)}`;
const _rsNum = v => _signed(v, Math.abs(v) >= 100 ? 0 : 1);

// Round gridline values. Wide ranges step by ratio, narrow ones by amount,
// so both land on numbers people recognise on a log scale.
function _priceTicks(lo, hi, max) {
    let t = [];
    if (hi / lo >= 2.2) {
        for (let m = 10 ** Math.floor(Math.log10(lo)); m <= hi; m *= 10) for (const k of [1, 1.5, 2, 3, 4, 5, 7]) t.push(m * k);
    } else {
        const raw = (hi - lo) / max, mag = 10 ** Math.floor(Math.log10(raw)), f = raw / mag;
        const step = (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * mag;
        for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) t.push(v);
    }
    t = t.filter(v => v >= lo && v <= hi);
    while (t.length > max) t = t.filter((_, i) => i % 2 === 0);
    return t;
}

// RS readings lined up with the bars, so all three panels share one time axis.
function _alignRS(bars, series, weekly) {
    if (!series) return null;
    const m = new Map(series.map(s => [weekly ? _weekKey(s.date) : s.date, s.v])); // last reading in a week wins
    let last = null;
    const out = bars.map(b => { const v = m.get(b.date); if (v != null) last = v; return last; });
    return out.filter(v => v != null).length >= 2 ? out : null;
}

const _path = (vals, x, y) => {
    let d = "", pen = false;
    vals.forEach((v, i) => { if (v == null) { pen = false; return; } d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`; pen = true; });
    return d;
};

// ─── CHART ────────────────────────────────────────────────────────────────
// Price (log scale, so ₹80→₹160 looks the same as ₹160→₹320), volume and the
// RS line in one SVG on one time axis. Panel titles sit in their own band
// above each panel and never on top of the data.
function ChartCanvas({ bars, rs, T, width, priceH, volH, rsH, large = false, hi = null }) {
    const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
    const isDark = _resolveIsDark(T), P = _palette(isDark);
    const ok = bars.filter(b => b.h > 0 && b.l > 0 && Number.isFinite(b.h) && Number.isFinite(b.l));
    if (!ok.length || width < 80) return null;

    const fs = large ? 11 : 9.5, axisW = large ? 58 : 44, band = large ? 22 : 17;
    const plotW = width - axisW, n = bars.length, slot = plotW / n;
    const bodyW = Math.max(1.5, Math.min(large ? 11 : 6, slot * 0.64));
    const x = i => (i + 0.5) * slot;

    const inRange = bars.flatMap(b => [b.maFast, b.maSlow]).filter(v => v > 0);
    const lo = Math.min(...ok.map(b => b.l), ...inRange) * 0.985;
    const top = Math.max(...ok.map(b => b.h), ...inRange) * 1.015;
    const span = Math.log(top / lo) || 1;
    const y = v => 4 + (1 - Math.log(Math.max(v, lo) / lo) / span) * (priceH - 8);

    const volTop = priceH + band, volBase = volTop + volH;
    // One block deal must not flatten a year of volume: the scale stops at 2.5x
    // the 90th-percentile bar, and anything taller is cut with a notch.
    const sortedV = bars.map(b => b.v).sort((a, b) => a - b), peak = sortedV[n - 1];
    const vMax = Math.max(1, Math.min(peak, (sortedV[Math.floor((n - 1) * 0.9)] || peak) * 2.5));
    const vy = v => volBase - Math.min(1, v / vMax) * volH;

    const hasRS = !!rs && rsH > 0;
    const rsTop = volBase + (hasRS ? band : 0), rsBase = rsTop + (hasRS ? rsH : 0);
    const rsVals = hasRS ? rs.filter(v => v != null) : [];
    const rMin = Math.min(0, ...rsVals), rMax = Math.max(0, ...rsVals), rSpan = (rMax - rMin) || 1;
    const ry = v => rsTop + 3 + (1 - (v - rMin) / rSpan) * (rsH - 6);
    const height = rsBase + (large ? 24 : 18);

    const last = bars[n - 1], lastY = y(last.c);
    const lastUp = last.c >= (n > 1 ? bars[n - 2].c : last.o);
    const ticks = _priceTicks(lo, top, large ? 6 : 4);

    // Month starts, thinned to what fits. January reads as the year.
    const starts = bars.map((b, i) => ({ i, m: Number(b.date.slice(5, 7)) - 1, y: b.date.slice(0, 4), key: b.date.slice(0, 7) }))
        .filter((b, k) => k > 0 && b.key !== bars[k - 1].date.slice(0, 7));
    const perMonth = starts.length > 1 ? (x(starts[starts.length - 1].i) - x(starts[0].i)) / (starts.length - 1) : plotW;
    const every = [1, 2, 3, 6].find(k => perMonth * k >= (large ? 62 : 42)) || 6;
    const months = starts.filter(s => s.m % every === 0 && x(s.i) > 14 && x(s.i) < plotW - 12);

    const at = hi != null ? hi : n - 1;
    const rsNow = hasRS ? rs[at] : null;
    const text = { fontFamily: MONO, fontSize: fs, fill: T.muted };
    const title = { fontFamily: SANS, fontSize: fs, fill: T.muted, fontWeight: 500 };
    const rsLine = hasRS ? _path(rs, x, ry) : "";
    const first = hasRS ? rs.findIndex(v => v != null) : 0;
    const zero = hasRS ? ry(0) : 0;

    return (
        <svg width={width} height={height} style={{ display: "block" }} aria-hidden="true">
            {hasRS && (
                <defs>
                    {["a", "b"].map(k => (
                        <clipPath key={k} id={`${uid}${k}`}>
                            <rect x="0" width={plotW} y={k === "a" ? rsTop - 4 : zero} height={Math.max(0, k === "a" ? zero - rsTop + 4 : rsBase - zero + 4)} />
                        </clipPath>
                    ))}
                </defs>
            )}

            {months.map(m => (
                <g key={m.key}>
                    <line x1={x(m.i)} x2={x(m.i)} y1={0} y2={rsBase} stroke={T.border} strokeWidth="1" opacity="0.55" />
                    <text x={x(m.i)} y={height - 5} textAnchor="middle" {...text} fontFamily={SANS}>{m.m === 0 ? m.y : _MON[m.m]}</text>
                </g>
            ))}
            {ticks.map(v => (
                <g key={v}>
                    <line x1="0" x2={plotW} y1={y(v)} y2={y(v)} stroke={T.border} strokeWidth="1" opacity="0.55" />
                    {Math.abs(y(v) - lastY) > fs + 3 && <text x={plotW + 7} y={y(v) + fs * 0.35} {...text}>{_axis(v)}</text>}
                </g>
            ))}

            {/* Price */}
            {bars.map((b, i) => {
                if (!(b.o > 0 && b.h > 0 && b.l > 0)) return null;
                const clr = b.c >= b.o ? P.pos : P.neg, t = y(Math.max(b.o, b.c)), btm = y(Math.min(b.o, b.c));
                return (
                    <g key={i} fill={clr}>
                        <rect x={x(i) - 0.5} y={y(b.h)} width="1" height={Math.max(1, y(b.l) - y(b.h))} opacity="0.75" />
                        <rect x={x(i) - bodyW / 2} y={t} width={bodyW} height={Math.max(1.2, btm - t)} rx={bodyW > 4 ? 1 : 0.4} />
                    </g>
                );
            })}
            <path d={_path(bars.map(b => b.maSlow), x, y)} fill="none" stroke={P.slow} strokeWidth={large ? 1.75 : 1.4} strokeLinejoin="round" strokeLinecap="round" />
            <path d={_path(bars.map(b => b.maFast), x, y)} fill="none" stroke={P.fast} strokeWidth={large ? 1.75 : 1.4} strokeLinejoin="round" strokeLinecap="round" />
            <line x1="0" x2={plotW} y1={lastY} y2={lastY} stroke={lastUp ? P.pos : P.neg} strokeWidth="1" strokeDasharray="2 3" opacity="0.7" />
            <rect x={plotW + 1} y={lastY - fs * 0.8} width={axisW - 1} height={fs * 1.6} rx="4" fill={lastUp ? P.pos : P.neg} />
            <text x={plotW + 7} y={lastY + fs * 0.35} fontFamily={MONO} fontSize={fs} fontWeight="600" fill={P.onTag}>{_axis(last.c)}</text>

            {/* Volume: bars at 1.5x typical or more are drawn solid */}
            <text x="0" y={volTop - 5} {...title}>Volume</text>
            <text x={plotW + 7} y={volTop + fs * 0.6} {...text}>{_vol(vMax)}</text>
            {bars.map((b, i) => (
                <rect key={i} x={x(i) - bodyW / 2} y={Math.min(volBase - 1, vy(b.v))} width={bodyW} height={Math.max(1, volBase - vy(b.v))}
                    fill={b.c >= b.o ? P.pos : P.neg} opacity={b.vTyp && b.v >= b.vTyp * 1.5 ? 0.9 : 0.38} rx={bodyW > 4 ? 1 : 0} />
            ))}
            {bars.map((b, i) => b.v > vMax && (
                <line key={i} x1={x(i) - bodyW / 2 - 1.5} x2={x(i) + bodyW / 2 + 1.5} y1={volTop + 7} y2={volTop + 4} stroke={T.card} strokeWidth="2" />
            ))}
            <path d={_path(bars.map(b => b.vTyp), x, vy)} fill="none" stroke={T.muted} strokeWidth="1" opacity="0.8" strokeLinejoin="round" />

            {/* RS line: green while ahead of the market, red while behind */}
            {hasRS && (
                <g>
                    <text x="0" y={rsTop - 5} {...title}>RS line{rsNow != null && !large ? `, ${rsNow >= 0 ? "ahead of" : "behind"} the market` : ""}</text>
                    <line x1="0" x2={plotW} y1={zero} y2={zero} stroke={T.muted} strokeWidth="1" strokeDasharray="2 3" opacity="0.6" />
                    {[["a", P.pos], ["b", P.neg]].map(([k, clr]) => (
                        <g key={k} clipPath={`url(#${uid}${k})`}>
                            <path d={`${rsLine}L${x(n - 1)},${zero}L${x(first)},${zero}Z`} fill={clr} opacity={isDark ? 0.16 : 0.12} />
                            <path d={rsLine} fill="none" stroke={clr} strokeWidth={large ? 2 : 1.6} strokeLinejoin="round" strokeLinecap="round" />
                        </g>
                    ))}
                    {rsNow != null && <circle cx={x(at)} cy={ry(rsNow)} r={large ? 4 : 3} fill={rsNow >= 0 ? P.pos : P.neg} stroke={T.card} strokeWidth="1.5" />}
                    {rsNow != null && <text x={plotW + 7} y={Math.min(rsBase, Math.max(rsTop + fs * 0.7, ry(rsNow) + fs * 0.35))} {...text} fill={T.text} fontWeight="600">{_rsNum(rsNow)}</text>}
                </g>
            )}

            {hi != null && (
                <g>
                    <line x1={x(hi)} x2={x(hi)} y1={0} y2={rsBase} stroke={T.text} strokeWidth="1" opacity="0.45" />
                    <circle cx={x(hi)} cy={y(bars[hi].c)} r="3.5" fill={T.text} stroke={T.card} strokeWidth="1.5" />
                </g>
            )}
        </svg>
    );
}

// Small static chart, for any table or card that already has its candles.
export function MiniCandleChart({ candles, T, width = 250, height = 112 }) {
    const bars = useMemo(() => (candles?.length && !("maFast" in candles[0]) ? _withAverages(candles, 10, 30) : candles), [candles]);
    if (!bars || bars.length < 4) return null;
    return <ChartCanvas bars={bars} rs={null} T={T} width={width} priceH={height} volH={28} rsH={0} />;
}

// RS line on its own, daily, for cards that show it without the candles (Watchlist).
export function MansfieldRSChart({ series, T, width = 258, height = 54 }) {
    const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
    if (!series || series.length < 2) return null;
    const isDark = _resolveIsDark(T), P = _palette(isDark);
    const vals = series.map(s => s.v), n = vals.length, now = vals[n - 1];
    const plotW = Math.max(20, width - 44), top = 16, base = height - 3;
    const lo = Math.min(0, ...vals), span = (Math.max(0, ...vals) - lo) || 1;
    const x = i => (i / (n - 1)) * (plotW - 4), y = v => top + 3 + (1 - (v - lo) / span) * (base - top - 6);
    const zero = y(0), line = _path(vals, x, y);
    return (
        <svg width={width} height={height} style={{ display: "block" }} role="img" aria-label={`RS line, now ${_rsNum(now)}, ${now >= 0 ? "ahead of" : "behind"} the market`}>
            <defs>
                <clipPath id={`${uid}a`}><rect x="0" y={top - 2} width={plotW} height={Math.max(0, zero - top + 2)} /></clipPath>
                <clipPath id={`${uid}b`}><rect x="0" y={zero} width={plotW} height={Math.max(0, base - zero + 3)} /></clipPath>
            </defs>
            <text x="0" y="9" fontFamily={SANS} fontSize="9.5" fontWeight="500" fill={T.muted}>RS line, {now >= 0 ? "ahead of" : "behind"} the market</text>
            <line x1="0" x2={plotW} y1={zero} y2={zero} stroke={T.muted} strokeWidth="1" strokeDasharray="2 3" opacity="0.6" />
            {[["a", P.pos], ["b", P.neg]].map(([k, clr]) => (
                <g key={k} clipPath={`url(#${uid}${k})`}>
                    <path d={`${line}L${x(n - 1)},${zero}L0,${zero}Z`} fill={clr} opacity={isDark ? 0.16 : 0.12} />
                    <path d={line} fill="none" stroke={clr} strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" />
                </g>
            ))}
            <circle cx={x(n - 1)} cy={y(now)} r="3" fill={now >= 0 ? P.pos : P.neg} />
            <text x={plotW + 7} y={Math.max(top + 7, y(now) + 3.5)} fontFamily={MONO} fontSize="9.5" fontWeight="600" fill={T.text}>{_rsNum(now)}</text>
        </svg>
    );
}

function LineKey({ color, children, T, size = 10.5 }) {
    return (
        <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: size, color: T.subtext || T.muted, whiteSpace: "nowrap" }}>
            <span style={{ width: 12, height: 2, borderRadius: 2, background: color }} />{children}
        </span>
    );
}

const Bone = ({ T, h, w = "100%", r = 6, style }) => (
    <div className="scp-bone" style={{ height: h, width: w, borderRadius: r, background: T.border, ...style }} />
);

const _css = `
@keyframes scpIn { from { opacity: 0; transform: translateY(4px) scale(.985); } to { opacity: 1; transform: none; } }
@keyframes scpPulse { 0%, 100% { opacity: .75; } 50% { opacity: .35; } }
.scp-card { animation: scpIn .16s cubic-bezier(.2,.8,.2,1) both; transition: top .18s cubic-bezier(.2,.8,.2,1), left .18s cubic-bezier(.2,.8,.2,1); }
.scp-bone { animation: scpPulse 1.3s ease-in-out infinite; }
.scp-plot:focus-visible { outline: 2px solid #34d399; outline-offset: 4px; border-radius: 6px; }
@media (prefers-reduced-motion: reduce) { .scp-card, .scp-bone { animation: none; transition: none; } }`;

// ─── LARGE CHART (ticker page) ────────────────────────────────────────────
// 3M and 6M are daily candles, 1Y is weekly. Point, drag or use the arrow keys
// to read any bar; the readout replaces a floating tooltip so nothing covers
// the candles. `returns` puts each range's return on its button. `fallback`
// renders when the ticker has no price rows.
const _RANGES = [["3M", 3], ["6M", 6], ["1Y", 12]];
export function StockPriceChart({ ticker, T, returns = {}, fallback = null }) {
    const prices = useSource(_prices, ticker), rsSrc = useSource(_mansfield, ticker);
    const [range, setRange] = useState("1Y");
    const [hi, setHi] = useState(null);
    const [w, setW] = useState(0);
    const box = useRef(null);
    useLayoutEffect(() => {
        const el = box.current;
        if (!el) return undefined;
        setW(el.clientWidth);
        if (typeof ResizeObserver === "undefined") return undefined;
        const ro = new ResizeObserver(() => setW(el.clientWidth));
        ro.observe(el);
        return () => ro.disconnect();
    }, [prices.loading, !!prices.data]);
    useEffect(() => { setHi(null); }, [ticker, range]);

    const weekly = range === "1Y";
    const bars = useMemo(() => {
        if (!prices.data) return [];
        if (weekly) return prices.data.weekly;
        const from = _monthsAgo(_RANGES.find(r => r[0] === range)[1]);
        return prices.data.daily.filter(b => b.date >= from);
    }, [prices.data, range, weekly]);
    const rs = useMemo(() => _alignRS(bars, rsSrc.data, weekly), [bars, rsSrc.data, weekly]);

    const P = _palette(_resolveIsDark(T));
    if (!prices.loading && !prices.data) return fallback;

    const n = bars.length, small = w > 0 && w < 520;
    const axisW = 58, i = hi != null && hi < n ? hi : null;
    const cur = n ? bars[i ?? n - 1] : null, prev = n ? bars[(i ?? n - 1) - 1] : null;
    const chg = cur && prev ? (cur.c / prev.c - 1) * 100 : null;
    const pick = clientX => {
        const r = box.current.getBoundingClientRect();
        setHi(Math.max(0, Math.min(n - 1, Math.floor(((clientX - r.left) / (r.width - axisW)) * n))));
    };
    const onKey = e => {
        const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
        if (e.key === "Escape") setHi(null);
        if (!step) return;
        e.preventDefault();
        setHi(h => Math.max(0, Math.min(n - 1, (h ?? n - 1) + step)));
    };
    const read = (label, value) => <span key={label} style={{ whiteSpace: "nowrap" }}><span style={{ color: T.muted, fontFamily: SANS }}>{label}</span> {value}</span>;

    return (
        <div>
            <style>{_css}</style>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "10px 16px", marginBottom: 12 }}>
                <div role="group" aria-label="Chart range" style={{ display: "inline-flex", gap: 2, padding: 3, borderRadius: 10, border: `1px solid ${T.border}` }}>
                    {_RANGES.map(([k]) => {
                        const on = k === range, r = _num(returns[k]);
                        return (
                            <button key={k} type="button" aria-pressed={on} onClick={() => setRange(k)} style={{
                                display: "inline-flex", alignItems: "baseline", gap: 7, padding: "6px 11px", border: 0, borderRadius: 7, cursor: "pointer",
                                background: on ? T.border : "transparent", color: on ? T.text : T.subtext, fontFamily: SANS, fontSize: 12.5, fontWeight: 600,
                            }}>
                                {k}{r != null && <span style={{ fontFamily: MONO, fontSize: 11.5, color: r >= 0 ? P.pos : P.neg }}>{_pct(r)}</span>}
                            </button>
                        );
                    })}
                </div>
                <div style={{ display: "flex", gap: 14 }}>
                    <LineKey T={T} size={12} color={P.fast}>{weekly ? "10-week" : "50-day"} avg</LineKey>
                    <LineKey T={T} size={12} color={P.slow}>{weekly ? "30-week" : "200-day"} avg</LineKey>
                </div>
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "2px 14px", minHeight: small ? 40 : 20, marginBottom: 8, fontFamily: MONO, fontSize: 12, color: T.text }}>
                {cur && <>
                    <span style={{ fontFamily: SANS, color: T.subtext, whiteSpace: "nowrap" }}>{weekly ? "Week of " : ""}{_day(cur.date)}</span>
                    {!small && <>{read("O", _price(cur.o))}{read("H", _price(cur.h))}{read("L", _price(cur.l))}</>}
                    {read("C", _price(cur.c))}
                    {chg != null && <span style={{ color: chg >= 0 ? P.pos : P.neg, whiteSpace: "nowrap" }}>{chg >= 0 ? "▲" : "▼"} {Math.abs(chg).toFixed(2)}%</span>}
                    {read("Vol", _vol(cur.v))}
                </>}
            </div>
            {prices.loading ? <Bone T={T} h={small ? 318 : 368} r={10} /> : (
                <div ref={box} className="scp-plot" tabIndex={0} role="img" onKeyDown={onKey}
                    aria-label={`${ticker} ${range} ${weekly ? "weekly" : "daily"} candles with volume${rs ? " and RS line" : ""}. Use the left and right arrow keys to read each bar.`}
                    onPointerMove={e => pick(e.clientX)} onPointerDown={e => pick(e.clientX)}
                    onPointerLeave={() => setHi(null)} onBlur={() => setHi(null)}
                    style={{ touchAction: "pan-y", cursor: "crosshair", minHeight: small ? 318 : 368 }}>
                    {w > 0 && <ChartCanvas bars={bars} rs={rs} T={T} width={w} large hi={i}
                        priceH={(small ? 160 : 210) + (rs || rsSrc.loading ? 0 : small ? 70 : 74)} volH={small ? 40 : 40} rsH={small ? 54 : 54} />}
                </div>
            )}
        </div>
    );
}

// ─── LAST FOUR QUARTERS ───────────────────────────────────────────────────
// Oldest to newest, the same direction as the chart, with the latest quarter
// highlighted. Swings beyond 999% come from a tiny base and are capped.
export function QuarterlyPerformance({ rows, T, large = false }) {
    if (!rows?.length) return null;
    const P = _palette(_resolveIsDark(T)), q = [...rows].reverse();
    const maxRev = Math.max(1, ...q.map(r => _num(r.revenue) || 0));
    const fs = large ? 12 : 10.5, py = large ? 5 : 3;
    const g = v => {
        const x = _num(v);
        if (x == null) return <span style={{ color: T.muted }}>–</span>;
        return <span title={_pct(x)} style={{ color: x >= 0 ? P.pos : P.neg }}>{Math.abs(x) > 999 ? (x > 0 ? ">999%" : "<−999%") : _pct(x, Math.abs(x) >= 100 ? 0 : 1)}</span>;
    };
    // A percentage means nothing across a loss, so those cells say what happened instead.
    const pg = (r, k, prev) => {
        const now = r.pat, pct = _num(r[k]);
        if (now == null) return pct < -100 ? <span style={{ color: T.muted }}>{_pct(pct, 0)}</span> : g(pct); // could be either way round
        const say = (t, good) => <span style={{ fontFamily: SANS, color: good ? P.pos : P.neg }}>{t}</span>;
        if (prev != null) {
            if (prev > 0 && now >= 0) return g((now / prev - 1) * 100);
            if (prev > 0) return say("To loss", false);
            return now >= 0 ? say("To profit", true) : now >= prev ? say("Less loss", true) : say("More loss", false);
        }
        // Earlier quarter not on record: stored growth is now / earlier - 1, so below -100% the sign changed.
        if (pct == null) return g(null);
        if (pct < -100) return now >= 0 ? say("To profit", true) : say("To loss", false);
        return now < 0 ? (pct <= 0 ? say("Less loss", true) : say("More loss", false)) : g(pct);
    };
    const tint = _resolveIsDark(T) ? "rgba(148,163,184,0.12)" : "rgba(15,23,42,0.045)";
    // The app styles every th globally (background, capitals, underline), so reset those here.
    const reset = { background: "transparent", border: 0, boxShadow: "none", textTransform: "none", letterSpacing: "normal", position: "static" };
    const cell = (last, end) => ({
        ...reset,
        padding: `${py}px ${large ? 5 : 6}px`, textAlign: "right", whiteSpace: "nowrap", fontFamily: MONO, fontSize: fs, fontWeight: last ? 600 : 400, color: T.text,
        background: last ? tint : "transparent", ...(last && end ? { borderRadius: end === "top" ? "6px 6px 0 0" : "0 0 6px 6px" } : {}),
    });
    const head = { ...reset, padding: `${py}px 0`, textAlign: "left", fontFamily: SANS, fontSize: fs, fontWeight: 400, color: T.subtext || T.muted, whiteSpace: "nowrap" };
    const hasPat = q.some(r => r.pat != null);
    const lines = [
        ["Sales YoY", r => g(r.yoy_rev_growth)], ["Sales QoQ", r => g(r.qoq_rev_growth)],
        ...(hasPat ? [["Profit, ₹ Cr", r => (r.pat == null ? "–" : <span style={{ color: r.pat < 0 ? P.neg : T.text }}>{r.pat < 0 ? "−" : ""}{Math.abs(r.pat).toLocaleString("en-IN", { maximumFractionDigits: Math.abs(r.pat) < 100 ? 1 : 0 })}</span>)]] : []),
        ["Profit YoY", r => pg(r, "yoy_pat_growth", r.patPrevY)], ["Profit QoQ", r => pg(r, "qoq_pat_growth", r.patPrevQ)],
    ];
    return (
        <table style={{ width: "100%", borderCollapse: "separate", borderSpacing: 0, fontVariantNumeric: "tabular-nums" }}>
            <thead><tr>
                <th scope="col" style={{ ...head, fontWeight: 600, color: T.text }}>Quarterly</th>
                {q.map((r, i) => <th key={i} scope="col" style={{ ...cell(i === q.length - 1, "top"), fontFamily: SANS, fontWeight: i === q.length - 1 ? 600 : 500, color: i === q.length - 1 ? T.text : T.muted }}>{_qName(r)}</th>)}
            </tr></thead>
            <tbody>
                <tr>
                    <th scope="row" style={head}>Sales, ₹ Cr</th>
                    {q.map((r, i) => {
                        const v = _num(r.revenue);
                        return (
                            <td key={i} style={cell(i === q.length - 1)}>
                                {v == null ? "–" : Math.round(v).toLocaleString("en-IN")}
                                <span style={{ display: "block", height: 3, marginTop: 2, borderRadius: 2, marginLeft: "auto", width: `${Math.max(4, ((v || 0) / maxRev) * 100)}%`, background: P.slow, opacity: i === q.length - 1 ? 1 : 0.45 }} />
                            </td>
                        );
                    })}
                </tr>
                {lines.map(([label, show], li) => (
                    <tr key={label}>
                        <th scope="row" style={head}>{label}</th>
                        {q.map((r, i) => <td key={i} style={cell(i === q.length - 1, li === lines.length - 1 ? "bottom" : null)}>{show(r)}</td>)}
                    </tr>
                ))}
            </tbody>
        </table>
    );
}

// Same strip, fetching its own rows. Renders nothing when there are none.
export function QuarterlyPerformanceFor({ ticker, T, style }) {
    const { data, loading } = useSource(_quarters, ticker);
    if (!loading && !data) return null;
    return <div style={style}>{loading ? <Bone T={T} h={176} r={10} /> : <QuarterlyPerformance rows={data} T={T} large />}</div>;
}

// ─── HOVER CARD ───────────────────────────────────────────────────────────
// `row` only needs a `ticker`; name, close/ltp and rs_rating are used when
// present, so it works across differently-shaped table rows.
export function ChartPreviewPopover({ ticker, row = {}, T, anchorRect, nameMap, industryMap }) {
    const prices = useSource(_prices, ticker), rsSrc = useSource(_mansfield, ticker), fin = useSource(_quarters, ticker);
    const isDark = _resolveIsDark(T), P = _palette(isDark);
    const bars = prices.data?.weekly;
    const hasChart = bars?.length >= 4;
    const rs = useMemo(() => (bars ? _alignRS(bars, rsSrc.data, true) : null), [bars, rsSrc.data]);

    const GAP = 12, EDGE = 8, PAD = 16;
    const vw = window.innerWidth, vh = window.innerHeight;
    const popW = Math.min(372, vw - EDGE * 2), short = vh < 640;

    // Position from the card's real height, so it stays centred on the row and
    // inside the viewport whatever data the stock has.
    const ref = useRef(null);
    const [popH, setPopH] = useState(short ? 520 : 570);
    useLayoutEffect(() => { const h = ref.current?.offsetHeight; if (h && h !== popH) setPopH(h); });
    const right = vw - anchorRect.right - GAP, leftRoom = anchorRect.left - GAP;
    const wanted = right >= popW || right >= leftRoom ? anchorRect.right + GAP : anchorRect.left - GAP - popW;
    const left = Math.max(EDGE, Math.min(wanted, vw - popW - EDGE));
    const top = Math.max(EDGE, Math.min((anchorRect.top + anchorRect.bottom) / 2 - popH / 2, vh - popH - EDGE));

    const last = hasChart ? bars[bars.length - 1] : null, prev = hasChart ? bars[bars.length - 2] : null;
    const week = last && prev ? (last.c / prev.c - 1) * 100 : null;
    const shown = last?.c ?? _num(row.close ?? row.ltp);
    const name = nameMap?.[ticker] || row.name;
    const vs = v => (last && v ? (last.c / v - 1) * 100 : null);
    const high = hasChart ? Math.max(...bars.map(b => b.h).filter(Number.isFinite)) : null;
    const rating = _num(row.rs_rating);
    const stats = [
        ["From 52W high", vs(high), true], ["Vs 10W avg", vs(last?.maFast)], ["Vs 30W avg", vs(last?.maSlow)],
        ...(rating != null ? [["RS rating", Math.round(rating), "plain"]] : []),
    ];
    const rule = `1px solid ${T.border}`;

    return createPortal(
        <div ref={ref} className="scp-card" style={{
            position: "fixed", top, left, width: popW, zIndex: 99999, boxSizing: "border-box",
            background: T.card, color: T.text, border: rule, borderRadius: 16, overflow: "hidden",
            boxShadow: isDark ? "0 2px 6px rgba(0,0,0,.4), 0 24px 56px -12px rgba(0,0,0,.75)" : "0 2px 6px rgba(15,23,42,.05), 0 24px 56px -14px rgba(15,23,42,.28)",
            pointerEvents: "none", fontFamily: SANS,
        }}>
            <style>{_css}</style>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 14, padding: `14px ${PAD}px 12px` }}>
                <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 15, fontWeight: 600, letterSpacing: "-0.01em", lineHeight: 1.25, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{name || ticker}</div>
                    <div style={{ marginTop: 3, fontSize: 11.5, color: T.muted, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {name && <span style={{ fontFamily: MONO, color: T.subtext, marginRight: 8 }}>{ticker}</span>}{industryMap?.[ticker]}
                    </div>
                </div>
                <div style={{ textAlign: "right", flexShrink: 0, fontFamily: MONO }}>
                    <div style={{ fontSize: 17, fontWeight: 600, letterSpacing: "-0.02em", lineHeight: 1.15 }}>{shown != null ? `₹${_price(shown)}` : "–"}</div>
                    {week != null && <div style={{ marginTop: 3, fontSize: 11.5, fontWeight: 600, color: week >= 0 ? P.pos : P.neg }}>{week >= 0 ? "▲" : "▼"} {Math.abs(week).toFixed(2)}% <span style={{ fontFamily: SANS, fontWeight: 400, color: T.muted }}>1W</span></div>}
                </div>
            </div>

            {(prices.loading || hasChart) && (
                <div style={{ display: "grid", gridTemplateColumns: `repeat(${stats.length}, auto)`, justifyContent: "space-between", gap: 10, padding: `9px ${PAD}px`, borderTop: rule, borderBottom: rule }}>
                    {stats.map(([label, v, kind]) => (
                        <div key={label}>
                            <div style={{ fontSize: 10.5, color: T.muted, whiteSpace: "nowrap" }}>{label}</div>
                            <div style={{ marginTop: 2, fontFamily: MONO, fontSize: 12.5, fontWeight: 600, color: v == null || kind ? T.text : v >= 0 ? P.pos : P.neg }}>
                                {v == null ? "–" : kind === "plain" ? v : kind && v > -0.5 ? "At high" : _pct(v)}
                            </div>
                        </div>
                    ))}
                </div>
            )}

            <div style={{ padding: `11px ${PAD}px 8px` }}>
                {prices.loading ? <Bone T={T} h={short ? 222 : 272} r={10} /> : hasChart ? (
                    <>
                        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}>
                            <span style={{ fontSize: 10.5, color: T.muted }}>Weekly, 1 year</span>
                            <span style={{ display: "flex", gap: 12 }}><LineKey T={T} color={P.fast}>10W avg</LineKey><LineKey T={T} color={P.slow}>30W avg</LineKey></span>
                        </div>
                        <ChartCanvas bars={bars} rs={rs} T={T} width={popW - PAD * 2 - 2} priceH={(short ? 92 : 134) + (rs || rsSrc.loading ? 0 : 59)} volH={28} rsH={44} />
                    </>
                ) : <div style={{ padding: "26px 0", textAlign: "center", fontSize: 12, color: T.muted }}>No price history for this stock yet</div>}
            </div>

            {(fin.loading || fin.data) && (
                <div style={{ padding: `8px ${PAD}px 12px`, borderTop: rule }}>
                    {fin.loading ? <Bone T={T} h={145} r={8} /> : <QuarterlyPerformance rows={fin.data} T={T} />}
                </div>
            )}
        </div>,
        document.body
    );
}

// ─────────────────────────────────────────────────────────────────────────
// useChartRowPreview — drop-in hook that gives any table hover-to-preview
// (desktop) + tap-to-toggle-preview (touch) behaviour identical to the
// TechLens/Screens tables, without every table re-implementing the state,
// the outside-tap dismiss listener, or the anchor-rect math.
//
// Usage in a table component:
//
//   const { hoveredRow, wrapRef, rowPreviewHandlers, PreviewPopover } =
//       useChartRowPreview({ T, accentColor });
//
//   return (
//     <div ref={wrapRef} style={{ position: "relative" }}>
//       <table>
//         <tr {...rowPreviewHandlers(row.ticker, row)}>
//           <td data-preview-anchor="1">...name cell...</td>
//           ...
//         </tr>
//       </table>
//       {PreviewPopover}
//     </div>
//   );
//
// If the row already has its own onClick (e.g. navigate to the full ticker
// page), just spread only the hover handlers instead:
//   onMouseEnter={rowPreviewHandlers(row.ticker, row).onMouseEnter}
//   onMouseLeave={rowPreviewHandlers(row.ticker, row).onMouseLeave}
// and keep the existing onClick — touch devices will keep navigating on tap
// (as they already do today) while desktop gets the hover preview.
// ─────────────────────────────────────────────────────────────────────────
const _OPEN_MS = 90;   // pause before opening, so sweeping across a table stays quiet
const _SWITCH_MS = 40; // row to row, while the card is already open
const _CLOSE_MS = 90;  // bridges the gap between two rows, so the card glides instead of blinking
const _isTouch = () => window.matchMedia("(hover: none)").matches;

export function useChartRowPreview({ T, accentColor, nameMap, industryMap, anchorSelector = "[data-preview-anchor]" } = {}) {
    const [hoveredRow, setHoveredRow] = useState(null); // { ticker, row, anchorRect }
    const wrapRef = useRef(null);
    const timer = useRef(null);

    const after = (ms, next) => {
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setHoveredRow(next), ms);
    };
    const clearPreview = () => { clearTimeout(timer.current); setHoveredRow(null); };
    useEffect(() => () => clearTimeout(timer.current), []);

    // Dismiss on a tap outside the table, and on scroll (the card is pinned to
    // where the row was, so it would otherwise drift away from it).
    useEffect(() => {
        if (!hoveredRow) return undefined;
        const onTouch = e => { if (wrapRef.current && !wrapRef.current.contains(e.target)) clearPreview(); };
        document.addEventListener("touchstart", onTouch, { passive: true });
        window.addEventListener("scroll", clearPreview, { passive: true, capture: true });
        return () => {
            document.removeEventListener("touchstart", onTouch);
            window.removeEventListener("scroll", clearPreview, { capture: true });
        };
    }, [hoveredRow]);

    const anchorRectFor = e => (e.currentTarget.querySelector(anchorSelector) || e.currentTarget).getBoundingClientRect();

    // Hover-only handlers, for rows that already have their own onClick
    // (e.g. navigate-to-ticker) that should keep working unchanged.
    const hoverOnlyHandlers = (ticker, row) => ({
        onMouseEnter: e => { if (!_isTouch()) after(hoveredRow ? _SWITCH_MS : _OPEN_MS, { ticker, row, anchorRect: anchorRectFor(e) }); },
        onMouseLeave: () => { if (!_isTouch()) after(_CLOSE_MS, null); },
    });

    // Full set: hover on desktop, tap to toggle on touch.
    // Spread directly onto a <tr> that has no existing onClick.
    const rowPreviewHandlers = (ticker, row) => ({
        ...hoverOnlyHandlers(ticker, row),
        onClick: e => {
            if (!_isTouch()) return;
            if (hoveredRow?.ticker === ticker) clearPreview();
            else setHoveredRow({ ticker, row, anchorRect: anchorRectFor(e) });
        },
    });

    const PreviewPopover = hoveredRow ? (
        <ChartPreviewPopover
            ticker={hoveredRow.ticker}
            row={hoveredRow.row}
            T={T}
            accentColor={accentColor}
            anchorRect={hoveredRow.anchorRect}
            nameMap={nameMap}
            industryMap={industryMap}
        />
    ) : null;

    return { hoveredRow, wrapRef, rowPreviewHandlers, hoverOnlyHandlers, clearPreview, PreviewPopover };
}
