import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({ configFile: false, appType: 'custom', optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, ws: false, hmr: false, watch: null } });
after(() => vite.close());

const { indexExercises, searchExercises, normalizeExerciseSearch } =
  await vite.ssrLoadModule('/src/training/exercises/catalog.ts');
const { exerciseHungarianName, exerciseMuscleHashtags, hashtag } =
  await vite.ssrLoadModule('/src/training/exercises/hungarianExerciseTags.ts');
const { anteriorRegions, posteriorRegions, exerciseMuscleRoles, muscleLabel } =
  await vite.ssrLoadModule('/src/training/exercises/muscleMap.ts');
const { parseCustomExercise, parseGymProfile, availableAtGym } =
  await vite.ssrLoadModule('/src/training/exercises/strengthWorkspace.ts');
const { isDataKey } = await vite.ssrLoadModule('/packages/user-sync/src/contract.ts');
const catalog = JSON.parse(await readFile(new URL('../src/training/exercises/exercise-catalog.json', import.meta.url), 'utf8'));
const index = indexExercises(catalog.exercises);
const filters = { query: '', muscle: '', equipment: '', type: '' };

test('the offline exercise catalog ships distinct licensed text records', () => {
  assert.equal(catalog.metadata.license, 'Unlicense');
  assert.equal(catalog.metadata.version, 'v1.1.0');
  assert.equal(catalog.exercises.length, 882);
  assert.equal(new Set(catalog.exercises.map(exercise => exercise.id)).size, catalog.exercises.length);
  assert.equal(new Set(catalog.exercises.map(exercise => normalizeExerciseSearch(exercise.name))).size, catalog.exercises.length);
  for (const exercise of catalog.exercises) {
    assert.ok(exercise.primaryMuscles.length && exercise.instructions.length, exercise.id);
    assert.equal(Object.hasOwn(exercise, 'images'), false);
  }
});

test('exercise search matches punctuation-tolerant aliases and combines filters', () => {
  assert.ok(searchExercises(index, { ...filters, query: 'púsh-up', equipment: 'Bodyweight' })
    .some(exercise => exercise.id === 'free-exercise-db:Pushups'));
  const found = searchExercises(index, { query: 'press', muscle: 'Chest', equipment: 'Dumbbell', type: 'Strength' });
  assert.ok(found.length > 0);
  assert.ok(found.every(exercise => exercise.equipment === 'Dumbbell' && exercise.type === 'Strength' &&
    [...exercise.primaryMuscles, ...exercise.secondaryMuscles].includes('chest')));
  assert.deepEqual(searchExercises(index, { ...filters, query: 'nonexistent-exercise-123' }), []);
});

test('every built-in exercise has an authored Hungarian name and a searchable primary muscle hashtag', async () => {
  const complete = JSON.parse(await readFile(new URL('../src/training/exercises/exercise-names.hu.json', import.meta.url), 'utf8'));
  assert.deepEqual(new Set(Object.keys(complete)), new Set(catalog.exercises.map(exercise => exercise.id.split(':')[1])));
  for (const exercise of catalog.exercises) {
    const name = exerciseHungarianName(exercise);
    const tags = exerciseMuscleHashtags(exercise);
    assert.ok(name === complete[exercise.id.split(':')[1]] && name.length > 2, exercise.id);
    assert.match(hashtag(name), /^#[\p{L}\p{N}_]+$/u, exercise.id);
    assert.ok(tags.length > 0, exercise.id);
  }
});

test('Hungarian search accepts accents, hashtags and combined names and primary muscle groups', () => {
  const find = query => searchExercises(index, { ...filters, query }).map(item => item.id.split(':')[1]);
  assert.equal(find('fekvotamasz')[0], 'Pushups');
  assert.ok(find('#fekvőtámasz').includes('Pushups'));
  assert.deepEqual(find('vádli'), find('#vadli'));
  assert.ok(find('#vadli').includes('Standing_Calf_Raises'));
  assert.ok(find('#comb #láb').includes('Barbell_Full_Squat'));
  assert.ok(!find('#tricepsz').includes('Pushups'));
  assert.ok(find('#tricepsz').includes('Triceps_Pushdown'));
  assert.ok(find('fekvenyomas #felsomell').includes('Incline_Dumbbell_Press'));
  assert.ok(find('felső mell').includes('Low_Cable_Crossover'));
  assert.ok(!find('#felsomell').includes('Cable_Crossover'));
  assert.ok(find('#alsómell').includes('Cable_Crossover'));
  assert.ok(find('#hatso_vall').includes('Cable_Rear_Delt_Fly'));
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
