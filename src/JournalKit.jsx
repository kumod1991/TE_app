// JournalKit.jsx — shared pieces of the Journal: number and date formatting, statistics, controls, dialogs,
// charts and the stylesheet. Used by JournalSuite.jsx, FuturesJournal.jsx and PortfolioHealthModule.jsx.
import { useState, useEffect, useMemo, useRef, useCallback, Fragment } from "react";
import { createPortal } from "react-dom";

// ── Formatting ──────────────────────────────────────────────────────────────
const MINUS = "\u2212";
const DASH = "\u2014";
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const isNum = (v) => v != null && Number.isFinite(Number(v));
const num = (v, d = 0) => (isNum(v) ? Number(v).toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d }) : DASH);
const money = (v, d = 0) => (isNum(v) ? `${v < 0 ? MINUS : ""}\u20B9${num(Math.abs(v), d)}` : DASH);
const signed = (v, d = 0) => (isNum(v) ? `${v > 0 ? "+" : v < 0 ? MINUS : ""}\u20B9${num(Math.abs(v), d)}` : DASH);
const pct = (v, d = 2) => (isNum(v) ? `${v > 0 ? "+" : v < 0 ? MINUS : ""}${Math.abs(v).toFixed(d)}%` : DASH);
const plural = (n, one, many) => `${num(n)} ${n === 1 ? one : many || `${one}s`}`;
const day10 = (s) => String(s || "").slice(0, 10);
const niceDate = (s) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || ""));
    return m ? `${+m[3]} ${MON[+m[2] - 1]} ${m[1]}` : DASH;
};
const isoOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const todayISO = () => isoOf(new Date());
const utc = (iso) => { const [y, m, d] = day10(iso).split("-").map(Number); return Date.UTC(y, m - 1, d); };
const daysBetween = (a, b) => Math.round((utc(b) - utc(a)) / 86400000);
const addDays = (iso, n) => new Date(utc(iso) + n * 86400000).toISOString().slice(0, 10);
const shiftMonths = (iso, n) => { const [y, m, d] = iso.split("-").map(Number); const last = new Date(y, m - 1 + n + 1, 0).getDate(); return isoOf(new Date(y, m - 1 + n, Math.min(d, last))); };
// Indian financial year (April to March) of an ISO date, read from the text so time zones cannot shift it.
const fyOf = (iso) => { const [y, m] = day10(iso).split("-").map(Number); if (!y) return ""; const s = m >= 4 ? y : y - 1; return `${s}-${String(s + 1).slice(-2)}`; };
const fyStart = (fy) => `${fy.slice(0, 4)}-04-01`;
const sum = (list, f) => list.reduce((s, x) => s + (Number(f(x)) || 0), 0);
const readLS = (k, fallback) => { try { const v = localStorage.getItem(k); return v == null ? fallback : v; } catch { return fallback; } };
const writeLS = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };

function useSaved(key, fallback, allowed) {
    const [v, setV] = useState(() => { const s = readLS(key, fallback); return !allowed || allowed.includes(s) ? s : fallback; });
    return [v, useCallback((n) => { setV(n); writeLS(key, n); }, [key])];
}
function useBelow(w) {
    const q = () => typeof window !== "undefined" && window.innerWidth <= w;
    const [m, setM] = useState(q);
    useEffect(() => { const f = () => setM(q()); window.addEventListener("resize", f); return () => window.removeEventListener("resize", f); }, [w]);
    return m;
}

function saveFile(name, rows) {
    // A leading =, +, - or @ in text would run as a formula in Excel, so it is neutralised.
    const cell = (v) => { let s = String(v ?? ""); if (typeof v === "string" && /^[=+\-@]/.test(s)) s = `'${s}`; return `"${s.replace(/"/g, '""')}"`; };
    const url = URL.createObjectURL(new Blob(["\ufeff" + rows.map(r => r.map(cell).join(",")).join("\n")], { type: "text/csv;charset=utf-8;" }));
    const a = document.createElement("a");
    a.href = url; a.download = name; a.click();
    URL.revokeObjectURL(url);
}
function parseCSV(raw) {
    const s = raw.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n");
    const rows = []; let row = [], cell = "", q = false;
    for (let i = 0; i < s.length; i++) {
        const c = s[i];
        if (q) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
        else if (c === '"') q = true;
        else if (c === ",") { row.push(cell.trim()); cell = ""; }
        else if (c === "\n") { row.push(cell.trim()); rows.push(row); row = []; cell = ""; }
        else cell += c;
    }
    if (cell || row.length) { row.push(cell.trim()); rows.push(row); }
    return rows.filter(r => r.some(Boolean));
}
function csvDate(raw) {
    const real = (y, m, d) => { const x = new Date(Date.UTC(y, m - 1, d)); return x.getUTCMonth() === m - 1 && x.getUTCDate() === d ? x.toISOString().slice(0, 10) : ""; };
    let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(raw || "");
    if (m) return real(+m[1], +m[2], +m[3]);
    m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(raw || "");
    if (m) return real(+m[3], +m[2], +m[1]);
    const d = new Date(raw || "");
    return raw && !isNaN(d) ? isoOf(d) : "";
}
// Reads a CSV file, validates each row with `toRow` (returns a row, or a string saying what is wrong).
async function importCSV(file, required, toRow, save) {
    const rows = parseCSV(await file.text());
    if (rows.length < 2) throw new Error("That file has no data rows.");
    const head = rows[0].map(h => h.toLowerCase());
    const missing = required.filter(r => !head.includes(r));
    if (missing.length) throw new Error(`Missing column${missing.length > 1 ? "s" : ""}: ${missing.join(", ")}.`);
    const good = [], bad = [];
    rows.slice(1).forEach((r, i) => {
        const o = {}; head.forEach((h, j) => { o[h] = r[j] || ""; });
        const out = toRow(o);
        if (typeof out === "string") bad.push(`row ${i + 2}: ${out}`); else good.push(out);
    });
    if (!good.length) throw new Error(`No rows could be imported. First problem, ${bad[0]}.`);
    await save(good);
    return `${plural(good.length, "row")} imported${bad.length ? `. ${bad.length} skipped (${bad.slice(0, 3).join("; ")}${bad.length > 3 ? "; and more" : ""})` : ""}.`;
}
const csvAmount = (s) => parseFloat(String(s || "").replace(/[^\d.-]/g, ""));

// ── Maths ───────────────────────────────────────────────────────────────────
function statsOf(closed) {
    const wins = closed.filter(t => t.pnl > 0), losses = closed.filter(t => t.pnl <= 0);
    const gp = sum(wins, t => t.pnl), gl = sum(losses, t => t.pnl);
    const wb = sum(wins, t => t.buyAmt), lb = sum(losses, t => t.buyAmt), n = closed.length;
    const avgWin = wins.length ? gp / wins.length : 0, avgLoss = losses.length ? Math.abs(gl / losses.length) : 0;
    const rs = closed.filter(t => t.r != null);
    return {
        n, wins, losses, gp, gl, net: gp + gl, avgWin, avgLoss,
        winRate: n ? (wins.length / n) * 100 : 0,
        payoff: avgLoss ? avgWin / avgLoss : null, pf: gl < 0 ? gp / -gl : null, exp: n ? (gp + gl) / n : 0,
        gainPct: wb ? (gp / wb) * 100 : 0, lossPct: lb ? (gl / lb) * 100 : 0,
        holdWin: wb ? sum(wins, t => t.days * t.buyAmt) / wb : 0, holdLoss: lb ? sum(losses, t => t.days * t.buyAmt) / lb : 0,
        best: wins.length ? wins.reduce((a, b) => (b.pnl > a.pnl ? b : a)) : null,
        worst: losses.length ? losses.reduce((a, b) => (b.pnl < a.pnl ? b : a)) : null,
        avgR: rs.length ? sum(rs, t => t.r) / rs.length : null, rN: rs.length,
    };
}
function equityOf(closed) {
    const by = new Map();
    const rows = [...closed].sort((a, b) => day10(a.exit_date).localeCompare(day10(b.exit_date)));
    rows.forEach(t => { const k = day10(t.exit_date); const e = by.get(k) || { date: k, day: 0, n: 0 }; e.day += t.pnl; e.n += 1; by.set(k, e); });
    let cum = 0, peak = 0, w = 0, l = 0, wS = 0, lS = 0;
    const pts = [...by.values()].map(e => { cum += e.day; peak = Math.max(peak, cum); return { ...e, t: utc(e.date), cum, dd: cum - peak }; });
    rows.forEach(t => { if (t.pnl > 0) { w += 1; l = 0; } else { l += 1; w = 0; } wS = Math.max(wS, w); lS = Math.max(lS, l); });
    return { pts, days: by, peak, maxDD: pts.reduce((m, p) => Math.min(m, p.dd), 0), curDD: pts.length ? pts[pts.length - 1].dd : 0, wS, lS };
}
function monthsOf(closed, basis = "exit") {
    const m = {};
    closed.forEach(t => {
        const k = day10(basis === "exit" ? t.exit_date : t.entry_date).slice(0, 7); if (!k) return;
        const e = m[k] || (m[k] = { key: k, pnl: 0, n: 0, wins: 0 }); e.pnl += t.pnl; e.n += 1; if (t.pnl > 0) e.wins += 1;
    });
    return Object.values(m).sort((a, b) => a.key.localeCompare(b.key));
}
// ── Icons and small pieces ──────────────────────────────────────────────────
const ICON = {
    dashboard: "M4 4h7v7H4zM13 4h7v4h-7zM13 11h7v9h-7zM4 14h7v6H4z", health: "M3 12h4l2.5-6 4 12L16 12h5", trades: "M7 4v16M7 4 3.5 7.5M7 4l3.5 3.5M17 20V4M17 20l-3.5-3.5M17 20l3.5-3.5",
    "fut-trades": "M12 3a9 9 0 1 0 9 9M12 7v5l3 2M16 3h5v5M21 3l-6 6", analytics: "M4 20V11M10 20V4M16 20v-7M21 20H3", "capital-gains": "M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6", funds: "M3 7h15a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3zM3 7l12-4v4M16.5 13.5h.01", dividends: "M12 3v18M16.5 7.5C16 6 14.300 5.500 12 5.500c-2.500 0-4.500 1-4.500 3.200 0 4.300 9.200 2.200 9.200 6.500 0 2.200-2 3.300-4.700 3.300-2.500 0-4.300-.8-4.800-2.500",
    plus: "M12 5v14M5 12h14", up: "M12 16V4M7 9l5-5 5 5M4 20h16", down: "M12 4v12M7 11l5 5 5-5M4 20h16", edit: "M4 20l1-4L16.500 4.500a2.100 2.100 0 0 1 3 3L8 19zM14 7l3 3", del: "M4 6h16M9 6V4h6v2M6 6l1 14h10l1-14", x: "M6 6l12 12M18 6L6 18",
    search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14M20 20l-4-4", chev: "M9 6l6 6-6 6", left: "M15 6l-6 6 6 6", refresh: "M20 11a8 8 0 1 0-2.300 6M20 5v6h-6", file: "M14 3H6v18h12V7zM14 3v4h4", check: "M5 12.500l4.500 4.500L19 7.500",
};
const Icon = ({ n, s = 16 }) => <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICON[n]} /></svg>;
const tone = (v) => (!isNum(v) || Number(v) === 0 ? "" : v > 0 ? " jx-pos" : " jx-neg");
const Val = ({ v, children, className = "" }) => <span className={`jx-n${tone(v)} ${className}`}>{children}</span>;
const Btn = ({ icon, children, primary, danger, ...p }) => <button type="button" className={`jx-btn${primary ? " primary" : ""}${danger ? " danger" : ""}`} {...p}>{icon && <Icon n={icon} s={15} />}{children}</button>;
const IconBtn = ({ icon, label, danger, ...p }) => <button type="button" className={`jx-ib${danger ? " danger" : ""}`} aria-label={label} title={label} {...p}><Icon n={icon} s={15} /></button>;
const FileBtn = ({ children, onFile }) => <label className="jx-btn"><Icon n="up" s={15} />{children}<input type="file" accept=".csv,text/csv" onChange={e => { const f = e.target.files[0]; e.target.value = ""; if (f) onFile(f); }} /></label>;
const Seg = ({ options, value, onChange, label }) => (
    <div className="jx-seg" role="group" aria-label={label}>
        {options.map(([k, l, c]) => <button key={k} type="button" aria-pressed={value === k} className={value === k ? "on" : ""} onClick={() => onChange(k)}>{l}{c != null && <i>{c}</i>}</button>)}
    </div>
);
const Pick = ({ label, value, onChange, options }) => <label className="jx-pick"><span>{label}</span><select value={value} onChange={e => onChange(e.target.value)}>{options.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>;
const Panel = ({ title, sub, right, children, flush, className = "" }) => (
    <section className={`jx-panel ${className}`}>
        {(title || right) && <header><div><h2>{title}</h2>{sub && <p>{sub}</p>}</div>{right && <div className="jx-right">{right}</div>}</header>}
        <div className={flush ? "jx-flush" : "jx-body"}>{children}</div>
    </section>
);
const Strip = ({ items, className = "" }) => (
    <dl className={`jx-strip ${className}`}>
        {items.filter(Boolean).map(m => <div key={m.label}><dt>{m.label}</dt><dd className={`jx-n${m.tone === "pos" ? " jx-pos" : m.tone === "neg" ? " jx-neg" : ""}`}>{m.value}</dd>{m.sub && <small>{m.sub}</small>}</div>)}
    </dl>
);
const pn = (v) => (!isNum(v) || v === 0 ? "" : v > 0 ? "pos" : "neg");
const Empty = ({ icon = "file", title, text, children }) => <div className="jx-empty"><span><Icon n={icon} s={20} /></span><b>{title}</b><p>{text}</p>{children && <div>{children}</div>}</div>;
const STATUS = { open: "Open", win: "Win", loss: "Loss", flat: "Flat" };
const Status = ({ s }) => <span className={`jx-tag ${s}`}>{STATUS[s]}</span>;
const Notice = ({ n, onClose }) => (n ? <div className={`jx-note ${n.bad ? "bad" : "good"}`} role="status"><span>{n.text}</span><IconBtn icon="x" label="Dismiss" onClick={onClose} /></div> : null);
const Th = ({ k, sort, setSort, left, children }) => (
    <th className={left ? "" : "r"} aria-sort={sort.k === k ? (sort.d > 0 ? "ascending" : "descending") : undefined}>
        <button type="button" className={sort.k === k ? "on" : ""} onClick={() => setSort(s => (s.k === k ? { k, d: -s.d } : { k, d: left && k !== "entry_date" && k !== "exit_date" ? 1 : -1 }))}>{children}<i>{sort.k === k ? (sort.d > 0 ? "\u2191" : "\u2193") : ""}</i></button>
    </th>
);
const sortBy = (rows, { k, d }) => [...rows].sort((a, b) => {
    const x = a[k], y = b[k];
    if (x == null || x === "") return y == null || y === "" ? 0 : 1;
    if (y == null || y === "") return -1;
    return (typeof x === "string" ? x.localeCompare(y) : x - y) * d;
});

// Dialog and side drawer: Escape closes, Tab stays inside, focus returns to where it was.
function Overlay({ side, title, sub, onClose, children, foot }) {
    const box = useRef(null);
    const close = useRef(onClose); close.current = onClose;
    useEffect(() => {
        const back = document.activeElement;
        const first = box.current?.querySelector("input,select,textarea") || box.current?.querySelector("button");
        first?.focus();
        const key = (e) => {
            if (e.key === "Escape") { e.stopPropagation(); close.current(); }
            if (e.key !== "Tab" || !box.current) return;
            const f = [...box.current.querySelectorAll("button,input,select,textarea,a[href]")].filter(x => !x.disabled);
            if (!f.length) return;
            if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
            else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
        };
        document.addEventListener("keydown", key);
        return () => { document.removeEventListener("keydown", key); back?.focus?.(); };
    }, []);
    return createPortal(
        <div className={`jx-over${side ? " side" : ""}`} onMouseDown={e => e.target === e.currentTarget && onClose()}>
            <div ref={box} className="jx-dialog" role="dialog" aria-modal="true" aria-label={title}>
                <header><div><h2>{title}</h2>{sub && <p>{sub}</p>}</div><IconBtn icon="x" label="Close" onClick={onClose} /></header>
                <div className="jx-dialog-body">{children}</div>
                {foot && <footer>{foot}</footer>}
            </div>
        </div>, document.body);
}

// Page header, also handed to Portfolio Health and the Futures Journal as `Hero` (same props as before).
function JournalHero({ kicker, title, subtitle, metrics = [], actions = null, asideTitle = "", asideValue = "", asideBody = "", asideTone = "neutral", asideFirst = false }) {
    const aside = asideTitle || asideValue ? [{ label: asideTitle, value: asideValue, sub: asideBody, tone: asideTone }] : [];
    const items = (asideFirst ? [...aside, ...metrics] : [...metrics, ...aside]).map(m => ({ ...m, value: m.value || DASH, tone: m.tone === "positive" ? "pos" : m.tone === "negative" ? "neg" : "" }));
    void kicker;
    return (<>
        <div className="jx-head"><div><h1>{title}</h1>{subtitle && <p>{subtitle}</p>}</div>{actions && <div className="jx-actions">{actions}</div>}</div>
        {items.length > 0 && <Strip items={items} />}
    </>);
}
const Head = ({ title, sub, children }) => <div className="jx-head"><div><h1>{title}</h1>{sub && <p>{sub}</p>}</div>{children && <div className="jx-actions">{children}</div>}</div>;

// ── Charts ──────────────────────────────────────────────────────────────────
const RUPEE = "\u20B9";
const AN_MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const AN_MONO = "'IBM Plex Mono', monospace";

function anCompact(v, withSign) {
    const a = Math.abs(v);
    let s;
    if (a >= 1e7) s = (a / 1e7).toFixed(2) + " Cr";
    else if (a >= 1e5) s = (a / 1e5).toFixed(2) + " L";
    else if (a >= 1e3) s = (a / 1e3).toFixed(1) + "K";
    else s = String(Math.round(a));
    const sign = v < 0 ? "\u2212" : (withSign && v > 0 ? "+" : "");
    return sign + RUPEE + s;
}
function anFull(v, withSign) {
    const sign = v < 0 ? "\u2212" : (withSign && v > 0 ? "+" : "");
    return sign + RUPEE + Math.round(Math.abs(v)).toLocaleString("en-IN");
}
function anAlpha(hex, a) {
    const h = String(hex || "#000000").replace("#", "");
    const f = h.length === 3 ? h.split("").map(c => c + c).join("") : h;
    const r = parseInt(f.slice(0, 2), 16) || 0, g = parseInt(f.slice(2, 4), 16) || 0, b = parseInt(f.slice(4, 6), 16) || 0;
    return `rgba(${r},${g},${b},${a})`;
}
function anTicks(min, max, n) {
    const span = (max - min) || 1;
    const raw = span / (n || 4);
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const norm = raw / mag;
    const step = (norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10) * mag;
    const start = Math.floor(min / step) * step;
    const out = [];
    // keep adding ticks until one reaches/exceeds max, so the axis always covers the data
    for (let i = 0, v = start; i < 200; i++, v = start + step * i) {
        out.push(Math.abs(v) < step * 1e-6 ? 0 : v);
        if (v >= max - step * 1e-6) break;
    }
    return out;
}
function anMonthLabel(key, withYear) {
    const [y, m] = key.split("-");
    return `${AN_MON[(parseInt(m, 10) || 1) - 1]}${withYear ? " \u2019" + y.slice(2) : ""}`;
}
function anDateLabel(d) {
    const [y, m, dd] = String(d).slice(0, 10).split("-");
    return `${parseInt(dd, 10)} ${AN_MON[(parseInt(m, 10) || 1) - 1]} ${y}`;
}

function useElWidth(ref, fallback) {
    const [w, setW] = useState(fallback || 800);
    useEffect(() => {
        const el = ref.current;
        if (!el) return undefined;
        const update = () => setW(Math.max(280, Math.floor(el.getBoundingClientRect().width)));
        update();
        if (typeof ResizeObserver === "undefined") {
            window.addEventListener("resize", update);
            return () => window.removeEventListener("resize", update);
        }
        const ro = new ResizeObserver(update);
        ro.observe(el);
        return () => ro.disconnect();
    }, [ref]);
    return w;
}
function AnTooltip({ T, left, top, width, children }) {
    // keeps the tooltip inside the chart box
    const tw = 188;
    const x = Math.min(Math.max(left + 14, 4), Math.max(width - tw - 4, 4));
    return (
        <div style={{
            position: "absolute", left: x, top: Math.max(top, 4), width: tw, pointerEvents: "none", zIndex: 6,
            background: T.chromeBg, color: T.chromeText, border: `1px solid ${T.chromeBorder}`, borderRadius: 10,
            padding: "10px 12px", fontSize: 12, lineHeight: 1.55, boxShadow: T.shadowLg,
        }}>{children}</div>
    );
}
function AnTipRow({ T, k, v, color }) {
    return (
        <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
            <span style={{ color: T.chromeTextMuted }}>{k}</span>
            <span style={{ fontFamily: AN_MONO, fontWeight: 600, color: color || T.chromeText }}>{v}</span>
        </div>
    );
}

// ── Equity curve + underwater (drawdown) panel ────────────────────────────
function AnEquityChart({ pts, T }) {
    const boxRef = useRef(null);
    const w = useElWidth(boxRef, 900);
    const [hi, setHi] = useState(null);
    if (!pts || pts.length < 2) {
        return <div style={{ padding: "36px 0", textAlign: "center", color: T.muted, fontSize: 13 }}>Close trades on at least two different dates to see the equity curve.</div>;
    }
    const padL = 66, padR = 16, padT = 12, H1 = 232, gap = 30, H2 = 84, padB = 28;
    const totalH = padT + H1 + gap + H2 + padB;
    const t0 = pts[0].t, t1 = pts[pts.length - 1].t;
    const plotW = Math.max(w - padL - padR, 10);
    const X = (t) => padL + (t1 === t0 ? plotW / 2 : ((t - t0) / (t1 - t0)) * plotW);

    const cums = pts.map(p => p.cum);
    const ticks = anTicks(Math.min(0, ...cums), Math.max(0, ...cums), 4);
    const yMin = ticks[0], yMax = ticks[ticks.length - 1];
    const Y1 = (v) => padT + H1 - ((v - yMin) / ((yMax - yMin) || 1)) * H1;

    const ddMin = Math.min(0, ...pts.map(p => p.dd));
    const ddTicks = ddMin < 0 ? anTicks(ddMin, 0, 2) : [0];
    const ddLo = ddTicks[0] || -1;
    const y2Top = padT + H1 + gap;
    const Y2 = (v) => y2Top + (v / (ddLo || -1)) * H2;

    const final = pts[pts.length - 1].cum;
    const up = final >= 0;
    const lineC = up ? T.green : T.red;
    const line = pts.map((p, i) => `${i ? "L" : "M"}${X(p.t).toFixed(1)} ${Y1(p.cum).toFixed(1)}`).join(" ");
    const zeroY = Y1(0);
    const area = `${line} L${X(t1).toFixed(1)} ${zeroY.toFixed(1)} L${X(t0).toFixed(1)} ${zeroY.toFixed(1)} Z`;
    const ddLine = pts.map((p, i) => `${i ? "L" : "M"}${X(p.t).toFixed(1)} ${Y2(p.dd).toFixed(1)}`).join(" ");
    const ddArea = `${ddLine} L${X(t1).toFixed(1)} ${Y2(0).toFixed(1)} L${X(t0).toFixed(1)} ${Y2(0).toFixed(1)} Z`;

    // x-axis: year boundaries
    const y0 = new Date(t0).getFullYear(), y1 = new Date(t1).getFullYear();
    const yearTicks = [];
    const yStep = Math.max(1, Math.ceil((y1 - y0 + 1) / Math.max(Math.floor(plotW / 70), 1)));
    for (let y = y0; y <= y1; y += yStep) yearTicks.push({ y, x: Math.min(Math.max(X(new Date(y, 0, 1).getTime()), padL), padL + plotW) });

    const onMove = (e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        const cx = (e.touches && e.touches[0] ? e.touches[0].clientX : e.clientX) - rect.left;
        let best = 0, bd = Infinity;
        for (let i = 0; i < pts.length; i++) { const d = Math.abs(X(pts[i].t) - cx); if (d < bd) { bd = d; best = i; } }
        setHi(best);
    };
    const hp = hi != null ? pts[hi] : null;

    return (
        <div ref={boxRef} style={{ position: "relative", width: "100%" }}>
            <svg width={w} height={totalH} style={{ display: "block", touchAction: "pan-y" }}
                onMouseMove={onMove} onMouseLeave={() => setHi(null)} onTouchStart={onMove} onTouchMove={onMove} onTouchEnd={() => setHi(null)}>
                <defs>
                    <linearGradient id="anEqFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={lineC} stopOpacity={up ? 0.26 : 0.02} />
                        <stop offset="100%" stopColor={lineC} stopOpacity={up ? 0.02 : 0.26} />
                    </linearGradient>
                </defs>
                {ticks.map(v => (
                    <g key={v}>
                        <line x1={padL} x2={padL + plotW} y1={Y1(v)} y2={Y1(v)} stroke={T.borderSubtle} strokeWidth="1" />
                        <text x={padL - 10} y={Y1(v) + 3.5} textAnchor="end" fontSize="10.5" fill={T.muted} fontFamily={AN_MONO}>{anCompact(v)}</text>
                    </g>
                ))}
                <line x1={padL} x2={padL + plotW} y1={zeroY} y2={zeroY} stroke={T.borderStrong} strokeWidth="1" strokeDasharray="4 4" />
                <path d={area} fill="url(#anEqFill)" />
                <path d={line} fill="none" stroke={lineC} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />

                <text x={padL} y={y2Top - 9} textAnchor="start" fontSize="9.5" fontWeight="800" fill={T.muted} letterSpacing="1.2">DRAWDOWN</text>
                <line x1={padL} x2={padL + plotW} y1={Y2(0)} y2={Y2(0)} stroke={T.borderStrong} strokeWidth="1" />
                {ddTicks.filter(v => v !== 0).map(v => (
                    <g key={v}>
                        <line x1={padL} x2={padL + plotW} y1={Y2(v)} y2={Y2(v)} stroke={T.borderSubtle} strokeWidth="1" />
                        <text x={padL - 10} y={Y2(v) + 3.5} textAnchor="end" fontSize="10" fill={T.muted} fontFamily={AN_MONO}>{anCompact(v)}</text>
                    </g>
                ))}
                <path d={ddArea} fill={anAlpha(T.red, 0.16)} />
                <path d={ddLine} fill="none" stroke={T.red} strokeWidth="1.3" strokeLinejoin="round" />

                {yearTicks.map(t => (
                    <text key={t.y} x={t.x} y={totalH - 8} textAnchor="middle" fontSize="10.5" fill={T.muted} fontFamily={AN_MONO}>{t.y}</text>
                ))}

                {hp && (
                    <g>
                        <line x1={X(hp.t)} x2={X(hp.t)} y1={padT} y2={y2Top + H2} stroke={T.borderStrong} strokeWidth="1" />
                        <circle cx={X(hp.t)} cy={Y1(hp.cum)} r="5" fill={T.card} stroke={lineC} strokeWidth="2.5" />
                        <circle cx={X(hp.t)} cy={Y2(hp.dd)} r="3.5" fill={T.red} />
                    </g>
                )}
            </svg>
            {hp && (
                <AnTooltip T={T} left={X(hp.t)} top={Y1(hp.cum) - 70} width={w}>
                    <div style={{ fontWeight: 600, marginBottom: 4 }}>{anDateLabel(hp.date)}</div>
                    <AnTipRow T={T} k="Cumulative" v={anFull(hp.cum, true)} color={hp.cum >= 0 ? "#34d399" : "#fb7185"} />
                    <AnTipRow T={T} k="That day" v={anFull(hp.day, true)} color={hp.day >= 0 ? "#34d399" : "#fb7185"} />
                    <AnTipRow T={T} k="Drawdown" v={hp.dd < 0 ? anFull(hp.dd) : "At peak"} />
                    <AnTipRow T={T} k="Trades closed" v={hp.n} />
                </AnTooltip>
            )}
        </div>
    );
}

// ── Monthly P&L columns ───────────────────────────────────────────────────
function AnMonthlyChart({ months, T }) {
    const boxRef = useRef(null);
    const w = useElWidth(boxRef, 900);
    const [hi, setHi] = useState(null);
    if (!months.length) return <div style={{ padding: "36px 0", textAlign: "center", color: T.muted, fontSize: 13 }}>No data yet</div>;

    const padL = 66, padR = 14, padT = 22, padB = 34, H = 300;
    const n = months.length;
    const slot = Math.max((w - padL - padR) / n, 15);
    const svgW = Math.max(w, padL + padR + slot * n);
    const bw = Math.max(4, Math.min(slot * 0.66, 40));
    const vals = months.map(m => m.pnl);
    const ticks = anTicks(Math.min(0, ...vals), Math.max(0, ...vals), 5);
    const yMin = ticks[0], yMax = ticks[ticks.length - 1];
    const Y = (v) => padT + (H - padT - padB) - ((v - yMin) / ((yMax - yMin) || 1)) * (H - padT - padB);
    const zeroY = Y(0);
    const avg = vals.reduce((s, v) => s + v, 0) / n;
    const step = Math.max(1, Math.ceil(56 / slot));
    const showVals = slot >= 48;

    return (
        <div ref={boxRef} style={{ width: "100%", position: "relative" }}>
            <div style={{ overflowX: "auto", overflowY: "hidden", WebkitOverflowScrolling: "touch", position: "relative" }}>
                <div style={{ position: "relative", width: svgW }}>
                    <svg width={svgW} height={H} style={{ display: "block" }} onMouseLeave={() => setHi(null)}>
                        {ticks.map(v => (
                            <g key={v}>
                                <line x1={padL} x2={svgW - padR} y1={Y(v)} y2={Y(v)} stroke={T.borderSubtle} strokeWidth="1" />
                                <text x={padL - 10} y={Y(v) + 3.5} textAnchor="end" fontSize="10.5" fill={T.muted} fontFamily={AN_MONO}>{anCompact(v)}</text>
                            </g>
                        ))}
                        <line x1={padL} x2={svgW - padR} y1={zeroY} y2={zeroY} stroke={T.borderStrong} strokeWidth="1" />
                        {months.map((m, i) => {
                            const x = padL + slot * i + (slot - bw) / 2;
                            const yv = Y(m.pnl);
                            const top = Math.min(yv, zeroY), h = Math.max(Math.abs(yv - zeroY), 1.5);
                            const pos = m.pnl >= 0;
                            const on = hi === i;
                            return (
                                <g key={m.key} onMouseEnter={() => setHi(i)} onTouchStart={() => setHi(i)}>
                                    <rect x={padL + slot * i} y={padT - 8} width={slot} height={H - padT - padB + 8} fill={on ? anAlpha(T.text, 0.045) : "transparent"} />
                                    <rect x={x} y={top} width={bw} height={h} rx={Math.min(4, bw / 2)} fill={pos ? T.green : T.red} opacity={on || hi == null ? 1 : 0.55} />
                                    {showVals && (
                                        <text x={x + bw / 2} y={pos ? top - 6 : top + h + 13} textAnchor="middle" fontSize="9.5" fontWeight="700" fill={pos ? T.pos : T.neg} fontFamily={AN_MONO}>{anCompact(m.pnl)}</text>
                                    )}
                                    {i % step === 0 && (
                                        <text x={padL + slot * i + slot / 2} y={H - 12} textAnchor="middle" fontSize="10" fill={on ? T.text : T.muted} fontFamily={AN_MONO}>{anMonthLabel(m.key, slot * step >= 46 || m.key.endsWith("-01") || i === 0)}</text>
                                    )}
                                </g>
                            );
                        })}
                        <line x1={padL} x2={svgW - padR} y1={Y(avg)} y2={Y(avg)} stroke={T.gold} strokeWidth="1.2" strokeDasharray="5 4" />
                        <text x={svgW - padR - 4} y={Y(avg) - 5} textAnchor="end" fontSize="9.5" fontWeight="800" fill={T.gold} letterSpacing=".8" stroke={T.card} strokeWidth="4" paintOrder="stroke">AVG {anCompact(avg, true)}</text>
                    </svg>
                    {hi != null && months[hi] && (
                        <AnTooltip T={T} left={padL + slot * hi + slot / 2} top={Math.min(Y(months[hi].pnl), zeroY) - 78} width={svgW}>
                            <div style={{ fontWeight: 600, marginBottom: 4 }}>{anMonthLabel(months[hi].key, false)} {months[hi].key.slice(0, 4)}</div>
                            <AnTipRow T={T} k="Net P&L" v={anFull(months[hi].pnl, true)} color={months[hi].pnl >= 0 ? "#34d399" : "#fb7185"} />
                            <AnTipRow T={T} k="Trades" v={months[hi].n} />
                            <AnTipRow T={T} k="Win rate" v={`${Math.round((months[hi].wins / months[hi].n) * 100)}%`} />
                        </AnTooltip>
                    )}
                </div>
            </div>
        </div>
    );
}

// ── Year x month heatmap ──────────────────────────────────────────────────
function AnHeatmap({ months, T }) {
    const isDark = T.bg === "#060d1a";
    const years = [...new Set(months.map(m => m.key.slice(0, 4)))];
    const grid = {};
    months.forEach(m => { const [y, mo] = m.key.split("-"); (grid[y] = grid[y] || {})[parseInt(mo, 10) - 1] = m; });
    const maxAbs = Math.max(1, ...months.map(m => Math.abs(m.pnl)));
    const colTotals = AN_MON.map((_, i) => months.filter(m => parseInt(m.key.split("-")[1], 10) - 1 === i).reduce((s, m) => s + m.pnl, 0));
    const cols = "56px repeat(12, minmax(56px, 1fr)) 96px";
    const cellStyle = (v) => {
        const k = Math.pow(Math.min(1, Math.abs(v) / maxAbs), 0.55);
        const a = 0.10 + k * (isDark ? 0.72 : 0.78);
        const base = v >= 0 ? T.green : T.red;
        return { background: anAlpha(base, a), color: a > 0.52 ? "#fff" : (v >= 0 ? T.pos : T.neg) };
    };
    const cellBase = { height: 38, borderRadius: 10, display: "flex", alignItems: "center", justifyContent: "center", fontFamily: AN_MONO, fontSize: 11, fontWeight: 600, letterSpacing: "-.02em" };
    const head = { fontSize: 11, fontWeight: 600, letterSpacing: ".1em", color: T.muted, textTransform: "uppercase", textAlign: "center" };
    return (
        <div style={{ overflowX: "auto", WebkitOverflowScrolling: "touch", paddingBottom: 4 }}>
            <div style={{ minWidth: 900, display: "grid", gridTemplateColumns: cols, gap: 5, alignItems: "center" }}>
                <div />
                {AN_MON.map(m => <div key={m} style={head}>{m}</div>)}
                <div style={head}>Year</div>
                {years.map(y => {
                    const total = Object.values(grid[y] || {}).reduce((s, m) => s + m.pnl, 0);
                    return (
                        <Fragment key={y}>
                            <div style={{ fontFamily: AN_MONO, fontSize: 12, fontWeight: 600, color: T.subtext }}>{y}</div>
                            {AN_MON.map((_, i) => {
                                const m = grid[y] && grid[y][i];
                                return m
                                    ? <div key={i} title={`${AN_MON[i]} ${y}: ${anFull(m.pnl, true)} | ${m.n} trades`} style={{ ...cellBase, ...cellStyle(m.pnl) }}>{anCompact(m.pnl)}</div>
                                    : <div key={i} style={{ ...cellBase, background: T.mutedFill, color: T.muted, fontWeight: 500 }}>{"\u00B7"}</div>;
                            })}
                            <div style={{ ...cellBase, background: "transparent", border: `1px solid ${T.border}`, color: total >= 0 ? T.pos : T.neg, fontSize: 11 }}>{anCompact(total, true)}</div>
                        </Fragment>
                    );
                })}
                <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: ".1em", color: T.muted, textTransform: "uppercase" }}>All</div>
                {colTotals.map((v, i) => (
                    <div key={i} style={{ ...cellBase, height: 32, background: "transparent", border: `1px dashed ${T.borderStrong}`, color: v >= 0 ? T.pos : T.neg, fontSize: 11 }}>{anCompact(v, true)}</div>
                ))}
                <div />
            </div>
        </div>
    );
}
const AN_DIST_BINS = [
    { l: "Below \u221220%", lo: -Infinity, hi: -20 }, { l: "\u221220% to \u221210%", lo: -20, hi: -10 }, { l: "\u221210% to \u22125%", lo: -10, hi: -5 },
    { l: "\u22125% to 0%", lo: -5, hi: 0 }, { l: "0% to 5%", lo: 0, hi: 5 }, { l: "5% to 10%", lo: 5, hi: 10 },
    { l: "10% to 20%", lo: 10, hi: 20 }, { l: "20% to 40%", lo: 20, hi: 40 }, { l: "Above 40%", lo: 40, hi: Infinity },
];
const AN_HOLD_BUCKETS = [
    { l: "0\u20137 days", lo: -1, hi: 7 }, { l: "8\u201330 days", lo: 7, hi: 30 }, { l: "31\u201390 days", lo: 30, hi: 90 },
    { l: "91\u2013365 days", lo: 90, hi: 365 }, { l: "Over 365 days", lo: 365, hi: Infinity },
];

const Bars = ({ rows, fmt = money, onPick, active }) => {
    const max = Math.max(1, ...rows.map(r => Math.abs(r.v)));
    return (
        <div className="jx-bars">
            {rows.map(r => {
                const inner = <><span className="jx-bars-l">{r.l}{r.sub && <small>{r.sub}</small>}</span><span className="jx-bars-t"><i className={r.v < 0 ? "neg" : r.plain ? "plain" : "pos"} style={{ width: `${(Math.abs(r.v) / max) * 100}%` }} /></span><b className="jx-n">{fmt(r.v)}</b></>;
                return onPick ? <button key={r.k || r.l} type="button" aria-pressed={active === (r.k || r.l)} className={active && active !== (r.k || r.l) ? "dim" : ""} onClick={() => onPick(r.k || r.l)}>{inner}</button> : <div key={r.k || r.l}>{inner}</div>;
            })}
        </div>
    );
};

// Month calendar of realised P&L by exit date.
function PnlCalendar({ days, T }) {
    const keys = useMemo(() => [...days.keys()].sort(), [days]);
    const last = keys.length ? keys[keys.length - 1].slice(0, 7) : todayISO().slice(0, 7);
    const [month, setMonth] = useState(last);
    useEffect(() => setMonth(last), [last]);
    const [y, m] = month.split("-").map(Number);
    const count = new Date(y, m, 0).getDate(), lead = (new Date(y, m - 1, 1).getDay() + 6) % 7;
    const cells = [...Array(lead).fill(null), ...Array.from({ length: count }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`)];
    const hit = cells.filter(k => k && days.has(k)).map(k => days.get(k));
    const net = sum(hit, h => h.day), top = Math.max(1, ...hit.map(h => Math.abs(h.day)));
    const go = (n) => { const d = new Date(y, m - 1 + n, 1); setMonth(isoOf(d).slice(0, 7)); };
    return (
        <Panel title="P&L calendar" sub="Realised result by the day you exited." right={<div className="jx-cal-nav"><IconBtn icon="left" label="Previous month" onClick={() => go(-1)} disabled={!keys.length || month <= keys[0].slice(0, 7)} /><b>{MON[m - 1]} {y}</b><IconBtn icon="chev" label="Next month" onClick={() => go(1)} disabled={month >= todayISO().slice(0, 7)} /></div>}>
            <div className="jx-cal">
                {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(d => <span key={d} className="jx-cal-h">{d}</span>)}
                {cells.map((k, i) => {
                    const h = k && days.get(k);
                    const bg = h ? anAlpha(h.day >= 0 ? T.green : T.red, 0.1 + 0.22 * Math.sqrt(Math.abs(h.day) / top)) : undefined;
                    return <div key={i} className={`jx-cal-d${k ? "" : " off"}`} style={{ background: bg }} title={h ? `${niceDate(k)}: ${signed(h.day)}, ${plural(h.n, "trade")}` : undefined}>{k && <span>{+k.slice(8)}</span>}{h && <><b className="jx-n">{anCompact(h.day, true)}</b><small>{plural(h.n, "trade")}</small></>}</div>;
                })}
            </div>
            <p className="jx-cal-f"><span>Month <Val v={net}><b>{signed(net)}</b></Val></span><span>{hit.filter(h => h.day > 0).length} green days, {hit.filter(h => h.day <= 0).length} red</span><span>{plural(sum(hit, h => h.n), "trade")}</span></p>
        </Panel>
    );
}

const Field = ({ label, children, hint }) => <label className="jx-field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;

// ── Styles ──────────────────────────────────────────────────────────────────
function css(T) {
    const D = T.bg === "#060d1a", soft = D ? "#93a7bd" : T.subtext, line = T.border, hair = D ? "rgba(148,163,184,.12)" : "rgba(18,22,31,.075)";
    const shadow = D ? "0 1px 0 rgba(255,255,255,.03) inset, 0 16px 36px -18px rgba(0,0,0,.6)" : "0 1px 2px rgba(18,22,31,.03), 0 14px 32px -20px rgba(18,22,31,.16)";
    const ring = `0 0 0 3px ${D ? "rgba(96,165,250,.28)" : "rgba(30,58,99,.18)"}`, tint = D ? "rgba(255,255,255,.022)" : "#fafaf8";
    const s = D ? ["#93c5fd", "#6fa9f0", "#4f8bd6", "#3b6fb3", "#2f5a92", "#274a77", "#334155"] : ["#1e3a63", "#335684", "#4f739f", "#7391b8", "#98b0cd", "#bccbde", "#dcdad2"];
    return `
.jx-shell{display:flex;flex-direction:column;flex:1;min-width:0;min-height:0;width:100%;color:${T.text};font-family:'IBM Plex Sans',-apple-system,sans-serif}
.jx-nav{display:flex;gap:2px;flex-shrink:0;padding:0 max(20px,calc((100% - 1440px)/2));background:${T.surface};border-bottom:1px solid ${line};overflow-x:auto;scrollbar-width:none;position:relative}
.jx-nav::-webkit-scrollbar{display:none}
.jx-nav a{position:relative;display:inline-flex;align-items:center;gap:8px;height:46px;padding:0 13px;font-size:13px;font-weight:500;color:${soft};text-decoration:none;white-space:nowrap;transition:color .14s}
.jx-nav a svg{opacity:.75}.jx-nav a:hover{color:${T.text}}
.jx-nav a[aria-current]{color:${T.text};font-weight:600}.jx-nav a[aria-current] svg{opacity:1;color:${T.green}}
.jx-nav a[aria-current]::after{content:"";position:absolute;left:13px;right:13px;bottom:0;height:2px;border-radius:2px 2px 0 0;background:${T.green}}
.jx-nav a:focus-visible{outline:none;box-shadow:inset ${ring}}
.jx-shell .journal-main{padding:26px 24px 56px}.jx-shell .journal-main-inner{max-width:1440px}
.journal-main-inner>div.jx{gap:18px}
.jx h1,.jx h2,.jx h3,.jx p,.jx dl,.jx dd,.jx ul,.jx-dialog h2,.jx-dialog h3,.jx-dialog p,.jx-dialog dl,.jx-dialog dd{margin:0;padding:0}
.jx ul{list-style:none}.jx small,.jx-dialog small{font-size:12px;color:${soft};font-weight:400}
.jx-n{font-variant-numeric:tabular-nums lining-nums}.jx-pos{color:${T.pos}}.jx-neg{color:${T.neg}}.jx-soft{color:${soft}}
.jx-shell button,.jx-over button,.jx-shell select,.jx-over input,.jx-over select{font-family:inherit}
.jx-shell button:focus-visible,.jx-over button:focus-visible,.jx-pick:focus-within,.jx-btn:focus-within,.jx-search:focus-within{outline:none;box-shadow:${ring}}
.jx-head{display:flex;align-items:flex-end;justify-content:space-between;gap:16px 24px;flex-wrap:wrap}
.jx-head h1{font-size:28px;font-weight:600;letter-spacing:-.03em;line-height:1.15;color:${T.text};margin:0}
.jx-head p{margin-top:5px;font-size:14px;color:${soft};line-height:1.5}
.jx-actions,.jx-right{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.jx-btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;height:36px;padding:0 14px;border-radius:9px;border:1px solid ${line};background:${T.card};color:${T.text};font-size:13px;font-weight:600;cursor:pointer;white-space:nowrap;transition:border-color .14s,background .14s}
.jx-btn:hover{border-color:${T.borderStrong};background:${T.hover}}.jx-btn:disabled{opacity:.5;cursor:default}
.jx-btn.primary{background:${T.accent};border-color:${T.accent};color:${D ? "#07111f" : "#fff"}}.jx-btn.primary:hover{background:${T.accentHover};border-color:${T.accentHover}}
.jx-btn.danger{color:${T.neg}}.jx-btn input{position:absolute;width:1px;height:1px;opacity:0}
.jx-ib{width:32px;height:32px;display:inline-flex;align-items:center;justify-content:center;border-radius:8px;border:0;background:none;color:${soft};cursor:pointer}
.jx-ib:hover{background:${T.hover};color:${T.text}}.jx-ib.danger:hover{color:${T.neg}}.jx-ib:disabled{opacity:.3;cursor:default}
.jx-seg{display:inline-flex;align-self:flex-start;max-width:100%;overflow-x:auto;scrollbar-width:none;padding:3px;gap:2px;border-radius:10px;background:${T.mutedFill};border:1px solid ${hair}}
.jx-seg button{height:29px;padding:0 12px;border:0;border-radius:7px;background:none;color:${soft};font-size:12.5px;font-weight:600;cursor:pointer;white-space:nowrap}
.jx-seg button:hover{color:${T.text}}.jx-seg button.on{background:${D ? "#1d2f49" : "#fff"};color:${T.text};box-shadow:0 1px 3px rgba(0,0,0,${D ? ".35" : ".12"})}
.jx-seg i{font-style:normal;font-weight:500;margin-left:6px;color:${soft};font-variant-numeric:tabular-nums}
.jx-pick{display:inline-flex;align-items:center;height:36px;border:1px solid ${line};border-radius:9px;background:${T.card};padding-left:12px;font-size:12.5px;color:${soft}}
.jx-pick select{height:100%;border:0;background:${T.card};color:${T.text};font-size:13px;font-weight:600;padding:0 8px;outline:0;cursor:pointer;border-radius:9px;max-width:180px}
.jx-panel{background:${T.card};border:1px solid ${line};border-radius:14px;box-shadow:${shadow};min-width:0;overflow:hidden}
.jx-panel>header{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:17px 20px 13px}
.jx-panel h2{font-size:15px;font-weight:600;letter-spacing:-.012em;color:${T.text}}.jx-panel header p{font-size:12.5px;color:${soft};margin-top:3px;line-height:1.5}
.jx-body{padding:4px 20px 20px}.jx-panel>.jx-body:first-child{padding-top:20px}
.jx-strip{display:flex;flex-wrap:wrap;background:${T.card};border:1px solid ${line};border-radius:14px;box-shadow:${shadow};overflow:hidden}
.jx-strip>div{flex:1 1 180px;min-width:0;padding:15px 20px 14px;box-shadow:1px 0 0 ${hair},0 1px 0 ${hair}}
.jx-strip dt{font-size:12.5px;color:${soft};white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.jx-strip dd{font-size:21px;font-weight:600;letter-spacing:-.025em;line-height:1.2;margin-top:6px!important;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.jx-strip small{display:block;margin-top:4px;line-height:1.4}
.jx-strip.inset{border-width:1px 0;border-radius:0;box-shadow:none;background:${tint}}
.jx-strip.quad>div{flex-basis:22%}
.jx-two{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px;align-items:start}
.jx-stack{display:grid;gap:18px;min-width:0}
.jx-lead{display:grid;grid-template-columns:minmax(290px,.8fr) 2.2fr}
.jx-lead-l{padding:24px 26px;border-right:1px solid ${hair};background:${tint}}.jx-lead-l>span{font-size:13.5px;color:${soft}}
.jx-lead-l strong{display:block;font-size:clamp(29px,2.9vw,40px);font-weight:600;letter-spacing:-.04em;line-height:1.1;margin:7px 0 20px}
.jx-lead-l dl>div{display:flex;justify-content:space-between;gap:12px;padding:8px 0;border-top:1px solid ${hair};font-size:13px}
.jx-lead-l dt{color:${soft}}.jx-lead-l dd{font-weight:600}.jx-lead-l .t{margin-top:10px}
.jx-lead-r{padding:18px 20px 10px;min-width:0}.jx-lead-r header{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:10px}.jx-lead-r header p{font-size:12.5px;color:${soft};margin-top:3px}
.jx-switches{display:flex;flex-direction:column;gap:10px;margin-top:16px}
.jx-switch{display:flex;align-items:center;gap:10px;border:0;background:none;color:${T.text};font-size:13px;cursor:pointer;padding:2px 0;text-align:left;border-radius:6px}.jx-switch:disabled{opacity:.45;cursor:default}
.jx-switch i{width:32px;height:18px;border-radius:9px;background:${T.borderStrong};position:relative;transition:background .15s;flex-shrink:0}.jx-switch i::after{content:"";position:absolute;left:2px;top:2px;width:14px;height:14px;border-radius:50%;background:#fff;transition:transform .15s}
.jx-switch[aria-checked=true] i{background:${T.green}}.jx-switch[aria-checked=true] i::after{transform:translateX(14px)}
.jx-tools{display:flex;gap:10px;flex-wrap:wrap;align-items:center}.jx-tools .sp{flex:1}
.jx-search{display:flex;align-items:center;gap:8px;height:36px;width:220px;padding:0 10px;border:1px solid ${line};border-radius:9px;background:${T.card};color:${soft}}
.jx-search input{flex:1;min-width:0;border:0;outline:0;background:none;color:${T.text};font:inherit;font-size:13.5px}.jx-search button{border:0;background:none;color:${soft};cursor:pointer;display:flex;padding:3px}
.jx-scroll{overflow-x:auto}.jx-scroll.tall{max-height:72vh;overflow-y:auto}.jx-scroll.short{max-height:380px;overflow-y:auto}
.jx-table{width:100%;border-collapse:separate;border-spacing:0;font-size:13px;font-variant-numeric:tabular-nums lining-nums}
.jx-table th{position:sticky;top:0;z-index:2;background:${D ? "#0d1727" : "#f9f9f7"};padding:10px 14px;text-align:left;font-size:12px;font-weight:600;color:${soft};white-space:nowrap;text-transform:none;letter-spacing:0;border-bottom:1px solid ${line};border-top:1px solid ${hair}}
.jx-table tr:not(.sub)>:first-child{padding-left:20px}.jx-table tr:not(.sub)>:last-child{padding-right:20px}.jx-table.two-head thead tr:nth-child(2)>:first-child{padding-left:14px}.jx-table.two-head thead tr:nth-child(2)>:last-child{padding-right:14px}
.jx-table th small{display:block;font-size:11px}.jx-table .r{text-align:right}.jx-table th.g{text-align:center;border-left:1px solid ${hair}}.jx-table .gl{border-left:1px solid ${hair}}.jx-table.two-head th{position:static}
.jx-table th button{border:0;background:none;color:inherit;font:inherit;cursor:pointer;padding:0;border-radius:4px;position:relative}.jx-table th button:hover,.jx-table th button.on{color:${T.text}}.jx-table th i{font-style:normal;position:absolute;left:calc(100% + 2px)}
.jx-table td{padding:11px 14px;border-bottom:1px solid ${hair};white-space:nowrap;color:${T.text}}.jx-table tbody tr:last-child td{border-bottom:0}
.jx-table td small{display:block;margin-top:1px}.jx-table tr.click{cursor:pointer}.jx-table tbody tr:not(.sub):hover td{background:${T.hover}}.jx-table tr.on td{background:${T.selected}}
.jx-table tfoot td{position:sticky;bottom:0;background:${D ? "#0d1727" : "#f9f9f7"};border-top:1px solid ${line};border-bottom:0;font-weight:600}
.jx-table .ck{width:40px;padding-right:0}.jx-table input[type=checkbox]{width:15px;height:15px;accent-color:${T.green};cursor:pointer;vertical-align:middle}.jx-table .note{max-width:240px;overflow:hidden;text-overflow:ellipsis;color:${soft}}
.jx-foot{display:inline-flex;gap:8px}.jx-table .sub td{padding:0;background:${tint}}
.jx-link{display:inline-flex;align-items:center;gap:8px;border:0;background:none;padding:0;color:inherit;font:inherit;text-align:left;cursor:pointer;border-radius:4px}.jx-link i{display:flex;color:${soft};transition:transform .14s}.jx-link i.open{transform:rotate(90deg)}.jx-link small{max-width:200px;overflow:hidden;text-overflow:ellipsis}
.jx-acts{display:inline-flex;margin:-6px 0;opacity:.6}.jx-table tr:hover .jx-acts,.jx-acts:focus-within{opacity:1}
.jx-tag{display:inline-flex;align-items:center;height:21px;padding:0 9px;border-radius:6px;font-size:11.5px;font-weight:600;background:${T.mutedFill};color:${soft};white-space:nowrap}
.jx-tag.win{background:${T.posFill};color:${T.pos}}.jx-tag.loss{background:${T.negFill};color:${T.neg}}.jx-tag.open{background:${T.amberFill};color:${T.amber}}
.jx-empty{display:flex;flex-direction:column;align-items:center;text-align:center;padding:38px 24px;gap:4px}.jx-empty>span{width:44px;height:44px;border-radius:12px;display:flex;align-items:center;justify-content:center;background:${T.mutedFill};color:${soft};margin-bottom:8px}.jx-empty b{font-size:15px}.jx-empty p{font-size:13.5px;color:${soft};max-width:380px;line-height:1.55}.jx-empty>div{display:flex;gap:8px;margin-top:14px;flex-wrap:wrap;justify-content:center}
.jx-quiet{font-size:12.5px!important;color:${soft};line-height:1.6;max-width:820px}.jx-quiet.pad{padding:20px}.jx-calc+.jx-quiet{margin-top:14px}
.jx-note,.jx-bulk{display:flex;align-items:center;gap:10px;padding:8px 10px 8px 16px;border-radius:10px;font-size:13px;line-height:1.5}.jx-note span{flex:1}.jx-note.good{background:${T.posFill};color:${T.pos}}.jx-note.bad,.jx-inline.bad{background:${T.negFill};color:${T.neg}}.jx-inline{padding:9px 20px;font-size:13px}
.jx-bulk{border-radius:0;background:${T.accentFill};padding:8px 20px}
.jx-alloc{padding:16px 20px;border-bottom:1px solid ${hair}}.jx-alloc>div{display:flex;gap:2px;height:9px;border-radius:5px;overflow:hidden}.jx-alloc p{display:flex;gap:6px 18px;flex-wrap:wrap;margin-top:11px!important;font-size:12.5px;color:${soft}}.jx-alloc span{display:inline-flex;align-items:center;gap:6px}.jx-alloc b{color:${T.text}}.jx-alloc em{width:9px;height:9px;border-radius:3px}
${s.map((c, i) => `.jx-alloc .s${i}{background:${c}}`).join("")}
.jx-lots{padding:8px 20px 12px 42px;display:grid;gap:2px;max-height:330px;overflow-y:auto}.jx-lots button{display:grid;grid-template-columns:60px 170px 1fr auto;gap:14px;align-items:center;border:0;background:none;color:${T.text};font-size:12.5px;padding:7px 10px;border-radius:7px;cursor:pointer;text-align:left}.jx-lots button:hover{background:${T.hover}}
.jx-att>div{border-top:1px solid ${hair}}.jx-att>div>button{display:flex;align-items:center;gap:12px;width:100%;border:0;background:none;color:${T.text};padding:13px 20px;font-size:13.5px;cursor:pointer;text-align:left}.jx-att>div>button:hover{background:${T.hover}}.jx-att>div>button span{flex:1}.jx-att i{display:flex;color:${soft};transition:transform .14s}.jx-att i.open{transform:rotate(90deg)}
.jx-att em,.jx-finds em{width:8px;height:8px;border-radius:50%;flex-shrink:0;background:${T.accent}}em.neg{background:${T.red}!important}em.pos{background:${T.green}!important}em.warn{background:${D ? "#fbbf24" : "#d98a1c"}!important}
.jx-att ul{padding:0 12px 10px 32px!important}.jx-att li button{display:flex;justify-content:space-between;gap:12px;width:100%;border:0;background:none;color:${T.text};font-size:12.5px;padding:7px 8px;border-radius:7px;cursor:pointer}.jx-att li button:hover{background:${T.hover}}.jx-att li span,.jx-att .more{color:${soft}}.jx-att .more{font-size:12.5px;padding:6px 8px}
.jx-feed li{border-top:1px solid ${hair}}.jx-feed button{display:flex;align-items:center;gap:14px;width:100%;border:0;background:none;color:${T.text};padding:10px 20px;font-size:13.5px;text-align:left;cursor:pointer}.jx-feed button:hover{background:${T.hover}}.jx-feed span{min-width:0}.jx-feed span:not(.r){flex:1}.jx-feed small{display:block;margin-top:2px}.jx-feed .r{text-align:right}.jx-feed em{font-style:normal;font-size:11.5px;font-weight:600;width:42px;height:22px;display:flex;align-items:center;justify-content:center;border-radius:6px;background:${T.accentFill};color:${T.accent};flex-shrink:0}.jx-feed em.sell{background:${T.mutedFill};color:${soft}}
.jx-bars{display:grid;gap:5px}.jx-bars>*{display:grid;grid-template-columns:minmax(96px,130px) 1fr minmax(76px,auto);gap:14px;align-items:center;font-size:13px;color:${T.text};border:0;background:none;padding:6px 0;text-align:left;border-radius:6px}.jx-bars>button{cursor:pointer}.jx-bars>.dim{opacity:.45}.jx-bars-l{font-weight:600;overflow:hidden;text-overflow:ellipsis}.jx-bars-l small{display:block}.jx-bars-t{display:block}.jx-bars-t i{display:block;height:12px;min-width:2px;border-radius:0 4px 4px 0;background:${T.green}}.jx-bars-t i.neg{background:${T.red}}.jx-bars-t i.plain{background:${s[2]}}.jx-bars b{text-align:right}
.jx-cal-nav{display:flex;align-items:center;gap:4px;font-size:13px}.jx-cal-nav b{min-width:70px;text-align:center}
.jx-cal{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:5px}.jx-cal-h{font-size:11.5px;color:${soft};text-align:center;padding-bottom:2px}
.jx-cal-d{min-height:58px;border-radius:8px;border:1px solid ${hair};padding:5px 7px;display:flex;flex-direction:column;overflow:hidden}.jx-cal-d.off{border-color:transparent}.jx-cal-d span{font-size:11px;color:${soft}}.jx-cal-d b{font-size:11.5px;margin-top:3px;white-space:nowrap;letter-spacing:-.02em}.jx-cal-d small{font-size:10.5px;white-space:nowrap}
.jx-cal-f{display:flex;flex-wrap:wrap;gap:6px 20px;margin-top:14px!important;font-size:12.5px;color:${soft}}
.jx-finds{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:0;border-top:1px solid ${line};border-bottom:1px solid ${line}}.jx-finds>div{padding:16px 20px 16px 0;position:relative}.jx-finds em{display:block;margin-bottom:10px}.jx-finds b{font-size:14px;line-height:1.4;display:block}.jx-finds p{font-size:13px;color:${soft};margin-top:4px;line-height:1.5}
.jx-hist{display:grid;grid-template-columns:repeat(9,minmax(0,1fr));gap:8px;align-items:end}.jx-hist>div{display:flex;flex-direction:column;align-items:center;gap:5px;font-size:12px}.jx-hist i{width:100%;max-width:64px;border-radius:4px 4px 0 0;background:${T.green}}.jx-hist i.neg{background:${T.red}}.jx-hist span{border-top:1px solid ${line};width:100%;text-align:center;padding-top:7px;margin-top:-5px;color:${soft};font-size:11.5px;min-height:38px}
.jx-calc>div{display:flex;justify-content:space-between;gap:16px;padding:9px 0;border-top:1px solid ${hair};font-size:13.5px}.jx-calc>div:first-child{border-top:0}.jx-calc dt small{display:block;margin-top:1px}.jx-calc dd{font-weight:600;text-align:right}.jx-calc .t{border-top:1px solid ${T.borderStrong};font-weight:600}.jx-calc .t dd{font-size:17px}
.jx-cards .jx-card{border-top:1px solid ${hair}}.jx-cards .jx-card:first-child{border-top:0}.jx-card>button{display:flex;justify-content:space-between;gap:12px;width:100%;border:0;background:none;color:${T.text};padding:13px 16px;text-align:left;font-size:13px;cursor:pointer}.jx-card span:not(.jx-tag):not(.jx-n){display:flex;flex-direction:column;gap:3px;min-width:0}.jx-card .r{align-items:flex-end;text-align:right}.jx-card b{font-size:14.5px}
.jx-more{display:flex;align-items:center;justify-content:center;gap:14px;font-size:12.5px;color:${soft}}
.jx-over{position:fixed;inset:0;z-index:1000;background:rgba(4,10,20,.5);backdrop-filter:blur(3px);display:flex;align-items:center;justify-content:center;padding:20px;font-family:'IBM Plex Sans',-apple-system,sans-serif;color:${T.text};animation:jx-in .14s ease-out}
.jx-dialog{background:${T.card};border:1px solid ${line};border-radius:16px;width:460px;max-width:100%;max-height:calc(100dvh - 40px);display:flex;flex-direction:column;box-shadow:0 30px 80px rgba(0,0,0,.35)}
.jx-over.side{justify-content:flex-end;padding:0}.jx-over.side .jx-dialog{height:100dvh;max-height:none;border-radius:0;border-width:0 0 0 1px;animation:jx-side .2s cubic-bezier(.2,.8,.2,1)}
.jx-dialog>header{display:flex;justify-content:space-between;align-items:flex-start;padding:20px 16px 14px 24px}.jx-dialog h2{font-size:19px;font-weight:600;letter-spacing:-.02em}.jx-dialog header p{font-size:13px;color:${soft};margin-top:3px}
.jx-dialog-body{padding:4px 24px 22px;overflow-y:auto;flex:1}.jx-dialog h3{font-size:13.5px;font-weight:600;margin:22px 0 6px}
.jx-dialog>footer{display:flex;justify-content:flex-end;gap:8px;padding:14px 24px calc(14px + env(safe-area-inset-bottom,0px));border-top:1px solid ${hair}}
.jx-form{display:grid;gap:15px}.jx-field>span{display:block;font-size:12.5px;font-weight:600;margin-bottom:6px;color:${soft}}.jx-field input,.jx-field select{width:100%;height:40px;padding:0 12px;border-radius:9px;border:1px solid ${T.inputBorder};background:${T.inputBg};color:${T.text};font-size:14px;outline:0;color-scheme:${D ? "dark" : "light"}}.jx-field input:focus,.jx-field select:focus{border-color:${T.inputFocus};box-shadow:${ring}}.jx-field small{display:block;margin-top:5px}.jx-err{color:${T.neg};font-size:13px}
.jx-pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;align-items:start}.jx-with{display:flex;gap:8px}.jx-with input{flex:1;min-width:0}.jx-with .jx-btn{height:40px;padding:0 11px;font-size:12.5px}
.jx-sug{position:relative}.jx-sug ul{position:absolute;z-index:5;left:0;right:0;top:calc(100% + 4px);max-height:230px;overflow-y:auto;list-style:none;margin:0;padding:4px;background:${T.card};border:1px solid ${line};border-radius:10px;box-shadow:0 14px 34px rgba(0,0,0,.24)}.jx-sug li{padding:8px 10px;border-radius:7px;font-size:13.5px;font-weight:600;cursor:pointer}.jx-sug li.on{background:${T.hover}}
.jx-sum{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:11px 14px;border-radius:10px;background:${tint};border:1px solid ${hair};font-size:13px;color:${soft}}.jx-sum b{font-size:15px;color:${T.text}}.jx-sum b.jx-pos{color:${T.pos}}.jx-sum b.jx-neg{color:${T.neg}}
.jx-form h3{margin:8px 0 -3px;padding-top:16px;border-top:1px solid ${hair}}.jx-form .jx-btn{align-self:start}
.jx-callout{display:flex;align-items:center;gap:14px;flex-wrap:wrap;padding:11px 14px 11px 18px;border-radius:12px;background:${T.amberFill};color:${T.text};font-size:13.5px;line-height:1.5}.jx-callout span{flex:1;min-width:200px}
.jx-big{display:flex;align-items:baseline;gap:12px;flex-wrap:wrap;margin-bottom:18px}.jx-big .jx-n{font-size:32px;font-weight:600;letter-spacing:-.035em}.jx-big>span:last-child{font-size:13.5px;color:${soft}}
.jx-facts>div{display:flex;justify-content:space-between;gap:16px;padding:9px 0;border-top:1px solid ${hair};font-size:13.5px}.jx-facts dt{color:${soft}}.jx-facts dd{font-weight:600;text-align:right}
.jx-prose{font-size:13.5px;line-height:1.65;white-space:pre-wrap;color:${soft};margin-top:8px!important;overflow-wrap:anywhere}.jx-chips{display:flex;gap:6px;flex-wrap:wrap;margin:8px 0!important}
.jx-ladder{padding:14px 16px;border-radius:12px;background:${tint};border:1px solid ${hair};margin-bottom:14px}.jx-ladder-t{position:relative;height:8px;border-radius:4px;background:${T.mutedFill};margin:6px 0 16px}.jx-ladder-t i{position:absolute;top:0;height:100%;background:${T.green}}.jx-ladder-t i.neg{background:${T.red}}.jx-ladder-t span{position:absolute;top:-4px;width:3px;height:16px;border-radius:2px;transform:translateX(-50%);background:${soft}}.jx-ladder-t .pos{background:${T.green}}.jx-ladder-t .neg{background:${T.red}}.jx-ladder-t .now{width:14px;height:14px;top:-3px;border-radius:50%;background:${T.text};border:3px solid ${T.card};box-shadow:0 0 0 1px ${T.text}}
.jx-ladder dl{display:flex;justify-content:space-between;gap:10px}.jx-ladder dt{font-size:12px;color:${soft};display:flex;align-items:center;gap:5px}.jx-ladder dd{font-size:13px;font-weight:600;margin-top:2px}.jx-ladder em{width:7px;height:7px;border-radius:2px;background:${soft}}.jx-ladder em.now{border-radius:50%;background:${T.text}}
@keyframes jx-in{from{opacity:0}}@keyframes jx-side{from{transform:translateX(24px);opacity:0}}
@media (max-width:1080px){.jx-lead{grid-template-columns:1fr}.jx-lead-l{border-right:0;border-bottom:1px solid ${hair}}}
@media (max-width:900px){.jx-two{grid-template-columns:minmax(0,1fr)}}
@media (max-width:720px){
.jx-shell .journal-main{padding:18px 14px 40px}.journal-main-inner>div.jx{gap:14px}.jx-nav{padding:0 6px}.jx-nav a{height:44px;padding:0 11px}.jx-nav a svg{display:none}.jx-nav a[aria-current]::after{left:11px;right:11px}
.jx-head h1{font-size:23px}.jx-actions{width:100%}.jx-actions>.jx-btn{flex:1 1 auto;height:40px}.jx-actions>.jx-pick{flex:1 1 100%;height:40px}.jx-pick select{flex:1;max-width:none}
.jx-strip>div,.jx-strip.quad>div{flex:1 1 44%;padding:12px 14px}.jx-strip dd{font-size:18px}.jx-strip dt,.jx-strip small{white-space:normal}
.jx-panel>header{padding:14px 16px 10px}.jx-body{padding:4px 14px 16px}.jx-lead-l{padding:18px 16px}.jx-lead-r{padding:16px 10px 8px}.jx-lead-r header{padding:0 6px}
.jx-search{width:100%;height:42px}.jx-search input{font-size:16px}.jx-field input,.jx-field select{font-size:16px;height:44px}.jx-tools .sp{display:none}.jx-tools .jx-pick{flex:1}
.jx-table td,.jx-table th{padding-left:12px;padding-right:12px}.jx-acts{opacity:1}
.jx-cal{gap:3px}.jx-cal-d{min-height:48px;padding:3px 4px}.jx-cal-d b{font-size:9.5px;letter-spacing:-.05em}.jx-cal-d small{display:none}
.jx-hist{gap:3px}.jx-hist span{font-size:9.5px;min-height:44px}.jx-lots{padding:0 10px 10px}.jx-lots button{grid-template-columns:auto 1fr auto;gap:8px}.jx-lots button>:nth-child(3){display:none}.jx-feed button,.jx-att>div>button{padding-left:16px;padding-right:16px}
.jx-over:not(.side){align-items:flex-end;padding:0}.jx-over:not(.side) .jx-dialog{border-radius:18px 18px 0 0;width:100%;max-height:92dvh}
}
@media (prefers-reduced-motion:reduce){.jx-over,.jx-over .jx-dialog{animation:none!important}.jx-shell *{transition:none!important}}
`;
}

export { MINUS, DASH, MON, isNum, num, money, signed, pct, plural, day10, niceDate, isoOf, todayISO, utc, daysBetween, addDays, shiftMonths, fyOf, fyStart, sum, readLS, writeLS, useSaved, useBelow, saveFile, parseCSV, csvDate, importCSV, csvAmount, statsOf, equityOf, monthsOf, ICON, Icon, tone, Val, Btn, IconBtn, FileBtn, Seg, Pick, Panel, Strip, pn, Empty, STATUS, Status, Notice, Th, sortBy, Overlay, JournalHero, Head, RUPEE, AN_MON, AN_MONO, anCompact, anFull, anAlpha, anTicks, anMonthLabel, anDateLabel, useElWidth, AnTooltip, AnTipRow, AnEquityChart, AnMonthlyChart, AnHeatmap, AN_DIST_BINS, AN_HOLD_BUCKETS, Bars, PnlCalendar, Field, css };
