export const maxRestSeconds = 1800;

export type RestTimerState = { endsAt: number; pausedMs?: never } | { pausedMs: number; endsAt?: never };

export function readRestTimer(value: unknown): RestTimerState | null {
  if (!value || typeof value !== 'object') return null;
  const { endsAt, pausedMs } = value as Partial<RestTimerState>;
  if (endsAt !== undefined && Number.isSafeInteger(endsAt) && endsAt > 0 && pausedMs === undefined) return { endsAt };
  if (pausedMs !== undefined && Number.isInteger(pausedMs) && pausedMs > 0 && pausedMs <= maxRestSeconds * 1000
    && endsAt === undefined) return { pausedMs };
  return null;
}

export function startRest(seconds: number, now: number): RestTimerState | null {
  return Number.isInteger(seconds) && seconds > 0 && seconds <= maxRestSeconds ? { endsAt: now + seconds * 1000 } : null;
}

export function remainingRestMs(timer: RestTimerState, now: number) {
  return timer.endsAt === undefined ? timer.pausedMs : Math.max(0, timer.endsAt - now);
}

export function adjustRest(timer: RestTimerState, seconds: number, now: number): RestTimerState | null {
  const remaining = Math.max(0, Math.min(maxRestSeconds * 1000, remainingRestMs(timer, now) + seconds * 1000));
  if (!remaining) return null;
  return timer.endsAt === undefined ? { pausedMs: remaining } : { endsAt: now + remaining };
}

export function toggleRestPause(timer: RestTimerState, now: number): RestTimerState {
  if (timer.endsAt === undefined) return { endsAt: now + timer.pausedMs };
  const pausedMs = Math.min(maxRestSeconds * 1000, remainingRestMs(timer, now));
  return pausedMs > 0 ? { pausedMs } : timer;
}
