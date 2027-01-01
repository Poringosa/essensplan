/* Wochenplan & Vorrat – PWA Service Worker
 * Bei Updates einfach CACHE_VERSION hochzählen (z. B. v1.0.1),
 * damit alte Caches automatisch bereinigt werden.
 */
const CACHE_VERSION = 'wochenplan-v1.0.0';

const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './styles.css',
  './styles-pink.css',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './js/constants.js',
  './js/units.js',
  './js/dates.js',
  './js/domain.js',
  './js/openfoodfacts.js',
  './js/storage.js',
  './js/ui.js',
  './js/app.js'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_VERSION).then(function (cache) {
      return cache.addAll(CORE_ASSETS);
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(
        keys
          .filter(function (k) { return k.indexOf('wochenplan-') === 0 && k !== CACHE_VERSION; })
          .map(function (k) { return caches.delete(k); })
      );
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener('fetch', function (event) {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // Externe Anfragen (z. B. OpenFoodFacts) immer direkt über das Netzwerk laufen lassen
  if (url.origin !== self.location.origin) {
    return;
  }

  // Network-First mit automatischer Cache-Aktualisierung & schnellem Offline-Fallback:
  // Online bekommst du Updates sofort beim ersten Öffnen; offline greift sofort der Cache.
  event.respondWith(
    fetch(req)
      .then(function (networkResp) {
        if (networkResp && networkResp.status === 200 && networkResp.type === 'basic') {
          const respClone = networkResp.clone();
          caches.open(CACHE_VERSION).then(function (cache) {
            cache.put(req, respClone);
          });
        }
        return networkResp;
      })
      .catch(function () {
        return caches.match(req, { ignoreSearch: true }).then(function (cached) {
          if (cached) return cached;
          if (req.mode === 'navigate') {
            return caches.match('./index.html', { ignoreSearch: true });
          }
          return new Response('Offline – Datei ist noch nicht im lokalen Cache.', {
            status: 503,
            statusText: 'Offline',
            headers: { 'Content-Type': 'text/plain; charset=utf-8' }
          });
        });
      })
  );
});
