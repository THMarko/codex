import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({ configFile: false, appType: 'custom', optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, ws: false, hmr: false, watch: null } });
after(() => vite.close());
const { strengthTrendReviews } = await vite.ssrLoadModule('/packages/engine-core/src/strengthProgression.ts');

const group = { id: 'working', type: 'Working', count: 3, minimum: 8, maximum: 10, restSeconds: 120 };
const barbell = { id: 'slot', name: 'Bench press', exerciseId: 'press', equipment: 'Barbell', measurement: 'Weight + reps', sets: [group] };
const bodyweight = { ...barbell, name: 'Push-up', exerciseId: 'push-up', equipment: 'Bodyweight', measurement: 'Reps' };
const options = { cutoff: '2026-12-28T14:00:00.000Z', timeZone: 'UTC', progression: true, deload: true };
const workout = (day, reps, { gym = 'gym-a', exercise = barbell, loadKg = exercise === barbell ? 50 : undefined,
  fatigue, sets, ...extra } = {}) => {
  const date = '2026-12-' + String(day).padStart(2, '0');
  return {
    id: 'workout-' + day, status: 'completed', gymFinish: 'unlinked', timeZone: 'UTC',
    startedAt: date + 'T09:00:00.000Z', finishedAt: date + 'T10:00:00.000Z',
    gymWorkout: { day: { exercises: [exercise] }, gym: gym ? { id: gym, name: gym } : null,
      ...(fatigue ? { checkIn: { energy: 2 } } : {}) },
    gymSets: (sets ?? [reps, reps, reps]).map((value, index) => ({
      exerciseId: exercise.id, groupId: group.id, number: index + 1, value, loadKg, recordedAt: date + 'T09:30:00.000Z',
    })), ...extra,
  };
};

test('progression reviews require three recent complete, comparable sessions across a week', () => {
  const history = [workout(16, 10), workout(20, 10), workout(25, 10)];
  const [review] = strengthTrendReviews(history, options);
  assert.deepEqual(review.baseline, { sets: 3, minimum: 8, maximum: 10, loadKg: 50 });
  assert.equal(review.kind, 'progress-load');
  assert.equal(review.decision, 'REVIEW');
  assert.equal(review.maxIncreaseKg, 2.5);
  assert.deepEqual(review.evidence.map(item => item.date), ['2026-12-25', '2026-12-20', '2026-12-16']);
  assert.deepEqual(strengthTrendReviews(history, { ...options, progression: false }), []);
  assert.deepEqual(strengthTrendReviews(history.slice(1), options), []);
  assert.deepEqual(strengthTrendReviews([workout(23, 10), workout(24, 10), workout(25, 10)], options), []);
  assert.deepEqual(strengthTrendReviews([...history, workout(26, 6)], options), []);
  assert.deepEqual(strengthTrendReviews([...history.slice(0, 2), workout(25, 10, { loadKg: 55 })], options), []);
  assert.deepEqual(strengthTrendReviews([...history.slice(0, 2), workout(25, 10, { gym: 'gym-b' })], options), []);
  assert.deepEqual(strengthTrendReviews([...history, { ...workout(25, 10), id: 'different-same-day' }], options), []);
  assert.deepEqual(strengthTrendReviews([...history, workout(27, 10, { sets: [10, 10] })], options), []);
  assert.deepEqual(strengthTrendReviews([...history, workout(28, 10, { exercise: bodyweight, fatigue: true })], options), []);
  const bodyweightHistory = [16, 20, 25].map(day => workout(day, 10, { exercise: bodyweight, gym: null }));
  assert.equal(strengthTrendReviews(bodyweightHistory, options)[0].nextMaximum, 11);
  assert.deepEqual(strengthTrendReviews(history, { ...options, cutoff: '2027-01-10T14:00:00.000Z' }), []);
});

test('deload is independently gated and requires repeated declines and corroborating check-ins', () => {
  const history = [workout(14, 10), workout(18, 9), workout(22, 7, { fatigue: true }), workout(25, 6, { fatigue: true })];
  const [review] = strengthTrendReviews(history, { ...options, progression: false });
  assert.equal(review.kind, 'deload');
  assert.equal(review.nextSets, 2);
  assert.equal(review.decision, 'REVIEW');
  assert.deepEqual(review.evidence.map(item => item.observedMinimum), [6, 7, 9, 10]);
  assert.deepEqual(strengthTrendReviews(history, { ...options, deload: false }), []);
  assert.deepEqual(strengthTrendReviews(history.slice(0, 3), options), []);
  assert.deepEqual(strengthTrendReviews([...history.slice(0, 3), workout(25, 6)], options), []);
  // A corrected actual invalidates the recommendation without editing the prescribed workout.
  assert.deepEqual(strengthTrendReviews([...history.slice(0, 3), workout(25, 9, { fatigue: true })], options), []);
  assert.equal(history[3].gymWorkout.day.exercises[0].sets[0].count, 3);
});

test('exercise optimization reports repeated stable performance only when enabled', () => {
  const history = [10, 16, 22, 26].map(day => workout(day, 9));
  const settings = { ...options, progression: false, deload: false, optimization: true };
  const [review] = strengthTrendReviews(history, settings);
  assert.equal(review.kind, 'optimization');
  assert.equal(review.exerciseId, barbell.exerciseId);
  assert.equal(review.decision, 'REVIEW');
  assert.deepEqual(strengthTrendReviews(history.slice(1), settings), []);
  assert.deepEqual(strengthTrendReviews([...history.slice(0, 3), workout(26, 10)], settings), []);
  assert.deepEqual(strengthTrendReviews(history, { ...settings, optimization: false }), []);
});
