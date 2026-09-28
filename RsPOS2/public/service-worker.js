// service-worker.js — offline app shell for the RsPos web app.
//
// Firestore keeps its own offline copy of the data (IndexedDB, see
// src/firebase.js); this worker makes the APP itself load with no
// connection: every file of the current build is precached on install
// (the list comes from /precache-manifest.json, written at build time by
// the plugin in vite.config.js), page navigations fall back to the cached
// index.html, and hashed /assets/* files are served cache-first since
// their names change whenever their content does.
const VERSION = "rspos-v8";
const SHELL = ["/", "/index.html", "/manifest.json"];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(VERSION);
    let files = [];
    try {
      const res = await fetch("/precache-manifest.json", { cache: "no-store" });
      if (res.ok) files = await res.json();
    } catch { /* offline during install — cache the shell only */ }
    await cache.addAll(SHELL);
    // One failing file (e.g. removed mid-deploy) shouldn't abort install.
    await Promise.all(files.map((f) => cache.add(f).catch(() => {})));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // Firestore/Auth/fonts handle themselves

  // Page loads: network first (fresh deploys), cached shell when offline.
  if (req.mode === "navigate") {
    event.respondWith((async () => {
      try {
        const fresh = await fetch(req);
        const cache = await caches.open(VERSION);
        cache.put("/index.html", fresh.clone());
        return fresh;
      } catch {
        return (await caches.match("/index.html")) || (await caches.match("/")) || Response.error();
      }
    })());
    return;
  }

  // Hashed build files never change content under the same name.
  if (url.pathname.startsWith("/assets/")) {
    event.respondWith((async () => {
      const hit = await caches.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) (await caches.open(VERSION)).put(req, res.clone());
      return res;
    })());
    return;
  }

  // Everything else (icons, manifest): serve cached, refresh in background.
  event.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const hit = await cache.match(req);
    const network = fetch(req).then((res) => { if (res.ok) cache.put(req, res.clone()); return res; }).catch(() => null);
    return hit || (await network) || Response.error();
  })());
});
