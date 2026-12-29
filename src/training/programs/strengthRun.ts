import type { GymSlot } from '../../../packages/user-sync/src/gymAdjustment';
import type { WorkoutDraft } from '../../../packages/user-sync/src/workoutSession';
import { maxStrengthDurationMs } from '../../../packages/user-sync/src/strengthSession';
import { readLocal, writeLocal } from './strengthUi';

export type SetValues = { value?: string; load?: string };
export type StrengthRun = {
  current?: string;
  elapsed: number;
  running: number | null;
  edits: Record<string, SetValues>;
  extras: GymSlot[];
  pending?: { at: string; elapsed: number; resume: boolean; difficulty?: number };
};

const key = (owner: string, id: string) => 'forth.strength.active.' + owner + '.' + id;
export function readStrengthRun(owner: string, draft: WorkoutDraft): StrengthRun {
  return readLocal(key(owner, draft.id), { elapsed: 0, running: Date.parse(draft.startedAt), edits: {}, extras: [] });
}
export function writeStrengthRun(owner: string, id: string, run: StrengthRun) {
  return writeLocal(key(owner, id), run);
}
export function clearStrengthRun(owner: string, id: string) {
  try { localStorage.removeItem(key(owner, id)); } catch { /* The completed record is already saved. */ }
}
export function strengthElapsed(run: StrengthRun, now: number) {
  return Math.min(maxStrengthDurationMs, run.elapsed + (run.running === null ? 0 : Math.max(0, now - run.running)));
}
