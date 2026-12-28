const CACHE_NAME = 'onyx-v22';
const ASSETS = [
  './',
  './index.html',
  './manifest.json?v=22',
  './css/styles.css?v=22',
  './js/app.js?v=22',
  './js/utils.js',
  './js/storage.js',
  './js/sync.js',
  './js/finance.js',
  './js/charts.js',
  './js/ui/gestures.js',
  './js/ui/inputs.js',
  './js/ui/sheet.js',
  './js/ui/splash.js',
  './js/views/shared.js',
  './js/views/overview.js',
  './js/views/plan.js',
  './js/views/analytics.js',
  './js/views/transactions.js',
  './js/sheets/plan-sheets.js',
  './js/sheets/sync-sheet.js',
  './js/sheets/transaction-sheets.js',
  './assets/favicon.png',
  './assets/icon-180.png',
  './assets/icon-192.png',
  './assets/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  const isNavigate = event.request.mode === 'navigate';

  // Fetch directly with cache:'no-cache' without cloning a 'navigate' Request (which throws in spec-compliant browsers)
  const networkFetch = isNavigate
    ? fetch(event.request.url, { cache: 'no-cache' })
    : fetch(event.request, { cache: 'no-cache' });

  event.respondWith(
    networkFetch
      .then((response) => {
        if (response && response.status === 200 && response.type === 'basic') {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        }
        return response;
      })
      .catch(() =>
        caches.match(event.request).then((cached) => {
          if (cached) return cached;
          return isNavigate ? caches.match('./index.html') : Response.error();
        })
      )
  );
});
