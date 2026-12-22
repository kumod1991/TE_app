// CommandPalette.jsx — Ctrl/⌘K "jump anywhere" palette.
//
// Searches, in one list:
//   stocks   (via the app's own company search)
//   pages    (every menu page)
//   screens  (TechEdge screens; opens Screens filtered to that one)
//   actions  (theme, alerts, compare, sign in/out — supplied by App)
// Remembers the last few things you opened. Loaded on first use only.

import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { createPortal } from "react-dom";

const SANS = "'IBM Plex Sans', system-ui, sans-serif";
const MONO = "'IBM Plex Mono', ui-monospace, monospace";
const RECENT_KEY = "te_palette_recent_v1";

// Every word typed must start a word in the text (or appear inside it, for 3+ letters).
// Ranks prefix-of-label highest, then word-start hits, then inner hits. Returns 0 for no match.
export function fuzzyScore(text, q) {
    const t = String(text || "").toLowerCase(), s = String(q || "").toLowerCase().trim();
    if (!s) return 1;
    if (t.startsWith(s)) return 1000 - t.length;
    const words = t.split(/[^a-z0-9&%]+/).filter(Boolean);
    let score = 0;
    for (const tok of s.split(/\s+/).filter(Boolean)) {
        const wi = words.findIndex(w => w.startsWith(tok));
        if (wi >= 0) { score += 100 - Math.min(wi, 20) * 2 + (words[wi] === tok ? 20 : 0); continue; }
        if (tok.length >= 3 && t.includes(tok)) { score += 40; continue; }
        return 0;
    }
    return score - t.length * 0.05;
}

// Company names sometimes arrive lower-cased from the search index.
const niceName = (n) => {
    const s = String(n || "");
    return s && s === s.toLowerCase() ? s.replace(/\b([a-z])/g, c => c.toUpperCase()).replace(/\b(Ltd|Limited|Inc)\b/gi, w => w[0].toUpperCase() + w.slice(1).toLowerCase()) : s;
};

function readRecent() {
    try { const r = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]"); return Array.isArray(r) ? r : []; } catch { return []; }
}
function pushRecent(item) {
    const keep = { kind: item.kind, id: item.id, label: item.label, sub: item.sub || "", payload: item.payload || null };
    const list = [keep, ...readRecent().filter(r => !(r.kind === keep.kind && r.id === keep.id))].slice(0, 6);
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(list)); } catch { /* ignore */ }
}

const ICONS = {
    stock: <path d="M3 17l6-6 4 4 8-8M14 7h7v7" />,
    page: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9h18" /></>,
    screen: <><path d="M4 5h16M7 12h10M10 19h4" /></>,
    action: <><path d="M13 2L4 14h7l-1 8 9-12h-7z" /></>,
    recent: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
};
const KIND_LABEL = { stock: "Stock", page: "Page", screen: "Screen", action: "Action" };

export default function CommandPalette({ T, onClose, pages = [], screens = [], actions = [], searchStocks, onRun }) {
    const [q, setQ] = useState("");
    const [stocks, setStocks] = useState([]);
    const [active, setActive] = useState(0);
    const inputRef = useRef(null);
    const listRef = useRef(null);
    const isDark = /^#(0|1)/.test(String(T.bg || ""));

    useEffect(() => { inputRef.current?.focus(); }, []);
    useEffect(() => {
        const prev = document.body.style.overflow;
        document.body.style.overflow = "hidden";
        return () => { document.body.style.overflow = prev; };
    }, []);

    // Stock search, debounced; ignores stale answers.
    useEffect(() => {
        const s = q.trim();
        if (!s || !searchStocks) { setStocks([]); return; }
        let live = true;
        const id = setTimeout(async () => {
            try {
                const r = await searchStocks(s);
                if (live) setStocks((r || []).slice(0, 6));
            } catch { if (live) setStocks([]); }
        }, 110);
        return () => { live = false; clearTimeout(id); };
    }, [q, searchStocks]);

    const groups = useMemo(() => {
        const s = q.trim();
        const rank = (list, get) => list
            .map(x => ({ x, sc: Math.max(fuzzyScore(get(x), s), x.keywords ? fuzzyScore(x.keywords, s) * 0.8 : 0) }))
            .filter(r => r.sc > 0).sort((a, b) => b.sc - a.sc).map(r => r.x);
        if (!s) {
            const recent = readRecent().map(r => ({ ...r, kind: r.kind, recent: true }));
            return [
                recent.length ? { title: "Recent", items: recent } : null,
                { title: "Pages", items: pages.slice(0, 8).map(p => ({ kind: "page", id: p.path, label: p.label, sub: p.desc, payload: p })) },
                { title: "Actions", items: actions.filter(a => !a.forStock).map(a => ({ kind: "action", id: a.id, label: a.label, sub: a.hint, payload: a })) },
            ].filter(Boolean);
        }
        const st = stocks.map(x => ({ kind: "stock", id: x.sym, label: x.sym, sub: niceName(x.name), right: x.exchange, payload: x }));
        const pg = rank(pages, p => p.label).slice(0, 6).map(p => ({ kind: "page", id: p.path, label: p.label, sub: p.desc, payload: p }));
        const sc = rank(screens.map(n => ({ name: n })), x => x.name).slice(0, 5).map(x => ({ kind: "screen", id: x.name, label: x.name, sub: "TechEdge › Screens", payload: x }));
        const topStock = stocks[0]?.sym;
        const ac = rank(actions, a => a.label).slice(0, 4).map(a => ({ kind: "action", id: a.id, label: a.label, sub: a.hint, payload: a }));
        const stockActions = topStock ? actions.filter(a => a.forStock).map(a => ({
            kind: "action", id: `${a.id}:${topStock}`, label: a.forStock(topStock), sub: a.hint, payload: { ...a, stock: topStock },
        })) : [];
        return [
            st.length ? { title: "Stocks", items: st } : null,
            pg.length ? { title: "Pages", items: pg } : null,
            sc.length ? { title: "Screens", items: sc } : null,
            (stockActions.length || ac.length) ? { title: "Actions", items: [...stockActions, ...ac.filter(a => !a.payload.forStock)] } : null,
        ].filter(Boolean);
    }, [q, stocks, pages, screens, actions]);

    const flat = useMemo(() => groups.flatMap(g => g.items), [groups]);
    useEffect(() => { setActive(0); }, [q, stocks.length]);
    useEffect(() => {
        const el = listRef.current?.querySelector(`[data-i="${active}"]`);
        if (el) el.scrollIntoView({ block: "nearest" });
    }, [active]);

    const run = useCallback((item) => {
        if (!item) return;
        if (item.kind === "action" && item.payload?.forStock && !item.payload.stock && !item.recent) return;
        if (!(item.kind === "action" && item.payload?.noRecent)) pushRecent(item);
        onClose();
        // Let the palette unmount before navigating, so focus returns to the page.
        setTimeout(() => onRun(item), 0);
    }, [onClose, onRun]);

    const onKey = (e) => {
        if (e.key === "ArrowDown") { e.preventDefault(); setActive(i => Math.min(i + 1, flat.length - 1)); }
        else if (e.key === "ArrowUp") { e.preventDefault(); setActive(i => Math.max(i - 1, 0)); }
        else if (e.key === "Enter") { e.preventDefault(); run(flat[active]); }
        else if (e.key === "Escape") { e.preventDefault(); onClose(); }
        else if (e.key === "Tab") { e.preventDefault(); setActive(i => (flat.length ? (i + (e.shiftKey ? -1 : 1) + flat.length) % flat.length : 0)); }
    };

    const css = `
    .cp-overlay { position:fixed; inset:0; z-index:5000; background:${isDark ? "rgba(2,6,14,0.62)" : "rgba(15,20,30,0.32)"}; backdrop-filter:blur(6px); -webkit-backdrop-filter:blur(6px);
      display:flex; justify-content:center; align-items:flex-start; padding:12vh 16px 16px; animation:cp-fade .12s ease; }
    @keyframes cp-fade { from { opacity:0 } to { opacity:1 } }
    @keyframes cp-pop { from { opacity:0; transform:translateY(-6px) scale(.985) } to { opacity:1; transform:none } }
    .cp { width:min(640px, 100%); max-height:min(560px, 76vh); display:flex; flex-direction:column; border-radius:16px; overflow:hidden; font-family:${SANS};
      background:${T.card || T.surface}; color:${T.text}; border:1px solid ${T.border}; animation:cp-pop .14s cubic-bezier(.2,.8,.2,1);
      box-shadow:0 30px 80px -20px rgba(0,0,0,${isDark ? 0.7 : 0.35}), 0 0 0 1px ${isDark ? "rgba(255,255,255,0.04)" : "rgba(0,0,0,0.02)"}; }
    .cp-in { display:flex; align-items:center; gap:10px; padding:0 16px; height:56px; border-bottom:1px solid ${T.border}; flex-shrink:0; }
    .cp-in svg { color:${T.muted}; flex-shrink:0; }
    .cp-in input { flex:1; min-width:0; height:100%; border:0; outline:none; background:transparent; color:${T.text}; font:400 16px ${SANS}; }
    .cp-in input::placeholder { color:${T.placeholder || T.muted}; }
    .cp-kbd { font-family:${MONO}; font-size:11px; padding:3px 6px; border-radius:6px; border:1px solid ${T.border}; color:${T.muted}; background:${T.cardAlt || T.bg}; white-space:nowrap; }
    .cp-list { overflow-y:auto; padding:6px 8px 10px; overscroll-behavior:contain; }
    .cp-g { padding:10px 10px 4px; font-size:10.5px; font-weight:600; letter-spacing:.1em; text-transform:uppercase; color:${T.muted}; }
    .cp-it { display:flex; align-items:center; gap:12px; width:100%; padding:9px 10px; border:0; border-radius:10px; background:transparent; color:${T.text};
      text-align:left; cursor:pointer; font:inherit; }
    .cp-it.on { background:${T.accentFill}; }
    .cp-ico { width:30px; height:30px; border-radius:8px; flex-shrink:0; display:flex; align-items:center; justify-content:center; background:${T.mutedFill || T.cardAlt}; color:${T.subtext}; }
    .cp-it.on .cp-ico { background:${T.card || T.surface}; color:${T.accent}; box-shadow:0 0 0 1px ${T.border}; }
    .cp-tx { flex:1; min-width:0; display:flex; flex-direction:column; gap:1px; }
    .cp-l { font-size:14px; font-weight:500; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
    .cp-l.mono { font-family:${MONO}; font-weight:600; }
    .cp-s { font-size:12px; color:${T.muted}; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
    .cp-r { font-size:11px; color:${T.muted}; white-space:nowrap; }
    .cp-it.on .cp-r { color:${T.accent}; }
    .cp-empty { padding:36px 16px; text-align:center; color:${T.muted}; font-size:13px; }
    .cp-foot { display:flex; gap:14px; align-items:center; padding:9px 16px; border-top:1px solid ${T.border}; font-size:11.5px; color:${T.muted}; flex-shrink:0; background:${T.cardAlt || T.bg}; }
    .cp-foot span { display:inline-flex; align-items:center; gap:6px; }
    @media (max-width: 640px) {
      .cp-overlay { padding:calc(10px + env(safe-area-inset-top, 0px)) 10px 10px; }
      .cp { max-height:calc(100dvh - 20px); border-radius:14px; }
      .cp-foot { display:none; }
      .cp-in input { font-size:16px; }
    }`;

    let i = -1;
    return createPortal(
        <div className="cp-overlay" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
            <style>{css}</style>
            <div className="cp" role="dialog" aria-modal="true" aria-label="Command palette">
                <div className="cp-in">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
                    <input ref={inputRef} value={q} onChange={e => setQ(e.target.value)} onKeyDown={onKey}
                        placeholder="Search stocks, pages, screens and actions…" aria-label="Search everything"
                        role="combobox" aria-expanded="true" aria-controls="cp-list" aria-activedescendant={flat.length ? `cp-${active}` : undefined}
                        spellCheck={false} autoComplete="off" />
                    <span className="cp-kbd" onClick={onClose} style={{ cursor: "pointer" }}>Esc</span>
                </div>
                <div className="cp-list" id="cp-list" ref={listRef} role="listbox">
                    {flat.length === 0 ? (
                        <div className="cp-empty">{q.trim() ? <>No matches for “{q.trim()}”.</> : "Start typing to search."}</div>
                    ) : groups.map(g => (
                        <div key={g.title}>
                            <div className="cp-g">{g.title}</div>
                            {g.items.map(it => {
                                i += 1;
                                const idx = i;
                                return (
                                    <button key={`${it.kind}-${it.id}`} id={`cp-${idx}`} data-i={idx} type="button" role="option" aria-selected={idx === active}
                                        className={`cp-it${idx === active ? " on" : ""}`}
                                        onMouseMove={() => { if (active !== idx) setActive(idx); }}
                                        onClick={() => run(it)}>
                                        <span className="cp-ico"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">{ICONS[it.recent ? "recent" : it.kind]}</svg></span>
                                        <span className="cp-tx">
                                            <span className={`cp-l${it.kind === "stock" ? " mono" : ""}`}>{it.label}</span>
                                            {it.sub ? <span className="cp-s">{it.sub}</span> : null}
                                        </span>
                                        <span className="cp-r">{idx === active ? "\u21B5" : (it.right || KIND_LABEL[it.kind] || "")}</span>
                                    </button>
                                );
                            })}
                        </div>
                    ))}
                </div>
                <div className="cp-foot">
                    <span><span className="cp-kbd">{"\u2191"}</span><span className="cp-kbd">{"\u2193"}</span>move</span>
                    <span><span className="cp-kbd">{"\u21B5"}</span>open</span>
                    <span><span className="cp-kbd">Esc</span>close</span>
                    <span style={{ marginLeft: "auto" }}><span className="cp-kbd">{/Mac|iPhone|iPad/.test(navigator.platform || "") ? "\u2318" : "Ctrl"} K</span>anytime</span>
                </div>
            </div>
        </div>,
        document.body
    );
}
