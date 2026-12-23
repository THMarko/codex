import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({ configFile: false, appType: 'custom', optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, ws: false, hmr: false, watch: null } });
after(() => vite.close());
const { handleApi } = await vite.ssrLoadModule('/apps/backend/src/index.ts');
const { buildFamiliarWorkout } = await vite.ssrLoadModule('/packages/engine-core/src/workouts.ts');

const origin = 'https://forth.example';
const owner = 'b0112002-4608-4e13-bec7-e9012a6151fc';
const revision = '53be8e08-3e46-43f3-8f64-8ea4079a742c';
const token = 'synthetic-access';
const env = {
  SUPABASE_URL: 'https://synthetic.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'synthetic-public',
  SUPABASE_SERVER_KEY: 'sb_secret_synthetic', FORTH_OWNER_USER_ID: owner,
  INTERVALS_API_KEY: 'synthetic-provider-key', FORTH_TIME_ZONE: 'UTC',
};

function request(path, { method = 'POST', data, authenticated = true, from = origin, cookie, account } = {}) {
  const headers = new Headers({ Origin: from });
  if (account) headers.set('X-Forth-User', account);
  if (data) headers.set('Content-Type', 'application/json');
  if (cookie || authenticated) headers.set('Cookie', cookie || `__Host-forth-access=${token}`);
  return new Request(origin + '/api/' + path, { method, headers, body: data && JSON.stringify(data) });
}

function fixture(routes, id = owner) {
  const calls = [];
  const fetcher = async (url, init) => {
    const { origin: upstream, pathname, searchParams } = new URL(url);
    const headers = new Headers(init.headers);
    const payload = init.body && JSON.parse(init.body);
    calls.push({ pathname, payload, headers, searchParams });
    if (pathname === '/auth/v1/user') {
      assert.equal(headers.get('Authorization'), `Bearer ${token}`);
      return Response.json({ id });
    }
    if (['/rest/v1/rpc/forth_apply_sync', '/rest/v1/rpc/forth_read_sync'].includes(pathname)) {
      assert.equal(headers.get('apikey'), env.SUPABASE_PUBLISHABLE_KEY);
      assert.equal(headers.get('Authorization'), `Bearer ${token}`);
      assert.equal(Object.hasOwn(payload, 'p_user_id'), false);
    } else if (pathname.startsWith('/rest/v1/')) {
      assert.equal(headers.get('apikey'), env.SUPABASE_SERVER_KEY);
      assert.equal(headers.has('Authorization'), false);
      if (pathname.startsWith('/rest/v1/rpc/')) assert.equal(payload.p_user_id, owner);
    }
    if (upstream === 'https://intervals.icu') assert.equal(headers.get('Authorization'), `Basic ${btoa(`API_KEY:${env.INTERVALS_API_KEY}`)}`);
    assert.ok(Object.hasOwn(routes, pathname), `Unexpected request to ${pathname}`);
    return typeof routes[pathname] === 'function' ? routes[pathname](payload, searchParams) : Response.json(routes[pathname]);
  };
  return { calls, fetcher };
}

test('keeps private data away from unauthorized owners and rejects cross-origin mutations before any network request', async () => {
  const { calls, fetcher } = fixture({}, revision);
  let response = await handleApi(request('intervals/sync', { from: 'https://other.example', data: {} }), env, fetcher);
  assert.equal(response.status, 403);
  assert.equal(calls.length, 0);
  response = await handleApi(request('intervals/sync', { data: { userId: revision } }), env, fetcher);
  assert.equal(response.status, 401);
  assert.deepEqual(calls.map(call => call.pathname), ['/auth/v1/user']);
  assert.match(response.headers.get('cache-control'), /no-store/);
});

test('returns annual imported history and weight only for the signed-in owner', async () => {
  const { fetcher, calls } = fixture({
    '/rest/v1/activities': (_, query) => {
      assert.equal(query.get('user_id'), 'eq.' + owner);
      assert.deepEqual(query.getAll('local_date'), ['gte.2023-03-01', 'lte.2024-02-29']);
      assert.equal(query.get('activity_sources.provider'), 'eq.intervals_icu');
      assert.match(query.get('select'), /activity_sources!inner/);
      assert.match(query.get('select'), /started_at/);
      return Response.json([{ id: revision, local_date: '2024-02-29', sport: 'WALK', started_at: '2024-02-29T11:20:00Z' }]);
    },
    '/rest/v1/daily_wellness': (_, query) => {
      assert.equal(query.get('user_id'), 'eq.' + owner);
      assert.equal(query.get('provider'), 'eq.intervals_icu');
      assert.equal(query.get('or'), '(weight_kg.not.is.null,body_fat_percent.not.is.null)');
      return Response.json([{ local_date: '2024-02-29', weight_kg: 70, body_fat_percent: 20 }]);
    },
  });
  const path = 'intervals/history?through=2024-02-29';
  const unauthenticated = await handleApi(request(path, { method: 'GET', authenticated: false }), env, fetcher);
  assert.equal(unauthenticated.status, 401);
  assert.equal(calls.length, 0);
  const response = await handleApi(request(path, { method: 'GET' }), env, fetcher);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    userId: owner, workouts: [{ id: revision, local_date: '2024-02-29', sport: 'WALK', started_at: '2024-02-29T11:20:00Z' }],
    weights: [{ local_date: '2024-02-29', weight_kg: 70 }],
    bodyFat: [{ local_date: '2024-02-29', body_fat_percent: 20 }],
  });
});


test('pages older imported workouts only for the signed-in owner with a stable tie-breaker', async () => {
  const before = '2023-03-01';
  const local_date = '2022-12-31';
  const started_at = '2022-12-31T08:45:52.123456+00:00';
  const rows = Array.from({ length: 51 }, (_, index) => ({
    id: '00000000-0000-0000-0000-' + String(index + 1).padStart(12, '0'),
    local_date, started_at, sport: 'RUN_OUTDOOR',
    distance_m: 5000, moving_s: 1200, elapsed_s: 1250, avg_hr_bpm: null, ascent_m: 12,
    activity_sources: [{ provider_training_load: index }],
  }));
  const { calls, fetcher } = fixture({
    '/rest/v1/activities': (_, query) => {
      assert.equal(query.get('user_id'), 'eq.' + owner);
      assert.equal(query.get('activity_sources.provider'), 'eq.intervals_icu');
      assert.equal(query.get('activity_sources.provider_deleted_at'), 'is.null');
      assert.equal(query.get('dedupe_status'), 'eq.distinct');
      assert.equal(query.get('local_date'), 'lt.' + before);
      assert.equal(query.get('order'), 'local_date.desc,started_at.desc.nullslast,id.asc');
      assert.equal(query.get('limit'), '51');
      const filter = query.get('or');
      if (filter === null) return Response.json(rows);
      assert.equal(filter, '(local_date.lt.2022-12-31,and(local_date.eq.2022-12-31,or(started_at.lt."2022-12-31T08:45:52.123456+00:00",started_at.is.null,and(started_at.eq."2022-12-31T08:45:52.123456+00:00",id.gt.00000000-0000-0000-0000-000000000050))))');
      return Response.json(rows.slice(50));
    },
  });
  const path = 'intervals/history/older';
  const search = new URLSearchParams({ before });
  const unauthenticated = await handleApi(request(path + '?' + search, { method: 'GET', authenticated: false }), env, fetcher);
  assert.equal(unauthenticated.status, 401);
  assert.equal(calls.length, 0);
  const wrongOwner = fixture({}, revision);
  assert.equal((await handleApi(request(path + '?' + search, { method: 'GET' }), env, wrongOwner.fetcher)).status, 401);
  assert.deepEqual(wrongOwner.calls.map(call => call.pathname), ['/auth/v1/user']);
  const first = await handleApi(request(path + '?' + search + '&userId=' + revision, { method: 'GET' }), env, fetcher);
  assert.equal(first.status, 200);
  assert.match(first.headers.get('cache-control'), /no-store/);
  const { userId, workouts, nextCursor } = await first.json();
  assert.equal(userId, owner);
  assert.equal(workouts.length, 50);
  const { activity_sources, ...workout } = rows[0];
  assert.deepEqual(workouts[0], { ...workout, providerLoad: 0 });
  assert.equal(typeof nextCursor, 'string');
  search.set('cursor', nextCursor);
  const second = await handleApi(request(path + '?' + search, { method: 'GET' }), env, fetcher);
  assert.equal(second.status, 200);
  const last = await second.json();
  assert.deepEqual([...workouts, ...last.workouts].map(row => row.id), rows.map(row => row.id));
  assert.equal(last.nextCursor, null);
  assert.ok(calls.every(call => ['/auth/v1/user', '/rest/v1/activities'].includes(call.pathname)));
});

test('rejects invalid older-history cursors and continues same-day rows without a recorded start', async () => {
  const before = '2023-03-01';
  const id = '00000000-0000-0000-0000-000000000050';
  const { calls, fetcher } = fixture({
    '/rest/v1/activities': (_, query) => {
      assert.equal(query.get('or'), '(local_date.lt.2022-12-31,and(local_date.eq.2022-12-31,started_at.is.null,id.gt.' + id + '))');
      return Response.json([]);
    },
  });
  const path = 'intervals/history/older?';
  const get = query => handleApi(request(path + new URLSearchParams(query), { method: 'GET' }), env, fetcher);
  assert.equal((await get({ before: '2023-02-29' })).status, 400);
  assert.equal((await get({ before, cursor: ['2023-03-02', '2022-12-31', '', id].join('~') })).status, 400);
  assert.equal((await get({ before, cursor: [before, '2022-12-31', '2022-12-31T08:45:00Z),owner.eq.foo', id].join('~') })).status, 400);
  assert.ok(calls.every(call => call.pathname === '/auth/v1/user'));
  const response = await get({ before, cursor: [before, '2022-12-31', '', id].join('~') });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { userId: owner, workouts: [], nextCursor: null });
});

test('opens only the requested owned activity and upgrades an existing older detail cache', async () => {
  const cached = { activity_version: 4, fetched_at: new Date().toISOString(), payload: {
    streams: [{ type: 'time', samples: [0, 1] }], intervals: [],
  } };
  const { fetcher, calls } = fixture({
    '/rest/v1/activities': (_, query) => {
      assert.equal(query.get('user_id'), 'eq.' + owner);
      assert.equal(query.get('id'), 'eq.' + revision);
      assert.equal(query.get('activity_sources.provider_deleted_at'), 'is.null');
      return Response.json([{ id: revision, version: 4, activity_sources: [{ source_id: 'i-requested' }] }]);
    },
    '/rest/v1/intervals_activity_details': (_, query) => {
      assert.equal(query.get('user_id'), 'eq.' + owner);
      assert.equal(query.get('activity_id'), 'eq.' + revision);
      return Response.json([cached]);
    },
    '/api/v1/activity/i-requested': { id: 'i-requested', name: 'Real session', type: 'Run' },
    '/api/v1/activity/i-requested/streams.json': [],
    '/rest/v1/rpc/forth_cache_intervals_detail': payload => {
      assert.equal(payload.p_activity_id, revision);
      assert.equal(payload.p_version, 4);
      assert.equal(payload.p_payload.summary.name, 'Real session');
      return Response.json(null);
    },
  });
  const response = await handleApi(request('intervals/detail', {
    data: { id: revision },
  }), env, fetcher);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).detail.summary.name, 'Real session');
  assert.ok(calls.some(call => call.pathname.endsWith('/i-requested')));
  assert.match(response.headers.get('cache-control'), /no-store/);
});

test('binds the native fetch receiver before contacting Supabase', async t => {
  t.mock.method(globalThis, 'fetch', function (url, init) {
    assert.equal(this, globalThis);
    assert.equal(init.redirect, 'manual');
    assert.equal(new URL(url).pathname, '/auth/v1/token');
    return Promise.resolve(new Response(null, { status: 400 }));
  });
  const response = await handleApi(request('session', {
    authenticated: false, data: { email: 'synthetic@example.test', password: 'synthetic-password' },
  }), env);
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error.code, 'SIGN_IN_FAILED');
});

test('sets secure HttpOnly cookies for the owner and only returns public session state', async () => {
  const authResult = { access_token: token, refresh_token: 'synthetic-refresh', expires_in: 3600, user: { id: owner } };
  const { fetcher } = fixture({ '/auth/v1/token': authResult });
  const response = await handleApi(request('session', {
    authenticated: false, data: { email: 'synthetic@example.test', password: 'synthetic-password' },
  }), env, fetcher);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { configured: true, authenticated: true, userId: owner, intervalsConfigured: true, exportConfigured: false });
  const cookies = response.headers.getSetCookie();
  assert.equal(cookies.length, 2);
  for (const cookie of cookies) assert.match(cookie, /^__Host-forth-.+; Path=\/; Secure; HttpOnly; SameSite=Strict$/);
  const renewed = await handleApi(request('session', { method: 'GET', cookie: '__Host-forth-refresh=synthetic-refresh' }), env, fetcher);
  assert.equal((await renewed.json()).authenticated, true);
});

test('uploads and retrieves browser records through owner-RLS RPCs', async () => {
  const key = 'forth.session.' + revision;
  const value = JSON.stringify({ day: '2026-10-12', sport: 'Walk', note: 'Synced' });
  const operation = { id: revision, key, value, base: null, baseRevision: 0, legacy: true };
  const rows = [{ key, value, revision: 1 }];
  const { fetcher, calls } = fixture({
    '/rest/v1/rpc/forth_apply_sync': payload => {
      assert.deepEqual(payload, { p_operations: [operation] });
      return Response.json(rows);
    },
    '/rest/v1/rpc/forth_read_sync': payload => {
      assert.deepEqual(payload, { p_after: 0 });
      return Response.json(rows);
    },
  });
  const data = { operations: [{ ...operation, userId: revision }], userId: revision };
  let response = await handleApi(request('data-sync', { data, account: revision }), env, fetcher);
  assert.equal(response.status, 409);
  response = await handleApi(request('data-sync', { data, account: owner, authenticated: false }), env, fetcher);
  assert.equal(response.status, 401);
  response = await handleApi(request('data-sync', { account: owner, data: { operations: [{ ...operation, key: 'other-site-token' }] } }), env, fetcher);
  assert.equal(response.status, 400);
  response = await handleApi(request('data-sync?after=-1', { account: owner, method: 'GET' }), env, fetcher);
  assert.equal(response.status, 400);
  assert.equal(calls.some(call => call.pathname.startsWith('/rest/')), false);

  response = await handleApi(request('data-sync', { data, account: owner }), env, fetcher);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { rows });
  response = await handleApi(request('data-sync?after=0', { account: owner, method: 'GET' }), env, fetcher);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { rows });
  assert.match(response.headers.get('cache-control'), /private, no-store/);
});

test('imports an annual range in two provider requests and commits deduplicated workouts and weight', async () => {
  const row = { id: 'synthetic', type: 'Run', start_date_local: '2028-02-29T01:00:00', distance: 2500 };
  const { fetcher, calls } = fixture({
    '/rest/v1/rpc/begin_intervals_sync': revision,
    '/api/v1/athlete/0/activities': [row, { ...row }],
    '/api/v1/athlete/0/wellness': [{ id: '2028-02-29', sleepSecs: 23100, weight: 72.6 }],
    '/rest/v1/activities': [],
    '/rest/v1/rpc/forth_finish_intervals_refresh': payload => {
      assert.equal(payload.p_run_id, revision);
      assert.equal(payload.p_activities.length, 1);
      assert.equal(payload.p_activities[0].avgHrBpm, null);
      assert.equal(payload.p_wellness[0].sleepSeconds, 23100);
      assert.equal(payload.p_wellness[0].weightKg, 72.6);
      assert.equal(payload.p_quality.activitiesReceived, 2);
      assert.equal(payload.p_quality.activitiesDuplicates, 1);
      return Response.json({ activities: 1, wellness: 1 });
    },
  });
  const response = await handleApi(request('intervals/sync', { data: { from: '2027-03-01', toExclusive: '2028-03-01' } }), env, fetcher);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).activities.quality.duplicates, 1);
  assert.equal(calls.filter(call => call.pathname.includes('forth_finish_intervals_refresh')).length, 1);
  const providerCalls = calls.filter(call => call.pathname.startsWith('/api/v1/'));
  assert.equal(providerCalls.length, 2);
  for (const call of providerCalls) {
    assert.equal(call.searchParams.get('oldest'), '2027-03-01');
    assert.equal(call.searchParams.get('newest'), '2028-02-29');
  }
});

test('preserves stored data and forwards retry timing after provider failure without disclosing its body', async () => {
  const { fetcher, calls } = fixture({
    '/rest/v1/rpc/begin_intervals_sync': revision,
    '/api/v1/athlete/0/activities': () => new Response('provider body confidential', { status: 429, headers: { 'Retry-After': '45' } }),
    '/api/v1/athlete/0/wellness': [],
    '/rest/v1/rpc/fail_intervals_sync': payload => {
      assert.equal(payload.p_error_code, 'INTERVALS_RATE_LIMITED');
      assert.equal(payload.p_retry_after_seconds, 45);
      return Response.json(null);
    },
  });
  const response = await handleApi(request('intervals/sync', { data: { from: '2028-02-29', toExclusive: '2028-03-01' } }), env, fetcher);
  assert.equal(response.status, 429);
  assert.equal(response.headers.get('Retry-After'), '45');
  assert.doesNotMatch(await response.text(), /confidential|synthetic-provider-key/);
  assert.equal(calls.some(call => call.pathname.includes('forth_finish_intervals_refresh')), false);
});

test('previews a confirmed routine with Engine 2 and re-evaluates it before atomic approval', async () => {
  const inputs = {
    goals: [{ id: 'synthetic-run', sport: 'RUN_OUTDOOR', priority: 5 }],
    availability: Array.from({ length: 7 }, (_, i) => ({ weekday: i + 1 })),
    routine: [{ sport: 'RUN_OUTDOOR', count: 2, minutes: 25, warmup: 5, cooldown: 5, maxMeters: 5000 }],
    weeklyMinutes: 50, confirmed: true, restriction: false, blockedDates: [], recurringDanceWeekdays: [6], danceOverrides: [],
  };
  const { fetcher, calls } = fixture({
    '/rest/v1/activities': [], '/rest/v1/coverage_manifest': [], '/rest/v1/integration_accounts': [], '/rest/v1/plan_revisions': [],
    '/rest/v1/rpc/publish_initial_plan': payload => {
      assert.equal(payload.p_revision_id, revision);
      assert.equal(payload.p_engine_version, '2.0.0');
      assert.equal(payload.p_expected_last_sync_at, null);
      assert.ok(payload.p_sessions.length > 0);
      assert.ok(payload.p_sessions.every(row => row.workout.role === 'EASY'));
      assert.ok(payload.p_sessions.every(row => new Date(row.localDate).getUTCDay() !== 5));
      return Response.json({ status: 'published', revisionId: revision });
    },
  });
  const previewResponse = await handleApi(request('plans/preview', { data: { inputs } }), env, fetcher);
  assert.equal(previewResponse.status, 200);
  const preview = await previewResponse.json();
  assert.equal(preview.canApprove, true);
  const data = { inputs, fingerprint: preview.fingerprint, revisionId: revision };
  const stale = await handleApi(request('plans/approve', { data: { ...data, inputs: { ...inputs, restriction: true } } }), env, fetcher);
  assert.equal(stale.status, 409);
  assert.equal(calls.some(call => call.pathname.includes('publish_initial_plan')), false);
  const approved = await handleApi(request('plans/approve', { data }), env, fetcher);
  assert.deepEqual(await approved.json(), { status: 'published', revisionId: revision });
});

test('exports only claimed approved sessions and records receipts by stable external ID', async () => {
  const logicalSessionId = owner;
  const workout = buildFamiliarWorkout({ id: 'example', availableSeconds: 1800, allowDemanding: false,
    reference: { role: 'EASY', workSeconds: 1200, warmupSeconds: 300, cooldownSeconds: 300, maxSessionM: 5000 } });
  const { fetcher, calls } = fixture({
    '/rest/v1/rpc/claim_intervals_export': { status: 'claimed', runId: revision, sessions: [{ logicalSessionId, date: '2028-02-29', workout }] },
    '/api/v1/athlete/0/events/bulk': (payload, query) => {
      assert.equal(query.get('upsert'), 'true');
      assert.equal(payload[0].external_id, `FORTH:${logicalSessionId}`);
      return Response.json([{ external_id: payload[0].external_id, id: 123 }]);
    },
    '/rest/v1/rpc/complete_intervals_export': payload => {
      assert.deepEqual(payload.p_results, [{ logicalSessionId, externalId: `FORTH:${logicalSessionId}`, eventId: 123 }]);
      return Response.json({ exported: 1 });
    },
  });
  const data = { revisionId: revision, sessions: [{ malicious: 'ignored' }] };
  const disabled = await handleApi(request('intervals/export', { data }), env, fetcher);
  assert.equal(disabled.status, 403);
  assert.equal(calls.length, 1);
  const result = await handleApi(request('intervals/export', { data }), { ...env, INTERVALS_EXPORT_ENABLED: 'true' }, fetcher);
  assert.deepEqual(await result.json(), { status: 'exported', count: 1 });
});

test('background refresh skips current imports and uses a two-week overlap after an annual baseline', async () => {
  const current = fixture({
    '/rest/v1/integration_accounts': [{ state: 'enabled', last_sync_at: new Date().toISOString(), retry_after: null }],
  });
  let response = await handleApi(request('intervals/refresh', { data: {} }), env, current.fetcher);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).state, 'current');
  assert.equal(current.calls.some(call => call.pathname.startsWith('/api/v1/')), false);

  const annual = fixture({
    '/rest/v1/integration_accounts': [{ state: 'enabled', last_sync_at: new Date(Date.now() - 1_800_000).toISOString() }],
    '/rest/v1/coverage_manifest': [{ oldest: '2025-12-23' }],
    '/rest/v1/rpc/begin_intervals_sync': body => {
      assert.equal((Date.parse(body.p_newest) - Date.parse(body.p_oldest)) / 86_400_000, 14);
      return Response.json(revision);
    },
    '/api/v1/athlete/0/activities': [],
    '/api/v1/athlete/0/wellness': [],
    '/rest/v1/activities': [],
    '/rest/v1/rpc/forth_finish_intervals_refresh': { activities: 0, wellness: 0 },
  });
  response = await handleApi(request('intervals/refresh', { data: {} }), env, annual.fetcher);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).state, 'refreshed');
});

test('retains a missing activity until its direct provider lookup confirms the deletion', async () => {
  const { fetcher } = fixture({
    '/rest/v1/rpc/begin_intervals_sync': revision,
    '/api/v1/athlete/0/activities': [],
    '/api/v1/athlete/0/wellness': [],
    '/rest/v1/activities': [
      { id: owner, activity_sources: [{ source_id: 'removed' }, { source_id: 'moved' }, { source_id: 'limited' }] },
    ],
    '/api/v1/activity/removed': () => new Response(null, { status: 404 }),
    '/api/v1/activity/moved': { id: 'moved' },
    '/api/v1/activity/limited': () => new Response(null, { status: 403 }),
    '/rest/v1/rpc/forth_finish_intervals_refresh': body => {
      assert.deepEqual(body.p_deleted, ['removed']);
      return Response.json({ activities: 0, wellness: 0 });
    },
  });
  assert.equal((await handleApi(request('intervals/sync', {
    data: { from: '2026-07-01', toExclusive: '2026-07-03' },
  }), env, fetcher)).status, 200);
});

test('serves a versioned detail cache only after resolving the current owner and activity', async () => {
  const payload = { formatVersion: 3, streams: [{ type: 'time', samples: [0, 5] }], intervals: [] };
  const { fetcher, calls } = fixture({
    '/rest/v1/activities': (_, query) => {
      assert.equal(query.get('user_id'), 'eq.' + owner);
      assert.equal(query.get('activity_sources.provider_deleted_at'), 'is.null');
      return Response.json([{ id: revision, version: 3, activity_sources: [{ source_id: 'fixture' }] }]);
    },
    '/rest/v1/intervals_activity_details': [{ activity_version: 3, payload, fetched_at: new Date().toISOString() }],
  });
  const response = await handleApi(request('intervals/detail', { data: { id: revision } }), env, fetcher);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { activityId: revision, detail: payload });
  assert.equal(calls.some(call => call.pathname.startsWith('/api/v1/')), false);
});

test('a changed approved workout keeps the logical workout ID and scopes the new revision to the owner', async () => {
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'UTC', dateStyle: 'short' }).format(new Date());
  const { fetcher } = fixture({
    '/rest/v1/rpc/forth_change_plan_session': body => {
      assert.equal(body.p_session_id, revision);
      assert.equal(body.p_day, day);
      assert.equal(body.p_title, 'Updated title');
      return Response.json('changed');
    },
  });
  const response = await handleApi(request('plans/session', { data: {
    revisionId: revision, sessionId: revision, mutationId: owner, day, title: 'Updated title', cancel: false,
  } }), env, fetcher);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).revisionId, owner);
});
