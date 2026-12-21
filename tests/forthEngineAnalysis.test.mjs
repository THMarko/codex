import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const server = await createServer({
  configFile: false,
  appType: 'custom', optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, ws: false, hmr: false, watch: null },
});
after(() => server.close());
const { analyseWorkouts, compareWorkoutDose } = await server.ssrLoadModule('/packages/engine-core/src/analysis.ts');
const { analyseHistory } = await server.ssrLoadModule('/packages/engine-core/src/history.ts');
const { buildFamiliarWorkout } = await server.ssrLoadModule('/packages/engine-core/src/workouts.ts');

const sessionDate = '2026-12-16';
const asOf = '2026-12-21T12:00:00Z';
const measured = value => ({ value, quality: 'HIGH' });

function planned(id, date = sessionDate, fields = {}) {
  return { id, date, workout: buildFamiliarWorkout({ id, availableSeconds: 3600, allowDemanding: true,
    reference: { role: 'EASY', warmupSeconds: 300, workSeconds: 1200, cooldownSeconds: 300, maxSessionM: 5000 } }), ...fields };
}

function actual(id, localDate = sessionDate, fields = {}) {
  return {
    id, userId: 'runner', source: 'watch', sourceId: id, localDate, knownAt: localDate + 'T13:00:00Z',
    sport: 'RUN_OUTDOOR', classification: 'EASY', sessionS: measured(1800), distanceM: measured(4000), ...fields,
  };
}

function review(sessions, raw, links = [], excludedPairs = []) {
  const { activities } = analyseHistory({ userId: 'runner', localToday: '2026-12-21', cutoff: asOf, activitySummaries: raw });
  return analyseWorkouts({ userId: 'runner', plan: { userId: 'runner', sessions }, activities, links, excludedPairs });
}

test('matches an approved move date and reports supported session totals with evidence', () => {
  const moved = '2026-12-18';
  const result = review([planned('plan', sessionDate, { approvedMoveDate: moved })], [actual('run', moved)]);
  assert.equal(result.sessions[0].status, 'DONE_MATCHED');
  assert.equal(result.sessions[0].matching, 'HEURISTIC');
  assert.deepEqual(result.sessions[0].durationS, {
    expected: [1800, 1800], actual: 1800, adherence: 1, coverage: 1,
    evidence: { source: 'watch', sourceKey: 'run', knownAt: moved + 'T13:00:00.000Z', quality: 'HIGH' },
  });
  assert.equal(result.sessions[0].distanceM.actual, 4000);
  assert.equal(result.sessions[0].distanceM.adherence, null);
  assert.deepEqual(result.unmatchedActivityIds, []);
});

test('holds ambiguous one-to-one pairing for review and allows an explicit manual resolution', () => {
  const sessions = [planned('p1'), planned('p2')];
  const raw = [actual('r1'), actual('r2')];
  const ambiguous = review(sessions, raw);
  assert.deepEqual(ambiguous.sessions.map(session => session.status), ['UNKNOWN', 'UNKNOWN']);
  assert.ok(ambiguous.conflicts.every(conflict => conflict.reason === 'AMBIGUOUS_MATCH'));
  assert.deepEqual(ambiguous, review([...sessions].reverse(), [...raw].reverse()));
  const resolved = review(sessions, raw, [{ sessionId: 'p1', activityId: 'r1', source: 'MANUAL' }]);
  assert.deepEqual(resolved.sessions.map(session => [session.activityId, session.matching]), [['r1', 'MANUAL'], ['r2', 'HEURISTIC']]);
});

test('preserves a manual link when an external link contradicts it', () => {
  const sessions = [planned('plan')];
  const activities = [actual('a'), actual('b')];
  const result = review(sessions, activities, [
    { sessionId: 'plan', activityId: 'b', source: 'EXTERNAL' },
    { sessionId: 'plan', activityId: 'a', source: 'MANUAL' },
  ]);
  assert.equal(result.sessions[0].activityId, 'a');
  assert.equal(result.sessions[0].matching, 'MANUAL');
  assert.deepEqual(result.unmatchedActivityIds, ['b']);
  assert.deepEqual(result.conflicts, [{ sessionId: 'plan', activityId: 'b', reason: 'LINK_CONTRADICTION' }]);
});

test('does not automatically rematch a deliberate unlink or pair different sports', () => {
  const sessions = [planned('plan', sessionDate, { manualCompletion: true })];
  const pair = { sessionId: 'plan', activityId: 'a' };
  const unlinked = review(sessions, [actual('a')], [{ ...pair, source: 'EXTERNAL' }], [pair]);
  assert.equal(unlinked.sessions[0].status, 'DONE_MANUAL');
  assert.equal(unlinked.sessions[0].durationS.actual, null);
  const incompatible = review(sessions, [actual('a', sessionDate, { sport: 'RUN_INDOOR' })], [{ ...pair, source: 'EXTERNAL' }]);
  assert.equal(incompatible.sessions[0].activityId, null);
  assert.deepEqual(incompatible.conflicts, [{ ...pair, reason: 'SPORT_MISMATCH' }]);
});

test('does not turn unmeasured or unsupported data into adherence or completion', () => {
  const result = review([planned('plan')], [actual('a', sessionDate, { sessionS: 1800, movingS: measured(1800) })]);
  assert.equal(result.sessions[0].status, 'UNKNOWN');
  assert.equal(result.sessions[0].durationS.coverage, 0);
  assert.equal(result.sessions[0].durationS.adherence, null);
  assert.equal(compareWorkoutDose([1500, 1800], {
    value: 1600, quality: 'MEDIUM', source: 'watch', sourceKey: 'a', knownAt: asOf,
  }).adherence, null);
  assert.throws(() => analyseWorkouts({ userId: 'runner', plan: { userId: 'different-owner', sessions: [] }, activities: [] }), /owned plan/);
});
