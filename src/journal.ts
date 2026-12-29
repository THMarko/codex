import { userStorage } from './sync/storage';

export const sports = ['Run', 'Walk', 'Hike', 'Strength training', 'Folk dance', 'Indoor cycling', 'Indoor swimming', 'Mobility', 'Other'];
export const folkDance = 'Folk dance';
export const workoutSports = sports.filter(sport => sport !== folkDance);
export const weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export const dancePrefix = 'forth.folk-dance.';
export type DancePlan = { defaults: string[]; dates: Map<string, boolean> };
import type { ImportedWorkout } from '../apps/backend/src/intervals';

export type TrainingEntry = { id: string; day: string; sport: string; startedAt?: string; scheduledTime?: string; planned?: boolean; skipped?: boolean; note?: string; cloud?: true; cloudTitle?: string; cloudSessionId?: string; imported?: ImportedWorkout; gym?: { setCount: number; elapsedS: number; synced: boolean; partial?: boolean }; completionRatio?: number };

export function workoutStatus(entry: TrainingEntry) {
  return entry.skipped ? 'Skipped' : entry.planned ? 'Scheduled' : 'Completed';
}

export function readDancePlan(): DancePlan {
  const dates = new Map<string, boolean>();
  for (const key of userStorage.keys()) {
    if (!key.startsWith(dancePrefix)) continue;
    const day = key.slice(dancePrefix.length);
    if (/^\d{4}-\d{2}-\d{2}$/.test(day)) {
      const value = userStorage.getItem(key);
      if (value === '1' || value === '0') dates.set(day, value === '1');
    }
  }
  return { dates, defaults: weekdays.filter(name => userStorage.getItem(dancePrefix + name) === '1') };
}

export function hasScheduledDance(day: string, today: string, weekday: string, plan: DancePlan) {
  return plan.dates.get(day) ?? (day >= today && plan.defaults.includes(weekday));
}

export function dateKeyInTimeZone(date: Date, timeZone?: string) {
  if (timeZone) {
    return new Intl.DateTimeFormat('sv-SE', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(date);
  }
  return dateKey(date);
}

export function dateKey(date: Date) {
  return [String(date.getFullYear()).padStart(4, '0'), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}

export function addLocalDays(date: Date, count: number) {
  const next = new Date(date);
  next.setDate(next.getDate() + count);
  return next;
}

export function nextWorkout(today: string, entries: TrainingEntry[], dancePlan: DancePlan) {
  let next: { day: string; sport: string } | undefined;
  for (const entry of entries) {
    if (entry.planned && entry.day >= today && (!next || entry.day < next.day)) next = entry;
  }
  let danceDate: string | undefined;
  for (const [day, enabled] of dancePlan.dates) {
    if (enabled && day >= today && (!danceDate || day < danceDate)) danceDate = day;
  }
  const now = new Date(today + 'T12:00:00');
  const weekday = (now.getDay() + 6) % 7;
  for (const name of dancePlan.defaults) {
    let candidate = addLocalDays(now, (weekdays.indexOf(name) - weekday + 7) % 7);
    while (dancePlan.dates.get(dateKey(candidate)) === false) candidate = addLocalDays(candidate, 7);
    const day = dateKey(candidate);
    if (!danceDate || day < danceDate) danceDate = day;
  }
  return danceDate && (!next || danceDate < next.day) ? { day: danceDate, sport: 'Folk dance' } : next;
}
