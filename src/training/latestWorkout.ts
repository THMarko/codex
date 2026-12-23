import { dateKey, workoutStatus, type TrainingEntry } from '../journal';

export function workoutStart(workout: TrainingEntry) {
  const value = workout.imported?.started_at ?? workout.startedAt;
  return value && Number.isFinite(Date.parse(value)) ? value : undefined;
}

export function latestCompletedWorkout(entries: readonly TrainingEntry[], today: string, now = Date.now()) {
  let timed: TrainingEntry | undefined;
  let time = -Infinity;
  let dateOnly: TrainingEntry | undefined;
  for (const entry of entries) {
    if (workoutStatus(entry) !== 'Completed' || entry.cloud || entry.day > today) continue;
    const start = workoutStart(entry);
    if (start) {
      const instant = Date.parse(start);
      if (instant <= now && (instant > time || (instant === time && entry.id < timed!.id))) {
        time = instant;
        timed = entry;
      }
    } else if (!dateOnly || entry.day > dateOnly.day || (entry.day === dateOnly.day && entry.id < dateOnly.id)) {
      dateOnly = entry;
    }
  }
  // Old manual workouts may only have a date. A same-day unknown hour cannot outrank a recorded start.
  return dateOnly && (!timed || dateOnly.day > timed.day) ? dateOnly : timed;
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