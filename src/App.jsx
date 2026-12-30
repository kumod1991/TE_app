import { useState, useEffect, useLayoutEffect, useMemo, useRef, useCallback, Fragment, createContext, useContext, Component, memo, lazy, Suspense, Children, cloneElement } from "react";
import { createPortal } from "react-dom";
const ForumModule = lazy(() => import("./ForumModule"));
const JournalSuite = lazy(() => import("./JournalSuite"));
const LearnModule = lazy(() => import("./LearnModule"));
const warmLearn = () => import("./LearnModule").then(m => m.prefetchLearn?.()).catch(() => { });
// Learn has its own pages under /learn. Choosing Learn again while reading a lesson returns to the contents page.
const isLearnPath = (p) => /^\/learn(\/|$)/.test(p);
const openLearnHome = () => window.dispatchEvent(new Event("te-learn-home"));
if (typeof window !== "undefined" && isLearnPath(window.location.pathname)) import("./LearnModule").catch(() => { });
const SectorRotationModule = lazy(() => import("./SectorRotationModule"));
// Loads the Sector Rotation code chunk and its data in the background.
const warmSectorRotation = () => import("./SectorRotationModule").then(m => m.prefetchSectorRotation?.()).catch(() => { });
const IndustryRotationModule = lazy(() => import("./IndustryRotationModule"));
const warmIndustryRotation = () => import("./IndustryRotationModule").then(m => m.prefetchIndustryRotation?.()).catch(() => { });
const WatchlistDashboard = lazy(() => import("./WatchlistDashboard"));
import AlertsPage, { AlertsBell, AlertDialogHost, openAlertDialog } from "./AlertsModule";
const CompareModule = lazy(() => import("./CompareModule"));
const FiiDiiModule = lazy(() => import("./FiiDiiModule"));
const prefetchFiiDiiData = () => import("./FiiDiiModule").then(m => m.prefetchFiiDiiData?.()).catch(() => { });
const OwnershipScansModule = lazy(() => import("./OwnershipScansModule"));
const prefetchOwnershipData = () => import("./OwnershipScansModule").then(m => m.prefetchOwnershipData?.()).catch(() => { });
const AnnouncementsModule = lazy(() => import("./AnnouncementsModule"));
const BigInvestorsModule = lazy(() => import("./BigInvestorsModule"));
const InsiderMarket = lazy(() => import("./InsiderMarket"));
const ConcallSearch = lazy(() => import("./ConcallSearch"));
const DeleteAccountPage = lazy(() => import("./DeleteAccountPage"));
import StockDashboard, { warmStockDashboardCaches, buildDashboardTheme, withAlpha, OpenTickerContext, canHoverPointer, openTickerFromEvent } from "./StockDashboard";
const PremiumTickerDashboard = lazy(() => import("./PremiumTickerDashboard"));
const ScreenerPro = lazy(() => import("./ScreenerPro"));
const prefetchScreenerPro = () => import("./ScreenerPro").then(m => m.prefetchScreenerPro?.()).catch(() => { });
const MarketBreadthView = lazy(() => import("./MarketBreadthView"));
const CommandPalette = lazy(() => import("./CommandPalette"));
// TechEdge › Screens names offered by the command palette (it opens Screens filtered to the one picked).
const PALETTE_SCREENS = ["52W High Breakout", "ADX/DI Momentum", "Bearish Tight Base", "Fresh Breakdown", "Fresh Breakout", "Fresh Breakout (Weekly)", "Fresh Gap Breakout (Weekly)", "High Tight Flag", "Multiyear High + Pullback", "Multiyear High Breakout", "Multiyear High Soon", "Pivot Breakout", "Pivot Retest", "Post Breakout Consolidation (Weekly)", "Post Breakout Extended (Weekly)", "Post Breakout Tight Base (Weekly)", "Power Trend", "Pullback to 50 DMA", "RS Improving", "RS Rating Leaders", "RSI Momentum", "Shallow Pullback", "Stage 2 Early", "Stage 4 Downtrend", "Strict Tight Base", "Tight Near Breakout", "Trend Template — 7 of 8", "Trend Template — All 8 Criteria", "Volatility Contraction", "Volume Breakout", "Volume Dry-up Pullback", "Volume Momentum", "Weekly Breakout Soon", "Weekly Pullback", "Weekly Tight Base", "Weinstein Tier-I", "Weinstein Tier-II", "Chart Patterns"];
// After the first screen is up, quietly download the pages people open most, so switching feels instant.
if (typeof window !== "undefined") {
    const warm = () => ["./PremiumTickerDashboard", "./ScreenerPro", "./WatchlistDashboard", "./JournalSuite", "./LearnModule"].forEach((m, i) => setTimeout(() => {
        if (m === "./PremiumTickerDashboard") import("./PremiumTickerDashboard").catch(() => { });
        else if (m === "./ScreenerPro") import("./ScreenerPro").catch(() => { });
        else if (m === "./JournalSuite") import("./JournalSuite").catch(() => { });
        else if (m === "./LearnModule") import("./LearnModule").catch(() => { });
        else import("./WatchlistDashboard").catch(() => { });
    }, i * 1500));
    const start = () => (window.requestIdleCallback ? window.requestIdleCallback(warm, { timeout: 6000 }) : setTimeout(warm, 3000));
    if (document.readyState === "complete") setTimeout(start, 2500); else window.addEventListener("load", () => setTimeout(start, 2500), { once: true });
}
import { fetchWeeklyOHLCFromDB, MiniCandleChart, ChartPreviewPopover, prefetchWeeklyCharts } from "./ChartPreviewPopover";
import { QuoteContext } from "./QuoteContext";
import { resolveStockPage, stockPath, stockSeo } from "./stockPages";
import { Capacitor } from "@capacitor/core";
import { initTelemetry, trackPage, trackAction, trackError, setTelemetryToken } from "./telemetry";
import { isNativeApp, listenNativePush, refreshNativePush, storedToken as nativePushToken, disableNativePush } from "./nativePush";
import { Browser } from "@capacitor/browser";
import { App as CapApp } from "@capacitor/app";
// import { Preferences } from "@capacitor/preferences";
export { QuoteContext };




const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;
const PUBLIC_SITE_URL = import.meta.env.VITE_SITE_URL || (typeof window !== "undefined" ? window.location.origin : "https://tradeedge.in");
const AUTH_SESSION_KEY = "te_supabase_session";
// ── Capacitor (Android/iOS) auth redirect ───────────────────────────────────
// Must match the intent-filter in AndroidManifest.xml AND the Redirect URLs list in Supabase.
const IS_NATIVE = Capacitor.isNativePlatform();
const NATIVE_REDIRECT = "in.tradeedge.app://auth-callback";
const AUTH_REDIRECT = IS_NATIVE ? NATIVE_REDIRECT : PUBLIC_SITE_URL;
const BRAND_LOGO_SRC = "/tradeedge_logo.png";

function loadPersistedSession() {
    try {
        const raw = localStorage.getItem(AUTH_SESSION_KEY);
        if (!raw) return null;
        const session = JSON.parse(raw);
        if (!session?.access_token || !session?.user?.id) return null;
        return session;
    } catch {
        return null;
    }
}

function savePersistedSession(session) {
    try {
        if (session?.access_token && session?.user?.id) {
            const value = JSON.stringify(session);
            localStorage.setItem(AUTH_SESSION_KEY, value);
            // Native app: keep a backup copy outside the WebView, which the OS can clear.
            if (IS_NATIVE) Preferences.set({ key: AUTH_SESSION_KEY, value }).catch(() => { });
        }
    } catch { }
}

function clearPersistedSession() {
    try { localStorage.removeItem(AUTH_SESSION_KEY); } catch { }
    if (IS_NATIVE) Preferences.remove({ key: AUTH_SESSION_KEY }).catch(() => { });
}

// Native app only: if the WebView's localStorage was wiped, restore the login
// from the Capacitor Preferences backup.
async function restoreNativeSession() {
    if (!IS_NATIVE) return null;
    try {
        const { value } = await Preferences.get({ key: AUTH_SESSION_KEY });
        if (!value) return null;
        const session = JSON.parse(value);
        if (!session?.access_token || !session?.user?.id) return null;
        try { localStorage.setItem(AUTH_SESSION_KEY, value); } catch { }
        return session;
    } catch {
        return null;
    }
}

const SAFE_PRODUCT_TAB = "watchlist";
const DEFAULT_APP_STATE = {
    productTab: "dashboard",
    page: "dashboard",
    financialSubPage: "screener",
    technicalSubPage: "breadth",
    legalInitialTab: "disclaimer",
};
const APP_ROUTE_MAP = {
    dashboard: "/dashboard",
    watchlist: "/watchlist",
    financial: "/fundamentals",
    technical: "/technicals",
    tradevault: "/journal",
    forum: "/forum",
    learn: "/learn",
    alerts: "/alerts",
    disclaimer: "/legal",
    "delete-account": "/delete-account",
};
const SITE_NAME = "TradeEdge";
const DEFAULT_SEO_DESCRIPTION = "TradeEdge is an Indian stock market analytics workspace for watchlists, screeners, FII/DII flows, market breadth, portfolio tracking, trade journaling, and stock research.";
const ROUTE_SEO = {
    dashboard: {
        title: "Indian Stock Market Dashboard",
        description: "Track Indian market momentum, breadth, leaders, sector moves, and stock analytics from one focused dashboard.",
    },
    watchlist: {
        title: "Stock Watchlist and Portfolio Tracking",
        description: "Build smarter Indian equity watchlists, monitor setups, compare strength, and follow stocks that matter.",
    },
    financial: {
        title: "Fundamental Stock Screener",
        description: "Screen Indian stocks using fundamentals, ownership, FII/DII activity, announcements, and research-ready company data.",
    },
    technical: {
        title: "Technical Screens and Market Breadth",
        description: "Find technical breakouts, pullbacks, relative strength leaders, and breadth signals for Indian markets.",
    },
    tradevault: {
        title: "Trade Journal, Portfolio and XIRR Tracker",
        description: "Record trades, track funds, review dividends, estimate capital gains, and analyze portfolio performance in one journal.",
    },
    forum: {
        title: "Investor Community Forum",
        description: "Discuss theses, share conviction calls, and debate Indian stocks with the TradeEdge investor community.",
    },
    learn: {
        title: "Learn Fundamental, Technical and F&O Analysis",
        description: "Step-by-step courses on fundamental analysis, technical analysis and F&O, with Indian company case studies and a glossary.",
    },
    alerts: {
        title: "Price & Signal Alerts",
        description: "Get alerted when a stock hits your price, enters Stage 2, crosses its 200-day average, nears a 52-week high or its RS rating jumps.",
        noindex: true,
    },
    "delete-account": {
        title: "Delete Account",
        description: "Permanently delete your TradeEdge account and associated data.",
        noindex: true,
    },
    disclaimer: {
        title: "Legal, Privacy and Contact",
        description: "Read TradeEdge disclaimers, privacy policy, terms of use, and contact information.",
    },
};
const SUB_ROUTE_SEO = {
    financial: {
        screener: { title: "Indian Stock Screener", description: "Filter Indian equities with quality, valuation, growth, ownership, and market data factors." },
        compare: { title: "Compare Stocks", description: "Compare up to four Indian stocks side by side: price performance, valuation, returns, growth, balance sheet, shareholding trend and RS rating." },
        fiidii: { title: "FII DII Flow Tracker", description: "Track FII and DII cash, index futures, stock futures, and institutional participation trends." },
        ownership: { title: "Ownership Scans", description: "Review promoter, FII, DII, public shareholder, and pledge changes across Indian companies." },
        insiders: { title: "Insider Trading Tracker", description: "See where promoters, directors and key managers of NSE companies are buying, selling and pledging shares, ranked by size and conviction." },
        investors: { title: "Big Investors Portfolio Tracker", description: "Track the disclosed stakes of well-known Indian investors: holdings, sector mix, and what they added or cut each quarter." },
        concalls: { title: "Concall Search", description: "Search what Indian companies said on their earnings calls, and see which topics are rising or fading each quarter." },
        announcements: { title: "Company Announcements", description: "Follow exchange filings, corporate announcements, presentations, and disclosure events." },
    },
    technical: {
        breadth: { title: "Market Breadth Dashboard", description: "Read participation, new highs, relative strength, trend alignment, and market internals for Indian equities." },
        screens: { title: "Technical Stock Screens", description: "Surface breakouts, pullbacks, high relative strength stocks, and volume-led moves." },
        rotation: { title: "Sector Rotation RRG", description: "Compare relative sector leadership, laggards, improving groups, and weakening pockets." },
        industries: { title: "Industry Rotation", description: "Every industry ranked by strength, breadth, momentum and growth, with the stocks leading each one." },
    },
    tradevault: {
        dashboard: { title: "Trading Dashboard", description: "Review realized and unrealized P&L, active exposure, portfolio health, and recent trading activity." },
        health: { title: "Portfolio Health Check", description: "Check sector concentration, lagging industries, 200-DMA breaks, weighted P/E, ROE and beta of your holdings against the Nifty 500." },
        trades: { title: "Trade Journal", description: "Log entries, exits, quantities, prices, and notes to understand trading behavior over time." },
        "fut-trades": { title: "Futures Trade Journal", description: "Log long and short NSE futures trades with lots, expiry, entry and exit, and track open futures positions against end-of-day bhavcopy prices." },
        analytics: { title: "Trading Analytics", description: "Analyze win rate, expectancy, drawdowns, best trades, worst trades, and execution quality." },
        "capital-gains": { title: "Capital Gains Tracker", description: "Estimate realized gains across Indian financial years from your trade journal." },
        portfolio: { title: "Portfolio Tracker", description: "Monitor holdings, live or end-of-day prices, exposure, allocation, and open trade performance." },
        funds: { title: "Funds and XIRR Tracker", description: "Track capital additions, withdrawals, cash flows, and return efficiency with XIRR context." },
        dividends: { title: "Dividend Tracker", description: "Audit dividend receipts and income history alongside your stock portfolio." },
    },
    legal: {
        about: { title: "About TradeEdge", description: "Learn what TradeEdge is, who it is for, and the research, screening, flow-tracking and trade journal tools it brings together for Indian equity investors." },
        disclaimer: { title: "Disclaimer", description: "Important TradeEdge financial, market data, liability, and investment-risk disclaimers." },
        privacy: { title: "Privacy Policy", description: "How TradeEdge handles account data, trade journal data, cookies, analytics, and deletion requests." },
        terms: { title: "Terms of Service", description: "Terms governing access to and use of the TradeEdge platform." },
        contact: { title: "Contact TradeEdge", description: "Contact TradeEdge for support, feedback, suggestions, and platform queries." },
    },
};
const STOCK_SUBPAGE = "stock"; // financialSubPage while a /ticker page is open, so no FinEdge menu item is highlighted
const FINANCIAL_ROUTE_SEGMENTS = new Set(["screener", "compare", "fiidii", "ownership", "insiders", "investors", "concalls", "announcements"]);
const TECHNICAL_ROUTE_SEGMENTS = new Set(["breadth", "screens", "rotation", "industries"]);
const JOURNAL_ROUTE_SEGMENTS = new Set(["dashboard", "health", "trades", "fut-trades", "analytics", "capital-gains", "funds", "dividends"]);
const LEGAL_ROUTE_SEGMENTS = new Set(["about", "disclaimer", "privacy", "terms", "contact"]);
const BreadthDataContext = createContext({ industryMap: {}, tablesLoading: true });
const useBreadthData = () => useContext(BreadthDataContext);

const supabase = {
    _session: null,
    _h: (token) => ({
        "Content-Type": "application/json",
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${token || SUPABASE_ANON_KEY}`
    }),

    async getValidToken() {
        const s = this._session || loadPersistedSession();
        if (!s) return null;
        // If token expires in less than 60 seconds, refresh it (shared, cross-tab safe)
        if (!s.expires_at || Date.now() / 1000 > s.expires_at - 60) {
            const out = await refreshPersistedSession(s);
            if (out.status === "ok") return out.session.access_token;
        }
        return s.access_token;
    },
    auth: {
        async signUp(email, password) {
            // The REST API reads redirect_to from the query string (the JS-SDK-style `options` body is ignored)
            const r = await fetch(`${SUPABASE_URL}/auth/v1/signup?redirect_to=${encodeURIComponent(AUTH_REDIRECT)}`, {
                method: "POST",
                headers: { "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY },
                body: JSON.stringify({ email, password })
            });
            const data = await r.json();
            if (data.error) throw new Error(data.error.message || data.msg || "Signup failed");
            return data;
        },
        async signIn(email, password) {
            const r = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
                method: "POST",
                headers: { "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY },
                body: JSON.stringify({ email, password })
            });
            const data = await r.json();
            if (data.access_token) {
                supabase._session = {
                    access_token: data.access_token,
                    refresh_token: data.refresh_token,
                    expires_at: Math.floor(Date.now() / 1000) + (data.expires_in || 3600),
                    user: data.user,
                };
                savePersistedSession(supabase._session);
            }
            return data;
        },
        async refreshSession(refresh_token, user) {
            const out = await _requestTokenRefresh(refresh_token, user);
            return out.status === "ok" ? out.session : null;
        },
        async signInWithGoogle() {
            const url = `${SUPABASE_URL}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(AUTH_REDIRECT)}`;
            if (IS_NATIVE) {
                await Browser.open({ url }); // Chrome Custom Tab; returns via deep link
            } else {
                window.location.href = url;
            }
        },
        // Parses tokens from a web URL or a deep-link URL (hash or query)
        async sessionFromUrl(url) {
            const [beforeHash, hash = ""] = String(url).split("#");
            const query = beforeHash.includes("?") ? beforeHash.split("?")[1] : "";
            const p = new URLSearchParams(hash);
            const q = new URLSearchParams(query);
            const access_token = p.get("access_token") || q.get("access_token");
            if (!access_token) return null;
            const refresh_token = p.get("refresh_token") || q.get("refresh_token");
            const expires_in = p.get("expires_in") || q.get("expires_in");
            const r = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${access_token}` } });
            const user = await r.json();
            return {
                access_token,
                refresh_token: refresh_token || null,
                expires_at: Math.floor(Date.now() / 1000) + (Number(expires_in) || 3600),
                user,
            };
        },
        async getSessionFromHash() {
            const session = await this.sessionFromUrl(window.location.href);
            if (session) window.history.replaceState(null, "", window.location.pathname);
            return session;
        },
    },
    async db(table, token) {
        const h = this._h(token);
        return {
            // Reads every page: PostgREST returns at most 1,000 rows per request.
            select: async () => {
                const all = [];
                for (let offset = 0; ; offset += 1000) {
                    const r = await fetch(`${SUPABASE_URL}/rest/v1/${table}?select=*&order=entry_date.desc,id.desc&limit=1000&offset=${offset}`, { headers: h });
                    const page = await r.json();
                    if (!Array.isArray(page)) return page;
                    all.push(...page);
                    if (page.length < 1000) return all;
                }
            },
            insert: async (data) => { const r = await fetch(`${SUPABASE_URL}/rest/v1/${table}`, { method: "POST", headers: { ...h, Prefer: "return=representation" }, body: JSON.stringify(data) }); return r.json(); },
            update: async (id, data) => { const r = await fetch(`${SUPABASE_URL}/rest/v1/${table}?id=eq.${id}`, { method: "PATCH", headers: { ...h, Prefer: "return=representation" }, body: JSON.stringify(data) }); return r.json(); },
            delete: async (id) => { await fetch(`${SUPABASE_URL}/rest/v1/${table}?id=eq.${id}`, { method: "DELETE", headers: h }); },
        };
    },
};

// ── Session refresh (shared by every caller) ────────────────────────────────
// Supabase rotates refresh tokens: each one can be spent once. If two callers
// (the 60s timer, getValidToken, the 401 interceptor, or a second browser tab)
// spend the same token at the same time, the loser gets "already used" and the
// whole session can be revoked. So every refresh goes through one function that
//   • de-duplicates concurrent calls inside this tab (one in-flight promise),
//   • serialises across tabs with the Web Locks API where available,
//   • adopts a session another tab already refreshed instead of reusing a spent token,
//   • and reports WHY it failed: "invalid" (the server rejected the refresh token —
//     the session is really over) vs "network" (offline / timeout / 5xx — keep the
//     user signed in and try again later).
const DEAD_SESSION_CODES = new Set([
    "refresh_token_not_found", "refresh_token_already_used",
    "session_not_found", "session_expired", "user_not_found", "user_banned",
]);
async function _requestTokenRefresh(refresh_token, user) {
    if (!refresh_token) return { status: "invalid" };
    try {
        const r = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
            method: "POST",
            headers: { "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY },
            body: JSON.stringify({ refresh_token }),
        });
        let data = null;
        try { data = await r.json(); } catch { /* non-JSON body */ }
        if (r.ok && data?.access_token) {
            return {
                status: "ok",
                session: {
                    access_token: data.access_token,
                    refresh_token: data.refresh_token || refresh_token,
                    expires_at: Math.floor(Date.now() / 1000) + (Number(data.expires_in) || 3600),
                    user: data.user || user,
                },
            };
        }
        // Log out only when Supabase itself says the session is over. Other 4xx responses
        // (captive-portal / proxy pages on mobile networks, odd gateway errors) keep the
        // user signed in and are retried later.
        const code = data?.error_code || data?.code;
        const msg = String(data?.error_description || data?.msg || data?.message || "");
        if (r.status >= 400 && r.status < 500 && r.status !== 429 &&
            (DEAD_SESSION_CODES.has(code) || /refresh token|session/i.test(msg))) {
            return { status: "invalid" };
        }
        return { status: "network" };
    } catch {
        return { status: "network" };
    }
}

let _refreshInFlight = null;
function refreshPersistedSession(current) {
    if (_refreshInFlight) return _refreshInFlight;
    const run = async () => {
        const base = current || supabase._session || loadPersistedSession();
        if (!base?.refresh_token) return { status: "invalid" };
        const stored = loadPersistedSession();
        const sameUser = stored?.user?.id && stored.user.id === base.user?.id;
        // Another tab already rotated the token and saved a still-valid session: just adopt it.
        if (sameUser && stored.refresh_token !== base.refresh_token && stored.expires_at && stored.expires_at - 60 > Date.now() / 1000) {
            supabase._session = stored;
            return { status: "ok", session: stored };
        }
        // Always spend the newest refresh token we know about.
        const out = await _requestTokenRefresh(sameUser && stored.refresh_token ? stored.refresh_token : base.refresh_token, base.user);
        if (out.status === "ok") {
            supabase._session = out.session;
            savePersistedSession(out.session);
        }
        return out;
    };
    const locked = (typeof navigator !== "undefined" && navigator.locks?.request)
        ? navigator.locks.request("te-auth-refresh", run)
        : run();
    _refreshInFlight = Promise.resolve(locked).finally(() => { _refreshInFlight = null; });
    return _refreshInFlight;
}

// ── Global 401 interceptor ──────────────────────────────────────────────────
// Catches every authenticated Supabase REST/storage call from every module.
// A 401 usually just means the access token (valid for ~1 hour) expired while
// the tab was asleep or the browser was closed, so we refresh it and replay the
// request with the new token — the user never notices. Only when Supabase says
// the refresh token itself is dead do we log out. Anonymous calls (anon key) and
// network failures never log anyone out.
function _authHeaderOf(input, init) {
    try {
        const h = new Headers(init?.headers || (input && typeof input !== "string" ? input.headers : undefined));
        return h.get("Authorization") || "";
    } catch { return ""; }
}

if (typeof window !== "undefined" && !window.__teFetch401Patched) {
    window.__teFetch401Patched = true;
    const _origFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
        const res = await _origFetch(input, init);
        try {
            const reqUrl = typeof input === "string" ? input : input?.url;
            if (res.status !== 401 || !reqUrl || !reqUrl.startsWith(SUPABASE_URL) || reqUrl.includes("/auth/v1/")) return res;
            const sentToken = _authHeaderOf(input, init).replace(/^Bearer\s+/i, "");
            if (!sentToken || sentToken === SUPABASE_ANON_KEY) return res; // anonymous call — not a session problem
            const cur = supabase._session || loadPersistedSession();
            if (!cur?.refresh_token) return res;

            let fresh = null;
            if (cur.access_token !== sentToken && cur.expires_at && cur.expires_at - 30 > Date.now() / 1000) {
                fresh = cur; // already refreshed since this request went out
            } else {
                const out = await refreshPersistedSession(cur);
                if (out.status === "invalid") { window.__teForceLogout?.(); return res; }
                if (out.status !== "ok") return res; // offline / server hiccup: stay signed in
                fresh = out.session;
            }
            window.__teSessionRefreshed?.(fresh);

            // Replay the original request once with the new token.
            if (typeof input === "string" && fresh?.access_token && fresh.access_token !== sentToken) {
                const headers = new Headers(init?.headers || {});
                headers.set("Authorization", `Bearer ${fresh.access_token}`);
                return await _origFetch(input, { ...(init || {}), headers });
            }
        } catch { /* never let the interceptor break the real fetch */ }
        return res;
    };
}

const DEMO_TRADES = [
    { id: 1, ticker: "TATAMOTORS", entry_date: "2018-03-13", buy_qty: 60, buy_price: 353.42, exit_date: "2018-03-16", sell_qty: 60, sell_price: 346.0 },
    { id: 2, ticker: "FEDERALBNK", entry_date: "2018-03-13", buy_qty: 110, buy_price: 96.6, exit_date: "2018-03-19", sell_qty: 110, sell_price: 90.65 },
    { id: 3, ticker: "DAAWAT", entry_date: "2018-03-13", buy_qty: 120, buy_price: 86.5, exit_date: "2018-03-19", sell_qty: 120, sell_price: 86.6 },
    { id: 4, ticker: "BALRAMCHIN", entry_date: "2018-03-13", buy_qty: 240, buy_price: 87.6, exit_date: "2018-03-19", sell_qty: 240, sell_price: 80.95 },
    { id: 5, ticker: "KWALITY", entry_date: "2018-03-13", buy_qty: 120, buy_price: 90.9, exit_date: "2018-03-19", sell_qty: 120, sell_price: 87.36 },
    { id: 6, ticker: "IOC", entry_date: "2018-03-15", buy_qty: 72, buy_price: 192.35, exit_date: "2018-03-16", sell_qty: 72, sell_price: 188.7 },
    { id: 7, ticker: "TRIVENI", entry_date: "2018-03-15", buy_qty: 235, buy_price: 50.18, exit_date: "2018-03-19", sell_qty: 235, sell_price: 46.09 },
    { id: 8, ticker: "WEBELSOLAR", entry_date: "2018-03-16", buy_qty: 130, buy_price: 103.95, exit_date: "2018-03-19", sell_qty: 130, sell_price: 95.4 },
    { id: 9, ticker: "3IINFOTECH", entry_date: "2018-03-19", buy_qty: 1200, buy_price: 4.65, exit_date: "2018-03-19", sell_qty: 1200, sell_price: 4.55 },
    { id: 10, ticker: "SCI", entry_date: "2018-03-19", buy_qty: 90, buy_price: 65.8, exit_date: "2018-03-19", sell_qty: 90, sell_price: 65.25 },
    { id: 11, ticker: "HUDCO", entry_date: "2018-03-19", buy_qty: 135, buy_price: 69.35, exit_date: "2018-03-19", sell_qty: 135, sell_price: 67.85 },
    { id: 12, ticker: "TRIVENI", entry_date: "2018-03-19", buy_qty: 100, buy_price: 46.05, exit_date: "2018-03-19", sell_qty: 100, sell_price: 46.05 },
    { id: 13, ticker: "JPASSOCIAT", entry_date: "2018-03-19", buy_qty: 200, buy_price: 19.7, exit_date: "2018-03-19", sell_qty: 200, sell_price: 19.75 },
    { id: 14, ticker: "BALRAMCHIN", entry_date: "2018-03-20", buy_qty: 1100, buy_price: 83.7, exit_date: "2018-03-20", sell_qty: 1100, sell_price: 83.66 },
];

function calcTrade(t) {
    const buyAmt = t.buy_qty * t.buy_price;
    const sellAmt = (t.sell_qty || 0) * (t.sell_price || 0);
    const pnl = t.exit_date ? sellAmt - buyAmt : null;
    const days = t.exit_date ? Math.round((new Date(t.exit_date) - new Date(t.entry_date)) / 86400000) : null;
    return { ...t, buyAmt, sellAmt, pnl, days };
}
function buildTradeRows(trades) {
    return trades.map(calcTrade);
}
function useViewportBelow(maxWidth) {
    const getMatch = () =>
        typeof window !== "undefined" ? window.innerWidth <= maxWidth : false;

    const [matches, setMatches] = useState(getMatch);

    useEffect(() => {
        if (typeof window === "undefined") return undefined;
        const onResize = () => setMatches(getMatch());
        onResize();
        window.addEventListener("resize", onResize);
        return () => window.removeEventListener("resize", onResize);
    }, [maxWidth]);

    return matches;
}

const THEMES = {
    light: {

        bg: "#f2f2f0",   // page canvas — warm quiet stone, not flat blue-grey
        surface: "#ffffff",   // panel / sidebar
        card: "#ffffff",   // card / popover
        cardAlt: "#f8f8f6",   // alternate card (e.g. table row)

        border: "#e3e1da",   // default border — warm neutral hairline
        borderStrong: "#c7c3b6",   // hover / emphasis border
        borderSubtle: "#ececE7",   // divider / hairline

        text: "#12161f",   // primary label — deep ink, slight warmth (not pure navy-black)
        subtext: "#5c6270",   // secondary label
        muted: "#6b6d66",   // placeholder / disabled text
        mutedFill: "#eeede7",   // muted background (chips, skeleton base)

        posText: "#0d7a5f",   // readable green text on light bg
        posMid: "#0f9d75",   // icon / badge stroke
        posFill: "rgba(13,122,95,0.08)",  // tint bg
        posGlow: "rgba(13,122,95,0.12)",  // box-shadow glow

        green: "#0f9d75",
        greenText: "#0d7a5f",
        greenGlow: "rgba(13,122,95,0.12)",

        negText: "#b0273e",   // readable red text on light bg
        negMid: "#d63e58",   // icon / badge stroke
        negFill: "rgba(176,39,62,0.07)",  // tint bg
        negGlow: "rgba(176,39,62,0.10)",  // box-shadow glow

        red: "#d63e58",
        redText: "#b0273e",
        redGlow: "rgba(176,39,62,0.10)",
        pos: "#0d7a5f",   // alias for posText
        neg: "#b0273e",   // alias for negText

        accent: "#1e3a63",   // links, active ring, CTA — deep ink-indigo (matches nav chrome, reads premium not "SaaS blue")
        accentHover: "#152a49",   // hover state of accent
        accentFill: "rgba(30,58,99,0.07)", // selection bg

        gold: "#96721f",   // signature premium accent — sparingly, for standout rank/quality markers
        goldFill: "rgba(150,114,31,0.10)",
        goldGlow: "rgba(150,114,31,0.16)",

        amber: "#b4650a",   // warning text (passes 4.5:1 on white)
        amberFill: "rgba(180,101,10,0.09)", // warning bg tint

        inputBg: "#f8f8f6",
        inputBorder: "#e3e1da",
        inputFocus: "#1e3a63",   // focus ring color
        placeholder: "#9a9c95",

        hover: "#f1f0eb",   // row / item hover
        selected: "#eef1f6",   // selected row bg
        shadow: "rgba(18,22,31,0.08)",

        tableHead: "#f7f7f4",
        tableAlt: "#fbfbf9",
        tableHover: "#f1f0eb",

        skeletonBase: "#eeede7",
        skeletonShimmer: "#e3e1da",

        pill: "#eeede7",
        pillText: "#5c6270",

        thumbBg: "#d3d1c7",
        thumbHover: "#9a9c95",

        // ── Elevation system — soft, layered, not flat single-drop-shadow ──
        shadowSm: "0 1px 2px rgba(18,22,31,0.04)",
        shadowMd: "0 1px 2px rgba(18,22,31,0.03), 0 8px 20px rgba(18,22,31,0.05)",
        shadowLg: "0 4px 10px rgba(18,22,31,0.05), 0 20px 44px rgba(18,22,31,0.09)",

        navBg: "#ffffff",   // white top bar in light mode
        navBorder: "rgba(0,0,0,0.08)",
        navText: "#64748b",
        navTextActive: "#0a0f1e",
        navHover: "rgba(0,0,0,0.04)",
        navActive: "rgba(0,0,0,0.06)",
        navAccent: "#0f9d75",

        // ── Dark chrome tokens — used for the sidebar/rail even in light mode ──
        // (a quiet ink-navy rail against the warm paper canvas reads as considered,
        //  not just "everything white"; mirrors the top-nav's own dark chrome)
        chromeBg: "#0d1420",
        chromeBgAlt: "#111a2b",
        chromeBorder: "rgba(255,255,255,0.08)",
        chromeText: "#eceff5",
        chromeTextMuted: "rgba(236,239,245,0.5)",
        chromeHover: "rgba(255,255,255,0.06)",
        chromeActiveBg: "rgba(15,157,117,0.18)",
        chromeActiveBorder: "rgba(15,157,117,0.45)",
        chromeActiveText: "#ffffff",

        series: [
            "#1e3a63",  // ink-indigo
            "#b4650a",  // amber
            "#7c5cbf",  // violet
            "#0f9d75",  // green
            "#d63e58",  // rose
            "#2a86b8",  // steel blue
        ],
    },
    dark: {

        bg: "#060d1a",   // page canvas
        surface: "#0b1220",   // panel / sidebar
        card: "#0f1a2b",   // card / popover
        cardAlt: "#0c1525",   // alternate card (e.g. table row)

        border: "#1e293b",   // default border
        borderStrong: "#2d3f55",   // hover / emphasis border
        borderSubtle: "#131f30",   // divider / hairline

        text: "#e2eaf4",   // primary label
        subtext: "#5d7a96",   // secondary label
        muted: "#7d93ab",   // placeholder / disabled text
        mutedFill: "#0f1e30",   // muted background (chips, skeleton base)

        posText: "#34d399",   // readable green text on dark bg
        posMid: "#10b981",   // icon / badge stroke
        posFill: "rgba(5,150,105,0.14)",  // tint bg
        posGlow: "rgba(52,211,153,0.12)", // box-shadow glow

        green: "#10b981",
        greenText: "#34d399",
        greenGlow: "rgba(52,211,153,0.12)",

        negText: "#fb7185",   // readable red text on dark bg
        negMid: "#f43f5e",   // icon / badge stroke
        negFill: "rgba(251,113,133,0.10)", // tint bg
        negGlow: "rgba(251,113,133,0.12)", // box-shadow glow

        red: "#f43f5e",
        redText: "#fb7185",
        redGlow: "rgba(251,113,133,0.12)",
        pos: "#34d399",   // alias for posText
        neg: "#fb7185",   // alias for negText

        accent: "#60a5fa",   // links, active ring, CTA
        accentHover: "#93c5fd",   // hover state of accent
        accentFill: "rgba(96,165,250,0.10)", // selection bg

        gold: "#d4af6a",   // signature premium accent — sparingly, for standout rank/quality markers
        goldFill: "rgba(212,175,106,0.12)",
        goldGlow: "rgba(212,175,106,0.16)",

        amber: "#fbbf24",   // warning text
        amberFill: "rgba(251,191,36,0.10)", // warning bg tint

        inputBg: "#0c1525",
        inputBorder: "#1e293b",
        inputFocus: "#60a5fa",   // focus ring color
        placeholder: "#3a5068",

        hover: "rgba(148,163,184,0.07)",
        selected: "rgba(96,165,250,0.08)", // selected row bg
        shadow: "rgba(0,0,0,0.65)",

        tableHead: "rgba(255,255,255,0.025)",
        tableAlt: "rgba(255,255,255,0.012)",
        tableHover: "rgba(148,163,184,0.07)",

        skeletonBase: "#0f1a2b",
        skeletonShimmer: "#1a2d45",

        pill: "#1a2d45",
        pillText: "#5d7a96",

        thumbBg: "#1e293b",
        thumbHover: "#2d3f55",

        // ── Elevation system ──
        shadowSm: "0 1px 2px rgba(0,0,0,0.3)",
        shadowMd: "0 4px 16px rgba(0,0,0,0.35)",
        shadowLg: "0 16px 40px rgba(0,0,0,0.5)",

        navBg: "#060d1a",
        navBorder: "rgba(255,255,255,0.06)",
        navText: "#4a6580",
        navTextActive: "#e2eaf4",
        navHover: "rgba(255,255,255,0.04)",
        navActive: "rgba(255,255,255,0.07)",
        navAccent: "#60a5fa",   // active indicator dot / left bar

        // ── Dark chrome tokens — in dark mode the rail simply matches surface ──
        chromeBg: "#0b1220",
        chromeBgAlt: "#0e1526",
        chromeBorder: "rgba(255,255,255,0.07)",
        chromeText: "#eceff5",
        chromeTextMuted: "rgba(236,239,245,0.46)",
        chromeHover: "rgba(255,255,255,0.06)",
        chromeActiveBg: "rgba(52,211,153,0.16)",
        chromeActiveBorder: "rgba(52,211,153,0.42)",
        chromeActiveText: "#ffffff",

        series: [
            "#60a5fa",  // blue  
            "#fbbf24",  // amber  
            "#a78bfa",  // violet
            "#34d399",  // green
            "#fb7185",  // rose
            "#38bdf8",  // sky
        ],
    },
};

function makeCSS(T) {
    const D = T === THEMES.dark;
    return `
*, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
html, body, #root {
  width: 100%; height: 100%;
  display: flex;
  font-family: 'IBM Plex Sans', -apple-system, BlinkMacSystemFont, sans-serif;
  font-size: 13px;
  line-height: 1.5;
  color: ${T.text};
  background: ${T.bg};
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
  overflow-x: hidden;
}
a { color: ${T.accent}; text-decoration: none; }
a:hover { text-decoration: underline; }
.number-cell { font-family: 'IBM Plex Mono', monospace; font-variant-numeric: tabular-nums; text-align: right; }
::-webkit-scrollbar { width: 5px; height: 5px; }
::-webkit-scrollbar-track { background: transparent; }
::-webkit-scrollbar-thumb { background: ${T.border}; border-radius: 10px; }
::-webkit-scrollbar-thumb:hover { background: ${T.subtext}; }

@keyframes slideUp    { from { opacity:0; transform:translateY(12px); } to { opacity:1; transform:none; } }
@keyframes slideRight { from { opacity:0; transform:translateX(-8px); } to { opacity:1; transform:none; } }
@keyframes fadeIn     { from { opacity:0; } to { opacity:1; } }
@keyframes finspin    { to { transform: rotate(360deg); } }
@keyframes spin       { to { transform: rotate(360deg); } }
@keyframes pulse      { 0%,100% { opacity:1; transform:scale(1); } 50% { opacity:.4; transform:scale(.7); } }
@keyframes shimmer    { 0%{background-position:-200% 0} 100%{background-position:200% 0} }
@keyframes tickUp     { 0%{color:${T.pos}} 100%{color:${T.text}} }
@keyframes tickDown   { 0%{color:${T.neg}} 100%{color:${T.text}} }

:fullscreen { background: ${T.bg}; }
:fullscreen > div { border-radius: 0 !important; border: none !important; }

.auth-wrap {
  min-height: 100vh; display: flex; align-items: center; justify-content: center;
  background: ${T.navBg};
  background-image: radial-gradient(ellipse 80% 50% at 50% -20%, ${D ? "rgba(5,150,105,0.15)" : "rgba(5,150,105,0.08)"}, transparent);
}
.auth-grid { display: none; }
.auth-card {
  background: ${D ? "rgba(13,17,23,0.95)" : "rgba(255,255,255,0.98)"};
  border: 1px solid ${D ? "rgba(255,255,255,0.08)" : "rgba(15,23,42,0.10)"};
  border-radius: 10px; padding: 40px 36px; width: 400px;
  box-shadow: 0 24px 80px ${T.shadow}, 0 0 0 1px ${D ? "rgba(5,150,105,0.05)" : "transparent"};
  animation: slideUp .25s cubic-bezier(.16,1,.3,1);
}
.auth-logo { display: flex; align-items: center; gap: 10px; margin-bottom: 28px; }
.auth-logo-icon {
  width: 36px; height: 36px;
  background: linear-gradient(135deg, #059669, #047857);
  border-radius: 6px; display: flex; align-items: center; justify-content: center;
  box-shadow: 0 4px 12px rgba(5,150,105,.35);
}
.auth-logo-text { font-family: 'IBM Plex Sans', sans-serif; font-size: 20px; font-weight: 600; color: ${D ? "#f1f5f9" : "#0a0f1e"}; letter-spacing: -.03em; }
.auth-logo-text span { color: #059669; }
.auth-title { font-size: 20px; font-weight: 600; color: ${D ? "#f1f5f9" : "#0a0f1e"}; margin-bottom: 5px; letter-spacing: -.02em; }
.auth-sub { color: ${T.subtext}; font-size: 13px; margin-bottom: 24px; }
.field { margin-bottom: 14px; }
.field label { display: block; font-size: 11px; font-weight: 600; color: ${T.subtext}; margin-bottom: 5px; text-transform: uppercase; letter-spacing: .06em; }
.field input {
  width: 100%; padding: 10px 12px;
  background: ${D ? "rgba(255,255,255,0.04)" : "#f8fafc"};
  border: 1px solid ${T.border}; border-radius: 6px;
  color: ${T.text}; font-size: 13px; font-family: inherit; outline: none;
  transition: border-color .15s, box-shadow .15s;
}
.field input:focus { border-color: ${T.accent}; box-shadow: 0 0 0 3px ${T.accentFill}; }
.btn-primary {
  width: 100%; padding: 11px;
  background: ${D ? "#2563eb" : "#1e3a63"}; color: #fff;
  font-weight: 600; border: none; border-radius: 6px; cursor: pointer;
  font-size: 13px; font-family: inherit;
  transition: opacity .15s, transform .1s; margin-top: 6px;
  box-shadow: 0 4px 12px rgba(30,58,99,.3);
}
.btn-primary:hover { opacity: .92; transform: translateY(-1px); }
.btn-primary:active { transform: none; }
.auth-switch { margin-top: 16px; text-align: center; font-size: 13px; color: ${T.subtext}; }
.auth-switch button { background: none; border: none; color: ${T.accent}; cursor: pointer; font-size: 13px; font-weight: 500; }
.error-msg { background: ${T.redGlow}; border: 1px solid ${T.red}44; border-radius: 6px; padding: 10px 12px; font-size: 12px; color: ${T.redText}; margin-bottom: 12px; }
.demo-btn {
  width: 100%; padding: 10px;
  background: transparent; border: 1px solid ${T.border}; border-radius: 6px;
  color: ${T.subtext}; cursor: pointer; font-size: 13px; font-family: inherit;
  margin-top: 8px; transition: border-color .15s, color .15s;
}
.demo-btn:hover { border-color: ${T.green}; color: ${T.text}; }
.google-btn {
  width: 100%; padding: 10px;
  background: ${D ? "rgba(255,255,255,0.04)" : "#f8fafc"}; border: 1px solid ${T.border};
  border-radius: 6px; color: ${T.text}; cursor: pointer; font-size: 13px;
  font-family: inherit; font-weight: 500; margin-top: 6px;
  display: flex; align-items: center; justify-content: center; gap: 8px;
  transition: border-color .15s, background .15s;
}
.google-btn:hover { border-color: ${T.green}; }
.divider { display: flex; align-items: center; gap: 10px; margin: 14px 0; color: ${T.muted}; font-size: 11px; }
.divider::before, .divider::after { content: ''; flex: 1; height: 1px; background: ${T.border}; }

.app-shell { display: flex; flex-direction: column; height: 100vh; width: 100%; overflow: hidden; }

.left-rail {
  display: none; 
  }
.left-rail.collapsed { display: none; }

/* Legacy rail selectors */
.rail-logo { display: none; }
.rail-logo-mark { display: none; }
.rail-logo-text { display: none; }
.rail-nav { display: none; }
.rail-section-label { display: none; }
.rail-item { display: none; }
.rail-item-icon { display: none; }
.rail-item-label { display: none; }
.rail-item-badge { display: none; }
.rail-sub-item { display: none; }
.rail-sub-dot { display: none; }
.rail-collapse-btn { display: none; }
.rail-collapse-icon { display: none; }
.rail-footer { display: none; }
.rail-user-chip { display: none; }
.rail-user-avatar { display: none; }
.rail-user-info { display: none; }
.rail-user-name { display: none; }
.rail-user-role { display: none; }
.rail-user-chevron { display: none; }
.rail-profile-popup { display: none; }
.rail-profile-popup-header { display: none; }
.rail-profile-popup-avatar { display: none; }
.rail-profile-popup-email { display: none; }
.rail-profile-popup-badge { display: none; }
.rail-profile-popup-item { display: none; }
.rail-profile-popup-divider { display: none; }

@keyframes popupIn { from { opacity:0; transform: translateY(-6px) scale(.97); } to { opacity:1; transform:none; } }

.top-nav {
  flex-shrink: 0;
  background: linear-gradient(180deg, #010f25 0%, #010f25 100%);
  border-bottom: 1px solid rgba(98, 158, 255, 0.14);
  display: flex; align-items: center;
  min-height: 60px; padding: 8px 18px;
  gap: 18px; position: relative; z-index: 50;
  box-shadow: 0 10px 28px rgba(3,10,24,0.28);
}
.top-nav-brand {
  display: flex; align-items: center; gap: 12px;
  min-width: 0; flex-shrink: 0;
}
.top-nav-logo {
  display: flex; align-items: center; gap: 13px;
  flex-shrink: 0; text-decoration: none;
}
.top-nav-logo-mark {
  width: 34px; height: 34px; flex-shrink: 0;
  background: transparent;
  border-radius: 0;
  display: flex; align-items: center; justify-content: center;
}
.top-nav-logo-copy {
  display: flex; flex-direction: column; min-width: 0;
}
.top-nav-logo-text {
  font-family: 'IBM Plex Sans', sans-serif; font-size: 15px;
  color: #C9D1D9; letter-spacing: .18em;
  white-space: nowrap; text-transform: uppercase; line-height: 1;
}
.top-nav-logo-text .logo-trade { font-weight: 500; color: #C9D1D9; }
.top-nav-logo-text .logo-edge { font-weight: 600; color: #22C55E; }
.top-nav-logo-sub { display: none; }
.top-nav-center {
  display: flex; align-items: center; align-self: stretch;
  min-width: 0; flex: 1; gap: 14px;
}
/* Search flexes into whatever room the tabs leave (220px floor, 420px cap).
   The tabs are measured in JS (see TopNavTabs) so they always get first claim
   on space and never get clipped. */
.top-nav-search-wrap {
  position: relative;
  flex: 1 1 0;
  min-width: 220px;
  max-width: 420px;
  container-type: inline-size;
  container-name: navsearch;
}
.top-nav-panel {
  display: flex; align-items: center; gap: 10px;
  min-width: 0; max-width: 460px; width: 100%;
  height: 44px; padding: 0 6px 0 16px;
  border-radius: 22px;
  background: linear-gradient(135deg, rgba(15,35,75,0.98) 0%, rgba(10,25,58,0.98) 100%);
  border: 1px solid rgba(99,160,255,0.28);
  box-shadow:
    0 0 0 1px rgba(255,255,255,0.04) inset,
    0 1px 0 rgba(255,255,255,0.08) inset,
    0 4px 24px rgba(0,0,0,0.35),
    0 0 18px rgba(56,130,255,0.07);
  transition: border-color 0.2s ease, box-shadow 0.2s ease;
}
.top-nav-panel:focus-within {
  border-color: rgba(56,211,159,0.55);
  box-shadow:
    0 0 0 1px rgba(255,255,255,0.05) inset,
    0 1px 0 rgba(255,255,255,0.09) inset,
    0 4px 24px rgba(0,0,0,0.4),
    0 0 0 3px rgba(56,211,159,0.12),
    0 0 22px rgba(56,211,159,0.1);
}
.top-nav-search-icon {
  width: 16px; height: 16px; flex-shrink: 0;
  color: rgba(160,200,255,0.55);
  transition: color 0.2s;
}
.top-nav-panel:focus-within .top-nav-search-icon {
  color: rgba(56,211,159,0.85);
}
.top-nav-search-input {
  flex: 1; min-width: 0; border: 0; outline: none; background: transparent;
  color: #e8f4ff; font-size: 13px; font-weight: 500; font-family: 'IBM Plex Sans', sans-serif;
  letter-spacing: 0.03em; text-overflow: ellipsis;
}
.top-nav-search-input::placeholder {
  color: rgba(160,195,255,0.42);
  font-weight: 400;
  letter-spacing: 0.01em;
}
.top-nav-search-input::-ms-clear { display: none; }
.top-nav-search-action {
  display: inline-flex; align-items: center; justify-content: center;
  height: 32px; padding: 0 11px;
  border-radius: 10px;
  border: 1px solid rgba(56,211,159,0.35);
  background: linear-gradient(135deg, rgba(56,211,159,0.18) 0%, rgba(34,197,94,0.12) 100%);
  color: rgba(56,211,159,0.9);
  gap: 5px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  font-family: 'IBM Plex Sans', sans-serif;
  white-space: nowrap;
  flex-shrink: 0;
  transition: background 0.15s, border-color 0.15s, color 0.15s, box-shadow 0.15s;
  cursor: pointer;
}
.top-nav-search-action:hover {
  background: linear-gradient(135deg, rgba(56,211,159,0.28) 0%, rgba(34,197,94,0.22) 100%);
  border-color: rgba(56,211,159,0.6);
  color: #fff;
  box-shadow: 0 0 12px rgba(56,211,159,0.2);
}
.top-nav-search-sugg {
  position: absolute;
  top: calc(100% + 10px);
  left: 0;
  right: 0;
  background: linear-gradient(160deg, rgba(10,24,55,0.98) 0%, rgba(8,18,44,0.99) 100%);
  border: 1px solid rgba(80,130,230,0.2);
  border-radius: 18px;
  box-shadow:
    0 24px 48px rgba(0,5,20,0.55),
    0 0 0 1px rgba(255,255,255,0.04),
    0 0 32px rgba(30,100,255,0.07);
  overflow: hidden;
  z-index: 9998;
  backdrop-filter: blur(12px);
}
.top-nav-search-sugg-header {
  padding: 11px 16px 9px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: .13em;
  text-transform: uppercase;
  color: rgba(160,195,255,0.45);
  border-bottom: 1px solid rgba(255,255,255,0.06);
  display: flex;
  align-items: center;
  gap: 6px;
}
.top-nav-search-sugg-header::before {
  content: '';
  width: 3px; height: 3px;
  border-radius: 50%;
  background: rgba(56,211,159,0.7);
  flex-shrink: 0;
}
.top-nav-search-sugg-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 16px;
  cursor: pointer;
  color: rgba(222,234,252,0.9);
  transition: background 0.12s, color 0.12s;
  border-top: 1px solid rgba(255,255,255,0.04);
}
.top-nav-search-sugg-item:first-of-type { border-top: 0; }
.top-nav-search-sugg-item:hover,
.top-nav-search-sugg-item.active {
  background: linear-gradient(90deg, rgba(56,211,159,0.1) 0%, rgba(56,211,159,0.04) 100%);
  color: #ffffff;
}
.top-nav-search-sugg-dot {
  width: 32px; height: 32px;
  border-radius: 10px;
  background: rgba(56,211,159,0.12);
  border: 1px solid rgba(56,211,159,0.2);
  display: flex; align-items: center; justify-content: center;
  flex-shrink: 0;
  font-size: 11px; font-weight: 600; letter-spacing: .02em;
  color: rgba(56,211,159,0.9);
  font-family: 'IBM Plex Sans', sans-serif;
}
.top-nav-search-sugg-copy {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex: 1;
}
.top-nav-search-sugg-title {
  font-size: 13px;
  font-weight: 600;
  color: inherit;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.top-nav-search-sugg-meta {
  font-size: 11px;
  color: rgba(160,195,255,0.55);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.top-nav-search-sugg-item.active .top-nav-search-sugg-meta,
.top-nav-search-sugg-item:hover .top-nav-search-sugg-meta {
  color: rgba(150,235,200,0.85);
}
.top-nav-search-sugg-exchange-badge {
  display: inline-flex; align-items: center;
  padding: 1px 6px;
  border-radius: 6px;
  background: rgba(255,255,255,0.06);
  border: 1px solid rgba(255,255,255,0.09);
  font-size: 11px; font-weight: 600; letter-spacing: .06em;
  color: rgba(160,195,255,0.75);
  text-transform: uppercase;
  flex-shrink: 0;
}
.top-nav-search-sugg-footer {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 16px;
  border-top: 1px solid rgba(255,255,255,0.07);
  color: rgba(160,200,255,0.75);
  font-size: 12px;
  cursor: pointer;
  transition: background 0.12s, color 0.12s;
  background: rgba(255,255,255,0.01);
}
.top-nav-search-sugg-footer:hover {
  background: rgba(56,211,159,0.07);
  color: rgba(56,211,159,0.9);
}
/* ── Primary tabs ────────────────────────────────────────────────────────────
   Priority+ layout: TopNavTabs measures the room available and picks
   full -> compact -> compact + "More" overflow, so no tab is ever clipped. */
.top-nav-items {
  position: relative;
  display: flex; align-items: stretch; align-self: stretch;
  flex: 0 0 auto; margin-left: auto; min-width: 0;
}
.top-nav-tabs-row {
  --nav-pad: 14px;
  display: flex; align-items: stretch; gap: 2px;
}
.top-nav-tabs-row.is-compact { --nav-pad: 11px; gap: 0; }
.top-nav-group { display: contents; }
.top-nav-section-chip { display: none; }
.top-nav-sep {
  display: block; align-self: center; flex-shrink: 0;
  width: 1px; height: 18px; margin: 0 8px;
  background: linear-gradient(180deg, transparent, rgba(160,195,255,0.24), transparent);
}
.top-nav-item {
  position: relative; isolation: isolate;
  display: flex; align-items: center; gap: 8px;
  height: 100%; padding: 0 var(--nav-pad, 14px);
  margin: 0; border: 0; border-radius: 0; background: transparent;
  color: rgba(205,220,245,0.80);
  font-size: 13px; font-weight: 600; font-family: 'IBM Plex Sans', sans-serif;
  letter-spacing: .01em; line-height: 1;
  white-space: nowrap; flex-shrink: 0;
  cursor: pointer; user-select: none; -webkit-tap-highlight-color: transparent;
  transition: color .18s ease;
}
.top-nav-tabs-row.is-compact .top-nav-item { font-size: 12px; gap: 7px; }
/* hover / active plate */
.top-nav-item::before {
  content: ""; position: absolute; inset: 10px 1px; z-index: -1;
  border-radius: 10px; background: transparent;
  transition: background .18s ease, box-shadow .18s ease;
}
/* active underline (sits on the nav's bottom edge) */
.top-nav-item::after {
  content: ""; position: absolute; left: var(--nav-pad, 14px); right: var(--nav-pad, 14px);
  bottom: 0; height: 2px; border-radius: 2px 2px 0 0;
  background: linear-gradient(90deg, #22C55E, #38d39f);
  box-shadow: 0 0 14px rgba(56,211,159,0.6);
  transform: scaleX(0); opacity: 0;
  transition: transform .24s cubic-bezier(.2,.8,.2,1), opacity .18s ease;
}
.top-nav-item:hover { color: #ffffff; }
.top-nav-item:hover::before { background: rgba(255,255,255,0.06); }
.top-nav-item.open { color: #ffffff; }
.top-nav-item.open::before { background: rgba(255,255,255,0.08); }
.top-nav-item.active { color: #ffffff; }
.top-nav-item.active::before {
  background: linear-gradient(180deg, rgba(56,211,159,0.11), rgba(56,211,159,0.03));
}
.top-nav-item.active::after { transform: scaleX(1); opacity: 1; }
.top-nav-item:focus-visible { outline: none; }
.top-nav-item:focus-visible::before {
  background: rgba(255,255,255,0.08);
  box-shadow: inset 0 0 0 2px rgba(56,211,159,0.65);
}
.top-nav-item-icon {
  width: 16px; height: 16px; flex-shrink: 0; display: flex;
  align-items: center; justify-content: center;
  opacity: 0.8; transition: opacity .18s, color .18s;
}
.top-nav-item:hover .top-nav-item-icon,
.top-nav-item.open .top-nav-item-icon { opacity: 1; }
.top-nav-item.active .top-nav-item-icon { opacity: 1; color: #3ddc97; }
.top-nav-item-badge {
  font-size: 11px; font-weight: 600; padding: 1px 6px; border-radius: 999px;
  background: rgba(56,211,159,0.16); color: #7ce6c1; flex-shrink: 0; letter-spacing: .06em;
  text-transform: uppercase;
}
/* Off-screen ghost rows used only to measure natural tab widths */
.top-nav-measure {
  position: absolute; left: 0; top: 0; height: 0; overflow: hidden;
  visibility: hidden; pointer-events: none;
}
.top-nav-measure .top-nav-tabs-row { width: max-content; height: 40px; }

/* "More" overflow menu */
.top-nav-more-row {
  display: flex; align-items: center; gap: 12px;
  padding: 11px 12px; cursor: pointer; border-radius: 10px;
  border: 1px solid transparent;
  color: rgba(222,234,252,0.92); font-size: 13px; font-weight: 600;
  font-family: 'IBM Plex Sans', sans-serif;
  transition: background .12s, color .12s, border-color .12s;
}
.top-nav-more-row:hover { background: rgba(255,255,255,0.06); color: #ffffff; border-color: rgba(255,255,255,0.08); }
.top-nav-more-row:focus-visible { outline: none; background: rgba(255,255,255,0.08); border-color: rgba(56,211,159,0.5); }
.top-nav-more-row.active { background: rgba(56,211,159,0.12); border-color: rgba(56,211,159,0.22); color: #ffffff; }
.top-nav-more-row-icon { width: 18px; height: 18px; flex-shrink: 0; display: flex; align-items: center; justify-content: center; opacity: .85; }
.top-nav-more-row.active .top-nav-more-row-icon { opacity: 1; color: #3ddc97; }
.top-nav-more-row-label { flex: 1; min-width: 0; }
.top-nav-more-row-chevron { flex-shrink: 0; opacity: .5; transition: transform .16s ease, opacity .16s ease; }
.top-nav-more-row-chevron.open { transform: rotate(180deg); opacity: .9; }
.top-nav-more-sub {
  display: flex; align-items: center; gap: 10px;
  margin: 2px 0 2px 21px; padding: 9px 12px 9px 18px; cursor: pointer;
  border-left: 1px solid rgba(255,255,255,0.10); border-radius: 0 10px 10px 0;
  color: rgba(183,204,237,0.82); font-size: 12px; font-weight: 500;
  font-family: 'IBM Plex Sans', sans-serif;
  transition: background .12s, color .12s;
}
.top-nav-more-sub:hover { background: rgba(255,255,255,0.06); color: #ffffff; }
.top-nav-more-sub:focus-visible { outline: none; background: rgba(255,255,255,0.08); color: #ffffff; }
.top-nav-more-sub.active { color: #ffffff; font-weight: 600; background: rgba(56,211,159,0.10); border-left-color: #38d39f; }

/* ── Desktop-only nav sizing ── */
@media (min-width: 769px) {
  .top-nav { height: 60px; padding: 0 20px; }
  /* wider suggestion list than the (possibly narrow) search box */
  .top-nav-search-sugg { right: auto; width: max(100%, 340px); }
}
/* Search box too narrow for the GO button -> hide it (Enter still submits) */
@media (min-width: 769px) {
  @container navsearch (max-width: 300px) {
    .top-nav-search-action { display: none; }
    .top-nav-panel { padding-right: 14px; }
  }
}
/* Tablets / small laptops: logo mark only, tighter chrome */
@media (min-width: 769px) and (max-width: 1023px) {
  .top-nav { gap: 14px; padding: 0 14px; }
  .top-nav-logo-copy { display: none; }
}
@media (prefers-reduced-motion: reduce) {
  .top-nav-item, .top-nav-item::before, .top-nav-item::after,
  .top-nav-more-row, .top-nav-more-row-chevron { transition: none !important; }
}

/* Sub-nav dropdown */
.top-nav-dropdown-wrap {
  position: relative; display: flex; align-items: stretch;
}
.top-nav-dropdown {
  position: fixed;
  background: linear-gradient(180deg, #152a4d, #142643);
  border: 1px solid rgba(97,136,201,0.22);
  border-radius: 10px; min-width: 320px; width: min(360px, calc(100vw - 24px));
  box-shadow: 0 18px 40px rgba(2,8,23,0.45), 0 0 0 1px rgba(255,255,255,0.03);
  overflow-x: hidden; overflow-y: auto; overscroll-behavior: contain;
  max-height: calc(100vh - 84px);
  scrollbar-width: thin; scrollbar-color: rgba(255,255,255,0.18) transparent;
  z-index: 9999;
  animation: popupIn .14s cubic-bezier(.2,.8,.4,1);
  padding: 10px;
}
.top-nav-dropdown-header {
  display: flex; align-items: center; justify-content: space-between;
  gap: 10px; padding: 8px 10px 12px;
  border-bottom: 1px solid rgba(255,255,255,0.08);
  margin-bottom: 8px;
}
.top-nav-dropdown-eyebrow {
  font-size: 11px; font-weight: 600; letter-spacing: .12em; text-transform: uppercase;
  color: rgba(183,204,237,0.62);
}
.top-nav-dropdown-title {
  font-size: 13px; font-weight: 600; color: #f2f7ff; margin-top: 2px;
}
.top-nav-dropdown-item {
  display: flex; align-items: center; gap: 12px;
  padding: 12px 13px; cursor: pointer;
  color: rgba(222,234,252,0.92); font-size: 12px; font-family: 'IBM Plex Sans', sans-serif;
  font-weight: 500;
  transition: background .1s, color .1s, border-color .1s, transform .1s; 
  white-space: normal;
  border-radius: 10px;
  border: 1px solid transparent;
}
.top-nav-dropdown-item:hover { background: rgba(255,255,255,0.06); color: #ffffff; border-color: rgba(255,255,255,0.08); }
.top-nav-dropdown-item:focus-visible { outline: none; background: rgba(255,255,255,0.08); color: #ffffff; border-color: rgba(56,211,159,0.5); }
.top-nav-dropdown-item.active { 
  color: #ffffff; 
  font-weight: 600; 
  background: rgba(56,211,159,0.12); 
  border-color: rgba(56,211,159,0.22);
}
.top-nav-dropdown-dot { 
  width: 7px; height: 7px; 
  border-radius: 50%; 
  background: rgba(183,204,237,0.45); 
  flex-shrink: 0; 
}
.top-nav-dropdown-item.active .top-nav-dropdown-dot { 
  background: #38d39f; 
}
.top-nav-dropdown-copy { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 2px; }
.top-nav-dropdown-label { font-size: 13px; font-weight: 600; color: inherit; }
.top-nav-dropdown-desc {
  font-size: 11px; font-weight: 500; color: rgba(183,204,237,0.68);
  white-space: normal; line-height: 1.35;
}
.top-nav-dropdown-item.active .top-nav-dropdown-desc { color: rgba(176,241,218,0.92); opacity: .95; }
.top-nav-dropdown-arrow {
  width: 16px; height: 16px; flex-shrink: 0; opacity: .35;
  transition: opacity .12s, transform .12s;
}
.top-nav-dropdown-item:hover .top-nav-dropdown-arrow,
.top-nav-dropdown-item.active .top-nav-dropdown-arrow {
  opacity: .8;
  transform: translateX(1px);
}
.top-nav-item-caret {
  display: inline-flex; align-items: center; justify-content: center;
  width: 18px; height: 18px; margin-left: 1px;
  border-radius: 999px; color: inherit; opacity: .55;
  transition: background .12s, opacity .12s, transform .12s;
}
.top-nav-item:hover .top-nav-item-caret { opacity: .85; }
.top-nav-item-caret.open {
  opacity: 1;
  background: rgba(255,255,255,0.08);
}
.top-nav-item-caret.open svg { transform: rotate(180deg); }
.top-nav-item-caret svg { transition: transform .12s ease; }

/* Demo banner in top nav */
.demo-banner {
  display: flex; align-items: center; gap: 5px;
  padding: 6px 10px; border-radius: 999px;
  background: rgba(245,158,11,.12); color: #f7c46a;
  font-size: 11px; font-weight: 600; letter-spacing: .07em; text-transform: uppercase;
  border: 1px solid rgba(245,158,11,0.2); flex-shrink: 0;
}

/* Right side actions */
.top-nav-actions {
  display: flex; align-items: center; gap: 10px;
  margin-left: auto; flex-shrink: 0; position: relative;
}
.top-nav-context { display: none; }
.top-nav-action-divider {
  width: 1px; height: 24px; background: rgba(255,255,255,0.1); flex-shrink: 0;
}

/* User chip in top nav */
.top-nav-user-chip {
  display: flex; align-items: center; gap: 8px;
  padding: 4px 10px 4px 4px; border-radius: 20px;
  transition: all .2s cubic-bezier(0.4, 0, 0.2, 1);
  cursor: pointer;
  border: 1px solid rgba(148, 163, 184, 0.1);
  background: ${D ? 'rgba(255, 255, 255, 0.03)' : 'rgba(15, 23, 42, 0.03)'};
}
.top-nav-user-chip:hover { 
  background: ${D ? 'rgba(255, 255, 255, 0.08)' : 'rgba(15, 23, 42, 0.06)'};
  border-color: rgba(148, 163, 184, 0.2);
  transform: translateY(-1px);
}
.top-nav-user-chip.open { 
  background: ${D ? 'rgba(255, 255, 255, 0.12)' : 'rgba(15, 23, 42, 0.08)'};
  border-color: ${T.green}40;
}
.top-nav-user-avatar {
  width: 28px; height: 28px; flex-shrink: 0;
  background: linear-gradient(135deg, ${T.green}, #10b981);
  border-radius: 50%;
  display: flex; align-items: center; justify-content: center;
  font-size: 11px; color: #ffffff; font-weight: 600;
  box-shadow: 0 2px 4px rgba(0,0,0,0.1);
}
.top-nav-user-chip.open .top-nav-user-avatar {
  box-shadow: 0 0 0 2px ${T.green}20;
}

/* Profile popup */
.top-nav-profile-popup {
  position: fixed;
  background: ${D ? 'rgba(17, 24, 39, 0.85)' : 'rgba(255, 255, 255, 0.85)'};
  backdrop-filter: blur(12px) saturate(180%);
  -webkit-backdrop-filter: blur(12px) saturate(180%);
  border: 1px solid ${D ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.08)'};
  border-radius: 10px; min-width: 220px;
  box-shadow: 0 20px 40px rgba(0,0,0,0.2), 0 0 0 1px rgba(0,0,0,0.05);
  overflow: hidden; z-index: 9999;
  animation: popupIn .2s cubic-bezier(0.4, 0, 0.2, 1);
}
.top-nav-profile-popup-header {
  padding: 16px;
  border-bottom: 1px solid ${D ? 'rgba(255, 255, 255, 0.06)' : 'rgba(0, 0, 0, 0.06)'};
  display: flex; align-items: center; gap: 12px;
}
.top-nav-profile-popup-avatar {
  width: 40px; height: 40px; flex-shrink: 0;
  background: linear-gradient(135deg, ${T.green}, #10b981);
  border-radius: 50%; display: flex; align-items: center; justify-content: center;
  font-size: 16px; color: #ffffff; font-weight: 600;
  box-shadow: 0 4px 10px ${T.green}30;
}
.top-nav-profile-popup-email { font-size: 13px; font-weight: 600; color: ${T.text}; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 150px; }
.top-nav-profile-popup-badge { display: inline-flex; align-items: center; margin-top: 4px; font-size: 11px; font-weight: 600; padding: 2px 8px; border-radius: 20px; background: ${T.greenGlow}; color: ${T.greenText}; letter-spacing: .02em; }
.top-nav-popup-item {
  display: flex; align-items: center; gap: 12px;
  padding: 10px 16px; cursor: pointer;
  font-size: 13px; font-weight: 500; color: ${T.subtext};
  transition: all .15s ease;
  user-select: none; font-family: 'IBM Plex Sans', sans-serif;
}
.top-nav-popup-item:hover {
  background: ${D ? 'rgba(255, 255, 255, 0.05)' : 'rgba(0, 0, 0, 0.03)'};
  color: ${T.text};
  padding-left: 20px;
}
.top-nav-popup-item.danger:hover {
  background: rgba(239, 68, 68, 0.08);
  color: #ef4444;
}
.top-nav-popup-item .item-icon {
  display: flex; align-items: center; justify-content: center;
  width: 20px; color: ${T.muted};
  transition: color .15s ease;
}
.top-nav-popup-item:hover .item-icon { color: ${T.text}; }
.top-nav-popup-item.danger:hover .item-icon { color: #ef4444; }
.top-nav-popup-divider {
  height: 1px; margin: 4px 0;
  background: ${D ? 'rgba(255, 255, 255, 0.06)' : 'rgba(0, 0, 0, 0.06)'};
}

.top-nav-mobile-menu-btn {
  display: none; align-items: center; justify-content: center;
  width: 42px; height: 42px; border-radius: 10px;
  background: linear-gradient(180deg, rgba(24,53,98,0.98), rgba(18,40,76,0.98));
  border: 1px solid rgba(111,149,212,0.26);
  box-shadow: 0 10px 24px rgba(2,8,23,0.22), inset 0 1px 0 rgba(255,255,255,0.06);
  cursor: pointer; color: #f1f6ff; flex-shrink: 0;
  transition: background .12s, color .12s, border-color .12s;
}
.top-nav-mobile-menu-btn:hover { background: linear-gradient(180deg, rgba(33,70,126,0.98), rgba(24,53,98,0.98)); color: #ffffff; border-color: rgba(134,170,228,0.4); }

.top-nav-mobile-drawer {
  display: none;
  position: fixed; top: 64px; left: 0; right: 0; bottom: 0;
  background: linear-gradient(180deg, rgba(8,18,36,0.98), rgba(12,25,47,0.98)); z-index: 8000;
  backdrop-filter: blur(16px);
  flex-direction: column; overflow-y: auto;
  padding: 10px 0 32px;
  border-top: 1px solid ${T.navBorder};
  animation: slideDown .16s cubic-bezier(.4,0,.2,1);
  -webkit-overflow-scrolling: touch;
}

/* Open state ONLY on mobile */
@media (max-width: 768px) {
  .top-nav-mobile-drawer.open { display: flex; }
}

@keyframes slideDown { from { opacity:0; transform:translateY(-6px); } to { opacity:1; transform:none; } }

.top-nav-mobile-section-label {
  font-size: 11px; font-weight: 600; letter-spacing: .12em; text-transform: uppercase;
  color: ${T.muted}; padding: 16px 18px 6px;
}

.top-nav-mobile-item {
  display: flex; align-items: center; gap: 11px;
  padding: 13px 18px; cursor: pointer;
  color: ${T.navText}; font-size: 13px; font-weight: 400;
  font-family: 'IBM Plex Sans', sans-serif;
  transition: background .1s, color .1s, border-color .1s;
  border-bottom: none; min-height: 44px;
  margin: 0 10px 4px;
  border-radius: 10px;
  border: 1px solid transparent;
}
.top-nav-mobile-item:hover { background: ${T.navHover}; color: ${T.navTextActive}; }
.top-nav-mobile-item.active { 
  color: ${T.green}; font-weight: 600; 
  background: ${D ? `${T.green}09` : `${T.green}07`}; 
  border-color: ${T.green}33;
}
.top-nav-mobile-item-icon { width: 18px; height: 18px; flex-shrink: 0; display: flex; align-items: center; justify-content: center; opacity: .65; }
.top-nav-mobile-item.active .top-nav-mobile-item-icon { opacity: 1; color: ${T.green}; }

.top-nav-mobile-sub {
  display: flex; align-items: center; gap: 10px;
  padding: 10px 18px 10px 52px; cursor: pointer;
  color: ${T.muted}; font-size: 13px; font-family: 'IBM Plex Sans', sans-serif;
  transition: background .1s, color .1s; min-height: 40px;
  margin: 0 10px 4px;
  border-radius: 10px;
}
.top-nav-mobile-sub:hover { background: ${T.navHover}; color: ${T.subtext}; }
.top-nav-mobile-sub.active { color: ${T.greenText}; font-weight: 500; background: ${D ? `${T.green}07` : `${T.green}05`}; }

.top-nav-mobile-sep { height: 1px; background: ${T.navBorder}; margin: 8px 18px; }

.top-nav-mobile-footer {
  padding: 10px 0 0; margin-top: 6px;
  border-top: 1px solid ${T.navBorder};
  display: flex; flex-direction: column; gap: 0;
}

/* ---- Phone drawer: compact nav, pinned account card, settings view ---- */
.top-nav-mobile-drawer { padding: 6px 0 0; }
.top-nav-mobile-drawer .tnm-nav { flex: 1 0 auto; padding-bottom: 14px; }
.top-nav-mobile-drawer .top-nav-mobile-section-label { font-size: 10.5px; letter-spacing: .14em; padding: 14px 22px 6px; color: rgba(160,180,215,0.55); }
.top-nav-mobile-drawer .top-nav-mobile-sep { display: none; }
.top-nav-mobile-drawer .top-nav-mobile-item { font-size: 14.5px; min-height: 46px; padding: 0 14px; margin: 0 12px 2px; color: rgba(222,232,250,0.88); }
.top-nav-mobile-drawer .top-nav-mobile-item-icon { width: 30px; height: 30px; border-radius: 9px; background: rgba(255,255,255,0.05); opacity: 1; color: rgba(190,206,235,0.8); }
.top-nav-mobile-drawer .top-nav-mobile-item.active { color: #5eead4; background: rgba(52,211,153,0.08); border-color: rgba(52,211,153,0.22); }
.top-nav-mobile-drawer .top-nav-mobile-item.active .top-nav-mobile-item-icon { background: rgba(52,211,153,0.14); color: #34d399; }
.top-nav-mobile-drawer .top-nav-mobile-sub { font-size: 13.5px; padding-left: 58px; min-height: 40px; margin: 0 12px 2px; color: rgba(170,188,220,0.75); }
.top-nav-mobile-drawer .top-nav-mobile-sub.active { color: #5eead4; background: rgba(52,211,153,0.06); }

.tnm-quick {
  display: flex; align-items: center; gap: 10px; width: calc(100% - 24px); margin: 8px 12px 4px; height: 44px; padding: 0 14px;
  border-radius: 12px; border: 1px solid rgba(150,180,240,0.18); background: rgba(255,255,255,0.05); color: rgba(200,215,240,0.75);
  font: 400 14px 'IBM Plex Sans', sans-serif; text-align: left; cursor: pointer;
}
.tnm-quick:active { background: rgba(255,255,255,0.09); }
.tnm-foot {
  position: sticky; bottom: 0; z-index: 2; margin-top: auto;
  padding: 12px 12px calc(12px + env(safe-area-inset-bottom, 0px));
  background: linear-gradient(180deg, rgba(10,22,42,0) 0%, rgba(10,22,42,0.96) 22%, rgba(10,22,42,0.99) 100%);
}
.tnm-account, .tnm-profile {
  width: 100%; display: flex; align-items: center; gap: 12px; text-align: left;
  padding: 11px 12px; border-radius: 14px; cursor: pointer; font-family: 'IBM Plex Sans', sans-serif;
  background: rgba(255,255,255,0.055); border: 1px solid rgba(150,180,240,0.16); color: #eef4ff;
  transition: background .15s, border-color .15s;
}
.tnm-account:active { background: rgba(255,255,255,0.09); }
.tnm-profile { cursor: default; margin: 16px 14px 0; width: auto; }
.tnm-avatar {
  width: 36px; height: 36px; border-radius: 50%; flex-shrink: 0; display: inline-flex; align-items: center; justify-content: center;
  background: linear-gradient(135deg, #34d399, #059669); color: #03170d; font: 700 15px 'IBM Plex Sans', sans-serif;
}
.tnm-avatar.lg { width: 44px; height: 44px; font-size: 18px; }
.tnm-account-txt { display: flex; flex-direction: column; min-width: 0; flex: 1; gap: 1px; }
.tnm-account-name { font-size: 14px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tnm-account-sub { font-size: 12px; color: rgba(170,188,220,0.72); }
.tnm-gear { width: 34px; height: 34px; border-radius: 10px; display: inline-flex; align-items: center; justify-content: center; color: rgba(210,225,250,0.85); background: rgba(255,255,255,0.06); flex-shrink: 0; }
.tnm-guest { display: flex; gap: 10px; }
.tnm-login {
  flex: 1; height: 46px; border-radius: 13px; border: 0; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 8px;
  background: linear-gradient(180deg, #34d399, #10b981); color: #03170d; font: 650 14.5px 'IBM Plex Sans', sans-serif;
  box-shadow: 0 8px 20px rgba(16,185,129,0.22);
}
.tnm-icon-btn {
  width: 46px; height: 46px; border-radius: 13px; flex-shrink: 0; cursor: pointer; display: inline-flex; align-items: center; justify-content: center;
  background: rgba(255,255,255,0.06); border: 1px solid rgba(150,180,240,0.18); color: rgba(220,232,250,0.9);
}

.tnm-settings { display: flex; flex-direction: column; padding: 0 0 calc(28px + env(safe-area-inset-bottom, 0px)); animation: tnmIn .18s cubic-bezier(.4,0,.2,1); }
@keyframes tnmIn { from { opacity: 0; transform: translateX(14px); } to { opacity: 1; transform: none; } }
.tnm-set-head { position: sticky; top: -6px; z-index: 2; display: flex; align-items: center; height: 52px; padding: 0 10px; background: #0a1629; border-bottom: 1px solid rgba(150,180,240,0.1); }
.tnm-back { display: inline-flex; align-items: center; gap: 2px; height: 36px; padding: 0 10px 0 6px; border: 0; border-radius: 10px; background: transparent; color: #5eead4; font: 500 14.5px 'IBM Plex Sans', sans-serif; cursor: pointer; position: relative; z-index: 1; }
.tnm-set-title { position: absolute; left: 0; right: 0; text-align: center; font: 650 15.5px 'IBM Plex Sans', sans-serif; color: #f1f6ff; pointer-events: none; }
.tnm-group-label { font-size: 10.5px; font-weight: 600; letter-spacing: .14em; text-transform: uppercase; color: rgba(160,180,215,0.55); padding: 20px 26px 8px; }
.tnm-card { margin: 0 14px; border-radius: 14px; overflow: hidden; background: rgba(255,255,255,0.045); border: 1px solid rgba(150,180,240,0.13); }
.tnm-row {
  width: 100%; display: flex; align-items: center; gap: 12px; min-height: 50px; padding: 9px 14px; border: 0; background: transparent;
  text-align: left; cursor: pointer; color: rgba(228,236,252,0.92); font: 500 14.5px 'IBM Plex Sans', sans-serif;
}
.tnm-row + .tnm-row { border-top: 1px solid rgba(150,180,240,0.1); }
.tnm-row:active { background: rgba(255,255,255,0.05); }
.tnm-row-ico { width: 30px; height: 30px; border-radius: 9px; flex-shrink: 0; display: inline-flex; align-items: center; justify-content: center; background: rgba(255,255,255,0.06); color: rgba(190,206,235,0.85); }
.tnm-row-txt { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.tnm-row-txt small { font-size: 12px; font-weight: 400; color: rgba(160,180,215,0.65); }
.tnm-chev { flex-shrink: 0; color: rgba(160,180,215,0.45); }
.tnm-row.danger { color: #fb7185; }
.tnm-row.danger .tnm-row-ico { background: rgba(244,63,94,0.12); color: #fb7185; }
.tnm-seg { display: flex; gap: 4px; padding: 4px; }
.tnm-seg button {
  flex: 1; height: 42px; border: 0; border-radius: 10px; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 8px;
  background: transparent; color: rgba(190,206,235,0.75); font: 600 14px 'IBM Plex Sans', sans-serif; transition: background .15s, color .15s;
}
.tnm-seg button.on { background: rgba(255,255,255,0.1); color: #ffffff; box-shadow: inset 0 0 0 1px rgba(150,180,240,0.22), 0 2px 8px rgba(0,0,0,0.25); }
.tnm-legal { margin-top: 22px; text-align: center; font-size: 11.5px; color: rgba(150,170,205,0.5); }

/* Hide desktop breadth chart grid on mobile and swap in dedicated mobile chart stack */
.breadth-mobile-charts { display: none; }
@media (max-width: 768px) {
  .breadth-desktop-charts { display: none !important; }
  .breadth-mobile-charts { display: block !important; }
}

/* Ensure hamburger only appears on mobile */
@media (max-width: 768px) {
  .top-nav-user-chip { display: flex; }
  
  /* Keep only search visible in the center area on mobile */
  .top-nav-center { display: flex; flex: 1; min-width: 0; }
  .top-nav-items,
  .top-nav-context,
  .theme-toggle-btn,
  .top-nav-action-divider { display: none; }
  .top-nav-search-wrap {
    flex: 1;
    min-width: 0;
    max-width: none;
  }
  .top-nav-panel {
    min-width: 0;
    height: 42px;
    border-radius: 21px;
    background: linear-gradient(135deg, rgba(12,30,68,0.99) 0%, rgba(8,20,50,0.99) 100%);
    border: 1px solid rgba(80,140,255,0.22);
    box-shadow:
      0 0 0 1px rgba(255,255,255,0.04) inset,
      0 1px 0 rgba(255,255,255,0.07) inset,
      0 4px 20px rgba(0,0,0,0.4),
      0 0 16px rgba(56,130,255,0.06);
  }
  
  /* Adjust nav height and padding for mobile */
  .top-nav {
    min-height: 60px;
    padding: 9px 12px;
    gap: 10px;
    background: linear-gradient(180deg, rgba(9,20,40,0.98), rgba(16,33,61,0.96));
    border-bottom: 1px solid rgba(116,153,214,0.16);
    box-shadow: 0 10px 26px rgba(2,8,23,0.24), inset 0 1px 0 rgba(255,255,255,0.05);
  }
  
  .top-nav-mobile-menu-btn { display: inline-flex; }
  .top-nav-brand { min-width: 0; flex-shrink: 0; }
  .top-nav-logo-copy { overflow: hidden; }
  .top-nav-logo-sub { display: none; }
  .top-nav-logo-text { font-size: 13px; letter-spacing: .02em; }
  .top-nav-actions { margin-left: 0; }
  .top-nav-actions { display: none; }
  .top-nav-search-input::placeholder { color: rgba(140,180,255,0.38); }
  .top-nav-search-action {
    height: 30px;
    padding: 0 10px;
    border-radius: 10px;
    border-color: rgba(56,211,159,0.3);
    background: linear-gradient(135deg, rgba(56,211,159,0.15) 0%, rgba(34,197,94,0.1) 100%);
    font-size: 11px;
  }
  .top-nav-user-chip {
    background: linear-gradient(180deg, rgba(24,53,98,0.98), rgba(18,40,76,0.98));
    border-color: rgba(111,149,212,0.26);
    box-shadow: 0 10px 24px rgba(2,8,23,0.2), inset 0 1px 0 rgba(255,255,255,0.05);
  }
  .top-nav-user-avatar {
    border-radius: 10px;
    background: rgba(255,255,255,0.08);
  }
  
  /* Adjust mobile drawer position to account for nav height */
  .top-nav-mobile-drawer { top: 60px; }
  .top-nav-search-sugg {
    left: -56px;
    right: -54px;
  }
}
@media (max-width: 980px) {
  .top-nav-context { display: none; }
}
@media (max-width: 1180px) {
  .top-nav-section-chip { display: none; }
}
@media (max-width: 768px) {
  html, body, #root {
    height: 100dvh;
    overflow: hidden;
    overscroll-behavior: none;
  }

  /* Safe-area support for notched/punch-hole phones */
  .app-shell {
    position: fixed;
    inset: 0;
    height: 100dvh;
    max-height: 100dvh;
    padding-bottom: env(safe-area-inset-bottom, 0px);
    overflow: hidden;
    overscroll-behavior: none;
  }

  .top-nav {
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
  }

  .main-area {
    padding-top: 60px;
    min-height: 0;
    overflow: hidden;
    overscroll-behavior: none;
  }

  .content-area {
    min-height: 0;
    overflow: hidden;
    overscroll-behavior: contain;
  }

  /* Prevent accidental text selection on tap (buttons, cards, labels) */
  button, [role="button"], .top-nav-item, .top-nav-mobile-item,
  .top-nav-mobile-sub, canvas {
    -webkit-tap-highlight-color: transparent;
    user-select: none;
    -webkit-user-select: none;
  }

  /* Smooth inertia scrolling everywhere on iOS */
  * { -webkit-overflow-scrolling: touch; }

  /* Slightly larger tap targets for all buttons */
  button { min-height: 36px; }

  /* Prevent zoom on input focus (iOS) */
  input, select, textarea { font-size: 16px !important; }

  /* Hide the persistent footer on mobile — it eats vertical space and
     the screener already shows a legal notice inline */
  .persistent-footer { display: none !important; }
}

.main-area { flex: 1; display: flex; flex-direction: column; overflow: hidden; min-width: 0; min-height: 0; }

.top-bar {
  display: none; /* Hidden to save space */
  height: 40px;
  background: ${T.surface}; border-bottom: 1px solid ${T.border};
  flex-shrink: 0; padding: 0 16px; gap: 0; position: relative; z-index: 40;
}
.top-breadcrumb {
  display: flex; align-items: center; gap: 6px;
  font-size: 12px; color: ${T.subtext}; flex: 1; min-width: 0;
}
.top-breadcrumb-sep { color: ${T.border}; font-size: 11px; }
.top-breadcrumb-current { color: ${T.text}; font-weight: 600; }
.top-bar-actions { display: flex; align-items: center; gap: 6px; margin-left: auto; flex-shrink: 0; }
.top-logo { display: none; }
.top-tabs { display: none; }

/* Status chips in top bar */
.status-chip {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 3px 8px; border-radius: 6px; font-size: 11px; font-weight: 600;
  white-space: nowrap;
}

/* Theme toggle */
.theme-toggle-btn {
  display: flex; align-items: center; justify-content: center;
  width: 30px; height: 30px; border-radius: 6px;
  background: rgba(31,69,128,0.92); border: 1px solid rgba(84,127,197,0.34);
  cursor: pointer; color: #f1f6ff; font-size: 13px;
  transition: border-color .15s, color .15s, background .15s;
  font-family: inherit;
}
.theme-toggle-btn:hover { border-color: rgba(114,156,224,0.42); color: #ffffff; background: rgba(40,83,149,0.95); }
@media (max-width: 768px) {
  .top-nav-profile-popup {
    top: 64px !important;
    right: 12px !important;
    left: 12px !important;
    min-width: 0;
  }
}

/* User elements in top bar */
.top-user-avatar {
  width: 28px; height: 28px;
  background: linear-gradient(135deg, #059669, #047857);
  border-radius: 50%; display: flex; align-items: center; justify-content: center;
  font-size: 11px; color: #fff; font-weight: 600; flex-shrink: 0; cursor: pointer;
}
.top-user-email { font-size: 12px; color: ${T.subtext}; max-width: 140px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.top-logout {
  padding: 4px 10px; background: transparent;
  border: 1px solid ${T.border}; border-radius: 6px;
  color: ${T.subtext}; cursor: pointer; font-size: 12px;
  font-family: inherit; transition: .15s;
}
.top-logout:hover { border-color: ${T.red}; color: ${T.red}; }

.content-area { display: flex; flex: 1; overflow: hidden; min-height: 0; }

.sidebar {
  display: flex;
  flex-direction: column;
  height: 100dvh;  
  max-height: 100dvh;
  overflow: hidden; /* prevent outer scroll */
}
.sidebar-list {
  flex: 1;
  overflow-y: auto;
  min-height: 0;   
}
.sidebar-footer {
  flex-shrink: 0;
  padding: 10px;
  border-top: 1px solid rgba(255,255,255,0.08);
  background: inherit;
}
.sidebar-logo { display: none; }
.nav { padding: 0 8px; flex: 1; }
.nav-item {
  display: flex; align-items: center; gap: 9px;
  padding: 7px 10px; border-radius: 6px; cursor: pointer;
  color: ${T.subtext}; font-size: 13px; font-weight: 400;
  transition: background .1s, color .1s; margin-bottom: 1px;
  user-select: none; position: relative;
}
.nav-item:hover { background: ${T.hover}; color: ${T.text}; }
.nav-item.active { background: ${T.greenGlow}; color: ${T.green}; font-weight: 500; }
.nav-item.active::before {
  content: ''; position: absolute; left: 0; top: 20%; height: 60%;
  width: 2px; background: ${T.green}; border-radius: 0 2px 2px 0;
}
.nav-icon { font-size: 13px; width: 18px; display: flex; align-items: center; justify-content: center; opacity: .6; }
.nav-item.active .nav-icon { opacity: 1; }
.sidebar-section-label {
  font-size: 11px; font-weight: 600; letter-spacing: .10em; text-transform: uppercase;
  color: ${T.muted}; padding: 12px 10px 4px;
}
.theme-row { display: flex; align-items: center; justify-content: space-between; padding: 7px 10px; border-radius: 6px; background: ${T.pill}; }
.theme-label { font-size: 12px; color: ${T.subtext}; font-weight: 400; display: flex; align-items: center; gap: 5px; }
.toggle-track { width: 32px; height: 17px; background: ${T.border}; border-radius: 100px; position: relative; cursor: pointer; transition: background .2s; flex-shrink: 0; }
.toggle-track.on { background: ${T.green}; }
.toggle-thumb { width: 11px; height: 11px; background: #fff; border-radius: 50%; position: absolute; top: 3px; left: 3px; transition: left .18s; box-shadow: 0 1px 3px rgba(0,0,0,.2); }
.toggle-thumb.on { left: 18px; }
.sidebar-footer { padding: 10px; margin-top: auto; border-top: 1px solid ${T.border}; }
.user-chip { display: flex; align-items: center; gap: 9px; padding: 8px; background: ${T.surface}; border: 1px solid ${T.border}; border-radius: 6px; margin-bottom: 8px; }
.user-avatar { width: 22px; height: 22px; background: linear-gradient(135deg, #059669, #047857); border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 11px; color: #fff; font-weight: 600; flex-shrink: 0; }
.user-email { font-size: 12px; color: ${T.text}; overflow: hidden; text-overflow: ellipsis; }
.logout-btn { width: 100%; padding: 7px; background: transparent; border: 1px solid ${T.border}; border-radius: 6px; color: ${T.subtext}; cursor: pointer; font-size: 12px; font-family: inherit; transition: .15s; }
.logout-btn:hover { border-color: ${T.red}; color: ${T.red}; }
.main { flex: 1; overflow-y: auto; padding: 24px 28px; background: ${T.bg}; }
@media (max-width:640px) { .main { padding: 16px 14px; } }
@media (max-width:400px) { .main { padding: 12px 10px; } }

.demo-banner {
  display: flex; align-items: center; gap: 6px;
  padding: 6px 10px; border-radius: 6px;
  background: rgba(251,191,36,.1); border: 1px solid rgba(251,191,36,.25);
  color: ${T.amber}; font-size: 11px; font-weight: 600;
  margin: 0 8px 8px; text-transform: uppercase; letter-spacing: .04em;
}

.page-header { margin-bottom: 24px; }
.page-title {
  font-size: 20px; font-weight: 600; color: ${T.text};
  letter-spacing: -.04em; margin-bottom: 4px;
  font-family: 'IBM Plex Sans', -apple-system, sans-serif;
}
.page-sub { font-size: 13px; color: ${T.subtext}; }

.stat-card {
  position: relative;
  background: ${T.card};
  border: 1px solid ${T.border};
  border-radius: 10px; padding: 16px 17px;
  transition: box-shadow .16s ease, transform .16s ease, border-color .16s ease;
  box-shadow: ${D ? "0 1px 0 rgba(255,255,255,0.03) inset, 0 10px 22px rgba(0,0,0,0.22)" : "0 1px 0 rgba(255,255,255,0.7) inset, 0 1px 2px rgba(15,23,42,0.03), 0 10px 22px rgba(15,23,42,0.045)"};
}
.stat-card:hover { transform: translateY(-1px); border-color: ${D ? "rgba(96,165,250,0.38)" : "rgba(30,58,95,0.3)"}; }
.stat-card:active { transform: scale(0.985); }
.stat-card.hero {
  border-color: ${D ? "rgba(52,211,153,0.26)" : "rgba(5,150,105,0.20)"};
  background: ${D ? "linear-gradient(165deg, rgba(52,211,153,0.11), rgba(52,211,153,0.02) 65%)" : "linear-gradient(165deg, rgba(5,150,105,0.075), rgba(5,150,105,0.01) 65%)"};
}
.stat-card-head { display: flex; align-items: center; gap: 9px; margin-bottom: 12px; }
.stat-card-icon {
  width: 28px; height: 28px; border-radius: 6px; flex-shrink: 0;
  display: flex; align-items: center; justify-content: center;
}
.stat-label { font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: .09em; color: ${T.muted}; font-family: 'IBM Plex Sans', -apple-system, sans-serif; }
.stat-value { font-family: 'IBM Plex Mono', monospace; font-size: 20px; font-weight: 600; color: ${T.text}; letter-spacing: -.02em; line-height: 1.1; }
.stat-value.hero { font-size: 28px; }
.stat-value.hero.green { color: ${T.pos}; }
.stat-sub { font-size: 12px; color: ${T.subtext}; margin-top: 6px; line-height: 1.55; }
@media (max-width:640px) {
  .stats-row, .stats-row-2 { align-items: start; }
}
@media (max-width:480px) {
  .stat-card { padding: 14px 14px; border-radius: 10px; }
  .stat-card-icon { width: 25px; height: 25px; border-radius: 6px; }
  .stat-value { font-size: 20px; }
  .stat-value.hero { font-size: 20px; }
}

.table-shell {
  background: ${T.card}; border: 1px solid ${T.border}; border-radius: 10px;
  overflow: hidden; box-shadow: 0 1px 4px ${T.shadow};
}
.table-shell table { width: 100%; border-collapse: collapse; }
.table-shell th {
  padding: 9px 13px; text-align: right;
  font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: .07em;
  color: ${T.muted}; background: ${T.tableHead}; border-bottom: 1px solid ${T.border};
  white-space: nowrap; cursor: pointer; user-select: none; position: sticky; top: 0;
}
.table-shell th:first-child { text-align: left; }
.table-shell td {
  padding: 9px 13px; text-align: right; font-size: 13px;
  border-top: 1px solid ${T.border}; vertical-align: middle;
  font-family: 'IBM Plex Mono', monospace; font-variant-numeric: tabular-nums;
}
.table-shell td:first-child { text-align: left; font-family: 'IBM Plex Sans', sans-serif; }
.table-shell tr:hover td { background: ${T.hover}; }

.pnl-badge {
  display: inline-flex; align-items: center; justify-content: center;
  padding: 2px 7px; border-radius: 6px; font-size: 11px; font-weight: 600;
  font-family: 'IBM Plex Mono', monospace;
}
.pnl-badge.pos { background: ${D ? "rgba(52,211,153,.1)" : "rgba(16,185,129,.08)"}; color: ${T.pos}; }
.pnl-badge.neg { background: ${D ? "rgba(251,113,133,.1)" : "rgba(244,63,94,.08)"}; color: ${T.neg}; }

.empty {
  display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 84px 24px; text-align: center;
  border-radius: 24px; border: 1px dashed ${D ? "rgba(255,255,255,.12)" : "rgba(15,23,42,.10)"};
  background: ${D ? "rgba(255,255,255,.025)" : "rgba(255,255,255,.62)"};
}
.empty-icon {
  width: 64px; height: 64px; border-radius: 20px; display: flex; align-items: center; justify-content: center;
  margin-bottom: 14px; opacity: .7; background: ${D ? "rgba(255,255,255,.045)" : "rgba(15,23,42,.04)"};
}
.empty-text { font-size: 15px; font-weight: 600; color: ${T.text}; margin-bottom: 4px; }

.modal-overlay {
  position: fixed; inset: 0; z-index: 200;
  background: rgba(0,0,0,${D ? ".7" : ".4"});
  backdrop-filter: blur(4px);
  display: flex; align-items: center; justify-content: center;
  padding: 20px; animation: fadeIn .15s ease;
}
.modal {
  background: ${T.card}; border: 1px solid ${D ? "rgba(255,255,255,.1)" : T.border};
  border-radius: 10px; padding: 24px 26px; width: 520px; max-width: 100%;
  max-height: 90vh; overflow-y: auto; box-shadow: 0 24px 80px ${T.shadow};
  animation: slideUp .2s cubic-bezier(.16,1,.3,1);
}
.modal-title { font-size: 16px; font-weight: 600; color: ${T.text}; margin-bottom: 18px; letter-spacing: -.02em; }
.modal-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
.modal-label { display: block; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: .07em; color: ${T.muted}; margin-bottom: 5px; }
.modal-input {
  width: 100%; padding: 9px 11px;
  background: ${D ? "rgba(255,255,255,.04)" : T.inputBg};
  border: 1px solid ${T.border}; border-radius: 6px;
  color: ${T.text}; font-size: 13px; font-family: inherit; outline: none;
  transition: border-color .15s, box-shadow .15s;
}
.modal-input:focus { border-color: ${T.green}; box-shadow: 0 0 0 3px ${T.greenGlow}; }
.modal-input::placeholder { color: ${T.muted}; }
.modal-select { appearance: none; cursor: pointer; }
.modal-tab-row { display: flex; gap: 4px; margin-bottom: 18px; }
.modal-tab {
  padding: 6px 14px; border-radius: 6px; font-size: 12px; font-weight: 600;
  border: 1px solid ${T.border}; cursor: pointer; font-family: inherit;
  background: transparent; color: ${T.subtext}; transition: .12s;
}
.modal-tab.active { background: ${T.greenGlow}; border-color: ${T.green}; color: ${T.green}; }
.modal-actions { display: flex; gap: 8px; justify-content: flex-end; margin-top: 20px; }
.modal-btn-cancel {
  padding: 8px 16px; background: transparent; border: 1px solid ${T.border};
  border-radius: 6px; color: ${T.subtext}; cursor: pointer; font-size: 13px;
  font-family: inherit; transition: .15s;
}
.modal-btn-cancel:hover { border-color: ${T.muted}; color: ${T.text}; }
.modal-btn-save {
  padding: 8px 20px;
  background: linear-gradient(135deg, #059669, #047857); color: #fff;
  border: none; border-radius: 6px; font-weight: 600; cursor: pointer;
  font-size: 13px; font-family: inherit; transition: opacity .15s;
  box-shadow: 0 3px 8px rgba(5,150,105,.3);
}
.modal-btn-save:hover { opacity: .9; }
.modal-section { border-top: 1px solid ${T.border}; padding-top: 14px; margin-top: 14px; }
.modal-section-title { font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: .07em; color: ${T.muted}; margin-bottom: 10px; }

.module-shell { flex: 1; overflow-y: auto; background: ${T.bg}; display: flex; flex-direction: column; }
.module-topbar { background: ${T.surface}; border-bottom: 1px solid ${T.border}; padding: 0 24px; display: flex; align-items: center; height: 46px; gap: 12px; flex-shrink: 0; }
.module-topbar-title { font-size: 13px; font-weight: 600; color: ${T.text}; }
.module-topbar-sub { font-size: 12px; color: ${T.subtext}; }

.spark-wrap { width: 100%; height: 120px; display: flex; align-items: stretch; }
.spark-wrap svg { width: 100%; height: 100%; display: block; }
.donut-wrap { display: flex; align-items: center; gap: 16px; }
.donut { position: relative; width: 100px; height: 100px; }
.donut svg { transform: rotate(-90deg); }
.donut-center { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; }
.donut-pct { font-family: 'IBM Plex Mono', monospace; font-size: 20px; font-weight: 600; color: ${T.text}; }
.donut-lbl { font-size: 11px; color: ${T.subtext}; text-transform: uppercase; letter-spacing: .06em; }
.donut-legend { display: flex; flex-direction: column; gap: 7px; }
.legend-item { display: flex; align-items: center; gap: 7px; font-size: 12px; color: ${T.subtext}; }
.legend-dot { width: 8px; height: 8px; border-radius: 2px; }
.bar-chart { display: flex; flex-direction: column; gap: 8px; }
.bar-row { display: flex; align-items: center; gap: 10px; }
.bar-label { font-size: 11px; color: ${T.subtext}; width: 90px; text-align: right; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.bar-track { flex: 1; background: ${T.border}; border-radius: 6px; height: 22px; overflow: hidden; }
.bar-fill { height: 100%; border-radius: 6px; display: flex; align-items: center; justify-content: flex-end; padding-right: 7px; min-width: 40px; transition: width .4s cubic-bezier(.4,0,.2,1); }
.bar-fill-val { font-size: 11px; font-weight: 600; color: #fff; white-space: nowrap; font-family: 'IBM Plex Mono', monospace; }

.csv-drop-zone {
  border: 2px dashed ${T.border}; border-radius: 10px; padding: 32px; text-align: center;
  cursor: pointer; transition: border-color .15s, background .15s; margin-bottom: 16px;
}
.csv-drop-zone:hover, .csv-drop-zone.drag-over { border-color: ${T.green}; background: ${T.greenGlow}; }
.csv-drop-icon { font-size: 28px; margin-bottom: 8px; }
.csv-drop-title { font-size: 13px; font-weight: 600; color: ${T.text}; margin-bottom: 4px; }
.csv-drop-sub { font-size: 12px; color: ${T.muted}; }
.template-hint { display: flex; align-items: center; gap: 12px; padding: 12px 14px; background: ${T.pill}; border-radius: 6px; border: 1px solid ${T.border}; }
.template-hint-title { font-size: 13px; font-weight: 600; color: ${T.text}; margin-bottom: 2px; }
.template-hint-text { font-size: 12px; color: ${T.subtext}; }
.template-btn { padding: 7px 14px; background: ${T.green}; color: #fff; border: none; border-radius: 6px; font-size: 12px; font-weight: 600; cursor: pointer; font-family: inherit; white-space: nowrap; flex-shrink: 0; transition: opacity .15s; }
.template-btn:hover { opacity: .85; }

.tag-pill { display: inline-flex; align-items: center; padding: 2px 8px; border-radius: 6px; font-size: 11px; font-weight: 600; letter-spacing: .04em; }
.btn-icon { display: flex; align-items: center; justify-content: center; width: 28px; height: 28px; border-radius: 6px; border: 1px solid ${T.border}; background: transparent; color: ${T.subtext}; cursor: pointer; transition: .12s; font-size: 13px; }
.btn-icon:hover { border-color: ${T.green}; color: ${T.green}; }

.cs-wrap { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 48px 24px; text-align: center; background: ${T.bg}; }
.cs-icon { font-size: 40px; margin-bottom: 16px; }
.cs-title { font-family: 'IBM Plex Sans', -apple-system, sans-serif; font-size: 28px; font-weight: 600; color: ${T.text}; letter-spacing: -.04em; margin-bottom: 8px; }
.cs-desc { font-size: 13px; color: ${T.subtext}; max-width: 480px; line-height: 1.6; margin-bottom: 24px; }
.cs-pills { display: flex; flex-wrap: wrap; gap: 8px; justify-content: center; }
.cs-pill { padding: 6px 14px; border-radius: 6px; font-size: 12px; font-weight: 600; border: 1px solid ${T.border}; color: ${T.subtext}; background: ${T.card}; }

.journal-layout { display: flex; flex: 1; overflow: hidden; min-height: 0; }
.journal-sidebar { width: 200px; flex-shrink: 0; background: ${T.surface}; border-right: 1px solid ${T.border}; display: flex; flex-direction: column; padding: 12px 8px; overflow-y: auto; }
.journal-nav-label { font-size: 11px; font-weight: 600; letter-spacing: .10em; text-transform: uppercase; color: ${T.muted}; padding: 8px 8px 4px; }
.journal-nav-item { display: flex; align-items: center; gap: 8px; padding: 7px 8px; border-radius: 6px; cursor: pointer; color: ${T.subtext}; font-size: 12px; font-weight: 400; transition: background .1s, color .1s; margin-bottom: 1px; user-select: none; position: relative; }
.journal-nav-item:hover { background: ${T.hover}; color: ${T.text}; }
.journal-nav-item.active { background: ${T.greenGlow}; color: ${T.green}; font-weight: 500; }
.journal-nav-item.active::before { content: ''; position: absolute; left: 0; top: 15%; height: 70%; width: 2.5px; background: ${T.green}; border-radius: 0 3px 3px 0; }
.journal-nav-icon { width: 16px; height: 16px; display: flex; align-items: center; justify-content: center; opacity: .55; flex-shrink: 0; }
.journal-nav-item.active .journal-nav-icon { opacity: 1; }
.journal-main {
  flex: 1; overflow-y: auto; padding: 20px 22px 34px;
  background: ${T.bg};
}
.journal-main-inner { width: 100%; max-width: 1400px; margin: 0 auto; display: flex; flex-direction: column; gap: 22px; }
.journal-hero {
  position: relative;
  display: grid; grid-template-columns: minmax(0, 1.45fr) minmax(290px, .95fr); gap: 18px;
  padding: 22px 24px; border-radius: 10px;
  border: 1px solid ${T.border};
  background: ${T.card};
  box-shadow: ${D ? "0 12px 32px rgba(0,0,0,0.34)" : "0 1px 2px rgba(15,23,42,0.04), 0 12px 28px rgba(15,23,42,0.05)"};
}
.journal-hero.no-aside { grid-template-columns: 1fr; }
.journal-hero-copy { min-width: 0; }
.journal-hero-aside {
  display: flex; flex-direction: column; justify-content: space-between; gap: 12px;
  padding: 16px; border-radius: 10px;
  border: 1px solid ${T.border};
  background: ${D ? "rgba(148,163,184,0.08)" : "rgba(226,232,240,0.45)"};
}
.journal-hero-carousel-mobile { display: none; }
.journal-hero-carousel-track {
  display: flex; overflow-x: auto; scroll-snap-type: x mandatory;
  -webkit-overflow-scrolling: touch; scrollbar-width: none;
  gap: 12px; margin: 14px -2px 0; padding: 2px 2px 2px;
}
.journal-hero-carousel-track::-webkit-scrollbar { display: none; }
.journal-hero-carousel-card {
  flex: 0 0 100%; scroll-snap-align: center; min-width: 0;
  padding: 20px 20px 22px; border-radius: 18px;
  background: linear-gradient(150deg, #0e1b31 0%, #0a1424 100%);
  border: 1px solid rgba(148,163,184,0.14);
  box-shadow: 0 14px 30px rgba(3,8,20,0.4);
  position: relative; overflow: hidden;
}
.journal-hero-carousel-label {
  font-size: 11px; font-weight: 600; letter-spacing: .12em; text-transform: uppercase;
  color: rgba(226,232,240,0.55); margin-bottom: 10px;
  font-family: 'IBM Plex Sans', -apple-system, sans-serif;
}
.journal-hero-carousel-value {
  font-size: 28px; font-weight: 600; letter-spacing: -.03em; line-height: 1.1;
  font-family: 'IBM Plex Mono', monospace; margin-bottom: 8px;
}
.journal-hero-carousel-sub { font-size: 12px; color: rgba(226,232,240,0.62); line-height: 1.55; max-width: 78%; }
.journal-hero-carousel-spark { position: absolute; right: -6px; bottom: -6px; width: 58%; height: 64px; opacity: .95; }
.journal-hero-carousel-dots { display: flex; align-items: center; justify-content: center; gap: 6px; margin-top: 12px; }
.journal-hero-carousel-dot { width: 6px; height: 6px; border-radius: 50%; cursor: pointer; background: ${D ? "rgba(148,163,184,0.35)" : "rgba(100,116,139,0.35)"}; transition: all .15s ease; }
.journal-hero-carousel-dot.active { width: 16px; border-radius: 6px; background: ${T.green}; }
.journal-kicker-row, .journal-chip-row, .journal-action-row, .journal-hero-meta { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.journal-kicker {
  display: inline-flex; align-items: center; gap: 8px; padding: 6px 10px; border-radius: 999px;
  font-size: 12px; font-weight: 600; letter-spacing: .08em; text-transform: uppercase;
  color: ${T.accent};
  background: ${D ? "rgba(96,165,250,0.16)" : "rgba(37,99,235,0.09)"};
  border: 1px solid ${D ? "rgba(96,165,250,0.22)" : "rgba(37,99,235,0.22)"};
  font-family: 'IBM Plex Sans', -apple-system, sans-serif;
}
.journal-kicker::before {
  content: ""; width: 6px; height: 6px; border-radius: 50%;
  background: ${T.accent};
}
.journal-hero-title {
  font-size: clamp(25px, 3.4vw, 31px); line-height: 1.05; letter-spacing: -.04em;
  font-weight: 600; color: ${T.text}; max-width: 760px; margin: 14px 0 8px;
  font-family: 'IBM Plex Sans', -apple-system, sans-serif;
}
.journal-hero-subtitle {
  max-width: 720px; color: ${T.subtext}; font-size: 15px; line-height: 1.6; margin-bottom: 16px;
  font-family: 'IBM Plex Sans', -apple-system, sans-serif;
}
.journal-chip {
  min-width: 0; padding: 12px 14px; border-radius: 10px;
  border: 1px solid ${T.border};
  background: ${D ? "rgba(148,163,184,0.08)" : "rgba(226,232,240,0.45)"};
}
.journal-chip-label {
  display: block; margin-bottom: 6px; font-size: 12px; font-weight: 600; letter-spacing: .11em;
  text-transform: uppercase; color: ${T.muted};
  font-family: 'IBM Plex Sans', -apple-system, sans-serif;
}
.journal-chip-value { display: block; font-size: 15px; font-weight: 600; color: ${T.text}; font-family: 'IBM Plex Mono', monospace; }
.journal-chip-sub { display: block; margin-top: 6px; font-size: 13px; color: ${T.subtext}; }
.journal-btn-ghost {
  display: inline-flex; align-items: center; justify-content: center; gap: 8px;
  padding: 10px 16px; border-radius: 999px; border: 1px solid ${T.border};
  background: ${T.card};
  color: ${T.subtext}; cursor: pointer; font-size: 12px; font-weight: 600;
  font-family: inherit; transition: all .14s ease;
}
.journal-btn-ghost:hover { border-color: ${T.accent}; color: ${T.text}; transform: translateY(-1px); }
.journal-pill-filter {
  padding: 8px 14px; border-radius: 999px; cursor: pointer; font-family: inherit; font-size: 12px;
  background: ${T.card};
  border: 1px solid ${T.border}; color: ${T.subtext}; transition: all .14s ease;
}
.journal-pill-filter.active { background: ${T.accentFill || T.greenGlow}; border-color: ${T.accent}; color: ${T.accent}; }
.jt-page-wrap { width: 100%; display: flex; flex-direction: column; gap: 22px; text-align: left; font-family: 'IBM Plex Sans', -apple-system, sans-serif; }
.jt-hero { position: relative; overflow: hidden; padding: 34px 32px; border-radius: 10px; border: 1px solid ${T.border}; background: ${T.card};
  box-shadow: ${D ? "0 12px 32px rgba(0,0,0,0.34)" : "0 1px 2px rgba(15,23,42,0.04), 0 12px 28px rgba(15,23,42,0.05)"}; }
.jt-hero-copy { position: relative; z-index: 1; max-width: 560px; }
.jt-hero-copy .journal-kicker-row { margin-bottom: 16px; }
.jt-hero-title { font-size: clamp(28px, 4vw, 40px); font-weight: 600; letter-spacing: -.04em; line-height: 1.05; margin: 0 0 14px; color: ${T.text}; }
.jt-hero-sub { font-size: 15px; line-height: 1.65; color: ${T.subtext}; margin: 0 0 22px; max-width: 54ch; }
.jt-hero-actions { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; }
.jt-hero-note { margin-top: 14px; font-size: 12px; color: ${T.muted}; }
.jt-btn { font-family: inherit; font-size: 13px; font-weight: 600; border-radius: 10px; padding: 11px 20px; cursor: pointer; transition: transform .14s, border-color .14s, color .14s, opacity .14s; }
.jt-btn:focus-visible { outline: 2px solid ${T.accent}; outline-offset: 2px; }
.jt-btn-primary { background: ${T.accent}; color: ${D ? "#0b1220" : "#fff"}; border: 1px solid ${T.accent}; }
.jt-btn-primary:hover { opacity: .92; transform: translateY(-1px); }
.jt-btn-ghost { background: ${T.card}; color: ${T.text}; border: 1px solid ${T.border}; }
.jt-btn-ghost:hover { border-color: ${T.accent}; transform: translateY(-1px); }
.jt-curve { position: absolute; right: 2%; top: 10%; width: 56%; height: 80%; z-index: 0; pointer-events: none;
  -webkit-mask-image: linear-gradient(to right, transparent 0%, #000 40%); mask-image: linear-gradient(to right, transparent 0%, #000 40%); }
.jt-curve-grid { stroke: ${T.border}; stroke-width: 1; stroke-dasharray: 2 6; vector-effect: non-scaling-stroke; }
.jt-curve-line { fill: none; stroke: ${T.green}; stroke-width: 2.25; stroke-linecap: round; stroke-linejoin: round; stroke-dasharray: 1; stroke-dashoffset: 1; animation: jt-draw 2.4s cubic-bezier(.22,.7,.2,1) .25s forwards; }
.jt-curve-area { opacity: 0; animation: jt-fade 1.2s ease-out 1.6s forwards; }
.jt-curve-dot { fill: ${T.green}; stroke: ${T.card}; stroke-width: 2; opacity: 0; animation: jt-fade .5s ease-out 2.4s forwards; }
@keyframes jt-draw { to { stroke-dashoffset: 0; } }
@keyframes jt-fade { to { opacity: 1; } }
@media (prefers-reduced-motion: reduce) {
  .jt-curve-line { animation: none; stroke-dashoffset: 0; }
  .jt-curve-area, .jt-curve-dot { animation: none; opacity: 1; }
}
.jt { width: 100%; display: grid; grid-template-columns: 210px minmax(0, 1fr); gap: 22px; align-items: start; }
.jt-rail { position: sticky; top: 12px; display: flex; flex-direction: column; gap: 2px; padding: 12px; border-radius: 10px; border: 1px solid ${T.border}; background: ${T.card};
  box-shadow: ${D ? "0 8px 20px rgba(0,0,0,0.28)" : "0 1px 2px rgba(15,23,42,0.03), 0 8px 20px rgba(15,23,42,0.04)"}; }
.jt-rail-title { font-size: 11px; font-weight: 600; letter-spacing: .11em; text-transform: uppercase; color: ${T.muted}; margin: 4px 8px 8px; }
.jt-rail button { text-align: left; background: transparent; border: none; border-radius: 10px; padding: 8px 10px; font-family: inherit; font-size: 13px; font-weight: 600; color: ${T.muted}; cursor: pointer; transition: color .18s, background .18s; }
.jt-rail button:hover { color: ${T.text}; background: ${D ? "rgba(148,163,184,0.08)" : "rgba(226,232,240,0.45)"}; }
.jt-rail button.active { color: ${T.accent}; font-weight: 600; background: ${D ? "rgba(96,165,250,0.16)" : "rgba(37,99,235,0.09)"}; }
.jt-rail button:focus-visible, .jt-q summary:focus-visible { outline: 2px solid ${T.accent}; outline-offset: 2px; border-radius: 6px; }
.jt-main { min-width: 0; display: flex; flex-direction: column; gap: 18px; }
.jt-intro, .jt-sec { padding: 22px; border-radius: 10px; border: 1px solid ${T.border}; background: ${T.card}; scroll-margin-top: 12px;
  box-shadow: ${D ? "0 8px 20px rgba(0,0,0,0.28)" : "0 1px 2px rgba(15,23,42,0.03), 0 8px 20px rgba(15,23,42,0.04)"}; }
.jt-intro h2 { font-size: 20px; font-weight: 600; letter-spacing: -.03em; line-height: 1.15; margin: 0 0 10px; color: ${T.text}; }
.jt-lede { font-size: 15px; line-height: 1.7; color: ${T.subtext}; max-width: 68ch; margin: 0; }
.jt-sec-h { font-size: 16px; font-weight: 600; letter-spacing: -.01em; color: ${T.text}; margin: 0 0 6px; }
.jt-sec-sub { font-size: 13px; line-height: 1.65; color: ${T.subtext}; margin: 0 0 18px; max-width: 68ch; }
.jt-sub-h { font-size: 15px; font-weight: 600; color: ${T.text}; margin: 28px 0 6px; letter-spacing: -.01em; }
.jt-chip { display: inline; background: ${T.pill}; color: ${T.text}; font-weight: 600; font-size: 12px; padding: 2px 7px; margin: 0 1px; border-radius: 6px; white-space: nowrap; }
.jt-steps { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.jt-steps li { padding: 16px 18px; border-radius: 10px; border: 1px solid ${T.border}; background: ${D ? "rgba(148,163,184,0.08)" : "rgba(226,232,240,0.45)"}; }
.jt-step-n { display: inline-block; font-family: 'IBM Plex Mono', monospace; font-size: 11px; font-weight: 600; letter-spacing: .08em; text-transform: uppercase; color: ${T.accent};
  padding: 2px 8px; border-radius: 999px; margin-bottom: 10px; background: ${D ? "rgba(96,165,250,0.16)" : "rgba(37,99,235,0.09)"}; border: 1px solid ${D ? "rgba(96,165,250,0.22)" : "rgba(37,99,235,0.22)"}; }
.jt-step-t { font-size: 15px; font-weight: 600; letter-spacing: -.01em; color: ${T.text}; margin-bottom: 6px; }
.jt-step-d { font-size: 13px; line-height: 1.7; color: ${T.subtext}; }
.jt-pages { border-top: 1px solid ${T.border}; }
.jt-page { display: grid; grid-template-columns: 180px minmax(0, 1fr); gap: 28px; padding: 20px 0; border-bottom: 1px solid ${T.border}; }
.jt-page:last-child { border-bottom: none; padding-bottom: 0; }
.jt-page-name { font-size: 15px; font-weight: 600; letter-spacing: -.01em; line-height: 1.5; color: ${T.text}; }
.jt-page-lead { font-size: 15px; font-weight: 600; color: ${T.text}; line-height: 1.55; margin: 0 0 10px; }
.jt-list { margin: 0; padding-left: 18px; font-size: 13px; line-height: 1.7; color: ${T.subtext}; max-width: 68ch; }
.jt-list li { margin: 4px 0; }
.jt-list li::marker { color: ${T.muted}; }
.jt-trio { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
.jt-panel { padding: 16px 18px; border-radius: 10px; border: 1px solid ${T.border}; background: ${D ? "rgba(148,163,184,0.08)" : "rgba(226,232,240,0.45)"}; }
.jt-panel-t { font-size: 15px; font-weight: 600; letter-spacing: -.01em; color: ${T.text}; margin-bottom: 6px; }
.jt-panel p { margin: 0; font-size: 13px; line-height: 1.7; color: ${T.subtext}; }
.jt-table-wrap { overflow-x: auto; border: 1px solid ${T.border}; border-radius: 10px; background: ${T.card}; overscroll-behavior: contain; -webkit-overflow-scrolling: touch; }
.jt-table { width: 100%; border-collapse: separate; border-spacing: 0; font-size: 13px; min-width: 420px; }
.jt-table th { text-align: left; font-weight: 600; font-size: 11px; letter-spacing: .1em; text-transform: uppercase; color: ${T.muted}; padding: 11px 16px; border-bottom: 1px solid ${T.border}; background: ${T.tableHead}; }
.jt-table td { padding: 11px 16px; color: ${T.subtext}; border-bottom: 1px solid ${T.border}; }
.jt-table td:first-child { color: ${T.text}; font-weight: 600; white-space: nowrap; }
.jt-table td:last-child { font-family: 'IBM Plex Mono', monospace; font-size: 12px; }
.jt-table tbody tr:hover td { background: ${T.hover}; }
.jt-table tr:last-child td { border-bottom: none; }
.jt-note { margin-top: 14px; padding: 14px 16px; border-radius: 10px; border: 1px solid ${D ? "rgba(96,165,250,0.22)" : "rgba(37,99,235,0.22)"}; background: ${D ? "rgba(96,165,250,0.10)" : "rgba(37,99,235,0.06)"};
  font-size: 13px; line-height: 1.7; color: ${T.text}; }
.jt-gloss { margin: 0; border-top: 1px solid ${T.border}; }
.jt-gloss-row { display: grid; grid-template-columns: 180px minmax(0, 1fr); gap: 28px; padding: 14px 0; border-bottom: 1px solid ${T.border}; }
.jt-gloss-row:last-child { border-bottom: none; padding-bottom: 0; }
.jt-gloss dt { font-weight: 600; font-size: 13px; line-height: 1.65; color: ${T.text}; }
.jt-gloss dd { margin: 0; font-size: 13px; line-height: 1.7; color: ${T.subtext}; max-width: 68ch; }
.jt-faq { border-top: 1px solid ${T.border}; }
.jt-q { border-bottom: 1px solid ${T.border}; }
.jt-q:last-child { border-bottom: none; }
.jt-q summary { list-style: none; cursor: pointer; display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 15px 0; font-size: 15px; font-weight: 600; color: ${T.text}; }
.jt-q summary::-webkit-details-marker { display: none; }
.jt-q summary::after { content: '+'; font-size: 20px; font-weight: 300; color: ${T.muted}; flex-shrink: 0; }
.jt-q[open] summary::after { content: '\\2212'; color: ${T.accent}; }
.jt-q p { margin: 0 0 16px; font-size: 13px; line-height: 1.7; color: ${T.subtext}; max-width: 68ch; }
.jt-cta { padding: 22px 24px; border: 1px solid ${T.border}; border-radius: 10px; background: ${T.card};
  box-shadow: ${D ? "0 8px 20px rgba(0,0,0,0.28)" : "0 1px 2px rgba(15,23,42,0.03), 0 8px 20px rgba(15,23,42,0.04)"}; display: flex; align-items: center; justify-content: space-between; gap: 20px; flex-wrap: wrap; }
.jt-cta-t { font-size: 16px; font-weight: 600; color: ${T.text}; letter-spacing: -.01em; }
.jt-cta-d { font-size: 13px; color: ${T.subtext}; margin-top: 4px; }
@media (max-width: 1000px) {
  .jt { grid-template-columns: minmax(0, 1fr); }
  .jt-rail { display: none; }
}
@media (max-width: 720px) {
  .jt-hero { padding: 22px 18px 150px; }
  .jt-curve { width: 100%; right: 0; top: auto; bottom: 6px; height: 120px; opacity: .85; -webkit-mask-image: none; mask-image: none; }
  .jt-hero-sub { font-size: 13px; margin-bottom: 18px; }
  .jt-hero-actions .jt-btn { flex: 1; min-width: 0; }
  .jt-intro, .jt-sec { padding: 18px 16px; }
  .jt-intro h2 { font-size: 20px; }
  .jt-steps, .jt-trio { grid-template-columns: minmax(0, 1fr); }
  .jt-page, .jt-gloss-row { grid-template-columns: minmax(0, 1fr); gap: 6px; }
  .jt-cta { padding: 18px 16px; }
}
.tab-promo-shell { flex: 1; overflow-y: auto; padding: 20px 22px 34px; background: ${T.bg}; }
.tab-promo-shell-inner { width: 100%; max-width: 1400px; margin: 0 auto; }
@media (max-width: 1120px) { .tab-promo-shell { padding: 18px 16px 28px; } }
@media (max-width: 520px) { .tab-promo-shell { padding: 12px 10px 22px; } }
.journal-toolbar {
  display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;
  padding: 14px 16px; border-radius: 10px; border: 1px solid ${T.border};
  background: ${T.card};
}
@media (max-width: 1120px) {
  .journal-main { padding: 18px 16px 28px; }
  .journal-hero { grid-template-columns: 1fr; border-radius: 24px; padding: 20px 18px; }
}
@media (max-width: 768px) {
  .journal-main-inner { gap: 14px; }
  .journal-hero-title { font-size: 20px; letter-spacing: -.04em; margin: 12px 0 8px; }
  .journal-hero-subtitle { font-size: 12px; margin-bottom: 14px; }
  .journal-chip-row { display: none; }
  .journal-hero-aside { display: none; }
  .journal-hero-carousel-mobile { display: block; }
  .journal-toolbar { align-items: stretch; }
}
@media (max-width: 520px) {
  .journal-main { padding: 12px 10px 22px; }
  .journal-hero { padding: 16px 14px; border-radius: 20px; gap: 12px; }
  .journal-hero-title { font-size: 20px; }
  .journal-kicker { font-size: 11px; padding: 5px 9px; }
  .journal-hero { padding: 14px 12px; }
  .journal-hero-carousel-track { margin: 12px -12px 0; padding: 2px 12px; gap: 10px; scroll-padding: 0 12px; }
  .journal-hero-carousel-card { flex: 0 0 88%; scroll-snap-align: start; padding: 14px 14px 16px; border-radius: 14px; }
  .journal-hero-carousel-label { margin-bottom: 6px; }
  .journal-hero-carousel-sub { max-width: 100%; }
  .journal-hero-carousel-value { font-size: 20px; }
  .an-panel { padding: 14px 12px 14px !important; border-radius: 16px !important; }
  .journal-action-row { flex-wrap: wrap; }
  .journal-action-row > * { flex: 1; min-width: 0; justify-content: center; }
  .journal-btn-ghost { font-size: 12px; padding: 9px 12px; }
  .chart-grid { grid-template-columns: 1fr; }
  .chart-grid .chart-card[style*="span 2"] { grid-column: 1 !important; }
  .chart-card { padding: 16px; border-radius: 18px; }
}

.ann-outer { display:flex; flex-direction:column; height:100%; overflow:hidden; }
.ann-topbar { background:${T.surface}; border-bottom:1px solid ${T.border}; padding:0 20px; display:flex; align-items:center; height:46px; gap:12px; flex-shrink:0; overflow-x:auto; }
.ann-tab { padding:4px 12px; border-radius:6px; font-size:12px; font-weight:600; border:1px solid transparent; cursor:pointer; font-family:inherit; background:transparent; color:${T.subtext}; transition:.12s; white-space:nowrap; }
.ann-tab.active { background:${T.greenGlow}; border-color:${T.green}; color:${T.green}; }
.ann-tab:hover:not(.active) { color:${T.text}; }
.ann-body { display:flex; flex:1; overflow:hidden; min-height:0; }
.ann-list { width:340px; flex-shrink:0; border-right:1px solid ${T.border}; overflow-y:auto; background:${T.surface}; }
.ann-detail { flex:1; overflow-y:auto; padding:20px; background:${T.bg}; }
.ann-item { padding:12px 14px; border-bottom:1px solid ${T.border}; cursor:pointer; transition:background .08s; }
.ann-item:hover { background:${T.hover}; }
.ann-item.selected { background:${D ? "rgba(5,150,105,.08)" : "rgba(5,150,105,.05)"}; }
.ann-item-header { display:flex; align-items:center; gap:7px; margin-bottom:4px; }
.ann-item-sym { font-size:12px; font-weight:600; color:${T.text}; }
.ann-item-date { font-size:11px; color:${T.muted}; margin-left:auto; }
.ann-item-title { font-size:12px; color:${T.subtext}; line-height:1.4; }
.ann-tag { font-size:11px; font-weight:600; padding:1px 5px; border-radius:6px; flex-shrink:0; text-transform:uppercase; letter-spacing:.04em; }
.ann-tag.nse { background:${T.greenGlow}; color:${T.greenText}; }
.ann-tag.bse { background:rgba(5,150,105,.1); color:#059669; }
.ann-tag.scr { background:rgba(245,158,11,.1); color:${D ? "#fbbf24" : "#d97706"}; }
.ann-empty { padding:44px 20px; text-align:center; color:${T.subtext}; font-size:13px; }
.ann-lcard { background:${T.surface}; border:1px solid ${T.border}; border-radius:6px; padding:14px; }
.ann-lcard-sym { font-size:13px; font-weight:600; color:${T.greenText}; margin-bottom:2px; }
.ann-lcard-name { font-size:11px; color:${T.subtext}; margin-bottom:9px; }
.ann-llinks { display:flex; flex-direction:column; gap:5px; }
.ann-ext { display:flex; align-items:center; gap:7px; padding:7px 10px; border-radius:6px; border:1px solid ${T.border}; color:${T.subtext}; text-decoration:none; font-size:12px; transition:.1s; }
.ann-ext:hover { border-color:${T.green}; color:${T.text}; background:${T.hover}; }
.ann-ext-tag { font-size:11px; font-weight:600; padding:1px 4px; border-radius:6px; flex-shrink:0; }
.ann-ext-tag.nse { background:${T.greenGlow}; color:${T.greenText}; }
.ann-ext-tag.bse { background:rgba(5,150,105,.1); color:#059669; }
.ann-ext-tag.scr { background:rgba(245,158,11,.1); color:${D ? "#fbbf24" : "#d97706"}; }
.ann-ext .arr { margin-left:auto; opacity:.35; font-size:11px; }

 /* FINANCIALS MODULE */
.fin-outer { display:flex; flex-direction:column; flex:1 1 auto; min-height:0; height:100%; width:100%; overflow:hidden; background:${T.bg}; }
.fin-topbar { display:flex; align-items:center; gap:10px; padding:12px 20px; background:${T.surface}; border-bottom:1px solid ${T.border}; box-shadow:${T.shadowSm || "none"}; flex-shrink:0; flex-wrap:wrap; position:relative; z-index:10; }
.fin-search-bar { display:none; }
.fin-search-input { padding:9px 14px 9px 38px; background:${T.inputBg}; border:1px solid ${T.border}; border-radius:10px; color:${T.text}; font-size:13px; font-family:inherit; outline:none; transition:border-color .15s, box-shadow .15s, background .15s; letter-spacing:.04em; text-transform:uppercase; width:260px; font-weight:600; }
.fin-search-input::placeholder { text-transform:none; letter-spacing:0; font-size:13px; color:${T.muted}; font-weight:400; }
.fin-search-input:hover { border-color:${T.borderStrong}; }
.fin-search-input:focus { border-color:${T.accent || T.green}; box-shadow:0 0 0 3px ${T.accentFill || T.greenGlow}; background:${T.surface}; }
.fin-search-btn { padding:9px 20px; background:${T.accent || T.green}; color:#fff; border:1px solid transparent; border-radius:10px; font-size:12px; font-weight:600; cursor:pointer; font-family:inherit; transition:background .14s, transform .08s, box-shadow .14s; white-space:nowrap; flex-shrink:0; letter-spacing:.03em; box-shadow:${T.shadowSm || "none"}; }
.fin-search-btn:hover { background:${T.accentHover || T.accent || T.green}; box-shadow:${T.shadowMd || "none"}; }
.fin-search-btn:active { transform:translateY(1px); }
.fin-search-btn:disabled { opacity:.4; cursor:not-allowed; box-shadow:none; }
.fin-recent-label { font-size:11px; color:${T.muted}; font-weight:600; letter-spacing:.12em; text-transform:uppercase; flex-shrink:0; }
.fin-recent-chip { padding:4px 12px; background:${T.surface}; border:1px solid ${T.border}; border-radius:999px; color:${T.subtext}; font-size:11px; font-weight:600; cursor:pointer; font-family:inherit; transition:border-color .12s, color .12s, background .12s; letter-spacing:.02em; }
.fin-recent-chip:hover { border-color:${T.borderStrong}; color:${T.text}; background:${T.hover}; }
.fin-recent-chip.active { border-color:${T.accent || T.green}55; color:${T.accent || T.greenText}; background:${T.accentFill || T.greenGlow}; }
.fin-recent-clear { padding:3px 6px; background:transparent; border:none; color:${T.muted}; font-size:11px; cursor:pointer; font-family:inherit; transition:color .1s; }
.fin-recent-clear:hover { color:${T.text}; }
.fin-body { display:flex; flex:1; overflow:hidden; min-height:0; gap:0; }
.fin-sidebar { width:290px; min-width:290px; overflow-y:auto; border-right:1px solid ${T.border}; background:${T.surface}; flex-shrink:0; position:relative; }
.fin-sidebar { scrollbar-width:thin; scrollbar-color:${T.borderStrong} transparent; }
.fin-sidebar::-webkit-scrollbar { width:8px; }
.fin-sidebar::-webkit-scrollbar-thumb { background:${T.borderStrong}; border-radius:6px; border:2px solid ${T.surface}; background-clip:padding-box; }
.fin-sb-section { padding:16px 18px; border-bottom:1px solid ${T.borderSubtle || T.border}; }
.fin-sym-badge { font-size:11px; font-weight:600; color:${T.text}; letter-spacing:.08em; text-transform:uppercase; display:inline-block; font-family:inherit; }
.fin-co-name { font-size:13px; color:${T.text}; margin-top:7px; line-height:1.4; font-weight:500; }
.fin-price-big { font-family:'IBM Plex Mono',monospace; font-size:20px; font-weight:600; color:${T.text}; margin:8px 0 2px; font-variant-numeric:tabular-nums; letter-spacing:-.02em; }
.fin-kv-grid { display:flex; flex-direction:column; gap:0; }
.fin-kv { display:flex; justify-content:space-between; align-items:center; padding:7px 0; border-bottom:1px solid ${T.borderSubtle || T.border}; }
.fin-kv:last-child { border-bottom:none; }
.fin-kv-label { font-size:12px; color:${T.subtext}; }
.fin-kv-val { font-family:'IBM Plex Mono',monospace; font-size:12px; font-weight:600; color:${T.text}; text-align:right; font-variant-numeric:tabular-nums; }
.fin-tabs { display:none; } .fin-tab { display:none; }
.fin-content { flex:1; min-height:0; overflow-y:auto; overscroll-behavior:contain; background:transparent; min-width:0; display:flex; flex-direction:column; outline:none; scrollbar-width:thin; scrollbar-color:${T.borderStrong} transparent; }
.fin-content::-webkit-scrollbar { width:12px; }
.fin-content::-webkit-scrollbar-track { background:${T.tableHead}; border-left:1px solid ${T.border}; }
.fin-content::-webkit-scrollbar-thumb { background:${T.borderStrong}; border-radius:6px; border:3px solid ${T.tableHead}; background-clip:padding-box; min-height:48px; }
.fin-content::-webkit-scrollbar-thumb:hover { background:${T.muted}; background-clip:padding-box; }

/* Workspace nav: dark chrome rail, same language as the top navigation */
.fin-content-tabs { display:flex; gap:6px; padding:12px 22px; border-bottom:1px solid ${T.chromeBorder || T.border}; background:linear-gradient(180deg, ${T.chromeBgAlt || T.surface} 0%, ${T.chromeBg || T.surface} 100%); flex-shrink:0; overflow-x:auto; position:sticky; top:0; z-index:6; box-shadow:${T.shadowMd || "none"}; scroll-snap-type:x proximity; }
.fin-content-tabs::-webkit-scrollbar { display:none; }
.fin-content-tab { position:relative; display:flex; flex-direction:column; align-items:flex-start; gap:3px; min-width:150px; padding:10px 14px 11px; border:1px solid transparent; border-radius:10px; background:transparent; color:${T.chromeTextMuted || T.subtext}; font-size:13px; font-weight:500; cursor:pointer; font-family:inherit; white-space:nowrap; text-align:left; transition:color .15s, border-color .15s, background .15s; scroll-snap-align:start; }
.fin-content-tab:hover:not(.active) { color:${T.chromeText || T.text}; background:${T.chromeHover || T.hover}; }
.fin-content-tab:focus-visible { outline:2px solid ${T.navAccent || T.green}; outline-offset:2px; }
.fin-content-tab.active { box-shadow:0 0 0 1px ${T.chromeActiveBorder || T.green}33, 0 8px 22px rgba(0,0,0,.28); color:${T.chromeActiveText || T.text}; border-color:${T.chromeActiveBorder || T.green + "55"}; background:${T.chromeActiveBg || T.greenGlow}; }
.fin-content-tab.active::after { content:""; position:absolute; left:14px; right:14px; bottom:-1px; height:2px; border-radius:2px; background:${T.navAccent || T.green}; }
.fin-content-tab-kicker { font-size:11px; font-weight:600; letter-spacing:.16em; text-transform:uppercase; color:inherit; opacity:.7; }
.fin-content-tab.active .fin-content-tab-kicker { color:${T.navAccent || T.green}; opacity:1; }
.fin-content-tab-label { font-size:13px; font-weight:600; line-height:1.15; color:inherit; letter-spacing:-.005em; }
.fin-content-tab-meta { display:none; }
.fin-content-body > * { flex-shrink:0; }
.fin-content-body { padding:22px 22px 32px; flex:1 0 auto; display:flex; flex-direction:column; gap:16px; background:${T.bg}; width:100%; max-width:1500px; margin:0 auto; box-sizing:border-box; }

/* Hero */
.fin-tab-hero { position:relative; display:flex; align-items:center; justify-content:space-between; gap:18px; padding:26px 28px 26px 30px; border:1px solid ${T.border}; border-radius:18px; background:radial-gradient(120% 140% at 100% 0%, ${T.greenGlow} 0%, transparent 46%), linear-gradient(135deg, ${T.card} 0%, ${T.tableHead} 100%); box-shadow:${T.shadowLg || T.shadow}; overflow:hidden; }
.fin-tab-hero::after { content:""; position:absolute; left:30px; right:28px; bottom:0; height:1px; background:linear-gradient(90deg, ${T.gold || T.green}66 0%, transparent 60%); }
.fin-tab-hero::before { content:""; position:absolute; left:0; top:0; bottom:0; width:4px; background:linear-gradient(180deg, ${T.green} 0%, ${T.gold || T.green} 100%); }
.fin-tab-hero-copy { min-width:0; display:flex; flex-direction:column; gap:6px; }
.fin-tab-hero-kicker { display:inline-flex; align-items:center; gap:8px; font-size:11px; font-weight:600; letter-spacing:.16em; text-transform:uppercase; color:${T.greenText}; }
.fin-tab-hero-kicker::before { content:""; width:6px; height:6px; border-radius:50%; background:${T.green}; box-shadow:0 0 0 3px ${T.greenGlow}; }
.fin-tab-hero-title { font-size:28px; font-weight:600; line-height:1.05; letter-spacing:-.035em; color:${T.text}; }
.fin-tab-hero-subtitle { font-size:13px; line-height:1.55; color:${T.subtext}; max-width:760px; }
.fin-tab-hero-chips { display:flex; flex-wrap:wrap; gap:8px; justify-content:flex-end; align-content:flex-start; }
.fin-tab-chip { display:inline-flex; align-items:center; padding:6px 12px; border-radius:999px; border:1px solid ${T.border}; background:${T.cardAlt || T.surface}; color:${T.subtext}; font-size:11px; font-weight:600; letter-spacing:.04em; white-space:nowrap; }
.fin-tab-chip.primary { border-color:${T.green}44; background:${T.greenGlow}; color:${T.greenText}; }
.fin-company-header { display:none; }

/* Premium table headers: dark chrome band, same language as the top nav */
.fin-content-body table thead th { background:linear-gradient(180deg, ${T.chromeBgAlt || T.tableHead} 0%, ${T.chromeBg || T.tableHead} 100%) !important; color:${T.chromeTextMuted || T.muted} !important; font-size:11px !important; font-weight:600 !important; letter-spacing:.14em !important; text-transform:uppercase; padding-top:13px !important; padding-bottom:13px !important; border-bottom:2px solid ${T.green} !important; font-family:'IBM Plex Sans',sans-serif; }
.fin-content-body table thead th:first-child { color:${T.chromeText || T.text} !important; }
.fin-content-body table thead th.ttm-col { color:${T.navAccent || T.green} !important; border-left:1px solid ${T.chromeBorder || T.border} !important; }
.fin-content-body table thead tr:first-child th:first-child { border-top-left-radius:0; }
/* Section / group rows (INCOME STATEMENT, ASSETS, OPERATING...) */
.fin-content-body table tbody td[colspan] { background:linear-gradient(90deg, ${T.greenGlow} 0%, ${T.tableHead} 38%) !important; color:${T.greenText} !important; font-size:11px !important; font-weight:600 !important; letter-spacing:.16em !important; padding-top:11px !important; padding-bottom:9px !important; box-shadow:inset 3px 0 0 ${T.green}; border-top:1px solid ${T.border} !important; border-bottom:1px solid ${T.border} !important; }
/* Sections and tables */
.fin-section { background:${T.card}; border:1px solid ${T.border}; border-radius:10px; margin-bottom:0; overflow:hidden; width:100%; box-shadow:${T.shadowMd || T.shadow}; }
.fin-section-title { padding:14px 20px; font-size:11px; font-weight:600; text-transform:uppercase; letter-spacing:.16em; color:${T.greenText}; border-bottom:1px solid ${T.border}; background:${T.tableHead}; }
.fin-table-wrap { overflow-x:auto; position:relative; background:${T.card}; }
.fin-table { width:100%; border-collapse:separate; border-spacing:0; font-size:13px; min-width:720px; font-family:'IBM Plex Mono',monospace; }
.fin-table thead tr { background:${T.tableHead}; }
.fin-table th { padding:12px 14px; text-align:right; font-size:11px; font-weight:600; text-transform:uppercase; letter-spacing:.12em; color:${T.muted}; white-space:nowrap; font-variant-numeric:tabular-nums; font-family:'IBM Plex Sans',sans-serif; position:sticky; top:0; z-index:1; background:${T.tableHead}; border-bottom:1px solid ${T.border}; }
.fin-table th:first-child { text-align:left; padding-left:20px; min-width:220px; }
.fin-table th:last-child { padding-right:20px; }
.fin-table td { padding:11px 14px; text-align:right; border-bottom:1px solid ${T.borderSubtle || T.border}; color:${T.text}; font-size:13px; white-space:nowrap; transition:background .12s; font-variant-numeric:tabular-nums; background:transparent; }
.fin-table td:first-child { text-align:left; padding-left:20px; color:${T.text}; font-family:'IBM Plex Sans',sans-serif; }
.fin-table td:last-child { padding-right:20px; }
.fin-table tr:last-child td { border-bottom:none; }
.fin-table tbody tr:hover td { background:${T.hover}; }
.fin-table .bold td { font-weight:600; color:${T.text}; background:${T.tableAlt || T.tableHead}; border-top:1px solid ${T.border}; }
.fin-table tbody .bold:hover td { background:${T.hover}; }
.fin-table .subrow td:first-child { padding-left:36px; color:${T.subtext}; font-size:12px; }
.fin-table .subrow td { color:${T.subtext}; }
.fin-table .pos { color:${T.pos}; font-weight:600; }
.fin-table .neg { color:${T.neg}; font-weight:600; }
.fin-table th.ttm-col { color:${T.greenText}; background:${T.tableHead}; border-left:1px solid ${T.border}; font-weight:600; }
.fin-table td.ttm-col { color:${T.greenText}; font-weight:600; background:${T.greenGlow}; border-left:1px solid ${T.border}; }
.fin-subtabs { display:inline-flex; gap:4px; padding:4px; margin-bottom:4px; overflow-x:auto; scroll-snap-type:x proximity; background:${T.mutedFill || T.tableHead}; border:1px solid ${T.border}; border-radius:10px; align-self:flex-start; max-width:100%; }
.fin-subtabs::-webkit-scrollbar { display:none; }
.fin-subtab { padding:8px 16px; border:1px solid transparent; border-radius:10px; background:transparent; color:${T.subtext}; font-size:12px; font-weight:600; letter-spacing:.02em; cursor:pointer; white-space:nowrap; transition:all .15s; font-family:inherit; scroll-snap-align:start; }
.fin-subtab:hover { color:${T.text}; }
.fin-subtab.active { color:${T.text}; border-color:${T.border}; background:${T.card}; box-shadow:${T.shadowSm || "none"}; }
.fin-chart-wrap { padding:16px 20px; }
.fin-bar-chart { display:flex; align-items:flex-end; gap:5px; height:190px; padding:0 0 6px; }
.fin-bar-grp { display:flex; flex-direction:column; align-items:center; flex:1; gap:5px; }
.fin-bar { border-radius:6px 4px 0 0; transition:opacity .12s; cursor:default; min-width:14px; width:100%; }
.fin-bar:hover { opacity:.75; }
.fin-bar-label { font-size:11px; color:${T.muted}; text-align:center; white-space:nowrap; letter-spacing:-.01em; }
.fin-legend { display:flex; gap:14px; margin-bottom:10px; flex-wrap:wrap; }
.fin-leg-item { display:flex; align-items:center; gap:5px; font-size:12px; color:${T.subtext}; }
.fin-leg-dot { width:8px; height:8px; border-radius:2px; flex-shrink:0; }

/* Empty / loading / error */
.fin-empty { text-align:center; padding:56px 20px; color:${T.subtext}; font-size:13px; }
.fin-empty-card { margin:40px auto 0; max-width:520px; padding:40px 32px; text-align:center; border:1px dashed ${T.borderStrong}; border-radius:10px; background:${T.card}; box-shadow:${T.shadowMd || T.shadow}; }
.fin-empty-icon { width:56px; height:56px; margin:0 auto 18px; border-radius:10px; display:flex; align-items:center; justify-content:center; background:${T.accentFill || T.greenGlow}; color:${T.accent || T.greenText}; }
.fin-error { background:${T.redGlow}; border:1px solid ${T.red}44; border-radius:10px; padding:12px 16px; font-size:13px; color:${T.redText}; margin-bottom:12px; }
.fin-loading { display:flex; flex-direction:column; align-items:center; justify-content:center; padding:64px 20px; gap:12px; color:${T.subtext}; font-size:13px; }
.fin-spinner { width:26px; height:26px; border:2px solid ${T.border}; border-top-color:${T.green}; border-radius:50%; animation:finspin .6s linear infinite; }
.fin-chart-svg { width:100%; overflow:visible; }
.fin-ytv-wrap { display:none; }
.fin-ytv-iframe { width:100%; height:100%; border:none; }
.fin-sugg { position:absolute; top:calc(100% + 6px); left:0; z-index:20; background:${T.surface}; border:1px solid ${T.border}; border-radius:10px; width:100%; min-width:280px; max-width:360px; box-shadow:${T.shadowLg || T.shadow}; overflow:hidden; animation:suggFadeIn .1s ease; }
@keyframes suggFadeIn { from { opacity:0; transform:translateY(-4px); } to { opacity:1; transform:translateY(0); } }
.fin-sugg-header { padding:7px 14px 6px; font-size:11px; font-weight:600; letter-spacing:.12em; text-transform:uppercase; color:${T.muted}; border-bottom:1px solid ${T.border}; background:${T.tableHead}; }
.fin-sugg-item { padding:10px 14px; cursor:pointer; display:flex; justify-content:space-between; align-items:center; gap:10px; border-bottom:1px solid ${T.borderSubtle || T.border}; transition:background .07s; }
.fin-sugg-item:last-child { border-bottom:none; }
.fin-sugg-item:hover, .fin-sugg-item.active { background:${T.hover}; }
.fin-sugg-item.active .fin-sugg-sym { color:${T.greenText}; }
.fin-sugg-left { display:flex; flex-direction:column; gap:2px; min-width:0; }
.fin-sugg-sym { font-size:13px; font-weight:600; color:${T.text}; letter-spacing:.03em; white-space:nowrap; }
.fin-sugg-name { font-size:11px; color:${T.subtext}; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width:200px; text-transform:capitalize; }
.fin-sugg-right { display:flex; align-items:center; gap:6px; flex-shrink:0; }
.fin-sugg-badge { font-size:11px; font-weight:600; padding:2px 6px; border-radius:6px; letter-spacing:.05em; flex-shrink:0; }
.fin-sugg-badge-nse { background:${T.greenGlow}; color:${T.greenText}; border:1px solid ${T.green}33; }
.fin-sugg-badge-bse { background:rgba(33,150,243,0.10); color:#1976d2; border:1px solid rgba(33,150,243,0.2); }
.fin-sugg-footer { padding:9px 14px; cursor:pointer; display:flex; align-items:center; gap:7px; color:${T.subtext}; font-size:12px; border-top:1px solid ${T.border}; background:${T.tableHead}; transition:background .07s; }
.fin-sugg-footer:hover { background:${T.hover}; color:${T.text}; }
@media (prefers-reduced-motion: reduce) { .fin-content-tab, .fin-search-btn, .fin-subtab { transition:none; } }
@media (max-width:1100px) {
    .fin-sidebar { width:250px; min-width:250px; }
    .fin-content-body { padding:18px; }
    .fin-tab-hero { flex-direction:column; align-items:flex-start; }
    .fin-tab-hero-chips { justify-content:flex-start; }
}
@media (max-width:900px) {
    .fin-topbar { padding:12px 14px; gap:10px; }
    .fin-body { flex-direction:column; }
    .fin-content { order:1; }
    .fin-sidebar { order:2; width:100%; min-width:0; max-height:none; border-right:none; border-top:1px solid ${T.border}; }
    .fin-content-tabs { padding:8px 12px; gap:6px; }
    .fin-content-tab { min-width:130px; padding:9px 12px 10px; }
    .fin-content-body { padding:14px 12px 22px; gap:14px; }
    .fin-tab-hero { padding:18px 18px 18px 20px; }
    .fin-tab-hero-title { font-size:20px; }
}
@media (max-width:640px) {
    .fin-topbar { align-items:stretch; }
    .fin-search-input { width:100%; }
    .fin-search-btn { width:100%; justify-content:center; }
    .fin-sb-section { padding:12px 14px; }
    .fin-content-tabs { padding:8px 10px; }
    .fin-content-tab { min-width:min(44vw, 150px); }
    .fin-content-tab-label { font-size:12px; }
    .fin-tab-hero { padding:16px 14px 16px 18px; border-radius:10px; }
    .fin-tab-hero-kicker { font-size:11px; }
    .fin-tab-hero-title { font-size:20px; }
    .fin-tab-hero-subtitle { font-size:12px; }
    .fin-tab-chip { padding:5px 10px; font-size:11px; }
    .fin-section { border-radius:10px; }
    .fin-table { min-width:560px; font-size:12px; }
    .fin-table th { padding:10px 10px; font-size:11px; }
    .fin-table td { padding:10px 10px; font-size:12px; }
    .fin-table th:first-child { min-width:168px; padding-left:14px; }
    .fin-table td:first-child { padding-left:14px; }
    .fin-table .subrow td:first-child { padding-left:26px; }
}

   /* OVERVIEW TAB */
.fin-overview-wrap { padding:20px 22px; display:flex; flex-direction:column; gap:20px; overflow-y:auto; height:100%; box-sizing:border-box; }
.fin-ov-header { background:${T.surface}; border:1px solid ${T.border}; border-radius:10px; padding:20px 22px; display:flex; align-items:flex-start; justify-content:space-between; gap:16px; flex-wrap:wrap; box-shadow:0 1px 4px ${T.shadow}; }
.fin-ov-header-left { display:flex; flex-direction:column; gap:6px; min-width:0; }
.fin-ov-company-name { font-size:20px; font-weight:600; color:${T.text}; line-height:1.25; text-transform:capitalize; letter-spacing:-.02em; }
.fin-ov-sector { font-size:12px; color:${T.subtext}; }
.fin-ov-badges { display:flex; align-items:center; gap:8px; flex-wrap:wrap; margin-top:2px; }
.fin-ov-nse-badge { display:inline-flex; align-items:center; border:1px solid ${T.green}55; border-radius:6px; overflow:hidden; font-size:11px; }
.fin-ov-nse-badge .exch-label { padding:3px 7px; background:${T.greenGlow}; color:${T.greenText}; font-weight:600; font-size:11px; letter-spacing:.06em; text-transform:uppercase; }
.fin-ov-nse-badge .exch-code { padding:3px 8px; color:${T.text}; font-weight:600; font-variant-numeric:tabular-nums; letter-spacing:.03em; }
.fin-ov-bse-badge { display:inline-flex; align-items:center; border:1px solid rgba(33,150,243,0.35); border-radius:6px; overflow:hidden; font-size:11px; }
.fin-ov-bse-badge .exch-label { padding:3px 7px; background:rgba(33,150,243,0.12); color:#2196f3; font-weight:600; font-size:11px; letter-spacing:.06em; text-transform:uppercase; }
.fin-ov-bse-badge .exch-code { padding:3px 8px; color:${T.text}; font-weight:600; font-variant-numeric:tabular-nums; letter-spacing:.03em; }
.fin-ov-stmt-badge { font-size:11px; padding:3px 10px; border-radius:20px; background:${T.pill}; color:${T.subtext}; font-weight:600; letter-spacing:.04em; }
.fin-ov-grid { display:grid; grid-template-columns:repeat(3,1fr); gap:16px; align-items:start; }
.fin-ov-card { background:${T.surface}; border:1px solid ${T.border}; border-radius:10px; padding:18px 20px; box-shadow:0 1px 4px ${T.shadow}; transition:box-shadow .15s, border-color .15s; }
.fin-ov-card:hover { box-shadow:0 4px 16px ${T.shadow}; border-color:${T.borderStrong}; }
.fin-ov-card-title { font-size:11px; font-weight:600; text-transform:uppercase; letter-spacing:.1em; color:${T.muted}; margin-bottom:14px; }
.fin-ov-price-main { font-size:28px; font-weight:600; color:${T.text}; letter-spacing:-.03em; line-height:1; margin-bottom:10px; font-variant-numeric:tabular-nums; }
.fin-ov-price-change { display:inline-flex; align-items:center; gap:5px; padding:5px 10px; border-radius:6px; font-size:13px; font-weight:600; font-variant-numeric:tabular-nums; }
.fin-ov-price-change.pos { background:${T.posFill}; color:${T.posText}; border:1px solid ${T.posMid}33; }
.fin-ov-price-change.neg { background:${T.negFill}; color:${T.negText}; border:1px solid ${T.negMid}33; }
.fin-ov-price-sub { font-size:11px; color:${T.muted}; margin-top:10px; }
.fin-ov-sparkline { margin-top:12px; opacity:.85; }
.fin-ov-metrics-grid { display:grid; grid-template-columns:1fr 1fr; gap:0; }
.fin-ov-metric { padding:8px 0; border-bottom:1px solid ${T.borderSubtle}; }
.fin-ov-metrics-grid .fin-ov-metric:nth-last-child(-n+2) { border-bottom:none; }
.fin-ov-metric:nth-child(odd)  { padding-right:12px; }
.fin-ov-metric:nth-child(even) { padding-left:12px; border-left:1px solid ${T.borderSubtle}; }
.fin-ov-metric-label { font-size:11px; color:${T.muted}; margin-bottom:3px; font-weight:600; text-transform:uppercase; letter-spacing:.05em; }
.fin-ov-metric-val { font-size:13px; font-weight:600; color:${T.text}; font-variant-numeric:tabular-nums; }
.fin-ov-metric-val.pos { color:${T.posText}; }
.fin-ov-metric-val.neg { color:${T.negText}; }
.fin-ov-info-row { display:flex; flex-direction:column; gap:12px; }
.fin-ov-info-item { display:flex; flex-direction:column; gap:3px; }
.fin-ov-info-label { font-size:11px; color:${T.muted}; font-weight:600; text-transform:uppercase; letter-spacing:.07em; }
.fin-ov-info-val { font-size:13px; color:${T.text}; font-weight:500; }
.fin-ov-website-link { display:flex; align-items:center; gap:9px; padding:9px 12px; border:1px solid ${T.border}; border-radius:6px; text-decoration:none; background:${T.bg}; transition:all .13s; margin-top:4px; }
.fin-ov-website-link:hover { border-color:${T.green}88; background:${T.greenGlow}; text-decoration:none; }
.fin-ov-website-icon { width:28px; height:28px; border-radius:6px; background:${T.greenGlow}; border:1px solid ${T.green}33; display:flex; align-items:center; justify-content:center; flex-shrink:0; }
.fin-ov-website-text { flex:1; min-width:0; }
.fin-ov-website-domain { font-size:12px; font-weight:600; color:${T.greenText}; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.fin-ov-website-sub { font-size:11px; color:${T.muted}; margin-top:1px; }
.fin-ov-links { display:flex; flex-direction:column; gap:7px; }
.fin-ov-ext-link { display:flex; align-items:center; justify-content:space-between; padding:9px 11px; border:1px solid ${T.border}; border-radius:6px; color:${T.subtext}; text-decoration:none; font-size:12px; font-weight:500; background:${T.bg}; transition:all .12s; }
.fin-ov-ext-link:hover { border-color:${T.green}88; color:${T.greenText}; background:${T.greenGlow}; text-decoration:none; }
@media (max-width:1100px) { .fin-ov-grid { grid-template-columns:repeat(2,1fr); } }
@media (max-width:680px) { .fin-ov-grid { grid-template-columns:1fr; } .fin-overview-wrap { padding:14px 12px; gap:14px; } .fin-ov-header { padding:14px 16px; border-radius:10px; } .fin-ov-card { padding:14px 16px; border-radius:10px; } .fin-ov-price-main { font-size:20px; } }

.stats-row { display:grid; grid-template-columns:repeat(4,1fr); gap:12px; margin-bottom:16px; }
.stats-row-2 { display:grid; grid-template-columns:repeat(4,1fr); gap:12px; margin-bottom:20px; }
.stats-row,
.stats-row-2 { grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); align-items: stretch; }
.stats-row .stat-card.hero,
.stats-row-2 .stat-card.hero { grid-column: span 2; }
@media (max-width: 640px) {
  .stats-row .stat-card.hero,
  .stats-row-2 .stat-card.hero { grid-column: span 1; }
}
.table-wrap {
  background:${D ? "linear-gradient(180deg, rgba(255,255,255,.03), rgba(255,255,255,.02))" : "linear-gradient(180deg, rgba(255,255,255,.98), rgba(248,250,252,.94))"};
  border:1px solid ${D ? "rgba(255,255,255,.08)" : "rgba(15,23,42,.08)"}; border-radius:24px; overflow:auto;
  box-shadow:${D ? "0 18px 40px rgba(2,6,23,.18)" : "0 16px 34px rgba(15,23,42,.05)"};
}
table { width:100%; border-collapse:collapse; }
thead th { background:${T.tableHead}; padding:9px 13px; font-size:11px; font-weight:600; text-transform:uppercase; letter-spacing:.07em; color:${T.muted}; text-align:left; white-space:nowrap; position:sticky; top:0; border-bottom:1px solid ${T.border}; }
tbody tr { border-top:1px solid ${T.border}; transition:background .08s; }
tbody tr:hover { background:${T.hover}; }
td { padding:9px 13px; font-size:13px; white-space:nowrap; color:${T.text}; }
.td-mono { font-family:'IBM Plex Mono',monospace; font-variant-numeric:tabular-nums; }
.pnl-pos { color:${T.pos}; font-weight:600; }
.pnl-neg { color:${T.neg}; font-weight:600; }
.badge { display:inline-flex; align-items:center; padding:2px 8px; border-radius:6px; font-size:11px; font-weight:600; }
.badge-win  { background:${D ? "rgba(52,211,153,.1)" : "rgba(16,185,129,.08)"}; color:${T.pos}; }
.badge-loss { background:${T.redGlow}; color:${T.neg}; }
.badge-open { background:rgba(245,158,11,.1); color:${D ? "#fbbf24" : "#d97706"}; }
.action-btn { background:none; border:none; cursor:pointer; padding:6px 8px; border-radius:6px; font-size:16px; transition:all .15s; color:${T.subtext}; }
.action-btn:hover { background:${T.pill}; color:${T.text}; transform: scale(1.1); }
.btn-add {
  display:flex; align-items:center; gap:6px; padding:10px 18px; background:${D ? "#2563eb" : "#1e3a63"};
  color:#fff; border:none; border-radius:999px; cursor:pointer; font-size:12px; font-weight:600; font-family:inherit;
  transition:opacity .15s, transform .15s, box-shadow .15s; box-shadow:0 12px 26px rgba(30,58,99,.24);
}
.btn-add:hover { opacity:.94; transform: translateY(-1px); box-shadow:0 16px 30px rgba(30,58,99,.28); }
.chart-grid { display:grid; grid-template-columns:repeat(auto-fit, minmax(300px, 1fr)); gap:14px; margin-bottom:20px; grid-auto-flow: dense; }
.chart-grid .chart-card[style*="span 2"] { grid-column: span 2; }
.chart-grid .chart-card { min-width: 0; }
.chart-card {
  background:${T.card};
  border:1px solid ${T.border}; border-radius:10px; padding:16px;
  box-shadow:${D ? "0 8px 20px rgba(0,0,0,0.28)" : "0 1px 2px rgba(15,23,42,0.03), 0 8px 20px rgba(15,23,42,0.04)"};
}
.chart-title { font-size:12px; font-weight:600; color:${T.muted}; margin-bottom:14px; text-transform:uppercase; letter-spacing:.11em; font-family:'IBM Plex Sans', -apple-system, sans-serif; }
/* ── Journal dashboard (scoped) ── */
.jd-scope .journal-hero { padding: 26px 28px; gap: 28px; }
.jd-scope .journal-hero-title { margin: 0 0 6px; font-size: clamp(26px,3vw,34px); }
.jd-scope .journal-hero-subtitle { font-size: 13px; margin-bottom: 22px; }
.jd-scope .journal-chip-row { gap: 0; flex-wrap: nowrap; }
.jd-scope .journal-chip { background: transparent; border: 0; border-left: 1px solid ${T.border}; border-radius: 0; padding: 2px 22px; }
.jd-scope .journal-chip:first-child { border-left: 0; padding-left: 0; }
.jd-scope .journal-chip-label { text-transform: none; letter-spacing: 0; font-weight: 500; font-size: 12px; color: ${T.subtext}; }
.jd-scope .journal-chip-value { font-size: 20px; font-weight: 600; letter-spacing: -.03em; font-variant-numeric: tabular-nums; }
.jd-scope .journal-hero-aside { background: ${D ? "rgba(52,211,153,0.07)" : "rgba(13,122,95,0.05)"}; border-color: ${D ? "rgba(52,211,153,0.22)" : "rgba(13,122,95,0.18)"}; border-radius: 10px; padding: 20px 22px; }
.jd-scope .journal-hero-aside .journal-chip-label { text-transform: none; letter-spacing: 0; font-size: 12px; font-weight: 500; }
.jd-scope .chart-title { text-transform: none; letter-spacing: 0; font-size: 13px; font-weight: 600; color: ${T.text}; }
.jd-scope .chart-card { border-radius: 10px; padding: 18px 20px; }
.jd-ledger { display: grid; grid-template-columns: minmax(250px,.8fr) 2.2fr; background: ${T.card}; border: 1px solid ${T.border}; border-radius: 10px; overflow: hidden; margin-bottom: 16px; box-shadow: ${D ? "0 8px 20px rgba(0,0,0,0.28)" : "0 1px 2px rgba(15,23,42,0.03), 0 8px 20px rgba(15,23,42,0.04)"}; }
.jd-lead { padding: 24px 26px; border-right: 1px solid ${T.border}; background: ${D ? "rgba(52,211,153,0.06)" : "rgba(13,122,95,0.045)"}; display: flex; flex-direction: column; justify-content: space-between; gap: 22px; }
.jd-lead-label { font-size: 13px; font-weight: 600; color: ${T.subtext}; }
.jd-lead-value { font-family: 'IBM Plex Mono', monospace; font-size: clamp(30px,3.2vw,40px); font-weight: 600; letter-spacing: -.045em; line-height: 1; margin-top: 10px; font-variant-numeric: tabular-nums; }
.jd-split { display: flex; flex-direction: column; gap: 6px; font-size: 12px; color: ${T.subtext}; }
.jd-split b { font-family: 'IBM Plex Mono', monospace; font-weight: 600; color: ${T.text}; float: right; }
.jd-split > div { display: flex; justify-content: space-between; gap: 16px; border-top: 1px solid ${T.border}; padding-top: 6px; }
.jd-grid { display: grid; grid-template-columns: repeat(4, 1fr); margin: 0; }
.jd-m { padding: 16px 20px; border-right: 1px solid ${T.border}; border-bottom: 1px solid ${T.border}; min-width: 0; }
.jd-m:nth-child(4n) { border-right: 0; }
.jd-m:nth-last-child(-n+4) { border-bottom: 0; }
.jd-m dt { font-size: 12px; font-weight: 500; color: ${T.subtext}; margin: 0 0 6px; }
.jd-m dd { margin: 0; font-family: 'IBM Plex Mono', monospace; font-size: 20px; font-weight: 600; letter-spacing: -.02em; color: ${T.text}; font-variant-numeric: tabular-nums; }
.jd-m dd.pos { color: ${T.pos}; } .jd-m dd.neg { color: ${T.neg}; }
.jd-m small { display: block; margin-top: 4px; font-size: 11px; color: ${T.muted}; }
.jd-chart-meta { display: flex; gap: 14px; font-size: 12px; color: ${T.subtext}; margin: -8px 0 12px; }
.jd-chart-meta b { font-family: 'IBM Plex Mono', monospace; font-weight: 600; color: ${T.text}; }
@media (max-width: 960px) {
  .jd-ledger { grid-template-columns: 1fr; }
  .jd-lead { border-right: 0; border-bottom: 1px solid ${T.border}; }
  .jd-grid { grid-template-columns: repeat(2, 1fr); }
  .jd-m:nth-child(n) { border-right: 1px solid ${T.border}; border-bottom: 1px solid ${T.border}; }
  .jd-m:nth-child(2n) { border-right: 0; }
  .jd-m:nth-last-child(-n+2) { border-bottom: 0; }
}

.pf-strip { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 1px; background: ${T.border}; }
.pf-cell { background: ${T.card}; padding: 18px 22px; min-width: 0; }
.pf-val { font-size: 20px; font-weight: 600; letter-spacing: -.02em; white-space: nowrap; }
.pf-table th { text-transform: none !important; letter-spacing: 0 !important; font-size: 12px !important; font-weight: 600 !important; }
.pf-table td { font-size: 13px; }
.pf-table tfoot td { font-size: 12px !important; }
@media (max-width: 640px) {
  .pf-strip { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .pf-cell { padding: 14px 14px; }
  .pf-val { font-size: 16px; }
  .pf-cell:last-child:nth-child(odd) { grid-column: 1 / -1; }
}

.form-row { display:grid; grid-template-columns:1fr 1fr; gap:10px; margin-bottom:12px; }
.form-divider { font-size:11px; text-transform:uppercase; letter-spacing:.07em; color:${T.muted}; margin:16px 0 10px; font-weight:600; display:flex; align-items:center; gap:8px; }
.form-divider::after { content:''; flex:1; height:1px; background:${T.border}; }
.modal-actions { display:flex; gap:8px; margin-top:20px; }
.btn-secondary { flex:1; padding:9px; background:transparent; border:1px solid ${T.border}; border-radius:6px; color:${T.subtext}; cursor:pointer; font-size:13px; font-family:inherit; transition:.15s; }
.btn-secondary:hover { border-color:${T.muted}; color:${T.text}; }
.btn-save { flex:1; padding:9px; background:${D ? "#2563eb" : "#1e3a63"}; color:#fff; border:none; border-radius:6px; cursor:pointer; font-size:13px; font-weight:600; font-family:inherit; transition:opacity .15s; box-shadow:0 3px 8px rgba(30,58,99,.25); }
.btn-save:hover { opacity:.9; }
.cg-wrap { overflow-x:auto; -webkit-overflow-scrolling:touch; border-radius:10px; }
.cg-table { width:100%; border-collapse:collapse; font-size:13px; min-width:620px; font-family:'IBM Plex Mono',monospace; }
@media (max-width:640px) {
  .cg-table { font-size:11px; min-width:520px; }
  .cg-year { font-size:11px; padding:7px 10px; }
  .cg-cell { padding:7px 8px; font-size:11px; }
  .cg-header-sub td { padding:5px 8px; font-size:11px; }
  .cg-title-row td { padding:6px 0; font-size:12px; }
}
.cg-title-row td { background:${T.green}; color:#fff; text-align:center; font-weight:600; font-size:13px; letter-spacing:.03em; padding:7px 0; }
.cg-header-group td { background:${T.greenGlow}; color:${T.greenText}; text-align:center; font-weight:600; font-size:11px; text-transform:uppercase; letter-spacing:.07em; padding:6px 12px; border-bottom:1px solid ${T.green}44; }
.cg-header-sub td { background:${T.tableHead}; color:${T.muted}; text-align:right; font-weight:600; font-size:11px; text-transform:uppercase; letter-spacing:.07em; padding:6px 12px; border-bottom:1px solid ${T.border}; }
.cg-header-sub td:first-child { text-align:left; }
.cg-row { border-bottom:1px solid ${T.border}; transition:background .08s; }
.cg-row:hover { background:${T.hover}; }
.cg-row.total-row { background:${T.greenGlow}; font-weight:600; }
.cg-row.future-row { opacity:.4; }
.cg-year { font-size:12px; padding:8px 12px; color:${T.text}; white-space:nowrap; background:${T.tableHead}; border-right:1px solid ${T.border}; font-weight:600; }
.cg-cell { padding:8px 12px; text-align:right; white-space:nowrap; color:${T.text}; font-size:13px; }
.cg-cell.pos { color:${T.pos}; font-weight:600; }
.cg-cell.neg { color:${T.neg}; font-weight:600; }
.cg-empty { text-align:center; padding:36px; color:${T.subtext}; font-size:13px; }
.csv-preview-wrap { overflow-x:auto; max-height:200px; overflow-y:auto; border:1px solid ${T.border}; border-radius:6px; }
.csv-preview-table { width:100%; border-collapse:collapse; }
.csv-preview-table th { background:${T.tableHead}; padding:6px 10px; color:${T.muted}; text-align:left; font-size:11px; text-transform:uppercase; letter-spacing:.06em; white-space:nowrap; position:sticky; top:0; border-bottom:1px solid ${T.border}; font-family:'IBM Plex Sans',sans-serif; }
.csv-preview-table td { padding:6px 10px; border-top:1px solid ${T.border}; font-size:12px; white-space:nowrap; color:${T.text}; }
.import-progress { height:3px; background:${T.border}; border-radius:2px; overflow:hidden; margin-top:12px; }
.import-progress-bar { height:100%; background:linear-gradient(90deg,#059669,#047857); border-radius:2px; transition:width .3s; }
.col-map-row { display:flex; align-items:center; gap:10px; margin-bottom:8px; }
.col-map-label { font-size:12px; color:${T.subtext}; width:130px; flex-shrink:0; }
.col-map-req { font-size:11px; color:${T.red}; }
.col-map-select { flex:1; padding:7px 10px; background:${D ? "rgba(255,255,255,.04)" : T.inputBg}; border:1px solid ${T.border}; border-radius:6px; color:${T.text}; font-size:13px; font-family:inherit; outline:none; transition:border-color .15s; }
.col-map-select:focus { border-color:${T.green}; }
.import-result { padding:10px 14px; border-radius:6px; font-size:13px; margin-top:12px; }
.import-result.success { background:${D ? "rgba(52,211,153,.08)" : "rgba(16,185,129,.06)"}; border:1px solid ${D ? "rgba(52,211,153,.25)" : "rgba(16,185,129,.2)"}; color:${T.pos}; }
.import-result.error { background:${T.redGlow}; border:1px solid ${T.red}44; color:${T.redText}; }
.port-grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(250px,1fr)); gap:12px; margin-bottom:20px; }
.port-card { background:${T.card}; border:1px solid ${T.border}; border-radius:10px; padding:14px 16px; transition:border-color .12s, box-shadow .12s; }
.port-card:hover { border-color:${T.subtext}; box-shadow:0 2px 8px ${T.shadow}; }
.port-sym { font-size:13px; font-weight:600; color:${T.text}; }
.port-name { font-size:12px; color:${T.subtext}; margin-bottom:9px; }
.port-row { display:flex; justify-content:space-between; align-items:center; margin-bottom:4px; }
.port-label { font-size:12px; color:${T.muted}; }
.port-val { font-size:13px; font-weight:500; color:${T.text}; font-family:'IBM Plex Mono',monospace; }
.page-header { margin-bottom:20px; }
.page-title { font-family:'IBM Plex Sans', -apple-system, sans-serif; font-size:20px; font-weight:600; color:${T.text}; letter-spacing:-.03em; margin-bottom:3px; }
.page-sub { color:${T.subtext}; font-size:13px; margin-top:3px; }
.stat-value.green { color:${T.pos}; }
.stat-value.red   { color:${T.neg}; }
.module-shell { flex:1; overflow-y:auto; background:${T.bg}; display:flex; flex-direction:column; }
.module-topbar { background:${T.surface}; border-bottom:1px solid ${T.border}; padding:0 24px; display:flex; align-items:center; height:46px; gap:12px; flex-shrink:0; }
.module-topbar-title { font-size:13px; font-weight:600; color:${T.text}; }
.module-topbar-sub { font-size:12px; color:${T.subtext}; }

:root {
  --bg-primary: #0f172a;
  --bg-secondary: #111827;
  --bg-card: #1f2937;
  --text-primary: #f9fafb;
  --text-secondary: #9ca3af;
  --accent-green: #22c55e;
  --accent-red: #ef4444;
  --accent-blue: #3b82f6;
  --border-color: #374151;
}

.dashboard-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 16px;
}

.text-green { color: #22c55e; }
.text-red   { color: #ef4444; }
.text-yellow { color: #f59e0b; }

.badge-green {
  display: inline-flex; align-items: center;
  background: rgba(34,197,94,0.15); color: #22c55e;
  padding: 3px 8px; border-radius: 6px;
  font-size: 11px; font-weight: 600; letter-spacing: .03em;
}
.badge-red {
  display: inline-flex; align-items: center;
  background: rgba(239,68,68,0.15); color: #ef4444;
  padding: 3px 8px; border-radius: 6px;
  font-size: 11px; font-weight: 600; letter-spacing: .03em;
}
.badge-yellow {
  display: inline-flex; align-items: center;
  background: rgba(245,158,11,0.15); color: #f59e0b;
  padding: 3px 8px; border-radius: 6px;
  font-size: 11px; font-weight: 600; letter-spacing: .03em;
}
.badge-blue {
  display: inline-flex; align-items: center;
  background: rgba(59,130,246,0.15); color: #3b82f6;
  padding: 3px 8px; border-radius: 6px;
  font-size: 11px; font-weight: 600; letter-spacing: .03em;
}

.btn-secondary {
  background: #3b82f6; padding: 8px 16px;
  border-radius: 6px; border: none; color: #fff;
  font-size: 13px; font-weight: 600; cursor: pointer;
  font-family: inherit; transition: background .15s;
}
.btn-secondary:hover { background: #2563eb; }

.table { width: 100%; border-collapse: collapse; }
.table th {
  font-weight: 600; text-align: left; padding: 10px;
  border-bottom: 1px solid var(--border-color);
  font-size: 11px; text-transform: uppercase; letter-spacing: .06em;
  color: ${T.muted};
}
.table td {
  padding: 10px; border-bottom: 1px solid #1f2937;
  font-size: 13px; color: ${T.text};
}
.table tr:hover td { background: ${T.hover}; }

/* ═══ Journal — premium layer (applies to every Journal tab) ═══ */
.journal-layout { width: 100%; }
.journal-main { padding: 26px 28px 56px; -webkit-font-smoothing: antialiased; }
.journal-main-inner { max-width: 1440px; gap: 16px; }
.journal-main-inner > * { width: 100%; min-width: 0; }
.journal-main-inner > div:not(.journal-layout) { display: flex; flex-direction: column; gap: 16px; }
.journal-main-inner > div > * { margin-top: 0 !important; margin-bottom: 0 !important; }
.journal-main .demo-banner { align-self: flex-start; margin: 0 !important; border-radius: 8px; padding: 6px 11px; }

/* header */
.jh { display: flex; flex-direction: column; gap: 16px; font-family: 'IBM Plex Sans', -apple-system, sans-serif; }
.jh-top { display: flex; align-items: flex-end; justify-content: space-between; gap: 20px; flex-wrap: wrap; }
.jh-copy { min-width: 0; flex: 1 1 420px; }
.jh-eyebrow { font: 600 10.5px/1 'IBM Plex Mono', monospace; letter-spacing: .16em; text-transform: uppercase; color: ${T.accent}; }
.jh-title { font-size: 30px; font-weight: 600; letter-spacing: -.035em; line-height: 1.1; margin: 10px 0 0; color: ${T.text}; }
.jh-sub { font-size: 13.5px; line-height: 1.6; color: ${T.subtext}; margin: 8px 0 0; max-width: 640px; }
.jh-actions { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin: 0 !important; }
.jh-kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 12px; }
.jh-kpis.jh-mob { display: none; }
.jh-kpi { min-width: 0; display: flex; flex-direction: column; padding: 14px 16px; border-radius: 14px; border: 1px solid ${T.border}; background: ${T.card};
  box-shadow: ${D ? "0 1px 0 rgba(255,255,255,.03), 0 14px 30px rgba(0,0,0,.24)" : "0 1px 0 rgba(18,22,31,.02), 0 12px 28px rgba(18,22,31,.05)"}; }
.jh-kpi-l { font-size: 12px; font-weight: 600; color: ${T.subtext}; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.jh-kpi-v { font: 600 22px/1.1 'IBM Plex Mono', monospace; letter-spacing: -.035em; margin-top: 9px; font-variant-numeric: tabular-nums; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.jh-kpi-s { font-size: 12px; color: ${T.muted}; margin-top: 7px; line-height: 1.45; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.jh-kpi.featured { position: relative; overflow: hidden; border-color: color-mix(in srgb, var(--jh-tone) 32%, ${T.border}); background: color-mix(in srgb, var(--jh-tone) ${D ? 9 : 5}%, ${T.card}); }
.jh-kpi.featured::before { content: ""; position: absolute; left: 0; top: 0; right: 0; height: 3px; background: var(--jh-tone); opacity: .85; }

/* buttons */
.journal-main .btn-add, .journal-main .journal-btn-ghost { height: 36px; padding: 0 14px; border-radius: 10px; font-size: 12.5px; font-weight: 600; display: inline-flex; align-items: center; gap: 7px; transform: none; }
.journal-main .btn-add { background: ${T.accent}; color: ${D ? "#0b1120" : "#fff"}; box-shadow: 0 10px 22px -12px ${T.accent}; }
.journal-main .btn-add:hover { opacity: .92; transform: none; }
.journal-main .journal-btn-ghost { background: ${T.card}; color: ${T.text}; border: 1px solid ${T.border}; }
.journal-main .journal-btn-ghost:hover { border-color: ${D ? "rgba(148,163,184,.4)" : "rgba(18,22,31,.24)"}; transform: none; }
.journal-main .journal-pill-filter { height: 30px; padding: 0 12px; border-radius: 8px; font-size: 12px; font-weight: 600; }

/* toolbar */
.journal-main .journal-toolbar { padding: 8px; border-radius: 14px; gap: 10px; justify-content: flex-start;
  box-shadow: ${D ? "0 1px 0 rgba(255,255,255,.03), 0 14px 30px rgba(0,0,0,.24)" : "0 1px 0 rgba(18,22,31,.02), 0 12px 28px rgba(18,22,31,.05)"}; }
.jt-search { display: flex; align-items: center; height: 36px; flex: 0 1 280px; min-width: 0; border-radius: 10px; border: 1px solid ${T.border}; background: ${D ? "rgba(255,255,255,.035)" : "#fafaf8"}; color: ${T.muted}; padding: 0 10px; gap: 8px; }
.jt-search:focus-within { border-color: ${T.accent}; box-shadow: 0 0 0 3px ${D ? "rgba(122,162,247,.2)" : "rgba(30,58,99,.1)"}; background: ${T.card}; }
.jt-search input { flex: 1; min-width: 0; height: 100%; border: none; outline: none; background: transparent; color: ${T.text}; font: inherit; font-size: 13.5px; }
.jt-search button { border: none; background: transparent; color: ${T.muted}; cursor: pointer; padding: 4px; display: flex; }
.jt-seg { display: inline-flex; padding: 3px; gap: 2px; border-radius: 10px; border: 1px solid ${T.border}; background: ${D ? "rgba(255,255,255,.035)" : "#fafaf8"}; overflow-x: auto; max-width: 100%; }
.jt-seg button { height: 28px; padding: 0 11px; border: none; border-radius: 7px; background: transparent; color: ${T.subtext}; font: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer; white-space: nowrap; display: inline-flex; align-items: center; gap: 7px; }
.jt-seg button span { font: 600 10.5px 'IBM Plex Mono', monospace; color: ${T.muted}; }
.jt-seg button:hover { color: ${T.text}; }
.jt-seg button.on { background: ${T.card}; color: ${T.text}; box-shadow: 0 1px 2px rgba(0,0,0,.08), 0 0 0 1px ${T.border}; }
.jt-count { margin-left: auto; font: 500 11.5px 'IBM Plex Mono', monospace; color: ${T.muted}; padding-right: 6px; white-space: nowrap; }

/* tables (journal-wide) */
.journal-main .table-wrap { border-radius: 14px; background: ${T.card}; border: 1px solid ${T.border};
  box-shadow: ${D ? "0 1px 0 rgba(255,255,255,.03), 0 14px 30px rgba(0,0,0,.24)" : "0 1px 0 rgba(18,22,31,.02), 0 12px 28px rgba(18,22,31,.05)"}; }
.journal-main .table-wrap thead th { font: 600 10.5px/1 'IBM Plex Mono', monospace; letter-spacing: .08em; padding: 11px 12px; background: ${D ? "#0d1828" : "#fafaf8"}; z-index: 1; }
.journal-main .table-wrap td { padding: 10px 12px; font-size: 13px; border-top: 1px solid ${D ? "rgba(255,255,255,.06)" : "rgba(18,22,31,.07)"}; }
.journal-main .table-wrap tbody tr { border-top: none; }
.journal-main .table-wrap tbody tr:hover td { background: ${T.hover}; }
.journal-main .badge { height: 22px; padding: 0 9px; border-radius: 999px; font-size: 11px; letter-spacing: .02em; }
.jt-table th.r, .jt-table td.r { text-align: right; }
.jt-table th.l { text-align: left; }
.jt-table th { cursor: pointer; user-select: none; }
.jt-table th.on { color: ${T.text}; }
.jt-table td.jt-tk { font-weight: 600; letter-spacing: -.005em; }
.jt-table .jt-muted, .jt-cards .jt-muted { color: ${T.muted}; }
.jt-table tbody tr td:first-child { box-shadow: inset 3px 0 0 transparent; }
.jt-table tbody tr.s-win td:first-child { box-shadow: inset 3px 0 0 ${T.pos}; }
.jt-table tbody tr.s-loss td:first-child { box-shadow: inset 3px 0 0 ${T.neg}; }
.jt-table tbody tr.s-open td:first-child { box-shadow: inset 3px 0 0 ${D ? "#fbbf24" : "#d97706"}; }
.jt-table tfoot td { padding: 12px; font-size: 13px; font-weight: 600; border-top: 1px solid ${T.border}; background: ${D ? "#0d1828" : "#fafaf8"}; position: sticky; bottom: 0; }
.jt-foot-l { font: 600 11px 'IBM Plex Mono', monospace !important; letter-spacing: .08em; text-transform: uppercase; color: ${T.subtext}; }
.jt-acts { display: inline-flex; gap: 4px; }
.jt-ib { width: 28px; height: 28px; border-radius: 8px; border: 1px solid transparent; background: transparent; color: ${T.muted}; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; transition: all .12s; }
.jt-ib:hover { border-color: ${T.border}; background: ${T.card}; color: ${T.text}; }
.jt-ib.danger:hover { color: ${T.neg}; border-color: ${D ? "rgba(251,113,133,.35)" : "rgba(176,39,62,.3)"}; }
.jt-table { max-height: calc(100vh - 220px); }

/* trade cards (phones) */
.jt-cards { display: flex; flex-direction: column; gap: 10px; }
.jt-card { border-radius: 14px; border: 1px solid ${T.border}; background: ${T.card}; padding: 13px 14px 10px; border-left: 3px solid ${T.border}; }
.jt-card.s-win { border-left-color: ${T.pos}; } .jt-card.s-loss { border-left-color: ${T.neg}; } .jt-card.s-open { border-left-color: ${D ? "#fbbf24" : "#d97706"}; }
.jt-card-top { display: flex; justify-content: space-between; gap: 10px; }
.jt-card-t { font-size: 15px; font-weight: 600; letter-spacing: -.01em; }
.jt-card-d { font: 500 11.5px 'IBM Plex Mono', monospace; color: ${T.muted}; margin-top: 3px; }
.jt-card-pnl { font: 600 16px 'IBM Plex Mono', monospace; letter-spacing: -.02em; }
.jt-card-r { font: 600 11.5px 'IBM Plex Mono', monospace; margin-top: 2px; }
.jt-card-g { display: grid; grid-template-columns: repeat(4, minmax(0,1fr)); gap: 6px; margin-top: 11px; padding-top: 10px; border-top: 1px solid ${D ? "rgba(255,255,255,.06)" : "rgba(18,22,31,.07)"}; }
.jt-card-g span { display: block; font-size: 10.5px; color: ${T.muted}; }
.jt-card-g b { display: block; font: 600 12px 'IBM Plex Mono', monospace; margin-top: 3px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.jt-card-f { display: flex; align-items: center; justify-content: space-between; margin-top: 10px; }

/* cards used across tabs */
.journal-main .chart-grid { margin-bottom: 0; gap: 14px; }
.journal-main .chart-card, .journal-main .stat-card, .journal-main .jd-ledger, .journal-main .an-panel { border-radius: 14px !important; }
.journal-main .chart-card { padding: 16px 18px; }
.journal-main .chart-title { text-transform: none; letter-spacing: -.01em; font-size: 14px; font-weight: 600; color: ${T.text}; margin-bottom: 12px; }
.journal-main .jd-ledger { margin-bottom: 0; }
.journal-main .empty { border-radius: 14px; padding: 56px 24px; }
.journal-main .cg-wrap { border-radius: 14px; }

@media (max-width: 1120px) {
  .journal-main { padding: 20px 18px 40px; }
}
@media (max-width: 768px) {
  .journal-main { padding: 16px 12px 36px; }
  .journal-main-inner, .journal-main-inner > div:not(.journal-layout) { gap: 12px; }
  .jh { gap: 12px; }
  .jh-top { gap: 12px; }
  .jh-title { font-size: 23px; margin-top: 8px; }
  .jh-sub { font-size: 13px; }
  .jh-actions { width: 100%; }
  .jh-actions > * { flex: 1 1 0; justify-content: center; min-width: 0; padding: 0 8px !important; }
  .jh-kpis, .jh-kpis.jh-mob { display: flex; overflow-x: auto; scroll-snap-type: x mandatory; gap: 10px; margin: 0 -12px; padding: 2px 12px 6px; scroll-padding-inline: 12px; scrollbar-width: none; }
  .jh-kpis::-webkit-scrollbar { display: none; }
  .jh-kpis.jh-desk { display: none; }
  .jh-kpi { flex: 0 0 68%; scroll-snap-align: start; padding: 12px 14px; }
  .jh-kpi-v { font-size: 20px; }
  .journal-main .journal-toolbar { padding: 6px; gap: 6px; }
  .jt-search { flex: 1 1 100%; }
  .jt-seg { width: 100%; }
  .jt-seg button { flex: 1; justify-content: center; padding: 0 6px; }
  .jt-count { display: none; }
}

/* ══ Premium top header (v2) — overrides the earlier nav rules ══ */
.top-nav {
  background:
    radial-gradient(1200px 120px at 12% -60px, rgba(56,211,159,0.10), transparent 60%),
    radial-gradient(900px 140px at 88% -80px, rgba(99,160,255,0.10), transparent 60%),
    linear-gradient(180deg, #051833 0%, #020f24 100%);
  border-bottom: 1px solid rgba(130,170,240,0.10);
  box-shadow: 0 1px 0 rgba(255,255,255,0.03) inset, 0 8px 24px rgba(2,8,23,0.22);
}
.top-nav::after {
  content: ""; position: absolute; left: 0; right: 0; bottom: -1px; height: 1px; pointer-events: none;
  background: linear-gradient(90deg, transparent 0%, rgba(56,211,159,0.38) 22%, rgba(99,160,255,0.30) 62%, transparent 100%);
}
.top-nav-logo { gap: 11px; }
.top-nav-logo-mark { width: 30px; height: 30px; border-radius: 8px; overflow: hidden; box-shadow: 0 0 0 1px rgba(255,255,255,0.08), 0 4px 14px rgba(56,211,159,0.18); }
.top-nav-logo-text { font-size: 14px; letter-spacing: .2em; }
.top-nav-logo-text .logo-trade { font-weight: 500; color: #dbe6f7; }
.top-nav-logo-text .logo-edge { font-weight: 700; color: #34d399; text-shadow: 0 0 18px rgba(52,211,153,0.35); }

/* Search: flat glass field, "/" hint when empty, Go only once you type */
.top-nav-panel {
  height: 38px; max-width: 440px; padding: 0 5px 0 13px; gap: 9px;
  border-radius: 10px;
  background: rgba(255,255,255,0.045);
  border: 1px solid rgba(150,180,240,0.16);
  box-shadow: 0 1px 0 rgba(255,255,255,0.04) inset;
}
.top-nav-panel:hover { border-color: rgba(150,180,240,0.26); background: rgba(255,255,255,0.06); }
.top-nav-panel:focus-within {
  background: rgba(255,255,255,0.07);
  border-color: rgba(56,211,159,0.55);
  box-shadow: 0 0 0 3px rgba(56,211,159,0.14);
}
.top-nav-search-icon { width: 15px; height: 15px; color: rgba(180,200,235,0.55); }
.top-nav-search-input { font-size: 13px; letter-spacing: .01em; color: #f1f6ff; }
.top-nav-search-input::placeholder { color: rgba(180,200,235,0.48); }
.top-nav-search-action {
  height: 28px; padding: 0 10px; border-radius: 7px; gap: 4px;
  border: 0; background: #22c55e; color: #03170d;
  font-size: 12px; font-weight: 700; letter-spacing: .02em; text-transform: none;
  box-shadow: 0 4px 12px rgba(34,197,94,0.25);
}
.top-nav-search-action:hover { background: #34d399; color: #03170d; border: 0; box-shadow: 0 4px 14px rgba(52,211,153,0.35); }
.top-nav-search-input:placeholder-shown ~ .top-nav-search-action { display: none; }
.top-nav-search-kbd {
  display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0;
  min-width: 22px; height: 22px; padding: 0 6px; margin-right: 3px; border-radius: 6px;
  font: 600 11px 'IBM Plex Mono', monospace; color: rgba(190,210,240,0.7);
  background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.10); border-bottom-width: 2px;
}
.top-nav-search-input:not(:placeholder-shown) ~ .top-nav-search-kbd,
.top-nav-panel:focus-within .top-nav-search-kbd { display: none; }
.top-nav-search-sugg { border-radius: 14px; top: calc(100% + 8px); }

/* Tabs: quiet by default, a soft lit plate + crisp underline when active */
.top-nav-item { font-weight: 500; color: rgba(200,215,240,0.74); letter-spacing: 0; }
.top-nav-item::before { inset: 12px 2px; border-radius: 9px; }
.top-nav-item:hover::before { background: rgba(255,255,255,0.055); }
.top-nav-item.open::before { background: rgba(255,255,255,0.075); }
.top-nav-item.active { font-weight: 600; color: #ffffff; }
.top-nav-item.active::before { background: rgba(255,255,255,0.07); box-shadow: inset 0 0 0 1px rgba(255,255,255,0.06); }
.top-nav-item::after {
  left: calc(var(--nav-pad, 14px) + 4px); right: calc(var(--nav-pad, 14px) + 4px);
  background: #34d399; box-shadow: 0 0 10px rgba(52,211,153,0.45);
}
.top-nav-item-icon { opacity: .7; }
.top-nav-item.active .top-nav-item-icon { color: #34d399; }
.top-nav-sep { height: 16px; margin: 0 6px; background: rgba(160,190,240,0.14); }

/* Dropdowns */
.top-nav-dropdown {
  background: linear-gradient(180deg, #10223f 0%, #0b1a31 100%);
  border: 1px solid rgba(130,170,240,0.16); border-radius: 14px; padding: 8px;
  box-shadow: 0 24px 56px rgba(2,8,23,0.55), 0 0 0 1px rgba(255,255,255,0.03) inset;
}
.top-nav-dropdown-item { padding: 10px 12px; }

/* Account chip: always styled for the dark bar */
.top-nav-user-chip {
  gap: 6px; padding: 3px 8px 3px 3px; border-radius: 999px;
  background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.10);
  color: rgba(210,225,250,0.85);
}
.top-nav-user-chip:hover { background: rgba(255,255,255,0.09); border-color: rgba(255,255,255,0.16); transform: none; }
.top-nav-user-chip.open { background: rgba(255,255,255,0.11); border-color: rgba(52,211,153,0.45); }
.top-nav-user-avatar {
  width: 30px; height: 30px; font-size: 12px; font-weight: 700;
  background: linear-gradient(135deg, #34d399, #059669);
  box-shadow: 0 0 0 2px #051833, 0 0 0 3px rgba(52,211,153,0.35);
}
@media (min-width: 1024px) {
  .top-nav-brand { padding-right: 18px; border-right: 1px solid rgba(160,190,240,0.12); height: 28px; }
}
@media (max-width: 768px) {
  .top-nav { background: linear-gradient(180deg, #051833 0%, #020f24 100%); }
  .top-nav-panel { height: 40px; border-radius: 12px; background: rgba(255,255,255,0.05); border: 1px solid rgba(150,180,240,0.18); box-shadow: none; }
  .top-nav-logo-text { font-size: 13px; letter-spacing: .08em; }
  .top-nav-search-kbd { display: none; }
  .top-nav-search-action { height: 30px; padding: 0 11px; border: 0; background: #22c55e; color: #03170d; font-size: 12px; }
  .top-nav-mobile-menu-btn { width: 40px; height: 40px; border-radius: 10px; background: rgba(255,255,255,0.05); border: 1px solid rgba(150,180,240,0.18); box-shadow: none; }
  .top-nav-user-avatar { border-radius: 50%; background: linear-gradient(135deg, #34d399, #059669); }
}

/* Theme switch in the header (desktop; the mobile drawer has its own) */
.top-nav .theme-toggle-btn {
  width: 36px; height: 36px; border-radius: 10px; padding: 0;
  background: rgba(255,255,255,0.05); border: 1px solid rgba(150,180,240,0.16);
  color: rgba(210,225,250,0.85);
  transition: background .15s, border-color .15s, color .15s, transform .15s;
}
.top-nav .theme-toggle-btn:hover { background: rgba(255,255,255,0.09); border-color: rgba(150,180,240,0.3); color: #ffffff; }
.top-nav .theme-toggle-btn:active { transform: scale(.94); }
.top-nav .theme-toggle-btn:focus-visible { outline: none; box-shadow: 0 0 0 3px rgba(56,211,159,0.3); }
.top-nav .theme-toggle-btn svg { display: block; }
@media (max-width: 768px) { .top-nav .theme-toggle-btn { display: none; } }
`;
}



function parseCSV(text) {
    const lines = text.trim().split(/\r?\n/);
    if (lines.length < 2) return { headers: [], rows: [] };
    const delim = lines[0].includes(";") ? ";" : ",";
    const headers = lines[0].split(delim).map(h => h.replace(/^"|"$/g, "").trim());
    const rows = lines.slice(1).map(line => {
        const cols = line.split(delim).map(c => c.replace(/^"|"$/g, "").trim());
        const obj = {}; headers.forEach((h, i) => { obj[h] = cols[i] || ""; }); return obj;
    }).filter(r => Object.values(r).some(v => v !== ""));
    return { headers, rows };
}
function autoDetect(headers) {
    const find = (...keys) => headers.find(h => keys.some(k => h.toLowerCase().replace(/[^a-z0-9]/g, "").includes(k))) || "";
    return {
        ticker: find("ticker", "symbol", "stock", "scrip", "name"),
        entry_date: find("entrydate", "buydate", "purchasedate", "entry", "date"),
        buy_qty: find("buyqty", "purchaseqty", "qty", "quantity", "shares"),
        buy_price: find("buyprice", "purchaseprice", "avgbuy", "price", "rate"),
        exit_date: find("exitdate", "selldate", "closedate", "exit"),
        sell_qty: find("sellqty", "exitqty", "soldqty"),
        sell_price: find("sellprice", "exitprice", "avgsell", "sp"),
    };
}
function parseDate(val) {
    if (!val) return null;
    const c = val.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(c)) return c;
    const dmy = c.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
    if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
    const d = new Date(c); if (!isNaN(d)) return d.toISOString().slice(0, 10);
    return null;
}
function downloadTemplate() {
    const rows = [
        ["Ticker", "Entry Date", "Buy Qty", "Buy Price", "Exit Date", "Sell Qty", "Sell Price"],
        ["TATAMOTORS", "13/03/2018", "60", "353.42", "16/03/2018", "60", "346.00"],
        ["RELIANCE", "14/03/2018", "25", "2450.00", "", "", ""],
        ["INFY", "15/03/2018", "100", "1380.00", "20/03/2018", "100", "1420.00"],
        ["HDFCBANK", "01/04/2018", "50", "1890.00", "10/04/2018", "50", "1950.50"],
    ];
    const csv = rows.map(r => r.join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = "tradevault_template.csv"; a.click();
    URL.revokeObjectURL(url);
}

function Sparkline({ data, series, T }) {
    const [hover, setHover] = useState(null); // { x, y, value, index }
    const svgRef = useRef(null);

    // `series` = pre-computed rows from the cumulative_pnl table: [{ date, value }, ...],
    // already running-summed server-side and sorted by trade_date. When present, plot it
    // directly. Otherwise fall back to the old behavior: cumulative-sum a raw per-trade
    // pnl array client-side (used for demo mode / while the table hasn't loaded yet).
    const usingServerSeries = Array.isArray(series) && series.length >= 2;
    const cum = usingServerSeries
        ? series.map(p => Number(p.value))
        : (data || []).reduce((acc, v, i) => { acc.push((acc[i - 1] || 0) + v); return acc; }, []);
    const dates = usingServerSeries ? series.map(p => p.date) : null;

    if (cum.length < 2) return <div className="spark-wrap"><div className="empty" style={{ padding: 16 }}>Not enough data</div></div>;
    const min = Math.min(...cum), max = Math.max(...cum), range = max - min || 1;
    const W = 400, H = 110;
    const pts = cum.map((v, i) => [(i / (cum.length - 1)) * W, H - ((v - min) / range) * (H - 10) - 5]);
    const path = pts.map((p, i) => `${i === 0 ? "M" : "L"} ${p[0]} ${p[1]}`).join(" ");
    const area = `${path} L ${pts[pts.length - 1][0]} ${H} L 0 ${H} Z`;
    const color = cum[cum.length - 1] >= 0 ? T.green : T.red;

    const handleMouseMove = (e) => {
        const svg = svgRef.current;
        if (!svg) return;
        const rect = svg.getBoundingClientRect();
        const relX = (e.clientX - rect.left) / rect.width; // 0..1
        const idx = Math.round(relX * (cum.length - 1));
        const clampedIdx = Math.max(0, Math.min(cum.length - 1, idx));
        const pt = pts[clampedIdx];
        // Convert SVG coords back to screen coords
        const screenX = (pt[0] / W) * rect.width + rect.left;
        const screenY = (pt[1] / H) * rect.height + rect.top;
        setHover({ screenX, screenY, svgX: pt[0], svgY: pt[1], value: cum[clampedIdx], date: dates ? dates[clampedIdx] : null, index: clampedIdx });
    };

    const handleMouseLeave = () => setHover(null);

    const tooltipVal = hover ? hover.value : null;
    const tooltipColor = tooltipVal !== null ? (tooltipVal >= 0 ? T.green : T.red) : color;

    return (
        <div className="spark-wrap" style={{ position: "relative" }}>
            <svg
                ref={svgRef}
                viewBox={`0 0 ${W} ${H}`}
                preserveAspectRatio="none"
                style={{ width: "100%", height: "100%", display: "block", cursor: "crosshair" }}
                onMouseMove={handleMouseMove}
                onMouseLeave={handleMouseLeave}
            >
                <defs>
                    <linearGradient id="sg" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={color} stopOpacity="0.3" />
                        <stop offset="100%" stopColor={color} stopOpacity="0" />
                    </linearGradient>
                </defs>
                <path d={area} fill="url(#sg)" />
                <path d={path} fill="none" stroke={color} strokeWidth="2" />
                {hover && (
                    <>
                        {/* Vertical crosshair line */}
                        <line
                            x1={hover.svgX} y1={0} x2={hover.svgX} y2={H}
                            stroke={tooltipColor} strokeWidth="1" strokeDasharray="3 3" opacity="0.6"
                        />
                        {/* Dot on the line */}
                        <circle
                            cx={hover.svgX} cy={hover.svgY} r="4"
                            fill={tooltipColor} stroke="white" strokeWidth="1.5"
                        />
                    </>
                )}
            </svg>
            {/* Floating tooltip rendered in div so it's not distorted by preserveAspectRatio="none" */}
            {hover && (() => {
                const svg = svgRef.current;
                if (!svg) return null;
                const rect = svg.getBoundingClientRect();
                const wrapRect = svg.parentElement.getBoundingClientRect();
                const relX = (hover.svgX / W) * rect.width;
                const relY = (hover.svgY / H) * rect.height;
                const tipW = 124, tipH = 36;
                let left = relX - tipW / 2;
                if (left < 0) left = 0;
                if (left + tipW > rect.width) left = rect.width - tipW;
                let top = relY - tipH - 10;
                if (top < 0) top = relY + 14;
                const tipLabel = hover.date
                    ? new Date(hover.date + "T00:00:00").toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })
                    : "Cumulative P&L";
                return (
                    <div style={{
                        position: "absolute",
                        left, top,
                        background: T.card,
                        border: `1px solid ${tooltipColor}55`,
                        borderRadius: 6,
                        padding: "5px 10px",
                        pointerEvents: "none",
                        boxShadow: `0 4px 14px ${T.shadow}`,
                        minWidth: tipW,
                        textAlign: "center",
                        zIndex: 10,
                    }}>
                        <div style={{ fontSize: 11, color: T.muted, fontWeight: 600, letterSpacing: ".05em", textTransform: "uppercase", marginBottom: 1 }}>{tipLabel}</div>
                        <div style={{ fontSize: 13, fontWeight: 600, fontFamily: "'IBM Plex Mono', monospace", color: tooltipColor }}>
                            {hover.value >= 0 ? "+" : ""}{Math.abs(hover.value).toLocaleString("en-IN", { maximumFractionDigits: 0 })}
                        </div>
                    </div>
                );
            })()}
        </div>
    );
}
function Donut({ win, loss, T }) {
    const total = win + loss, pct = total ? Math.round((win / total) * 100) : 0;
    const r = 40, cx = 50, cy = 50, circ = 2 * Math.PI * r, winDash = (pct / 100) * circ;
    return (
        <div className="donut-wrap">
            <div className="donut">
                <svg viewBox="0 0 100 100" width="100" height="100">
                    <circle cx={cx} cy={cy} r={r} fill="none" stroke={T.border} strokeWidth="12" />
                    <circle cx={cx} cy={cy} r={r} fill="none" stroke={T.green} strokeWidth="12" strokeDasharray={`${winDash} ${circ}`} strokeLinecap="round" />
                    <circle cx={cx} cy={cy} r={r} fill="none" stroke={T.red} strokeWidth="12" strokeDasharray={`${circ - winDash} ${circ}`} strokeDashoffset={-winDash} strokeLinecap="round" />
                </svg>
                <div className="donut-center"><div className="donut-pct">{pct}%</div><div className="donut-lbl">Win Rate</div></div>
            </div>
            <div className="donut-legend">
                <div className="legend-item"><div className="legend-dot" style={{ background: T.green }} /><span>{win} Wins</span></div>
                <div className="legend-item"><div className="legend-dot" style={{ background: T.red }} /><span>{loss} Losses</span></div>
            </div>
        </div>
    );
}
//  CSV IMPORT MODAL 
function CSVImportModal({ onClose, onImport, T }) {
    const [step, setStep] = useState("upload");
    const [csvData, setCsvData] = useState(null);
    const [mapping, setMapping] = useState({});
    const [preview, setPreview] = useState([]);
    const [errors, setErrors] = useState([]);
    const [progress, setProgress] = useState(0);
    const [result, setResult] = useState(null);
    const [drag, setDrag] = useState(false);

    const handleFile = (file) => {
        if (!file || !file.name.endsWith(".csv")) { alert("Please upload a .csv file"); return; }
        const reader = new FileReader();
        reader.onload = e => {
            const parsed = parseCSV(e.target.result);
            if (!parsed.headers.length) { alert("Could not parse CSV"); return; }
            setCsvData(parsed); setMapping(autoDetect(parsed.headers)); setStep("map");
        };
        reader.readAsText(file);
    };

    const buildPreview = () => {
        const rows = [], errs = [];
        csvData.rows.forEach((row, i) => {
            const ticker = (row[mapping.ticker] || "").toUpperCase().trim();
            const entry_date = parseDate(row[mapping.entry_date]);
            const buy_qty = parseFloat(row[mapping.buy_qty]);
            const buy_price = parseFloat(row[mapping.buy_price]);
            const exit_date = parseDate(row[mapping.exit_date]);
            const sell_qty = mapping.sell_qty ? parseFloat(row[mapping.sell_qty]) : null;
            const sell_price = mapping.sell_price ? parseFloat(row[mapping.sell_price]) : null;
            if (!ticker) { errs.push(`Row ${i + 2}: Missing ticker`); return; }
            if (!entry_date) { errs.push(`Row ${i + 2}: Bad entry date`); return; }
            if (isNaN(buy_qty) || buy_qty <= 0) { errs.push(`Row ${i + 2}: Bad buy qty`); return; }
            if (isNaN(buy_price) || buy_price <= 0) { errs.push(`Row ${i + 2}: Bad buy price`); return; }
            rows.push({ ticker, entry_date, buy_qty, buy_price, exit_date: exit_date || null, sell_qty: (sell_qty && !isNaN(sell_qty)) ? sell_qty : null, sell_price: (sell_price && !isNaN(sell_price)) ? sell_price : null });
        });
        setPreview(rows); setErrors(errs); setStep("preview");
    };

    const doImport = async () => {
        setStep("importing"); setProgress(0);
        let done = 0; const results = { success: 0, failed: 0 };
        for (let i = 0; i < preview.length; i++) {
            try { await onImport(preview[i]); results.success++; } catch { results.failed++; }
            done++; setProgress(Math.round((done / preview.length) * 100));
        }
        setResult(results); setStep("done");
    };

    const FIELDS = [
        { key: "ticker", label: "Ticker / Symbol", required: true },
        { key: "entry_date", label: "Entry / Buy Date", required: true },
        { key: "buy_qty", label: "Buy Quantity", required: true },
        { key: "buy_price", label: "Buy Price", required: true },
        { key: "exit_date", label: "Exit / Sell Date", required: false },
        { key: "sell_qty", label: "Sell Quantity", required: false },
        { key: "sell_price", label: "Sell Price", required: false },
    ];

    return (
        <div className="modal-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
            <div className="modal" style={{ width: 620 }}>
                <div className="modal-title"> Import Trades from CSV</div>

                {step === "upload" && (
                    <div>
                        <div className={`csv-drop-zone${drag ? " drag-over" : ""}`}
                            onDragOver={e => { e.preventDefault(); setDrag(true); }}
                            onDragLeave={() => setDrag(false)}
                            onDrop={e => { e.preventDefault(); setDrag(false); handleFile(e.dataTransfer.files[0]); }}
                            onClick={() => document.getElementById("csv-file-input").click()}>
                            <div className="csv-drop-icon"></div>
                            <div className="csv-drop-title">Drop your CSV file here</div>
                            <div className="csv-drop-sub">or click to browse  comma &amp; semicolon supported</div>
                            <input id="csv-file-input" type="file" accept=".csv" style={{ display: "none" }} onChange={e => handleFile(e.target.files[0])} />
                        </div>
                        <div className="template-hint">
                            <div>
                                <div className="template-hint-title"> Don't have a CSV yet?</div>
                                <div className="template-hint-text">Download our ready-to-fill template with the correct column format &amp; sample data</div>
                            </div>
                            <button className="template-btn" onClick={downloadTemplate}> Download Template</button>
                        </div>
                        <div style={{ marginTop: 12, padding: 14, background: T.pill, borderRadius: 6, border: `1px solid ${T.border}` }}>
                            <div style={{ fontSize: 11, fontWeight: 600, color: T.subtext, marginBottom: 8, textTransform: "uppercase", letterSpacing: ".08em" }}>Expected columns (any name is fine)</div>
                            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "5px 16px", fontSize: 12 }}>
                                {[["Ticker", "TATAMOTORS, RELIANCE"], ["Entry Date", "13/03/2018 or 2018-03-13"], ["Buy Qty", "Number of shares"], ["Buy Price", "Price per share"], ["Exit Date", "Leave blank if open"], ["Sell Qty", "Shares sold"], ["Sell Price", "Exit price per share"]].map(([k, v]) => (
                                    <div key={k}><span style={{ color: T.greenText, fontWeight: 600 }}>{k}</span> <span style={{ color: T.muted }}> {v}</span></div>
                                ))}
                            </div>
                        </div>
                    </div>
                )}

                {step === "map" && csvData && (
                    <div>
                        <div style={{ fontSize: 13, color: T.subtext, marginBottom: 20 }}>Found <strong style={{ color: T.text }}>{csvData.headers.length} columns</strong>  <strong style={{ color: T.text }}>{csvData.rows.length} rows</strong>. Map your fields:</div>
                        {FIELDS.map(f => (
                            <div className="col-map-row" key={f.key}>
                                <div className="col-map-label">{f.label}{f.required && <span className="col-map-req"> *</span>}</div>
                                <select className="col-map-select" value={mapping[f.key] || ""} onChange={e => setMapping(m => ({ ...m, [f.key]: e.target.value }))}>
                                    <option value="">{f.required ? " select column " : " not in my CSV "}</option>
                                    {csvData.headers.map(h => <option key={h} value={h}>{h}</option>)}
                                </select>
                            </div>
                        ))}
                        <div className="modal-actions">
                            <button className="btn-secondary" onClick={() => setStep("upload")}> Back</button>
                            <button className="btn-save" onClick={buildPreview}>Preview Import </button>
                        </div>
                    </div>
                )}

                {step === "preview" && (
                    <div>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
                            <span style={{ fontSize: 13, color: T.subtext }}><strong style={{ color: T.greenText }}>{preview.length} trades</strong> ready{errors.length > 0 && <span style={{ color: T.redText }}>  {errors.length} skipped</span>}</span>
                        </div>
                        {errors.length > 0 && <div className="import-result error" style={{ marginBottom: 12 }}><strong> Skipped:</strong>{errors.slice(0, 4).map((e, i) => <div key={i} style={{ fontSize: 12, marginTop: 3 }}>{e}</div>)}{errors.length > 4 && <div style={{ fontSize: 12 }}>+{errors.length - 4} more</div>}</div>}
                        <div className="csv-preview-wrap">
                            <table className="csv-preview-table">
                                <thead><tr><th>#</th><th>Ticker</th><th>Entry</th><th>Buy Qty</th><th>Buy </th><th>Exit</th><th>Sell </th><th>P&amp;L</th></tr></thead>
                                <tbody>
                                    {preview.map((t, i) => {
                                        const pnl = t.exit_date && t.sell_price ? (t.sell_qty * t.sell_price) - (t.buy_qty * t.buy_price) : null;
                                        return <tr key={i}><td style={{ color: T.muted }}>{i + 1}</td><td style={{ fontWeight: 600, color: T.text }}>{t.ticker}</td><td>{t.entry_date}</td><td>{t.buy_qty}</td><td>{t.buy_price}</td><td style={{ color: T.subtext }}>{t.exit_date || ""}</td><td>{t.sell_price ? `${t.sell_price}` : ""}</td><td>{pnl !== null ? <span style={{ color: pnl >= 0 ? T.greenText : T.redText }}>{pnl >= 0 ? "+" : ""}{pnl.toFixed(0)}</span> : ""}</td></tr>;
                                    })}
                                </tbody>
                            </table>
                        </div>
                        <div className="modal-actions" style={{ marginTop: 14 }}>
                            <button className="btn-secondary" onClick={() => setStep("map")}> Back</button>
                            <button className="btn-save" onClick={doImport} disabled={!preview.length}>Import {preview.length} Trades </button>
                        </div>
                    </div>
                )}

                {step === "importing" && (
                    <div style={{ textAlign: "center", padding: "40px 0" }}>
                        <div style={{ fontSize: 36, marginBottom: 14 }}></div>
                        <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 6 }}>Importing trades</div>
                        <div style={{ fontSize: 13, color: T.subtext, marginBottom: 16 }}>{progress}% complete</div>
                        <div className="import-progress"><div className="import-progress-bar" style={{ width: `${progress}%` }} /></div>
                    </div>
                )}

                {step === "done" && result && (
                    <div style={{ textAlign: "center", padding: "20px 0" }}>
                        <div style={{ fontSize: 48, marginBottom: 14 }}></div>
                        <div className="import-result success" style={{ textAlign: "left" }}>
                            <div style={{ fontWeight: 600, fontSize: 15, marginBottom: 6 }}>Import Complete!</div>
                            <div> {result.success} trades imported successfully</div>
                            {result.failed > 0 && <div style={{ marginTop: 4 }}> {result.failed} trades failed</div>}
                        </div>
                        <button className="btn-save" style={{ width: "100%", marginTop: 16 }} onClick={onClose}>Done</button>
                    </div>
                )}
            </div>
        </div>
    );
}

// Dedup rows from company_financials.
// Same company can appear as multiple rows (e.g. ticker=590073/BSE and ticker=WHEELS/NSE).
// Strategy:
//   - Group by normalised name (primary key)
//   - Within same name, prefer: exchange=BSE > has bse_code > NSE-only
//   - Rows with no name: group by shared bse_code or nse_code
//   - Filter out any row whose ticker/nse_code appears as a duplicate of a kept BSE row

let _latestBhavDateCache = null;
async function fetchLatestBhavDate() {
    if (_latestBhavDateCache) return _latestBhavDateCache;
    const url = `${SUPABASE_URL}/rest/v1/bhav_copy?select=date&order=date.desc&limit=1`;
    const r = await fetch(url, {
        headers: {
            "apikey": SUPABASE_ANON_KEY,
            "Authorization": `Bearer ${SUPABASE_ANON_KEY}`,
        },
        signal: AbortSignal.timeout(5000),
    });
    if (!r.ok) throw new Error(`latest_bhav_date_${r.status}`);
    const rows = await r.json();
    const date = rows?.[0]?.date || null;
    if (!date) throw new Error("latest_bhav_date_missing");
    _latestBhavDateCache = date;
    return date;
}

async function fetchFinancialAutocompleteSuggestions(rawQ, historyItems = []) {
    const q = (rawQ || "").trim().toUpperCase();
    if (!q) return [];

    const ql = q.toLowerCase();
    const h = {
        "Content-Type": "application/json",
        "apikey": SUPABASE_ANON_KEY,
        "Authorization": `Bearer ${SUPABASE_ANON_KEY}`
    };

    // Use company_financials which has: ticker, name, nse_code, bse_code.
    // nse_code = the actual NSE trading symbol (e.g. "PRICOLLTD")
    // bse_code = BSE numeric code (e.g. "540064")
    // ticker   = can be either NSE symbol or BSE numeric code — not reliable for prefix search
    //
    // Fast path: if the module-level cache is already populated, filter in-memory (instant).
    // Slow path: fetch from DB on every keystroke.

    let results = [];

    if (_cachedTickerIndex && _cachedTickerIndex.length > 0) {
        // In-memory filter: match nse_code prefix OR name substring
        results = _cachedTickerIndex
            .filter(r =>
                (r.nse_code && r.nse_code.startsWith(q)) ||
                (r.bse_code && r.bse_code.startsWith(q)) ||
                (r.name && r.name.includes(ql))
            )
            .sort((a, b) => {
                // Rank: nse_code prefix match > bse_code prefix > name-only match
                const aNse = r => r.nse_code && r.nse_code.startsWith(q);
                const aBse = r => r.bse_code && r.bse_code.startsWith(q);
                const aScore = aNse(a) ? 2 : aBse(a) ? 1 : 0;
                const bScore = aNse(b) ? 2 : aBse(b) ? 1 : 0;
                if (aScore !== bScore) return bScore - aScore;
                return (a.nse_code || a.bse_code || "").localeCompare(b.nse_code || b.bse_code || "");
            })
            .slice(0, 10)
            .map(r => ({
                // Show the NSE ticker as the primary symbol; fall back to bse_code
                sym: r.nse_code || r.bse_code || r.sym,
                name: r.name || r.nse_code || r.sym,
                exchange: r.nse_code ? "NSE" : "BSE",
                nse_code: r.nse_code || null,
                bse_code: r.bse_code || null,
            }));
    } else {
        // DB fetch: search by nse_code prefix OR bse_code prefix OR name substring
        try {
            const url = `${SUPABASE_URL}/rest/v1/company_financials`
                + `?select=ticker,name,nse_code,bse_code`
                + `&or=(nse_code.ilike.${encodeURIComponent(q + "*")},bse_code.ilike.${encodeURIComponent(q + "*")},name.ilike.${encodeURIComponent("*" + ql + "*")})`
                + `&order=nse_code.asc`
                + `&limit=20`;
            const r = await fetch(url, { headers: h });
            if (r.ok) {
                const rows = await r.json();
                if (Array.isArray(rows)) {
                    results = rows
                        .sort((a, b) => {
                            const aNse = (a.nse_code || "").toUpperCase().startsWith(q);
                            const bNse = (b.nse_code || "").toUpperCase().startsWith(q);
                            if (aNse && !bNse) return -1;
                            if (!aNse && bNse) return 1;
                            return (a.nse_code || "").localeCompare(b.nse_code || "");
                        })
                        .slice(0, 10)
                        .map(r => ({
                            sym: r.nse_code || r.bse_code || r.ticker,
                            name: (r.name || r.nse_code || r.ticker || "").trim(),
                            exchange: r.nse_code ? "NSE" : "BSE",
                            nse_code: r.nse_code || null,
                            bse_code: r.bse_code || null,
                        }));
                }
            }
        } catch (err) {
            console.error("Autocomplete fetch error:", err);
        }
    }

    // Filter out blanks
    const cfMapped = results.filter(r => (r.sym || "").trim());

    // Prepend search history items that match and aren't already shown
    const seenSym = new Set(cfMapped.map(s => s.sym));
    const historyNorm = (historyItems || [])
        .map(hh => typeof hh === "string" ? { sym: hh, name: "" } : hh)
        .filter(hh => hh.sym && hh.sym.toUpperCase().startsWith(q) && !seenSym.has(hh.sym.toUpperCase()))
        .map(hh => ({ sym: hh.sym.toUpperCase(), name: hh.name || "", exchange: "NSE", _fromHistory: true }));

    const all = [...historyNorm, ...cfMapped];

    // Final dedup by sym
    const seen2 = new Set();
    return all.filter(s => {
        if (seen2.has(s.sym)) return false;
        seen2.add(s.sym);
        return true;
    }).slice(0, 10);
}

function parseAppRoute(pathname = "/") {
    const match = pathname.match(/^\/ticker\/([^/?#]+)(?:\/([^/?#]+))?(?:\/([^/?#]+))?/i);
    if (match) {
        return {
            kind: "ticker",
            symbol: decodeURIComponent(match[1] || "").trim().toUpperCase(),
            ...resolveStockPage(match[2], match[3]),
        };
    }
    const segments = pathname.split("/").filter(Boolean).map(s => decodeURIComponent(s).toLowerCase());
    const [section, sub] = segments;
    if (!section) return { kind: "app", ...DEFAULT_APP_STATE };
    if (section === "dashboard") return { kind: "app", ...DEFAULT_APP_STATE, productTab: "dashboard" };
    if (section === "watchlist") return { kind: "app", ...DEFAULT_APP_STATE, productTab: "watchlist" };
    if (section === "fundamentals") {
        return {
            kind: "app",
            ...DEFAULT_APP_STATE,
            productTab: "financial",
            financialSubPage: FINANCIAL_ROUTE_SEGMENTS.has(sub) ? sub : DEFAULT_APP_STATE.financialSubPage,
        };
    }
    if (section === "technicals") {
        return {
            kind: "app",
            ...DEFAULT_APP_STATE,
            productTab: "technical",
            technicalSubPage: TECHNICAL_ROUTE_SEGMENTS.has(sub) ? sub : DEFAULT_APP_STATE.technicalSubPage,
        };
    }
    if (section === "journal") {
        return {
            kind: "app",
            ...DEFAULT_APP_STATE,
            productTab: "tradevault",
            page: JOURNAL_ROUTE_SEGMENTS.has(sub) ? sub : DEFAULT_APP_STATE.page,
        };
    }
    if (section === "forum") return { kind: "app", ...DEFAULT_APP_STATE, productTab: "forum" };
    if (section === "learn") return { kind: "app", ...DEFAULT_APP_STATE, productTab: "learn" };
    if (section === "alerts") return { kind: "app", ...DEFAULT_APP_STATE, productTab: "alerts" };
    if (section === "delete-account") return { kind: "app", ...DEFAULT_APP_STATE, productTab: "delete-account" };
    if (section === "legal") {
        return {
            kind: "app",
            ...DEFAULT_APP_STATE,
            productTab: "disclaimer",
            legalInitialTab: LEGAL_ROUTE_SEGMENTS.has(sub) ? sub : DEFAULT_APP_STATE.legalInitialTab,
        };
    }
    return { kind: "app", ...DEFAULT_APP_STATE };
}

// /fundamentals/search was folded into /ticker/:symbol. Old links and bookmarks go to the screener,
// replacing the history entry so Back does not land on the dead address again.
function retireOldPaths() {
    if (typeof window === "undefined" || !/^\/fundamentals\/search\/?$/i.test(window.location.pathname)) return;
    window.history.replaceState(null, "", "/fundamentals/screener");
}
retireOldPaths();

function appPathFromState({ productTab, page, financialSubPage, technicalSubPage, legalInitialTab }) {
    if (productTab === "financial") return `${APP_ROUTE_MAP.financial}/${FINANCIAL_ROUTE_SEGMENTS.has(financialSubPage) ? financialSubPage : DEFAULT_APP_STATE.financialSubPage}`;
    if (productTab === "technical") return `${APP_ROUTE_MAP.technical}/${technicalSubPage || DEFAULT_APP_STATE.technicalSubPage}`;
    if (productTab === "tradevault") return `${APP_ROUTE_MAP.tradevault}/${page || DEFAULT_APP_STATE.page}`;
    if (productTab === "disclaimer") return `${APP_ROUTE_MAP.disclaimer}/${legalInitialTab || DEFAULT_APP_STATE.legalInitialTab}`;
    return APP_ROUTE_MAP[productTab] || APP_ROUTE_MAP.dashboard;
}

function getSeoProfile({ route, productTab, financialSubPage, technicalSubPage, page, legalInitialTab }) {
    if (route?.kind === "ticker") {
        return { ...stockSeo(route.symbol || "Stock", route.page, route.sub), type: "article" };
    }

    if (productTab === "financial") return SUB_ROUTE_SEO.financial[financialSubPage] || ROUTE_SEO.financial;
    if (productTab === "technical") return SUB_ROUTE_SEO.technical[technicalSubPage] || ROUTE_SEO.technical;
    if (productTab === "tradevault") return SUB_ROUTE_SEO.tradevault[page] || ROUTE_SEO.tradevault;
    if (productTab === "disclaimer") return SUB_ROUTE_SEO.legal[legalInitialTab] || ROUTE_SEO.disclaimer;
    return ROUTE_SEO[productTab] || ROUTE_SEO.dashboard;
}

function upsertHeadElement(tagName, selector, attributes) {
    if (typeof document === "undefined") return;
    let element = document.head.querySelector(selector);
    if (!element) {
        element = document.createElement(tagName);
        document.head.appendChild(element);
    }
    Object.entries(attributes).forEach(([key, value]) => {
        if (value == null) element.removeAttribute(key);
        else element.setAttribute(key, String(value));
    });
}

function updateSeoMetadata(profile, theme) {
    if (typeof document === "undefined" || typeof window === "undefined") return;
    const origin = window.location.origin;
    const canonicalUrl = `${origin}${window.location.pathname}`;
    const title = `${profile.title} | ${SITE_NAME}`;
    const description = profile.description || DEFAULT_SEO_DESCRIPTION;
    const imageUrl = `${origin}/og-image.svg`;

    document.title = title;
    upsertHeadElement("meta", 'meta[name="description"]', { name: "description", content: description });
    upsertHeadElement("meta", 'meta[name="robots"]', { name: "robots", content: profile.noindex ? "noindex,follow" : "index,follow,max-image-preview:large" });
    upsertHeadElement("meta", 'meta[name="theme-color"]', { name: "theme-color", content: theme === "dark" ? "#080b10" : "#f8fafc" });
    upsertHeadElement("link", 'link[rel="canonical"]', { rel: "canonical", href: canonicalUrl });

    upsertHeadElement("meta", 'meta[property="og:site_name"]', { property: "og:site_name", content: SITE_NAME });
    upsertHeadElement("meta", 'meta[property="og:type"]', { property: "og:type", content: profile.type || "website" });
    upsertHeadElement("meta", 'meta[property="og:title"]', { property: "og:title", content: title });
    upsertHeadElement("meta", 'meta[property="og:description"]', { property: "og:description", content: description });
    upsertHeadElement("meta", 'meta[property="og:url"]', { property: "og:url", content: canonicalUrl });
    upsertHeadElement("meta", 'meta[property="og:image"]', { property: "og:image", content: imageUrl });
    upsertHeadElement("meta", 'meta[property="og:image:alt"]', { property: "og:image:alt", content: "TradeEdge Indian stock market analytics dashboard preview" });

    upsertHeadElement("meta", 'meta[name="twitter:card"]', { name: "twitter:card", content: "summary_large_image" });
    upsertHeadElement("meta", 'meta[name="twitter:title"]', { name: "twitter:title", content: title });
    upsertHeadElement("meta", 'meta[name="twitter:description"]', { name: "twitter:description", content: description });
    upsertHeadElement("meta", 'meta[name="twitter:image"]', { name: "twitter:image", content: imageUrl });

    const structuredData = {
        "@context": "https://schema.org",
        "@type": "SoftwareApplication",
        name: SITE_NAME,
        applicationCategory: "FinanceApplication",
        operatingSystem: "Web",
        url: origin,
        description: DEFAULT_SEO_DESCRIPTION,
        offers: { "@type": "Offer", price: "0", priceCurrency: "INR" },
    };
    let script = document.head.querySelector('script[type="application/ld+json"][data-seo="tradeedge"]');
    if (!script) {
        script = document.createElement("script");
        script.type = "application/ld+json";
        script.dataset.seo = "tradeedge";
        document.head.appendChild(script);
    }
    script.textContent = JSON.stringify(structuredData);
}

function safeNumber(value) {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
}


// ── Trade journal context: setups, plan, review and mistakes ────────────────
// Backed by journal_tags / trade_journal / trade_journal_mistakes (see
// trade_journal_context.sql). If those tables are missing, load() reports
// ready:false and every journal-context control stays hidden.
const JNL_EXIT_REASONS = [
    ["target", "Hit target"], ["stop", "Stopped out"], ["trailing_stop", "Trailing stop"],
    ["time_exit", "Time exit"], ["signal_exit", "Signal exit"], ["discretionary", "Discretionary"], ["other", "Other"],
];
const JNL_EMPTY_CTX = {
    setup_id: "", entry_reason: "", planned_stop: "", planned_target: "", conviction: 0,
    exit_reason: "", execution_rating: 0, review_notes: "", mistake_ids: [],
};

function jnlHasContext(c) {
    if (!c) return false;
    return !!(c.setup_id || (c.entry_reason && c.entry_reason.trim()) || c.planned_stop || c.planned_target || c.conviction ||
        c.exit_reason || c.execution_rating || (c.review_notes && c.review_notes.trim()) || (c.mistake_ids && c.mistake_ids.length));
}

function jnlCtxFromEntry(e) {
    if (!e) return { ...JNL_EMPTY_CTX };
    return {
        setup_id: e.setup_id ? String(e.setup_id) : "",
        entry_reason: e.entry_reason || "",
        planned_stop: e.planned_stop != null ? String(e.planned_stop) : "",
        planned_target: e.planned_target != null ? String(e.planned_target) : "",
        conviction: e.conviction || 0,
        exit_reason: e.exit_reason || "",
        execution_rating: e.execution_rating || 0,
        review_notes: e.review_notes || "",
        mistake_ids: Array.isArray(e.mistake_ids) ? e.mistake_ids.slice() : [],
    };
}

const journalApi = {
    async _getAll(token, query) {
        const h = supabase._h(token);
        const out = [];
        for (let offset = 0; offset < 50000; offset += 1000) {
            const res = await fetch(`${SUPABASE_URL}/rest/v1/${query}&limit=1000&offset=${offset}`, { headers: h });
            if (!res.ok) return null;
            const page = await res.json();
            if (!Array.isArray(page)) return null;
            out.push(...page);
            if (page.length < 1000) break;
        }
        return out;
    },
    async load(token) {
        try {
            const [tags, entries, links] = await Promise.all([
                this._getAll(token, "journal_tags?select=*&is_archived=eq.false&order=kind.asc,sort_order.asc,name.asc"),
                this._getAll(token, "trade_journal?select=*&equity_trade_id=not.is.null&order=id.asc"),
                this._getAll(token, "trade_journal_mistakes?select=journal_id,tag_id&order=journal_id.asc"),
            ]);
            if (!tags || !entries) return { ready: false, tags: [], entries: {} };
            const byJournal = {};
            (links || []).forEach(l => { (byJournal[l.journal_id] = byJournal[l.journal_id] || []).push(l.tag_id); });
            const map = {};
            entries.forEach(e => { map[e.equity_trade_id] = { ...e, mistake_ids: byJournal[e.id] || [] }; });
            return { ready: true, tags, entries: map };
        } catch {
            return { ready: false, tags: [], entries: {} };
        }
    },
    async seed(token) {
        try { await fetch(`${SUPABASE_URL}/rest/v1/rpc/journal_seed_default_tags`, { method: "POST", headers: supabase._h(token), body: "{}" }); } catch { /* best effort */ }
    },
    async createTag(token, userId, kind, name) {
        try {
            const res = await fetch(`${SUPABASE_URL}/rest/v1/journal_tags`, {
                method: "POST", headers: { ...supabase._h(token), Prefer: "return=representation" },
                body: JSON.stringify({ user_id: userId, kind, name }),
            });
            const rows = await res.json();
            return res.ok && Array.isArray(rows) && rows[0] ? rows[0] : null;
        } catch { return null; }
    },
    async saveEntry(token, userId, tradeId, ctx) {
        const h = supabase._h(token);
        const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) && n > 0 ? n : null; };
        const body = {
            user_id: userId,
            equity_trade_id: tradeId,
            setup_id: ctx.setup_id ? Number(ctx.setup_id) : null,
            entry_reason: (ctx.entry_reason || "").trim() || null,
            planned_stop: num(ctx.planned_stop),
            planned_target: num(ctx.planned_target),
            conviction: ctx.conviction || null,
            exit_reason: ctx.exit_reason || null,
            execution_rating: ctx.execution_rating || null,
            review_notes: (ctx.review_notes || "").trim() || null,
        };
        try {
            const res = await fetch(`${SUPABASE_URL}/rest/v1/trade_journal?on_conflict=equity_trade_id`, {
                method: "POST", headers: { ...h, Prefer: "resolution=merge-duplicates,return=representation" }, body: JSON.stringify(body),
            });
            const rows = await res.json();
            if (!res.ok || !Array.isArray(rows) || !rows[0]) return { ok: false, error: (rows && rows.message) || "save failed" };
            const jid = rows[0].id;
            await fetch(`${SUPABASE_URL}/rest/v1/trade_journal_mistakes?journal_id=eq.${jid}`, { method: "DELETE", headers: h });
            if (ctx.mistake_ids && ctx.mistake_ids.length) {
                const lr = await fetch(`${SUPABASE_URL}/rest/v1/trade_journal_mistakes`, {
                    method: "POST", headers: { ...h, Prefer: "return=minimal" },
                    body: JSON.stringify(ctx.mistake_ids.map(tag_id => ({ journal_id: jid, tag_id }))),
                });
                if (!lr.ok) return { ok: false, error: "mistake tags could not be saved" };
            }
            return { ok: true };
        } catch (e) { return { ok: false, error: e.message || "network error" }; }
    },
    async clonePlan(token, fromId, toId) {
        try {
            await fetch(`${SUPABASE_URL}/rest/v1/rpc/journal_clone_plan`, {
                method: "POST", headers: supabase._h(token),
                body: JSON.stringify({ p_from_equity_id: fromId, p_to_equity_id: toId }),
            });
        } catch { /* best effort */ }
    },
};

function JnlDots({ value, onChange, T, color }) {
    return (
        <div style={{ display: "flex", gap: 6 }}>
            {[1, 2, 3, 4, 5].map(n => {
                const on = n <= value;
                return (
                    <button key={n} type="button" aria-label={`${n} of 5`} onClick={() => onChange(value === n ? 0 : n)}
                        style={{
                            width: 28, height: 28, borderRadius: "50%", cursor: "pointer", fontFamily: "inherit", fontSize: 11, fontWeight: 700,
                            border: `1px solid ${on ? color : T.border}`, background: on ? color : "transparent", color: on ? "#fff" : T.muted,
                        }}>{n}</button>
                );
            })}
        </div>
    );
}

// Plan (buy tab) and review (sell tab) fields shown inside the trade modal.
function TradeContextFields({ T, journal, tab, form, ctx, setCtx, inputStyle, labelStyle, accent }) {
    const [open, setOpen] = useState(true);
    const [adding, setAdding] = useState(null);
    const [newName, setNewName] = useState("");
    const isBuy = tab === "buy";
    const setups = journal.tags.filter(t => t.kind === "setup");
    const mistakes = journal.tags.filter(t => t.kind === "mistake");
    const upd = (k, v) => setCtx(c => ({ ...c, [k]: v }));

    const entry = parseFloat(form.buy_price), stop = parseFloat(ctx.planned_stop), target = parseFloat(ctx.planned_target);
    const qty = parseFloat(isBuy ? form.buy_qty : (form.sell_qty || form.buy_qty));
    const stopBad = stop > 0 && entry > 0 && stop >= entry;
    const perShare = stop > 0 && entry > 0 && stop < entry ? entry - stop : null;
    const risk = perShare && qty > 0 ? perShare * qty : null;
    const rr = perShare && target > entry ? (target - entry) / perShare : null;
    const sellPx = parseFloat(form.sell_price);
    const rMult = !isBuy && perShare && sellPx > 0 ? (sellPx - entry) / perShare : null;
    const fmtInr = (v) => RUPEE + Math.round(v).toLocaleString("en-IN");

    const commitTag = async () => {
        const name = newName.trim();
        if (!name || !adding) return;
        const row = await journal.createTag(adding, name);
        if (row) {
            if (adding === "setup") upd("setup_id", String(row.id));
            else setCtx(c => (c.mistake_ids.includes(row.id) ? c : { ...c, mistake_ids: [...c.mistake_ids, row.id] }));
        }
        setAdding(null); setNewName("");
    };
    const chip = (on, color) => ({
        padding: "5px 11px", borderRadius: 999, fontSize: 12, fontWeight: 600, fontFamily: "inherit", cursor: "pointer",
        border: `1px solid ${on ? color : T.border}`, background: on ? color + "22" : "transparent", color: on ? color : T.subtext,
    });
    const addRow = (kind) => adding === kind && (
        <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
            <input autoFocus value={newName} onChange={e => setNewName(e.target.value)} placeholder={kind === "setup" ? "New setup name" : "New mistake name"}
                onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); commitTag(); } else if (e.key === "Escape") { setAdding(null); setNewName(""); } }}
                style={{ ...inputStyle, flex: 1 }} maxLength={60} />
            <button type="button" onClick={commitTag} style={{ ...chip(true, accent), padding: "0 14px" }}>Add</button>
        </div>
    );
    const note = (txt, color) => <div style={{ marginTop: 8, fontSize: 12, color: color || T.subtext, lineHeight: 1.5 }}>{txt}</div>;

    return (
        <div style={{ marginTop: 16, paddingTop: 14, borderTop: `1px solid ${T.border}` }}>
            <button type="button" onClick={() => setOpen(o => !o)} style={{
                display: "flex", width: "100%", justifyContent: "space-between", alignItems: "center", background: "transparent", border: "none",
                padding: 0, cursor: "pointer", fontFamily: "inherit", color: T.text, marginBottom: open ? 12 : 0,
            }}>
                <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: ".12em", textTransform: "uppercase", color: T.muted }}>{isBuy ? "Trade plan" : "Trade review"}</span>
                <span style={{ fontSize: 11, color: T.muted }}>{open ? "Hide" : "Show"}</span>
            </button>
            {open && (<>
                <div style={{ marginBottom: 12 }}>
                    <label style={labelStyle}>Setup</label>
                    <select value={ctx.setup_id} style={inputStyle}
                        onChange={e => { if (e.target.value === "__new") { setAdding("setup"); } else upd("setup_id", e.target.value); }}>
                        <option value="">No setup</option>
                        {setups.map(s => <option key={s.id} value={String(s.id)}>{s.name}</option>)}
                        <option value="__new">+ New setup...</option>
                    </select>
                    {addRow("setup")}
                </div>

                {isBuy && (
                    <div style={{ marginBottom: 12 }}>
                        <label style={labelStyle}>Why this trade?</label>
                        <textarea rows={2} value={ctx.entry_reason} onChange={e => upd("entry_reason", e.target.value)}
                            placeholder="Trigger, level, what you saw" style={{ ...inputStyle, resize: "vertical", lineHeight: 1.45 }} />
                    </div>
                )}

                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 4 }}>
                    <div>
                        <label style={labelStyle}>Planned stop ({RUPEE})</label>
                        <input type="number" step="0.01" value={ctx.planned_stop} onChange={e => upd("planned_stop", e.target.value)} placeholder="Stop price"
                            style={{ ...inputStyle, borderColor: stopBad ? T.negText : inputStyle.borderColor }} />
                    </div>
                    {isBuy && (
                        <div>
                            <label style={labelStyle}>Target ({RUPEE})</label>
                            <input type="number" step="0.01" value={ctx.planned_target} onChange={e => upd("planned_target", e.target.value)} placeholder="Target price" style={inputStyle} />
                        </div>
                    )}
                </div>
                {stopBad && note("The stop should be below your buy price.", T.negText)}
                {isBuy && risk && note(`Risk ${fmtInr(risk)} (${((perShare / entry) * 100).toFixed(1)}% below entry)${rr ? ` | reward to risk ${rr.toFixed(1)} : 1` : ""}`)}

                {isBuy && (
                    <div style={{ marginTop: 14 }}>
                        <label style={labelStyle}>Conviction</label>
                        <JnlDots value={ctx.conviction} onChange={v => upd("conviction", v)} T={T} color={accent} />
                    </div>
                )}

                {!isBuy && (<>
                    {rMult != null && note(`Result in R: ${rMult >= 0 ? "+" : ""}${rMult.toFixed(2)}R against your planned stop`, rMult >= 0 ? T.posText : T.negText)}
                    <div style={{ marginTop: 14 }}>
                        <label style={labelStyle}>How did it end?</label>
                        <select value={ctx.exit_reason} onChange={e => upd("exit_reason", e.target.value)} style={inputStyle}>
                            <option value="">Not set</option>
                            {JNL_EXIT_REASONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                        </select>
                    </div>
                    <div style={{ marginTop: 14 }}>
                        <label style={labelStyle}>Mistakes</label>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                            {mistakes.map(m => {
                                const on = ctx.mistake_ids.includes(m.id);
                                return (
                                    <button key={m.id} type="button" style={chip(on, T.negText)}
                                        onClick={() => setCtx(c => ({ ...c, mistake_ids: on ? c.mistake_ids.filter(x => x !== m.id) : [...c.mistake_ids, m.id] }))}>{m.name}</button>
                                );
                            })}
                            <button type="button" style={chip(false, T.subtext)} onClick={() => setAdding("mistake")}>+ New</button>
                        </div>
                        {addRow("mistake")}
                    </div>
                    <div style={{ marginTop: 14 }}>
                        <label style={labelStyle}>Did you follow your plan?</label>
                        <JnlDots value={ctx.execution_rating} onChange={v => upd("execution_rating", v)} T={T} color={accent} />
                    </div>
                    <div style={{ marginTop: 14 }}>
                        <label style={labelStyle}>Review notes</label>
                        <textarea rows={3} value={ctx.review_notes} onChange={e => upd("review_notes", e.target.value)}
                            placeholder="What worked, what to do differently" style={{ ...inputStyle, resize: "vertical", lineHeight: 1.45 }} />
                    </div>
                </>)}
            </>)}
        </div>
    );
}

// Analytics: which setups pay, and what mistakes cost.
//  TRADE MODAL 
function TradeModal({ trade, journal, onClose, onSave, T }) {
    const [form, setForm] = useState(() => trade ? Object.fromEntries(Object.entries(trade).map(([k, v]) => [k, v ?? ""])) : { ticker: "", entry_date: "", buy_qty: "", buy_price: "", exit_date: "", sell_qty: "", sell_price: "" });
    const [autofilling, setAutofilling] = useState(null); // "buy" | "sell" | null
    const [sellQtyErr, setSellQtyErr] = useState("");
    const [ctx, setCtx] = useState(() => ({ ...JNL_EMPTY_CTX, ...((journal && journal.entryCtx) || {}) }));
    const set = k => e => setForm(f => ({ ...f, [k]: e.target.value }));

    // Validate sell qty on change
    const handleSellQtyChange = (e) => {
        const val = e.target.value;
        setForm(f => ({ ...f, sell_qty: val }));
        const sq = parseFloat(val) || 0;
        const bq = parseFloat(form.buy_qty) || 0;
        if (bq > 0 && sq > bq) setSellQtyErr(`Cannot sell more than available qty (${bq})`);
        else setSellQtyErr("");
    };
    // Cost basis must match the qty actually being sold (partial-sell aware),
    // not the full original buy_qty of the open position.
    const sellQtyForPnl = parseFloat(form.sell_qty) || 0;
    const buyAmt = sellQtyForPnl * (parseFloat(form.buy_price) || 0);
    const sellAmt = sellQtyForPnl * (parseFloat(form.sell_price) || 0);
    const pnl = form.exit_date && sellAmt > 0 ? sellAmt - buyAmt : null;

    //  Ticker autocomplete 
    const [tickerSuggs, setTickerSuggs] = useState([]);
    const [showTickerSuggs, setShowTickerSuggs] = useState(false);
    const [activeSuggIdx, setActiveSuggIdx] = useState(-1);
    const tickerSuggTimer = useRef(null);
    const tickerInputRef = useRef(null);
    const tickerDropRef = useRef(null);

    const fetchTickerSuggs = (rawQ) => {
        clearTimeout(tickerSuggTimer.current);
        const q = rawQ.trim().toUpperCase();
        if (!q || q.length < 1) { setTickerSuggs([]); setShowTickerSuggs(false); return; }
        tickerSuggTimer.current = setTimeout(async () => {
            try {
                const latestDate = await fetchLatestBhavDate();
                const url = `${SUPABASE_URL}/rest/v1/bhav_copy`
                    + `?select=ticker,exchange`
                    + `&date=eq.${latestDate}`
                    + `&exchange=eq.NSE`
                    + `&ticker=ilike.${encodeURIComponent(q)}*`
                    + `&order=ticker.asc`
                    + `&limit=20`;
                const rows = await fetch(url, {
                    headers: {
                        "Content-Type": "application/json",
                        "apikey": SUPABASE_ANON_KEY,
                        "Authorization": `Bearer ${SUPABASE_ANON_KEY}`,
                    },
                    signal: AbortSignal.timeout(5000),
                }).then(r => r.ok ? r.json() : []);

                const seenSym = new Set();
                const merged = (Array.isArray(rows) ? rows : [])
                    .map(r => ({
                        sym: (r.ticker || "").trim().toUpperCase(),
                        name: "",
                        exchange: (r.exchange || "NSE").toUpperCase(),
                    }))
                    .filter(s => s.sym)
                    .filter(s => { if (seenSym.has(s.sym)) return false; seenSym.add(s.sym); return true; })
                    .slice(0, 10);

                setTickerSuggs(merged);
                setShowTickerSuggs(merged.length > 0);
                setActiveSuggIdx(-1);
            } catch { setTickerSuggs([]); setShowTickerSuggs(false); }
        }, 150);
    };

    const selectTickerSugg = (s) => {
        setForm(f => ({ ...f, ticker: s.sym }));
        setTickerSuggs([]);
        setShowTickerSuggs(false);
        setActiveSuggIdx(-1);
    };

    const handleTickerKeyDown = (e) => {
        if (!showTickerSuggs || tickerSuggs.length === 0) return;
        if (e.key === "ArrowDown") { e.preventDefault(); setActiveSuggIdx(i => Math.min(i + 1, tickerSuggs.length - 1)); }
        else if (e.key === "ArrowUp") { e.preventDefault(); setActiveSuggIdx(i => Math.max(i - 1, 0)); }
        else if (e.key === "Enter" && activeSuggIdx >= 0) { e.preventDefault(); selectTickerSugg(tickerSuggs[activeSuggIdx]); }
        else if (e.key === "Escape") { setShowTickerSuggs(false); }
    };

    // Close dropdown on outside click
    useEffect(() => {
        const handler = (e) => {
            if (tickerInputRef.current && !tickerInputRef.current.contains(e.target) &&
                tickerDropRef.current && !tickerDropRef.current.contains(e.target)) {
                setShowTickerSuggs(false);
            }
        };
        document.addEventListener("mousedown", handler);
        return () => document.removeEventListener("mousedown", handler);
    }, []);

    const autofillPrice = async (leg) => {
        const ticker = form.ticker?.toUpperCase().trim();
        const date = leg === "buy" ? form.entry_date : form.exit_date;
        if (!ticker || !date) return;
        setAutofilling(leg);
        const price = await fetchBhavPriceForDate(ticker, date);
        if (price) {
            setForm(f => ({ ...f, [leg === "buy" ? "buy_price" : "sell_price"]: String(price) }));
        } else {
            alert(`No closing price found for ${ticker} on ${date}. The market may have been closed.`);
        }
        setAutofilling(null);
    };

    //  BUY / SELL tab state 
    // When editing an existing trade that has exit data, default to SELL tab
    // When editing any existing trade, default to Sell tab so user can enter exit details
    const defaultTab = trade ? "sell" : "buy";
    const [tradeTab, setTradeTab] = useState(defaultTab);

    const isBuy = tradeTab === "buy";
    const isSell = tradeTab === "sell";

    // Amount previews
    const tradeAmt = isBuy
        ? (parseFloat(form.buy_qty) || 0) * (parseFloat(form.buy_price) || 0)
        : (parseFloat(form.sell_qty) || 0) * (parseFloat(form.sell_price) || 0);

    // Partial-sell info (sell tab only)
    const bqNum = parseFloat(form.buy_qty) || 0;
    const sqNum = parseFloat(form.sell_qty) || 0;
    const isPartialSell = isSell && form.exit_date && sqNum > 0 && sqNum < bqNum;

    // Ticker autocomplete dropdown shared between tabs
    const TickerDropdown = showTickerSuggs && tickerSuggs.length > 0 && (
        <div ref={tickerDropRef} style={{
            position: "absolute", top: "100%", left: 0, right: 0, zIndex: 9999,
            background: T.surface, border: `1px solid ${T.border}`,
            borderRadius: 6, boxShadow: `0 4px 20px ${T.shadow}`,
            maxHeight: 240, overflowY: "auto", marginTop: 2,
        }}>
            {tickerSuggs.map((s, i) => (
                <div key={s.sym} onMouseDown={() => selectTickerSugg(s)}
                    onMouseEnter={() => setActiveSuggIdx(i)} onMouseLeave={() => setActiveSuggIdx(-1)}
                    style={{
                        padding: "8px 12px", cursor: "pointer",
                        display: "flex", alignItems: "center", gap: 8,
                        background: i === activeSuggIdx ? T.greenGlow : "transparent",
                        borderBottom: i < tickerSuggs.length - 1 ? `1px solid ${T.border}` : "none",
                        transition: "background .08s",
                    }}>
                    <div style={{ fontWeight: 600, fontSize: 13, color: T.text }}>
                        {s.name ? s.name : s.sym}
                    </div>
                </div>
            ))}
        </div>
    );

    // Accent colours per tab
    const buyColor = T.posText;
    const buyGlow = T.posFill;
    const buyBorder = T.posMid + "88";
    const sellColor = T.negText;
    const sellGlow = T.negFill;
    const sellBorder = T.negMid + "88";
    const activeColor = isBuy ? buyColor : sellColor;
    const activeGlow = isBuy ? buyGlow : sellGlow;
    const activeBorder = isBuy ? buyBorder : sellBorder;

    const inputStyle = {
        width: "100%", padding: "9px 11px",
        background: T.inputBg, border: `1px solid ${T.border}`,
        borderRadius: 6, color: T.text, fontSize: 13,
        fontFamily: "inherit", outline: "none",
        transition: "border-color .15s",
    };
    const labelStyle = { display: "block", fontSize: 11, fontWeight: 600, color: T.muted, marginBottom: 5, textTransform: "uppercase", letterSpacing: ".05em" };

    return (
        <div className="modal-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
            <div className="modal" style={{ padding: 0, overflow: "hidden", borderRadius: 10, minWidth: 420, maxWidth: 460, maxHeight: "92vh", display: "flex", flexDirection: "column" }}>

                {/*  TAB SWITCHER  */}
                <div style={{ display: "flex", borderBottom: `1px solid ${T.border}`, flexShrink: 0 }}>
                    {[["buy", " Buy"], ["sell", " Sell"]].map(([tab, label]) => {
                        const isActive = tradeTab === tab;
                        const color = tab === "buy" ? buyColor : sellColor;
                        const glow = tab === "buy" ? buyGlow : sellGlow;
                        // Sell tab only available when editing an existing trade
                        const disabled = tab === "sell" && !trade;
                        return (
                            <button key={tab} onClick={() => !disabled && setTradeTab(tab)} style={{
                                flex: 1, padding: "14px 0", border: "none",
                                cursor: disabled ? "not-allowed" : "pointer",
                                fontFamily: "inherit", fontSize: 13, fontWeight: 600, letterSpacing: ".02em",
                                background: isActive ? glow : T.surface,
                                color: disabled ? T.border : (isActive ? color : T.muted),
                                borderBottom: isActive ? `2.5px solid ${color}` : "2.5px solid transparent",
                                transition: "all .15s",
                                opacity: disabled ? 0.4 : 1,
                            }} title={disabled ? "Edit an existing trade to sell" : ""}>{label}</button>
                        );
                    })}
                    <button onClick={onClose} style={{
                        padding: "0 16px", border: "none", background: "transparent",
                        color: T.muted, cursor: "pointer", fontSize: 20, fontFamily: "inherit",
                    }}>x</button>
                </div>

                <div style={{ padding: "20px 22px 22px", overflowY: "auto", minHeight: 0 }}>

                    {/*  TICKER + DATE (shared top row)  */}
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 14 }}>
                        <div style={{ position: "relative" }} ref={tickerInputRef}>
                            <label style={labelStyle}>Ticker</label>
                            <input
                                value={form.ticker}
                                onChange={e => { set("ticker")(e); fetchTickerSuggs(e.target.value); }}
                                onKeyDown={handleTickerKeyDown}
                                onFocus={() => { if (tickerSuggs.length > 0) setShowTickerSuggs(true); }}
                                placeholder="e.g. TATAMOTORS"
                                autoComplete="off"
                                style={{ ...inputStyle, textTransform: "uppercase", fontWeight: 600 }}
                            />
                            {TickerDropdown}
                        </div>
                        <div>
                            <label style={labelStyle}>{isBuy ? "Buy Date" : "Sell Date"}</label>
                            <input type="date"
                                value={isBuy ? form.entry_date : form.exit_date}
                                onChange={isBuy ? set("entry_date") : set("exit_date")}
                                style={inputStyle}
                            />
                        </div>
                    </div>

                    {/*  BUY TAB FIELDS  */}
                    {isBuy && (<>
                        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 14 }}>
                            <div>
                                <label style={labelStyle}>Buy Qty</label>
                                <input type="number" value={form.buy_qty} onChange={set("buy_qty")} placeholder="100" style={inputStyle} />
                            </div>
                            <div>
                                <label style={{ ...labelStyle, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                                    <span>Buy Price ({RUPEE})</span>
                                    {form.ticker && form.entry_date && (
                                        <button type="button" onClick={() => autofillPrice("buy")} disabled={autofilling === "buy"} style={{
                                            fontSize: 11, padding: "1px 7px", borderRadius: 6,
                                            border: `1px solid ${buyBorder}`, background: buyGlow,
                                            color: buyColor, cursor: "pointer", fontFamily: "inherit", fontWeight: 600,
                                        }}>{autofilling === "buy" ? "Loading" : "Use close"}</button>
                                    )}
                                </label>
                                <input type="number" step="0.01" value={form.buy_price} onChange={set("buy_price")} placeholder="450.00" style={inputStyle} />
                            </div>
                        </div>
                        {tradeAmt > 0 && (
                            <div style={{ padding: "10px 14px", borderRadius: 6, background: buyGlow, border: `1px solid ${buyBorder}`, marginBottom: 4, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                                <span style={{ fontSize: 12, color: T.subtext }}>Total Buy Amount</span>
                                <span style={{ fontWeight: 600, fontSize: 15, color: buyColor, fontVariantNumeric: "tabular-nums" }}>{tradeAmt.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</span>
                            </div>
                        )}
                    </>)}

                    {/*  SELL TAB FIELDS  */}
                    {isSell && (<>
                        {/* Always show buy context - read only */}
                        <div style={{ padding: "8px 12px", borderRadius: 6, background: T.pill, border: `1px solid ${T.border}`, marginBottom: 14, fontSize: 12, color: T.subtext, display: "flex", gap: 16, flexWrap: "wrap" }}>
                            <span>Bought: <strong style={{ color: T.text }}>{form.buy_qty} qty</strong></span>
                            <span>@ <strong style={{ color: T.text }}>{form.buy_price}</strong></span>
                            <span>on <strong style={{ color: T.text }}>{form.entry_date || ""}</strong></span>
                        </div>
                        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: sellQtyErr ? 6 : 14 }}>
                            <div>
                                <label style={labelStyle}>Sell Qty</label>
                                <input type="number" value={form.sell_qty} onChange={handleSellQtyChange} placeholder={form.buy_qty || "100"}
                                    style={{ ...inputStyle, borderColor: sellQtyErr ? sellColor : inputStyle.borderColor }} />
                            </div>
                            <div>
                                <label style={{ ...labelStyle, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                                    <span>Sell Price ({RUPEE})</span>
                                    {form.ticker && form.exit_date && (
                                        <button type="button" onClick={() => autofillPrice("sell")} disabled={autofilling === "sell"} style={{
                                            fontSize: 11, padding: "1px 7px", borderRadius: 6,
                                            border: `1px solid ${sellBorder}`, background: sellGlow,
                                            color: sellColor, cursor: "pointer", fontFamily: "inherit", fontWeight: 600,
                                        }}>{autofilling === "sell" ? "Loading" : "Use close"}</button>
                                    )}
                                </label>
                                <input type="number" step="0.01" value={form.sell_price} onChange={set("sell_price")} placeholder="500.00" style={inputStyle} />
                            </div>
                        </div>

                        {/* Sell qty error */}
                        {sellQtyErr && (
                            <div style={{
                                marginBottom: 12, padding: "8px 12px", borderRadius: 6, fontSize: 12, fontWeight: 500,
                                background: T.negFill, border: `1px solid ${T.negMid}88`, color: T.negText,
                                display: "flex", alignItems: "center", gap: 6
                            }}>
                                <span></span> {sellQtyErr}
                            </div>
                        )}

                        {/* P&L preview */}
                        {pnl !== null && (
                            <div style={{
                                padding: "10px 14px", borderRadius: 6, marginBottom: 10,
                                background: pnl >= 0 ? buyGlow : sellGlow,
                                border: `1px solid ${pnl >= 0 ? buyBorder : sellBorder}`,
                                display: "flex", justifyContent: "space-between", alignItems: "center"
                            }}>
                                <span style={{ fontSize: 12, color: T.subtext }}>P&amp;L Preview</span>
                                <span style={{ fontWeight: 600, fontSize: 16, color: pnl >= 0 ? buyColor : sellColor, fontVariantNumeric: "tabular-nums" }}>
                                    {pnl >= 0 ? "+" : ""}{pnl.toFixed(2)}
                                </span>
                            </div>
                        )}

                        {/* Partial sell notice */}
                        {isPartialSell && (
                            <div style={{
                                marginBottom: 10, padding: "9px 12px", borderRadius: 6, fontSize: 12,
                                background: "rgba(33,150,243,0.08)", border: "1px solid rgba(33,150,243,0.25)",
                                color: "#2196f3", lineHeight: 1.7
                            }}>
                                <strong>Partial sell</strong>  trade will be split:<br />
                                <strong>Closed:</strong> {sqNum} qty @ {form.sell_price || "?"}<br />
                                <strong>Open:</strong> {bqNum - sqNum} qty remaining
                            </div>
                        )}
                    </>)}

                    {journal && journal.ready && (

                        <TradeContextFields T={T} journal={journal} tab={tradeTab} form={form} ctx={ctx} setCtx={setCtx}

                            inputStyle={inputStyle} labelStyle={labelStyle} accent={activeColor} />

                    )}


                    {/*  ACTION BUTTONS  */}
                    <div style={{ display: "flex", gap: 10, marginTop: 18 }}>
                        <button onClick={onClose} style={{
                            flex: "0 0 80px", padding: "10px 0", background: "transparent",
                            border: `1px solid ${T.border}`, borderRadius: 6,
                            color: T.subtext, cursor: "pointer", fontSize: 13, fontFamily: "inherit", transition: ".15s",
                        }}>Cancel</button>
                        <button
                            onClick={() => !sellQtyErr && onSave({ ...form, _tab: tradeTab, _ctx: ctx })}
                            disabled={isSell && !!sellQtyErr}
                            style={{
                                flex: 1, padding: "10px 0",
                                background: (isSell && sellQtyErr) ? T.muted : activeColor,
                                border: "none", borderRadius: 6, color: "#fff",
                                cursor: (isSell && sellQtyErr) ? "not-allowed" : "pointer",
                                fontSize: 13, fontWeight: 600,
                                fontFamily: "inherit", letterSpacing: ".02em", transition: ".15s",
                                boxShadow: (isSell && sellQtyErr) ? "none" : `0 2px 10px ${activeGlow}`,
                                opacity: (isSell && sellQtyErr) ? 0.5 : 1,
                            }}>
                            {isBuy ? " Buy" : " Sell"}
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
}

//  PAGES 
// Shown for a moment while a page's code downloads (first visit to that page only).
function PageLoading({ T }) {
    return (
        <div style={{ flex: 1, minHeight: 0, display: "flex", alignItems: "center", justifyContent: "center", background: T.bg }} aria-busy="true" aria-label="Loading">
            <div style={{ display: "flex", gap: 6 }}>
                {[0, 1, 2].map(i => (
                    <span key={i} style={{ width: 7, height: 7, borderRadius: "50%", background: T.accent, opacity: 0.35, animation: `te-pl 1s ${i * 0.15}s ease-in-out infinite` }} />
                ))}
            </div>
            <style>{`@keyframes te-pl { 0%,100% { opacity:.25; transform:translateY(0) } 50% { opacity:.9; transform:translateY(-3px) } }`}</style>
        </div>
    );
}

const JT_PAGES = [
    { name: "Dashboard", lead: "How am I doing overall, and what do I hold right now?", points: [
        "Total P&L adds cash and futures, realised and open, next to your equity curve.",
        "Open holdings use end-of-day prices. Click a column header to sort, and click a row to see its lots.",
        "Needs attention lists stops hit, targets reached, trades without a stop and trades you have not reviewed.",
    ] },
    { name: "Portfolio Health", lead: "Is what I hold in good shape?", points: [
        "A 0–100 score built from diversification, trend, industry tailwind and quality.",
        "What to review lists holdings that broke their 200 DMA, sit in lagging industries, are oversized or look stretched.",
        "Sector weights, P/E, ROE, ROCE, debt, yield and beta are compared with the Nifty 500.",
    ] },
    { name: "Trade Journal", lead: "What exactly did I buy and sell?", points: [
        "Add trade logs a buy. Edit an open trade to record the sell.",
        "Filter by status, financial year and setup, or switch to By stock. Click a trade to see its plan and review.",
        "Import CSV brings in your history. Export CSV downloads the trades in the current view.",
    ] },
    { name: "Futures Journal", lead: "How are my futures trades doing?", points: [
        "Log long and short stock and index futures with lots and expiry.",
        "Open contracts are marked to the latest NSE F&O closing price.",
    ] },
    { name: "Analytics", lead: "Where do my results come from?", points: [
        "Pick all time, the last 12 months or one financial year. Every figure on the page follows.",
        "See results by month, by day, by holding period, by setup and by mistake.",
        "Analytics only count closed trades, so record your exits first.",
    ] },
    { name: "Capital Gains", lead: "How much have I realised in each financial year?", points: [
        "Gains are grouped by sell date into April to March financial years, and into the five Schedule CG periods.",
        "Short term (365 days or fewer), long term and same-day trades are kept apart.",
        "The tax figure is an estimate. Check it against your broker statement.",
    ] },
    { name: "Funds & XIRR", lead: "What is my true annualised return?", points: [
        "Log deposits, withdrawals and charges & taxes, tagged by broker.",
        "XIRR is shown for all time and for the last 1, 3 and 5 years.",
        "Use the template and Import CSV to load many entries at once.",
    ] },
    { name: "Dividends", lead: "How much income have I received?", points: [
        "Log each dividend credit. The financial year is filled in for you.",
        "Click a year in the chart to filter the table.",
        "Use the template and Import CSV for bulk entry.",
    ] },
];

const JT_GLOSSARY = [
    ["Win rate", "Closed trades that made a profit, divided by all closed trades."],
    ["Reward / risk", "Average winning amount divided by average losing amount. Above 1 means your wins are larger than your losses."],
    ["Profit factor", "Total profit from winners divided by total loss from losers. Above 1 means you are profitable overall."],
    ["Avg gain, avg loss", "Average return of winning and losing trades, as a percentage of the amount invested in them."],
    ["Avg hold", "Average days a position is held, weighted by amount invested, shown separately for winners and losers."],
    ["Unrealised P&L", "Profit or loss on open holdings at the latest end-of-day price. Added to realised P&L to give Combined P&L."],
    ["Net invested", "Deposits minus withdrawals and charges."],
    ["XIRR", "Annualised return that accounts for the date of every deposit and withdrawal. Calculated the same way as Excel's XIRR."],
];

const JT_FAQ = [
    ["Why does a holding say Not priced?", "There is no end-of-day price for it yet. It is counted at cost until one arrives. Press Refresh prices on the Dashboard to check again."],
    ["Why is my XIRR blank?", "XIRR needs at least one deposit in Funds & XIRR and some trades. Open positions are valued at the latest end-of-day prices."],
    ["Are the prices real-time?", "No. Holdings use end-of-day closing prices, so they update once the day's market data is in."],
    ["Why is a trade missing from Capital Gains or Analytics?", "Only closed trades count. Open the trade, switch to the Sell tab and record the exit. Capital Gains places it in the financial year of the sell date."],
    ["Is Capital Gains my tax calculation?", "No. It is an estimate for planning. It applies loss set-off within the year, the yearly long-term exemption and 4% cess, but not brokerage, surcharge, 2018 grandfathering or losses brought forward. Confirm figures with your broker's tax P&L statement or a tax professional."],
    ["Can I sell only part of a position?", "Yes. Enter a sell quantity smaller than the quantity held and the trade splits into a closed row and an open row for the remainder."],
];

function jtGo(id) {
    const el = typeof document !== "undefined" ? document.getElementById(id) : null;
    if (!el) return;
    const reduce = typeof window !== "undefined" && window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
}

const JT_NAV = [
    ["jt-start", "Quick start"],
    ["jt-pages", "The pages"],
    ["jt-trades", "Recording trades"],
    ["jt-metrics", "Reading your numbers"],
    ["jt-faq", "Questions"],
];

function JournalTutorial({ T, onLogin }) {
    const [active, setActive] = useState("jt-start");
    useEffect(() => {
        if (typeof IntersectionObserver === "undefined") return undefined;
        const els = JT_NAV.map(([id]) => document.getElementById(id)).filter(Boolean);
        const io = new IntersectionObserver(entries => {
            const vis = entries.filter(e => e.isIntersecting).sort((x, y) => x.boundingClientRect.top - y.boundingClientRect.top);
            if (vis[0]) setActive(vis[0].target.id);
        }, { root: document.querySelector(".journal-main"), rootMargin: "-8% 0px -72% 0px", threshold: 0 });
        els.forEach(el => io.observe(el));
        return () => io.disconnect();
    }, []);

    const steps = [
        ["Log in or create a free account", "The Journal pages open as soon as you are logged in. Your trades are saved to your account."],
        ["Add your trades", <>Open <span className="jt-chip">Trade Journal</span> and choose <span className="jt-chip">Add Trade</span> for a single buy, or <span className="jt-chip">Import CSV</span> to bring in your history. Everything else is calculated from these trades.</>],
        ["Add your funds and dividends", <>In <span className="jt-chip">Funds &amp; XIRR</span> record deposits, withdrawals and charges. In <span className="jt-chip">Dividends</span> record dividend credits. Funds are needed for XIRR.</>],
        ["Refresh holdings and review", <>Open the <span className="jt-chip">Dashboard</span> and press <span className="jt-chip">Refresh</span> to load end-of-day prices. Then read <span className="jt-chip">Analytics</span> and <span className="jt-chip">Capital Gains</span>.</>],
    ];
    const csvRows = [
        ["Ticker", "Yes", "TATAMOTORS"],
        ["Entry date", "Yes", "13/03/2018 or 2018-03-13"],
        ["Buy qty", "Yes", "60"],
        ["Buy price", "Yes", "353.42"],
        ["Exit date", "No. Leave blank if the position is open.", "16/03/2018"],
        ["Sell qty", "No", "60"],
        ["Sell price", "No", "346.00"],
    ];
    const curveLine = "M0 262 C46 256 74 276 118 246 S178 222 222 236 S284 186 328 198 S392 146 436 158 S502 102 552 112 S608 56 660 40";
    return (
        <div className="jt-page-wrap">
            <section className="jt-hero">
                <svg className="jt-curve" viewBox="0 0 676 320" preserveAspectRatio="xMidYMid meet" aria-hidden="true" focusable="false">
                    <defs>
                        <linearGradient id="jtCurveFill" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor={T.green} stopOpacity="0.18" />
                            <stop offset="100%" stopColor={T.green} stopOpacity="0" />
                        </linearGradient>
                    </defs>
                    <line className="jt-curve-grid" x1="0" y1="80" x2="660" y2="80" />
                    <line className="jt-curve-grid" x1="0" y1="160" x2="660" y2="160" />
                    <line className="jt-curve-grid" x1="0" y1="240" x2="660" y2="240" />
                    <path d={curveLine + " L660 320 L0 320 Z"} fill="url(#jtCurveFill)" className="jt-curve-area" />
                    <path d={curveLine} pathLength="1" className="jt-curve-line" />
                    <circle cx="660" cy="40" r="5" className="jt-curve-dot" />
                </svg>
                <div className="jt-hero-copy">
                    <div className="journal-kicker-row"><span className="journal-kicker">TradeEdge trading journal</span></div>
                    <h1 className="jt-hero-title">Track. Analyze.<br />Improve. Repeat.</h1>
                    <p className="jt-hero-sub">
                        Log every trade, see your real P&amp;L, and let the numbers show you where your edge is.
                        Win rate, financial-year gains, holdings, XIRR and dividends, all in one place.
                    </p>
                    <div className="jt-hero-actions">
                        <button type="button" className="jt-btn jt-btn-primary" onClick={onLogin}>Start your edge today</button>
                        <button type="button" className="jt-btn jt-btn-ghost" onClick={onLogin}>Login</button>
                    </div>
                    <div className="jt-hero-note">Free to sign up. The Journal opens after you log in.</div>
                </div>
            </section>

            <div className="jt">
                <nav className="jt-rail" aria-label="Journal guide sections">
                    <div className="jt-rail-title">In this guide</div>
                    {JT_NAV.map(([id, label]) => (
                        <button key={id} type="button" className={active === id ? "active" : ""} onClick={() => { setActive(id); jtGo(id); }}>{label}</button>
                    ))}
                </nav>

                <article className="jt-main">
                    <header className="jt-intro">
                        <h2>How to use the Journal</h2>
                        <p className="jt-lede">
                            The Journal turns the trades you log into win rate, financial-year gains, live holdings,
                            annualised returns and dividend income. This guide takes you from your first entry to a
                            complete picture of your performance.
                        </p>
                    </header>

                    <section className="jt-sec" id="jt-start">
                        <h3 className="jt-sec-h">Quick start</h3>
                        <p className="jt-sec-sub">Four steps, in this order, give you accurate numbers on every page.</p>
                        <ol className="jt-steps">
                            {steps.map(([title, body], i) => (
                                <li key={title}>
                                    <span className="jt-step-n">Step {i + 1}</span>
                                    <div className="jt-step-t">{title}</div>
                                    <div className="jt-step-d">{body}</div>
                                </li>
                            ))}
                        </ol>
                    </section>

                    <section className="jt-sec" id="jt-pages">
                        <h3 className="jt-sec-h">The pages</h3>
                        <p className="jt-sec-sub">Each page answers one question about your trading. Use the Journal menu to move between them.</p>
                        <div className="jt-pages">
                            {JT_PAGES.map(p => (
                                <div className="jt-page" key={p.name}>
                                    <div className="jt-page-name">{p.name}</div>
                                    <div>
                                        <p className="jt-page-lead">{p.lead}</p>
                                        <ul className="jt-list">
                                            {p.points.map(pt => <li key={pt}>{pt}</li>)}
                                        </ul>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </section>

                    <section className="jt-sec" id="jt-trades">
                        <h3 className="jt-sec-h">Recording trades</h3>
                        <p className="jt-sec-sub">A trade is open until you record its sell. Closed trades feed Analytics, Capital Gains and realised P&amp;L.</p>
                        <div className="jt-trio">
                            <div className="jt-panel">
                                <div className="jt-panel-t">Buy</div>
                                <p>Choose Add Trade, then enter ticker, buy date, quantity and price. Ticker suggestions come from NSE listings. The auto-fill button beside the price can fetch the closing price for that date. Replace it with your contract-note price if it differs.</p>
                            </div>
                            <div className="jt-panel">
                                <div className="jt-panel-t">Sell</div>
                                <p>Click the edit icon on an open trade and switch to the Sell tab. Enter the sell date, quantity and price. A P&amp;L preview appears before you save, and you cannot sell more than you hold.</p>
                            </div>
                            <div className="jt-panel">
                                <div className="jt-panel-t">Partial sell</div>
                                <p>Sell fewer shares than you hold and the trade splits in two: a closed row for the quantity sold, and an open row for the remainder at the original buy price and date.</p>
                            </div>
                        </div>

                        <h4 className="jt-sub-h">Importing a CSV</h4>
                        <p className="jt-sec-sub" style={{ marginBottom: 14 }}>
                            Import CSV walks you through four steps: upload, map columns, preview, import. The importer guesses your column names, so check each one on the mapping step. Rows with problems are skipped and listed by row number. Comma- and semicolon-separated files both work, and a template is available to download.
                        </p>
                        <div className="jt-table-wrap">
                            <table className="jt-table">
                                <thead><tr><th>Column</th><th>Required</th><th>Example</th></tr></thead>
                                <tbody>
                                    {csvRows.map(r => (
                                        <tr key={r[0]}><td>{r[0]}</td><td>{r[1]}</td><td>{r[2]}</td></tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                        <div className="jt-note">
                            Use plain numbers without thousands separators. Import each file once, because duplicates are not detected.
                            For a partial exit, use two rows: the sold quantity with its exit details, and the remainder as an open row.
                        </div>
                    </section>

                    <section className="jt-sec" id="jt-metrics">
                        <h3 className="jt-sec-h">Reading your numbers</h3>
                        <p className="jt-sec-sub">The terms you will see across the Dashboard, Analytics and Funds &amp; XIRR.</p>
                        <dl className="jt-gloss">
                            {JT_GLOSSARY.map(([term, def]) => (
                                <div className="jt-gloss-row" key={term}>
                                    <dt>{term}</dt>
                                    <dd>{def}</dd>
                                </div>
                            ))}
                        </dl>
                    </section>

                    <section className="jt-sec" id="jt-faq">
                        <h3 className="jt-sec-h">Questions</h3>
                        <p className="jt-sec-sub">Quick answers to the things people check first.</p>
                        <div className="jt-faq">
                            {JT_FAQ.map(([q, a]) => (
                                <details className="jt-q" key={q}>
                                    <summary>{q}</summary>
                                    <p>{a}</p>
                                </details>
                            ))}
                        </div>
                    </section>

                    <div className="jt-cta">
                        <div>
                            <div className="jt-cta-t">Log your first trade</div>
                            <div className="jt-cta-d">Create a free account or log in to open your Journal.</div>
                        </div>
                        <div className="jt-hero-actions" style={{ margin: 0 }}>
                            <button type="button" className="jt-btn jt-btn-primary" onClick={onLogin}>Start your edge today</button>
                            <button type="button" className="jt-btn jt-btn-ghost" onClick={onLogin}>Login</button>
                        </div>
                    </div>
                </article>
            </div>
        </div>
    );
}

function JournalLandingPromo({ T, onLogin }) {
    return <JournalTutorial T={T} onLogin={onLogin} />;
}

const WT_FAQ = [
    ["How many watchlists can I create?", "Up to 25. The sidebar shows how many you have used, and the new-watchlist box is disabled once you reach the limit."],
    ["How do I find and add a stock?", "Type a ticker or company name into the Add ticker or company box and pick the match from the suggestions."],
    ["Can I reorder, rename or delete a watchlist?", "Yes. Drag the handle on a watchlist to reorder it, and use the rename and delete icons on the same row."],
    ["How do I keep a short list of favourites?", "Star the stocks you care about, then switch on the starred-only filter to see just those."],
    ["How do I update prices or take the data elsewhere?", "Use Refresh prices to update the table, and Export CSV to download it."],
];

const WT_NAV = [
    ["wt-start", "Quick start"],
    ["wt-faq", "Questions"],
];

function WatchlistLandingPromo({ T, onLogin }) {
    const [active, setActive] = useState("wt-start");
    useEffect(() => {
        if (typeof IntersectionObserver === "undefined") return undefined;
        const els = WT_NAV.map(([id]) => document.getElementById(id)).filter(Boolean);
        const io = new IntersectionObserver(entries => {
            const vis = entries.filter(e => e.isIntersecting).sort((x, y) => x.boundingClientRect.top - y.boundingClientRect.top);
            if (vis[0]) setActive(vis[0].target.id);
        }, { root: document.querySelector(".tab-promo-shell"), rootMargin: "-8% 0px -72% 0px", threshold: 0 });
        els.forEach(el => io.observe(el));
        return () => io.disconnect();
    }, []);

    const steps = [
        ["Log in or create a free account", "Your watchlists are saved to your account, so they are there on every device."],
        ["Create a watchlist", <>Type a name into the <span className="jt-chip">New watchlist</span> box in the sidebar and add it. You can keep up to 25, for example one per strategy or sector.</>],
        ["Add your stocks", <>Search by ticker or company name in <span className="jt-chip">Add ticker or company</span> and pick the match. The table fills in with prices, RS rating and signals.</>],
        ["Review and refine", <>Sort by RS rating, apply a quick filter, and click a row to open its detail panel. Star your best ideas and use <span className="jt-chip">Export CSV</span> to take the list with you.</>],
    ];
    const curveLine = "M0 262 C46 256 74 276 118 246 S178 222 222 236 S284 186 328 198 S392 146 436 158 S502 102 552 112 S608 56 660 40";

    return (
        <div className="jt-page-wrap">
            <section className="jt-hero">
                <svg className="jt-curve" viewBox="0 0 676 320" preserveAspectRatio="xMidYMid meet" aria-hidden="true" focusable="false">
                    <defs>
                        <linearGradient id="wtCurveFill" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor={T.green} stopOpacity="0.18" />
                            <stop offset="100%" stopColor={T.green} stopOpacity="0" />
                        </linearGradient>
                    </defs>
                    <line className="jt-curve-grid" x1="0" y1="80" x2="660" y2="80" />
                    <line className="jt-curve-grid" x1="0" y1="160" x2="660" y2="160" />
                    <line className="jt-curve-grid" x1="0" y1="240" x2="660" y2="240" />
                    <path d={curveLine + " L660 320 L0 320 Z"} fill="url(#wtCurveFill)" className="jt-curve-area" />
                    <path d={curveLine} pathLength="1" className="jt-curve-line" />
                    <circle cx="660" cy="40" r="5" className="jt-curve-dot" />
                </svg>
                <div className="jt-hero-copy">
                    <div className="journal-kicker-row"><span className="journal-kicker">TradeEdge watchlists</span></div>
                    <h1 className="jt-hero-title">Your watchlist,<br />organized.</h1>
                    <p className="jt-hero-sub">
                        Build watchlists, rank every stock by RS rating, spot Stage 2 leaders and breakout setups,
                        and follow company announcements, all in one place.
                    </p>
                    <div className="jt-hero-actions">
                        <button type="button" className="jt-btn jt-btn-primary" onClick={onLogin}>Start your edge today</button>
                        <button type="button" className="jt-btn jt-btn-ghost" onClick={onLogin}>Login</button>
                    </div>
                    <div className="jt-hero-note">Free to sign up. Watchlists open after you log in.</div>
                </div>
            </section>

            <div className="jt">
                <nav className="jt-rail" aria-label="Watchlist guide sections">
                    <div className="jt-rail-title">In this guide</div>
                    {WT_NAV.map(([id, label]) => (
                        <button key={id} type="button" className={active === id ? "active" : ""} onClick={() => { setActive(id); jtGo(id); }}>{label}</button>
                    ))}
                </nav>

                <article className="jt-main">
                    <header className="jt-intro">
                        <h2>How to use Watchlists</h2>
                        <p className="jt-lede">
                            A watchlist turns the stocks you follow into a ranked table of relative strength, trend stage and
                            setup signals, with the company detail and announcements one click away.
                        </p>
                    </header>

                    <section className="jt-sec" id="wt-start">
                        <h3 className="jt-sec-h">Quick start</h3>
                        <p className="jt-sec-sub">Four steps take you from an empty page to a ranked list.</p>
                        <ol className="jt-steps">
                            {steps.map(([title, body], i) => (
                                <li key={title}>
                                    <span className="jt-step-n">Step {i + 1}</span>
                                    <div className="jt-step-t">{title}</div>
                                    <div className="jt-step-d">{body}</div>
                                </li>
                            ))}
                        </ol>
                    </section>

                    <section className="jt-sec" id="wt-faq">
                        <h3 className="jt-sec-h">Questions</h3>
                        <p className="jt-sec-sub">Quick answers to the things people check first.</p>
                        <div className="jt-faq">
                            {WT_FAQ.map(([q, a]) => (
                                <details className="jt-q" key={q}>
                                    <summary>{q}</summary>
                                    <p>{a}</p>
                                </details>
                            ))}
                        </div>
                    </section>

                    <div className="jt-cta">
                        <div>
                            <div className="jt-cta-t">Build your first watchlist</div>
                            <div className="jt-cta-d">Create a free account or log in to start tracking your stocks.</div>
                        </div>
                        <div className="jt-hero-actions" style={{ margin: 0 }}>
                            <button type="button" className="jt-btn jt-btn-primary" onClick={onLogin}>Start your edge today</button>
                            <button type="button" className="jt-btn jt-btn-ghost" onClick={onLogin}>Login</button>
                        </div>
                    </div>
                </article>
            </div>
        </div>
    );
}

// Minimal stroke-icon set for stat cards — kept local (no icon lib dependency)
function StatGlyph({ type, size = 15 }) {
    const common = { width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2.1, strokeLinecap: "round", strokeLinejoin: "round" };
    switch (type) {
        case "pulse": // Net P&L
            return <svg {...common}><path d="M3 12h4l2.5-7L14 19l2.5-7H21" /></svg>;
        case "percent": // Win/Loss rate
            return <svg {...common}><circle cx="7" cy="7" r="2.5" /><circle cx="17" cy="17" r="2.5" /><path d="M17 7 7 17" /></svg>;
        case "trendUp": // Avg gain
            return <svg {...common}><path d="M4 16 10 10 14 14 20 6" /><path d="M14 6h6v6" /></svg>;
        case "trendDown": // Avg loss
            return <svg {...common}><path d="M4 8 10 14 14 10 20 18" /><path d="M14 18h6v-6" /></svg>;
        case "scale": // Reward/risk
            return <svg {...common}><path d="M12 3v18M7 7l-4 8a4 4 0 0 0 8 0zM17 7l-4 8a4 4 0 0 0 8 0z" /><path d="M5 7h14" /></svg>;
        case "wallet": // Portfolio value
            return <svg {...common}><rect x="3" y="6" width="18" height="13" rx="2" /><path d="M3 10h18" /><circle cx="16.5" cy="14.5" r="1" fill="currentColor" stroke="none" /></svg>;
        case "clock": // Avg hold
            return <svg {...common}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3.5 2" /></svg>;
        default:
            return null;
    }
}

function StatCardHead({ T, icon, label, tone = "neutral" }) {
    const bg = tone === "positive" ? T.posFill : tone === "negative" ? T.negFill : T.mutedFill;
    const fg = tone === "positive" ? T.pos : tone === "negative" ? T.neg : T.subtext;
    return (
        <div className="stat-card-head">
            <span className="stat-card-icon" style={{ background: bg, color: fg }}>
                <StatGlyph type={icon} />
            </span>
            <span className="stat-label">{label}</span>
        </div>
    );
}

const RUPEE = "\u20B9";

// The Journal pages live in JournalSuite.jsx.

//  PORTFOLIO (LIVE PRICES) 
// NOTE: Live intraday price overlay (previously multi-source Yahoo Finance
// fetching) has been removed. All current prices now come from bhav_copy
// (EOD data). See fetchBhavPrice/fetchBhavQuote below.

//  RELATIVE STRENGTH vs Nifty 500 
// Replicates Google Sheets formula:
// RS = (stock_today - stock_182dAgo)/stock_182dAgo - (nifty500_today - nifty500_182dAgo)/nifty500_182dAgo
// Uses Yahoo Finance historical data with 3-proxy fallback

async function fetchPriceAtDate(sym, daysAgo) {
    // Fetch enough history to cover daysAgo, plus a buffer for weekends/holidays
    const period = daysAgo + 30;
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${sym}?interval=1d&range=${period}d`;
    const proxies = [
        `https://api.allorigins.win/get?url=${encodeURIComponent(url)}`,
        `https://api.allorigins.win/get?url=${encodeURIComponent(url.replace("query1", "query2"))}`,
        `https://corsproxy.io/?${encodeURIComponent(url)}`,
    ];
    for (const proxy of proxies) {
        try {
            const res = await fetch(proxy, { signal: AbortSignal.timeout(12000) });
            if (!res.ok) continue;
            const raw = await res.json();
            const data = raw.contents ? JSON.parse(raw.contents) : raw;
            if (data?.chart?.error) continue;
            const result = data?.chart?.result?.[0];
            if (!result) continue;

            const timestamps = result.timestamp;
            const closes = result.indicators?.quote?.[0]?.close;
            const curPrice = result.meta?.regularMarketPrice;
            if (!timestamps || !closes || !curPrice) continue;

            // Find the close price closest to exactly `daysAgo` days back
            const targetTs = (Date.now() / 1000) - (daysAgo * 86400);
            let bestIdx = 0, bestDiff = Infinity;
            timestamps.forEach((ts, i) => {
                const diff = Math.abs(ts - targetTs);
                if (diff < bestDiff && closes[i] != null) { bestDiff = diff; bestIdx = i; }
            });

            const oldPrice = closes[bestIdx];
            if (!oldPrice) continue;
            return { curPrice, oldPrice };
        } catch { continue; }
    }
    return null;
}

// Nifty 500 on Yahoo Finance
// ^CRSLDX = Nifty 500, fallback to ^CNX500
const NIFTY500_SYMS = ["^CRSLDX", "^CNX500"];
let nifty500Cache = null;

async function fetchNifty500Return() {
    if (nifty500Cache !== null) return nifty500Cache;
    for (const sym of NIFTY500_SYMS) {
        const data = await fetchPriceAtDate(sym, 182);
        if (data?.oldPrice) {
            nifty500Cache = (data.curPrice - data.oldPrice) / data.oldPrice;
            return nifty500Cache;
        }
    }
    return null;
}

async function fetchRS(usedTicker) {
    try {
        const [stockData, niftyReturn] = await Promise.all([
            fetchPriceAtDate(usedTicker, 182),
            fetchNifty500Return(),
        ]);
        if (!stockData?.oldPrice || niftyReturn === null) return null;
        const stockReturn = (stockData.curPrice - stockData.oldPrice) / stockData.oldPrice;
        return stockReturn - niftyReturn;
    } catch { return null; }
}

//  BHAV COPY UTILITIES 
// Reads from the bhav_copy Supabase table populated by the fetch-bhav-copy
// edge function. Used as primary price source; Yahoo Finance is the fallback.

async function fetchBhavPrice(ticker) {
    // Returns { currentPrice, prevClose, open, high, low, volume, date, exchange }
    // Tries today first, then walks back up to 5 trading days (for weekends/holidays)
    const today = new Date();
    for (let daysBack = 0; daysBack < 6; daysBack++) {
        const d = new Date(today);
        d.setDate(d.getDate() - daysBack);
        if (d.getDay() === 0 || d.getDay() === 6) continue; // skip weekends
        // Build the date from LOCAL components, not toISOString() (which converts
        // to UTC and can shift the date back by a day for IST users before 5:30am).
        const isoDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        const url = `${SUPABASE_URL}/rest/v1/bhav_copy`
            + `?ticker=eq.${encodeURIComponent(ticker)}`
            + `&date=eq.${isoDate}`
            + `&order=exchange.asc`   // NSE first
            + `&limit=2`;
        try {
            const r = await fetch(url, {
                headers: {
                    "apikey": SUPABASE_ANON_KEY,
                    "Authorization": `Bearer ${SUPABASE_ANON_KEY}`,
                },
                signal: AbortSignal.timeout(5000),
            });
            if (!r.ok) continue;
            const rows = await r.json();
            if (!rows?.length) continue;
            // Prefer NSE row; fall back to BSE
            const row = rows.find(x => x.exchange === "NSE") || rows[0];
            return {
                currentPrice: Number(row.close),
                prevClose: row.prev_close ? Number(row.prev_close) : null,
                open: row.open ? Number(row.open) : null,
                high: row.high ? Number(row.high) : null,
                low: row.low ? Number(row.low) : null,
                volume: row.volume ? Number(row.volume) : null,
                date: row.date,
                exchange: row.exchange,
                name: ticker,
                source: "",
            };
        } catch { continue; }
    }
    return null;
}

async function fetchBhavPriceForDate(ticker, dateStr) {
    // Returns closing price for a specific date (for Capital Gains / Trade autofill)
    const url = `${SUPABASE_URL}/rest/v1/bhav_copy`
        + `?ticker=eq.${encodeURIComponent(ticker)}`
        + `&date=eq.${dateStr}`
        + `&order=exchange.asc&limit=2`;
    try {
        const r = await fetch(url, {
            headers: { "apikey": SUPABASE_ANON_KEY, "Authorization": `Bearer ${SUPABASE_ANON_KEY}` },
            signal: AbortSignal.timeout(5000),
        });
        if (!r.ok) return null;
        const rows = await r.json();
        if (!rows?.length) return null;
        const row = rows.find(x => x.exchange === "NSE") || rows[0];
        return Number(row.close);
    } catch { return null; }
}

async function fetchBhavQuote(ticker) {
    // bhav_copy only  live intraday overlay removed; this stays the single
    // source of truth for current price. fetchBhavPrice() already walks
    // back up to 5 trading days to cover weekends/holidays/not-yet-populated
    // EOD data.
    return fetchBhavPrice(ticker);
}



// Manual trigger: force=true bypasses the "already have rows" skip check



// BSE Bhav Copy trigger  calls fetch-bhav-copy-bse edge function

//  52-WEEK HIGH/LOW  BROWSER-SIDE FETCH 
// NSE & BSE block cloud/server IPs. We fetch directly from the user's browser
// (residential IP + real cookies) then parse and upsert to Supabase ourselves.

// Resolve the most recent trading day
function getLastTradingDay() {
    const d = new Date();
    // Before 7:30 PM IST (14:00 UTC) use previous day
    const utcMins = d.getUTCHours() * 60 + d.getUTCMinutes();
    if (utcMins < 840) d.setDate(d.getDate() - 1);
    while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() - 1);
    const yyyy = String(d.getFullYear());
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return { yyyy, mm, dd, dateISO: `${yyyy}-${mm}-${dd}` };
}

// CSV line parser (handles quoted fields)
function parseCSVLine52w(line) {
    const result = [];
    let cur = "", inQ = false;
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') { if (inQ && line[i + 1] === '"') { cur += '"'; i++; } else inQ = !inQ; }
        else if (ch === ',' && !inQ) { result.push(cur.trim()); cur = ""; }
        else cur += ch;
    }
    result.push(cur.trim());
    return result;
}

function normH(line) {
    return parseCSVLine52w(line).map(h => h.toUpperCase().replace(/[\s_"]/g, ""));
}

function toNum52w(v) {
    if (!v) return null;
    const n = parseFloat(String(v).replace(/,/g, ""));
    return isNaN(n) || n <= 0 ? null : n;
}

//  NSE: Download CSV via a CORS proxy approach 
// NSE archives require session cookies. We use a two-step fetch:
//   1. GET nseindia.com to establish session cookies (browser handles this automatically)
//   2. GET the CSV from nsearchives (same-site cookies are forwarded by browser)
// Note: fetch with credentials:"include" only works on same-origin or when server
// sends Access-Control-Allow-Credentials. NSE doesn't, so we use no-cors for the
// session-establishment step and rely on the browser's cookie jar.
async function fetchNse52wBrowser(dd, mm, yyyy, dateISO, onProgress) {
    const EQ = new Set(["EQ", "BE", "BZ", "SM", "ST"]);
    const now = new Date().toISOString();

    // NSE API route: api/reports endpoint (same as Download button on all-reports page)
    // The browser already has nseindia.com cookies from normal browsing.
    // We hit the api/reports endpoint which redirects to nsearchives with a signed URL.
    const archivesPayload = JSON.stringify([{
        name: "52 Week High Low Report",
        type: "archives",
        category: "capital-market",
        section: "equity",
    }]);
    const apiUrl = `https://www.nseindia.com/api/reports?archives=${encodeURIComponent(archivesPayload)}&date=${dd}-${mm}-${yyyy}&type=equity&mode=single`;

    // Also try direct archive URL as fallback
    const directUrl = `https://nsearchives.nseindia.com/content/cm/CM_52_wk_High_low_${dd}${mm}${yyyy}.csv`;

    onProgress?.("NSE: Establishing session...");

    // Step 1: Warm up NSE session (browser will store cookies)
    try {
        await fetch("https://www.nseindia.com/", { mode: "no-cors", credentials: "include" });
        await new Promise(r => setTimeout(r, 600));
        await fetch("https://www.nseindia.com/all-reports", { mode: "no-cors", credentials: "include" });
        await new Promise(r => setTimeout(r, 400));
    } catch (_) { /* session warm-up best-effort */ }

    onProgress?.("NSE: Downloading 52W H/L CSV...");

    // Step 2: Fetch the actual data with credentials
    let csvText = null;
    let usedUrl = "";

    for (const url of [apiUrl, directUrl]) {
        try {
            const res = await fetch(url, {
                credentials: "include",
                headers: {
                    "Accept": "text/csv,application/zip,application/octet-stream,*/*",
                    "Referer": "https://www.nseindia.com/all-reports",
                },
            });
            if (!res.ok) { console.log(`NSE ${url.slice(0, 80)}: HTTP ${res.status}`); continue; }

            const buf = await res.arrayBuffer();
            const peek = new TextDecoder().decode(buf.slice(0, 60)).toLowerCase();
            if (peek.startsWith("<!") || peek.includes("<html")) {
                console.log("NSE returned HTML (session not valid for this URL)");
                continue;
            }

            // Try unzip if it's a ZIP
            let text = null;
            if (peek.startsWith("pk\x03\x04") || buf.byteLength > 0 && new Uint8Array(buf)[0] === 0x50 && new Uint8Array(buf)[1] === 0x4B) {
                text = await unzip52w(buf);
            }
            if (!text) text = new TextDecoder().decode(buf);

            if (text && text.split("\n")[0].includes(",")) {
                csvText = text;
                usedUrl = url;
                break;
            }
        } catch (e) { console.warn("NSE fetch error:", e); }
    }

    if (!csvText) return { rows: [], urlUsed: "" };

    // Parse CSV
    const lines = csvText.replace(/^\uFEFF/, "").replace(/\r/g, "").trim().split("\n");
    if (lines.length < 2) return { rows: [], urlUsed: usedUrl };

    const headers = normH(lines[0]);
    console.log("NSE 52W headers:", headers.slice(0, 12).join("|"));

    const col = (...ns) => { for (const n of ns) { const i = headers.indexOf(n); if (i >= 0) return i; } return -1; };
    const iSym = col("SYMBOL", "TCKRSYMB");
    const iSer = col("SERIES", "SRSMSGNM");
    const iHigh = col("HIGH52WK", "HIGH52", "52WEEKHIGH", "HIGHPRIC", "H52", "WKHI", "52WHIGH");
    const iLow = col("LOW52WK", "LOW52", "52WEEKLOW", "LOWPRIC", "L52", "WKLO", "52WLOW");
    const iLTP = col("PREVCLOSE", "LTP", "CLOSE", "CLSPRIC", "LASTPRIC");

    console.log(`NSE cols: sym=${iSym} ser=${iSer} high=${iHigh} low=${iLow}`);
    if (iSym < 0 || (iHigh < 0 && iLow < 0)) {
        console.error("NSE: missing required columns. Headers:", headers.join("|"));
        return { rows: [], urlUsed: usedUrl };
    }

    const rows = [];
    for (let i = 1; i < lines.length; i++) {
        const line = lines[i].trim(); if (!line) continue;
        const c = parseCSVLine52w(line);
        const series = iSer >= 0 ? (c[iSer] ?? "").toUpperCase().trim() : "EQ";
        if (iSer >= 0 && !EQ.has(series)) continue;
        const ticker = (c[iSym] ?? "").trim().toUpperCase();
        if (!ticker) continue;
        const high52 = iHigh >= 0 ? toNum52w(c[iHigh]) : null;
        const low52 = iLow >= 0 ? toNum52w(c[iLow]) : null;
        if (!high52 && !low52) continue;
        rows.push({
            ticker, exchange: "NSE", date: dateISO,
            high_52w: high52, low_52w: low52,
            close: iLTP >= 0 ? toNum52w(c[iLTP]) : null,
            fetched_at: now,
        });
    }
    console.log(`NSE 52W parsed: ${rows.length} rows`);
    return { rows, urlUsed: usedUrl };
}

//  BSE: Scrape HighLow HTML page 
// bseindia.com serves the page in the browser fine; we fetch it with credentials.
async function fetchBse52wBrowser(dateISO, onProgress) {
    const now = new Date().toISOString();
    const rowMap = new Map(); // bse_code -> row

    for (const flag of ["H", "L"]) {
        onProgress?.(`BSE: Fetching 52W ${flag === "H" ? "Highs" : "Lows"}...`);
        const url = `https://www.bseindia.com/markets/equity/EQReports/HighLow.html?Flag=${flag}`;
        try {
            const res = await fetch(url, {
                credentials: "include",
                headers: { "Accept": "text/html,*/*", "Referer": "https://www.bseindia.com/" },
            });
            console.log(`BSE HTML flag=${flag}: HTTP ${res.status}`);
            if (!res.ok) continue;

            const html = await res.text();
            console.log(`BSE HTML size: ${html.length}`);
            if (html.length < 3000) { console.warn("BSE HTML too short  likely blocked"); continue; }

            // Parse the HTML table
            // BSE renders rows like:
            // <tr><td>544211</td><td><a href="...">ABGSEC</a></td><td>112.85</td><td>112.85</td>...</tr>
            const tagStrip = /<[^>]+>/g;
            const clean = s => s.replace(tagStrip, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#x27;/g, "'").trim();

            // Extract all <tr>...</tr> blocks
            const trRe = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
            let tr;
            let foundHeader = false;
            let parsed = 0;

            while ((tr = trRe.exec(html)) !== null) {
                const rowHtml = tr[1];
                // Extract <td> cells
                const cells = [];
                const tdRe = /<td[^>]*>([\s\S]*?)<\/td>/gi;
                let td;
                while ((td = tdRe.exec(rowHtml)) !== null) {
                    cells.push(clean(td[1]));
                }
                if (cells.length === 0) continue;

                // Detect header row
                const joined = cells.join("|").toLowerCase();
                if (!foundHeader && (joined.includes("security code") || joined.includes("52 week") || joined.includes("52week"))) {
                    foundHeader = true;
                    console.log(`BSE flag=${flag} header: ${cells.slice(0, 5).join(" | ")}`);
                    continue;
                }

                if (!foundHeader || cells.length < 3) continue;

                // Data row: cells[0]=SC_CODE (6-digit), cells[1]=name, cells[2]=LTP, cells[3]=52W value
                const code = cells[0]?.trim();
                if (!code || !/^\d{6}$/.test(code)) continue;

                const ltp = toNum52w(cells[2]);
                const hw52 = toNum52w(cells[3]);
                if (!hw52) continue;

                if (rowMap.has(code)) {
                    // Merge second flag's value
                    const existing = rowMap.get(code);
                    if (flag === "H") existing.high_52w = hw52;
                    else existing.low_52w = hw52;
                } else {
                    rowMap.set(code, {
                        ticker: code,
                        bse_code: code,
                        exchange: "BSE",
                        date: dateISO,
                        high_52w: flag === "H" ? hw52 : null,
                        low_52w: flag === "L" ? hw52 : null,
                        close: ltp,
                        fetched_at: now,
                    });
                    parsed++;
                }
            }
            console.log(`BSE flag=${flag}: ${parsed} new rows`);
        } catch (e) { console.warn(`BSE HTML flag=${flag} error:`, e); }
        await new Promise(r => setTimeout(r, 400));
    }

    const rows = [...rowMap.values()];
    console.log(`BSE 52W total: ${rows.length} rows`);
    return rows;
}

//  ZIP decompressor (browser-compatible) 
async function unzip52w(buf) {
    const b = new Uint8Array(buf);
    for (let i = 0; i < b.length - 30; i++) {
        if (b[i] !== 0x50 || b[i + 1] !== 0x4B || b[i + 2] !== 0x03 || b[i + 3] !== 0x04) continue;
        const method = b[i + 8] | (b[i + 9] << 8);
        const compSize = (b[i + 18] | (b[i + 19] << 8) | (b[i + 20] << 16) | (b[i + 21] << 24)) >>> 0;
        const nameLen = b[i + 26] | (b[i + 27] << 8);
        const extraLen = b[i + 28] | (b[i + 29] << 8);
        const dataAt = i + 30 + nameLen + extraLen;
        const fname = new TextDecoder().decode(b.slice(i + 30, i + 30 + nameLen));
        if (!fname.toLowerCase().endsWith(".csv")) continue;
        const data = b.slice(dataAt, dataAt + compSize);
        if (method === 0) return new TextDecoder().decode(data);
        if (method === 8) {
            try {
                const ds = new DecompressionStream("deflate-raw");
                const w = ds.writable.getWriter(); w.write(data); w.close();
                const chunks = [];
                const r = ds.readable.getReader();
                while (true) { const { done, value } = await r.read(); if (done) break; chunks.push(value); }
                const total = chunks.reduce((n, c) => n + c.length, 0);
                const out = new Uint8Array(total); let off = 0;
                for (const c of chunks) { out.set(c, off); off += c.length; }
                return new TextDecoder().decode(out);
            } catch (e) { console.error("Deflate error:", e); }
        }
    }
    return null;
}

//  Upsert rows to Supabase stock_52w 
async function upsert52wRows(rows, exchange, token) {
    if (!rows.length) return 0;
    const DB_COLS = new Set(["ticker", "exchange", "date", "high_52w", "low_52w", "close", "fetched_at"]);
    const clean = rows.map(r => Object.fromEntries(Object.entries(r).filter(([k]) => DB_COLS.has(k))));

    // Delete existing rows for this exchange first
    await fetch(`${SUPABASE_URL}/rest/v1/stock_52w?exchange=eq.${exchange}`, {
        method: "DELETE",
        headers: {
            "Content-Type": "application/json",
            apikey: SUPABASE_ANON_KEY,
            Authorization: `Bearer ${token || SUPABASE_ANON_KEY}`,
        },
    });

    let inserted = 0;
    for (let i = 0; i < clean.length; i += 500) {
        const batch = clean.slice(i, i + 500);
        const res = await fetch(`${SUPABASE_URL}/rest/v1/stock_52w`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Prefer": "return=minimal,count=exact",
                apikey: SUPABASE_ANON_KEY,
                Authorization: `Bearer ${token || SUPABASE_ANON_KEY}`,
            },
            body: JSON.stringify(batch),
        });
        if (res.ok) inserted += batch.length;
        else console.error(`Insert ${exchange} batch ${i}:`, await res.text());
    }
    return inserted;
}

//  Main browser-side 52W fetch orchestrator 
async function trigger52wFetch(authToken, onProgress) {
    const { yyyy, mm, dd, dateISO } = getLastTradingDay();
    onProgress?.(`Targeting ${dateISO}...`);

    // NSE
    const { rows: nseRows, urlUsed: nseUrl } =
        await fetchNse52wBrowser(dd, mm, yyyy, dateISO, onProgress);

    let nseInserted = 0;
    if (nseRows.length >= 50) {
        onProgress?.(`NSE: Saving ${nseRows.length} rows...`);
        nseInserted = await upsert52wRows(nseRows, "NSE", authToken);
    } else {
        console.warn(`NSE: only ${nseRows.length} rows  CORS blocked or holiday`);
    }

    // BSE
    const bseRows = await fetchBse52wBrowser(dateISO, onProgress);
    let bseInserted = 0;
    if (bseRows.length >= 10) {
        onProgress?.(`BSE: Saving ${bseRows.length} rows...`);
        bseInserted = await upsert52wRows(bseRows, "BSE", authToken);
    }

    return {
        date: dateISO,
        nse: { rows_parsed: nseRows.length, rows_inserted: nseInserted, url: nseUrl },
        bse: { rows_parsed: bseRows.length, rows_inserted: bseInserted },
        status: (nseInserted > 0 || bseInserted > 0) ? "success" : "unavailable",
    };
}

const DEMO_FUNDS = [
    { id: 1, date: "2018-03-12", amount: 100000, type: "deposit", dp: "ZERODHA", note: "Initial capital" },
    { id: 2, date: "2018-03-21", amount: 50000, type: "deposit", dp: "ZERODHA", note: "" },
    { id: 3, date: "2018-04-02", amount: 30000, type: "deposit", dp: "ZERODHA", note: "" },
    { id: 4, date: "2018-05-01", amount: 20000, type: "deposit", dp: "ZERODHA", note: "" },
];

//  NSE / BSE ANNOUNCEMENTS 


//  MODULE PLACEHOLDERS 


//  FINANCIALS MODULE 

// Popular NSE tickers for quick suggestions
let _cachedTickerIndex = null; // loaded from DB at runtime
let _cachedBseTickerIndex = null; // BSE ticker index loaded from bse_tickers

// Paginated fetch for the ticker index — Supabase caps each response at 1000 rows,
// so a single limit=5000 request silently returns only 1000. We page through all rows.
async function fetchAllTickerPages() {
    const PAGE = 1000;
    const base = `${SUPABASE_URL}/rest/v1/company_financials?select=ticker,name,nse_code,bse_code&order=nse_code.asc.nullslast`;
    const headers = { "Content-Type": "application/json", "apikey": SUPABASE_ANON_KEY, "Authorization": `Bearer ${SUPABASE_ANON_KEY}` };
    let all = [];
    for (let page = 0; page < 20; page++) {           // cap at 20 pages = 20 000 rows, more than enough
        const r = await fetch(`${base}&limit=${PAGE}&offset=${page * PAGE}`, { headers });
        if (!r.ok) break;
        const rows = await r.json();
        if (!Array.isArray(rows) || rows.length === 0) break;
        all = all.concat(rows);
        if (rows.length < PAGE) break;                 // last page
    }
    return all;
}

// Eagerly pre-load the ticker index so topbar autocomplete works immediately
// without waiting for the Fundamentals tab to open.
(async () => {
    try {
        const rows = await fetchAllTickerPages();
        if (!rows.length) return;
        _cachedTickerIndex = rows.map(row => ({
            sym: (row.ticker || "").toUpperCase(),
            name: (row.name || "").toLowerCase(),
            nse_code: (row.nse_code || "").trim().toUpperCase() || null,
            bse_code: (row.bse_code || "").trim().toUpperCase() || null,
        }));
    } catch { /* silently ignore — autocomplete falls back to per-keystroke fetch */ }
})();


function fmtN(val, suffix = "") {
    if (val == null || val === "") return "";
    const n = Number(val);
    if (isNaN(n)) return val;
    return n.toFixed(2) + suffix;
}
function pct(val) { return fmtN(val, "%"); }

// Simple SVG sparkline for bar charts

//  Shareholding Pattern Tab (defined OUTSIDE FinancialAnalyticsModule to prevent
// remount on search-input keystrokes  receives sym and T as props) 

//  CompanyDocumentsTab 
// Reads from `company_documents` table.
// Schema: { id, ticker, doc_type, url, title }
// Redesigned: flat unified list with a powerful keyword search bar.
// No mandatory categorisation  everything in one place, searchable instantly.
// 

//  DocGrid  professional card grid for CompanyDocumentsTab 

//  ConcallGrid  professional table-style quarter-grouped view 


//  Nifty 500 constituent tickers cache 
let _nifty500Cache = null; // Set<string> of tickers, null = not loaded yet

//  F&O (derivatives-eligible) symbols cache 
let _foCache = null; // Set<string> of NSE symbols, null = not loaded yet

//  Breadth module caches  survive tab navigation 
//  localStorage persistence helpers 
const _LS_BREADTH_KEY = "te_breadth_cache_v5";
const _LS_SECTOR_KEY = "te_sector_cache_v3";
const _LS_MAX_AGE_MS = 24 * 60 * 60 * 1000; // 24 h  localStorage TTL (stale-but-usable)

function _lsWrite(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* quota exceeded  ignore */ }
}
function _lsRead(key) {
    try { const s = localStorage.getItem(key); return s ? JSON.parse(s) : null; } catch { return null; }
}

let _breadthCache = {
    data: null,          // chart rows (market_breadth time series)
    range: null,         // which range "1Y" etc. the data covers
    industryMap: null,   // ticker -> industry, from company_financials (see MarketBreadthModule)
    cfRows: null,        // company_financials (tickermc/industry/name)
    cfRowsTime: null,    // when cfRows was last fetched
    latestDate: null,
    loadedAt: null,      // wall-clock time this cache was last populated
};
// Seed in-memory breadth cache from localStorage immediately (SWR: serve stale on first paint)
(function _seedBreadthCache() {
    const saved = _lsRead(_LS_BREADTH_KEY);
    // Only restore if: not expired AND has actual data rows (guards against poisoned empty cache)
    if (saved && saved.loadedAt && (Date.now() - saved.loadedAt) < _LS_MAX_AGE_MS
        && Array.isArray(saved.data) && saved.data.length > 0) {
        _breadthCache = { ..._breadthCache, ...saved };
    }
})();
// Cache TTL: 20 min  prevents empty RS arrays from being served after a DB update
const _BREADTH_CACHE_TTL_MS = 30 * 60 * 1000;

// Non-equity instruments (ETFs, bonds/NCDs, liquid/mutual-fund units) that
// occasionally show up in the underlying screens tables/views by ticker or
// company name. Every TechLens/Screens dataset (Market Leaders, Breakouts,
// Pullbacks, Trend Template, Chart Patterns) is filtered through this before
// being shown, via filterByUniverse() in ScreensModule.
// NSE tickers don't always spell these words out in full (e.g. "GROWWLIQID",
// "LIQGRWBEES" for liquid ETFs), so this matches on the common naming
// conventions rather than the literal words:
//   - ETF          → straight ETF match (also catches "IETF" suffixes)
//   - BEES         → NSE's "Benchmark Exchange Traded Scheme" suffix, used
//                     by nearly all its ETFs (NIFTYBEES, GOLDBEES, LIQGRWBEES...)
//   - LIQ          → liquid-fund tickers (LIQUIDADD, LIQUIDCASE, GROWWLIQID...)
//   - GSEC / SDL   → government-securities / state-development-loan ETFs
//   - BOND / NCD   → bond and non-convertible-debenture instruments
//   - MUTUAL       → mutual fund units
const _EXCLUDED_INSTRUMENT_PATTERNS = [/ETF/i, /BEES/i, /LIQ/i, /GSEC/i, /SDL/i, /BOND/i, /NCD/i, /MUTUAL/i, /MULTICAP/i, /GILT/i, /VALUE360/i, /MIDSMALL/i, /SMALL250/i, /EQUAL/i, /NIFTY500/i, /50/i, /100/i, /150/i, /200/i, /250/i, /300/i, /350/i, /400/i, /500/i, /NEXT/i];
function _isExcludedInstrument(row) {
    const ticker = row?.ticker || "";
    const name = row?.name || "";
    return _EXCLUDED_INSTRUMENT_PATTERNS.some(re => re.test(ticker) || re.test(name));
}

//  Screens-module SWR caches  survive tab navigation, persist across page loads 
// Pattern: serve stale data instantly on re-mount; revalidate silently in background if >TTL old.
const _SCREENS_CACHE_TTL_MS = 30 * 60 * 1000; // 30 min in-memory fresh window
const _LS_SCREENS_MAX_AGE_MS = 24 * 60 * 60 * 1000; // 24 h localStorage stale-but-usable window

let _screensMinerviniCache = { rows: null, loadedAt: null };
let _screensWeinsteinCache = { rows: null, loadedAt: null };
let _screensStockAnalyticsCache = { rows: null, loadedAt: null };

const _LS_SCR_MINERVINI = "te_scr_minervini_v1";
const _LS_SCR_WEINSTEIN = "te_scr_weinstein_v1";
const _LS_SCR_STOCKANALYTICS = "te_scr_stockanalytics_v1";

// In-flight promise refs — prevent duplicate concurrent fetches during prefetch + mount race
let _prefetchMinerviniPromise = null;
let _prefetchWeinsteinPromise = null;
let _prefetchStockAnalyticsPromise = null;

// Seed all screens caches from localStorage on module load (SWR: serve stale on first paint)
(function _seedScreensCaches() {
    const pairs = [
        [_LS_SCR_MINERVINI, v => { _screensMinerviniCache = v; }],
        [_LS_SCR_WEINSTEIN, v => { _screensWeinsteinCache = v; }],
        [_LS_SCR_STOCKANALYTICS, v => { _screensStockAnalyticsCache = v; }],
    ];
    pairs.forEach(([key, setter]) => {
        try {
            const s = localStorage.getItem(key);
            if (!s) return;
            const parsed = JSON.parse(s);
            if (parsed && parsed.loadedAt && (Date.now() - parsed.loadedAt) < _LS_SCREENS_MAX_AGE_MS
                && parsed.rows && parsed.rows.length > 0) {
                setter(parsed);
            }
        } catch { /* ignore */ }
    });
})();

function _lsWriteScreens(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* quota */ }
}

// ─── Top-nav search hotkey: "/" or Ctrl/⌘+K focuses the header search ────────
function NavSearchHotkey({ onPalette }) {
    const cb = useRef(onPalette);
    cb.current = onPalette;
    useEffect(() => {
        const onKey = (e) => {
            const t = e.target;
            const typing = t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
            const isSlash = e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey;
            const isK = (e.key === "k" || e.key === "K") && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey;
            if (isK && cb.current) { e.preventDefault(); cb.current(); return; }
            if ((isSlash && !typing) || isK) {
                const input = document.querySelector(".top-nav-search-input");
                if (input && input.offsetParent !== null) { e.preventDefault(); input.focus(); input.select(); }
            }
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, []);
    return null;
}

// ─── Background prefetch helpers ─────────────────────────────────────────────
// The old Breakout / Pivot / VolBreak / Pullback RPC-backed fetches have been
// replaced by direct reads of the 9 dedicated screens tables (pullback_to_50dma,
// pivot_retest, shallow_pullback, weekly_pullback, volume_dryup_pullback,
// volume_breakout, high_52w_breakout, pivot_breakout, rs_rating_leaders) via
// SCREENS_TABLE_FETCHERS, defined further below alongside _makeScreensTableFetcher.

// minervini_screen is a plain table (refreshed daily by the sync pipeline),
// not an RPC — fetch directly via PostgREST, same SWR cache/localStorage/
// in-flight-promise pattern as the other screens above.
function _prefetchScreensMinervini() {
    if (_screensMinerviniCache.rows && _screensMinerviniCache.rows.length > 0 &&
        _screensMinerviniCache.loadedAt && (Date.now() - _screensMinerviniCache.loadedAt) < _SCREENS_CACHE_TTL_MS) {
        return Promise.resolve(_screensMinerviniCache.rows);
    }
    if (_prefetchMinerviniPromise) return _prefetchMinerviniPromise;
    _prefetchMinerviniPromise = (async () => {
        try {
            const url = `${SUPABASE_URL}/rest/v1/minervini_screen?select=*&passes_all=eq.true&order=rs_rating.desc&limit=500`;
            const r = await fetch(url, {
                headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
            });
            const rows = await r.json();
            if (!Array.isArray(rows)) throw new Error(rows?.message || "minervini_screen returned a non-array response");
            const cache = { rows, loadedAt: Date.now() };
            _screensMinerviniCache = cache;
            _lsWriteScreens(_LS_SCR_MINERVINI, cache);
            return rows;
        } catch (e) { console.warn("[prefetch] Minervini failed:", e); return []; }
        finally { _prefetchMinerviniPromise = null; }
    })();
    return _prefetchMinerviniPromise;
}

// weinstein_stages is a plain table (one row per ticker, refreshed daily by
// refresh_weinstein_stages(), latest date only — see weinstein_stages_v2.sql),
// not an RPC — fetch directly via PostgREST, same SWR cache/localStorage/
// in-flight-promise pattern as minervini_screen above. Tier-I ("Legend Buy")
// and Tier-II ("Near Breakout") are both derived client-side from this single
// fetch (see dWeinsteinTier1 / dWeinsteinTier2 in ScreensModule) rather than
// two separate network calls.
function _prefetchScreensWeinstein() {
    if (_screensWeinsteinCache.rows && _screensWeinsteinCache.rows.length > 0 &&
        _screensWeinsteinCache.loadedAt && (Date.now() - _screensWeinsteinCache.loadedAt) < _SCREENS_CACHE_TTL_MS) {
        return Promise.resolve(_screensWeinsteinCache.rows);
    }
    if (_prefetchWeinsteinPromise) return _prefetchWeinsteinPromise;
    _prefetchWeinsteinPromise = (async () => {
        try {
            const url = `${SUPABASE_URL}/rest/v1/weinstein_stages?select=*&market_cap_cr=gte.500&order=rs_rating.desc.nullslast&limit=2000`;
            const r = await fetch(url, {
                headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
            });
            const rows = await r.json();
            if (!Array.isArray(rows)) throw new Error(rows?.message || "weinstein_stages returned a non-array response");
            const cache = { rows, loadedAt: Date.now() };
            _screensWeinsteinCache = cache;
            _lsWriteScreens(_LS_SCR_WEINSTEIN, cache);
            return rows;
        } catch (e) { console.warn("[prefetch] Weinstein failed:", e); return []; }
        finally { _prefetchWeinsteinPromise = null; }
    })();
    return _prefetchWeinsteinPromise;
}

// stock_analytics is a materialized view already carrying rs_rating, rs_3m/6m/12m,
// ret_3m/6m/12m, close, and a precomputed `screens` text[] tag column (e.g.
// "RS Leader", "RS 3M Leader", "Multi-TF RS" — see stock_analytics_v2.sql). The
// Market Leaders scans below used to go through the shared BreadthDataContext
// (topRS/rsRating, itself several RPC calls); fetching stock_analytics directly
// is one request and the tagging logic lives in one place (the view) instead of
// being duplicated in both SQL and JS. market_cap_cr >= 500 is already applied
// inside the view definition, so no extra filter is needed here.
function _prefetchScreensStockAnalytics() {
    if (_screensStockAnalyticsCache.rows && _screensStockAnalyticsCache.rows.length > 0 &&
        _screensStockAnalyticsCache.loadedAt && (Date.now() - _screensStockAnalyticsCache.loadedAt) < _SCREENS_CACHE_TTL_MS) {
        return Promise.resolve(_screensStockAnalyticsCache.rows);
    }
    if (_prefetchStockAnalyticsPromise) return _prefetchStockAnalyticsPromise;
    _prefetchStockAnalyticsPromise = (async () => {
        try {
            const url = `${SUPABASE_URL}/rest/v1/stock_analytics?select=*&order=rs_rating.desc.nullslast&limit=3000`;
            const r = await fetch(url, {
                headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
            });
            const rows = await r.json();
            if (!Array.isArray(rows)) throw new Error(rows?.message || "stock_analytics returned a non-array response");
            const cache = { rows, loadedAt: Date.now() };
            _screensStockAnalyticsCache = cache;
            _lsWriteScreens(_LS_SCR_STOCKANALYTICS, cache);
            return rows;
        } catch (e) { console.warn("[prefetch] stock_analytics failed:", e); return []; }
        finally { _prefetchStockAnalyticsPromise = null; }
    })();
    return _prefetchStockAnalyticsPromise;
}

// ─── Dedicated screens tables (pullback_to_50dma, pivot_retest, shallow_pullback,
// weekly_pullback, volume_dryup_pullback, volume_breakout, high_52w_breakout,
// pivot_breakout, rs_rating_leaders) ─────────────────────────────────────────
// Each of these is now a plain, pre-computed Supabase table refreshed daily by
// the sync pipeline (server-side filtering/joining already applied — the rows
// returned already satisfy that screen's criteria), so every one of them uses
// the exact same fetch → SWR-cache → localStorage-seed → in-flight-promise
// pattern as minervini_screen / weinstein_stages above. This factory just
// parameterizes that pattern by table name so we don't repeat it 9 times.
function _makeScreensTableFetcher(tableName, lsKey, query) {
    let cache = { rows: null, loadedAt: null };
    try {
        const s = localStorage.getItem(lsKey);
        if (s) {
            const parsed = JSON.parse(s);
            if (parsed?.loadedAt && (Date.now() - parsed.loadedAt) < _LS_SCREENS_MAX_AGE_MS
                && parsed.rows && parsed.rows.length > 0) {
                cache = parsed;
            }
        }
    } catch { /* ignore */ }
    let inflight = null;
    const fetchRows = () => {
        if (cache.rows && cache.rows.length > 0 && cache.loadedAt && (Date.now() - cache.loadedAt) < _SCREENS_CACHE_TTL_MS) {
            return Promise.resolve(cache.rows);
        }
        if (inflight) return inflight;
        inflight = (async () => {
            try {
                const url = `${SUPABASE_URL}/rest/v1/${tableName}?${query}`;
                const r = await fetch(url, {
                    headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
                });
                const rows = await r.json();
                if (!Array.isArray(rows)) throw new Error(rows?.message || `${tableName} returned a non-array response`);
                cache = { rows, loadedAt: Date.now() };
                _lsWriteScreens(lsKey, cache);
                return rows;
            } catch (e) { console.warn(`[prefetch] ${tableName} failed:`, e); return []; }
            finally { inflight = null; }
        })();
        return inflight;
    };
    return { fetch: fetchRows, getCached: () => cache.rows || [] };
}

const SCREENS_TABLE_FETCHERS = {
    pb50dma: _makeScreensTableFetcher("pullback_to_50dma", "te_scr_pb50dma_v1", "select=*&order=rs_rating.desc.nullslast&limit=1000"),
    pivotRetest: _makeScreensTableFetcher("pivot_retest", "te_scr_pivotretest_v1", "select=*&order=pct_from_pivot.desc.nullslast&limit=2000"),
    pbShallow: _makeScreensTableFetcher("shallow_pullback", "te_scr_pbshallow_v1", "select=*&order=rs_rating.desc.nullslast&limit=1000"),
    pbWeekly: _makeScreensTableFetcher("weekly_pullback", "te_scr_pbweekly_v1", "select=*&order=rs_rating.desc.nullslast&limit=1000"),
    pbVolDryup: _makeScreensTableFetcher("volume_dryup_pullback", "te_scr_pbvoldryup_v1", "select=*&order=rs_rating.desc.nullslast&limit=1000"),
    volumeBreakout: _makeScreensTableFetcher("volume_breakout", "te_scr_volumebreakout_v1", "select=*&order=rel_vol.desc.nullslast&limit=1000"),
    high52wBreakout: _makeScreensTableFetcher("high_52w_breakout", "te_scr_high52wbreakout_v1", "select=*&order=rel_vol.desc.nullslast&limit=1000"),
    pivotBreakout: _makeScreensTableFetcher("pivot_breakout", "te_scr_pivotbreakout_v1", "select=*&order=breakout_pct.desc.nullslast&limit=2000"),
    rsRatingLeaders: _makeScreensTableFetcher("rs_rating_leaders", "te_scr_rsratingleaders_v1", "select=*&order=rs_rating.desc.nullslast&limit=1000"),
    // adx_di_screen: rows already filtered server-side (Mkt Cap > 500 Cr, Stage 2
    // trend, RS Rating > 75 or NULL, ADX > 20, DI+ > DI-, DI+ - DI- >= 5, ADX and
    // DI+ rising over 5 sessions, Close >= 85% of 52W High, Rel Vol > 1), same
    // fetch/cache pattern as the other dedicated screens tables above.
    adxDi: _makeScreensTableFetcher("adx_di_screen", "te_scr_adxdi_v1", "select=*&order=adx_change_5d.desc.nullslast,di_plus_change_5d.desc.nullslast,di_spread.desc.nullslast&limit=1000"),
    // rsi_momentum_screen: rows already filtered server-side (Mkt Cap > 500 Cr,
    // Stage 2 trend, RS Rating > 75 or NULL, 55 <= RSI(14) < 75, RSI rising vs
    // 5 sessions ago, Close >= 85% of 52W High, Rel Vol > 1), same fetch/cache
    // pattern as the other dedicated screens tables above.
    rsiMomentum: _makeScreensTableFetcher("rsi_momentum_screen", "te_scr_rsimomentum_v1", "select=*&order=rsi_change_5d.desc.nullslast,rsi.desc.nullslast&limit=1000"),
    // volume_momentum_screen: OBV/CMF volume-momentum scan, same fetch/cache
    // pattern as the other dedicated screens tables above.
    volumeMomentum: _makeScreensTableFetcher("volume_momentum_screen", "te_scr_volumemomentum_v1", "select=*&order=cmf_change_5d.desc.nullslast,obv_strength_20d.desc.nullslast,rel_vol.desc.nullslast&limit=1000"),
    // rs_improving: RS Rating today > RS Rating 1 week ago > RS Rating 2 weeks ago
    // (rows already filtered server-side against that criteria), ordered by the
    // 2-week RS change so the strongest improvers surface first.
    rsImproving: _makeScreensTableFetcher("rs_improving", "te_scr_rsimproving_v1", "select=*&order=rs_change_2w.desc.nullslast&limit=1000"),
    // fresh_breakout: close > 20D pivot high, close <= 103% of pivot, rel_vol >= 1.5,
    // SMA50 > SMA150 > SMA200 (Stage 2), RS Rating >= 70  all filtering already
    // done server-side, same pattern as the other 9 dedicated screens tables above.
    freshBreakout: _makeScreensTableFetcher("fresh_breakout", "te_scr_freshbreakout_v1", "select=*&order=pct_from_pivot.desc.nullslast&limit=1000"),
    // power_trend: Stage 2 leaders with strong relative strength across 3M/6M/12M
    // timeframes (rs_3m/rs_6m/rs_12m ratios + rs_rating already computed server-side),
    // same fetch/cache pattern as the other dedicated screens tables above.
    powerTrend: _makeScreensTableFetcher("power_trend", "te_scr_powertrend_v1", "select=*&order=rs_rating.desc.nullslast&limit=1000"),
    // stage2_early: early Stage-2 setups  close > SMA50, SMA50 > SMA150,
    // SMA150 >= SMA200, RS Rating > 50, RS Rating improving (rows already
    // filtered server-side), same fetch/cache pattern as the other dedicated
    // screens tables above.
    stage2Early: _makeScreensTableFetcher("stage2_early", "te_scr_stage2early_v1", "select=*&order=rs_rating.desc.nullslast&limit=1000"),
    // leadership_tight_base: RS > 80, Stage 2, 20D range <= 10%, tightening
    // (recent 10D range < prior 10D range) and volume contraction (recent 10D
    // avg volume < prior 10D avg volume)  all filtering already done server-
    // side, ordered so the tightest bases surface first.
    leadershipTightBase: _makeScreensTableFetcher("leadership_tight_base", "te_scr_leadershiptightbase_v1", "select=*&order=range_20d_pct.asc.nullslast&limit=1000"),
    // trend_template_7of8: relaxed Minervini Trend Template  stocks meeting at
    // least 7 of the 8 criteria (price > SMA150/200, SMA150 > SMA200, SMA200
    // rising ~1mo, SMA50 > SMA150/200, price > SMA50, price >= 25% above 52W
    // low, price within 25% of 52W high, RS Rating >= 70)  already filtered
    // server-side, same fetch/cache pattern as the other dedicated screens
    // tables above (unlike minervini_screen, this is a plain table fetch, no
    // passes_all query param needed).
    trendTemplate7of8: _makeScreensTableFetcher("trend_template_7of8", "te_scr_trendtemplate7of8_v1", "select=*&order=criteria_met.desc.nullslast,rs_rating.desc.nullslast&limit=1000"),
    // leadership_vcp: Volatility Contraction  20D  10D  5D  3D range
    // contraction plus volume contraction (vcp_score already computed server-
    // side), same dedicated-table fetch/cache pattern as leadership_tight_base.
    leadershipVcp: _makeScreensTableFetcher("leadership_vcp", "te_scr_leadershipvcp_v1", "select=*&order=vcp_score.desc.nullslast&limit=1000"),
    // leadership_near_breakout: Stage-2, RS > 80, tight 20D base (<=12%) that's
    // tightening (recent 10D range < prior 10D range), price below the 20D-high
    // pivot but within 5% of it, rel_vol >= 0.80 and volume not expanding
    // excessively  all filtering already done server-side, with breakout_score
    // (distance-from-pivot + RS + tightness, rolled up) computed server-side too,
    // same dedicated-table fetch/cache pattern as leadership_vcp.
    leadershipNearBreakout: _makeScreensTableFetcher("leadership_near_breakout", "te_scr_leadershipnearbreakout_v1", "select=*&order=breakout_score.desc.nullslast&limit=1000"),
    // leadership_weekly_tight: weekly-chart analog of the tight-base screens 
    // tightness measured week-over-week (range_4w_pct, prior/recent 2W range,
    // per-week ranges) plus volume contraction and RS, rolled into
    // weekly_tight_score server-side. Same dedicated-table fetch/cache pattern.
    leadershipWeeklyTight: _makeScreensTableFetcher("leadership_weekly_tight", "te_scr_leadershipweeklytight_v1", "select=*&order=weekly_tight_score.desc.nullslast&limit=1000"),
    // leadership_high_tight_flag: "high tight flag" pattern  a sharp prior
    // advance (advance_pct) followed by a shallow drawdown/consolidation
    // (drawdown_from_flag_high_pct, consolidation_range_pct) that's tightening
    // (recent 10D range < prior 10D range) on contracting volume, rolled up
    // server-side into high_tight_flag_score. Same dedicated-table fetch/cache pattern.
    leadershipHighTightFlag: _makeScreensTableFetcher("leadership_high_tight_flag", "te_scr_leadershiphightightflag_v1", "select=*&order=high_tight_flag_score.desc.nullslast&limit=1000"),
    // fresh_breakout_weekly: weekly-chart analog of fresh_breakout  close breaks
    // above a prior weekly breakout_level (pct_from_breakout, week_high/low,
    // weekly_rel_volume vs avg_volume_prior_10w already computed server-side),
    // same dedicated-table fetch/cache pattern as the other Breakouts screens.
    freshBreakoutWeekly: _makeScreensTableFetcher("fresh_breakout_weekly", "te_scr_freshbreakoutweekly_v1", "select=*&order=pct_from_breakout.desc.nullslast&limit=1000"),
    // fresh_gap_breakout: gap-up analog of fresh_breakout_weekly  weekly close
    // gaps above a prior weekly breakout_level (breakout_gap_pct, gap_above_base_pct,
    // current_vs_breakout_pct and current_volume_ratio_10w already computed
    // server-side), same dedicated-table fetch/cache pattern as the other
    // Breakouts screens tables above.
    freshGapBreakoutWeekly: _makeScreensTableFetcher("fresh_gap_breakout", "te_scr_freshgapbreakoutweekly_v1", "select=*&order=current_vs_breakout_pct.desc.nullslast&limit=1000"),
    // post_gap_tight_base: weekly-chart screen for names that gapped above a
    // prior weekly breakout_level (as in fresh_gap_breakout) and have since
    // been holding/tightening above that level for several weeks
    // (weeks_holding_above_breakout, base_range_8w_pct/12w_pct, current
    // 4W/8W range already computed server-side), same dedicated-table
    // fetch/cache pattern as the other Gap Screens tables above.
    postGapTightBaseWeekly: _makeScreensTableFetcher("post_gap_tight_base", "te_scr_postgaptightbaseweekly_v1", "select=*&order=breakout_score.desc.nullslast&limit=1000"),
    // post_gap_consolidation: weekly-chart screen for names that gapped above
    // a prior weekly breakout_level (as in fresh_gap_breakout) and have since
    // been consolidating above that level  the looser, base-forming analog
    // of post_gap_tight_base above (weeks_since_breakout, base_high_8w/
    // base_low_8w already computed server-side), same dedicated-table
    // fetch/cache pattern as the other Gap Screens tables above.
    postGapConsolidationWeekly: _makeScreensTableFetcher("post_gap_consolidation", "te_scr_postgapconsolidationweekly_v1", "select=*&order=breakout_score.desc.nullslast&limit=1000"),
    // post_gap_extended: weekly-chart screen for names that gapped above a
    // prior weekly breakout_level and have since run further from that level
    // than the tight-base/consolidation cousins above (current_vs_breakout_pct
    // stretched well beyond breakout, weeks_since_breakout already computed
    // server-side), same dedicated-table fetch/cache pattern as the other Gap
    // Screens tables above.
    postGapExtendedWeekly: _makeScreensTableFetcher("post_gap_extended", "te_scr_postgapextendedweekly_v1", "select=*&order=breakout_score.desc.nullslast&limit=1000"),
    // multiyear_high_breakout: close breaking out above its 3-year high
    // (high_3y, pct_from_high_3y already computed server-side, same Stage 2 /
    // RS shape as the other dedicated screens tables above).
    multiyearBreakout: _makeScreensTableFetcher("multiyear_high_breakout", "te_scr_multiyearbreakout_v1", "select=*&order=pct_from_high_3y.desc.nullslast&limit=1000"),
    // multiyear_breakout_pullback: broke out above a multi-year high
    // (historical_high/breakout_date/breakout_price) and has since pulled
    // back from that breakout (pullback_from_breakout, pct_to_high,
    // high_age_years already computed server-side), ordered shallowest-
    // pullback-first, same dedicated-table fetch/cache pattern as the
    // screens above.
    multiyearPullback: _makeScreensTableFetcher("multiyear_breakout_pullback", "te_scr_multiyearpullback_v1", "select=*&order=pullback_from_breakout.desc.nullslast&limit=1000"),
    // multiyear_high_soon: stocks still below a multi-year historical high
    // (historical_high/high_date/high_age_years) and approaching it
    // (pct_to_high, negative = % below the high, already computed server-side),
    // ordered closest-to-high-first, same dedicated-table fetch/cache pattern
    // as the other Breakouts screens tables above.
    multiyearHighSoon: _makeScreensTableFetcher("multiyear_high_soon", "te_scr_multiyearhighsoon_v1", "select=*&order=pct_to_high.desc.nullslast&limit=1000"),
    // weekly_breakout_soon: weekly-chart analog of Multiyear High Soon 
    // stocks still below their weekly_resistance level and approaching it
    // (pct_to_breakout, weekly_close, weekly_resistance, sma50/sma200,
    // rs_3m/6m/12m, ret_3m/6m/12m, high_52w, pct_from_high, market_cap_cr,
    // trend all already computed server-side), ordered closest-to-breakout
    // first, same dedicated-table fetch/cache pattern as the other Breakouts
    // screens tables above.
    // stage4_downtrend: Stage-4 declines (close below SMA50/150/200, weak RS,
    // falling 200 SMA) already filtered server-side, with bear_strength_score and
    // distance_from_sma50/200 computed server-side too. Ordered strongest-bear
    // first, then furthest below the 200 SMA, same fetch/cache pattern as above.
    stage4Downtrend: _makeScreensTableFetcher("stage4_downtrend", "te_scr_stage4downtrend_v1", "select=*&order=bear_strength_score.desc.nullslast,distance_from_sma200.asc.nullslast&limit=1000"),
    // fresh_breakdown: bearish mirror of fresh_breakout  close breaks below the
    // previous 20D low (previous_20d_low, breakdown_pct, sma20/sma50, volume vs
    // avg_volume_20d / volume_ratio and bearish_score already computed
    // server-side). Direct table fetch, strongest bearish score first, then the
    // deepest breakdown (most negative breakdown_pct).
    freshBreakdown: _makeScreensTableFetcher("fresh_breakdown", "te_scr_freshbreakdown_v1", "select=*&order=bearish_score.desc.nullslast,breakdown_pct.asc.nullslast&limit=1000"),
    // bearish_tight_base: bearish mirror of the tight-base setups  stocks coiling in
    // a tight base just above support (breakdown_level, distance_to_support_pct,
    // setup_status, base_range_pct, recent_range_2w_pct, volume_contraction_pct and
    // bearish_tight_score all computed server-side). Direct table fetch, highest
    // bearish_tight_score first, then closest to support.
    bearishTightBase: _makeScreensTableFetcher("bearish_tight_base", "te_scr_bearishtightbase_v1", "select=*&order=bearish_tight_score.desc.nullslast,distance_to_support_pct.asc.nullslast&limit=1000"),
    weeklyBreakoutSoon: _makeScreensTableFetcher("weekly_breakout_soon", "te_scr_weeklybreakoutsoon_v1", "select=*&order=pct_to_breakout.asc.nullslast&limit=1000"),
};

//  Pattern Filters  weekly candlestick pattern scans (Morning Star / Bullish
// Engulfing / Hammer) loaded directly from the `pattern_filters` Supabase table.
// Simple in-memory SWR cache per pattern, keyed by pattern code, so switching
// between the three sub-tabs (and navigating back/forth) doesn't re-fetch.
const _PATTERN_FILTER_TTL_MS = 10 * 60 * 1000;
const _patternFilterCache = {};   // { [pattern]: { rows, loadedAt } }
const _patternFilterInflight = {}; // { [pattern]: Promise }

function _fetchPatternFilters(pattern) {
    const cached = _patternFilterCache[pattern];
    if (cached && cached.rows && (Date.now() - cached.loadedAt) < _PATTERN_FILTER_TTL_MS) {
        return Promise.resolve(cached.rows);
    }
    if (_patternFilterInflight[pattern]) return _patternFilterInflight[pattern];
    _patternFilterInflight[pattern] = (async () => {
        try {
            const url = `${SUPABASE_URL}/rest/v1/pattern_filters?select=*&pattern=eq.${encodeURIComponent(pattern)}&order=week_end.desc,detected_at.desc&limit=300`;
            const r = await fetch(url, {
                headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` }
            });
            if (!r.ok) throw new Error(`pattern_filters fetch failed: ${r.status}`);
            const rows = await r.json();
            if (!Array.isArray(rows)) throw new Error("pattern_filters returned a non-array response");
            // Debug: if this logs 0 rows for a pattern you know has data in the SQL
            // editor, it's almost always RLS on pattern_filters blocking the anon
            // key (Postgres returns 200 + [] rather than an error in that case).
            console.debug(`[PatternFilter] ${pattern}: ${rows.length} rows`, { status: r.status, url });
            _patternFilterCache[pattern] = { rows, loadedAt: Date.now() };
            return rows;
        } finally {
            delete _patternFilterInflight[pattern];
        }
    })();
    return _patternFilterInflight[pattern];
}

// Pattern filter rows accumulate one row per stock per week; both the Screens
// preview cards and the full-screen PatternFilterModule only ever show the
// most recent detection week, so this helper is shared between them.
function _latestWeekPatternRows(rows) {
    if (!rows || !rows.length) return [];
    const maxWk = rows.reduce((m, r) => (r.week_end && (!m || r.week_end > m) ? r.week_end : m), null);
    return rows.filter(r => r.week_end === maxWk);
}


async function _loadNifty500() {
    if (_nifty500Cache !== null) return _nifty500Cache;
    try {
        const headers = { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` };
        const res = await fetch(`${SUPABASE_URL}/rest/v1/nifty_constituents?select=ticker&order=ticker.asc&limit=1000`, { headers });
        const rows = await res.json();
        // Supabase returns an error object (not array) when table/column is missing
        if (!Array.isArray(rows) || rows.length === 0) {
            console.warn("[Nifty500] fetch returned non-array or empty:", rows);
            return new Set(); // don't cache — allow retry on next navigation
        }
        _nifty500Cache = new Set(rows.map(r => r.ticker).filter(Boolean));
        console.log(`[Nifty500] loaded ${_nifty500Cache.size} constituents`);
    } catch (e) {
        console.warn("[Nifty500] fetch failed:", e);
        return new Set(); // don't cache — allow retry
    }
    return _nifty500Cache;
}

// F&O universe = symbols with active derivatives contracts, read from the
// v_fo_stocks view (symbol, company_name). Same failure semantics as
// _loadNifty500: an empty/failed fetch is NOT cached so the next navigation
// retries, and callers fall back to the full universe rather than a blank page.
async function _loadFO() {
    if (_foCache !== null) return _foCache;
    try {
        const headers = { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` };
        const res = await fetch(`${SUPABASE_URL}/rest/v1/v_fo_stocks?select=symbol&order=symbol.asc&limit=1000`, { headers });
        const rows = await res.json();
        if (!Array.isArray(rows) || rows.length === 0) {
            console.warn("[F&O] fetch returned non-array or empty:", rows);
            return new Set(); // don't cache — allow retry
        }
        _foCache = new Set(rows.map(r => r.symbol).filter(Boolean));
        console.log(`[F&O] loaded ${_foCache.size} symbols`);
    } catch (e) {
        console.warn("[F&O] fetch failed:", e);
        return new Set(); // don't cache — allow retry
    }
    return _foCache;
}

// 
//  STOCK PRICE CHART  Lightweight Charts (TradingView)  area + volume + SMA + RS
// 

// Load Lightweight Charts v4 from CDN once
let _lwcPromise = null;
function loadLightweightCharts() {
    if (_lwcPromise) return _lwcPromise;
    _lwcPromise = new Promise((resolve, reject) => {
        if (window.LightweightCharts) { resolve(window.LightweightCharts); return; }
        const s = document.createElement("script");
        s.src = "https://unpkg.com/lightweight-charts@4.1.3/dist/lightweight-charts.standalone.production.js";
        s.onload = () => resolve(window.LightweightCharts);
        s.onerror = () => { _lwcPromise = null; reject(new Error("LWC load failed")); };
        document.head.appendChild(s);
    });
    return _lwcPromise;
}

// "YYYY-MM-DD"  { year, month, day } business-day object LWC accepts natively
// This avoids ALL timezone/UTC issues that cause "Invalid Date"
function toBusinessDay(dateStr) {
    const [y, m, d] = dateStr.split("-").map(Number);
    return { year: y, month: m, day: d };
}

// Aggregate daily rows  weekly or monthly for area + volume + SMA series
// Aggregate daily rows  weekly (Monday-keyed). No daily/monthly needed.
function aggregatePriceRows(rows, freq) {
    if (freq === "daily") return rows;
    // weekly: group by ISO-week Monday
    const buckets = {};
    rows.forEach(r => {
        const d = new Date(r.date + "T12:00:00Z"); // noon UTC avoids DST shift
        const dow = d.getUTCDay(); // 0=Sun
        const offset = dow === 0 ? -6 : 1 - dow;
        const mon = new Date(d);
        mon.setUTCDate(d.getUTCDate() + offset);
        const key = mon.toISOString().slice(0, 10); // Monday YYYY-MM-DD
        if (!buckets[key]) {
            buckets[key] = { ...r, date: key };
        } else {
            buckets[key].close = r.close;          // last close of week
            buckets[key].volume = (buckets[key].volume || 0) + (r.volume || 0);
            buckets[key].sma20 = r.sma20;
            buckets[key].sma50 = r.sma50;
            buckets[key].sma150 = r.sma150;
            buckets[key].sma200 = r.sma200;
            buckets[key].rsRating = r.rsRating;
        }
    });
    return Object.values(buckets).sort((a, b) => (a.date < b.date ? -1 : 1));
}

function StockPriceChart({ sym, nseCode, T }) {
    const ticker = nseCode || sym;
    const [range, setRange] = useState("1Y");
    // Always weekly  no toggle needed
    const [rawData, setRawData] = useState([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");
    const [lwcReady, setLwcReady] = useState(!!window.LightweightCharts);

    // SMA toggles  50 & 200 ON by default
    const [showSma20, setShowSma20] = useState(false);
    const [showSma50, setShowSma50] = useState(true);
    const [showSma150, setShowSma150] = useState(false);
    const [showSma200, setShowSma200] = useState(true);

    const priceContainerRef = useRef(null);
    const rsContainerRef = useRef(null);
    const priceChartRef = useRef(null);
    const rsChartRef = useRef(null);
    const seriesRefs = useRef({});
    const roRefs = useRef([]);
    const tooltipRef = useRef(null);
    const chartWrapperRef = useRef(null);   // target for native Fullscreen API
    const topBarRef = useRef(null);   // measure top bar height in fullscreen
    const rsLabelRef = useRef(null);   // measure RS label bar height in fullscreen
    const [crosshairInfo, setCrosshairInfo] = useState(null);
    const [isFullscreen, setIsFullscreen] = useState(false);
    const [fsPriceH, setFsPriceH] = useState(380); // computed price chart height
    // Ref mirror of SMA toggles  always current inside stale closures (crosshair callback)
    const smaVisRef = useRef({ sma20: false, sma50: true, sma150: false, sma200: true });

    const isDark = T.bg !== THEMES.light.bg;
    const sans = "'IBM Plex Sans', system-ui, sans-serif";
    const mono = "'IBM Plex Mono', monospace";
    const RANGE_MONTHS = { "6M": 6, "1Y": 12, "3Y": 36, "5Y": 60 };

    //  Load LWC 
    useEffect(() => {
        loadLightweightCharts()
            .then(() => setLwcReady(true))
            .catch(() => setError("Failed to load chart library."));
    }, []);

    //  Fetch data  paginated to overcome Supabase row limits 
    useEffect(() => {
        if (!ticker) return;
        setLoading(true);
        setError("");

        const months = RANGE_MONTHS[range];
        const from = new Date();
        from.setMonth(from.getMonth() - months);
        from.setDate(from.getDate() - 14);          // 2-week buffer
        const fromStr = from.toISOString().slice(0, 10);
        const PAGE = 1000;                        // Supabase default max per request

        const hdr = { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` };

        // Fetch all pages of a Supabase table with Range header pagination
        const fetchAllPages = async (baseUrl) => {
            let allRows = [];
            let offset = 0;
            while (true) {
                const res = await fetch(`${baseUrl}&limit=${PAGE}&offset=${offset}`, {
                    headers: { ...hdr, "Range-Unit": "items", "Range": `${offset}-${offset + PAGE - 1}` },
                });
                const rows = await res.json();
                if (!Array.isArray(rows) || rows.length === 0) break;
                allRows = allRows.concat(rows);
                if (rows.length < PAGE) break;      // last page
                offset += PAGE;
            }
            return allRows;
        };

        const priceBase = `${SUPABASE_URL}/rest/v1/stock_prices_daily`
            + `?ticker=eq.${encodeURIComponent(ticker)}&exchange=eq.NSE`
            + `&date=gte.${fromStr}&select=date,close,volume&order=date.asc`;

        const indBase = `${SUPABASE_URL}/rest/v1/indicators`
            + `?ticker=eq.${encodeURIComponent(ticker)}&exchange=eq.NSE`
            + `&date=gte.${fromStr}&select=date,sma20,sma50,sma150,sma200,rs_3m&order=date.asc`;

        Promise.all([fetchAllPages(priceBase), fetchAllPages(indBase)])
            .then(([priceRows, indRows]) => {
                if (!Array.isArray(priceRows) || priceRows.length < 2) {
                    setError("No price data available.");
                    setRawData([]);
                    setLoading(false);
                    return;
                }
                const indMap = {};
                if (Array.isArray(indRows)) indRows.forEach(r => { if (r.date) indMap[r.date] = r; });

                const merged = priceRows.map(r => ({
                    date: r.date,
                    close: Number(r.close),
                    volume: Number(r.volume) || 0,
                    sma20: indMap[r.date]?.sma20 != null ? Number(indMap[r.date].sma20) : null,
                    sma50: indMap[r.date]?.sma50 != null ? Number(indMap[r.date].sma50) : null,
                    sma150: indMap[r.date]?.sma150 != null ? Number(indMap[r.date].sma150) : null,
                    sma200: indMap[r.date]?.sma200 != null ? Number(indMap[r.date].sma200) : null,
                    rsRating: indMap[r.date]?.rs_3m != null ? Number(indMap[r.date].rs_3m) : null,
                }));
                setRawData(merged);
                setLoading(false);
            }).catch(() => { setError("Failed to load chart data."); setLoading(false); });
    }, [ticker, range]);

    //  Always aggregate to weekly 
    const chartData = useMemo(() => aggregatePriceRows(rawData, "weekly"), [rawData]);

    //  Build / rebuild charts 
    useEffect(() => {
        if (!lwcReady || !priceContainerRef.current || !rsContainerRef.current || !chartData.length) return;
        const LWC = window.LightweightCharts;

        // Destroy previous
        if (priceChartRef.current) { priceChartRef.current.remove(); priceChartRef.current = null; }
        if (rsChartRef.current) { rsChartRef.current.remove(); rsChartRef.current = null; }
        roRefs.current.forEach(ro => ro.disconnect());
        roRefs.current = [];
        seriesRefs.current = {};

        const isUp = chartData[chartData.length - 1].close >= chartData[0].close;
        const lineColor = isUp ? (isDark ? "#34d399" : "#059669") : (isDark ? "#fb7185" : "#f43f5e");
        const areaTop = isUp ? (isDark ? "rgba(52,211,153,0.18)" : "rgba(5,150,105,0.12)")
            : (isDark ? "rgba(251,113,133,0.14)" : "rgba(244,63,94,0.08)");
        const textColor = isDark ? "#94a3b8" : "#64748b";
        const gridColor = isDark ? "rgba(255,255,255,0.04)" : "rgba(0,0,0,0.04)";
        const bgColor = isDark ? "#0c1525" : "#ffffff";
        const borderColor = isDark ? "#1a2d45" : "#e2e8f0";

        const sharedOpts = {
            layout: { background: { color: bgColor }, textColor, fontFamily: mono },
            grid: { vertLines: { color: gridColor }, horzLines: { color: gridColor } },
            crosshair: {
                mode: LWC.CrosshairMode.Normal,
                vertLine: { color: isDark ? "#4a6080" : "#94a3b8", width: 1, style: 2, labelBackgroundColor: isDark ? "#1a2d45" : "#475569" },
                horzLine: { color: isDark ? "#4a6080" : "#94a3b8", width: 1, style: 2, labelBackgroundColor: isDark ? "#1a2d45" : "#475569" },
            },
            handleScroll: true,
            handleScale: true,
        };

        //  PRICE CHART (logarithmic) 
        const priceChart = LWC.createChart(priceContainerRef.current, {
            ...sharedOpts,
            width: priceContainerRef.current.clientWidth,
            height: 380,
            rightPriceScale: {
                borderColor,
                scaleMargins: { top: 0.08, bottom: 0.24 },
                mode: 1,            // 1 = Logarithmic
            },
            timeScale: { borderColor, visible: false },
        });
        priceChartRef.current = priceChart;

        // Area series
        const areaSeries = priceChart.addAreaSeries({
            lineColor,
            topColor: areaTop,
            bottomColor: "transparent",
            lineWidth: 2,
            priceLineVisible: true,
            priceLineColor: lineColor,
            priceLineWidth: 1,
            priceLineStyle: 2,
            lastValueVisible: true,
            crosshairMarkerVisible: true,
        });
        areaSeries.setData(chartData.map(d => ({ time: toBusinessDay(d.date), value: d.close })));
        seriesRefs.current.area = areaSeries;

        // Volume histogram
        const volSeries = priceChart.addHistogramSeries({
            color: isDark ? "rgba(52,211,153,0.22)" : "rgba(5,150,105,0.15)",
            priceFormat: { type: "volume" },
            priceScaleId: "vol",
            lastValueVisible: false,
            priceLineVisible: false,
        });
        priceChart.priceScale("vol").applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
        volSeries.setData(chartData.map(d => ({ time: toBusinessDay(d.date), value: d.volume })));
        seriesRefs.current.volume = volSeries;

        // SMA lines
        const addSma = (key, color, title, visible) => {
            const s = priceChart.addLineSeries({
                color, lineWidth: 1, lineStyle: 0,
                priceScaleId: "right",
                lastValueVisible: false, priceLineVisible: false,
                title, crosshairMarkerVisible: false,
            });
            s.setData(chartData.filter(d => d[key] != null).map(d => ({ time: toBusinessDay(d.date), value: d[key] })));
            s.applyOptions({ visible });
            seriesRefs.current[key] = s;
        };
        addSma("sma20", "#f59e0b", "SMA20", showSma20);
        addSma("sma50", "#3b82f6", "SMA50", showSma50);
        addSma("sma150", "#a855f7", "SMA150", showSma150);
        addSma("sma200", "#f43f5e", "SMA200", showSma200);

        //  RS RELATIVE STRENGTH CHART (linear) 
        const rsChart = LWC.createChart(rsContainerRef.current, {
            ...sharedOpts,
            width: rsContainerRef.current.clientWidth,
            height: 130,
            rightPriceScale: { borderColor, scaleMargins: { top: 0.1, bottom: 0.1 } },
            timeScale: { borderColor, visible: true },
        });
        rsChartRef.current = rsChart;

        const rsSeries = rsChart.addAreaSeries({
            lineColor: "#6366f1",
            topColor: isDark ? "rgba(99,102,241,0.18)" : "rgba(99,102,241,0.10)",
            bottomColor: "transparent",
            lineWidth: 1.5,
            lastValueVisible: true,
            priceLineVisible: false,
            crosshairMarkerVisible: true,
            priceFormat: { type: "custom", formatter: v => v.toFixed(2) + "x" },
        });
        // Feed RS series the FULL date range  use NaN for missing values so
        // LWC's internal time-scale domain is identical to the price chart.
        // Without this, the RS chart's domain starts only at the first non-null
        // RS date, making it appear left-shifted relative to the price chart.
        const rsData = chartData.map(d => ({
            time: toBusinessDay(d.date),
            value: d.rsRating != null ? d.rsRating : NaN,
        }));
        rsSeries.setData(rsData);
        seriesRefs.current.rsRating = rsSeries;

        // Zero baseline  same full date range as price chart
        const zeroSeries = rsChart.addLineSeries({
            color: isDark ? "rgba(148,163,184,0.35)" : "rgba(100,116,139,0.30)",
            lineWidth: 1,
            lineStyle: 2,
            lastValueVisible: false,
            priceLineVisible: false,
            crosshairMarkerVisible: false,
            priceFormat: { type: "custom", formatter: () => "" },
        });
        const allPriceTimes = chartData.map(d => toBusinessDay(d.date));
        if (allPriceTimes.length >= 2) {
            zeroSeries.setData([
                { time: allPriceTimes[0], value: 0 },
                { time: allPriceTimes[allPriceTimes.length - 1], value: 0 },
            ]);
        }
        seriesRefs.current.rsZero = zeroSeries;

        //  Sync both charts  use logical range so bar-count alignment is exact
        // fitContent on price chart; then mirror its logical range to RS chart.
        priceChart.timeScale().fitContent();

        let syncing = false;
        const sync = (src, dst) => (logRange) => {
            if (syncing || !logRange) return;
            syncing = true;
            dst.timeScale().setVisibleLogicalRange(logRange);
            syncing = false;
        };
        priceChart.timeScale().subscribeVisibleLogicalRangeChange(sync(priceChart, rsChart));
        rsChart.timeScale().subscribeVisibleLogicalRangeChange(sync(rsChart, priceChart));

        // Initial sync  retry until price chart has rendered its logical range
        let alignAttempts = 0;
        const tryAlign = () => {
            const lr = priceChart.timeScale().getVisibleLogicalRange();
            if (lr) {
                rsChart.timeScale().setVisibleLogicalRange(lr);
            } else if (alignAttempts++ < 30) {
                setTimeout(tryAlign, 50);
            }
        };
        requestAnimationFrame(tryAlign);

        //  Crosshair tooltip 
        // Build a lookup map from date-string  chartData row for fast access
        const dataMap = {};
        chartData.forEach(d => { dataMap[d.date] = d; });

        const fmtBD = (bd) => {
            if (!bd || typeof bd !== "object") return "";
            const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
            return `${String(bd.day).padStart(2, "0")} ${months[bd.month - 1]} ${bd.year}`;
        };

        priceChart.subscribeCrosshairMove(param => {
            if (!param.time || !param.seriesData) {
                setCrosshairInfo(null);
                return;
            }
            // Get price from area series
            const areaVal = param.seriesData.get(areaSeries);
            const price = areaVal?.value ?? areaVal?.close ?? null;
            if (price == null) { setCrosshairInfo(null); return; }

            // Match the hovered date to chartData to pull SMAs
            const bd = param.time; // { year, month, day }
            const key = `${bd.year}-${String(bd.month).padStart(2, "0")}-${String(bd.day).padStart(2, "0")}`;
            const row = dataMap[key] || {};

            const s = seriesRefs.current;
            const vis = smaVisRef.current;
            setCrosshairInfo({
                date: fmtBD(bd),
                price,
                sma20: vis.sma20 ? row.sma20 : null,
                sma50: vis.sma50 ? row.sma50 : null,
                sma150: vis.sma150 ? row.sma150 : null,
                sma200: vis.sma200 ? row.sma200 : null,
                x: param.point?.x,
                y: param.point?.y,
            });
        });

        // Resize observers
        const addRO = (container, chart) => {
            const ro = new ResizeObserver(es => {
                if (!es[0]) return;
                const { width, height } = es[0].contentRect;
                chart.applyOptions({ width, ...(height > 0 ? { height } : {}) });
            });
            ro.observe(container);
            roRefs.current.push(ro);
        };
        addRO(priceContainerRef.current, priceChart);
        addRO(rsContainerRef.current, rsChart);

        return () => { roRefs.current.forEach(ro => ro.disconnect()); roRefs.current = []; };
    }, [lwcReady, chartData, isDark]);

    //  SMA visibility toggles 
    useEffect(() => {
        const s = seriesRefs.current;
        if (s.sma20) s.sma20.applyOptions({ visible: showSma20 });
        if (s.sma50) s.sma50.applyOptions({ visible: showSma50 });
        if (s.sma150) s.sma150.applyOptions({ visible: showSma150 });
        if (s.sma200) s.sma200.applyOptions({ visible: showSma200 });
        // Keep ref mirror current so the crosshair closure (which is stale) reads fresh values
        smaVisRef.current = { sma20: showSma20, sma50: showSma50, sma150: showSma150, sma200: showSma200 };
    }, [showSma20, showSma50, showSma150, showSma200]);

    //  Native Fullscreen API 
    const toggleFullscreen = useCallback(() => {
        const el = chartWrapperRef.current;
        if (!el) return;
        if (!document.fullscreenElement) {
            el.requestFullscreen().catch(() => { });
        } else {
            document.exitFullscreen().catch(() => { });
        }
    }, []);

    // Keep isFullscreen state in sync with browser fullscreen changes
    useEffect(() => {
        const onFsChange = () => setIsFullscreen(!!document.fullscreenElement);
        document.addEventListener("fullscreenchange", onFsChange);
        return () => document.removeEventListener("fullscreenchange", onFsChange);
    }, []);

    // When entering/exiting fullscreen, compute and push explicit pixel heights
    useEffect(() => {
        const t = setTimeout(() => {
            if (!priceChartRef.current || !rsChartRef.current) return;

            const rsH = isFullscreen ? 160 : 130;
            let priceH = 380;

            if (isFullscreen) {
                // screen.height is always the monitor height in fullscreen  reliable
                const screenH = window.screen.height;
                const topBarH = topBarRef.current?.offsetHeight || 48;
                const rsLabelH = rsLabelRef.current?.offsetHeight || 26;
                priceH = Math.max(screenH - topBarH - rsLabelH - rsH - 2, 300);
            }

            // 1. Push heights to React state  resizes the container divs
            setFsPriceH(priceH);

            // 2. After the DOM commit, tell LWC the new dimensions
            requestAnimationFrame(() => {
                requestAnimationFrame(() => {          // double-rAF ensures paint is done
                    const pc = priceContainerRef.current;
                    const rc = rsContainerRef.current;
                    if (!pc || !rc) return;
                    const w = pc.offsetWidth;
                    priceChartRef.current?.applyOptions({ width: w, height: priceH });
                    rsChartRef.current?.applyOptions({ width: w, height: rsH });
                    // Re-sync RS to price after resize
                    const lr = priceChartRef.current?.timeScale().getVisibleLogicalRange();
                    if (lr) rsChartRef.current?.timeScale().setVisibleLogicalRange(lr);
                });
            });
        }, 60);          // short delay  just enough for fullscreenchange to settle
        return () => clearTimeout(t);
    }, [isFullscreen]);

    //  Display values 
    const fmtPrice = v => v >= 1000 ? `${(v / 1000).toFixed(2)}K` : `${v.toFixed(2)}`;
    const lastClose = chartData.length ? chartData[chartData.length - 1].close : null;
    const firstClose = chartData.length ? chartData[0].close : null;
    const lastRS = chartData.length ? chartData[chartData.length - 1].rsRating : null;
    const pctChg = lastClose && firstClose ? ((lastClose - firstClose) / firstClose) * 100 : null;
    const isUp = pctChg != null ? pctChg >= 0 : true;
    const chgColor = isUp ? (isDark ? "#34d399" : "#059669") : (isDark ? "#fb7185" : "#f43f5e");

    const rangeBtn = (label, active, onClick) => (
        <button onClick={onClick} style={{
            padding: "3px 10px", fontSize: 11, fontWeight: 600, fontFamily: sans,
            border: `1px solid ${active ? (isDark ? "#34d399" : "#059669") : T.border}`,
            borderRadius: 6, cursor: "pointer", letterSpacing: ".04em",
            background: active ? (isDark ? "rgba(52,211,153,0.12)" : "rgba(5,150,105,0.08)") : "transparent",
            color: active ? (isDark ? "#34d399" : "#059669") : T.subtext,
            transition: "all .15s",
        }}>{label}</button>
    );
    const smaBtn = (label, active, onClick, color) => (
        <button onClick={onClick} style={{
            padding: "3px 10px", fontSize: 11, fontWeight: 600, fontFamily: sans,
            border: `1px solid ${active ? color : T.border}`,
            borderRadius: 6, cursor: "pointer",
            background: active ? color + (isDark ? "28" : "18") : "transparent",
            color: active ? color : T.subtext,
            transition: "all .15s",
        }}>{label}</button>
    );

    if (!ticker) return (
        <div style={{ padding: 60, textAlign: "center", color: T.muted, fontSize: 13, fontFamily: sans }}>
            Search a stock to view its price chart.
        </div>
    );

    return (
        <div ref={chartWrapperRef} style={{ padding: isFullscreen ? 0 : "16px 24px 12px", fontFamily: sans, background: T.bg, display: "flex", flexDirection: "column", gap: 0, height: isFullscreen ? "100dvh" : undefined, overflow: isFullscreen ? "hidden" : undefined }}>

            {/*  Top bar  */}
            <div ref={topBarRef} style={{
                display: "flex", alignItems: "flex-start", justifyContent: "space-between", flexWrap: "wrap", gap: 8,
                ...(isFullscreen
                    ? { padding: "10px 16px", borderBottom: `1px solid ${T.border}`, background: isDark ? "#0a1220" : "#f8fafc", flexShrink: 0, alignItems: "center" }
                    : { marginBottom: 12 })
            }}>
                {/* Price info */}
                <div>
                    <div style={{ fontSize: 11, color: T.subtext, marginBottom: 2, letterSpacing: ".05em", textTransform: "uppercase" }}>
                        {ticker}  NSE  Weekly  Log Scale
                    </div>
                    <div style={{ display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
                        {lastClose != null && (
                            <span style={{ fontSize: 20, fontWeight: 600, color: T.text, fontFamily: mono }}>
                                {fmtPrice(lastClose)}
                            </span>
                        )}
                        {pctChg != null && (
                            <span style={{ fontSize: 13, fontWeight: 600, color: chgColor }}>
                                {pctChg >= 0 ? "+" : ""}{pctChg.toFixed(2)}% ({range})
                            </span>
                        )}
                        {lastRS != null && (
                            <span style={{ fontSize: 12, color: "#6366f1", fontWeight: 600, fontFamily: mono }}>
                                RS {lastRS}
                            </span>
                        )}
                    </div>
                </div>

                {/* Controls  range + SMA only, no freq toggle */}
                <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                    <div style={{ display: "flex", gap: 3 }}>
                        {["6M", "1Y", "3Y", "5Y"].map(r => rangeBtn(r, range === r, () => setRange(r)))}
                    </div>
                    <div style={{ width: 1, height: 16, background: T.border }} />
                    <div style={{ display: "flex", gap: 3, alignItems: "center" }}>
                        <span style={{ fontSize: 11, color: T.muted, fontWeight: 600, letterSpacing: ".06em" }}>SMA</span>
                        {smaBtn("20", showSma20, () => setShowSma20(p => !p), "#f59e0b")}
                        {smaBtn("50", showSma50, () => setShowSma50(p => !p), "#3b82f6")}
                        {smaBtn("150", showSma150, () => setShowSma150(p => !p), "#a855f7")}
                        {smaBtn("200", showSma200, () => setShowSma200(p => !p), "#f43f5e")}
                    </div>
                    <div style={{ width: 1, height: 16, background: T.border }} />
                    {/* Fullscreen toggle */}
                    <button
                        onClick={toggleFullscreen}
                        title={isFullscreen ? "Exit Fullscreen" : "Fullscreen"}
                        style={{
                            display: "flex", alignItems: "center", justifyContent: "center",
                            width: 28, height: 28, borderRadius: 6, cursor: "pointer",
                            background: "transparent", border: `1px solid ${T.border}`,
                            color: T.subtext, transition: "all .15s",
                        }}
                        onMouseEnter={e => { e.currentTarget.style.borderColor = T.text; e.currentTarget.style.color = T.text; }}
                        onMouseLeave={e => { e.currentTarget.style.borderColor = T.border; e.currentTarget.style.color = T.subtext; }}
                    >
                        {isFullscreen ? (
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <polyline points="4 14 10 14 10 20" /><polyline points="20 10 14 10 14 4" />
                                <line x1="10" y1="14" x2="3" y2="21" /><line x1="21" y1="3" x2="14" y2="10" />
                            </svg>
                        ) : (
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <polyline points="15 3 21 3 21 9" /><polyline points="9 21 3 21 3 15" />
                                <line x1="21" y1="3" x2="14" y2="10" /><line x1="3" y1="21" x2="10" y2="14" />
                            </svg>
                        )}
                    </button>
                </div>
            </div>

            {/*  Charts wrapper  */}
            <div style={{ position: "relative", borderRadius: isFullscreen ? 0 : 6, overflow: "hidden", border: `1px solid ${isFullscreen ? "transparent" : T.border}`, background: isDark ? "#0c1525" : "#ffffff", display: "flex", flexDirection: "column" }}>
                {(loading || !lwcReady) && (
                    <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", gap: 10, color: T.muted, fontSize: 13, zIndex: 20, background: isDark ? "#0c1525" : "#ffffff" }}>
                        <div className="fin-spinner" /><span>Loading chart</span>
                    </div>
                )}
                {error && !loading && (
                    <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", color: T.neg, fontSize: 13, zIndex: 20 }}>
                        {error}
                    </div>
                )}

                {/*  Crosshair tooltip overlay  */}
                {crosshairInfo && (
                    <div ref={tooltipRef} style={{
                        position: "absolute",
                        top: 10,
                        left: (crosshairInfo.x != null && crosshairInfo.x > (priceContainerRef.current?.clientWidth || 0) / 2) ? 10 : "auto",
                        right: (crosshairInfo.x != null && crosshairInfo.x <= (priceContainerRef.current?.clientWidth || 0) / 2) ? 10 : "auto",
                        zIndex: 30,
                        background: isDark ? "rgba(12,21,37,0.93)" : "rgba(255,255,255,0.95)",
                        border: `1px solid ${isDark ? "#1a2d45" : "#e2e8f0"}`,
                        borderRadius: 6,
                        padding: "7px 11px",
                        pointerEvents: "none",
                        boxShadow: "0 2px 12px rgba(0,0,0,0.18)",
                        fontFamily: mono,
                        fontSize: 12,
                        lineHeight: 1.7,
                        minWidth: 150,
                    }}>
                        <div style={{ color: T.subtext, fontSize: 11, fontWeight: 600, letterSpacing: ".05em", marginBottom: 2 }}>{crosshairInfo.date}</div>
                        <div style={{ color: T.text, fontWeight: 600, fontSize: 13 }}>{fmtPrice(crosshairInfo.price)}</div>
                        {crosshairInfo.sma20 != null && <div style={{ color: "#f59e0b" }}>SMA20 &nbsp;{fmtPrice(crosshairInfo.sma20)}</div>}
                        {crosshairInfo.sma50 != null && <div style={{ color: "#3b82f6" }}>SMA50 &nbsp;{fmtPrice(crosshairInfo.sma50)}</div>}
                        {crosshairInfo.sma150 != null && <div style={{ color: "#a855f7" }}>SMA150 {fmtPrice(crosshairInfo.sma150)}</div>}
                        {crosshairInfo.sma200 != null && <div style={{ color: "#f43f5e" }}>SMA200 {fmtPrice(crosshairInfo.sma200)}</div>}
                    </div>
                )}

                <div ref={priceContainerRef} style={{ width: "100%", height: fsPriceH }} />

                <div ref={rsLabelRef} style={{ borderTop: `1px solid ${T.border}`, padding: "4px 12px", background: isDark ? "#0a1220" : "#f8fafc", display: "flex", alignItems: "center", gap: 6 }}>
                    <div style={{ width: 8, height: 8, borderRadius: "50%", background: "#6366f1", opacity: 0.85 }} />
                    <span style={{ fontSize: 11, fontWeight: 600, color: "#6366f1", letterSpacing: ".07em" }}>RELATIVE STRENGTH</span>
                    {lastRS != null && <span style={{ fontSize: 11, color: T.subtext, fontFamily: mono }}>Latest: {lastRS.toFixed(2)}x</span>}
                </div>

                <div ref={rsContainerRef} style={{ width: "100%", height: isFullscreen ? 160 : 130 }} />
            </div>
        </div>
    );
}



// ─── TickerPage mini chart helpers ───────────────────────────────────────────



// ─── Main TickerPage component ────────────────────────────────────────────────

//  MARKET BREADTH — data + industry map here; the UI lives in ./MarketBreadthView
// One 5-year history load (two parallel pages) covers every range, so switching
// 3M/6M/1Y/2Y/3Y/5Y is instant. A quick 1Y fetch paints first on a cold start.
const _BREADTH_COLS = [
    "date", "above_sma20", "above_sma50", "above_sma150", "above_sma200", "near_52w_high", "near_52w_low",
    ...["sma20", "sma50", "sma150", "sma200"].flatMap(s => ["large", "mid", "small"].map(c => `${c}_cap_above_${s}`)),
    ...["near_52w_high", "near_52w_low"].flatMap(s => ["large", "mid", "small"].map(c => `${c}_cap_${s}`)),
].join(",");

async function _fetchBreadthRows(fromDate, headers, signal, pages = 1) {
    const base = `${SUPABASE_URL}/rest/v1/market_breadth?exchange=eq.NSE&date=gte.${fromDate}&order=date.desc`;
    const getPage = async (offset, select) => {
        const r = await fetch(`${base}&limit=1000&offset=${offset}${select ? `&select=${select}` : ""}`, { headers, signal });
        if (r.status === 400 && select) return getPage(offset, null); // a cap column is missing -> take every column
        if (!r.ok) throw new Error(`market_breadth HTTP ${r.status}`);
        const j = await r.json();
        if (!Array.isArray(j)) throw new Error("market_breadth: bad response");
        return j;
    };
    const parts = await Promise.all(Array.from({ length: pages }, (_, i) => getPage(i * 1000, _BREADTH_COLS)));
    const seen = new Set();
    return parts.flat()
        .filter(r => r && r.date && r.above_sma20 != null && r.above_sma50 != null && r.above_sma150 != null && r.above_sma200 != null)
        .filter(r => (seen.has(r.date) ? false : (seen.add(r.date), true)))
        .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

async function _fetchIndustryMap(headers, signal) {
    const PAGE = 1000;
    const pages = await Promise.all([0, 1, 2, 3, 4, 5].map(i =>
        fetch(`${SUPABASE_URL}/rest/v1/company_financials?select=ticker,industry&industry=not.is.null&order=ticker.asc&limit=${PAGE}&offset=${i * PAGE}`, { headers, signal })
            .then(r => (r.ok ? r.json() : []))
            .catch(e => { if (e?.name === "AbortError") throw e; return []; })));
    const map = {};
    pages.forEach(p => Array.isArray(p) && p.forEach(r => { if (r?.ticker && r.industry) map[r.ticker] = r.industry; }));
    return map;
}

function MarketBreadthModule({ T, onDataReady }) {
    const [range, setRange] = useState("1Y");
    const seeded = !!(_breadthCache.data && _breadthCache.data.length > 0 && _breadthCache.industryMap);
    const [data, setData] = useState(() => (seeded ? _breadthCache.data : []));
    const [coverage, setCoverage] = useState(() => (seeded ? _breadthCache.range : null));
    const [loading, setLoading] = useState(!seeded);
    const [refreshing, setRefreshing] = useState(false);
    const [tick, setTick] = useState(0);
    const forceRef = useRef(false);

    useEffect(() => {
        const ctl = new AbortController();
        const sig = ctl.signal;
        const H = { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` };
        const force = forceRef.current;
        forceRef.current = false;
        (async () => {
            const has = !!(_breadthCache.data && _breadthCache.data.length);
            const fresh = has && _breadthCache.range === "5Y" && _breadthCache.industryMap
                && Date.now() - (_breadthCache.loadedAt || 0) < _BREADTH_CACHE_TTL_MS;
            if (has) {
                setData(_breadthCache.data); setCoverage(_breadthCache.range); setLoading(false);
                if (_breadthCache.industryMap && onDataReady) onDataReady({ industryMap: _breadthCache.industryMap, tablesLoading: false });
                if (fresh && !force) return;
                setRefreshing(true);
            } else {
                setLoading(true);
            }
            const fromDate = days => { const d = new Date(); d.setDate(d.getDate() - days); return d.toISOString().slice(0, 10); };
            try {
                // 1) cold start: a quick 1Y paint first
                if (!has) {
                    const quick = await _fetchBreadthRows(fromDate(370), H, sig, 1).catch(e => { if (e?.name === "AbortError") throw e; return []; });
                    if (quick.length) { setData(quick); setCoverage("1Y"); _breadthCache.data = quick; _breadthCache.range = "1Y"; }
                    setLoading(false);
                }
                // 2) full 5Y history (two pages in parallel) + the shared industry map
                const [rows, industryMap] = await Promise.all([
                    _fetchBreadthRows(fromDate(1835), H, sig, 2).catch(e => { if (e?.name === "AbortError") throw e; console.warn("[Breadth] history fetch failed:", e?.message); return null; }),
                    _fetchIndustryMap(H, sig).catch(e => { if (e?.name === "AbortError") throw e; return null; }),
                ]);
                if (rows && rows.length) {
                    _breadthCache.data = rows; _breadthCache.range = "5Y";
                    setData(rows); setCoverage("5Y");
                }
                if (industryMap && Object.keys(industryMap).length) _breadthCache.industryMap = industryMap;
                if (rows && rows.length) _breadthCache.loadedAt = Date.now();
                if (_breadthCache.data && _breadthCache.data.length) {
                    _lsWrite(_LS_BREADTH_KEY, {
                        data: _breadthCache.data, range: _breadthCache.range,
                        industryMap: _breadthCache.industryMap || {}, loadedAt: _breadthCache.loadedAt || Date.now(),
                    });
                }
                if (onDataReady) onDataReady({ industryMap: _breadthCache.industryMap || {}, tablesLoading: false });
            } catch (e) {
                if (e?.name !== "AbortError") console.warn("[Breadth] load failed:", e?.message);
            } finally {
                if (!sig.aborted) { setLoading(false); setRefreshing(false); }
            }
        })();
        return () => ctl.abort();
    }, [tick]); // eslint-disable-line react-hooks/exhaustive-deps

    const onRefresh = useCallback(() => { forceRef.current = true; setTick(t => t + 1); }, []);
    return (
        <MarketBreadthView T={T} rows={data} range={range} onRange={setRange}
            loading={loading} refreshing={refreshing} onRefresh={onRefresh} coverage={coverage} />
    );
}
/*  Design tokens (dark & light)  Premium Redesign  */
const DT = {
    bg: "#080c12",
    surface: "#0e1420",
    elevated: "#141b29",
    border: "rgba(99,131,179,0.12)",
    borderStrong: "rgba(99,131,179,0.22)",
    text: "#eef1f8",
    subtext: "#6b7d99",
    muted: "#7c8ba3",
    tableHead: "#0b1018",
    tableAlt: "rgba(255,255,255,0.013)",
    hover: "rgba(99,131,179,0.06)",
    pos: "#00d68f",
    neg: "#ff4d6d",
    posGlow: "rgba(0,214,143,0.14)",
    negGlow: "rgba(255,77,109,0.13)",
    accentA: "#00d68f",  // mint green
    accentB: "#818cf8",  // indigo
    accentC: "#fb923c",  // orange
    accentD: "#22d3ee",  // cyan
    accentE: "#f472b6",  // pink
    accentF: "#a78bfa",  // violet
    glassLine: "rgba(255,255,255,0.05)",
};

const LT = {
    bg: "#f1f4fa",
    surface: "#ffffff",
    elevated: "#f7f9fd",
    border: "rgba(15,30,60,0.08)",
    borderStrong: "rgba(15,30,60,0.15)",
    text: "#0c1120",
    subtext: "#4a5878",
    muted: "#64708a",
    tableHead: "#f3f6fb",
    tableAlt: "#fbfcff",
    hover: "rgba(15,30,60,0.035)",
    pos: "#00966b",
    neg: "#d92044",
    posGlow: "rgba(0,150,107,0.10)",
    negGlow: "rgba(217,32,68,0.09)",
    accentA: "#00966b",
    accentB: "#5b5ef4",
    accentC: "#d95f0d",
    accentD: "#0891b2",
    accentE: "#db2777",
    accentF: "#7c3aed",
    glassLine: "rgba(0,0,0,0.04)",
};

/*  Helpers  */
const fmtINR = (v) =>
    v == null ? null : `${Number(v).toLocaleString("en-IN", { maximumFractionDigits: 1 })}`;

const fmtPct = (v) =>
    v == null ? null : `${v >= 0 ? "+" : ""}${Number(v).toFixed(1)}%`;

// Shared CSV export for TechLens/Screens tables (ScreenDetailView,
// PatternFilterModule). Exports the full filtered/sorted row set, not just
// the current page. RFC4180-style escaping; UTF-8 BOM so Excel renders
// tickers/company names correctly.
function _csvEscapeCell(val) {
    const s = val == null ? "" : String(val);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function _downloadCsv(filename, headers, rows) {
    const lines = [headers.map(_csvEscapeCell).join(",")];
    for (const row of rows) lines.push(row.map(_csvEscapeCell).join(","));
    const blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    URL.revokeObjectURL(url);
}

/* 
   SCREEN DETAIL VIEW  full-screen overlay for a single screen
 */
const ALL_COLUMNS = [
    // { key: "industry", label: "Industry", defaultOn: true },
    { key: "close", label: "Price", defaultOn: true },
    // { key: "pct_from_52w_high", label: "From 52W High %", defaultOn: false },
    // { key: "pct_from_52w_low", label: "From 52W Low %", defaultOn: false },
    { key: "ret_3m", label: "Return 3M", defaultOn: true },
    { key: "ret_6m", label: "Return 6M", defaultOn: true },
    { key: "ret_12m", label: "Return 12M", defaultOn: true },
    { key: "rs_3m", label: "RS 3M", defaultOn: false },
    { key: "rs_6m", label: "RS 6M", defaultOn: false },
    { key: "rs_12m", label: "RS 12M", defaultOn: false },
    { key: "rs_rating", label: "RS Rating", defaultOn: true },
    // { key: "volume", label: "Volume", defaultOn: false },
    // { key: "volume_20ma", label: "Volume 20MA", defaultOn: false },
    { key: "rel_volume", label: "Rel Volume", defaultOn: true },
    { key: "sma50", label: "50 SMA", defaultOn: false },
    { key: "sma150", label: "150 SMA", defaultOn: false },
    { key: "sma200", label: "200 SMA", defaultOn: false },
    // { key: "stage_label", label: "Weinstein Stage", defaultOn: false },
    // { key: "mansfield_rs", label: "Mansfield RS", defaultOn: false },
    // { key: "mansfield_rs_slope", label: "Mansfield RS Slope", defaultOn: false },
    // { key: "sma150_slope_pct", label: "150 SMA Slope %", defaultOn: false },
    // { key: "breakout_level", label: "Breakout Level", defaultOn: false },
    // { key: "breakout_gap_pct", label: "Breakout Gap %", defaultOn: false },
    { key: "market_cap_cr", label: "Mkt Cap (Cr)", defaultOn: false },
    // { key: "pct_to_breakout", label: "% To Breakout", defaultOn: false },
    // { key: "adx", label: "ADX(14)", defaultOn: false },
    // { key: "di_plus", label: "DI+", defaultOn: false },
    // { key: "di_minus", label: "DI-", defaultOn: false },
    // { key: "di_spread", label: "DI Spread", defaultOn: false },
    // { key: "adx_change_5d", label: "ADX Chg (5D)", defaultOn: false },
    // { key: "di_plus_change_5d", label: "DI+ Chg (5D)", defaultOn: false },
    { key: "trend", label: "Trend Stage", defaultOn: false },
    // { key: "rsi", label: "RSI(14)", defaultOn: false },
    // { key: "rsi_5d_ago", label: "RSI 5D Ago", defaultOn: false },
    // { key: "rsi_change_5d", label: "RSI Chg (5D)", defaultOn: false },
    { key: "high_52w", label: "52W High", defaultOn: false },
    // { key: "obv_20d_change", label: "OBV 20D Chg", defaultOn: false },
    // { key: "obv_5d_change", label: "OBV 5D Chg", defaultOn: false },
    // { key: "obv_strength_20d", label: "OBV Strength (20D)", defaultOn: false },
    // { key: "cmf_21", label: "CMF(21)", defaultOn: false },
    // { key: "cmf_21_5d_ago", label: "CMF 5D Ago", defaultOn: false },
    // { key: "cmf_change_5d", label: "CMF Chg (5D)", defaultOn: false },
    // { key: "vcp_score", label: "VCP Score", defaultOn: false },
    // { key: "range_20d_pct", label: "20D Range %", defaultOn: false },
    // { key: "range_recent_10d_pct", label: "Recent 10D Range %", defaultOn: false },
    // { key: "range_5d_pct", label: "5D Range %", defaultOn: false },
    // { key: "range_3d_pct", label: "3D Range %", defaultOn: false },
    // { key: "volume_contraction_pct", label: "Volume Contraction %", defaultOn: false },
    // { key: "breakout_score", label: "Breakout Score", defaultOn: false },
    // { key: "pivot_20d", label: "20D Pivot", defaultOn: false },
    // { key: "distance_from_pivot_pct", label: "% From Pivot", defaultOn: false },
    // { key: "volume_change_pct", label: "Volume Change %", defaultOn: false },
    // { key: "weekly_tight_score", label: "Weekly Tight Score", defaultOn: false },
    // { key: "range_4w_pct", label: "4W Range %", defaultOn: false },
    // { key: "range_prior_2w_pct", label: "Prior 2W Range %", defaultOn: false },
    // { key: "range_recent_2w_pct", label: "Recent 2W Range %", defaultOn: false },
    // { key: "week_1_range_pct", label: "Week 1 Range %", defaultOn: false },
    // { key: "week_2_range_pct", label: "Week 2 Range %", defaultOn: false },
    // { key: "week_3_range_pct", label: "Week 3 Range %", defaultOn: false },
    // { key: "week_4_range_pct", label: "Week 4 Range %", defaultOn: false },
    // { key: "high_tight_flag_score", label: "High Tight Flag Score", defaultOn: false },
    // { key: "advance_pct", label: "Prior Advance %", defaultOn: false },
    // { key: "drawdown_from_flag_high_pct", label: "Drawdown From High %", defaultOn: false },
    // { key: "consolidation_range_pct", label: "Consolidation Range %", defaultOn: false },
    // { key: "range_prior_10d_pct", label: "Prior 10D Range %", defaultOn: false },
    // { key: "breakout_date", label: "Breakout Date", defaultOn: false },
    // { key: "historical_high", label: "Historical High", defaultOn: false },
    // { key: "pullback_from_breakout", label: "Pullback From Breakout %", defaultOn: false },
    // { key: "pct_to_high", label: "% To High", defaultOn: false },
    // { key: "high_age_years", label: "High Age (Yrs)", defaultOn: false },
    // { key: "high_date", label: "High Date", defaultOn: false },
    // { key: "distance_from_sma50", label: "% From 50 SMA", defaultOn: false },
    // { key: "distance_from_sma200", label: "% From 200 SMA", defaultOn: false },
    // { key: "sma200_20d_ago", label: "200 SMA (20D Ago)", defaultOn: false },
    // { key: "bear_strength_score", label: "Bear Strength", defaultOn: false },
    // { key: "sma20", label: "20 SMA", defaultOn: false },
    // { key: "previous_20d_low", label: "Prev 20D Low", defaultOn: false },
    // { key: "breakdown_pct", label: "Breakdown %", defaultOn: false },
    // { key: "bearish_score", label: "Bearish Score", defaultOn: false },
    // { key: "breakdown_level", label: "Breakdown Level", defaultOn: false },
    // { key: "distance_to_support_pct", label: "% To Support", defaultOn: false },
    // { key: "setup_status", label: "Setup Status", defaultOn: false },
    // { key: "base_range_pct", label: "Base Range %", defaultOn: false },
    // { key: "bearish_tight_score", label: "Bearish Tight Score", defaultOn: false },
];

// minervini_screen now carries ret_3m/ret_6m/ret_12m/volume/volume_20ma/rel_vol
// (rel_vol is normalized to rel_volume in the dMinervini mapping above), so these
// default-on columns match what the table actually has data for.
const MINERVINI_DEFAULT_COLS = ["close", "pct_from_52w_high", "pct_from_52w_low", "ret_3m", "ret_6m", "ret_12m", "rel_volume", "sma50", "sma150", "sma200"];

// weinstein_stages carries no ret_3m/6m/12m/volume history (it's a latest-date-
// only snapshot table, see weinstein_stages_v2.sql), so the default-on columns
// swap in the fields that table actually has: stage, RS trend, breakout level.
const WEINSTEIN_TIER1_DEFAULT_COLS = ["close", "stage_label", "mansfield_rs", "mansfield_rs_slope", "rs_rating", "sma150", "breakout_level", "market_cap_cr"];
const WEINSTEIN_TIER2_DEFAULT_COLS = ["close", "breakout_level", "pct_to_breakout", "rs_rating", "mansfield_rs_slope", "stage_label", "market_cap_cr"];

// adx_di_screen carries ADX/DI momentum fields instead of the usual
// ret_3m/6m/12m return history, so the default-on columns swap in the
// fields that screen actually has data for.
const ADX_DI_DEFAULT_COLS = ["close", "adx", "di_plus", "di_minus", "di_spread", "adx_change_5d", "rs_rating", "rel_volume", "market_cap_cr"];

// rsi_momentum_screen carries RSI momentum fields instead of the usual
// ADX/DI or return-history columns, so the default-on columns swap in the
// fields that screen actually has data for.
const RSI_MOMENTUM_DEFAULT_COLS = ["close", "rsi", "rsi_5d_ago", "rsi_change_5d", "rs_rating", "rel_volume", "market_cap_cr"];

// volume_momentum_screen carries OBV/CMF volume-momentum fields instead of
// the usual price-momentum columns, so the default-on columns swap in the
// fields that screen actually has data for.
const VOLUME_MOMENTUM_DEFAULT_COLS = ["close", "obv_strength_20d", "obv_5d_change", "cmf_21", "cmf_change_5d", "rs_rating", "rel_volume", "market_cap_cr"];

// stage4_downtrend carries SMA-distance and bear-strength fields (no volume /
// market cap / 52W-high data), so the default-on columns swap in the fields
// that screen actually has data for.
const STAGE4_DOWNTREND_DEFAULT_COLS = ["close", "ret_3m", "rs_rating", "rs_3m", "mansfield_rs", "sma50", "sma150", "sma200", "distance_from_sma50", "distance_from_sma200", "bear_strength_score"];

// fresh_breakdown carries the 20D-low breakdown fields plus SMA20/SMA50 and
// volume vs 20D average (no 150/200 SMA data), so the default-on columns swap in
// the fields that screen actually has data for.
const FRESH_BREAKDOWN_DEFAULT_COLS = ["close", "previous_20d_low", "breakdown_pct", "ret_3m", "rs_rating", "mansfield_rs", "sma20", "sma50", "volume", "volume_20ma", "rel_volume", "market_cap_cr", "bearish_score"];

// bearish_tight_base carries support-distance / base-range / volume-contraction
// fields (no 52W-high or market cap data), so the default-on columns swap in the
// fields that screen actually has data for.
const BEARISH_TIGHT_BASE_DEFAULT_COLS = ["close", "breakdown_level", "distance_to_support_pct", "setup_status", "base_range_pct", "recent_range_2w_pct", "volume_contraction_pct", "sma50", "sma150", "sma200", "rs_rating", "bearish_tight_score"];

const FILTER_DEFS = [
    { key: "pct_from_52w_high", label: "From 52W High %", defaultOp: ">", num: true },
    { key: "pct_from_52w_low", label: "From 52W Low %", defaultOp: ">", num: true },
    { key: "ret_3m", label: "3M Return %", defaultOp: ">", num: true },
    { key: "ret_6m", label: "6M Return %", defaultOp: ">", num: true },
    { key: "ret_12m", label: "12M Return %", defaultOp: ">", num: true },
    { key: "rs_3m", label: "RS 3M", defaultOp: ">", num: true },
    { key: "rs_6m", label: "RS 6M", defaultOp: ">", num: true },
    { key: "rs_12m", label: "RS 12M", defaultOp: ">", num: true },
    { key: "rs_rating", label: "RS Rating", defaultOp: ">", num: true },
    { key: "close", label: "Price ", defaultOp: ">", num: true },
    { key: "rel_volume", label: "Rel Volume", defaultOp: ">", num: true },
    { key: "mansfield_rs", label: "Mansfield RS", defaultOp: ">", num: true },
    { key: "mansfield_rs_slope", label: "Mansfield RS Slope", defaultOp: ">", num: true },
    { key: "market_cap_cr", label: "Mkt Cap (Cr)", defaultOp: ">", num: true },
    { key: "pct_to_breakout", label: "% To Breakout", defaultOp: ">", num: true },
    { key: "distance_from_sma50", label: "% From 50 SMA", defaultOp: "<", num: true },
    { key: "distance_from_sma200", label: "% From 200 SMA", defaultOp: "<", num: true },
    { key: "bear_strength_score", label: "Bear Strength", defaultOp: ">", num: true },
    { key: "breakdown_pct", label: "Breakdown %", defaultOp: "<", num: true },
    { key: "bearish_score", label: "Bearish Score", defaultOp: ">", num: true },
    { key: "bearish_tight_score", label: "Bearish Tight Score", defaultOp: ">", num: true },
    { key: "distance_to_support_pct", label: "% To Support", defaultOp: "<", num: true },
    { key: "base_range_pct", label: "Base Range %", defaultOp: "<", num: true },
    { key: "recent_range_2w_pct", label: "Recent 2W Range %", defaultOp: "<", num: true },
    { key: "volume_contraction_pct", label: "Volume Contraction %", defaultOp: "<", num: true },
];

// Pattern Filter (Chart Patterns) numeric filters  full-screen view only
const PATTERN_FILTER_DEFS = [
    { key: "ret_3m", label: "3M Return %", defaultOp: ">", num: true },
    { key: "ret_6m", label: "6M Return %", defaultOp: ">", num: true },
    { key: "ret_12m", label: "12M Return %", defaultOp: ">", num: true },
    { key: "close", label: "Price ", defaultOp: ">", num: true },
    { key: "volume", label: "Volume", defaultOp: ">", num: true },
];




// Weekly-OHLC chart preview (fetch/cache, MiniCandleChart, ChartPreviewPopover)
// now lives in ChartPreviewPopover.jsx, shared with StockDashboard.jsx so both
// TechLens/Screens and the Market Dashboard tables use the same component.

// ─────────────────────────────────────────────────────────────────────────────
// Desktop Screens tables scroll with the PAGE (the view's outer container), not
// inside a small box of their own. The table wrapper still needs overflow-x for
// wide tables, which means a native `position: sticky` <thead> can no longer track
// the page scroll, so the header row is pinned here with a transform instead.
// Mobile (<= 600px) keeps its original inner-scroll layout; this does nothing there.
function usePageStickyThead(outerRef, wrapRef, page) {
    useEffect(() => {
        const outer = outerRef.current, wrap = wrapRef.current;
        if (!outer || !wrap) return;
        let raf = 0;
        const apply = () => {
            raf = 0;
            const thead = wrap.querySelector("thead");
            if (!thead) return;
            if (window.innerWidth <= 600) { thead.style.transform = ""; return; }
            const gap = outer.getBoundingClientRect().top - wrap.getBoundingClientRect().top;
            const max = Math.max(0, wrap.offsetHeight - thead.offsetHeight - 1);
            const shift = Math.min(max, Math.max(0, gap));
            thead.style.position = "relative";
            thead.style.zIndex = "12";
            thead.style.transform = shift > 0 ? `translateY(${shift}px)` : "";
        };
        const schedule = () => { if (!raf) raf = requestAnimationFrame(apply); };
        outer.addEventListener("scroll", schedule, { passive: true });
        window.addEventListener("resize", schedule);
        const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(schedule) : null;
        if (ro) ro.observe(wrap);
        apply();
        return () => {
            outer.removeEventListener("scroll", schedule);
            window.removeEventListener("resize", schedule);
            if (ro) ro.disconnect();
            if (raf) cancelAnimationFrame(raf);
        };
    }, [outerRef, wrapRef]);

    // New page of results: bring the top of the table back into view.
    const firstPage = useRef(true);
    useEffect(() => {
        if (firstPage.current) { firstPage.current = false; return; }
        const outer = outerRef.current, wrap = wrapRef.current;
        if (!outer || !wrap || window.innerWidth <= 600) return;
        const top = wrap.getBoundingClientRect().top - outer.getBoundingClientRect().top + outer.scrollTop - 56;
        if (outer.scrollTop > top) outer.scrollTop = Math.max(0, top);
    }, [page, outerRef, wrapRef]);
}

// 
//  SCREEN DETAIL VIEW  full-width table, fills content area like screener
// 
function ScreenDetailView({ detail, onBack, T, industryMap, onTechnoFundaScan, tablesLoading }) {
    const { title, subtitle, color, rows, scoreKey, scoreLabel, formatVal, pivotMode, pullbackMode } = detail;
    const minerviniMode = !!detail.minerviniMode;
    const weinsteinTier1Mode = !!detail.weinsteinTier1Mode;
    const weinsteinTier2Mode = !!detail.weinsteinTier2Mode;
    const adxDiMode = !!detail.adxDiMode;
    const rsiMomentumMode = !!detail.rsiMomentumMode;
    const volumeMomentumMode = !!detail.volumeMomentumMode;
    const stage4DowntrendMode = !!detail.stage4DowntrendMode;
    const freshBreakdownMode = !!detail.freshBreakdownMode;
    const bearishTightBaseMode = !!detail.bearishTightBaseMode;
    const isDark = T.bg !== THEMES.light.bg;
    const sans = "'IBM Plex Sans', system-ui, sans-serif";
    const mono = "'IBM Plex Mono', monospace";
    // Same derived theme StockDashboard's Trend Template table uses (tableHeadBg,
    // panelBorder, shadows, etc.) so this table matches it in fonts/colors/spacing.
    const D = useMemo(() => buildDashboardTheme(T), [T]);
    // Smaller fonts/padding below 640px so more than 1-2 columns fit on screen
    // without the user having to scroll horizontally right away.
    const isMobileTable = useViewportBelow(640);

    // retestMode: same frozen-snapshot problem as pivotMode  local TF state needed
    const retestMode = !!detail.retestMode;

    // Local TF state for both pivotMode and retestMode  initialised from detail snapshot.
    // detail.allPivotRows now comes straight from the pivot_breakout / pivot_retest
    // tables, one row per ticker *per pivot_type* ("10D"/"20D"/"10W"/"20W"), so the
    // TF selector just filters on pivot_type instead of picking a dynamic column.
    const [localPivotTF, setLocalPivotTF] = useState(() => detail.pivotTF || "10W");

    const handlePivotTFChange = (tf) => {
        setLocalPivotTF(tf);
        if (detail.onPivotTFChange) detail.onPivotTFChange(tf);
    };

    // pivotMode: recompute pivot breakout rows when TF changes
    const pivotRows = useMemo(() => {
        if (!pivotMode || !detail.allPivotRows) return null;
        return detail.allPivotRows
            // detail.allPivotRows is the raw unfiltered fetch (ScreensModule only
            // applies filterByUniverse to the card-preview slice, not this full
            // set), so ETFs/liquid funds/bonds must be excluded here too or they
            // leak into the paginated Screen Detail table.
            .filter(r => !_isExcludedInstrument(r))
            .filter(r => r.pivot_type === localPivotTF)
            .map(row => ({
                ...row,
                close: row.price != null ? Number(row.price) : null,
                pivot_high: row.pivot != null ? Number(row.pivot) : null,
                pct_above_pivot: row.breakout_pct != null ? Number(row.breakout_pct) : null,
                rel_volume: row.weekly_rel_vol != null ? Number(row.weekly_rel_vol) : null,
            }))
            .sort((a, b) => (a.pct_above_pivot ?? 0) - (b.pct_above_pivot ?? 0));
    }, [pivotMode, detail.allPivotRows, localPivotTF]);

    // retestMode: recompute pivot retest rows when TF changes. pivot_retest
    // already contains only rows inside the retest zone (server-side), so this
    // is just a pivot_type filter + field-name normalization, no re-derivation.
    const retestRows = useMemo(() => {
        if (!retestMode || !detail.allPivotRows) return null;
        return detail.allPivotRows
            // Same raw/unfiltered-source issue as pivotRows above.
            .filter(r => !_isExcludedInstrument(r))
            .filter(r => r.pivot_type === localPivotTF)
            .map(r => ({
                ...r,
                close: r.close != null ? Number(r.close) : null,
                pivot_high: r.pivot_high != null ? Number(r.pivot_high) : null,
                pct_from_pivot: r.pct_from_pivot != null ? Number(r.pct_from_pivot) : null,
            }))
            .sort((a, b) => Math.abs(a.pct_from_pivot ?? 0) - Math.abs(b.pct_from_pivot ?? 0));
    }, [retestMode, detail.allPivotRows, localPivotTF]);

    // Use recomputed rows if in pivot/retest mode, otherwise use the passed rows
    const activeRows = pivotRows || retestRows || rows;

    // Data freshness: most recent updated_at across all rows in this screen
    // (DB stores UTC timestamps; +5:30 converts to IST for display).
    const dataUpdatedAt = useMemo(() => {
        if (!activeRows || activeRows.length === 0) return null;
        let maxTs = null;
        for (const r of activeRows) {
            if (!r.updated_at) continue;
            const t = new Date(r.updated_at).getTime();
            if (!isNaN(t) && (maxTs == null || t > maxTs)) maxTs = t;
        }
        return maxTs;
    }, [activeRows]);

    const fmtUpdatedAt = ts => {
        if (ts == null) return null;
        const d = new Date(ts + 5.5 * 60 * 60 * 1000); // shift UTC -> IST
        const day = d.getUTCDate();
        const month = d.toLocaleString("en-US", { month: "short", timeZone: "UTC" });
        let hh = d.getUTCHours();
        const mm = String(d.getUTCMinutes()).padStart(2, "0");
        const ampm = hh >= 12 ? "PM" : "AM";
        hh = hh % 12; if (hh === 0) hh = 12;
        return `${day} ${month}, ${hh}:${mm} ${ampm} IST`;
    };

    const defaultCols = ALL_COLUMNS.reduce((a, c) => {
        // In pivot mode, default-on the pivot-specific columns
        if (pivotMode && (c.key === "pivot_high" || c.key === "pct_above_pivot")) {
            a[c.key] = true;
            // In pullback mode, default-on the columns specified by each scan
        } else if (pullbackMode && detail.pullbackCols && detail.pullbackCols.includes(c.key)) {
            a[c.key] = true;
            // Minervini scan: swap in the columns it actually has data for
        } else if (minerviniMode) {
            a[c.key] = MINERVINI_DEFAULT_COLS.includes(c.key);
            // Weinstein Tier-I/II scans: swap in the columns weinstein_stages
            // actually has data for (stage, Mansfield RS, breakout level...)
        } else if (weinsteinTier1Mode) {
            a[c.key] = WEINSTEIN_TIER1_DEFAULT_COLS.includes(c.key);
        } else if (weinsteinTier2Mode) {
            a[c.key] = WEINSTEIN_TIER2_DEFAULT_COLS.includes(c.key);
            // ADX/DI scan: swap in the columns adx_di_screen actually has data for
        } else if (adxDiMode) {
            a[c.key] = ADX_DI_DEFAULT_COLS.includes(c.key);
            // RSI Momentum scan: swap in the columns rsi_momentum_screen actually has data for
        } else if (rsiMomentumMode) {
            a[c.key] = RSI_MOMENTUM_DEFAULT_COLS.includes(c.key);
            // Volume Momentum scan: swap in the columns volume_momentum_screen actually has data for
        } else if (volumeMomentumMode) {
            a[c.key] = VOLUME_MOMENTUM_DEFAULT_COLS.includes(c.key);
            // Stage 4 Downtrend scan: swap in the columns stage4_downtrend actually has data for
        } else if (stage4DowntrendMode) {
            a[c.key] = STAGE4_DOWNTREND_DEFAULT_COLS.includes(c.key);
            // Fresh Breakdown scan: swap in the columns fresh_breakdown actually has data for
        } else if (freshBreakdownMode) {
            a[c.key] = FRESH_BREAKDOWN_DEFAULT_COLS.includes(c.key);
            // Bearish Tight Base scan: swap in the columns bearish_tight_base actually has data for
        } else if (bearishTightBaseMode) {
            a[c.key] = BEARISH_TIGHT_BASE_DEFAULT_COLS.includes(c.key);
        } else {
            a[c.key] = c.defaultOn;
        }
        return a;
    }, {});
    const [visibleCols, setVisibleCols] = useState(defaultCols);
    const [colPanelOpen, setColPanelOpen] = useState(false);
    const [filters, setFilters] = useState([]);
    const [addFilterOpen, setAddFilterOpen] = useState(false);
    const [sortKey, setSortKey] = useState(scoreKey || "ret_3m");
    const [sortDir, setSortDir] = useState("desc");
    // Chart preview popover
    const [hoveredRow, setHoveredRow] = useState(null); // { ticker, row, anchorRect }
    const openTicker = useContext(OpenTickerContext); // click a row -> PremiumTickerDashboard
    const addFilterRef = useRef(null);
    const colPanelRef = useRef(null);
    const tableRef = useRef(null);
    const outerRef = useRef(null);

    // Pre-warm chart cache for visible rows so hover popover is instant
    useEffect(() => {
        if (!activeRows || activeRows.length === 0) return;
        prefetchWeeklyCharts(activeRows.map(r => r.ticker));
    }, [activeRows]);

    useEffect(() => {
        if (!addFilterOpen) return;
        const h = e => { if (addFilterRef.current && !addFilterRef.current.contains(e.target)) setAddFilterOpen(false); };
        document.addEventListener("mousedown", h); return () => document.removeEventListener("mousedown", h);
    }, [addFilterOpen]);

    useEffect(() => {
        if (!colPanelOpen) return;
        const h = e => { if (colPanelRef.current && !colPanelRef.current.contains(e.target)) setColPanelOpen(false); };
        document.addEventListener("mousedown", h); return () => document.removeEventListener("mousedown", h);
    }, [colPanelOpen]);

    // Dismiss chart preview when tapping outside the table (touch devices)
    useEffect(() => {
        if (!hoveredRow) return;
        const h = e => {
            if (tableRef.current && !tableRef.current.contains(e.target)) {
                setHoveredRow(null);
            }
        };
        document.addEventListener("touchstart", h, { passive: true });
        return () => document.removeEventListener("touchstart", h);
    }, [hoveredRow]);

    const fmtCell = (row, key) => {
        const v = row[key]; if (v == null) return null;
        if (key === "close") return fmtINR(v);
        if (["ret_3m", "ret_6m", "ret_12m", "pct_from_52w_high", "pct_from_52w_low"].includes(key)) return fmtPct(v);
        if (["rs_3m", "rs_6m", "rs_12m"].includes(key)) return `${Number(v).toFixed(2)}x`;
        if (key === "rs_rating") return Math.round(Number(v)).toString();
        if (["volume", "volume_20ma"].includes(key)) return Number(v) > 0 ? Number(v).toLocaleString("en-IN") : null;
        if (key === "rel_volume") return Number(v) > 0 ? `${Number(v).toFixed(2)}x` : null;
        if (["sma20", "sma50", "sma150", "sma200", "previous_20d_low"].includes(key)) return fmtINR(v);
        if (key === "pivot_high") return fmtINR(v);
        if (key === "pct_above_pivot") return `${Number(v) >= 0 ? "+" : ""}${Number(v).toFixed(2)}%`;
        if (key === "pct_from_sma50") return `${Number(v) >= 0 ? "+" : ""}${Number(v).toFixed(2)}%`;
        if (key === "pct_from_pivot") return `${Number(v) >= 0 ? "+" : ""}${Number(v).toFixed(2)}%`;
        if (key === "vol_ratio") return Number(v) > 0 ? `${Number(v).toFixed(2)}x` : null;
        if (key === "stage_label") return String(v);
        if (["mansfield_rs", "mansfield_rs_slope"].includes(key)) return `${Number(v) >= 0 ? "+" : ""}${Number(v).toFixed(2)}`;
        if (key === "sma150_slope_pct") return `${Number(v) >= 0 ? "+" : ""}${Number(v).toFixed(2)}%`;
        if (key === "breakout_level") return fmtINR(v);
        if (key === "market_cap_cr") return `${Number(v).toLocaleString("en-IN", { maximumFractionDigits: 0 })} Cr`;
        if (key === "pct_to_breakout") return `${Number(v) >= 0 ? "+" : ""}${Number(v).toFixed(2)}%`;
        if (key === "vcp_score") return Math.round(Number(v)).toString();
        if (["range_20d_pct", "range_recent_10d_pct", "range_5d_pct", "range_3d_pct"].includes(key)) return `${Number(v).toFixed(2)}%`;
        if (key === "volume_contraction_pct") return `${Number(v) >= 0 ? "+" : ""}${Number(v).toFixed(2)}%`;
        if (key === "breakout_score") return Math.round(Number(v)).toString();
        if (key === "pivot_20d") return fmtINR(v);
        if (key === "distance_from_pivot_pct") return `${Number(v) >= 0 ? "+" : ""}${Number(v).toFixed(2)}%`;
        if (key === "volume_change_pct") return `${Number(v) >= 0 ? "+" : ""}${Number(v).toFixed(2)}%`;
        if (key === "weekly_tight_score") return Math.round(Number(v)).toString();
        if (["range_4w_pct", "range_prior_2w_pct", "range_recent_2w_pct", "week_1_range_pct", "week_2_range_pct", "week_3_range_pct", "week_4_range_pct"].includes(key)) return `${Number(v).toFixed(2)}%`;
        if (key === "high_tight_flag_score") return Math.round(Number(v)).toString();
        if (key === "advance_pct") return `+${Number(v).toFixed(2)}%`;
        if (key === "drawdown_from_flag_high_pct") return `${Number(v) >= 0 ? "+" : ""}${Number(v).toFixed(2)}%`;
        if (key === "consolidation_range_pct") return `${Number(v).toFixed(2)}%`;
        if (key === "range_prior_10d_pct") return `${Number(v).toFixed(2)}%`;
        if (key === "breakout_date" || key === "high_date") return String(v).slice(0, 10);
        if (key === "historical_high") return fmtINR(v);
        if (key === "pullback_from_breakout") return `${Number(v).toFixed(2)}%`;
        if (key === "pct_to_high") return `${Number(v) >= 0 ? "+" : ""}${Number(v).toFixed(2)}%`;
        if (key === "high_age_years") return `${Number(v).toFixed(2)}y`;
        if (["adx", "di_plus", "di_minus", "di_spread"].includes(key)) return Number(v).toFixed(2);
        if (["adx_change_5d", "di_plus_change_5d"].includes(key)) return `${Number(v) >= 0 ? "+" : ""}${Number(v).toFixed(2)}`;
        if (key === "trend") return String(v);
        if (["rsi", "rsi_5d_ago"].includes(key)) return Number(v).toFixed(2);
        if (key === "rsi_change_5d") return `${Number(v) >= 0 ? "+" : ""}${Number(v).toFixed(2)}`;
        if (key === "high_52w") return fmtINR(v);
        if (["obv_20d_change", "obv_5d_change", "obv_strength_20d", "cmf_21", "cmf_21_5d_ago"].includes(key)) return Number(v).toFixed(4);
        if (key === "cmf_change_5d") return `${Number(v) >= 0 ? "+" : ""}${Number(v).toFixed(4)}`;
        if (["distance_from_sma50", "distance_from_sma200"].includes(key)) return `${Number(v) >= 0 ? "+" : ""}${Number(v).toFixed(2)}%`;
        if (key === "sma200_20d_ago") return fmtINR(v);
        if (key === "bear_strength_score" || key === "bearish_score") return Math.round(Number(v)).toString();
        if (key === "breakdown_pct") return `${Number(v) >= 0 ? "+" : ""}${Number(v).toFixed(2)}%`;
        if (key === "breakdown_level") return fmtINR(v);
        if (key === "distance_to_support_pct") return `${Number(v) >= 0 ? "+" : ""}${Number(v).toFixed(2)}%`;
        if (key === "base_range_pct") return `${Number(v).toFixed(2)}%`;
        if (key === "bearish_tight_score") return Math.round(Number(v)).toString();
        if (key === "setup_status") return String(v).toLowerCase().split("_").map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
        return String(v);
    };

    // Muted professional green/red  less saturated than T.pos for data tables
    const posClr = isDark ? "#4ade80" : "#16a34a";   // softer green, darker in light mode
    const negClr = T.neg;

    const retColor = (key, v) => {
        if (v == null) return T.muted;
        if (["ret_3m", "ret_6m", "ret_12m"].includes(key)) return Number(v) >= 0 ? posClr : negClr;
        if (key === "pct_from_52w_high") return Number(v) <= 0 ? posClr : negClr;
        if (key === "pct_from_52w_low") return Number(v) >= 0 ? posClr : negClr;
        if (key === "pct_above_pivot") return Number(v) >= 0 ? posClr : negClr;
        if (key === "breakdown_pct") return Number(v) <= 0 ? negClr : T.text;
        if (key === "pct_from_sma50") return Math.abs(Number(v)) <= 1.5 ? posClr : T.text;
        if (key === "pct_from_pivot") return Number(v) >= 0 ? posClr : negClr;
        if (key === "vol_ratio") return Number(v) < 0.7 ? posClr : Number(v) < 1 ? T.text : negClr;
        if (["mansfield_rs", "mansfield_rs_slope", "sma150_slope_pct"].includes(key)) return Number(v) >= 0 ? posClr : negClr;
        if (key === "pct_to_breakout") return Math.abs(Number(v)) <= 3 ? posClr : T.text;
        if (key === "volume_contraction_pct") return Number(v) < 0 ? posClr : T.text;
        if (key === "distance_from_pivot_pct") return Math.abs(Number(v)) <= 2 ? posClr : T.text;
        if (key === "pullback_from_breakout") return Number(v) >= -5 ? posClr : T.text;
        if (key === "pct_to_high") return Number(v) >= -3 ? posClr : T.text;
        if (["adx_change_5d", "di_plus_change_5d", "di_spread"].includes(key)) return Number(v) >= 0 ? posClr : negClr;
        if (key === "rsi_change_5d") return Number(v) >= 0 ? posClr : negClr;
        if (["distance_from_sma50", "distance_from_sma200"].includes(key)) return Number(v) >= 0 ? posClr : negClr;
        if (["obv_20d_change", "obv_5d_change", "obv_strength_20d", "cmf_change_5d"].includes(key)) return Number(v) >= 0 ? posClr : negClr;
        return T.text;
    };

    const filteredRows = useMemo(() => {
        let r = [...(activeRows || [])];
        // Numeric add-filter chips
        for (const f of filters) {
            const val = parseFloat(f.value); if (isNaN(val)) continue;
            r = r.filter(row => {
                const rv = Number(row[f.key] ?? 0);
                if (f.op === ">") return rv > val;
                if (f.op === ">=") return rv >= val;
                if (f.op === "<") return rv < val;
                return rv <= val;
            });
        }
        r.sort((a, b) => {
            const av = Number(a[sortKey] ?? 0), bv = Number(b[sortKey] ?? 0);
            return sortDir === "desc" ? bv - av : av - bv;
        });
        return r;
    }, [activeRows, filters, sortKey, sortDir]);

    // Paginate instead of rendering every row — keeps the DOM small so large
    // screens (500+ rows) mount and scroll smoothly. Resets to page 1 any time
    // the underlying filtered/sorted set changes (new filters, sort, screen).
    const PAGE_SIZE = 25;
    const [page, setPage] = useState(1);
    useEffect(() => { setPage(1); }, [filteredRows]);
    // "Copy tickers" button feedback: idle | copied | error
    const [tickerCopyState, setTickerCopyState] = useState("idle");
    const copyTimerRef = useRef(null);
    useEffect(() => () => clearTimeout(copyTimerRef.current), []);
    const totalPages = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE));
    const pageStart = (page - 1) * PAGE_SIZE;
    const pagedRows = useMemo(
        () => filteredRows.slice(pageStart, pageStart + PAGE_SIZE),
        [filteredRows, pageStart]
    );
    const goToPage = p => setPage(Math.min(Math.max(1, p), totalPages));
    usePageStickyThead(outerRef, tableRef, page);

    const handleSort = key => {
        if (sortKey === key) setSortDir(d => d === "desc" ? "asc" : "desc");
        else { setSortKey(key); setSortDir("desc"); }
    };

    const activeFDefs = FILTER_DEFS;
    const addFilter = key => {
        const def = activeFDefs.find(f => f.key === key);
        setFilters(fs => [...fs, { id: Date.now(), key, op: def?.defaultOp || ">", value: "" }]);
        setAddFilterOpen(false);
    };

    const SortArrow = ({ k }) => sortKey !== k
        ? <span style={{ opacity: .2, marginLeft: 2, fontSize: 11 }}></span>
        : <span style={{ marginLeft: 2, color, fontSize: 11 }}>{sortDir === "desc" ? "" : ""}</span>;

    const accentOrFallback = color || T.green || "#4f46e5";

    // Dynamic visible columns
    const dynColDefs = [
        { key: "pct_from_52w_high", label: "From High" },
        { key: "pct_from_52w_low", label: "From Low" },
        { key: "ret_3m", label: "3M Ret %" },
        { key: "ret_6m", label: "6M Ret %" },
        { key: "ret_12m", label: "12M Ret %" },
        { key: "rs_3m", label: "RS 3M" },
        { key: "rs_6m", label: "RS 6M" },
        { key: "rs_12m", label: "RS 12M" },
        { key: "rs_rating", label: "RS Rating" },
        { key: "volume", label: "Volume" },
        { key: "volume_20ma", label: "Vol 20MA" },
        { key: "rel_volume", label: "Rel Vol" },
        { key: "sma50", label: "50 SMA" },
        { key: "sma150", label: "150 SMA" },
        { key: "sma200", label: "200 SMA" },
        { key: "stage_label", label: "Stage" },
        { key: "mansfield_rs", label: "Mansfield RS" },
        { key: "mansfield_rs_slope", label: "RS Slope" },
        { key: "sma150_slope_pct", label: "150 SMA Slope %" },
        { key: "breakout_level", label: "Breakout Lvl" },
        { key: "market_cap_cr", label: "Mkt Cap (Cr)" },
        { key: "pct_to_breakout", label: "% To Breakout" },
        { key: "vcp_score", label: "VCP Score" },
        { key: "range_20d_pct", label: "20D Range %" },
        { key: "range_recent_10d_pct", label: "Recent 10D Range %" },
        { key: "range_5d_pct", label: "5D Range %" },
        { key: "range_3d_pct", label: "3D Range %" },
        { key: "volume_contraction_pct", label: "Volume Contraction %" },
        { key: "breakout_score", label: "Breakout Score" },
        { key: "pivot_20d", label: "20D Pivot" },
        { key: "distance_from_pivot_pct", label: "% From Pivot" },
        { key: "volume_change_pct", label: "Volume Change %" },
        { key: "weekly_tight_score", label: "Weekly Tight Score" },
        { key: "range_4w_pct", label: "4W Range %" },
        { key: "range_prior_2w_pct", label: "Prior 2W Range %" },
        { key: "range_recent_2w_pct", label: "Recent 2W Range %" },
        { key: "week_1_range_pct", label: "Week 1 Range %" },
        { key: "week_2_range_pct", label: "Week 2 Range %" },
        { key: "week_3_range_pct", label: "Week 3 Range %" },
        { key: "week_4_range_pct", label: "Week 4 Range %" },
        { key: "high_tight_flag_score", label: "High Tight Flag Score" },
        { key: "advance_pct", label: "Prior Advance %" },
        { key: "drawdown_from_flag_high_pct", label: "Drawdown From High %" },
        { key: "consolidation_range_pct", label: "Consolidation Range %" },
        { key: "range_prior_10d_pct", label: "Prior 10D Range %" },
        { key: "breakout_date", label: "Breakout Date" },
        { key: "historical_high", label: "Historical High" },
        { key: "pullback_from_breakout", label: "Pullback From Breakout %" },
        { key: "pct_to_high", label: "% To High" },
        { key: "high_age_years", label: "High Age (Yrs)" },
        { key: "high_date", label: "High Date" },
        { key: "adx", label: "ADX(14)" },
        { key: "di_plus", label: "DI+" },
        { key: "di_minus", label: "DI-" },
        { key: "di_spread", label: "DI Spread" },
        { key: "adx_change_5d", label: "ADX Chg (5D)" },
        { key: "di_plus_change_5d", label: "DI+ Chg (5D)" },
        { key: "trend", label: "Trend Stage" },
        { key: "rsi", label: "RSI(14)" },
        { key: "rsi_5d_ago", label: "RSI 5D Ago" },
        { key: "rsi_change_5d", label: "RSI Chg (5D)" },
        { key: "high_52w", label: "52W High" },
        { key: "obv_20d_change", label: "OBV 20D Chg" },
        { key: "obv_5d_change", label: "OBV 5D Chg" },
        { key: "obv_strength_20d", label: "OBV Strength (20D)" },
        { key: "cmf_21", label: "CMF(21)" },
        { key: "cmf_21_5d_ago", label: "CMF 5D Ago" },
        { key: "cmf_change_5d", label: "CMF Chg (5D)" },
    ].filter(c => visibleCols[c.key] && c.key !== scoreKey);

    // Export CSV  full filteredRows set (every page, current filters/sort),
    // mirroring the columns actually visible in the table: #, Ticker, Company,
    // Price (if shown), the score column, then the visible dynColDefs.
    const handleExportCsv = () => {
        const headers = [
            "#", "Ticker", "Company",
            ...(visibleCols.close ? ["Price"] : []),
            ...(scoreKey ? [scoreLabel || "Score"] : []),
            ...dynColDefs.map(c => c.label),
        ];
        const rows = filteredRows.map((row, i) => {
            const scoreStr = scoreKey
                ? (formatVal ? formatVal(Number(row[scoreKey] ?? 0), row) : Number(row[scoreKey] ?? 0).toFixed(2))
                : null;
            return [
                i + 1,
                row.ticker,
                row.stock_name || row.name || "",
                ...(visibleCols.close ? [row.close != null ? fmtINR(row.close) : ""] : []),
                ...(scoreKey ? [scoreStr] : []),
                ...dynColDefs.map(c => fmtCell(row, c.key) ?? ""),
            ];
        });
        const safeName = (title || "screen").replace(/[^a-z0-9]+/gi, "_").replace(/^_+|_+$/g, "");
        _downloadCsv(`${safeName}.csv`, headers, rows);
    };

    // Copy every ticker on the current page (up to 25) in one go, comma-separated
    // with no spaces: RAYMOND,BAFNAPH,TBZ,... (pastes cleanly into TradingView etc.)
    const handleCopyTickers = async () => {
        const text = pagedRows.map(r => r.ticker).filter(Boolean).join(",");
        if (!text) return;
        let ok = false;
        try {
            if (navigator.clipboard && window.isSecureContext) {
                await navigator.clipboard.writeText(text);
                ok = true;
            }
        } catch (_) { /* fall through to the legacy path */ }
        if (!ok) {
            try {
                const ta = document.createElement("textarea");
                ta.value = text;
                ta.setAttribute("readonly", "");
                ta.style.cssText = "position:fixed;top:-1000px;opacity:0";
                document.body.appendChild(ta);
                ta.select();
                ok = document.execCommand("copy");
                document.body.removeChild(ta);
            } catch (_) { ok = false; }
        }
        setTickerCopyState(ok ? "copied" : "error");
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = setTimeout(() => setTickerCopyState("idle"), 2200);
    };

    // Shared button style  no duplicate keys
    const chipBtn = {
        display: "inline-flex", alignItems: "center", gap: 6,
        padding: "6px 12px", background: T.card,
        border: `1px solid ${T.border}`, borderRadius: 6,
        color: T.subtext, cursor: "pointer", fontSize: 12,
        fontFamily: sans, transition: "border-color .12s, color .12s",
        whiteSpace: "nowrap",
    };

    const heroUp = isDark ? "#4ade80" : "#059669";
    const heroDown = isDark ? "#f87171" : "#dc2626";
    const heroAvg3m = (() => {
        const v = filteredRows.filter(r => r.ret_3m != null && !isNaN(Number(r.ret_3m))).map(r => Number(r.ret_3m));
        return v.length ? v.reduce((x, y) => x + y, 0) / v.length : null;
    })();
    const sortLabel = sortKey === scoreKey
        ? (scoreLabel || sortKey)
        : ((ALL_COLUMNS.find(c => c.key === sortKey) || {}).label || sortKey);

    return (
        <div className="sdv-outer" ref={outerRef} style={{
            display: "flex", flexDirection: "column", width: "100%", height: "100%",
            background: T.bg, color: T.text, fontFamily: sans, flex: 1, minHeight: 0, overflow: "hidden"
        }}>
            <style>{`
        .sdv-shell { width:min(100%, 1400px); margin:0 auto; display:flex; flex-direction:column; flex:1; min-height:0; padding:16px 18px 20px; gap:14px; }
        .sdv-topcard { border:1px solid ${T.border}; border-radius:10px; overflow:hidden; background:${D.panelBg}; box-shadow:${D.shadowMd}; }
        .sdv-hero { padding:20px 22px 18px; display:flex; align-items:flex-end; justify-content:space-between; gap:24px; flex-wrap:wrap; border-bottom:1px solid ${T.border}; }
        .sdv-hero-main { min-width:0; flex:1 1 420px; }
        .sdv-hero-title { display:flex; align-items:center; gap:10px; }
        .sdv-hero-title::before { content:""; width:3px; height:22px; border-radius:2px; background:${accentOrFallback}; flex-shrink:0; }
        .sdv-hero-title h1 { margin:0; font-size:20px; font-weight:600; letter-spacing:-.02em; line-height:1.2; color:${T.text}; font-family:${sans}; }
        .sdv-hero-sum { margin:6px 0 0; font-size:13px; line-height:1.55; color:${T.subtext}; max-width:680px; }
        .sdv-how { margin-top:8px; max-width:760px; }
        .sdv-how summary { cursor:pointer; list-style:none; display:inline-flex; align-items:center; gap:6px; font-size:12px; font-weight:600; color:${T.subtext}; }
        .sdv-how summary::-webkit-details-marker { display:none; }
        .sdv-how summary::before { content:"+"; width:14px; text-align:center; font-family:${mono}; }
        .sdv-how[open] summary { color:${T.text}; }
        .sdv-how[open] summary::before { content:"\u2212"; }
        .sdv-how p { margin:8px 0 0; padding:10px 12px; border:1px solid ${T.border}; border-radius:10px; background:${D.pillBg}; font-size:12px; line-height:1.6; color:${T.subtext}; }
        .sdv-hero-stats { display:flex; gap:28px; flex-shrink:0; flex-wrap:wrap; }
        .sdv-hero-stats > div { display:flex; flex-direction:column; gap:3px; }
        .sdv-hero-stats b { font-family:${mono}; font-size:20px; font-weight:600; line-height:1.2; font-variant-numeric:tabular-nums; color:${T.text}; }
        .sdv-hero-stats span { font-size:11px; color:${T.muted}; }
        .sdv-toolbar { flex-shrink:0; background:transparent; border-bottom:1px solid ${T.border}; padding:0 16px 0 18px; display:flex; align-items:center; flex-wrap:wrap; min-height:48px; gap:0; overflow-x:auto; }
        .sdv-filterbar {
          flex-shrink:0; border:1px solid ${T.border}; border-radius:20px; padding:10px 14px; display:flex; align-items:center;
          gap:6px; flex-wrap:wrap; min-height:52px; background:${isDark ? "rgba(15,23,42,0.55)" : "rgba(255,255,255,0.88)"};
          overflow-x:auto; -webkit-overflow-scrolling:touch;
        }
        .sdv-table-shell {
          flex:1; min-height:0; display:flex; flex-direction:column; overflow:hidden; border:1px solid ${T.border}; border-radius:10px;
          background:${D.panelBg}; box-shadow:${D.shadowMd};
        }
        .sdv-table-topline {
          padding:12px 16px; display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap;
          border-bottom:1px solid ${T.border}; background:${isDark ? "rgba(255,255,255,0.03)" : "rgba(248,250,252,0.92)"};
        }
        /* "Copy tickers" button: flat, same language as the rest of the app */
        .sdv-copy-btn {
          display:inline-flex; align-items:center; gap:8px; height:32px; padding:0 5px 0 11px; border-radius:10px; cursor:pointer;
          font-family:${sans}; font-size:12px; font-weight:600; line-height:1; color:${T.text}; white-space:nowrap;
          border:1px solid ${T.border}; background:transparent;
          transition:border-color .15s ease, color .15s ease;
        }
        .sdv-copy-btn:hover:not(:disabled) { border-color:${accentOrFallback}88; }
        .sdv-copy-btn:focus-visible { outline:2px solid ${accentOrFallback}; outline-offset:2px; }
        .sdv-copy-btn:disabled { opacity:.45; cursor:not-allowed; }
        .sdv-copy-ico { display:inline-flex; align-items:center; justify-content:center; color:${T.subtext}; }
        .sdv-copy-count {
          display:inline-flex; align-items:center; justify-content:center; min-width:24px; height:22px; padding:0 7px; border-radius:6px;
          font-family:${mono}; font-size:11px; font-weight:600; color:${T.subtext}; background:${D.pillBg}; font-variant-numeric:tabular-nums;
        }
        .sdv-copy-btn.is-copied { color:${isDark ? "#4ade80" : "#15803d"}; border-color:${isDark ? "#4ade8099" : "#16a34a88"}; }
        .sdv-copy-btn.is-copied .sdv-copy-ico { color:inherit; }
        .sdv-copy-btn.is-copied .sdv-copy-count { background:#16a34a; color:#fff; }
        .sdv-copy-btn.is-error .sdv-copy-count { color:#fff; }
        .sdv-copy-btn.is-error { color:${T.neg}; border-color:${T.neg}88; }
        .sdv-copy-btn.is-error .sdv-copy-count { background:${T.neg}; }
        .sdv-copy-pop { animation:sdvCopyPop .35s cubic-bezier(.2,1.4,.4,1) both; }
        @keyframes sdvCopyPop { 0% { transform:scale(.3); opacity:0; } 100% { transform:scale(1); opacity:1; } }
        /* Desktop: the whole view scrolls (scrollbar at the far right of the screen);
           the table keeps its width but grows to its full height. Mobile untouched. */
        @media (min-width:601px) {
          .sdv-outer { overflow-y:auto !important; overflow-x:hidden !important; }
          .sdv-shell { flex:0 0 auto; }
          .sdv-table-shell { flex:0 0 auto; }
          /* Pinned header: the table scrolls inside this box so the column headers stay visible.
             To restore full-page table scrolling, delete the max-height line and use overflow-y:hidden. */
          .sdv-table-wrap { flex:0 0 auto !important; overflow-x:auto !important; overflow-y:hidden !important; min-height:260px; }
        }
        @media (max-width:900px) {
          .sdv-hero { grid-template-columns:1fr; }
        }
        @media (max-width:600px) {
          /* On mobile: outer fills screen, no padding, no gap */
          .sdv-outer { overflow:hidden; }
          .sdv-shell { padding:0; gap:0; width:100%; }
          /* Hide everything except the table and the mobile back bar */
          .sdv-topcard { display:none !important; }
          .sdv-filterbar { display:none !important; }
          .sdv-toolbar { display:none !important; }
          .sdv-table-topline { padding:8px 12px; }
          .sdv-topline-desc, .sdv-topline-sort { display:none !important; }
          /* Table shell fills all remaining space below the back bar */
          .sdv-table-shell {
            flex:1; min-height:0; border-radius:0; border:none; border-top:1px solid ${T.border};
            box-shadow:none;
          }
        }
        /* Mobile back bar — hidden on desktop */
        .sdv-mobile-back {
          display:none;
        }
        @media (max-width:600px) {
          .sdv-mobile-back {
            display:flex; align-items:center; gap:10; flex-shrink:0;
            padding:0 14px; height:46px;
            background:${T.surface}; border-bottom:1px solid ${T.border};
          }
        }
      `}</style>

            <div className="sdv-shell">

                {/* Mobile-only slim back bar — hidden on desktop via CSS */}
                <div className="sdv-mobile-back">
                    <button onClick={onBack}
                        style={{
                            display: "flex", alignItems: "center", gap: 6,
                            border: "none", background: "transparent",
                            color: T.subtext, cursor: "pointer", fontSize: 13,
                            fontFamily: sans, padding: 0, flexShrink: 0
                        }}>
                        <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor"
                            strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M10 3L5 8l5 5" />
                        </svg>
                        Screens
                    </button>
                    <div style={{ width: 1, height: 16, background: T.border, margin: "0 10px" }} />
                    <span style={{
                        fontSize: 13, fontWeight: 600, color: T.text,
                        overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1
                    }}>
                        {title}
                    </span>
                </div>

                <div className="sdv-topcard">
                    <div className="sdv-hero">
                        <div className="sdv-hero-main">
                            <div className="sdv-hero-title"><h1>{title}</h1></div>
                            {(detail.summary || subtitle) && <p className="sdv-hero-sum">{detail.summary || subtitle}</p>}
                            {detail.criteria && (
                                <details className="sdv-how">
                                    <summary>How this screen works</summary>
                                    <p>{detail.criteria}</p>
                                </details>
                            )}
                        </div>
                        <div className="sdv-hero-stats">
                            {heroAvg3m != null && (
                                <div>
                                    <b style={{ color: heroAvg3m >= 0 ? heroUp : heroDown }}>{`${heroAvg3m >= 0 ? "+" : ""}${heroAvg3m.toFixed(1)}%`}</b>
                                    <span>avg 3M return</span>
                                </div>
                            )}
                            {detail.newCount > 0 && (
                                <div>
                                    <b style={{ color: heroUp }}>{`+${detail.newCount.toLocaleString("en-IN")}`}</b>
                                    <span>{detail.newDate ? `new since ${detail.newDate}` : "new since last visit"}</span>
                                </div>
                            )}
                            {dataUpdatedAt != null && (
                                <div>
                                    <b style={{ fontSize: 13, fontWeight: 600, paddingTop: 4 }}>{fmtUpdatedAt(dataUpdatedAt)}</b>
                                    <span>data updated</span>
                                </div>
                            )}
                        </div>
                    </div>

                    {/*  TOOLBAR  */}
                    <div className="sdv-toolbar">

                        <button onClick={onBack}
                            style={{
                                display: "flex", alignItems: "center", gap: 6,
                                padding: "10px 14px 10px 0", border: "none",
                                borderRight: `1px solid ${T.border}`, background: "transparent",
                                color: T.subtext, cursor: "pointer", fontSize: 13,
                                fontFamily: sans, marginRight: 14, transition: "color .12s", flexShrink: 0
                            }}
                            onMouseEnter={e => e.currentTarget.style.color = T.text}
                            onMouseLeave={e => e.currentTarget.style.color = T.subtext}>
                            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor"
                                strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M10 3L5 8l5 5" />
                            </svg>
                            Screens
                        </button>

                        <div style={{ flex: 1, minWidth: 0 }} />

                        {/* Pivot TF selector  shown in pivotMode and retestMode */}
                        {(pivotMode || retestMode) && detail.pivotTFOptions && (
                            <div className="sdv-pivot-bar" style={{
                                display: "flex", alignItems: "center", gap: 4,
                                paddingLeft: 14, paddingRight: 14, borderLeft: `1px solid ${T.border}`, flexShrink: 0
                            }}>
                                <span style={{
                                    fontSize: 11, color: T.muted, fontWeight: 600,
                                    textTransform: "uppercase", letterSpacing: ".06em", marginRight: 2
                                }}>Pivot:</span>
                                {detail.pivotTFOptions.map(opt => (
                                    <button key={opt.value}
                                        onClick={() => handlePivotTFChange(opt.value)}
                                        style={{
                                            height: 22, padding: "0 8px", border: "none", borderRadius: 6,
                                            background: localPivotTF === opt.value ? accentOrFallback : (isDark ? "rgba(255,255,255,0.07)" : "rgba(0,0,0,0.06)"),
                                            color: localPivotTF === opt.value ? "#fff" : T.subtext,
                                            fontSize: 11, fontWeight: 600, fontFamily: mono,
                                            cursor: "pointer", transition: "background .12s, color .12s",
                                            letterSpacing: ".03em",
                                        }}>
                                        {opt.label}
                                    </button>
                                ))}
                            </div>
                        )}

                        <div style={{
                            display: "flex", alignItems: "center", gap: 8, flexShrink: 0,
                            paddingLeft: 14, borderLeft: `1px solid ${T.border}`, flexWrap: "wrap",
                            padding: "6px 0 6px 14px"
                        }}>
                            <span style={{
                                fontFamily: mono, fontSize: 12, color: T.subtext,
                                fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap"
                            }}>
                                <strong style={{ color: T.text, fontWeight: 600 }}>
                                    {filteredRows.length.toLocaleString("en-IN")}
                                </strong>{" stocks"}
                            </span>

                            <div style={{ width: 1, height: 14, background: T.border }} />

                            <button onClick={handleExportCsv} style={chipBtn}
                                onMouseEnter={e => { e.currentTarget.style.borderColor = `${accentOrFallback}55`; e.currentTarget.style.color = accentOrFallback; }}
                                onMouseLeave={e => { e.currentTarget.style.borderColor = T.border; e.currentTarget.style.color = T.subtext; }}>
                                <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor"
                                    strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                                    <path d="M8 1v9M8 10l-3-3M8 10l3-3" /><path d="M2 12v2a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1v-2" />
                                </svg>
                                Export CSV
                            </button>

                            <div style={{ width: 1, height: 14, background: T.border }} />

                            <div style={{ position: "relative" }} ref={colPanelRef}>
                                <button
                                    onClick={() => setColPanelOpen(o => !o)}
                                    style={{
                                        ...chipBtn,
                                        borderColor: colPanelOpen ? `${accentOrFallback}55` : T.border,
                                        color: colPanelOpen ? accentOrFallback : T.subtext
                                    }}>
                                    <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor"
                                        strokeWidth="1.6" strokeLinecap="round">
                                        <line x1="1" y1="4" x2="15" y2="4" /><line x1="1" y1="8" x2="15" y2="8" />
                                        <line x1="1" y1="12" x2="15" y2="12" />
                                        <line x1="4" y1="2" x2="4" y2="6" /><line x1="10" y1="6" x2="10" y2="10" />
                                        <line x1="7" y1="10" x2="7" y2="14" />
                                    </svg>
                                    Columns
                                </button>
                                {colPanelOpen && (
                                    <div style={{
                                        position: "fixed", top: 0, right: 0, bottom: 0, width: 260, zIndex: 9999,
                                        background: T.card, borderLeft: `1px solid ${T.border}`,
                                        display: "flex", flexDirection: "column", fontFamily: sans,
                                        boxShadow: isDark ? "-6px 0 24px rgba(0,0,0,0.5)" : "-6px 0 20px rgba(0,0,0,0.10)"
                                    }}>
                                        <div style={{
                                            flexShrink: 0, padding: "13px 16px",
                                            borderBottom: `1px solid ${T.border}`,
                                            display: "flex", alignItems: "center", justifyContent: "space-between"
                                        }}>
                                            <span style={{ fontSize: 12, fontWeight: 600, color: T.text }}>Columns</span>
                                            <button onClick={() => setColPanelOpen(false)}
                                                style={{
                                                    width: 24, height: 24, border: `1px solid ${T.border}`, borderRadius: 6,
                                                    background: "transparent", color: T.subtext, cursor: "pointer",
                                                    display: "flex", alignItems: "center", justifyContent: "center"
                                                }}>
                                                <svg width="8" height="8" viewBox="0 0 9 9" fill="none" stroke="currentColor"
                                                    strokeWidth="1.6" strokeLinecap="round">
                                                    <path d="M1 1l7 7M8 1L1 8" />
                                                </svg>
                                            </button>
                                        </div>
                                        <div style={{ flex: 1, overflowY: "auto", padding: "6px 0" }}>
                                            {ALL_COLUMNS.map(col => (
                                                <div key={col.key}
                                                    onClick={() => setVisibleCols(v => ({ ...v, [col.key]: !v[col.key] }))}
                                                    style={{
                                                        display: "flex", alignItems: "center", gap: 10,
                                                        padding: "8px 16px", cursor: "pointer"
                                                    }}
                                                    onMouseEnter={e => e.currentTarget.style.background = T.hover}
                                                    onMouseLeave={e => e.currentTarget.style.background = "transparent"}>
                                                    <div style={{
                                                        width: 14, height: 14, borderRadius: 6, flexShrink: 0,
                                                        border: `1.5px solid ${visibleCols[col.key] ? accentOrFallback : T.border}`,
                                                        background: visibleCols[col.key] ? accentOrFallback : "transparent",
                                                        display: "flex", alignItems: "center", justifyContent: "center",
                                                        transition: "all .1s"
                                                    }}>
                                                        {visibleCols[col.key] && (
                                                            <svg width="8" height="8" viewBox="0 0 10 10" fill="none"
                                                                stroke="white" strokeWidth="2" strokeLinecap="round">
                                                                <polyline points="1.5,5 4,7.5 8.5,2.5" />
                                                            </svg>
                                                        )}
                                                    </div>
                                                    <span style={{ fontSize: 13, color: visibleCols[col.key] ? T.text : T.subtext }}>
                                                        {col.label}
                                                    </span>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                </div>

                {/*  TABLE  */}
                <div className="sdv-table-shell">
                    <div className="sdv-table-topline">
                        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                            <button type="button"
                                className={`sdv-copy-btn${tickerCopyState === "copied" ? " is-copied" : tickerCopyState === "error" ? " is-error" : ""}`}
                                onClick={handleCopyTickers}
                                disabled={pagedRows.length === 0}
                                title="Copy all tickers on this page as a comma-separated list"
                                aria-label={`Copy ${pagedRows.length} tickers as a comma-separated list`}>
                                <span className="sdv-copy-ico">
                                    {tickerCopyState === "copied" ? (
                                        <svg className="sdv-copy-pop" width="14" height="14" viewBox="0 0 16 16" fill="none"
                                            stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                                            <path d="M3 8.5l3.2 3.2L13 4.8" />
                                        </svg>
                                    ) : (
                                        <svg width="14" height="14" viewBox="0 0 16 16" fill="none"
                                            stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                                            <rect x="5.5" y="5.5" width="8" height="8" rx="1.8" />
                                            <path d="M10.5 5.5V4a1.8 1.8 0 0 0-1.8-1.8H4A1.8 1.8 0 0 0 2.2 4v4.7A1.8 1.8 0 0 0 4 10.5h1.5" />
                                        </svg>
                                    )}
                                </span>
                                <span>{tickerCopyState === "copied" ? "Copied" : tickerCopyState === "error" ? "Couldn't copy" : "Copy tickers"}</span>
                                <span className="sdv-copy-count">{pagedRows.length}</span>
                            </button>
                            <span role="status" aria-live="polite"
                                style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }}>
                                {tickerCopyState === "copied" ? `${pagedRows.length} tickers copied` : ""}
                            </span>
                            <span className="sdv-topline-desc" style={{ fontSize: 12, color: T.subtext }}></span>
                        </div>
                        <div className="sdv-topline-sort" style={{ fontFamily: mono, fontSize: 11, color: T.subtext }}>
                            {sortKey ? <>Sorted by <strong style={{ color: T.text, fontWeight: 600 }}>{sortLabel}</strong>{sortDir === "desc" ? ", high to low" : ", low to high"}</> : "Default sort"}
                        </div>
                    </div>
                    <div ref={tableRef} className="sdv-table-wrap" style={{
                        flex: 1, overflow: "auto", scrollbarWidth: "thin",
                        scrollbarColor: `${T.border} transparent`,
                        WebkitOverflowScrolling: "touch"
                    }}>
                        {tablesLoading ? (
                            <div style={{
                                display: "flex", alignItems: "center", justifyContent: "center",
                                height: "100%", minHeight: 240, gap: 10, color: T.subtext
                            }}>
                                <div style={{
                                    width: 16, height: 16, border: `1.5px solid ${T.border}`,
                                    borderTopColor: accentOrFallback, borderRadius: "50%",
                                    animation: "finspin .7s linear infinite"
                                }} />
                                <span style={{ fontSize: 12, fontFamily: sans }}>Loading</span>
                            </div>
                        ) : (
                            <table style={{
                                width: "max-content", minWidth: "100%",
                                borderCollapse: "collapse", fontFamily: sans
                            }}>
                                <thead>
                                    <tr style={{
                                        position: "sticky", top: 0, zIndex: 10,
                                        background: D.tableHeadBg, borderBottom: `1px solid ${D.panelBorder}`
                                    }}>
                                        <th style={{
                                            padding: isMobileTable ? "8px 0 8px 8px" : "11px 0 11px 16px", textAlign: "left",
                                            fontSize: isMobileTable ? 11 : 12, fontWeight: 600, letterSpacing: ".01em", color: T.muted,
                                            position: "sticky", left: 0, zIndex: 11,
                                            background: D.tableHeadBg, borderRight: `1px solid ${D.panelBorder}`,
                                            width: isMobileTable ? 26 : 40, whiteSpace: "nowrap"
                                        }}>#</th>
                                        <th style={{
                                            padding: isMobileTable ? "8px 8px 8px 6px" : "11px 16px 11px 10px", textAlign: "left",
                                            fontSize: isMobileTable ? 11 : 12, fontWeight: 600, letterSpacing: ".01em", color: T.muted,
                                            position: "sticky", left: isMobileTable ? 26 : 40, zIndex: 11,
                                            background: D.tableHeadBg, borderRight: `1px solid ${D.panelBorder}`,
                                            minWidth: isMobileTable ? 100 : 170, whiteSpace: "nowrap"
                                        }}>Company</th>

                                        {visibleCols.close && (
                                            <th onClick={() => handleSort("close")}
                                                style={{
                                                    padding: isMobileTable ? "8px 8px" : "11px 16px", textAlign: "right",
                                                    fontSize: isMobileTable ? 11 : 12, fontWeight: 600, letterSpacing: ".01em", whiteSpace: "nowrap",
                                                    cursor: "pointer", userSelect: "none",
                                                    color: sortKey === "close" ? accentOrFallback : T.muted,
                                                    background: sortKey === "close" ? (isDark ? `${accentOrFallback}0d` : `${accentOrFallback}07`) : D.tableHeadBg,
                                                    borderBottom: sortKey === "close" ? `2px solid ${accentOrFallback}` : "none"
                                                }}>
                                                Price <SortArrow k="close" />
                                            </th>
                                        )}
                                        {scoreKey && (
                                            <th onClick={() => handleSort(scoreKey)}
                                                style={{
                                                    padding: isMobileTable ? "8px 8px" : "11px 16px", textAlign: "right",
                                                    fontSize: isMobileTable ? 11 : 12, fontWeight: 600, letterSpacing: ".01em", whiteSpace: "nowrap",
                                                    cursor: "pointer", userSelect: "none", color: accentOrFallback,
                                                    background: isDark ? `${accentOrFallback}0d` : `${accentOrFallback}07`,
                                                    borderBottom: `2px solid ${accentOrFallback}`,
                                                    borderLeft: `2px solid ${accentOrFallback}33`
                                                }}>
                                                {scoreLabel} <SortArrow k={scoreKey} />
                                            </th>
                                        )}
                                        {dynColDefs.map(c => (
                                            <th key={c.key} onClick={() => handleSort(c.key)}
                                                style={{
                                                    padding: isMobileTable ? "8px 8px" : "11px 16px", textAlign: "right",
                                                    fontSize: isMobileTable ? 11 : 12, fontWeight: 600, letterSpacing: ".01em", whiteSpace: "nowrap",
                                                    cursor: "pointer", userSelect: "none",
                                                    color: sortKey === c.key ? accentOrFallback : T.muted,
                                                    background: sortKey === c.key ? (isDark ? `${accentOrFallback}0d` : `${accentOrFallback}07`) : D.tableHeadBg,
                                                    borderBottom: sortKey === c.key ? `2px solid ${accentOrFallback}` : "none",
                                                    transition: "background .1s, color .1s"
                                                }}>
                                                {c.label} <SortArrow k={c.key} />
                                            </th>
                                        ))}
                                    </tr>
                                </thead>
                                <tbody>
                                    {filteredRows.length === 0 ? (
                                        <tr><td colSpan={20} style={{
                                            padding: "60px 20px", textAlign: "center",
                                            color: T.muted, fontSize: 13
                                        }}>
                                            <div>No stocks match the current filters</div>
                                            {filters.length > 0 && (
                                                <button type="button" onClick={() => setFilters([])} style={{ ...chipBtn, margin: "14px auto 0" }}>Clear filters</button>
                                            )}
                                        </td></tr>
                                    ) : pagedRows.map((row, i) => {
                                        const idx = pageStart + i;
                                        const hue = row.ticker.split("").reduce((h, c) => h + c.charCodeAt(0) * 37, 0) % 360;
                                        const badgeBg = isDark ? `hsl(${hue},18%,18%)` : `hsl(${hue},28%,90%)`;
                                        const badgeColor = isDark ? `hsl(${hue},40%,62%)` : `hsl(${hue},35%,32%)`;
                                        const stickyBg = isDark ? T.bg : T.card;
                                        const rowHoverBg = isDark ? "rgba(255,255,255,0.035)" : "rgba(248,250,252,0.85)";
                                        return (
                                            <tr key={row.ticker}
                                                style={{
                                                    borderTop: `1px solid ${isDark ? "rgba(51,65,85,0.5)" : "rgba(226,232,240,0.7)"}`,
                                                    transition: "background .12s ease", cursor: "pointer"
                                                }}
                                                onMouseEnter={e => {
                                                    // Desktop-only  skip on touch devices
                                                    if (window.matchMedia("(hover: none)").matches) return;
                                                    e.currentTarget.style.background = rowHoverBg;
                                                    e.currentTarget.querySelectorAll("[data-sticky]").forEach(td => td.style.background = rowHoverBg);
                                                    const companyTd = e.currentTarget.querySelectorAll("[data-sticky]")[1];
                                                    if (companyTd) {
                                                        const rect = companyTd.getBoundingClientRect();
                                                        setHoveredRow({ ticker: row.ticker, row, anchorRect: rect });
                                                    }
                                                }}
                                                onMouseLeave={e => {
                                                    if (window.matchMedia("(hover: none)").matches) return;
                                                    e.currentTarget.style.background = "";
                                                    e.currentTarget.querySelectorAll("[data-sticky]").forEach(td => td.style.background = stickyBg);
                                                    setHoveredRow(null);
                                                }}
                                                onAuxClick={e => { if (e.button === 1) openTickerFromEvent(e, row.ticker, openTicker); }}
                                                onClick={e => {
                                                    // Desktop: click opens the ticker page (hover already shows the preview)
                                                    if (canHoverPointer()) { setHoveredRow(null); openTickerFromEvent(e, row.ticker, openTicker); return; }
                                                    // Touch devices: first tap shows preview; tap same row again to open the ticker page
                                                    const companyTd = e.currentTarget.querySelectorAll("[data-sticky]")[1];
                                                    if (hoveredRow?.ticker === row.ticker) {
                                                        setHoveredRow(null);
                                                        openTickerFromEvent(e, row.ticker, openTicker);
                                                    } else if (companyTd) {
                                                        const rect = companyTd.getBoundingClientRect();
                                                        setHoveredRow({ ticker: row.ticker, row, anchorRect: rect });
                                                    }
                                                }}>
                                                <td data-sticky="1" style={{
                                                    padding: isMobileTable ? "8px 0 8px 8px" : "12px 0 12px 16px",
                                                    fontSize: isMobileTable ? 11 : 13, color: T.muted, fontFamily: mono,
                                                    fontVariantNumeric: "tabular-nums", textAlign: "left",
                                                    position: "sticky", left: 0, background: stickyBg, zIndex: 2,
                                                    borderRight: `1px solid ${D.panelBorder}`, width: isMobileTable ? 26 : 40
                                                }}>
                                                    {idx + 1}
                                                </td>
                                                <td data-sticky="1" style={{
                                                    padding: isMobileTable ? "8px 8px 8px 6px" : "12px 16px 12px 10px",
                                                    position: "sticky", left: isMobileTable ? 26 : 40, background: stickyBg, zIndex: 2,
                                                    borderRight: `1px solid ${D.panelBorder}`, minWidth: isMobileTable ? 100 : 170
                                                }}>
                                                    <div style={{ display: "flex", alignItems: "center", gap: isMobileTable ? 5 : 8 }}>
                                                        <div style={{
                                                            flexShrink: 0, minWidth: isMobileTable ? 24 : 34, height: isMobileTable ? 16 : 22, borderRadius: 6,
                                                            background: badgeBg, display: "flex", alignItems: "center",
                                                            justifyContent: "center", padding: isMobileTable ? "0 3px" : "0 5px", fontSize: isMobileTable ? 7 : 11,
                                                            fontWeight: 600, letterSpacing: ".04em", color: badgeColor,
                                                            fontFamily: mono, textTransform: "uppercase"
                                                        }}>
                                                            {row.ticker.slice(0, 5)}
                                                        </div>
                                                        {(row.stock_name || row.name) ? (
                                                            <div style={{ display: "flex", flexDirection: "column", minWidth: 0, lineHeight: 1.25 }}>
                                                                <span style={{
                                                                    fontSize: isMobileTable ? 11 : 13, fontWeight: 600, color: T.text,
                                                                    whiteSpace: "nowrap", overflow: "hidden",
                                                                    textOverflow: "ellipsis", maxWidth: isMobileTable ? 85 : 150,
                                                                    fontFamily: sans, letterSpacing: "0"
                                                                }}>
                                                                    {row.stock_name || row.name}
                                                                </span>
                                                                <span style={{
                                                                    fontSize: isMobileTable ? 11 : 11, fontWeight: 500, color: T.muted,
                                                                    fontFamily: mono, letterSpacing: ".02em"
                                                                }}>
                                                                    {row.ticker}
                                                                </span>
                                                            </div>
                                                        ) : (
                                                            <span style={{
                                                                fontSize: isMobileTable ? 11 : 15, fontWeight: 600, color: T.text,
                                                                whiteSpace: "nowrap", overflow: "hidden",
                                                                textOverflow: "ellipsis", maxWidth: isMobileTable ? 75 : 120,
                                                                fontFamily: sans, letterSpacing: "0"
                                                            }}>
                                                                {row.ticker}
                                                            </span>
                                                        )}
                                                    </div>
                                                </td>

                                                {visibleCols.close && (
                                                    <td style={{
                                                        padding: isMobileTable ? "8px 8px" : "12px 16px", fontFamily: mono, fontSize: isMobileTable ? 11 : 15,
                                                        color: T.text, fontWeight: 600,
                                                        textAlign: "right", fontVariantNumeric: "tabular-nums",
                                                        position: "relative"
                                                    }}>
                                                        {row.close != null ? fmtINR(row.close) : ""}
                                                    </td>
                                                )}
                                                {scoreKey && (() => {
                                                    const sv = Number(row[scoreKey] ?? 0);
                                                    const sl = formatVal ? formatVal(sv, row) : sv.toFixed(2);
                                                    return (
                                                        <td style={{ padding: isMobileTable ? "8px 8px" : "12px 16px", textAlign: "right" }}>
                                                            <span style={{
                                                                display: "inline-block", padding: isMobileTable ? "2px 6px" : "3px 9px", borderRadius: 6,
                                                                background: withAlpha(accentOrFallback, isDark ? 0.18 : 0.10),
                                                                border: `1px solid ${withAlpha(accentOrFallback, 0.28)}`,
                                                                color: accentOrFallback, fontFamily: mono,
                                                                fontWeight: 600, fontSize: isMobileTable ? 11 : 15, fontVariantNumeric: "tabular-nums"
                                                            }}>
                                                                {sl}
                                                            </span>
                                                        </td>
                                                    );
                                                })()}
                                                {dynColDefs.map(c => {
                                                    const v = row[c.key];
                                                    const fmt = fmtCell(row, c.key);
                                                    const isRet = ["ret_3m", "ret_6m", "ret_12m", "pct_from_52w_high", "pct_from_52w_low"].includes(c.key);
                                                    const isRS = ["rs_3m", "rs_6m", "rs_12m"].includes(c.key);
                                                    const isRating = c.key === "rs_rating";
                                                    const isRelVol = c.key === "rel_volume";
                                                    const isWeinsteinTrend = ["mansfield_rs", "mansfield_rs_slope", "sma150_slope_pct", "pct_to_breakout", "distance_from_sma50", "distance_from_sma200"].includes(c.key);
                                                    const isStageLabel = c.key === "stage_label";
                                                    const isSetupStatus = c.key === "setup_status";
                                                    let cellColor = T.subtext;
                                                    if (isRet) cellColor = retColor(c.key, v);
                                                    else if (isRS) cellColor = isDark ? "#0ea5e9" : "#0284c7";
                                                    else if (isRating && v != null) {
                                                        const rv = Number(v);
                                                        cellColor = rv >= 90 ? posClr : rv >= 75 ? (isDark ? "#f97316" : "#ea580c") : T.subtext;
                                                    } else if (isRelVol && v != null) {
                                                        const rv = Number(v);
                                                        cellColor = rv >= 2 ? posClr : rv >= 1 ? T.text : T.subtext;
                                                    } else if (isWeinsteinTrend && v != null) {
                                                        cellColor = retColor(c.key, v);
                                                    } else if (isStageLabel && v != null) {
                                                        cellColor = v === "Advancing" ? posClr : v === "Declining" ? negClr : T.subtext;
                                                    } else if (isSetupStatus && v != null) {
                                                        cellColor = v === "BREAKDOWN_CONFIRMED" ? negClr : v === "NEAR_BREAKDOWN" ? (isDark ? "#f97316" : "#ea580c") : T.subtext;
                                                    }
                                                    return (
                                                        <td key={c.key} style={{
                                                            padding: isMobileTable ? "8px 8px" : "12px 16px", fontFamily: mono,
                                                            fontSize: isMobileTable ? 11 : 15, fontWeight: (isRet || isRating || isRelVol || isWeinsteinTrend || isStageLabel || isSetupStatus) ? 600 : 400,
                                                            textAlign: "right", fontVariantNumeric: "tabular-nums",
                                                            color: fmt == null ? T.muted : cellColor,
                                                            whiteSpace: "nowrap"
                                                        }}>
                                                            {fmt ?? ""}
                                                        </td>
                                                    );
                                                })}
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        )}
                    </div>

                    {/* ── PRICE SOURCE + PAGINATION FOOTER ── */}
                    <div style={{
                        flexShrink: 0, borderTop: `1px solid ${T.border}`,
                        padding: "5px 16px", display: "flex", alignItems: "center",
                        justifyContent: "space-between", flexWrap: "wrap", gap: 8,
                        background: T.surface || T.card
                    }}>
                        <span className="sdv-price-footer" style={{ fontSize: 11, color: T.subtext, fontFamily: "'IBM Plex Mono',monospace" }}>
                            Prices (EOD){dataUpdatedAt != null && ` \u00B7 Updated ${fmtUpdatedAt(dataUpdatedAt)}`}
                        </span>

                        {filteredRows.length > 0 && (
                            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                                <span style={{ fontSize: 11, color: T.subtext, fontFamily: mono, fontVariantNumeric: "tabular-nums" }}>
                                    {pageStart + 1}{"\u2013"}{Math.min(pageStart + PAGE_SIZE, filteredRows.length)} of {filteredRows.length}
                                </span>
                                <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                                    <button
                                        onClick={() => goToPage(page - 1)}
                                        disabled={page <= 1}
                                        style={{
                                            padding: "4px 10px", fontSize: 11, fontWeight: 600, fontFamily: sans,
                                            borderRadius: 6, border: `1px solid ${D.panelBorder}`,
                                            background: "transparent", color: page <= 1 ? T.muted : T.text,
                                            cursor: page <= 1 ? "default" : "pointer", opacity: page <= 1 ? 0.5 : 1
                                        }}>
                                        Prev
                                    </button>
                                    <span style={{
                                        fontSize: 11, color: T.text, fontFamily: mono, fontWeight: 600,
                                        padding: "0 6px", fontVariantNumeric: "tabular-nums"
                                    }}>
                                        {page} / {totalPages}
                                    </span>
                                    <button
                                        onClick={() => goToPage(page + 1)}
                                        disabled={page >= totalPages}
                                        style={{
                                            padding: "4px 10px", fontSize: 11, fontWeight: 600, fontFamily: sans,
                                            borderRadius: 6, border: `1px solid ${D.panelBorder}`,
                                            background: "transparent", color: page >= totalPages ? T.muted : T.text,
                                            cursor: page >= totalPages ? "default" : "pointer", opacity: page >= totalPages ? 0.5 : 1
                                        }}>
                                        Next
                                    </button>
                                </div>
                            </div>
                        )}
                    </div>
                </div>

                {/*  CHART PREVIEW POPOVER  */}
                {hoveredRow && (
                    <ChartPreviewPopover
                        ticker={hoveredRow.ticker}
                        row={hoveredRow.row}
                        T={T}
                        accentColor={accentOrFallback}
                        anchorRect={hoveredRow.anchorRect}
                        industryMap={industryMap}
                    />
                )}
            </div>
        </div>
    );
}

/* 
   PATTERN FILTER MODULE  weekly candlestick pattern scans, loaded straight
   from the `pattern_filters` Supabase table (Morning Star / Bullish
   Engulfing / Hammer). Self-contained: owns its own tabs, fetch, sort and
   pagination, so it drops into ScreensModule the same way ScreenDetailView
   does (full-width swap, back button returns to the library).
 */
const PATTERN_FILTER_TABS = [
    { id: "MORNING_STAR", label: "Morning Star", desc: "Bearish-to-bullish 3-candle reversal — a down candle, a small-bodied indecision candle, then a strong up candle." },
    { id: "BULLISH_ENGULFING", label: "Bullish Engulfing", desc: "A down candle fully engulfed by the next candle's up move — buyers overwhelming sellers." },
    { id: "HAMMER", label: "Hammer", desc: "Small body near the top of the range with a long lower wick — sellers pushed price down, buyers pushed it back up." },
];

function PatternFilterModule({ T, onBack, initialTab, industryMap, universe, universeSet, universeLoading }) {
    const isDark = T.bg !== THEMES.light.bg;
    const sans = "'IBM Plex Sans', system-ui, sans-serif";
    const mono = "'IBM Plex Mono', monospace";
    const D = useMemo(() => buildDashboardTheme(T), [T]);
    const ACCENT = isDark ? "#6366f1" : "#4f46e5";
    // Same mobile breakpoint ScreenDetailView's table uses
    const isMobileTable = useViewportBelow(640);
    const [tickerCopyState, setTickerCopyState] = useState("idle"); // idle | copied | error
    const copyTimerRef = useRef(null);
    useEffect(() => () => clearTimeout(copyTimerRef.current), []);

    const [activeTab, setActiveTab] = useState(initialTab || PATTERN_FILTER_TABS[0].id);
    const [rowsByTab, setRowsByTab] = useState({});
    const [loadingTab, setLoadingTab] = useState(activeTab);
    const [errorsByTab, setErrorsByTab] = useState({});
    const [sortKey, setSortKey] = useState("ret_3m");
    const [sortDir, setSortDir] = useState("desc");
    const [page, setPage] = useState(1);
    const PAGE_SIZE = 25;
    // Quick exchange filter + numeric add-filter chips (mirrors ScreenDetailView's filter bar)
    const [exchangeFilter, setExchangeFilter] = useState("ALL"); // ALL | NSE | BSE
    const [filters, setFilters] = useState([]);
    const [addFilterOpen, setAddFilterOpen] = useState(false);
    const addFilterRef = useRef(null);
    const tableRef = useRef(null);
    const outerRef = useRef(null);
    // Chart preview popover  same mechanism as ScreenDetailView
    const [hoveredRow, setHoveredRow] = useState(null); // { ticker, row, anchorRect }
    const openTicker = useContext(OpenTickerContext); // click a row -> PremiumTickerDashboard

    useEffect(() => {
        if (!addFilterOpen) return;
        const h = e => { if (addFilterRef.current && !addFilterRef.current.contains(e.target)) setAddFilterOpen(false); };
        document.addEventListener("mousedown", h); return () => document.removeEventListener("mousedown", h);
    }, [addFilterOpen]);

    // Dismiss chart preview when tapping outside the table (touch devices)
    useEffect(() => {
        if (!hoveredRow) return;
        const h = e => { if (tableRef.current && !tableRef.current.contains(e.target)) setHoveredRow(null); };
        document.addEventListener("touchstart", h, { passive: true });
        return () => document.removeEventListener("touchstart", h);
    }, [hoveredRow]);

    useEffect(() => {
        let cancelled = false;
        setLoadingTab(activeTab);
        _fetchPatternFilters(activeTab)
            .then(rows => {
                if (cancelled) return;
                setRowsByTab(p => ({ ...p, [activeTab]: rows }));
                setErrorsByTab(p => ({ ...p, [activeTab]: null }));
            })
            .catch(e => {
                if (cancelled) return;
                console.error("[PatternFilter] fetch failed:", e);
                setErrorsByTab(p => ({ ...p, [activeTab]: "Couldn't load this scan. Please try again." }));
            })
            .finally(() => { if (!cancelled) setLoadingTab(t => t === activeTab ? null : t); });
        return () => { cancelled = true; };
    }, [activeTab]);

    useEffect(() => { setPage(1); }, [activeTab, sortKey, sortDir, exchangeFilter, filters]);
    // Reset quick filters when switching pattern tabs so a filter set for one
    // pattern doesn't silently hide results on the next
    useEffect(() => { setExchangeFilter("ALL"); setFilters([]); }, [activeTab]);

    const isLoading = (loadingTab === activeTab && !rowsByTab[activeTab]) || (universe !== "all" && universeLoading);
    const error = errorsByTab[activeTab];
    const rawRows = rowsByTab[activeTab] || [];
    const activeMeta = PATTERN_FILTER_TABS.find(t => t.id === activeTab);

    // The table shows only the most recent detection week for the active
    // pattern — pattern_filters accumulates one row per stock per week, so
    // without this the table mixes several weeks' worth of hits together.
    const latestWeekEnd = useMemo(() => {
        if (!rawRows.length) return null;
        return rawRows.reduce((max, r) => (r.week_end && (!max || r.week_end > max) ? r.week_end : max), null);
    }, [rawRows]);

    const latestWeekRows = useMemo(
        () => (latestWeekEnd ? rawRows.filter(r => r.week_end === latestWeekEnd) : []),
        [rawRows, latestWeekEnd]
    );

    // Same "latest week only" logic, used for the small count badge on each
    // tab pill so it reflects what the table will actually show once opened.
    const latestWeekCountFor = (rows) => {
        if (!rows || !rows.length) return 0;
        const maxWk = rows.reduce((m, r) => (r.week_end && (!m || r.week_end > m) ? r.week_end : m), null);
        return applyUniverse(rows.filter(r => r.week_end === maxWk)).length;
    };

    // Mirrors ScreensModule's filterByUniverse so the All / Nifty 500 / F&O
    // toggle stays in sync between the preview cards and this full-screen view
    const applyUniverse = useCallback(rows => {
        if (universe === "all") return rows;
        if (universeLoading || !universeSet) return [];
        if (universeSet.size === 0) return rows;
        return rows.filter(r => universeSet.has(r.ticker));
    }, [universe, universeSet, universeLoading]);

    // Quick exchange filter + numeric add-filter chips applied on top of the
    // latest-week rows, before sorting
    const filteredWeekRows = useMemo(() => {
        let r = applyUniverse(latestWeekRows);
        if (exchangeFilter !== "ALL") r = r.filter(x => x.exchange === exchangeFilter);
        for (const f of filters) {
            const val = parseFloat(f.value); if (isNaN(val)) continue;
            r = r.filter(row => {
                const rv = Number(row[f.key] ?? 0);
                if (f.op === ">") return rv > val;
                if (f.op === ">=") return rv >= val;
                if (f.op === "<") return rv < val;
                return rv <= val;
            });
        }
        return r;
    }, [latestWeekRows, exchangeFilter, filters, applyUniverse]);

    const addFilter = key => {
        const def = PATTERN_FILTER_DEFS.find(f => f.key === key);
        setFilters(fs => [...fs, { id: Date.now(), key, op: def?.defaultOp || ">", value: "" }]);
        setAddFilterOpen(false);
    };

    // Pre-warm chart cache for visible rows so hover popover is instant
    useEffect(() => {
        if (!filteredWeekRows || filteredWeekRows.length === 0) return;
        prefetchWeeklyCharts(filteredWeekRows.map(r => r.ticker), { limit: 10 });
    }, [filteredWeekRows]);

    const sortedRows = useMemo(() => {
        const r = [...filteredWeekRows];
        r.sort((a, b) => {
            const av = a[sortKey], bv = b[sortKey];
            if (av == null && bv == null) return 0;
            if (av == null) return 1;
            if (bv == null) return -1;
            const an = Number(av), bn = Number(bv);
            if (!isNaN(an) && !isNaN(bn) && sortKey !== "week_end" && sortKey !== "week_start" && sortKey !== "ticker" && sortKey !== "name" && sortKey !== "exchange") {
                return sortDir === "desc" ? bn - an : an - bn;
            }
            return sortDir === "desc" ? String(bv).localeCompare(String(av)) : String(av).localeCompare(String(bv));
        });
        return r;
    }, [filteredWeekRows, sortKey, sortDir]);

    const totalPages = Math.max(1, Math.ceil(sortedRows.length / PAGE_SIZE));
    const pageStart = (page - 1) * PAGE_SIZE;
    const pagedRows = useMemo(() => sortedRows.slice(pageStart, pageStart + PAGE_SIZE), [sortedRows, pageStart]);
    const goToPage = p => setPage(Math.min(Math.max(1, p), totalPages));
    usePageStickyThead(outerRef, tableRef, page);

    const handleSort = key => {
        if (sortKey === key) setSortDir(d => d === "desc" ? "asc" : "desc");
        else { setSortKey(key); setSortDir(key === "ticker" || key === "name" ? "asc" : "desc"); }
    };

    const posClr = isDark ? "#4ade80" : "#16a34a";
    const negClr = T.neg;

    const columns = [
        { key: "ticker", label: "Ticker", align: "left", width: 120 },
        { key: "name", label: "Company", align: "left", width: 220 },
        { key: "week_end", label: "Week End", align: "left", width: 100 },
        { key: "close", label: "Close", align: "right", width: 90 },
        { key: "ret_3m", label: "3M Ret", align: "right", width: 90 },
        { key: "ret_6m", label: "6M Ret", align: "right", width: 90 },
        { key: "ret_12m", label: "12M Ret", align: "right", width: 90 },
    ];

    const fmtCell = (row, key) => {
        const v = row[key];
        if (v == null || v === "") return null;
        if (["open", "high", "low", "close"].includes(key)) return fmtINR(v);
        if (key === "volume") return Number(v).toLocaleString("en-IN");
        if (["ret_3m", "ret_6m", "ret_12m"].includes(key)) return fmtPct(Number(v));
        if (key === "week_end") return String(v).slice(0, 10);
        return String(v);
    };

    // Export CSV  full sortedRows set (current pattern tab, latest week,
    // current filters/sort), same fixed column set the table renders.
    const handleExportCsv = () => {
        const headers = columns.map(c => c.label);
        const rows = sortedRows.map(row => columns.map(c => fmtCell(row, c.key) ?? ""));
        const safeName = (activeMeta?.label || activeTab || "pattern").replace(/[^a-z0-9]+/gi, "_").replace(/^_+|_+$/g, "");
        _downloadCsv(`${safeName}.csv`, headers, rows);
    };

    const cellColor = (key, v) => {
        if (v == null || v === "") return T.muted;
        if (["ret_3m", "ret_6m", "ret_12m"].includes(key)) return Number(v) >= 0 ? posClr : negClr;
        if (key === "ticker") return T.text;
        return T.text;
    };

    const SortArrow = ({ k }) => sortKey !== k
        ? <span style={{ opacity: .2, marginLeft: 2, fontSize: 11 }}></span>
        : <span style={{ marginLeft: 2, color: ACCENT, fontSize: 11 }}>{sortDir === "desc" ? "" : ""}</span>;

    const sortLabel = (columns.find(c => c.key === sortKey) || {}).label || sortKey;

    // Copy every ticker on the current page, comma-separated (same as ScreenDetailView)
    const handleCopyTickers = async () => {
        const text = pagedRows.map(r => r.ticker).filter(Boolean).join(",");
        if (!text) return;
        let ok = false;
        try {
            if (navigator.clipboard && window.isSecureContext) {
                await navigator.clipboard.writeText(text);
                ok = true;
            }
        } catch (_) { /* fall through to the legacy path */ }
        if (!ok) {
            try {
                const ta = document.createElement("textarea");
                ta.value = text;
                ta.setAttribute("readonly", "");
                ta.style.cssText = "position:fixed;top:-1000px;opacity:0";
                document.body.appendChild(ta);
                ta.select();
                ok = document.execCommand("copy");
                document.body.removeChild(ta);
            } catch (_) { ok = false; }
        }
        setTickerCopyState(ok ? "copied" : "error");
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = setTimeout(() => setTickerCopyState("idle"), 2200);
    };

    return (
        <div className="pfv-outer" ref={outerRef} style={{
            display: "flex", flexDirection: "column", width: "100%", height: "100%",
            background: T.bg, color: T.text, fontFamily: sans, flex: 1, minHeight: 0, overflow: "hidden"
        }}>
            <style>{`
        .pfv-shell { width:min(100%, 1400px); margin:0 auto; display:flex; flex-direction:column; flex:1; min-height:0; padding:16px 18px 20px; gap:14px; }
        .pfv-topcard { flex-shrink:0; border:1px solid ${T.border}; border-radius:10px; overflow:hidden; background:${D.panelBg}; box-shadow:${D.shadowMd}; }
        .pfv-hero { padding:20px 22px 18px; border-bottom:1px solid ${T.border}; }
        .pfv-tabbar { flex-shrink:0; display:flex; align-items:center; gap:8px; padding:12px 20px; flex-wrap:wrap; border-bottom:1px solid ${T.border}; }
        .pfv-tab {
          padding:8px 14px; border-radius:10px; border:1px solid ${T.border}; background:${T.card};
          color:${T.subtext}; font-size:12px; font-weight:600; font-family:${sans}; cursor:pointer;
          transition:.12s; white-space:nowrap;
        }
        .pfv-tab.active { background:${ACCENT}; border-color:${ACCENT}; color:#fff; }
        .pfv-table-shell {
          flex:1; min-height:0; display:flex; flex-direction:column; overflow:hidden; border:1px solid ${T.border}; border-radius:10px;
          background:${D.panelBg}; box-shadow:${D.shadowMd};
        }
        .pfv-table-topline {
          padding:12px 16px; display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap;
          border-bottom:1px solid ${T.border}; background:${isDark ? "rgba(255,255,255,0.03)" : "rgba(248,250,252,0.92)"};
        }
        .pfv-copy-btn {
          display:inline-flex; align-items:center; gap:8px; height:32px; padding:0 5px 0 11px; border-radius:10px; cursor:pointer;
          font-family:${sans}; font-size:12px; font-weight:600; line-height:1; color:${T.text}; white-space:nowrap;
          border:1px solid ${T.border}; background:transparent; transition:border-color .15s ease, color .15s ease;
        }
        .pfv-copy-btn:hover:not(:disabled) { border-color:${ACCENT}88; }
        .pfv-copy-btn:focus-visible { outline:2px solid ${ACCENT}; outline-offset:2px; }
        .pfv-copy-btn:disabled { opacity:.45; cursor:not-allowed; }
        .pfv-copy-ico { display:inline-flex; align-items:center; justify-content:center; color:${T.subtext}; }
        .pfv-copy-count {
          display:inline-flex; align-items:center; justify-content:center; min-width:24px; height:22px; padding:0 7px; border-radius:6px;
          font-family:${mono}; font-size:11px; font-weight:600; color:${T.subtext}; background:${D.pillBg}; font-variant-numeric:tabular-nums;
        }
        .pfv-copy-btn.is-copied { color:${isDark ? "#4ade80" : "#15803d"}; border-color:${isDark ? "#4ade8099" : "#16a34a88"}; }
        .pfv-copy-btn.is-copied .pfv-copy-ico { color:inherit; }
        .pfv-copy-btn.is-copied .pfv-copy-count { background:#16a34a; color:#fff; }
        .pfv-copy-btn.is-error { color:${T.neg}; border-color:${T.neg}88; }
        .pfv-copy-btn.is-error .pfv-copy-count { background:${T.neg}; color:#fff; }
        .pfv-copy-pop { animation:pfvCopyPop .35s cubic-bezier(.2,1.4,.4,1) both; }
        @keyframes pfvCopyPop { 0% { transform:scale(.3); opacity:0; } 100% { transform:scale(1); opacity:1; } }
        /* Desktop: whole view scrolls; table scrolls inside a pinned-header box (same as ScreenDetailView). */
        @media (min-width:601px) {
          .pfv-outer { overflow-y:auto !important; overflow-x:hidden !important; }
          .pfv-shell { flex:0 0 auto; }
          .pfv-table-shell { flex:0 0 auto; }
          .pfv-table-wrap { flex:0 0 auto !important; overflow-x:auto !important; overflow-y:hidden !important; min-height:260px; }
        }
        .pfv-mobile-back { display:none; }
        @media (max-width:600px) {
          .pfv-outer { overflow:hidden; }
          .pfv-shell { padding:0; gap:0; width:100%; }
          .pfv-topcard { border-radius:0; border:none; box-shadow:none; border-bottom:1px solid ${T.border}; }
          .pfv-hero { display:none !important; }
          .pfv-mobile-back {
            display:flex; align-items:center; gap:10px; flex-shrink:0;
            padding:0 14px; height:46px;
            background:${T.surface}; border-bottom:1px solid ${T.border};
          }
          .pfv-tabbar { flex-wrap:nowrap; overflow-x:auto; -webkit-overflow-scrolling:touch; padding:10px 14px; border-bottom:none; }
          .pfv-tab { flex-shrink:0; }
          .pfv-filterbar { flex-wrap:nowrap !important; overflow-x:auto; -webkit-overflow-scrolling:touch; padding:8px 14px !important; border-bottom:none !important; }
          .pfv-table-topline { padding:8px 12px; }
          .pfv-topline-sort { display:none !important; }
          .pfv-table-shell { flex:1; min-height:0; border-radius:0; border:none; border-top:1px solid ${T.border}; box-shadow:none; }
        }
      `}</style>

            <div className="pfv-mobile-back" onClick={onBack} style={{ cursor: "pointer" }}>
                <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor"
                    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M10 3L5 8l5 5" />
                </svg>
                <span style={{ fontSize: 13, fontWeight: 600, color: T.text, fontFamily: sans }}>
                    {activeMeta?.label || "Pattern Filters"}
                </span>
            </div>

            <div className="pfv-shell">
                <div className="pfv-topcard">
                    <div className="pfv-hero">
                        <button onClick={onBack}
                            style={{
                                display: "flex", alignItems: "center", gap: 6,
                                padding: "0 0 12px", border: "none", background: "transparent",
                                color: T.subtext, cursor: "pointer", fontSize: 13,
                                fontFamily: sans, transition: "color .12s"
                            }}
                            onMouseEnter={e => e.currentTarget.style.color = T.text}
                            onMouseLeave={e => e.currentTarget.style.color = T.subtext}>
                            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor"
                                strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M10 3L5 8l5 5" />
                            </svg>
                            Screens
                        </button>
                        <div style={{
                            display: "inline-flex", alignItems: "center", gap: 8, padding: "7px 11px", borderRadius: 999,
                            border: `1px solid ${ACCENT}22`, background: `${ACCENT}12`, color: ACCENT,
                            fontSize: 11, fontWeight: 600, letterSpacing: ".1em", textTransform: "uppercase"
                        }}>
                            <span style={{ width: 7, height: 7, borderRadius: "50%", background: ACCENT, boxShadow: `0 0 0 5px ${ACCENT}16` }} />
                            Chart Patterns
                        </div>
                        <div style={{ marginTop: 14, display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                            <div style={{ width: 4, height: 20, borderRadius: 999, background: ACCENT, flexShrink: 0 }} />
                            <div style={{ fontSize: 20, fontWeight: 600, letterSpacing: "-.02em", color: T.text, lineHeight: 1.2 }}>
                                Pattern Filters
                            </div>
                        </div>
                        {activeMeta && (
                            <div style={{ marginTop: 8, fontSize: 13, color: T.subtext, lineHeight: 1.65, maxWidth: 760 }}>
                                {activeMeta.desc}
                            </div>
                        )}
                    </div>

                    <div className="pfv-tabbar">
                        {PATTERN_FILTER_TABS.map(tab => (
                            <button key={tab.id} className={`pfv-tab${activeTab === tab.id ? " active" : ""}`}
                                onClick={() => setActiveTab(tab.id)}>
                                {tab.label}
                                {rowsByTab[tab.id] && (
                                    <span style={{ marginLeft: 6, opacity: .75, fontFamily: mono, fontSize: 11 }}>
                                        {latestWeekCountFor(rowsByTab[tab.id])}
                                    </span>
                                )}
                            </button>
                        ))}
                    </div>

                    {/*  FILTER BAR  */}
                    <div className="pfv-filterbar" style={{
                        flexShrink: 0, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap",
                        padding: "10px 20px", borderBottom: `1px solid ${T.border}`
                    }}>
                        {["ALL", "NSE", "BSE"].map(v => (
                            <button key={v} onClick={() => setExchangeFilter(v)}
                                style={{
                                    height: 28, padding: "0 10px", borderRadius: 6, fontSize: 11,
                                    fontFamily: sans, cursor: "pointer", transition: ".12s",
                                    fontWeight: exchangeFilter === v ? 600 : 500,
                                    border: exchangeFilter === v ? `1px solid ${ACCENT}` : `1px solid ${D.panelBorder}`,
                                    background: exchangeFilter === v ? `${ACCENT}14` : T.card,
                                    color: exchangeFilter === v ? ACCENT : T.subtext
                                }}>
                                {v === "ALL" ? "All Exchanges" : v}
                            </button>
                        ))}
                        <div style={{ width: 1, height: 18, background: T.border, margin: "0 2px" }} />

                        {filters.map(f => {
                            const def = PATTERN_FILTER_DEFS.find(d => d.key === f.key);
                            return (
                                <div key={f.id} style={{
                                    display: "inline-flex", alignItems: "stretch",
                                    height: 30, borderRadius: 6, border: `1px solid ${D.panelBorder}`,
                                    background: T.card, overflow: "hidden", flexShrink: 0,
                                    fontSize: 12, fontFamily: sans
                                }}>
                                    <div style={{
                                        display: "flex", alignItems: "center", padding: "0 10px",
                                        background: isDark ? "rgba(255,255,255,0.03)" : "rgba(0,0,0,0.02)",
                                        borderRight: `1px solid ${D.panelBorder}`
                                    }}>
                                        <span style={{ fontSize: 12, fontWeight: 600, color: T.text, whiteSpace: "nowrap" }}>
                                            {def?.label || f.key}
                                        </span>
                                    </div>
                                    <div style={{ display: "flex", alignItems: "center", borderRight: `1px solid ${D.panelBorder}` }}>
                                        <select value={f.op}
                                            onChange={e => setFilters(fs => fs.map(x => x.id === f.id ? { ...x, op: e.target.value } : x))}
                                            style={{
                                                appearance: "none", WebkitAppearance: "none",
                                                background: "transparent", border: "none", outline: "none",
                                                fontFamily: mono, fontSize: 11, fontWeight: 600,
                                                color: ACCENT, padding: "0 14px 0 8px",
                                                height: 30, letterSpacing: ".04em", cursor: "pointer"
                                            }}>
                                            {[">", ">=", "<", "<="].map(o => <option key={o} value={o}>{o}</option>)}
                                        </select>
                                    </div>
                                    <input type="number" value={f.value} placeholder="value"
                                        onChange={e => setFilters(fs => fs.map(x => x.id === f.id ? { ...x, value: e.target.value } : x))}
                                        style={{
                                            width: 60, height: 30, border: "none", outline: "none",
                                            background: "transparent", fontFamily: mono,
                                            fontSize: 12, fontWeight: 600, color: T.text,
                                            padding: "0 8px", textAlign: "right"
                                        }} />
                                    <button
                                        onClick={() => setFilters(fs => fs.filter(x => x.id !== f.id))}
                                        style={{
                                            width: 24, height: 30, border: "none",
                                            borderLeft: `1px solid ${D.panelBorder}`, background: "transparent",
                                            cursor: "pointer", color: T.muted,
                                            display: "flex", alignItems: "center", justifyContent: "center"
                                        }}
                                        onMouseEnter={e => { e.currentTarget.style.color = T.neg; }}
                                        onMouseLeave={e => { e.currentTarget.style.color = T.muted; }}>
                                        <svg width="7" height="7" viewBox="0 0 8 8" fill="none" stroke="currentColor"
                                            strokeWidth="1.5" strokeLinecap="round">
                                            <path d="M1 1l6 6M7 1L1 7" />
                                        </svg>
                                    </button>
                                </div>
                            );
                        })}

                        <div style={{ position: "relative" }} ref={addFilterRef}>
                            <button onClick={() => setAddFilterOpen(o => !o)}
                                style={{
                                    display: "inline-flex", alignItems: "center", gap: 6,
                                    height: 30, padding: "0 12px", background: T.card,
                                    border: `1px dashed ${D.panelBorder}`, borderRadius: 6,
                                    color: T.muted, cursor: "pointer", fontSize: 12,
                                    fontFamily: sans, transition: "border-color .12s, color .12s"
                                }}
                                onMouseEnter={e => { e.currentTarget.style.borderColor = `${ACCENT}66`; e.currentTarget.style.color = T.text; }}
                                onMouseLeave={e => { e.currentTarget.style.borderColor = D.panelBorder; e.currentTarget.style.color = T.muted; }}>
                                <svg width="9" height="9" viewBox="0 0 10 10" fill="none" stroke="currentColor"
                                    strokeWidth="1.6" strokeLinecap="round">
                                    <line x1="5" y1="1" x2="5" y2="9" /><line x1="1" y1="5" x2="9" y2="5" />
                                </svg>
                                Add Filter
                            </button>
                            {addFilterOpen && (
                                <div style={{
                                    position: "absolute", top: 34, left: 0, zIndex: 200,
                                    background: T.card, border: `1px solid ${D.panelBorder}`, borderRadius: 6,
                                    boxShadow: `0 6px 24px ${T.shadow}`, padding: "4px 0",
                                    minWidth: 170, fontFamily: sans
                                }}>
                                    {PATTERN_FILTER_DEFS.map(d => (
                                        <div key={d.key} onClick={() => addFilter(d.key)}
                                            style={{ padding: "7px 13px", fontSize: 12, cursor: "pointer", color: T.subtext }}
                                            onMouseEnter={e => { e.currentTarget.style.background = T.hover; e.currentTarget.style.color = T.text; }}
                                            onMouseLeave={e => { e.currentTarget.style.background = "transparent"; e.currentTarget.style.color = T.subtext; }}>
                                            {d.label}
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>

                        {(filters.length > 0 || exchangeFilter !== "ALL") && (
                            <button onClick={() => { setFilters([]); setExchangeFilter("ALL"); }}
                                style={{
                                    background: "none", border: "none", cursor: "pointer",
                                    color: T.muted, fontSize: 12, fontFamily: sans, padding: "0 4px"
                                }}
                                onMouseEnter={e => e.currentTarget.style.color = T.text}
                                onMouseLeave={e => e.currentTarget.style.color = T.muted}>
                                Clear all
                            </button>
                        )}

                        <div style={{ flex: 1 }} />

                        <button onClick={handleExportCsv}
                            style={{
                                display: "inline-flex", alignItems: "center", gap: 6,
                                height: 30, padding: "0 12px", background: T.card,
                                border: `1px solid ${D.panelBorder}`, borderRadius: 6,
                                color: T.subtext, cursor: "pointer", fontSize: 12,
                                fontFamily: sans, transition: "border-color .12s, color .12s"
                            }}
                            onMouseEnter={e => { e.currentTarget.style.borderColor = `${ACCENT}66`; e.currentTarget.style.color = T.text; }}
                            onMouseLeave={e => { e.currentTarget.style.borderColor = D.panelBorder; e.currentTarget.style.color = T.subtext; }}>
                            <svg width="9" height="9" viewBox="0 0 16 16" fill="none" stroke="currentColor"
                                strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M8 1v9M8 10l-3-3M8 10l3-3" /><path d="M2 12v2a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1v-2" />
                            </svg>
                            Export CSV
                        </button>
                    </div>

                </div>

                <div className="pfv-table-shell">
                    <div className="pfv-table-topline">
                        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                            <button type="button"
                                className={`pfv-copy-btn${tickerCopyState === "copied" ? " is-copied" : tickerCopyState === "error" ? " is-error" : ""}`}
                                onClick={handleCopyTickers}
                                disabled={pagedRows.length === 0}
                                title="Copy all tickers on this page as a comma-separated list"
                                aria-label={`Copy ${pagedRows.length} tickers as a comma-separated list`}>
                                <span className="pfv-copy-ico">
                                    {tickerCopyState === "copied" ? (
                                        <svg className="pfv-copy-pop" width="14" height="14" viewBox="0 0 16 16" fill="none"
                                            stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                                            <path d="M3 8.5l3.2 3.2L13 4.8" />
                                        </svg>
                                    ) : (
                                        <svg width="14" height="14" viewBox="0 0 16 16" fill="none"
                                            stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                                            <rect x="5.5" y="5.5" width="8" height="8" rx="1.8" />
                                            <path d="M10.5 5.5V4a1.8 1.8 0 0 0-1.8-1.8H4A1.8 1.8 0 0 0 2.2 4v4.7A1.8 1.8 0 0 0 4 10.5h1.5" />
                                        </svg>
                                    )}
                                </span>
                                <span>{tickerCopyState === "copied" ? "Copied" : tickerCopyState === "error" ? "Couldn't copy" : "Copy tickers"}</span>
                                <span className="pfv-copy-count">{pagedRows.length}</span>
                            </button>
                            <span role="status" aria-live="polite"
                                style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }}>
                                {tickerCopyState === "copied" ? `${pagedRows.length} tickers copied` : ""}
                            </span>
                        </div>
                        <div className="pfv-topline-sort" style={{ fontFamily: mono, fontSize: 11, color: T.subtext }}>
                            {sortKey ? <>Sorted by <strong style={{ color: T.text, fontWeight: 600 }}>{sortLabel}</strong>{sortDir === "desc" ? ", high to low" : ", low to high"}</> : "Default sort"}
                        </div>
                    </div>

                    <div ref={tableRef} className="pfv-table-wrap" style={{
                        flex: 1, overflow: "auto", scrollbarWidth: "thin",
                        scrollbarColor: `${T.border} transparent`,
                        WebkitOverflowScrolling: "touch"
                    }}>
                        {isLoading ? (
                            <div style={{
                                display: "flex", alignItems: "center", justifyContent: "center",
                                height: "100%", minHeight: 240, gap: 10, color: T.subtext
                            }}>
                                <div style={{
                                    width: 16, height: 16, border: `1.5px solid ${T.border}`,
                                    borderTopColor: ACCENT, borderRadius: "50%",
                                    animation: "finspin .7s linear infinite"
                                }} />
                                <span style={{ fontSize: 12, fontFamily: sans }}>Loading</span>
                            </div>
                        ) : error ? (
                            <div style={{ padding: "60px 20px", textAlign: "center", color: negClr, fontSize: 13 }}>
                                {error}
                            </div>
                        ) : sortedRows.length === 0 ? (
                            <div style={{ padding: "60px 20px", textAlign: "center", color: T.muted, fontSize: 13 }}>
                                <div>
                                    {filters.length > 0 || exchangeFilter !== "ALL"
                                        ? "No stocks match the current filters"
                                        : "No stocks currently match this pattern"}
                                </div>
                            </div>
                        ) : (
                            <table style={{
                                width: "max-content", minWidth: "100%",
                                borderCollapse: "collapse", fontFamily: sans
                            }}>
                                <thead>
                                    <tr style={{
                                        position: "sticky", top: 0, zIndex: 10,
                                        background: D.tableHeadBg, borderBottom: `1px solid ${D.panelBorder}`
                                    }}>
                                        <th style={{
                                            padding: isMobileTable ? "8px 0 8px 8px" : "11px 0 11px 16px", textAlign: "left",
                                            fontSize: isMobileTable ? 11 : 12, fontWeight: 600, letterSpacing: ".01em", color: T.muted,
                                            position: "sticky", left: 0, zIndex: 11,
                                            background: D.tableHeadBg, borderRight: `1px solid ${D.panelBorder}`,
                                            width: isMobileTable ? 26 : 40, whiteSpace: "nowrap"
                                        }}>#</th>
                                        <th onClick={() => handleSort("name")}
                                            style={{
                                                padding: isMobileTable ? "8px 8px 8px 6px" : "11px 16px 11px 10px", textAlign: "left",
                                                fontSize: isMobileTable ? 11 : 12, fontWeight: 600, letterSpacing: ".01em",
                                                color: (sortKey === "name" || sortKey === "ticker") ? ACCENT : T.muted,
                                                cursor: "pointer", userSelect: "none",
                                                position: "sticky", left: isMobileTable ? 26 : 40, zIndex: 11,
                                                background: D.tableHeadBg, borderRight: `1px solid ${D.panelBorder}`,
                                                minWidth: isMobileTable ? 100 : 170, whiteSpace: "nowrap"
                                            }}>
                                            Company <SortArrow k="name" />
                                        </th>
                                        {columns.filter(c => c.key !== "ticker" && c.key !== "name").map(c => (
                                            <th key={c.key} onClick={() => handleSort(c.key)}
                                                style={{
                                                    padding: isMobileTable ? "8px 8px" : "11px 16px", textAlign: "right",
                                                    fontSize: isMobileTable ? 11 : 12, fontWeight: 600, letterSpacing: ".01em", whiteSpace: "nowrap",
                                                    cursor: "pointer", userSelect: "none",
                                                    color: sortKey === c.key ? ACCENT : T.muted,
                                                    background: sortKey === c.key ? (isDark ? `${ACCENT}0d` : `${ACCENT}07`) : D.tableHeadBg,
                                                    borderBottom: sortKey === c.key ? `2px solid ${ACCENT}` : "none",
                                                    transition: "background .1s, color .1s"
                                                }}>
                                                {c.label} <SortArrow k={c.key} />
                                            </th>
                                        ))}
                                    </tr>
                                </thead>
                                <tbody>
                                    {pagedRows.map((row, i) => {
                                        const idx = pageStart + i;
                                        const tk = String(row.ticker || "");
                                        const hue = tk.split("").reduce((h, ch) => h + ch.charCodeAt(0) * 37, 0) % 360;
                                        const badgeBg = isDark ? `hsl(${hue},18%,18%)` : `hsl(${hue},28%,90%)`;
                                        const badgeColor = isDark ? `hsl(${hue},40%,62%)` : `hsl(${hue},35%,32%)`;
                                        const stickyBg = isDark ? T.bg : T.card;
                                        const rowHoverBg = isDark ? "rgba(255,255,255,0.035)" : "rgba(248,250,252,0.85)";
                                        return (
                                            <tr key={row.id || `${row.ticker}-${i}`}
                                                style={{
                                                    borderTop: `1px solid ${isDark ? "rgba(51,65,85,0.5)" : "rgba(226,232,240,0.7)"}`,
                                                    transition: "background .12s ease", cursor: "pointer"
                                                }}
                                                onMouseEnter={e => {
                                                    if (window.matchMedia("(hover: none)").matches) return;
                                                    e.currentTarget.style.background = rowHoverBg;
                                                    e.currentTarget.querySelectorAll("[data-sticky]").forEach(td => td.style.background = rowHoverBg);
                                                    const companyTd = e.currentTarget.querySelectorAll("[data-sticky]")[1];
                                                    if (companyTd) {
                                                        const rect = companyTd.getBoundingClientRect();
                                                        setHoveredRow({ ticker: row.ticker, row, anchorRect: rect });
                                                    }
                                                }}
                                                onMouseLeave={e => {
                                                    if (window.matchMedia("(hover: none)").matches) return;
                                                    e.currentTarget.style.background = "";
                                                    e.currentTarget.querySelectorAll("[data-sticky]").forEach(td => td.style.background = stickyBg);
                                                    setHoveredRow(null);
                                                }}
                                                onAuxClick={e => { if (e.button === 1) openTickerFromEvent(e, row.ticker, openTicker); }}
                                                onClick={e => {
                                                    // Desktop: click opens the ticker page (hover already shows the preview)
                                                    if (canHoverPointer()) { setHoveredRow(null); openTickerFromEvent(e, row.ticker, openTicker); return; }
                                                    // Touch devices: first tap shows preview; tap same row again to open the ticker page
                                                    if (hoveredRow?.ticker === row.ticker) { setHoveredRow(null); openTickerFromEvent(e, row.ticker, openTicker); return; }
                                                    const companyTd = e.currentTarget.querySelectorAll("[data-sticky]")[1];
                                                    if (!companyTd) return;
                                                    const rect = companyTd.getBoundingClientRect();
                                                    setHoveredRow({ ticker: row.ticker, row, anchorRect: rect });
                                                }}>
                                                <td data-sticky="1" style={{
                                                    padding: isMobileTable ? "8px 0 8px 8px" : "12px 0 12px 16px",
                                                    fontSize: isMobileTable ? 11 : 13, color: T.muted, fontFamily: mono,
                                                    fontVariantNumeric: "tabular-nums", textAlign: "left",
                                                    position: "sticky", left: 0, background: stickyBg, zIndex: 2,
                                                    borderRight: `1px solid ${D.panelBorder}`, width: isMobileTable ? 26 : 40
                                                }}>
                                                    {idx + 1}
                                                </td>
                                                <td data-sticky="1" style={{
                                                    padding: isMobileTable ? "8px 8px 8px 6px" : "12px 16px 12px 10px",
                                                    position: "sticky", left: isMobileTable ? 26 : 40, background: stickyBg, zIndex: 2,
                                                    borderRight: `1px solid ${D.panelBorder}`, minWidth: isMobileTable ? 100 : 170
                                                }}>
                                                    <div style={{ display: "flex", alignItems: "center", gap: isMobileTable ? 5 : 8 }}>
                                                        <div style={{
                                                            flexShrink: 0, minWidth: isMobileTable ? 24 : 34, height: isMobileTable ? 16 : 22, borderRadius: 6,
                                                            background: badgeBg, display: "flex", alignItems: "center",
                                                            justifyContent: "center", padding: isMobileTable ? "0 3px" : "0 5px", fontSize: isMobileTable ? 7 : 11,
                                                            fontWeight: 600, letterSpacing: ".04em", color: badgeColor,
                                                            fontFamily: mono, textTransform: "uppercase"
                                                        }}>
                                                            {tk.slice(0, 5)}
                                                        </div>
                                                        {(row.stock_name || row.name) ? (
                                                            <div style={{ display: "flex", flexDirection: "column", minWidth: 0, lineHeight: 1.25 }}>
                                                                <span style={{
                                                                    fontSize: isMobileTable ? 11 : 13, fontWeight: 600, color: T.text,
                                                                    whiteSpace: "nowrap", overflow: "hidden",
                                                                    textOverflow: "ellipsis", maxWidth: isMobileTable ? 85 : 150,
                                                                    fontFamily: sans, letterSpacing: "0"
                                                                }}>
                                                                    {row.stock_name || row.name}
                                                                </span>
                                                                <span style={{
                                                                    fontSize: isMobileTable ? 11 : 11, fontWeight: 500, color: T.muted,
                                                                    fontFamily: mono, letterSpacing: ".02em"
                                                                }}>
                                                                    {row.ticker}
                                                                </span>
                                                            </div>
                                                        ) : (
                                                            <span style={{
                                                                fontSize: isMobileTable ? 11 : 15, fontWeight: 600, color: T.text,
                                                                whiteSpace: "nowrap", overflow: "hidden",
                                                                textOverflow: "ellipsis", maxWidth: isMobileTable ? 75 : 120,
                                                                fontFamily: sans, letterSpacing: "0"
                                                            }}>
                                                                {row.ticker}
                                                            </span>
                                                        )}
                                                    </div>
                                                </td>
                                                {columns.filter(c => c.key !== "ticker" && c.key !== "name").map(c => {
                                                    const v = row[c.key];
                                                    const fmt = fmtCell(row, c.key);
                                                    const isRet = ["ret_3m", "ret_6m", "ret_12m"].includes(c.key);
                                                    const strong = isRet || c.key === "close";
                                                    return (
                                                        <td key={c.key} style={{
                                                            padding: isMobileTable ? "8px 8px" : "12px 16px", fontFamily: mono,
                                                            fontSize: isMobileTable ? 11 : 15, fontWeight: strong ? 600 : 400,
                                                            textAlign: "right", fontVariantNumeric: "tabular-nums",
                                                            color: fmt == null ? T.muted : (isRet ? cellColor(c.key, v) : (c.key === "close" ? T.text : T.subtext)),
                                                            whiteSpace: "nowrap"
                                                        }}>
                                                            {fmt ?? ""}
                                                        </td>
                                                    );
                                                })}
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        )}
                    </div>

                    {/* ── SOURCE + PAGINATION FOOTER (same as ScreenDetailView) ── */}
                    <div style={{
                        flexShrink: 0, borderTop: `1px solid ${T.border}`,
                        padding: "5px 16px", display: "flex", alignItems: "center",
                        justifyContent: "space-between", flexWrap: "wrap", gap: 8,
                        background: T.surface || T.card
                    }}>
                        <span style={{ fontSize: 11, color: T.subtext, fontFamily: mono }}>
                            Weekly candles (EOD){sortedRows[0]?.week_end ? ` \u00B7 Week ending ${String(sortedRows[0].week_end).slice(0, 10)}` : ""}
                        </span>

                        {sortedRows.length > 0 && (
                            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                                <span style={{ fontSize: 11, color: T.subtext, fontFamily: mono, fontVariantNumeric: "tabular-nums" }}>
                                    {pageStart + 1}{"\u2013"}{Math.min(pageStart + PAGE_SIZE, sortedRows.length)} of {sortedRows.length}
                                </span>
                                <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                                    <button
                                        onClick={() => goToPage(page - 1)}
                                        disabled={page <= 1}
                                        style={{
                                            padding: "4px 10px", fontSize: 11, fontWeight: 600, fontFamily: sans,
                                            borderRadius: 6, border: `1px solid ${D.panelBorder}`,
                                            background: "transparent", color: page <= 1 ? T.muted : T.text,
                                            cursor: page <= 1 ? "default" : "pointer", opacity: page <= 1 ? 0.5 : 1
                                        }}>
                                        Prev
                                    </button>
                                    <span style={{
                                        fontSize: 11, color: T.text, fontFamily: mono, fontWeight: 600,
                                        padding: "0 6px", fontVariantNumeric: "tabular-nums"
                                    }}>
                                        {page} / {totalPages}
                                    </span>
                                    <button
                                        onClick={() => goToPage(page + 1)}
                                        disabled={page >= totalPages}
                                        style={{
                                            padding: "4px 10px", fontSize: 11, fontWeight: 600, fontFamily: sans,
                                            borderRadius: 6, border: `1px solid ${D.panelBorder}`,
                                            background: "transparent", color: page >= totalPages ? T.muted : T.text,
                                            cursor: page >= totalPages ? "default" : "pointer", opacity: page >= totalPages ? 0.5 : 1
                                        }}>
                                        Next
                                    </button>
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            </div>

            {hoveredRow && hoveredRow.anchorRect && (
                <ChartPreviewPopover
                    ticker={hoveredRow.ticker}
                    row={hoveredRow.row}
                    T={T}
                    accentColor={ACCENT}
                    anchorRect={hoveredRow.anchorRect}
                    industryMap={industryMap}
                />
            )}
        </div>
    );
}

// ── Screens page helpers: category list, anchors and "new since last visit" snapshots.
// The snapshot lives in localStorage (per browser): it remembers which tickers each
// screen held the last time the page was opened on an earlier day, so cards can show
// how many matches are new. A server-side daily snapshot would make this cross-device.
const SCR_CATS = ["Market Leaders", "Momentum Screens", "Breakouts", "Gap Screens", "Pullbacks", "Tight Bases", "Legend Screens", "Chart Patterns", "Bearish Screens"];
const scrCatId = n => "scr-cat-" + String(n).toLowerCase().replace(/[^a-z0-9]+/g, "-");
const SCR_SNAP_KEY = "tradeedge_screens_snap_v1";
const scrSnap = { loaded: false, timer: null, notify: null, listeners: new Set(), data: { date: "", prevDate: "", prev: {}, cur: {} } };
const scrMeta = {}; // in-memory: snapshot key -> { title, bearish } (titles are not persisted)
const scrToday = () => { try { return new Date().toLocaleDateString("en-CA"); } catch (e) { return ""; } };
const scrSnapLoad = () => {
    if (scrSnap.loaded) return;
    scrSnap.loaded = true;
    try {
        const raw = JSON.parse(localStorage.getItem(SCR_SNAP_KEY) || "null");
        if (raw && raw.date && raw.cur) scrSnap.data = { date: raw.date, prevDate: raw.prevDate || "", prev: raw.prev || {}, cur: raw.cur };
    } catch (e) { /* ignore corrupt snapshot */ }
    const today = scrToday();
    if (scrSnap.data.date && scrSnap.data.date !== today) {
        scrSnap.data = { date: today, prevDate: scrSnap.data.date, prev: scrSnap.data.cur, cur: {} };
    } else if (!scrSnap.data.date) {
        scrSnap.data.date = today;
    }
};
const scrSnapRecord = (key, tickers, meta) => {
    scrSnapLoad();
    scrSnap.data.cur[key] = tickers;
    if (meta) scrMeta[key] = meta;
    clearTimeout(scrSnap.notify);
    scrSnap.notify = setTimeout(() => scrSnap.listeners.forEach(fn => fn()), 250);
    clearTimeout(scrSnap.timer);
    scrSnap.timer = setTimeout(() => {
        try { localStorage.setItem(SCR_SNAP_KEY, JSON.stringify(scrSnap.data)); } catch (e) { /* quota */ }
    }, 800);
};
// Returns null when there is no earlier snapshot to compare with.
const scrSnapNew = (key, tickers) => {
    scrSnapLoad();
    const prev = scrSnap.data.prev[key];
    if (!prev) return null;
    const seen = new Set(prev);
    let n = 0;
    for (const t of tickers) if (!seen.has(t)) n++;
    return n;
};

// Stocks that appear on the most bullish screens at once. Built from the same per-screen
// ticker lists the cards record for the "new" counts, so it needs no extra fetches.
function ScreensConfluence({ universe, ready }) {
    const [, force] = useState(0);
    const [copied, setCopied] = useState(false);
    useEffect(() => {
        const fn = () => force(n => n + 1);
        scrSnap.listeners.add(fn);
        return () => { scrSnap.listeners.delete(fn); };
    }, []);
    if (!ready) return null;
    scrSnapLoad();
    const prefix = universe + ":";
    const byTicker = {};
    let screens = 0;
    Object.keys(scrSnap.data.cur).forEach(k => {
        const meta = scrMeta[k];
        if (!k.startsWith(prefix) || !meta || meta.bearish) return;
        screens++;
        (scrSnap.data.cur[k] || []).forEach(t => { (byTicker[t] = byTicker[t] || []).push(meta.title); });
    });
    const ranked = Object.keys(byTicker).filter(t => byTicker[t].length >= 3)
        .sort((a, b) => byTicker[b].length - byTicker[a].length || a.localeCompare(b)).slice(0, 10);
    if (!ranked.length) return null;
    const copy = async () => {
        try { await navigator.clipboard.writeText(ranked.join(",")); setCopied(true); setTimeout(() => setCopied(false), 1600); } catch (e) { /* ignore */ }
    };
    return (
        <div className="scr-conf">
            <div className="scr-conf-head">
                <span className="scr-conf-ico" aria-hidden="true">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="9" cy="12" r="6" /><circle cx="15" cy="12" r="6" /></svg>
                </span>
                <span className="scr-conf-ttl">
                    <span className="scr-conf-title">Strongest confluence</span>
                    <span className="scr-conf-sub">Stocks showing up on the most bullish screens, out of {screens}</span>
                </span>
                <button type="button" className="scr-conf-copy" onClick={copy}>{copied ? "Copied" : "Copy tickers"}</button>
            </div>
            <div className="scr-conf-grid">
                {ranked.map((t, i) => (
                    <div className="scr-conf-row" key={t}>
                        <span className="scr-conf-rank">{String(i + 1).padStart(2, "0")}</span>
                        <span className="scr-conf-tk">{t}</span>
                        <span className="scr-conf-meter">
                            <b><i style={{ width: `${Math.round(100 * byTicker[t].length / Math.max(1, screens))}%` }} /></b>
                            <span className="scr-conf-n">{byTicker[t].length}</span>
                        </span>
                        <span className="scr-conf-names">{byTicker[t].slice(0, 3).join(", ")}{byTicker[t].length > 3 ? `, +${byTicker[t].length - 3}` : ""}</span>
                    </div>
                ))}
            </div>
        </div>
    );
}

function ScreensModule({ T: themeTokens, onTechnoFundaScan }) {
    const { industryMap, tablesLoading } = useBreadthData();

    const T = themeTokens || THEMES.light;
    const isDark = T.bg !== THEMES.light.bg;
    const sans = "'IBM Plex Sans', system-ui, sans-serif";
    const mono = "'IBM Plex Mono', monospace";
    // Same derived flat theme StockDashboard uses everywhere (panelBg,
    // panelBorder, single-shadow tokens, no gradients/blur) so this page's
    // card grid matches the Movers/Trend Template look exactly.
    const D = useMemo(() => buildDashboardTheme(T), [T]);

    const [universe, setUniverse] = useState("all");
    const [nifty500Set, setNifty500Set] = useState(() => _nifty500Cache || null);
    const [nifty500Loading, setNifty500Loading] = useState(() => _nifty500Cache === null);
    const [foSet, setFoSet] = useState(() => _foCache || null);
    const [foLoading, setFoLoading] = useState(false);
    const [screenDetail, setScreenDetail] = useState(null);
    const [patternFilterOpen, setPatternFilterOpen] = useState(false);
    const [patternFilterInitialTab, setPatternFilterInitialTab] = useState(PATTERN_FILTER_TABS[0].id);
    const [pendingScreen, setPendingScreen] = useState(() => window.__wl_openScreen || null);
    // Preview data for the three Chart Patterns scans (Morning Star / Bullish
    // Engulfing / Hammer), fetched once so each pattern gets its own
    // expandable preview row, same as every other category on this page.
    const [patternRowsByTab, setPatternRowsByTab] = useState({});
    const [patternLoading, setPatternLoading] = useState(true);

    const openDetail = (cfg) => setScreenDetail(cfg);

    useEffect(() => {
        let cancelled = false;
        Promise.all(PATTERN_FILTER_TABS.map(tab =>
            _fetchPatternFilters(tab.id).then(rows => ({ id: tab.id, rows })).catch(() => ({ id: tab.id, rows: [] }))
        )).then(results => {
            if (cancelled) return;
            const byTab = {};
            results.forEach(r => { byTab[r.id] = r.rows; });
            setPatternRowsByTab(byTab);
            setPatternLoading(false);
        });
        return () => { cancelled = true; };
    }, []);

    useEffect(() => {
        // Use cached set if it has data; retry fetch if cache is null or an empty Set (prior failure)
        if (_nifty500Cache !== null && _nifty500Cache.size > 0) {
            setNifty500Set(_nifty500Cache);
            setNifty500Loading(false);
            return;
        }
        setNifty500Loading(true);
        _loadNifty500().then(s => { setNifty500Set(s); setNifty500Loading(false); });
    }, []);

    // F&O list is fetched lazily — only when the user actually selects that
    // universe — so the common All / Nifty 500 path costs no extra request.
    useEffect(() => {
        if (universe !== "fo") return;
        if (_foCache !== null && _foCache.size > 0) { setFoSet(_foCache); setFoLoading(false); return; }
        let cancelled = false;
        setFoLoading(true);
        _loadFO().then(s => { if (cancelled) return; setFoSet(s); setFoLoading(false); });
        return () => { cancelled = true; };
    }, [universe]);

    // Single source of truth for "which ticker set is active" — every screen,
    // count badge and the Pattern Filter view reads these two values.
    const universeSet = universe === "nifty500" ? nifty500Set : universe === "fo" ? foSet : null;
    const universeLoading = universe === "nifty500" ? nifty500Loading : universe === "fo" ? foLoading : false;

    const filterByUniverse = useCallback(rows => {
        // Every screen on this page (Market Leaders, Breakouts, Pullbacks,
        // Trend Template, Chart Patterns) routes through here, so this is
        // the single choke point to drop non-equity instruments (ETFs,
        // bonds/NCDs, liquid/mutual-fund units) that occasionally leak into
        // the underlying tables/views by ticker or company name.
        const clean = (rows || []).filter(r => !_isExcludedInstrument(r));
        if (universe === "all") return clean;
        // Still loading the constituent list — return empty so UI shows loading state
        if (universeLoading || !universeSet) return [];
        // Fetch succeeded but returned empty set (table missing/empty) — fall back to all rows
        if (universeSet.size === 0) return clean;
        return clean.filter(r => universeSet.has(r.ticker));
    }, [universe, universeSet, universeLoading]);

    // Latest-week-only rows per pattern, filtered by the active universe
    // (All / Nifty 500 / F&O), sorted by 3M return (desc) for preview
    const patternPreviewRows = useMemo(() => {
        const out = {};
        for (const tab of PATTERN_FILTER_TABS) {
            const latest = filterByUniverse(_latestWeekPatternRows(patternRowsByTab[tab.id]));
            out[tab.id] = [...latest].sort((a, b) => {
                const av = a.ret_3m, bv = b.ret_3m;
                if (av == null && bv == null) return 0;
                if (av == null) return 1;
                if (bv == null) return -1;
                return Number(bv) - Number(av);
            });
        }
        return out;
    }, [patternRowsByTab, filterByUniverse]);

    const patternTotalCount = useMemo(
        () => PATTERN_FILTER_TABS.reduce((sum, tab) => sum + (patternPreviewRows[tab.id]?.length || 0), 0),
        [patternPreviewRows]
    );

    // RS Rating Leaders  dedicated fetch from the rs_rating_leaders table
    // (already filtered/sorted server-side, rs_rating > 90).
    const [rsRatingRawRows, rsRatingLoading] = useScreensTableRows(SCREENS_TABLE_FETCHERS.rsRatingLeaders);
    const dRsRating = useMemo(() => {
        const mapped = (rsRatingRawRows || []).map(r => ({
            ...r,
            close: r.close != null ? Number(r.close) : null,
            rs_rating: r.rs_rating != null ? Number(r.rs_rating) : null,
            rel_volume: r.rel_vol != null ? Number(r.rel_vol) : null,
        })).sort((a, b) => (b.rs_rating ?? -Infinity) - (a.rs_rating ?? -Infinity));
        return filterByUniverse(mapped);
    }, [rsRatingRawRows, filterByUniverse]);

    // RS Improving  dedicated fetch from the rs_improving table (already
    // filtered server-side against RS Rating today > 1 week ago > 2 weeks ago),
    // same fetch/cache pattern as the other dedicated screens tables.
    const [rsImprovingRawRows, rsImprovingLoading] = useScreensTableRows(SCREENS_TABLE_FETCHERS.rsImproving);
    const dRsImproving = useMemo(() => {
        const mapped = (rsImprovingRawRows || []).map(r => ({
            ...r,
            close: r.close != null ? Number(r.close) : null,
            rs_rating_current: r.rs_rating_current != null ? Number(r.rs_rating_current) : null,
            rs_rating_1w: r.rs_rating_1w != null ? Number(r.rs_rating_1w) : null,
            rs_rating_2w: r.rs_rating_2w != null ? Number(r.rs_rating_2w) : null,
            rs_change_1w: r.rs_change_1w != null ? Number(r.rs_change_1w) : null,
            rs_change_2w: r.rs_change_2w != null ? Number(r.rs_change_2w) : null,
            rel_volume: r.rel_vol != null ? Number(r.rel_vol) : null,
        })).sort((a, b) => (b.rs_change_2w ?? -Infinity) - (a.rs_change_2w ?? -Infinity));
        return filterByUniverse(mapped);
    }, [rsImprovingRawRows, filterByUniverse]);

    // Power Trend  dedicated fetch from the power_trend table (rows already
    // filtered server-side: close > SMA50 > SMA150 > SMA200, RS Rating > 80,
    // RS Rating today > 1-week-ago > 2-weeks-ago, and ret_3m > 0), same
    // fetch/cache pattern as the other dedicated screens tables. ALL_COLUMNS
    // already covers rs_3m/rs_6m/rs_12m/ret_3m/ret_6m/ret_12m/rs_rating/
    // rel_volume/market_cap_cr, so this uses the plain generic ScreenDetailView
    // mode  no detailExtra needed.
    const [powerTrendRawRows, powerTrendLoading] = useScreensTableRows(SCREENS_TABLE_FETCHERS.powerTrend);
    const dPowerTrend = useMemo(() => {
        const mapped = (powerTrendRawRows || []).map(r => ({
            ...r,
            close: r.close != null ? Number(r.close) : null,
            sma50: r.sma50 != null ? Number(r.sma50) : null,
            sma150: r.sma150 != null ? Number(r.sma150) : null,
            sma200: r.sma200 != null ? Number(r.sma200) : null,
            rs_rating: r.rs_rating != null ? Number(r.rs_rating) : null,
            rs_rating_1w: r.rs_rating_1w != null ? Number(r.rs_rating_1w) : null,
            rs_rating_2w: r.rs_rating_2w != null ? Number(r.rs_rating_2w) : null,
            rs_change_1w: r.rs_change_1w != null ? Number(r.rs_change_1w) : null,
            rs_change_2w: r.rs_change_2w != null ? Number(r.rs_change_2w) : null,
            rs_3m: r.rs_3m != null ? Number(r.rs_3m) : null,
            rs_6m: r.rs_6m != null ? Number(r.rs_6m) : null,
            rs_12m: r.rs_12m != null ? Number(r.rs_12m) : null,
            ret_3m: r.ret_3m != null ? Number(r.ret_3m) : null,
            ret_6m: r.ret_6m != null ? Number(r.ret_6m) : null,
            ret_12m: r.ret_12m != null ? Number(r.ret_12m) : null,
            pct_from_52w_high: r.pct_from_high != null ? Number(r.pct_from_high) : null,
            rel_volume: r.rel_vol != null ? Number(r.rel_vol) : null,
            market_cap_cr: r.market_cap_cr != null ? Number(r.market_cap_cr) : null,
        })).sort((a, b) => (b.rs_rating ?? -Infinity) - (a.rs_rating ?? -Infinity));
        return filterByUniverse(mapped);
    }, [powerTrendRawRows, filterByUniverse]);

    //  Stage 2 Early scan  dedicated fetch from the stage2_early table (rows
    // already filtered server-side: close > SMA50, SMA50 > SMA150, SMA150 >=
    // SMA200, RS Rating > 50, RS Rating improving vs 1W/2W ago). Same field
    // shape as power_trend, so the same normalization applies.
    const [stage2EarlyRawRows, stage2EarlyLoading] = useScreensTableRows(SCREENS_TABLE_FETCHERS.stage2Early);
    const dStage2Early = useMemo(() => {
        const mapped = (stage2EarlyRawRows || []).map(r => ({
            ...r,
            close: r.close != null ? Number(r.close) : null,
            sma50: r.sma50 != null ? Number(r.sma50) : null,
            sma150: r.sma150 != null ? Number(r.sma150) : null,
            sma200: r.sma200 != null ? Number(r.sma200) : null,
            rs_rating: r.rs_rating != null ? Number(r.rs_rating) : null,
            rs_rating_1w: r.rs_rating_1w != null ? Number(r.rs_rating_1w) : null,
            rs_rating_2w: r.rs_rating_2w != null ? Number(r.rs_rating_2w) : null,
            rs_change_1w: r.rs_change_1w != null ? Number(r.rs_change_1w) : null,
            rs_change_2w: r.rs_change_2w != null ? Number(r.rs_change_2w) : null,
            rs_3m: r.rs_3m != null ? Number(r.rs_3m) : null,
            rs_6m: r.rs_6m != null ? Number(r.rs_6m) : null,
            rs_12m: r.rs_12m != null ? Number(r.rs_12m) : null,
            ret_3m: r.ret_3m != null ? Number(r.ret_3m) : null,
            ret_6m: r.ret_6m != null ? Number(r.ret_6m) : null,
            ret_12m: r.ret_12m != null ? Number(r.ret_12m) : null,
            pct_from_52w_high: r.pct_from_high != null ? Number(r.pct_from_high) : null,
            rel_volume: r.rel_vol != null ? Number(r.rel_vol) : null,
            market_cap_cr: r.market_cap_cr != null ? Number(r.market_cap_cr) : null,
        })).sort((a, b) => (b.rs_rating ?? -Infinity) - (a.rs_rating ?? -Infinity));
        return filterByUniverse(mapped);
    }, [stage2EarlyRawRows, filterByUniverse]);

    //  Stage 4 Downtrend scan  dedicated fetch from the stage4_downtrend table
    // (rows already filtered server-side). Strongest bear score first, then
    // furthest below the 200 SMA, matching the table's own ORDER BY.
    const [stage4DowntrendRawRows, stage4DowntrendLoading] = useScreensTableRows(SCREENS_TABLE_FETCHERS.stage4Downtrend);
    const dStage4Downtrend = useMemo(() => {
        const num = v => (v != null && v !== "" ? Number(v) : null);
        const mapped = (stage4DowntrendRawRows || []).map(r => ({
            ...r,
            close: num(r.close),
            sma50: num(r.sma50),
            sma150: num(r.sma150),
            sma200: num(r.sma200),
            sma200_20d_ago: num(r.sma200_20d_ago),
            ret_3m: num(r.ret_3m),
            rs_rating: num(r.rs_rating),
            rs_3m: num(r.rs_3m),
            mansfield_rs: num(r.mansfield_rs),
            distance_from_sma50: num(r.distance_from_sma50),
            distance_from_sma200: num(r.distance_from_sma200),
            bear_strength_score: num(r.bear_strength_score),
        })).sort((a, b) =>
            (b.bear_strength_score ?? -Infinity) - (a.bear_strength_score ?? -Infinity) ||
            (a.distance_from_sma200 ?? Infinity) - (b.distance_from_sma200 ?? Infinity));
        return filterByUniverse(mapped);
    }, [stage4DowntrendRawRows, filterByUniverse]);

    //  Fresh Breakdown scan  direct fetch from the fresh_breakdown table (rows
    // already filtered server-side). Highest bearish_score first, then deepest
    // breakdown (most negative breakdown_pct), matching the table's ORDER BY.
    const [freshBreakdownRawRows, freshBreakdownLoading] = useScreensTableRows(SCREENS_TABLE_FETCHERS.freshBreakdown);
    const dFreshBreakdown = useMemo(() => {
        const num = v => (v != null && v !== "" ? Number(v) : null);
        const mapped = (freshBreakdownRawRows || []).map(r => ({
            ...r,
            close: num(r.close),
            previous_20d_low: num(r.previous_20d_low),
            sma20: num(r.sma20),
            sma50: num(r.sma50),
            ret_3m: num(r.ret_3m),
            rs_rating: num(r.rs_rating),
            mansfield_rs: num(r.mansfield_rs),
            volume: num(r.volume),
            volume_20ma: num(r.avg_volume_20d),
            rel_volume: num(r.volume_ratio),
            breakdown_pct: num(r.breakdown_pct),
            market_cap_cr: num(r.market_cap_cr),
            bearish_score: num(r.bearish_score),
        })).sort((a, b) =>
            (b.bearish_score ?? -Infinity) - (a.bearish_score ?? -Infinity) ||
            (a.breakdown_pct ?? Infinity) - (b.breakdown_pct ?? Infinity));
        return filterByUniverse(mapped);
    }, [freshBreakdownRawRows, filterByUniverse]);

    //  Bearish Tight Base scan  direct fetch from the bearish_tight_base table (rows
    // already filtered server-side). Highest bearish_tight_score first, then closest
    // to the breakdown level (smallest distance_to_support_pct).
    const [bearishTightBaseRawRows, bearishTightBaseLoading] = useScreensTableRows(SCREENS_TABLE_FETCHERS.bearishTightBase);
    const dBearishTightBase = useMemo(() => {
        const num = v => (v != null && v !== "" ? Number(v) : null);
        const mapped = (bearishTightBaseRawRows || []).map(r => ({
            ...r,
            close: num(r.close),
            breakdown_level: num(r.breakdown_level),
            distance_to_support_pct: num(r.distance_to_support_pct),
            base_range_pct: num(r.base_range_pct),
            recent_range_2w_pct: num(r.recent_range_2w_pct),
            volume_contraction_pct: num(r.volume_contraction_pct),
            sma50: num(r.sma50),
            sma150: num(r.sma150),
            sma200: num(r.sma200),
            rs_rating: num(r.rs_rating),
            bearish_tight_score: num(r.bearish_tight_score),
        })).sort((a, b) =>
            (b.bearish_tight_score ?? -Infinity) - (a.bearish_tight_score ?? -Infinity) ||
            Math.abs(a.distance_to_support_pct ?? Infinity) - Math.abs(b.distance_to_support_pct ?? Infinity));
        return filterByUniverse(mapped);
    }, [bearishTightBaseRawRows, filterByUniverse]);

    //  ADX/DI Momentum scan  dedicated fetch from the adx_di_screen table (rows
    // already filtered server-side: Mkt Cap > 500 Cr, Stage 2 trend, RS Rating >
    // 75 or NULL, ADX(14) > 20 and rising over 5 sessions, DI+ > DI- with a
    // spread >= 5 and DI+ rising over 5 sessions, Close >= 85% of 52W High,
    // Rel Vol > 1), same fetch/cache pattern as the other dedicated screens
    // tables above.
    const [adxDiRawRows, adxDiLoading] = useScreensTableRows(SCREENS_TABLE_FETCHERS.adxDi);
    const dAdxDi = useMemo(() => {
        const mapped = (adxDiRawRows || []).map(r => ({
            ...r,
            close: r.close != null ? Number(r.close) : null,
            adx: r.adx != null ? Number(r.adx) : null,
            di_plus: r.di_plus != null ? Number(r.di_plus) : null,
            di_minus: r.di_minus != null ? Number(r.di_minus) : null,
            di_spread: r.di_spread != null ? Number(r.di_spread) : null,
            adx_change_5d: r.adx_change_5d != null ? Number(r.adx_change_5d) : null,
            di_plus_change_5d: r.di_plus_change_5d != null ? Number(r.di_plus_change_5d) : null,
            rs_rating: r.rs_rating != null ? Number(r.rs_rating) : null,
            market_cap_cr: r.market_cap_cr != null ? Number(r.market_cap_cr) : null,
            rel_volume: r.rel_vol != null ? Number(r.rel_vol) : null,
        })).sort((a, b) => (b.di_spread ?? -Infinity) - (a.di_spread ?? -Infinity));
        return filterByUniverse(mapped);
    }, [adxDiRawRows, filterByUniverse]);

    //  RSI Momentum scan  dedicated fetch from the rsi_momentum_screen table
    // (rows already filtered server-side: Mkt Cap > 500 Cr, Stage 2 trend, RS
    // Rating > 75 or NULL, RSI(14) between 55 and 75, RSI rising vs 5 sessions
    // ago, Close >= 85% of 52W High, Rel Vol > 1), same fetch/cache pattern as
    // the other dedicated screens tables above.
    const [rsiMomentumRawRows, rsiMomentumLoading] = useScreensTableRows(SCREENS_TABLE_FETCHERS.rsiMomentum);
    const dRsiMomentum = useMemo(() => {
        const mapped = (rsiMomentumRawRows || []).map(r => ({
            ...r,
            close: r.close != null ? Number(r.close) : null,
            rsi: r.rsi != null ? Number(r.rsi) : null,
            rsi_5d_ago: r.rsi_5d_ago != null ? Number(r.rsi_5d_ago) : null,
            rsi_change_5d: r.rsi_change_5d != null ? Number(r.rsi_change_5d) : null,
            market_cap_cr: r.market_cap_cr != null ? Number(r.market_cap_cr) : null,
            rs_rating: r.rs_rating != null ? Number(r.rs_rating) : null,
            sma50: r.sma50 != null ? Number(r.sma50) : null,
            sma150: r.sma150 != null ? Number(r.sma150) : null,
            sma200: r.sma200 != null ? Number(r.sma200) : null,
            high_52w: r.high_52w != null ? Number(r.high_52w) : null,
            rel_volume: r.rel_vol != null ? Number(r.rel_vol) : null,
        })).sort((a, b) => (b.rsi_change_5d ?? -Infinity) - (a.rsi_change_5d ?? -Infinity));
        return filterByUniverse(mapped);
    }, [rsiMomentumRawRows, filterByUniverse]);

    //  Volume Momentum scan  dedicated fetch from the volume_momentum_screen
    // table (OBV 20D/5D change, OBV strength over 20D, CMF(21) and its 5D
    // change, Rel Vol, RS Rating, Mkt Cap), same fetch/cache pattern as the
    // other dedicated screens tables above.
    const [volumeMomentumRawRows, volumeMomentumLoading] = useScreensTableRows(SCREENS_TABLE_FETCHERS.volumeMomentum);
    const dVolumeMomentum = useMemo(() => {
        const mapped = (volumeMomentumRawRows || []).map(r => ({
            ...r,
            close: r.close != null ? Number(r.close) : null,
            obv_20d_change: r.obv_20d_change != null ? Number(r.obv_20d_change) : null,
            obv_5d_change: r.obv_5d_change != null ? Number(r.obv_5d_change) : null,
            obv_strength_20d: r.obv_strength_20d != null ? Number(r.obv_strength_20d) : null,
            cmf_21: r.cmf_21 != null ? Number(r.cmf_21) : null,
            cmf_21_5d_ago: r.cmf_21_5d_ago != null ? Number(r.cmf_21_5d_ago) : null,
            cmf_change_5d: r.cmf_change_5d != null ? Number(r.cmf_change_5d) : null,
            rs_rating: r.rs_rating != null ? Number(r.rs_rating) : null,
            market_cap_cr: r.market_cap_cr != null ? Number(r.market_cap_cr) : null,
            rel_volume: r.rel_vol != null ? Number(r.rel_vol) : null,
        })).sort((a, b) => (b.cmf_change_5d ?? -Infinity) - (a.cmf_change_5d ?? -Infinity));
        return filterByUniverse(mapped);
    }, [volumeMomentumRawRows, filterByUniverse]);

    //  52W High Breakout scan  dedicated fetch from the high_52w_breakout table 
    // The high_52w_breakout table is refreshed daily by the sync pipeline and
    // already contains only stocks matching the screen criteria (within 7% of
    // the 52W high, Stage-2 trend, momentum from base, volume expansion,
    // rs_rating >= 80) — no client-side filtering needed, just fetch + normalize.
    const [breakoutRawRows, setBreakoutRawRows] = useState(() => SCREENS_TABLE_FETCHERS.high52wBreakout.getCached());
    const [breakoutLoading, setBreakoutLoading] = useState(!(SCREENS_TABLE_FETCHERS.high52wBreakout.getCached().length > 0));

    useEffect(() => {
        let cancelled = false;

        const load = async () => {
            try {
                //  SWR: serve stale cache instantly, then revalidate 
                const cached = SCREENS_TABLE_FETCHERS.high52wBreakout.getCached();
                if (cached.length > 0) {
                    if (!cancelled) { setBreakoutRawRows(cached); setBreakoutLoading(false); }
                } else {
                    setBreakoutLoading(true);
                }

                const rows = await SCREENS_TABLE_FETCHERS.high52wBreakout.fetch();
                if (!cancelled) setBreakoutRawRows(rows);
            } catch (e) {
                if (!cancelled) console.error("[52W Breakout] fetch failed:", e);
            } finally {
                if (!cancelled) setBreakoutLoading(false);
            }
        };

        load();
        return () => { cancelled = true; };
    }, []); // fetch once on mount  same lifecycle as the breadth data

    // Normalize column names to what the shared table/preview components expect
    // (rel_volume, pct_from_52w_high/low) and apply the universe filter reactively.
    const d52wBreakout = useMemo(() => {
        const mapped = (breakoutRawRows || []).map(r => {
            const close = r.close != null ? Number(r.close) : null;
            const low = r.low_52w != null ? Number(r.low_52w) : null;
            return {
                ...r,
                close,
                rel_volume: r.rel_vol != null ? Number(r.rel_vol) : null,
                pct_from_52w_high: r.pct_from_high != null ? Number(r.pct_from_high) : null,
                pct_from_52w_low: (low && low > 0 && close != null) ? ((close - low) / low) * 100 : null,
            };
        });
        return filterByUniverse(mapped);
    }, [breakoutRawRows, filterByUniverse]);

    //  Pivot Breakout scan  dedicated fetch from the pivot_breakout table 
    // pivot_breakout already contains only rows where close > pivot_high (one
    // row per matching ticker *per timeframe*, tagged by pivot_type: "10D" /
    // "20D" / "10W" / "20W") — the server has already done the join + filter
    // that used to happen client-side. The pivotTF selector now just filters
    // this single fetch down to the chosen pivot_type, no re-fetch on TF change.
    const PIVOT_TF_OPTIONS = [
        { value: "10D", label: "10D" },
        { value: "20D", label: "20D" },
        { value: "10W", label: "10W" },
        { value: "20W", label: "20W" },
    ];
    const [pivotTF, setPivotTF] = useState("10W");
    const [pivotRawRows, setPivotRawRows] = useState(() => SCREENS_TABLE_FETCHERS.pivotBreakout.getCached());
    const [pivotLoading, setPivotLoading] = useState(!(SCREENS_TABLE_FETCHERS.pivotBreakout.getCached().length > 0));
    const [pivotLatestDate, setPivotLatestDate] = useState(null);

    useEffect(() => {
        let cancelled = false;

        const load = async () => {
            try {
                //  SWR: serve stale cache instantly 
                const cached = SCREENS_TABLE_FETCHERS.pivotBreakout.getCached();
                if (cached.length > 0) {
                    if (!cancelled) { setPivotRawRows(cached); setPivotLoading(false); }
                } else {
                    setPivotLoading(true);
                }

                const joined = await SCREENS_TABLE_FETCHERS.pivotBreakout.fetch();
                if (!cancelled) setPivotRawRows(joined);
            } catch (e) {
                if (!cancelled) console.error("[Pivot Breakout] fetch failed:", e);
            } finally {
                if (!cancelled) setPivotLoading(false);
            }
        };

        load();
        return () => { cancelled = true; };
    }, []);

    // Filter to the selected pivot_type, normalize field names (pivot_high /
    // pct_above_pivot) the shared table components expect, and apply the
    // universe filter — all client-side, no re-fetch needed on TF change.
    const dPivotBreakout = useMemo(() => {
        const filtered = pivotRawRows
            .filter(row => row.pivot_type === pivotTF)
            .map(row => ({
                ...row,
                close: row.price != null ? Number(row.price) : null,
                pivot_high: row.pivot != null ? Number(row.pivot) : null,
                pct_above_pivot: row.breakout_pct != null ? Number(row.breakout_pct) : null,
                rel_volume: row.rel_vol != null ? Number(row.rel_vol) : null,
            }))
            // Tightest breakout (closest to pivot = smallest % above) first
            .sort((a, b) => (a.pct_above_pivot ?? 0) - (b.pct_above_pivot ?? 0));
        return filterByUniverse(filtered);
    }, [pivotRawRows, pivotTF, filterByUniverse]);

    //  PULLBACK SCANS  each is now its own dedicated, pre-computed table 
    // pullback_to_50dma / pivot_retest / shallow_pullback / weekly_pullback /
    // volume_dryup_pullback each already contain only the rows matching that
    // screen's criteria (server-side, refreshed daily) — no client-side
    // condition filtering needed anymore, just fetch + normalize field names
    // to what the shared table/preview components expect.

    // Small local helper: same fetch → state → loading lifecycle, repeated for
    // each of the 5 pullback tables below.
    function useScreensTableRows(fetcher) {
        const [rows, setRows] = useState(() => fetcher.getCached());
        const [loading, setLoading] = useState(!(fetcher.getCached().length > 0));
        useEffect(() => {
            let cancelled = false;
            (async () => {
                try {
                    const cached = fetcher.getCached();
                    if (cached.length > 0) {
                        if (!cancelled) { setRows(cached); setLoading(false); }
                    } else {
                        setLoading(true);
                    }
                    const fresh = await fetcher.fetch();
                    if (!cancelled) setRows(fresh);
                } catch (e) {
                    if (!cancelled) console.error("[Screens table] fetch failed:", e);
                } finally {
                    if (!cancelled) setLoading(false);
                }
            })();
            return () => { cancelled = true; };
        }, [fetcher]);
        return [rows, loading];
    }

    // 1. Pullback to 50 DMA
    const [pb50dmaRawRows, pb50dmaLoading] = useScreensTableRows(SCREENS_TABLE_FETCHERS.pb50dma);
    const dPb50dma = useMemo(() => {
        const rows = (pb50dmaRawRows || []).map(r => ({
            ...r,
            close: r.close != null ? Number(r.close) : null,
            pct_from_sma50: r.pct_from_50dma != null ? Number(r.pct_from_50dma) : null,
            rel_volume: r.rel_vol != null ? Number(r.rel_vol) : null,
        })).sort((a, b) => (b.rs_rating ?? 0) - (a.rs_rating ?? 0));
        return filterByUniverse(rows);
    }, [pb50dmaRawRows, filterByUniverse]);

    // 2. Pivot Retest  TF-selectable (10D / 20D / 10W / 20W), driven by pivot_type
    const [pbRetestTF, setPbRetestTF] = useState("20D");
    const [pivotRetestRawRows, pivotRetestLoading] = useScreensTableRows(SCREENS_TABLE_FETCHERS.pivotRetest);
    const dPbPivotRetest = useMemo(() => {
        const rows = (pivotRetestRawRows || [])
            .filter(r => r.pivot_type === pbRetestTF)
            .map(r => ({
                ...r,
                close: r.close != null ? Number(r.close) : null,
                pivot_high: r.pivot_high != null ? Number(r.pivot_high) : null,
                pct_from_pivot: r.pct_from_pivot != null ? Number(r.pct_from_pivot) : null,
                rel_volume: r.rel_vol != null ? Number(r.rel_vol) : null,
            }))
            // Closest to pivot first (tightest retest)
            .sort((a, b) => Math.abs(a.pct_from_pivot ?? 0) - Math.abs(b.pct_from_pivot ?? 0));
        return filterByUniverse(rows);
    }, [pivotRetestRawRows, pbRetestTF, filterByUniverse]);

    // 3. Shallow Pullback (tight leaders, fixed at the 20D pivot)
    const [pbShallowRawRows, pbShallowLoading] = useScreensTableRows(SCREENS_TABLE_FETCHERS.pbShallow);
    const dPbShallow = useMemo(() => {
        const rows = (pbShallowRawRows || []).map(r => ({
            ...r,
            close: r.close != null ? Number(r.close) : null,
            pivot_high: r.pivot_high_20d != null ? Number(r.pivot_high_20d) : null,
            pct_from_pivot: r.pct_from_pivot != null ? Number(r.pct_from_pivot) : null,
            rel_volume: r.rel_vol != null ? Number(r.rel_vol) : null,
        })).sort((a, b) => (b.rs_rating ?? 0) - (a.rs_rating ?? 0));
        return filterByUniverse(rows);
    }, [pbShallowRawRows, filterByUniverse]);

    // 4. Weekly Pullback (fixed at the 10W pivot)
    const [pbWeeklyRawRows, pbWeeklyLoading] = useScreensTableRows(SCREENS_TABLE_FETCHERS.pbWeekly);
    const dPbWeekly = useMemo(() => {
        const rows = (pbWeeklyRawRows || []).map(r => ({
            ...r,
            close: r.close != null ? Number(r.close) : null,
            pivot_high: r.pivot_high_10w != null ? Number(r.pivot_high_10w) : null,
            pct_from_pivot: r.pct_from_pivot != null ? Number(r.pct_from_pivot) : null,
            rel_volume: r.rel_vol != null ? Number(r.rel_vol) : null,
        })).sort((a, b) => (b.rs_rating ?? 0) - (a.rs_rating ?? 0));
        return filterByUniverse(rows);
    }, [pbWeeklyRawRows, filterByUniverse]);

    // 5. Volume Dry-up Pullback  rel_vol *is* the low-volume ratio here (< 1
    // means today's volume is running below its 20D average, i.e. dried up).
    const [pbVolDryupRawRows, pbVolDryupLoading] = useScreensTableRows(SCREENS_TABLE_FETCHERS.pbVolDryup);
    const dPbVolDryup = useMemo(() => {
        const rows = (pbVolDryupRawRows || []).map(r => ({
            ...r,
            close: r.close != null ? Number(r.close) : null,
            pct_from_sma50: r.pct_from_50dma != null ? Number(r.pct_from_50dma) : null,
            vol_ratio: r.rel_vol != null ? Number(r.rel_vol) : null,
            rel_volume: r.rel_vol != null ? Number(r.rel_vol) : null,
        })).sort((a, b) => (b.rs_rating ?? 0) - (a.rs_rating ?? 0));
        return filterByUniverse(rows);
    }, [pbVolDryupRawRows, filterByUniverse]);

    const pbLoading = pb50dmaLoading || pivotRetestLoading || pbShallowLoading || pbWeeklyLoading || pbVolDryupLoading;

    // 6. Leadership Tight Base  dedicated fetch from the leadership_tight_base
    // table (rows already filtered server-side: RS Rating > 80, Stage 2 trend,
    // 20D range <= 10%, recent 10D range tighter than prior 10D range, and
    // volume contracting recent-10D vs prior-10D). Own loading flag (not folded
    // into pbLoading) since it's an independent fetch like Fresh Breakout/Stage
    // 2 Early were for their sections.
    const [leadershipTightBaseRawRows, leadershipTightBaseLoading] = useScreensTableRows(SCREENS_TABLE_FETCHERS.leadershipTightBase);
    const dLeadershipTightBase = useMemo(() => {
        const mapped = (leadershipTightBaseRawRows || []).map(r => ({
            ...r,
            close: r.close != null ? Number(r.close) : null,
            high_adj_close_20d: r.high_adj_close_20d != null ? Number(r.high_adj_close_20d) : null,
            low_adj_close_20d: r.low_adj_close_20d != null ? Number(r.low_adj_close_20d) : null,
            range_20d_pct: r.range_20d_pct != null ? Number(r.range_20d_pct) : null,
            range_recent_10d_pct: r.range_recent_10d_pct != null ? Number(r.range_recent_10d_pct) : null,
            range_prior_10d_pct: r.range_prior_10d_pct != null ? Number(r.range_prior_10d_pct) : null,
            avg_volume_recent_10d: r.avg_volume_recent_10d != null ? Number(r.avg_volume_recent_10d) : null,
            avg_volume_prior_10d: r.avg_volume_prior_10d != null ? Number(r.avg_volume_prior_10d) : null,
            volume_contraction_pct: r.volume_contraction_pct != null ? Number(r.volume_contraction_pct) : null,
            sma50: r.sma50 != null ? Number(r.sma50) : null,
            sma150: r.sma150 != null ? Number(r.sma150) : null,
            sma200: r.sma200 != null ? Number(r.sma200) : null,
            rs_rating: r.rs_rating != null ? Number(r.rs_rating) : null,
            rs_3m: r.rs_3m != null ? Number(r.rs_3m) : null,
            rs_6m: r.rs_6m != null ? Number(r.rs_6m) : null,
            rs_12m: r.rs_12m != null ? Number(r.rs_12m) : null,
            ret_3m: r.ret_3m != null ? Number(r.ret_3m) : null,
            ret_6m: r.ret_6m != null ? Number(r.ret_6m) : null,
            ret_12m: r.ret_12m != null ? Number(r.ret_12m) : null,
            pct_from_52w_high: r.pct_from_high != null ? Number(r.pct_from_high) : null,
            rel_volume: r.rel_vol != null ? Number(r.rel_vol) : null,
            market_cap_cr: r.market_cap_cr != null ? Number(r.market_cap_cr) : null,
        })).sort((a, b) => (a.range_20d_pct ?? Infinity) - (b.range_20d_pct ?? Infinity));
        return filterByUniverse(mapped);
    }, [leadershipTightBaseRawRows, filterByUniverse]);

    // 6b. Volatility Contraction — dedicated fetch from the leadership_vcp table
    // (rows already filtered/scored server-side: 20D -> 10D -> 5D -> 3D range
    // contraction plus volume contraction, rolled up into vcp_score). Own
    // loading flag, same pattern as Leadership Tight Base above.
    const [leadershipVcpRawRows, leadershipVcpLoading] = useScreensTableRows(SCREENS_TABLE_FETCHERS.leadershipVcp);
    const dVolatilityContraction = useMemo(() => {
        const mapped = (leadershipVcpRawRows || []).map(r => ({
            ...r,
            close: r.close != null ? Number(r.close) : null,
            vcp_score: r.vcp_score != null ? Number(r.vcp_score) : null,
            rs_rating: r.rs_rating != null ? Number(r.rs_rating) : null,
            range_20d_pct: r.range_20d_pct != null ? Number(r.range_20d_pct) : null,
            range_recent_10d_pct: r.range_recent_10d_pct != null ? Number(r.range_recent_10d_pct) : null,
            range_5d_pct: r.range_5d_pct != null ? Number(r.range_5d_pct) : null,
            range_3d_pct: r.range_3d_pct != null ? Number(r.range_3d_pct) : null,
            volume_contraction_pct: r.volume_contraction_pct != null ? Number(r.volume_contraction_pct) : null,
            pct_from_52w_high: r.pct_from_high != null ? Number(r.pct_from_high) : null,
        })).sort((a, b) => (b.vcp_score ?? 0) - (a.vcp_score ?? 0));
        return filterByUniverse(mapped);
    }, [leadershipVcpRawRows, filterByUniverse]);

    // 6c. Tight Near Breakout — dedicated fetch from the leadership_near_breakout
    // table (rows already filtered/scored server-side: Stage-2 trend, RS > 80,
    // tight tightening 20D base, price within 5% below the 20D-high pivot,
    // rel_vol >= 0.80 without excessive volume expansion, rolled up into
    // breakout_score). Own loading flag, same pattern as Volatility Contraction above.
    const [leadershipNearBreakoutRawRows, leadershipNearBreakoutLoading] = useScreensTableRows(SCREENS_TABLE_FETCHERS.leadershipNearBreakout);
    const dTightNearBreakout = useMemo(() => {
        const mapped = (leadershipNearBreakoutRawRows || []).map(r => ({
            ...r,
            close: r.close != null ? Number(r.close) : null,
            pivot_20d: r.pivot_20d != null ? Number(r.pivot_20d) : null,
            distance_from_pivot_pct: r.distance_from_pivot_pct != null ? Number(r.distance_from_pivot_pct) : null,
            range_20d_pct: r.range_20d_pct != null ? Number(r.range_20d_pct) : null,
            range_recent_10d_pct: r.range_recent_10d_pct != null ? Number(r.range_recent_10d_pct) : null,
            range_prior_10d_pct: r.range_prior_10d_pct != null ? Number(r.range_prior_10d_pct) : null,
            volume_change_pct: r.volume_change_pct != null ? Number(r.volume_change_pct) : null,
            sma50: r.sma50 != null ? Number(r.sma50) : null,
            sma150: r.sma150 != null ? Number(r.sma150) : null,
            sma200: r.sma200 != null ? Number(r.sma200) : null,
            rs_rating: r.rs_rating != null ? Number(r.rs_rating) : null,
            rel_volume: r.rel_vol != null ? Number(r.rel_vol) : null,
            pct_from_52w_high: r.pct_from_high != null ? Number(r.pct_from_high) : null,
            market_cap_cr: r.market_cap_cr != null ? Number(r.market_cap_cr) : null,
            breakout_score: r.breakout_score != null ? Number(r.breakout_score) : null,
        })).sort((a, b) => (b.breakout_score ?? 0) - (a.breakout_score ?? 0));
        return filterByUniverse(mapped);
    }, [leadershipNearBreakoutRawRows, filterByUniverse]);

    // 6d. Weekly Tight Base — dedicated fetch from the leadership_weekly_tight
    // table (weekly-chart tightness: 4W range, prior/recent 2W range, each of
    // the last 4 individual weekly ranges, plus volume contraction and RS,
    // rolled up server-side into weekly_tight_score). Own loading flag, same
    // pattern as the other Tight Bases screens above.
    const [leadershipWeeklyTightRawRows, leadershipWeeklyTightLoading] = useScreensTableRows(SCREENS_TABLE_FETCHERS.leadershipWeeklyTight);
    const dWeeklyTightBase = useMemo(() => {
        const mapped = (leadershipWeeklyTightRawRows || []).map(r => ({
            ...r,
            close: r.close != null ? Number(r.close) : null,
            weekly_tight_score: r.weekly_tight_score != null ? Number(r.weekly_tight_score) : null,
            range_4w_pct: r.range_4w_pct != null ? Number(r.range_4w_pct) : null,
            range_prior_2w_pct: r.range_prior_2w_pct != null ? Number(r.range_prior_2w_pct) : null,
            range_recent_2w_pct: r.range_recent_2w_pct != null ? Number(r.range_recent_2w_pct) : null,
            week_1_range_pct: r.week_1_range_pct != null ? Number(r.week_1_range_pct) : null,
            week_2_range_pct: r.week_2_range_pct != null ? Number(r.week_2_range_pct) : null,
            week_3_range_pct: r.week_3_range_pct != null ? Number(r.week_3_range_pct) : null,
            week_4_range_pct: r.week_4_range_pct != null ? Number(r.week_4_range_pct) : null,
            volume_contraction_pct: r.volume_contraction_pct != null ? Number(r.volume_contraction_pct) : null,
            rs_rating: r.rs_rating != null ? Number(r.rs_rating) : null,
            pct_from_52w_high: r.pct_from_high != null ? Number(r.pct_from_high) : null,
        })).sort((a, b) => (b.weekly_tight_score ?? 0) - (a.weekly_tight_score ?? 0));
        return filterByUniverse(mapped);
    }, [leadershipWeeklyTightRawRows, filterByUniverse]);

    // 6e. High Tight Flag — dedicated fetch from the leadership_high_tight_flag
    // table (sharp prior advance followed by a shallow, tightening
    // consolidation on contracting volume, rolled up server-side into
    // high_tight_flag_score). Own loading flag, same pattern as the other
    // Tight Bases screens above.
    const [leadershipHighTightFlagRawRows, leadershipHighTightFlagLoading] = useScreensTableRows(SCREENS_TABLE_FETCHERS.leadershipHighTightFlag);
    const dHighTightFlag = useMemo(() => {
        const mapped = (leadershipHighTightFlagRawRows || []).map(r => ({
            ...r,
            close: r.close != null ? Number(r.close) : null,
            high_tight_flag_score: r.high_tight_flag_score != null ? Number(r.high_tight_flag_score) : null,
            advance_pct: r.advance_pct != null ? Number(r.advance_pct) : null,
            drawdown_from_flag_high_pct: r.drawdown_from_flag_high_pct != null ? Number(r.drawdown_from_flag_high_pct) : null,
            consolidation_range_pct: r.consolidation_range_pct != null ? Number(r.consolidation_range_pct) : null,
            range_prior_10d_pct: r.range_prior_10d_pct != null ? Number(r.range_prior_10d_pct) : null,
            range_recent_10d_pct: r.range_recent_10d_pct != null ? Number(r.range_recent_10d_pct) : null,
            volume_contraction_pct: r.volume_contraction_pct != null ? Number(r.volume_contraction_pct) : null,
            rs_rating: r.rs_rating != null ? Number(r.rs_rating) : null,
            pct_from_52w_high: r.pct_from_high != null ? Number(r.pct_from_high) : null,
        })).sort((a, b) => (b.high_tight_flag_score ?? 0) - (a.high_tight_flag_score ?? 0));
        return filterByUniverse(mapped);
    }, [leadershipHighTightFlagRawRows, filterByUniverse]);

    //  Volume Breakout scan  dedicated fetch from the volume_breakout table 
    // volume_breakout already contains only Stage-2 stocks breaking out on
    // unusually high relative volume (>= ~2x 20D avg), sorted by rel_vol desc.
    const [volBreakoutRawRows, volBreakoutLoading] = useScreensTableRows(SCREENS_TABLE_FETCHERS.volumeBreakout);

    const dVolBreakout = useMemo(() => {
        const mapped = (volBreakoutRawRows || []).map(r => ({
            ...r,
            close: r.close != null ? Number(r.close) : null,
            rel_volume: r.rel_vol != null ? Number(r.rel_vol) : null,
        }));
        return filterByUniverse(mapped);
    }, [volBreakoutRawRows, filterByUniverse]);

    //  Fresh Breakout scan  dedicated fetch from the fresh_breakout table 
    // fresh_breakout already contains only rows passing all 5 conditions server-
    // side (close > 20D pivot high, close <= 103% of pivot, rel_vol >= 1.5,
    // SMA50 > SMA150 > SMA200, RS Rating >= 70), refreshed daily by the sync
    // pipeline  same fetch  normalize  filterByUniverse pattern as the other
    // dedicated screens tables above, no client-side condition filtering needed.
    const [freshBreakoutRawRows, freshBreakoutLoading] = useScreensTableRows(SCREENS_TABLE_FETCHERS.freshBreakout);

    const dFreshBreakout = useMemo(() => {
        const mapped = (freshBreakoutRawRows || []).map(r => ({
            ...r,
            close: r.close != null ? Number(r.close) : null,
            pivot_high: r.pivot_high_20d != null ? Number(r.pivot_high_20d) : null,
            pct_from_pivot: r.pct_from_pivot != null ? Number(r.pct_from_pivot) : null,
            rel_volume: r.rel_vol != null ? Number(r.rel_vol) : null,
            pct_from_52w_high: r.pct_from_high != null ? Number(r.pct_from_high) : null,
        })).sort((a, b) => (a.pct_from_pivot ?? 0) - (b.pct_from_pivot ?? 0));
        return filterByUniverse(mapped);
    }, [freshBreakoutRawRows, filterByUniverse]);

    //  Fresh Breakout (Weekly) scan  dedicated fetch from the fresh_breakout_weekly
    // table  weekly-chart analog of Fresh Breakout above (close breaks above a
    // prior weekly breakout_level, week_range_pct/weekly_rel_volume already
    // computed server-side), same fetch  normalize  filterByUniverse pattern.
    const [freshBreakoutWeeklyRawRows, freshBreakoutWeeklyLoading] = useScreensTableRows(SCREENS_TABLE_FETCHERS.freshBreakoutWeekly);

    const dFreshBreakoutWeekly = useMemo(() => {
        const mapped = (freshBreakoutWeeklyRawRows || []).map(r => ({
            ...r,
            close: r.close != null ? Number(r.close) : null,
            pct_from_breakout: r.pct_from_breakout != null ? Number(r.pct_from_breakout) : null,
            rel_volume: r.weekly_rel_volume != null ? Number(r.weekly_rel_volume) : null,
            pct_from_52w_high: r.pct_from_high != null ? Number(r.pct_from_high) : null,
        })).sort((a, b) => (b.pct_from_breakout ?? 0) - (a.pct_from_breakout ?? 0));
        return filterByUniverse(mapped);
    }, [freshBreakoutWeeklyRawRows, filterByUniverse]);

    //  Fresh Gap Breakout (Weekly) scan  dedicated fetch from the fresh_gap_breakout
    // table  gap-up analog of Fresh Breakout (Weekly) above (weekly close gaps
    // above a prior weekly breakout_level; breakout_gap_pct, current_vs_breakout_pct
    // and current_volume_ratio_10w already computed server-side), same fetch 
    // normalize  filterByUniverse pattern.
    const [freshGapBreakoutWeeklyRawRows, freshGapBreakoutWeeklyLoading] = useScreensTableRows(SCREENS_TABLE_FETCHERS.freshGapBreakoutWeekly);

    const dFreshGapBreakoutWeekly = useMemo(() => {
        const mapped = (freshGapBreakoutWeeklyRawRows || []).map(r => ({
            ...r,
            close: r.current_price != null ? Number(r.current_price) : null,
            pct_from_breakout: r.current_vs_breakout_pct != null ? Number(r.current_vs_breakout_pct) : null,
            breakout_gap_pct: r.breakout_gap_pct != null ? Number(r.breakout_gap_pct) : null,
            rel_volume: r.current_volume_ratio_10w != null ? Number(r.current_volume_ratio_10w) : null,
        })).sort((a, b) => (b.pct_from_breakout ?? 0) - (a.pct_from_breakout ?? 0));
        return filterByUniverse(mapped);
    }, [freshGapBreakoutWeeklyRawRows, filterByUniverse]);

    //  Post Breakout Tight Base (Weekly) scan  dedicated fetch from the
    // post_gap_tight_base table  names that gapped above a prior weekly
    // breakout level (as in Fresh Gap Breakout Weekly above) and have since
    // held/tightened above it for several weeks (weeks_holding_above_breakout,
    // base_range_8w_pct, current_4w_range_pct already computed server-side),
    // same fetch  normalize  filterByUniverse pattern.
    const [postGapTightBaseWeeklyRawRows, postGapTightBaseWeeklyLoading] = useScreensTableRows(SCREENS_TABLE_FETCHERS.postGapTightBaseWeekly);

    const dPostGapTightBaseWeekly = useMemo(() => {
        const mapped = (postGapTightBaseWeeklyRawRows || []).map(r => ({
            ...r,
            close: r.current_price != null ? Number(r.current_price) : null,
            pct_from_breakout: r.current_vs_breakout_pct != null ? Number(r.current_vs_breakout_pct) : null,
            breakout_gap_pct: r.breakout_gap_pct != null ? Number(r.breakout_gap_pct) : null,
            rel_volume: r.current_volume_ratio_10w != null ? Number(r.current_volume_ratio_10w) : null,
            base_range_8w_pct: r.base_range_8w_pct != null ? Number(r.base_range_8w_pct) : null,
            weeks_since_breakout: r.weeks_since_breakout != null ? Number(r.weeks_since_breakout) : null,
        })).sort((a, b) => (b.pct_from_breakout ?? 0) - (a.pct_from_breakout ?? 0));
        return filterByUniverse(mapped);
    }, [postGapTightBaseWeeklyRawRows, filterByUniverse]);

    //  Post Breakout Consolidation (Weekly) scan  dedicated fetch from the
    // post_gap_consolidation table  names that gapped above a prior weekly
    // breakout level and have since been consolidating above it (the looser,
    // base-forming analog of Post Breakout Tight Base Weekly above), same
    // fetch  normalize  filterByUniverse pattern.
    const [postGapConsolidationWeeklyRawRows, postGapConsolidationWeeklyLoading] = useScreensTableRows(SCREENS_TABLE_FETCHERS.postGapConsolidationWeekly);

    const dPostGapConsolidationWeekly = useMemo(() => {
        const mapped = (postGapConsolidationWeeklyRawRows || []).map(r => ({
            ...r,
            close: r.current_price != null ? Number(r.current_price) : null,
            pct_from_breakout: r.current_vs_breakout_pct != null ? Number(r.current_vs_breakout_pct) : null,
            breakout_gap_pct: r.breakout_gap_pct != null ? Number(r.breakout_gap_pct) : null,
            rel_volume: r.current_volume_ratio_10w != null ? Number(r.current_volume_ratio_10w) : null,
            base_range_8w_pct: r.base_range_8w_pct != null ? Number(r.base_range_8w_pct) : null,
            weeks_since_breakout: r.weeks_since_breakout != null ? Number(r.weeks_since_breakout) : null,
        })).sort((a, b) => (b.pct_from_breakout ?? 0) - (a.pct_from_breakout ?? 0));
        return filterByUniverse(mapped);
    }, [postGapConsolidationWeeklyRawRows, filterByUniverse]);

    //  Post Breakout Extended (Weekly) scan  dedicated fetch from the
    // post_gap_extended table  names that gapped above a prior weekly
    // breakout level and have since run further from it than the tight-base
    // /consolidation cousins above, same fetch  normalize  filterByUniverse
    // pattern.
    const [postGapExtendedWeeklyRawRows, postGapExtendedWeeklyLoading] = useScreensTableRows(SCREENS_TABLE_FETCHERS.postGapExtendedWeekly);

    const dPostGapExtendedWeekly = useMemo(() => {
        const mapped = (postGapExtendedWeeklyRawRows || []).map(r => ({
            ...r,
            close: r.current_price != null ? Number(r.current_price) : null,
            pct_from_breakout: r.current_vs_breakout_pct != null ? Number(r.current_vs_breakout_pct) : null,
            breakout_gap_pct: r.breakout_gap_pct != null ? Number(r.breakout_gap_pct) : null,
            rel_volume: r.current_volume_ratio_10w != null ? Number(r.current_volume_ratio_10w) : null,
            base_range_8w_pct: r.base_range_8w_pct != null ? Number(r.base_range_8w_pct) : null,
            weeks_since_breakout: r.weeks_since_breakout != null ? Number(r.weeks_since_breakout) : null,
        })).sort((a, b) => (b.pct_from_breakout ?? 0) - (a.pct_from_breakout ?? 0));
        return filterByUniverse(mapped);
    }, [postGapExtendedWeeklyRawRows, filterByUniverse]);

    //  Multiyear High Breakout scan  dedicated fetch from the multiyear_high_breakout
    // table  close breaking out above its 3-year high (high_3y, pct_from_high_3y
    // already computed server-side), same fetch  normalize  filterByUniverse
    // pattern as the other dedicated Breakouts screens tables above.
    const [multiyearBreakoutRawRows, multiyearBreakoutLoading] = useScreensTableRows(SCREENS_TABLE_FETCHERS.multiyearBreakout);

    const dMultiyearBreakout = useMemo(() => {
        const mapped = (multiyearBreakoutRawRows || []).map(r => ({
            ...r,
            close: r.close != null ? Number(r.close) : null,
            pct_from_high_3y: r.pct_from_high_3y != null ? Number(r.pct_from_high_3y) : null,
            rel_volume: r.rel_vol != null ? Number(r.rel_vol) : null,
            pct_from_52w_high: r.pct_from_high != null ? Number(r.pct_from_high) : null,
        })).sort((a, b) => (b.pct_from_high_3y ?? 0) - (a.pct_from_high_3y ?? 0));
        return filterByUniverse(mapped);
    }, [multiyearBreakoutRawRows, filterByUniverse]);

    //  Multiyear Breakout + Pullback scan  dedicated fetch from the
    // multiyear_breakout_pullback table  stock broke out above a multi-year
    // high (historical_high/breakout_date/breakout_price) and has since
    // pulled back from that breakout (pullback_from_breakout, pct_to_high,
    // high_age_years), all computed server-side. Own loading flag (not
    // folded into pbLoading), same as Fresh Breakout / Multiyear Breakout
    // above  independent dedicated-table fetch. breakout_price is normalized
    // onto breakout_level and pct_to_high onto pct_from_52w_high for shared
    // column reuse with the rest of the screens tables.
    const [multiyearPullbackRawRows, multiyearPullbackLoading] = useScreensTableRows(SCREENS_TABLE_FETCHERS.multiyearPullback);

    const dMultiyearPullback = useMemo(() => {
        const mapped = (multiyearPullbackRawRows || []).map(r => ({
            ...r,
            close: r.close != null ? Number(r.close) : null,
            breakout_level: r.breakout_price != null ? Number(r.breakout_price) : null,
            historical_high: r.historical_high != null ? Number(r.historical_high) : null,
            pullback_from_breakout: r.pullback_from_breakout != null ? Number(r.pullback_from_breakout) : null,
            pct_to_high: r.pct_to_high != null ? Number(r.pct_to_high) : null,
            high_age_years: r.high_age_years != null ? Number(r.high_age_years) : null,
            rel_volume: r.rel_vol != null ? Number(r.rel_vol) : null,
            rs_rating: r.rs_rating != null ? Number(r.rs_rating) : null,
            pct_from_52w_high: r.pct_to_high != null ? Number(r.pct_to_high) : null,
            market_cap_cr: r.market_cap_cr != null ? Number(r.market_cap_cr) : null,
        })).sort((a, b) => (b.pullback_from_breakout ?? -999) - (a.pullback_from_breakout ?? -999));
        return filterByUniverse(mapped);
    }, [multiyearPullbackRawRows, filterByUniverse]);

    //  Multiyear High Soon scan  dedicated fetch from the multiyear_high_soon
    // table  stocks still below a multi-year historical high and approaching
    // it (pct_to_high is negative = % below the high; historical_high,
    // high_date, high_age_years all computed server-side). Own loading flag,
    // same fetch  normalize  filterByUniverse pattern as the other dedicated
    // Breakouts screens tables above. Sorted closest-to-high first.
    const [multiyearHighSoonRawRows, multiyearHighSoonLoading] = useScreensTableRows(SCREENS_TABLE_FETCHERS.multiyearHighSoon);

    const dMultiyearHighSoon = useMemo(() => {
        const num = v => (v != null ? Number(v) : null);
        const mapped = (multiyearHighSoonRawRows || []).map(r => ({
            ...r,
            close: num(r.close),
            historical_high: num(r.historical_high),
            pct_to_high: num(r.pct_to_high),
            high_age_years: num(r.high_age_years),
            sma50: num(r.sma50),
            sma150: num(r.sma150),
            sma200: num(r.sma200),
            rel_volume: num(r.rel_vol),
            rs_rating: num(r.rs_rating),
            ret_3m: num(r.ret_3m),
            ret_6m: num(r.ret_6m),
            ret_12m: num(r.ret_12m),
            market_cap_cr: num(r.market_cap_cr),
        })).sort((a, b) => (b.pct_to_high ?? -999) - (a.pct_to_high ?? -999));
        return filterByUniverse(mapped);
    }, [multiyearHighSoonRawRows, filterByUniverse]);

    //  Weekly Breakout Soon scan  dedicated fetch from the weekly_breakout_soon
    // table  weekly-chart analog of Multiyear High Soon above: stocks still
    // below their weekly_resistance level and approaching it (pct_to_breakout
    // is positive = % below/away from resistance; weekly_close/weekly_resistance
    // normalized onto close/breakout_level for shared column reuse with the
    // other dedicated screens tables). Own loading flag, same fetch 
    // normalize  filterByUniverse pattern. Sorted closest-to-breakout first.
    const [weeklyBreakoutSoonRawRows, weeklyBreakoutSoonLoading] = useScreensTableRows(SCREENS_TABLE_FETCHERS.weeklyBreakoutSoon);

    const dWeeklyBreakoutSoon = useMemo(() => {
        const num = v => (v != null ? Number(v) : null);
        const mapped = (weeklyBreakoutSoonRawRows || []).map(r => ({
            ...r,
            close: num(r.weekly_close),
            breakout_level: num(r.weekly_resistance),
            pct_to_breakout: num(r.pct_to_breakout),
            sma50: num(r.sma50),
            sma200: num(r.sma200),
            rel_volume: num(r.rel_vol),
            rs_rating: num(r.rs_rating),
            rs_3m: num(r.rs_3m),
            rs_6m: num(r.rs_6m),
            rs_12m: num(r.rs_12m),
            ret_3m: num(r.ret_3m),
            ret_6m: num(r.ret_6m),
            ret_12m: num(r.ret_12m),
            high_52w: num(r.high_52w),
            pct_from_52w_high: num(r.pct_from_high),
            market_cap_cr: num(r.market_cap_cr),
        })).sort((a, b) => (a.pct_to_breakout ?? 999) - (b.pct_to_breakout ?? 999));
        return filterByUniverse(mapped);
    }, [weeklyBreakoutSoonRawRows, filterByUniverse]);

    //  Minervini Trend Template scan  dedicated fetch from minervini_screen table 
    // The table is refreshed daily by the sync pipeline and already carries the
    // full 8-criteria Trend Template pass/fail flags (c1_above_150_200 ...
    // c8_rs_above_70) plus criteria_passed / passes_all. We only fetch rows
    // where passes_all = true (server-side filter), sorted by RS rating.
    const [minerviniRawRows, setMinerviniRawRows] = useState(() => _screensMinerviniCache.rows || []);
    const [minerviniLoading, setMinerviniLoading] = useState(!(_screensMinerviniCache.rows && _screensMinerviniCache.rows.length > 0));

    useEffect(() => {
        let cancelled = false;

        const load = async () => {
            try {
                //  SWR: serve stale cache instantly, then revalidate 
                const _bc = _screensMinerviniCache;
                const _bcHasData = _bc.rows && _bc.rows.length > 0;
                if (_bcHasData) {
                    if (!cancelled) { setMinerviniRawRows(_bc.rows); setMinerviniLoading(false); }
                } else {
                    setMinerviniLoading(true);
                }

                const rows = await _prefetchScreensMinervini();
                if (!cancelled) setMinerviniRawRows(rows);
            } catch (e) {
                if (!cancelled) console.error("[Minervini] fetch failed:", e);
            } finally {
                if (!cancelled) setMinerviniLoading(false);
            }
        };

        load();
        return () => { cancelled = true; };
    }, []);

    // Normalize to the shape the shared table/preview components expect
    // (close/pct_from_52w_high/pct_from_52w_low) and apply the universe filter.
    const dMinervini = useMemo(() => {
        const mapped = (minerviniRawRows || []).map(r => {
            const close = Number(r.adj_close);
            const high = Number(r.w52_high);
            const low = Number(r.w52_low);
            return {
                ...r,
                close,
                pct_from_52w_high: high > 0 ? ((close - high) / high) * 100 : null,
                pct_from_52w_low: low > 0 ? ((close - low) / low) * 100 : null,
                // minervini_screen stores this as rel_vol, but the shared table/filter/
                // sort components everywhere else read rel_volume — normalize the key.
                rel_volume: r.rel_vol != null ? Number(r.rel_vol) : null,
            };
        });
        return filterByUniverse(mapped);
    }, [minerviniRawRows, filterByUniverse]);

    //  Trend Template 7-of-8 (Legend Screens)  dedicated fetch from the
    // trend_template_7of8 table (rows already filtered server-side: at least
    // 7 of the 8 Minervini Trend Template criteria met). Plain dedicated-table
    // fetch (unlike Minervini's passes_all-filtered special-case fetch above),
    // normalized to the same field shape MINERVINI_DEFAULT_COLS expects.
    const [tt7of8RawRows, tt7of8Loading] = useScreensTableRows(SCREENS_TABLE_FETCHERS.trendTemplate7of8);
    const dTrendTemplate7of8 = useMemo(() => {
        const mapped = (tt7of8RawRows || []).map(r => ({
            ...r,
            close: r.close != null ? Number(r.close) : null,
            sma50: r.sma50 != null ? Number(r.sma50) : null,
            sma150: r.sma150 != null ? Number(r.sma150) : null,
            sma200: r.sma200 != null ? Number(r.sma200) : null,
            sma200_1m_ago: r.sma200_1m_ago != null ? Number(r.sma200_1m_ago) : null,
            high_52w: r.high_52w != null ? Number(r.high_52w) : null,
            low_52w: r.low_52w != null ? Number(r.low_52w) : null,
            rs_rating: r.rs_rating != null ? Number(r.rs_rating) : null,
            criteria_met: r.criteria_met != null ? Number(r.criteria_met) : null,
            pct_from_52w_high: r.pct_from_52w_high != null ? Number(r.pct_from_52w_high) : null,
            pct_from_52w_low: r.pct_above_52w_low != null ? Number(r.pct_above_52w_low) : null,
            rs_3m: r.rs_3m != null ? Number(r.rs_3m) : null,
            rs_6m: r.rs_6m != null ? Number(r.rs_6m) : null,
            rs_12m: r.rs_12m != null ? Number(r.rs_12m) : null,
            ret_3m: r.ret_3m != null ? Number(r.ret_3m) : null,
            ret_6m: r.ret_6m != null ? Number(r.ret_6m) : null,
            ret_12m: r.ret_12m != null ? Number(r.ret_12m) : null,
            rel_volume: r.rel_vol != null ? Number(r.rel_vol) : null,
            market_cap_cr: r.market_cap_cr != null ? Number(r.market_cap_cr) : null,
        }))
            // trend_template_7of8 stores rows meeting >= 7 of the 8 criteria,
            // but the 8/8 passers are already covered by the "All 8 Criteria"
            // scan above, so this card/detail should show only the 7/8 rows.
            .filter(r => r.criteria_met === 7)
            .sort((a, b) => (b.criteria_met ?? -Infinity) - (a.criteria_met ?? -Infinity) || (b.rs_rating ?? -Infinity) - (a.rs_rating ?? -Infinity));
        return filterByUniverse(mapped);
    }, [tt7of8RawRows, filterByUniverse]);

    //  Weinstein Stage scans (Legend Screens)  dedicated fetch from the
    // weinstein_stages table (latest date per ticker only, market_cap_cr >= 500
    // already filtered server-side — see weinstein_stages_v2.sql). One raw
    // fetch, two client-side derived tiers, same pattern as the Pullback scans
    // above (single fetch → several useMemo-derived screens, no extra network
    // calls when switching between them).
    const [weinsteinRawRows, setWeinsteinRawRows] = useState(() => _screensWeinsteinCache.rows || []);
    const [weinsteinLoading, setWeinsteinLoading] = useState(!(_screensWeinsteinCache.rows && _screensWeinsteinCache.rows.length > 0));

    useEffect(() => {
        let cancelled = false;

        const load = async () => {
            try {
                //  SWR: serve stale cache instantly, then revalidate 
                const _wc = _screensWeinsteinCache;
                const _wcHasData = _wc.rows && _wc.rows.length > 0;
                if (_wcHasData) {
                    if (!cancelled) { setWeinsteinRawRows(_wc.rows); setWeinsteinLoading(false); }
                } else {
                    setWeinsteinLoading(true);
                }

                const rows = await _prefetchScreensWeinstein();
                if (!cancelled) setWeinsteinRawRows(rows);
            } catch (e) {
                if (!cancelled) console.error("[Weinstein] fetch failed:", e);
            } finally {
                if (!cancelled) setWeinsteinLoading(false);
            }
        };

        load();
        return () => { cancelled = true; };
    }, []);

    // Normalize adj_close → close (matches the `close` key every other screen/
    // table component in this file expects) and apply the universe filter.
    const dWeinsteinBase = useMemo(() => {
        const mapped = (weinsteinRawRows || []).map(r => ({
            ...r,
            close: r.adj_close != null ? Number(r.adj_close) : null,
        }));
        return filterByUniverse(mapped);
    }, [weinsteinRawRows, filterByUniverse]);

    // Tier-I  Legend Buy: confirmed Stage 2 advance with improving relative
    // strength (rising 150 SMA, Mansfield RS positive AND still climbing,
    // RS Rating >= 70). This is the "strong stocks to buy" bucket.
    const dWeinsteinTier1 = useMemo(() => {
        return dWeinsteinBase
            .filter(r =>
                r.stage === 2 &&
                r.sma150_direction === "rising" &&
                r.mansfield_rs != null && Number(r.mansfield_rs) > 0 &&
                r.mansfield_rs_slope != null && Number(r.mansfield_rs_slope) > 0 &&
                r.rs_rating != null && Number(r.rs_rating) >= 70
            )
            .sort((a, b) => Number(b.rs_rating ?? 0) - Number(a.rs_rating ?? 0));
    }, [dWeinsteinBase]);

    // Tier-II  Near Breakout: Stage 1/2 names trading within a tight band
    // around their breakout_level (pivot_high_20w) with decent RS — watchlist
    // candidates that haven't confirmed a Stage 2 breakout yet.
    const dWeinsteinTier2 = useMemo(() => {
        return dWeinsteinBase
            .filter(r => {
                if (![1, 2].includes(r.stage)) return false;
                if (r.breakout_level == null || Number(r.breakout_level) <= 0) return false;
                if (r.close == null) return false;
                const bl = Number(r.breakout_level);
                if (r.close < bl * 0.92 || r.close > bl * 1.02) return false;
                if (r.rs_rating == null || Number(r.rs_rating) < 60) return false;
                return true;
            })
            .map(r => ({
                ...r,
                pct_to_breakout: ((Number(r.breakout_level) - Number(r.close)) / Number(r.close)) * 100,
            }))
            .sort((a, b) => Math.abs(a.pct_to_breakout) - Math.abs(b.pct_to_breakout));
    }, [dWeinsteinBase]);

    const marketLeadersCount = dRsImproving.length + dRsRating.length + dPowerTrend.length + dStage2Early.length;
    const momentumScreensCount = dAdxDi.length + dRsiMomentum.length + dVolumeMomentum.length;
    const breakoutsCount = dVolBreakout.length + d52wBreakout.length + dPivotBreakout.length + dFreshBreakout.length + dFreshBreakoutWeekly.length + dMultiyearBreakout.length + dMultiyearHighSoon.length + dWeeklyBreakoutSoon.length;
    const gapScreensCount = dFreshGapBreakoutWeekly.length + dPostGapTightBaseWeekly.length + dPostGapConsolidationWeekly.length + dPostGapExtendedWeekly.length;
    const pullbacksCount = dPb50dma.length + dPbPivotRetest.length + dPbShallow.length +
        dPbWeekly.length + dPbVolDryup.length + dMultiyearPullback.length;
    const minerviniCount = dMinervini.length;
    const legendScreensCount = dMinervini.length + dWeinsteinTier1.length + dWeinsteinTier2.length + dTrendTemplate7of8.length;
    // Tight Bases  Strict Tight Base, Volatility Contraction, Tight Near
    // Breakout, Weekly Tight Base and High Tight Flag (ex Leadership Tight
    // Base, moved out of Pullbacks).
    const tightBasesCount = dLeadershipTightBase.length + dVolatilityContraction.length + dTightNearBreakout.length + dWeeklyTightBase.length + dHighTightFlag.length;

    // Page-level summary for the hero tiles (bullish vs bearish screens, unique tickers).
    const scrBullArrs = [dRsRating, dRsImproving, dPowerTrend, dStage2Early, dAdxDi, dRsiMomentum, dVolumeMomentum,
        dVolBreakout, d52wBreakout, dPivotBreakout, dFreshBreakout, dFreshBreakoutWeekly, dMultiyearBreakout, dMultiyearHighSoon, dWeeklyBreakoutSoon,
        dFreshGapBreakoutWeekly, dPostGapTightBaseWeekly, dPostGapConsolidationWeekly, dPostGapExtendedWeekly,
        dPb50dma, dPbPivotRetest, dPbShallow, dPbWeekly, dPbVolDryup, dMultiyearPullback,
        dLeadershipTightBase, dVolatilityContraction, dTightNearBreakout, dWeeklyTightBase, dHighTightFlag,
        dMinervini, dWeinsteinTier1, dWeinsteinTier2, dTrendTemplate7of8];
    const scrBearArrs = [dStage4Downtrend, dFreshBreakdown, dBearishTightBase];
    const scrUniq = arrs => {
        const set = new Set();
        arrs.forEach(a => (a || []).forEach(r => { const t = String((r && r.ticker) || "").replace(/\.(NS|BO)$/i, ""); if (t) set.add(t); }));
        return set.size;
    };
    const scrHero = {
        total: scrBullArrs.length + scrBearArrs.length + PATTERN_FILTER_TABS.length,
        scanned: scrBullArrs.length + scrBearArrs.length,
        live: scrBullArrs.concat(scrBearArrs).filter(a => a && a.length).length,
        bull: scrUniq(scrBullArrs),
        bear: scrUniq(scrBearArrs),
        any: scrUniq(scrBullArrs.concat(scrBearArrs)),
        busiest: [["Market Leaders", marketLeadersCount], ["Momentum", momentumScreensCount], ["Breakouts", breakoutsCount],
            ["Gap Screens", gapScreensCount], ["Pullbacks", pullbacksCount], ["Tight Bases", tightBasesCount], ["Legend Screens", legendScreensCount]]
            .sort((a, b) => b[1] - a[1])[0],
    };

    //  Pill navigation: consume window.__wl_openScreen set by WatchlistDashboard 
    // Effect 1: on mount, read the global and store in state
    useEffect(() => {
        if (window.__wl_openScreen) {
            setPendingScreen(window.__wl_openScreen);
            window.__wl_openScreen = null;
        }
    }, []);

    // Effect 2: once data is loaded + we have a pending screen, expand & open it
    // All data vars (dRsRating, dVolBreakout, etc.) are now in scope above
    useEffect(() => {
        if (!pendingScreen || tablesLoading) return;
        const PILL_MAP = {
            "RS Leader": { rowKey: "ml-rsrating", title: "RS Rating Leaders", rows: dRsRating, scoreKey: "rs_rating", scoreLabel: "RS Rating", color: "#22c55e", formatVal: v => Math.round(v).toString() },
            "Vol Breakout": { rowKey: "bo-vol", title: "Volume Breakout", rows: dVolBreakout, scoreKey: "rel_volume", scoreLabel: "Rel Vol", color: "#34d399", formatVal: v => `${Number(v).toFixed(2)}x` },
            "52W High BO": { rowKey: "bo-52w", title: "52W High Breakout", rows: d52wBreakout, scoreKey: "pct_from_52w_high", scoreLabel: "From High", color: "#4ade80", formatVal: v => v <= 0 ? `+${Math.abs(v).toFixed(2)}%` : `-${Number(v).toFixed(2)}%` },
            "Pivot BO": { rowKey: "bo-pivot", title: "Pivot Breakout", rows: dPivotBreakout, scoreKey: "pct_above_pivot", scoreLabel: "% Above Pivot", color: "#22c55e", formatVal: v => `+${Number(v).toFixed(2)}%` },
            "Fresh BO": { rowKey: "bo-fresh", title: "Fresh Breakout", rows: dFreshBreakout, scoreKey: "pct_from_pivot", scoreLabel: "% Above Pivot", color: "#10b981", formatVal: v => `+${Number(v).toFixed(2)}%` },
            "Pullback 50DMA": { rowKey: "pb-50dma", title: "Pullback to 50 DMA", rows: dPb50dma, scoreKey: "pct_from_sma50", scoreLabel: "% From 50 SMA", color: "#fbbf24", formatVal: v => `${Number(v) >= 0 ? "+" : ""}${Number(v).toFixed(2)}%` },
            "Shallow PB": { rowKey: "pb-shallow", title: "Shallow Pullback", rows: dPbShallow, scoreKey: "pct_from_pivot", scoreLabel: "% From Pivot", color: "#fb923c", formatVal: v => `${Number(v).toFixed(2)}%` },
            "Weekly PB": { rowKey: "pb-weekly", title: "Weekly Pullback", rows: dPbWeekly, scoreKey: "pct_from_pivot", scoreLabel: "% From 10W Pivot", color: "#f59e0b", formatVal: v => `${Number(v) >= 0 ? "+" : ""}${Number(v).toFixed(2)}%` },
            "Vol Dry-up": { rowKey: "pb-voldryup", title: "Volume Dry-up Pullback", rows: dPbVolDryup, scoreKey: "vol_ratio", scoreLabel: "Vol Ratio", color: "#d97706", formatVal: v => `${Number(v).toFixed(2)}x` },
        };
        const sc = PILL_MAP[pendingScreen];
        if (!sc) { setPendingScreen(null); return; }
        setPendingScreen(null);
        // Only open detail if rows are available  avoids blank page when data still loading
        if (sc.rows && sc.rows.length > 0) {
            openDetail({
                title: sc.title, subtitle: "", color: sc.color, rows: sc.rows,
                scoreKey: sc.scoreKey, scoreLabel: sc.scoreLabel, formatVal: sc.formatVal
            });
        }
    }, [pendingScreen, tablesLoading, dRsRating,
        dVolBreakout, d52wBreakout, dPivotBreakout, dFreshBreakout, dPb50dma, dPbShallow, dPbWeekly, dPbVolDryup]);

    // Screens page controls: filter text, Grid/List view, rail scroll-spy
    const [scrQuery, setScrQuery] = useState(() => {
        // The command palette can open Screens filtered to one screen.
        try {
            const raw = JSON.parse(sessionStorage.getItem("te_scr_q") || "null");
            if (raw && raw.q && Date.now() - raw.t < 8000) return raw.q;
        } catch { /* ignore */ }
        return "";
    });
    useEffect(() => {
        const on = (e) => { if (typeof e.detail === "string") setScrQuery(e.detail); };
        window.addEventListener("te-screens-filter", on);
        return () => window.removeEventListener("te-screens-filter", on);
    }, []);
    const [scrView, setScrView] = useState(() => {
        try { return localStorage.getItem("tradeedge_screens_view") === "list" ? "list" : "grid"; } catch (e) { return "grid"; }
    });
    const [scrActiveCat, setScrActiveCat] = useState("");
    const scrRootRef = useRef(null);
    const scrSearchRef = useRef(null);
    const changeScrView = v => { setScrView(v); try { localStorage.setItem("tradeedge_screens_view", v); } catch (e) { /* ignore */ } };
    // Pinned screens (by rowKey), kept in this browser's localStorage
    const [scrPins, setScrPins] = useState(() => {
        try { const v = JSON.parse(localStorage.getItem("tradeedge_screens_pins_v1") || "[]"); return Array.isArray(v) ? v : []; } catch (e) { return []; }
    });
    const togglePin = key => setScrPins(p => {
        const n = p.includes(key) ? p.filter(k => k !== key) : [...p, key];
        try { localStorage.setItem("tradeedge_screens_pins_v1", JSON.stringify(n)); } catch (e) { /* ignore */ }
        return n;
    });

    // "/" focuses the filter box (ignored while typing elsewhere or when the page is hidden)
    useEffect(() => {
        const onKey = e => {
            if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
            const t = e.target, tag = t && t.tagName;
            if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (t && t.isContentEditable)) return;
            const el = scrSearchRef.current;
            if (!el || el.offsetParent === null) return;
            e.preventDefault();
            el.focus();
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, []);

    // Scroll-spy for the category rail. Reads the DOM at scroll time (sections are
    // re-created on re-render, so an IntersectionObserver would lose its targets).
    useEffect(() => {
        const root = scrRootRef.current;
        if (!root) return;
        let raf = 0;
        const onScroll = () => {
            cancelAnimationFrame(raf);
            raf = requestAnimationFrame(() => {
                const blocks = root.querySelectorAll(".scr-cat-block");
                if (!blocks.length) return;
                const line = root.getBoundingClientRect().top + 170;
                let cur = blocks[0].dataset.cat;
                blocks.forEach(b => { if (b.getBoundingClientRect().top <= line) cur = b.dataset.cat; });
                setScrActiveCat(p => (p === cur ? p : cur));
            });
        };
        root.addEventListener("scroll", onScroll, { passive: true });
        onScroll();
        return () => { root.removeEventListener("scroll", onScroll); cancelAnimationFrame(raf); };
    }, [screenDetail, patternFilterOpen, tablesLoading, scrQuery, scrView]);

    // Accent  a neutral blue separate from the app's green
    const ACCENT = isDark ? "#6366f1" : "#4f46e5";

    // If a screen is open, render it filling the content area
    if (screenDetail) {
        return (
            <ScreenDetailView
                detail={screenDetail}
                onBack={() => setScreenDetail(null)}
                T={T}
                industryMap={industryMap}
                onTechnoFundaScan={onTechnoFundaScan}
                tablesLoading={tablesLoading}
            />
        );
    }

    // If the Pattern Filter view is open, render it filling the content area
    if (patternFilterOpen) {
        return (
            <PatternFilterModule T={T} initialTab={patternFilterInitialTab}
                onBack={() => setPatternFilterOpen(false)}
                industryMap={industryMap}
                universe={universe} universeSet={universeSet} universeLoading={universeLoading} />
        );
    }

    // Flat surfaces only — no gradients, no backdrop-filter blur, no glow
    // overlays. Depth comes from D.shadowMd/D.shadowLg (StockDashboard's
    // single soft-shadow tokens), same as SectionCard/PremiumTableShell.
    const css = `
    @keyframes scr-shimmer { 0%{background-position:-400px 0} 100%{background-position:400px 0} }
    @keyframes scr-expand  { from{opacity:0;transform:translateY(-4px)} to{opacity:1;transform:translateY(0)} }
    .scr-page-shell { width:min(100%, 1400px); margin:0 auto; padding:22px 24px 48px; display:flex; flex-direction:column; gap:18px; }
    .scr-main-grid { display:flex; flex-direction:column; }
    .scr-sections { display:flex; flex-direction:column; gap:34px; width:100%; }
    .scr-cat-block { display:flex; flex-direction:column; gap:14px; }
    .scr-cat-head { display:flex; flex-direction:column; gap:4px; }
    .scr-cat-head-left { display:flex; align-items:center; gap:10px; }
    .scr-cat-title { font-size:16px; font-weight:600; color:${D.text}; font-family:${sans}; letter-spacing:-0.01em; }
    .scr-cat-count {
      font-family:${mono}; font-size:11px; font-weight:600; padding:1px 7px; border-radius:999px; letter-spacing:.03em;
    }
    .scr-card-grid { display:grid; grid-template-columns:repeat(4, minmax(0, 1fr)); gap:14px; }
    .scr-screen-card {
      position:relative; text-align:left; cursor:pointer; width:100%; font-family:inherit;
      border-radius:10px; border:1px solid ${D.panelBorder};
      background:${D.panelBg};
      padding:18px 18px 14px; display:flex; flex-direction:column; gap:10px; min-height:172px;
      box-shadow:${D.shadowMd};
      transition:box-shadow .15s ease, border-color .15s ease, opacity .15s ease;
    }
    /* short accent tick = category identity, instead of a repeated icon tile */
    .scr-screen-card::before {
      content:""; position:absolute; left:18px; top:-1px; width:26px; height:3px;
      border-radius:0 0 3px 3px; background:var(--scr-accent);
    }
    .scr-screen-card:hover { box-shadow:${D.shadowLg}; border-color:${D.borderStrong || D.panelBorder}; }
    .scr-screen-card:focus-visible { outline:2px solid ${ACCENT}; outline-offset:2px; }
    .scr-screen-card:hover .scr-card-arrow, .scr-screen-card:focus-visible .scr-card-arrow { opacity:.8; transform:translateX(0); }
    .scr-screen-card.scr-empty { opacity:.6; }
    .scr-card-arrow { position:absolute; top:16px; right:16px; opacity:0; transform:translateX(-3px); transition:all .15s ease; pointer-events:none; }
    .scr-card-head { display:flex; align-items:center; gap:8px; padding-right:22px; min-height:20px; }
    .scr-card-body { position:relative; display:flex; flex-direction:column; gap:6px; }
    .scr-card-title { font-size:13px; font-weight:600; color:${D.text}; letter-spacing:-0.005em; line-height:1.3; font-family:${sans}; }
    .scr-tf-tag {
      font-family:${mono}; font-size:11px; font-weight:600; line-height:1; padding:3px 6px; border-radius:6px; flex-shrink:0;
      color:${D.subtext}; border:1px solid ${D.panelBorder}; background:${D.pillBg};
    }
    .scr-card-sub { font-size:12px; color:${D.subtext}; line-height:1.5; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; }
    .scr-info { margin-left:auto; flex-shrink:0; }
    .scr-info-btn {
      width:18px; height:18px; border-radius:50%; border:1px solid ${D.panelBorder}; background:transparent; color:${D.subtext};
      font-family:${mono}; font-size:11px; font-weight:600; line-height:1; cursor:help; opacity:.55; padding:0;
      display:flex; align-items:center; justify-content:center;
    }
    .scr-info-btn:hover, .scr-info-btn:focus-visible { opacity:1; }
    .scr-info-pop {
      display:none; position:absolute; left:12px; right:12px; top:44px; z-index:6;
      background:${D.panelBg}; border:1px solid ${D.borderStrong || D.panelBorder}; border-radius:10px;
      box-shadow:${D.shadowLg}; padding:10px 12px; font-size:11px; line-height:1.55; color:${D.subtext};
      font-family:${sans}; font-weight:500; cursor:default;
    }
    .scr-info-pop b { display:block; color:${D.text}; font-size:11px; font-weight:600; margin-bottom:3px; }
    .scr-info:hover .scr-info-pop, .scr-info:focus-within .scr-info-pop { display:block; }
    .scr-top-row {
      display:flex; align-items:center; gap:10px; margin-top:auto; white-space:nowrap; overflow:hidden;
      font-family:${mono}; font-size:11px; color:${D.subtext}; min-height:14px;
    }
    .scr-top-row span { overflow:hidden; text-overflow:ellipsis; }
    .scr-top-more { color:${D.muted || D.subtext}; opacity:.75; flex-shrink:0; }
    .scr-card-footer { display:flex; align-items:flex-end; gap:14px; position:relative; padding-top:10px; border-top:1px solid ${D.panelBorder}; }
    .scr-stat-num { font-family:${mono}; font-weight:600; font-variant-numeric:tabular-nums; }
    .scr-stat-label { font-size:11px; color:${D.muted || D.subtext}; margin-top:1px; }
    .scr-cat-meta { font-family:${mono}; font-size:11px; color:${D.muted || D.subtext}; }
    .scr-inline-controls { display:flex; align-items:center; gap:4px; flex-wrap:wrap; position:relative; }
    .scr-new { font-family:${mono}; font-size:11px; font-weight:600; color:${isDark ? "#4ade80" : "#059669"}; margin-left:6px; }
    .scr-cat-block { scroll-margin-top:112px; }
    .scr-ctrl-tools { margin-left:auto; display:flex; align-items:center; gap:10px; padding:6px 0; }
    .scr-search-wrap { position:relative; }
    .scr-search-ico { position:absolute; left:10px; top:50%; transform:translateY(-50%); pointer-events:none; }
    .scr-search {
      height:32px; width:220px; padding:0 30px 0 32px; border-radius:10px; box-sizing:border-box;
      border:1px solid ${D.panelBorder}; background:${D.pillBg}; color:${D.text};
      font-family:${sans}; font-size:12px; outline:none; transition:border-color .12s;
    }
    .scr-search:focus { border-color:${ACCENT}; }
    .scr-search::placeholder { color:${D.muted || D.subtext}; }
    .scr-search-clear {
      position:absolute; right:6px; top:50%; transform:translateY(-50%); width:20px; height:20px; border:none; border-radius:6px;
      background:transparent; color:${D.subtext}; cursor:pointer; font-size:13px; line-height:1; padding:0;
    }
    .scr-view { display:flex; align-items:center; gap:2px; padding:3px; border:1px solid ${D.panelBorder}; border-radius:10px; background:${D.pillBg}; }
    .scr-view button {
      width:30px; height:26px; border:none; border-radius:6px; background:transparent; color:${D.muted || D.subtext};
      display:flex; align-items:center; justify-content:center; cursor:pointer; padding:0;
    }
    .scr-view button.on { background:${D.panelBg}; color:${D.text}; box-shadow:0 1px 2px rgba(0,0,0,.14); }
    .scr-rail { width:min(100%, 1400px); margin:0 auto; padding:0 24px 10px; display:flex; gap:4px; overflow-x:auto; scrollbar-width:none; box-sizing:border-box; }
    .scr-rail::-webkit-scrollbar { display:none; }
    .scr-rail-chip {
      flex-shrink:0; height:26px; padding:0 11px; border-radius:999px; border:1px solid transparent; background:transparent;
      color:${D.subtext}; font-family:${sans}; font-size:12px; font-weight:600; cursor:pointer; white-space:nowrap; transition:color .12s, background .12s;
    }
    .scr-rail-chip:hover { color:${D.text}; }
    .scr-rail-chip.on { color:${D.text}; background:${D.pillBg}; border-color:${D.panelBorder}; }
    .scr-noresult { padding:56px 0; text-align:center; color:${D.subtext}; font-size:13px; line-height:1.6; }
    .scr-sections:has(.scr-cat-block) .scr-noresult { display:none; }
    .scr-list { display:flex; flex-direction:column; border:1px solid ${D.panelBorder}; border-radius:10px; background:${D.panelBg}; box-shadow:${D.shadowMd}; }
    .scr-list-head, .scr-row {
      display:grid; grid-template-columns:minmax(0, 2.4fr) minmax(0, 1.3fr) 70px 64px 92px; align-items:center; column-gap:16px; padding:0 18px;
    }
    .scr-list-head { height:32px; font-size:11px; color:${D.muted || D.subtext}; border-bottom:1px solid ${D.panelBorder}; }
    .scr-list-head .r, .scr-row .r { text-align:right; justify-self:end; }
    .scr-row { position:relative; min-height:56px; padding-top:10px; padding-bottom:10px; cursor:pointer; border-bottom:1px solid ${D.panelBorder}; outline:none; transition:background .12s; }
    .scr-row:last-child { border-bottom:none; border-radius:0 0 14px 14px; }
    .scr-row:hover, .scr-row:focus-visible { background:${D.pillBg}; }
    .scr-row:focus-visible { outline:2px solid ${ACCENT}; outline-offset:-2px; }
    .scr-row.scr-empty { opacity:.6; }
    .scr-row::before { content:""; position:absolute; left:0; top:12px; bottom:12px; width:3px; border-radius:0 3px 3px 0; background:var(--scr-accent); }
    .scr-row-title { display:flex; align-items:center; gap:8px; font-size:13px; font-weight:600; color:${D.text}; font-family:${sans}; }
    .scr-row-sub { font-size:11px; color:${D.subtext}; margin-top:2px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .scr-row .scr-top-row { margin-top:0; }
    .scr-row .scr-info { margin-left:0; }
    .scr-row .scr-info-pop { left:18px; right:auto; width:min(420px, calc(100% - 36px)); top:calc(100% - 6px); }
    .scr-pin {
      flex-shrink:0; width:22px; height:22px; border:none; border-radius:6px; background:transparent; color:${D.subtext};
      cursor:pointer; padding:0; display:flex; align-items:center; justify-content:center; opacity:0; margin-left:auto;
      transition:opacity .12s, color .12s, background .12s;
    }
    .scr-info + .scr-pin { margin-left:6px; }
    .scr-row .scr-pin { margin-left:6px; }
    .scr-screen-card:hover .scr-pin, .scr-row:hover .scr-pin, .scr-pin:focus-visible, .scr-pin.on { opacity:1; }
    .scr-pin.on { color:${ACCENT}; }
    .scr-pin:hover { color:${D.text}; background:${D.pillBg}; }
    @media (hover:none) { .scr-pin { opacity:.6; } .scr-pin.on { opacity:1; } }
    .scr-conf { border:1px solid ${D.panelBorder}; border-radius:10px; background:${D.panelBg}; box-shadow:${D.shadowMd}; padding:16px 18px 6px; }
    .scr-conf-head { display:flex; align-items:baseline; gap:12px; flex-wrap:wrap; margin-bottom:10px; }
    .scr-conf-title { font-size:16px; font-weight:600; letter-spacing:-0.01em; color:${D.text}; font-family:${sans}; }
    .scr-conf-sub { font-size:12px; color:${D.subtext}; }
    .scr-conf-copy {
      margin-left:auto; height:28px; padding:0 11px; border-radius:6px; border:1px solid ${D.panelBorder}; background:transparent;
      color:${D.subtext}; font-family:${sans}; font-size:12px; font-weight:600; cursor:pointer;
    }
    .scr-conf-copy:hover { color:${D.text}; border-color:${D.borderStrong || D.panelBorder}; }
    .scr-conf-grid { display:grid; grid-template-columns:repeat(2, minmax(0, 1fr)); column-gap:36px; }
    .scr-conf-row { display:grid; grid-template-columns:104px 78px minmax(0, 1fr); align-items:center; gap:10px; padding:9px 0; border-top:1px solid ${D.panelBorder}; }
    .scr-conf-tk { font-family:${mono}; font-size:12px; font-weight:600; color:${D.text}; }
    .scr-conf-n { font-family:${mono}; font-size:11px; font-weight:600; color:${ACCENT}; }
    .scr-conf-names { font-size:11px; color:${D.subtext}; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    @media (max-width:1100px) { .scr-card-grid { grid-template-columns:repeat(3, minmax(0, 1fr)); } }
    @media (max-width:760px) {
      .scr-page-shell { padding:16px 14px 40px; gap:14px; }
      .scr-card-grid { grid-template-columns:repeat(2, minmax(0, 1fr)); gap:12px; }
      .scr-inline-controls { width:100%; }
      .scr-ctrl-tools { width:100%; margin-left:0; }
      .scr-search-wrap { flex:1; }
      .scr-search { width:100%; }
      .scr-rail { padding:0 14px 8px; }
      .scr-list-head, .scr-row { grid-template-columns:minmax(0, 1fr) 56px 76px; column-gap:12px; padding:0 14px; }
      .scr-list-head .c-tick, .scr-row .c-tick, .scr-list-head .c-new, .scr-row .c-new { display:none; }
      .scr-conf-grid { grid-template-columns:1fr; }
    }
    @media (max-width:600px) {
      .scr-cat-desc { display:block !important; }
      .scr-body-pad { padding:0 !important; }
      .scr-ctrl-bar-inner { padding:10px 14px !important; min-height:auto !important; gap:10px !important; }
      .scr-ctrl-title { font-size:12px !important; }
      .scr-ctrl-universe { width:100%; }
      .scr-ctrl-universe > button { flex:1; }
      .scr-ctrl-summary { width:100%; justify-content:flex-start !important; padding-top:2px; }
      .scr-card-grid { gap:10px; }
      .scr-screen-card { padding:15px 14px 12px; min-height:150px; border-radius:10px; }
      .scr-card-title { font-size:13px; }
      .scr-card-sub { font-size:11px; }
      .scr-top-row { display:none; }
      .scr-info { display:none; }
      .scr-cat-block { scroll-margin-top:170px; }
    }
    @media (max-width:420px) {
      .scr-card-grid { grid-template-columns:1fr; }
    }

    /* ===== Premium layer ===== */
    .scr-root { width:100%; min-width:0; max-width:100vw; overflow-x:clip; }
    .scr-page-shell { width:min(100%, 1440px); padding:26px 28px 64px; gap:0; box-sizing:border-box; }
    .scr-hero { display:grid; grid-template-columns:minmax(0, 1fr) auto; gap:28px; align-items:end; padding:4px 0 22px; }
    .scr-eyebrow { display:inline-flex; align-items:center; gap:8px; font-family:${mono}; font-size:11px; font-weight:600; letter-spacing:.12em; text-transform:uppercase; color:${ACCENT}; }
    .scr-eyebrow-dot { width:6px; height:6px; border-radius:50%; background:${ACCENT}; box-shadow:0 0 0 3px color-mix(in srgb, ${ACCENT} 22%, transparent); }
    .scr-h1 { margin:10px 0 0; font-family:${sans}; font-size:30px; line-height:1.15; font-weight:700; letter-spacing:-0.025em; color:${D.text}; }
    .scr-lede { margin:8px 0 0; max-width:620px; font-size:14px; line-height:1.6; color:${D.subtext}; }
    .scr-lede b { color:${D.text}; font-weight:600; }
    .scr-kpis { display:grid; grid-template-columns:repeat(4, minmax(150px, 1fr)); gap:10px; }
    .scr-kpi {
      position:relative; min-width:0; padding:13px 15px 12px; border-radius:12px; border:1px solid ${D.panelBorder};
      background:${D.panelBg}; box-shadow:${D.shadowMd}; display:flex; flex-direction:column; gap:3px;
    }
    .scr-kpi-l { font-size:11px; font-weight:600; color:${D.muted || D.subtext}; letter-spacing:.02em; white-space:nowrap; }
    .scr-kpi-v { font-family:${mono}; font-size:21px; font-weight:600; letter-spacing:-0.02em; color:${D.text}; font-variant-numeric:tabular-nums; line-height:1.25; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
    .scr-kpi-v small { font-size:12px; font-weight:500; color:${D.muted || D.subtext}; margin-left:3px; letter-spacing:0; }
    .scr-kpi-v.txt { font-family:${sans}; font-size:16px; letter-spacing:-0.01em; padding:3px 0 2px; }
    .scr-kpi-s { font-size:11px; color:${D.subtext}; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
    .scr-kpi-bar { display:flex; height:4px; border-radius:99px; overflow:hidden; margin-top:5px; background:${D.pillBg}; }
    .scr-kpi-bar i { display:block; height:100%; }
    .scr-kpi .scr-shim { height:20px; width:70%; border-radius:6px; margin:3px 0; background:${D.pillBg};
      background-image:linear-gradient(90deg, transparent 25%, ${isDark ? "rgba(255,255,255,.07)" : "rgba(0,0,0,.05)"} 50%, transparent 75%);
      background-size:400px 100%; animation:scr-shimmer 1.4s ease infinite; }

    .scr-toolbar-wrap { position:sticky; top:0; z-index:20; padding:10px 0 12px; margin-bottom:12px; background:${T.bg}; }
    .scr-toolbar {
      border:1px solid ${D.panelBorder}; border-radius:14px; background:${D.panelBg}; box-shadow:${D.shadowMd};
      display:flex; flex-direction:column; min-width:0;
    }
    .scr-tb-row { display:flex; align-items:center; gap:12px; padding:10px 12px; min-width:0; }
    .scr-seg { display:flex; align-items:center; gap:2px; padding:3px; border:1px solid ${D.panelBorder}; border-radius:10px; background:${D.pillBg}; flex-shrink:0; }
    .scr-seg button {
      height:28px; padding:0 14px; border:none; border-radius:7px; background:transparent; color:${D.muted || D.subtext};
      font-family:${sans}; font-size:12px; font-weight:600; cursor:pointer; white-space:nowrap; transition:background .12s, color .12s, box-shadow .12s;
    }
    .scr-seg button:hover { color:${D.text}; }
    .scr-seg button.on { background:${D.panelBg}; color:${D.text}; box-shadow:0 1px 2px rgba(0,0,0,.14), 0 0 0 1px ${D.panelBorder}; }
    .scr-tb-meta { font-family:${mono}; font-size:11px; color:${D.muted || D.subtext}; white-space:nowrap; }
    .scr-ctrl-tools { padding:0; }
    .scr-search { height:34px; width:260px; border-radius:10px; font-size:13px; }
    .scr-search-kbd {
      position:absolute; right:8px; top:50%; transform:translateY(-50%); pointer-events:none;
      font-family:${mono}; font-size:11px; line-height:1; padding:3px 6px; border-radius:5px;
      border:1px solid ${D.panelBorder}; color:${D.muted || D.subtext}; background:${D.panelBg};
    }
    .scr-view button { height:28px; }
    .scr-rail { width:auto; margin:0; padding:8px 12px; border-top:1px solid ${D.panelBorder}; gap:6px; }
    .scr-rail-chip { display:inline-flex; align-items:center; gap:7px; height:28px; padding:0 12px; border:1px solid ${D.panelBorder}; background:transparent; }
    .scr-rail-chip i { width:7px; height:7px; border-radius:50%; flex-shrink:0; background:var(--c); opacity:.85; }
    .scr-rail-chip:hover { background:${D.pillBg}; }
    .scr-rail-chip.on { background:color-mix(in srgb, var(--c) 12%, ${D.panelBg}); border-color:color-mix(in srgb, var(--c) 45%, transparent); color:${D.text}; }

    .scr-sections { gap:40px; }
    .scr-cat-block { gap:16px; scroll-margin-top:150px; }
    .scr-cat-head { gap:5px; }
    .scr-cat-mark { width:10px; height:10px; border-radius:3px; flex-shrink:0; box-shadow:0 0 0 3px color-mix(in srgb, var(--c) 18%, transparent); background:var(--c); }
    .scr-cat-title { font-size:18px; font-weight:650; letter-spacing:-0.015em; }
    .scr-cat-meta { font-weight:600; padding:2px 8px; border-radius:999px; color:var(--c); background:color-mix(in srgb, var(--c) 11%, transparent); }
    .scr-cat-desc { font-size:13px; color:${D.subtext}; line-height:1.5; padding-left:20px; }

    .scr-screen-card { border-radius:14px; padding:18px 18px 15px; gap:11px; min-height:184px; transition:box-shadow .18s ease, border-color .18s ease, transform .18s ease, opacity .15s ease; }
    .scr-screen-card::before { left:0; right:0; top:0; width:auto; height:3px; border-radius:14px 14px 0 0; opacity:.9;
      background:linear-gradient(90deg, var(--scr-accent), color-mix(in srgb, var(--scr-accent) 0%, transparent) 70%); }
    .scr-screen-card:hover { transform:translateY(-2px); border-color:color-mix(in srgb, var(--scr-accent) 40%, ${D.panelBorder}); }
    .scr-card-title { font-size:14px; letter-spacing:-0.01em; }
    .scr-card-sub { font-size:12.5px; line-height:1.55; }
    .scr-top-row span:not(.scr-top-more) { padding:2px 6px; border-radius:5px; background:${D.pillBg}; color:${D.text}; font-weight:500; }
    .scr-top-row { gap:5px; }
    .scr-card-footer { align-items:center; padding-top:12px; }
    .scr-avg-pill { display:inline-flex; align-items:center; height:22px; padding:0 8px; border-radius:7px; background:color-mix(in srgb, currentColor 11%, transparent); }
    .scr-list { border-radius:14px; overflow:hidden; }
    .scr-list-head { height:36px; text-transform:uppercase; letter-spacing:.06em; font-weight:600; font-size:10.5px; background:${D.pillBg}; }
    .scr-row:last-child { border-radius:0; }

    .scr-conf { border-radius:14px; padding:18px 20px 8px; margin-bottom:6px; }
    .scr-conf-ico { width:30px; height:30px; border-radius:9px; display:inline-flex; align-items:center; justify-content:center; flex-shrink:0; align-self:center;
      color:${ACCENT}; background:color-mix(in srgb, ${ACCENT} 12%, transparent); }
    .scr-conf-head { align-items:center; gap:12px; margin-bottom:12px; flex-wrap:nowrap; }
    .scr-conf-ttl + .scr-conf-copy { margin-left:auto; }
    .scr-conf-ttl { display:flex; flex-direction:column; gap:2px; min-width:0; flex:1 1 220px; }
    .scr-conf-title { font-size:16px; }
    .scr-conf-row { grid-template-columns:22px 108px 112px minmax(0, 1fr); gap:12px; padding:10px 0; }
    .scr-conf-rank { font-family:${mono}; font-size:11px; color:${D.muted || D.subtext}; }
    .scr-conf-meter { display:flex; align-items:center; gap:8px; }
    .scr-conf-meter b { flex:1; height:4px; border-radius:99px; background:${D.pillBg}; overflow:hidden; }
    .scr-conf-meter b i { display:block; height:100%; border-radius:99px; background:${ACCENT}; }

    @media (max-width:1240px) {
      .scr-hero { grid-template-columns:1fr; align-items:start; gap:18px; }
      .scr-kpis { grid-template-columns:repeat(4, minmax(0, 1fr)); }
    }
    @media (max-width:1100px) { .scr-tb-meta { display:none; } .scr-conf-grid { grid-template-columns:1fr; } }
    @media (max-width:760px) {
      .scr-page-shell { padding:18px 14px 48px; }
      .scr-hero { padding-bottom:14px; gap:16px; }
      .scr-h1 { font-size:24px; margin-top:8px; }
      .scr-lede { font-size:13px; }
      .scr-kpis { grid-template-columns:repeat(2, minmax(0, 1fr)); gap:8px; }
      .scr-kpi { padding:11px 12px 10px; border-radius:11px; }
      .scr-kpi-v { font-size:18px; }
      .scr-kpi-v.txt { font-size:14px; }
      .scr-toolbar-wrap { padding:8px 0 10px; margin-bottom:8px; }
      .scr-toolbar { border-radius:12px; }
      .scr-tb-row { flex-wrap:wrap; gap:8px; padding:8px; }
      .scr-seg { flex:1; min-width:0; }
      .scr-seg button { flex:1; padding:0 6px; height:28px; }
      .scr-ctrl-tools { width:100%; gap:8px; }
      .scr-search { height:34px; }
      .scr-search-kbd { display:none; }
      .scr-rail { padding:7px 8px; contain:inline-size; }
      .scr-rail-chip { height:28px; padding:0 10px; }
      .scr-sections { gap:30px; }
      .scr-cat-block { scroll-margin-top:178px; gap:12px; }
      .scr-cat-title { font-size:16px; }
      .scr-cat-desc { padding-left:0; font-size:12px; }
      .scr-screen-card { min-height:0; padding:15px 14px 12px; border-radius:12px; }
      .scr-screen-card:hover { transform:none; }
      .scr-conf { padding:14px 14px 6px; }
      .scr-conf-head { flex-wrap:wrap; }
      .scr-conf-copy { margin-left:42px; }
      .scr-conf-sub { font-size:11.5px; }
      .scr-conf-row { grid-template-columns:18px minmax(0, 1fr) 96px; }
      .scr-conf-names { display:none; }
      .scr-conf-row:nth-child(n+6) { display:none; }
    }
    @media (max-width:600px) {
      .scr-cat-block { scroll-margin-top:178px; }
    }
  `;

    // Quick stats helper  every card reports the same two numbers: how many
    // stocks match and their average 3M return. Cards where ret_3m is too sparse
    // show a dash rather than a different metric, so cards stay comparable.
    const quickStats = (rows) => {
        if (!rows || rows.length === 0) return null;
        const ret3mVals = rows.map(r => r.ret_3m).filter(v => v != null && !isNaN(Number(v)));
        if (ret3mVals.length >= Math.ceil(rows.length * 0.5)) {
            const avg = ret3mVals.reduce((s, v) => s + Number(v), 0) / ret3mVals.length;
            return { count: rows.length, avg };
        }
        return { count: rows.length, avg: null };
    };
    const fmtCompact = n => Number(n || 0).toLocaleString("en-IN");

    // Per-category accent color, provided to ScreenCard via context so call sites
    // don't need to pass a color prop individually.
    const catColorCtx = createContext(ACCENT);

    // One-line plain-English description per screen. The full filter logic stays
    // available (hover the i) but is no longer the headline copy.
    const SCREEN_SUMMARY = {
        "ml-rsrating": "The market's strongest stocks relative to everything else.",
        "ml-rsimproving": "Relative strength is climbing week over week.",
        "ml-powertrend": "Strong uptrend, rising strength and a positive 3M return.",
        "ml-stage2early": "Fresh uptrends with relative strength building.",
        "ml-adxdi": "Strong, rising trend with buyers in control, near highs.",
        "ml-rsimomentum": "Healthy, rising momentum close to 52-week highs.",
        "mom-volumemomentum": "Volume flow rising into strength.",
        "bo-vol": "Breaking out on about twice normal volume in an uptrend.",
        "bo-52w": "Within 7% of the 52-week high with volume and strength.",
        "bo-pivot": "Closing above a recent pivot high.",
        "bo-fresh": "Just cleared its 20-day high on heavy volume.",
        "bo-fresh-weekly": "Weekly close just broke above its breakout level.",
        "bo-multiyear": "Breaking above its 3-year high.",
        "bo-multiyear-soon": "Closing in on a multi-year high.",
        "bo-weekly-breakout-soon": "Weekly close nearing its resistance level.",
        "gap-fresh-weekly": "Gapped above a prior weekly breakout level.",
        "gap-post-tight-base-weekly": "Holding tight above a recent gap breakout.",
        "gap-post-consolidation-weekly": "Consolidating above a recent gap breakout.",
        "gap-post-extended-weekly": "Has run well past a recent gap breakout.",
        "pb-50dma": "Leaders resting at their 50-day average.",
        "pb-pivotretest": "Pulling back to retest a breakout pivot.",
        "pb-shallow": "Leaders dipping just below their 20-day pivot.",
        "pb-weekly": "Healthy pullback on the weekly chart.",
        "pb-voldryup": "Pullback near the 50-day on drying-up volume.",
        "pb-multiyear": "Pullback after a multi-year-high breakout.",
        "tb-strict": "Strong stocks in a tight, quiet 20-day range.",
        "tb-vcp": "Price range and volume shrinking step by step.",
        "tb-nearbo": "Tight base sitting just below its breakout point.",
        "tb-weekly": "Tight and tightening weekly base in a strong uptrend.",
        "tb-htf": "Big run-up, shallow dip, then a tight flag.",
        "mv-trend": "Meets all 8 Minervini Trend Template criteria.",
        "tt-7of8": "Meets 7 of the 8 Trend Template criteria.",
        "weinstein-tier1": "Confirmed Stage 2 advances with improving strength.",
        "weinstein-tier2": "Near-breakout names heading into Stage 2.",
        "bs-stage4downtrend": "Below all key averages with weak relative strength.",
        "bs-freshbreakdown": "Just broke below the 20-day low on volume.",
        "bs-bearishtightbase": "Tight base sitting just above support.",
    };
    const cleanTicker = t => String(t || "").replace(/\.(NS|BO)$/i, "");

    // Screen card (grid) / screen row (list). No per-card icon: identity comes from the
    // title, a short category-colored tick, the top matches and consistent stats.
    // Hover/focus behaviour is pure CSS (no React state) so nothing remounts.
    const ScreenCard = ({ rowKey, title, subtitle, rows, scoreKey, scoreLabel, formatScore, tfLabel, loadingOverride, onViewAll, extraControls, detailExtra, bearish, accent }) => {
        const ctxAccent = useContext(catColorCtx);
        const accentColor = accent || ctxAccent;
        const isLoading = loadingOverride !== undefined ? loadingOverride : tablesLoading;
        const stats = quickStats(rows);
        const isWeekly = /\(weekly\)\s*$/i.test(title || "");
        const shownTitle = isWeekly ? title.replace(/\s*\(weekly\)\s*$/i, "") : title;
        const summary = SCREEN_SUMMARY[rowKey] || subtitle;
        const hasCriteria = !!subtitle && subtitle !== summary;
        const allTickers = (rows || []).map(r => cleanTicker(r.ticker)).filter(Boolean);
        const topTickers = allTickers.slice(0, 3);
        const moreCount = Math.max(0, allTickers.length - topTickers.length);
        const isEmpty = !isLoading && (!rows || rows.length === 0);
        const up = isDark ? "#4ade80" : "#059669";
        const down = isDark ? "#f87171" : "#dc2626";

        // "+N new" = tickers not present the last time this screen was seen on an earlier day.
        // Skipped for preview-only cards (chart patterns) and while data is still loading.
        const canDelta = !!rowKey && !onViewAll && !isLoading && !universeLoading && Array.isArray(rows);
        const snapKey = `${universe}:${rowKey}`;
        const newCount = canDelta ? scrSnapNew(snapKey, allTickers) : null;
        useEffect(() => {
            if (canDelta) scrSnapRecord(snapKey, allTickers, { title: shownTitle, bearish: !!bearish });
            // eslint-disable-next-line react-hooks/exhaustive-deps
        }, [canDelta, snapKey, rows]);
        const newTitle = `New since your previous visit${scrSnap.data.prevDate ? " (" + scrSnap.data.prevDate + ")" : ""}`;

        const open = () => {
            if (onViewAll) onViewAll();
            else openDetail({
                title, subtitle: "", color: accentColor,
                summary: SCREEN_SUMMARY[rowKey] || "", criteria: hasCriteria ? subtitle : "",
                newCount, newDate: scrSnap.data.prevDate,
                rows, scoreKey, scoreLabel, formatVal: formatScore, ...(detailExtra || {})
            });
        };
        const onKeyDown = e => {
            if (e.target !== e.currentTarget) return;
            if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); }
        };
        const shim = w => (
            <div style={{
                height: 14, width: w, borderRadius: 6, marginLeft: "auto",
                background: isDark ? "rgba(255,255,255,0.05)" : "rgba(0,0,0,0.05)",
                backgroundImage: isDark
                    ? "linear-gradient(90deg,rgba(255,255,255,0.03) 25%,rgba(255,255,255,0.09) 50%,rgba(255,255,255,0.03) 75%)"
                    : "linear-gradient(90deg,rgba(0,0,0,0.03) 25%,rgba(0,0,0,0.07) 50%,rgba(0,0,0,0.03) 75%)",
                backgroundSize: "400px 100%", animation: "scr-shimmer 1.4s ease infinite"
            }} />
        );
        const infoEl = hasCriteria ? (
            <span className="scr-info" onClick={e => e.stopPropagation()}>
                <button type="button" className="scr-info-btn" aria-label={`How ${shownTitle} works`}>i</button>
                <span className="scr-info-pop" role="tooltip"><b>How this screen works</b>{subtitle}</span>
            </span>
        ) : null;
        const isPinned = !!rowKey && scrPins.includes(rowKey);
        const pinBtn = rowKey ? (
            <button type="button" className={`scr-pin${isPinned ? " on" : ""}`} aria-pressed={isPinned}
                aria-label={isPinned ? `Unpin ${shownTitle}` : `Pin ${shownTitle}`} title={isPinned ? "Unpin" : "Pin to top"}
                onClick={e => { e.stopPropagation(); togglePin(rowKey); }}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill={isPinned ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 17v5" /><path d="M9 3h6l-1 6 3 3v2H7v-2l3-3z" />
                </svg>
            </button>
        ) : null;
        const avgText = stats && stats.avg != null ? `${stats.avg >= 0 ? "+" : ""}${stats.avg.toFixed(1)}%` : "\u2014";
        const avgColor = !stats || stats.avg == null ? T.muted : (stats.avg >= 0 ? up : down);

        // ---------- list row ----------
        if (scrView === "list") {
            return (
                <div className={`scr-row${isEmpty ? " scr-empty" : ""}`} role="button" tabIndex={0}
                    aria-label={`${title}, open screen`} style={{ "--scr-accent": accentColor }}
                    onClick={open} onKeyDown={onKeyDown}>
                    <div style={{ minWidth: 0 }}>
                        <div className="scr-row-title">
                            <span>{shownTitle}</span>
                            {isWeekly && <span className="scr-tf-tag">Weekly</span>}
                            {infoEl}{pinBtn}
                        </div>
                        <div className="scr-row-sub">{summary}</div>
                        {extraControls ? (
                            <div className="scr-inline-controls" style={{ marginTop: 6 }} onClick={e => e.stopPropagation()}>
                                {extraControls}
                            </div>
                        ) : null}
                    </div>
                    <div className="scr-top-row c-tick">
                        {!isLoading && topTickers.map(t => <span key={t}>{t}</span>)}
                    </div>
                    <div className="scr-stat-num r" style={{ fontSize: 13, color: isEmpty ? T.muted : T.text }}>
                        {isLoading ? shim(32) : fmtCompact(stats ? stats.count : 0)}
                    </div>
                    <div className="scr-stat-num r c-new" style={{ fontSize: 12, color: up }} title={newCount > 0 ? newTitle : undefined}>
                        {!isLoading && newCount > 0 ? `+${fmtCompact(newCount)}` : ""}
                    </div>
                    <div className="scr-stat-num r" style={{ fontSize: 13, color: avgColor }}>
                        {isLoading ? shim(44) : avgText}
                    </div>
                </div>
            );
        }

        // ---------- grid card ----------
        return (
            <div className={`scr-screen-card${isEmpty ? " scr-empty" : ""}`}
                role="button" tabIndex={0} aria-label={`${title}, open screen`}
                style={{ "--scr-accent": accentColor }}
                onClick={open} onKeyDown={onKeyDown}>
                <svg className="scr-card-arrow" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke={D.subtext} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M5 12h14" /><path d="M13 6l6 6-6 6" />
                </svg>

                <div className="scr-card-head">
                    <div className="scr-card-title">{shownTitle}</div>
                    {isWeekly && <span className="scr-tf-tag">Weekly</span>}
                    {infoEl}{pinBtn}
                </div>

                <div className="scr-card-body">
                    <div className="scr-card-sub">{summary}</div>
                    {extraControls ? (
                        <div className="scr-inline-controls" style={{ marginTop: 6 }} onClick={e => e.stopPropagation()}>
                            {extraControls}
                        </div>
                    ) : null}
                </div>

                {!isLoading && topTickers.length > 0 && (
                    <div className="scr-top-row">
                        {topTickers.map(t => <span key={t}>{t}</span>)}
                        {moreCount > 0 && <span className="scr-top-more">+{fmtCompact(moreCount)}</span>}
                    </div>
                )}

                {isLoading ? (
                    <div className="scr-card-footer">{shim(40)}{shim(56)}</div>
                ) : stats ? (
                    <div className="scr-card-footer">
                        <div>
                            <div className="scr-stat-num" style={{ fontSize: 20, lineHeight: 1.2, color: T.text }}>
                                {fmtCompact(stats.count)}
                                {newCount > 0 && <span className="scr-new" title={newTitle}>+{fmtCompact(newCount)} new</span>}
                            </div>
                            <div className="scr-stat-label">stocks</div>
                        </div>
                        <div style={{ marginLeft: "auto", textAlign: "right" }}>
                            <div className="scr-stat-num scr-avg-pill" style={{ fontSize: 12, color: avgColor }}>{avgText}</div>
                            <div className="scr-stat-label">avg 3M return</div>
                        </div>
                    </div>
                ) : (
                    <div className="scr-card-footer">
                        <span style={{ fontSize: 11, color: T.muted }}>No matches today</span>
                    </div>
                )}
            </div>
        );
    };

    // Kept as an alias so every existing <ScreenRow ...> call site below (Market
    // Leaders, Breakouts, Pullbacks, Trend Template, Chart Patterns) renders as a
    // square card automatically, with no per-call-site changes needed.
    const ScreenRow = ScreenCard;

    // Does a screen (its ScreenRow props) match the filter text? Every word must appear
    // in the category, title, one-line summary or the full criteria text.
    const scrMatches = (q, catName, p) => {
        const terms = String(q || "").toLowerCase().split(/\s+/).filter(Boolean);
        if (!terms.length) return true;
        const hay = `${catName} ${p.title || ""} ${SCREEN_SUMMARY[p.rowKey] || ""} ${p.subtitle || ""}`.toLowerCase();
        return terms.every(t => hay.includes(t));
    };

    // Category section  header + screens as a card grid or a compact list. The old
    // count pill summed matches across screens (overlapping stocks counted repeatedly),
    // so the header now states how many screens the group holds.
    const CategorySection = ({ name, desc, count, color, children }) => {
        const all = Children.toArray(children);
        const filtering = scrQuery.trim().length > 0;
        const visible = filtering ? all.filter(c => scrMatches(scrQuery, name, (c && c.props) || {})) : all;
        if (!visible.length) return null;
        const meta = visible.length === all.length
            ? `${all.length} ${all.length === 1 ? "screen" : "screens"}`
            : `${visible.length} of ${all.length} screens`;
        return (
            <div className="scr-cat-block" id={scrCatId(name)} data-cat={name} style={{ "--c": color || ACCENT }}>
                <div className="scr-cat-head">
                    <div className="scr-cat-head-left">
                        <span className="scr-cat-mark" aria-hidden="true" />
                        <span className="scr-cat-title">{name}</span>
                        <span className="scr-cat-meta">{meta}</span>
                    </div>
                    <div className="scr-cat-desc">{desc}</div>
                </div>
                <catColorCtx.Provider value={color || ACCENT}>
                    {scrView === "list" ? (
                        <div className="scr-list">
                            <div className="scr-list-head">
                                <span>Screen</span>
                                <span className="c-tick">Top matches</span>
                                <span className="r">Stocks</span>
                                <span className="r c-new">New</span>
                                <span className="r">Avg 3M</span>
                            </div>
                            {visible}
                        </div>
                    ) : (
                        <div className="scr-card-grid">{visible}</div>
                    )}
                </catColorCtx.Provider>
            </div>
        );
    };


    // All category sections as one element tree, so pinned cards can be lifted out of it.
    const scrSectionsEl = (
        <>
                            <CategorySection name="Market Leaders" color={ACCENT}
                                desc="Top momentum stocks near 52W highs with strong relative strength"
                                count={(rsRatingLoading || rsImprovingLoading || powerTrendLoading || stage2EarlyLoading) ? "" : marketLeadersCount}>
                                <ScreenRow rowKey="ml-rsrating" title="RS Rating Leaders"
                                    subtitle="Stocks with RS Rating above 90"
                                    rows={dRsRating} scoreKey="rs_rating" scoreLabel="RS Rating"
                                    formatScore={v => Math.round(v).toString()} tfLabel="RS Rating Leaders"
                                    loadingOverride={rsRatingLoading} />
                                <ScreenRow rowKey="ml-rsimproving" title="RS Improving"
                                    subtitle="RS Rating rising: today's rating above 1-week-ago, above 2-weeks-ago"
                                    rows={dRsImproving} scoreKey="rs_rating_current" scoreLabel="RS Rating"
                                    formatScore={v => Math.round(v).toString()} tfLabel="RS Improving"
                                    loadingOverride={rsImprovingLoading} />
                                <ScreenRow rowKey="ml-powertrend" title="Power Trend"
                                    subtitle="Close > SMA50 > SMA150 > SMA200, RS Rating > 80, RS rising vs 1W/2W ago, positive 3M return"
                                    rows={dPowerTrend} scoreKey="rs_rating" scoreLabel="RS Rating"
                                    formatScore={v => Math.round(v).toString()} tfLabel="Power Trend"
                                    loadingOverride={powerTrendLoading} />
                                <ScreenRow rowKey="ml-stage2early" title="Stage 2 Early"
                                    subtitle="Close > SMA50, SMA50 > SMA150, SMA150 >= SMA200, RS Rating > 50, RS improving vs 1W/2W ago"
                                    rows={dStage2Early} scoreKey="rs_rating" scoreLabel="RS Rating"
                                    formatScore={v => Math.round(v).toString()} tfLabel="Stage 2 Early"
                                    loadingOverride={stage2EarlyLoading} />
                            </CategorySection>

                            <CategorySection name="Momentum Screens" color={isDark ? "#f472b6" : "#db2777"}
                                desc="ADX/DI and RSI-based momentum scans on trending Stage 2 stocks"
                                count={(adxDiLoading || rsiMomentumLoading || volumeMomentumLoading) ? "" : momentumScreensCount}>
                                <ScreenRow rowKey="ml-adxdi" title="ADX/DI Momentum"
                                    subtitle="ADX(14) > 20 and rising, DI+ > DI- by 5+ and rising, Stage 2 trend, RS Rating > 75 or NULL, within 15% of 52W high, Rel Vol > 1, Mkt Cap > 500 Cr"
                                    rows={dAdxDi} scoreKey="di_spread" scoreLabel="DI Spread"
                                    formatScore={v => `+${Number(v).toFixed(2)}`} tfLabel="ADX/DI Momentum"
                                    loadingOverride={adxDiLoading}
                                    detailExtra={{ adxDiMode: true }} />
                                <ScreenRow rowKey="ml-rsimomentum" title="RSI Momentum"
                                    subtitle="RSI(14) 55–75 and rising vs 5 sessions ago, Stage 2 trend, RS Rating > 75 or NULL, within 15% of 52W high, Rel Vol > 1, Mkt Cap > 500 Cr"
                                    rows={dRsiMomentum} scoreKey="rsi_change_5d" scoreLabel="RSI Chg (5D)"
                                    formatScore={v => `+${Number(v).toFixed(2)}`} tfLabel="RSI Momentum"
                                    loadingOverride={rsiMomentumLoading}
                                    detailExtra={{ rsiMomentumMode: true }} />
                                <ScreenRow rowKey="mom-volumemomentum" title="Volume Momentum"
                                    subtitle="OBV/CMF volume-momentum scan: OBV strength over 20 sessions, OBV rising over 5D, CMF(21) trending up, ranked by Rel Vol, RS Rating and Mkt Cap"
                                    rows={dVolumeMomentum} scoreKey="cmf_change_5d" scoreLabel="CMF Chg (5D)"
                                    formatScore={v => `${Number(v) >= 0 ? "+" : ""}${Number(v).toFixed(4)}`} tfLabel="Volume Momentum"
                                    loadingOverride={volumeMomentumLoading}
                                    detailExtra={{ volumeMomentumMode: true }} />
                            </CategorySection>

                            <CategorySection name="Breakouts" color={isDark ? "#34d399" : "#059669"}
                                desc="Stocks breaking above key resistance with volume confirmation"
                                count={(volBreakoutLoading || breakoutLoading || pivotLoading || freshBreakoutLoading || freshBreakoutWeeklyLoading || multiyearBreakoutLoading || multiyearHighSoonLoading || weeklyBreakoutSoonLoading) ? "..." : breakoutsCount}>
                                <ScreenRow
                                    rowKey="bo-vol"
                                    title="Volume Breakout"
                                    subtitle="Price breakout on 2x average volume with Stage 2 trend confirmation"
                                    rows={dVolBreakout}
                                    scoreKey="rel_volume"
                                    scoreLabel="Rel Vol"
                                    formatScore={v => `${v.toFixed(2)}x`}
                                    tfLabel="Volume Breakout"
                                    loadingOverride={volBreakoutLoading}
                                />
                                <ScreenRow
                                    rowKey="bo-52w"
                                    title="52W High Breakout"
                                    subtitle="Within 7% of 52-week highs (close >= 93% of high) with Stage 2 trend, volume expansion and RS >= 80"
                                    rows={d52wBreakout}
                                    scoreKey="pct_from_52w_high"
                                    scoreLabel="From High"
                                    formatScore={v => v <= 0 ? `+${Math.abs(v).toFixed(2)}%` : `-${v.toFixed(2)}%`}
                                    tfLabel="52W High Breakout"
                                    loadingOverride={breakoutLoading}
                                />
                                <ScreenRow
                                    rowKey="bo-pivot"
                                    title="Pivot Breakout"
                                    subtitle={`Clean break above ${PIVOT_TF_OPTIONS.find(o => o.value === pivotTF)?.label || "10W"} pivot high with Stage 2 trend (SMA50 > SMA150 > SMA200)`}
                                    rows={dPivotBreakout}
                                    scoreKey="pct_above_pivot"
                                    scoreLabel="% Above Pivot"
                                    formatScore={v => `+${Number(v).toFixed(2)}%`}
                                    tfLabel="Pivot Breakout"
                                    loadingOverride={pivotLoading}
                                    detailExtra={{ pivotMode: true, pivotTF, pivotTFOptions: PIVOT_TF_OPTIONS, onPivotTFChange: setPivotTF, allPivotRows: pivotRawRows }}
                                    extraControls={
                                        <div style={{ display: "flex", alignItems: "center", gap: 4 }}
                                            onClick={e => e.stopPropagation()}>
                                            <span style={{
                                                fontSize: 11, color: T.muted, fontWeight: 600,
                                                textTransform: "uppercase", letterSpacing: ".06em", marginRight: 2
                                            }}>Pivot:</span>
                                            {PIVOT_TF_OPTIONS.map(opt => (
                                                <button key={opt.value}
                                                    onClick={e => { e.stopPropagation(); setPivotTF(opt.value); }}
                                                    style={{
                                                        height: 20, padding: "0 7px", border: "none", borderRadius: 6,
                                                        background: pivotTF === opt.value
                                                            ? ACCENT : (T.bg !== THEMES.light.bg ? "rgba(255,255,255,0.07)" : "rgba(0,0,0,0.06)"),
                                                        color: pivotTF === opt.value ? "#fff" : T.subtext,
                                                        fontSize: 11, fontWeight: 600, fontFamily: "'IBM Plex Mono',monospace",
                                                        cursor: "pointer", transition: "background .12s, color .12s",
                                                        letterSpacing: ".03em",
                                                    }}>
                                                    {opt.label}
                                                </button>
                                            ))}
                                        </div>
                                    }
                                />
                                <ScreenRow
                                    rowKey="bo-fresh"
                                    title="Fresh Breakout"
                                    subtitle="Close > 20D pivot high (within 3%) on rel vol >= 1.5x with Stage 2 trend (SMA50 > SMA150 > SMA200) and RS Rating >= 70"
                                    rows={dFreshBreakout}
                                    scoreKey="pct_from_pivot"
                                    scoreLabel="% Above Pivot"
                                    formatScore={v => `+${Number(v).toFixed(2)}%`}
                                    tfLabel="Fresh Breakout"
                                    loadingOverride={freshBreakoutLoading}
                                />
                                <ScreenRow
                                    rowKey="bo-fresh-weekly"
                                    title="Fresh Breakout (Weekly)"
                                    subtitle="Weekly close breaks above prior weekly breakout level on elevated weekly rel volume"
                                    rows={dFreshBreakoutWeekly}
                                    scoreKey="pct_from_breakout"
                                    scoreLabel="% Above Breakout"
                                    formatScore={v => `+${Number(v).toFixed(2)}%`}
                                    tfLabel="Fresh Breakout (Weekly)"
                                    loadingOverride={freshBreakoutWeeklyLoading}
                                />
                                <ScreenRow
                                    rowKey="bo-multiyear"
                                    title="Multiyear High Breakout"
                                    subtitle="Close breaking out above its 3-year high"
                                    rows={dMultiyearBreakout}
                                    scoreKey="pct_from_high_3y"
                                    scoreLabel="Above 3Y High"
                                    formatScore={v => `+${Number(v).toFixed(2)}%`}
                                    tfLabel="Multiyear High Breakout"
                                    loadingOverride={multiyearBreakoutLoading}
                                />
                                <ScreenRow
                                    rowKey="bo-multiyear-soon"
                                    title="Multiyear High Soon"
                                    subtitle="Approaching a multi-year historical high - closest to breaking out first"
                                    rows={dMultiyearHighSoon}
                                    scoreKey="pct_to_high"
                                    scoreLabel="To High"
                                    formatScore={v => `${Number(v) >= 0 ? "+" : ""}${Number(v).toFixed(2)}%`}
                                    tfLabel="Multiyear High Soon"
                                    loadingOverride={multiyearHighSoonLoading}
                                    detailExtra={{
                                        pullbackMode: true,
                                        pullbackCols: ["historical_high", "high_date", "high_age_years", "market_cap_cr"]
                                    }}
                                />
                                <ScreenRow
                                    rowKey="bo-weekly-breakout-soon"
                                    title="Weekly Breakout Soon"
                                    subtitle="Weekly close approaching its weekly resistance level - closest to breaking out first"
                                    rows={dWeeklyBreakoutSoon}
                                    scoreKey="pct_to_breakout"
                                    scoreLabel="To Breakout"
                                    formatScore={v => `${Number(v) >= 0 ? "+" : ""}${Number(v).toFixed(2)}%`}
                                    tfLabel="Weekly Breakout Soon"
                                    loadingOverride={weeklyBreakoutSoonLoading}
                                    detailExtra={{
                                        pullbackMode: true,
                                        pullbackCols: ["breakout_level", "pct_to_breakout", "sma50", "sma200", "market_cap_cr"]
                                    }}
                                />
                            </CategorySection>

                            <CategorySection name="Gap Screens" color={isDark ? "#38bdf8" : "#0284c7"}
                                desc="Stocks gapping above a prior breakout level on elevated volume"
                                count={(freshGapBreakoutWeeklyLoading || postGapTightBaseWeeklyLoading || postGapConsolidationWeeklyLoading || postGapExtendedWeeklyLoading) ? "..." : gapScreensCount}>
                                <ScreenRow
                                    rowKey="gap-fresh-weekly"
                                    title="Fresh Gap Breakout (Weekly)"
                                    subtitle="Weekly close gaps above a prior weekly breakout level with elevated weekly rel volume"
                                    rows={dFreshGapBreakoutWeekly}
                                    scoreKey="pct_from_breakout"
                                    scoreLabel="% Above Breakout"
                                    formatScore={v => `+${Number(v).toFixed(2)}%`}
                                    tfLabel="Fresh Gap Breakout (Weekly)"
                                    loadingOverride={freshGapBreakoutWeeklyLoading}
                                />
                                <ScreenRow
                                    rowKey="gap-post-tight-base-weekly"
                                    title="Post Breakout Tight Base (Weekly)"
                                    subtitle="Gapped above a prior weekly breakout level and has held/tightened above it for several weeks"
                                    rows={dPostGapTightBaseWeekly}
                                    scoreKey="pct_from_breakout"
                                    scoreLabel="% Above Breakout"
                                    formatScore={v => `+${Number(v).toFixed(2)}%`}
                                    tfLabel="Post Breakout Tight Base (Weekly)"
                                    loadingOverride={postGapTightBaseWeeklyLoading}
                                />
                                <ScreenRow
                                    rowKey="gap-post-consolidation-weekly"
                                    title="Post Breakout Consolidation (Weekly)"
                                    subtitle="Gapped above a prior weekly breakout level and has been consolidating above it in the weeks since"
                                    rows={dPostGapConsolidationWeekly}
                                    scoreKey="pct_from_breakout"
                                    scoreLabel="% Above Breakout"
                                    formatScore={v => `+${Number(v).toFixed(2)}%`}
                                    tfLabel="Post Breakout Consolidation (Weekly)"
                                    loadingOverride={postGapConsolidationWeeklyLoading}
                                />
                                <ScreenRow
                                    rowKey="gap-post-extended-weekly"
                                    title="Post Breakout Extended (Weekly)"
                                    subtitle="Gapped above a prior weekly breakout level and has since run well beyond it"
                                    rows={dPostGapExtendedWeekly}
                                    scoreKey="pct_from_breakout"
                                    scoreLabel="% Above Breakout"
                                    formatScore={v => `+${Number(v).toFixed(2)}%`}
                                    tfLabel="Post Breakout Extended (Weekly)"
                                    loadingOverride={postGapExtendedWeeklyLoading}
                                />
                            </CategorySection>

                            <CategorySection name="Pullbacks" color={isDark ? "#fbbf24" : "#b45309"}
                                desc="Healthy retracements to key moving averages in uptrends"
                                count={(pbLoading || multiyearPullbackLoading) ? "..." : pullbacksCount}>
                                <ScreenRow
                                    rowKey="pb-50dma"
                                    title="Pullback to 50 DMA"
                                    subtitle="Close within +/-3% of 50 SMA with Stage 2 trend (close > SMA200, SMA50 > SMA200) and RS >= 85"
                                    rows={dPb50dma}
                                    scoreKey="pct_from_sma50"
                                    scoreLabel="% From 50 SMA"
                                    formatScore={v => `${Number(v) >= 0 ? "+" : ""}${Number(v).toFixed(2)}%`}
                                    tfLabel="Pullback to 50 DMA"
                                    loadingOverride={pbLoading}
                                    detailExtra={{ pullbackMode: true, pullbackCols: ["pct_from_sma50", "sma50", "sma200"] }}
                                />
                                <ScreenRow
                                    rowKey="pb-pivotretest"
                                    title="Pivot Retest"
                                    subtitle={`Stock retests ${PIVOT_TF_OPTIONS.find(o => o.value === pbRetestTF)?.label || "20D"} pivot high (+/-3%) before resuming - close > SMA50 > SMA200 and RS >= 85`}
                                    rows={dPbPivotRetest}
                                    scoreKey="pct_from_pivot"
                                    scoreLabel="% From Pivot"
                                    formatScore={v => `${Number(v) >= 0 ? "+" : ""}${Number(v).toFixed(2)}%`}
                                    tfLabel="Pivot Retest"
                                    loadingOverride={pbLoading}
                                    detailExtra={{
                                        pullbackMode: true,
                                        pullbackCols: ["pivot_high", "pct_from_pivot", "sma50", "sma200"],
                                        retestMode: true,
                                        pivotTF: pbRetestTF,
                                        pivotTFOptions: PIVOT_TF_OPTIONS,
                                        onPivotTFChange: setPbRetestTF,
                                        allPivotRows: pivotRetestRawRows,
                                    }}
                                    extraControls={
                                        <div style={{ display: "flex", alignItems: "center", gap: 4 }}
                                            onClick={e => e.stopPropagation()}>
                                            <span style={{
                                                fontSize: 11, color: T.muted, fontWeight: 600,
                                                textTransform: "uppercase", letterSpacing: ".06em", marginRight: 2
                                            }}>Pivot:</span>
                                            {PIVOT_TF_OPTIONS.map(opt => (
                                                <button key={opt.value}
                                                    onClick={e => { e.stopPropagation(); setPbRetestTF(opt.value); }}
                                                    style={{
                                                        height: 20, padding: "0 7px", border: "none", borderRadius: 6,
                                                        background: pbRetestTF === opt.value
                                                            ? ACCENT : (T.bg !== THEMES.light.bg ? "rgba(255,255,255,0.07)" : "rgba(0,0,0,0.06)"),
                                                        color: pbRetestTF === opt.value ? "#fff" : T.subtext,
                                                        fontSize: 11, fontWeight: 600, fontFamily: "'IBM Plex Mono',monospace",
                                                        cursor: "pointer", transition: "background .12s, color .12s",
                                                        letterSpacing: ".03em",
                                                    }}>
                                                    {opt.label}
                                                </button>
                                            ))}
                                        </div>
                                    }
                                />
                                <ScreenRow
                                    rowKey="pb-shallow"
                                    title="Shallow Pullback"
                                    subtitle="Leaders pulling back to just below 20D pivot (-5% to 0%) - high RS stocks do not fall to 50 SMA and RS >= 80"
                                    rows={dPbShallow}
                                    scoreKey="pct_from_pivot"
                                    scoreLabel="% From Pivot"
                                    formatScore={v => `${Number(v).toFixed(2)}%`}
                                    tfLabel="Shallow Pullback"
                                    loadingOverride={pbLoading}
                                    detailExtra={{ pullbackMode: true, pullbackCols: ["pivot_high", "pct_from_pivot", "sma50"] }}
                                />
                                <ScreenRow
                                    rowKey="pb-weekly"
                                    title="Weekly Pullback"
                                    subtitle="Pullback on weekly structure - close > 95% of 10W pivot high, above 50 SMA and RS >= 75"
                                    rows={dPbWeekly}
                                    scoreKey="pct_from_pivot"
                                    scoreLabel="% From 10W Pivot"
                                    formatScore={v => `${Number(v) >= 0 ? "+" : ""}${Number(v).toFixed(2)}%`}
                                    tfLabel="Weekly Pullback"
                                    loadingOverride={pbLoading}
                                    detailExtra={{ pullbackMode: true, pullbackCols: ["pivot_high", "pct_from_pivot", "sma50"] }}
                                />
                                <ScreenRow
                                    rowKey="pb-voldryup"
                                    title="Volume Dry-up Pullback"
                                    subtitle="Pullback near 50 SMA on below-average volume - institutional sellers absent and RS >= 60"
                                    rows={dPbVolDryup}
                                    scoreKey="vol_ratio"
                                    scoreLabel="Vol Ratio"
                                    formatScore={v => `${Number(v).toFixed(2)}x`}
                                    tfLabel="Volume Dry-up Pullback"
                                    loadingOverride={pbLoading}
                                    detailExtra={{ pullbackMode: true, pullbackCols: ["pct_from_sma50", "vol_ratio", "sma50"] }}
                                />
                                <ScreenRow
                                    rowKey="pb-multiyear"
                                    title="Multiyear High + Pullback"
                                    subtitle="Broke out above a multi-year high, then pulled back from the breakout - early pullback entries in the strongest long-term trends"
                                    rows={dMultiyearPullback}
                                    scoreKey="pullback_from_breakout"
                                    scoreLabel="Pullback From Breakout"
                                    formatScore={v => `${Number(v).toFixed(2)}%`}
                                    tfLabel="Multiyear High + Pullback"
                                    loadingOverride={multiyearPullbackLoading}
                                    detailExtra={{
                                        pullbackMode: true,
                                        pullbackCols: ["breakout_date", "breakout_level", "historical_high", "pullback_from_breakout", "pct_to_high", "high_age_years", "rs_rating"]
                                    }}
                                />
                            </CategorySection>

                            <CategorySection name="Tight Bases" color={isDark ? "#2dd4bf" : "#0f766e"}
                                desc="Stocks consolidating in tight, low-volatility ranges ahead of a potential move"
                                count={(leadershipTightBaseLoading || leadershipVcpLoading || leadershipNearBreakoutLoading || leadershipWeeklyTightLoading || leadershipHighTightFlagLoading) ? "..." : tightBasesCount}>
                                <ScreenRow
                                    rowKey="tb-strict"
                                    title="Strict Tight Base"
                                    subtitle="RS Rating > 80, Stage 2 trend, 20D range <= 10%, tightening (recent 10D range < prior 10D range) on contracting volume"
                                    rows={dLeadershipTightBase}
                                    scoreKey="range_20d_pct"
                                    scoreLabel="20D Range"
                                    formatScore={v => `${Number(v).toFixed(2)}%`}
                                    tfLabel="Strict Tight Base"
                                    loadingOverride={leadershipTightBaseLoading}
                                />
                                <ScreenRow
                                    rowKey="tb-vcp"
                                    title="Volatility Contraction"
                                    subtitle="20D → 10D → 5D → 3D range contraction with volume contraction (vcp_score ranks the tightest, driest setups)"
                                    rows={dVolatilityContraction}
                                    scoreKey="vcp_score"
                                    scoreLabel="VCP Score"
                                    formatScore={v => Math.round(v).toString()}
                                    tfLabel="Volatility Contraction"
                                    loadingOverride={leadershipVcpLoading}
                                    detailExtra={{
                                        pullbackMode: true,
                                        pullbackCols: ["range_20d_pct", "range_recent_10d_pct", "range_5d_pct", "range_3d_pct", "volume_contraction_pct", "rs_rating"]
                                    }}
                                />
                                <ScreenRow
                                    rowKey="tb-nearbo"
                                    title="Tight Near Breakout"
                                    subtitle="Stage 2 (Close > SMA50 > SMA150 > SMA200), RS Rating > 80, 20D range <= 12% and tightening (recent 10D range < prior 10D range), close below but within 5% of the 20D high, rel_vol >= 0.80 with recent 10D volume >= 60% of prior 10D volume, and close >= 90% of 52W high"
                                    rows={dTightNearBreakout}
                                    scoreKey="breakout_score"
                                    scoreLabel="Breakout Score"
                                    formatScore={v => Math.round(v).toString()}
                                    tfLabel="Tight Near Breakout"
                                    loadingOverride={leadershipNearBreakoutLoading}
                                    detailExtra={{
                                        pullbackMode: true,
                                        pullbackCols: ["pivot_20d", "distance_from_pivot_pct", "range_20d_pct", "range_recent_10d_pct", "rs_rating", "rel_volume", "volume_change_pct"]
                                    }}
                                />
                                <ScreenRow
                                    rowKey="tb-weekly"
                                    title="Weekly Tight Base"
                                    subtitle="Stage 2 (Close > SMA50 > SMA150 > SMA200), RS Rating > 80, on completed weekly bars: 4W range <= 15%, tightening (recent 2W range < prior 2W range, Week 1 <= Week 3, Week 2 <= Week 4) on falling volume (recent 2W avg volume < prior 2W avg), close >= 85% of 52W high"
                                    rows={dWeeklyTightBase}
                                    scoreKey="weekly_tight_score"
                                    scoreLabel="Weekly Tight Score"
                                    formatScore={v => Math.round(v).toString()}
                                    tfLabel="Weekly Tight Base"
                                    loadingOverride={leadershipWeeklyTightLoading}
                                    detailExtra={{
                                        pullbackMode: true,
                                        pullbackCols: ["range_4w_pct", "range_prior_2w_pct", "range_recent_2w_pct", "week_1_range_pct", "week_2_range_pct", "week_3_range_pct", "week_4_range_pct", "volume_contraction_pct", "rs_rating"]
                                    }}
                                />
                                <ScreenRow
                                    rowKey="tb-htf"
                                    title="High Tight Flag"
                                    subtitle="Prior 21-60 session advance >= 30% with a shallow pullback (close >= 85% of that advance's peak), latest 20D consolidation range <= 15% and tightening (recent 10D range < prior 10D range) on falling volume (recent 10D avg < prior 10D avg), Stage 2 trend, RS Rating > 80, close >= 85% of 52W high"
                                    rows={dHighTightFlag}
                                    scoreKey="high_tight_flag_score"
                                    scoreLabel="High Tight Flag Score"
                                    formatScore={v => Math.round(v).toString()}
                                    tfLabel="High Tight Flag"
                                    loadingOverride={leadershipHighTightFlagLoading}
                                    detailExtra={{
                                        pullbackMode: true,
                                        pullbackCols: ["advance_pct", "drawdown_from_flag_high_pct", "consolidation_range_pct", "range_prior_10d_pct", "range_recent_10d_pct", "volume_contraction_pct", "rs_rating"]
                                    }}
                                />
                            </CategorySection>

                            <CategorySection name="Legend Screens" color={isDark ? "#60a5fa" : "#2563eb"}
                                desc="Curated multi-criteria scans — Minervini's Trend Template and Weinstein Stage Analysis"
                                count={(minerviniLoading || weinsteinLoading || tt7of8Loading) ? "..." : legendScreensCount}>
                                <ScreenRow
                                    rowKey="mv-trend"
                                    title="Trend Template — All 8 Criteria"
                                    subtitle="Stage 2 uptrend: price > 150/200 SMA, 150 SMA > 200 SMA, 200 SMA trending up for 1 month, 50 SMA above 150/200 and price above 50 SMA, price 30%+ above 52W low, within 25% of 52W high, RS Rating >= 70"
                                    rows={dMinervini}
                                    scoreKey="rs_rating"
                                    scoreLabel="RS Rating"
                                    formatScore={v => Math.round(Number(v)).toString()}
                                    tfLabel="Minervini Trend Template"
                                    loadingOverride={minerviniLoading}
                                    detailExtra={{ minerviniMode: true }}
                                />
                                <ScreenRow
                                    rowKey="tt-7of8"
                                    title="Trend Template — 7 of 8"
                                    subtitle="Meets exactly 7 of the 8 Trend Template criteria (price > 150/200 SMA, 150 SMA > 200 SMA, 200 SMA rising ~1mo, 50 SMA above 150/200 and price above 50 SMA, price 25%+ above 52W low, within 25% of 52W high, RS Rating >= 70)"
                                    rows={dTrendTemplate7of8}
                                    scoreKey="criteria_met"
                                    scoreLabel="Criteria Met"
                                    formatScore={v => `${Math.round(Number(v))}/8`}
                                    tfLabel="Trend Template 7-of-8"
                                    loadingOverride={tt7of8Loading}
                                    detailExtra={{ pullbackMode: true, pullbackCols: ["close", "pct_from_52w_high", "pct_from_52w_low", "ret_3m", "ret_6m", "ret_12m", "rel_volume", "sma50", "sma150", "sma200"] }}
                                />
                                <ScreenRow
                                    rowKey="weinstein-tier1"
                                    title="Weinstein Tier-I"
                                    subtitle="Confirmed Stage 2 advance: 150 SMA rising, Mansfield RS positive and still improving, RS Rating >= 70 — strongest buy candidates"
                                    rows={dWeinsteinTier1}
                                    scoreKey="rs_rating"
                                    scoreLabel="RS Rating"
                                    formatScore={v => Math.round(Number(v)).toString()}
                                    tfLabel="Weinstein Tier-I"
                                    loadingOverride={weinsteinLoading}
                                    detailExtra={{ weinsteinTier1Mode: true }}
                                />
                                <ScreenRow
                                    rowKey="weinstein-tier2"
                                    title="Weinstein Tier-II"
                                    subtitle="Stage 1/2 names within 2% above to 8% below their breakout level, RS Rating >= 60 — near-breakout watchlist"
                                    rows={dWeinsteinTier2}
                                    scoreKey="pct_to_breakout"
                                    scoreLabel="% To Breakout"
                                    formatScore={v => `${Number(v) >= 0 ? "+" : ""}${Number(v).toFixed(2)}%`}
                                    tfLabel="Weinstein Tier-II"
                                    loadingOverride={weinsteinLoading}
                                    detailExtra={{ weinsteinTier2Mode: true }}
                                />
                            </CategorySection>

                            <CategorySection name="Chart Patterns" color={isDark ? "#c084fc" : "#7c3aed"}
                                desc="Weekly candlestick pattern detections"
                                count={patternLoading ? "..." : patternTotalCount}>
                                {PATTERN_FILTER_TABS.map(tab => (
                                    <ScreenRow key={tab.id}
                                        rowKey={`cp-${tab.id}`}
                                        title={tab.label}
                                        subtitle={tab.desc}
                                        rows={patternPreviewRows[tab.id]}
                                        scoreKey="ret_3m"
                                        scoreLabel="3M Ret"
                                        formatScore={v => `${Number(v) >= 0 ? "+" : ""}${Number(v).toFixed(2)}%`}
                                        tfLabel={tab.label}
                                        loadingOverride={patternLoading}
                                        onViewAll={() => { setPatternFilterInitialTab(tab.id); setPatternFilterOpen(true); }}
                                    />
                                ))}
                            </CategorySection>

                            <CategorySection name="Bearish Screens" color={isDark ? "#f87171" : "#dc2626"}
                                desc="Weak stocks in confirmed downtrends: below key moving averages with poor relative strength"
                                count={(stage4DowntrendLoading || freshBreakdownLoading || bearishTightBaseLoading) ? "" : dStage4Downtrend.length + dFreshBreakdown.length + dBearishTightBase.length}>
                                <ScreenRow rowKey="bs-stage4downtrend" title="Stage 4 Downtrend" bearish
                                    subtitle="Close below SMA50, SMA150 and SMA200 with weak relative strength, ranked by bear strength and distance below the 200 SMA"
                                    rows={dStage4Downtrend} scoreKey="bear_strength_score" scoreLabel="Bear Strength"
                                    formatScore={v => Math.round(v).toString()} tfLabel="Stage 4 Downtrend"
                                    loadingOverride={stage4DowntrendLoading}
                                    detailExtra={{ stage4DowntrendMode: true }} />
                                <ScreenRow rowKey="bs-freshbreakdown" title="Fresh Breakdown" bearish
                                    subtitle="Close breaks below the previous 20-day low with volume above its 20D average, ranked by bearish score and depth of breakdown"
                                    rows={dFreshBreakdown} scoreKey="bearish_score" scoreLabel="Bearish Score"
                                    formatScore={v => Math.round(v).toString()} tfLabel="Fresh Breakdown"
                                    loadingOverride={freshBreakdownLoading}
                                    detailExtra={{ freshBreakdownMode: true }} />
                                <ScreenRow rowKey="bs-bearishtightbase" title="Bearish Tight Base" bearish
                                    subtitle="Tight, low-volatility base sitting just above support with contracting volume, ranked by bearish tight score and proximity to the breakdown level"
                                    rows={dBearishTightBase} scoreKey="bearish_tight_score" scoreLabel="Bearish Tight Score"
                                    formatScore={v => Math.round(v).toString()} tfLabel="Bearish Tight Base"
                                    loadingOverride={bearishTightBaseLoading}
                                    detailExtra={{ bearishTightBaseMode: true }} />
                            </CategorySection>
        </>
    );
    const collectPinned = (node, out) => {
        Children.forEach(node, el => {
            if (!el || !el.props) return;
            if (el.type === CategorySection) {
                Children.toArray(el.props.children).forEach(c => {
                    if (c && c.props && c.props.rowKey && scrPins.includes(c.props.rowKey)) {
                        out.push(cloneElement(c, { key: "pin-" + c.props.rowKey, accent: el.props.color || ACCENT }));
                    }
                });
            } else if (el.props.children) {
                collectPinned(el.props.children, out);
            }
        });
        return out;
    };
    const scrPinnedEls = scrPins.length
        ? collectPinned(scrSectionsEl, []).sort((x, y) => scrPins.indexOf(x.props.rowKey) - scrPins.indexOf(y.props.rowKey))
        : [];
    const scrPinnedSection = scrPinnedEls.length ? (
        <CategorySection name="Pinned" color={ACCENT} desc="Screens you saved. Pin or unpin from any card.">
            {scrPinnedEls}
        </CategorySection>
    ) : null;
    const scrRailCats = (scrPinnedEls.length ? ["Pinned"] : []).concat(SCR_CATS);

    const SCR_CAT_COLOR = {
        "Pinned": ACCENT, "Market Leaders": ACCENT, "Momentum Screens": isDark ? "#f472b6" : "#db2777",
        "Breakouts": isDark ? "#34d399" : "#059669", "Gap Screens": isDark ? "#38bdf8" : "#0284c7",
        "Pullbacks": isDark ? "#fbbf24" : "#b45309", "Tight Bases": isDark ? "#2dd4bf" : "#0f766e",
        "Legend Screens": isDark ? "#60a5fa" : "#2563eb", "Chart Patterns": isDark ? "#c084fc" : "#7c3aed",
        "Bearish Screens": isDark ? "#f87171" : "#dc2626",
    };
    const scrUp = isDark ? "#4ade80" : "#059669";
    const scrDown = isDark ? "#f87171" : "#dc2626";
    const scrUniverseLabel = universe === "nifty500" ? "Nifty 500" : universe === "fo" ? "F&O stocks" : "all NSE stocks";
    const scrHeroLoading = tablesLoading || universeLoading;
    const bullShare = scrHero.bull + scrHero.bear > 0 ? (100 * scrHero.bull) / (scrHero.bull + scrHero.bear) : 50;
    const kpiShim = <div className="scr-shim" />;

    return (
        <div ref={scrRootRef} className="scr-root" style={{
            fontFamily: sans, background: T.bg, color: T.text,
            flex: 1, overflow: "auto", minHeight: 0, display: "flex", flexDirection: "column"
        }}>
            <style>{css}</style>

            <div className="scr-page-shell">
                {/*  HERO  */}
                <header className="scr-hero">
                    <div style={{ minWidth: 0 }}>
                        <div className="scr-eyebrow"><span className="scr-eyebrow-dot" />TechEdge · Screens</div>
                        <h1 className="scr-h1">Technical screens</h1>
                        <p className="scr-lede">
                            <b>{scrHero.total}</b> rule-based scans for leaders, breakouts, pullbacks and tight bases, refreshed after every close.
                            Showing <b>{scrUniverseLabel}</b>.
                        </p>
                    </div>
                    <div className="scr-kpis">
                        <div className="scr-kpi">
                            <span className="scr-kpi-l">Active screens</span>
                            {scrHeroLoading ? kpiShim : <span className="scr-kpi-v">{scrHero.live}<small>/ {scrHero.scanned}</small></span>}
                            <span className="scr-kpi-s">with matches today</span>
                        </div>
                        <div className="scr-kpi">
                            <span className="scr-kpi-l">Stocks flagged</span>
                            {scrHeroLoading ? kpiShim : <span className="scr-kpi-v">{fmtCompact(scrHero.any)}</span>}
                            <span className="scr-kpi-s">unique tickers on any screen</span>
                        </div>
                        <div className="scr-kpi">
                            <span className="scr-kpi-l">Bullish share</span>
                            {scrHeroLoading ? kpiShim : <span className="scr-kpi-v" style={{ color: bullShare >= 50 ? scrUp : scrDown }}>{Math.round(bullShare)}%</span>}
                            <span className="scr-kpi-bar" aria-hidden="true">
                                <i style={{ width: `${bullShare}%`, background: scrUp }} />
                                <i style={{ width: `${100 - bullShare}%`, background: scrDown }} />
                            </span>
                            <span className="scr-kpi-s" style={{ marginTop: 3 }}>{fmtCompact(scrHero.bull)} bullish · {fmtCompact(scrHero.bear)} bearish</span>
                        </div>
                        <div className="scr-kpi">
                            <span className="scr-kpi-l">Busiest setup</span>
                            {scrHeroLoading ? kpiShim : <span className="scr-kpi-v txt">{scrHero.busiest && scrHero.busiest[1] > 0 ? scrHero.busiest[0] : "\u2014"}</span>}
                            <span className="scr-kpi-s">{scrHero.busiest && scrHero.busiest[1] > 0 ? `${fmtCompact(scrHero.busiest[1])} hits across its screens` : "no matches yet"}</span>
                        </div>
                    </div>
                </header>

                {/*  STICKY TOOLBAR  */}
                <div className="scr-toolbar-wrap">
                    <div className="scr-toolbar">
                        <div className="scr-tb-row">
                            <div className="scr-seg" role="group" aria-label="Stock universe">
                                {[{ v: "all", l: "All stocks" }, { v: "nifty500", l: "Nifty 500" }, { v: "fo", l: "F&O" }].map(opt => (
                                    <button key={opt.v} type="button" className={universe === opt.v ? "on" : ""} aria-pressed={universe === opt.v}
                                        onClick={() => setUniverse(opt.v)}>{opt.l}</button>
                                ))}
                            </div>
                            <span className="scr-tb-meta">{scrHero.total} screens · {SCR_CATS.length} groups</span>
                            <div className="scr-ctrl-tools">
                                <div className="scr-search-wrap">
                                    <svg className="scr-search-ico" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={D.muted || D.subtext} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
                                    <input ref={scrSearchRef} className="scr-search" type="text" value={scrQuery}
                                        onChange={e => setScrQuery(e.target.value)}
                                        onKeyDown={e => { if (e.key === "Escape") { setScrQuery(""); e.currentTarget.blur(); } }}
                                        placeholder="Filter screens…" aria-label="Filter screens" spellCheck={false} autoComplete="off" />
                                    {scrQuery
                                        ? <button type="button" className="scr-search-clear" aria-label="Clear filter" onClick={() => { setScrQuery(""); if (scrSearchRef.current) scrSearchRef.current.focus(); }}>{"\u00d7"}</button>
                                        : <span className="scr-search-kbd" aria-hidden="true">/</span>}
                                </div>
                                <div className="scr-view" role="group" aria-label="View">
                                    <button type="button" className={scrView === "grid" ? "on" : ""} aria-pressed={scrView === "grid"} aria-label="Grid view" title="Grid view" onClick={() => changeScrView("grid")}>
                                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></svg>
                                    </button>
                                    <button type="button" className={scrView === "list" ? "on" : ""} aria-pressed={scrView === "list"} aria-label="List view" title="List view" onClick={() => changeScrView("list")}>
                                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M4 6h16M4 12h16M4 18h16" /></svg>
                                    </button>
                                </div>
                            </div>
                        </div>
                        {!scrQuery.trim() && (
                            <div className="scr-rail" role="navigation" aria-label="Screen categories">
                                {scrRailCats.map(n => (
                                    <button key={n} type="button" className={`scr-rail-chip${scrActiveCat === n ? " on" : ""}`}
                                        style={{ "--c": SCR_CAT_COLOR[n] || ACCENT }}
                                        onClick={() => {
                                            const el = scrRootRef.current && scrRootRef.current.querySelector("#" + scrCatId(n));
                                            if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
                                        }}><i aria-hidden="true" />{n}</button>
                                ))}
                            </div>
                        )}
                    </div>
                </div>

                {/*  BODY  */}
                <div className="scr-sections">
                    {!scrQuery.trim() && <ScreensConfluence universe={universe} ready={!tablesLoading} />}
                    {scrPinnedSection}
                    {scrSectionsEl}
                    {scrQuery.trim() && (
                        <div className="scr-noresult">No screens match &ldquo;{scrQuery.trim()}&rdquo;.<br />Try a setup name like breakout, pullback or tight base.</div>
                    )}
                </div>
            </div>
        </div>
    );
}

//  SECTOR ROTATION ERROR BOUNDARY 
class SectorRotationErrorBoundary extends Component {
    constructor(props) { super(props); this.state = { error: null }; }
    static getDerivedStateFromError(e) { return { error: e }; }
    componentDidCatch(e, info) { console.error("[SectorRotation]", e, info); trackError(e, { module: "Sector Rotation", componentStack: info?.componentStack }); }
    render() {
        if (this.state.error) {
            const T = this.props.T || {};
            return (
                <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", background: T.bg || "#f8fafc" }}>
                    <div style={{ textAlign: "center", maxWidth: 440, padding: 32 }}>
                        <div style={{ fontSize: 28, marginBottom: 12 }}></div>
                        <div style={{ fontSize: 13, fontWeight: 600, color: T.text || "#0f172a", marginBottom: 8 }}>Sector Rotation Error</div>
                        <div style={{ fontSize: 11, color: T.subtext || "#64748b", lineHeight: 1.6, marginBottom: 16 }}>
                            {this.state.error?.message || "An unexpected error occurred."}
                        </div>
                        <button onClick={() => this.setState({ error: null })}
                            style={{ fontSize: 12, padding: "6px 16px", borderRadius: 6, border: "1px solid #10b981", background: "#10b98115", color: "#10b981", cursor: "pointer" }}>
                            Retry
                        </button>
                    </div>
                </div>
            );
        }
        return this.props.children;
    }
}

class ModuleErrorBoundary extends Component {
    constructor(props) {
        super(props);
        this.state = { hasError: false, error: null };
    }
    static getDerivedStateFromError(error) {
        return { hasError: true, error };
    }
    componentDidCatch(error, info) {
        trackError(error, { module: this.props.moduleName || "module", componentStack: info?.componentStack });
        console.error(`[ModuleErrorBoundary:${this.props.moduleName || "module"}]`, error, info);
    }
    componentDidUpdate(prevProps) {
        if (prevProps.resetKey !== this.props.resetKey && this.state.hasError) {
            this.setState({ hasError: false, error: null });
        }
    }
    render() {
        const { hasError, error } = this.state;
        const { T, moduleName = "Module", onRecover, children } = this.props;
        if (!hasError) return children;
        return (
            <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", background: T.bg, padding: 24 }}>
                <div style={{ maxWidth: 520, width: "100%", background: T.card, border: `1px solid ${T.border}`, borderRadius: 10, padding: 24, boxShadow: `0 12px 32px ${T.shadow}` }}>
                    <div style={{ fontSize: 12, fontWeight: 600, letterSpacing: ".08em", textTransform: "uppercase", color: T.muted, marginBottom: 10 }}>
                        Module Recovery
                    </div>
                    <div style={{ fontSize: 20, fontWeight: 600, color: T.text, marginBottom: 8 }}>
                        {moduleName} failed to render
                    </div>
                    <div style={{ fontSize: 13, color: T.subtext, lineHeight: 1.65, marginBottom: 16 }}>
                        The app recovered safely instead of leaving the workspace in a broken visual state. You can switch back to a stable section now.
                    </div>
                    {error?.message && (
                        <div style={{ fontSize: 12, color: T.subtext, fontFamily: "'IBM Plex Mono', monospace", background: T.pill, border: `1px solid ${T.border}`, borderRadius: 10, padding: "10px 12px", marginBottom: 16 }}>
                            {error.message}
                        </div>
                    )}
                    <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                        <button
                            onClick={onRecover}
                            style={{ padding: "10px 14px", borderRadius: 10, border: "none", background: T.green, color: "#fff", cursor: "pointer", fontWeight: 600, fontFamily: "inherit" }}
                        >
                            Return to Dashboard
                        </button>
                    </div>
                </div>
            </div>
        );
    }
}

// Sector Rotation lives in ./SectorRotationModule (lazy-loaded).




function TechnicalAnalyticsModule({ T, subPage = "breadth", onTechnoFundaScan }) {
    const [breadthShared, setBreadthShared] = useState({ industryMap: {}, tablesLoading: true });
    const isRotation = subPage === "rotation" || subPage === "industries";
    return (
        <BreadthDataContext.Provider value={breadthShared}>
            <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0, overflow: isRotation ? "auto" : "hidden", background: T.bg }}>
                <div style={{ display: subPage === "breadth" ? "flex" : "none", flex: 1, overflow: "hidden" }}>
                    <MarketBreadthModule T={T} onDataReady={setBreadthShared} />
                </div>
                {subPage === "screens" && <ScreensModule T={T} onTechnoFundaScan={onTechnoFundaScan} />}
                {subPage === "rotation" && <SectorRotationErrorBoundary T={T}><Suspense fallback={<div style={{ flex: 1, background: T.bg }} />}><SectorRotationModule T={T} /></Suspense></SectorRotationErrorBoundary>}
                {subPage === "industries" && <SectorRotationErrorBoundary T={T}><Suspense fallback={<div style={{ flex: 1, background: T.bg }} />}><IndustryRotationModule T={T} /></Suspense></SectorRotationErrorBoundary>}
            </div>
        </BreadthDataContext.Provider>
    );
}


//  LEGAL CENTER 

//  MAIN APP 

//  BSE TICKERS AUTO-SYNC INDICATOR 
// Shows last auto-sync time from refresh_log. Alt+click forces a manual sync.

/*  TopNavItem  desktop nav item with fixed-position dropdown  */
// Tabs that require login to access (dashboard is free)
const PROTECTED_TABS = new Set([]); // All tabs are freely accessible; login only needed to persist data

/*  TopNavItem  desktop nav item with fixed-position dropdown  */
function TopNavItem({
    item,
    productTab,
    financialSubPage,
    technicalSubPage,
    page,
    setProductTab,
    setFinancialSubPage,
    setTechnicalSubPage,
    setPage,
    setTechnoFundaFilter,
    setTechnoFundaSource,
    clearTickerRoute,
    prefetchFinancialTabs,
    prefetchFiiDii,
    prefetchOwnership,
    openDropdown,
    setOpenDropdown,
    onAuthRequired,   // called when a protected tab is clicked without a session
    isAuthenticated,  // true when session or demo is active
}) {
    const wrapRef = useRef(null);
    const dropdownRef = useRef(null);
    const closeTimerRef = useRef(null);
    const [dropPos, setDropPos] = useState(null);
    const isActive = productTab === item.id;
    const isDropdownOpen = openDropdown === item.id;
    const activateTopLevelTab = () => {
        if (!isAuthenticated && PROTECTED_TABS.has(item.id)) {
            onAuthRequired?.();
            return;
        }
        clearTickerRoute?.();
        if (item.id === "learn") openLearnHome();
        setProductTab(item.id);
        if (item.id === "financial" && financialSubPage === STOCK_SUBPAGE) {
            setFinancialSubPage(item.subItems?.[0]?.id || "screener");
        }
        setOpenDropdown(null);
    };

    const clearCloseTimer = () => {
        if (closeTimerRef.current) {
            clearTimeout(closeTimerRef.current);
            closeTimerRef.current = null;
        }
    };

    const isDesktopViewport = () => typeof window !== "undefined" && window.innerWidth > 768;
    const openHoverDropdown = () => {
        if (!item.subItems || !isDesktopViewport()) return;
        clearCloseTimer();
        setOpenDropdown(item.id);
    };
    const handleMouseEnter = () => {
        openHoverDropdown();
        if (item.id === "financial") prefetchFinancialTabs?.();
        if (item.id === "learn") warmLearn();
    };
    const scheduleCloseDropdown = () => {
        if (!item.subItems || !isDesktopViewport()) return;
        clearCloseTimer();
        closeTimerRef.current = setTimeout(() => {
            setOpenDropdown(current => current === item.id ? null : current);
            closeTimerRef.current = null;
        }, 120);
    };

    useEffect(() => {
        if (openDropdown === item.id && item.subItems && wrapRef.current) {
            const rect = wrapRef.current.getBoundingClientRect();
            const viewportWidth = typeof window !== "undefined" ? window.innerWidth : 1440;
            const dropdownWidth = Math.min(360, viewportWidth - 24);
            const left = Math.min(Math.max(12, rect.left), Math.max(12, viewportWidth - dropdownWidth - 12));
            setDropPos({ top: rect.bottom + 4, left });
        } else {
            setDropPos(null);
        }
    }, [openDropdown, item.id]);

    useEffect(() => {
        if (!isDropdownOpen) return;
        const handlePointerDown = (event) => {
            const target = event.target;
            if (wrapRef.current?.contains(target)) return;
            if (dropdownRef.current?.contains(target)) return;
            setOpenDropdown(null);
        };
        const handleKeyDown = (event) => {
            if (event.key === "Escape") {
                setOpenDropdown(null);
                wrapRef.current?.querySelector(".top-nav-item")?.focus();
            }
        };
        const handleResize = () => setOpenDropdown(null);   // anchor position goes stale on resize
        window.addEventListener("mousedown", handlePointerDown);
        window.addEventListener("keydown", handleKeyDown);
        window.addEventListener("resize", handleResize);
        return () => {
            window.removeEventListener("mousedown", handlePointerDown);
            window.removeEventListener("keydown", handleKeyDown);
            window.removeEventListener("resize", handleResize);
        };
    }, [isDropdownOpen, setOpenDropdown]);

    // When opened with the keyboard, move focus into the menu
    const openedByKeyRef = useRef(false);
    useEffect(() => {
        if (dropPos && openedByKeyRef.current) {
            openedByKeyRef.current = false;
            dropdownRef.current?.querySelector('[role="menuitem"]')?.focus();
        }
    }, [dropPos]);

    useEffect(() => () => clearCloseTimer(), []);

    return (
        <div
            ref={wrapRef}
            style={{ position: "relative", display: "flex", alignItems: "stretch" }}
            onMouseEnter={handleMouseEnter}
            onMouseLeave={scheduleCloseDropdown}
        >
            <div
                className={`top-nav-item${isActive ? " active" : ""}${isDropdownOpen ? " open" : ""}`}
                role="button"
                tabIndex={item.soon ? -1 : 0}
                aria-current={isActive ? "page" : undefined}
                aria-haspopup={item.subItems ? "menu" : undefined}
                aria-expanded={item.subItems ? isDropdownOpen : undefined}
                aria-disabled={item.soon ? true : undefined}
                onClick={() => {
                    if (item.soon) return;
                    activateTopLevelTab();
                }}
                onKeyDown={(event) => {
                    if (item.soon) return;
                    if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        activateTopLevelTab();
                    } else if (event.key === "ArrowDown" && item.subItems) {
                        event.preventDefault();
                        clearCloseTimer();
                        openedByKeyRef.current = true;
                        if (item.id === "financial") prefetchFinancialTabs?.();
                        setOpenDropdown(item.id);
                    }
                }}
                style={item.soon ? { opacity: 0.38, cursor: "default" } : {}}
            >
                <span className="top-nav-item-icon">{item.icon}</span>
                {item.label}
                {item.soon && <span className="top-nav-item-badge">SOON</span>}
                {item.subItems && (
                    <span
                        className={`top-nav-item-caret${isDropdownOpen ? " open" : ""}`}
                        onClick={(event) => {
                            event.stopPropagation();
                            clearTickerRoute?.();
                            setProductTab(item.id);
                            if (item.id === "financial") prefetchFinancialTabs?.();
                            setOpenDropdown(isDropdownOpen ? null : item.id);
                        }}
                    >
                        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                            <polyline points="6 9 12 15 18 9" />
                        </svg>
                    </span>
                )}
            </div>

            {item.subItems && openDropdown === item.id && dropPos && createPortal(
                <div
                    ref={dropdownRef}
                    className="top-nav-dropdown"
                    role="menu"
                    aria-label={item.label}
                    style={{ top: dropPos.top, left: dropPos.left }}
                    onMouseEnter={clearCloseTimer}
                    onMouseLeave={scheduleCloseDropdown}
                    onKeyDown={handleNavMenuKeys}
                >
                    <div className="top-nav-dropdown-header">
                        <div>
                            <div className="top-nav-dropdown-eyebrow">{item.section}</div>
                            <div className="top-nav-dropdown-title">{item.label}</div>
                        </div>
                    </div>
                    {item.subItems.map(sub => {
                        const subActive =
                            item.id === "financial" ? financialSubPage === sub.id
                                : item.id === "technical" ? technicalSubPage === sub.id
                                    : page === sub.id;

                        return (
                            <div
                                key={sub.id}
                                className={`top-nav-dropdown-item${subActive ? " active" : ""}`}
                                role="menuitem"
                                tabIndex={0}
                                aria-current={subActive ? "page" : undefined}
                                onKeyDown={(event) => {
                                    if (event.key === "Enter" || event.key === " ") {
                                        event.preventDefault();
                                        event.currentTarget.click();
                                    }
                                }}
                                onMouseEnter={() => {
                                    if (item.id !== "financial") return;
                                    if (sub.id === "fiidii") prefetchFiiDii?.();
                                    if (sub.id === "ownership") prefetchOwnership?.();
                                }}
                                onClick={() => {
                                    clearTickerRoute?.();
                                    setProductTab(item.id);
                                    if (item.id === "financial") {
                                        setFinancialSubPage(sub.id);
                                        if (sub.id === "fiidii") prefetchFiiDii?.();
                                        if (sub.id === "ownership") prefetchOwnership?.();
                                        if (sub.id !== "screener") {
                                            setTechnoFundaFilter(null);
                                            setTechnoFundaSource(null);
                                        }
                                    } else if (item.id === "technical") {
                                        setTechnicalSubPage(sub.id);
                                        if (sub.id === "rotation") warmSectorRotation(); if (sub.id === "industries") warmIndustryRotation();
                                    } else {
                                        setPage(sub.id);
                                    }
                                    setOpenDropdown(null);   //  CRITICAL: close dropdown
                                }}
                            >
                                <span className="top-nav-dropdown-dot" />
                                <div className="top-nav-dropdown-copy">
                                    <span className="top-nav-dropdown-label">{sub.label}</span>
                                    {sub.description && <span className="top-nav-dropdown-desc">{sub.description}</span>}
                                </div>
                                <svg className="top-nav-dropdown-arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <path d="M9 6l6 6-6 6" />
                                </svg>
                            </div>
                        );
                    })}
                </div>,
                document.body
            )}
        </div>
    );
}
/*  Priority+ primary tabs
    Measures the room the centre row has left after reserving a minimum search width,
    then picks the richest layout that fits:
      1. "full"    - icons + labels + section dividers
      2. "compact" - tighter padding / type, still every tab
      3. "compact" + overflow - as many tabs as fit, the rest go into a "More" menu
    Nothing is ever clipped or scrolled out of reach, at any width, zoom level or font.  */
const NAV_MIN_SEARCH_WIDTH = 220;
const NAV_MORE_ID = "__more__";

// Pure layout decision (kept separate from the DOM so it is easy to reason about / test).
function computeNavFit({ available, fullWidth, compactWidths, compactGap, moreWidth }) {
    const n = compactWidths.length;
    if (fullWidth > 0 && fullWidth <= available) return { mode: "full", visible: n };
    const total = compactWidths.reduce((sum, w) => sum + w, 0) + compactGap * Math.max(0, n - 1);
    if (total <= available) return { mode: "compact", visible: n };
    let used = 0;
    let count = 0;
    for (let i = 0; i < n; i++) {
        const next = used + (count > 0 ? compactGap : 0) + compactWidths[i];
        if (next + compactGap + moreWidth <= available) { used = next; count++; } else break;
    }
    return { mode: "compact", visible: count };
}

// Up / Down arrow roving focus inside a nav menu
function handleNavMenuKeys(event) {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const entries = Array.from(event.currentTarget.querySelectorAll('[role="menuitem"]'));
    if (!entries.length) return;
    event.preventDefault();
    const idx = entries.indexOf(document.activeElement);
    const next = event.key === "ArrowDown" ? (idx + 1) % entries.length : (idx - 1 + entries.length) % entries.length;
    entries[next].focus();
}

const NAV_CHEVRON = (size = 10) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
        <polyline points="6 9 12 15 18 9" />
    </svg>
);
const NAV_MORE_ICON = (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" stroke="none">
        <circle cx="5" cy="12" r="1.9" /><circle cx="12" cy="12" r="1.9" /><circle cx="19" cy="12" r="1.9" />
    </svg>
);

// Invisible twin of a tab, used only to read its natural width
function TopNavGhost({ item, indexed }) {
    return (
        <div className="top-nav-item" {...(indexed ? { "data-nav-i": "" } : {})}>
            <span className="top-nav-item-icon">{item.icon}</span>
            {item.label}
            {item.soon && <span className="top-nav-item-badge">SOON</span>}
            {item.subItems && <span className="top-nav-item-caret">{NAV_CHEVRON()}</span>}
        </div>
    );
}

/*  TopNavMore  overflow menu holding the tabs that do not fit  */
function TopNavMore({ items, active, shared }) {
    const {
        productTab, financialSubPage, technicalSubPage, page,
        setProductTab, setFinancialSubPage, setTechnicalSubPage, setPage,
        setTechnoFundaFilter, setTechnoFundaSource, clearTickerRoute,
        prefetchFinancialTabs, prefetchFiiDii, prefetchOwnership,
        openDropdown, setOpenDropdown, onAuthRequired, isAuthenticated,
    } = shared;
    const btnRef = useRef(null);
    const menuRef = useRef(null);
    const openedByKeyRef = useRef(false);
    const [pos, setPos] = useState(null);
    const [expanded, setExpanded] = useState(null);
    const open = openDropdown === NAV_MORE_ID;

    const close = useCallback(() => setOpenDropdown(null), [setOpenDropdown]);

    // Position under the button, right-aligned, always inside the viewport
    useLayoutEffect(() => {
        if (!open || !btnRef.current) { setPos(null); return; }
        const rect = btnRef.current.getBoundingClientRect();
        const vw = window.innerWidth;
        const width = Math.min(340, vw - 24);
        const left = Math.min(Math.max(12, rect.right - width), Math.max(12, vw - width - 12));
        setPos({ top: rect.bottom + 4, left });
        const current = items.find(i => i.id === productTab && i.subItems);
        setExpanded(current ? current.id : null);
    }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => {
        if (pos && openedByKeyRef.current) {
            openedByKeyRef.current = false;
            menuRef.current?.querySelector('[role="menuitem"]')?.focus();
        }
    }, [pos]);

    useEffect(() => {
        if (!open) return;
        const onPointerDown = (event) => {
            const target = event.target;
            if (btnRef.current?.contains(target) || menuRef.current?.contains(target)) return;
            close();
        };
        const onKeyDown = (event) => {
            if (event.key === "Escape") { close(); btnRef.current?.focus(); }
        };
        window.addEventListener("mousedown", onPointerDown);
        window.addEventListener("keydown", onKeyDown);
        window.addEventListener("resize", close);
        return () => {
            window.removeEventListener("mousedown", onPointerDown);
            window.removeEventListener("keydown", onKeyDown);
            window.removeEventListener("resize", close);
        };
    }, [open, close]);

    const goItem = (item) => {
        if (!isAuthenticated && PROTECTED_TABS.has(item.id)) { onAuthRequired?.(); return false; }
        clearTickerRoute?.();
        if (item.id === "learn") openLearnHome();
        setProductTab(item.id);
        if (item.id === "financial") {
            prefetchFinancialTabs?.();
            if (financialSubPage === STOCK_SUBPAGE) setFinancialSubPage(item.subItems?.[0]?.id || "screener");
        }
        return true;
    };
    const goSub = (item, sub) => {
        clearTickerRoute?.();
        setProductTab(item.id);
        if (item.id === "financial") {
            setFinancialSubPage(sub.id);
            if (sub.id === "fiidii") prefetchFiiDii?.();
            if (sub.id === "ownership") prefetchOwnership?.();
            if (sub.id !== "screener") { setTechnoFundaFilter(null); setTechnoFundaSource(null); }
        } else if (item.id === "technical") {
            setTechnicalSubPage(sub.id);
            if (sub.id === "rotation") warmSectorRotation(); if (sub.id === "industries") warmIndustryRotation();
        } else {
            setPage(sub.id);
        }
        close();
    };
    const keyActivate = (event) => {
        if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            event.currentTarget.click();
        }
    };

    return (
        <>
            <button
                type="button"
                ref={btnRef}
                className={`top-nav-item top-nav-more${active ? " active" : ""}${open ? " open" : ""}`}
                aria-haspopup="menu"
                aria-expanded={open}
                aria-label="More navigation"
                onClick={() => setOpenDropdown(open ? null : NAV_MORE_ID)}
                onKeyDown={(event) => {
                    if (event.key === "ArrowDown") {
                        event.preventDefault();
                        openedByKeyRef.current = true;
                        setOpenDropdown(NAV_MORE_ID);
                    }
                }}
            >
                <span className="top-nav-item-icon">{NAV_MORE_ICON}</span>
                More
                <span className={`top-nav-item-caret${open ? " open" : ""}`}>{NAV_CHEVRON()}</span>
            </button>
            {open && pos && createPortal(
                <div
                    ref={menuRef}
                    className="top-nav-dropdown"
                    role="menu"
                    aria-label="More navigation"
                    style={{ top: pos.top, left: pos.left, minWidth: 0, width: `min(340px, calc(100vw - 24px))` }}
                    onKeyDown={handleNavMenuKeys}
                >
                    <div className="top-nav-dropdown-header">
                        <div>
                            <div className="top-nav-dropdown-eyebrow">Navigate</div>
                            <div className="top-nav-dropdown-title">More</div>
                        </div>
                    </div>
                    {items.map(item => {
                        const isActive = productTab === item.id;
                        const hasSub = !!item.subItems;
                        const isExpanded = expanded === item.id;
                        return (
                            <Fragment key={item.id}>
                                <div
                                    className={`top-nav-more-row${isActive ? " active" : ""}`}
                                    role="menuitem"
                                    tabIndex={0}
                                    aria-current={isActive ? "page" : undefined}
                                    aria-expanded={hasSub ? isExpanded : undefined}
                                    onKeyDown={keyActivate}
                                    onMouseEnter={item.id === "learn" ? warmLearn : undefined}
                                    onClick={() => {
                                        if (item.soon) return;
                                        if (!goItem(item)) { close(); return; }
                                        if (hasSub) setExpanded(isExpanded ? null : item.id);
                                        else close();
                                    }}
                                    style={item.soon ? { opacity: 0.4, cursor: "default" } : undefined}
                                >
                                    <span className="top-nav-more-row-icon">{item.icon}</span>
                                    <span className="top-nav-more-row-label">{item.label}</span>
                                    {item.soon && <span className="top-nav-item-badge">SOON</span>}
                                    {hasSub && <span className={`top-nav-more-row-chevron${isExpanded ? " open" : ""}`}>{NAV_CHEVRON(12)}</span>}
                                </div>
                                {hasSub && isExpanded && item.subItems.map(sub => {
                                    const subActive = isActive && (
                                        item.id === "financial" ? financialSubPage === sub.id
                                            : item.id === "technical" ? technicalSubPage === sub.id
                                                : page === sub.id
                                    );
                                    return (
                                        <div
                                            key={sub.id}
                                            className={`top-nav-more-sub${subActive ? " active" : ""}`}
                                            role="menuitem"
                                            tabIndex={0}
                                            aria-current={subActive ? "page" : undefined}
                                            onKeyDown={keyActivate}
                                            onMouseEnter={() => {
                                                if (item.id !== "financial") return;
                                                if (sub.id === "fiidii") prefetchFiiDii?.();
                                                if (sub.id === "ownership") prefetchOwnership?.();
                                            }}
                                            onClick={() => goSub(item, sub)}
                                        >
                                            {sub.label}
                                        </div>
                                    );
                                })}
                            </Fragment>
                        );
                    })}
                </div>,
                document.body
            )}
        </>
    );
}

/*  TopNavTabs  the responsive tab strip  */
function TopNavTabs({ sections, ...shared }) {
    const flat = sections.flatMap(s => s.items);
    const itemsKey = flat.map(i => `${i.id}:${i.label}`).join("|");
    const rootRef = useRef(null);
    const measureRef = useRef(null);
    const [layout, setLayout] = useState({ mode: "full", visible: flat.length });

    const recompute = useCallback(() => {
        const root = rootRef.current;
        const ghost = measureRef.current;
        const center = root?.parentElement;                  // .top-nav-center
        if (!root || !ghost || !center) return;
        const fullRow = ghost.querySelector('[data-nav-row="full"]');
        const compactRow = ghost.querySelector('[data-nav-row="compact"]');
        const moreEl = ghost.querySelector("[data-nav-more]");
        if (!fullRow || !compactRow || !moreEl) return;
        const fullWidth = Math.ceil(fullRow.getBoundingClientRect().width);
        if (!fullWidth) return;                              // hidden (phone layout uses the drawer)
        const centerGap = parseFloat(getComputedStyle(center).columnGap) || 0;
        // 2px safety margin absorbs sub-pixel rounding across browsers / zoom levels
        const available = Math.floor(center.clientWidth - NAV_MIN_SEARCH_WIDTH - centerGap) - 2;
        const compactWidths = Array.from(compactRow.querySelectorAll("[data-nav-i]"))
            .map(el => Math.ceil(el.getBoundingClientRect().width));
        const compactGap = parseFloat(getComputedStyle(compactRow).columnGap) || 0;
        const moreWidth = Math.ceil(moreEl.getBoundingClientRect().width);
        const next = computeNavFit({ available, fullWidth, compactWidths, compactGap, moreWidth });
        setLayout(prev => (prev.mode === next.mode && prev.visible === next.visible ? prev : next));
    }, []);

    // Measure before paint so there is never a frame with clipped tabs
    useLayoutEffect(() => { recompute(); }, [recompute, itemsKey]);

    useEffect(() => {
        const center = rootRef.current?.parentElement;
        let raf = 0;
        const schedule = () => {
            cancelAnimationFrame(raf);
            raf = requestAnimationFrame(recompute);
        };
        let observer = null;
        if (typeof ResizeObserver !== "undefined" && center) {
            observer = new ResizeObserver(schedule);
            observer.observe(center);                        // also fires when actions area changes width
        }
        window.addEventListener("resize", schedule);
        window.addEventListener("orientationchange", schedule);
        // Web fonts change text widths once they finish loading
        if (document.fonts?.ready) document.fonts.ready.then(schedule).catch(() => { });
        return () => {
            cancelAnimationFrame(raf);
            observer?.disconnect();
            window.removeEventListener("resize", schedule);
            window.removeEventListener("orientationchange", schedule);
        };
    }, [recompute]);

    const compact = layout.mode === "compact";
    const overflowItems = flat.slice(layout.visible);
    const moreActive = overflowItems.some(i => i.id === shared.productTab);
    const renderItem = (item) => <TopNavItem key={item.id} item={item} {...shared} />;

    return (
        <div className="top-nav-items" ref={rootRef}>
            <div className={`top-nav-tabs-row${compact ? " is-compact" : ""}`}>
                {compact
                    ? flat.slice(0, layout.visible).map(renderItem)
                    : sections.map((section, si) => (
                        <Fragment key={section.label}>
                            {si > 0 && <span className="top-nav-sep" aria-hidden="true" />}
                            {section.items.map(renderItem)}
                        </Fragment>
                    ))}
                {overflowItems.length > 0 && (
                    <TopNavMore items={overflowItems} active={moreActive} shared={shared} />
                )}
            </div>

            {/* Off-screen twins: natural widths for each layout */}
            <div className="top-nav-measure" ref={measureRef} aria-hidden="true">
                <div className="top-nav-tabs-row" data-nav-row="full">
                    {sections.map((section, si) => (
                        <Fragment key={section.label}>
                            {si > 0 && <span className="top-nav-sep" />}
                            {section.items.map(item => <TopNavGhost key={item.id} item={item} />)}
                        </Fragment>
                    ))}
                </div>
                <div className="top-nav-tabs-row is-compact" data-nav-row="compact">
                    {flat.map(item => <TopNavGhost key={item.id} item={item} indexed />)}
                </div>
                <div className="top-nav-tabs-row is-compact">
                    <div className="top-nav-item" data-nav-more>
                        <span className="top-nav-item-icon">{NAV_MORE_ICON}</span>
                        More
                        <span className="top-nav-item-caret">{NAV_CHEVRON()}</span>
                    </div>
                </div>
            </div>
        </div>
    );
}

/*  TopNavProfilePopup  fixed-position profile popup  */
function TopNavProfilePopup({ emailDisplay, isDemo, isLight, toggleTheme, handleLogout, setShowProfileMenu, onDeleteAccount }) {
    return createPortal(
        <div className="top-nav-profile-popup" style={{ top: 60, right: 16, left: "auto" }}>
            <div className="top-nav-profile-popup-header">
                <div className="top-nav-profile-popup-avatar">{emailDisplay[0].toUpperCase()}</div>
                <div style={{ minWidth: 0 }}>
                    <div className="top-nav-profile-popup-email">{emailDisplay}</div>
                    {/*    <span className="top-nav-profile-popup-badge">{isDemo ? "Demo" : "Trader"}</span>*/}
                </div>
            </div>
            <div className="top-nav-popup-item" onClick={() => { toggleTheme(); setShowProfileMenu(false); }}>
                <span className="item-icon">T</span>
                {isLight ? "Switch to Dark" : "Switch to Light"}
            </div>
            <div className="top-nav-popup-divider" />
            {!isDemo && (
                <div className="top-nav-popup-item" onClick={() => { onDeleteAccount(); setShowProfileMenu(false); }}>
                    <span className="item-icon">
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /><path d="M10 11v6M14 11v6" /></svg>
                    </span>
                    Delete Account
                </div>
            )}
            <div className="top-nav-popup-item danger" onClick={() => { handleLogout(); setShowProfileMenu(false); }}>
                <span className="item-icon">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><polyline points="16 17 21 12 16 7" /><line x1="21" y1="12" x2="9" y2="12" /></svg>
                </span>
                Sign Out
            </div>
        </div>,
        document.body
    );
}

// ===== LOGIN GATE =====
// Full-area overlay shown inside a protected tab when the user is not authenticated.

// ===== LOGIN MODAL =====
// A self-contained modal that reuses the same auth logic as AuthScreen but
// opens as an overlay on top of the dashboard (no full-screen auth page).
function LoginModal({ onClose, onLogin, theme }) {
    const T = THEMES[theme];
    const [mode, setMode] = useState("login");
    const [step, setStep] = useState("options"); // "options" | "email"
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [err, setErr] = useState("");
    const [loading, setLoading] = useState(false);

    const isLight = theme !== "dark";
    const R = isLight ? {
        bg: "#ffffff",
        text: "#0a0f1e",
        sub: "#64748b",
        border: "#e2e8f0",
        borderFocus: "#2563eb",
        inputBg: "#ffffff",
        placeholder: "#94a3b8",
        btnPrimary: "#1e3a63",
        btnPrimaryShadow: "0 4px 16px rgba(37,99,235,0.30)",
        btnGoogle: "#ffffff",
        btnGoogleBorder: "#e2e8f0",
        dividerColor: "#e2e8f0",
        errorBg: "rgba(244,63,94,0.06)",
        errorBorder: "rgba(244,63,94,0.25)",
        errorText: "#e11d48",
        linkColor: "#1e3a63",
        logoText: "#0a0f1e",
        overlayBg: "rgba(0,0,0,0.45)",
    } : {
        bg: "#0d1117",
        text: "#f1f5f9",
        sub: "#64748b",
        border: "rgba(255,255,255,0.10)",
        borderFocus: "#2563eb",
        inputBg: "rgba(255,255,255,0.05)",
        placeholder: "#334155",
        btnPrimary: "#2563eb",
        btnPrimaryShadow: "0 4px 16px rgba(37,99,235,0.35)",
        btnGoogle: "rgba(255,255,255,0.05)",
        btnGoogleBorder: "rgba(255,255,255,0.10)",
        dividerColor: "rgba(255,255,255,0.07)",
        errorBg: "rgba(251,113,133,0.08)",
        errorBorder: "rgba(251,113,133,0.25)",
        errorText: "#fda4af",
        linkColor: "#60a5fa",
        logoText: "#f1f5f9",
        overlayBg: "rgba(0,0,0,0.65)",
    };

    const handle = async () => {
        const trimmedEmail = email.trim();
        if (!trimmedEmail || !password) {
            setErr("Please enter your email and password.");
            return;
        }
        setLoading(true); setErr("");
        try {
            const res = mode === "login"
                ? await supabase.auth.signIn(trimmedEmail, password)
                : await supabase.auth.signUp(trimmedEmail, password);
            // FIXED
            if (res.access_token && res.user?.id) {
                onLogin(res); // Login success
            } else if (mode === "signup" && (res.id || res.user?.id)) {
                // Signup success — email confirmation required
                setErr("✅ Account created! Please check your email and click the confirmation link, then log in.");
            } else {
                setErr(res.error_description || res.msg || "Authentication failed.");
            }
        } catch (e) { setErr(e.message || "Failed. Please try again."); }
        setLoading(false);
    };

    // Close on backdrop click
    const handleBackdrop = (e) => { if (e.target === e.currentTarget) onClose(); };

    // Close on Escape
    useEffect(() => {
        const onKey = (e) => { if (e.key === "Escape") onClose(); };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [onClose]);

    return createPortal(
        <div
            onClick={handleBackdrop}
            style={{
                position: "fixed", inset: 0, zIndex: 10000,
                background: R.overlayBg,
                backdropFilter: "blur(4px)",
                display: "flex", alignItems: "center", justifyContent: "center",
                padding: 20,
                animation: "auth-fadeIn .18s ease",
            }}
        >
            <style>{`
                @keyframes auth-fadeIn { from{opacity:0} to{opacity:1} }
                @keyframes loginModal-slideUp { from{opacity:0;transform:translateY(24px)} to{opacity:1;transform:none} }
                .lm-input {
                    width:100%; padding:11px 14px;
                    background:${R.inputBg};
                    border:1.5px solid ${R.border};
                    border-radius:6px;
                    color:${R.text}; font-size:15px;
                    font-family:inherit;
                    outline:none;
                    transition:border-color .15s, box-shadow .15s;
                    box-sizing:border-box;
                }
                .lm-input:focus { border-color:${R.borderFocus}; box-shadow:0 0 0 3px rgba(37,99,235,0.14); }
                .lm-input::placeholder { color:${R.placeholder}; }
                .lm-btn-google {
                    width:100%; display:flex; align-items:center; justify-content:center; gap:10px;
                    padding:12px 16px;
                    background:${R.btnGoogle};
                    border:1.5px solid ${R.btnGoogleBorder};
                    border-radius:10px;
                    color:${R.text}; font-size:13px; font-weight:500;
                    font-family:inherit; cursor:pointer;
                    transition:border-color .15s, background .15s, transform .1s;
                }
                .lm-btn-google:hover { border-color:${R.borderFocus}; }
                .lm-btn-google:active { transform:scale(.98); }
                .lm-btn-primary {
                    width:100%; padding:13px 16px;
                    background:${R.btnPrimary};
                    border:none; border-radius:10px;
                    color:#fff; font-size:15px; font-weight:600;
                    font-family:inherit; cursor:pointer;
                    transition:opacity .15s, transform .1s;
                    box-shadow:${R.btnPrimaryShadow};
                }
                .lm-btn-primary:hover { opacity:.9; }
                .lm-btn-primary:active { transform:scale(.98); }
                .lm-btn-primary:disabled { opacity:.5; cursor:not-allowed; transform:none; }
                .lm-link { background:none; border:none; color:${R.linkColor}; font-size:13px; font-weight:500; font-family:inherit; cursor:pointer; }
                .lm-link:hover { opacity:.75; }
                .lm-back { display:flex; align-items:center; gap:5px; background:none; border:none; color:${R.sub}; font-size:12px; font-family:inherit; cursor:pointer; margin-bottom:16px; padding:0; }
                .lm-back:hover { color:${R.text}; }
                .lm-close { position:absolute; top:14px; right:14px; background:none; border:none; color:${R.sub}; cursor:pointer; display:flex; align-items:center; padding:6px; border-radius:6px; transition:background .12s; }
                .lm-close:hover { background:${isLight ? "#f1f5f9" : "rgba(255,255,255,0.07)"}; color:${R.text}; }
            `}</style>

            <div
                style={{
                    background: R.bg,
                    border: `1px solid ${R.border}`,
                    borderRadius: 10,
                    padding: "36px 32px 32px",
                    width: "100%",
                    maxWidth: 400,
                    position: "relative",
                    boxShadow: "0 24px 80px rgba(0,0,0,0.35), 0 0 0 1px rgba(37,99,235,0.08)",
                    animation: "loginModal-slideUp .22s cubic-bezier(.16,1,.3,1)",
                    boxSizing: "border-box",
                }}
            >
                {/* Close button */}
                <button className="lm-close" onClick={onClose} aria-label="Close">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                        <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
                    </svg>
                </button>

                {/* Logo */}
                <div style={{ display: "flex", alignItems: "center", gap: 11, marginBottom: 24 }}>
                    <div style={{
                        width: 38, height: 38, borderRadius: 6,
                        overflow: "hidden",
                        display: "flex", alignItems: "center", justifyContent: "center",
                        flexShrink: 0,
                    }}>
                        <img src={BRAND_LOGO_SRC} alt="" aria-hidden="true" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
                    </div>
                    <span style={{ fontFamily: "'IBM Plex Sans',sans-serif", fontSize: 16, letterSpacing: ".16em", textTransform: "uppercase", lineHeight: 1 }}>
                        <span style={{ fontWeight: 500, color: isLight ? "#1E3A5F" : "#C9D1D9" }}>TRADE</span><span style={{ fontWeight: 600, color: "#22C55E" }}>EDGE</span>
                    </span>
                </div>

                {/* Heading */}
                <h2 style={{ fontSize: 20, fontWeight: 600, color: R.text, letterSpacing: "-.03em", marginBottom: 4 }}>
                    {mode === "login" ? "Welcome back" : "Create account"}
                </h2>
                <p style={{ fontSize: 13, color: R.sub, marginBottom: 24, lineHeight: 1.5 }}>
                    {mode === "login" ? "Sign in to your trading dashboard." : "Join thousands of traders on TradeEdge."}
                </p>

                {/* Error */}
                {err && (
                    <div style={{ background: R.errorBg, border: `1px solid ${R.errorBorder}`, borderRadius: 6, padding: "10px 14px", fontSize: 13, color: R.errorText, marginBottom: 16 }}>
                        {err}
                    </div>
                )}

                {step === "options" ? (
                    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                        <button className="lm-btn-google" onClick={() => supabase.auth.signInWithGoogle()}>
                            <svg width="17" height="17" viewBox="0 0 48 48">
                                <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                                <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                                <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                                <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                            </svg>
                            Continue with Google
                        </button>
                        <button className="lm-btn-google" onClick={() => setStep("email")}>
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <rect x="2" y="4" width="20" height="16" rx="2" />
                                <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
                            </svg>
                            Continue with Email
                        </button>
                        <p style={{ textAlign: "center", fontSize: 12, color: R.sub, marginTop: 6 }}>
                            {mode === "login" ? "Don't have an account? " : "Already have an account? "}
                            <button className="lm-link" onClick={() => { setMode(m => m === "login" ? "signup" : "login"); setErr(""); }}>
                                {mode === "login" ? "Sign up free" : "Log in"}
                            </button>
                        </p>
                    </div>
                ) : (
                    <div style={{ display: "flex", flexDirection: "column", gap: 0, animation: "loginModal-slideUp .2s cubic-bezier(.16,1,.3,1)" }}>
                        <button className="lm-back" onClick={() => { setStep("options"); setErr(""); }}>
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="15 18 9 12 15 6" /></svg>
                            Back
                        </button>
                        <div style={{ marginBottom: 14 }}>
                            <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: R.sub, marginBottom: 6, textTransform: "uppercase", letterSpacing: ".07em" }}>Email address</label>
                            <input className="lm-input" type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="you@example.com" autoFocus />
                        </div>
                        <div style={{ marginBottom: 8 }}>
                            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 6 }}>
                                <label style={{ fontSize: 11, fontWeight: 600, color: R.sub, textTransform: "uppercase", letterSpacing: ".07em" }}>Password</label>
                                {mode === "login" && <button className="lm-link" style={{ fontSize: 12 }} onClick={e => e.preventDefault()}>Forgot password?</button>}
                            </div>
                            <input className="lm-input" type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder="••••••••" onKeyDown={e => e.key === "Enter" && handle()} />
                        </div>
                        <div style={{ height: 16 }} />
                        <button className="lm-btn-primary" onClick={handle} disabled={loading || !email.trim() || !password}>
                            {loading ? (
                                <span style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8 }}>
                                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round" style={{ animation: "auth-spin .7s linear infinite" }}><path d="M12 2a10 10 0 1 0 10 10" /></svg>
                                    Please wait...
                                </span>
                            ) : (mode === "login" ? "Log In" : "Create Account")}
                        </button>
                        <p style={{ textAlign: "center", fontSize: 12, color: R.sub, marginTop: 14 }}>
                            {mode === "login" ? "Don't have an account? " : "Already have an account? "}
                            <button className="lm-link" onClick={() => { setMode(m => m === "login" ? "signup" : "login"); setErr(""); }}>
                                {mode === "login" ? "Sign up free" : "Log in"}
                            </button>
                        </p>
                    </div>
                )}

                {/* Legal note */}
                <p style={{ fontSize: 11, color: R.sub, textAlign: "center", marginTop: 24, lineHeight: 1.65, opacity: .8 }}>
                    By continuing you agree to our Terms &amp; Privacy Policy.
                    <br /><span style={{ opacity: .7 }}>Not SEBI-registered.</span>
                </p>
            </div>
        </div>,
        document.body
    );
}

// ===== CONTACT FORM COMPONENT =====

// ===== LEGAL PAGE COMPONENT =====
const LEGAL_LAST_UPDATED = "May 22, 2025";

function LegalIcon({ name, size = 20, style }) {
    const c = { width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round", style };
    switch (name) {
        case "shield-check":
            return <svg {...c}><path d="M12 3l7 3v6c0 4.5-3 8-7 9-4-1-7-4.5-7-9V6l7-3z" /><path d="M9 12l2 2 4-4" /></svg>;
        case "lock":
            return <svg {...c}><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>;
        case "file":
            return <svg {...c}><path d="M7 3h7l5 5v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" /><path d="M14 3v5h5" /></svg>;
        case "info":
            return <svg {...c}><circle cx="12" cy="12" r="9" /><line x1="12" y1="11" x2="12" y2="16" /><circle cx="12" cy="8" r="0.6" fill="currentColor" stroke="none" /></svg>;
        case "trending-up":
            return <svg {...c}><polyline points="4 15 10 9 14 13 20 6" /><polyline points="14 6 20 6 20 12" /></svg>;
        case "alert-triangle":
            return <svg {...c}><path d="M12 4 L21 20 L3 20 Z" /><line x1="12" y1="10" x2="12" y2="15" /><circle cx="12" cy="17.5" r="0.6" fill="currentColor" stroke="none" /></svg>;
        case "user":
            return <svg {...c}><circle cx="12" cy="8" r="3.5" /><path d="M5 20c0-3.5 3-6 7-6s7 2.5 7 6" /></svg>;
        case "user-plus":
            return <svg {...c}><circle cx="10" cy="8" r="3.5" /><path d="M3 20c0-3.5 3-6 7-6s7 2.5 7 6" /><line x1="18" y1="8" x2="18" y2="14" /><line x1="15" y1="11" x2="21" y2="11" /></svg>;
        case "database":
            return <svg {...c}><ellipse cx="12" cy="6" rx="7" ry="3" /><path d="M5 6v6c0 1.66 3.13 3 7 3s7-1.34 7-3V6" /><path d="M5 12v6c0 1.66 3.13 3 7 3s7-1.34 7-3v-6" /></svg>;
        case "check-circle":
            return <svg {...c}><circle cx="12" cy="12" r="9" /><path d="M8 12l3 3 5-6" /></svg>;
        case "link":
            return <svg {...c}><path d="M9 15l6-6" /><path d="M13 5l1-1a4 4 0 0 1 6 6l-1 1" /><path d="M11 19l-1 1a4 4 0 0 1-6-6l1-1" /></svg>;
        case "scale":
            return <svg {...c}><line x1="12" y1="3" x2="12" y2="21" /><line x1="6" y1="7" x2="18" y2="7" /><path d="M6 7l-3 6a3 3 0 0 0 6 0z" /><path d="M18 7l-3 6a3 3 0 0 0 6 0z" /></svg>;
        case "headset":
            return <svg {...c}><path d="M4 13v-1a8 8 0 0 1 16 0v1" /><rect x="3" y="13" width="4" height="6" rx="1.5" /><rect x="17" y="13" width="4" height="6" rx="1.5" /><path d="M19 19v1a2 2 0 0 1-2 2h-3" /></svg>;
        case "mail":
            return <svg {...c}><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 7l9 6 9-6" /></svg>;
        case "globe":
            return <svg {...c}><circle cx="12" cy="12" r="9" /><line x1="3" y1="12" x2="21" y2="12" /><path d="M12 3c2.5 2.5 4 5.5 4 9s-1.5 6.5-4 9c-2.5-2.5-4-5.5-4-9s1.5-6.5 4-9z" /></svg>;
        case "calendar":
            return <svg {...c}><rect x="3" y="5" width="18" height="16" rx="2" /><line x1="3" y1="10" x2="21" y2="10" /><line x1="8" y1="3" x2="8" y2="7" /><line x1="16" y1="3" x2="16" y2="7" /></svg>;
        case "bar-chart":
            return <svg {...c}><line x1="5" y1="20" x2="5" y2="11" /><line x1="12" y1="20" x2="12" y2="5" /><line x1="19" y1="20" x2="19" y2="14" /></svg>;
        case "search":
            return <svg {...c}><circle cx="11" cy="11" r="6.5" /><line x1="16" y1="16" x2="20.5" y2="20.5" /></svg>;
        case "book":
            return <svg {...c}><path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z" /><path d="M4 19V5" /><line x1="9" y1="8" x2="15" y2="8" /></svg>;
        case "users":
            return <svg {...c}><circle cx="9" cy="8" r="3.2" /><path d="M2.5 20c0-3.3 2.9-5.5 6.5-5.5s6.5 2.2 6.5 5.5" /><circle cx="17" cy="9" r="2.5" /><path d="M17 14.2c2.6.2 4.5 1.9 4.5 4.3" /></svg>;
        case "star":
            return <svg {...c}><path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9 6.8 19.7l1-5.9L3.5 9.7l5.9-.8z" /></svg>;
        case "layers":
            return <svg {...c}><path d="M12 3l9 4.5-9 4.5-9-4.5z" /><path d="M3 12l9 4.5 9-4.5" /><path d="M3 16.5L12 21l9-4.5" /></svg>;
        case "briefcase":
            return <svg {...c}><rect x="3" y="7" width="18" height="13" rx="2" /><path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" /><path d="M3 13h18" /></svg>;
        case "megaphone":
            return <svg {...c}><path d="M4 10v4l9 4V6z" /><path d="M13 8.5c2.5 0 4.5 1.5 4.5 3.5s-2 3.5-4.5 3.5" /><path d="M6.5 14.5L8 20h2.5l-1-4.5" /></svg>;
        case "compass":
            return <svg {...c}><circle cx="12" cy="12" r="9" /><path d="M15.5 8.5l-2 5-5 2 2-5z" /></svg>;
        default:
            return null;
    }
}

const LEGAL_COLUMNS = [
    {
        id: "disclaimer",
        icon: "shield-check",
        title: "Disclaimer",
        intro: "TradeEdge is an analytics platform providing financial market data, insights, and tools for informational purposes only.",
        items: [
            { icon: "info", title: "No Investment Advice", body: "Nothing on TradeEdge constitutes investment, trading, or financial advice." },
            { icon: "trending-up", title: "Data Accuracy", body: "We strive for accuracy but do not guarantee completeness or real-time accuracy of data." },
            { icon: "alert-triangle", title: "Risk Warning", body: "All trading and investment activities involve risk. You are solely responsible for your decisions." },
            { icon: "user", title: "Independent Decision", body: "Use of this platform is at your own risk. Please consult a SEBI-registered advisor before making any investment." },
        ],
        highlight: { icon: "info", body: "Past performance is not indicative of future results. Invest wisely and manage risk responsibly." },
    },
    {
        id: "privacy",
        icon: "lock",
        title: "Privacy Policy",
        intro: "We value your privacy and are committed to protecting your personal information.",
        items: [
            { icon: "user", title: "Information We Collect", body: "We collect basic information you provide to us and data related to your usage of the platform." },
            { icon: "database", title: "How We Use Information", body: "Your data is used to provide and improve our services, personalize your experience and communicate important updates." },
            { icon: "shield-check", title: "Data Protection", body: "We implement industry-standard security measures to protect your data from unauthorized access." },
            { icon: "globe", title: "Cookies & Advertising", body: "We and third-party vendors, including Google, use cookies to serve ads based on your prior visits to this and other websites. You can opt out of personalised advertising in Google Ads Settings or at www.aboutads.info." },
            { icon: "user-plus", title: "Your Rights", body: "You can access, update or delete your data at any time by contacting us." },
        ],
        highlight: { icon: "lock", body: "We do not sell or rent your personal information to third parties." },
    },
    {
        id: "terms",
        icon: "file",
        title: "Terms of Use",
        intro: "By using TradeEdge, you agree to the following terms and conditions.",
        items: [
            { icon: "check-circle", title: "Acceptance of Terms", body: "By accessing or using TradeEdge, you agree to be bound by these terms." },
            { icon: "user", title: "User Responsibilities", body: "You agree to use the platform only for lawful purposes and not to misuse or disrupt our services." },
            { icon: "link", title: "Intellectual Property", body: "All content, data, logos and materials on TradeEdge are the property of TradeEdge and protected by applicable laws." },
            { icon: "scale", title: "Limitation of Liability", body: "TradeEdge shall not be liable for any direct, indirect or consequential losses arising from use of the platform." },
        ],
        highlight: { icon: "info", body: "We reserve the right to modify these terms at any time. Continued use constitutes acceptance." },
    },
];

const ABOUT_MODULES = [
    { icon: "trending-up", title: "Market Dashboard", body: "Market momentum, breadth, leaders and sector moves at a glance." },
    { icon: "star", title: "Watchlist", body: "Track the stocks you care about with favourites and live or end-of-day prices." },
    { icon: "search", title: "Stock Research", body: "Financial statements, ratios, charts, ownership and announcements for listed companies." },
    { icon: "layers", title: "Screeners", body: "Filter equities on quality, valuation and growth, plus technical screens for breakouts and relative strength." },
    { icon: "bar-chart", title: "FII / DII Flows", body: "Institutional participation across cash, index futures and stock futures." },
    { icon: "users", title: "Ownership Scans", body: "Promoter, FII, DII and public shareholding changes, including pledges." },
    { icon: "compass", title: "Breadth & Sector Rotation", body: "Market internals, trend alignment and relative sector leadership through RRG." },
    { icon: "megaphone", title: "Announcements", body: "Exchange filings and corporate disclosures in one searchable feed." },
    { icon: "briefcase", title: "Trade Journal", body: "Log trades and review P&L, analytics, capital gains, XIRR and dividends." },
    { icon: "book", title: "Forum & Learn", body: "Structured investment theses from the community, alongside educational courses." },
];

const ABOUT_PRINCIPLES = [
    { n: "01", title: "Research first", body: "Dense data, presented plainly, so you can form your own view rather than follow ours." },
    { n: "02", title: "Built for India", body: "NSE and BSE conventions, Indian financial years, rupee units and SEBI-aware disclosures throughout." },
    { n: "03", title: "Your data stays yours", body: "Journal and portfolio data are tied to your account, never sold, and can be deleted at any time." },
];

function LegalPage({ T, onClose, initialTab = "disclaimer" }) {
    const NAV = [
        { id: "about", title: "About", icon: "users" },
        ...LEGAL_COLUMNS.map(c => ({ id: c.id, title: c.title, icon: c.icon })),
        { id: "contact", title: "Contact", icon: "mail" },
    ];
    const [activeTab, setActiveTab] = useState(NAV.some(c => c.id === initialTab) ? initialTab : "disclaimer");
    const sectionRefs = useRef({});
    const isMobile = useViewportBelow(767);
    const sans = "'IBM Plex Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
    const mono = "'IBM Plex Mono', monospace";
    const radius = 16;
    const heroShadow = T.shadowLg || "0 12px 28px rgba(15,23,42,0.06)";
    const hairline = T.borderSubtle || T.border;
    const gold = T.gold || T.accent;

    useEffect(() => {
        const el = sectionRefs.current[initialTab];
        if (el && initialTab !== "about") el.scrollIntoView({ behavior: "auto", block: "start" });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const goTo = (id) => {
        setActiveTab(id);
        const el = sectionRefs.current[id];
        if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
    };

    const iconTile = (size, radiusPx, children, tone = "accent") => (
        <div style={{
            width: size, height: size, borderRadius: radiusPx, flexShrink: 0,
            background: tone === "accent" ? T.accentFill : T.mutedFill,
            color: tone === "accent" ? T.accent : T.subtext,
            display: "flex", alignItems: "center", justifyContent: "center",
        }}>{children}</div>
    );

    const facts = [
        { label: "Coverage", value: "NSE \u00B7 BSE", note: "Indian listed equities" },
        { label: "Modules", value: String(ABOUT_MODULES.length), note: "Research to journal" },
        { label: "Built for", value: "Retail", note: "Traders & investors" },
        { label: "Status", value: "Independent", note: "Not SEBI registered" },
    ];

    return (
        <div style={{ flex: 1, minHeight: 0, overflowY: "auto", background: T.bg, fontFamily: sans }}>
            <style>{`
                .legalv2-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; }
                .legalv2-about-top { display: grid; grid-template-columns: minmax(0, 1.55fr) minmax(0, 1fr); gap: 28px; align-items: stretch; }
                .legalv2-mod-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(236px, 1fr)); gap: 12px; }
                .legalv2-principles { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0; }
                .legalv2-mod { transition: border-color .15s ease, transform .15s ease; }
                .legalv2-mod:hover { border-color: ${T.borderStrong || T.accent}; transform: translateY(-1px); }
                .legalv2-footer-grid { display: flex; align-items: flex-start; justify-content: space-between; gap: 20px; flex-wrap: wrap; }
                .legalv2-tabs { display: flex; gap: 8px; overflow-x: auto; scrollbar-width: none; }
                .legalv2-tabs::-webkit-scrollbar { display: none; }
                .legalv2-pill { font-family: inherit; font-size: 12px; border-radius: 999px; cursor: pointer; white-space: nowrap; flex-shrink: 0; transition: all 160ms ease; display: inline-flex; align-items: center; gap: 7px; }
                .legalv2-pill:focus-visible { outline: 2px solid ${T.accent}; outline-offset: 2px; }
                @media (max-width: 980px) {
                    .legalv2-grid { grid-template-columns: 1fr; }
                    .legalv2-about-top { grid-template-columns: 1fr; gap: 20px; }
                    .legalv2-principles { grid-template-columns: 1fr; }
                }
                @media (prefers-reduced-motion: reduce) { .legalv2-mod, .legalv2-pill { transition: none; } .legalv2-mod:hover { transform: none; } }
            `}</style>

            <div style={{ width: "100%", maxWidth: 1400, margin: "0 auto", padding: isMobile ? "12px 10px 24px" : "20px 20px 32px", boxSizing: "border-box", display: "flex", flexDirection: "column", gap: 16 }}>

                {/* Hero */}
                <div style={{ borderRadius: radius, border: `1px solid ${T.border}`, background: T.card, boxShadow: heroShadow, padding: isMobile ? 14 : 20 }}>
                    <div style={{ display: "flex", flexDirection: isMobile ? "column" : "row", gap: isMobile ? 12 : 20, justifyContent: "space-between", alignItems: isMobile ? "flex-start" : "center" }}>
                        <div style={{ flex: 1, minWidth: 0 }}>
                            <span style={{
                                display: "inline-flex", alignItems: "center", gap: 8, padding: "6px 10px", borderRadius: 999,
                                fontSize: 12, fontWeight: 600, letterSpacing: ".08em", textTransform: "uppercase",
                                color: T.accent, background: T.accentFill, border: `1px solid ${T.accent}38`,
                            }}>
                                <span style={{ width: 6, height: 6, borderRadius: "50%", background: T.accent, display: "inline-block" }} />
                                Transparent &middot; Secure &middot; Trusted
                            </span>
                            <div style={{ fontSize: isMobile ? 28 : 28, fontWeight: 600, color: T.text, letterSpacing: "-0.03em", lineHeight: 1.1, margin: "14px 0 6px" }}>
                                About &amp; Policies
                            </div>
                            <div style={{ fontSize: 13, color: T.subtext, lineHeight: 1.5 }}>
                                Who we are, how we handle your data, and the terms of using TradeEdge.
                            </div>
                        </div>

                        <div style={{ display: "flex", gap: 8, flexShrink: 0, alignItems: "center" }}>
                            <div style={{ display: "inline-flex", alignItems: "center", gap: 8, padding: "9px 12px", borderRadius: 10, background: T.mutedFill, border: `1px solid ${T.border}`, color: T.text }}>
                                <span style={{ fontSize: 12, color: T.subtext }}>Last updated</span>
                                <span style={{ fontSize: 13, fontWeight: 600 }}>{LEGAL_LAST_UPDATED}</span>
                            </div>
                            {onClose && (
                                <button onClick={onClose} title="Close" aria-label="Close" style={{
                                    background: T.card, border: `1px solid ${T.border}`, cursor: "pointer",
                                    color: T.subtext, width: 36, height: 36, minHeight: 36, borderRadius: 10,
                                    display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0,
                                }}>
                                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><line x1="6" y1="6" x2="18" y2="18" /><line x1="18" y1="6" x2="6" y2="18" /></svg>
                                </button>
                            )}
                        </div>
                    </div>

                    <div className="legalv2-tabs" style={{ marginTop: 16 }}>
                        {NAV.map(col => {
                            const active = activeTab === col.id;
                            return (
                                <button key={col.id} onClick={() => goTo(col.id)} className="legalv2-pill" style={{
                                    padding: isMobile ? "8px 12px" : "9px 14px",
                                    border: `1px solid ${active ? T.accent : T.border}`,
                                    background: active ? T.accentFill : T.card,
                                    color: active ? T.accent : T.text,
                                    fontWeight: active ? 600 : 500,
                                }}>
                                    <LegalIcon name={col.icon} size={14} />
                                    {col.title}
                                </button>
                            );
                        })}
                    </div>
                </div>

                {/* About */}
                <section ref={el => { sectionRefs.current.about = el; }} aria-labelledby="legalv2-about-title" style={{ scrollMarginTop: 16, display: "flex", flexDirection: "column", gap: 16 }}>
                    <div style={{ background: T.card, border: `1px solid ${T.border}`, borderRadius: radius, padding: isMobile ? "20px 16px" : "32px 32px" }}>
                        <div className="legalv2-about-top">
                            <div style={{ minWidth: 0, display: "flex", flexDirection: "column", justifyContent: "center" }}>
                                <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
                                    <span style={{ width: 22, height: 3, borderRadius: 2, background: gold, display: "inline-block" }} />
                                    <span style={{ fontSize: 12, fontWeight: 600, letterSpacing: ".12em", textTransform: "uppercase", color: T.subtext }}>About TradeEdge</span>
                                </div>
                                <h2 id="legalv2-about-title" style={{ margin: 0, fontSize: isMobile ? 28 : 36, fontWeight: 600, letterSpacing: "-0.04em", lineHeight: 1.08, color: T.text, maxWidth: 640 }}>
                                    Market research for Indian investors, in one workspace.
                                </h2>
                                <p style={{ margin: "16px 0 0", fontSize: 15, lineHeight: 1.7, color: T.subtext, maxWidth: 620 }}>
                                    TradeEdge brings fundamentals, institutional flows, technical breadth, company announcements and a private trade journal together, so retail traders and investors can research NSE and BSE equities without juggling a dozen tabs.
                                </p>
                                <p style={{ margin: "12px 0 0", fontSize: 13, lineHeight: 1.7, color: T.subtext, maxWidth: 620 }}>
                                    We provide data and analytics for informational purposes only. TradeEdge is not a SEBI-registered investment adviser and nothing on the platform is a recommendation. We are committed to transparency, data security and a safe experience for every user.
                                </p>
                            </div>

                            <div style={{ background: T.mutedFill, border: `1px solid ${T.border}`, borderRadius: 10, padding: 12, display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, alignContent: "stretch" }}>
                                {facts.map(f => (
                                    <div key={f.label} style={{ background: T.card, border: `1px solid ${T.border}`, borderRadius: 10, padding: isMobile ? "14px 12px" : "18px 16px", display: "flex", flexDirection: "column", justifyContent: "space-between", gap: 14, minWidth: 0 }}>
                                        <div style={{ fontSize: 11, fontWeight: 600, textTransform: "uppercase", letterSpacing: ".09em", color: T.muted }}>{f.label}</div>
                                        <div>
                                            <div style={{ fontFamily: mono, fontSize: isMobile ? 15 : 20, fontWeight: 600, color: T.text, letterSpacing: "-0.02em", lineHeight: 1.1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{f.value}</div>
                                            <div style={{ fontSize: 12, color: T.subtext, marginTop: 5, lineHeight: 1.4 }}>{f.note}</div>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    </div>

                    <div style={{ background: T.card, border: `1px solid ${T.border}`, borderRadius: radius, padding: isMobile ? "18px 14px" : "24px 24px" }}>
                        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, flexWrap: "wrap", marginBottom: 16 }}>
                            <div style={{ fontSize: 12, fontWeight: 600, textTransform: "uppercase", letterSpacing: ".11em", color: T.muted }}>What&rsquo;s inside</div>
                            <div style={{ fontSize: 12, color: T.subtext }}>One login, the full research workflow.</div>
                        </div>
                        <div className="legalv2-mod-grid">
                            {ABOUT_MODULES.map(m => (
                                <div key={m.title} className="legalv2-mod" style={{ background: T.card, border: `1px solid ${T.border}`, borderRadius: 10, padding: "16px 16px 18px", display: "flex", flexDirection: "column", gap: 12 }}>
                                    {iconTile(34, 10, <LegalIcon name={m.icon} size={17} />)}
                                    <div>
                                        <div style={{ fontSize: 13, fontWeight: 600, color: T.text, marginBottom: 4, letterSpacing: "-0.01em" }}>{m.title}</div>
                                        <div style={{ fontSize: 12, color: T.subtext, lineHeight: 1.55 }}>{m.body}</div>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>

                    <div style={{ background: T.card, border: `1px solid ${T.border}`, borderRadius: radius, padding: isMobile ? "6px 14px" : "8px 8px" }}>
                        <div className="legalv2-principles">
                            {ABOUT_PRINCIPLES.map((p, i) => (
                                <div key={p.n} style={{
                                    padding: isMobile ? "16px 0" : "20px 22px",
                                    borderLeft: !isMobile && i > 0 ? `1px solid ${hairline}` : "none",
                                    borderTop: isMobile && i > 0 ? `1px solid ${hairline}` : "none",
                                }}>
                                    <div style={{ fontFamily: mono, fontSize: 12, fontWeight: 600, color: gold, letterSpacing: ".08em", marginBottom: 10 }}>{p.n}</div>
                                    <div style={{ fontSize: 15, fontWeight: 600, color: T.text, letterSpacing: "-0.02em", marginBottom: 6 }}>{p.title}</div>
                                    <div style={{ fontSize: 12, color: T.subtext, lineHeight: 1.6 }}>{p.body}</div>
                                </div>
                            ))}
                        </div>
                    </div>
                </section>

                {/* Policy cards */}
                <div className="legalv2-grid">
                    {LEGAL_COLUMNS.map(col => {
                        const active = activeTab === col.id;
                        return (
                            <div
                                key={col.id}
                                ref={el => { sectionRefs.current[col.id] = el; }}
                                style={{
                                    background: T.card, border: `1px solid ${active ? T.accent : T.border}`, borderRadius: radius,
                                    padding: isMobile ? "18px 16px" : "22px 20px", display: "flex", flexDirection: "column",
                                    scrollMarginTop: 16, transition: "border-color .15s",
                                }}
                            >
                                <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 12 }}>
                                    {iconTile(40, 12, <LegalIcon name={col.icon} size={21} />)}
                                    <div style={{ fontSize: 16, fontWeight: 600, color: T.text, letterSpacing: "-0.02em" }}>{col.title}</div>
                                </div>

                                <p style={{ fontSize: 13, color: T.subtext, lineHeight: 1.6, margin: "0 0 18px" }}>{col.intro}</p>

                                <div style={{ display: "flex", flexDirection: "column", gap: 0, marginBottom: 18, borderTop: `1px solid ${hairline}` }}>
                                    {col.items.map(item => (
                                        <div key={item.title} style={{ display: "flex", gap: 11, alignItems: "flex-start", padding: "14px 0", borderBottom: `1px solid ${hairline}` }}>
                                            {iconTile(28, 8, <LegalIcon name={item.icon} size={15} />, "muted")}
                                            <div style={{ minWidth: 0 }}>
                                                <div style={{ fontSize: 13, fontWeight: 600, color: T.text, marginBottom: 3 }}>{item.title}</div>
                                                <div style={{ fontSize: 12, color: T.subtext, lineHeight: 1.55 }}>{item.body}</div>
                                            </div>
                                        </div>
                                    ))}
                                </div>

                                <div style={{ marginTop: "auto", display: "flex", gap: 9, alignItems: "flex-start", background: T.mutedFill, border: `1px solid ${T.border}`, borderRadius: 10, padding: "12px 13px" }}>
                                    <div style={{ color: T.accent, flexShrink: 0, marginTop: 1 }}><LegalIcon name={col.highlight.icon} size={14} /></div>
                                    <div style={{ fontSize: 12, color: T.subtext, lineHeight: 1.55 }}>{col.highlight.body}</div>
                                </div>
                            </div>
                        );
                    })}
                </div>

                {/* Contact bar */}
                <div ref={el => { sectionRefs.current.contact = el; }} style={{ background: T.card, border: `1px solid ${T.border}`, borderRadius: radius, padding: isMobile ? "16px 14px" : "20px 24px", scrollMarginTop: 16 }}>
                    <div className="legalv2-footer-grid">
                        {[
                            { icon: "headset", label: "Have Questions?", value: "If you have any questions regarding our policies, feel free to reach out to us." },
                            { icon: "mail", label: "Email Us", value: "support@tradeedge.in", isLink: true, href: "mailto:support@tradeedge.in" },
                            { icon: "globe", label: "Visit Our Website", value: "www.tradeedge.in", isLink: true, href: "https://www.tradeedge.in" },
                            { icon: "calendar", label: "Last Updated", value: LEGAL_LAST_UPDATED },
                        ].map(f => (
                            <div key={f.label} style={{ display: "flex", alignItems: "flex-start", gap: 11, flex: "1 1 220px", minWidth: 200 }}>
                                {iconTile(36, 10, <LegalIcon name={f.icon} size={17} />)}
                                <div style={{ minWidth: 0 }}>
                                    <div style={{ fontSize: 13, fontWeight: 600, color: T.text, marginBottom: 3 }}>{f.label}</div>
                                    {f.isLink ? (
                                        <a href={f.href} style={{ fontSize: 12, color: T.accent, fontWeight: 600, textDecoration: "none" }}>{f.value}</a>
                                    ) : (
                                        <div style={{ fontSize: 12, color: T.subtext, lineHeight: 1.5 }}>{f.value}</div>
                                    )}
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            </div>
        </div>
    );
}

// Pieces the Journal borrows from this file.
const JOURNAL_UI = { CSVImportModal, Sparkline, Donut, StatCardHead };

export default function App() {
    const initialRoute = parseAppRoute(typeof window !== "undefined" ? window.location.pathname : "/");
    const restoringHistoryRef = useRef(false);
    // Start from the login saved in this browser so a reload never shows a logged-out flash
    // (and never lets the persist effect below wipe the saved login before it is read).
    const [session, setSession] = useState(() => {
        const saved = loadPersistedSession();
        if (saved) supabase._session = saved;
        return saved;
    });
    const [sessionExpiredNotice, setSessionExpiredNotice] = useState(false);
    const [openDropdown, setOpenDropdown] = useState(null);
    const [isDemo, setIsDemo] = useState(false);
    const [trades, setTrades] = useState([]);
    const [jTags, setJTags] = useState([]);
    const [jEntries, setJEntries] = useState({});
    const [jReady, setJReady] = useState(false);
    const [quotes, setQuotes] = useState({});
    const [funds, setFunds] = useState([]);
    const [dividends, setDividends] = useState([]);

    const [page, setPage] = useState(initialRoute.page || DEFAULT_APP_STATE.page);
    const [productTab, setProductTab] = useState(initialRoute.productTab || DEFAULT_APP_STATE.productTab);

    // Auto-save guest journal data to localStorage whenever it changes (only when not logged in / not demo)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const [previousState, setPreviousState] = useState(null);
    const [legalInitialTab, setLegalInitialTab] = useState(initialRoute.legalInitialTab || DEFAULT_APP_STATE.legalInitialTab);

    const openLegal = (tabId) => {
        setPreviousState({
            productTab,
            page,
            financialSubPage,
            technicalSubPage
        });
        setLegalInitialTab(tabId);
        setProductTab("disclaimer");
    };

    const openDeleteAccount = () => {
        setPreviousState({ productTab, page, financialSubPage, technicalSubPage });
        setProductTab("delete-account");
    };

    const handleDeleteAccount = async () => {
        const token = await supabase.getValidToken();
        if (!token) throw new Error("Your session has expired. Please sign in again.");
        const r = await fetch(`${SUPABASE_URL}/functions/v1/delete-account`, {
            method: "POST",
            headers: { "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` },
            body: JSON.stringify({ confirm_email: session?.user?.email || "" }),
        });
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data?.error || "Could not delete your account. Please try again.");
        // Wipe cached per-user data on this device
        try {
            const uid = session?.user?.id;
            if (uid) Object.keys(localStorage).forEach(k => { if (k.includes(uid)) localStorage.removeItem(k); });
        } catch { }
        clearPersistedSession();
    };

    const closeLegal = () => {
        if (previousState) {
            setProductTab(previousState.productTab);
            setPage(previousState.page);
            setFinancialSubPage(previousState.financialSubPage);
            setTechnicalSubPage(previousState.technicalSubPage);
            setPreviousState(null);
        } else {
            setProductTab("dashboard");
            setPage("dashboard");
        }
    };

    const [route, setRoute] = useState(initialRoute);
    const [financialSubPage, setFinancialSubPage] = useState(initialRoute.financialSubPage || DEFAULT_APP_STATE.financialSubPage);
    const [technicalSubPage, setTechnicalSubPage] = useState(initialRoute.technicalSubPage || DEFAULT_APP_STATE.technicalSubPage);
    const [topbarSearch, setTopbarSearch] = useState("");
    const [topbarSuggestions, setTopbarSuggestions] = useState([]);
    const [showTopbarSuggestions, setShowTopbarSuggestions] = useState(false);
    const [activeTopbarSuggIdx, setActiveTopbarSuggIdx] = useState(-1);
    const [technoFundaFilter, setTechnoFundaFilter] = useState(null); // { label, tickers: Set }
    const [technoFundaSource, setTechnoFundaSource] = useState(null); // "watchlist" | "screens" | null
    const topbarSearchTimerRef = useRef(null);
    const topbarSearchWrapRef = useRef(null);
    const topbarSearchDropdownRef = useRef(null);
    const topbarResolvedSymRef = useRef(null);

    const syncRoute = useCallback((path, replace = false) => {
        const nextRoute = parseAppRoute(path);
        if (typeof window !== "undefined") {
            if (replace) window.history.replaceState(null, "", path);
            else window.history.pushState(null, "", path);
        }
        setRoute(nextRoute);
    }, []);

    const clearTickerRoute = useCallback(() => {
        if (typeof window === "undefined") return;
        if (!window.location.pathname.startsWith("/ticker/")) return;
        setRoute({ kind: "app", productTab, page, financialSubPage, technicalSubPage, legalInitialTab });
        setTopbarSearch("");
        topbarResolvedSymRef.current = null;
    }, [productTab, page, financialSubPage, technicalSubPage, legalInitialTab]);

    const navigateToTicker = useCallback((rawSymbol, options = {}) => {
        const symbol = (rawSymbol || "").trim().toUpperCase();
        if (!symbol) return;
        setProductTab("financial");
        setFinancialSubPage(STOCK_SUBPAGE);
        setTechnoFundaFilter(null);
        setTechnoFundaSource(null);
        setOpenDropdown(null);
        setTopbarSearch(symbol);
        topbarResolvedSymRef.current = symbol;
        // Replace history if already on a ticker page (ticker→ticker nav)
        // to avoid stacking up ghost ticker entries the back button walks through.
        const alreadyOnTicker =
            typeof window !== "undefined" &&
            window.location.pathname.startsWith("/ticker/");
        syncRoute(stockPath(symbol, options.page, options.sub), options.replace === true || (alreadyOnTicker && !options.push));
    }, [syncRoute]);

    // Page changes inside a stock are real history entries, so Back returns to the previous page.
    const navigateStockPage = useCallback((stockPage, sub) => {
        const path = stockPath(route.symbol, stockPage, sub);
        if (path !== window.location.pathname) syncRoute(path);
    }, [route.symbol, syncRoute]);

    const handleTechnoFundaScan = ({ label, tickers }, source = "screens") => {
        setTechnoFundaFilter({ label, tickers });
        setTechnoFundaSource(source);
        setProductTab("financial");
        setFinancialSubPage("screener");
    };

    const applyAppRouteState = useCallback((parsed) => {
        setProductTab(parsed.productTab || DEFAULT_APP_STATE.productTab);
        setPage(parsed.page || DEFAULT_APP_STATE.page);
        setFinancialSubPage(parsed.financialSubPage || DEFAULT_APP_STATE.financialSubPage);
        setTechnicalSubPage(parsed.technicalSubPage || DEFAULT_APP_STATE.technicalSubPage);
        setLegalInitialTab(parsed.legalInitialTab || DEFAULT_APP_STATE.legalInitialTab);
        setTechnoFundaFilter(null);
        setTechnoFundaSource(null);
        setOpenDropdown(null);
    }, []);
    const [modal, setModal] = useState(null);
    const [checking, setChecking] = useState(true);
    const [railCollapsed, setRailCollapsed] = useState(true);   //  changed to true
    const [mobileExpandedNav, setMobileExpandedNav] = useState(null); // which drawer group is expanded on mobile
    const [mobileDrawerView, setMobileDrawerView] = useState("nav");  // "nav" | "settings" inside the phone drawer
    useEffect(() => { if (railCollapsed) setMobileDrawerView("nav"); }, [railCollapsed]);
    const [showProfileMenu, setShowProfileMenu] = useState(false);
    const [showLoginModal, setShowLoginModal] = useState(false);
    const [paletteOpen, setPaletteOpen] = useState(false);
    const shpRefreshedRef = useRef(false);
    const moversWarmupRef = useRef(false);

    //  NSE Bhav Copy 





    //  52-Week High/Low 
    const [w52Fetching, setW52Fetching] = useState(false);
    const [w52Status, setW52Status] = useState(null); // { ok, msg }
    const handleFetch52w = async () => {
        setW52Fetching(true); setW52Status({ ok: true, msg: " Starting..." });
        try {
            const result = await trigger52wFetch(
                session?.access_token,
                (msg) => setW52Status({ ok: true, msg: ` ${msg}` }),
            );
            const nse = result?.nse?.rows_inserted ?? 0;
            const bse = result?.bse?.rows_inserted ?? 0;
            if (nse === 0 && bse === 0) {
                const nseParsed = result?.nse?.rows_parsed ?? 0;
                const bseParsed = result?.bse?.rows_parsed ?? 0;
                if (nseParsed === 0 && bseParsed === 0) {
                    setW52Status({ ok: false, msg: ` CORS blocked  open NSE/BSE in a tab first, then retry` });
                } else {
                    setW52Status({ ok: false, msg: ` Parsed ${nseParsed} NSE + ${bseParsed} BSE but insert failed` });
                }
            } else {
                setW52Status({ ok: true, msg: ` 52W H/L: ${nse} NSE + ${bse} BSE for ${result?.date ?? "today"}` });
            }
        } catch (e) {
            setW52Status({ ok: false, msg: ` ${e.message}` });
        }
        setW52Fetching(false);
        setTimeout(() => setW52Status(null), 15000);
    };

    const [theme, setTheme] = useState(() => {
        try { return localStorage.getItem("tv_theme") || "light"; } catch { return "light"; }
    });

    // Save every real session. Clearing is done only by explicit logout paths
    // (handleLogout / forced logout / account deletion) — clearing here whenever
    // `session` was null is what used to wipe the saved login on every page load.
    useEffect(() => {
        if (session?.access_token && session?.user?.id) savePersistedSession(session);
    }, [session]);
    const T = THEMES[theme];
    const journalTradeRows = useMemo(() => buildTradeRows(trades), [trades]);

    useEffect(() => {
        if (checking) return;
        if (moversWarmupRef.current) return;
        moversWarmupRef.current = true;
        void warmStockDashboardCaches(session?.access_token || null).catch(err => {
            console.warn("[StockDashboard warmup] failed:", err?.message || err);
        });
    }, [checking, session?.access_token]);

    const toggleTheme = () => {
        const next = theme === "dark" ? "light" : "dark";
        setTheme(next);
        try { localStorage.setItem("tv_theme", next); } catch { }
    };

    const loadTrades = async (sess) => {
        try {
            const db = await supabase.db("trades", sess.access_token);
            const data = await db.select();
            if (Array.isArray(data)) {
                setTrades(data);
                //  Background: refresh shareholding for all portfolio tickers 
                // Uses existing fetch-shareholding edge function (IndianAPI).
                // Checks DB freshness first (7-day threshold)  only fetches stale ones.
                // Fires sequentially with 1s gap to avoid hammering IndianAPI rate limits.
                const tickers = [...new Set(data.map(t => t.ticker).filter(Boolean))];
                // Once per visit: this used to run again after every trade saved.
                if (tickers.length > 0 && !shpRefreshedRef.current) {
                    shpRefreshedRef.current = true;
                    (async () => {
                        // Check which tickers have stale/missing shareholding data
                        try {
                            const cutoff = new Date(Date.now() - 7 * 86400000).toISOString();
                            const staleRes = await fetch(
                                `${SUPABASE_URL}/rest/v1/shareholding_pattern` +
                                `?ticker=in.(${tickers.map(t => `"${t}"`).join(",")})` +
                                `&select=ticker,fetched_at&order=ticker.asc,fetched_at.desc`,
                                { headers: supabase._h(sess.access_token) }
                            );
                            const existing = staleRes.ok ? await staleRes.json() : [];
                            // Keep only the most recent row per ticker
                            const latestByTicker = {};
                            for (const row of (Array.isArray(existing) ? existing : [])) {
                                if (!latestByTicker[row.ticker] || row.fetched_at > latestByTicker[row.ticker])
                                    latestByTicker[row.ticker] = row.fetched_at;
                            }
                            const stale = tickers.filter(t => !latestByTicker[t] || latestByTicker[t] < cutoff);
                            console.log(`[SHP] ${stale.length}/${tickers.length} tickers need refresh:`, stale);
                            for (const ticker of stale) {
                                try {
                                    await fetch(`${SUPABASE_URL}/functions/v1/fetch-shareholding`, {
                                        method: "POST",
                                        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${SUPABASE_ANON_KEY}` },
                                        body: JSON.stringify({ ticker }),
                                        signal: AbortSignal.timeout(30000),
                                    });
                                } catch (e) { console.warn(`[SHP] ${ticker} failed:`, e.message); }
                                await new Promise(r => setTimeout(r, 1000));
                            }
                            console.log("[SHP] Background refresh complete");
                        } catch (e) { console.warn("[SHP] Background refresh error:", e.message); }
                    })();
                }
            }
        } catch (e) { console.error(e); }
        // Preload screener data in background so it's instant when user navigates there
        prefetchScreenerPro();
        // Warm Sector Rotation (code + data) a few seconds after start-up
        setTimeout(warmSectorRotation, 4000);
        setTimeout(warmIndustryRotation, 6000);
        // Preload breadth data (company_financials) in background  most expensive part
        if (!_breadthCache.cfRows) {
            const H = { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` };
            const fetchAllPages = async (baseUrl, pageSize = 5000) => {
                const firstRes = await fetch(`${baseUrl}&limit=${pageSize}&offset=0`, { headers: { ...H, "Range-Unit": "items" } });
                const first = await firstRes.json();
                if (!Array.isArray(first) || first.length < pageSize) return Array.isArray(first) ? first : [];
                const extraPages = await Promise.all(
                    [1, 2, 3, 4, 5, 6, 7, 8, 9].map(p =>
                        fetch(`${baseUrl}&limit=${pageSize}&offset=${p * pageSize}`, { headers: { ...H, "Range-Unit": "items" } })
                            .then(r => r.json()).catch(() => [])
                    )
                );
                let all = [...first];
                for (const page of extraPages) {
                    if (!Array.isArray(page) || page.length === 0) break;
                    all = all.concat(page);
                    if (page.length < pageSize) break;
                }
                return all;
            };
            fetchAllPages(`${SUPABASE_URL}/rest/v1/company_financials?exchange=eq.NSE&select=ticker,market_cap_cr,industry,name`)
                .then(rows => { _breadthCache.cfRows = rows; _breadthCache.cfRowsTime = Date.now(); })
                .catch(() => { });
        }
    };

    const loadJournal = async (sess) => {
        try {
            let res = await journalApi.load(sess.access_token);
            if (res.ready && res.tags.length === 0) {
                await journalApi.seed(sess.access_token);
                res = await journalApi.load(sess.access_token);
            }
            setJReady(res.ready); setJTags(res.tags); setJEntries(res.entries);
        } catch { setJReady(false); }
    };

    const handleCreateTag = async (kind, name) => {
        const existing = jTags.find(t => t.kind === kind && t.name.toLowerCase() === name.toLowerCase());
        if (existing) return existing;
        const row = await journalApi.createTag(session.access_token, session.user?.id, kind, name);
        if (row) setJTags(ts => [...ts, row]);
        return row;
    };

    const loadFunds = async (sess) => {
        try {
            const h = supabase._h(sess.access_token);
            const r = await fetch(`${SUPABASE_URL}/rest/v1/funds?select=*&order=date.asc&user_id=eq.${sess.user?.id}`, { headers: h });
            const data = await r.json();
            if (Array.isArray(data)) setFunds(data);
        } catch (e) { console.error(e); }
    };

    const loadDividends = async (sess) => {
        try {
            const h = supabase._h(sess.access_token);
            const r = await fetch(`${SUPABASE_URL}/rest/v1/dividends?select=*&order=date.asc&user_id=eq.${sess.user?.id}`, { headers: h });
            const data = await r.json();
            if (Array.isArray(data)) setDividends(data);
        } catch (e) { console.error(e); }
    };

    // ── Guest data helpers (localStorage) ────────────────────────────────────
    const GUEST_LS_KEY = "te_guest_journal";
    const saveGuestData = (t, f, d) => {
        try { localStorage.setItem(GUEST_LS_KEY, JSON.stringify({ trades: t, funds: f, dividends: d })); } catch { }
    };
    const loadGuestData = () => {
        try {
            const raw = localStorage.getItem(GUEST_LS_KEY);
            if (!raw) return null;
            return JSON.parse(raw);
        } catch { return null; }
    };
    const clearGuestData = () => { try { localStorage.removeItem(GUEST_LS_KEY); } catch { } };

    // Auto-save guest data whenever trades/funds/dividends change (only when not logged in and not demo)
    useEffect(() => {
        if (!session && !isDemo) {
            saveGuestData(trades, funds, dividends);
        }
    }, [trades, funds, dividends, session, isDemo]);

    useEffect(() => {
        supabase.auth.getSessionFromHash().then(async sess => {
            if (sess?.access_token && sess.user?.id) {
                supabase._session = sess;
                savePersistedSession(sess);
                setSession(sess);
                loadTrades(sess); loadFunds(sess); loadDividends(sess); loadJournal(sess);
                setChecking(false);
                return;
            }

            const persisted = loadPersistedSession() || await restoreNativeSession();
            if (persisted?.access_token && persisted.user?.id) {
                let active = persisted;
                // Access tokens last ~1 hour; after a browser restart the saved one is usually
                // expired. Renew it first so the initial data loads don't hit 401s.
                if (!persisted.expires_at || persisted.expires_at - 60 <= Date.now() / 1000) {
                    const out = await refreshPersistedSession(persisted);
                    if (out.status === "ok") active = out.session;
                    else if (out.status === "invalid") {
                        // Session genuinely ended (signed out elsewhere, password changed, revoked).
                        clearPersistedSession();
                        supabase._session = null;
                        setSession(null);
                        active = null;
                    }
                    // "network": keep the saved login; the 401 interceptor / refresh timer renew it once online.
                }
                if (active) {
                    supabase._session = active;
                    setSession(active);
                    loadTrades(active); loadFunds(active); loadDividends(active); loadJournal(active);
                    setChecking(false);
                    return;
                }
            }

            // No session – load any previously saved guest data
            const guest = loadGuestData();
            if (guest) {
                if (Array.isArray(guest.trades)) setTrades(guest.trades);
                if (Array.isArray(guest.funds)) setFunds(guest.funds);
                if (Array.isArray(guest.dividends)) setDividends(guest.dividends);
            }
            setChecking(false);
        }).catch(() => setChecking(false));
    }, []);

    // ── Keep the session alive: refresh the access token before it expires,
    // and force a real logout if refresh fails (expired/revoked refresh token).
    // Without this, `session` in state never expires, so the UI still looks
    // "logged in" while every authenticated fetch silently 401s in the background.
    const sessionRef = useRef(session);
    useEffect(() => { sessionRef.current = session; }, [session]);

    useEffect(() => {
        const checkAndRefresh = async () => {
            const s = sessionRef.current;
            if (!s || !s.access_token || !s.refresh_token || isDemo) return; // demo session has no token

            const expiresAt = s.expires_at;
            const needsRefresh = !expiresAt || (Date.now() / 1000 > expiresAt - 300); // refresh 5 min before expiry
            if (!needsRefresh) return;

            const out = await refreshPersistedSession(s);
            if (out.status === "ok") {
                setSession(prev => (prev?.access_token === out.session.access_token ? prev : out.session));
            } else if (out.status === "invalid") {
                // Refresh token is dead — the session is genuinely over.
                forceLogoutRef.current?.();
            }
            // "network": offline or a server hiccup — stay signed in and retry on the next tick.
        };

        // Check immediately on mount/session-change, then poll periodically,
        // and also re-check whenever the tab regains focus/visibility (covers
        // laptop sleep / backgrounded-tab cases where setInterval can stall).
        checkAndRefresh();
        const intervalId = setInterval(checkAndRefresh, 60 * 1000); // every 60s
        const onVisible = () => { if (document.visibilityState === "visible") checkAndRefresh(); };
        document.addEventListener("visibilitychange", onVisible);
        window.addEventListener("focus", onVisible);
        window.addEventListener("online", checkAndRefresh);

        return () => {
            clearInterval(intervalId);
            document.removeEventListener("visibilitychange", onVisible);
            window.removeEventListener("focus", onVisible);
            window.removeEventListener("online", checkAndRefresh);
        };
    }, [session?.user?.id, isDemo]);

    const handleLogin = async (raw) => {
        if (!raw?.access_token || !raw.user?.id) return;
        // The email form passes Supabase's raw token response (expires_in, no expires_at);
        // normalise it so the refresh timer knows when the token actually expires.
        const sess = raw.expires_at ? raw : {
            access_token: raw.access_token,
            refresh_token: raw.refresh_token || null,
            expires_at: Math.floor(Date.now() / 1000) + (Number(raw.expires_in) || 3600),
            user: raw.user,
        };
        supabase._session = sess;
        savePersistedSession(sess);
        setSession(sess);
        setIsDemo(false);
        // Close the login modal on EVERY successful login path. The email form
        // closes it via its own onLogin callback, but the Google/native deep-link
        // handler calls handleLogin() directly, which left the modal stuck open.
        setShowLoginModal(false);

        // Upload any guest trades/funds/dividends to Supabase before reloading
        const guest = loadGuestData();
        if (guest) {
            const h = supabase._h(sess.access_token);
            try {
                if (Array.isArray(guest.trades) && guest.trades.length) {
                    const payload = guest.trades.map(({ id, ...t }) => ({ ...t, user_id: sess.user.id }));
                    await fetch(`${SUPABASE_URL}/rest/v1/trades`, { method: "POST", headers: { ...h, Prefer: "return=minimal" }, body: JSON.stringify(payload) });
                }
                if (Array.isArray(guest.funds) && guest.funds.length) {
                    const payload = guest.funds.map(({ id, ...f }) => ({ ...f, user_id: sess.user.id }));
                    await fetch(`${SUPABASE_URL}/rest/v1/funds`, { method: "POST", headers: { ...h, Prefer: "return=minimal" }, body: JSON.stringify(payload) });
                }
                if (Array.isArray(guest.dividends) && guest.dividends.length) {
                    const payload = guest.dividends.map(({ id, ...d }) => ({ ...d, user_id: sess.user.id }));
                    await fetch(`${SUPABASE_URL}/rest/v1/dividends`, { method: "POST", headers: { ...h, Prefer: "return=minimal" }, body: JSON.stringify(payload) });
                }
            } catch (e) { console.warn("[Guest sync] Upload error:", e); }
            clearGuestData();
        }

        loadTrades(sess); loadFunds(sess); loadDividends(sess); loadJournal(sess);
    };

    // ── Native (Capacitor) OAuth / email-confirm deep-link handler ──────────
    const handleLoginRef = useRef(null);
    handleLoginRef.current = handleLogin;
    useEffect(() => {
        if (!IS_NATIVE) return;
        let removed = false;
        let listener = null;

        const handleUrl = async (url) => {
            if (!url || !url.startsWith(NATIVE_REDIRECT)) return;
            try {
                const sess = await supabase.auth.sessionFromUrl(url);
                try { await Browser.close(); } catch { } // no-op on Android; dismisses on iOS
                if (sess?.access_token && sess.user?.id) {
                    supabase._session = sess;
                    savePersistedSession(sess);
                    await handleLoginRef.current?.(sess);
                }
            } catch (e) { console.warn("[Native auth] deep link failed:", e); }
        };

        CapApp.addListener("appUrlOpen", ({ url }) => handleUrl(url)).then(h => {
            if (removed) h.remove(); else listener = h;
        });
        // App cold-started by the deep link
        CapApp.getLaunchUrl().then(l => { if (l?.url) handleUrl(l.url); }).catch(() => { });

        return () => { removed = true; listener?.remove(); };
    }, []);

    const handleDemo = () => {
        setIsDemo(true);
        setTrades(DEMO_TRADES);
        setFunds(DEMO_FUNDS);
        setDividends([]);
        setProductTab(SAFE_PRODUCT_TAB);
        setPage("dashboard");
        setSession({ email: "demo@tradeedge.app" });
    };

    const handleLogout = () => {
        // Stop this phone getting the signed-out user's alerts (uses the token before it is cleared).
        if (isNativeApp() && nativePushToken() && session?.access_token && !isDemo) {
            const jwt = session.access_token;
            disableNativePush(t => fetch(`${SUPABASE_URL}/rest/v1/rpc/delete_native_push_token`, {
                method: "POST", headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${jwt}`, "Content-Type": "application/json" },
                body: JSON.stringify({ p_token: t }),
            })).catch(() => { });
        }
        supabase._session = null;
        clearPersistedSession();
        setSession(null);
        setIsDemo(false);
        setProductTab(SAFE_PRODUCT_TAB);
        setPage("dashboard");
        // Restore guest data (if any) after logout
        const guest = loadGuestData();
        if (guest) {
            setTrades(Array.isArray(guest.trades) ? guest.trades : []);
            setFunds(Array.isArray(guest.funds) ? guest.funds : []);
            setDividends(Array.isArray(guest.dividends) ? guest.dividends : []);
        } else {
            setTrades([]); setFunds([]); setDividends([]);
        }
    };

    // Logout triggered by an expired/invalid JWT (as opposed to the user
    // clicking "Log out" themselves) — same effect, plus a brief on-screen
    // notice so the sudden logged-out state doesn't look like a glitch.
    const forceLogoutRef = useRef(null);
    forceLogoutRef.current = () => {
        clearPersistedSession();
        handleLogout();
        setSessionExpiredNotice(true);
        setTimeout(() => setSessionExpiredNotice(false), 6000);
    };

    // Expose the latest forceLogout to the module-level fetch interceptor
    // (registered once, outside React) so ANY 401 from ANY module — on
    // desktop or mobile — triggers a real logout immediately.
    useEffect(() => {
        window.__teForceLogout = () => forceLogoutRef.current?.();
        // The 401 interceptor renews tokens outside React; push the new session into state.
        window.__teSessionRefreshed = (s) => {
            if (!s?.access_token) return;
            supabase._session = s;
            setSession(prev => (prev?.access_token === s.access_token ? prev : s));
        };
        return () => { window.__teForceLogout = null; window.__teSessionRefreshed = null; };
    }, []);

    // Keep every open tab on the same login: a refresh, sign-in or sign-out in one
    // tab is picked up by the others via the `storage` event.
    const handleLogoutRef = useRef(null);
    handleLogoutRef.current = handleLogout;
    useEffect(() => {
        const onStorage = (e) => {
            if (e.key !== AUTH_SESSION_KEY) return;
            if (!e.newValue) {
                if (sessionRef.current?.access_token) handleLogoutRef.current?.();
                return;
            }
            try {
                const s = JSON.parse(e.newValue);
                if (!s?.access_token || !s.user?.id) return;
                if (sessionRef.current?.user?.id && sessionRef.current.user.id !== s.user.id) {
                    handleLoginRef.current?.(s); // different account signed in elsewhere: reload its data
                    return;
                }
                supabase._session = s;
                if (!sessionRef.current?.access_token) handleLoginRef.current?.(s);
                else setSession(prev => (prev?.access_token === s.access_token ? prev : s));
            } catch { /* ignore malformed values */ }
        };
        window.addEventListener("storage", onStorage);
        return () => window.removeEventListener("storage", onStorage);
    }, []);

    const handleSave = async (form) => {
        // _tab is a UI-only hint, not a DB field
        const { _tab, _ctx, ...formData } = form;
        form = formData;

        // Saves the plan/review for the trade and carries the plan to a partial-sell remainder.
        const persistJournal = async (tradeId, remainderId) => {
            if (!jReady || !_ctx || !tradeId) return;
            if (jEntries[tradeId] || jnlHasContext(_ctx)) {
                const r = await journalApi.saveEntry(session.access_token, session.user?.id, tradeId, _ctx);
                if (!r.ok) { alert(`Trade saved, but the journal notes could not be saved: ${r.error}`); return; }
            }
            if (remainderId) await journalApi.clonePlan(session.access_token, tradeId, remainderId);
            loadJournal(session);
        };
        const ticker = form.ticker.toUpperCase();
        const buy_qty = parseFloat(form.buy_qty);
        const buy_price = parseFloat(form.buy_price);
        const sell_qty = form.sell_qty ? parseFloat(form.sell_qty) : null;
        const sell_price = form.sell_price ? parseFloat(form.sell_price) : null;
        const exit_date = form.exit_date || null;

        // A sale needs a date, a quantity and a price. Without this check an empty quantity was
        // saved as zero shares sold, which booked the whole purchase as a loss.
        if (_tab === "sell" && (exit_date || sell_qty || sell_price)) {
            if (!exit_date || !(sell_qty > 0) || !(sell_price > 0)) { alert("To record a sale, enter the sell date, quantity and price."); return; }
            if (exit_date < form.entry_date) { alert("The sell date is before the buy date."); return; }
        }
        if (!ticker.trim() || !form.entry_date || !(buy_qty > 0) || !(buy_price > 0)) { alert("Enter the stock, buy date, quantity and buy price."); return; }

        //  GUARD: cannot sell more than the available open qty 
        if (_tab === "sell" && sell_qty && sell_qty > buy_qty) {
            alert(`Sell qty (${sell_qty}) exceeds available open qty (${buy_qty}). Please enter a valid quantity.`);
            return;
        }

        //  PARTIAL SELL: sell_qty < buy_qty  split into closed + open remainder 
        const isPartialSell = exit_date && sell_qty && sell_qty < buy_qty;

        const closedData = {
            ticker,
            entry_date: form.entry_date,
            buy_qty: isPartialSell ? sell_qty : buy_qty,
            buy_price,
            exit_date,
            sell_qty: sell_qty,
            sell_price,
        };

        const remainderData = isPartialSell ? {
            ticker,
            entry_date: form.entry_date,
            buy_qty: buy_qty - sell_qty,
            buy_price,
            exit_date: null,
            sell_qty: null,
            sell_price: null,
        } : null;

        // PostgREST returns a plain error object (with a `message`/`code`/`hint`)
        // instead of throwing, so a failed insert/update looks identical to success
        // unless we explicitly check the shape of the response.
        const dbErr = (res) => (res && !Array.isArray(res) && (res.message || res.code || res.error)) ? res : null;

        if (isDemo) {
            if (modal.mode === "add") {
                const newTrades = [{ ...closedData, id: Date.now() }];
                if (remainderData) newTrades.push({ ...remainderData, id: Date.now() + 1 });
                setTrades(t => [...t, ...newTrades]);
            } else {
                // Replace original with closed portion, and add open remainder if partial
                setTrades(t => {
                    const updated = t.map(tr => tr.id === modal.trade.id ? { ...closedData, id: tr.id } : tr);
                    if (remainderData) return [...updated, { ...remainderData, id: Date.now() }];
                    return updated;
                });
            }
        } else {
            const db = await supabase.db("trades", session.access_token);
            if (modal.mode === "add") {
                const res = await db.insert({ ...closedData, user_id: session.user?.id });
                const err1 = dbErr(res);
                if (err1) { alert(`Failed to save trade: ${err1.message || err1.error || "unknown error"}`); return; }

                let remainderRes = null;
                if (remainderData) {
                    remainderRes = await db.insert({ ...remainderData, user_id: session.user?.id });
                    const err2 = dbErr(remainderRes);
                    if (err2) {
                        alert(`Trade was saved, but creating the open remainder position (${remainderData.buy_qty} qty) failed: ${err2.message || err2.error || "unknown error"}. Please add it manually.`);
                    }
                }

                // Optimistic local update so the split is visible immediately,
                // plus a background reload to stay in sync with the server.
                setTrades(t => [
                    ...t,
                    ...(Array.isArray(res) ? res : []),
                    ...(Array.isArray(remainderRes) ? remainderRes : []),
                ]);
                await persistJournal(Array.isArray(res) && res[0] ? res[0].id : null, Array.isArray(remainderRes) && remainderRes[0] ? remainderRes[0].id : null);
                loadTrades(session);
            } else {
                const updRes = await db.update(modal.trade.id, closedData);
                const err1 = dbErr(updRes);
                if (err1) { alert(`Failed to update trade: ${err1.message || err1.error || "unknown error"}`); return; }

                let remainderRes = null;
                if (remainderData) {
                    remainderRes = await db.insert({ ...remainderData, user_id: session.user?.id });
                    const err2 = dbErr(remainderRes);
                    if (err2) {
                        alert(`Sell was recorded, but creating the open remainder position (${remainderData.buy_qty} qty) failed: ${err2.message || err2.error || "unknown error"}. Please add it manually.`);
                    }
                }

                // Optimistic local update: replace the original row with the closed
                // portion, and append the new open remainder row if the insert worked.
                setTrades(t => {
                    const updatedRow = Array.isArray(updRes) && updRes[0] ? updRes[0] : { ...closedData, id: modal.trade.id };
                    const updated = t.map(tr => tr.id === modal.trade.id ? updatedRow : tr);
                    if (Array.isArray(remainderRes) && remainderRes[0]) return [...updated, remainderRes[0]];
                    return updated;
                });
                await persistJournal(modal.trade.id, Array.isArray(remainderRes) && remainderRes[0] ? remainderRes[0].id : null);
                loadTrades(session);
            }
        }
        setModal(null);
    };

    const handleDelete = async (id) => {
        if (!window.confirm("Delete this trade?")) return;
        if (isDemo) { setTrades(t => t.filter(tr => tr.id !== id)); return; }
        if (!(await journalWrite(`trades?id=eq.${id}`, { method: "DELETE" }))) return;
        setTrades(t => t.filter(tr => tr.id !== id));
    };

    // Shows why a save or delete failed instead of pretending it worked.
    const journalWrite = async (path, options) => {
        try {
            const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { ...options, headers: { ...supabase._h(session.access_token), Prefer: "return=minimal" } });
            if (r.ok) return true;
            const e = await r.json().catch(() => ({}));
            alert(`That change was not saved: ${e.message || `error ${r.status}`}`);
        } catch { alert("That change was not saved. Check your connection and try again."); }
        return false;
    };

    const handleFundSave = async (data, existing) => {
        const payload = { date: data.date, amount: parseFloat(data.amount), type: data.type, dp: data.dp, note: data.note || "" };
        if (isDemo) {
            if (existing) setFunds(f => f.map(x => x.id === existing.id ? { ...payload, id: x.id } : x));
            else setFunds(f => [...f, { ...payload, id: Date.now() }]);
            return;
        }
        if (existing) await journalWrite(`funds?id=eq.${existing.id}`, { method: "PATCH", body: JSON.stringify(payload) });
        else await journalWrite("funds", { method: "POST", body: JSON.stringify({ ...payload, user_id: session.user?.id }) });
        loadFunds(session);
    };

    const handleFundDelete = async (id) => {
        if (!window.confirm("Delete this entry?")) return;
        if (isDemo) { setFunds(f => f.filter(x => x.id !== id)); return; }
        if (!(await journalWrite(`funds?id=eq.${id}`, { method: "DELETE" }))) return;
        setFunds(f => f.filter(x => x.id !== id));
    };

    const handleFundBulkDelete = async (ids) => {
        if (isDemo) { setFunds(f => f.filter(x => !ids.includes(x.id))); return; }
        if (!(await journalWrite(`funds?id=in.(${ids.join(",")})`, { method: "DELETE" }))) return;
        setFunds(f => f.filter(x => !ids.includes(x.id)));
    };

    const handleFundImportCSV = async (rows) => {
        if (isDemo) {
            const demo = rows.map((r, i) => ({ ...r, id: Date.now() + i }));
            setFunds(f => [...f, ...demo]);
            return;
        }
        const h = supabase._h(session.access_token);
        const payload = rows.map(r => ({ ...r, user_id: session.user?.id }));
        const res = await fetch(`${SUPABASE_URL}/rest/v1/funds`, { method: "POST", headers: { ...h, Prefer: "return=minimal" }, body: JSON.stringify(payload) });
        if (!res.ok) {
            const err = await res.text();
            console.error("Bulk insert error:", err);
            throw new Error(err);
        }
        await loadFunds(session);
    };

    const handleDividendSave = async (data, existing) => {
        const payload = { ticker: data.ticker, date: data.date, amount: parseFloat(data.amount), fy: data.fy, note: data.note || "" };
        if (isDemo) {
            if (existing) setDividends(d => d.map(x => x.id === existing.id ? { ...payload, id: x.id } : x));
            else setDividends(d => [...d, { ...payload, id: Date.now() }]);
            return;
        }
        if (existing) await journalWrite(`dividends?id=eq.${existing.id}`, { method: "PATCH", body: JSON.stringify(payload) });
        else await journalWrite("dividends", { method: "POST", body: JSON.stringify({ ...payload, user_id: session.user?.id }) });
        loadDividends(session);
    };

    const handleDividendDelete = async (id, skipConfirm = false) => {
        if (!skipConfirm && !window.confirm("Delete this dividend entry?")) return;
        if (isDemo) { setDividends(d => d.filter(x => x.id !== id)); return; }
        if (!(await journalWrite(`dividends?id=eq.${id}`, { method: "DELETE" }))) return;
        setDividends(d => d.filter(x => x.id !== id));
    };

    const handleDividendImportCSV = async (rows) => {
        if (isDemo) {
            const demo = rows.map((r, i) => ({ ...r, id: Date.now() + i }));
            setDividends(d => [...d, ...demo]);
            return;
        }
        const h = supabase._h(session.access_token);
        const payload = rows.map(r => ({ ...r, user_id: session.user?.id }));
        const res = await fetch(`${SUPABASE_URL}/rest/v1/dividends`, { method: "POST", headers: { ...h, Prefer: "return=minimal" }, body: JSON.stringify(payload) });
        if (!res.ok) { const err = await res.text(); console.error("Dividend import error:", err); throw new Error(err); }
        await loadDividends(session);
    };

    const handleImportCSV = async (row) => {
        const data = { ticker: row.ticker, entry_date: row.entry_date, buy_qty: row.buy_qty, buy_price: row.buy_price, exit_date: row.exit_date || null, sell_qty: row.sell_qty || (row.exit_date && row.sell_price ? row.buy_qty : null), sell_price: row.sell_price || null };
        if (isDemo) { setTrades(t => [...t, { ...data, id: Date.now() + Math.random() }]); return; }
        const db = await supabase.db("trades", session.access_token);
        const res = await db.insert({ ...data, user_id: session.user?.id });
        if (Array.isArray(res) && res[0]) setTrades(t => [...t, res[0]]);
        else throw new Error("Insert failed");
    };


    //  NAV STRUCTURE
    const NAV_ITEMS = [
        {
            id: "dashboard", label: "Dashboard", section: "Markets",
            icon: (
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                    strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="3" y="3" width="7" height="7" />
                    <rect x="14" y="3" width="7" height="7" />
                    <rect x="3" y="14" width="7" height="7" />
                    <rect x="14" y="14" width="7" height="7" />
                </svg>
            ),
        },
        {
            id: "watchlist", label: "Watchlist", section: "Markets",
            icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><polyline points="9 22 9 12 15 12 15 22" /></svg>,
        },
        {
            id: "financial", label: "FinEdge", section: "Markets",
            icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="3" width="5" height="18" /><rect x="9.5" y="8" width="5" height="13" /><rect x="17" y="13" width="5" height="8" /></svg>,
            subItems: [
                { id: "screener", label: "Screener", description: "Filter the market with structured factor and quality rules." },
                { id: "compare", label: "Compare", description: "Put 2–4 stocks side by side: ratios, growth, ownership, RS and price." },
                { id: "fiidii", label: "FII / DII Flow", description: "Track institutional cash and derivatives participation." },
                { id: "ownership", label: "Ownership Scans", description: "Review promoter, fund, and shareholder positioning." },
                { id: "insiders", label: "Insider Activity", description: "See where promoters and directors are buying, selling and pledging." },
                { id: "investors", label: "Big Investors", description: "See what well-known investors hold, added and cut each quarter." },
                { id: "concalls", label: "Concall Search", description: "Find what companies said on earnings calls, and which topics are rising." },
                { id: "announcements", label: "Announcements", description: "Track corporate disclosures and regulatory filings in real time." },
            ],
        },
        {
            id: "technical", label: "TechEdge", section: "Markets",
            icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="22 7 13.5 15.5 8.5 10.5 2 17" /><polyline points="16 7 22 7 22 13" /></svg>,
            subItems: [
                { id: "breadth", label: "Market Breadth", description: "Read trend participation and internal market strength." },
                { id: "screens", label: "Screens", description: "Surface technical setups, breakouts, and pullbacks." },
                { id: "rotation", label: "Relative Rotations", description: "Compare leadership rotation across sector groups." },
                { id: "industries", label: "Sector Leadership", description: "Rank every industry and find the stocks leading each one." },
            ],
        },
        {
            id: "tradevault", label: "Journal", section: "My Portfolio",
            icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /></svg>,
            subItems: [
                { id: "dashboard", label: "Dashboard", description: "Total P&L, holdings, what needs attention and recent activity." },
                { id: "health", label: "Portfolio Health", description: "Concentration, trend, industry and valuation checks on what you hold." },
                { id: "trades", label: "Trade Journal", description: "Every cash trade with its plan, setup and result in R." },
                { id: "fut-trades", label: "Futures Journal", description: "Log futures trades, marked to the NSE F&O bhavcopy." },
                { id: "analytics", label: "Analytics", description: "Review win rate, expectancy, and trading patterns." },
                { id: "capital-gains", label: "Capital Gains", description: "Gains and estimated tax by financial year." },
                { id: "funds", label: "Funds & XIRR", description: "Track capital flows, cash, and return efficiency." },
                { id: "dividends", label: "Dividends", description: "Audit dividend receipts and income history." },
            ]
        },
        {
            id: "forum", label: "Forum", section: "Forum",
            icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" /></svg>,
        },
        {
            id: "learn", label: "Learn", section: "Resources",
            icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" /><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" /></svg>,
        },
    ];

    //  COMMAND PALETTE (Ctrl/⌘K) — pages come straight from NAV_ITEMS so it never goes stale.
    const SUB_BASE = { financial: "/fundamentals", technical: "/technicals", tradevault: "/journal" };
    const paletteData = paletteOpen ? {
        pages: [
            ...NAV_ITEMS.flatMap(item => item.subItems && SUB_BASE[item.id]
                ? item.subItems.map(sub => ({ label: `${item.label} \u203A ${sub.label}`, path: `${SUB_BASE[item.id]}/${sub.id}`, desc: sub.description, keywords: `${sub.label} ${item.label}` }))
                : [{ label: item.label, path: APP_ROUTE_MAP[item.id] || `/${item.id}`, desc: item.description || "", keywords: item.label }]),
            { label: "Alerts", path: "/alerts", desc: "Price and signal alerts, push notifications", keywords: "alerts notifications bell" },
            { label: "About TradeEdge", path: "/legal/about", desc: "", keywords: "about" },
            { label: "Privacy policy", path: "/legal/privacy", desc: "", keywords: "privacy legal" },
            { label: "Contact us", path: "/legal/contact", desc: "", keywords: "contact support help" },
        ],
        actions: [
            { id: "theme", label: theme !== "dark" ? "Switch to dark theme" : "Switch to light theme", hint: "Appearance", keywords: "theme dark light mode", noRecent: true },
            { id: "compare", label: "Compare stocks", hint: "FinEdge \u203A Compare", forStock: sym => `Compare ${sym} with others` },
            { id: "alert", label: "Set a price alert", hint: "Alerts", forStock: sym => `Set an alert for ${sym}` },
            session || isDemo
                ? { id: "logout", label: "Sign out", hint: "Account", noRecent: true }
                : { id: "login", label: "Log in or sign up", hint: "Account", noRecent: true },
        ],
    } : { pages: [], actions: [] };

    const goToPath = (path) => {
        clearTickerRoute();
        if (path === APP_ROUTE_MAP.learn) openLearnHome();
        applyAppRouteState(parseAppRoute(path));
    };
    const runPaletteItem = (item) => {
        if (!item) return;
        trackAction(`palette:${item.kind}`);
        if (item.kind === "stock") { navigateToTicker(item.id); return; }
        if (item.kind === "page") { goToPath(item.payload?.path || item.id); return; }
        if (item.kind === "screen") {
            const name = item.payload?.name || item.id;
            try { sessionStorage.setItem("te_scr_q", JSON.stringify({ q: name, t: Date.now() })); } catch { /* ignore */ }
            goToPath("/technicals/screens");
            window.dispatchEvent(new CustomEvent("te-screens-filter", { detail: name }));
            return;
        }
        if (item.kind === "action") {
            const [id, stock] = String(item.id).split(":");
            if (id === "theme") toggleTheme();
            else if (id === "login") setShowLoginModal(true);
            else if (id === "logout") handleLogout();
            else if (id === "compare") {
                if (stock) import("./CompareModule").then(m => m.addToCompare(stock)).catch(() => { });
                goToPath("/fundamentals/compare");
            } else if (id === "alert") {
                if (stock) openAlertDialog(stock); else goToPath("/alerts");
            }
        }
    };

    const emailDisplay = isDemo ? "demo@tradeedge.app" : (session?.user?.email || session?.email || "Guest");
    const isLight = theme === "light";
    const D = !isLight;

    // Breadcrumb
    const activeNavItem = NAV_ITEMS.find(n => n.id === productTab);
    const activeSubItem = productTab === "financial"
        ? activeNavItem?.subItems?.find(s => s.id === financialSubPage)
        : productTab === "technical"
            ? activeNavItem?.subItems?.find(s => s.id === technicalSubPage)
            : activeNavItem?.subItems?.find(s => s.id === page);
    const breadcrumb = route.kind === "ticker"
        ? ["FinSight", route.symbol]
        : activeSubItem
            ? [activeNavItem?.label, activeSubItem?.label]
            : [activeNavItem?.label];
    const activeContextLabel = breadcrumb.filter(Boolean).join(" / ") || "Workspace";
    const activeSectionLabel = activeNavItem?.section || "Workspace";
    const seoProfile = useMemo(() => getSeoProfile({
        route,
        productTab,
        financialSubPage,
        technicalSubPage,
        page,
        legalInitialTab,
    }), [route, productTab, financialSubPage, technicalSubPage, page, legalInitialTab]);

    useEffect(() => {
        const handlePopState = () => {
            retireOldPaths();
            const parsed = parseAppRoute(window.location.pathname);
            // Stock pages skip the URL effect below, so the flag would stay set and swallow the next navigation.
            // Learn moves between its own pages without touching that effect, so it must not set the flag either.
            restoringHistoryRef.current = parsed.kind === "app" && parsed.productTab !== "learn";
            setRoute(parsed);
            // Clear stale ticker state when back-navigating away from a ticker route
            if (parsed.kind === "app") {
                setTopbarSearch("");
                topbarResolvedSymRef.current = null;
                applyAppRouteState(parsed);
            }
        };
        window.addEventListener("popstate", handlePopState);
        return () => window.removeEventListener("popstate", handlePopState);
    }, [applyAppRouteState]);

    useEffect(() => {
        if (route.kind === "ticker") return;
        const nextPath = appPathFromState({ productTab, page, financialSubPage, technicalSubPage, legalInitialTab });
        if (typeof window === "undefined" || window.location.pathname === nextPath || (productTab === "learn" && isLearnPath(window.location.pathname))) {
            restoringHistoryRef.current = false;
            return;
        }
        if (restoringHistoryRef.current) {
            restoringHistoryRef.current = false;
            return;
        }
        window.history.pushState(null, "", nextPath);
        setRoute(parseAppRoute(nextPath));
    }, [route.kind, productTab, page, financialSubPage, technicalSubPage, legalInitialTab]);

    // Usage & error tracking (public.log_app_events). Runs once; page views follow the URL.
    useEffect(() => {
        initTelemetry({
            platform: (Capacitor.getPlatform && Capacitor.getPlatform()) || "web",
            version: import.meta.env.VITE_APP_VERSION || "",
        });
    }, []);
    useEffect(() => {
        setTelemetryToken(session && !isDemo ? async () => (await supabase.getValidToken()) || session?.access_token : null);
    }, [session, isDemo]);

    // Phone app: a tapped alert notification opens its page; after sign-in the push token is re-saved.
    useEffect(() => {
        listenNativePush((url) => {
            try {
                const u = new URL(url, window.location.origin);
                window.history.pushState(null, "", u.pathname + u.search);
                window.dispatchEvent(new PopStateEvent("popstate"));
            } catch { /* ignore bad url */ }
        });
    }, []);
    const sessionUserId = session?.user?.id;
    useEffect(() => {
        if (!sessionUserId || isDemo) return;
        refreshNativePush(async (token, platform) => {
            const jwt = (await supabase.getValidToken()) || session?.access_token;
            await fetch(`${SUPABASE_URL}/rest/v1/rpc/save_native_push_token`, {
                method: "POST", headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${jwt}`, "Content-Type": "application/json" },
                body: JSON.stringify({ p_token: token, p_platform: platform, p_app_version: import.meta.env.VITE_APP_VERSION || null }),
            });
        });
        // eslint-disable-next-line
    }, [sessionUserId, isDemo]);
    useEffect(() => {
        const id = setTimeout(() => trackPage(window.location.pathname), 0);   // after the URL effect above has run
        return () => clearTimeout(id);
    }, [route, productTab, page, financialSubPage, technicalSubPage, legalInitialTab]);

    useEffect(() => {
        if (route.kind !== "ticker" || !route.symbol) return;
        setProductTab("financial");
        setFinancialSubPage(STOCK_SUBPAGE);
        setTechnoFundaFilter(null);
        setTechnoFundaSource(null);
        setTopbarSearch(route.symbol);
        topbarResolvedSymRef.current = route.symbol;
    }, [route.kind, route.symbol]);

    useEffect(() => {
        updateSeoMetadata(seoProfile, theme);
    }, [seoProfile, theme]);

    useEffect(() => {
        if (!topbarSearch.trim()) {
            setTopbarSuggestions([]);
            setShowTopbarSuggestions(false);
            setActiveTopbarSuggIdx(-1);
            return;
        }
        clearTimeout(topbarSearchTimerRef.current);
        topbarSearchTimerRef.current = setTimeout(async () => {
            const results = await fetchFinancialAutocompleteSuggestions(topbarSearch);
            setTopbarSuggestions(results);
            setActiveTopbarSuggIdx(-1);
            setShowTopbarSuggestions(results.length > 0);
        }, 140);
        return () => clearTimeout(topbarSearchTimerRef.current);
    }, [topbarSearch]);

    useEffect(() => {
        if (!showTopbarSuggestions) return;
        const handlePointerDown = (event) => {
            const target = event.target;
            if (topbarSearchWrapRef.current?.contains(target)) return;
            if (topbarSearchDropdownRef.current?.contains(target)) return;
            setShowTopbarSuggestions(false);
        };
        const handleEscape = (event) => {
            if (event.key === "Escape") setShowTopbarSuggestions(false);
        };
        window.addEventListener("mousedown", handlePointerDown);
        window.addEventListener("keydown", handleEscape);
        return () => {
            window.removeEventListener("mousedown", handlePointerDown);
            window.removeEventListener("keydown", handleEscape);
        };
    }, [showTopbarSuggestions]);

    const submitTopbarSearch = async (picked = null) => {
        let selected = picked || (activeTopbarSuggIdx >= 0 ? topbarSuggestions[activeTopbarSuggIdx] : null);
        if (!selected) {
            const query = (topbarResolvedSymRef.current || topbarSearch).trim();
            if (!query) return;
            if (topbarResolvedSymRef.current) {
                selected = { sym: topbarResolvedSymRef.current, name: topbarResolvedSymRef.current };
            } else {
                const matches = topbarSuggestions.length ? topbarSuggestions : await fetchFinancialAutocompleteSuggestions(query);
                selected = matches[0] || { sym: query.toUpperCase(), name: query.toUpperCase() };
            }
        }
        topbarResolvedSymRef.current = selected.sym;
        setTopbarSearch(selected.name || selected.sym);
        setTopbarSuggestions([]);
        setShowTopbarSuggestions(false);
        // Searching from a stock keeps the page you are on, e.g. Valuation to Valuation.
        navigateToTicker(selected.sym, route.kind === "ticker" ? { page: route.page, sub: route.sub } : {});
    };

    if (checking) return (
        <>
            <style>{`body{background:${T.bg};display:flex;align-items:center;justify-content:center;height:100vh;margin:0;font-family:'IBM Plex Sans',sans-serif;color:${T.subtext};font-size:13px}`}</style>
            <div>Loading...</div>
        </>
    );

    // Dashboard always renders; login is triggered via modal from the top-nav Login button

    // Group nav items by section
    const sections = [];
    NAV_ITEMS.forEach(item => {
        const existing = sections.find(s => s.label === item.section);
        if (existing) existing.items.push(item);
        else sections.push({ label: item.section, items: [item] });
    });

    return (
        <>
            <style>{makeCSS(T)}</style>
            {sessionExpiredNotice && (
                <div
                    role="status"
                    style={{
                        position: "fixed", top: 12, left: "50%", transform: "translateX(-50%)",
                        zIndex: 10000, background: T.card ?? "#1a1a1a", color: T.text ?? "#fff",
                        border: `1px solid ${T.border ?? "#333"}`, borderRadius: 10,
                        padding: "10px 16px", fontSize: 13, fontFamily: "'IBM Plex Sans', sans-serif",
                        boxShadow: "0 8px 24px rgba(0,0,0,0.25)", maxWidth: "90vw",
                    }}
                >
                    Your session expired — you've been logged out. Please sign in again.
                </div>
            )}
            <div className="app-shell">

                {/* 
                    TOP NAVIGATION BAR
                 */}
                {paletteOpen && (
                    <Suspense fallback={null}>
                        <CommandPalette
                            T={T}
                            onClose={() => setPaletteOpen(false)}
                            pages={paletteData.pages}
                            screens={PALETTE_SCREENS}
                            actions={paletteData.actions}
                            searchStocks={fetchFinancialAutocompleteSuggestions}
                            onRun={runPaletteItem}
                        />
                    </Suspense>
                )}
                <AlertDialogHost
                    T={T}
                    session={session && !isDemo ? session : null}
                    getToken={async () => (await supabase.getValidToken()) || session?.access_token}
                    onLoginRequired={() => setShowLoginModal(true)}
                />
                <nav className="top-nav">
                    <NavSearchHotkey onPalette={() => setPaletteOpen(v => !v)} />
                    <button
                        className="top-nav-mobile-menu-btn"
                        aria-label={railCollapsed ? "Open navigation menu" : "Close navigation menu"}
                        onClick={() => {
                            if (railCollapsed) setMobileExpandedNav(productTab);
                            setRailCollapsed(c => !c);
                        }}
                    >
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
                            {railCollapsed
                                ? <><line x1="4" y1="7" x2="20" y2="7" /><line x1="4" y1="12" x2="20" y2="12" /><line x1="4" y1="17" x2="20" y2="17" /></>
                                : <><line x1="6" y1="6" x2="18" y2="18" /><line x1="18" y1="6" x2="6" y2="18" /></>}
                        </svg>
                    </button>

                    <div className="top-nav-brand">
                        <div className="top-nav-logo">
                            <div className="top-nav-logo-mark">
                                <img src={BRAND_LOGO_SRC} alt="" aria-hidden="true" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
                            </div>
                            <div className="top-nav-logo-copy">
                                <span className="top-nav-logo-text"><span className="logo-trade">TRADE</span><span className="logo-edge">EDGE</span></span>
                            </div>
                        </div>
                    </div>

                    <div className="top-nav-center">
                        <div className="top-nav-search-wrap" ref={topbarSearchWrapRef}>
                            <div className="top-nav-panel">
                                <svg className="top-nav-search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <circle cx="11" cy="11" r="7" />
                                    <path d="M20 20l-3.5-3.5" />
                                </svg>
                                <input
                                    className="top-nav-search-input"
                                    value={topbarSearch}
                                    onChange={e => {
                                        const v = e.target.value.toUpperCase();
                                        setTopbarSearch(v);
                                        topbarResolvedSymRef.current = null;
                                        if (v.trim()) setShowTopbarSuggestions(true);
                                    }}
                                    onFocus={() => {
                                        if (topbarSuggestions.length > 0) setShowTopbarSuggestions(true);
                                    }}
                                    onKeyDown={e => {
                                        if (e.key === "ArrowDown") {
                                            e.preventDefault();
                                            setActiveTopbarSuggIdx(i => Math.min(i + 1, topbarSuggestions.length - 1));
                                            setShowTopbarSuggestions(topbarSuggestions.length > 0);
                                        } else if (e.key === "ArrowUp") {
                                            e.preventDefault();
                                            setActiveTopbarSuggIdx(i => Math.max(i - 1, 0));
                                        } else if (e.key === "Enter") {
                                            e.preventDefault();
                                            submitTopbarSearch();
                                        } else if (e.key === "Escape") {
                                            setShowTopbarSuggestions(false);
                                        }
                                    }}
                                    placeholder="Search ticker or company"
                                    autoCapitalize="characters"
                                    autoComplete="off"
                                />
                                <button className="top-nav-search-action" onClick={() => submitTopbarSearch()} type="button">
                                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                                        <circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" />
                                    </svg>
                                    <span>Go</span>
                                </button>
                                <kbd className="top-nav-search-kbd" title="Press / or Ctrl+K to search">/</kbd>
                            </div>
                            {showTopbarSuggestions && topbarSuggestions.length > 0 && (
                                <div className="top-nav-search-sugg" ref={topbarSearchDropdownRef}>
                                    <div className="top-nav-search-sugg-header">Ticker Matches</div>
                                    {topbarSuggestions.map((s, i) => (
                                        <div
                                            key={`${s.sym}-${s.exchange || "any"}`}
                                            className={`top-nav-search-sugg-item${i === activeTopbarSuggIdx ? " active" : ""}`}
                                            onMouseDown={() => submitTopbarSearch(s)}
                                            onMouseEnter={() => setActiveTopbarSuggIdx(i)}
                                        >
                                            <span className="top-nav-search-sugg-dot">{(s.sym || "?").charAt(0)}</span>
                                            <div className="top-nav-search-sugg-copy">
                                                <span className="top-nav-search-sugg-title">{s.name || s.sym}</span>
                                                <span className="top-nav-search-sugg-meta">
                                                    {s.sym}
                                                </span>
                                            </div>
                                            {s.exchange && <span className="top-nav-search-sugg-exchange-badge">{s.exchange}</span>}
                                        </div>
                                    ))}
                                    <div className="top-nav-search-sugg-footer" onMouseDown={() => submitTopbarSearch()}>
                                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                                            <circle cx="11" cy="11" r="7" />
                                            <path d="M20 20l-3.5-3.5" />
                                        </svg>
                                        Open <strong>{topbarSearch.trim()}</strong>
                                    </div>
                                </div>
                            )}
                        </div>
                        <TopNavTabs
                            sections={sections}
                            productTab={productTab}
                            financialSubPage={financialSubPage}
                            technicalSubPage={technicalSubPage}
                            page={page}
                            setProductTab={setProductTab}
                            setFinancialSubPage={setFinancialSubPage}
                            setTechnicalSubPage={setTechnicalSubPage}
                            setPage={setPage}
                            setTechnoFundaFilter={setTechnoFundaFilter}
                            setTechnoFundaSource={setTechnoFundaSource}
                            clearTickerRoute={clearTickerRoute}
                            prefetchFinancialTabs={() => {
                                prefetchFiiDiiData();
                                prefetchOwnershipData();
                            }}
                            prefetchFiiDii={prefetchFiiDiiData}
                            prefetchOwnership={prefetchOwnershipData}
                            openDropdown={openDropdown}
                            setOpenDropdown={setOpenDropdown}
                            onAuthRequired={() => setShowLoginModal(true)}
                            isAuthenticated={!!(session || isDemo)}
                        />
                    </div>

                    <div className="top-nav-actions">
                        <AlertsBell
                            session={session && !isDemo ? session : null}
                            getToken={async () => (await supabase.getValidToken()) || session?.access_token}
                            onOpenAll={() => { clearTickerRoute(); setProductTab("alerts"); }}
                            onTickerClick={(sym) => navigateToTicker(sym)}
                            onLoginRequired={() => setShowLoginModal(true)}
                        />
                        <button
                            type="button"
                            className="theme-toggle-btn"
                            onClick={toggleTheme}
                            aria-label={isLight ? "Switch to dark theme" : "Switch to light theme"}
                            title={isLight ? "Switch to dark theme" : "Switch to light theme"}
                        >
                            {isLight ? <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" /></svg> : <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" /></svg>}
                        </button>
                        {isDemo && (
                            <div className="demo-banner">
                                <svg width="9" height="9" viewBox="0 0 24 24" fill="currentColor"><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z" /></svg>
                                Demo
                            </div>
                        )}
                        {session || isDemo ? (
                            <>
                                {/* Profile popup */}
                                {showProfileMenu && (
                                    <>
                                        <div style={{ position: "fixed", inset: 0, zIndex: 9998 }} onClick={() => setShowProfileMenu(false)} />
                                        <TopNavProfilePopup
                                            emailDisplay={emailDisplay}
                                            isDemo={isDemo}
                                            isLight={isLight}
                                            toggleTheme={toggleTheme}
                                            handleLogout={handleLogout}
                                            setShowProfileMenu={setShowProfileMenu}
                                            onDeleteAccount={openDeleteAccount}
                                        />
                                    </>
                                )}
                                {/* User avatar icon */}
                                <div
                                    className={`top-nav-user-chip${showProfileMenu ? " open" : ""}`}
                                    onClick={() => setShowProfileMenu(m => !m)}
                                >
                                    <div className="top-nav-user-avatar">{emailDisplay[0].toUpperCase()}</div>
                                    <svg
                                        width="12" height="12" viewBox="0 0 24 24" fill="none"
                                        stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"
                                        style={{
                                            opacity: 0.6,
                                            transform: showProfileMenu ? 'rotate(180deg)' : 'none',
                                            transition: 'transform 0.2s ease'
                                        }}
                                    >
                                        <polyline points="6 9 12 15 18 9" />
                                    </svg>
                                </div>
                            </>
                        ) : (
                            /* Login button shown when not authenticated */
                            <button
                                onClick={() => setShowLoginModal(true)}
                                style={{
                                    display: "flex",
                                    alignItems: "center",
                                    gap: 7,
                                    padding: "7px 16px",
                                    background: D ? "#2563eb" : "#1e3a63",
                                    border: "none",
                                    borderRadius: 6,
                                    color: "#fff",
                                    fontSize: 13,
                                    fontWeight: 600,
                                    fontFamily: "inherit",
                                    cursor: "pointer",
                                    boxShadow: "0 2px 8px rgba(30,58,99,0.25)",
                                    transition: "opacity .15s, transform .1s",
                                    whiteSpace: "nowrap",
                                }}
                                onMouseOver={e => e.currentTarget.style.opacity = ".88"}
                                onMouseOut={e => e.currentTarget.style.opacity = "1"}
                            >
                                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                                    <circle cx="12" cy="8" r="4" />
                                    <path d="M4 20c0-4 3.6-7 8-7s8 3 8 7" />
                                </svg>
                                Login
                            </button>
                        )}
                    </div>
                </nav>

                {/* Mobile full-screen nav drawer */}
                <div className={`top-nav-mobile-drawer${!railCollapsed ? " open" : ""}${mobileDrawerView === "settings" ? " is-settings" : ""}`}>
                    {mobileDrawerView === "nav" && (<div className="tnm-nav">
                    <button type="button" className="tnm-quick" onClick={() => { setRailCollapsed(true); setPaletteOpen(true); }}>
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
                        <span>Jump to a page, stock or screen</span>
                    </button>
                    {isDemo && (
                        <div style={{ padding: "10px 18px" }}>
                            <div className="demo-banner" style={{ display: "inline-flex" }}>
                                <svg width="9" height="9" viewBox="0 0 24 24" fill="currentColor"><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z" /></svg>
                                Demo Mode
                            </div>
                        </div>
                    )}
                    {sections.map((section, si) => (
                        <div key={section.label}>
                            {si > 0 && <div className="top-nav-mobile-sep" />}
                            <div className="top-nav-mobile-section-label">{section.label}</div>
                            {section.items.map(item => (
                                <div key={item.id}>
                                    <div
                                        className={`top-nav-mobile-item${productTab === item.id ? " active" : ""}`}
                                        onClick={() => {
                                            if (item.soon) return;
                                            // Protected tab guard for mobile
                                            if (!(session || isDemo) && PROTECTED_TABS.has(item.id)) {
                                                setRailCollapsed(true);
                                                setShowLoginModal(true);
                                                return;
                                            }
                                            // Tapping an already-expanded group just collapses it
                                            if (item.subItems && mobileExpandedNav === item.id) {
                                                setMobileExpandedNav(null);
                                                return;
                                            }
                                            if (item.subItems) setMobileExpandedNav(item.id);
                                            clearTickerRoute();
                                            if (item.id === "learn") openLearnHome();
                                            setProductTab(item.id);
                                            if (item.id === "financial") {
                                                prefetchFiiDiiData();
                                                prefetchOwnershipData();
                                            }
                                            if (item.id === "financial" && financialSubPage === STOCK_SUBPAGE) {
                                                setFinancialSubPage(item.subItems?.[0]?.id || "screener");
                                            }
                                            if (!item.subItems) setRailCollapsed(true);
                                        }}
                                    >
                                        <span className="top-nav-mobile-item-icon">{item.icon}</span>
                                        {item.label}
                                        {item.subItems && <svg style={{ marginLeft: "auto", opacity: .4, transition: "transform .2s ease", transform: mobileExpandedNav === item.id ? "rotate(180deg)" : "none" }} width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="6 9 12 15 18 9" /></svg>}
                                    </div>
                                    {item.subItems && mobileExpandedNav === item.id && item.subItems.map(sub => (
                                        <div
                                            key={sub.id}
                                            className={`top-nav-mobile-sub${item.id === "financial" ? (financialSubPage === sub.id ? " active" : "")
                                                : item.id === "technical" ? (technicalSubPage === sub.id ? " active" : "")
                                                    : page === sub.id ? " active" : ""
                                                }`}
                                            onClick={() => {
                                                clearTickerRoute();
                                                if (item.id === "financial") {
                                                    setFinancialSubPage(sub.id);
                                                    if (sub.id === "fiidii") prefetchFiiDiiData();
                                                    if (sub.id === "ownership") prefetchOwnershipData();
                                                    if (sub.id !== "screener") { setTechnoFundaFilter(null); setTechnoFundaSource(null); }
                                                }
                                                else if (item.id === "technical") { setTechnicalSubPage(sub.id); if (sub.id === "rotation") warmSectorRotation(); if (sub.id === "industries") warmIndustryRotation(); }
                                                else setPage(sub.id);
                                                setRailCollapsed(true);
                                            }}
                                        >
                                            <span style={{ width: 4, height: 4, borderRadius: "50%", background: "currentColor", opacity: .5, flexShrink: 0 }} />
                                            {sub.label}
                                        </div>
                                    ))}
                                </div>
                            ))}
                            {section.label === "My Portfolio" && (
                                <div
                                    className={`top-nav-mobile-item${productTab === "alerts" ? " active" : ""}`}
                                    onClick={() => {
                                        if (!(session || isDemo)) { setRailCollapsed(true); setShowLoginModal(true); return; }
                                        clearTickerRoute(); setProductTab("alerts"); setRailCollapsed(true);
                                    }}
                                >
                                    <span className="top-nav-mobile-item-icon"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.73 21a2 2 0 0 1-3.46 0" /></svg></span>
                                    Alerts
                                </div>
                            )}
                        </div>
                    ))}
                    </div>)}

                    {mobileDrawerView === "nav" && (
                        <div className="tnm-foot">
                            {session || isDemo ? (
                                <button type="button" className="tnm-account" onClick={() => setMobileDrawerView("settings")} aria-label="Account and settings">
                                    <span className="tnm-avatar">{emailDisplay[0].toUpperCase()}</span>
                                    <span className="tnm-account-txt">
                                        <span className="tnm-account-name">{emailDisplay}</span>
                                        <span className="tnm-account-sub">{isDemo ? "Demo mode · Settings" : "Account & settings"}</span>
                                    </span>
                                    <span className="tnm-gear" aria-hidden="true"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" /></svg></span>
                                </button>
                            ) : (
                                <div className="tnm-guest">
                                    <button type="button" className="tnm-login" onClick={() => { setShowLoginModal(true); setRailCollapsed(true); }}>
                                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="8" r="4" /><path d="M4 20c0-4 3.6-7 8-7s8 3 8 7" /></svg>
                                        Log in or sign up
                                    </button>
                                    <button type="button" className="tnm-icon-btn" onClick={() => setMobileDrawerView("settings")} aria-label="Settings" title="Settings"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" /></svg></button>
                                </div>
                            )}
                        </div>
                    )}

                    {mobileDrawerView === "settings" && (
                        <div className="tnm-settings">
                            <div className="tnm-set-head">
                                <button type="button" className="tnm-back" onClick={() => setMobileDrawerView("nav")} aria-label="Back to menu">
                                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M15 6l-6 6 6 6" /></svg>
                                    Menu
                                </button>
                                <span className="tnm-set-title">Settings</span>
                            </div>

                            {(session || isDemo) && (
                                <div className="tnm-profile">
                                    <span className="tnm-avatar lg">{emailDisplay[0].toUpperCase()}</span>
                                    <span className="tnm-account-txt">
                                        <span className="tnm-account-name">{emailDisplay}</span>
                                        <span className="tnm-account-sub">{isDemo ? "Demo account" : "Signed in"}</span>
                                    </span>
                                </div>
                            )}

                            <div className="tnm-group-label">Appearance</div>
                            <div className="tnm-card">
                                <div className="tnm-seg" role="radiogroup" aria-label="Theme">
                                    <button type="button" role="radio" aria-checked={isLight} className={isLight ? "on" : ""} onClick={() => { if (!isLight) toggleTheme(); }}><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" /></svg>Light</button>
                                    <button type="button" role="radio" aria-checked={!isLight} className={!isLight ? "on" : ""} onClick={() => { if (isLight) toggleTheme(); }}><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" /></svg>Dark</button>
                                </div>
                            </div>

                            {(session || isDemo) && (<>
                                <div className="tnm-group-label">Notifications</div>
                                <div className="tnm-card">
                                    <button type="button" className="tnm-row" onClick={() => { clearTickerRoute(); setProductTab("alerts"); setRailCollapsed(true); }}>
                                        <span className="tnm-row-ico"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.73 21a2 2 0 0 1-3.46 0" /></svg></span>
                                        <span className="tnm-row-txt">Alerts & push notifications<small>Manage alerts and phone notifications</small></span>
                                        <svg className="tnm-chev" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 6l6 6-6 6" /></svg>
                                    </button>
                                </div>
                            </>)}

                            <div className="tnm-group-label">About</div>
                            <div className="tnm-card">
                                {[["about", "About TradeEdge"], ["disclaimer", "Disclaimer"], ["privacy", "Privacy policy"], ["terms", "Terms of use"], ["contact", "Contact us"]].map(([id, label]) => (
                                    <button key={id} type="button" className="tnm-row" onClick={() => { openLegal(id); setRailCollapsed(true); }}>
                                        <span className="tnm-row-ico"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6" /></svg></span>
                                        <span className="tnm-row-txt">{label}</span>
                                        <svg className="tnm-chev" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 6l6 6-6 6" /></svg>
                                    </button>
                                ))}
                            </div>

                            {(session || isDemo) ? (<>
                                <div className="tnm-group-label">Account</div>
                                <div className="tnm-card">
                                    <button type="button" className="tnm-row" onClick={() => { handleLogout(); setRailCollapsed(true); }}>
                                        <span className="tnm-row-ico"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><polyline points="16 17 21 12 16 7" /><line x1="21" y1="12" x2="9" y2="12" /></svg></span>
                                        <span className="tnm-row-txt">Sign out</span>
                                    </button>
                                    {session && !isDemo && (
                                        <button type="button" className="tnm-row danger" onClick={() => { openDeleteAccount(); setRailCollapsed(true); }}>
                                            <span className="tnm-row-ico"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /><path d="M10 11v6M14 11v6" /></svg></span>
                                            <span className="tnm-row-txt">Delete account<small>Permanently removes your account and data</small></span>
                                            <svg className="tnm-chev" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 6l6 6-6 6" /></svg>
                                        </button>
                                    )}
                                </div>
                            </>) : (
                                <button type="button" className="tnm-login" style={{ margin: "18px 14px 0" }} onClick={() => { setShowLoginModal(true); setRailCollapsed(true); }}>
                                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="8" r="4" /><path d="M4 20c0-4 3.6-7 8-7s8 3 8 7" /></svg>
                                    Log in or sign up
                                </button>
                            )}
                            <div className="tnm-legal">{"\u00A9"} {new Date().getFullYear()} TradeEdge · Not SEBI registered</div>
                        </div>
                    )}
                </div>

                {/* 
                    MAIN CONTENT AREA
                 */}
                <div className="main-area">

                    {/*  TOP COMMAND BAR  */}
                    <div className="top-bar">
                        <div className="top-breadcrumb">
                            <span>TradeEdge</span>
                            {breadcrumb.map((crumb, i) => (
                                <Fragment key={i}>
                                    <span className="top-breadcrumb-sep">&gt;</span>
                                    <span className={i === breadcrumb.length - 1 ? "top-breadcrumb-current" : ""}>{crumb}</span>
                                </Fragment>
                            ))}
                        </div>

                        <div className="top-bar-actions">
                        </div>
                    </div>

                    {/*  MODULE CONTENT  */}
                    <div className="content-area">
                    <OpenTickerContext.Provider value={navigateToTicker}>
                    <Suspense fallback={<PageLoading T={T} />}>

                        {productTab === "delete-account" ? (
                            <DeleteAccountPage
                                T={T}
                                session={session}
                                isDemo={isDemo}
                                onConfirmDelete={handleDeleteAccount}
                                onDone={() => { handleLogout(); setPreviousState(null); }}
                                onCancel={closeLegal}
                                onLoginRequired={() => setShowLoginModal(true)}
                            />
                        ) : productTab === "disclaimer" ? (
                            <LegalPage T={T} initialTab={legalInitialTab} onClose={closeLegal} />
                        ) : route.kind === "ticker" ? (
                                <PremiumTickerDashboard
                                    symbol={route.symbol}
                                    page={route.page}
                                    sub={route.sub}
                                    T={T}
                                    onNavigate={navigateStockPage}
                                    onSelectTicker={(sym) => navigateToTicker(sym, { push: true })}
                                    onSetAlert={openAlertDialog}
                                />
                        ) : (
                            <>

                                {/* JOURNAL MODULE */}
                                {productTab === "tradevault" && (
                                    !session ? (
                                        <div className="journal-layout">
                                            <main className="journal-main">
                                                <div className="journal-main-inner">
                                                    <JournalLandingPromo T={T} onLogin={() => setShowLoginModal(true)} />
                                                </div>
                                            </main>
                                        </div>
                                    ) : (
                                        <ModuleErrorBoundary
                                            T={T}
                                            moduleName="Journal"
                                            resetKey={`journal-${page}-${theme}`}
                                            onRecover={() => { setProductTab(SAFE_PRODUCT_TAB); setPage("dashboard"); }}
                                        >
                                            <QuoteContext.Provider value={{ quotes, setQuotes }}>
                                                <Suspense fallback={<PageLoading T={T} />}>
                                                    <JournalSuite
                                                        T={T}
                                                        session={session}
                                                        isDemo={isDemo}
                                                        page={page}
                                                        onNavigate={setPage}
                                                        getToken={async () => (await supabase.getValidToken()) || session?.access_token}
                                                        trades={trades}
                                                        tradeRows={journalTradeRows}
                                                        journal={{ ready: jReady, tags: jTags, entries: jEntries }}
                                                        funds={funds}
                                                        dividends={dividends}
                                                        ui={JOURNAL_UI}
                                                        onOpenStock={(sym) => navigateToTicker(sym)}
                                                        onAddTrade={() => setModal({ mode: "add" })}
                                                        onEditTrade={t => setModal({ mode: "edit", trade: t })}
                                                        onDeleteTrade={handleDelete}
                                                        onImportTrade={handleImportCSV}
                                                        onSaveFund={handleFundSave}
                                                        onDeleteFund={handleFundDelete}
                                                        onBulkDeleteFunds={handleFundBulkDelete}
                                                        onImportFunds={handleFundImportCSV}
                                                        onSaveDividend={handleDividendSave}
                                                        onDeleteDividend={handleDividendDelete}
                                                        onImportDividends={handleDividendImportCSV}
                                                    />
                                                </Suspense>
                                            </QuoteContext.Provider>
                                        </ModuleErrorBoundary>
                                    )
                                )}

                                {/* WATCHLIST */}
                                {/* DASHBOARD */}
                                {productTab === "dashboard" && (
                                    <ModuleErrorBoundary
                                        T={T}
                                        moduleName="Market Dashboard"
                                        resetKey={`dashboard-${theme}`}
                                        onRecover={() => { setProductTab(SAFE_PRODUCT_TAB); setPage("dashboard"); }}
                                    >
                                        <StockDashboard
                                            T={T}
                                            userToken={session?.access_token}
                                            onLogin={() => setShowLoginModal(true)}
                                            onNavigate={(tab, sub) => {
                                                if (tab === "technical") {
                                                    setProductTab("technical");
                                                    if (sub) setTechnicalSubPage(sub);
                                                } else if (tab === "financial") {
                                                    setProductTab("financial");
                                                    if (sub) setFinancialSubPage(sub);
                                                } else if (tab === "watchlist") {
                                                    setProductTab("watchlist");
                                                } else if (tab === "tradevault") {
                                                    setProductTab("tradevault");
                                                    if (sub) setPage(sub);
                                                } else if (tab === "learn") {
                                                    setProductTab("learn");
                                                }
                                            }}
                                        />
                                    </ModuleErrorBoundary>
                                )}
                                {productTab === "watchlist" && (
                                    !session ? (
                                        <div className="tab-promo-shell">
                                            <div className="tab-promo-shell-inner">
                                                <WatchlistLandingPromo T={T} onLogin={() => setShowLoginModal(true)} />
                                            </div>
                                        </div>
                                    ) : (
                                        <ModuleErrorBoundary
                                            T={T}
                                            moduleName="Watchlist"
                                            resetKey={`watchlist-${theme}`}
                                            onRecover={() => { setProductTab(SAFE_PRODUCT_TAB); setPage("dashboard"); }}
                                        >
                                            <WatchlistDashboard
                                                T={T}
                                                session={session}
                                                darkMode={theme === "dark"}
                                                onToggleDark={toggleTheme}
                                                onNavigateToScreen={(screenName) => {
                                                    setTechnicalSubPage("screens");
                                                    setProductTab("technical");
                                                    window.__wl_openScreen = screenName;
                                                }}
                                                onTechnoFunda={({ label, tickers }) => {
                                                    handleTechnoFundaScan({ label, tickers }, "watchlist");
                                                }}
                                            />
                                        </ModuleErrorBoundary>
                                    )
                                )}

                                {/* FUNDAMENTALS */}
                                {productTab === "financial" && (
                                    <div style={{ display: "flex", flex: 1, overflow: "hidden", background: T.bg, flexDirection: "column", minHeight: 0, position: "relative" }}>
                                        {!FINANCIAL_ROUTE_SEGMENTS.has(financialSubPage) || financialSubPage === "screener" ? (
                                            <div style={{ display: "flex", flex: 1, minHeight: 0, overflow: "hidden", flexDirection: "column", width: "100%" }}>
                                                <ScreenerPro
                                                    T={T}
                                                    session={session}
                                                    tickerFilter={technoFundaFilter?.tickers || null}
                                                    technoFundaLabel={technoFundaFilter?.label || null}
                                                    onClearTickerFilter={() => { setTechnoFundaFilter(null); setTechnoFundaSource(null); }}
                                                    onBack={technoFundaFilter ? () => {
                                                        setTechnoFundaFilter(null);
                                                        setTechnoFundaSource(null);
                                                        setFinancialSubPage(DEFAULT_APP_STATE.financialSubPage);
                                                        if (technoFundaSource === "watchlist") {
                                                            setProductTab("watchlist");
                                                        } else {
                                                            setProductTab("technical");
                                                            setTechnicalSubPage("screens");
                                                        }
                                                    } : null}
                                                />
                                            </div>
                                        ) : null}
                                        {financialSubPage === "compare" && (
                                            <div style={{ display: "flex", flex: 1, minHeight: 0, overflow: "hidden", width: "100%" }}>
                                                <ModuleErrorBoundary T={T} moduleName="Compare">
                                                    <CompareModule T={T} />
                                                </ModuleErrorBoundary>
                                            </div>
                                        )}
                                        {financialSubPage === "fiidii" && (
                                            <div style={{ display: "flex", flex: 1, minHeight: 0, overflow: "hidden", width: "100%", justifyContent: "center" }}>
                                                <FiiDiiModule T={T} />
                                            </div>
                                        )}
                                        {financialSubPage === "ownership" && (
                                            <div style={{ display: "flex", flex: 1, minHeight: 0, overflow: "hidden", width: "100%" }}>
                                                <OwnershipScansModule T={T} />
                                            </div>
                                        )}
                                        {financialSubPage === "insiders" && (
                                            <div style={{ display: "flex", flex: 1, minHeight: 0, overflow: "hidden", width: "100%" }}>
                                                <ModuleErrorBoundary T={T} moduleName="Insider Activity">
                                                    <InsiderMarket T={T} />
                                                </ModuleErrorBoundary>
                                            </div>
                                        )}
                                        {financialSubPage === "investors" && (
                                            <div style={{ display: "flex", flex: 1, minHeight: 0, overflow: "hidden", width: "100%" }}>
                                                <ModuleErrorBoundary T={T} moduleName="Big Investors">
                                                    <BigInvestorsModule
                                                        T={T}
                                                        session={session && !isDemo ? session : null}
                                                        getToken={async () => (await supabase.getValidToken()) || session?.access_token}
                                                        onTickerClick={(sym) => navigateToTicker(sym)}
                                                        onLoginRequired={() => setShowLoginModal(true)}
                                                    />
                                                </ModuleErrorBoundary>
                                            </div>
                                        )}
                                        {financialSubPage === "concalls" && (
                                            <div style={{ display: "flex", flex: 1, minHeight: 0, overflow: "hidden", width: "100%" }}>
                                                <ModuleErrorBoundary T={T} moduleName="Concall Search">
                                                    <ConcallSearch T={T} onTickerClick={(sym) => navigateToTicker(sym, { page: "documents" })} />
                                                </ModuleErrorBoundary>
                                            </div>
                                        )}
                                        {financialSubPage === "announcements" && (
                                            <div style={{ display: "flex", flex: 1, minHeight: 0, overflow: "hidden", width: "100%" }}>
                                                <AnnouncementsModule T={T} />
                                            </div>
                                        )}

                                    </div>
                                )}

                                {/* TECHNICALS */}
                                {productTab === "technical" && (
                                    <TechnicalAnalyticsModule T={T} subPage={technicalSubPage} onTechnoFundaScan={handleTechnoFundaScan} />
                                )}

                                {/* ALERTS */}
                                {productTab === "alerts" && (
                                    <ModuleErrorBoundary
                                        T={T}
                                        moduleName="Alerts"
                                        resetKey={`alerts-${theme}`}
                                        onRecover={() => { setProductTab(SAFE_PRODUCT_TAB); setPage("dashboard"); }}
                                    >
                                        <AlertsPage
                                            T={T}
                                            session={session && !isDemo ? session : null}
                                            getToken={async () => (await supabase.getValidToken()) || session?.access_token}
                                            onTickerClick={(sym) => navigateToTicker(sym)}
                                            onLoginRequired={() => setShowLoginModal(true)}
                                        />
                                    </ModuleErrorBoundary>
                                )}

                                {/* COMMUNITY FORUM */}
                                {productTab === "forum" && (
                                    <ModuleErrorBoundary
                                        T={T}
                                        moduleName="Community"
                                        resetKey={`forum-${theme}`}
                                        onRecover={() => { setProductTab(SAFE_PRODUCT_TAB); setPage("dashboard"); }}
                                    >
                                        <QuoteContext.Provider value={{ quotes, setQuotes }}>
                                            <ForumModule
                                                T={T}
                                                session={session}
                                                getToken={() => supabase.getValidToken()}
                                                onTickerClick={(symbol) => navigateToTicker(symbol)}
                                                onLoginRequired={() => setShowLoginModal(true)}
                                            />
                                        </QuoteContext.Provider>
                                    </ModuleErrorBoundary>
                                )}

                                {/* LEARN */}
                                {productTab === "learn" && (
                                    <ModuleErrorBoundary
                                        T={T}
                                        moduleName="Learn"
                                        resetKey={`learn-${theme}`}
                                        onRecover={() => { setProductTab(SAFE_PRODUCT_TAB); setPage("dashboard"); }}
                                    >
                                        <Suspense fallback={<div style={{ flex: 1, background: T.surface }} />}>
                                            <LearnModule T={T} onPageView={trackPage} />
                                        </Suspense>
                                    </ModuleErrorBoundary>
                                )}

                            </>
                        )}

                    </Suspense>
                    </OpenTickerContext.Provider>
                    </div>

                    {/*  PERSISTENT FOOTER  */}
                    <div className="persistent-footer" style={{
                        flexShrink: 0,
                        padding: "6px 20px",
                        background: T.surface,
                        borderTop: `1px solid ${T.border}`,
                        paddingBottom: `calc(6px + env(safe-area-inset-bottom, 0px))`,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                        flexWrap: "wrap",
                    }}>
                        {/* Left: copyright */}
                        <span style={{ fontSize: 11, color: T.subtext, opacity: .55, whiteSpace: "nowrap" }}>
                            {"\u00A9"} {new Date().getFullYear()} TradeEdge {"\u00B7"} Not SEBI registered
                        </span>
                        {/* Right: links */}
                        <div style={{ display: "flex", alignItems: "center", gap: 0, flexWrap: "wrap" }}>
                            {[
                                { label: "About", tabId: "about", href: "/legal/about" },
                                { label: "Disclaimer", tabId: "disclaimer", href: "/legal/disclaimer" },
                                { label: "Privacy", tabId: "privacy", href: "/legal/privacy" },
                                { label: "Terms", tabId: "terms", href: "/legal/terms" },
                                { label: "Contact Us", tabId: "contact", href: "/legal/contact" },
                                { label: "Delete Account", tabId: "delete-account", href: "/delete-account" },
                            ].map((link, i) => (
                                <span key={link.label} style={{ display: "flex", alignItems: "center" }}>
                                    {i > 0 && <span style={{ fontSize: 11, color: T.border, margin: "0 5px", userSelect: "none" }}>{"\u00B7"}</span>}
                                    <a
                                        href={link.href}
                                        onClick={(event) => {
                                            event.preventDefault();
                                            if (link.tabId === "delete-account") openDeleteAccount();
                                            else openLegal(link.tabId);
                                        }}
                                        style={{ fontSize: 11, color: T.accent, cursor: "pointer", padding: 0, fontFamily: "inherit", fontWeight: 500, opacity: .85, textDecoration: "none" }}
                                    >{link.label}</a>
                                </span>
                            ))}
                        </div>
                    </div>
                </div>
            </div>

            {modal && <TradeModal trade={modal.mode === "edit" ? modal.trade : null} journal={{ ready: jReady, tags: jTags, entryCtx: modal.mode === "edit" ? jnlCtxFromEntry(jEntries[modal.trade.id]) : null, createTag: handleCreateTag }} onClose={() => setModal(null)} onSave={handleSave} T={T} />}

            {/* Login Modal — shown when user clicks Login in the top nav */}
            {showLoginModal && (
                <LoginModal
                    onClose={() => setShowLoginModal(false)}
                    onLogin={(res) => { handleLogin(res); setShowLoginModal(false); }}
                    theme={theme}
                />
            )}
        </>
    );
}
