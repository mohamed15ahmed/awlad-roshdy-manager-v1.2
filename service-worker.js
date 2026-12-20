// =========================================================
// service-worker.js — app-shell caching + offline fallback.
//
// Bump CACHE_VERSION whenever any file changes.
//
// Strategy:
//  - Code & pages (html/js/css/manifest): NETWORK-FIRST (always revalidate),
//    falling back to the cache when offline. This guarantees the user never
//    runs a mix of new and old files after an update, and still works offline.
//  - Fonts & icons (never change without a version bump): cache-first.
// =========================================================
const CACHE_VERSION = "v6-1.3.1";
const CACHE_NAME = `awlad-roshdy-shell-${CACHE_VERSION}`;

const PRECACHE_URLS = [
  "./",
  "./index.html",
  "./offline.html",
  "./manifest.webmanifest",
  "./css/styles.css",
  "./js/app.js",
  "./js/utils.js",
  "./js/security.js",
  "./js/db.js",
  "./js/i18n.js",
  "./js/auth.js",
  "./js/firebase-init.js",
  "./js/cloud-config.js",
  "./js/cloud.js",
  "./js/sync.js",
  "./js/companies.js",
  "./js/invoices.js",
  "./js/images.js",
  "./js/email-reset.js",
  "./js/reset-config.js",
  "./js/backup.js",
  "./js/vendor/fflate.js",
  "./js/screens/auth.js",
  "./js/screens/dashboard.js",
  "./js/screens/companies.js",
  "./js/screens/invoices.js",
  "./js/screens/search.js",
  "./js/screens/settings.js",
  "./js/screens/about.js",
  "./js/screens/trash.js",
  "./js/screens/ui-helpers.js",
  "./js/screens/backup-ui.js",
  "./js/screens/sync-badge.js",
  "./fonts/cairo-arabic-400-normal.woff2",
  "./fonts/cairo-arabic-500-normal.woff2",
  "./fonts/cairo-arabic-600-normal.woff2",
  "./fonts/cairo-arabic-700-normal.woff2",
  "./fonts/cairo-latin-400-normal.woff2",
  "./fonts/cairo-latin-500-normal.woff2",
  "./fonts/cairo-latin-600-normal.woff2",
  "./fonts/cairo-latin-700-normal.woff2",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./icons/apple-touch-icon.png",
  "./icons/favicon-32.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      // cache:"reload" bypasses the browser's HTTP cache so we never precache a stale copy
      .then((cache) => cache.addAll(PRECACHE_URLS.map((u) => new Request(u, { cache: "reload" }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function isStaticAsset(url) {
  return /\.(woff2?|png|jpg|jpeg|webp|ico|svg)$/i.test(url.pathname);
}

async function networkFirst(request, fallbackKey) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const resp = await fetch(request, { cache: "no-cache" }); // revalidate (cheap 304 on GitHub Pages)
    if (resp && resp.status === 200) cache.put(fallbackKey || request, resp.clone());
    return resp;
  } catch (err) {
    const cached = await cache.match(fallbackKey || request, { ignoreSearch: true });
    if (cached) return cached;
    throw err;
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(
      networkFirst(request, "./index.html").catch(() => caches.match("./offline.html"))
    );
    return;
  }

  if (isStaticAsset(url)) {
    event.respondWith(
      caches.match(request).then((cached) => cached || fetch(request).then((resp) => {
        if (resp && resp.status === 200) { const copy = resp.clone(); caches.open(CACHE_NAME).then((c) => c.put(request, copy)); }
        return resp;
      }))
    );
    return;
  }

  event.respondWith(networkFirst(request));
});
