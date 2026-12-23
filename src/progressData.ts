import { workoutStatus, type TrainingEntry } from './journal';

export const periods = [1, 3, 6, 12] as const;
export const periodKey = 'forth.progress.range';
export type Period = typeof periods[number];
export type Point = { day: string; value: number };
export type { ImportedRecovery as RecoveryDay } from '../apps/backend/src/intervals';
const dayMs = 86_400_000;

export function periodStart(today: string, months: Period) {
  const end = new Date(today + 'T00:00:00Z');
  const target = new Date(end);
  target.setUTCDate(1);
  target.setUTCMonth(target.getUTCMonth() - months);
  const last = new Date(target);
  last.setUTCMonth(last.getUTCMonth() + 1, 0);
  target.setUTCDate(Math.min(end.getUTCDate(), last.getUTCDate()));
  if (months === 12) target.setUTCDate(target.getUTCDate() + 1);
  return target.toISOString().slice(0, 10);
}

export function bucketTotals(rows: Point[], start: string, end: string) {
  const first = Date.parse(start);
  const length = Math.round((Date.parse(end) - first) / dayMs) + 1;
  const size = length <= 100 ? 7 : 28;
  const buckets = Array.from({ length: Math.ceil(length / size) }, (_, index) => ({
    day: new Date(first + index * size * dayMs).toISOString().slice(0, 10), value: 0, samples: 0,
  }));
  for (const row of rows) {
    const bucket = buckets[Math.floor((Date.parse(row.day) - first) / dayMs / size)];
    if (!bucket) continue;
    bucket.value += row.value;
    bucket.samples++;
  }
  return buckets.filter(bucket => bucket.samples).map(({ day, value }) => ({ day, value }));
}

export function progressWorkouts(entries: readonly TrainingEntry[], start: string, today: string) {
  const completed = entries.filter(entry => entry.day >= start && entry.day <= today && workoutStatus(entry) === 'Completed');
  const volume: Point[] = [], load: Point[] = [], pace: Point[] = [], efficiency: Point[] = [];
  const runs: { entry: TrainingEntry; distance: number; pace: number | null }[] = [];
  for (const entry of completed) {
    const row = entry.imported;
    if (!row) continue;
    if (row.moving_s != null && row.moving_s > 0) volume.push({ day: entry.day, value: row.moving_s / 60 });
    if (row.providerLoad != null) load.push({ day: entry.day, value: row.providerLoad });
    if ((row.sport !== 'RUN_OUTDOOR' && row.sport !== 'RUN_INDOOR') || !row.distance_m || row.distance_m < 1000) continue;
    const seconds = row.moving_s && row.moving_s > 0 ? row.moving_s : null;
    runs.push({ entry, distance: row.distance_m, pace: seconds === null ? null : seconds / (row.distance_m / 1000) });
    if (!seconds || row.sport !== 'RUN_OUTDOOR') continue;
    pace.push({ day: entry.day, value: seconds / (row.distance_m / 1000) });
    if (row.avg_hr_bpm && row.avg_hr_bpm > 0) efficiency.push({
      day: entry.day, value: row.distance_m / (seconds / 60) / row.avg_hr_bpm,
    });
  }
  return { completed, volume, load, pace, efficiency, runs };
}

export function recordedCheckins(keys: readonly string[], prefix: string, get: (key: string) => string | null, start: string, today: string) {
  const counts = new Map<string, number>();
  for (const key of keys) {
    if (!key.startsWith(prefix)) continue;
    const day = key.slice(prefix.length, prefix.length + 10);
    if (day >= start && day <= today && get(key) === '1') counts.set(day, (counts.get(day) ?? 0) + 1);
  }
  return counts;
}