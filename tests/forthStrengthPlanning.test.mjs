import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { createServer } from 'vite';
const vite = await createServer({ configFile: false, appType: 'custom', optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, ws: false, hmr: false, watch: null } });
after(() => vite.close());
const { generateStrengthPlan } = await vite.ssrLoadModule('/packages/engine-core/src/strengthPlanning.ts');
const { parseProgramChange } = await vite.ssrLoadModule('/packages/user-sync/src/strengthProgram.ts');
const { exerciseMeasurement } = await vite.ssrLoadModule('/src/training/exercises/catalog.ts');
const source = JSON.parse(await readFile(new URL('../src/training/exercises/exercise-catalog.json', import.meta.url), 'utf8'));
const catalog = source.exercises.map(item => ({
  exerciseId: item.id, name: item.name, equipment: item.equipment,
  measurement: exerciseMeasurement(item), requiredEquipment: item.requiredEquipment,
}));
const gymId = '00000000-0000-4000-8000-000000000010';
const otherGym = '00000000-0000-4000-8000-000000000020';
const today = '2026-12-28';
const cutoff = today + 'T16:00:00.000Z';
const id = index => '00000000-0000-4000-8000-' + String(index).padStart(12, '0');
const ids = () => { let index = 100; return () => id(++index); };
const config = {
  name: 'QA strength', split: 'Full body', primaryGoal: 'Build strength', secondaryGoals: ['Muscular endurance'],
  experience: null, catalog, equipment: [], workouts: [], recovery: { localToday: today, cutoff, coverageComplete: false },
  availability: [], danceDates: [], fixed: [],
};

test('strength generation is reproducible, uses real catalog exercises and keeps absent weights manual', () => {
  const first = generateStrengthPlan(config, ids());
  assert.deepEqual(first, generateStrengthPlan({ ...config, catalog: [...catalog].reverse() }, ids()));
  assert.ok(first.draft.days.length === 2);
  assert.equal(first.scheduling, 'NO_AVAILABILITY');
  assert.ok(first.missingMovements.some(item => item.movement === 'pull'));
  for (const day of first.draft.days) for (const exercise of day.exercises) {
    assert.ok(catalog.some(item => item.exerciseId === exercise.exerciseId));
    assert.equal(exercise.equipment, 'Bodyweight');
    assert.equal(exercise.sets[0].loadKg, undefined);
  }
  assert.ok(first.draft.days[0].exercises.some(item => item.priority === 'Accessory' && item.sets[0].minimum === 12));
  const saved = parseProgramChange({ programId: id(5), operationId: id(6), baseRevision: 0, draft: {
    ...first.draft, generation: { ...first.draft.generation, edited: true },
  } });
  assert.deepEqual(saved.draft.generation, { version: 'strength-plan-2', generatedAt: cutoff,
    goals: ['Build strength', 'Muscular endurance'], split: 'Full body', edited: true });
  const noGearPushPull = generateStrengthPlan({ ...config, split: 'Push / Pull / Legs' }, ids());
  assert.equal(noGearPushPull.draft, null);
  assert.ok(noGearPushPull.missingMovements.some(item => item.day === 'Pull'));
});

test('load suggestions require separate comparable sessions on the same barbell setup', () => {
  const enriched = { ...config, primaryGoal: 'Build strength', experience: 'Some experience', equipment: ['Barbell', 'Rack'], gymId };
  const exercise = generateStrengthPlan(enriched, ids()).draft.days[0].exercises.find(item => item.equipment === 'Barbell');
  const make = (date, loadKg, gym = gymId, options = {}) => ({
    id: id(Number(date.slice(-2))), timeZone: 'UTC', status: 'completed', gymFinish: 'unlinked',
    startedAt: date + 'T08:00:00.000Z', finishedAt: date + 'T09:00:00.000Z',
    gymWorkout: { gym: { id: gym, name: 'Gym' }, day: { id: id(1), name: 'Upper', exercises: [exercise] } },
    gymSets: [{ exerciseId: exercise.id, groupId: exercise.sets[0].id, number: 1, value: 8, loadKg, ...options }],
  });
  const prior = make('2026-12-22', 35);
  const more = make('2026-12-26', 40);
  const other = make('2026-12-27', 80, otherGym);
  const late = make('2026-12-29', 100);
  const unverified = { ...make('2026-12-25', 75), gymFinish: undefined };
  assert.deepEqual(generateStrengthPlan({ ...enriched, workouts: [prior, other, late, unverified] }, ids()).weightSources, []);
  const valid = generateStrengthPlan({ ...enriched, workouts: [prior, other, more, late, unverified] }, ids());
  assert.deepEqual(valid.weightSources, [{ exercise: exercise.name, kg: 35, dates: ['2026-12-26', '2026-12-22'] }]);
  assert.equal(valid.draft.days[0].exercises.find(entry => entry.exerciseId === exercise.exerciseId).sets[0].loadKg, 35);
  const guard = { ...config.recovery, observations: [{ day: today, knownAt: cutoff, measuredAt: cutoff, selfReport: 'VERY_FATIGUED' }] };
  const cautious = generateStrengthPlan({ ...enriched, workouts: [prior, more], recovery: guard }, ids());
  assert.equal(cautious.readiness.state, 'CAUTION');
  assert.equal(cautious.draft.days[0].exercises[0].sets[0].count, 1);
  assert.deepEqual(cautious.weightSources, []);
});

test('shared recovery and schedule guards limit a loaded week and keep lower strength off the demanding run day', () => {
  const fixed = [
    { id: 'past-a', date: '2026-12-25', demanding: true, actual: true, run: true, dose: { totalS: 3600 } },
    { id: 'past-b', date: '2026-12-27', demanding: true, actual: true, run: true, dose: { totalS: 3700 } },
    { id: 'planned-run', date: '2026-12-29', demanding: true, run: true, long: true, dose: { totalS: 4000 } },
  ];
  const guarded = generateStrengthPlan({ ...config, fixed, availability: [{ weekday: 2 }, { weekday: 4 }] }, ids());
  assert.equal(guarded.reducedForRecentLoad, true);
  assert.notEqual(guarded.firstDayHint, '2026-12-29');
  assert.ok(guarded.firstDayHint);
  assert.ok(guarded.draft.days.every(day => day.exercises.every(item => item.sets[0].count === 1)));
  const blocked = generateStrengthPlan({ ...config, recovery: { ...config.recovery, activeRestrictions: ['manual hold'] } }, ids());
  assert.equal(blocked.draft, null);
  assert.equal(blocked.readiness.state, 'STOP_REVIEW');
});

test('the engine chooses only compatible gym stations and handles multi-piece requirements', () => {
  const generate = equipment => generateStrengthPlan({ ...config, equipment }, ids()).draft.days.flatMap(day => day.exercises);
  const idsIn = equipment => generate(equipment).map(exercise => exercise.exerciseId);
  const sled = idsIn(['Leg Press']);
  assert.ok(sled.includes('talktofit:machine-leg-press'));
  assert.ok(!sled.includes('talktofit:machine-horizontal-leg-press'));
  const horizontal = idsIn(['Horizontal Leg Press']);
  assert.ok(horizontal.includes('talktofit:machine-horizontal-leg-press'));
  assert.ok(!horizontal.includes('talktofit:machine-leg-press'));
  assert.ok(!idsIn(['Machine', 'Cable']).includes('talktofit:machine-leg-press'));
  assert.ok(!idsIn(['Dumbbell']).includes('talktofit:dumbbell-bench-press'));
  assert.ok(idsIn(['Dumbbell', 'Flat Bench']).includes('talktofit:dumbbell-bench-press'));
});
