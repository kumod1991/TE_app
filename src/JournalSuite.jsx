// JournalSuite.jsx — TradeEdge › Journal
// One shell for all eight Journal tabs: Dashboard, Portfolio Health, Trade Journal, Futures Journal,
// Analytics, Capital Gains, Funds & XIRR and Dividends. App.jsx owns the data and the save/delete
// handlers. Shared design lives in JournalKit.jsx; Portfolio Health and the Futures Journal have their own modules.
import { useState, useEffect, useMemo, useRef, useCallback, useContext, lazy, Suspense, Fragment } from "react";
import FuturesJournal, { useFutData, FutDashboardSection, FutTaxTable, calcFutFYRows } from "./FuturesJournal";
import { QuoteContext } from "./QuoteContext";
import { MINUS, DASH, num, money, signed, pct, plural, day10, niceDate, todayISO, utc, daysBetween, addDays, shiftMonths, fyOf, fyStart, sum, writeLS, useSaved, useBelow, saveFile, csvDate, importCSV, csvAmount, statsOf, equityOf, monthsOf, Icon, tone, Val, Btn, IconBtn, FileBtn, Seg, Pick, Panel, Strip, pn, Empty, STATUS, Status, Notice, Th, sortBy, Overlay, Head, AN_MONO, anCompact, anAlpha, anTicks, useElWidth, AnTooltip, AnTipRow, AnEquityChart, AnMonthlyChart, AnHeatmap, AN_DIST_BINS, AN_HOLD_BUCKETS, Bars, PnlCalendar, Field, css } from "./JournalKit";
const PortfolioHealth = lazy(() => import("./PortfolioHealthModule"));

const SB_URL = import.meta.env.VITE_SUPABASE_URL;
const SB_ANON = import.meta.env.VITE_SUPABASE_ANON_KEY;

// Annualised money-weighted return, same convention as Excel's XIRR (actual/365).
// Newton first, then bisection, so awkward cash-flow patterns still resolve.
function xirr(flows) {
    if (flows.length < 2 || !flows.some(f => f.amount < 0) || !flows.some(f => f.amount > 0)) return null;
    const t0 = Math.min(...flows.map(f => utc(f.date)));
    const cf = flows.map(f => [(utc(f.date) - t0) / 86400000 / 365, f.amount]);
    if (!cf.some(([t]) => t > 0)) return null;
    const npv = (r) => cf.reduce((s, [t, a]) => s + a / Math.pow(1 + r, t), 0);
    const slope = (r) => cf.reduce((s, [t, a]) => s - (t * a) / Math.pow(1 + r, t + 1), 0);
    const scale = Math.max(...cf.map(([, a]) => Math.abs(a))) * 1e-7;
    let r = 0.1;
    for (let i = 0; i < 60; i++) {
        const next = r - npv(r) / slope(r);
        if (!Number.isFinite(next) || next <= -0.9999) break;
        if (Math.abs(next - r) < 1e-9) { if (Math.abs(npv(next)) < Math.max(scale, 0.01)) return next; break; }
        r = next;
    }
    let lo = -0.9999, hi = 10;
    while (npv(lo) * npv(hi) > 0 && hi < 1e6) hi *= 10;
    if (npv(lo) * npv(hi) > 0) return null;
    for (let i = 0; i < 200; i++) { const mid = (lo + hi) / 2; if (npv(lo) * npv(mid) <= 0) hi = mid; else lo = mid; }
    return (lo + hi) / 2;
}

// ── Equity tax book ─────────────────────────────────────────────────────────
// Same-day trades are speculative business income, not capital gains, so they are kept apart.
// Rates changed for sales on or after 23 July 2024: short term 15% to 20%, long term 10% to 12.5%;
// the yearly long-term exemption went from 1 lakh to 1.25 lakh from FY 2024-25.
const RATE_CUT = "2024-07-23";
const CG_PERIODS = [["1 Apr to 15 Jun", "04-01", "06-15"], ["16 Jun to 15 Sep", "06-16", "09-15"], ["16 Sep to 15 Dec", "09-16", "12-15"], ["16 Dec to 15 Mar", "12-16", "03-15"], ["16 Mar to 31 Mar", "03-16", "03-31"]];
const gainKind = (t) => (t.days <= 0 ? "intra" : t.days > 365 ? "lt" : "st");
const cgPeriod = (iso) => { const k = day10(iso).slice(5); return CG_PERIODS.findIndex(([, a, b]) => (a <= b ? k >= a && k <= b : k >= a || k <= b)); };
const ltExemption = (fy) => (fy >= "2024-25" ? 125000 : 100000);
function taxBook(closed, curFY) {
    const map = {};
    const blank = (fy) => ({ fy, rows: [], ...Object.fromEntries(["intra", "st", "lt"].map(k => [k, { buy: 0, sell: 0, pnl: 0, n: 0, pre: 0, post: 0, periods: [0, 0, 0, 0, 0] }])) });
    map[curFY] = blank(curFY);
    closed.forEach(t => {
        const fy = fyOf(t.exit_date); const y = map[fy] || (map[fy] = blank(fy)); const b = y[gainKind(t)];
        b.buy += t.buyAmt; b.sell += t.sellAmt; b.pnl += t.pnl; b.n += 1;
        b[day10(t.exit_date) < RATE_CUT ? "pre" : "post"] += t.pnl;
        const p = cgPeriod(t.exit_date); if (p >= 0) b.periods[p] += t.pnl;
        y.rows.push(t);
    });
    return Object.values(map).map(y => ({ ...y, total: y.st.pnl + y.lt.pnl + y.intra.pnl, tax: taxOf(y) })).sort((a, b) => b.fy.localeCompare(a.fy));
}
function taxOf(y) {
    const ltTaxed = y.fy >= "2018-19"; // listed-equity long-term gains were exempt before that
    const st = [[0.20, y.st.post], [0.15, y.st.pre]].map(([rate, v]) => ({ rate, v }));
    const lt = [[0.125, ltTaxed ? y.lt.post : 0], [0.10, ltTaxed ? y.lt.pre : 0]].map(([rate, v]) => ({ rate, v }));
    const absorb = (losers, winners) => losers.forEach(a => winners.forEach(b => { if (a !== b && a.v < 0 && b.v > 0) { const x = Math.min(-a.v, b.v); a.v += x; b.v -= x; } }));
    absorb(st, st); absorb(lt, lt);
    const stBefore = sum(st, p => Math.min(p.v, 0));
    absorb(st, lt); // a short-term loss can also be set against long-term gains, never the reverse
    const crossed = sum(st, p => Math.min(p.v, 0)) - stBefore;
    const ltNet = sum(lt, p => Math.max(p.v, 0));
    let free = ltTaxed ? ltExemption(y.fy) : 0; const exemptUsed = Math.min(free, ltNet);
    const ltTax = sum(lt, p => { const g = Math.max(p.v, 0), x = Math.min(free, g); free -= x; return (g - x) * p.rate; });
    const stTax = sum(st, p => Math.max(p.v, 0) * p.rate);
    return { stTax, ltTax, cess: (stTax + ltTax) * 0.04, total: (stTax + ltTax) * 1.04, ltNet, exemptUsed, exemption: ltTaxed ? ltExemption(y.fy) : 0, crossed, stCarry: -sum(st, p => Math.min(p.v, 0)), ltCarry: -sum(lt, p => Math.min(p.v, 0)) };
}

// ── Data ────────────────────────────────────────────────────────────────────
// Holdings come from the `portfolio` table (one cached copy shared by every tab), and the day's
// change from bhav_copy.prev_close, so nothing new is needed in the backend.
function usePortfolio({ session, isDemo, getToken, trades }) {
    const uid = session?.user?.id || null;
    const { setQuotes } = useContext(QuoteContext);
    const cached = (id) => { try { return id ? JSON.parse(localStorage.getItem(`tv_portfolio_table_${id}`)) || [] : []; } catch { return []; } };
    const [raw, setRaw] = useState(() => cached(uid));
    const [bhav, setBhav] = useState({ date: null, map: {} });
    const [state, setState] = useState({ loading: false, error: "" });
    const seq = useRef(0);
    const tokenRef = useRef(getToken); tokenRef.current = getToken;

    const load = useCallback(async () => {
        if (!uid || isDemo) return;
        const me = ++seq.current;
        setState({ loading: true, error: "" });
        try {
            const token = await tokenRef.current();
            const r = await fetch(`${SB_URL}/rest/v1/portfolio?select=*&user_id=eq.${uid}&order=cur_value.desc`, { headers: { apikey: SB_ANON, Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10000) });
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            const rows = await r.json();
            if (me !== seq.current || !Array.isArray(rows)) return;
            setRaw(rows);
            setState({ loading: false, error: "" });
            const quotes = {};
            rows.forEach(p => { if (p.symbol && p.cur_price != null) quotes[p.symbol] = { currentPrice: Number(p.cur_price), name: p.stock_name }; });
            setQuotes(prev => ({ ...prev, ...quotes }));
            const unreal = sum(rows, p => (p.cur_value == null ? 0 : Number(p.cur_value) - Number(p.buy_price) * Number(p.shares)));
            writeLS(`tv_portfolio_table_${uid}`, JSON.stringify(rows));
            writeLS(`tv_portfolio_timestamp_${uid}`, new Date().toISOString());
            writeLS(`tv_portfolio_quotes_${uid}`, JSON.stringify(quotes));
            writeLS(`tv_portfolio_unrealized_${uid}`, JSON.stringify({ value: unreal, ts: Date.now() }));
            window.dispatchEvent(new CustomEvent("tv-portfolio-updated", { detail: { totalUnrealized: unreal } }));

            const syms = [...new Set(rows.map(p => p.symbol).filter(Boolean))];
            if (!syms.length) return;
            const anon = { headers: { apikey: SB_ANON, Authorization: `Bearer ${SB_ANON}` }, signal: AbortSignal.timeout(10000) };
            const last = await fetch(`${SB_URL}/rest/v1/bhav_copy?select=date&order=date.desc&limit=1`, anon).then(x => (x.ok ? x.json() : []));
            const date = last?.[0]?.date; if (!date) return;
            const list = encodeURIComponent(`(${syms.map(s => `"${s}"`).join(",")})`);
            const px = await fetch(`${SB_URL}/rest/v1/bhav_copy?select=ticker,exchange,close,prev_close&date=eq.${date}&ticker=in.${list}`, anon).then(x => (x.ok ? x.json() : []));
            if (me !== seq.current || !Array.isArray(px)) return;
            const map = {};
            px.forEach(p => { if (!map[p.ticker] || p.exchange === "NSE") map[p.ticker] = p; });
            setBhav({ date, map });
        } catch {
            if (me === seq.current) setState({ loading: false, error: "Prices could not be refreshed. Showing the last saved figures." });
        }
    }, [uid, isDemo, setQuotes]);

    useEffect(() => { seq.current += 1; setRaw(cached(uid)); setBhav({ date: null, map: {} }); setState({ loading: false, error: "" }); }, [uid]);
    // Reload when the open book changes (a buy, sell, edit or delete), not on every render.
    const sig = useMemo(() => trades.filter(t => !t.exit_date).map(t => `${t.id}:${t.buy_qty}:${t.buy_price}`).sort().join("|"), [trades]);
    useEffect(() => { const h = setTimeout(load, 300); return () => clearTimeout(h); }, [load, sig]);

    return useMemo(() => {
        let list;
        if (raw.length) {
            list = raw.map(p => {
                const qty = Number(p.shares) || 0, avg = Number(p.buy_price) || 0, price = p.cur_price != null ? Number(p.cur_price) : null;
                const b = bhav.map[p.symbol];
                const prev = p.prev_close != null ? Number(p.prev_close) : b && b.prev_close != null ? Number(b.prev_close) : null;
                const close = p.prev_close != null ? price : b ? Number(b.close) : null;
                const day = prev && close != null ? (close - prev) * qty : null;
                return { sym: p.symbol, name: p.stock_name || p.symbol, qty, avg, price, invested: avg * qty, value: price != null ? (p.cur_value != null ? Number(p.cur_value) : price * qty) : null, day, dayPct: day != null ? ((close - prev) / prev) * 100 : null, updated: p.updated_at || null };
            });
        } else {
            const by = {};
            trades.filter(t => !t.exit_date).forEach(t => { const k = String(t.ticker || "").toUpperCase(); const h = by[k] || (by[k] = { sym: k, name: k, qty: 0, invested: 0 }); h.qty += Number(t.buy_qty) || 0; h.invested += (Number(t.buy_qty) || 0) * (Number(t.buy_price) || 0); });
            list = Object.values(by).map(h => ({ ...h, avg: h.qty ? h.invested / h.qty : 0, price: null, value: null, day: null, dayPct: null }));
        }
        const base = sum(list, h => h.value ?? h.invested);
        list = list.map(h => ({ ...h, pnl: h.value != null ? h.value - h.invested : null, ret: h.value != null && h.invested ? ((h.value - h.invested) / h.invested) * 100 : null, weight: base ? ((h.value ?? h.invested) / base) * 100 : 0 }));
        const priced = list.filter(h => h.value != null), dayRows = list.filter(h => h.day != null);
        const day = dayRows.length ? sum(dayRows, h => h.day) : null;
        const dayBase = sum(dayRows, h => h.value ?? h.invested) - (day || 0);
        return {
            list, load, ...state, asOf: bhav.date,
            price: Object.fromEntries(priced.map(h => [String(h.sym).toUpperCase(), h.price])),
            invested: sum(list, h => h.invested), value: priced.length ? sum(list, h => h.value ?? h.invested) : null,
            unreal: priced.length ? sum(priced, h => h.pnl) : null, missing: list.length - priced.length,
            day, dayPct: day != null && dayBase ? (day / dayBase) * 100 : null,
        };
    }, [raw, bhav, state, load, trades]);
}

// Adds status, live price, plan, setup and R-multiple to every cash trade.
function enrich(rows, journal, prices) {
    const names = new Map((journal.tags || []).map(t => [t.id, t.name]));
    const today = todayISO();
    return rows.map((t, i) => {
        const e = (journal.entries || {})[t.id] || null;
        const open = !t.exit_date, qty = Number(t.buy_qty) || 0, buy = Number(t.buy_price) || 0;
        const stop = e && Number(e.planned_stop) > 0 ? Number(e.planned_stop) : null;
        const target = e && Number(e.planned_target) > 0 ? Number(e.planned_target) : null;
        const ltp = open ? prices[String(t.ticker || "").toUpperCase()] ?? null : null;
        const unreal = ltp != null ? (ltp - buy) * qty : null;
        const risk = stop && stop < buy ? (buy - stop) * qty : null;
        const result = open ? unreal : t.pnl;
        return {
            ...t, src: t, no: i + 1, e, open, stop, target, ltp, unreal, risk, result,
            status: open ? "open" : t.pnl > 0 ? "win" : t.pnl < 0 ? "loss" : "flat",
            ret: result != null && t.buyAmt ? (result / t.buyAmt) * 100 : null,
            r: risk && result != null ? result / risk : null,
            held: open ? daysBetween(t.entry_date, today) : t.days,
            setup: e && e.setup_id ? names.get(e.setup_id) || "Removed setup" : null,
            mistakes: ((e && e.mistake_ids) || []).map(id => names.get(id) || "Removed tag"),
            reviewed: !!(e && (e.exit_reason || e.execution_rating || (e.review_notes || "").trim() || (e.mistake_ids || []).length)),
            fy: open ? null : fyOf(t.exit_date),
        };
    });
}


// Capital put in over time (stepped line), with today's account value as the end marker.
function CapitalChart({ rows, value, T }) {
    const box = useRef(null);
    const w = useElWidth(box, 700);
    const [hi, setHi] = useState(null);
    const today = todayISO();
    const pts = useMemo(() => { let b = 0; const m = new Map(); rows.forEach(f => { b += f.type === "deposit" ? f.amount : -f.amount; m.set(day10(f.date), b); }); const p = [...m].map(([date, v]) => ({ date, v, t: utc(date) })); if (p.length && p[p.length - 1].date < today) p.push({ date: today, v: b, t: utc(today) }); return p; }, [rows, today]);
    if (pts.length < 2) return <p className="jx-quiet">Add entries on at least two dates to see how your capital built up.</p>;
    const L = 66, R = 18, H = 240, top = 14, bot = 28, pw = Math.max(w - L - R, 40);
    const all = [...pts.map(p => p.v), ...(value ? [value] : [])], ticks = anTicks(Math.min(0, ...all), Math.max(0, ...all), 4);
    const lo = ticks[0], up = ticks[ticks.length - 1], t0 = pts[0].t, t1 = pts[pts.length - 1].t;
    const X = (t) => L + ((t - t0) / (t1 - t0 || 1)) * pw, Y = (v) => top + (H - top - bot) * (1 - (v - lo) / (up - lo || 1));
    const d = pts.map((p, i) => (i ? `H${X(p.t).toFixed(1)} V${Y(p.v).toFixed(1)}` : `M${X(p.t).toFixed(1)} ${Y(p.v).toFixed(1)}`)).join(" ");
    const y0 = new Date(t0).getUTCFullYear(), y1 = new Date(t1).getUTCFullYear(), step = Math.max(1, Math.ceil((y1 - y0 + 1) / Math.max(1, Math.floor(pw / 56))));
    const years = []; for (let y = y0 + 1; y <= y1; y += step) years.push(y);
    const move = (e) => { const r = e.currentTarget.getBoundingClientRect(), t = t0 + ((e.clientX - r.left - L) / pw) * (t1 - t0); let k = 0; pts.forEach((p, i) => { if (p.t <= t) k = i; }); setHi(k); };
    const h = hi != null ? pts[hi] : null;
    return (
        <div ref={box} style={{ position: "relative" }}>
            <svg width={w} height={H} style={{ display: "block", touchAction: "pan-y" }} onPointerMove={move} onPointerLeave={() => setHi(null)} role="img" aria-label="Net capital invested over time">
                {ticks.map(v => <g key={v}><line x1={L} x2={L + pw} y1={Y(v)} y2={Y(v)} stroke={T.borderSubtle} /><text x={L - 10} y={Y(v) + 3.5} textAnchor="end" fontSize="10.5" fill={T.muted} fontFamily={AN_MONO}>{anCompact(v)}</text></g>)}
                <path d={`${d} V${Y(0)} H${L} Z`} fill={anAlpha(T.accent, 0.1)} />
                <path d={d} fill="none" stroke={T.accent} strokeWidth="2" strokeLinejoin="round" />
                {years.map(y => <text key={y} x={X(Date.UTC(y, 0, 1))} y={H - 8} textAnchor="middle" fontSize="10.5" fill={T.muted} fontFamily={AN_MONO}>{y}</text>)}
                {value ? <circle cx={X(t1)} cy={Y(value)} r="5" fill={T.green} stroke={T.card} strokeWidth="2" /> : null}
                {h && <g><line x1={X(h.t)} x2={X(h.t)} y1={top} y2={H - bot} stroke={T.borderStrong} /><circle cx={X(h.t)} cy={Y(h.v)} r="4.5" fill={T.accent} stroke={T.card} strokeWidth="2" /></g>}
            </svg>
            {h && <AnTooltip T={T} left={X(h.t)} top={20} width={w}><div style={{ fontWeight: 600, marginBottom: 4 }}>{niceDate(h.date)}</div><AnTipRow T={T} k="Net invested" v={money(h.v)} /></AnTooltip>}
        </div>
    );
}

// Where price sits between the planned stop and target.
function Ladder({ t }) {
    const now = t.open ? t.ltp : Number(t.sell_price) || null;
    const marks = [["Stop", t.stop, "neg"], ["Entry", Number(t.buy_price), "mid"], ["Target", t.target, "pos"], [t.open ? "Now" : "Exit", now, "now"]].filter(m => m[1]);
    const lo = Math.min(...marks.map(m => m[1])), hi = Math.max(...marks.map(m => m[1]));
    if (marks.length < 2 || hi === lo) return null;
    const x = (v) => 4 + ((v - lo) / (hi - lo)) * 92;
    return (
        <div className="jx-ladder">
            <div className="jx-ladder-t">{now && <i className={now >= t.buy_price ? "pos" : "neg"} style={{ left: `${Math.min(x(now), x(t.buy_price))}%`, width: `${Math.abs(x(now) - x(t.buy_price))}%` }} />}{marks.map(([l, v, c]) => <span key={l} className={c} style={{ left: `${x(v)}%` }} title={`${l} ${num(v, 2)}`} />)}</div>
            <dl>{marks.map(([l, v, c]) => <div key={l}><dt><em className={c} />{l}</dt><dd className="jx-n">{num(v, 2)}</dd></div>)}</dl>
        </div>
    );
}

const EXIT_WHY = { target: "Hit target", stop: "Stopped out", trailing_stop: "Trailing stop", time_exit: "Time exit", signal_exit: "Signal exit", discretionary: "Discretionary", other: "Other" };
function TradeDrawer({ t, ready, onClose, onEdit, onDelete, onOpenStock }) {
    const facts = [["Quantity", num(t.buy_qty)], ["Bought", `${niceDate(t.entry_date)} at ${num(t.buy_price, 2)}`], ["Invested", money(t.buyAmt)],
        t.open ? ["Last close", t.ltp != null ? num(t.ltp, 2) : "No price"] : ["Sold", `${niceDate(t.exit_date)} at ${num(t.sell_price, 2)}`], t.open ? null : ["Proceeds", money(t.sellAmt)], ["Held", plural(t.held ?? 0, "day")],
        ["Result in R", t.r != null ? `${pct(t.r).replace("%", "")}R` : ready ? "Set a stop to see R" : DASH], t.risk ? ["Risk at stop", money(t.risk)] : null].filter(Boolean);
    const stars = (n) => (n ? `${n} of 5` : DASH);
    return (
        <Overlay side title={t.ticker} sub={t.open ? "Open position" : `Closed ${niceDate(t.exit_date)}`} onClose={onClose}
            foot={<><Btn icon="del" danger onClick={() => { onClose(); onDelete(t.id); }}>Delete</Btn><span style={{ flex: 1 }} />{onOpenStock && <Btn onClick={() => { onClose(); onOpenStock(t.ticker); }}>Stock page</Btn>}<Btn icon="edit" primary onClick={() => { onClose(); onEdit(t.src); }}>{t.open ? "Edit or sell" : "Edit"}</Btn></>}>
            <div className="jx-big"><Val v={t.result}>{t.result != null ? signed(t.result) : "Not priced"}</Val><span>{t.ret != null ? pct(t.ret) : ""} {t.open ? "unrealised" : "realised"}</span></div>
            <Ladder t={t} />
            <dl className="jx-facts">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd className="jx-n">{v}</dd></div>)}</dl>
            {ready && <>
                <h3>Plan</h3>
                <dl className="jx-facts"><div><dt>Setup</dt><dd>{t.setup || "Not tagged"}</dd></div><div><dt>Conviction</dt><dd>{stars(t.e?.conviction)}</dd></div></dl>
                <p className="jx-prose">{t.e?.entry_reason || "No entry reason written."}</p>
                {!t.open && <><h3>Review</h3>
                    <dl className="jx-facts"><div><dt>Exit reason</dt><dd>{EXIT_WHY[t.e?.exit_reason] || DASH}</dd></div><div><dt>Execution</dt><dd>{stars(t.e?.execution_rating)}</dd></div></dl>
                    {t.mistakes.length > 0 && <p className="jx-chips">{t.mistakes.map(m => <span key={m} className="jx-tag loss">{m}</span>)}</p>}
                    <p className="jx-prose">{t.e?.review_notes || "Not reviewed yet."}</p></>}
            </>}
        </Overlay>
    );
}

// ── Dashboard ───────────────────────────────────────────────────────────────
function attention(rows, ready) {
    const open = rows.filter(t => t.open), today = todayISO();
    const bad = rows.filter(t => (!t.open && (!Number(t.sell_price) || Number(t.sell_qty) !== Number(t.buy_qty) || t.days < 0)) || day10(t.entry_date) > today);
    const list = [
        ready && { k: "stop", c: "neg", l: "At or below the planned stop", rows: open.filter(t => t.stop && t.ltp != null && t.ltp <= t.stop), v: t => `Stop ${num(t.stop, 2)}, last ${num(t.ltp, 2)}` },
        ready && { k: "target", c: "pos", l: "At or above the planned target", rows: open.filter(t => t.target && t.ltp != null && t.ltp >= t.target), v: t => `Target ${num(t.target, 2)}, last ${num(t.ltp, 2)}` },
        ready && { k: "nostop", c: "warn", l: "Open without a planned stop", rows: open.filter(t => !t.stop), v: t => `${money(t.buyAmt)} invested` },
        { k: "lt", c: "info", l: "In profit and turning long term within 45 days", rows: open.filter(t => t.unreal > 0 && t.held <= 365 && t.held >= 321), v: t => `From ${niceDate(addDays(t.entry_date, 366))}` },
        ready && { k: "review", c: "info", l: "Closed in the last 90 days, not reviewed", rows: rows.filter(t => !t.open && !t.reviewed && daysBetween(t.exit_date, today) <= 90), v: t => signed(t.pnl) },
        { k: "data", c: "warn", l: "Entries that look incomplete", rows: bad, v: t => (day10(t.entry_date) > today ? "Entry date is in the future" : t.days < 0 ? "Exit is before entry" : !Number(t.sell_price) ? "No sell price" : `Bought ${num(t.buy_qty)}, sold ${num(t.sell_qty)}`) },
    ];
    return list.filter(x => x && x.rows.length);
}

function Attention({ rows, ready, onEdit }) {
    const items = useMemo(() => attention(rows, ready), [rows, ready]);
    const [open, setOpen] = useState(null);
    return (
        <Panel title="Needs attention" sub="Checked against your plans and the last close." flush>
            {!items.length ? <Empty icon="check" title="All clear" text="No stops hit, nothing left to review and no incomplete entries." /> :
                <div className="jx-att">{items.map(x => (
                    <div key={x.k}>
                        <button type="button" aria-expanded={open === x.k} onClick={() => setOpen(open === x.k ? null : x.k)}><em className={x.c} /><span>{x.l}</span><b className="jx-n">{x.rows.length}</b><i className={open === x.k ? "open" : ""}><Icon n="chev" s={14} /></i></button>
                        {open === x.k && <ul>{x.rows.slice(0, 25).map(t => <li key={t.id}><button type="button" onClick={() => onEdit(t.src)}><b>{t.ticker}</b><span className="jx-n">{x.v(t)}</span></button></li>)}{x.rows.length > 25 && <li className="more">and {x.rows.length - 25} more in the Trade Journal</li>}</ul>}
                    </div>))}</div>}
        </Panel>
    );
}

function Recent({ rows, onOpen }) {
    const list = useMemo(() => rows.flatMap(t => [{ t, d: day10(t.entry_date), buy: true }, ...(t.open ? [] : [{ t, d: day10(t.exit_date) }])]).sort((a, b) => b.d.localeCompare(a.d) || b.t.id - a.t.id).slice(0, 7), [rows]);
    return (
        <Panel title="Recent activity" sub="Latest buys and sells." flush>
            {!list.length ? <Empty icon="trades" title="No trades yet" text="Your buys and sells will be listed here." /> :
                <ul className="jx-feed">{list.map(({ t, d, buy }) => <li key={`${t.id}${buy ? "b" : "s"}`}><button type="button" onClick={() => onOpen(t)}><em className={buy ? "buy" : "sell"}>{buy ? "Buy" : "Sell"}</em><span><b>{t.ticker}</b><small className="jx-n">{num(buy ? t.buy_qty : t.sell_qty)} at {num(buy ? t.buy_price : t.sell_price, 2)}</small></span><span className="r">{buy ? <b className="jx-n">{money(t.buyAmt)}</b> : <Val v={t.pnl}><b>{signed(t.pnl)}</b></Val>}<small>{niceDate(d)}</small></span></button></li>)}</ul>}
        </Panel>
    );
}

function Holdings({ pf, rows, onOpen, phone }) {
    const [sort, setSort] = useState({ k: "weight", d: -1 });
    const [open, setOpen] = useState(null);
    const list = useMemo(() => sortBy(pf.list, sort), [pf.list, sort]);
    const risk = useMemo(() => { const o = rows.filter(t => t.open); const set = o.filter(t => t.risk); return { set: set.length, all: o.length, v: sum(set, t => t.risk) }; }, [rows]);
    const top = [...pf.list].sort((a, b) => b.weight - a.weight).slice(0, 6), rest = 100 - sum(top, h => h.weight);
    const lots = (h) => { const l = rows.filter(t => String(t.ticker || "").toUpperCase() === String(h.sym).toUpperCase()).sort((a, b) => Number(b.open) - Number(a.open) || day10(b.entry_date).localeCompare(day10(a.entry_date))); return <div className="jx-lots">{!l.length ? <p className="jx-quiet">No entries for this stock in your trade journal.</p> : l.map(t => <button type="button" key={t.id} onClick={() => onOpen(t)}><Status s={t.status} /><span className="jx-n">{num(t.buy_qty)} at {num(t.buy_price, 2)}</span><span className="jx-n">{niceDate(t.entry_date)}{t.open ? "" : ` to ${niceDate(t.exit_date)}`}</span><Val v={t.result}>{t.result != null ? signed(t.result) : DASH}</Val></button>)}</div>; };
    const flip = (h) => setOpen(open === h.sym ? null : h.sym);
    return (
        <Panel title="Open holdings" sub={`${plural(pf.list.length, "stock")}${pf.asOf ? `, closing prices of ${niceDate(pf.asOf)}` : ""}${pf.missing && pf.value != null ? `. ${plural(pf.missing, "stock")} without a price counted at cost` : ""}`} flush>
            {pf.error && <div className="jx-inline bad">{pf.error}</div>}
            {!pf.list.length ? <Empty icon="funds" title="No open positions" text="Log a buy in the Trade Journal and it will show here with its closing price." /> : <>
                <Strip className="inset" items={[
                    { label: "Market value", value: pf.value != null ? money(pf.value) : "Not priced", sub: `${money(pf.invested)} invested` },
                    { label: "Day's change", value: signed(pf.day), sub: pf.dayPct != null ? pct(pf.dayPct) : "Waiting for closing prices", tone: pn(pf.day) },
                    { label: "Unrealised P&L", value: signed(pf.unreal), sub: pf.unreal != null && pf.invested ? pct((pf.unreal / pf.invested) * 100) : "", tone: pn(pf.unreal) },
                    risk.set ? { label: "Lost if every stop is hit", value: money(risk.v), sub: `${risk.set} of ${plural(risk.all, "open trade")} ha${risk.set === 1 ? "s" : "ve"} a stop` } : { label: "Largest position", value: top[0].sym, sub: `${top[0].weight.toFixed(1)}% of holdings` },
                ]} />
                {pf.list.length > 1 && <div className="jx-alloc"><div>{top.map((h, i) => <i key={h.sym} className={`s${i}`} style={{ width: `${h.weight}%` }} title={`${h.sym} ${h.weight.toFixed(1)}%`} />)}{rest > 0.5 && <i className="s6" style={{ width: `${rest}%` }} title={`Others ${rest.toFixed(1)}%`} />}</div><p>{top.map((h, i) => <span key={h.sym}><em className={`s${i}`} />{h.sym} <b className="jx-n">{h.weight.toFixed(1)}%</b></span>)}{rest > 0.5 && <span><em className="s6" />Others <b className="jx-n">{rest.toFixed(1)}%</b></span>}</p></div>}
                {phone ? <div className="jx-cards">{list.map(h => <div key={h.sym} className="jx-card"><button type="button" aria-expanded={open === h.sym} onClick={() => flip(h)}><span><b>{h.sym}</b><small className="jx-n">{num(h.qty)} at {num(h.avg, 2)}</small></span><span className="r"><b className="jx-n">{money(h.value ?? h.invested)}</b><Val v={h.pnl}>{h.pnl != null ? `${signed(h.pnl)} (${pct(h.ret, 1)})` : "Not priced"}</Val></span></button>{open === h.sym && lots(h)}</div>)}</div> :
                    <div className="jx-scroll"><table className="jx-table"><thead><tr><Th k="sym" left {...{ sort, setSort }}>Stock</Th><Th k="price" {...{ sort, setSort }}>Close</Th><Th k="dayPct" {...{ sort, setSort }}>Day</Th><Th k="qty" {...{ sort, setSort }}>Qty</Th><Th k="avg" {...{ sort, setSort }}>Avg cost</Th><Th k="invested" {...{ sort, setSort }}>Invested</Th><Th k="value" {...{ sort, setSort }}>Value</Th><Th k="pnl" {...{ sort, setSort }}>Unrealised</Th><Th k="ret" {...{ sort, setSort }}>Return</Th><Th k="weight" {...{ sort, setSort }}>Weight</Th></tr></thead>
                        <tbody>{list.map(h => <Fragment key={h.sym}><tr className="click" onClick={() => flip(h)}><td><button type="button" className="jx-link" aria-expanded={open === h.sym}><i className={open === h.sym ? "open" : ""}><Icon n="chev" s={13} /></i><span><b>{h.sym}</b>{h.name !== h.sym && <small>{h.name}</small>}</span></button></td><td className="r">{num(h.price, 2)}</td><td className="r"><Val v={h.dayPct}>{pct(h.dayPct)}</Val></td><td className="r">{num(h.qty)}</td><td className="r">{num(h.avg, 2)}</td><td className="r">{num(h.invested)}</td><td className="r"><b>{num(h.value)}</b></td><td className="r"><Val v={h.pnl}><b>{signed(h.pnl)}</b></Val></td><td className="r"><Val v={h.ret}>{pct(h.ret)}</Val></td><td className="r">{h.weight.toFixed(1)}%</td></tr>{open === h.sym && <tr className="sub"><td colSpan={10}>{lots(h)}</td></tr>}</Fragment>)}</tbody>
                    </table></div>}
            </>}
        </Panel>
    );
}

const RANGES = [["3M", "3M"], ["6M", "6M"], ["FY", "FY"], ["1Y", "1Y"], ["ALL", "All"]];
function Dashboard({ T, ctx }) {
    const { rows, pf, session, isDemo, getToken, ready, phone, setDrawer, onAdd, onEdit, go } = ctx;
    const fut = useFutData({ session, isDemo, getToken });
    const [book, setBook] = useSaved("tv_dash_tab", "cash", ["cash", "futures"]);
    const [range, setRange] = useSaved("te_jnl_range", "ALL", RANGES.map(r => r[0]));
    const closed = useMemo(() => rows.filter(t => !t.open), [rows]);
    const s = useMemo(() => statsOf(closed), [closed]);
    const full = useMemo(() => equityOf(closed), [closed]);
    const today = todayISO(), fy = fyOf(today);
    const from = range === "3M" ? shiftMonths(today, -3) : range === "6M" ? shiftMonths(today, -6) : range === "1Y" ? shiftMonths(today, -12) : range === "FY" ? fyStart(fy) : "";
    const view = useMemo(() => (from ? equityOf(closed.filter(t => day10(t.exit_date) >= from)) : full), [closed, from, full]);
    const viewNet = view.pts.length ? view.pts[view.pts.length - 1].cum : 0;
    const f = fut.summary, futPriced = f.hasPrices, unreal = pf.unreal;
    const total = s.net + (unreal || 0) + (f.combined || 0);
    const fyNet = sum(closed.filter(t => t.fy === fy), t => t.pnl);
    const byStock = useMemo(() => { const m = {}; closed.forEach(t => { const g = m[t.ticker] || (m[t.ticker] = { l: t.ticker, v: 0, n: 0 }); g.v += t.pnl; g.n += 1; }); return Object.values(m).sort((a, b) => Math.abs(b.v) - Math.abs(a.v)).slice(0, 8).sort((a, b) => b.v - a.v).map(g => ({ ...g, sub: plural(g.n, "trade") })); }, [closed]);
    if (!rows.length && !fut.rows.length) return (
        <div className="jx"><Head title="My Trading Edge" sub="Performance, positions and discipline in one place." />
            <Panel><Empty icon="trades" title="Start your journal" text="Add your first trade, or import your history as a CSV from the Trade Journal."><Btn primary icon="plus" onClick={onAdd}>Add trade</Btn><Btn icon="up" onClick={() => go("trades")}>Import history</Btn></Empty></Panel></div>
    );
    return (
        <div className="jx">
            <Head title="My Trading Edge" sub={isDemo ? "Demo data. Sign up to keep your own trades." : "Cash and futures, realised and open."}>
                <Btn icon="refresh" onClick={() => { pf.load(); fut.refreshPrices(); }} disabled={pf.loading || isDemo}>{pf.loading ? "Refreshing" : "Refresh prices"}</Btn><Btn primary icon="plus" onClick={onAdd}>Add trade</Btn>
            </Head>
            <section className="jx-panel jx-lead">
                <div className="jx-lead-l">
                    <span>Total profit and loss</span>
                    <strong className={`jx-n${tone(total)}`}>{signed(total)}</strong>
                    <dl>
                        <div><dt>Cash, realised</dt><dd><Val v={s.net}>{signed(s.net)}</Val></dd></div>
                        <div><dt>Cash, open</dt><dd><Val v={unreal}>{unreal != null ? signed(unreal) : "Not priced"}</Val></dd></div>
                        {fut.rows.length > 0 && <><div><dt>Futures, realised</dt><dd><Val v={f.realized}>{signed(f.realized)}</Val></dd></div><div><dt>Futures, open</dt><dd><Val v={futPriced ? f.unreal : null}>{futPriced ? signed(f.unreal) : f.openCount ? "Not priced" : DASH}</Val></dd></div></>}
                        <div className="t"><dt>Cash realised, FY {fy}</dt><dd><Val v={fyNet}>{signed(fyNet)}</Val></dd></div>
                    </dl>
                </div>
                <div className="jx-lead-r">
                    <header><div><h2>Realised equity curve</h2><p>Cash trades by exit date: <Val v={viewNet}><b>{signed(viewNet)}</b></Val> from {plural(sum(view.pts, p => p.n), "trade")}</p></div><Seg label="Period" options={RANGES} value={range} onChange={setRange} /></header>
                    <AnEquityChart pts={view.pts} T={T} />
                </div>
            </section>
            <Seg label="Market" options={[["cash", "Cash", rows.length], ["futures", "Futures", fut.rows.length]]} value={book} onChange={setBook} />
            {book === "futures" ? <FutDashboardSection T={T} fut={fut} phone={phone} onOpenJournal={() => go("fut-trades")} /> : <>
                <Strip items={[
                    { label: "Win rate", value: `${s.winRate.toFixed(1)}%`, sub: `${num(s.wins.length)} wins, ${num(s.losses.length)} losses` },
                    { label: "Average win vs loss", value: s.payoff != null ? `${s.payoff.toFixed(2)}x` : DASH, sub: `${anCompact(s.avgWin)} vs ${anCompact(s.avgLoss)}` },
                    { label: "Profit factor", value: s.pf != null ? s.pf.toFixed(2) : DASH, sub: "Gross profit / gross loss" },
                    { label: "Average per trade", value: signed(s.exp), sub: s.avgR != null ? `${s.avgR.toFixed(2).replace("-", MINUS)}R over ${plural(s.rN, "trade")}` : "Expectancy", tone: pn(s.exp) },
                    { label: "Gain / loss per trade", value: `${pct(s.gainPct, 1)} / ${pct(s.lossPct, 1)}`, sub: `Held ${s.holdWin.toFixed(0)} and ${s.holdLoss.toFixed(0)} days` },
                    { label: "Deepest drawdown", value: anCompact(full.maxDD), sub: full.curDD < 0 ? `Now ${anCompact(-full.curDD)} below peak` : "At its peak now", tone: full.maxDD < 0 ? "neg" : "" },
                ]} />
                <div className="jx-two"><Attention rows={rows} ready={ready} onEdit={onEdit} /><Recent rows={rows} onOpen={setDrawer} /></div>
                <Holdings {...{ pf, rows, phone }} onOpen={setDrawer} />
                {closed.length > 0 && <div className="jx-two"><PnlCalendar days={full.days} T={T} /><Panel title="Profit and loss by stock" sub="The eight stocks that moved your results most."><Bars rows={byStock} fmt={v => anCompact(v, true)} /></Panel></div>}
            </>}
        </div>
    );
}

// ── Trade Journal ───────────────────────────────────────────────────────────
const PAGE = 100;
function Trades({ ctx }) {
    const { rows, ready, ui, phone, setDrawer, onAdd, onEdit, onDelete, onImportTrade } = ctx;
    const [q, setQ] = useState(""), [status, setStatus] = useState("all"), [fy, setFy] = useState("all"), [setup, setSetup] = useState("all");
    const [view, setView] = useSaved("te_jnl_view", "list", ["list", "stock"]);
    const [sort, setSort] = useState({ k: "entry_date", d: -1 }), [gSort, setGSort] = useState({ k: "net", d: -1 });
    const [shown, setShown] = useState(PAGE), [importing, setImporting] = useState(false);
    const years = useMemo(() => [...new Set(rows.flatMap(t => [fyOf(t.entry_date), t.fy]).filter(Boolean))].sort().reverse(), [rows]);
    const setups = useMemo(() => [...new Set(rows.map(t => t.setup).filter(Boolean))].sort(), [rows]);
    const base = useMemo(() => { const s = q.trim().toUpperCase(); return rows.filter(t => (!s || String(t.ticker || "").toUpperCase().includes(s)) && (fy === "all" || (t.open ? fyOf(t.entry_date) === fy : t.fy === fy)) && (setup === "all" || (setup === "none" ? !t.setup : t.setup === setup))); }, [rows, q, fy, setup]);
    const is = (t, f) => f === "all" || (f === "closed" ? !t.open : t.status === f);
    const count = (f) => num(base.filter(t => is(t, f)).length);
    const list = useMemo(() => sortBy(base.filter(t => is(t, status)), sort), [base, status, sort]);
    useEffect(() => setShown(PAGE), [q, status, fy, setup, sort, view]);
    const closed = list.filter(t => !t.open), open = list.filter(t => t.open), s = statsOf(closed), unreal = open.some(t => t.unreal != null) ? sum(open, t => t.unreal) : null;
    const groups = useMemo(() => { const m = {}; list.forEach(t => { const g = m[t.ticker] || (m[t.ticker] = { sym: t.ticker, n: 0, open: 0, wins: 0, done: 0, net: 0, unreal: null, invested: 0, last: "" }); g.n += 1; g.invested += t.buyAmt; if (t.open) { g.open += 1; if (t.unreal != null) g.unreal = (g.unreal || 0) + t.unreal; } else { g.done += 1; g.net += t.pnl; if (t.pnl > 0) g.wins += 1; } const d = day10(t.exit_date || t.entry_date); if (d > g.last) g.last = d; }); return sortBy(Object.values(m).map(g => ({ ...g, win: g.done ? (g.wins / g.done) * 100 : null })), gSort); }, [list, gSort]);
    const exportCSV = () => saveFile(`trades_${status}_${todayISO()}.csv`, [["Ticker", "Entry Date", "Buy Qty", "Buy Price", "Buy Amount", "Exit Date", "Sell Qty", "Sell Price", "Sell Amount", "P&L", "Days", "Status", "Return %", "Setup", "Planned Stop", "Planned Target", "R", "Mistakes"],
        ...list.map(t => [t.ticker, day10(t.entry_date), Number(t.buy_qty), Number(t.buy_price), +t.buyAmt.toFixed(2), day10(t.exit_date), t.sell_qty || "", t.sell_price || "", t.open ? "" : +t.sellAmt.toFixed(2), t.open ? "" : +t.pnl.toFixed(2), t.days ?? "", STATUS[t.status], t.open || t.ret == null ? "" : +t.ret.toFixed(2), t.setup || "", t.stop || "", t.target || "", t.open || t.r == null ? "" : +t.r.toFixed(2), t.mistakes.join("; ")])]);
    const clear = () => { setQ(""); setStatus("all"); setFy("all"); setSetup("all"); };
    const S = { sort, setSort }, G = { sort: gSort, setSort: setGSort };
    const cols = ready ? 13 : 12;
    return (
        <div className="jx">
            <Head title="Trade Journal" sub="Every cash-market buy and sell, with the plan behind it."><Btn icon="up" onClick={() => setImporting(true)}>Import CSV</Btn><Btn icon="down" onClick={exportCSV} disabled={!list.length}>Export CSV</Btn><Btn primary icon="plus" onClick={onAdd}>Add trade</Btn></Head>
            <Strip items={[
                { label: "Realised P&L", value: signed(s.net), sub: plural(closed.length, "closed trade"), tone: pn(s.net) },
                { label: "Open P&L", value: open.length ? (unreal != null ? signed(unreal) : "Not priced") : DASH, sub: `${plural(open.length, "open trade")}, ${anCompact(sum(open, t => t.buyAmt))} at cost`, tone: pn(unreal) },
                { label: "Win rate", value: closed.length ? `${s.winRate.toFixed(1)}%` : DASH, sub: `${num(s.wins.length)} wins, ${num(s.losses.length)} losses` },
                { label: "Average per trade", value: closed.length ? signed(s.exp) : DASH, sub: s.avgR != null ? `${s.avgR.toFixed(2).replace("-", MINUS)}R where a stop was set` : "Realised, per closed trade", tone: pn(s.exp) },
            ]} />
            {importing && <ui.CSVImportModal T={ctx.T} onClose={() => setImporting(false)} onImport={onImportTrade} />}
            <div className="jx-tools">
                <label className="jx-search"><Icon n="search" s={15} /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Search stock" aria-label="Search stock" />{q && <button type="button" onClick={() => setQ("")} aria-label="Clear search"><Icon n="x" s={13} /></button>}</label>
                <Seg label="Status" value={status} onChange={setStatus} options={[["all", "All", count("all")], ["open", "Open", count("open")], ["closed", "Closed", count("closed")], ["win", "Wins", count("win")], ["loss", "Losses", count("loss")]]} />
                <Pick label="Year" value={fy} onChange={setFy} options={[["all", "All years"], ...years.map(y => [y, `FY ${y}`])]} />
                {ready && setups.length > 0 && <Pick label="Setup" value={setup} onChange={setSetup} options={[["all", "All setups"], ...setups.map(x => [x, x]), ["none", "Untagged"]]} />}
                <span className="sp" /><Seg label="View" value={view} onChange={setView} options={[["list", "Trades"], ["stock", "By stock"]]} />
            </div>
            {!list.length ? <Panel>{rows.length ? <Empty icon="search" title="Nothing matches" text="No trades fit these filters."><Btn onClick={clear}>Clear filters</Btn></Empty> : <Empty icon="trades" title="No trades yet" text="Add your first trade, or import your history from a CSV."><Btn primary icon="plus" onClick={onAdd}>Add trade</Btn><Btn icon="up" onClick={() => setImporting(true)}>Import CSV</Btn></Empty>}</Panel>
                : view === "stock" ? <Panel flush><div className="jx-scroll"><table className="jx-table"><thead><tr><Th k="sym" left {...G}>Stock</Th><Th k="n" {...G}>Trades</Th><Th k="open" {...G}>Open</Th><Th k="win" {...G}>Win rate</Th><Th k="invested" {...G}>Bought</Th><Th k="net" {...G}>Realised P&L</Th><Th k="unreal" {...G}>Open P&L</Th><Th k="last" {...G}>Last activity</Th></tr></thead>
                    <tbody>{groups.map(g => <tr key={g.sym} className="click" onClick={() => { setQ(g.sym); setView("list"); }}><td><button type="button" className="jx-link"><b>{g.sym}</b></button></td><td className="r">{num(g.n)}</td><td className="r">{g.open || DASH}</td><td className="r">{g.win != null ? `${g.win.toFixed(0)}%` : DASH}</td><td className="r">{num(g.invested)}</td><td className="r"><Val v={g.done ? g.net : null}><b>{g.done ? signed(g.net) : DASH}</b></Val></td><td className="r"><Val v={g.unreal}>{signed(g.unreal)}</Val></td><td className="r">{niceDate(g.last)}</td></tr>)}</tbody></table></div></Panel>
                    : phone ? <div className="jx-panel jx-cards">{list.slice(0, shown).map(t => <div key={t.id} className="jx-card"><button type="button" onClick={() => setDrawer(t)}><span><b>{t.ticker}</b><small>{niceDate(t.entry_date)}{t.open ? "" : ` to ${niceDate(t.exit_date)}`}</small><small className="jx-n">{num(t.buy_qty)} at {num(t.buy_price, 2)}{t.setup ? ` · ${t.setup}` : ""}</small></span><span className="r"><Val v={t.result}><b>{t.result != null ? signed(t.result) : money(t.buyAmt)}</b></Val><Val v={t.ret}>{pct(t.ret, 1)}</Val><Status s={t.status} /></span></button></div>)}</div>
                        : <Panel flush><div className="jx-scroll tall"><table className="jx-table"><thead><tr><Th k="ticker" left {...S}>Stock</Th><Th k="entry_date" left {...S}>Entry</Th><Th k="exit_date" left {...S}>Exit</Th><Th k="held" {...S}>Days</Th><Th k="buy_qty" {...S}>Qty</Th><Th k="buy_price" {...S}>Buy</Th><Th k="sell_price" {...S}>Sell / close</Th><Th k="buyAmt" {...S}>Invested</Th><Th k="result" {...S}>P&L</Th><Th k="ret" {...S}>Return</Th>{ready && <Th k="r" {...S}>R</Th>}<Th k="status" left {...S}>Status</Th><th aria-label="Actions" /></tr></thead>
                            <tbody>{list.slice(0, shown).map(t => <tr key={t.id} className="click" onClick={() => setDrawer(t)}>
                                <td><button type="button" className="jx-link"><span><b>{t.ticker}</b>{t.setup && <small>{t.setup}</small>}</span></button></td><td>{niceDate(t.entry_date)}</td><td>{t.open ? DASH : niceDate(t.exit_date)}</td><td className="r">{num(t.held)}</td><td className="r">{num(t.buy_qty)}{!t.open && Number(t.sell_qty) !== Number(t.buy_qty) && <small>sold {num(t.sell_qty)}</small>}</td><td className="r">{num(t.buy_price, 2)}</td><td className="r">{t.open ? <span className="jx-soft">{num(t.ltp, 2)}</span> : num(t.sell_price, 2)}</td><td className="r">{num(t.buyAmt)}</td>
                                <td className="r"><Val v={t.result}><b>{t.result != null ? signed(t.result) : DASH}</b></Val></td><td className="r"><Val v={t.ret}>{pct(t.ret)}</Val></td>{ready && <td className="r">{t.r != null ? `${t.r > 0 ? "+" : t.r < 0 ? MINUS : ""}${Math.abs(t.r).toFixed(1)}` : DASH}</td>}<td><Status s={t.status} /></td>
                                <td className="r" onClick={e => e.stopPropagation()}><span className="jx-acts"><IconBtn icon="edit" label={`Edit ${t.ticker}`} onClick={() => onEdit(t.src)} /><IconBtn icon="del" danger label={`Delete ${t.ticker}`} onClick={() => onDelete(t.id)} /></span></td></tr>)}</tbody>
                            <tfoot><tr><td colSpan={7}>{plural(list.length, "trade")}</td><td className="r">{num(sum(list, t => t.buyAmt))}</td><td className="r" colSpan={cols - 8}><span className="jx-foot">Realised <Val v={s.net}>{signed(s.net)}</Val>{unreal != null && <> Open <Val v={unreal}>{signed(unreal)}</Val></>}</span></td></tr></tfoot></table></div></Panel>}
            {view === "list" && list.length > shown && <div className="jx-more"><Btn onClick={() => setShown(n => n + PAGE)}>Show {Math.min(PAGE, list.length - shown)} more</Btn><span>{num(shown)} of {num(list.length)}</span></div>}
        </div>
    );
}

// ── Analytics ───────────────────────────────────────────────────────────────
function tagStats(closed) {
    const setups = {}, mistakes = {}; const withM = [], clean = [];
    const add = (m, k, t) => { const g = m[k] || (m[k] = { k, n: 0, wins: 0, net: 0, lost: 0, r: 0, rn: 0 }); g.n += 1; g.net += t.pnl; if (t.pnl > 0) g.wins += 1; else g.lost += t.pnl; if (t.r != null) { g.r += t.r; g.rn += 1; } };
    closed.forEach(t => { add(setups, t.setup || "", t); t.mistakes.forEach(m => add(mistakes, m, t)); if (t.mistakes.length) withM.push(t); else if (t.reviewed) clean.push(t); });
    return { setups: Object.values(setups).sort((a, b) => (a.k === "") - (b.k === "") || b.net - a.net), mistakes: Object.values(mistakes).sort((a, b) => a.net - b.net), withM, clean };
}
// Plain-language findings, only where there are enough trades behind them.
function findings(closed, s, hold) {
    const out = [];
    const wins = [...s.wins].sort((a, b) => b.pnl - a.pnl), five = sum(wins.slice(0, 5), t => t.pnl);
    if (wins.length >= 10) out.push({ c: s.net > 0 && s.net - five < 0 ? "warn" : "info", h: `Your five biggest wins are ${Math.round((five / s.gp) * 100)}% of gross profit`, p: `Without them the net result would be ${signed(s.net - five)}.` });
    const big = s.losses.filter(t => -t.pnl > 2 * s.avgLoss);
    if (s.losses.length >= 10 && big.length) out.push({ c: "warn", h: `${plural(big.length, "loss", "losses")} ran past twice your average`, p: `Holding ${big.length === 1 ? "it" : "each"} to the average loss of ${money(s.avgLoss)} would have saved ${money(sum(big, t => -t.pnl - s.avgLoss))}.` });
    const b = hold.filter(x => x.n >= 5).sort((x, y) => y.avg - x.avg);
    if (b.length >= 2) out.push({ c: b[0].avg > 0 ? "pos" : "info", h: `Trades held ${b[0].l.toLowerCase()} pay best`, p: `${signed(b[0].avg)} per trade, against ${signed(b[b.length - 1].avg)} for ${b[b.length - 1].l.toLowerCase()}.` });
    if (s.payoff != null && s.n >= 20) { const need = 100 / (1 + s.payoff), ok = s.winRate >= need; out.push({ c: ok ? "pos" : "neg", h: `You need to win ${need.toFixed(0)}% of trades to break even`, p: `You win ${s.winRate.toFixed(0)}%, with average wins ${s.payoff.toFixed(2)} times average losses.` }); }
    return out;
}

function Analytics({ T, ctx }) {
    const { rows, ready, setDrawer, go } = ctx;
    const [period, setPeriod] = useState("all"), [basis, setBasis] = useState("exit");
    const every = useMemo(() => rows.filter(t => !t.open), [rows]);
    const years = useMemo(() => [...new Set(every.map(t => t.fy))].sort().reverse(), [every]);
    const closed = useMemo(() => { if (period === "all") return every; if (period === "12m") { const f = shiftMonths(todayISO(), -12); return every.filter(t => day10(t.exit_date) >= f); } return every.filter(t => t.fy === period); }, [every, period]);
    const s = useMemo(() => statsOf(closed), [closed]);
    const eq = useMemo(() => equityOf(closed), [closed]);
    const months = useMemo(() => monthsOf(closed, basis), [closed, basis]);
    const exitMonths = useMemo(() => monthsOf(closed), [closed]);
    const tags = useMemo(() => tagStats(closed), [closed]);
    const hold = useMemo(() => AN_HOLD_BUCKETS.map(b => { const r = closed.filter(t => t.days > b.lo && t.days <= b.hi), net = sum(r, t => t.pnl); return { l: b.l, n: r.length, net, win: r.length ? (r.filter(t => t.pnl > 0).length / r.length) * 100 : null, avg: r.length ? net / r.length : 0 }; }), [closed]);
    const dist = useMemo(() => AN_DIST_BINS.map(b => ({ l: b.l, v: closed.filter(t => t.ret != null && t.ret >= b.lo && t.ret < b.hi).length, neg: b.hi <= 0 })), [closed]);
    const notes = useMemo(() => findings(closed, s, hold), [closed, s, hold]);
    const dMax = Math.max(1, ...dist.map(d => d.v)), green = exitMonths.filter(m => m.pnl > 0).length;
    const list = (r) => <ul className="jx-feed">{r.map(t => <li key={t.id}><button type="button" onClick={() => setDrawer(t)}><span><b>{t.ticker}</b><small>{niceDate(t.entry_date)} to {niceDate(t.exit_date)}, {plural(t.days, "day")}</small></span><span className="r"><Val v={t.pnl}><b>{signed(t.pnl)}</b></Val><small className="jx-n">{pct(t.ret, 1)}</small></span></button></li>)}</ul>;
    const head = <Head title="Analytics" sub="Where your results come from, on closed cash trades.">{every.length > 0 && <Pick label="Period" value={period} onChange={setPeriod} options={[["all", "All time"], ["12m", "Last 12 months"], ...years.map(y => [y, `FY ${y}`])]} />}</Head>;
    if (!closed.length) return <div className="jx">{head}<Panel><Empty icon="analytics" title={every.length ? "No closed trades in this period" : "No closed trades yet"} text={every.length ? "Pick a longer period." : "Record an exit and your statistics will appear here."}>{!every.length && <Btn onClick={() => go("trades")}>Open Trade Journal</Btn>}</Empty></Panel></div>;
    const wins = [...s.wins].sort((a, b) => b.pnl - a.pnl).slice(0, 5), losses = s.losses.filter(t => t.pnl < 0).sort((a, b) => a.pnl - b.pnl).slice(0, 5);
    const avg = (r) => (r.length ? sum(r, t => t.pnl) / r.length : null);
    return (
        <div className="jx">
            {head}
            <Strip className="quad" items={[
                { label: "Net realised P&L", value: signed(s.net), sub: plural(s.n, "closed trade"), tone: pn(s.net) },
                { label: "Win rate", value: `${s.winRate.toFixed(1)}%`, sub: `${num(s.wins.length)} wins, ${num(s.losses.length)} losses` },
                { label: "Profit factor", value: s.pf != null ? s.pf.toFixed(2) : DASH, sub: `${anCompact(s.gp)} won, ${anCompact(-s.gl)} lost` },
                { label: "Average per trade", value: signed(s.exp), sub: s.avgR != null ? `${s.avgR.toFixed(2).replace("-", MINUS)}R over ${plural(s.rN, "trade")}` : "Expectancy", tone: pn(s.exp) },
                { label: "Average win vs loss", value: s.payoff != null ? `${s.payoff.toFixed(2)}x` : DASH, sub: `${anCompact(s.avgWin)} vs ${anCompact(s.avgLoss)}` },
                { label: "Deepest drawdown", value: anCompact(eq.maxDD), sub: eq.maxDD < 0 ? `Profit is ${(s.net / -eq.maxDD).toFixed(1).replace("-", MINUS)}x this` : "No drawdown", tone: eq.maxDD < 0 ? "neg" : "" },
                { label: "Profitable months", value: `${Math.round((green / exitMonths.length) * 100)}%`, sub: `${green} of ${exitMonths.length}` },
                { label: "Longest runs", value: `${eq.wS} / ${eq.lS}`, sub: "Wins and losses in a row" },
            ]} />
            {notes.length > 0 && <section className="jx-finds" aria-label="What stands out">{notes.map(n => <div key={n.h}><em className={n.c} /><b>{n.h}</b><p>{n.p}</p></div>)}</section>}
            <Panel title="Equity curve" sub="Cumulative realised P&L by exit date, with the fall from each peak below it."><AnEquityChart pts={eq.pts} T={T} /></Panel>
            <Panel title="Monthly P&L" sub={`By month of ${basis}. The dashed line is the monthly average.`} right={<Seg label="Month basis" options={[["exit", "Exit"], ["entry", "Entry"]]} value={basis} onChange={setBasis} />}><AnMonthlyChart months={months} T={T} /></Panel>
            <div className="jx-two"><PnlCalendar days={eq.days} T={T} />
                <Panel title="Holding period" sub="How results change with time in the trade." flush><div className="jx-scroll"><table className="jx-table"><thead><tr><th>Held</th><th className="r">Trades</th><th className="r">Win rate</th><th className="r">Per trade</th><th className="r">Net P&L</th></tr></thead><tbody>{hold.map(b => <tr key={b.l}><td><b>{b.l}</b></td><td className="r">{num(b.n)}</td><td className="r">{b.win != null ? `${b.win.toFixed(0)}%` : DASH}</td><td className="r"><Val v={b.n ? b.avg : null}>{b.n ? signed(b.avg) : DASH}</Val></td><td className="r"><Val v={b.n ? b.net : null}><b>{b.n ? signed(b.net) : DASH}</b></Val></td></tr>)}</tbody></table></div></Panel></div>
            <Panel title="Calendar months across years" sub="Stronger colour means a bigger result."><AnHeatmap months={exitMonths} T={T} /></Panel>
            {ready && <div className="jx-two">
                <Panel title="Setups" sub={`${closed.filter(t => t.setup).length} of ${plural(closed.length, "closed trade")} tagged.`} flush>{!closed.some(t => t.setup) ? <Empty icon="edit" title="No setups tagged" text="Choose a setup when you add or edit a trade to see which ones earn." /> : <div className="jx-scroll"><table className="jx-table"><thead><tr><th>Setup</th><th className="r">Trades</th><th className="r">Win rate</th><th className="r">Avg R</th><th className="r">Net P&L</th></tr></thead><tbody>{tags.setups.map(g => <tr key={g.k}><td>{g.k ? <b>{g.k}</b> : <span className="jx-soft">Untagged</span>}</td><td className="r">{num(g.n)}</td><td className="r">{((g.wins / g.n) * 100).toFixed(0)}%</td><td className="r">{g.rn ? (g.r / g.rn).toFixed(2).replace("-", MINUS) : DASH}</td><td className="r"><Val v={g.net}><b>{signed(g.net)}</b></Val></td></tr>)}</tbody></table></div>}</Panel>
                <Panel title="What mistakes cost" sub={tags.withM.length && tags.clean.length ? `${signed(avg(tags.withM))} per trade with a mistake, ${signed(avg(tags.clean))} without.` : "From the mistakes you tag when reviewing a trade."} flush>{!tags.mistakes.length ? <Empty icon="edit" title="No mistakes tagged" text="Tag them in the review step when you close a trade." /> : <div className="jx-scroll"><table className="jx-table"><thead><tr><th>Mistake</th><th className="r">Trades</th><th className="r">Lost</th><th className="r">Net P&L</th></tr></thead><tbody>{tags.mistakes.map(g => <tr key={g.k}><td><b>{g.k}</b></td><td className="r">{num(g.n)}</td><td className="r">{g.lost < 0 ? money(-g.lost) : DASH}</td><td className="r"><Val v={g.net}><b>{signed(g.net)}</b></Val></td></tr>)}</tbody></table></div>}</Panel>
            </div>}
            <Panel title="Return distribution" sub="Closed trades by return on the amount invested."><div className="jx-hist">{dist.map(d => <div key={d.l} title={`${d.l}: ${plural(d.v, "trade")}`}><b className="jx-n">{d.v || ""}</b><i className={d.neg ? "neg" : "pos"} style={{ height: `${(d.v / dMax) * 130}px` }} /><span>{d.l}</span></div>)}</div></Panel>
            <div className="jx-two"><Panel title="Biggest wins" flush>{wins.length ? list(wins) : <p className="jx-quiet pad">No winning trades in this period.</p>}</Panel><Panel title="Biggest losses" flush>{losses.length ? list(losses) : <p className="jx-quiet pad">No losing trades in this period.</p>}</Panel></div>
        </div>
    );
}

// ── Capital Gains ───────────────────────────────────────────────────────────
const KIND = { st: "Short term", lt: "Long term", intra: "Same day" };
function CapitalGains({ T, ctx }) {
    const { rows, session, isDemo, getToken, setDrawer } = ctx;
    const curFY = fyOf(todayISO());
    const [tab, setTab] = useSaved("tv_cg_tab", "cash", ["cash", "futures"]);
    const [fy, setFy] = useState(curFY);
    const fut = useFutData({ session, isDemo, getToken });
    const futRows = useMemo(() => calcFutFYRows(fut.stats.closed, fyOf, curFY), [fut.stats.closed, curFY]);
    const book = useMemo(() => taxBook(rows.filter(t => !t.open), curFY), [rows, curFY]);
    const y = book.find(b => b.fy === fy) || book[0], x = y.tax;
    const clock = useMemo(() => rows.filter(t => t.open && t.held <= 365).map(t => ({ ...t, from: addDays(t.entry_date, 366), left: 366 - t.held })).sort((a, b) => a.left - b.left), [rows]);
    const ltOpen = rows.filter(t => t.open && t.held > 365 && t.unreal != null), ltGain = sum(ltOpen.filter(t => t.unreal > 0), t => t.unreal), stLoss = sum(rows.filter(t => t.open && t.held <= 365 && t.unreal < 0), t => t.unreal);
    const all = (k) => sum(book, b => b[k].pnl);
    const save = () => saveFile(`capital_gains_FY${y.fy}.csv`, [["Ticker", "Type", "Buy date", "Sell date", "Days", "Quantity", "Buy value", "Sell value", "Gain"], ...[...y.rows].sort((a, b) => day10(a.exit_date).localeCompare(day10(b.exit_date))).map(t => [t.ticker, KIND[gainKind(t)], day10(t.entry_date), day10(t.exit_date), t.days, Number(t.sell_qty) || 0, +t.buyAmt.toFixed(2), +t.sellAmt.toFixed(2), +t.pnl.toFixed(2)])]);
    const futCur = futRows.find(r => r.fy === curFY) || { net: 0, turnover: 0, n: 0 };
    const seg = <Seg label="Market" value={tab} onChange={setTab} options={[["cash", "Cash"], ["futures", "Futures", fut.rows.length]]} />;
    if (tab === "futures") return (
        <div className="jx"><Head title="Capital Gains" sub="Futures results are business income, not capital gains." />{seg}
            <Strip items={[{ label: `Net P&L, FY ${curFY}`, value: signed(futCur.net), sub: plural(futCur.n, "closed trade"), tone: pn(futCur.net) }, { label: `Turnover, FY ${curFY}`, value: money(futCur.turnover), sub: "Sum of absolute P&L per closed contract" }, { label: "Net P&L, all years", value: signed(sum(futRows, r => r.net)), tone: pn(sum(futRows, r => r.net)) }]} />
            <FutTaxTable T={T} rows={futRows} curFY={curFY} /></div>
    );
    const kinds = [["st", "Held up to 365 days"], ["lt", "Held over 365 days"], ["intra", "Speculative business income"]];
    return (
        <div className="jx">
            <Head title="Capital Gains" sub="Realised cash gains by financial year, before brokerage and other charges."><Pick label="Year" value={y.fy} onChange={setFy} options={book.map(b => [b.fy, `FY ${b.fy}`])} /><Btn icon="down" onClick={save} disabled={!y.rows.length}>Export FY {y.fy}</Btn></Head>
            {seg}
            <Strip items={[
                { label: "Short-term gain", value: signed(y.st.pnl), sub: plural(y.st.n, "trade"), tone: pn(y.st.pnl) },
                { label: "Long-term gain", value: signed(y.lt.pnl), sub: plural(y.lt.n, "trade"), tone: pn(y.lt.pnl) },
                { label: "Same-day trades", value: signed(y.intra.pnl), sub: "Speculative, taxed at slab rate", tone: pn(y.intra.pnl) },
                { label: "Estimated capital gains tax", value: money(x.total), sub: "Including 4% cess, before surcharge" },
            ]} />
            <div className="jx-two">
                <Panel title={`How the FY ${y.fy} estimate is built`} sub="An estimate for planning, not a tax computation."><dl className="jx-calc">
                    <div><dt>Short-term tax{x.stTax ? "" : " (nothing taxable)"}<small>{y.fy === "2024-25" ? "15% on sales before 23 Jul 2024, 20% after" : y.fy > "2024-25" ? "20%" : "15%"}</small></dt><dd className="jx-n">{money(x.stTax)}</dd></div>
                    {x.crossed > 0 && <div><dt>Short-term loss set against long-term gains</dt><dd className="jx-n">{money(x.crossed)}</dd></div>}
                    <div><dt>Long-term gain after set-off</dt><dd className="jx-n">{money(x.ltNet)}</dd></div>
                    <div><dt>Exempt<small>{x.exemption ? `First ${money(x.exemption)} each year` : "Listed-equity long-term gains were exempt that year"}</small></dt><dd className="jx-n">{money(x.exemptUsed)}</dd></div>
                    <div><dt>Long-term tax<small>{!x.exemption ? "None" : y.fy === "2024-25" ? "10% on sales before 23 Jul 2024, 12.5% after" : y.fy > "2024-25" ? "12.5%" : "10%"}</small></dt><dd className="jx-n">{money(x.ltTax)}</dd></div>
                    <div><dt>Health and education cess<small>4%</small></dt><dd className="jx-n">{money(x.cess)}</dd></div>
                    <div className="t"><dt>Estimated tax</dt><dd className="jx-n">{money(x.total)}</dd></div>
                    {(x.stCarry > 0 || x.ltCarry > 0) && <div><dt>Loss left to carry forward<small>If the return is filed on time</small></dt><dd className="jx-n">{[x.stCarry > 0 && `${money(x.stCarry)} short term`, x.ltCarry > 0 && `${money(x.ltCarry)} long term`].filter(Boolean).join(", ")}</dd></div>}
                </dl><p className="jx-quiet">Leaves out losses brought forward from earlier years, surcharge, charges, 2018 grandfathering and same-day trades.</p></Panel>
                <Panel title="Gains by advance-tax period" sub="The five periods asked for in Schedule CG, by sell date." flush><div className="jx-scroll"><table className="jx-table"><thead><tr><th>Period</th><th className="r">Short term</th><th className="r">Long term</th><th className="r">Same day</th></tr></thead><tbody>{CG_PERIODS.map(([l], i) => <tr key={l}><td>{l}</td>{["st", "lt", "intra"].map(k => <td key={k} className="r"><Val v={y[k].periods[i]}>{y[k].periods[i] ? signed(y[k].periods[i]) : DASH}</Val></td>)}</tr>)}</tbody><tfoot><tr><td>FY {y.fy}</td>{["st", "lt", "intra"].map(k => <td key={k} className="r"><Val v={y[k].pnl}>{y[k].n ? signed(y[k].pnl) : DASH}</Val></td>)}</tr></tfoot></table></div></Panel>
            </div>
            <Panel title="Year by year" sub="Select a year to see its detail above." flush><div className="jx-scroll"><table className="jx-table two-head"><thead><tr><th rowSpan={2}>Year</th>{kinds.map(([k, l]) => <th key={k} colSpan={3} className="g">{KIND[k]}<small>{l}</small></th>)}<th rowSpan={2} className="r">Total</th><th rowSpan={2} className="r">Est. tax</th></tr><tr>{kinds.map(([k]) => <Fragment key={k}><th className="r gl">Buy</th><th className="r">Sell</th><th className="r">Gain</th></Fragment>)}</tr></thead>
                <tbody>{book.map(b => <tr key={b.fy} className={`click${b.fy === y.fy ? " on" : ""}`} onClick={() => setFy(b.fy)}><td><button type="button" className="jx-link" aria-pressed={b.fy === y.fy}><b>{b.fy}</b></button></td>{kinds.map(([k]) => <Fragment key={k}><td className="r gl">{b[k].n ? num(b[k].buy) : DASH}</td><td className="r">{b[k].n ? num(b[k].sell) : DASH}</td><td className="r"><Val v={b[k].pnl}>{b[k].n ? signed(b[k].pnl) : DASH}</Val></td></Fragment>)}<td className="r"><Val v={b.total}><b>{signed(b.total)}</b></Val></td><td className="r">{b.tax.total ? money(b.tax.total) : DASH}</td></tr>)}</tbody>
                <tfoot><tr><td>All years</td>{kinds.map(([k]) => <Fragment key={k}><td className="r gl">{num(sum(book, b => b[k].buy))}</td><td className="r">{num(sum(book, b => b[k].sell))}</td><td className="r"><Val v={all(k)}>{signed(all(k))}</Val></td></Fragment>)}<td className="r"><Val v={sum(book, b => b.total)}>{signed(sum(book, b => b.total))}</Val></td><td /></tr></tfoot></table></div></Panel>
            {rows.some(t => t.open) && <Panel title="Before you sell" sub="Open positions by the date they become long term." flush>
                <Strip className="inset" items={[{ label: `Exemption unused, FY ${curFY}`, value: money((book.find(b => b.fy === curFY)?.tax.exemption || 0) - (book.find(b => b.fy === curFY)?.tax.exemptUsed || 0)), sub: "Long-term gains you could still book tax-free" }, { label: "Open long-term gains", value: signed(ltGain), sub: plural(ltOpen.filter(t => t.unreal > 0).length, "position"), tone: pn(ltGain) }, { label: "Open short-term losses", value: signed(stLoss), sub: "Can be set against either kind of gain", tone: pn(stLoss) }]} />
                {clock.length > 0 && <div className="jx-scroll short"><table className="jx-table"><thead><tr><th>Stock</th><th>Bought</th><th>Long term from</th><th className="r">Days left</th><th className="r">Invested</th><th className="r">Open P&L</th></tr></thead><tbody>{clock.map(t => <tr key={t.id} className="click" onClick={() => setDrawer(t)}><td><button type="button" className="jx-link"><b>{t.ticker}</b></button></td><td>{niceDate(t.entry_date)}</td><td>{niceDate(t.from)}</td><td className="r">{t.left <= 45 ? <b>{num(t.left)}</b> : num(t.left)}</td><td className="r">{num(t.buyAmt)}</td><td className="r"><Val v={t.unreal}>{t.unreal != null ? signed(t.unreal) : DASH}</Val></td></tr>)}</tbody></table></div>}
            </Panel>}
        </div>
    );
}

// ── Funds & XIRR ────────────────────────────────────────────────────────────
const BROKERS = ["ZERODHA", "ICICI DIRECT", "GROWW", "UPSTOX", "HDFC SKY", "ANGEL ONE", "5PAISA", "KOTAK", "OTHER"];
const FLOW = { deposit: "Deposit", withdrawal: "Withdrawal", charge: "Charges and taxes" };
function FundForm({ item, brokers, onClose, onSave }) {
    const [f, setF] = useState(item ? { ...item, date: day10(item.date), amount: String(item.amount), note: item.note || "" } : { date: todayISO(), amount: "", type: "deposit", dp: brokers[0], note: "" });
    const [err, setErr] = useState("");
    const set = (k) => (e) => { setF({ ...f, [k]: e.target.value }); setErr(""); };
    const go = (e) => { e.preventDefault(); const a = Number(f.amount); if (!f.date || !(a > 0)) return setErr("Enter a date and an amount above zero."); onSave({ ...f, amount: a }, item || null); onClose(); };
    return (
        <Overlay title={item ? "Edit entry" : "Add funds entry"} onClose={onClose} foot={<><Btn onClick={onClose}>Cancel</Btn><Btn primary onClick={go}>{item ? "Save changes" : "Add entry"}</Btn></>}>
            <form className="jx-form" onSubmit={go}>
                <Seg label="Type" options={Object.entries(FLOW)} value={f.type} onChange={v => setF({ ...f, type: v })} />
                <Field label="Date"><input type="date" value={f.date} max={todayISO()} onChange={set("date")} /></Field>
                <Field label={"Amount (\u20B9)"}><input type="number" inputMode="decimal" min="0" step="any" value={f.amount} onChange={set("amount")} placeholder="50000" /></Field>
                <Field label="Broker"><select value={f.dp} onChange={set("dp")}>{[...new Set([f.dp, ...brokers].filter(Boolean))].map(b => <option key={b}>{b}</option>)}</select></Field>
                <Field label="Note (optional)"><input value={f.note} onChange={set("note")} placeholder="Monthly SIP" /></Field>
                {err && <p className="jx-err" role="alert">{err}</p>}<button type="submit" hidden />
            </form>
        </Overlay>
    );
}

// Shared row selection for the Funds and Dividends tables.
function useSelection(list, remove) {
    const [ids, setIds] = useState(() => new Set()), [busy, setBusy] = useState(false);
    const on = list.filter(r => ids.has(r.id)).map(r => r.id);
    const toggle = (id) => setIds(p => { const s = new Set(p); s.has(id) ? s.delete(id) : s.add(id); return s; });
    const box = <input type="checkbox" aria-label="Select all" checked={list.length > 0 && on.length === list.length} ref={el => { if (el) el.indeterminate = on.length > 0 && on.length < list.length; }} onChange={() => setIds(on.length === list.length ? new Set() : new Set(list.map(r => r.id)))} />;
    const bar = on.length > 0 && <div className="jx-bulk"><b>{on.length} selected</b><Btn danger icon="del" disabled={busy} onClick={async () => { if (!window.confirm(`Delete ${plural(on.length, "selected entry", "selected entries")}? This cannot be undone.`)) return; setBusy(true); try { await remove(on); setIds(new Set()); } finally { setBusy(false); } }}>{busy ? "Deleting" : "Delete"}</Btn><Btn onClick={() => setIds(new Set())}>Clear</Btn></div>;
    return { has: (id) => ids.has(id), toggle, box, bar };
}
const Switch = ({ on, onChange, children, disabled }) => <button type="button" role="switch" aria-checked={on} disabled={disabled} className="jx-switch" onClick={() => onChange(!on)}><i />{children}</button>;

function Funds({ T, ctx }) {
    const { rows, funds: rawFunds, dividends, pf, session, isDemo, getToken, onSaveFund, onDeleteFund, onBulkDeleteFunds, onImportFunds } = ctx;
    const fut = useFutData({ session, isDemo, getToken });
    const [form, setForm] = useState(null), [note, setNote] = useState(null), [dp, setDp] = useState("all");
    const [withDiv, setWithDiv] = useSaved("te_xirr_div", "0", ["0", "1"]), [withFut, setWithFut] = useSaved("te_xirr_fut", "0", ["0", "1"]);
    const funds = useMemo(() => rawFunds.map(f => ({ ...f, amount: Number(f.amount) || 0 })).sort((a, b) => day10(a.date).localeCompare(day10(b.date))), [rawFunds]);
    const of = (t) => sum(funds.filter(f => f.type === t), f => f.amount), dep = of("deposit"), wd = of("withdrawal"), ch = of("charge"), net = dep - wd - ch;
    const closed = rows.filter(t => !t.open), realised = sum(closed, t => t.pnl), futPnl = Number(fut.summary.combined) || 0;
    const useDiv = withDiv === "1" && dividends.length > 0, useFut = withFut === "1" && fut.rows.length > 0;
    const value = net + realised + (pf.unreal || 0), end = value + (useFut ? futPnl : 0), today = todayISO();
    const flows = (from) => [...funds.filter(f => f.type !== "charge" && day10(f.date) >= from).map(f => ({ date: day10(f.date), amount: f.type === "deposit" ? -f.amount : f.amount })), ...(useDiv ? dividends.filter(d => day10(d.date) >= from).map(d => ({ date: day10(d.date), amount: Number(d.amount) || 0 })) : [])];
    const all = funds.length && end > 0 ? xirr([...flows(""), { date: today, amount: end }]) : null;
    const start = funds.length ? day10(funds[0].date) : today;
    // Opening value of a window = capital in, plus profit already booked by then. Open positions at that
    // date are taken at cost because their price history is not in the journal.
    const windowed = (years) => {
        const from = shiftMonths(today, -12 * years);
        if (!funds.length || start > from || value <= 0) return null;
        const open = sum(funds.filter(f => day10(f.date) < from), f => (f.type === "deposit" ? f.amount : -f.amount)) + sum(closed.filter(t => day10(t.exit_date) < from), t => t.pnl);
        return open > 0 ? xirr([{ date: from, amount: -open }, ...flows(from), { date: today, amount: value }]) : null;
    };
    const w1 = windowed(1), w3 = windowed(3), w5 = windowed(5);
    const rate = (r) => (r == null ? DASH : pct(r * 100));
    const win = (l, r) => ({ label: l, value: rate(r), sub: r == null ? "Needs a longer history" : useFut ? "Yearly return, cash only" : "Yearly return", tone: pn(r) });
    const brokers = useMemo(() => { const m = {}; funds.forEach(f => { const b = m[f.dp] || (m[f.dp] = { dp: f.dp, deposit: 0, withdrawal: 0, charge: 0 }); b[f.type] = (b[f.type] || 0) + f.amount; }); return Object.values(m).map(b => ({ ...b, net: b.deposit - b.withdrawal - b.charge })).sort((a, b) => b.net - a.net); }, [funds]);
    const list = useMemo(() => { let bal = 0; return funds.filter(f => dp === "all" || f.dp === dp).map(f => { bal += f.type === "deposit" ? f.amount : -f.amount; return { ...f, bal }; }).reverse(); }, [funds, dp]);
    const sel = useSelection(list, onBulkDeleteFunds);
    const load = async (file) => {
        try { setNote({ text: await importCSV(file, ["date", "amount", "type", "dp"], o => { const date = csvDate(o.date), type = o.type.toLowerCase(), amount = csvAmount(o.amount); return !FLOW[type] ? `type "${o.type}" is not deposit, withdrawal or charge` : !date ? `date "${o.date}" not understood` : !o.dp ? "no broker" : !(amount > 0) ? `amount "${o.amount}" is not above zero` : { date, amount, type, dp: o.dp, note: o.note || "" }; }, onImportFunds) }); }
        catch (e) { setNote({ bad: true, text: `Import failed. ${e.message}` }); }
    };
    const known = [...new Set([...brokers.map(b => b.dp), ...BROKERS])];
    return (
        <div className="jx">
            <Head title="Funds & XIRR" sub="Money in, money out, and what it has really earned."><Btn onClick={() => saveFile("funds_template.csv", [["date", "amount", "type", "dp", "note"], ["2024-01-15", 50000, "deposit", "ZERODHA", "Initial capital"], ["2024-03-10", 10000, "withdrawal", "ZERODHA", "Partial withdrawal"], ["2024-03-31", 450, "charge", "ZERODHA", "STT and DP charges"]])}>Template</Btn><FileBtn onFile={load}>Import CSV</FileBtn><Btn primary icon="plus" onClick={() => setForm({})}>Add entry</Btn></Head>
            <Notice n={note} onClose={() => setNote(null)} />
            {!funds.length ? <Panel><Empty icon="funds" title="No funds entries yet" text="Add your deposits and withdrawals to see your true yearly return."><Btn primary icon="plus" onClick={() => setForm({})}>Add entry</Btn></Empty></Panel> : <>
                <section className="jx-panel jx-lead">
                    <div className="jx-lead-l"><span>Return per year since {niceDate(start)}</span><strong className={`jx-n${tone(all)}`}>{rate(all)}</strong>
                        <dl><div><dt>Account value</dt><dd className="jx-n">{money(end)}</dd></div><div><dt>Net invested</dt><dd className="jx-n">{money(net)}</dd></div><div><dt>Cash, realised</dt><dd><Val v={realised}>{signed(realised)}</Val></dd></div><div><dt>Cash, open</dt><dd><Val v={pf.unreal}>{pf.unreal != null ? signed(pf.unreal) : "Not priced"}</Val></dd></div>{useFut && <div><dt>Futures</dt><dd><Val v={futPnl}>{signed(futPnl)}</Val></dd></div>}{useDiv && <div><dt>Dividends paid out</dt><dd><Val v={1}>{signed(sum(dividends, d => d.amount))}</Val></dd></div>}</dl>
                        <div className="jx-switches"><Switch on={useDiv} disabled={!dividends.length} onChange={v => setWithDiv(v ? "1" : "0")}>Count dividends</Switch><Switch on={useFut} disabled={!fut.rows.length} onChange={v => setWithFut(v ? "1" : "0")}>Count futures P&L</Switch></div>
                    </div>
                    <div className="jx-lead-r"><header><div><h2>Capital in the account</h2><p>Net invested over time. The green dot is today's account value.</p></div></header><CapitalChart rows={funds} value={end > 0 ? end : null} T={T} /></div>
                </section>
                <Strip items={[win("Last year", w1), win("Last 3 years", w3), win("Last 5 years", w5), { label: "Deposited", value: money(dep), sub: wd ? `${money(wd)} withdrawn` : "Nothing withdrawn" }, { label: "Charges and taxes", value: money(ch), sub: dep ? `${((ch / dep) * 100).toFixed(2)}% of deposits` : "" }]} />
                <Panel title="By broker" flush><div className="jx-scroll"><table className="jx-table"><thead><tr><th>Broker</th><th className="r">Deposited</th><th className="r">Withdrawn</th><th className="r">Charges</th><th className="r">Net</th><th className="r">Share</th></tr></thead><tbody>{brokers.map(b => <tr key={b.dp}><td><b>{b.dp}</b></td><td className="r">{num(b.deposit)}</td><td className="r">{b.withdrawal ? num(b.withdrawal) : DASH}</td><td className="r">{b.charge ? num(b.charge) : DASH}</td><td className="r"><b>{money(b.net)}</b></td><td className="r">{net > 0 ? `${((b.net / net) * 100).toFixed(1).replace("-", MINUS)}%` : DASH}</td></tr>)}</tbody></table></div></Panel>
                <Panel title="Entries" sub={`${plural(list.length, "entry", "entries")}, newest first.`} right={brokers.length > 1 && <Pick label="Broker" value={dp} onChange={setDp} options={[["all", "All brokers"], ...brokers.map(b => [b.dp, b.dp])]} />} flush>
                    {sel.bar}<div className="jx-scroll tall"><table className="jx-table"><thead><tr><th className="ck">{sel.box}</th><th>Date</th><th>Type</th><th className="r">Amount</th><th>Broker</th><th className="r">Balance after</th><th>Note</th><th aria-label="Actions" /></tr></thead><tbody>{list.map(f => <tr key={f.id} className={sel.has(f.id) ? "on" : ""}><td className="ck"><input type="checkbox" aria-label="Select entry" checked={sel.has(f.id)} onChange={() => sel.toggle(f.id)} /></td><td>{niceDate(f.date)}</td><td><span className={`jx-tag ${f.type === "deposit" ? "win" : f.type === "charge" ? "open" : "loss"}`}>{FLOW[f.type] || f.type}</span></td><td className="r"><b>{f.type === "deposit" ? "+" : MINUS}{money(f.amount)}</b></td><td>{f.dp}</td><td className="r">{money(f.bal)}</td><td className="note" title={f.note || ""}>{f.note || DASH}</td><td className="r"><span className="jx-acts"><IconBtn icon="edit" label="Edit entry" onClick={() => setForm(rawFunds.find(r => r.id === f.id))} /><IconBtn icon="del" danger label="Delete entry" onClick={() => onDeleteFund(f.id)} /></span></td></tr>)}</tbody></table></div>
                </Panel>
                <p className="jx-quiet">XIRR treats deposits as money you paid in, withdrawals as money you got back, and the account value as what you would have today. Charges lower the account value. For the last 1, 3 and 5 years, the starting value is capital plus profit booked by then, with positions open on that date taken at cost.</p>
            </>}
            {form && <FundForm item={form.id != null ? form : null} brokers={known} onClose={() => setForm(null)} onSave={onSaveFund} />}
        </div>
    );
}

// ── Dividends ───────────────────────────────────────────────────────────────
function DividendForm({ item, tickers, onClose, onSave }) {
    const [f, setF] = useState(item ? { ticker: item.ticker, date: day10(item.date), amount: String(item.amount), note: item.note || "" } : { ticker: "", date: todayISO(), amount: "", note: "" });
    const [err, setErr] = useState("");
    const set = (k) => (e) => { setF({ ...f, [k]: e.target.value }); setErr(""); };
    const go = (e) => { e.preventDefault(); const a = Number(f.amount); if (!f.ticker.trim() || !f.date || !(a > 0)) return setErr("Enter a stock, a date and an amount above zero."); onSave({ ...f, ticker: f.ticker.trim().toUpperCase(), amount: a, fy: fyOf(f.date) }, item || null); onClose(); };
    return (
        <Overlay title={item ? "Edit dividend" : "Add dividend"} onClose={onClose} foot={<><Btn onClick={onClose}>Cancel</Btn><Btn primary onClick={go}>{item ? "Save changes" : "Add dividend"}</Btn></>}>
            <form className="jx-form" onSubmit={go}>
                <Field label="Stock"><input list="jx-tk" value={f.ticker} onChange={set("ticker")} placeholder="RELIANCE" autoComplete="off" style={{ textTransform: "uppercase" }} /></Field><datalist id="jx-tk">{tickers.map(t => <option key={t} value={t} />)}</datalist>
                <Field label="Date credited" hint={f.date ? `FY ${fyOf(f.date)}` : ""}><input type="date" value={f.date} max={todayISO()} onChange={set("date")} /></Field>
                <Field label={"Amount (\u20B9)"}><input type="number" inputMode="decimal" min="0" step="any" value={f.amount} onChange={set("amount")} placeholder="1200" /></Field>
                <Field label="Note (optional)"><input value={f.note} onChange={set("note")} placeholder="Final dividend" /></Field>
                {err && <p className="jx-err" role="alert">{err}</p>}<button type="submit" hidden />
            </form>
        </Overlay>
    );
}
function Dividends({ ctx }) {
    const { dividends, rows, pf, onSaveDividend, onDeleteDividend, onImportDividends } = ctx;
    const [form, setForm] = useState(null), [note, setNote] = useState(null), [fy, setFy] = useState("all"), [sort, setSort] = useState({ k: "date", d: -1 });
    const all = useMemo(() => dividends.map(d => ({ ...d, amount: Number(d.amount) || 0, fy: d.fy || fyOf(d.date) })), [dividends]);
    const today = todayISO(), cur = fyOf(today), yearAgo = shiftMonths(today, -12);
    const years = useMemo(() => { const m = {}; all.forEach(d => { const y = m[d.fy] || (m[d.fy] = { k: d.fy, l: `FY ${d.fy}`, v: 0, n: 0 }); y.v += d.amount; y.n += 1; }); return Object.values(m).sort((a, b) => b.k.localeCompare(a.k)).map(y => ({ ...y, sub: plural(y.n, "payment") })); }, [all]);
    const active = years.some(y => y.k === fy) ? fy : "all";
    const list = useMemo(() => sortBy(all.filter(d => active === "all" || d.fy === active), sort), [all, active, sort]);
    const payers = useMemo(() => { const m = {}; list.forEach(d => { const p = m[d.ticker] || (m[d.ticker] = { l: d.ticker, v: 0, n: 0 }); p.v += d.amount; p.n += 1; }); return Object.values(m).sort((a, b) => b.v - a.v).slice(0, 8).map(p => ({ ...p, sub: plural(p.n, "payment") })); }, [list]);
    const total = sum(all, d => d.amount), curTotal = sum(all.filter(d => d.fy === cur), d => d.amount), last12 = all.filter(d => day10(d.date) > yearAgo), held = new Set(pf.list.map(h => String(h.sym).toUpperCase()));
    const heldDiv = sum(last12.filter(d => held.has(String(d.ticker).toUpperCase())), d => d.amount);
    const sel = useSelection(list, async ids => { for (const id of ids) await onDeleteDividend(id, true); });
    const load = async (file) => {
        try { setNote({ text: await importCSV(file, ["ticker", "date", "amount"], o => { const date = csvDate(o.date), amount = csvAmount(o.amount); return !o.ticker ? "no ticker" : !date ? `date "${o.date}" not understood` : !(amount > 0) ? `amount "${o.amount}" is not above zero` : { ticker: o.ticker.toUpperCase(), date, amount, fy: fyOf(date), note: o.note || "" }; }, onImportDividends) }); }
        catch (e) { setNote({ bad: true, text: `Import failed. ${e.message}` }); }
    };
    const S = { sort, setSort };
    return (
        <div className="jx">
            <Head title="Dividends" sub="Income from the companies you own."><Btn onClick={() => saveFile("dividends_template.csv", [["ticker", "date", "amount", "note"], ["RELIANCE", "2024-07-15", 5000, "Interim dividend"], ["INFY", "2024-08-20", 3200, "Final dividend"]])}>Template</Btn><FileBtn onFile={load}>Import CSV</FileBtn><Btn primary icon="plus" onClick={() => setForm({})}>Add dividend</Btn></Head>
            <Notice n={note} onClose={() => setNote(null)} />
            {!all.length ? <Panel><Empty icon="dividends" title="No dividends yet" text="Log each credit, or import them from a CSV."><Btn primary icon="plus" onClick={() => setForm({})}>Add dividend</Btn></Empty></Panel> : <>
                <Strip items={[{ label: "Received so far", value: money(total), sub: plural(all.length, "payment") }, { label: `FY ${cur}`, value: money(curTotal), sub: "This financial year" }, { label: "Last 12 months", value: money(sum(last12, d => d.amount)), sub: plural(new Set(last12.map(d => d.ticker)).size, "company", "companies") }, { label: "Yield on cost", value: heldDiv && pf.invested ? `${((heldDiv / pf.invested) * 100).toFixed(2)}%` : DASH, sub: "Last 12 months, on what you still hold" }]} />
                <div className="jx-two"><Panel title="By financial year" sub="Select a year to filter."><Bars rows={years} onPick={k => setFy(active === k ? "all" : k)} active={active === "all" ? null : active} /></Panel><Panel title="Top payers" sub={active === "all" ? "All years" : `FY ${active}`}><Bars rows={payers.map(p => ({ ...p, plain: true }))} /></Panel></div>
                <Panel title="Entries" sub={`${plural(list.length, "payment")}, ${money(sum(list, d => d.amount), 2)}`} right={<Pick label="Year" value={active} onChange={setFy} options={[["all", "All years"], ...years.map(y => [y.k, y.l])]} />} flush>
                    {sel.bar}<div className="jx-scroll tall"><table className="jx-table"><thead><tr><th className="ck">{sel.box}</th><Th k="ticker" left {...S}>Stock</Th><Th k="date" {...S}>Credited</Th><Th k="amount" {...S}>Amount</Th><Th k="fy" {...S}>Year</Th><th>Note</th><th aria-label="Actions" /></tr></thead><tbody>{list.map(d => <tr key={d.id} className={sel.has(d.id) ? "on" : ""}><td className="ck"><input type="checkbox" aria-label={`Select ${d.ticker}`} checked={sel.has(d.id)} onChange={() => sel.toggle(d.id)} /></td><td><b>{d.ticker}</b></td><td className="r">{niceDate(d.date)}</td><td className="r"><b>{money(d.amount, 2)}</b></td><td className="r">{d.fy}</td><td className="note" title={d.note || ""}>{d.note || DASH}</td><td className="r"><span className="jx-acts"><IconBtn icon="edit" label={`Edit ${d.ticker} dividend`} onClick={() => setForm(dividends.find(x => x.id === d.id))} /><IconBtn icon="del" danger label={`Delete ${d.ticker} dividend`} onClick={() => onDeleteDividend(d.id)} /></span></td></tr>)}</tbody></table></div>
                </Panel></>}
            {form && <DividendForm item={form.id != null ? form : null} tickers={[...new Set(rows.map(t => t.ticker))].sort()} onClose={() => setForm(null)} onSave={onSaveDividend} />}
        </div>
    );
}

// ── Shell ───────────────────────────────────────────────────────────────────
const TABS = [["dashboard", "Dashboard"], ["health", "Portfolio Health"], ["trades", "Trade Journal"], ["fut-trades", "Futures Journal"], ["analytics", "Analytics"], ["capital-gains", "Capital Gains"], ["funds", "Funds & XIRR"], ["dividends", "Dividends"]];

export default function JournalSuite(props) {
    const { T, session, isDemo, page, onNavigate, trades, tradeRows, journal, getToken } = props;
    const phone = useBelow(720);
    const pf = usePortfolio({ session, isDemo, getToken, trades });
    const rows = useMemo(() => enrich(tradeRows, journal, pf.price), [tradeRows, journal.tags, journal.entries, pf.price]); // eslint-disable-line react-hooks/exhaustive-deps
    const [drawerId, setDrawerId] = useState(null);
    const drawer = drawerId != null ? rows.find(t => t.id === drawerId) : null;
    const scroller = useRef(null), nav = useRef(null);
    useEffect(() => {
        if (scroller.current) scroller.current.scrollTop = 0;
        const a = nav.current?.querySelector('[aria-current="page"]');
        if (a && nav.current.scrollWidth > nav.current.clientWidth) nav.current.scrollLeft = a.offsetLeft - (nav.current.clientWidth - a.offsetWidth) / 2;
    }, [page]);
    const ctx = { ...props, rows, pf, ready: journal.ready, phone, setDrawer: t => setDrawerId(t.id), onAdd: props.onAddTrade, onEdit: props.onEditTrade, onDelete: props.onDeleteTrade, go: onNavigate };
    const own = { T, session, isDemo, getToken };
    return (
        <div className="jx-shell">
            <style>{css(T)}</style>
            <nav ref={nav} className="jx-nav" aria-label="Journal">{TABS.map(([id, label]) => <a key={id} href={`/journal/${id}`} aria-current={page === id ? "page" : undefined} onClick={e => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return; e.preventDefault(); onNavigate(id); }}><Icon n={id} s={15} />{label}</a>)}</nav>
            <main className="journal-main" ref={scroller}><div className="journal-main-inner">
                {page === "dashboard" && <Dashboard T={T} ctx={ctx} />}
                {page === "health" && <Suspense fallback={<div className="jx"><p className="jx-quiet pad">Loading Portfolio Health</p></div>}><PortfolioHealth key={session?.user?.id || "demo"} {...own} trades={trades} /></Suspense>}
                {page === "trades" && <Trades ctx={ctx} />}
                {page === "fut-trades" && <FuturesJournal {...own} phone={phone} />}
                {page === "analytics" && <Analytics T={T} ctx={ctx} />}
                {page === "capital-gains" && <CapitalGains T={T} ctx={ctx} />}
                {page === "funds" && <Funds T={T} ctx={ctx} />}
                {page === "dividends" && <Dividends ctx={ctx} />}
            </div></main>
            {drawer && <TradeDrawer t={drawer} ready={journal.ready} onClose={() => setDrawerId(null)} onEdit={ctx.onEdit} onDelete={ctx.onDelete} onOpenStock={props.onOpenStock} />}
        </div>
    );
}
