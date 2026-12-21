import { compareText, dayNumber, localDate } from './dates';

type BenchmarkSample = { date: string; value: number; quality: 'HIGH' | 'MEDIUM' | 'LOW' | 'UNKNOWN' };

export type FitnessBenchmark = {
  sport: string;
  priority: number;
  baselineEndDate: string;
  baseline: readonly BenchmarkSample[];
  current: readonly BenchmarkSample[];
  approvedTarget?: number | null;
};

export type ConsistencySession = {
  id: string;
  date: string;
  approvedBeforeDue: boolean;
  status: 'DONE' | 'CONFIRMED_MISSED' | 'UNKNOWN' | 'EXEMPT';
};

export type SleepNight = { date: string; durationS: number | null; targetS: number | null };
export type ApprovedRestDay = { date: string; status: 'ALIGNED' | 'CONFIRMED_CONFLICT' | 'UNKNOWN' };
type HabitBucket = { startDate: string; endDate: string; target: number; confirmed: number; unknown: number };
export type LifestyleHabit = { id: string; category: string; buckets: readonly HabitBucket[] };

export type ScoreInput = {
  asOfDate: string;
  protocolId: string;
  fitness?: readonly FitnessBenchmark[];
  sessions?: readonly ConsistencySession[];
  sleep?: readonly SleepNight[];
  approvedRestDays?: readonly ApprovedRestDay[];
  habits?: readonly LifestyleHabit[];
};

const weights = { fitness: 30, consistency: 25, recovery: 20, lifestyle: 25 } as const;
type ComponentName = keyof typeof weights;
type Component = { value: number | null; coverage: number };
export type ScoreSnapshot = {
  asOfDate: string;
  startDate: string;
  endDate: string;
  protocolId: string;
  status: 'AVAILABLE' | 'COLLECTING_DATA';
  value: number | null;
  effectiveCoverage: number;
  includedWeight: number;
  components: Record<ComponentName, Component>;
  missing: ComponentName[];
  partial: boolean;
  evidenceMask: {
    fitnessSports: string[];
    recovery: 'NONE' | 'SLEEP' | 'SLEEP_AND_REST';
    lifestyleHabits: string[];
  };
};

type Window = { start: number; end: number };

const spanDays = 28;

function inWindow(date: string, window: Window) {
  const day = dayNumber(date);
  return window.start <= day && day <= window.end;
}

function median(values: readonly number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const center = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[center] : sorted[center - 1] / 2 + sorted[center] / 2;
}

function benchmarkMedian(samples: readonly BenchmarkSample[], window: Window): number | null {
  const perDay = new Map<number, number[]>();
  for (const sample of samples) {
    if (sample.quality !== 'HIGH' || !Number.isFinite(sample.value) || sample.value <= 0 || !inWindow(sample.date, window)) continue;
    const day = dayNumber(sample.date);
    const values = perDay.get(day) ?? [];
    values.push(sample.value);
    perDay.set(day, values);
  }
  const days = [...perDay.keys()].sort((a, b) => a - b);
  if (days.length < 3 || days.at(-1)! - days[0] < 7) return null;
  return median([...perDay.values()].map(median));
}

function fitnessScore(benchmarks: readonly FitnessBenchmark[], window: Window) {
  const seen = new Set<string>();
  const contributingSports: string[] = [];
  let weighted = 0;
  let possible = 0;
  let observed = 0;
  for (const benchmark of [...benchmarks].sort((a, b) => compareText(a.sport, b.sport))) {
    if (!benchmark.sport || seen.has(benchmark.sport)) throw new RangeError('Use one approved benchmark per sport.');
    if (!Number.isInteger(benchmark.priority) || benchmark.priority < 1 || benchmark.priority > 5) {
      throw new RangeError('Benchmark priority must be from 1 to 5.');
    }
    seen.add(benchmark.sport);
    possible += benchmark.priority;
    const end = dayNumber(benchmark.baselineEndDate);
    if (end < spanDays - 1 + dayNumber('0001-01-01') || end >= window.start) continue;
    const baseline = benchmarkMedian(benchmark.baseline, { start: end - spanDays + 1, end });
    const current = benchmarkMedian(benchmark.current, window);
    if (baseline === null || current === null) continue;
    const approvedSpan = benchmark.approvedTarget == null ? 0 : benchmark.approvedTarget / baseline - 1;
    const span = Number.isFinite(approvedSpan) && approvedSpan > 0 ? approvedSpan : 0.10;
    const change = current / baseline - 1;
    const score = Math.max(0, Math.min(100, 50 + 50 * change / span));
    weighted += score * benchmark.priority;
    observed += benchmark.priority;
    contributingSports.push(benchmark.sport);
  }
  const valid = observed > 0 && observed * 2 >= possible;
  return { value: valid ? weighted / observed : null, coverage: possible ? observed / possible : 0,
    contributingSports: valid ? contributingSports : [] };
}

function consistencyScore(sessions: readonly ConsistencySession[], window: Window): Component {
  const statuses = new Map<string, ConsistencySession['status']>();
  for (const session of sessions) {
    if (!session.approvedBeforeDue || session.status === 'EXEMPT' || !inWindow(session.date, window)) continue;
    if (!session.id) throw new RangeError('A scored session needs a stable logical ID.');
    const previous = statuses.get(session.id);
    statuses.set(session.id, previous === undefined || previous === session.status ? session.status : 'UNKNOWN');
  }
  const results = [...statuses.values()];
  const done = results.filter(status => status === 'DONE').length;
  const known = done + results.filter(status => status === 'CONFIRMED_MISSED').length;
  return { value: known >= 3 && known * 4 >= results.length * 3 ? 100 * done / known : null,
    coverage: results.length ? known / results.length : 0 };
}

function sleepScore(nights: readonly SleepNight[], window: Window): Component {
  const byDate = new Map<string, number | null>();
  for (const { date, durationS, targetS } of nights) {
    if (!inWindow(date, window) || durationS === null || targetS === null || !Number.isFinite(durationS)
      || !Number.isFinite(targetS) || durationS < 0 || targetS <= 0) continue;
    const value = Math.min(1, durationS / targetS);
    const previous = byDate.get(date);
    byDate.set(date, previous === undefined || previous === value ? value : null);
  }
  const ratios = [...byDate.entries()].sort(([a], [b]) => compareText(a, b)).map(([, ratio]) => ratio)
    .filter(ratio => ratio !== null);
  return { value: ratios.length >= 20 ? 100 * ratios.reduce((total, ratio) => total + ratio, 0) / ratios.length : null,
    coverage: ratios.length / spanDays };
}

function restScore(days: readonly ApprovedRestDay[], window: Window): Component {
  const statuses = new Map<string, ApprovedRestDay['status']>();
  for (const { date, status } of days) {
    if (!inWindow(date, window)) continue;
    const previous = statuses.get(date);
    statuses.set(date, previous === undefined || previous === status ? status : 'UNKNOWN');
  }
  const values = [...statuses.values()];
  const aligned = values.filter(status => status === 'ALIGNED').length;
  const known = aligned + values.filter(status => status === 'CONFIRMED_CONFLICT').length;
  return { value: known >= 3 && known * 4 >= values.length * 3 ? 100 * aligned / known : null,
    coverage: values.length ? known / values.length : 0 };
}

function recoveryScore(nights: readonly SleepNight[], days: readonly ApprovedRestDay[], window: Window) {
  const sleep = sleepScore(nights, window);
  const rest = restScore(days, window);
  if (sleep.value === null) return { value: null, coverage: 0.7 * sleep.coverage, mask: 'NONE' as const };
  if (rest.value === null) return { ...sleep, coverage: 0.7 * sleep.coverage, mask: 'SLEEP' as const };
  return { value: 0.7 * sleep.value + 0.3 * rest.value,
    coverage: 0.7 * sleep.coverage + 0.3 * rest.coverage, mask: 'SLEEP_AND_REST' as const };
}

function habitScore(habit: LifestyleHabit, window: Window): Component {
  const buckets = [...habit.buckets].sort((a, b) => compareText(a.startDate, b.startDate));
  let previousEnd = -Infinity;
  let targetSum = 0;
  let resolved = 0;
  let resolvedTarget = 0;
  let credited = 0;
  for (const bucket of buckets) {
    const start = dayNumber(bucket.startDate);
    const end = dayNumber(bucket.endDate);
    if (end < start) throw new RangeError('Invalid habit bucket dates.');
    if (start < window.start || end > window.end) continue;
    if (start <= previousEnd) throw new RangeError('Habit buckets in a score window must not overlap.');
    previousEnd = end;
    const { target, confirmed, unknown } = bucket;
    if (![target, confirmed, unknown].every(value => Number.isSafeInteger(value) && value >= 0) || target === 0) {
      throw new RangeError('Invalid habit target or counts.');
    }
    targetSum += target;
    const lower = Math.min(confirmed, target);
    const upper = Math.min(confirmed + unknown, target);
    if (lower !== upper) continue;
    resolved++;
    resolvedTarget += target;
    credited += lower;
  }
  return { value: resolved >= 2 && resolvedTarget * 4 >= targetSum * 3 ? 100 * credited / resolvedTarget : null,
    coverage: targetSum ? resolvedTarget / targetSum : 0 };
}

function lifestyleScore(habits: readonly LifestyleHabit[], window: Window) {
  const seen = new Set<string>();
  const categories = new Map<string, Component[]>();
  const contributingHabits: string[] = [];
  for (const habit of [...habits].sort((a, b) => compareText(a.category, b.category) || compareText(a.id, b.id))) {
    if (!habit.id || !habit.category || seen.has(habit.id)) throw new RangeError('Each scored habit needs a unique ID and a category.');
    seen.add(habit.id);
    const result = habitScore(habit, window);
    const category = categories.get(habit.category) ?? [];
    category.push(result);
    categories.set(habit.category, category);
    if (result.value !== null) contributingHabits.push(JSON.stringify([habit.category, habit.id]));
  }
  let validCategories = 0;
  let total = 0;
  let coverage = 0;
  for (const category of categories.values()) {
    const valid = category.filter(item => item.value !== null);
    if (!valid.length) continue;
    validCategories++;
    total += valid.reduce((sum, item) => sum + item.value!, 0) / valid.length;
    coverage += valid.reduce((sum, item) => sum + item.coverage, 0) / category.length;
  }
  const valid = validCategories > 0 && validCategories * 2 >= categories.size;
  return { value: valid ? total / validCategories : null, coverage: categories.size ? coverage / categories.size : 0,
    contributingHabits: valid ? contributingHabits : [] };
}

export function computeForthScore(input: ScoreInput): ScoreSnapshot {
  if (!input.protocolId.trim()) throw new RangeError('A score protocol ID is required.');
  const asOf = dayNumber(input.asOfDate);
  const window = { start: asOf - spanDays, end: asOf - 1 };
  const startDate = localDate(window.start);
  const endDate = localDate(window.end);
  const { contributingSports, ...fitness } = fitnessScore(input.fitness ?? [], window);
  const consistency = consistencyScore(input.sessions ?? [], window);
  const { mask: recoveryMask, ...recovery } = recoveryScore(input.sleep ?? [], input.approvedRestDays ?? [], window);
  const { contributingHabits, ...lifestyle } = lifestyleScore(input.habits ?? [], window);
  const components = { fitness, consistency, recovery, lifestyle };
  const missing: ComponentName[] = [];
  let includedPoints = 0;
  let effectivePoints = 0;
  let weightedValue = 0;
  for (const name of Object.keys(weights) as ComponentName[]) {
    const { value, coverage } = components[name];
    if (value === null) {
      missing.push(name);
      continue;
    }
    const weight = weights[name];
    includedPoints += weight;
    effectivePoints += weight * coverage;
    weightedValue += weight * value;
  }
  const available = missing.length <= 1 && includedPoints >= 70 && effectivePoints >= 60 - 1e-9;
  return { asOfDate: input.asOfDate, startDate, endDate, protocolId: input.protocolId,
    components, missing, status: available ? 'AVAILABLE' : 'COLLECTING_DATA',
    value: available ? Math.round(weightedValue / includedPoints) : null,
    effectiveCoverage: effectivePoints / 100, includedWeight: includedPoints / 100,
    partial: missing.length > 0 || recoveryMask === 'SLEEP' || fitness.coverage < 1 || lifestyle.coverage < 1,
    evidenceMask: { fitnessSports: contributingSports, recovery: recoveryMask, lifestyleHabits: contributingHabits } };
}

export function comparableScoreDelta(current: ScoreSnapshot, previous: ScoreSnapshot): number | null {
  if (current.value === null || previous.value === null || current.asOfDate <= previous.asOfDate
    || current.protocolId !== previous.protocolId || current.partial !== previous.partial
    || current.missing.join(',') !== previous.missing.join(',')
    || JSON.stringify(current.evidenceMask) !== JSON.stringify(previous.evidenceMask)) return null;
  if (Math.abs(current.effectiveCoverage - previous.effectiveCoverage) > 0.05 + 1e-9) return null;
  for (const name of Object.keys(weights) as ComponentName[]) {
    if (current.components[name].value !== null
      && Math.abs(current.components[name].coverage - previous.components[name].coverage) > 0.05 + 1e-9) return null;
  }
  return current.value - previous.value;
}
