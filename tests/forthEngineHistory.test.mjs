import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const server = await createServer({
  configFile: false,
  appType: 'custom', optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, ws: false, hmr: false, watch: null },
});
after(() => server.close());
const { analyseHistory } = await server.ssrLoadModule('/packages/engine-core/src/history.ts');

const value = measured => ({ value: measured, quality: 'HIGH' });
const knownOn = localDate => localDate + 'T14:00:00Z';
const cutoff = '2026-12-21T12:00:00Z';
const analyse = (activitySummaries = [], sourceCoverage = []) => analyseHistory({
  userId: 'runner', localToday: '2026-12-21', cutoff, activitySummaries, sourceCoverage,
});

function run(localDate, overrides = {}) {
  const knownAt = knownOn(localDate);
  return {
    userId: 'runner', source: 'watch', sourceId: localDate, localDate, knownAt, sport: 'RUN_OUTDOOR',
    startedAt: localDate + 'T10:00:00Z', distanceM: value(6750), movingS: value(2700), elapsedS: value(2730),
    sessionS: value(2700), classification: 'EASY',
    comparableEasy: { knownAt, protocol: 'WHOLE_SESSION', durationBasis: 'MOVING', quality: 'HIGH', version: '1' },
    context: { terrain: 'ROAD', gpsValid: true, weather: 'TYPICAL', routeGroup: 'park', deviceGroup: 'watch', pauseDefinition: 'paused' },
    feedback: { knownAt, comfortableSpeech: 'YES', sessionRpeCr10: 3 },
    ...overrides,
  };
}

const covered = (localDate, status) => ({ userId: 'runner', localDate, knownAt: knownOn(localDate), status });

test('deduplicates source revisions as of cutoff and retains the verified links', () => {
  const initial = run('2026-12-16', { externalIdentity: 'watch:1000' });
  const corrected = { ...initial, dataVersion: 2, knownAt: '2026-12-20T12:00:00Z', distanceM: value(6600) };
  const oldReplay = { ...initial, knownAt: '2026-12-21T02:00:00Z' };
  const late = { ...corrected, dataVersion: 3, knownAt: '2026-12-21T13:00:00Z', distanceM: value(6400) };
  const alias = { ...initial, source: 'import', sourceId: 'alias', distanceM: undefined };
  const foreign = run('2026-12-17', { userId: 'elsewhere' });
  const result = analyse([initial, corrected, oldReplay, late, alias, foreign, corrected]);
  assert.deepEqual(result, analyse([corrected, foreign, alias, late, oldReplay, corrected, initial]));
  assert.equal(result.activities.length, 1);
  assert.deepEqual(result.activities[0].sourceLinks.map(link => link.source), ['import', 'watch']);
  assert.equal(result.activities[0].distanceM.source, 'watch');
  assert.equal(result.activities[0].distanceM.value, 6600);
  assert.equal(result.load7d.knownSrpeAU, 135);
});

test('preserves ambiguous records while excluding them from confirmed load and performance', () => {
  const localDate = '2026-12-17';
  const result = analyse([
    run(localDate),
    run(localDate, { source: 'file', sourceId: 'copy-a', startedAt: null }),
    run(localDate, { source: 'file', sourceId: 'copy-b', startedAt: null }),
  ], [covered(localDate, 'KNOWN_ACTIVITY')]);
  assert.equal(result.activities.length, 3);
  assert.equal(result.duplicatesForReview.length, 1);
  assert.equal(result.duplicatesForReview[0].activityIds.length, 3);
  assert.ok(result.activities.every(activity => !activity.usableForMetrics));
  assert.deepEqual(result.coverage.find(day => day.localDate === localDate), { localDate, status: 'PARTIAL', confirmed: false });
  assert.equal(result.load7d.knownSrpeAU, null);
});

test('keeps provider restriction and missing RPE distinct from confirmation and explicit zero', () => {
  const days = ['14', '15', '16', '17', '18', '19', '20'].map(day => '2026-12-' + day);
  const [first, second, third, fourth, ...rest] = days;
  const lift = run(second, {
    sport: 'STRENGTH', sessionS: value(2100), feedback: { knownAt: knownOn(second), sessionRpeCr10: 5 },
  });
  const explicitZero = run(third, { feedback: { knownAt: knownOn(third), sessionRpeCr10: 0 } });
  const unreported = run(fourth, { feedback: { knownAt: knownOn(fourth) } });
  const coverage = [covered(first, 'KNOWN_ACTIVITY'), covered(second, 'KNOWN_ACTIVITY'), covered(third, 'KNOWN_ACTIVITY'),
    covered(fourth, 'KNOWN_ACTIVITY'), ...rest.map(day => covered(day, 'CONFIRMED_REST'))];
  const result = analyse([run(first), lift, explicitZero, unreported], coverage);
  assert.deepEqual(result.load7d, { knownSrpeAU: 310, actualCount: 4, measuredCount: 3, coverage: 0.75, complete: false });
  assert.deepEqual(analyse([], days.map(day => covered(day, 'CONFIRMED_REST'))).load7d,
    { knownSrpeAU: 0, actualCount: 0, measuredCount: 0, coverage: 1, complete: true });
  const restricted = analyse([], [covered(first, 'PROVIDER_RESTRICTED')]);
  assert.equal(restricted.coverage.find(day => day.localDate === first).status, 'PROVIDER_RESTRICTED');
  assert.equal(restricted.load7d.knownSrpeAU, null);
});

test('proposes an easy measurement only from distinct comparable outdoor days', () => {
  const first = run('2026-12-04');
  const second = run('2026-12-08');
  const third = run('2026-12-11');
  const indoor = run('2026-12-13', { sport: 'RUN_INDOOR' });
  const unusual = run('2026-12-14', { context: { ...first.context, weather: 'UNUSUAL' } });
  const badTime = run('2026-12-15', { movingS: value(3000), elapsedS: value(2700) });
  const delayed = run('2026-12-16', { feedback: { ...first.feedback, knownAt: '2026-12-22T13:00:00Z' } });
  assert.equal(analyse([first, second, indoor, unusual, badTime, delayed]).easyAnchor, null);
  const result = analyse([first, second, third, indoor, unusual, badTime, delayed]);
  assert.equal(result.easyAnchor.approval, 'PROPOSED');
  assert.equal(result.easyAnchor.sampleDayCount, 3);
  assert.equal(result.easyAnchor.speedMps, 2.5);
  assert.equal(result.easyAnchor.paceSPerKm, 400);
  assert.equal(result.activities.find(activity => activity.localDate === badTime.localDate).movingS.value, null);
});

test('reports a persistent comparable shift as an observation only and resists a single outlier', () => {
  const older = ['2026-11-25', '2026-11-29', '2026-12-04'].map(day => run(day));
  const newer = ['2026-12-08', '2026-12-12', '2026-12-19'];
  const trend = speeds => analyse([...older, ...newer.map((day, i) => run(day, { distanceM: value(speeds[i] * 2700) }))]).easyTrend;
  assert.equal(trend([2.48, 2.5, 2.05]).status, 'STABLE_OR_NOISY');
  assert.equal(trend([2.58, 2.60, 2.62]).status, 'CANDIDATE_UP');
});
