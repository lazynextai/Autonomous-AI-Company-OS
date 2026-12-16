"use strict";
/**
 * Lazynext AI Slop Checker — service worker (web/sw.js).
 *
 * Offline shell for the in-browser checker. All paths are SCOPE-RELATIVE
 * (built from `self.registration.scope`) so the checker works from any
 * mount path — a repo page, a subfolder static host, or the API server's
 * web root — not just from the origin root.
 *
 * Strategy:
 *   - Page (root + index.html): NETWORK-FIRST — always try the live
 *     page so users get fresh copy; fall back to the cached shell offline.
 *   - Versioned assets (engine modules, app script, styles, manifest,
 *     icons): CACHE-FIRST — the engine never changes URL, so a stale copy
 *     is still consistent and the whole checker keeps working offline.
 *
 * A new version replaces this scope’s shell only after every required asset
 * is available. Never store scans, reports, requests with arguments or API data.
 *
 * CSP note: the checker page's CSP stays intact; this worker only reads
 * requests via the fetch event and never injects scripts.
 */

const SCOPE = new URL(self.registration.scope);
const PREFIX = "lazynext-slop-checker-" + encodeURIComponent(SCOPE.pathname) + "-v";
const CACHE_NAME = PREFIX + "6";
const SHELL_ASSETS = [
  "./",
  "./index.html",
  "./style.css",
  "./app.js",
  "./register-sw.js",
  "./manifest.webmanifest",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/maskable-512.png",
  "../assets/icon-192.png",
  "../assets/favicon.png",
  "../assets/favicon.svg",
  "../assets/apple-touch-icon.png",
];

// Versioned engine modules (UMD, no cache-busting query strings — the file
// content changes with the product, so they ride the same versioned cache).
const ENGINE_ASSETS = [
  "../data/slop-patterns.js",
  "../data/profiles.js",
  "../src/scanner.js",
  "../src/rules-loader.js",
  "../src/claim-review.js",
  "../src/judge-browser.js",
  "../src/rewriter.js",
  "../src/render-checks.js",
  "../src/project-scanner-browser.js",
];

const PAGES = new Set([SCOPE.href, new URL("index.html", SCOPE).href]);
const STATIC = new Set([...SHELL_ASSETS, ...ENGINE_ASSETS].map(path => new URL(path, SCOPE).href));

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // An incomplete update must leave the previous working version in control.
    await cache.addAll([...STATIC].map(url => new Request(url, { cache: "reload" })));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const old = (await caches.keys()).filter(key =>
      (key.startsWith(PREFIX) && key !== CACHE_NAME) || /^lazynext-slop-checker-v[1-4]$/.test(key)
    );
    await Promise.all(old.map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== SCOPE.origin) return;

  // A bookmarked page with a query may open offline, but never cache its URL.
  const page = url.origin + url.pathname;
  if (PAGES.has(page) && (req.mode === "navigate" || req.destination === "document")) {
    event.respondWith(fetch(req).catch(async () => {
      const cache = await caches.open(CACHE_NAME);
      return (await cache.match(page)) || Response.error();
    }));
    return;
  }

  // Only the exact listed files belong to the static cache. Let the browser
  // handle every other request, including same-origin API reads and writes.
  if (!STATIC.has(url.href) || PAGES.has(url.href)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    return (await cache.match(req)) || fetch(req);
  })());
});
