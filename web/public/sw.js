/* Munim offline: keeps the app and the last-seen khata on the phone, so it opens without internet.
 * - App files (/assets/*, hashed): cache first.
 * - The page itself and data (GET /api/...): network first, cached copy when offline.
 * - Fonts: cached copy, refreshed in the background.
 * Entries made offline are queued by the app itself (see offline.ts), not here. */
const VERSION = "munim-v1";
const SHELL = `${VERSION}-shell`;
const API = "munim-api";
const NEVER = /^\/api\/(auth|pay|webhooks|wispr|tts|health|command|payments\/online)/;

self.addEventListener("install", (e) => {
  // Save the page and every file it loads (/assets/… names come from index.html), so the very first visit works offline.
  e.waitUntil((async () => {
    const c = await caches.open(SHELL);
    const page = await fetch("/", { cache: "no-store" });
    const html = await page.clone().text();
    await c.put("/", page);
    const files = [...new Set([...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]))];
    await c.addAll(["/favicon.svg", ...files]);
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== SHELL && k !== API).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

async function networkFirst(req, cacheName, fallbackUrl) {
  const cache = await caches.open(cacheName);
  try {
    const res = await fetch(req);
    if (res.ok) cache.put(fallbackUrl || req, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(fallbackUrl || req);
    if (hit) {
      const h = new Headers(hit.headers);
      h.set("x-munim-offline", "1");
      return new Response(hit.body, { status: hit.status, headers: h });
    }
    throw err;
  }
}

async function cacheFirst(req, cacheName) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok || res.type === "opaque") cache.put(req, res.clone());
  return res;
}

async function staleWhileRevalidate(req, cacheName) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(req);
  const fresh = fetch(req).then((res) => { if (res.ok || res.type === "opaque") cache.put(req, res.clone()); return res; }).catch(() => hit);
  return hit || fresh;
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin === self.location.origin) {
    if (req.mode === "navigate") return e.respondWith(networkFirst(req, SHELL, "/"));
    if (url.pathname.startsWith("/assets/")) return e.respondWith(cacheFirst(req, SHELL));
    if (url.pathname.startsWith("/api/") && !NEVER.test(url.pathname)) return e.respondWith(networkFirst(req, API));
    return;
  }
  if (url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com") e.respondWith(staleWhileRevalidate(req, SHELL));
});

self.addEventListener("message", (e) => {
  if (e.data === "clear-data") e.waitUntil(caches.delete(API));
});
