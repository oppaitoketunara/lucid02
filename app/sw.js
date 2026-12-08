// オフラインでも開けるように、アプリ本体だけをキャッシュする。外部には一切通信しない。
const CACHE = "lucid02-v15";
const FILES = ["./", "./index.html", "./css/style.css?v=15", "./js/core.js?v=15", "./js/templates.js?v=15", "./js/app.js?v=15", "./manifest.webmanifest",
  "./icons/icon-180.png", "./icons/icon-192.png", "./icons/icon-512.png", "./icons/icon-512-maskable.png"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" })))).then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith("lucid02-") && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return;
  // ネットにつながる時は、ブラウザに残った古いファイルを使わず、必ずサーバーに最新か確認する
  e.respondWith(fetch(e.request.url, { cache: "no-cache", credentials: "same-origin" }).then((r) => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request).then((m) => m || caches.match(e.request, { ignoreSearch: true })).then((m) => m || caches.match("./index.html"))));
});
