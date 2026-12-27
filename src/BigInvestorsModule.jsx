import { useCallback, useEffect, useMemo, useRef, useState } from "react";

// FinEdge › Big Investors. Reads mv_investor_summary, mv_investor_portfolio,
// mv_investor_changes and mv_shared_holdings (signed-in users only), which
// 06_fast_page.sql creates and updates every night.
const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;
const MONO = "'IBM Plex Mono', monospace";
const PAGE = 1000;                       // Supabase returns at most 1000 rows per request
const CACHE_MS = 30 * 60 * 1000;         // older copies are still shown while new data loads
const STORE = "te-big-investors:";
const cache = new Map();                 // path -> { at, user, data }

// The list page's data is also kept in the browser, so it opens at once after a reload
function lookup(path, user) {
    let hit = cache.get(path);
    if (!hit && LIST_PATHS.includes(path)) {
        try { hit = JSON.parse(localStorage.getItem(STORE + LIST_PATHS.indexOf(path))); } catch { hit = null; }
        if (hit && hit.path === path && Array.isArray(hit.data)) cache.set(path, hit); else hit = null;
    }
    return hit && hit.user === user ? hit : null;
}
function remember(path, user, data) {
    const hit = { at: Date.now(), user, path, data };
    cache.set(path, hit);
    if (LIST_PATHS.includes(path)) {
        try { localStorage.setItem(STORE + LIST_PATHS.indexOf(path), JSON.stringify(hit)); } catch { /* storage full or blocked */ }
    }
    return data;
}
const SUMMARY_PATH = "mv_investor_summary?select=*&order=investor_id";
const LIST_PATHS = [
    SUMMARY_PATH,
    "mv_investor_changes?select=investor_id,symbol,quarter_end,pct,prev_pct,pct_change,status&is_latest=eq.true&status=not.in.(unchanged,first_on_record)&order=investor_id,symbol",
    "mv_shared_holdings?select=*&order=symbol",
];

const num = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const fmtCr = (v) => {
    const n = num(v);
    if (n === null) return "\u2014";
    return `\u20B9${n.toLocaleString("en-IN", { maximumFractionDigits: n < 100 ? 1 : 0 })} Cr`;
};
const fmtPct = (v, d = 2) => (num(v) === null ? "\u2014" : `${num(v).toFixed(d)}%`);
const fmtDelta = (v) => (num(v) === null ? "\u2014" : `${num(v) > 0 ? "+" : num(v) < 0 ? "\u2212" : ""}${Math.abs(num(v)).toFixed(2)}`);
const fmtQuarter = (iso) => {
    if (!iso) return "\u2014";
    const [y, m, d] = String(iso).split("-").map(Number);
    // a filing made between quarters shows its full date
    return `${m % 3 === 0 && d >= 30 ? "" : `${d} `}${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1]} ${y}`;
};
const initials = (name) => String(name || "?").split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join("").toUpperCase();

const STATUS = {
    new_or_crossed_1pct: { label: "New / above 1%", tone: "pos" },
    increased: { label: "Increased", tone: "pos" },
    reduced: { label: "Reduced", tone: "neg" },
    below_1pct_or_exited: { label: "Below 1% or exited", tone: "neg" },
    unchanged: { label: "Unchanged", tone: "flat" },
    first_on_record: { label: "First record", tone: "flat" },
};

async function readAll(path, getToken) {
    const token = await getToken();
    if (!token) throw new Error("Not signed in");
    const rows = [];
    for (let offset = 0; ; offset += PAGE) {
        const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}&limit=${PAGE}&offset=${offset}`, {
            headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` },
        });
        if (!r.ok) throw new Error(`${path.split("?")[0]}: ${r.status} ${await r.text()}`);
        const part = await r.json();
        rows.push(...part);
        if (part.length < PAGE) return rows;
    }
}

// Loads one or more queries together. Shows the saved copy at once if there is one,
// and fetches again in the background when that copy is old.
function useRows(paths, getToken, userId) {
    const key = paths.join("|");
    const tokenRef = useRef(getToken);
    tokenRef.current = getToken;
    const saved = () => {
        const hits = key.split("|").map(p => lookup(p, userId));
        return hits.every(Boolean) ? hits.map(h => h.data) : null;
    };
    const [state, setState] = useState(() => ({ key, data: saved(), error: false }));
    const [attempt, setAttempt] = useState(0);
    useEffect(() => {
        let live = true;
        const have = saved();
        setState({ key, data: have, error: false });
        Promise.all(key.split("|").map(p => {
            const hit = lookup(p, userId);
            if (hit && Date.now() - hit.at < CACHE_MS) return hit.data;
            return readAll(p, () => tokenRef.current()).then(data => remember(p, userId, data));
        }))
            .then(data => { if (live) setState({ key, data, error: false }); })
            .catch(e => { console.error("Big investors:", e); if (live && !have) setState({ key, data: null, error: true }); });
        return () => { live = false; };
    }, [key, userId, attempt]);              // eslint-disable-line react-hooks/exhaustive-deps
    const current = state.key === key;
    return { data: current ? state.data : null, error: current && state.error, retry: () => setAttempt(a => a + 1) };
}

// The open investor lives in the URL (?investor=slug), so Back and shared links work
const slugFromUrl = () => new URLSearchParams(window.location.search).get("investor");
function useInvestorSlug() {
    const [slug, setSlug] = useState(slugFromUrl);
    useEffect(() => {
        const sync = () => setSlug(slugFromUrl());
        window.addEventListener("popstate", sync);
        return () => window.removeEventListener("popstate", sync);
    }, []);
    const go = useCallback((next) => {
        window.history.pushState(null, "", window.location.pathname + (next ? `?investor=${encodeURIComponent(next)}` : ""));
        setSlug(next);
    }, []);
    return [slug, go];
}

const styles = (T) => `
.bi { flex:1; min-width:0; min-height:0; overflow:auto; background:${T.bg}; color:${T.text}; font-family:'IBM Plex Sans',sans-serif; }
.bi *, .bi *::before { box-sizing:border-box; }
.bi-in { max-width:1320px; margin:0 auto; padding:26px 24px 48px; display:flex; flex-direction:column; gap:20px; }
.bi button { font-family:inherit; color:inherit; }
.bi button:focus-visible, .bi input:focus-visible, .bi select:focus-visible { outline:2px solid ${T.accent}; outline-offset:2px; }
.bi-eye { font:600 10.5px/1 ${MONO}; letter-spacing:.16em; text-transform:uppercase; color:${T.accent}; }
.bi-h1 { font-size:30px; font-weight:600; letter-spacing:-.035em; line-height:1.1; margin:10px 0 0; }
.bi-sub { font-size:13.5px; line-height:1.6; color:${T.subtext}; margin:8px 0 0; max-width:680px; }
.bi-kpis { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:12px; }
.bi-kpi { min-width:0; padding:14px 16px; border-radius:14px; border:1px solid ${T.border}; background:${T.card}; box-shadow:${T.shadowSm || "none"}; }
.bi-kpi-l { font-size:12px; font-weight:600; color:${T.subtext}; }
.bi-kpi-v { font:600 22px/1.15 ${MONO}; letter-spacing:-.035em; margin-top:8px; font-variant-numeric:tabular-nums; }
.bi-kpi-s { font-size:12px; color:${T.muted}; margin-top:6px; line-height:1.4; }
.bi-bar { display:flex; gap:10px; align-items:center; justify-content:space-between; flex-wrap:wrap; }
.bi-tabs { display:flex; gap:4px; padding:4px; border-radius:11px; border:1px solid ${T.border}; background:${T.cardAlt}; }
.bi-tab { border:0; background:none; padding:8px 14px; min-height:36px; border-radius:8px; font-size:13px; font-weight:600; color:${T.subtext} !important; cursor:pointer; white-space:nowrap; }
.bi-tab[aria-selected=true] { background:${T.card}; color:${T.text} !important; box-shadow:0 0 0 1px ${T.border}; }
.bi-tools { display:flex; gap:8px; flex:0 1 auto; min-width:0; }
.bi-input { height:38px; min-width:0; border-radius:9px; border:1px solid ${T.inputBorder || T.border}; background:${T.inputBg || T.card}; color:${T.text}; padding:0 12px; font:500 13px 'IBM Plex Sans',sans-serif; }
.bi-card { border:1px solid ${T.border}; border-radius:14px; background:${T.card}; overflow:hidden; }
.bi-card-h { padding:15px 18px; border-bottom:1px solid ${T.borderSubtle}; }
.bi-card-h h2 { margin:0; font-size:15px; font-weight:600; letter-spacing:-.01em; }
.bi-card-h p { margin:4px 0 0; font-size:12.5px; line-height:1.5; color:${T.subtext}; }
.bi-scroll { overflow-x:auto; }
.bi-table { width:100%; border-collapse:collapse; font-size:13px; }
.bi-table th { text-align:left; font-size:12px; font-weight:600; color:${T.subtext}; background:${T.tableHead || T.cardAlt}; padding:0 14px; height:38px; white-space:nowrap; border-bottom:1px solid ${T.border}; }
.bi-table td { padding:11px 14px; border-bottom:1px solid ${T.borderSubtle}; vertical-align:middle; }
.bi-table tbody tr:last-child td { border-bottom:0; }
.bi-table tbody tr:hover td { background:${T.tableHover || T.hover}; }
.bi-table .r { text-align:right; }
.bi-n { font-family:${MONO}; font-variant-numeric:tabular-nums; white-space:nowrap; }
.bi-sort { border:0; background:none; padding:0; font:inherit; cursor:pointer; min-height:36px; }
.bi-link { border:0; background:none; padding:0; text-align:left; cursor:pointer; font-size:13.5px; font-weight:600; min-height:32px; }
.bi-link:hover .bi-t { text-decoration:underline; text-underline-offset:3px; }
.bi-who { display:flex; align-items:center; gap:11px; }
.bi-av { flex:none; width:34px; height:34px; border-radius:10px; display:grid; place-items:center; font:600 12px ${MONO}; color:${T.accent}; background:${T.accentFill || T.mutedFill}; }
.bi-m { display:block; font-size:12px; font-weight:400; color:${T.muted}; margin-top:2px; }
.bi-pos { color:${T.posText}; } .bi-neg { color:${T.negText}; } .bi-flat { color:${T.subtext}; }
.bi-tag { display:inline-block; padding:3px 8px; border-radius:6px; font-size:12px; font-weight:600; white-space:nowrap; background:${T.mutedFill}; }
.bi-tag.bi-pos { background:${T.posFill}; } .bi-tag.bi-neg { background:${T.negFill}; }
.bi-two { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1fr); gap:16px; align-items:start; }
.bi-sec { padding:14px 18px 18px; display:flex; flex-direction:column; gap:12px; }
.bi-sec-r { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:5px 12px; font-size:13px; }
.bi-track { grid-column:1/-1; height:7px; border-radius:4px; background:${T.mutedFill}; overflow:hidden; }
.bi-track i { display:block; height:100%; border-radius:4px; background:${T.accent}; }
.bi-btn { border:1px solid ${T.border}; background:${T.card}; border-radius:9px; min-height:38px; padding:0 14px; font-size:13px; font-weight:600; cursor:pointer; }
.bi-btn:hover { border-color:${T.borderStrong}; }
.bi-btn.primary { background:${T.accent}; border-color:${T.accent}; color:${T.card} !important; }
.bi-empty { padding:44px 22px; text-align:center; }
.bi-empty h2 { margin:0; font-size:16px; font-weight:600; }
.bi-empty p { margin:8px auto 0; max-width:440px; font-size:13.5px; line-height:1.6; color:${T.subtext}; }
.bi-empty .bi-btn { margin-top:16px; }
.bi-note { font-size:12.5px; line-height:1.65; color:${T.subtext}; margin:0; max-width:860px; }
.bi-sk { height:52px; border-bottom:1px solid ${T.borderSubtle}; background:linear-gradient(90deg,transparent,${T.mutedFill},transparent); background-size:200% 100%; animation:bi-sh 1.4s linear infinite; }
@keyframes bi-sh { from { background-position:200% 0; } to { background-position:-200% 0; } }
@media (prefers-reduced-motion:reduce) { .bi-sk { animation:none; } }
@media (max-width:820px) {
  .bi-in { padding:18px 12px 96px; gap:16px; }
  .bi-h1 { font-size:24px; }
  .bi-kpis { grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; }
  .bi-kpi { padding:12px 13px; } .bi-kpi-v { font-size:18px; }
  .bi-two { grid-template-columns:minmax(0,1fr); }
  .bi-tabs { width:100%; } .bi-tab { flex:1 1 auto; padding:8px 6px; font-size:12.5px; }
  .bi-tools { width:100%; } .bi-tools > * { flex:1 1 0; } .bi-input { height:44px; font-size:16px; }
  .bi-table thead { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); }
  .bi-table, .bi-table tbody { display:block; }
  .bi-table tr { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1fr); gap:9px 14px; padding:13px 14px; border-bottom:1px solid ${T.borderSubtle}; }
  .bi-table tbody tr:last-child { border-bottom:0; }
  .bi-table td { display:block; padding:0; border:0; min-width:0; }
  .bi-table tbody tr:hover td { background:none; }
  .bi-table td.lead { grid-column:1/-1; }
  .bi-table .r { text-align:left; }
  .bi-table td[data-l]::before { content:attr(data-l); display:block; font:500 12px 'IBM Plex Sans',sans-serif; color:${T.muted}; margin-bottom:2px; }
}`;

const Status = ({ s }) => {
    const d = STATUS[s] || { label: s || "\u2014", tone: "flat" };
    return <span className={`bi-tag bi-${d.tone}`}>{d.label}</span>;
};
const Delta = ({ v }) => {
    const n = num(v);
    return <span className={`bi-n ${n > 0 ? "bi-pos" : n < 0 ? "bi-neg" : "bi-flat"}`}>{fmtDelta(v)}</span>;
};
const Kpi = ({ l, v, s }) => <div className="bi-kpi"><div className="bi-kpi-l">{l}</div><div className="bi-kpi-v">{v}</div>{s ? <div className="bi-kpi-s">{s}</div> : null}</div>;
const Empty = ({ title, body, action, onAction }) => (
    <div className="bi-card bi-empty"><h2>{title}</h2><p>{body}</p>{action ? <button type="button" className="bi-btn primary" onClick={onAction}>{action}</button> : null}</div>
);
const Loading = () => <div className="bi-card" role="status" aria-label="Loading">{[0, 1, 2, 3, 4, 5].map(i => <div key={i} className="bi-sk" />)}</div>;
const LoadError = ({ retry }) => <Empty title="Could not load investor data" body="Check your connection and try again. If it keeps happening, please report it from the Contact page." action="Try again" onAction={retry} />;

function Stock({ symbol, name, sub, onOpen }) {
    return <button type="button" className="bi-link" onClick={() => onOpen(symbol)}><span className="bi-t">{symbol}</span>{name || sub ? <span className="bi-m">{[name, sub].filter(Boolean).join(" \u00B7 ")}</span> : null}</button>;
}

// Stake % over the quarters on file. A gap means the name was not disclosed.
function StakeLine({ points, T }) {
    if (points.length < 2) return <span className="bi-flat">{"\u2014"}</span>;
    const W = 92, H = 26, vals = points.map(p => num(p.pct)), max = Math.max(...vals.map(v => v ?? 0)), min = Math.min(...vals.map(v => v ?? 0));
    const x = i => 3 + (i * (W - 6)) / (points.length - 1), y = v => (max === min ? H / 2 : H - 4 - ((v - min) / (max - min)) * (H - 8));
    let d = "", pen = false;
    vals.forEach((v, i) => { if (v === null) { pen = false; return; } d += `${pen ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`; pen = true; });
    const last = vals.length - 1;
    const text = points.map(p => `${fmtQuarter(p.quarter_end)}: ${num(p.pct) === null ? "not disclosed" : fmtPct(p.pct)}`).join(", ");
    return <svg width={W} height={H} role="img" aria-label={text}><title>{text}</title><path d={d} fill="none" stroke={T.accent} strokeWidth="1.75" strokeLinejoin="round" strokeLinecap="round" />{vals[last] !== null ? <circle cx={x(last)} cy={y(vals[last])} r="2.75" fill={T.accent} /> : null}</svg>;
}

const Coverage = () => (
    <p className="bi-note">
        Compiled from quarterly shareholding filings on NSE. Only stakes of 1% or more are named in filings, and only companies above about {"\u20B9"}500 Cr market cap are tracked,
        so these are disclosed holdings, not full portfolios or net worth. Value is the filed stake at the latest market cap. Stakes held as a company's promoter are listed but not added to the totals. Stakes held through family members or companies count only when they have been linked. Not investment advice.
    </p>
);

function InvestorList({ getToken, userId, onOpen, onTicker }) {
    const { data, error, retry } = useRows(LIST_PATHS, getToken, userId);
    const [tab, setTab] = useState("investors");
    const [q, setQ] = useState("");
    const [sort, setSort] = useState("value_cr");
    const [investors, moves, shared] = data || [[], [], []];
    const byId = useMemo(() => new Map(investors.map(i => [i.investor_id, i])), [investors]);
    const needle = q.trim().toLowerCase();
    const rows = useMemo(() => investors
        .filter(i => i.stocks > 0 || i.below_1pct_or_exited > 0)
        .filter(i => !needle || i.name.toLowerCase().includes(needle))
        .sort((a, b) => (sort === "name" ? 0 : (num(b[sort]) ?? -1) - (num(a[sort]) ?? -1)) || a.name.localeCompare(b.name)), [investors, needle, sort]);
    const moveRows = useMemo(() => moves
        .map(m => ({ ...m, who: byId.get(m.investor_id) }))
        .filter(m => m.who && (!needle || m.who.name.toLowerCase().includes(needle) || m.symbol.toLowerCase().includes(needle)))
        .sort((a, b) => b.quarter_end.localeCompare(a.quarter_end) || Math.abs(num(b.pct_change)) - Math.abs(num(a.pct_change))), [moves, byId, needle]);
    const sharedRows = useMemo(() => shared
        .filter(s => !needle || [s.symbol, s.company_name, ...(s.names || [])].some(x => String(x || "").toLowerCase().includes(needle)))
        .sort((a, b) => b.investors - a.investors || num(b.combined_pct) - num(a.combined_pct)), [shared, needle]);
    const latest = investors.reduce((m, i) => (i.latest_quarter > m ? i.latest_quarter : m), "");
    const sum = k => investors.reduce((t, i) => t + (num(i[k]) || 0), 0);
    const TABS = [["investors", "Investors"], ["moves", "Latest moves"], ["shared", "Held by several"]];

    return (
        <>
            <header>
                <div className="bi-eye">FinEdge {"\u00B7"} Big Investors</div>
                <h1 className="bi-h1">What big investors hold</h1>
                <p className="bi-sub">Disclosed stakes of well-known investors, and what they added or cut in the latest quarter.</p>
            </header>
            {error ? <LoadError retry={retry} /> : !data ? <Loading /> : !investors.length ? (
                <Empty title="No investors yet" body="Investor portfolios will appear here once they have been added." />
            ) : (
                <>
                    <div className="bi-kpis">
                        <Kpi l="Investors tracked" v={investors.length} s={latest ? `Filings up to ${fmtQuarter(latest)}` : "Waiting for filings"} />
                        <Kpi l="New stakes" v={sum("new_stocks")} s="New, or moved above 1%" />
                        <Kpi l="Stakes increased" v={sum("increased")} s="Versus the previous quarter" />
                        <Kpi l="Stakes reduced" v={sum("reduced")} s={`Another ${sum("below_1pct_or_exited")} fell below 1% or exited`} />
                    </div>
                    <div className="bi-bar">
                        <div className="bi-tabs" role="tablist" aria-label="Views">
                            {TABS.map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={tab === id} className="bi-tab" onClick={() => setTab(id)}>{label}</button>)}
                        </div>
                        <div className="bi-tools">
                            <input className="bi-input" type="search" value={q} onChange={e => setQ(e.target.value)} placeholder={tab === "investors" ? "Find an investor" : "Investor or stock"} aria-label="Search" />
                            {tab === "investors" && (
                                <select className="bi-input" value={sort} onChange={e => setSort(e.target.value)} aria-label="Sort investors">
                                    <option value="value_cr">Highest value</option><option value="stocks">Most stocks</option><option value="new_stocks">Most new stakes</option><option value="name">Name</option>
                                </select>
                            )}
                        </div>
                    </div>
                    {tab === "investors" && (rows.length ? (
                        <div className="bi-card bi-scroll"><table className="bi-table">
                            <thead><tr><th>Investor</th><th className="r">Disclosed value</th><th className="r">Stocks</th><th className="r">Largest holding</th><th className="r">New</th><th className="r">Increased</th><th className="r">Reduced</th></tr></thead>
                            <tbody>{rows.map(i => (
                                <tr key={i.investor_id}>
                                    <td className="lead"><button type="button" className="bi-link bi-who" onClick={() => onOpen(i.slug)}><span className="bi-av" aria-hidden="true">{initials(i.name)}</span><span><span className="bi-t">{i.name}</span>{i.stocks_without_value > 0 ? <span className="bi-m">{i.stocks_without_value} without a market cap</span> : null}</span></button></td>
                                    <td className="r bi-n" data-l="Disclosed value">{fmtCr(i.value_cr)}{i.promoter_stocks > 0 ? <span className="bi-m">+ {fmtCr(i.promoter_value_cr)} as promoter</span> : null}</td>
                                    <td className="r bi-n" data-l="Stocks">{i.stocks}</td>
                                    <td className="r bi-n" data-l="Largest holding">{fmtPct(i.largest_weight_pct, 0)}</td>
                                    <td className="r bi-n" data-l="New">{i.new_stocks}</td>
                                    <td className="r bi-n" data-l="Increased">{i.increased}</td>
                                    <td className="r bi-n" data-l="Reduced">{i.reduced}</td>
                                </tr>))}</tbody>
                        </table></div>
                    ) : <Empty title="No matching investors" body={needle ? "Try a shorter name." : "Holdings will appear once shareholding filings have loaded."} />)}
                    {tab === "moves" && (moveRows.length ? (
                        <div className="bi-card bi-scroll"><table className="bi-table">
                            <thead><tr><th>Stock</th><th>Investor</th><th>Move</th><th className="r">Stake</th><th className="r">Change (pts)</th><th className="r">Quarter</th></tr></thead>
                            <tbody>{moveRows.map(m => (
                                <tr key={`${m.investor_id}-${m.symbol}`}>
                                    <td><Stock symbol={m.symbol} onOpen={onTicker} /></td>
                                    <td><button type="button" className="bi-link" onClick={() => onOpen(m.who.slug)}><span className="bi-t">{m.who.name}</span></button></td>
                                    <td data-l="Move"><Status s={m.status} /></td>
                                    <td className="r bi-n" data-l="Stake">{num(m.pct) === null ? `was ${fmtPct(m.prev_pct)}` : fmtPct(m.pct)}</td>
                                    <td className="r" data-l="Change (pts)">{num(m.pct) === null || num(m.prev_pct) === null ? <span className="bi-flat">{"\u2014"}</span> : <Delta v={m.pct_change} />}</td>
                                    <td className="r bi-n" data-l="Quarter">{fmtQuarter(m.quarter_end)}</td>
                                </tr>))}</tbody>
                        </table></div>
                    ) : <Empty title="No moves to show" body="No tracked investor changed a disclosed stake that matches." />)}
                    {tab === "shared" && (sharedRows.length ? (
                        <div className="bi-card bi-scroll"><table className="bi-table">
                            <thead><tr><th>Stock</th><th>Held by</th><th className="r">Investors</th><th className="r">Combined stake</th></tr></thead>
                            <tbody>{sharedRows.map(s => (
                                <tr key={s.symbol}>
                                    <td className="lead"><Stock symbol={s.symbol} name={s.company_name} sub={s.sector} onOpen={onTicker} /></td>
                                    <td className="lead" data-l="Held by">{(s.names || []).join(", ")}</td>
                                    <td className="r bi-n" data-l="Investors">{s.investors}</td>
                                    <td className="r bi-n" data-l="Combined stake">{fmtPct(s.combined_pct)}</td>
                                </tr>))}</tbody>
                        </table></div>
                    ) : <Empty title="No shared holdings" body="No stock is held by two or more tracked investors right now." />)}
                </>
            )}
            <Coverage />
        </>
    );
}

function InvestorDetail({ slug, getToken, userId, onBack, onTicker, T }) {
    const who = useRows([SUMMARY_PATH], getToken, userId);      // already loaded when coming from the list
    const inv = who.data?.[0]?.find(i => i.slug === slug);
    return (
        <>
            <div><button type="button" className="bi-btn" onClick={onBack}>{"\u2190"} All investors</button></div>
            {who.error ? <LoadError retry={who.retry} /> : !who.data ? <Loading /> : !inv
                ? <Empty title="Investor not found" body="This investor is not tracked, or the link is out of date." action="See all investors" onAction={onBack} />
                : <Portfolio key={inv.investor_id} inv={inv} getToken={getToken} userId={userId} onTicker={onTicker} T={T} />}
            <Coverage />
        </>
    );
}

const COLS = [["symbol", "Stock"], ["value_cr", "Value"], ["weight_pct", "Weight"], ["pct", "Stake"], ["pct_change", "Change (pts)"]];
function Portfolio({ inv, getToken, userId, onTicker, T }) {
    const { data, error, retry } = useRows([
        `mv_investor_portfolio?select=*&investor_id=eq.${inv.investor_id}&order=symbol`,
        `mv_investor_changes?select=symbol,quarter_end,pct,prev_pct,status,is_latest&investor_id=eq.${inv.investor_id}&order=symbol,quarter_end`,
    ], getToken, userId);
    const [sort, setSort] = useState({ k: "value_cr", dir: -1 });
    const [held, history] = data || [[], []];
    const rows = useMemo(() => [...held].sort((a, b) => {
        if (sort.k === "symbol") return sort.dir * a.symbol.localeCompare(b.symbol);
        const x = num(a[sort.k]), y = num(b[sort.k]);
        if (x === null || y === null) return (x === null) - (y === null);      // blanks always last
        return sort.dir * (x - y) || a.symbol.localeCompare(b.symbol);
    }), [held, sort]);
    const lines = useMemo(() => {
        const m = new Map();
        history.forEach(h => m.set(h.symbol, [...(m.get(h.symbol) || []), h]));
        return m;
    }, [history]);
    const gone = history.filter(h => h.is_latest && h.status === "below_1pct_or_exited");
    const sectors = useMemo(() => {
        const m = new Map();
        held.filter(h => !h.is_promoter).forEach(h => { const s = h.sector || "Unknown", c = m.get(s) || { s, w: 0, n: 0 }; c.w += num(h.weight_pct) || 0; c.n += 1; m.set(s, c); });
        return [...m.values()].sort((a, b) => b.w - a.w);
    }, [held]);
    const top5 = [...held].map(h => num(h.weight_pct) || 0).sort((a, b) => b - a).slice(0, 5).reduce((t, v) => t + v, 0);
    const best = sectors[0];

    return (
        <>
            <header className="bi-who" style={{ alignItems: "flex-start", gap: 16 }}>
                <span className="bi-av" style={{ width: 52, height: 52, borderRadius: 14, fontSize: 17 }} aria-hidden="true">{initials(inv.name)}</span>
                <div style={{ minWidth: 0 }}>
                    <h1 className="bi-h1" style={{ marginTop: 0 }}>{inv.name}</h1>
                    <p className="bi-sub" style={{ marginTop: 6 }}>{inv.latest_quarter ? `Disclosed holdings, filings up to ${fmtQuarter(inv.latest_quarter)}` : "No current disclosed holdings"}</p>
                </div>
            </header>
            <div className="bi-kpis">
                <Kpi l="Disclosed value" v={fmtCr(inv.value_cr)} s={inv.promoter_stocks > 0 ? `Plus ${fmtCr(inv.promoter_value_cr)} held as promoter` : inv.stocks_without_value > 0 ? `Excludes ${inv.stocks_without_value} without a market cap` : "At latest market cap"} />
                <Kpi l="Stocks" v={inv.stocks} s="Stakes of 1% or more" />
                <Kpi l="Top 5 weight" v={data ? fmtPct(top5, 0) : "\u2026"} s="Share of disclosed value" />
                <Kpi l="This quarter" v={<><span className="bi-pos">{inv.new_stocks + inv.increased} up</span> <span className="bi-neg">{inv.reduced + inv.below_1pct_or_exited} down</span></>} s="New or increased, and reduced or exited" />
            </div>
            {error ? <LoadError retry={retry} /> : !data ? <Loading /> : (
                <>
                    {rows.length ? (
                        <section className="bi-card">
                            <div className="bi-card-h"><h2>Holdings</h2><p>Stake history shows up to the last eight filed quarters.</p></div>
                            <div className="bi-scroll"><table className="bi-table">
                                <thead><tr>
                                    {COLS.map(([k, label]) => (
                                        <th key={k} className={k === "symbol" ? "" : "r"} aria-sort={sort.k === k ? (sort.dir > 0 ? "ascending" : "descending") : "none"}>
                                            <button type="button" className="bi-sort" onClick={() => setSort(s => ({ k, dir: s.k === k ? -s.dir : k === "symbol" ? 1 : -1 }))}>{label}{sort.k === k ? (sort.dir > 0 ? " \u2191" : " \u2193") : ""}</button>
                                        </th>))}
                                    <th>Move</th><th>Stake history</th>
                                </tr></thead>
                                <tbody>{rows.map(h => (
                                    <tr key={h.symbol}>
                                        <td className="lead"><Stock symbol={h.symbol} name={h.company_name} sub={h.sector} onOpen={onTicker} /></td>
                                        <td className="r bi-n" data-l="Value">{fmtCr(h.value_cr)}</td>
                                        <td className="r bi-n" data-l="Weight">{fmtPct(h.weight_pct, 1)}</td>
                                        <td className="r bi-n" data-l="Stake">{fmtPct(h.pct)}</td>
                                        <td className="r" data-l="Change (pts)">{num(h.prev_pct) === null ? <span className="bi-flat">{"\u2014"}</span> : <Delta v={h.pct_change} />}</td>
                                        <td data-l="Move">{h.is_promoter ? <span className="bi-tag bi-flat" style={{ marginRight: 6 }}>Promoter</span> : null}<Status s={h.status} /></td>
                                        <td data-l="Stake history"><StakeLine points={(lines.get(h.symbol) || []).slice(-8)} T={T} /></td>
                                    </tr>))}</tbody>
                            </table></div>
                        </section>
                    ) : <Empty title="No disclosed holdings" body="This investor is not named with 1% or more in the latest filings of the companies we track." />}
                    <div className="bi-two">
                        {sectors.length > 0 && <section className="bi-card">
                            <div className="bi-card-h"><h2>Sector mix</h2><p>{best && best.w > 0 ? `${best.s} is the largest at ${fmtPct(best.w, 0)} of disclosed value.` : "Values are not available yet."}</p></div>
                            <div className="bi-sec">{sectors.map(s => (
                                <div key={s.s} className="bi-sec-r"><span>{s.s} <span className="bi-flat">({s.n})</span></span><span className="bi-n">{s.w > 0 ? fmtPct(s.w, 1) : "\u2014"}</span><div className="bi-track"><i style={{ width: `${Math.min(s.w, 100)}%` }} /></div></div>))}</div>
                        </section>}
                        <section className="bi-card">
                            <div className="bi-card-h"><h2>Below 1% or exited</h2><p>Named last quarter but not in the latest filing. The stake may have been sold, or may only have slipped under 1%.</p></div>
                            {gone.length ? <table className="bi-table"><tbody>{gone.map(g => (
                                <tr key={g.symbol}><td><Stock symbol={g.symbol} onOpen={onTicker} /></td><td className="r bi-n" data-l="Previous stake">was {fmtPct(g.prev_pct)}</td></tr>))}</tbody></table>
                                : <div className="bi-sec bi-flat">None in the latest quarter.</div>}
                        </section>
                    </div>
                </>
            )}
        </>
    );
}

export default function BigInvestorsModule({ T, session, getToken, onTickerClick, onLoginRequired }) {
    const [slug, go] = useInvestorSlug();
    const rootRef = useRef(null);
    useEffect(() => { if (rootRef.current) rootRef.current.scrollTop = 0; }, [slug]);
    const userId = session?.user?.id || (session ? "signed-in" : null);
    return (
        <div className="bi" ref={rootRef}>
            <style>{styles(T)}</style>
            <div className="bi-in">
                {!session ? (
                    <>
                        <header><div className="bi-eye">FinEdge {"\u00B7"} Big Investors</div><h1 className="bi-h1">What big investors hold</h1></header>
                        <Empty title="Sign in to see investor portfolios" body="Follow the disclosed stakes of well-known investors, quarter by quarter." action="Log in or sign up" onAction={onLoginRequired} />
                    </>
                ) : slug
                    ? <InvestorDetail key={slug} slug={slug} getToken={getToken} userId={userId} onBack={() => go(null)} onTicker={onTickerClick} T={T} />
                    : <InvestorList getToken={getToken} userId={userId} onOpen={go} onTicker={onTickerClick} />}
            </div>
        </div>
    );
}
