import { useState, useEffect, useMemo, useRef, useContext, useDeferredValue, startTransition } from "react";
import { OpenTickerContext, openTickerFromEvent } from "./StockDashboard";

// ─── SUPABASE ─────────────────────────────────────────────────────────────────
const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;
function sbH() {
  return { "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` };
}

// Fetch with a 20-second timeout — prevents infinite hang if office network
// silently drops requests to the Supabase server.
async function fetchWithTimeout(url, options = {}, timeoutMs = 20000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    return res;
  } catch (e) {
    if (e?.name === "AbortError") throw new Error("Request timed out. Your network may be blocking access to the data server.");
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

// ─── CACHE (7-day localStorage TTL) ──────────────────────────────────────────
const CACHE_KEY    = "ownership_processed_v10";
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

// Temporary, cheap diagnostics — every cache/fetch decision logs a single
// tagged line so the real bottleneck (cache miss? write failing silently?
// slow network fetch?) shows up directly in the console instead of being
// guessed at. Safe to flip to false once load times are confirmed fixed.
const OWNERSHIP_DEBUG = true;
function olog(...args) { if (OWNERSHIP_DEBUG) console.info("[Ownership]", ...args); }

// This used to be a fixed floor of 500 rows, sized for the old RPC path
// which pulled from the full raw shareholding universe. Now that data comes
// straight from company_shareholding_scans_mv (see fetchOwnershipMetricsTable), the real
// row count can legitimately be smaller — and a fixed 500-row floor meant
// cacheRead/cacheWrite silently rejected every fetch below that number,
// so the cache could never populate and *every* page open paid the full
// network + normalization cost. Replaced with a low sanity floor (rejects
// only genuinely empty/broken responses) plus a self-calibrating check
// against the last known-good fetch size (rejects a response that's
// suspiciously smaller than history, e.g. a network hiccup mid-pagination).
const MIN_SANITY_FLOOR = 20;
const LAST_GOOD_COUNT_KEY = "ownership_last_good_count";

function getLastGoodCount() {
  try { return Number(localStorage.getItem(LAST_GOOD_COUNT_KEY)) || 0; } catch { return 0; }
}
function setLastGoodCount(n) {
  try { localStorage.setItem(LAST_GOOD_COUNT_KEY, String(n)); } catch {}
}
function looksCompleteCount(count) {
  if (!Number.isFinite(count) || count < MIN_SANITY_FLOOR) return false;
  const lastGood = getLastGoodCount();
  if (lastGood > 0 && count < lastGood * 0.5) return false;
  return true;
}

function cacheRead() {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) { olog("cacheRead: MISS — nothing in localStorage yet"); return null; }
    const { ts, processed } = JSON.parse(raw);
    const ageMin = (Date.now() - ts) / 60000;
    if (Date.now() - ts > CACHE_TTL_MS) { olog(`cacheRead: MISS — cache expired (${ageMin.toFixed(0)}m old, TTL is ${CACHE_TTL_MS / 60000}m)`); return null; }
    if (!Array.isArray(processed) || !looksCompleteCount(processed.length)) { olog(`cacheRead: MISS — ${processed?.length ?? 0} cached rows failed completeness check (lastGood=${getLastGoodCount()})`); return null; }
    olog(`cacheRead: HIT — ${processed.length} rows, ${ageMin.toFixed(1)}m old`);
    return { processed, ts };
  } catch (err) { olog("cacheRead: MISS — parse error", err?.message); return null; }
}

function cacheWrite(processed) {
  if (!Array.isArray(processed) || !looksCompleteCount(processed.length)) {
    olog(`cacheWrite: SKIPPED — ${processed?.length ?? 0} rows failed completeness check (lastGood=${getLastGoodCount()})`);
    return;
  }
  try {
    const payload = JSON.stringify({ ts: Date.now(), processed });
    localStorage.setItem(CACHE_KEY, payload);
    setLastGoodCount(processed.length);
    olog(`cacheWrite: OK — ${processed.length} rows, ${(payload.length / 1024).toFixed(0)}KB`);
  } catch (err) {
    // Previously a bare `catch {}` — a full/blocked localStorage (private
    // browsing, quota exceeded, etc.) meant the cache silently never
    // persisted, and every visit paid the full fetch cost with no trace of
    // why. Now it's surfaced as a real warning.
    console.warn("[Ownership] cacheWrite: FAILED — localStorage may be full, disabled, or blocked:", err?.message || err);
  }
}

function assertCompleteUniverse(processed, sourceCount) {
  if (Array.isArray(processed) && looksCompleteCount(processed.length)) return;
  if (Number.isFinite(sourceCount) && sourceCount > 0 && processed.length / sourceCount >= 0.12) return;
  const scanned = Array.isArray(processed) ? processed.length : 0;
  const fetched = Number.isFinite(sourceCount) ? ` from ${sourceCount} fetched rows` : "";
  throw new Error(`Ownership scan loaded only ${scanned}${fetched}. Please retry; the data server returned an incomplete response.`);
}

function cacheInvalidate() {
  try { localStorage.removeItem(CACHE_KEY); } catch {}
  if (window.__ownershipInit) {
    window.__ownershipInit.refreshing = true;
    window.__ownershipInit.fetchedAt  = 0;
  }
  _prefetchPromise = null;
}

function initFromCacheIfPossible() {
  if (window.__ownershipInit) return window.__ownershipInit;
  const cached = cacheRead();
  if (!cached) return null;
  const age = Date.now() - cached.ts;
  window.__ownershipInit = {
    processed: cached.processed,
    loading: false,
    refreshing: age > FRESH_MS,
    cacheAge: age,
    fetchedAt: cached.ts,
  };
  return window.__ownershipInit;
}

function isTimeoutLikeError(e) {
  const msg = String(e?.message || "");
  return e?.code === "57014" || /timeout|statement timeout|cancelling statement/i.test(msg);
}

// ─── BACKGROUND PREFETCH ─────────────────────────────────────────────────────
let _prefetchPromise = null;
// Resolves with a small, fast slice of stocks on a genuinely cold start (no
// cache at all). Anything awaiting `_prefetchPromise` can race this instead
// so the tab can paint real data long before the full universe fetch lands.
// Always cleared once the full fetch resolves — it never outlives its use.
let _previewPromise = null;
const FRESH_MS = 5 * 60 * 1000;

export function prefetchOwnershipData() {
  if (window.__ownershipInit && !window.__ownershipInit.loading && !window.__ownershipInit.refreshing) {
    olog("prefetch: already have fresh in-memory data — instant, no work needed");
    return Promise.resolve();
  }

  initFromCacheIfPossible();

  if (window.__ownershipInit && !window.__ownershipInit.loading && !window.__ownershipInit.refreshing) {
    olog("prefetch: localStorage cache satisfied the request — instant, no network needed");
    return Promise.resolve();
  }

  if (_prefetchPromise) { olog("prefetch: a fetch is already in flight — reusing it"); return _prefetchPromise; }

  const isColdStart = !window.__ownershipInit;
  if (!window.__ownershipInit) {
    window.__ownershipInit = { processed: [], loading: true, refreshing: false, cacheAge: null, fetchedAt: null };
  }

  if (isColdStart) {
    _previewPromise = fetchOwnershipPreview()
      .then((previewRows) => {
        // Only apply if the full fetch hasn't already won the race.
        if (previewRows.length && window.__ownershipInit?.loading) {
          window.__ownershipInit = { ...window.__ownershipInit, processed: previewRows, partial: true };
        }
        return previewRows;
      })
      .catch(() => []);
  }

  const fetchStartedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
  olog(isColdStart ? "prefetch: COLD START — no cache, no in-memory data, fetching from network…" : "prefetch: cache stale — refreshing from network in the background…");
  _prefetchPromise = fetchOwnershipUniverse().then((processed) => {
    const elapsedMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - fetchStartedAt;
    olog(`prefetch: network fetch finished in ${elapsedMs.toFixed(0)}ms — ${processed.length} rows`);
    assertCompleteUniverse(processed, processed.length);
    cacheWrite(processed);
    window.__ownershipInit = {
      processed,
      loading: false, refreshing: false, cacheAge: 0,
      fetchedAt: Date.now(),
    };
    _previewPromise = null;
  }).catch((err) => {
    olog("prefetch: network fetch FAILED —", err?.message || err);
    initFromCacheIfPossible();
    _prefetchPromise = null;
    _previewPromise = null;
  });
  return _prefetchPromise;
}

// Kick off loading the moment this module is evaluated — e.g. as soon as a
// lazily-loaded chunk finishes downloading — instead of waiting for the
// Ownership component to actually mount. On a cold tab visit this overlaps
// the network fetch with whatever render work the app is still doing, so by
// the time the component mounts there's a decent chance data (or at least
// the in-flight promise) is already there to grab.
// (The call itself sits at the very end of this file. It used to run here, before
// OWNERSHIP_METRICS_TABLE and the other constants below were initialised, so the
// fast company_shareholding_scans_mv path always threw and every cold load fell
// back to the slow legacy computation.)

// ─── PAGINATED FETCH (genuinely parallel) ─────────────────────────────────────
// Previously this awaited each 250-row page one at a time in a while-loop —
// for a table with a few thousand rows that's several sequential round trips
// (each 100-300ms) stacking up on every non-cached load. Now the first page
// asks Postgres for the exact total row count (via Prefer: count=exact,
// answered in the Content-Range response header), so every remaining page
// can be requested concurrently instead of waiting on the one before it.
async function fetchAllPages(path) {
  const PAGE = 250;
  const CONCURRENCY = 6; // keep parallel requests to a reasonable batch size

  const pageUrl = (offset) => `${SUPABASE_URL}/rest/v1/${path}`;
  const pageHeaders = (offset, withCount) => ({
    ...sbH(),
    Range: `${offset}-${offset + PAGE - 1}`,
    "Range-Unit": "items",
    ...(withCount ? { Prefer: "count=exact" } : {}),
  });

  const first = await fetchWithTimeout(pageUrl(0), { headers: pageHeaders(0, true) });
  if (!first.ok) throw new Error(`HTTP ${first.status} on ${path}`);
  const firstPage = await first.json();
  if (!Array.isArray(firstPage) || firstPage.length === 0) return [];

  const contentRange = first.headers.get("content-range"); // e.g. "0-249/1834"
  const total = contentRange ? Number(contentRange.split("/")[1]) : NaN;

  // Total unknown (header missing/blocked by a proxy) or the first page
  // already covered everything — either way, no more pages to fetch.
  if (!Number.isFinite(total) || total <= firstPage.length) return firstPage;

  const offsets = [];
  for (let offset = PAGE; offset < total; offset += PAGE) offsets.push(offset);

  const rest = [];
  for (let i = 0; i < offsets.length; i += CONCURRENCY) {
    const batch = offsets.slice(i, i + CONCURRENCY);
    const pages = await Promise.all(batch.map(async (offset) => {
      const res = await fetchWithTimeout(pageUrl(offset), { headers: pageHeaders(offset, false) });
      if (!res.ok) throw new Error(`HTTP ${res.status} on ${path} (offset ${offset})`);
      const page = await res.json();
      return Array.isArray(page) ? page : [];
    }));
    for (const page of pages) rest.push(...page);
  }

  return [...firstPage, ...rest];
}

// ─── SHAREHOLDING FETCH WITH FALLBACK ─────────────────────────────────────────
// Source is company_shareholding_raw_mv — long format (one row per
// ticker per period) rather than the old company_shareholding table's nested
// `quarterly` jsonb column. Grouped by ticker here into the same
// { ticker, name, quarterly: [...] } shape processStock() expects, so the
// rest of the legacy pipeline (buildRawData/buildProcessedAsync) is unchanged.
// BUG FIX: The `name` column may not exist in some environments, causing
// HTTP 500 — we try with name first, then fall back to ticker-only (name is
// then enriched from company_financials, same as before).
async function fetchShareholding() {
  const variants = [
    "company_shareholding_raw_mv?select=ticker,name,period_date,period_label,promoter_pct,fii_pct,dii_pct,public_pct&order=ticker.asc,period_date.asc",
    "company_shareholding_raw_mv?select=ticker,period_date,period_label,promoter_pct,fii_pct,dii_pct,public_pct&order=ticker.asc,period_date.asc",
  ];

  let lastError = null;
  for (const path of variants) {
    try {
      const rows = await fetchAllPages(path);
      const byTicker = new Map();
      for (const r of rows) {
        const t = String(r.ticker || "").trim();
        if (!t) continue;
        if (!byTicker.has(t)) byTicker.set(t, { ticker: t, name: r.name || t, quarterly: [] });
        byTicker.get(t).quarterly.push({
          date: r.period_date,
          promoters: r.promoter_pct,
          fiis: r.fii_pct,
          diis: r.dii_pct,
          public: r.public_pct,
        });
      }
      return [...byTicker.values()];
    } catch (err) {
      lastError = err;
      console.warn(`[Ownership] fetchShareholding: ${path} failed (${err?.message}), trying next variant`);
    }
  }

  throw lastError || new Error("Failed to fetch company_shareholding_raw_mv");
}

// company_shareholding_scans_mv is precomputed in Postgres — every column the
// UI needs (latest %, deltas, trends, score, signal, plus the last4/
// all_quarterly history arrays) is already sitting there, so reading it
// directly is a single paginated SELECT with zero client-side computation.
// Column names (own_promoter/own_fii/.../delta_*/  *_trend/combined_flow)
// line up with what normalizeOwnershipRow already reads, so no normalization
// changes were needed to switch sources.
const OWNERSHIP_METRICS_TABLE = "company_shareholding_scans_mv";

// Small, fast slice used only to paint something real on a genuinely cold
// start (empty cache, nothing pre-warmed). Kept low enough that Postgres can
// return it quickly, and short-timeout so a slow response just gets ignored
// rather than delaying anything — the full fetch below is always the source
// of truth and this is purely a "look instant" optimization.
const OWNERSHIP_PREVIEW_LIMIT = 150;
const OWNERSHIP_PREVIEW_TIMEOUT_MS = 6000;

async function fetchOwnershipMetricsTable() {
  const rows = await fetchAllPages(`${OWNERSHIP_METRICS_TABLE}?select=*`);
  const normalized = normalizeOwnershipRows(Array.isArray(rows) ? rows : []);
  return enrichOwnershipNames(normalized);
}

async function fetchOwnershipPreview() {
  const res = await fetchWithTimeout(
    `${SUPABASE_URL}/rest/v1/${OWNERSHIP_METRICS_TABLE}?select=*&limit=${OWNERSHIP_PREVIEW_LIMIT}`,
    { headers: sbH() },
    OWNERSHIP_PREVIEW_TIMEOUT_MS
  );
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ownership preview`);
  const rows = await res.json();
  const normalized = normalizeOwnershipRows(Array.isArray(rows) ? rows : []);
  return enrichOwnershipNames(normalized);
}

// ─── QUARTERLY DETAIL CACHE (per-ticker; memory + localStorage) ─────────────
// Quarterly shareholding only updates once a quarter, so there's no reason
// to hit the network every time a user opens (or reopens) a stock's
// drilldown. Two tiers: an in-memory Map for instant repeat-opens within the
// same tab session, backed by a localStorage store (24h TTL, capped entry
// count) so it also survives a page reload.
const QUARTERLY_CACHE_KEY = "ownership_quarterly_cache_v1";
const QUARTERLY_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const QUARTERLY_CACHE_MAX_ENTRIES = 400; // caps localStorage growth as users browse more stocks

const _quarterlyMemCache = new Map();

function readQuarterlyCacheStore() {
  try {
    const raw = localStorage.getItem(QUARTERLY_CACHE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch { return {}; }
}

function writeQuarterlyCacheStore(store) {
  try { localStorage.setItem(QUARTERLY_CACHE_KEY, JSON.stringify(store)); } catch {}
}

function getCachedQuarterlyDetail(ticker) {
  const mem = _quarterlyMemCache.get(ticker);
  if (mem && Date.now() - mem.ts <= QUARTERLY_CACHE_TTL_MS) return mem.data;

  const entry = readQuarterlyCacheStore()[ticker];
  if (entry && Date.now() - entry.ts <= QUARTERLY_CACHE_TTL_MS) {
    _quarterlyMemCache.set(ticker, entry); // promote to memory for next time
    return entry.data;
  }
  return null;
}

function setCachedQuarterlyDetail(ticker, data) {
  const entry = { data, ts: Date.now() };
  _quarterlyMemCache.set(ticker, entry);

  const store = readQuarterlyCacheStore();
  store[ticker] = entry;
  const keys = Object.keys(store);
  if (keys.length > QUARTERLY_CACHE_MAX_ENTRIES) {
    // Evict oldest entries first so this can't grow without bound.
    keys.sort((a, b) => (store[a]?.ts || 0) - (store[b]?.ts || 0));
    for (let i = 0; i < keys.length - QUARTERLY_CACHE_MAX_ENTRIES; i++) delete store[keys[i]];
  }
  writeQuarterlyCacheStore(store);
}

// ─── ON-DEMAND PER-STOCK DETAIL (drilldown modal only) ───────────────────────
// The bulk universe fetch intentionally excludes full quarterly history (see
// normalizeOwnershipRow / processStock) to keep the list light. When a user
// opens a single stock's drilldown, fetch just that ticker's rows here —
// company_shareholding_raw_mv is long format (one row per period), scoped by
// ticker, so it's fast regardless of how big the universe is.
async function fetchStockQuarterlyDetail(ticker) {
  if (!ticker) return [];
  const cached = getCachedQuarterlyDetail(ticker);
  if (cached) return cached;

  const res = await fetchWithTimeout(
    `${SUPABASE_URL}/rest/v1/company_shareholding_raw_mv?select=period_date,period_label,promoter_pct,fii_pct,dii_pct,public_pct&ticker=eq.${encodeURIComponent(ticker)}&order=period_date.asc`,
    { headers: sbH() },
    10000
  );
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching detail for ${ticker}`);
  const rows = await res.json();
  if (!Array.isArray(rows) || rows.length === 0) return [];
  const q = rows
    .map(r => ({
      period: r.period_date,
      period_label: r.period_label,
      promoter: r.promoter_pct,
      fii: r.fii_pct,
      dii: r.dii_pct,
      public_retail: r.public_pct,
    }))
    .sort((a, b) => dateKey(a.period).localeCompare(dateKey(b.period)));
  const result = q.map(normalizeOwnershipSeriesEntry).filter(Boolean);
  if (result.length) setCachedQuarterlyDetail(ticker, result);
  return result;
}

async function fetchLegacyOwnershipProcessed() {
  const [sh, mp] = await Promise.all([
    fetchShareholding(),
    fetchCompanyFinancialsMapping(),
  ]);
  const sectorMap = buildSectorMap(mp);
  const cfNames = buildCfNameMap(mp);
  const rawData = buildRawData(sh, mp, cfNames);
  const processed = await buildProcessedAsync(rawData, sectorMap);
  assertCompleteUniverse(processed, sh.length);
  return enrichOwnershipNames(processed);
}

async function fetchOwnershipUniverse() {
  try {
    const rows = await fetchOwnershipMetricsTable();
    if (Array.isArray(rows) && rows.length > 0) return rows;
  } catch (err) {
    console.warn("[Ownership] company_shareholding_scans_mv fetch failed, falling back to legacy computation:", err?.message || err);
  }
  return fetchLegacyOwnershipProcessed();
}

async function fetchCompanyFinancialsMapping() {
  const variants = [
    "company_financials?select=nse_code,bse_code,sector,ticker,name",
    "company_financials?select=nse_code,sector,ticker,name",
    "company_financials?select=sector,ticker,name",
  ];

  let lastError = null;
  for (const path of variants) {
    try {
      return await fetchAllPages(path);
    } catch (err) {
      lastError = err;
    }
  }

  console.warn("[Ownership] company_financials mapping unavailable; continuing without sector enrichment.", lastError?.message || lastError);
  return [];
}

// ─── NAME CACHE (ticker → company name; localStorage, 30-day TTL) ───────────
// Company names essentially never change, but company_shareholding_scans_mv's `name`
// column is frequently just the ticker echoed back (see looksLikeMissingName
// below), which means *every* row needs a bhav_copy lookup on a cold fetch.
// Caching resolved names for a month means that lookup only ever happens
// once per ticker, not once per cold load.
const NAME_CACHE_KEY = "ownership_name_cache_v1";
const NAME_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function readNameCache() {
  try {
    const raw = localStorage.getItem(NAME_CACHE_KEY);
    if (!raw) return {};
    const { ts, map } = JSON.parse(raw);
    if (!map || Date.now() - ts > NAME_CACHE_TTL_MS) return {};
    return map;
  } catch { return {}; }
}

function writeNameCache(map) {
  try { localStorage.setItem(NAME_CACHE_KEY, JSON.stringify({ ts: Date.now(), map })); } catch {}
}

// ─── NAME ENRICHMENT (bhav_copy) ─────────────────────────────────────────────
// The ownership RPC's `name` column is unreliable (often null or just the
// ticker echoed back). bhav_copy always has real company names, so for any
// row whose name still looks like a bare ticker after normalization, look it
// up there. Scoped to just the tickers we need (in.() filter) rather than
// pulling the whole bhav_copy table, which has a row per ticker per day.
async function fetchBhavCopyNameMap(tickers) {
  const unique = [...new Set((tickers || []).map((t) => String(t || "").trim()).filter(Boolean))];
  if (unique.length === 0) return {};

  const map = {};
  const CHUNK = 150; // keep the in.() query string well under URL length limits
  for (let i = 0; i < unique.length; i += CHUNK) {
    const chunk = unique.slice(i, i + CHUNK);
    const inList = chunk.map((t) => encodeURIComponent(t)).join(",");
    try {
      const rows = await fetchAllPages(
        `bhav_copy?select=ticker,name&ticker=in.(${inList})&order=date.desc`
      );
      for (const r of rows) {
        const t = String(r.ticker || "").trim();
        if (t && !map[t] && r.name) map[t] = r.name;
      }
    } catch (err) {
      console.warn("[Ownership] bhav_copy name enrichment failed for a chunk, skipping:", err?.message || err);
    }
  }
  return map;
}

// A name is "missing" if it's empty or if normalizeOwnershipRow's fallback
// left it equal to the ticker (see `name: row.name ?? row.ticker` above).
function looksLikeMissingName(row) {
  if (!row) return false;
  const name = String(row.name || "").trim();
  const ticker = String(row.ticker || "").trim();
  return !name || name.toUpperCase() === ticker.toUpperCase();
}

async function enrichOwnershipNames(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return rows;
  const missing = rows.filter(looksLikeMissingName);
  if (missing.length === 0) return rows;

  // Serve as many names as possible from the cache first — only tickers
  // we've genuinely never resolved before hit the network.
  const nameCache = readNameCache();
  const stillMissing = missing.filter((r) => !nameCache[String(r.ticker || "").trim()]);

  let fetchedMap = {};
  if (stillMissing.length > 0) {
    fetchedMap = await fetchBhavCopyNameMap(stillMissing.map((r) => r.ticker)).catch(() => ({}));
    if (fetchedMap && Object.keys(fetchedMap).length > 0) {
      writeNameCache({ ...nameCache, ...fetchedMap });
    }
  }

  const combinedMap = { ...nameCache, ...fetchedMap };
  if (Object.keys(combinedMap).length === 0) return rows;

  return rows.map((r) => {
    const better = combinedMap[String(r.ticker || "").trim()];
    return better ? { ...r, name: better } : r;
  });
}


// ─── HELPERS ──────────────────────────────────────────────────────────────────
const safeNum = (v) => { const n = parseFloat(v); return isNaN(n) ? 0 : n; };
const fmt     = (v, d = 2) => (v >= 0 ? "+" : "") + Number(v).toFixed(d);
const mono    = { fontFamily: "'IBM Plex Mono', monospace" };

function normalizeOwnershipSeriesEntry(entry) {
  if (!entry) return null;
  const period = entry.period ?? entry.period_date ?? entry.date ?? entry.latest_period_date ?? null;
  const label = entry.period_label ?? entry.fy_label ?? entry.label ?? (period ? String(period).slice(0, 10) : "");
  return {
    period: period ? String(period).slice(0, 10) : null,
    period_label: label,
    date: period ? String(period).slice(0, 10) : null,
    promoters: entry.promoters ?? entry.promoter ?? null,
    fiis: entry.fiis ?? entry.fii ?? null,
    diis: entry.diis ?? entry.dii ?? null,
    public: entry.public ?? entry.public_retail ?? null,
  };
}

function normalizeOwnershipRow(row) {
  if (!row) return null;
  const last4Source = Array.isArray(row.last4) ? row.last4 : [];
  // Deliberately NOT keeping full history (`allQuarterly`/`all_quarterly`) on
  // the bulk list objects — for a universe of hundreds/thousands of stocks
  // that's a lot of memory and CPU spent normalizing data that's only ever
  // looked at for the single stock a user opens in the drilldown. The modal
  // fetches its own full history on demand instead (see DrilldownModal).
  const { allQuarterly: _dropAQ, all_quarterly: _dropAQSnake, ...rowRest } = row;
  // Some sources use "_latest" column names (promoter_latest, fii_latest,
  // dii_latest, public_latest) — checked after the older aliases above so any
  // other source shape (RPC/legacy) still takes precedence where present.
  const fiiTrend = safeNum(row.fiiTrend ?? row.fii_trend);
  const diiTrend = safeNum(row.diiTrend ?? row.dii_trend);
  // Some sources have no combined_flow column — derive it from the two
  // trend columns it does have, rather than silently defaulting to 0.
  const hasCombinedCol = row.combinedFlow != null || row.combined_flow != null;
  return {
    ...rowRest,
    ownPromoter: safeNum(row.ownPromoter ?? row.own_promoter ?? row.promoter_pct ?? row.promoter_latest ?? row.promoter),
    ownFii: safeNum(row.ownFii ?? row.own_fii ?? row.fii_pct ?? row.fii_latest ?? row.fii),
    ownDii: safeNum(row.ownDii ?? row.own_dii ?? row.dii_pct ?? row.dii_latest ?? row.dii),
    ownPublic: safeNum(row.ownPublic ?? row.own_public ?? row.public_pct ?? row.public_latest ?? row.public_retail ?? row.public),
    deltaFii: safeNum(row.deltaFii ?? row.delta_fii),
    deltaDii: safeNum(row.deltaDii ?? row.delta_dii),
    deltaPromoter: safeNum(row.deltaPromoter ?? row.delta_promoter),
    deltaPublic: safeNum(row.deltaPublic ?? row.delta_public),
    fiiTrend,
    diiTrend,
    promoterTrend: safeNum(row.promoterTrend ?? row.promoter_trend),
    publicTrend: safeNum(row.publicTrend ?? row.public_trend),
    // Derived, not a source column: since promoter+FII+DII+public always sums
    // to ~100%, a falling public stake is mathematically the same signal as a
    // rising combined promoter+FII+DII stake — this just expresses it as a
    // positive "rising" number so it slots into the same rising/falling
    // card + table logic as every other metric.
    nonPublicTrend: -safeNum(row.publicTrend ?? row.public_trend),
    combinedFlow: hasCombinedCol ? safeNum(row.combinedFlow ?? row.combined_flow) : fiiTrend + diiTrend,
    score: safeNum(row.score),
    accel: row.accel && typeof row.accel === "object"
      ? { fii: safeNum(row.accel.fii), dii: safeNum(row.accel.dii) }
      : { fii: 0, dii: 0 },
    anomalies: Array.isArray(row.anomalies) ? row.anomalies : [],
    last4: last4Source.map(normalizeOwnershipSeriesEntry).filter(Boolean),
    latestDate: row.latestDate ?? row.latest_date ?? row.latest_period_date ?? row.latest_period ?? null,
    inflect: row.inflect ?? null,
    sector: row.sector ?? "",
    name: row.name ?? row.ticker ?? "",
    ticker: row.ticker ?? "",
    signal: row.signal ?? "Noise",
    conviction: row.conviction ?? "Low",
    phase: row.phase ?? "Insufficient Data",
    timing: row.timing ?? "Early",
    dominance: row.dominance ?? "Balanced",
    insight: row.insight ?? row.story ?? null,
  };
}

function normalizeOwnershipRows(rows) {
  return (rows || []).map(normalizeOwnershipRow).filter(Boolean);
}

function dateKey(d) {
  if (!d) return "";
  if (/^\d{4}-\d{2}/.test(d)) return d.slice(0, 7);
  try {
    const mon = ["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"];
    const parts = d.trim().split(/\s+/);
    if (parts.length === 2) {
      const mi = mon.indexOf(parts[0].toLowerCase().slice(0, 3));
      if (mi >= 0) return `${parts[1]}-${String(mi + 1).padStart(2, "0")}`;
    }
  } catch {}
  return d;
}

function parseQuarterStamp(d) {
  const key = dateKey(d);
  const m = key.match(/^(\d{4})-(\d{2})$/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (!year || !month) return null;
  return year * 12 + (month - 1);
}

function getLatestContinuousQuarterly(qs, maxPoints = 4) {
  if (!Array.isArray(qs) || qs.length === 0) return [];
  const streak = [qs[qs.length - 1]];
  let prevStamp = parseQuarterStamp(qs[qs.length - 1]?.date);
  for (let i = qs.length - 2; i >= 0 && streak.length < maxPoints; i--) {
    const current = qs[i];
    const currentStamp = parseQuarterStamp(current?.date);
    if (prevStamp == null || currentStamp == null) break;
    if (prevStamp - currentStamp !== 3) break;
    streak.unshift(current);
    prevStamp = currentStamp;
  }
  return streak;
}

// ─── SCORING & SIGNALS ────────────────────────────────────────────────────────
function classifySignal(tFii, tDii, tProm) {
  if (tFii > 5 && tDii > 5)                             return "Aggressive Accumulation";
  if (tFii > 2 && tDii > 2)                             return "Strong Accumulation";
  if ((tFii > 1 && tDii >= 0) || (tDii > 1 && tFii >= 0)) return "Selective Accumulation";
  if (tProm > 1 && tFii <= 0.5 && tDii <= 0.5)         return "Promoter Led";
  if (tFii < -1 && tDii < -1)                           return "Distribution";
  return "Noise";
}
function detectPhase(qs) {
  if (qs.length < 3) return "Insufficient Data";
  const f = qs.slice(-3).map(q => safeNum(q.fiis));
  const d = qs.slice(-3).map(q => safeNum(q.diis));
  if (f[2] > f[1] && f[1] > f[0] && d[2] > d[1] && d[1] > d[0]) return "Accumulation Phase";
  if (f[2] < f[1] && f[1] < f[0] && d[2] < d[1] && d[1] < d[0]) return "Distribution Phase";
  if (f[2] > f[1] || d[2] > d[1]) return "Early Entry";
  return "Consolidation";
}
function findInflection(qs) {
  for (let i = qs.length - 1; i > 1; i--) {
    if (safeNum(qs[i].fiis) > safeNum(qs[i-1].fiis) && safeNum(qs[i-1].fiis) <= safeNum(qs[i-2]?.fiis || qs[i-1].fiis))
      return qs[i].date;
  }
  return null;
}
function classifyTiming(qs) {
  if (qs.length < 3) return "Early";
  const last2 = qs.slice(-2).map(q => safeNum(q.fiis));
  const prev2 = qs.slice(-4, -2).map(q => safeNum(q.fiis));
  const recentAvg = (last2[0] + last2[1]) / 2;
  const prevAvg   = prev2.length === 2 ? (prev2[0] + prev2[1]) / 2 : prev2[0] || 0;
  const flatThreshold = 0.2;
  if (recentAvg > prevAvg + flatThreshold) return "Recent";
  if (Math.abs(recentAvg - prevAvg) <= flatThreshold) return "Mature";
  return "Early";
}
function calcAcceleration(qs) {
  if (qs.length < 3) return { fii: 0, dii: 0 };
  const n = qs.length;
  const fiiLatestQoQ = safeNum(qs[n-1].fiis) - safeNum(qs[n-2].fiis);
  const fiiPrevQoQ   = safeNum(qs[n-2].fiis) - safeNum(qs[n-3].fiis);
  const diiLatestQoQ = safeNum(qs[n-1].diis) - safeNum(qs[n-2].diis);
  const diiPrevQoQ   = safeNum(qs[n-2].diis) - safeNum(qs[n-3].diis);
  return { fii: fiiLatestQoQ - fiiPrevQoQ, dii: diiLatestQoQ - diiPrevQoQ };
}
function detectAnomalies(qs, dFii, dDii, dProm) {
  const flags = [];
  if (Math.abs(dFii)  > 5) flags.push(dFii  > 0 ? "FII spike +" : "FII dump");
  if (Math.abs(dDii)  > 5) flags.push(dDii  > 0 ? "DII spike +" : "DII dump");
  if (dProm < -3)           flags.push("Promoter exit");
  return flags;
}
function buildOwnershipStory(qs, ownPromoter, ownFii, ownDii, tProm, tFii, tDii) {
  if (qs.length < 2) return null;
  const startDate = qs[0].date;
  const oldFii  = safeNum(qs[0].fiis);
  const oldDii  = safeNum(qs[0].diis);
  const fiiDominant = Math.abs(tFii) > Math.abs(tDii) * 1.4;
  const diiDominant = Math.abs(tDii) > Math.abs(tFii) * 1.4;
  if (tFii > 2 && tDii > 2) return `FII and DII have both accumulated significantly since ${startDate} — FII from ${oldFii.toFixed(1)}% to ${ownFii.toFixed(1)}%, DII from ${oldDii.toFixed(1)}% to ${ownDii.toFixed(1)}%. Dual institutional conviction.`;
  if (fiiDominant && tFii > 1) return `FII stake expanded from ${oldFii.toFixed(1)}% → ${ownFii.toFixed(1)}% since ${startDate} with DII relatively flat — foreign capital driving the ownership shift.`;
  if (diiDominant && tDii > 1) return `DII stake expanded from ${oldDii.toFixed(1)}% → ${ownDii.toFixed(1)}% since ${startDate} with FII relatively flat — domestic conviction trade.`;
  if (tFii < -1 && tDii < -1) return `FII reduced from ${oldFii.toFixed(1)}% → ${ownFii.toFixed(1)}% and DII from ${oldDii.toFixed(1)}% → ${ownDii.toFixed(1)}% since ${startDate} — coordinated institutional exit.`;
  return null;
}

// ─── PROCESS STOCK ────────────────────────────────────────────────────────────
function processStock(row, sectorMap) {
  let q = [];
  try { q = typeof row.quarterly === "string" ? JSON.parse(row.quarterly) : row.quarterly || []; }
  catch { q = []; }
  q = [...q].sort((a, b) => dateKey(a.date).localeCompare(dateKey(b.date)));
  if (q.length < 2) return null;

  const recentQ = getLatestContinuousQuarterly(q, 4);
  if (recentQ.length < 2) return null;

  const last   = recentQ[recentQ.length - 1];
  const prev   = recentQ[recentQ.length - 2];
  const fourth = recentQ[0];

  const ownPromoter = safeNum(last.promoters);
  const ownFii      = safeNum(last.fiis);
  const ownDii      = safeNum(last.diis);
  const ownPublic   = safeNum(last.public);

  const dFii  = ownFii      - safeNum(prev.fiis);
  const dDii  = ownDii      - safeNum(prev.diis);
  const dProm = ownPromoter - safeNum(prev.promoters);
  const dPub  = ownPublic   - safeNum(prev.public);

  const tFii  = ownFii      - safeNum(fourth.fiis);
  const tDii  = ownDii      - safeNum(fourth.diis);
  const tProm = ownPromoter - safeNum(fourth.promoters);
  const tPub  = ownPublic   - safeNum(fourth.public);

  const dataFactor = Math.min(recentQ.length / 4, 1);
  const rawScore   = tFii * 0.4 + tDii * 0.3 + tProm * 0.2 - (tPub > 3 ? 0.1 * tPub : 0);
  const score      = Math.tanh(rawScore) * 10 * dataFactor;
  const signal     = classifySignal(tFii, tDii, tProm);
  const phase      = detectPhase(recentQ);
  const inflect    = findInflection(recentQ);
  const conviction = score > 5 ? "High" : score >= 2 ? "Medium" : "Low";
  const timing     = classifyTiming(recentQ);
  const accel      = calcAcceleration(recentQ);
  const anomalies  = detectAnomalies(recentQ, dFii, dDii, dProm);
  const fiiAbs     = Math.abs(tFii), diiAbs = Math.abs(tDii);
  const dominance  = fiiAbs > diiAbs * 1.4 ? "FII Led" : diiAbs > fiiAbs * 1.4 ? "DII Led" : "Balanced";
  const story      = buildOwnershipStory(recentQ, ownPromoter, ownFii, ownDii, tProm, tFii, tDii);
  const sector     = sectorMap ? (sectorMap[row.ticker] || "") : "";

  let insight = "No meaningful institutional trend in the last 4 quarters";
  if (signal === "Aggressive Accumulation") insight = `FII added ${fmt(tFii)}% and DII added ${fmt(tDii)}% over 4Q — rare dual high-conviction entry`;
  else if (signal === "Strong Accumulation") insight = `FII ${fmt(tFii)}% and DII ${fmt(tDii)}% over 4Q — strong dual institutional conviction`;
  else if (signal === "Selective Accumulation") insight = tFii > tDii ? `FII ${fmt(tFii)}% over 4Q while DII neutral — selective foreign interest` : `DII ${fmt(tDii)}% over 4Q while FII neutral — domestic funds accumulating`;
  else if (signal === "Promoter Led") insight = `Promoter stake ${fmt(tProm)}% over 4Q with institutions flat — insider-driven move`;
  else if (signal === "Distribution") insight = `FII ${fmt(tFii)}% and DII ${fmt(tDii)}% over 4Q — coordinated institutional exit`;

  return {
    ticker: row.ticker, name: row.name,
    ownPromoter, ownFii, ownDii, ownPublic,
    deltaFii: dFii, deltaDii: dDii, deltaPromoter: dProm, deltaPublic: dPub,
    fiiTrend: tFii, diiTrend: tDii, promoterTrend: tProm, publicTrend: tPub,
    nonPublicTrend: -tPub,
    combinedFlow: tFii + tDii,
    score, signal, conviction, phase, inflect, insight,
    timing, accel, dominance, anomalies, story, sector,
    last4: recentQ, latestDate: last.date,
  };
}

// ─── SIGNAL CONFIG ────────────────────────────────────────────────────────────
const SIG = {
  "Aggressive Accumulation": { color: "#059669", bg: "rgba(5,150,105,0.08)",   border: "rgba(5,150,105,0.18)",   label: "Heavy Buying" },
  "Strong Accumulation":     { color: "#059669", bg: "rgba(5,150,105,0.06)",   border: "rgba(5,150,105,0.15)",   label: "Buying" },
  "Selective Accumulation":  { color: "#6b7280", bg: "rgba(107,114,128,0.06)", border: "rgba(107,114,128,0.15)", label: "Mild Buying" },
  "Promoter Led":            { color: "#2563eb", bg: "rgba(37,99,235,0.07)",   border: "rgba(37,99,235,0.18)",   label: "Promoter Buying" },
  "Distribution":            { color: "#dc2626", bg: "rgba(220,38,38,0.06)",   border: "rgba(220,38,38,0.18)",   label: "Selling" },
  "Noise":                   { color: "#94a3b8", bg: "transparent",            border: "rgba(148,163,184,0.14)", label: "No Clear Trend" },
};
const PHASE_CFG = {
  "Accumulation Phase": { color: "#10b981", icon: "↗" },
  "Early Entry":        { color: "#d97706", icon: "→" },
  "Distribution Phase": { color: "#dc2626", icon: "↘" },
  "Consolidation":      { color: "#6b7280", icon: "—" },
  "Insufficient Data":  { color: "#6b7280", icon: "?" },
};

// ─── DATA BUILDERS ────────────────────────────────────────────────────────────
function buildSectorMap(mapping) {
  const sMap = {};
  mapping.forEach(({ nse_code, sector, ticker }) => {
    if (ticker && sector) sMap[String(ticker).trim()] = sector;
    if (nse_code && sector) sMap[String(nse_code).trim()] = sector;
  });
  return sMap;
}
function buildCfNameMap(mapping) {
  const nMap = {};
  mapping.forEach(({ ticker, nse_code, name }) => {
    if (name) {
      if (ticker)   nMap[String(ticker).trim()]   = name;
      if (nse_code) nMap[String(nse_code).trim()] = name;
    }
  });
  return nMap;
}
function buildRawData(shareholding, mapping, cfNames = {}) {
  const bseDups = new Set();
  mapping.forEach(({ nse_code, bse_code }) => {
    if (nse_code && bse_code) bseDups.add(String(bse_code).trim());
  });
  return shareholding
    .filter(r => !bseDups.has(String(r.ticker).trim()))
    .map(r => ({
      ...r,
      name: cfNames[String(r.ticker).trim()] || r.name || r.ticker,
    }));
}
function buildProcessed(rawData, sectorMap) {
  return rawData.map(r => processStock(r, sectorMap)).filter(Boolean);
}
async function buildProcessedAsync(rawData, sectorMap) {
  const CHUNK = 200;
  const results = [];
  for (let i = 0; i < rawData.length; i += CHUNK) {
    const chunk = rawData.slice(i, i + CHUNK).map(r => processStock(r, sectorMap)).filter(Boolean);
    results.push(...chunk);
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  // Deduplicate by normalised company name — safety net for when bse_code is
  // missing from company_financials (fallback fetch path) and BSE/NSE twins
  // both survive buildRawData's bseDups filter.
  const seenNames = new Set();
  return results.filter(s => {
    const key = (s.name || s.ticker).toLowerCase().trim();
    if (seenNames.has(key)) return false;
    seenNames.add(key);
    return true;
  });
}

function getInit() {
  if (window.__ownershipInit) return window.__ownershipInit;
  const cached = cacheRead();
  if (!cached) {
    window.__ownershipInit = { processed: [], loading: true, refreshing: false, cacheAge: null, fetchedAt: null };
    return window.__ownershipInit;
  }
  const age = Date.now() - cached.ts;
  window.__ownershipInit = {
    processed: cached.processed,
    loading:   false,
    refreshing: age > FRESH_MS,
    cacheAge:  age,
    fetchedAt: cached.ts,
  };
  return window.__ownershipInit;
}


// ═════════════════════════════════════════════════════════════════════════════
//  UI — premium redesign (data layer above is unchanged)
// ═════════════════════════════════════════════════════════════════════════════

function isDarkBg(hex) {
  const h = String(hex || "").replace("#", "");
  if (h.length < 6) return false;
  const [r, g, b] = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16));
  return (0.299 * r + 0.587 * g + 0.114 * b) < 128;
}

function makeTokens(T) {
  const dark = isDarkBg(T?.bg);
  return {
    dark,
    bg: T?.bg || (dark ? "#060d1a" : "#f2f2f0"),
    card: T?.card || T?.surface || (dark ? "#0f1a2b" : "#ffffff"),
    border: T?.border || (dark ? "#1e293b" : "#e3e1da"),
    borderStrong: T?.borderStrong || (dark ? "#2d3f55" : "#c7c3b6"),
    text: T?.text || (dark ? "#e2eaf4" : "#12161f"),
    sub: T?.subtext || (dark ? "#9aa8bf" : "#5c6270"),
    muted: T?.muted || (dark ? "#7d93ab" : "#6b6d66"),
    accent: dark ? "#7aa2f7" : (T?.accent || "#1e3a63"),
    accentInk: dark ? "#0b1120" : "#ffffff",
    pos: T?.posText || T?.pos || (dark ? "#34d399" : "#0d7a5f"),
    neg: T?.negText || T?.neg || (dark ? "#fb7185" : "#b0273e"),
    amber: T?.amber || (dark ? "#f59e0b" : "#b4650a"),
    mono: "'IBM Plex Mono', ui-monospace, monospace",
    sans: "'IBM Plex Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  };
}

// Holder groups. `series` reads a value out of one quarterly entry for sparklines / charts.
const GROUPS = {
  fii: {
    id: "fii", key: "fiiTrend", qoq: "deltaFii", own: "ownFii", hue: 214,
    title: "Foreign funds", short: "FII", sub: "Overseas institutional investors",
    desc: "Stocks ranked by the change in foreign institutional holding over the last four quarters.",
    series: q => safeNum(q.fiis),
  },
  dii: {
    id: "dii", key: "diiTrend", qoq: "deltaDii", own: "ownDii", hue: 266,
    title: "Domestic funds", short: "DII", sub: "Indian mutual funds & insurers",
    desc: "Stocks ranked by the change in domestic institutional holding over the last four quarters.",
    series: q => safeNum(q.diis),
  },
  both: {
    id: "both", key: "combinedFlow", qoq: null, own: null, hue: 158,
    title: "All institutions", short: "FII + DII", sub: "Foreign and domestic funds together",
    desc: "Stocks ranked by the combined change in FII and DII holding over the last four quarters.",
    series: q => safeNum(q.fiis) + safeNum(q.diis),
  },
  promoter: {
    id: "promoter", key: "promoterTrend", qoq: "deltaPromoter", own: "ownPromoter", hue: 36,
    title: "Promoters", short: "Promoter", sub: "Founders & insiders",
    desc: "Stocks ranked by the change in promoter holding over the last four quarters — insiders buying or selling their own company.",
    series: q => safeNum(q.promoters),
  },
  nonPublic: {
    id: "nonPublic", key: "nonPublicTrend", qoq: null, own: null, hue: 350,
    title: "Public stake shrinking", short: "Non-public", sub: "Promoter + FII + DII rising",
    desc: "Stocks where the retail/public float shrank the most — the combined promoter + institutional stake grew.",
    series: q => 100 - safeNum(q.public),
  },
};
const GROUP_ORDER = ["fii", "dii", "both", "promoter", "nonPublic"];

const SIGNAL_STYLE = {
  "Aggressive Accumulation": "pos", "Strong Accumulation": "pos", "Selective Accumulation": "sub",
  "Promoter Led": "acc", "Distribution": "neg", "Noise": "mut",
};
const SIGNAL_FILTERS = [
  { id: "all", label: "All signals" },
  { id: "Aggressive Accumulation", label: "Heavy buying" },
  { id: "Strong Accumulation", label: "Buying" },
  { id: "Selective Accumulation", label: "Mild buying" },
  { id: "Promoter Led", label: "Promoter buying" },
  { id: "Distribution", label: "Selling" },
];

const groupColor = (tk, g, a = 1) => `hsla(${GROUPS[g]?.hue ?? 214}, ${tk.dark ? 70 : 58}%, ${tk.dark ? 66 : 42}%, ${a})`;
const pctStr = (v, d = 2) => (v > 0 ? "+" : "") + Number(v || 0).toFixed(d);
const fmtQuarter = d => {
  if (!d) return "";
  const s = String(d).slice(0, 10);
  const m = /^(\d{4})-(\d{2})/.exec(s);
  if (!m) return s;
  return ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(m[2]) - 1] + " " + m[1];
};
const titleCase = s => {
  const t = String(s || "").trim();
  if (!t || /[a-z]/.test(t)) return t;
  return t.toLowerCase().replace(/(^|[\s(/&.-])([a-z])/g, (_, p, c) => p + c.toUpperCase());
};

function OwnStyles({ tk }) {
  const css = `
.os{--bg:${tk.bg};--card:${tk.card};--bd:${tk.border};--bd2:${tk.borderStrong};--tx:${tk.text};--sub:${tk.sub};--mut:${tk.muted};
  --ac:${tk.accent};--acInk:${tk.accentInk};--pos:${tk.pos};--neg:${tk.neg};--amber:${tk.amber};
  --acFill:${tk.dark ? "rgba(122,162,247,.12)" : "rgba(30,58,99,.07)"};--hover:${tk.dark ? "rgba(255,255,255,.035)" : "rgba(18,22,31,.028)"};
  --line:${tk.dark ? "rgba(255,255,255,.06)" : "rgba(18,22,31,.07)"};--head:${tk.dark ? "#0d1828" : "#fafaf8"};
  --shadow:${tk.dark ? "0 1px 0 rgba(255,255,255,.03), 0 18px 40px rgba(0,0,0,.28)" : "0 1px 0 rgba(18,22,31,.02), 0 14px 36px rgba(18,22,31,.06)"};
  font-family:${tk.sans};color:var(--tx);background:var(--bg);width:100%;height:100%;overflow:auto;-webkit-font-smoothing:antialiased}
.os *{box-sizing:border-box}
.os-wrap{max-width:1360px;margin:0 auto;padding:26px 28px 56px}
.os-mono{font-family:${tk.mono};font-variant-numeric:tabular-nums}
.os-eyebrow{font:600 10.5px/1 ${tk.mono};letter-spacing:.16em;text-transform:uppercase;color:var(--ac)}
.os-h1{font-size:30px;font-weight:600;letter-spacing:-.035em;line-height:1.1;margin:10px 0 8px}
.os-lede{font-size:13.5px;line-height:1.65;color:var(--sub);max-width:620px;margin:0}
.os-card{background:var(--card);border:1px solid var(--bd);border-radius:18px;box-shadow:var(--shadow)}
.os-btn{display:inline-flex;align-items:center;gap:7px;height:36px;padding:0 14px;border-radius:10px;border:1px solid var(--bd);background:var(--card);color:var(--tx);
  font:500 12.5px ${tk.sans};cursor:pointer;transition:border-color .15s,background .15s;white-space:nowrap}
.os-btn:hover{border-color:var(--bd2);background:var(--hover)}
.os-btn:disabled{opacity:.5;cursor:default}
.os-btn.ghost{border-color:transparent;background:transparent;color:var(--sub)}
.os-btn.ghost:hover{background:var(--hover);color:var(--tx)}
.os-seg{display:inline-flex;padding:3px;border-radius:11px;background:${tk.dark ? "rgba(255,255,255,.04)" : "rgba(18,22,31,.045)"};gap:2px;max-width:100%;overflow-x:auto;scrollbar-width:none}
.os-seg button{height:30px;padding:0 13px;border-radius:8px;border:0;background:transparent;color:var(--sub);font:500 12.5px ${tk.sans};cursor:pointer;white-space:nowrap}
.os-seg button[aria-pressed=true]{background:var(--card);color:var(--tx);box-shadow:0 1px 2px rgba(0,0,0,.08),0 0 0 1px var(--bd);font-weight:600}
.os-chip{display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 12px;border-radius:999px;border:1px solid var(--bd);background:var(--card);
  color:var(--sub);font:500 12px ${tk.sans};cursor:pointer;white-space:nowrap;transition:.15s}
.os-chip:hover{border-color:var(--bd2);color:var(--tx)}
.os-chip[aria-pressed=true]{background:var(--tx);border-color:var(--tx);color:var(--bg)}
.os-input{height:36px;border-radius:10px;border:1px solid var(--bd);background:${tk.dark ? "rgba(255,255,255,.03)" : "#fff"};color:var(--tx);
  padding:0 12px 0 34px;font:500 13px ${tk.sans};outline:none;transition:border-color .15s,box-shadow .15s;width:100%}
.os-input:focus{border-color:var(--ac);box-shadow:0 0 0 3px var(--acFill)}
.os-select{appearance:none;-webkit-appearance:none;height:36px;border-radius:10px;border:1px solid var(--bd);background:${tk.dark ? "rgba(255,255,255,.03)" : "#fff"};
  color:var(--tx);padding:0 28px 0 12px;font:500 12.5px ${tk.sans};outline:none;cursor:pointer;max-width:220px;
  background-image:linear-gradient(45deg,transparent 50%,var(--mut) 50%),linear-gradient(135deg,var(--mut) 50%,transparent 50%);
  background-position:calc(100% - 14px) 16px,calc(100% - 10px) 16px;background-size:4px 4px;background-repeat:no-repeat}
.os-tiles{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}
.os-tile{padding:14px 16px;border-radius:14px;border:1px solid var(--bd);background:${tk.dark ? "rgba(255,255,255,.02)" : "rgba(255,255,255,.7)"}}
.os-k{font:500 10.5px ${tk.mono};letter-spacing:.12em;text-transform:uppercase;color:var(--mut)}
.os-v{font:600 22px/1.15 ${tk.mono};letter-spacing:-.02em;margin-top:8px}
.os-s{font-size:11.5px;color:var(--sub);margin-top:3px}
.os-groups{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:14px}
.os-g{position:relative;padding:20px;cursor:pointer;text-align:left;font:inherit;color:inherit;overflow:hidden;transition:transform .18s,border-color .18s;display:flex;flex-direction:column;gap:14px;min-height:252px}
.os-g:hover{transform:translateY(-2px);border-color:var(--bd2)}
.os-g:focus-visible{outline:2px solid var(--ac);outline-offset:2px}
.os-tbl-wrap{overflow:auto;max-height:calc(100vh - 260px);border-top:1px solid var(--bd)}
.os-tbl{width:100%;border-collapse:separate;border-spacing:0;font-size:13px}
.os-tbl th{position:sticky;top:0;z-index:3;background:var(--head);text-align:right;padding:11px 14px;font:600 10.5px ${tk.mono};letter-spacing:.08em;
  text-transform:uppercase;color:var(--mut);border-bottom:1px solid var(--bd);white-space:nowrap;user-select:none}
.os-tbl th.sort{cursor:pointer}.os-tbl th.sort:hover{color:var(--tx)}.os-tbl th.on{color:var(--ac)}
.os-tbl th.l,.os-tbl td.l{text-align:left}
.os-tbl th.stick,.os-tbl td.stick{position:sticky;left:0;z-index:2}.os-tbl th.stick{z-index:4}
.os-tbl td{padding:12px 14px;border-bottom:1px solid var(--line);text-align:right;white-space:nowrap;font-family:${tk.mono};font-variant-numeric:tabular-nums;background:var(--card)}
.os-tbl tr.row{cursor:pointer}
.os-tbl tr.row:hover td{background:${tk.dark ? "#152238" : "#f7f7f4"}}
.os-tbl td.on{background:${tk.dark ? "#112036" : "#f7f9fc"}}
.os-tbl tr.row:hover td.on{background:${tk.dark ? "#162843" : "#f0f4fa"}}
.os-pg{min-width:32px;height:32px;padding:0 9px;border-radius:9px;border:1px solid transparent;background:transparent;color:var(--sub);font:500 12.5px ${tk.mono};cursor:pointer}
.os-pg:hover:not(:disabled){background:var(--hover);color:var(--tx)}
.os-pg[aria-current=page]{border-color:var(--bd);background:var(--card);color:var(--tx);font-weight:600}
.os-pg:disabled{opacity:.35;cursor:default}
.os-badge{display:inline-flex;align-items:center;gap:6px;height:22px;padding:0 8px;border-radius:6px;font:600 11px ${tk.sans};white-space:nowrap}
.os-skel{border-radius:8px;background:linear-gradient(90deg,var(--line) 25%,${tk.dark ? "rgba(255,255,255,.09)" : "rgba(18,22,31,.1)"} 50%,var(--line) 75%);background-size:200% 100%;animation:os-sh 1.3s infinite}
@keyframes os-sh{0%{background-position:200% 0}100%{background-position:-200% 0}}
.os-fade{animation:os-in .26s ease both}
@keyframes os-in{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}
.os-modal-bg{position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;padding:24px;
  background:${tk.dark ? "rgba(2,6,23,.72)" : "rgba(15,23,42,.42)"};backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);animation:os-in .18s ease both}
.os-modal{width:min(920px,100%);max-height:90vh;display:flex;flex-direction:column;overflow:hidden;border-radius:20px;background:var(--card);border:1px solid var(--bd);
  box-shadow:0 40px 100px rgba(0,0,0,${tk.dark ? .55 : .22})}
.os-qt{width:100%;border-collapse:separate;border-spacing:0;font-size:12.5px}
.os-qt th{position:sticky;top:0;background:var(--head);padding:9px 14px;text-align:right;font:600 10px ${tk.mono};letter-spacing:.08em;text-transform:uppercase;color:var(--mut);border-bottom:1px solid var(--bd);white-space:nowrap}
.os-qt td{padding:10px 14px;text-align:right;border-bottom:1px solid var(--line);font-family:${tk.mono};font-variant-numeric:tabular-nums;white-space:nowrap}
.os-qt th:first-child,.os-qt td:first-child{text-align:left}
@media (max-width:760px){
  .os-wrap{padding:16px 14px 40px}.os-h1{font-size:23px}.os-tiles{grid-template-columns:repeat(2,minmax(0,1fr))}
  .os-groups{grid-template-columns:1fr}.os-g{min-height:0}
  .os-modal-bg{padding:0;align-items:flex-end}.os-modal{border-radius:20px 20px 0 0;max-height:92dvh}
}`;
  return <style>{css}</style>;
}

const OIcon = {
  back: <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M10 3 5 8l5 5" /></svg>,
  search: <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><circle cx="7" cy="7" r="4.5" /><path d="m10.5 10.5 3 3" /></svg>,
  refresh: <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M13 3v3.5H9.5" /><path d="M13 6.5A5 5 0 1 0 13.5 10" /></svg>,
  x: <svg width="13" height="13" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="M3 3l6 6M9 3 3 9" /></svg>,
  arrow: <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M3 8h10M9 4l4 4-4 4" /></svg>,
  download: <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M8 2.5v8M4.5 7 8 10.5 11.5 7M3 13h10" /></svg>,
};

function SignalTag({ signal, tk }) {
  const kind = SIGNAL_STYLE[signal] || "mut";
  const c = { pos: tk.pos, neg: tk.neg, acc: tk.accent, sub: tk.sub, mut: tk.muted }[kind];
  const label = (SIG[signal] || SIG["Noise"]).label;
  return (
    <span className="os-badge" style={{ color: c, background: kind === "mut" ? "transparent" : `color-mix(in srgb, ${c} 11%, transparent)`, border: kind === "mut" ? "1px solid var(--bd)" : "1px solid transparent" }}>
      {kind !== "mut" && <span style={{ width: 6, height: 6, borderRadius: 3, background: c }} />}{label}
    </span>
  );
}

function Spark({ values, tk, w = 84, h = 26 }) {
  const v = (values || []).filter(x => Number.isFinite(x));
  if (v.length < 2) return <span style={{ color: "var(--mut)", opacity: .5 }}>–</span>;
  const lo = Math.min(...v), hi = Math.max(...v);
  const span = hi - lo || 1;
  const pts = v.map((x, i) => [i / (v.length - 1) * (w - 4) + 2, h - 3 - (x - lo) / span * (h - 6)]);
  const up = v[v.length - 1] >= v[0];
  const c = Math.abs(v[v.length - 1] - v[0]) < 0.005 ? tk.muted : up ? tk.pos : tk.neg;
  const d = pts.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ");
  const area = `${d} L${pts[pts.length - 1][0].toFixed(1)},${h} L${pts[0][0].toFixed(1)},${h} Z`;
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ display: "block", marginLeft: "auto" }} aria-hidden="true">
      <path d={area} fill={c} opacity=".1" />
      <path d={d} fill="none" stroke={c} strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={pts[pts.length - 1][0]} cy={pts[pts.length - 1][1]} r="2.2" fill={c} />
    </svg>
  );
}

function ChangeBar({ v, max, tk }) {
  const n = Number(v) || 0;
  const w = max > 0 ? Math.min(1, Math.abs(n) / max) : 0;
  const c = n > 0 ? tk.pos : n < 0 ? tk.neg : tk.muted;
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 10, justifyContent: "flex-end" }}>
      <span style={{ width: 64, height: 5, borderRadius: 3, background: "var(--line)", position: "relative", overflow: "hidden", display: "inline-block" }}>
        <span style={{ position: "absolute", top: 0, bottom: 0, [n >= 0 ? "left" : "right"]: 0, width: `${Math.max(w * 100, n ? 4 : 0)}%`, background: c, borderRadius: 3 }} />
      </span>
      <span style={{ minWidth: 62, fontWeight: 600, color: c }}>{pctStr(n)}%</span>
    </span>
  );
}

// ─── Drilldown ────────────────────────────────────────────────────────────────
function OwnershipChart({ qs, tk, narrow }) {
  const W = narrow ? 340 : 820, H = 220, padL = 34, padR = 22, padT = 14, padB = 26;
  const series = [
    { k: "promoters", label: "Promoter", c: `hsla(36,${tk.dark ? 80 : 70}%,${tk.dark ? 62 : 44}%,1)` },
    { k: "fiis", label: "FII", c: `hsla(214,${tk.dark ? 80 : 62}%,${tk.dark ? 66 : 46}%,1)` },
    { k: "diis", label: "DII", c: `hsla(266,${tk.dark ? 70 : 52}%,${tk.dark ? 70 : 50}%,1)` },
    { k: "public", label: "Public", c: tk.muted },
  ];
  if (qs.length < 2) return <div style={{ padding: 24, fontSize: 13, color: "var(--sub)" }}>Not enough filings to chart yet.</div>;
  const all = qs.flatMap(q => series.map(s => safeNum(q[s.k])));
  const hi = Math.min(100, Math.ceil((Math.max(...all) + 2) / 20) * 20);
  const lo = 0;
  const x = i => padL + i / (qs.length - 1) * (W - padL - padR);
  const y = v => padT + (1 - (v - lo) / (hi - lo)) * (H - padT - padB);
  const ticks = [0, hi / 4, hi / 2, (3 * hi) / 4, hi];
  const every = Math.max(1, Math.ceil(qs.length / (narrow ? 4 : 8)));
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ display: "block" }} role="img" aria-label="Shareholding over time">
        {ticks.map(t => (
          <g key={t}>
            <line x1={padL} x2={W - padR} y1={y(t)} y2={y(t)} stroke="var(--line)" />
            <text x={padL - 6} y={y(t) + 3} textAnchor="end" fontSize="9.5" fill="var(--mut)" fontFamily={tk.mono}>{Math.round(t)}%</text>
          </g>
        ))}
        {qs.map((q, i) => (i % every === 0 || i === qs.length - 1) && (
          <text key={i} x={x(i)} y={H - 8} textAnchor={i === qs.length - 1 ? "end" : i === 0 ? "start" : "middle"} fontSize="9.5" fill="var(--mut)" fontFamily={tk.mono}>{fmtQuarter(q.date || q.period)}</text>
        ))}
        {series.map(s => {
          const d = qs.map((q, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(safeNum(q[s.k])).toFixed(1)}`).join(" ");
          return (
            <g key={s.k}>
              <path d={d} fill="none" stroke={s.c} strokeWidth={s.k === "public" ? 1.4 : 2} strokeDasharray={s.k === "public" ? "4 3" : undefined} strokeLinejoin="round" />
              <circle cx={x(qs.length - 1)} cy={y(safeNum(qs[qs.length - 1][s.k]))} r="3" fill={s.c} />
            </g>
          );
        })}
      </svg>
      <div style={{ display: "flex", gap: 16, flexWrap: "wrap", padding: "6px 0 0 34px" }}>
        {series.map(s => (
          <span key={s.k} style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 11.5, color: "var(--sub)" }}>
            <span style={{ width: 14, height: 2, background: s.c, borderRadius: 1 }} />{s.label}
          </span>
        ))}
      </div>
    </div>
  );
}

function Drilldown({ stock, tk, onClose, narrow, openTicker }) {
  const [detail, setDetail] = useState(null);
  const [loadingDetail, setLoadingDetail] = useState(true);
  useEffect(() => {
    let off = false;
    setLoadingDetail(true);
    fetchStockQuarterlyDetail(stock.ticker)
      .then(q => { if (!off && q.length) setDetail(q); })
      .catch(() => { })
      .finally(() => { if (!off) setLoadingDetail(false); });
    return () => { off = true; };
  }, [stock.ticker]);
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const k = e => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", k);
    return () => { document.body.style.overflow = prev; window.removeEventListener("keydown", k); };
  }, [onClose]);

  const qs = (detail && detail.length ? detail : stock.last4 || []).filter(Boolean);
  const first = qs[0], last = qs[qs.length - 1];
  const kpis = [
    ["Promoter", "promoters", stock.ownPromoter, stock.promoterTrend, stock.deltaPromoter],
    ["FII", "fiis", stock.ownFii, stock.fiiTrend, stock.deltaFii],
    ["DII", "diis", stock.ownDii, stock.diiTrend, stock.deltaDii],
    ["Public", "public", stock.ownPublic, stock.publicTrend, stock.deltaPublic],
  ];
  const phaseC = { "Accumulation Phase": tk.pos, "Early Entry": tk.amber, "Distribution Phase": tk.neg }[stock.phase] || tk.muted;
  const rows = [...qs].reverse();

  return (
    <div className="os-modal-bg" onClick={e => e.target === e.currentTarget && onClose()} role="dialog" aria-modal="true" aria-label={`${stock.name || stock.ticker} shareholding`}>
      <div className="os-modal os-fade">
        <div style={{ padding: narrow ? "16px 16px 14px" : "22px 26px 18px", borderBottom: "1px solid var(--bd)", display: "flex", gap: 14, alignItems: "flex-start" }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <span style={{ font: `600 ${narrow ? 18 : 22}px ${tk.sans}`, letterSpacing: "-.025em" }}>{titleCase(stock.name) || stock.ticker}</span>
              <SignalTag signal={stock.signal} tk={tk} />
            </div>
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginTop: 6, fontSize: 12.5, color: "var(--sub)" }}>
              <span style={{ font: `600 12px ${tk.mono}`, color: "var(--tx)" }}>{stock.ticker}</span>
              {stock.sector && <span>· {stock.sector}</span>}
              <span>·</span>
              <span style={{ color: phaseC, fontWeight: 600 }}>{stock.phase}</span>
              {last && <span style={{ font: `500 11.5px ${tk.mono}`, color: "var(--mut)" }}>· latest filing {fmtQuarter(last.date || last.period)}</span>}
            </div>
          </div>
          {openTicker && <button className="os-btn" onClick={e => openTickerFromEvent(e, stock.ticker, openTicker)}>Open stock {OIcon.arrow}</button>}
          <button className="os-btn ghost" onClick={onClose} aria-label="Close" style={{ width: 36, padding: 0, justifyContent: "center" }}>{OIcon.x}</button>
        </div>

        <div style={{ overflow: "auto", padding: narrow ? 16 : "20px 26px 26px", display: "grid", gap: 18 }}>
          {(stock.insight || stock.story) && (
            <div style={{ padding: "12px 14px", borderRadius: 12, background: "var(--acFill)", fontSize: 13, lineHeight: 1.6, color: "var(--tx)" }}>
              {stock.story || stock.insight}
            </div>
          )}

          <div className="os-tiles">
            {kpis.map(([label, , own, trend, qoq]) => (
              <div key={label} className="os-tile">
                <div className="os-k">{label}</div>
                <div className="os-v">{Number(own || 0).toFixed(2)}%</div>
                <div style={{ display: "flex", gap: 10, marginTop: 6, font: `500 11.5px ${tk.mono}` }}>
                  <span style={{ color: trend > 0 ? "var(--pos)" : trend < 0 ? "var(--neg)" : "var(--mut)" }}>{pctStr(trend)} <span style={{ color: "var(--mut)" }}>4Q</span></span>
                  <span style={{ color: qoq > 0 ? "var(--pos)" : qoq < 0 ? "var(--neg)" : "var(--mut)" }}>{pctStr(qoq)} <span style={{ color: "var(--mut)" }}>QoQ</span></span>
                </div>
              </div>
            ))}
          </div>

          <div className="os-card" style={{ padding: "16px 16px 12px", boxShadow: "none" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 8, gap: 10 }}>
              <span style={{ fontWeight: 600, fontSize: 14 }}>Shareholding over time</span>
              <span style={{ font: `500 11px ${tk.mono}`, color: "var(--mut)" }}>
                {loadingDetail && !detail ? "loading full history…" : `${qs.length} filings${first ? ` · since ${fmtQuarter(first.date || first.period)}` : ""}`}
              </span>
            </div>
            <OwnershipChart qs={qs} tk={tk} narrow={narrow} />
          </div>

          <div className="os-card" style={{ overflow: "hidden", boxShadow: "none" }}>
            <div style={{ padding: "12px 16px", borderBottom: "1px solid var(--bd)", display: "flex", justifyContent: "space-between", gap: 10 }}>
              <span style={{ fontWeight: 600, fontSize: 14 }}>Quarterly filings</span>
              <span style={{ font: `500 11px ${tk.mono}`, color: "var(--mut)" }}>latest first · change vs previous filing</span>
            </div>
            <div style={{ overflow: "auto", maxHeight: 360 }}>
              <table className="os-qt">
                <thead><tr><th>Quarter</th><th>Promoter</th><th>FII</th><th>DII</th><th>Public</th></tr></thead>
                <tbody>
                  {rows.map((q, i) => {
                    const prev = rows[i + 1];
                    return (
                      <tr key={(q.date || q.period || "") + i}>
                        <td style={{ fontWeight: 600 }}>{fmtQuarter(q.date || q.period)}</td>
                        {["promoters", "fiis", "diis", "public"].map(k => {
                          const v = safeNum(q[k]);
                          const d = prev ? v - safeNum(prev[k]) : null;
                          return (
                            <td key={k}>
                              {v.toFixed(2)}%
                              {d != null && Math.abs(d) >= 0.005 && <span style={{ marginLeft: 8, fontSize: 11, color: d > 0 ? "var(--pos)" : "var(--neg)" }}>{pctStr(d)}</span>}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── Loading skeleton ─────────────────────────────────────────────────────────
function OwnSkeleton({ tk }) {
  return (
    <div className="os"><OwnStyles tk={tk} />
      <div className="os-wrap">
        <div className="os-skel" style={{ width: 160, height: 11, marginBottom: 14 }} />
        <div className="os-skel" style={{ width: 340, height: 28, marginBottom: 12 }} />
        <div className="os-skel" style={{ width: 460, height: 14, marginBottom: 28 }} />
        <div className="os-tiles" style={{ marginBottom: 24 }}>{[0, 1, 2, 3].map(i => <div key={i} className="os-tile"><div className="os-skel" style={{ height: 50 }} /></div>)}</div>
        <div className="os-groups">{[0, 1, 2].map(i => <div key={i} className="os-card" style={{ padding: 20, height: 252 }}><div className="os-skel" style={{ height: "100%" }} /></div>)}</div>
      </div>
    </div>
  );
}

// ─── MAIN ─────────────────────────────────────────────────────────────────────
export default function OwnershipScansModule({ T }) {
  const tk = useMemo(() => makeTokens(T), [T]);
  const openTicker = useContext(OpenTickerContext);
  const getNarrow = () => (typeof window !== "undefined" ? window.innerWidth <= 760 : false);
  const init = getInit();

  const [processed, setProcessed] = useState(() => init.processed);
  const [loading, setLoading] = useState(() => init.loading);
  const [refreshing, setRefreshing] = useState(() => init.refreshing);
  const [error, setError] = useState(null);
  const [selected, setSelected] = useState(null);
  const [narrow, setNarrow] = useState(getNarrow);

  const [view, setView] = useState("home");   // home | table
  const [groupId, setGroupId] = useState("fii");
  const [searchQ, setSearchQ] = useState("");
  const deferredSearchQ = useDeferredValue(searchQ);
  const [sortKey, setSortKey] = useState(null); // null = the group's 4Q change
  const [sortDir, setSortDir] = useState("desc");
  const [signal, setSignal] = useState("all");
  const [sector, setSector] = useState("");
  const [page, setPage] = useState(1);
  const PER_PAGE = 50;
  const rootRef = useRef(null);

  useEffect(() => {
    const on = () => setNarrow(getNarrow());
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);

  // ── data loading (same flow as before) ──
  useEffect(() => {
    async function load() {
      setError(null);
      const w = initFromCacheIfPossible() || window.__ownershipInit;
      if (w && !w.loading && !w.refreshing) {
        olog("mount: instant path — data already available, no wait");
        setProcessed(w.processed); setLoading(false); setRefreshing(false);
        return;
      }
      if (w && !w.loading && w.refreshing) {
        olog("mount: showing stale-but-cached data instantly, refreshing in background");
        setProcessed(w.processed || []); setLoading(false); setRefreshing(true);
        await (_prefetchPromise || prefetchOwnershipData());
        const fresh = window.__ownershipInit;
        if (fresh) setProcessed(fresh.processed);
        setRefreshing(false);
        return;
      }
      olog("mount: BLOCKING path — no usable cache or in-memory data, showing skeleton until fetch completes");
      setLoading(true);
      let previewApplied = false;
      try {
        if (_prefetchPromise) {
          if (_previewPromise) {
            _previewPromise.then(previewRows => {
              if (previewRows?.length && window.__ownershipInit?.partial) {
                previewApplied = true;
                setProcessed(previewRows); setLoading(false); setRefreshing(true);
              }
            }).catch(() => { });
          }
          await _prefetchPromise;
          const fresh = window.__ownershipInit || initFromCacheIfPossible();
          if (fresh?.processed) setProcessed(fresh.processed);
          setRefreshing(false);
        } else {
          const p = await fetchOwnershipUniverse();
          assertCompleteUniverse(p, p.length);
          cacheWrite(p);
          window.__ownershipInit = { processed: p, loading: false, refreshing: false, cacheAge: 0, fetchedAt: Date.now() };
          setProcessed(p);
        }
      } catch (e) {
        const cached = initFromCacheIfPossible();
        if (cached?.processed?.length) { setProcessed(cached.processed); setRefreshing(true); setError(null); }
        else if (previewApplied) { setRefreshing(false); setError(null); }
        else {
          try {
            const p = await fetchLegacyOwnershipProcessed();
            cacheWrite(p);
            window.__ownershipInit = { processed: p, loading: false, refreshing: false, cacheAge: 0, fetchedAt: Date.now() };
            setProcessed(p); setError(null);
          } catch (legacyErr) {
            setError(!isTimeoutLikeError(legacyErr) ? (legacyErr?.message || e.message || "Failed to load ownership data") : "Failed to load ownership data");
          }
        }
      } finally { setLoading(false); }
    }
    load();
  }, []);

  function handleRefresh() {
    cacheInvalidate();
    const cached = initFromCacheIfPossible();
    if (cached?.processed?.length) { setProcessed(cached.processed); setRefreshing(true); } else setLoading(true);
    fetchOwnershipUniverse()
      .then(p => {
        assertCompleteUniverse(p, p.length);
        cacheWrite(p);
        window.__ownershipInit = { processed: p, loading: false, refreshing: false, cacheAge: 0, fetchedAt: Date.now() };
        setProcessed(p); setRefreshing(false); setError(null);
      })
      .catch(() => {
        const fb = initFromCacheIfPossible();
        if (fb?.processed?.length) {
          window.__ownershipInit = { ...fb, loading: false, refreshing: false };
          setProcessed(fb.processed); setRefreshing(false); setError(null);
          return;
        }
        setError("Failed to load ownership data"); setRefreshing(false);
      })
      .finally(() => setLoading(false));
  }

  // Stocks where public holding jumped >5 pts are usually equity issuance / promoter exits —
  // kept out of the rankings as before.
  const eligible = useMemo(() => processed.filter(x => (x.publicTrend ?? 0) <= 5), [processed]);

  const stats = useMemo(() => {
    const out = {};
    for (const id of GROUP_ORDER) {
      const g = GROUPS[id];
      let rising = 0, falling = 0;
      for (const s of eligible) { const v = s[g.key] ?? 0; if (v > 0.01) rising++; else if (v < -0.01) falling++; }
      const top = [...eligible].sort((a, b) => (b[g.key] ?? 0) - (a[g.key] ?? 0)).slice(0, 3);
      out[id] = { rising, falling, top };
    }
    return out;
  }, [eligible]);

  const pulse = useMemo(() => {
    const latest = processed.reduce((d, r) => { const x = String(r.latestDate || ""); return x > d ? x : d; }, "");
    const strong = processed.filter(r => r.signal === "Aggressive Accumulation" || r.signal === "Strong Accumulation").length;
    const selling = processed.filter(r => r.signal === "Distribution").length;
    const promo = processed.filter(r => r.signal === "Promoter Led").length;
    return { latest, strong, selling, promo };
  }, [processed]);

  const sectors = useMemo(() => [...new Set(processed.map(r => r.sector).filter(Boolean))].sort(), [processed]);
  const g = GROUPS[groupId];
  const activeSort = sortKey || g.key;

  const tableRows = useMemo(() => {
    let list = eligible;
    if (signal !== "all") list = list.filter(x => x.signal === signal);
    if (sector) list = list.filter(x => x.sector === sector);
    const q = deferredSearchQ.trim().toLowerCase();
    if (q) list = list.filter(x => x.ticker.toLowerCase().includes(q) || (x.name || "").toLowerCase().includes(q));
    const val = r => activeSort === "name" ? String(r.name || r.ticker) : (r[activeSort] ?? 0);
    return [...list].sort((a, b) => {
      const va = val(a), vb = val(b);
      if (typeof va === "string") return sortDir === "desc" ? vb.localeCompare(va) : va.localeCompare(vb);
      return sortDir === "desc" ? vb - va : va - vb;
    });
  }, [eligible, signal, sector, deferredSearchQ, activeSort, sortDir]);

  const maxAbs = useMemo(() => {
    const v = tableRows.slice(0, 200).map(r => Math.abs(r[g.key] ?? 0)).sort((a, b) => b - a);
    return v[Math.min(v.length - 1, 4)] || 1; // ignore the top few outliers when scaling bars
  }, [tableRows, g.key]);

  useEffect(() => { setPage(1); }, [groupId, signal, sector, searchQ, sortKey, sortDir]);
  const pages = Math.max(1, Math.ceil(tableRows.length / PER_PAGE));
  const safePage = Math.min(page, pages);
  const shown = tableRows.slice((safePage - 1) * PER_PAGE, safePage * PER_PAGE);

  const openGroup = id => {
    startTransition(() => { setGroupId(id); setView("table"); setSortKey(null); setSortDir("desc"); setSignal("all"); setSector(""); setSearchQ(""); });
    rootRef.current?.scrollTo?.({ top: 0 });
  };
  const toggleSort = key => {
    startTransition(() => {
      if ((sortKey || g.key) === key) setSortDir(d => (d === "desc" ? "asc" : "desc"));
      else { setSortKey(key === g.key ? null : key); setSortDir(key === "name" ? "asc" : "desc"); }
    });
  };
  const exportCsv = () => {
    const head = ["Ticker", "Company", "Sector", "Promoter %", "FII %", "DII %", "Public %", "Promoter 4Q", "FII 4Q", "DII 4Q", "FII+DII 4Q", "Public 4Q", "Signal", "Latest filing"];
    const esc = s => { const t = s == null ? "" : String(s); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
    const body = tableRows.map(r => [r.ticker, r.name, r.sector, r.ownPromoter, r.ownFii, r.ownDii, r.ownPublic, r.promoterTrend, r.fiiTrend, r.diiTrend, r.combinedFlow, r.publicTrend, (SIG[r.signal] || SIG.Noise).label, r.latestDate]);
    const blob = new Blob([[head, ...body].map(l => l.map(esc).join(",")).join("\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `ownership ${g.short} ${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  if (loading && !processed.length) return <OwnSkeleton tk={tk} />;

  if (error && !processed.length) return (
    <div className="os"><OwnStyles tk={tk} />
      <div className="os-wrap" style={{ display: "flex", justifyContent: "center", paddingTop: 80 }}>
        <div className="os-card" style={{ padding: "32px 36px", textAlign: "center", maxWidth: 460 }}>
          <div style={{ fontSize: 16, fontWeight: 600 }}>Couldn't load ownership data</div>
          <div style={{ fontSize: 13, color: "var(--sub)", lineHeight: 1.6, margin: "8px 0 18px" }}>{error}</div>
          <button className="os-btn" onClick={handleRefresh}>{OIcon.refresh} Try again</button>
        </div>
      </div>
    </div>
  );

  const header = (
    <div style={{ display: "flex", alignItems: view === "home" ? "flex-end" : "center", justifyContent: "space-between", gap: 18, flexWrap: "wrap", marginBottom: view === "home" ? 22 : 16 }}>
      <div>
        <div className="os-eyebrow">FinEdge · Ownership</div>
        {view === "home" && <h1 className="os-h1">Follow the smart money</h1>}
        {view === "home" && <p className="os-lede">How promoters, foreign funds and domestic funds have changed their stakes over the last four quarterly filings. Pick a holder group to see the biggest buyers and sellers.</p>}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <span style={{ font: `500 11.5px ${tk.mono}`, color: "var(--mut)" }}>
          {refreshing ? "updating…" : pulse.latest ? `latest filing ${fmtQuarter(pulse.latest)}` : ""}
        </span>
        <button className="os-btn" onClick={handleRefresh} disabled={refreshing || loading} title="Reload ownership data">{OIcon.refresh}{!narrow && " Refresh"}</button>
      </div>
    </div>
  );

  return (
    <div className="os" ref={rootRef}>
      <OwnStyles tk={tk} />
      <div className="os-wrap">
        {header}

        {view === "home" && (
          <div className="os-fade">
            <div className="os-tiles" style={{ marginBottom: 26 }}>
              {[
                ["Tracked", processed.length.toLocaleString("en-IN"), "companies with 2+ filings"],
                ["Institutions buying", pulse.strong.toLocaleString("en-IN"), "FII and DII both adding"],
                ["Promoter-led", pulse.promo.toLocaleString("en-IN"), "insiders adding, funds flat"],
                ["Institutions selling", pulse.selling.toLocaleString("en-IN"), "FII and DII both cutting"],
              ].map(([k, v, s]) => (
                <div key={k} className="os-tile"><div className="os-k">{k}</div><div className="os-v">{v}</div><div className="os-s">{s}</div></div>
              ))}
            </div>

            <div className="os-groups">
              {GROUP_ORDER.map(id => {
                const gg = GROUPS[id], st = stats[id];
                const tot = st.rising + st.falling || 1;
                return (
                  <button key={id} className="os-card os-g" onClick={() => openGroup(id)}>
                    <div style={{ position: "absolute", inset: "0 0 auto 0", height: 3, background: groupColor(tk, id, .85) }} />
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10 }}>
                      <div>
                        <span className="os-badge" style={{ color: groupColor(tk, id), background: groupColor(tk, id, tk.dark ? .14 : .09) }}>{gg.short}</span>
                        <div style={{ fontSize: 17, fontWeight: 600, letterSpacing: "-.015em", marginTop: 12 }}>{gg.title}</div>
                        <div style={{ fontSize: 12.5, color: "var(--sub)", marginTop: 3 }}>{gg.sub}</div>
                      </div>
                      <span style={{ color: "var(--mut)", marginTop: 4 }}>{OIcon.arrow}</span>
                    </div>

                    <div>
                      <div style={{ display: "flex", justifyContent: "space-between", font: `600 12px ${tk.mono}`, marginBottom: 7 }}>
                        <span style={{ color: "var(--pos)" }}>{st.rising.toLocaleString("en-IN")} adding</span>
                        <span style={{ color: "var(--neg)" }}>{st.falling.toLocaleString("en-IN")} cutting</span>
                      </div>
                      <div style={{ display: "flex", height: 6, borderRadius: 3, overflow: "hidden", background: "var(--line)" }}>
                        <span style={{ width: `${st.rising / tot * 100}%`, background: "var(--pos)" }} />
                        <span style={{ flex: 1 }} />
                        <span style={{ width: `${st.falling / tot * 100}%`, background: "var(--neg)" }} />
                      </div>
                    </div>

                    <div style={{ borderTop: "1px solid var(--line)", paddingTop: 12, marginTop: "auto" }}>
                      <div className="os-k" style={{ marginBottom: 8 }}>Biggest 4-quarter increase</div>
                      <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr)", gap: 6 }}>
                        {st.top.map(r => (
                          <div key={r.ticker} style={{ display: "flex", justifyContent: "space-between", gap: 10, fontSize: 12.5 }}>
                            <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                              <span style={{ font: `600 12px ${tk.mono}` }}>{r.ticker}</span>
                              <span style={{ color: "var(--mut)" }}> · {titleCase(r.name)}</span>
                            </span>
                            <span style={{ font: `600 12px ${tk.mono}`, color: "var(--pos)", flexShrink: 0 }}>{pctStr(r[gg.key])}%</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
            <p style={{ font: `500 11px ${tk.mono}`, color: "var(--mut)", marginTop: 16, lineHeight: 1.6 }}>
              Changes are in percentage points of total shares, latest filing vs four quarters earlier. Stocks whose public stake rose more than 5 points (usually fresh issuance) are left out of the rankings.
            </p>
          </div>
        )}

        {view === "table" && (
          <div className="os-fade">
            <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 14, flexWrap: "wrap" }}>
              <button className="os-btn ghost" onClick={() => setView("home")} aria-label="Back to groups">{OIcon.back}</button>
              <div style={{ flex: 1, minWidth: 200 }}>
                <div style={{ font: `600 22px ${tk.sans}`, letterSpacing: "-.025em" }}>{g.title}</div>
                <div style={{ fontSize: 12.5, color: "var(--sub)", marginTop: 3, lineHeight: 1.5 }}>{g.desc}</div>
              </div>
            </div>

            <div className="os-seg" style={{ marginBottom: 14 }} role="tablist">
              {GROUP_ORDER.map(id => (
                <button key={id} role="tab" aria-pressed={groupId === id} onClick={() => startTransition(() => { setGroupId(id); setSortKey(null); setSortDir("desc"); })}>
                  <span style={{ display: "inline-block", width: 7, height: 7, borderRadius: 4, background: groupColor(tk, id), marginRight: 7 }} />{GROUPS[id].title}
                </button>
              ))}
            </div>

            <div className="os-card" style={{ overflow: "visible" }}>
              <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", padding: "14px 18px" }}>
                <div style={{ position: "relative", flex: "1 1 240px", maxWidth: 320 }}>
                  <span style={{ position: "absolute", left: 11, top: 11, color: "var(--mut)", display: "inline-flex" }}>{OIcon.search}</span>
                  <input className="os-input" value={searchQ} onChange={e => setSearchQ(e.target.value)} placeholder="Search company or ticker" />
                </div>
                <div className="os-seg">
                  <button aria-pressed={!sortKey && sortDir === "desc"} onClick={() => startTransition(() => { setSortKey(null); setSortDir("desc"); })}>Biggest buyers</button>
                  <button aria-pressed={!sortKey && sortDir === "asc"} onClick={() => startTransition(() => { setSortKey(null); setSortDir("asc"); })}>Biggest sellers</button>
                </div>
                <select className="os-select" value={signal} onChange={e => setSignal(e.target.value)} aria-label="Signal">
                  {SIGNAL_FILTERS.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
                </select>
                {sectors.length > 0 && (
                  <select className="os-select" value={sector} onChange={e => setSector(e.target.value)} aria-label="Sector">
                    <option value="">All sectors</option>
                    {sectors.map(s => <option key={s} value={s}>{s}</option>)}
                  </select>
                )}
                <span style={{ flex: 1 }} />
                <span style={{ font: `500 12px ${tk.mono}`, color: "var(--mut)" }}>{tableRows.length.toLocaleString("en-IN")} stocks</span>
                <button className="os-btn" onClick={exportCsv} disabled={!tableRows.length}>{OIcon.download}{!narrow && " CSV"}</button>
              </div>

              {tableRows.length === 0 ? (
                <div style={{ padding: "56px 20px", textAlign: "center", borderTop: "1px solid var(--bd)" }}>
                  <div style={{ fontSize: 15, fontWeight: 600 }}>No stocks match</div>
                  <div style={{ fontSize: 13, color: "var(--sub)", marginTop: 6 }}>Try clearing the search, signal or sector filter.</div>
                </div>
              ) : narrow ? (
                <div style={{ borderTop: "1px solid var(--bd)" }}>
                  {shown.map((r, i) => (
                    <button key={r.ticker} onClick={() => setSelected(r)} style={{ display: "flex", width: "100%", alignItems: "center", gap: 12, padding: "13px 16px", border: 0, borderBottom: "1px solid var(--line)", background: "transparent", color: "inherit", textAlign: "left", cursor: "pointer", font: "inherit" }}>
                      <span style={{ font: `500 11px ${tk.mono}`, color: "var(--mut)", width: 22 }}>{(safePage - 1) * PER_PAGE + i + 1}</span>
                      <span style={{ flex: 1, minWidth: 0 }}>
                        <span style={{ display: "block", font: `600 13px ${tk.mono}` }}>{r.ticker}</span>
                        <span style={{ display: "block", fontSize: 12, color: "var(--sub)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{titleCase(r.name)}</span>
                      </span>
                      <span style={{ textAlign: "right" }}>
                        <span style={{ display: "block", font: `600 14px ${tk.mono}`, color: (r[g.key] ?? 0) > 0 ? "var(--pos)" : (r[g.key] ?? 0) < 0 ? "var(--neg)" : "var(--mut)" }}>{pctStr(r[g.key])}%</span>
                        <span style={{ display: "block", font: `500 10.5px ${tk.mono}`, color: "var(--mut)" }}>4Q change</span>
                      </span>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="os-tbl-wrap">
                  <table className="os-tbl">
                    <thead>
                      <tr>
                        <th className="l stick" style={{ width: 52, paddingLeft: 18 }}>#</th>
                        <th className={`l stick sort${activeSort === "name" ? " on" : ""}`} style={{ left: 52, minWidth: 250, boxShadow: "1px 0 0 var(--bd)" }} onClick={() => toggleSort("name")}>Company</th>
                        {[["ownPromoter", "Promoter"], ["ownFii", "FII"], ["ownDii", "DII"], ["ownPublic", "Public"]].map(([k, l]) => (
                          <th key={k} className={`sort${activeSort === k ? " on" : ""}`} onClick={() => toggleSort(k)}>{l} %{activeSort === k ? (sortDir === "desc" ? " ↓" : " ↑") : ""}</th>
                        ))}
                        {g.qoq && <th className={`sort${activeSort === g.qoq ? " on" : ""}`} onClick={() => toggleSort(g.qoq)}>{g.short} Δ QoQ{activeSort === g.qoq ? (sortDir === "desc" ? " ↓" : " ↑") : ""}</th>}
                        {g.id === "both" && <>
                          <th className={`sort${activeSort === "fiiTrend" ? " on" : ""}`} onClick={() => toggleSort("fiiTrend")}>FII 4Q</th>
                          <th className={`sort${activeSort === "diiTrend" ? " on" : ""}`} onClick={() => toggleSort("diiTrend")}>DII 4Q</th>
                        </>}
                        <th className={`sort${activeSort === g.key ? " on" : ""}`} onClick={() => toggleSort(g.key)} style={{ minWidth: 170 }}>{g.short} Δ 4Q{activeSort === g.key ? (sortDir === "desc" ? " ↓" : " ↑") : ""}</th>
                        <th style={{ cursor: "default" }}>Trend</th>
                        <th className="l" style={{ cursor: "default" }}>Signal</th>
                      </tr>
                    </thead>
                    <tbody>
                      {shown.map((r, i) => {
                        const on = k => (activeSort === k ? "on" : "");
                        const signed = v => ({ color: v > 0.004 ? "var(--pos)" : v < -0.004 ? "var(--neg)" : "var(--mut)" });
                        return (
                          <tr key={r.ticker} className="row" onClick={() => setSelected(r)}>
                            <td className="l stick" style={{ paddingLeft: 18, color: "var(--mut)", fontSize: 12 }}>{(safePage - 1) * PER_PAGE + i + 1}</td>
                            <td className={`l stick ${on("name")}`} style={{ left: 52, boxShadow: "1px 0 0 var(--bd)", fontFamily: tk.sans, maxWidth: 320 }}>
                              <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
                                <span style={{ font: `600 13px ${tk.mono}` }}>{r.ticker}</span>
                                <span style={{ fontSize: 12, color: "var(--sub)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 290 }}>
                                  {titleCase(r.name)}{r.sector ? <span style={{ color: "var(--mut)" }}> · {r.sector}</span> : null}
                                </span>
                              </div>
                            </td>
                            <td className={on("ownPromoter")}>{Number(r.ownPromoter).toFixed(2)}</td>
                            <td className={on("ownFii")}>{Number(r.ownFii).toFixed(2)}</td>
                            <td className={on("ownDii")}>{Number(r.ownDii).toFixed(2)}</td>
                            <td className={on("ownPublic")}>{Number(r.ownPublic).toFixed(2)}</td>
                            {g.qoq && <td className={on(g.qoq)} style={signed(r[g.qoq])}>{pctStr(r[g.qoq])}</td>}
                            {g.id === "both" && <>
                              <td className={on("fiiTrend")} style={signed(r.fiiTrend)}>{pctStr(r.fiiTrend)}</td>
                              <td className={on("diiTrend")} style={signed(r.diiTrend)}>{pctStr(r.diiTrend)}</td>
                            </>}
                            <td className={on(g.key)}><ChangeBar v={r[g.key]} max={maxAbs} tk={tk} /></td>
                            <td><Spark values={(r.last4 || []).map(g.series)} tk={tk} /></td>
                            <td className="l" style={{ fontFamily: tk.sans }}><SignalTag signal={r.signal} tk={tk} /></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {tableRows.length > 0 && (
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, padding: "12px 18px", borderTop: "1px solid var(--bd)", flexWrap: "wrap" }}>
                  <span style={{ font: `500 12px ${tk.mono}`, color: "var(--mut)" }}>
                    {((safePage - 1) * PER_PAGE + 1).toLocaleString("en-IN")}–{Math.min(safePage * PER_PAGE, tableRows.length).toLocaleString("en-IN")} of {tableRows.length.toLocaleString("en-IN")}
                  </span>
                  <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
                    <button className="os-pg" disabled={safePage === 1} onClick={() => setPage(safePage - 1)} aria-label="Previous page">‹</button>
                    {Array.from({ length: pages }, (_, i) => i + 1)
                      .filter(p => p === 1 || p === pages || Math.abs(p - safePage) <= 1)
                      .reduce((acc, p) => { if (acc.length && p - acc[acc.length - 1] > 1) acc.push("…"); acc.push(p); return acc; }, [])
                      .map((p, i) => p === "…" ? <span key={"e" + i} style={{ color: "var(--mut)", padding: "0 4px" }}>…</span>
                        : <button key={p} className="os-pg" aria-current={p === safePage ? "page" : undefined} onClick={() => setPage(p)}>{p}</button>)}
                    <button className="os-pg" disabled={safePage === pages} onClick={() => setPage(safePage + 1)} aria-label="Next page">›</button>
                  </div>
                </div>
              )}
            </div>
            <p style={{ font: `500 11px ${tk.mono}`, color: "var(--mut)", marginTop: 12, lineHeight: 1.6 }}>
              Holdings in % of total shares. Δ figures are percentage-point changes. Click a row for the full filing history.
            </p>
          </div>
        )}
      </div>

      {selected && <Drilldown stock={selected} tk={tk} narrow={narrow} openTicker={openTicker} onClose={() => setSelected(null)} />}
    </div>
  );
}

// Kick off the background load as soon as the module is evaluated — placed last so every
// constant and helper above is initialised first (see note near prefetchOwnershipData).
if (typeof window !== "undefined") {
  prefetchOwnershipData();
}
