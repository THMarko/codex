import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({ configFile: false, appType: 'custom', optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, ws: false, hmr: false, watch: null } });
after(() => vite.close());

const { catalogExercise, indexExercises, searchExercises } =
  await vite.ssrLoadModule('/src/training/exercises/catalog.ts');
const { exerciseHungarianName, exerciseMuscleHashtags, hashtag } =
  await vite.ssrLoadModule('/src/training/exercises/hungarianExerciseTags.ts');
const { anteriorRegions, posteriorRegions, exerciseMuscleRoles, muscleLabel } =
  await vite.ssrLoadModule('/src/training/exercises/muscleMap.ts');
const { parseCustomExercise, parseGymProfile, availableAtGym } =
  await vite.ssrLoadModule('/src/training/exercises/strengthWorkspace.ts');
const { gymEquipment, canPerformExercise, findGymEquipment } = await vite.ssrLoadModule('/packages/user-sync/src/gymProfile.ts');
const { isDataKey } = await vite.ssrLoadModule('/packages/user-sync/src/contract.ts');
const catalog = JSON.parse(await readFile(new URL('../src/training/exercises/exercise-catalog.json', import.meta.url), 'utf8'));
const index = indexExercises(catalog.exercises);
const filters = { query: '', muscle: '', equipment: '', type: '' };

test('the offline catalog ships the pinned TalktoFit animations and known equipment types', () => {
  assert.equal(catalog.metadata.license, 'MIT');
  assert.equal(catalog.metadata.version, 'v2.2.4');
  assert.equal(catalog.exercises.length, 682);
  assert.equal(new Set(catalog.exercises.map(exercise => exercise.id)).size, catalog.exercises.length);
  for (const exercise of catalog.exercises) {
    assert.match(exercise.id, /^talktofit:[a-z0-9-]+$/);
    assert.ok(exercise.primaryMuscles.length > 0, exercise.id);
    assert.ok(exercise.requiredEquipment.every(type => gymEquipment.includes(type) || type === 'Equipment unspecified'), exercise.id);
  }
  assert.equal(catalogExercise(catalog, 'free-exercise-db:Pushups').id, 'talktofit:push-up');
});

test('exercise search matches punctuation-tolerant aliases and combines filters', () => {
  assert.ok(searchExercises(index, { ...filters, query: 'púsh-up', equipment: 'Bodyweight' })
    .some(exercise => exercise.id === 'talktofit:push-up'));
  const found = searchExercises(index, { query: 'press', muscle: 'Chest', equipment: 'Dumbbell', type: 'Strength' });
  assert.ok(found.length > 0);
  assert.ok(found.every(exercise => exercise.equipment === 'Dumbbell' && exercise.type === 'Strength' &&
    [...exercise.primaryMuscles, ...exercise.secondaryMuscles].includes('chest')));
  assert.deepEqual(searchExercises(index, { ...filters, query: 'nonexistent-exercise-123' }), []);
});

test('every built-in exercise has an authored Hungarian name and a searchable primary muscle hashtag', async () => {
  const complete = JSON.parse(await readFile(new URL('../src/training/exercises/exercise-names.hu.json', import.meta.url), 'utf8'));
  assert.deepEqual(new Set(Object.keys(complete)), new Set(catalog.exercises.map(exercise => exercise.id)));
  for (const exercise of catalog.exercises) {
    const name = exerciseHungarianName(exercise);
    const tags = exerciseMuscleHashtags(exercise);
    assert.ok(name === complete[exercise.id] && name.length > 2, exercise.id);
    assert.match(hashtag(name), /^#[\p{L}\p{N}_]+$/u, exercise.id);
    assert.ok(tags.length > 0, exercise.id);
  }
});

test('Hungarian search accepts accents, hashtags and combined names and primary muscle groups', () => {
  const find = query => searchExercises(index, { ...filters, query }).map(item => item.id.split(':')[1]);
  assert.equal(find('fekvotamasz')[0], 'push-up');
  assert.ok(find('#fekvőtámasz').includes('push-up'));
  assert.deepEqual(find('vádli'), find('#vadli'));
  assert.ok(find('#vadli').includes('standing-calf-raise-machine'));
  assert.ok(find('#comb #láb').includes('barbell-squat'));
  assert.ok(find('#tricepsz').includes('cable-rope-pushdown'));
  assert.ok(find('fekvenyomas #felsomell').includes('dumbbell-incline-bench-press'));
  assert.ok(find('felső mell').includes('cable-low-to-high-fly'));
  assert.ok(!find('#felsomell').includes('cable-high-to-low-fly'));
  assert.ok(find('#alsómell').includes('cable-high-to-low-fly'));
  assert.ok(find('#hatso_vall').includes('cable-crossover-rear-delt-fly'));
  assert.equal(hashtag('Ferdepados fekvenyomás'), '#ferdepados_fekvenyomás');
});

test('the front and back body maps cover every muscle tag in the catalog', () => {
  const regions = new Set([...anteriorRegions, ...posteriorRegions].map(([muscle]) => muscle));
  for (const exercise of catalog.exercises) {
    const roles = exerciseMuscleRoles(exercise.primaryMuscles, exercise.secondaryMuscles);
    assert.ok(roles.size > 0, exercise.id);
    for (const [muscle, role] of roles) {
      assert.ok(regions.has(muscle), `${exercise.id} has no region for ${muscle}`);
      assert.ok(muscleLabel(muscle).length > 0);
      assert.equal(role, exercise.primaryMuscles.includes(muscle) ? 'primary' : 'secondary');
    }
  }
  assert.ok(anteriorRegions.some(([muscle]) => muscle === 'quadriceps'));
  assert.ok(posteriorRegions.some(([muscle]) => muscle === 'hamstrings'));
  assert.ok(posteriorRegions.some(([muscle]) => muscle === 'calves'));
});

test('the muscle map shows a duplicated tag once, in the primary role', () => {
  assert.deepEqual([...exerciseMuscleRoles(['lats', 'lats'], ['biceps', 'lats', 'biceps'])],
    [['lats', 'primary'], ['biceps', 'secondary']]);
  assert.deepEqual([...exerciseMuscleRoles([], [])], []);
});

test('custom exercise identity and gym equipment stay separate, including unknown equipment', () => {
  const id = 'a70d5fe8-c6cb-4696-af68-48c2da15efb9';
  const custom = parseCustomExercise(id, { name: 'Pushups', primary: 'chest', secondary: ['triceps', 'chest'],
    equipment: 'Dumbbell', type: 'Strength', measurement: 'Weight + reps' });
  assert.equal(custom.id, `custom:${id}`);
  assert.equal(exerciseHungarianName(custom), 'Pushups');
  const renamed = parseCustomExercise(id, { name: 'My push-up', hungarianName: 'Saját fekvőtámasz', primary: 'chest',
    equipment: 'Bodyweight', type: 'Strength', measurement: 'Reps' });
  assert.deepEqual(searchExercises(indexExercises([renamed]), { ...filters, query: 'sajat fekvotamasz #mell' }), [renamed]);
  assert.deepEqual(custom.secondaryMuscles, ['triceps']);
  const gym = parseGymProfile(id, { name: 'Home', complete: false,
    equipment: [{ type: 'Dumbbell', label: 'Adjustable pair', minKg: '2', maxKg: '28', stepKg: '1.25' }] });
  assert.equal(gym.complete, false);
  assert.equal(gym.equipment[0].stepKg, 1.25);
  assert.ok(availableAtGym(custom, gym));
  assert.ok(availableAtGym({ ...custom, equipment: 'Bodyweight' }, gym));
  assert.ok(!availableAtGym({ ...custom, equipment: 'Machine' }, gym));
  assert.ok(!availableAtGym({ ...custom, equipment: 'Equipment unspecified' }, gym));
  assert.throws(() => parseGymProfile(id, { name: 'Home', equipment: [{ type: 'Dumbbell', minKg: 20, maxKg: 2 }] }));
  for (const key of [`forth.custom-exercise.${id}`, `forth.gym-profile.${id}`, 'forth.gym-settings']) assert.ok(isDataKey(key));
  assert.ok(!isDataKey('forth.custom-exercise.unscoped'));
  assert.ok(!isDataKey('forth.gym-profile.'));
});

test('machines match by their movement station and compound exercises require all gear', () => {
  const id = 'a70d5fe8-c6cb-4696-af68-48c2da15efb9';
  const gym = (...equipment) => parseGymProfile(id, { name: 'Gym', equipment });
  const item = type => ({ type });
  const find = id => catalogExercise(catalog, 'talktofit:' + id);
  const sled = find('machine-leg-press');
  const horizontal = find('machine-horizontal-leg-press');
  const extension = find('machine-leg-extension');
  const lat = find('lat-pulldown');
  const chest = find('dumbbell-bench-press');
  assert.ok(availableAtGym(sled, gym(item('Leg Press'))));
  assert.ok(!availableAtGym(horizontal, gym(item('Leg Press'))));
  assert.ok(!availableAtGym(horizontal, gym(item('Cable'))));
  assert.ok(availableAtGym(horizontal, gym(item('Horizontal Leg Press'))));
  assert.ok(!availableAtGym(extension, gym(item('Leg Press'), item('Machine'))));
  assert.ok(availableAtGym(extension, gym({ type: 'Machine', label: 'Lábnyújtó' })));
  assert.ok(!availableAtGym(lat, gym(item('Cable'))));
  assert.ok(availableAtGym(lat, gym(item('Lat Pulldown'))));
  assert.ok(!availableAtGym(chest, gym(item('Dumbbell'))));
  assert.ok(availableAtGym(chest, gym(item('Dumbbell'), item('Adjustable Bench'))));
  assert.ok(!canPerformExercise(find('machine-assisted-pull-up'), new Set(['Cable', 'Pull-up Bar'])));
  assert.ok(canPerformExercise(find('machine-assisted-pull-up'), new Set(['Assisted Pull-up Machine'])));
  assert.equal(find('machine-assisted-pull-up').measurement, 'Assistance + reps');
});

test('the gym equipment picker searches catalog entries by name and Hungarian aliases', () => {
  const ids = query => findGymEquipment(query).map(choice => choice.type);
  assert.deepEqual(ids('45 fokos lábtoló'), ['Leg Press']);
  assert.deepEqual(ids('vízszintes labtolo'), ['Horizontal Leg Press']);
  assert.deepEqual(ids('kézi súlyzó'), ['Dumbbell']);
  assert.ok(ids('leg press').includes('Leg Press') && ids('leg press').includes('Horizontal Leg Press'));
  assert.ok(!ids('').includes('Machine'));
  assert.deepEqual(ids('nonexistent machine'), []);
});
