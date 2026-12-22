// telemetry.js — tiny usage & error tracker that writes to your own Supabase
// (public.log_app_events, see app_telemetry.sql). No third-party service.
//
//   initTelemetry({ platform, version, getToken })   once, at app start
//   trackPage(path)                                  on every route change
//   trackAction(name, detail?)                       when a feature is used
//   trackError(error, info?)                         from error boundaries (window errors are automatic)
//
// Batches events and sends at most every 8 s, and when the tab is hidden (keepalive).
// Off in local development and when the browser asks not to be tracked.

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;

const state = {
    on: false, sid: "", platform: "web", version: "", getToken: null,
    queue: [], timer: null, lastPage: "", errorsSent: 0, seenErrors: new Set(),
};

function newSid() {
    try {
        const k = "te_tel_sid";
        let s = sessionStorage.getItem(k);
        if (!s) { s = Math.random().toString(36).slice(2, 10) + Date.now().toString(36); sessionStorage.setItem(k, s); }
        return s;
    } catch { return Math.random().toString(36).slice(2, 12); }
}

// Ticker pages are grouped as /ticker/:symbol so reports count the page, not each stock.
export function normalisePath(p) {
    const path = String(p || "/").split("?")[0].split("#")[0] || "/";
    if (/^\/ticker\//i.test(path)) return "/ticker/:symbol";
    return path.replace(/\/+$/, "") || "/";
}

function push(ev) {
    if (!state.on) return;
    state.queue.push({ ...ev, sid: state.sid, platform: state.platform, v: state.version, vw: Math.round(window.innerWidth || 0), t: Date.now() });
    if (state.queue.length >= 25) flush();
    else if (!state.timer) state.timer = setTimeout(flush, 8000);
}

export async function flush(keepalive = false) {
    clearTimeout(state.timer); state.timer = null;
    if (!state.queue.length || !SUPABASE_URL) return;
    const batch = state.queue.splice(0, 50);
    let token = SUPABASE_ANON_KEY;
    try { token = (state.getToken && (await state.getToken())) || SUPABASE_ANON_KEY; } catch { /* anon */ }
    try {
        await fetch(`${SUPABASE_URL}/rest/v1/rpc/log_app_events`, {
            method: "POST", keepalive,
            headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
            body: JSON.stringify({ p_events: batch }),
        });
    } catch { /* offline — drop quietly */ }
    if (state.queue.length) state.timer = setTimeout(flush, 8000);
}

export function trackPage(path) {
    const p = normalisePath(path);
    if (p === state.lastPage) return;
    state.lastPage = p;
    push({ kind: "page", name: p });
}

export function trackAction(name, detail) {
    push({ kind: "action", name: String(name).slice(0, 120), ...(detail ? { detail } : {}) });
}

export function trackError(error, info = {}) {
    if (!state.on || state.errorsSent >= 20) return;
    const msg = String((error && (error.message || error.reason?.message)) || error || "Unknown error").slice(0, 300);
    if (/ResizeObserver loop|Script error\.?$|Load failed|NetworkError|Failed to fetch/i.test(msg)) return; // browser noise
    const key = msg;
    if (state.seenErrors.has(key)) return;
    state.seenErrors.add(key);
    state.errorsSent += 1;
    const stack = String(error?.stack || error?.reason?.stack || info.componentStack || "").split("\n").slice(0, 8).join("\n").slice(0, 1500);
    push({ kind: "error", name: msg, detail: { page: normalisePath(location.pathname), stack, ...(info.module ? { module: info.module } : {}) } });
    flush();
}

export function initTelemetry({ platform = "web", version = "", getToken = null } = {}) {
    if (state.on || typeof window === "undefined") return;
    const dev = import.meta.env.DEV || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
    const dnt = navigator.doNotTrack === "1" || window.doNotTrack === "1";
    if ((dev && !import.meta.env.VITE_TELEMETRY_DEV) || dnt || import.meta.env.VITE_TELEMETRY === "off") return;
    Object.assign(state, { on: true, sid: newSid(), platform, version, getToken });
    window.addEventListener("error", e => trackError(e.error || e.message));
    window.addEventListener("unhandledrejection", e => trackError(e.reason || "Unhandled promise rejection"));
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flush(true); });
    window.addEventListener("pagehide", () => flush(true));
}

export function setTelemetryToken(getToken) { state.getToken = getToken; }
