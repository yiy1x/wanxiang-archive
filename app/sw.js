const BUILD_TAG = 'wanxiang-archive-v1';
const CACHE_PREFIX = `wanxiang-archive@${encodeURIComponent(new URL(self.registration.scope).pathname)}-`;
const CACHE_NAME = CACHE_PREFIX + BUILD_TAG;
const APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './game.css',
  './cloud.css',
  './manifest.webmanifest',
  './assets/icon.svg',
  './assets/observatory.svg',
  './assets/skyline.svg',
  './assets/icon-192.png',
  './assets/icon-512.png',
  './js/catalog.js',
  './js/engine.js',
  './js/crypto.js',
  './js/sync.js',
  './js/storage.js',
  './js/app.js',
  './js/presentation.js',
  './js/director.js',
  './js/director-ui.js',
  './js/game.js',
  './js/game-ui.js',
  './js/review.js',
  './js/cloud-config.js',
  './js/cloud-client.js',
  './js/cloud-ui.js',
  './js/trusted-device.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || !url.href.startsWith(self.registration.scope)) {
    return;
  }
  event.respondWith(
    caches.open(CACHE_NAME).then(cache => cache.match(event.request)).then((cached) => {
      return cached || fetch(event.request).catch(() => new Response('离线缓存中没有这个页面，请联网后重试。', {status: 503}));
    }),
  );
});
