// The build supplies cacheName and shellUrls for the static files of this release.
const cachePrefix = 'forth-shell-';
const shellPaths = new Set(shellUrls);

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    await cache.addAll(shellUrls.map(path =>
      new Request(new URL(path, self.location.origin), { cache: 'reload', credentials: 'omit' }),
    ));
    await self.skipWaiting();
  })());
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
    const cached = cache.match(new URL(path, self.location.origin));
    if (path !== '/') return (await cached) ?? fetch(event.request);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3_000);
    try {
      const response = await fetch(event.request, { cache: 'no-cache', signal: controller.signal });
      if (response.ok) return response;
      return (await cached) ?? response;
    } catch (error) {
      const offline = await cached;
      if (offline) return offline;
      throw error;
    } finally {
      clearTimeout(timer);
    }
  })());
});

self.addEventListener('notificationclick', event => {
  if (event.notification.tag !== 'forth-reminders') return;
  event.notification.close();
  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const app = clients.find(client => new URL(client.url).origin === self.location.origin);
    if (app) await app.focus();
    else await self.clients.openWindow('/');
  })());
});
