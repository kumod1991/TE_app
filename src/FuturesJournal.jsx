// FuturesJournal.jsx — TradeEdge › Journal › Futures Journal, plus the futures blocks shown on the
// Journal Dashboard and Capital Gains pages. Trades live in `fut_trades`; prices come from
// `fut_bhav_copy` (NSE F&O bhavcopy). Shared design comes from JournalKit.jsx.
import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { AnEquityChart, Bars, Btn, DASH, Empty, Field, Head, Icon, IconBtn, Notice, Overlay, Panel, Pick, PnlCalendar, STATUS, Seg, Status, Strip, Th, Val, anCompact, csvAmount, csvDate, day10, daysBetween, equityOf, fyOf, importCSV, money, niceDate, num, pct, plural, pn, saveFile, signed, sortBy, statsOf, sum, todayISO, tone, useSaved } from "./JournalKit";

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;

// ── REST helpers ────────────────────────────────────────────────────────────
async function sbGet(path, token) {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
        headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token || SUPABASE_ANON_KEY}` },
        signal: AbortSignal.timeout(10000),
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
}
async function sbWrite(method, path, token, body) {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
        method,
        headers: { "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}`, Prefer: "return=representation" },
        body: body ? JSON.stringify(body) : undefined,
    });
    const data = await r.json().catch(() => null);
    if (!r.ok) throw new Error((data && (data.message || data.error)) || `HTTP ${r.status}`);
    return data;
}
// Reads past the 1,000-row limit PostgREST applies to one request.
async function sbGetAll(path, token) {
    const all = [];
    for (let off = 0; ; off += 1000) {
        const page = await sbGet(`${path}&limit=1000&offset=${off}`, token);
        if (!Array.isArray(page)) return all;
        all.push(...page);
        if (page.length < 1000) return all;
    }
}

// Remembered for ten minutes, so a tab left open overnight still picks up the new bhavcopy.
let _latest = { at: 0, p: null };
function fetchLatestFutDate() {
    if (!_latest.p || Date.now() - _latest.at > 600000) {
        const mine = { at: Date.now(), p: null };
        mine.p = sbGet("fut_bhav_copy?select=trade_date&order=trade_date.desc&limit=1")
            .then(r => (Array.isArray(r) && r[0] ? r[0].trade_date : null)).catch(() => null)
            .then(d => { if (!d && _latest === mine) _latest = { at: 0, p: null }; return d; });
        _latest = mine;
    }
    return _latest.p;
}
let _symbolsPromise = null;
function fetchFutSymbols() {
    if (!_symbolsPromise) {
        _symbolsPromise = (async () => {
            const latest = await fetchLatestFutDate();
            if (!latest) return [];
            const rows = await sbGetAll(`fut_bhav_copy?select=symbol&trade_date=eq.${latest}&order=symbol.asc,expiry_date.asc,instrument_type.asc`);
            return [...new Set(rows.map(r => r.symbol).filter(Boolean))].sort();
        })().then(list => { if (!list.length) _symbolsPromise = null; return list; }).catch(() => { _symbolsPromise = null; return []; });
    }
    return _symbolsPromise;
}

// ── Calculations ────────────────────────────────────────────────────────────
function calcFut(t) {
    const qty = (Number(t.lots) || 0) * (Number(t.lot_size) || 0);
    const sign = t.direction === "SHORT" ? -1 : 1;
    const entryVal = qty * Number(t.entry_price);
    const closed = !!t.exit_date && t.exit_price !== null && t.exit_price !== undefined && t.exit_price !== "";
    const exitVal = closed ? qty * Number(t.exit_price) : null;
    const pnl = closed ? sign * (exitVal - entryVal) : null;
    let days = closed ? daysBetween(t.entry_date, t.exit_date) : null;
    if (days !== null && (!Number.isFinite(days) || days < 0 || days > 3650)) days = 0;   // bad or mistyped dates
    return { ...t, qty, sign, entryVal, exitVal, closed, pnl, days };
}
const priceKey = (symbol, expiry) => `${symbol}|${expiry}`;
function buildOpenRows(rows, prices) {
    const today = todayISO();
    return rows.filter(t => !t.closed).map(t => {
        const dte = daysBetween(today, t.expiry_date);
        const p = prices[priceKey(t.symbol, t.expiry_date)];
        const ltp = p ? (dte < 0 ? p.settle || p.close : p.close || p.settle) || null : null;
        const curVal = ltp !== null ? t.qty * ltp : null;
        const unreal = ltp !== null ? t.sign * (ltp - Number(t.entry_price)) * t.qty : null;
        return { ...t, ltp, curVal, unreal, pct: ltp !== null && t.entryVal ? (unreal / t.entryVal) * 100 : null, dte, expired: dte < 0 };
    });
}
// Same shape the shared statistics and charts expect.
const asTrade = (t) => ({ ...t, ticker: t.symbol, buyAmt: t.entryVal });
function calcFutStats(rows) {
    const closed = rows.filter(t => t.closed), s = statsOf(closed.map(asTrade));
    return { closed, wins: s.wins, losses: s.losses, avgGain: s.gainPct, avgLoss: s.lossPct, avgHoldWin: s.holdWin, avgHoldLoss: s.holdLoss, winRate: s.winRate, rr: s.payoff || 0, totalPnl: s.net, detail: s };
}

// ── Data hooks ──────────────────────────────────────────────────────────────
const tradeCache = {};   // last list per user, so switching Journal tabs shows figures at once
function useFutTrades({ session, isDemo, getToken: getTokenProp }) {
    const tokenRef = useRef(getTokenProp);
    tokenRef.current = getTokenProp;   // the parent passes a new function on every render
    const uid = session?.user?.id;
    const [trades, setTradesRaw] = useState(() => (!isDemo && tradeCache[uid]) || []);
    const [loading, setLoading] = useState(!isDemo && !!uid && !tradeCache[uid]);
    const [error, setError] = useState("");
    const setTrades = useCallback((next) => setTradesRaw(prev => { const v = typeof next === "function" ? next(prev) : next; if (uid && !isDemo) tradeCache[uid] = v; return v; }), [uid, isDemo]);

    const reload = useCallback(async () => {
        if (isDemo || !uid) { setLoading(false); return; }
        try {
            const token = await tokenRef.current();
            if (!token) throw new Error("not signed in yet");
            setTrades(await sbGetAll("fut_trades?select=*&order=entry_date.desc,id.desc", token));
            setError("");
        } catch (e) {
            console.warn("[FuturesJournal] load failed:", e);
            setError(`Futures trades could not be loaded (${e.message}). Reload the page to try again.`);
        }
        setLoading(false);
    }, [uid, isDemo, setTrades]);
    useEffect(() => { reload(); }, [reload]);

    // Closing fewer lots than are open splits the trade: one closed row and one row that stays open.
    const save = useCallback(async (form) => {
        const lots = parseInt(form.lots, 10);
        const hasExit = !!(form.exit_date && form.exit_price !== "" && form.exit_price !== null);
        const exitLots = hasExit && form.exit_lots ? parseInt(form.exit_lots, 10) : lots;
        const base = { symbol: form.symbol.trim().toUpperCase(), expiry_date: form.expiry_date, direction: form.direction, lot_size: parseInt(form.lot_size, 10), entry_date: form.entry_date, entry_price: parseFloat(form.entry_price), notes: form.notes || null };
        const main = { ...base, lots: exitLots, exit_date: hasExit ? form.exit_date : null, exit_price: hasExit ? parseFloat(form.exit_price) : null };
        const rest = exitLots < lots ? { ...base, lots: lots - exitLots, exit_date: null, exit_price: null } : null;
        if (isDemo) {
            setTrades(prev => { const next = form.id ? prev.map(t => (t.id === form.id ? { ...main, id: t.id } : t)) : [{ ...main, id: Date.now() }, ...prev]; return rest ? [{ ...rest, id: Date.now() + 1 }, ...next] : next; });
            return;
        }
        const token = await tokenRef.current();
        const own = (r) => ({ ...r, user_id: uid });
        if (!form.id) await sbWrite("POST", "fut_trades", token, rest ? [own(main), own(rest)] : own(main));   // one request: both rows or neither
        else {
            // Save the lots that stay open first. If closing the others then fails, take them back out,
            // so a dropped connection can neither lose lots nor count them twice.
            const added = rest ? await sbWrite("POST", "fut_trades", token, own(rest)) : null;
            try { await sbWrite("PATCH", `fut_trades?id=eq.${form.id}`, token, main); }
            catch (e) { if (added?.[0]?.id) await sbWrite("DELETE", `fut_trades?id=eq.${added[0].id}`, token).catch(() => { }); throw e; }
        }
        await reload();
    }, [isDemo, uid, reload, setTrades]);

    const remove = useCallback(async (id) => {
        if (!window.confirm("Delete this futures trade?")) return;
        if (!isDemo) {
            try { await sbWrite("DELETE", `fut_trades?id=eq.${id}`, await tokenRef.current()); }
            catch (e) { window.alert(`The trade was not deleted: ${e.message}`); return; }
        }
        setTrades(t => t.filter(x => x.id !== id));
    }, [isDemo, setTrades]);

    const importRows = useCallback(async (rows) => {
        if (isDemo) { setTrades(prev => [...rows.map((r, i) => ({ ...r, id: Date.now() + i })), ...prev]); return; }
        const token = await tokenRef.current();
        try { for (let i = 0; i < rows.length; i += 200) await sbWrite("POST", "fut_trades", token, rows.slice(i, i + 200).map(r => ({ ...r, user_id: uid }))); }
        finally { await reload(); }
    }, [isDemo, uid, reload, setTrades]);

    return { trades, loading, error, save, remove, importRows, reload };
}

// Latest close for live contracts. Contracts already past expiry are not in the latest bhavcopy, so
// they are priced at the settlement of their own expiry day.
function useFutPrices(openTrades) {
    const [state, setState] = useState({ prices: {}, asOf: null });
    const [tick, setTick] = useState(0);
    const sig = useMemo(() => [...new Set(openTrades.map(t => priceKey(t.symbol, t.expiry_date)))].sort().join(","), [openTrades]);
    useEffect(() => {
        if (!sig) { setState({ prices: {}, asOf: null }); return undefined; }
        let off = false;
        (async () => {
            const latest = await fetchLatestFutDate();
            if (!latest || off) return;
            const keys = sig.split(",").map(k => k.split("|"));
            const list = (syms) => encodeURIComponent(`(${[...new Set(syms)].map(s => `"${s}"`).join(",")})`);
            const cols = "select=symbol,expiry_date,close,settle_price";
            const live = keys.filter(k => k[1] >= latest), gone = keys.filter(k => k[1] < latest);
            const jobs = live.length ? [sbGet(`fut_bhav_copy?${cols}&trade_date=eq.${latest}&symbol=in.${list(live.map(k => k[0]))}&limit=1000`)] : [];
            [...new Set(gone.map(k => k[1]))].forEach(d => jobs.push(sbGet(`fut_bhav_copy?${cols}&trade_date=eq.${d}&expiry_date=eq.${d}&symbol=in.${list(gone.filter(k => k[1] === d).map(k => k[0]))}&limit=1000`)));
            const prices = {};
            (await Promise.all(jobs.map(j => j.catch(() => [])))).flat().forEach(r => { prices[priceKey(r.symbol, r.expiry_date)] = { close: Number(r.close), settle: Number(r.settle_price) }; });
            if (!off) setState({ prices, asOf: latest });
        })();
        return () => { off = true; };
    }, [sig, tick]);
    return { ...state, refreshPrices: useCallback(() => { _latest = { at: 0, p: null }; setTick(n => n + 1); }, []) };
}

export function useFutData({ session, isDemo, getToken }) {
    const base = useFutTrades({ session, isDemo, getToken });
    const rows = useMemo(() => base.trades.map(calcFut), [base.trades]);
    const open = useMemo(() => rows.filter(t => !t.closed), [rows]);
    const { prices, asOf, refreshPrices } = useFutPrices(open);
    const openRows = useMemo(() => buildOpenRows(rows, prices), [rows, prices]);
    const stats = useMemo(() => calcFutStats(rows), [rows]);
    const summary = useMemo(() => {
        const priced = openRows.filter(r => r.unreal !== null), unreal = sum(priced, r => r.unreal);
        const side = (d) => sum(priced.filter(r => r.direction === d && !r.expired), r => r.curVal);
        return {
            realized: stats.totalPnl, unreal, combined: stats.totalPnl + unreal,
            notional: sum(priced.filter(r => !r.expired), r => r.curVal), invested: sum(priced, r => r.entryVal), long: side("LONG"), short: side("SHORT"),
            pricedCount: priced.length, openCount: openRows.length, hasPrices: priced.length > 0,
            closedCount: stats.closed.length, wins: stats.wins.length, losses: stats.losses.length,
        };
    }, [openRows, stats]);
    return { ...base, rows, openRows, asOf, stats, summary, refreshPrices };
}

// ── Small pieces ────────────────────────────────────────────────────────────
const Side = ({ d }) => <span className={`jx-tag ${d === "LONG" ? "win" : "loss"}`}>{d === "LONG" ? "Long" : "Short"}</span>;
const expiryText = (t) => (t.closed ? niceDate(t.expiry_date) : t.dte < 0 ? "Expired" : t.dte === 0 ? "Expires today" : plural(t.dte, "day"));
const Dte = ({ t }) => (t.dte <= 3 ? <b className={t.dte < 0 ? "jx-neg" : ""}>{expiryText(t)}</b> : <>{expiryText(t)}</>);

// ── Add, edit and close ─────────────────────────────────────────────────────
function FutTradeModal({ trade, settle, onClose, onSave }) {
    const editing = !!trade;
    const [form, setForm] = useState(() => (trade ? {
        id: trade.id, symbol: trade.symbol, expiry_date: day10(trade.expiry_date), direction: trade.direction, lots: String(trade.lots), lot_size: String(trade.lot_size),
        entry_date: day10(trade.entry_date), entry_price: String(trade.entry_price), exit_date: day10(trade.exit_date) || settle?.date || "", exit_lots: String(trade.lots), exit_price: String(trade.exit_price ?? settle?.price ?? ""), notes: trade.notes || "",
    } : { symbol: "", expiry_date: "", direction: "LONG", lots: "1", lot_size: "", entry_date: todayISO(), entry_price: "", exit_date: "", exit_lots: "", exit_price: "", notes: "" }));
    const [contracts, setContracts] = useState([]), [symbols, setSymbols] = useState([]);
    const [sugOpen, setSugOpen] = useState(false), [hi, setHi] = useState(0);
    const [busy, setBusy] = useState(""), [err, setErr] = useState("");
    const timer = useRef(null), asked = useRef(0);
    const set = (k) => (e) => { const v = e.target.value; setErr(""); setForm(f => ({ ...f, [k]: v })); };

    useEffect(() => { let on = true; fetchFutSymbols().then(l => { if (on) setSymbols(l); }); return () => { on = false; clearTimeout(timer.current); }; }, []);
    const q = form.symbol.trim().toUpperCase();
    const sug = useMemo(() => (q ? [...symbols.filter(s => s.startsWith(q)), ...symbols.filter(s => !s.startsWith(q) && s.includes(q))].slice(0, 8) : []), [q, symbols]);
    const showSug = sugOpen && sug.length > 0 && !(sug.length === 1 && sug[0] === q);

    const loadContracts = (sym) => {
        clearTimeout(timer.current);
        const me = ++asked.current, s = sym.trim().toUpperCase();
        setContracts([]);
        if (!s) return;
        timer.current = setTimeout(async () => {
            try {
                const latest = await fetchLatestFutDate(); if (!latest) return;
                const rows = await sbGet(`fut_bhav_copy?select=expiry_date,lot_size&trade_date=eq.${latest}&symbol=eq.${encodeURIComponent(s)}&order=expiry_date.asc`);
                if (me !== asked.current || !Array.isArray(rows) || !rows.length) return;
                setContracts(rows);
                // Only fill what is empty. An older trade keeps its own expiry and lot size.
                setForm(f => { const expiry_date = f.expiry_date || rows[0].expiry_date; const c = rows.find(r => r.expiry_date === expiry_date); return { ...f, expiry_date, lot_size: f.lot_size || String(c?.lot_size || "") }; });
            } catch { /* expiry and lot size can still be typed */ }
        }, 250);
    };
    useEffect(() => { if (editing) loadContracts(trade.symbol); }, []); // eslint-disable-line react-hooks/exhaustive-deps
    const setSymbol = (sym) => { setErr(""); setForm(f => (f.symbol.trim().toUpperCase() === sym.trim().toUpperCase() ? { ...f, symbol: sym } : { ...f, symbol: sym, expiry_date: "", lot_size: "" })); loadContracts(sym); };
    const pick = (sym) => { setSymbol(sym); setSugOpen(false); };
    const onKey = (e) => {
        if (!showSug) return;
        if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setHi(h => (h + (e.key === "ArrowDown" ? 1 : sug.length - 1)) % sug.length); }
        else if (e.key === "Enter") { e.preventDefault(); pick(sug[hi] || sug[0]); }
        else if (e.key === "Escape") { e.nativeEvent.stopImmediatePropagation(); e.stopPropagation(); setSugOpen(false); }
    };
    const setExpiry = (e) => { const v = e.target.value; const c = contracts.find(x => x.expiry_date === v); setErr(""); setForm(f => ({ ...f, expiry_date: v, lot_size: c?.lot_size ? String(c.lot_size) : f.lot_size })); };

    const fetchPrice = async (leg) => {
        const date = leg === "entry" ? form.entry_date : form.exit_date;
        if (!q || !form.expiry_date || !date) { setErr(`Enter the symbol, expiry and ${leg} date first.`); return; }
        setBusy(leg); setErr("");
        try {
            const [r] = await sbGet(`fut_bhav_copy?select=close,settle_price&symbol=eq.${encodeURIComponent(q)}&expiry_date=eq.${form.expiry_date}&trade_date=eq.${date}&limit=1`);
            const p = r && (date === form.expiry_date ? r.settle_price || r.close : r.close || r.settle_price);
            if (p) setForm(f => ({ ...f, [`${leg}_price`]: String(p) }));
            else setErr(`No price for ${q} on ${niceDate(date)}. The market may have been closed.`);
        } catch (e) { setErr(`The price could not be fetched (${e.message}).`); }
        setBusy("");
    };

    const lots = parseInt(form.lots, 10) || 0, size = parseInt(form.lot_size, 10) || 0, entry = parseFloat(form.entry_price) || 0;
    const exitLots = form.exit_lots === "" ? lots : parseInt(form.exit_lots, 10) || 0;
    const live = form.exit_date && form.exit_price !== "" && entry ? (form.direction === "SHORT" ? -1 : 1) * (parseFloat(form.exit_price) - entry) * exitLots * size : null;

    const submit = async (e) => {
        e?.preventDefault();
        if (busy) return undefined;
        const year = (d) => { const y = parseInt(d.slice(0, 4), 10); return y >= 2000 && y <= 2100; };
        if (!q) return setErr("Enter a symbol.");
        if (!form.expiry_date) return setErr("Choose an expiry date.");
        if (!(lots > 0) || !(size > 0)) return setErr("Lots and lot size must be above zero.");
        if (!form.entry_date || !(entry > 0)) return setErr("Enter the entry date and price.");
        if (![form.entry_date, form.expiry_date, form.exit_date].filter(Boolean).every(year)) return setErr("Check the year in your dates.");
        if (form.expiry_date < form.entry_date) return setErr("The expiry is before the entry date.");
        if (!!form.exit_date !== (form.exit_price !== "")) return setErr("Enter both the exit date and the exit price, or leave both empty.");
        if (form.exit_date) {
            if (!(parseFloat(form.exit_price) > 0)) return setErr("The exit price must be above zero.");
            if (form.exit_date < form.entry_date) return setErr("The exit is before the entry date.");
            if (form.exit_date > form.expiry_date) return setErr("The exit is after the contract expired.");
            if (!(exitLots > 0) || exitLots > lots) return setErr(`Exit lots must be between 1 and ${lots}.`);
        }
        setBusy("save"); setErr("");
        try { await onSave(form); onClose(); } catch (x) { setErr(`The trade was not saved: ${x.message}`); setBusy(""); }
        return undefined;
    };
    const price = (leg) => <div className="jx-with"><input type="number" inputMode="decimal" step="any" min="0" aria-label={leg === "entry" ? "Entry price" : "Exit price"} value={form[`${leg}_price`]} onChange={set(`${leg}_price`)} /><Btn disabled={busy === leg} onClick={() => fetchPrice(leg)} title="Fill in the bhavcopy close for this date">{busy === leg ? "Loading" : "Use close"}</Btn></div>;
    const opts = [...contracts.map(c => day10(c.expiry_date)), form.expiry_date].filter((d, i, a) => d && a.indexOf(d) === i).sort();
    return (
        <Overlay title={editing ? `${trade.symbol} futures` : "Add futures trade"} sub={editing ? (trade.closed ? "Closed trade" : "Edit the trade, or fill in the exit to close it.") : ""} onClose={onClose}
            foot={<><Btn onClick={onClose}>Cancel</Btn><Btn primary disabled={busy === "save"} onClick={submit}>{busy === "save" ? "Saving" : live !== null && !trade?.closed ? "Save and close trade" : editing ? "Save changes" : "Add trade"}</Btn></>}>
            <form className="jx-form" onSubmit={submit}>
                <Seg label="Side" options={[["LONG", "Long"], ["SHORT", "Short"]]} value={form.direction} onChange={v => setForm(f => ({ ...f, direction: v }))} />
                <div className="jx-pair">
                    <div className="jx-sug"><Field label="Symbol"><input value={form.symbol} placeholder="RELIANCE" autoComplete="off" style={{ textTransform: "uppercase" }} onChange={e => { setSymbol(e.target.value); setSugOpen(true); setHi(0); }} onBlur={() => setSugOpen(false)} onKeyDown={onKey} /></Field>
                        {showSug && <ul role="listbox">{sug.map((s, i) => <li key={s} role="option" aria-selected={i === hi} className={i === hi ? "on" : ""} onMouseDown={e => { e.preventDefault(); pick(s); }} onMouseEnter={() => setHi(i)}>{s}</li>)}</ul>}</div>
                    <Field label="Expiry">{contracts.length ? <select value={form.expiry_date} onChange={setExpiry}>{opts.map(d => <option key={d} value={d}>{niceDate(d)}</option>)}</select> : <input type="date" value={form.expiry_date} onChange={setExpiry} />}</Field>
                </div>
                <div className="jx-pair"><Field label="Lots"><input type="number" min="1" step="1" value={form.lots} onChange={e => { const v = e.target.value; setErr(""); setForm(f => ({ ...f, lots: v, exit_lots: f.exit_lots === f.lots ? v : f.exit_lots })); }} /></Field><Field label="Lot size"><input type="number" min="1" step="1" value={form.lot_size} onChange={set("lot_size")} placeholder="Filled from bhavcopy" /></Field></div>
                <Field label="Entry date"><input type="date" value={form.entry_date} max={todayISO()} onChange={set("entry_date")} /></Field>
                <div className="jx-field"><span>Entry price</span>{price("entry")}</div>
                {lots * size * entry > 0 && <div className="jx-sum"><span>Contract value, {num(lots * size)} qty</span><b className="jx-n">{money(lots * size * entry)}</b></div>}
                <h3>Exit{editing ? "" : " (optional)"}</h3>
                <div className="jx-pair"><Field label="Exit date"><input type="date" value={form.exit_date} max={todayISO()} onChange={set("exit_date")} /></Field><Field label="Lots to close"><input type="number" min="1" step="1" value={form.exit_lots} onChange={set("exit_lots")} placeholder={String(lots || "")} /></Field></div>
                <div className="jx-field"><span>Exit price</span>{price("exit")}</div>
                {live !== null && <div className="jx-sum"><span>{exitLots < lots ? `Realised on ${exitLots} of ${lots} lots. The rest stays open.` : "Realised P&L"}</span><b className={`jx-n${tone(live)}`}>{signed(live)}</b></div>}
                <Field label="Notes (optional)"><input value={form.notes} onChange={set("notes")} placeholder="Setup, stop, reason" /></Field>
                {err && <p className="jx-err" role="alert">{err}</p>}<button type="submit" hidden />
            </form>
        </Overlay>
    );
}

// ── CSV import ──────────────────────────────────────────────────────────────
const CSV_COLS = ["symbol", "expiry_date", "direction", "lots", "lot_size", "entry_date", "entry_price", "exit_date", "exit_price", "notes"];
function csvRow(o) {
    const whole = (s) => (/^\d+$/.test(String(s).replace(/,/g, "").trim()) ? parseInt(String(s).replace(/,/g, ""), 10) : 0);
    const r = { symbol: (o.symbol || "").toUpperCase(), expiry_date: csvDate(o.expiry_date), direction: (o.direction || "").toUpperCase(), lots: whole(o.lots), lot_size: whole(o.lot_size), entry_date: csvDate(o.entry_date), entry_price: csvAmount(o.entry_price), exit_date: null, exit_price: null, notes: o.notes || null };
    if (!r.symbol) return "no symbol";
    if (r.direction !== "LONG" && r.direction !== "SHORT") return "direction must be LONG or SHORT";
    if (!r.expiry_date || !r.entry_date) return "expiry or entry date not understood";
    if (!r.lots || !r.lot_size) return "lots and lot size must be whole numbers above zero";
    if (!(r.entry_price > 0)) return "entry price must be above zero";
    if (r.expiry_date < r.entry_date) return "expiry is before the entry date";
    if (o.exit_date || o.exit_price) {
        r.exit_date = csvDate(o.exit_date); r.exit_price = csvAmount(o.exit_price);
        if (!r.exit_date || !(r.exit_price > 0)) return "an exit needs both a date and a price";
        if (r.exit_date < r.entry_date) return "exit is before the entry date";
    }
    return r;
}
function FutImportModal({ onClose, onImport }) {
    const [note, setNote] = useState(null), [busy, setBusy] = useState(false);
    const load = async (e) => {
        const file = e.target.files?.[0]; e.target.value = ""; if (!file) return;
        setBusy(true); setNote(null);
        try { setNote({ text: await importCSV(file, CSV_COLS.slice(0, 7), csvRow, onImport) }); } catch (x) { setNote({ bad: true, text: `Import failed. ${x.message}` }); }
        setBusy(false);
    };
    return (
        <Overlay title="Import futures trades" sub="One row per trade. Leave the exit columns empty for open positions." onClose={onClose}
            foot={<><Btn icon="down" onClick={() => saveFile("futures_trades_template.csv", [CSV_COLS, ["RELIANCE", "2026-11-24", "SHORT", 1, 500, "2026-11-03", 1450.5, "2026-11-07", 1420, "Sample"]])}>Template</Btn><label className="jx-btn primary"><Icon n="up" s={15} />{busy ? "Importing" : "Choose CSV"}<input type="file" accept=".csv,text/csv" disabled={busy} onChange={load} /></label></>}>
            <dl className="jx-facts">{[["Columns", CSV_COLS.slice(0, 7).join(", ")], ["Optional", "exit_date, exit_price, notes"], ["Dates", "2026-11-24 or 24/11/2026"], ["Direction", "LONG or SHORT"]].map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
            {note && <div style={{ marginTop: 14 }}><Notice n={note} onClose={() => setNote(null)} /></div>}
        </Overlay>
    );
}

// ── Detail drawer ───────────────────────────────────────────────────────────
function FutDrawer({ t, onClose, onEdit, onDelete }) {
    const facts = [["Side", t.direction === "LONG" ? "Long" : "Short"], ["Expiry", `${niceDate(t.expiry_date)}${t.closed ? "" : ` (${expiryText(t).toLowerCase()})`}`], ["Quantity", `${plural(Number(t.lots), "lot")} of ${num(t.lot_size)}, ${num(t.qty)} in all`],
        ["Entry", `${niceDate(t.entry_date)} at ${num(t.entry_price, 2)}`], t.closed ? ["Exit", `${niceDate(t.exit_date)} at ${num(t.exit_price, 2)}`] : [t.expired ? "Settlement at expiry" : "Last close", t.ltp !== null ? num(t.ltp, 2) : "No price"],
        ["Contract value at entry", money(t.entryVal)], ["Held", plural(t.held ?? 0, "day")], !t.closed && !t.expired && t.curVal ? ["A 1% price move is worth", money(t.curVal / 100)] : null].filter(Boolean);
    return (
        <Overlay side title={t.symbol} sub={t.closed ? `Closed ${niceDate(t.exit_date)}` : t.expired ? "Expired, exit not recorded" : "Open position"} onClose={onClose}
            foot={<><Btn icon="del" danger onClick={() => { onClose(); onDelete(t.id); }}>Delete</Btn><span style={{ flex: 1 }} /><Btn icon="edit" primary onClick={() => { onClose(); onEdit(t); }}>{t.closed ? "Edit" : t.expired ? "Record exit" : "Edit or close"}</Btn></>}>
            <div className="jx-big"><Val v={t.result}>{t.result !== null ? signed(t.result) : "Not priced"}</Val><span>{t.ret !== null ? `${pct(t.ret)} of contract value, ` : ""}{t.closed ? "realised" : "unrealised"}</span></div>
            <dl className="jx-facts">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd className="jx-n">{v}</dd></div>)}</dl>
            <h3>Notes</h3><p className="jx-prose">{t.notes || "No notes written."}</p>
        </Overlay>
    );
}

// ── Open positions ──────────────────────────────────────────────────────────
export function FutPortfolio({ fut, phone, onOpen }) {
    const { openRows, summary, asOf, loading } = fut;
    const [sort, setSort] = useState({ k: "dte", d: 1 });
    const list = useMemo(() => sortBy(openRows, sort), [openRows, sort]);
    const S = { sort, setSort }, blank = openRows.length - summary.pricedCount, net = summary.long - summary.short;
    return (
        <Panel title="Open contracts" sub={`${plural(openRows.length, "position")}${asOf ? `, closing prices of ${niceDate(asOf)}` : ""}${blank && asOf ? `. ${blank} without a price` : ""}${openRows.some(t => t.expired) ? ". Expired contracts are left out of exposure" : ""}`} flush>
            {!openRows.length ? <Empty icon="fut-trades" title={loading ? "Loading positions" : "No open contracts"} text={loading ? "Reading your futures trades." : "Open long and short contracts are listed here with their closing price."} /> : <>
                <Strip className="inset" items={[
                    { label: "Unrealised P&L", value: summary.hasPrices ? signed(summary.unreal) : "Not priced", sub: summary.hasPrices && summary.invested ? `${pct((summary.unreal / summary.invested) * 100)} of contract value` : "", tone: pn(summary.unreal) },
                    { label: "Total exposure", value: summary.hasPrices ? money(summary.notional) : DASH, sub: `${anCompact(summary.long)} long, ${anCompact(summary.short)} short` },
                    { label: "Net exposure", value: summary.hasPrices ? signed(net) : DASH, sub: net > 0 ? "Gains if prices rise" : net < 0 ? "Gains if prices fall" : "Balanced" },
                    { label: "A 1% move in all contracts", value: summary.hasPrices ? money(Math.abs(net) / 100) : DASH, sub: "Change in P&L, longs and shorts netted" },
                ]} />
                {phone ? <div className="jx-cards">{list.map(t => <div key={t.id} className="jx-card"><button type="button" disabled={!onOpen} onClick={() => onOpen?.(t)}><span><b>{t.symbol}</b><small className="jx-n">{t.direction === "LONG" ? "Long" : "Short"} {num(t.qty)} at {num(t.entry_price, 2)}</small><small><Dte t={t} /></small></span><span className="r"><Val v={t.unreal}><b>{t.unreal !== null ? signed(t.unreal) : "Not priced"}</b></Val><Val v={t.pct}>{pct(t.pct, 1)}</Val></span></button></div>)}</div> :
                    <div className="jx-scroll"><table className="jx-table"><thead><tr><Th k="symbol" left {...S}>Contract</Th><Th k="direction" left {...S}>Side</Th><Th k="dte" {...S}>Expires in</Th><Th k="qty" {...S}>Qty</Th><Th k="entry_price" {...S}>Entry</Th><Th k="ltp" {...S}>Close</Th><Th k="curVal" {...S}>Contract value</Th><Th k="unreal" {...S}>Unrealised</Th><Th k="pct" {...S}>Return</Th></tr></thead>
                        <tbody>{list.map(t => <tr key={t.id} className={onOpen ? "click" : ""} onClick={() => onOpen?.(t)}><td><b>{t.symbol}</b><small>{niceDate(t.expiry_date)}</small></td><td><Side d={t.direction} /></td><td className="r"><Dte t={t} /></td><td className="r">{num(t.qty)}<small>{plural(Number(t.lots), "lot")}</small></td><td className="r">{num(t.entry_price, 2)}</td><td className="r">{num(t.ltp, 2)}</td><td className="r">{num(t.curVal)}</td><td className="r"><Val v={t.unreal}><b>{signed(t.unreal)}</b></Val></td><td className="r"><Val v={t.pct}>{pct(t.pct)}</Val></td></tr>)}</tbody></table></div>}
            </>}
        </Panel>
    );
}

// ── Dashboard block ─────────────────────────────────────────────────────────
export function FutDashboardSection({ T, fut, phone, onOpenJournal }) {
    const { stats, summary, rows, error, loading } = fut;
    const closed = useMemo(() => stats.closed.map(asTrade), [stats.closed]);
    const eq = useMemo(() => equityOf(closed), [closed]);
    const bySymbol = useMemo(() => { const m = {}; closed.forEach(t => { const g = m[t.symbol] || (m[t.symbol] = { l: t.symbol, v: 0, n: 0 }); g.v += t.pnl; g.n += 1; }); return Object.values(m).sort((a, b) => Math.abs(b.v) - Math.abs(a.v)).slice(0, 8).sort((a, b) => b.v - a.v).map(g => ({ ...g, sub: plural(g.n, "trade") })); }, [closed]);
    const sides = useMemo(() => ["LONG", "SHORT"].map(d => ({ d, s: statsOf(closed.filter(t => t.direction === d)) })), [closed]);
    const bad = error && <div className="jx-note bad" role="alert"><span>{error}</span></div>;
    if (!rows.length) return <>{bad}{!error && <Panel><Empty icon="fut-trades" title={loading ? "Loading futures" : "No futures trades yet"} text={loading ? "Reading your futures trades." : "Log a long or short contract and its results will appear here."}>{!loading && onOpenJournal && <Btn onClick={onOpenJournal}>Open Futures Journal</Btn>}</Empty></Panel>}</>;
    const s = stats.detail;
    return (<>
        {bad}
        <Strip items={[
            { label: "Net P&L", value: signed(summary.combined), sub: `${plural(summary.closedCount, "closed trade")}, ${summary.openCount} open`, tone: pn(summary.combined) },
            { label: "Win rate", value: s.n ? `${s.winRate.toFixed(1)}%` : DASH, sub: `${num(s.wins.length)} wins, ${num(s.losses.length)} losses` },
            { label: "Profit factor", value: s.pf != null ? s.pf.toFixed(2) : DASH, sub: "Gross profit / gross loss" },
            { label: "Average per trade", value: s.n ? signed(s.exp) : DASH, sub: `${anCompact(s.avgWin)} won vs ${anCompact(s.avgLoss)} lost`, tone: pn(s.exp) },
            { label: "Time held", value: `${s.holdWin.toFixed(0)} / ${s.holdLoss.toFixed(0)} days`, sub: "Wins and losses" },
            { label: "Deepest drawdown", value: anCompact(eq.maxDD), sub: eq.curDD < 0 ? `Now ${anCompact(-eq.curDD)} below peak` : "At its peak now", tone: eq.maxDD < 0 ? "neg" : "" },
        ]} />
        <FutPortfolio fut={fut} phone={phone} />
        {closed.length > 0 && <>
            <Panel title="Futures equity curve" sub="Cumulative realised P&L by exit date, with the fall from each peak below it."><AnEquityChart pts={eq.pts} T={T} /></Panel>
            <div className="jx-two"><PnlCalendar days={eq.days} T={T} />
                <div className="jx-stack">
                    <Panel title="Long against short" flush><div className="jx-scroll"><table className="jx-table"><thead><tr><th>Side</th><th className="r">Trades</th><th className="r">Win rate</th><th className="r">Per trade</th><th className="r">Net P&L</th></tr></thead><tbody>{sides.map(x => <tr key={x.d}><td><Side d={x.d} /></td><td className="r">{num(x.s.n)}</td><td className="r">{x.s.n ? `${x.s.winRate.toFixed(0)}%` : DASH}</td><td className="r"><Val v={x.s.exp}>{x.s.n ? signed(x.s.exp) : DASH}</Val></td><td className="r"><Val v={x.s.net}><b>{x.s.n ? signed(x.s.net) : DASH}</b></Val></td></tr>)}</tbody></table></div></Panel>
                    <Panel title="Profit and loss by contract" sub="The eight symbols that moved your results most."><Bars rows={bySymbol} fmt={v => anCompact(v, true)} /></Panel>
                </div></div>
        </>}
    </>);
}

// ── Tax: business income and turnover by financial year ─────────────────────
// Futures are non-speculative business income, so there is no short or long-term split.
// Turnover is the sum of the absolute profit or loss of each squared-off contract.
export function calcFutFYRows(closed, getFY, curFY) {
    const byFY = {};
    closed.forEach(t => {
        if (!t.exit_date || parseInt(String(t.exit_date).slice(0, 4), 10) < 2000) return;   // ignore mistyped dates
        const fy = getFY(t.exit_date);
        const r = byFY[fy] || (byFY[fy] = { fy, n: 0, profit: 0, loss: 0 });
        r.n += 1;
        if (t.pnl > 0) r.profit += t.pnl; else r.loss += t.pnl;
    });
    const cur = parseInt(curFY.slice(0, 4), 10), starts = Object.keys(byFY).map(f => parseInt(f.slice(0, 4), 10)), out = [];
    for (let y = Math.min(cur, ...starts); y <= Math.max(cur, ...starts); y++) {
        const fy = `${y}-${String(y + 1).slice(-2)}`, r = byFY[fy] || { fy, n: 0, profit: 0, loss: 0 };
        out.push({ ...r, net: r.profit + r.loss, turnover: r.profit + Math.abs(r.loss) });
    }
    return out;
}
export function FutTaxTable({ rows, curFY }) {
    const list = [...rows].reverse(), t = (k) => sum(rows, r => r[k]);
    return (<>
        <Panel title="Year by year" sub="Non-speculative business income, by the date each contract was closed." right={<Btn icon="down" disabled={!t("n")} onClick={() => saveFile("futures_income_by_year.csv", [["Financial year", "Trades", "Profit", "Loss", "Net P&L", "Turnover"], ...list.map(r => [r.fy, r.n, +r.profit.toFixed(2), +r.loss.toFixed(2), +r.net.toFixed(2), +r.turnover.toFixed(2)])])}>Export CSV</Btn>} flush>
            <div className="jx-scroll"><table className="jx-table"><thead><tr><th>Year</th><th className="r">Trades</th><th className="r">Profit</th><th className="r">Loss</th><th className="r">Net P&L</th><th className="r">Turnover</th></tr></thead>
                <tbody>{list.map(r => <tr key={r.fy} className={r.fy === curFY ? "on" : ""}><td><b>{r.fy}</b></td><td className="r">{r.n || DASH}</td><td className="r"><Val v={r.profit}>{r.n ? signed(r.profit) : DASH}</Val></td><td className="r"><Val v={r.loss}>{r.n ? signed(r.loss) : DASH}</Val></td><td className="r"><Val v={r.net}><b>{r.n ? signed(r.net) : DASH}</b></Val></td><td className="r">{r.n ? money(r.turnover) : DASH}</td></tr>)}</tbody>
                <tfoot><tr><td>All years</td><td className="r">{num(t("n"))}</td><td className="r"><Val v={t("profit")}>{signed(t("profit"))}</Val></td><td className="r"><Val v={t("loss")}>{signed(t("loss"))}</Val></td><td className="r"><Val v={t("net")}>{signed(t("net"))}</Val></td><td className="r">{money(t("turnover"))}</td></tr></tfoot></table></div>
        </Panel>
        <p className="jx-quiet">Futures profit is taxed at your slab rate and reported in ITR-3. Turnover adds up the absolute profit or loss of every closed contract. Brokerage and other charges are not included. Confirm the figures with a CA before filing.</p>
    </>);
}

// ── Futures Journal page ────────────────────────────────────────────────────
const PAGE = 100;
export default function FuturesJournal({ session, isDemo, getToken, phone }) {
    const fut = useFutData({ session, isDemo, getToken });
    const { save, remove, importRows, error, loading, openRows, asOf } = fut;
    const [q, setQ] = useState(""), [status, setStatus] = useState("all"), [side, setSide] = useState("all"), [fy, setFy] = useState("all");
    const [view, setView] = useSaved("te_fut_view", "list", ["list", "symbol"]);
    const [sort, setSort] = useState({ k: "entry_date", d: -1 }), [gSort, setGSort] = useState({ k: "net", d: -1 }), [shown, setShown] = useState(PAGE);
    const [modal, setModal] = useState(null), [importing, setImporting] = useState(false), [drawerId, setDrawerId] = useState(null);
    const rows = useMemo(() => {
        const live = new Map(openRows.map(r => [r.id, r])), today = todayISO();
        return fut.rows.map(t => {
            const r = t.closed ? t : live.get(t.id) || t, result = t.closed ? t.pnl : r.unreal ?? null;
            return { ...r, entry_price: Number(t.entry_price), last: t.closed ? Number(t.exit_price) : r.ltp ?? null, result, ret: result !== null && t.entryVal ? (result / t.entryVal) * 100 : null, held: t.closed ? t.days : daysBetween(t.entry_date, today), status: !t.closed ? "open" : t.pnl > 0 ? "win" : t.pnl < 0 ? "loss" : "flat", fy: fyOf(t.closed ? t.exit_date : t.entry_date) };
        });
    }, [fut.rows, openRows]);
    const base = useMemo(() => { const s = q.trim().toUpperCase(); return rows.filter(t => (!s || t.symbol.toUpperCase().includes(s)) && (side === "all" || t.direction === side) && (fy === "all" || t.fy === fy)); }, [rows, q, side, fy]);
    const is = (t, f) => f === "all" || (f === "closed" ? t.closed : t.status === f), count = (f) => num(base.filter(t => is(t, f)).length);
    const list = useMemo(() => sortBy(base.filter(t => is(t, status)), sort), [base, status, sort]);
    useEffect(() => setShown(PAGE), [q, status, side, fy, sort, view]);
    const years = useMemo(() => [...new Set(rows.map(t => t.fy).filter(Boolean))].sort().reverse(), [rows]);
    const groups = useMemo(() => { const m = {}; list.forEach(t => { const g = m[t.symbol] || (m[t.symbol] = { sym: t.symbol, n: 0, open: 0, done: 0, wins: 0, long: 0, short: 0, net: 0, unreal: null }); g.n += 1; if (t.closed) { g.done += 1; g.net += t.pnl; g[t.direction === "LONG" ? "long" : "short"] += t.pnl; if (t.pnl > 0) g.wins += 1; } else { g.open += 1; if (t.result !== null) g.unreal = (g.unreal || 0) + t.result; } }); return sortBy(Object.values(m).map(g => ({ ...g, win: g.done ? (g.wins / g.done) * 100 : null })), gSort); }, [list, gSort]);
    const closed = list.filter(t => t.closed), open = list.filter(t => !t.closed), s = statsOf(closed.map(asTrade)), unreal = open.some(t => t.result !== null) ? sum(open, t => t.result) : null;
    const expired = rows.filter(t => t.expired), soon = rows.filter(t => !t.closed && t.dte >= 0 && t.dte <= 3);
    const drawer = drawerId != null ? rows.find(t => t.id === drawerId) : null;
    // An expired contract opens with its exit already filled in at the expiry-day settlement.
    const edit = (t) => setModal({ trade: t, settle: t.expired ? { date: day10(t.expiry_date), price: t.ltp ?? "" } : null });
    const clear = () => { setQ(""); setStatus("all"); setSide("all"); setFy("all"); };
    const exportCSV = () => saveFile(`futures_trades_${status}_${todayISO()}.csv`, [["Symbol", "Expiry", "Side", "Lots", "Lot Size", "Qty", "Entry Date", "Entry Price", "Exit Date", "Exit Price", "P&L", "Return %", "Days", "Status", "Notes"], ...list.map(t => [t.symbol, day10(t.expiry_date), t.direction, Number(t.lots), Number(t.lot_size), t.qty, day10(t.entry_date), t.entry_price, day10(t.exit_date), t.closed ? Number(t.exit_price) : "", t.closed ? +t.pnl.toFixed(2) : "", t.closed && t.ret !== null ? +t.ret.toFixed(2) : "", t.days ?? "", STATUS[t.status], t.notes || ""])]);
    const S = { sort, setSort }, G = { sort: gSort, setSort: setGSort }, names = (l) => l.slice(0, 3).map(t => t.symbol).join(", ") + (l.length > 3 ? ` and ${l.length - 3} more` : "");
    return (
        <div className="jx">
            <Head title="Futures Journal" sub={`Long and short futures${asOf ? `, marked to the NSE bhavcopy of ${niceDate(asOf)}` : ""}.`}><Btn icon="up" onClick={() => setImporting(true)}>Import CSV</Btn><Btn icon="down" onClick={exportCSV} disabled={!list.length}>Export CSV</Btn><Btn primary icon="plus" onClick={() => setModal({})}>Add trade</Btn></Head>
            {error && <div className="jx-note bad" role="alert"><span>{error}</span></div>}
            {expired.length > 0 && <div className="jx-callout" role="status"><Icon n="fut-trades" s={17} /><span><b>{plural(expired.length, "contract")} expired without a recorded exit:</b> {names(expired)}. Their P&L stays unrealised until you close them.</span><Btn onClick={() => edit(expired[0])}>Record {expired[0].symbol} exit</Btn></div>}
            {soon.length > 0 && <div className="jx-callout" role="status"><Icon n="fut-trades" s={17} /><span><b>{plural(soon.length, "contract")} expiring within 3 days:</b> {names(soon)}.</span></div>}
            <Strip items={[
                { label: "Realised P&L", value: signed(s.net), sub: plural(closed.length, "closed trade"), tone: pn(s.net) },
                { label: "Open P&L", value: open.length ? (unreal !== null ? signed(unreal) : "Not priced") : DASH, sub: open.length ? `${plural(open.length, "contract")}, ${anCompact(sum(open, t => t.curVal ?? t.entryVal))} in value` : "No open contracts", tone: pn(unreal) },
                { label: "Win rate", value: closed.length ? `${s.winRate.toFixed(1)}%` : DASH, sub: `${num(s.wins.length)} wins, ${num(s.losses.length)} losses` },
                { label: "Average per trade", value: closed.length ? signed(s.exp) : DASH, sub: s.payoff != null ? `Average win is ${s.payoff.toFixed(2)}x the average loss` : "Per closed trade", tone: pn(s.exp) },
            ]} />
            <div className="jx-tools">
                <label className="jx-search"><Icon n="search" s={15} /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Search symbol" aria-label="Search symbol" />{q && <button type="button" onClick={() => setQ("")} aria-label="Clear search"><Icon n="x" s={13} /></button>}</label>
                <Seg label="Status" value={status} onChange={setStatus} options={[["all", "All", count("all")], ["open", "Open", count("open")], ["closed", "Closed", count("closed")], ["win", "Wins", count("win")], ["loss", "Losses", count("loss")]]} />
                <Pick label="Side" value={side} onChange={setSide} options={[["all", "Both"], ["LONG", "Long"], ["SHORT", "Short"]]} />
                <Pick label="Year" value={fy} onChange={setFy} options={[["all", "All years"], ...years.map(y => [y, `FY ${y}`])]} />
                <span className="sp" /><Seg label="View" value={view} onChange={setView} options={[["list", "Trades"], ["symbol", "By symbol"]]} />
            </div>
            {!list.length ? <Panel>{loading ? <Empty icon="fut-trades" title="Loading trades" text="Reading your futures journal." /> : rows.length ? <Empty icon="search" title="Nothing matches" text="No trades fit these filters."><Btn onClick={clear}>Clear filters</Btn></Empty> : <Empty icon="fut-trades" title="No futures trades yet" text="Add a long or short contract, or import your history from a CSV."><Btn primary icon="plus" onClick={() => setModal({})}>Add trade</Btn><Btn icon="up" onClick={() => setImporting(true)}>Import CSV</Btn></Empty>}</Panel>
                : view === "symbol" ? <Panel flush><div className="jx-scroll"><table className="jx-table"><thead><tr><Th k="sym" left {...G}>Symbol</Th><Th k="n" {...G}>Trades</Th><Th k="open" {...G}>Open</Th><Th k="win" {...G}>Win rate</Th><Th k="long" {...G}>From longs</Th><Th k="short" {...G}>From shorts</Th><Th k="net" {...G}>Realised P&L</Th><Th k="unreal" {...G}>Open P&L</Th></tr></thead>
                    <tbody>{groups.map(g => <tr key={g.sym} className="click" onClick={() => { setQ(g.sym); setView("list"); }}><td><button type="button" className="jx-link"><b>{g.sym}</b></button></td><td className="r">{num(g.n)}</td><td className="r">{g.open || DASH}</td><td className="r">{g.win !== null ? `${g.win.toFixed(0)}%` : DASH}</td>{["long", "short", "net"].map(k => <td key={k} className="r"><Val v={g[k]}>{g[k] ? signed(g[k]) : DASH}</Val></td>)}<td className="r"><Val v={g.unreal}>{signed(g.unreal)}</Val></td></tr>)}</tbody></table></div></Panel>
                    : phone ? <div className="jx-panel jx-cards">{list.slice(0, shown).map(t => <div key={t.id} className="jx-card"><button type="button" onClick={() => setDrawerId(t.id)}><span><b>{t.symbol}</b><small>{niceDate(t.entry_date)}{t.closed ? ` to ${niceDate(t.exit_date)}` : ""}</small><small className="jx-n">{t.direction === "LONG" ? "Long" : "Short"} {num(t.qty)} at {num(t.entry_price, 2)}</small></span><span className="r"><Val v={t.result}><b>{t.result !== null ? signed(t.result) : "Not priced"}</b></Val><Val v={t.ret}>{pct(t.ret, 1)}</Val><Status s={t.status} /></span></button></div>)}</div>
                        : <Panel flush><div className="jx-scroll tall"><table className="jx-table"><thead><tr><Th k="symbol" left {...S}>Contract</Th><Th k="direction" left {...S}>Side</Th><Th k="entry_date" left {...S}>Entry</Th><Th k="exit_date" left {...S}>Exit</Th><Th k="held" {...S}>Days</Th><Th k="qty" {...S}>Qty</Th><Th k="entry_price" {...S}>Entry price</Th><Th k="last" {...S}>Exit / close</Th><Th k="entryVal" {...S}>Value</Th><Th k="result" {...S}>P&L</Th><Th k="ret" {...S}>Return</Th><Th k="status" left {...S}>Status</Th><th aria-label="Actions" /></tr></thead>
                            <tbody>{list.slice(0, shown).map(t => <tr key={t.id} className="click" onClick={() => setDrawerId(t.id)}>
                                <td><button type="button" className="jx-link"><span><b>{t.symbol}</b><small>{niceDate(t.expiry_date)}</small></span></button></td><td><Side d={t.direction} /></td><td>{niceDate(t.entry_date)}</td><td>{t.closed ? niceDate(t.exit_date) : <Dte t={t} />}</td><td className="r">{num(t.held)}</td><td className="r">{num(t.qty)}<small>{plural(Number(t.lots), "lot")}</small></td><td className="r">{num(t.entry_price, 2)}</td><td className="r">{t.closed ? num(t.last, 2) : <span className="jx-soft">{num(t.last, 2)}</span>}</td><td className="r">{num(t.entryVal)}</td>
                                <td className="r"><Val v={t.result}><b>{signed(t.result)}</b></Val></td><td className="r"><Val v={t.ret}>{pct(t.ret)}</Val></td><td><Status s={t.status} /></td>
                                <td className="r" onClick={e => e.stopPropagation()}><span className="jx-acts"><IconBtn icon="edit" label={t.closed ? `Edit ${t.symbol}` : `Edit or close ${t.symbol}`} onClick={() => edit(t)} /><IconBtn icon="del" danger label={`Delete ${t.symbol}`} onClick={() => remove(t.id)} /></span></td></tr>)}</tbody>
                            <tfoot><tr><td colSpan={8}>{plural(list.length, "trade")}</td><td className="r" colSpan={5}><span className="jx-foot">Realised <Val v={s.net}>{signed(s.net)}</Val>{unreal !== null && <> Open <Val v={unreal}>{signed(unreal)}</Val></>}</span></td></tr></tfoot></table></div></Panel>}
            {view === "list" && list.length > shown && <div className="jx-more"><Btn onClick={() => setShown(n => n + PAGE)}>Show {Math.min(PAGE, list.length - shown)} more</Btn><span>{num(shown)} of {num(list.length)}</span></div>}
            {drawer && <FutDrawer t={drawer} onClose={() => setDrawerId(null)} onEdit={edit} onDelete={remove} />}
            {importing && <FutImportModal onClose={() => setImporting(false)} onImport={importRows} />}
            {modal && <FutTradeModal trade={modal.trade} settle={modal.settle} onClose={() => setModal(null)} onSave={save} />}
        </div>
    );
}
