import { gymSessionDay } from '../../user-sync/src/gymAdjustment';
import { gymSetType } from '../../user-sync/src/gymSet';
import type { WorkoutDraft } from '../../user-sync/src/workoutSession';
import { dayNumber } from './dates';
import { strengthWorkoutDay } from './strengthWorkout';
import type { FixedSession } from './scheduler';

const lowerGroups = new Set(['quadriceps', 'hamstrings', 'glutes', 'calves', 'adductors', 'abductors']);
type StrengthImport = { startedAt?: string | null; duration?: number | null };

export function gymPlanningWorkload(workouts: readonly WorkoutDraft[], context: {
  today: string; cutoff: string; timeZone?: string; importedStrength: readonly StrengthImport[];
  exerciseMuscles: ReadonlyMap<string, readonly string[]>;
}): FixedSession[] {
  const earliest = dayNumber(context.today) - 6;
  return workouts.flatMap(workout => {
    if (workout.status !== 'completed' || !workout.gymFinish || !workout.gymWorkout || !workout.finishedAt
      || workout.finishedAt > context.cutoff || !(workout.gymSets?.length)) return [];
    const date = strengthWorkoutDay(workout, context.timeZone);
    if (dayNumber(date) < earliest || date > context.today) return [];
    const start = Date.parse(workout.startedAt);
    const end = Date.parse(workout.finishedAt);
    const elapsed = Math.floor((end - start) / 1000);
    const duration = elapsed > 0 && elapsed <= 4 * 3600 ? elapsed : null;
    const overlappingImport = context.importedStrength.some(item => {
      if (!item.startedAt || !item.duration || !duration) return false;
      const importedStart = Date.parse(item.startedAt);
      const importedEnd = importedStart + item.duration * 1000;
      return Math.abs(start - importedStart) <= 15 * 60_000
        && Math.min(end, importedEnd) - Math.max(start, importedStart) >= Math.min(duration, item.duration) * 750;
    });
    const day = gymSessionDay(workout.gymWorkout.day, workout.gymAdjustments?.added);
    const exercises = new Map(day.exercises.map(exercise => [exercise.id, exercise]));
    let work = 0, lower = 0;
    for (const set of workout.gymSets) {
      const exercise = exercises.get(set.exerciseId);
      const group = exercise?.sets.find(candidate => candidate.id === set.groupId);
      if (!exercise || !group || gymSetType(group, set) === 'Warm-up' || set.recordedAt > workout.finishedAt) continue;
      work++;
      const muscles = context.exerciseMuscles.get(set.replacement?.exerciseId ?? exercise.exerciseId);
      if (muscles?.some(muscle => lowerGroups.has(muscle))) lower++;
    }
    if (!work) return [];
    // The provider already supplies elapsed time when a nearby strength import overlaps this log.
    // Retain the observed muscle-load guard without adding the duration twice.
    const seconds = overlappingImport ? 0 : duration;
    return [{ id: 'gym/' + workout.id, date, actual: true, dose: { totalS: seconds, strengthS: seconds },
      lowerStrength: lower >= 3, demanding: work >= 10 || lower >= 6 }];
  }).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}
