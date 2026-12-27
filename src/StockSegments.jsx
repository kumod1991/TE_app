import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { buildSegmentModel, companyModel, snapshot, bridge, series, heat, capital, headline, takeaways, periodLabel } from "./segmentModel";

// Segments page: where the company earns its money, what is changing, and where capital is tied up.
// Data: get_stock_segments(p_symbol), filled by fetch_nse_segments.py from NSE XBRL results.
// Companies with a single segment get the same page built from their own quarterly results.

const URL_ = import.meta.env.VITE_SUPABASE_URL, KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;
const SANS = "'IBM Plex Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
const MONO = "'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, monospace";
// Fixed order, checked for colour-blind separation on the light and dark card surfaces.
const LIGHT = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"];
const DARK = ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263"];
const REST = "#94a3b8";

// ─── FORMAT ───────────────────────────────────────────────────────────────────
const cr = v => (v == null ? "--" : `${v < 0 ? "−" : ""}₹${Math.abs(v) >= 100 ? Math.round(Math.abs(v)).toLocaleString("en-IN") : Math.abs(v).toFixed(1)} Cr`);
const plain = v => (v == null ? "--" : `${v < 0 ? "−" : ""}${Math.abs(v) >= 100 ? Math.round(Math.abs(v)).toLocaleString("en-IN") : Math.abs(v).toFixed(1)}`);
const axisCr = v => (Math.abs(v) >= 1e5 ? `${+(v / 1e5).toFixed(2)}L` : Math.abs(v) >= 1e4 ? `${+(v / 1e3).toFixed(1)}K` : v.toLocaleString("en-IN")).replace("-", "−");
const p1 = v => (v == null ? "--" : `${v < 0 ? "−" : ""}${Math.abs(v).toFixed(1)}%`);
const signed = (v, suf = "%") => (v == null ? "--" : `${v > 0.049 ? "+" : v < -0.049 ? "−" : ""}${Math.abs(v).toFixed(Math.abs(v) >= 100 ? 0 : 1)}${suf}`);
const big = v => (v == null ? "--" : v > 200 ? "Over 200%" : p1(v));
const mix = (hex, a) => { const x = parseInt(hex.slice(1), 16); return `rgba(${x >> 16}, ${(x >> 8) & 255}, ${x & 255}, ${a})`; };
const cut = (s, k) => (s.length > k ? `${s.slice(0, k - 1).trimEnd()}…` : s);
function ticks(lo, hi, count = 4) {
    const raw = (hi - lo) / count || 1, mag = 10 ** Math.floor(Math.log10(raw)), f = raw / mag, step = (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * mag, out = [];
    for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + step * 1e-6; v += step) out.push(Number(v.toFixed(8)));
    return out;
}

// ─── SMALL PIECES ─────────────────────────────────────────────────────────────
function useWidth() {
    const ref = useRef(null), [w, setW] = useState(0);
    useLayoutEffect(() => {
        const el = ref.current;
        if (!el) return undefined;
        setW(el.clientWidth);
        if (typeof ResizeObserver === "undefined") return undefined;
        const ro = new ResizeObserver(e => setW(Math.floor(e[0].contentRect.width)));
        ro.observe(el);
        return () => ro.disconnect();
    }, []);
    return [ref, w];
}
const Card = ({ title, sub, right, children, flush }) => (
    <section className="stk-card">
        {title && <div className="stk-card-head"><div style={{ minWidth: 0, flex: "1 1 260px" }}><h3>{title}</h3>{sub && <p>{sub}</p>}</div>{right && <div className="stk-controls">{right}</div>}</div>}
        <div className={flush ? "" : "sg-pad"}>{children}</div>
    </section>
);
const Seg = ({ label, options, value, onChange }) => (
    <div className="ptd-peer-seg small stk-seg" role="group" aria-label={label}>
        {options.map(([id, l, off]) => <button key={id} type="button" disabled={!!off} title={off || undefined} data-on={value === id ? "1" : "0"} aria-pressed={value === id} onClick={() => onChange(id)}>{l}</button>)}
    </div>
);
const Dot = ({ c }) => <i className="sg-dot" style={{ background: c }} />;
const Delta = ({ v, suf, C, D }) => <span style={{ color: v == null || Math.abs(v) < (suf ? 0.15 : 0.05) ? D.muted : v > 0 ? C.green : C.rose }}>{signed(v, suf)}</span>;
function Tip({ x, y = 0, w, children }) {
    const half = Math.min(120, w / 2);
    return <div className="sg-tip" style={{ left: Math.min(Math.max(x, half), Math.max(w - half, half)), top: y }}>{children}</div>;
}
const TipRow = ({ c, l, v, strong }) => <div className="sg-tiprow" style={strong ? { fontWeight: 600 } : undefined}>{c && <Dot c={c} />}<span>{l}</span><b>{v}</b></div>;
// Legend doubles as the page-wide highlighter: pick a segment once and every chart follows.
function Legend({ items, focus, setFocus, colour }) {
    if (items.length < 2) return null;
    return (
        <div className="sg-legend">
            {items.map(s => (
                <button key={s.id} type="button" aria-pressed={focus === s.id} data-dim={focus && focus !== s.id ? "1" : "0"} onClick={() => setFocus(focus === s.id ? null : s.id)}><Dot c={colour(s)} />{s.name}</button>
            ))}
        </div>
    );
}

// ─── VALUE MAP: revenue → profit → capital, with a ribbon per segment ─────────
function ValueMap({ S, M, colour, focus, setFocus, D }) {
    const [ref, w] = useWidth(), [hov, setHov] = useState(null);
    const H = 330, top = 30, gap = 3, on = hov || focus;
    const cols = [["shareRev", "Revenue"], ["shareRes", "Profit"], ["shareCap", M.capLabel]].filter(([k]) => S.rows.some(r => r[k] > 0));
    const order = [...S.rows].sort((a, b) => (a.s.slot < 0 ? 99 : a.s.slot) - (b.s.slot < 0 ? 99 : b.s.slot));
    const narrow = w < 520, nameW = narrow ? 0 : Math.min(190, w * 0.27), bw = narrow ? 58 : 76;
    const x = i => nameW + (cols.length < 2 ? 0 : (i * (w - nameW - bw)) / (cols.length - 1));
    const box = {};
    cols.forEach(([k], ci) => {
        const rs = order.filter(r => r[k] > 0), free = H - top - gap * (rs.length - 1);
        let y = top;
        rs.forEach(r => { const h = Math.max(2, (r[k] / 100) * free); box[ci + r.id] = { x: x(ci), y, h, v: r[k] }; y += h + gap; });
    });
    const show = r => ({ opacity: on && on !== r.id ? 0.18 : 1, transition: "opacity .18s" });
    const hr = S.rows.find(r => r.id === hov), lost = S.rows.filter(r => r.res < 0);
    return (
        <>
            <div ref={ref} style={{ position: "relative", minHeight: H + 6 }} onMouseLeave={() => setHov(null)}>
                {w > 0 && (
                    <svg width={w} height={H + 6} role="img" aria-label={`Share of ${cols.map(c => c[1].toLowerCase()).join(", ")} by segment. ${S.rows.map(r => `${r.name}: ${cols.map(([k, l]) => `${l} ${r[k] == null ? "not filed" : Math.round(r[k]) + "%"}`).join(", ")}`).join("; ")}`}>
                        {cols.map(([, l], i) => <text key={l} x={x(i) + (i === cols.length - 1 && cols.length > 1 ? bw : 0)} y={14} textAnchor={i === cols.length - 1 && cols.length > 1 ? "end" : "start"} fontSize="12.5" fontWeight="600" fontFamily={SANS} fill={D.text}>{l}</text>)}
                        {order.map(r => (
                            <g key={r.id} style={{ ...show(r), cursor: "pointer" }} onMouseEnter={() => setHov(r.id)} onClick={() => setFocus(focus === r.id ? null : r.id)}>
                                {cols.slice(1).map((_, i) => {
                                    const a = box[i + r.id], b = box[i + 1 + r.id];
                                    if (!a || !b) return null;
                                    const x0 = a.x + bw + 2, x1 = b.x - 2, mx = (x0 + x1) / 2;
                                    return <path key={i} d={`M${x0},${a.y}C${mx},${a.y} ${mx},${b.y} ${x1},${b.y}L${x1},${b.y + b.h}C${mx},${b.y + b.h} ${mx},${a.y + a.h} ${x0},${a.y + a.h}Z`} fill={mix(colour(r.s), on === r.id ? 0.34 : 0.16)} />;
                                })}
                                {cols.map((_, i) => {
                                    const b = box[i + r.id];
                                    if (!b) return null;
                                    const dark = r.s.slot === 3 || r.s.slot < 0;
                                    return (
                                        <g key={i}>
                                            <rect x={b.x} y={b.y} width={bw} height={b.h} rx={Math.min(4, b.h / 2)} fill={colour(r.s)} />
                                            {b.h >= 19 && <text x={b.x + 9} y={b.y + b.h / 2 + 4.5} fontSize="13" fontWeight="600" fontFamily={MONO} fill={dark ? "#0b0b0b" : "#fff"}>{Math.round(b.v)}%</text>}
                                            {i === 0 && nameW > 0 && b.h >= 15 && <text x={nameW - 14} y={b.y + b.h / 2 + 4.5} textAnchor="end" fontSize="12.5" fontWeight="500" fontFamily={SANS} fill={D.text}>{cut(r.name, Math.floor((nameW - 14) / 6.6))}</text>}
                                        </g>
                                    );
                                })}
                            </g>
                        ))}
                    </svg>
                )}
                {hr && box["0" + hr.id] && (
                    <Tip x={x(0) + bw + 110} y={Math.min(H - 110, box["0" + hr.id].y)} w={w}>
                        <div className="sg-tiphead">{hr.name}</div>
                        <TipRow l="Revenue" v={cr(hr.rev)} /><TipRow l="Profit" v={cr(hr.res)} />{hr.cap != null && <TipRow l={M.capLabel} v={cr(hr.cap)} />}
                    </Tip>
                )}
            </div>
            {(narrow || order.some(r => !(box["0" + r.id] && box["0" + r.id].h >= 15))) && <div style={{ marginTop: 14 }}><Legend items={order.map(r => r.s)} focus={focus} setFocus={setFocus} colour={colour} /></div>}
            {lost.length > 0 && <p className="sg-note">Loss-making, so not in the profit column: {lost.map(r => `${r.name} (${cr(r.res)})`).join(", ")}.</p>}
        </>
    );
}

// ─── SCOREBOARD ───────────────────────────────────────────────────────────────
function Spark({ values, c }) {
    const v = values.map((y, i) => [i, y]).filter(p => p[1] != null);
    if (v.length < 2) return null;
    const lo = Math.min(...v.map(p => p[1])), hi = Math.max(...v.map(p => p[1])), n = values.length - 1;
    const pt = ([i, y]) => `${(3 + (i / n) * 80).toFixed(1)},${(24 - ((y - lo) / (hi - lo || 1)) * 20).toFixed(1)}`;
    return <svg width="88" height="28" aria-hidden="true" style={{ display: "block", marginLeft: "auto" }}><polyline points={v.map(pt).join(" ")} fill="none" stroke={c} strokeWidth="1.75" strokeLinejoin="round" strokeLinecap="round" /><circle cx={pt(v.at(-1)).split(",")[0]} cy={pt(v.at(-1)).split(",")[1]} r="3" fill={c} /></svg>;
}
function Columns({ labels, values, c, D, C, fmt, title }) {
    const [ref, w] = useWidth(), [hi, setHi] = useState(null);
    const v = values.filter(x => x != null), H = 118, pt = 8, pb = 20;
    const mx = Math.max(0, ...v), mn = Math.min(0, ...v), y = k => pt + ((mx - k) / (mx - mn || 1)) * (H - pt - pb), gw = w / values.length;
    const at = hi ?? values.length - 1;
    return (
        <div>
            <div className="sg-minihead"><span>{title}</span><b>{values[at] == null ? "--" : fmt(values[at])} <i>{labels[at]}</i></b></div>
            <div ref={ref} onMouseLeave={() => setHi(null)}>
                {w > 0 && v.length > 0 && (
                    <svg width={w} height={H} role="img" aria-label={`${title}, ${labels[0]} to ${labels.at(-1)}`}>
                        <line x1="0" x2={w} y1={y(0)} y2={y(0)} stroke={D.border} />
                        {values.map((k, i) => k != null && <rect key={i} x={i * gw + gw * 0.16} width={Math.min(22, gw * 0.68)} y={Math.min(y(k), y(0))} height={Math.max(1.5, Math.abs(y(k) - y(0)))} rx="2.5" fill={k < 0 ? C.rose : c} opacity={hi == null || hi === i ? 1 : 0.4} />)}
                        {values.map((_, i) => <rect key={"h" + i} x={i * gw} width={gw} y="0" height={H} fill="transparent" onMouseEnter={() => setHi(i)} onTouchStart={() => setHi(i)} />)}
                        <text x="0" y={H - 5} fontSize="10.5" fontFamily={SANS} fill={D.muted}>{labels[0]}</text><text x={w} y={H - 5} textAnchor="end" fontSize="10.5" fontFamily={SANS} fill={D.muted}>{labels.at(-1)}</text>
                    </svg>
                )}
            </div>
        </div>
    );
}
function Scoreboard({ S, M, colour, focus, setFocus, C, D, isPhone }) {
    const [open, setOpen] = useState(null);
    const rets = S.rows.some(r => r.ret != null), yoy = S.rows.some(r => r.growth != null), hasRes = M.hasRes;
    const toneC = t => (t === "good" ? C.green : t === "weak" ? C.rose : C.amber);
    const span = 5 + (yoy ? 1 : 0) + (hasRes ? 2 : 0) + (hasRes && yoy ? 1 : 0) + (rets ? 1 : 0) - 2;
    const start = Math.max(0, M.periods.length - (isPhone ? 10 : 16));
    return (
        <div className="sg-scroll">
            <table className="sg-table">
                <thead><tr>
                    <th className="sg-name">Segment</th><th>Revenue, ₹ Cr</th><th className="sg-l">Share of revenue</th>{yoy && <th>Growth</th>}
                    {hasRes && <th>Profit, ₹ Cr</th>}{hasRes && <th>Margin</th>}{hasRes && yoy && <th>Margin change</th>}{rets && <th>{M.isFin ? "Return on assets" : "ROCE"}</th>}<th>Revenue trend</th>
                </tr></thead>
                <tbody>
                    {S.rows.map(r => {
                        const c = colour(r.s), isOpen = open === r.id;
                        return (
                            <React.Fragment key={r.id}>
                                <tr className="sg-row" data-dim={focus && focus !== r.id ? "1" : "0"} data-open={isOpen ? "1" : "0"}>
                                    <th scope="row" className="sg-name">
                                        <button type="button" aria-expanded={isOpen} onClick={() => { setOpen(isOpen ? null : r.id); setFocus(isOpen ? null : r.id); }}>
                                            <Dot c={c} /><span><b>{r.name}</b>{r.role && <em><u style={{ background: toneC(r.role.tone) }} />{r.role.t}</em>}</span>
                                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ transform: isOpen ? "rotate(180deg)" : "none" }}><path d="M6 9l6 6 6-6" /></svg>
                                        </button>
                                    </th>
                                    <td className="sg-strong">{plain(r.rev)}</td>
                                    <td className="sg-l"><div className="sg-share"><span><i style={{ width: `${r.shareRev || 0}%`, background: c }} /></span>{r.shareRev == null ? "--" : `${r.shareRev.toFixed(r.shareRev < 10 ? 1 : 0)}%`}</div></td>
                                    {yoy && <td><Delta v={r.growth} C={C} D={D} /></td>}
                                    {hasRes && <td style={r.res < 0 ? { color: C.rose } : undefined}>{plain(r.res)}</td>}
                                    {hasRes && <td>{p1(r.margin)}</td>}
                                    {hasRes && yoy && <td><Delta v={r.dMargin} suf=" pts" C={C} D={D} /></td>}
                                    {rets && <td>{big(r.ret)}</td>}
                                    <td><Spark values={r.s.q.rev.slice(-12)} c={c} /></td>
                                </tr>
                                {isOpen && (
                                    <tr className="sg-detail"><td colSpan={span + 2}>
                                        <div className="sg-minis">
                                            <Columns title="Revenue" labels={M.labels.slice(start)} values={r.s.q.rev.slice(start)} c={c} D={D} C={C} fmt={cr} />
                                            {hasRes && <Columns title="Profit" labels={M.labels.slice(start)} values={r.s.q.res.slice(start)} c={c} D={D} C={C} fmt={cr} />}
                                            {hasRes && <Columns title="Margin" labels={M.labels.slice(start)} values={r.s.q.rev.slice(start).map((v, i) => (v > 0 && r.s.q.res[start + i] != null ? (100 * r.s.q.res[start + i]) / v : null))} c={c} D={D} C={C} fmt={p1} />}
                                        </div>
                                    </td></tr>
                                )}
                            </React.Fragment>
                        );
                    })}
                    {S.rows.length > 1 && (
                        <tr className="sg-total">
                            <th scope="row" className="sg-name">All segments</th><td>{plain(S.rev)}</td><td className="sg-l">100%</td>{yoy && <td><Delta v={S.growth} C={C} D={D} /></td>}
                            {hasRes && <td>{plain(S.res)}</td>}{hasRes && <td>{p1(S.margin)}</td>}{hasRes && yoy && <td><Delta v={S.dMargin} suf=" pts" C={C} D={D} /></td>}{rets && <td>{big(S.ret)}</td>}<td />
                        </tr>
                    )}
                </tbody>
            </table>
        </div>
    );
}

// ─── TREND EXPLORER ───────────────────────────────────────────────────────────
function Trend({ M, colour, focus, setFocus, D, isPhone, single }) {
    const [metric, setMetric] = useState("rev"), [view, setView] = useState("q"), [table, setTable] = useState(false);
    const [ref, w] = useWidth(), [hi, setHi] = useState(null);
    const hasRet = !single && M.segs.some(s => s.q.cap.some(v => v != null)) && M.hasRes && M.segs.some(s => s.ttm.res.some(v => v != null));
    const metrics = [["rev", "Revenue"], M.hasRes && ["res", "Profit"], M.hasRes && ["margin", "Margin"], !single && ["mix", "Mix"], hasRet && ["ret", M.retLabel]].filter(Boolean);
    const views = [["q", M.freq === 4 ? "Quarterly" : "Half-yearly"], M.segs.some(s => s.ttm.rev.filter(v => v != null).length > 1) && ["ttm", "12 months"], M.years.length > 1 && ["year", "Yearly"]].filter(Boolean);
    const full = useMemo(() => series(M, metric, view), [M, metric, view]);
    const keep = isPhone ? 9 : 24, data = { labels: full.labels.slice(-keep), series: full.series.map(s => ({ ...s, values: s.values.slice(-keep) })) };
    const col = s => (s.slot < 0 ? REST : colour(s)), stack = ["rev", "res", "mix"].includes(metric), money = metric === "rev" || metric === "res";
    const shown = focus && data.series.some(s => s.id === focus) ? focus : null, f = money ? cr : p1;
    const n = data.labels.length, H = 340, L = 50, R = 12, T = 14, B = 28, pw = Math.max(0, w - L - R), ph = H - T - B;
    let lo = 0, hi_ = 0;
    if (stack) for (let i = 0; i < n; i++) { let a = 0, b = 0; data.series.forEach(s => { const v = s.values[i] || 0; if (shown && s.id !== shown) return; if (v > 0) a += v; else b += v; }); hi_ = Math.max(hi_, a); lo = Math.min(lo, b); }
    else { const v = data.series.flatMap(s => s.values).filter(x => x != null); lo = Math.min(0, ...v); hi_ = Math.max(0, ...v); }
    if (metric === "mix" && !shown) hi_ = 100; else hi_ *= 1.05; lo *= 1.05;
    const y = v => T + ((hi_ - v) / (hi_ - lo || 1)) * ph, gw = pw / Math.max(1, n), cx = i => L + (i + 0.5) * gw, bw = Math.min(30, gw * 0.7);
    const every = Math.max(1, Math.ceil(46 / Math.max(1, gw))), tk = ticks(lo, hi_, 4);
    const tot = i => data.series.reduce((a, s) => a + (s.values[i] || 0), 0);
    return (
        <Card title={single ? "Performance over time" : "Every segment over time"} sub={money ? "₹ Cr" : metric === "mix" ? "Share of segment revenue" : metric === "margin" ? "Segment profit as % of segment revenue" : `12-month segment profit as % of ${M.capLabel.toLowerCase()}`}
            right={<><Seg label="Measure" options={metrics} value={metric} onChange={m => { setMetric(m); setHi(null); }} />{views.length > 1 && <Seg label="Period" options={views} value={view} onChange={v => { setView(v); setHi(null); }} />}</>}>
            <Legend items={data.series} focus={focus} setFocus={setFocus} colour={col} />
            {table ? (
                <div className="sg-scroll" style={{ margin: "0 -20px" }}><table className="sg-table sg-compact"><thead><tr><th className="sg-name">Segment</th>{data.labels.map(l => <th key={l}>{l}</th>)}</tr></thead>
                    <tbody>{data.series.map(s => <tr key={s.id} className="sg-row"><th scope="row" className="sg-name"><Dot c={col(s)} />{s.name}</th>{s.values.map((v, i) => <td key={i}>{money ? plain(v) : p1(v)}</td>)}</tr>)}</tbody></table></div>
            ) : (
                <div ref={ref} style={{ position: "relative", minHeight: H }} onMouseLeave={() => setHi(null)}>
                    {w > 0 && n > 0 && (
                        <svg width={w} height={H} role="img" aria-label={`${metrics.find(m => m[0] === metric)[1]} by segment, ${data.labels[0]} to ${data.labels.at(-1)}. Use Show as table for the figures.`}>
                            {tk.map(v => <g key={v}><line x1={L} x2={w - R} y1={y(v)} y2={y(v)} stroke={D.border} /><text x={L - 9} y={y(v) + 4} textAnchor="end" fontSize="11" fontFamily={MONO} fill={D.muted}>{money ? axisCr(v) : `${v}%`.replace("-", "−")}</text></g>)}
                            {hi != null && <rect x={L + hi * gw} y={T - 6} width={gw} height={ph + 10} rx="6" fill={D.soft} />}
                            {lo < 0 && <line x1={L} x2={w - R} y1={y(0)} y2={y(0)} stroke={D.muted} />}
                            {stack ? data.labels.map((_, i) => {
                                let up = 0, dn = 0;
                                return <g key={i}>{data.series.map(s => {
                                    const v = s.values[i];
                                    if (!v || (shown && s.id !== shown)) return null;
                                    const a = v > 0 ? up : dn, b = a + v;
                                    if (v > 0) up = b; else dn = b;
                                    const h = Math.abs(y(a) - y(b)), g = h > 5 ? 2 : 0;
                                    return <rect key={s.id} x={cx(i) - bw / 2} width={bw} y={Math.min(y(a), y(b)) + (v > 0 ? 0 : g)} height={Math.max(1, h - g)} rx={Math.min(2.5, h / 2)} fill={col(s)} />;
                                })}</g>;
                            }) : data.series.map(s => {
                                let d = "";
                                s.values.forEach((v, i) => { if (v != null) d += `${d && s.values[i - 1] != null ? "L" : "M"}${cx(i).toFixed(1)},${y(v).toFixed(1)}`; });
                                const li = s.values.reduce((m, v, i) => (v != null ? i : m), 0);
                                return <g key={s.id} opacity={shown && shown !== s.id ? 0.14 : 1}><path d={d} fill="none" stroke={col(s)} strokeWidth={shown === s.id ? 3 : 2} strokeLinejoin="round" strokeLinecap="round" />
                                    {s.values.map((v, i) => v != null && (i === li || i === hi || (s.values[i - 1] == null && s.values[i + 1] == null)) && <circle key={i} cx={cx(i)} cy={y(v)} r="4.5" fill={col(s)} stroke={D.card} strokeWidth="2" />)}</g>;
                            })}
                            {data.labels.map((l, i) => (n - 1 - i) % every === 0 && <text key={l} x={cx(i)} y={H - 7} textAnchor="middle" fontSize="11" fontFamily={SANS} fill={hi === i ? D.text : D.muted}>{l}</text>)}
                            {data.labels.map((l, i) => <rect key={"h" + l} x={L + i * gw} width={gw} y="0" height={H} fill="transparent" onMouseEnter={() => setHi(i)} onTouchStart={() => setHi(i)} />)}
                        </svg>
                    )}
                    {hi != null && data.series.length > 0 && (
                        <Tip x={cx(hi) + (hi > n / 2 ? -150 : 150)} y={10} w={w}>
                            <div className="sg-tiphead">{data.labels[hi]}</div>
                            {[...data.series].filter(s => s.values[hi] != null).sort((a, b) => b.values[hi] - a.values[hi]).map(s => <TipRow key={s.id} c={col(s)} l={cut(s.name, 26)} v={f(s.values[hi])} strong={shown === s.id} />)}
                            {money && data.series.length > 1 && <TipRow l="Total" v={cr(tot(hi))} strong />}
                        </Tip>
                    )}
                </div>
            )}
            {M.filled && <p className="sg-note" style={{ marginBottom: 4 }}>{M.filled}: {M.basis === "c" ? "standalone results, as we have no consolidated ones for these periods." : "consolidated results, as we have no standalone ones for these periods."}</p>}
            <button type="button" className="ptd-more" style={{ color: D.accent, marginTop: 8 }} onClick={() => setTable(t => !t)}>{table ? "Show as chart" : "Show as table"}</button>
        </Card>
    );
}

// ─── WHAT CHANGED: a bridge from a year ago to now ────────────────────────────
function Bridge({ S, M, colour, focus, C, D }) {
    const [metric, setMetric] = useState("rev");
    const [ref, w] = useWidth();
    const opts = [["rev", "Revenue"], ["res", "Profit"], ["margin", "Margin"]].filter(([k]) => bridge(S, k));
    const m = opts.some(o => o[0] === metric) ? metric : opts[0] && opts[0][0], b = m && bridge(S, m);
    if (!b) return null;
    const pts = b.unit === "pp", f = v => (pts ? p1(v) : plain(v)), df = v => (pts ? `${v > 0 ? "+" : "−"}${Math.abs(v).toFixed(2)} pts` : `${v > 0 ? "+" : "−"}${plain(Math.abs(v))}`);
    let items = b.items;
    if (items.length > 9) { const keep = [...items].sort((x, y) => Math.abs(y.d) - Math.abs(x.d)).slice(0, 8), rest = items.filter(i => !keep.includes(i)); items = [...items.filter(i => keep.includes(i)), { id: "_r", name: `${rest.length} smaller segments`, d: rest.reduce((a, i) => a + i.d, 0) }]; }
    let run = b.from;
    const steps = items.map(i => { const a = run; run += i.d; return { ...i, a, z: run }; });
    const vals = [b.from, b.to, ...steps.flatMap(s => [s.a, s.z])], mn = Math.min(...vals), mx = Math.max(...vals), sp = mx - mn || Math.abs(mx) || 1;
    // The scale starts near the smallest step so the changes are readable; the two end markers carry the totals.
    const lo = mn - sp * 0.06, hi = mx + sp * 0.06, narrow = w < 460, nw = narrow ? 112 : 168, vw = 96, X = v => nw + ((v - lo) / (hi - lo)) * Math.max(10, w - nw - vw), rh = Math.max(34, Math.min(46, Math.floor(318 / (steps.length + 2)))), mid = rh / 2 + 4, H = (steps.length + 2) * rh;
    const end = (label, v, i) => <g key={label}><text x="0" y={i * rh + mid} fontSize="13" fontWeight="600" fontFamily={SANS} fill={D.text}>{label}</text><line x1={X(v)} x2={X(v)} y1={i * rh + 6} y2={i * rh + rh - 6} stroke={D.text} strokeWidth="3" strokeLinecap="round" /><text x={w} y={i * rh + mid} textAnchor="end" fontSize="13" fontWeight="600" fontFamily={MONO} fill={D.text}>{f(v)}</text></g>;
    return (
        <Card title="What drove the change" sub={`${pts ? "" : "₹ Cr, "}${S.win === "ttm" ? "12 months to " : ""}${S.then} against ${S.win === "ttm" ? "12 months to " : ""}${S.now}`} right={opts.length > 1 && <Seg label="Measure" options={opts} value={m} onChange={setMetric} />}>
            <div ref={ref} style={{ minHeight: H }}>
                {w > 0 && (
                    <svg width={w} height={H} role="img" aria-label={`From ${f(b.from)} to ${f(b.to)}. ${steps.map(s => `${s.name} ${df(s.d)}`).join(", ")}`}>
                        {end("A year ago", b.from, 0)}
                        {steps.map((s, i) => {
                            const y = (i + 1) * rh, l = Math.min(X(s.a), X(s.z)), ww = Math.max(2, Math.abs(X(s.z) - X(s.a)));
                            return (
                                <g key={s.id} opacity={focus && focus !== s.id ? 0.25 : 1}>
                                    <line x1={X(s.a)} x2={X(s.a)} y1={y - (i ? 8 : 6)} y2={y + 8} stroke={D.muted} strokeWidth="1" opacity=".6" />
                                    {s.s && <circle cx="4" cy={y + rh / 2} r="4" fill={colour(s.s)} />}
                                    <text x={s.s ? 15 : 0} y={y + mid} fontSize="12.5" fontFamily={SANS} fill={D.text}>{cut(s.name, narrow ? 14 : 22)}<title>{s.name}</title></text>
                                    <rect x={l} y={y + 8} width={ww} height={rh - 16} rx="3" fill={s.d > 0 ? C.green : C.rose} />
                                    <text x={w} y={y + mid} textAnchor="end" fontSize="12.5" fontWeight="500" fontFamily={MONO} fill={D.subtext}>{df(s.d)}</text>
                                </g>
                            );
                        })}
                        {end("Now", b.to, steps.length + 1)}
                    </svg>
                )}
            </div>
            <p className="sg-note">{m === "margin" ? "“Change in mix” is the effect of revenue moving between richer and thinner segments. The rest is each segment’s own margin change, weighted by its size." : "Bars show each segment’s contribution. The scale does not start at zero."}</p>
        </Card>
    );
}

// ─── GROWTH AGAINST MARGIN ────────────────────────────────────────────────────
function Positioning({ S, colour, focus, setFocus, D }) {
    const [ref, w] = useWidth(), [hov, setHov] = useState(null);
    const pts = S.rows.filter(r => r.growth != null && r.margin != null && r.shareRev >= 0.5); // specks would only stretch the axes
    if (pts.length < 2) return null;
    const clip = (v, a, b) => Math.max(a, Math.min(b, v)), g = r => clip(r.growth, -60, 120), m = r => clip(r.margin, -50, 100);
    const H = 350, L = 46, R = 16, T = 24, B = 40, rad = r => 6 + 22 * Math.sqrt(r.rev / Math.max(...pts.map(p => p.rev)));
    const rng = (v, ref0) => { const a = Math.min(...v, ref0 ?? v[0]), b = Math.max(...v, ref0 ?? v[0]), p = Math.max((b - a) * 0.22, 3); return [a - p, b + p]; };
    const [x0, x1] = rng(pts.map(g), S.growth), [y0, y1] = rng(pts.map(m), S.margin), pw = Math.max(10, w - L - R), ph = H - T - B;
    const X = v => L + ((v - x0) / (x1 - x0)) * pw, Y = v => T + ((y1 - v) / (y1 - y0)) * ph;
    const placed = [], lab = {};
    [...pts].sort((a, b) => b.rev - a.rev).forEach(r => {
        const t = cut(r.name, 22), tw = t.length * 6.7, px = X(g(r)), py = Y(m(r)), k = rad(r) + 6;
        const tries = [[px + k, py + 4, "start"], [px - k, py + 4, "end"], [px, py - k, "middle"], [px, py + k + 9, "middle"]].map(([a, b, an]) => ({ x: a, y: b, an, l: an === "start" ? a : an === "end" ? a - tw : a - tw / 2 }));
        const ok = c => c.l > 2 && c.l + tw < w - 2 && c.y > 34 && c.y < H - B && !placed.some(o => c.l < o.r && c.l + tw > o.l && Math.abs(c.y - o.y) < 14) && !pts.some(o => o !== r && c.l < X(g(o)) + rad(o) && c.l + tw > X(g(o)) - rad(o) && Math.abs(c.y - 4 - Y(m(o))) < rad(o) + 6);
        const c = tries.find(ok);
        if (c) { placed.push({ l: c.l, r: c.l + tw, y: c.y }); lab[r.id] = { ...c, t }; }
    });
    const on = hov || focus, hr = pts.find(r => r.id === hov), q = { fontSize: 11.5, fontFamily: SANS, fill: D.muted };
    return (
        <Card title="Growth against margin" sub="Bubble size is revenue. Dashed lines are the average for all segments.">
            <div ref={ref} style={{ position: "relative", minHeight: H }} onMouseLeave={() => setHov(null)}>
                {w > 0 && (
                    <svg width={w} height={H} role="img" aria-label={pts.map(r => `${r.name}: growth ${p1(r.growth)}, margin ${p1(r.margin)}`).join("; ")}>
                        {ticks(y0, y1, 4).map(v => <g key={"y" + v}><line x1={L} x2={w - R} y1={Y(v)} y2={Y(v)} stroke={D.border} /><text x={L - 8} y={Y(v) + 4} textAnchor="end" fontSize="11" fontFamily={MONO} fill={D.muted}>{`${v}%`.replace("-", "−")}</text></g>)}
                        {ticks(x0, x1, 5).map(v => <text key={"x" + v} x={X(v)} y={H - 22} textAnchor="middle" fontSize="11" fontFamily={MONO} fill={D.muted}>{`${v}%`.replace("-", "−")}</text>)}
                        {S.growth != null && <line x1={X(clip(S.growth, x0, x1))} x2={X(clip(S.growth, x0, x1))} y1={T} y2={T + ph} stroke={D.subtext} strokeWidth="1.5" strokeDasharray="6 4" />}
                        {S.margin != null && <line x1={L} x2={w - R} y1={Y(S.margin)} y2={Y(S.margin)} stroke={D.subtext} strokeWidth="1.5" strokeDasharray="6 4" />}
                        <text x={w - R} y={12} textAnchor="end" style={q}>Faster, richer</text><text x={L} y={12} style={q}>Slower, richer</text>
                        {[...pts].sort((a, b) => b.rev - a.rev).map(r => <circle key={r.id} cx={X(g(r))} cy={Y(m(r))} r={rad(r)} fill={mix(colour(r.s), on && on !== r.id ? 0.16 : 0.82)} stroke={D.card} strokeWidth="2" style={{ cursor: "pointer", transition: "fill .18s" }} onMouseEnter={() => setHov(r.id)} onTouchStart={() => setHov(r.id)} onClick={() => setFocus(focus === r.id ? null : r.id)} />)}
                        {pts.map(r => lab[r.id] && <text key={"t" + r.id} x={lab[r.id].x} y={lab[r.id].y} textAnchor={lab[r.id].an} fontSize="12" fontWeight="500" fontFamily={SANS} fill={on && on !== r.id ? D.muted : D.text} pointerEvents="none" style={{ paintOrder: "stroke", stroke: D.card, strokeWidth: 3 }}>{lab[r.id].t}</text>)}
                        <text x={L + pw / 2} y={H - 4} textAnchor="middle" fontSize="12" fontWeight="500" fontFamily={SANS} fill={D.subtext}>Revenue growth from a year ago</text>
                    </svg>
                )}
                {hr && <Tip x={X(g(hr))} y={Math.max(0, Y(m(hr)) - rad(hr) - 96)} w={w}><div className="sg-tiphead">{hr.name}</div><TipRow l="Growth" v={p1(hr.growth)} /><TipRow l="Margin" v={p1(hr.margin)} /><TipRow l="Revenue" v={cr(hr.rev)} /></Tip>}
            </div>
        </Card>
    );
}

// ─── HEAT MAP ─────────────────────────────────────────────────────────────────
function Heat({ M, colour, focus, C, D, isPhone, single }) {
    const [metric, setMetric] = useState("rev");
    const n = isPhone ? 6 : 12;
    const opts = [["rev", "Revenue growth"], M.hasRes && ["res", "Profit growth"], M.hasRes && ["dm", "Margin change"], M.hasRes && ["margin", "Margin"]].filter(Boolean).filter(([k]) => heat(M, k, n).any);
    if (!opts.length) return null;
    const m = opts.some(o => o[0] === metric) ? metric : opts[0][0];
    const maps = single ? opts.map(([k, l]) => ({ k, h: heat(M, k, n), l })) : [{ k: m, h: heat(M, m, n) }];
    const first = maps.reduce((a, b) => (b.h.labels.length > a.h.labels.length ? b : a)).h.labels;
    const rows = maps.flatMap(({ k, h, l }) => h.rows.map(r => ({ ...r, k, name: l || r.name, id: l ? k : r.id, cells: [...Array(first.length - h.labels.length).fill(null), ...h.cells || r.cells] })));
    const scale = { rev: 30, res: 50, dm: 5, margin: 30 };
    const bg = (k, v) => (v == null ? "transparent" : mix(v >= 0 ? C.green : C.rose, 0.07 + 0.43 * Math.min(1, Math.abs(v) / scale[k])));
    const txt = (k, v) => (v == null ? "" : k === "margin" ? `${v.toFixed(1)}`.replace("-", "−") : signed(v, ""));
    return (
        <Card flush title={single ? "Quarter by quarter" : "How steady is each segment?"} sub={single ? "Growth in % and margin change in points, each against the same period a year earlier." : m === "margin" ? "Segment margin in each period, %" : m === "dm" ? "Margin change from the same period a year earlier, in points" : "Change from the same period a year earlier, %"}
            right={!single && opts.length > 1 && <Seg label="Measure" options={opts} value={m} onChange={setMetric} />}>
            <div className="sg-scroll"><table className="sg-table sg-heat"><thead><tr><th className="sg-name">{single ? "Measure" : "Segment"}</th>{first.map(l => <th key={l}>{l}</th>)}</tr></thead>
                <tbody>{rows.map(r => <tr key={r.id} data-dim={focus && focus !== r.id && !single ? "1" : "0"}><th scope="row" className="sg-name">{!single && <Dot c={colour(r)} />}{r.name}</th>{r.cells.map((v, i) => <td key={i}><span style={{ background: bg(r.k, v) }}>{txt(r.k, v)}</span></td>)}</tr>)}</tbody></table></div>
        </Card>
    );
}

// ─── CAPITAL ──────────────────────────────────────────────────────────────────
function Capital({ M, S, colour, focus, C, D }) {
    const K = useMemo(() => capital(M, S), [M, S]);
    if (!K.any) return null;
    const top = Math.max(10, ...K.rows.map(r => Math.min(r.ret || 0, 60))), inc = K.rows.some(r => r.dCap != null);
    return (
        <Card flush title={M.isFin ? "What each segment earns on its assets" : "What each segment earns on its capital"}
            sub={M.isFin ? "12-month segment profit as % of the segment’s latest assets." : `ROCE is 12-month segment profit as % of the latest assets less liabilities.${inc ? ` The last three columns compare with ${K.span} year${K.span > 1 ? "s" : ""} earlier.` : ""}`}>
            <div className="sg-scroll"><table className="sg-table"><thead><tr><th className="sg-name">Segment</th><th className="sg-l">{M.retLabel}</th><th>{M.capLabel}, ₹ Cr</th><th>Share</th>{inc && <><th>{M.isFin ? "Assets" : "Capital"} added</th><th>Profit added</th><th>Return on new {M.isFin ? "assets" : "capital"}</th></>}</tr></thead>
                <tbody>{K.rows.map(r => (
                    <tr key={r.id} className="sg-row" data-dim={focus && focus !== r.id ? "1" : "0"}>
                        <th scope="row" className="sg-name"><Dot c={colour(r.s)} />{r.name}</th>
                        <td className="sg-l"><div className="sg-share sg-wide"><span><i style={{ width: `${Math.max(0, Math.min(100, (100 * (r.ret || 0)) / top))}%`, background: colour(r.s) }} /></span><b style={r.ret < 0 ? { color: C.rose } : undefined}>{r.ret == null ? "--" : big(r.ret)}</b></div></td>
                        <td>{plain(r.cap)}</td><td>{r.shareCap == null ? "--" : `${r.shareCap.toFixed(0)}%`}</td>
                        {inc && <><td>{r.dCap == null ? "--" : (r.dCap > 0 ? "+" : "") + plain(r.dCap)}</td><td>{r.dRes == null ? "--" : <span style={{ color: r.dRes >= 0 ? C.green : C.rose }}>{(r.dRes > 0 ? "+" : "") + plain(r.dRes)}</span>}</td><td className="sg-strong">{r.inc == null ? "--" : big(r.inc)}</td></>}
                    </tr>))}</tbody></table></div>
        </Card>
    );
}

// ─── HOW IT TIES TO REPORTED PROFIT ───────────────────────────────────────────
const ISSUE = { revenue_sum_mismatch: "segment revenues don’t add up to the filed total", result_sum_mismatch: "segment profits don’t add up to the filed total", assets_sum_mismatch: "segment assets don’t add up to the filed total", liabilities_sum_mismatch: "segment liabilities don’t add up to the filed total", assets_differ_from_balance_sheet: "segment assets don’t match the balance sheet" };
function Sources({ M, D, isPhone }) {
    const [open, setOpen] = useState(false);
    const T = M.totals.filter(Boolean).slice(isPhone ? -3 : -6), lines = [["rev", "Total segment revenue", 1], ["inter", "Less: sales between segments"], ["ops", "Revenue from operations", 1], ["res", "Total segment profit", 1], ["fin", "Less: finance costs"], ["un", "Less: other unallocated costs, net of income"], ["pbt", "Profit before tax", 1]].filter(([k]) => T.some(t => t[k] != null));
    if (!T.length) return null;
    const src = T.at(-1);
    return (
        <div>
            <button type="button" className="ptd-fold" aria-expanded={open} onClick={() => setOpen(o => !o)}>
                <span><span style={{ display: "block", fontSize: 14.5, fontWeight: 600, color: D.text }}>How this ties to reported profit</span><span style={{ display: "block", fontSize: 12.5, color: D.subtext, marginTop: 3 }}>From segment totals to profit before tax, the source filing, and notes on the data</span></span>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ transform: open ? "rotate(180deg)" : "none", flexShrink: 0 }}><path d="M6 9l6 6 6-6" /></svg>
            </button>
            {open && (
                <div style={{ marginTop: 16 }}><Card flush title="From segments to profit before tax" sub={`₹ Cr, ${M.basis === "c" ? "consolidated" : "standalone"}${M.filled ? " where filed" : ""}, as filed`} right={src.url && <a className="stk-link" href={src.url} target="_blank" rel="noopener noreferrer">Open the {periodLabel(src.p)} filing</a>}>
                    <div className="sg-scroll"><table className="sg-table sg-compact"><thead><tr><th className="sg-name">Line</th>{T.map(t => <th key={t.p}>{periodLabel(t.p)}</th>)}</tr></thead><tbody>{lines.map(([k, l, b]) => <tr key={k} className={b ? "sg-total" : "sg-row"}><th scope="row" className="sg-name">{l}</th>{T.map(t => <td key={t.p}>{plain(t[k] == null ? null : Number(t[k]))}</td>)}</tr>)}</tbody></table></div>
                    <div className="sg-pad" style={{ paddingTop: 14 }}>
                        <p className="sg-note" style={{ marginTop: 0 }}>Segment profit is profit before tax and finance costs, as defined by each company. Companies split shared costs differently, so segment margins are best compared over time, not between companies.</p>
                        {M.dead.length > 0 && <p className="sg-note">Discontinued operations are left out of everything above this table: {M.dead.slice(-4).map(d => `${periodLabel(d.p)} ${d.res < 0 ? "loss" : "profit"} of ${cr(Math.abs(d.res))}`).join(", ")}. They are still part of the filed totals here.</p>}
                        {M.sold.length > 0 && <p className="sg-note">{M.sold.join(", ")} later moved to discontinued operations. Past quarters stay in the charts, but growth compares only the continuing segments.</p>}
                        {M.joins.length > 0 && <p className="sg-note">Treated as the same segment after a name change: {M.joins.map(([a, b]) => `${a} → ${b}`).join("; ")}.</p>}
                        {M.flagged.length > 0 && <p className="sg-note">Check before relying on: {M.flagged.slice(-4).map(f => `${periodLabel(f.p)} (${f.issues.map(i => ISSUE[i] || i.replace(/_/g, " ")).join(", ")})`).join("; ")}. Returns leave out the affected figures.</p>}
                    </div>
                </Card></div>
            )}
        </div>
    );
}

// ─── HEADER ───────────────────────────────────────────────────────────────────
function Header({ main, more, tiles, controls, chips, D }) {
    return (
        <section className="stk-card">
            <div className="sg-head"><div style={{ minWidth: 0, flex: "1 1 460px" }}><h3>{main}</h3>{more && <p>{more}</p>}{chips}</div>{controls && <div className="stk-controls">{controls}</div>}</div>
            <dl className="sg-tiles" style={{ "--n": tiles.length }}>{tiles.map(t => <div key={t.l}><dt>{t.l}</dt><dd className={t.text ? "is-text" : ""}>{t.v}</dd><span style={{ color: D.subtext }}>{t.s || " "}</span></div>)}</dl>
        </section>
    );
}
function Takeaways({ M, S, C, D }) {
    const t = useMemo(() => takeaways(M, S), [M, S]);
    const list = (items, c, mark, head, empty) => (
        <div><div className="sg-side" style={{ color: c }}>{head}</div>
            {items.length ? items.map(s => <div key={s.title} className="sg-signal"><i style={{ background: mix(c, 0.14), color: c }}>{mark}</i><div><b>{s.title}</b><p>{s.detail}</p></div></div>) : <p className="sg-note">{empty}</p>}</div>
    );
    return (
        <Card title="What the segments are saying" sub="Rule-based checks on growth, margins, losses, concentration and capital.">
            <div className="sg-signals">{list(t.pos, C.green, "✓", "Working well", "Nothing stands out yet.")}{list(t.neg, C.rose, "!", "Worth watching", "No concerns raised by these checks.")}</div>
        </Card>
    );
}

// ─── PAGE ─────────────────────────────────────────────────────────────────────
const CACHE = new Map(), TTL = 10 * 60 * 1000;
async function load(sym, signal) {
    let err;
    for (let i = 0; i < 3; i++) {
        try {
            const r = await fetch(`${URL_}/rest/v1/rpc/get_stock_segments`, { method: "POST", signal, headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" }, body: JSON.stringify({ p_symbol: sym }) });
            if (r.ok) return r.json();
            err = new Error(`HTTP ${r.status}`);
            if (r.status < 500 && r.status !== 429 && r.status !== 408) { console.warn("[TradeEdge] get_stock_segments failed:", r.status, "Has segment_dashboard.sql been run?"); break; }
        } catch (e) { if (e.name === "AbortError") throw e; err = e; }
        await new Promise(ok => setTimeout(ok, 350 * 3 ** i));
    }
    throw err;
}

export default function StockSegments({ symbol, company, sector, D, C, incQtr, incAnn, isPhone }) {
    const sym = String(symbol || "").trim().toUpperCase();
    const hit = CACHE.get(sym);
    const [st, setSt] = useState(() => (hit && Date.now() - hit.ts < TTL ? { status: "ready", data: hit.data } : { status: "loading", data: null }));
    const [tries, setTries] = useState(0), [basis, setBasis] = useState(null), [winWant, setWin] = useState("ttm"), [focus, setFocus] = useState(null);
    useEffect(() => {
        const c = CACHE.get(sym);
        if (c && Date.now() - c.ts < TTL) { setSt({ status: "ready", data: c.data }); return undefined; }
        const ac = new AbortController();
        setSt({ status: "loading", data: null });
        load(sym, ac.signal).then(data => { CACHE.set(sym, { data, ts: Date.now() }); setSt({ status: "ready", data }); }).catch(() => { if (!ac.signal.aborted) setSt({ status: "error", data: null }); });
        return () => ac.abort();
    }, [sym, tries]);
    useEffect(() => { setFocus(null); setBasis(null); }, [sym]);

    const filing = st.data && st.data.filing;
    const multi = useMemo(() => (st.data ? buildSegmentModel(st.data, { basis, sector }) : null), [st.data, basis, sector]);
    // Fall back to the company as a whole when it has one segment, or stopped reporting several over a year ago.
    const stale = multi && filing && filing.status !== "multi" && new Date(filing.period_end) - new Date(multi.periods.at(-1)) > 300 * 864e5;
    const single = !multi || stale || multi.live.length < 2;
    const name = (filing && filing.single_segment) || (multi && !stale && multi.live.length === 1 ? multi.live[0].name : null);
    const whole = useMemo(() => (single ? companyModel({ incQtr, incAnn, name: name || company || sym }) : null), [single, incQtr, incAnn, name, company, sym]);
    const M = single ? (multi && !stale && multi.live.length === 1 && !whole ? multi : whole) : multi;
    const win = M && M.hasTtm && winWant === "ttm" ? "ttm" : "q";
    const S = useMemo(() => (M ? snapshot(M, win) : null), [M, win]);
    const pal = D.isDark ? DARK : LIGHT;
    const colour = useCallback(s => (s.slot == null || s.slot < 0 ? REST : pal[s.slot]), [pal]);

    const css = `
        .sg-page { display: flex; flex-direction: column; gap: 16px; }
        .sg-pad { padding: 0 20px 20px; }
        .sg-pair { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 16px; align-items: stretch; }
        .sg-pair > .stk-card:only-child { grid-column: 1 / -1; }
        .sg-head { display: flex; align-items: flex-start; justify-content: space-between; flex-wrap: wrap; gap: 16px 32px; padding: 24px 24px 22px; }
        .sg-head h3 { margin: 0; max-width: 44ch; font-size: 24px; font-weight: 600; line-height: 1.28; letter-spacing: -0.022em; text-wrap: balance; }
        .sg-head p { margin: 10px 0 0; max-width: 72ch; font-size: 14px; line-height: 1.55; color: ${D.subtext}; text-wrap: pretty; }
        .sg-tiles { display: grid; grid-template-columns: repeat(var(--n), minmax(0, 1fr)); margin: 0; border-top: 1px solid ${D.border}; }
        .sg-tiles > div { padding: 16px 18px 17px 24px; min-width: 0; border-left: 1px solid ${D.border}; }
        .sg-tiles > div:first-child { border-left: 0; }
        .sg-tiles dt { font-size: 12.5px; color: ${D.subtext}; }
        .sg-tiles dd { margin: 7px 0 5px; font-family: ${MONO}; font-size: 21px; font-weight: 600; letter-spacing: -0.025em; line-height: 1.2; }
        .sg-tiles dd.is-text { font-family: ${SANS}; font-size: 16px; letter-spacing: -0.012em; line-height: 1.3; padding: 2px 0; overflow-wrap: anywhere; }
        .sg-tiles span { font-size: 12.5px; }
        .sg-dot { display: inline-block; width: 9px; height: 9px; border-radius: 3px; flex-shrink: 0; }
        .sg-legend { display: flex; flex-wrap: wrap; gap: 4px; margin: 0 0 12px -8px; }
        .sg-legend button { display: inline-flex; align-items: center; gap: 7px; padding: 5px 8px; border: 0; border-radius: 8px; background: none; color: ${D.subtext}; font-size: 12.5px; cursor: pointer; transition: opacity .15s, background .12s; }
        .sg-legend button:hover, .sg-legend button[aria-pressed="true"] { background: ${D.hover}; color: ${D.text}; }
        .sg-legend button[data-dim="1"] { opacity: .45; }
        .sg-note { margin: 12px 0 0; font-size: 12.5px; line-height: 1.55; color: ${D.subtext}; max-width: 96ch; }
        .sg-tip { position: absolute; z-index: 6; transform: translateX(-50%); min-width: 168px; padding: 10px 12px; border-radius: 10px; background: #0b1220; color: #fff; font-size: 12px; line-height: 1.7; pointer-events: none; box-shadow: 0 10px 28px rgba(0,0,0,.35); white-space: nowrap; }
        .sg-tiphead { margin-bottom: 3px; font-weight: 600; }
        .sg-tiprow { display: flex; align-items: center; gap: 8px; } .sg-tiprow span { color: rgba(255,255,255,.72); } .sg-tiprow b { margin-left: auto; padding-left: 16px; font-family: ${MONO}; font-weight: 500; }
        .sg-signals { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 0 24px; }
        .sg-side { padding-bottom: 8px; border-bottom: 1px solid ${D.border}; font-size: 13px; font-weight: 600; }
        .sg-signal { display: flex; gap: 11px; padding: 11px 0; } .sg-signal > i { display: flex; align-items: center; justify-content: center; width: 21px; height: 21px; border-radius: 7px; flex-shrink: 0; font-style: normal; font-size: 12px; font-weight: 700; }
        .sg-signal b { font-size: 13.5px; font-weight: 600; line-height: 1.4; } .sg-signal p { margin: 3px 0 0; font-size: 12.5px; line-height: 1.5; color: ${D.subtext}; }
        .sg-scroll { overflow-x: auto; border-top: 1px solid ${D.border}; }
        .sg-table { width: 100%; color: ${D.text}; border-collapse: separate; border-spacing: 0; font-size: 13px; font-variant-numeric: tabular-nums; }
        .sg-table th, .sg-table td { padding: 13px 14px; text-align: right; white-space: nowrap; font-weight: 400; border-bottom: 1px solid ${D.border}; }
        .sg-table tbody tr:last-child > * { border-bottom: 0; }
        .sg-table td { font-family: ${MONO}; } .sg-table thead th { padding: 11px 14px; font-size: 12.5px; font-weight: 500; color: ${D.subtext}; background: ${D.soft}; }
        .sg-table thead .sg-name { background: linear-gradient(${D.soft}, ${D.soft}), ${D.card}; } .sg-table .sg-l { text-align: left; } .sg-table .sg-strong { font-weight: 600; } .sg-table td:last-child, .sg-table th:last-child { padding-right: 20px; }
        .sg-table .sg-name { position: sticky; left: 0; z-index: 2; min-width: 210px; max-width: 300px; padding-left: 20px; text-align: left; white-space: normal; background: ${D.card}; font-family: ${SANS}; line-height: 1.35; }
        .sg-table .sg-name > .sg-dot { margin-right: 10px; }
        .sg-name button { display: flex; align-items: center; gap: 11px; width: 100%; padding: 0; border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
        .sg-name button > span { flex: 1; min-width: 0; } .sg-name button b { display: block; font-weight: 600; } .sg-name button svg { flex-shrink: 0; color: ${D.muted}; transition: transform .2s; }
        .sg-name em { display: inline-flex; align-items: center; gap: 6px; margin-top: 3px; font-style: normal; font-size: 12px; color: ${D.subtext}; } .sg-name u { width: 6px; height: 6px; border-radius: 50%; }
        .sg-table tr { transition: opacity .15s; } .sg-table tr[data-dim="1"] { opacity: .4; } .sg-row:hover td { background: ${D.hover}; }
        .sg-total th, .sg-total td { font-weight: 600; }
        .sg-share { display: flex; align-items: center; gap: 11px; } .sg-share > span { width: 76px; height: 6px; border-radius: 3px; background: ${D.soft}; overflow: hidden; } .sg-share > span > i { display: block; height: 100%; border-radius: 3px; } .sg-share.sg-wide > span { width: 150px; } .sg-share b { font-weight: 600; }
        .sg-detail > td { padding: 18px 20px 20px !important; background: ${D.soft}; font-family: ${SANS}; }
        .sg-minis { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 28px; }
        .sg-minihead { display: flex; justify-content: space-between; gap: 10px; margin-bottom: 8px; font-size: 12.5px; color: ${D.subtext}; } .sg-minihead b { font-family: ${MONO}; font-weight: 600; color: ${D.text}; } .sg-minihead i { font-family: ${SANS}; font-style: normal; font-weight: 400; color: ${D.muted}; margin-left: 4px; }
        .sg-compact th, .sg-compact td { padding-top: 9px; padding-bottom: 9px; }
        .sg-heat { border-spacing: 0; } .sg-heat td { padding: 3px 2px; border-bottom: 0; } .sg-heat tbody th { border-bottom: 0; padding-top: 8px; padding-bottom: 8px; } .sg-heat thead th { text-align: center; padding-left: 2px; padding-right: 2px; } .sg-heat thead th.sg-name { text-align: left; padding-left: 20px; }
        .sg-heat td span { display: block; min-width: 52px; padding: 9px 4px; border-radius: 6px; text-align: center; font-size: 12.5px; min-height: 35px; } .sg-heat tbody::before, .sg-heat tbody::after { content: ""; display: block; height: 9px; }
        .sg-page .ptd-peer-seg button:disabled { opacity: .4; cursor: not-allowed; }
        .sg-table button:focus-visible, .sg-legend button:focus-visible { outline: 2px solid ${D.accent}; outline-offset: 2px; }
        @media (max-width: 1000px) { .sg-pair { grid-template-columns: minmax(0, 1fr); } }
        @media (max-width: 760px) {
            .sg-tiles { grid-template-columns: 1fr 1fr; } .sg-tiles dd { font-size: 17px; } .sg-tiles > div { padding: 14px 16px; border-bottom: 1px solid ${D.border}; } .sg-tiles > div:nth-child(odd) { border-left: 0; } .sg-tiles > div:last-child:nth-child(odd) { grid-column: 1 / -1; }
            .sg-head { padding: 18px 16px; } .sg-head h3 { font-size: 20px; } .sg-pad { padding: 0 16px 18px; } .sg-minis, .sg-signals { grid-template-columns: minmax(0, 1fr); gap: 20px; }
            .sg-table .sg-name { min-width: 152px; max-width: 152px; padding-left: 16px; padding-right: 6px; } .sg-name button svg { display: none; } .sg-name em { font-size: 11.5px; } .sg-detail > td { padding: 16px !important; } .sg-detail .sg-minis { position: sticky; left: 16px; width: calc(100vw - 66px); } .sg-share.sg-wide > span { width: 80px; } .sg-page .stk-controls { max-width: 100%; } .sg-page .ptd-peer-seg { max-width: 100%; overflow-x: auto; } .sg-page .ptd-peer-seg button { padding: 6px 10px; }
        }`;

    if (st.status === "loading") return <div className="sg-page" aria-busy="true"><style>{css}</style>{[190, 380, 300].map((h, i) => <div key={h} className="stk-skel" style={{ height: h, margin: 0, borderRadius: 16, animationDelay: `${i * 0.12}s` }} />)}</div>;
    if (st.status === "error") return (
        <div className="sg-page"><style>{css}</style><section className="stk-card" style={{ padding: "34px 20px", textAlign: "center" }}>
            <div style={{ fontSize: 15, fontWeight: 600 }}>Couldn’t load segment data</div><p className="sg-note" style={{ margin: "6px auto 14px" }}>Check your connection and try again.</p>
            <button type="button" className="ptd-peer-pill" data-on="1" onClick={() => setTries(t => t + 1)}>Try again</button></section></div>
    );
    if (!M || !S || !S.rows.length) return <div className="sg-page"><style>{css}</style><section className="stk-card" style={{ padding: "34px 20px", textAlign: "center" }}><div style={{ fontSize: 15, fontWeight: 600 }}>No segment figures for {company || sym} yet</div><p className="sg-note" style={{ margin: "6px auto 0" }}>They appear here once its quarterly results have been read from NSE.</p></section></div>;

    const winSeg = <Seg label="Window" options={[["ttm", "Last 12 months", M.hasTtm ? null : `Needs ${M.freq === 4 ? "four quarters" : "two half-years"} in a row`], ["q", M.freq === 4 ? "Latest quarter" : "Latest half-year"]]} value={win} onChange={setWin} />;
    const span = win === "ttm" ? `12 months to ${S.now}` : S.now, vs = v => (v == null ? span : null);
    const moneyTiles = [
        { l: single ? "Revenue" : "Segment revenue", v: cr(S.rev), s: vs(S.growth) || <><Delta v={S.growth} C={C} D={D} /> from a year ago</> },
        S.res != null && { l: single ? "EBIT" : "Segment profit", v: cr(S.res), s: vs(S.resGrowth) || <><Delta v={S.resGrowth} C={C} D={D} /> from a year ago</> },
        S.margin != null && { l: single ? "EBIT margin" : "Segment margin", v: p1(S.margin), s: S.dMargin == null ? "Profit as % of revenue" : <><Delta v={S.dMargin} suf=" pts" C={C} D={D} /> from a year ago</> },
    ].filter(Boolean);

    if (single) {
        const what = filing && filing.status === "no_segments" ? "Its filings don’t include a segment table we can read." : !filing ? "Its segment filings haven’t been loaded yet." : "It reports the whole business as one segment, so there is no split to show.";
        const yrs = M.years.length >= 4 ? Math.min(5, M.years.length - 1) : 0, a = yrs ? M.segs[0].y.rev.at(-1 - yrs) : null, z = yrs ? M.segs[0].y.rev.at(-1) : null;
        return (
            <div className="sg-page"><style>{css}</style>
                <Header D={D} main={filing && name ? `One business: ${name.length > 90 ? cut(name, 90) : name}` : `${company || sym} as a whole`} more={`${what} These are the figures for the company as a whole.`} controls={winSeg}
                    tiles={[...moneyTiles, a > 0 && z > 0 && { l: "Revenue growth a year", v: p1(100 * ((z / a) ** (1 / yrs) - 1)), s: `Over ${yrs} financial years` }].filter(Boolean)} />
                <Trend M={M} colour={colour} focus={null} setFocus={() => {}} D={D} isPhone={isPhone} single />
                <Heat M={M} colour={colour} focus={null} C={C} D={D} isPhone={isPhone} single />
            </div>
        );
    }

    const h = headline(S), earner = [...S.rows].filter(r => r.res > 0).sort((a, b) => b.res - a.res)[0], fast = S.rows.filter(r => r.growth != null && r.shareRev >= 3).sort((a, b) => b.growth - a.growth)[0];
    const tiles = [...moneyTiles,
        fast ? { l: "Fastest growing", v: fast.name, text: 1, s: <><Delta v={fast.growth} C={C} D={D} /> from a year ago</> } : earner && { l: "Biggest earner", v: earner.name, text: 1, s: `${Math.round(earner.shareRes)}% of profit` },
        S.ret != null ? { l: M.isFin ? "Return on assets" : "ROCE, all segments", v: big(S.ret), s: `On ${cr(S.cap)} of ${M.isFin ? "assets" : "capital"}` } : fast && earner && { l: "Biggest earner", v: earner.name, text: 1, s: `${Math.round(earner.shareRes)}% of profit` }].filter(Boolean);
    const canBridge = bridge(S, "rev"), share = { M, S, colour, focus, setFocus, C, D, isPhone };
    return (
        <div className="sg-page"><style>{css}</style>
            <Header D={D} main={h.main} more={h.more} tiles={tiles} controls={<>{M.bases.length > 1 && <Seg label="Basis" options={[["c", "Consolidated"], ["s", "Standalone"]]} value={M.basis} onChange={setBasis} />}{winSeg}</>}
                chips={S.redrawn && <p>The company changed how it reports its segments in the past year, so year-on-year comparisons by segment are left out for now.</p>} />
            <div className="sg-pair">
                <Card title={M.hasRes ? "Where revenue turns into profit" : "Where revenue comes from"} sub={`Each segment’s share, ${span}. Select one to follow it down the page.`}><ValueMap {...share} /></Card>
                <Takeaways {...share} />
            </div>
            <Card flush title="Segment scoreboard" sub={`${span}${S.then ? `, compared with a year earlier` : ""}. Open a segment for its history.`}><Scoreboard {...share} /></Card>
            <Trend {...share} />
            {(canBridge || S.rows.filter(r => r.growth != null && r.margin != null).length > 1) && <div className="sg-pair">{canBridge && <Bridge {...share} />}<Positioning {...share} /></div>}
            <Heat {...share} />
            <Capital {...share} />
            <Sources M={M} D={D} isPhone={isPhone} />
        </div>
    );
}
