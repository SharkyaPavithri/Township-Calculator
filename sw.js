const CACHE = "township-calc-v7";

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const catalog = await fetch("data/catalog.json").then((response) => response.json());
    const images = catalog.products.map((product) => product.image).filter(Boolean);
    const layouts = ["helicopter", "barn", "train", "plane", "Township_App_Logo", "academy_of_industry_view", "academy_of_industry_upgrade"]
      .map((name) => `images/layouts/${name}.png`);
    const files = [...new Set([
      "./",
      "./index.html",
      "./css/app.css",
      "./js/app.js",
      "./js/db.js",
      "./js/engine.js",
      "./data/catalog.json",
      "./manifest.webmanifest",
      "./images/bakery/bread.png",
      ...layouts,
      ...images,
    ])];
    let done = 0;
    for (const file of files) {
      try {
        await cache.add(file);
      } catch (error) {
        // Keep saving the rest. One missing picture must not leave the phone empty.
      }
      done += 1;
      const openClients = await self.clients.matchAll({ includeUncontrolled: true });
      for (const client of openClients) {
        client.postMessage({ type: "cache", done, total: files.length });
      }
    }
    self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)));
    self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || event.request.method !== "GET") return;
  event.respondWith((async () => {
    const cached = await caches.match(event.request, { ignoreSearch: true });
    if (cached) return cached;
    if (event.request.mode === "navigate") {
      const home = await caches.match("./index.html");
      if (home) return home;
    }
    const fresh = await fetch(event.request);
    if (fresh.ok) {
      const cache = await caches.open(CACHE);
      cache.put(event.request, fresh.clone());
    }
    return fresh;
  })());
});
