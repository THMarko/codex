import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({ configFile: false, appType: 'custom', optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, ws: false, hmr: false, watch: null } });
after(() => vite.close());
const { comparableStrengthSets, nextStrengthSetAdvice, strengthRestSeconds } =
  await vite.ssrLoadModule('/packages/engine-core/src/strengthWorkout.ts');
const { gymSet, updateGymSets } = await vite.ssrLoadModule('/packages/user-sync/src/gymSet.ts');

const group = { id: 'working', type: 'Working', count: 3, minimum: 8, maximum: 10, loadKg: 60, restSeconds: 120 };
const exercise = { id: 'slot', exerciseId: 'barbell-press', equipment: 'Barbell', measurement: 'Weight + reps', sets: [group] };
const target = { exercise, group, number: 2 };
const gym = { id: 'gym-a', name: 'Gym A' };
const day = { exercises: [exercise] };
const cutoff = '2026-12-28T10:00:00.000Z';
const startedAt = '2026-12-28T09:00:00.000Z';
const actual = { exerciseId: 'slot', groupId: group.id, number: 1, value: 6, loadKg: 55, recordedAt: '2026-12-28T09:30:00.000Z' };
const current = { id: 'active', timeZone: 'UTC', status: 'active', startedAt, gymWorkout: { gym, day }, gymSets: [actual] };
function completed(date, loadKg, workoutGym = gym, tweaks = {}) {
  return { id: date, timeZone: 'UTC', status: 'completed', gymFinish: 'unlinked',
    startedAt: date + 'T09:00:00.000Z', finishedAt: date + 'T10:00:00.000Z',
    gymWorkout: { gym: workoutGym, day }, gymSets: [{ ...actual, value: 9, loadKg,
      recordedAt: date + 'T09:30:00.000Z', ...tweaks }] };
}

test('previous performance and recommendations exclude incompatible or unsupported history', () => {
  const old = completed('2026-10-01', 95);
  const good = completed('2026-12-21', 65);
  const newer = completed('2026-12-26', 70);
  const sameDay = { ...newer, id: 'duplicate-day' };
  const machine = completed('2026-12-27', 90, { ...gym, id: 'gym-b' });
  const warmup = completed('2026-12-25', 100, gym, { type: 'Warm-up' });
  const late = completed('2026-12-29', 120);
  const missingFinish = { ...completed('2026-12-23', 80), gymFinish: undefined };
  const evidence = comparableStrengthSets(current, target, [old, sameDay, good, newer, machine, warmup, late, missingFinish]);
  assert.deepEqual(evidence.map(entry => entry.date), ['2026-12-26', '2026-12-21']);
  assert.equal(evidence[0].set.loadKg, 70);
  assert.equal(nextStrengthSetAdvice(current, target, evidence.slice(0, 1), cutoff, false).decision, 'BLOCK');
  assert.deepEqual(nextStrengthSetAdvice(current, target, evidence, cutoff, false).recommendation,
    { value: 8, loadKg: 60, capturedAt: cutoff, policy: 'strength-assist-v1', reason: 'comparable-history' });
  assert.deepEqual(comparableStrengthSets({ ...current, gymWorkout: { gym: null, day } }, target, [good, newer]), []);
  assert.deepEqual(comparableStrengthSets(current, { ...target, exercise: { ...exercise, equipment: 'Machine' } }, [good, newer]), []);
  assert.equal(nextStrengthSetAdvice(current, { ...target, extra: true }, evidence, cutoff, true), undefined);
});

test('live adjustments remain local, conservative and separately gated from smart rest', () => {
  assert.equal(nextStrengthSetAdvice(current, target, [], cutoff, false).decision, 'BLOCK');
  const result = nextStrengthSetAdvice(current, target, [], cutoff, true);
  assert.equal(result.decision, 'REVIEW');
  assert.equal(result.recommendation.value, 6);
  assert.equal(result.recommendation.loadKg, 55);
  const majorShortfall = { ...current, gymSets: [{ ...actual, value: 2 }] };
  assert.equal(nextStrengthSetAdvice(majorShortfall, target, [], cutoff, true).recommendation.loadKg, undefined);
  const tired = { ...current, gymWorkout: { ...current.gymWorkout, checkIn: { fatigue: 4 } } };
  const cautious = nextStrengthSetAdvice(tired, target, [], cutoff, true).recommendation;
  assert.equal(cautious.reason, 'check-in');
  assert.equal(cautious.loadKg, undefined);
  assert.equal(strengthRestSeconds(tired, target, actual, false, [], cutoff), 120);
  assert.equal(strengthRestSeconds(tired, target, actual, true, [], cutoff), 150);
  assert.equal(strengthRestSeconds(current, target, { ...actual, type: 'Superset' }, true, [], cutoff), 0);
  assert.equal(strengthRestSeconds(current, target, { ...actual, value: 8 }, true, [], cutoff), 120);
  assert.equal(group.minimum, 8);
  assert.equal(group.restSeconds, 120);
});

test('recommendation and actual round-trip independently and corrections preserve the evidence snapshot', () => {
  const recommendation = nextStrengthSetAdvice(current, target, [], cutoff, true).recommendation;
  const recorded = { ...actual, number: 2, recordedAt: cutoff, value: 7, loadKg: 50, recommendation };
  const canonical = gymSet(day, recorded, startedAt);
  assert.deepEqual(canonical.recommendation, recommendation);
  assert.equal(canonical.value, 7);
  assert.equal(canonical.loadKg, 50);
  assert.equal(updateGymSets([canonical], { ...canonical, value: 5 }, true)[0].value, 5);
  assert.equal(updateGymSets([canonical], { ...canonical, recommendation: undefined }, true), null);
  for (const patch of [{ value: 11 }, { value: 2 }, { loadKg: 61 }, { capturedAt: '2026-12-28T10:00:01.000Z' }, { reason: 'invalid' }]) {
    assert.equal(gymSet(day, { ...recorded, recommendation: { ...recommendation, ...patch } }, startedAt), null);
  }
  assert.equal(gymSet(day, { ...recorded, number: 4, extra: true }, startedAt), null);
});
