import { gymReplacement, gymSetKey, gymSlot, sameGymReplacement, type GymReplacement, type GymSlot } from './gymAdjustment';
export { gymSetKey } from './gymAdjustment';
import { programSetTypes, type PlannedExercise, type PlannedSets, type ProgramDay, type ProgramMeasurement } from './strengthProgram';

export const gymRecordedSetTypes = [...programSetTypes, 'Failure'] as const;
export type GymRecordedSetType = typeof gymRecordedSetTypes[number];
export type GymSetPart = { value: number; loadKg?: number; pauseSeconds?: number };
export const strengthRecommendationReasons = ['comparable-history', 'recent-set', 'check-in'] as const;
export type GymSetRecommendation = { value: number; loadKg?: number; capturedAt: string } & (
  { policy: 'program-target-v1' } |
  { policy: 'strength-assist-v1'; reason: typeof strengthRecommendationReasons[number] }
);

export type GymSet = {
  exerciseId: string;
  groupId: string;
  number: number;
  value: number;
  loadKg?: number;
  recordedAt: string;
  extra?: true;
  replacement?: GymReplacement;
  type?: GymRecordedSetType;
  parts?: GymSetPart[];
  supersetWith?: GymSlot;
  recommendation?: GymSetRecommendation;
};
export type GymSetTarget = { exercise: PlannedExercise; group: PlannedSets; number: number; extra?: true; replacement?: GymReplacement };
export type GymExerciseCompletion = { exerciseId: string; completed: boolean };
export const maxGymSets = 8640;
const maxExtraSetsPerGroup = 30;
export const maxGymSetParts = 8;

export function gymSetType(group: PlannedSets, set?: Pick<GymSet, 'type'>) {
  return set?.type ?? group.type;
}

export function gymTargetRecommendation(target: GymSetTarget, capturedAt: string): GymSetRecommendation | undefined {
  const { group, extra, replacement } = target;
  if (extra || replacement || group.minimum === undefined) return undefined;
  return { value: group.minimum, ...(group.loadKg === undefined ? {} : { loadKg: group.loadKg }),
    capturedAt, policy: 'program-target-v1' };
}

export function gymRestAfterSet(group: PlannedSets, actual: GymSet, smart = false) {
  const type = gymSetType(group, actual);
  if (type === 'Superset' && !actual.supersetWith) return 0;
  if (group.restSeconds !== undefined || !smart) return group.restSeconds ?? 0;
  if (type === 'Warm-up') return 45;
  if (type === 'Drop' || type === 'Rest-pause' || type === 'Failure') return 120;
  return actual.loadKg !== undefined && actual.value <= 6 ? 150 : 90;
}

export function gymLoggedVolume(set: GymSet, measurement: ProgramMeasurement) {
  if (measurement !== 'Weight + reps' && measurement !== 'Reps') return 0;
  return (set.loadKg ?? 0) * set.value + (set.parts ?? []).reduce((sum, part) => sum + (part.loadKg ?? 0) * part.value, 0);
}

export function gymSetLinksAreValid(sets: readonly GymSet[]) {
  const byKey = new Map(sets.map(set => [gymSetKey(set), set]));
  const linked = new Set<string>();
  return sets.every(set => {
    if (!set.supersetWith) return true;
    const key = gymSetKey(set.supersetWith);
    const partner = byKey.get(key);
    if (linked.has(key) || !partner || partner.supersetWith || partner.exerciseId === set.exerciseId) return false;
    linked.add(key);
    return true;
  });
}

export function updateGymSets(current: readonly GymSet[], actual: GymSet, correct = false): GymSet[] | null {
  const key = gymSetKey(actual);
  const previous = current.find(set => gymSetKey(set) === key);
  if (!correct) {
    const next = [...current, actual];
    return !previous && gymSetLinksAreValid(next) ? next : null;
  }
  if (!previous || previous.recordedAt !== actual.recordedAt || !!previous.extra !== !!actual.extra
    || !sameGymReplacement(previous.replacement, actual.replacement)
    || JSON.stringify(previous.recommendation) !== JSON.stringify(actual.recommendation)) return null;
  const next = current.map(set => gymSetKey(set) === key ? actual : set);
  return gymSetLinksAreValid(next) ? next : null;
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

function validGymValue(value: unknown, measurement: ProgramMeasurement): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= gymSetMetric(measurement).max;
}

function validGymLoad(value: unknown, measurement: ProgramMeasurement): value is number | undefined {
  return value === undefined || (!!gymSetLoad(measurement) && typeof value === 'number'
    && Number.isFinite(value) && value >= 0 && value <= 2000);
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
    !validGymValue(item.value, measurement) ||
    typeof item.recordedAt !== 'string' || !Number.isFinite(time) || new Date(time).toISOString() !== item.recordedAt ||
    item.recordedAt < startedAt ||
    !validGymLoad(item.loadKg, measurement)
    || (item.type !== undefined && !gymRecordedSetTypes.includes(item.type))) return null;
  const type = gymSetType(group, item);
  const parts: GymSetPart[] = [];
  if (item.parts !== undefined) {
    if ((type !== 'Drop' && type !== 'Rest-pause') || !Array.isArray(item.parts)
      || !item.parts.length || item.parts.length > maxGymSetParts) return null;
    for (const part of item.parts) {
      if (!part || !validGymValue(part.value, measurement) || !validGymLoad(part.loadKg, measurement)
        || (part.pauseSeconds !== undefined && (type !== 'Rest-pause' || !Number.isInteger(part.pauseSeconds)
          || part.pauseSeconds < 0 || part.pauseSeconds > 1800))) return null;
      parts.push({ value: part.value, ...(part.loadKg === undefined ? {} : { loadKg: part.loadKg }),
        ...(part.pauseSeconds === undefined ? {} : { pauseSeconds: part.pauseSeconds }) });
    }
  }
  const supersetWith = item.supersetWith === undefined ? undefined : gymSlot(item.supersetWith);
  if (supersetWith === null || (supersetWith && (type !== 'Superset' || supersetWith.exerciseId === exercise.id
    || supersetWith.number < 1 || !day.exercises.some(partner => partner.id === supersetWith.exerciseId
      && partner.sets.some(set => set.id === supersetWith.groupId && supersetWith.number <= set.count + maxExtraSetsPerGroup))))) return null;
  const recommendation = item.recommendation;
  let canonicalRecommendation: GymSetRecommendation | undefined;
  if (recommendation !== undefined) {
    const date = typeof recommendation?.capturedAt === 'string' ? Date.parse(recommendation.capturedAt) : NaN;
    if (!Number.isFinite(date) || new Date(date).toISOString() !== recommendation.capturedAt
      || recommendation.capturedAt < startedAt || recommendation.capturedAt > item.recordedAt) return null;
    if (recommendation.policy === 'strength-assist-v1') {
      const ceiling = group.maximum ?? group.minimum;
      if (item.extra || replacement || group.type !== 'Working' || ceiling === undefined
        || (measurement !== 'Reps' && measurement !== 'Weight + reps')
        || !validGymValue(recommendation.value, measurement) || recommendation.value > ceiling
        || recommendation.value < Math.max(1, group.minimum! - 2)
        || !validGymLoad(recommendation.loadKg, measurement)
        || (recommendation.loadKg !== undefined && (measurement !== 'Weight + reps' || exercise.equipment !== 'Barbell'
          || recommendation.loadKg <= 0 || (group.loadKg !== undefined && recommendation.loadKg > group.loadKg)))
        || !strengthRecommendationReasons.includes(recommendation.reason)) return null;
      canonicalRecommendation = { policy: recommendation.policy, reason: recommendation.reason,
        value: recommendation.value, ...(recommendation.loadKg === undefined ? {} : { loadKg: recommendation.loadKg }),
        capturedAt: recommendation.capturedAt };
    } else {
      canonicalRecommendation = gymTargetRecommendation({ exercise, group, number: item.number, extra: item.extra,
        replacement: replacement ?? undefined }, recommendation.capturedAt);
      if (!canonicalRecommendation || recommendation.policy !== canonicalRecommendation.policy || recommendation.value !== canonicalRecommendation.value
        || recommendation.loadKg !== canonicalRecommendation.loadKg) return null;
    }
  }
  return { exerciseId: item.exerciseId, groupId: item.groupId, number: item.number, value: item.value,
    ...(item.loadKg === undefined ? {} : { loadKg: item.loadKg }), recordedAt: item.recordedAt,
    ...(item.extra ? { extra: true } : {}), ...(replacement ? { replacement } : {}), ...(item.type ? { type: item.type } : {}),
    ...(parts.length ? { parts } : {}), ...(supersetWith ? { supersetWith } : {}),
    ...(canonicalRecommendation ? { recommendation: canonicalRecommendation } : {}) };
}
