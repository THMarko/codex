import { sports, type TrainingEntry } from './journal';
import { userStorage } from './sync/storage';

const sessionPrefix = 'forth.session.';
const planPrefix = 'forth.approved-plan.';
type StoredWorkout = Omit<TrainingEntry, 'id'>;
type SavedPlan = { sessions: Record<string, StoredWorkout> };

function parse(raw: string | null) {
  try { return JSON.parse(raw ?? 'null'); } catch { return null; }
}

function parseWorkout(id: string, entry: StoredWorkout | null): TrainingEntry | null {
  if (!entry || typeof entry.day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(entry.day)
    || entry.day < '0001-01-01' || !Number.isFinite(Date.parse(entry.day)) || !sports.includes(entry.sport)) return null;
  return { id, day: entry.day, sport: entry.sport, planned: entry.planned === true && entry.skipped !== true,
    skipped: entry.skipped === true, note: typeof entry.note === 'string' ? entry.note : '',
    ...(typeof entry.scheduledTime === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(entry.scheduledTime)
      ? { scheduledTime: entry.scheduledTime } : {}),
    ...(typeof entry.startedAt === 'string' && /^\d{4}-\d{2}-\d{2}T.*Z$/.test(entry.startedAt) && Number.isFinite(Date.parse(entry.startedAt))
      ? { startedAt: entry.startedAt } : {}) };
}

function readPlan(key: string): SavedPlan | null {
  const batch = parse(userStorage.getItem(key));
  return batch?.sessions && typeof batch.sessions === 'object' && !Array.isArray(batch.sessions) ? batch : null;
}

function planMember(id: string) {
  const separator = id.lastIndexOf('/');
  if (id.startsWith(planPrefix) && separator !== -1) {
    return { key: id.slice(0, separator), member: id.slice(separator + 1) };
  }
}

export function readEntry(id: string): TrainingEntry | null {
  const location = planMember(id);
  if (!location) return parseWorkout(id, parse(userStorage.getItem(id)));
  return parseWorkout(id, readPlan(location.key)?.sessions[location.member] ?? null);
}

export function readEntries() {
  const entries: TrainingEntry[] = [];
  for (const key of userStorage.keys().sort()) {
    if (key.startsWith(sessionPrefix)) {
      const entry = readEntry(key);
      if (entry) entries.push(entry);
    }
    if (key.startsWith(planPrefix)) {
      const batch = readPlan(key);
      if (!batch) continue;
      for (const [member, data] of Object.entries(batch.sessions)) {
        const entry = parseWorkout(key + '/' + member, data);
        if (entry) entries.push(entry);
      }
    }
  }
  return entries;
}

export function writeEntry(data: StoredWorkout, id = sessionPrefix + crypto.randomUUID()) {
  const location = planMember(id);
  if (!location) {
    userStorage.setItem(id, JSON.stringify(data));
    return;
  }
  const batch = readPlan(location.key);
  if (!batch || !Object.hasOwn(batch.sessions, location.member)) throw new Error('Workout no longer exists');
  batch.sessions[location.member] = data;
  userStorage.setItem(location.key, JSON.stringify(batch));
}

export function removeEntry(id: string) {
  const location = planMember(id);
  if (!location) {
    userStorage.removeItem(id);
    return;
  }
  const batch = readPlan(location.key);
  if (!batch) return;
  delete batch.sessions[location.member];
  userStorage.setItem(location.key, JSON.stringify(batch));
}

export function isPlanApproved(id: string) {
  return userStorage.getItem(planPrefix + id) !== null;
}

export function saveApprovedPlan(id: string, workouts: readonly Pick<TrainingEntry, 'day' | 'sport'>[]) {
  if (isPlanApproved(id)) return;
  const sessions = Object.fromEntries(workouts.map(({ day, sport }, index) => [index, { day, sport, planned: true }]));
  userStorage.setItem(planPrefix + id, JSON.stringify({ sessions }));
}
