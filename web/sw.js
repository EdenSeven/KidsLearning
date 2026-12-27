const CACHE_NAME = 'kids-mistakes-v111';
const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/design-system.css',
  './css/app.css',
  './assets/icons/icon.svg',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/icons/icon-maskable-192.png',
  './assets/icons/icon-maskable-512.png',
  './assets/icons/apple-touch-icon.png',
  './assets/themes/theme-light.png',
  './assets/themes/theme-warm.png',
  './assets/themes/theme-mint.png',
  './assets/themes/theme-dark.png',
  './js/seed-data.js?v=111',
  './js/store.js?v=111',
  './js/markdown.js',
  './js/math-tools.js',
  './js/richtext.js',
  './js/ai-service.js?v=111',
  './js/image-utils.js',
  './js/science-data.js?v=111',
  './js/science-exam.js?v=111',
  './js/app.js?v=111'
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
  if (url.pathname.startsWith('/api/')) return;

  // Network-first for local shell so edits appear immediately, offline cache as fallback.
  event.respondWith(
    fetch(event.request, { cache: 'no-cache' })
      .then((res) => {
        const clone = res.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        return res;
      })
      .catch(() => caches.match(event.request))
  );
});
