import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({ configFile: false, appType: 'custom', optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, ws: false, hmr: false, watch: null } });
after(() => vite.close());
const { completedWorkoutHistory, enteredWorkoutStart, workoutWhen } = await vite.ssrLoadModule('/src/training/latestWorkout.ts');
const { workoutEdge, workoutDrag, commitsWorkoutSwipe } = await vite.ssrLoadModule('/src/training/workoutSwipe.ts');
const latestCompletedWorkout = (...args) => completedWorkoutHistory(...args)[0];
const { configuredHeartRate, readProfileHeartRate } = await vite.ssrLoadModule('/src/training/profileHeartRate.ts');

const day = '2025-12-08';
const now = Date.parse(day + 'T23:00:00Z');
const entry = (id, startedAt, rest = {}) => ({ id, day, sport: 'Run', startedAt, ...rest });

test('selects by absolute start instead of source order or displayed local time', () => {
  const newer = entry('imported', undefined, { imported: { started_at: day + 'T08:10:00Z' } });
  const older = entry('manual', day + 'T09:50:00+02:00');
  const future = entry('future', '2025-12-09T08:00:00Z');
  const scheduled = entry('scheduled', day + 'T20:45:00Z', { planned: true });
  const skipped = entry('skipped', day + 'T20:15:00Z', { skipped: true });
  assert.equal(latestCompletedWorkout([older, newer, future, scheduled, skipped], day, now)?.id, newer.id);
});

test('preserves date-only history without manufacturing or outranking a recorded same-day hour', () => {
  const unknown = entry('legacy', undefined);
  const timed = entry('recorded', day + 'T08:10:00Z');
  assert.equal(latestCompletedWorkout([timed, unknown], day, now)?.id, timed.id);
  assert.deepEqual(latestCompletedWorkout([unknown], day, now), unknown);
  assert.equal(workoutWhen(unknown), '8 Dec 2025');
  assert.equal(workoutWhen(timed, day + 'T07:31:00'), '8 Dec 2025 · 07:31');
  assert.equal(enteredWorkoutStart(day, ''), undefined);
  assert.throws(() => enteredWorkoutStart(day, '24:00'), RangeError);
  assert.equal(enteredWorkoutStart(day, '07:31'), new Date(day + 'T07:31').toISOString());
});

test('uses independent zones for the exact sport and only applies percentages with a known maximum', () => {
  const running = { unit: '%', limits: [60, 70, 80, 90] };
  const cycling = { unit: 'bpm', limits: [110, 130, 145, 160] };
  const provider = { maxBpm: 190, upperBpm: [118, 136, 155, 173, 190] };
  const configured = readProfileHeartRate({ sports: { RUN_OUTDOOR: running, BIKE_OUTDOOR: cycling } });
  assert.deepEqual(configuredHeartRate(configured, 'RUN_OUTDOOR', 'Run', provider), { upperPercent: running.limits, maxBpm: 190 });
  assert.deepEqual(configuredHeartRate(configured, 'OTHER', 'Ride', provider), { upperBpm: cycling.limits });
  assert.equal(configuredHeartRate(configured, 'RUN_INDOOR', 'VirtualRun', provider), provider);
  assert.equal(configuredHeartRate(configured, 'RUN_OUTDOOR', 'Run', null), null);
});

test('orders the entire completed timeline and accepts only inward swipes along an edge', () => {
  const rows = [entry('early', '2025-12-06T19:00:00Z', { day:'2025-12-06' }),
    entry('legacy', undefined, { day:'2025-12-07' }), entry('latest', day + 'T09:00:00Z'),
    entry('other', day + 'T08:00:00Z'), entry('skipped', day + 'T21:00:00Z', { skipped:true })];
  assert.deepEqual(completedWorkoutHistory(rows, day, now).map(row => row.id), ['latest','other','legacy','early']);
  assert.equal(workoutEdge(12, 390), 1);
  assert.equal(workoutEdge(380, 390), -1);
  assert.equal(workoutEdge(150, 390), null);
  const start = {x:12, y:150};
  assert.equal(workoutDrag(start, {x:19,y:168}, 1), 'cancel');
  assert.equal(workoutDrag(start, {x:26,y:151}, 1), 'drag');
  assert.equal(commitsWorkoutSwipe(start, {x:60,y:153}, 1, 390), false);
  assert.equal(commitsWorkoutSwipe(start, {x:140,y:159}, 1, 390), true);
  assert.equal(commitsWorkoutSwipe({x:380,y:150}, {x:270,y:160}, -1, 390), true);
});
