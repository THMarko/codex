import { gymSessionDay } from '../../user-sync/src/gymAdjustment';
import { gymRecordedSetTypes, gymSetKey, gymSetType, type GymRecordedSetType } from '../../user-sync/src/gymSet';
import type { ProgramMeasurement } from '../../user-sync/src/strengthProgram';
import type { WorkoutDraft } from '../../user-sync/src/workoutSession';
import { dayNumber, isoWeekday, localDate } from './dates';
import { strengthWorkoutDay } from './strengthWorkout';

export const strengthAnalyticsVersion = 'strength-analytics-1';
export type StrengthMetric = 'kgReps' | 'bodyweightReps' | 'addedWeightReps' | 'weightedReps' | 'assistedReps' | 'otherReps' | 'seconds' | 'meters';
export const strengthMetrics: readonly StrengthMetric[] = [
  'kgReps', 'bodyweightReps', 'addedWeightReps', 'weightedReps', 'assistedReps', 'otherReps', 'seconds', 'meters',
];
export type StrengthTotals = { sets: number; parts: number; metrics: Partial<Record<StrengthMetric, number>>;
  types: Partial<Record<GymRecordedSetType, number>>; barbellVolumeByType: Partial<Record<GymRecordedSetType, number>> };
const empty = (): StrengthTotals => ({ sets: 0, parts: 0, metrics: {}, types: {}, barbellVolumeByType: {} });

export type StrengthSample = { value: number; loadKg?: number };
type WorkingSet = StrengthSample & { estimate?: number };
export type ExercisePoint = {
  id: string; name: string; exerciseId: string; measurement: ProgramMeasurement; equipment: string; gym?: string;
  date: string; workoutId: string; startedAt: string;
  totals: StrengthTotals; working: WorkingSet[]; best: WorkingSet | undefined; peakEstimate?: WorkingSet;
  recordedLoad?: number; method: 'barbell' | 'bodyweight' | 'reported';
};
type RecordedSet = {
  exerciseId: string; type: GymRecordedSetType; totals: StrengthTotals;
};
export type GymProjection = {
  id: string; date: string; totals: StrengthTotals; exercises: ExercisePoint[]; sets: RecordedSet[];
};

export function strengthPeriods(today: string, months: 1 | 3 | 6) {
  const end = dayNumber(today) + 1;
  const base = new Date(today + 'T12:00:00Z');
  const date = base.getUTCDate();
  base.setUTCDate(1);
  base.setUTCMonth(base.getUTCMonth() - months);
  const last = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + 1, 0)).getUTCDate();
  base.setUTCDate(Math.min(date, last));
  const start = dayNumber(base.toISOString().slice(0, 10)) + 1;
  return { from: localDate(start), through: today, previous: localDate(start - (end - start)) };
}

export function combinedStrengthTotals(totals: Iterable<StrengthTotals>): StrengthTotals {
  const result = empty();
  for (const item of totals) {
    result.sets += item.sets;
    result.parts += item.parts;
    for (const key of strengthMetrics) if (item.metrics[key] !== undefined) result.metrics[key] = (result.metrics[key] ?? 0) + item.metrics[key]!;
    for (const key of gymRecordedSetTypes) {
      const count = item.types[key];
      const volume = item.barbellVolumeByType[key];
      if (count !== undefined) result.types[key] = (result.types[key] ?? 0) + count;
      if (volume !== undefined) result.barbellVolumeByType[key] = (result.barbellVolumeByType[key] ?? 0) + volume;
    }
  }
  return result;
}

function loggedMetrics(measurement: ProgramMeasurement, equipment: string, samples: readonly StrengthSample[]) {
  const metrics: StrengthTotals['metrics'] = {};
  function add(key: StrengthMetric, value: number) { metrics[key] = (metrics[key] ?? 0) + value; }
  for (const { value, loadKg } of samples) {
    if (measurement === 'Duration') add('seconds', value);
    else if (measurement === 'Distance') add('meters', value);
    else if (measurement === 'Assistance + reps') add('assistedReps', value);
    else if (measurement === 'Weight + reps') {
      add('weightedReps', value);
      if (equipment === 'Barbell' && loadKg !== undefined && loadKg > 0) add('kgReps', value * loadKg);
    } else if (equipment === 'Bodyweight') {
      add(loadKg === undefined || loadKg === 0 ? 'bodyweightReps' : 'addedWeightReps', value);
    } else add('otherReps', value);
  }
  return metrics;
}

export function estimateStrengthMax(set: StrengthSample) {
  const { value, loadKg } = set;
  if (!Number.isInteger(value) || value < 1 || value > 10 || !Number.isFinite(loadKg) || loadKg === undefined
    || loadKg < 1 || loadKg > 600) return;
  return value === 1 ? loadKg : loadKg * (1 + value / 30);
}

export function projectGymWorkout(workout: WorkoutDraft): GymProjection | null {
  const snapshot = workout.gymWorkout;
  if (workout.status !== 'completed' || !snapshot || !workout.finishedAt || !workout.gymSets?.length) return null;
  const date = strengthWorkoutDay(workout);
  const day = gymSessionDay(snapshot.day, workout.gymAdjustments?.added);
  const exercises = new Map(day.exercises.map(item => [item.id, item]));
  const paired = new Set(workout.gymSets.flatMap(set => set.supersetWith ? [gymSetKey(set.supersetWith)] : []));
  const uniqueSlots = new Set<string>();
  const groups = new Map<string, ExercisePoint>();
  const sets: RecordedSet[] = [];
  for (const set of workout.gymSets) {
    const slot = gymSetKey(set);
    if (uniqueSlots.has(slot)) continue;
    uniqueSlots.add(slot);
    const exercise = exercises.get(set.exerciseId);
    const target = exercise?.sets.find(group => group.id === set.groupId);
    const performed = set.replacement ?? exercise;
    if (!target || !performed) continue;
    const type = paired.has(slot) ? 'Superset' : gymSetType(target, set);
    const samples = [set, ...(set.parts ?? [])];
    const { equipment, measurement, exerciseId, name } = performed;
    const metrics = loggedMetrics(measurement, equipment, samples);
    const instrument = measurement === 'Weight + reps' && equipment === 'Barbell' && snapshot.gym ? 'barbell'
      : measurement === 'Reps' && equipment === 'Bodyweight' && samples.every(sample => !sample.loadKg) ? 'bodyweight' : 'reported';
    const loadedBodyweight = measurement === 'Reps' && equipment === 'Bodyweight' && instrument !== 'bodyweight';
    const gym = instrument === 'barbell' ? snapshot.gym?.name : undefined;
    const id = JSON.stringify([exerciseId, equipment, measurement, instrument, instrument === 'barbell' ? snapshot.gym?.id : null, loadedBodyweight]);
    const point = groups.get(id) ?? { id, name, date, workoutId: workout.id, startedAt: workout.startedAt, exerciseId,
      equipment, measurement, gym, method: instrument, totals: empty(), working: [], best: undefined };
    const totals = { sets: 1, parts: samples.length - 1, metrics, types: { [type]: 1 },
      barbellVolumeByType: metrics.kgReps === undefined ? {} : { [type]: metrics.kgReps } };
    point.totals = combinedStrengthTotals([point.totals, totals]);
    // A missing load never implies zero kilos. Complex or paired sets do not qualify for PRs and e1RM.
    if (type === 'Working' && samples.length === 1 && !set.supersetWith) {
      if (instrument === 'bodyweight' || (instrument === 'barbell' && set.loadKg !== undefined && set.loadKg > 0)) {
        const eligible = { value: set.value, loadKg: instrument === 'barbell' ? set.loadKg : undefined,
          estimate: instrument === 'barbell' ? estimateStrengthMax(set) : undefined };
        point.working.push(eligible);
        if (!point.best || (eligible.loadKg ?? 0) > (point.best.loadKg ?? 0)
          || (eligible.loadKg === point.best.loadKg && eligible.value > point.best.value)) point.best = eligible;
        if (eligible.estimate !== undefined && (point.peakEstimate?.estimate ?? 0) < eligible.estimate) point.peakEstimate = eligible;
      }
    }
    if (set.loadKg !== undefined) {
      point.recordedLoad = point.recordedLoad === undefined ? set.loadKg
        : measurement === 'Assistance + reps' ? Math.min(point.recordedLoad, set.loadKg) : Math.max(point.recordedLoad, set.loadKg);
    }
    groups.set(id, point);
    sets.push({ exerciseId, type, totals });
  }
  if (!sets.length) return null;
  return { id: workout.id, date, totals: combinedStrengthTotals(sets.map(set => set.totals)), exercises: [...groups.values()], sets };
}

type MuscleInfo = { primary: readonly string[]; secondary: readonly string[] };
export function strengthMuscleDistribution(projects: readonly GymProjection[], muscles: ReadonlyMap<string, MuscleInfo>) {
  const grouped = new Map<string, { name: string; primarySets: number; secondarySets: number; primaryVolume: number; secondaryVolume: number }>();
  for (const project of projects) for (const set of project.sets) {
    if (set.type === 'Warm-up') continue;
    const mapped = muscles.get(set.exerciseId);
    const primary = [...new Set(mapped?.primary.length ? mapped.primary : ['Unclassified'])];
    const secondary = [...new Set(mapped?.secondary)].filter(item => !primary.includes(item));
    for (const [names, kind] of [[primary, 'primary'], [secondary, 'secondary']] as const) {
      for (const name of names) {
        const row = grouped.get(name) ?? { name, primarySets: 0, secondarySets: 0, primaryVolume: 0, secondaryVolume: 0 };
        row[`${kind}Sets`] += 1 / names.length;
        row[`${kind}Volume`] += (set.totals.metrics.kgReps ?? 0) / names.length;
        grouped.set(name, row);
      }
    }
  }
  return [...grouped.values()].sort((a, b) => b.primarySets - a.primarySets || b.secondarySets - a.secondarySets || a.name.localeCompare(b.name));
}

export function groupStrengthWorkouts(projects: readonly GymProjection[], interval: 'week' | 'month') {
  const groups = new Map<string, GymProjection[]>();
  for (const project of projects) {
    const number = dayNumber(project.date);
    const label = interval === 'week' ? localDate(number - isoWeekday(number) + 1) : project.date.slice(0, 7);
    const group = groups.get(label) ?? [];
    group.push(project);
    groups.set(label, group);
  }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([label, workouts]) =>
    ({ label, workouts: workouts.length, totals: combinedStrengthTotals(workouts.map(workout => workout.totals)) }));
}

export type StrengthRecord = { kind: 'Load' | 'Estimated 1RM' | 'Reps'; value: number; date: string; workoutId: string; set: WorkingSet };
const median = (three: number[]) => [...three].sort((a, b) => a - b)[1];
export function compareStrengthExercise(points: readonly ExercisePoint[]) {
  const cohort = points[0]?.id;
  const sequence = points.filter(point => point.id === cohort)
    .sort((a, b) => a.date.localeCompare(b.date) || a.startedAt.localeCompare(b.startedAt) || a.workoutId.localeCompare(b.workoutId));
  const records: StrengthRecord[] = [];
  const best = new Map<StrengthRecord['kind'], number>();
  const daily = new Map<string, number>();
  for (const point of sequence) {
    const entry = (kind: StrengthRecord['kind'], value: number | undefined, set: WorkingSet | undefined) => {
      if (value === undefined || !set || value <= (best.get(kind) ?? 0)) return;
      best.set(kind, value);
      records.push({ kind, value, set, date: point.date, workoutId: point.workoutId });
    };
    entry('Load', point.best?.loadKg, point.best);
    entry('Estimated 1RM', point.peakEstimate?.estimate, point.peakEstimate);
    if (point.method === 'bodyweight') entry('Reps', point.best?.value, point.best);
    const value = point.method === 'bodyweight' ? point.best?.value : point.peakEstimate?.estimate;
    if (value !== undefined) daily.set(point.date, Math.max(value, daily.get(point.date) ?? 0));
  }
  const days = [...daily.entries()];
  let trend: 'Improving' | 'Stable' | 'Declining' | 'Insufficient data' = 'Insufficient data';
  if (days.length >= 6 && dayNumber(days.at(-1)![0]) - dayNumber(days[0][0]) >= 14) {
    const first = median(days.slice(0, 3).map(([, value]) => value));
    const latest = median(days.slice(-3).map(([, value]) => value));
    const tolerance = Math.max(sequence[0]?.method === 'bodyweight' ? 1 : 0, first * 0.05);
    trend = latest - first > tolerance ? 'Improving' : first - latest > tolerance ? 'Declining' : 'Stable';
  }
  return { records: records.reverse(), trend, qualifiedDays: days.length };
}
