// nativePush.js — phone notifications for the Capacitor app (Android / iOS) via Firebase.
//
//   isNativeApp()                         true inside the Android / iOS app
//   nativePushStatus()                    "on" | "off" | "blocked" | "unavailable"
//   enableNativePush(saveToken)           asks permission, registers, returns the FCM token
//   disableNativePush(deleteToken)        unregisters and forgets the token
//   listenNativePush(onOpen)              at app start: opens the right page when a notification is tapped
//   refreshNativePush(saveToken)          after sign-in: re-saves the (possibly rotated) token if push is on
//
// Needs:  npm install @capacitor/push-notifications && npx cap sync
// plus the Firebase files described in NATIVE-PUSH-SETUP.md.

import { Capacitor } from "@capacitor/core";

const TOKEN_KEY = "te_native_push_token";
const CHANNEL = "alerts";

export const isNativeApp = () => !!(Capacitor.isNativePlatform && Capacitor.isNativePlatform());
const platform = () => (Capacitor.getPlatform && Capacitor.getPlatform()) || "web";
const plugin = () => import("@capacitor/push-notifications").then(m => m.PushNotifications);

export const storedToken = () => { try { return localStorage.getItem(TOKEN_KEY) || ""; } catch { return ""; } };
const remember = (t) => { try { t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ } };

export async function nativePushStatus() {
    if (!isNativeApp()) return "unavailable";
    try {
        const P = await plugin();
        const perm = await P.checkPermissions();
        if (perm.receive === "denied") return "blocked";
        return perm.receive === "granted" && storedToken() ? "on" : "off";
    } catch { return "unavailable"; }
}

// Registers and resolves with the FCM token (or rejects after 20 s).
async function register(P) {
    if (platform() === "android") {
        try { await P.createChannel({ id: CHANNEL, name: "Alerts", description: "Price and signal alerts", importance: 4, visibility: 1, vibration: true }); } catch { /* exists / old Android */ }
    }
    return new Promise((resolve, reject) => {
        const handles = [];
        const done = (fn, v) => { handles.forEach(h => h.then(x => x.remove()).catch(() => { })); clearTimeout(timer); fn(v); };
        const timer = setTimeout(() => done(reject, new Error("The phone didn't return a notification token. Check your connection and try again.")), 20000);
        handles.push(P.addListener("registration", t => done(resolve, t.value)));
        handles.push(P.addListener("registrationError", e => done(reject, new Error(e?.error || "Couldn't register for notifications."))));
        P.register().catch(e => done(reject, e));
    });
}

export async function enableNativePush(saveToken) {
    if (!isNativeApp()) throw new Error("Phone notifications work in the TradeEdge app.");
    const P = await plugin();
    let perm = await P.checkPermissions();
    if (perm.receive === "prompt" || perm.receive === "prompt-with-rationale") perm = await P.requestPermissions();
    if (perm.receive !== "granted") { const e = new Error("Notifications are blocked for TradeEdge. Allow them in your phone's Settings › Apps › TradeEdge › Notifications."); e.blocked = true; throw e; }
    const token = await register(P);
    await saveToken(token, platform());
    remember(token);
    return token;
}

export async function disableNativePush(deleteToken) {
    const t = storedToken();
    remember("");
    if (t && deleteToken) await deleteToken(t).catch(() => { });
    try { const P = await plugin(); await P.unregister(); } catch { /* ignore */ }
}

let listening = false;
// Once, at app start: tapping a notification opens its page (url in the data payload).
export async function listenNativePush(onOpen) {
    if (!isNativeApp() || listening) return;
    listening = true;
    try {
        const P = await plugin();
        P.addListener("pushNotificationActionPerformed", a => {
            const url = a?.notification?.data?.url;
            if (url && onOpen) onOpen(url);
        });
    } catch (e) { console.warn("[native push]", e?.message || e); }
}

// After sign-in: tokens can rotate, so re-register quietly if push was on and save the current token.
export async function refreshNativePush(saveToken) {
    if (!isNativeApp() || !storedToken() || !saveToken) return;
    try {
        const P = await plugin();
        const perm = await P.checkPermissions();
        if (perm.receive !== "granted") { remember(""); return; }
        const token = await register(P);
        remember(token);
        await saveToken(token, platform());
    } catch (e) { console.warn("[native push]", e?.message || e); }
}
