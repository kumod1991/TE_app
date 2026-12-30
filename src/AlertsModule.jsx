/*
 * AlertsModule.jsx — TradeEdge price & signal alerts
 *
 *  export default AlertsPage   full page at /alerts (list, activity feed, create/edit)
 *  export AlertsBell           header bell: unread badge + recent activity dropdown
 *  export AlertDialog          create / edit dialog (opened anywhere via openAlertDialog)
 *  export openAlertDialog(t)   fire-and-forget helper: opens the dialog for ticker t
 *
 * Backend: alerts_backend.sql (user_alerts, alert_events, evaluate_user_alerts()).
 * Alerts are checked once each trading day after the close, against stock_analytics.
 * Insider alerts (insider_alerts.sql) are checked when fetch_nse_insider.py saves new filings.
 */
import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { createPortal } from "react-dom";

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;
const SANS = "'IBM Plex Sans', -apple-system, BlinkMacSystemFont, sans-serif";
const MONO = "'IBM Plex Mono', monospace";
const CHANGED = "te:alerts-changed";
const OPEN = "te:new-alert";
const SNAP_COLS = "ticker,name,close,rs_rating,trend,sma50,sma200,pct_from_high,rel_vol";
const VAPID_PUBLIC_KEY = import.meta.env.VITE_VAPID_PUBLIC_KEY || "";
const SW_URL = "/te-sw.js";
const SW_SCOPE = "/te-push/";

/* ── Helpers ─────────────────────────────────────────────────────────────── */
const inr = (v, d = 2) => (v == null || !Number.isFinite(+v) ? "—" : "₹" + (+v).toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d }));
const num = (v, d = 1) => (v == null || !Number.isFinite(+v) ? "—" : (+v).toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d }));
const stageLabel = (s) => ({ stage1: "Stage 1 · Base", stage2: "Stage 2 · Uptrend", stage3: "Stage 3 · Top", stage4: "Stage 4 · Downtrend" }[String(s || "").toLowerCase()] || "—");
const roundPrice = (v) => { if (!(v > 0)) return ""; const step = v >= 1000 ? 10 : v >= 100 ? 5 : v >= 10 ? 0.5 : 0.05; return String(+(Math.round(v / step) * step).toFixed(2)); };
function timeAgo(iso) {
    const s = (Date.now() - new Date(iso).getTime()) / 1000;
    if (s < 60) return "just now";
    if (s < 3600) return `${Math.floor(s / 60)}m ago`;
    if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
    if (s < 7 * 86400) return `${Math.floor(s / 86400)}d ago`;
    return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}
function withAlpha(c, a) {
    if (!c || typeof c !== "string") return `rgba(15,23,42,${a})`;
    if (c.startsWith("#")) { let h = c.slice(1); if (h.length === 3) h = h.split("").map(x => x + x).join(""); const n = parseInt(h.slice(0, 6), 16); return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`; }
    if (c.startsWith("rgba")) return c.replace(/rgba\(([^,]+),([^,]+),([^,]+),[^)]+\)/, `rgba($1,$2,$3,${a})`);
    if (c.startsWith("rgb(")) return c.replace("rgb(", "rgba(").replace(")", `,${a})`);
    return c;
}
const isDark = (T) => { const h = String(T?.bg || "#fff").replace("#", ""); if (h.length < 6) return false; const n = parseInt(h.slice(0, 6), 16); return (((n >> 16) & 255) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000 < 110; };

export function openAlertDialog(ticker, kind) {      // kind is optional: preselects a condition, e.g. "insider_buy"
    try { window.dispatchEvent(new CustomEvent(OPEN, { detail: { ticker: ticker || "", kind: typeof kind === "string" ? kind : "" } })); } catch { /* old browsers */ }
}
const notifyChanged = () => { try { window.dispatchEvent(new Event(CHANGED)); } catch { /* ignore */ } };

/* ── API ─────────────────────────────────────────────────────────────────── */
function useApi(getToken) {
    return useMemo(() => {
        async function call(path, { method = "GET", body, headers = {}, raw = false } = {}) {
            const tok = (getToken && (await getToken())) || SUPABASE_ANON_KEY;
            const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
                method,
                headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${tok}`, "Content-Type": "application/json", ...headers },
                body: body === undefined ? undefined : JSON.stringify(body),
            });
            if (!res.ok) {
                let msg = `Request failed (${res.status})`;
                try { const j = await res.json(); msg = j.message || j.hint || msg; } catch { /* not JSON */ }
                if (/user_alerts_insider_params_ok/.test(msg)) msg = "Enter a value above zero, and at least 2 people for insiders buying together.";
                else if (/user_alerts\w*_check/.test(msg)) msg = "Insider alerts aren't set up on the server yet.";
                else if (/user_alerts_params_ok/.test(msg)) msg = "Enter a value greater than zero.";
                throw new Error(msg);
            }
            if (raw) return res;
            const t = await res.text();
            return t ? JSON.parse(t) : null;
        }
        return {
            listAlerts: () => call("user_alerts?select=*&order=created_at.desc"),
            createAlert: (b) => call("user_alerts", { method: "POST", body: b, headers: { Prefer: "return=representation" } }),
            updateAlert: (id, p) => call(`user_alerts?id=eq.${id}`, { method: "PATCH", body: p, headers: { Prefer: "return=representation" } }),
            deleteAlert: (id) => call(`user_alerts?id=eq.${id}`, { method: "DELETE" }),
            listEvents: (limit = 40) => call(`alert_events?select=*&order=created_at.desc&limit=${limit}`),
            unreadCount: async () => {
                const r = await call("alert_events?select=id&read_at=is.null", { raw: true, headers: { Prefer: "count=exact", Range: "0-0" } });
                const m = (r.headers.get("content-range") || "").match(/\/(\d+)/);
                return m ? +m[1] : 0;
            },
            markRead: (ids) => call("rpc/mark_alert_events_read", { method: "POST", body: { p_ids: ids || null } }),
            getPrefs: () => call("user_notification_prefs?select=push_enabled").then(r => (r && r[0]) || { push_enabled: true }),
            savePrefs: (p) => call("user_notification_prefs?on_conflict=user_id", { method: "POST", body: p, headers: { Prefer: "resolution=merge-duplicates,return=minimal" } }),
            saveSub: (sub, ua) => call("rpc/save_web_push_subscription", { method: "POST", body: { p_endpoint: sub.endpoint, p_p256dh: sub.keys.p256dh, p_auth: sub.keys.auth, p_user_agent: ua || null } }),
            deleteSub: (endpoint) => call(`web_push_subscriptions?endpoint=eq.${encodeURIComponent(endpoint)}`, { method: "DELETE" }),
            sendTest: async () => {
                const tok = (getToken && (await getToken())) || "";
                const res = await fetch(`${SUPABASE_URL}/functions/v1/deliver-alerts`, {
                    method: "POST",
                    headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${tok}`, "Content-Type": "application/json" },
                    body: JSON.stringify({ mode: "test" }),
                });
                const j = await res.json().catch(() => ({}));
                if (!res.ok) throw new Error(j.error || `Test failed (${res.status})`);
                return j;
            },
            snapshot: (t) => call(`stock_analytics?ticker=eq.${encodeURIComponent(t)}&select=${SNAP_COLS}`).then(r => (r && r[0]) || null),
            snapshots: (ts) => (ts.length ? call(`stock_analytics?ticker=in.(${ts.map(encodeURIComponent).join(",")})&select=${SNAP_COLS}`) : Promise.resolve([])),
            insiderStatus: (ts) => (ts.length ? call("rpc/get_insider_alert_status", { method: "POST", body: { p_tickers: ts } }) : Promise.resolve([])).then(r => Object.fromEntries((r || []).map(x => [x.ticker, x]))).catch(() => ({})),
            search: (q) => {
                const s = q.replace(/[^A-Za-z0-9&\-. ]/g, "").trim();
                if (!s) return Promise.resolve([]);
                return call(`stock_analytics?or=(ticker.ilike.${encodeURIComponent(s + "*")},name.ilike.${encodeURIComponent("*" + s + "*")})&select=ticker,name,close&order=market_cap_cr.desc.nullslast&limit=8`);
            },
        };
    }, [getToken]);
}

/* ── Alert kinds ─────────────────────────────────────────────────────────── */
const KINDS = {
    price_above:        { group: "Price",    label: "Price rises to",            unit: "₹", input: "price", def: s => roundPrice(s.close * 1.05) },
    price_below:        { group: "Price",    label: "Price falls to",            unit: "₹", input: "price", def: s => roundPrice(s.close * 0.95) },
    move_up_pct:        { group: "Price",    label: "Gains % from today",        unit: "%", input: "pct", def: () => "10" },
    move_down_pct:      { group: "Price",    label: "Drops % from today",        unit: "%", input: "pct", def: () => "8" },
    near_high:          { group: "Trend",    label: "Near 52-week high",          unit: "%", input: "pct", def: () => "2" },
    stage_is:           { group: "Trend",    label: "Enters a stage",             input: "stage", def: () => "stage2" },
    cross_above_sma50:  { group: "Trend",    label: "Closes above 50-day avg",    input: "none" },
    cross_below_sma50:  { group: "Trend",    label: "Closes below 50-day avg",    input: "none" },
    cross_above_sma200: { group: "Trend",    label: "Closes above 200-day avg",   input: "none" },
    cross_below_sma200: { group: "Trend",    label: "Closes below 200-day avg",   input: "none" },
    rs_above:           { group: "Strength", label: "RS rating reaches",          unit: "", input: "rs", def: () => "80" },
    rel_vol_above:      { group: "Strength", label: "Volume spike",               unit: "×", input: "mult", def: () => "2" },
    insider_buy:        { group: "Insiders", label: "Promoters buy",             unit: "Cr", input: "cr", def: () => "1" },
    insider_sell:       { group: "Insiders", label: "Promoters sell",            unit: "Cr", input: "cr", def: () => "10" },
    insider_cluster:    { group: "Insiders", label: "Insiders buy together",     unit: "", input: "people", def: () => "3" },
    pledge_up:          { group: "Insiders", label: "Pledge increases",          unit: "%", input: "pledge", def: () => "1" },
};
const isInsider = (k) => KINDS[k]?.group === "Insiders";
const INSIDER_HINT = {
    insider_buy: "Counts open-market purchases disclosed by promoters over 30 days. It won't fire if promoters sold over ten times as much.",
    insider_sell: "Counts open-market sales disclosed by promoters over 30 days. The reason for selling isn't disclosed. It won't fire if promoters bought over ten times as much.",
    insider_cluster: "Counts different promoters, directors and key managers buying within 30 days. Together they must have bought at least ₹1 Cr.",
    pledge_up: "Counts shares newly pledged by promoters, directors and key managers over 30 days, minus shares released.",
};
const GROUPS = ["Price", "Trend", "Strength", "Insiders"];

function describe(a) {
    const t = a.threshold;
    switch (a.kind) {
        case "price_above": return `Closes at or above ${inr(t, t % 1 ? 2 : 0)}`;
        case "price_below": return `Closes at or below ${inr(t, t % 1 ? 2 : 0)}`;
        case "move_up_pct": return `Gains ${num(t, t % 1 ? 1 : 0)}% from ${inr(a.base_price)}`;
        case "move_down_pct": return `Drops ${num(t, t % 1 ? 1 : 0)}% from ${inr(a.base_price)}`;
        case "near_high": return t <= 0.5 ? "Makes a new 52-week high" : `Comes within ${num(t, t % 1 ? 1 : 0)}% of its 52-week high`;
        case "stage_is": return `Moves into ${stageLabel(a.stage)}`;
        case "cross_above_sma50": return "Closes above its 50-day average";
        case "cross_below_sma50": return "Closes below its 50-day average";
        case "cross_above_sma200": return "Closes above its 200-day average";
        case "cross_below_sma200": return "Closes below its 200-day average";
        case "rs_above": return `RS rating reaches ${num(t, 0)}`;
        case "rel_vol_above": return `Trades ${num(t, t % 1 ? 1 : 0)}× normal volume`;
        case "insider_buy": return `Promoters buy ₹${num(t, t % 1 ? 1 : 0)} Cr or more`;
        case "insider_sell": return `Promoters sell ₹${num(t, t % 1 ? 1 : 0)} Cr or more`;
        case "insider_cluster": return `${num(t, 0)} or more insiders buy within 30 days`;
        case "pledge_up": return `Insiders pledge ${num(t, t % 1 ? 1 : 0)}% more of the company`;
        default: return a.kind;
    }
}

/* Where the stock stands now relative to the alert: { met, text, pct (0..1 progress) } */
function standing(a, s, ins) {
    if (isInsider(a.kind)) {
        if (!ins) return null;
        const t = +a.threshold, b = +(a.kind === "insider_sell" ? ins.sell_cr : ins.buy_cr), n = +ins.buyers, p = +ins.pledge_pct;
        const bar = (v) => Math.max(0, Math.min(1, v / t));
        if (a.kind === "insider_buy" || a.kind === "insider_sell") return { met: b >= t, text: b > 0 ? `₹${num(b, b < 1 ? 2 : 1)} Cr in 30 days` : "None in 30 days", pct: bar(b) };
        if (a.kind === "insider_cluster") return { met: n >= t && +ins.all_cr >= 1, text: n ? `${n} bought in 30 days` : "None in 30 days", pct: bar(n) };
        return { met: p >= t, text: p > 0.005 ? `+${num(p, 2)}% in 30 days` : p < -0.005 ? `−${num(Math.abs(p), 2)}% in 30 days` : "No change in 30 days", pct: bar(p) };
    }
    if (!s) return null;
    const t = +a.threshold, c = +s.close;
    const dist = (to) => `${num(Math.abs((to / c - 1) * 100), 1)}% away`;
    switch (a.kind) {
        case "price_above": return { met: c >= t, text: c >= t ? `Now ${inr(c)}, above` : `Now ${inr(c)} · ${dist(t)}`, pct: Math.min(1, c / t) };
        case "price_below": return { met: c <= t, text: c <= t ? `Now ${inr(c)}, below` : `Now ${inr(c)} · ${dist(t)}`, pct: Math.min(1, t / c) };
        case "move_up_pct":
        case "move_down_pct": {
            const mv = a.base_price ? (c / a.base_price - 1) * 100 : null;
            if (mv == null) return null;
            const up = a.kind === "move_up_pct";
            const met = up ? mv >= t : mv <= -t;
            return { met, text: `${mv >= 0 ? "+" : ""}${num(mv, 1)}% since set`, pct: Math.max(0, Math.min(1, (up ? mv : -mv) / t)) };
        }
        case "near_high": { const p = +s.pct_from_high; return { met: p >= -t, text: `${num(Math.abs(p), 1)}% below high`, pct: Math.max(0, Math.min(1, 1 - (Math.abs(p) - t) / 25)) }; }
        case "stage_is": return { met: String(s.trend).toLowerCase() === a.stage, text: `Now ${stageLabel(s.trend).split(" · ")[0]}` };
        case "cross_above_sma50": return { met: c > s.sma50, text: `${c > s.sma50 ? "Above" : "Below"} 50D (${inr(s.sma50, 0)})` };
        case "cross_below_sma50": return { met: c < s.sma50, text: `${c > s.sma50 ? "Above" : "Below"} 50D (${inr(s.sma50, 0)})` };
        case "cross_above_sma200": return { met: c > s.sma200, text: `${c > s.sma200 ? "Above" : "Below"} 200D (${inr(s.sma200, 0)})` };
        case "cross_below_sma200": return { met: c < s.sma200, text: `${c > s.sma200 ? "Above" : "Below"} 200D (${inr(s.sma200, 0)})` };
        case "rs_above": return { met: s.rs_rating >= t, text: `RS now ${s.rs_rating ?? "—"}`, pct: Math.min(1, (s.rs_rating || 0) / t) };
        case "rel_vol_above": return { met: s.rel_vol >= t, text: `Volume ${num(s.rel_vol, 1)}× normal`, pct: Math.min(1, (s.rel_vol || 0) / t) };
        default: return null;
    }
}

/* ── Icons ───────────────────────────────────────────────────────────────── */
function Ico({ n, s = 16, w = 2 }) {
    const p = { width: s, height: s, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: w, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true, style: { display: "block", flex: "0 0 auto" } };
    switch (n) {
        case "bell": return <svg {...p}><path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.73 21a2 2 0 0 1-3.46 0" /></svg>;
        case "plus": return <svg {...p}><path d="M12 5v14M5 12h14" /></svg>;
        case "x": return <svg {...p}><path d="M18 6 6 18M6 6l12 12" /></svg>;
        case "search": return <svg {...p}><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>;
        case "pause": return <svg {...p}><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>;
        case "play": return <svg {...p}><path d="M7 5v14l11-7z" /></svg>;
        case "edit": return <svg {...p}><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" /></svg>;
        case "trash": return <svg {...p}><path d="M3 6h18M8 6V4h8v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /></svg>;
        case "repeat": return <svg {...p}><path d="m17 2 4 4-4 4" /><path d="M3 11v-1a4 4 0 0 1 4-4h14" /><path d="m7 22-4-4 4-4" /><path d="M21 13v1a4 4 0 0 1-4 4H3" /></svg>;
        case "rearm": return <svg {...p}><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /></svg>;
        case "check": return <svg {...p}><path d="M20 6 9 17l-5-5" /></svg>;
        case "up": return <svg {...p}><path d="m3 17 6-6 4 4 8-8" /><path d="M14 7h7v7" /></svg>;
        case "down": return <svg {...p}><path d="m3 7 6 6 4-4 8 8" /><path d="M14 17h7v-7" /></svg>;
        case "pulse": return <svg {...p}><path d="M22 12h-4l-3 9L9 3l-3 9H2" /></svg>;
        case "clock": return <svg {...p}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>;
        default: return null;
    }
}
const kindIcon = (k) => (k === "pledge_up" || k === "insider_sell" ? "down" : k === "insider_buy" || k === "insider_cluster" ? "up" : k.startsWith("price_above") || k === "move_up_pct" || k.includes("above") || k === "near_high" ? "up" : k.includes("below") || k === "move_down_pct" ? "down" : "pulse");

/* ── Shared CSS (scoped by .al-) ─────────────────────────────────────────── */
function css(T) {
    const D = isDark(T);
    return `
.al-root, .al-root *, .al-modal, .al-modal *, .al-pop, .al-pop * { box-sizing: border-box; }
.al-root { font-family: ${SANS}; color: ${T.text}; }
.al-btn { display: inline-flex; align-items: center; justify-content: center; gap: 7px; height: 36px; padding: 0 14px; border-radius: 10px; border: 1px solid ${T.border}; background: ${T.surface}; color: ${T.text}; font: 600 13px ${SANS}; cursor: pointer; transition: background .15s, border-color .15s, transform .1s; white-space: nowrap; }
.al-btn:hover { border-color: ${T.borderStrong || T.border}; background: ${T.mutedFill}; }
.al-btn:active { transform: translateY(1px); }
.al-btn.primary { background: ${T.accent}; border-color: ${T.accent}; color: ${D ? T.bg : "#fff"}; box-shadow: 0 6px 16px ${withAlpha(T.accent, 0.22)}; }
.al-btn.primary:hover { filter: brightness(1.08); }
.al-btn:disabled { opacity: .5; cursor: default; }
.al-icon-btn { width: 32px; height: 32px; display: inline-flex; align-items: center; justify-content: center; border-radius: 8px; border: 1px solid transparent; background: transparent; color: ${T.muted}; cursor: pointer; transition: background .15s, color .15s, border-color .15s; }
.al-icon-btn:hover { background: ${T.mutedFill}; color: ${T.text}; border-color: ${T.border}; }
.al-icon-btn.danger:hover { color: ${T.red}; border-color: ${withAlpha(T.red, 0.3)}; background: ${withAlpha(T.red, 0.06)}; }
.al-input { width: 100%; height: 40px; padding: 0 12px; border-radius: 10px; border: 1px solid ${T.border}; background: ${T.surface}; color: ${T.text}; font: 500 14px ${SANS}; outline: none; transition: border-color .15s, box-shadow .15s; }
.al-input:focus { border-color: ${T.accent}; box-shadow: 0 0 0 3px ${withAlpha(T.accent, 0.14)}; }
.al-chip { display: inline-flex; align-items: center; gap: 6px; padding: 6px 11px; border-radius: 999px; border: 1px solid ${T.border}; background: ${T.surface}; color: ${T.subtext}; font: 550 12.5px ${SANS}; cursor: pointer; transition: all .15s; white-space: nowrap; }
.al-chip:hover { border-color: ${T.borderStrong || T.border}; color: ${T.text}; }
.al-chip.on { background: ${withAlpha(T.accent, D ? 0.18 : 0.08)}; border-color: ${withAlpha(T.accent, 0.5)}; color: ${T.accent}; }
.al-row { transition: background .15s; }
.al-row:hover { background: ${D ? "rgba(255,255,255,0.025)" : "#fafaf8"}; }
.al-tkr { font: 700 13px ${MONO}; color: ${T.text}; background: none; border: 0; padding: 0; cursor: pointer; letter-spacing: .01em; }
.al-tkr:hover { color: ${T.accent}; text-decoration: underline; text-underline-offset: 3px; }
.al-hscroll { contain: inline-size; min-width: 0; max-width: 100%; overflow-x: auto; scrollbar-width: none; }
.al-hscroll::-webkit-scrollbar { display: none; }
.al-fade { animation: alIn .2s ease both; }
@keyframes alIn { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
@keyframes alPop { from { opacity: 0; transform: translateY(-6px) scale(.98); } to { opacity: 1; transform: none; } }
@keyframes alSheet { from { transform: translateY(24px); opacity: 0; } to { transform: none; opacity: 1; } }
@keyframes alRing { 0%,100% { transform: rotate(0); } 15% { transform: rotate(14deg); } 30% { transform: rotate(-12deg); } 45% { transform: rotate(8deg); } 60% { transform: rotate(-4deg); } }
@media (prefers-reduced-motion: reduce) { .al-fade, .al-pop, .al-modal-card { animation: none !important; } }
`;
}

/* ════════════════════════════════════════════════════════════════════════════
   Create / edit dialog
   ════════════════════════════════════════════════════════════════════════════ */
export function AlertDialog({ T, getToken, open, ticker: presetTicker, kind: presetKind, editing, onClose, onSaved }) {
    const api = useApi(getToken);
    const [mobile, setMobile] = useState(() => typeof window !== "undefined" && window.innerWidth < 640);
    const [ticker, setTicker] = useState("");
    const [query, setQuery] = useState("");
    const [results, setResults] = useState([]);
    const [snap, setSnap] = useState(null);
    const [snapState, setSnapState] = useState("idle");
    const [insider, setInsider] = useState(null);
    const [kind, setKind] = useState("price_above");
    const [value, setValue] = useState("");
    const [stage, setStage] = useState("stage2");
    const [repeat, setRepeat] = useState(false);
    const [note, setNote] = useState("");
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState("");
    const searchRef = useRef(null);

    useEffect(() => { const f = () => setMobile(window.innerWidth < 640); window.addEventListener("resize", f); return () => window.removeEventListener("resize", f); }, []);

    // Reset whenever the dialog opens
    useEffect(() => {
        if (!open) return;
        setError(""); setSaving(false); setResults([]);
        if (editing) {
            setTicker(editing.ticker); setQuery(editing.ticker); setKind(editing.kind);
            setValue(editing.threshold != null ? String(+editing.threshold) : ""); setStage(editing.stage || "stage2");
            setRepeat(!!editing.repeat); setNote(editing.note || "");
        } else {
            const t = (presetTicker || "").toUpperCase();
            setTicker(t); setQuery(t); setKind(KINDS[presetKind] ? presetKind : "price_above"); setValue(""); setStage("stage2"); setRepeat(false); setNote("");
            if (!t) setTimeout(() => searchRef.current && searchRef.current.focus(), 60);
        }
    }, [open, editing, presetTicker, presetKind]);

    // Snapshot for the chosen ticker
    useEffect(() => {
        if (!open || !ticker) { setSnap(null); setSnapState("idle"); return undefined; }
        let alive = true;
        setSnapState("loading");
        api.snapshot(ticker).then(s => { if (!alive) return; setSnap(s); setSnapState(s ? "ready" : "missing"); })
            .catch(() => { if (alive) { setSnap(null); setSnapState("error"); } });
        return () => { alive = false; };
    }, [open, ticker, api]);

    // Recent insider activity, only when an insider alert is being set
    const wantInsider = isInsider(kind);
    useEffect(() => {
        setInsider(null);
        if (!open || !ticker || !wantInsider) return undefined;
        let alive = true;
        api.insiderStatus([ticker]).then(m => { if (alive) setInsider(m[ticker] || null); });
        return () => { alive = false; };
    }, [open, ticker, wantInsider, api]);

    // Default threshold when kind or snapshot changes (new alerts only)
    useEffect(() => {
        if (editing && editing.kind === kind && editing.ticker === ticker) return;
        const k = KINDS[kind];
        if (k.input === "stage") return;
        if (k.input === "none") { setValue(""); return; }
        if (snap && k.def) setValue(k.def(snap));
        else if (k.def && k.input !== "price") setValue(k.def({}));
    }, [kind, snap]); // eslint-disable-line react-hooks/exhaustive-deps

    // Ticker search
    useEffect(() => {
        if (!open) return undefined;
        const q = query.trim();
        if (!q || q === ticker) { setResults([]); return undefined; }
        let alive = true;
        const id = setTimeout(() => { api.search(q).then(r => { if (alive) setResults(r || []); }).catch(() => { if (alive) setResults([]); }); }, 180);
        return () => { alive = false; clearTimeout(id); };
    }, [query, ticker, open, api]);

    useEffect(() => {
        if (!open) return undefined;
        const onKey = (e) => { if (e.key === "Escape") onClose && onClose(); };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [open, onClose]);

    if (!open) return null;
    const k = KINDS[kind];
    const draft = { kind, threshold: k.input === "stage" || k.input === "none" ? null : +value, stage: k.input === "stage" ? stage : null, base_price: snap ? snap.close : null, ticker };
    const st = snap ? standing(draft, snap, insider) : null;
    const valueOk = k.input === "stage" || k.input === "none" || (k.input === "people" ? Number.isInteger(+value) && +value >= 2 : +value > 0);
    const canSave = !!ticker && snapState === "ready" && valueOk && !saving;

    const save = async () => {
        if (!canSave) return;
        setSaving(true); setError("");
        const body = { kind, threshold: draft.threshold, stage: draft.stage, repeat, note: note.trim() || null };
        try {
            const res = editing ? await api.updateAlert(editing.id, editing.status === "triggered" ? { ...body, status: "active" } : body) : await api.createAlert({ ticker, ...body });
            notifyChanged();
            onSaved && onSaved(Array.isArray(res) ? res[0] : res);
            onClose && onClose();
        } catch (e) { setError(e.message || "Could not save the alert."); setSaving(false); }
    };

    const unit = k.unit;
    const presets = k.input === "price" && snap
        ? (kind === "price_above" ? [2, 5, 10, 20] : [2, 5, 10, 20]).map(p => ({ label: `${kind === "price_above" ? "+" : "−"}${p}%`, v: roundPrice(snap.close * (1 + (kind === "price_above" ? p : -p) / 100)) }))
        : k.input === "pct" ? (kind === "near_high" ? [0.5, 2, 5, 10] : [5, 10, 15, 25]).map(p => ({ label: kind === "near_high" && p === 0.5 ? "New high" : `${p}%`, v: String(p) }))
            : k.input === "rs" ? [70, 80, 90].map(p => ({ label: String(p), v: String(p) }))
                : k.input === "mult" ? [1.5, 2, 3].map(p => ({ label: `${p}×`, v: String(p) }))
                    : k.input === "cr" ? (kind === "insider_sell" ? [5, 10, 50, 100] : [1, 5, 10, 50]).map(p => ({ label: `₹${p} Cr`, v: String(p) }))
                        : k.input === "people" ? [2, 3, 5].map(p => ({ label: `${p} people`, v: String(p) }))
                            : k.input === "pledge" ? [0.5, 1, 5].map(p => ({ label: `${p}%`, v: String(p) })) : [];

    const D = isDark(T);
    const label = (t) => <div style={{ fontSize: 12.5, fontWeight: 600, color: T.subtext, marginBottom: 7 }}>{t}</div>;
    const stat = (l, v, tone) => (
        <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 11, color: T.muted, marginBottom: 3, whiteSpace: "nowrap" }}>{l}</div>
            <div style={{ fontFamily: MONO, fontSize: 13.5, fontWeight: 600, color: tone || T.text, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{v}</div>
        </div>
    );

    return createPortal(
        <div className="al-modal" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose && onClose(); }}
            style={{ position: "fixed", inset: 0, zIndex: 10000, background: "rgba(6,12,22,0.55)", backdropFilter: "blur(6px)", display: "flex", alignItems: mobile ? "flex-end" : "center", justifyContent: "center", padding: mobile ? 0 : 24, fontFamily: SANS }}>
            <style>{css(T)}</style>
            <div className="al-modal-card" role="dialog" aria-modal="true" aria-label={editing ? "Edit alert" : "New alert"}
                style={{ width: "100%", maxWidth: 560, maxHeight: mobile ? "92vh" : "88vh", display: "flex", flexDirection: "column", background: T.bg, color: T.text, border: `1px solid ${T.border}`, borderRadius: mobile ? "18px 18px 0 0" : 18, boxShadow: "0 30px 80px rgba(0,0,0,0.3)", overflow: "hidden", animation: mobile ? "alSheet .22s ease both" : "alPop .18s ease both" }}>
                {/* Header */}
                <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "16px 20px", background: T.surface, borderBottom: `1px solid ${T.border}` }}>
                    <span style={{ width: 34, height: 34, borderRadius: 10, display: "inline-flex", alignItems: "center", justifyContent: "center", background: withAlpha(T.accent, D ? 0.18 : 0.1), color: T.accent }}><Ico n="bell" s={17} /></span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 16.5, fontWeight: 650, letterSpacing: "-0.01em" }}>{editing ? "Edit alert" : "New alert"}</div>
                        <div style={{ fontSize: 12.5, color: T.muted, marginTop: 2 }}>{wantInsider ? "Checked when new insider filings are saved" : "Checked every trading day after the close"}</div>
                    </div>
                    <button type="button" className="al-icon-btn" onClick={onClose} aria-label="Close"><Ico n="x" s={15} /></button>
                </div>

                <div style={{ flex: 1, overflowY: "auto", padding: mobile ? "16px" : "18px 20px", display: "flex", flexDirection: "column", gap: 18 }}>
                    {/* Ticker */}
                    <div style={{ position: "relative" }}>
                        {label("Stock")}
                        <div style={{ position: "relative" }}>
                            <span style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", color: T.muted }}><Ico n="search" s={15} /></span>
                            <input ref={searchRef} className="al-input" value={query} disabled={!!editing}
                                onChange={(e) => { setQuery(e.target.value.toUpperCase()); if (ticker) setTicker(""); }}
                                onKeyDown={(e) => { if (e.key === "Enter" && results[0]) { setTicker(results[0].ticker); setQuery(results[0].ticker); setResults([]); } }}
                                placeholder="Search a ticker or company" autoComplete="off"
                                style={{ paddingLeft: 36, fontFamily: ticker ? MONO : SANS, fontWeight: ticker ? 700 : 500, opacity: editing ? 0.75 : 1 }} />
                        </div>
                        {results.length > 0 && (
                            <div style={{ position: "absolute", left: 0, right: 0, top: "100%", marginTop: 4, zIndex: 5, background: T.surface, border: `1px solid ${T.border}`, borderRadius: 12, boxShadow: "0 16px 40px rgba(0,0,0,0.18)", overflow: "hidden" }}>
                                {results.map(r => (
                                    <button key={r.ticker} type="button" onMouseDown={(e) => { e.preventDefault(); setTicker(r.ticker); setQuery(r.ticker); setResults([]); }}
                                        className="al-row" style={{ display: "flex", alignItems: "center", gap: 10, width: "100%", padding: "9px 12px", border: 0, background: "transparent", color: T.text, cursor: "pointer", textAlign: "left", fontFamily: SANS }}>
                                        <span style={{ fontFamily: MONO, fontWeight: 700, fontSize: 12.5, minWidth: 92 }}>{r.ticker}</span>
                                        <span style={{ flex: 1, minWidth: 0, fontSize: 12.5, color: T.subtext, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.name}</span>
                                        <span style={{ fontFamily: MONO, fontSize: 12, color: T.muted }}>{inr(r.close)}</span>
                                    </button>
                                ))}
                            </div>
                        )}
                    </div>

                    {/* Snapshot */}
                    {ticker && (
                        <div style={{ border: `1px solid ${T.border}`, borderRadius: 12, background: T.surface, padding: "12px 14px" }}>
                            {snapState === "loading" && <div style={{ fontSize: 13, color: T.muted }}>Loading {ticker}…</div>}
                            {snapState === "missing" && <div style={{ fontSize: 13, color: T.red }}>No data for {ticker}. Pick a stock from the list.</div>}
                            {snapState === "error" && <div style={{ fontSize: 13, color: T.red }}>Could not load {ticker}. Check your connection.</div>}
                            {snapState === "ready" && snap && (
                                <>
                                    <div style={{ display: "flex", alignItems: "baseline", gap: 10, marginBottom: 10, minWidth: 0 }}>
                                        <span style={{ fontFamily: MONO, fontWeight: 700, fontSize: 14 }}>{snap.ticker}</span>
                                        <span style={{ fontSize: 12.5, color: T.muted, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1, minWidth: 0 }}>{snap.name}</span>
                                        <span style={{ fontFamily: MONO, fontSize: 15, fontWeight: 650 }}>{inr(snap.close)}</span>
                                    </div>
                                    <div style={{ display: "grid", gridTemplateColumns: mobile ? "repeat(3, minmax(0,1fr))" : "repeat(5, minmax(0,1fr))", gap: 10 }}>
                                        {stat("RS rating", snap.rs_rating ?? "—", snap.rs_rating >= 80 ? T.green : null)}
                                        {stat("Stage", stageLabel(snap.trend).split(" · ")[0], String(snap.trend).toLowerCase() === "stage2" ? T.green : String(snap.trend).toLowerCase() === "stage4" ? T.red : null)}
                                        {stat("vs 50D", snap.sma50 ? `${snap.close >= snap.sma50 ? "+" : ""}${num((snap.close / snap.sma50 - 1) * 100, 1)}%` : "—", snap.close >= snap.sma50 ? T.green : T.red)}
                                        {stat("vs 200D", snap.sma200 ? `${snap.close >= snap.sma200 ? "+" : ""}${num((snap.close / snap.sma200 - 1) * 100, 1)}%` : "—", snap.close >= snap.sma200 ? T.green : T.red)}
                                        {stat("From high", snap.pct_from_high != null ? `${num(snap.pct_from_high, 1)}%` : "—")}
                                    </div>
                                </>
                            )}
                        </div>
                    )}

                    {/* Condition */}
                    <div>
                        {label("Alert me when")}
                        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                            {GROUPS.map(g => (
                                <div key={g} style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
                                    <span style={{ width: 62, flex: "0 0 auto", paddingTop: 7, fontSize: 11, fontWeight: 600, letterSpacing: ".06em", textTransform: "uppercase", color: T.muted }}>{g}</span>
                                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", minWidth: 0 }}>
                                        {Object.entries(KINDS).filter(([, v]) => v.group === g).map(([id, v]) => (
                                            <button key={id} type="button" className={`al-chip${kind === id ? " on" : ""}`} onClick={() => setKind(id)} aria-pressed={kind === id}>{v.label}</button>
                                        ))}
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>

                    {/* Value */}
                    {k.input !== "none" && (
                        <div>
                            {label(k.input === "stage" ? "Stage" : k.input === "price" ? "Price" : k.input === "rs" ? "RS rating (1–99)" : k.input === "mult" ? "Times normal volume" : k.input === "cr" ? `Amount ${kind === "insider_sell" ? "sold" : "bought"}, in ₹ crore` : k.input === "people" ? "Number of people (2 or more)" : k.input === "pledge" ? "Extra pledged, as % of the company" : kind === "near_high" ? "Within this % of the 52-week high" : "Move size")}
                            {k.input === "stage" ? (
                                <div style={{ display: "grid", gridTemplateColumns: mobile ? "1fr 1fr" : "repeat(4, 1fr)", gap: 6 }}>
                                    {["stage1", "stage2", "stage3", "stage4"].map(s => (
                                        <button key={s} type="button" className={`al-chip${stage === s ? " on" : ""}`} onClick={() => setStage(s)} style={{ justifyContent: "center", borderRadius: 10, padding: "8px 10px" }}>{stageLabel(s)}</button>
                                    ))}
                                </div>
                            ) : (
                                <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                                    <div style={{ position: "relative", width: mobile ? "100%" : 180 }}>
                                        {unit === "₹" && <span style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", color: T.muted, fontFamily: MONO, fontSize: 14 }}>₹</span>}
                                        <input className="al-input" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value.replace(/[^0-9.]/g, ""))}
                                            onKeyDown={(e) => { if (e.key === "Enter") save(); }}
                                            style={{ fontFamily: MONO, fontWeight: 600, paddingLeft: unit === "₹" ? 28 : 12, paddingRight: unit && unit !== "₹" ? 30 : 12, textAlign: "right" }} />
                                        {unit && unit !== "₹" && <span style={{ position: "absolute", right: 12, top: "50%", transform: "translateY(-50%)", color: T.muted, fontFamily: MONO, fontSize: 14 }}>{unit}</span>}
                                    </div>
                                    {presets.map(p => (
                                        <button key={p.label} type="button" className={`al-chip${value === p.v ? " on" : ""}`} onClick={() => setValue(p.v)}>{p.label}</button>
                                    ))}
                                </div>
                            )}
                            {INSIDER_HINT[kind] && <div style={{ fontSize: 12.5, lineHeight: 1.5, color: T.muted, marginTop: 8 }}>{INSIDER_HINT[kind]}</div>}
                        </div>
                    )}

                    {/* Preview */}
                    {ticker && snapState === "ready" && valueOk && (
                        <div className="al-fade" style={{ display: "flex", gap: 12, alignItems: "flex-start", padding: "12px 14px", borderRadius: 12, background: st && st.met ? withAlpha(T.amber || "#b7791f", D ? 0.14 : 0.08) : withAlpha(T.accent, D ? 0.14 : 0.06), border: `1px solid ${st && st.met ? withAlpha(T.amber || "#b7791f", 0.3) : withAlpha(T.accent, 0.22)}` }}>
                            <span style={{ color: st && st.met ? (T.amber || "#b7791f") : T.accent, paddingTop: 1 }}><Ico n={st && st.met ? "clock" : "bell"} s={16} /></span>
                            <div style={{ minWidth: 0, fontSize: 13.5, lineHeight: 1.55 }}>
                                <div style={{ fontWeight: 600 }}>{ticker}: {describe(draft).replace(/^./, c => c.toLowerCase()).replace(/^/, wantInsider ? "alert when " : "alert when it ")}</div>
                                <div style={{ color: T.subtext, marginTop: 2 }}>
                                    {st && st.met && (kind === "insider_buy" || kind === "insider_sell")
                                        ? `Already true: ${st.text}. It will fire on the next filing that shows a ${kind === "insider_sell" ? "sale" : "purchase"} this large.`
                                        : st && st.met
                                        ? "This is already true today, so it will fire the next time it becomes true (after it resets)."
                                        : st && st.text ? `${st.text}.` : "We'll notify you in the bell when it happens."}
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Options */}
                    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                        <label style={{ display: "flex", alignItems: "center", gap: 10, cursor: "pointer", fontSize: 13.5 }}>
                            <span role="switch" aria-checked={repeat} tabIndex={0} onClick={() => setRepeat(r => !r)} onKeyDown={(e) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); setRepeat(r => !r); } }}
                                style={{ width: 36, height: 20, borderRadius: 999, background: repeat ? T.accent : T.mutedFill, border: `1px solid ${repeat ? T.accent : T.border}`, position: "relative", transition: "background .15s", flex: "0 0 auto" }}>
                                <span style={{ position: "absolute", top: 2, left: repeat ? 18 : 2, width: 14, height: 14, borderRadius: "50%", background: repeat ? (D ? T.bg : "#fff") : T.muted, transition: "left .15s" }} />
                            </span>
                            <span onClick={() => setRepeat(r => !r)}>
                                <span style={{ fontWeight: 600 }}>Repeat</span>
                                <span style={{ color: T.muted }}> · fire every time it happens, not just once</span>
                            </span>
                        </label>
                        <div>
                            {label("Note (optional)")}
                            <input className="al-input" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Add on breakout above the pivot" />
                        </div>
                    </div>

                    {error && <div role="alert" style={{ padding: "10px 12px", borderRadius: 10, background: withAlpha(T.red, 0.08), border: `1px solid ${withAlpha(T.red, 0.25)}`, color: T.red, fontSize: 13 }}>{error}</div>}
                </div>

                <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, padding: mobile ? "12px 16px calc(12px + env(safe-area-inset-bottom))" : "14px 20px", background: T.surface, borderTop: `1px solid ${T.border}` }}>
                    <button type="button" className="al-btn" onClick={onClose}>Cancel</button>
                    <button type="button" className="al-btn primary" onClick={save} disabled={!canSave}>{saving ? "Saving…" : editing ? (editing.status === "triggered" ? "Save & re-arm" : "Save changes") : "Create alert"}</button>
                </div>
            </div>
        </div>,
        document.body
    );
}

/* ════════════════════════════════════════════════════════════════════════════
   Header bell
   ════════════════════════════════════════════════════════════════════════════ */
export function AlertsBell({ session, getToken, onOpenAll, onTickerClick, onLoginRequired }) {
    const api = useApi(getToken);
    const [unread, setUnread] = useState(0);
    const [open, setOpen] = useState(false);
    const [events, setEvents] = useState(null);
    const [pos, setPos] = useState({ top: 64, right: 16 });
    const btnRef = useRef(null);
    const prev = useRef(0);
    const [ring, setRing] = useState(false);

    const refresh = useCallback(async () => {
        if (!session) { setUnread(0); return; }
        try {
            const n = await api.unreadCount();
            if (n > prev.current) { setRing(true); setTimeout(() => setRing(false), 900); }
            prev.current = n; setUnread(n);
        } catch { /* offline or table missing */ }
    }, [api, session]);

    useEffect(() => {
        refresh();
        const id = setInterval(refresh, 3 * 60 * 1000);
        const onFocus = () => refresh();
        window.addEventListener("focus", onFocus);
        window.addEventListener(CHANGED, onFocus);
        return () => { clearInterval(id); window.removeEventListener("focus", onFocus); window.removeEventListener(CHANGED, onFocus); };
    }, [refresh]);

    const toggle = async () => {
        if (!session) { onLoginRequired && onLoginRequired(); return; }
        if (open) { setOpen(false); return; }
        const r = btnRef.current && btnRef.current.getBoundingClientRect();
        if (r) setPos({ top: r.bottom + 10, right: Math.max(12, window.innerWidth - r.right - 8) });
        setOpen(true);
        setEvents(null);
        try { setEvents(await api.listEvents(20)); } catch { setEvents([]); }
    };

    useEffect(() => {
        if (!open) return undefined;
        const onKey = (e) => { if (e.key === "Escape") setOpen(false); };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [open]);

    const markAll = async () => {
        try { await api.markRead(null); setEvents(ev => (ev || []).map(e => ({ ...e, read_at: e.read_at || new Date().toISOString() }))); setUnread(0); prev.current = 0; notifyChanged(); } catch { /* ignore */ }
    };
    const openEvent = async (e) => {
        setOpen(false);
        if (!e.read_at) { try { await api.markRead([e.id]); } catch { /* ignore */ } refresh(); }
        onTickerClick && onTickerClick(e.ticker);
    };

    return (
        <>
            <button ref={btnRef} type="button" className="theme-toggle-btn al-bell" onClick={toggle} aria-label={unread ? `Alerts, ${unread} unread` : "Alerts"} title="Alerts"
                style={{ position: "relative" }}>
                <span style={{ display: "flex", transformOrigin: "50% 2px", animation: ring ? "alRing .9s ease" : "none" }}><Ico n="bell" s={16} /></span>
                {unread > 0 && (
                    <span style={{ position: "absolute", top: -5, right: -5, minWidth: 18, height: 18, padding: "0 5px", borderRadius: 999, background: "#ef4444", color: "#fff", font: `700 10.5px ${MONO}`, display: "inline-flex", alignItems: "center", justifyContent: "center", boxShadow: "0 0 0 2px #051833" }}>{unread > 99 ? "99+" : unread}</span>
                )}
                <style>{`@keyframes alRing { 0%,100% { transform: rotate(0); } 15% { transform: rotate(14deg); } 30% { transform: rotate(-12deg); } 45% { transform: rotate(8deg); } 60% { transform: rotate(-4deg); } }`}</style>
            </button>
            {open && createPortal(
                <>
                    <div onMouseDown={() => setOpen(false)} style={{ position: "fixed", inset: 0, zIndex: 9998 }} />
                    <div className="al-pop" role="dialog" aria-label="Recent alerts"
                        style={{ position: "fixed", top: pos.top, right: pos.right, zIndex: 9999, width: "min(400px, calc(100vw - 24px))", maxHeight: "min(560px, calc(100vh - 90px))", display: "flex", flexDirection: "column",
                            background: "linear-gradient(180deg, #10223f 0%, #0b1a31 100%)", border: "1px solid rgba(130,170,240,0.16)", borderRadius: 14, boxShadow: "0 24px 56px rgba(2,8,23,0.55)", color: "#e6eefb", fontFamily: SANS, overflow: "hidden", animation: "alPop .16s ease both" }}>
                        <style>{`@keyframes alPop { from { opacity: 0; transform: translateY(-6px) scale(.98); } to { opacity: 1; transform: none; } } .al-ev:hover { background: rgba(255,255,255,0.05); } .al-pop-link:hover { background: rgba(255,255,255,0.08); color: #fff; }`}</style>
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, padding: "13px 16px", borderBottom: "1px solid rgba(255,255,255,0.08)" }}>
                            <div>
                                <div style={{ fontSize: 10.5, fontWeight: 600, letterSpacing: ".12em", textTransform: "uppercase", color: "rgba(183,204,237,0.62)" }}>Alerts</div>
                                <div style={{ fontSize: 14, fontWeight: 650, marginTop: 2 }}>{unread ? `${unread} unread` : "You're all caught up"}</div>
                            </div>
                            {unread > 0 && <button type="button" className="al-pop-link" onClick={markAll} style={{ border: 0, background: "transparent", color: "#7ce6c1", font: `600 12.5px ${SANS}`, cursor: "pointer", padding: "6px 8px", borderRadius: 8 }}>Mark all read</button>}
                        </div>
                        <div style={{ flex: 1, overflowY: "auto", padding: 6 }}>
                            {events == null && [0, 1, 2].map(i => <div key={i} style={{ height: 56, margin: 4, borderRadius: 10, background: "rgba(255,255,255,0.04)" }} />)}
                            {events && events.length === 0 && (
                                <div style={{ padding: "28px 18px", textAlign: "center", color: "rgba(200,215,240,0.7)", fontSize: 13, lineHeight: 1.6 }}>
                                    <div style={{ display: "inline-flex", width: 40, height: 40, alignItems: "center", justifyContent: "center", borderRadius: 12, background: "rgba(255,255,255,0.06)", marginBottom: 10 }}><Ico n="bell" s={18} /></div>
                                    <div style={{ color: "#fff", fontWeight: 600, marginBottom: 4 }}>No alerts have fired yet</div>
                                    Set a price, trend or RS alert and it will show up here after the close.
                                </div>
                            )}
                            {events && events.map(e => (
                                <button key={e.id} type="button" className="al-ev" onClick={() => openEvent(e)}
                                    style={{ display: "flex", gap: 11, width: "100%", textAlign: "left", padding: "10px 10px", border: 0, borderRadius: 10, background: "transparent", color: "inherit", cursor: "pointer", fontFamily: SANS }}>
                                    <span style={{ width: 30, height: 30, flex: "0 0 auto", borderRadius: 9, display: "inline-flex", alignItems: "center", justifyContent: "center", background: kindIcon(e.kind) === "down" ? "rgba(248,113,113,0.14)" : "rgba(52,211,153,0.14)", color: kindIcon(e.kind) === "down" ? "#f87171" : "#34d399" }}><Ico n={kindIcon(e.kind)} s={15} /></span>
                                    <span style={{ flex: 1, minWidth: 0 }}>
                                        <span style={{ display: "block", fontSize: 13, lineHeight: 1.45, color: e.read_at ? "rgba(214,226,245,0.78)" : "#fff", fontWeight: e.read_at ? 450 : 550 }}>{e.message}</span>
                                        <span style={{ display: "block", fontSize: 11.5, color: "rgba(170,190,225,0.6)", marginTop: 3 }}>{timeAgo(e.created_at)}</span>
                                    </span>
                                    {!e.read_at && <span style={{ width: 8, height: 8, marginTop: 6, borderRadius: "50%", background: "#34d399", flex: "0 0 auto" }} />}
                                </button>
                            ))}
                        </div>
                        <div style={{ display: "flex", gap: 6, padding: 8, borderTop: "1px solid rgba(255,255,255,0.08)" }}>
                            <button type="button" className="al-pop-link" onClick={() => { setOpen(false); onOpenAll && onOpenAll(); }} style={{ flex: 1, height: 36, border: 0, borderRadius: 9, background: "rgba(255,255,255,0.04)", color: "rgba(222,234,252,0.92)", font: `600 13px ${SANS}`, cursor: "pointer" }}>Manage alerts</button>
                            <button type="button" onClick={() => { setOpen(false); openAlertDialog(""); }} style={{ flex: 1, height: 36, border: 0, borderRadius: 9, background: "#22c55e", color: "#03170d", font: `700 13px ${SANS}`, cursor: "pointer", display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 6 }}><Ico n="plus" s={14} w={2.4} />New alert</button>
                        </div>
                    </div>
                </>,
                document.body
            )}
        </>
    );
}

/* ── Browser push (this device) ──────────────────────────────────────────── */
function pushSupport() {
    if (typeof window === "undefined") return "unsupported";
    if (window.Capacitor && typeof window.Capacitor.isNativePlatform === "function" && window.Capacitor.isNativePlatform()) return "native";
    const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const standalone = window.matchMedia && window.matchMedia("(display-mode: standalone)").matches;
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return ios && !standalone ? "ios-install" : "unsupported";
    if (!VAPID_PUBLIC_KEY) return "not-configured";
    return "ok";
}
function urlB64ToUint8(b64) {
    const pad = "=".repeat((4 - (b64.length % 4)) % 4);
    const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
    return Uint8Array.from(raw, c => c.charCodeAt(0));
}
async function pushRegistration() {
    const reg = (await navigator.serviceWorker.getRegistration(SW_SCOPE)) || (await navigator.serviceWorker.register(SW_URL, { scope: SW_SCOPE }));
    // navigator.serviceWorker.ready never resolves here (this worker doesn't control pages), so wait on the worker itself.
    if (!reg.active) {
        const w = reg.installing || reg.waiting;
        if (w) await new Promise((res) => { const f = () => { if (w.state === "activated") { w.removeEventListener("statechange", f); res(); } }; w.addEventListener("statechange", f); f(); setTimeout(res, 8000); });
    }
    return reg;
}
async function currentSubscription() {
    if (pushSupport() !== "ok") return null;
    const reg = await navigator.serviceWorker.getRegistration(SW_SCOPE);
    return reg ? reg.pushManager.getSubscription() : null;
}

/* Clicking a notification focuses an open TradeEdge tab and sends it the link. */
function useNotificationClicks() {
    useEffect(() => {
        if (typeof navigator === "undefined" || !navigator.serviceWorker) return undefined;
        const onMsg = (e) => {
            const d = e && e.data;
            if (!d || d.type !== "te-open-url" || !d.url) return;
            try {
                const u = new URL(d.url, window.location.origin);
                if (u.origin === window.location.origin && u.pathname + u.search !== window.location.pathname + window.location.search) window.location.assign(u.href);
            } catch { /* ignore bad url */ }
        };
        navigator.serviceWorker.addEventListener("message", onMsg);
        return () => navigator.serviceWorker.removeEventListener("message", onMsg);
    }, []);
}

function NotificationSettings({ T, api }) {
    const D = isDark(T);
    const support = useMemo(pushSupport, []);
    const [prefs, setPrefs] = useState(null);
    const [device, setDevice] = useState("checking"); // checking | on | off | blocked
    const [busy, setBusy] = useState("");
    const [msg, setMsg] = useState(null); // { tone, text }

    useEffect(() => {
        let alive = true;
        api.getPrefs().then(p => { if (alive) setPrefs(p); }).catch(() => { if (alive) setPrefs({ push_enabled: true }); });
        (async () => {
            if (support !== "ok") { if (alive) setDevice("off"); return; }
            if (Notification.permission === "denied") { if (alive) setDevice("blocked"); return; }
            const sub = await currentSubscription().catch(() => null);
            if (alive) setDevice(sub ? "on" : "off");
            if (sub) api.saveSub(sub.toJSON(), navigator.userAgent).catch(() => { /* keep server copy fresh */ });
        })();
        return () => { alive = false; };
    }, [api, support]);

    const enablePush = async () => {
        setBusy("push"); setMsg(null);
        try {
            const perm = await Notification.requestPermission();
            if (perm !== "granted") { setDevice(perm === "denied" ? "blocked" : "off"); setBusy(""); return; }
            const reg = await pushRegistration();
            let sub = await reg.pushManager.getSubscription();
            if (!sub) {
                const timeout = new Promise((_, rej) => setTimeout(() => rej(new Error("Couldn't reach your browser's push service. Check your connection and try again.")), 15000));
                sub = await Promise.race([reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8(VAPID_PUBLIC_KEY) }), timeout]);
            }
            await api.saveSub(sub.toJSON(), navigator.userAgent);
            if (prefs && !prefs.push_enabled) { const p = { ...prefs, push_enabled: true }; setPrefs(p); api.savePrefs(p).catch(() => { }); }
            setDevice("on");
            setMsg({ tone: "good", text: "Notifications are on for this browser." });
        } catch (e) { setMsg({ tone: "bad", text: e.message || "Couldn't turn on notifications." }); }
        finally { setBusy(""); }
    };
    const disablePush = async () => {
        setBusy("push"); setMsg(null);
        try {
            const sub = await currentSubscription();
            if (sub) { await api.deleteSub(sub.endpoint).catch(() => { }); await sub.unsubscribe(); }
            setDevice("off");
        } catch (e) { setMsg({ tone: "bad", text: e.message }); }
        finally { setBusy(""); }
    };
    const test = async () => {
        setBusy("test"); setMsg(null);
        try {
            const r = await api.sendTest();
            setMsg(r.pushError ? { tone: "bad", text: r.pushError } : { tone: "good", text: `${r.push || "Test sent"}. It should pop up in a few seconds.` });
        } catch (e) { setMsg({ tone: "bad", text: e.message }); }
        finally { setBusy(""); }
    };

    const toggle = (on, onClick, disabled, label) => (
        <button type="button" role="switch" aria-checked={!!on} aria-label={label} disabled={disabled} onClick={onClick}
            style={{ width: 40, height: 22, flex: "0 0 auto", borderRadius: 999, border: `1px solid ${on ? T.accent : T.border}`, background: on ? T.accent : T.mutedFill, position: "relative", cursor: disabled ? "default" : "pointer", opacity: disabled ? 0.55 : 1, transition: "background .15s", padding: 0 }}>
            <span style={{ position: "absolute", top: 2, left: on ? 20 : 2, width: 16, height: 16, borderRadius: "50%", background: on ? (D ? T.bg : "#fff") : T.muted, transition: "left .15s" }} />
        </button>
    );
    const row = (icon, title, sub, control) => (
        <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 16px", borderTop: `1px solid ${T.borderSubtle || T.border}` }}>
            <span style={{ width: 30, height: 30, flex: "0 0 auto", borderRadius: 9, display: "inline-flex", alignItems: "center", justifyContent: "center", background: withAlpha(T.accent, D ? 0.16 : 0.08), color: T.accent }}>{icon}</span>
            <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13.5, fontWeight: 600 }}>{title}</div>
                <div style={{ fontSize: 12, color: T.muted, marginTop: 2, lineHeight: 1.45, overflowWrap: "anywhere" }}>{sub}</div>
            </div>
            {control}
        </div>
    );
    const screenIcon = <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8M12 16v4" /></svg>;

    const pushSub = {
        native: "Not available inside the app yet. Fired alerts still appear in the bell.",
        "ios-install": "On iPhone or iPad, add TradeEdge to your Home Screen (Share › Add to Home Screen) and open it from there.",
        unsupported: "This browser doesn't support notifications.",
        "not-configured": "Not set up on the server yet.",
    }[support] || (device === "blocked" ? "Blocked in browser settings. Allow notifications for this site, then reload." : device === "on" ? "On for this browser. Turn on in each browser you use." : "Pop-up alerts on this computer or phone, even when TradeEdge is closed.");

    return (
        <div style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: 14, overflow: "hidden" }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, padding: "12px 16px" }}>
                <div style={{ fontSize: 13.5, fontWeight: 650 }}>Notifications</div>
                <button type="button" onClick={test} disabled={!!busy || device !== "on"}
                    style={{ border: 0, background: "transparent", color: T.accent, font: `600 12.5px ${SANS}`, cursor: "pointer", opacity: busy === "test" ? 0.6 : 1 }}>{busy === "test" ? "Sending…" : "Send test"}</button>
            </div>
            {row(screenIcon, "Browser notifications", pushSub,
                support === "ok" && device !== "blocked"
                    ? toggle(device === "on", device === "on" ? disablePush : enablePush, device === "checking" || busy === "push", "Browser notifications on this device")
                    : null)}
            {msg && <div role="status" style={{ padding: "10px 16px", borderTop: `1px solid ${T.borderSubtle || T.border}`, fontSize: 12.5, lineHeight: 1.5, color: msg.tone === "bad" ? T.red : T.green, background: withAlpha(msg.tone === "bad" ? T.red : T.green, D ? 0.08 : 0.05) }}>{msg.text}</div>}
        </div>
    );
}

/* ════════════════════════════════════════════════════════════════════════════
   Alerts page
   ════════════════════════════════════════════════════════════════════════════ */
export default function AlertsPage({ T, session, getToken, onTickerClick, onLoginRequired }) {
    const api = useApi(getToken);
    const [mobile, setMobile] = useState(() => typeof window !== "undefined" && window.innerWidth < 768);
    const [wide, setWide] = useState(() => typeof window !== "undefined" && window.innerWidth >= 1180);
    const [alerts, setAlerts] = useState(null);
    const [events, setEvents] = useState(null);
    const [snaps, setSnaps] = useState({});
    const [insiders, setInsiders] = useState({});
    const [tab, setTab] = useState("active");
    const [q, setQ] = useState("");
    const [error, setError] = useState("");
    const [confirmDel, setConfirmDel] = useState(null);
    const [busy, setBusy] = useState(null);

    useEffect(() => { const f = () => { setMobile(window.innerWidth < 768); setWide(window.innerWidth >= 1180); }; window.addEventListener("resize", f); return () => window.removeEventListener("resize", f); }, []);

    const load = useCallback(async () => {
        if (!session) return;
        setError("");
        try {
            const [a, e] = await Promise.all([api.listAlerts(), api.listEvents(40)]);
            setAlerts(a || []); setEvents(e || []);
            const its = [...new Set((a || []).filter(x => isInsider(x.kind)).map(x => x.ticker))].slice(0, 300);
            if (its.length) api.insiderStatus(its).then(setInsiders);
            const ts = [...new Set((a || []).map(x => x.ticker))].slice(0, 300);
            if (ts.length) { const s = await api.snapshots(ts); setSnaps(Object.fromEntries((s || []).map(x => [x.ticker, x]))); }
        } catch (err) { setError(err.message || "Could not load alerts."); setAlerts(a => a || []); setEvents(e => e || []); }
    }, [api, session]);

    useEffect(() => { load(); }, [load]);
    useEffect(() => { window.addEventListener(CHANGED, load); return () => window.removeEventListener(CHANGED, load); }, [load]);

    const counts = useMemo(() => {
        const a = alerts || [];
        return { active: a.filter(x => x.status === "active").length, triggered: a.filter(x => x.status === "triggered").length, paused: a.filter(x => x.status === "paused").length, all: a.length };
    }, [alerts]);
    const stats = useMemo(() => {
        const ev = events || [];
        const monthAgo = Date.now() - 30 * 864e5;
        const near = (alerts || []).filter(a => a.status === "active" && ["price_above", "price_below"].includes(a.kind)).filter(a => { const s = snaps[a.ticker]; if (!s) return false; return Math.abs(+a.threshold / +s.close - 1) <= 0.02; }).length;
        return { fired30: ev.filter(e => new Date(e.created_at).getTime() > monthAgo).length, unread: ev.filter(e => !e.read_at).length, near };
    }, [alerts, events, snaps]);

    const list = useMemo(() => {
        const s = q.trim().toUpperCase();
        return (alerts || []).filter(a => tab === "all" || a.status === tab).filter(a => !s || a.ticker.includes(s) || (a.note || "").toUpperCase().includes(s));
    }, [alerts, tab, q]);

    const patch = async (a, p) => {
        setBusy(a.id);
        try { const r = await api.updateAlert(a.id, p); const row = Array.isArray(r) ? r[0] : r; setAlerts(xs => xs.map(x => (x.id === a.id ? { ...x, ...row } : x))); notifyChanged(); }
        catch (e) { setError(e.message); }
        finally { setBusy(null); }
    };
    const remove = async (a) => {
        setBusy(a.id);
        try { await api.deleteAlert(a.id); setAlerts(xs => xs.filter(x => x.id !== a.id)); setConfirmDel(null); notifyChanged(); }
        catch (e) { setError(e.message); }
        finally { setBusy(null); }
    };
    const markAll = async () => { try { await api.markRead(null); setEvents(ev => (ev || []).map(e => ({ ...e, read_at: e.read_at || new Date().toISOString() }))); notifyChanged(); } catch (e) { setError(e.message); } };

    const D = isDark(T);
    const card = { background: T.surface, border: `1px solid ${T.border}`, borderRadius: 14, boxShadow: D ? "none" : "0 1px 2px rgba(15,23,42,0.04)" };

    /* Logged out */
    if (!session) {
        return (
            <div className="al-root" style={{ flex: 1, overflowY: "auto", background: T.bg }}>
                <style>{css(T)}</style>
                <div style={{ maxWidth: 760, margin: "0 auto", padding: mobile ? "28px 16px 80px" : "64px 28px 80px", textAlign: "center" }}>
                    <span style={{ display: "inline-flex", width: 56, height: 56, borderRadius: 16, alignItems: "center", justifyContent: "center", background: withAlpha(T.accent, D ? 0.18 : 0.08), color: T.accent, marginBottom: 18 }}><Ico n="bell" s={26} /></span>
                    <h1 style={{ margin: 0, fontSize: mobile ? 24 : 30, fontWeight: 650, letterSpacing: "-0.02em" }}>Never miss a breakout</h1>
                    <p style={{ margin: "10px auto 24px", maxWidth: 520, fontSize: 15, lineHeight: 1.6, color: T.subtext }}>Get alerted when a stock hits your price, enters Stage 2, reclaims its 200-day average, nears a 52-week high or its RS rating jumps. Checked every trading day after the close.</p>
                    <button type="button" className="al-btn primary" style={{ height: 42, padding: "0 22px", fontSize: 14 }} onClick={onLoginRequired}>Log in to set alerts</button>
                </div>
            </div>
        );
    }

    const tabs = [["active", "Active"], ["triggered", "Fired"], ["paused", "Paused"], ["all", "All"]];

    const renderRow = (a) => {
        const s = snaps[a.ticker];
        const st = standing(a, s, insiders[a.ticker]);
        const statusTone = a.status === "active" ? T.green : a.status === "triggered" ? T.accent : T.muted;
        const statusText = a.status === "active" ? "Active" : a.status === "triggered" ? "Fired" : "Paused";
        const actions = (
            <div style={{ display: "flex", alignItems: "center", gap: 2, justifyContent: "flex-end" }}>
                {confirmDel === a.id ? (
                    <>
                        <span style={{ fontSize: 12, color: T.muted, marginRight: 4 }}>Delete?</span>
                        <button type="button" className="al-btn" disabled={busy === a.id} onClick={() => remove(a)} style={{ height: 30, padding: "0 10px", fontSize: 12, color: "#fff", background: T.red, borderColor: T.red }}>Delete</button>
                        <button type="button" className="al-btn" onClick={() => setConfirmDel(null)} style={{ height: 30, padding: "0 10px", fontSize: 12 }}>Keep</button>
                    </>
                ) : (
                    <>
                        {a.status === "triggered"
                            ? <button type="button" className="al-icon-btn" title="Re-arm" aria-label="Re-arm alert" disabled={busy === a.id} onClick={() => patch(a, { status: "active" })}><Ico n="rearm" s={15} /></button>
                            : <button type="button" className="al-icon-btn" title={a.status === "paused" ? "Resume" : "Pause"} aria-label={a.status === "paused" ? "Resume alert" : "Pause alert"} disabled={busy === a.id} onClick={() => patch(a, { status: a.status === "paused" ? "active" : "paused" })}><Ico n={a.status === "paused" ? "play" : "pause"} s={14} /></button>}
                        <button type="button" className="al-icon-btn" title="Edit" aria-label="Edit alert" onClick={() => window.dispatchEvent(new CustomEvent(OPEN, { detail: { ticker: a.ticker, editing: a } }))}><Ico n="edit" s={14} /></button>
                        <button type="button" className="al-icon-btn danger" title="Delete" aria-label="Delete alert" onClick={() => setConfirmDel(a.id)}><Ico n="trash" s={14} /></button>
                    </>
                )}
            </div>
        );
        const progress = st && st.pct != null && a.status === "active" && !st.met ? (
            <div style={{ height: 3, borderRadius: 2, background: T.mutedFill, overflow: "hidden", marginTop: 6, maxWidth: 160 }}>
                <div style={{ width: `${Math.round(st.pct * 100)}%`, height: "100%", background: st.pct > 0.97 ? (T.amber || "#b7791f") : T.accent, borderRadius: 2 }} />
            </div>
        ) : null;

        if (mobile) {
            return (
                <div key={a.id} className="al-fade" style={{ padding: "14px 14px 12px", borderBottom: `1px solid ${T.borderSubtle || T.border}` }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <button type="button" className="al-tkr" onClick={() => onTickerClick && onTickerClick(a.ticker)}>{a.ticker}</button>
                        {a.repeat && <span title="Repeats" style={{ color: T.muted }}><Ico n="repeat" s={12} /></span>}
                        <span style={{ marginLeft: "auto", fontSize: 11.5, fontWeight: 600, color: statusTone, display: "inline-flex", alignItems: "center", gap: 5 }}><span style={{ width: 6, height: 6, borderRadius: "50%", background: statusTone }} />{statusText}</span>
                    </div>
                    <div style={{ fontSize: 14, fontWeight: 550, marginTop: 4 }}>{describe(a)}</div>
                    {a.note && <div style={{ fontSize: 12.5, color: T.muted, marginTop: 2 }}>{a.note}</div>}
                    <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 8, marginTop: 6 }}>
                        <div style={{ minWidth: 0 }}>
                            <div style={{ fontSize: 12.5, color: st && st.met ? (T.amber || "#b7791f") : T.subtext, fontFamily: MONO }}>{a.status === "triggered" && a.triggered_at ? `Fired ${timeAgo(a.triggered_at)}` : st ? st.text : ""}</div>
                            {progress}
                        </div>
                        {actions}
                    </div>
                </div>
            );
        }
        return (
            <div key={a.id} className="al-row al-fade" style={{ display: "grid", gridTemplateColumns: "minmax(108px, 0.9fr) minmax(0, 2.2fr) minmax(150px, 1.3fr) 92px 112px", alignItems: "center", gap: 14, padding: "12px 16px", borderBottom: `1px solid ${T.borderSubtle || T.border}` }}>
                <div style={{ minWidth: 0 }}>
                    <button type="button" className="al-tkr" onClick={() => onTickerClick && onTickerClick(a.ticker)}>{a.ticker}</button>
                    <div style={{ fontSize: 11.5, color: T.muted, marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{s ? s.name : ""}</div>
                </div>
                <div style={{ minWidth: 0 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 13.5, fontWeight: 550 }}>
                        <span style={{ color: kindIcon(a.kind) === "down" ? T.red : T.green }}><Ico n={kindIcon(a.kind)} s={14} /></span>
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{describe(a)}</span>
                        {a.repeat && <span title="Repeats every time" style={{ color: T.muted, display: "inline-flex" }}><Ico n="repeat" s={12} /></span>}
                    </div>
                    {a.note && <div style={{ fontSize: 12, color: T.muted, marginTop: 3, paddingLeft: 21, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{a.note}</div>}
                </div>
                <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 12.5, fontFamily: MONO, color: st && st.met && a.status === "active" ? (T.amber || "#b7791f") : T.subtext, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                        {a.status === "triggered" && a.triggered_at ? `Fired ${timeAgo(a.triggered_at)}` : st ? st.text : "—"}
                    </div>
                    {progress}
                </div>
                <div>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "3px 9px", borderRadius: 999, fontSize: 11.5, fontWeight: 600, color: statusTone, background: withAlpha(statusTone, D ? 0.14 : 0.08) }}>
                        <span style={{ width: 6, height: 6, borderRadius: "50%", background: statusTone }} />{statusText}
                    </span>
                </div>
                {actions}
            </div>
        );
    };

    const feed = (
        <div style={{ ...card, overflow: "hidden" }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "12px 16px", borderBottom: `1px solid ${T.border}` }}>
                <div style={{ fontSize: 13.5, fontWeight: 650 }}>Recent activity</div>
                {stats.unread > 0 && <button type="button" onClick={markAll} style={{ border: 0, background: "transparent", color: T.accent, font: `600 12.5px ${SANS}`, cursor: "pointer" }}>Mark all read</button>}
            </div>
            <div style={{ maxHeight: wide ? 420 : "none", overflowY: "auto" }}>
                {events == null && <div style={{ padding: 16, color: T.muted, fontSize: 13 }}>Loading…</div>}
                {events && events.length === 0 && <div style={{ padding: "26px 18px", color: T.muted, fontSize: 13, textAlign: "center", lineHeight: 1.6 }}>Nothing has fired yet. Price and signal alerts are checked each trading day at about 5:30 pm IST, insider alerts when new filings are saved.</div>}
                {events && events.map(e => (
                    <button key={e.id} type="button" className="al-row" onClick={() => onTickerClick && onTickerClick(e.ticker)}
                        style={{ display: "flex", gap: 10, width: "100%", textAlign: "left", padding: "11px 16px", border: 0, borderBottom: `1px solid ${T.borderSubtle || T.border}`, background: "transparent", color: T.text, cursor: "pointer", fontFamily: SANS }}>
                        <span style={{ color: kindIcon(e.kind) === "down" ? T.red : T.green, paddingTop: 2 }}><Ico n={kindIcon(e.kind)} s={14} /></span>
                        <span style={{ flex: 1, minWidth: 0 }}>
                            <span style={{ display: "block", fontSize: 13, lineHeight: 1.45, fontWeight: e.read_at ? 450 : 600 }}>{e.message}</span>
                            <span style={{ display: "block", fontSize: 11.5, color: T.muted, marginTop: 2 }}>{timeAgo(e.created_at)}</span>
                        </span>
                        {!e.read_at && <span style={{ width: 7, height: 7, marginTop: 6, borderRadius: "50%", background: T.accent, flex: "0 0 auto" }} />}
                    </button>
                ))}
            </div>
        </div>
    );

    return (
        <div className="al-root" style={{ flex: 1, overflowY: "auto", background: T.bg }}>
            <style>{css(T)}</style>
            <div style={{ maxWidth: 1440, margin: "0 auto", padding: mobile ? "16px 12px 96px" : "26px 28px 56px" }}>
                {/* Header */}
                <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 16, flexWrap: "wrap", marginBottom: 16 }}>
                    <div style={{ minWidth: 0 }}>
                        <div style={{ fontFamily: MONO, fontSize: 11, fontWeight: 600, letterSpacing: ".14em", textTransform: "uppercase", color: T.accent, marginBottom: 6 }}>Alerts</div>
                        <h1 style={{ margin: 0, fontSize: mobile ? 24 : 30, fontWeight: 600, letterSpacing: "-0.022em", lineHeight: 1.15 }}>Price & signal alerts</h1>
                        <p style={{ margin: "6px 0 0", fontSize: 14, color: T.subtext, lineHeight: 1.55 }}>Checked every trading day after the close (about 5:30 pm IST). Insider alerts are checked when new filings are saved. Fired alerts land in the bell.</p>
                    </div>
                    <button type="button" className="al-btn primary" style={{ height: 38, padding: "0 18px" }} onClick={() => openAlertDialog("")}><Ico n="plus" s={15} w={2.4} />New alert</button>
                </div>

                {/* KPIs */}
                <div className={mobile ? "al-hscroll" : undefined} style={mobile ? { margin: "0 -12px 16px", padding: "2px 12px 4px" } : { marginBottom: 16 }}>
                    <div style={{ display: mobile ? "flex" : "grid", gridTemplateColumns: "repeat(4, minmax(0,1fr))", gap: 12, width: mobile ? "max-content" : "auto" }}>
                        {[
                            ["Active", counts.active, `${counts.all} alerts in total`],
                            ["Fired · 30 days", stats.fired30, `${counts.triggered} waiting to re-arm`],
                            ["Unread", stats.unread, stats.unread ? "in the bell" : "all caught up"],
                            ["Near trigger", stats.near, "price within 2% of level", stats.near ? (T.amber || "#b7791f") : null],
                        ].map(([l, v, sub, tone]) => (
                            <div key={l} style={{ ...card, padding: "14px 16px", minWidth: mobile ? 168 : 0 }}>
                                <div style={{ fontSize: 12.5, color: T.subtext, fontWeight: 500 }}>{l}</div>
                                <div style={{ fontFamily: MONO, fontSize: 22, fontWeight: 600, letterSpacing: "-0.02em", margin: "6px 0 4px", color: tone || T.text }}>{alerts == null ? "—" : v}</div>
                                <div style={{ fontSize: 12, color: T.muted }}>{sub}</div>
                            </div>
                        ))}
                    </div>
                </div>

                {error && <div role="alert" style={{ marginBottom: 12, padding: "10px 14px", borderRadius: 10, background: withAlpha(T.red, 0.08), border: `1px solid ${withAlpha(T.red, 0.25)}`, color: T.red, fontSize: 13 }}>{/relation .* does not exist|user_alerts/.test(error) ? "Alerts aren't set up on the server yet. Run alerts_backend.sql in Supabase." : error}</div>}

                <div style={{ display: "grid", gridTemplateColumns: wide ? "minmax(0,1fr) 360px" : "minmax(0,1fr)", gap: 16, alignItems: "start" }}>
                    <div style={{ ...card, overflow: "hidden", minWidth: 0 }}>
                        {/* Toolbar */}
                        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", padding: 8, borderBottom: `1px solid ${T.border}` }}>
                            <div className={mobile ? "al-hscroll" : undefined} style={{ flex: mobile ? "1 1 100%" : "0 0 auto", order: mobile ? 2 : 0 }}>
                                <div style={{ display: "inline-flex", gap: 2, padding: 3, borderRadius: 10, background: T.mutedFill }}>
                                    {tabs.map(([id, l]) => (
                                        <button key={id} type="button" onClick={() => setTab(id)} aria-pressed={tab === id}
                                            style={{ display: "inline-flex", alignItems: "center", gap: 6, height: 30, padding: "0 12px", border: 0, borderRadius: 8, cursor: "pointer", font: `${tab === id ? 600 : 500} 13px ${SANS}`, whiteSpace: "nowrap", background: tab === id ? T.surface : "transparent", color: tab === id ? T.text : T.subtext, boxShadow: tab === id ? "0 1px 2px rgba(0,0,0,0.08)" : "none" }}>
                                            {l}<span style={{ fontFamily: MONO, fontSize: 11.5, color: T.muted }}>{counts[id]}</span>
                                        </button>
                                    ))}
                                </div>
                            </div>
                            <div style={{ position: "relative", flex: mobile ? "1 1 100%" : "0 1 240px", marginLeft: mobile ? 0 : "auto" }}>
                                <span style={{ position: "absolute", left: 11, top: "50%", transform: "translateY(-50%)", color: T.muted }}><Ico n="search" s={14} /></span>
                                <input className="al-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by ticker or note" style={{ height: 36, paddingLeft: 32, fontSize: 13, background: T.mutedFill }} />
                            </div>
                        </div>

                        {!mobile && list.length > 0 && (
                            <div style={{ display: "grid", gridTemplateColumns: "minmax(108px, 0.9fr) minmax(0, 2.2fr) minmax(150px, 1.3fr) 92px 112px", gap: 14, padding: "9px 16px", background: D ? "#0d1828" : "#fafaf8", borderBottom: `1px solid ${T.border}`, fontFamily: MONO, fontSize: 10.5, fontWeight: 600, letterSpacing: ".08em", textTransform: "uppercase", color: T.muted }}>
                                <span>Stock</span><span>Condition</span><span>Now</span><span>Status</span><span style={{ textAlign: "right" }}>Actions</span>
                            </div>
                        )}

                        {alerts == null && [0, 1, 2].map(i => <div key={i} style={{ height: 58, margin: "8px 16px", borderRadius: 10, background: T.mutedFill, opacity: 0.6 }} />)}
                        {alerts && list.map(renderRow)}
                        {alerts && list.length === 0 && (
                            <div style={{ padding: "44px 20px", textAlign: "center" }}>
                                <span style={{ display: "inline-flex", width: 44, height: 44, borderRadius: 12, alignItems: "center", justifyContent: "center", background: T.mutedFill, color: T.muted, marginBottom: 12 }}><Ico n="bell" s={20} /></span>
                                <div style={{ fontSize: 15, fontWeight: 600 }}>{alerts.length === 0 ? "No alerts yet" : q ? `Nothing matches "${q}"` : `No ${tab === "triggered" ? "fired" : tab} alerts`}</div>
                                <div style={{ fontSize: 13, color: T.muted, margin: "6px 0 16px" }}>{alerts.length === 0 ? "Start with a price level or a Stage 2 alert on a stock you follow." : "Try another tab."}</div>
                                {alerts.length === 0 && <button type="button" className="al-btn primary" onClick={() => openAlertDialog("")}><Ico n="plus" s={14} w={2.4} />Create your first alert</button>}
                            </div>
                        )}
                    </div>
                    <div style={{ display: "flex", flexDirection: "column", gap: 16, minWidth: 0, position: wide ? "sticky" : "static", top: 16 }}>
                        <NotificationSettings T={T} api={api} />
                        {feed}
                    </div>
                </div>
            </div>
        </div>
    );
}

/* ── Host: one dialog for the whole app, opened via openAlertDialog() ────── */
export function AlertDialogHost({ T, session, getToken, onLoginRequired }) {
    const [state, setState] = useState({ open: false, ticker: "", kind: "", editing: null });
    useNotificationClicks();
    useEffect(() => {
        const onOpen = (e) => {
            if (!session) { onLoginRequired && onLoginRequired(); return; }
            const d = (e && e.detail) || {};
            setState({ open: true, ticker: d.ticker || "", kind: d.kind || "", editing: d.editing || null });
        };
        window.addEventListener(OPEN, onOpen);
        return () => window.removeEventListener(OPEN, onOpen);
    }, [session, onLoginRequired]);
    return (
        <AlertDialog T={T} getToken={getToken} open={state.open} ticker={state.ticker} kind={state.kind} editing={state.editing}
            onClose={() => setState(s => ({ ...s, open: false }))} />
    );
}
