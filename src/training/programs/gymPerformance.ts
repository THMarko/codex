import { gymSessionDay, type GymReplacement } from '../../../packages/user-sync/src/gymAdjustment';
import { gymLoggedVolume, gymSetType, type GymSet } from '../../../packages/user-sync/src/gymSet';
import type { PlannedExercise } from '../../../packages/user-sync/src/strengthProgram';
import type { WorkoutDraft } from '../../../packages/user-sync/src/workoutSession';

function signature(item: Pick<PlannedExercise, 'exerciseId' | 'equipment' | 'measurement'>) {
  return JSON.stringify([item.exerciseId, item.equipment, item.measurement]);
}

function performed(draft: WorkoutDraft) {
  const day = draft.gymWorkout && gymSessionDay(draft.gymWorkout.day, draft.gymAdjustments?.added);
  return (draft.gymSets ?? []).flatMap(set => {
    const item = set.replacement ?? day?.exercises.find(exercise => exercise.id === set.exerciseId);
    const group = day?.exercises.find(exercise => exercise.id === set.exerciseId)?.sets.find(candidate => candidate.id === set.groupId);
    return item ? [{ item, set, group, key: signature(item) }] : [];
  });
}

function earlierWorkouts(drafts: readonly WorkoutDraft[], before: string) {
  return drafts.filter(draft => draft.status === 'completed' && draft.finishedAt && draft.finishedAt < before)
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
    if (entry.item.measurement !== 'Weight + reps' || entry.set.loadKg === undefined || entry.set.value === null || entry.set.parts?.length) return [];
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

export function recentGymExercises(drafts: readonly WorkoutDraft[], limit = 4): GymReplacement[] {
  const recent = new Map<string, GymReplacement>();
  for (const draft of earlierWorkouts(drafts, '\uffff')) {
    for (const { item } of performed(draft).reverse()) {
      if (!recent.has(item.exerciseId)) recent.set(item.exerciseId,
        { exerciseId: item.exerciseId, name: item.name, equipment: item.equipment, measurement: item.measurement });
      if (recent.size >= limit) return [...recent.values()];
    }
  }
  return [...recent.values()];
}

export type StrengthPoint = { sessionId: string; recordedAt: string; value: number };
type StrengthSeries = { id: string; exercise: string; name: string; equipment: string; metric: string; unit: string; lowerIsBetter: boolean; points: StrengthPoint[] };

export function strengthSeries(drafts: readonly WorkoutDraft[], includeWarmup = false): StrengthSeries[] {
  const series = new Map<string, StrengthSeries>();
  const completed = new Map(earlierWorkouts(drafts, '\uffff').map(draft => [draft.id, draft]));
  for (const draft of completed.values()) {
    for (const { item, set, group, key } of performed(draft)) {
      if (set.value === null || set.parts?.length || (!includeWarmup && (group ? gymSetType(group, set) : set.type) === 'Warm-up')) continue;
      const load = set.loadKg;
      const assistance = item.measurement === 'Assistance + reps';
      const metric = load !== undefined ? (assistance ? 'Assistance' : item.measurement === 'Reps' ? 'Added load' : 'Load') + ' at ' + set.value + ' reps'
        : item.measurement === 'Duration' ? 'Duration' : item.measurement === 'Distance' ? 'Distance'
          : item.measurement === 'Reps' ? 'Unweighted reps' : 'Reps without recorded load';
      const unit = load !== undefined ? 'kg' : item.measurement === 'Duration' ? 'sec' : item.measurement === 'Distance' ? 'm' : 'reps';
      const id = JSON.stringify([key, metric]);
      const exercise = JSON.stringify([item.exerciseId, item.equipment]);
      const row = series.get(id) ?? { id, exercise, name: item.name, equipment: item.equipment, metric, unit, lowerIsBetter: assistance, points: [] };
      row.points.push({ sessionId: draft.id, recordedAt: set.recordedAt, value: load ?? set.value });
      series.set(id, row);
    }
  }
  return [...series.values()].sort((a, b) => a.name.localeCompare(b.name) || a.equipment.localeCompare(b.equipment) ||
    a.metric.localeCompare(b.metric, 'en', { numeric: true }));
}

export function bestStrengthPoint(points: StrengthPoint[], lowerIsBetter: boolean) {
  return points.reduce<StrengthPoint | undefined>((best, point) => !best ||
    (lowerIsBetter ? point.value < best.value : point.value > best.value) ? point : best, undefined);
}
