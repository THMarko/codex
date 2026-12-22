import { sports } from './journal';
import { userStorage } from './sync/storage';

export const goalPrefix = 'forth.training-goal.';
export const priorities = ['High', 'Medium', 'Low'] as const;
export const goalSports = sports;
type Priority = typeof priorities[number];
export type Goal = { id: string; name: string; sport: string; priority: Priority };

export function isPriority(value: unknown): value is Priority {
  return priorities.some(priority => priority === value);
}

export function readGoal(id: string): Goal | null {
  const raw = userStorage.getItem(id);
  if (!raw) return null;
  let item;
  try { item = JSON.parse(raw); } catch { return null; }
  return typeof item?.name === 'string' && item.name.trim() && goalSports.includes(item.sport) && isPriority(item.priority)
    ? { id, name: item.name, sport: item.sport, priority: item.priority } : null;
}

export function readGoals() {
  return userStorage.keys().filter(key => key.startsWith(goalPrefix)).sort().map(readGoal).filter(goal => goal !== null);
}
