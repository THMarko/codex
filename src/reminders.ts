import { addLocalDays, dateKey, type TrainingEntry, workoutStatus } from './journal';
import type { ActivePlan } from './training/activePlan';

export const reminderPreferencesKey = 'forth.notifications.preferences';
export const defaultReminders = { workouts: true, vitamins: true, habits: false, habitTime: '18:00', quietStart: '22:00', quietEnd: '07:00' };
export type ReminderSettings = typeof defaultReminders;
export type Reminder = { id: string; at: string; text: string; destination: 'Calendar' | 'Lifestyle'; day: string };
export const localTime = (now: Date) => String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');

export function quietTime(time: string, start: string, end: string) {
  if (start === end) return false;
  return start < end ? time >= start && time < end : time >= start || time < end;
}

export function workoutReminders(day: string, entries: TrainingEntry[], plan: ActivePlan | null): Reminder[] {
  const tomorrow = dateKey(addLocalDays(new Date(day + 'T12:00:00'), 1));
  return entries.flatMap(entry => {
    if (workoutStatus(entry) !== 'Scheduled' || (entry.day !== day && entry.day !== tomorrow)) return [];
    // A local journal workout has no plan link. Skip its reminder after a same-day completion in that sport.
    if (!entry.cloud && entries.some(row => row.day === entry.day && row.sport === entry.sport && workoutStatus(row) === 'Completed')) return [];
    const workout = plan?.sessions.find(session => entry.cloudSessionId === session.id)?.workout;
    const demanding = workout?.role === 'LONG' || workout?.role === 'INTERVAL' || workout?.role === 'TEMPO';
    const prep = demanding ? ' Review the session and plan your usual carbohydrate intake before it.' : '';
    const name = entry.cloudTitle || entry.sport;
    return [{
      id: entry.id + ':' + entry.day + ':' + day,
      at: entry.day === day ? '08:00' : '18:00',
      text: name + (entry.day === day ? ' is scheduled today.' : ' is scheduled tomorrow.') + prep,
      destination: 'Calendar', day: entry.day,
    }];
  });
}
