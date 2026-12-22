/*
===============================================================
  ForumModule.jsx — TradeEdge Investor Community (v3)
  Visual redesign pass: premium financial-terminal aesthetic
  (Apple × Linear × Notion × Bloomberg × Stripe). Sidebars,
  sentiment, structured thesis format, author credibility,
  gamification — all business logic and data flow otherwise
  unchanged. All sub-components inline. Supabase realtime enabled.
===============================================================
*/

import {
  useState, useEffect, useCallback, useMemo, useRef, memo, useContext, createContext, startTransition
} from "react";
import { createClient } from "@supabase/supabase-js";
import { QuoteContext } from "./QuoteContext";

// ─── Supabase ────────────────────────────────────────────────────────────────
const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || "https://munqjcjvzgqyxzlmuyjj.supabase.co";
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im11bnFqY2p2emdxeXh6bG11eWpqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzE3MDc5NzEsImV4cCI6MjA4NzI4Mzk3MX0.9nHH5bTsL-RRwMMPoxTBFz3896BlhBBhUPGh0xP3U4Q";
// ForumModule.jsx
const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
    },
});

// ─── Contexts ────────────────────────────────────────────────────────────────
const TokenContext = createContext(() => Promise.resolve(null));
const useToken = () => useContext(TokenContext);

// ─── Constants ───────────────────────────────────────────────────────────────
const PAGE_SIZE = 20;
const REPLY_PAGE_SIZE = 30;

// Restrained, single-family palette — every hue is a muted, deep tone (no
// pastel/candy saturation) so the feed reads as one coherent instrument
// rather than a sticker sheet. Bull/bear stay on the green/rose axis used
// everywhere else in the app (T.green / T.red); every other category sits
// on a shared slate-navy axis so multiple tags on one card don't compete.
const THESIS_TYPES = ["Bullish", "Bearish", "Neutral", "Technical", "Macro", "Risk"];

const LEVEL_META = {
  Beginner:    { color: "#64748b" },
  Contributor: { color: "#3255a4" },
  Analyst:     { color: "#5b4b9e" },
  Researcher:  { color: "#a16207" },
  Veteran:     { color: "#9f1d3c" },
  "Top 1%":    { color: "#0f7a52" },
};

const TAG_META = {
  Bullish:     { color: "#0f7a52", bg: "rgba(15,122,82,0.08)" },
  Bearish:     { color: "#b3123a", bg: "rgba(179,18,58,0.07)" },
  Neutral:     { color: "#5b6472", bg: "rgba(91,100,114,0.08)" },
  Technical:   { color: "#33507a", bg: "rgba(51,80,122,0.08)" },
  Macro:       { color: "#5b4b9e", bg: "rgba(91,75,158,0.08)" },
  Risk:        { color: "#a16207", bg: "rgba(161,98,7,0.08)" },
  Fundamental: { color: "#0f7a52", bg: "rgba(15,122,82,0.08)" },
  News:        { color: "#5b6472", bg: "rgba(91,100,114,0.08)" },
  Question:    { color: "#5b6472", bg: "rgba(91,100,114,0.08)" },
  Idea:        { color: "#33507a", bg: "rgba(51,80,122,0.08)" },
};

// Maps each thesis type to a glyph key in <Icon/> — gives the category rail
// and badges an at-a-glance shape, not just a color, so the feed stays
// scannable for colorblind users and reads fine in grayscale screenshots.
const THESIS_ICON = {
  Bullish: "trendUp", Bearish: "trendDown", Neutral: "dash",
  Technical: "pulse", Macro: "globe", Risk: "alert",
};

// ─── Utilities ───────────────────────────────────────────────────────────────
function withAlpha(color, alpha) {
  if (!color || typeof color !== "string") return `rgba(15,23,42,${alpha})`;
  if (color.startsWith("rgba")) return color.replace(/rgba\(([^,]+),([^,]+),([^,]+),[^)]+\)/, `rgba($1,$2,$3,${alpha})`);
  if (color.startsWith("rgb(")) return color.replace("rgb(", "rgba(").replace(")", `, ${alpha})`);
  // Handle hex colors (#rrggbb or #rgb)
  if (color.startsWith("#")) {
    let hex = color.slice(1);
    if (hex.length === 3) hex = hex.split("").map(c => c + c).join("");
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    if (!isNaN(r) && !isNaN(g) && !isNaN(b)) return `rgba(${r},${g},${b},${alpha})`;
  }
  return color;
}

function useViewport() {
  const [width, setWidth] = useState(typeof window !== "undefined" ? window.innerWidth : 1200);
  useEffect(() => {
    const h = () => setWidth(window.innerWidth);
    window.addEventListener("resize", h);
    return () => window.removeEventListener("resize", h);
  }, []);
  return { width, isMobile: width < 768, isTablet: width >= 768 && width < 1100, isDesktop: width >= 1100 };
}

function useToast() {
  const [toasts, setToasts] = useState([]);
  const addToast = useCallback((message, type = "success") => {
    const id = Date.now() + Math.random();
    setToasts(t => [...t, { id, message, type }]);
    setTimeout(() => setToasts(t => t.filter(x => x.id !== id)), 3200);
  }, []);
  return { toasts, addToast };
}

// ─── Design System Tokens ──────────────────────────────────────────────────
// Shared radius / motion / elevation scale so every surface in the module
// (cards, modals, chips, inputs) reads as one coherent system rather than
// per-component guesswork. Elevation reuses T.shadow (already tuned per
// light/dark theme by the host app) at increasing blur so panels feel
// layered without introducing a competing shadow color.
const R = { xs: 6, sm: 8, md: 10, lg: 14, xl: 18, xxl: 24, pill: 999 };
const EASE = "cubic-bezier(0.16, 1, 0.3, 1)";
const MOTION = { fast: `150ms ${EASE}`, base: `200ms ${EASE}`, slow: `260ms ${EASE}` };
function isDarkT(T) {
  const h = String(T?.bg || "#fff").replace("#", "");
  if (h.length < 6) return false;
  const [r, g, b] = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16));
  return (r * 299 + g * 587 + b * 114) / 1000 < 110;
}
const onAccent = T => (isDarkT(T) ? T.bg : "#fff");
const primaryBtn = T => ({ background: T.accent, color: onAccent(T), boxShadow: `0 6px 16px ${withAlpha(T.accent, isDarkT(T) ? 0.25 : 0.22)}` });
function elevate(T, level = 1) {
  if (level === 3) return `0 20px 48px ${T.shadow}, 0 2px 6px ${T.shadow}`;
  if (level === 2) return `0 8px 24px ${T.shadow}`;
  return `0 1px 3px ${T.shadow}`;
}
// Injected once at module root — focus rings, scrollbars, shared keyframes.
const GLOBAL_CSS = `
  .te-forum * { box-sizing: border-box; }
  .te-forum .te-hscroll { contain: inline-size; min-width: 0; max-width: 100%; scrollbar-width: none; }
  .te-forum .te-hscroll::-webkit-scrollbar { display: none; }
  .te-forum ::selection { background: rgba(96,165,250,0.28); }
  .te-forum button, .te-forum input, .te-forum textarea, .te-forum select { font-family: inherit; }
  .te-forum button:focus-visible, .te-forum input:focus-visible, .te-forum textarea:focus-visible, .te-forum select:focus-visible, .te-forum [tabindex]:focus-visible {
    outline: 2px solid var(--te-focus, #60a5fa); outline-offset: 2px; border-radius: 6px;
  }
  .te-forum ::-webkit-scrollbar { width: 9px; height: 9px; }
  .te-forum ::-webkit-scrollbar-track { background: transparent; }
  .te-forum ::-webkit-scrollbar-thumb { background: var(--te-scroll, rgba(148,163,184,0.35)); border-radius: 8px; border: 2px solid transparent; background-clip: content-box; }
  .te-forum ::-webkit-scrollbar-thumb:hover { background: var(--te-scroll-hover, rgba(148,163,184,0.55)); background-clip: content-box; }
  .te-fade-up { animation: teFadeUp 260ms cubic-bezier(0.16,1,0.3,1) both; }
  .te-fade-in { animation: teFadeIn 200ms ease both; }
  .te-scale-in { animation: teScaleIn 180ms cubic-bezier(0.16,1,0.3,1) both; }
  @keyframes teFadeUp { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: translateY(0); } }
  @keyframes teFadeIn { from { opacity: 0; } to { opacity: 1; } }
  @keyframes teScaleIn { from { opacity: 0; transform: scale(0.97) translateY(4px); } to { opacity: 1; transform: scale(1) translateY(0); } }
  @keyframes teShimmer { 0% { background-position: -400px 0; } 100% { background-position: 400px 0; } }
  @keyframes teSlideInBottom { from { opacity: 0; transform: translateY(14px) scale(0.98); } to { opacity: 1; transform: translateY(0) scale(1); } }
  @keyframes tePulseRing { 0% { box-shadow: 0 0 0 0 var(--te-pulse, rgba(96,165,250,0.35)); } 100% { box-shadow: 0 0 0 8px rgba(96,165,250,0); } }
  @media (prefers-reduced-motion: reduce) {
    .te-forum, .te-forum * { animation-duration: 0.001ms !important; transition-duration: 0.001ms !important; }
  }
`;

function timeAgo(dateStr) {
  const diff = Date.now() - new Date(dateStr).getTime();
  const m = Math.floor(diff / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d}d ago`;
  return new Date(dateStr).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "2-digit" });
}

function stripMarkdown(md) {
  if (!md) return "";
  return md.replace(/```[\s\S]*?```/g, "").replace(/`[^`]+`/g, "").replace(/^#+\s/gm, "").replace(/\*\*\*(.+?)\*\*\*/g, "$1").replace(/\*\*(.+?)\*\*/g, "$1").replace(/\*(.+?)\*/g, "$1").replace(/^[-*]\s/gm, "").replace(/^\d+\.\s/gm, "").replace(/^>\s/gm, "").replace(/\n+/g, " ").trim();
}

// ─── Markdown (block parser) ──────────────────────────────────────────────────
// Emits clean semantic HTML (p / ul / ol / h2 / blockquote …) styled by
// ARTICLE_CSS below. Quotes are escaped so link hrefs can't break out of the attribute.
const mdEsc = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const mdSlug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

function mdInline(raw) {
  return mdEsc(raw)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*\*(.+?)\*\*\*/g, "<strong><em>$1</em></strong>")
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*(?!\s)(.+?)\*(?!\*)/g, "$1<em>$2</em>")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
}

function extractHeadings(md) {
  return String(md || "").split("\n")
    .map(l => l.match(/^##\s+(.+)$/)).filter(Boolean)
    .map(m => ({ id: `h-${mdSlug(m[1])}`, text: m[1].replace(/\*+/g, "") }));
}

function renderMarkdown(md, { article = false } = {}) {
  if (!md) return "";
  const lines = String(md).replace(/\r/g, "").split("\n");
  const out = []; let para = []; let i = 0;
  const flush = () => { if (para.length) { out.push(`<p>${para.map(mdInline).join("<br/>")}</p>`); para = []; } };
  const LI = /^\s*([-*]|\d+\.)\s+(.+)$/;
  while (i < lines.length) {
    const line = lines[i];
    if (/^```/.test(line)) {
      flush(); const buf = []; i++;
      while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]);
      i++; out.push(`<pre><code>${mdEsc(buf.join("\n"))}</code></pre>`); continue;
    }
    const h = line.match(/^(#{1,3})\s+(.+)$/);
    if (h) { flush(); out.push(`<h${h[1].length} id="h-${mdSlug(h[2])}">${mdInline(h[2])}</h${h[1].length}>`); i++; continue; }
    if (/^---+\s*$/.test(line)) { flush(); out.push("<hr/>"); i++; continue; }
    if (/^>\s?/.test(line)) {
      flush(); const buf = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) buf.push(lines[i++].replace(/^>\s?/, ""));
      out.push(`<blockquote>${buf.map(mdInline).join("<br/>")}</blockquote>`); continue;
    }
    const li = line.match(LI);
    if (li) {
      flush(); const ordered = /\d/.test(li[1]); const items = [];
      while (i < lines.length) { const m = lines[i].match(LI); if (!m) break; items.push(m[2]); i++; }
      const tag = ordered ? "ol" : "ul";
      out.push(`<${tag}>${items.map(t => `<li>${mdInline(t)}</li>`).join("")}</${tag}>`); continue;
    }
    if (!line.trim()) { flush(); i++; continue; }
    para.push(line); i++;
  }
  flush();
  return `<div class="te-md ${article ? "te-md--article" : "te-md--compact"}">${out.join("")}</div>`;
}

// ─── Article typography ───────────────────────────────────────────────────────
// Colours come from CSS variables set on the module root (see ForumModule).
const SERIF = "'IBM Plex Sans', sans-serif"; // single app-wide family (was a serif)
const MONO = "'IBM Plex Mono', monospace";
const ARTICLE_CSS = `
  .te-forum input::placeholder, .te-forum textarea::placeholder { color: var(--md-muted); opacity: 0.8; }
  .te-md { color: var(--md-text); overflow-wrap: anywhere; }
  .te-md > :first-child { margin-top: 0 !important; }
  .te-md > :last-child { margin-bottom: 0 !important; }
  .te-md p { margin: 0 0 1em; }
  .te-md h1, .te-md h2, .te-md h3 { font-family: 'IBM Plex Sans', sans-serif; line-height: 1.3; letter-spacing: -0.012em; color: var(--md-text); }
  .te-md ul, .te-md ol { margin: 0 0 1.1em; padding-left: 1.3em; }
  .te-md li { margin: 0.4em 0; padding-left: 0.2em; }
  .te-md li::marker { color: var(--md-muted); }
  .te-md strong { font-weight: 700; }
  .te-md a { color: var(--md-accent); text-underline-offset: 3px; }
  .te-md hr { border: 0; border-top: 1px solid var(--md-border); margin: 1.6em 0; }
  .te-md blockquote { margin: 1.2em 0; padding: 0.1em 0 0.1em 1.1em; border-left: 3px solid var(--md-accent); color: var(--md-sub); font-style: italic; }
  .te-md code { font-family: 'IBM Plex Mono', monospace; font-size: 0.86em; background: var(--md-fill); padding: 0.15em 0.4em; border-radius: 5px; }
  .te-md pre { background: var(--md-fill); padding: 14px 16px; border-radius: 10px; overflow-x: auto; margin: 1.2em 0; }
  .te-md pre code { background: none; padding: 0; }

  .te-md--article { font-family: 'IBM Plex Sans', sans-serif; font-size: 16.5px; line-height: 1.78; color: var(--md-text); }

  .te-md--article h2 { font-size: 1.2em; font-weight: 650; margin: 2em 0 0.6em; padding-top: 1.1em; border-top: 1px solid var(--md-border); scroll-margin-top: 24px; }
  .te-md--article > h2:first-child { border-top: 0; padding-top: 0; }
  .te-md--article h3 { font-size: 1.05em; font-weight: 700; margin: 1.5em 0 0.4em; }

  .te-md--compact { font-family: inherit; font-size: 14.5px; line-height: 1.7; }
  .te-md--compact h1, .te-md--compact h2, .te-md--compact h3 { font-size: 1.05em; font-weight: 700; margin: 1.1em 0 0.3em; }
  .te-md--compact p { margin: 0 0 0.7em; }
  .te-md--compact ul, .te-md--compact ol { margin-bottom: 0.7em; }
  .te-md--compact li { margin: 0.25em 0; }
`;

// ─── Forum Cache (stale-while-revalidate) ─────────────────────────────────────
const FORUM_CACHE_KEY = "te_forum_threads_v1";
const FORUM_CACHE_TTL = 5 * 60 * 1000; // 5 minutes — show stale, revalidate in background

function readForumCache(cacheKey) {
  try {
    const raw = localStorage.getItem(cacheKey);
    if (!raw) return null;
    const { ts, data } = JSON.parse(raw);
    return { data, stale: Date.now() - ts > FORUM_CACHE_TTL };
  } catch { return null; }
}

function writeForumCache(cacheKey, data) {
  try { localStorage.setItem(cacheKey, JSON.stringify({ ts: Date.now(), data })); } catch { /* quota exceeded, ignore */ }
}


function sbHeaders(token) {
  return { "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token || SUPABASE_ANON_KEY}` };
}

async function sbFetch(path, opts = {}, token) {
  const { headers: extraHeaders, ...restOpts } = opts;
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...restOpts,
    headers: { ...sbHeaders(token), ...(extraHeaders || {}) },
  });
  if (!r.ok) { const text = await r.text().catch(() => r.statusText); throw new Error(text || r.statusText); }
  const ct = r.headers.get("content-type") || "";
  if (ct.includes("application/json") && r.status !== 204) return r.json();
  return null;
}

async function fetchUserBookmarks(userId, token, threadIds = []) {
  if (!userId) return [];
  let qs = `forum_bookmarks?select=thread_id,created_at&user_id=eq.${userId}`;
  if (Array.isArray(threadIds) && threadIds.length > 0) {
    qs += `&thread_id=in.(${threadIds.join(",")})`;
  }
  const rows = await sbFetch(qs, {}, token).catch(() => []);
  return Array.isArray(rows) ? rows : [];
}

function applySavedFlags(threads, bookmarkRows = []) {
  const bookmarkMap = new Map((bookmarkRows || []).map(row => [row.thread_id, row.created_at || true]));
  return (threads || []).map(thread => ({
    ...thread,
    is_saved: bookmarkMap.has(thread.id),
    saved_at: bookmarkMap.get(thread.id) || thread.saved_at || null,
  }));
}

function sortSavedThreads(threads, sort) {
  const list = [...(threads || [])];
  if (sort === "top") {
    list.sort((a, b) => (b.upvotes || 0) - (a.upvotes || 0) || new Date(b.saved_at || b.created_at) - new Date(a.saved_at || a.created_at));
  } else if (sort === "discussed") {
    list.sort((a, b) => (b.reply_count || 0) - (a.reply_count || 0) || new Date(b.saved_at || b.created_at) - new Date(a.saved_at || a.created_at));
  } else {
    list.sort((a, b) => new Date(b.saved_at || b.created_at) - new Date(a.saved_at || a.created_at));
  }
  return list;
}

async function uploadToStorage(bucket, path, file, token, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${SUPABASE_URL}/storage/v1/object/${bucket}/${path}`);
    xhr.setRequestHeader("apikey", SUPABASE_ANON_KEY);
    xhr.setRequestHeader("Authorization", `Bearer ${token || SUPABASE_ANON_KEY}`);
    xhr.setRequestHeader("x-upsert", "true");
    if (onProgress) xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100)); };
    xhr.onload = () => { if (xhr.status >= 200 && xhr.status < 300) resolve(`${SUPABASE_URL}/storage/v1/object/public/${bucket}/${path}`); else reject(new Error(`Upload failed: ${xhr.statusText}`)); };
    xhr.onerror = () => reject(new Error("Network error during upload"));
    xhr.send(file);
  });
}

// ─── Base UI ──────────────────────────────────────────────────────────────────
function Avatar({ name, size = 32, T, url }) {
  const initials = (name || "?").split(/\s+/).map(w => w[0]).slice(0, 2).join("").toUpperCase();
  const palette = ["#2563eb", "#059669", "#7c3aed", "#db2777", "#d97706", "#0891b2", "#dc2626", "#0d9488"];
  const color = palette[(name || "").charCodeAt(0) % palette.length];
  if (url) return <img src={url} alt={name} style={{ width: size, height: size, borderRadius: "50%", objectFit: "cover", flexShrink: 0, border: `1px solid ${T ? withAlpha(T.text, 0.08) : "transparent"}` }} />;
  return (
    <div style={{ width: size, height: size, borderRadius: "50%", background: `linear-gradient(135deg, ${color}, ${color}cc)`, display: "flex", alignItems: "center", justifyContent: "center", color: "#fff", fontSize: size * 0.36, fontWeight: 700, letterSpacing: "-0.02em", flexShrink: 0, userSelect: "none", boxShadow: `0 0 0 1.5px ${withAlpha(color, 0.35)}` }}>
      {initials}
    </div>
  );
}

// ─── Icons ───────────────────────────────────────────────────────────────────
// Hand-drawn 16x16 stroke icons — no icon-library dependency. Replaces the
// emoji glyphs (📌 🎯 ⏳ 💬 👁 🔖) with a flat, monochrome set that reads as
// "terminal" rather than "forum" and inherits currentColor / T tokens cleanly.
const ICON_PATHS = {
  trendUp:   <><polyline points="2,12 6.5,7 9.5,10 14,4" /><polyline points="9.5,4 14,4 14,8.5" /></>,
  trendDown: <><polyline points="2,4 6.5,9 9.5,6 14,12" /><polyline points="9.5,12 14,12 14,7.5" /></>,
  dash:      <line x1="3" y1="8" x2="13" y2="8" />,
  pulse:     <polyline points="1,8 5,8 7,3 9,13 11,8 15,8" />,
  globe:     <><circle cx="8" cy="8" r="6.3" /><line x1="1.7" y1="8" x2="14.3" y2="8" /><path d="M8,1.7 C10.2,4 10.2,12 8,14.3 C5.8,12 5.8,4 8,1.7 Z" /></>,
  alert:     <><path d="M8,1.8 L14.7,13.4 L1.3,13.4 Z" /><line x1="8" y1="6.2" x2="8" y2="9.4" /><circle cx="8" cy="11.4" r="0.55" fill="currentColor" stroke="none" /></>,
  target:    <><circle cx="8" cy="8" r="6.2" /><circle cx="8" cy="8" r="3.1" /><circle cx="8" cy="8" r="0.6" fill="currentColor" stroke="none" /></>,
  clock:     <><circle cx="8" cy="8" r="6.2" /><polyline points="8,4.4 8,8 11,9.6" /></>,
  message:   <path d="M2,3 H14 V11 H6.5 L3.2,13.6 V11 H2 Z" />,
  eye:       <><path d="M1.3,8 C3,4.6 5.3,3 8,3 C10.7,3 13,4.6 14.7,8 C13,11.4 10.7,13 8,13 C5.3,13 3,11.4 1.3,8 Z" /><circle cx="8" cy="8" r="2.1" /></>,
  bookmark:  <path d="M4,2 H12 V14 L8,11.2 L4,14 Z" />,
  pin:       <><path d="M9.5,2 L14,6.5 L11,9.5 L11,13.6 L9.6,12.2 L6.2,15.6 L5.2,14.6 L8.6,11.2 L7.2,9.8 L3.2,9.8 L6.5,6.5 Z" /></>,
  chevronRight: <polyline points="6,3 11,8 6,13" />,
  chevronDown:  <polyline points="3,6 8,11 13,6" />,
  search:    <><circle cx="7" cy="7" r="4.6" /><line x1="10.3" y1="10.3" x2="14.2" y2="14.2" /></>,
  flame:     <path d="M8,1.3 C6.5,4 4.5,5 4.5,8 C4.5,10.5 6,12.6 8,12.6 C10,12.6 11.5,10.9 11.5,8.9 C11.5,7.6 10.9,7 10.4,6.4 C10.4,7.6 9.7,8.2 9.1,8.2 C9.6,6.9 9.2,5.4 8,4.1 C8.2,5.3 7.7,6 7.1,6.6 C6.4,7.3 6,7.9 6,8.9 C6,9.9 6.7,10.7 7.6,10.9 C6.9,10.3 6.7,9.6 6.9,8.9 C7.1,9.3 7.5,9.6 8,9.6 C8.7,9.6 9.2,9.1 9.2,8.4 C9.2,7.4 8,6.8 8,1.3 Z" />,
  bolt:      <polyline points="9,1.3 3.3,9 7.3,9 6.3,14.7 12.7,6.5 8.5,6.5" />,
  folder:    <path d="M1.7,3.7 H6 L7.5,5.5 H14.3 V12.3 H1.7 Z" />,
  image:     <><rect x="1.7" y="2.7" width="12.6" height="10.6" rx="1.6" /><circle cx="5.4" cy="6.3" r="1.15" /><path d="M2.3,11.8 L6.2,7.9 L8.6,10.3 L10.6,8.3 L13.7,11.4" /></>,
  video:     <><rect x="1.7" y="3.7" width="8.6" height="8.6" rx="1.4" /><path d="M10.3,6.4 L14.3,4.3 V11.7 L10.3,9.6 Z" /></>,
  doc:       <><path d="M4,1.7 H9.6 L12.3,4.4 V14.3 H4 Z" /><path d="M9.6,1.7 V4.4 H12.3" /><line x1="6" y1="8" x2="10.3" y2="8" /><line x1="6" y1="10.6" x2="10.3" y2="10.6" /></>,
  close:     <><line x1="4" y1="4" x2="12" y2="12" /><line x1="12" y1="4" x2="4" y2="12" /></>,
  check:     <polyline points="3.3,8.5 6.3,11.5 12.7,4.5" />,
  edit:      <><path d="M10.4,2.3 L13.7,5.6 L5.5,13.8 L1.9,14.1 L2.2,10.5 Z" /><line x1="9" y1="3.7" x2="12.3" y2="7" /></>,
  trash:     <><path d="M3,4.6 H13 M6.3,4.6 V2.9 H9.7 V4.6 M4.3,4.6 L4.9,13.1 H11.1 L11.7,4.6" /><line x1="8" y1="7" x2="8" y2="11" /></>,
  send:      <path d="M1.6,8 L14.4,1.7 L10.5,14.3 L7.7,9.1 Z M14.4,1.7 L7.7,9.1" />,
  bulb:      <><path d="M5.2,10.6 C4.1,9.7 3.4,8.4 3.4,6.9 C3.4,4.3 5.5,2.2 8,2.2 C10.5,2.2 12.6,4.3 12.6,6.9 C12.6,8.4 11.9,9.7 10.8,10.6 V12.4 H5.2 Z" /><line x1="5.6" y1="14" x2="10.4" y2="14" /></>,
  rocket:    <><path d="M8,1.7 C10.3,3 11.6,5.6 11.3,9.1 L8,11.3 L4.7,9.1 C4.4,5.6 5.7,3 8,1.7 Z" /><circle cx="8" cy="6.6" r="1.3" /><path d="M4.7,9.1 L2.9,10.4 L3.6,7.4 M11.3,9.1 L13.1,10.4 L12.4,7.4" /><path d="M6.2,11.6 L6.2,14 L8,12.7 L9.8,14 L9.8,11.6" /></>,
  inbox:     <><path d="M1.7,9 H5.3 L6.4,10.8 H9.6 L10.7,9 H14.3" /><path d="M1.7,9 L3.2,2.6 H12.8 L14.3,9 V13 H1.7 Z" /></>,
  reply:     <path d="M6.5,3.5 L2.3,7.7 L6.5,11.9 M2.3,7.7 H9.6 C12.1,7.7 13.7,9.6 13.7,12.1" />,
  plus:      <><line x1="8" y1="2.8" x2="8" y2="13.2" /><line x1="2.8" y1="8" x2="13.2" y2="8" /></>,
  paperclip: <path d="M11.3,4.6 L5.6,10.3 C4.6,11.3 4.6,12.9 5.6,13.9 C6.6,14.9 8.2,14.9 9.2,13.9 L14,9.1 C15.5,7.6 15.5,5.1 14,3.6 C12.5,2.1 10,2.1 8.5,3.6 L3.1,9 C1,11.1 1,14.4 3.1,16.4" />,
  more:      <><circle cx="4" cy="8" r="1.1" fill="currentColor" stroke="none" /><circle cx="8" cy="8" r="1.1" fill="currentColor" stroke="none" /><circle cx="12" cy="8" r="1.1" fill="currentColor" stroke="none" /></>,
  filter:    <path d="M2,3 H14 L9.6,8.3 V13 L6.4,11.4 V8.3 Z" />,
};
function Icon({ name, size = 13, color = "currentColor", strokeWidth = 1.7, filled = false }) {
  const body = ICON_PATHS[name];
  if (!body) return null;
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill={filled ? color : "none"} stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0, display: "block" }}>
      {body}
    </svg>
  );
}

function TickerBadge({ ticker, size = "sm", onTickerClick, T }) {
  const { quotes } = useContext(QuoteContext);
  const quote = quotes?.[ticker];
  const pct = quote?.pct ?? quote?.change_pct ?? null;
  const isPos = pct != null && pct >= 0;
  const isLg = size === "lg";
  return (
    <span
      onClick={onTickerClick && ticker ? (e) => { e.stopPropagation(); onTickerClick(ticker); } : undefined}
      style={{
        display: "inline-flex", alignItems: "center", gap: isLg ? 9 : 7,
        background: T.surface, border: `1px solid ${T.borderStrong}`,
        borderRadius: R.sm, padding: isLg ? "5px 12px" : "3px 9px",
        cursor: onTickerClick ? "pointer" : "default", flexShrink: 0,
        transition: `transform ${MOTION.fast}, opacity ${MOTION.fast}`,
      }}
      onMouseEnter={e => onTickerClick && Object.assign(e.currentTarget.style, { transform: "translateY(-1px)", opacity: 0.88 })}
      onMouseLeave={e => onTickerClick && Object.assign(e.currentTarget.style, { transform: "translateY(0)", opacity: 1 })}
    >
      <span style={{ fontSize: isLg ? 13 : 12, fontWeight: 700, color: T.text, fontFamily: MONO, letterSpacing: "0.02em" }}>{ticker}</span>
      {pct != null && (
        <span style={{ display: "inline-flex", alignItems: "center", gap: 2, fontSize: isLg ? 12 : 10.5, color: isPos ? T.green : T.red, fontWeight: 600, fontFamily: "'IBM Plex Mono', monospace" }}>
          {isPos ? "▲" : "▼"}{Math.abs(pct).toFixed(2)}%
        </span>
      )}
    </span>
  );
}

function LevelBadge({ level, T }) {
  const meta = LEVEL_META[level] || LEVEL_META.Beginner;
  return (
    <span style={{ fontSize: 11, fontWeight: 600, color: meta.color, background: withAlpha(meta.color, 0.1), padding: "2px 9px", borderRadius: R.pill }}>
      {level || "Beginner"}
    </span>
  );
}

// Sentence-case pill tinted by the thesis colour. The icon keeps it readable
// without colour (colour-blind friendly, grayscale-safe).
function ThesisTypeBadge({ type, T, compact = false }) {
  const meta = TAG_META[type];
  // Live theme tokens for the directional types; the deep palette is lifted in dark mode so chips stay legible.
  const dark = isDarkT(T);
  const color = type === "Bullish" ? T.green : type === "Bearish" ? T.red : type === "Risk" ? (T.amber || meta?.color)
    : dark ? ({ Technical: "#7aa2d6", Macro: "#a593e0", Neutral: T.subtext }[type] || T.accent) : (meta ? meta.color : T.accent);
  const iconName = THESIS_ICON[type];
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: compact ? 11.5 : 12, fontWeight: 600, color, padding: compact ? "3px 9px" : "4px 11px", borderRadius: R.pill, background: withAlpha(color, 0.09), letterSpacing: "0.005em" }}>
      {iconName && <Icon name={iconName} size={11} color={color} strokeWidth={2.2} />}
      {type}
    </span>
  );
}

function SentimentBar({ bullish = 0, bearish = 0, T }) {
  const total = bullish + bearish;
  if (total === 0) return null;
  const bullPct = Math.round((bullish / total) * 100);
  const bearPct = 100 - bullPct;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
      <span style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 11, fontWeight: 700, color: T.green, fontFamily: "'IBM Plex Mono', monospace" }}><Icon name="trendUp" size={10} color={T.green} strokeWidth={2.2} />{bullPct}%</span>
      <div style={{ flex: 1, height: 5, borderRadius: 4, overflow: "hidden", background: withAlpha(T.red, 0.18), minWidth: 60 }}>
        <div style={{ width: `${bullPct}%`, height: "100%", background: `linear-gradient(90deg, ${withAlpha(T.green,0.75)}, ${T.green})`, borderRadius: 4, transition: `width ${MOTION.slow}` }} />
      </div>
      <span style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 11, fontWeight: 700, color: T.red, fontFamily: "'IBM Plex Mono', monospace" }}>{bearPct}%<Icon name="trendDown" size={10} color={T.red} strokeWidth={2.2} /></span>
    </div>
  );
}

function VoteButton({ upvotes, downvotes, userVote, onVote, onLoginRequired, T, compact = false }) {
  const h = compact ? 28 : 34;
  const seg = (active, fill, color) => ({
    display: "flex", alignItems: "center", justifyContent: "center", gap: 5,
    height: h, minWidth: h, padding: compact ? "0 9px" : "0 13px", border: "none",
    background: active ? fill : "transparent", color: active ? color : T.subtext,
    cursor: "pointer", fontSize: compact ? 12 : 13, fontWeight: 600,
    transition: `background ${MOTION.fast}, color ${MOTION.fast}`,
  });
  const hoverIn = (active) => (e) => { if (!active) e.currentTarget.style.background = T.mutedFill; };
  const hoverOut = (active) => (e) => { if (!active) e.currentTarget.style.background = "transparent"; };
  return (
    <div style={{ display: "inline-flex", alignItems: "center", borderRadius: R.sm, overflow: "hidden", border: `1px solid ${T.border}`, background: T.surface }}>
      <button
        onClick={(e) => { e.stopPropagation(); onVote ? onVote(1) : onLoginRequired?.(); }}
        onMouseEnter={hoverIn(userVote === 1)} onMouseLeave={hoverOut(userVote === 1)}
        style={seg(userVote === 1, T.posFill, T.green)} aria-label="Upvote"
      >
        <Icon name="trendUp" size={12} strokeWidth={2.2} /> <span style={{ fontFamily: "'IBM Plex Mono', monospace" }}>{upvotes || 0}</span>
      </button>
      <div style={{ width: 1, background: T.border, alignSelf: "stretch" }} />
      <button
        onClick={(e) => { e.stopPropagation(); onVote ? onVote(-1) : onLoginRequired?.(); }}
        onMouseEnter={hoverIn(userVote === -1)} onMouseLeave={hoverOut(userVote === -1)}
        style={seg(userVote === -1, T.negFill, T.red)} aria-label="Downvote"
      >
        <Icon name="trendDown" size={12} strokeWidth={2.2} />
      </button>
    </div>
  );
}

function BookmarkButton({ isSaved, onToggle, onLoginRequired, T, compact = false }) {
  const h = compact ? 28 : 34;
  return (
    <button
      onClick={(e) => { e.stopPropagation(); onToggle ? onToggle() : onLoginRequired?.(); }}
      title={isSaved ? "Saved" : "Save"} aria-label={isSaved ? "Remove from saved" : "Save thesis"}
      onMouseEnter={e => { if (!isSaved) e.currentTarget.style.background = T.mutedFill; }}
      onMouseLeave={e => { if (!isSaved) e.currentTarget.style.background = T.surface; }}
      style={{
        display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 6,
        height: h, minWidth: h, padding: compact ? "0 8px" : "0 14px",
        background: isSaved ? T.accentFill : T.surface,
        border: `1px solid ${isSaved ? withAlpha(T.accent, 0.35) : T.border}`,
        borderRadius: R.sm, color: isSaved ? T.accent : T.subtext, cursor: "pointer",
        fontSize: 13, fontWeight: 600, transition: `background ${MOTION.fast}, border-color ${MOTION.fast}, color ${MOTION.fast}`,
      }}
    >
      <Icon name="bookmark" size={13} strokeWidth={1.9} filled={isSaved} />
      {!compact && <span>{isSaved ? "Saved" : "Save"}</span>}
    </button>
  );
}

function StatPill({ icon, value, label, T }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 5, color: T.muted }}>
      {ICON_PATHS[icon] ? <Icon name={icon} size={13} color={T.muted} /> : <span style={{ fontSize: 12 }}>{icon}</span>}
      <span style={{ fontSize: 12.5, fontWeight: 600, fontFamily: "'IBM Plex Mono', monospace" }}>{value}</span>
      {label && <span style={{ fontSize: 12, color: T.muted }}>{label}</span>}
    </div>
  );
}

function Shimmer({ T, w = "100%", h = 12, r = 6, mb = 0 }) {
  return (
    <div style={{ width: w, height: h, borderRadius: r, marginBottom: mb, background: `linear-gradient(90deg, ${T.mutedFill} 0%, ${withAlpha(T.text, 0.07)} 50%, ${T.mutedFill} 100%)`, backgroundSize: "800px 100%", animation: "teShimmer 1.5s linear infinite" }} />
  );
}

function SkeletonCard({ T }) {
  return (
    <div className="te-fade-in" style={{ padding: "18px 22px", background: T.surface, borderRadius: R.lg, marginBottom: 12, border: `1px solid ${T.border}` }}>
      <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
        <Shimmer T={T} w={72} h={24} r={R.xs} />
        <Shimmer T={T} w={84} h={24} r={R.pill} />
      </div>
      <Shimmer T={T} w="72%" h={20} mb={12} />
      <Shimmer T={T} w="94%" h={13} mb={8} />
      <Shimmer T={T} w="80%" h={13} mb={20} />
      <div style={{ display: "flex", gap: 10, alignItems: "center", paddingTop: 14, borderTop: `1px solid ${T.borderSubtle}` }}>
        <Shimmer T={T} w={24} h={24} r={12} />
        <Shimmer T={T} w={110} h={11} />
      </div>
    </div>
  );
}

function ToastContainer({ toasts, T }) {
  if (!toasts.length) return null;
  return (
    <div style={{ position: "fixed", bottom: 28, left: "50%", transform: "translateX(-50%)", zIndex: 9999, display: "flex", flexDirection: "column", gap: 8, pointerEvents: "none" }}>
      {toasts.map(t => (
        <div key={t.id} style={{ display: "flex", alignItems: "center", gap: 10, background: T.text, color: T.bg, padding: "11px 20px 11px 14px", borderRadius: R.md, fontSize: 13, fontWeight: 600, boxShadow: "0 12px 32px rgba(0,0,0,.28)", animation: "teSlideInBottom 0.25s cubic-bezier(0.16,1,0.3,1) both" }}>
          <span style={{ display: "inline-flex", width: 18, height: 18, borderRadius: "50%", alignItems: "center", justifyContent: "center", background: withAlpha(t.type === "error" ? "#fb7185" : "#4ade80", 0.2) }}>
            <Icon name={t.type === "error" ? "alert" : "check"} size={10} color={t.type === "error" ? "#fb7185" : "#4ade80"} strokeWidth={2.4} />
          </span>
          {t.message}
        </div>
      ))}
    </div>
  );
}

// ─── Media Components ─────────────────────────────────────────────────────────
function MediaUploader({ onFilesAdded, maxFiles = 8, userId, token, T, isMobile = false, pasteHandlerRef }) {
  const [dragging, setDragging] = useState(false);
  const [queue, setQueue] = useState([]);
  const inputRef = useRef();
  const queueLen = useRef(0);
  queueLen.current = queue.length;

  const processFiles = useCallback(async (files) => {
    const toProcess = Array.from(files).slice(0, maxFiles - queueLen.current);
    if (!toProcess.length) return;
    const newItems = toProcess.map(f => ({ id: Math.random().toString(36).slice(2), file: f, name: f.name, type: f.type.startsWith("image/") ? "image" : f.type.startsWith("video/") ? "video" : "document", status: "uploading", progress: 0, localUrl: f.type.startsWith("image/") || f.type.startsWith("video/") ? URL.createObjectURL(f) : null }));
    setQueue(q => [...q, ...newItems]);
    for (const item of newItems) {
      try {
        const url = await uploadToStorage("forum-attachments", `${userId || "anon"}/draft/${item.id}-${item.file.name}`, item.file, token, (pct) => setQueue(q => q.map(x => x.id === item.id ? { ...x, progress: pct } : x)));
        setQueue(q => q.map(x => x.id === item.id ? { ...x, status: "done", progress: 100, url } : x));
        onFilesAdded?.({ type: item.type, url, name: item.name });
      } catch { setQueue(q => q.map(x => x.id === item.id ? { ...x, status: "error" } : x)); }
    }
  }, [maxFiles, userId, token, onFilesAdded]);

  const handlePaste = useCallback((e) => {
    const files = Array.from(e.clipboardData?.items || []).filter(i => i.kind === "file").map(i => i.getAsFile()).filter(Boolean);
    if (files.length) { e.preventDefault(); e.stopPropagation(); processFiles(files); }
  }, [processFiles]);

  useEffect(() => { if (pasteHandlerRef) pasteHandlerRef.current = handlePaste; }, [handlePaste, pasteHandlerRef]);
  useEffect(() => { document.addEventListener("paste", handlePaste); return () => document.removeEventListener("paste", handlePaste); }, [handlePaste]);

  return (
    <div>
      <div
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => { e.preventDefault(); setDragging(false); processFiles(e.dataTransfer.files); }}
        onClick={() => inputRef.current?.click()}
        style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, border: `1px dashed ${dragging ? T.accent : T.borderStrong}`, borderRadius: R.md, padding: "10px 14px", cursor: "pointer", background: dragging ? withAlpha(T.accent, 0.06) : "transparent", transition: "all .15s" }}
      >
        <Icon name="paperclip" size={14} color={T.muted} strokeWidth={1.7} />
        <div style={{ fontSize: 12.5, color: T.subtext, fontWeight: 500 }}>{dragging ? "Drop to upload" : <>Attach images or files <span style={{ color: T.muted }}>· drag, paste or click</span></>}</div>
      </div>
      <input ref={inputRef} type="file" multiple hidden onChange={(e) => processFiles(e.target.files)} />
      {queue.length > 0 && (
        <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 6 }}>
          {queue.map(item => (
            <div key={item.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 12px", background: T.surface, border: `1px solid ${item.status === "error" ? T.red : withAlpha(T.text, 0.08)}`, borderRadius: 10 }}>
              {item.type === "image" && item.localUrl ? <img src={item.localUrl} alt="" style={{ width: 40, height: 40, objectFit: "cover", borderRadius: 6, flexShrink: 0, opacity: item.status === "uploading" ? 0.6 : 1 }} /> : <Icon name={item.type === "image" ? "image" : item.type === "video" ? "video" : "doc"} size={16} color={T.muted} strokeWidth={1.6} />}
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: item.status === "error" ? T.red : T.text, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{item.name}</div>
                {item.status === "uploading" && <div style={{ width: "100%", height: 3, background: T.mutedFill, borderRadius: 2, marginTop: 4 }}><div style={{ width: `${item.progress}%`, height: "100%", background: T.accent, borderRadius: 2, transition: "width .2s" }} /></div>}
                {item.status === "error" && <div style={{ fontSize: 11, color: T.red, marginTop: 2 }}>Upload failed</div>}
              </div>
              {item.status === "done" && <span style={{ color: T.green, fontSize: 14 }}>✓</span>}
              <button onClick={() => { if (item.localUrl) URL.revokeObjectURL(item.localUrl); setQueue(q => q.filter(x => x.id !== item.id)); }} style={{ background: "none", border: "none", color: T.muted, cursor: "pointer", fontSize: 14 }}>✕</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function MediaPreview({ items, T }) {
  const [lightbox, setLightbox] = useState(null);
  const imgs = (items || []).filter(m => m.type === "image");
  const docs = (items || []).filter(m => m.type !== "image" && m.type !== "video");
  if (!items || items.length === 0) return null;
  return (
    <>
      {imgs.length > 0 && (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 10 }}>
          {imgs.map((m, i) => (
            <img key={i} src={m.url} alt="" onClick={() => setLightbox(m.url)} style={{ flex: "1 1 calc(50% - 3px)", minWidth: 180, maxWidth: imgs.length === 1 ? "100%" : "calc(50% - 3px)", height: "auto", maxHeight: 340, objectFit: "cover", borderRadius: 10, cursor: "zoom-in", border: `1px solid ${withAlpha(T.text, 0.08)}`, display: "block" }} />
          ))}
        </div>
      )}
      {docs.length > 0 && (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
          {docs.map((m, i) => (
            <a key={i} href={m.url} target="_blank" rel="noreferrer" style={{ display: "flex", alignItems: "center", gap: 6, padding: "5px 10px", background: T.mutedFill, borderRadius: 8, border: `1px solid ${T.border}`, textDecoration: "none", color: T.subtext, fontSize: 12, fontWeight: 600 }}><Icon name="doc" size={12} color={T.muted} strokeWidth={1.8} /> {m.name || "Document"}</a>
          ))}
        </div>
      )}
      {lightbox && <div onClick={() => setLightbox(null)} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.94)", zIndex: 9999, display: "flex", alignItems: "center", justifyContent: "center", cursor: "zoom-out", backdropFilter: "blur(8px)" }}><img src={lightbox} alt="" style={{ maxWidth: "92vw", maxHeight: "90vh", borderRadius: 10, objectFit: "contain" }} /></div>}
    </>
  );
}

function MarkdownToolbar({ textareaRef, value, onChange, T }) {
  const wrap = (b, a = b) => {
    const el = textareaRef.current; if (!el) return;
    const { selectionStart: s, selectionEnd: e } = el;
    const next = value.slice(0, s) + b + (value.slice(s, e) || "text") + a + value.slice(e);
    onChange(next); setTimeout(() => { el.focus(); el.setSelectionRange(s + b.length, s + b.length + (value.slice(s, e) || "text").length); }, 0);
  };
  const tools = [{ l: "B", fn: () => wrap("**") }, { l: "I", fn: () => wrap("*") }, { l: "H2", fn: () => wrap("## ", "") }, { l: "•", fn: () => wrap("- ", "") }, { l: "❝", fn: () => wrap("> ", "") }];
  return (
    <div style={{ display: "flex", gap: 2, padding: "5px 8px" }}>
      {tools.map(t => <button key={t.l} onClick={t.fn} type="button" onMouseEnter={e => { e.currentTarget.style.background = T.mutedFill; }} onMouseLeave={e => { e.currentTarget.style.background = "transparent"; }} style={{ minWidth: 28, height: 26, padding: "0 8px", border: "none", background: "transparent", color: T.subtext, cursor: "pointer", borderRadius: 6, fontSize: 12, fontWeight: 700, fontFamily: t.l === "I" ? "Georgia, serif" : "inherit", fontStyle: t.l === "I" ? "italic" : "normal" }}>{t.l}</button>)}
    </div>
  );
}

// ─── Left Sidebar ─────────────────────────────────────────────────────────────
function LeftSidebar({ session, filter, onFilterChange, onNewThread, onLoginRequired, onTickerClick, T }) {
  const navItems = [
    { id: "all", icon: "search", label: "Discovery" },
    { id: "trending", icon: "flame", label: "Trending" },
    { id: "new", icon: "bolt", label: "Latest" },
    ...(session ? [{ id: "mine", icon: "folder", label: "My posts" }] : []),
    ...(session ? [{ id: "saved", icon: "bookmark", label: "Saved" }] : []),
  ];
  return (
    <div style={{ width: 216, flexShrink: 0, display: "flex", flexDirection: "column", gap: 14, position: "sticky", top: 84 }}>
      <nav style={{ display: "flex", flexDirection: "column", gap: 2, padding: 6, background: T.surface, border: `1px solid ${T.border}`, borderRadius: R.lg, boxShadow: elevate(T, 1) }}>
        {navItems.map(item => {
          const on = filter === item.id;
          return (
            <button
              key={item.id}
              onClick={() => onFilterChange(item.id)}
              onMouseEnter={e => { if (!on) e.currentTarget.style.background = withAlpha(T.text, 0.035); }}
              onMouseLeave={e => { if (!on) e.currentTarget.style.background = "transparent"; }}
              style={{
                display: "flex", alignItems: "center", gap: 10, padding: "8px 10px",
                border: "none", background: on ? T.accentFill : "transparent",
                color: on ? T.accent : T.subtext, borderRadius: R.sm,
                fontSize: 13, fontWeight: on ? 600 : 500, cursor: "pointer", textAlign: "left",
                transition: `background ${MOTION.fast}, color ${MOTION.fast}`,
              }}
            >
              <Icon name={item.icon} size={14} color={on ? T.accent : T.muted} strokeWidth={1.8} /> {item.label}
            </button>
          );
        })}
      </nav>

      <div style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: R.lg, padding: "12px 6px 6px", boxShadow: elevate(T, 1) }}>
        <div style={{ fontSize: 12, fontWeight: 600, color: T.muted, padding: "0 10px 6px" }}>Popular tickers</div>
        <WatchlistSidebarTickers T={T} onTickerClick={onTickerClick} />
      </div>
    </div>
  );
}

function WatchlistSidebarTickers({ T, onTickerClick }) {
  const { quotes } = useContext(QuoteContext);
  const tickers = ["RELIANCE", "TCS", "INFY", "HDFCBANK", "ICICIBANK", "BAJFINANCE", "NIFTY50", "SENSEX"];
  const available = tickers.filter(t => quotes?.[t]).slice(0, 6);
  if (!available.length) return null;
  return (
    <div style={{ display: "flex", flexDirection: "column" }}>
      {available.map(ticker => {
        const q = quotes[ticker];
        const pct = q?.pct ?? q?.change_pct ?? null;
        const isPos = pct != null && pct >= 0;
        return (
          <button
            key={ticker} onClick={() => onTickerClick?.(ticker)}
            onMouseEnter={e => { e.currentTarget.style.background = withAlpha(T.text, 0.035); }}
            onMouseLeave={e => { e.currentTarget.style.background = "transparent"; }}
            style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "7px 10px", borderRadius: R.sm, background: "transparent", border: "none", cursor: onTickerClick ? "pointer" : "default", transition: `background ${MOTION.fast}` }}
          >
            <span style={{ fontSize: 12.5, fontWeight: 600, color: T.text, fontFamily: "'IBM Plex Mono', monospace" }}>{ticker}</span>
            {pct != null && <span style={{ fontSize: 12, fontWeight: 600, color: isPos ? T.green : T.red, fontFamily: "'IBM Plex Mono', monospace" }}>{isPos ? "+" : ""}{pct.toFixed(2)}%</span>}
          </button>
        );
      })}
    </div>
  );
}

// ─── Right Sidebar ─────────────────────────────────────────────────────────────
function RightSidebar({ threads, T, onTickerClick }) {
  const sentimentMap = useMemo(() => {
    const map = {};
    threads.forEach(t => {
      if (!t.ticker) return;
      if (!map[t.ticker]) map[t.ticker] = { ticker: t.ticker, bull: 0, bear: 0, count: 0 };
      if (t.thesis_type === "Bullish") map[t.ticker].bull++;
      else if (t.thesis_type === "Bearish") map[t.ticker].bear++;
      map[t.ticker].count++;
    });
    return Object.values(map).sort((a, b) => b.count - a.count).slice(0, 6);
  }, [threads]);

  const topAuthors = useMemo(() => {
    const map = {};
    threads.forEach(t => {
      const k = t.author_display_name || "Anon";
      if (!map[k]) map[k] = { name: k, votes: 0, posts: 0 };
      map[k].votes += (t.upvotes || 0);
      map[k].posts++;
    });
    return Object.values(map).sort((a, b) => b.votes - a.votes).slice(0, 5);
  }, [threads]);

  const mostBullish = useMemo(() => {
    const seen = new Set();
    return threads.filter(t => t.thesis_type === "Bullish" && t.ticker)
      .sort((a, b) => (b.upvotes || 0) - (a.upvotes || 0))
      .filter(t => (seen.has(t.ticker) ? false : (seen.add(t.ticker), true)))
      .slice(0, 4);
  }, [threads]);

  const empty = (txt) => <div style={{ fontSize: 12.5, color: T.muted, padding: "6px 0" }}>{txt}</div>;

  return (
    <div style={{ width: 292, flexShrink: 0, display: "flex", flexDirection: "column", gap: 14, position: "sticky", top: 84 }}>
      <SidePanel title="Community sentiment" T={T}>
        {sentimentMap.length === 0 ? empty("No data yet") : (
          <div style={{ display: "flex", flexDirection: "column", gap: 13 }}>
            {sentimentMap.map(({ ticker, bull, bear, count }) => {
              const total = bull + bear;
              const bullPct = total > 0 ? Math.round((bull / total) * 100) : 0;
              const lean = total === 0 ? null : bullPct >= 50 ? { label: `${bullPct}% bullish`, color: T.green } : { label: `${100 - bullPct}% bearish`, color: T.red };
              return (
                <div key={ticker}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 7 }}>
                    <button onClick={() => onTickerClick?.(ticker)} style={{ background: "none", border: "none", cursor: onTickerClick ? "pointer" : "default", padding: 0 }}>
                      <span style={{ fontSize: 13, fontWeight: 700, color: T.text, fontFamily: "'IBM Plex Mono', monospace" }}>{ticker}</span>
                    </button>
                    <span style={{ fontSize: 12, fontWeight: 600, color: lean ? lean.color : T.muted }}>{lean ? lean.label : "No stance yet"}</span>
                  </div>
                  <div style={{ display: "flex", height: 4, borderRadius: 2, overflow: "hidden", background: T.mutedFill, gap: 1 }}>
                    {total > 0 && <>
                      <div style={{ width: `${bullPct}%`, background: T.green, transition: `width ${MOTION.slow}` }} />
                      <div style={{ width: `${100 - bullPct}%`, background: T.red, transition: `width ${MOTION.slow}` }} />
                    </>}
                  </div>
                  <div style={{ fontSize: 11.5, color: T.muted, marginTop: 5 }}>{count} {count === 1 ? "thesis" : "theses"}</div>
                </div>
              );
            })}
          </div>
        )}
      </SidePanel>

      <SidePanel title="Top contributors" T={T}>
        {topAuthors.length === 0 ? empty("No contributors yet") : (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {topAuthors.map((author, i) => (
              <div key={author.name} style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <span style={{ fontSize: 11.5, fontWeight: 600, color: T.muted, fontFamily: "'IBM Plex Mono', monospace", width: 16 }}>{i + 1}</span>
                <Avatar name={author.name} size={28} T={T} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: T.text, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{author.name}</div>
                  <div style={{ fontSize: 11.5, color: T.muted }}>{author.posts} {author.posts === 1 ? "post" : "posts"}</div>
                </div>
                <span style={{ fontSize: 12, fontWeight: 600, color: T.green, fontFamily: "'IBM Plex Mono', monospace" }}>+{author.votes}</span>
              </div>
            ))}
          </div>
        )}
      </SidePanel>

      <SidePanel title="Most bullish" T={T}>
        {mostBullish.length === 0 ? empty("Nothing yet") : (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {mostBullish.map(t => (
              <div key={t.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <button onClick={() => onTickerClick?.(t.ticker)} style={{ display: "flex", alignItems: "center", gap: 7, background: "none", border: "none", cursor: onTickerClick ? "pointer" : "default", padding: 0 }}>
                  <Icon name="trendUp" size={11} color={T.green} strokeWidth={2.2} />
                  <span style={{ fontSize: 13, fontWeight: 600, color: T.text, fontFamily: "'IBM Plex Mono', monospace" }}>{t.ticker}</span>
                </button>
                <span style={{ fontSize: 12, color: T.muted, fontFamily: "'IBM Plex Mono', monospace" }}>+{t.upvotes || 0}</span>
              </div>
            ))}
          </div>
        )}
      </SidePanel>
    </div>
  );
}

function SidePanel({ title, children, T }) {
  return (
    <div style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: R.lg, overflow: "hidden", boxShadow: elevate(T, 1) }}>
      <div style={{ padding: "12px 16px", borderBottom: `1px solid ${T.borderSubtle}`, fontSize: 13, fontWeight: 600, color: T.text }}>{title}</div>
      <div style={{ padding: "14px 16px" }}>{children}</div>
    </div>
  );
}

// ─── Engagement: nudge, quick composer, daily prompts, activity, empty state ──
const DAILY_PROMPTS = [
  "Which Nifty sector will lead the next quarter, and why?",
  "One stock you'd buy today and hold for 3 years?",
  "What's the most overrated stock in India right now?",
  "Which earnings result surprised you most this season?",
  "Where do you see Nifty 12 months from now?",
  "Your biggest investing mistake this year, and the lesson?",
  "A small-cap everyone is ignoring that deserves a look?",
];
const todaysPrompts = () => {
  const d = Math.floor(Date.now() / 86400000);
  return [0, 1, 2].map(i => DAILY_PROMPTS[(d + i) % DAILY_PROMPTS.length]);
};

function NeedsTake({ thread, T }) {
  if ((thread.reply_count || 0) > 0) return null;
  return (
    <span style={{ fontSize: 11.5, fontWeight: 600, color: T.accent, padding: "3px 10px", borderRadius: R.pill, background: withAlpha(T.accent, 0.1) }}>
      Be the first to reply
    </span>
  );
}

function QuickComposer({ session, T, prefill, onPosted, onLoginRequired, onExpand }) {
  const getToken = useToken();
  const [text, setText] = useState("");
  const [ticker, setTicker] = useState("");
  const [type, setType] = useState("Bullish");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [focused, setFocused] = useState(false);
  useEffect(() => { if (prefill) setText(prefill); }, [prefill]);

  const submit = async () => {
    const t = text.trim();
    if (t.length < 10) { setErr("Add a bit more detail (10+ characters)."); return; }
    setBusy(true); setErr("");
    try {
      const res = await sbFetch("forum_threads", {
        method: "POST",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({
          author_id: session.user.id,
          author_display_name: session.user.user_metadata?.full_name || session.user.email?.split("@")[0] || "Anonymous",
          ticker: ticker.trim().toUpperCase() || null,
          title: t.split("\n")[0].slice(0, 140),
          body: t, tags: [], media_urls: [], thesis_type: type,
        }),
      }, await getToken());
      setText(""); setTicker("");
      onPosted?.(Array.isArray(res) ? res[0] : res);
    } catch (e) { setErr(e.message || "Could not post. Try again."); }
    finally { setBusy(false); }
  };

  const types = ["Bullish", "Bearish", "Neutral"];
  const tColor = ty => ty === "Bullish" ? T.green : ty === "Bearish" ? T.red : T.subtext;
  const disabled = busy || text.trim().length < 10;

  if (!session) {
    return (
      <button onClick={onLoginRequired} style={{ display: "block", width: "100%", textAlign: "left", cursor: "pointer", padding: "14px 18px", marginBottom: 14, background: T.surface, border: `1px solid ${T.border}`, borderRadius: R.lg, color: T.muted, fontSize: 14, boxShadow: elevate(T, 1) }}>
        Log in to share your view on a stock…
      </button>
    );
  }
  return (
    <div style={{ background: T.surface, border: `1px solid ${focused ? withAlpha(T.accent, 0.5) : T.border}`, borderRadius: R.lg, padding: "14px 16px 12px", marginBottom: 14, boxShadow: focused ? `0 0 0 3px ${withAlpha(T.accent, 0.1)}, ${elevate(T, 1)}` : elevate(T, 1), transition: `border-color ${MOTION.fast}, box-shadow ${MOTION.fast}` }}>
      <div style={{ display: "flex", gap: 12 }}>
        <Avatar name={session.user.user_metadata?.full_name || session.user.email} size={32} T={T} />
        <textarea
          value={text} onChange={e => setText(e.target.value)} rows={text.length > 80 ? 3 : 2}
          onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
          placeholder="What's your view on a stock or the market today?"
          style={{ flex: 1, border: "none", outline: "none", resize: "none", background: "transparent", color: T.text, fontSize: 14.5, lineHeight: 1.55, fontFamily: "inherit", paddingTop: 5 }}
        />
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginTop: 10, paddingTop: 10, borderTop: `1px solid ${T.borderSubtle}` }}>
        <input
          value={ticker} onChange={e => setTicker(e.target.value.toUpperCase())} placeholder="Ticker"
          style={{ width: 100, padding: "7px 11px", borderRadius: R.sm, border: `1px solid ${T.border}`, background: T.mutedFill, color: T.text, fontSize: 12.5, fontWeight: 700, fontFamily: "'IBM Plex Mono', monospace", outline: "none" }}
        />
        <div style={{ display: "flex", gap: 4 }}>
          {types.map(ty => (
            <button key={ty} type="button" onClick={() => setType(ty)} style={{ display: "inline-flex", alignItems: "center", gap: 5, padding: "6px 12px", borderRadius: R.pill, cursor: "pointer", fontSize: 12.5, fontWeight: 600, border: `1px solid ${type === ty ? withAlpha(tColor(ty), 0.45) : T.border}`, background: type === ty ? withAlpha(tColor(ty), 0.1) : "transparent", color: type === ty ? tColor(ty) : T.subtext, transition: `background ${MOTION.fast}, color ${MOTION.fast}` }}>
              {THESIS_ICON[ty] && <Icon name={THESIS_ICON[ty]} size={11} color="currentColor" strokeWidth={2.2} />}{ty}
            </button>
          ))}
        </div>
        <button type="button" onClick={onExpand} style={{ marginLeft: "auto", background: "none", border: "none", color: T.subtext, fontSize: 12.5, fontWeight: 600, cursor: "pointer", textDecoration: "underline", textUnderlineOffset: 3, textDecorationColor: T.border }}>
          Write a full thesis
        </button>
        <button type="button" onClick={submit} disabled={disabled} style={{ height: 34, padding: "0 20px", ...primaryBtn(T), border: "none", borderRadius: R.sm, fontSize: 13.5, fontWeight: 700, cursor: disabled ? "not-allowed" : "pointer", opacity: disabled ? 0.4 : 1, transition: `opacity ${MOTION.fast}` }}>
          {busy ? "Posting…" : "Post"}
        </button>
      </div>
      {err && <div style={{ marginTop: 10, display: "flex", alignItems: "center", gap: 6, fontSize: 12.5, color: T.red }}><Icon name="alert" size={12} color={T.red} />{err}</div>}
    </div>
  );
}

function DailyPrompt({ T, onPick }) {
  const prompts = useMemo(todaysPrompts, []);
  return (
    <div style={{ marginBottom: 18 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12.5, fontWeight: 600, color: T.subtext, marginBottom: 8 }}><Icon name="bulb" size={12} color={T.muted} /> Today's questions · tap one to answer</div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {prompts.map(p => (
          <button key={p} type="button" onClick={() => onPick(p)}
            style={{ textAlign: "left", padding: "6px 13px", background: T.surface, border: `1px solid ${T.border}`, borderRadius: R.pill, color: T.text, fontSize: 12.5, fontWeight: 500, cursor: "pointer", transition: `border-color ${MOTION.fast}, background ${MOTION.fast}` }}
            onMouseEnter={e => { e.currentTarget.style.borderColor = T.borderStrong; e.currentTarget.style.background = T.mutedFill; }}
            onMouseLeave={e => { e.currentTarget.style.borderColor = T.border; e.currentTarget.style.background = T.surface; }}>
            {p}
          </button>
        ))}
      </div>
    </div>
  );
}

function ActivityStrip({ threads, T, isMobile }) {
  const s = useMemo(() => {
    const cutoff = Date.now() - 86400000;
    const recent = threads.filter(t => new Date(t.created_at).getTime() > cutoff);
    const bull = threads.filter(t => t.thesis_type === "Bullish").length;
    const bear = threads.filter(t => t.thesis_type === "Bearish").length;
    return {
      posts: recent.length,
      people: new Set(recent.map(t => t.author_id)).size,
      replies: threads.reduce((n, t) => n + (t.reply_count || 0), 0),
      total: threads.length,
      bullPct: bull + bear ? Math.round((bull / (bull + bear)) * 100) : null,
      bull, bear,
    };
  }, [threads]);
  const tiles = [
    { l: "New theses", v: s.posts, sub: "in the last 24 hours" },
    { l: "Active authors", v: s.people, sub: "posted today" },
    { l: "Replies", v: s.replies.toLocaleString("en-IN"), sub: `across ${s.total} ${s.total === 1 ? "thesis" : "theses"}` },
    { l: "Community lean", v: s.bullPct == null ? "--" : `${s.bullPct}% bull`, sub: `${s.bull} bullish · ${s.bear} bearish`, tone: s.bullPct == null ? null : s.bullPct >= 50 ? T.green : T.red, bar: s.bullPct },
  ];
  return (
    <div className={isMobile ? "te-kpis te-hscroll" : "te-kpis"} style={isMobile
      ? { display: "flex", gap: 10, overflowX: "auto", scrollSnapType: "x mandatory", margin: "0 -12px", padding: "2px 12px 6px", scrollPaddingInline: 12, scrollbarWidth: "none" }
      : { display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 12 }}>
      {tiles.map(t => (
        <div key={t.l} style={{ flex: isMobile ? "0 0 64%" : undefined, scrollSnapAlign: "start", background: T.surface, border: `1px solid ${T.border}`, borderRadius: R.lg, padding: isMobile ? "12px 14px" : "14px 16px", boxShadow: elevate(T, 1), minWidth: 0 }}>
          <div style={{ fontSize: 12.5, fontWeight: 500, color: T.subtext }}>{t.l}</div>
          <div style={{ fontSize: isMobile ? 20 : 22, fontWeight: 600, color: t.tone || T.text, fontFamily: MONO, letterSpacing: "-0.02em", margin: "6px 0 4px", whiteSpace: "nowrap" }}>{t.v}</div>
          {t.bar != null ? (
            <div style={{ display: "flex", height: 4, borderRadius: 2, overflow: "hidden", background: withAlpha(T.red, 0.75), margin: "8px 0 6px" }}>
              <div style={{ width: `${t.bar}%`, background: T.green }} />
            </div>
          ) : null}
          <div style={{ fontSize: 12, color: T.muted, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{t.sub}</div>
        </div>
      ))}
    </div>
  );
}

function FeedEmptyState({ T, session, onStart, onLoginRequired, filter }) {
  const copy = filter === "saved" ? ["Nothing saved yet", "Tap the bookmark on any thesis to keep it here.", "Browse theses"]
    : filter === "mine" ? ["You haven't posted yet", "Share a quick take. It takes ten seconds.", "Post your first take"]
    : ["Be the first to start the discussion", "Pick a stock you follow and say why you like or dislike it.", "Post your first take"];
  return (
    <div style={{ textAlign: "center", padding: "52px 24px", background: T.surface, border: `1px dashed ${T.borderStrong}`, borderRadius: R.lg }}>
      <div style={{ display: "inline-flex", width: 48, height: 48, alignItems: "center", justifyContent: "center", borderRadius: "50%", background: T.mutedFill, marginBottom: 16 }}>
        <Icon name="pulse" size={20} color={T.muted} strokeWidth={1.7} />
      </div>
      <div style={{ fontFamily: SERIF, fontSize: 17, fontWeight: 600, color: T.text, marginBottom: 6, letterSpacing: "-0.01em" }}>{copy[0]}</div>
      <div style={{ fontSize: 14, color: T.muted, marginBottom: 20 }}>{copy[1]}</div>
      {filter !== "saved" && (
        <button onClick={session ? onStart : onLoginRequired} style={{ padding: "10px 24px", ...primaryBtn(T), border: "none", borderRadius: R.sm, fontSize: 14, fontWeight: 700, cursor: "pointer" }}>
          {copy[2]}
        </button>
      )}
    </div>
  );
}

// ─── Thread Card ──────────────────────────────────────────────────────────────
const ThreadCard = memo(function ThreadCard({ thread, onClick, session, userVotes, onVote, onLoginRequired, onTickerClick, onToggleBookmark, T, isMobile = false }) {
  const [hov, setHov] = useState(false);
  const myVote = userVotes?.[thread.id] ?? 0;
  const images = (thread.media_urls || []).filter(m => m.type === "image");
  const bodyPreview = stripMarkdown(thread.body);
  const railColor = (TAG_META[thread.thesis_type] || {}).color || T.border;
  const metrics = [
    thread.target_price ? { icon: "target", label: "Target", value: `₹${Number(thread.target_price).toLocaleString("en-IN")}` } : null,
    thread.expected_cagr ? { icon: "trendUp", label: "Exp. CAGR", value: `${thread.expected_cagr}%`, color: T.green } : null,
    thread.time_horizon ? { icon: "clock", label: "Horizon", value: thread.time_horizon } : null,
  ].filter(Boolean);
  const clamp = (n) => ({ display: "-webkit-box", WebkitLineClamp: n, WebkitBoxOrient: "vertical", overflow: "hidden" });

  return (
    <article
      onClick={onClick}
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      style={{
        cursor: "pointer", background: T.surface, display: "flex", flexDirection: "column",
        border: `1px solid ${hov ? T.borderStrong : T.border}`,
        borderRadius: R.lg, marginBottom: 12, overflow: "hidden",
        transition: `border-color ${MOTION.base}, box-shadow ${MOTION.base}, transform ${MOTION.base}`,
        boxShadow: hov ? elevate(T, 2) : elevate(T, 1),
        transform: hov ? "translateY(-1px)" : "translateY(0)",
        fontFamily: "'IBM Plex Sans', sans-serif",
      }}
    >
      <div style={{ height: 2, flexShrink: 0, background: `linear-gradient(90deg, ${withAlpha(railColor, 0.75)}, ${withAlpha(railColor, 0)} 75%)` }} />

      <div style={{ flex: 1, minWidth: 0, padding: isMobile ? "14px 16px" : "18px 22px 16px" }}>
        {/* Classification row */}
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12, flexWrap: "wrap" }}>
          {thread.ticker && <TickerBadge ticker={thread.ticker} T={T} onTickerClick={onTickerClick} />}
          {thread.thesis_type && <ThesisTypeBadge type={thread.thesis_type} T={T} compact />}
          {(thread.tags || []).slice(0, 2).map(tag => (
            <span key={tag} style={{ fontSize: 12, fontWeight: 500, color: T.muted }}>#{tag.toLowerCase()}</span>
          ))}
          {thread.is_pinned && (
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5, marginLeft: "auto", fontSize: 12, fontWeight: 600, color: T.muted }}>
              <Icon name="pin" size={11} color={T.muted} /> Pinned
            </span>
          )}
        </div>

        <div style={{ display: "flex", gap: 18, alignItems: "flex-start" }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <h2 style={{ margin: "0 0 8px", fontFamily: SERIF, fontSize: isMobile ? 16 : 17, fontWeight: 600, color: T.text, lineHeight: 1.38, letterSpacing: "-0.01em" }}>{thread.title}</h2>

            {thread.bull_case ? (
              <div style={{ display: "flex", flexDirection: isMobile ? "column" : "row", border: `1px solid ${T.border}`, borderRadius: R.md, overflow: "hidden", background: T.bg }}>
                <div style={{ flex: 1, minWidth: 0, padding: "12px 15px", background: withAlpha(T.green, 0.04), boxShadow: `inset 2px 0 0 ${T.green}` }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 12, fontWeight: 700, color: T.green, marginBottom: 5 }}>
                    <Icon name="trendUp" size={11} color={T.green} strokeWidth={2.3} /> Bull case
                  </div>
                  <div style={{ fontSize: 13, color: T.subtext, lineHeight: 1.6, ...clamp(2) }}>{stripMarkdown(thread.bull_case)}</div>
                </div>
                {thread.bear_case && (
                  <>
                    <div style={{ width: isMobile ? "100%" : 1, height: isMobile ? 1 : "auto", background: T.border }} />
                    <div style={{ flex: 1, minWidth: 0, padding: "12px 15px", background: withAlpha(T.red, 0.035), boxShadow: isMobile ? "none" : `inset 2px 0 0 ${T.red}` }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 12, fontWeight: 700, color: T.red, marginBottom: 5 }}>
                        <Icon name="trendDown" size={11} color={T.red} strokeWidth={2.3} /> Bear case
                      </div>
                      <div style={{ fontSize: 13, color: T.subtext, lineHeight: 1.6, ...clamp(2) }}>{stripMarkdown(thread.bear_case)}</div>
                    </div>
                  </>
                )}
              </div>
            ) : (
              <div style={{ fontSize: 13.5, color: T.subtext, lineHeight: 1.65, ...clamp(isMobile ? 3 : 2) }}>{bodyPreview}</div>
            )}

            {metrics.length > 0 && (
              <div style={{ display: "flex", flexWrap: "wrap", marginTop: 12 }}>
                {metrics.map((m, i) => (
                  <div key={m.label} style={{ display: "flex", flexDirection: "column", gap: 3, padding: i === 0 ? "0 18px 0 0" : "0 18px", borderLeft: i > 0 ? `1px solid ${T.border}` : "none" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 12, color: T.muted, fontWeight: 500 }}>
                      <Icon name={m.icon} size={11} color={T.muted} /> {m.label}
                    </div>
                    <div style={{ fontSize: 13.5, fontWeight: 600, color: m.color || T.text, fontFamily: MONO, letterSpacing: "-0.01em" }}>{m.value}</div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {images.length > 0 && !isMobile && (
            <img src={images[0].url} alt="" style={{ width: 112, height: 84, borderRadius: R.md, objectFit: "cover", border: `1px solid ${T.border}`, flexShrink: 0 }} />
          )}
        </div>

        {/* Footer */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, marginTop: 14, paddingTop: 12, borderTop: `1px solid ${T.borderSubtle}`, flexWrap: "wrap" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
            <Avatar name={thread.author_display_name} size={24} T={T} />
            <span style={{ fontSize: 12.5, fontWeight: 600, color: T.text, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{thread.author_display_name || "Anon"}</span>
            <span style={{ fontSize: 12.5, color: T.muted, flexShrink: 0 }}>{timeAgo(thread.created_at)}</span>
            {isMobile && (thread.reply_count || 0) === 0 && <span style={{ fontSize: 11.5, fontWeight: 600, color: T.accent, flexShrink: 0 }}>· No replies yet</span>}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: isMobile ? 8 : 10, flexShrink: isMobile ? 1 : 0, flexWrap: "wrap", minWidth: 0 }}>
            {!isMobile && <NeedsTake thread={thread} T={T} />}
            <div onClick={e => e.stopPropagation()}>
              <VoteButton upvotes={thread.upvotes} downvotes={thread.downvotes} userVote={myVote} onVote={session ? (v) => onVote(thread.id, "thread", v) : null} onLoginRequired={onLoginRequired} T={T} compact />
            </div>
            <div onClick={e => e.stopPropagation()}>
              <BookmarkButton isSaved={!!thread.is_saved} onToggle={session ? () => onToggleBookmark?.(thread.id) : null} onLoginRequired={onLoginRequired} T={T} compact />
            </div>
            <StatPill icon="message" value={thread.reply_count || 0} T={T} />
            {thread.view_count > 0 && <StatPill icon="eye" value={thread.view_count} T={T} />}
          </div>
        </div>
      </div>
    </article>
  );
});

// ─── Reply Composer ───────────────────────────────────────────────────────────
function ReplyComposer({ threadId, parentReplyId, parentAuthor, session, onSubmitted, onCancel, T, isMobile = false }) {
  const getToken = useToken();
  const [body, setBody] = useState(parentAuthor ? `@${parentAuthor} ` : "");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [mediaItems, setMediaItems] = useState([]);
  const [previewMode, setPreviewMode] = useState(false);
  const textRef = useRef();
  const pasteRef = useRef(null);

  // @mention autocomplete state
  const [mentionQuery, setMentionQuery] = useState("");       // text after @
  const [mentionAnchor, setMentionAnchor] = useState(null);  // caret position at @
  const [mentionSuggestions, setMentionSuggestions] = useState([]);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [participants, setParticipants] = useState([]);
  const mentionOpen = mentionQuery !== null && mentionQuery !== undefined && mentionAnchor !== null;

  // Fetch thread participants once on mount
  useEffect(() => {
    (async () => {
      try {
        const token = await getToken();
        const replies = await sbFetch(`forum_replies?thread_id=eq.${threadId}&select=author_display_name,author_id`, {}, token).catch(() => []);
        const seen = new Set();
        const names = [];
        (replies || []).forEach(r => {
          const name = r.author_display_name;
          if (name && !seen.has(name) && r.author_id !== session?.user?.id) { seen.add(name); names.push(name); }
        });
        setParticipants(names);
      } catch {}
    })();
  }, [threadId]); // eslint-disable-line

  const handleBodyChange = (e) => {
    const val = e.target.value;
    setBody(val);
    const pos = e.target.selectionStart;
    // Find if cursor is in an @mention
    const textUpToCursor = val.slice(0, pos);
    const match = textUpToCursor.match(/@([\w\s.]*)$/);
    if (match) {
      setMentionQuery(match[1]);
      setMentionAnchor(pos - match[0].length);
      setMentionIndex(0);
      const q = match[1].toLowerCase();
      setMentionSuggestions(participants.filter(n => n.toLowerCase().includes(q)).slice(0, 6));
    } else {
      setMentionQuery(null);
      setMentionAnchor(null);
      setMentionSuggestions([]);
    }
  };

  const insertMention = (name) => {
    if (mentionAnchor === null) return;
    const before = body.slice(0, mentionAnchor);
    const after = body.slice(textRef.current?.selectionStart ?? mentionAnchor + 1 + mentionQuery.length);
    const inserted = `@${name} `;
    const newBody = before + inserted + after;
    setBody(newBody);
    setMentionQuery(null);
    setMentionAnchor(null);
    setMentionSuggestions([]);
    setTimeout(() => {
      if (textRef.current) {
        const cur = before.length + inserted.length;
        textRef.current.focus();
        textRef.current.setSelectionRange(cur, cur);
      }
    }, 0);
  };

  const handleKeyDown = (e) => {
    if (!mentionOpen || !mentionSuggestions.length) return;
    if (e.key === "ArrowDown") { e.preventDefault(); setMentionIndex(i => Math.min(i + 1, mentionSuggestions.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setMentionIndex(i => Math.max(i - 1, 0)); }
    else if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); insertMention(mentionSuggestions[mentionIndex]); }
    else if (e.key === "Escape") { setMentionQuery(null); setMentionAnchor(null); setMentionSuggestions([]); }
  };

  const submit = async () => {
    if (!body.trim() || body.trim().length < 3) return;
    setSubmitting(true); setError("");
    try {
      await sbFetch("forum_replies", {
        method: "POST",
        body: JSON.stringify({
          thread_id: threadId, parent_reply_id: parentReplyId || null,
          author_id: session.user.id,
          author_display_name: session.user.user_metadata?.full_name || session.user.email?.split("@")[0] || "Anonymous",
          body: body.trim(), media_urls: mediaItems.filter(m => m.url),
        })
      }, await getToken());
      setBody(""); setMediaItems([]);
      onSubmitted?.();
    } catch (err) { console.error(err); setError(err?.message || "Failed to post."); }
    finally { setSubmitting(false); }
  };

  return (
    <div style={{ fontFamily: "'IBM Plex Sans', sans-serif", position: "relative" }}>
      <div onFocusCapture={e => { e.currentTarget.style.borderColor = withAlpha(T.accent, 0.5); e.currentTarget.style.boxShadow = `0 0 0 3px ${withAlpha(T.accent, 0.1)}`; }} onBlurCapture={e => { e.currentTarget.style.borderColor = T.border; e.currentTarget.style.boxShadow = "none"; }} style={{ border: `1px solid ${T.border}`, borderRadius: R.lg, overflow: "visible", background: T.surface, position: "relative", transition: `border-color ${MOTION.fast}, box-shadow ${MOTION.fast}` }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "2px 6px 2px 0", borderBottom: `1px solid ${T.borderSubtle}`, background: withAlpha(T.text, 0.015), borderRadius: "14px 14px 0 0" }}>
          <MarkdownToolbar textareaRef={textRef} value={body} onChange={setBody} T={T} />
          <div style={{ display: "flex", background: T.mutedFill, borderRadius: 6, padding: 2, marginRight: 8 }}>
            <button onClick={() => setPreviewMode(false)} type="button" style={{ padding: "3px 10px", borderRadius: 4, border: "none", background: !previewMode ? T.surface : "transparent", color: !previewMode ? T.text : T.subtext, fontSize: 11.5, fontWeight: 600, cursor: "pointer" }}>Write</button>
            <button onClick={() => setPreviewMode(true)} type="button" style={{ padding: "3px 10px", borderRadius: 4, border: "none", background: previewMode ? T.surface : "transparent", color: previewMode ? T.text : T.subtext, fontSize: 11.5, fontWeight: 600, cursor: "pointer" }}>Preview</button>
          </div>
        </div>
        {previewMode
          ? <div style={{ padding: "12px 16px", minHeight: 100, fontSize: 14, lineHeight: 1.7, color: T.text }} dangerouslySetInnerHTML={{ __html: renderMarkdown(body) || "<span style='opacity:0.4'>Nothing yet…</span>" }} />
          : (
            <div style={{ position: "relative" }}>
              <textarea
                ref={textRef}
                value={body}
                onChange={handleBodyChange}
                onKeyDown={handleKeyDown}
                onPaste={e => { if (pasteRef.current) pasteRef.current(e); }}
                placeholder={parentAuthor ? `Reply to @${parentAuthor}…` : "Share your perspective…"}
                style={{ width: "100%", minHeight: 110, border: "none", outline: "none", padding: "12px 16px", fontSize: 14, color: T.text, background: "transparent", resize: "vertical", fontFamily: "inherit", lineHeight: 1.7, boxSizing: "border-box" }}
              />
              {/* @mention dropdown */}
              {mentionOpen && mentionSuggestions.length > 0 && (
                <div style={{ position: "absolute", bottom: "100%", left: 12, zIndex: 200, background: T.surface, border: `1px solid ${withAlpha(T.accent, 0.25)}`, borderRadius: 10, boxShadow: `0 8px 28px ${withAlpha(T.text, 0.15)}`, minWidth: 200, overflow: "hidden" }}>
                  <div style={{ padding: "6px 10px 4px", fontSize: 9, fontWeight: 800, color: T.muted, textTransform: "uppercase", letterSpacing: "0.07em", borderBottom: `1px solid ${withAlpha(T.text, 0.06)}` }}>Mention a participant</div>
                  {mentionSuggestions.map((name, i) => (
                    <button
                      key={name}
                      onMouseDown={e => { e.preventDefault(); insertMention(name); }}
                      style={{ display: "flex", alignItems: "center", gap: 8, width: "100%", padding: "8px 12px", border: "none", background: i === mentionIndex ? withAlpha(T.accent, 0.1) : "transparent", color: i === mentionIndex ? T.accent : T.text, cursor: "pointer", fontSize: 13, fontWeight: i === mentionIndex ? 700 : 500, textAlign: "left" }}
                    >
                      <Avatar name={name} size={22} T={T} />
                      <span>@{name}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )
        }
      </div>
      <div style={{ marginTop: 8 }}>
        <MediaUploader onFilesAdded={m => setMediaItems(p => [...p, m])} userId={session?.user?.id} token={session?.access_token} T={T} isMobile={isMobile} pasteHandlerRef={pasteRef} />
      </div>
      <MediaPreview items={mediaItems} T={T} />
      {participants.length > 0 && !mentionOpen && !previewMode && (
        <div style={{ marginTop: 6, fontSize: 11, color: T.muted }}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><Icon name="bulb" size={12} color={T.muted} /> Type <span style={{ fontWeight: 700, color: T.accent }}>@</span> to mention a participant</span>
        </div>
      )}
      <div style={{ display: "flex", gap: 8, marginTop: 10, justifyContent: "flex-end", alignItems: "center" }}>
        {error && <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5, color: T.red, flex: 1 }}><Icon name="alert" size={12} color={T.red} />{error}</span>}
        {onCancel && <button onClick={onCancel} type="button" style={{ padding: "8px 16px", background: "none", border: `1px solid ${withAlpha(T.text, 0.12)}`, borderRadius: 8, color: T.subtext, cursor: "pointer", fontSize: 13, fontWeight: 600 }}>Cancel</button>}
        <button onClick={submit} disabled={submitting || !body.trim()} type="button" style={{ height: 36, padding: "0 20px", ...primaryBtn(T), border: "none", borderRadius: R.sm, cursor: submitting || !body.trim() ? "not-allowed" : "pointer", fontSize: 13.5, fontWeight: 700, opacity: submitting || !body.trim() ? 0.4 : 1 }}>
          {submitting ? "Posting…" : "Post Reply"}
        </button>
      </div>
    </div>
  );
}

// ─── Reply Card ───────────────────────────────────────────────────────────────
const GhostAction = ({ icon, label, onClick, color, T, disabled }) => (
  <button
    onClick={onClick} disabled={disabled}
    onMouseEnter={e => { e.currentTarget.style.background = withAlpha(color || T.text, 0.07); }}
    onMouseLeave={e => { e.currentTarget.style.background = "transparent"; }}
    style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "5px 10px", background: "transparent", border: "none", borderRadius: R.sm, cursor: "pointer", color: color || T.subtext, fontSize: 12.5, fontWeight: 600, transition: `background ${MOTION.fast}` }}
  >
    <Icon name={icon} size={12} color="currentColor" strokeWidth={1.9} /> {label}
  </button>
);

const ReplyCard = memo(function ReplyCard({ reply, threadId, depth = 0, session, userVotes, onVote, onLoginRequired, onReplyPosted, onReplyDeleted, onReplyUpdated, T, isMobile = false, postIndex, totalPosts, refCallback, opAuthorId }) {
  const getToken = useToken();
  const [showComposer, setShowComposer] = useState(false);
  const [hov, setHov] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editBody, setEditBody] = useState(reply.body);
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState("");
  const editRef = useRef();
  const myVote = userVotes?.[reply.id] ?? 0;
  const isOwner = session?.user?.id && reply.author_id === session.user.id;
  const isOp = opAuthorId && reply.author_id === opAuthorId;

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await sbFetch(`forum_replies?id=eq.${reply.id}`, { method: "DELETE" }, await getToken());
      onReplyDeleted?.(reply.id);
    } catch (err) { console.error(err); setDeleting(false); setConfirmDelete(false); }
  };

  const handleEditSave = async () => {
    if (!editBody.trim()) return;
    setEditSaving(true); setEditError("");
    try {
      await sbFetch(`forum_replies?id=eq.${reply.id}`, {
        method: "PATCH",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({ body: editBody.trim() })
      }, await getToken());
      onReplyUpdated?.(reply.id, editBody.trim());
      setEditing(false);
    } catch (err) { console.error(err); setEditError(err?.message || "Save failed."); }
    finally { setEditSaving(false); }
  };

  const indent = isMobile ? 14 : 28;

  return (
    <div ref={refCallback} data-post-index={postIndex} style={{ marginLeft: depth > 0 ? indent : 0, position: "relative", fontFamily: "'IBM Plex Sans', sans-serif" }}>
      {depth > 0 && <div style={{ position: "absolute", left: -(indent / 2), top: -10, bottom: 18, width: 1.5, background: T.border, borderRadius: 2 }} />}
      <div
        onMouseEnter={() => setHov(true)} onMouseLeave={() => setHov(false)}
        style={{ background: T.surface, border: `1px solid ${hov ? T.borderStrong : T.border}`, borderRadius: R.lg, padding: isMobile ? "14px 16px" : "16px 20px", transition: `border-color ${MOTION.base}, box-shadow ${MOTION.base}`, boxShadow: hov ? elevate(T, 1) : "none" }}
      >
        {/* Header */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 12 }}>
          <div style={{ display: "flex", gap: 11, alignItems: "center", minWidth: 0 }}>
            <Avatar name={reply.author_display_name} size={isMobile ? 28 : 30} T={T} />
            <div style={{ minWidth: 0 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ fontSize: 14, fontWeight: 600, color: T.text, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{reply.author_display_name || "Anon"}</span>
                {isOp && <span style={{ fontSize: 11, fontWeight: 600, color: T.accent, background: withAlpha(T.accent, 0.1), padding: "1px 8px", borderRadius: R.pill }}>Author</span>}
              </div>
              <div style={{ fontSize: 12, color: T.muted, marginTop: 1 }}>{timeAgo(reply.created_at)}</div>
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
            {isOwner && !editing && (confirmDelete
              ? <>
                  <span style={{ fontSize: 12, color: T.muted }}>Delete this reply?</span>
                  <button onClick={handleDelete} disabled={deleting} style={{ padding: "5px 12px", background: T.red, color: "#fff", border: "none", borderRadius: R.sm, fontSize: 12, fontWeight: 700, cursor: "pointer" }}>{deleting ? "…" : "Delete"}</button>
                  <button onClick={() => setConfirmDelete(false)} style={{ padding: "5px 10px", background: "none", border: `1px solid ${T.border}`, borderRadius: R.sm, fontSize: 12, fontWeight: 600, color: T.subtext, cursor: "pointer" }}>Cancel</button>
                </>
              : <div style={{ display: "flex", gap: 2, opacity: hov || isMobile ? 1 : 0.55, transition: `opacity ${MOTION.fast}` }}>
                  <GhostAction icon="edit" label="Edit" T={T} onClick={() => { setEditing(true); setEditBody(reply.body); }} />
                  <GhostAction icon="trash" label="Delete" T={T} color={T.red} onClick={() => setConfirmDelete(true)} />
                </div>
            )}
            {postIndex != null && <span style={{ fontSize: 12, color: T.muted, fontFamily: "'IBM Plex Mono', monospace" }}>#{postIndex}</span>}
          </div>
        </div>

        {/* Body or edit mode */}
        {editing ? (
          <div style={{ marginBottom: 12 }}>
            <textarea
              ref={editRef} value={editBody} onChange={e => setEditBody(e.target.value)}
              style={{ width: "100%", minHeight: 110, border: `1px solid ${withAlpha(T.accent, 0.4)}`, borderRadius: R.md, padding: "12px 14px", fontSize: 14.5, color: T.text, background: T.bg, resize: "vertical", fontFamily: "inherit", lineHeight: 1.7, outline: "none", boxSizing: "border-box" }}
            />
            {editError && <div style={{ fontSize: 12.5, color: T.red, marginTop: 6 }}>{editError}</div>}
            <div style={{ display: "flex", gap: 8, marginTop: 10, justifyContent: "flex-end" }}>
              <button onClick={() => { setEditing(false); setEditError(""); }} style={{ padding: "8px 16px", background: "none", border: `1px solid ${T.border}`, borderRadius: R.sm, color: T.subtext, cursor: "pointer", fontSize: 13, fontWeight: 600 }}>Cancel</button>
              <button onClick={handleEditSave} disabled={editSaving || !editBody.trim()} style={{ padding: "8px 20px", ...primaryBtn(T), border: "none", borderRadius: R.sm, cursor: editSaving ? "not-allowed" : "pointer", fontSize: 13, fontWeight: 700, opacity: editSaving ? 0.6 : 1 }}>{editSaving ? "Saving…" : "Save"}</button>
            </div>
          </div>
        ) : (
          <>
            <div dangerouslySetInnerHTML={{ __html: renderMarkdown(reply.body) }} />
            <MediaPreview items={reply.media_urls || []} T={T} />
          </>
        )}

        {/* Footer */}
        {!editing && (
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 12 }}>
            <VoteButton upvotes={reply.upvotes} downvotes={reply.downvotes} userVote={myVote} onVote={session ? (v) => onVote(reply.id, "reply", v) : null} onLoginRequired={onLoginRequired} T={T} compact />
            {depth < 4 && session && (
              <GhostAction icon="reply" label="Reply" T={T} color={showComposer ? T.accent : undefined} onClick={() => setShowComposer(!showComposer)} />
            )}
          </div>
        )}

        {showComposer && !editing && (
          <div style={{ marginTop: 16, paddingTop: 16, borderTop: `1px solid ${T.borderSubtle}` }}>
            <ReplyComposer threadId={threadId} parentReplyId={reply.id} parentAuthor={reply.author_display_name} session={session} T={T} isMobile={isMobile} onSubmitted={() => { setShowComposer(false); onReplyPosted?.(); }} onCancel={() => setShowComposer(false)} />
          </div>
        )}
      </div>

      {reply.children?.map(child => (
        <div key={child.id} style={{ marginTop: 10 }}>
          <ReplyCard
            reply={child} threadId={threadId} depth={depth + 1} session={session}
            userVotes={userVotes} onVote={onVote} onLoginRequired={onLoginRequired}
            onReplyPosted={onReplyPosted} onReplyDeleted={onReplyDeleted} onReplyUpdated={onReplyUpdated}
            T={T} isMobile={isMobile} opAuthorId={opAuthorId}
          />
        </div>
      ))}
    </div>
  );
});

// ─── Premium Composer ─────────────────────────────────────────────────────────
// ─── Ticker Autocomplete ──────────────────────────────────────────────────────
function TickerAutocomplete({ value, onChange, inputStyle, T }) {
  const [suggestions, setSuggestions] = useState([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const debounceRef = useRef(null);
  const wrapperRef = useRef(null);

  // Close dropdown on outside click
  useEffect(() => {
    const handler = (e) => { if (wrapperRef.current && !wrapperRef.current.contains(e.target)) setOpen(false); };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  const fetchSuggestions = useCallback(async (q) => {
    if (!q || q.length < 1) { setSuggestions([]); setOpen(false); return; }
    setLoading(true);
    try {
      // Search by ticker prefix OR company name containing the query
      const url = `bhav_copy?or=(ticker.ilike.${encodeURIComponent(q + "%")},name.ilike.${encodeURIComponent("%" + q + "%")})&select=ticker,name&order=ticker.asc&limit=8`;
      const data = await sbFetch(url, {});
      // Deduplicate by ticker
      const seen = new Set();
      const unique = (Array.isArray(data) ? data : []).filter(r => { if (seen.has(r.ticker)) return false; seen.add(r.ticker); return true; });
      setSuggestions(unique);
      setOpen(unique.length > 0);
    } catch { setSuggestions([]); setOpen(false); }
    finally { setLoading(false); }
  }, []);

  const handleChange = (e) => {
    const val = e.target.value.toUpperCase();
    onChange(val);
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => fetchSuggestions(val), 220);
  };

  const handleSelect = (item) => {
    onChange(item.ticker);
    setSuggestions([]);
    setOpen(false);
  };

  return (
    <div ref={wrapperRef} style={{ position: "relative" }}>
      <input
        value={value}
        onChange={handleChange}
        onFocus={() => suggestions.length > 0 && setOpen(true)}
        placeholder="RELIANCE"
        autoComplete="off"
        style={{ ...inputStyle, fontFamily: "'IBM Plex Mono', monospace", fontWeight: 800, letterSpacing: "0.04em" }}
      />
      {open && (
        <div style={{
          position: "absolute", top: "calc(100% + 4px)", left: 0, right: 0,
          background: T.surface, border: `1px solid ${withAlpha(T.text, 0.12)}`,
          borderRadius: 10, boxShadow: `0 8px 28px ${withAlpha(T.text, 0.12)}`,
          zIndex: 2000, overflow: "hidden",
        }}>
          {loading && (
            <div style={{ padding: "10px 14px", fontSize: 12, color: T.muted }}>Searching…</div>
          )}
          {!loading && suggestions.map((item, i) => (
            <div
              key={item.ticker + i}
              onMouseDown={() => handleSelect(item)}
              style={{
                display: "flex", alignItems: "center", gap: 10,
                padding: "10px 14px", cursor: "pointer",
                borderBottom: i < suggestions.length - 1 ? `1px solid ${withAlpha(T.text, 0.06)}` : "none",
                transition: "background 0.1s",
              }}
              onMouseEnter={e => e.currentTarget.style.background = withAlpha(T.accent, 0.07)}
              onMouseLeave={e => e.currentTarget.style.background = "transparent"}
            >
              <span style={{ fontFamily: "'IBM Plex Mono', monospace", fontWeight: 800, fontSize: 12, color: T.accent, minWidth: 80 }}>{item.ticker}</span>
              <span style={{ fontSize: 12, color: T.subtext, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{item.name}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ThreadComposer({ session, T, onClose, onPosted }) {
  const { isMobile } = useViewport(); const getToken = useToken();
  const [step, setStep] = useState(1); // 1=basics, 2=thesis
  const [title, setTitle] = useState(""); const [ticker, setTicker] = useState(""); const [body, setBody] = useState("");
  const [thesisType, setThesisType] = useState("Bullish");
  const [tags, setTags] = useState([]);
  const [bullCase, setBullCase] = useState(""); const [bearCase, setBearCase] = useState("");
  const [risks, setRisks] = useState(""); const [targetPrice, setTargetPrice] = useState(""); const [timeHorizon, setTimeHorizon] = useState(""); const [expectedCagr, setExpectedCagr] = useState("");
  const [mediaItems, setMediaItems] = useState([]); const [submitting, setSubmitting] = useState(false); const [error, setError] = useState("");
  const [previewMode, setPreviewMode] = useState(false);
  const textRef = useRef();

  const submit = async () => {
    if (!title.trim() || !body.trim()) { setError("Title and analysis are required."); return; }
    setSubmitting(true); setError("");
    try {
      const payload = {
        author_id: session.user.id,
        author_display_name: session.user.user_metadata?.full_name || session.user.email?.split("@")[0] || "Anonymous",
        ticker: ticker.toUpperCase().trim() || null, title: title.trim(), body: body.trim(),
        tags, media_urls: mediaItems.filter(m => m.url),
        thesis_type: thesisType,
        bull_case: bullCase.trim() || null, bear_case: bearCase.trim() || null,
        risks: risks.trim() || null,
        target_price: targetPrice ? parseFloat(targetPrice) : null,
        time_horizon: timeHorizon.trim() || null,
        expected_cagr: expectedCagr ? parseFloat(expectedCagr) : null,
      };
      const res = await sbFetch("forum_threads", { method: "POST", headers: { Prefer: "return=representation" }, body: JSON.stringify(payload) }, await getToken());
      onPosted?.(Array.isArray(res) ? res[0] : res);
      onClose();
    } catch (err) { console.error(err); setError(err.message || "Publish failed."); }
    finally { setSubmitting(false); }
  };

  const inputStyle = { width: "100%", padding: "10px 13px", borderRadius: R.md, border: `1px solid ${T.border}`, background: T.surface, color: T.text, fontSize: 14, outline: "none", fontFamily: "inherit", boxSizing: "border-box" };
  const labelStyle = { fontSize: 12.5, fontWeight: 600, color: T.subtext, display: "block", marginBottom: 7 };

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(8,14,24,0.55)", backdropFilter: "blur(6px)", zIndex: 1000, display: "flex", alignItems: isMobile ? "flex-end" : "center", justifyContent: "center", padding: isMobile ? 0 : 24, fontFamily: "'IBM Plex Sans', sans-serif" }}>
      <div className="te-scale-in" style={{ background: T.bg, width: "100%", maxWidth: 820, maxHeight: isMobile ? "96vh" : "90vh", borderRadius: isMobile ? "18px 18px 0 0" : R.xl, display: "flex", flexDirection: "column", overflow: "hidden", border: `1px solid ${T.border}`, boxShadow: "0 30px 80px rgba(0,0,0,0.28)" }}>

        {/* Header */}
        <div style={{ padding: "16px 24px", background: T.surface, borderBottom: `1px solid ${T.border}`, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <h2 style={{ fontSize: isMobile ? 17 : 19, fontWeight: 600, color: T.text, margin: 0, letterSpacing: "-0.015em" }}>Publish an investment thesis</h2>
            <p style={{ fontSize: 12.5, color: T.muted, margin: "3px 0 0" }}>Structure your thesis like professional research.</p>
          </div>
          <button onClick={onClose} aria-label="Close" style={{ width: 32, height: 32, display: "inline-flex", alignItems: "center", justifyContent: "center", background: T.mutedFill, border: "none", borderRadius: R.sm, color: T.subtext, cursor: "pointer" }}><Icon name="close" size={13} strokeWidth={2} /></button>
        </div>

        {/* Step tabs */}
        <div style={{ display: "flex", gap: 0, borderBottom: `1px solid ${T.border}`, padding: "0 16px", background: T.surface }}>
          {[{ n: 1, label: "Basics" }, { n: 2, label: "Thesis" }].map(s => (
            <button key={s.n} onClick={() => setStep(s.n)} style={{ padding: "10px 20px", borderTop: "none", borderLeft: "none", borderRight: "none", background: "transparent", color: step === s.n ? T.accent : T.muted, fontSize: 13, fontWeight: step === s.n ? 600 : 500, cursor: "pointer", borderBottom: step === s.n ? `2px solid ${T.accent}` : "2px solid transparent", marginBottom: -1 }}>
              {s.n}. {s.label}
            </button>
          ))}
        </div>

        {/* Content */}
        <div style={{ flex: 1, overflowY: "auto", padding: isMobile ? "18px 16px" : "24px 28px" }}>
          {error && <div style={{ marginBottom: 16, padding: "10px 14px", background: withAlpha(T.red, 0.08), border: `1px solid ${withAlpha(T.red, 0.25)}`, borderRadius: R.sm, color: T.red, fontSize: 13, display: "flex", alignItems: "center", gap: 8 }}><Icon name="alert" size={13} color={T.red} />{error}</div>}

          {step === 1 && (
            <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
              <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr", gap: 16 }}>
                <div>
                  <label style={labelStyle}>Ticker</label>
                  <TickerAutocomplete value={ticker} onChange={setTicker} inputStyle={inputStyle} T={T} />
                </div>
                <div>
                  <label style={labelStyle}>Thesis Type</label>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {THESIS_TYPES.map(type => {
                      const color = type === "Bullish" ? T.green : type === "Bearish" ? T.red : T.accent;
                      return (
                        <button key={type} onClick={() => setThesisType(type)} type="button" style={{ display: "inline-flex", alignItems: "center", gap: 5, padding: "6px 12px", borderRadius: R.pill, border: `1px solid ${thesisType === type ? withAlpha(color, 0.5) : T.border}`, background: thesisType === type ? withAlpha(color, 0.1) : T.surface, color: thesisType === type ? color : T.subtext, fontSize: 12.5, fontWeight: 600, cursor: "pointer" }}>
                          {THESIS_ICON[type] && <Icon name={THESIS_ICON[type]} size={11} color="currentColor" strokeWidth={2.2} />}{type}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div>
                <label style={labelStyle}>Headline</label>
                <input value={title} onChange={e => setTitle(e.target.value)} placeholder="A compelling one-line investment case…" style={{ ...inputStyle, fontSize: isMobile ? 15 : 16.5, fontWeight: 600, letterSpacing: "-0.01em" }} />
              </div>

              <div>
                <label style={labelStyle}>Tags</label>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {["Thesis", "Risk", "Fundamental", "Technical", "Macro", "News"].map(tag => (
                    <button key={tag} onClick={() => setTags(p => p.includes(tag) ? p.filter(t => t !== tag) : [...p, tag])} type="button" style={{ padding: "5px 12px", borderRadius: R.pill, border: `1px solid ${tags.includes(tag) ? withAlpha(T.accent, 0.5) : T.border}`, background: tags.includes(tag) ? T.accentFill : T.surface, color: tags.includes(tag) ? T.accent : T.subtext, fontSize: 12.5, fontWeight: 600, cursor: "pointer" }}>#
                      {tag}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                  <label style={{ ...labelStyle, marginBottom: 0 }}>Analysis</label>
                  <div style={{ display: "flex", background: T.mutedFill, borderRadius: 6, padding: 2 }}>
                    <button onClick={() => setPreviewMode(false)} type="button" style={{ padding: "3px 10px", borderRadius: 4, border: "none", background: !previewMode ? T.surface : "transparent", color: !previewMode ? T.text : T.subtext, fontSize: 11.5, fontWeight: 600, cursor: "pointer" }}>Write</button>
                    <button onClick={() => setPreviewMode(true)} type="button" style={{ padding: "3px 10px", borderRadius: 4, border: "none", background: previewMode ? T.surface : "transparent", color: previewMode ? T.text : T.subtext, fontSize: 11.5, fontWeight: 600, cursor: "pointer" }}>Preview</button>
                  </div>
                </div>
                <div style={{ border: `1px solid ${T.border}`, borderRadius: R.md, overflow: "hidden", background: T.surface }}>
                  <div style={{ borderBottom: `1px solid ${T.borderSubtle}`, background: withAlpha(T.text, 0.015) }}><MarkdownToolbar textareaRef={textRef} value={body} onChange={setBody} T={T} /></div>
                  {previewMode
                    ? <div style={{ padding: "14px 16px", minHeight: 180, fontSize: 14, lineHeight: 1.7, color: T.text }} dangerouslySetInnerHTML={{ __html: renderMarkdown(body) || "<span style='opacity:0.4'>Empty</span>" }} />
                    : <textarea ref={textRef} value={body} onChange={e => setBody(e.target.value)} placeholder="Your detailed investment analysis, supported by data and reasoning…" style={{ width: "100%", minHeight: 200, border: "none", outline: "none", padding: "14px 16px", fontSize: 14, color: T.text, background: "transparent", resize: "vertical", fontFamily: "inherit", lineHeight: 1.7, boxSizing: "border-box" }} />
                  }
                </div>
              </div>

              <MediaUploader onFilesAdded={m => setMediaItems(p => [...p, m])} userId={session?.user?.id} token={session?.access_token} T={T} isMobile={isMobile} />
              <MediaPreview items={mediaItems} T={T} />
            </div>
          )}

          {step === 2 && (
            <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
              <div style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: R.md, padding: 18 }}>
                <p style={{ fontSize: 12.5, color: T.muted, margin: "0 0 16px", lineHeight: 1.6 }}>Structure your thesis like a professional research note. Fill as many sections as relevant — this dramatically increases post quality and discoverability.</p>
                {[
                  { label: "Bull Case", val: bullCase, set: setBullCase, placeholder: "Key reasons why this investment should work…", color: T.green },
                  { label: "Bear Case", val: bearCase, set: setBearCase, placeholder: "Key risks or reasons this may not work…", color: T.red },
                  { label: "Key Risks", val: risks, set: setRisks, placeholder: "Regulatory, competitive, macro, execution risks…", color: T.amber },
                ].map(({ label, val, set, placeholder, color }) => (
                  <div key={label} style={{ marginBottom: 16 }}>
                    <label style={{ ...labelStyle, color, display: "flex", alignItems: "center", gap: 6 }}><span style={{ width: 3, height: 12, borderRadius: 2, background: color }} />{label}</label>
                    <textarea value={val} onChange={e => set(e.target.value)} placeholder={placeholder} style={{ ...inputStyle, minHeight: 80, resize: "vertical", lineHeight: 1.6 }} />
                  </div>
                ))}
              </div>

              {/* Price targets */}
              <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr 1fr", gap: 14 }}>
                <div>
                  <label style={labelStyle}>Target Price (₹)</label>
                  <input value={targetPrice} onChange={e => setTargetPrice(e.target.value)} placeholder="e.g. 3200" type="number" style={{ ...inputStyle, fontFamily: "'IBM Plex Mono', monospace" }} />
                </div>
                <div>
                  <label style={labelStyle}>Time Horizon</label>
                  <input value={timeHorizon} onChange={e => setTimeHorizon(e.target.value)} placeholder="e.g. 12–18 months" style={inputStyle} />
                </div>
                <div>
                  <label style={labelStyle}>Expected CAGR (%)</label>
                  <input value={expectedCagr} onChange={e => setExpectedCagr(e.target.value)} placeholder="e.g. 24" type="number" style={{ ...inputStyle, fontFamily: "'IBM Plex Mono', monospace" }} />
                </div>
              </div>

              {/* Summary preview */}
              {(ticker || title) && (
                <div style={{ background: T.surface, border: `1px solid ${withAlpha(T.text, 0.08)}`, borderRadius: 12, padding: 16 }}>
                  <div style={{ fontSize: 12, fontWeight: 600, color: T.muted, marginBottom: 12 }}>Preview in the feed</div>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
                    {ticker && <TickerBadge ticker={ticker} T={T} />}
                    <ThesisTypeBadge type={thesisType} T={T} />
                  </div>
                  <div style={{ fontSize: 16, fontWeight: 600, color: T.text, marginBottom: 6 }}>{title || "Your headline…"}</div>
                  <div style={{ fontSize: 13, color: T.subtext, lineHeight: 1.55 }}>{stripMarkdown(body).slice(0, 120) || "Your analysis preview…"}</div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div style={{ padding: isMobile ? "12px 16px" : "14px 24px", borderTop: `1px solid ${T.border}`, display: "flex", justifyContent: "space-between", alignItems: "center", background: T.surface }}>
          <div style={{ display: "flex", gap: 8 }}>
            {step > 1 && <button onClick={() => setStep(s => s - 1)} type="button" style={{ height: 38, padding: "0 18px", background: T.surface, border: `1px solid ${T.border}`, borderRadius: R.md, color: T.subtext, cursor: "pointer", fontSize: 13, fontWeight: 600 }}>← Back</button>}
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            {step < 2
              ? <button onClick={() => setStep(s => s + 1)} type="button" style={{ height: 38, padding: "0 22px", ...primaryBtn(T), border: "none", borderRadius: R.md, fontSize: 13.5, fontWeight: 600, cursor: "pointer" }}>Continue →</button>
              : <button onClick={submit} disabled={submitting} type="button" style={{ height: 38, padding: "0 24px", ...primaryBtn(T), border: "none", borderRadius: R.md, fontSize: 13.5, fontWeight: 600, cursor: "pointer", opacity: submitting ? 0.6 : 1 }}>{submitting ? "Publishing…" : "Publish thesis"}</button>
            }
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── Case card (bull / bear / risks) ──────────────────────────────────────────
function CaseCard({ id, title, icon, color, text, T, span }) {
  return (
    <div id={id} style={{ gridColumn: span ? "1 / -1" : "auto", background: withAlpha(color, 0.04), border: `1px solid ${T.border}`, boxShadow: `inset 3px 0 0 ${color}`, borderRadius: R.md, padding: "14px 18px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8, fontSize: 13.5, fontWeight: 600, color }}>
        <Icon name={icon} size={13} color={color} strokeWidth={2.3} />{title}
      </div>
      <div dangerouslySetInnerHTML={{ __html: renderMarkdown(text) }} />
    </div>
  );
}

// ─── Thesis article ───────────────────────────────────────────────────────────
function ThesisArticle({ thread, T, isMobile, onTickerClick, myVote, onVote, onToggleBookmark, onLoginRequired, session }) {
  const railColor = (TAG_META[thread.thesis_type] || {}).color || T.accent;
  const words = [thread.body, thread.bull_case, thread.bear_case, thread.risks].join(" ").split(/\s+/).filter(Boolean).length;
  const mins = Math.max(1, Math.round(words / 210));
  const pad = isMobile ? "0 18px" : "0 44px";
  const metrics = [
    thread.target_price ? { icon: "target", label: "Target price", value: `₹${Number(thread.target_price).toLocaleString("en-IN")}` } : null,
    thread.time_horizon ? { icon: "clock", label: "Time horizon", value: thread.time_horizon } : null,
    thread.expected_cagr ? { icon: "trendUp", label: "Expected CAGR", value: `~${thread.expected_cagr}%`, color: T.green } : null,
  ].filter(Boolean);
  const hasCases = thread.bull_case || thread.bear_case || thread.risks;

  return (
    <article
      style={{
        background: T.surface, border: `1px solid ${T.border}`, borderRadius: R.lg, boxShadow: elevate(T, 1),
        overflow: "hidden", marginBottom: 16, fontFamily: "'IBM Plex Sans', sans-serif",
      }}
    >
      <div style={{ height: 3, background: `linear-gradient(90deg, ${withAlpha(railColor, 0.8)}, ${withAlpha(railColor, 0)} 80%)` }} />

      <header style={{ padding: isMobile ? "20px 18px 0" : "34px 44px 0" }}>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
          {thread.ticker && <TickerBadge ticker={thread.ticker} T={T} onTickerClick={onTickerClick} size="lg" />}
          {thread.thesis_type && <ThesisTypeBadge type={thread.thesis_type} T={T} />}
          {(thread.tags || []).map(tag => (
            <span key={tag} style={{ fontSize: 12.5, fontWeight: 500, color: T.muted }}>#{tag.toLowerCase()}</span>
          ))}
        </div>
        <h1 style={{ margin: "16px 0 18px", fontSize: isMobile ? 22 : 30, lineHeight: 1.22, fontWeight: 600, letterSpacing: "-0.022em", color: T.text, fontFamily: SERIF, maxWidth: 880 }}>
          {thread.title}
        </h1>
        <div style={{ display: "flex", alignItems: "center", gap: 12, paddingBottom: 22 }}>
          <Avatar name={thread.author_display_name} size={36} T={T} />
          <div>
            <div style={{ fontSize: 14.5, fontWeight: 600, color: T.text }}>{thread.author_display_name || "Anonymous"}</div>
            <div style={{ fontSize: 13, color: T.muted, marginTop: 1 }}>{timeAgo(thread.created_at)}, {mins} min read</div>
          </div>
        </div>
      </header>

      {metrics.length > 0 && (
        <div style={{ padding: pad, marginBottom: 8 }}>
          <div style={{ display: "grid", gridTemplateColumns: `repeat(${isMobile ? 1 : metrics.length}, 1fr)`, border: `1px solid ${T.border}`, borderRadius: R.lg, overflow: "hidden", background: T.bg }}>
            {metrics.map((m, i) => (
              <div key={m.label} style={{ padding: "14px 20px", borderLeft: !isMobile && i > 0 ? `1px solid ${T.border}` : "none", borderTop: isMobile && i > 0 ? `1px solid ${T.border}` : "none" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12.5, color: T.subtext, marginBottom: 6 }}>
                  <Icon name={m.icon} size={12} color={T.muted} /> {m.label}
                </div>
                <div style={{ fontSize: isMobile ? 19 : 22, fontWeight: 600, color: m.color || T.text, fontFamily: MONO, letterSpacing: "-0.02em" }}>{m.value}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div style={{ padding: isMobile ? "20px 18px 4px" : "26px 44px 4px", maxWidth: 940 }}>
        <div dangerouslySetInnerHTML={{ __html: renderMarkdown(thread.body, { article: true }) }} />
        <MediaPreview items={thread.media_urls || []} T={T} />
      </div>

      {hasCases && (
        <section id="h-cases" style={{ padding: isMobile ? "20px 18px 4px" : "22px 44px 4px", scrollMarginTop: 24 }}>
          <h2 style={{ margin: "0 0 14px", fontSize: 18, fontWeight: 600, letterSpacing: "-0.012em", color: T.text, fontFamily: SERIF }}>Bull, bear and risks</h2>
          <div style={{ display: "grid", gridTemplateColumns: isMobile || !(thread.bull_case && thread.bear_case) ? "1fr" : "1fr 1fr", gap: 14 }}>
            {thread.bull_case && <CaseCard title="Bull case" icon="trendUp" color={T.green} text={thread.bull_case} T={T} />}
            {thread.bear_case && <CaseCard title="Bear case" icon="trendDown" color={T.red} text={thread.bear_case} T={T} />}
            {thread.risks && <CaseCard title="Key risks" icon="alert" color={T.amber} text={thread.risks} T={T} span />}
          </div>
        </section>
      )}

      <footer style={{ margin: isMobile ? "20px 18px 0" : "26px 44px 0", padding: "16px 0 20px", borderTop: `1px solid ${T.border}`, display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <VoteButton upvotes={thread.upvotes} downvotes={thread.downvotes} userVote={myVote} onVote={session ? onVote : null} onLoginRequired={onLoginRequired} T={T} />
        <BookmarkButton isSaved={!!thread.is_saved} onToggle={session ? onToggleBookmark : null} onLoginRequired={onLoginRequired} T={T} />
        <div style={{ marginLeft: "auto", display: "flex", gap: 16 }}>
          <StatPill icon="message" value={thread.reply_count || 0} T={T} />
          {thread.view_count > 0 && <StatPill icon="eye" value={thread.view_count} T={T} />}
        </div>
      </footer>
    </article>
  );
}

// ─── Sticky rail: contents + join-the-discussion nudge (desktop only) ─────────
function ThesisRail({ thread, replyCount, T, onJoin }) {
  const heads = useMemo(() => extractHeadings(thread.body), [thread.body]);
  const items = [
    ...heads,
    ...((thread.bull_case || thread.bear_case || thread.risks) ? [{ id: "h-cases", text: "Bull, bear and risks" }] : []),
    { id: "discussion", text: `Discussion (${replyCount})` },
  ];
  const [active, setActive] = useState(items[0]?.id);

  useEffect(() => {
    const els = items.map(i => document.getElementById(i.id)).filter(Boolean);
    if (!els.length) return;
    const io = new IntersectionObserver(entries => {
      const hit = entries.filter(e => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
      if (hit) setActive(hit.target.id);
    }, { rootMargin: "-8% 0px -70% 0px" });
    els.forEach(e => io.observe(e));
    return () => io.disconnect();
  }, [thread.id, items.length]); // eslint-disable-line

  const go = id => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });

  return (
    <aside style={{ position: "sticky", top: 24, display: "flex", flexDirection: "column", gap: 16, fontFamily: "'IBM Plex Sans', sans-serif" }}>
      <nav style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: R.lg, padding: "14px 8px 8px", boxShadow: elevate(T, 1) }}>
        <div style={{ fontSize: 12, fontWeight: 600, color: T.muted, padding: "0 12px 8px" }}>In this thesis</div>
        {items.map(it => {
          const on = active === it.id;
          return (
            <button key={it.id} onClick={() => go(it.id)}
              onMouseEnter={e => { if (!on) e.currentTarget.style.color = T.text; }}
              onMouseLeave={e => { if (!on) e.currentTarget.style.color = T.muted; }}
              style={{ display: "block", width: "100%", textAlign: "left", padding: "7px 12px", border: "none", background: "transparent", cursor: "pointer", fontSize: 13, lineHeight: 1.45, color: on ? T.text : T.muted, fontWeight: on ? 600 : 500, borderLeft: `2px solid ${on ? T.accent : "transparent"}`, transition: `color ${MOTION.fast}, border-color ${MOTION.fast}` }}>
              {it.text}
            </button>
          );
        })}
      </nav>

      <div style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: R.lg, padding: "18px 18px 16px", boxShadow: elevate(T, 1) }}>
        <div style={{ fontSize: 14, fontWeight: 600, color: T.text, marginBottom: 6, fontFamily: SERIF }}>Agree or disagree?</div>
        <div style={{ fontSize: 13, color: T.muted, lineHeight: 1.55, marginBottom: 14 }}>
          Share your view, or challenge the assumptions. The best replies add a number or a source.
        </div>
        <button onClick={onJoin} style={{ width: "100%", padding: "10px 14px", ...primaryBtn(T), border: "none", borderRadius: R.sm, fontSize: 13.5, fontWeight: 700, cursor: "pointer" }}>
          Add your take
        </button>
      </div>
    </aside>
  );
}

// ─── Thread View: render ──────────────────────────────────────────────────────
function ThreadViewBody({ thread, replies, loadingReplies, displayedReplies, replySort, setReplySort, session, userVotes, myThreadVote, T, isMobile, wide, isAuthor, confirmDeleteThread, setConfirmDeleteThread, deletingThread, onBack, onLoginRequired, onTickerClick, handleVote, handleToggleBookmark, handleDeleteThread, loadReplies, setReplies, addToast, setShowEditComposer }) {
  const sorts = [{ id: "oldest", label: "Oldest" }, { id: "newest", label: "Newest" }, { id: "top", label: "Top" }];
  const ghost = (extra = {}) => ({ display: "inline-flex", alignItems: "center", gap: 6, padding: "7px 14px", background: "transparent", border: `1px solid ${T.border}`, borderRadius: R.sm, color: T.subtext, cursor: "pointer", fontSize: 13, fontWeight: 600, transition: `border-color ${MOTION.fast}, color ${MOTION.fast}, background ${MOTION.fast}`, ...extra });

  return (
    <>
      {/* Back + author actions */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
        <button
          onClick={onBack}
          style={{ display: "inline-flex", alignItems: "center", gap: 8, padding: "7px 14px 7px 10px", background: T.surface, border: `1px solid ${T.border}`, borderRadius: R.pill, color: T.subtext, cursor: "pointer", fontSize: 13, fontWeight: 600, transition: `color ${MOTION.fast}, border-color ${MOTION.fast}` }}
          onMouseEnter={e => { e.currentTarget.style.color = T.text; e.currentTarget.style.borderColor = T.borderStrong; }}
          onMouseLeave={e => { e.currentTarget.style.color = T.subtext; e.currentTarget.style.borderColor = T.border; }}
        >
          <span style={{ display: "inline-flex", transform: "rotate(180deg)" }}><Icon name="chevronRight" size={11} strokeWidth={2.2} /></span>
          All theses
        </button>
        {isAuthor && (
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <button
              onClick={() => setShowEditComposer(true)} style={ghost()}
              onMouseEnter={e => { e.currentTarget.style.borderColor = T.borderStrong; e.currentTarget.style.color = T.text; }}
              onMouseLeave={e => { e.currentTarget.style.borderColor = T.border; e.currentTarget.style.color = T.subtext; }}
            >
              <Icon name="edit" size={12} strokeWidth={2} /> Edit
            </button>
            {confirmDeleteThread
              ? <>
                  <button onClick={handleDeleteThread} disabled={deletingThread} style={{ padding: "7px 14px", background: T.red, color: "#fff", border: "none", borderRadius: R.sm, cursor: "pointer", fontSize: 13, fontWeight: 700 }}>{deletingThread ? "…" : "Confirm delete"}</button>
                  <button onClick={() => setConfirmDeleteThread(false)} style={ghost()}>Cancel</button>
                </>
              : <button
                  onClick={() => setConfirmDeleteThread(true)}
                  style={ghost({ color: T.red, borderColor: withAlpha(T.red, 0.25) })}
                  onMouseEnter={e => { e.currentTarget.style.background = withAlpha(T.red, 0.07); }}
                  onMouseLeave={e => { e.currentTarget.style.background = "transparent"; }}
                >
                  <Icon name="trash" size={12} strokeWidth={2} /> Delete
                </button>
            }
          </div>
        )}
      </div>

      <div style={{ display: "grid", gridTemplateColumns: wide ? "minmax(0,1fr) 300px" : "minmax(0,1fr)", gap: 24, alignItems: "start" }}>
        <div style={{ minWidth: 0 }}>
          <ThesisArticle
            thread={thread} T={T} isMobile={isMobile} session={session}
            onTickerClick={onTickerClick} onLoginRequired={onLoginRequired}
            myVote={myThreadVote} onVote={(v) => handleVote(thread.id, "thread", v)}
            onToggleBookmark={handleToggleBookmark}
          />

          {/* Reply composer */}
          {session && (
            <div id="discussion" style={{ scrollMarginTop: 24, background: T.surface, border: `1px solid ${T.border}`, borderRadius: R.lg, padding: isMobile ? "16px" : "18px 22px", marginBottom: 20, boxShadow: elevate(T, 1) }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
                <Avatar name={session.user.user_metadata?.full_name || session.user.email} size={30} T={T} />
                <div style={{ fontSize: 14.5, fontWeight: 600, color: T.text, fontFamily: SERIF }}>Add to the discussion</div>
              </div>
              <ReplyComposer threadId={thread.id} session={session} T={T} isMobile={isMobile} onSubmitted={() => { loadReplies(); addToast("Reply posted"); }} />
            </div>
          )}

          {/* Replies */}
          {(replies.length > 0 || loadingReplies) && (
            <section>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
                <h2 style={{ margin: 0, fontSize: 17, fontWeight: 600, color: T.text, fontFamily: SERIF, letterSpacing: "-0.01em" }}>
                  {replies.length} {replies.length === 1 ? "reply" : "replies"}
                </h2>
                <div style={{ display: "flex", background: T.mutedFill, borderRadius: R.sm, padding: 3 }}>
                  {sorts.map(s => (
                    <button key={s.id} onClick={() => setReplySort(s.id)} style={{ padding: "5px 13px", borderRadius: R.xs, border: "none", background: replySort === s.id ? T.surface : "transparent", color: replySort === s.id ? T.text : T.subtext, boxShadow: replySort === s.id ? elevate(T, 1) : "none", fontSize: 12.5, fontWeight: 600, cursor: "pointer", transition: `background ${MOTION.fast}, color ${MOTION.fast}` }}>{s.label}</button>
                  ))}
                </div>
              </div>

              {loadingReplies ? [1, 2].map(i => <SkeletonCard key={i} T={T} />) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  {displayedReplies.map((reply, idx) => (
                    <ReplyCard
                      key={reply.id} reply={reply} threadId={thread.id} session={session}
                      userVotes={userVotes} onVote={handleVote} onLoginRequired={onLoginRequired}
                      T={T} isMobile={isMobile} postIndex={idx + 2} totalPosts={1 + replies.length}
                      opAuthorId={thread.author_id}
                      onReplyPosted={() => { loadReplies(); }}
                      onReplyDeleted={(id) => setReplies(rs => rs.filter(r => r.id !== id))}
                      onReplyUpdated={(id, newBody) => setReplies(rs => rs.map(r => r.id === id ? { ...r, body: newBody } : r))}
                    />
                  ))}
                </div>
              )}
            </section>
          )}

          {session && replies.length === 0 && !loadingReplies && (
            <div style={{ textAlign: "center", padding: "28px 24px", border: `1px dashed ${T.borderStrong}`, borderRadius: R.xl, color: T.muted, fontSize: 14 }}>
              No replies yet. Add the first take above.
            </div>
          )}

          {!session && (
            <div id="discussion" style={{ scrollMarginTop: 24, textAlign: "center", padding: "36px 28px", background: T.surface, borderRadius: R.xl, border: `1px solid ${T.border}`, boxShadow: elevate(T, 1) }}>
              <div style={{ fontFamily: SERIF, fontSize: 17, fontWeight: 600, color: T.text, marginBottom: 6 }}>Join the discussion</div>
              <div style={{ fontSize: 14, color: T.muted, marginBottom: 18 }}>Log in to reply, vote and save theses.</div>
              <button onClick={onLoginRequired} style={{ padding: "10px 28px", ...primaryBtn(T), border: "none", borderRadius: R.sm, fontSize: 14, fontWeight: 700, cursor: "pointer" }}>Log in to reply</button>
            </div>
          )}
        </div>

        {wide && (
          <ThesisRail
            thread={thread} replyCount={replies.length} T={T}
            onJoin={() => document.getElementById("discussion")?.scrollIntoView({ behavior: "smooth", block: "start" })}
          />
        )}
      </div>
    </>
  );
}

// ─── Thread View ──────────────────────────────────────────────────────────────
function ThreadView({ thread: initialThread, session, onBack, onLoginRequired, onTickerClick, addToast, T }) {
  const { isMobile, isTablet } = useViewport(); const wide = !isMobile && !isTablet; const getToken = useToken();
  const [thread, setThread] = useState(initialThread);
  const [replies, setReplies] = useState([]);
  const [loadingReplies, setLoadingReplies] = useState(true);
  const [showReplyComposer, setShowReplyComposer] = useState(false);
  const [userVotes, setUserVotes] = useState({});
  const [myThreadVote, setMyThreadVote] = useState(0);
  const [replySort, setReplySort] = useState("oldest");
  const [showEditComposer, setShowEditComposer] = useState(false);
  const [confirmDeleteThread, setConfirmDeleteThread] = useState(false);
  const [deletingThread, setDeletingThread] = useState(false);
  const isAuthor = session?.user?.id && thread.author_id === session.user.id;

  const displayedReplies = useMemo(() => {
    let sorted = [...replies];
    if (replySort === "newest") sorted.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    else if (replySort === "top") sorted.sort((a, b) => (b.upvotes || 0) - (a.upvotes || 0));
    else sorted.sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
    const roots = []; const byId = new Map(sorted.map(r => [r.id, { ...r, children: [] }]));
    byId.forEach(r => { if (r.parent_reply_id && byId.has(r.parent_reply_id)) byId.get(r.parent_reply_id).children.push(r); else roots.push(r); });
    return roots;
  }, [replies, replySort]);

  const loadReplies = useCallback(async () => {
    setLoadingReplies(true);
    try {
      const data = await sbFetch(`forum_replies?thread_id=eq.${thread.id}&order=created_at.asc`, {}, await getToken());
      setReplies(Array.isArray(data) ? data : []);
      if (session && data.length) {
        const votes = await sbFetch(`forum_votes?user_id=eq.${session.user.id}&target_type=eq.reply&target_id=in.(${data.map(r => r.id).join(",")})`, {}, await getToken()).catch(() => []);
        const vmap = {}; votes.forEach(v => vmap[v.target_id] = v.vote); setUserVotes(vmap);
        const tv = await sbFetch(`forum_votes?user_id=eq.${session.user.id}&target_id=eq.${thread.id}&target_type=eq.thread`, {}, await getToken()).catch(() => []);
        setMyThreadVote(tv?.[0]?.vote ?? 0);
      }
    } catch (err) { console.error(err); }
    finally { setLoadingReplies(false); }
  }, [thread.id, session, getToken]);

  useEffect(() => { loadReplies(); }, [loadReplies]);

  useEffect(() => {
    const ch1 = supabase.channel(`thread:${thread.id}`).on("postgres_changes", { event: "UPDATE", schema: "public", table: "forum_threads", filter: `id=eq.${thread.id}` }, p => setThread(t => ({ ...t, ...p.new }))).subscribe();
    const ch2 = supabase.channel(`replies:${thread.id}`).on("postgres_changes", { event: "*", schema: "public", table: "forum_replies", filter: `thread_id=eq.${thread.id}` }, () => loadReplies()).subscribe();
    return () => { supabase.removeChannel(ch1); supabase.removeChannel(ch2); };
  }, [thread.id, loadReplies]);

  const handleVote = useCallback(async (tid, ty, vote) => {
    if (!session) return;
    const prev = ty === "thread" ? myThreadVote : (userVotes[tid] ?? 0);
    const newVote = prev === vote ? 0 : vote;
    if (ty === "thread") {
      setMyThreadVote(newVote);
      const upDelta = (newVote === 1 ? 1 : 0) - (prev === 1 ? 1 : 0);
      const downDelta = (newVote === -1 ? 1 : 0) - (prev === -1 ? 1 : 0);
      setThread(t => ({ ...t, upvotes: Math.max(0, (t.upvotes || 0) + upDelta), downvotes: Math.max(0, (t.downvotes || 0) + downDelta) }));
    } else {
      const upDelta = (newVote === 1 ? 1 : 0) - (prev === 1 ? 1 : 0);
      const downDelta = (newVote === -1 ? 1 : 0) - (prev === -1 ? 1 : 0);
      setUserVotes(v => ({ ...v, [tid]: newVote }));
      setReplies(rs => rs.map(r => r.id !== tid ? r : { ...r, upvotes: Math.max(0, (r.upvotes || 0) + upDelta), downvotes: Math.max(0, (r.downvotes || 0) + downDelta) }));
    }
    try {
      const targetId = ty === "thread" ? thread.id : tid;
      if (newVote === 0) {
        await sbFetch(`forum_votes?user_id=eq.${session.user.id}&target_id=eq.${targetId}&target_type=eq.${ty}`, { method: "DELETE" }, await getToken());
      } else {
        await sbFetch("forum_votes", { method: "POST", headers: { Prefer: "resolution=merge-duplicates" }, body: JSON.stringify({ user_id: session.user.id, target_id: targetId, target_type: ty, vote: newVote }) }, await getToken());
      }
    } catch (err) { console.error("Vote failed:", err); }
  }, [session, myThreadVote, userVotes, thread.id, getToken]);

  const handleDeleteThread = async () => {
    setDeletingThread(true);
    try {
      await sbFetch(`forum_threads?id=eq.${thread.id}`, { method: "DELETE" }, await getToken());
      addToast("Thread deleted.");
      onBack();
    } catch (err) { console.error(err); setDeletingThread(false); setConfirmDeleteThread(false); }
  };

  const handleToggleBookmark = useCallback(async () => {
    if (!session) return;
    const prevSaved = !!thread.is_saved;
    const nextSaved = !prevSaved;
    setThread(t => ({ ...t, is_saved: nextSaved }));
    try {
      const token = await getToken();
      if (nextSaved) {
        await sbFetch("forum_bookmarks", {
          method: "POST",
          headers: { Prefer: "resolution=merge-duplicates" },
          body: JSON.stringify({ user_id: session.user.id, thread_id: thread.id }),
        }, token);
        addToast("Saved to bookmarks.");
      } else {
        await sbFetch(`forum_bookmarks?user_id=eq.${session.user.id}&thread_id=eq.${thread.id}`, { method: "DELETE" }, token);
        addToast("Removed from saved.");
      }
    } catch (err) {
      console.error("Bookmark update failed:", err);
      setThread(t => ({ ...t, is_saved: prevSaved }));
      addToast("Could not update saved posts.", "error");
    }
  }, [session, thread.id, thread.is_saved, getToken, addToast]);

  return (
    <div style={{ flex: 1, overflowY: "auto", background: T.bg, fontFamily: "'IBM Plex Sans', sans-serif" }}>
      <div style={{ maxWidth: 1440, margin: "0 auto", padding: isMobile ? "16px 12px 120px" : "26px 28px 72px" }}>
        <ThreadViewBody
          thread={thread} replies={replies} loadingReplies={loadingReplies} displayedReplies={displayedReplies}
          replySort={replySort} setReplySort={setReplySort} session={session} userVotes={userVotes}
          myThreadVote={myThreadVote} T={T} isMobile={isMobile} wide={wide} isAuthor={isAuthor}
          confirmDeleteThread={confirmDeleteThread} setConfirmDeleteThread={setConfirmDeleteThread}
          deletingThread={deletingThread} onBack={onBack} onLoginRequired={onLoginRequired}
          onTickerClick={onTickerClick} handleVote={handleVote} handleToggleBookmark={handleToggleBookmark}
          handleDeleteThread={handleDeleteThread} loadReplies={loadReplies} setReplies={setReplies}
          addToast={addToast} setShowEditComposer={setShowEditComposer}
        />
      </div>

      {showEditComposer && (
        <EditThreadComposer thread={thread} session={session} T={T} onClose={() => setShowEditComposer(false)} onSaved={(updated) => { setThread(t => ({ ...t, ...updated })); addToast("Updated"); }} />
      )}
    </div>
  );
}

// ─── Edit Composer ────────────────────────────────────────────────────────────
function EditThreadComposer({ thread, session, T, onClose, onSaved }) {
  const { isMobile } = useViewport(); const getToken = useToken();
  const [step, setStep] = useState(1);
  const [ticker, setTicker] = useState(thread.ticker || "");
  const [title, setTitle] = useState(thread.title || "");
  const [body, setBody] = useState(thread.body || "");
  const [thesisType, setThesisType] = useState(thread.thesis_type || "Bullish");
  const [tags, setTags] = useState(thread.tags || []);
  const [bullCase, setBullCase] = useState(thread.bull_case || "");
  const [bearCase, setBearCase] = useState(thread.bear_case || "");
  const [risks, setRisks] = useState(thread.risks || "");
  const [targetPrice, setTargetPrice] = useState(thread.target_price != null ? String(thread.target_price) : "");
  const [timeHorizon, setTimeHorizon] = useState(thread.time_horizon || "");
  const [expectedCagr, setExpectedCagr] = useState(thread.expected_cagr != null ? String(thread.expected_cagr) : "");
  const [previewMode, setPreviewMode] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const textRef = useRef();

  const submit = async () => {
    if (!title.trim() || !body.trim()) { setError("Title and analysis are required."); return; }
    setSubmitting(true); setError("");
    try {
      const payload = {
        ticker: ticker.toUpperCase().trim() || null,
        title: title.trim(), body: body.trim(),
        thesis_type: thesisType, tags,
        bull_case: bullCase.trim() || null, bear_case: bearCase.trim() || null,
        risks: risks.trim() || null,
        target_price: targetPrice ? parseFloat(targetPrice) : null,
        time_horizon: timeHorizon.trim() || null,
        expected_cagr: expectedCagr ? parseFloat(expectedCagr) : null,
        updated_at: new Date().toISOString(),
      };
      const res = await sbFetch(`forum_threads?id=eq.${thread.id}`, { method: "PATCH", headers: { Prefer: "return=representation" }, body: JSON.stringify(payload) }, await getToken());
      onSaved?.(Array.isArray(res) ? res[0] : res); onClose();
    } catch (err) { console.error(err); setError(err.message || "Save failed."); } finally { setSubmitting(false); }
  };

  const inputStyle = { width: "100%", padding: "10px 13px", borderRadius: R.md, border: `1px solid ${T.border}`, background: T.surface, color: T.text, fontSize: 14, outline: "none", fontFamily: "inherit", boxSizing: "border-box" };
  const labelStyle = { fontSize: 12.5, fontWeight: 600, color: T.subtext, display: "block", marginBottom: 7 };

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(8,14,24,0.55)", backdropFilter: "blur(6px)", zIndex: 1000, display: "flex", alignItems: isMobile ? "flex-end" : "center", justifyContent: "center", padding: isMobile ? 0 : 24, fontFamily: "'IBM Plex Sans', sans-serif" }}>
      <div className="te-scale-in" style={{ background: T.bg, width: "100%", maxWidth: 820, maxHeight: isMobile ? "96vh" : "90vh", borderRadius: isMobile ? "18px 18px 0 0" : R.xl, display: "flex", flexDirection: "column", overflow: "hidden", border: `1px solid ${T.border}`, boxShadow: "0 30px 80px rgba(0,0,0,0.28)" }}>

        {/* Header */}
        <div style={{ padding: "16px 24px", background: T.surface, borderBottom: `1px solid ${T.border}`, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <h2 style={{ fontSize: isMobile ? 17 : 19, fontWeight: 600, color: T.text, margin: 0, letterSpacing: "-0.015em" }}>Edit thesis</h2>
            <p style={{ fontSize: 12.5, color: T.muted, margin: "3px 0 0" }}>All fields are editable — update any part of your thesis.</p>
          </div>
          <button onClick={onClose} aria-label="Close" style={{ width: 32, height: 32, display: "inline-flex", alignItems: "center", justifyContent: "center", background: T.mutedFill, border: "none", borderRadius: R.sm, color: T.subtext, cursor: "pointer" }}><Icon name="close" size={13} strokeWidth={2} /></button>
        </div>

        {/* Step tabs — identical to ThreadComposer */}
        <div style={{ display: "flex", gap: 0, borderBottom: `1px solid ${T.border}`, padding: "0 16px", background: T.surface }}>
          {[{ n: 1, label: "Basics" }, { n: 2, label: "Thesis" }].map(s => (
            <button key={s.n} onClick={() => setStep(s.n)} style={{ padding: "10px 20px", borderTop: "none", borderLeft: "none", borderRight: "none", background: "transparent", color: step === s.n ? T.accent : T.muted, fontSize: 13, fontWeight: step === s.n ? 600 : 500, cursor: "pointer", borderBottom: step === s.n ? `2px solid ${T.accent}` : "2px solid transparent", marginBottom: -1 }}>
              {s.n}. {s.label}
            </button>
          ))}
        </div>

        {/* Content */}
        <div style={{ flex: 1, overflowY: "auto", padding: isMobile ? "18px 16px" : "24px 28px" }}>
          {error && <div style={{ marginBottom: 16, padding: "10px 14px", background: withAlpha(T.red, 0.08), border: `1px solid ${withAlpha(T.red, 0.25)}`, borderRadius: R.sm, color: T.red, fontSize: 13, display: "flex", alignItems: "center", gap: 8 }}><Icon name="alert" size={13} color={T.red} />{error}</div>}

          {step === 1 && (
            <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
              <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr", gap: 16 }}>
                <div>
                  <label style={labelStyle}>Ticker</label>
                  <TickerAutocomplete value={ticker} onChange={setTicker} inputStyle={inputStyle} T={T} />
                </div>
                <div>
                  <label style={labelStyle}>Thesis Type</label>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {THESIS_TYPES.map(type => {
                      const color = type === "Bullish" ? T.green : type === "Bearish" ? T.red : T.accent;
                      return (
                        <button key={type} onClick={() => setThesisType(type)} type="button" style={{ display: "inline-flex", alignItems: "center", gap: 5, padding: "6px 12px", borderRadius: R.pill, border: `1px solid ${thesisType === type ? withAlpha(color, 0.5) : T.border}`, background: thesisType === type ? withAlpha(color, 0.1) : T.surface, color: thesisType === type ? color : T.subtext, fontSize: 12.5, fontWeight: 600, cursor: "pointer" }}>
                          {THESIS_ICON[type] && <Icon name={THESIS_ICON[type]} size={11} color="currentColor" strokeWidth={2.2} />}{type}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div>
                <label style={labelStyle}>Headline</label>
                <input value={title} onChange={e => setTitle(e.target.value)} placeholder="A compelling one-line investment case…" style={{ ...inputStyle, fontSize: isMobile ? 15 : 16.5, fontWeight: 600, letterSpacing: "-0.01em" }} />
              </div>

              <div>
                <label style={labelStyle}>Tags</label>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {["Thesis", "Risk", "Fundamental", "Technical", "Macro", "News"].map(tag => (
                    <button key={tag} onClick={() => setTags(p => p.includes(tag) ? p.filter(t => t !== tag) : [...p, tag])} type="button" style={{ padding: "5px 12px", borderRadius: R.pill, border: `1px solid ${tags.includes(tag) ? withAlpha(T.accent, 0.5) : T.border}`, background: tags.includes(tag) ? T.accentFill : T.surface, color: tags.includes(tag) ? T.accent : T.subtext, fontSize: 12.5, fontWeight: 600, cursor: "pointer" }}>#
                      {tag}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                  <label style={{ ...labelStyle, marginBottom: 0 }}>Analysis</label>
                  <div style={{ display: "flex", background: T.mutedFill, borderRadius: 6, padding: 2 }}>
                    <button onClick={() => setPreviewMode(false)} type="button" style={{ padding: "3px 10px", borderRadius: 4, border: "none", background: !previewMode ? T.surface : "transparent", color: !previewMode ? T.text : T.subtext, fontSize: 11.5, fontWeight: 600, cursor: "pointer" }}>Write</button>
                    <button onClick={() => setPreviewMode(true)} type="button" style={{ padding: "3px 10px", borderRadius: 4, border: "none", background: previewMode ? T.surface : "transparent", color: previewMode ? T.text : T.subtext, fontSize: 11.5, fontWeight: 600, cursor: "pointer" }}>Preview</button>
                  </div>
                </div>
                <div style={{ border: `1px solid ${T.border}`, borderRadius: R.md, overflow: "hidden", background: T.surface }}>
                  <div style={{ borderBottom: `1px solid ${T.borderSubtle}`, background: withAlpha(T.text, 0.015) }}><MarkdownToolbar textareaRef={textRef} value={body} onChange={setBody} T={T} /></div>
                  {previewMode
                    ? <div style={{ padding: "14px 16px", minHeight: 180, fontSize: 14, lineHeight: 1.7, color: T.text }} dangerouslySetInnerHTML={{ __html: renderMarkdown(body) || "<span style='opacity:0.4'>Empty</span>" }} />
                    : <textarea ref={textRef} value={body} onChange={e => setBody(e.target.value)} placeholder="Your detailed investment analysis…" style={{ width: "100%", minHeight: 200, border: "none", outline: "none", padding: "14px 16px", fontSize: 14, color: T.text, background: "transparent", resize: "vertical", fontFamily: "inherit", lineHeight: 1.7, boxSizing: "border-box" }} />
                  }
                </div>
              </div>
            </div>
          )}

          {step === 2 && (
            <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
              <div style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: R.md, padding: 18 }}>
                <p style={{ fontSize: 12.5, color: T.muted, margin: "0 0 16px", lineHeight: 1.6 }}>Structure your thesis like a professional research note. Fill as many sections as relevant.</p>
                {[
                  { label: "Bull Case", val: bullCase, set: setBullCase, placeholder: "Key reasons why this investment should work…", color: T.green },
                  { label: "Bear Case", val: bearCase, set: setBearCase, placeholder: "Key risks or reasons this may not work…", color: T.red },
                  { label: "Key Risks", val: risks, set: setRisks, placeholder: "Regulatory, competitive, macro, execution risks…", color: T.amber },
                ].map(({ label, val, set, placeholder, color }) => (
                  <div key={label} style={{ marginBottom: 16 }}>
                    <label style={{ ...labelStyle, color, display: "flex", alignItems: "center", gap: 6 }}><span style={{ width: 3, height: 12, borderRadius: 2, background: color }} />{label}</label>
                    <textarea value={val} onChange={e => set(e.target.value)} placeholder={placeholder} style={{ ...inputStyle, minHeight: 80, resize: "vertical", lineHeight: 1.6 }} />
                  </div>
                ))}
              </div>

              <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr 1fr", gap: 14 }}>
                <div>
                  <label style={labelStyle}>Target Price (₹)</label>
                  <input type="number" value={targetPrice} onChange={e => setTargetPrice(e.target.value)} placeholder="e.g. 2500" style={{ ...inputStyle, fontFamily: "'IBM Plex Mono', monospace" }} />
                </div>
                <div>
                  <label style={labelStyle}>Time Horizon</label>
                  <input value={timeHorizon} onChange={e => setTimeHorizon(e.target.value)} placeholder="e.g. 12–18 months" style={inputStyle} />
                </div>
                <div>
                  <label style={labelStyle}>Expected CAGR (%)</label>
                  <input type="number" value={expectedCagr} onChange={e => setExpectedCagr(e.target.value)} placeholder="e.g. 25" style={{ ...inputStyle, fontFamily: "'IBM Plex Mono', monospace" }} />
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div style={{ padding: isMobile ? "12px 16px" : "14px 24px", borderTop: `1px solid ${T.border}`, background: T.surface, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
          <div style={{ display: "flex", gap: 8 }}>
            {step > 1 && <button onClick={() => setStep(s => s - 1)} type="button" style={{ height: 38, padding: "0 18px", background: T.surface, border: `1px solid ${T.border}`, borderRadius: R.md, color: T.subtext, fontSize: 13, fontWeight: 600, cursor: "pointer" }}>← Back</button>}
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            {step < 2
              ? <button onClick={() => setStep(s => s + 1)} type="button" style={{ height: 38, padding: "0 22px", ...primaryBtn(T), border: "none", borderRadius: R.md, fontSize: 13.5, fontWeight: 600, cursor: "pointer" }}>Continue →</button>
              : <button onClick={submit} disabled={submitting} style={{ height: 38, padding: "0 24px", ...primaryBtn(T), border: "none", borderRadius: R.md, fontSize: 13.5, fontWeight: 600, cursor: "pointer", opacity: submitting ? 0.6 : 1 }}>{submitting ? "Saving…" : "Save changes"}</button>
            }
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── Forum Feed ───────────────────────────────────────────────────────────────
function ForumFeed({ session, onViewThread, onNewThread, onLoginRequired, onTickerClick, T, addToast }) {
  const { isMobile, isTablet } = useViewport(); const getToken = useToken();
  // Supabase hands back a fresh `session` object on every token refresh / tab
  // focus even when nothing changed. Depending on the object identity made
  // loadThreads unstable, so the load effect re-fired and the feed blinked.
  const userId = session?.user?.id || null;
  const [threads, setThreads] = useState([]); const [loading, setLoading] = useState(true); const [error, setError] = useState(null);
  const [filter, setFilter] = useState("all"); const [sort, setSort] = useState("latest");
  const [search, setSearch] = useState(""); const [searchDebounced, setSearchDebounced] = useState("");
  const [page, setPage] = useState(1); const [userVotes, setUserVotes] = useState({});
  const [prefill, setPrefill] = useState("");
  const searchTimer = useRef();
  // Mirror of `threads` so callbacks can read the latest list without listing
  // `threads` as a dependency (which would rebuild them on every fetch and
  // re-render every memoised ThreadCard).
  const threadsRef = useRef(threads);
  useEffect(() => { threadsRef.current = threads; }, [threads]);

  useEffect(() => { clearTimeout(searchTimer.current); searchTimer.current = setTimeout(() => setSearchDebounced(search), 300); return () => clearTimeout(searchTimer.current); }, [search]);

  useEffect(() => {
    if (!session && (filter === "mine" || filter === "saved")) {
      setFilter("all");
      setPage(1);
    }
  }, [session, filter]);

  const loadThreads = useCallback(async (backgroundRefresh = false) => {
    const cacheKey = `${FORUM_CACHE_KEY}_${sort}_${filter}_${userId || "anon"}`;
    const canUseCache = filter !== "saved";
    // On first load: show cache immediately, skip spinner
    if (!backgroundRefresh && canUseCache) {
      const cached = readForumCache(cacheKey);
      if (cached) {
        setThreads(cached.data);
        setLoading(false);
        if (!cached.stale) return; // fresh — no network call needed
        // Stale: fall through to background revalidation without showing spinner
      } else {
        setLoading(true);
      }
    }
    setError(null);
    try {
      const token = await getToken();
      const orderMap = { latest: "created_at.desc", top: "upvotes.desc", discussed: "reply_count.desc" };
      let threads = [];
      if (filter === "saved" && userId) {
        const bookmarks = await fetchUserBookmarks(userId, token);
        const bookmarkedIds = bookmarks.map(b => b.thread_id).filter(Boolean);
        if (bookmarkedIds.length > 0) {
          const data = await sbFetch(`forum_threads?select=*&id=in.(${bookmarkedIds.join(",")})`, {}, token);
          const fetched = Array.isArray(data) ? data : [];
          const fetchMap = new Map(fetched.map(t => [t.id, t]));
          const bookmarkMap = new Map(bookmarks.map(b => [b.thread_id, b.created_at]));
          threads = bookmarkedIds.map(id => fetchMap.get(id)).filter(Boolean).map(t => ({
            ...t,
            is_saved: true,
            saved_at: bookmarkMap.get(t.id) || null,
          }));
          threads = sortSavedThreads(threads, sort);
        }
      } else {
        let qs = `forum_threads?select=*&order=is_pinned.desc,${orderMap[sort] || "created_at.desc"}`;
        if (filter === "mine" && userId) qs += `&author_id=eq.${userId}`;
        if (filter === "trending") qs += `&created_at=gte.${new Date(Date.now() - 7 * 864e5).toISOString()}`;
        const data = await sbFetch(qs, {}, token);
        threads = Array.isArray(data) ? data : [];
      }
      const bookmarkRows = userId && threads.length ? await fetchUserBookmarks(userId, token, threads.map(t => t.id)) : [];
      const enrichedThreads = userId ? applySavedFlags(threads, bookmarkRows) : threads;
      // Only update if data actually changed (avoids needless re-renders)
      setThreads(prev => {
        const prevIds = prev.map(t => `${t.id}:${t.upvotes}:${t.reply_count}:${t.is_saved ? 1 : 0}`).join();
        const nextIds = enrichedThreads.map(t => `${t.id}:${t.upvotes}:${t.reply_count}:${t.is_saved ? 1 : 0}`).join();
        return prevIds === nextIds ? prev : enrichedThreads;
      });
      if (filter !== "saved") writeForumCache(cacheKey, enrichedThreads);
      if (userId && enrichedThreads.length) {
        const votes = await sbFetch(`forum_votes?user_id=eq.${userId}&target_type=eq.thread&target_id=in.(${enrichedThreads.map(t => t.id).join(",")})`, {}, token).catch(() => []);
        const vmap = {}; votes.forEach(v => vmap[v.target_id] = v.vote);
        // Swap only on a real change — a fresh object here would re-render every
        // memoised ThreadCard and produce the same visible blink.
        setUserVotes(prev => {
          const pk = Object.keys(prev), nk = Object.keys(vmap);
          if (pk.length === nk.length && nk.every(k => prev[k] === vmap[k])) return prev;
          return vmap;
        });
      }
    } catch (err) {
        const isJwtExpired = err.message?.includes("JWT expired") || err.message?.includes("PGRST303");
        if (isJwtExpired) {
            await supabase.auth.signOut();
            return; // App's auth listener will handle redirect
        }
        if (!backgroundRefresh) setError(err.message);
    } finally {
      if (!backgroundRefresh) setLoading(false);
    }
  }, [sort, filter, userId, getToken]);

  useEffect(() => { loadThreads(); }, [loadThreads]);

  // Background revalidation every 60s — keeps data fresh without any visible blink
  useEffect(() => {
    const id = setInterval(() => loadThreads(true), 60_000);
    return () => clearInterval(id);
  }, [loadThreads]);

  // Realtime — updates wrapped in startTransition so they render in background without blinking
  useEffect(() => {
    const ch = supabase.channel("forum:feed")
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "forum_threads" }, p => {
        startTransition(() => setThreads(ts => ts.map(t => t.id === p.new.id ? { ...t, ...p.new } : t)));
      })
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "forum_threads" }, p => {
        startTransition(() => setThreads(ts => ts.find(t => t.id === p.new.id) ? ts : [p.new, ...ts]));
      })
      .subscribe();
    return () => supabase.removeChannel(ch);
  }, []);

  const handleVote = useCallback(async (tid, ty, vote) => {
    if (!session) return;
    const prev = userVotes[tid] ?? 0; const newVote = prev === vote ? 0 : vote;
    const upDelta = (newVote === 1 ? 1 : 0) - (prev === 1 ? 1 : 0);
    const downDelta = (newVote === -1 ? 1 : 0) - (prev === -1 ? 1 : 0);
    setUserVotes(v => ({ ...v, [tid]: newVote }));
    setThreads(ts => ts.map(t => t.id !== tid ? t : { ...t, upvotes: Math.max(0, (t.upvotes || 0) + upDelta), downvotes: Math.max(0, (t.downvotes || 0) + downDelta) }));
    try {
      if (newVote === 0) {
        await sbFetch(`forum_votes?user_id=eq.${session.user.id}&target_id=eq.${tid}&target_type=eq.${ty}`, { method: "DELETE" }, await getToken());
      } else {
        await sbFetch("forum_votes", { method: "POST", headers: { Prefer: "resolution=merge-duplicates" }, body: JSON.stringify({ user_id: session.user.id, target_id: tid, target_type: ty, vote: newVote }) }, await getToken());
      }
    } catch (err) {
      console.error("Vote failed:", err);
      setUserVotes(v => ({ ...v, [tid]: prev }));
      setThreads(ts => ts.map(t => t.id !== tid ? t : { ...t, upvotes: Math.max(0, (t.upvotes || 0) - upDelta), downvotes: Math.max(0, (t.downvotes || 0) - downDelta) }));
    }
  }, [session, userVotes, getToken]);

  const handleToggleBookmark = useCallback(async (tid) => {
    if (!session) return;
    const current = threadsRef.current.find(t => t.id === tid);
    const prevSaved = !!current?.is_saved;
    const nextSaved = !prevSaved;
    const cacheKey = `${FORUM_CACHE_KEY}_${sort}_${filter}_${userId || "anon"}`;
    let nextThreads = null;
    setThreads(ts => {
      if (filter === "saved" && !nextSaved) return ts.filter(t => t.id !== tid);
      const updated = ts.map(t => t.id !== tid ? t : { ...t, is_saved: nextSaved, saved_at: nextSaved ? (t.saved_at || new Date().toISOString()) : null });
      nextThreads = updated;
      return updated;
    });
    try {
      const token = await getToken();
      if (nextSaved) {
        await sbFetch("forum_bookmarks", {
          method: "POST",
          headers: { Prefer: "resolution=merge-duplicates" },
          body: JSON.stringify({ user_id: session.user.id, thread_id: tid }),
        }, token);
        if (filter === "saved") setThreads(ts => sortSavedThreads(ts, sort));
        addToast("Saved to bookmarks.");
      } else {
        await sbFetch(`forum_bookmarks?user_id=eq.${session.user.id}&thread_id=eq.${tid}`, { method: "DELETE" }, token);
        addToast("Removed from saved.");
      }
      if (filter !== "saved" && Array.isArray(nextThreads)) writeForumCache(cacheKey, nextThreads);
    } catch (err) {
      console.error("Bookmark update failed:", err);
      setThreads(ts => {
        if (filter === "saved" && !prevSaved) return ts;
        const reverted = ts.map(t => t.id !== tid ? t : { ...t, is_saved: prevSaved, saved_at: prevSaved ? t.saved_at : null });
        if (filter !== "saved") writeForumCache(cacheKey, reverted);
        return reverted;
      });
      addToast("Could not update saved posts.", "error");
    }
  }, [session, userId, filter, sort, getToken, addToast]);

  const displayed = useMemo(() => {
    let list = [...threads];
    if (searchDebounced.trim()) {
      const q = searchDebounced.toLowerCase();
      list = list.filter(t => t.title.toLowerCase().includes(q) || (t.ticker || "").toLowerCase().includes(q) || stripMarkdown(t.body).toLowerCase().includes(q) || (t.tags || []).some(tag => tag.toLowerCase().includes(q)));
    }
    return list;
  }, [threads, searchDebounced]);

  const paged = displayed.slice(0, page * PAGE_SIZE);
  const hasMore = displayed.length > page * PAGE_SIZE;
  const showSidebars = !isMobile && !isTablet;
  const showEngagement = filter !== "saved" && !searchDebounced.trim();
  const tabs = [{ id: "all", label: "All", icon: null }, { id: "trending", label: "Hot", icon: "flame" }, { id: "new", label: "New", icon: "bolt" }, ...(session ? [{ id: "mine", label: "My posts", icon: null }, { id: "saved", label: "Saved", icon: "bookmark" }] : [])];
  const selectStyle = { appearance: "none", WebkitAppearance: "none", background: T.surface, color: T.text, border: `1px solid ${T.border}`, borderRadius: R.md, height: 36, padding: "0 32px 0 12px", fontSize: 13, fontWeight: 600, outline: "none", cursor: "pointer" };

  return (
    <div style={{ flex: 1, overflowY: "auto", background: T.bg, fontFamily: "'IBM Plex Sans', sans-serif" }}>
      <div style={{ maxWidth: 1440, margin: "0 auto", padding: isMobile ? "16px 12px 100px" : "26px 28px 56px" }}>
        {/* Page header */}
        <header style={{ marginBottom: 16 }}>
          <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 16, flexWrap: "wrap", marginBottom: 16 }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontFamily: MONO, fontSize: 11, fontWeight: 600, letterSpacing: "0.14em", textTransform: "uppercase", color: T.accent, marginBottom: 6 }}>Community · Forum</div>
              <h1 style={{ fontSize: isMobile ? 24 : 30, fontWeight: 600, color: T.text, margin: 0, letterSpacing: "-0.022em", lineHeight: 1.15 }}>What investors are saying</h1>
              <p style={{ fontSize: isMobile ? 13.5 : 14, color: T.subtext, margin: "6px 0 0", maxWidth: 640, lineHeight: 1.55 }}>Structured theses with a bull case, a bear case and a price target. Challenge them, or add your own.</p>
            </div>
            {!isMobile && (
              <button onClick={session ? onNewThread : onLoginRequired}
                style={{ display: "inline-flex", alignItems: "center", gap: 8, height: 38, padding: "0 18px", ...primaryBtn(T), border: "none", borderRadius: R.md, fontSize: 13.5, fontWeight: 600, cursor: "pointer", transition: `transform ${MOTION.fast}` }}
                onMouseEnter={e => { e.currentTarget.style.transform = "translateY(-1px)"; }}
                onMouseLeave={e => { e.currentTarget.style.transform = "translateY(0)"; }}>
                <Icon name="edit" size={14} color={onAccent(T)} strokeWidth={2} /> New thesis
              </button>
            )}
          </div>
          <ActivityStrip threads={threads} T={T} isMobile={isMobile} />
        </header>

        {/* Sticky filter bar */}
        <div style={{ position: "sticky", top: 0, zIndex: 20, padding: "8px 0", marginBottom: 8, background: withAlpha(T.bg, 0.9), backdropFilter: "blur(16px)", WebkitBackdropFilter: "blur(16px)" }}>
        <div style={{ display: "flex", gap: isMobile ? 6 : 8, alignItems: "center", flexWrap: "wrap", padding: isMobile ? 6 : 8, background: T.surface, border: `1px solid ${T.border}`, borderRadius: R.lg, boxShadow: elevate(T, 1) }}>
          <div style={{ position: "relative", flex: isMobile ? "1 1 0" : "0 1 340px", minWidth: 0 }}>
            <span style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", display: "flex", pointerEvents: "none" }}><Icon name="search" size={14} color={T.muted} strokeWidth={1.8} /></span>
            <input
              value={search} onChange={e => setSearch(e.target.value)} placeholder="Search tickers, theses, tags…"
              onFocus={e => { e.currentTarget.style.borderColor = withAlpha(T.accent, 0.55); e.currentTarget.style.boxShadow = `0 0 0 3px ${withAlpha(T.accent, 0.1)}`; }}
              onBlur={e => { e.currentTarget.style.borderColor = T.border; e.currentTarget.style.boxShadow = "none"; }}
              style={{ width: "100%", height: 36, padding: "0 14px 0 36px", borderRadius: R.md, background: T.mutedFill, border: `1px solid ${T.border}`, color: T.text, fontSize: 13, outline: "none", boxSizing: "border-box", transition: `border-color ${MOTION.fast}, box-shadow ${MOTION.fast}` }}
            />
          </div>

          {!showSidebars && <div className="te-hscroll" style={{ display: "flex", background: T.mutedFill, borderRadius: R.md, padding: 3, overflowX: "auto", flex: isMobile ? "1 1 100%" : "0 1 auto", order: isMobile ? 3 : 0 }}>
            {tabs.map(f => (
              <button key={f.id} onClick={() => { setFilter(f.id); setPage(1); }} style={{ display: "flex", alignItems: "center", gap: 6, padding: "6px 13px", borderRadius: R.sm, border: "none", fontSize: 13, fontWeight: 600, cursor: "pointer", background: filter === f.id ? T.surface : "transparent", color: filter === f.id ? T.text : T.subtext, transition: `background ${MOTION.fast}, color ${MOTION.fast}, box-shadow ${MOTION.fast}`, whiteSpace: "nowrap", boxShadow: filter === f.id ? elevate(T, 1) : "none" }}>
                {f.icon && <Icon name={f.icon} size={12} color={filter === f.id ? T.text : T.subtext} strokeWidth={1.8} />}
                {f.label}
              </button>
            ))}
          </div>}

          {!isMobile && <span style={{ marginLeft: "auto", fontSize: 12, color: T.muted, fontFamily: MONO, whiteSpace: "nowrap" }}>{displayed.length} {displayed.length === 1 ? "thesis" : "theses"}</span>}
          <div style={{ position: "relative", display: "flex", flexShrink: 0 }}>
            <select value={sort} onChange={e => { setSort(e.target.value); setPage(1); }} style={selectStyle} aria-label="Sort theses">
              <option value="latest">Latest</option>
              <option value="top">{isMobile ? "Top" : "Top voted"}</option>
              <option value="discussed">{isMobile ? "Discussed" : "Most discussed"}</option>
            </select>
            <span style={{ position: "absolute", right: 12, top: "50%", transform: "translateY(-50%)", display: "flex", pointerEvents: "none" }}><Icon name="chevronDown" size={12} color={T.muted} strokeWidth={2} /></span>
          </div>

        </div>
        </div>

        {/* Main layout */}
        <div style={{ display: "flex", gap: 24, alignItems: "flex-start" }}>
          {showSidebars && (
            <LeftSidebar session={session} filter={filter} onFilterChange={(f) => { setFilter(f); setPage(1); }} onNewThread={onNewThread} onLoginRequired={onLoginRequired} onTickerClick={onTickerClick} T={T} />
          )}

          <div style={{ flex: 1, minWidth: 0 }}>
            {showEngagement && (
              <>
                <QuickComposer
                  session={session} T={T} prefill={prefill}
                  onLoginRequired={onLoginRequired} onExpand={onNewThread}
                  onPosted={(t) => { if (t) { setThreads(ts => ts.find(x => x.id === t.id) ? ts : [t, ...ts]); addToast("Posted"); } }}
                />
                <DailyPrompt T={T} onPick={setPrefill} />
              </>
            )}

            {loading && page === 1 ? (
              [1, 2, 3].map(i => <SkeletonCard key={i} T={T} />)
            ) : error ? (
              <div style={{ textAlign: "center", padding: "44px 24px", background: T.surface, border: `1px solid ${T.border}`, borderRadius: R.lg }}>
                <div style={{ display: "inline-flex", width: 44, height: 44, alignItems: "center", justifyContent: "center", borderRadius: "50%", background: withAlpha(T.red, 0.1), marginBottom: 14 }}><Icon name="alert" size={18} color={T.red} strokeWidth={1.8} /></div>
                <div style={{ fontFamily: SERIF, fontSize: 17, fontWeight: 600, color: T.text, marginBottom: 6 }}>Couldn't load theses</div>
                <div style={{ fontSize: 13.5, color: T.muted, marginBottom: 18, wordBreak: "break-word" }}>{error}</div>
                <button onClick={() => loadThreads()} style={{ padding: "9px 22px", ...primaryBtn(T), border: "none", borderRadius: R.sm, fontSize: 13.5, fontWeight: 700, cursor: "pointer" }}>Try again</button>
              </div>
            ) : (
              <>
                {paged.map(t => (
                  <ThreadCard key={t.id} thread={t} T={T} session={session} userVotes={userVotes} onVote={handleVote} onLoginRequired={onLoginRequired} onTickerClick={onTickerClick} onToggleBookmark={handleToggleBookmark} onClick={() => onViewThread(t)} isMobile={isMobile} />
                ))}
                {hasMore && (
                  <div style={{ textAlign: "center", marginTop: 24, paddingBottom: 48 }}>
                    <button
                      onClick={() => setPage(p => p + 1)}
                      onMouseEnter={e => { e.currentTarget.style.borderColor = T.borderStrong; }}
                      onMouseLeave={e => { e.currentTarget.style.borderColor = T.border; }}
                      style={{ padding: "11px 36px", background: T.surface, border: `1px solid ${T.border}`, borderRadius: R.md, color: T.text, fontWeight: 600, cursor: "pointer", fontSize: 13.5, boxShadow: elevate(T, 1), transition: `border-color ${MOTION.fast}` }}
                    >Load more</button>
                  </div>
                )}
                {displayed.length === 0 && (
                  searchDebounced.trim()
                    ? <div style={{ textAlign: "center", padding: "56px 24px", color: T.muted, fontSize: 14.5 }}>No theses match "{searchDebounced.trim()}".</div>
                    : <FeedEmptyState T={T} session={session} filter={filter} onStart={onNewThread} onLoginRequired={onLoginRequired} />
                )}
              </>
            )}
          </div>

          {showSidebars && <RightSidebar threads={threads} T={T} onTickerClick={onTickerClick} />}
        </div>
      </div>

      {isMobile && (
        <button
          onClick={session ? onNewThread : onLoginRequired}
          aria-label="New thesis"
          style={{ position: "fixed", bottom: 24, right: 20, width: 54, height: 54, borderRadius: "50%", ...primaryBtn(T), border: "none", display: "flex", alignItems: "center", justifyContent: "center", boxShadow: elevate(T, 3), zIndex: 100, cursor: "pointer" }}
        >
          <Icon name="edit" size={19} color={onAccent(T)} strokeWidth={2} />
        </button>
      )}
    </div>
  );
}

// ─── Root ─────────────────────────────────────────────────────────────────────
export default function ForumModule({ T, session, getToken: getTokenProp, onTickerClick, onLoginRequired: onLoginRequiredProp }) {
  // Keep the prop in a ref so `getToken` never changes identity. A parent that
  // passes an inline arrow (very common) would otherwise hand us a new function
  // on every one of its renders — including pure hover re-renders on the nav —
  // which cascades into a full feed refetch and a visible blink.
  const getTokenPropRef = useRef(getTokenProp);
  useEffect(() => { getTokenPropRef.current = getTokenProp; }, [getTokenProp]);
  const getToken = useCallback(async () => {
    if (getTokenPropRef.current) return getTokenPropRef.current();
    // Always fetch a live session so Supabase can auto-refresh an expired JWT
    const { data } = await supabase.auth.getSession();
    return data?.session?.access_token ?? null;
  }, []);
  const [view, setView] = useState("feed");
  const [activeThread, setActiveThread] = useState(null);
  const [showComposer, setShowComposer] = useState(false);
  const { toasts, addToast } = useToast();

  const handleLoginRequired = useCallback(() => {
    if (onLoginRequiredProp) onLoginRequiredProp(); else addToast("Please log in to continue", "error");
  }, [onLoginRequiredProp, addToast]);

  const handleViewThread = useCallback((t) => { setActiveThread(t); setView("thread"); window.scrollTo(0, 0); }, []);
  const handlePosted = useCallback((t) => { if (t) { setActiveThread(t); setView("thread"); addToast("Thesis published"); } }, [addToast]);

  return (
    <TokenContext.Provider value={getToken}>
      <style>{GLOBAL_CSS + ARTICLE_CSS + `
        @keyframes slideInBottom {
          from { opacity: 0; transform: translateY(16px); }
          to   { opacity: 1; transform: translateY(0); }
        }
      `}</style>
      <div className="te-forum" style={{ "--md-text": T.text, "--md-sub": T.subtext, "--md-muted": T.muted, "--md-border": T.border, "--md-accent": T.accent, "--md-fill": T.mutedFill, "--te-focus": T.accent, display: "flex", flexDirection: "column", flex: 1, width: "100%", minWidth: 0, maxWidth: "100vw", overflowX: "clip", background: T.bg, minHeight: "100vh", position: "relative", fontFamily: "'IBM Plex Sans', sans-serif" }}>
        {view === "feed" && (
          <ForumFeed
            session={session} onViewThread={handleViewThread}
            onNewThread={() => setShowComposer(true)}
            onLoginRequired={handleLoginRequired}
            onTickerClick={onTickerClick}
            addToast={addToast} T={T}
          />
        )}
        {view === "thread" && activeThread && (
          <ThreadView
            thread={activeThread} session={session}
            onBack={() => { setView("feed"); setActiveThread(null); }}
            onLoginRequired={handleLoginRequired}
            onTickerClick={onTickerClick}
            addToast={addToast} T={T}
          />
        )}
        {showComposer && session && (
          <ThreadComposer session={session} T={T} onClose={() => setShowComposer(false)} onPosted={handlePosted} />
        )}
        <ToastContainer toasts={toasts} T={T} />
      </div>
    </TokenContext.Provider>
  );
}