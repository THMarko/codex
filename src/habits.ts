import { addLocalDays, dateKey } from './journal';
import { userStorage } from './sync/storage';

export type Habit = { id: string; name: string; weeklyTarget: number | null; archivedOn?: string; createdOn?: string };
type GoalChange = { monday: string; target: number | null };
type HabitDefinition = Habit & { goalChanges: GoalChange[] };
export const definitionPrefix = 'forth.habit-definition.';
export const completionPrefix = 'forth.habit.';
const customPrefix = 'custom:';
const defaults: HabitDefinition[] = ['Meditation', 'Reading', 'Supplements', 'Mobility']
  .map(name => ({ id: name, name, weeklyTarget: null, goalChanges: [] }));

function nameKey(name: string) {
  return name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

function isGoal(target: unknown): target is number | null {
  return target === null || (typeof target === 'number' && Number.isInteger(target) && target >= 1 && target <= 7);
}

function isGoalChange(change: unknown): change is GoalChange {
  return !!change && typeof change === 'object' && 'monday' in change && typeof change.monday === 'string'
    && /^\d{4}-\d{2}-\d{2}$/.test(change.monday) && 'target' in change && isGoal(change.target);
}

function mondayFor(day: string) {
  const date = new Date(day + 'T12:00:00');
  return addLocalDays(date, -((date.getDay() + 6) % 7));
}

function goalFor(habit: Pick<HabitDefinition, 'goalChanges' | 'weeklyTarget'>, monday: string) {
  const change = habit.goalChanges.filter(change => change.monday <= monday).at(-1);
  return change ? change.target : habit.weeklyTarget;
}

function readHabitDefinitions() {
  const habits = [...defaults];
  for (const key of userStorage.keys().filter(key => key.startsWith(definitionPrefix)).sort()) {
    const raw = userStorage.getItem(key);
    if (!raw) continue;
    let item;
    try { item = JSON.parse(raw); } catch { continue; }
    if (!item || typeof item.name !== 'string' || !item.name.trim() || !isGoal(item.weeklyTarget)) continue;
    const goalChanges: GoalChange[] = Array.isArray(item.goalChanges) ? item.goalChanges
      .filter(isGoalChange)
      .sort((a: GoalChange, b: GoalChange) => a.monday.localeCompare(b.monday)) : [];
    habits.push({ id: customPrefix + key.slice(definitionPrefix.length), name: item.name, weeklyTarget: item.weeklyTarget, goalChanges, archivedOn: item.archivedOn, createdOn: item.createdOn });
  }
  return habits;
}

export function saveHabit(name: string, weeklyTarget: number | null, today: string, original?: Habit) {
  const label = name.trim().replace(/\s+/g, ' ');
  if (!nameKey(label) || label.length > 150) throw new Error('Enter a habit name.');
  if (!isGoal(weeklyTarget)) throw new Error('Choose between 1 and 7 days per week.');
  const habits = readHabitDefinitions();
  if (habits.some(habit => !habit.archivedOn && habit.id !== original?.id && nameKey(habit.name) === nameKey(label))) {
    throw new Error('A habit with this name already exists.');
  }
  if (!original) {
    const key = definitionPrefix + nameKey(label);
    const availableKey = userStorage.getItem(key) === null ? key : definitionPrefix + crypto.randomUUID();
    userStorage.setItem(availableKey, JSON.stringify({ name: label, weeklyTarget, createdOn: today }));
    return;
  }
  const stored = habits.find(habit => habit.id === original.id && habit.id.startsWith(customPrefix));
  const monday = dateKey(mondayFor(today));
  if (!stored || stored.archivedOn || stored.name !== original.name || goalFor(stored, monday) !== original.weeklyTarget) {
    throw new Error('This habit changed elsewhere. Reopen it to edit the latest version.');
  }
  const goalChanges = stored.goalChanges.filter(change => change.monday !== monday);
  if (weeklyTarget !== goalFor({ ...stored, goalChanges }, monday)) goalChanges.push({ monday, target: weeklyTarget });
  goalChanges.sort((a, b) => a.monday.localeCompare(b.monday));
  userStorage.setItem(definitionPrefix + stored.id.slice(customPrefix.length), JSON.stringify({
    name: label, weeklyTarget: stored.weeklyTarget, goalChanges, createdOn: stored.createdOn,
  }));
}

export function archiveHabit(habit: Habit, today: string) {
  const current = readHabitDefinitions().find(item => item.id === habit.id && item.id.startsWith(customPrefix));
  if (!current || current.archivedOn || current.name !== habit.name) throw new Error('This habit changed elsewhere.');
  userStorage.setItem(definitionPrefix + current.id.slice(customPrefix.length), JSON.stringify({ ...current, archivedOn: today }));
}

export function readHabitWeek(monday: Date) {
  const dates = Array.from({ length: 7 }, (_, i) => dateKey(addLocalDays(monday, i)));
  return readHabitDefinitions().map(({ id, name, ...definition }) => ({
    id, name, archivedOn: definition.archivedOn, createdOn: definition.createdOn, weeklyTarget: goalFor(definition, dates[0]),
    checks: dates.map(date => userStorage.getItem(completionPrefix + date + '.' + id) === '1'),
  })).filter(habit => habit.checks.some(Boolean)
    || ((!habit.createdOn || habit.createdOn <= dates[6]) && (!habit.archivedOn || habit.archivedOn > dates[0])));
}

export function readHabits(day: string) {
  const selected = new Date(day + 'T12:00:00');
  const weekday = (selected.getDay() + 6) % 7;
  return readHabitWeek(mondayFor(day)).filter(habit => habit.checks[weekday]
    || ((!habit.createdOn || day >= habit.createdOn) && (!habit.archivedOn || day < habit.archivedOn))).map(({ checks, ...habit }) => ({
    ...habit, checked: checks[weekday], weekCount: checks.filter(Boolean).length,
  }));
}
