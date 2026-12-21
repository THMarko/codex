import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const server = await createServer({
  configFile: false, appType: 'custom', optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, ws: false, hmr: false, watch: null },
});
after(() => server.close());
const { buildFamiliarWorkout, compileWorkout, flattenWorkout } =
  await server.ssrLoadModule('/packages/engine-core/src/workouts.ts');

const effort = (instructionKey, intended = 'LOW') => ({ kind: 'EFFORT', low: intended === 'LOW', intended, instructionKey });
const pace = (minSpeedMps, maxSpeedMps, fallbackEffort = 'LOW') => ({
  kind: 'PACE_RANGE', minSpeedMps, maxSpeedMps, fallbackEffort,
  anchorId: 'approved-pace', source: 'USER_APPROVED',
});
const time = (seconds, maxMeters = null) => ({ by: 'TIME', seconds, maxMeters });
const distance = (meters, maxSeconds = null) => ({ by: 'DISTANCE', meters, maxSeconds });
const segment = (id, role, end, intensity = effort('EASY_TALK'), optional = false) => ({
  kind: 'SEGMENT', id, role, end, intensity, notesKey: null, optional,
});
const repeat = (id, count, children, omitFinalRecovery = false) => ({
  kind: 'REPEAT', id, count, children, omitFinalRecovery,
});
const familiar = { role: 'EASY', warmupSeconds: 300, workSeconds: 1200, minimumWorkSeconds: 600, cooldownSeconds: 300, maxSessionM: 5000 };
const build = (reference, availableSeconds, overrides = {}) => buildFamiliarWorkout({
  id: 'example', reference, availableSeconds, allowDemanding: true, ...overrides,
});

test('flattens nested repeats with stable instance paths and omits only the specified final recoveries', () => {
  const work = segment('work', 'WORK', time(60), effort('WORK', 'HIGH'));
  const recovery = segment('recovery', 'RECOVERY', time(90), effort('REST'));
  const structure = [repeat('outer', 2, [repeat('inner', 2, [work, recovery], true), recovery], true)];
  assert.deepEqual(flattenWorkout(structure).map(({ path }) => path), [
    '/outer/1/inner/1/work', '/outer/1/inner/1/recovery', '/outer/1/inner/2/work', '/outer/1/recovery',
    '/outer/2/inner/1/work', '/outer/2/inner/1/recovery', '/outer/2/inner/2/work',
  ]);
  assert.equal(compileWorkout({ steps: structure, maxSessionS: 510, maxSessionM: 1800 }).targetHighWorkS, 240);
});

test('validates the mixed distance/time envelope without counting walking as running', () => {
  const steps = [
    segment('warm', 'WARMUP', distance(1000, 600)),
    repeat('main', 2, [
      segment('a', 'WORK', distance(1000, 480), pace(2.60, 2.70, 'MODERATE')),
      segment('b', 'WORK', distance(1000, 480), pace(2.72, 2.80, 'MODERATE')),
      segment('walk', 'RECOVERY', time(90, 200), effort('WALK_RECOVERY')),
    ], true),
    segment('cool', 'COOLDOWN', distance(500, 400)),
  ];
  const input = { steps, maxSessionS: 3010, maxSessionM: 6200 };
  const workout = compileWorkout(input);
  assert.equal(workout.additiveUpperS, 3010);
  assert.equal(workout.additiveUpperM, 5700);
  assert.equal(workout.durationRangeS, null);
  assert.equal(workout.distanceRangeM, null);
  assert.deepEqual(workout.runningDistanceRangeM, [5500, 5500]);
  assert.equal(workout.targetModerateWorkS, null);
  assert.equal(workout.maxModerateWorkS, 1920);
  assert.deepEqual(workout.anchorSnapshotIds, ['approved-pace']);
  assert.throws(() => compileWorkout({ ...input, maxSessionS: 3000 }), /additive segment bounds/);
  assert.throws(() => compileWorkout({ ...input, maxSessionM: 5699 }), /additive segment bounds/);
});

test('rejects malformed segments, unbounded durations and invalid repeat fixtures', () => {
  const valid = segment('easy', 'EASY', time(60));
  const compile = (...steps) => compileWorkout({ steps, maxSessionS: 3600, maxSessionM: 2000 });
  assert.throws(() => compile(segment('bad', 'EASY', time(0))), /Invalid time/);
  assert.throws(() => compile(segment('bad', 'EASY', time(60), pace(3, 2))), /Invalid pace/);
  assert.throws(() => compile(segment('bad', 'EASY', time(60), { ...pace(2, 3), anchorId: '' })), /Invalid pace/);
  assert.throws(() => compile(segment('bad', 'EASY', distance(1000))), /finite time bound/);
  assert.throws(() => compile(segment('bad', 'EASY', { by: 'OPEN', maxSeconds: 90, maxMeters: null })), /must be optional/);
  assert.throws(() => compile(repeat('bad', 13, [valid])), /Invalid repeat/);
  assert.throws(() => compile(repeat('bad', 2, [valid], true)), /final recovery segment/);
  assert.throws(() => compile(repeat('a', 2, [repeat('b', 2, [repeat('c', 2, [valid])])])), /Invalid repeat/);
  assert.throws(() => compile(repeat('a', 10, [repeat('b', 7, [valid])])), /60 flattened segments/);
});

test('shortens an easy familiar main segment within the confirmed floor and preserves warmup and cooldown', () => {
  const workout = build(familiar, 1500);
  assert.equal(workout.maxSessionS, 1500);
  assert.deepEqual(workout.steps.map(step => step.end.seconds), [300, 900, 300]);
  assert.equal(workout.targetLowWorkS, 900);
  assert.equal(workout.distanceRangeM, null);
  assert.equal(workout.maxSessionM, familiar.maxSessionM);
  assert.ok(workout.steps.every(step => step.intensity.kind === 'EFFORT'));
  assert.equal(build(familiar, 1199), null);
  assert.equal(build({ ...familiar, minimumWorkSeconds: undefined }, 1500), null);
  assert.equal(build(familiar, 3600).targetLowWorkS, 1200);
  assert.deepEqual(build(familiar, 1800, { easyPace: pace(2.5, 2.65) }).anchorSnapshotIds, ['approved-pace']);
});

test('respects familiar tempo and interval doses, distinguishing moderate work, high work and recovery', () => {
  const tempo = { ...familiar, role: 'TEMPO' };
  const interval = { ...familiar, role: 'INTERVAL', workSeconds: 120, repeats: 4, recoverySeconds: 80, omitFinalRecovery: true };
  assert.equal(build(tempo, 1800).targetModerateWorkS, 1200);
  assert.equal(build(tempo, 1799), null);
  assert.equal(build(interval, 1320).targetHighWorkS, 480);
  assert.equal(build(interval, 1320).maxSessionS, 1320);
  assert.equal(build(interval, 1319), null);
  assert.equal(build(interval, 1320, { allowDemanding: false }), null);
});

test('keeps support workouts within their confirmed duration and distinguishes lower-body strength', () => {
  const strength = { role: 'SUPPORT', sport: 'STRENGTH', durationSeconds: 900, strengthFocus: 'UPPER', routineLabel: 'B' };
  const upper = build(strength, 1200, { allowDemanding: false });
  assert.equal(upper.templateId, 'STRENGTH.UPPER.B');
  assert.deepEqual(upper.durationRangeS, [900, 900]);
  assert.equal(upper.demanding, false);
  assert.equal(upper.maxSessionM, null);
  assert.equal(upper.targetLowWorkS, 0);
  assert.equal(build({ ...strength, strengthFocus: 'LOWER' }, 1200).demanding, true);
  assert.equal(build({ ...strength, strengthFocus: 'LOWER' }, 1200, { allowDemanding: false }), null);
  assert.equal(build({ role: 'SUPPORT', sport: 'POOL_SWIM', durationSeconds: 1200 }, 1199), null);
  assert.equal(build({ role: 'SUPPORT', sport: 'RUN_INDOOR', durationSeconds: 900 }, 1200), null);
});
