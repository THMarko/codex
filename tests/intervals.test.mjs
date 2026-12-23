import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const server = await createServer({
  configFile: false,
  appType: 'custom', optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, ws: false, hmr: false, watch: null },
});
after(() => server.close());
const { IntervalsClient, IntervalsError, compileIntervalsWorkout } = await server.ssrLoadModule('/packages/intervals/src/index.ts');
const { buildFamiliarWorkout } = await server.ssrLoadModule('/packages/engine-core/src/workouts.ts');

// Synthetic provider responses. No test calls an actual Intervals.icu account.
const key = 'synthetic-test-key';
const range = { from: '2028-02-28', toExclusive: '2028-03-01' };
const activity = {
  id: 'i-test', source: 'UPLOAD', start_date_local: '2028-02-29T00:35:00',
  start_date: '2028-02-29T00:35:00+01:00', type: 'Run', distance: 4100,
  moving_time: 1480, elapsed_time: 1510, average_heartrate: 133, total_elevation_gain: 0,
  name: 'synthetic private title', icu_training_load: 57,
};

function mock(body, options) {
  return new IntervalsClient({ apiKey: key, fetch: async () => Response.json(body, options) });
}

test('reads the own-athlete endpoint with Basic Auth, inclusive dates, rate headers and a restricted response', async () => {
  const fetch = async (url, request) => {
    assert.equal(url.origin + url.pathname, 'https://intervals.icu/api/v1/athlete/0/activities');
    assert.equal(url.searchParams.get('oldest'), '2028-02-28');
    assert.equal(url.searchParams.get('newest'), '2028-02-29');
    assert.ok(url.searchParams.get('fields').split(',').includes('start_date_local'));
    assert.ok(!url.searchParams.get('fields').split(',').includes('name'));
    assert.equal(request.method, 'GET');
    assert.equal(request.redirect, 'manual');
    assert.equal(request.headers.Authorization, `Basic ${btoa(`API_KEY:${key}`)}`);
    return Response.json([activity, {}, { id: 's', source: 'STRAVA', start_date_local: '2028-02-28T04:00:00' }], {
      headers: { 'X-RateLimit-Limit': '2500,5000', 'X-RateLimit-Remaining': '11, 35' },
    });
  };
  const result = await new IntervalsClient({ apiKey: key, fetch }).getActivities(range);
  assert.deepEqual(result.records, [{
    sourceId: 'i-test', source: 'intervals_icu', upstreamSource: 'UPLOAD', localDate: '2028-02-29',
    startedAt: '2028-02-28T23:35:00.000Z', sport: 'RUN_OUTDOOR', distanceM: 4100,
    movingS: 1480, elapsedS: 1510, avgHrBpm: 133, ascentM: 0, trainingLoad: 57,
  }]);
  assert.deepEqual(result.quality, {
    received: 3, rejected: 0, restricted: 2, restrictedDays: ['2028-02-28'],
    empty: 0, conflicts: 0, duplicates: 0, invalidMetrics: 0,
  });
  assert.deepEqual(result.rateLimit, {
    limit: { window15m: 2500, daily: 5000 }, remaining: { window15m: 11, daily: 35 }, retryAfterSeconds: null,
  });
});

test('deduplicates equal content and omits conflicting provider records regardless of arrival order', async () => {
  const rows = [activity, { ...activity, name: 'updated title' }, { ...activity, distance: 4300 }, {
    ...activity, id: 'i-other', source: 'GARMIN_CONNECT', type: 'VirtualRun', start_date: 'invalid', distance: '4100',
    moving_time: 100, elapsed_time: 90, average_heartrate: -4,
  }, { ...activity, id: 'i-future', start_date_local: '2028-03-01T02:00:00' }, { ...activity, id: 'i-invalid', start_date_local: '2028-02-30T02:00:00' }];
  const result = await mock(rows).getActivities(range);
  assert.deepEqual(result, await mock([...rows].reverse()).getActivities(range));
  assert.equal(result.records.length, 1);
  const [record] = result.records;
  assert.equal(record.sport, 'RUN_INDOOR');
  assert.equal(record.distanceM, null);
  assert.equal(record.startedAt, null);
  assert.equal(record.movingS, null);
  assert.equal(record.elapsedS, null);
  assert.equal(record.avgHrBpm, null);
  assert.equal(result.quality.duplicates, 1);
  assert.equal(result.quality.conflicts, 1);
  assert.equal(result.quality.rejected, 2);
  assert.equal(result.quality.invalidMetrics, 5);
});

test('imports only observed wellness values and never invents a measurement timestamp', async () => {
  const row = { id: '2028-02-29', updated: '2028-03-01', sleepSecs: 24600, restingHR: 53, hrv: 38.5, weight: '68', bodyFat: 19, kcalConsumed: 2200, comments: 'private' };
  const records = [row, { ...row }, { id: '2028-02-28', sleepSecs: 90000 }, { id: '2028-03-01', sleepSecs: 2000 }];
  const result = await mock(records).getWellness(range);
  assert.deepEqual(result.records, [{ localDate: '2028-02-29', sleepSeconds: 24600, restingHrBpm: 53,
    hrvMs: 38.5, weightKg: null, bodyFatPercent: 19, caloriesConsumedKcal: 2200 }]);
  assert.equal(result.quality.duplicates, 1);
  assert.equal(result.quality.invalidMetrics, 3);
  assert.equal(result.quality.empty, 1);
  assert.equal(result.quality.rejected, 1);
  assert.equal((await mock([]).getWellness(range)).records.length, 0);
});

test('validates range and credentials before sending a provider request', async () => {
  const client = new IntervalsClient({ apiKey: key, fetch: async () => { assert.fail('no fetch expected'); } });
  assert.throws(() => new IntervalsClient({}), { code: 'CONFIGURATION' });
  assert.throws(() => new IntervalsClient({ apiKey: `\n${key}` }), { code: 'CONFIGURATION' });
  for (const invalid of [
    { from: '2027-02-29', toExclusive: '2027-03-01' }, { from: '2028-01-01', toExclusive: '2029-01-02' },
    { from: range.from, toExclusive: range.from }, { from: '2028-02-28T00:00:00', toExclusive: range.toExclusive },
  ]) await assert.rejects(client.getActivities(invalid), { code: 'INVALID_INPUT' });
});

test('preserves the retry delay and exposes no transport or provider error bodies', async () => {
  const privateText = `secret in response ${key}`;
  for (const [status, code] of [[401, 'AUTHENTICATION'], [403, 'RESTRICTED'], [429, 'RATE_LIMITED'], [503, 'UNAVAILABLE'], [422, 'UPSTREAM_REJECTED']]) {
    let calls = 0;
    const fetch = async () => { calls++; return new Response(privateText, { status, headers: { 'Retry-After': '270' } }); };
    await assert.rejects(new IntervalsClient({ apiKey: key, fetch }).getWellness(range), error => {
      assert.ok(error instanceof IntervalsError);
      assert.equal(error.code, code);
      assert.equal(error.upstreamStatus, status);
      assert.equal(error.retryAfterSeconds, status === 429 || status >= 500 ? 270 : null);
      assert.ok(!error.message.includes(privateText) && !error.message.includes(key));
      return true;
    });
    assert.equal(calls, 1);
  }
  const fetch = async () => { throw new TypeError(privateText); };
  await assert.rejects(new IntervalsClient({ apiKey: key, fetch }).getActivities(range), error => {
    assert.equal(error.code, 'UNAVAILABLE');
    assert.ok(!error.message.includes(key));
    return true;
  });
});

test('aborts on timeout and bounds response bytes and row counts', async () => {
  const fetch = async (_url, { signal }) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(new Error('timed out')), { once: true });
  });
  await assert.rejects(new IntervalsClient({ apiKey: key, timeoutMs: 10, fetch }).getActivities(range), { code: 'TIMEOUT' });
  for (const invalid of [{ error: 'invalid' }, Array.from({ length: 5001 }, () => ({})), ['a'.repeat(4 * 1024 * 1024)]]) {
    await assert.rejects(mock(invalid).getActivities(range), { code: 'INVALID_RESPONSE' });
  }
});

const session = {
  logicalSessionId: 'approved-logical-session', date: '2028-03-08',
  workout: buildFamiliarWorkout({ id: 'initial-variant', availableSeconds: 2200, allowDemanding: true,
    reference: { role: 'INTERVAL', warmupSeconds: 250, workSeconds: 180, cooldownSeconds: 250,
      repeats: 3, recoverySeconds: 60, omitFinalRecovery: true, maxSessionM: 5000 } }),
};

test('renders the approved flattened workout without losing repeats, effort, or cap instructions', () => {
  const event = compileIntervalsWorkout(session);
  assert.equal(event.external_id, 'FORTH:approved-logical-session');
  assert.equal(event.start_date_local, '2028-03-08T00:00:00');
  assert.equal(event.type, 'Run');
  assert.match(event.description, /or 5000 meters, whichever comes first/);
  assert.equal(event.description.match(/^- Work high effort 180s$/gm)?.length, 3);
  assert.equal(event.description.match(/^- Walk recovery easy effort 60s$/gm)?.length, 2);
  const withPace = {
    ...session,
    workout: buildFamiliarWorkout({ id: 'paced', availableSeconds: 1800, allowDemanding: false,
      reference: { role: 'EASY', warmupSeconds: 250, workSeconds: 500, cooldownSeconds: 250, maxSessionM: 5000 },
      easyPace: { kind: 'PACE_RANGE', minSpeedMps: 1000 / 360, maxSpeedMps: 1000 / 330,
        anchorId: 'reviewed', fallbackEffort: 'LOW', source: 'USER_APPROVED' } }),
  };
  assert.match(compileIntervalsWorkout(withPace).description, /5:30-6:00\/km Pace/);
});

test('upserts a stable logical ID across revisions and verifies the returned event IDs', async () => {
  const calendar = new Map();
  const fetch = async (url, request) => {
    assert.equal(url.href, 'https://intervals.icu/api/v1/athlete/0/events/bulk?upsert=true');
    assert.equal(request.method, 'POST');
    assert.equal(request.headers['Content-Type'], 'application/json');
    const result = JSON.parse(request.body).map(item => {
      assert.equal(item.category, 'WORKOUT');
      const stored = { ...item, id: calendar.get(item.external_id)?.id ?? calendar.size + 42 };
      calendar.set(item.external_id, stored);
      return stored;
    });
    return Response.json(result.toReversed());
  };
  const client = new IntervalsClient({ apiKey: key, fetch });
  const first = await client.upsertWorkouts([session, { ...session, logicalSessionId: 'second-session' }]);
  const second = await client.upsertWorkouts([{ ...session, date: '2028-03-09', workout: { ...session.workout, id: 'new-variant' } }]);
  assert.deepEqual(second.records, [first.records[0]]);
  assert.equal(calendar.size, 2);
  assert.equal(calendar.get(first.records[0].externalId).start_date_local, '2028-03-09T00:00:00');
});

test('rejects unsupported or duplicate workouts before writing and rejects mismatched provider acknowledgements', async () => {
  const client = new IntervalsClient({ apiKey: key, fetch: async () => { assert.fail('no fetch expected'); } });
  await assert.rejects(client.upsertWorkouts([session, session]), { code: 'INVALID_INPUT' });
  await assert.rejects(client.upsertWorkouts(Array.from({ length: 21 }, () => session)), { code: 'INVALID_INPUT' });
  await assert.rejects(client.upsertWorkouts([{ ...session, logicalSessionId: 'line\nbreak' }]), { code: 'INVALID_INPUT' });
  const workout = structuredClone(session.workout);
  workout.steps[0].optional = true;
  await assert.rejects(client.upsertWorkouts([{ ...session, workout }]), { code: 'INVALID_INPUT' });
  await assert.rejects(mock([{ id: 55, external_id: 'OTHER:session' }]).upsertWorkouts([session]), { code: 'INVALID_RESPONSE' });
  await assert.rejects(mock([]).upsertWorkouts([session]), { code: 'INVALID_RESPONSE' });
});

test('reads workout summary, recorded streams, and matching personal sport zones', async () => {
  const client = new IntervalsClient({ apiKey: 'test-key', fetch: async url => {
    if (url.pathname.endsWith('/streams.json')) {
      const types = url.searchParams.get('types').split(',');
      for (const type of ['moving', 'altitude', 'fixed_altitude']) assert.ok(types.includes(type));
      return Response.json([
        { type: 'time', data: [0, 5, 10] }, { type: 'heartrate', data: [100, null, 108] },
        { type: 'moving', data: [true, 0, 1] },
        { type: 'fixed_altitude', data: [226, null, 232] },
        { type: 'latlng', data: [47.49, 100, 47.5], data2: [19.04, 19.04, 19.05] },
        { type: 'unknown', data: [1] },
      ]);
    }
    if (url.pathname === '/api/v1/athlete/0/sport-settings/Run') {
      return Response.json({ types: ['Run', 'VirtualRun'], max_hr: 191, hr_zones: [115, 134, 153, 172, 191] });
    }
    assert.equal(url.pathname, '/api/v1/activity/i-test');
    assert.equal(url.searchParams.get('intervals'), 'true');
    return Response.json({ ...activity, trainer: false, average_cadence: 85, max_heartrate: 165, athlete_max_hr: 190,
      icu_hr_zones: [110, 130, 150, 170, 190], icu_intervals: [{ start_index: 0, end_index: 2, type: 'WORK' }] });
  } });
  const result = JSON.parse(JSON.stringify(await client.getActivityDetail('i-test')));
  assert.deepEqual(result, {
    formatVersion: 3,
    summary: { name: activity.name, startLocal: activity.start_date_local, activityType: 'Run',
      indoor: false, avgHrBpm: 133, avgCadence: 170, maxHrBpm: 165 },
    heartRateZones: { upperBpm: [115, 134, 153, 172, 191], maxBpm: 191, configuredZoneCount: 5 },
    streams: [{ type: 'time', samples: [0, 5, 10] }, { type: 'heartrate', samples: [100, null, 108] },
      { type: 'moving', samples: [1, 0, 1] }, { type: 'fixed_altitude', samples: [226, null, 232] },
      { type: 'latlng', samples: [[47.49, 19.04], null, [47.5, 19.05]] }],
    intervals: [{ startIndex: 0, endIndex: 2, type: 'WORK' }],
  });
});

test('keeps recorded zones if profile access is denied and rejects unrelated zone definitions', async () => {
  const client = new IntervalsClient({ apiKey: 'test-key', fetch: async url => {
    if (url.pathname.endsWith('/streams.json')) return Response.json([{ type: 'heartrate', data: [99, 108] }]);
    if (url.pathname.endsWith('/sport-settings/Run')) return new Response(null, { status: 403 });
    return Response.json({ ...activity, athlete_max_hr: 190, icu_hr_zones: [115, 132, 154, 170, 190] });
  } });
  assert.deepEqual((await client.getActivityDetail('i-test')).heartRateZones, {
    upperBpm: [115, 132, 154, 170, 190], configuredZoneCount: 5, maxBpm: 190,
  });
  const { normalizeWorkoutZones } = await server.ssrLoadModule('/packages/intervals/src/detail.ts');
  assert.deepEqual(normalizeWorkoutZones({ type: 'Run', icu_hr_zones: [115, 132, 154, 170, 999] }, null),
    { upperBpm: [115, 132, 154, 170], configuredZoneCount: 5 });
  assert.deepEqual(normalizeWorkoutZones({ type: 'Run', athlete_max_hr: 187, icu_hr_zones: [115, 130, 145, 155, 165, 175, 187] },
    { types: ['Ride'], max_hr: 195, hr_zones: [120, 140, 160, 180, 195] }), { configuredZoneCount: 7, maxBpm: 187 });
});

test('cancels only a remote event that still has the exact FORTH external identifier', async () => {
  const methods = [];
  let externalId = 'unrelated';
  const client = new IntervalsClient({ apiKey: 'test-key', fetch: async (_, init) => {
    methods.push(init.method);
    return init.method === 'GET' ? Response.json({ id: 123, external_id: externalId }) : new Response(null, { status: 204 });
  } });
  await assert.rejects(client.cancelEvent(123, 'FORTH:fixture'), { code: 'RESTRICTED' });
  assert.deepEqual(methods, ['GET']);
  externalId = 'FORTH:fixture';
  await client.cancelEvent(123, 'FORTH:fixture');
  assert.deepEqual(methods, ['GET', 'GET', 'DELETE']);
});
