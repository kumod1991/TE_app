// FinEdge > Insider Activity: what promoters, directors and key managers are doing across the whole market.
// Data: get_insider_market() and get_insider_feed() from insider_market.sql. Ranking rules: insiderMarketModel.js.
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { OpenTickerContext } from "./StockDashboard";
import { openAlertDialog } from "./AlertsModule";
import { stockPath } from "./stockPages";
import { CAPS, applyFilters, buySignal, bySector, cr, headline, pctText, rank, strength, totals, warnSignal } from "./insiderMarketModel";

const URL_ = import.meta.env.VITE_SUPABASE_URL, KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;
const SANS = "'IBM Plex Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif", MONO = "'IBM Plex Mono', ui-monospace, monospace";
const GROUP = { promoter: "Promoter", director: "Director", kmp: "Key manager", staff: "Staff", other: "Relative or other" };
const KIND = {
    market_buy: "Bought", market_sell: "Sold", pledge: "Pledged", pledge_release: "Pledge released", pledge_invoke: "Taken by lender", esop: "Staff share scheme", gift: "Gift or inheritance",
    inter_se: "Transfer between insiders", off_market: "Off-market transfer", allotment: "Allotment", derivative: "Futures or options", other: "Other",
};
const STAGE = { stage1: "Stage 1", stage2: "Stage 2", stage3: "Stage 3", stage4: "Stage 4" };
const day = (d, y) => (d ? new Date(`${String(d).slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC", ...(y ? { year: "numeric" } : {}) }) : "--");
const qtyText = v => (v == null ? "--" : v >= 1e7 ? `${(v / 1e7).toFixed(2)} Cr` : v >= 1e5 ? `${(v / 1e5).toFixed(2)} L` : Math.round(v).toLocaleString("en-IN"));
const signed = v => (v == null ? "--" : `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(1)}%`);
const title = s => { const t = String(s || "").trim().replace(/^(mr|mrs|ms|shri|smt)\.?\s+/i, ""); return !t || /[a-z]/.test(t) ? t : t.toLowerCase().replace(/(^|[\s(/&.-])([a-z])/g, (_, p, c) => p + c.toUpperCase()); };

/* ── Data ──────────────────────────────────────────────────────────────────── */
const cache = new Map(), FRESH = 10 * 60e3;
async function rpc(name, body, signal) {
    const r = await fetch(`${URL_}/rest/v1/rpc/${name}`, { method: "POST", signal, headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!r.ok) { const e = new Error(r.status === 404 ? "Insider data isn't set up on the server yet." : `The server didn't answer (${r.status}).`); throw e; }
    return r.json();
}
function useMarket(days) {
    const [st, setSt] = useState(() => ({ days, data: cache.get(days)?.data || null, err: "" })), [again, setAgain] = useState(0);
    useEffect(() => {
        const hit = cache.get(days), ac = new AbortController();
        setSt(s => ({ days, data: hit?.data || s.data, err: "", busy: !hit }));
        if (hit && Date.now() - hit.at < FRESH) return undefined;
        rpc("get_insider_market", { p_days: days }, ac.signal).then(data => { cache.set(days, { data, at: Date.now() }); setSt({ days, data, err: "" }); })
            .catch(e => { if (e.name !== "AbortError") setSt(s => ({ ...s, busy: false, data: hit?.data || null, err: hit ? "" : e.message })); });
        return () => ac.abort();
    }, [days, again]);
    return [st, () => setAgain(x => x + 1)];
}
function useWidth(ref) {
    const [w, setW] = useState(0);
    useLayoutEffect(() => { const el = ref.current; if (!el) return undefined; const f = () => setW(el.clientWidth); f(); const o = new ResizeObserver(f); o.observe(el); return () => o.disconnect(); }, [ref]);
    return w;
}

/* ── Look, matched to the Screener ─────────────────────────────────────────── */
function tokens(T) {
    const h = String(T?.bg || "#ffffff").replace("#", ""), v = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)), dark = h.length >= 6 && 0.299 * v[0] + 0.587 * v[1] + 0.114 * v[2] < 128;
    return {
        dark, bg: T?.bg || "#f2f2f0", card: T?.card || (dark ? "#111d31" : "#ffffff"), bd: T?.border || (dark ? "#1f2d44" : "#e3e1da"), bd2: T?.borderStrong || (dark ? "#2c3d59" : "#c7c3b6"),
        tx: T?.text || (dark ? "#e8edf6" : "#12161f"), sub: T?.subtext || (dark ? "#9aa8bf" : "#5c6270"), mut: dark ? "#8291aa" : "#6b6d66", ac: dark ? "#7aa2f7" : (T?.accent || "#1e3a63"),
        pos: T?.posText || T?.pos || (dark ? "#3ecf9a" : "#0d7a5f"), neg: T?.negText || T?.neg || (dark ? "#ff7a8a" : "#b0273e"), amber: T?.amber || (dark ? "#f0a23b" : "#b4650a"),
    };
}
const css = k => `
.im{--bg:${k.bg};--card:${k.card};--bd:${k.bd};--bd2:${k.bd2};--tx:${k.tx};--sub:${k.sub};--mut:${k.mut};--ac:${k.ac};--pos:${k.pos};--neg:${k.neg};--amber:${k.amber};
 --line:${k.dark ? "rgba(255,255,255,.07)" : "rgba(18,22,31,.08)"};--hover:${k.dark ? "rgba(255,255,255,.035)" : "rgba(18,22,31,.028)"};--fill:${k.dark ? "rgba(255,255,255,.05)" : "rgba(18,22,31,.05)"};
 font-family:${SANS};color:var(--tx);background:var(--bg);flex:1;min-height:0;overflow:auto;width:100%;-webkit-font-smoothing:antialiased}
.im *{box-sizing:border-box} .im-wrap{max-width:1480px;margin:0 auto;padding:26px 28px 56px;display:grid;gap:18px} .im-wrap>*{min-width:0}
.im-eye{font:600 10.5px/1 ${MONO};letter-spacing:.16em;text-transform:uppercase;color:var(--ac)}
.im h1{font-size:28px;font-weight:600;letter-spacing:-.03em;line-height:1.2;margin:12px 0 10px;max-width:900px;text-wrap:balance}
.im h2{font-size:16px;font-weight:600;letter-spacing:-.012em;margin:0} .im p{margin:0} .im-lede{font-size:13.5px;line-height:1.6;color:var(--sub);max-width:720px}
.im-sub{font-size:12.5px;line-height:1.5;color:var(--sub);margin-top:4px!important;max-width:680px}
.im-card{background:var(--card);border:1px solid var(--bd);border-radius:18px;box-shadow:${k.dark ? "0 18px 40px rgba(0,0,0,.22)" : "0 14px 36px rgba(18,22,31,.05)"};overflow:hidden}
.im-head{display:flex;justify-content:space-between;align-items:flex-start;gap:14px;flex-wrap:wrap;padding:18px 20px 14px}
.im-num{font-family:${MONO};font-variant-numeric:tabular-nums}
.im-seg{display:inline-flex;padding:3px;border-radius:11px;background:var(--fill);gap:2px;max-width:100%;overflow-x:auto;scrollbar-width:none}
.im-seg button{height:30px;padding:0 13px;border-radius:8px;border:0;background:transparent;color:var(--sub);font:500 12.5px ${SANS};cursor:pointer;white-space:nowrap}
.im-seg button[aria-pressed=true]{background:var(--card);color:var(--tx);box-shadow:0 1px 2px rgba(0,0,0,.08),0 0 0 1px var(--bd);font-weight:600}
.im-filters{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.im-ctl{height:34px;border-radius:10px;border:1px solid var(--bd);background:var(--card);color:var(--tx);font:500 12.5px ${SANS};padding:0 12px;outline:none;max-width:100%} select.im-ctl{cursor:pointer;padding-right:8px} button.im-ctl{cursor:pointer} .im-ctl:hover{border-color:var(--bd2)}
button.im-ctl[aria-pressed=true]{border-color:var(--ac);color:var(--ac);background:color-mix(in srgb,var(--ac) 9%,transparent);font-weight:600}
.im :is(button,a,select,input,tr):focus-visible{outline:2px solid var(--ac);outline-offset:2px}
.im-tiles{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px} .im-tile{background:var(--card);border:1px solid var(--bd);border-radius:14px;padding:15px 17px}
.im-tile span{display:block;font-size:12.5px;color:var(--sub)} .im-tile b{display:block;font:600 23px/1.2 ${MONO};letter-spacing:-.03em;margin:7px 0 4px}
.im-scroll{overflow-x:auto} .im-tbl{width:100%;border-collapse:collapse;font-size:13px}
.im-tbl th{font:500 12px ${SANS};text-transform:none;letter-spacing:0;color:var(--sub);text-align:right;padding:10px 11px;background:var(--hover);border-block:1px solid var(--line);white-space:nowrap}
.im-tbl td{padding:12px 11px;text-align:right;border-bottom:1px solid var(--line);white-space:nowrap;font-family:${MONO};font-variant-numeric:tabular-nums;vertical-align:middle}
.im-tbl tbody tr:last-child td{border-bottom:0} .im-tbl tbody tr[data-go]{cursor:pointer} .im-tbl tbody tr:hover td{background:var(--hover)}
.im-tbl .l{text-align:left;font-family:${SANS}} .im-tbl tr>:first-child{padding-left:20px} .im-tbl tr>:last-child{padding-right:20px}
.im-co{color:inherit;text-decoration:none;display:block;min-width:0} .im-co b{font:600 13px ${MONO};display:block} .im-co:hover b{color:var(--ac);text-decoration:underline;text-underline-offset:3px}
.im-co span,.im-dim{display:block;font:400 12px ${SANS};color:var(--sub);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-top:2px} .im-tbl .im-co{width:190px}
.im-why{white-space:normal;min-width:235px;font:500 13px/1.45 ${SANS}}
.im-str{display:inline-flex;align-items:center;gap:8px;font:500 12px ${SANS}} .im-str i{display:block;width:54px;height:6px;border-radius:3px;background:var(--line);overflow:hidden} .im-str i u{display:block;height:100%;border-radius:3px}
.im-bell{width:32px;height:32px;border-radius:9px;border:1px solid transparent;background:transparent;color:var(--mut);cursor:pointer;display:inline-flex;align-items:center;justify-content:center} .im-bell:hover{color:var(--ac);border-color:var(--bd);background:var(--hover)}
.im-more{display:block;width:100%;height:44px;border:0;border-top:1px solid var(--line);background:transparent;color:var(--ac);font:600 13px ${SANS};cursor:pointer} .im-more:hover{background:var(--hover)}
.im-none{padding:26px 20px;border-top:1px solid var(--line);font-size:13px;line-height:1.6;color:var(--sub)}
.im-two{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:18px;align-items:start}
.im-sec{display:grid;grid-template-columns:minmax(120px,1.2fr) minmax(130px,1.6fr) 92px;gap:12px;align-items:center;width:100%;padding:9px 20px;border:0;border-top:1px solid var(--line);background:transparent;color:var(--tx);cursor:pointer;text-align:left;font:500 13px ${SANS}} .im-sec:disabled{cursor:default} .im-sec:hover:not(:disabled){background:var(--hover)} .im-sec[aria-pressed=true]{background:color-mix(in srgb,var(--ac) 9%,transparent)}
.im-bar{display:grid;grid-template-columns:1fr 1fr;gap:2px;font:500 11.5px ${MONO}} .im-bar span{display:flex;align-items:center;gap:6px} .im-bar span:first-child{justify-content:flex-end} .im-bar i{display:block;height:12px;border-radius:3px}
.im-item{padding:13px 16px;border-top:1px solid var(--line)} .im-pair{display:flex;justify-content:space-between;gap:12px;align-items:flex-start} .im-pair>*{min-width:0} .im-facts{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-top:11px} .im-facts div>span{display:block;font-size:11.5px;color:var(--sub)} .im-facts b{font:600 13px ${MONO}}
.im details{border-top:1px solid var(--line);padding:12px 20px;font-size:12.5px;line-height:1.65;color:var(--sub)} .im summary{cursor:pointer;color:var(--tx);font-weight:500} .im details p{margin-top:8px;max-width:860px}
.im-tip{position:absolute;top:4px;pointer-events:none;background:var(--card);border:1px solid var(--bd2);border-radius:11px;padding:9px 12px;font-size:12px;line-height:1.6;box-shadow:0 10px 26px rgba(0,0,0,.16);white-space:nowrap;z-index:3}
.im-key{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--sub);margin-right:14px} .im-key i{width:10px;height:10px;border-radius:3px;display:block}
.im-skel{border-radius:16px;background:var(--fill);animation:im-p 1.3s ease-in-out infinite alternate} @keyframes im-p{to{opacity:.45}} .im-busy{opacity:.55;transition:opacity .15s} @media (prefers-reduced-motion:reduce){.im-skel{animation:none}}
@media (max-width:1100px){.im-two{grid-template-columns:minmax(0,1fr)}}
@media (max-width:760px){.im-wrap{padding:18px 14px 90px;gap:14px} .im h1{font-size:22px} .im-tiles{grid-template-columns:1fr 1fr;gap:8px} .im-tile{padding:12px 13px} .im-tile b{font-size:18px} .im-head{padding:16px 16px 12px} .im-sec{padding:10px 16px;grid-template-columns:minmax(0,1fr) 118px 78px;gap:8px;font-size:12.5px} .im details{padding:12px 16px} .im-none{padding:22px 16px} .im-why{min-width:0} .im-filters select{flex:1 1 40%}}
`;

const Seg = ({ value, onChange, items, label }) => <div className="im-seg" role="group" aria-label={label}>{items.map(([id, l]) => <button key={String(id)} type="button" aria-pressed={value === id} onClick={() => onChange(id)}>{l}</button>)}</div>;
const Head = ({ title: t, sub, children }) => <div className="im-head"><div style={{ minWidth: 0 }}><h2>{t}</h2>{sub && <p className="im-sub">{sub}</p>}</div>{children}</div>;
const Bell = ({ s, kind }) => (
    <button type="button" className="im-bell" title={`Set an alert for ${s}`} aria-label={`Set an insider alert for ${s}`} onClick={e => { e.stopPropagation(); openAlertDialog(s, kind); }}>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.73 21a2 2 0 0 1-3.46 0" /></svg>
    </button>
);
// A real link, so Ctrl-click and "open in new tab" work; a plain click stays inside the app.
const Company = ({ s, n, extra, go }) => <a className="im-co" href={stockPath(s, "insiders")} onClick={e => { e.stopPropagation(); if (e.ctrlKey || e.metaKey || e.shiftKey || e.button) return; e.preventDefault(); go(s); }}><b>{s}</b><span title={title(n)}>{title(n) || "--"}{extra ? ` · ${extra}` : ""}</span></a>;
const Strength = ({ pts, tone, warn }) => <span className="im-str"><i><u style={{ width: `${pts}%`, background: tone }} /></i>{strength(pts, warn)}</span>;
const whoText = l => (l?.length ? l.map(p => `${p.n} (${GROUP[p.g]}), ${cr(p.cr)}`).join("\n") : "");
const whyText = a => a.map((t, i) => (i ? t[0].toLowerCase() + t.slice(1) : t)).join(", ");
const people = (l, k) => (l?.length ? `${title(l[0].n)}${k > 1 ? ` and ${k - 1} more` : ""}` : "");

/* ── Weekly mood chart ─────────────────────────────────────────────────────── */
function Mood({ data, days, k, phone }) {
    const box = useRef(null), w = useWidth(box), [mode, setMode] = useState("n"), [hot, setHot] = useState(null);
    const weeks = data.weeks, H = phone ? 210 : 250, L = 44, R = 6, mid = H / 2 - 8, half = mid - 10;
    const up = r => (mode === "n" ? r.nb : r.b), dn = r => (mode === "n" ? r.nx : r.x), max = Math.max(1, ...weeks.flatMap(r => [up(r), dn(r)]));
    const step = Math.max(1, (w - L - R) / Math.max(1, weeks.length)), bw = Math.min(26, step * 0.72), from = days ? new Date(Date.parse(data.today) - (days + 6) * 864e5).toISOString().slice(0, 10) : "";
    const lab = v => (mode === "n" ? Math.round(v).toLocaleString("en-IN") : v >= 1000 ? `₹${(v / 1000).toFixed(v >= 10000 ? 0 : 1)}k` : `₹${Math.round(v)}`), every = Math.max(1, Math.ceil(weeks.length / Math.max(2, Math.floor((w - L) / 84))));
    const r = hot == null ? null : weeks[hot], x = i => L + i * step + (step - bw) / 2;
    return (
        <section className="im-card">
            <Head title="Buying against selling, week by week" sub="By the week of the trade, across the whole market. The latest week is incomplete, because insiders have two trading days to report. Trading drops after each quarter ends, when most insiders must wait for results.">
                <Seg label="Measure" value={mode} onChange={setMode} items={[["n", "Companies"], ["cr", "₹ crore"]]} />
            </Head>
            <div style={{ padding: "0 20px 6px" }}><span className="im-key"><i style={{ background: k.pos }} />{mode === "n" ? "Companies with net buying" : "Bought"}</span><span className="im-key"><i style={{ background: k.neg }} />{mode === "n" ? "Companies with net selling" : "Sold"}</span></div>
            <div ref={box} style={{ position: "relative", margin: phone ? "0 10px 12px" : "0 20px 16px" }} onMouseLeave={() => setHot(null)}>
                {w > 0 && <svg width={w} height={H} role="img" aria-label="Weekly insider buying and selling" style={{ display: "block" }}>
                    {[1, 0.5, 0, -0.5, -1].map(g => <g key={g}><line x1={L} x2={w - R} y1={mid - g * half} y2={mid - g * half} stroke={g ? "var(--line)" : k.bd2} /><text x={L - 8} y={mid - g * half + 4} textAnchor="end" fontSize="11" fontFamily={MONO} fill={k.mut}>{lab(Math.abs(g) * max)}</text></g>)}
                    {weeks.map((v, i) => {
                        const a = up(v) / max * half, b = dn(v) / max * half, on = v.w >= from, o = (on ? 1 : 0.35) * (i === weeks.length - 1 ? 0.6 : 1);
                        return <g key={v.w} opacity={hot === i ? 1 : o}><rect x={x(i)} y={mid - a} width={bw} height={Math.max(0, a - 1)} rx={Math.min(3, a / 2)} fill={k.pos} /><rect x={x(i)} y={mid + 1} width={bw} height={Math.max(0, b - 1)} rx={Math.min(3, b / 2)} fill={k.neg} /></g>;
                    })}
                    {weeks.map((v, i) => (i % every === 0 ? <text key={v.w} x={x(i) + bw / 2} y={H - 4} textAnchor={i ? "middle" : "start"} fontSize="11" fontFamily={SANS} fill={k.mut}>{day(v.w)}</text> : null))}
                    {weeks.map((v, i) => <rect key={v.w} x={L + i * step} y={0} width={step} height={H - 18} fill={hot === i ? "var(--hover)" : "transparent"} onMouseEnter={() => setHot(i)} onClick={() => setHot(i)} />)}
                </svg>}
                {r && <div className="im-tip" style={x(hot) > w / 2 ? { right: w - x(hot) + 10 } : { left: x(hot) + bw + 10 }}>
                    <b>Week of {day(r.w, true)}</b><br />Bought <span className="im-num">{cr(r.b)}</span>, net buying in {r.nb}<br />Sold <span className="im-num">{cr(r.x)}</span>, net selling in {r.nx}</div>}
            </div>
        </section>
    );
}

/* ── Ranked tables ─────────────────────────────────────────────────────────── */
function Ranked({ rows, warn, k, phone, go, span, filtered }) {
    const [all, setAll] = useState(false), show = rows.slice(0, all ? 100 : phone ? 6 : 10), tone = warn ? k.neg : k.pos;
    useEffect(() => setAll(false), [rows]);
    const kind = r => (warn ? (r.amt > 0 && r.why[0] !== "Lenders took pledged shares" && !r.why[0].startsWith("Pledge") ? "insider_sell" : "pledge_up") : "insider_buy");
    const cols = warn
        ? [["Sold", r => (r.amt > 0 ? cr(r.amt) : "--")], ["Of the company", r => (r.share == null ? "--" : pctText(r.share))], ["Pledge change", r => (Math.abs(r.up) >= 0.005 ? `${r.up > 0 ? "+" : "−"}${pctText(r.up)}` : "--")]]
        : [["Bought", r => cr(r.amt)], ["Of the company", r => (r.share == null ? "--" : pctText(r.share))], ["Average price", r => (r.avg ? `₹${Number(r.avg).toLocaleString("en-IN", { maximumFractionDigits: r.avg >= 1000 ? 0 : 1 })}` : "--")],
            ["Share price since", r => <span style={{ color: r.since == null ? undefined : r.since >= 0 ? k.pos : k.neg }}>{signed(r.since)}</span>]];
    const stage = r => <span style={{ font: `500 12px ${SANS}`, color: r.st === "stage2" ? k.pos : r.st === "stage4" ? k.neg : k.sub }}>{STAGE[r.st] || "--"}</span>, last = r => (warn ? [r.ls, r.lp].filter(Boolean).sort().at(-1) : r.lb);
    return (
        <section className="im-card">
            <Head title={warn ? "Worth checking" : "Strongest buying"} sub={warn ? `Heavy selling, rising pledges and shares taken by lenders ${span}. Selling is often for personal reasons, which filings don’t give.` : `Ranked by how much was bought for the company’s size, who bought, how many bought together, and whether it followed a fall. Trades ${span}.`}>
                <span className="im-num" style={{ fontSize: 12.5, color: k.sub, paddingTop: 2 }}>{rows.length.toLocaleString("en-IN")} {rows.length === 1 ? "company" : "companies"}</span>
            </Head>
            {!rows.length ? <div className="im-none">{filtered ? "No company matches these filters. Try a longer period or remove a filter." : `Nothing meaningful ${span}.`}</div> : phone ? show.map(r => (
                <div key={r.s} className="im-item">
                    <div className="im-pair"><Company s={r.s} n={r.n} go={go} /><div style={{ display: "flex", gap: 6, alignItems: "center", flexShrink: 0 }}><Strength pts={r.pts} tone={tone} warn={warn} /><Bell s={r.s} kind={kind(r)} /></div></div>
                    <div className="im-why" style={{ marginTop: 9 }}>{whyText(r.why)}</div>
                    <div className="im-facts">{cols.filter(c => c[0] !== "Average price").map(([h, f]) => <div key={h}><span>{h}</span><b>{f(r)}</b></div>)}</div>
                </div>
            )) : (
                <div className="im-scroll"><table className="im-tbl"><thead><tr><th className="l">Company</th><th className="l">{warn ? "Concern" : "Signal"}</th><th className="l">Why it’s here</th>{cols.map(c => <th key={c[0]}>{c[0]}</th>)}<th>Trend</th><th>Quality</th><th>Last trade</th><th aria-label="Alert" /></tr></thead>
                    <tbody>{show.map(r => (
                        <tr key={r.s} data-go onClick={() => go(r.s)}>
                            <td className="l"><Company s={r.s} n={r.n} go={go} /></td><td className="l"><Strength pts={r.pts} tone={tone} warn={warn} /></td>
                            <td className="l" title={whoText(warn ? r.sw : r.bw)}><div className="im-why">{whyText(r.why)}</div>{people(warn ? r.sw : r.bw, warn ? r.sn : r.bn) && <span className="im-dim" style={{ marginTop: 3 }}>{people(warn ? r.sw : r.bw, warn ? r.sn : r.bn)}</span>}</td>
                            {cols.map(c => <td key={c[0]}>{c[1](r)}</td>)}<td>{stage(r)}</td><td>{r.q == null ? "--" : r.q}</td><td>{day(last(r))}</td><td style={{ paddingBlock: 6 }}><Bell s={r.s} kind={kind(r)} /></td>
                        </tr>))}</tbody></table></div>
            )}
            {rows.length > (phone ? 6 : 10) && <button type="button" className="im-more" onClick={() => setAll(v => !v)}>{all ? "Show fewer" : `Show ${rows.length > 100 ? "the top 100" : `all ${rows.length}`}`}</button>}
            <details><summary>How the ranking works</summary>
                {warn ? <p>Shares taken by lenders count most, then pledges rising by 0.5% of the company or more, then selling: its size against the company’s market value, whether promoters sold, and how many people sold within 30 days. Government share sales are named as such and get no promoter points. Selling is listed only when it is at least twice the buying.</p>
                    : <p>Up to 45 points for net buying as a share of market value (0.1% of the company earns 20, 1% earns 40), 15 when it is mainly promoters and none of them sold, 10 to 25 for two or more people within 30 days, and 10 to 15 for buying at least 15% below the four-month high. 60 or more is Strong, 35 or more is Moderate. Strong also needs at least 0.2% of the company, or ₹25 Cr. Purchases that are tiny, or more than half offset by selling, are left out.</p>}
                <p>Only open-market trades by promoters, directors and key managers count. Gifts, share schemes, transfers and staff trades don’t. “Quality” is the TradeEdge quality score out of 100. A signal is a reason to look, not a forecast.</p></details>
        </section>
    );
}

function Sectors({ rows, sector, onPick, k, phone }) {
    const [all, setAll] = useState(false), max = Math.max(1, ...rows.flatMap(r => [r.nb, r.nx])), show = all || rows.length <= 14 ? rows : [...rows.slice(0, 7), ...rows.slice(-7)];     // both ends, so the net sellers aren't hidden
    return (
        <section className="im-card">
            <Head title="By sector" sub="Number of companies where insiders were net buyers or net sellers. Select a sector to filter the page." />
            <div style={{ padding: "0 20px 10px" }}><span className="im-key"><i style={{ background: k.neg }} />Selling</span><span className="im-key"><i style={{ background: k.pos }} />Buying</span></div>
            {show.map(r => (
                <button type="button" key={r.sec} className="im-sec" aria-pressed={!!r.sec && sector === r.sec} disabled={!r.sec} onClick={() => onPick(sector === r.sec ? "" : r.sec)} aria-label={`${r.sec || "Sector not on file"}: buying in ${r.nb}, selling in ${r.nx}`}>
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: phone ? "normal" : "nowrap", color: r.sec ? undefined : k.sub }}>{r.sec || "Sector not on file"}</span>
                    <span className="im-bar"><span>{r.nx}<i style={{ width: `${70 * r.nx / max}%`, background: k.neg }} /></span><span><i style={{ width: `${70 * r.nb / max}%`, background: k.pos }} />{r.nb}</span></span>
                    <span className="im-num" style={{ textAlign: "right", fontSize: 12.5, color: r.net >= 0 ? k.pos : k.neg }} title="Bought minus sold">{r.net >= 0 ? "+" : "−"}{cr(r.net)}</span>
                </button>))}
            {!rows.length && <div className="im-none">No market trades with these filters.</div>}
            {rows.length > 14 && <button type="button" className="im-more" onClick={() => setAll(v => !v)}>{all ? "Show fewer" : `Show all ${rows.length} sectors`}</button>}
        </section>
    );
}

function Stakes({ rows, k, go, span }) {
    const [who, setWho] = useState("inv"), [all, setAll] = useState(false), list = rows.filter(r => (who === "inv") !== !!r.pro), show = list.slice(0, all ? 60 : 8);
    return (
        <section className="im-card">
            <Head title="Large stake changes" sub={`Holders crossing 5% of a company, or moving by 2% or more above that, by filing date, ${span}. Changes under 0.5% are left out.`}><Seg label="Holder type" value={who} onChange={v => { setWho(v); setAll(false); }} items={[["inv", "Investors"], ["pro", "Promoters"]]} /></Head>
            {show.map((r, i) => (
                <div key={i} className="im-item im-pair" style={{ paddingInline: 20 }}>
                    <div><Company s={r.s} n={title(r.who)} go={go} /><span className="im-dim">Filed {day(r.day)}{r.traded ? `, for ${day(r.traded, true)}` : ""}{r.mode ? `, ${String(r.mode).toLowerCase()}` : ""}{r.url && <> · <a href={r.url} target="_blank" rel="noreferrer" style={{ color: k.ac }}>Filing</a></>}</span></div>
                    <div className="im-num" style={{ textAlign: "right", flexShrink: 0, fontSize: 13 }}><b style={{ color: r.chg >= 0 ? k.pos : k.neg, fontWeight: 600 }}>{r.chg >= 0 ? "+" : "−"}{pctText(r.chg)}</b><span className="im-dim">{r.aft == null ? "" : `now ${pctText(r.aft)}`}</span></div>
                </div>))}
            {!list.length && <div className="im-none">No large stake change {span}{who === "inv" ? " by investors" : " by promoters"}.</div>}
            {list.length > 8 && <button type="button" className="im-more" onClick={() => setAll(v => !v)}>{all ? "Show fewer" : `Show ${list.length > 60 ? "the latest 60" : `all ${list.length}`}`}</button>}
        </section>
    );
}

/* ── Filings list ──────────────────────────────────────────────────────────── */
function Feed({ days, sector, k, phone, go, span }) {
    const [type, setType] = useState("market"), [min, setMin] = useState(0), [every, setEvery] = useState(false), [q, setQ] = useState(""), [dq, setDq] = useState(""), [st, setSt] = useState({ rows: null, more: false }), [tick, setTick] = useState(0);
    useEffect(() => { const t = setTimeout(() => setDq(q.trim()), 300); return () => clearTimeout(t); }, [q]);
    const args = useMemo(() => ({ p_days: days, p_type: type, p_everyone: every, p_min_cr: type === "pledge" || type === "all" ? 0 : min, p_sector: sector || null, p_q: dq || null }), [days, type, every, min, sector, dq]);
    const live = useRef(null);
    useEffect(() => { const ac = new AbortController(); live.current = args; setSt(s => ({ ...s, busy: true, err: "" }));
        rpc("get_insider_feed", { ...args, p_offset: 0 }, ac.signal).then(d => setSt({ rows: d.rows, more: d.more })).catch(e => { if (e.name !== "AbortError") setSt({ rows: [], more: false, err: e.message }); });
        return () => ac.abort(); }, [args, tick]);
    const more = () => { const a = args; setSt(s => ({ ...s, busy: true })); rpc("get_insider_feed", { ...a, p_offset: st.rows.length }).then(d => { if (live.current === a) setSt(s => { const seen = new Set(s.rows.map(r => r.id)); return { rows: [...s.rows, ...d.rows.filter(r => !seen.has(r.id))], more: d.more }; }); }).catch(() => { if (live.current === a) setSt(s => ({ ...s, busy: false })); }); };
    const tone = r => (r.k === "market_buy" || r.k === "pledge_release" ? k.pos : r.k === "market_sell" || r.k === "pledge_invoke" ? k.neg : r.k === "pledge" ? k.amber : k.sub), mark = r => (r.k === "market_buy" ? "▲" : r.k === "market_sell" ? "▼" : r.k.startsWith("pledge") ? "◆" : "•");
    const val = r => (r.cr != null ? cr(r.cr) : r.k.startsWith("market") ? "Unclear" : "--"), what = r => <span style={{ whiteSpace: "nowrap" }}><span aria-hidden="true" style={{ color: tone(r), fontSize: 10, marginRight: 7 }}>{mark(r)}</span>{KIND[r.k]}</span>;
    return (
        <section className="im-card">
            <Head title="Latest filings" sub={`Newest first, for trades made ${span}. Prices and share counts are as filed.`}><Seg label="Type of filing" value={type} onChange={setType} items={[["market", "Trades"], ["buy", "Bought"], ["sell", "Sold"], ["pledge", "Pledges"], ["all", "Everything"]]} /></Head>
            <div className="im-filters" style={{ padding: phone ? "0 16px 14px" : "0 20px 14px" }}>
                <input className="im-ctl" value={q} onChange={e => setQ(e.target.value)} placeholder="Search a company or person" aria-label="Search filings" style={{ flex: phone ? "1 1 100%" : "0 1 280px" }} />
                {type !== "pledge" && type !== "all" && <select className="im-ctl" value={min} onChange={e => setMin(+e.target.value)} aria-label="Smallest trade">{[[0, "Any size"], [1, "₹1 Cr or more"], [10, "₹10 Cr or more"], [50, "₹50 Cr or more"]].map(o => <option key={o[0]} value={o[0]}>{o[1]}</option>)}</select>}
                <button type="button" className="im-ctl" aria-pressed={every} onClick={() => setEvery(v => !v)}>Include staff and relatives</button>
            </div>
            <div className={st.busy ? "im-busy" : undefined} aria-busy={!!st.busy}>
                {st.err ? <div className="im-none">{st.err} <button type="button" className="im-ctl" style={{ marginLeft: 8 }} onClick={() => setTick(x => x + 1)}>Try again</button></div>
                    : st.rows == null ? <div className="im-none">Loading filings…</div> : !st.rows.length ? <div className="im-none">No filing matches. Try another type, a longer period or a different search.</div>
                        : phone ? st.rows.map(r => (
                            <div key={r.id} className="im-item"><div className="im-pair"><Company s={r.s} n={title(r.who)} go={go} /><div className="im-num" style={{ textAlign: "right", flexShrink: 0, fontSize: 13, fontWeight: 600 }}>{val(r)}<span className="im-dim">{day(r.d)}</span></div></div>
                                <div className="im-pair" style={{ marginTop: 6, fontSize: 12.5 }}>{what(r)}{r.url && <a href={r.url} target="_blank" rel="noreferrer" style={{ color: k.ac }}>Filing</a>}</div></div>))
                            : <div className="im-scroll"><table className="im-tbl"><thead><tr><th className="l">Company</th><th className="l">Who</th><th className="l">What happened</th><th>Value</th><th>Shares</th><th>Price</th><th>Of the company</th><th>Holds after</th><th>Traded</th><th>Filing</th></tr></thead>
                                <tbody>{st.rows.map(r => <tr key={r.id} data-go onClick={e => { if (!e.target.closest("a")) go(r.s); }}><td className="l"><Company s={r.s} n={r.n} go={go} /></td>
                                    <td className="l"><span style={{ display: "block", maxWidth: 230, overflow: "hidden", textOverflow: "ellipsis", fontWeight: 500 }} title={r.who}>{title(r.who)}</span><span className="im-dim">{GROUP[r.g]}</span></td><td className="l">{what(r)}</td>
                                    <td>{val(r)}</td><td>{qtyText(r.qty)}</td><td>{r.p == null ? "--" : `₹${Number(r.p).toLocaleString("en-IN", { maximumFractionDigits: r.p >= 1000 ? 0 : 2 })}`}</td><td>{r.pct == null ? "--" : pctText(r.pct)}</td><td>{r.aft == null ? "--" : pctText(r.aft)}</td><td>{day(r.d)}</td>
                                    <td>{r.url ? <a href={r.url} target="_blank" rel="noreferrer" style={{ color: k.ac, fontWeight: 600 }}>Open</a> : "--"}</td></tr>)}</tbody></table></div>}
                {st.more && <button type="button" className="im-more" disabled={st.busy} onClick={more}>{st.busy ? "Loading…" : "Show more"}</button>}
            </div>
        </section>
    );
}

/* ── Page ──────────────────────────────────────────────────────────────────── */
const NONE = { cap: "any", sector: "", stage2: false, quality: false };
export default function InsiderMarket({ T }) {
    const k = useMemo(() => tokens(T), [T]), openTicker = useContext(OpenTickerContext), root = useRef(null), rootW = useWidth(root), phone = rootW > 0 && rootW <= 760;
    const [days, setDays] = useState(30), [{ data, err, busy }, retry] = useMarket(days), [f, setF] = useState(NONE), put = p => setF(v => ({ ...v, ...p })), filtered = f.cap !== "any" || !!f.sector || f.stage2 || f.quality;
    const go = useCallback(s => (openTicker ? openTicker(s, { page: "insiders" }) : window.location.assign(stockPath(s, "insiders"))), [openTicker]);
    const v = useMemo(() => {
        if (!data) return null;
        const st = applyFilters(data.stocks, f);
        return { buy: rank(st, buySignal), warn: rank(st, warnSignal), t: totals(st), sec: bySector(applyFilters(data.stocks, f, true)), sectors: [...new Set(data.stocks.map(s => s.sec).filter(Boolean))].sort(), stakes: data.stakes.filter(s => !f.sector || s.sec === f.sector) };
    }, [data, f]);
    const since = data?.since ? new Date(data.since).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "Asia/Kolkata" }) : "the start";
    const shown = data ? data.days ?? null : days, span = shown ? `in the last ${shown} days` : `since ${since}`;     // describes the figures on screen, also while a new period loads
    const prev = !filtered && data?.prev, versus = (now, was) => (prev && was > 0 ? `${now >= was ? "Up" : "Down"} ${Math.abs(100 * (now / was - 1)).toFixed(0)}% on the ${shown} days before` : null);
    const lead = (top, all) => (top && all > 0 && top.v / all >= 0.4 ? `${Math.round(100 * top.v / all)}% of it in ${top.s} alone` : null);     // one deal can dominate the total
    return (
        <div className="im" ref={root}><style>{css(k)}</style>
            <div className="im-wrap">
                <header>
                    <div className="im-eye">FinEdge · Insider Activity</div>
                    <h1>{v && data.stocks.length ? `${headline(v.t, span)}.` : "What company insiders are buying and selling"}</h1>
                    <p className="im-lede">Open-market trades by promoters, directors and key managers of NSE companies, from their exchange filings.{filtered ? " Showing only companies that match your filters." : ""}{data?.latest ? ` Latest filing ${new Date(data.latest).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" })}.` : ""}</p>
                </header>
                <div className="im-filters">
                    <Seg label="Period" value={days} onChange={setDays} items={[[30, "30 days"], [90, "90 days"], [null, data?.since ? `Since ${new Date(data.since).toLocaleDateString("en-IN", { month: "short", timeZone: "Asia/Kolkata" })}` : "All"]]} />
                    <select className="im-ctl" value={f.cap} onChange={e => put({ cap: e.target.value })} aria-label="Company size">{CAPS.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}</select>
                    <select className="im-ctl" value={f.sector} onChange={e => put({ sector: e.target.value })} aria-label="Sector"><option value="">All sectors</option>{(v?.sectors || []).map(s => <option key={s}>{s}</option>)}</select>
                    <button type="button" className="im-ctl" aria-pressed={f.stage2} onClick={() => put({ stage2: !f.stage2 })}>In a Stage 2 uptrend</button>
                    <button type="button" className="im-ctl" aria-pressed={f.quality} onClick={() => put({ quality: !f.quality })}>Quality 60 or higher</button>
                    {filtered && <button type="button" className="im-ctl" style={{ border: 0, background: "transparent", color: k.ac, fontWeight: 600 }} onClick={() => setF(NONE)}>Clear filters</button>}
                </div>
                {err && !data ? <section className="im-card" style={{ padding: 36, textAlign: "center" }}><h2>Couldn’t load insider activity</h2><p className="im-sub" style={{ margin: "6px auto 16px" }}>{err}</p><button type="button" className="im-ctl" onClick={retry}>Try again</button></section>
                    : !v ? <>{[96, 300, 420].map(h => <div key={h} className="im-skel" style={{ height: h }} />)}</>
                        : !data.stocks.length && !data.weeks.length ? <section className="im-card im-none">No insider filings have been saved yet.</section> : (
                            <div className={busy ? "im-busy" : undefined} aria-busy={!!busy} style={{ display: "grid", gap: phone ? 14 : 18 }}>
                                <div className="im-tiles">{[
                                    ["Bought on the market", cr(v.t.b), lead(v.t.topB, v.t.b) || versus(v.t.b, prev?.b) || span, k.pos], ["Sold on the market", cr(v.t.x), lead(v.t.topX, v.t.x) || versus(v.t.x, prev?.x) || span, k.neg],
                                    ["Companies with net buying", v.t.nb.toLocaleString("en-IN"), prev ? `${prev.nb.toLocaleString("en-IN")} in the ${shown} days before` : span], ["Companies with net selling", v.t.nx.toLocaleString("en-IN"), prev ? `${prev.nx.toLocaleString("en-IN")} in the ${shown} days before` : span],
                                ].map(([a, b, c, col]) => <div key={a} className="im-tile"><span>{a}</span><b style={{ color: col }}>{b}</b><span>{c}</span></div>)}</div>
                                <Ranked rows={v.buy} k={k} phone={phone} go={go} span={span} filtered={filtered} />
                                <Ranked rows={v.warn} warn k={k} phone={phone} go={go} span={span} filtered={filtered} />
                                <Mood data={data} days={shown} k={k} phone={phone} />
                                <div className="im-two"><Sectors rows={v.sec} sector={f.sector} onPick={s => put({ sector: s })} k={k} phone={phone} /><Stakes rows={v.stakes} k={k} go={go} span={span} /></div>
                                <Feed days={days} sector={f.sector} k={k} phone={phone} go={go} span={days ? `in the last ${days} days` : `since ${since}`} />
                            </div>)}
            </div>
        </div>
    );
}
