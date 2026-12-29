import type { ImportedWorkout } from '../../apps/backend/src/intervals';
import { planSportLabels } from './activePlan';
import { dateKey, folkDance, workoutStatus, type TrainingEntry } from '../journal';

export function workoutStart(workout: TrainingEntry) {
  const value = workout.startedAt ?? workout.imported?.started_at;
  return value && Number.isFinite(Date.parse(value)) ? value : undefined;
}

const importedSports: Readonly<Record<string, string>> = {
  ...planSportLabels, RUN_INDOOR: 'Run', FOLK_DANCE: 'Folk dance', OTHER: 'Other',
};

export function importedWorkoutEntry(workout: ImportedWorkout): TrainingEntry {
  return { id: 'intervals/' + workout.id, day: workout.local_date, sport: importedSports[workout.sport] ?? 'Other', imported: workout, cloudSessionId: workout.cloudSessionId };
}

export function completedWorkoutHistory(entries: readonly TrainingEntry[], today: string, now = Date.now()) {
  const timed: { entry: TrainingEntry; time: number }[] = [], dateOnly: TrainingEntry[] = [];
  for (const entry of entries) {
    if (entry.sport === folkDance || workoutStatus(entry) !== 'Completed' || entry.cloud || entry.day > today) continue;
    const startedAt = workoutStart(entry);
    if (!startedAt) dateOnly.push(entry);
    else {
      const time = Date.parse(startedAt);
      if (time <= now) timed.push({ entry, time });
    }
  }
  timed.sort((a, b) => b.time - a.time || a.entry.id.localeCompare(b.entry.id));
  dateOnly.sort((a, b) => b.day.localeCompare(a.day) || a.id.localeCompare(b.id));
  const history: TrainingEntry[] = [];
  let untimed = 0;
  for (const { entry } of timed) {
    // A date-only entry cannot outrank a recorded time on the same day.
    while (dateOnly[untimed] && dateOnly[untimed].day > entry.day) history.push(dateOnly[untimed++]);
    history.push(entry);
  }
  return history.concat(dateOnly.slice(untimed));
}

export function enteredWorkoutStart(day: string, time: string) {
  if (!time) return undefined;
  const raw = day + 'T' + time;
  const date = new Date(raw);
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time) || !Number.isFinite(date.getTime()) || date.getTime() > Date.now()
    || dateKey(date) !== day || workoutClock(date) !== time) throw new RangeError('Enter a valid start time at or before now.');
  return date.toISOString();
}

export function workoutClock(date: Date) {
  return String(date.getHours()).padStart(2, '0') + ':' + String(date.getMinutes()).padStart(2, '0');
}

const dayFormat = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' });
const dayTimeFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export function workoutWhen(workout: TrainingEntry, recordedLocal?: string) {
  if (recordedLocal && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(recordedLocal)) {
    return dayFormat.format(Date.parse(recordedLocal.slice(0, 10))) + ' · ' + recordedLocal.slice(11, 16);
  }
  const start = workoutStart(workout);
  if (start) {
    const parts = dayTimeFormat.formatToParts(Date.parse(start));
    const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(value => value.type === type)?.value ?? '';
    return [part('day'), part('month'), part('year')].join(' ') + ' · ' + part('hour') + ':' + part('minute');
  }
  return dayFormat.format(Date.parse(workout.day));
}