import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';
const vite = await createServer({ configFile: false, appType: 'custom', optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, ws: false, hmr: false, watch: null } });
after(() => vite.close());
const { parseStrengthGoalProfile, readStrengthEnginePreferences, featuresForPreset } =
  await vite.ssrLoadModule('/packages/user-sync/src/strengthEnginePreferences.ts');
const { reviewStrengthRotation } = await vite.ssrLoadModule('/packages/engine-core/src/strengthRotation.ts');
const { gymPlanningWorkload } = await vite.ssrLoadModule('/packages/engine-core/src/strengthWorkload.ts');

const time = '2026-12-28T13:00:00.000Z';
const start = '2026-12-28T11:00:00.000Z';
const finishedAt = '2026-12-28T12:00:00.000Z';
const adopted = '2026-12-28T09:00:00.000Z';
const exercises = ['press', 'pull-up', 'squat', 'hinge', 'lunge', 'step-up'].map(name => ({
  id: name, exerciseId: name, name, measurement: 'Reps', equipment: 'Bodyweight', priority: 'Primary',
  sets: [{ id: name + '-working', type: 'Working', count: 3, minimum: 8 }],
}));
const days = [
  { id: 'upper', name: 'Upper', exercises: exercises.slice(0, 2) },
  { id: 'lower', name: 'Lower', exercises: exercises.slice(2, 4) },
  { id: 'accessory', name: 'Accessory', exercises: exercises.slice(4) },
];
const rotation = { nextDayId: 'upper', selectionRevision: 8, program: { draft: { days } } };
const session = day => ({
  id: 'workout', revision: 5, status: 'completed', gymFinish: 'unlinked', startedAt: start, finishedAt, timeZone: 'UTC',
  gymWorkout: { mode: 'freestyle', day: { id: 'freestyle', exercises: [] } },
  gymAdjustments: { added: day.exercises },
  gymSets: day.exercises.flatMap(exercise => Array.from({ length: 3 }, (_, index) => ({
    exerciseId: exercise.id, groupId: exercise.id, number: index + 1, extra: true, value: 9,
    recordedAt: '2026-12-28T11:30:00.000Z',
  }))),
});

test('old switches and goal priorities survive parsing without implicit Adaptive consent', () => {
  const current = readStrengthEnginePreferences({ smartSets: true, smartRest: true, policyVersion: 1, autoRotation: true });
  assert.equal(current.enginePreset, 'Manual');
  assert.equal(current.smartSets, true);
  assert.equal(current.smartRest, true);
  assert.equal(current.autoRotation, false);
  assert.equal(featuresForPreset('Assisted').flexibleRotation, true);
  const goals = { general: ['Personal record', 'Build strength'], exercises: [
    { exerciseId: 'hinge', kind: 'target', reps: 8, loadKg: 80, due: '2027-02-28', accessories: ['pull-up'] },
    { exerciseId: 'squat', kind: 'continuous', accessories: [] },
  ] };
  assert.deepEqual(parseStrengthGoalProfile(goals), goals);
  assert.throws(() => parseStrengthGoalProfile({ ...goals, exercises: [{ ...goals.exercises[0], due: '2027-02-29' }] }));
  assert.throws(() => parseStrengthGoalProfile({ ...goals, exercises: [{ ...goals.exercises[0], accessories: ['hinge'] }] }));
});

test('rotations distinguish a verified matching day, another day and incomplete, stale or ambiguous evidence', () => {
  const preferences = readStrengthEnginePreferences({ enginePreset: 'Adaptive', policyVersion: 1, autoRotation: true, flexibleRotation: true });
  const upper = session(days[0]);
  const lower = session(days[1]);
  assert.equal(reviewStrengthRotation(rotation, adopted, [upper], preferences, time)?.decision, 'AUTO');
  assert.equal(reviewStrengthRotation(rotation, adopted, [upper], { ...preferences, enginePreset: 'Assisted' }, time)?.decision, 'REVIEW');
  assert.equal(reviewStrengthRotation(rotation, adopted, [upper], { ...preferences, autoRotation: false }, time)?.decision, 'REVIEW');
  assert.equal(reviewStrengthRotation(rotation, adopted, [lower], preferences, time)?.decision, 'REVIEW');
  assert.equal(reviewStrengthRotation(rotation, adopted, [lower], preferences, time)?.nextDayId, 'accessory');
  assert.equal(reviewStrengthRotation(rotation, adopted, [{ ...upper, gymWorkout: { ...upper.gymWorkout, checkIn: { fatigue: 4 } } }], preferences, time)?.decision, 'REVIEW');
  assert.equal(reviewStrengthRotation(rotation, adopted, [{ ...upper, gymSets: upper.gymSets.slice(0, 3) }], preferences, time), null);
  assert.equal(reviewStrengthRotation(rotation, adopted, [upper, { ...lower, status: 'active' }], preferences, time), null);
  assert.equal(reviewStrengthRotation(rotation, finishedAt, [upper], preferences, time), null);
  assert.equal(reviewStrengthRotation(rotation, adopted, [upper], { ...preferences, flexibleRotation: false }, time), null);
  const ambiguous = { ...rotation, program: { draft: { days: [...days, { ...days[0], id: 'duplicate' }] } } };
  assert.equal(reviewStrengthRotation(ambiguous, adopted, [upper], preferences, time), null);
});

test('the shared scheduler uses actual rather than prescribed muscle load and avoids adding overlapping provider time', () => {
  const lower = session(days[1]);
  const context = { today: '2026-12-28', cutoff: time, importedStrength: [], exerciseMuscles: new Map([
    ['squat', ['quadriceps']], ['hinge', ['hamstrings']],
  ]) };
  const [load] = gymPlanningWorkload([lower], context);
  assert.equal(load.lowerStrength, true);
  assert.equal(load.demanding, true);
  assert.equal(load.dose.totalS, 3600);
  const [overlap] = gymPlanningWorkload([lower], { ...context, importedStrength: [{ startedAt: start, duration: 3600 }] });
  assert.equal(overlap.dose.totalS, 0);
  assert.equal(overlap.lowerStrength, true);
  assert.equal(gymPlanningWorkload([{ ...lower, gymSets: [] }], context).length, 0);
  assert.equal(gymPlanningWorkload([session(days[0])], context)[0].lowerStrength, false);
});
