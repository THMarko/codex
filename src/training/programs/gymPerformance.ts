import { gymSessionDay, type GymReplacement } from '../../../packages/user-sync/src/gymAdjustment';
import { gymLoggedVolume, type GymSet } from '../../../packages/user-sync/src/gymSet';
import type { PlannedExercise } from '../../../packages/user-sync/src/strengthProgram';
import type { WorkoutDraft } from '../../../packages/user-sync/src/workoutSession';

function signature(item: Pick<PlannedExercise, 'exerciseId' | 'equipment' | 'measurement'>) {
  return JSON.stringify([item.exerciseId, item.equipment, item.measurement]);
}

function performed(draft: WorkoutDraft) {
  const day = draft.gymWorkout && gymSessionDay(draft.gymWorkout.day, draft.gymAdjustments?.added);
  return (draft.gymSets ?? []).flatMap(set => {
    const item = set.replacement ?? day?.exercises.find(exercise => exercise.id === set.exerciseId);
    return item ? [{ item, set, key: signature(item) }] : [];
  });
}

function earlierWorkouts(drafts: readonly WorkoutDraft[], before: string) {
  return drafts.filter(draft => draft.gymFinish && (draft.finishedAt ?? '') < before)
    .sort((left, right) => (right.finishedAt ?? '').localeCompare(left.finishedAt ?? ''));
}

export function previousComparableSet(drafts: readonly WorkoutDraft[], exercise: PlannedExercise,
  replacement: GymReplacement | undefined, before: string): GymSet | undefined {
  const key = signature(replacement ?? exercise);
  for (const draft of earlierWorkouts(drafts, before)) {
    const previous = performed(draft).filter(entry => entry.key === key).at(-1);
    if (previous) return previous.set;
  }
}

export function gymHistoryComparison(current: WorkoutDraft, drafts: readonly WorkoutDraft[]) {
  const sets = performed(current);
  const keys = [...new Set(sets.map(entry => entry.key))];
  const history = earlierWorkouts(drafts, current.startedAt).map(performed);
  const volume = (values: ReturnType<typeof performed>) => values.reduce(
    (sum, entry) => sum + gymLoggedVolume(entry.set, entry.item.measurement), 0);
  const currentVolume = volume(sets);
  const similar = history.find(entries => {
    const other = new Set(entries.map(entry => entry.key));
    return other.size === keys.length && keys.every(key => other.has(key));
  });
  const priorVolume = similar && volume(similar);
  const records = sets.flatMap(entry => {
    if (entry.item.measurement !== 'Weight + reps' || entry.set.loadKg === undefined || entry.set.parts?.length) return [];
    const candidates = history.flatMap(entries => entries.filter(other => other.key === entry.key
      && other.set.value === entry.set.value && other.set.loadKg !== undefined && !other.set.parts?.length));
    if (!candidates.length) return [];
    const best = Math.max(...candidates.map(other => other.set.loadKg!));
    return entry.set.loadKg > best ? [{ name: entry.item.name, reps: entry.set.value, kg: entry.set.loadKg }] : [];
  });
  return {
    changePercent: priorVolume && currentVolume ? Math.round(100 * (currentVolume - priorVolume) / priorVolume) : undefined,
    records: [...new Map(records.sort((left, right) => left.kg - right.kg).map(record => [record.name + '/' + record.reps, record])).values()],
  };
}
