// Service worker do painel (PWA).
// - Navegação: rede primeiro; offline, usa o último index.html em cache.
// - /assets/* (arquivos com hash gerados pelo Vite): cache primeiro — nunca mudam.
// - API e imagens (/files) não passam por cache. Escopo: só /painel/ (o site público não usa SW).
const VERSION = "maisbike-v2";
const SHELL = ["/painel", "/painel/manifest.webmanifest", "/icons/icon.svg", "/icons/icon-192.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  if (/^\/(api|files)\//.test(url.pathname) || url.pathname.startsWith("/@") || url.pathname.startsWith("/src/")) return;

  if (e.request.mode === "navigate") {
    e.respondWith(
      fetch(e.request)
        .then((res) => {
          if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put("/painel", copy)); }
          return res;
        })
        .catch(() => caches.match("/painel"))
    );
    return;
  }

  if (url.pathname.startsWith("/assets/")) {
    e.respondWith(
      caches.match(e.request).then((hit) =>
        hit || fetch(e.request).then((res) => {
          if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); }
          return res;
        })
      )
    );
  }
});
