import { isRevision, uuid } from './contract';
import type { TrainingPreferences } from './trainingPreferences';

export type SessionStatus = 'active' | 'completed' | 'abandoned';
export type WorkoutDraft = {
  id: string;
  status: SessionStatus;
  startedAt: string;
  finishedAt: string | null;
  timeZone: string;
  title: string;
  notes: string;
};
export type WorkoutSession = WorkoutDraft & { revision: number; localDate: string };
export type WorkoutOperation = { id: string; deviceId: string; baseRevision: number; draft: WorkoutDraft };
export type WorkoutConflict = {
  status: 'review';
  reason: 'revision' | 'immutable' | 'active_session';
  session: WorkoutSession | null;
};
export type WorkoutSyncResult = { status: 'applied'; session: WorkoutSession } | WorkoutConflict;

export function timeZoneName(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 100 || !/^[A-Za-z][A-Za-z0-9_+\-/]*$/.test(value)) return null;
  try {
    return Intl.DateTimeFormat('en', { timeZone: value }).resolvedOptions().timeZone;
  } catch { return null; }
}

export function workoutDraft(value: unknown): WorkoutDraft | null {
  if (!value || typeof value !== 'object') return null;
  const { id, status, startedAt, finishedAt, timeZone, title, notes } = value as Partial<WorkoutDraft>;
  const zone = timeZoneName(timeZone);
  if (typeof id !== 'string' || !uuid.test(id) || !zone
    || (status !== 'active' && status !== 'completed' && status !== 'abandoned')
    || !isTimestamp(startedAt) || (status === 'active' ? finishedAt !== null : !isTimestamp(finishedAt))
    || (finishedAt !== null && finishedAt !== undefined && finishedAt < startedAt)
    || typeof title !== 'string' || title.trim().length < 1 || title.trim().length > 100
    || typeof notes !== 'string' || notes.length > 2000) return null;
  return { id: id.toLowerCase(), status, startedAt, finishedAt: finishedAt ?? null, timeZone: zone, title: title.trim(), notes };
}

function isTimestamp(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString() === value && value >= '0001-01-01';
}

export function workoutOperation(value: unknown): WorkoutOperation | null {
  if (!value || typeof value !== 'object') return null;
  const { id, deviceId, baseRevision, draft } = value as Partial<WorkoutOperation>;
  const parsed = workoutDraft(draft);
  if (typeof id !== 'string' || !uuid.test(id) || typeof deviceId !== 'string' || !uuid.test(deviceId)
    || !isRevision(baseRevision) || baseRevision >= 2_147_483_647 || !parsed) return null;
  return { id: id.toLowerCase(), deviceId: deviceId.toLowerCase(), baseRevision, draft: parsed };
}

export type AccountPreferences = { timeZone: string; revision: number; training?: TrainingPreferences | null };
