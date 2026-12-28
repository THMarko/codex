import { gymSessionDay } from '../../user-sync/src/gymAdjustment';
import { gymSetKey, gymSetType } from '../../user-sync/src/gymSet';
import type { StrengthEnginePreferences } from '../../user-sync/src/strengthEnginePreferences';
import type { PlannedExercise, StrengthRotation } from '../../user-sync/src/strengthProgram';
import type { WorkoutSession } from '../../user-sync/src/workoutSession';
import { gymReportedFatigue } from './strengthWorkout';
import { classifyEngineChange } from './adaptation';

export type RotationReview = {
  decision: 'REVIEW' | 'AUTO';
  baseSelection: number;
  nextDayId: string;
  matchedDay: string;
  currentDay: string;
  nextDay: string;
  workoutId: string;
  workoutRevision: number;
  matchedExercises: string[];
};

const signature = (exercise: PlannedExercise) => JSON.stringify([exercise.exerciseId, exercise.equipment, exercise.measurement]);

export function reviewStrengthRotation(rotation: StrengthRotation, changedAt: string, history: readonly WorkoutSession[],
  preferences: StrengthEnginePreferences, cutoff: string): RotationReview | null {
  if (!preferences.flexibleRotation || history.some(workout => workout.status === 'active' && workout.gymWorkout)) return null;
  const days = rotation.program.draft.days;
  const current = days.find(day => day.id.toLowerCase() === rotation.nextDayId);
  if (!current || days.length < 2) return null;
  const since = new Date(Math.max(Date.parse(changedAt), Date.parse(cutoff) - 48 * 3600_000)).toISOString();
  const recent = history.filter(workout => workout.status === 'completed' && workout.gymFinish === 'unlinked'
    && workout.gymWorkout && workout.startedAt >= since && workout.finishedAt && workout.finishedAt <= cutoff)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt) || a.id.localeCompare(b.id));
  const workout = recent[0];
  if (!workout?.gymWorkout) return null;
  const performed = gymSessionDay(workout.gymWorkout.day, workout.gymAdjustments?.added);
  const actual = workout.gymSets ?? [];
  const linked = new Set(actual.flatMap(set => set.supersetWith ? [gymSetKey(set.supersetWith)] : []));
  const evidence = new Map<string, number[]>();
  for (const exercise of performed.exercises) {
    for (const set of actual) {
      if (set.exerciseId !== exercise.id || set.parts || set.supersetWith || linked.has(gymSetKey(set))) continue;
      // Freestyle slots have zero prescribed sets, so their working records use the extra-set representation.
      const group = exercise.sets.find(item => item.id === set.groupId);
      if (!group || gymSetType(group, set) !== 'Working' || (set.extra && group.count > 0)) continue;
      const key = signature(exercise);
      if (set.replacement || set.recordedAt > workout.finishedAt!) continue;
      const values = evidence.get(key) ?? [];
      values.push(set.value);
      evidence.set(key, values);
    }
  }
  const matches = days.flatMap((day, index) => {
    const primary = day.exercises.filter(exercise => exercise.priority === 'Primary');
    const covered = day.exercises.filter(exercise => {
      const groups = exercise.sets.filter(item => item.type === 'Working' && item.count > 0);
      const reps = evidence.get(signature(exercise)) ?? [];
      return groups.length === 1 && reps.filter(value => value >= (groups[0].minimum ?? 1)).length >= groups[0].count;
    });
    if (new Set(primary.map(signature)).size < 2 || !primary.every(item => covered.includes(item))
      || new Set(covered.map(signature)).size * 3 < day.exercises.length * 2) return [];
    return [{ day, index, covered }];
  });
  if (matches.length !== 1) return null;
  const [match] = matches;
  const next = days[(match.index + 1) % days.length];
  if (next === current) return null;
  const complete = match.covered.length === match.day.exercises.length && evidence.size === match.covered.length;
  const decision = classifyEngineChange({ enabled: preferences.flexibleRotation, valid: true,
    authority: preferences.enginePreset, explicitAuto: preferences.autoRotation, guarded: recent.some(gymReportedFatigue),
    minor: match.day === current && complete && actual.length > 0 && !actual.some(set => set.replacement || set.parts || set.supersetWith) });
  if (decision === 'BLOCK') return null;
  return { decision, baseSelection: rotation.selectionRevision,
    nextDayId: next.id.toLowerCase(), matchedDay: match.day.name, currentDay: current.name, nextDay: next.name,
    workoutId: workout.id, workoutRevision: workout.revision, matchedExercises: match.covered.map(item => item.name) };
}
