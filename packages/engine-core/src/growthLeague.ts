import { dayNumber, isoWeekday, localDate } from './dates';
import { projectGymWorkout } from './strengthAnalytics';
import type { LeagueEntry, LeaguePeriod } from '../../user-sync/src/togetherPrograms';
import type { WorkoutDraft } from '../../user-sync/src/workoutSession';
import { gymSetKey } from '../../user-sync/src/gymSet';

export const growthLeaguePolicy = {
  version: 'growth-1', baselineDays: 21, baselineExposures: 3, currentExposures: 2,
  weights: { strength: .4, consistency: .25, capacity: .2, goal: .15 },
  strengthCap: .125, capacityCap: .2,
} as const;
type Score = Pick<LeagueEntry, 'status' | 'score' | 'components'>;

export function leagueWindow(now: string, period: LeaguePeriod, previous: boolean) {
  const today = dayNumber(now.slice(0, 10));
  if (period === 'week') {
    const start = today - isoWeekday(today) + 1 - (previous ? 7 : 0);
    return { starts: localDate(start), endsBefore: localDate(start + 7), baselineFrom: localDate(start - growthLeaguePolicy.baselineDays) };
  }
  const date = new Date(now);
  date.setUTCDate(1);
  if (previous) date.setUTCMonth(date.getUTCMonth() - 1);
  const starts = date.toISOString().slice(0, 10);
  date.setUTCMonth(date.getUTCMonth() + 1);
  return { starts, endsBefore: date.toISOString().slice(0, 10),
    baselineFrom: localDate(dayNumber(starts) - growthLeaguePolicy.baselineDays) };
}

type Session = Pick<WorkoutDraft, 'id' | 'startedAt' | 'finishedAt' | 'status' | 'gymWorkout' | 'gymSets' | 'gymFinish' | 'gymAdjustments' | 'timeZone'>;
type Exposure = { date: string; estimate: number; capacity: number; load: number };

function ordered(workouts: readonly Session[]) {
  return [...workouts].sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.id.localeCompare(b.id));
}

function firstPerDay(workouts: readonly Session[]) {
  const days = new Set<string>();
  return ordered(workouts).filter(workout => {
    const day = workout.startedAt.slice(0, 10);
    if (days.has(day) || workout.status !== 'completed' || !workout.gymSets?.length || !workout.finishedAt) return false;
    days.add(day);
    return true;
  });
}

function exposures(workouts: readonly Session[]) {
  const groups = new Map<string, Exposure[]>();
  for (const workout of firstPerDay(workouts)) {
    const linked = new Set(workout.gymSets?.flatMap(set => set.supersetWith ? [gymSetKey(set.supersetWith)] : []));
    const projection = projectGymWorkout({
      ...workout, title: '', notes: '', timeZone: 'UTC',
      gymSets: workout.gymSets?.filter(set => !set.extra && !set.replacement && !set.supersetWith && !linked.has(gymSetKey(set))),
    });
    for (const point of projection?.exercises ?? []) {
      // Use the first valid working set, preventing more working sets from buying a better score.
      const set = point.working.find(item => item.value >= 4 && item.estimate !== undefined && item.loadKg !== undefined);
      if (!set || set.estimate === undefined || set.loadKg === undefined) continue;
      const entries = groups.get(point.id) ?? [];
      entries.push({ date: projection!.date, estimate: set.estimate, capacity: set.value, load: set.loadKg });
      groups.set(point.id, entries);
    }
  }
  return groups;
}

function center(values: readonly number[]) {
  const data = [...values].sort((a, b) => a - b);
  return (data[Math.floor((data.length - 1) / 2)] + data[Math.floor(data.length / 2)]) / 2;
}

function supportedCurrent(values: number[]) {
  return values.length === 2 ? Math.min(...values) : center(values);
}

const clamp = (value: number) => Math.min(1, Math.max(0, value));

export function growthScore(baseline: readonly Session[], work: readonly Session[], commitment: {
  weekly: number; goal: number;
}, window: { starts: string; endsBefore: string }): Score {
  const eligible = work.filter(session => session.gymFinish === 'advanced' && session.startedAt.slice(0, 10) >= window.starts
    && session.startedAt.slice(0, 10) < window.endsBefore);
  const quota = Math.min(dayNumber(window.endsBefore) - dayNumber(window.starts),
    Math.ceil((dayNumber(window.endsBefore) - dayNumber(window.starts)) * commitment.weekly / 7));
  const weekCounts = new Map<number, number>();
  const credited = firstPerDay(eligible).filter(session => {
    const day = dayNumber(session.startedAt.slice(0, 10));
    const week = day - isoWeekday(day) + 1;
    const count = weekCounts.get(week) ?? 0;
    if (count >= commitment.weekly) return false;
    weekCounts.set(week, count + 1);
    return true;
  }).slice(0, quota);
  const before = exposures(baseline);
  const current = exposures(credited);
  const strength: number[] = [];
  const capacity: number[] = [];
  let calibrated = false;
  for (const [id, observations] of before) {
    if (observations.length < growthLeaguePolicy.baselineExposures || dayNumber(observations.at(-1)!.date) - dayNumber(observations[0].date) < 7) continue;
    const level = center(observations.map(item => item.estimate));
    if (level < 2 || observations.some(item => item.estimate < level * .75 || item.estimate > level * 1.25)) continue;
    calibrated = true;
    const attempts = current.get(id) ?? [];
    if (attempts.length < growthLeaguePolicy.currentExposures) continue;
    const supported = supportedCurrent(attempts.map(item => item.estimate));
    if (supported > level * 1.35 || supported < level * .65) continue;
    const byLoad = new Map<number, number[]>();
    for (const set of observations) byLoad.set(set.load, [...(byLoad.get(set.load) ?? []), set.capacity]);
    const anchor = [...byLoad.entries()].sort((a, b) => b[1].length - a[1].length || b[0] - a[0])[0];
    const equivalent = attempts.filter(item => item.load === anchor[0]).map(item => item.capacity);
    if (anchor[1].length < 2 || equivalent.length < 2) continue;
    strength.push((supported - level) / level);
    const reps = center(anchor[1]);
    capacity.push((supportedCurrent(equivalent) - reps) / reps);
  }
  if (!calibrated) return { status: 'Calibrating' };
  if (!strength.length || !capacity.length || !quota) return { status: 'Insufficient data' };
  const improvement = center(strength);
  const components = {
    strength: Math.round(clamp(improvement / growthLeaguePolicy.strengthCap) * 100),
    consistency: Math.round(clamp(credited.length / quota) * 100),
    capacity: Math.round(clamp(center(capacity) / growthLeaguePolicy.capacityCap) * 100),
    goal: Math.round(clamp(improvement / (commitment.goal / 100)) * 100),
  };
  const score = Math.round(Object.entries(growthLeaguePolicy.weights).reduce((sum, [key, weight]) =>
    sum + components[key as keyof typeof components] * weight, 0) * 10) / 10;
  return { status: 'Scored', score, components };
}

export function rankGrowthLeague(entries: readonly Omit<LeagueEntry, 'rank'>[]): LeagueEntry[] {
  const sorted = [...entries].sort((a, b) => (b.score ?? -1) - (a.score ?? -1)
    || a.name.localeCompare(b.name, 'en') || a.id.localeCompare(b.id));
  let previous: number | undefined;
  let rank = 0;
  return sorted.map((entry, index) => {
    if (entry.score === undefined) return { ...entry, rank: null };
    if (entry.score !== previous) rank = index + 1;
    previous = entry.score;
    return { ...entry, rank };
  });
}
