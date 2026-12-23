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
  './js/archive-ui.js',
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
    caches.open(CACHE_NAME).then(cache=>Promise.all(APP_SHELL.map(async path=>{
      const address=new URL(path,self.registration.scope);
      const key=address.href;
      address.searchParams.set('build',BUILD_TAG);
      const response=await fetch(address.href,{cache:'reload',credentials:'omit',redirect:'error'});
      if(!response.ok)throw new Error('Incomplete application shell');
      await cache.put(key,response);
    }))).then(()=>self.skipWaiting()),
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
  const root=new URL(self.registration.scope);
  const shellNavigation=event.request.mode==='navigate'&&[root.pathname,root.pathname+'index.html'].includes(url.pathname);
  const key=shellNavigation?new URL(url.pathname,url.origin).href:event.request;
  event.respondWith(
    caches.open(CACHE_NAME).then(cache => cache.match(key)).then((cached) => {
      return cached || fetch(event.request).catch(() => new Response('离线缓存中没有这个页面，请联网后重试。', {status: 503}));
    }),
  );
});
