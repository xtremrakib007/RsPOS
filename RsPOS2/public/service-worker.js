// service-worker.js — precaches the true app shell (CSS + the core JS every
// page imports) on install, and runtime-caches HTML pages network-first as
// each is visited. The original version hardcoded three page URLs in
// SHELL_ASSETS; with 25+ pages now, a hardcoded list would just go stale
// every time a page is added or renamed. Runtime caching means any page the
// user has actually opened once is available offline from then on, with no
// list to maintain. Firestore has its own IndexedDB offline cache (see
// firebase-config.js), so this worker's job is purely the static shell.
//
// v7: static JS/CSS assets were pure cache-first, on the theory that
// "they're versioned by deploy, not by request." That's false — file URLs
// here never change between deploys (no content hash, no query-string
// version), so cache-first meant a browser that had ever fetched, say,
// checkout.js kept serving that exact copy forever, silently ignoring every
// later deploy, until CACHE_NAME was bumped by hand. Several rounds of
// real bug fixes (till-guard.js, cash-register.js, checkout.js) went out
// and appeared to do nothing for already-installed clients because of
// exactly this — not because the fixes were wrong. Fixed by switching
// static assets to stale-while-revalidate (serve the cached copy instantly
// if present, but always also fetch in the background and overwrite the
// cache for next time) so a deploy reaches every client within one extra
// page load, without needing a manual version bump each time. This bump to
// v7 is still needed once, to flush whatever's already wrongly cached on
// devices that hit the old cache-first logic.
const CACHE_NAME = "rspos-shell-v7";
const CORE_ASSETS = [
  "/",
  "/index.html",
  "/public/splash/splash.jpg",
  "/src/css/tokens.css",
  "/src/css/base.css",
  "/src/js/core/session.js",
  "/src/js/core/tenant-db.js",
  "/src/js/core/require-auth.js",
  "/src/js/core/shell.js",
  "/src/js/core/ui.js",
  "/src/config/firebase-config.js",
  "/public/manifest.json",
  "/src/pages/login.html",
  "/src/pages/dashboard.html",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);

  // Never intercept Firestore/Auth/Storage/gstatic SDK traffic, or any
  // third-party CDN (JsBarcode, SheetJS, Google Fonts) — those have their
  // own caching semantics and this worker has no useful offline story for
  // them anyway; let them hit network or fail fast rather than serving a
  // stale cached response.
  if (url.origin !== self.location.origin) return;

  const isHtmlPage = event.request.mode === "navigate" || url.pathname.endsWith(".html");

  if (isHtmlPage) {
    // Network-first for pages: always prefer the freshest version when
    // online, fall back to whatever was last cached when offline, and cache
    // every page successfully fetched so it becomes available offline from
    // then on — this is what replaces the old hardcoded page list.
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          return response;
        })
        .catch(() => caches.match(event.request).then((cached) => cached || caches.match("/src/pages/dashboard.html")))
    );
    return;
  }

  // Stale-while-revalidate for static assets (CSS/JS/icons): answer
  // instantly from cache if we have it (keeps the app fast and usable
  // offline), but ALWAYS also fire a network fetch in the background and
  // overwrite the cache with whatever comes back. This is what actually
  // fixes "I deployed but nothing changed" — a pure cache-first policy
  // (the previous approach) never re-checks the network for a URL it's
  // already cached, so a deploy could go out forever and an
  // already-visited browser would never see it. The network fetch failing
  // (offline) is swallowed silently since the cached response has already
  // been returned.
  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(event.request);
      const networkFetch = fetch(event.request)
        .then((response) => {
          if (response && response.ok) cache.put(event.request, response.clone());
          return response;
        })
        .catch(() => null);
      return cached || (await networkFetch) || Response.error();
    })
  );
});
