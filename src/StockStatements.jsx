import React, { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

// Statement tables and history loaders for the stock pages (/ticker/:symbol/...).
// Everything here takes figures in ₹ crore, exactly as company_financials stores them.
// Rows are always re-sorted by period, so the order the backend saves them in never matters.

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;
const HEADERS = { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` };

const num = v => (v != null && v !== "" && !isNaN(Number(v)) ? Number(v) : null);
const div = (a, b) => (num(a) != null && num(b) != null && Number(b) !== 0 ? Number(a) / Number(b) : null);
const pctOf = (a, b) => { const v = div(a, b); return v == null ? null : v * 100; };
const change = (a, b) => (num(a) != null && num(b) != null && Number(b) !== 0 ? ((a - b) / Math.abs(b)) * 100 : null);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const byPeriod = rows => [...(rows || [])].filter(r => r && r._period).sort((a, b) => String(a._period).localeCompare(String(b._period)));
const year = p => String(p || "").slice(0, 4);
export const periodLabel = p => {
    const m = Number(String(p || "").slice(5, 7));
    return m >= 1 && m <= 12 ? `${MONTHS[m - 1]} ${String(p).slice(2, 4)}` : String(p || "");
};
const ebitda = r => (num(r?.EBITDA) ?? (num(r?.EBIT) != null && num(r?.Depreciation) != null ? Number(r.EBIT) + Number(r.Depreciation) : null));

export function formatCell(v, kind) {
    if (v == null || isNaN(v)) return "–";
    const a = Math.abs(v);
    if (kind === "pct") return `${v.toFixed(a >= 1000 ? 0 : 1)}%`;
    if (kind === "hold") return `${v.toFixed(2)}%`;
    if (kind === "pp") return `${v > 0 ? "+" : ""}${v.toFixed(1)}`;
    if (kind === "x") return `${v.toFixed(a >= 100 ? 0 : a >= 10 ? 1 : 2)}x`;
    if (kind === "days") return `${Math.round(v)}`;
    if (kind === "eps") return v.toFixed(2);
    return v.toLocaleString("en-IN", { maximumFractionDigits: a >= 100 ? 0 : 1 });
}

// ─── TABLE ────────────────────────────────────────────────────────────────────
// columns: [{ key, label, latest? }]   latest = TTM / most recent reading, set apart visually
// rows:    [{ key, label, kind, values: [aligned with columns], section?, level?: "total" | "sub", good?: "up" | "down" }]
export function StatementTable({ columns, rows, unit, label, D, C }) {
    const wrapRef = useRef(null);
    const [open, setOpen] = useState(null);
    const shape = `${columns.length}|${columns[0]?.key}|${columns[columns.length - 1]?.key}`;
    // Oldest on the left, newest on the right; open on the newest when the table is wider than its card.
    useLayoutEffect(() => { const el = wrapRef.current; if (el) el.scrollLeft = el.scrollWidth; }, [shape]);
    const shown = rows.filter(r => r.values.some(v => v != null));
    if (!columns.length || !shown.length) return null;

    // A section heading belongs to the first visible row of its section.
    let current = null, printed = null;
    const sectionOf = new Map(rows.map(r => { if (r.section) current = r.section; return [r.key, current]; }));

    return (
        <div className="stmt-wrap" ref={wrapRef} tabIndex={0} role="region" aria-label={label}>
            <table className={columns.length > 7 ? "stmt is-wide" : "stmt"}>
                <thead>
                    <tr>
                        <th scope="col" className="stmt-name">{unit}</th>
                        <th scope="col" className="stmt-trend">Trend</th>
                        {columns.map(c => <th scope="col" key={c.key} className={c.latest ? "is-latest" : undefined}>{c.label}</th>)}
                    </tr>
                </thead>
                <tbody>
                    {shown.map(r => {
                        const sec = sectionOf.get(r.key), head = sec && sec !== printed ? sec : null;
                        if (head) printed = head;
                        const isOpen = open === r.key;
                        return (
                            <Fragment key={r.key}>
                                {head && <tr className="stmt-section"><th scope="rowgroup" className="stmt-name">{head}</th><td colSpan={columns.length + 1} /></tr>}
                                <tr className={`stmt-row${r.level ? ` is-${r.level}` : ""}${isOpen ? " is-open" : ""}`}>
                                    <th scope="row" className="stmt-name">
                                        <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : r.key)}>
                                            <span>{r.label}</span>
                                            <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M1 12V7h2.5v5zM4.75 12V3h2.5v9zM8.5 12V0H11v12z" fill="currentColor" /></svg>
                                        </button>
                                    </th>
                                    <td className="stmt-trend"><Trend values={r.values.filter((_, i) => !columns[i].latest)} good={r.good} C={C} D={D} /></td>
                                    {r.values.map((v, i) => (
                                        <td key={columns[i].key} className={columns[i].latest ? "is-latest" : undefined}
                                            style={v != null && v < 0 ? { color: C.rose } : undefined}>{formatCell(v, r.kind)}</td>
                                    ))}
                                </tr>
                                {isOpen && <BarRow row={r} columns={columns} C={C} D={D} />}
                            </Fragment>
                        );
                    })}
                </tbody>
            </table>
        </div>
    );
}

// good: "up" = rising is good, "down" = falling is good, undefined = neutral (costs, balances)
function Trend({ values, good, C, D }) {
    const v = values.filter(x => x != null);
    if (v.length < 2) return null;
    const W = 52, H = 18, p = 3, mn = Math.min(...v), rg = Math.max(...v) - mn || 1;
    const pt = v.map((x, i) => [p + (i / (v.length - 1)) * (W - p * 2), H - p - ((x - mn) / rg) * (H - p * 2)]);
    const rose = v[v.length - 1] >= v[0];
    const col = !good ? D.muted : (good === "up") === rose ? C.green : C.rose;
    const [ex, ey] = pt[pt.length - 1];
    return (
        <svg width={W} height={H} aria-hidden="true" style={{ display: "inline-block", verticalAlign: "middle" }}>
            <polyline points={pt.map(q => q.map(z => z.toFixed(1)).join(",")).join(" ")} fill="none" stroke={col} strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
            <circle cx={ex} cy={ey} r="2.2" fill={col} />
        </svg>
    );
}

// Opens under a row; each bar sits below its own column.
function BarRow({ row, columns, C, D }) {
    const vals = row.values.filter(v => v != null);
    const top = Math.max(0, ...vals), bottom = Math.min(0, ...vals), range = top - bottom || 1, H = 84;
    const zero = (top / range) * H;
    return (
        <tr className="stmt-bars">
            <th className="stmt-name" /><td className="stmt-trend" />
            {row.values.map((v, i) => {
                const h = v == null ? 0 : Math.max(2, (Math.abs(v) / range) * H);
                return (
                    <td key={columns[i].key} className={columns[i].latest ? "is-latest" : undefined}>
                        <div style={{ position: "relative", height: H, marginLeft: "auto", width: 34 }}>
                            <div style={{ position: "absolute", left: 0, right: 0, top: zero, height: 1, background: D.border }} />
                            {v != null && <div style={{
                                position: "absolute", left: 0, right: 0, height: h, top: v >= 0 ? zero - h : zero,
                                borderRadius: v >= 0 ? "3px 3px 0 0" : "0 0 3px 3px",
                                background: v < 0 ? C.rose : columns[i].latest ? C.green : C.blue, opacity: columns[i].latest || i === row.values.length - 1 ? 1 : 0.55,
                            }} />}
                        </div>
                    </td>
                );
            })}
        </tr>
    );
}

// ─── STATEMENT DEFINITIONS ────────────────────────────────────────────────────
const PNL_ROWS = [
    { key: "Revenue", label: "Revenue", section: "Income", level: "total", good: "up" },
    { key: "COGS", label: "Cost of goods sold" },
    { key: "GrossProfit", label: "Gross profit", level: "total", good: "up" },
    { key: "gpm", label: "Gross margin", kind: "pct", level: "sub", good: "up", get: r => pctOf(r.GrossProfit, r.Revenue) },
    { key: "opex", label: "Operating expenses", section: "Operations", get: r => { const e = ebitda(r); return e != null && num(r.COGS) != null && num(r.Revenue) != null ? r.Revenue - e - r.COGS : null; } },
    { key: "ebitda", label: "EBITDA", level: "total", good: "up", get: ebitda },
    { key: "ebitdam", label: "EBITDA margin", kind: "pct", level: "sub", good: "up", get: r => pctOf(ebitda(r), r.Revenue) },
    { key: "Depreciation", label: "Depreciation" },
    { key: "EBIT", label: "EBIT", level: "total", good: "up" },
    { key: "ebitm", label: "EBIT margin", kind: "pct", level: "sub", good: "up", get: r => pctOf(r.EBIT, r.Revenue) },
    { key: "oth", label: "Other income, net of interest", section: "Profit", get: r => (num(r.EBIT) != null && num(r.PBT) != null ? r.PBT - r.EBIT : null) },
    { key: "PBT", label: "Profit before tax", good: "up" },
    { key: "Tax", label: "Tax" },
    { key: "taxr", label: "Effective tax rate", kind: "pct", level: "sub", get: r => pctOf(r.Tax, r.PBT) },
    { key: "NetIncome", label: "Net profit", level: "total", good: "up" },
    { key: "npm", label: "Net margin", kind: "pct", level: "sub", good: "up", get: r => pctOf(r.NetIncome, r.Revenue) },
    { key: "EPS", label: "EPS (₹)", kind: "eps", good: "up" },
];
const first = (...keys) => r => { for (const k of keys) if (num(r[k]) != null) return Number(r[k]); return null; };
const BS_ROWS = [
    { key: "TotalAssets", label: "Total assets", section: "Assets", level: "total", good: "up" },
    { key: "TotalCurrentAssets", label: "Current assets" },
    { key: "Cash", label: "Cash and short-term investments", level: "sub", get: first("CashAndShortTerm", "Cash") },
    { key: "ShortTermInvestments", label: "Short-term investments", level: "sub" },
    { key: "Inventories", label: "Inventories", level: "sub" },
    { key: "TradeReceivables", label: "Trade receivables", level: "sub", get: first("TradeReceivables", "AccountsReceivable-TradeNet") },
    { key: "OtherCurrentAssets", label: "Other current assets", level: "sub" },
    { key: "FixedAssets", label: "Fixed assets (net block)" },
    { key: "Goodwill", label: "Goodwill", level: "sub" },
    { key: "OtherIntangibles", label: "Other intangibles", level: "sub" },
    { key: "LongTermInvestments", label: "Long-term investments" },
    { key: "OtherLongTermAssets", label: "Other long-term assets" },
    { key: "TotalLiabilities", label: "Total liabilities", section: "Liabilities", level: "total" },
    { key: "TotalCurrentLiab", label: "Current liabilities" },
    { key: "TradePayables", label: "Trade payables", level: "sub" },
    { key: "AccruedExpenses", label: "Accrued expenses", level: "sub" },
    { key: "OtherCurrentLiab", label: "Other current liabilities", level: "sub" },
    { key: "TotalDebt", label: "Total debt", good: "down" },
    { key: "BorrowingsCurrent", label: "Short-term debt", level: "sub" },
    { key: "LongTermDebt", label: "Long-term debt", level: "sub" },
    { key: "DeferredTaxLiab", label: "Deferred tax" },
    { key: "TotalEquity", label: "Total equity", section: "Shareholders' funds", level: "total", good: "up", get: first("TotalEquity", "StockholderEquity") },
    { key: "EquityCapital", label: "Share capital", level: "sub" },
    { key: "Reserves", label: "Retained earnings", level: "sub", get: first("RetainedEarnings", "Reserves") },
    { key: "OtherEquity", label: "Other equity", level: "sub" },
    { key: "NonControllingInterest", label: "Non-controlling interest", level: "sub" },
];
const CF_ROWS = [
    { key: "OperatingCF", label: "Operating cash flow", level: "total", good: "up" },
    { key: "Capex", label: "Capital expenditure" },
    { key: "FreeCF", label: "Free cash flow", level: "total", good: "up" },
    { key: "InvestingCF", label: "Investing cash flow" },
    { key: "FinancingCF", label: "Financing cash flow" },
    { key: "NetCF", label: "Net change in cash", level: "total" },
    { key: "Depreciation", label: "Depreciation" },
];
const valueOf = (def, r) => (def.get ? def.get(r) : num(r[def.key]));
const buildRows = (defs, periods) => defs.map(d => ({ ...d, kind: d.kind || "cr", values: periods.map(p => valueOf(d, p)) }));

// Growth view: every line against the same period a year earlier; margins show the change in points.
function growthRows(defs, periods, prevOf) {
    return defs.filter(d => d.key !== "oth" && d.key !== "taxr").map(d => ({
        ...d,
        label: d.kind === "pct" ? `${d.label} (change, pp)` : d.label,
        kind: d.kind === "pct" ? "pp" : "pct",
        values: periods.map(p => {
            const q = prevOf(p);
            if (!q) return null;
            const a = valueOf(d, p), b = valueOf(d, q);
            return d.kind === "pct" ? (a != null && b != null ? a - b : null) : change(a, b);
        }),
    }));
}

function Seg({ value, onChange, options, label }) {
    return (
        <div className="ptd-peer-seg small stk-seg" role="group" aria-label={label}>
            {options.map(([id, text]) => <button key={id} type="button" data-on={value === id ? "1" : "0"} aria-pressed={value === id} onClick={() => onChange(id)}>{text}</button>)}
        </div>
    );
}

// kind: "profit-loss" | "balance-sheet" | "cash-flow"
export function StatementCard({ kind, fin, ttm, D, C }) {
    const [freq, setFreq] = useState("annual");
    const [mode, setMode] = useState("value");
    const isPnl = kind === "profit-loss", isBs = kind === "balance-sheet";
    const hasQuarters = !!(isPnl ? fin?.incQtr : isBs ? fin?.bsQtr : null)?.length;
    const f = hasQuarters ? freq : "annual";
    const defs = isPnl ? PNL_ROWS : isBs ? BS_ROWS : CF_ROWS;

    const { columns, rows } = useMemo(() => {
        const src = isPnl ? (f === "annual" ? fin?.incAnn : fin?.incQtr) : isBs ? (f === "annual" ? fin?.bsAnn : fin?.bsQtr) : fin?.cfAnn;
        // Balance sheets are filed half-yearly, so alternate quarters come back blank: leave them out.
        const all = byPeriod(src).filter(p => defs.some(d => valueOf(d, p) != null));
        const growth = isPnl && mode === "growth";
        const prevOf = p => all.find(q => year(q._period) === String(Number(year(p._period)) - 1) && String(q._period).slice(5, 7) === String(p._period).slice(5, 7));
        const list = growth ? all.filter(prevOf) : all;
        const cols = list.map(p => ({ key: p._period, label: f === "annual" ? `FY${String(p._period).slice(2, 4)}` : periodLabel(p._period) }));
        const useTtm = isPnl && f === "annual" && !growth && ttm;
        return {
            columns: useTtm ? [...cols, { key: "ttm", label: "TTM", latest: true }] : cols,
            rows: growth ? growthRows(defs, list, prevOf) : buildRows(defs, useTtm ? [...list, ttm] : list),
        };
    }, [defs, f, mode, fin, ttm, isPnl, isBs]);

    const title = isPnl ? "Profit & loss statement" : isBs ? "Balance sheet" : "Cash flow statement";
    return (
        <section className="stk-card" aria-label={title}>
            <div className="stk-card-head">
                <div>
                    <h3>{title}</h3>
                    <p>{mode === "growth" && isPnl ? "Change from the same period a year earlier." : "Select a line to chart it across periods."}</p>
                </div>
                <div className="stk-controls">
                    {isPnl && <Seg label="Show" value={mode} onChange={setMode} options={[["value", "₹ Cr"], ["growth", "YoY growth"]]} />}
                    {hasQuarters && <Seg label="Period" value={freq} onChange={setFreq} options={[["annual", "Annual"], ["quarterly", "Quarterly"]]} />}
                </div>
            </div>
            {columns.length && rows.some(r => r.values.some(v => v != null))
                ? <StatementTable key={`${kind}-${f}-${mode}`} label={title} unit={mode === "growth" && isPnl ? "Growth, %" : "₹ crore"} columns={columns} rows={rows} D={D} C={C} />
                : <p className="stk-empty">{mode === "growth" && isPnl ? "Growth needs the same period a year earlier, and that isn't available yet." : `No ${f} ${title.toLowerCase()} is available for this stock yet.`}</p>}
        </section>
    );
}

// Table view of the ratio cards: one row per ratio, columns are the union of their periods.
export function RatioTable({ cards, D, C, lowerBetter, neutral }) {
    const { columns, rows } = useMemo(() => {
        const isNow = l => l === "TTM" || l === "Latest";
        const labels = [...new Set(cards.flatMap(c => c.labels.filter(l => !isNow(l))))].sort();
        const columns = [...labels.map(l => ({ key: l, label: l })), { key: "now", label: "Latest", latest: true }];
        const rows = cards.map(c => {
            const at = new Map(c.labels.map((l, i) => [isNow(l) ? "now" : l, c.series[i]]));
            const s = String(c.value);
            return {
                key: c.title, label: c.title, kind: s.endsWith("%") ? "pct" : s.endsWith("d") ? "days" : "x",
                good: neutral.has(c.title) ? undefined : lowerBetter.has(c.title) ? "down" : "up",
                values: columns.map(col => num(at.get(col.key))),
            };
        });
        return { columns, rows };
    }, [cards, lowerBetter, neutral]);
    const days = rows.length > 0 && rows.every(r => r.kind === "days");
    return <StatementTable label="Ratios by year" unit={days ? "Days" : "Ratio"} columns={columns} rows={rows} D={D} C={C} />;
}

// ─── VALUATION HISTORY ────────────────────────────────────────────────────────
// Closing price on or just before each financial year-end, from the daily price table.
const PRICE_CACHE = new Map(); // "SYM|2025-03-31" -> close
async function yearEndPrice(sym, period, signal) {
    const key = `${sym}|${period}`;
    if (PRICE_CACHE.has(key)) return PRICE_CACHE.get(key);
    const end = String(period).slice(0, 10), from = new Date(`${end}T00:00:00Z`);
    if (isNaN(from)) return null;
    from.setUTCDate(from.getUTCDate() - 12);
    const range = `&date=lte.${end}&date=gte.${from.toISOString().slice(0, 10)}&select=date,close&order=date.desc&limit=1`;
    const enc = encodeURIComponent(sym);
    for (const path of [`stock_prices_daily?ticker=eq.${enc}&exchange=eq.NSE`, `stock_prices?ticker=eq.${enc}`]) {
        const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}${range}`, { headers: HEADERS, signal });
        if (!r.ok) continue;
        const close = num((await r.json())?.[0]?.close);
        if (close != null) { PRICE_CACHE.set(key, close); return close; }
    }
    return null;
}

export function useValuationHistory({ symbol, fin, raw }) {
    const inc = useMemo(() => byPeriod(fin?.incAnn), [fin]);
    const [prices, setPrices] = useState(null);
    useEffect(() => {
        setPrices(null);
        if (!symbol || !inc.length) return undefined;
        const ac = new AbortController();
        Promise.all(inc.map(p => yearEndPrice(symbol, p._period, ac.signal).catch(() => null)))
            .then(list => { if (!ac.signal.aborted) setPrices(list); });
        return () => ac.abort();
    }, [symbol, inc]);

    return useMemo(() => {
        const r = v => num(raw?.[v]);
        const shares = div(raw?.market_cap_cr, raw?.current_price); // crore shares, today's count
        const match = (rows, p) => (rows || []).find(x => year(x._period) === year(p)) || null;
        const pos = (a, b) => (num(b) != null && b > 0 ? div(a, b) : null); // a multiple of a loss means nothing
        const hist = inc.map((p, i) => {
            const price = prices?.[i] ?? null, mcap = price != null && shares ? price * shares : null;
            const bs = match(fin?.bsAnn, p._period), cf = match(fin?.cfAnn, p._period);
            const book = num(bs?.TotalAssets) != null && num(bs?.TotalLiabilities) != null ? bs.TotalAssets - bs.TotalLiabilities : num(bs?.TotalEquity);
            const debt = num(bs?.TotalDebt) ?? Number(bs?.LongTermDebt ?? 0) + Number(bs?.BorrowingsCurrent ?? 0);
            const cash = num(bs?.CashAndShortTerm) ?? Number(bs?.Cash ?? 0) + Number(bs?.ShortTermInvestments ?? 0);
            const ev = mcap != null && bs ? mcap + debt + Number(bs.NonControllingInterest ?? 0) - cash : null;
            return { price, mcap, pe: pos(price, p.EPS), pb: pos(mcap, book), ps: pos(mcap, p.Revenue), ev: pos(ev, ebitda(p)), pocf: pos(mcap, cf?.OperatingCF), pfcf: pos(mcap, cf?.FreeCF) };
        });
        const now = { price: r("current_price"), mcap: r("market_cap_cr"), pe: r("pe"), pb: r("pb"), ps: r("ps"), ev: r("ev_ebitda"), pocf: r("price_ocf"), pfcf: r("price_fcf") };
        const row = (key, label, kind, extra) => ({ key, label, kind, ...extra, values: [...hist.map(h => h[key]), now[key]] });
        const pes = hist.map(h => h.pe).filter(v => v != null);
        return {
            status: prices == null && inc.length ? "loading" : hist.some(h => h.price != null) ? "ready" : "none",
            columns: [...inc.map(p => ({ key: p._period, label: `FY${String(p._period).slice(2, 4)}` })), { key: "now", label: "Now", latest: true }],
            rows: [
                row("pe", "P/E", "x", { section: "Earnings and sales", level: "total" }), row("ev", "EV / EBITDA", "x"), row("ps", "P/S", "x"),
                row("pb", "P/B", "x", { section: "Assets and cash" }), row("pocf", "Price / operating cash flow", "x"), row("pfcf", "Price / free cash flow", "x"),
                row("price", "Share price (₹)", "cr", { section: "Price" }), row("mcap", "Market cap (₹ Cr)", "cr"),
            ],
            labels: [...inc.map(p => `FY${String(p._period).slice(2, 4)}`), "Now"],
            pe: [...hist.map(h => h.pe), now.pe], ev: [...hist.map(h => h.ev), now.ev],
            avgPe: pes.length >= 3 ? pes.reduce((a, b) => a + b, 0) / pes.length : null, years: pes.length,
        };
    }, [inc, prices, fin, raw]);
}

// ─── SHAREHOLDING HISTORY ─────────────────────────────────────────────────────
const HOLDING_CACHE = new Map();
const HOLDERS = [["promoter", "Promoters"], ["fii", "FIIs"], ["dii", "DIIs"], ["public_retail", "Public"]];
const toHolding = e => {
    const period = e?.period || e?.period_date || e?.date;
    if (!period || isNaN(Date.parse(String(period).slice(0, 10)))) return null;
    return { _period: String(period).slice(0, 10), promoter: num(e.promoter), fii: num(e.fii), dii: num(e.dii), public_retail: num(e.public_retail) };
};
async function loadHoldings(sym, signal) {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/get_company_shareholding_ticker`, {
        method: "POST", headers: { ...HEADERS, "Content-Type": "application/json" }, body: JSON.stringify({ p_ticker: sym }), signal,
    });
    if (r.ok) {
        const payload = await r.json(), row = Array.isArray(payload) ? payload[0] : payload;
        const merged = new Map();
        for (const e of [...(row?.yearly_history || []), ...(row?.quarterly_history || [])].map(toHolding).filter(Boolean)) merged.set(e._period, e);
        if (merged.size) return byPeriod([...merged.values()]);
    }
    // Nothing stored for this stock: ask the edge function, which fetches once and saves it.
    const f = await fetch(`${SUPABASE_URL}/functions/v1/fetch-shareholding`, {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${SUPABASE_ANON_KEY}` }, body: JSON.stringify({ ticker: sym }), signal,
    });
    const j = await f.json();
    if (!f.ok || j.error) throw new Error(j.error || `HTTP ${f.status}`);
    return byPeriod((j.rows || []).map(toHolding).filter(Boolean));
}

export function useHoldingHistory(symbol) {
    const [st, setSt] = useState(() => (HOLDING_CACHE.has(symbol) ? { status: "ready", rows: HOLDING_CACHE.get(symbol) } : { status: "loading", rows: [] }));
    useEffect(() => {
        if (!symbol) return undefined; // the ownership page isn't open yet
        if (HOLDING_CACHE.has(symbol)) { setSt({ status: "ready", rows: HOLDING_CACHE.get(symbol) }); return undefined; }
        const ac = new AbortController();
        setSt({ status: "loading", rows: [] });
        loadHoldings(symbol, ac.signal)
            .then(rows => { if (ac.signal.aborted) return; HOLDING_CACHE.set(symbol, rows); setSt({ status: rows.length ? "ready" : "none", rows }); })
            .catch(() => { if (!ac.signal.aborted) setSt({ status: "none", rows: [] }); });
        return () => ac.abort();
    }, [symbol]);
    return st;
}

const fiscal = p => Number(year(p)) + (Number(String(p).slice(5, 7)) >= 4 ? 1 : 0); // FY it ends in
// One row per financial year: the March filing, or the latest one while the year is still running.
export function holdingView(rows, view) {
    if (view === "quarterly") return rows.slice(-12).map(r => ({ ...r, label: periodLabel(r._period) }));
    const fy = new Map();
    rows.forEach(r => fy.set(fiscal(r._period), r)); // rows are oldest first, so the last filing of each year wins
    return [...fy.entries()].map(([y, r]) => ({ ...r, label: `FY${String(y).slice(2)}` }));
}

export function HoldingCard({ st, D, C }) {
    const [view, setView] = useState("quarterly");
    const list = useMemo(() => holdingView(st.rows, view), [st.rows, view]);
    return (
        <section className="stk-card" aria-label="Shareholding history">
            <div className="stk-card-head">
                <div><h3>Shareholding history</h3><p>{view === "quarterly" ? "The last 12 filings." : "Holding at the end of each financial year."}</p></div>
                <Seg label="Period" value={view} onChange={setView} options={[["quarterly", "Quarterly"], ["yearly", "Yearly"]]} />
            </div>
            {st.status === "loading" ? <div className="stk-skel" style={{ height: 190 }} /> : list.length
                ? <StatementTable key={view} label="Shareholding history" unit="% of shares" D={D} C={C} columns={list.map(r => ({ key: r._period, label: r.label }))}
                    rows={HOLDERS.map(([key, label]) => ({ key, label, kind: "hold", good: key === "public_retail" ? undefined : "up", values: list.map(r => r[key]) }))} />
                : <p className="stk-empty">Past filings aren't available for this stock yet.</p>}
        </section>
    );
}

// ─── KEY RATIOS (reader picks which ones to show) ─────────────────────────────
const KEY_GROUPS = [
    ["Valuation", [["market_cap_cr", "Market cap", "crs"], ["current_price", "Price", "inr"], ["pe", "P/E", "x"], ["ps", "P/S", "x"], ["pb", "P/B", "x"], ["eps", "EPS (TTM)", "inr"], ["face_value", "Face value", "inr"], ["ev_ebitda", "EV / EBITDA", "x"], ["peg", "PEG", "x"], ["price_ocf", "Price / OCF", "x"], ["price_fcf", "Price / FCF", "x"], ["div_yld", "Dividend yield", "pct"]]],
    ["Returns and margins", [["roe", "ROE", "pct"], ["roce", "ROCE", "pct"], ["roa", "ROA", "pct"], ["gpm", "Gross margin", "pct"], ["ebitda_margin", "EBITDA margin", "pct"], ["ebit_margin", "EBIT margin", "pct"], ["pat_margin", "Net margin", "pct"]]],
    ["Balance sheet", [["debt_eq", "Debt / equity", "x"], ["lt_debt_eq", "Long-term D/E", "x"], ["st_debt_eq", "Short-term D/E", "x"], ["icr", "Interest cover", "x"], ["current_ratio", "Current ratio", "x"], ["quick_ratio", "Quick ratio", "x"], ["asset_turnover", "Asset turnover", "x"], ["inv_turnover", "Inventory turnover", "x"]]],
    ["Growth, TTM vs last year", [["sales_growth", "Sales growth", "pct"], ["ebitda_growth", "EBITDA growth", "pct"], ["ebit_growth", "EBIT growth", "pct"], ["eps_growth", "EPS growth", "pct"]]],
    ["Holding", [["promoter_pct", "Promoters", "pct"], ["fii_pct", "FIIs", "pct"], ["dii_pct", "DIIs", "pct"]]],
];
const KEY_DEFS = KEY_GROUPS.flatMap(g => g[1]);
const KEY_DEFAULT = ["ps", "pb", "ev_ebitda", "eps", "ebitda_margin", "pat_margin", "current_ratio", "div_yld"];
const KEY_STORE = "sb_ratio_keys"; // same key the old research page used, so saved picks carry over
const fmtKey = (v, kind) => {
    const x = num(v);
    if (x == null) return "–";
    if (kind === "crs") return `₹${Math.round(x).toLocaleString("en-IN")} Cr`;
    if (kind === "inr") return `₹${x.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
    return `${x.toFixed(2)}${kind === "pct" ? "%" : "x"}`;
};
export function KeyRatios({ values }) {
    const [keys, setKeys] = useState(() => {
        try { const s = JSON.parse(localStorage.getItem(KEY_STORE)); if (Array.isArray(s) && s.length) return s.map(k => (k === "opm" ? "ebit_margin" : k)); } catch { /* storage unavailable */ }
        return KEY_DEFAULT;
    });
    const [edit, setEdit] = useState(false);
    const save = next => { setKeys(next); try { localStorage.setItem(KEY_STORE, JSON.stringify(next)); } catch { /* storage unavailable */ } };
    const picked = KEY_DEFS.filter(d => keys.includes(d[0]));
    return (
        <section className="stk-card" aria-label="Key ratios">
            <div className="stk-card-head">
                <div><h3>Key ratios</h3><p>{edit ? "Pick the ratios you want on every stock." : "Your selection, shown on every stock."}</p></div>
                <div className="stk-controls">
                    {edit && <button type="button" className="ptd-peer-pill" onClick={() => save(KEY_DEFAULT)}>Reset</button>}
                    <button type="button" className="ptd-peer-pill" data-on={edit ? "1" : "0"} aria-expanded={edit} onClick={() => setEdit(e => !e)}>{edit ? "Done" : "Edit ratios"}</button>
                </div>
            </div>
            {edit && (
                <div className="stk-picker">
                    {KEY_GROUPS.map(([g, defs]) => (
                        <fieldset key={g}><legend>{g}</legend>
                            {defs.map(([k, l]) => <button key={k} type="button" className="ptd-peer-pill" data-on={keys.includes(k) ? "1" : "0"} aria-pressed={keys.includes(k)}
                                onClick={() => save(keys.includes(k) ? keys.filter(x => x !== k) : [...keys, k])}>{l}</button>)}
                        </fieldset>
                    ))}
                </div>
            )}
            {picked.length ? <dl className="stk-keys">{picked.map(([k, l, kind]) => <div key={k}><dt>{l}</dt><dd>{fmtKey(values[k], kind)}</dd></div>)}</dl>
                : <p className="stk-empty">No ratios selected. Use Edit ratios to add some.</p>}
        </section>
    );
}
