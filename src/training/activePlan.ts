import { useCallback, useEffect, useRef, useState } from 'react';
import type { PlanRequest } from '../../apps/backend/src/plans';
import type { Workout } from '../../packages/engine-core/src/workouts';
import { request } from '../account/api';
import { intervalsHistoryChanged } from './intervalsHistory';

type PlanSport = PlanRequest['goals'][number]['sport'];
export type ActivePlan = {
  revisionId: string | null;
  sessions: { id: string; day: string; sport: PlanSport; title?: string; scheduledTime?: string; workout?: Workout; status?: 'skipped'; linkedActivityId?: string | null }[];
};
export const planSportLabels: Record<PlanSport, string> = {
  RUN_OUTDOOR: 'Run',
  WALK: 'Walk',
  HIKE: 'Hike',
  BIKE_INDOOR: 'Indoor cycling',
  POOL_SWIM: 'Indoor swimming',
  STRENGTH: 'Strength training',
  MOBILITY: 'Mobility',
};

function isPlanSport(value: unknown): value is PlanSport {
  return typeof value === 'string' && Object.hasOwn(planSportLabels, value);
}

function parsePlan(value: {
  revisionId?: unknown;
  sessions?: unknown;
} | null): ActivePlan {
  if (!value || (value.revisionId !== null && typeof value.revisionId !== 'string') || !Array.isArray(value.sessions)) {
    throw new Error('Invalid approved plan.');
  }
  const ids = new Set<string>();
  const sessions: ActivePlan['sessions'] = [];
  for (const row of value.sessions) {
    if (!row || typeof row.id !== 'string' || !row.id || ids.has(row.id)
      || typeof row.day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(row.day)
      || row.day < '0001-01-01' || !isPlanSport(row.sport)) throw new Error('Invalid approved session.');
    const timestamp = Date.parse(row.day);
    if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== row.day) {
      throw new Error('Invalid session date.');
    }
    sessions.push({ id: row.id, day: row.day, sport: row.sport,
      ...(row.status === 'skipped' ? { status: 'skipped' as const } : {}),
      ...(typeof row.scheduledTime === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(row.scheduledTime) ? { scheduledTime: row.scheduledTime } : {}),
      ...(typeof row.title === 'string' ? { title: row.title } : {}),
      ...(row.workout?.sport === row.sport && Array.isArray(row.workout.steps) ? { workout: row.workout } : {}),
      ...(typeof row.linkedActivityId === 'string' ? { linkedActivityId: row.linkedActivityId } : {}) });
    ids.add(row.id);
  }
  if (value.revisionId === null && sessions.length) throw new Error('Approved sessions require a revision.');
  return { revisionId: value.revisionId, sessions };
}

type PlanSnapshot = { userId: string; plan: ActivePlan };

function activePlanCacheKey(userId: string) {
  return 'forth.cache.active-plan.' + userId;
}

function readCachedPlan(userId: string | null): PlanSnapshot | null {
  if (!userId) return null;
  try {
    const cached = localStorage.getItem(activePlanCacheKey(userId));
    return cached ? { userId, plan: parsePlan(JSON.parse(cached)) } : null;
  } catch {
    return null;
  }
}

function cachePlan(userId: string, plan: ActivePlan) {
  try {
    const key = activePlanCacheKey(userId);
    const value = JSON.stringify(plan);
    if (localStorage.getItem(key) !== value) localStorage.setItem(key, value);
  } catch {
    // The latest response is still usable when the browser cannot cache it.
  }
}

export function useActivePlan(userId: string | null) {
  const [snapshot, setSnapshot] = useState(() => readCachedPlan(userId));
  const [error, setError] = useState('');
  const pending = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    if (!userId || !navigator.onLine) return;
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    try {
      const response = await request('/api/plans/active', {
        headers: { 'X-Forth-User': userId },
        credentials: 'same-origin',
        cache: 'no-store',
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
      });
      if (!response.ok) throw new Error('Unable to fetch the approved plan.');
      const value = await response.json();
      if (value?.userId !== userId) throw new Error('The approved plan belongs to a different session.');
      const plan = parsePlan(value);
      if (!controller.signal.aborted) {
        cachePlan(userId, plan);
        setSnapshot({ userId, plan });
        setError('');
      }
    } catch {
      if (!controller.signal.aborted) setError('The latest approved plan could not be loaded. Reconnect or reload to try again.');
    }
  }, [userId]);

  useEffect(() => {
    setSnapshot(readCachedPlan(userId));
    setError('');
    if (!userId) return;
    void refresh();
    function refreshWhenVisible() {
      if (document.visibilityState === 'visible') void refresh();
    }
    const timer = window.setInterval(refreshWhenVisible, 30_000);
    document.addEventListener('visibilitychange', refreshWhenVisible);
    window.addEventListener('online', refresh);
    window.addEventListener(intervalsHistoryChanged, refresh);
    return () => {
      pending.current?.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
      window.removeEventListener('online', refresh);
      window.removeEventListener(intervalsHistoryChanged, refresh);
    };
  }, [userId, refresh]);

  const plan = snapshot?.userId === userId ? snapshot.plan : null;
  return { plan, error: userId ? error : '', loading: !!userId && !plan && !error && navigator.onLine, refresh };
}
