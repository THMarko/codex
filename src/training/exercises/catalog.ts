import { programMeasurement, type ProgramMeasurement } from '../../../packages/user-sync/src/strengthProgram';

export type Exercise = {
  id: string;
  name: string;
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
  return exercises.map(exercise => ({
    exercise,
    search: [exercise.name, ...exercise.aliases].map(normalizeExerciseSearch),
    muscles: [...new Set([...exercise.primaryMuscles, ...exercise.secondaryMuscles].map(muscleGroup))],
  }));
}

export function searchExercises(
  index: ReturnType<typeof indexExercises>,
  filters: { query: string; muscle: string; equipment: string; type: string },
): Exercise[] {
  const terms = normalizeExerciseSearch(filters.query).split(' ').filter(Boolean);
  return index.filter(({ exercise, search, muscles }) =>
    (!filters.muscle || muscles.includes(filters.muscle)) &&
    (!filters.equipment || exercise.equipment === filters.equipment || !!exercise.requiredEquipment?.includes(filters.equipment)) &&
    (!filters.type || exercise.type === filters.type) &&
    terms.every(term => search.some(value => value.includes(term))),
  ).map(({ exercise }) => exercise);
}
