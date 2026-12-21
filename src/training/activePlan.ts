import { useCallback, useEffect, useRef, useState } from 'react';
import type { PlanRequest } from '../../apps/backend/src/plans';

type PlanSport = PlanRequest['goals'][number]['sport'];
export type ActivePlan = {
  revisionId: string | null;
  sessions: { id: string; day: string; sport: PlanSport }[];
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
    sessions.push({ id: row.id, day: row.day, sport: row.sport });
    ids.add(row.id);
  }
  if (value.revisionId === null && sessions.length) throw new Error('Approved sessions require a revision.');
  return { revisionId: value.revisionId, sessions };
}

export function useActivePlan(enabled: boolean) {
  const [plan, setPlan] = useState<ActivePlan | null>(null);
  const [error, setError] = useState('');
  const pending = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    if (!enabled) return;
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    try {
      const response = await fetch('/api/plans/active', {
        credentials: 'same-origin',
        cache: 'no-store',
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
      });
      if (!response.ok) throw new Error('Unable to fetch the approved plan.');
      const next = parsePlan(await response.json());
      if (!controller.signal.aborted) {
        setPlan(next);
        setError('');
      }
    } catch {
      if (!controller.signal.aborted) setError('The latest approved plan could not be loaded. Reconnect or reload to try again.');
    }
  }, [enabled]);

  useEffect(() => {
    void refresh();
    window.addEventListener('online', refresh);
    return () => {
      pending.current?.abort();
      window.removeEventListener('online', refresh);
    };
  }, [refresh]);
  return { plan: enabled ? plan : null, error: enabled ? error : '', refresh };
}
