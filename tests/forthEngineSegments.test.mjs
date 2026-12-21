import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const server = await createServer({
  configFile: false, appType: 'custom', optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, ws: false, hmr: false, watch: null },
});
after(() => server.close());
const { summarizeSegments } = await server.ssrLoadModule('/packages/engine-core/src/segments.ts');

const effort = { kind: 'EFFORT', low: false, intended: 'MODERATE', instructionKey: 'FAMILIAR_EFFORT' };
const band = {
  kind: 'PACE_RANGE', anchorId: 'approved-work-band', source: 'USER_APPROVED', fallbackEffort: 'MODERATE',
  minSpeedMps: 1000 / 335, maxSpeedMps: 1000 / 325,
};
const work = (id, end, intensity = band) => ({
  kind: 'SEGMENT', id, role: 'WORK', end, intensity, notesKey: null, optional: false,
});
const distance = meters => ({ by: 'DISTANCE', meters, maxSeconds: 500 });
const time = seconds => ({ by: 'TIME', seconds, maxMeters: null });
const repetitions = [{
  kind: 'REPEAT', id: 'reps', count: 4, omitFinalRecovery: false,
  children: [work('work', distance(800))],
}];
const lap = (path, index, dose = {}) => ({
  path, startSample: index * 2, endSample: (index + 1) * 2,
  source: 'EXPLICIT_MAPPING', quality: 'HIGH', conditions: 'TYPICAL', ...dose,
});

test('summarizes the four 800 m approved-band fixture from explicitly linked and ordered reps', () => {
  const mapped = [328, 332, 336, 345].map((paceSeconds, index) =>
    lap('/reps/' + (index + 1) + '/work', index, { movingS: paceSeconds * 0.8, distanceM: 800 }));
  const summary = summarizeSegments(repetitions, [...mapped].reverse());
  assert.equal(summary.status, 'SEGMENTS');
  assert.equal(summary.matchedSteps, 4);
  assert.equal(summary.workCompletion, 1);
  assert.equal(summary.workCoverage, 1);
  assert.equal(summary.paceCoverage, 1);
  assert.equal(summary.inBandFraction, 0.5);
  assert.deepEqual(summary.segments.map(row => row.inBand), [true, true, false, false]);
  assert.equal(summary.paceGroups.length, 1);
  assert.ok(summary.paceGroups[0].repConsistency > 0);
  assert.ok(Math.abs(summary.paceGroups[0].firstLastDelta - (328 / 345 - 1)) < 1e-12);
  assert.deepEqual(summary, summarizeSegments(repetitions, mapped));
});

test('falls back to summary when no mapped data exists or actual sample bounds are reused', () => {
  const absent = summarizeSegments(repetitions);
  assert.equal(absent.status, 'SUMMARY_ONLY');
  assert.deepEqual(absent.reasons, ['NO_EXPLICIT_MAPPING']);
  assert.equal(absent.inBandFraction, null);
  assert.equal(absent.workCompletion, null);
  assert.equal(absent.paceCoverage, 0);
  const first = lap('/reps/1/work', 0, { movingS: 260, distanceM: 800 });
  const second = lap('/reps/2/work', 0, { movingS: 265, distanceM: 800 });
  for (const mappings of [[first, second], [first, first], [{ ...first, path: '/old-revision' }]]) {
    const summary = summarizeSegments(repetitions, mappings);
    assert.equal(summary.status, 'SUMMARY_ONLY');
    assert.deepEqual(summary.reasons, ['INVALID_EXPLICIT_MAPPING']);
    assert.deepEqual(summary.segments, []);
  }
});

test('retains partial effort-led completion without inventing pace or conflating time definitions', () => {
  const steps = [work('timed', time(120), effort), work('distance', distance(800), effort)];
  const summary = summarizeSegments(steps, [
    lap('/timed', 0, { elapsedS: 90, movingS: 91, distanceM: 300 }),
    lap('/distance', 1, { movingS: 200, distanceM: 600 }),
  ]);
  assert.equal(summary.workCompletion, null);
  assert.equal(summary.workCoverage, 1);
  assert.equal(summary.completionByBasis.TIME.completion, 0.75);
  assert.equal(summary.completionByBasis.DISTANCE.completion, 0.75);
  assert.equal(summary.segments[0].actualSpeedMps, null);
  assert.deepEqual(summary.segments[0].reasons, ['INVALID_MOVING_DURATION']);
  assert.equal(summary.segments[1].speedError, null);
  assert.equal(summary.inBandFraction, null);
  assert.equal(summary.paceCoverage, null);
});

test('withholds pace comparisons under low quality, unusual conditions or missing moving-time data', () => {
  const measured = { distanceM: 800, elapsedS: 270, movingS: 265 };
  const summary = summarizeSegments(repetitions, [
    lap('/reps/1/work', 0, { ...measured, quality: 'LOW' }),
    lap('/reps/2/work', 1, { ...measured, conditions: 'UNUSUAL' }),
    lap('/reps/3/work', 2, { ...measured, movingS: null }),
    lap('/reps/4/work', 3, measured),
  ]);
  assert.equal(summary.validPaceWork, 1);
  assert.equal(summary.paceCoverage, 0.25);
  assert.equal(summary.workCoverage, 0.75);
  assert.equal(summary.workCompletion, 1);
  assert.deepEqual(summary.segments.map(row => row.reasons), [
    ['LOW_MAPPING_QUALITY'], ['UNUSUAL_CONDITIONS'], ['MISSING_PACE_MEASUREMENT'], [],
  ]);
  assert.equal(summary.paceGroups[0].repConsistency, null);
  assert.equal(summary.paceGroups[0].firstLastDelta, null);
});

test('does not compare a partly delivered rep or different prescribed doses in the same pace group', () => {
  const steps = [work('one', distance(800)), work('two', distance(800)), work('three', distance(600))];
  const summary = summarizeSegments(steps, [
    lap('/one', 0, { distanceM: 800, movingS: 264 }),
    lap('/two', 1, { distanceM: 400, movingS: 133 }),
    lap('/three', 2, { distanceM: 600, movingS: 198 }),
  ]);
  assert.equal(summary.workCompletion, 1800 / 2200);
  assert.deepEqual(summary.segments[1].reasons, ['DIFFERENT_WORK_DOSE']);
  assert.deepEqual(summary.paceGroups.map(group => [group.plannedDose, group.samples.length, group.firstLastDelta]), [
    [800, 1, null], [600, 1, null],
  ]);
});
