import { programMeasurement, type ProgramMeasurement } from '../../../packages/user-sync/src/strengthProgram';
import { exerciseHungarianName, exerciseMuscleHashtags, muscleHashtagLabels } from './hungarianExerciseTags';

export type Exercise = {
  id: string;
  name: string;
  hungarianName?: string;
  aliases: string[];
  primaryMuscles: string[];
  secondaryMuscles: string[];
  type: string;
  equipment: string;
  difficulty?: string;
  instructions?: string[];
  requiredEquipment?: string[];
  measurement?: ProgramMeasurement;
  legacyIds?: string[];
  muscleShares?: number[];
};

export function exerciseMeasurement(exercise: Exercise): ProgramMeasurement {
  const stored = exercise.measurement;
  if (programMeasurement(stored)) return stored;
  if (exercise.type === 'Mobility') return 'Duration';
  return ['Barbell', 'Dumbbell', 'Kettlebell', 'Cable', 'Machine', 'EZ Curl Bar'].includes(exercise.equipment) ? 'Weight + reps' : 'Reps';
}

export type ExerciseCatalog = {
  metadata: { version: string; source: string; license: string; data: string };
  exercises: Exercise[];
};

export function catalogExercise(catalog: ExerciseCatalog | null, id: string) {
  return catalog?.exercises.find(exercise => exercise.id === id || exercise.legacyIds?.includes(id));
}

export function talkToFitSlug(exerciseId: string) {
  return /^talktofit:([a-z0-9-]+)$/.exec(exerciseId)?.[1];
}

const muscleNames: Record<string, string> = {
  abdominals: 'Core', obliques: 'Core', 'hip flexors': 'Hips', tibialis: 'Lower leg', lats: 'Back', traps: 'Back', 'lower back': 'Back', 'middle back': 'Back',
};

export function muscleGroup(name: string) {
  return muscleNames[name] ?? name[0].toUpperCase() + name.slice(1);
}

export function normalizeExerciseSearch(value: string) {
  return value.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

export function indexExercises(exercises: readonly Exercise[]) {
  return exercises.map(exercise => {
    const names = [exercise.name, exerciseHungarianName(exercise), ...exercise.aliases].map(normalizeExerciseSearch);
    const tags = new Set(exerciseMuscleHashtags(exercise).map(normalizeExerciseSearch));
    return {
      exercise, names, tags, search: [...names, ...tags],
      muscles: [...new Set([...exercise.primaryMuscles, ...exercise.secondaryMuscles].map(muscleGroup))],
    };
  });
}

const muscleQueries = new Map([...muscleHashtagLabels].map(label => [normalizeExerciseSearch(label), normalizeExerciseSearch(label)]));
muscleQueries.set('felso mell', 'felsomell');
muscleQueries.set('also mell', 'alsomell');
muscleQueries.set('hatso vall', 'hatso delta');

export function searchExercises(
  index: ReturnType<typeof indexExercises>,
  filters: { query: string; muscle: string; equipment: string; type: string },
): Exercise[] {
  const hashtags: string[] = [];
  const query = normalizeExerciseSearch(filters.query.replace(/(?:^|\s)#([\p{L}\p{M}\p{N}_-]+)/gu, (_, value: string) => {
    hashtags.push(normalizeExerciseSearch(value));
    return ' ';
  }));
  const exactMuscle = muscleQueries.get(query);
  const terms = exactMuscle ? [] : query.split(' ').filter(Boolean);
  const matched = index.filter(({ exercise, names, tags, search, muscles }) =>
    (!filters.muscle || muscles.includes(filters.muscle)) &&
    (!filters.equipment || exercise.equipment === filters.equipment || !!exercise.requiredEquipment?.includes(filters.equipment)) &&
    (!filters.type || exercise.type === filters.type) &&
    (!exactMuscle || tags.has(exactMuscle)) &&
    hashtags.every(tag => {
      const muscle = muscleQueries.get(tag);
      return muscle ? tags.has(muscle) : [...names, ...tags].some(value => value.startsWith(tag));
    }) &&
    terms.every(term => search.some(value => value.includes(term))),
  );
  if (query && !exactMuscle) {
    const rank = ({ names }: (typeof index)[number]) => names.includes(query) ? 0 : names.some(name => name.startsWith(query)) ? 1 : 2;
    matched.sort((first, second) => rank(first) - rank(second));
  }
  return matched.map(({ exercise }) => exercise);
}
