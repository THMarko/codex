import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({ configFile: false, appType: 'custom', optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, ws: false, hmr: false, watch: null } });
after(() => vite.close());
const { handleApi } = await vite.ssrLoadModule('/apps/backend/src/index.ts');
const { buildFamiliarWorkout } = await vite.ssrLoadModule('/packages/engine-core/src/workouts.ts');
const { extraGymSetTargets, gymLoggedVolume, gymRestAfterSet, gymSet, gymTargetRecommendation, nextGymSet, previousGymSet, updateGymSets } = await vite.ssrLoadModule('/packages/user-sync/src/gymSet.ts');

const { applyGymAdjustment, gymSessionDay, orderedGymExercises } = await vite.ssrLoadModule('/packages/user-sync/src/gymAdjustment.ts');

const origin = 'https://forth.example';
const owner = 'b0112002-4608-4e13-bec7-e9012a6151fc';
const revision = '53be8e08-3e46-43f3-8f64-8ea4079a742c';
const token = 'synthetic-access';
const env = {
  SUPABASE_URL: 'https://synthetic.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'synthetic-public',
  SUPABASE_SERVER_KEY: 'sb_secret_synthetic', FORTH_OWNER_USER_ID: owner,
  INTERVALS_API_KEY: 'synthetic-provider-key', FORTH_TIME_ZONE: 'UTC',
};

function request(path, { method = 'POST', data, authenticated = true, from = origin, cookie, account, currentClient = true } = {}) {
  const headers = new Headers({ Origin: from });
  if (currentClient) headers.set('X-Forth-Account-Version', '2');
  if (account) headers.set('X-Forth-User', account);
  if (data) headers.set('Content-Type', 'application/json');
  if (cookie || authenticated) headers.set('Cookie', cookie || `__Host-forth-access=${token}`);
  return new Request(origin + '/api/' + path, { method, headers, body: data && JSON.stringify(data) });
}

function fixture(routes, id = owner, providerAuth = "Basic " + btoa("API_KEY:" + env.INTERVALS_API_KEY)) {
  const calls = [];
  const fetcher = async (url, init) => {
    const { origin: upstream, pathname, searchParams } = new URL(url);
    const headers = new Headers(init.headers);
    const payload = init.body instanceof URLSearchParams ? Object.fromEntries(init.body) : init.body && JSON.parse(init.body);
    calls.push({ pathname, payload, headers, searchParams });
    if (pathname === '/auth/v1/user' && init.method === 'GET') {
      assert.equal(headers.get('Authorization'), `Bearer ${token}`);
      return Response.json({ id });
    }
    if (['/rest/v1/rpc/forth_apply_sync', '/rest/v1/rpc/forth_read_sync', '/rest/v1/rpc/forth_read_strength_sync',
      '/rest/v1/rpc/forth_read_strength_programs', '/rest/v1/rpc/forth_read_strength_rotation',
      '/rest/v1/rpc/forth_read_rotation_review'].includes(pathname)) {
      assert.equal(headers.get('apikey'), env.SUPABASE_PUBLISHABLE_KEY);
      assert.equal(headers.get('Authorization'), `Bearer ${token}`);
      assert.equal(Object.hasOwn(payload, 'p_user_id'), false);
    } else if (pathname.startsWith('/rest/v1/rpc/') || [
      '/rest/v1/intervals_activity_details', '/rest/v1/intervals_match_exclusions', '/rest/v1/outbox_jobs',
    ].includes(pathname)) {
      assert.equal(headers.get('apikey'), env.SUPABASE_SERVER_KEY);
      assert.equal(headers.has('Authorization'), false);
      if (pathname.startsWith('/rest/v1/rpc/')) assert.equal(payload.p_user_id, id);
    } else if (pathname.startsWith('/rest/v1/')) {
      assert.equal(headers.get('apikey'), env.SUPABASE_PUBLISHABLE_KEY);
      assert.equal(headers.get('Authorization'), `Bearer ${token}`);
      assert.equal(searchParams.get('user_id'), 'eq.' + id);
    }
    if (upstream === 'https://intervals.icu') assert.equal(headers.get('Authorization'), pathname === '/api/oauth/token' ? null : providerAuth);
    if (['/rest/v1/user_preferences', '/rest/v1/integration_accounts'].includes(pathname) && !Object.hasOwn(routes, pathname)) return Response.json([]);
    assert.ok(Object.hasOwn(routes, pathname), `Unexpected request to ${pathname}`);
    return typeof routes[pathname] === 'function' ? routes[pathname](payload, searchParams) : Response.json(routes[pathname]);
  };
  return { calls, fetcher };
}

test('Together writes sanitize a shared draft and keep private league evidence behind the verified API', async () => {
  const id='18edc22c-80bd-4af2-93ec-5894e728ca76';
  const group='24bc9657-8eed-4761-9224-a797a5737147';
  const draft={name:'Shared',days:[{id:revision,name:'Day',exercises:[{
    id:revision,exerciseId:'custom:private',name:'Member exercise',equipment:'Barbell',measurement:'Weight + reps',
    priority:'Primary',sets:[{id:revision,type:'Working',count:3,minimum:8,restSeconds:120,loadKg:60}],
  }]}]};
  let saved;
  const {fetcher,calls}=fixture({
    '/rest/v1/rpc/forth_change_group_asset': args => {
      assert.equal(args.p_group_id,group);
      assert.equal(args.p_asset,id);
      assert.equal(args.p_action,'publish');
      saved=args.p_draft;
      return Response.json({status:'saved'});
    },
    '/rest/v1/rpc/forth_read_group_assets': () => Response.json([{id,kind:'program',revision:1,draft:saved,mine:true}]),
    '/rest/v1/rpc/forth_read_league_evidence': {asOf:'2026-12-23T10:00:00.000Z',members:[{
      userId:owner,epoch:id,name:'Member',preferences:{name:'Member',weekly:3,goal:5},commitment:null,
      baseline:[{id:revision,revision:1,notes:'sensitive private notes'}],work:[],
    }]},
    '/rest/v1/rpc/forth_publish_league_board': args => {
      assert.equal(args.p_scores[0].result.status,'Calibrating');
      assert.equal(args.p_scores[0].fingerprint.length,64);
      assert.ok(!JSON.stringify(args).includes('sensitive private notes'));
      return Response.json([{id,name:'Member',mine:true,status:'Calibrating'}]);
    },
  });
  const enabled={...env,FORTH_STRENGTH_SYNC_ENABLED:'true'};
  const publish={action:'publish',groupId:group,asset:id,revision:0,kind:'program',draft};
  assert.equal((await handleApi(request('together/assets',{data:publish,account:revision}),enabled,fetcher)).status,409);
  assert.equal(calls.some(call=>call.pathname.startsWith('/rest/')),false);
  const data=await (await handleApi(request('together/assets',{data:publish,account:owner}),enabled,fetcher)).json();
  assert.equal(data.assets[0].draft.days[0].exercises[0].exerciseId,'shared:'+id+':'+revision);
  assert.equal(data.assets[0].draft.days[0].exercises[0].sets[0].loadKg,undefined);
  const board=await (await handleApi(request('together/league?group='+group+'&period=week',{method:'GET',account:owner}),enabled,fetcher)).json();
  assert.deepEqual(board.entries,[{id,name:'Member',mine:true,status:'Calibrating',rank:null}]);
  assert.ok(!JSON.stringify(board).includes(owner));
});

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

test('strength programs require the active account and use the appropriate database permissions', async () => {
  const id = '239d94a0-4060-4338-87ef-303cdc2ddc5e';
  const operation = 'a800cea6-906f-4e19-8a11-7fa8e53683d5';
  const path = 'strength/programs';
  const draft = { name: 'Full Body', days: [{ id, name: 'Workout A', exercises: [{
    id, exerciseId: 'test:row', name: 'Row', equipment: 'Dumbbell', measurement: 'Weight + reps', priority: 'Primary',
    sets: [{ id, type: 'Working', count: 3, minimum: 8, maximum: 12, loadKg: 10, restSeconds: 60 }],
  }] }] };
  const row = { program_id: id, revision: 1, saved_at: '2026-12-27T13:00:00Z', draft };
  const { calls, fetcher } = fixture({
    '/rest/v1/rpc/forth_read_strength_programs': payload => {
      assert.equal(payload.p_program_id, id);
      return Response.json([row]);
    },
    '/rest/v1/rpc/forth_save_strength_program': payload => {
      assert.equal(payload.p_program_id, id);
      assert.equal(payload.p_operation_id, operation);
      assert.deepEqual(payload.p_draft, draft);
      return Response.json(payload.p_base_revision === 0 ? { status: 'saved', version: row } : { status: 'conflict' });
    },
  });
  const send = (options, suffix = '') => handleApi(request(path + suffix, options), env, fetcher);
  const change = { programId: id, operationId: operation, baseRevision: 0, draft };
  assert.equal((await send({ method: 'GET', authenticated: false })).status, 401);
  assert.equal((await send({ method: 'GET', account: revision })).status, 409);
  assert.equal((await send({ method: 'GET', account: owner }, '?program=invalid')).status, 400);
  assert.equal((await send({ account: owner, from: 'https://other.example', data: change })).status, 403);
  assert.equal((await send({ account: owner, data: { ...change, draft: { name: 'Empty', days: [] } } })).status, 400);
  assert.equal(calls.filter(call => call.pathname.startsWith('/rest')).length, 0);

  const response = await send({ account: owner, data: { ...change, userId: revision } });
  const version = { programId: id, revision: 1, savedAt: row.saved_at, draft };
  assert.deepEqual(await response.json(), { version });
  assert.match(response.headers.get('cache-control'), /no-store/);
  assert.deepEqual(await (await send({ method: 'GET', account: owner }, '?program=' + id)).json(), { versions: [version] });
  const stale = await send({ account: owner, data: { ...change, baseRevision: 1 } });
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).error.code, 'PROGRAM_CONFLICT');
});

test('rotation adopts an owned immutable version and reports the same next day on every read', async () => {
  const path = 'strength/rotation';
  const draft = { name: 'Upper / Lower', days: [{ id: revision, name: 'Upper', exercises: [{
    id: revision, exerciseId: 'row', name: 'Row', equipment: 'Dumbbell', measurement: 'Weight + reps', priority: 'Primary',
    sets: [{ id: revision, type: 'Working', count: 3, minimum: 8, restSeconds: 60 }],
  }] }] };
  const savedAt = '2026-12-27T13:00:00Z';
  const selection = { programId: revision, programRevision: 2, baseSelection: 0 };
  const { fetcher, calls } = fixture({
    '/rest/v1/rpc/forth_select_strength_rotation': args => {
      assert.equal(args.p_program_id, revision);
      assert.equal(args.p_program_revision, 2);
      return Response.json(args.p_base_selection === 0 ? 'selected' : 'conflict');
    },
    '/rest/v1/rpc/forth_read_strength_rotation': [{ program_id: revision, revision: 2, saved_at: savedAt, draft,
      selection_revision: 1, next_day_id: revision }],
  });
  const send = (options, query = '') => handleApi(request(path + query, options), env, fetcher);
  assert.equal((await send({ method: 'GET', authenticated: false })).status, 401);
  assert.equal((await send({ account: revision, data: selection })).status, 409);
  assert.equal((await send({ account: owner, data: { ...selection, baseSelection: -1 } })).status, 400);
  assert.equal(calls.some(call => call.pathname.startsWith('/rest/')), false);
  const result = { rotation: { program: { programId: revision, revision: 2, savedAt, draft },
    selectionRevision: 1, nextDayId: revision } };
  assert.deepEqual(await (await send({ account: owner, data: selection })).json(), result);
  assert.deepEqual(await (await send({ method: 'GET', account: owner }, '?date=2027-01-03')).json(), result);
  const stale = await send({ account: owner, data: { ...selection, baseSelection: 1 } });
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).error.code, 'ROTATION_CONFLICT');
});

test('the rotation API revalidates owned evidence and explicit Adaptive permission before applying', async () => {
  const nextDay = 'ed360520-aacc-479a-a74b-a3a24919607c';
  const workoutId = '4558ad4a-0176-41a2-923d-1002b0be866b';
  const now = Date.now();
  const ago = hours => new Date(now - hours * 3600_000).toISOString();
  const row = { id: owner, exerciseId: 'row', name: 'Row', equipment: 'Bodyweight', measurement: 'Reps', priority: 'Primary',
    sets: [{ id: owner, type: 'Working', count: 1, minimum: 8, restSeconds: 90 }] };
  const press = { ...row, id: revision, exerciseId: 'press', name: 'Press' };
  const upper = { id: revision, name: 'Upper', exercises: [row, press] };
  const draft = { name: 'Rotation', days: [upper, { id: nextDay, name: 'Lower',
    exercises: [{ ...press, exerciseId: 'squat', name: 'Squat' }] }] };
  let authority = 'Assisted';
  let writes = 0;
  const { fetcher } = fixture({
    '/rest/v1/rpc/forth_read_strength_rotation': () => Response.json([{ program_id: revision, revision: 1, saved_at: ago(5), draft,
      selection_revision: 1 + writes, next_day_id: writes ? nextDay : revision }]),
    '/rest/v1/rpc/forth_read_rotation_review': () => Response.json([{ changed_at: ago(4), settings_revision: 3,
      settings: JSON.stringify({ enginePreset: authority, policyVersion: 1, flexibleRotation: true, autoRotation: true }) }]),
    '/rest/v1/workout_sessions': (_, params) => Response.json(params.get('status') === 'eq.active' ? [] : [{
      user_id: owner, id: workoutId, revision: 6, status: 'completed', title: 'Alternative', notes: '',
      started_at: ago(2), finished_at: ago(1), time_zone: 'UTC', local_date: ago(2).slice(0, 10), gym_finish: 'unlinked',
      gym_workout: { mode: 'alternative', programId: revision, programRevision: 1, programName: 'Rotation', gym: null, day: upper },
      gym_sets: upper.exercises.map(item => ({ exerciseId: item.id, groupId: owner, number: 1, value: 8, recordedAt: ago(1.5) })),
    }]),
    '/rest/v1/active_restrictions': [],
    '/rest/v1/rpc/forth_apply_rotation_review': args => {
      assert.deepEqual(args, { p_user_id: owner, p_base: 1, p_next: nextDay, p_authority: 'auto',
        p_workout: workoutId, p_workout_revision: 6, p_settings_revision: 3 });
      writes++;
      return Response.json('applied');
    },
  });
  const send = options => handleApi(request('strength/rotation-review', options), { ...env, FORTH_STRENGTH_SYNC_ENABLED: 'true' }, fetcher);
  assert.equal((await send({ method: 'GET', account: revision })).status, 409);
  assert.equal((await (await send({ method: 'GET', account: owner })).json()).review.decision, 'REVIEW');
  const data = { action: 'auto', baseSelection: 1, nextDayId: nextDay, workoutId, workoutRevision: 6 };
  assert.equal((await send({ account: owner, data })).status, 409);
  authority = 'Adaptive';
  assert.equal((await send({ account: owner, data: { ...data, workoutRevision: 5 } })).status, 409);
  assert.equal((await (await send({ method: 'GET', account: owner })).json()).review.decision, 'AUTO');
  assert.equal((await (await send({ account: owner, data })).json()).rotation.nextDayId, nextDay);
  assert.equal((await send({ account: owner, data })).status, 409);
  assert.equal(writes, 1);
});

test('strength history reads only the owner and pages stable workout IDs on the same date', async () => {
  const day = { id: revision, name: 'Workout Day', exercises: [{
    id: owner, exerciseId: 'row', name: 'Row', equipment: 'Barbell', measurement: 'Weight + reps', priority: 'Primary',
    sets: [{ id: revision, type: 'Working', count: 3, minimum: 8, restSeconds: 60 }],
  }] };
  const at = '2026-12-26T09:00:00.000Z';
  const until = '2026-12-26T10:00:00.000Z';
  const rows = Array.from({ length: 21 }, (_, index) => ({
    user_id: owner, id: '10000000-0000-4000-8000-' + String(25 - index).padStart(12, '0'),
    revision: 2, status: 'completed', local_date: '2026-12-26', time_zone: 'UTC', started_at: at, finished_at: until,
    title: day.name, notes: '', gym_workout: { programId: revision, programRevision: 1, programName: 'Program', day, gym: null },
    gym_sets: [{ exerciseId: owner, groupId: revision, number: 1, value: 8, loadKg: 50, recordedAt: at }],
  }));
  const { fetcher, calls } = fixture({
    '/rest/v1/workout_sessions': (_, query) => {
      assert.deepEqual(query.getAll('local_date'), ['gte.2026-06-25', 'lte.2026-12-28']);
      assert.equal(query.get('status'), 'eq.completed');
      assert.equal(query.get('gym_workout'), 'not.is.null');
      assert.equal(query.get('order'), 'local_date.desc,id.desc');
      assert.equal(query.get('limit'), '21');
      if (query.has('or')) {
        assert.equal(query.get('or'), '(local_date.lt.2026-12-26,and(local_date.eq.2026-12-26,id.lt.' + rows[19].id + '))');
        return Response.json(rows.slice(20));
      }
      return Response.json(rows);
    },
  });
  const endpoint = 'strength/history?from=2026-06-25&through=2026-12-28';
  const send = (account, path = endpoint, authenticated = true) =>
    handleApi(request(path, { method: 'GET', account, authenticated }), { ...env, FORTH_STRENGTH_SYNC_ENABLED: 'true' }, fetcher);
  assert.equal((await send(owner, endpoint, false)).status, 401);
  assert.equal((await send(revision)).status, 409);
  assert.equal((await send(owner, endpoint + '&before=' + encodeURIComponent('2026-12-26/invalid'))).status, 400);
  assert.equal((await send(owner, 'strength/history?from=2024-06-25&through=2026-12-28')).status, 400);
  assert.equal(calls.filter(call => call.pathname === '/rest/v1/workout_sessions').length, 0);
  const first = await (await send(owner)).json();
  assert.equal(first.sessions.length, 20);
  assert.equal(first.next, '2026-12-26/' + rows[19].id);
  const last = await (await send(owner, endpoint + '&before=' + encodeURIComponent(first.next))).json();
  assert.deepEqual(last.sessions.map(row => row.id), [rows[20].id]);
  assert.equal(last.next, null);
});

test('Today evidence preserves imported history when an Engine projection is unavailable', async () => {
  const { fetcher } = fixture({
    '/rest/v1/activities': [{ id: revision, sport: 'WALK', local_date: '2026-12-26', moving_s: 900 }],
    '/rest/v1/daily_wellness': (_, query) => query.get('select').includes('sleep_seconds')
      ? Response.json([{ local_date: '2026-12-26', sleep_seconds: 25_800, steps: 5_720 }])
      : Response.json([{ local_date: '2026-12-26', weight_kg: 70, body_fat_percent: null }]),
    '/rest/v1/recovery_snapshots': (_, query) => {
      assert.equal(query.get('local_date'), 'lte.2026-12-26');
      return Response.json([{ local_date: '2026-12-25', recovery: { state: 'LIMITED_DATA', evidence: 'private details' } }]);
    },
    '/rest/v1/score_snapshots': () => new Response(null, { status: 503 }),
  });
  const response = await handleApi(request('intervals/history?through=2026-12-26&include=today', { method: 'GET' }), env, fetcher);
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.workouts[0].moving_s, 900);
  assert.equal(result.weights[0].weight_kg, 70);
  assert.deepEqual(result.today, {
    wellness: [{ local_date: '2026-12-26', sleep_seconds: 25_800, steps: 5_720 }],
    recovery: { local_date: '2026-12-25', state: 'LIMITED_DATA' }, score: null, unavailable: ['score'],
  });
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
  assert.deepEqual(await response.json(), {
    configured: true, authenticated: true, userId: owner, intervalsConfigured: true, exportConfigured: false,
    legacyBrowserImport: true, passwordRecovery: false, canInviteAccounts: false, strengthSync: false,
  });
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

test('uses the signed-in owner and keeps strength sync out of the original feed', async () => {
  const operation = { id: revision, key: 'forth.gym-settings', value: '{"enabled":true}', base: null, baseRevision: 0, legacy: false };
  const rows = [{ key: operation.key, value: operation.value, revision: 1 }];
  const { fetcher, calls } = fixture({
    '/rest/v1/rpc/forth_apply_sync': rows,
    '/rest/v1/rpc/forth_read_strength_sync': rows,
    '/rest/v1/rpc/forth_read_sync': [],
  });
  const send = (path, key = operation.key) => handleApi(request(path, { account: owner, data: { operations: [{ ...operation, key }] } }), env, fetcher);
  assert.equal((await send('data-sync')).status, 400);
  assert.equal((await send('strength-data-sync', 'forth.habit-definition.test')).status, 400);
  assert.equal((await handleApi(request('strength-data-sync?after=0', { method: 'GET', account: revision }), env, fetcher)).status, 409);
  assert.equal(calls.some(call => call.pathname.startsWith('/rest/')), false);
  assert.deepEqual(await (await send('strength-data-sync')).json(), { rows });
  for (const [endpoint, expected] of [['strength-data-sync', rows], ['data-sync', []]]) {
    const response = await handleApi(request(endpoint + '?after=0', { method: 'GET', account: owner }), env, fetcher);
    assert.deepEqual(await response.json(), { rows: expected });
    assert.match(response.headers.get('cache-control'), /private, no-store/);
  }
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

test('permits provisioned second accounts only with the updated client and keeps legacy data and provider access isolated', async () => {
  const enabled = { ...env, FORTH_MULTI_USER_ENABLED: 'true' };
  const { fetcher, calls } = fixture({
    '/auth/v1/token': { access_token: token, refresh_token: 'other-refresh', expires_in: 3600, user: { id: revision } },
  }, revision);
  const credentials = { email: 'another@example.test', password: 'an-account-password' };
  const oldLogin = await handleApi(request('session', { data: credentials, authenticated: false, currentClient: false }), enabled, fetcher);
  assert.equal(oldLogin.status, 409);
  assert.equal(oldLogin.headers.has('set-cookie'), false);
  const oldSession = await handleApi(request('session', { method: 'GET', currentClient: false }), enabled, fetcher);
  assert.equal((await oldSession.json()).authenticated, false);
  const login = await handleApi(request('session', { data: credentials, authenticated: false }), enabled, fetcher);
  const session = await login.json();
  assert.equal(session.userId, revision);
  assert.equal(session.intervalsConfigured, false);
  assert.equal(session.legacyBrowserImport, false);
  assert.equal(session.canInviteAccounts, false);
  const wrongAccount = await handleApi(request('account/preferences', { method: 'GET', account: owner }), enabled, fetcher);
  assert.equal(wrongAccount.status, 409);
  const prefs = await handleApi(request('account/preferences', { method: 'GET', account: revision }), enabled, fetcher);
  assert.deepEqual(await prefs.json(), { timeZone: 'UTC', revision: 0, training: null });
  const provider = await handleApi(request('intervals/refresh', { data: {} }), enabled, fetcher);
  assert.equal(provider.status, 503);
  assert.equal(calls.some(call => call.pathname.startsWith('/api/v1/')), false);
  const legacy = await handleApi(request('data-sync', {
    account: revision, data: { operations: [{ id: owner, key: 'forth.weight.old', value: '70', base: null, baseRevision: 0, legacy: true }] },
  }), enabled, fetcher);
  assert.equal(legacy.status, 403);
  assert.equal(calls.some(call => call.pathname.endsWith('forth_apply_sync')), false);
  const staleLogout = await handleApi(request('session', { method: 'DELETE', account: owner }), enabled, fetcher);
  assert.equal(staleLogout.status, 409);
  assert.equal(staleLogout.headers.has('set-cookie'), false);
  const renewedLogout = await handleApi(request('session', {
    method: 'DELETE', account: owner, cookie: '__Host-forth-refresh=other-refresh',
  }), enabled, fetcher);
  assert.equal(renewedLogout.status, 409);
  assert.equal(renewedLogout.headers.getSetCookie().length, 2);
  assert.equal(calls.some(call => call.pathname === '/auth/v1/logout'), false);
});

test('limits invitations to the original signed-in owner and exchanges setup links without returning credentials', async () => {
  const enabled = { ...env, FORTH_MULTI_USER_ENABLED: 'true', FORTH_ACCOUNT_ORIGIN: origin };
  const linkHash = 'a'.repeat(64);
  const password = 'a-fresh-password';
  const driver = fixture({
    '/auth/v1/invite': (body, query) => {
      assert.deepEqual(body, { email: 'invited@example.test', data: { forth_onboard: true } });
      assert.equal(query.get('redirect_to'), origin + '/account/setup');
      return Response.json({ id: revision });
    },
    '/auth/v1/recover': (body, query) => {
      assert.equal(body.email, 'invited@example.test');
      assert.equal(query.get('redirect_to'), origin + '/account/setup');
      return new Response('{}');
    },
    '/auth/v1/verify': body => {
      assert.deepEqual(body, { token_hash: linkHash, type: 'invite' });
      return Response.json({ access_token: token, refresh_token: 'new-refresh', expires_in: 3600, user: { id: revision } });
    },
    '/auth/v1/user': body => {
      assert.deepEqual(body, { password });
      return Response.json({ id: revision });
    },
  });
  const invite = () => request('account/invitations', { account: owner, data: { email: 'invited@example.test' } });
  assert.equal((await handleApi(invite(), enabled, driver.fetcher)).status, 202);
  assert.equal(driver.calls.find(call => call.pathname === '/auth/v1/invite').headers.get('apikey'), env.SUPABASE_SERVER_KEY);
  const forbidden = fixture({}, revision);
  const wrongOwner = await handleApi(request('account/invitations', {
    account: revision, data: { email: 'invited@example.test' },
  }), enabled, forbidden.fetcher);
  assert.equal(wrongOwner.status, 403);
  const recovery = await handleApi(request('account/recovery', {
    authenticated: false, data: { email: 'invited@example.test' },
  }), enabled, driver.fetcher);
  assert.equal(recovery.status, 202);
  const setup = await handleApi(request('account/password', {
    authenticated: false, data: { tokenHash: linkHash, type: 'invite', password },
  }), enabled, driver.fetcher);
  assert.equal(setup.status, 200);
  assert.equal(setup.headers.getSetCookie().length, 2);
  assert.equal((await setup.json()).userId, revision);
});

test('requires the scoped account for preferences and revisioned workout sync', async () => {
  const enabled = { ...env, FORTH_MULTI_USER_ENABLED: 'true', FORTH_STRENGTH_SYNC_ENABLED: 'true' };
  const submitted = {
    id: owner, deviceId: owner, baseRevision: 0,
    draft: { id: owner, status: 'active', title: 'Evening session', notes: '', startedAt: '2026-12-26T18:00:00.000Z',
      finishedAt: null, timeZone: 'Europe/Budapest' },
  };
  const { fetcher, calls } = fixture({
    '/rest/v1/rpc/forth_set_time_zone': body => {
      assert.equal(body.p_expected_revision, 2);
      assert.equal(body.p_time_zone, 'Europe/Budapest');
      return Response.json({ status: 'review', row: { time_zone: 'UTC', revision: 3 } });
    },
    '/rest/v1/rpc/forth_apply_workout_session': body => {
      assert.equal(body.p_user_id, revision);
      assert.equal(body.p_session_id, owner);
      assert.equal(body.p_operation_id, owner);
      assert.equal(body.p_device_id, owner);
      return Response.json({ status: 'review', reason: 'revision', session: null });
    },
  }, revision);
  const prefs = await handleApi(request('account/preferences', {
    method: 'PUT', account: revision, data: { revision: 2, timeZone: 'Europe/Budapest' },
  }), enabled, fetcher);
  assert.equal(prefs.status, 409);
  assert.deepEqual(await prefs.json(), { status: 'review', preferences: { timeZone: 'UTC', revision: 3, training: null } });
  const gated = await handleApi(request('strength/sessions', { account: revision, data: submitted }), {
    ...enabled, FORTH_STRENGTH_SYNC_ENABLED: 'false',
  }, fetcher);
  assert.equal(gated.status, 503);
  assert.equal(calls.some(call => call.pathname.endsWith('forth_apply_workout_session')), false);
  const workout = await handleApi(request('strength/sessions', {
    account: revision, data: { ...submitted, userId: owner },
  }), enabled, fetcher);
  assert.equal(workout.status, 409);
  assert.deepEqual(await workout.json(), { status: 'review', reason: 'revision', session: null });
});

test('routes a planned gym start through the workout outbox RPC and returns the preserved prescription', async () => {
  const enabled = { ...env, FORTH_STRENGTH_SYNC_ENABLED: 'true' };
  const gymWorkout = { programId: revision, programRevision: 2, programName: 'Strength plan', gym: null,
    day: { id: revision, name: 'Upper', exercises: [{
      id: owner, exerciseId: 'row', name: 'Row', equipment: 'Dumbbell', measurement: 'Weight + reps', priority: 'Primary',
      sets: [{ id: revision, type: 'Working', count: 3, minimum: 10, loadKg: 12, restSeconds: 90 }],
    }] } };
  const startedAt = '2026-12-26T18:00:00.000Z';
  const draft = { id: revision, status: 'active', title: 'Upper', notes: '', startedAt, finishedAt: null, timeZone: 'UTC', gymWorkout };
  const actualSet = { exerciseId: owner, groupId: revision, number: 1, value: 8, loadKg: 10, recordedAt: '2026-12-26T18:02:00.000Z' };
  const extraSet = { ...actualSet, number: 4, value: 6, extra: true };
  const correctedSet = { ...actualSet, value: 9, loadKg: 8.5 };
  const baseRow = { user_id: owner, id: revision, revision: 1, title: 'Upper', notes: '', status: 'active',
    time_zone: 'UTC', started_at: startedAt, finished_at: null, local_date: '2026-12-26', gym_workout: gymWorkout };
  const { fetcher } = fixture({ '/rest/v1/rpc/forth_apply_gym_workout': args => {
    assert.deepEqual(args.p_gym_workout, gymWorkout);
    assert.equal(args.p_base_revision, 0);
    return Response.json({ status: 'applied', session: baseRow });
  }, '/rest/v1/rpc/forth_apply_gym_set': args => {
    assert.deepEqual(args.p_gym_workout, gymWorkout);
    if (args.p_actual_set.correction) {
      assert.deepEqual(args.p_actual_set, { ...correctedSet, correction: true });
      assert.equal(args.p_base_revision, 3);
      return Response.json({ status: 'applied', session: { ...baseRow, revision: 4, gym_sets: [correctedSet, extraSet] } });
    }
    if (args.p_actual_set.extra) {
      assert.deepEqual(args.p_actual_set, extraSet);
      assert.equal(args.p_base_revision, 2);
      return Response.json({ status: 'applied', session: { ...baseRow, revision: 3, gym_sets: [actualSet, extraSet] } });
    }
    assert.deepEqual(args.p_actual_set, actualSet);
    assert.equal(args.p_base_revision, 1);
    return Response.json({ status: 'applied', session: { ...baseRow, revision: 2, gym_sets: [actualSet] } });
  }, '/rest/v1/workout_sessions': () => Response.json([baseRow]),
  '/rest/v1/rpc/forth_apply_gym_exercise_completion': args => {
    assert.deepEqual(args.p_gym_workout, gymWorkout);
    assert.equal(args.p_actual_set, null);
    assert.equal(args.p_exercise_completion.exerciseId, owner);
    const gym_completed = args.p_exercise_completion.completed ? [owner] : [];
    return Response.json({ status: 'applied', session: { ...baseRow, revision: args.p_base_revision + 1,
      gym_sets: [actualSet, extraSet], gym_completed } });
  } });
  const submit = (draft, set, baseRevision = set ? 1 : 0, correctSet) => handleApi(request('strength/sessions', { account: owner, data: {
    id: owner, deviceId: owner, baseRevision, draft, actualSet: set, correctSet,
  } }), enabled, fetcher);
  const response = await submit(draft);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: 'applied', session: { ...draft, revision: 1, localDate: '2026-12-26' } });
  assert.equal((await submit({ ...draft, gymWorkout: { ...gymWorkout, programRevision: 0 } })).status, 400);
  const recorded = await submit(draft, actualSet);
  assert.deepEqual(await recorded.json(), { status: 'applied', session: { ...draft, revision: 2, localDate: '2026-12-26', gymSets: [actualSet] } });
  assert.equal((await submit(draft, { ...actualSet, number: 4 })).status, 400);
  assert.equal((await submit(draft, { ...actualSet, loadKg: -1 })).status, 400);
  assert.equal((await submit(draft, { ...actualSet, recordedAt: '2026-12-26T17:59:00.000Z' })).status, 400);
  assert.equal((await submit({ ...draft, gymSets: [actualSet] }, actualSet)).status, 400);
  assert.equal((await submit(draft, { ...extraSet, number: 2 }, 2)).status, 400);
  assert.equal((await submit(draft, { ...extraSet, number: 34 }, 2)).status, 400);
  const extra = await submit(draft, extraSet, 2);
  assert.deepEqual(await extra.json(), { status: 'applied', session: { ...draft, revision: 3, localDate: '2026-12-26',
    gymSets: [actualSet, extraSet] } });
  assert.equal(nextGymSet(gymWorkout.day, [actualSet, extraSet]).number, 2);
  const complete = [actualSet, { ...actualSet, number: 2 }, { ...actualSet, number: 3 }, extraSet];
  assert.equal(nextGymSet(gymWorkout.day, complete), null);
  assert.equal(extraGymSetTargets(gymWorkout.day, complete)[0].number, 5);
  const correction = await submit(draft, correctedSet, 3, true);
  assert.deepEqual(await correction.json(), { status: 'applied', session: { ...draft, revision: 4, localDate: '2026-12-26',
    gymSets: [correctedSet, extraSet] } });
  assert.equal((await submit(draft, undefined, 3, true)).status, 400);
  assert.equal((await submit(draft, correctedSet, 3, false)).status, 400);
  assert.deepEqual(updateGymSets([actualSet, extraSet], correctedSet, true), [correctedSet, extraSet]);
  assert.equal(updateGymSets([actualSet], { ...correctedSet, recordedAt: '2026-12-26T18:04:00.000Z' }, true), null);
  assert.equal(previousGymSet([correctedSet, extraSet, { ...actualSet, exerciseId: revision }], owner), extraSet);
  const withMeasurement = measurement => ({ ...gymWorkout.day,
    exercises: [{ ...gymWorkout.day.exercises[0], measurement }] });
  assert.deepEqual(gymSet(withMeasurement('Reps'), correctedSet, startedAt), correctedSet);
  assert.equal(gymSet(withMeasurement('Duration'), correctedSet, startedAt), null);
  const mark = (exerciseCompletion, baseRevision, actual = undefined) => handleApi(request('strength/sessions', {
    account: owner, data: { id: revision, deviceId: owner, baseRevision, draft, exerciseCompletion, actualSet: actual },
  }), enabled, fetcher);
  const marked = await mark({ exerciseId: owner, completed: true }, 3);
  assert.deepEqual(await marked.json(), { status: 'applied', session: { ...draft, revision: 4, localDate: '2026-12-26',
    gymSets: [actualSet, extraSet], gymCompleted: [owner] } });
  const reopened = await mark({ exerciseId: owner, completed: false }, 4);
  assert.deepEqual(await reopened.json(), { status: 'applied', session: { ...draft, revision: 5,
    localDate: '2026-12-26', gymSets: [actualSet, extraSet] } });
  assert.equal((await mark({ exerciseId: revision, completed: true }, 3)).status, 400);
  assert.equal((await mark({ exerciseId: owner, completed: true }, 3, extraSet)).status, 400);

  const finishedAt = '2026-12-26T18:03:00.000Z';
  const finishDraft = { ...draft, status: 'completed', finishedAt, gymWorkout: { ...gymWorkout, rotationRevision: 3 } };
  const finishServer = fixture({ '/rest/v1/rpc/forth_apply_gym_workout': args => {
    assert.equal(args.p_status, 'completed');
    assert.equal(args.p_base_revision, 5);
    assert.equal(args.p_gym_workout.rotationRevision, 3);
    assert.equal(args.p_gym_finish, undefined);
    return Response.json({ status: 'applied', session: { ...baseRow, status: 'completed', finished_at: finishedAt,
      revision: 6, gym_workout: finishDraft.gymWorkout, gym_sets: [actualSet, extraSet], gym_finish: 'advanced' } });
  } });
  const finish = (draft, baseRevision = 5) => handleApi(request('strength/sessions', { account: owner,
    data: { id: revision, deviceId: owner, baseRevision, draft } }), enabled, finishServer.fetcher);
  assert.deepEqual(await (await finish(finishDraft)).json(), { status: 'applied', session: { ...finishDraft, revision: 6,
    localDate: '2026-12-26', gymSets: [actualSet, extraSet], gymFinish: 'advanced' } });
  assert.equal((await finish({ ...finishDraft, gymFinish: 'advanced' })).status, 400);
  assert.equal((await finish(finishDraft, 0)).status, 400);
});

test('skips a planned slot and records an alternative under its own measurement and history', async () => {
  const enabled = { ...env, FORTH_STRENGTH_SYNC_ENABLED: 'true' };
  const slot = { exerciseId: owner, groupId: revision, number: 2 };
  const replacement = { exerciseId: 'plank', name: 'Plank', equipment: 'Body Only', measurement: 'Duration' };
  const startedAt = '2026-12-26T18:00:00.000Z';
  const day = { id: revision, name: 'Upper', exercises: [{
    id: owner, exerciseId: 'row', name: 'Row', equipment: 'Dumbbell', measurement: 'Weight + reps', priority: 'Primary',
    sets: [{ id: revision, type: 'Working', count: 3, minimum: 10, loadKg: 12, restSeconds: 90 }],
  }] };
  const gymWorkout = { programId: revision, programRevision: 2, programName: 'Strength plan', gym: null, day };
  const draft = { id: revision, status: 'active', title: 'Upper', notes: '', startedAt, finishedAt: null, timeZone: 'UTC', gymWorkout };
  const skip = { kind: 'skip', slot };
  const swap = { kind: 'swap', exerciseId: owner, replacement };
  const actualSet = { ...slot, number: 1, value: 8, loadKg: 10, recordedAt: '2026-12-26T18:02:00.000Z' };
  const alternative = { ...slot, number: 3, value: 600, recordedAt: '2026-12-26T18:04:00.000Z', replacement };
  const skipped = applyGymAdjustment(day, undefined, skip, [actualSet], []);
  const adjusted = applyGymAdjustment(day, skipped, swap, [actualSet], []);
  assert.deepEqual(adjusted, { skipped: [slot], swaps: { [owner]: replacement } });
  assert.equal(nextGymSet(day, [actualSet], adjusted.skipped).number, 3);
  assert.equal(applyGymAdjustment(day, adjusted, { ...skip, slot: { ...slot, number: 1 } }, [actualSet], []), null);
  assert.equal(applyGymAdjustment(day, adjusted, swap, [actualSet], [owner]), null);
  const restored = applyGymAdjustment(day, adjusted, { ...skip, kind: 'restore' }, [actualSet, alternative], []);
  assert.equal(nextGymSet(day, [actualSet, alternative], restored.skipped).number, 2);
  assert.equal(previousGymSet([actualSet, alternative], owner), actualSet);
  assert.equal(previousGymSet([actualSet, alternative], owner, replacement), alternative);
  assert.equal(updateGymSets([actualSet], { ...actualSet, replacement }, true), null);

  const { fetcher } = fixture({ '/rest/v1/rpc/forth_apply_gym_set': args => {
    assert.equal(args.p_user_id, owner);
    assert.deepEqual(args.p_gym_workout, gymWorkout);
    assert.deepEqual(args.p_actual_set, args.p_base_revision === 4 ? alternative : { adjustment: swap });
    return Response.json({ status: 'applied', session: {
      user_id: owner, id: revision, revision: args.p_base_revision + 1, title: draft.title, notes: '', status: 'active',
      time_zone: 'UTC', started_at: startedAt, local_date: '2026-12-26', gym_workout: gymWorkout,
      gym_sets: args.p_base_revision === 4 ? [actualSet, alternative] : [actualSet], gym_adjustments: adjusted,
    } });
  } });
  const submit = change => handleApi(request('strength/sessions', { account: owner,
    data: { id: owner, deviceId: owner, baseRevision: 3, draft, ...change } }), enabled, fetcher);
  assert.equal((await submit({ adjustment: { ...skip, slot: { ...slot, number: 4 } } })).status, 400);
  assert.equal((await submit({ adjustment: swap, actualSet: alternative })).status, 400);
  assert.equal((await submit({ actualSet: { ...alternative, loadKg: 12 } })).status, 400);
  assert.equal((await submit({ draft: { ...draft, gymAdjustments: adjusted } })).status, 400);
  const swapped = await submit({ adjustment: swap });
  assert.equal(swapped.status, 200);
  assert.deepEqual((await swapped.json()).session.gymAdjustments, adjusted);
  const saved = await submit({ baseRevision: 4, actualSet: alternative });
  assert.equal(saved.status, 200);
  assert.deepEqual((await saved.json()).session.gymSets, [actualSet, alternative]);
});

test('reorders an active workout without moving its set history or changing the program', async () => {
  const enabled = { ...env, FORTH_STRENGTH_SYNC_ENABLED: 'true' };
  const another = '78d4c728-aa82-4d13-913f-111111111111';
  const startedAt = '2026-12-26T18:00:00.000Z';
  const row = { id: owner, exerciseId: 'row', name: 'Row', equipment: 'Dumbbell', measurement: 'Weight + reps', priority: 'Primary',
    sets: [{ id: revision, type: 'Working', count: 3, minimum: 10, loadKg: 12, restSeconds: 90 }] };
  const day = { id: revision, name: 'Upper', exercises: [row, { ...row, id: another, exerciseId: 'press', name: 'Press' }] };
  const gymWorkout = { programId: revision, programRevision: 2, programName: 'Strength plan', gym: null, day };
  const draft = { id: revision, status: 'active', title: 'Upper', notes: '', startedAt, finishedAt: null, timeZone: 'UTC', gymWorkout };
  const actual = { exerciseId: owner, groupId: revision, number: 1, value: 8, loadKg: 10, recordedAt: '2026-12-26T18:02:00.000Z' };
  const skipped = { exerciseId: owner, groupId: revision, number: 2 };
  const adjustment = { kind: 'reorder', order: [another, owner] };
  const adjusted = applyGymAdjustment(day, undefined, adjustment, [actual], []);
  assert.deepEqual(adjusted, { skipped: [], swaps: {}, order: [another, owner] });
  const ordered = orderedGymExercises(day, adjusted.order);
  assert.equal(nextGymSet({ ...day, exercises: ordered }, [actual]).exercise.id, another);
  assert.equal(nextGymSet({ ...day, exercises: ordered.filter(item => item.id !== another) }, [actual]).number, 2);
  const withSkip = applyGymAdjustment(day, adjusted, { kind: 'skip', slot: skipped }, [actual], []);
  assert.deepEqual(withSkip, { ...adjusted, skipped: [skipped] });
  const reset = applyGymAdjustment(day, withSkip, { kind: 'reorder', order: [owner, another] }, [actual], []);
  assert.deepEqual(reset, { skipped: [skipped], swaps: {} });
  assert.deepEqual(day.exercises.map(item => item.id), [owner, another]);

  const { fetcher } = fixture({ '/rest/v1/rpc/forth_apply_gym_set': args => {
    assert.equal(args.p_user_id, owner);
    assert.equal(args.p_base_revision, 2);
    assert.deepEqual(args.p_gym_workout, gymWorkout);
    assert.deepEqual(args.p_actual_set, { adjustment });
    return Response.json({ status: 'applied', session: {
      user_id: owner, id: revision, revision: 3, title: draft.title, notes: '', status: 'active',
      time_zone: 'UTC', started_at: startedAt, local_date: '2026-12-26', gym_workout: gymWorkout,
      gym_sets: [actual], gym_adjustments: adjusted,
    } });
  } });
  const submit = (change, baseRevision = 2) => handleApi(request('strength/sessions', {
    account: owner, data: { id: owner, deviceId: owner, baseRevision, draft, adjustment: change },
  }), enabled, fetcher);
  for (const order of [[another], [another, another], [another, revision], { 0: another, 1: owner }]) {
    assert.equal((await submit({ kind: 'reorder', order })).status, 400);
  }
  assert.equal((await submit(adjustment, 0)).status, 400);
  const saved = await submit(adjustment);
  assert.equal(saved.status, 200);
  assert.deepEqual((await saved.json()).session, {
    ...draft, gymAdjustments: adjusted, gymSets: [actual], revision: 3, localDate: '2026-12-26',
  });
});

test('adds and records a workout-only exercise using the owner-scoped session snapshot', async () => {
  const enabled = { ...env, FORTH_STRENGTH_SYNC_ENABLED: 'true' };
  const added = { id: '6fcc833d-aa82-4d13-913f-111111111111', exerciseId: 'plank', name: 'Plank', equipment: 'Bodyweight', measurement: 'Duration' };
  const startedAt = '2026-12-26T18:00:00.000Z';
  const original = { id: owner, exerciseId: 'row', name: 'Row', equipment: 'Dumbbell', measurement: 'Weight + reps', priority: 'Primary',
    sets: [{ id: revision, type: 'Working', count: 3, minimum: 10, loadKg: 12, restSeconds: 90 }] };
  const day = { id: revision, name: 'Upper', exercises: [original] };
  const gymWorkout = { programId: revision, programRevision: 2, programName: 'Strength plan', gym: null, day };
  const draft = { id: revision, status: 'active', title: 'Upper', notes: '', startedAt, finishedAt: null, timeZone: 'UTC', gymWorkout };
  const adjustment = { kind: 'add', exercise: added };
  const adjusted = applyGymAdjustment(day, undefined, adjustment, [], []);
  assert.deepEqual(adjusted, { skipped: [], swaps: {}, added: [added], order: [added.id, owner] });
  assert.equal(applyGymAdjustment(day, adjusted, adjustment, [], []), null);
  const effective = gymSessionDay(day, adjusted.added);
  assert.equal(orderedGymExercises(effective, adjusted.order)[0].id, added.id);
  assert.equal(extraGymSetTargets(effective, [])[1].number, 1);
  assert.equal(nextGymSet({ ...effective, exercises: effective.exercises.slice(-1) }, []), null);
  assert.deepEqual(day.exercises, [original]);
  const actual = { exerciseId: added.id, groupId: added.id, number: 1, extra: true, value: 600, recordedAt: '2026-12-26T18:03:00.000Z' };
  const baseRow = { user_id: owner, id: revision, revision: 2, title: 'Upper', notes: '', status: 'active',
    time_zone: 'UTC', started_at: startedAt, local_date: '2026-12-26', gym_workout: gymWorkout, gym_adjustments: adjusted };
  const { fetcher } = fixture({
    '/rest/v1/workout_sessions': (_, query) => {
      assert.equal(query.get('id'), 'eq.' + revision);
      assert.equal(query.get('user_id'), 'eq.' + owner);
      return Response.json([baseRow]);
    },
    '/rest/v1/rpc/forth_apply_gym_set': args => {
      assert.equal(args.p_user_id, owner);
      assert.deepEqual(args.p_gym_workout, gymWorkout);
      assert.deepEqual(args.p_actual_set, args.p_base_revision === 1 ? { adjustment } : actual);
      return Response.json({ status: 'applied', session: args.p_base_revision === 1
        ? baseRow : { ...baseRow, revision: 3, gym_sets: [actual] } });
    },
    '/rest/v1/rpc/forth_apply_gym_exercise_completion': args => {
      assert.deepEqual(args.p_exercise_completion, { exerciseId: added.id, completed: true });
      return Response.json({ status: 'applied', session: { ...baseRow, revision: 4, gym_sets: [actual], gym_completed: [added.id] } });
    },
  });
  const submit = change => handleApi(request('strength/sessions', { account: owner,
    data: { id: owner, deviceId: owner, baseRevision: 1, draft, ...change } }), enabled, fetcher);
  assert.equal((await submit({ adjustment: { kind: 'add', exercise: { ...added, id: owner } } })).status, 400);
  const addedResult = await submit({ adjustment });
  assert.equal(addedResult.status, 200);
  assert.deepEqual((await addedResult.json()).session.gymAdjustments, adjusted);
  assert.equal((await submit({ baseRevision: 2, actualSet: { ...actual, groupId: revision } })).status, 400);
  assert.equal((await submit({ baseRevision: 2, actualSet: { ...actual, loadKg: 10 } })).status, 400);
  const recorded = await submit({ baseRevision: 2, actualSet: actual });
  assert.equal(recorded.status, 200);
  assert.deepEqual((await recorded.json()).session.gymSets, [actual]);
  const completed = await submit({ baseRevision: 3, exerciseCompletion: { exerciseId: added.id, completed: true } });
  assert.equal(completed.status, 200);
  assert.deepEqual((await completed.json()).session.gymCompleted, [added.id]);
});

test('starts an empty freestyle session without a rotation and logs an exercise through the normal workout APIs', async () => {
  const enabled = { ...env, FORTH_STRENGTH_SYNC_ENABLED: 'true' };
  const added = { id: owner, exerciseId: 'plank', name: 'Plank', equipment: 'Bodyweight', measurement: 'Duration' };
  const startedAt = '2026-12-26T18:00:00.000Z';
  const gymWorkout = { mode: 'freestyle', day: { id: revision, name: 'Freestyle workout', exercises: [] }, gym: null };
  const draft = { id: revision, status: 'active', title: 'Freestyle workout', notes: '', startedAt, finishedAt: null, timeZone: 'UTC', gymWorkout };
  const baseRow = { user_id: owner, id: revision, revision: 1, title: draft.title, notes: '', status: 'active',
    time_zone: 'UTC', started_at: startedAt, finished_at: null, local_date: '2026-12-26', gym_workout: gymWorkout };
  const actual = { exerciseId: owner, groupId: owner, number: 1, extra: true, value: 60, recordedAt: '2026-12-26T18:02:00.000Z' };
  const adjustment = { kind: 'add', exercise: added };
  const saved = { ...baseRow, revision: 2, gym_adjustments: { skipped: [], swaps: {}, added: [added] } };
  const finishedAt = '2026-12-26T18:03:00.000Z';
  const { fetcher } = fixture({
    '/rest/v1/rpc/forth_apply_gym_workout': args => {
      assert.equal(args.p_user_id, owner);
      assert.deepEqual(args.p_gym_workout, gymWorkout);
      return Response.json({ status: 'applied', session: args.p_base_revision === 0 ? baseRow : {
        ...saved, revision: 4, status: 'completed', finished_at: finishedAt, gym_sets: [actual], gym_finish: 'unlinked',
      } });
    },
    '/rest/v1/workout_sessions': () => Response.json([saved]),
    '/rest/v1/rpc/forth_apply_gym_set': args => {
      assert.deepEqual(args.p_actual_set, args.p_base_revision === 1 ? { adjustment } : actual);
      return Response.json({ status: 'applied', session: args.p_base_revision === 1 ? saved : { ...saved, revision: 3, gym_sets: [actual] } });
    },
  });
  const submit = (change, baseRevision = 0) => handleApi(request('strength/sessions', { account: owner,
    data: { id: owner, deviceId: owner, baseRevision, draft, ...change } }), enabled, fetcher);
  assert.equal((await submit({ draft: { ...draft, gymWorkout: { ...gymWorkout, programId: owner } } })).status, 400);
  assert.equal((await submit({ draft: { ...draft, gymWorkout: { ...gymWorkout, day: { ...gymWorkout.day, id: owner } } } })).status, 400);
  assert.equal((await submit({ draft: { ...draft, gymWorkout: { ...gymWorkout, day: { ...gymWorkout.day, exercises: [added] } } } })).status, 400);
  assert.equal((await submit({ draft: { ...draft, status: 'completed', finishedAt } })).status, 400);
  const started = await submit({});
  assert.equal(started.status, 200);
  assert.deepEqual((await started.json()).session.gymWorkout, gymWorkout);
  const withExercise = await submit({ adjustment }, 1);
  assert.equal(withExercise.status, 200);
  assert.deepEqual((await withExercise.json()).session.gymAdjustments.added, [added]);
  const recorded = await submit({ actualSet: actual }, 2);
  assert.equal(recorded.status, 200);
  assert.deepEqual((await recorded.json()).session.gymSets, [actual]);
  const done = await submit({ draft: { ...draft, status: 'completed', finishedAt } }, 3);
  assert.equal(done.status, 200);
  assert.equal((await done.json()).session.gymFinish, 'unlinked');
});

test('keeps multi-part actuals and plan recommendations distinct when correcting a completed workout', async () => {
  const startedAt = '2026-12-26T18:00:00.000Z';
  const recordedAt = '2026-12-26T18:02:00.000Z';
  const finishedAt = '2026-12-26T18:03:00.000Z';
  const second = '21d4c728-aa82-4d13-913f-111111111111';
  const group = { id: revision, type: 'Working', count: 3, minimum: 10, loadKg: 60, restSeconds: 90 };
  const exercise = { id: owner, exerciseId: 'row', name: 'Row', equipment: 'Dumbbell', measurement: 'Weight + reps',
    priority: 'Primary', sets: [group] };
  const day = { id: revision, name: 'Upper', exercises: [exercise, { ...exercise, id: second, exerciseId: 'press' }] };
  const gymWorkout = { programId: revision, programRevision: 1, programName: 'Strength', gym: null, day };
  const draft = { id: revision, status: 'completed', startedAt, finishedAt, timeZone: 'UTC', title: 'Upper', notes: '', gymWorkout };
  const prescription = gymTargetRecommendation({ exercise, group, number: 1 }, recordedAt);
  const drop = { exerciseId: owner, groupId: revision, number: 1, value: 7, loadKg: 60, recordedAt,
    type: 'Drop', parts: [{ value: 5, loadKg: 40 }], recommendation: prescription };
  const corrected = { ...drop, value: 8 };
  assert.equal(gymLoggedVolume(drop, exercise.measurement), 620);
  assert.equal(gymSet(day, { ...drop, recommendation: { ...prescription, value: 20 } }, startedAt), null);
  assert.equal(gymSet(day, { ...drop, type: 'Working' }, startedAt), null);
  assert.equal(gymSet(day, { ...drop, parts: [{ value: 5, pauseSeconds: 20 }] }, startedAt), null);
  assert.deepEqual(gymSet(day, { ...drop, type: 'Rest-pause', parts: [{ value: 5, pauseSeconds: 20 }] }, startedAt)?.parts,
    [{ value: 5, pauseSeconds: 20 }]);
  assert.equal(updateGymSets([drop], { ...corrected, recommendation: undefined }, true), null);
  assert.deepEqual(updateGymSets([drop], corrected, true), [corrected]);
  const partner = { exerciseId: owner, groupId: revision, number: 2 };
  const first = { ...partner, recordedAt, value: 8, type: 'Superset' };
  const pair = { ...first, exerciseId: second, supersetWith: partner };
  assert.equal(gymRestAfterSet(group, first), 0);
  assert.equal(gymRestAfterSet(group, pair), 90);
  assert.equal(updateGymSets([], pair), null);
  assert.deepEqual(updateGymSets([first], pair), [first, pair]);
  assert.equal(updateGymSets([first, pair], { ...pair, number: 3 }), null);
  assert.equal(updateGymSets([first, pair], { ...first, supersetWith: { ...partner, exerciseId: second } }, true), null);
  const { fetcher } = fixture({
    '/rest/v1/rpc/forth_apply_gym_set': args => {
      assert.equal(args.p_status, 'completed');
      assert.equal(args.p_finished_at, finishedAt);
      assert.deepEqual(args.p_actual_set, { ...corrected, correction: true });
      return Response.json({ status: 'applied', session: {
        user_id: owner, id: revision, revision: 6, title: draft.title, notes: '', status: 'completed',
        time_zone: 'UTC', started_at: startedAt, finished_at: finishedAt, local_date: '2026-12-26',
        gym_workout: gymWorkout, gym_sets: [corrected], gym_finish: 'advanced',
      } });
    },
  });
  const response = await handleApi(request('strength/sessions', { account: owner, data: {
    id: owner, deviceId: owner, baseRevision: 5, draft, actualSet: corrected, correctSet: true,
  } }), { ...env, FORTH_STRENGTH_SYNC_ENABLED: 'true' }, fetcher);
  assert.equal(response.status, 200);
  const {session} = await response.json();
  assert.deepEqual(session.gymSets, [corrected]);
  assert.equal(session.gymFinish, 'advanced');
});

test('validates and round-trips a strength recommendation independently of the recorded set', async () => {
  const startedAt = '2026-12-26T18:00:00.000Z';
  const recordedAt = '2026-12-26T18:03:00.000Z';
  const group = { id: revision, type: 'Working', count: 3, minimum: 10, loadKg: 60, restSeconds: 90 };
  const exercise = { id: owner, exerciseId: 'press', name: 'Press', equipment: 'Barbell', measurement: 'Weight + reps',
    priority: 'Primary', sets: [group] };
  const gymWorkout = { programId: revision, programRevision: 1, programName: 'Strength', gym: null,
    day: { id: revision, name: 'Upper', exercises: [exercise] } };
  const draft = { id: revision, status: 'active', startedAt, finishedAt: null, timeZone: 'UTC', title: 'Upper', notes: '', gymWorkout };
  const recommendation = { policy: 'strength-assist-v1', reason: 'recent-set', value: 8, loadKg: 55, capturedAt: recordedAt };
  const actualSet = { exerciseId: owner, groupId: revision, number: 2, value: 7, loadKg: 50, recordedAt, recommendation };
  let writes = 0;
  const { fetcher } = fixture({
    '/rest/v1/rpc/forth_apply_gym_set': args => {
      writes++;
      assert.deepEqual(args.p_actual_set, actualSet);
      return Response.json({ status: 'applied', session: {
        user_id: owner, id: revision, revision: 4, title: draft.title, notes: '', status: 'active',
        time_zone: 'UTC', started_at: startedAt, finished_at: null, local_date: '2026-12-26',
        gym_workout: gymWorkout, gym_sets: [actualSet],
      } });
    },
  });
  const submit = set => handleApi(request('strength/sessions', { account: owner, data: {
    id: owner, deviceId: owner, baseRevision: 3, draft, actualSet: set,
  } }), { ...env, FORTH_STRENGTH_SYNC_ENABLED: 'true' }, fetcher);
  const response = await submit(actualSet);
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).session.gymSets, [actualSet]);
  assert.equal((await submit({ ...actualSet, recommendation: { ...recommendation, loadKg: 80 } })).status, 400);
  assert.equal(writes, 1);
});

test('keeps Intervals optional for an invited account without OAuth configuration', async () => {
  const { fetcher, calls } = fixture({}, revision);
  const multi = { ...env, FORTH_MULTI_USER_ENABLED: 'true' };
  const send = (path, options) => handleApi(request(path, { account: revision, ...options }), multi, fetcher);
  const status = await (await send('intervals/status', { method: 'GET' })).json();
  assert.deepEqual([status.enabled, status.oauthAvailable, status.legacyAvailable], [false, false, false]);
  assert.equal((await send('intervals/connection', { data: { action: 'connect' } })).status, 503);
  assert.equal((await send('intervals/connection', { data: { action: 'resume' } })).status, 400);
  assert.equal((await send('intervals/refresh', { data: {} })).status, 503);
  assert.ok(calls.every(call => !call.pathname.startsWith('/api/v1/')));
});

test('binds OAuth to the signed-in FORTH account, stores only sealed credentials, and revokes the matching grant', async () => {
  const bearer = 'synthetic-oauth-bearer';
  let attempt;
  let stored;
  const { fetcher, calls } = fixture({
    '/rest/v1/rpc/forth_begin_intervals_oauth': payload => {
      attempt = { hash: payload.p_state, verifier: payload.p_verifier, scopes: payload.p_scopes };
      return new Response(null, { status: 204 });
    },
    '/rest/v1/rpc/forth_claim_intervals_oauth': payload => {
      if (payload.p_state !== attempt.hash || attempt.used) return Response.json(null);
      attempt.used = true;
      return Response.json({ verifier: attempt.verifier, scopes: attempt.scopes });
    },
    '/api/oauth/token': payload => {
      assert.equal(payload.redirect_uri, origin + '/api/intervals/connect/callback');
      assert.equal(payload.code_verifier, attempt.verifier);
      assert.equal(payload.code, 'valid-test-code');
      return Response.json({ token_type: 'Bearer', access_token: bearer, scope: 'ACTIVITY:READ', athlete: { id: '9876' } });
    },
    '/rest/v1/rpc/forth_save_intervals_grant': payload => {
      assert.equal(payload.p_state, attempt.hash);
      assert.deepEqual(payload.p_scopes, ['ACTIVITY:READ']);
      assert.equal(payload.p_athlete, '9876');
      assert.match(payload.p_sealed, /^[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+$/);
      assert.ok(!payload.p_sealed.includes(bearer));
      stored = { athlete: payload.p_athlete, scopes: payload.p_scopes, sealed: payload.p_sealed };
      return Response.json(true);
    },
    '/rest/v1/rpc/forth_read_intervals_grant': () => Response.json(stored ?? null),
    '/rest/v1/rpc/forth_pause_intervals': () => {
      const value = stored;
      stored = null;
      return Response.json(value);
    },
    '/api/v1/disconnect-app': () => new Response(null, { status: 204 }),
  }, revision, 'Bearer ' + bearer);
  const oauth = { ...env, FORTH_MULTI_USER_ENABLED: 'true', INTERVALS_EXPORT_ENABLED: 'true',
    INTERVALS_OAUTH_CLIENT_ID: 'test-app', INTERVALS_OAUTH_CLIENT_SECRET: 'synthetic-client-secret',
    INTERVALS_OAUTH_REDIRECT_URI: origin + '/api/intervals/connect/callback',
    INTERVALS_OAUTH_TOKEN_KEY: Buffer.alloc(32, 88).toString('base64url'),
  };
  const send = (path, options) => handleApi(request(path, { account: revision, ...options }), oauth, fetcher);
  const begin = await send('intervals/connection', { data: { action: 'connect', calendar: true } });
  const authorize = new URL((await begin.json()).authorizeUrl);
  assert.equal(authorize.origin, 'https://intervals.icu');
  assert.equal(authorize.searchParams.get('scope'), 'ACTIVITY:READ,CALENDAR:WRITE');
  assert.equal(authorize.searchParams.get('code_challenge_method'), 'S256');
  const callback = 'intervals/connect/callback';
  const state = authorize.searchParams.get('state');
  assert.notEqual(attempt.hash, state);
  const page = await send(callback + '?code=should-not-appear-in-html', { method: 'GET', authenticated: false });
  assert.match(await page.text(), /intervals-callback\.js/);
  assert.equal(page.headers.get('referrer-policy'), 'no-referrer');
  assert.equal((await send(callback, { data: { state, code: 'valid-test-code' }, authenticated: false })).status, 401);
  assert.equal((await send(callback, { data: { state, code: 'valid-test-code' }, account: owner })).status, 409);
  assert.deepEqual(await (await send(callback, { data: { state: 'x'.repeat(43), code: 'valid-test-code' } })).json(), { result: 'unavailable' });
  assert.deepEqual(await (await send(callback, { data: { state, code: 'valid-test-code' } })).json(), { result: 'connected' });
  assert.deepEqual(await (await send(callback, { data: { state, code: 'valid-test-code' } })).json(), { result: 'unavailable' });
  const status = await (await send('intervals/status', { method: 'GET' })).json();
  assert.deepEqual([status.mode, status.enabled, status.canExport], ['oauth', true, false]);
  assert.ok(!JSON.stringify(status).includes(stored.sealed));
  assert.deepEqual(await (await send('intervals/connection', { data: { action: 'pause' } })).json(), { saved: true, revoked: true });
  assert.equal(calls.filter(call => call.pathname === '/api/oauth/token').length, 1);
});

test('pairs clear wearable strength overlaps and leaves competing recordings in review', async () => {
  const { gymPairCandidates } = await vite.ssrLoadModule('/packages/engine-core/src/gymActivityPairing.ts');
  const at = minute => new Date(Date.UTC(2026, 11, 20, 12, minute)).toISOString();
  const session = { id: owner, revision: 2, start: at(0), end: at(45) };
  const activity = { id: revision, version: 1, sport: 'STRENGTH', start: at(2), elapsedSeconds: 2500 };
  const candidates = gymPairCandidates([session], [activity, { ...activity, id: 'run', sport: 'RUN_OUTDOOR' },
    { ...activity, id: 'same-day', start: at(180) }]);
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].automatic, true);
  const competition = gymPairCandidates([session], [activity, { ...activity, id: 'other', start: at(12) }]);
  assert.equal(competition.length, 2);
  assert.ok(competition.every(item => !item.automatic));
  assert.ok(gymPairCandidates([session, { ...session, id: 'nearby' }], [activity]).every(item => !item.automatic));
});

test('notification preferences and inbox use the verified FORTH owner and saved time zone', async () => {
  const multi = { ...env, FORTH_MULTI_USER_ENABLED: 'true' };
  const { fetcher, calls } = fixture({
    '/rest/v1/user_preferences': [{ time_zone: 'Europe/Budapest', revision: 1 }],
    '/rest/v1/rpc/forth_notification_settings': args => {
      assert.equal(args.p_user_id, revision);
      assert.deepEqual(args.p_enabled, ['workout', 'supplements']);
      assert.equal(args.p_quiet_start, '22:17');
      assert.equal(args.p_quiet_end, '06:53');
      assert.equal(args.p_reminder_time, '18:08');
      return Response.json(args.p_revision === 0);
    },
    '/rest/v1/rpc/forth_notification_inbox': args => {
      assert.equal(args.p_user_id, revision);
      assert.equal(args.p_zone, 'Europe/Budapest');
      return Response.json({ settings: { revision: 1 }, quiet: false, items: [], alertId: null });
    },
  }, revision);
  const send = options => handleApi(request('notifications', { account: revision, ...options }), multi, fetcher);
  assert.equal((await send({ account: owner, method: 'GET' })).status, 409);
  assert.equal((await send({ authenticated: false, method: 'GET' })).status, 401);
  assert.equal((await send({ data: { action: 'poll' }, from: 'https://elsewhere.example' })).status, 403);
  assert.equal((await send({ data: { action: 'read', ids: [null] } })).status, 400);
  const data = { action: 'settings', revision: 0, enabled: ['workout', 'supplements'],
    quietStart: '22:17', quietEnd: '06:53', reminderTime: '18:08' };
  assert.equal((await send({ data: { ...data, enabled: ['unknown'] } })).status, 400);
  assert.equal((await send({ data: { ...data, quietStart: '24:00' } })).status, 400);
  assert.equal((await send({ data: { ...data, revision: 3 } })).status, 409);
  assert.equal((await send({ data })).status, 200);
  assert.equal((await send({ data: { action: 'poll', p_user_id: owner } })).status, 200);
  assert.equal((await send({ data: { action: 'read', ids: [owner] } })).status, 200);
  assert.deepEqual(calls.filter(call => call.pathname.endsWith('/forth_notification_inbox')).map(call => call.payload.p_action),
    ['get', 'poll', 'read']);
});
