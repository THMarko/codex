import type { ImportedWorkout } from '../../apps/backend/src/intervals';
import type { Step, Workout } from '../../packages/engine-core/src/workouts';
import type { TrainingEntry } from '../journal';

function timed(step: Step): boolean {
  return step?.kind === 'SEGMENT' ? step.end?.by === 'TIME'
    : Array.isArray(step?.children) && step.children.length > 0 && step.children.every(timed);
}

export function measuredCompletion(plan: Workout | undefined, activity: ImportedWorkout) {
  if (!plan || plan.sport !== activity.sport || plan.sport === 'STRENGTH'
    || !plan.steps.length || !plan.steps.every(timed)) return undefined;
  const target = plan.durationRangeS?.[0];
  const { moving_s: moving, elapsed_s: elapsed } = activity;
  // Match the Engine's comparability rule for recorded session time.
  if (!target || !Number.isFinite(target) || target <= 0 || !moving || !Number.isFinite(moving) || moving <= 0
    || !elapsed || !Number.isFinite(elapsed) || elapsed < moving || elapsed - moving > 90 || elapsed >= target) return undefined;
  return elapsed / target;
}

export function calendarWorkoutStatus(entry: TrainingEntry, today: string) {
  if (entry.skipped) return 'Skipped';
  if (entry.planned) return entry.day < today ? 'Unconfirmed' : 'Planned';
  return entry.completionRatio !== undefined || entry.gym?.partial ? 'Partially completed' : 'Completed';
}

export function completionPercent(ratio: number) {
  return Math.max(1, Math.min(99, Math.round(ratio * 100)));
}
