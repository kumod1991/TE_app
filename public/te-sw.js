/* TradeEdge push service worker.
 * Registered with scope /te-push/ so it never interferes with page caching or
 * any other service worker; it only receives alert notifications.
 */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
    let d = {};
    try { d = event.data ? event.data.json() : {}; }
    catch { d = { body: event.data ? event.data.text() : "" }; }
    const title = d.title || "TradeEdge alert";
    event.waitUntil(self.registration.showNotification(title, {
        body: d.body || "",
        icon: d.icon || "/tradeedge_logo.png",
        badge: "/tradeedge_logo.png",
        tag: d.tag || "te-alerts",
        renotify: true,
        data: { url: d.url || "/alerts" },
    }));
});

self.addEventListener("notificationclick", (event) => {
    event.notification.close();
    const url = new URL((event.notification.data && event.notification.data.url) || "/alerts", self.location.origin).href;
    event.waitUntil((async () => {
        const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
        const tab = wins.find((w) => new URL(w.url).origin === self.location.origin);
        if (tab) {
            await tab.focus();
            tab.postMessage({ type: "te-open-url", url });
            return;
        }
        await self.clients.openWindow(url);
    })());
});
