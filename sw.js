const CACHE_NAME = 'finflow-v6';
const ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './css/styles.css?v=6',
  './js/app.js?v=6',
  './js/storage.js',
  './js/finance.js',
  './js/charts.js',
  './assets/icon.svg',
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

  // Bypass browser HTTP disk cache when online so iOS PWA gets fresh GitHub Pages updates immediately
  const networkRequest = new Request(event.request, { cache: 'no-cache' });

  event.respondWith(
    fetch(networkRequest)
      .then((response) => {
        if (response && response.status === 200 && response.type === 'basic') {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        }
        return response;
      })
      .catch(() => caches.match(event.request).then((cached) => cached || caches.match('./index.html')))
  );
});
