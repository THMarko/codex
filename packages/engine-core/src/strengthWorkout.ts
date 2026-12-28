import { gymSessionDay } from '../../user-sync/src/gymAdjustment';
import { gymRestAfterSet, gymSetKey, gymSetType, type GymSet, type GymSetRecommendation, type GymSetTarget } from '../../user-sync/src/gymSet';
import type { WorkoutDraft } from '../../user-sync/src/workoutSession';
import { evaluateRecovery } from './recovery';

const evidenceWindow = 42 * 24 * 60 * 60 * 1000;

function barbell(target: GymSetTarget) {
  return !target.replacement && target.exercise.measurement === 'Weight + reps' && target.exercise.equipment === 'Barbell';
}

function bodyweight(target: GymSetTarget) {
  const exercise = target.replacement ?? target.exercise;
  return exercise.measurement === 'Reps' && exercise.equipment === 'Bodyweight';
}

function simpleWorkingSets(workout: WorkoutDraft, target: GymSetTarget) {
  const snapshot = workout.gymWorkout;
  if (!snapshot) return [];
  const exercise = target.replacement ?? target.exercise;
  const day = gymSessionDay(snapshot.day, workout.gymAdjustments?.added);
  const exercises = new Map(day.exercises.map(item => [item.id, item]));
  const sets = workout.gymSets ?? [];
  const linked = new Set(sets.flatMap(set => set.supersetWith ? [gymSetKey(set.supersetWith)] : []));
  return sets.filter(set => {
    const item = exercises.get(set.exerciseId);
    const performed = set.replacement ?? item;
    const group = item?.sets.find(entry => entry.id === set.groupId);
    return performed?.exerciseId === exercise.exerciseId && performed.equipment === exercise.equipment
      && performed.measurement === exercise.measurement && group && gymSetType(group, set) === 'Working'
      && !set.parts && !set.supersetWith && !linked.has(gymSetKey(set));
  });
}

export function strengthWorkoutDay(workout: Pick<WorkoutDraft, 'startedAt' | 'timeZone'>, timeZone = workout.timeZone) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(workout.startedAt));
}

export function comparableStrengthSets(current: WorkoutDraft, target: GymSetTarget, history: readonly WorkoutDraft[]) {
  const start = Date.parse(current.startedAt);
  const byDay = new Map<string, { date: string; set: GymSet }>();
  const prior = history.filter(workout => workout.id !== current.id && workout.status === 'completed' && workout.gymFinish
    && workout.finishedAt && workout.finishedAt < current.startedAt && Date.parse(workout.startedAt) >= start - evidenceWindow)
    .sort((a, b) => b.finishedAt!.localeCompare(a.finishedAt!) || a.id.localeCompare(b.id));
  for (const workout of prior) {
    const sameGym = !!current.gymWorkout?.gym?.id && current.gymWorkout.gym.id === workout.gymWorkout?.gym?.id;
    // Equipment categories alone cannot identify the same machine, dumbbell convention or assistance.
    if (!(barbell(target) && sameGym) && !bodyweight(target)) continue;
    const date = strengthWorkoutDay(workout, current.timeZone);
    if (byDay.has(date) || date >= strengthWorkoutDay(current)) continue;
    const set = simpleWorkingSets(workout, target).filter(set => set.recordedAt <= workout.finishedAt!
      && (bodyweight(target) ? set.loadKg === undefined : !set.replacement && (set.loadKg ?? 0) > 0)).at(-1);
    if (set) byDay.set(date, { date, set });
  }
  return [...byDay.values()];
}

export function gymReportedFatigue(workout: WorkoutDraft) {
  const checkIn = workout.gymWorkout?.checkIn;
  return !!checkIn && ((checkIn.energy ?? 5) <= 2 || (checkIn.soreness ?? 0) >= 4 || (checkIn.fatigue ?? 0) >= 4);
}

function recoveryForSet(workout: WorkoutDraft, cutoff: string) {
  const day = strengthWorkoutDay(workout);
  return evaluateRecovery({ localToday: day, cutoff, coverageComplete: false,
    observations: gymReportedFatigue(workout) ? [{ day, knownAt: workout.startedAt, measuredAt: workout.startedAt, selfReport: 'TIRED' }] : [] });
}

type StrengthAdvice = {
  decision: 'REVIEW' | 'BLOCK';
  recommendation?: Extract<GymSetRecommendation, { policy: 'strength-assist-v1' }>;
  message: string;
};

export function nextStrengthSetAdvice(workout: WorkoutDraft, target: GymSetTarget, history: ReturnType<typeof comparableStrengthSets>,
  cutoff: string, live: boolean): StrengthAdvice | undefined {
  const { group } = target;
  const minimum = group.minimum;
  if (workout.status !== 'active' || target.extra || target.replacement || group.type !== 'Working'
    || minimum === undefined || !['Reps', 'Weight + reps'].includes(target.exercise.measurement)) return;
  const weighted = target.exercise.measurement === 'Weight + reps';
  const guard = recoveryForSet(workout, cutoff);
  if (guard.state === 'STOP_REVIEW') return { decision: 'BLOCK', message: 'Review today’s training before using a recommendation.' };
  const advice = (value: number, reason: NonNullable<StrengthAdvice['recommendation']>['reason'], message: string, loadKg?: number): StrengthAdvice => ({
    decision: 'REVIEW', recommendation: { policy: 'strength-assist-v1', reason, value, capturedAt: cutoff,
      ...(loadKg === undefined ? {} : { loadKg }) }, message,
  });
  if (guard.state === 'CAUTION') {
    return live ? advice(Math.max(1, minimum - 1), 'check-in', 'Your check-in suggests taking this set easier. Choose the load yourself.')
      : { decision: 'BLOCK', message: 'Your check-in calls for caution. Choose the reps and load yourself.' };
  }
  if (live) {
    const prior = simpleWorkingSets(workout, target).filter(set => set.exerciseId === target.exercise.id && set.groupId === group.id
      && !set.replacement && !set.extra && set.number < target.number && set.recordedAt <= cutoff).at(-1);
    if (prior && prior.value < minimum) {
      const value = Math.max(1, minimum - 2, prior.value);
      const kg = barbell(target) && prior.value >= minimum - 2 && (prior.loadKg ?? 0) > 0
        ? Math.min(prior.loadKg!, group.loadKg ?? Infinity) || undefined : undefined;
      return advice(value, 'recent-set', 'The previous working set fell short of the target. Aim for fewer reps on this set.', kg);
    }
  }
  const recent = history.slice(0, 2);
  if (recent.length === 2 && recent.every(entry => entry.set.value >= minimum)) {
    const kg = barbell(target) ? Math.min(...recent.map(entry => entry.set.loadKg ?? 0), group.loadKg ?? Infinity) : 0;
    if (!weighted || kg > 0) {
      return advice(minimum, 'comparable-history', 'Based on two recent comparable sessions (' + recent.map(entry => entry.date).join(', ') + ').',
        kg || undefined);
    }
  }
  return { decision: 'BLOCK', message: weighted
    ? 'There is not enough comparable history for a weight recommendation. Enter a load yourself.'
    : 'There is not enough comparable history for a rep recommendation.' };
}

export function strengthRestSeconds(workout: WorkoutDraft, target: GymSetTarget, set: GymSet, smart: boolean,
  history: ReturnType<typeof comparableStrengthSets>, cutoff: string) {
  const { group } = target;
  const baseline = gymRestAfterSet(group, set, smart);
  if (!smart || baseline === 0 || gymSetType(group, set) !== 'Working') return baseline;
  const guard = recoveryForSet(workout, cutoff);
  if (guard.state === 'STOP_REVIEW') return gymRestAfterSet(group, set);
  const minimum = group.minimum;
  const sameLoad = history.filter(entry => entry.set.loadKg === set.loadKg).slice(0, 2);
  const shortfall = minimum !== undefined && set.value < minimum
    && (sameLoad.length < 2 || sameLoad.every(entry => entry.set.value >= minimum));
  return guard.state === 'CAUTION' || shortfall ? Math.max(baseline, Math.min(1800, baseline + 30)) : baseline;
}
