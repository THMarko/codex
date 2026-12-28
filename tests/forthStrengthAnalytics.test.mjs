import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';
const vite = await createServer({ configFile: false, appType: 'custom', optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, ws: false, hmr: false, watch: null } });
after(() => vite.close());
const { combinedStrengthTotals, compareStrengthExercise, estimateStrengthMax, groupStrengthWorkouts,
  projectGymWorkout, strengthMuscleDistribution, strengthPeriods } =
  await vite.ssrLoadModule('/packages/engine-core/src/strengthAnalytics.ts');

function exercise(id, equipment = 'Barbell', measurement = 'Weight + reps') {
  return { id, exerciseId: id, name: id, measurement, equipment, priority: 'Primary',
    sets: [{ id, type: 'Working', count: 10, minimum: 8, restSeconds: 60 }] };
}
function result(id, date, exercises, sets, gym = { id: 'gym-a', name: 'Gym A' }) {
  return { id, status: 'completed', gymFinish: 'unlinked', timeZone: 'UTC', startedAt: date + 'T09:00:00.000Z',
    finishedAt: date + 'T10:00:00.000Z', gymWorkout: { mode: 'template', gym, day: { id: 'day', name: 'Gym', exercises } },
    gymSets: sets.map(set => ({ recordedAt: date + 'T09:30:00.000Z', ...set })) };
}
const set = (exerciseId, number, value, options = {}) => ({ exerciseId, groupId: exerciseId, number, value, ...options });

test('actuals preserve units, deduplicate slots and count drop, rest-pause and superset work separately', () => {
  const workouts = [exercise('press'), exercise('row'), exercise('push-up', 'Bodyweight', 'Reps'),
    exercise('assisted', 'Machine', 'Assistance + reps'), exercise('hold', 'Bodyweight', 'Duration'),
    exercise('carry', 'Dumbbell', 'Distance'), exercise('curl', 'Dumbbell')];
  const sets = [
    set('press', 1, 10, { loadKg: 20, type: 'Warm-up' }),
    set('press', 2, 8, { loadKg: 60, type: 'Drop', parts: [{ value: 5, loadKg: 45 }] }),
    set('press', 3, 8, { loadKg: 60, type: 'Rest-pause', parts: [{ value: 2, loadKg: 60, pauseSeconds: 20 }] }),
    set('press', 4, 8, { loadKg: 60 }),
    set('row', 1, 10, { loadKg: 40, type: 'Superset', supersetWith: { exerciseId: 'press', groupId: 'press', number: 4 } }),
    set('push-up', 1, 12), set('push-up', 2, 8, { loadKg: 10 }), set('assisted', 1, 7, { loadKg: 40 }),
    set('hold', 1, 50), set('carry', 1, 100), set('curl', 1, 9, { loadKg: 15 }),
  ];
  const projection = projectGymWorkout(result('mixed', '2026-12-25', workouts, [...sets, sets[1]]));
  assert.equal(projection.totals.sets, 11);
  assert.equal(projection.totals.parts, 2);
  assert.deepEqual(projection.totals.metrics, { kgReps: 2385, weightedReps: 60, bodyweightReps: 12, addedWeightReps: 8, assistedReps: 7, seconds: 50, meters: 100 });
  assert.equal(projection.totals.types.Superset, 2);
  assert.equal(projection.totals.barbellVolumeByType.Superset, 880);
  assert.equal(projection.exercises.filter(item => item.name === 'push-up').length, 2);
  assert.ok(projection.exercises.every(item => item.peakEstimate === undefined));
  const muscle = strengthMuscleDistribution([projection], new Map([
    ['press', { primary: ['Chest', 'Shoulders'], secondary: ['Triceps', 'Chest'] }],
  ]));
  assert.deepEqual(muscle.find(row => row.name === 'Chest'),
    { name: 'Chest', primarySets: 1.5, secondarySets: 0, primaryVolume: 892.5, secondaryVolume: 0 });
  assert.equal(muscle.find(row => row.name === 'Triceps').secondarySets, 3);
});

test('estimates eligible barbell work only, and correction recomputes records and period totals', () => {
  const configured = exercise('press');
  const history = [1, 5, 9, 15, 20, 25].map((day, index) => result('session-' + day, '2026-12-' + String(day).padStart(2, '0'),
    [configured], [set(configured.id, 1, 8, { loadKg: 50 + index * 3 })]));
  const points = history.map(item => projectGymWorkout(item).exercises[0]);
  const review = compareStrengthExercise(points);
  assert.equal(review.qualifiedDays, 6);
  assert.equal(review.trend, 'Improving');
  assert.ok(review.records.some(row => row.workoutId === 'session-25' && row.kind === 'Load' && row.value === 65));
  const correction = { ...history[5], gymSets: [{ ...history[5].gymSets[0], loadKg: 38 }] };
  const corrected = projectGymWorkout(correction);
  const changed = compareStrengthExercise([...points.slice(0, -1), corrected.exercises[0]]);
  assert.ok(!changed.records.some(row => row.workoutId === 'session-25'));
  const oldTotal = combinedStrengthTotals(history.map(item => projectGymWorkout(item).totals));
  const newTotal = combinedStrengthTotals([...history.slice(0, -1).map(item => projectGymWorkout(item).totals), corrected.totals]);
  assert.equal(oldTotal.metrics.kgReps - newTotal.metrics.kgReps, 27 * 8);
  assert.equal(compareStrengthExercise(points.slice(0, 5)).trend, 'Insufficient data');
  assert.equal(compareStrengthExercise([...points, { ...points[0], workoutId: 'same-day' }]).qualifiedDays, 6);
  assert.equal(projectGymWorkout({ ...history[0], gymWorkout: { ...history[0].gymWorkout, gym: null } }).exercises[0].peakEstimate, undefined);
  assert.notEqual(projectGymWorkout({ ...history[0], gymWorkout: { ...history[0].gymWorkout, gym: { id: 'gym-b', name: 'Gym B' } } })
    .exercises[0].id, points[0].id);
  assert.equal(estimateStrengthMax({ value: 1, loadKg: 65 }), 65);
  assert.equal(estimateStrengthMax({ value: 11, loadKg: 65 }), undefined);
  assert.equal(estimateStrengthMax({ value: 8, loadKg: 999 }), undefined);
  assert.equal(estimateStrengthMax({ value: 8 }), undefined);
});

test('bins workouts by their stored local day, applies actual substitutions and counts each workout once', () => {
  const original = exercise('squat');
  const replacement = exercise('leg press', 'Machine');
  const first = result('first', '2026-11-30', [original], [set('squat', 1, 10, { loadKg: 120, replacement })]);
  const second = result('second', '2026-12-01', [original], [set('squat', 1, 8, { loadKg: 60 })]);
  const projections = [projectGymWorkout(first), projectGymWorkout(second)];
  assert.equal(projections[0].exercises[0].name, 'leg press');
  assert.equal(projections[0].totals.metrics.kgReps, undefined);
  assert.equal(projections[0].exercises[0].peakEstimate, undefined);
  assert.equal(groupStrengthWorkouts(projections, 'week')[0].workouts, 2);
  assert.deepEqual(groupStrengthWorkouts(projections, 'month').map(row => row.label), ['2026-11', '2026-12']);
  assert.equal(strengthPeriods('2026-03-31', 1).from, '2026-03-01');
  assert.equal(strengthPeriods('2024-03-31', 1).previous, '2024-01-30');
  assert.equal(projectGymWorkout({ ...first, status: 'abandoned' }), null);
});
