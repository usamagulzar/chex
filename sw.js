// --- CHEX SERVICE WORKER ----------------------------------------------------
// Bump this on EVERY deploy: a player keeps the files of one version, all from the same
// deploy, until a new version is here completely. Files are never refreshed one by one,
// because old and new ones don't work together.
const CACHE_VERSION = 'chex-v39';
const STATIC_CACHE = `${CACHE_VERSION}-static`;
const RUNTIME_CACHE = `${CACHE_VERSION}-runtime`;

const SCOPE = self.registration.scope; // e.g. https://usamagulzar.github.io/chex/

// The app shell: everything needed to boot the board offline.
// Paths are relative to SCOPE so this works whether you're hosted at a
// domain root or a sub-path (GitHub Pages project sites).
const PRECACHE_URLS = [
  '',
  'manifest.json',
  'css/style.css',
  'fonts.css',
  'js/svg.js',
  'js/merged-pieces.js',
  'js/audio.js',
  'js/ui.js',
  'js/timer.js',
  'js/analysis.js',
  'js/engine.js',
  'js/variants.js',
  'js/history.js',
  'js/multiplayer.js',
  'js/auth.js',
  'js/app.js',
  'js/bots.js',
  'js/botplay.js',
  'js/premove.js',
  'js/hidden-queen.js',
  'js/rules.js',
  'js/openings.js',
  'js/online.js',
  'js/qrcode.js',
  'js/invites.js',
  'js/grade.js',
  'js/review.js',
  'data/openings.json',
  'js/stockfish-19-lite-single.js',
  'js/stockfish-19-lite-single.wasm',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'offline.html'
].map((p) => new URL(p, SCOPE).toString());

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE)
      .then((cache) => cache.addAll(PRECACHE_URLS.map((url) => new Request(url, { cache: 'no-cache' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => key.startsWith('chex-') && key !== STATIC_CACHE && key !== RUNTIME_CACHE)
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

// Third-party hosts the app needs to boot offline (the Firebase SDK).
// Every other cross-origin request (analytics beacons, Firebase's live data,
// sign-in, browser extensions...) is left alone and goes straight to the
// browser, so a blocked or failing request never turns into a service worker error.
const CACHEABLE_CDN_HOSTS = ['www.gstatic.com'];

// Store a copy of a good response; never let a cache failure break the page.
function putInCache(cacheName, req, res) {
  if (!res || !res.ok || res.status !== 200 || (res.type !== 'basic' && res.type !== 'cors')) return;
  const copy = res.clone();
  caches.open(cacheName)
    .then((cache) => cache.put(req, copy))
    .catch(() => {});
}

// respondWith() must always receive a real Response, never undefined.
const offlineResponse = () =>
  new Response('Offline', { status: 503, statusText: 'Offline', headers: { 'Content-Type': 'text/plain' } });

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return; // never intercept writes
  if (req.headers.has('range')) return; // partial (206) responses can't be cached

  let url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return; // chrome-extension:, data:, blob: ...

  const sameOrigin = url.origin === self.location.origin;
  if (sameOrigin && url.pathname.startsWith('/api/')) return;   // the game server: always live
  if (!sameOrigin && !CACHEABLE_CDN_HOSTS.includes(url.hostname)) return;

  // The app's own page, with or without ?invite=...: from the same version as its scripts.
  // index.html reloads by itself when a newer version has arrived.
  const shell = new URL('', SCOPE);
  const isShell = req.mode === 'navigate' && (url.pathname === shell.pathname || url.pathname === shell.pathname + 'index.html');
  if (req.mode === 'navigate' && !isShell) {
    event.respondWith(
      fetch(req).catch(() => caches.match(new URL('offline.html', SCOPE).toString()).then((hit) => hit || offlineResponse()))
    );
    return;
  }

  // Everything else, and the Firebase SDK: from this version's cache, or the network the first time
  const cacheName = sameOrigin ? STATIC_CACHE : RUNTIME_CACHE;
  event.respondWith(
    caches.open(cacheName)
      .then((cache) => cache.match(isShell ? shell.toString() : req))
      .then((cached) => cached || fetch(req).then((res) => {
        if (!isShell) putInCache(cacheName, req, res);
        return res;
      }))
      .catch(() => offlineResponse())
  );
});
