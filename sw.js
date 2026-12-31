// Keeps the whole app on the device after the first visit. Change VERSION when any file changes.
const VERSION = "lumoslink-2.2.1";
const FILES = ["./", "./index.html", "./send/", "./send/index.html", "./receive/", "./receive/index.html", "./app/style.css", "./app/home.js", "./app/offline.js", "./app/send.js", "./app/receive.js", "./app/plan.js", "./app/link.js", "./app/qr.js", "./app/codec.js", "./app/sender-core.js", "./app/store-core.js", "./app/send-worker.js", "./app/decode-worker.js", "./app/store-worker.js", "./app/advice.js", "./app/turbo.wasm", "./manifest.webmanifest", "./lumos_logo.svg", "./icon-192.png", "./icon-512.png", "./icon-maskable-512.png", "./apple-touch-icon.png"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" })))).then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith("lumoslink-") && k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(VERSION).then((c) => c.match(e.request, { ignoreSearch: true })).then((hit) => hit || fetch(e.request)));
});
