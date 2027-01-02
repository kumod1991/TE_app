import { memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, createContext } from "react";
import { useLearnCatalog, useLessonBody, useTerms, useTermBody, loadTerms, prefetchTerms, prefetchLearn, prefetchLessonBodies } from "./learnData";

/*
 * LearnModule — courses, case studies and explained terms (term pages live in LearnTerms.jsx).
 * Props: T (theme tokens), onPageView(path) (optional, usage tracking).
 *
 * URLs:  /learn                    course contents (last section used)
 *        /learn/fundamentals …     contents of one section
 *        /learn/terms              all terms (the old /learn/glossary address also lands here)
 *        /learn/terms/<slug>       one term explained
 *        /learn/<lesson id>        one lesson
 *
 * Styling: one static stylesheet (CSS) driven by CSS variables set on the root, so a theme change or a
 * lesson change never rebuilds styles. Progress is kept in localStorage under LS_KEY.
 */

const LS_KEY = "te_learn_progress_v1";
const BASE = "/learn";
const SLUG_OF = { course: "fundamentals", tech: "technicals", fno: "fno", cases: "case-studies" };
const TAB_LABEL = { course: "Fundamentals", tech: "Technicals", fno: "F&O", cases: "Case studies" };
const slugOf = (sid) => SLUG_OF[sid] || sid;

/* The term pages (text, charts, calculators) are a separate download, fetched on first need or when idle. */
let termsUi = null;
const importTermsUi = () => import("./LearnTerms").then(m => { termsUi = m; return m; });

/* Start the data request while the rest of the app is still rendering, when the page opens on /learn. */
if (typeof window !== "undefined" && window.location.pathname.startsWith(BASE)) {
    const [seg] = segments(window.location.pathname);
    if (seg === "terms" || seg === "glossary") { importTermsUi().catch(() => { }); loadTerms(); }
    const known = !seg || seg === "terms" || seg === "glossary" || Object.values(SLUG_OF).includes(seg);
    prefetchLearn(known ? null : seg);
}
export { prefetchLearn };

function segments(pathname) {
    try { return pathname.slice(BASE.length).split("/").filter(Boolean).map(decodeURIComponent); } catch { return []; }
}

/* ── Progress ────────────────────────────────────────────────────────────── */
const isObj = (o) => !!o && typeof o === "object" && !Array.isArray(o);
function loadProgress() {
    try {
        const p = JSON.parse(localStorage.getItem(LS_KEY) || "null");
        return {
            done: isObj(p?.done) ? p.done : {},
            quiz: isObj(p?.quiz) ? p.quiz : {},
            last: typeof p?.last === "string" ? p.last : null,
        };
    } catch { return { done: {}, quiz: {}, last: null }; }
}
function saveProgress(p) {
    try { localStorage.setItem(LS_KEY, JSON.stringify(p)); } catch { /* private mode */ }
}

function useMedia(query) {
    const [on, setOn] = useState(() => typeof window !== "undefined" && !!window.matchMedia && window.matchMedia(query).matches);
    useEffect(() => {
        if (!window.matchMedia) return undefined;
        const mq = window.matchMedia(query);
        const apply = () => setOn(mq.matches);
        apply();
        if (mq.addEventListener) mq.addEventListener("change", apply); else mq.addListener(apply);
        return () => { if (mq.removeEventListener) mq.removeEventListener("change", apply); else mq.removeListener(apply); };
    }, [query]);
    return on;
}
const scrollBehavior = () => (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth");
const whenIdle = (fn) => {
    if (window.requestIdleCallback) { const id = window.requestIdleCallback(fn, { timeout: 1500 }); return () => window.cancelIdleCallback(id); }
    const id = setTimeout(fn, 250);
    return () => clearTimeout(id);
};
const readingTime = (min) => {
    if (min < 60) return `${min} min`;
    const h = Math.floor(min / 60), m = min % 60;
    return m ? `${h} h ${m} min` : `${h} h`;
};
const minutesOf = (l) => Number(l.minutes) || 0;

/* ── Theme → CSS variables ───────────────────────────────────────────────── */
function hexToRgb(hex) {
    const v = String(hex || "").replace("#", "").trim();
    const n = v.length === 3 ? v.split("").map(c => c + c).join("") : v;
    if (!/^[0-9a-fA-F]{6}$/.test(n)) return null;
    const i = parseInt(n, 16);
    return [(i >> 16) & 255, (i >> 8) & 255, i & 255];
}
function alpha(color, a) {
    const rgb = hexToRgb(color);
    return rgb ? `rgba(${rgb.join(",")},${a})` : color;
}
function isDarkColor(color) {
    const rgb = hexToRgb(color);
    return !!rgb && (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255 < 0.45;
}
function themeVars(T = {}) {
    const dark = isDarkColor(T.bg || "#f2f2f0");
    const accent = T.accent || (dark ? "#60a5fa" : "#1e3a63");
    const pos = T.posMid || T.pos || "#0f9d75";
    const neg = T.negMid || T.neg || "#d63e58";
    const amber = T.amber || (dark ? "#fbbf24" : "#b4650a");
    const gold = T.gold || (dark ? "#d4af6a" : "#96721f");
    const ink = T.text || (dark ? "#e2eaf4" : "#12161f");
    const tint = dark ? 0.12 : 0.07;
    return {
        "--paper": T.surface || (dark ? "#0b1220" : "#ffffff"),
        "--raise": T.card || (dark ? "#0f1a2b" : "#ffffff"),
        "--ink": ink,
        "--sub": dark ? "#a3b3c5" : (T.subtext || "#5c6270"),
        "--mute": dark ? "#7f93a9" : (T.muted || "#6b6d66"),
        "--line": T.border || (dark ? "#1e293b" : "#e3e1da"),
        "--line2": T.borderStrong || (dark ? "#2d3f55" : "#c7c3b6"),
        "--fill": dark ? "rgba(148,163,184,.07)" : "#f7f7f4",
        "--hover": dark ? "rgba(148,163,184,.08)" : "#f4f3ef",
        "--track": dark ? "rgba(148,163,184,.26)" : "#d5d3ca",
        "--accent": accent, "--onaccent": isDarkColor(accent) ? "#ffffff" : "#0b1220", "--accent-soft": alpha(accent, dark ? 0.13 : 0.07),
        "--ring": alpha(accent, dark ? 0.45 : 0.3),
        "--pos": pos, "--postxt": T.posText || pos, "--pos-soft": alpha(pos, tint),
        "--neg": neg, "--negtxt": T.negText || neg, "--neg-soft": alpha(neg, tint),
        "--amber": amber, "--amber-soft": alpha(amber, tint),
        "--gold": gold, "--gold-soft": alpha(gold, tint + 0.02),
        "--pop": dark ? "0 12px 36px rgba(0,0,0,.55)" : "0 2px 6px rgba(18,22,31,.06), 0 16px 40px rgba(18,22,31,.14)",
        colorScheme: dark ? "dark" : "light",
    };
}

const CSS = `
.lm{--sans:'IBM Plex Sans',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;--mono:'IBM Plex Mono',ui-monospace,monospace;
  display:flex;flex-direction:column;flex:1;min-width:0;min-height:0;width:100%;background:var(--paper);color:var(--ink);font-family:var(--sans);font-size:14px;line-height:1.5;-webkit-font-smoothing:antialiased}
.lm button{font:inherit;color:inherit;background:none;border:0;padding:0;margin:0;cursor:pointer;text-align:left;min-height:0}
.lm button:disabled{cursor:default}
.lm :focus{outline:none}
.lm button:focus-visible,.lm [role=button]:focus-visible,.lm input:focus-visible{box-shadow:0 0 0 3px var(--ring);border-radius:6px}
:where(.lm) :where(h1,h2,h3,p,dl,dd,figure,pre,ul,ol){margin:0;padding:0}
.lm-num{font-variant-numeric:tabular-nums}

/* top bar */
.lm-top{position:relative;z-index:30;flex:0 0 auto;border-bottom:1px solid var(--line);background:var(--paper)}
.lm{--gut:max(0px,calc((100vw - 1360px) / 2))}
.lm-topin{max-width:1360px;margin:0 auto;padding:0 28px;height:52px;display:flex;align-items:stretch;gap:20px}
.lm-tabs{display:flex;gap:24px;flex:1;min-width:0;overflow-x:auto;scrollbar-width:none}
.lm-tabs::-webkit-scrollbar{display:none}
.lm .lm-tab{position:relative;flex:0 0 auto;padding:0 1px;font-size:14px;font-weight:500;color:var(--mute);white-space:nowrap;transition:color .12s}
.lm-tab:hover{color:var(--ink)}
.lm .lm-tab[aria-current=page]{color:var(--ink);font-weight:600}
.lm-tab[aria-current=page]::after{content:"";position:absolute;left:0;right:0;bottom:0;height:2px;background:var(--ink)}
.lm-read{position:absolute;left:0;right:0;top:0;height:2px;transform:scaleX(0);transform-origin:0 50%;background:var(--accent);pointer-events:none;will-change:transform}

/* search */
.lm-find{position:relative;flex:0 0 268px;align-self:center}
.lm-findbox{position:relative;display:block;color:var(--mute)}
.lm-findbox svg{position:absolute;left:11px;top:50%;margin-top:-8px;pointer-events:none}
.lm .lm-input{width:100%;height:36px;padding:0 12px 0 35px;border:1px solid var(--line);border-radius:8px;background:var(--fill);color:var(--ink);font:inherit;font-size:13.5px;transition:border-color .12s,background .12s}
.lm .lm-input::placeholder{color:var(--mute)}
.lm .lm-input:focus{border-color:var(--accent);background:var(--raise);box-shadow:0 0 0 3px var(--ring);border-radius:8px}
.lm-input::-webkit-search-cancel-button{display:none}
.lm-hits{position:absolute;right:0;top:calc(100% + 8px);width:min(460px,calc(100vw - 24px));max-height:min(60vh,520px);overflow-y:auto;padding:6px;border:1px solid var(--line);border-radius:12px;background:var(--raise);box-shadow:var(--pop)}
.lm-hitcap{padding:8px 10px 4px;font-size:12px;font-weight:600;color:var(--mute)}
.lm .lm-hit{display:block;width:100%;padding:8px 10px;border-radius:7px}
.lm-hit[aria-selected=true]{background:var(--hover)}
.lm-hit b{display:block;font-size:14px;font-weight:550;line-height:1.4}
.lm-hit span{display:block;font-size:12.5px;color:var(--mute);line-height:1.45;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lm-none{padding:18px 12px;font-size:13.5px;color:var(--sub)}

/* frame */
.lm-body{display:flex;flex:1;min-height:0;width:100%}
.lm-main{position:relative;flex:1;min-width:0;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:var(--line2) transparent}

/* contents page */
.lm-home{max-width:1360px;margin:0 auto;padding:44px 28px 80px}
.lm-home h1{font-size:34px;line-height:1.15;font-weight:600;letter-spacing:-.025em;text-wrap:balance}
.lm-lede{margin-top:10px;max-width:68ch;font-size:16px;line-height:1.6;color:var(--sub);text-wrap:pretty}
.lm-strip{margin-top:36px}
.lm-readout{display:flex;align-items:baseline;justify-content:space-between;gap:16px;height:22px;font-size:13.5px;color:var(--sub)}
.lm-readout>span:first-child{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lm-readout b{font-weight:600;color:var(--ink)}
.lm-bars{position:relative;display:flex;align-items:flex-end;height:92px;margin-top:10px;border-bottom:1px solid var(--line2);cursor:pointer;touch-action:pan-y}
.lm-seg{display:flex;align-items:flex-end;height:100%;min-width:0}
.lm-seg+.lm-seg{margin-left:clamp(3px,.8%,10px)}
.lm-bar{flex:1 1 0;min-width:0;height:100%;display:flex;align-items:flex-end}
.lm-bar i{display:block;width:74%;margin:0 auto;border-radius:1.5px 1.5px 0 0;background:var(--track);transition:background .12s}
.lm-bar.d i{background:var(--accent)}
.lm-bar.n i{background:var(--gold)}
.lm-bar.h i{background:var(--ink)}
.lm-resume{display:flex;align-items:center;gap:20px;margin-top:24px;flex-wrap:wrap}
.lm .lm-cta{display:inline-flex;align-items:center;justify-content:center;gap:10px;min-height:44px;padding:0 20px;border-radius:9px;background:var(--accent);color:var(--onaccent);font-size:14.5px;font-weight:600;transition:opacity .12s}
.lm-cta:hover{opacity:.9}
.lm .lm-cta:focus-visible{border-radius:9px}
.lm-resume p{flex:1;min-width:200px;font-size:14px;color:var(--sub);line-height:1.5}
.lm-resume p b{color:var(--ink);font-weight:600}
.lm-level{margin-top:56px}
.lm-level>h2{display:flex;align-items:baseline;justify-content:space-between;gap:16px;padding-bottom:12px;border-bottom:2px solid var(--ink);font-size:20px;font-weight:600;letter-spacing:-.015em;line-height:1.3}
.lm-level>h2 span{font-size:13px;font-weight:500;letter-spacing:0;color:var(--mute)}
.lm-track{display:grid;grid-template-columns:minmax(0,300px) minmax(0,1fr);gap:0 40px;padding:22px 0 18px;border-bottom:1px solid var(--line);content-visibility:auto;contain-intrinsic-size:auto 300px}
.lm-track h3{font-size:15.5px;font-weight:600;line-height:1.4;letter-spacing:-.005em;padding-top:9px}
.lm-track>div>p{margin-top:4px;font-size:13px;color:var(--mute)}
.lm-track>div>p.ok{color:var(--postxt)}
.lm .lm-row{display:flex;align-items:center;gap:14px;width:100%;padding:9px 12px;border-radius:8px}
.lm-row:hover{background:var(--hover)}
.lm-row>span.t{flex:1;min-width:0}
.lm-row b{display:block;font-size:15px;font-weight:500;line-height:1.4}
.lm-row small{display:block;font-size:13px;line-height:1.45;color:var(--mute);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lm-row>span.m{flex:0 0 auto;font-size:13px;color:var(--mute)}
.lm-dot{flex:0 0 auto;width:18px;height:18px;border-radius:50%;border:1.5px solid var(--line2);display:inline-flex;align-items:center;justify-content:center;color:var(--paper)}
.lm-dot.d{background:var(--pos);border-color:var(--pos)}
.lm-dot.n{border-color:var(--gold);border-width:5px}
.lm-foot{margin-top:40px;max-width:75ch;font-size:12.5px;line-height:1.6;color:var(--mute)}

/* outline */
.lm-side{flex:0 0 calc(288px + var(--gut));overflow-y:auto;overscroll-behavior:contain;padding:20px 14px 32px calc(18px + var(--gut));border-right:1px solid var(--line);scrollbar-width:thin;scrollbar-color:var(--line2) transparent}
.lm .lm-all{display:flex;align-items:center;gap:8px;width:100%;padding:7px 10px;border-radius:7px;font-size:13.5px;font-weight:600}
.lm-all:hover,.lm-tr:hover,.lm-ln:hover{background:var(--hover)}
.lm-prog{padding:6px 10px 14px;font-size:12.5px;color:var(--mute)}
.lm-prog i{display:block;height:3px;margin-top:7px;border-radius:2px;background:var(--track);overflow:hidden}
.lm-prog i u{display:block;height:100%;background:var(--accent);transition:width .3s}
.lm-gt{padding:16px 10px 6px;font-size:12.5px;font-weight:600;color:var(--mute)}
.lm .lm-tr{display:flex;align-items:center;gap:8px;width:100%;padding:8px 10px;border-radius:7px;font-size:13.5px;font-weight:600;line-height:1.35}
.lm-tr>span:first-child{flex:1;min-width:0}
.lm-tr em{font-style:normal;font-size:12px;font-weight:500;color:var(--mute)}
.lm-tr em.ok{color:var(--postxt)}
.lm-tr svg{color:var(--mute);transition:transform .15s}
.lm-tr[aria-expanded=true] svg{transform:rotate(180deg)}
.lm-lns{position:relative;margin:2px 0 8px 10px;padding-left:8px;border-left:1px solid var(--line)}
.lm .lm-ln{display:flex;align-items:flex-start;gap:8px;width:100%;padding:6px 10px;border-radius:7px;font-size:13.5px;line-height:1.4;color:var(--sub)}
.lm .lm-ln[aria-current=page]{background:var(--accent-soft);color:var(--ink);font-weight:600}
.lm-ln>span{flex:1;min-width:0}
.lm-ln>svg{margin-top:3px;color:var(--pos)}

/* lesson */
.lm-lesson{display:grid;grid-template-columns:minmax(0,720px);justify-content:center;gap:0 56px;padding:34px calc(40px + var(--gut)) 88px 40px}
.lm-lesson.rail{grid-template-columns:minmax(0,720px) 208px}
.lm-art{position:relative;min-width:0}
.lm-crumb{font-size:13.5px;color:var(--mute);line-height:1.5}
.lm .lm-crumb button{color:var(--sub)}
.lm-crumb button:hover{color:var(--ink);text-decoration:underline;text-underline-offset:3px}
.lm-art h1{margin-top:10px;font-size:34px;line-height:1.16;font-weight:600;letter-spacing:-.025em;text-wrap:balance}
.lm-sum{text-wrap:pretty;margin-top:14px;font-size:18px;line-height:1.55;color:var(--sub)}
.lm-meta{margin-top:18px;padding-bottom:22px;border-bottom:1px solid var(--line);display:flex;gap:18px;flex-wrap:wrap;font-size:13.5px;color:var(--mute)}
.lm-meta .ok{color:var(--postxt);display:inline-flex;align-items:center;gap:5px}
.lm-txt{padding-top:26px;font-size:17px;line-height:1.72}
.lm-txt p{margin-bottom:18px}
.lm-txt strong{font-weight:600}
.lm-txt h2{margin:40px 0 12px;font-size:22px;line-height:1.3;font-weight:600;letter-spacing:-.015em;scroll-margin-top:20px}
.lm-txt>h2:first-child{margin-top:0}
.lm-txt ul,.lm-txt ol{margin:0 0 20px;padding-left:24px}
.lm-txt li{margin-bottom:8px;padding-left:4px}
.lm-txt li::marker{color:var(--mute);font-variant-numeric:tabular-nums}
.lm-term{cursor:help;text-decoration:underline dotted var(--line2);text-decoration-thickness:1.5px;text-underline-offset:4px}
.lm-term:hover,.lm-term[aria-expanded=true]{text-decoration-color:var(--gold)}
.lm-def{position:absolute;z-index:15;width:min(330px,100%);padding:14px 16px;border:1px solid var(--line);border-radius:11px;background:var(--raise);box-shadow:var(--pop);font-size:14px;line-height:1.55;color:var(--sub)}
.lm .lm-def button{display:flex;align-items:center;gap:4px;margin-top:9px;font-size:14px;font-weight:600;color:var(--accent)}
.lm-def b{display:block;margin-bottom:3px;font-size:14.5px;font-weight:600;color:var(--ink)}
.lm-formula{margin:26px 0 28px;padding:18px 0;border-top:1px solid var(--line2);border-bottom:1px solid var(--line2)}
.lm-formula figcaption{font-size:14px;font-weight:600;line-height:1.4;color:var(--sub)}
.lm-formula pre{margin:10px 0 0;font-family:var(--mono);font-size:16px;font-weight:500;line-height:1.65;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--ink)}
.lm-formula p{margin:10px 0 0;font-size:14.5px;line-height:1.6;color:var(--sub)}
.lm-tbl{margin:26px 0 28px}
.lm-tbl figcaption{margin-bottom:10px;font-size:14.5px;font-weight:600;line-height:1.45}
.lm-scroll{overflow-x:auto;overscroll-behavior-x:contain;scrollbar-width:thin;scrollbar-color:var(--line2) transparent}
.lm-tbl table{width:100%;border-collapse:separate;border-spacing:0;font-size:14.5px;line-height:1.5}
.lm-tbl table.w{min-width:580px}
.lm-tbl th{padding:8px 16px 8px 0;border-bottom:1.5px solid var(--ink);text-align:left;vertical-align:bottom;font-size:13px;font-weight:600;color:var(--sub)}
.lm-tbl td{padding:10px 16px 10px 0;border-bottom:1px solid var(--line);vertical-align:top}
.lm-tbl th:last-child,.lm-tbl td:last-child{padding-right:0}
.lm-tbl td:first-child{font-weight:550;min-width:116px}
.lm-tbl .n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.lm-stack{border-top:1.5px solid var(--ink)}
.lm-stack>div{padding:13px 0;border-bottom:1px solid var(--line);font-size:15px;line-height:1.5}
.lm-stack b{display:block;font-weight:600}
.lm-stack span{display:block;margin-top:5px;color:var(--sub)}
.lm-stack span em{display:block;font-style:normal;font-size:12.5px;color:var(--mute)}
.lm-note{display:flex;gap:14px;margin:26px 0 28px;padding:16px 18px;border-radius:10px;background:var(--nb)}
.lm-note>svg{margin-top:3px;color:var(--nc)}
.lm-note>div{min-width:0;flex:1;font-size:15.5px;line-height:1.62}
.lm-note b.h{display:block;margin-bottom:2px;font-weight:600;color:var(--nc)}
.lm-skel{padding-top:28px;animation:lmShow .01s linear .16s both}
.lm-skel i{display:block;height:15px;margin-bottom:15px;border-radius:4px;background:var(--fill);animation:lmPulse 1.3s ease-in-out infinite}
@keyframes lmShow{from{opacity:0}to{opacity:1}}
@keyframes lmPulse{50%{opacity:.45}}
.lm-msg{margin:28px 0;padding:18px 20px;border-radius:10px;background:var(--amber-soft);display:flex;align-items:center;gap:16px;flex-wrap:wrap;font-size:15px}
.lm-msg span{flex:1;min-width:200px}
.lm .lm-btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:38px;padding:0 15px;border:1px solid var(--line2);border-radius:8px;background:var(--raise);font-size:14px;font-weight:550;white-space:nowrap;transition:border-color .12s}
.lm-btn:hover:not(:disabled){border-color:var(--ink)}
.lm .lm-btn[aria-pressed=true]{border-color:var(--ink);background:var(--ink);color:var(--paper)}

/* quiz */
.lm-quiz{margin-top:52px;padding-top:26px;border-top:2px solid var(--ink);scroll-margin-top:8px}
.lm-quiz>header{display:flex;align-items:baseline;justify-content:space-between;gap:16px}
.lm-quiz h2{font-size:22px;font-weight:600;letter-spacing:-.015em}
.lm-quiz>header span{font-size:14px;color:var(--mute)}
.lm-q{padding:24px 0 6px}
.lm-q>p{font-size:17px;font-weight:600;line-height:1.5;margin-bottom:12px}
.lm-opts{border-top:1px solid var(--line)}
.lm .lm-opt{display:flex;align-items:flex-start;gap:12px;width:100%;padding:12px 10px;border-bottom:1px solid var(--line);font-size:15.5px;line-height:1.5;transition:background .1s}
.lm-opt:not(:disabled):hover{background:var(--hover)}
.lm-opt>span:last-child{flex:1;min-width:0}
.lm-mark{flex:0 0 auto;width:22px;height:22px;margin-top:1px;border-radius:6px;border:1.5px solid var(--line2);display:inline-flex;align-items:center;justify-content:center;font-size:12px;font-weight:600;color:var(--sub)}
.lm-opt.r{background:var(--pos-soft)}
.lm-opt.w{background:var(--neg-soft)}
.lm-opt.r .lm-mark{background:var(--pos);border-color:var(--pos);color:#fff}
.lm-opt.w .lm-mark{background:var(--neg);border-color:var(--neg);color:#fff}
.lm .lm-opt.o{color:var(--mute)}
.lm-why{padding:14px 10px 4px;font-size:15px;line-height:1.62;color:var(--sub)}
.lm-why b{font-weight:600}
.lm-score{display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;margin-top:22px;font-size:16px}

/* end of lesson */
.lm-end{margin-top:52px;padding:24px;border-radius:12px;background:var(--fill)}
.lm-end>div:first-child{display:flex;align-items:center;justify-content:space-between;gap:16px 24px;flex-wrap:wrap}
.lm-end p{flex:1;min-width:220px;font-size:14px;line-height:1.5;color:var(--sub)}
.lm-end p b{display:block;font-size:16.5px;font-weight:600;line-height:1.4;color:var(--ink)}
.lm-pips{display:flex;gap:3px;margin-top:20px}
.lm-pips i{flex:1;height:4px;border-radius:2px;background:var(--track);transition:background .25s}
.lm-pips i.d{background:var(--pos)}
.lm-pips i.c{background:var(--gold)}
.lm-links{display:flex;justify-content:space-between;gap:16px;margin-top:16px;font-size:14px}
.lm .lm-links button{display:inline-flex;align-items:center;gap:6px;min-width:0;color:var(--sub);padding:4px 0}
.lm-links button:hover{color:var(--ink)}
.lm-links button span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}

/* rail */
.lm-rail{position:sticky;top:34px;align-self:start}
.lm-rail p{padding:0 0 8px 14px;font-size:13px;font-weight:600}
.lm-rail nav{border-left:1px solid var(--line)}
.lm .lm-toc{display:block;width:100%;margin-left:-1px;padding:5px 0 5px 14px;border-left:2px solid transparent;font-size:13px;line-height:1.45;color:var(--mute)}
.lm-toc:hover{color:var(--ink)}
.lm .lm-toc[aria-current=true]{border-left-color:var(--ink);color:var(--ink)}

/* phone lesson bar */
.lm-pick{position:relative;z-index:20;flex:0 0 auto;border-bottom:1px solid var(--line);background:var(--paper)}
.lm .lm-pickb{display:flex;align-items:center;gap:12px;width:100%;padding:10px 16px;font-size:14px}
.lm-pickb>span:first-child{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}
.lm-pickb>span.c{color:var(--mute);font-size:13px}
.lm-pickb svg{color:var(--mute);transition:transform .15s}
.lm-pickb[aria-expanded=true] svg{transform:rotate(180deg)}
.lm-sheet{position:absolute;left:0;right:0;top:100%;max-height:66vh;overflow-y:auto;overscroll-behavior:contain;padding:10px 8px 20px;background:var(--paper);border-bottom:1px solid var(--line);box-shadow:var(--pop)}
.lm-veil{position:fixed;inset:0;z-index:15;background:rgba(8,12,20,.45)}

.lm-empty{padding:56px 0;font-size:15.5px;color:var(--sub)}

/* ratio lab */
.lm-lab{margin:26px 0 32px;font-size:14px;line-height:1.5}
.lm-lab>header{display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap;padding-bottom:14px;border-bottom:2px solid var(--ink)}
.lm-lab>header b{display:block;font-size:18px;font-weight:600;letter-spacing:-.01em}
.lm-lab>header span{color:var(--sub)}
.lm-lab>header>div:last-child{display:flex;gap:8px}
.lm-lab fieldset{border:0;margin:20px 0 0;padding:0;min-width:0}
.lm-lab legend{padding:0;margin-bottom:10px;font-size:14.5px;font-weight:600}
.lm-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(148px,1fr));gap:12px}
.lm-grid label{display:flex;flex-direction:column;justify-content:flex-end;gap:5px;font-size:13px;line-height:1.35;color:var(--sub)}
.lm .lm-grid .lm-input{padding:0 11px;text-align:right;font-family:var(--mono);font-size:14px}
.lm-bal{display:flex;gap:10px;margin:22px 0 0;padding:11px 14px;border-radius:9px;font-size:14px}
.lm-bal svg{margin-top:3px}
.lm-figs{display:grid;grid-template-columns:repeat(auto-fit,minmax(88px,1fr));gap:12px;margin:22px 0 4px}
.lm-figs span{display:block;font-size:12.5px;color:var(--mute)}
.lm-figs b{font-size:18px;font-weight:600;letter-spacing:-.01em;font-variant-numeric:tabular-nums}
.lm-rat{margin-top:22px}
.lm-rat>b{display:block;padding-bottom:7px;border-bottom:1px solid var(--line2);font-size:14.5px;font-weight:600}
.lm-rat>div{display:grid;grid-template-columns:minmax(0,1fr) 76px 84px;gap:12px;align-items:center;padding:8px 0;border-bottom:1px solid var(--line)}
.lm-rat>div>span:first-child{font-size:14.5px}
.lm-rat small{display:block;font-size:12.5px;color:var(--mute)}
.lm-rat>div>b{text-align:right;font-size:15.5px;font-weight:600;font-variant-numeric:tabular-nums}
.lm-rat em{justify-self:end;font-style:normal;font-size:13px;font-weight:550}
.lm-lab>p{margin-top:16px;font-size:13px;line-height:1.6;color:var(--mute)}
.lm-center{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:24px;font-size:15px;color:var(--sub);text-align:center}

@media (max-width:1100px){.lm-side{flex-basis:256px}.lm-lesson{padding-left:28px;padding-right:28px}.lm-track{gap:0 24px;grid-template-columns:minmax(0,210px) minmax(0,1fr)}}
@media (max-width:860px){
  .lm-topin{height:46px;padding:0 4px 0 16px;gap:4px}
  .lm-tabs{gap:20px}
  .lm-find{flex:0 0 auto;position:static}
  .lm .lm-findopen{width:44px;height:44px;display:flex;align-items:center;justify-content:center;color:var(--sub)}
  .lm-findfull{position:absolute;inset:0;display:flex;align-items:center;gap:4px;padding:0 4px 0 12px;background:var(--paper);z-index:2}
  .lm-findfull .lm-findbox{flex:1}
  .lm-hits{left:8px;right:8px;width:auto;top:calc(100% + 6px)}
  .lm-home{padding:26px 16px 64px}
  .lm-home h1,.lm-art h1{font-size:27px}
  .lm-lede{font-size:15.5px}
  .lm-strip{margin-top:26px}
  .lm-bars{height:68px}
  .lm-crumb{display:none}
  .lm-art h1{margin-top:0}
  .lm-readout>span:last-child{display:none}
  .lm-resume .lm-cta{width:100%}
  .lm-level{margin-top:40px}
  .lm-track{display:block;padding:14px 0 10px}
  .lm-track h3{padding-top:0}
  .lm-track>div:first-child{margin-bottom:6px}
  .lm .lm-row{padding:10px 0;gap:12px}
  .lm-lesson{display:block;padding:20px 16px 64px}
  .lm-sum{font-size:16.5px}
  .lm-txt{font-size:16.5px;line-height:1.68}
  .lm-txt h2,.lm-quiz h2{font-size:20px}
  .lm-formula pre{font-size:14px}
  .lm-end{padding:18px 16px}
  .lm-end .lm-cta{width:100%}
  .lm-tbl table.w th:first-child,.lm-tbl table.w td:first-child{position:sticky;left:0;background:var(--paper)}
  .lm-rat>div{grid-template-columns:minmax(0,1fr) 68px 64px;gap:8px}
}
@media (prefers-reduced-motion:reduce){.lm *{transition:none!important;animation-duration:.01s!important;animation-iteration-count:1!important}}
`;

const ICONS = {
    check: <polyline points="20 6 9 17 4 12" />,
    x: <><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></>,
    left: <polyline points="15 18 9 12 15 6" />,
    right: <polyline points="9 18 15 12 9 6" />,
    down: <polyline points="6 9 12 15 18 9" />,
    search: <><circle cx="11" cy="11" r="7" /><line x1="20" y1="20" x2="16.5" y2="16.5" /></>,
    list: <><line x1="4" y1="6" x2="20" y2="6" /><line x1="4" y1="12" x2="20" y2="12" /><line x1="4" y1="18" x2="14" y2="18" /></>,
    bulb: <><path d="M9 18h6" /><path d="M10 21h4" /><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z" /></>,
    alert: <><path d="M10.3 3.9L2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" /><line x1="12" y1="9" x2="12" y2="13" /><line x1="12" y1="17" x2="12.01" y2="17" /></>,
    pin: <><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z" /><circle cx="12" cy="10" r="3" /></>,
    tip: <path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z" />,
};
function Icon({ name, size = 16, stroke = 2 }) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" style={{ flex: "0 0 auto", display: "block" }}>{ICONS[name]}</svg>
    );
}
function Dot({ done, now }) {
    return <span className={`lm-dot${done ? " d" : now ? " n" : ""}`} aria-hidden="true">{done && <Icon name="check" size={11} stroke={3.4} />}</span>;
}

const Ctx = createContext(null);        // { catalog, go }

/* ── Glossary words inside lessons ───────────────────────────────────────── */
/* Everyday words that are also glossary entries: linking them would mark the wrong sense too often. */
const TOO_COMMON = new Set(["put", "call", "gap", "base", "strike", "spread", "long", "short", "premium", "lot", "range", "trend", "support", "resistance", "volume", "margin", "return", "risk", "price", "value", "tax", "cash", "debt", "profit", "revenue", "equity", "expiry", "option", "options", "future", "futures", "stock", "share", "shares", "market", "capital", "hedge", "cover", "pledge", "moat", "peers", "signal", "stop", "target", "breakout", "pe", "yield", "basis", "new high", "futures contract", "gap up", "gap down", "leverage ratio", "candle", "assets", "sales", "turnover", "equity capital", "liabilities", "inventory", "merger", "index", "channel", "momentum", "correction", "base", "dip", "flag", "wedge", "hammer", "collar", "premium", "parity", "arbitrage", "hedging", "leverage", "benchmark", "correlation", "consolidation", "settlement", "bond", "gearing", "provisions", "consolidated", "standalone", "governance", "edge", "averaging", "recession", "goodwill impairment", "market price", "limit order", "trading range", "retracement", "acquisition", "takeover", "intangibles", "policy rate", "moat", "fair value", "net worth", "earnings", "working capital ratio"]);
const MAX_TERMS = 10;
const matcherCache = new WeakMap();
function termMatcher(dict) {
    let m = matcherCache.get(dict);
    if (m) return m;
    const byAlias = new Map();
    dict.all.forEach(t => {
        [...nameParts(t.term).slice(1), ...(t.aka || [])].flatMap(s => s.split(/\s+\/\s+|,/)).forEach(s => {
            const a = s.replace(/\s+/g, " ").trim();
            const key = a.toLowerCase();
            if (a.length < 2 || TOO_COMMON.has(key) || byAlias.has(key)) return;
            const acronym = (a.match(/[A-Z]/g) || []).length >= 2 && !a.includes(" ");
            if (!acronym && a.length < 4) return;
            byAlias.set(key, { term: t, exact: acronym ? a : null });
        });
    });
    const alts = [...byAlias.keys()].sort((a, b) => b.length - a.length).map(s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    m = { byAlias, re: alts.length ? new RegExp(`(^|[^A-Za-z0-9/&-])(${alts.join("|")})(?=s?(?:[^A-Za-z0-9/&-]|$))`, "gi") : null };
    matcherCache.set(dict, m);
    return m;
}

/* "**bold** text" → [{ s, b?, term? }]. `ctx` carries the terms already linked in this lesson. */
function tokenize(x, ctx) {
    const out = [];
    String(x ?? "").split(/(\*\*[^*]+\*\*)/g).forEach(part => {
        if (!part) return;
        if (part.length > 4 && part.startsWith("**") && part.endsWith("**")) { out.push({ s: part.slice(2, -2), b: true }); return; }
        if (!ctx || !ctx.m.re || ctx.used.size >= MAX_TERMS) { out.push({ s: part }); return; }
        let from = 0, hit;
        ctx.m.re.lastIndex = 0;
        while ((hit = ctx.m.re.exec(part)) && ctx.used.size < MAX_TERMS) {
            const e = ctx.m.byAlias.get(hit[2].toLowerCase());
            const at = hit.index + hit[1].length;
            if (!e || ctx.used.has(e.term.term) || (e.exact && e.exact !== hit[2])) continue;
            ctx.used.add(e.term.term);
            if (at > from) out.push({ s: part.slice(from, at) });
            out.push({ s: hit[2], term: e.term });
            from = at + hit[2].length;
        }
        if (from < part.length) out.push({ s: part.slice(from) });
    });
    return out;
}
function prepare(blocks, dict, title) {
    const m = termMatcher(dict);
    const used = new Set();
    // The lesson's own subject is explained in the lesson, so it needs no pop-up.
    if (m.re) { m.re.lastIndex = 0; let h; while ((h = m.re.exec(title))) used.add(m.byAlias.get(h[2].toLowerCase())?.term.term); }
    const ctx = { m, used };
    return blocks.map(b => {
        if (b.t === "p" || b.t === "callout") return { ...b, rich: tokenize(b.x, ctx) };
        if (b.t === "ul" || b.t === "ol") return { ...b, rich: (b.items || []).map(it => tokenize(it, ctx)) };
        return b;
    });
}
function Rich({ tokens }) {
    return tokens.map((k, i) => k.b ? <strong key={i}>{k.s}</strong>
        : k.term ? <span key={i} className="lm-term" role="button" tabIndex={0} aria-expanded="false" data-term={k.term.term}>{k.s}</span>
            : k.s);
}
const Inline = ({ x }) => <Rich tokens={tokenize(x)} />;

/* One pop-up for the whole article. Opens on hover, tap or Enter; positioned inside the article so it scrolls with the text. */
function TermPopup({ artRef, terms }) {
    const { go } = useContext(Ctx);
    const [open, setOpen] = useState(null);      // { term, left, top }
    useEffect(() => {
        const art = artRef.current;
        if (!art) return undefined;
        let timer = 0, el = null;
        const close = () => { clearTimeout(timer); if (el) el.setAttribute("aria-expanded", "false"); el = null; setOpen(null); };
        const show = (node) => {
            clearTimeout(timer);
            if (el === node) return;
            if (el) el.setAttribute("aria-expanded", "false");
            const term = terms.get(node.dataset.term);
            if (!term) return;
            el = node;
            el.setAttribute("aria-expanded", "true");
            const a = art.getBoundingClientRect(), rects = node.getClientRects(), r = rects[rects.length - 1];
            const w = Math.min(330, a.width);
            setOpen({ term, left: Math.max(0, Math.min(r.left - a.left - 8, a.width - w)), top: r.bottom - a.top + 8 });
        };
        const at = (e) => e.target.closest?.(".lm-term");
        const over = (e) => {
            if (e.pointerType === "touch") return;
            const n = at(e);
            if (n) { clearTimeout(timer); timer = setTimeout(show, 120, n); }
            else if (e.target.closest?.(".lm-def")) clearTimeout(timer);
            else if (el) { clearTimeout(timer); timer = setTimeout(close, 180); } else clearTimeout(timer);
        };
        const click = (e) => { const n = at(e); if (n) { if (el === n && e.pointerType === "touch") close(); else show(n); } };
        const key = (e) => {
            if (e.key === "Escape" && el) { close(); return; }
            const n = (e.key === "Enter" || e.key === " ") && at(e);
            if (n) { e.preventDefault(); if (el === n) close(); else show(n); }
        };
        const away = (e) => { if (el && !at(e) && !e.target.closest?.(".lm-def")) close(); };
        const leave = () => { clearTimeout(timer); if (el) timer = setTimeout(close, 180); };
        art.addEventListener("pointerover", over);
        art.addEventListener("pointerleave", leave);
        art.addEventListener("click", click);
        art.addEventListener("keydown", key);
        document.addEventListener("pointerdown", away);
        return () => {
            clearTimeout(timer);
            art.removeEventListener("pointerover", over);
            art.removeEventListener("pointerleave", leave);
            art.removeEventListener("click", click);
            art.removeEventListener("keydown", key);
            document.removeEventListener("pointerdown", away);
        };
    }, [artRef, terms]);
    if (!open) return null;
    return <div className="lm-def" role="status" style={{ left: open.left, top: open.top }}><b>{open.term.term}</b>{open.term.def}{open.term.slug && <button type="button" onClick={() => go({ kind: "term", id: open.term.slug })}>Read the full explanation<Icon name="right" size={14} stroke={2.4} /></button>}</div>;
}

/* ── Lesson blocks ───────────────────────────────────────────────────────── */
const NUMERIC_CELL = /^[()₹\d.,x%\s−+-]+$/;
const isNumericCell = (s) => { const c = String(s ?? "").replace(/\*\*/g, "").trim(); return c.length > 0 && NUMERIC_CELL.test(c); };
const NOTE = {
    warn: { c: "amber", icon: "alert", label: "Watch out" },
    india: { c: "gold", icon: "pin", label: "India context" },
    tip: { c: "pos", icon: "tip", label: "Tip" },
    idea: { c: "accent", icon: "bulb", label: "Key idea" },
};

function TableBlock({ b, mobile }) {
    const cols = b.head.length;
    const num = b.head.map((_, c) => c > 0 && b.rows.every(r => !r[c] || isNumericCell(r[c])) && b.rows.some(r => r[c]));
    const caption = b.caption && <figcaption>{b.caption}</figcaption>;
    if (mobile && cols <= 3 && !num.slice(1).every(Boolean)) {
        return (
            <figure className="lm-tbl">
                {caption}
                <div className="lm-stack">
                    {b.rows.map((r, i) => (
                        <div key={i}>
                            <b><Inline x={r[0]} /></b>
                            {r.slice(1).map((cell, k) => cell ? <span key={k}><em>{b.head[k + 1]}</em><Inline x={cell} /></span> : null)}
                        </div>
                    ))}
                </div>
            </figure>
        );
    }
    return (
        <figure className="lm-tbl">
            {caption}
            <div className="lm-scroll">
                <table className={cols > 3 ? "w" : undefined}>
                    <thead><tr>{b.head.map((h, c) => <th key={c} scope="col" className={num[c] ? "n" : undefined}>{h}</th>)}</tr></thead>
                    <tbody>{b.rows.map((r, i) => <tr key={i}>{r.map((cell, c) => <td key={c} className={num[c] ? "n" : undefined}><Inline x={cell} /></td>)}</tr>)}</tbody>
                </table>
            </div>
        </figure>
    );
}

function Block({ b, hid, mobile }) {
    switch (b.t) {
        case "p": return <p><Rich tokens={b.rich} /></p>;
        case "h": return <h2 id={hid}>{b.x}</h2>;
        case "ul":
        case "ol": { const Tag = b.t; return <Tag>{b.rich.map((it, i) => <li key={i}><Rich tokens={it} /></li>)}</Tag>; }
        case "formula": return (
            <figure className="lm-formula">
                <figcaption>{b.label}</figcaption>
                <pre>{b.expr}</pre>
                {b.note && <p><Inline x={b.note} /></p>}
            </figure>
        );
        case "table": return <TableBlock b={b} mobile={mobile} />;
        case "callout": {
            const n = NOTE[b.kind] || NOTE.idea;
            return (
                <aside className="lm-note" style={{ "--nb": `var(--${n.c}-soft)`, "--nc": n.c === "pos" ? "var(--postxt)" : `var(--${n.c})` }}>
                    <Icon name={n.icon} size={18} />
                    <div><b className="h">{b.title || n.label}</b><Rich tokens={b.rich} /></div>
                </aside>
            );
        }
        case "lab": return <RatioLab />;
        default: return null;
    }
}
const LessonText = memo(function LessonText({ blocks, lessonId, mobile }) {
    return <div className="lm-txt">{blocks.map((b, i) => <Block key={i} b={b} mobile={mobile} hid={b.t === "h" ? `lm-h-${lessonId}-${i}` : undefined} />)}</div>;
});

/* ── Quiz ────────────────────────────────────────────────────────────────── */
const Quiz = memo(function Quiz({ items, lessonId, last, onScore }) {
    const [picked, setPicked] = useState({});
    const n = items.length;
    const answered = Object.keys(picked).length;
    const correct = items.filter((q, i) => picked[i] === q.answer).length;
    const all = answered === n;
    const choose = (qi, oi) => {
        const np = { ...picked, [qi]: oi };
        setPicked(np);
        if (Object.keys(np).length === n) onScore(lessonId, items.filter((q, i) => np[i] === q.answer).length, n);
    };
    return (
        <section id="lm-quiz" className="lm-quiz" aria-label="Check yourself">
            <header>
                <h2>Check yourself</h2>
                <span className="lm-num">{answered ? `${answered} of ${n} answered` : last ? `Last score ${last[0]} of ${last[1]}` : `${n} ${n === 1 ? "question" : "questions"}`}</span>
            </header>
            {items.map((q, qi) => {
                const sel = picked[qi];
                const done = sel != null;
                return (
                    <div key={qi} className="lm-q">
                        <p id={`lm-q-${qi}`}>{q.q}</p>
                        <div className="lm-opts" role="group" aria-labelledby={`lm-q-${qi}`}>
                            {q.options.map((opt, oi) => {
                                const st = !done ? "" : oi === q.answer ? " r" : sel === oi ? " w" : " o";
                                return (
                                    <button key={oi} type="button" className={`lm-opt${st}`} disabled={done} onClick={() => choose(qi, oi)}>
                                        <span className="lm-mark" aria-hidden="true">{st === " r" ? <Icon name="check" size={13} stroke={3} /> : st === " w" ? <Icon name="x" size={13} stroke={3} /> : String.fromCharCode(65 + oi)}</span>
                                        <span>{opt}</span>
                                    </button>
                                );
                            })}
                        </div>
                        <div role="status">
                            {done && <div className="lm-why"><b style={{ color: sel === q.answer ? "var(--postxt)" : "var(--negtxt)" }}>{sel === q.answer ? "Correct." : "Not quite."}</b> {q.why}</div>}
                        </div>
                    </div>
                );
            })}
            {all && (
                <div className="lm-score">
                    <span><b>{correct} of {n} correct.</b>{correct < n ? " The explanations above show what to reread." : ""}</span>
                    <button type="button" className="lm-btn" onClick={() => setPicked({})}>Try again</button>
                </div>
            )}
        </section>
    );
});

/* ── Ratio Lab ───────────────────────────────────────────────────────────── */
const LAB_YEAR1 = {
    revenue: "24", cogs: "18", otherOpex: "3", otherIncome: "0", dep: "0.3", interest: "0.36", tax: "0.34",
    equity: "7", borrowings: "3", stBorrowings: "0", payables: "0.5", otherLiabs: "0",
    fixedAssets: "2.7", inventory: "5", receivables: "2", cash: "0.8", otherAssets: "0",
    cfo: "-0.2", capex: "0", shares: "5", price: "8",
};
const LAB_YEAR2 = {
    revenue: "30", cogs: "22.5", otherOpex: "3.6", otherIncome: "0", dep: "0.5", interest: "0.3", tax: "0.45",
    equity: "9.15", borrowings: "2.5", stBorrowings: "0", payables: "0.75", otherLiabs: "0",
    fixedAssets: "4.2", inventory: "5.9", receivables: "1.5", cash: "0.8", otherAssets: "0",
    cfo: "3", capex: "2", shares: "5", price: "8",
};
const LAB_GROUPS = [
    { title: "Profit and loss (₹ lakh)", fields: [
        ["revenue", "Revenue"], ["cogs", "Raw material / COGS"], ["otherOpex", "Employee + other expenses"],
        ["otherIncome", "Other income"], ["dep", "Depreciation"], ["interest", "Interest"], ["tax", "Tax"],
    ] },
    { title: "Where the money came from (₹ lakh)", fields: [
        ["equity", "Shareholders’ equity"], ["borrowings", "Total borrowings"], ["stBorrowings", "…of which due in 1 year"],
        ["payables", "Trade payables"], ["otherLiabs", "Other current liabilities"],
    ] },
    { title: "What it was spent on (₹ lakh)", fields: [
        ["fixedAssets", "Fixed assets, CWIP, investments"], ["inventory", "Inventory"], ["receivables", "Receivables"],
        ["cash", "Cash and bank"], ["otherAssets", "Other current assets"],
    ] },
    { title: "Cash flow and market", fields: [
        ["cfo", "Cash from operations (₹ lakh)"], ["capex", "Capex (₹ lakh)"], ["shares", "Shares (lakh)"], ["price", "Share price (₹)"],
    ] },
];
const toNum = (s) => { const n = Number(String(s ?? "").replace(/,/g, "").trim()); return Number.isFinite(n) ? n : 0; };
const div = (a, b) => (b === 0 || !Number.isFinite(a / b) ? null : a / b);
const high = (good, ok) => (x) => (x >= good ? "good" : x >= ok ? "watch" : "weak");
const low = (good, ok) => (x) => (x <= good ? "good" : x <= ok ? "watch" : "weak");

function computeLab(v) {
    const n = Object.fromEntries(Object.keys(LAB_YEAR1).map(k => [k, toNum(v[k])]));
    const ebitda = n.revenue - n.cogs - n.otherOpex;
    const ebit = ebitda + n.otherIncome - n.dep;
    const pat = ebit - n.interest - n.tax;
    const eps = div(pat, n.shares);
    const totalAssets = n.fixedAssets + n.inventory + n.receivables + n.cash + n.otherAssets;
    const funding = n.equity + n.borrowings + n.payables + n.otherLiabs;
    const currentAssets = n.inventory + n.receivables + n.cash + n.otherAssets;
    const currentLiab = n.payables + n.stBorrowings + n.otherLiabs;
    const mcap = n.price * n.shares;
    const ev = mcap + n.borrowings - n.cash;
    const fcf = n.cfo - n.capex;
    const recDays = div(n.receivables * 365, n.revenue);
    const invDays = div(n.inventory * 365, n.cogs);
    const payDays = div(n.payables * 365, n.cogs);
    return {
        figs: [["EBITDA", ebitda], ["EBIT", ebit], ["PAT", pat], ["EPS", eps, "₹"], ["Market cap", mcap], ["EV", ev], ["FCF", fcf]],
        totalAssets, funding, gap: totalAssets - funding, balanced: Math.abs(totalAssets - funding) < 0.005,
        groups: [
            ["Profitability", [
                ["Gross margin", div((n.revenue - n.cogs) * 100, n.revenue), "%", "(Revenue − COGS) ÷ Revenue"],
                ["EBITDA margin", div(ebitda * 100, n.revenue), "%", "EBITDA ÷ Revenue"],
                ["Net margin", div(pat * 100, n.revenue), "%", "PAT ÷ Revenue"],
                ["ROE", div(pat * 100, n.equity), "%", "PAT ÷ Equity", high(15, 10)],
                ["ROCE", div(ebit * 100, n.equity + n.borrowings), "%", "EBIT ÷ (Equity + Borrowings)", high(15, 10)],
                ["ROA", div(pat * 100, totalAssets), "%", "PAT ÷ Total assets"],
            ]],
            ["Valuation", [
                ["P/E", eps && eps > 0 ? n.price / eps : null, "x", "Price ÷ EPS"],
                ["P/B", div(mcap, n.equity), "x", "Market cap ÷ Equity"],
                ["EV/EBITDA", ebitda > 0 ? div(ev, ebitda) : null, "x", "(Market cap + Debt − Cash) ÷ EBITDA"],
                ["P/S", div(mcap, n.revenue), "x", "Market cap ÷ Revenue"],
                ["Earnings yield", pat > 0 ? div(pat * 100, mcap) : null, "%", "PAT ÷ Market cap"],
                ["FCF yield", div(fcf * 100, mcap), "%", "(CFO − Capex) ÷ Market cap"],
            ]],
            ["Leverage and liquidity", [
                ["Debt / equity", div(n.borrowings, n.equity), "x", "Borrowings ÷ Equity", low(1, 2)],
                ["Net debt / EBITDA", ebitda > 0 ? div(n.borrowings - n.cash, ebitda) : null, "x", "(Debt − Cash) ÷ EBITDA", low(2, 3.5)],
                ["Interest cover", n.interest > 0 ? div(ebit, n.interest) : null, "x", "EBIT ÷ Interest", high(3, 1.5)],
                ["Current ratio", div(currentAssets, currentLiab), "x", "Current assets ÷ Current liabilities", (x) => (x >= 1.2 && x <= 3 ? "good" : x >= 1 ? "watch" : "weak")],
                ["Quick ratio", div(currentAssets - n.inventory, currentLiab), "x", "(Current assets − Inventory) ÷ Current liabilities"],
            ]],
            ["Efficiency and cash quality", [
                ["Receivable days", recDays, " d", "Receivables ÷ Revenue × 365"],
                ["Inventory days", invDays, " d", "Inventory ÷ COGS × 365"],
                ["Payable days", payDays, " d", "Payables ÷ COGS × 365"],
                ["Cash conversion cycle", recDays != null && invDays != null && payDays != null ? recDays + invDays - payDays : null, " d", "Inventory + Receivable − Payable days"],
                ["Asset turnover", div(n.revenue, totalAssets), "x", "Revenue ÷ Total assets"],
                ["CFO / EBITDA", ebitda > 0 ? div(n.cfo * 100, ebitda) : null, "%", "Cash from operations ÷ EBITDA", high(60, 40)],
                ["CFO / PAT", pat > 0 ? div(n.cfo, pat) : null, "x", "Cash from operations ÷ PAT"],
                ["Capex / depreciation", div(n.capex, n.dep), "x", "Capex ÷ Depreciation"],
            ]],
        ],
    };
}
const fmt = (v, max = 2, min = 0) => (v == null || !Number.isFinite(v) ? "—" : v.toLocaleString("en-IN", { minimumFractionDigits: min, maximumFractionDigits: max }));
const fmtRatio = (v, u) => (v == null || !Number.isFinite(v) ? "—" : (u === " d" ? fmt(v, 0) : fmt(v, 1, 1)) + u);
const TONE = { good: ["Healthy", "var(--postxt)"], watch: ["Watch", "var(--amber)"], weak: ["Weak", "var(--negtxt)"] };

function RatioLab() {
    const [vals, setVals] = useState(LAB_YEAR1);
    const res = useMemo(() => computeLab(vals), [vals]);
    const same = (y) => Object.keys(y).every(k => vals[k] === y[k]);
    return (
        <section className="lm-lab" aria-label="Ratio lab">
            <header>
                <div><b>Ravi's kirana shop</b><span>Change any number and every ratio updates.</span></div>
                <div>
                    <button type="button" className="lm-btn" aria-pressed={same(LAB_YEAR1)} onClick={() => setVals(LAB_YEAR1)}>Year 1</button>
                    <button type="button" className="lm-btn" aria-pressed={same(LAB_YEAR2)} onClick={() => setVals(LAB_YEAR2)}>Year 2</button>
                </div>
            </header>
            {LAB_GROUPS.map(g => (
                <fieldset key={g.title}>
                    <legend>{g.title}</legend>
                    <div className="lm-grid">
                        {g.fields.map(([k, label]) => (
                            <label key={k}>{label}<input type="text" inputMode="decimal" className="lm-input" value={vals[k]} onChange={e => { const v = e.target.value; setVals(p => ({ ...p, [k]: v })); }} /></label>
                        ))}
                    </div>
                </fieldset>
            ))}
            <div role="status" className="lm-bal" style={{ background: res.balanced ? "var(--pos-soft)" : "var(--amber-soft)", color: res.balanced ? "var(--postxt)" : "var(--amber)" }}>
                <Icon name={res.balanced ? "check" : "alert"} size={16} />
                <span>{res.balanced
                    ? `The balance sheet balances: assets of ₹${fmt(res.totalAssets)} lakh equal liabilities plus equity.`
                    : `The balance sheet is off by ₹${fmt(Math.abs(res.gap))} lakh: assets are ₹${fmt(res.totalAssets)} lakh, liabilities plus equity ₹${fmt(res.funding)} lakh. Real statements always balance, so change an input.`}</span>
            </div>
            <div className="lm-figs">{res.figs.map(([k, v, pre]) => <div key={k}><span>{k}</span><b>{v == null ? "—" : `${pre || ""}${fmt(v)}`}</b></div>)}</div>
            {res.groups.map(([title, items]) => (
                <div key={title} className="lm-rat">
                    <b>{title}</b>
                    {items.map(([k, v, u, f, tone]) => {
                        const t = tone && v != null ? TONE[tone(v)] : null;
                        return <div key={k}><span>{k}<small>{f}</small></span><b>{fmtRatio(v, u)}</b><em style={t ? { color: t[1] } : undefined}>{t ? t[0] : ""}</em></div>;
                    })}
                </div>
            ))}
            <p>Healthy, watch and weak are rough rules of thumb for a typical non-financial company. They are for learning, not advice, and do not fit banks, NBFCs or very cyclical businesses.</p>
        </section>
    );
}

/* ── The course drawn like a volume pane: one bar per lesson, height = reading time ── */
function CourseStrip({ sec, done, nextId, onPick, left }) {
    const [hover, setHover] = useState(null);
    const lessons = sec.lessons;
    const doneN = lessons.filter(l => done[l.id]).length;
    const max = Math.max(1, ...lessons.map(minutesOf));
    const segs = sec.groups || sec.tracks.map(t => ({ id: t.id, tracks: [t] }));
    const at = (e) => { const n = e.target.closest?.("[data-id]"); return n ? n.dataset.id : null; };
    const h = hover && lessons.find(l => l.id === hover);
    return (
        <div className="lm-strip">
            <div className="lm-readout lm-num">
                {h ? <span><b>{h.title}</b>, {minutesOf(h)} min{done[h.id] ? ", done" : ""}</span>
                    : <span><b>{doneN} of {lessons.length}</b> lessons done{left ? `, ${readingTime(left)} left to read` : ""}</span>}
                <span>{h ? h.trackTitle : "Taller bars are longer lessons"}</span>
            </div>
            <div className="lm-bars" role="img" aria-label={`${doneN} of ${lessons.length} lessons done`}
                onPointerMove={e => { const id = at(e); if (id !== hover) { setHover(id); if (id) prefetchLessonBodies([id], sec.version); } }}
                onPointerLeave={() => setHover(null)}
                onClick={e => { const id = at(e); if (id) onPick(id); }}>
                {segs.map(g => {
                    const ls = g.tracks.flatMap(t => t.lessons);
                    return (
                        <div key={g.id} className="lm-seg" style={{ flex: `${ls.length} 1 0` }}>
                            {ls.map(l => (
                                <div key={l.id} data-id={l.id} className={`lm-bar${done[l.id] ? " d" : l.id === nextId ? " n" : ""}${l.id === hover ? " h" : ""}`}>
                                    <i style={{ height: `${Math.max(12, (minutesOf(l) / max) * 100)}%` }} />
                                </div>
                            ))}
                        </div>
                    );
                })}
            </div>
        </div>
    );
}

/* ── Contents page ───────────────────────────────────────────────────────── */
/* What to open next in a section: the lesson last opened if unfinished, else the first unfinished after it. */
function nextLesson(sec, progress) {
    const ls = sec.lessons;
    const i = ls.findIndex(l => l.id === progress.last);
    const open = (l) => !progress.done[l.id];
    if (i >= 0) { if (open(ls[i])) return ls[i]; return ls.slice(i).find(open) || ls.find(open) || null; }
    return ls.find(open) || null;
}

function Home({ sec, progress }) {
    const { catalog, go } = useContext(Ctx);
    const { done } = progress;
    const next = nextLesson(sec, progress);
    const nextId = next ? next.id : null;
    const left = sec.lessons.reduce((s, l) => s + (done[l.id] ? 0 : minutesOf(l)), 0);
    const started = sec.lessons.some(l => done[l.id] || l.id === progress.last);
    const pick = useCallback((id) => go({ kind: "lesson", id }), [go]);
    // The lesson behind the main button, and the rest of its track, are ready before the click.
    useEffect(() => {
        if (!nextId) return undefined;
        const l = catalog.LESSONS[catalog.LESSON_INDEX[nextId]];
        const track = sec.tracks.find(t => t.id === l.trackId);
        return whenIdle(() => prefetchLessonBodies(track.lessons.map(x => x.id), catalog.version));
    }, [nextId, sec, catalog]);
    const warm = useCallback((e) => {
        const id = e.target.closest?.("[data-id]")?.dataset.id;
        if (id) prefetchLessonBodies([id], catalog.version);
    }, [catalog]);
    const stripSec = useMemo(() => ({ ...sec, version: catalog.version }), [sec, catalog]);

    const track = (t) => {
        const d = t.lessons.filter(l => done[l.id]).length;
        const n = t.lessons.length;
        const min = t.lessons.reduce((s, l) => s + minutesOf(l), 0);
        return (
            <section key={t.id} className="lm-track" aria-label={t.title}>
                <div>
                    <h3>{t.title}</h3>
                    <p className={`lm-num${d === n ? " ok" : ""}`}>{d === n ? "All done" : d ? `${d} of ${n} done` : `${n} ${n === 1 ? "lesson" : "lessons"}, ${readingTime(min)}`}</p>
                </div>
                <div>
                    {t.lessons.map(l => (
                        <button key={l.id} type="button" className="lm-row" data-id={l.id} onClick={() => pick(l.id)}>
                            <Dot done={!!done[l.id]} now={l.id === nextId} />
                            <span className="t"><b>{l.title}</b>{l.summary && <small>{l.summary}</small>}</span>
                            <span className="m lm-num">{minutesOf(l)} min</span>
                        </button>
                    ))}
                </div>
            </section>
        );
    };
    return (
        <div className="lm-home" onPointerOver={warm} onFocus={warm}>
            <h1>{sec.title}</h1>
            <p className="lm-lede">{sec.sub(sec.lessons.length)}</p>
            <CourseStrip sec={stripSec} done={done} nextId={nextId} onPick={pick} left={left} />
            <div className="lm-resume">
                {next ? (
                    <>
                        <button type="button" className="lm-cta" data-id={nextId} onClick={() => pick(nextId)}>{started ? "Continue" : "Start the first lesson"}<Icon name="right" size={16} stroke={2.4} /></button>
                        <p><b>{next.title}</b><br />{next.trackTitle}, {minutesOf(next)} min</p>
                    </>
                ) : <p><b>You have finished every lesson here.</b><br />Open any lesson below to read it again.</p>}
            </div>
            {sec.groups ? sec.groups.map(g => {
                const ls = g.tracks.flatMap(t => t.lessons);
                return (
                    <section key={g.id} className="lm-level">
                        <h2>{g.title}<span className="lm-num">{ls.filter(l => done[l.id]).length} of {ls.length} done</span></h2>
                        {g.tracks.map(track)}
                    </section>
                );
            }) : <div className="lm-level" style={{ marginTop: 44, borderTop: "2px solid var(--ink)" }}>{sec.tracks.map(track)}</div>}
            {sec.foot && <p className="lm-foot">{sec.foot}</p>}
        </div>
    );
}

/* ── Outline ─────────────────────────────────────────────────────────────── */
const OutlineTrack = memo(function OutlineTrack({ t, open, onToggle, activeId, done, onPick, onWarm }) {
    const d = t.lessons.filter(l => done[l.id]).length;
    return (
        <div>
            <button type="button" className="lm-tr" aria-expanded={open} onClick={() => onToggle(t.id)}>
                <span>{t.title}</span>
                <em className={`lm-num${d === t.lessons.length ? " ok" : ""}`}>{d}/{t.lessons.length}</em>
                <Icon name="down" size={14} stroke={2.4} />
            </button>
            {open && (
                <div className="lm-lns">
                    {t.lessons.map(l => (
                        <button key={l.id} type="button" className="lm-ln" aria-current={l.id === activeId ? "page" : undefined} onPointerEnter={() => onWarm(l.id)} onClick={() => onPick(l.id)}>
                            <span>{l.title}</span>
                            {done[l.id] && <Icon name="check" size={14} stroke={2.8} />}
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
});

function Outline({ sec, lesson, done }) {
    const { catalog, go } = useContext(Ctx);
    const [open, setOpen] = useState({ [lesson.trackId]: true });
    // The track being read is opened during render, so the active row is there on the first paint.
    const shown = useRef(lesson.trackId);
    if (shown.current !== lesson.trackId) {
        shown.current = lesson.trackId;
        if (!open[lesson.trackId]) setOpen(o => ({ ...o, [lesson.trackId]: true }));
    }
    const toggle = useCallback((id) => setOpen(o => ({ ...o, [id]: !o[id] })), []);
    const pick = useCallback((id) => go({ kind: "lesson", id }), [go]);
    const warm = useCallback((id) => prefetchLessonBodies([id], catalog.version), [catalog.version]);
    const doneN = sec.lessons.filter(l => done[l.id]).length;
    const track = (t) => <OutlineTrack key={t.id} t={t} open={!!open[t.id]} onToggle={toggle} activeId={t.id === lesson.trackId ? lesson.id : null} done={done} onPick={pick} onWarm={warm} />;
    return (
        <nav aria-label="Course outline">
            <button type="button" className="lm-all" onClick={() => go({ kind: "home", sid: sec.id })}><Icon name="list" size={15} />All lessons</button>
            <div className="lm-prog lm-num">{doneN} of {sec.lessons.length} done<i><u style={{ width: `${(doneN / sec.lessons.length) * 100}%` }} /></i></div>
            {sec.groups ? sec.groups.map(g => <section key={g.id} aria-label={g.title}><div className="lm-gt">{g.title}</div>{g.tracks.map(track)}</section>) : sec.tracks.map(track)}
        </nav>
    );
}

/* ── Right rail: headings in this lesson ─────────────────────────────────── */
function Rail({ heads, scrollRef, title = "In this lesson" }) {
    const [active, setActive] = useState(null);
    useEffect(() => {
        const el = scrollRef.current;
        if (!el) return undefined;
        let raf = 0;
        const run = () => {
            raf = 0;
            const line = el.getBoundingClientRect().top + 130;
            let cur = null;
            for (const h of heads) {
                const n = document.getElementById(h.id);
                if (!n || n.getBoundingClientRect().top > line) break;
                cur = h.id;
            }
            if (el.scrollTop + el.clientHeight >= el.scrollHeight - 4 && heads.length) cur = heads[heads.length - 1].id;
            setActive(cur);
        };
        const on = () => { if (!raf) raf = requestAnimationFrame(run); };
        on();
        el.addEventListener("scroll", on, { passive: true });
        return () => { el.removeEventListener("scroll", on); if (raf) cancelAnimationFrame(raf); };
    }, [heads, scrollRef]);
    if (heads.length < 2) return <div />;
    return (
        <aside className="lm-rail">
            <p>{title}</p>
            <nav aria-label={title}>
                {heads.map(h => <button key={h.id} type="button" className="lm-toc" aria-current={active === h.id} onClick={() => document.getElementById(h.id)?.scrollIntoView({ behavior: scrollBehavior(), block: "start" })}>{h.text}</button>)}
            </nav>
        </aside>
    );
}

/* ── Lesson ──────────────────────────────────────────────────────────────── */
function Lesson({ lesson, sec, progress, setDone, onScore, mobile, rail, scrollRef }) {
    const { catalog, dict, go } = useContext(Ctx);
    const body = useLessonBody(lesson.id, catalog.version);
    const artRef = useRef(null);
    const ready = body.status === "ready";
    const data = body.data;
    const list = sec.lessons;
    const idx = list.indexOf(lesson);
    const prev = list[idx - 1] || null;
    const next = list[idx + 1] || null;
    const isDone = !!progress.done[lesson.id];
    const track = sec.tracks.find(t => t.id === lesson.trackId);
    const level = catalog.LEVEL_OF[lesson.trackId];

    const blocks = useMemo(() => (ready ? prepare(data.blocks, dict, lesson.title) : null), [ready, data, dict, lesson.title]);
    const terms = useMemo(() => new Map(dict.all.map(t => [t.term, t])), [dict]);
    const quiz = ready && data.quiz.length ? data.quiz : null;
    const heads = useMemo(() => {
        if (!blocks) return [];
        const hs = blocks.map((b, i) => (b.t === "h" ? { id: `lm-h-${lesson.id}-${i}`, text: b.x } : null)).filter(Boolean);
        return quiz ? [...hs, { id: "lm-quiz", text: "Check yourself" }] : hs;
    }, [blocks, quiz, lesson.id]);

    // Once this lesson is on screen, fetch the rest of its track and the next lesson in one request.
    useEffect(() => {
        if (!ready) return undefined;
        const ids = [...new Set([next?.id, ...track.lessons.map(l => l.id)])].filter(Boolean);
        return whenIdle(() => prefetchLessonBodies(ids, catalog.version));
    }, [ready, lesson.id, next, track, catalog.version]);

    const openNext = () => go(next ? { kind: "lesson", id: next.id } : { kind: "home", sid: sec.id });
    const trackDone = track.lessons.filter(l => progress.done[l.id]).length;

    return (
        <div className={`lm-lesson${rail ? " rail" : ""}`}>
            <article ref={artRef} className="lm-art">
                <div className="lm-crumb"><button type="button" onClick={() => go({ kind: "home", sid: sec.id })}>{TAB_LABEL[sec.id] || sec.title}</button> / {lesson.trackTitle}</div>
                <h1 tabIndex={-1} id="lm-title">{lesson.title}</h1>
                {lesson.summary && <p className="lm-sum">{lesson.summary}</p>}
                <p className="lm-meta lm-num">
                    <span>{minutesOf(lesson)} min read</span>
                    <span>Lesson {idx + 1} of {list.length}</span>
                    {level && <span>{level}</span>}
                    {isDone && <span className="ok"><Icon name="check" size={14} stroke={2.8} />Done</span>}
                </p>
                {ready ? (
                    <>
                        <LessonText blocks={blocks} lessonId={lesson.id} mobile={mobile} />
                        {quiz && <Quiz items={quiz} lessonId={lesson.id} last={progress.quiz[lesson.id]} onScore={onScore} />}
                        <TermPopup artRef={artRef} terms={terms} />
                    </>
                ) : body.status === "error" ? (
                    <div role="alert" className="lm-msg">
                        <span>{body.notFound ? "This lesson is no longer available. Pick another from the outline." : "This lesson did not load. Check your connection and try again."}</span>
                        {!body.notFound && <button type="button" className="lm-btn" onClick={body.retry}>Try again</button>}
                    </div>
                ) : (
                    <div className="lm-skel" role="status" aria-label="Loading lesson">{[96, 100, 88, 94, 62, 98, 91, 74].map((w, i) => <i key={i} style={{ width: `${w}%`, marginTop: i === 5 ? 34 : 0 }} />)}</div>
                )}

                {ready && (
                    <div className="lm-end">
                        <div>
                            <p>{next ? <>Next lesson<b>{next.title}</b></> : <>Last lesson<b>You have reached the end of this course</b></>}</p>
                            <button type="button" className="lm-cta" onClick={() => { if (!isDone) setDone(lesson.id, true); openNext(); }}>
                                {isDone ? (next ? "Next lesson" : "All lessons") : (next ? "Mark done and continue" : "Mark done and finish")}<Icon name="right" size={16} stroke={2.4} />
                            </button>
                        </div>
                        <div className="lm-pips" role="img" aria-label={`${trackDone} of ${track.lessons.length} done in ${track.title}`}>
                            {track.lessons.map(l => <i key={l.id} className={progress.done[l.id] ? "d" : l.id === lesson.id ? "c" : undefined} />)}
                        </div>
                        <div className="lm-links">
                            {prev ? <button type="button" onClick={() => go({ kind: "lesson", id: prev.id })}><Icon name="left" size={15} /><span>{prev.title}</span></button> : <span />}
                            <button type="button" style={{ flex: "0 0 auto" }} onClick={() => setDone(lesson.id, !isDone)}>{isDone ? "Mark as not done" : "Mark done"}</button>
                        </div>
                    </div>
                )}
                {sec.foot && <p className="lm-foot">{sec.foot}</p>}
            </article>
            {rail && <Rail heads={heads} scrollRef={scrollRef} />}
        </div>
    );
}

/* ── Terms: full explanations from lrn_terms merged with the short glossary ── */
const nameParts = (term) => {
    const inner = [...term.matchAll(/\(([^)]+)\)/g)].map(x => x[1]);
    return [term, term.replace(/\([^)]*\)/g, " "), ...inner].map(s => s.replace(/\s+/g, " ").trim()).filter(Boolean);
};
/* { all, guides, extras, bySlug }: a glossary entry that has a full page is dropped in favour of the page. */
function buildDict(catalog, list) {
    const guides = (list || []).map(g => ({ ...g, def: g.short, kind: g.category }));
    const bySlug = new Map(guides.map(g => [g.slug, g]));
    const alias = new Set(guides.flatMap(g => [g.term, ...g.aka]).map(s => s.toLowerCase()));
    const extras = catalog.ALL_TERMS.filter(t => !nameParts(t.term).some(s => alias.has(s.toLowerCase())));
    return { guides, extras, bySlug, all: [...guides, ...extras] };
}
const rankTerm = (g, s) => {
    const names = [g.term, ...(g.aka || []), ...(g.also || [])].map(x => x.toLowerCase());
    return names[0] === s ? 0 : names.includes(s) ? 1 : names.some(x => x.startsWith(s)) ? 2 : names.some(x => x.includes(s)) ? 3 : 9;
};
/* Lessons whose title names this term. */
function lessonsAbout(catalog, g) {
    const names = [g.term, ...g.aka].filter(a => a.length > 2 && !TOO_COMMON.has(a.toLowerCase())).map(a => a.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    if (!names.length) return [];
    const re = new RegExp(`(^|[^A-Za-z0-9])(${names.join("|")})s?([^A-Za-z0-9]|$)`, "i");
    return catalog.LESSONS.filter(l => re.test(l.title)).slice(0, 4);
}
function useTermsUi(needed) {
    const [state, setState] = useState({ ui: termsUi, failed: false });
    const load = useCallback(() => { setState({ ui: termsUi, failed: false }); importTermsUi().then(ui => setState({ ui, failed: false })).catch(() => setState({ ui: null, failed: true })); }, []);
    useEffect(() => { if (needed && !termsUi) load(); else if (needed && !state.ui) setState({ ui: termsUi, failed: false }); }, [needed, load, state.ui]);
    return { ui: termsUi || state.ui, failed: state.failed, load };
}
const TermsLoading = () => <div className="lm-home"><div className="lm-skel" role="status" aria-label="Loading terms"><i style={{ width: "50%", height: 32 }} /><i style={{ width: "76%" }} /><i style={{ height: 220, marginTop: 36 }} /></div></div>;

/* ── Search: lessons and terms, all from the catalog already in memory ───── */
function searchCatalog(catalog, dict, query) {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return null;
    const s = words.join(" ");
    const lessons = [];
    catalog.LESSONS.forEach(l => {
        const t = l.title.toLowerCase();
        const hay = `${t} ${l.trackTitle.toLowerCase()} ${(l.summary || "").toLowerCase()}`;
        if (!words.every(w => hay.includes(w))) return;
        lessons.push([t.startsWith(s) ? 0 : t.includes(s) ? 1 : words.every(w => t.includes(w)) ? 2 : 3, l]);
    });
    const terms = dict.all.map(g => [rankTerm(g, s), g]).filter(x => x[0] < 9);
    const top = (a, n) => a.sort((x, y) => x[0] - y[0]).slice(0, n).map(x => x[1]);
    return { lessons: top(lessons, 7), terms: top(terms, 5) };
}

function Search({ mobile }) {
    const { catalog, dict, go } = useContext(Ctx);
    const [q, setQ] = useState("");
    const [open, setOpen] = useState(false);
    const [cur, setCur] = useState(0);
    const box = useRef(null);
    const input = useRef(null);
    const hits = useMemo(() => (open ? searchCatalog(catalog, dict, q) : null), [open, catalog, dict, q]);
    const flat = hits ? [...hits.terms.map(t => (t.slug ? { kind: "term", id: t.slug } : { kind: "terms", q: t.term })), ...hits.lessons.map(l => ({ kind: "lesson", id: l.id }))] : [];
    const close = useCallback(() => { setOpen(false); setQ(""); setCur(0); }, []);
    useEffect(() => {
        if (!open) return undefined;
        const away = (e) => { if (!box.current?.contains(e.target)) close(); };
        document.addEventListener("pointerdown", away);
        return () => document.removeEventListener("pointerdown", away);
    }, [open, close]);
    useEffect(() => { if (mobile && open) input.current?.focus(); }, [mobile, open]);
    const pick = (v) => { if (!v) return; close(); input.current?.blur(); go(v); };
    const onKey = (e) => {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            if (flat.length) setCur(c => (c + (e.key === "ArrowDown" ? 1 : flat.length - 1)) % flat.length);
        } else if (e.key === "Enter") { e.preventDefault(); pick(flat[cur]); }
        else if (e.key === "Escape") { close(); input.current?.blur(); }
    };
    const onHover = (i, id) => { setCur(i); if (!id) return; if (flat[i].kind === "lesson") prefetchLessonBodies([id], catalog.version); else prefetchTerms([id]); };
    const row = (i, title, sub, v) => (
        <button key={i} id={`lm-hit-${i}`} type="button" role="option" aria-selected={i === cur} tabIndex={-1} className="lm-hit" onPointerEnter={() => onHover(i, v.id)} onClick={() => pick(v)}><b>{title}</b><span>{sub}</span></button>
    );
    const field = (
        <label className="lm-findbox"><Icon name="search" size={16} />
            <input ref={input} type="search" className="lm-input" role="combobox" aria-expanded={!!hits} aria-controls="lm-hits" aria-activedescendant={flat.length ? `lm-hit-${cur}` : undefined} aria-label="Search lessons and terms" autoComplete="off"
                placeholder="Search lessons and terms" value={q} onFocus={() => setOpen(true)} onChange={e => { setQ(e.target.value); setCur(0); setOpen(true); }} onKeyDown={onKey} />
        </label>
    );
    return (
        <div ref={box} className="lm-find">
            {!mobile ? field : open
                ? <div className="lm-findfull">{field}<button type="button" className="lm-findopen" aria-label="Close search" onClick={close}><Icon name="x" size={18} /></button></div>
                : <button type="button" className="lm-findopen" aria-label="Search lessons and terms" onClick={() => setOpen(true)}><Icon name="search" size={18} /></button>}
            {hits && (
                <div id="lm-hits" className="lm-hits" role="listbox" aria-label="Results">
                    {!flat.length && <div className="lm-none">Nothing matches “{q}”. Try a shorter word.</div>}
                    {hits.terms.length > 0 && <div className="lm-hitcap">Terms</div>}
                    {hits.terms.map((t, i) => row(i, t.term, t.def, flat[i]))}
                    {hits.lessons.length > 0 && <div className="lm-hitcap">Lessons</div>}
                    {hits.lessons.map((l, i) => row(hits.terms.length + i, l.title, `${TAB_LABEL[l.sectionId] || catalog.SECTIONS[l.sectionId]?.title}, ${l.trackTitle}`, flat[hits.terms.length + i]))}
                </div>
            )}
        </div>
    );
}

/* ── URL ↔ view ──────────────────────────────────────────────────────────── */
function lastSection(catalog) {
    const l = catalog.LESSONS[catalog.LESSON_INDEX[loadProgress().last]];
    return l && catalog.SECTIONS[l.sectionId] ? l.sectionId : catalog.SECTION_IDS[0];
}
function viewFromPath(catalog, pathname) {
    const [seg, sub] = pathname.startsWith(BASE) ? segments(pathname) : [];
    if (seg === "terms" && sub) return { kind: "term", id: sub.toLowerCase() };
    if (seg === "terms" || seg === "glossary") return { kind: "terms" };
    const sid = catalog.SECTION_IDS.find(id => slugOf(id) === seg);
    if (sid) return { kind: "home", sid };
    if (seg && catalog.LESSON_INDEX[seg] != null) return { kind: "lesson", id: seg };
    return { kind: "home", sid: lastSection(catalog) };
}
const pathOf = (v) => `${BASE}/${v.kind === "terms" ? "terms" : v.kind === "term" ? `terms/${encodeURIComponent(v.id)}` : v.kind === "home" ? slugOf(v.sid) : encodeURIComponent(v.id)}`;

function setMeta(selector, attr, value) { document.head.querySelector(selector)?.setAttribute(attr, value); }

/* ── Module ──────────────────────────────────────────────────────────────── */
function LearnBody({ catalog, vars, onPageView }) {
    const mobile = useMedia("(max-width: 860px)");
    const wide = useMedia("(min-width: 1240px)");
    const [progress, setProgress] = useState(loadProgress);
    const [nav, setNav] = useState(() => ({ view: viewFromPath(catalog, window.location.pathname), top: 0 }));
    const [menu, setMenu] = useState(false);
    const scrollRef = useRef(null);
    const sideRef = useRef(null);
    const barRef = useRef(null);
    const scrolls = useRef(new Map());          // path → scroll position, for Back

    const termData = useTerms();
    const dict = useMemo(() => buildDict(catalog, termData.list), [catalog, termData.list]);
    // A lesson can vanish when a new catalog arrives: fall back to the contents page.
    const view = nav.view.kind === "lesson" && catalog.LESSON_INDEX[nav.view.id] == null ? { kind: "home", sid: lastSection(catalog) }
        : nav.view.kind === "term" && dict.guides.length && !dict.bySlug.has(nav.view.id) ? { kind: "terms" }
            : nav.view.kind === "home" && !catalog.SECTIONS[nav.view.sid]?.lessons.length ? { kind: "home", sid: catalog.SECTION_IDS[0] } : nav.view;
    const lesson = view.kind === "lesson" ? catalog.LESSONS[catalog.LESSON_INDEX[view.id]] : null;
    const onTerms = view.kind === "terms" || view.kind === "term";
    const guide = view.kind === "term" ? dict.bySlug.get(view.id) || null : null;
    const { ui, failed: uiFailed, load: loadUi } = useTermsUi(onTerms);
    // Term text and pages are fetched at once when needed, otherwise once the current page has settled.
    useEffect(() => {
        if (onTerms) { loadTerms(); return undefined; }
        return whenIdle(() => { loadTerms(); importTermsUi().catch(() => { }); });
    }, [onTerms]);
    const guideLessons = useMemo(() => (guide ? lessonsAbout(catalog, guide) : []), [catalog, guide]);
    const text = useTermBody(guide ? guide.slug : null, guide ? guide.rev : null);
    const guideHeads = useMemo(() => (text.data && ui ? ui.termHeads(text.data) : []), [text.data, ui]);
    // With a page on screen, fetch its links and its neighbours in the same group in one request.
    useEffect(() => {
        if (!guide || !text.data) return undefined;
        const near = dict.guides.filter(g => g.category === guide.category && g.group === guide.group).map(g => g.slug);
        return whenIdle(() => prefetchTerms([...(text.data.related || []), text.data.versus?.slug, ...near]));
    }, [guide, text.data, dict]);
    const sec = onTerms ? null : catalog.SECTIONS[lesson ? lesson.sectionId : view.sid];
    const viewKey = view.kind + (view.id || view.sid || view.q || "");

    /* an address that matches nothing shows the contents page; tidy the URL to match */
    useEffect(() => {
        const p = window.location.pathname;
        if (p.startsWith(`${BASE}/`) && p.length > BASE.length + 1 && p !== pathOf(view)) window.history.replaceState(null, "", pathOf(view));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [viewKey]);
    /* on phones the active tab can sit off-screen */
    const tabsRef = useRef(null);
    const tabKey = sec ? sec.id : "terms";
    useLayoutEffect(() => {
        const box = tabsRef.current, el = box?.querySelector('[aria-current="page"]');
        if (el) box.scrollLeft = el.offsetLeft - box.offsetLeft - 40;
    }, [tabKey, mobile]);

    /* navigation */
    const go = useCallback((v) => {
        if (scrollRef.current) scrolls.current.set(window.location.pathname, scrollRef.current.scrollTop);
        const path = pathOf(v);
        if (path !== window.location.pathname) window.history.pushState(null, "", path);
        setMenu(false);
        setNav({ view: v, top: 0, moved: true });
        if (onPageView) onPageView(path);
    }, [onPageView]);
    useEffect(() => {
        const onPop = () => {
            const p = window.location.pathname;
            if (p !== BASE && !p.startsWith(`${BASE}/`)) return;
            setMenu(false);
            setNav({ view: viewFromPath(catalog, p), top: scrolls.current.get(p) || 0 });
        };
        const onHome = () => go({ kind: "home", sid: sec ? sec.id : lastSection(catalog) });   // Learn clicked again in the main menu
        window.addEventListener("popstate", onPop);
        window.addEventListener("te-learn-home", onHome);
        return () => { window.removeEventListener("popstate", onPop); window.removeEventListener("te-learn-home", onHome); };
    }, [catalog, go, sec]);

    /* progress */
    const update = useCallback((fn) => setProgress(p => { const np = fn(p); if (np !== p) saveProgress(np); return np; }), []);
    const setDone = useCallback((id, on) => update(p => { const done = { ...p.done }; if (on) done[id] = true; else delete done[id]; return { ...p, done }; }), [update]);
    const onScore = useCallback((id, c, n) => update(p => ({ ...p, quiz: { ...p.quiz, [id]: [c, n] } })), [update]);
    const lessonId = lesson ? lesson.id : null;
    useEffect(() => { if (lessonId) update(p => (p.last === lessonId ? p : { ...p, last: lessonId })); }, [lessonId, update]);
    useEffect(() => {
        const on = (e) => { if (e.key === LS_KEY) setProgress(loadProgress()); };      // another tab
        window.addEventListener("storage", on);
        return () => window.removeEventListener("storage", on);
    }, []);

    /* scroll: position, reading bar (written straight to the element, no re-render) */
    const onScroll = useCallback(() => {
        const el = scrollRef.current, bar = barRef.current;
        if (!el || !bar) return;
        const max = el.scrollHeight - el.clientHeight;
        bar.style.transform = `scaleX(${max > 0 ? Math.min(1, el.scrollTop / max) : 0})`;
    }, []);
    useLayoutEffect(() => {
        if (scrollRef.current) scrollRef.current.scrollTop = nav.top;
        onScroll();
        if (nav.moved) document.getElementById("lm-title")?.focus({ preventScroll: true });
    }, [nav, onScroll]);
    const reads = !!lesson || !!guide;
    useLayoutEffect(() => {
        const side = sideRef.current, el = side?.querySelector('[aria-current="page"]');
        if (!el) return;
        const s = side.getBoundingClientRect(), r = el.getBoundingClientRect();
        if (r.top < s.top + 40 || r.bottom > s.bottom - 40) side.scrollTop += r.top - s.top - s.height / 3;
    }, [viewKey, menu, mobile]);

    /* keyboard: left / right move between lessons, Esc closes the phone menu */
    useEffect(() => {
        const onKey = (e) => {
            if (e.key === "Escape") { setMenu(false); return; }
            if (!lesson || !sec || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.defaultPrevented) return;
            if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
            const t = e.target;
            if (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.closest?.(".lm-scroll,[role=dialog],[role=menu],[role=tablist]")) return;
            const to = sec.lessons[sec.lessons.indexOf(lesson) + (e.key === "ArrowRight" ? 1 : -1)];
            if (to) go({ kind: "lesson", id: to.id });
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [lesson, sec, go]);

    /* page title and description; runs after App's own update, which resets them on leaving Learn */
    const title = lesson ? lesson.title : guide ? `${guide.term}: meaning, formula and how to read it` : onTerms ? "Stock Market Terms Explained" : sec.title;
    const desc = lesson ? lesson.summary : guide ? guide.def : sec ? sec.sub(sec.lessons.length) : "RSI, MACD, P/E, quick ratio, open interest and more, explained in plain words with live charts and calculators for Indian markets.";
    useEffect(() => {
        const id = setTimeout(() => {
            const url = window.location.origin + pathOf(view);
            document.title = `${title} | TradeEdge`;
            setMeta('meta[property="og:title"]', "content", document.title);
            if (desc) { setMeta('meta[name="description"]', "content", desc); setMeta('meta[property="og:description"]', "content", desc); }
            setMeta('meta[property="og:url"]', "content", url);
            setMeta('link[rel="canonical"]', "href", url);
        }, 0);
        return () => clearTimeout(id);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [title, desc, viewKey, vars]);

    const ctx = useMemo(() => ({ catalog, dict, go }), [catalog, dict, go]);
    const tab = (id, label, on, v) => <button key={id} type="button" className="lm-tab" aria-current={on ? "page" : undefined} onClick={() => go(v)}>{label}</button>;
    const outline = lesson && <Outline key={sec.id} sec={sec} lesson={lesson} done={progress.done} />;

    return (
        <Ctx.Provider value={ctx}>
            <div className="lm-top">
                <div className="lm-topin">
                    <nav ref={tabsRef} className="lm-tabs" aria-label="Learn sections">
                        {catalog.SECTION_IDS.map(id => tab(id, TAB_LABEL[id] || catalog.SECTIONS[id].title, !!sec && sec.id === id, { kind: "home", sid: id }))}
                        {tab("terms", "Terms", onTerms, { kind: "terms" })}
                    </nav>
                    <Search mobile={mobile} />
                </div>
                {reads && <div ref={barRef} className="lm-read" aria-hidden="true" />}
            </div>
            {mobile && lesson && (
                <div className="lm-pick">
                    <button type="button" className="lm-pickb" aria-expanded={menu} onClick={() => setMenu(m => !m)}>
                        <span>{lesson.trackTitle}</span><span className="c lm-num">{sec.lessons.indexOf(lesson) + 1} of {sec.lessons.length}</span><Icon name="down" size={16} stroke={2.4} />
                    </button>
                    {menu && <div ref={sideRef} className="lm-sheet">{outline}</div>}
                </div>
            )}
            {mobile && menu && <div className="lm-veil" aria-hidden="true" onClick={() => setMenu(false)} />}
            <div className="lm-body">
                {!mobile && lesson && <div ref={sideRef} className="lm-side">{outline}</div>}
                {!mobile && guide && ui && <div ref={sideRef} className="lm-side"><ui.TermSide guide={guide} guides={dict.guides} go={go} Icon={Icon} warm={prefetchTerms} /></div>}
                <main ref={scrollRef} className="lm-main" onScroll={onScroll}>
                    {lesson ? <Lesson key={lesson.id} lesson={lesson} sec={sec} progress={progress} setDone={setDone} onScore={onScore} mobile={mobile} rail={wide} scrollRef={scrollRef} />
                        : onTerms ? (uiFailed || (view.kind === "term" && (termData.status === "error" || text.status === "error"))
                            ? <div className="lm-center" role="alert" style={{ minHeight: "60%" }}>This page did not load. Check your connection and try again.<button type="button" className="lm-btn" onClick={() => { loadUi(); loadTerms(true); text.retry(); }}>Try again</button></div>
                            : !ui || (view.kind === "term" ? !guide || !text.data : !termData.list && termData.status !== "error") ? <TermsLoading />
                                : guide ? <div key={guide.slug} className={`lm-lesson${wide ? " rail" : ""}`}><ui.TermPage guide={guide} body={text.data} bySlug={dict.bySlug} lessons={guideLessons} go={go} Icon={Icon} />{wide && <Rail heads={guideHeads} scrollRef={scrollRef} title="On this page" />}</div>
                                    : <ui.TermIndex key={viewKey} guides={dict.guides} extras={dict.extras} go={go} Icon={Icon} initial={view.q} status={termData.status} onRetry={() => loadTerms(true)} warm={prefetchTerms} mobile={mobile} scrollRef={scrollRef} />)
                            : <Home key={sec.id} sec={sec} progress={progress} />}
                </main>
            </div>
        </Ctx.Provider>
    );
}

/* Memoised: App re-renders on every quote tick, and none of that concerns this page. */
export default memo(function LearnModule({ T, onPageView }) {
    const vars = useMemo(() => themeVars(T || {}), [T]);
    const { catalog, status, reload } = useLearnCatalog();
    const usable = catalog && catalog.SECTION_IDS.length > 0;
    return (
        <div className="lm" style={vars} data-dark={vars.colorScheme === "dark" ? "" : undefined}>
            <style>{CSS}</style>
            {usable ? <LearnBody catalog={catalog} vars={vars} onPageView={onPageView} />
                : status === "error" ? <div className="lm-center" role="alert">The lessons did not load. Check your connection and try again.<button type="button" className="lm-btn" onClick={reload}>Try again</button></div>
                    : status === "ready" ? <div className="lm-center" role="status">No lessons are published yet.</div>
                        : <div className="lm-home" role="status" aria-label="Loading lessons" style={{ width: "100%" }}><div className="lm-skel"><i style={{ width: "46%", height: 32 }} /><i style={{ width: "70%" }} /><i style={{ height: 92, marginTop: 44 }} />{[1, 2, 3, 4, 5].map(i => <i key={i} style={{ height: 40 }} />)}</div></div>}
        </div>
    );
});
