import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({ configFile: false, appType: 'custom', optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, ws: false, hmr: false, watch: null } });
after(() => vite.close());

const { strengthRecommendation, compareStrengthSession, generateSession, strengthRecoveryConflict, strengthSessionStats } =
  await vite.ssrLoadModule('/packages/engine-core/src/strengthSession.ts');

const squat = { id: 'barbell-squat', name: 'Barbell squat', type: 'Strength', equipment: 'Barbell',
  requiredEquipment: ['Barbell', 'Squat Rack'], measurement: 'Weight + reps', primaryMuscles: ['quadriceps'], secondaryMuscles: ['glutes'] };
const bodyweight = { ...squat, id: 'bodyweight-squat', name: 'Bodyweight squat', equipment: 'Bodyweight',
  requiredEquipment: [], measurement: 'Reps' };

function routine(mode, available = [], history = [], catalog = [squat]) {
  let index = 0;
  return generateSession({ id: 'routine', name: 'Legs', muscles: ['Legs'], mode, goal: 'Build strength', gymId: 'gym',
    available: new Set(available), catalog, history }, () => String(++index));
}

function session(id, date, load, repCount = 6, logged = 2) {
  const { day } = routine('Guided', ['Barbell','Squat Rack']);
  const [exercise] = day.exercises;
  return {
    id, status: 'completed', startedAt: date + 'T10:00:00.000Z', finishedAt: date + 'T10:20:00.000Z',
    gymWorkout: { mode: 'custom', day, gym: { id: 'gym' }, training: { mode: 'Guided', muscles: ['Legs'] } },
    gymSets: Array.from({ length: logged }, (_, index) => ({ exerciseId: exercise.id, groupId: exercise.sets[0].id,
      number: index + 1, type: 'Working', value: repCount, loadKg: load })),
  };
}

test('selects only supported equipment and tracks unavailable targets before starting', () => {
  assert.deepEqual(routine('AI Assisted', ['Barbell']).unavailable, ['Legs']);
  assert.equal(routine('Guided', [], [], [squat,bodyweight]).day.exercises[0].equipment, 'Bodyweight');
  assert.equal(routine('Guided',['Barbell','Squat Rack']).day.exercises[0].exerciseId, squat.id);
  for (const mode of ['Manual','Free']) assert.deepEqual(routine(mode, ['Barbell','Squat Rack']).day.exercises, []);
});

test('uses independent observations for adaptive targets and reports actual incomplete sets', () => {
  const earlier = session('earlier', '2026-12-23', 50, 6);
  const later = session('later', '2026-12-26', 80, 7);
  assert.equal(strengthRecommendation([later], 'gym', squat.id, squat.measurement), undefined);
  assert.deepEqual(strengthRecommendation([earlier,later], 'gym', squat.id, squat.measurement), { kg: 50, reps: 6 });
  const partial = session('partial', '2026-12-27', 75, 5, 1);
  const stats = strengthSessionStats(partial);
  assert.equal(stats.incomplete, 1);
  assert.equal(stats.plannedDone, 1);
  assert.equal(stats.volume, 375);
  assert.equal(compareStrengthSession(partial,[later]), undefined);
  assert.deepEqual(compareStrengthSession(later,[earlier]), {previous:600,current:1120,percent:87});
});

test('suggests reviewing only conflicting workouts within the recovery window', () => {
  const work = { day: '2026-12-24', muscles: ['Legs'], hard: true };
  const following = { day: '2026-12-26', sport: 'STRENGTH', muscles: ['Legs'], demanding: false };
  assert.equal(strengthRecoveryConflict(following, work), true);
  assert.equal(strengthRecoveryConflict({ ...following, muscles: ['Abs'] }, work), false);
  assert.equal(strengthRecoveryConflict({ ...following, sport: 'RUN_OUTDOOR', demanding: true }, work), true);
  assert.equal(strengthRecoveryConflict({ ...following, day: '2026-12-27' }, work), false);
});
