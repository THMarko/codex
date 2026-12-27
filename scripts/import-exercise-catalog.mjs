import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';

const version = 'v1.1.0';
const source = `https://raw.githubusercontent.com/yuhonas/free-exercise-db/${version}/dist/exercises.json`;
const expectedHash = '11a126919fd0778c7fc9b696ecee9f003876bd854f830d9def5fe02727884755';
const destination = new URL('../src/training/exercises/exercise-catalog.json', import.meta.url);
const equipmentNames = {
  'body only': 'Bodyweight', machine: 'Machine', other: 'Equipment unspecified',
  'foam roll': 'Foam Roller', kettlebells: 'Kettlebell', dumbbell: 'Dumbbell', cable: 'Cable',
  barbell: 'Barbell', bands: 'Resistance Band', 'medicine ball': 'Medicine Ball',
  'exercise ball': 'Exercise Ball', 'e-z curl bar': 'EZ Curl Bar',
};
const movementTypes = { stretching: 'Mobility', plyometrics: 'Functional', cardio: 'Cardio',
  strength: 'Strength', strongman: 'Strength', powerlifting: 'Strength', 'olympic weightlifting': 'Strength' };
const aliases = {
  Pushups: ['Push-up', 'Press-up'], Pullups: ['Pull-up'], Bodyweight_Squat: ['Air Squat'],
  Barbell_Deadlift: ['Conventional Deadlift'], 'Barbell_Bench_Press_-_Medium_Grip': ['Flat Bench Press'],
  Romanian_Deadlift: ['RDL'], Standing_Military_Press: ['Overhead Press', 'OHP'],
};

const response = await fetch(source, { signal: AbortSignal.timeout(25_000) });
if (!response.ok) throw new Error(`Exercise download failed (${response.status}).`);
const body = Buffer.from(await response.arrayBuffer());
const digest = createHash('sha256').update(body).digest('hex');
if (digest !== expectedHash) throw new Error('Exercise data differs from the reviewed release.');

const ids = new Set();
const names = new Set();
const exercises = [];
const omitted = [];
for (const item of JSON.parse(body.toString('utf8'))) {
  const name = item.name.trim();
  const normalizedName = name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  if (!item.id || !normalizedName || ids.has(item.id) || names.has(normalizedName)) {
    throw new Error(`Missing or duplicate exercise identity: ${item.id}`);
  }
  ids.add(item.id);
  names.add(normalizedName);
  const instructions = item.instructions.map(step => step.trim()).filter(Boolean);
  if (!instructions.length) {
    omitted.push(item.id);
    continue;
  }
  const equipment = equipmentNames[item.equipment];
  const type = movementTypes[item.category];
  if (!equipment || !type || !item.primaryMuscles.length) throw new Error(`Incomplete catalog record: ${item.id}`);
  exercises.push({
    id: `free-exercise-db:${item.id}`,
    name,
    aliases: aliases[item.id] ?? [],
    primaryMuscles: item.primaryMuscles,
    secondaryMuscles: item.secondaryMuscles,
    type,
    equipment,
    difficulty: item.level,
    effort: item.force,
    instructions,
  });
}
exercises.sort((first, second) => first.name.localeCompare(second.name, 'en'));
const metadata = { version, source, license: 'Unlicense', sha256: digest, omitted };
await writeFile(destination, `${JSON.stringify({ metadata, exercises })}\n`);
process.stdout.write(`Imported ${exercises.length} exercises. Omitted ${omitted.length} entries without instructions.\n`);
