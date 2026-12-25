// --- CHEX SERVICE WORKER ----------------------------------------------------
// Bump this on every deploy that changes any cached file. Old caches are
// purged automatically on activate, so this is the only version knob you need.
const CACHE_VERSION = 'chex-v15';
const STATIC_CACHE = `${CACHE_VERSION}-static`;
const RUNTIME_CACHE = `${CACHE_VERSION}-runtime`;

const SCOPE = self.registration.scope; // e.g. https://usamagulzar.github.io/chex/

// The app shell: everything needed to boot the board offline.
// Paths are relative to SCOPE so this works whether you're hosted at a
// domain root or a sub-path (GitHub Pages project sites).
const PRECACHE_URLS = [
  '',
  'index.html',
  'manifest.json',
  'css/style.css',
  'fonts.css',
  'js/svg.js',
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
  'js/openings.js',
  'js/invites.js',
  'data/openings.json',
  'js/stockfish-18-lite-single.js',
  'js/stockfish-18-lite-single.wasm',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'offline.html'
].map((p) => new URL(p, SCOPE).toString());

// Never cache Firebase's live data channels — these must always hit the
// network, or multiplayer state will go stale / silently fail offline.
const NEVER_CACHE_HOSTS = [
  'firestore.googleapis.com',
  'firebaseio.com',
  'identitytoolkit.googleapis.com',
  'securetoken.googleapis.com'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE)
      .then((cache) => cache.addAll(PRECACHE_URLS))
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
  if (!sameOrigin && !CACHEABLE_CDN_HOSTS.includes(url.hostname)) return;

  // Navigations (loading the app itself): network first so players always get
  // the latest shell when online; then the cached page, then the offline page.
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => { putInCache(STATIC_CACHE, req, res); return res; })
        .catch(() =>
          caches.match(req)
            .then((hit) => hit || caches.match(new URL('index.html', SCOPE).toString()))
            .then((hit) => hit || caches.match(new URL('offline.html', SCOPE).toString()))
            .then((hit) => hit || offlineResponse())
        )
    );
    return;
  }

  // Static files (same-origin JS / CSS / wasm / icons / fonts, and the Firebase
  // SDK): serve from cache when we have it and refresh it in the background,
  // otherwise go to the network.
  const cacheName = sameOrigin ? STATIC_CACHE : RUNTIME_CACHE;
  event.respondWith(
    caches.match(req).then((cached) => {
      const network = fetch(req)
        .then((res) => { putInCache(cacheName, req, res); return res; })
        .catch(() => cached || offlineResponse());
      if (cached) {
        event.waitUntil(network.then(() => {}, () => {}));
        return cached;
      }
      return network;
    })
  );
});
