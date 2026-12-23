import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({ configFile: false, appType: 'custom', optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, ws: false, hmr: false, watch: null } });
after(() => vite.close());
const { analyzeHeartRate, heartRateZoneLimits } = await vite.ssrLoadModule('/src/training/heartRate.ts');
const configured = { upperBpm: [120, 140, 160, 180, 200] };

function detail(time, hr, moving) {
  return {
    streams: [
      ...(time ? [{ type: 'time', samples: time }] : []),
      { type: 'heartrate', samples: hr },
      ...(moving ? [{ type: 'moving', samples: moving }] : []),
    ],
    intervals: [],
  };
}

test('uses inclusive sport-specific bpm limits before a configured percentage template', () => {
  const range = heartRateZoneLimits({ ...configured, maxBpm: 180, upperPercent: [60, 70, 80, 90, 100] });
  assert.deepEqual(range, [
    { minBpm: null, maxBpm: 120 }, { minBpm: 121, maxBpm: 140 }, { minBpm: 141, maxBpm: 160 },
    { minBpm: 161, maxBpm: 180 }, { minBpm: 181, maxBpm: null },
  ]);
  const workout = { ...detail([0, 1, 2, 3, 4, 5], [120, 121, 141, 161, 181, 210]), heartRateZones: configured };
  const analysis = analyzeHeartRate(workout);
  assert.deepEqual(analysis.samples.map(sample => sample.zone), [0, 1, 2, 3, 4, 4]);
  assert.equal(analysis.maxBpm, 210);
  assert.deepEqual(analysis.zones.map(zone => zone.seconds), [1, 1, 1, 1, 1]);
});

test('can calculate five zones from an explicit maximum heart rate and a percentage template', () => {
  assert.deepEqual(heartRateZoneLimits({ maxBpm: 190, upperPercent: [60, 70, 80, 90] }), [
    { minBpm: null, maxBpm: 114 }, { minBpm: 115, maxBpm: 133 }, { minBpm: 134, maxBpm: 152 },
    { minBpm: 153, maxBpm: 171 }, { minBpm: 172, maxBpm: null },
  ]);
  assert.deepEqual(heartRateZoneLimits({ maxBpm: 190 }), []);
  assert.deepEqual(heartRateZoneLimits({ upperPercent: [60, 70, 80, 90] }), []);
  assert.deepEqual(heartRateZoneLimits({ maxBpm: 190, upperPercent: [60, 80, 70, 90] }), []);
  assert.deepEqual(heartRateZoneLimits({ upperBpm: [120, 120, 150, 170] }), []);
  assert.deepEqual(heartRateZoneLimits({ upperBpm: [120, 140, 160, 170, 180, 190] }), []);
});

test('weights irregular samples by duration and excludes stops, missing data and recording gaps', () => {
  const workout = detail(
    [10, 11, 13, 16, 18, 20, 42, 43, 44, 46, 48],
    [118, 135, 155, 175, 180, 189, 189, null, 159, 175, 191],
    [1, 1, 0, 0, 1, 1, 1, 1, null, 1, 1],
  );
  const result = analyzeHeartRate(workout, configured);
  assert.deepEqual(result.zones.map(zone => zone.seconds), [1, 2, 0, 4, 0]);
  assert.equal(result.measuredSeconds, 7);
  assert.equal(result.averageBpm, (118 + 2 * 135 + 2 * 180 + 2 * 175) / 7);
  assert.ok(Math.abs(result.zones.reduce((sum, zone) => sum + zone.percent, 0) - 100) < .001);
  assert.deepEqual(result.samples.filter(sample => !sample.connectsPrevious).map(sample => sample.index), [0, 3, 4, 6, 8, 9]);
  assert.equal(result.elapsedSeconds, 38);
});

test('does not invent a timed chart or zone distribution without aligned observations', () => {
  const noTime = analyzeHeartRate(detail(null, [120, 145]), configured);
  assert.deepEqual(noTime.samples, []);
  assert.equal(noTime.averageBpm, null);
  assert.equal(noTime.maxBpm, 145);
  assert.equal(noTime.measuredSeconds, 0);
  const unconfigured = analyzeHeartRate(detail([0, 2, 4], [120, 145, 160]));
  assert.deepEqual(unconfigured.zones, []);
  assert.equal(unconfigured.measuredSeconds, 4);
  assert.ok(unconfigured.samples.every(sample => sample.zone === null));
});

test('keeps legitimate samples following a missing timestamp without bridging the gap', () => {
  const result = analyzeHeartRate(detail([0, 1, null, 3, 4], [118, 145, 155, 165, 181]), configured);
  assert.deepEqual(result.samples.map(sample => [sample.seconds, sample.connectsPrevious]), [[0, false], [1, true], [3, false], [4, true]]);
  assert.deepEqual(result.zones.map(zone => zone.seconds), [1, 0, 0, 1, 0]);
});
