import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { buildTrades, summarise, headline, reads, shortDate, GROUP, KIND, PLEDGES, CR } from "./insiderModel";

// Insiders page: what promoters, directors and key managers did with their own shares.
// Data: get_stock_insider(p_symbol), filled by fetch_nse_insider.py from NSE disclosures.

const URL_ = import.meta.env.VITE_SUPABASE_URL, KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;
const SANS = "'IBM Plex Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
const MONO = "'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, monospace";

const qtyF = v => (v == null ? "--" : v >= 1e7 ? `${(v / 1e7).toFixed(2)} Cr` : v >= 1e5 ? `${(v / 1e5).toFixed(2)} L` : Math.round(v).toLocaleString("en-IN"));
const crF = v => (v == null || !v ? "--" : CR(v));
const rs = v => (v == null ? "--" : `₹${v >= 1000 ? Math.round(v).toLocaleString("en-IN") : v.toFixed(1)}`);
const pct = (v, d = 2) => (v == null ? "--" : `${v.toFixed(d)}%`);
const signed = v => (v == null ? "--" : `${v > 0.049 ? "+" : v < -0.049 ? "−" : ""}${Math.abs(v).toFixed(1)}%`);
const mix = (hex, a) => { const x = parseInt(hex.slice(1), 16); return `rgba(${x >> 16}, ${(x >> 8) & 255}, ${x & 255}, ${a})`; };
const cut = (s, k) => (s.length > k ? `${s.slice(0, k - 1).trimEnd()}…` : s);
const iso = d => d.toISOString().slice(0, 10);
const monthOf = d => `${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;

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
const Card = ({ title, sub, right, children }) => (
    <section className="stk-card"><div className="stk-card-head"><div style={{ minWidth: 0, flex: "1 1 260px" }}><h3>{title}</h3>{sub && <p>{sub}</p>}</div>{right && <div className="stk-controls">{right}</div>}</div>{children}</section>
);
const Seg = ({ label, options, value, onChange }) => (
    <div className="ptd-peer-seg small stk-seg" role="group" aria-label={label}>{options.map(([id, l]) => <button key={id} type="button" data-on={value === id ? "1" : "0"} aria-pressed={value === id} onClick={() => onChange(id)}>{l}</button>)}</div>
);
const toneOf = (k, C, D) => (k === "market_buy" || k === "pledge_release" ? C.green : k === "market_sell" || k === "pledge_invoke" ? C.rose : k === "pledge" ? C.amber : D.muted);
// Shape carries the meaning as well as colour: up = bought, down = sold, diamond = pledge.
function Mark({ kind, x = 0, y = 0, r = 6, c, stroke }) {
    const d = kind === "market_buy" ? `M${x},${y - r}L${x + r},${y + r * 0.8}L${x - r},${y + r * 0.8}Z` : kind === "market_sell" ? `M${x},${y + r}L${x + r},${y - r * 0.8}L${x - r},${y - r * 0.8}Z` : `M${x},${y - r}L${x + r},${y}L${x},${y + r}L${x - r},${y}Z`;
    return <path d={d} fill={c} stroke={stroke} strokeWidth={stroke ? 2 : 0} strokeLinejoin="round" />;
}
const Key = ({ kind, c, label }) => <span><svg width="14" height="14" aria-hidden="true"><Mark kind={kind} x={7} y={7} r={5} c={c} /></svg>{label}</span>;

// ─── PRICE WITH TRADES ON IT ──────────────────────────────────────────────────
function PriceMap({ closes, trades, since, C, D, isPhone, picked, setPicked }) {
    const [ref, w] = useWidth(), [hov, setHov] = useState(null);
    const H = isPhone ? 270 : 340, L = 52, R = 14, T = 26, B = 28, n = closes.length;
    const marks = useMemo(() => {
        const at = d => { let k = closes.findIndex(r => r.date >= d); return k < 0 ? n - 1 : k; }, g = {};
        trades.filter(t => t.leader && (t.market || PLEDGES.includes(t.kind)) && t.date >= closes[0].date).forEach(t => {
            const k = t.kind + t.date, m = g[k] = g[k] || { k, kind: t.kind, date: t.date, i: at(t.date), val: 0, list: [] };
            m.val += t.value || 0; m.list.push(t);
        });
        return Object.values(g);
    }, [closes, trades, n]);
    const v = closes.map(r => r.close), lo0 = Math.min(...v), hi0 = Math.max(...v), pad = (hi0 - lo0) * 0.14 || 1, lo = lo0 - pad, hi = hi0 + pad;
    const pw = Math.max(10, w - L - R), ph = H - T - B, X = i => L + (i / Math.max(1, n - 1)) * pw, Y = p => T + ((hi - p) / (hi - lo)) * ph;
    const isTrade = m => m.kind === "market_buy" || m.kind === "market_sell", big = Math.max(...marks.filter(isTrade).map(m => m.val), 0.01);
    const rad = m => (isTrade(m) ? 5.5 + 7.5 * Math.sqrt(Math.min(1, m.val / big)) : 7); // a pledge's value is notional, so its mark has one size
    const step = (() => { const raw = (hi - lo) / 4, mag = 10 ** Math.floor(Math.log10(raw)), f = raw / mag; return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * mag; })(), ticks = [];
    for (let t = Math.ceil(lo / step) * step; t <= hi; t += step) ticks.push(t);
    const months = closes.map((r, i) => (i && r.date.slice(0, 7) !== closes[i - 1].date.slice(0, 7) ? i : -1)).filter(i => i > 0), every = Math.max(1, Math.ceil(months.length / Math.max(2, pw / 62)));
    const s0 = since && since > closes[0].date ? closes.findIndex(r => r.date >= since) : -1, active = marks.find(m => m.k === hov);
    const off = m => (m.kind === "market_buy" ? 1 : -1) * (rad(m) + 7);
    return (
        <div ref={ref} style={{ position: "relative", minHeight: H }} onMouseLeave={() => setHov(null)}>
            {w > 0 && (
                <svg width={w} height={H} role="img" aria-label={`Closing price over 12 months with ${marks.length} insider events marked. All of them are in the list of disclosures below.`}>
                    {ticks.map(t => <g key={t}><line x1={L} x2={w - R} y1={Y(t)} y2={Y(t)} stroke={D.border} /><text x={L - 9} y={Y(t) + 4} textAnchor="end" fontSize="11" fontFamily={MONO} fill={D.muted}>{Math.round(t * 100) / 100 >= 1000 ? Math.round(t).toLocaleString("en-IN") : +t.toFixed(2)}</text></g>)}
                    {months.filter((_, k) => (months.length - 1 - k) % every === 0).map(i => <text key={i} x={X(i)} y={H - 8} textAnchor="middle" fontSize="11" fontFamily={SANS} fill={D.muted}>{shortDate(closes[i].date).slice(-6)}</text>)}
                    {s0 > 4 && <g><rect x={L} y={T - 8} width={X(s0) - L} height={ph + 8} fill={D.soft} opacity=".75" /><text x={X(s0) - 8} y={T + 7} textAnchor="end" fontSize="11.5" fontFamily={SANS} fill={D.muted}>{X(s0) - L > 170 ? "Before our records begin" : ""}</text></g>}
                    <path d={closes.map((r, i) => `${i ? "L" : "M"}${X(i).toFixed(1)},${Y(r.close).toFixed(1)}`).join("")} fill="none" stroke={D.text} strokeOpacity=".62" strokeWidth="1.75" strokeLinejoin="round" />
                    {[...marks].sort((a, b) => b.val - a.val).map(m => {
                        const dim = (picked && !m.list.some(t => t.key === picked)) || (hov && hov !== m.k), y = Y(closes[m.i].close);
                        return (
                            <g key={m.k} opacity={dim ? 0.22 : 1} style={{ cursor: "pointer", transition: "opacity .15s" }} onMouseEnter={() => setHov(m.k)} onTouchStart={() => setHov(m.k)} onClick={() => { const k = m.list[0].key; setPicked(picked === k ? null : k); }}>
                                <line x1={X(m.i)} x2={X(m.i)} y1={y} y2={y + off(m)} stroke={toneOf(m.kind, C, D)} strokeWidth="1.25" />
                                <circle cx={X(m.i)} cy={y + off(m)} r={Math.max(14, rad(m) + 4)} fill="transparent" />
                                <Mark kind={m.kind} x={X(m.i)} y={y + off(m)} r={rad(m)} c={toneOf(m.kind, C, D)} stroke={D.card} />
                            </g>
                        );
                    })}
                </svg>
            )}
            {active && w > 0 && (
                <div className="ins-tip" style={{ left: Math.min(Math.max(X(active.i), 135), Math.max(w - 135, 135)), top: Y(closes[active.i].close) > H / 2 ? 4 : H - B - 40 - 22 * Math.min(4, active.list.length) }}>
                    <b>{KIND[active.kind]}, {shortDate(active.date)}</b>
                    {active.list.slice(0, 4).map(t => <div key={t.id}><span>{cut(t.person, 26)}</span><em>{t.market && t.value ? CR(t.value) : `${qtyF(t.qty)} sh`}</em></div>)}
                    {active.list.length > 4 && <div><span>and {active.list.length - 4} more</span></div>}
                </div>
            )}
        </div>
    );
}

// ─── PAGE ─────────────────────────────────────────────────────────────────────
const CACHE = new Map(), TTL = 10 * 60 * 1000;
async function load(sym, signal) {
    let err;
    for (let i = 0; i < 3; i++) {
        try {
            const r = await fetch(`${URL_}/rest/v1/rpc/get_stock_insider`, { method: "POST", signal, headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" }, body: JSON.stringify({ p_symbol: sym }) });
            if (r.ok) return r.json();
            err = new Error(`HTTP ${r.status}`);
            if (r.status < 500 && r.status !== 429 && r.status !== 408) { console.warn("[TradeEdge] get_stock_insider failed:", r.status, "Has insider_schema.sql been run?"); break; }
        } catch (e) { if (e.name === "AbortError") throw e; err = e; }
        await new Promise(ok => setTimeout(ok, 350 * 3 ** i));
    }
    throw err;
}
const NONE = [];

export default function StockInsider({ symbol, company, closes = NONE, D, C, isPhone }) {
    const sym = String(symbol || "").trim().toUpperCase(), hit = CACHE.get(sym);
    const [st, setSt] = useState(() => (hit && Date.now() - hit.ts < TTL ? { status: "ready", data: hit.data } : { status: "loading" }));
    const [tries, setTries] = useState(0), [win, setWin] = useState("182"), [picked, setPicked] = useState(null), [show, setShow] = useState("key"), [more, setMore] = useState(false), [allStakes, setAllStakes] = useState(false);
    useEffect(() => {
        const c = CACHE.get(sym);
        if (c && Date.now() - c.ts < TTL) { setSt({ status: "ready", data: c.data }); return undefined; }
        const ac = new AbortController();
        setSt({ status: "loading" });
        load(sym, ac.signal).then(data => { CACHE.set(sym, { data, ts: Date.now() }); setSt({ status: "ready", data }); }).catch(() => { if (!ac.signal.aborted) setSt({ status: "error" }); });
        return () => ac.abort();
    }, [sym, tries]);
    const px = closes || NONE, today = iso(new Date());
    const trades = useMemo(() => buildTrades(st.data, px), [st.data, px]);
    const S = useMemo(() => summarise(trades, { today, days: win === "all" ? null : Number(win), closes: px }), [trades, today, win, px]);
    const R = useMemo(() => reads(S, px), [S, px]);

    const css = `
        .ins-page { display: flex; flex-direction: column; gap: 16px; }
        .ins-head { display: flex; align-items: flex-start; justify-content: space-between; flex-wrap: wrap; gap: 16px 32px; padding: 24px 24px 22px; }
        .ins-head h3 { margin: 0; max-width: 40ch; font-size: 24px; font-weight: 600; line-height: 1.28; letter-spacing: -0.022em; text-wrap: balance; }
        .ins-head p { margin: 10px 0 0; max-width: 74ch; font-size: 14px; line-height: 1.55; color: ${D.subtext}; }
        .ins-tiles { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); margin: 0; border-top: 1px solid ${D.border}; }
        .ins-tiles > div { padding: 16px 18px 17px 24px; min-width: 0; border-left: 1px solid ${D.border}; } .ins-tiles > div:first-child { border-left: 0; }
        .ins-tiles dt { font-size: 12.5px; color: ${D.subtext}; } .ins-tiles dd { margin: 7px 0 5px; font-family: ${MONO}; font-size: 21px; font-weight: 600; letter-spacing: -0.025em; } .ins-tiles span { font-size: 12.5px; color: ${D.subtext}; }
        .ins-pad { padding: 0 20px 18px; }
        .ins-keys { display: flex; flex-wrap: wrap; gap: 6px 18px; margin-bottom: 8px; font-size: 12.5px; color: ${D.subtext}; } .ins-keys span { display: inline-flex; align-items: center; gap: 5px; }
        .ins-note { margin: 0; font-size: 12.5px; line-height: 1.55; color: ${D.subtext}; max-width: 96ch; } .ins-note + .ins-note { margin-top: 8px; }
        .ins-tip { position: absolute; z-index: 6; transform: translateX(-50%); min-width: 230px; padding: 10px 12px; border-radius: 10px; background: #0b1220; color: #fff; font-size: 12px; line-height: 1.75; pointer-events: none; box-shadow: 0 10px 28px rgba(0,0,0,.35); white-space: nowrap; }
        .ins-tip b { font-weight: 600; } .ins-tip div { display: flex; justify-content: space-between; gap: 18px; color: rgba(255,255,255,.75); } .ins-tip em { font-style: normal; font-family: ${MONO}; color: #fff; }
        .ins-reads { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 0 32px; padding: 0 20px 14px; }
        .ins-side { padding-bottom: 8px; border-bottom: 1px solid ${D.border}; font-size: 13px; font-weight: 600; }
        .ins-read { display: flex; gap: 11px; padding: 11px 0; } .ins-read > i { display: flex; align-items: center; justify-content: center; width: 21px; height: 21px; border-radius: 7px; flex-shrink: 0; font-style: normal; font-size: 12px; font-weight: 700; } .ins-read b { font-size: 13.5px; font-weight: 600; } .ins-read p { margin: 3px 0 0; font-size: 12.5px; line-height: 1.5; color: ${D.subtext}; }
        .ins-scroll { overflow-x: auto; border-top: 1px solid ${D.border}; }
        .ins-table { width: 100%; border-collapse: separate; border-spacing: 0; font-size: 13px; color: ${D.text}; font-variant-numeric: tabular-nums; }
        .ins-table th, .ins-table td { padding: 12px 14px; text-align: right; white-space: nowrap; font-weight: 400; border-bottom: 1px solid ${D.border}; } .ins-table tbody tr:last-child > * { border-bottom: 0; }
        .ins-table td { font-family: ${MONO}; } .ins-table thead th { text-transform: none; letter-spacing: 0; padding: 11px 14px; font-size: 12.5px; font-weight: 500; color: ${D.subtext}; background: ${D.soft}; } .ins-table .l { text-align: left; font-family: ${SANS}; } .ins-table > * > tr > :last-child { padding-right: 20px; } .ins-table > * > tr > :first-child { padding-left: 20px; }
        .ins-who { white-space: normal !important; min-width: 190px; max-width: 320px; line-height: 1.35; } .ins-who button { padding: 0; border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; } .ins-who b { display: block; font-weight: 600; } .ins-who small { font-size: 12px; color: ${D.subtext}; }
        .ins-table tr { transition: opacity .15s; } .ins-table tr[data-dim="1"] { opacity: .4; } .ins-table tbody tr:hover td { background: ${D.hover}; }
        .ins-what { display: inline-flex; align-items: center; gap: 8px; }
        .ins-table button:focus-visible { outline: 2px solid ${D.accent}; outline-offset: 2px; }
        @media (max-width: 760px) { .ins-tiles { grid-template-columns: 1fr 1fr; } .ins-tiles > div { padding: 14px 16px; } .ins-tiles > div:nth-child(odd) { border-left: 0; } .ins-tiles > div:nth-child(-n+2) { border-bottom: 1px solid ${D.border}; } .ins-tiles dd { font-size: 17px; } .ins-head { padding: 18px 16px; } .ins-head h3 { font-size: 20px; } .ins-reads { grid-template-columns: minmax(0, 1fr); gap: 16px; padding: 0 16px 14px; } .ins-pad { padding: 0 14px 16px; } .ins-who { min-width: 150px; max-width: 170px; } }`;
    const wrap = kids => <div className="ins-page"><style>{css}</style>{kids}</div>;
    const empty = (t, s, btn) => wrap(<section className="stk-card" style={{ padding: "34px 20px", textAlign: "center" }}><div style={{ fontSize: 15, fontWeight: 600 }}>{t}</div><p className="ins-note" style={{ margin: "6px auto 0" }}>{s}</p>{btn}</section>);

    if (st.status === "loading") return <div className="ins-page" aria-busy="true"><style>{css}</style>{[190, 400, 260].map((h, i) => <div key={h} className="stk-skel" style={{ height: h, margin: 0, borderRadius: 16, animationDelay: `${i * 0.12}s` }} />)}</div>;
    if (st.status === "error") return empty("Couldn’t load insider activity", "Check your connection and try again.", <button type="button" className="ptd-peer-pill" data-on="1" style={{ marginTop: 14 }} onClick={() => setTries(t => t + 1)}>Try again</button>);
    const since = st.data && st.data.since ? String(st.data.since).slice(0, 10) : null, stakes = (st.data && st.data.stakes) || NONE;
    if (!since) return empty("Insider disclosures haven’t been loaded yet", "They appear here once NSE’s filings have been read into the database.");

    const allSpan = `since ${monthOf(since)}`, span = win === "all" || since > S.from ? allSpan : win === "90" ? "in the last 3 months" : "in the last 6 months";
    const has = S.buys.length + S.sells.length > 0, list = trades.filter(t => t.date >= S.from && (!picked || t.key === picked) && (show === "all" || (show === "pledge" ? PLEDGES.includes(t.kind) : t.leader && (t.market || PLEDGES.includes(t.kind)))));
    const cap = more ? list.length : 12, pl = S.pledge, pledgeNet = pl.made - pl.released - pl.invoked, stakeCap = allStakes ? stakes.length : 8;
    const tiles = [
        ["Bought on market", crF(S.buyVal), S.buys.length ? `${S.buyers} ${S.buyers === 1 ? "person" : "people"}` : "No purchases"],
        ["Sold on market", crF(S.sellVal), S.sells.length ? `${S.sellers} ${S.sellers === 1 ? "person" : "people"}` : "No sales"],
        ["Net", !has ? "--" : `${S.net < 0 ? "−" : S.net > 0 ? "+" : ""}${CR(Math.abs(S.net))}`, !has ? "No market trades" : S.net >= 0 ? "Net buying" : "Net selling", !has ? null : S.net >= 0 ? C.green : C.rose],
        ["Pledged shares", !pl.n ? "--" : `${pledgeNet > 0 ? "+" : pledgeNet < 0 ? "−" : ""}${Math.abs(pledgeNet).toFixed(2)}%`, !pl.n ? "No pledge activity" : "Net change, % of the company", !pl.n || Math.abs(pledgeNet) < 0.005 ? null : pledgeNet > 0 ? C.rose : C.green],
    ];
    const side = (items, c, mark, head, none) => <div><div className="ins-side" style={{ color: c }}>{head}</div>{items.length ? items.map(r => <div key={r.title} className="ins-read"><i style={{ background: mix(c, 0.14), color: c }}>{mark}</i><div><b>{r.title}</b><p>{r.detail}</p></div></div>) : <p className="ins-note" style={{ padding: "11px 0" }}>{none}</p>}</div>;

    return wrap(<>
        <section className="stk-card">
            <div className="ins-head"><div style={{ minWidth: 0, flex: "1 1 460px" }}><h3>{headline(S, span)}</h3><p>Counts open-market trades by promoters, directors and key managers. Gifts, share schemes, transfers and pledges are kept separate, because they don’t show a view on the price.</p></div>
                <div className="stk-controls"><Seg label="Period" options={[["90", "3 months"], ["182", "6 months"], ["all", `Since ${monthOf(since).replace(/ 20/, " ")}`]]} value={win} onChange={v => { setWin(v); setPicked(null); setMore(false); }} /></div></div>
            <dl className="ins-tiles">{tiles.map(([l, v, s, c]) => <div key={l}><dt>{l}</dt><dd style={c ? { color: c } : undefined}>{v}</dd><span>{s}</span></div>)}</dl>
        </section>

        {px.length > 30 && trades.some(t => t.leader && (t.market || PLEDGES.includes(t.kind)) && t.date >= px[0].date) && (
            <Card title="Insider trades on the price" sub="12 months of closing prices, adjusted for splits. Larger triangles are larger trades. Select one to follow that person.">
                <div className="ins-pad"><div className="ins-keys"><Key kind="market_buy" c={C.green} label="Bought" /><Key kind="market_sell" c={C.rose} label="Sold" /><Key kind="pledge" c={C.amber} label="Pledged" /><Key kind="pledge" c={C.green} label="Pledge released" /><Key kind="pledge" c={C.rose} label="Pledge invoked" /></div>
                    <PriceMap closes={px} trades={trades} since={since} C={C} D={D} isPhone={isPhone} picked={picked} setPicked={setPicked} /></div>
            </Card>
        )}

        {(R.good.length > 0 || R.bad.length > 0 || R.info.length > 0) && (
            <Card title="What stands out" sub={`Rule-based checks ${span}. A disclosure shows what was done, not why.`}>
                {(R.good.length > 0 || R.bad.length > 0) && <div className="ins-reads">{side(R.good, C.green, "✓", "Encouraging", "Nothing stands out.")}{side(R.bad, C.rose, "!", "Worth checking", "No concerns raised by these checks.")}</div>}
                {R.info.length > 0 && <div className="ins-pad">{R.info.map(t => <p key={t} className="ins-note">{t}</p>)}</div>}
            </Card>
        )}

        {S.people.length > 0 && (
            <Card title="Who is trading" sub={`Market trades ${span}.${S.splits.length ? " Average prices are adjusted for a later split or bonus." : ""} Select a name to highlight that person on this page.`}>
                <div className="ins-scroll"><table className="ins-table"><thead><tr><th className="l">Insider</th><th>Bought</th><th>Sold</th><th>Average price</th><th>Share price since</th><th>Change in holding</th><th>Holds now</th><th>Last trade</th></tr></thead>
                    <tbody>{S.people.slice(0, 15).map(p => {
                        const gain = p.avg && S.lastClose ? 100 * (S.lastClose / p.avg - 1) : null; // coloured for buyers only: a rise after selling is not a gain
                        return <tr key={p.key} data-dim={picked && picked !== p.key ? "1" : "0"}><th scope="row" className="l ins-who"><button type="button" aria-pressed={picked === p.key} onClick={() => setPicked(picked === p.key ? null : p.key)}><b>{p.person}</b><small>{GROUP[p.grp]}</small></button></th>
                            <td style={p.buyQty ? { color: C.green } : { color: D.muted }}>{p.buyQty ? (p.buyVal ? CR(p.buyVal) : `${qtyF(p.buyQty)} sh`) : "--"}</td><td style={p.sellQty ? { color: C.rose } : { color: D.muted }}>{p.sellQty ? (p.sellVal ? CR(p.sellVal) : `${qtyF(p.sellQty)} sh`) : "--"}</td>
                            <td>{rs(p.avg)}</td><td style={gain == null || p.side !== "market_buy" ? undefined : { color: gain >= 0 ? C.green : C.rose }}>{signed(gain)}</td><td>{signed(p.change)}</td><td>{pct(p.pctAfter)}</td><td>{shortDate(p.last)}</td></tr>;
                    })}</tbody></table></div>
            </Card>
        )}

        <Card title="Disclosures" sub={picked ? `Only ${(list[0] && list[0].person) || "the selected person"}. Select the name again to show everyone.` : `${list.length} ${span}${list.some(t => t.split > 1) ? ". Shares and prices are as filed, before a later split or bonus." : ""}`} right={<Seg label="Show" options={[["key", "Trades and pledges"], ["pledge", "Pledges"], ["all", "Everything"]]} value={show} onChange={v => { setShow(v); setMore(false); }} />}>
            {list.length ? (
                <div className="ins-scroll"><table className="ins-table"><thead><tr><th className="l">Date</th><th className="l">Who</th><th className="l">What happened</th><th>Shares</th><th>Value</th><th>Price</th><th>Holding after</th><th>Filing</th></tr></thead>
                    <tbody>{list.slice(0, cap).map(t => (
                        <tr key={t.id}><td className="l">{shortDate(t.date)}</td><td className="l ins-who"><b>{t.person}</b><small>{GROUP[t.grp]}</small></td>
                            <td className="l" title={t.mode || undefined}><span className="ins-what"><svg width="13" height="13" aria-hidden="true"><Mark kind={t.kind} x={6.5} y={6.5} r={4.5} c={toneOf(t.kind, C, D)} /></svg>{KIND[t.kind]}</span></td>
                            <td>{qtyF(t.qty)}</td><td title={t.bad ? "The value in the filing is missing or clearly wrong" : undefined}>{t.bad ? "Unclear" : crF(t.value)}</td><td>{t.market ? rs(t.price) : "--"}</td><td>{pct(t.pctAfter)}</td><td>{t.url ? <a className="stk-link" href={t.url} target="_blank" rel="noopener noreferrer" aria-label={`Open the filing by ${t.person}, ${shortDate(t.date)}`}>Open</a> : "--"}</td></tr>
                    ))}</tbody></table></div>
            ) : <p className="ins-note ins-pad">No matching disclosures {span}.</p>}
            {list.length > 12 && <div className="ins-pad" style={{ paddingTop: 12 }}><button type="button" className="ptd-more" style={{ color: D.accent }} onClick={() => setMore(m => !m)}>{more ? "Show fewer" : `Show all ${list.length}`}</button></div>}
        </Card>

        {stakes.length > 0 && (
            <Card title="Large stake changes" sub="Holders crossing 5% of the company, or moving by 2% or more above that. Promoter trades here can also appear above.">
                <div className="ins-scroll"><table className="ins-table"><thead><tr><th className="l">Date</th><th className="l">Holder</th><th className="l">How</th><th>Change</th><th>Holds after</th><th>Filing</th></tr></thead>
                    <tbody>{stakes.slice(0, stakeCap).map((s, i) => {
                        const up = Number(s.pct_acquired) || 0, dn = Number(s.pct_sold) || 0, d = up - dn, q = (Number(s.qty_acquired) || 0) - (Number(s.qty_sold) || 0), sg = d || q;
                        return <tr key={i}><td className="l">{shortDate(s.date_to || String(s.filed_at || "").slice(0, 10))}</td><td className="l ins-who"><b>{s.holder}</b><small>{s.is_promoter ? "Promoter" : s.is_promoter === false ? "Investor" : ""}</small></td><td className="l">{s.mode || s.action || "--"}</td>
                            <td style={{ color: sg > 0 ? C.green : sg < 0 ? C.rose : D.muted }}>{d ? `${d > 0 ? "+" : "−"}${Math.abs(d).toFixed(2)}%` : q ? `${q > 0 ? "+" : "−"}${qtyF(Math.abs(q))} sh` : "--"}</td><td>{s.pct_after == null ? "--" : pct(Number(s.pct_after))}</td><td>{s.url ? <a className="stk-link" href={s.url} target="_blank" rel="noopener noreferrer" aria-label={`Open the filing by ${s.holder}`}>Open</a> : "--"}</td></tr>;
                    })}</tbody></table></div>
                {stakes.length > 8 && <div className="ins-pad" style={{ paddingTop: 12 }}><button type="button" className="ptd-more" style={{ color: D.accent }} onClick={() => setAllStakes(a => !a)}>{allStakes ? "Show fewer" : `Show all ${stakes.length}`}</button></div>}
            </Card>
        )}
        <p className="ins-note">Insiders must disclose trades above a set value, so small ones may not appear for {company || sym}. Our records begin on {shortDate(since)}.</p>
    </>);
}
