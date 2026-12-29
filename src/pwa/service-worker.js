// The build supplies cacheName and shellUrls for the static files of this release.
const cachePrefix = 'forth-shell-';
const shellPaths = new Set(shellUrls);
const workspacePaths = new Set([
  '/', '/index.html', '/today', '/training', '/training/endurance', '/progress', '/together',
  '/calendar', '/settings', '/profile', '/lifestyle', '/gym', '/gym/setup', '/gym/testing', '/gym/summary',
]);

function isShellResponse(path, response) {
  if (!response?.ok) return false;
  const type = response.headers.get('content-type')?.split(';', 1)[0].trim();
  if (path === '/') return type === 'text/html';
  if (path.endsWith('.css')) return type === 'text/css';
  if (path.endsWith('.js')) return type === 'text/javascript' || type === 'application/javascript';
  if (path.endsWith('.json')) return type === 'application/json';
  if (path.endsWith('.webmanifest')) return type === 'application/manifest+json' || type === 'application/json';
  if (path.endsWith('.png')) return type === 'image/png';
  return !!type && type !== 'text/html';
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    // A deployment can briefly return its SPA fallback for an asset that is not available yet.
    const entries = await Promise.all(shellUrls.map(async path => {
      const request = new Request(new URL(path, self.location.origin), { cache: 'reload', credentials: 'omit' });
      const response = await fetch(request);
      if (!isShellResponse(path, response)) throw new Error('Invalid offline shell response for ' + path);
      return [request, response];
    }));
    const cache = await caches.open(cacheName);
    await Promise.all(entries.map(([request, response]) => cache.put(request, response)));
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
      (name === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(value)) || (name === 'section' && /^[a-z-]{1,30}$/.test(value))
      || (name === 'workout' && value.length <= 300 && /^(?:forth\.(?:session|approved-plan)\.|intervals\/|cloud-plan\/).+/.test(value))
      || (route === '/gym/summary' && name === 'session' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)),
    );
  if (url.search && !workspaceNavigation) return;
  const path = workspaceNavigation ? '/' : url.pathname;
  if (!shellPaths.has(path) || (path === '/' && event.request.mode !== 'navigate')) return;

  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    const cached = cache.match(new URL(path, self.location.origin));
    if (path !== '/') {
      const asset = await cached;
      if (isShellResponse(path, asset)) return asset;
      const response = await fetch(event.request, { cache: 'reload' });
      if (!isShellResponse(path, response)) return Response.error();
      try { await cache.put(event.request, response.clone()); }
      catch { /* Storage may be unavailable even though the asset is usable. */ }
      return response;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3_000);
    try {
      const response = await fetch(event.request, { cache: 'no-cache', signal: controller.signal });
      if (isShellResponse('/', response)) return response;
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
