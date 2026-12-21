// The build supplies cacheName and shellUrls for the static files of this release.
const cachePrefix = 'forth-shell-';
const shellPaths = new Set(shellUrls);

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(shellUrls.map(path =>
    new Request(new URL(path, self.location.origin), { cache: 'reload', credentials: 'omit' }),
  ))));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith(cachePrefix) && name !== cacheName) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || url.search) return;

  const path = event.request.mode === 'navigate' && url.pathname === '/index.html' ? '/' : url.pathname;
  if (!shellPaths.has(path) || (path === '/' && event.request.mode !== 'navigate')) return;

  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    return (await cache.match(new URL(path, self.location.origin))) ?? fetch(event.request);
  })());
});
