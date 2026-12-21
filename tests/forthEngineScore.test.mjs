import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const server = await createServer({
  configFile: false,
  appType: 'custom', optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, ws: false, hmr: false, watch: null },
});
after(() => server.close());
const { computeForthScore, comparableScoreDelta } = await server.ssrLoadModule('/packages/engine-core/src/score.ts');

const day = (offset = 0) => new Date(Date.UTC(2026, 11, 1 + offset)).toISOString().slice(0, 10);
const sample = (offset, value) => ({ date: day(offset), value, quality: 'HIGH' });
const session = (id, status, offset = 0, approvedBeforeDue = true) => ({ id, date: day(offset), status, approvedBeforeDue });
const fitness = (extras = {}) => ({ sport: 'RUN_OUTDOOR', priority: 5, baselineEndDate: day(-1),
  baseline: [-15, -9, -2].map(offset => sample(offset, 2.5)),
  current: [1, 5, 12].map(offset => sample(offset, 2.6)), ...extras });
const sleep = (count = 28) => Array.from({ length: count }, (_, offset) => ({ date: day(offset), durationS: 21600, targetS: 28800 }));
const rest = ['ALIGNED', 'ALIGNED', 'ALIGNED', 'CONFIRMED_CONFLICT'].map((status, offset) => ({ date: day(offset), status }));
const bucket = (offset, target, confirmed, unknown, days = 1) => ({
  startDate: day(offset), endDate: day(offset + days - 1), target, confirmed, unknown,
});
const habit = (id, category, buckets) => ({ id, category, buckets });
const base = (fields = {}) => ({ asOfDate: day(28), protocolId: 'draft.1', ...fields });
const near = (value, expected) => assert.ok(Math.abs(value - expected) < 1e-10, `${value} differs from ${expected}`);

function fullInput() {
  return base({ fitness: [fitness()],
    sessions: Array.from({ length: 20 }, (_, index) => session(`run-${index}`, index < 17 ? 'DONE' : 'CONFIRMED_MISSED', index)),
    sleep: sleep(), approvedRestDays: rest,
    habits: [habit('read', 'learning', Array.from({ length: 10 }, (_, index) => bucket(index, 1, Number(index < 9), 0)))],
  });
}

test('uses the complete closed 28-day score window and rounds the full numeric fixture', () => {
  const input = fullInput();
  const score = computeForthScore({ ...input, sessions: [...input.sessions, session('today', 'CONFIRMED_MISSED', 28)] });
  assert.equal(score.startDate, day());
  assert.equal(score.endDate, day(27));
  assert.equal(score.status, 'AVAILABLE');
  assert.equal(score.partial, false);
  assert.equal(score.includedWeight, 1);
  assert.equal(score.effectiveCoverage, 1);
  near(score.components.fitness.value, 70);
  near(score.components.consistency.value, 85);
  near(score.components.recovery.value, 75);
  near(score.components.lifestyle.value, 90);
  assert.equal(score.value, 80);
});

test('counts each approved logical session once and keeps unknown and exempt sessions distinct', () => {
  const sessions = Array.from({ length: 9 }, (_, index) => session(`done-${index}`, 'DONE', index));
  sessions.push(session('miss-1', 'CONFIRMED_MISSED'), session('miss-2', 'CONFIRMED_MISSED'), session('unknown', 'UNKNOWN'),
    session('done-1', 'DONE'), session('done-1', 'EXEMPT'), session('safety-rest', 'EXEMPT'),
    session('too-late', 'CONFIRMED_MISSED', 5, false));
  const score = computeForthScore(base({ sessions }));
  near(score.components.consistency.value, 100 * 9 / 11);
  near(score.components.consistency.coverage, 11 / 12);
  assert.equal(score.value, null);
  const conflicting = [...sessions, session('done-1', 'CONFIRMED_MISSED', 1)];
  near(computeForthScore(base({ sessions: conflicting })).components.consistency.coverage, 10 / 12);
  assert.deepEqual(computeForthScore(base({ sessions: conflicting.reverse() })),
    computeForthScore(base({ sessions: [...conflicting].reverse() })));
});

test('does not score overlapping, insufficient or weakly covered fitness benchmarks', () => {
  const overlap = fitness({ baselineEndDate: day(2) });
  assert.equal(computeForthScore(base({ fitness: [overlap] })).components.fitness.value, null);
  const insufficient = fitness({ current: [sample(0, 3), sample(1, 3), sample(2, 3), sample(2, 3)] });
  assert.equal(computeForthScore(base({ fitness: [insufficient] })).components.fitness.value, null);
  const running = fitness({ priority: 3 });
  const cycling = fitness({ sport: 'BIKE_INDOOR', priority: 4, current: [] });
  const weighted = computeForthScore(base({ fitness: [running, cycling] }));
  near(weighted.components.fitness.coverage, 3 / 7);
  assert.equal(weighted.components.fitness.value, null);
  assert.throws(() => computeForthScore(base({ fitness: [running, running] })), RangeError);
});

test('resolves a habit only when unknown observations cannot change the credited target', () => {
  const habits = [habit('reading', 'learning', [bucket(0, 2, 2, 3), bucket(1, 2, 1, 0), bucket(2, 2, 2, 0),
    bucket(3, 2, 1, 1), bucket(27, 2, 2, 0, 2)]),
  habit('unknown', 'home', [bucket(0, 2, 0, 2), bucket(1, 2, 1, 1)])];
  const score = computeForthScore(base({ habits }));
  near(score.components.lifestyle.value, 100 * 5 / 6);
  near(score.components.lifestyle.coverage, 0.75 / 2);
  const moreUnknown = [...habits, habit('unresolved', 'third', [bucket(0, 2, 0, 2)])];
  assert.equal(computeForthScore(base({ habits: moreUnknown })).components.lifestyle.value, null);
});

test('requires twenty observed nights and labels sleep-only recovery and incomplete scores', () => {
  const input = fullInput();
  const partial = computeForthScore({ ...input, approvedRestDays: [] });
  assert.equal(partial.status, 'AVAILABLE');
  assert.equal(partial.partial, true);
  near(partial.components.recovery.value, 75);
  near(partial.components.recovery.coverage, 0.7);
  const restAlone = computeForthScore({ ...input, sleep: sleep(19) });
  assert.equal(restAlone.components.recovery.value, null);
  assert.ok(restAlone.missing.includes('recovery'));
  const barelyObserved = computeForthScore({ ...input, sleep: sleep(20), approvedRestDays: [],
    fitness: [], habits: [habit('read', 'learning', [bucket(0, 2, 2, 0), bucket(1, 2, 2, 0),
      bucket(2, 2, 1, 0), bucket(3, 2, 1, 1)])] });
  assert.equal(barelyObserved.includedWeight, 0.7);
  assert.ok(barelyObserved.effectiveCoverage < 0.6);
  assert.equal(barelyObserved.status, 'COLLECTING_DATA');
});

test('permits a trend only for chronological scores with matching protocol, evidence and coverage', () => {
  const input = fullInput();
  const previous = computeForthScore(input);
  const nextInput = { ...input, asOfDate: day(29),
    sleep: [...input.sleep, { date: day(28), durationS: 21600, targetS: 28800 }],
    approvedRestDays: [...input.approvedRestDays, { date: day(28), status: 'ALIGNED' }],
    sessions: [...input.sessions, session('new', 'DONE', 28)],
  };
  const current = computeForthScore(nextInput);
  assert.equal(comparableScoreDelta(current, previous), current.value - previous.value);
  assert.equal(comparableScoreDelta(previous, current), null);
  assert.equal(comparableScoreDelta(computeForthScore({ ...nextInput, protocolId: 'draft.2' }), previous), null);
  assert.equal(comparableScoreDelta(computeForthScore({ ...nextInput, approvedRestDays: [] }), previous), null);
  const atThreshold = computeForthScore({ ...nextInput, sleep: input.sleep.slice(2) });
  assert.equal(comparableScoreDelta(atThreshold, previous), atThreshold.value - previous.value);
  assert.equal(comparableScoreDelta(computeForthScore({ ...nextInput, sleep: input.sleep.slice(3) }), previous), null);
});
