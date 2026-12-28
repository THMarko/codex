import { gymReplacement, gymSetKey, sameGymReplacement, type GymReplacement, type GymSlot } from './gymAdjustment';
export { gymSetKey } from './gymAdjustment';
import type { PlannedExercise, PlannedSets, ProgramDay, ProgramMeasurement } from './strengthProgram';

export type GymSet = {
  exerciseId: string;
  groupId: string;
  number: number;
  value: number;
  loadKg?: number;
  recordedAt: string;
  extra?: true;
  replacement?: GymReplacement;
};
export type GymSetTarget = { exercise: PlannedExercise; group: PlannedSets; number: number; extra?: true; replacement?: GymReplacement };
export type GymExerciseCompletion = { exerciseId: string; completed: boolean };
export const maxGymSets = 8640;
const maxExtraSetsPerGroup = 30;

export function updateGymSets(current: readonly GymSet[], actual: GymSet, correct = false): GymSet[] | null {
  const key = gymSetKey(actual);
  const previous = current.find(set => gymSetKey(set) === key);
  if (!correct) return previous ? null : [...current, actual];
  if (!previous || previous.recordedAt !== actual.recordedAt || !!previous.extra !== !!actual.extra
    || !sameGymReplacement(previous.replacement, actual.replacement)) return null;
  return current.map(set => gymSetKey(set) === key ? actual : set);
}

export function previousGymSet(actual: readonly GymSet[], exerciseId: string, replacement?: GymReplacement) {
  for (let index = actual.length - 1; index >= 0; index--) {
    if (actual[index].exerciseId === exerciseId && sameGymReplacement(actual[index].replacement, replacement)) return actual[index];
  }
  return undefined;
}

export function nextGymSet(day: ProgramDay, actual: readonly GymSet[], skipped: readonly GymSlot[] = []): GymSetTarget | null {
  const completed = new Set([...actual.filter(set => !set.extra), ...skipped].map(gymSetKey));
  for (const exercise of day.exercises) {
    for (const group of exercise.sets) {
      for (let number = 1; number <= group.count; number++) {
        if (!completed.has(gymSetKey({ exerciseId: exercise.id, groupId: group.id, number }))) return { exercise, group, number };
      }
    }
  }
  return null;
}

export function completedGymExercises(day: ProgramDay, current: readonly string[], change?: GymExerciseCompletion) {
  const completed = new Set(current);
  if (change?.completed) completed.add(change.exerciseId);
  else if (change) completed.delete(change.exerciseId);
  return day.exercises.filter(exercise => completed.has(exercise.id)).map(exercise => exercise.id);
}

export function extraGymSetTargets(day: ProgramDay, actual: readonly GymSet[]): GymSetTarget[] {
  const exercises = day.exercises.flatMap(exercise => exercise.sets.map(group => ({ exercise, group })));
  const planned = exercises.reduce((count, { group }) => count + group.count, 0);
  const extras = actual.filter(set => set.extra);
  if (planned + extras.length >= maxGymSets) return [];
  return exercises.flatMap(({ exercise, group }) => {
    const last = extras.reduce((number, set) => set.exerciseId === exercise.id && set.groupId === group.id
      ? Math.max(number, set.number) : number, group.count);
    return last < group.count + maxExtraSetsPerGroup ? [{ exercise, group, number: last + 1, extra: true as const }] : [];
  });
}

export function gymSetMetric(measurement: ProgramMeasurement) {
  if (measurement === 'Duration') return { label: 'Duration (sec)', unit: 'sec', max: 3600 };
  if (measurement === 'Distance') return { label: 'Distance (m)', unit: 'm', max: 100_000 };
  return { label: 'Reps', unit: 'reps', max: 500 };
}

export function gymSetLoad(measurement: ProgramMeasurement) {
  if (measurement === 'Weight + reps') return 'Weight (kg)';
  if (measurement === 'Assistance + reps') return 'Assistance (kg)';
  return measurement === 'Reps' ? 'Added weight (kg)' : null;
}

export function gymSet(day: ProgramDay, value: unknown, startedAt: string): GymSet | null {
  if (!value || typeof value !== 'object') return null;
  const item = value as GymSet;
  const exercise = day.exercises.find(entry => entry.id === item.exerciseId);
  const group = exercise?.sets.find(entry => entry.id === item.groupId);
  const replacement = gymReplacement(item.replacement);
  const measurement = replacement?.measurement ?? exercise?.measurement;
  const time = typeof item.recordedAt === 'string' ? Date.parse(item.recordedAt) : NaN;
  if (!exercise || !group || !measurement || (item.replacement !== undefined && (!replacement || replacement.exerciseId === exercise.exerciseId)) || !Number.isInteger(item.number) ||
    (item.extra === true ? item.number <= group.count || item.number > group.count + maxExtraSetsPerGroup
      : item.extra !== undefined || item.number < 1 || item.number > group.count) ||
    !Number.isInteger(item.value) || item.value < 1 || item.value > gymSetMetric(measurement).max ||
    typeof item.recordedAt !== 'string' || !Number.isFinite(time) || new Date(time).toISOString() !== item.recordedAt ||
    item.recordedAt < startedAt ||
    (item.loadKg !== undefined && (!gymSetLoad(measurement) || typeof item.loadKg !== 'number'
      || !Number.isFinite(item.loadKg) || item.loadKg < 0 || item.loadKg > 2000))) return null;
  return { exerciseId: item.exerciseId, groupId: item.groupId, number: item.number, value: item.value,
    ...(item.loadKg === undefined ? {} : { loadKg: item.loadKg }), recordedAt: item.recordedAt,
    ...(item.extra ? { extra: true } : {}), ...(replacement ? { replacement } : {}) };
}
