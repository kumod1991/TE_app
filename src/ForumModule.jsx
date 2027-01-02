/*
===============================================================
  ForumModule.jsx — TradeEdge Forum (v4)
  Same props as v3, drop-in:
    <ForumModule T session getToken onTickerClick onLoginRequired />

  Contents
    1. Config            5. Small UI parts     9. Rail
    2. Styles            6. Editor + uploads  10. Feed
    3. Data layer        7. Composers         11. Thread page
    4. Text helpers      8. Debate + cards    12. Root

  Works on the current tables as they are. Running
  forum_upgrade.sql switches on living theses, the one-request
  feed, reply stances and "since posted" returns automatically.
===============================================================
*/

import {
  useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef, memo, useContext, createContext, useSyncExternalStore,
} from "react";
import { createClient } from "@supabase/supabase-js";
import { QuoteContext } from "./QuoteContext";

// ─── 1. Config ───────────────────────────────────────────────────────────────
const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || "https://munqjcjvzgqyxzlmuyjj.supabase.co";
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im11bnFqY2p2emdxeXh6bG11eWpqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzE3MDc5NzEsImV4cCI6MjA4NzI4Mzk3MX0.9nHH5bTsL-RRwMMPoxTBFz3896BlhBBhUPGh0xP3U4Q";
const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
});

const PAGE_SIZE = 20;
const STICKY_TOP = 24;           // gap above the sticky side column
const FEED_FRESH_MS = 60_000;    // cached feed younger than this is shown without refetching
const MAX_FILE_MB = 10;
const THESIS_TYPES = ["Bullish", "Bearish", "Neutral", "Technical", "Macro", "Risk"];
const TOPIC_TAGS = ["Fundamental", "Technical", "Macro", "Results", "News", "Risk"];
const OWNS_TAG = "Invested";     // stored in tags[], shown as "Owns it"
const INDEX_RE = /^(NIFTY|SENSEX|BANKNIFTY|FINNIFTY|MIDCPNIFTY|INDIAVIX|BANKEX)/;

const QUESTIONS = [
  "Which sector will lead the Nifty next quarter?",
  "Which stock would you buy today and hold for three years?",
  "Which popular stock is the most overpriced right now?",
  "Which company's last results surprised you most?",
  "Where will the Nifty be twelve months from now?",
  "What was your costliest mistake this year, and what did it teach you?",
  "Which small-cap is the market ignoring?",
];
const todaysQuestion = () => QUESTIONS[Math.floor((Date.now() + 19800000) / 86400000) % QUESTIONS.length];

// ─── 2. Styles ───────────────────────────────────────────────────────────────
// One static stylesheet. Theme colours arrive as CSS variables on the root, so a
// theme switch repaints without re-rendering, and hover never touches React.
const CSS = `
.fx { box-sizing:border-box; padding:0 28px 48px; color:var(--text); background:var(--bg); flex:1; width:100%; min-width:0; min-height:0; max-height:100vh; max-height:100dvh; overflow-y:auto; overflow-x:hidden; overscroll-behavior-y:contain; font:400 13px/1.5 'IBM Plex Sans',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif; font-variant-numeric:tabular-nums; -webkit-font-smoothing:antialiased; }
.fx *, .fx *::before, .fx *::after { box-sizing:border-box; }
.fx button, .fx input, .fx textarea { font:inherit; color:inherit; }
.fx button { background:none; border:0; padding:0; cursor:pointer; text-align:inherit; }
.fx button:disabled { cursor:not-allowed; opacity:.45; }
:where(.fx) :is(h1,h2,h3,p) { margin:0; padding:0; }
.fx a { color:inherit; text-decoration:none; }
.fx :focus-visible { outline:2px solid var(--ring); outline-offset:2px; }
.fx textarea:focus-visible, .fx input:focus-visible { outline:0; }
.fx ::placeholder { color:var(--muted); opacity:1; }
.fx-num { font-variant-numeric:tabular-nums; }
.fx-up { color:var(--green); } .fx-down { color:var(--red); } .fx-risk { color:var(--amber); }
.fx-soft { color:var(--subtext); } .fx-muted { color:var(--muted); }
.fx-wrap { max-width:1440px; margin:0 auto; }

/* buttons */
.fx .fx-btn { display:inline-flex; align-items:center; justify-content:center; gap:8px; height:36px; padding:0 16px; border-radius:8px; font-size:13px; font-weight:600; white-space:nowrap; transition:background .15s, border-color .15s, color .15s; }
.fx .fx-btn-main { background:var(--accent); color:var(--on-accent); }
.fx .fx-btn-main:hover:not(:disabled) { background:color-mix(in srgb,var(--accent) 88%,var(--text)); }
.fx .fx-btn-line { border:1px solid var(--border); color:var(--text); background:var(--surface); }
.fx .fx-btn-line:hover:not(:disabled) { background:var(--hover); }
.fx .fx-btn-bull { border:1px solid color-mix(in srgb,var(--green) 45%,transparent); color:var(--green); }
.fx .fx-btn-bull:hover, .fx .fx-btn-bull.on { background:color-mix(in srgb,var(--green) 12%,transparent); }
.fx .fx-btn-bear { border:1px solid color-mix(in srgb,var(--red) 45%,transparent); color:var(--red); }
.fx .fx-btn-bear:hover, .fx .fx-btn-bear.on { background:color-mix(in srgb,var(--red) 12%,transparent); }
.fx .fx-btn-red { background:var(--red); color:#fff; }
.fx .fx-btn-sm { height:32px; padding:0 12px; font-size:13px; }
.fx .fx-link { color:var(--accent); font-weight:600; } .fx .fx-link:hover { text-decoration:underline; text-underline-offset:3px; }
.fx .fx-act { display:inline-flex; align-items:center; gap:6px; height:32px; padding:0 10px; border-radius:8px; color:var(--subtext); font-size:13px; font-weight:500; transition:background .15s,color .15s; }
.fx .fx-act:hover { background:var(--hover); color:var(--text); }
.fx .fx-act.up { color:var(--green); background:color-mix(in srgb,var(--green) 10%,transparent); }
.fx .fx-act.down { color:var(--red); background:color-mix(in srgb,var(--red) 10%,transparent); }
.fx .fx-act.on { color:var(--accent); }

/* page head */
.fx-head { display:flex; align-items:flex-start; gap:32px; padding:28px 0 18px; }
.fx-head h1 { font-size:27px; line-height:1.24; font-weight:600; letter-spacing:-.022em; }
.fx-head p { margin-top:8px; font-size:14.5px; line-height:1.55; color:var(--subtext); }
.fx-head-r { margin-left:auto; display:flex; gap:10px; align-items:center; }
.fx-search { position:relative; width:280px; }
.fx-search input { width:100%; height:36px; padding:0 34px; border:1px solid var(--border); border-radius:8px; background:var(--surface); font-size:13px; }
.fx-search input:focus { border-color:var(--accent); }
.fx-search > svg { position:absolute; left:12px; top:11px; color:var(--muted); pointer-events:none; }
.fx .fx-search button { position:absolute; right:3px; top:3px; width:30px; height:30px; display:grid; place-items:center; color:var(--muted); }

/* the debate */
.fx-debate { background:var(--surface); border:1px solid var(--border); border-radius:12px; overflow:hidden; margin-bottom:20px; }
.fx-debate-top { display:flex; align-items:flex-end; gap:20px; padding:20px 20px 18px; }
.fx-debate-top h2 { font-size:22px; line-height:1.25; font-weight:600; letter-spacing:-.02em; text-wrap:balance; }
.fx-debate-top p { margin-top:3px; color:var(--subtext); font-size:12.5px; }
.fx-debate-q { margin-left:auto; text-align:right; flex-shrink:0; }
.fx-debate-q b { display:block; font-size:22px; font-weight:600; line-height:1.2; letter-spacing:-.018em; }
.fx-beam { display:flex; height:4px; gap:2px; background:var(--surface); }
.fx-beam i { display:block; min-width:10px; transition:flex-grow .5s cubic-bezier(.2,.8,.2,1); }
.fx-beam i:first-child { background:var(--green); } .fx-beam i:last-child { background:var(--red); }
.fx-beam i.none { background:repeating-linear-gradient(115deg,var(--border-strong) 0 2px,transparent 2px 7px); }
.fx-sides { display:grid; grid-template-columns:1fr 1fr; }
.fx-side { padding:18px 20px 20px; display:flex; flex-direction:column; align-items:flex-start; min-width:0; }
.fx-side.bear { border-left:1px solid var(--border); }
.fx-side-n { font-size:13px; font-weight:600; margin-bottom:6px; }
.fx .fx-side-t { display:block; width:100%; margin-bottom:16px; }
.fx-side-t strong { display:-webkit-box; -webkit-line-clamp:3; -webkit-box-orient:vertical; overflow:hidden; font-size:16px; font-weight:600; line-height:1.4; letter-spacing:-.012em; }
.fx .fx-side-t:hover strong { text-decoration:underline; text-decoration-thickness:1px; text-underline-offset:3px; }
.fx-side-t span { display:block; margin-top:3px; font-size:12.5px; color:var(--subtext); }
.fx-side-e { font-size:16px; line-height:1.4; color:var(--subtext); margin-bottom:16px; max-width:38ch; }
.fx-side .fx-btn { margin-top:auto; }

/* layout */
.fx-cols { display:grid; grid-template-columns:minmax(0,1fr) 300px; gap:20px; align-items:start; }
.fx-rail { position:sticky; top:64px; display:flex; flex-direction:column; gap:20px; }
.fx-panel, .fx-rail > div, .fx-left > nav, .fx-art, .fx-disc, .fx-more { background:var(--surface); border:1px solid var(--border); border-radius:12px; padding:20px; min-width:0; }
.fx-ph { display:flex; align-items:flex-start; justify-content:space-between; gap:16px; margin-bottom:4px; } .fx-ph h2 { font-size:16px; line-height:1.3; font-weight:600; letter-spacing:-.012em; } .fx-ph p { margin-top:3px; font-size:12.5px; color:var(--subtext); } .fx-ph .fx-seg { flex-shrink:0; }
.fx-rail h3, .fx-left h3 { font-size:16px; line-height:1.3; font-weight:600; letter-spacing:-.012em; margin-bottom:10px; }

/* quick composer */
.fx-quick { background:var(--surface); border:1px solid var(--border); border-radius:12px; transition:border-color .15s, box-shadow .15s; }
.fx-quick:focus-within { border-color:var(--accent); box-shadow:0 0 0 3px color-mix(in srgb,var(--accent) 12%,transparent); }
.fx-quick-in { display:flex; gap:12px; padding:14px 16px; }
.fx-quick textarea { flex:1; min-width:0; border:0; background:transparent; resize:none; font-size:15px; line-height:1.5; padding:5px 0 0; outline:0; overflow:hidden; }
.fx-quick-q { display:flex; gap:8px; align-items:flex-start; padding:12px 16px 0; font-size:15px; font-weight:600; }
.fx .fx-quick-q button { margin-left:auto; color:var(--muted); width:24px; height:24px; display:grid; place-items:center; flex-shrink:0; }
.fx-quick-bar { display:flex; align-items:center; gap:8px; flex-wrap:wrap; padding:10px 12px 12px 16px; border-top:1px solid var(--border-subtle); }
.fx-quick-bar .fx-in { height:34px; font-size:14px; } .fx-quick-bar .fx-sp { margin-left:auto; }
.fx-err { display:flex; gap:8px; align-items:center; color:var(--red); font-size:13.5px; padding:0 16px 12px; }
.fx-prompts { display:flex; gap:8px; margin:10px 0 20px; overflow-x:auto; scrollbar-width:none; mask-image:linear-gradient(90deg,#000 calc(100% - 48px),transparent); padding-right:40px !important; }
.fx-prompts::-webkit-scrollbar { display:none; }
.fx .fx-prompt { flex-shrink:0; display:inline-flex; align-items:center; gap:7px; height:32px; padding:0 12px; border:1px solid var(--border); border-radius:8px; font-size:12.5px; color:var(--subtext); background:var(--surface); white-space:nowrap; }
.fx .fx-prompt:hover { background-image:linear-gradient(var(--hover),var(--hover)); color:var(--text); }

/* segmented choice */
.fx-seg { display:inline-flex; gap:2px; padding:3px; border-radius:8px; background:var(--fill); }
.fx .fx-seg button { height:28px; padding:0 11px; border-radius:6px; font-size:12.5px; font-weight:500; color:var(--subtext); display:inline-flex; align-items:center; gap:5px; white-space:nowrap; }
.fx .fx-seg button:hover { color:var(--text); }
.fx .fx-seg button[aria-pressed=true] { background:var(--surface); color:var(--text); font-weight:600; box-shadow:var(--lift); }
.fx .fx-seg button.b[aria-pressed=true] { color:var(--green); }
.fx .fx-seg button.r[aria-pressed=true] { color:var(--red); }
.fx-check { display:inline-flex; align-items:center; gap:7px; font-size:13px; color:var(--subtext); cursor:pointer; }
.fx-check input { width:15px; height:15px; accent-color:var(--accent); margin:0; }

/* tabs */
.fx-nav { position:sticky; top:0; z-index:20; display:flex; gap:24px; background:var(--bg); border-bottom:1px solid var(--border); margin:0 -28px 20px; padding:0 28px; overflow-x:auto; scrollbar-width:none; } .fx-nav::-webkit-scrollbar { display:none; }
.fx .fx-tab { flex:none; height:44px; font-size:13.5px; font-weight:500; color:var(--subtext); border-bottom:2px solid transparent; margin-bottom:-1px; white-space:nowrap; }
.fx .fx-tab:hover { color:var(--text); } .fx .fx-tab[aria-selected=true] { color:var(--text); font-weight:600; border-color:var(--accent); }
.fx .fx-newpill { display:block; width:100%; padding:10px; text-align:center; font-weight:600; font-size:12.5px; color:var(--accent); background:var(--accent-soft); border-radius:8px; margin-top:12px; }

/* thesis rows: ticker gutter + content, one continuous tape */
.fx-row { display:grid; grid-template-columns:112px minmax(0,1fr); gap:20px; padding:18px 0 12px; border-bottom:1px solid var(--border-subtle); cursor:pointer; content-visibility:auto; contain-intrinsic-size:auto 190px; }
.fx-row:hover { background:var(--hover); box-shadow:-20px 0 0 var(--hover),20px 0 0 var(--hover); } .fx-row:last-child { border-bottom:0; padding-bottom:0; }
.fx .fx-tk { display:block; font-weight:600; font-size:13.5px; line-height:1.4; overflow-wrap:anywhere; }
.fx button.fx-tk:hover { text-decoration:underline; text-underline-offset:3px; }
.fx-gut > * { display:block; font-size:13px; }
.fx-stance { display:inline-flex !important; align-items:center; gap:5px; font-weight:600; font-size:13px; margin-top:6px; }
.fx-by { display:flex; align-items:center; gap:8px; font-size:13px; color:var(--subtext); flex-wrap:wrap; margin-bottom:6px; }
.fx-by .fx-stance { margin:0; } .fx-by b { color:var(--text); font-weight:600; }
.fx-new { width:7px; height:7px; border-radius:50%; background:var(--accent); }
.fx-chip { font-size:11.5px; font-weight:500; padding:1px 7px; border-radius:5px; background:var(--fill); color:var(--subtext); }
.fx .fx-row-t { display:block; font-size:16px; line-height:1.36; font-weight:600; letter-spacing:-.012em; text-wrap:pretty; }
.fx-row-x { margin-top:4px; font-size:13.5px; line-height:1.58; color:var(--subtext); display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; max-width:72ch; }
.fx-cases { margin-top:10px; display:grid; gap:3px; font-size:13.5px; line-height:1.5; color:var(--subtext); }
.fx-cases div { display:grid; grid-template-columns:38px 1fr; gap:8px; }
.fx-cases b { font-weight:600; } .fx-cases span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.fx-facts { display:flex; flex-wrap:wrap; gap:4px 20px; margin-top:12px; font-size:13px; color:var(--subtext); }
.fx-facts b { color:var(--text); font-weight:600; margin-left:5px; }
.fx-facts b.fx-up { color:var(--green); } .fx-facts b.fx-down { color:var(--red); }
.fx-acts { display:flex; align-items:center; gap:2px; margin:10px 0 0 -10px; }
.fx-acts .fx-sp { margin-left:auto; }
.fx-thumb { width:116px; height:84px; object-fit:cover; border-radius:8px; border:1px solid var(--border); flex-shrink:0; }
.fx-main { min-width:0; } .fx-row-b { display:flex; gap:18px; } .fx-row-b > div { flex:1; min-width:0; }

/* living theses */
.fx-living { margin:0 0 30px; padding-bottom:26px; border-bottom:1px solid var(--border); scroll-margin-top:16px; }
.fx-living-h { display:flex; align-items:baseline; gap:6px 14px; flex-wrap:wrap; margin-bottom:8px; } .fx-living-h h2 { font-size:16px; font-weight:600; letter-spacing:-.012em; } .fx-living-h > span { font-size:13px; } .fx .fx-living-h .fx-link { margin-left:auto; font-size:13.5px; }
.fx-checks, .fx-log { list-style:none; margin:0; padding:0; }
.fx-checks li { display:grid; grid-template-columns:20px minmax(0,1fr) auto; gap:10px; padding:12px 0; border-top:1px solid var(--border-subtle); } .fx-checks li:first-child { border-top:0; }
.fx-checks li > svg { margin-top:4px; color:var(--muted); } .fx-checks .holding > svg { color:var(--green); } .fx-checks .broken > svg { color:var(--red); }
.fx-checks b { font-weight:500; font-size:13.5px; display:block; } .fx-checks small { font-size:12px; color:var(--subtext); } .fx-checks-v { text-align:right; } .fx-checks-v b { font-weight:600; font-variant-numeric:tabular-nums; } .fx-checks .broken .fx-checks-v b { color:var(--red); }
.fx-owes { margin-top:16px; padding:16px 18px 18px; border-radius:10px; background:color-mix(in srgb,var(--red) 6%,transparent); } .fx-owes label { display:block; font-weight:600; margin-bottom:10px; } .fx-owes > div { display:flex; gap:10px; margin-top:10px; flex-wrap:wrap; }
.fx-log { margin-top:14px; } .fx-log li { display:grid; grid-template-columns:96px 1fr; gap:14px; padding:7px 0; font-size:14px; } .fx-log time { color:var(--muted); font-size:13px; } .fx-log b { font-weight:600; }
.fx-chip.good { color:var(--green); background:color-mix(in srgb,var(--green) 10%,transparent); } .fx-chip.bad { color:var(--red); background:color-mix(in srgb,var(--red) 10%,transparent); }
.fx-pickers { border:1px solid var(--border); border-radius:10px; } .fx-picker { display:grid; grid-template-columns:minmax(0,1.25fr) 150px minmax(0,1fr); gap:14px; align-items:center; padding:9px 14px; border-top:1px solid var(--border-subtle); } .fx-picker:first-child { border-top:0; } .fx-picker:not(.on) .fx-picker-n { opacity:.55; }
.fx .fx-picker label { display:flex; gap:10px; align-items:center; margin:0; font-weight:500; cursor:pointer; } .fx-picker label input { width:16px; height:16px; margin:0; accent-color:var(--accent); flex-shrink:0; }
.fx-picker-n { display:flex; align-items:center; gap:6px; } .fx-picker-n .fx-in { width:84px; height:34px; padding:0 9px; } .fx-picker-r { font-size:13px; }
.fx-updates { margin-bottom:20px; padding:20px 20px 10px; background:var(--surface); border:1px solid var(--border); border-radius:12px; } .fx-updates .fx-living-h h2 { font-size:16px; }
.fx .fx-updates > button { display:grid; grid-template-columns:110px minmax(0,1fr) auto; gap:16px; width:100%; padding:11px 0; border-top:1px solid var(--border-subtle); } .fx-updates strong { display:block; font-weight:500; } .fx-updates small { font-size:12.5px; color:var(--subtext); } .fx .fx-updates > button:hover strong { text-decoration:underline; text-underline-offset:3px; }
@media (max-width:719px) { .fx-picker { grid-template-columns:1fr auto; } .fx-picker-r { grid-column:1/-1; margin:-6px 0 2px 26px; } .fx-picker-n .fx-in { width:70px; } .fx-log li { grid-template-columns:1fr; gap:0; } .fx .fx-updates > button { grid-template-columns:1fr auto; gap:2px 12px; } .fx-updates > button > span:nth-child(2) { grid-column:1/-1; grid-row:2; } .fx-owes .fx-btn { flex:1; } .fx-updates { padding:16px 14px 6px; } }

/* wide screens: numbers move into their own column, the thesis page gains a contents column */
.fx-left { display:none; }
@media (min-width:1360px) {
  .fx-row { grid-template-columns:120px minmax(0,1fr); }
  .fx-row.num .fx-main { display:grid; grid-template-columns:minmax(0,1fr) 200px; column-gap:28px; }
  .fx-row.num .fx-main > * { grid-column:1; }
  .fx-row.num .fx-main > .fx-facts { grid-column:2; grid-row:1 / span 3; align-self:start; margin:0; padding-left:20px; border-left:1px solid var(--border-subtle); display:grid; gap:6px; font-size:12.5px; }
  .fx-row.num .fx-facts span { display:flex; justify-content:space-between; gap:12px; }
  .fx-row-x { max-width:84ch; }
  .fx-cols.thread { grid-template-columns:232px minmax(0,1fr) 300px; }
  .fx-left { display:block; position:sticky; top:${STICKY_TOP}px; }
  .fx-cols.thread main .fx-more, .fx-cols.thread .fx-rail .fx-toc-box { display:none; }
}
.fx-rail .fx-next { display:none; }
@media (min-width:1360px) {
  .fx-rail .fx-next { display:block; }
  .fx .fx-next button { display:block; width:100%; padding:12px 0; border-top:1px solid var(--border-subtle); } .fx-next strong { display:block; font-weight:500; font-size:13.5px; line-height:1.4; margin:1px 0 2px; } .fx .fx-next button:hover strong { text-decoration:underline; text-underline-offset:3px; } .fx-next span { font-size:12px; }
}

/* rail */
.fx .fx-stk { display:grid; grid-template-columns:1fr auto; gap:4px 10px; width:100%; padding:9px 10px; margin:0 -10px; width:calc(100% + 20px); border-radius:8px; }
.fx .fx-stk:hover { background:var(--hover); } .fx .fx-stk.on { background:var(--accent-soft); }
.fx-split { grid-column:1/-1; display:flex; gap:2px; height:4px; } .fx-split i { display:block; border-radius:2px; }
.fx-split i:first-child { background:var(--green); } .fx-split i:nth-child(2) { background:var(--red); } .fx-split i.n { background:var(--border-strong); }
.fx-mem { display:flex; align-items:center; gap:10px; padding:7px 0; }
.fx-mem div { min-width:0; } .fx-mem b { display:block; font-weight:600; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; line-height:1.35; }
.fx-mem div span { font-size:12px; color:var(--subtext); }
.fx-note { font-size:12px; line-height:1.55; color:var(--muted); }

/* avatar */
.fx-av { border-radius:50%; display:grid; place-items:center; color:#fff; font-weight:600; flex-shrink:0; user-select:none; }

/* empty + skeleton */
.fx-empty { padding:56px 20px; text-align:center; }
.fx-empty h3 { font-size:16px; font-weight:600; letter-spacing:-.01em; } .fx-empty p { color:var(--subtext); margin:6px auto 18px; max-width:44ch; overflow-wrap:anywhere; }
.fx-sk { background:var(--fill); border-radius:5px; animation:fxpulse 1.4s ease-in-out infinite alternate; }
@keyframes fxpulse { to { opacity:.45; } }

/* thread page */
.fx-back { display:flex; align-items:center; gap:6px; padding:16px 0 12px; }
.fx-art { padding:28px 32px 32px; } .fx-cols.thread .fx-rail { top:${STICKY_TOP}px; }
.fx-art > header { margin-bottom:24px; }
.fx-art h1 { font-size:30px; line-height:1.22; font-weight:600; letter-spacing:-.024em; margin:10px 0 16px; text-wrap:balance; overflow-wrap:anywhere; }
.fx-meta { display:flex; align-items:center; gap:10px 16px; flex-wrap:wrap; }
.fx-meta .fx-stance { margin:0; font-size:14px; }
.fx-meta .fx-tk { font-size:16px; }
.fx-track { border-top:1px solid var(--border); border-bottom:1px solid var(--border); padding:18px 0; margin-bottom:28px; }
.fx-track-n { display:flex; flex-wrap:wrap; gap:12px 36px; } .fx-track-n div { font-size:12px; color:var(--subtext); }
.fx-track-n b { display:block; font-size:20px; font-weight:600; letter-spacing:-.018em; color:var(--text); line-height:1.25; }
.fx-track-n b.fx-up { color:var(--green); } .fx-track-n b.fx-down { color:var(--red); }
.fx-line { position:relative; height:4px; border-radius:2px; background:var(--track); margin:22px 6px 6px; }
.fx-line i { position:absolute; top:0; height:4px; border-radius:2px; }
.fx-line u { position:absolute; top:-4px; width:12px; height:12px; margin-left:-6px; border-radius:50%; border:2px solid var(--subtext); background:var(--surface); }
.fx-line u.now { background:var(--text); border-color:var(--text); } .fx-line u.tgt { border-radius:2px; transform:rotate(45deg); border-color:var(--accent); }
.fx-line-k { display:flex; gap:18px; font-size:12.5px; color:var(--subtext); margin-top:14px; flex-wrap:wrap; }
.fx-two { display:grid; grid-template-columns:1fr 1fr; margin:32px 0; border:1px solid var(--border); border-radius:12px; overflow:hidden; }
.fx-two.one { grid-template-columns:1fr; }
.fx-two > div { padding:18px 20px; min-width:0; } .fx-two > div + div { border-left:1px solid var(--border); }
.fx-two.one > div + div, .fx-two > .risk { border-left:0; border-top:1px solid var(--border); } .fx-two > .risk { grid-column:1/-1; }
.fx-two > .risk:first-child { border-top:0; }
.fx-two h2 { font-size:15px; font-weight:600; margin-bottom:8px; }
.fx-verdict { margin:32px 0 0; padding:24px 0 0; border-top:1px solid var(--border); }
.fx-verdict h2 { font-size:16px; font-weight:600; letter-spacing:-.012em; }
.fx-verdict p { color:var(--subtext); margin-top:3px; }
.fx-verdict-b { display:grid; grid-template-columns:1fr 1fr; gap:10px; margin:16px 0 0; }
.fx-verdict .fx-beam { background:transparent; margin-top:16px; border-radius:3px; overflow:hidden; }
.fx-verdict-k { display:flex; justify-content:space-between; font-size:13px; font-weight:600; margin-top:8px; }
.fx-disc { margin-top:20px; padding:24px 32px 28px; scroll-margin-top:16px; }
.fx-disc-h { display:flex; align-items:center; justify-content:space-between; gap:12px; margin-bottom:14px; flex-wrap:wrap; }
.fx-disc-h h2 { font-size:16px; font-weight:600; letter-spacing:-.012em; }
.fx-reply { padding-top:20px; }
.fx-reply > .fx-kids { margin-left:14px; padding-left:24px; border-left:1px solid var(--border); }
.fx-reply .fx-reply .fx-reply .fx-kids { margin-left:0; padding-left:0; border-left:0; }
.fx-reply-b { padding-left:38px; } .fx-reply .fx-by { margin-bottom:4px; }
.fx-reply .fx-acts { margin-top:4px; }
.fx-more { margin-top:20px; } .fx-more h2 { font-size:16px; font-weight:600; margin-bottom:6px; }
.fx .fx-more button { display:grid; grid-template-columns:100px 1fr auto; gap:14px; width:100%; padding:13px 0; border-top:1px solid var(--border-subtle); align-items:baseline; font-size:14.5px; }
.fx .fx-more button:hover strong { text-decoration:underline; text-underline-offset:3px; } .fx-more strong { font-weight:500; }
.fx-toc { display:flex; flex-direction:column; border-left:1px solid var(--border); }
.fx .fx-toc button { padding:6px 14px; font-size:13px; line-height:1.4; color:var(--subtext); margin-left:-1px; border-left:2px solid transparent; }
.fx .fx-toc button:hover { color:var(--text); } .fx .fx-toc button.on { color:var(--text); font-weight:600; border-left-color:var(--accent); }

/* editor */
.fx-ed { border:1px solid var(--border-strong); border-radius:10px; background:var(--surface); position:relative; }
.fx-ed:focus-within { border-color:var(--accent); } .fx-ed.drag { border-style:dashed; border-color:var(--accent); }
.fx-ed textarea { display:block; width:100%; border:0; background:transparent; resize:vertical; padding:14px 16px 8px; font-size:15px; line-height:1.6; outline:0; }
.fx-ed-bar { display:flex; align-items:center; gap:1px; padding:4px 8px 6px; }
.fx .fx-ed-bar button { min-width:32px; height:30px; padding:0 8px; border-radius:6px; font-size:13px; color:var(--subtext); display:grid; place-items:center; }
.fx .fx-ed-bar button:hover { background:var(--fill); color:var(--text); }
.fx-ed-bar .fx-sp { margin-left:auto; }
.fx-pop { position:absolute; z-index:30; background:var(--surface); border:1px solid var(--border-strong); border-radius:10px; box-shadow:0 12px 32px var(--shadow); overflow:hidden; min-width:220px; }
.fx .fx-pop button { display:flex; gap:10px; align-items:center; width:100%; padding:9px 12px; font-size:13.5px; } .fx .fx-pop button.on, .fx .fx-pop button:hover { background:var(--fill); }
.fx-pop span { color:var(--subtext); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.fx-files { display:grid; gap:6px; margin-top:8px; }
.fx-file { display:flex; align-items:center; gap:10px; font-size:13px; padding:6px 10px; border:1px solid var(--border); border-radius:8px; }
.fx-file img { width:32px; height:32px; object-fit:cover; border-radius:5px; } .fx-file b { font-weight:500; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; flex:1; }
.fx-media { display:grid; grid-template-columns:repeat(auto-fit,minmax(200px,1fr)); gap:8px; margin-top:16px; }
.fx .fx-media button, .fx-media video { border-radius:8px; overflow:hidden; border:1px solid var(--border); cursor:zoom-in; width:100%; } .fx-media img { display:block; width:100%; max-height:380px; object-fit:cover; }
.fx-docs { display:flex; flex-wrap:wrap; gap:8px; margin-top:12px; } .fx-docs a { display:inline-flex; gap:7px; align-items:center; border:1px solid var(--border); border-radius:8px; padding:6px 11px; font-size:13px; font-weight:500; } .fx-docs a:hover { background:var(--fill); }
.fx-light { position:fixed; inset:0; z-index:1200; background:rgba(0,0,0,.9); display:grid; place-items:center; cursor:zoom-out; } .fx-light img { max-width:94vw; max-height:92vh; }

/* thesis sheet */
.fx-shade { position:fixed; inset:0; z-index:1000; background:rgba(6,10,18,.55); display:grid; place-items:center; padding:24px; }
.fx-sheet { background:var(--surface); border:1px solid var(--border); width:100%; max-width:800px; max-height:calc(100vh - 48px); max-height:calc(100dvh - 48px); border-radius:12px; display:flex; flex-direction:column; overflow:hidden; animation:fxsheet .2s ease-out; }
@keyframes fxsheet { from { opacity:0; transform:translateY(10px); } }
.fx-sheet > header, .fx-sheet > footer { display:flex; align-items:center; gap:14px; padding:16px 24px; flex-shrink:0; } .fx-sheet > header { border-bottom:1px solid var(--border); } .fx-sheet > footer { border-top:1px solid var(--border); }
.fx-sheet > header h2 { font-size:18px; font-weight:600; letter-spacing:-.012em; }
.fx .fx-x { margin-left:auto; width:34px; height:34px; display:grid; place-items:center; border-radius:8px; color:var(--subtext); } .fx .fx-x:hover { background:var(--fill); }
.fx-form { overflow-y:auto; padding:24px; display:grid; gap:22px; }
.fx-f label, .fx-lab { display:block; font-size:14px; font-weight:600; margin-bottom:7px; } .fx-f small { display:block; margin-top:6px; font-size:12.5px; color:var(--subtext); }
.fx-in { width:100%; height:42px; padding:0 13px; border:1px solid var(--border-strong); border-radius:8px; background:var(--surface); font-size:15px; }
textarea.fx-in { height:auto; min-height:84px; padding:11px 13px; resize:vertical; line-height:1.55; } .fx-in:focus { border-color:var(--accent); }
.fx-in.big { height:52px; font-size:19px; font-weight:600; letter-spacing:-.01em; }
.fx-g2 { display:grid; grid-template-columns:1fr 1fr; gap:16px; } .fx-g3 { display:grid; grid-template-columns:repeat(3,1fr); gap:16px; }
.fx-picks { display:flex; flex-wrap:wrap; gap:7px; }
.fx .fx-pick { height:34px; padding:0 13px; border:1px solid var(--border-strong); border-radius:8px; font-size:13.5px; font-weight:500; color:var(--subtext); display:inline-flex; gap:6px; align-items:center; background:var(--surface); }
.fx .fx-pick[aria-pressed=true] { color:var(--accent); border-color:var(--accent); background:color-mix(in srgb,var(--accent) 8%,transparent); font-weight:600; }
.fx .fx-pick.b[aria-pressed=true] { color:var(--green); border-color:var(--green); background:color-mix(in srgb,var(--green) 9%,transparent); }
.fx .fx-pick.r[aria-pressed=true] { color:var(--red); border-color:var(--red); background:color-mix(in srgb,var(--red) 9%,transparent); }

/* toasts, mobile actions */
.fx-toasts { position:fixed; bottom:28px; left:50%; transform:translateX(-50%); z-index:1300; display:grid; gap:8px; pointer-events:none; width:max-content; max-width:92vw; }
.fx-toast { display:flex; align-items:center; gap:9px; background:var(--text); color:var(--bg); padding:11px 16px; border-radius:10px; font-size:14px; font-weight:500; animation:fxsheet .2s ease-out; }
.fx .fx-fab { position:fixed; right:18px; bottom:24px; z-index:100; height:50px; padding:0 20px; border-radius:25px; background:var(--accent); color:var(--on-accent); display:inline-flex; align-items:center; gap:8px; font-weight:600; box-shadow:0 8px 24px var(--shadow); }
.fx-stkbar { display:none; }
@media (min-width:720px) { .fx .fx-only-s { display:none; } }

/* markdown */
.fx-md { overflow-wrap:anywhere; font-size:15px; line-height:1.62; }
.fx-md > :first-child { margin-top:0 !important; } .fx-md > :last-child { margin-bottom:0 !important; }
.fx-md p { margin:0 0 .8em; } .fx-md ul, .fx-md ol { margin:0 0 .9em; padding-left:1.35em; } .fx-md li { margin:.32em 0; } .fx-md li::marker { color:var(--muted); }
.fx-md h1, .fx-md h2, .fx-md h3 { font-size:1.05em; font-weight:600; margin:1.2em 0 .35em; line-height:1.35; }
.fx-md a { color:var(--accent); text-decoration:underline; text-underline-offset:3px; }
.fx-md hr { border:0; border-top:1px solid var(--border); margin:1.6em 0; }
.fx-md blockquote { margin:1em 0; padding-left:1em; border-left:3px solid var(--border-strong); color:var(--subtext); }
.fx-md code { font-family:'IBM Plex Mono',monospace; font-size:.88em; background:var(--fill); padding:.12em .36em; border-radius:4px; }
.fx-md pre { background:var(--fill); padding:14px 16px; border-radius:8px; overflow-x:auto; margin:1em 0; } .fx-md pre code { background:none; padding:0; }
.fx-md table { border-collapse:collapse; font-size:.92em; margin:1.1em 0; display:block; overflow-x:auto; font-variant-numeric:tabular-nums; }
.fx-md th, .fx-md td { text-align:left; padding:8px 18px 8px 0; border-bottom:1px solid var(--border); white-space:nowrap; } .fx-md th { font-weight:600; }
.fx-md.art { font-size:16px; line-height:1.72; max-width:70ch; } .fx-md.art p { margin-bottom:1.05em; }
.fx-md.art h1, .fx-md.art h2 { font-size:1.3em; letter-spacing:-.014em; margin:1.9em 0 .5em; scroll-margin-top:16px; } .fx-md.art h3 { font-size:1.08em; margin:1.5em 0 .35em; }

@media (max-width:1023px) {
  .fx-cols { grid-template-columns:minmax(0,1fr); }
  .fx-rail { display:none; }
  .fx-stkbar { display:flex; gap:8px; overflow-x:auto; scrollbar-width:none; margin:0 0 20px; } .fx-stkbar::-webkit-scrollbar { display:none; }
}
@media (max-width:719px) {
  .fx { padding:0 12px 96px; }
  .fx-head { flex-direction:column; gap:12px; padding:18px 4px 12px; } .fx-head h1 { font-size:21px; } .fx-head p { font-size:13.5px; margin-top:4px; } .fx-head-r { width:100%; margin:0; } .fx-head-r .fx-btn { display:none; } .fx-search { width:100%; } .fx-search input { font-size:16px; }
  .fx-nav { margin:0 -12px 14px; padding:0 16px; gap:20px; }
  .fx-cols { gap:12px; } .fx-panel, .fx-more, .fx-art, .fx-disc { padding:16px 14px; }
  .fx-debate, .fx-updates { margin-bottom:12px; } .fx-debate-top { padding:16px 14px; flex-direction:column; align-items:flex-start; gap:8px; } .fx-debate-top h2 { font-size:19px; }
  .fx-debate-q { margin:0; text-align:left; display:flex; gap:10px; align-items:baseline; } .fx-debate-q b { font-size:18px; }
  .fx-sides { grid-template-columns:1fr; } .fx-side { padding:14px; } .fx-side.bear { border-left:0; border-top:1px solid var(--border); }
  .fx-side-t strong, .fx-side-e { font-size:15px; } .fx-side .fx-btn { width:100%; }
  .fx-prompts, .fx-stkbar { margin-left:-12px; margin-right:-12px; padding:0 12px; } .fx-prompts, .fx-stkbar { margin-bottom:12px; }
  .fx-ph { flex-wrap:wrap; gap:10px; }
  .fx-row { grid-template-columns:minmax(0,1fr); gap:6px; padding:16px 0 8px; } .fx-row:hover { box-shadow:-14px 0 0 var(--hover),14px 0 0 var(--hover); } .fx-gut { display:flex; align-items:baseline; gap:10px; } .fx-gut .fx-stance { margin:0 0 0 auto; }
  .fx-thumb { width:76px; height:64px; } .fx .fx-act { height:40px; }
  .fx-back { padding:10px 0; } .fx-art h1 { font-size:23px; } .fx-track-n { gap:12px 28px; } .fx-track-n b { font-size:18px; }
  .fx-two { grid-template-columns:1fr; } .fx-two > div + div { border-left:0; border-top:1px solid var(--border); }
  .fx-disc, .fx-more { margin-top:12px; } .fx-reply > .fx-kids { margin-left:8px; padding-left:14px; } .fx-reply-b { padding-left:0; } .fx-reply .fx-by { margin-bottom:8px; }
  .fx-ed textarea, .fx-in, .fx-quick textarea { font-size:16px; }
  .fx .fx-more button { grid-template-columns:1fr; gap:3px; }
  .fx-shade { padding:0; place-items:end center; } .fx-sheet { max-height:94vh; max-height:94dvh; border-radius:12px 12px 0 0; } .fx-form { padding:18px 14px; } .fx-sheet > header, .fx-sheet > footer { padding:12px 14px; }
  .fx-g2, .fx-g3 { grid-template-columns:1fr; } .fx-hide-s { display:none !important; }
}
@media (prefers-reduced-motion:reduce) { .fx *, .fx *::before { animation-duration:.001ms !important; transition-duration:.001ms !important; } }
`;

// Same derivation as buildDashboardTheme() and themeVars() in StockDashboard.jsx, so both pages
// share every colour in light and dark. Copied, not imported, to keep that page out of this bundle.
function rgbOf(hex) {
  let v = String(hex || "").trim().replace("#", "");
  if (v.length === 3) v = [...v].map(c => c + c).join("");
  return /^[0-9a-f]{6}$/i.test(v) ? [0, 2, 4].map(i => parseInt(v.slice(i, i + 2), 16)) : null;
}
const alpha = (c, a) => { const v = rgbOf(c); return v ? `rgba(${v.join(",")},${a})` : c; };
function isDark(bg) {
  const v = rgbOf(bg); if (!v) return false;
  const [r, g, b] = v.map(c => (c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.32;
}
function themeVars(T = {}) {
  const bg = T.bg || "#f6f7f5", dark = isDark(bg), accent = T.accent || (dark ? "#7fa8db" : "#1e3a5f");
  const muted = T.muted || (dark ? "#9aa1ab" : "#6b7280");
  return {
    "--bg": bg, "--surface": T.card || T.surface || (dark ? "#12161d" : "#ffffff"), "--text": T.text || (dark ? "#f4f5f3" : "#14181f"), "--subtext": T.subtext || muted, "--muted": muted,
    "--border": dark ? "rgba(226,232,240,.12)" : "rgba(15,23,42,.08)", "--border-subtle": dark ? "rgba(226,232,240,.07)" : "rgba(15,23,42,.06)", "--border-strong": dark ? "rgba(226,232,240,.22)" : "rgba(15,23,42,.16)",
    "--fill": dark ? "rgba(148,163,184,.08)" : "rgba(226,232,240,.45)", "--hover": alpha(accent, dark ? 0.1 : 0.05), "--track": dark ? "rgba(148,163,184,.2)" : "rgba(15,23,42,.08)",
    "--accent": accent, "--accent-soft": alpha(accent, dark ? 0.18 : 0.08), "--on-accent": dark ? "#0b1220" : "#ffffff", "--ring": alpha(accent, 0.4),
    "--green": T.pos || (dark ? "#34d399" : "#0e7a53"), "--red": T.neg || (dark ? "#f87171" : "#c23b3b"), "--amber": dark ? "#d08a1d" : "#d97706",
    "--shadow": dark ? "rgba(0,0,0,.5)" : "rgba(15,23,42,.22)", "--lift": dark ? "0 1px 2px rgba(0,0,0,.4)" : "0 1px 2px rgba(15,23,42,.12)",
  };
}

// ─── 3. Data layer ───────────────────────────────────────────────────────────
// The root assigns the live token getter here, so no component needs it as a
// prop or dependency and nothing refetches when the parent re-renders.
const auth = { getToken: async () => null };

async function rawFetch(path, opts, token) {
  let r;
  try {
    r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
      ...opts,
      headers: { "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token || SUPABASE_ANON_KEY}`, ...(opts.headers || {}) },
    });
  } catch { const e = new Error("Can't reach the server. Check your connection and try again."); e.code = "NETWORK"; throw e; }
  if (r.ok) {
    const text = await r.text();
    return text ? JSON.parse(text) : null;
  }
  const raw = await r.text().catch(() => "");
  let j = {}; try { j = JSON.parse(raw); } catch { /* not JSON */ }
  const e = new Error(j.message || raw || r.statusText);
  e.code = j.code || String(r.status); e.status = r.status;
  if (e.code === "PGRST301" || e.code === "PGRST303" || /JWT expired/i.test(e.message)) { e.code = "EXPIRED"; e.message = "Your session has expired. Log in again to continue."; }
  else if (e.code === "42501") e.message = "Your account isn't allowed to do that. Try logging in again.";
  throw e;
}
async function db(path, opts = {}) {
  const token = await Promise.resolve(auth.getToken()).catch(() => null);
  try { return await rawFetch(path, opts, token); }
  catch (e) {
    // An expired login should never blank the page: reads fall back to public access.
    if (e.code === "EXPIRED" && (!opts.method || opts.method === "GET")) return rawFetch(path, opts, null);
    throw e;
  }
}
const write = (path, method, body, prefer) => db(path, { method, body: body ? JSON.stringify(body) : undefined, headers: prefer ? { Prefer: prefer } : {} });
const first = r => (Array.isArray(r) ? r[0] : r);

const local = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* full or blocked */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* blocked */ } },
};
try { Object.keys(localStorage).filter(k => k.startsWith("te_forum_threads_v1")).forEach(k => localStorage.removeItem(k)); } catch { /* blocked */ }

// `upgraded` becomes true once forum_feed() answers, i.e. forum_upgrade.sql has been run.
// `living` becomes true when that version also has checks on theses.
let upgraded = null, living = null;
const livingSubs = new Set();
const setLiving = v => { if (living !== v) { living = v; livingSubs.forEach(f => f()); } };
const useLiving = () => useSyncExternalStore(f => { livingSubs.add(f); return () => livingSubs.delete(f); }, () => living) === true;

const likeSafe = q => q.replace(/["\\%*(),]/g, " ").trim();

async function fetchFeed({ tab, stance, ticker, q, offset = 0, userId }) {
  const limit = PAGE_SIZE + 1;
  if (upgraded !== false) {
    try {
      const token = await Promise.resolve(auth.getToken()).catch(() => null);
      const body = JSON.stringify({ p_tab: tab, p_stance: stance || null, p_ticker: ticker || null, p_search: q || null, p_limit: limit, p_offset: offset });
      const call = t => rawFetch("rpc/forum_feed", { method: "POST", body }, t);
      const r = await call(token).catch(e => { if (e.code === "EXPIRED") return call(null); throw e; });
      upgraded = true; setLiving(r?.v >= 2);
      const items = r?.items || [];
      return { items: items.slice(0, PAGE_SIZE), more: items.length > PAGE_SIZE };
    } catch (e) {
      if (e.status !== 404 && e.code !== "PGRST202") throw e;
      upgraded = false; setLiving(false);
    }
  }
  const p = ["select=*", `limit=${limit}`, `offset=${offset}`];
  let marks = null;
  if (tab === "saved") {
    marks = (await db(`forum_bookmarks?select=thread_id,created_at&user_id=eq.${userId}&order=created_at.desc&limit=${limit}&offset=${offset}`)) || [];
    if (!marks.length) return { items: [], more: false };
    p.splice(1, 2, `id=in.(${marks.map(m => m.thread_id).join(",")})`);
  }
  if (tab === "mine") p.push(`author_id=eq.${userId}`);
  if (tab === "unanswered") p.push("or=(reply_count.is.null,reply_count.eq.0)");
  if (tab === "hot") p.push(`created_at=gte.${new Date(Date.now() - 14 * 864e5).toISOString()}`);
  if (stance) p.push(`thesis_type=eq.${stance}`);
  if (ticker) p.push(`ticker=eq.${encodeURIComponent(ticker)}`);
  const s = q && likeSafe(q);
  if (s) { const v = encodeURIComponent(`"*${s}*"`); p.push(`and=(or(title.ilike.${v},ticker.ilike.${v},body.ilike.${v}))`); }
  p.push(`order=${{ hot: "reply_count.desc.nullslast,upvotes.desc.nullslast,", top: "upvotes.desc.nullslast,", latest: s ? "" : "is_pinned.desc.nullslast," }[tab] || ""}created_at.desc`);
  let items = (await db(`forum_threads?${p.join("&")}`)) || [];
  const more = marks ? marks.length > PAGE_SIZE : items.length > PAGE_SIZE;
  if (marks) { const m = new Map(items.map(t => [t.id, t])); items = marks.map(x => m.get(x.thread_id)).filter(Boolean); }
  items = items.slice(0, PAGE_SIZE);
  if (userId && items.length) {
    const ids = items.map(t => t.id).join(",");
    const [votes, saved] = await Promise.all([
      db(`forum_votes?select=target_id,vote&user_id=eq.${userId}&target_type=eq.thread&target_id=in.(${ids})`).catch(() => []),
      marks || db(`forum_bookmarks?select=thread_id&user_id=eq.${userId}&thread_id=in.(${ids})`).catch(() => []),
    ]);
    const v = new Map((votes || []).map(x => [x.target_id, x.vote])), b = new Set((saved || []).map(x => x.thread_id));
    items = items.map(t => ({ ...t, my_vote: v.get(t.id) || 0, is_saved: b.has(t.id) }));
  }
  return { items: items.map(t => ({ ...t, full: true })), more };
}

// Small, body-free slice of recent theses that powers the debate, stock list and members.
const PULSE_KEY = "te_forum_pulse_v4";
const rpc = (name, body = {}) => write(`rpc/${name}`, "POST", body);
const fetchPulse = () => db(`forum_threads?select=id,title,ticker,thesis_type,author_id,author_display_name,upvotes,reply_count,created_at&created_at=gte.${new Date(Date.now() - 90 * 864e5).toISOString()}&order=created_at.desc&limit=300`);

// Thread cache. Hovering or touching a row starts the request, so the page is
// usually complete by the time it opens.
const threadCache = new Map();
function loadThread(id, userId, force) {
  const c = threadCache.get(id);
  if (!force && c && c.userId === userId && Date.now() - c.ts < 30_000) return c.promise;
  const promise = (async () => {
    const mine = userId ? `user_id=eq.${userId}` : null;
    const one = `thread_id=eq.${encodeURIComponent(id)}`, soft = path => (living === false ? [] : db(path).catch(() => []));
    const [t, replies, tv, bm, checks, events] = await Promise.all([
      db(`forum_threads?select=*&id=eq.${encodeURIComponent(id)}`).then(first),
      db(`forum_replies?select=*&thread_id=eq.${encodeURIComponent(id)}&order=created_at.asc`),
      mine ? db(`forum_votes?select=vote&${mine}&target_type=eq.thread&target_id=eq.${encodeURIComponent(id)}`).catch(() => []) : [],
      mine ? db(`forum_bookmarks?select=thread_id&${mine}&thread_id=eq.${encodeURIComponent(id)}`).catch(() => []) : [],
      soft(`forum_conditions?select=*&${one}&order=id.asc`), soft(`forum_events?select=*&${one}&order=created_at.desc`),
    ]);
    if (!t) return null;
    let rs = replies || [];
    if (mine && rs.length) {
      const inList = rs.length <= 100 ? `&target_id=in.(${rs.map(r => r.id).join(",")})` : "";
      const vs = await db(`forum_votes?select=target_id,vote&${mine}&target_type=eq.reply${inList}`).catch(() => []);
      const m = new Map((vs || []).map(v => [v.target_id, v.vote]));
      rs = rs.map(r => ({ ...r, my_vote: m.get(r.id) || 0 }));
    }
    return { thread: { ...t, my_vote: tv?.[0]?.vote || 0, is_saved: !!bm?.length, full: true }, replies: rs, living: { checks: checks || [], events: events || [] } };
  })();
  threadCache.set(id, { promise, ts: Date.now(), userId });
  if (threadCache.size > 40) threadCache.delete(threadCache.keys().next().value);
  promise.catch(() => { if (threadCache.get(id)?.promise === promise) threadCache.delete(id); });
  return promise;
}

const saveVote = (userId, type, id, vote) => vote === 0
  ? write(`forum_votes?user_id=eq.${userId}&target_id=eq.${id}&target_type=eq.${type}`, "DELETE")
  : write("forum_votes", "POST", { user_id: userId, target_id: id, target_type: type, vote }, "resolution=merge-duplicates");
const saveBookmark = (userId, id, on) => on
  ? write("forum_bookmarks", "POST", { user_id: userId, thread_id: id }, "resolution=merge-duplicates")
  : write(`forum_bookmarks?user_id=eq.${userId}&thread_id=eq.${id}`, "DELETE");

const applyVote = (x, next) => {
  const prev = x.my_vote || 0;
  return {
    ...x, my_vote: next,
    upvotes: Math.max(0, (x.upvotes || 0) + (next === 1) - (prev === 1)),
    downvotes: Math.max(0, (x.downvotes || 0) + (next === -1) - (prev === -1)),
  };
};
const LIVE_FIELDS = ["closed_at", "upvotes", "downvotes", "reply_count", "view_count", "title", "thesis_type", "ticker", "is_pinned", "target_price", "time_horizon", "expected_cagr"];
const pickLive = row => Object.fromEntries(LIVE_FIELDS.filter(k => row[k] !== undefined).map(k => [k, row[k]]));

// End-of-day prices from bhav_copy, used for any stock the app has no live quote for.
// Requests made in the same moment are merged into one, and results are kept for 30 minutes.
const EOD_KEY = "te_forum_eod_v2", EOD_MS = 30 * 60_000;
const daysAgo = n => new Date(Date.now() + 19800000 - n * 864e5).toISOString().slice(0, 10); // date in India
const eod = { map: local.get(EOD_KEY) || {}, subs: new Set(), want: new Set(), timer: null };
const eodSubscribe = f => { eod.subs.add(f); return () => eod.subs.delete(f); };
const isNse = r => /^NSE/i.test(r.exchange || "");
// bhav_copy.prev_close can be empty, so fall back to the close of the session before: first
// from bhav_copy itself, then from stock_prices_daily if bhav_copy only keeps the latest day.
async function withPrevClose(rows, older = []) {
  const key = r => `${r.ticker}|${r.exchange || ""}`, prior = new Map();
  const note = (k, r) => { if (Number(r.close) > 0) prior.set(k, [...(prior.get(k) || []), r]); };
  [...rows, ...older].forEach(r => note(key(r), r));
  const find = (k, d) => (prior.get(k) || []).filter(x => x.date < d).sort((a, b) => (a.date < b.date ? 1 : -1))[0]?.close;
  const fill = (list, k) => list.map(r => (Number(r.prev_close) > 0 ? r : { ...r, prev_close: find(k(r), r.date) }));
  let out = fill(rows, key);
  const latest = out.reduce((d, r) => (r.date > d ? r.date : d), "");
  const lack = [...new Set(out.filter(r => r.date === latest && !(Number(r.prev_close) > 0)).map(r => r.ticker))].slice(0, 200);
  if (lack.length) {
    const h = await db(`stock_prices_daily?select=ticker,date,close&ticker=in.(${encodeURIComponent(lack.map(t => `"${likeSafe(t)}"`).join(","))})&date=gte.${daysAgo(12)}&date=lt.${latest}&order=date.desc&limit=1000`).catch(() => []);
    (h || []).forEach(r => note(`${r.ticker}|*`, r));
    out = fill(out, r => `${r.ticker}|*`);
  }
  return out;
}
function eodStore(rows, asked = []) {
  const next = { ...eod.map }, ts = Date.now(), best = new Map();
  for (const r of rows || []) {
    const b = best.get(r.ticker);
    if (Number(r.close) > 0 && (!b || r.date > b.date || (r.date === b.date && isNse(r) && !isNse(b)))) best.set(r.ticker, r);
  }
  asked.forEach(t => { next[t] = { ts }; }); // remembers "no data" too
  best.forEach((r, t) => { const c = Number(r.close), pc = Number(r.prev_close); next[t] = { ts, price: c, pct: pc > 0 ? (c / pc - 1) * 100 : null, date: r.date }; });
  eod.map = Object.fromEntries(Object.entries(next).sort((a, b) => b[1].ts - a[1].ts).slice(0, 300));
  local.set(EOD_KEY, eod.map); eod.subs.forEach(f => f());
}
function eodNeed(ticker) {
  if (Date.now() - (eod.map[ticker]?.ts || 0) < EOD_MS) return;
  eod.want.add(ticker); clearTimeout(eod.timer);
  eod.timer = setTimeout(async () => {
    const asked = [...eod.want]; eod.want.clear();
    const list = asked.map(t => `"${likeSafe(t)}"`).join(",");
    try { eodStore(await withPrevClose((await db(`bhav_copy?select=ticker,exchange,date,close,prev_close&ticker=in.(${encodeURIComponent(list)})&date=gte.${daysAgo(12)}&order=date.desc`)) || []), asked); } catch { /* prices are optional */ }
  }, 25);
}
// The latest session's biggest moves among heavily traded shares (turnover of ₹100 crore or more).
let moversOnce = null;
const eodMovers = () => (moversOnce ||= (async () => {
  const d = first(await db(`bhav_copy?select=date&date=gte.${daysAgo(12)}&order=date.desc&limit=1`))?.date;
  if (!d) return [];
  const all = (await db(`bhav_copy?select=ticker,exchange,date,close,prev_close,volume&date=eq.${d}&close=gte.50&order=volume.desc.nullslast&limit=500`)) || [];
  let rows = all.filter(r => r.close * r.volume >= 1e9).sort((a, b) => b.close * b.volume - a.close * a.volume).slice(0, 200), older = [];
  if (rows.some(r => !(Number(r.prev_close) > 0))) {
    const before = first(await db(`bhav_copy?select=date&date=lt.${d}&date=gte.${daysAgo(12)}&order=date.desc&limit=1`))?.date;
    if (before) older = (await db(`bhav_copy?select=ticker,exchange,date,close&date=eq.${before}&ticker=in.(${encodeURIComponent(rows.map(r => `"${likeSafe(r.ticker)}"`).join(","))})`)) || [];
    rows = await withPrevClose(rows, older);
  }
  const top = new Map();
  for (const r of rows) {
    const p = (r.close / r.prev_close - 1) * 100;
    // Moves beyond 20% are usually a split or bonus, not news.
    if (!(r.prev_close > 0) || Math.abs(p) < 1.5 || Math.abs(p) > 20.5 || /BEES$|ETF|LIQUID|^\d/.test(r.ticker) || INDEX_RE.test(r.ticker)) continue;
    if (!top.has(r.ticker) || isNse(r)) top.set(r.ticker, { k: r.ticker, p, date: d, r });
  }
  const list = [...top.values()].sort((a, b) => Math.abs(b.p) - Math.abs(a.p)).slice(0, 4);
  eodStore(list.map(x => x.r));
  return list;
})().catch(() => { moversOnce = null; return []; }));

function uploadFile(userId, file, onProgress) {
  return Promise.resolve(auth.getToken()).then(token => new Promise((resolve, reject) => {
    const safe = file.name.normalize("NFKD").replace(/[^\w.-]+/g, "-").slice(-80);
    const path = `${userId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${safe}`;
    const x = new XMLHttpRequest();
    x.open("POST", `${SUPABASE_URL}/storage/v1/object/forum-attachments/${path}`);
    x.setRequestHeader("apikey", SUPABASE_ANON_KEY);
    x.setRequestHeader("Authorization", `Bearer ${token || SUPABASE_ANON_KEY}`);
    if (file.type) x.setRequestHeader("Content-Type", file.type);
    x.upload.onprogress = e => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    x.onload = () => (x.status >= 200 && x.status < 300 ? resolve(`${SUPABASE_URL}/storage/v1/object/public/forum-attachments/${path}`) : reject(new Error("Upload failed")));
    x.onerror = () => reject(new Error("Upload failed"));
    x.send(file);
  }));
}

// ─── 4. Text helpers ─────────────────────────────────────────────────────────
const plural = (n, one, many = `${one}s`) => `${n.toLocaleString("en-IN")} ${n === 1 ? one : many}`;
const inr = n => `₹${Number(n).toLocaleString("en-IN", { maximumFractionDigits: Math.abs(n) < 100 ? 2 : 0 })}`;
const signed = (n, d = 1) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n).toFixed(d)}%`;
const tone = n => (n > 0 ? "fx-up" : n < 0 ? "fx-down" : "");
const quotePct = q => { const v = Number(q?.pct ?? q?.change_pct ?? NaN); return Number.isFinite(v) ? v : null; };
const quotePrice = q => { for (const k of ["price", "ltp", "last_price", "close", "cmp", "last"]) { const v = Number(q?.[k]); if (v > 0) return v; } return null; };
const useQuotes = () => useContext(QuoteContext)?.quotes || null;
// Live quote when the app has one, otherwise the last close. `date` is set only for closes.
function usePrice(ticker) {
  const q = useQuotes()?.[ticker], live = quotePrice(q);
  const close = useSyncExternalStore(eodSubscribe, () => (ticker ? eod.map[ticker] : undefined));
  useEffect(() => { if (ticker && !live) eodNeed(ticker); }, [ticker, live]);
  if (live) return { price: live, pct: quotePct(q), date: null };
  if (close?.price) return close;
  return { price: null, pct: quotePct(q), date: null };
}
const dayWord = d => (!d || d === daysAgo(0) ? "today" : `on ${new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}`);
const priceWord = d => (d ? "Last close" : "Now");

function timeAgo(d) {
  const m = Math.floor((Date.now() - new Date(d).getTime()) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  if (m < 1440) return `${Math.floor(m / 60)}h ago`;
  if (m < 43200) return `${Math.floor(m / 1440)}d ago`;
  return new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}
const plain = md => String(md || "").replace(/```[\s\S]*?(```|$)/g, " ").replace(/^\s*\|?[\s:|-]+\|[\s:|-]*$/gm, " ").replace(/\|/g, " ").replace(/^#+\s+/gm, "").replace(/^>\s?/gm, "").replace(/^\s*([-*]|\d+\.)\s+/gm, "").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/[*`]+/g, "").replace(/\s+/g, " ").trim();

function titleFrom(text) {
  const line = text.trim().split("\n")[0].trim();
  if (line.length <= 120) return line;
  const sentence = line.match(/^.{20,120}?[.?!](?=\s)/)?.[0];
  return sentence || `${line.slice(0, 116).replace(/\s+\S*$/, "")}…`;
}
// Quick posts use their first line as the title, so don't print it twice.
function bodyAfterTitle(t) {
  const b = String(t.body ?? t.excerpt ?? "").trim(), h = String(t.title || "").trim();
  return h && b.startsWith(h) ? b.slice(h.length).trim() : b;
}

const esc = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const slug = s => `s-${s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "")}`;
const inline = raw => esc(raw)
  .replace(/`([^`]+)`/g, "<code>$1</code>")
  .replace(/\*\*\*(.+?)\*\*\*/g, "<strong><em>$1</em></strong>")
  .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
  .replace(/(^|[^*])\*(?!\s)([^*]+?)\*(?!\*)/g, "$1<em>$2</em>")
  .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer nofollow">$1</a>');

function markdown(md) {
  const L = String(md || "").replace(/\r/g, "").split("\n"), out = [];
  let para = [], i = 0;
  const flush = () => { if (para.length) out.push(`<p>${para.map(inline).join("<br/>")}</p>`); para = []; };
  const LI = /^\s*([-*•]|\d+[.)])\s+(.+)$/, cells = r => r.trim().replace(/^\||\|$/g, "").split("|").map(c => c.trim());
  while (i < L.length) {
    const s = L[i]; let m;
    if (/^```/.test(s)) { flush(); const b = []; i++; while (i < L.length && !/^```/.test(L[i])) b.push(L[i++]); i++; out.push(`<pre><code>${esc(b.join("\n"))}</code></pre>`); }
    else if ((m = s.match(/^(#{1,3})\s+(.+)$/))) { flush(); out.push(`<h${m[1].length} id="${slug(m[2])}">${inline(m[2])}</h${m[1].length}>`); i++; }
    else if (/^\s*\|.*\|\s*$/.test(s) && /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(L[i + 1] || "")) {
      flush(); const h = cells(s), rows = []; i += 2;
      while (i < L.length && /^\s*\|/.test(L[i])) rows.push(cells(L[i++]));
      out.push(`<table><thead><tr>${h.map(c => `<th>${inline(c)}</th>`).join("")}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${inline(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`);
    }
    else if (/^---+\s*$/.test(s)) { flush(); out.push("<hr/>"); i++; }
    else if (/^>\s?/.test(s)) { flush(); const b = []; while (i < L.length && /^>\s?/.test(L[i])) b.push(L[i++].replace(/^>\s?/, "")); out.push(`<blockquote>${b.map(inline).join("<br/>")}</blockquote>`); }
    else if ((m = s.match(LI))) { flush(); const tag = /\d/.test(m[1]) ? "ol" : "ul", it = []; while (i < L.length && (m = L[i].match(LI))) { it.push(m[2]); i++; } out.push(`<${tag}>${it.map(t => `<li>${inline(t)}</li>`).join("")}</${tag}>`); }
    else { if (s.trim()) para.push(s); else flush(); i++; }
  }
  flush();
  return out.join("");
}
const Markdown = memo(function Markdown({ text, article }) {
  const html = useMemo(() => markdown(text), [text]);
  return <div className={`fx-md${article ? " art" : ""}`} dangerouslySetInnerHTML={{ __html: html }} />;
});
const headingsOf = md => [...String(md || "").replace(/```[\s\S]*?```/g, "").matchAll(/^#{1,2}\s+(.+)$/gm)].map(m => ({ id: slug(m[1]), text: m[1].replace(/[*`]/g, "") }));

// ─── 5. Small UI parts ───────────────────────────────────────────────────────
const THUMB = "M5 7 7.6 2c1.1 0 1.7.8 1.7 1.7V6h3.2c.9 0 1.5.8 1.3 1.7l-.9 4.4c-.1.7-.7 1.1-1.3 1.1H5M5 7v6.2M5 7H2.3v6.2H5";
const PATHS = {
  up: "M2 12l4.5-5 3 3L14 4M9.5 4H14v4.5", down: "M2 4l4.5 5 3-3L14 12M9.5 12H14V7.5", flat: "M3 8h10",
  agree: THUMB, disagree: THUMB, message: "M2 3h12v8H7l-3.6 2.8V11H2z", bookmark: "M4 2h8v12l-4-3-4 3z",
  share: "M8 10V1.8M5 4.4 8 1.6l3 2.8M3.5 7.5v6.7h9V7.5", search: "M7 2.4a4.6 4.6 0 1 0 0 9.2 4.6 4.6 0 0 0 0-9.2M10.4 10.4 14 14",
  close: "M4 4l8 8M12 4l-8 8", edit: "M10.4 2.3l3.3 3.3-8.2 8.2-3.6.3.3-3.6zM9 3.7 12.3 7", trash: "M3 4.6h10M6.3 4.6V2.9h3.4v1.7M4.3 4.6l.6 8.5h6.2l.6-8.5",
  clip: "M13.5 7.3 8 12.8a3.2 3.2 0 0 1-4.6-4.6l5.8-5.7a2.1 2.1 0 0 1 3 3l-5.6 5.6a1 1 0 0 1-1.5-1.5l5-5", back: "M10 3 5 8l5 5",
  alert: "M8 1.8 14.7 13.4H1.3zM8 6.2v3.2M8 11.3v.2", check: "M3.3 8.5l3 3 6.4-7", doc: "M4 1.7h5.6l2.7 2.7v9.9H4zM6 8h4.3M6 10.6h4.3", pin: "M8 9.5V15M4.5 9.5h7L10 7V3h1V1.5H5V3h1v4z",
};
const Icon = ({ name, size = 15, fill }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill={fill ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0, transform: name === "disagree" ? "rotate(180deg)" : undefined }}>
    <path d={PATHS[name]} />
  </svg>
);
const AV = ["#3b5b92", "#2f7267", "#6b4f94", "#8a4a62", "#84612c", "#3a6f86", "#7a4a3a", "#4f6b3c"];
function Avatar({ name, size = 24 }) {
  const n = (name || "?").trim(); let h = 0;
  for (let i = 0; i < n.length; i++) h = (h * 31 + n.charCodeAt(i)) >>> 0;
  return <span className="fx-av" aria-hidden="true" style={{ width: size, height: size, fontSize: size * 0.38, background: AV[h % AV.length] }}>{n.split(/\s+/).map(w => w[0]).slice(0, 2).join("").toUpperCase()}</span>;
}
const STANCE_UI = { Bullish: ["up", "fx-up"], Bearish: ["down", "fx-down"], Risk: ["alert", "fx-risk"], Neutral: ["flat", "fx-soft"] };
function Stance({ type }) {
  if (!type) return null;
  const [icon, cls] = STANCE_UI[type] || [null, "fx-soft"];
  return <span className={`fx-stance ${cls}`}>{icon && <Icon name={icon} size={13} />}{type}</span>;
}
// Only these leaves subscribe to live quotes, so price ticks never re-render the feed.
function DayMove({ ticker }) {
  const { pct: p, date } = usePrice(ticker);
  return p == null ? null : <span className={`fx-num ${tone(p)}`} title={`Move ${dayWord(date)}`}>{signed(p, 2)}</span>;
}
function PriceFacts({ t }) {
  const { price: now } = usePrice(t.ticker), entry = Number(t.price_at_post) || null, target = Number(t.target_price) || null;
  const ret = now && entry ? (now / entry - 1) * 100 : null, left = now && target ? (target / now - 1) * 100 : null;
  if (!target && ret == null && !t.time_horizon && !t.expected_cagr) return null;
  return (
    <div className="fx-facts">
      {ret != null && <span>Since posted<b className={`fx-num ${tone(ret)}`}>{signed(ret)}</b></span>}
      {target && <span>Target<b className="fx-num">{inr(target)}</b></span>}
      {left != null && <span>From here<b className="fx-num">{signed(left)}</b></span>}
      {t.expected_cagr ? <span>Expected CAGR<b className="fx-num">{t.expected_cagr}%</b></span> : null}
      {t.time_horizon && <span>Horizon<b>{t.time_horizon}</b></span>}
    </div>
  );
}
const Seg = ({ value, options, onChange, label }) => (
  <div className="fx-seg" role="group" aria-label={label}>
    {options.map(o => { const [v, text, cls, icon] = Array.isArray(o) ? o : [o, o]; return (
      <button key={v} type="button" className={cls} aria-pressed={value === v} onClick={() => onChange(v)}>{icon && <Icon name={icon} size={12} />}{text}</button>
    ); })}
  </div>
);
const STANCE_OPTS = [["Bullish", "Bullish", "b", "up"], ["Bearish", "Bearish", "r", "down"], ["Neutral", "Neutral"]];
const ErrorLine = ({ children }) => (children ? <div className="fx-err" role="alert"><Icon name="alert" size={14} />{children}</div> : null);

function useEscape(fn) {
  const r = useRef(fn); r.current = fn;
  useEffect(() => { const h = e => e.key === "Escape" && r.current(); window.addEventListener("keydown", h); return () => window.removeEventListener("keydown", h); }, []);
}
const autoGrow = el => { if (el) { el.style.height = "auto"; el.style.height = `${el.scrollHeight}px`; } };
const scrollToId = id => document.getElementById(id)?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion:reduce)").matches ? "auto" : "smooth", block: "start" });

const ForumCtx = createContext(null); // { me, login, toast, openStock, open, write }
const useForum = () => useContext(ForumCtx);

// ─── 6. Editor + uploads ─────────────────────────────────────────────────────
const doneMedia = files => files.filter(f => f.url).map(({ type, url, name }) => ({ type, url, name }));
const uploading = files => files.some(f => !f.url && !f.error);

function Editor({ value, onChange, files, setFiles, placeholder, rows = 4, people = [], autoFocus, onSubmit, inputRef }) {
  const { me } = useForum();
  const own = useRef(null), ref = inputRef || own, pick = useRef(null), caret = useRef(null);
  // Place the cursor in the same step as the new text, so fast typing never lands in the wrong spot.
  useLayoutEffect(() => { if (caret.current && ref.current) { ref.current.setSelectionRange(...caret.current); caret.current = null; } });
  const [preview, setPreview] = useState(false), [drag, setDrag] = useState(false), [at, setAt] = useState(null), [ai, setAi] = useState(0);

  const add = list => {
    const next = [...list].slice(0, Math.max(0, 8 - files.length)).map(f => ({
      id: Math.random().toString(36).slice(2), name: f.name || "image.png", file: f, pct: 0,
      type: f.type.startsWith("image/") ? "image" : f.type.startsWith("video/") ? "video" : "document",
      error: f.size > MAX_FILE_MB * 1048576 ? `Larger than ${MAX_FILE_MB} MB` : null,
    }));
    if (!next.length) return;
    setFiles(q => [...q, ...next]);
    const patch = (id, p) => setFiles(q => q.map(x => (x.id === id ? { ...x, ...p } : x)));
    next.filter(f => !f.error).forEach(f => uploadFile(me.id, f.file, pct => patch(f.id, { pct })).then(url => patch(f.id, { url })).catch(() => patch(f.id, { error: "Upload failed. Remove it and try again." })));
  };
  const wrap = (a, b = a, line) => {
    const el = ref.current; if (!el) return;
    const s = el.selectionStart, e = el.selectionEnd, sel = value.slice(s, e) || "text", nl = line && s > 0 && value[s - 1] !== "\n" ? "\n" : "";
    onChange(value.slice(0, s) + nl + a + sel + b + value.slice(e));
    const p = s + nl.length + a.length; caret.current = [p, p + sel.length]; el.focus();
  };
  const change = e => {
    onChange(e.target.value);
    const m = people.length && e.target.value.slice(0, e.target.selectionStart).match(/(?:^|\s)@([\w.]*)$/);
    setAt(m ? { q: m[1], pos: e.target.selectionStart - m[1].length - 1 } : null); setAi(0);
  };
  const hits = at ? people.filter(n => n.toLowerCase().includes(at.q.toLowerCase())).slice(0, 6) : [];
  const mention = n => {
    const el = ref.current, before = value.slice(0, at.pos) + `@${n} `;
    onChange(before + value.slice(el.selectionStart)); setAt(null);
    caret.current = [before.length, before.length]; el.focus();
  };
  const key = e => {
    if (hits.length) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setAi(i => (i + (e.key === "ArrowDown" ? 1 : hits.length - 1)) % hits.length); return; }
      if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); mention(hits[ai]); return; }
      if (e.key === "Escape") { e.stopPropagation(); setAt(null); return; }
    }
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); onSubmit?.(); }
  };
  return (
    <div>
      <div className={`fx-ed${drag ? " drag" : ""}`}
        onDragOver={e => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
        onDrop={e => { e.preventDefault(); setDrag(false); add(e.dataTransfer.files); }}
        onPaste={e => { const f = [...(e.clipboardData?.files || [])]; if (f.length) { e.preventDefault(); add(f); } }}>
        {preview
          ? <div style={{ padding: "14px 16px", minHeight: rows * 24 + 22 }}>{value.trim() ? <Markdown text={value} /> : <span className="fx-muted">Nothing to preview yet.</span>}</div>
          : <textarea ref={ref} rows={rows} value={value} onChange={change} onKeyDown={key} onBlur={() => setAt(null)} placeholder={placeholder} aria-label={placeholder} autoFocus={autoFocus} />}
        {hits.length > 0 && (
          <div className="fx-pop" style={{ left: 12, bottom: 44 }}>
            {hits.map((n, i) => <button key={n} type="button" className={i === ai ? "on" : ""} onMouseDown={e => { e.preventDefault(); mention(n); }}><Avatar name={n} size={22} />{n}</button>)}
          </div>
        )}
        <div className="fx-ed-bar">
          {!preview && <>
            <button type="button" aria-label="Bold" onClick={() => wrap("**")}><b>B</b></button>
            <button type="button" aria-label="Italic" onClick={() => wrap("*")}><i>I</i></button>
            <button type="button" aria-label="Heading" onClick={() => wrap("## ", "", true)}>H</button>
            <button type="button" aria-label="List" onClick={() => wrap("- ", "", true)}>•&nbsp;–</button>
            <button type="button" aria-label="Attach files" title="Attach, drag in or paste" onClick={() => pick.current.click()}><Icon name="clip" /></button>
          </>}
          <button type="button" className="fx-sp" onClick={() => setPreview(p => !p)}>{preview ? "Keep writing" : "Preview"}</button>
        </div>
        <input ref={pick} type="file" multiple hidden accept="image/*,video/mp4,video/webm,.pdf,.csv,.xlsx,.docx" onChange={e => { add(e.target.files); e.target.value = ""; }} />
      </div>
      {files.length > 0 && (
        <div className="fx-files">
          {files.map(f => (
            <div key={f.id || f.url} className="fx-file">
              {f.type === "image" && f.url ? <img src={f.url} alt="" /> : <Icon name={f.error ? "alert" : "doc"} />}
              <b>{f.name || "Attachment"}</b>
              <span className={f.error ? "fx-down" : "fx-muted"}>{f.error || (f.url ? "" : `${f.pct}%`)}</span>
              <button type="button" aria-label={`Remove ${f.name || "attachment"}`} onClick={() => setFiles(q => q.filter(x => x !== f))}><Icon name="close" size={13} /></button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Media({ items }) {
  const [big, setBig] = useState(null);
  useEscape(() => setBig(null));
  const ok = (items || []).filter(m => /^https:\/\//.test(m?.url || ""));
  if (!ok.length) return null;
  const vis = ok.filter(m => m.type === "image" || m.type === "video"), docs = ok.filter(m => !vis.includes(m));
  return (
    <>
      {vis.length > 0 && <div className="fx-media">{vis.map((m, i) => m.type === "video"
        ? <video key={i} src={m.url} controls preload="metadata" />
        : <button key={i} type="button" aria-label={`Enlarge ${m.name || "image"}`} onClick={() => setBig(m.url)}><img src={m.url} alt={m.name || ""} loading="lazy" decoding="async" /></button>)}</div>}
      {docs.length > 0 && <div className="fx-docs">{docs.map((m, i) => <a key={i} href={m.url} target="_blank" rel="noopener noreferrer"><Icon name="doc" size={14} />{m.name || "Document"}</a>)}</div>}
      {big && <div className="fx-light" onClick={() => setBig(null)}><img src={big} alt="" /></div>}
    </>
  );
}

// ─── 6b. Living theses ───────────────────────────────────────────────────────
// A check is { metric, op, threshold }. "min" holds while the number stays at or above the
// threshold, "max" while it stays at or below. Bears get the mirror image of each check.
const METRICS = {
  margin: { name: "Operating margin", unit: "%", suggest: (v, bear) => (bear ? Math.ceil(v * 1.15) : v > 0 ? Math.floor(v * 0.85) : Math.floor(v - 5)) },
  growth: { name: "Sales growth", unit: "%", suggest: (v, bear) => (bear ? Math.ceil(Math.max(v + 5, 10)) : v > 2 ? Math.floor(v / 2) : Math.floor(v - 5)) },
  debt: { name: "Debt to equity", unit: "x", step: 0.1, flip: true, suggest: (v, bear) => (bear ? Math.floor(v * 7) / 10 : Math.max(Math.ceil(v * 13) / 10, 0.3)) },
  promoter: { name: "Promoter holding", unit: "%", suggest: (v, bear) => (bear ? Math.min(100, Math.ceil(v + 1)) : Math.max(0, Math.floor(v - 1))) },
  insider: { name: "Promoter selling", unit: "cr", flip: true, suggest: () => 1 },
};
const METRIC_KEYS = Object.keys(METRICS);
const opFor = (m, bear) => (!!METRICS[m].flip !== !!bear ? "max" : "min");
const crore = v => `₹${Math.abs(v).toLocaleString("en-IN", { maximumFractionDigits: 1 })} crore`;
const figure = (m, v) => { v = Number(v); return m === "insider" ? (Math.abs(v) < 0.005 ? "No net selling" : `${v > 0 ? "Net sold" : "Net bought"} ${crore(v)}`) : `${v < 0 ? "−" : ""}${Math.abs(v)}${m === "debt" ? "x" : "%"}`; };
const claim = c => (c.metric === "insider"
  ? c.op === "max" ? `Promoters don't sell more than ${crore(c.threshold)}` : `Promoters don't buy more than ${crore(c.threshold)}`
  : `${METRICS[c.metric]?.name} stays ${c.op === "min" ? "above" : "below"} ${figure(c.metric, c.threshold)}`);
const broke = e => (e.metric === "insider"
  ? `Promoters ${e.op === "max" ? "sold" : "bought"} ${crore(e.value)} net, more than the ${crore(e.threshold)} limit`
  : `${METRICS[e.metric]?.name} ${e.op === "min" ? "fell below" : "rose above"} ${figure(e.metric, e.threshold)}`);
const checksOf = form => METRIC_KEYS.filter(m => form[m]?.on).map(m => ({ metric: m, op: form[m].op, threshold: m === "insider" && form[m].op === "min" ? -Math.abs(Number(form[m].n)) : Number(form[m].n) }));

function useReadings(ticker) {
  const [r, setR] = useState(null), ok = useLiving();
  useEffect(() => {
    let on = true; setR(null);
    if (!ticker || !ok) return;
    const h = setTimeout(() => rpc("forum_readings", { p_ticker: ticker }).then(x => on && setR(x || {})).catch(() => on && setR({})), 350);
    return () => { on = false; clearTimeout(h); };
  }, [ticker, ok]);
  return r;
}
function CheckPicker({ ticker, bear, form, setForm }) {
  const r = useReadings(ticker), on = checksOf(form).length;
  if (!ticker || !r) return null;
  const have = METRIC_KEYS.filter(m => r[m]?.value != null);
  if (!have.length) return <p className="fx-soft">There's no recent company data for {ticker}, so automatic checks aren't available for it.</p>;
  return (
    <div className="fx-pickers">
      {have.map(m => {
        const op = opFor(m, bear), v = Number(r[m].value), f = form[m], active = !!f?.on && f.op === op, n = active ? f.n : METRICS[m].suggest(v, bear);
        const t = m === "insider" && op === "min" ? -Number(n) : Number(n), fails = active && (op === "min" ? v < t : v > t), set = p => setForm(x => ({ ...x, [m]: { on: true, op, n, ...p } }));
        return (
          <div key={m} className={`fx-picker${active ? " on" : ""}`}>
            <label><input type="checkbox" checked={active} disabled={!active && on >= 4} onChange={e => set({ on: e.target.checked })} />
              <span>{m === "insider" ? (bear ? "Promoters don't buy more than" : "Promoters don't sell more than") : `${METRICS[m].name} stays ${op === "min" ? "above" : "below"}`}</span></label>
            <span className="fx-picker-n">{m === "insider" && "₹"}<input className="fx-in" type="number" step={METRICS[m].step || 1} value={n} aria-label={`${METRICS[m].name} limit`} onChange={e => set({ n: e.target.value })} />{m === "insider" ? "crore" : METRICS[m].unit}</span>
            <span className={`fx-picker-r ${fails ? "fx-down" : "fx-soft"}`}>{fails ? "Already failed: " : ""}{figure(m, v)}{`, ${m === "insider" ? "last 90 days" : r[m].as_of.replace(/^[A-Z](?=[a-z]+(-year)? to)/, c => c.toLowerCase())}`}</span>
          </div>
        );
      })}
    </div>
  );
}

const eventText = e => (e.kind === "broken" ? <><b className="fx-down">Broke:</b> {broke(e)}{e.metric === "insider" ? "." : `, now ${figure(e.metric, e.value)}.`}</>
  : e.kind === "recovered" ? <><b className="fx-up">Recovered:</b> {claim(e).replace(" stays ", " is back ")}, now {figure(e.metric, e.value)}.</>
  : e.kind === "closed" ? <><b>Closed by the author.</b> {e.note}</> : <><b>The author still holds this view.</b> {e.note}</>);

function LivingPanel({ t, data, onChange }) {
  const ok = useLiving(), { me, toast } = useForum(), mine = me && me.id === t.author_id, { checks, events } = data;
  const [form, setForm] = useState({}), [open, setOpen] = useState(false), [note, setNote] = useState(""), [busy, setBusy] = useState(false), [err, setErr] = useState("");
  const broken = checks.filter(c => c.status === "broken"), lastBreak = events.find(e => e.kind === "broken"), lastAnswer = events.find(e => e.kind === "defended" || e.kind === "closed");
  const owes = mine && !t.closed_at && broken.length > 0 && (!lastAnswer || (lastBreak && new Date(lastAnswer.created_at) < new Date(lastBreak.created_at)));
  const editable = mine && !t.closed_at && ok && t.ticker && (!checks.length || Date.now() - new Date(checks[0].created_at).getTime() < 864e5);
  if (!checks.length && !editable && !events.length) return null;
  const run = async fn => { setBusy(true); setErr(""); try { await fn(); } catch (e) { setErr(e.message); } finally { setBusy(false); } };
  const save = () => run(async () => { const c = await rpc("forum_set_conditions", { p_thread: String(t.id), p_conditions: checksOf(form) }); onChange({ checks: c, events }); setOpen(false); toast("Checks saved"); });
  const answer = kind => run(async () => { const e = await rpc("forum_respond", { p_thread: String(t.id), p_action: kind, p_note: note }); onChange({ checks, events: [e, ...events] }, kind === "closed" ? { closed_at: e.created_at } : null); setNote(""); toast(kind === "closed" ? "Thesis closed" : "Answer posted"); });
  const edit = () => { setForm(Object.fromEntries(checks.map(c => [c.metric, { on: true, op: c.op, n: Math.abs(c.threshold) === Number(c.threshold) || c.metric !== "insider" ? c.threshold : Math.abs(c.threshold) }]))); setErr(""); setOpen(true); };
  const shown = events.slice(0, 6);
  return (
    <section className="fx-living" id="living">
      <div className="fx-living-h">
        <h2>{t.closed_at ? "This thesis is closed" : !checks.length ? "What would prove you wrong?" : broken.length ? `${broken.length} of ${checks.length} reasons ${broken.length === 1 ? "has" : "have"} broken` : checks.some(c => c.status === "nodata") ? "No reason has broken" : checks.length === 1 ? "The reason still holds" : `All ${checks.length} reasons still hold`}</h2>
        {checks.length > 0 && !open && <span className="fx-muted">Checked {timeAgo(checks[0].checked_at)}</span>}
        {editable && !open && checks.length > 0 && <button type="button" className="fx-link" onClick={edit}>Change checks</button>}
      </div>
      {!checks.length && editable && !open && <><p className="fx-soft">Pick the numbers your thesis depends on. TradeEdge checks them every night against the latest filings and tells everyone who agreed if one breaks.</p><button type="button" className="fx-btn fx-btn-line" style={{ marginTop: 14 }} onClick={edit}>Choose checks</button></>}
      {open ? (
        <>
          <p className="fx-soft" style={{ marginBottom: 12 }}>Choose up to four. They're fixed 24 hours after you first save them.</p>
          <CheckPicker ticker={t.ticker} bear={t.thesis_type === "Bearish"} form={form} setForm={setForm} />
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 14 }}><button type="button" className="fx-act" onClick={() => setOpen(false)}>Cancel</button><button type="button" className="fx-btn fx-btn-main" disabled={busy || !checksOf(form).length} onClick={save}>{busy ? "Saving…" : "Save checks"}</button></div>
        </>
      ) : checks.length > 0 && (
        <ul className="fx-checks">
          {checks.map(c => (
            <li key={c.id} className={c.status}>
              <Icon name={c.status === "broken" ? "close" : c.status === "nodata" ? "flat" : "check"} size={14} />
              <span><b>{claim(c)}</b><small>Was {figure(c.metric, c.start_value).replace("No net", "no net").replace("Net ", "net ")} when set</small></span>
              <span className="fx-checks-v"><b>{c.value == null ? "No data" : figure(c.metric, c.value)}</b><small>{c.status === "nodata" ? "No new data" : c.as_of}</small></span>
            </li>
          ))}
        </ul>
      )}
      {owes && !open && (
        <div className="fx-owes">
          <label htmlFor="fx-owes">A reason behind your view has broken. What now?</label>
          <textarea id="fx-owes" className="fx-in" rows={2} value={note} placeholder="Explain why you still believe it, or what you got wrong" onChange={e => setNote(e.target.value)} />
          <div><button type="button" className="fx-btn fx-btn-main" disabled={busy || note.trim().length < 10} onClick={() => answer("defended")}>I still hold this view</button><button type="button" className="fx-btn fx-btn-line" disabled={busy || note.trim().length < 10} onClick={() => answer("closed")}>Close the thesis</button></div>
        </div>
      )}
      {err && <div className="fx-err" role="alert" style={{ padding: "12px 0 0" }}><Icon name="alert" size={14} />{err}</div>}
      {shown.length > 0 && <ol className="fx-log">{shown.map(e => <li key={e.id}><time>{new Date(e.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}</time><span>{eventText(e)}</span></li>)}</ol>}
    </section>
  );
}

// What changed on theses you wrote, backed or saved, since you last looked.
function Updates() {
  const ok = useLiving(), { me, open } = useForum(), [list, setList] = useState([]);
  useEffect(() => { let on = true; if (me && ok) rpc("forum_my_updates").then(r => on && setList(r || [])).catch(() => {}); return () => { on = false; }; }, [me, ok]);
  if (!list.length) return null;
  return (
    <section className="fx-updates" aria-label="Updates on theses you follow">
      <div className="fx-living-h"><h2>{plural(list.length, "update")} on theses you follow</h2><button type="button" className="fx-link" onClick={() => { setList([]); rpc("forum_mark_seen").catch(() => {}); }}>Mark as read</button></div>
      {list.slice(0, 4).map(e => <button key={e.id} type="button" onPointerEnter={() => open.warm(e.thread_id)} onClick={() => open(e.thread_id)}><b>{e.ticker || "Market"}</b><span><strong>{e.title}</strong><small>{eventText(e)}</small></span><span className="fx-muted">{timeAgo(e.created_at)}</span></button>)}
    </section>
  );
}

// ─── 7. Composers ────────────────────────────────────────────────────────────
function TickerInput({ value, onChange, className = "fx-in", id, style }) {
  const [hits, setHits] = useState([]), [open, setOpen] = useState(false), [ai, setAi] = useState(0);
  const timer = useRef(), seq = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  const change = v => {
    v = v.toUpperCase().replace(/^\$/, ""); onChange(v); clearTimeout(timer.current);
    const n = ++seq.current, s = likeSafe(v);
    if (!s) { setHits([]); return; }
    timer.current = setTimeout(async () => {
      const q = x => encodeURIComponent(`"${x}"`);
      const r = await db(`bhav_copy?or=(ticker.ilike.${q(`${s}*`)},name.ilike.${q(`*${s}*`)})&select=ticker,name&order=ticker.asc&limit=24`).catch(() => []);
      if (n !== seq.current) return;
      const uniq = [...new Map((r || []).map(x => [x.ticker, x])).values()].sort((a, b) => b.ticker.startsWith(s) - a.ticker.startsWith(s) || a.ticker.length - b.ticker.length).slice(0, 7);
      setHits(uniq); setOpen(true); setAi(0);
    }, 160);
  };
  const choose = h => { seq.current++; onChange(h.ticker); setHits([]); setOpen(false); };
  const show = open && hits.length > 0;
  return (
    <div style={{ position: "relative", ...style }}>
      <input id={id} className={`${className} fx-num`} value={value} placeholder="Stock" aria-label="Stock" autoComplete="off" role="combobox" aria-expanded={show} aria-autocomplete="list"
        onChange={e => change(e.target.value)} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}
        onKeyDown={e => {
          if (!show) return;
          if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setAi(i => (i + (e.key === "ArrowDown" ? 1 : hits.length - 1)) % hits.length); }
          else if (e.key === "Enter" || e.key === "Tab") { if (e.key === "Enter") e.preventDefault(); choose(hits[ai]); }
          else if (e.key === "Escape") { e.stopPropagation(); setOpen(false); }
        }} />
      {show && (
        <div className="fx-pop" role="listbox" style={{ top: "calc(100% + 4px)", left: 0, width: 300 }}>
          {hits.map((h, i) => <button key={h.ticker} type="button" role="option" aria-selected={i === ai} className={i === ai ? "on" : ""} onMouseDown={e => { e.preventDefault(); choose(h); }}><b className="fx-num">{h.ticker}</b><span>{h.name}</span></button>)}
        </div>
      )}
    </div>
  );
}

const createThread = (me, fields) => write("forum_threads", "POST", { author_id: me.id, author_display_name: me.name, tags: [], media_urls: [], ...fields }, "return=representation").then(first).then(t => ({ ...t, my_vote: 0, is_saved: false, full: true }));

const DRAFT_QUICK = "te_forum_draft_quick";
function QuickComposer({ seed, onPosted, onExpand }) {
  const { me, login } = useForum();
  const d = useRef(null); if (!d.current) d.current = local.get(DRAFT_QUICK) || {};
  const [text, setText] = useState(d.current.text || ""), [ticker, setTicker] = useState(d.current.ticker || ""), [stance, setStance] = useState(d.current.stance || null);
  const [question, setQuestion] = useState(d.current.question || null), [owns, setOwns] = useState(false);
  const [open, setOpen] = useState(!!d.current.text), [busy, setBusy] = useState(false), [err, setErr] = useState("");
  const ta = useRef(null);

  useEffect(() => { // a prompt or a debate button was pressed
    if (!seed) return;
    setTicker(seed.ticker || ""); setStance(seed.stance || null); setQuestion(seed.question || null); setOpen(true); setErr("");
    ta.current?.focus({ preventScroll: true }); ta.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [seed]);
  useEffect(() => { const h = setTimeout(() => (text.trim() ? local.set(DRAFT_QUICK, { text, ticker, stance, question }) : local.del(DRAFT_QUICK)), 400); return () => clearTimeout(h); }, [text, ticker, stance, question]);
  useLayoutEffect(() => autoGrow(ta.current), [text, open]);

  if (!me) return <button type="button" className="fx-quick" onClick={login} style={{ display: "block", width: "100%", padding: "18px 18px", fontSize: 16 }}><span className="fx-muted">Log in to share your view on a stock</span></button>;

  const change = v => {
    setText(v);
    const m = !ticker && v.match(/\$([A-Za-z][A-Za-z0-9&-]{1,14})(?=[\s.,!?])/);
    if (m) setTicker(m[1].toUpperCase());
  };
  const short = text.trim().length < 10;
  const post = async () => {
    if (busy) return;
    if (short) { setErr("Write a little more, at least 10 characters."); return; }
    if (!stance) { setErr("Choose bullish, bearish or neutral first."); return; }
    setBusy(true); setErr("");
    try {
      const t = await createThread(me, { ticker: ticker.trim() || null, title: question || titleFrom(text), body: text.trim(), thesis_type: stance, tags: owns ? [OWNS_TAG] : [] });
      setText(""); setTicker(""); setStance(null); setQuestion(null); setOwns(false); setOpen(false); local.del(DRAFT_QUICK);
      onPosted(t);
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const ph = seed?.placeholder && seed.ticker === ticker ? seed.placeholder : question ? "Your answer" : "What's your view, and why?";
  return (
    <div className="fx-quick" id="fx-quick">
      {question && <div className="fx-quick-q"><span>{question}</span><button type="button" aria-label="Remove question" onClick={() => setQuestion(null)}><Icon name="close" size={12} /></button></div>}
      <div className="fx-quick-in">
        <Avatar name={me.name} size={34} />
        <textarea ref={ta} rows={open ? 3 : 1} value={text} placeholder={ph} aria-label="Your view" onFocus={() => setOpen(true)} onChange={e => change(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) post(); }} />
      </div>
      {open && (
        <div className="fx-quick-bar">
          <TickerInput value={ticker} onChange={setTicker} style={{ width: 130 }} />
          <Seg label="Your stance" value={stance} options={STANCE_OPTS} onChange={v => { setStance(v); setErr(""); }} />
          <label className="fx-check"><input type="checkbox" checked={owns} onChange={e => setOwns(e.target.checked)} />I own it</label>
          <span className="fx-sp" />
          <button type="button" className="fx-act" onClick={() => onExpand({ body: text, ticker, thesis_type: stance, title: question || "" })}>Write in full</button>
          <button type="button" className="fx-btn fx-btn-main" onClick={post} disabled={busy || short}>{busy ? "Posting…" : "Post"}</button>
        </div>
      )}
      <ErrorLine>{err}</ErrorLine>
    </div>
  );
}

// Biggest movers, taken once per visit so nothing reshuffles under the cursor.
// Uses live quotes when the app holds enough of them, otherwise the latest session.
function useMovers() {
  const quotes = useQuotes(), [movers, setMovers] = useState([]), have = Object.keys(quotes || {}).length >= 30;
  useEffect(() => {
    let on = true;
    const live = have ? Object.entries(quotes).map(([k, q]) => ({ k, p: quotePct(q) })).filter(x => x.p != null && Math.abs(x.p) >= 1.5 && Math.abs(x.p) <= 20.5 && !INDEX_RE.test(x.k)).sort((a, b) => Math.abs(b.p) - Math.abs(a.p)).slice(0, 4) : [];
    if (live.length >= 3) setMovers(live); else eodMovers().then(m => on && setMovers(m));
    return () => { on = false; };
  }, [have]); // eslint-disable-line react-hooks/exhaustive-deps
  return movers;
}
// Movers become ready-made questions, so there is always something to answer.
function Prompts({ onPick }) {
  const movers = useMovers();
  const q = todaysQuestion();
  return (
    <div className="fx-prompts">
      {movers.map(({ k, p, date }) => (
        <button key={k} type="button" className="fx-prompt" onClick={() => onPick({ ticker: k, question: `Why did ${k} ${p > 0 ? "rise" : "fall"} ${Math.abs(p).toFixed(1)}% ${dayWord(date)}?`, placeholder: "What moved it, and does it last?" })}>
          Why did {k} {p > 0 ? "rise" : "fall"} <span className={`fx-num ${tone(p)}`}>{Math.abs(p).toFixed(1)}%</span>
        </button>
      ))}
      <button type="button" className="fx-prompt" onClick={() => onPick({ question: q })}>{q}</button>
    </div>
  );
}

const OUTLINE = "## The idea in two lines\n\n\n## What the market is missing\n\n\n## Numbers that matter\n\n- \n\n## What would change my mind\n\n";
const FULL_FIELDS = ["ticker", "title", "body", "thesis_type", "tags", "bull_case", "bear_case", "risks", "target_price", "time_horizon", "expected_cagr"];

// One sheet for writing and editing. New theses autosave as a draft.
function ThesisSheet({ edit, locked, seed, onClose, onDone }) {
  const ok = useLiving(), { me } = useForum(), draftKey = `te_forum_draft_full_${me.id}`;
  const [f, setF] = useState(() => {
    const src = edit || { ...(local.get(draftKey) || {}), ...Object.fromEntries(Object.entries(seed || {}).filter(([, v]) => v)) };
    return Object.fromEntries(FULL_FIELDS.map(k => [k, src[k] ?? (k === "tags" ? [] : k === "thesis_type" ? null : "")]));
  });
  const [files, setFiles] = useState(edit?.media_urls || []), [checks, setChecks] = useState({});
  const [busy, setBusy] = useState(false), [err, setErr] = useState("");
  const box = useRef(null), errBox = useRef(null);
  const set = (k, v) => setF(x => ({ ...x, [k]: v }));
  useEffect(() => { if (edit) return; const h = setTimeout(() => (FULL_FIELDS.some(k => (Array.isArray(f[k]) ? f[k].length : f[k])) ? local.set(draftKey, f) : local.del(draftKey)), 400); return () => clearTimeout(h); }, [f, edit, draftKey]);
  useEffect(() => { const o = document.body.style.overflow; document.body.style.overflow = "hidden"; box.current?.querySelector("input")?.focus(); return () => { document.body.style.overflow = o; }; }, []);
  const leave = () => { if (edit && FULL_FIELDS.some(k => String(f[k] ?? "") !== String(edit[k] ?? "")) && !window.confirm("Discard your changes?")) return; if (!edit) local.set(draftKey, f); onClose(); };
  useEscape(leave);
  const trap = e => {
    if (e.key !== "Tab") return;
    const els = [...box.current.querySelectorAll("button,input,textarea,a[href]")].filter(x => !x.disabled && x.offsetParent);
    const end = e.shiftKey ? els[0] : els[els.length - 1];
    if (document.activeElement === end) { e.preventDefault(); (e.shiftKey ? els[els.length - 1] : els[0]).focus(); }
  };

  const [priced, setPriced] = useState(f.ticker); // waits for typing to pause
  useEffect(() => { const h = setTimeout(() => setPriced(f.ticker), 350); return () => clearTimeout(h); }, [f.ticker]);
  const { price, date } = usePrice(priced), now = priced === f.ticker ? price : null, upside = now && Number(f.target_price) > 0 ? (Number(f.target_price) / now - 1) * 100 : null;
  const fail = m => { setErr(m); requestAnimationFrame(() => errBox.current?.scrollIntoView({ block: "center" })); };
  const submit = async () => {
    if (busy) return;
    if (!f.title.trim()) return fail("Add a headline.");
    if (!f.body.trim()) return fail("Write your analysis before publishing.");
    if (!f.thesis_type) return fail("Choose your stance.");
    if (uploading(files)) return fail("Wait for your files to finish uploading.");
    setBusy(true); setErr("");
    const num = v => (v === "" || v == null || Number.isNaN(parseFloat(v)) ? null : parseFloat(v)), str = v => String(v || "").trim() || null;
    const payload = {
      ticker: str(f.ticker)?.toUpperCase() || null, title: f.title.trim(), body: f.body.trim(), thesis_type: f.thesis_type, tags: f.tags, media_urls: doneMedia(files),
      bull_case: str(f.bull_case), bear_case: str(f.bear_case), risks: str(f.risks), target_price: num(f.target_price), time_horizon: str(f.time_horizon), expected_cagr: num(f.expected_cagr),
    };
    try {
      if (edit) onDone({ ...payload, ...(first(await write(`forum_threads?id=eq.${edit.id}`, "PATCH", { ...payload, updated_at: new Date().toISOString() }, "return=representation")) || {}) });
      else { const t = await createThread(me, payload); local.del(draftKey);
        const c = t.ticker && ok ? checksOf(checks).filter(x => x.op === opFor(x.metric, t.thesis_type === "Bearish")) : []; let warn = null;
        if (c.length) await rpc("forum_set_conditions", { p_thread: String(t.id), p_conditions: c }).then(() => { t.checks = { n: c.length, broken: 0 }; }).catch(e => { warn = `Published, but the checks weren't saved. ${e.message}`; });
        onDone(t, warn); }
    } catch (e) { fail(e.message); setBusy(false); }
  };
  const toggleTag = t => set("tags", f.tags.includes(t) ? f.tags.filter(x => x !== t) : [...f.tags, t]);
  const area = (k, label, ph) => <div className="fx-f"><label htmlFor={`fx-${k}`}>{label}</label><textarea id={`fx-${k}`} className="fx-in" value={f[k] || ""} placeholder={ph} onChange={e => set(k, e.target.value)} /></div>;
  return (
    <div className="fx-shade" onMouseDown={e => e.target === e.currentTarget && leave()}>
      <div className="fx-sheet" role="dialog" aria-modal="true" aria-label={edit ? "Edit thesis" : "Write a thesis"} ref={box} onKeyDown={trap}>
        <header><h2>{edit ? "Edit thesis" : "Write a thesis"}</h2>{!edit && <span className="fx-muted fx-hide-s">Saved as a draft while you type</span>}<button type="button" className="fx-x" aria-label="Close" onClick={leave}><Icon name="close" /></button></header>
        <div className="fx-form">
          {err && <div ref={errBox} className="fx-err" role="alert" style={{ padding: 0 }}><Icon name="alert" />{err}</div>}
          <div className="fx-g2">
            <div className="fx-f"><label htmlFor="fx-stock">Stock</label>{locked ? <input id="fx-stock" className="fx-in" value={f.ticker} disabled /> : <TickerInput id="fx-stock" value={f.ticker || ""} onChange={v => set("ticker", v)} />}{locked ? <small>Fixed, because this thesis has checks</small> : now ? <small>{date ? `Closed at ${inr(now)} ${dayWord(date)}` : `Trading at ${inr(now)}`}</small> : <small>Leave empty for a view on the whole market</small>}</div>
            <div className="fx-f"><span className="fx-lab">Stance</span><div className="fx-picks">{THESIS_TYPES.map(t => <button key={t} type="button" className={`fx-pick ${t === "Bullish" ? "b" : t === "Bearish" ? "r" : ""}`} disabled={locked} aria-pressed={f.thesis_type === t} onClick={() => set("thesis_type", t)}>{t}</button>)}</div></div>
          </div>
          <div className="fx-f"><label htmlFor="fx-title">Headline</label><input id="fx-title" className="fx-in big" maxLength={160} value={f.title} placeholder="Your whole argument in one line" onChange={e => set("title", e.target.value)} /></div>
          <div className="fx-f">
            <div style={{ display: "flex", justifyContent: "space-between" }}><span className="fx-lab">Analysis</span>{!f.body.trim() && <button type="button" className="fx-link" style={{ fontSize: 13 }} onClick={() => set("body", OUTLINE)}>Start from an outline</button>}</div>
            <Editor value={f.body} onChange={v => set("body", v)} files={files} setFiles={setFiles} rows={10} placeholder="Lay out the evidence: numbers, sources, charts" />
          </div>
          <div className="fx-g2">{area("bull_case", "If it works", "The strongest reasons to own it")}{area("bear_case", "If it doesn't", "The strongest reasons to avoid it")}</div>
          {!edit && ok && f.ticker && <div className="fx-f"><span className="fx-lab">What would prove you wrong?</span><p className="fx-soft" style={{ margin: "-3px 0 10px" }}>Choose up to four. TradeEdge checks them every night against the latest filings and tells everyone who agreed if one breaks.</p><CheckPicker ticker={f.ticker} bear={f.thesis_type === "Bearish"} form={checks} setForm={setChecks} /></div>}
          {area("risks", "Risks to watch", "Regulation, competition, valuation, execution")}
          <div className="fx-g3">
            <div className="fx-f"><label htmlFor="fx-tp">Target price (₹)</label><input id="fx-tp" className="fx-in fx-num" type="number" min="0" inputMode="decimal" value={f.target_price ?? ""} onChange={e => set("target_price", e.target.value)} />{upside != null && <small>{signed(upside)} from {date ? "the last close" : "today's price"}</small>}</div>
            <div className="fx-f"><label htmlFor="fx-th">Time horizon</label><input id="fx-th" className="fx-in" value={f.time_horizon || ""} placeholder="18 months" onChange={e => set("time_horizon", e.target.value)} /></div>
            <div className="fx-f"><label htmlFor="fx-cg">Expected CAGR (%)</label><input id="fx-cg" className="fx-in fx-num" type="number" inputMode="decimal" value={f.expected_cagr ?? ""} onChange={e => set("expected_cagr", e.target.value)} /></div>
          </div>
          <div className="fx-f"><span className="fx-lab">Topics</span><div className="fx-picks">{[...new Set([...TOPIC_TAGS, ...f.tags.filter(t => t !== OWNS_TAG)])].map(t => <button key={t} type="button" className="fx-pick" aria-pressed={f.tags.includes(t)} onClick={() => toggleTag(t)}>{t}</button>)}</div></div>
          <label className="fx-check"><input type="checkbox" checked={f.tags.includes(OWNS_TAG)} onChange={() => toggleTag(OWNS_TAG)} />I own this stock. Readers will see this next to your name.</label>
        </div>
        <footer><span className="fx-note fx-hide-s">Shared as your opinion, not investment advice.</span><button type="button" className="fx-btn fx-btn-main" style={{ marginLeft: "auto" }} onClick={submit} disabled={busy}>{busy ? (edit ? "Saving…" : "Publishing…") : edit ? "Save changes" : "Publish thesis"}</button></footer>
      </div>
    </div>
  );
}

// ─── 8. Debate + thesis rows ─────────────────────────────────────────────────
function summarise(rows) {
  const stocks = new Map(), people = new Map(), now = Date.now(), week = now - 7 * 864e5;
  let posts = 0; const active = new Set();
  for (const t of rows || []) {
    const at = new Date(t.created_at).getTime(), heat = (1 + (t.upvotes || 0) + 2 * (t.reply_count || 0)) * Math.exp(-(now - at) / (14 * 864e5));
    if (at > week) { posts++; active.add(t.author_id); }
    if (t.ticker) {
      const s = stocks.get(t.ticker) || { ticker: t.ticker, bull: [], bear: [], n: 0, heat: 0 };
      s.n++; s.heat += heat; if (t.thesis_type === "Bullish") s.bull.push(t); else if (t.thesis_type === "Bearish") s.bear.push(t);
      stocks.set(t.ticker, s);
    }
    const p = people.get(t.author_id) || { id: t.author_id, name: t.author_display_name || "Member", posts: 0, agrees: 0 };
    p.posts++; p.agrees += t.upvotes || 0; people.set(t.author_id, p);
  }
  const best = a => a.sort((x, y) => (y.upvotes || 0) - (x.upvotes || 0) || (y.reply_count || 0) - (x.reply_count || 0));
  const list = [...stocks.values()].map(s => ({ ...s, bull: best(s.bull), bear: best(s.bear) })).sort((a, b) => b.heat - a.heat);
  const debate = list.filter(s => s.bull.length + s.bear.length).sort((a, b) => b.heat * (b.bull.length && b.bear.length ? 3 : 1) - a.heat * (a.bull.length && a.bear.length ? 3 : 1))[0] || null;
  return { list, debate, posts, active: active.size, members: [...people.values()].sort((a, b) => b.agrees - a.agrees || b.posts - a.posts).slice(0, 5) };
}

function Side({ kind, s, onArgue }) {
  const { open } = useForum(), bull = kind === "bull", t = s[kind][0], n = s[kind].length;
  return (
    <div className={`fx-side ${kind}`}>
      <div className={`fx-side-n ${bull ? "fx-up" : "fx-down"}`}>{n ? plural(n, bull ? "bull" : "bear") : bull ? "No bulls yet" : "No bears yet"}</div>
      {t
        ? <button type="button" className="fx-side-t" onClick={() => open(t.id, t)} onPointerEnter={() => open.warm(t.id)}><strong>{t.title}</strong><span>{t.author_display_name || "Member"}, {timeAgo(t.created_at)}</span></button>
        : <p className="fx-side-e">{bull ? `What would have to go right for ${s.ticker} to rise from here?` : `What would have to go wrong for ${s.ticker} to fall from here?`}</p>}
      <button type="button" className={`fx-btn ${bull ? "fx-btn-bull" : "fx-btn-bear"}`} onClick={() => onArgue({ ticker: s.ticker, stance: bull ? "Bullish" : "Bearish", placeholder: bull ? `Why does ${s.ticker} go up from here?` : `Why does ${s.ticker} go down from here?` })}>Argue the {bull ? "bull" : "bear"} case</button>
    </div>
  );
}
function Debate({ s, onArgue, room }) {
  const { openStock } = useForum(), { price, pct, date } = usePrice(s.ticker);
  const b = s.bull.length, r = s.bear.length;
  const title = b && r ? `Is ${s.ticker} a buy from here?` : b ? `Nobody has argued against ${s.ticker} yet` : r ? `Nobody has defended ${s.ticker} yet`
    : pct != null && Math.abs(pct) >= 1.5 ? `${s.ticker} ${pct > 0 ? "rose" : "fell"} ${Math.abs(pct).toFixed(1)}% ${dayWord(date)}. ${pct > 0 ? "Chase it or sell it?" : "Buy it or avoid it?"}` : `Which way does ${s.ticker} go from here?`;
  const sub = b && r ? "Members disagree. Read the best case on each side, then take yours." : "Good calls survive a challenge. Take the other side.";
  return (
    <section className="fx-debate">
      <div className="fx-debate-top">
        <div><h2>{title}</h2><p>{b || r ? sub : "No one has taken a side on this stock yet. Be first."}{room && openStock && <> <button type="button" className="fx-link" onClick={() => openStock(s.ticker)}>Open {s.ticker} page</button></>}</p></div>
        {price != null && <div className="fx-debate-q"><b className="fx-num">{inr(price)}</b>{pct != null && <span className={`fx-num ${tone(pct)}`}>{signed(pct, 2)} {dayWord(date)}</span>}</div>}
      </div>
      <div className="fx-beam" role="img" aria-label={`${plural(b, "bull")}, ${plural(r, "bear")}`}><i className={b ? "" : "none"} style={{ flexGrow: b || (r ? 0.35 : 1) }} /><i className={r ? "" : "none"} style={{ flexGrow: r || (b ? 0.35 : 1) }} /></div>
      <div className="fx-sides"><Side kind="bull" s={s} onArgue={onArgue} /><Side kind="bear" s={s} onArgue={onArgue} /></div>
    </section>
  );
}

// With no posts yet, today's biggest mover opens the debate.
function MoverDebate({ onArgue }) {
  const m = useMovers()[0];
  return m ? <Debate s={{ ticker: m.k, bull: [], bear: [], n: 0 }} onArgue={onArgue} /> : null;
}

function VoteButtons({ x, onVote }) {
  return (
    <>
      <button type="button" className={`fx-act${x.my_vote === 1 ? " up" : ""}`} aria-label={`Agree, ${x.upvotes || 0}`} aria-pressed={x.my_vote === 1} onClick={() => onVote(x, 1)}><Icon name="agree" /><span className="fx-hide-s">Agree</span><span className="fx-num">{x.upvotes || 0}</span></button>
      <button type="button" className={`fx-act${x.my_vote === -1 ? " down" : ""}`} aria-label={`Disagree, ${x.downvotes || 0}`} aria-pressed={x.my_vote === -1} onClick={() => onVote(x, -1)}><Icon name="disagree" /><span className="fx-hide-s">Disagree</span><span className="fx-num">{x.downvotes || 0}</span></button>
    </>
  );
}

const ThesisRow = memo(function ThesisRow({ t, fresh, onVote, onSave, onShare }) {
  const { open, openStock } = useForum();
  const text = plain(bodyAfterTitle(t)), img = (t.media_urls || []).find(m => m?.type === "image" && /^https:/.test(m.url));
  const n = t.reply_count || 0, href = `?thesis=${encodeURIComponent(t.id)}`;
  const go = e => { if (e.target.closest("button")) return; const a = e.target.closest("a"); if (a && (e.metaKey || e.ctrlKey || e.shiftKey)) return; if (a) e.preventDefault(); else if (String(window.getSelection())) return; open(t.id, t); };
  const numbers = t.target_price || t.price_at_post || t.time_horizon || t.expected_cagr;
  return (
    <article className={`fx-row${numbers ? " num" : ""}`} onClick={go} onPointerEnter={() => open.warm(t.id)} onTouchStart={() => open.warm(t.id)}>
      <div className="fx-gut">
        {t.ticker ? (openStock ? <button type="button" className="fx-tk fx-num" onClick={() => openStock(t.ticker)}>{t.ticker}</button> : <span className="fx-tk fx-num">{t.ticker}</span>) : <span className="fx-tk">Market</span>}
        {t.ticker && <DayMove ticker={t.ticker} />}
        <Stance type={t.thesis_type} />
      </div>
      <div className="fx-main">
        <div className="fx-by"><Avatar name={t.author_display_name} size={22} /><b>{t.author_display_name || "Member"}</b><span>{timeAgo(t.created_at)}</span>{fresh && <span className="fx-new" title="New since your last visit" />}{(t.tags || []).includes(OWNS_TAG) && <span className="fx-chip">Owns it</span>}{t.is_pinned && <span className="fx-chip">Pinned</span>}{t.closed_at ? <span className="fx-chip">Closed</span> : t.checks?.n > 0 && <span className={`fx-chip ${t.checks.broken ? "bad" : "good"}`}>{t.checks.broken ? `${t.checks.broken} of ${t.checks.n} reasons broken` : t.checks.n === 1 ? "Reason holds" : `All ${t.checks.n} reasons hold`}</span>}</div>
        <div className="fx-row-b">
          <div>
            <a className="fx-row-t" href={href}>{t.title}</a>
            {t.bull_case && t.bear_case
              ? <div className="fx-cases"><div><b className="fx-up">Bull</b><span>{plain(t.bull_case)}</span></div><div><b className="fx-down">Bear</b><span>{plain(t.bear_case)}</span></div></div>
              : text && <p className="fx-row-x">{text}</p>}
          </div>
          {img && <img className="fx-thumb" src={img.url} alt="" loading="lazy" decoding="async" />}
        </div>
        <PriceFacts t={t} />
        <div className="fx-acts">
          <VoteButtons x={t} onVote={onVote} />
          <button type="button" className="fx-act" onClick={() => open(t.id, t, true)}><Icon name="message" />{n ? <><span className="fx-num">{n}</span><span className="fx-hide-s">{n === 1 ? "reply" : "replies"}</span></> : "Be first to reply"}</button>
          <span className="fx-sp" />
          <button type="button" className={`fx-act${t.is_saved ? " on" : ""}`} aria-label={t.is_saved ? "Remove from saved" : "Save"} aria-pressed={!!t.is_saved} onClick={() => onSave(t)}><Icon name="bookmark" fill={t.is_saved} /></button>
          <button type="button" className="fx-act" aria-label="Share" onClick={() => onShare(t)}><Icon name="share" /></button>
        </div>
      </div>
    </article>
  );
});

const SkeletonRows = ({ n = 4 }) => Array.from({ length: n }, (_, i) => (
  <div key={i} className="fx-row" style={{ cursor: "default" }} aria-hidden="true"><div><div className="fx-sk" style={{ width: 78, height: 15 }} /><div className="fx-sk" style={{ width: 54, height: 12, marginTop: 9 }} /></div><div><div className="fx-sk" style={{ width: 150, height: 13 }} /><div className="fx-sk" style={{ width: "74%", height: 19, margin: "12px 0" }} /><div className="fx-sk" style={{ width: "92%", height: 13 }} /><div className="fx-sk" style={{ width: "60%", height: 13, margin: "8px 0 22px" }} /></div></div>
));

// ─── 9. Rail ─────────────────────────────────────────────────────────────────
function StockLine({ s, on, onPick }) {
  const b = s.bull.length, r = s.bear.length;
  return (
    <button type="button" className={`fx-stk${on ? " on" : ""}`} aria-pressed={on} onClick={() => onPick(on ? null : s.ticker)}>
      <b className="fx-num" style={{ fontWeight: 600 }}>{s.ticker}</b><DayMove ticker={s.ticker} />
      <span className="fx-split">{b + r ? <>{b > 0 && <i style={{ flexGrow: b, background: "var(--green)" }} />}{r > 0 && <i style={{ flexGrow: r, background: "var(--red)" }} />}</> : <i className="n" style={{ flexGrow: 1, background: "var(--border-strong)" }} />}</span>
      <span className="fx-soft" style={{ fontSize: 13, gridColumn: "1/-1" }}>{b + r ? [b && plural(b, "bull"), r && plural(r, "bear")].filter(Boolean).join(", ") : plural(s.n, "post")}</span>
    </button>
  );
}
const Rail = memo(function Rail({ pulse, stock, onStock }) {
  return (
    <aside className="fx-rail">
      {pulse.list.length > 0 && <div><h3>Stocks being debated</h3>{pulse.list.slice(0, 6).map(s => <StockLine key={s.ticker} s={s} on={stock === s.ticker} onPick={onStock} />)}</div>}
      {pulse.members.length > 0 && <div><h3>Members with the most agreement</h3>{pulse.members.map(m => <div key={m.id || m.name} className="fx-mem"><Avatar name={m.name} size={32} /><div><b>{m.name}</b><span>{plural(m.agrees, "agree")} on {plural(m.posts, "post")}</span></div></div>)}</div>}
      <p className="fx-note">Posts are members' own opinions, not investment advice. Check the numbers yourself before you trade.</p>
    </aside>
  );
});

// ─── 10. Feed ────────────────────────────────────────────────────────────────
const feedKey = (v, uid) => `te_forum_feed_v4_${uid || "guest"}_${v.tab}_${v.stance || ""}_${v.stock || ""}`;
const feedMem = new Map();

function Feed({ hidden, bridge, pulseRows, pulseReady, refreshPulse, onCompose, onVote, onSave, onShare }) {
  const { me } = useForum(), uid = me?.id || null, hasChecks = useLiving();
  const [view, setView] = useState({ tab: "latest", stance: null, stock: null });
  const [search, setSearch] = useState(""), [q, setQ] = useState("");
  const [items, setItems] = useState(() => local.get(feedKey({ tab: "latest" }, uid))?.items || []);
  const [more, setMore] = useState(false), [status, setStatus] = useState("loading"), [err, setErr] = useState(""), [adding, setAdding] = useState(false);
  const [fresh, setFresh] = useState(0), [seed, setSeed] = useState(null);
  const [lastSeen] = useState(() => { const v = local.get("te_forum_seen"); local.set("te_forum_seen", Date.now()); return v || Date.now(); });
  const seq = useRef(0), last = useRef(0), itemsRef = useRef(items); itemsRef.current = items;
  const pulse = useMemo(() => summarise(pulseRows), [pulseRows]);

  useEffect(() => { const h = setTimeout(() => setQ(search.trim()), 250); return () => clearTimeout(h); }, [search]);
  useEffect(() => { if (!uid) setView(v => (v.tab === "mine" || v.tab === "saved" ? { ...v, tab: "latest" } : v)); }, [uid]);

  const load = useCallback(async ({ quiet } = {}) => {
    const n = ++seq.current, key = feedKey(view, uid);
    if (!quiet) {
      const hit = !q && (feedMem.get(key) || local.get(key));
      if (hit?.items) { setItems(hit.items); setMore(!!hit.more); setStatus("ready"); if (Date.now() - hit.ts < FEED_FRESH_MS && feedMem.has(key)) return; }
      else { setItems([]); setStatus("loading"); }
    }
    setErr("");
    try {
      const r = await fetchFeed({ tab: view.tab, stance: view.stance, ticker: view.stock, q, userId: uid });
      if (n !== seq.current) return;
      // A quiet refresh must not collapse pages the reader has already loaded.
      setItems(prev => { if (!quiet || prev.length <= PAGE_SIZE) return r.items; const ids = new Set(r.items.map(t => t.id)); return [...r.items, ...prev.filter(t => !ids.has(t.id))]; });
      if (!quiet || itemsRef.current.length <= PAGE_SIZE) setMore(r.more);
      setStatus("ready"); setFresh(0); last.current = Date.now();
      if (!q) { const v = { ...r, ts: Date.now() }; feedMem.set(key, v); local.set(key, v); }
    } catch (e) {
      if (n !== seq.current) return;
      if (!itemsRef.current.length || q) { setErr(e.message); setStatus("error"); }
    }
  }, [view, q, uid]);
  useEffect(() => { load(); }, [load]);

  const loadMore = async () => {
    const n = seq.current; setAdding(true);
    try {
      const r = await fetchFeed({ tab: view.tab, stance: view.stance, ticker: view.stock, q, userId: uid, offset: items.length });
      if (n === seq.current) { setItems(p => { const ids = new Set(p.map(t => t.id)); return [...p, ...r.items.filter(t => !ids.has(t.id))]; }); setMore(r.more); }
    } catch (e) { bridge.toast(e.message, "error"); } finally { setAdding(false); }
  };

  // Coming back to the tab refreshes quietly; an idle or hidden tab costs nothing.
  useEffect(() => {
    const h = () => { if (document.visibilityState === "visible" && Date.now() - last.current > FEED_FRESH_MS) { load({ quiet: true }); refreshPulse(); } };
    document.addEventListener("visibilitychange", h); return () => document.removeEventListener("visibilitychange", h);
  }, [load, refreshPulse]);
  useEffect(() => {
    const ch = supabase.channel("forum:feed")
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "forum_threads" }, p => setItems(ts => (ts.some(t => t.id === p.new.id) ? ts.map(t => (t.id === p.new.id ? { ...t, ...pickLive(p.new) } : t)) : ts)))
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "forum_threads" }, p => { if (p.new.author_id !== uid && !itemsRef.current.some(t => t.id === p.new.id)) setFresh(n => n + 1); })
      .on("postgres_changes", { event: "DELETE", schema: "public", table: "forum_threads" }, p => setItems(ts => (ts.some(t => t.id === p.old?.id) ? ts.filter(t => t.id !== p.old.id) : ts)))
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [uid]);

  // Lets the root (votes, thread page, publishing) update rows without owning the list.
  // Caches are only dropped, never edited: a cached copy may be in another order.
  useEffect(() => {
    bridge.patch = (id, fn) => { feedMem.clear(); setItems(ts => (ts.some(t => t.id === id) ? ts.map(t => (t.id === id ? fn(t) : t)) : ts)); };
    bridge.remove = id => { feedMem.clear(); local.del(feedKey(view, uid)); setItems(ts => ts.filter(t => t.id !== id)); };
    bridge.add = t => { feedMem.clear(); setItems(ts => [t, ...ts.filter(x => x.id !== t.id)]); };
  }, [bridge, view, uid]);

  const pickStock = useCallback(s => { setView(v => ({ ...v, stock: s, tab: s ? "latest" : v.tab })); setSearch(""); setQ(""); }, []);
  const argue = useCallback(s => { if (!me) { bridge.login(); return; } setSearch(""); setQ(""); setView(v => ({ ...v, tab: "latest" })); setSeed({ ...s }); }, [me, bridge]);
  const posted = t => { if (view.tab !== "latest" || view.stance || (view.stock && view.stock !== t.ticker)) setView(v => ({ tab: "latest", stance: null, stock: v.stock === t.ticker ? v.stock : null })); bridge.add(t); refreshPulse(); bridge.toast("Posted"); };

  const room = view.stock && (pulse.list.find(s => s.ticker === view.stock) || { ticker: view.stock, bull: [], bear: [], n: 0 });
  const home = !q && view.tab === "latest"; // the debate and composer lead the first tab; the others go straight to their list
  const hero = home ? room || pulse.debate : null;
  const heading = q ? `Results for “${q}”` : view.stock ? `${view.stock} theses` : { latest: "Latest theses", hot: "Most active theses", top: "Most agreed theses", unanswered: "Waiting for a first reply", broken: "Theses with a broken reason", saved: "Saved theses", mine: "Your theses" }[view.tab];
  const tabs = [["latest", "Latest"], ["hot", "Hot"], ["top", "Most agreed"], ["unanswered", "Unanswered"], ...(hasChecks ? [["broken", "Reasons broken"]] : []), ...(me ? [["saved", "Saved"], ["mine", "Your posts"]] : [])];
  const empty = q ? [`Nothing matches “${q}”`, "Try a ticker like CDSL, or fewer words."]
    : view.tab === "saved" ? ["Nothing saved yet", "Use the bookmark on any thesis to keep it here."]
    : view.tab === "mine" ? ["You haven't posted yet", "Pick a stock you follow and say where it goes next, and why."]
    : view.tab === "broken" ? ["No broken reasons", "Every thesis with checks is still holding up."]
    : view.tab === "unanswered" ? ["Every thesis has a reply", "Nothing is waiting for an answer right now."]
    : ["No theses here yet", "Pick a stock you follow and say where it goes next, and why."];
  return (
    <div className="fx-wrap" hidden={hidden}>
      <header className="fx-head">
        <div><h1>Forum</h1><p>{pulse.posts > 0 ? `${plural(pulse.posts, "new thesis", "new theses")} this week from ${plural(pulse.active, "member")}` : "Test your ideas against other investors"}</p></div>
        <div className="fx-head-r">
          <div className="fx-search"><Icon name="search" size={14} /><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search stocks and theses" aria-label="Search stocks and theses" />{search && <button type="button" aria-label="Clear search" onClick={() => setSearch("")}><Icon name="close" size={12} /></button>}</div>
          <button type="button" className="fx-btn fx-btn-main" onClick={() => onCompose()}><Icon name="edit" size={14} />Write a thesis</button>
        </div>
      </header>

      <nav className="fx-nav" role="tablist" aria-label="Theses">{tabs.map(([id, l]) => <button key={id} type="button" role="tab" className="fx-tab" aria-selected={view.tab === id} onClick={() => setView(v => ({ ...v, tab: id }))}>{l}</button>)}</nav>

      {home && <Updates />}
      {hero ? <Debate s={hero} room={!!room} onArgue={argue} /> : home && !pulseReady ? <div className="fx-debate" style={{ height: 246 }} aria-hidden="true" /> : home ? <MoverDebate onArgue={argue} /> : null}
      {pulse.list.length > 1 && home && <div className="fx-stkbar">{pulse.list.slice(0, 10).map(s => <button key={s.ticker} type="button" className="fx-prompt" style={view.stock === s.ticker ? { borderColor: "var(--accent)" } : undefined} aria-pressed={view.stock === s.ticker} onClick={() => pickStock(view.stock === s.ticker ? null : s.ticker)}><b className="fx-num" style={{ color: "var(--text)", fontWeight: 600 }}>{s.ticker}</b><DayMove ticker={s.ticker} /></button>)}</div>}

      <div className="fx-cols">
        <main style={{ minWidth: 0 }}>
          <div hidden={!home}><QuickComposer seed={seed} onPosted={posted} onExpand={onCompose} /><Prompts onPick={argue} /></div>
          <section className="fx-panel">
          <div className="fx-ph">
            <div><h2>{heading}</h2>{view.stock && !q && <p><button type="button" className="fx-link" onClick={() => pickStock(null)}>Show all stocks</button></p>}</div>
            <Seg label="Filter by stance" value={view.stance} options={[[null, "All"], ["Bullish", "Bulls", "b"], ["Bearish", "Bears", "r"]]} onChange={s => setView(v => ({ ...v, stance: s }))} />
          </div>
          {fresh > 0 && <button type="button" className="fx-newpill" onClick={() => { load({ quiet: true }); refreshPulse(); }}>Show {plural(fresh, "new thesis", "new theses")}</button>}

          {status === "error" ? <div className="fx-empty" role="alert"><h3>Couldn't load theses</h3><p>{err}</p><button type="button" className="fx-btn fx-btn-main" onClick={() => load()}>Try again</button></div>
            : status === "loading" && !items.length ? <SkeletonRows />
            : !items.length ? <div className="fx-empty"><h3>{empty[0]}</h3><p>{empty[1]}</p>{!q && !["saved", "unanswered", "broken"].includes(view.tab) && <button type="button" className="fx-btn fx-btn-main" onClick={() => argue({ ticker: view.stock || "" })}>{me ? "Post your view" : "Log in to post"}</button>}</div>
            : <>{items.map(t => <ThesisRow key={t.id} t={t} fresh={t.author_id !== uid && new Date(t.created_at).getTime() > lastSeen} onVote={onVote} onSave={onSave} onShare={onShare} />)}
              {more && <div style={{ textAlign: "center", padding: "24px 0" }}><button type="button" className="fx-btn fx-btn-line" disabled={adding} onClick={loadMore}>{adding ? "Loading…" : "Load more"}</button></div>}</>}
          </section>
        </main>
        <Rail pulse={pulse} stock={view.stock} onStock={pickStock} />
      </div>
      <button type="button" className="fx-fab fx-only-s" onClick={() => onCompose()}><Icon name="edit" size={16} />Write</button>
    </div>
  );
}

// ─── 11. Thread page ─────────────────────────────────────────────────────────
function PriceTrack({ t }) {
  const { price: now, date } = usePrice(t.ticker), entry = Number(t.price_at_post) || null, target = Number(t.target_price) || null;
  if (!target && !entry && !now && !t.time_horizon && !t.expected_cagr) return null;
  const ret = now && entry ? (now / entry - 1) * 100 : null, left = now && target ? (target / now - 1) * 100 : null;
  const pts = [entry, now, target].filter(Boolean), lo = Math.min(...pts), hi = Math.max(...pts), x = v => (hi === lo ? 50 : ((v - lo) / (hi - lo)) * 100), from = entry || null;
  const good = ret == null ? null : t.thesis_type === "Bearish" ? ret < 0 : ret > 0;
  return (
    <section className="fx-track" aria-label="Price against the thesis">
      <div className="fx-track-n">
        {entry && <div>When posted<b className="fx-num">{inr(entry)}</b></div>}
        {now && <div>{priceWord(date)}<b className="fx-num">{inr(now)}</b></div>}
        {ret != null && <div>Since posted<b className={`fx-num ${tone(ret)}`}>{signed(ret)}</b></div>}
        {target && <div>Target<b className="fx-num">{inr(target)}</b></div>}
        {left != null && <div>Left to target<b className="fx-num">{signed(left)}</b></div>}
        {t.time_horizon && <div>Horizon<b>{t.time_horizon}</b></div>}
        {t.expected_cagr ? <div>Expected CAGR<b className="fx-num">{t.expected_cagr}%</b></div> : null}
      </div>
      {pts.length > 1 && now && <>
        <div className="fx-line" aria-hidden="true">
          {from && <i style={{ left: `${Math.min(x(from), x(now))}%`, width: `${Math.abs(x(now) - x(from))}%`, background: ret >= 0 ? "var(--green)" : "var(--red)" }} />}
          {entry && <u style={{ left: `${x(entry)}%` }} />}{target && <u className="tgt" style={{ left: `${x(target)}%` }} />}<u className="now" style={{ left: `${x(now)}%` }} />
        </div>
        <div className="fx-line-k">{entry && <span>○ Posted</span>}<span>● {priceWord(date)}</span>{target && <span>◇ Target</span>}{good != null && ["Bullish", "Bearish"].includes(t.thesis_type) && Math.abs(ret) >= 0.1 && <span style={{ marginLeft: "auto" }}>{good ? "Moving the author's way so far" : "Moving against the author so far"}</span>}</div>
      </>}
    </section>
  );
}

function ReplyBox({ thread, parent, people, onPosted, onCancel, inputRef, stance, setStance }) {
  const { me } = useForum(), key = `te_forum_draft_r_${thread.id}_${parent?.id || ""}`;
  const [body, setBody] = useState(() => local.get(key) || (parent ? `@${parent.author_display_name || "Member"} ` : "")), [files, setFiles] = useState([]);
  const [busy, setBusy] = useState(false), [err, setErr] = useState("");
  useEffect(() => { const h = setTimeout(() => (body.trim().length > 3 ? local.set(key, body) : local.del(key)), 400); return () => clearTimeout(h); }, [body, key]);
  const post = async () => {
    if (busy || body.trim().length < 3) return;
    if (uploading(files)) { setErr("Wait for your files to finish uploading."); return; }
    setBusy(true); setErr("");
    const row = { thread_id: thread.id, parent_reply_id: parent?.id || null, author_id: me.id, author_display_name: me.name, body: body.trim(), media_urls: doneMedia(files) };
    const send = r => write("forum_replies", "POST", r, "return=representation").then(first);
    try {
      const r = await (stance ? send({ ...row, stance }).catch(e => { if (e.code === "PGRST204") return send(row); throw e; }) : send(row));
      setBody(""); setFiles([]); setStance?.(null); local.del(key); onPosted(r);
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <div>
      <Editor value={body} onChange={setBody} files={files} setFiles={setFiles} rows={parent ? 3 : 4} people={people} inputRef={inputRef} autoFocus={!!parent} onSubmit={post}
        placeholder={parent ? "Write a reply" : stance === "Bullish" ? "What makes you agree with the bulls?" : stance === "Bearish" ? "What are the bulls missing?" : "Add a number, a source or a counter-argument"} />
      <ErrorLine>{err && <span style={{ paddingTop: 8 }}>{err}</span>}</ErrorLine>
      <div style={{ display: "flex", gap: 10, alignItems: "center", marginTop: 10, flexWrap: "wrap" }}>
        {!parent && upgraded === true && <Seg label="Your stance" value={stance} options={STANCE_OPTS} onChange={v => setStance(v === stance ? null : v)} />}
        <span style={{ marginLeft: "auto" }} />
        {onCancel && <button type="button" className="fx-act" onClick={onCancel}>Cancel</button>}
        <button type="button" className="fx-btn fx-btn-main" onClick={post} disabled={busy || body.trim().length < 3}>{busy ? "Posting…" : "Post reply"}</button>
      </div>
    </div>
  );
}

const Reply = memo(function Reply({ r, thread, people, onVote, onPosted, onChange, onRemove }) {
  const { me, toast, login } = useForum(), mine = me && r.author_id === me.id;
  const [mode, setMode] = useState(null), [draft, setDraft] = useState(""), [files, setFiles] = useState([]), [busy, setBusy] = useState(false);
  const saveEdit = async () => {
    if (!draft.trim() || uploading(files)) return; setBusy(true);
    try { await write(`forum_replies?id=eq.${r.id}`, "PATCH", { body: draft.trim(), media_urls: doneMedia(files) }); onChange(r.id, { body: draft.trim(), media_urls: doneMedia(files) }); setMode(null); }
    catch (e) { toast(e.message, "error"); } finally { setBusy(false); }
  };
  const del = async () => { setBusy(true); try { await write(`forum_replies?id=eq.${r.id}`, "DELETE"); onRemove(r.id); toast("Reply deleted"); } catch (e) { toast(e.message, "error"); setBusy(false); setMode(null); } };
  return (
    <div className="fx-reply">
      <div className="fx-by"><Avatar name={r.author_display_name} size={30} /><b style={{ fontSize: 14 }}>{r.author_display_name || "Member"}</b>{r.author_id === thread.author_id && <span className="fx-chip">Author</span>}<span>{timeAgo(r.created_at)}</span>{r.stance && <Stance type={r.stance} />}</div>
      <div className="fx-reply-b">
        {mode === "edit" ? <><Editor value={draft} onChange={setDraft} files={files} setFiles={setFiles} rows={4} autoFocus placeholder="Edit your reply" onSubmit={saveEdit} /><div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 8 }}><button type="button" className="fx-act" onClick={() => setMode(null)}>Cancel</button><button type="button" className="fx-btn fx-btn-main fx-btn-sm" onClick={saveEdit} disabled={busy || !draft.trim()}>{busy ? "Saving…" : "Save changes"}</button></div></>
          : <><Markdown text={r.body} /><Media items={r.media_urls} />
            <div className="fx-acts">
              <VoteButtons x={r} onVote={onVote} />
              <button type="button" className="fx-act" onClick={() => (me ? setMode(mode === "reply" ? null : "reply") : login())}><Icon name="message" />Reply</button>
              {mine && <><span className="fx-sp" />{mode === "del" ? <><button type="button" className="fx-btn fx-btn-red fx-btn-sm" onClick={del} disabled={busy}>Delete reply</button><button type="button" className="fx-act" onClick={() => setMode(null)}>Keep</button></>
                : <><button type="button" className="fx-act" aria-label="Edit reply" onClick={() => { setDraft(r.body); setFiles(r.media_urls || []); setMode("edit"); }}><Icon name="edit" size={14} /></button><button type="button" className="fx-act" aria-label="Delete reply" onClick={() => setMode("del")}><Icon name="trash" size={14} /></button></>}</>}
            </div></>}
        {mode === "reply" && <div style={{ margin: "8px 0 4px" }}><ReplyBox thread={thread} parent={r} people={people} onCancel={() => setMode(null)} onPosted={x => { setMode(null); onPosted(x); }} /></div>}
      </div>
      {r.children.length > 0 && <div className="fx-kids">{r.children.map(c => <Reply key={c.id} r={c} thread={thread} people={people} onVote={onVote} onPosted={onPosted} onChange={onChange} onRemove={onRemove} />)}</div>}
    </div>
  );
});

function Contents({ items }) {
  const [on, setOn] = useState(items[0]?.id), ids = items.map(i => i.id).join("|");
  useEffect(() => {
    const io = new IntersectionObserver(es => { const h = es.filter(e => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0]; if (h) setOn(h.target.id); }, { rootMargin: "-10% 0px -65% 0px" });
    ids.split("|").forEach(id => { const el = document.getElementById(id); if (el) io.observe(el); });
    return () => io.disconnect();
  }, [ids]);
  return <nav aria-label="In this thesis"><h3>In this thesis</h3><div className="fx-toc">{items.map(i => <button key={i.id} type="button" className={on === i.id ? "on" : ""} onClick={() => scrollToId(i.id)}>{i.text}</button>)}</div></nav>;
}

function ThreadPage({ id, seed, toDiscussion, bridge, pulseRows, onBack, onSave, onShare }) {
  const { me, login, toast, open, openStock } = useForum(), uid = me?.id || null;
  const [t, setT] = useState(seed || null), [replies, setReplies] = useState(null), [alive, setAlive] = useState(null), [err, setErr] = useState("");
  const [sort, setSort] = useState("top"), [editing, setEditing] = useState(false), [asking, setAsking] = useState(false), [stance, setStance] = useState(null);
  const box = useRef(null), pending = useRef(new Set()), jumped = useRef(false);

  const pull = useCallback(async force => {
    try {
      const r = await loadThread(id, uid, force);
      if (!r) { setErr("This thesis was deleted, or the link is wrong."); return; }
      setErr(""); setT(r.thread); setReplies(r.replies); setAlive(r.living);
    } catch (e) { setErr(e.message); }
  }, [id, uid]);
  useEffect(() => { pull(); }, [pull]);
  useEffect(() => { if (toDiscussion && replies && !jumped.current) { jumped.current = true; requestAnimationFrame(() => scrollToId("discussion")); } }, [toDiscussion, replies]);

  // Live updates touch only the row that changed: no refetch, no flash.
  const upsert = useCallback(row => setReplies(rs => { const l = rs || []; return l.some(r => r.id === row.id) ? l.map(r => (r.id === row.id ? { ...r, ...row } : r)) : [...l, { my_vote: 0, ...row }]; }), []);
  const dropReply = useCallback(rid => setReplies(rs => (rs || []).filter(r => r.id !== rid)), []);
  const editReply = useCallback((rid, p) => setReplies(rs => rs.map(r => (r.id === rid ? { ...r, ...p } : r))), []);
  useEffect(() => {
    const ch = supabase.channel(`forum:thread:${id}`)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "forum_threads", filter: `id=eq.${id}` }, p => setT(x => (x ? { ...x, ...pickLive(p.new) } : x)))
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "forum_replies", filter: `thread_id=eq.${id}` }, p => upsert(p.new))
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "forum_replies", filter: `thread_id=eq.${id}` }, p => upsert(p.new))
      .on("postgres_changes", { event: "DELETE", schema: "public", table: "forum_replies" }, p => p.old?.id && dropReply(p.old.id))
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [id, upsert, dropReply]);
  // Keep the cache and the feed row in step with what the reader sees here.
  useEffect(() => {
    if (!t?.full || !replies) return;
    threadCache.set(id, { promise: Promise.resolve({ thread: t, replies, living: alive || { checks: [], events: [] } }), ts: Date.now(), userId: uid });
    bridge.patch?.(id, x => ({ ...x, ...pickLive(t), my_vote: t.my_vote, is_saved: t.is_saved, reply_count: replies.length, ...(alive?.checks.length ? { checks: { n: alive.checks.length, broken: alive.checks.filter(c => c.status === "broken").length } } : {}) }));
  }, [t, replies, alive, id, uid, bridge]);

  const vote = async v => {
    if (!me) return login();
    if (pending.current.has("t")) return;
    const before = t, next = t.my_vote === v ? 0 : v; pending.current.add("t"); setT(applyVote(t, next));
    if (next && upgraded === true && ["Bullish", "Bearish"].includes(t.thesis_type)) setStance((next === 1) === (t.thesis_type === "Bullish") ? "Bullish" : "Bearish");
    try { await saveVote(uid, "thread", id, next); } catch (e) { setT(x => applyVote(x, before.my_vote || 0)); toast(e.message, "error"); } finally { pending.current.delete("t"); }
  };
  const voteReply = useCallback(async (r, v) => {
    if (!uid) return login();
    if (pending.current.has(r.id)) return;
    const prev = r.my_vote || 0, next = prev === v ? 0 : v, put = n => setReplies(rs => rs.map(x => (x.id === r.id ? applyVote(x, n) : x)));
    pending.current.add(r.id); put(next);
    try { await saveVote(uid, "reply", r.id, next); } catch (e) { put(prev); toast(e.message, "error"); } finally { pending.current.delete(r.id); }
  }, [uid, login, toast]);
  const save = async () => { const on = !t.is_saved; if (!me) return login(); setT(x => ({ ...x, is_saved: on })); if (!(await onSave(t, true))) setT(x => ({ ...x, is_saved: !on })); };
  const remove = async () => { try { await write(`forum_threads?id=eq.${id}`, "DELETE"); bridge.remove(id); bridge.refreshPulse(); threadCache.delete(id); toast("Thesis deleted"); onBack(); } catch (e) { toast(e.message, "error"); setAsking(false); } };
  const replied = useCallback(r => { upsert(r); toast("Reply posted"); }, [upsert, toast]);

  const people = useMemo(() => [...new Set([t?.author_display_name, ...(replies || []).map(r => r.author_display_name)])].filter(n => n && n !== me?.name), [replies, t?.author_display_name, me?.name]);
  const tree = useMemo(() => {
    const m = new Map((replies || []).map(r => [r.id, { ...r, children: [] }])), roots = [];
    m.forEach(r => (m.get(r.parent_reply_id) || { children: roots }).children.push(r));
    const time = r => new Date(r.created_at).getTime(), score = r => (r.upvotes || 0) - (r.downvotes || 0);
    return roots.sort(sort === "newest" ? (a, b) => time(b) - time(a) : sort === "oldest" ? (a, b) => time(a) - time(b) : (a, b) => score(b) - score(a) || time(a) - time(b));
  }, [replies, sort]);

  const back = <div className="fx-back"><button type="button" className="fx-act" style={{ marginLeft: -10 }} onClick={onBack}><Icon name="back" size={14} />All theses</button></div>;
  if (!t) return <div className="fx-wrap">{back}{err ? <div className="fx-empty" role="alert"><h3>Couldn't open this thesis</h3><p>{err}</p><button type="button" className="fx-btn fx-btn-main" onClick={() => pull(true)}>Try again</button></div> : <div className="fx-art" aria-hidden="true"><div className="fx-sk" style={{ width: 120, height: 18 }} /><div className="fx-sk" style={{ width: "85%", height: 38, margin: "18px 0" }} /><div className="fx-sk" style={{ width: "100%", height: 220 }} /></div>}</div>;

  const body = bodyAfterTitle(t), ready = t.full, n = replies ? replies.length : t.reply_count || 0;
  const mins = Math.round([t.body, t.bull_case, t.bear_case, t.risks].join(" ").split(/\s+/).length / 210);
  const cases = ready && (t.bull_case || t.bear_case || t.risks), up = t.upvotes || 0, dn = t.downvotes || 0;
  const toc = [...(alive?.checks.length ? [{ id: "living", text: "Does it still hold?" }] : []), ...headingsOf(body), ...(cases ? [{ id: "cases", text: "Bull case, bear case, risks" }] : []), { id: "verdict", text: "Agree or disagree" }, { id: "discussion", text: n ? `Discussion (${n})` : "Discussion" }];
  const next = (pulseRows || []).filter(x => x.id !== id).sort((a, b) => (b.ticker && b.ticker === t.ticker) - (a.ticker && a.ticker === t.ticker) || (b.reply_count || 0) - (a.reply_count || 0)).slice(0, 4);
  return (
    <div className="fx-wrap">
      <div className="fx-back">
        <button type="button" className="fx-act" style={{ marginLeft: -10 }} onClick={onBack}><Icon name="back" size={14} />All theses</button><span style={{ marginLeft: "auto" }} />
        <button type="button" className={`fx-act${t.is_saved ? " on" : ""}`} aria-pressed={!!t.is_saved} aria-label={t.is_saved ? "Remove from saved" : "Save"} onClick={save}><Icon name="bookmark" fill={t.is_saved} /><span className="fx-hide-s">{t.is_saved ? "Saved" : "Save"}</span></button>
        <button type="button" className="fx-act" aria-label="Share" onClick={() => onShare(t)}><Icon name="share" /><span className="fx-hide-s">Share</span></button>
        {me && t.author_id === me.id && (asking ? <><button type="button" className="fx-btn fx-btn-red fx-btn-sm" onClick={remove}>Delete thesis</button><button type="button" className="fx-act" onClick={() => setAsking(false)}>Keep</button></>
          : <><button type="button" className="fx-act" disabled={!ready} aria-label="Edit" onClick={() => setEditing(true)}><Icon name="edit" size={14} /><span className="fx-hide-s">Edit</span></button><button type="button" className="fx-act" aria-label="Delete" onClick={() => setAsking(true)}><Icon name="trash" size={14} /></button></>)}
      </div>
      <div className="fx-cols thread">
        <div className="fx-left"><Contents items={toc} /></div>
        <main style={{ minWidth: 0 }}>
          <article className="fx-art">
            <header>
              <div className="fx-meta">{t.ticker ? (openStock ? <button type="button" className="fx-tk fx-num" onClick={() => openStock(t.ticker)}>{t.ticker}</button> : <span className="fx-tk fx-num">{t.ticker}</span>) : <span className="fx-tk">Market</span>}{t.ticker && <DayMove ticker={t.ticker} />}<Stance type={t.thesis_type} /></div>
              <h1>{t.title}</h1>
              <div className="fx-by" style={{ fontSize: 14, margin: 0 }}><Avatar name={t.author_display_name} size={36} /><div><b style={{ display: "block", lineHeight: 1.3 }}>{t.author_display_name || "Member"}</b><span>{timeAgo(t.created_at)}{ready && mins > 1 ? `, ${mins} min read` : ""}</span></div>{(t.tags || []).filter(x => x !== OWNS_TAG).map(x => <span key={x} className="fx-chip">{x}</span>)}{(t.tags || []).includes(OWNS_TAG) && <span className="fx-chip">Owns it</span>}</div>
            </header>
            <PriceTrack t={t} />
            {alive && ready && <LivingPanel t={t} data={alive} onChange={(d, patch) => { setAlive(d); if (patch) setT(x => ({ ...x, ...patch })); }} />}
            {body && <Markdown text={body} article />}
            {!ready && !err && <div className="fx-sk" style={{ height: 160, marginTop: 16 }} aria-hidden="true" />}
            {!ready && err && <p className="fx-err" role="alert" style={{ padding: "16px 0" }}>{err} <button type="button" className="fx-link" onClick={() => pull(true)}>Try again</button></p>}
            <Media items={t.media_urls} />
            {cases && <section id="cases" className={`fx-two${t.bull_case && t.bear_case ? "" : " one"}`}>
              {t.bull_case && <div className="bull"><h2 className="fx-up">If it works</h2><Markdown text={t.bull_case} /></div>}
              {t.bear_case && <div className="bear"><h2 className="fx-down">If it doesn't</h2><Markdown text={t.bear_case} /></div>}
              {t.risks && <div className="risk"><h2 className="fx-risk">Risks to watch</h2><Markdown text={t.risks} /></div>}
            </section>}
            <section className="fx-verdict" id="verdict">
              <h2>{t.my_vote ? "What decided it for you?" : "Do you agree?"}</h2>
              <p>{t.my_vote ? <>One line of reasoning helps more than a vote. <button type="button" className="fx-link" onClick={() => { scrollToId("discussion"); box.current?.focus({ preventScroll: true }); }}>Say why</button></> : "Vote to see where other members stand."}</p>
              <div className="fx-verdict-b">
                <button type="button" className={`fx-btn fx-btn-bull${t.my_vote === 1 ? " on" : ""}`} aria-pressed={t.my_vote === 1} onClick={() => vote(1)}><Icon name="agree" />Agree</button>
                <button type="button" className={`fx-btn fx-btn-bear${t.my_vote === -1 ? " on" : ""}`} aria-pressed={t.my_vote === -1} onClick={() => vote(-1)}><Icon name="disagree" />Disagree</button>
              </div>
              {(t.my_vote || (me && me.id === t.author_id)) && up + dn > 0 ? <><div className="fx-beam">{up > 0 && <i style={{ flexGrow: up, background: "var(--green)" }} />}{dn > 0 && <i style={{ flexGrow: dn, background: "var(--red)" }} />}</div><div className="fx-verdict-k"><span className="fx-up">{up} agree</span><span className="fx-down">{dn} disagree</span></div></> : null}
            </section>
          </article>
          <section className="fx-disc" id="discussion">
            <div className="fx-disc-h"><h2>{n ? plural(n, "reply", "replies") : "Discussion"}</h2>{n > 1 && <Seg label="Sort replies" value={sort} options={[["top", "Best"], ["newest", "Newest"], ["oldest", "Oldest"]]} onChange={setSort} />}</div>
            {me ? <ReplyBox thread={t} people={people} inputRef={box} stance={stance} setStance={setStance} onPosted={replied} /> : <div className="fx-verdict" style={{ margin: 0, display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap" }}><p style={{ margin: 0 }}>Log in to reply, vote and save theses.</p><button type="button" className="fx-btn fx-btn-main" style={{ marginLeft: "auto" }} onClick={login}>Log in</button></div>}
            {!replies && !err ? <div style={{ paddingTop: 24 }} aria-hidden="true"><div className="fx-sk" style={{ height: 14, width: 160 }} /><div className="fx-sk" style={{ height: 48, marginTop: 10 }} /></div> : tree.map(r => <Reply key={r.id} r={r} thread={t} people={people} onVote={voteReply} onPosted={replied} onChange={editReply} onRemove={dropReply} />)}
            {replies && !n && <p className="fx-soft" style={{ paddingTop: 18 }}>No replies yet. The first one sets the tone.</p>}
          </section>
          {next.length > 0 && <section className="fx-more"><h2>Keep reading</h2>{next.map(x => <button key={x.id} type="button" onPointerEnter={() => open.warm(x.id)} onClick={() => open(x.id, x)}><span className="fx-num" style={{ fontWeight: 600 }}>{x.ticker || "Market"}</span><strong>{x.title}</strong><span className="fx-soft">{x.reply_count ? plural(x.reply_count, "reply", "replies") : "No replies"}</span></button>)}</section>}
        </main>
        <aside className="fx-rail"><div className="fx-toc-box"><Contents items={toc} /></div>{next.length > 0 && <div className="fx-next"><h3>Keep reading</h3>{next.map(x => <button key={x.id} type="button" onPointerEnter={() => open.warm(x.id)} onClick={() => open(x.id, x)}><span style={{ fontWeight: 600 }}>{x.ticker || "Market"}</span><strong>{x.title}</strong><span className="fx-soft">{x.reply_count ? plural(x.reply_count, "reply", "replies") : "No replies"}</span></button>)}</div>}<p className="fx-note">This is a member's own opinion, not investment advice.</p></aside>
      </div>
      {editing && <ThesisSheet edit={t} locked={!!alive?.checks.length} onClose={() => setEditing(false)} onDone={p => { setT(x => ({ ...x, ...p })); setEditing(false); bridge.refreshPulse(); toast("Changes saved"); }} />}
    </div>
  );
}

// ─── 12. Root ────────────────────────────────────────────────────────────────
const PARAM = "thesis";
const readParam = () => { try { return new URLSearchParams(window.location.search).get(PARAM); } catch { return null; } };
const urlFor = id => { const u = new URL(window.location.href); if (id) u.searchParams.set(PARAM, id); else u.searchParams.delete(PARAM); return u; };

// The forum always scrolls inside its own box. CSS caps the box at the screen height, so it can
// scroll in any app shell; this trims it to the space really visible below the app header, and
// keeps it right when the shell changes size, appears later or animates in.
function useFit(ref) {
  useLayoutEffect(() => {
    const el = ref.current; let raf = 0;
    const fit = () => {
      const top = el.getBoundingClientRect().top;
      if (!el.offsetParent && !el.getClientRects().length) return; // hidden for now
      let bottom = window.innerHeight;
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        const box = p.getBoundingClientRect();
        if (getComputedStyle(p).overflowY !== "visible" && box.height > 200) bottom = Math.min(bottom, box.bottom);
      }
      const h = `${Math.max(320, Math.floor(bottom - Math.max(top, 0)))}px`;
      if (el.style.maxHeight !== h) { el.style.maxHeight = h; el.style.height = h; }
    };
    const soon = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(fit); };
    fit();
    const ro = new ResizeObserver(soon);
    for (let p = el; p; p = p.parentElement) ro.observe(p);
    const ev = ["resize", "transitionend", "animationend", "load"], late = [100, 400, 1200, 3000].map(ms => setTimeout(fit, ms));
    ev.forEach(e => window.addEventListener(e, soon));
    return () => { ro.disconnect(); cancelAnimationFrame(raf); late.forEach(clearTimeout); ev.forEach(e => window.removeEventListener(e, soon)); };
  }, [ref]);
}

export default function ForumModule({ T, session, getToken, onTickerClick, onLoginRequired }) {
  auth.getToken = getToken || (async () => session?.access_token ?? null);
  // Supabase hands over a new session object on every refresh; identity is what matters here.
  const uid = session?.user?.id || null, name = session?.user?.user_metadata?.full_name || session?.user?.email?.split("@")[0] || "Member";
  const me = useMemo(() => (uid ? { id: uid, name } : null), [uid, name]);
  const cb = useRef({}); cb.current = { onTickerClick, onLoginRequired };

  const [toasts, setToasts] = useState([]);
  const toast = useCallback((message, type) => { const id = Math.random(); setToasts(t => [...t.slice(-2), { id, message, type }]); setTimeout(() => setToasts(t => t.filter(x => x.id !== id)), 3500); }, []);
  const login = useCallback(() => (cb.current.onLoginRequired ? cb.current.onLoginRequired() : toast("Log in to continue", "error")), [toast]);

  const [page, setPage] = useState(() => { const id = readParam(); return id ? { id } : null; });
  const [sheet, setSheet] = useState(null);
  const root = useRef(null), feedY = useRef(0), pageRef = useRef(page); pageRef.current = page;

  // Each thesis has its own link, and the browser's back button returns to the same spot in the feed.
  const open = useMemo(() => {
    const fn = (id, seed, toDiscussion) => {
      if (!pageRef.current) feedY.current = root.current?.scrollTop || 0;
      window.history.pushState({ ...window.history.state, fxDepth: (window.history.state?.fxDepth || 0) + 1 }, "", urlFor(id));
      setPage({ id: String(id), seed, toDiscussion });
    };
    fn.warm = id => { loadThread(id, uid).catch(() => {}); };
    return fn;
  }, [uid]);
  const back = useCallback(() => {
    const depth = window.history.state?.fxDepth || 0;
    if (depth) window.history.go(-depth); // popstate below closes the page
    else { window.history.replaceState(window.history.state, "", urlFor(null)); setPage(null); }
  }, []);
  useEffect(() => { const h = () => { const id = readParam(); setPage(p => (id ? (p?.id === id ? p : { id }) : null)); }; window.addEventListener("popstate", h); return () => window.removeEventListener("popstate", h); }, []);
  useFit(root);
  useLayoutEffect(() => { root.current.scrollTop = page ? 0 : feedY.current; }, [page?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const [pulse, setPulse] = useState(() => local.get(PULSE_KEY)?.rows || null), [pulseReady, setPulseReady] = useState(!!pulse);
  const refreshPulse = useCallback(() => fetchPulse().then(rows => { setPulse(rows || []); local.set(PULSE_KEY, { rows, ts: Date.now() }); }).catch(() => {}).finally(() => setPulseReady(true)), []);
  useEffect(() => { refreshPulse(); }, [refreshPulse]);

  const bridge = useRef({}).current; bridge.toast = toast; bridge.login = login; bridge.refreshPulse = refreshPulse;
  const busy = useRef(new Set());
  const onVote = useCallback(async (t, v) => {
    if (!uid) return login();
    if (busy.current.has(t.id)) return;
    const prev = t.my_vote || 0, next = prev === v ? 0 : v; busy.current.add(t.id); threadCache.delete(t.id);
    bridge.patch(t.id, x => applyVote(x, next));
    try { await saveVote(uid, "thread", t.id, next); } catch (e) { bridge.patch(t.id, x => applyVote(x, prev)); toast(e.message, "error"); } finally { busy.current.delete(t.id); }
  }, [uid, login, toast, bridge]);
  const onSave = useCallback(async t => {
    if (!uid) { login(); return false; }
    const on = !t.is_saved, put = v => bridge.patch(t.id, x => ({ ...x, is_saved: v })); threadCache.delete(t.id); put(on);
    try { await saveBookmark(uid, t.id, on); toast(on ? "Saved" : "Removed from saved"); return true; } catch (e) { put(!on); toast(e.message, "error"); return false; }
  }, [uid, login, toast, bridge]);
  const onShare = useCallback(async t => {
    const url = urlFor(t.id).href;
    try { if (navigator.share && matchMedia("(pointer:coarse)").matches) await navigator.share({ title: t.title, url }); else { await navigator.clipboard.writeText(url); toast("Link copied"); } }
    catch (e) { if (e.name !== "AbortError") toast("Couldn't copy the link. Copy it from the address bar instead.", "error"); }
  }, [toast]);
  const compose = useCallback(seed => (uid ? setSheet({ seed }) : login()), [uid, login]);

  const hasStock = !!onTickerClick;
  const ctx = useMemo(() => ({ me, login, toast, open, openStock: hasStock ? t => cb.current.onTickerClick(t) : null }), [me, login, toast, open, hasStock]);
  const vars = useMemo(() => themeVars(T), [T]);
  return (
    <ForumCtx.Provider value={ctx}>
      <style>{CSS}</style>
      <div className="fx" style={vars} ref={root}>
        <Feed key={uid || "guest"} hidden={!!page} bridge={bridge} pulseRows={pulse} pulseReady={pulseReady} refreshPulse={refreshPulse} onCompose={compose} onVote={onVote} onSave={onSave} onShare={onShare} />
        {page && <ThreadPage key={`${page.id}-${uid || ""}`} id={page.id} seed={page.seed} toDiscussion={page.toDiscussion} bridge={bridge} pulseRows={pulse} onBack={back} onSave={onSave} onShare={onShare} />}
        {sheet && me && <ThesisSheet seed={sheet.seed} onClose={() => setSheet(null)} onDone={(t, warn) => { setSheet(null); local.del(DRAFT_QUICK); bridge.add?.(t); refreshPulse(); open(t.id, t); toast(warn || "Thesis published", warn ? "error" : undefined); }} />}
        <div className="fx-toasts" role="status">{toasts.map(t => <div key={t.id} className="fx-toast"><Icon name={t.type === "error" ? "alert" : "check"} size={14} />{t.message}</div>)}</div>
      </div>
    </ForumCtx.Provider>
  );
}
