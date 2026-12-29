import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import config from '../vite.config.mjs';

const origin = 'https://forth.example';

function buildWorker(script = 'app()') {
  const assets = {
    'index.html': { type: 'asset', source: '<html></html>' },
    'assets/app-xyz.js': { type: 'chunk', code: script },
    'assets/app-xyz.css': { type: 'asset', source: 'main { display: grid; }' },
  };
  let emitted;
  config.plugins[0].generateBundle.handler.call({
    error(message) { throw new Error(message); },
    emitFile(value) { emitted = value; },
  }, {}, assets);
  assert.equal(emitted.fileName, 'sw.js');
  return emitted.source;
}

test('PWA bundle versions its cache and publishes install icons at their declared sizes', async () => {
  assert.equal(buildWorker(), buildWorker());
  assert.notEqual(buildWorker(), buildWorker('updatedApp()'));
  const manifest = JSON.parse(await readFile(new URL('../public/manifest.webmanifest', import.meta.url)));
  assert.equal(manifest.id, '/');
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.display, 'standalone');
  for (const { src, sizes } of manifest.icons) {
    const image = await readFile(new URL('../public' + src, import.meta.url));
    assert.equal(image.subarray(1, 4).toString(), 'PNG');
    assert.equal(`${image.readUInt32BE(16)}x${image.readUInt32BE(20)}`, sizes);
    assert.ok(buildWorker().includes(src));
  }
});

test('service worker caches the static shell and leaves authenticated API requests to the network', async () => {
  const handlers = new Map();
  const cached = new Map();
  const previousCaches = ['some-other-app', 'forth-shell-prior'];
  const deleted = [];
  let releaseCache;
  let claimed = false;
  let activatedWithoutWaiting = false;
  let offline = false;
  let stylesheetType = 'text/css';
  let stylesheetRequests = 0;
  runInNewContext(buildWorker(), {
    URL,
    Request,
    AbortController,
    Response,
    setTimeout,
    clearTimeout,
    fetch(request, options) {
      if (offline) throw new Error('Network unavailable');
      if (request.mode === 'navigate') {
        assert.equal(options.cache, 'no-cache');
        return new Response('live HTML', { headers: { 'content-type': 'text/html' } });
      }
      const url = new URL(request.url);
      assert.equal(url.origin, origin);
      assert.equal(options?.cache ?? request.cache, 'reload');
      if (!options) assert.equal(request.credentials, 'omit');
      if (url.pathname.endsWith('.css')) {
        stylesheetRequests++;
        return new Response(stylesheetType === 'text/css' ? 'main { display: grid; }' : '<html>SPA fallback</html>',
          { headers: { 'content-type': stylesheetType } });
      }
      const type = url.pathname === '/' ? 'text/html' : url.pathname.endsWith('.js') ? 'application/javascript'
        : url.pathname.endsWith('.png') ? 'image/png' : 'application/manifest+json';
      return new Response('static asset', { headers: { 'content-type': type } });
    },
    self: {
      location: { origin },
      addEventListener: (name, listener) => handlers.set(name, listener),
      skipWaiting: async () => {
        assert.ok(cached.has(origin + '/'));
        activatedWithoutWaiting = true;
      },
      clients: { claim: async () => { claimed = true; } },
    },
    caches: {
      open: async name => {
        releaseCache = name;
        return {
          put: async (request, response) => {
            assert.ok(!new URL(request.url).pathname.startsWith('/api/'));
            cached.set(request.url, response);
          },
          match: async url => cached.get(url.href)?.clone(),
        };
      },
      keys: async () => [...previousCaches, releaseCache],
      delete: async key => { deleted.push(key); },
    },
  });

  function lifecycle(name) {
    let completion;
    handlers.get(name)({ waitUntil: value => { completion = value; } });
    return completion;
  }
  function intercept(path, { method = 'GET', mode = 'cors' } = {}) {
    let response;
    handlers.get('fetch')({
      request: { method, mode, url: new URL(path, origin).href },
      respondWith: value => { response = value; },
    });
    return response;
  }

  stylesheetType = 'text/html';
  await assert.rejects(lifecycle('install'), /Invalid offline shell response for \/assets\/app-xyz.css/);
  assert.equal(activatedWithoutWaiting, false);
  assert.equal(cached.size, 0);
  stylesheetType = 'text/css';
  await lifecycle('install');
  assert.ok(activatedWithoutWaiting);
  await lifecycle('activate');
  assert.ok(claimed);
  assert.deepEqual(deleted, ['forth-shell-prior']);
  assert.equal(await (await intercept('/', { mode: 'navigate' })).text(), 'live HTML');
  assert.equal(await (await intercept('/index.html', { mode: 'navigate' })).text(), 'live HTML');
  const stylesheet = origin + '/assets/app-xyz.css';
  cached.set(stylesheet, new Response('<html>SPA fallback</html>', { headers: { 'content-type': 'text/html' } }));
  const beforeRetry = stylesheetRequests;
  assert.equal(await (await intercept('/assets/app-xyz.css')).text(), 'main { display: grid; }');
  assert.equal(cached.get(stylesheet).headers.get('content-type'), 'text/css');
  assert.equal(stylesheetRequests, beforeRetry + 1);
  offline = true;
  assert.equal(await (await intercept('/assets/app-xyz.css')).text(), 'main { display: grid; }');
  assert.equal(await (await intercept('/', { mode: 'navigate' })).text(), 'static asset');
  assert.equal(await (await intercept('/index.html', { mode: 'navigate' })).text(), 'static asset');
  assert.equal(await (await intercept('/calendar?date=2026-12-26', { mode: 'navigate' })).text(), 'static asset');
  assert.equal(await (await intercept('/gym/summary?session=00000000-0000-4000-8000-000000000001', { mode: 'navigate' })).text(), 'static asset');
  assert.equal(await (await intercept('/settings?section=appearance', { mode: 'navigate' })).text(), 'static asset');
  assert.equal(await (await intercept('/gym', { mode: 'navigate' })).text(), 'static asset');
  assert.equal(intercept('/account/setup', { mode: 'navigate' }), undefined);
  assert.equal(intercept('/together?token=example', { mode: 'navigate' }), undefined);
  assert.equal(await (await intercept('/assets/app-xyz.js')).text(), 'static asset');
  assert.equal(intercept('/api/session'), undefined);
  assert.equal(intercept('/api/plans/active'), undefined);
  assert.equal(intercept('/api/intervals/sync', { method: 'POST' }), undefined);
  assert.equal(intercept('/?token=example', { mode: 'navigate' }), undefined);
  assert.equal(intercept('https://elsewhere.example/assets/app-xyz.js'), undefined);
});
