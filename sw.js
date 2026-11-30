// Offline support for Morning Route.
// - App files and the map library are saved on first visit, so the app opens with no signal.
// - Map pictures (tiles) you have looked at are remembered, so those areas still show offline.
// - Route lookups are never cached; they need a signal.

// Bump APP_VERSION whenever index.html changes so phones pick up the new app straight away.
// CDN and tile caches keep their own version so your saved map areas are not wiped by app updates.
const APP_VERSION = "v2";
const APP_CACHE = "app-" + APP_VERSION;
const CDN_CACHE = "cdn-v1";
const TILE_CACHE = "tiles-v1";
const MAX_TILES = 800;

const APP_FILES = [
  "./",
  "index.html",
  "manifest.webmanifest",
  "icon-192.png",
  "icon-512.png",
  "apple-touch-icon.png"
];

const LEAFLET = "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/";
const CDN_FILES = [
  LEAFLET + "leaflet.css",
  LEAFLET + "leaflet.js",
  LEAFLET + "images/marker-icon.png",
  LEAFLET + "images/marker-icon-2x.png",
  LEAFLET + "images/marker-shadow.png",
  LEAFLET + "images/layers.png",
  LEAFLET + "images/layers-2x.png"
];

const TILE_HOSTS = ["tile.openstreetmap.org", "server.arcgisonline.com"];

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const app = await caches.open(APP_CACHE);
    // "reload" skips the browser HTTP cache so the fresh files are saved, not an old copy
    await Promise.all(APP_FILES.map(f => app.add(new Request(f, { cache: "reload" }))));
    const cdn = await caches.open(CDN_CACHE);
    // Save each file on its own so one failure doesn't stop the rest
    await Promise.all(CDN_FILES.map(u =>
      fetch(u, { mode: "cors" }).then(r => { if (r.ok) return cdn.put(u, r); }).catch(() => {})
    ));
    self.skipWaiting();
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const keep = [APP_CACHE, CDN_CACHE, TILE_CACHE];
    const names = await caches.keys();
    await Promise.all(names.filter(n => !keep.includes(n)).map(n => caches.delete(n)));
    await self.clients.claim();
  })());
});

async function trimTiles() {
  const cache = await caches.open(TILE_CACHE);
  const keys = await cache.keys();
  if (keys.length > MAX_TILES) {
    await Promise.all(keys.slice(0, keys.length - MAX_TILES).map(k => cache.delete(k)));
  }
}

self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // Map tiles: use the saved copy if there is one, otherwise fetch and remember it
  if (TILE_HOSTS.includes(url.hostname)) {
    event.respondWith((async () => {
      const cache = await caches.open(TILE_CACHE);
      const hit = await cache.match(req);
      if (hit) return hit;
      try {
        const res = await fetch(req);
        if (res && (res.ok || res.type === "opaque")) {
          cache.put(req, res.clone());
          trimTiles();
        }
        return res;
      } catch (e) {
        return new Response("", { status: 504 });
      }
    })());
    return;
  }

  // Map library from cdnjs: saved copy first
  if (url.hostname === "cdnjs.cloudflare.com") {
    event.respondWith((async () => {
      const cache = await caches.open(CDN_CACHE);
      const hit = await cache.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res && res.ok) cache.put(req, res.clone());
      return res;
    })());
    return;
  }

  // The app's own files: show the saved copy straight away, refresh it in the background
  if (url.origin === self.location.origin) {
    event.respondWith((async () => {
      const cache = await caches.open(APP_CACHE);
      const hit = await cache.match(req, { ignoreSearch: true });
      const refresh = fetch(req).then(res => {
        if (res && res.ok) cache.put(req, res.clone());
        return res;
      }).catch(() => null);
      if (hit) { event.waitUntil(refresh); return hit; }
      const res = await refresh;
      if (res) return res;
      const fallback = await cache.match("index.html");
      return fallback || new Response("Offline", { status: 503 });
    })());
  }
  // Everything else (the route lookup server) goes straight to the network
});
