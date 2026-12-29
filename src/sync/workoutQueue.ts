import type { WorkoutOperation, WorkoutSession, WorkoutSyncResult } from '../../packages/user-sync/src/workoutSession';
import { AccountError } from '../account/api';
import { WorkoutStore } from './workoutStore';

export type WorkoutTransport = {
  push: (operation: WorkoutOperation, signal: AbortSignal) => Promise<WorkoutSyncResult>;
  pull: (signal: AbortSignal) => Promise<WorkoutSession[]>;
};

export async function syncWorkoutQueue(store: WorkoutStore, transport: WorkoutTransport, signal: AbortSignal) {
  const blocked = new Set<string>();
  let attempted = 0;
  for (const operation of await store.pending()) {
    signal.throwIfAborted();
    if (attempted >= 20) break;
    const sessionId = operation.draft.id;
    if (blocked.has(sessionId)) continue;
    if (operation.conflict || operation.retryAt > Date.now()) {
      blocked.add(sessionId);
      continue;
    }

    const { id, deviceId, baseRevision, draft, actualSet, undoSet, exerciseCompletion, correctSet, adjustment } = operation;
    attempted += 1;
    try {
      const result = await transport.push({ id, deviceId, baseRevision, draft, ...(actualSet ? { actualSet } : {}),
        ...(undoSet ? { undoSet } : {}), ...(correctSet ? { correctSet: true } : {}), ...(adjustment ? { adjustment } : {}),
        ...(exerciseCompletion ? { exerciseCompletion } : {}) }, signal);
      signal.throwIfAborted();
      if (result.status === 'review') {
        await store.recordConflict(operation, result);
        blocked.add(sessionId);
      } else {
        await store.acknowledge(operation, result.session);
      }
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof AccountError && (error.status === 401 || error.code === 'ACCOUNT_CHANGED')) throw error;
      const seconds = Math.min(300, 2 ** Math.min(9, operation.attempts + 1));
      const retryAfter = error instanceof AccountError && error.retryAfter && /^\d+$/.test(error.retryAfter)
        ? Number(error.retryAfter) : 0;
      await store.defer(operation, Math.max(seconds, Math.min(86_400, retryAfter)) * 1000);
      blocked.add(sessionId);
    }
  }

  signal.throwIfAborted();
  const sessions = await transport.pull(signal);
  signal.throwIfAborted();
  await store.receive(sessions);
}
