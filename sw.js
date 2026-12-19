/* Service worker: Web Push display + click opens the coin link the server built (links.coin_url). */
/* Version: desk-shell-v5 (bump to force clients to drop stale caches) */
var CACHE_VERSION = "desk-shell-v5";
self.addEventListener("install", function (e) { self.skipWaiting(); });
self.addEventListener("activate", function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE_VERSION; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener("push", function (e) {
  var d = {};
  try { d = e.data ? e.data.json() : {}; } catch (x) { d = { title: "Desk", body: e.data ? e.data.text() : "" }; }
  var actions = [];
  (d.actions || []).forEach(function (a) {
    if (a === "buy") actions.push({ action: "open", title: "Buy on FOMO" });
    if (a === "sell") actions.push({ action: "open", title: "Sell on FOMO" });
  });
  e.waitUntil(self.registration.showNotification(d.title || "Desk", {
    body: d.body || "", tag: d.tag || "desk", data: { url: d.url || "./", mint: d.mint || null },
    icon: "./icons/icon-192.png", badge: "./icons/icon-192.png", actions: actions.slice(0, 2)
  }));
});
self.addEventListener("notificationclick", function (e) {
  e.notification.close();
  var url = (e.notification.data && e.notification.data.url) || "./";
  e.waitUntil(self.clients.openWindow(url));
});
