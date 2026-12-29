import { strengthSessionStats } from '../../packages/engine-core/src/strengthSession';
import type { ImportedWorkout } from '../../apps/backend/src/intervals';
import type { WorkoutDraft } from '../../packages/user-sync/src/workoutSession';
import { dateKeyInTimeZone, type TrainingEntry } from '../journal';
import { planSportLabels, type ActivePlan } from './activePlan';
import { measuredCompletion } from './calendarWorkout';
import { importedWorkoutEntry } from './latestWorkout';

export const gymHistoryId = (id: string) => 'gym/' + id;
export const cloudEntryId = (id: string) => 'cloud-plan/' + id;

export function plannedSource(draft: WorkoutDraft) {
  return draft.gymWorkout?.mode === 'scheduled' ? draft.gymWorkout.schedule : undefined;
}

function incompleteRotation(draft: WorkoutDraft) {
  const source = draft.gymWorkout;
  if (!source || source.mode !== undefined || source.rotationRevision === undefined) return false;
  const completed = new Set(draft.gymCompleted);
  const actual = draft.gymSets ?? [];
  return source.day.exercises.some(exercise => !completed.has(exercise.id) ||
    (exercise.priority === 'Primary' && !exercise.sets.some(group => group.type !== 'Warm-up' &&
      actual.some(set => set.exerciseId === exercise.id && set.groupId === group.id && !set.replacement && set.type !== 'Warm-up'))));
}

export function recordedWorkout(draft: WorkoutDraft): TrainingEntry {
  const schedule = plannedSource(draft);
  const elapsedS = draft.strengthResult ? draft.strengthResult.durationMs / 1000
    : Math.max(0, (Date.parse(draft.finishedAt ?? draft.startedAt) - Date.parse(draft.startedAt)) / 1000);
  return {
    id: gymHistoryId(draft.id),
    day: dateKeyInTimeZone(new Date(draft.startedAt), draft.timeZone),
    sport: schedule?.sport ?? 'Strength training',
    cloudTitle: draft.title,
    startedAt: draft.startedAt,
    gym: { setCount: draft.gymSets?.length ?? 0, synced: !!draft.gymFinish, elapsedS, partial: draft.gymWorkout?.training ? strengthSessionStats(draft).incomplete > 0 : draft.gymFinish === 'partial' || incompleteRotation(draft) },
    ...(schedule?.entryId.startsWith('cloud-plan/') ? { cloudSessionId: schedule.entryId.slice(11) } : {}),
    ...(schedule?.minimumDurationS && elapsedS < schedule.minimumDurationS ? { completionRatio: elapsedS / schedule.minimumDurationS } : {}),
  };
}

/** Keep the manual record and its sets when a provider activity is linked to the same logical plan row. */
export function mergeMatchedWorkouts(entries: readonly TrainingEntry[]): TrainingEntry[] {
  const local = new Map(entries.flatMap(entry => entry.gym && entry.cloudSessionId ? [[entry.cloudSessionId, entry] as const] : []));
  const matches = new Map(entries.flatMap(entry => entry.imported && entry.cloudSessionId && local.has(entry.cloudSessionId)
    ? [[entry.cloudSessionId, entry] as const] : []));
  return entries.flatMap(entry => {
    const match = entry.cloudSessionId && matches.get(entry.cloudSessionId);
    if (!match) return [entry];
    if (!entry.gym) return [];
    return [{ ...entry, imported: match.imported, completionRatio: match.completionRatio ?? entry.completionRatio }];
  });
}

export function projectWorkouts(journal: TrainingEntry[], imports: ImportedWorkout[], plan: ActivePlan | null,
  completed: readonly WorkoutDraft[]) {
  const sessions = plan?.sessions ?? [];
  const byActivity = new Map(sessions.flatMap(row => row.linkedActivityId ? [[row.linkedActivityId, row] as const] : []));
  const completedPlans = new Set<string>();
  const gym: TrainingEntry[] = [];
  const duplicate: TrainingEntry[] = [];
  // The acknowledged workout is the counted record when two devices started the same plan independently.
  const ordered = [...completed].sort((a, b) => Number(!!b.gymFinish) - Number(!!a.gymFinish)
    || a.startedAt.localeCompare(b.startedAt) || a.id.localeCompare(b.id));
  for (const draft of ordered) {
    const source = plannedSource(draft);
    const entry = recordedWorkout(draft);
    if (source && completedPlans.has(source.entryId)) { duplicate.push(entry); continue; }
    if (source) completedPlans.add(source.entryId);
    gym.push(entry);
  }
  const imported = imports.map(workout => {
    const row = byActivity.get(workout.id);
    return { ...importedWorkoutEntry(workout), cloudSessionId: row?.id ?? workout.cloudSessionId,
      completionRatio: measuredCompletion(row?.workout, workout) };
  });
  const matchedIds = new Set(imported.map(entry => entry.cloudSessionId));
  const planned = sessions.flatMap(row => completedPlans.has(cloudEntryId(row.id)) || matchedIds.has(row.id) ? [] : [{
    id: cloudEntryId(row.id), day: row.day, sport: planSportLabels[row.sport], cloudTitle: row.title, scheduledTime: row.scheduledTime,
    planned: row.status !== 'skipped' && !row.linkedActivityId, skipped: row.status === 'skipped', cloud: true as const, cloudSessionId: row.id,
  }]);
  return { entries: mergeMatchedWorkouts([...journal.filter(entry => !completedPlans.has(entry.id)), ...planned, ...imported, ...gym]),
    gym, duplicate, completedPlans };
}
