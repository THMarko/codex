import type { PlannedExercise, PlannedSets, ProgramDay, ProgramMeasurement } from './strengthProgram';

export type GymSet = {
  exerciseId: string;
  groupId: string;
  number: number;
  value: number;
  loadKg?: number;
  recordedAt: string;
};
export type GymSetTarget = { exercise: PlannedExercise; group: PlannedSets; number: number };

export function gymSetKey(set: Pick<GymSet, 'exerciseId' | 'groupId' | 'number'>) {
  return `${set.exerciseId}/${set.groupId}/${set.number}`;
}

export function nextGymSet(day: ProgramDay, actual: readonly GymSet[]): GymSetTarget | null {
  const completed = new Set(actual.map(gymSetKey));
  for (const exercise of day.exercises) {
    for (const group of exercise.sets) {
      for (let number = 1; number <= group.count; number++) {
        if (!completed.has(gymSetKey({ exerciseId: exercise.id, groupId: group.id, number }))) return { exercise, group, number };
      }
    }
  }
  return null;
}

export function gymSetMetric(measurement: ProgramMeasurement) {
  if (measurement === 'Duration') return { label: 'Duration (sec)', unit: 'sec', max: 3600 };
  if (measurement === 'Distance') return { label: 'Distance (m)', unit: 'm', max: 100_000 };
  return { label: 'Reps', unit: 'reps', max: 500 };
}

export function gymSetLoad(measurement: ProgramMeasurement) {
  return measurement === 'Weight + reps' ? 'Weight (kg)' : measurement === 'Assistance + reps' ? 'Assistance (kg)' : null;
}

export function gymSet(day: ProgramDay, value: unknown, startedAt: string): GymSet | null {
  if (!value || typeof value !== 'object') return null;
  const item = value as GymSet;
  const exercise = day.exercises.find(entry => entry.id === item.exerciseId);
  const group = exercise?.sets.find(entry => entry.id === item.groupId);
  const time = Date.parse(item.recordedAt);
  if (!exercise || !group || !Number.isInteger(item.number) || item.number < 1 || item.number > group.count ||
    !Number.isInteger(item.value) || item.value < 1 || item.value > gymSetMetric(exercise.measurement).max ||
    typeof item.recordedAt !== 'string' || !Number.isFinite(time) || new Date(time).toISOString() !== item.recordedAt ||
    item.recordedAt < startedAt ||
    (item.loadKg !== undefined && (!gymSetLoad(exercise.measurement) || typeof item.loadKg !== 'number'
      || !Number.isFinite(item.loadKg) || item.loadKg < 0 || item.loadKg > 2000))) return null;
  return { exerciseId: item.exerciseId, groupId: item.groupId, number: item.number, value: item.value,
    ...(item.loadKg === undefined ? {} : { loadKg: item.loadKg }), recordedAt: item.recordedAt };
}
