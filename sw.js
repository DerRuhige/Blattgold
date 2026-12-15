/* Blattgold Service Worker: haelt die App-Shell fuer die Installation als
   App bereit und macht sie offline faehig. PDFs werden nie gespeichert. */
const CACHE = "blattgold-v1";
const SHELL = [
  "/", "/index.html", "/manifest.webmanifest",
  "/css/style.css", "/js/app.js",
  "/assets/icon-192.png", "/assets/icon-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  /* App-Shell: zuerst Netz (damit Updates sofort kommen), sonst Cache */
  if (url.origin === self.location.origin) {
    event.respondWith(
      fetch(req).then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
        return res;
      }).catch(() => caches.match(req, { ignoreSearch: false }).then((hit) => hit || caches.match("/index.html")))
    );
    return;
  }

  /* CDN-Bibliotheken & OCR-Sprachdaten: cache-first (gross, selten geaendert) */
  event.respondWith(
    caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok && (res.type === "cors" || res.type === "basic")) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
      }
      return res;
    }))
  );
});
