import React, { useEffect, useState } from "react";

const URL_ = import.meta.env.VITE_SUPABASE_URL;
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;

// Annual-report PDFs often lose the ₹ glyph, leaving "D 230,790 Mn" or "`642.3 Crs".
const clean = s => String(s || "").replace(/(^|[\s(])(?:`|D(?= ?\d[\d,.]*\+? ?(?:Mn|Bn|Crs?|Lakhs?)\b)) ?(?=\d)/g, "$1₹");

async function rest(path) {
    const r = await fetch(`${URL_}/rest/v1/${path}`, { headers: { apikey: KEY, Authorization: `Bearer ${KEY}` } });
    if (!r.ok) throw new Error(`${r.status}`);
    return r.json();
}

/** Latest good company_about row. status: loading | ready | none | error */
export function useCompanyAbout(symbol) {
    const [state, setState] = useState({ sym: null, status: "loading", row: null });
    const sym = String(symbol || "").trim().toUpperCase();
    useEffect(() => {
        if (!sym) return;
        let off = false;
        const latest = s => rest(`company_about?symbol=eq.${encodeURIComponent(s)}&status=eq.ok&select=*&order=fiscal_year.desc&limit=1`).then(x => x[0] || null);
        (async () => {
            try {
                let row = await latest(sym);
                if (!row) { // the page ticker can differ from the NSE symbol
                    const f = await rest(`company_financials?ticker=eq.${encodeURIComponent(sym)}&select=nse_code&limit=1`).catch(() => []);
                    const nse = String(f[0]?.nse_code || "").trim().toUpperCase();
                    if (nse && nse !== sym) row = await latest(nse);
                }
                if (!off) setState({ sym, row, status: row ? "ready" : "none" });
            } catch (e) {
                console.warn("[TradeEdge] company_about failed:", e.message);
                if (!off) setState({ sym, row: null, status: "error" });
            }
        })();
        return () => { off = true; };
    }, [sym]);
    return state.sym === sym ? state : { status: "loading", row: null };
}

export function aboutSummary(row) {
    const parts = clean(row?.about).split(/(?<=[a-z0-9)]{3}[.!?])\s+(?=[A-Z])/);
    return parts.slice(0, 2).join(" ") || null;
}

// A mix bar is drawn only when every bullet states its share and they add to about 100.
function mixOf(bullets) {
    const m = bullets.map(b => ({ label: b.label, v: Number(String(b.detail).match(/^Accounts for (\d+(?:\.\d+)?)%/i)?.[1]) }));
    const sum = m.reduce((a, x) => a + x.v, 0);
    return m.length > 1 && sum >= 95 && sum <= 105 ? m : null;
}

const css = D => `
.ca{display:flex;flex-direction:column;gap:16px;color:${D.text}}
.ca-hero{border-radius:20px;padding:clamp(22px,3.2vw,40px);color:#f1f5f9;background:radial-gradient(120% 140% at 100% 0,#14324a 0,#0f1c33 48%,#0a1224 100%);border:1px solid rgba(148,163,184,.18)}
.ca-hero h3{margin:0;font-size:clamp(24px,2.8vw,36px);font-weight:300;line-height:1.22;letter-spacing:-.025em;max-width:26ch;text-wrap:balance}
.ca-hero p{margin:18px 0 0;font-size:14.5px;line-height:1.75;color:#b6c3d6;max-width:78ch}
.ca-foot{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:14px;margin-top:26px;padding-top:18px;border-top:1px solid rgba(148,163,184,.2);font-size:12.5px;color:#94a3b8}
.ca-open{padding:9px 16px;border-radius:10px;background:#34d399;color:#06281c;font-weight:600;text-decoration:none}
.ca-grid{display:grid;grid-template-columns:200px minmax(0,1fr);gap:16px;align-items:start}
.ca-nav{position:sticky;top:76px;display:flex;flex-direction:column}
.ca-nav button{all:unset;cursor:pointer;padding:8px 12px;border-left:2px solid ${D.border};font-size:13px;color:${D.muted}}
.ca-nav button:hover{color:${D.text};border-color:#34d399}
.ca-body{background:${D.card};border:1px solid ${D.border};border-radius:16px;box-shadow:${D.shadow};padding:0 clamp(18px,2.4vw,32px)}
.ca-sec{padding:28px 0;scroll-margin-top:72px}
.ca-sec+.ca-sec{border-top:1px solid ${D.border}}
.ca-sec h4{margin:0;font-size:18px;font-weight:600;letter-spacing:-.015em}
.ca-sec>p{margin:8px 0 0;font-size:14px;line-height:1.7;color:${D.subtext};max-width:76ch}
.ca-rows{margin:18px 0 0}
.ca-rows>div{display:grid;grid-template-columns:minmax(150px,220px) minmax(0,1fr);gap:6px 24px;padding:12px 0;border-top:1px solid ${D.border}}
.ca-rows dt{font-size:13px;font-weight:600}
.ca-rows dd{margin:0;font-size:13.5px;line-height:1.65;color:${D.subtext};font-variant-numeric:tabular-nums}
.ca-bar{display:flex;gap:3px;height:12px;margin-top:18px;border-radius:6px;overflow:hidden}
.ca-pages{display:flex;flex-wrap:wrap;gap:6px;margin-top:12px;font-size:12px;color:${D.muted};align-items:center}
.ca-pages a{padding:2px 8px;border:1px solid ${D.border};border-radius:6px;color:${D.accent};text-decoration:none}
.ca-open:focus-visible,.ca-nav button:focus-visible,.ca-pages a:focus-visible{outline:2px solid ${D.accent};outline-offset:2px}
.ca-note{font-size:12px;color:${D.muted};margin:0}
@media(max-width:820px){.ca-grid{grid-template-columns:1fr}.ca-nav{display:none}}
@media(max-width:560px){.ca-rows>div{grid-template-columns:1fr}}
`;

export default function CompanyAbout({ data, name, D, C }) {
    const { row, status } = data;
    if (status !== "ready") {
        const msg = status === "loading" ? "Loading company profile…" : status === "error" ? "The company profile couldn't be loaded. Refresh the page to try again." : `A profile for ${name} isn't available yet.`;
        return <div role="status" style={{ background: D.card, border: `1px solid ${D.border}`, borderRadius: 16, padding: 28, color: D.muted, fontSize: 14 }}>{msg}</div>;
    }
    const points = (Array.isArray(row.key_points) ? row.key_points : []).filter(k => k.title && (k.text || k.bullets?.length));
    const pdf = /^https:\/\//.test(row.source_url || "") ? row.source_url : null;
    const colors = [C.green, C.blue, C.amber, C.purple, C.cyan, C.rose];
    const date = row.generated_at ? new Date(row.generated_at.replace(" ", "T").replace(/\+00$/, "Z")) : null;
    const jump = i => document.getElementById(`ca-${i}`)?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });

    return (
        <div className="ca">
            <style>{css(D)}</style>
            <header className="ca-hero">
                <h3>{row.tagline || row.company_name}</h3>
                <p>{clean(row.about)}</p>
                <div className="ca-foot">
                    <span>
                        From the FY{row.fiscal_year} annual report{row.pages_total ? `, ${row.pages_total} pages` : ""}
                        {date && !isNaN(date) ? `. Updated ${date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}` : ""}
                    </span>
                    {pdf && <a className="ca-open" href={pdf} target="_blank" rel="noopener noreferrer">Open annual report</a>}
                </div>
            </header>

            {points.length > 0 && (
                <div className="ca-grid">
                    <nav className="ca-nav" aria-label="Profile sections">
                        {points.map((k, i) => <button key={k.title} type="button" onClick={() => jump(i)}>{k.title}</button>)}
                    </nav>
                    <div className="ca-body">
                        {points.map((k, i) => {
                            const bullets = k.bullets || [];
                            const mix = mixOf(bullets);
                            return (
                                <section className="ca-sec" id={`ca-${i}`} key={k.title}>
                                    <h4>{k.title}</h4>
                                    {k.text && <p>{clean(k.text)}</p>}
                                    {mix && (
                                        <div className="ca-bar" role="img" aria-label={mix.map(m => `${m.label} ${m.v}%`).join(", ")}>
                                            {mix.map((m, j) => <span key={m.label} title={`${m.label} ${m.v}%`} style={{ flex: m.v, background: colors[j % colors.length] }} />)}
                                        </div>
                                    )}
                                    {bullets.length > 0 && (
                                        <dl className="ca-rows">
                                            {bullets.map((b, j) => (
                                                <div key={j}>
                                                    <dt>{mix && <i aria-hidden="true" style={{ display: "inline-block", width: 8, height: 8, borderRadius: 2, marginRight: 8, background: colors[j % colors.length] }} />}{b.label}</dt>
                                                    <dd>{clean(b.detail)}</dd>
                                                </div>
                                            ))}
                                        </dl>
                                    )}
                                    {pdf && k.pages?.length > 0 && (
                                        <div className="ca-pages">
                                            Source pages
                                            {k.pages.map(p => <a key={p} href={`${pdf}#page=${p}`} target="_blank" rel="noopener noreferrer">{p}</a>)}
                                        </div>
                                    )}
                                </section>
                            );
                        })}
                    </div>
                </div>
            )}
            <p className="ca-note">This profile is AI-extracted from the annual report. Check figures against the source pages before relying on them.</p>
        </div>
    );
}
