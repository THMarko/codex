// The build supplies cacheName and shellUrls for the static files of this release.
const cachePrefix = 'forth-shell-';
const shellPaths = new Set(shellUrls);
const workspacePaths = new Set([
  '/', '/index.html', '/today', '/training', '/training/endurance', '/progress', '/together',
  '/calendar', '/settings', '/profile', '/lifestyle',
]);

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
  if (url.origin !== self.location.origin) return;

  const route = url.pathname.toLowerCase().replace(/\/+$/, '') || '/';
  const workspaceNavigation = event.request.mode === 'navigate' && workspacePaths.has(route)
    && [...url.searchParams].every(([name, value]) =>
      (name === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(value)) || (name === 'section' && /^[a-z-]{1,30}$/.test(value)),
    );
  if (url.search && !workspaceNavigation) return;
  const path = workspaceNavigation ? '/' : url.pathname;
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
