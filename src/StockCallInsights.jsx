import React, { useEffect, useMemo, useRef, useState } from "react";
import { concallRpc, dayName, pageLink, quarterName, topicTerm } from "./concallApi";
import { insightTheme, Quote } from "./ConcallSearch";

// ─── INSIGHTS FROM CALLS AND REPORTS ──────────────────────────────────────────
// Goes under <StockDocuments /> on the "Reports & concalls" page:
//   <StockCallInsights key={nseSym} symbol={nseSym} company={raw?.name} D={D} />
const CALLS = 6, TOPICS = 12;
const CHECKS = {
    qualified: ["Possible qualified opinion", "The auditor's report has a heading for a qualified, adverse or disclaimed opinion. Read the page to confirm."],
    going_concern: ["Possible going-concern doubt", "The auditor's report has a heading on whether the company can continue in business. Read the page to confirm."],
    emphasis: ["Emphasis of matter", "The auditor draws attention to a note. This does not change the opinion."],
};
const move = v => (v == null ? "–" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(1)}%`);
const dir = v => (v == null || v === 0 ? "0" : v > 0 ? "1" : "-1");
const mean = a => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);

function Reactions({ calls }) {
    const rows = calls.filter(c => c.call_date && c.d1 != null).slice(0, 10);
    if (rows.length < 2) return null;
    const cols = [["d1", "Next day"], ["d5", "After a week"], ["d20", "After a month"]];
    const week = rows.filter(r => r.d5 != null), up = week.filter(r => r.d5 > 0).length;
    return (
        <section className="ci-card">
            <h3>Share price after past calls</h3>
            {week.length > 1 && <p>Higher a week later after {up} of {week.length} calls.</p>}
            <table className="ci-px">
                <thead><tr><th>Results for</th><th className="ci-held">Call held</th>{cols.map(([k, t]) => <th key={k}>{t}</th>)}</tr></thead>
                <tbody>{rows.map(r => <tr key={r.season}><th scope="row">{quarterName(r.season)}</th><td className="ci-held">{dayName(r.call_date)}</td>{cols.map(([k]) => <td key={k} data-dir={dir(r[k])}>{move(r[k])}</td>)}</tr>)}</tbody>
                <tfoot><tr><th scope="row">Average</th><td className="ci-held" />{cols.map(([k]) => { const m = mean(rows.map(r => r[k]).filter(v => v != null)); return <td key={k} data-dir={dir(m)}>{move(m)}</td>; })}</tr></tfoot>
            </table>
            <p className="ci-fine">Change from the closing price before the call. Results sometimes come out a day earlier, so part of the move can be missed. Past moves don't predict the next one.</p>
        </section>
    );
}

function CallTopics({ calls, onPick }) {
    const shown = calls.slice(0, CALLS).reverse();
    const rows = useMemo(() => {
        const now = shown[shown.length - 1]?.topics || {}, before = shown.slice(0, -1);
        const total = {};
        shown.forEach((c, i) => Object.entries(c.topics || {}).forEach(([k, n]) => { total[k] = (total[k] || 0) + n * (i === shown.length - 1 ? 2 : 1); }));
        return Object.keys(total).sort((a, b) => total[b] - total[a]).slice(0, TOPICS).map(k => ({
            topic: k, counts: shown.map(c => c.topics?.[k] || 0),
            tag: before.length < 2 ? null : now[k] >= 2 && before.every(c => !c.topics?.[k]) ? "New" : !now[k] && before.slice(-2).every(c => (c.topics?.[k] || 0) >= 2) ? "Dropped" : null,
        }));
    }, [calls]); // eslint-disable-line react-hooks/exhaustive-deps
    const box = useRef(null);
    useEffect(() => { if (box.current) box.current.scrollLeft = box.current.scrollWidth; }, [rows]); // phones: start at the latest call
    if (!rows.length) return null;
    const max = Math.max(...rows.flatMap(r => r.counts), 1);
    return (
        <section className="ci-card">
            <h3>What comes up on the calls</h3>
            <p>Times each topic was mentioned. Choose one to read the quotes.</p>
            <div className="ci-scroll" ref={box} tabIndex={0} role="region" aria-label="Topics by call">
                <table className="ci-heat">
                    <thead><tr><th>Topic</th>{shown.map(c => <th key={c.season}>{quarterName(c.season, true)}</th>)}</tr></thead>
                    <tbody>{rows.map(r => (
                        <tr key={r.topic}>
                            <th scope="row"><button type="button" onClick={() => onPick(topicTerm(r.topic))}>{r.topic}</button>{r.tag && <em>{r.tag}</em>}</th>
                            {r.counts.map((n, i) => <td key={i}><span style={{ "--a": n ? 0.1 + 0.55 * Math.sqrt(n / max) : 0 }}>{n || "–"}</span></td>)}
                        </tr>
                    ))}</tbody>
                </table>
            </div>
        </section>
    );
}

function CompanySearch({ symbol, name, term, onTerm }) {
    const [text, setText] = useState("");
    const [st, setSt] = useState({ status: "idle" });
    useEffect(() => { setText(term); }, [term]);
    useEffect(() => {
        if (!term) { setSt({ status: "idle" }); return undefined; }
        const ac = new AbortController();
        setSt({ status: "loading" });
        concallRpc("concall_quotes", { p_symbol: symbol, p_q: term }, ac.signal)
            .then(d => setSt(d.error ? { status: "note", text: d.error } : { status: "ready", ...d }))
            .catch(() => { if (!ac.signal.aborted) setSt({ status: "note", text: "The search didn't finish. Try again." }); });
        return () => ac.abort();
    }, [term, symbol]);
    const groups = [];
    (st.quotes || []).forEach(q => { const g = groups[groups.length - 1]; if (g && g.season === q.season) g.items.push(q); else groups.push({ season: q.season, items: [q] }); });
    return (
        <section className="ci-card" id="ci-search">
            <h3>Search {name}'s calls</h3>
            <form role="search" onSubmit={e => { e.preventDefault(); onTerm(text.trim()); }}>
                <input type="search" aria-label={`Word or phrase in ${name}'s calls`} placeholder="Capex, order book, margins" maxLength={80} value={text} onChange={e => { setText(e.target.value); if (!e.target.value) onTerm(""); }} />
                <button type="submit">Search</button>
            </form>
            <div aria-live="polite">
                {st.status === "loading" && <p>Searching…</p>}
                {st.status === "note" && <p>{st.text}</p>}
                {st.status === "ready" && !groups.length && <p>{st.calls ? `“${term}” was not said in the ${st.calls === 1 ? "last call" : `last ${st.calls} calls`}.` : "The text of these calls isn't available to search yet."}</p>}
                {groups.map(g => (
                    <div key={g.season} className="ci-q">
                        <h4>{quarterName(g.season)}</h4>
                        <ul>{g.items.map(q => <li key={q.page}><blockquote><Quote text={q.quote} /></blockquote><a href={pageLink(q.url, q.page)} target="_blank" rel="noopener noreferrer">Page {q.page}</a></li>)}</ul>
                    </div>
                ))}
            </div>
        </section>
    );
}

function Auditor({ report }) {
    if (!report || report.status === "failed") return null;
    const fy = `${report.fy - 1}–${String(report.fy).slice(2)}`;
    return (
        <section className="ci-card">
            <h3>Auditor's report, {fy}</h3>
            {report.status === "unreadable"
                ? <p>The auditor's report couldn't be read automatically. <a href={pageLink(report.source_url, 1)} target="_blank" rel="noopener noreferrer">Open the annual report</a></p>
                : !report.checks.length
                    ? <p>No qualified opinion, going-concern warning or emphasis of matter was found under its usual heading.</p>
                    : <ul className="ci-audit">{Object.keys(CHECKS).filter(k => report.checks.some(c => c.id === k)).map(k => {
                        const all = report.checks.filter(c => c.id === k), best = all.find(c => c.quote.length > 40) || all[0];
                        return (
                            <li key={k} data-kind={k}>
                                <b>{CHECKS[k][0]}</b><p>{CHECKS[k][1]}</p>
                                {best.quote && <blockquote>{best.quote}</blockquote>}
                                <div>{all.map(c => <a key={c.page} href={pageLink(report.source_url, c.page)} target="_blank" rel="noopener noreferrer">Page {c.page}</a>)}</div>
                            </li>
                        );
                    })}</ul>}
            <p className="ci-fine">Found automatically by looking for headings, so something can be missed. Read the report before relying on this.</p>
        </section>
    );
}

export default function StockCallInsights({ symbol, company, D }) {
    const sym = String(symbol || "").trim().toUpperCase(), t = insightTheme(D);
    const name = String(company || sym).replace(/\s+(limited|ltd\.?)$/i, "");
    const [data, setData] = useState(null);
    const [term, setTerm] = useState("");
    const [failed, setFailed] = useState(false);
    const [turn, setTurn] = useState(0);
    useEffect(() => {
        const ac = new AbortController();
        setData(null); setTerm(""); setFailed(false);
        concallRpc("concall_company", { p_symbol: sym }, ac.signal).then(setData)
            .catch(e => { if (!ac.signal.aborted) { console.warn("[TradeEdge] concall_company failed:", e); setFailed(true); } });
        return () => ac.abort();
    }, [sym, turn]);
    if (failed || (data && !data.calls.length && !data.report)) return (
        <div className="ci">
            <style>{styles(t)}</style>
            <section className="ci-card">
                <h3>What comes up on the calls</h3>
                {failed ? <><p>This couldn't be loaded.</p><form onSubmit={e => { e.preventDefault(); setTurn(n => n + 1); }}><button type="submit">Try again</button></form></>
                    : <p>No call transcripts have been read for {name} yet.</p>}
            </section>
        </div>
    );
    if (!data) return null;
    const pick = q => { setTerm(q); requestAnimationFrame(() => document.getElementById("ci-search")?.scrollIntoView({ block: "center", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })); };
    return (
        <div className="ci">
            <style>{styles(t)}</style>
            {data.calls.length > 0 && <CallTopics calls={data.calls} onPick={pick} />}
            {data.calls.length > 0 && <CompanySearch symbol={sym} name={name} term={term} onTerm={setTerm} />}
            <Reactions calls={data.calls} />
            <Auditor report={data.report} />
        </div>
    );
}

const styles = t => `
    .ci { display: flex; flex-direction: column; gap: 16px; margin-top: 16px; color: ${t.text}; }
    .ci-card { min-width: 0; padding: 22px 24px; border: 1px solid ${t.line}; border-radius: 16px; background: ${t.card}; box-shadow: ${t.shadow}; }
    .ci h3 { margin: 0; font-size: 18px; font-weight: 600; letter-spacing: -0.015em; line-height: 1.25; }
    .ci p { margin: 6px 0 0; font-size: 14px; line-height: 1.55; color: ${t.sub}; }
    .ci .ci-fine { margin-top: 16px; max-width: 90ch; font-size: 12.5px; }
    .ci a { color: ${t.green}; font-weight: 600; text-underline-offset: 4px; }
    .ci button, .ci input { font-family: inherit; color: inherit; }
    .ci table :is(th, td, tr) { background: none; text-transform: none; letter-spacing: 0; font-family: inherit; } .ci table tr { border: 0; } .ci thead { position: static; background: none; }
    .ci :focus-visible { outline: 2px solid ${t.green}; outline-offset: 2px; }
    .ci table { width: 100%; margin-top: 18px; border-collapse: collapse; font-variant-numeric: tabular-nums; }
    .ci th, .ci td { height: 44px; padding: 0 10px; border-top: 1px solid ${t.line}; font-size: 14px; font-weight: 400; text-align: right; white-space: nowrap; }
    .ci thead th { height: 32px; border-top: 0; font-size: 12.5px; color: ${t.sub}; }
    .ci tr > :first-child { padding-left: 0; text-align: left; } .ci tr > :last-child { padding-right: 0; }
    .ci tbody th, .ci tfoot th, .ci tfoot td { font-weight: 600; }
    .ci .ci-held { text-align: left; color: ${t.sub}; }
    .ci [data-dir="1"] { color: ${t.green}; } .ci [data-dir="-1"] { color: ${t.red}; } .ci [data-dir="0"] { color: ${t.sub}; }
    .ci-scroll { overflow-x: auto; }
    .ci-heat th:not(:first-child), .ci-heat td { width: 92px; padding: 0 3px; text-align: center; }
    .ci-heat td span { display: block; height: 32px; border-radius: 7px; background: rgba(${t.dark ? "52,211,153" : "13,122,95"}, var(--a)); font-size: 13.5px; line-height: 32px; }
    .ci-heat td, .ci-heat tbody th { height: 40px; border-top: 0; } .ci-heat thead th { padding-bottom: 6px; }
    .ci-heat button { padding: 6px 0; border: 0; background: none; font-size: 14.5px; font-weight: 600; cursor: pointer; text-decoration: underline; text-decoration-color: transparent; text-underline-offset: 4px; } .ci-heat button:hover { text-decoration-color: currentColor; }
    .ci-heat em { margin-left: 10px; font-size: 12.5px; font-style: normal; font-weight: 500; color: ${t.sub}; }
    .ci form { display: flex; gap: 8px; max-width: 560px; margin-top: 16px; }
    .ci form input { flex: 1; min-width: 0; height: 44px; padding: 0 14px; border: 1px solid ${t.line}; border-radius: 12px; background: ${t.bg}; font-size: 15px; }
    .ci form button { height: 44px; padding: 0 20px; border: 0; border-radius: 12px; background: ${t.ink}; color: ${t.onInk}; font-size: 14px; font-weight: 600; cursor: pointer; }
    .ci [aria-live] > p { margin-top: 16px; }
    .ci-q { display: grid; grid-template-columns: 132px minmax(0, 1fr); margin-top: 18px; border-top: 1px solid ${t.line}; } .ci-q h4 { margin: 0; padding-top: 17px; font-size: 14px; font-weight: 600; }
    .ci ul { margin: 0; padding: 0; list-style: none; }
    .ci-q li { padding: 16px 0; border-bottom: 1px solid ${t.line}; } .ci-q li:last-child { padding-bottom: 0; border: 0; } .ci-q a, .ci-audit a { font-size: 13px; }
    .ci blockquote { max-width: 82ch; margin: 0 0 8px; font-size: 15px; line-height: 1.65; overflow-wrap: anywhere; }
    .ci mark { padding: 1px 3px; border-radius: 4px; background: ${t.mark}; color: inherit; font-weight: 600; }
    .ci-audit { margin-top: 18px !important; } .ci-audit li { padding: 18px 0; border-top: 1px solid ${t.line}; } .ci-audit b { font-size: 15px; font-weight: 600; } .ci-audit p { margin-top: 3px; }
    .ci-audit li[data-kind="qualified"] b, .ci-audit li[data-kind="going_concern"] b { color: ${t.red}; }
    .ci-audit blockquote { margin: 10px 0 8px; } .ci-audit li > div { display: flex; gap: 18px; }
    @media (max-width: 680px) {
        .ci-card { padding: 18px 16px; } .ci .ci-held { display: none; } .ci-px th, .ci-px td { padding: 0 6px; font-size: 13.5px; } .ci-px thead th { white-space: normal; line-height: 1.25; height: 38px; }
        .ci-q { grid-template-columns: minmax(0, 1fr); } .ci-heat { min-width: 560px; } .ci-heat tr > :first-child { position: sticky; left: 0; background: ${t.card}; padding-right: 10px; } .ci-heat th:not(:first-child), .ci-heat td { width: 66px; }
    }`;
