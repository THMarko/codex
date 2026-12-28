import { gymSetKey, gymSetType } from '../../user-sync/src/gymSet';
import type { WorkoutDraft } from '../../user-sync/src/workoutSession';
import { dayNumber } from './dates';
import { evaluateRecovery } from './recovery';
import { gymReportedFatigue, strengthWorkoutDay } from './strengthWorkout';

const dayMs = 86_400_000;
const historyDays = 42;
const freshDays = 14;

type Observation = {
  date: string;
  workoutId: string;
  name: string;
  exerciseId: string;
  gymName?: string;
  restSeconds?: number;
  sets: number;
  minimum: number;
  maximum: number;
  observedMinimum: number;
  loadKg?: number;
  fatigue: boolean;
};

export type StrengthTrendReview = {
  id: string;
  decision: 'REVIEW';
  exercise: string;
  gymName?: string;
  evidence: Pick<Observation, 'date' | 'workoutId' | 'observedMinimum' | 'fatigue'>[];
  baseline: { sets: number; minimum: number; maximum: number; loadKg?: number };
} & (
  { kind: 'progress-load'; maxIncreaseKg: number } |
  { kind: 'progress-reps'; nextMaximum: number } |
  { kind: 'deload'; nextSets: number } |
  { kind: 'optimization'; exerciseId: string }
);

function observedWork(workout: WorkoutDraft, date: string): { key: string; entry: Observation | null }[] {
  const snapshot = workout.gymWorkout;
  if (!snapshot || !workout.finishedAt) return [];
  const actual = workout.gymSets ?? [];
  const linked = new Set(actual.flatMap(set => set.supersetWith ? [gymSetKey(set.supersetWith)] : []));
  return snapshot.day.exercises.flatMap<{ key: string; entry: Observation | null }>(exercise => {
    const gym = snapshot.gym;
    const weighted = exercise.equipment === 'Barbell' && exercise.measurement === 'Weight + reps' && !!gym;
    const unloaded = exercise.equipment === 'Bodyweight' && exercise.measurement === 'Reps';
    const groups = exercise.sets.filter(group => group.type === 'Working');
    const group = groups[0];
    if ((!weighted && !unloaded) || groups.length !== 1 || !group.count || group.minimum === undefined) return [];
    const key = JSON.stringify([exercise.exerciseId, exercise.measurement, weighted ? gym.id : null]);
    const sets = actual.filter(set => set.exerciseId === exercise.id);
    const working = sets.filter(set => set.groupId === group.id);
    const weightedLoad = working[0]?.loadKg;
    const unsuitable = sets.some(set => set.extra || set.replacement || set.parts || set.supersetWith
      || linked.has(gymSetKey(set)) || set.recordedAt > workout.finishedAt!);
    const adjusted = workout.gymAdjustments;
    const incomplete = adjusted?.skippedExercises?.includes(exercise.id) || adjusted?.swaps[exercise.id]
      || adjusted?.skipped.some(slot => slot.exerciseId === exercise.id);
    if (unsuitable || incomplete || working.length !== group.count || working.some(set => gymSetType(group, set) !== 'Working'
      || (weighted ? !weightedLoad || set.loadKg !== weightedLoad : set.loadKg !== undefined))) {
      // An interrupted or incomparable exposure breaks the sequence for this exercise.
      return [{ key, entry: null }];
    }
    const entry: Observation = { date, workoutId: workout.id, name: exercise.name, exerciseId: exercise.exerciseId,
      gymName: weighted ? gym.name : undefined, restSeconds: group.restSeconds,
      sets: group.count, minimum: group.minimum, maximum: group.maximum ?? group.minimum,
      observedMinimum: Math.min(...working.map(set => set.value)), loadKg: weighted ? weightedLoad : undefined,
      fatigue: gymReportedFatigue(workout) };
    return [{ key, entry }];
  });
}

function samePrescription(a: Observation, b: Observation) {
  return a.sets === b.sets && a.minimum === b.minimum && a.maximum === b.maximum && a.loadKg === b.loadKg
    && a.restSeconds === b.restSeconds;
}

export function strengthTrendReviews(history: readonly WorkoutDraft[], options: {
  cutoff: string; timeZone: string; progression: boolean; deload: boolean; optimization?: boolean;
}): StrengthTrendReview[] {
  if (!options.progression && !options.deload && !options.optimization) return [];
  const cutoff = Date.parse(options.cutoff);
  const recent = history.filter(workout => workout.status === 'completed' && workout.gymFinish
    && workout.finishedAt && workout.finishedAt <= options.cutoff && Date.parse(workout.startedAt) >= cutoff - historyDays * dayMs)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt) || a.id.localeCompare(b.id));
  const today = strengthWorkoutDay({ startedAt: options.cutoff, timeZone: options.timeZone });
  const recovery = evaluateRecovery({ localToday: today, cutoff: options.cutoff, coverageComplete: false,
    observations: recent.filter(gymReportedFatigue).map(workout => ({
      day: strengthWorkoutDay(workout, options.timeZone), knownAt: workout.finishedAt!,
      measuredAt: workout.startedAt, selfReport: 'TIRED',
    })) });
  const cohorts = new Map<string, Map<string, Observation | null>>();
  for (const workout of recent) {
    const date = strengthWorkoutDay(workout, options.timeZone);
    for (const { key, entry } of observedWork(workout, date)) {
      const days = cohorts.get(key) ?? new Map();
      // More than one exposure on a day cannot be treated as independent evidence.
      days.set(date, days.has(date) ? null : entry);
      cohorts.set(key, days);
    }
  }
  const results: StrengthTrendReview[] = [];
  for (const [id, days] of cohorts) {
    const [latest, ...older] = [...days.values()];
    if (!latest || dayNumber(today) - dayNumber(latest.date) > freshDays || recovery.state === 'STOP_REVIEW') continue;
    const sequence = [latest];
    for (const entry of older) {
      if (!entry || !samePrescription(latest, entry) || sequence.length === 4) break;
      sequence.push(entry);
    }
    const span = (entries: Observation[]) => dayNumber(latest.date) - dayNumber(entries.at(-1)!.date);
    const review = (entries: Observation[]) => ({
      id, decision: 'REVIEW' as const, exercise: latest.name, gymName: latest.gymName,
      baseline: { sets: latest.sets, minimum: latest.minimum, maximum: latest.maximum, loadKg: latest.loadKg },
      evidence: entries.map(({ date, workoutId, observedMinimum, fatigue }) => ({ date, workoutId, observedMinimum, fatigue })),
    });
    if (options.deload && latest.sets > 1 && sequence.length === 4 && span(sequence) >= 7
      && sequence.slice(0, 2).every(entry => entry.fatigue && entry.observedMinimum < latest.minimum)
      && sequence.slice(2).every(entry => !entry.fatigue && entry.observedMinimum >= latest.minimum)) {
      results.push({ ...review(sequence), kind: 'deload', nextSets: latest.sets - Math.max(1, Math.floor(latest.sets * 0.3)) });
      continue;
    }
    const successes = sequence.slice(0, 3);
    if (options.optimization && recovery.state !== 'CAUTION' && latest.minimum < latest.maximum && sequence.length === 4
      && span(sequence) >= 14 && sequence.every(entry => !entry.fatigue && entry.observedMinimum === latest.observedMinimum)
      && latest.observedMinimum >= latest.minimum && latest.observedMinimum < latest.maximum) {
      results.push({ ...review(sequence), kind: 'optimization', exerciseId: latest.exerciseId });
      continue;
    }
    if (!options.progression || recovery.state === 'CAUTION' || successes.length < 3 || span(successes) < 7
      || !successes.every(entry => !entry.fatigue && entry.observedMinimum >= latest.maximum)) continue;
    if (latest.loadKg === undefined && latest.maximum < 500) {
      results.push({ ...review(successes), kind: 'progress-reps', nextMaximum: latest.maximum + 1 });
    } else if (latest.loadKg !== undefined) {
      const maxIncreaseKg = Math.floor(Math.min(2.5, latest.loadKg * 0.05, 2000 - latest.loadKg) * 4) / 4;
      if (maxIncreaseKg >= 0.25) results.push({ ...review(successes), kind: 'progress-load', maxIncreaseKg });
    }
  }
  return results.sort((a, b) => Number(b.kind === 'deload') - Number(a.kind === 'deload')
    || b.evidence[0].date.localeCompare(a.evidence[0].date) || a.exercise.localeCompare(b.exercise));
}
