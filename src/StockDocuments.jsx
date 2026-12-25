import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";

// ─── REPORTS & CONCALLS ───────────────────────────────────────────────────────
// Source: public.nse_documents (filled by nse_docs.py). Meeting notices (doc_type = concall_other) are never requested.
// Calls are grouped by the results season they were filed in, not by the stored `period`: a recording and its
// transcript then always sit together, even when the wording inside the two PDFs differs.
const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;
const SANS = "'IBM Plex Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
const MONO = "'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, monospace";

const COLS = "id,doc_type,period,title,announced_at,source_url,external_url,pages";
const TTL = 10 * 60 * 1000;
const CACHE = new Map(); // symbol -> { rows, ts }
const CALLS_SHOWN = 8, REPORTS_SHOWN = 7;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const SPEEDS = [1, 1.25, 1.5, 2];

const web = u => (/^https?:\/\/\S+$/i.test(u || "") ? u : null);
const pathOf = u => String(u || "").split(/[?#]/)[0];
const isZip = u => /\.zip$/i.test(pathOf(u));
// Only secure, direct audio files can play inside the app; anything else opens in a new tab.
const isPlayable = u => /^https:/i.test(u || "") && /\.(mp3|m4a|wav|ogg|aac)$/i.test(pathOf(u));
// Links read from a PDF can be cut at a line break, e.g. ".../PCL-Audio-recording-"
const isCut = u => /[-_=&%]$/.test(u || "");

function ist(value) {
    const ms = Date.parse(String(value || "").replace(" ", "T").replace(/([+-]\d{2})$/, "$1:00"));
    if (isNaN(ms)) return null;
    const d = new Date(ms + 330 * 60000);
    return { ms, y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate() };
}
const dayText = p => (p ? `${p.d} ${MON[p.m]} ${p.y}` : null);

// The quarter being discussed, from the filing date. The first days of a new quarter still belong to the last season.
function seasonOf(p, fyEnd) {
    let y = p.y, q = Math.floor(p.m / 3);
    if (p.m % 3 === 0 && p.d <= 8) { q -= 1; if (q < 0) { q = 3; y -= 1; } }
    let end = q * 3; // last month (1-12) of the quarter before the filing quarter
    if (end === 0) { end = 12; y -= 1; }
    const fe = (end - fyEnd + 12) % 3 === 0 ? fyEnd : 3;
    const off = (end - fe + 12) % 12;
    const fy = end <= fe ? y : y + 1;
    return { key: y * 100 + end, q: off === 0 ? 4 : off / 3, fy, months: `${MON[end - 3]}–${MON[end - 1]} ${y}` };
}

function buildDocs(rows, fyEnd) {
    const calls = new Map(), years = new Map();
    rows.forEach(r => {
        const url = web(r.source_url), at = ist(r.announced_at);
        if (!url) return;
        if (r.doc_type === "annual_report") {
            const fy = Number((String(r.period || "").match(/\d{4}/) || [])[0]);
            if (!fy) return;
            if (!years.has(fy)) years.set(fy, []);
            years.get(fy).push({ id: r.id, fy, url, at, zip: isZip(url) });
            return;
        }
        if (!at) return;
        const link = isCut(r.external_url) ? null : web(r.external_url);
        const special = /investor'?s?[\s_-]*day/i.test(`${r.title || ""} ${pathOf(url)}`);
        const s = seasonOf(at, fyEnd);
        const key = `${s.key}${special ? "-day" : ""}`;
        if (!calls.has(key)) calls.set(key, { ...s, id: key, special, transcripts: [], recordings: [], latest: at });
        const c = calls.get(key);
        if (at.ms > c.latest.ms) c.latest = at;
        const item = { id: r.id, url, link, at, pages: Number(r.pages) || null };
        if (r.doc_type === "concall_audio") c.recordings.push(item); else c.transcripts.push(item);
    });
    const newest = (a, b) => (b.at ? b.at.ms : 0) - (a.at ? a.at.ms : 0) || b.id - a.id;
    const callList = [...calls.values()].sort((a, b) => b.key - a.key || b.latest.ms - a.latest.ms);
    callList.forEach(c => {
        c.transcripts.sort(newest);
        // Prefer a recording that plays here, then one with a link, then the filing letter.
        c.recordings.sort((a, b) => (isPlayable(b.link) - isPlayable(a.link)) || (!!b.link - !!a.link) || newest(a, b));
    });
    const reports = [...years.entries()].sort((a, b) => b[0] - a[0]).map(([, v]) => { v.sort(newest); return { ...v[0], others: v.slice(1) }; });
    return { calls: callList, reports };
}

const callName = c => (c.special ? "Investor day" : `Q${c.q} FY${String(c.fy).slice(2)}`);
const fyRange = fy => `${fy - 1}–${String(fy).slice(2)}`;

// A transcript of 1-4 pages with a link is a covering letter: the link is the transcript.
function transcriptTarget(t) {
    const letter = t.link && t.pages != null && t.pages <= 4;
    return letter ? { href: t.link, note: "on company site", letter: t.url } : { href: t.url, note: t.pages ? `${t.pages} pages` : "PDF", letter: null };
}
function recordingTarget(r) {
    if (isPlayable(r.link)) return { play: r.link, label: "Listen", letter: r.url };
    if (r.link) return { href: r.link, label: "Open recording", letter: r.url };
    return { href: r.url, label: "Recording details", letter: null };
}

// ─── SMALL PIECES ─────────────────────────────────────────────────────────────
function Icon({ name, size = 16 }) {
    const p = { width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true };
    if (name === "text") return <svg {...p}><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5M9 13h6M9 17h4" /></svg>;
    if (name === "play") return <svg {...p} fill="currentColor" stroke="none"><path d="M8 5.2v13.6a.8.8 0 0 0 1.2.7l11-6.8a.8.8 0 0 0 0-1.4l-11-6.8A.8.8 0 0 0 8 5.2z" /></svg>;
    if (name === "pause") return <svg {...p} fill="currentColor" stroke="none"><rect x="6" y="5" width="4.2" height="14" rx="1.2" /><rect x="13.8" y="5" width="4.2" height="14" rx="1.2" /></svg>;
    if (name === "out") return <svg {...p}><path d="M14 4h6v6M20 4l-9 9M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4" /></svg>;
    if (name === "close") return <svg {...p}><path d="M6 6l12 12M18 6L6 18" /></svg>;
    if (name === "down") return <svg {...p}><path d="M6 9l6 6 6-6" /></svg>;
    return null;
}
const Out = ({ href, children, ...rest }) => <a href={href} target="_blank" rel="noopener noreferrer" {...rest}>{children}</a>;

function CallActions({ call, playing, onPlay, big = false }) {
    const t = call.transcripts[0], r = call.recordings[0];
    const T = t && transcriptTarget(t), R = r && recordingTarget(r);
    const on = R && R.play && playing && playing.src === R.play;
    const what = callName(call), cls = `sd-btn${big ? " big" : ""}`;
    return (
        <div className="sd-actions">
            {T && <Out className={`${cls}${big ? " solid" : ""}`} href={T.href} aria-label={`Read the ${what} transcript, ${T.note}`}><Icon name="text" /><span>{big ? "Read transcript" : "Transcript"}</span><small>{T.note}</small></Out>}
            {R && (R.play
                ? <button type="button" className={cls} data-on={on ? "1" : "0"} aria-label={`Listen to the ${what} recording`} onClick={() => onPlay({ src: R.play, name: call.special ? `Investor day, ${dayText(call.latest)}` : `${what} earnings call` })}><Icon name="play" /><span>{on ? "In player" : R.label}</span></button>
                : <Out className={cls} href={R.href} aria-label={`${R.label}: ${what}`}><Icon name="out" /><span>{big ? R.label : "Recording"}</span></Out>)}
        </div>
    );
}

// Every other file from the same call: revised transcripts, second recordings and covering letters.
function otherFiles(call) {
    const out = [];
    call.transcripts.forEach((t, i) => {
        const T = transcriptTarget(t);
        if (i) out.push({ id: `t${t.id}`, href: T.href, label: `Transcript filed ${dayText(t.at)}` });
        else if (T.letter) out.push({ id: `tl${t.id}`, href: T.letter, label: "Transcript letter on NSE" });
    });
    call.recordings.forEach((r, i) => {
        if (i) out.push({ id: `r${r.id}`, href: r.link || r.url, label: `Recording filed ${dayText(r.at)}` });
        else if (r.link) out.push({ id: `rl${r.id}`, href: r.url, label: "Recording letter on NSE" });
    });
    return out;
}

function Cover({ report, company, large = false }) {
    return (
        <Out className={`sd-cover${large ? " large" : ""}`} href={report.url} aria-label={`Open ${company} annual report ${fyRange(report.fy)}${report.zip ? " (ZIP file)" : ""}`}>
            <span className="sd-cover-name">{company}</span>
            <span className="sd-cover-foot"><span>Annual report</span><b>{fyRange(report.fy)}</b></span>
        </Out>
    );
}

const clock = s => { if (!isFinite(s) || s < 0) return "--:--"; const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = String(Math.floor(s % 60)).padStart(2, "0"); return h ? `${h}:${String(m).padStart(2, "0")}:${x}` : `${m}:${x}`; };

function Player({ track, company, onClose }) {
    const ref = useRef(null);
    const [st, setSt] = useState({ on: false, t: 0, len: NaN, bad: false, wait: true });
    const [speed, setSpeed] = useState(1);
    const put = o => setSt(s => ({ ...s, ...o }));
    useEffect(() => {
        const a = ref.current;
        if (!a) return undefined;
        const p = a.play();
        if (p) p.catch(() => put({ on: false, wait: false })); // autoplay refused: the play button still works
        return () => a.pause();
    }, []);
    useEffect(() => { if (ref.current) ref.current.playbackRate = speed; }, [speed]);
    const toggle = () => { const a = ref.current; if (!a) return; if (a.paused) { const p = a.play(); if (p) p.catch(() => {}); } else a.pause(); };
    const seek = t => { const a = ref.current; if (a && isFinite(a.duration)) { a.currentTime = Math.min(Math.max(t, 0), a.duration); put({ t: a.currentTime }); } };
    const pct = isFinite(st.len) && st.len > 0 ? (st.t / st.len) * 100 : 0;
    return (
        <div className="sd-player" role="region" aria-label="Recording player">
            <audio ref={ref} src={track.src} preload="metadata"
                onPlay={() => put({ on: true })} onPause={() => put({ on: false })} onPlaying={() => put({ wait: false })} onWaiting={() => put({ wait: true })}
                onTimeUpdate={e => put({ t: e.currentTarget.currentTime })} onLoadedMetadata={e => { e.currentTarget.playbackRate = speed; put({ len: e.currentTarget.duration }); }}
                onDurationChange={e => put({ len: e.currentTarget.duration })} onError={() => put({ bad: true, on: false })} />
            {!st.bad && <button type="button" className="sd-play" onClick={toggle} aria-label={st.on ? "Pause" : "Play"}><Icon name={st.on ? "pause" : "play"} size={20} /></button>}
            <div className="sd-track">
                <div className="sd-track-top"><b>{track.name}</b><span>{company}</span></div>
                {st.bad
                    ? <div className="sd-bad">This recording can't play here. <Out href={track.src}>Open it in a new tab</Out></div>
                    : (
                        <div className="sd-seek">
                            <span>{clock(st.t)}</span>
                            <input type="range" min="0" max={isFinite(st.len) ? st.len : 0} step="1" value={Math.min(st.t, isFinite(st.len) ? st.len : 0)} disabled={!isFinite(st.len)}
                                onChange={e => seek(Number(e.target.value))} aria-label="Seek" aria-valuetext={`${clock(st.t)} of ${clock(st.len)}`} style={{ "--p": `${pct}%` }} />
                            <span>{isFinite(st.len) ? clock(st.len) : st.wait ? "Loading" : "Live"}</span>
                        </div>
                    )}
            </div>
            {!st.bad && (
                <div className="sd-ctl">
                    <button type="button" onClick={() => seek(st.t - 15)} aria-label="Back 15 seconds">−15s</button>
                    <button type="button" onClick={() => seek(st.t + 15)} aria-label="Forward 15 seconds">+15s</button>
                    <button type="button" onClick={() => setSpeed(s => SPEEDS[(SPEEDS.indexOf(s) + 1) % SPEEDS.length])} aria-label={`Speed ${speed} times. Change speed`}>{speed}×</button>
                </div>
            )}
            <button type="button" className="sd-x" onClick={onClose} aria-label="Close player"><Icon name="close" size={18} /></button>
        </div>
    );
}

// ─── SECTION ──────────────────────────────────────────────────────────────────
// fyEnd: month (1-12) the company's financial year ends in, so quarters are numbered its way.
export default function StockDocuments({ symbol, company, fyEnd = 3, D }) {
    const sym = String(symbol || "").trim().toUpperCase();
    const abortRef = useRef(null);
    const [st, setSt] = useState(() => {
        const c = CACHE.get(sym);
        return c && Date.now() - c.ts < TTL ? { status: "ready", rows: c.rows } : { status: "loading", rows: [] };
    });
    const [track, setTrack] = useState(null);
    const [allCalls, setAllCalls] = useState(false);
    const [allReports, setAllReports] = useState(false);

    const load = useCallback(() => {
        if (abortRef.current) abortRef.current.abort();
        const ac = new AbortController();
        abortRef.current = ac;
        setSt({ status: "loading", rows: [] });
        const url = `${SUPABASE_URL}/rest/v1/nse_documents?select=${COLS}&symbol=eq.${encodeURIComponent(sym)}`
            + "&doc_type=in.(annual_report,concall_transcript,concall_audio)&order=announced_at.desc.nullslast,id.desc&limit=500";
        fetch(url, { signal: ac.signal, headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` } })
            .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
            .then(rows => {
                if (ac.signal.aborted) return;
                CACHE.set(sym, { rows, ts: Date.now() });
                setSt({ status: "ready", rows });
            })
            .catch(e => {
                if (ac.signal.aborted) return;
                console.warn("[TradeEdge] nse_documents failed:", e);
                setSt({ status: "error", rows: [] });
            });
    }, [sym]);
    useEffect(() => {
        if (st.status === "loading") load();
        return () => { if (abortRef.current) abortRef.current.abort(); };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [load]);

    const { calls, reports } = useMemo(() => buildDocs(st.rows, fyEnd), [st.rows, fyEnd]);
    const name = String(company || sym).replace(/\s+(limited|ltd\.?)$/i, "");
    const call = calls[0], report = reports[0];
    const olderCalls = calls.slice(1), olderReports = reports.slice(1);
    const shownCalls = allCalls ? olderCalls : olderCalls.slice(0, CALLS_SHOWN);
    const shownReports = allReports ? olderReports : olderReports.slice(0, REPORTS_SHOWN);
    const groups = [];
    shownCalls.forEach(c => { const g = groups[groups.length - 1]; if (g && g.fy === c.fy) g.items.push(c); else groups.push({ fy: c.fy, items: [c] }); });
    const files = call ? otherFiles(call) : [];
    const nsePage = `https://www.nseindia.in/companies-listing/corporate-filings-annual-reports?symbol=${encodeURIComponent(sym)}`;

    return (
        <div className="sd" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            <style>{styles(D)}</style>

            {st.status === "loading" && <div className="sd-top" role="status" aria-label="Loading documents">{[0, 1].map(i => <div key={i} className="sd-skel" />)}</div>}

            {st.status === "error" && (
                <section className="sd-card sd-msg">
                    <h3>Couldn't load reports and calls</h3>
                    <p>Check your connection and try again.</p>
                    <button type="button" className="sd-btn" onClick={load}>Try again</button>
                </section>
            )}

            {st.status === "ready" && !call && !report && (
                <section className="sd-card sd-msg">
                    <h3>Nothing here for {name} yet</h3>
                    <p>Annual reports and earnings calls appear here once they've been collected from NSE.</p>
                    <Out className="sd-btn" href={nsePage}><Icon name="out" />See this company on NSE</Out>
                </section>
            )}

            {st.status === "ready" && (call || report) && (
                <>
                    <div className={`sd-top${call && report ? "" : " one"}`}>
                        {call && (
                            <section className="sd-card sd-call">
                                <h3>Latest earnings call</h3>
                                    <div className="sd-q">{callName(call)}</div>
                                    <p className="sd-sub">{call.special ? `Filed ${dayText(call.latest)}` : `On results for ${call.months}. Filed ${dayText(call.latest)}.`}</p>
                                    <CallActions call={call} playing={track} onPlay={setTrack} big />
                                    {!call.transcripts.length && <p className="sd-sub" style={{ marginTop: 14 }}>No transcript found for this call yet.</p>}
                                    {files.length > 0 && <div className="sd-files">{files.map(f => <Out key={f.id} href={f.href}>{f.label}</Out>)}</div>}
                            </section>
                        )}
                        {report && (
                            <section className="sd-card sd-report">
                                    <Cover report={report} company={name} large />
                                    <div className="sd-report-side">
                                        <h3>Latest annual report</h3>
                                        <div className="sd-year">{fyRange(report.fy)}</div>
                                        {report.at && <p className="sd-sub">Filed {dayText(report.at)}</p>}
                                        <div className="sd-actions"><Out className="sd-btn big" href={report.url}><Icon name="out" /><span>{report.zip ? "Download ZIP" : "Open report"}</span></Out></div>
                                        {report.others.length > 0 && <div className="sd-files">{report.others.map(o => <Out key={o.id} href={o.url}>{o.at ? `Version filed ${dayText(o.at)}` : "Other version"}</Out>)}</div>}
                                    </div>
                            </section>
                        )}
                    </div>
                    {!(call && report) && <p className="sd-note">{call ? "No annual reports" : "No call transcripts or recordings"} collected for {name} yet.</p>}

                    {olderCalls.length > 0 && (
                        <section className="sd-card">
                            <h3>Earlier calls</h3>
                            {groups.map(g => (
                                <div key={g.fy} className="sd-fy">
                                    <h4>FY{String(g.fy).slice(2)}</h4>
                                    <ul>
                                        {g.items.map(c => (
                                            <li key={c.id}>
                                                <div className="sd-row-q">{c.special ? "Investor day" : `Q${c.q}`}<span>{c.special ? "" : c.months}</span></div>
                                                <div className="sd-row-date">Filed {dayText(c.latest)}</div>
                                                <CallActions call={c} playing={track} onPlay={setTrack} />
                                            </li>
                                        ))}
                                    </ul>
                                </div>
                            ))}
                            {olderCalls.length > CALLS_SHOWN && <button type="button" className="sd-more" data-open={allCalls ? "1" : "0"} aria-expanded={allCalls} onClick={() => setAllCalls(v => !v)}>{allCalls ? "Show fewer" : `Show all ${olderCalls.length} earlier calls`}<Icon name="down" size={14} /></button>}
                        </section>
                    )}

                    {olderReports.length > 0 && (
                        <section className="sd-card">
                            <h3>Earlier annual reports</h3>
                            <div className="sd-shelf">
                                {shownReports.map(r => (
                                    <div key={r.fy}>
                                        <Cover report={r} company={name} />
                                        <div className="sd-cap">FY{String(r.fy).slice(2)}{r.zip && <span>ZIP</span>}</div>
                                    </div>
                                ))}
                            </div>
                            {olderReports.length > REPORTS_SHOWN && <button type="button" className="sd-more" data-open={allReports ? "1" : "0"} aria-expanded={allReports} onClick={() => setAllReports(v => !v)}>{allReports ? "Show fewer" : `Show all ${olderReports.length} earlier reports`}<Icon name="down" size={14} /></button>}
                        </section>
                    )}

                    <p className="sd-note">Files open from NSE or the company's website. Quarters are worked out from the filing date.</p>
                    {track && <Player key={track.src} track={track} company={name} onClose={() => setTrack(null)} />}
                </>
            )}
        </div>
    );
}

const styles = D => {
    const dark = D.isDark, green = dark ? "#34d399" : "#0d7a5f";
    return `
    .sd-card { background: ${D.card}; border: 1px solid ${D.border}; border-radius: 16px; box-shadow: ${D.shadow}; padding: 22px 24px; min-width: 0; }
    .sd h3 { margin: 0; font-size: 18px; font-weight: 600; letter-spacing: -0.015em; line-height: 1.25; color: ${D.text}; }
    .sd-top { display: grid; grid-template-columns: minmax(0, 7fr) minmax(0, 5fr); gap: 16px; }
    .sd-top.one { grid-template-columns: minmax(0, 1fr); }
    .sd-skel { height: 268px; border-radius: 16px; background: ${D.border}; animation: ptdPulse 1.4s ease-in-out infinite; }
    .sd-sub { margin: 8px 0 0; font-size: 14px; line-height: 1.55; color: ${D.subtext}; }
    .sd-call { display: flex; flex-direction: column; align-items: flex-start; }
    .sd-q { margin-top: 26px; font-size: 46px; font-weight: 600; letter-spacing: -0.04em; line-height: 1; color: ${D.text}; }
    .sd-call .sd-actions { margin-top: 24px; }
    .sd-actions { display: flex; flex-wrap: wrap; gap: 8px; }
    .sd-btn { display: inline-flex; align-items: center; gap: 8px; min-height: 36px; padding: 0 13px; border-radius: 10px; border: 1px solid ${D.border}; background: transparent; color: ${D.text}; font: 600 13px/1 ${SANS}; text-decoration: none; white-space: nowrap; cursor: pointer; transition: background .15s, border-color .15s, color .15s; }
    .sd-btn:hover { background: ${D.hover}; }
    .sd-btn small { font-size: 12px; font-weight: 400; color: ${D.subtext}; }
    .sd-btn.big { min-height: 44px; padding: 0 18px; font-size: 14px; border-radius: 12px; }
    .sd-btn.solid { background: ${dark ? "#e8eef7" : "#12203a"}; border-color: transparent; color: ${dark ? "#0c1628" : "#fff"}; }
    .sd-btn.solid:hover { background: ${dark ? "#fff" : "#1d3156"}; }
    .sd-btn.solid small { color: ${dark ? "#475569" : "rgba(255,255,255,0.72)"}; }
    .sd-btn[data-on="1"] { color: ${green}; border-color: ${green}; }
    .sd-files { display: flex; flex-wrap: wrap; gap: 6px 20px; margin-top: auto; padding-top: 22px; }
    .sd-files a { font-size: 13px; color: ${D.subtext}; text-decoration: underline; text-decoration-color: ${D.border}; text-underline-offset: 4px; }
    .sd-files a:hover { color: ${D.text}; text-decoration-color: currentColor; }
    .sd-report { display: flex; gap: 26px; align-items: center; }
    .sd-report-side { min-width: 0; display: flex; flex-direction: column; align-items: flex-start; }
    .sd-year { margin-top: 14px; font-size: 28px; font-weight: 600; letter-spacing: -0.03em; line-height: 1.1; color: ${D.text}; }
    .sd-report-side .sd-actions { margin-top: 18px; }
    .sd-cover { position: relative; display: flex; flex-direction: column; justify-content: space-between; aspect-ratio: 3 / 4; padding: 14px 13px 13px 19px; overflow: hidden; border-radius: 3px 8px 8px 3px; color: #fff; text-decoration: none; background: linear-gradient(155deg, #1b3052 0%, #0f1d35 58%, #0c2a33 100%); box-shadow: 0 1px 2px rgba(2,8,20,0.25), 0 14px 24px -16px rgba(2,8,20,0.6)${dark ? ", 0 0 0 1px rgba(148,163,184,0.22)" : ""}; transition: transform .2s ease, box-shadow .2s ease; }
    .sd-cover::before { content: ""; position: absolute; inset: 0 auto 0 0; width: 7px; background: linear-gradient(90deg, rgba(255,255,255,0.16), rgba(0,0,0,0.28)); }
    .sd-cover:hover { transform: translateY(-4px); box-shadow: 0 2px 4px rgba(2,8,20,0.25), 0 22px 30px -16px rgba(2,8,20,0.7)${dark ? ", 0 0 0 1px rgba(148,163,184,0.4)" : ""}; }
    .sd-cover-name { font-size: 12.5px; font-weight: 600; line-height: 1.3; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
    .sd-cover-foot { display: block; font-size: 11.5px; color: rgba(255,255,255,0.74); }
    .sd-cover-foot span { display: block; }
    .sd-cover-foot b { display: block; margin-top: 3px; font-size: 20px; font-weight: 600; letter-spacing: -0.03em; color: #fff; }
    .sd-cover.large { width: 168px; flex-shrink: 0; padding: 18px 16px 16px 24px; }
    .sd-cover.large .sd-cover-name { font-size: 15px; }
    .sd-cover.large .sd-cover-foot b { font-size: 26px; }
    .sd-shelf { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 22px 18px; margin-top: 20px; }
    .sd-cap { display: flex; align-items: center; justify-content: space-between; margin-top: 10px; font-size: 13px; font-weight: 600; color: ${D.text}; }
    .sd-cap span { font-size: 12px; font-weight: 400; color: ${D.subtext}; }
    .sd-fy { display: grid; grid-template-columns: 84px minmax(0, 1fr); margin-top: 14px; border-top: 1px solid ${D.border}; }
    .sd-fy h4 { margin: 0; padding-top: 22px; font-size: 14px; font-weight: 600; color: ${D.text}; }
    .sd-fy ul { margin: 0; padding: 0; list-style: none; }
    .sd-fy li { display: grid; grid-template-columns: minmax(0, 1fr) 150px 310px; gap: 8px 20px; align-items: center; padding: 12px 0; border-bottom: 1px solid ${D.border}; }
    .sd-fy li:last-child { border-bottom: 0; }
    .sd-row-q { font-size: 15px; font-weight: 600; color: ${D.text}; }
    .sd-row-q span { margin-left: 12px; font-size: 13px; font-weight: 400; color: ${D.subtext}; }
    .sd-row-date { font-size: 13px; color: ${D.subtext}; }
    .sd-more { display: inline-flex; align-items: center; gap: 6px; margin-top: 18px; padding: 4px 0; border: 0; background: none; color: ${D.accent}; font: 600 13px/1.4 ${SANS}; cursor: pointer; }
    .sd-more svg { transition: transform .2s; }
    .sd-more[data-open="1"] svg { transform: rotate(180deg); }
    .sd-note { margin: 0; padding: 0 4px; font-size: 12.5px; line-height: 1.6; color: ${D.subtext}; }
    .sd-msg { padding: 44px 24px; text-align: center; }
    .sd-msg p { margin: 8px 0 20px; font-size: 14px; color: ${D.subtext}; }

    .sd-player { position: sticky; bottom: 16px; z-index: 15; display: flex; align-items: center; gap: 18px; padding: 14px 16px; border-radius: 16px; background: #0c1628; color: #fff; border: 1px solid rgba(255,255,255,0.12); box-shadow: 0 20px 44px -16px rgba(2,8,20,0.7); animation: ptdFadeIn .22s ease both; }
    .sd-player button { border: 0; background: none; color: #fff; cursor: pointer; }
    .sd-player .sd-play { display: flex; align-items: center; justify-content: center; width: 46px; height: 46px; flex-shrink: 0; border-radius: 50%; background: #34d399; color: #04261a; transition: background .15s; }
    .sd-player .sd-play:hover { background: #5be0b0; }
    .sd-track { flex: 1; min-width: 0; }
    .sd-track-top { display: flex; align-items: baseline; gap: 10px; font-size: 14px; white-space: nowrap; overflow: hidden; }
    .sd-track-top b { font-weight: 600; }
    .sd-track-top span { font-size: 13px; color: rgba(255,255,255,0.65); overflow: hidden; text-overflow: ellipsis; }
    .sd-seek { display: flex; align-items: center; gap: 12px; margin-top: 6px; font: 500 12px/1 ${MONO}; color: rgba(255,255,255,0.72); }
    .sd-seek input { flex: 1; min-width: 0; height: 18px; margin: 0; appearance: none; -webkit-appearance: none; background: transparent; cursor: pointer; }
    .sd-seek input::-webkit-slider-runnable-track { height: 4px; border-radius: 2px; background: linear-gradient(90deg, #34d399 var(--p), rgba(255,255,255,0.2) var(--p)); }
    .sd-seek input::-webkit-slider-thumb { -webkit-appearance: none; width: 14px; height: 14px; margin-top: -5px; border-radius: 50%; background: #fff; }
    .sd-seek input::-moz-range-track { height: 4px; border-radius: 2px; background: linear-gradient(90deg, #34d399 var(--p), rgba(255,255,255,0.2) var(--p)); }
    .sd-seek input::-moz-range-thumb { width: 14px; height: 14px; border: 0; border-radius: 50%; background: #fff; }
    .sd-seek input:focus-visible { outline: 2px solid #34d399; outline-offset: 3px; border-radius: 4px; }
    .sd-ctl { display: flex; gap: 2px; flex-shrink: 0; }
    .sd-ctl button { min-width: 48px; height: 36px; border-radius: 9px; font: 600 12.5px/1 ${MONO}; transition: background .15s; }
    .sd-ctl button:hover, .sd-player .sd-x:hover { background: rgba(255,255,255,0.1); }
    .sd-player .sd-x { display: flex; align-items: center; justify-content: center; width: 36px; height: 36px; flex-shrink: 0; border-radius: 9px; }
    .sd-bad { margin-top: 5px; font-size: 13px; color: rgba(255,255,255,0.75); }
    .sd-bad a { color: #34d399; font-weight: 600; }

    @media (max-width: 1000px) {
        .sd-top { grid-template-columns: minmax(0, 1fr); }
        .sd-shelf { grid-template-columns: repeat(auto-fill, minmax(128px, 1fr)); }
        .sd-fy li { grid-template-columns: minmax(0, 1fr) auto; }
        .sd-fy li .sd-actions { grid-column: 1 / -1; }
    }
    @media (max-width: 680px) {
        .sd-card { padding: 18px 16px; }
        .sd-q { font-size: 40px; margin-top: 20px; }
        .sd-btn, .sd-ctl button, .sd-player .sd-x { min-height: 44px; }
        .sd-call .sd-actions, .sd-call .sd-actions .sd-btn { width: 100%; justify-content: center; }
        .sd-report { gap: 18px; }
        .sd-cover.large { width: 124px; padding: 14px 12px 12px 19px; }
        .sd-cover.large .sd-cover-name { font-size: 13px; }
        .sd-cover.large .sd-cover-foot b { font-size: 21px; }
        .sd-fy { grid-template-columns: minmax(0, 1fr); }
        .sd-fy h4 { padding-top: 16px; }
        .sd-shelf { grid-template-columns: repeat(auto-fill, minmax(98px, 1fr)); gap: 18px 12px; }
        .sd-shelf .sd-cover { padding: 11px 9px 10px 15px; }
        .sd-shelf .sd-cover-name { font-size: 11.5px; }
        .sd-shelf .sd-cover-foot b { font-size: 17px; }
        .sd-player { flex-wrap: wrap; gap: 10px 12px; padding: 12px; bottom: 10px; }
        .sd-track { flex-basis: calc(100% - 116px); }
        .sd-ctl { order: 5; width: 100%; justify-content: space-around; }
    }`;
};
