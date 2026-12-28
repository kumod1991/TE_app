import React, { useEffect, useMemo, useRef, useState } from "react";
import { concallRpc, dayName, pageLink, quarterName, quoteParts, topicTerm } from "./concallApi";

// ─── CONCALL SEARCH ───────────────────────────────────────────────────────────
// One page for the whole market: search what companies said on their calls, and see which topics are rising.
// Opened from FinEdge > Concall Search (/fundamentals/concalls) in App.jsx.
const SANS = "'IBM Plex Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
const EXAMPLES = ["data centre", "price increase", "US tariff", "capacity utilisation", "debt free"];
const PAGE = 20;
const SORTS = [["up", "Rising"], ["down", "Fading"], ["top", "Most discussed"]];

function lightness(hex) {
    const m = String(hex || "").match(/^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
    return m ? (0.299 * parseInt(m[1], 16) + 0.587 * parseInt(m[2], 16) + 0.114 * parseInt(m[3], 16)) / 255 : 1;
}
export function insightTheme(T = {}) {
    const bg = T.bg || "#f6f5f1", dark = T.isDark ?? lightness(bg) < 0.4;
    return {
        dark, bg, card: T.card || T.surface || (dark ? "#101a2c" : "#fff"), text: T.text || (dark ? "#f1f5f9" : "#0f172a"),
        sub: T.subtext || T.muted || (dark ? "#94a3b8" : "#5b677a"), line: T.border || (dark ? "rgba(148,163,184,0.18)" : "rgba(15,23,42,0.10)"),
        hover: dark ? "rgba(148,163,184,0.10)" : "rgba(15,23,42,0.045)", green: dark ? "#34d399" : "#0d7a5f", red: dark ? "#fb7185" : "#be2742",
        mark: dark ? "rgba(52,211,153,0.24)" : "rgba(13,122,95,0.15)", ink: dark ? "#e8eef7" : "#12203a", onInk: dark ? "#0c1628" : "#fff",
        shadow: T.shadow || (dark ? "none" : "0 1px 2px rgba(15,23,42,0.03), 0 18px 40px -28px rgba(15,23,42,0.18)"),
    };
}
export const Quote = ({ text }) => <>{quoteParts(text).map((p, i) => (p.hit ? <mark key={i}>{p.text}</mark> : <React.Fragment key={i}>{p.text}</React.Fragment>))}</>;

const pct = (n, total) => (total ? (n / total) * 100 : 0);
const whole = n => `${Math.round(n)}%`;
const points = n => (Math.round(n) === 0 ? "No change" : `${n > 0 ? "+" : "−"}${Math.abs(Math.round(n))} pts`);

function Bars({ values, label }) {
    const max = Math.max(...values, 1);
    return (
        <span className="cs-bars" role="img" aria-label={label}>
            {values.map((v, i) => <i key={i} data-last={i === values.length - 1 ? "1" : "0"} style={{ height: `${Math.max(8, (v / max) * 100)}%` }} />)}
        </span>
    );
}

function Topics({ sector, onSector, onPick }) {
    const [st, setSt] = useState({ status: "loading" });
    const [sort, setSort] = useState("up");
    const [all, setAll] = useState(false);
    const [turn, setTurn] = useState(0);
    useEffect(() => {
        const ac = new AbortController();
        setSt(s => ({ status: "loading", data: s.data }));
        concallRpc("concall_topics", { p_sector: sector || null }, ac.signal)
            .then(data => setSt({ status: "ready", data }))
            .catch(e => { if (!ac.signal.aborted) { console.warn("[TradeEdge] concall_topics failed:", e); setSt({ status: "error" }); } });
        return () => ac.abort();
    }, [sector, turn]);

    const seasons = st.data?.seasons || [];
    const rows = useMemo(() => {
        const n = seasons.length;
        const list = (st.data?.topics || []).map(t => {
            const share = t.companies.map((c, i) => pct(c, seasons[i].total));
            return { topic: t.topic, share, now: share[n - 1], count: t.companies[n - 1], q: n > 1 ? share[n - 1] - share[n - 2] : null, y: n > 4 ? share[n - 1] - share[n - 5] : null };
        });
        const move = r => r.y ?? r.q ?? 0;
        if (sort === "top") return list.sort((a, b) => b.now - a.now);
        return list.filter(r => (sort === "up" ? move(r) > 0 : move(r) < 0)).sort((a, b) => (sort === "up" ? move(b) - move(a) : move(a) - move(b)));
    }, [st.data, seasons, sort]);
    const last = seasons[seasons.length - 1];
    const shown = all ? rows : rows.slice(0, 12);

    return (
        <section className="cs-card">
            <div className="cs-head">
                <div>
                    <h2>What companies are talking about</h2>
                    {last && <p>Share of companies that raised each topic at least twice in their {quarterName(last.season)} call. {last.total} companies{sector ? ` in ${sector}` : ""}.</p>}
                </div>
                <div className="cs-tools">
                    <div className="cs-seg" role="group" aria-label="Sort topics">
                        {SORTS.map(([k, t]) => <button key={k} type="button" aria-pressed={sort === k} onClick={() => setSort(k)}>{t}</button>)}
                    </div>
                    <select aria-label="Sector" value={sector} onChange={e => onSector(e.target.value)}>
                        <option value="">All sectors</option>
                        {(st.data?.sectors || (sector ? [sector] : [])).map(s => <option key={s} value={s}>{s}</option>)}
                    </select>
                </div>
            </div>
            {st.status === "error" && <div className="cs-msg"><p>Couldn't load topics.</p><button type="button" className="cs-btn" onClick={() => setTurn(t => t + 1)}>Try again</button></div>}
            {st.status === "loading" && !st.data && <div className="cs-skel" role="status" aria-label="Loading topics" />}
            {st.data && !last && st.status === "ready" && <div className="cs-msg"><p>{sector ? `Not enough ${sector} calls have been read yet to compare topics.` : "Topics appear here once at least 40 companies' calls from a quarter have been read."}</p></div>}
            {last && (
                <div style={{ opacity: st.status === "loading" ? 0.55 : 1, transition: "opacity .15s" }}>
                    <table className="cs-topics">
                        <thead><tr><th>Topic</th><th className="cs-trend">{quarterName(seasons[0].season, true)} to {quarterName(last.season, true)}</th><th>Companies</th><th>vs last quarter</th><th>vs a year ago</th></tr></thead>
                        <tbody>
                            {shown.map(r => (
                                <tr key={r.topic}>
                                    <th scope="row"><button type="button" onClick={() => onPick(topicTerm(r.topic))}>{r.topic}</button></th>
                                    <td className="cs-trend"><Bars values={r.share} label={`${r.topic}: ${r.share.map(whole).join(", ")}`} /></td>
                                    <td><b>{whole(r.now)}</b><small>{r.count}</small></td>
                                    {[r.q, r.y].map((m, i) => <td key={i} data-dir={m == null || Math.round(m) === 0 ? "0" : m > 0 ? "1" : "-1"}>{m == null ? "–" : points(m)}</td>)}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                    {!rows.length && <div className="cs-msg"><p>No topic has moved that way.</p></div>}
                    {rows.length > 12 && <button type="button" className="cs-more" aria-expanded={all} onClick={() => setAll(v => !v)}>{all ? "Show fewer" : `Show all ${rows.length} topics`}</button>}
                </div>
            )}
        </section>
    );
}

function Results({ q, sector, onSector, onClear, onTickerClick }) {
    const [st, setSt] = useState({ status: "loading", rows: [] });
    const [turn, setTurn] = useState(0);
    const [more, setMore] = useState("idle");
    const key = `${q}|${sector}`, live = useRef(key);
    live.current = key;
    useEffect(() => {
        const ac = new AbortController();
        setSt({ status: "loading", rows: [] });
        setMore("idle");
        concallRpc("search_concalls", { p_q: q, p_sector: sector || null, p_offset: 0 }, ac.signal)
            .then(d => setSt(d.error ? { status: "vague", rows: [], text: d.error } : { status: "ready", head: d, rows: d.results }))
            .catch(e => { if (!ac.signal.aborted) { console.warn("[TradeEdge] search_concalls failed:", e); setSt({ status: "error", rows: [] }); } });
        return () => ac.abort();
    }, [q, sector, turn]);
    const loadMore = () => {
        const mine = key;
        setMore("loading");
        concallRpc("search_concalls", { p_q: q, p_sector: sector || null, p_offset: st.rows.length })
            .then(d => { if (live.current === mine) { setSt(s => ({ ...s, rows: [...s.rows, ...d.results.filter(r => !s.rows.some(x => x.symbol === r.symbol))] })); setMore("idle"); } })
            .catch(() => { if (live.current === mine) setMore("error"); });
    };

    if (st.status === "loading") return <div className="cs-skel tall" role="status" aria-label="Searching calls" />;
    if (st.status === "error") return <section className="cs-card cs-msg"><h2>The search didn't finish</h2><p>Check your connection, or use a more specific phrase.</p><button type="button" className="cs-btn" onClick={() => setTurn(t => t + 1)}>Try again</button></section>;
    if (st.status === "vague") return <section className="cs-card cs-msg"><h2>That's too general to search</h2><p>{st.text}</p></section>;
    const { companies, seasons, sectors } = st.head;
    const covered = seasons.length ? `${quarterName(seasons[0].season).replace(/ \d{4}$/, seasons[0].season.slice(0, 4) === seasons[seasons.length - 1].season.slice(0, 4) ? "" : "$&")}${seasons.length > 1 ? ` to ${quarterName(seasons[seasons.length - 1].season)}` : ` ${seasons[0].season.slice(0, 4)}`}` : "";
    if (!companies) return (
        <section className="cs-card cs-msg">
            <h2>No company said “{q}”</h2>
            <p>{seasons.length ? `Searched calls for ${covered}${sector ? ` in ${sector}` : ""}. Try fewer words or another spelling.` : "No call transcripts have been added to search yet."}</p>
            {sector && <button type="button" className="cs-btn" onClick={() => onSector("")}>Search all sectors</button>}
        </section>
    );
    return (
        <>
            <section className="cs-card cs-sum">
                <div>
                    <h2>{companies.toLocaleString("en-IN")} {companies === 1 ? "company" : "companies"} said “{q}”</h2>
                    <p>In calls for {covered}{sector ? `, ${sector} only` : ""}.</p>
                    <button type="button" className="cs-more" onClick={onClear}>Back to all topics</button>
                </div>
                <dl>
                    {seasons.slice(-6).map(s => (
                        <div key={s.season}>
                            <dt>{quarterName(s.season)}</dt>
                            <dd><b>{whole(pct(s.companies, s.total))}</b><span className="cs-meter"><i style={{ width: `${pct(s.companies, s.total)}%` }} /></span><small>{s.companies} of {s.total}</small></dd>
                        </div>
                    ))}
                </dl>
            </section>
            {(sectors.length > 1 || sector) && (
                <div className="cs-chips" role="group" aria-label="Filter by sector">
                    <button type="button" aria-pressed={!sector} onClick={() => onSector("")}>All sectors</button>
                    {sectors.filter(s => s.sector !== "Other").slice(0, 12).map(s => <button key={s.sector} type="button" aria-pressed={sector === s.sector} onClick={() => onSector(sector === s.sector ? "" : s.sector)}>{s.sector}<small>{s.companies}</small></button>)}
                </div>
            )}
            <section className="cs-card cs-list">
                {st.rows.map(r => {
                    const day = dayName(r.call_date);
                    return (
                        <article key={r.symbol}>
                            <header>
                                <a href={`/ticker/${encodeURIComponent(r.symbol)}/documents`} onClick={e => { if (!onTickerClick || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; e.preventDefault(); onTickerClick(r.symbol); }}>{(r.name || r.symbol).replace(/\s+(limited|ltd\.?)$/i, "")}</a>
                                <span>{[r.symbol, r.sector].filter(Boolean).join(" · ")}</span>
                                <span className="cs-n">{r.n} {r.n === 1 ? "mention" : "mentions"}</span>
                            </header>
                            <blockquote><Quote text={r.quote} /></blockquote>
                            <footer>{quarterName(r.season)} call{day ? `, held ${day}` : ""}. <a href={pageLink(r.source_url, r.page)} target="_blank" rel="noopener noreferrer">Read page {r.page}</a></footer>
                        </article>
                    );
                })}
                {st.rows.length < companies && <button type="button" className="cs-btn" disabled={more === "loading"} onClick={loadMore}>{more === "loading" ? "Loading…" : more === "error" ? "Couldn't load more. Try again" : `Show ${Math.min(PAGE, companies - st.rows.length)} more companies`}</button>}
            </section>
        </>
    );
}

const readUrl = () => { const p = new URLSearchParams(window.location.search); return { q: (p.get("q") || "").trim().slice(0, 80), sector: p.get("sector") || "" }; };

export default function ConcallSearch({ T, onTickerClick }) {
    const t = insightTheme(T);
    const [view, setView] = useState(readUrl);
    const [text, setText] = useState(view.q);
    const box = useRef(null);
    const go = next => {
        const v = { ...view, ...next };
        const p = new URLSearchParams();
        if (v.q) p.set("q", v.q);
        if (v.sector) p.set("sector", v.sector);
        // The search stays in the address, so it can be shared and survives a visit to a stock page. It replaces the current
        // entry: App.jsx treats every new history entry as a change of page.
        window.history.replaceState(window.history.state, "", window.location.pathname + (p.toString() ? `?${p}` : ""));
        setView(v); setText(v.q);
        if (box.current) box.current.scrollTop = 0;
    };
    return (
        <div className="cs-page" ref={box}><main className="cs">
            <style>{styles(t)}</style>
            <h1>Concall search</h1>
            <p className="cs-intro">Find what companies said on their earnings calls, in their own words.</p>
            <form role="search" onSubmit={e => { e.preventDefault(); const q = text.trim(); if (q) go({ q }); }}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.8-3.8" /></svg>
                <input type="search" aria-label="Word or phrase" placeholder="Search a word or phrase" maxLength={80} value={text} onChange={e => { setText(e.target.value); if (!e.target.value && view.q) go({ q: "" }); }} />
                <button type="submit">Search</button>
            </form>
            {!view.q && <div className="cs-try"><span>Try</span>{EXAMPLES.map(x => <button key={x} type="button" onClick={() => go({ q: x })}>{x}</button>)}</div>}
            <div className="cs-body">
                {view.q ? <Results q={view.q} sector={view.sector} onSector={sector => go({ sector })} onClear={() => go({ q: "" })} onTickerClick={onTickerClick} />
                    : <Topics sector={view.sector} onSector={sector => go({ sector })} onPick={q => go({ q })} />}
                <p className="cs-note">Taken automatically from transcripts filed on NSE. Scanned transcripts can't be searched. Quotes may be from analysts as well as management. For information only, not investment advice.</p>
            </div>
        </main></div>
    );
}

const styles = t => `
    .cs-page { flex: 1; min-width: 0; min-height: 0; overflow-y: auto; background: ${t.bg}; }
    .cs { box-sizing: border-box; width: 100%; max-width: 1224px; margin: 0 auto; padding: 40px 24px 64px; font-family: ${SANS}; color: ${t.text}; }
    .cs *, .cs *::before { box-sizing: border-box; }
    .cs h1 { margin: 0; font-size: 34px; font-weight: 600; letter-spacing: -0.03em; line-height: 1.15; }
    .cs h2 { margin: 0; font-size: 20px; font-weight: 600; letter-spacing: -0.02em; line-height: 1.3; }
    .cs p { margin: 6px 0 0; font-size: 14px; line-height: 1.55; color: ${t.sub}; }
    .cs .cs-intro { font-size: 16px; }
    .cs button, .cs input, .cs select { font-family: inherit; color: inherit; }
    .cs button { cursor: pointer; }
    .cs table :is(th, td, tr) { background: none; text-transform: none; letter-spacing: 0; font-family: inherit; } .cs table tr { border: 0; } .cs thead { position: static; background: none; }
    .cs :focus-visible { outline: 2px solid ${t.green}; outline-offset: 2px; }
    .cs form { position: relative; display: flex; align-items: center; gap: 12px; max-width: 760px; margin-top: 24px; padding: 6px 6px 6px 18px; border: 1px solid ${t.line}; border-radius: 16px; background: ${t.card}; box-shadow: ${t.shadow}; }
    .cs form:focus-within { border-color: ${t.green}; }
    .cs form svg { flex-shrink: 0; color: ${t.sub}; }
    .cs form input { flex: 1; min-width: 0; height: 48px; border: 0; outline: 0; background: none; font-size: 17px; }
    .cs form input::placeholder { color: ${t.sub}; }
    .cs form button { height: 48px; padding: 0 24px; border: 0; border-radius: 11px; background: ${t.ink}; color: ${t.onInk}; font-size: 15px; font-weight: 600; }
    .cs-try { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 18px; margin-top: 14px; font-size: 14px; color: ${t.sub}; }
    .cs-try button { padding: 6px 0; border: 0; background: none; color: ${t.text}; font-size: 14px; text-decoration: underline; text-decoration-color: ${t.line}; text-underline-offset: 5px; }
    .cs-try button:hover, .cs-topics button:hover { text-decoration-color: currentColor; }
    .cs-body { display: flex; flex-direction: column; gap: 16px; margin-top: 32px; }
    .cs-card { padding: 24px; border: 1px solid ${t.line}; border-radius: 16px; background: ${t.card}; box-shadow: ${t.shadow}; }
    .cs-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px 32px; flex-wrap: wrap; }
    .cs-head > div:first-child { flex: 1 1 380px; }
    .cs-tools { display: flex; flex-wrap: wrap; gap: 10px; }
    .cs-seg { display: flex; padding: 3px; border-radius: 11px; background: ${t.hover}; }
    .cs-seg button { height: 34px; padding: 0 13px; border: 0; border-radius: 8px; background: none; color: ${t.sub}; font-size: 13px; font-weight: 600; white-space: nowrap; }
    .cs-seg button[aria-pressed="true"] { background: ${t.card}; color: ${t.text}; box-shadow: 0 1px 3px rgba(2,8,20,0.16); }
    .cs select { height: 40px; max-width: 220px; padding: 0 10px; border: 1px solid ${t.line}; border-radius: 11px; background: ${t.card}; font-size: 13px; font-weight: 600; }
    .cs-topics { width: 100%; margin-top: 20px; border-collapse: collapse; font-variant-numeric: tabular-nums; }
    .cs-topics th, .cs-topics td { height: 50px; padding: 0 12px; border-top: 1px solid ${t.line}; font-size: 14px; text-align: right; white-space: nowrap; }
    .cs-topics thead th { height: 34px; border-top: 0; color: ${t.sub}; font-size: 12.5px; font-weight: 500; }
    .cs-topics th:first-child { padding-left: 0; text-align: left; }
    .cs-topics th:last-child, .cs-topics td:last-child { padding-right: 0; }
    .cs-topics .cs-trend { text-align: left; }
    .cs-topics tbody button { padding: 8px 0; border: 0; background: none; font-size: 15px; font-weight: 600; text-align: left; white-space: normal; text-decoration: underline; text-decoration-color: transparent; text-underline-offset: 4px; }
    .cs-topics b { font-weight: 600; }
    .cs-topics small { display: inline-block; min-width: 34px; margin-left: 8px; color: ${t.sub}; font-size: 12.5px; }
    .cs-topics [data-dir="1"] { color: ${t.green}; } .cs-topics [data-dir="-1"] { color: ${t.red}; } .cs-topics [data-dir="0"] { color: ${t.sub}; }
    .cs-bars { display: inline-flex; align-items: flex-end; gap: 3px; height: 26px; vertical-align: middle; }
    .cs-bars i { width: 9px; border-radius: 2px 2px 0 0; background: ${t.dark ? "rgba(148,163,184,0.38)" : "rgba(18,32,58,0.18)"}; }
    .cs-bars i[data-last="1"] { background: ${t.green}; }
    .cs-more { margin-top: 14px; padding: 6px 0; border: 0; background: none; color: ${t.green} !important; font-size: 14px; font-weight: 600; }
    .cs-sum { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 460px); gap: 20px 48px; align-items: center; }
    .cs-sum h2 { font-size: 24px; overflow-wrap: anywhere; }
    .cs-sum dl { display: grid; gap: 12px; margin: 0; }
    .cs-sum dl > div { display: grid; grid-template-columns: 116px minmax(0, 1fr); align-items: center; }
    .cs-sum dt { font-size: 13px; color: ${t.sub}; }
    .cs-sum dd { display: grid; grid-template-columns: 44px minmax(0, 1fr) 92px; align-items: center; gap: 12px; margin: 0; font-size: 15px; font-variant-numeric: tabular-nums; }
    .cs-sum dd b { font-weight: 600; } .cs-sum dd small { color: ${t.sub}; font-size: 12.5px; text-align: right; }
    .cs-meter { height: 6px; border-radius: 3px; background: ${t.hover}; overflow: hidden; } .cs-meter i { display: block; height: 100%; min-width: 3px; border-radius: 3px; background: ${t.green}; }
    .cs-chips { display: flex; flex-wrap: wrap; gap: 8px; }
    .cs-chips button { display: inline-flex; align-items: center; gap: 8px; height: 38px; padding: 0 14px; border: 1px solid ${t.line}; border-radius: 19px; background: ${t.card}; font-size: 13px; font-weight: 600; }
    .cs-chips button:hover { background: ${t.hover}; } .cs-chips small { color: ${t.sub}; font-size: 12.5px; font-weight: 400; }
    .cs-chips button[aria-pressed="true"] { background: ${t.ink}; border-color: transparent; color: ${t.onInk}; } .cs-chips button[aria-pressed="true"] small { color: inherit; opacity: .75; }
    .cs-list { padding: 4px 24px 24px; }
    .cs-list article { padding: 22px 0; border-bottom: 1px solid ${t.line}; }
    .cs-list article:last-of-type { border-bottom: 0; }
    .cs-list header { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 12px; font-size: 13px; color: ${t.sub}; }
    .cs-list header a { font-size: 16px; font-weight: 600; letter-spacing: -0.01em; color: ${t.text}; text-decoration: none; } .cs-list header a:hover { text-decoration: underline; text-underline-offset: 4px; }
    .cs-n { margin-left: auto; font-variant-numeric: tabular-nums; }
    .cs-list blockquote { max-width: 82ch; margin: 10px 0 0; font-size: 15.5px; line-height: 1.65; color: ${t.text}; overflow-wrap: anywhere; }
    .cs-list footer { margin-top: 10px; font-size: 13px; color: ${t.sub}; } .cs-list footer a { color: ${t.green}; font-weight: 600; text-underline-offset: 4px; }
    .cs mark { padding: 1px 3px; border-radius: 4px; background: ${t.mark}; color: inherit; font-weight: 600; }
    .cs-btn { min-height: 44px; margin-top: 16px; padding: 0 18px; border: 1px solid ${t.line}; border-radius: 12px; background: none; font-size: 14px; font-weight: 600; } .cs-btn:hover { background: ${t.hover}; }
    .cs-msg { padding: 44px 24px; text-align: center; }
    .cs-skel { height: 420px; margin-top: 20px; border-radius: 12px; background: ${t.hover}; animation: csPulse 1.4s ease-in-out infinite; } .cs-skel.tall { height: 560px; margin: 0; border-radius: 16px; }
    .cs .cs-note { padding: 0 4px; font-size: 12.5px; }
    @keyframes csPulse { 50% { opacity: .5; } }
    @media (prefers-reduced-motion: reduce) { .cs-skel { animation: none; } }
    @media (max-width: 900px) { .cs-sum { grid-template-columns: minmax(0, 1fr); } }
    @media (max-width: 680px) {
        .cs { padding: 26px 16px 48px; } .cs h1 { font-size: 28px; } .cs-card { padding: 18px 16px; } .cs-list { padding: 0 16px 18px; } .cs-body { margin-top: 24px; }
        .cs form { padding-left: 14px; gap: 8px; } .cs form input { font-size: 16px; } .cs form button { padding: 0 16px; }
        .cs-seg { width: 100%; } .cs-seg button { flex: 1; height: 40px; padding: 0 6px; } .cs-tools, .cs select { width: 100%; max-width: none; } .cs select { height: 44px; }
        .cs-topics .cs-trend, .cs-topics th:nth-child(4), .cs-topics td:nth-child(4), .cs-topics small { display: none; } .cs-topics th, .cs-topics td { padding: 0 6px; }
        .cs-sum h2 { font-size: 21px; } .cs-sum dl > div { grid-template-columns: minmax(0, 1fr); gap: 2px; } .cs-sum dd { grid-template-columns: 40px minmax(0, 1fr) 84px; }
        .cs-n { margin-left: 0; } .cs-chips { flex-wrap: nowrap; overflow-x: auto; margin: 0 -16px; padding: 2px 16px; } .cs-chips button { flex-shrink: 0; height: 44px; border-radius: 22px; }
    }`;
