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

// ─── THEME ────────────────────────────────────────────────────────────────────
// One restrained token set per mode. The host app can pass its own surface colours
// (bg / card / border / text / subtext / accent) so the module sits flush on the page;
// typography, radii, elevation and the semantic up/down colours always stay ours.
const GREEN = "#10b981", RED = "#ef4444", BLUE = "#3b82f6", AMBER = "#f59e0b", PURPLE = "#8b5cf6";
const FONT_SANS = '"IBM Plex Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
const FONT_MONO = '"IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, monospace';

const LIGHT_THEME = {
  bg: "#f4f6f9",
  card: "#ffffff",
  surface: "#f1f4f8",
  elevated: "#ffffff",
  border: "rgba(15, 23, 42, 0.08)",
  borderStrong: "rgba(15, 23, 42, 0.14)",
  text: "#0f172a",
  subtext: "#5b6b80",
  muted: "#8795a8",
  pos: "#059669",
  neg: "#dc2626",
  shadow: "0 1px 2px rgba(15, 23, 42, 0.04), 0 6px 20px rgba(15, 23, 42, 0.045)",
  headerBg: "rgba(244, 246, 249, 0.86)",
  tabActiveBg: "#ffffff",
  tabActiveText: "#0f172a",
  tabActiveShadow: "0 1px 2px rgba(15, 23, 42, 0.08), 0 1px 1px rgba(15, 23, 42, 0.04)",
  accent: "#0d9488",
  hover: "#f6f8fb",
  radiusLg: 16,
  radiusMd: 12,
  radiusSm: 8,
  fontSans: FONT_SANS,
  fontMono: FONT_MONO,
};

const DARK_THEME = {
  ...LIGHT_THEME,
  bg: "#0a1120",
  card: "#0f1829",
  surface: "#141f33",
  elevated: "#17233a",
  border: "rgba(148, 163, 184, 0.12)",
  borderStrong: "rgba(148, 163, 184, 0.22)",
  text: "#e8eef7",
  subtext: "#93a4bc",
  muted: "#66778f",
  pos: "#34d399",
  neg: "#f87171",
  shadow: "0 1px 2px rgba(0, 0, 0, 0.3), 0 10px 28px rgba(0, 0, 0, 0.22)",
  headerBg: "rgba(10, 17, 32, 0.86)",
  tabActiveBg: "#1d2a43",
  tabActiveText: "#f1f5fb",
  tabActiveShadow: "0 1px 2px rgba(0, 0, 0, 0.35)",
  accent: "#2dd4bf",
  hover: "#14203a",
};

function parseColorToRgb(color) {
  if (!color || typeof color !== "string") return null;
  const v = color.trim();
  const hex = v.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const raw = hex[1];
    const full = raw.length === 3 ? raw.split("").map(ch => ch + ch).join("") : raw;
    return { r: parseInt(full.slice(0, 2), 16), g: parseInt(full.slice(2, 4), 16), b: parseInt(full.slice(4, 6), 16) };
  }
  const rgb = v.match(/rgba?\((\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (rgb) return { r: +rgb[1], g: +rgb[2], b: +rgb[3] };
  return null;
}

function isDarkColor(color) {
  const rgb = parseColorToRgb(color);
  if (!rgb) return false;
  return (0.2126 * rgb.r + 0.7152 * rgb.g + 0.0722 * rgb.b) / 255 < 0.5;
}

const HOST_KEYS = ["bg", "card", "border", "text", "subtext", "accent"];
function buildTheme(themeProp = {}) {
  const looksDark = typeof themeProp.isDark === "boolean"
    ? themeProp.isDark
    : [themeProp.bg, themeProp.card, themeProp.surface].filter(Boolean).some(isDarkColor);
  const base = looksDark ? DARK_THEME : LIGHT_THEME;
  const host = {};
  HOST_KEYS.forEach((k) => { if (themeProp[k]) host[k] = themeProp[k]; });
  return { ...base, ...host, isDark: looksDark };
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
// PRESENTATION LAYER
//  • Identity colours are fixed everywhere: FII = indigo, DII = amber, combined = accent.
//    Green / red only ever mean direction (buying / selling, long / short).
//  • Charts: memoized static layer + rAF-throttled crosshair; bars drawn as one
//    <path> per series. Hover never re-renders the paths.
//  • Layout: 1440px content column, 12-col rhythm, 16/20px gaps, 16px card radius.
// ═══════════════════════════════════════════════════════════════════════════════
const FII_C = "#6366f1", DII_C = "#f59e0b";
const MINUS = "\u2212";
const NUM = { fontVariantNumeric: "tabular-nums" };
const alpha = (hex, a) => hex + Math.round(Math.max(0, Math.min(1, a)) * 255).toString(16).padStart(2, "0");
const hexOr = (c, fb) => (typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c) ? c : fb);
const tone = (T, v) => (v == null || !isFinite(+v) || Math.round(+v) === 0 ? T.subtext : +v > 0 ? T.pos : T.neg);
const sgn = (n) => (n < 0 ? MINUS : n > 0 ? "+" : "");
const ok = (v) => v != null && isFinite(+v);

const fmtCr = (v) => {
  if (!ok(v)) return "—";
  const n = Math.round(+v);
  return `${sgn(n)}₹${Math.abs(n).toLocaleString("en-IN")} Cr`;
};
// Compact crore: lakh-crore once it gets that big (annual totals).
const fmtCrC = (v) => {
  if (!ok(v)) return "—";
  const n = +v, a = Math.abs(n);
  if (a >= 100000) return `${sgn(n)}₹${(a / 100000).toFixed(2)}L Cr`;
  return fmtCr(n);
};
const fmtCrU = (v) => (ok(v) ? `₹${Math.abs(Math.round(+v)).toLocaleString("en-IN")} Cr` : "—");
const fmtSigned = (v) => (ok(v) ? `${sgn(Math.round(+v))}${Math.abs(Math.round(+v)).toLocaleString("en-IN")}` : "—");
const fmtAbs = (v) => (ok(v) ? Math.abs(Math.round(+v)).toLocaleString("en-IN") : "—");
const fmtCount = (v) => (ok(v) ? Math.round(+v).toLocaleString("en-IN") : "—");
const fmtK = (v) => {
  if (!ok(v)) return "";
  const n = +v, a = Math.abs(n);
  const s = n < 0 ? MINUS : "";
  if (a >= 100000) return `${s}${(a / 100000).toFixed(1)}L`;
  if (a >= 1000) return `${s}${(a / 1000).toFixed(a >= 10000 ? 0 : 1)}K`;
  return `${s}${Math.round(a)}`;
};
const fmtPct1 = (v) => (ok(v) ? `${(+v).toFixed(1)}%` : "—");
const isoDay = (d) => d.toISOString().slice(0, 10);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const CASH_TABLE_PAGE_SIZE = 25;
const TABS = [
  { id: "overview", label: "Overview", short: "Overview" },
  { id: "cash", label: "Cash market", short: "Cash" },
  { id: "fno", label: "F&O positioning", short: "F&O" },
];
const TAB_IDS = TABS.map((t) => t.id);
const TAB_KEY = "fiidii-active-tab-v2";
const readSavedTab = () => {
  try { const t = window.sessionStorage.getItem(TAB_KEY); return TAB_IDS.includes(t) ? t : "overview"; }
  catch { return "overview"; }
};

// Chart series are module constants so memoized chart layers keep stable props.
const FLOW_DAILY  = [{ key: "fiiNet", color: FII_C, name: "FII" }, { key: "diiNet", color: DII_C, name: "DII" }];
const FLOW_ROLL   = [{ key: "fiiRoll", color: FII_C, name: "FII · 20D" }, { key: "diiRoll", color: DII_C, name: "DII · 20D" }];
const FLOW_CUM    = [{ key: "fiiCum", color: FII_C, name: "FII · cumulative" }, { key: "diiCum", color: DII_C, name: "DII · cumulative" }];
const PERIOD_BARS = [{ key: "fii_net", color: FII_C, name: "FII net" }, { key: "dii_net", color: DII_C, name: "DII net" }];
const DERIV_LS_SERIES  = [
  { key: "fiiFutLong",  color: GREEN, name: "Long",  plain: true },
  { key: "fiiFutShort", color: RED,   name: "Short", plain: true },
];
const DERIV_NET_SERIES = [
  { key: "fiiNet", color: FII_C, name: "FII net" },
  { key: "diiNet", color: DII_C, name: "DII net" },
];
const LONGPCT_SERIES = [{ key: "fiiLongPct", color: FII_C, name: "FII long share", plain: true }];
const LONGPCT_DOMAIN = [0, 100, [0, 25, 50, 75, 100]];
const LONGPCT_REFS = [{ v: 70, label: "Long-heavy 70%" }, { v: 30, label: "Short-heavy 30%" }];
const PERIOD_WINDOW = { Daily: 60, Weekly: 52, Monthly: 36, Annual: 99 };

// Styles that inline styles can't express (focus rings, row hover, keyframes,
// reduced motion). Colours come from CSS variables set on the root.
const FDM_CSS = `
@keyframes fdm-shimmer{0%{background-position:-400px 0}100%{background-position:400px 0}}
@keyframes fdm-in{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}
@keyframes fdm-spin{to{transform:rotate(360deg)}}
.fdm-root{-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale;text-rendering:optimizeLegibility}
.fdm-root *{box-sizing:border-box}
.fdm-skel{background:linear-gradient(90deg,var(--fdm-sk1) 25%,var(--fdm-sk2) 50%,var(--fdm-sk1) 75%);background-size:800px 100%;animation:fdm-shimmer 1.4s linear infinite;border-radius:12px}
.fdm-anim{animation:fdm-in .22s ease both}
.fdm-spin{animation:fdm-spin .8s linear infinite}
.fdm-root button{-webkit-tap-highlight-color:transparent;font-family:inherit}
.fdm-root button:focus-visible{outline:2px solid var(--fdm-accent);outline-offset:2px}
.fdm-seg button:not([aria-pressed=true]):not([aria-selected=true]):not(:disabled):hover{color:var(--fdm-text)!important}
.fdm-ghost:not(:disabled):hover{background:var(--fdm-hover)!important;color:var(--fdm-text)!important}
.fdm-row:hover>*{background-color:var(--fdm-hover)!important}
.fdm-hm:hover{box-shadow:inset 0 0 0 1.5px var(--fdm-text)}
.fdm-scroll{scrollbar-width:thin;scrollbar-color:var(--fdm-thumb) transparent}
.fdm-scroll::-webkit-scrollbar{height:8px;width:8px}
.fdm-scroll::-webkit-scrollbar-thumb{background:var(--fdm-thumb);border-radius:8px}
.fdm-noscroll{scrollbar-width:none}.fdm-noscroll::-webkit-scrollbar{display:none}
@media (prefers-reduced-motion:reduce){.fdm-anim,.fdm-skel,.fdm-spin{animation:none!important}}
`;
const FdmStyle = () => <style>{FDM_CSS}</style>;

const rootVars = (T) => ({
  "--fdm-accent": T.accent,
  "--fdm-text": T.text,
  "--fdm-hover": T.hover,
  "--fdm-thumb": T.isDark ? "rgba(148,163,184,0.3)" : "rgba(100,116,139,0.28)",
  "--fdm-sk1": T.isDark ? "rgba(148,163,184,0.07)" : "rgba(15,23,42,0.045)",
  "--fdm-sk2": T.isDark ? "rgba(148,163,184,0.14)" : "rgba(15,23,42,0.09)",
});

// ═══════════════════════════════════════════════════════════════════════════════
// CHART ENGINE
// ═══════════════════════════════════════════════════════════════════════════════
const PAD = { top: 12, right: 14, bottom: 26, left: 50 };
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
    const set = (nw) => { nw = Math.floor(nw); if (nw > 0) setW((p) => (Math.abs(p - nw) < 1 ? p : nw)); };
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
  const raw = range / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 5, 10].find((n) => mag * n >= raw) * mag;
  const lo = Math.floor(minV / step) * step;
  const ticks = [];
  for (let i = 0; i < 50; i++) {
    const t = lo + i * step;
    ticks.push(+t.toFixed(8));
    if (t >= maxV) break;
  }
  return ticks;
}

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

// Legend doubles as the live readout: hovered (or latest) value per series.
const ChartLegend = memo(function ChartLegend({ series, datum, fmt, dateText, kind, T }) {
  return (
    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", marginBottom: 12, minHeight: 28 }}>
      {series.map((s) => {
        const v = datum ? +datum[s.key] || 0 : null;
        return (
          <div key={s.key} style={{ display: "inline-flex", alignItems: "center", gap: 7, height: 28, padding: "0 10px", borderRadius: 8, background: T.surface, fontSize: 12, color: T.subtext, fontWeight: 500 }}>
            <span aria-hidden="true" style={{ width: kind === "bar" ? 8 : 12, height: kind === "bar" ? 8 : 2.5, borderRadius: 2, background: s.color, flexShrink: 0 }} />
            {s.name}
            {v != null && (
              <span style={{ ...NUM, fontFamily: T.fontMono, fontWeight: 600, color: s.plain ? T.text : tone(T, v) }}>{fmt(v)}</span>
            )}
          </div>
        );
      })}
      {dateText && <span style={{ marginLeft: "auto", fontSize: 12, color: T.muted, fontWeight: 500, ...NUM }}>{dateText}</span>}
    </div>
  );
});

const ChartGrid = ({ grid, xl, height, cW, T }) => (
  <>
    {grid.map((g) => (
      <g key={g.t}>
        <line x1={PAD.left} x2={PAD.left + cW} y1={g.y} y2={g.y} stroke={g.zero ? T.borderStrong : T.border} strokeWidth={1} />
        <text x={PAD.left - 10} y={g.y + 3.5} textAnchor="end" fontSize={10.5} fill={T.muted} fontFamily={T.fontMono} style={NUM}>{g.label}</text>
      </g>
    ))}
    {xl.map((x, i) => (
      <text key={i} x={x.x} y={height - 7} textAnchor="middle" fontSize={10.5} fill={T.muted}>{x.t}</text>
    ))}
  </>
);

const DatePill = ({ x, W, height, text, T }) => {
  const w = Math.max(76, text.length * 6.4 + 16);
  const left = Math.max(2, Math.min(W - w - 2, x - w / 2));
  return (
    <g style={{ pointerEvents: "none" }}>
      <rect x={left} y={height - 21} width={w} height={19} rx={5} fill={T.isDark ? "#e2e8f0" : "#0f172a"} />
      <text x={left + w / 2} y={height - 7.5} textAnchor="middle" fontSize={10.5} fontWeight={600} fill={T.isDark ? "#0f172a" : "#f8fafc"}>{text}</text>
    </g>
  );
};

const GhostBtn = ({ onClick, label, children, T, disabled, style }) => (
  <button type="button" className="fdm-ghost" onClick={onClick} aria-label={label} title={label} disabled={disabled}
    style={{ minWidth: 30, height: 30, padding: "0 10px", borderRadius: 8, border: `1px solid ${T.border}`, background: "transparent", color: T.subtext, fontSize: 12, fontWeight: 600, cursor: disabled ? "default" : "pointer", opacity: disabled ? 0.4 : 1, ...style }}>
    {children}
  </button>
);

// ── LINE CHART ────────────────────────────────────────────────────────────────
function buildLineGeo({ visible, series, cW, cH, height, uid, domain, yFmt }) {
  let ticks, lo, hi;
  if (domain) { lo = domain[0]; hi = domain[1]; ticks = domain[2] || niceYTicks(lo, hi); }
  else {
    const allVals = visible.flatMap((d) => series.map((s) => +d[s.key] || 0));
    ticks = niceYTicks(Math.min(0, ...allVals), Math.max(0, ...allVals));
    lo = ticks[0]; hi = ticks[ticks.length - 1];
  }
  const span = hi - lo || 1;
  const n = visible.length;
  const px = (i) => PAD.left + (i / Math.max(n - 1, 1)) * cW;
  const py = (v) => PAD.top + cH - ((+v - lo) / span) * cH;
  const baseY = py(Math.max(lo, Math.min(hi, 0)));
  const every = Math.max(1, Math.ceil(n / (cW < 420 ? 4 : cW < 760 ? 6 : 8)));
  const xl = [];
  visible.forEach((d, i) => { if (i % every === 0) xl.push({ x: px(i), t: d.label }); });
  const paths = series.map((s) => {
    const pts = visible.map((d, i) => [r1(px(i)), r1(py(+d[s.key] || 0))]);
    let d = `M${pts[0][0]},${pts[0][1]}`;
    for (let i = 1; i < pts.length; i++) {
      const cpx = r1((pts[i - 1][0] + pts[i][0]) / 2);
      d += `C${cpx},${pts[i - 1][1]} ${cpx},${pts[i][1]} ${pts[i][0]},${pts[i][1]}`;
    }
    const fillD = pts.length > 1 ? `${d}L${pts[pts.length - 1][0]},${r1(baseY)}L${pts[0][0]},${r1(baseY)}Z` : "";
    return { key: s.key, color: s.color, dashed: s.dashed, d, fillD, gid: `${uid}-${s.key}` };
  });
  const fmtY = yFmt || yLabel;
  return { px, py, xl, paths, grid: ticks.map((t) => ({ t, y: py(t), label: fmtY(t), zero: t === 0 && !domain })) };
}

const LineStatic = memo(function LineStatic({ geo, cW, cH, uid, fill, height, refLines, T }) {
  return (
    <g>
      <defs>
        {geo.paths.map((p) => (
          <linearGradient key={p.key} id={p.gid} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={p.color} stopOpacity={T.isDark ? 0.24 : 0.18} />
            <stop offset="100%" stopColor={p.color} stopOpacity={0} />
          </linearGradient>
        ))}
        <clipPath id={`${uid}-clip`}><rect x={PAD.left} y={PAD.top - 2} width={cW} height={cH + 4} /></clipPath>
      </defs>
      <ChartGrid grid={geo.grid} xl={geo.xl} height={height} cW={cW} T={T} />
      {refLines && refLines.map((r) => (
        <g key={r.v}>
          <line x1={PAD.left} x2={PAD.left + cW} y1={geo.py(r.v)} y2={geo.py(r.v)} stroke={T.subtext} strokeOpacity={0.6} strokeDasharray="4 4" />
          <text x={PAD.left + cW - 4} y={geo.py(r.v) - 5} textAnchor="end" fontSize={10} fontWeight={500} fill={T.subtext}
            stroke={T.card} strokeWidth={3} paintOrder="stroke">{r.label}</text>
        </g>
      ))}
      <g clipPath={`url(#${uid}-clip)`}>
        {geo.paths.map((p) => (
          <g key={p.key}>
            {fill && p.fillD && <path d={p.fillD} fill={`url(#${p.gid})`} />}
            <path d={p.d} fill="none" stroke={p.color} strokeWidth={1.75} strokeDasharray={p.dashed ? "6 3" : undefined} strokeLinecap="round" strokeLinejoin="round" />
          </g>
        ))}
      </g>
    </g>
  );
});

function SvgLineChart({ data, series, height = 240, fill = false, fmt = fmtCr, yFmt, domain, refLines, T }) {
  const wrapRef = useRef(null);
  const svgRef = useRef(null);
  const uid = useUid();
  const W = useChartWidth(wrapRef);
  const n = data?.length || 0;

  const [vp, setVp] = useState({ start: 0, end: null });
  useEffect(() => { setVp({ start: 0, end: null }); }, [data]);
  const vpEnd = vp.end ?? n - 1;
  const vpStart = Math.max(0, Math.min(vp.start, vpEnd - 1));
  const isZoomed = n > 0 && (vpStart > 0 || vpEnd < n - 1);

  const visible = useMemo(() => (n ? data.slice(vpStart, vpEnd + 1) : []), [data, n, vpStart, vpEnd]);
  const cW = Math.max(10, W - PAD.left - PAD.right);
  const cH = height - PAD.top - PAD.bottom;
  const geo = useMemo(
    () => (visible.length ? buildLineGeo({ visible, series, cW, cH, height, uid, domain, yFmt }) : null),
    [visible, series, cW, cH, height, uid, domain, yFmt]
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
  }, [onWheel, geo]);

  const panning = useRef(false), panX = useRef(0), panVP = useRef(null);
  const [grabbing, setGrabbing] = useState(false);
  const onMouseDown = (e) => {
    if (!isZoomed) return;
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
    const up = () => { if (panning.current) { panning.current = false; setGrabbing(false); } };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
    return () => { window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up); };
  }, [panTo]);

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
        <svg ref={svgRef} width={W} height={height} role="img"
          aria-label={`${series.map((s) => s.name).join(" and ")} chart, ${visible.length} sessions. Latest ${datum ? series.map((s) => `${s.name} ${fmt(+datum[s.key] || 0)}`).join(", ") : ""}`}
          style={{ display: "block", overflow: "visible", touchAction: "pan-y", cursor: grabbing ? "grabbing" : isZoomed ? "grab" : "crosshair" }}
          onMouseDown={onMouseDown}
          onMouseMove={(e) => hoverMove(e.clientX)}
          onMouseLeave={hoverClear}
          onDoubleClick={resetZoom}
          onTouchStart={onTouchStart}
          onTouchMove={onTouchMove}
          onTouchEnd={() => { touchRef.current = null; }}
        >
          <LineStatic geo={geo} cW={cW} cH={cH} uid={uid} fill={fill} height={height} refLines={refLines} T={T} />
          {hi != null && visible[hi] && (() => {
            const x = geo.px(hi);
            return (
              <g style={{ pointerEvents: "none" }}>
                <line x1={x} x2={x} y1={PAD.top} y2={PAD.top + cH} stroke={T.subtext} strokeOpacity={0.5} strokeDasharray="3 3" />
                {series.map((s) => (
                  <circle key={s.key} cx={x} cy={geo.py(+visible[hi][s.key] || 0)} r={4} fill={s.color} stroke={T.card} strokeWidth={2} />
                ))}
                <DatePill x={x} W={W} height={height} text={fmtDate(getPointDate(visible[hi]))} T={T} />
              </g>
            );
          })()}
        </svg>
      )}
      {n > 40 && (
        <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 10, flexWrap: "wrap" }}>
          <GhostBtn onClick={() => zoomBy(-1)} label="Zoom in" T={T}>＋</GhostBtn>
          <GhostBtn onClick={() => zoomBy(1)} label="Zoom out" T={T} disabled={!isZoomed}>－</GhostBtn>
          <GhostBtn onClick={resetZoom} label="Reset zoom" T={T} disabled={!isZoomed}>Reset</GhostBtn>
          <span style={{ fontSize: 11.5, color: T.muted, marginLeft: 4 }}>{W < 560 ? "Zoom in, then drag to pan" : "Ctrl/⌘ + scroll to zoom · drag to pan · double-click to reset"}</span>
        </div>
      )}
    </div>
  );
}

// ── BAR CHART ─────────────────────────────────────────────────────────────────
function buildBarGeo({ data, series, cW, cH }) {
  const n = data.length, ns = series.length;
  const allVals = data.flatMap((d) => series.map((s) => +d[s.key] || 0));
  const ticks = niceYTicks(Math.min(0, ...allVals), Math.max(0, ...allVals));
  const lo = ticks[0], hi = ticks[ticks.length - 1], span = hi - lo || 1;
  const py = (v) => PAD.top + cH - ((+v - lo) / span) * cH;
  const zeroY = py(0);
  const groupW = cW / n;
  const gap = groupW > 10 ? 2 : 0;
  const bw = Math.max(0.8, Math.min(18, (groupW * 0.72 - (ns - 1) * gap) / ns));
  const total = ns * bw + (ns - 1) * gap;
  const every = Math.max(1, Math.ceil(n / (cW < 420 ? 4 : cW < 760 ? 6 : 8)));
  const rad = bw >= 6 ? 2 : 0;
  const paths = series.map((s, si) => {
    let d = "";
    for (let i = 0; i < n; i++) {
      const v = +data[i][s.key] || 0;
      const x = PAD.left + i * groupW + (groupW - total) / 2 + si * (bw + gap);
      const h = Math.max(1, Math.abs(py(v) - zeroY));
      const y = v >= 0 ? zeroY - h : zeroY;
      if (rad && h > rad * 2) {
        // rounded on the outer end only
        if (v >= 0) d += `M${r1(x)} ${r1(zeroY)}V${r1(y + rad)}Q${r1(x)} ${r1(y)} ${r1(x + rad)} ${r1(y)}H${r1(x + bw - rad)}Q${r1(x + bw)} ${r1(y)} ${r1(x + bw)} ${r1(y + rad)}V${r1(zeroY)}Z`;
        else d += `M${r1(x)} ${r1(zeroY)}V${r1(zeroY + h - rad)}Q${r1(x)} ${r1(zeroY + h)} ${r1(x + rad)} ${r1(zeroY + h)}H${r1(x + bw - rad)}Q${r1(x + bw)} ${r1(zeroY + h)} ${r1(x + bw)} ${r1(zeroY + h - rad)}V${r1(zeroY)}Z`;
      } else d += `M${r1(x)} ${r1(y)}h${r1(bw)}v${r1(h)}h${-r1(bw)}z`;
    }
    return { key: s.key, color: s.color, d };
  });
  const xl = [];
  for (let i = 0; i < n; i += every) xl.push({ x: PAD.left + i * groupW + groupW / 2, t: data[i].label });
  return { groupW, paths, xl, grid: ticks.map((t) => ({ t, y: py(t), label: yLabel(t), zero: t === 0 })) };
}

const BarStatic = memo(function BarStatic({ geo, cW, height, T }) {
  return (
    <g>
      <ChartGrid grid={geo.grid} xl={geo.xl} height={height} cW={cW} T={T} />
      {geo.paths.map((p) => <path key={p.key} d={p.d} fill={p.color} fillOpacity={0.9} />)}
    </g>
  );
});

function SvgBarChart({ data, series, height = 220, fmt = fmtCr, T }) {
  const wrapRef = useRef(null);
  const svgRef = useRef(null);
  const W = useChartWidth(wrapRef);
  const n = data?.length || 0;
  const cW = Math.max(10, W - PAD.left - PAD.right);
  const cH = height - PAD.top - PAD.bottom;
  const geo = useMemo(() => (n ? buildBarGeo({ data, series, cW, cH }) : null), [data, n, series, cW, cH]);

  const hoverCompute = useCallback((clientX) => {
    const el = svgRef.current;
    if (!el || !n) return null;
    const rect = el.getBoundingClientRect();
    return Math.max(0, Math.min(n - 1, Math.floor((clientX - rect.left - PAD.left) / (cW / n))));
  }, [cW, n]);
  const [hi, hoverMove, hoverClear] = useRafHover(hoverCompute);

  const datum = n ? data[hi != null ? hi : n - 1] : null;
  const dateText = datum ? datum.tip || fmtDate(datum.date) : "";

  return (
    <div ref={wrapRef} style={{ width: "100%" }}>
      <ChartLegend series={series} datum={datum} fmt={fmt} dateText={hi != null ? dateText : `Latest · ${dateText}`} kind="bar" T={T} />
      {!geo ? <div style={{ height }} /> : (
        <svg ref={svgRef} width={W} height={height} role="img"
          aria-label={`${series.map((s) => s.name).join(" and ")} bar chart, ${n} periods`}
          style={{ display: "block", overflow: "visible", touchAction: "pan-y", cursor: "crosshair" }}
          onMouseMove={(e) => hoverMove(e.clientX)}
          onMouseLeave={hoverClear}
          onTouchStart={(e) => hoverMove(e.touches[0].clientX)}
          onTouchMove={(e) => hoverMove(e.touches[0].clientX)}
        >
          {hi != null && <rect x={PAD.left + hi * geo.groupW} y={PAD.top} width={geo.groupW} height={cH} fill={T.text} fillOpacity={T.isDark ? 0.07 : 0.05} />}
          <BarStatic geo={geo} cW={cW} height={height} T={T} />
          {hi != null && <DatePill x={PAD.left + hi * geo.groupW + geo.groupW / 2} W={W} height={height} text={dateText} T={T} />}
        </svg>
      )}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// UI PRIMITIVES
// ═══════════════════════════════════════════════════════════════════════════════
const Card = ({ T, children, style, label, pad }) => (
  <section className="fdm-anim" aria-label={label}
    style={{ background: T.card, border: `1px solid ${T.border}`, borderRadius: T.radiusLg, boxShadow: T.shadow, padding: pad ?? 20, minWidth: 0, ...style }}>
    {children}
  </section>
);

const CardHead = ({ title, sub, right, T, isMobile, mb = 16 }) => (
  <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", flexWrap: "wrap", gap: "10px 16px", marginBottom: mb }}>
    <div style={{ minWidth: 0, flex: "1 1 220px" }}>
      <h2 style={{ margin: 0, fontSize: isMobile ? 15 : 16, fontWeight: 600, color: T.text, letterSpacing: "-0.01em", lineHeight: 1.3 }}>{title}</h2>
      {sub && <div style={{ fontSize: 12.5, color: T.subtext, marginTop: 3, lineHeight: 1.5 }}>{sub}</div>}
    </div>
    {right && <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>{right}</div>}
  </div>
);

const Eyebrow = ({ children, T, color, style }) => (
  <div style={{ fontSize: 10.5, fontWeight: 600, letterSpacing: "0.1em", textTransform: "uppercase", color: color || T.muted, ...style }}>{children}</div>
);

const Chip = ({ color, children, title, T }) => (
  <span title={title} style={{ display: "inline-flex", alignItems: "center", gap: 5, height: 22, background: alpha(hexOr(color, "#64748b"), T?.isDark ? 0.16 : 0.1), color, borderRadius: 6, padding: "0 8px", fontSize: 11, fontWeight: 600, letterSpacing: "0.02em", whiteSpace: "nowrap" }}>{children}</span>
);

const Dot = ({ color, size = 8 }) => <span aria-hidden="true" style={{ width: size, height: size, borderRadius: 2.5, background: color, flexShrink: 0, display: "inline-block" }} />;

// Segmented control. `options` can be strings or { value, label }.
const Seg = ({ options, value, onChange, T, label, title, small }) => (
  <div role="group" aria-label={label} className="fdm-seg" title={title}
    style={{ display: "inline-flex", gap: 2, background: T.surface, borderRadius: 10, padding: 3, border: `1px solid ${T.border}`, flexShrink: 0, maxWidth: "100%", overflowX: "auto" }}>
    {options.map((o) => {
      const v = typeof o === "string" ? o : o.value, l = typeof o === "string" ? o : o.label;
      const active = value === v;
      return (
        <button key={v} type="button" aria-pressed={active} onClick={() => onChange(v)}
          style={{
            height: small ? 26 : 28, padding: small ? "0 10px" : "0 12px", fontSize: 12.5, fontWeight: active ? 600 : 500, borderRadius: 7, border: "none",
            cursor: "pointer", whiteSpace: "nowrap", background: active ? T.tabActiveBg : "transparent",
            color: active ? T.tabActiveText : T.subtext, boxShadow: active ? T.tabActiveShadow : "none", transition: "background .15s, color .15s",
          }}>{l}</button>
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
      const bh = Math.max(0.8, (Math.abs(v) / mx) * (mid - 1));
      const x = (i * bw + bw * 0.18).toFixed(2), w = (bw * 0.64).toFixed(2);
      if (v >= 0) pos += `M${x} ${(mid - bh).toFixed(1)}h${w}v${bh.toFixed(1)}h-${w}z`;
      else neg += `M${x} ${mid}h${w}v${bh.toFixed(1)}h-${w}z`;
    });
    return { pos, neg, mid };
  }, [values, height]);
  return (
    <svg viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" width="100%" height={height} aria-hidden="true" style={{ display: "block" }}>
      <line x1="0" x2="100" y1={g.mid} y2={g.mid} stroke={T.border} strokeWidth="1" vectorEffect="non-scaling-stroke" />
      <path d={g.pos} fill={T.pos} fillOpacity={0.85} />
      <path d={g.neg} fill={T.neg} fillOpacity={0.85} />
    </svg>
  );
});

const StatTile = memo(function StatTile({ label, value, color, sub, extra, T, small }) {
  return (
    <div className="fdm-anim" style={{ background: T.card, border: `1px solid ${T.border}`, borderRadius: T.radiusMd + 2, padding: "14px 16px", boxShadow: T.shadow, minWidth: 0 }}>
      <Eyebrow T={T}>{label}</Eyebrow>
      <div style={{ ...NUM, fontFamily: T.fontMono, fontSize: small ? 16 : 20, fontWeight: 600, letterSpacing: "-0.02em", color: color || T.text, marginTop: 8, whiteSpace: small ? "nowrap" : undefined, lineHeight: 1.15, overflowWrap: "anywhere" }}>{value}</div>
      {extra}
      {sub && <div style={{ fontSize: 12, color: T.subtext, marginTop: 6, lineHeight: 1.4 }}>{sub}</div>}
    </div>
  );
});

const tileGrid = (min = 180) => ({ display: "grid", gridTemplateColumns: `repeat(auto-fit, minmax(${min}px, 1fr))`, gap: 12 });

const TablePagination = ({ page, totalPages, onChange, T, info }) => {
  if (totalPages <= 1) return info ? <div style={{ fontSize: 12, color: T.muted, marginTop: 14 }}>{info}</div> : null;
  const pages = [];
  for (let p = 1; p <= totalPages; p++) {
    if (p === 1 || p === totalPages || Math.abs(p - page) <= 1) pages.push(p);
    else if (pages[pages.length - 1] !== "…") pages.push("…");
  }
  const btn = (active, disabled) => ({
    minWidth: 32, height: 32, padding: "0 9px", borderRadius: 8, border: `1px solid ${active ? T.borderStrong : "transparent"}`,
    background: active ? T.tabActiveBg : "transparent", color: active ? T.text : T.subtext, boxShadow: active ? T.tabActiveShadow : "none",
    fontSize: 12.5, fontWeight: active ? 600 : 500, cursor: disabled ? "default" : "pointer", opacity: disabled ? 0.4 : 1, ...NUM,
  });
  return (
    <nav aria-label="Table pages" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, marginTop: 14, flexWrap: "wrap" }}>
      <span style={{ fontSize: 12, color: T.muted, ...NUM }}>{info}</span>
      <div style={{ display: "flex", alignItems: "center", gap: 2, flexWrap: "wrap" }}>
        <button type="button" className="fdm-ghost" onClick={() => onChange(Math.max(1, page - 1))} disabled={page === 1} style={btn(false, page === 1)} aria-label="Previous page">‹</button>
        {pages.map((p, i) => p === "…"
          ? <span key={`e${i}`} style={{ color: T.muted, fontSize: 12, padding: "0 4px" }}>…</span>
          : <button key={p} type="button" className={p === page ? undefined : "fdm-ghost"} aria-current={p === page ? "page" : undefined} onClick={() => onChange(p)} style={btn(p === page, false)}>{p}</button>)}
        <button type="button" className="fdm-ghost" onClick={() => onChange(Math.min(totalPages, page + 1))} disabled={page === totalPages} style={btn(false, page === totalPages)} aria-label="Next page">›</button>
      </div>
    </nav>
  );
};

const Skel = ({ h, w = "100%", r }) => <div className="fdm-skel" style={{ height: h, width: w, ...(r ? { borderRadius: r } : null) }} />;

const TabSkeleton = ({ isMobile }) => (
  <div aria-busy="true" aria-label="Loading" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
    <Skel h={isMobile ? 420 : 196} r={16} />
    <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "5fr 7fr", gap: 16 }}>
      <Skel h={260} r={16} /><Skel h={260} r={16} />
    </div>
    <Skel h={isMobile ? 320 : 420} r={16} />
  </div>
);

const ErrorState = ({ message, onRetry, T }) => (
  <div role="alert" style={{ textAlign: "center", padding: "64px 24px", color: T.text }}>
    <div aria-hidden="true" style={{ width: 44, height: 44, borderRadius: 12, margin: "0 auto", display: "grid", placeItems: "center", background: alpha(AMBER, 0.14), color: AMBER, fontSize: 20, fontWeight: 700 }}>!</div>
    <div style={{ fontSize: 16, fontWeight: 600, marginTop: 14 }}>Couldn’t load institutional flow data</div>
    <div style={{ fontSize: 13, color: T.subtext, margin: "6px auto 20px", maxWidth: 440, lineHeight: 1.55 }}>{message}</div>
    <button type="button" onClick={onRetry} style={{ height: 36, padding: "0 18px", borderRadius: 10, border: `1px solid ${T.borderStrong}`, background: T.tabActiveBg, boxShadow: T.tabActiveShadow, color: T.text, fontWeight: 600, fontSize: 13, cursor: "pointer" }}>Try again</button>
  </div>
);

const RangeNote = ({ spanYears, count, T }) => (
  <div style={{ fontSize: 12, color: T.muted, marginTop: 12 }}>
    History starts 8 Apr 2022, so this shows all {count.toLocaleString("en-IN")} sessions ({spanYears.toFixed(1)} years).
  </div>
);

function exportCashCsv(rows, freq) {
  const head = ["Period end", "FII Buy", "FII Sell", "FII Net", "DII Buy", "DII Sell", "DII Net", "Combined Net"];
  const lines = [head.join(",")].concat(rows.map((r) =>
    [r.endDate || r.date, r.fii_buy, r.fii_sell, r.fii_net, r.dii_buy, r.dii_sell, r.dii_net, (+r.fii_net || 0) + (+r.dii_net || 0)]
      .map((v) => (v == null ? "" : typeof v === "number" ? Math.round(v * 100) / 100 : v)).join(",")));
  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = `fii-dii-cash-${freq.toLowerCase()}.csv`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ═══════════════════════════════════════════════════════════════════════════════
// OVERVIEW
// ═══════════════════════════════════════════════════════════════════════════════
function regimeOf(f, d) {
  if (f < 0 && d > 0) return d >= Math.abs(f) ? { key: "absorbed", label: "Absorbed", color: BLUE } : { key: "partial", label: "Partly absorbed", color: AMBER };
  if (f < 0 && d < 0) return { key: "riskoff", label: "Risk-off", color: RED };
  if (f > 0 && d > 0) return { key: "bothbuy", label: "Both buying", color: GREEN };
  if (f > 0 && d < 0) return { key: "rotation", label: "FII-led", color: PURPLE };
  return { key: "flat", label: "Flat", color: "#64748b" };
}

const STATUS_HELP = {
  "Absorbed": "FIIs sold and DIIs bought more than FIIs sold",
  "Partly absorbed": "FIIs sold; DIIs bought, but less than FIIs sold",
  "Risk-off": "Both FIIs and DIIs were net sellers",
  "Both buying": "Both FIIs and DIIs were net buyers",
  "FII-led": "FIIs bought while DIIs sold",
};

// One flow column inside the hero card.
const FlowColumn = ({ label, sub, color, value, spark, typical, z, minis, chip, T, isMobile }) => (
  <div style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: 10, padding: isMobile ? "18px 18px" : "20px 22px" }}>
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, minHeight: 22 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
        <Dot color={color} />
        <span style={{ fontSize: 13, fontWeight: 600, color: T.text }}>{label}</span>
        <span style={{ fontSize: 12, color: T.muted, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{sub}</span>
      </div>
      {chip}
    </div>
    <div style={{ ...NUM, fontFamily: T.fontMono, fontSize: isMobile ? 26 : 28, fontWeight: 600, letterSpacing: "-0.03em", color: tone(T, value), lineHeight: 1.1 }}>{fmtCr(value)}</div>
    <div style={{ fontSize: 12, color: T.subtext, lineHeight: 1.45, minHeight: 17 }}>
      {typical != null ? <><span style={{ ...NUM, fontFamily: T.fontMono, fontWeight: 600, color: T.text }}>{typical.toFixed(1)}×</span> a typical session</> : "Latest session net flow"}
      {z != null && Math.abs(z) >= 1.5 && <span style={{ color: T.muted }}> · {Math.abs(z) >= 2 ? "unusually" : "notably"} {value < 0 ? "heavy selling" : "strong buying"}</span>}
    </div>
    <div>
      <Sparkline values={spark} height={36} T={T} />
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10.5, color: T.muted, marginTop: 4 }}>
        <span>{spark.length} sessions ago</span><span>Latest</span>
      </div>
    </div>
    <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0,1fr))", gap: 8, paddingTop: 12, borderTop: `1px solid ${T.border}` }}>
      {minis.map(([k, v]) => (
        <div key={k} style={{ minWidth: 0 }}>
          <div style={{ fontSize: 11, color: T.muted, fontWeight: 500 }}>{k}</div>
          <div style={{ ...NUM, fontFamily: T.fontMono, fontSize: 13, fontWeight: 600, color: tone(T, v), marginTop: 3, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{fmtSigned(v)}</div>
        </div>
      ))}
    </div>
  </div>
);

const SessionHero = memo(function SessionHero({ m, T, isMobile }) {
  const spark = useMemo(() => {
    const d = m.daily.slice(-40);
    return { fii: d.map((x) => x.fiiNet), dii: d.map((x) => x.diiNet), net: d.map((x) => x.net) };
  }, [m.daily]);
  const dirChip = (v) => (v > 0 ? <Chip T={T} color={T.pos}>Net buy</Chip> : v < 0 ? <Chip T={T} color={T.neg}>Net sell</Chip> : null);
  const reg = regimeOf(m.fii1, m.dii1);
  const cols = [
    <FlowColumn key="f" label="FII" sub="Foreign" color={FII_C} value={m.fii1} spark={spark.fii} typical={m.fiiTypical} z={m.fiiZ} chip={dirChip(m.fii1)}
      minis={[["5 sessions", m.fii5], ["20 sessions", m.fii20], ["Month to date", m.mtd.fii]]} T={T} isMobile={isMobile} />,
    <FlowColumn key="d" label="DII" sub="Domestic" color={DII_C} value={m.dii1} spark={spark.dii} typical={m.diiTypical} z={m.diiZ} chip={dirChip(m.dii1)}
      minis={[["5 sessions", m.dii5], ["20 sessions", m.dii20], ["Month to date", m.mtd.dii]]} T={T} isMobile={isMobile} />,
    <FlowColumn key="c" label="Combined" sub="FII + DII" color={T.accent} value={m.fii1 + m.dii1} spark={spark.net} typical={null}
      chip={<Chip T={T} color={reg.color} title={STATUS_HELP[reg.label]}>{reg.label}</Chip>}
      minis={[["5 sessions", m.fii5 + m.dii5], ["20 sessions", m.fii20 + m.dii20], ["Month to date", m.mtd.fii + m.mtd.dii]]} T={T} isMobile={isMobile} />,
  ];
  return (
    <Card T={T} pad={0} label="Latest session">
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, padding: isMobile ? "14px 18px" : "14px 22px", borderBottom: `1px solid ${T.border}`, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
          <span style={{ fontSize: 14, fontWeight: 600, color: T.text }}>Latest session</span>
          <span style={{ fontSize: 12.5, color: T.subtext, ...NUM }}>{fmtDate(m.latest.date)}</span>
        </div>
        <span style={{ fontSize: 12, color: T.muted }}>Net cash-market flow, ₹ Crore</span>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "repeat(3, minmax(0,1fr))" }}>
        {cols.map((c, i) => (
          <div key={i} style={{ minWidth: 0, borderLeft: !isMobile && i ? `1px solid ${T.border}` : "none", borderTop: isMobile && i ? `1px solid ${T.border}` : "none" }}>{c}</div>
        ))}
      </div>
    </Card>
  );
});

// Diverging meter for z-scores (−3…+3) and a fill meter with a 100% marker.
const ZMeter = ({ z, T }) => {
  const c = Math.max(-3, Math.min(3, z || 0));
  const left = c < 0 ? 50 + (c / 3) * 50 : 50, width = Math.abs(c / 3) * 50;
  return (
    <div style={{ position: "relative", height: 6, borderRadius: 99, background: T.surface, overflow: "hidden" }}>
      <div style={{ position: "absolute", left: `${left}%`, width: `${width}%`, top: 0, bottom: 0, background: c < 0 ? T.neg : T.pos, borderRadius: 99 }} />
      <div style={{ position: "absolute", left: "50%", top: -1, bottom: -1, width: 1.5, background: T.borderStrong }} />
    </div>
  );
};
const CoverMeter = ({ pct, T }) => {
  const w = Math.max(0, Math.min(200, pct)) / 2;
  return (
    <div style={{ position: "relative", height: 6, borderRadius: 99, background: T.surface }}>
      <div style={{ position: "absolute", left: 0, width: `${w}%`, top: 0, bottom: 0, background: pct >= 100 ? BLUE : AMBER, borderRadius: 99 }} />
      <div title="100% — DIIs fully offset FII selling" style={{ position: "absolute", left: "50%", top: -3, bottom: -3, width: 1.5, background: T.text, opacity: 0.5 }} />
    </div>
  );
};

const ReadRow = ({ label, value, valueColor, children, desc, T }) => (
  <div style={{ padding: "13px 0", borderTop: `1px solid ${T.border}` }}>
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 10 }}>
      <span style={{ fontSize: 12.5, color: T.subtext, fontWeight: 500 }}>{label}</span>
      <span style={{ ...NUM, fontFamily: T.fontMono, fontSize: 13, fontWeight: 600, color: valueColor || T.text, whiteSpace: "nowrap" }}>{value}</span>
    </div>
    {children && <div style={{ marginTop: 9 }}>{children}</div>}
    {desc && <div style={{ fontSize: 12, color: T.muted, marginTop: 7, lineHeight: 1.45 }}>{desc}</div>}
  </div>
);

const MarketRead = memo(function MarketRead({ m, T, isMobile }) {
  const reg = regimeOf(m.fii1, m.dii1);
  let headline;
  if (reg.key === "absorbed") headline = <>DIIs bought <b>{fmtCrU(m.dii1)}</b> against FII selling of <b>{fmtCrU(m.fii1)}</b>, more than offsetting it.</>;
  else if (reg.key === "partial") headline = <>DIIs covered <b>{Math.round((m.dii1 / Math.abs(m.fii1)) * 100)}%</b> of FII selling; the market still saw net outflow of <b>{fmtCrU(m.fii1 + m.dii1)}</b>.</>;
  else if (reg.key === "riskoff") headline = <>Both FIIs and DIIs sold — a combined outflow of <b>{fmtCrU(m.fii1 + m.dii1)}</b>.</>;
  else if (reg.key === "bothbuy") headline = <>Both groups bought — a combined inflow of <b>{fmtCrU(m.fii1 + m.dii1)}</b>.</>;
  else if (reg.key === "rotation") headline = <>FIIs bought <b>{fmtCrU(m.fii1)}</b> while DIIs booked <b>{fmtCrU(m.dii1)}</b> of sales.</>;
  else headline = <>Institutional flows were flat in the latest session.</>;

  const streakWord = m.streakSign < 0 ? "selling" : "buying";
  const cover = m.fii20 < 0 ? (m.dii20 / Math.abs(m.fii20)) * 100 : null;
  const momo = m.fii20Prev != null ? m.fii20 - m.fii20Prev : null;
  let momoText = null;
  if (momo != null) {
    if (m.fii20 < 0) momoText = momo > 0 ? "FII selling is easing versus a week ago" : "FII selling has intensified versus a week ago";
    else momoText = momo > 0 ? "FII buying is building versus a week ago" : "FII buying has cooled versus a week ago";
  }

  return (
    <Card T={T} label="Market read" style={{ display: "flex", flexDirection: "column" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 12 }}>
        <h2 style={{ margin: 0, fontSize: isMobile ? 15 : 16, fontWeight: 600, color: T.text, letterSpacing: "-0.01em" }}>Market read</h2>
        <Chip T={T} color={reg.color} title={STATUS_HELP[reg.label]}>{reg.label}</Chip>
      </div>
      <p style={{ margin: "0 0 14px", fontSize: 13.5, lineHeight: 1.6, color: T.subtext }}>
        <span style={{ color: T.text }}>{headline}</span>
      </p>
      <ReadRow T={T} label="FII streak" value={m.streakSign ? `${m.streak} session${m.streak === 1 ? "" : "s"}` : "—"} valueColor={m.streakSign < 0 ? T.neg : m.streakSign > 0 ? T.pos : T.text}
        desc={m.streakSign ? `Consecutive sessions of net FII ${streakWord}.` : undefined} />
      {cover != null ? (
        <ReadRow T={T} label="DII cover · 20 sessions" value={`${Math.round(cover)}%`} valueColor={cover >= 100 ? BLUE : AMBER}
          desc={cover >= 100 ? "DIIs bought more than FIIs sold over the last 20 sessions." : "DIIs absorbed only part of FII selling over the last 20 sessions."}>
          <CoverMeter pct={cover} T={T} />
        </ReadRow>
      ) : (
        <ReadRow T={T} label="FII · 20 sessions" value={fmtCr(m.fii20)} valueColor={tone(T, m.fii20)} desc="FIIs have been net buyers over the last 20 sessions." />
      )}
      {m.fiiZ != null && (
        <ReadRow T={T} label="FII flow vs 60-session norm" value={`z ${m.fiiZ < 0 ? MINUS : "+"}${Math.abs(m.fiiZ).toFixed(1)}`} valueColor={Math.abs(m.fiiZ) >= 2 ? tone(T, m.fiiZ) : T.text}
          desc={Math.abs(m.fiiZ) >= 2 ? "An outlier session — beyond two standard deviations." : Math.abs(m.fiiZ) >= 1 ? "Larger than usual, but within the normal range." : "In line with recent sessions."}>
          <ZMeter z={m.fiiZ} T={T} />
        </ReadRow>
      )}
      {momoText && <ReadRow T={T} label="20-session momentum" value={fmtCr(momo)} valueColor={tone(T, momo)} desc={momoText + "."} />}
    </Card>
  );
});

const PeriodScorecard = memo(function PeriodScorecard({ m, T, isMobile }) {
  const rows = m.periods;
  const cell = (v, mx, c) => {
    const pct = mx ? Math.min(100, (Math.abs(v) / mx) * 100) : 0;
    return {
      ...NUM, fontFamily: T.fontMono, fontSize: isMobile ? 12 : 13, fontWeight: 600, color: tone(T, v), textAlign: "right", padding: isMobile ? "10px 6px" : "11px 12px", whiteSpace: "nowrap",
      borderTop: `1px solid ${T.border}`, backgroundColor: T.card,
      backgroundImage: `linear-gradient(270deg, ${alpha(hexOr(c, "#64748b"), T.isDark ? 0.2 : 0.13)} ${pct}%, transparent ${pct}%)`,
      backgroundSize: "calc(100% - 8px) 60%", backgroundPosition: "right 4px center", backgroundRepeat: "no-repeat",
    };
  };
  return (
    <Card T={T} label="Flows by period">
      <CardHead T={T} isMobile={isMobile} title="Flows by period" sub={isMobile ? "Net ₹ Crore (K = thousand, L = lakh). Bars compare groups within each row." : "Net ₹ Crore. Bars compare FII, DII and combined within each row."} mb={10} />
      <div className="fdm-scroll" style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "separate", borderSpacing: 0, minWidth: isMobile ? 0 : 440 }}>
          <thead>
            <tr>
              {["Period", "FII", "DII", "Combined"].map((h, i) => (
                <th key={h} scope="col" style={{ padding: isMobile ? (i ? "8px 6px" : "8px 6px 8px 0") : "8px 12px", textAlign: i ? "right" : "left", fontSize: 11, fontWeight: 600, color: T.muted, letterSpacing: "0.04em", textTransform: "uppercase" }}>
                  {i === 1 ? <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><Dot color={FII_C} size={7} />{h}</span>
                    : i === 2 ? <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><Dot color={DII_C} size={7} />{h}</span> : h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const net = r.fii + r.dii, mx = Math.max(Math.abs(r.fii), Math.abs(r.dii), Math.abs(net));
              return (
                <tr key={r.label} className="fdm-row">
                  <th scope="row" style={{ textAlign: "left", padding: isMobile ? "10px 6px 10px 0" : "11px 12px", fontSize: isMobile ? 12.5 : 13, fontWeight: 500, color: T.text, borderTop: `1px solid ${T.border}`, backgroundColor: T.card, whiteSpace: "nowrap" }}>
                    {r.label}{r.hint && <span style={{ display: "block", fontSize: 11, color: T.muted, fontWeight: 400, marginTop: 1 }}>{r.hint}</span>}
                  </th>
                  <td style={cell(r.fii, mx, FII_C)}>{isMobile ? fmtK(r.fii) : fmtCrC(r.fii)}</td>
                  <td style={cell(r.dii, mx, DII_C)}>{isMobile ? fmtK(r.dii) : fmtCrC(r.dii)}</td>
                  <td style={cell(net, mx, hexOr(T.accent, "#0d9488"))}>{isMobile ? fmtK(net) : fmtCrC(net)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
});

const FlowChartCard = memo(function FlowChartCard({ overviewTabData, flowView, setFlowView, overviewRange, setOverviewRange, T, isMobile }) {
  const { spanYears, chartData, rangeExceedsData } = overviewTabData;
  const chartH = isMobile ? 240 : 340;
  const sub = flowView === "Daily" ? "Net buying or selling in each session (₹ Cr)"
    : flowView === "20D rolling" ? "Sum of the last 20 sessions — the trend behind the daily noise (₹ Cr)"
    : "Running total from the start of the selected range (₹ Cr)";
  return (
    <Card T={T} label="Net flow chart">
      <CardHead T={T} isMobile={isMobile} title="Net flows over time" sub={sub}
        right={<>
          <Seg label="Chart mode" options={["Daily", "20D rolling", "Cumulative"]} value={flowView} onChange={setFlowView} T={T} />
          <Seg label="Date range" options={["1Y", "3Y", "5Y"]} value={overviewRange} onChange={setOverviewRange} T={T}
            title={rangeExceedsData ? `About ${spanYears.toFixed(1)} years of history is available` : undefined} />
        </>} />
      {flowView === "Daily"
        ? <SvgBarChart data={chartData} series={FLOW_DAILY} height={chartH} T={T} />
        : <SvgLineChart data={chartData} series={flowView === "Cumulative" ? FLOW_CUM : FLOW_ROLL} height={chartH} fill={true} T={T} />}
      {rangeExceedsData && <RangeNote spanYears={spanYears} count={chartData.length} T={T} />}
    </Card>
  );
});

const MonthlyHeatmap = memo(function MonthlyHeatmap({ m, T, isMobile }) {
  const [mode, setMode] = useState("FII");
  const [sel, setSel] = useState(null);
  const key = mode === "FII" ? "fii" : mode === "DII" ? "dii" : "net";
  const { years, max } = useMemo(() => {
    let ys = [...new Set(Object.keys(m.monthly).map((k) => +k.slice(0, 4)))].sort((a, b) => b - a).slice(0, 5);
    // Drop a sliver of an oldest year (e.g. one month left over from the 3Y window).
    const monthsIn = (yy) => Object.keys(m.monthly).filter((k) => k.startsWith(`${yy}-`)).length;
    if (ys.length > 1 && monthsIn(ys[ys.length - 1]) < 3) ys = ys.slice(0, -1);
    let mx = 1;
    Object.values(m.monthly).forEach((v) => { mx = Math.max(mx, Math.abs(v[key])); });
    return { years: ys, max: mx };
  }, [m.monthly, key]);
  const pos = hexOr(T.pos, GREEN), neg = hexOr(T.neg, RED);
  const latestKey = m.latest.date.slice(0, 7);
  const showText = !isMobile;
  const cellBg = (v) => {
    if (v == null) return "transparent";
    const t = Math.pow(Math.min(1, Math.abs(v) / max), 0.65);
    return alpha(v >= 0 ? pos : neg, 0.1 + t * 0.78);
  };
  const cellFg = (v) => (v != null && Math.pow(Math.min(1, Math.abs(v) / max), 0.65) > 0.55 ? (T.isDark ? "#06120d" : "#ffffff") : T.text);
  const selV = sel ? m.monthly[sel] : null;
  const yearTotal = (y) => {
    let s = 0, any = false;
    for (let i = 1; i <= 12; i++) { const v = m.monthly[`${y}-${String(i).padStart(2, "0")}`]; if (v) { s += v[key]; any = true; } }
    return any ? s : null;
  };
  const cols = `${isMobile ? 34 : 44}px repeat(12, minmax(0, 1fr)) ${isMobile ? 46 : 78}px`;
  return (
    <Card T={T} label="Monthly flow map">
      <CardHead T={T} isMobile={isMobile} title="Monthly flow map" sub="Net flow per calendar month. Deeper colour means a bigger month."
        right={<Seg label="Heatmap series" options={["FII", "DII", { value: "Net", label: "Combined" }]} value={mode} onChange={(v) => { setMode(v); }} T={T} />} />
      <div role="grid" aria-label={`${mode} monthly net flows`} style={{ display: "grid", gridTemplateColumns: cols, gap: isMobile ? 2 : 4 }}>
        <div />
        {MONTHS.map((mo) => <div key={mo} style={{ fontSize: 10.5, color: T.muted, textAlign: "center", fontWeight: 500, paddingBottom: 2 }}>{isMobile ? mo[0] : mo}</div>)}
        <div style={{ fontSize: 10.5, color: T.muted, textAlign: "right", fontWeight: 500, paddingBottom: 2 }}>{isMobile ? "Yr" : "Year"}</div>
        {years.map((y) => (
          <div key={y} role="row" style={{ display: "contents" }}>
            <div style={{ fontSize: 12, color: T.subtext, fontWeight: 600, display: "flex", alignItems: "center", ...NUM }}>{isMobile ? `’${String(y).slice(2)}` : y}</div>
            {MONTHS.map((mo, i) => {
              const k = `${y}-${String(i + 1).padStart(2, "0")}`;
              const rec = m.monthly[k];
              const v = rec ? rec[key] : null;
              const partial = k === latestKey;
              return (
                <button key={k} type="button" role="gridcell" className={v != null ? "fdm-hm" : undefined} disabled={v == null}
                  onMouseEnter={() => v != null && setSel(k)} onFocus={() => v != null && setSel(k)} onClick={() => v != null && setSel(k)}
                  aria-label={v != null ? `${mo} ${y}: ${fmtCr(v)}` : `${mo} ${y}: no data`}
                  style={{
                    height: isMobile ? 30 : 38, borderRadius: isMobile ? 4 : 6, border: v == null ? `1px dashed ${T.border}` : "none", padding: 0,
                    background: cellBg(v), color: cellFg(v), cursor: v == null ? "default" : "pointer",
                    fontFamily: T.fontMono, fontSize: 10.5, fontWeight: 600, ...NUM, position: "relative",
                    boxShadow: sel === k ? `inset 0 0 0 1.5px ${T.text}` : "none", overflow: "hidden",
                  }}>
                  {showText && v != null ? fmtK(v) : ""}
                  {partial && <span aria-hidden="true" title="Month in progress" style={{ position: "absolute", top: 3, right: 3, width: 4, height: 4, borderRadius: 99, background: cellFg(v) }} />}
                </button>
              );
            })}
            {(() => {
              const t = yearTotal(y);
              return <div style={{ ...NUM, fontFamily: T.fontMono, fontSize: isMobile ? 10.5 : 12, fontWeight: 600, color: tone(T, t), textAlign: "right", display: "flex", alignItems: "center", justifyContent: "flex-end" }}>{t == null ? "—" : fmtK(t)}</div>;
            })()}
          </div>
        ))}
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginTop: 14, flexWrap: "wrap" }}>
        <div style={{ fontSize: 12.5, color: T.subtext, minHeight: 18, ...NUM }} aria-live="polite">
          {selV ? <><b style={{ color: T.text, fontWeight: 600 }}>{MONTHS[+sel.slice(5) - 1]} {sel.slice(0, 4)}</b>{sel === latestKey ? " (in progress)" : ""} · FII <span style={{ fontFamily: T.fontMono, color: tone(T, selV.fii) }}>{fmtCr(selV.fii)}</span> · DII <span style={{ fontFamily: T.fontMono, color: tone(T, selV.dii) }}>{fmtCr(selV.dii)}</span></>
            : <span style={{ color: T.muted }}>{isMobile ? "Tap" : "Hover"} a month for details · ₹ Crore, K = thousand, L = lakh</span>}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 11.5, color: T.muted }}>
          <span>Selling</span>
          <span aria-hidden="true" style={{ width: 120, height: 8, borderRadius: 99, background: `linear-gradient(90deg, ${alpha(neg, 0.88)}, ${alpha(neg, 0.12)} 48%, ${alpha(pos, 0.12)} 52%, ${alpha(pos, 0.88)})` }} />
          <span>Buying</span>
        </div>
      </div>
    </Card>
  );
});

const OverviewTab = memo(function OverviewTab({ cashMemo, overviewTabData, isMobile, T, noData, flowView, setFlowView, overviewRange, setOverviewRange }) {
  if (!cashMemo.latest) return noData("No institutional flow data available yet.");
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <SessionHero m={cashMemo} T={T} isMobile={isMobile} />
      <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "minmax(0,5fr) minmax(0,7fr)", gap: 16, alignItems: "stretch" }}>
        <MarketRead m={cashMemo} T={T} isMobile={isMobile} />
        <PeriodScorecard m={cashMemo} T={T} isMobile={isMobile} />
      </div>
      <FlowChartCard overviewTabData={overviewTabData} flowView={flowView} setFlowView={setFlowView} overviewRange={overviewRange} setOverviewRange={setOverviewRange} T={T} isMobile={isMobile} />
      <MonthlyHeatmap m={cashMemo} T={T} isMobile={isMobile} />
    </div>
  );
});

// ═══════════════════════════════════════════════════════════════════════════════
// CASH MARKET
// ═══════════════════════════════════════════════════════════════════════════════
const CashFlowTab = memo(function CashFlowTab({ cashMemo, cashFlowAggRows, cashFlowPageRows, cashPageClamped, cashPageCount, setCashPage, cashFreq, setCashFreq, isMobile, T, noData }) {
  const maxNet = useMemo(() => ({
    fii: Math.max(1, ...cashFlowPageRows.map((r) => Math.abs(r.fiiN))),
    dii: Math.max(1, ...cashFlowPageRows.map((r) => Math.abs(r.diiN))),
    net: Math.max(1, ...cashFlowPageRows.map((r) => Math.abs(r.fiiN + r.diiN))),
  }), [cashFlowPageRows]);
  const periodChart = useMemo(() => {
    const lim = PERIOD_WINDOW[cashFreq] || 60;
    return cashFlowAggRows.slice(0, lim).reverse().map((r) => {
      const d = r.endDate || r.date;
      const label = cashFreq === "Annual" ? fmtYear(d) : cashFreq === "Monthly" ? fmtMonth(d) : fmtDateShort(cashFreq === "Weekly" ? r.date : d);
      const tip = cashFreq === "Weekly" ? `Week of ${fmtDateShort(r.date)}` : cashFreq === "Monthly" ? new Date(d).toLocaleDateString("en-IN", { month: "long", year: "numeric" }) : cashFreq === "Annual" ? fmtYear(d) : fmtDate(d);
      return { date: d, label, tip, fii_net: +r.fii_net || 0, dii_net: +r.dii_net || 0 };
    });
  }, [cashFlowAggRows, cashFreq]);
  if (!cashMemo.latest) return noData("No cash flow data available yet.");

  const { fii5, dii5, fii20, dii20, sellStreak } = cashMemo;
  const from = cashFlowAggRows.length === 0 ? 0 : (cashPageClamped - 1) * CASH_TABLE_PAGE_SIZE + 1;
  const to = Math.min(cashPageClamped * CASH_TABLE_PAGE_SIZE, cashFlowAggRows.length);
  const unit = { Daily: "sessions", Weekly: "weeks", Monthly: "months", Annual: "years" }[cashFreq];

  const th = (i, extra) => ({
    padding: "10px 12px", textAlign: i === 0 ? "left" : "right", fontSize: 11, fontWeight: 600, letterSpacing: "0.04em", textTransform: "uppercase",
    color: T.muted, borderBottom: `1px solid ${T.border}`, whiteSpace: "nowrap", backgroundColor: T.card,
    ...(i === 0 ? { position: "sticky", left: 0, zIndex: 2 } : null), ...extra,
  });
  const td = (extra) => ({ padding: "10px 12px", borderBottom: `1px solid ${T.border}`, backgroundColor: T.card, whiteSpace: "nowrap", fontSize: 13, ...extra });
  const bar = (v, mx, color) => {
    const pct = Math.min(100, (Math.abs(v) / mx) * 100);
    return {
      backgroundImage: `linear-gradient(270deg, ${alpha(hexOr(color, "#64748b"), T.isDark ? 0.2 : 0.12)} ${pct}%, transparent ${pct}%)`,
      backgroundSize: "calc(100% - 8px) 62%", backgroundPosition: "right 4px center", backgroundRepeat: "no-repeat",
    };
  };
  const mono = { ...NUM, fontFamily: T.fontMono, textAlign: "right" };
  const statusColor = (s) => (s === "Absorbed" ? BLUE : s === "Partly absorbed" ? AMBER : s === "Risk-off" ? RED : s === "Both buying" ? GREEN : s === "FII-led" ? PURPLE : T.subtext);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {sellStreak >= 3 && (
        <div role="status" className="fdm-anim" style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 16px", borderRadius: T.radiusMd, border: `1px solid ${alpha(hexOr(T.neg, RED), 0.3)}`, background: alpha(hexOr(T.neg, RED), T.isDark ? 0.1 : 0.06) }}>
          <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: 99, background: T.neg, boxShadow: `0 0 0 4px ${alpha(hexOr(T.neg, RED), 0.18)}`, flexShrink: 0 }} />
          <div style={{ fontSize: 13, color: T.text, lineHeight: 1.45 }}>
            <b style={{ fontWeight: 600 }}>FIIs have been net sellers for {sellStreak} straight sessions.</b>{" "}
            <span style={{ color: T.subtext }}>Combined 5-session outflow {fmtCr(fii5)}.</span>
          </div>
        </div>
      )}

      <section aria-label="Rolling flow totals" style={tileGrid(isMobile ? 150 : 200)}>
        <StatTile T={T} small={isMobile} label="FII · last 5 sessions"  value={fmtCr(fii5)}  color={tone(T, fii5)} sub={`Avg ${fmtCr(fii5 / 5)} per session`} />
        <StatTile T={T} small={isMobile} label="FII · last 20 sessions" value={fmtCr(fii20)} color={tone(T, fii20)} sub={`Avg ${fmtCr(fii20 / 20)} per session`} />
        <StatTile T={T} small={isMobile} label="DII · last 5 sessions"  value={fmtCr(dii5)}  color={tone(T, dii5)} sub={`Avg ${fmtCr(dii5 / 5)} per session`} />
        <StatTile T={T} small={isMobile} label="DII · last 20 sessions" value={fmtCr(dii20)} color={tone(T, dii20)} sub={`Avg ${fmtCr(dii20 / 20)} per session`} />
      </section>

      <Card T={T} label="Cash market flows">
        <CardHead T={T} isMobile={isMobile} title="Cash market flows"
          sub={`Gross buying, selling and net flow by ${cashFreq === "Daily" ? "session" : cashFreq.toLowerCase().replace(/ly$/, "")} · ₹ Crore`}
          right={<>
            <Seg label="Frequency" options={["Daily", "Weekly", "Monthly", "Annual"]} value={cashFreq} onChange={setCashFreq} T={T} />
            <button type="button" className="fdm-ghost" onClick={() => exportCashCsv(cashFlowAggRows, cashFreq)} title="Download every row at this frequency as CSV"
              style={{ height: 34, padding: "0 12px", borderRadius: 10, border: `1px solid ${T.border}`, background: "transparent", color: T.subtext, fontSize: 12.5, fontWeight: 600, cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 6 }}>
              <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2v8m0 0L4.5 6.5M8 10l3.5-3.5M2.5 13.5h11" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
              CSV
            </button>
          </>} />

        <div style={{ marginBottom: 20 }}>
          <SvgBarChart data={periodChart} series={PERIOD_BARS} height={isMobile ? 190 : 220} T={T} />
          <div style={{ fontSize: 11.5, color: T.muted, marginTop: 6 }}>Last {periodChart.length} {unit}</div>
        </div>

        <div className="fdm-scroll" style={{ overflowX: "auto", margin: isMobile ? "0 -16px" : 0, padding: isMobile ? "0 16px" : 0 }}>
          <table style={{ width: "100%", borderCollapse: "separate", borderSpacing: 0, minWidth: 860 }}>
            <thead>
              <tr>
                <th style={{ ...th(0), borderBottom: "none", paddingBottom: 0 }} />
                <th colSpan={3} style={{ ...th(1, { textAlign: "center", color: T.text, borderBottom: "none", paddingBottom: 4 }) }}>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 6, paddingBottom: 6, borderBottom: `2px solid ${FII_C}`, width: "100%", justifyContent: "center" }}><Dot color={FII_C} size={7} />FII</span>
                </th>
                <th colSpan={3} style={{ ...th(1, { textAlign: "center", color: T.text, borderBottom: "none", paddingBottom: 4 }) }}>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 6, paddingBottom: 6, borderBottom: `2px solid ${DII_C}`, width: "100%", justifyContent: "center" }}><Dot color={DII_C} size={7} />DII</span>
                </th>
                <th colSpan={2} style={{ ...th(1), borderBottom: "none" }} />
              </tr>
              <tr>
                {["Period", "Buy", "Sell", "Net", "Buy", "Sell", "Net", "Combined", "Status"].map((h, i) => <th key={i} scope="col" style={th(i)}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {cashFlowPageRows.map((row, i) => {
                const { fiiN, diiN, chg, abs, label } = row;
                const net = fiiN + diiN;
                return (
                  <tr key={`${row.endDate || row.date}-${i}`} className="fdm-row">
                    <th scope="row" style={td({ textAlign: "left", fontWeight: 500, color: T.text, position: "sticky", left: 0, zIndex: 1, ...NUM })}>{label}</th>
                    <td style={td({ ...mono, color: T.subtext })}>{fmtAbs(row.fii_buy)}</td>
                    <td style={td({ ...mono, color: T.subtext })}>{fmtAbs(row.fii_sell)}</td>
                    <td style={td({ ...mono, fontWeight: 600, color: tone(T, fiiN), ...bar(fiiN, maxNet.fii, FII_C) })}>
                      {fmtSigned(fiiN)}
                      {chg !== null && Math.abs(chg) < 1000 && <span title="FII net change vs previous period" style={{ display: "inline-block", minWidth: 42, fontSize: 10.5, marginLeft: 6, fontWeight: 500, color: chg >= 0 ? T.pos : T.neg }}>{chg >= 0 ? "▲" : "▼"}{Math.abs(chg).toFixed(0)}%</span>}
                    </td>
                    <td style={td({ ...mono, color: T.subtext })}>{fmtAbs(row.dii_buy)}</td>
                    <td style={td({ ...mono, color: T.subtext })}>{fmtAbs(row.dii_sell)}</td>
                    <td style={td({ ...mono, fontWeight: 600, color: tone(T, diiN), ...bar(diiN, maxNet.dii, DII_C) })}>{fmtSigned(diiN)}</td>
                    <td style={td({ ...mono, fontWeight: 600, color: tone(T, net), ...bar(net, maxNet.net, hexOr(T.accent, "#0d9488")) })}>{fmtSigned(net)}</td>
                    <td style={td({ textAlign: "right" })}>
                      {abs === "—" ? <span style={{ color: T.muted }}>—</span> : <Chip T={T} color={statusColor(abs)} title={STATUS_HELP[abs]}>{abs}</Chip>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <TablePagination page={cashPageClamped} totalPages={cashPageCount} onChange={setCashPage} T={T}
          info={`${from}–${to} of ${cashFlowAggRows.length.toLocaleString("en-IN")} ${unit}`} />
        <div style={{ fontSize: 12, color: T.muted, marginTop: 14, lineHeight: 1.6, paddingTop: 12, borderTop: `1px solid ${T.border}` }}>
          <b style={{ color: T.subtext, fontWeight: 600 }}>Absorbed</b> DIIs bought more than FIIs sold · <b style={{ color: T.subtext, fontWeight: 600 }}>Partly absorbed</b> DIIs bought less than FIIs sold · <b style={{ color: T.subtext, fontWeight: 600 }}>Risk-off</b> both sold · <b style={{ color: T.subtext, fontWeight: 600 }}>Both buying</b> · <b style={{ color: T.subtext, fontWeight: 600 }}>FII-led</b> FIIs bought, DIIs sold. ▲▼ is the FII net change vs the previous period.
        </div>
      </Card>
    </div>
  );
});

// ═══════════════════════════════════════════════════════════════════════════════
// F&O POSITIONING
// ═══════════════════════════════════════════════════════════════════════════════
const DerivativesTab = memo(function DerivativesTab({ derivMemo, derivativesTabData, derivStatus, retryDeriv, isMobile, T, noData, derivRange, setDerivRange }) {
  if (!derivMemo.rows?.length) {
    if (derivStatus === "error") return <Card T={T}><ErrorState T={T} message="F&O positioning data is temporarily unavailable. The cash-market tabs are unaffected." onRetry={retryDeriv} /></Card>;
    if (derivStatus !== "ready") return <TabSkeleton isMobile={isMobile} />;
    return noData("No F&O data available.");
  }
  const { latest, prev, lsRatio, buildUp, longPctChg, avgLongPct } = derivMemo;
  const { derivSpanYears, filteredRows, derivRangeExceedsData } = derivativesTabData;
  const ratio = parseFloat(lsRatio);
  const longPct = latest.fiiLongPct;
  const buildColor = buildUp === "Long build-up" ? GREEN : buildUp === "Short build-up" ? RED : buildUp === "Short covering" ? BLUE : buildUp === "Long unwinding" ? AMBER : "#64748b";
  const buildHelp = {
    "Long build-up": "Long contracts rose while shorts did not",
    "Short build-up": "Short contracts rose while longs did not",
    "Long unwinding": "Long contracts fell while shorts did not",
    "Short covering": "Short contracts fell while longs did not",
    "Unwinding": "Both long and short contracts fell",
    "Both added": "Both long and short contracts rose",
    "Neutral": "Little change in positions",
  }[buildUp];
  const chartH = isMobile ? 230 : 300;
  const bias = longPct >= 70 ? "Long-heavy" : longPct <= 30 ? "Short-heavy" : longPct >= 50 ? "Leaning long" : "Leaning short";
  const biasColor = longPct >= 50 ? T.pos : T.neg;
  const dl = (a, b) => (ok(a) && ok(b) ? a - b : null);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <section aria-label="F&O snapshot" style={tileGrid(isMobile ? 150 : 190)}>
        <StatTile T={T} small={isMobile} label="FII long share" value={fmtPct1(longPct)} color={biasColor}
          extra={<div style={{ marginTop: 10, height: 6, borderRadius: 99, overflow: "hidden", display: "flex", background: T.surface }} aria-hidden="true">
            <div style={{ width: `${longPct}%`, background: T.pos }} /><div style={{ flex: 1, background: alpha(hexOr(T.neg, RED), 0.85) }} />
          </div>}
          sub={<>{bias} · {longPctChg != null ? <span style={{ color: tone(T, longPctChg) }}>{longPctChg >= 0 ? "+" : MINUS}{Math.abs(longPctChg).toFixed(1)} pts</span> : "—"} on the day</>} />
        <StatTile T={T} small={isMobile} label="Long / short ratio" value={isFinite(ratio) ? `${ratio.toFixed(2)}×` : "—"} color={isFinite(ratio) ? (ratio >= 1 ? T.pos : T.neg) : T.text}
          sub={isFinite(ratio) ? `${fmtCount(latest.fiiFutLong)} long vs ${fmtCount(latest.fiiFutShort)} short` : undefined} />
        <StatTile T={T} small={isMobile} label="FII net · index F&O" value={fmtSigned(latest.fiiNet)} color={tone(T, latest.fiiNet)}
          sub={<>Contracts · <span style={{ color: tone(T, dl(latest.fiiNet, prev.fiiNet)) }}>{fmtSigned(dl(latest.fiiNet, prev.fiiNet))}</span> on the day</>} />
        <StatTile T={T} small={isMobile} label="DII net · index F&O" value={fmtSigned(latest.diiNet)} color={tone(T, latest.diiNet)}
          sub={<>Contracts · <span style={{ color: tone(T, dl(latest.diiNet, prev.diiNet)) }}>{fmtSigned(dl(latest.diiNet, prev.diiNet))}</span> on the day</>} />
        <StatTile T={T} small={isMobile} label="FII futures activity" value={<span style={{ fontFamily: T.fontSans, fontSize: 18, fontWeight: 600 }}>{buildUp}</span>} color={buildColor}
          sub={buildHelp ? `${buildHelp}, vs the previous session` : "vs the previous session"} />
      </section>

      <Card T={T} label="FII long share of index futures">
        <CardHead T={T} isMobile={isMobile} title="FII positioning in index futures"
          sub={<>Long contracts as a share of FII long + short. Average over this range: <b style={{ color: T.text, fontWeight: 600, ...NUM }}>{fmtPct1(avgLongPct(filteredRows))}</b></>}
          right={<Seg label="Date range" options={["1Y", "3Y", "5Y"]} value={derivRange} onChange={setDerivRange} T={T}
            title={derivRangeExceedsData ? `About ${derivSpanYears.toFixed(1)} years of history is available` : undefined} />} />
        <SvgLineChart data={filteredRows} series={LONGPCT_SERIES} height={chartH} fill={true} fmt={fmtPct1} yFmt={(v) => `${v}%`}
          domain={LONGPCT_DOMAIN} refLines={LONGPCT_REFS} T={T} />
        {derivRangeExceedsData && <RangeNote spanYears={derivSpanYears} count={filteredRows.length} T={T} />}
      </Card>

      <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "repeat(2, minmax(0,1fr))", gap: 16 }}>
        <Card T={T} label="FII long vs short contracts">
          <CardHead T={T} isMobile={isMobile} title="FII long vs short" sub="Index futures, open contracts" />
          <SvgLineChart data={filteredRows} series={DERIV_LS_SERIES} height={isMobile ? 220 : 260} fill={false} fmt={fmtCount} T={T} />
        </Card>
        <Card T={T} label="Net position trend">
          <CardHead T={T} isMobile={isMobile} title="Net position, FII vs DII" sub="Long minus short across index futures and options" />
          <SvgLineChart data={filteredRows} series={DERIV_NET_SERIES} height={isMobile ? 220 : 260} fill={true} fmt={fmtSigned} T={T} />
        </Card>
      </div>
    </div>
  );
});

// ═══════════════════════════════════════════════════════════════════════════════
// MAIN COMPONENT
// ═══════════════════════════════════════════════════════════════════════════════
const meanSd = (arr) => {
  if (arr.length < 10) return null;
  const mu = arr.reduce((a, b) => a + b, 0) / arr.length;
  const sd = Math.sqrt(arr.reduce((a, b) => a + (b - mu) ** 2, 0) / (arr.length - 1));
  return sd > 0 ? { mu, sd } : null;
};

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
  const [flowView,      setFlowView]      = useState("20D rolling");
  const [overviewRange, setOverviewRange] = useState("3Y");
  const [derivRange,    setDerivRange]    = useState("1Y");
  const [cashFreq,      setCashFreq]      = useState("Daily");
  const [cashPage,      setCashPage]      = useState(1);
  const forceRef = useRef(false);
  const tabRefs  = useRef([]);

  useEffect(() => { setCashPage(1); }, [cashFreq]);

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
    link.href = "https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600&family=IBM+Plex+Sans:wght@400;500;600;700&display=swap";
    document.head.appendChild(link);
  }, []);

  // ── Cash data: loaded eagerly; range-aware, cache-first ──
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
        if (!covers) setLoading(!cached.data);
        if (force || (!covers && cached.data)) setRefreshing(true);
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
    if (activeTab !== "fno") return;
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
          preferCache: covers,
          onFresh: (d) => { if (!cancelled) setDerivData(d); },
        });
        if (!cancelled) { setDerivData(data); derivLoadedYearsRef.current = Math.max(years, covers ? cached.years : 0); setDerivStatus("ready"); }
      } catch (e) {
        if (!cancelled) { console.warn("[FIIDII] F&O data unavailable.", e); setDerivStatus((s) => (cached.data ? "ready" : "error")); }
      }
    })();
    return () => { cancelled = true; };
  }, [activeTab, derivRange, derivNonce]);

  const warmDeriv = useCallback(() => {
    if (derivLoadedYearsRef.current) return;
    fetchDerivData(RANGE_YEARS[derivRange] || RANGE_YEARS["3Y"]).catch(() => null);
  }, [derivRange]);

  const cashMemo = useMemo(() => {
    if (!cashData.length) return {};
    const n = cashData.length;
    const latest = cashData[n - 1];
    const daily = cashData.map((d) => {
      const f = +d.fii_net || 0, di = +d.dii_net || 0;
      return { date: d.date, label: fmtDateShort(d.date), fiiNet: f, diiNet: di, net: f + di };
    });
    const rolling = cashData.map((d) => ({ date: d.date, label: fmtDateShort(d.date), fiiRoll: +d.fii_net_20d || 0, diiRoll: +d.dii_net_20d || 0 }));
    const fii1 = daily[n - 1].fiiNet, dii1 = daily[n - 1].diiNet;

    // Streak in the direction of the latest FII session
    const streakSign = Math.sign(fii1);
    let streak = 0;
    if (streakSign) for (let i = n - 1; i >= 0; i--) { if (Math.sign(daily[i].fiiNet) === streakSign) streak++; else break; }

    // Size of the latest session vs recent history
    const prior20 = daily.slice(-21, -1), prior60 = daily.slice(-61, -1);
    const avgAbs = (arr, k) => (arr.length >= 10 ? arr.reduce((a, d) => a + Math.abs(d[k]), 0) / arr.length : null);
    const fA = avgAbs(prior20, "fiiNet"), dA = avgAbs(prior20, "diiNet");
    const fS = meanSd(prior60.map((d) => d.fiiNet)), dS = meanSd(prior60.map((d) => d.diiNet));

    // Period windows (dates are ISO strings, so string comparison is safe)
    const ld = new Date(latest.date);
    const y = ld.getFullYear(), mo = ld.getMonth();
    const monthStart = `${y}-${String(mo + 1).padStart(2, "0")}-01`;
    const fyY = mo >= 3 ? y : y - 1;
    const fyStart = `${fyY}-04-01`;
    const yrAgo = new Date(ld); yrAgo.setFullYear(y - 1);
    const yrStart = isoDay(yrAgo);
    const sumFrom = (from) => {
      let f = 0, d = 0;
      for (let i = n - 1; i >= 0 && cashData[i].date >= from; i--) { f += +cashData[i].fii_net || 0; d += +cashData[i].dii_net || 0; }
      return { fii: f, dii: d };
    };
    const mtd = sumFrom(monthStart);
    const covers1y = cashData[0].date <= yrStart;
    const periods = [
      { label: "Latest session", hint: fmtDate(latest.date), fii: fii1, dii: dii1 },
      { label: "Last 5 sessions", fii: +latest.fii_net_5d || 0, dii: +latest.dii_net_5d || 0 },
      { label: "Last 20 sessions", fii: +latest.fii_net_20d || 0, dii: +latest.dii_net_20d || 0 },
      { label: "Month to date", hint: ld.toLocaleDateString("en-IN", { month: "long", year: "numeric" }), ...mtd },
      { label: `FY${String(fyY + 1).slice(2)} to date`, hint: `Since 1 Apr ${fyY}`, ...sumFrom(fyStart) },
      ...(covers1y ? [{ label: "Last 12 months", ...sumFrom(yrStart) }] : []),
    ];

    const monthly = {};
    cashData.forEach((r) => {
      const k = String(r.date).slice(0, 7);
      if (!monthly[k]) monthly[k] = { fii: 0, dii: 0, net: 0 };
      const f = +r.fii_net || 0, d = +r.dii_net || 0;
      monthly[k].fii += f; monthly[k].dii += d; monthly[k].net += f + d;
    });

    return {
      latest, daily, rolling, monthly, periods, mtd,
      sellStreak: streakSign < 0 ? streak : 0, streak, streakSign,
      fii1, dii1,
      fii5: +latest.fii_net_5d || 0, dii5: +latest.dii_net_5d || 0,
      fii20: +latest.fii_net_20d || 0, dii20: +latest.dii_net_20d || 0,
      fii20Prev: n > 5 ? +cashData[n - 6].fii_net_20d || 0 : null,
      fiiTypical: fA ? Math.abs(fii1) / fA : null, diiTypical: dA ? Math.abs(dii1) / dA : null,
      fiiZ: fS ? (fii1 - fS.mu) / fS.sd : null, diiZ: dS ? (dii1 - dS.mu) / dS.sd : null,
    };
  }, [cashData]);

  const derivMemo = useMemo(() => {
    if (!derivData.length) return {};
    const rows = derivData.map((d) => {
      const fl = +d.fii_fut_long || 0, fs = +d.fii_fut_short || 0;
      return {
        label: fmtDateShort(d.date), fullDate: d.date,
        fiiLong: +d.fii_long || 0, fiiShort: +d.fii_short || 0, fiiNet: +d.fii_net || 0,
        diiLong: +d.dii_long || 0, diiShort: +d.dii_short || 0, diiNet: +d.dii_net || 0,
        fiiFutLong: fl, fiiFutShort: fs, fiiLongPct: fl + fs ? (fl / (fl + fs)) * 100 : 0,
      };
    });
    const latest = rows[rows.length - 1] || {}, prev = rows[rows.length - 2] || {};
    const lsRatio = latest.fiiFutShort ? (latest.fiiFutLong / latest.fiiFutShort).toFixed(2) : "—";
    const tol = (a, b) => Math.abs(a - b) <= Math.max(1, Math.abs(b) * 0.002); // treat <0.2% moves as unchanged
    const lUp = latest.fiiFutLong > prev.fiiFutLong && !tol(latest.fiiFutLong, prev.fiiFutLong);
    const lDn = latest.fiiFutLong < prev.fiiFutLong && !tol(latest.fiiFutLong, prev.fiiFutLong);
    const sUp = latest.fiiFutShort > prev.fiiFutShort && !tol(latest.fiiFutShort, prev.fiiFutShort);
    const sDn = latest.fiiFutShort < prev.fiiFutShort && !tol(latest.fiiFutShort, prev.fiiFutShort);
    let buildUp = "Neutral";
    if (lUp && !sUp) buildUp = "Long build-up";
    else if (sUp && !lUp) buildUp = "Short build-up";
    else if (lDn && sDn) buildUp = "Unwinding";
    else if (lUp && sUp) buildUp = "Both added";
    else if (lDn) buildUp = "Long unwinding";
    else if (sDn) buildUp = "Short covering";
    const longPctChg = prev.fiiLongPct != null && rows.length > 1 ? latest.fiiLongPct - prev.fiiLongPct : null;
    const avgLongPct = (arr) => (arr.length ? arr.reduce((a, r) => a + r.fiiLongPct, 0) / arr.length : null);
    return { rows, latest, prev, lsRatio, buildUp, longPctChg, avgLongPct };
  }, [derivData]);

  const overviewTabData = useMemo(() => {
    const isRolling = flowView === "20D rolling", isCum = flowView === "Cumulative";
    const source = (isRolling ? cashMemo.rolling : cashMemo.daily) || [];
    const spanYears = dataYearSpan(source);
    let chartData = filterByRange(source, overviewRange);
    if (isCum) {
      let f = 0, d = 0;
      chartData = chartData.map((r) => { f += r.fiiNet; d += r.diiNet; return { date: r.date, label: r.label, fiiCum: f, diiCum: d }; });
    }
    const yrs = RANGE_YEARS[overviewRange] || null;
    return { spanYears, chartData, rangeExceedsData: yrs != null && yrs > spanYears + 0.05 };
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
      const reg = regimeOf(fiiN, diiN);
      const abs = reg.key === "flat" ? "—" : reg.label;
      return { ...row, fiiN, diiN, chg, abs, label: fmtPeriodLabel(row.endDate || row.date, cashFreq) };
    });
  }, [cashFlowAggRows, cashPageClamped, cashFreq]);

  const derivativesTabData = useMemo(() => {
    const rows = derivMemo.rows || [];
    const derivSpanYears = dataYearSpan(rows);
    const yrs = RANGE_YEARS[derivRange] || null;
    return { derivSpanYears, filteredRows: filterByRange(rows, derivRange), derivRangeExceedsData: yrs != null && yrs > derivSpanYears + 0.05 };
  }, [derivMemo.rows, derivRange]);

  const noData = useCallback((msg) => (
    <Card T={T} style={{ textAlign: "center", color: T.subtext, padding: 48, fontSize: 13 }}>{msg || "No data"}</Card>
  ), [T]);

  const retry = useCallback(() => { setError(null); setLoading(true); forceRef.current = true; setReloadKey((k) => k + 1); }, []);
  const refresh = useCallback(() => {
    if (refreshing) return;
    forceRef.current = true;
    setReloadKey((k) => k + 1);
    if (activeTab === "fno") { derivLoadedYearsRef.current = 0; setDerivNonce((x) => x + 1); }
  }, [refreshing, activeTab]);
  const retryDeriv = useCallback(() => { derivLoadedYearsRef.current = 0; setDerivStatus("loading"); setDerivNonce((x) => x + 1); }, []);

  const padX = isMobile ? 12 : 28;
  const shell = {
    width: "100%", minHeight: "100%", height: "100%", overflowY: "auto", fontFamily: T.fontSans,
    color: T.text, background: T.bg, ...rootVars(T),
  };
  // Same content width and side padding as the other TechEdge / FinEdge pages
  const column = { maxWidth: 1440, margin: "0 auto", paddingLeft: padX, paddingRight: padX };

  if (loading) return (
    <div className="fdm-root" style={shell}><FdmStyle />
      <div style={{ ...column, paddingTop: isMobile ? 16 : 28, display: "flex", flexDirection: "column", gap: 16 }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 16, alignItems: "center", flexWrap: "wrap" }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}><Skel h={12} w={120} r={6} /><Skel h={26} w={isMobile ? 200 : 260} r={8} /></div>
          <Skel h={36} w={isMobile ? "100%" : 340} r={10} />
        </div>
        <TabSkeleton isMobile={isMobile} />
      </div>
    </div>
  );
  if (error) return (
    <div className="fdm-root" style={shell}><FdmStyle /><div style={{ ...column, paddingTop: 32 }}><Card T={T}><ErrorState T={T} message={error} onRetry={retry} /></Card></div></div>
  );

  const latestDate = cashData[cashData.length - 1]?.date;
  const ageDays = latestDate ? (Date.now() - new Date(latestDate).getTime()) / 86400000 : null;
  const stale = ageDays != null && ageDays > 4;

  const onTabKey = (e) => {
    const i = TAB_IDS.indexOf(activeTab);
    let ni = null;
    if (e.key === "ArrowRight") ni = (i + 1) % TABS.length;
    else if (e.key === "ArrowLeft") ni = (i - 1 + TABS.length) % TABS.length;
    else if (e.key === "Home") ni = 0;
    else if (e.key === "End") ni = TABS.length - 1;
    if (ni == null) return;
    e.preventDefault();
    startTransition(() => setActiveTab(TAB_IDS[ni]));
    tabRefs.current[ni]?.focus();
  };

  const tabBar = (
    <div role="tablist" aria-label="FII DII sections" onKeyDown={onTabKey} className="fdm-seg"
      style={{ display: "flex", gap: 2, background: T.surface, border: `1px solid ${T.border}`, borderRadius: 11, padding: 3, width: isMobile ? "100%" : "auto" }}>
      {TABS.map((t, i) => {
        const active = activeTab === t.id;
        return (
          <button key={t.id} ref={(el) => { tabRefs.current[i] = el; }} type="button" role="tab" id={`fdm-tab-${t.id}`}
            aria-selected={active} aria-controls="fdm-panel" tabIndex={active ? 0 : -1}
            onClick={() => startTransition(() => setActiveTab(t.id))}
            onMouseEnter={t.id === "fno" ? warmDeriv : undefined}
            onFocus={t.id === "fno" ? warmDeriv : undefined}
            onTouchStart={t.id === "fno" ? warmDeriv : undefined}
            style={{
              flex: isMobile ? 1 : "0 0 auto", height: 32, padding: isMobile ? "0 8px" : "0 16px", fontSize: 13, fontWeight: active ? 600 : 500,
              border: "none", borderRadius: 8, cursor: "pointer", whiteSpace: "nowrap",
              background: active ? T.tabActiveBg : "transparent", color: active ? T.tabActiveText : T.subtext,
              boxShadow: active ? T.tabActiveShadow : "none", transition: "background .15s, color .15s",
            }}>{isMobile ? t.short : t.label}</button>
        );
      })}
    </div>
  );

  const freshness = (
    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
      <div title={stale ? "The latest session is more than 4 days old — data may be delayed" : "Latest session available"}
        style={{ display: "inline-flex", alignItems: "center", gap: 8, height: 32, padding: "0 12px", borderRadius: 9, border: `1px solid ${T.border}`, fontSize: 12.5, fontWeight: 500, color: T.subtext, ...NUM, whiteSpace: "nowrap" }}>
        <span aria-hidden="true" style={{ width: 6, height: 6, borderRadius: 99, background: stale ? AMBER : GREEN, boxShadow: `0 0 0 3px ${alpha(stale ? AMBER : GREEN, 0.2)}` }} />
        {isMobile ? fmtDateShort(latestDate) : <>As of <span style={{ color: T.text, fontWeight: 600 }}>{fmtDate(latestDate)}</span></>}{stale && !isMobile ? " · may be delayed" : ""}
      </div>
      <button type="button" className="fdm-ghost" onClick={refresh} disabled={refreshing} aria-label="Refresh data" title="Refresh data"
        style={{ width: 32, height: 32, borderRadius: 9, border: `1px solid ${T.border}`, background: "transparent", color: T.subtext, cursor: refreshing ? "default" : "pointer", display: "grid", placeItems: "center", padding: 0 }}>
        <svg className={refreshing ? "fdm-spin" : undefined} width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9M13.5 2.5v3h-3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
    </div>
  );

  return (
    <div className="fdm-root" style={shell}>
      <FdmStyle />
      <header style={{ position: "sticky", top: 0, zIndex: 50, background: T.headerBg, backdropFilter: "saturate(180%) blur(12px)", WebkitBackdropFilter: "saturate(180%) blur(12px)", borderBottom: `1px solid ${T.border}` }}>
        <div style={{ ...column, display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: isMobile ? 10 : 20, paddingTop: isMobile ? 12 : 16, paddingBottom: isMobile ? 12 : 16 }}>
          <div style={{ minWidth: 0, flex: isMobile ? "1 1 auto" : "0 1 auto" }}>
            <Eyebrow T={T} color={T.accent}>Institutional flows</Eyebrow>
            <h1 style={{ fontSize: isMobile ? 19 : 22, fontWeight: 600, color: T.text, margin: "4px 0 0", letterSpacing: "-0.02em", lineHeight: 1.2 }}>FII &amp; DII activity</h1>
          </div>
          {!isMobile && <div style={{ flex: "1 1 auto", display: "flex", justifyContent: "center" }}>{tabBar}</div>}
          {freshness}
          {isMobile && tabBar}
        </div>
      </header>

      <main id="fdm-panel" role="tabpanel" aria-labelledby={`fdm-tab-${activeTab}`} tabIndex={-1}
        style={{ ...column, paddingTop: isMobile ? 16 : 24, paddingBottom: isMobile ? 28 : 40, outline: "none" }}>
        {activeTab === "overview" && (
          <OverviewTab cashMemo={cashMemo} overviewTabData={overviewTabData} isMobile={isMobile} T={T} noData={noData}
            flowView={flowView} setFlowView={setFlowView} overviewRange={overviewRange} setOverviewRange={setOverviewRange} />
        )}
        {activeTab === "cash" && (
          <CashFlowTab cashMemo={cashMemo} cashFlowAggRows={cashFlowAggRows} cashFlowPageRows={cashFlowPageRows}
            cashPageClamped={cashPageClamped} cashPageCount={cashPageCount} setCashPage={setCashPage}
            cashFreq={cashFreq} setCashFreq={setCashFreq} isMobile={isMobile} T={T} noData={noData} />
        )}
        {activeTab === "fno" && (
          <DerivativesTab derivMemo={derivMemo} derivativesTabData={derivativesTabData} derivStatus={derivStatus} retryDeriv={retryDeriv}
            isMobile={isMobile} T={T} noData={noData} derivRange={derivRange} setDerivRange={setDerivRange} />
        )}
        <footer style={{ fontSize: 12, color: T.muted, textAlign: "center", marginTop: 28, lineHeight: 1.6 }}>
          Cash-market flows in ₹ Crore · F&amp;O figures are index futures and options positions, in contracts
        </footer>
      </main>
    </div>
  );
};

export default memo(FiiDiiModuleInner);
