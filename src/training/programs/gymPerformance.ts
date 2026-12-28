import { projectGymWorkout } from '../../../packages/engine-core/src/strengthAnalytics';
import type { WorkoutDraft } from '../../../packages/user-sync/src/workoutSession';

export function gymHistoryComparison(current: WorkoutDraft, drafts: readonly WorkoutDraft[]) {
  const projection = projectGymWorkout(current);
  const points = projection?.exercises ?? [];
  const history = drafts.filter(draft => draft.gymFinish && (draft.finishedAt ?? '') < current.startedAt)
    .sort((left, right) => (right.finishedAt ?? '').localeCompare(left.finishedAt ?? ''))
    .flatMap(draft => projectGymWorkout(draft) ?? []);
  const comparableKeys = points.filter(point => point.method === 'barbell').map(point => point.id);
  const currentVolume = projection?.totals.metrics.kgReps;
  const similar = history.find(workout => comparableKeys.length > 0 && points.length === comparableKeys.length
    && workout.exercises.length === comparableKeys.length && workout.exercises.every(point => comparableKeys.includes(point.id)));
  const priorVolume = similar?.totals.metrics.kgReps;
  const previousBests = new Map<string, number>();
  for (const workout of history) for (const point of workout.exercises) for (const set of point.working) {
    if (set.loadKg === undefined) continue;
    const key = point.id + '/' + set.value;
    previousBests.set(key, Math.max(previousBests.get(key) ?? 0, set.loadKg));
  }
  const records = new Map<string, { name: string; reps: number; kg: number }>();
  for (const point of points) for (const set of point.working) {
    const key = point.id + '/' + set.value;
    const prior = previousBests.get(key);
    if (set.loadKg !== undefined && prior !== undefined && set.loadKg > Math.max(prior, records.get(key)?.kg ?? 0)) {
      records.set(key, { name: point.name, reps: set.value, kg: set.loadKg });
    }
  }
  return {
    volume: currentVolume,
    changePercent: priorVolume && currentVolume ? Math.round(100 * (currentVolume - priorVolume) / priorVolume) : undefined,
    records: [...records.values()],
  };
}
