// ============================================================
//  WatchlistDashboard.jsx  — v9
//
//  Drop-in replacement: same default export, same props.
//
//  DATA    One RPC per list (get_watchlist_analytics). Sorting, filtering,
//          grouping and search all run in memory, so they never touch the network.
//          Every dataset is cached in memory + localStorage and revalidated in
//          the background, so a list you have opened before paints at once.
//  RENDER  Only the rows on screen are mounted. Styles live in one stylesheet
//          driven by CSS variables, so rows carry almost no inline style.
//  LAYOUT  Lists rail │ summary + table or charts │ one side panel
//          (Stock, News, Results)
//  KEYS    ↑ ↓ or J K move · Enter open · Esc close · S star · A alert
//          F find · V table/charts · [ ] previous/next list
// ============================================================

import React, { useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef, useContext, useDeferredValue, memo } from "react";
import { MansfieldRSChart, fetchMansfieldRSFromDB } from "./ChartPreviewPopover";
import { OpenTickerContext } from "./StockDashboard";
import { openAlertDialog } from "./AlertsModule";

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;
const FONT = "'IBM Plex Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
const MAX_WATCHLISTS = 25;
const MIN = 60 * 1000, HOUR = 60 * MIN, DAY = 24 * HOUR;

// ═══════════════════════════════════════════════════════════════
//  REST
// ═══════════════════════════════════════════════════════════════
function hdrs(token) {
    return { "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token || SUPABASE_ANON_KEY}` };
}
async function REST(method, path, token, body, range) {
    const headers = hdrs(token);
    if (method === "POST" || method === "PATCH") headers.Prefer = "return=representation";
    if (range) { headers["Range-Unit"] = "items"; headers.Range = range; }
    const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    if (!r.ok) throw new Error(await r.text());
    return method === "DELETE" ? null : r.json();
}
const GET = (path, token, range) => REST("GET", path, token, undefined, range);
const POST = (path, body, token) => REST("POST", path, token, body);
const PATCH = (path, body, token) => REST("PATCH", path, token, body);
const DELETE = (path, token) => REST("DELETE", path, token);
const RPC = (fn, params, token) => REST("POST", `rpc/${fn}`, token, params);

const enc = encodeURIComponent;                       // tickers such as M&M must always be encoded
const inList = a => `(${a.map(t => `"${enc(t)}"`).join(",")})`;
const chunk = (a, n) => { const o = []; for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n)); return o; };
const num = v => { if (v == null || v === "") return null; const n = +v; return Number.isFinite(n) ? n : null; };
const isoDaysAgo = n => { const d = new Date(Date.now() - n * DAY); return localISO(d); };
const localISO = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

// ═══════════════════════════════════════════════════════════════
//  CACHES
// ═══════════════════════════════════════════════════════════════
function lsGet(key) { try { const s = localStorage.getItem(key); return s ? JSON.parse(s) : null; } catch { return null; } }
function lsSet(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full or blocked */ } }
const idle = fn => (typeof window !== "undefined" && window.requestIdleCallback ? window.requestIdleCallback(fn, { timeout: 2500 }) : setTimeout(fn, 200));

// Per-ticker cache: { [ticker]: { ts, v } }, persisted, with one shared in-flight guard.
// `load(tickers, token)` returns a map; tickers missing from the map are remembered as null.
function tickerCache(lsKey, ttl, load, cap = 700) {
    let mem = null, saveQueued = false;
    const flying = new Map();
    const all = () => (mem ??= lsGet(lsKey) || {});
    const save = () => {
        if (saveQueued) return;
        saveQueued = true;
        idle(() => {
            saveQueued = false;
            const e = Object.entries(all());
            if (e.length > cap) mem = Object.fromEntries(e.sort((a, b) => b[1].ts - a[1].ts).slice(0, cap));
            lsSet(lsKey, mem);
        });
    };
    return {
        get: t => all()[t]?.v,
        has: t => all()[t] !== undefined,
        clear: ts => { for (const t of ts) if (all()[t]) all()[t].ts = 0; },
        // Resolves true when anything new arrived.
        async ensure(tickers, token) {
            const now = Date.now();
            const need = tickers.filter(t => t && !flying.has(t) && !(all()[t] && now - all()[t].ts < ttl));
            const waits = [...new Set(tickers.map(t => flying.get(t)).filter(Boolean))];
            if (need.length) {
                const p = load(need, token).then(map => {
                    const ts = Date.now();
                    for (const t of need) if (map[t] !== undefined || !all()[t]) all()[t] = { ts, v: map[t] ?? null };
                    save();
                }).catch(() => { }).finally(() => need.forEach(t => flying.delete(t)));
                need.forEach(t => flying.set(t, p));
                waits.push(p);
            }
            await Promise.all(waits);
            return waits.length > 0;
        },
    };
}

// Latest close, 1-day and 1-week change. stock_prices_daily, adjusted for splits and bonuses.
const dayCache = tickerCache("wl9_day", 15 * MIN, async (tickers, token) => {
    const out = {};
    await Promise.all(chunk(tickers, 80).map(async part => {
        const rows = await GET(`stock_prices_daily?ticker=in.${inList(part)}&exchange=eq.NSE&date=gte.${isoDaysAgo(13)}&select=ticker,date,close,adj_close&order=date.desc&limit=1000`, token);
        const by = {};
        for (const r of rows || []) (by[r.ticker] ??= []).push(r);
        for (const t in by) {
            const b = by[t], px = num(b[0].close), adj = i => num(b[i]?.adj_close) ?? num(b[i]?.close);
            const chg = i => { const p = adj(i), c = adj(0); return p && c ? (c / p - 1) * 100 : null; };
            const ok = v => (v != null && v > -35 && v < 60 ? v : null);   // outside this = unadjusted corporate action
            out[t] = { px, date: b[0].date, d1: ok(chg(1)), w1: ok(chg(5)) };
        }
    }));
    return out;
});

// 3-month close series, thinned to at most 48 points.
const sparkCache = tickerCache("wl9_spark", 6 * HOUR, async (tickers, token) => {
    const out = {};
    await Promise.all(chunk(tickers, 100).map(async part => {
        for (const d of (await RPC("get_sparklines", { p_tickers: part }, token)) || []) {
            const c = num(d.close);
            if (c != null) (out[d.ticker] ??= []).push(c);
        }
    }));
    return out;
});

// Valuation, quality, growth, ownership and industry: one stock_ratios row per ticker.
const RATIO_COLS = {
    ind: "industry", cap: "market_cap_cr", at: "price_date", lq: "latest_quarter", fin: "is_financial", flags: "red_flags",
    pe: "pe", ipe: "industry_pe_median", peg: "peg", pb: "pb", ev: "ev_ebitda", fy: "fcf_yield", dy: "div_yld",
    roe: "roe", roce: "roce", opm: "opm", qopm: "q_opm", de: "debt_eq", cfo: "cfo_pat_3y", pio: "piotroski_f",
    sy: "sales_growth_yoy_q", py: "pat_growth_yoy_q", sq: "sales_growth_qoq", pq: "pat_growth_qoq", s3: "sales_cagr_3y", p3: "profit_cagr_3y",
    pro: "promoter_pct", fii: "fii_pct", dii: "dii_pct", proc: "promoter_change_1y", fiic: "fii_change_1y", diic: "dii_change_1y", hp: "shareholding_period",
    score: "overall_score", sq_: "quality_score", sg_: "growth_score", sv_: "value_score", sh_: "financial_health_score",
};
const RATIO_TEXT = new Set(["ind", "at", "lq", "hp", "fin", "flags"]);
const ratioCache = tickerCache("wl9_fund", 4 * HOUR, async (tickers, token) => {
    const out = {};
    await Promise.all(chunk(tickers, 100).map(async part => {
        const rows = (await GET(`stock_ratios?ticker=in.${inList(part)}&select=ticker,exchange,${Object.values(RATIO_COLS).join(",")}`, token)) || [];
        for (const r of rows) {
            if (out[r.ticker] && r.exchange !== "NSE") continue;
            const o = {};
            for (const k in RATIO_COLS) { const v = r[RATIO_COLS[k]], x = RATIO_TEXT.has(k) ? v : num(v); if (x != null && x !== false && !(Array.isArray(x) && !x.length)) o[k] = x; }
            // Debt, margin and cash-conversion ratios do not describe banks and lenders.
            if (o.fin) for (const k of ["de", "opm", "qopm", "cfo", "roce", "ev", "fy", "pio"]) delete o[k];
            out[r.ticker] = o;
        }
        // Too small or too new for stock_ratios: still show the industry.
        const left = part.filter(t => !out[t]);
        if (left.length) for (const r of (await GET(`company_financials?ticker=in.${inList(left)}&select=ticker,industry&industry=not.is.null`, token).catch(() => [])) || []) out[r.ticker] = { ind: r.industry };
    }));
    return out;
});
const FLAG_TEXT = { promoter_selling: "Promoters have been selling" };
const flagText = f => FLAG_TEXT[f] || String(f).replace(/_/g, " ").replace(/^./, c => c.toUpperCase());

// Next results date per ticker.
const resultsCache = tickerCache("wl9_res", HOUR, async (tickers, token) => {
    const out = {};
    await Promise.all(chunk(tickers, 150).map(async part => {
        for (const r of (await GET(`earnings_calendar?ticker=in.${inList(part)}&result_date=gte.${localISO(new Date())}&select=ticker,result_date&order=result_date.asc`, token)) || []) out[r.ticker] ??= r.result_date;
    }));
    return out;
});

// One-ticker lookups for the side panel: memory only, deduped.
function detailCache(load) {
    const mem = new Map(), flying = new Map();
    return {
        peek: k => mem.get(k),
        get(k, token) {
            if (mem.has(k)) return Promise.resolve(mem.get(k));
            if (!flying.has(k)) flying.set(k, load(k, token).then(v => { mem.set(k, v); return v; }).catch(() => null).finally(() => flying.delete(k)));
            return flying.get(k);
        },
        clear: () => mem.clear(),
    };
}

// At most six price-history requests at a time, newest request first, so fast scrolling stays responsive.
let _busy = 0; const _queue = [];
const queued = fn => new Promise((res, rej) => {
    _queue.push(() => { _busy++; fn().then(res, rej).finally(() => { _busy--; _queue.pop()?.(); }); });
    if (_busy < 6) _queue.pop()();
});

const barsCache = detailCache((t) => queued(async () => {
    const rows = await GET(`stock_prices_daily?ticker=eq.${enc(t)}&exchange=eq.NSE&date=gte.${isoDaysAgo(400)}&select=date,open,high,low,close,adj_close,volume&order=date.asc&limit=400`);
    const out = [];
    for (const r of rows || []) {
        const c = num(r.close), a = num(r.adj_close) ?? c;
        if (!c || !a) continue;
        const f = a / c;
        out.push({ d: r.date, o: (num(r.open) ?? c) * f, h: (num(r.high) ?? c) * f, l: (num(r.low) ?? c) * f, c: a, v: num(r.volume) || 0 });
    }
    return out.length >= 5 ? out : null;
}));
const weeklyMemo = new WeakMap();
function toWeekly(bars) {
    if (!bars) return null;
    if (weeklyMemo.has(bars)) return weeklyMemo.get(bars);
    const out = []; let key = null;
    for (const b of bars) {
        const d = new Date(`${b.d}T00:00:00Z`);
        const k = Math.floor((d.getTime() / DAY + 3) / 7);       // Monday-based week number
        const w = out[out.length - 1];
        if (k !== key) { out.push({ ...b }); key = k; }
        else { w.h = Math.max(w.h, b.h); w.l = Math.min(w.l, b.l); w.c = b.c; w.v += b.v; }
    }
    weeklyMemo.set(bars, out);
    return out;
}

const indicatorCache = detailCache(async (t, token) => (await GET(
    `indicators?ticker=eq.${enc(t)}&exchange=eq.NSE&select=sma20,sma50,sma150,sma200,rs_3m,rs_6m,rs_12m,pivot_high_10d,pivot_high_20d,pivot_high_10w,pivot_high_20w,market_cap_cr,cap_category,date&order=date.desc&limit=1`, token))?.[0] ?? null);
const quartersCache = detailCache(async (t, token) => (await GET(
    `company_quarterly_financials?ticker=eq.${enc(t)}&select=period,quarter,revenue,qoq_rev_growth,yoy_rev_growth,qoq_pat_growth,yoy_pat_growth&order=period.desc&limit=6`, token)) || []);
// Nearest upcoming date, otherwise the most recent past one.
const nearest = (rows, key) => {
    const today = localISO(new Date());
    const up = rows.find(r => r[key] >= today);
    const pick = up || rows[rows.length - 1];
    return pick ? { ...pick, upcoming: !!up } : null;
};
const eventsCache = detailCache(async (t, token) => {
    const [ca, res] = await Promise.all([
        GET(`corporate_actions?ticker=eq.${enc(`NSE:${t}`)}&select=ex_date,action_type,ratio,raw_text&order=ex_date.asc`, token).catch(() => []),
        GET(`earnings_calendar?ticker=eq.${enc(t)}&select=result_date&order=result_date.asc`, token).catch(() => []),
    ]);
    return { action: nearest(ca || [], "ex_date"), result: nearest(res || [], "result_date") };
});
const filingsCache = detailCache(async (t, token) => (await GET(
    `corporate_announcements?symbol=eq.${enc(t)}&select=symbol,announcement_datetime,category,announcement_text,attachment_url,seq_id&order=announcement_datetime.desc&limit=4`, token)) || []);
const prefetchStock = (t, token) => { if (t) { barsCache.get(t, token); indicatorCache.get(t, token); quartersCache.get(t, token); fetchMansfieldRSFromDB(t)?.catch?.(() => { }); } };

// ── Watchlist rows ────────────────────────────────────────────
// Module-level store, so switching back to a list paints in the same frame.
const listStore = new Map();        // id → { rows, ts, rev }
const listFlying = new Map();
const LIST_FRESH = MIN;
const analyticsKey = (uid, id) => `wl_analytics_v1_${uid}_${id}`;

function starKey(id) { return `wl_starred_v1_${id}`; }
const getStars = id => new Set((lsGet(starKey(id)) || []).map(t => String(t).toUpperCase()));
function setStar(id, ticker, on) { const s = getStars(id); on ? s.add(ticker.toUpperCase()) : s.delete(ticker.toUpperCase()); lsSet(starKey(id), [...s]); }

function readList(uid, id) {
    if (!id) return null;
    let e = listStore.get(id);
    if (!e) {
        const p = lsGet(analyticsKey(uid, id));
        if (p?.rows && Date.now() - p.ts < 3 * DAY) { e = { rows: p.rows.filter(r => !r._pending), ts: 0, savedAt: p.ts, rev: 0 }; listStore.set(id, e); }
    }
    return e || null;
}
function writeList(uid, id, rows, ts) {
    const prev = listStore.get(id);
    listStore.set(id, { rows, ts: ts ?? prev?.ts ?? 0, savedAt: Date.now(), rev: (prev?.rev || 0) + 1 });
    idle(() => { const e = listStore.get(id); if (e) lsSet(analyticsKey(uid, id), { rows: e.rows.filter(r => !r._pending), ts: e.savedAt }); });
}
function fetchList(uid, id, token, force) {
    const e = listStore.get(id);
    if (!force && e && Date.now() - e.ts < LIST_FRESH) return Promise.resolve(false);
    if (listFlying.has(id)) return listFlying.get(id);
    const go = async () => {
        const rev = listStore.get(id)?.rev || 0;
        const rows = (await RPC("get_watchlist_analytics", { p_watchlist_id: id }, token)) || [];
        // Something was starred, added or removed while this was in flight: the answer may be out of date.
        if ((listStore.get(id)?.rev || 0) !== rev) return go();
        const stars = getStars(id);
        // is_starred is null when the column is unavailable server-side; fall back to this device's copy.
        writeList(uid, id, rows.map(r => ({ ...r, is_starred: r.is_starred ?? stars.has((r.ticker || "").toUpperCase()) })), Date.now());
        return true;
    };
    const p = go().finally(() => listFlying.delete(id));
    listFlying.set(id, p);
    return p;
}

// Which tickers sit in which list, for all lists in one query.
async function fetchMembers(ids, token) {
    const out = Object.fromEntries(ids.map(id => [id, []]));
    for (let from = 0; from < 20000; from += 1000) {
        const rows = (await GET(`watchlist_items?watchlist_id=in.(${ids.join(",")})&select=watchlist_id,ticker&order=watchlist_id.asc,ticker.asc`, token, `${from}-${from + 999}`)) || [];
        for (const r of rows) out[r.watchlist_id]?.push(r.ticker);
        if (rows.length < 1000) break;
    }
    return out;
}

// ── News ──────────────────────────────────────────────────────
const NEWS_LIMIT = 150;
const newsKey = (uid, id) => `wl_feed_v4_${uid}_${id}`;
async function fetchNews(tickers, token) {
    const parts = await Promise.all(chunk(tickers, 200).map(p =>
        GET(`corporate_announcements?symbol=in.${inList(p)}&select=symbol,company_name,announcement_datetime,category,attachment_url,seq_id,priority&order=announcement_datetime.desc`, token, `0-${NEWS_LIMIT - 1}`)));
    return parts.flat().filter(Boolean).sort((a, b) => (a.announcement_datetime < b.announcement_datetime ? 1 : -1)).slice(0, NEWS_LIMIT);
}
const newsText = new Map();         // seq_id → text; loaded only for the filings on screen
async function fetchNewsText(ids, token) {
    if (!ids.length) return false;
    ids.forEach(id => newsText.set(id, undefined));
    try {
        for (const r of await GET(`corporate_announcements?seq_id=in.(${ids.join(",")})&select=seq_id,announcement_text`, token)) newsText.set(r.seq_id, r.announcement_text || "");
        ids.forEach(id => { if (newsText.get(id) === undefined) newsText.set(id, ""); });
        return true;
    } catch { ids.forEach(id => newsText.delete(id)); return false; }
}

// ═══════════════════════════════════════════════════════════════
//  SEARCH, BULK ADD, FIRST-RUN SEEDING — behaviour unchanged from v8
// ═══════════════════════════════════════════════════════════════
// ─── Ticker/Company search (autocomplete "Add Stocks") ─────────
// company_financials.name isn't consistently cased in the DB (unlike
// bhav_copy.name) — some rows come back all-lowercase. We title-case on
// display so suggestions always look right regardless of source casing.
// Keeps short connector words lowercase ("of", "and", "&") unless they're
// the first word, and leaves existing all-caps tokens (e.g. "NSE", "IT")
// alone rather than mangling them.
const NAME_MINOR_WORDS = new Set(["of", "and", "the", "for", "&", "in", "on", "at", "to"]);
function toTitleCaseCompanyName(name) {
    if (!name) return name;
    return name
        .split(" ")
        .map((word, i) => {
            if (!word) return word;
            // Leave tokens that are already mixed/upper-case as-is (e.g. "IT", "NCD", "Ltd.")
            if (/[A-Z]/.test(word) && !/^[a-z]/.test(word)) return word;
            const lower = word.toLowerCase();
            if (i > 0 && NAME_MINOR_WORDS.has(lower)) return lower;
            return lower.charAt(0).toUpperCase() + lower.slice(1);
        })
        .join(" ");
}

// Matches on ticker OR company name, then dedupes same-company rows that
// exist on both NSE and BSE — keeping the NSE listing as the canonical one.
// Strips common company-suffix variants ("Limited", "Ltd", "Ltd.", "Pvt Ltd",
// "Private Limited", etc.) plus punctuation/whitespace differences, so
// "Pajson Agro India" and "Pajson Agro India Limited" normalize to the same
// dedupe key even though only one of the NSE/BSE rows carries the suffix.
function normalizeCompanyName(name) {
    return name
        .toLowerCase()
        .replace(/[.,()]/g, "")
        .replace(/\b(private|pvt)\b/g, "")
        .replace(/\b(limited|ltd)\b/g, "")
        .replace(/\s+/g, " ")
        .trim();
}

async function searchCompanies(q, token) {
    if (!q || !q.trim()) return [];
    const term = q.trim();
    try {
        const filter = `or=(ticker.ilike.${encodeURIComponent(term)}*,name.ilike.*${encodeURIComponent(term)}*,nse_code.ilike.${encodeURIComponent(term)}*,bse_code.ilike.${encodeURIComponent(term)}*)`;
        const data = await GET(
            `company_financials?${filter}&select=ticker,name,exchange,current_price&limit=25&order=ticker.asc`,
            token
        );
        // Dedupe by normalized company name — the same company can appear
        // once under NSE and once under BSE, sometimes with a "Limited"/"Ltd"
        // suffix on only one of the two rows. We keep the NSE row when both
        // exist for a given company.
        const byName = new Map(); // normalized name → chosen row
        for (const row of (data || [])) {
            if (!row.ticker || !row.name) continue;
            const key = normalizeCompanyName(row.name);
            if (!key) continue;
            const existing = byName.get(key);
            if (!existing || (row.exchange === "NSE" && existing.exchange !== "NSE")) {
                byName.set(key, row);
            }
        }
        return Array.from(byName.values())
            .slice(0, 10)
            .map(row => ({ ...row, name: toTitleCaseCompanyName(row.name) }));
    } catch {
        return [];
    }
}
// ─── Bulk add: "RELIANCE, TCS, INFY" ───────────────────────────
const isTickerList = v => /[,;]/.test(v || "");

// Uppercases, dedupes, and drops an exchange prefix ("NSE:TCS" → "TCS").
function parseTickerList(v) {
    const seen = new Set();
    for (const part of (v || "").split(/[,;]+/)) {
        const t = part.replace(/["'\\]/g, "").trim().toUpperCase().replace(/^(NSE|BSE):\s*/, "");
        if (t) seen.add(t);
    }
    return [...seen];
}

const BULK_CHUNK = 100; // keeps `in.(…)` URLs and insert bodies small

// Returns { added, existing, unknown, failed } — arrays of tickers.
// One bad ticker never blocks the rest of the list.
async function bulkAddTickers(watchlistId, tickers, token) {
    const out = { added: [], existing: [], unknown: [], failed: [] };
    for (let i = 0; i < tickers.length; i += BULK_CHUNK) {
        const chunk = tickers.slice(i, i + BULK_CHUNK);
        const tickerIn = `(${chunk.map(t => `"${encodeURIComponent(t)}"`).join(",")})`;
        const lookup = path => GET(path, token).then(d => (d || []).map(r => r.ticker)).catch(() => null);
        const [inList, companies, priced] = await Promise.all([
            lookup(`watchlist_items?watchlist_id=eq.${watchlistId}&ticker=in.${tickerIn}&select=ticker`),
            lookup(`company_financials?ticker=in.${tickerIn}&select=ticker`),
            lookup(`stock_52w?ticker=in.${tickerIn}&select=ticker`),
        ]);
        const existing = new Set(inList || []);
        // Only call a ticker unknown when both lookups actually answered.
        const known = companies && priced ? new Set([...companies, ...priced]) : null;
        const toAdd = [];
        for (const t of chunk) {
            if (existing.has(t)) out.existing.push(t);
            else if (known && !known.has(t)) out.unknown.push(t);
            else toAdd.push(t);
        }
        if (!toAdd.length) continue;
        try {
            await POST("watchlist_items", toAdd.map(ticker => ({ watchlist_id: watchlistId, ticker })), token);
            out.added.push(...toAdd);
        } catch (e) {
            // fetch() itself failed (offline) — retrying one by one won't help.
            if (e instanceof TypeError) { out.failed.push(...toAdd); continue; }
            // The insert is all-or-nothing, so retry individually to save the good ones.
            for (let j = 0; j < toAdd.length; j += 10) {
                await Promise.all(toAdd.slice(j, j + 10).map(ticker =>
                    POST("watchlist_items", { watchlist_id: watchlistId, ticker }, token)
                        .then(() => { out.added.push(ticker); })
                        .catch(err => { (/23505|duplicate key/.test(err?.message || "") ? out.existing : out.failed).push(ticker); })
                ));
            }
        }
    }
    return out;
}

// ─── Default-Watchlist Seeding ────────────────────────────────
// When a brand-new user has zero watchlists we clone kumodiit@gmail.com's
// watchlists (names + tickers) into their account as a starting point.
// The seed runs exactly once, guarded by a localStorage flag.
//
// ⚠️  SETUP: replace the placeholder below with the real UUID of
//     kumodiit@gmail.com from your Supabase Auth → Users dashboard.
// ─── Default Watchlist Seeding ───────────────────────────────────────────────
// Copies the template user's watchlists+tickers to a brand-new user via a
// SECURITY DEFINER Postgres RPC that bypasses RLS entirely — the only reliable
// way to read another user's rows from the client.
//
// ⚠️  ONE-TIME SETUP: Run this SQL in Supabase → SQL Editor before deploying:
//
//   CREATE OR REPLACE FUNCTION clone_template_watchlists(
//     p_template_user_id uuid,
//     p_new_user_id      uuid
//   )
//   RETURNS void
//   LANGUAGE plpgsql
//   SECURITY DEFINER          -- runs as postgres superuser, bypasses RLS
//   SET search_path = public
//   AS $$
//   DECLARE
//     src  RECORD;
//     new_wl_id uuid;
//   BEGIN
//     FOR src IN
//       SELECT id, name FROM watchlists WHERE user_id = p_template_user_id ORDER BY created_at
//     LOOP
//       INSERT INTO watchlists (user_id, name)
//         VALUES (p_new_user_id, src.name)
//         RETURNING id INTO new_wl_id;
//
//       INSERT INTO watchlist_items (watchlist_id, ticker)
//         SELECT new_wl_id, ticker
//         FROM   watchlist_items
//         WHERE  watchlist_id = src.id
//         ORDER  BY added_at;
//     END LOOP;
//   END;
//   $$;
//
//   -- Allow any logged-in user to call it (safe — they can only seed themselves)
//   GRANT EXECUTE ON FUNCTION clone_template_watchlists(uuid, uuid) TO authenticated;

// UUID of kumodiit@gmail.com — copy from Supabase Auth → Users dashboard
const TEMPLATE_USER_ID = "d185de46-d490-422d-9b74-cd715d236771";
const SEED_FLAG_KEY = (uid) => `wl_seeded_v3_${uid}`;

// Module-level in-memory guard — blocks duplicate concurrent calls within the
// same page session (e.g. React StrictMode double-invoke, token refresh re-run).
const _seedBusy = new Set();

async function seedDefaultWatchlists(newUserId, token) {
    // Already done this session
    if (_seedBusy.has(newUserId)) return;

    // Already done in a previous session (localStorage flag)
    try { if (localStorage.getItem(SEED_FLAG_KEY(newUserId))) return; } catch { }

    _seedBusy.add(newUserId);
    try {
        // Call the SECURITY DEFINER RPC — it runs as postgres and bypasses all RLS.
        // This is the only reliable way to read another user's rows from the browser.
        const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/clone_template_watchlists`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                apikey: SUPABASE_ANON_KEY,
                Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
                p_template_user_id: TEMPLATE_USER_ID,
                p_new_user_id: newUserId,
            }),
        });

        if (!r.ok) {
            const err = await r.text();
            console.warn("[TradeEdge] clone_template_watchlists RPC failed:", err);
            return;
        }

        // Persist flag so we never seed this user again
        try { localStorage.setItem(SEED_FLAG_KEY(newUserId), "1"); } catch { }
        console.log("[TradeEdge] Default watchlists seeded successfully for", newUserId);
    } catch (err) {
        console.warn("[TradeEdge] Seed failed:", err?.message);
    } finally {
        _seedBusy.delete(newUserId);
    }
}

// ═══════════════════════════════════════════════════════════════
//  FORMAT
// ═══════════════════════════════════════════════════════════════
const MINUS = "\u2212", DASH = "–";
const IN0 = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
const IN2 = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const IN_DP = [0, 1, 2].map(d => new Intl.NumberFormat("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d }));
const fPrice = v => (v == null ? DASH : `₹${IN2.format(v)}`);
const fPct = (v, dp = 0) => {
    if (v == null || !Number.isFinite(+v)) return DASH;
    const s = Math.abs(v).toFixed(dp);
    return +s === 0 ? `${s}%` : `${v > 0 ? "+" : MINUS}${dp ? s : IN0.format(+s)}%`;
};
// Colour follows the rounded figure, so a value shown as 0% is never red or green.
const tone = (v, dp = 0) => (v == null || +Math.abs(v).toFixed(dp) === 0 ? "" : v > 0 ? " pos" : " neg");
const fCap = v => (v == null ? DASH : v >= 1e5 ? `₹${(v / 1e5).toFixed(2)} L Cr` : `₹${IN0.format(v)} Cr`);
const fDate = (iso, year) => {
    const d = iso ? new Date(`${iso}T00:00:00`) : null;
    return d && !isNaN(d) ? d.toLocaleDateString("en-IN", { day: "numeric", month: "short", ...(year ? { year: "numeric" } : null) }) : DASH;
};
const fQuarter = iso => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { month: "short", year: "numeric" }) : DASH);
const daysTo = iso => {
    if (!iso) return null;
    const t = new Date(); t.setHours(0, 0, 0, 0);
    return Math.round((new Date(`${iso}T00:00:00`) - t) / DAY);
};
const inDays = n => (n === 0 ? "today" : n === 1 ? "tomorrow" : `in ${n} days`);
const plural = (n, w) => `${IN0.format(n)} ${w}${n === 1 ? "" : "s"}`;
const median = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const STAGE = { stage1: 1, stage2: 2, stage3: 3, stage4: 4 };

// get_sparklines can return closes that are not adjusted for a split or bonus, which draws a cliff
// on a stock that actually rose. When a one-day jump disagrees with the stock's adjusted 3-month
// return, rescale everything before it.
function sparkPoints(vals, ret3m) {
    if (!vals || vals.length < 2) return null;
    let v = vals;
    if (ret3m != null) for (let pass = 0; pass < 2; pass++) {
        if (Math.abs(v[v.length - 1] / v[0] - 1 - ret3m / 100) < 0.15) break;
        let at = -1, big = Math.log(1.38);
        for (let i = 1; i < v.length; i++) { const j = Math.abs(Math.log(v[i] / v[i - 1])); if (j > big) { big = j; at = i; } }
        if (at < 0) break;
        const k = v[at] / v[at - 1];
        v = v.map((x, i) => (i < at ? x * k : x));
    }
    if (v.length > 48) { const s = (v.length - 1) / 47; v = Array.from({ length: 48 }, (_, i) => v[Math.round(i * s)]); }
    const lo = Math.min(...v), r = Math.max(...v) - lo || 1, n = v.length - 1;
    return { up: v[n] >= v[0], d: v.map((x, i) => `${i ? "L" : "M"}${((i / n) * 72).toFixed(1)} ${(21 - ((x - lo) / r) * 18).toFixed(1)}`).join("") };
}

// ═══════════════════════════════════════════════════════════════
//  ROW MODEL — every figure a cell, lens or sort needs, computed once
// ═══════════════════════════════════════════════════════════════
const FUND_KEYS = ["lq", "pe", "peg", "roe", "roce", "opm", "de", "pro", "proc", "score", "sy", "py", "sq", "pq", "s3", "p3"];
const away = (px, lvl) => (px != null && lvl ? (px / lvl - 1) * 100 : null);
function buildModel(r, live) {
    const t = r.ticker, day = dayCache.get(t), f = ratioCache.get(t) || {};
    const close = num(r.close), px = live ?? day?.px ?? close;
    const s50 = num(r.sma50), s150 = num(r.sma150), s200 = num(r.sma200), pivot = num(r.pivot_high_20w);
    const r3 = num(r.ret_3m), rs = num(r.rs_rating);
    const prev = day?.px != null && day.d1 != null ? day.px / (1 + day.d1 / 100) : null;
    return {
        t, name: r.name || "", star: !!r.is_starred, pending: !!r._pending,
        px, d1: live != null && prev ? (live / prev - 1) * 100 : day?.d1 ?? null, w1: day?.w1 ?? null,
        r3, r6: num(r.ret_6m), r12: num(r.ret_12m), rs: rs == null ? null : Math.round(rs), stage: STAGE[r.trend] || null,
        fh: num(r.pct_from_high), fl: num(r.pct_from_low), hi: num(r.high_52w), lo: num(r.low_52w),
        s50, s150, s200, pivot, v50: away(px, s50), v150: away(px, s150), v200: away(px, s200), vp: away(px, pivot),
        rv: num(r.rel_vol), cap: num(r.market_cap_cr) ?? f.cap ?? null,
        f, ind: f.ind || null, res: resultsCache.get(t) || null,
        ...Object.fromEntries(FUND_KEYS.map(k => [k, f[k] ?? null])), nf: f.flags?.length || null,
        pei: f.pe > 0 && f.ipe > 0 ? (f.pe / f.ipe - 1) * 100 : null,
        spark: sparkPoints(sparkCache.get(t), r3),
    };
}

// One-tap views of the list. Counts always describe the whole list.
const LENSES = [
    { k: "s2", label: "Stage 2", test: m => m.stage === 2 },
    { k: "rs", label: "RS 90+", test: m => m.rs >= 90 },
    { k: "high", label: "Near 52W high", test: m => m.fh != null && m.fh >= -5 },
    { k: "pivot", label: "At pivot", hint: "Within 3% below to 5% above the 20-week high, and above the 50 DMA", test: m => m.vp != null && m.vp >= -3 && m.vp <= 5 && m.v50 > 0 },
    { k: "pull", label: "Pullback to 50 DMA", hint: "Within 3% of the 50 DMA and above the 200 DMA", test: m => m.v50 != null && Math.abs(m.v50) <= 3 && m.v200 > 0 },
    { k: "vol", label: "Volume 1.5×+", test: m => m.rv >= 1.5 },
    { k: "grow", label: "Growing 20%+", hint: "Sales and profit both up 20% or more on the year, latest quarter", test: m => m.sy >= 20 && m.py >= 20 },
    { k: "res", label: "Results in 14 days", test: m => { const d = daysTo(m.res); return d != null && d >= 0 && d <= 14; } },
];
const LENS = Object.fromEntries(LENSES.map(l => [l.k, l]));

const NUM_FILTERS = [
    ["rs_min", "RS rating at least", "80", m => m.rs],
    ["relvol_min", "Relative volume at least", "1.5", m => m.rv],
    ["ret3m_min", "3M return at least %", "0", m => m.r3],
    ["ret6m_min", "6M return at least %", "20", m => m.r6],
    ["ret12m_min", "12M return at least %", "50", m => m.r12],
    ["pct_high_min", "From 52W high at least %", "-10", m => m.fh],
];
const FUND_FILTERS = [
    ["roe_min", "ROE at least %", "15", m => m.roe],
    ["roce_min", "ROCE at least %", "15", m => m.roce],
    ["pe_max", "P/E at most", "40", m => m.pe, 1],
    ["de_max", "Debt to equity at most", "0.5", m => m.de, 1],
    ["sales_min", "Quarterly sales growth at least %", "15", m => m.sy],
    ["pat_min", "Quarterly profit growth at least %", "20", m => m.py],
];
const MA_FILTERS = [
    ["price_gt_sma50", "Price > 50 DMA", m => m.px > m.s50 && m.s50 != null],
    ["sma50_gt_sma150", "50 > 150 DMA", m => m.s50 > m.s150 && m.s150 != null],
    ["sma50_gt_sma200", "50 > 200 DMA", m => m.s50 > m.s200 && m.s200 != null],
    ["sma150_gt_sma200", "150 > 200 DMA", m => m.s150 > m.s200 && m.s200 != null],
];
const passes = (m, f) =>
    [...NUM_FILTERS, ...FUND_FILTERS].every(([k, , , get, max]) => { if (f[k] == null) return true; const v = get(m); return v != null && (max ? v <= f[k] : v >= f[k]); }) &&
    MA_FILTERS.every(([k, , ok]) => !f[k] || ok(m));

// ═══════════════════════════════════════════════════════════════
//  ICONS
// ═══════════════════════════════════════════════════════════════
const P = {
    rail: "M4 5h16v14H4zM9.5 5v14", filter: "M4 7h16M7 12h10M10 17h4", star: "M12 3.6l2.5 5.3 5.8.7-4.3 4 1.1 5.7L12 16.5l-5.1 2.8L8 13.6l-4.3-4 5.8-.7z",
    refresh: "M20 12a8 8 0 1 1-2.4-5.7M20 4v4.5h-4.5", bell: "M6 10a6 6 0 0 1 12 0c0 5 2 6.5 2 6.5H4S6 15 6 10M10 20h4", news: "M5 4.5h14v15H5zM8.5 9h7M8.5 12.5h7M8.5 16h4",
    cal: "M4 6h16v14H4zM4 10h16M8 3.5V7M16 3.5V7", plus: "M12 5v14M5 12h14", x: "M6 6l12 12M18 6L6 18", ext: "M8 16L17 7M9.5 7H17v7.5", pen: "M4 20h4L19 9l-4-4L4 16zM13 7l4 4",
    search: "M11 4.5a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13zM16 16l4.5 4.5", up: "M6 15l6-6 6 6", down: "M6 9l6 6 6-6", left: "M15 5l-7 7 7 7", right: "M9 5l7 7-7 7",
    more: "M5 12h.01M12 12h.01M19 12h.01", table: "M4 6h16M4 12h16M4 18h16", candles: "M7 4v3M7 14v5M5 7h4v7H5zM17 5v4M17 16v3M15 9h4v7h-4z", check: "M5 12.5l4.5 4.5L19 7.5",
    trash: "M5 7h14M10 7V4.5h4V7M7 7l.8 12.5h8.4L17 7", chart: "M4 19.5h16M6 15l4-5 3.5 3L19 6", grip: "M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01", list: "M8.5 6H20M8.5 12H20M8.5 18H20M4 6h.01M4 12h.01M4 18h.01",
};
const Icon = memo(({ n, s = 16, fill, className }) => (
    <svg width={s} height={s} viewBox="0 0 24 24" fill={fill ? "currentColor" : "none"} stroke="currentColor" strokeLinecap="round" strokeLinejoin="round"
        strokeWidth={n === "more" || n === "grip" ? 2.6 : 1.7} aria-hidden="true" className={className}><path d={P[n]} /></svg>
));

// ═══════════════════════════════════════════════════════════════
//  STYLES — one sheet, themed by CSS variables
// ═══════════════════════════════════════════════════════════════
const cssVars = (T, dark) => `.w9{--bg:${T.bg};--panel:${T.card};--raise:${T.surface};--line:${T.border};--soft:${T.borderSubtle ?? T.border};--tx:${T.text};--sub:${dark ? "#94a8bf" : T.subtext};--mute:${T.muted ?? T.subtext};--fill:${dark ? "rgba(148,163,184,.10)" : T.mutedFill ?? T.hover};--hov:${dark ? "#142136" : "#f7f6f2"};--sel:${dark ? "#15263f" : "#edf1f7"};--acc:${T.accent};--on:${dark ? "#081222" : "#fff"};--pos:${T.posText ?? T.pos};--neg:${T.negText ?? T.neg};--gold:${T.gold ?? T.amber};--ring:${dark ? "rgba(96,165,250,.28)" : "rgba(30,58,99,.16)"};--pop:${T.shadowLg ?? "0 16px 40px rgba(0,0,0,.2)"};--elev:${T.shadowMd ?? "none"};color-scheme:${dark ? "dark" : "light"}}`;
const CSS = `
.w9,.w9 *{box-sizing:border-box}
.w9{flex:1;min-height:0;min-width:0;height:100%;display:flex;padding:12px;background:var(--bg);color:var(--tx);font:400 13px/1.4 ${FONT};font-variant-numeric:tabular-nums;-webkit-font-smoothing:antialiased;position:relative}
:where(.w9) :where(button,input,select){font:inherit;color:inherit;letter-spacing:inherit}
:where(.w9) button{background:none;border:0;padding:0;cursor:pointer}
.w9 button:disabled{opacity:.45;cursor:default}
.w9 svg{display:block;flex-shrink:0}
.w9 :focus:not(:focus-visible){outline:0}
.w9 :focus-visible:not(input){outline:2px solid var(--acc);outline-offset:1px}
.w9 .pos{color:var(--pos)}.w9 .neg{color:var(--neg)}.w9 .sub{color:var(--sub)}
.w9 .trunc{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.w9 .scroll{overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:var(--line) transparent}
.w9-shell{flex:1;min-width:0;display:flex;background:var(--panel);border:1px solid var(--line);border-radius:12px;overflow:hidden;box-shadow:var(--elev);position:relative}
.w9-main{flex:1;min-width:0;display:flex;flex-direction:column;position:relative}
/* controls */
.w9-b{height:32px;min-width:32px;padding:0 10px;border-radius:7px;display:inline-flex;align-items:center;justify-content:center;gap:7px;font-weight:500;white-space:nowrap;color:var(--sub);flex-shrink:0;transition:background-color .1s,color .1s}
.w9-b:hover:not(:disabled),.w9-b[aria-expanded=true]{background:var(--fill);color:var(--tx)}
.w9-b.ic{padding:0}
.w9-b.on{background:var(--sel);color:var(--acc)}
.w9-b.pri{background:var(--acc);color:var(--on);font-weight:600;padding:0 13px 0 10px}
.w9-b.pri:hover:not(:disabled){filter:brightness(1.18)}
.w9-b.line{border:1px solid var(--line);color:var(--tx)}
.w9-seg{display:inline-flex;padding:2px;border-radius:8px;background:var(--fill);flex-shrink:0}
.w9-seg button{height:28px;padding:0 11px;border-radius:6px;font-weight:500;color:var(--sub);display:inline-flex;align-items:center;gap:6px;white-space:nowrap}
.w9-seg button:hover{color:var(--tx)}
.w9-seg button[aria-pressed=true],.w9-seg button[aria-selected=true]{background:var(--panel);color:var(--tx);box-shadow:0 1px 2px rgba(18,22,31,.14)}
.w9-find{display:flex;align-items:center;gap:7px;height:32px;padding:0 8px 0 10px;border-radius:7px;background:var(--fill);color:var(--mute);width:190px;min-width:90px;flex-shrink:1;border:1px solid transparent;cursor:text}
.w9-find:focus-within{border-color:var(--acc);background:var(--panel);box-shadow:0 0 0 3px var(--ring)}
.w9-find input{flex:1;min-width:0;border:0;background:none;color:var(--tx);padding:0;outline:0}
.w9 input:focus{outline:0}
.w9 input::placeholder{color:var(--mute);opacity:1}
.w9-in{width:100%;height:36px;padding:0 11px;border:1px solid var(--line);border-radius:7px;background:var(--panel);color:var(--tx)}
.w9-in:focus{border-color:var(--acc);box-shadow:0 0 0 3px var(--ring);outline:0}
.w9-pop{position:absolute;z-index:60;top:calc(100% + 6px);right:0;background:var(--raise);border:1px solid var(--line);border-radius:10px;box-shadow:var(--pop);animation:w9in .12s ease-out}
.w9-menu{padding:5px;min-width:236px;white-space:nowrap}
.w9-menu button{display:flex;align-items:center;gap:9px;width:100%;height:33px;padding:0 9px;border-radius:6px;text-align:left;color:var(--tx)}
.w9-menu button:hover,.w9-menu button:focus-visible{background:var(--fill)}
.w9-menu button svg{color:var(--mute)}
.w9-menu .hd{padding:8px 9px 4px;font-size:12px;color:var(--mute)}
.w9-menu hr{border:0;border-top:1px solid var(--soft);margin:5px 0}
@keyframes w9in{from{opacity:0;transform:translateY(-3px)}}
@keyframes w9spin{to{transform:rotate(360deg)}}
@keyframes w9pulse{50%{opacity:.45}}
@keyframes w9up{from{transform:translateY(24px);opacity:0}}
.w9 .spin{animation:w9spin .8s linear infinite}
.w9-sk{background:var(--fill);border-radius:5px;animation:w9pulse 1.4s ease-in-out infinite}
/* rail */
.w9-rail{width:228px;flex-shrink:0;border-right:1px solid var(--line);display:flex;flex-direction:column;min-height:0;background:var(--panel)}
.w9-rail header{display:flex;align-items:center;justify-content:space-between;height:52px;padding:0 10px 0 16px;flex-shrink:0;font-weight:600;font-size:14px}
.w9-rail .scroll{flex:1;padding:0 8px 10px}
.w9-li{display:flex;align-items:center;gap:8px;min-height:36px;padding:0 6px 0 10px;border-radius:7px;cursor:pointer;color:var(--sub);position:relative;margin-bottom:1px}
.w9-li:hover{background:var(--fill)}
.w9-li.on{background:var(--sel);color:var(--tx);font-weight:600}
.w9-li .nm{flex:1;text-align:left;height:36px}
.w9-li .meta{display:flex;gap:8px;font-weight:400;font-size:12px;color:var(--mute)}
.w9-li .acts{display:none;align-items:center;color:var(--mute)}
.w9-li .acts button{width:24px;height:26px;display:flex;align-items:center;justify-content:center;border-radius:5px;touch-action:none}
.w9-li .acts button:hover{color:var(--tx);background:var(--panel)}
.w9-li.drag{background:var(--fill);box-shadow:var(--pop);z-index:2}
@media(hover:hover){.w9-li:hover .acts,.w9-li:focus-within .acts,.w9-li.drag .acts{display:flex}.w9-li:hover .meta,.w9-li:focus-within .meta{display:none}}
.w9-rail .foot{padding:10px;border-top:1px solid var(--soft)}
/* toolbar */
.w9-bar{display:flex;align-items:center;gap:6px;height:52px;padding:0 12px;flex-shrink:0}
.w9-bar h1{font-size:18px;font-weight:600;letter-spacing:-.015em;margin:0 0 0 4px;max-width:280px}
.w9-bar .gap{flex:1}
/* summary */
.w9-sum{display:flex;align-items:stretch;padding:2px 16px 12px;flex-shrink:0;gap:28px}
.w9-fig{flex:0 1 auto;min-width:104px;white-space:nowrap}
.w9-fig .l{font-size:12px;color:var(--sub)}
.w9-fig .v{font-size:22px;line-height:28px;font-weight:600;letter-spacing:-.02em}
.w9-fig .s{font-size:12px;color:var(--sub)}
.w9-map{flex:1;min-width:0;position:relative;height:68px}
.w9-map svg{overflow:visible;cursor:pointer}
.w9-map .ax{stroke:var(--line);stroke-width:1}
.w9-map text{font-size:11px;fill:var(--mute)}
.w9-map .d1{fill:var(--mute)}.w9-map .d2{fill:var(--pos)}.w9-map .d3{fill:var(--gold)}.w9-map .d4{fill:var(--neg)}.w9-map .d0{fill:var(--line)}
.w9-map .dim{opacity:.16}
.w9-key{position:absolute;left:0;top:0;display:flex;gap:12px;font-size:11.5px;color:var(--sub);pointer-events:none}
.w9-map .hit{fill:none;stroke:var(--tx);stroke-width:1.5}
.w9-tip{position:absolute;pointer-events:none;z-index:5;background:var(--tx);color:var(--panel);border-radius:6px;padding:3px 8px;font-size:12px;white-space:nowrap;transform:translate(-50%,-100%)}
/* lenses */
.w9-lens{display:flex;gap:6px;align-items:center;padding:8px 14px;flex-shrink:0;overflow-x:auto;scrollbar-width:none;mask-image:linear-gradient(90deg,#000 calc(100% - 28px),transparent)}
.w9-lens::-webkit-scrollbar{display:none}
.w9-chip{height:28px;padding:0 10px;border-radius:14px;border:1px solid var(--line);display:inline-flex;align-items:center;gap:7px;white-space:nowrap;color:var(--tx);flex-shrink:0;font-size:12.5px}
.w9-chip b{font-weight:500;color:var(--mute)}
.w9-chip:hover:not(:disabled){border-color:var(--mute)}
.w9-chip[aria-pressed=true]{background:var(--acc);border-color:var(--acc);color:var(--on)}
.w9-chip[aria-pressed=true] b{color:inherit;opacity:.75}
.w9-pick{height:30px;margin:0 14px 0 6px;padding:0 4px 0 8px;border:1px solid var(--line);border-radius:7px;background:var(--panel);font-weight:500;flex-shrink:0}
/* table */
.w9-tb{flex:1;min-height:0;position:relative;border-top:1px solid var(--line)}
.w9-tb.scroll{overscroll-behavior:auto contain}
.w9-r,.w9-h{display:grid;align-items:center;column-gap:16px;padding-right:16px;min-width:100%}
.w9-h{position:sticky;top:0;z-index:4;height:34px;background:var(--panel);box-shadow:0 1px 0 var(--line);font-size:12px;color:var(--sub)}
.w9-h>div{display:flex;height:100%;align-items:center;min-width:0}
.w9-h button{display:inline-flex;align-items:center;gap:3px;height:100%;color:inherit;white-space:nowrap}
.w9-h button:hover{color:var(--tx)}
.w9-h .act{color:var(--tx);font-weight:600}
.w9 .rt{text-align:right;justify-content:flex-end}
.w9-r{--row:var(--panel);background:var(--row);height:var(--rh);border-bottom:1px solid var(--soft);cursor:pointer;white-space:nowrap;position:relative}
.w9-r:hover{--row:var(--hov)}
.w9-r[aria-selected=true]{--row:var(--sel)}
.w9-stk{position:sticky;left:0;z-index:2;background:var(--row,var(--panel));height:100%;display:flex;align-items:center;gap:6px;padding:0 8px 0 10px;min-width:0}
.w9-h .w9-stk{z-index:5;background:var(--panel);padding-left:42px}
.w9-scrolled .w9-stk{box-shadow:1px 0 0 var(--line)}
.w9-r[aria-selected=true] .w9-stk::before{content:"";position:absolute;left:0;top:0;bottom:0;width:3px;background:var(--acc)}
.w9-star{width:26px;height:26px;border-radius:6px;display:inline-flex;align-items:center;justify-content:center;color:var(--mute);flex-shrink:0;opacity:.45}
.w9-star:hover,.w9-r:hover .w9-star{opacity:1}
.w9-star.on{color:var(--gold);opacity:1}
.w9-tk{font-weight:600;font-size:13.5px;letter-spacing:.005em;color:var(--tx)}
.w9-nm{font-size:12px;color:var(--sub);line-height:16px}
.w9-due{font-size:11.5px;color:var(--gold);font-weight:500;white-space:nowrap;flex-shrink:0}
.w9-rs{display:flex;align-items:center;gap:8px;font-weight:600}
.w9-rs i{width:30px;height:3px;border-radius:2px;background:var(--fill);overflow:hidden}
.w9-rs i::after{content:"";display:block;height:100%;width:calc(var(--v)*1%);background:var(--c);border-radius:2px}
.w9-st::before{content:"";display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--c);margin-right:7px}
.w9-rng{display:flex;align-items:center;gap:13px}
.w9-rng i{position:relative;width:62px;height:3px;border-radius:2px;background:var(--fill)}
.w9-rng i::after{content:"";position:absolute;top:-3px;left:calc(var(--v)*1% - 4.5px);width:9px;height:9px;border-radius:50%;background:var(--sub);border:1.5px solid var(--row,var(--panel))}
.w9-rng.hi i::after{background:var(--pos)}
.w9-sp path{fill:none;stroke-width:1.4;stroke-linejoin:round;stroke-linecap:round}
.w9-sp.pos path{stroke:var(--pos)}.w9-sp.neg path{stroke:var(--neg)}
.w9-acts{position:sticky;right:0;z-index:2;display:flex;align-items:center;gap:2px;height:100%;padding-left:6px;background:var(--row);opacity:0}
.w9-r:hover .w9-acts,.w9-r:focus-within .w9-acts{opacity:1}
.w9-acts button{width:26px;height:26px;border-radius:6px;display:flex;align-items:center;justify-content:center;color:var(--sub)}
.w9-acts button:hover{background:var(--fill);color:var(--tx)}
.w9-g{position:sticky;left:0;height:36px;display:flex;align-items:center;gap:14px;padding:0 16px;background:var(--panel);border-bottom:1px solid var(--soft);font-size:12.5px;color:var(--sub);width:var(--vw)}
.w9-g b{font-weight:600;color:var(--tx);font-size:13px}
.w9-foot{height:32px;flex-shrink:0;border-top:1px solid var(--line);display:flex;align-items:center;gap:18px;padding:0 16px;font-size:12px;color:var(--sub);white-space:nowrap;overflow:hidden}
.w9 kbd{font:inherit;font-size:11px;border:1px solid var(--line);border-radius:4px;padding:0 5px;margin-right:3px;color:var(--tx)}
/* chart grid */
.w9-cards{display:grid;gap:0;border-bottom:1px solid var(--soft)}
.w9-card{height:236px;padding:12px 14px 8px;border-right:1px solid var(--soft);cursor:pointer;display:flex;flex-direction:column;min-width:0;position:relative;--row:var(--panel)}
.w9-card:hover{background:var(--hov);--row:var(--hov)}
.w9-card[aria-selected=true]{background:var(--sel);box-shadow:inset 0 3px 0 var(--acc)}
.w9-card .top{display:flex;align-items:baseline;gap:8px}
.w9-ch{position:relative;touch-action:pan-y}
.w9-ch .u{stroke:var(--pos);fill:var(--pos)}.w9-ch .dn{stroke:var(--neg);fill:var(--neg)}
.w9-ch .vu{fill:var(--pos);opacity:.32}.w9-ch .vd{fill:var(--neg);opacity:.32}
.w9-ch .ma{fill:none;stroke:var(--gold);stroke-width:1.3}
.w9-ch .gl{stroke:var(--soft)}.w9-ch .pv{stroke:var(--acc);stroke-dasharray:4 3;opacity:.7}
.w9-ch text{font-size:10.5px;fill:var(--mute)}.w9-ch .lb{fill:var(--acc)}
.w9-ch .xh{stroke:var(--mute);stroke-dasharray:2 2}
/* side panel */
.w9-side{width:388px;flex-shrink:0;border-left:1px solid var(--line);display:flex;flex-direction:column;min-height:0;background:var(--panel)}
.w9-side.float{position:absolute;top:0;right:0;bottom:0;z-index:30;box-shadow:var(--pop);width:min(388px,100%)}
.w9-side>.tabs{height:52px;display:flex;align-items:center;gap:8px;padding:0 10px 0 14px;flex-shrink:0}
.w9-side>.tabs .w9-seg{flex:1}.w9-side>.tabs .w9-seg button{flex:1;justify-content:center;padding:0 6px}
.w9-new{min-width:16px;height:16px;border-radius:8px;padding:0 4px;background:var(--acc);color:var(--on);font-size:10.5px;font-weight:600;line-height:16px;text-align:center}
.w9-pane{flex:1;min-height:0}
.w9-sec{padding:14px 16px;border-top:1px solid var(--soft)}
.w9-sec h3{font-size:13px;font-weight:600;margin:0;display:flex;align-items:center;justify-content:space-between;gap:8px}
.w9-sec h3 span{font-weight:400;color:var(--sub);font-size:12px}
.w9-kv{display:grid;grid-template-columns:1fr auto;gap:0 12px;margin-top:6px}
.w9-kv>*{padding:5px 0;line-height:18px}
.w9-kv>:nth-child(odd){color:var(--sub)}.w9-kv>:nth-child(even){text-align:right;font-weight:500}
.w9-ret{display:grid;grid-template-columns:repeat(5,1fr);margin-top:12px}
.w9-ret div{font-weight:600}.w9-ret small{display:block;font-size:11.5px;font-weight:400;color:var(--sub)}
.w9-lad{margin-top:8px}
.w9-lad>div{display:grid;grid-template-columns:1fr auto 62px;gap:10px;height:27px;align-items:center;padding:0 8px;margin:0 -8px;border-radius:5px}
.w9-lad>div>:nth-child(n+2){text-align:right}
.w9-lad .now{background:var(--sel);box-shadow:inset 3px 0 0 var(--acc);font-weight:600;height:30px}
.w9-scores{display:flex;align-items:center;gap:20px;margin-top:10px}
.w9-scores .all{text-align:center;width:62px}.w9-scores .all b{display:block;font-size:30px;line-height:32px;font-weight:600;letter-spacing:-.02em}.w9-scores .all small{font-size:12px;color:var(--sub)}
.w9-scores .sc{display:grid;grid-template-columns:54px 1fr 24px;gap:10px;align-items:center;height:21px;font-size:12.5px;text-align:left}.w9-scores .sc>:last-child{text-align:right;font-weight:500}
.w9-scores i{height:4px;border-radius:2px;background:var(--fill);overflow:hidden}.w9-scores i::after{content:"";display:block;height:100%;width:calc(var(--v)*1%);background:var(--c)}
.w9-facts{display:grid;grid-template-columns:1fr 1fr;column-gap:24px;margin-top:10px}
.w9-facts>div{display:flex;justify-content:space-between;gap:8px;padding:4px 0;white-space:nowrap}.w9-facts b{font-weight:500}
.w9-flags{margin-top:11px;padding:8px 11px;border-radius:7px;background:color-mix(in srgb,var(--neg) 9%,transparent)}.w9-flags b{color:var(--neg);font-weight:600}
.w9-chk{display:grid;grid-template-columns:1fr 1fr;gap:6px 14px;margin-top:9px}
.w9-chk div{display:flex;align-items:center;gap:7px;white-space:nowrap;font-size:12.5px}
.w9-chk .no{color:var(--sub)}
.w9-q{width:100%;border-collapse:collapse;margin-top:6px;font-size:12.5px}
.w9-q th{font-weight:400;color:var(--sub);font-size:12px;text-align:right;padding:4px 0}
.w9-q td{text-align:right;padding:5px 0;border-top:1px solid var(--soft)}
.w9-q :is(th,td):first-child{text-align:left}
.w9-n{display:block;width:100%;text-align:left;padding:11px 16px;border-bottom:1px solid var(--soft);cursor:pointer;position:relative}
.w9-n:hover{background:var(--hov)}
.w9-n .cat{font-size:12px;color:var(--sub)}.w9-n .cat.hot{color:var(--acc);font-weight:500}
.w9-n p{margin:3px 0 0;color:var(--sub);line-height:1.45;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}
.w9-n .dot{position:absolute;left:6px;top:18px;width:5px;height:5px;border-radius:50%;background:var(--acc)}
.w9-dayh{position:sticky;top:0;z-index:2;background:var(--panel);padding:12px 16px 7px;font-weight:600;font-size:12.5px;border-bottom:1px solid var(--soft);display:flex;justify-content:space-between}
.w9-dayh span{font-weight:400;color:var(--sub)}
.w9-empty{padding:56px 28px;text-align:center;color:var(--sub);display:flex;flex-direction:column;align-items:center;gap:6px;white-space:normal}
.w9-empty b{font-size:15px;font-weight:600;color:var(--tx)}
.w9-empty .w9-b{margin-top:10px}
.w9-toast{position:absolute;left:50%;bottom:46px;transform:translateX(-50%);z-index:80;background:var(--tx);color:var(--panel);border-radius:9px;padding:0 6px 0 14px;min-height:40px;display:flex;align-items:center;gap:12px;box-shadow:var(--pop);max-width:calc(100% - 24px)}
.w9-toast button{height:28px;padding:0 10px;font-weight:600;border-radius:6px;text-decoration:underline;text-underline-offset:3px}
.w9-sug button{display:flex;align-items:center;gap:10px;width:100%;padding:7px 9px;border-radius:6px;text-align:left}
.w9-sug button.hi{background:var(--fill)}
/* phone */
.w9.ph{padding:0}
.w9.ph .w9-shell{border:0;border-radius:0;box-shadow:none}
.w9.ph input,.w9.ph select{font-size:16px}
.w9.ph .w9-bar{height:54px;padding:0 8px;gap:2px}
.w9.ph .w9-b{height:40px;min-width:40px}
.w9.ph .w9-b.pri{padding:0}
.w9-tabs{display:flex;gap:4px;overflow-x:auto;scrollbar-width:none;padding:0 12px 8px;flex-shrink:0}
.w9-tabs::-webkit-scrollbar{display:none}
.w9-tabs button{height:34px;padding:0 13px;border-radius:17px;white-space:nowrap;color:var(--sub);flex-shrink:0}
.w9-tabs button[aria-selected=true]{background:var(--acc);color:var(--on);font-weight:600}
.w9-p{height:66px;display:grid;grid-template-columns:34px minmax(0,1fr) 72px auto;column-gap:10px;align-items:center;padding:0 14px 0 6px;border-bottom:1px solid var(--soft);cursor:pointer}
.w9-p:active{background:var(--hov)}
.w9-p .w9-star{width:34px;height:44px}
.w9-p .r{text-align:right;min-width:84px;white-space:nowrap}
.w9-back{position:fixed;inset:0;z-index:210;background:rgba(4,9,18,.5)}
.w9-sheet{position:fixed;left:0;right:0;bottom:0;z-index:220;max-height:90dvh;background:var(--raise);border-radius:16px 16px 0 0;display:flex;flex-direction:column;animation:w9up .2s cubic-bezier(.2,.8,.2,1);padding-bottom:env(safe-area-inset-bottom,0px);overflow:hidden}
.w9-sheet.full{height:90dvh}
.w9-sheet .w9-side{width:100%;border:0;flex:1}
.w9-sheet .w9-rail{width:100%;border:0;flex:1}
.w9-sheet .w9-li{min-height:46px}.w9-sheet .w9-li .nm{height:46px}
.w9-sheet .w9-li .acts{display:flex}.w9-sheet .w9-li .acts button{width:36px;height:40px}
.w9-psum{display:flex;gap:16px;padding:2px 14px 10px;color:var(--sub);font-size:12.5px;white-space:nowrap;overflow:hidden;flex-shrink:0}
.w9-psum b{color:var(--tx);font-weight:600}
@media(prefers-reduced-motion:reduce){.w9 *{animation:none!important;transition:none!important}}
`;

// ═══════════════════════════════════════════════════════════════
//  HOOKS
// ═══════════════════════════════════════════════════════════════
function useWidth() {
    const [w, setW] = useState(0), ro = useRef(null);
    const ref = useCallback(el => {
        ro.current?.disconnect();
        if (!el) return;
        setW(Math.round(el.clientWidth));
        if (typeof ResizeObserver === "undefined") return;
        ro.current = new ResizeObserver(() => setW(Math.round(el.clientWidth)));
        ro.current.observe(el);
    }, []);
    return [ref, w];
}
function usePref(key, init) {
    const [v, setV] = useState(() => lsGet(`wl9_${key}`) ?? init);
    const set = useCallback(x => setV(p => { const n = typeof x === "function" ? x(p) : x; lsSet(`wl9_${key}`, n); return n; }), [key]);
    return [v, set];
}
// Closes on outside click or Escape.
function useDismiss(open, close) {
    const ref = useRef(null), cb = useRef(close);
    cb.current = close;
    useEffect(() => {
        if (!open) return;
        const down = e => { if (ref.current && !ref.current.contains(e.target)) cb.current(); };
        const key = e => { if (e.key === "Escape") { e.stopPropagation(); cb.current(); } };
        document.addEventListener("pointerdown", down, true);
        document.addEventListener("keydown", key, true);
        return () => { document.removeEventListener("pointerdown", down, true); document.removeEventListener("keydown", key, true); };
    }, [open]);
    return ref;
}
// Which items (each { h }) are on screen. Re-renders only when that range changes.
function useWindowed(items) {
    const el = useRef(null);
    const tops = useMemo(() => { const a = new Array(items.length + 1); a[0] = 0; for (let i = 0; i < items.length; i++) a[i + 1] = a[i] + items[i].h; return a; }, [items]);
    const [range, setRange] = useState([0, 30]);
    const calc = useCallback(() => {
        const e = el.current; if (!e) return;
        const at = y => { let lo = 0, hi = tops.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (tops[m + 1] <= y) lo = m + 1; else hi = m; } return lo; };
        const a = Math.max(0, at(e.scrollTop - 260)), b = Math.min(items.length, at(e.scrollTop + e.clientHeight + 260) + 1);
        setRange(r => (r[0] === a && r[1] === b ? r : [a, b]));
        e.classList.toggle("w9-scrolled", e.scrollLeft > 2);
    }, [tops, items.length]);
    useLayoutEffect(() => {
        const e = el.current; if (!e) return;
        calc();
        e.addEventListener("scroll", calc, { passive: true });
        const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(calc) : null;
        ro?.observe(e);
        return () => { e.removeEventListener("scroll", calc); ro?.disconnect(); };
    }, [calc]);
    const reveal = useCallback((i, head = 0) => {
        const e = el.current; if (!e || i < 0) return;
        if (tops[i] < e.scrollTop) e.scrollTop = Math.max(0, tops[i]);
        else if (tops[i + 1] + head > e.scrollTop + e.clientHeight) e.scrollTop = tops[i + 1] + head - e.clientHeight;
    }, [tops]);
    const a = Math.min(range[0], items.length), b = Math.min(range[1], items.length);
    return { el, a, b, before: tops[a], after: tops[items.length] - tops[b], reveal };
}

// ═══════════════════════════════════════════════════════════════
//  SMALL PIECES
// ═══════════════════════════════════════════════════════════════
const STAGE_COLOR = { 1: "var(--mute)", 2: "var(--pos)", 3: "var(--gold)", 4: "var(--neg)" };
const Stage = ({ n }) => (n ? <span className="w9-st" style={{ "--c": STAGE_COLOR[n] }}>Stage {n}</span> : <span className="sub">{DASH}</span>);
const Rs = ({ v, lo = 50, hi = 80 }) => (v == null ? <span className="sub">{DASH}</span> :
    <span className="w9-rs" style={{ "--v": v, "--c": v >= hi ? "var(--pos)" : v >= lo ? "var(--gold)" : "var(--neg)" }}>{String(v).padStart(2, "\u2007")}<i /></span>);
const Spark = ({ s, w = 72 }) => (s ? <svg className={`w9-sp ${s.up ? "pos" : "neg"}`} width={w} height="24" viewBox="0 0 72 24" aria-hidden="true"><path d={s.d} /></svg> : <span style={{ width: w }} />);
const Star = ({ m, onStar }) => (
    <button className={`w9-star${m.star ? " on" : ""}`} tabIndex={-1} aria-pressed={m.star} aria-label={`${m.star ? "Unstar" : "Star"} ${m.t}`}
        onClick={e => { e.stopPropagation(); onStar(m.t, !m.star); }}><Icon n="star" s={15} fill={m.star} /></button>
);
const Due = ({ date }) => {
    const d = daysTo(date);
    return d != null && d >= 0 && d <= 14 ? <span className="w9-due" title={`Results on ${fDate(date, true)}`}>Results {d === 0 ? "today" : d === 1 ? "tomorrow" : `${d}d`}</span> : null;
};
const Range = ({ m }) => {
    if (m.fh == null) return <span className="sub">{DASH}</span>;
    const v = m.hi > m.lo && m.px != null ? Math.max(0, Math.min(100, ((m.px - m.lo) / (m.hi - m.lo)) * 100)) : null;
    return (
        <span className={`w9-rng${m.fh >= -5 ? " hi" : ""}`} title={`Low ${fPrice(m.lo)}, high ${fPrice(m.hi)}`}>
            {v != null && <i style={{ "--v": v }} />}<span className={m.fh >= -5 ? "pos" : "sub"}>{Math.round(m.fh) >= 0 ? "High" : fPct(m.fh)}</span>
        </span>
    );
};

// ═══════════════════════════════════════════════════════════════
//  COLUMNS — `w` is the minimum width; spare room is shared in proportion
// ═══════════════════════════════════════════════════════════════
const pctCol = (label, dp, w, title) => ({ label, w, rt: 1, title, cell: (m, k) => <span className={tone(m[k], dp)}>{fPct(m[k], dp)}</span> });
const fNum = (v, dp = 1) => (v == null ? DASH : IN_DP[dp].format(v));
const numCol = (label, dp, w, title, suf = "") => ({ label, w, rt: 1, title, cell: (m, k) => (m[k] == null ? <span className="sub">{DASH}</span> : `${fNum(m[k], dp)}${suf}`) });
const COLS = {
    t: { label: "Stock", w: 210 },
    px: { label: "Price", w: 88, rt: 1, cell: m => <span style={{ fontWeight: 500 }}>{fPrice(m.px)}</span> },
    d1: pctCol("1D", 2, 60, "Change since the previous close"),
    w1: pctCol("1W", 1, 56),
    spark: { label: "3M trend", w: 76, nosort: 1, cell: m => <Spark s={m.spark} /> },
    rs: { label: "RS", w: 62, title: "Relative strength rating, 1 to 99", cell: m => <Rs v={m.rs} /> },
    stage: { label: "Stage", w: 70, cell: m => <Stage n={m.stage} /> },
    r3: pctCol("3M", 0, 50), r6: pctCol("6M", 0, 50), r12: pctCol("12M", 0, 52),
    fh: { label: "52W range", w: 116, title: "Sorts by distance from the 52-week high", cell: m => <Range m={m} /> },
    cap: { label: "Market cap", w: 98, rt: 1, cell: m => <span className="sub">{fCap(m.cap)}</span> },
    v50: pctCol("vs 50 DMA", 1, 74), v150: pctCol("vs 150 DMA", 1, 78), v200: pctCol("vs 200 DMA", 1, 78),
    vp: pctCol("vs 20W high", 1, 78, "Distance from the 20-week high (pivot)"),
    fl: pctCol("From 52W low", 0, 88),
    rv: { label: "Rel. volume", w: 76, rt: 1, cell: m => (m.rv == null ? DASH : <span style={{ fontWeight: m.rv >= 1.5 ? 600 : 400 }}>{m.rv.toFixed(1)}×</span>) },
    ind: { label: "Industry", w: 150, cell: m => <span className="trunc sub" style={{ display: "block" }} title={m.ind || undefined}>{m.ind || DASH}</span> },
lq: { label: "Quarter", w: 66, cell: m => <span className="sub">{fQuarter(m.lq)}</span> },
    pe: numCol("P/E", 1, 52, "Price to earnings, trailing twelve months"),
    pei: { label: "vs industry P/E", w: 98, rt: 1, title: "P/E against the median of its industry", cell: m => <span>{fPct(m.pei)}</span> },
    peg: numCol("PEG", 2, 44), roe: numCol("ROE", 1, 54, "Return on equity", "%"), roce: numCol("ROCE", 1, 54, "Return on capital employed", "%"),
    opm: numCol("Op. margin", 1, 72, "Operating margin", "%"), de: numCol("Debt/equity", 2, 76),
    pro: numCol("Promoter", 1, 66, "Promoter holding", "%"), proc: { ...pctCol("Promoter 1Y", 1, 82, "Change in promoter holding over a year, in percentage points"), cell: m => <span className={tone(m.proc, 1)}>{m.proc == null ? DASH : fPct(m.proc, 1).replace("%", "")}</span> },
    score: { label: "Score", w: 66, title: "Overall score out of 100: quality, growth, value and financial health", cell: m => <Rs v={m.score == null ? null : Math.round(m.score)} lo={35} hi={60} /> },
    nf: { label: "Flags", w: 42, rt: 1, title: "Red flags", cell: m => (m.nf ? <span className="neg" style={{ fontWeight: 600 }} title={m.f.flags.map(flagText).join(", ")}>{m.nf}</span> : <span className="sub">{DASH}</span>) },
    s3: pctCol("Sales 3Y", 0, 64, "Sales growth a year, compounded over three years"), p3: pctCol("Profit 3Y", 0, 66, "Profit growth a year, compounded over three years"),
    sy: pctCol("Sales YoY", 0, 72), sq: pctCol("Sales QoQ", 0, 74), py: pctCol("Profit YoY", 0, 74), pq: pctCol("Profit QoQ", 0, 76),
    res: { label: "Next results", w: 84, rt: 1, cell: m => { const d = daysTo(m.res); return <span style={d != null && d <= 14 ? { color: "var(--gold)", fontWeight: 500 } : undefined}>{fDate(m.res)}</span>; } },
};
const SETS = {
    overview: { label: "Overview", cols: ["t", "px", "d1", "spark", "rs", "stage", "w1", "r3", "r6", "r12", "fh", "cap"] },
    technical: { label: "Technical", cols: ["t", "px", "d1", "rs", "stage", "v50", "v150", "v200", "vp", "fh", "fl", "rv"] },
    growth: { label: "Growth", cols: ["t", "px", "d1", "lq", "sy", "sq", "py", "pq", "s3", "p3", "roe", "pe", "res"] },
    fundamentals: { label: "Fundamentals", cols: ["t", "px", "d1", "score", "nf", "pe", "pei", "peg", "roe", "roce", "opm", "de", "pro", "proc", "cap"] },
};
const GAP = 16;
const gridOf = cols => cols.map(k => (k === "t" ? `minmax(${COLS.t.w}px,${COLS.t.w * 1.25}fr)` : `minmax(${COLS[k].w}px,${COLS[k].w}fr)`)).join(" ") + " 60px";
const minWidthOf = cols => cols.reduce((a, k) => a + COLS[k].w + GAP, 0) + 60 + 16;

const Row = memo(({ m, cols, grid, h, selected, onOpen, onStar, onRemove }) => (
    <div role="row" className="w9-r" aria-selected={selected} tabIndex={selected ? 0 : -1} style={{ gridTemplateColumns: grid, "--rh": `${h}px` }} onClick={() => onOpen(m.t)}>
        {cols.map(k => (k === "t" ? (
            <div role="rowheader" key={k} className="w9-stk">
                <Star m={m} onStar={onStar} />
                <div style={{ minWidth: 0 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}><span className="w9-tk trunc">{m.t}</span><Due date={m.res} /></div>
                    {h > 40 && <div className="w9-nm trunc" title={m.name}>{m.pending ? "Loading…" : m.name || "\u00a0"}</div>}
                </div>
            </div>
        ) : <div role="gridcell" key={k} className={COLS[k].rt ? "rt" : undefined} style={{ minWidth: 0 }}>{COLS[k].cell(m, k)}</div>))}
        <div className="w9-acts" role="gridcell">
            <button tabIndex={-1} title="Set an alert" aria-label={`Set an alert for ${m.t}`} onClick={e => { e.stopPropagation(); openAlertDialog(m.t); }}><Icon n="bell" s={15} /></button>
            <button tabIndex={-1} title="Remove from this list" aria-label={`Remove ${m.t} from this list`} onClick={e => { e.stopPropagation(); onRemove(m.t); }}><Icon n="x" s={14} /></button>
        </div>
    </div>
));

const HeadRow = memo(({ cols, grid, sort, onSort }) => (
    <div role="row" className="w9-h" style={{ gridTemplateColumns: grid }}>
        {cols.map(k => {
            const c = COLS[k], on = sort.k === k;
            return (
                <div key={k} role="columnheader" title={c.title} aria-sort={on ? (sort.asc ? "ascending" : "descending") : undefined}
                    className={`${k === "t" ? "w9-stk" : ""}${c.rt ? " rt" : ""}`}>
                    {c.nosort ? c.label : <button className={on ? "act" : undefined} onClick={() => onSort(k)}>
                        {c.rt && on && <Icon n={sort.asc ? "up" : "down"} s={12} />}{c.label}{!c.rt && on && <Icon n={sort.asc ? "up" : "down"} s={12} />}
                    </button>}
                </div>
            );
        })}
        <div />
    </div>
));

// Phone row. The small figure beside the ticker follows whatever the list is sorted by.
const PhoneRow = memo(({ m, sortKey, onOpen, onStar }) => {
    const c = COLS[sortKey], show = c && !["t", "px", "d1", "rs", "spark", "ind", "lq"].includes(sortKey);
    return (
        <div role="button" tabIndex={0} className="w9-p" onClick={() => onOpen(m.t)} onKeyDown={e => { if (e.key === "Enter") onOpen(m.t); }}>
            <Star m={m} onStar={onStar} />
            <div style={{ minWidth: 0 }}>
                <div style={{ display: "flex", gap: 8, alignItems: "baseline" }}>
                    <span className="w9-tk trunc" style={{ fontSize: 14.5 }}>{m.t}</span>
                    {!show && m.rs != null && <span className="sub" style={{ fontSize: 12, whiteSpace: "nowrap" }}>RS <b style={{ color: "var(--tx)", fontWeight: 600 }}>{m.rs}</b></span>}
                </div>
                <div className="w9-nm trunc">{show ? <>{c.label} <span style={{ color: "var(--tx)", fontWeight: 500 }}>{sortKey === "cap" ? fCap(m.cap) : sortKey === "stage" ? m.stage ?? DASH : sortKey === "rv" ? `${m.rv?.toFixed(1) ?? DASH}×` : sortKey === "res" ? fDate(m.res) : sortKey === "score" ? (m.score == null ? DASH : Math.round(m.score)) : sortKey === "fh" ? fPct(m.fh) : c.cell(m, sortKey)}</span></> : <><Due date={m.res} />{daysTo(m.res) != null && daysTo(m.res) <= 14 ? "  " : ""}{m.name}</>}</div>
            </div>
            <Spark s={m.spark} />
            <div className="r"><div style={{ fontWeight: 600, fontSize: 14 }}>{fPrice(m.px)}</div><div className={tone(m.d1, 2)} style={{ fontSize: 12.5 }}>{fPct(m.d1, 2)}</div></div>
        </div>
    );
});

const GroupHead = ({ g }) => (
    <div className="w9-g"><b className="trunc">{g.name}</b><span>{plural(g.n, "stock")}</span>{g.rs != null && <span>Average RS {g.rs}</span>}
        {g.d1 != null && <span>Median today <span className={tone(g.d1, 2)}>{fPct(g.d1, 2)}</span></span>}</div>
);

// ═══════════════════════════════════════════════════════════════
//  SUMMARY + STRENGTH MAP
//  Every stock in the list is one dot, placed by RS rating and coloured by stage.
// ═══════════════════════════════════════════════════════════════
const MAP_H = 52;
const StrengthMap = memo(({ models, dim, selected, onOpen }) => {
    const [ref, w] = useWidth();
    const [hov, setHov] = useState(null);
    const dots = useMemo(() => {
        if (!w) return [];
        const pts = models.filter(m => m.rs != null).sort((a, b) => a.rs - b.rs);
        for (let r = pts.length > 160 ? 3 : 4.2; ; r -= 0.4) {
            const ends = [], out = [];
            for (const m of pts) {
                const x = 6 + ((m.rs - 1) / 98) * (w - 12);
                let l = 0; while (ends[l] != null && ends[l] + r * 2 + 1 > x) l++;
                ends[l] = x; out.push({ m, x, l, r });
            }
            const step = r * 2 + 1;
            if (ends.length * step <= MAP_H || r <= 1.5) { const s = Math.min(step, MAP_H / Math.max(1, ends.length)); return out.map(d => ({ ...d, y: MAP_H - r - 1 - d.l * s })); }
        }
    }, [models, w]);
    const near = e => {
        const b = e.currentTarget.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top;
        let best = null, bd = 260;
        for (const d of dots) { const q = (d.x - x) ** 2 + (d.y - y) ** 2; if (q < bd) { bd = q; best = d; } }
        return best;
    };
    const sel = selected && dots.find(d => d.m.t === selected);
    return (
        <div ref={ref} className="w9-map">
            {w > 0 && <svg width={w} height="68" role="img" aria-label="Stocks placed by RS rating, coloured by stage"
                onPointerMove={e => { const d = near(e); setHov(h => (h?.m.t === d?.m.t ? h : d)); }} onPointerLeave={() => setHov(null)} onClick={e => { const d = near(e); if (d) onOpen(d.m.t); }}>
                <rect width={w} height="68" fill="transparent" />
                <line className="ax" x1="0" x2={w} y1={MAP_H + 0.5} y2={MAP_H + 0.5} />
                {[1, 25, 50, 75, 99].map(v => { const x = 6 + ((v - 1) / 98) * (w - 12); return <g key={v}><line className="ax" x1={x} x2={x} y1={MAP_H} y2={MAP_H + 4} /><text x={v === 1 ? 0 : v === 99 ? w : x} y="67" textAnchor={v === 1 ? "start" : v === 99 ? "end" : "middle"}>{v === 1 ? "RS 1" : v}</text></g>; })}
                {dots.map(d => <circle key={d.m.t} cx={d.x} cy={d.y} r={d.r} className={`d${d.m.stage || 0}${dim && !dim.has(d.m.t) ? " dim" : ""}`} />)}
                {[sel, hov].map((d, i) => d && <circle key={i} className="hit" cx={d.x} cy={d.y} r={d.r + 2} />)}
            </svg>}
            <div className="w9-key">{[1, 2, 3, 4].filter(n => dots.some(d => d.m.stage === n)).map(n => <Stage key={n} n={n} />)}</div>
            {hov && <div className="w9-tip" style={{ left: Math.max(70, Math.min(w - 70, hov.x)), top: hov.y - 9 }}>{hov.m.t} · RS {hov.m.rs}{hov.m.stage ? ` · Stage ${hov.m.stage}` : ""}</div>}
        </div>
    );
});

function summarise(models) {
    const pick = k => models.map(m => m[k]).filter(v => v != null);
    const d1 = pick("d1"), rs = pick("rs"), r3 = pick("r3"), v50 = pick("v50"), cap = pick("cap");
    return {
        up: d1.filter(v => v > 0).length, down: d1.filter(v => v < 0).length, d1: median(d1), n1: d1.length,
        rs: rs.length ? Math.round(rs.reduce((a, b) => a + b, 0) / rs.length) : null, lead: rs.filter(v => v >= 90).length,
        s2: models.filter(m => m.stage === 2).length, a50: v50.length ? Math.round((v50.filter(v => v > 0).length / v50.length) * 100) : null,
        r3: median(r3), pos3: r3.filter(v => v > 0).length, n3: r3.length, cap: median(cap),
        date: models.reduce((a, m) => { const d = dayCache.get(m.t)?.date; return d && d > a ? d : a; }, ""),
    };
}
const Summary = memo(({ s, models, dim, selected, onOpen, w }) => {
    const figs = [
        ["Up / down", s.n1 ? <><span className="pos">{s.up}</span> <span className="sub" style={{ fontWeight: 400 }}>/</span> <span className="neg">{s.down}</span></> : DASH, <>Median <span className={tone(s.d1, 2)}>{fPct(s.d1, 2)}</span></>],
        ["Average RS", s.rs ?? DASH, `${s.lead} rated 90+`],
        ["Above 50 DMA", s.a50 == null ? DASH : `${s.a50}%`, `${s.s2} in Stage 2`],
        ["Median 3M", <span className={tone(s.r3)}>{fPct(s.r3)}</span>, `${s.pos3} of ${s.n3} positive`],
    ];
    return (
        <div className="w9-sum">
            {figs.slice(0, w < 620 ? 3 : 4).map(([l, v, t]) => <div className="w9-fig" key={l}><div className="l">{l}</div><div className="v">{v}</div><div className="s">{t}</div></div>)}
            {w >= 760 && <StrengthMap models={models} dim={dim} selected={selected} onOpen={onOpen} />}
        </div>
    );
});

// ═══════════════════════════════════════════════════════════════
//  PRICE CHART — a handful of batched paths, so a grid of them stays cheap
// ═══════════════════════════════════════════════════════════════
const PriceChart = memo(({ bars: all, weekly, w, h, pivot, live }) => {
    const [at, setAt] = useState(null);
    const g = useMemo(() => {
        const src = weekly ? toWeekly(all) : all;
        if (!src || src.length < 5 || w < 80) return null;
        const n = Math.min(src.length, weekly ? 53 : 126), from = src.length - n, len = weekly ? 10 : 50;
        const b = src.slice(from), volH = Math.round(h * 0.17), top = 6, ph = h - volH - top - 10, W = w - 46, step = W / n, bw = Math.max(1, Math.min(9, step * 0.62));
        let lo = Infinity, hi = 0, vm = 1;
        for (const x of b) { if (x.l > 0 && x.l < lo) lo = x.l; if (x.h > hi) hi = x.h; if (x.v > vm) vm = x.v; }
        const L = Math.log(lo), R = Math.log(hi) - L || 1;
        const y = v => top + ph - ((Math.log(v) - L) / R) * ph, x = i => (i + 0.5) * step;
        const p = { u: "", d: "", vu: "", vd: "", ma: "" };
        b.forEach((k, i) => {
            const cx = x(i), o = y(k.o), c = y(k.c), t = Math.min(o, c), bh = Math.max(1, Math.abs(o - c)), up = k.c >= k.o, vh = Math.max(1, (k.v / vm) * volH);
            p[up ? "u" : "d"] += `M${cx.toFixed(1)} ${y(k.h).toFixed(1)}V${y(k.l).toFixed(1)}M${(cx - bw / 2).toFixed(1)} ${t.toFixed(1)}h${bw.toFixed(1)}v${bh.toFixed(1)}h${(-bw).toFixed(1)}z`;
            p[up ? "vu" : "vd"] += `M${(cx - bw / 2).toFixed(1)} ${h}v${(-vh).toFixed(1)}h${bw.toFixed(1)}v${vh.toFixed(1)}z`;
        });
        let sum = 0, pen = false;
        for (let i = 0; i < src.length; i++) {
            sum += src[i].c; if (i >= len) sum -= src[i - len].c;
            if (i >= len - 1 && i >= from) { const v = sum / len, inside = v >= lo && v <= hi; if (inside) p.ma += `${pen ? "L" : "M"}${x(i - from).toFixed(1)} ${y(v).toFixed(1)}`; pen = inside; }
        }
        return { b, p, y, x, step, W, lo, hi, L, R, top, ph };
    }, [all, weekly, w, h]);
    if (!g) return <div style={{ height: h, display: "grid", placeItems: "center" }} className="sub">No price history</div>;
    const ticks = [0.94, 0.5, 0.06].map(f => Math.exp(g.L + g.R * f)), k = at != null ? g.b[at] : null;
    const fmtT = v => (v >= 1000 ? IN0.format(v) : v.toFixed(v < 100 ? 1 : 0));
    return (
        <div className="w9-ch">
            {live && <div className="sub" style={{ fontSize: 11.5, height: 18, whiteSpace: "nowrap", overflow: "hidden" }}>
                {k ? <>{fDate(k.d)} <span style={{ marginLeft: 6 }}>O {fmtT(k.o)}&ensp;H {fmtT(k.h)}&ensp;L {fmtT(k.l)}&ensp;C <b style={{ color: "var(--tx)", fontWeight: 600 }}>{fmtT(k.c)}</b></span></>
                    : <><span style={{ color: "var(--gold)" }}>{weekly ? "10-week" : "50-day"} average</span>{pivot ? <span style={{ color: "var(--acc)", marginLeft: 10 }}>20-week high</span> : null}</>}
            </div>}
            <svg width={w} height={h} role="img" aria-label="Price and volume chart"
                onPointerMove={live ? e => { const i = Math.floor((e.clientX - e.currentTarget.getBoundingClientRect().left) / g.step); setAt(i >= 0 && i < g.b.length ? i : null); } : undefined}
                onPointerLeave={live ? () => setAt(null) : undefined}>
                <rect width={w} height={h} fill="transparent" />
                {ticks.map((v, i) => <g key={i}><line className="gl" x1="0" x2={g.W} y1={g.y(v)} y2={g.y(v)} /><text x={g.W + 6} y={g.y(v) + 3.5}>{fmtT(v)}</text></g>)}
                <path className="vu" d={g.p.vu} /><path className="vd" d={g.p.vd} />
                <path className="u" d={g.p.u} strokeWidth="1" /><path className="dn" d={g.p.d} strokeWidth="1" />
                <path className="ma" d={g.p.ma} />
                {pivot > g.lo && pivot <= g.hi * 1.001 && <line className="pv" x1="0" x2={g.W} y1={g.y(pivot)} y2={g.y(pivot)} />}
                {at != null && <line className="xh" x1={g.x(at)} x2={g.x(at)} y1="0" y2={h} />}
            </svg>
        </div>
    );
});

// undefined while loading, null when there is nothing
function useDetail(cache, t, token) {
    const [st, set] = useState({ t: null, v: undefined });
    useEffect(() => {
        if (!t) return;
        let ok = true;
        cache.get(t, token).then(v => { if (ok) set({ t, v }); });
        return () => { ok = false; };
    }, [cache, t, token]);
    return st.t === t ? st.v : cache.peek(t);
}

const ChartCard = memo(({ m, w, selected, onOpen, onStar }) => {
    const bars = useDetail(barsCache, m.t);
    return (
        <div className="w9-card" role="button" tabIndex={selected ? 0 : -1} aria-selected={selected} onClick={() => onOpen(m.t)}>
            <div className="top"><span className="w9-tk trunc">{m.t}</span><Due date={m.res} /><span style={{ flex: 1 }} /><span style={{ fontWeight: 600 }}>{fPrice(m.px)}</span><span className={tone(m.d1, 2)}>{fPct(m.d1, 2)}</span></div>
            <div style={{ display: "flex", gap: 14, alignItems: "center", fontSize: 12, height: 24 }}>
                <span className="sub">RS <b style={{ color: "var(--tx)", fontWeight: 600 }}>{m.rs ?? DASH}</b></span><Stage n={m.stage} />
                <span className="sub">3M <span className={tone(m.r3)}>{fPct(m.r3)}</span></span><span style={{ flex: 1 }} /><Star m={m} onStar={onStar} />
            </div>
            {bars === undefined ? <div className="w9-sk" style={{ height: 172, marginTop: 4 }} /> : <PriceChart bars={bars} weekly w={w - 29} h={172} pivot={m.pivot} />}
        </div>
    );
});

// ═══════════════════════════════════════════════════════════════
//  SIDE PANEL — STOCK
// ═══════════════════════════════════════════════════════════════
function FullAnalysis({ t, onOpenTicker }) {
    const ctx = useContext(OpenTickerContext), open = onOpenTicker || ctx;
    return (
        <a href={`/ticker/${enc(t)}`} className="w9-b pri" style={{ flex: 1, textDecoration: "none" }}
            onClick={e => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1 || !open) return; e.preventDefault(); open(t); }}>
            <Icon n="chart" s={15} />Full analysis
        </a>
    );
}
function ListPicker({ t, lists, members, activeId, onToggle }) {
    const [open, setOpen] = useState(false), ref = useDismiss(open, () => setOpen(false));
    const others = lists.filter(l => l.id !== activeId);
    if (!others.length) return null;
    return (
        <div ref={ref} style={{ position: "relative" }}>
            <button className="w9-b line" aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen(o => !o)}>Lists<Icon n="down" s={12} /></button>
            {open && <div className="w9-pop w9-menu scroll" role="menu" style={{ maxHeight: 300 }}><div className="hd">Also keep {t} in</div>
                {others.map(l => { const on = members?.[l.id]?.includes(t); return (
                    <button key={l.id} role="menuitemcheckbox" aria-checked={!!on} onClick={() => onToggle(l.id, t, !on)}>
                        <span style={{ width: 16 }}>{on && <Icon n="check" s={15} />}</span><span className="trunc">{l.name}</span></button>); })}
            </div>}
        </div>
    );
}
const Section = ({ title, note, children }) => <section className="w9-sec"><h3>{title}{note != null && <span>{note}</span>}</h3>{children}</section>;

const Fundamentals = ({ f, pei }) => {
    const scores = [["Quality", f.sq_], ["Growth", f.sg_], ["Value", f.sv_], ["Health", f.sh_]].filter(x => x[1] != null);
    const pc = v => (v == null ? null : `${fNum(v)}%`), n = (v, d) => (v == null ? null : fNum(v, d));
    const facts = [["P/E", n(f.pe)], ["Industry P/E", n(f.ipe)], ["PEG", n(f.peg, 2)], ["P/B", n(f.pb)], ["EV/EBITDA", n(f.ev)], ["FCF yield", pc(f.fy)], ["ROE", pc(f.roe)], ["ROCE", pc(f.roce)],
        ["Op. margin", pc(f.opm)], ["Latest quarter", pc(f.qopm)], ["Debt/equity", n(f.de, 2)], ["Cash/profit, 3Y", f.cfo == null ? null : `${fNum(f.cfo, 2)}×`], ["Dividend yield", pc(f.dy)], ["Piotroski", f.pio == null ? null : `${f.pio} of 9`]].filter(x => x[1] != null);
    const own = [["Promoters", f.pro, f.proc], ["FIIs", f.fii, f.fiic], ["DIIs", f.dii, f.diic]].filter(x => x[1] != null);
    return (
        <>
            <Section title="Fundamentals" note={f.at ? `Prices of ${fDate(f.at)}` : null}>
                {f.score != null && <div className="w9-scores"><div className="all"><b>{Math.round(f.score)}</b><small>of 100</small></div>
                    <div style={{ flex: 1 }}>{scores.map(([l, v]) => <div key={l} className="sc"><span className="sub">{l}</span><i style={{ "--v": v, "--c": v >= 60 ? "var(--pos)" : v >= 35 ? "var(--gold)" : "var(--neg)" }} /><span>{Math.round(v)}</span></div>)}</div></div>}
                <div className="w9-facts">{facts.map(([l, v]) => <div key={l}><span className="sub">{l}</span><b>{v}</b></div>)}</div>
                {pei != null && <div className="sub" style={{ marginTop: 8 }}>P/E is {Math.abs(Math.round(pei))}% {pei >= 0 ? "above" : "below"} the industry median.</div>}
                {f.flags?.length > 0 && <div className="w9-flags"><b>{f.flags.length === 1 ? "Red flag" : `${f.flags.length} red flags`}</b>{f.flags.map(x => <div key={x}>{flagText(x)}</div>)}</div>}
            </Section>
            {own.length > 0 && <Section title="Shareholding" note={f.hp ? `${fQuarter(f.hp)}, change over 1 year` : "Change over 1 year"}>
                <div className="w9-lad">{own.map(([l, v, c]) => <div key={l}><span className="sub">{l}</span><span>{fNum(v)}%</span><span className={tone(c, 1).trim() || "sub"}>{c == null ? DASH : fPct(c, 1).replace("%", " pt")}</span></div>)}</div>
            </Section>}
        </>
    );
};
const StockPane = memo(({ m, pos, count, token, T, onStep, onStar, onRemove, onOpenTicker, lists, members, activeId, onToggleList }) => {
    const [ref, w] = useWidth();
    const [weekly, setWeekly] = usePref("weekly", true);
    const bars = useDetail(barsCache, m.t, token), ind = useDetail(indicatorCache, m.t, token), qs = useDetail(quartersCache, m.t, token);
    const ev = useDetail(eventsCache, m.t, token), filings = useDetail(filingsCache, m.t, token);
    const [rs, setRs] = useState({ t: null, v: null });
    useEffect(() => {
        let ok = true;
        Promise.resolve(fetchMansfieldRSFromDB(m.t)).then(v => ok && setRs({ t: m.t, v: Array.isArray(v) && v.length > 1 ? v : null })).catch(() => ok && setRs({ t: m.t, v: null }));
        return () => { ok = false; };
    }, [m.t]);
    const scroller = useRef(null);
    useEffect(() => { if (scroller.current) scroller.current.scrollTop = 0; }, [m.t]);

    const ladder = useMemo(() => {
        const L = [["52-week high", m.hi], ["52-week low", m.lo], ["20 DMA", num(ind?.sma20)], ["50 DMA", m.s50 ?? num(ind?.sma50)], ["150 DMA", m.s150 ?? num(ind?.sma150)], ["200 DMA", m.s200 ?? num(ind?.sma200)],
            ["10-day high", num(ind?.pivot_high_10d)], ["20-day high", num(ind?.pivot_high_20d)], ["10-week high", num(ind?.pivot_high_10w)], ["20-week high", m.pivot ?? num(ind?.pivot_high_20w)]].filter(x => x[1] != null);
        // Highs that sit at the same price read as one level.
        const by = new Map();
        for (const [n, v] of L) { const k = v.toFixed(2); by.has(k) ? by.get(k).n.push(n) : by.set(k, { n: [n], v }); }
        const rows = [...by.values()].map(x => ({ name: x.n.length > 2 ? `${x.n[0]}, ${x.n.length - 1} more` : x.n.join(", "), all: x.n.join(", "), v: x.v }));
        if (m.px != null) rows.push({ name: "Price", v: m.px, now: true });
        return rows.sort((a, b) => b.v - a.v || (a.now ? 1 : -1));
    }, [m, ind]);
    const checks = [
        ["Price > 50 DMA", m.v50 == null ? null : m.v50 > 0], ["50 > 150 DMA", m.s50 && m.s150 ? m.s50 > m.s150 : null],
        ["150 > 200 DMA", m.s150 && m.s200 ? m.s150 > m.s200 : null], ["30%+ above low", m.fl == null ? null : m.fl >= 30],
        ["Within 25% of high", m.fh == null ? null : m.fh >= -25], ["RS 70 or more", m.rs == null ? null : m.rs >= 70],
    ];
    const known = checks.filter(c => c[1] != null), g = v => <td className={tone(v)}>{fPct(num(v))}</td>;
    const cat = ind?.cap_category;

    return (
        <div ref={el => { scroller.current = el; ref(el); }} className="w9-pane scroll" tabIndex={-1}>
            <div style={{ padding: "4px 16px 14px" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                    <span style={{ fontSize: 18, fontWeight: 600 }} className="trunc">{m.t}</span><Star m={m} onStar={onStar} /><span style={{ flex: 1 }} />
                    <span className="sub" style={{ fontSize: 12, marginRight: 2 }}>{pos + 1} of {count}</span>
                    <button className="w9-b ic" style={{ height: 28, minWidth: 28 }} disabled={pos <= 0} onClick={() => onStep(-1)} aria-label="Previous stock" title="Previous stock (↑)"><Icon n="up" /></button>
                    <button className="w9-b ic" style={{ height: 28, minWidth: 28 }} disabled={pos >= count - 1} onClick={() => onStep(1)} aria-label="Next stock" title="Next stock (↓)"><Icon n="down" /></button>
                </div>
                <div className="sub trunc" title={m.name}>{m.name}{m.ind ? `, ${m.ind}` : ""}</div>
                <div style={{ display: "flex", alignItems: "baseline", gap: 10, marginTop: 8 }}>
                    <span style={{ fontSize: 25, lineHeight: "30px", fontWeight: 600, letterSpacing: "-.02em" }}>{fPrice(m.px)}</span>
                    <span className={tone(m.d1, 2)} style={{ fontWeight: 600, fontSize: 14 }}>{fPct(m.d1, 2)}</span><span style={{ flex: 1 }} />
                    <Stage n={m.stage} /><span>RS <b style={{ fontWeight: 600 }}>{m.rs ?? DASH}</b></span>
                </div>
                <div style={{ display: "flex", gap: 6, marginTop: 12 }}>
                    <FullAnalysis t={m.t} onOpenTicker={onOpenTicker} />
                    <button className="w9-b line" onClick={() => openAlertDialog(m.t)}><Icon n="bell" s={15} />Alert</button>
                    <ListPicker t={m.t} lists={lists} members={members} activeId={activeId} onToggle={onToggleList} />
                    <button className="w9-b line ic" title="Remove from this list" aria-label={`Remove ${m.t} from this list`} onClick={() => onRemove(m.t)}><Icon n="trash" s={15} /></button>
                </div>
            </div>

            <section className="w9-sec">
                <h3 style={{ marginBottom: 4 }}>Price
                    <div className="w9-seg" role="group" aria-label="Chart interval">{[[false, "Daily"], [true, "Weekly"]].map(([v, l]) => <button key={l} style={{ height: 23, padding: "0 9px", fontSize: 12 }} aria-pressed={weekly === v} onClick={() => setWeekly(v)}>{l}</button>)}</div>
                </h3>
                {bars === undefined ? <div className="w9-sk" style={{ height: 218 }} /> : <PriceChart bars={bars} weekly={weekly} w={w - 32} h={200} pivot={m.pivot} live />}
                {rs.t === m.t && rs.v && w > 0 && <div style={{ marginTop: 10 }}><div className="sub" style={{ fontSize: 12, marginBottom: 2 }}>Mansfield relative strength</div><MansfieldRSChart series={rs.v} T={T} width={w - 32} height={54} /></div>}
                <div className="w9-ret">{[["1D", m.d1, 1], ["1W", m.w1, 1], ["3M", m.r3, 0], ["6M", m.r6, 0], ["12M", m.r12, 0]].map(([l, v, dp]) => <div key={l} className={tone(v, dp)}><small>{l}</small>{fPct(v, dp)}</div>)}</div>
            </section>

            <Section title="Trend checks" note={known.length ? `${known.filter(c => c[1]).length} of ${known.length} pass` : null}>
                <div className="w9-chk">{checks.map(([l, ok]) => <div key={l} className={ok ? "" : "no"}><span className={ok == null ? "sub" : ok ? "pos" : "neg"}>{ok == null ? <span style={{ width: 14, display: "inline-block" }}>{DASH}</span> : <Icon n={ok ? "check" : "x"} s={14} />}</span>{l}</div>)}</div>
            </Section>

            <Section title="Price levels" note="Distance from price">
                <div className="w9-lad">{ladder.map(l => l.now
                    ? <div key="now" className="now"><span>Price</span><span>{fPrice(l.v)}</span><span /></div>
                    : <div key={l.all}><span className="sub trunc" title={l.all}>{l.name}</span><span>{fPrice(l.v)}</span><span className="sub">{fPct((l.v / m.px - 1) * 100, 1)}</span></div>)}</div>
            </Section>

            {m.f.score != null || m.f.pe != null || m.f.roe != null ? <Fundamentals f={m.f} pei={m.pei} /> : null}

            <Section title="Quarterly growth" note={qs?.length ? "Revenue in ₹ Cr" : null}>
                {qs === undefined ? <div className="w9-sk" style={{ height: 130, marginTop: 8 }} /> : !qs?.length ? <div className="sub" style={{ marginTop: 6 }}>No quarterly results on record.</div> : (
                    <table className="w9-q">
                        <thead><tr><th>Quarter</th><th>Revenue</th><th>Sales YoY</th><th>Profit YoY</th><th>Profit QoQ</th></tr></thead>
                        <tbody>{qs.map((q, i) => <tr key={q.period ?? i}><td>{q.quarter ?? DASH}</td><td>{num(q.revenue) == null ? DASH : IN0.format(q.revenue)}</td>{g(q.yoy_rev_growth)}{g(q.yoy_pat_growth)}{g(q.qoq_pat_growth)}</tr>)}</tbody>
                    </table>
                )}
            </Section>

            <Section title="Details">
                <div className="w9-kv">
                    <span>Market cap</span><span>{fCap(m.cap ?? num(ind?.market_cap_cr))}{cat ? `, ${cat}` : ""}</span>
                    <span>Relative volume</span><span>{m.rv == null ? DASH : `${m.rv.toFixed(1)}×`}</span>
                    <span>RS score, 3M / 6M / 12M</span><span>{[ind?.rs_3m, ind?.rs_6m, ind?.rs_12m].map(v => (num(v) == null ? DASH : num(v).toFixed(2))).join(" / ")}</span>
                    <span>{ev?.result && !ev.result.upcoming ? "Last results" : "Next results"}</span><span>{ev?.result ? `${fDate(ev.result.result_date, true)}${ev.result.upcoming ? `, ${inDays(daysTo(ev.result.result_date))}` : ""}` : ev === undefined ? "…" : DASH}</span>
                    {ev?.action && <><span>{ev.action.upcoming ? "Upcoming" : "Last"} {(ev.action.action_type || "action").toLowerCase()}</span><span title={ev.action.raw_text || undefined}>{fDate(ev.action.ex_date, true)}</span></>}
                </div>
                {ev?.action?.raw_text && <div className="sub" style={{ fontSize: 12, marginTop: 2 }}>{ev.action.raw_text}</div>}
            </Section>

            <section className="w9-sec" style={{ padding: "14px 0 0" }}>
                <h3 style={{ padding: "0 16px 6px" }}>Latest filings</h3>
                {filings === undefined ? <div className="w9-sk" style={{ height: 90, margin: "0 16px 16px" }} /> : !filings?.length ? <div className="sub" style={{ padding: "0 16px 18px" }}>No filings on record.</div>
                    : filings.map((a, i) => <NewsItem key={a.seq_id ?? i} a={a} text={a.announcement_text} bare />)}
            </section>
        </div>
    );
});

// ═══════════════════════════════════════════════════════════════
//  SIDE PANEL — NEWS
// ═══════════════════════════════════════════════════════════════
const CATS = [["all", "All"], ["results", "Results", /result|earning|financial/i], ["orders", "Orders", /order|contract|bagging/i], ["investor", "Investor", /investor|analyst|meet/i]];
const CAT_ALIAS = [[/analyst.*(investor|institution)|investor.*meet|con\.?\s*call/i, "Investor meet"], [/outcome of board/i, "Board outcome"], [/board meeting/i, "Board meeting"], [/financial results?|unaudited|audited/i, "Financial results"],
    [/investor presentation/i, "Investor presentation"], [/general updates?/i, "General update"], [/press release|media/i, "Press release"], [/bagging|receiving of orders/i, "Order win"], [/shareholders meeting/i, "Shareholder meeting"]];
const shortCat = c => {
    const raw = (c || "").replace(/\(.*?\)/g, "").replace(/\s+/g, " ").trim();
    if (!raw) return "Update";
    for (const [re, l] of CAT_ALIAS) if (re.test(raw)) return l;
    return raw.length <= 34 ? raw : `${raw.slice(0, 33).trimEnd()}…`;
};
const HOT = /result|earning|financial|order|contract|bagging|merger|acqui/i;
const NewsItem = ({ a, text, isNew, onPick, bare }) => {
    const dt = a.announcement_datetime ? new Date(a.announcement_datetime) : null, link = a.attachment_url;
    const open = () => link && window.open(link, "_blank", "noopener,noreferrer");
    return (
        <div className="w9-n" role={link ? "link" : undefined} tabIndex={link ? 0 : undefined} style={link ? undefined : { cursor: "default" }} onClick={open} onKeyDown={e => { if (e.key === "Enter" && e.target === e.currentTarget) open(); }}>
            {isNew && <span className="dot" title="New since your last visit" />}
            <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
                {!bare && <button className="w9-tk" style={{ fontSize: 13 }} title={`Show ${a.symbol} (${a.company_name || ""})`} onClick={e => { e.stopPropagation(); onPick(a.symbol); }}>{a.symbol}</button>}
                <span className={`cat trunc${HOT.test(a.category || "") ? " hot" : ""}`} title={a.category || undefined}>{shortCat(a.category)}</span><span style={{ flex: 1 }} />
                <span className="sub" style={{ fontSize: 12, whiteSpace: "nowrap" }}>{dt ? (bare ? dt.toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : dt.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true })) : ""}</span>
                {link && <span className="sub" style={{ alignSelf: "center" }}><Icon n="ext" s={12} /></span>}
            </div>
            {text === undefined ? <div className="w9-sk" style={{ height: 11, width: "82%", margin: "8px 0 4px" }} /> : text && <p>{text.slice(0, 320)}</p>}
        </div>
    );
};
const dayLabel = dt => {
    const d = new Date(dt), n = new Date(), y = new Date(); y.setDate(n.getDate() - 1);
    return d.toDateString() === n.toDateString() ? "Today" : d.toDateString() === y.toDateString() ? "Yesterday" : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: d.getFullYear() === n.getFullYear() ? undefined : "numeric" });
};
const NewsPane = memo(({ news, seenAt, token, onPick }) => {
    const [cat, setCat] = useState("all"), [show, setShow] = useState(20), [, bump] = useState(0);
    const re = CATS.find(c => c[0] === cat)[2];
    const list = useMemo(() => (news || []).filter(a => !re || re.test(a.category || "")), [news, re]);
    const vis = useMemo(() => list.slice(0, show), [list, show]);
    useEffect(() => { setShow(20); }, [cat, news]);
    useEffect(() => {
        let ok = true;
        fetchNewsText(vis.map(a => a.seq_id).filter(id => id != null && !newsText.has(id)), token).then(x => { if (x && ok) bump(n => n + 1); });
        return () => { ok = false; };
    }, [vis, token]);
    if (!news) return <div className="w9-pane" aria-busy="true" style={{ padding: 16 }}>{[0, 1, 2, 3, 4, 5].map(i => <div key={i} className="w9-sk" style={{ height: 52, marginBottom: 14, opacity: 1 - i * 0.13 }} />)}</div>;
    const out = []; let last = null;
    vis.forEach((a, i) => {
        const l = dayLabel(a.announcement_datetime);
        if (l !== last) { out.push(<div key={`d${l}${i}`} className="w9-dayh">{l}</div>); last = l; }
        out.push(<NewsItem key={a.seq_id ?? i} a={a} text={a.seq_id == null ? "" : newsText.get(a.seq_id)} isNew={!!seenAt && a.announcement_datetime > seenAt} onPick={onPick} />);
    });
    return (
        <>
            <div style={{ display: "flex", gap: 6, padding: "0 14px 10px", flexShrink: 0, overflowX: "auto", scrollbarWidth: "none", borderBottom: "1px solid var(--line)" }}>
                {CATS.map(([k, l, r]) => { const n = r ? news.filter(a => r.test(a.category || "")).length : news.length; return <button key={k} className="w9-chip" aria-pressed={cat === k} disabled={!n} onClick={() => setCat(k)}>{l} <b>{n}</b></button>; })}
            </div>
            <div className="w9-pane scroll" key={cat}>
                {out.length ? out : <div className="w9-empty"><b>No announcements yet</b>Filings from the stocks in this list appear here.</div>}
                {list.length > show && <div style={{ padding: 12 }}><button className="w9-b line" style={{ width: "100%" }} onClick={() => setShow(s => s + 25)}>Show {Math.min(25, list.length - show)} more</button></div>}
            </div>
        </>
    );
});

// ═══════════════════════════════════════════════════════════════
//  SIDE PANEL — RESULTS CALENDAR
// ═══════════════════════════════════════════════════════════════
let calMem = null;
const ResultsPane = memo(({ tickers, token, onPick }) => {
    const [mode, setMode] = usePref("cal", "mine"), [q, setQ] = useState(""), [show, setShow] = useState(40);
    const [all, setAll] = useState(() => (calMem && Date.now() - calMem.ts < 10 * MIN ? calMem.rows : null)), [err, setErr] = useState(false), [tryN, setTry] = useState(0);
    useEffect(() => {
        if (all) return;
        let ok = true; setErr(false);
        (async () => {
            const today = localISO(new Date()), out = [];
            for (let from = 0; from < 4000; from += 1000) {
                const r = await GET(`earnings_calendar?result_date=gte.${today}&select=*&order=result_date.asc,ticker.asc`, token, `${from}-${from + 999}`);
                out.push(...(r || [])); if (!r || r.length < 1000) break;
            }
            calMem = { ts: Date.now(), rows: out }; if (ok) setAll(out);
        })().catch(() => ok && setErr(true));
        return () => { ok = false; };
    }, [token, tryN]); // eslint-disable-line react-hooks/exhaustive-deps
    const mine = useMemo(() => new Set(tickers), [tickers]);
    const list = useMemo(() => { const s = q.trim().toLowerCase(); return (all || []).filter(e => (mode !== "mine" || mine.has(e.ticker)) && (!s || `${e.ticker} ${e.company_name || ""}`.toLowerCase().includes(s))); }, [all, mode, mine, q]);
    const out = []; let last = null;
    list.slice(0, show).forEach((e, i) => {
        if (e.result_date !== last) { last = e.result_date; out.push(<div key={last} className="w9-dayh">{new Date(`${last}T00:00:00`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" })}<span>{inDays(daysTo(last))}</span></div>); }
        const inL = mine.has(e.ticker);
        out.push(<div key={e.id ?? `${e.ticker}${i}`} className="w9-n" role={inL ? "button" : undefined} tabIndex={inL ? 0 : undefined} style={inL ? undefined : { cursor: "default" }} onClick={inL ? () => onPick(e.ticker) : undefined} onKeyDown={inL ? ev => { if (ev.key === "Enter") onPick(e.ticker); } : undefined}>
            <div style={{ display: "flex", gap: 8, alignItems: "baseline" }}><span className="w9-tk" style={{ fontSize: 13 }}>{e.ticker || DASH}</span>{inL && mode === "all" && <span className="cat hot">In this list</span>}<span style={{ flex: 1 }} /><span className="sub trunc" style={{ fontSize: 12 }}>{[e.meeting_type, e.result_type].filter(Boolean).join(", ")}</span></div>
            <div className="w9-nm trunc">{e.company_name || ""}</div></div>);
    });
    return (
        <>
            <div style={{ display: "flex", gap: 6, padding: "0 14px 10px", borderBottom: "1px solid var(--line)", flexShrink: 0 }}>
                {[["mine", "This list"], ["all", "All companies"]].map(([k, l]) => <button key={k} className="w9-chip" aria-pressed={mode === k} onClick={() => { setMode(k); setShow(40); }}>{l}</button>)}
                <label className="w9-find" style={{ flex: 1, height: 28 }}><Icon n="search" s={13} /><input value={q} onChange={e => { setQ(e.target.value); setShow(40); }} placeholder="Find company" aria-label="Find a company in the results calendar" /></label>
            </div>
            <div className="w9-pane scroll" key={mode}>
                {err ? <div className="w9-empty"><b>Results calendar didn’t load</b><button className="w9-b line" onClick={() => setTry(n => n + 1)}>Try again</button></div>
                    : !all ? <div style={{ padding: 16 }}>{[0, 1, 2, 3].map(i => <div key={i} className="w9-sk" style={{ height: 40, marginBottom: 12 }} />)}</div>
                        : out.length ? out : <div className="w9-empty"><b>{q ? `Nothing matches “${q}”` : "No results scheduled"}</b>{!q && mode === "mine" && "None of the stocks in this list has announced a results date."}</div>}
                {list.length > show && <div style={{ padding: 12 }}><button className="w9-b line" style={{ width: "100%" }} onClick={() => setShow(s => s + 60)}>Show {Math.min(60, list.length - show)} more</button></div>}
            </div>
        </>
    );
});

// ═══════════════════════════════════════════════════════════════
//  ADD STOCKS — pick a suggestion to add it, or paste a list
// ═══════════════════════════════════════════════════════════════
function AddStocks({ listName, has, onAdd, onBulk, token }) {
    const [v, setV] = useState(""), [sug, setSug] = useState([]), [hi, setHi] = useState(0), [busy, setBusy] = useState(false), [msg, setMsg] = useState(null);
    const req = useRef(0), input = useRef(null);
    useEffect(() => { input.current?.focus(); }, []);
    useEffect(() => {
        const id = ++req.current;
        if (!v.trim() || isTickerList(v)) { setSug([]); return; }
        const h = setTimeout(async () => { const r = await searchCompanies(v, token); if (id === req.current) { setSug(r); setHi(0); } }, 130);
        return () => clearTimeout(h);
    }, [v, token]);
    const add = async (t, name) => {
        if (has(t)) { setMsg({ ok: `${t} is already in this list.` }); return; }
        req.current++; setV(""); setSug([]); input.current?.focus();
        const ok = await onAdd(t, name);
        setMsg(ok ? { ok: `${t} added.` } : { bad: `${t} couldn’t be added. Check the ticker and try again.` });
    };
    const submit = async () => {
        if (!v.trim() || busy) return;
        if (!isTickerList(v)) { const s = sug[hi]; return s ? add(s.ticker, s.name) : add(v.trim().toUpperCase()); }
        const list = parseTickerList(v);
        setBusy(true); setMsg({ ok: `Adding ${plural(list.length, "ticker")}…` });
        const r = await onBulk(list);
        setV([...r.unknown, ...r.failed].join(", "));     // leave only what needs correcting
        setMsg({
            ok: [r.added.length && `${plural(r.added.length, "stock")} added.`, r.existing.length && `${r.existing.length} already in this list.`].filter(Boolean).join(" "),
            bad: [r.unknown.length && `Not found: ${r.unknown.join(", ")}.`, r.failed.length && `Couldn’t add: ${r.failed.join(", ")}.`].filter(Boolean).join(" "),
        });
        setBusy(false);
    };
    return (
        <div style={{ padding: 12 }}>
            <input ref={input} className="w9-in" value={v} placeholder="Ticker or company" aria-label={`Add stocks to ${listName}`} autoComplete="off" autoCapitalize="characters" enterKeyHint="done"
                onChange={e => { setV(e.target.value); setMsg(null); }}
                onKeyDown={e => {
                    if (e.key === "ArrowDown") { e.preventDefault(); setHi(h => Math.min(h + 1, sug.length - 1)); }
                    else if (e.key === "ArrowUp") { e.preventDefault(); setHi(h => Math.max(h - 1, 0)); }
                    else if (e.key === "Enter") { e.preventDefault(); submit(); }
                }} />
            {sug.length > 0 && <div className="w9-sug scroll" style={{ marginTop: 6, maxHeight: 320 }}>{sug.map((s, i) => (
                <button key={s.ticker} className={i === hi ? "hi" : undefined} onMouseEnter={() => setHi(i)} onClick={() => add(s.ticker, s.name)}>
                    <span style={{ flex: 1, minWidth: 0 }}><span className="w9-tk" style={{ display: "block" }}>{s.ticker}</span><span className="w9-nm trunc" style={{ display: "block" }}>{s.name}</span></span>
                    <span className="sub" style={{ fontSize: 12 }}>{has(s.ticker) ? "In this list" : num(s.current_price) != null ? `₹${IN0.format(s.current_price)}` : ""}</span>
                </button>))}</div>}
            <div aria-live="polite" style={{ marginTop: 9, fontSize: 12.5, overflowWrap: "anywhere", maxHeight: 130, overflowY: "auto" }}>
                {msg?.ok && <div>{msg.ok}</div>}{msg?.bad && <div className="neg">{msg.bad}</div>}
                {!msg && !sug.length && <div className="sub">Pick a match to add it, or paste several: RELIANCE, TCS, INFY</div>}
            </div>
            {isTickerList(v) && <button className="w9-b pri" style={{ width: "100%", marginTop: 8 }} disabled={busy} onClick={submit}>{busy ? "Adding…" : `Add ${plural(parseTickerList(v).length, "ticker")}`}</button>}
        </div>
    );
}

function Filters({ f, setF, count, onClose }) {
    const set = (k, v) => setF(p => { const n = { ...p }; if (v == null || v === false) delete n[k]; else n[k] = v; return n; });
    return (
        <div className="scroll" style={{ padding: 14, maxHeight: "min(640px, 78dvh)" }}>
            {[["Strength and price", NUM_FILTERS], ["Fundamentals", FUND_FILTERS]].map(([h, set_], i) => <React.Fragment key={h}>
                <div style={{ fontWeight: 600, margin: i ? "16px 0 7px" : "0 0 7px" }}>{h}</div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "9px 10px", alignItems: "end" }}>
                    {set_.map(([k, l, ph]) => <label key={k} style={{ fontSize: 12, lineHeight: "15px", color: "var(--sub)" }}><span style={{ display: "block", marginBottom: 4 }}>{l}</span>
                        <input className="w9-in" type="number" inputMode="decimal" value={f[k] ?? ""} placeholder={ph} onChange={e => set(k, e.target.value === "" ? null : +e.target.value)} /></label>)}
                </div>
            </React.Fragment>)}
            <div style={{ fontWeight: 600, margin: "16px 0 7px" }}>Moving averages</div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>{MA_FILTERS.map(([k, l]) => <button key={k} className="w9-chip" aria-pressed={!!f[k]} onClick={() => set(k, !f[k])}>{l}</button>)}</div>
            <div style={{ display: "flex", gap: 8, marginTop: 16 }}><button className="w9-b line" disabled={!Object.keys(f).length} onClick={() => setF({})}>Reset</button><button className="w9-b pri" style={{ flex: 1 }} onClick={onClose}>Show {plural(count, "stock")}</button></div>
        </div>
    );
}

// ═══════════════════════════════════════════════════════════════
//  LISTS RAIL
// ═══════════════════════════════════════════════════════════════
const Rail = memo(({ lists, activeId, stats, onPick, onHover, onCreate, onRename, onDelete, onReorder, onClose, phone }) => {
    const [adding, setAdding] = useState(false), [name, setName] = useState(""), [err, setErr] = useState("");
    const [edit, setEdit] = useState(null), [val, setVal] = useState(""), [confirm, setConfirm] = useState(null);
    const [order, setOrder] = useState(null), drag = useRef(null), orderRef = useRef(null);
    const full = lists.length >= MAX_WATCHLISTS;
    const shown = order ? order.map(id => lists.find(l => l.id === id)).filter(Boolean) : lists;
    const create = async () => { const n = name.trim(); if (!n) return; const e = await onCreate(n); if (e) setErr(e); else { setAdding(false); setName(""); setErr(""); } };
    const saveName = () => { if (edit && val.trim()) onRename(edit, val.trim()); setEdit(null); };
    const startDrag = (e, id) => {
        e.preventDefault(); e.stopPropagation();
        const ids = lists.map(l => l.id), h = (e.currentTarget.closest(".w9-li")?.offsetHeight || 36) + 1, y0 = e.clientY, i0 = ids.indexOf(id);
        drag.current = id; orderRef.current = ids; setOrder(ids);
        const move = ev => { const i = Math.max(0, Math.min(ids.length - 1, i0 + Math.round((ev.clientY - y0) / h))); const n = ids.filter(x => x !== id); n.splice(i, 0, id); if (n.join() !== orderRef.current.join()) { orderRef.current = n; setOrder(n); } };
        const end = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", end); window.removeEventListener("pointercancel", end); drag.current = null; if (orderRef.current.join() !== ids.join()) onReorder(orderRef.current); setOrder(null); };
        window.addEventListener("pointermove", move); window.addEventListener("pointerup", end); window.addEventListener("pointercancel", end);
    };
    return (
        <nav className="w9-rail" aria-label="Watchlists">
            <header>Watchlists
                <span style={{ display: "flex", alignItems: "center", gap: 2 }}><span className="sub" style={{ fontWeight: 400, fontSize: 12, marginRight: 4 }}>{lists.length} of {MAX_WATCHLISTS}</span>
                    <button className="w9-b ic" title={full ? "You have reached 25 lists" : "New watchlist"} aria-label="New watchlist" disabled={full} onClick={() => { setAdding(true); setErr(""); }}><Icon n="plus" /></button>
                    {phone && <button className="w9-b ic" aria-label="Close" onClick={onClose}><Icon n="x" /></button>}</span>
            </header>
            <div className="scroll">
                {adding && <div style={{ padding: "2px 2px 10px" }}>
                    <input className="w9-in" autoFocus value={name} placeholder="Name this list" aria-label="New watchlist name" enterKeyHint="done" onChange={e => { setName(e.target.value); setErr(""); }}
                        onKeyDown={e => { if (e.key === "Enter") create(); if (e.key === "Escape") { e.stopPropagation(); setAdding(false); setName(""); } }} onBlur={() => { if (!name.trim()) setAdding(false); }} />
                    <div style={{ display: "flex", gap: 6, marginTop: 6 }}><button className="w9-b pri" style={{ flex: 1, height: 30 }} disabled={!name.trim()} onMouseDown={e => e.preventDefault()} onClick={create}>Create list</button></div>
                    {err && <div className="neg" style={{ fontSize: 12, marginTop: 6 }}>{err}</div>}
                </div>}
                {shown.map(l => {
                    const s = stats[l.id];
                    if (edit === l.id) return <div key={l.id} style={{ padding: "0 2px 3px" }}><input className="w9-in" autoFocus value={val} aria-label="Watchlist name" enterKeyHint="done" onFocus={e => e.target.select()} onChange={e => setVal(e.target.value)} onBlur={saveName} onKeyDown={e => { if (e.key === "Enter") saveName(); if (e.key === "Escape") { e.stopPropagation(); setEdit(null); } }} /></div>;
                    if (confirm === l.id) return <div key={l.id} style={{ padding: "8px 10px", background: "var(--fill)", borderRadius: 7, marginBottom: 3 }}>Delete {l.name}{s?.n ? ` and its ${plural(s.n, "stock")}` : ""}?
                        <div style={{ display: "flex", gap: 6, marginTop: 7 }}><button className="w9-b line" style={{ height: 28, color: "var(--neg)" }} onClick={() => { setConfirm(null); onDelete(l.id); }}>Delete</button><button className="w9-b" style={{ height: 28 }} autoFocus onClick={() => setConfirm(null)}>Keep</button></div></div>;
                    return (
                        <div key={l.id} className={`w9-li${l.id === activeId ? " on" : ""}${order && drag.current === l.id ? " drag" : ""}`} onPointerEnter={() => onHover(l.id)} onClick={() => onPick(l.id)}>
                            <button className="nm trunc" aria-current={l.id === activeId || undefined} title={l.name} onDoubleClick={() => { if (!phone) { setEdit(l.id); setVal(l.name); } }}>{l.name}</button>
                            {s && <span className="meta"><span>{s.n}</span>{s.d1 != null && <span className={tone(s.d1, 1)} title="Median change today" style={{ minWidth: 40, textAlign: "right" }}>{fPct(s.d1, 1)}</span>}</span>}
                            <span className="acts" onClick={e => e.stopPropagation()}>
                                <button title="Rename" aria-label={`Rename ${l.name}`} onClick={() => { setEdit(l.id); setVal(l.name); }}><Icon n="pen" s={13} /></button>
                                <button title="Delete" aria-label={`Delete ${l.name}`} onClick={() => setConfirm(l.id)}><Icon n="trash" s={14} /></button>
                                <button title="Drag to reorder" aria-label={`Reorder ${l.name}`} style={{ cursor: "grab" }} onPointerDown={e => startDrag(e, l.id)}><Icon n="grip" s={14} /></button>
                            </span>
                        </div>
                    );
                })}
            </div>
        </nav>
    );
});

function Sheet({ full, onClose, label, children }) {
    useEffect(() => {
        const b = document.body.style, h = document.documentElement.style, o = [b.overflow, h.overflow];
        b.overflow = h.overflow = "hidden";
        return () => { [b.overflow, h.overflow] = o; };
    }, []);
    return <><div className="w9-back" onClick={onClose} /><div className={`w9-sheet${full ? " full" : ""}`} role="dialog" aria-modal="true" aria-label={label}>{children}</div></>;
}

// ═══════════════════════════════════════════════════════════════
//  MAIN
// ═══════════════════════════════════════════════════════════════
const NONE = [];
const HEAD_H = 34, GROUP_H = 36, CARD_H = 237, PHONE_H = 66;
const DENSITY = { roomy: 50, tight: 36 };

export default function WatchlistDashboard({ T, session, darkMode, onTechnoFunda, onOpenTicker, fetchAndCachePrice, bestPrice, isMarketLive }) {
    const token = session?.access_token || null, uid = session?.user?.id || null, dark = darkMode ?? true;

    // ── Preferences (kept on this device) ─────────────────────────
    const [win, setWin] = useState(() => (typeof window === "undefined" ? 1280 : window.innerWidth));
    useEffect(() => { let r = 0; const h = () => { cancelAnimationFrame(r); r = requestAnimationFrame(() => setWin(window.innerWidth)); }; window.addEventListener("resize", h); return () => { window.removeEventListener("resize", h); cancelAnimationFrame(r); }; }, []);
    const phone = win < 768, floatSide = win < 1180;
    const [setKey, setSetKey] = usePref("set", "overview");
    const [layout, setLayout] = usePref("layout", "table");
    const [density, setDensity] = usePref("density", "roomy");
    const [group, setGroup] = usePref("group", "none");
    const [showSum, setShowSum] = usePref("sum", true);
    const [railPref, setRail] = usePref("rail", null);
    const rail = railPref ?? win >= 1100;
    const [sort, setSort] = usePref("sort", { k: "rs", asc: false });
    const [basePane, setBasePane] = usePref("pane", win >= 1500 ? "news" : null);   // what the panel shows when no stock is open
    const [open, setOpen] = useState(false);                                        // stock tab open?
    const [sheet, setSheet] = useState(null);                                       // phone: "lists" | "add" | "filter" | "news" | "results"
    const pane = open ? "stock" : phone ? null : basePane;

    // ── Lists ─────────────────────────────────────────────────────
    const [lists, setLists] = useState(() => (uid && lsGet(`wl_list_${uid}`)?.data) || NONE);
    const [listsReady, setListsReady] = useState(lists.length > 0);
    const [listsErr, setListsErr] = useState(false);
    const [pickedId, setPickedId] = useState(() => (uid ? lsGet(`wl9_active_${uid}`) : null));
    const ordered = useMemo(() => [...lists].sort((a, b) => (a.sort_order ?? 1e9) - (b.sort_order ?? 1e9) || (a.created_at < b.created_at ? -1 : 1)), [lists]);
    const activeId = ordered.some(l => l.id === pickedId) ? pickedId : ordered[0]?.id ?? null;
    const active = ordered.find(l => l.id === activeId);
    const saveLists = useCallback(fn => setLists(p => { const n = typeof fn === "function" ? fn(p) : fn; lsSet(`wl_list_${uid}`, { ts: Date.now(), data: n }); return n; }), [uid]);
    const loadLists = useCallback(async () => {
        const q = `watchlists?user_id=eq.${uid}&order=sort_order.asc.nullslast,created_at.asc&select=*`;
        try {
            let d = await GET(q, token);
            // Brand-new user: no lists and never seeded.
            if (!d.length && !(() => { try { return localStorage.getItem(SEED_FLAG_KEY(uid)); } catch { return null; } })()) { await seedDefaultWatchlists(uid, token); d = await GET(q, token); }
            saveLists(d); setListsErr(false);
        } catch { setListsErr(true); }
        setListsReady(true);
    }, [uid, token, saveLists]);
    useEffect(() => { if (uid) loadLists(); }, [uid, loadLists]);

    // ── Rows ──────────────────────────────────────────────────────
    const [rowsV, bumpRows] = useState(0), [dataV, bumpData] = useState(0);
    const [loadErr, setLoadErr] = useState(null), [busy, setBusy] = useState(false);
    const raw = useMemo(() => readList(uid, activeId), [uid, activeId, rowsV]); // eslint-disable-line react-hooks/exhaustive-deps
    const load = useCallback((id, force) => fetchList(uid, id, token, force).then(ch => { if (ch) bumpRows(n => n + 1); setLoadErr(e => (e === id ? null : e)); }, () => setLoadErr(id)), [uid, token]);
    useEffect(() => { if (activeId) load(activeId); }, [activeId, load]);
    const rows = raw?.rows || NONE;
    const tickers = useMemo(() => rows.map(r => r.ticker).filter(Boolean), [rows]);
    const tickKey = tickers.join();

    // Everything a row shows beyond the RPC. Each arrives separately; the table never waits for it.
    useEffect(() => {
        if (!tickers.length) return;
        let ok = true;
        const go = c => c.ensure(tickers, token).then(ch => { if (ch && ok) bumpData(n => n + 1); });
        go(dayCache); go(sparkCache); go(resultsCache); go(ratioCache);
        return () => { ok = false; };
    }, [tickKey, token]); // eslint-disable-line react-hooks/exhaustive-deps

    // Optional live prices: used only if the app passes these helpers in.
    const [liveV, bumpLive] = useState(0);
    useEffect(() => {
        if (!fetchAndCachePrice || !bestPrice || !isMarketLive?.()) return;
        let ok = true;
        const close = Object.fromEntries(rows.map(r => [r.ticker, num(r.close)])), todo = tickers.filter(t => bestPrice(t, close[t])?.source !== "yahoo");
        (async () => { for (const b of chunk(todo, 5)) { if (!ok) return; await Promise.allSettled(b.map(t => fetchAndCachePrice(t, close[t]))); if (ok) bumpLive(n => n + 1); await new Promise(r => setTimeout(r, 600)); } })();
        return () => { ok = false; };
    }, [tickKey]); // eslint-disable-line react-hooks/exhaustive-deps

    const models = useMemo(() => rows.map(r => {
        const b = bestPrice?.(r.ticker, num(r.close));
        return buildModel(r, b?.source === "yahoo" ? num(b.price) : null);
    }), [rows, dataV, liveV]); // eslint-disable-line react-hooks/exhaustive-deps

    // ── Membership, rail figures, quiet warm-up of the other lists ─
    const [members, setMembers] = useState(() => (uid && lsGet(`wl9_members_${uid}`)) || {});
    const idsKey = lists.map(l => l.id).sort().join();
    const saveMembers = useCallback(fn => setMembers(p => { const n = typeof fn === "function" ? fn(p) : fn; lsSet(`wl9_members_${uid}`, n); return n; }), [uid]);
    useEffect(() => {
        if (!idsKey) return;
        let ok = true;
        const h = setTimeout(() => fetchMembers(idsKey.split(","), token).then(async m => {
            if (!ok) return;
            saveMembers(m);
            const every = [...new Set(Object.values(m).flat())].slice(0, 600);
            if (await dayCache.ensure(every, token) && ok) bumpData(n => n + 1);
        }).catch(() => { }), 900);
        return () => { ok = false; clearTimeout(h); };
    }, [idsKey, token, saveMembers]);
    const stats = useMemo(() => {
        const o = {};
        for (const l of lists) {
            const ts = l.id === activeId && raw ? tickers : members[l.id];
            if (ts) o[l.id] = { n: ts.length, d1: median(ts.map(t => dayCache.get(t)?.d1).filter(v => v != null)) };
        }
        return o;
    }, [lists, activeId, raw, tickers, members, dataV]); // eslint-disable-line react-hooks/exhaustive-deps
    const hoverT = useRef(0);
    const warm = useCallback(id => { clearTimeout(hoverT.current); if (id !== activeId) hoverT.current = setTimeout(() => { readList(uid, id); load(id); }, 90); }, [activeId, uid, load]);

    // ── View ──────────────────────────────────────────────────────
    const [lens, setLens] = useState(NONE), [filters, setFilters] = useState({}), [starOnly, setStarOnly] = useState(false), [query, setQuery] = useState("");
    const q = useDeferredValue(query.trim().toLowerCase());
    useEffect(() => { setQuery(""); }, [activeId]);
    const counts = useMemo(() => Object.fromEntries([...LENSES.map(l => [l.k, models.filter(l.test).length]), ["star", models.filter(m => m.star).length]]), [models]);
    const narrowed = lens.length > 0 || starOnly || Object.keys(filters).length > 0;
    const view = useMemo(() => {
        const out = models.filter(m => (!starOnly || m.star) && lens.every(k => LENS[k].test(m)) && passes(m, filters) && (!q || m.t.toLowerCase().includes(q) || m.name.toLowerCase().includes(q)));
        const k = sort.k, dir = sort.asc ? 1 : -1;
        out.sort((a, b) => {
            const x = a[k], y = b[k];
            if (x == null || y == null) return x == null && y == null ? 0 : x == null ? 1 : -1;       // blanks always last
            return (typeof x === "string" ? x.localeCompare(y) : x - y) * dir || a.t.localeCompare(b.t);
        });
        return out;
    }, [models, lens, starOnly, filters, q, sort]);
    const dim = useMemo(() => (narrowed || q ? new Set(view.map(m => m.t)) : null), [narrowed, q, view]);
    const sum = useMemo(() => summarise(models), [models]);

    const [bodyRef, bodyW] = useWidth();
    const cards = layout === "charts";
    const perRow = Math.max(1, Math.floor(bodyW / 300));
    const cols = SETS[setKey]?.cols || SETS.overview.cols;
    const grid = useMemo(() => gridOf(cols), [cols]), minW = useMemo(() => minWidthOf(cols), [cols]);
    const rowH = phone ? PHONE_H : DENSITY[density] || 50;
    // `items` drives the window; `flat` is the reading order used by ↑ ↓ and the panel's "3 of 60".
    const { items, flat, itemOf } = useMemo(() => {
        const items = [], flat = [], itemOf = new Map();
        const push = list => {
            if (cards) for (const c of chunk(list, perRow)) { c.forEach(m => itemOf.set(m.t, items.length)); items.push({ h: CARD_H, key: c[0].t, cards: c }); }
            else for (const m of list) { itemOf.set(m.t, items.length); items.push({ h: rowH, key: m.t, m }); }
            flat.push(...list);
        };
        if (group === "none") push(view);
        else {
            const by = new Map();
            for (const m of view) { const k = group === "stage" ? (m.stage ? `Stage ${m.stage}` : "No stage") : m.ind || "Industry not known"; by.has(k) ? by.get(k).push(m) : by.set(k, [m]); }
            const g = [...by].map(([name, l]) => { const r = l.map(m => m.rs).filter(v => v != null); return { name, l, n: l.length, rs: r.length ? Math.round(r.reduce((a, b) => a + b, 0) / r.length) : null, d1: median(l.map(m => m.d1).filter(v => v != null)) }; });
            const rank = { "Stage 2": 0, "Stage 1": 1, "Stage 3": 2, "Stage 4": 3, "No stage": 4 };
            g.sort(group === "stage" ? (a, b) => rank[a.name] - rank[b.name] : (a, b) => (b.rs ?? -1) - (a.rs ?? -1));
            for (const x of g) { items.push({ h: GROUP_H, key: `g:${x.name}`, g: x }); push(x.l); }
        }
        return { items, flat, itemOf };
    }, [view, group, cards, perRow, rowH]);
    const win_ = useWindowed(items);
    const setBody = useCallback(el => { win_.el.current = el; bodyRef(el); }, [bodyRef]); // eslint-disable-line react-hooks/exhaustive-deps

    // ── Selection ─────────────────────────────────────────────────
    const [sel, setSel] = useState(null);
    const selPos = flat.findIndex(m => m.t === sel);
    const shownSel = useDeferredValue(sel);                         // the row highlights first, the panel follows
    const shown = models.find(m => m.t === shownSel), shownPos = flat.findIndex(m => m.t === shownSel);
    const S = useRef({}); S.current = { flat, sel, selPos, open, itemOf, pane, phone, ordered, activeId, cards, perRow, models };
    const openStock = useCallback(t => { const s = S.current; if (s.open && s.sel === t && !s.phone) { setOpen(false); return; } setSel(t); setOpen(true); }, []);
    const showStock = useCallback(t => { setSel(t); setOpen(true); setSheet(null); const i = S.current.itemOf.get(t); if (i != null) win_.reveal(i, HEAD_H); }, [win_.reveal]); // eslint-disable-line react-hooks/exhaustive-deps
    const step = useCallback(n => {
        const { flat, selPos, itemOf } = S.current; if (!flat.length) return;
        const m = flat[selPos < 0 ? 0 : Math.max(0, Math.min(flat.length - 1, selPos + n))];
        setSel(m.t); win_.reveal(itemOf.get(m.t), S.current.cards ? 0 : HEAD_H);
    }, [win_.reveal]); // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => { setSel(null); setOpen(false); if (win_.el.current) win_.el.current.scrollTop = 0; }, [activeId]); // eslint-disable-line react-hooks/exhaustive-deps
    // Have the neighbours ready, so stepping through a list with ↑ ↓ shows each chart straight away.
    useEffect(() => { if (!open || shownPos < 0) return; const h = setTimeout(() => { prefetchStock(flat[shownPos + 1]?.t, token); prefetchStock(flat[shownPos + 2]?.t, token); prefetchStock(flat[shownPos - 1]?.t, token); }, 120); return () => clearTimeout(h); }, [open, shownPos, flat, token]);

    // ── News ──────────────────────────────────────────────────────
    const [news, setNews] = useState({ id: null, list: null });
    const newsList = news.id === activeId ? news.list : null;
    const newsPull = useRef(0);
    const loadNews = useCallback(async force => {
        const id = activeId; if (!id || !tickKey) return;
        const c = lsGet(newsKey(uid, id));
        if (c?.data?.length) setNews({ id, list: c.data });
        if (!force && c && Date.now() - c.ts < 2 * MIN) return;
        const me = ++newsPull.current;
        try { const list = await fetchNews(tickKey.split(","), token); lsSet(newsKey(uid, id), { ts: Date.now(), data: list }); if (me === newsPull.current) setNews({ id, list }); }
        catch { if (me === newsPull.current) setNews(p => (p.id === id && p.list ? p : { id, list: [] })); }
    }, [activeId, tickKey, uid, token]);
    useEffect(() => { loadNews(); }, [loadNews]);
    useEffect(() => { if (activeId && raw && !tickKey) setNews({ id: activeId, list: [] }); }, [activeId, raw, tickKey]);
    // "New" = filed after you last looked at this list's news.
    const seenKey = `wl9_seen_${uid}_${activeId}`, newest = newsList?.[0]?.announcement_datetime;
    const [seen, setSeen] = useState({ k: null, at: null });
    useEffect(() => { setSeen({ k: seenKey, at: lsGet(seenKey) }); }, [seenKey]);
    const seenAt = seen.k === seenKey ? seen.at : null;
    const fresh = useMemo(() => (seenAt && newsList ? newsList.filter(a => a.announcement_datetime > seenAt).length : 0), [seenAt, newsList]);
    const reading = pane === "news" || sheet === "news";
    useEffect(() => { if (reading && newest) lsSet(seenKey, newest); else if (!reading && newest) { const s = lsGet(seenKey); if (!s) lsSet(seenKey, newest); setSeen({ k: seenKey, at: s ?? newest }); } }, [reading, newest, seenKey]);

    // ── Actions ───────────────────────────────────────────────────
    const [toast, setToast] = useState(null);
    useEffect(() => { if (!toast) return; const h = setTimeout(() => setToast(null), toast.undo ? 7000 : 4000); return () => clearTimeout(h); }, [toast]);
    const edit = useCallback((id, fn) => { const e = listStore.get(id); writeList(uid, id, fn(e?.rows || [])); bumpRows(n => n + 1); }, [uid]);
    const onStar = useCallback(async (t, on) => {
        edit(activeId, r => r.map(x => (x.ticker === t ? { ...x, is_starred: on } : x))); setStar(activeId, t, on);
        try { await PATCH(`watchlist_items?watchlist_id=eq.${activeId}&ticker=eq.${enc(t)}`, { is_starred: on }, token); }
        catch { console.warn("[Watchlist] star not synced; kept on this device"); }
    }, [activeId, edit, token]);
    const addOne = useCallback(async (id, t, name, star) => {
        const here = id === activeId;
        if (here) edit(id, r => (r.some(x => x.ticker === t) ? r : [{ ticker: t, name: name || null, is_starred: !!star, _pending: true }, ...r]));
        try {
            await POST("watchlist_items", { watchlist_id: id, ticker: t }, token);
            if (star) { setStar(id, t, true); await PATCH(`watchlist_items?watchlist_id=eq.${id}&ticker=eq.${enc(t)}`, { is_starred: true }, token).catch(() => { }); }
            saveMembers(m => ({ ...m, [id]: [...new Set([...(m[id] || []), t])] }));
            load(id, true);
            return true;
        } catch { if (here) edit(id, r => r.filter(x => !(x.ticker === t && x._pending))); return false; }
    }, [activeId, edit, load, saveMembers, token]);
    const dropOne = useCallback(async (id, t) => {
        await DELETE(`watchlist_items?watchlist_id=eq.${id}&ticker=eq.${enc(t)}`, token);
        saveMembers(m => ({ ...m, [id]: (m[id] || []).filter(x => x !== t) }));
    }, [saveMembers, token]);
    const onRemove = useCallback(async t => {
        const id = activeId, was = listStore.get(id)?.rows.find(r => r.ticker === t), s = S.current;
        if (s.sel === t) { const nx = s.flat[s.selPos + 1] || s.flat[s.selPos - 1]; setSel(nx?.t ?? null); if (!nx || s.phone) setOpen(false); }
        edit(id, r => r.filter(x => x.ticker !== t));
        try {
            await dropOne(id, t);
            setToast({ text: `${t} removed`, undo: async () => { setToast(null); if (!(await addOne(id, t, was?.name, was?.is_starred))) setToast({ text: `${t} couldn’t be put back. Add it again from Add stocks.` }); } });
        } catch { if (was) edit(id, r => [was, ...r]); setToast({ text: `${t} couldn’t be removed. Check your connection and try again.` }); }
    }, [activeId, edit, dropOne, addOne]);
    const onToggleList = useCallback(async (id, t, on) => {
        const name = S.current.ordered.find(l => l.id === id)?.name;
        try { if (on) { if (!(await addOne(id, t))) throw 0; } else { await dropOne(id, t); load(id, true); } setToast({ text: `${t} ${on ? "added to" : "removed from"} ${name}` }); }
        catch { setToast({ text: `${name} couldn’t be updated. Try again.` }); }
    }, [addOne, dropOne, load]);
    const onBulk = useCallback(async ts => {
        const id = activeId, r = await bulkAddTickers(id, ts, token);
        if (r.added.length) { saveMembers(m => ({ ...m, [id]: [...new Set([...(m[id] || []), ...r.added])] })); await load(id, true); }
        return r;
    }, [activeId, load, saveMembers, token]);
    const pickList = useCallback(id => { setPickedId(id); lsSet(`wl9_active_${uid}`, id); setSheet(null); }, [uid]);
    const onCreate = useCallback(async name => {
        if (lists.length >= MAX_WATCHLISTS) return `You can keep up to ${MAX_WATCHLISTS} lists.`;
        try { const r = await POST("watchlists", { user_id: uid, name }, token), n = Array.isArray(r) ? r[0] : r; saveLists(p => [...p, n]); listStore.set(n.id, { rows: [], ts: 0, rev: 0 }); pickList(n.id); return null; }
        catch (e) { return /Maximum/.test(e.message) ? e.message : "The list couldn’t be created. Try again."; }
    }, [lists.length, uid, token, saveLists, pickList]);
    const onRename = useCallback(async (id, name) => {
        const old = S.current.ordered.find(l => l.id === id)?.name; if (old === name) return;
        const put = n => saveLists(p => p.map(l => (l.id === id ? { ...l, name: n } : l))); put(name);
        try { await PATCH(`watchlists?id=eq.${id}`, { name }, token); } catch { put(old); setToast({ text: "The name couldn’t be saved. Try again." }); }
    }, [saveLists, token]);
    const onDelete = useCallback(async id => {
        const gone = S.current.ordered.find(l => l.id === id);
        try { await DELETE(`watchlists?id=eq.${id}`, token); saveLists(p => p.filter(l => l.id !== id)); setToast({ text: `${gone?.name} deleted` }); }
        catch { setToast({ text: `${gone?.name} couldn’t be deleted. Try again.` }); }
    }, [saveLists, token]);
    const onReorder = useCallback(ids => {
        const at = new Map(ids.map((id, i) => [id, i]));
        saveLists(p => p.map(l => ({ ...l, sort_order: at.get(l.id) ?? l.sort_order })));
        Promise.all(ids.map((id, i) => PATCH(`watchlists?id=eq.${id}`, { sort_order: i }, token))).catch(() => setToast({ text: "The new order couldn’t be saved." }));
    }, [saveLists, token]);
    const refresh = async () => {
        setBusy(true);
        [dayCache, sparkCache, resultsCache, ratioCache].forEach(c => c.clear(tickers));
        [barsCache, indicatorCache, quartersCache, eventsCache, filingsCache].forEach(c => c.clear());
        await Promise.all([load(activeId, true), loadNews(true), dayCache.ensure(tickers, token), sparkCache.ensure(tickers, token), resultsCache.ensure(tickers, token), ratioCache.ensure(tickers, token)]);
        bumpData(n => n + 1); setBusy(false);
    };
    const exportCsv = () => {
        const C = [["Ticker", "t"], ["Company", "name"], ["Industry", "ind"], ["Price", "px"], ["1D %", "d1"], ["1W %", "w1"], ["3M %", "r3"], ["6M %", "r6"], ["12M %", "r12"], ["RS", "rs"], ["Stage", "stage"], ["vs 50 DMA %", "v50"], ["vs 200 DMA %", "v200"], ["vs 20W high %", "vp"], ["From 52W high %", "fh"], ["Relative volume", "rv"], ["Market cap Cr", "cap"], ["Score", "score"], ["P/E", "pe"], ["vs industry P/E %", "pei"], ["PEG", "peg"], ["ROE %", "roe"], ["ROCE %", "roce"], ["Operating margin %", "opm"], ["Debt to equity", "de"], ["Quarter", "lq"], ["Sales YoY %", "sy"], ["Profit YoY %", "py"], ["Sales 3Y CAGR %", "s3"], ["Profit 3Y CAGR %", "p3"], ["Promoter %", "pro"], ["Promoter change 1Y", "proc"], ["Next results", "res"], ["Starred", "star"]];
        const cell = v => { const s = v == null ? "" : typeof v === "number" ? String(+v.toFixed(2)) : v === true ? "Yes" : v === false ? "" : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
        const a = document.createElement("a");
        a.href = URL.createObjectURL(new Blob(["\ufeff" + [C.map(c => c[0]), ...flat.map(m => C.map(c => m[c[1]]))].map(r => r.map(cell).join(",")).join("\r\n")], { type: "text/csv" }));
        a.download = `${active?.name || "watchlist"}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    };
    const onSort = useCallback(k => setSort(s => (s.k === k ? { k, asc: !s.asc } : { k, asc: ["t", "ind", "res", "pe", "pei", "peg", "de"].includes(k) })), [setSort]);
    const clearAll = () => { setLens(NONE); setFilters({}); setStarOnly(false); setQuery(""); };
    const has = useCallback(t => S.current.models.some(m => m.t === t), []);

    // ── Keyboard ──────────────────────────────────────────────────
    const findRef = useRef(null), sideRef = useRef(null), overSide = useRef(false);
    const [pop, setPop] = useState(null);                           // "add" | "filter" | "more"
    const popRef = useDismiss(!!pop, () => setPop(null));
    const K = useRef(null);
    K.current = e => {
        if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || pop || sheet) return;
        const el = e.target, typing = el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);
        if (typing || el.closest?.('[role="dialog"]')) return;
        const s = S.current, k = e.key, cur = s.sel, take = () => e.preventDefault();
        const down = k === "ArrowDown" || k === "j", up = k === "ArrowUp" || k === "k";
        if ((down || up) && overSide.current && s.pane !== "stock") { const sc = sideRef.current?.querySelector(".scroll.w9-pane"); if (sc && k.startsWith("Arrow")) { take(); sc.scrollBy({ top: down ? 90 : -90 }); return; } }
        if (down) { take(); step(s.cards ? s.perRow : 1); }
        else if (up) { take(); step(s.cards ? -s.perRow : -1); }
        else if (s.cards && (k === "ArrowRight" || k === "ArrowLeft")) { take(); step(k === "ArrowRight" ? 1 : -1); }
        else if (k === "Enter" && cur && !/^(BUTTON|A)$/.test(el.tagName) && el.getAttribute?.("role") !== "link") { take(); openStock(cur); }
        else if (k === "Escape") { if (s.open) setOpen(false); else if (query) setQuery(""); else setSel(null); }
        else if (k === "s" && cur) { const m = s.models.find(x => x.t === cur); if (m) onStar(cur, !m.star); }
        else if (k === "a" && cur) { take(); openAlertDialog(cur); }
        else if (k === "f" && findRef.current) { take(); findRef.current.focus(); }
        else if (k === "v") setLayout(l => (l === "charts" ? "table" : "charts"));
        else if (k === "[" || k === "]") { const i = s.ordered.findIndex(l => l.id === s.activeId), n = s.ordered[i + (k === "]" ? 1 : -1)]; if (n) pickList(n.id); }
    };
    useEffect(() => { const h = e => K.current(e); document.addEventListener("keydown", h); return () => document.removeEventListener("keydown", h); }, []);

    const vars = useMemo(() => cssVars(T, dark) + CSS, [T, dark]);
    if (!session) return <><style>{vars}</style><div className="w9"><div className="w9-shell"><div className="w9-empty" style={{ margin: "auto" }}><b>Log in to see your watchlists</b>They are saved to your account and open on every device.</div></div></div></>;

    // ── Pieces shared by desktop and phone ────────────────────────
    const loading = !!activeId && !raw && loadErr !== activeId;
    const nFilters = Object.keys(filters).length;
    const railEl = <Rail lists={ordered} activeId={activeId} stats={stats} onPick={pickList} onHover={warm} onCreate={onCreate} onRename={onRename} onDelete={onDelete} onReorder={onReorder} phone={phone} onClose={() => setSheet(null)} />;
    const addEl = <AddStocks key={activeId} listName={active?.name} has={has} token={token} onAdd={(t, n) => addOne(activeId, t, n)} onBulk={onBulk} />;
    const stockEl = shown && <StockPane m={shown} pos={shownPos} count={flat.length} token={token} T={T} onStep={step} onStar={onStar} onRemove={onRemove} onOpenTicker={onOpenTicker} lists={ordered} members={members} activeId={activeId} onToggleList={onToggleList} />;
    const newsEl = <NewsPane news={newsList} seenAt={seenAt} token={token} onPick={showStock} />;
    const resEl = <ResultsPane tickers={tickers} token={token} onPick={showStock} />;
    const empty = !listsReady || loading ? null
        : listsErr && !lists.length ? <div className="w9-empty"><b>Your watchlists didn’t load</b>Check your connection.<button className="w9-b line" onClick={loadLists}>Try again</button></div>
            : !activeId ? <div className="w9-empty"><b>Create your first watchlist</b>Group the stocks you follow, then rank them by strength, trend and growth.<button className="w9-b pri" onClick={() => onCreate("My Watchlist")}><Icon n="plus" />Create a list</button></div>
                : !raw ? <div className="w9-empty"><b>{active?.name} didn’t load</b>Check your connection.<button className="w9-b line" onClick={() => { setLoadErr(null); load(activeId, true); }}>Try again</button></div>
                    : !models.length ? <div className="w9-empty"><b>{active?.name} is empty</b>Add stocks to track their strength, trend and results.<button className="w9-b pri" onClick={() => (phone ? setSheet("add") : setPop("add"))}><Icon n="plus" />Add stocks</button></div>
                        : !flat.length ? <div className="w9-empty"><b>{q ? `Nothing matches “${query.trim()}”` : "No stocks match"}</b>{q ? "Try a ticker or part of the company name." : "Remove a filter to see more of this list."}<button className="w9-b line" onClick={clearAll}>Show all {models.length}</button></div> : null;

    const body = (
        <div ref={setBody} className="w9-tb scroll" role={cards || phone ? undefined : "grid"} aria-label={active?.name} aria-rowcount={cards || phone ? undefined : flat.length} style={{ "--vw": `${bodyW}px` }}>
            {!listsReady || loading ? <div aria-busy="true" style={{ padding: "8px 16px" }}>{Array.from({ length: 12 }, (_, i) => <div key={i} className="w9-sk" style={{ height: 30, margin: "10px 0 20px", opacity: 1 - i * 0.07 }} />)}</div>
                : empty || <div style={{ minWidth: cards || phone ? 0 : minW }}>
                    {!cards && !phone && <HeadRow cols={cols} grid={grid} sort={sort} onSort={onSort} />}
                    <div style={{ height: win_.before }} />
                    {items.slice(win_.a, win_.b).map(it => it.g ? <GroupHead key={it.key} g={it.g} />
                        : it.cards ? <div key={it.key} className="w9-cards" style={{ gridTemplateColumns: `repeat(${perRow},minmax(0,1fr))` }}>{it.cards.map(m => <ChartCard key={m.t} m={m} w={bodyW / perRow} selected={sel === m.t} onOpen={openStock} onStar={onStar} />)}</div>
                            : phone ? <PhoneRow key={it.key} m={it.m} sortKey={sort.k} onOpen={openStock} onStar={onStar} />
                                : <Row key={it.key} m={it.m} cols={cols} grid={grid} h={rowH} selected={sel === it.key} onOpen={openStock} onStar={onStar} onRemove={onRemove} />)}
                    <div style={{ height: win_.after }} />
                </div>}
        </div>
    );
    const lensEl = models.length > 0 && (
        <div className="w9-lens" role="group" aria-label="Quick views">
            <button className="w9-chip" aria-pressed={starOnly} disabled={!counts.star && !starOnly} onClick={() => setStarOnly(v => !v)}><Icon n="star" s={13} fill={starOnly} />Starred <b>{counts.star}</b></button>
            {LENSES.map(l => { const on = lens.includes(l.k); return <button key={l.k} className="w9-chip" title={l.hint} aria-pressed={on} disabled={!counts[l.k] && !on} onClick={() => setLens(p => (on ? p.filter(x => x !== l.k) : [...p, l.k]))}>{l.label} <b>{counts[l.k]}</b></button>; })}
            {(narrowed || q) && <button className="w9-b" style={{ height: 28 }} onClick={clearAll}>Clear</button>}
        </div>
    );
    const toastEl = toast && <div className="w9-toast" role="status">{toast.text}{toast.undo ? <button onClick={toast.undo}>Undo</button> : <span style={{ width: 8 }} />}</div>;
    const staleEl = loadErr === activeId && raw && <span className="neg">Couldn’t refresh. Showing data saved {new Date(raw.savedAt || raw.ts).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}</span>;

    // ── Phone ─────────────────────────────────────────────────────
    if (phone) {
        const sorts = ["rs", "d1", "w1", "r3", "r6", "r12", "fh", "cap", "rv", "v50", "stage", "score", "sy", "py", "roe", "roce", "pe", "res", "t"];
        return (
            <><style>{vars}</style>
                <div className="w9 ph"><div className="w9-shell"><div className="w9-main">
                    <div className="w9-bar">
                        <button className="w9-b ic" aria-label="Manage watchlists" onClick={() => setSheet("lists")}><Icon n="list" s={18} /></button>
                        <label className="w9-find" style={{ flex: 1, height: 38 }}><Icon n="search" s={15} /><input value={query} onChange={e => setQuery(e.target.value)} placeholder={`Find in ${active?.name || "list"}`} aria-label="Find a stock in this list" />{query && <button aria-label="Clear" onClick={() => setQuery("")}><Icon n="x" s={14} /></button>}</label>
                        <button className="w9-b ic" style={{ position: "relative" }} aria-label={`News${fresh ? `, ${fresh} new` : ""}`} onClick={() => setSheet("news")}><Icon n="news" s={18} />{fresh > 0 && <span className="w9-new" style={{ position: "absolute", top: 3, right: 1 }}>{fresh > 99 ? "99+" : fresh}</span>}</button>
                        <button className="w9-b ic" aria-label="Results calendar" onClick={() => setSheet("results")}><Icon n="cal" s={18} /></button>
                        <button className="w9-b ic pri" aria-label="Add stocks" disabled={!activeId} onClick={() => setSheet("add")}><Icon n="plus" s={18} /></button>
                    </div>
                    {ordered.length > 1 && <div className="w9-tabs" role="tablist" aria-label="Watchlists">{ordered.map(l => <button key={l.id} role="tab" aria-selected={l.id === activeId} ref={el => { if (el && l.id === activeId && el.dataset.v !== activeId) { el.dataset.v = activeId; el.parentNode.scrollLeft = el.offsetLeft - 60; } }} onClick={() => pickList(l.id)}>{l.name}</button>)}</div>}
                    {models.length > 0 && <div className="w9-psum"><span><b className="pos">{sum.up}</b> up, <b className="neg">{sum.down}</b> down</span><span>Average RS <b>{sum.rs ?? DASH}</b></span><span><b>{sum.a50 ?? DASH}%</b> above 50 DMA</span></div>}
                    {lensEl}
                    {models.length > 0 && <div style={{ display: "flex", alignItems: "center", gap: 4, padding: "0 6px 6px 14px", flexShrink: 0 }}>
                        <span className="sub" style={{ flex: 1 }}>{flat.length === models.length ? plural(models.length, "stock") : `${flat.length} of ${models.length}`}</span>
                        <select value={sort.k} aria-label="Sort by" style={{ border: 0, background: "none", height: 34, fontSize: 14, textAlign: "right", color: "var(--tx)" }} onChange={e => onSort(e.target.value)}>{sorts.map(k => <option key={k} value={k}>Sort: {k === "fh" ? "Near high" : COLS[k].label}</option>)}</select>
                        <button className="w9-b ic" style={{ height: 34 }} aria-label={sort.asc ? "Lowest first" : "Highest first"} onClick={() => onSort(sort.k)}><Icon n={sort.asc ? "up" : "down"} s={14} /></button>
                        <button className={`w9-b ic${cards ? " on" : ""}`} style={{ height: 34 }} aria-label="Charts" aria-pressed={cards} onClick={() => setLayout(cards ? "table" : "charts")}><Icon n="candles" /></button>
                        <button className={`w9-b ic${nFilters ? " on" : ""}`} style={{ height: 34 }} aria-label="Filters" onClick={() => setSheet("filter")}><Icon n="filter" /></button>
                    </div>}
                    {body}
                    {staleEl && <div className="w9-foot">{staleEl}</div>}
                    {toastEl}
                </div></div>
                    {sheet === "lists" && <Sheet label="Watchlists" onClose={() => setSheet(null)}>{railEl}</Sheet>}
                    {sheet === "add" && <Sheet full label="Add stocks" onClose={() => setSheet(null)}><div className="w9-side"><div className="tabs"><b style={{ flex: 1, fontSize: 15, fontWeight: 600 }}>Add to {active?.name}</b><button className="w9-b ic" aria-label="Close" onClick={() => setSheet(null)}><Icon n="x" /></button></div>{addEl}</div></Sheet>}
                    {sheet === "filter" && <Sheet label="Filters" onClose={() => setSheet(null)}><Filters f={filters} setF={setFilters} count={flat.length} onClose={() => setSheet(null)} /></Sheet>}
                    {(sheet === "news" || sheet === "results") && <Sheet full label={sheet === "news" ? "News" : "Results"} onClose={() => setSheet(null)}><div className="w9-side"><div className="tabs"><b style={{ flex: 1, fontSize: 15, fontWeight: 600 }}>{sheet === "news" ? "News" : "Results calendar"}</b><button className="w9-b ic" aria-label="Close" onClick={() => setSheet(null)}><Icon n="x" /></button></div>{sheet === "news" ? newsEl : resEl}</div></Sheet>}
                    {open && !sheet && shown && <Sheet full label={shown.t} onClose={() => setOpen(false)}><div className="w9-side"><div className="tabs" style={{ height: 40, justifyContent: "flex-end" }}><button className="w9-b ic" aria-label="Close" onClick={() => setOpen(false)}><Icon n="x" /></button></div>{stockEl}</div></Sheet>}
                </div></>
        );
    }

    // ── Desktop / tablet ──────────────────────────────────────────
    const narrow = bodyW > 0 && bodyW < 940;
    const TABS = [["stock", "Stock"], ["news", "News"], ["results", "Results"]];
    const setPane = p => { if (p === "stock") { if (!sel && flat[0]) setSel(flat[0].t); setOpen(true); } else { setOpen(false); setBasePane(p); } };
    const menu = (on, icon, label, fn) => <button role="menuitem" onClick={() => { fn(); setPop(null); }}><Icon n={icon} s={15} /><span style={{ flex: 1 }}>{label}</span>{on ? <Icon n="check" s={14} /> : null}</button>;
    return (
        <><style>{vars}</style>
            <div className="w9"><div className="w9-shell">
                {rail && railEl}
                <div className="w9-main">
                    <div className="w9-bar">
                        <button className="w9-b ic" aria-label={rail ? "Hide watchlists" : "Show watchlists"} title={rail ? "Hide watchlists" : "Show watchlists"} onClick={() => setRail(!rail)}><Icon n="rail" /></button>
                        <h1 className="trunc" title={active?.name}>{active?.name || "Watchlists"}</h1>
                        <span className="gap" />
                        {activeId && <>
                            <label className="w9-find"><Icon n="search" s={14} /><input ref={findRef} value={query} onChange={e => setQuery(e.target.value)} placeholder="Find in list" aria-label="Find a stock in this list" onKeyDown={e => { if (e.key === "Escape") { setQuery(""); e.currentTarget.blur(); } else if (e.key === "Enter" && flat[0]) { showStock(flat[0].t); e.currentTarget.blur(); } }} />{query && <button aria-label="Clear" onClick={() => setQuery("")}><Icon n="x" s={13} /></button>}</label>
                            <div className="w9-seg" role="group" aria-label="Layout">{[["table", "Table"], ["charts", "Charts"]].map(([k, l]) => <button key={k} aria-label={l} title={l} aria-pressed={layout === k} onClick={() => setLayout(k)}><Icon n={k === "table" ? "table" : "candles"} s={14} />{!narrow && l}</button>)}</div>
                            <div style={{ position: "relative" }} ref={pop === "filter" ? popRef : undefined}>
                                <button className={`w9-b${nFilters ? " on" : ""}`} aria-label={nFilters ? `Filter, ${nFilters} on` : "Filter"} aria-expanded={pop === "filter"} aria-haspopup="dialog" onClick={() => setPop(p => (p === "filter" ? null : "filter"))}><Icon n="filter" />{!narrow && "Filter"}{nFilters ? ` ${nFilters}` : ""}</button>
                                {pop === "filter" && <div className="w9-pop" role="dialog" aria-label="Filters" style={{ width: 460 }}><Filters f={filters} setF={setFilters} count={flat.length} onClose={() => setPop(null)} /></div>}
                            </div>
                            <div style={{ position: "relative" }} ref={pop === "more" ? popRef : undefined}>
                                <button className="w9-b ic" aria-label="More options" title="More options" aria-expanded={pop === "more"} aria-haspopup="menu" onClick={() => setPop(p => (p === "more" ? null : "more"))}><Icon n={busy ? "refresh" : "more"} className={busy ? "spin" : undefined} /></button>
                                {pop === "more" && <div className="w9-pop w9-menu" role="menu">
                                    {menu(0, "refresh", "Refresh data", refresh)}
                                    {menu(0, "ext", "Export as CSV", exportCsv)}
                                    {onTechnoFunda && menu(0, "chart", "Open in FinEdge screener", () => onTechnoFunda({ label: active?.name, tickers: flat.map(m => m.t) }))}
                                    <hr /><div className="hd">Group by</div>
                                    {[["none", "Nothing"], ["industry", "Industry"], ["stage", "Stage"]].map(([k, l]) => <React.Fragment key={k}>{menu(group === k, k === "none" ? "table" : "list", l, () => setGroup(k))}</React.Fragment>)}
                                    <hr />{menu(density === "tight", "table", "Compact rows", () => setDensity(d => (d === "tight" ? "roomy" : "tight")))}
                                    {menu(showSum, "chart", "Summary", () => setShowSum(v => !v))}
                                </div>}
                            </div>
                            {!pane && <button className="w9-b" onClick={() => setPane("news")}><Icon n="news" />News{fresh > 0 && <span className="w9-new">{fresh}</span>}</button>}
                            <div style={{ position: "relative" }} ref={pop === "add" ? popRef : undefined}>
                                <button className="w9-b pri" aria-expanded={pop === "add"} aria-haspopup="dialog" onClick={() => setPop(p => (p === "add" ? null : "add"))}><Icon n="plus" />Add stocks</button>
                                {pop === "add" && <div className="w9-pop" role="dialog" aria-label={`Add stocks to ${active?.name}`} style={{ width: 340 }}>{addEl}</div>}
                            </div>
                        </>}
                    </div>
                    {showSum && models.length > 0 && <Summary s={sum} models={models} dim={dim} selected={sel} onOpen={showStock} w={bodyW} />}
                    <div style={{ display: "flex", alignItems: "center", borderTop: models.length ? "1px solid var(--soft)" : 0 }}>
                        <div style={{ flex: 1, minWidth: 0 }}>{lensEl}</div>
                        {models.length > 0 && !cards && narrow && <select className="w9-pick" aria-label="Columns" value={setKey} onChange={e => setSetKey(e.target.value)}>{Object.entries(SETS).map(([k, s]) => <option key={k} value={k}>{s.label}</option>)}</select>}
                        {models.length > 0 && !cards && !narrow && <div className="w9-seg" role="group" aria-label="Columns" style={{ margin: "0 14px 0 6px" }}>{Object.entries(SETS).map(([k, s]) => <button key={k} aria-pressed={setKey === k} onClick={() => setSetKey(k)}>{s.label}</button>)}</div>}
                    </div>
                    {body}
                    {models.length > 0 && <div className="w9-foot">
                        <span>{flat.length === models.length ? plural(models.length, "stock") : `${flat.length} of ${plural(models.length, "stock")}`}</span>
                        {sum.date && <span>Close of {fDate(sum.date)}</span>}<span>Median market cap {fCap(sum.cap)}</span>{staleEl}
                        <span style={{ flex: 1 }} />{bodyW > 900 && <><span><kbd>↑</kbd><kbd>↓</kbd>move</span><span><kbd>Enter</kbd>open</span><span><kbd>S</kbd>star</span><span><kbd>A</kbd>alert</span><span><kbd>F</kbd>find</span><span><kbd>V</kbd>charts</span><span><kbd>[</kbd><kbd>]</kbd>lists</span></>}
                    </div>}
                    {toastEl}
                </div>
                {pane && activeId && <aside ref={sideRef} className={`w9-side${floatSide ? " float" : ""}`} aria-label="Side panel" onPointerEnter={() => { overSide.current = true; }} onPointerLeave={() => { overSide.current = false; }}>
                    <div className="tabs">
                        <div className="w9-seg" role="tablist">{TABS.map(([k, l]) => <button key={k} role="tab" aria-selected={pane === k} disabled={k === "stock" && !flat.length} onClick={() => setPane(k)}>{l}{k === "news" && fresh > 0 && pane !== "news" && <span className="w9-new">{fresh > 99 ? "99+" : fresh}</span>}</button>)}</div>
                        <button className="w9-b ic" aria-label="Close panel" title="Close panel" onClick={() => { if (open && basePane) setOpen(false); else { setOpen(false); setBasePane(null); } }}><Icon n="x" /></button>
                    </div>
                    {pane === "stock" ? stockEl || <div className="w9-empty"><b>Pick a stock</b>Select a row to see its chart, levels and growth.</div> : pane === "news" ? newsEl : resEl}
                </aside>}
            </div></div></>
    );
}
