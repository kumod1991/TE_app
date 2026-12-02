import { useState, useEffect, useMemo, useRef, useCallback, startTransition, memo } from "react";

// ─── SUPABASE ─────────────────────────────────────────────────────────────────
const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;
const SB_H = {
  "Content-Type": "application/json",
  apikey: SUPABASE_ANON_KEY,
  Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
};

// Paginated fetch — Supabase PostgREST caps responses at 1000 rows by default.
// We use the HTTP Range header (PostgREST standard) to page through all rows.
const PAGE_SIZE = 1000;
async function fetchWithTimeout(url, options = {}, timeoutMs = 20000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (e) {
    if (e?.name === "AbortError") throw new Error("Request timed out while loading institutional flow data.");
    throw e;
  } finally {
    clearTimeout(timer);
  }
}
async function sbFetchAll(table, params = {}) {
  const buildUrl = (rangeParams) => {
    const qs = Object.entries(params)
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
      .join("&");
    return `${SUPABASE_URL}/rest/v1/${table}?${qs}`;
  };
  const fetchPage = (offset, withCount) => fetchWithTimeout(buildUrl(params), {
    headers: {
      ...SB_H,
      "Range": `${offset}-${offset + PAGE_SIZE - 1}`,
      "Range-Unit": "items",
      "Prefer": withCount ? "count=exact" : "count=none",
    },
  });

  // First page tells us the total row count via the Content-Range response
  // header (PostgREST: "0-999/2143"). We use that to fire every remaining
  // page IN PARALLEL instead of awaiting them one at a time — previously
  // this was a fully serial loop, so N pages cost N sequential network
  // round-trips; now it's effectively one round-trip regardless of N.
  const first = await fetchPage(0, true);
  if (first.status === 416 || first.status === 204) return [];
  if (!first.ok) throw new Error(`${table} HTTP ${first.status}`);
  const firstPage = await first.json();
  if (!Array.isArray(firstPage) || firstPage.length === 0) return [];

  const contentRange = first.headers.get("content-range"); // "0-999/2143"
  const total = contentRange?.includes("/") ? parseInt(contentRange.split("/")[1], 10) : NaN;

  if (!Number.isFinite(total) || firstPage.length < PAGE_SIZE || total <= PAGE_SIZE) {
    return firstPage;
  }

  const remainingOffsets = [];
  for (let offset = PAGE_SIZE; offset < total; offset += PAGE_SIZE) remainingOffsets.push(offset);

  const restPages = await Promise.all(remainingOffsets.map(async (offset) => {
    const r = await fetchPage(offset, false);
    if (r.status === 416 || r.status === 204) return [];
    if (!r.ok) throw new Error(`${table} HTTP ${r.status}`);
    const page = await r.json();
    return Array.isArray(page) ? page : [];
  }));

  return firstPage.concat(...restPages);
}

const CACHE_TTL_MS = 15 * 60 * 1000;

// ─── FORMAT ───────────────────────────────────────────────────────────────────
const fmtCrShort = (v) => {
  if (v == null || !isFinite(+v)) return "—";
  const n = +v, a = Math.abs(n), s = n < 0 ? "-" : "+";
  if (a >= 100000) return `${s}${(a / 100000).toFixed(1)}L`;
  if (a >= 1000)   return `${s}${(a / 1000).toFixed(0)}K`;
  return `${s}${a.toFixed(0)}`;
};
const fmtDate = (d) => {
  if (!d) return "—";
  return new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
};
const fmtDateShort = (d) => {
  if (!d) return "";
  return new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
};
const fmtMonth = (d) => {
  if (!d) return "";
  return new Date(d).toLocaleDateString("en-IN", { month: "short", year: "2-digit" });
};
const fmtYear = (d) => {
  if (!d) return "";
  return String(new Date(d).getFullYear());
};

// ─── COLORS ───────────────────────────────────────────────────────────────────
const GREEN = "#10b981", RED = "#ef4444", BLUE = "#3b82f6", AMBER = "#f59e0b", PURPLE = "#8b5cf6";
const getColor = (v) => (v == null || !isFinite(+v)) ? "#6b7280" : +v >= 0 ? GREEN : RED;

const DEFAULT_THEME = {
  bg: "#f3f7fb",
  shellBg: "radial-gradient(circle at top left, rgba(15, 118, 110, 0.12), transparent 28%), radial-gradient(circle at top right, rgba(37, 99, 235, 0.1), transparent 24%), linear-gradient(180deg, #f8fbfd 0%, #eef4f8 100%)",
  card: "rgba(255, 255, 255, 0.88)",
  surface: "rgba(241, 245, 249, 0.92)",
  elevated: "rgba(255, 255, 255, 0.96)",
  border: "rgba(15, 23, 42, 0.08)",
  text: "#122033",
  subtext: "#5f7086",
  shadow: "0 18px 45px rgba(15, 23, 42, 0.08)",
  shadowSoft: "0 10px 24px rgba(15, 23, 42, 0.05)",
  headerBg: "linear-gradient(180deg, rgba(248, 251, 253, 0.96) 0%, rgba(243, 247, 251, 0.92) 100%)",
  tabActiveBg: "rgba(15, 118, 110, 0.12)",
  tabActiveText: "#0f766e",
  accent: "#0f766e",
  accentMuted: "rgba(15, 118, 110, 0.14)",
  radiusLg: 24,
  radiusMd: 18,
  radiusSm: 12,
  fontSans: '"IBM Plex Sans", "Segoe UI", sans-serif',
  fontMono: '"IBM Plex Mono", "SFMono-Regular", Consolas, monospace',
};

const DARK_THEME = {
  bg: "#091321",
  shellBg: "linear-gradient(180deg, #091321 0%, #0c1728 100%)",
  card: "#0c1828",
  surface: "#101d30",
  elevated: "#132238",
  border: "rgba(148, 163, 184, 0.12)",
  text: "#edf4ff",
  subtext: "#7f96b3",
  shadow: "0 18px 36px rgba(2, 6, 23, 0.26)",
  shadowSoft: "0 8px 20px rgba(2, 6, 23, 0.16)",
  headerBg: "rgba(9, 19, 33, 0.94)",
  tabActiveBg: "rgba(16, 185, 129, 0.14)",
  tabActiveText: "#34d399",
  accent: "#34d399",
  accentMuted: "rgba(52, 211, 153, 0.18)",
};

function parseColorToRgb(color) {
  if (!color || typeof color !== "string") return null;
  const v = color.trim();
  const hex = v.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const raw = hex[1];
    const full = raw.length === 3 ? raw.split("").map(ch => ch + ch).join("") : raw;
    return {
      r: parseInt(full.slice(0, 2), 16),
      g: parseInt(full.slice(2, 4), 16),
      b: parseInt(full.slice(4, 6), 16),
    };
  }
  const rgb = v.match(/rgba?\((\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (rgb) return { r: +rgb[1], g: +rgb[2], b: +rgb[3] };
  return null;
}

function isDarkColor(color) {
  const rgb = parseColorToRgb(color);
  if (!rgb) return false;
  const luminance = (0.2126 * rgb.r + 0.7152 * rgb.g + 0.0722 * rgb.b) / 255;
  return luminance < 0.5;
}

function buildTheme(themeProp = {}) {
  const looksDark = [themeProp.bg, themeProp.card, themeProp.surface]
    .filter(Boolean)
    .some(isDarkColor);
  const base = looksDark ? { ...DEFAULT_THEME, ...DARK_THEME } : DEFAULT_THEME;
  return {
    ...base,
    ...themeProp,
    isDark: looksDark,
    shellOverlay: themeProp.shellOverlay || (looksDark
      ? "linear-gradient(180deg, rgba(255,255,255,0.015), transparent 16%)"
      : "linear-gradient(180deg, rgba(255,255,255,0.28), transparent 22%)"),
    headerShadow: themeProp.headerShadow || (looksDark
      ? "0 8px 22px rgba(2, 6, 23, 0.22)"
      : "0 8px 22px rgba(15, 23, 42, 0.06)"),
  };
}

// ─── DATE RANGE FILTER ────────────────────────────────────────────────────────
// 5Y is the hard ceiling across the module — nothing older is ever fetched,
// cached, or offered as a selectable range (see MAX_HISTORY_YEARS below).
const RANGE_YEARS = { "1Y": 1, "3Y": 3, "5Y": 5 };

function filterByRange(data, range) {
  if (!data.length) return data;
  if (range === "All") return data;
  const years = RANGE_YEARS[range];
  if (!years) return data;
  const getDateStr = (d) => d.date || d.fullDate;
  const latest = new Date(getDateStr(data[data.length - 1]));
  const cutoff = new Date(latest);
  cutoff.setFullYear(latest.getFullYear() - years);
  return data.filter(d => new Date(getDateStr(d)) >= cutoff);
}

// Returns the year-span of a dataset so we can label range buttons accurately
function dataYearSpan(data) {
  if (!data?.length) return 0;
  const getDateStr = (d) => d.date || d.fullDate;
  const oldest = new Date(getDateStr(data[0]));
  const latest = new Date(getDateStr(data[data.length - 1]));
  return (latest - oldest) / (365.25 * 24 * 3600 * 1000);
}

// ─── AGGREGATE ROWS BY FREQUENCY ─────────────────────────────────────────────
function getWeekStart(dateStr) {
  const d = new Date(dateStr);
  const day = d.getDay() || 7;
  const mon = new Date(d);
  mon.setDate(d.getDate() - day + 1);
  return mon.toISOString().slice(0, 10);
}

function aggregateCashRows(rows, freq) {
  if (freq === "Daily") return rows;
  const getKey = (date) => {
    if (freq === "Weekly")  return getWeekStart(date);
    if (freq === "Monthly") { const d = new Date(date); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}`; }
    if (freq === "Annual")  return String(new Date(date).getFullYear());
    return date;
  };
  const buckets = {};
  rows.forEach(r => {
    const k = getKey(r.date);
    if (!buckets[k]) buckets[k] = { date: r.date, endDate: r.date, fii_buy:0, fii_sell:0, fii_net:0, dii_buy:0, dii_sell:0, dii_net:0 };
    buckets[k].endDate   = r.date;
    buckets[k].fii_buy  += +r.fii_buy  || 0;
    buckets[k].fii_sell += +r.fii_sell || 0;
    buckets[k].fii_net  += +r.fii_net  || 0;
    buckets[k].dii_buy  += +r.dii_buy  || 0;
    buckets[k].dii_sell += +r.dii_sell || 0;
    buckets[k].dii_net  += +r.dii_net  || 0;
  });
  return Object.values(buckets).sort((a, b) => new Date(b.endDate) - new Date(a.endDate));
}

function fmtPeriodLabel(dateStr, freq) {
  if (!dateStr) return "—";
  if (freq === "Annual")  return fmtYear(dateStr);
  if (freq === "Monthly") return fmtMonth(dateStr);
  if (freq === "Weekly")  return `Wk ${fmtDateShort(dateStr)}`;
  return fmtDate(dateStr);
}

function getPointDate(d) {
  return d?.date || d?.fullDate || d?.endDate || null;
}

function pivotDerivData(rows) {
  if (!rows?.length) return [];
  const hasClientType = Object.keys(rows[0]).includes("client_type");
  if (!hasClientType) return [...rows].sort((a, b) => new Date(a.date) - new Date(b.date));
  const byDate = {};
  rows.forEach(r => {
    const d = r.date;
    if (!byDate[d]) byDate[d] = { date: d };
    const ct = (r.client_type || "").toUpperCase();
    if (ct === "FII") {
      byDate[d].fii_fut_long  = +r.index_fut_long  || 0;
      byDate[d].fii_fut_short = +r.index_fut_short || 0;
      byDate[d].fii_long  = (+r.index_fut_long||0)+(+r.index_call_long||0)+(+r.index_put_long||0);
      byDate[d].fii_short = (+r.index_fut_short||0)+(+r.index_call_short||0)+(+r.index_put_short||0);
    } else if (ct === "DII") {
      byDate[d].dii_fut_long  = +r.index_fut_long  || 0;
      byDate[d].dii_fut_short = +r.index_fut_short || 0;
      byDate[d].dii_long  = (+r.index_fut_long||0)+(+r.index_call_long||0)+(+r.index_put_long||0);
      byDate[d].dii_short = (+r.index_fut_short||0)+(+r.index_call_short||0)+(+r.index_put_short||0);
    }
  });
  return Object.values(byDate)
    .map(d => ({ ...d, fii_net: (d.fii_long||0)-(d.fii_short||0), dii_net: (d.dii_long||0)-(d.dii_short||0) }))
    .sort((a, b) => new Date(a.date) - new Date(b.date));
}

// Small helper — a localStorage + in-memory TTL cache keyed by name, reused for
// both the cash and derivatives datasets below so each has its own independent
// freshness window and doesn't force-refetch the other.
//
// RANGE-AWARE: each cache entry also remembers how many years of history it
// actually holds (`years`). A read only counts as "covering" a request if
// years >= requested — this is what lets us fetch just the 1–3Y that's
// visible on first paint instead of always pulling the full 5Y ceiling, and
// then transparently top it up if/when the person picks a wider range.
function makeCache(storageKey) {
  let memData = null, memTs = 0, memYears = 0;
  return {
    read() {
      const now = Date.now();
      if (memData && now - memTs < CACHE_TTL_MS) return { data: memData, years: memYears, stale: false };
      if (typeof window === "undefined") return { data: memData, years: memYears, stale: true };
      try {
        const raw = window.localStorage.getItem(storageKey);
        if (!raw) return { data: null, years: 0, stale: true };
        const parsed = JSON.parse(raw);
        if (!parsed?.data) return { data: null, years: 0, stale: true };
        memData = parsed.data;
        memTs = parsed.ts || 0;
        memYears = parsed.years || 0;
        return { data: parsed.data, years: memYears, stale: now - (parsed.ts || 0) >= CACHE_TTL_MS };
      } catch {
        return { data: null, years: 0, stale: true };
      }
    },
    write(data, years) {
      memData = data;
      memTs = Date.now();
      memYears = years;
      if (typeof window === "undefined") return;
      try { window.localStorage.setItem(storageKey, JSON.stringify({ data, ts: memTs, years })); } catch {}
    },
  };
}

// ─── CASH DATA — fii_dii_activity_mv ───────────────────────────────────────────
// The mv already carries precomputed 5D/20D rolling sums, 20D avg/std, and
// z-score per row (window functions run once in Postgres), so we only select
// the columns the UI actually reads instead of `select=*` (which also pulled
// down created_at and prev_*/*_change columns nobody renders).
//
// RANGE-CAPPED, DEMAND-DRIVEN FETCH: 5Y is the hard ceiling (ViewToggle only
// offers 1Y/3Y/5Y now) and we never fetch beyond it. On top of that, we don't
// pull the full 5Y just because it's the ceiling — we only ever request
// exactly what's needed for the range currently selected/visible (e.g. 1Y on
// first paint), and transparently top up with an additional fetch only if the
// person actually switches to a wider range. This keeps first-load payload
// and localStorage cache size proportional to what's on screen, not to the
// theoretical max.
const cashCache = makeCache("fiidii-cash-cache-v4");
let cashInflight = null, cashInflightYears = 0;
const CASH_SELECT = [
  "date", "fii_buy", "fii_sell", "fii_net", "dii_buy", "dii_sell", "dii_net",
  "fii_net_5d", "fii_net_20d", "dii_net_5d", "dii_net_20d",
].join(",");
const MAX_HISTORY_YEARS = 5;

function cutoffISOForYears(years) {
  const d = new Date();
  d.setFullYear(d.getFullYear() - Math.min(years, MAX_HISTORY_YEARS));
  return d.toISOString().slice(0, 10);
}

async function fetchLatestCashDate() {
  const rows = await sbFetchAll("fii_dii_activity_mv", { select: "date", order: "date.desc", limit: 1 });
  return rows?.[0]?.date || null;
}

async function refreshCashData(years) {
  const boundedYears = Math.min(years, MAX_HISTORY_YEARS);
  // Reuse an in-flight request only if it already covers (or exceeds) what's
  // being asked for now — a bigger concurrent request still gets its own fetch.
  if (cashInflight && cashInflightYears >= boundedYears) return cashInflight;
  cashInflightYears = boundedYears;
  cashInflight = (async () => {
    const rows = await sbFetchAll("fii_dii_activity_mv", {
      select: CASH_SELECT, order: "date.asc", date: `gte.${cutoffISOForYears(boundedYears)}`,
    });
    const data = [...rows].sort((a, b) => new Date(a.date) - new Date(b.date));
    cashCache.write(data, boundedYears);
    return data;
  })().finally(() => { cashInflight = null; cashInflightYears = 0; });
  return cashInflight;
}

async function fetchCashData(years, { preferCache = true, onFresh } = {}) {
  const boundedYears = Math.min(years, MAX_HISTORY_YEARS);
  const cached = cashCache.read();
  const cacheCoversRange = !!cached.data && cached.years >= boundedYears;
  // Background refresh that also hands the fresh rows back to the caller, so the
  // UI updates instead of only the cache (previously the result was discarded).
  const refreshAndNotify = (y) =>
    refreshCashData(y).then((d) => { if (onFresh) onFresh(d); return d; }).catch(() => null);

  if (preferCache && cacheCoversRange && !cached.stale) {
    fetchLatestCashDate()
      .then(remoteLatest => {
        const localLatest = cached.data[cached.data.length - 1]?.date;
        if (remoteLatest && remoteLatest > localLatest) refreshAndNotify(cached.years);
      })
      .catch(() => null);
    return cached.data;
  }
  if (preferCache && cacheCoversRange && cached.stale) {
    refreshAndNotify(cached.years);
    return cached.data;
  }
  // No cache yet, or cache covers a narrower range than requested — fetch
  // exactly the range needed (never more).
  return refreshCashData(boundedYears);
}

// ─── DERIVATIVES DATA — fii_dii_fo_mv ─────────────────────────────────────────────
// Lazy: only fetched the first time the Derivatives tab is actually opened (see
// the component effect below), since most sessions never touch it.
// Only the columns pivotDerivData() actually reads are selected — `select=*`
// was pulling every stock-level/OI column in the table on every load.
// Same range-capped, demand-driven fetch pattern as cash data: 5Y ceiling,
// but only the currently-selected range is actually requested up front.
const derivCache = makeCache("fiidii-deriv-cache-v5"); // v5: mv-backed, bump to invalidate old v4 shape
let derivInflight = null, derivInflightYears = 0;
// fii_dii_fo_mv is a pre-pivoted materialized view — one row per date with
// fii_/dii_ columns already merged and net precomputed server-side.
// Reading it directly instead of the raw fii_dii_fo table (2 rows/date,
// FII + DII, requiring a client-side group-by/pivot) halves the rows
// fetched and removes the JS pivot step, fixing the slow first-load on the
// Derivatives tab. pivotDerivData() already has a fast-path for pre-pivoted
// rows (no `client_type` column), so it's left in place as a no-op sort.
const DERIV_SELECT = [
  "date",
  "fii_fut_long", "fii_fut_short",
  "fii_long", "fii_short", "fii_net",
  "dii_long", "dii_short", "dii_net",
].join(",");

async function refreshDerivData(years) {
  const boundedYears = Math.min(years, MAX_HISTORY_YEARS);
  if (derivInflight && derivInflightYears >= boundedYears) return derivInflight;
  derivInflightYears = boundedYears;
  derivInflight = (async () => {
    const rows = await sbFetchAll("fii_dii_fo_mv", {
      select: DERIV_SELECT, order: "date.asc", date: `gte.${cutoffISOForYears(boundedYears)}`,
    });
    const data = pivotDerivData(rows);
    derivCache.write(data, boundedYears);
    return data;
  })().finally(() => { derivInflight = null; derivInflightYears = 0; });
  return derivInflight;
}

async function fetchDerivData(years, { preferCache = true, onFresh } = {}) {
  const boundedYears = Math.min(years, MAX_HISTORY_YEARS);
  const cached = derivCache.read();
  const cacheCoversRange = !!cached.data && cached.years >= boundedYears;

  if (preferCache && cacheCoversRange && !cached.stale) return cached.data;
  if (preferCache && cacheCoversRange && cached.stale) {
    refreshDerivData(cached.years).then((d) => { if (onFresh) onFresh(d); }).catch(() => null);
    return cached.data;
  }
  return refreshDerivData(boundedYears);
}

// ═══════════════════════════════════════════════════════════════════════════════
// PURE SVG CHARTS
// ═══════════════════════════════════════════════════════════════════════════════
// Called on hover/route-preload from outside the module — only warms the cash
// dataset (Overview/Cash Flow), which covers the tabs people actually land on.
export function prefetchFiiDiiData() {
  const years = RANGE_YEARS["3Y"]; // matches the module's default selected range
  const cached = cashCache.read();
  if (cached.data && cached.years >= years && !cached.stale) return Promise.resolve(cached.data);
  return fetchCashData(years, { preferCache: false }).catch(() => null);
}

// ═══════════════════════════════════════════════════════════════════════════════
// PREMIUM UI LAYER
// Data layer above is unchanged. Everything below is presentation:
//  • charts: memoized static layer + rAF-throttled crosshair (hover never re-renders
//    the paths), bars drawn as one <path> per series instead of 1000s of <rect>s
//  • identity colours (FII = indigo, DII = amber) are consistent across every chart;
//    green/red are reserved for direction (buy/sell, long/short)
//  • keyboard + screen-reader friendly tabs, controls and zoom
// ═══════════════════════════════════════════════════════════════════════════════
const FII_C = "#6366f1", DII_C = "#f59e0b";
const MINUS = "\u2212";
const NUM = { fontVariantNumeric: "tabular-nums" };
const alpha = (hex, a) => hex + Math.round(a * 255).toString(16).padStart(2, "0");
const solidOf = (c, fb) => (typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c) ? c : fb);

const fmtCr = (v) => {
  if (v == null || !isFinite(+v)) return "—";
  const n = Math.round(+v);
  return `${n < 0 ? MINUS : n > 0 ? "+" : ""}₹${Math.abs(n).toLocaleString("en-IN")} Cr`;
};
const fmtCount = (v) => (v == null || !isFinite(+v)) ? "—" : Math.round(+v).toLocaleString("en-IN");
const fmtCountS = (v) => {
  if (v == null || !isFinite(+v)) return "—";
  const n = Math.round(+v);
  return `${n < 0 ? MINUS : n > 0 ? "+" : ""}${Math.abs(n).toLocaleString("en-IN")}`;
};

const CASH_TABLE_PAGE_SIZE = 25;
const TABS = ["Overview", "Cash Flow", "Derivatives"];
const TAB_KEY = "fiidii-active-tab";
const readSavedTab = () => {
  try { const t = window.sessionStorage.getItem(TAB_KEY); return TABS.includes(t) ? t : "Overview"; }
  catch { return "Overview"; }
};

// Chart series are module constants so memoized chart layers keep stable props.
const DERIV_LS_SERIES  = [
  { key: "fiiFutLong",  color: GREEN, name: "FII Long",  plain: true },
  { key: "fiiFutShort", color: RED,   name: "FII Short", plain: true },
];
const DERIV_NET_SERIES = [
  { key: "fiiNet", color: FII_C, name: "FII Net" },
  { key: "diiNet", color: DII_C, name: "DII Net" },
];

// Small stylesheet for the things inline styles can't express (focus rings, row
// hover, keyframes, reduced motion). Colours come from CSS vars set on the root.
const FDM_CSS = `
@keyframes fdm-shimmer{0%{background-position:-400px 0}100%{background-position:400px 0}}
@keyframes fdm-in{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
@keyframes fdm-spin{to{transform:rotate(360deg)}}
.fdm-skel{background:linear-gradient(90deg,var(--fdm-sk1) 25%,var(--fdm-sk2) 50%,var(--fdm-sk1) 75%);background-size:800px 100%;animation:fdm-shimmer 1.4s linear infinite;border-radius:14px}
.fdm-anim{animation:fdm-in .24s ease both}
.fdm-spin{animation:fdm-spin .8s linear infinite}
.fdm-root button{-webkit-tap-highlight-color:transparent}
.fdm-root button:focus-visible{outline:2px solid var(--fdm-accent);outline-offset:2px}
.fdm-root button:not(:disabled):hover{filter:brightness(1.06)}
.fdm-row:hover td{background-color:var(--fdm-hover)!important}
.fdm-scroll::-webkit-scrollbar{height:8px;width:8px}
.fdm-scroll::-webkit-scrollbar-thumb{background:var(--fdm-thumb);border-radius:8px}
@media (prefers-reduced-motion:reduce){.fdm-anim,.fdm-skel,.fdm-spin{animation:none!important}}
`;
const FdmStyle = () => <style>{FDM_CSS}</style>;

const rootVars = (T) => ({
  "--fdm-accent": T.accent,
  "--fdm-hover": T.isDark ? solidOf(T.elevated, "#132238") : "#f1f6fa",
  "--fdm-thumb": T.isDark ? "rgba(148,163,184,0.35)" : "rgba(100,116,139,0.3)",
  "--fdm-sk1": T.isDark ? "rgba(148,163,184,0.08)" : "rgba(15,23,42,0.05)",
  "--fdm-sk2": T.isDark ? "rgba(148,163,184,0.16)" : "rgba(15,23,42,0.1)",
});

// ═══════════════════════════════════════════════════════════════════════════════
// CHART ENGINE
// ═══════════════════════════════════════════════════════════════════════════════
const PAD = { top: 14, right: 16, bottom: 28, left: 52 };
let _chartUid = 0;
const useUid = () => {
  const r = useRef(null);
  if (!r.current) r.current = `fdm${++_chartUid}`;
  return r.current;
};
const r1 = (v) => Math.round(v * 10) / 10;

function useChartWidth(ref) {
  const [w, setW] = useState(600);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const set = (nw) => {
      nw = Math.floor(nw);
      if (nw > 0) setW((p) => (Math.abs(p - nw) < 1 ? p : nw));
    };
    const ro = new ResizeObserver((es) => set(es[0].contentRect.width));
    ro.observe(el);
    set(el.clientWidth);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

function yLabel(v) {
  const a = Math.abs(v);
  if (a >= 100000) return `${v < 0 ? MINUS : ""}${(a / 100000).toFixed(1)}L`;
  if (a >= 1000)   return `${v < 0 ? MINUS : ""}${(a / 1000).toFixed(0)}K`;
  return String(Math.round(v)).replace("-", MINUS);
}

function niceYTicks(minV, maxV, count = 5) {
  const range = maxV - minV || 1;
  const raw   = range / count;
  const mag   = Math.pow(10, Math.floor(Math.log10(raw)));
  const step  = [1, 2, 5, 10].find((n) => mag * n >= raw) * mag;
  const lo    = Math.floor(minV / step) * step;
  const ticks = [];
  // Always end on the first tick that is >= maxV so the top of the data is never clipped.
  for (let i = 0; i < 50; i++) {
    const t = lo + i * step;
    ticks.push(+t.toFixed(8));
    if (t >= maxV) break;
  }
  return ticks;
}

// rAF-throttled hover: at most one state update per frame, and none when the
// index hasn't changed (setState bails out on identical values).
function useRafHover(compute) {
  const [idx, setIdx] = useState(null);
  const raf = useRef(0);
  const onMove = useCallback((clientX) => {
    if (raf.current) cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(() => { raf.current = 0; setIdx(compute(clientX)); });
  }, [compute]);
  const clear = useCallback(() => {
    if (raf.current) { cancelAnimationFrame(raf.current); raf.current = 0; }
    setIdx(null);
  }, []);
  useEffect(() => () => { if (raf.current) cancelAnimationFrame(raf.current); }, []);
  return [idx, onMove, clear];
}

// Legend doubles as the live readout: shows the hovered (or latest) value per series.
const ChartLegend = memo(function ChartLegend({ series, datum, fmt, dateText, kind, T }) {
  return (
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 10 }}>
      {series.map((s) => {
        const v = datum ? +datum[s.key] || 0 : null;
        return (
          <div key={s.key} style={{ display: "inline-flex", alignItems: "center", gap: 7, padding: "5px 11px", borderRadius: 999, background: T.surface || T.bg, border: `1px solid ${T.border}`, fontSize: 11.5, color: T.subtext, fontWeight: 600 }}>
            <span style={{ width: kind === "bar" ? 9 : 14, height: kind === "bar" ? 9 : 3, borderRadius: 2, background: s.color, flexShrink: 0 }} />
            {s.name}
            {v != null && (
              <span style={{ ...NUM, fontFamily: T.fontMono, fontWeight: 700, color: s.plain ? T.text : getColor(v) }}>{fmt(v)}</span>
            )}
          </div>
        );
      })}
      {dateText && <span style={{ marginLeft: "auto", fontSize: 11.5, color: T.subtext, fontWeight: 600, ...NUM }}>{dateText}</span>}
    </div>
  );
});

const ChartGrid = ({ grid, xl, height, cW, T }) => (
  <>
    {grid.map((g) => (
      <g key={g.t}>
        <line x1={PAD.left} x2={PAD.left + cW} y1={g.y} y2={g.y} stroke={T.border}
          strokeDasharray={g.zero ? "none" : "2 4"} strokeWidth={g.zero ? 1.25 : 1} />
        <text x={PAD.left - 8} y={g.y + 3.5} textAnchor="end" fontSize={10} fill={T.subtext} style={NUM}>{g.label}</text>
      </g>
    ))}
    {xl.map((x, i) => (
      <text key={i} x={x.x} y={height - 8} textAnchor="middle" fontSize={10} fill={T.subtext}>{x.t}</text>
    ))}
  </>
);

const DatePill = ({ x, W, height, text, T }) => {
  const w = 88;
  const left = Math.max(2, Math.min(W - w - 2, x - w / 2));
  return (
    <g style={{ pointerEvents: "none" }}>
      <rect x={left} y={height - 22} width={w} height={20} rx={6} fill={T.isDark ? "#e2e8f0" : "#0f172a"} />
      <text x={left + w / 2} y={height - 8} textAnchor="middle" fontSize={10.5} fontWeight={700} fill={T.isDark ? "#0f172a" : "#f8fafc"}>{text}</text>
    </g>
  );
};

const ZoomBtn = ({ onClick, label, children, T, disabled }) => (
  <button type="button" onClick={onClick} aria-label={label} title={label} disabled={disabled}
    style={{ minWidth: 30, height: 30, padding: "0 9px", borderRadius: 8, border: `1px solid ${T.border}`, background: T.surface || T.bg, color: T.subtext, fontSize: 13, fontWeight: 700, cursor: disabled ? "default" : "pointer", opacity: disabled ? 0.4 : 1, fontFamily: "inherit" }}>
    {children}
  </button>
);

// ── LINE CHART ────────────────────────────────────────────────────────────────
function buildLineGeo({ visible, series, cW, cH, height, uid }) {
  const allVals = visible.flatMap((d) => series.map((s) => +d[s.key] || 0));
  const minV = Math.min(0, ...allVals), maxV = Math.max(0, ...allVals);
  const ticks = niceYTicks(minV, maxV);
  const lo = ticks[0], hi = ticks[ticks.length - 1], span = hi - lo || 1;
  const n = visible.length;
  const px = (i) => PAD.left + (i / Math.max(n - 1, 1)) * cW;
  const py = (v) => PAD.top + cH - ((+v - lo) / span) * cH;
  const zeroY = py(0);
  const every = Math.max(1, Math.ceil(n / (cW < 420 ? 4 : 8)));
  const xl = [];
  visible.forEach((d, i) => { if (i % every === 0) xl.push({ x: px(i), t: d.label }); });
  const paths = series.map((s) => {
    const pts = visible.map((d, i) => [r1(px(i)), r1(py(+d[s.key] || 0))]);
    let d = `M${pts[0][0]},${pts[0][1]}`;
    for (let i = 1; i < pts.length; i++) {
      const cpx = r1((pts[i - 1][0] + pts[i][0]) / 2);
      d += `C${cpx},${pts[i - 1][1]} ${cpx},${pts[i][1]} ${pts[i][0]},${pts[i][1]}`;
    }
    const fillD = pts.length > 1 ? `${d}L${pts[pts.length - 1][0]},${r1(zeroY)}L${pts[0][0]},${r1(zeroY)}Z` : "";
    return { key: s.key, color: s.color, dashed: s.dashed, d, fillD, gid: `${uid}-${s.key}` };
  });
  return { px, py, zeroY, xl, paths, grid: ticks.map((t) => ({ t, y: py(t), label: yLabel(t), zero: t === 0 })), height };
}

const LineStatic = memo(function LineStatic({ geo, cW, cH, uid, fill, height, T }) {
  return (
    <g>
      <defs>
        {geo.paths.map((p) => (
          <linearGradient key={p.key} id={p.gid} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={p.color} stopOpacity={0.26} />
            <stop offset="100%" stopColor={p.color} stopOpacity={0} />
          </linearGradient>
        ))}
        <clipPath id={`${uid}-clip`}><rect x={PAD.left} y={PAD.top - 2} width={cW} height={cH + 4} /></clipPath>
      </defs>
      <ChartGrid grid={geo.grid} xl={geo.xl} height={height} cW={cW} T={T} />
      <g clipPath={`url(#${uid}-clip)`}>
        {geo.paths.map((p) => (
          <g key={p.key}>
            {fill && p.fillD && <path d={p.fillD} fill={`url(#${p.gid})`} />}
            <path d={p.d} fill="none" stroke={p.color} strokeWidth={2} strokeDasharray={p.dashed ? "6 3" : undefined} strokeLinecap="round" strokeLinejoin="round" />
          </g>
        ))}
      </g>
    </g>
  );
});

function SvgLineChart({ data, series, height = 240, fill = false, fmt = fmtCr, T }) {
  const wrapRef = useRef(null);
  const svgRef  = useRef(null);
  const uid = useUid();
  const W = useChartWidth(wrapRef);
  const n = data?.length || 0;

  // Viewport into the full dataset (zoom/pan)
  const [vp, setVp] = useState({ start: 0, end: null });
  useEffect(() => { setVp({ start: 0, end: null }); }, [data]);
  const vpEnd   = vp.end ?? n - 1;
  const vpStart = Math.max(0, Math.min(vp.start, vpEnd - 1));
  const isZoomed = n > 0 && (vpStart > 0 || vpEnd < n - 1);

  const visible = useMemo(() => (n ? data.slice(vpStart, vpEnd + 1) : []), [data, n, vpStart, vpEnd]);
  const cW = Math.max(10, W - PAD.left - PAD.right);
  const cH = height - PAD.top - PAD.bottom;
  const geo = useMemo(
    () => (visible.length ? buildLineGeo({ visible, series, cW, cH, height, uid }) : null),
    [visible, series, cW, cH, height, uid]
  );

  const hoverCompute = useCallback((clientX) => {
    const el = svgRef.current;
    if (!el || !visible.length) return null;
    const rect = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left - PAD.left) / cW));
    return Math.round(ratio * (visible.length - 1));
  }, [cW, visible.length]);
  const [hi, hoverMove, hoverClear] = useRafHover(hoverCompute);

  const zoomBy = useCallback((dir, ratio = 0.5) => {
    setVp((cur) => {
      const end = cur.end ?? n - 1;
      const start = Math.max(0, Math.min(cur.start, end - 1));
      const curLen = end - start + 1;
      const step = Math.max(1, Math.round(curLen * 0.2));
      const newLen = Math.min(n, Math.max(Math.min(20, n), curLen + dir * step));
      const anchor = start + Math.round(ratio * (curLen - 1));
      let ns = Math.round(anchor - ratio * (newLen - 1)), ne = ns + newLen - 1;
      if (ns < 0) { ns = 0; ne = newLen - 1; }
      if (ne >= n) { ne = n - 1; ns = ne - newLen + 1; }
      return { start: Math.max(0, ns), end: ne };
    });
  }, [n]);
  const resetZoom = useCallback(() => setVp({ start: 0, end: null }), []);

  // Ctrl/⌘ + wheel zooms. Plain wheel is left alone so the page always scrolls.
  const onWheel = useCallback((e) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return;
    zoomBy(e.deltaY > 0 ? 1 : -1, Math.max(0, Math.min(1, (e.clientX - rect.left - PAD.left) / cW)));
  }, [zoomBy, cW]);
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [onWheel]);

  // Drag-to-pan (mouse)
  const panning = useRef(false), panX = useRef(0), panVP = useRef(null);
  const [grabbing, setGrabbing] = useState(false);
  const onMouseDown = (e) => {
    panning.current = true; setGrabbing(true);
    panX.current = e.clientX; panVP.current = { start: vpStart, end: vpEnd };
    e.preventDefault();
  };
  const panTo = useCallback((dx, base) => {
    const curLen = base.end - base.start + 1;
    const shift = -Math.round((dx / cW) * curLen);
    let ns = base.start + shift, ne = base.end + shift;
    if (ns < 0) { ns = 0; ne = curLen - 1; }
    if (ne >= n) { ne = n - 1; ns = ne - curLen + 1; }
    setVp({ start: Math.max(0, ns), end: ne });
  }, [cW, n]);
  useEffect(() => {
    const move = (e) => { if (panning.current) panTo(e.clientX - panX.current, panVP.current); };
    const up = () => { panning.current = false; setGrabbing(false); };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
    return () => { window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up); };
  }, [panTo]);

  // Touch: drag pans, and the crosshair follows the finger
  const touchRef = useRef(null);
  const onTouchStart = (e) => {
    if (e.touches.length !== 1) return;
    touchRef.current = { x: e.touches[0].clientX, start: vpStart, end: vpEnd };
    hoverMove(e.touches[0].clientX);
  };
  const onTouchMove = (e) => {
    if (!touchRef.current || e.touches.length !== 1) return;
    if (isZoomed) panTo(e.touches[0].clientX - touchRef.current.x, touchRef.current);
    hoverMove(e.touches[0].clientX);
  };

  const datum = visible.length ? visible[hi != null ? hi : visible.length - 1] : null;
  const dateText = datum ? fmtDate(getPointDate(datum)) : "";

  return (
    <div ref={wrapRef} style={{ width: "100%", userSelect: "none" }}>
      <ChartLegend series={series} datum={datum} fmt={fmt} dateText={hi != null ? dateText : `Latest · ${dateText}`} kind="line" T={T} />
      {!geo ? <div style={{ height }} /> : (
        <div style={{ position: "relative" }}>
          <svg ref={svgRef} width={W} height={height} role="img"
            aria-label={`${series.map((s) => s.name).join(" and ")} chart, ${visible.length} sessions. Latest ${datum ? series.map((s) => `${s.name} ${fmt(+datum[s.key] || 0)}`).join(", ") : ""}`}
            style={{ display: "block", overflow: "visible", touchAction: "pan-y", cursor: grabbing ? "grabbing" : "crosshair" }}
            onMouseDown={onMouseDown}
            onMouseMove={(e) => hoverMove(e.clientX)}
            onMouseLeave={hoverClear}
            onDoubleClick={resetZoom}
            onTouchStart={onTouchStart}
            onTouchMove={onTouchMove}
            onTouchEnd={() => { touchRef.current = null; }}
          >
            <LineStatic geo={geo} cW={cW} cH={cH} uid={uid} fill={fill} height={height} T={T} />
            {hi != null && visible[hi] && (() => {
              const x = geo.px(hi);
              return (
                <g style={{ pointerEvents: "none" }}>
                  <line x1={x} x2={x} y1={PAD.top} y2={PAD.top + cH} stroke={T.subtext} strokeOpacity={0.55} strokeDasharray="3 3" />
                  {series.map((s) => (
                    <circle key={s.key} cx={x} cy={geo.py(+visible[hi][s.key] || 0)} r={4.5} fill={s.color} stroke={T.isDark ? "#0c1828" : "#fff"} strokeWidth={2} />
                  ))}
                  <DatePill x={x} W={W} height={height} text={fmtDate(getPointDate(visible[hi]))} T={T} />
                </g>
              );
            })()}
          </svg>
        </div>
      )}
      {n > 40 && (
        <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 10, flexWrap: "wrap" }}>
          <ZoomBtn onClick={() => zoomBy(-1)} label="Zoom in" T={T}>＋</ZoomBtn>
          <ZoomBtn onClick={() => zoomBy(1)} label="Zoom out" T={T} disabled={!isZoomed}>－</ZoomBtn>
          <ZoomBtn onClick={resetZoom} label="Reset zoom" T={T} disabled={!isZoomed}>Reset</ZoomBtn>
          <span style={{ fontSize: 11, color: T.subtext, marginLeft: 4 }}>Drag to pan · Ctrl/⌘ + scroll to zoom · double-click to reset</span>
        </div>
      )}
    </div>
  );
}

// ── BAR CHART ─────────────────────────────────────────────────────────────────
function buildBarGeo({ data, series, cW, cH, height }) {
  const n = data.length, ns = series.length;
  const allVals = data.flatMap((d) => series.map((s) => +d[s.key] || 0));
  const minV = Math.min(0, ...allVals), maxV = Math.max(0, ...allVals);
  const ticks = niceYTicks(minV, maxV);
  const lo = ticks[0], hi = ticks[ticks.length - 1], span = hi - lo || 1;
  const py = (v) => PAD.top + cH - ((+v - lo) / span) * cH;
  const zeroY = py(0);
  const groupW = cW / n;
  const gap = groupW > 8 ? 1.5 : 0;
  const bw = Math.max(0.8, Math.min(22, (groupW * 0.8 - (ns - 1) * gap) / ns));
  const total = ns * bw + (ns - 1) * gap;
  const every = Math.max(1, Math.ceil(n / (cW < 420 ? 4 : 8)));
  const xl = [];
  const paths = series.map((s, si) => {
    let d = "";
    for (let i = 0; i < n; i++) {
      const v = +data[i][s.key] || 0;
      const x = PAD.left + i * groupW + (groupW - total) / 2 + si * (bw + gap);
      const y = v >= 0 ? py(v) : zeroY;
      const h = Math.max(1, Math.abs(py(v) - zeroY));
      d += `M${r1(x)} ${r1(y)}h${r1(bw)}v${r1(h)}h${-r1(bw)}z`;
    }
    return { key: s.key, color: s.color, d };
  });
  for (let i = 0; i < n; i += every) xl.push({ x: PAD.left + i * groupW + groupW / 2, t: data[i].label });
  return { groupW, paths, xl, grid: ticks.map((t) => ({ t, y: py(t), label: yLabel(t), zero: t === 0 })) };
}

const BarStatic = memo(function BarStatic({ geo, cW, height, T }) {
  return (
    <g>
      <ChartGrid grid={geo.grid} xl={geo.xl} height={height} cW={cW} T={T} />
      {geo.paths.map((p) => <path key={p.key} d={p.d} fill={p.color} fillOpacity={0.92} />)}
    </g>
  );
});

function SvgBarChart({ data, series, height = 220, fmt = fmtCr, T }) {
  const wrapRef = useRef(null);
  const svgRef  = useRef(null);
  const W = useChartWidth(wrapRef);
  const n = data?.length || 0;
  const cW = Math.max(10, W - PAD.left - PAD.right);
  const cH = height - PAD.top - PAD.bottom;
  const geo = useMemo(() => (n ? buildBarGeo({ data, series, cW, cH, height }) : null), [data, n, series, cW, cH, height]);

  const hoverCompute = useCallback((clientX) => {
    const el = svgRef.current;
    if (!el || !n) return null;
    const rect = el.getBoundingClientRect();
    return Math.max(0, Math.min(n - 1, Math.floor((clientX - rect.left - PAD.left) / (cW / n))));
  }, [cW, n]);
  const [hi, hoverMove, hoverClear] = useRafHover(hoverCompute);

  const datum = n ? data[hi != null ? hi : n - 1] : null;
  const dateText = datum ? fmtDate(datum.date) : "";

  return (
    <div ref={wrapRef} style={{ width: "100%" }}>
      <ChartLegend series={series} datum={datum} fmt={fmt} dateText={hi != null ? dateText : `Latest · ${dateText}`} kind="bar" T={T} />
      {!geo ? <div style={{ height }} /> : (
        <svg ref={svgRef} width={W} height={height} role="img"
          aria-label={`${series.map((s) => s.name).join(" and ")} bar chart, ${n} sessions`}
          style={{ display: "block", overflow: "visible", touchAction: "pan-y", cursor: "crosshair" }}
          onMouseMove={(e) => hoverMove(e.clientX)}
          onMouseLeave={hoverClear}
          onTouchStart={(e) => hoverMove(e.touches[0].clientX)}
          onTouchMove={(e) => hoverMove(e.touches[0].clientX)}
        >
          <BarStatic geo={geo} cW={cW} height={height} T={T} />
          {hi != null && (
            <g style={{ pointerEvents: "none" }}>
              <rect x={PAD.left + hi * geo.groupW} y={PAD.top} width={geo.groupW} height={cH} fill={T.text} fillOpacity={0.07} />
              <DatePill x={PAD.left + hi * geo.groupW + geo.groupW / 2} W={W} height={height} text={dateText} T={T} />
            </g>
          )}
        </svg>
      )}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// UI PRIMITIVES
// ═══════════════════════════════════════════════════════════════════════════════
const Pill = ({ color, children, title }) => (
  <span title={title} style={{ display: "inline-flex", alignItems: "center", gap: 5, background: alpha(color, 0.12), color, border: `1px solid ${alpha(color, 0.25)}`, borderRadius: 999, padding: "3px 9px", fontSize: 10.5, fontWeight: 800, letterSpacing: 0.8, whiteSpace: "nowrap" }}>{children}</span>
);

const SectionTitle = ({ title, sub, right, T, isMobile }) => (
  <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", flexWrap: "wrap", gap: 10, marginBottom: 14 }}>
    <div style={{ minWidth: 0 }}>
      <h2 style={{ margin: 0, fontSize: isMobile ? 16 : 18, fontWeight: 800, color: T.text, letterSpacing: -0.3 }}>{title}</h2>
      {sub && <div style={{ fontSize: 12.5, color: T.subtext, marginTop: 3, lineHeight: 1.5 }}>{sub}</div>}
    </div>
    {right}
  </div>
);

const ViewToggle = ({ options, value, onChange, T, dataSpanYears, label }) => (
  <div role="group" aria-label={label || "View options"} style={{ display: "inline-flex", gap: 2, background: T.surface || T.bg, borderRadius: 999, padding: 3, border: `1px solid ${T.border}`, flexShrink: 0 }}>
    {options.map((opt) => {
      const years = RANGE_YEARS[opt] || null;
      const exceeds = dataSpanYears != null && years != null && years > dataSpanYears;
      const active = value === opt;
      return (
        <button key={opt} type="button" aria-pressed={active} onClick={() => onChange(opt)}
          title={exceeds ? `Only ~${dataSpanYears.toFixed(1)}Y of data available (from Apr 2022). Showing all available data.` : undefined}
          style={{
            minHeight: 32, padding: "0 13px", fontSize: 12, fontWeight: 700, borderRadius: 999, border: "none",
            cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap",
            background: active ? (T.tabActiveBg || T.card) : "transparent",
            color: active ? (T.tabActiveText || T.text) : T.subtext,
            boxShadow: active ? `inset 0 0 0 1px ${T.accentMuted}` : "none",
            transition: "background .15s, color .15s", opacity: exceeds && !active ? 0.65 : 1,
          }}>
          {opt}{exceeds && <span aria-hidden="true" style={{ marginLeft: 2, fontSize: 8, color: AMBER, fontWeight: 800, verticalAlign: "super" }}>★</span>}
        </button>
      );
    })}
  </div>
);

const Sparkline = memo(function Sparkline({ values, height, T }) {
  const g = useMemo(() => {
    const n = values.length;
    if (!n) return { pos: "", neg: "", mid: height / 2 };
    const mx = Math.max(1, ...values.map(Math.abs));
    const mid = height / 2, bw = 100 / n;
    let pos = "", neg = "";
    values.forEach((v, i) => {
      const bh = Math.max(1, (Math.abs(v) / mx) * (mid - 2));
      const x = (i * bw + bw * 0.15).toFixed(2), w = (bw * 0.7).toFixed(2);
      if (v >= 0) pos += `M${x} ${(mid - bh).toFixed(1)}h${w}v${bh.toFixed(1)}h-${w}z`;
      else neg += `M${x} ${mid}h${w}v${bh.toFixed(1)}h-${w}z`;
    });
    return { pos, neg, mid };
  }, [values, height]);
  return (
    <svg viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" width="100%" height={height} aria-hidden="true" style={{ display: "block" }}>
      <line x1="0" x2="100" y1={g.mid} y2={g.mid} stroke={T.border} strokeWidth="1" vectorEffect="non-scaling-stroke" />
      <path d={g.pos} fill={GREEN} fillOpacity={0.9} />
      <path d={g.neg} fill={RED} fillOpacity={0.9} />
    </svg>
  );
});

const HeroCard = memo(function HeroCard({ label, tag, color, value, spark, d5, d20, note, T, isMobile, showPill = true }) {
  const dir = value > 0 ? "BUY" : value < 0 ? "SELL" : null;
  const mini = (k, v) => (
    <div style={{ flex: 1, minWidth: 0 }}>
      <div style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: 0.8, color: T.subtext, textTransform: "uppercase" }}>{k}</div>
      <div style={{ ...NUM, fontFamily: T.fontMono, fontSize: 13.5, fontWeight: 700, color: getColor(v), marginTop: 2 }}>{fmtCr(v)}</div>
    </div>
  );
  return (
    <div className="fdm-anim" style={{ position: "relative", background: T.isDark ? (T.elevated || T.surface) : T.card, border: `1px solid ${T.border}`, borderRadius: T.radiusMd || 18, padding: "18px 18px 16px", boxShadow: T.shadowSoft, display: "flex", flexDirection: "column", gap: 10, minWidth: 0, overflow: "hidden" }}>
      <div aria-hidden="true" style={{ position: "absolute", top: 0, left: 0, right: 0, height: 3, background: `linear-gradient(90deg, ${color}, ${alpha(color, 0)})` }} />
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
          <span aria-hidden="true" style={{ width: 9, height: 9, borderRadius: 3, background: color, flexShrink: 0 }} />
          <span style={{ fontSize: 12, fontWeight: 800, letterSpacing: 1, textTransform: "uppercase", color: T.text }}>{label}</span>
          {tag && <span style={{ fontSize: 11, color: T.subtext, fontWeight: 600, whiteSpace: "nowrap" }}>{tag}</span>}
        </div>
        {showPill && dir && <Pill color={dir === "BUY" ? GREEN : RED}>{dir === "BUY" ? "▲ NET BUY" : "▼ NET SELL"}</Pill>}
      </div>
      <div style={{ ...NUM, fontFamily: T.fontMono, fontSize: isMobile ? 26 : 29, fontWeight: 800, letterSpacing: -1, color: getColor(value), lineHeight: 1.1 }}>{fmtCr(value)}</div>
      <div style={{ fontSize: 12, color: T.subtext, lineHeight: 1.45, minHeight: 17 }}>{note || "Latest session net flow"}</div>
      <div>
        <Sparkline values={spark} height={isMobile ? 36 : 44} T={T} />
        <div style={{ fontSize: 10, color: T.subtext, marginTop: 3, letterSpacing: 0.4 }}>LAST {spark.length} SESSIONS</div>
      </div>
      <div style={{ display: "flex", gap: 12, paddingTop: 10, borderTop: `1px solid ${T.border}` }}>
        {mini("5-day", d5)}{mini("20-day", d20)}
      </div>
    </div>
  );
});

const StatTile = memo(function StatTile({ label, value, color, sub, T }) {
  return (
    <div className="fdm-anim" style={{ background: T.isDark ? (T.elevated || T.surface) : T.card, border: `1px solid ${T.border}`, borderRadius: T.radiusMd || 18, padding: "14px 16px", boxShadow: T.shadowSoft, minWidth: 0 }}>
      <div style={{ fontSize: 10.5, fontWeight: 800, letterSpacing: 1, textTransform: "uppercase", color: T.subtext }}>{label}</div>
      <div style={{ ...NUM, fontFamily: T.fontMono, fontSize: 20, fontWeight: 800, letterSpacing: -0.6, color: color || T.text, marginTop: 6, overflowWrap: "anywhere" }}>{value}</div>
      {sub && <div style={{ fontSize: 11.5, color: T.subtext, marginTop: 4 }}>{sub}</div>}
    </div>
  );
});

const tileGrid = { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 12 };

const TablePagination = ({ page, totalPages, onChange, T }) => {
  if (totalPages <= 1) return null;
  const pages = [];
  for (let p = 1; p <= totalPages; p++) {
    if (p === 1 || p === totalPages || Math.abs(p - page) <= 1) pages.push(p);
    else if (pages[pages.length - 1] !== "…") pages.push("…");
  }
  const btn = (active, disabled) => ({
    minWidth: 36, height: 36, padding: "0 10px", borderRadius: 10, border: `1px solid ${active ? T.accentMuted : T.border}`, fontFamily: "inherit",
    background: active ? (T.tabActiveBg || T.card) : "transparent", color: active ? (T.tabActiveText || T.text) : T.subtext,
    fontSize: 12, fontWeight: 700, cursor: disabled ? "default" : "pointer", opacity: disabled ? 0.4 : 1,
  });
  return (
    <nav aria-label="Table pages" style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 6, marginTop: 14, flexWrap: "wrap" }}>
      <button type="button" onClick={() => onChange(Math.max(1, page - 1))} disabled={page === 1} style={btn(false, page === 1)}>‹ Prev</button>
      {pages.map((p, i) => p === "…"
        ? <span key={`e${i}`} style={{ color: T.subtext, fontSize: 12, padding: "0 2px" }}>…</span>
        : <button key={p} type="button" aria-current={p === page ? "page" : undefined} onClick={() => onChange(p)} style={btn(p === page, false)}>{p}</button>)}
      <button type="button" onClick={() => onChange(Math.min(totalPages, page + 1))} disabled={page === totalPages} style={btn(false, page === totalPages)}>Next ›</button>
    </nav>
  );
};

const Skel = ({ h, w = "100%", r }) => <div className="fdm-skel" style={{ height: h, width: w, ...(r ? { borderRadius: r } : null) }} />;

const TabSkeleton = ({ isMobile }) => (
  <div aria-busy="true" aria-label="Loading" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
    <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "repeat(3, minmax(0,1fr))", gap: 12 }}>
      <Skel h={isMobile ? 150 : 218} r={18} /><Skel h={isMobile ? 150 : 218} r={18} /><Skel h={isMobile ? 150 : 218} r={18} />
    </div>
    <Skel h={isMobile ? 280 : 400} r={22} />
  </div>
);

const ErrorState = ({ message, onRetry, T }) => (
  <div role="alert" style={{ textAlign: "center", padding: "56px 24px", color: T.text }}>
    <div aria-hidden="true" style={{ fontSize: 30 }}>⚠️</div>
    <div style={{ fontSize: 16, fontWeight: 800, marginTop: 10 }}>Couldn’t load institutional flow data</div>
    <div style={{ fontSize: 13, color: T.subtext, margin: "6px auto 18px", maxWidth: 440, lineHeight: 1.5 }}>{message}</div>
    <button type="button" onClick={onRetry} style={{ minHeight: 40, padding: "0 20px", borderRadius: 999, border: `1px solid ${T.accentMuted}`, background: T.tabActiveBg, color: T.tabActiveText || T.accent, fontWeight: 700, fontSize: 13, cursor: "pointer", fontFamily: "inherit" }}>Try again</button>
  </div>
);

function exportCashCsv(rows, freq) {
  const head = ["Period end", "FII Buy", "FII Sell", "FII Net", "DII Buy", "DII Sell", "DII Net"];
  const lines = [head.join(",")].concat(rows.map((r) =>
    [r.endDate || r.date, r.fii_buy, r.fii_sell, r.fii_net, r.dii_buy, r.dii_sell, r.dii_net].map((v) => (v == null ? "" : v)).join(",")));
  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = `fii-dii-cash-${freq.toLowerCase()}.csv`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ═══════════════════════════════════════════════════════════════════════════════
// TABS — hoisted + memoized (only the active tab is mounted)
// ═══════════════════════════════════════════════════════════════════════════════
const OverviewTab = memo(function OverviewTab({ cashMemo, overviewTabData, isMobile, T, card, noData, flowView, setFlowView, overviewRange, setOverviewRange }) {
  const spark = useMemo(() => {
    const d = (cashMemo.daily || []).slice(-30);
    return { fii: d.map((x) => x.fiiNet), dii: d.map((x) => x.diiNet), net: d.map((x) => x.fiiNet + x.diiNet) };
  }, [cashMemo.daily]);
  if (!cashMemo.latest) return noData("No institutional flow data available yet.");

  const { fii1, dii1, fii5, dii5, fii20, dii20, sellStreak } = cashMemo;
  const { isRolling, spanYears, chartData, chartSeries, rangeExceedsData } = overviewTabData;

  let read;
  if (fii1 < 0 && dii1 > 0) read = `DII absorbed ${Math.round((dii1 / Math.abs(fii1)) * 100)}% of FII selling`;
  else if (fii1 < 0 && dii1 < 0) read = "Both selling — risk-off session";
  else if (fii1 > 0 && dii1 > 0) read = "Both buying — broad accumulation";
  else if (fii1 > 0 && dii1 < 0) read = "FII buying while DII sells";
  else read = "Flat session";

  const chartH = isMobile ? 250 : 340;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <section aria-label="Latest session summary" style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "repeat(3, minmax(0,1fr))", gap: 12 }}>
        <HeroCard label="FII" tag="Foreign" color={FII_C} value={fii1} spark={spark.fii} d5={fii5} d20={fii20} isMobile={isMobile} T={T}
          note={sellStreak >= 3 ? `Net seller for ${sellStreak} sessions running` : "Latest session net flow"} />
        <HeroCard label="DII" tag="Domestic" color={DII_C} value={dii1} spark={spark.dii} d5={dii5} d20={dii20} isMobile={isMobile} T={T} />
        <HeroCard label="Combined" tag="FII + DII" color={T.accent} value={fii1 + dii1} spark={spark.net} d5={fii5 + dii5} d20={fii20 + dii20} isMobile={isMobile} T={T} showPill={false} note={read} />
      </section>

      <section style={card} aria-label="Institutional flow chart">
        <SectionTitle T={T} isMobile={isMobile}
          title="Institutional Flow"
          sub={isRolling ? "20-day rolling net — trend momentum (₹ Cr)" : "Daily net flows by session (₹ Cr)"}
          right={
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <ViewToggle label="Chart mode" options={["Daily", "20D Rolling"]} value={flowView} onChange={setFlowView} T={T} />
              <ViewToggle label="Date range" options={["1Y", "3Y", "5Y"]} value={overviewRange} onChange={setOverviewRange} T={T} dataSpanYears={spanYears} />
            </div>
          } />
        {isRolling
          ? <SvgLineChart data={chartData} series={chartSeries} height={chartH} fill={true} T={T} />
          : <SvgBarChart data={chartData} series={chartSeries} height={chartH} T={T} />}
        {rangeExceedsData && (
          <div style={{ fontSize: 11.5, color: AMBER, marginTop: 10, display: "flex", alignItems: "center", gap: 6 }}>
            <span aria-hidden="true">★</span>
            <span>Data starts 8 Apr 2022 — showing all {chartData.length} sessions ({spanYears.toFixed(1)} years).</span>
          </div>
        )}
      </section>
    </div>
  );
});

const STATUS_HELP = {
  "Absorbed": "FII were net sellers and DII bought more than FII sold",
  "Risk-Off": "Both FII and DII were net sellers",
  "Both Buy": "Both FII and DII were net buyers",
};

const CashFlowTab = memo(function CashFlowTab({ cashMemo, cashFlowAggRows, cashFlowPageRows, cashPageClamped, cashPageCount, setCashPage, cashFreq, setCashFreq, isMobile, T, card, noData }) {
  const base = solidOf(T.isDark ? T.surface : T.card, T.isDark ? T.bg : "#ffffff");
  const maxNet = useMemo(() => ({
    fii: Math.max(1, ...cashFlowPageRows.map((r) => Math.abs(r.fiiN))),
    dii: Math.max(1, ...cashFlowPageRows.map((r) => Math.abs(r.diiN))),
  }), [cashFlowPageRows]);
  if (!cashMemo.latest) return noData("No cash flow data available yet.");

  const { fii5, dii5, fii20, dii20, sellStreak } = cashMemo;
  const from = cashFlowAggRows.length === 0 ? 0 : (cashPageClamped - 1) * CASH_TABLE_PAGE_SIZE + 1;
  const to = Math.min(cashPageClamped * CASH_TABLE_PAGE_SIZE, cashFlowAggRows.length);

  const th = (i) => ({
    padding: "10px 12px", textAlign: i === 0 ? "left" : "right", fontSize: 10.5, fontWeight: 700, letterSpacing: 0.6, textTransform: "uppercase",
    color: T.subtext, borderBottom: `1px solid ${T.border}`, whiteSpace: "nowrap", backgroundColor: base,
    ...(i === 0 ? { position: "sticky", left: 0, zIndex: 2 } : null),
  });
  const td = (extra) => ({ padding: "10px 12px", borderBottom: `1px solid ${T.border}`, backgroundColor: base, whiteSpace: "nowrap", ...extra });
  const bar = (v, mx, color) => {
    const pct = Math.min(100, (Math.abs(v) / mx) * 100);
    return `linear-gradient(270deg, ${alpha(color, 0.16)} ${pct}%, transparent ${pct}%)`;
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {sellStreak >= 3 && (
        <div role="status" style={{ ...card, display: "flex", alignItems: "center", gap: 12, borderLeft: `4px solid ${RED}`, background: alpha(RED, 0.06) }}>
          <span aria-hidden="true" style={{ fontSize: 18 }}>⚠️</span>
          <div>
            <div style={{ fontSize: 14, fontWeight: 800, color: RED }}>FII net selling for {sellStreak} consecutive sessions</div>
            <div style={{ fontSize: 12, color: T.subtext, marginTop: 2 }}>Streak counted back from the latest session.</div>
          </div>
        </div>
      )}

      <section aria-label="Rolling flow metrics" style={tileGrid}>
        <StatTile T={T} label="FII · 5 day"  value={fmtCr(fii5)}  color={getColor(fii5)} />
        <StatTile T={T} label="FII · 20 day" value={fmtCr(fii20)} color={getColor(fii20)} />
        <StatTile T={T} label="DII · 5 day"  value={fmtCr(dii5)}  color={getColor(dii5)} />
        <StatTile T={T} label="DII · 20 day" value={fmtCr(dii20)} color={getColor(dii20)} />
      </section>

      <section style={card} aria-label="Cash flow table">
        <SectionTitle T={T} isMobile={isMobile}
          title="Cash Market Flows"
          sub={`₹ Crore · showing ${from}–${to} of ${cashFlowAggRows.length} periods`}
          right={
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <ViewToggle label="Table frequency" options={["Daily", "Weekly", "Monthly", "Annual"]} value={cashFreq} onChange={setCashFreq} T={T} />
              <button type="button" onClick={() => exportCashCsv(cashFlowAggRows, cashFreq)} title="Download all rows at this frequency as CSV"
                style={{ minHeight: 38, padding: "0 14px", borderRadius: 999, border: `1px solid ${T.border}`, background: T.surface || T.bg, color: T.text, fontSize: 12, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}>↓ CSV</button>
            </div>
          } />
        <div className="fdm-scroll" style={{ overflowX: "auto", margin: "0 -4px", padding: "0 4px" }}>
          <table style={{ width: "100%", borderCollapse: "separate", borderSpacing: 0, fontSize: 12.5, minWidth: 720 }}>
            <thead>
              <tr>
                <th style={{ ...th(0), borderBottom: "none" }} />
                <th colSpan={3} style={{ ...th(1), textAlign: "center", color: FII_C, borderBottom: `2px solid ${alpha(FII_C, 0.55)}` }}>FII</th>
                <th colSpan={3} style={{ ...th(1), textAlign: "center", color: DII_C, borderBottom: `2px solid ${alpha(DII_C, 0.55)}` }}>DII</th>
                <th style={{ ...th(1), borderBottom: "none" }} />
              </tr>
              <tr>
                {["Period", "Buy", "Sell", "Net", "Buy", "Sell", "Net", "Status"].map((h, i) => <th key={i} scope="col" style={th(i)}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {cashFlowPageRows.map((row, i) => {
                const { fiiN, diiN, chg, abs, label } = row;
                const absC = abs === "Absorbed" ? GREEN : abs === "Risk-Off" ? RED : abs === "Both Buy" ? BLUE : T.subtext;
                const mono = { ...NUM, fontFamily: T.fontMono, textAlign: "right" };
                return (
                  <tr key={`${row.endDate || row.date}-${i}`} className="fdm-row">
                    <th scope="row" style={td({ textAlign: "left", fontWeight: 700, color: T.text, position: "sticky", left: 0, zIndex: 1 })}>{label}</th>
                    <td style={td({ ...mono, color: T.subtext })}>{fmtCountS(row.fii_buy).replace("+", "")}</td>
                    <td style={td({ ...mono, color: T.subtext })}>{fmtCountS(row.fii_sell).replace("+", "")}</td>
                    <td style={td({ ...mono, fontWeight: 800, color: getColor(fiiN), backgroundImage: bar(fiiN, maxNet.fii, getColor(fiiN)) })}>
                      {fmtCountS(fiiN)}
                      {chg !== null && <span style={{ fontSize: 9.5, marginLeft: 5, fontWeight: 700, color: chg >= 0 ? GREEN : RED }}>{chg >= 0 ? "▲" : "▼"}{Math.abs(chg).toFixed(0)}%</span>}
                    </td>
                    <td style={td({ ...mono, color: T.subtext })}>{fmtCountS(row.dii_buy).replace("+", "")}</td>
                    <td style={td({ ...mono, color: T.subtext })}>{fmtCountS(row.dii_sell).replace("+", "")}</td>
                    <td style={td({ ...mono, fontWeight: 800, color: getColor(diiN), backgroundImage: bar(diiN, maxNet.dii, getColor(diiN)) })}>{fmtCountS(diiN)}</td>
                    <td style={td({ textAlign: "right" })}>
                      {abs === "—" ? <span style={{ color: T.subtext }}>—</span> : <Pill color={absC} title={STATUS_HELP[abs]}>{abs.toUpperCase()}</Pill>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div style={{ fontSize: 11.5, color: T.subtext, marginTop: 12, lineHeight: 1.6 }}>
          <strong style={{ color: T.text }}>Absorbed</strong> FII sold, DII bought more · <strong style={{ color: T.text }}>Risk-Off</strong> both sold · <strong style={{ color: T.text }}>Both Buy</strong> both bought. ▲▼ shows FII net change vs the previous period.
        </div>
        <TablePagination page={cashPageClamped} totalPages={cashPageCount} onChange={setCashPage} T={T} />
      </section>
    </div>
  );
});

const DerivativesTab = memo(function DerivativesTab({ derivMemo, derivativesTabData, derivStatus, retryDeriv, isMobile, T, card, noData, derivRange, setDerivRange }) {
  if (!derivMemo.rows?.length) {
    if (derivStatus === "error") return <ErrorState T={T} message="F&O data is temporarily unavailable. Cash flow tabs are unaffected." onRetry={retryDeriv} />;
    if (derivStatus !== "ready") return <TabSkeleton isMobile={isMobile} />;
    return noData("No F&O data available.");
  }
  const { latest, lsRatio, buildUp } = derivMemo;
  const { derivSpanYears, filteredRows, derivRangeExceedsData } = derivativesTabData;
  const ratio = parseFloat(lsRatio);
  const totalFut = (latest.fiiFutLong || 0) + (latest.fiiFutShort || 0);
  const longPct = totalFut ? (latest.fiiFutLong / totalFut) * 100 : 50;
  const buildColor = buildUp === "Long Build-up" ? GREEN : buildUp === "Short Build-up" ? RED : AMBER;
  const chartH = isMobile ? 250 : 320;
  const rangeToggle = <ViewToggle label="Date range" options={["1Y", "3Y", "5Y"]} value={derivRange} onChange={setDerivRange} T={T} dataSpanYears={derivSpanYears} />;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <section aria-label="Derivatives snapshot" style={tileGrid}>
        <StatTile T={T} label="FII net position" value={latest.fiiNet ? fmtCountS(latest.fiiNet) : "—"} color={getColor(latest.fiiNet)} />
        <StatTile T={T} label="FII long / short" value={lsRatio} color={isFinite(ratio) ? (ratio > 1 ? GREEN : RED) : T.text} sub={isFinite(ratio) ? (ratio > 1 ? "Net long (futures)" : "Net short (futures)") : undefined} />
        <StatTile T={T} label="DII net position" value={latest.diiNet ? fmtCountS(latest.diiNet) : "—"} color={getColor(latest.diiNet)} />
        <StatTile T={T} label="FII build-up" value={buildUp} color={buildColor} sub="vs previous session" />
      </section>

      <section style={card} aria-label="FII index futures positioning">
        <SectionTitle T={T} isMobile={isMobile} title="FII Long vs Short" sub="Index futures only" right={rangeToggle} />
        <div style={{ marginBottom: 16 }}>
          <div style={{ display: "flex", height: 12, borderRadius: 999, overflow: "hidden", background: T.border }} role="img" aria-label={`FII index futures: ${longPct.toFixed(0)}% long, ${(100 - longPct).toFixed(0)}% short`}>
            <div style={{ width: `${longPct}%`, background: GREEN }} />
            <div style={{ flex: 1, background: RED }} />
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 10, marginTop: 7, fontSize: 12, fontWeight: 700, ...NUM }}>
            <span style={{ color: GREEN }}>Long {fmtCount(latest.fiiFutLong)} · {longPct.toFixed(0)}%</span>
            <span style={{ color: RED }}>Short {fmtCount(latest.fiiFutShort)} · {(100 - longPct).toFixed(0)}%</span>
          </div>
        </div>
        <SvgLineChart data={filteredRows} series={DERIV_LS_SERIES} height={chartH} fill={false} fmt={fmtCount} T={T} />
        {derivRangeExceedsData && (
          <div style={{ fontSize: 11.5, color: AMBER, marginTop: 10, display: "flex", alignItems: "center", gap: 6 }}>
            <span aria-hidden="true">★</span>
            <span>Data starts 8 Apr 2022 — showing all {filteredRows.length} sessions ({derivSpanYears.toFixed(1)} years).</span>
          </div>
        )}
      </section>

      <section style={card} aria-label="Net positions">
        <SectionTitle T={T} isMobile={isMobile} title="Net Position Trend" sub="Long minus short across index futures and options" />
        <SvgLineChart data={filteredRows} series={DERIV_NET_SERIES} height={chartH} fill={true} fmt={fmtCountS} T={T} />
      </section>
    </div>
  );
});

// ═══════════════════════════════════════════════════════════════════════════════
// MAIN COMPONENT
// ═══════════════════════════════════════════════════════════════════════════════
const FiiDiiModuleInner = ({ T: themeProp, isVisible = true }) => {
  const T = useMemo(() => buildTheme(themeProp), [themeProp]);
  const initialCashCache = useMemo(() => cashCache.read(), []);
  const [activeTab,     setActiveTab]     = useState(readSavedTab);
  const [cashData,      setCashData]      = useState(() => initialCashCache.data || []);
  const [derivData,     setDerivData]     = useState(() => derivCache.read().data || []);
  const [derivStatus,   setDerivStatus]   = useState("idle");
  const [loading,       setLoading]       = useState(() => !initialCashCache.data);
  const [refreshing,    setRefreshing]    = useState(false);
  const [error,         setError]         = useState(null);
  const [reloadKey,     setReloadKey]     = useState(0);
  const [derivNonce,    setDerivNonce]    = useState(0);
  const [isMobile,      setIsMobile]      = useState(() => window.matchMedia("(max-width: 767px)").matches);
  const [flowView,      setFlowView]      = useState("20D Rolling");
  const [overviewRange, setOverviewRange] = useState("3Y");
  const [derivRange,    setDerivRange]    = useState("3Y");
  const [cashFreq,      setCashFreq]      = useState("Daily");
  const [cashPage,      setCashPage]      = useState(1);
  const forceRef = useRef(false);
  const tabRefs  = useRef([]);

  useEffect(() => { setCashPage(1); }, [cashFreq]);

  // matchMedia fires only when the breakpoint is crossed (vs. every resize tick)
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 767px)");
    const h = (e) => setIsMobile(e.matches);
    mq.addEventListener ? mq.addEventListener("change", h) : mq.addListener(h);
    return () => { mq.removeEventListener ? mq.removeEventListener("change", h) : mq.removeListener(h); };
  }, []);

  useEffect(() => { try { window.sessionStorage.setItem(TAB_KEY, activeTab); } catch {} }, [activeTab]);

  useEffect(() => {
    if (typeof document === "undefined" || document.getElementById("fiidii-module-fonts")) return;
    const p1 = document.createElement("link"); p1.rel = "preconnect"; p1.href = "https://fonts.googleapis.com";
    const p2 = document.createElement("link"); p2.rel = "preconnect"; p2.href = "https://fonts.gstatic.com"; p2.crossOrigin = "anonymous";
    document.head.appendChild(p1); document.head.appendChild(p2);
    const link = document.createElement("link");
    link.id = "fiidii-module-fonts"; link.rel = "stylesheet";
    link.href = "https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@500;600;700&family=IBM+Plex+Sans:wght@500;600;700;800&display=swap";
    document.head.appendChild(link);
  }, []);

  // ── Cash data: loaded eagerly; range-aware, cache-first (unchanged logic) ──
  useEffect(() => {
    const years = RANGE_YEARS[overviewRange] || RANGE_YEARS["3Y"];
    const cached = cashCache.read();
    const covers = !!cached.data && cached.years >= years;
    const force = forceRef.current;
    forceRef.current = false;
    if (covers) { setCashData(cached.data); setLoading(false); }

    let cancelled = false;
    (async () => {
      try {
        if (!covers) setLoading(true);
        if (force) setRefreshing(true);
        const data = await fetchCashData(years, {
          preferCache: covers && !force,
          onFresh: (d) => { if (!cancelled) setCashData(d); },
        });
        if (cancelled) return;
        setCashData(data);
        setError(null);
      } catch (e) {
        if (!cancelled) {
          if (cached.data) { console.warn("[FIIDII] Cash refresh failed; keeping cached data.", e); setError(null); }
          else setError(e.message);
        }
      } finally {
        setRefreshing(false);
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [overviewRange, reloadKey]);

  // ── Derivatives: lazy, fetched the first time the tab opens ──
  const derivLoadedYearsRef = useRef(0);
  useEffect(() => {
    if (activeTab !== "Derivatives") return;
    const years = RANGE_YEARS[derivRange] || RANGE_YEARS["3Y"];
    if (derivLoadedYearsRef.current >= years) { setDerivStatus("ready"); return; }
    const cached = derivCache.read();
    const covers = !!cached.data && cached.years >= years;
    if (covers) { setDerivData(cached.data); derivLoadedYearsRef.current = cached.years; setDerivStatus("ready"); }
    else if (!cached.data) setDerivStatus("loading");

    let cancelled = false;
    (async () => {
      try {
        const data = await fetchDerivData(years, {
          preferCache: covers || !!cached.data,
          onFresh: (d) => { if (!cancelled) setDerivData(d); },
        });
        if (!cancelled) { setDerivData(data); derivLoadedYearsRef.current = years; setDerivStatus("ready"); }
      } catch (e) {
        if (!cancelled) { console.warn("[FIIDII] F&O data unavailable.", e); setDerivStatus((s) => (cached.data ? s : "error")); }
      }
    })();
    return () => { cancelled = true; };
  }, [activeTab, derivRange, derivNonce]);

  // Warm the F&O cache the moment someone hovers/focuses the tab → opens instantly.
  const warmDeriv = useCallback(() => {
    if (derivLoadedYearsRef.current) return;
    fetchDerivData(RANGE_YEARS[derivRange] || RANGE_YEARS["3Y"]).catch(() => null);
  }, [derivRange]);

  const cashMemo = useMemo(() => {
    if (!cashData.length) return {};
    const latest = cashData[cashData.length - 1];
    const daily = cashData.map((d) => ({ date: d.date, label: fmtDateShort(d.date), fiiNet: +d.fii_net || 0, diiNet: +d.dii_net || 0 }));
    const rolling = cashData.map((d) => ({ date: d.date, label: fmtDateShort(d.date), fiiRoll: +d.fii_net_20d || 0, diiRoll: +d.dii_net_20d || 0 }));
    let sellStreak = 0;
    for (let i = cashData.length - 1; i >= 0; i--) { if (+cashData[i].fii_net < 0) sellStreak++; else break; }
    return {
      latest, daily, rolling, sellStreak,
      fii1: +latest.fii_net || 0, dii1: +latest.dii_net || 0,
      fii5: +latest.fii_net_5d || 0, dii5: +latest.dii_net_5d || 0,
      fii20: +latest.fii_net_20d || 0, dii20: +latest.dii_net_20d || 0,
    };
  }, [cashData]);

  const derivMemo = useMemo(() => {
    if (!derivData.length) return {};
    const rows = derivData.map((d) => ({
      label: fmtDateShort(d.date), fullDate: d.date,
      fiiLong: +d.fii_long || 0, fiiShort: +d.fii_short || 0, fiiNet: +d.fii_net || 0,
      diiLong: +d.dii_long || 0, diiShort: +d.dii_short || 0, diiNet: +d.dii_net || 0,
      fiiFutLong: +d.fii_fut_long || 0, fiiFutShort: +d.fii_fut_short || 0,
    }));
    const latest = rows[rows.length - 1] || {}, prev = rows[rows.length - 2] || {};
    const lsRatio = latest.fiiFutShort ? (latest.fiiFutLong / latest.fiiFutShort).toFixed(2) : "—";
    let buildUp = "Neutral";
    if      (latest.fiiFutLong  > prev.fiiFutLong  && latest.fiiFutShort <= prev.fiiFutShort) buildUp = "Long Build-up";
    else if (latest.fiiFutShort > prev.fiiFutShort && latest.fiiFutLong  <= prev.fiiFutLong)  buildUp = "Short Build-up";
    else if (latest.fiiFutLong  < prev.fiiFutLong  && latest.fiiFutShort <  prev.fiiFutShort) buildUp = "Unwinding";
    return { rows, latest, lsRatio, buildUp };
  }, [derivData]);

  const overviewTabData = useMemo(() => {
    const isRolling = flowView === "20D Rolling";
    const source = (isRolling ? cashMemo.rolling : cashMemo.daily) || [];
    const spanYears = dataYearSpan(source);
    const chartData = filterByRange(source, overviewRange);
    const chartSeries = isRolling
      ? [{ key: "fiiRoll", color: FII_C, name: "FII 20D" }, { key: "diiRoll", color: DII_C, name: "DII 20D" }]
      : [{ key: "fiiNet", color: FII_C, name: "FII" }, { key: "diiNet", color: DII_C, name: "DII" }];
    const yrs = RANGE_YEARS[overviewRange] || null;
    return { isRolling, spanYears, chartData, chartSeries, rangeExceedsData: yrs != null && yrs > spanYears };
  }, [cashMemo.daily, cashMemo.rolling, flowView, overviewRange]);

  const cashFlowAggRows = useMemo(() => aggregateCashRows([...cashData].reverse(), cashFreq), [cashData, cashFreq]);
  const cashPageCount = Math.max(1, Math.ceil(cashFlowAggRows.length / CASH_TABLE_PAGE_SIZE));
  const cashPageClamped = Math.min(Math.max(1, cashPage), cashPageCount);

  const cashFlowPageRows = useMemo(() => {
    const start = (cashPageClamped - 1) * CASH_TABLE_PAGE_SIZE;
    return cashFlowAggRows.slice(start, start + CASH_TABLE_PAGE_SIZE).map((row, localI) => {
      const i = start + localI;
      const fiiN = +row.fii_net || 0, diiN = +row.dii_net || 0;
      const prev = cashFlowAggRows[i + 1];
      const prevFii = prev ? +prev.fii_net || 0 : null;
      const chg = prevFii ? ((fiiN - prevFii) / Math.abs(prevFii)) * 100 : null;
      const abs = fiiN < 0 && diiN > Math.abs(fiiN) ? "Absorbed" : fiiN < 0 && diiN < 0 ? "Risk-Off" : fiiN > 0 && diiN > 0 ? "Both Buy" : "—";
      return { ...row, fiiN, diiN, chg, abs, label: fmtPeriodLabel(row.endDate || row.date, cashFreq) };
    });
  }, [cashFlowAggRows, cashPageClamped, cashFreq]);

  const derivativesTabData = useMemo(() => {
    const rows = derivMemo.rows || [];
    const derivSpanYears = dataYearSpan(rows);
    const yrs = RANGE_YEARS[derivRange] || null;
    return { derivSpanYears, filteredRows: filterByRange(rows, derivRange), derivRangeExceedsData: yrs != null && yrs > derivSpanYears };
  }, [derivMemo.rows, derivRange]);

  const card = useMemo(() => ({
    background: T.isDark ? T.surface : T.card, borderRadius: T.radiusLg || 24,
    padding: isMobile ? 16 : 22, border: `1px solid ${T.border}`, boxShadow: T.shadow,
  }), [T, isMobile]);
  const noData = useCallback((msg) => (
    <div style={{ ...card, textAlign: "center", color: T.subtext, padding: 40, fontSize: 13 }}>{msg || "No data"}</div>
  ), [card, T.subtext]);

  const retry = useCallback(() => { setError(null); setLoading(true); forceRef.current = true; setReloadKey((k) => k + 1); }, []);
  const refresh = useCallback(() => { if (!refreshing) { forceRef.current = true; setReloadKey((k) => k + 1); } }, [refreshing]);
  const retryDeriv = useCallback(() => { derivLoadedYearsRef.current = 0; setDerivStatus("loading"); setDerivNonce((n) => n + 1); }, []);

  const shell = {
    width: "100%", minHeight: "100%", overflowY: "auto", boxSizing: "border-box", fontFamily: T.fontSans,
    color: T.text, background: T.bg, padding: isMobile ? 0 : "22px 28px 36px", ...rootVars(T),
  };
  const inner = {
    width: "100%", maxWidth: isMobile ? "100%" : 1400, margin: "0 auto", minHeight: "100%", background: T.shellBg,
    border: isMobile ? "none" : `1px solid ${T.border}`, borderRadius: isMobile ? 0 : T.radiusLg + 6,
    boxShadow: T.shadow, position: "relative",
    overflow: "clip", // `clip` (not `hidden`) so the sticky header can still stick to the page scroll
  };

  if (loading) return (
    <div className="fdm-root" style={shell}><FdmStyle />
      <div style={inner}>
        <div style={{ padding: isMobile ? "16px 14px" : "24px 28px", display: "flex", flexDirection: "column", gap: 16 }}>
          <Skel h={44} w={isMobile ? "70%" : 320} r={12} />
          <Skel h={40} w={isMobile ? "100%" : 360} r={999} />
          <TabSkeleton isMobile={isMobile} />
        </div>
      </div>
    </div>
  );
  if (error) return (
    <div className="fdm-root" style={shell}><FdmStyle /><div style={inner}><ErrorState T={T} message={error} onRetry={retry} /></div></div>
  );

  const latestDate = cashData[cashData.length - 1]?.date;
  const ageDays = latestDate ? (Date.now() - new Date(latestDate).getTime()) / 86400000 : null;
  const stale = ageDays != null && ageDays > 4;

  const onTabKey = (e) => {
    const i = TABS.indexOf(activeTab);
    let ni = null;
    if (e.key === "ArrowRight") ni = (i + 1) % TABS.length;
    else if (e.key === "ArrowLeft") ni = (i - 1 + TABS.length) % TABS.length;
    else if (e.key === "Home") ni = 0;
    else if (e.key === "End") ni = TABS.length - 1;
    if (ni == null) return;
    e.preventDefault();
    startTransition(() => setActiveTab(TABS[ni]));
    tabRefs.current[ni]?.focus();
  };

  const tabBar = (
    <div role="tablist" aria-label="FII DII sections" onKeyDown={onTabKey}
      style={{ display: isMobile ? "flex" : "inline-flex", gap: 2, background: T.surface || T.bg, border: `1px solid ${T.border}`, borderRadius: 999, padding: 4 }}>
      {TABS.map((t, i) => {
        const active = activeTab === t;
        return (
          <button key={t} ref={(el) => { tabRefs.current[i] = el; }} type="button" role="tab" id={`fdm-tab-${i}`}
            aria-selected={active} aria-controls="fdm-panel" tabIndex={active ? 0 : -1}
            onClick={() => startTransition(() => setActiveTab(t))}
            onMouseEnter={t === "Derivatives" ? warmDeriv : undefined}
            onFocus={t === "Derivatives" ? warmDeriv : undefined}
            onTouchStart={t === "Derivatives" ? warmDeriv : undefined}
            style={{
              flex: isMobile ? 1 : "0 0 auto", minHeight: isMobile ? 40 : 38, padding: isMobile ? "0 10px" : "0 22px", fontSize: isMobile ? 12.5 : 13, fontWeight: 700,
              border: `1px solid ${active ? T.accentMuted : "transparent"}`, borderRadius: 999, cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap",
              background: active ? T.tabActiveBg : "transparent", color: active ? (T.tabActiveText || T.text) : T.subtext, transition: "background .15s, color .15s",
            }}>{t}</button>
        );
      })}
    </div>
  );

  const freshness = (
    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
      <div title={stale ? "Latest session is more than 4 days old — data may be delayed" : "Latest available session"}
        style={{ display: "inline-flex", alignItems: "center", gap: 7, padding: "7px 12px", borderRadius: 999, background: T.surface || T.bg, border: `1px solid ${T.border}`, fontSize: 12, fontWeight: 700, color: T.subtext, ...NUM, whiteSpace: "nowrap" }}>
        <span aria-hidden="true" style={{ width: 7, height: 7, borderRadius: 99, background: stale ? AMBER : GREEN, boxShadow: `0 0 0 3px ${alpha(stale ? AMBER : GREEN, 0.18)}` }} />
        {isMobile ? fmtDateShort(latestDate) : `As of ${fmtDate(latestDate)}`}{stale && !isMobile ? " · may be delayed" : ""}
      </div>
      <button type="button" onClick={refresh} disabled={refreshing} aria-label="Refresh data" title="Refresh data"
        style={{ width: 38, height: 38, borderRadius: 99, border: `1px solid ${T.border}`, background: T.surface || T.bg, color: T.subtext, cursor: refreshing ? "default" : "pointer", fontSize: 16, fontFamily: "inherit", display: "grid", placeItems: "center" }}>
        <span className={refreshing ? "fdm-spin" : undefined} style={{ display: "block", lineHeight: 1 }}>↻</span>
      </button>
    </div>
  );

  const tabIndex = TABS.indexOf(activeTab);
  return (
    <div className="fdm-root" style={shell}>
      <FdmStyle />
      <div style={inner}>
        <div aria-hidden="true" style={{ position: "absolute", inset: 0, background: T.shellOverlay, pointerEvents: "none" }} />

        <header style={{ position: "sticky", top: 0, zIndex: 50, background: T.headerBg, borderBottom: `1px solid ${T.border}`, boxShadow: T.headerShadow }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: isMobile ? 10 : 16, padding: isMobile ? "12px 14px 10px" : "16px 28px" }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 10, fontWeight: 800, letterSpacing: 1.6, textTransform: "uppercase", color: T.accent }}>Institutional Flows</div>
              <h1 style={{ fontSize: isMobile ? 20 : 26, fontWeight: 800, color: T.text, margin: "3px 0 0", letterSpacing: -0.8, lineHeight: 1.15 }}>FII · DII Analytics</h1>
            </div>
            {!isMobile && tabBar}
            {freshness}
          </div>
          {isMobile && <div style={{ padding: "0 14px 12px" }}>{tabBar}</div>}
        </header>

        <main id="fdm-panel" role="tabpanel" aria-labelledby={`fdm-tab-${tabIndex}`} tabIndex={-1}
          style={{ padding: isMobile ? "16px 14px 28px" : "24px 28px 36px", position: "relative", outline: "none" }}>
          {activeTab === "Overview" && (
            <OverviewTab cashMemo={cashMemo} overviewTabData={overviewTabData} isMobile={isMobile} T={T} card={card} noData={noData}
              flowView={flowView} setFlowView={setFlowView} overviewRange={overviewRange} setOverviewRange={setOverviewRange} />
          )}
          {activeTab === "Cash Flow" && (
            <CashFlowTab cashMemo={cashMemo} cashFlowAggRows={cashFlowAggRows} cashFlowPageRows={cashFlowPageRows}
              cashPageClamped={cashPageClamped} cashPageCount={cashPageCount} setCashPage={setCashPage}
              cashFreq={cashFreq} setCashFreq={setCashFreq} isMobile={isMobile} T={T} card={card} noData={noData} />
          )}
          {activeTab === "Derivatives" && (
            <DerivativesTab derivMemo={derivMemo} derivativesTabData={derivativesTabData} derivStatus={derivStatus} retryDeriv={retryDeriv}
              isMobile={isMobile} T={T} card={card} noData={noData} derivRange={derivRange} setDerivRange={setDerivRange} />
          )}
          <div style={{ fontSize: 11.5, color: T.subtext, textAlign: "center", marginTop: 24 }}>
            Cash flows in ₹ Crore · Derivatives show index F&amp;O positions
          </div>
        </main>
      </div>
    </div>
  );
};

// Export memoized component to prevent unnecessary re-renders when parent updates
export default memo(FiiDiiModuleInner);
