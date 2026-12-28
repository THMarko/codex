import { useEffect, useMemo, useRef, useState } from 'react';
import { projectGymWorkout, strengthAnalyticsVersion, type GymProjection } from '../../../packages/engine-core/src/strengthAnalytics';
import { strengthWorkoutDay } from '../../../packages/engine-core/src/strengthWorkout';
import { fetchGymWorkoutHistory } from '../../account/api';
import { WorkoutStore } from '../../sync/workoutStore';
import type { LocalWorkout } from './GymWorkout';

export function useGymHistoryRange(owner: string | null, online: boolean, from: string, through: string) {
  const [state, setState] = useState<{ key: string; status: 'loading' | 'complete' | 'error' | 'limited' }>({ key: '', status: 'loading' });
  const [request, setRequest] = useState(0);
  const key = owner + '/' + from + '/' + through;
  useEffect(() => {
    if (!owner || !online) return;
    const controller = new AbortController();
    const { signal } = controller;
    setState({ key, status: 'loading' });
    async function sync(ownerId: string) {
      const store = await WorkoutStore.open(ownerId);
      try {
        let before: string | null = null;
        for (let page = 0; page < 100; page++) {
          signal.throwIfAborted();
          const result = await fetchGymWorkoutHistory(ownerId, { from, through }, before, signal);
          signal.throwIfAborted();
          await store.receive(result.sessions);
          if (!result.next) {
            if (!signal.aborted) setState({ key, status: 'complete' });
            return;
          }
          before = result.next;
        }
        if (!signal.aborted) setState({ key, status: 'limited' });
      } finally { store.close(); }
    }
    void sync(owner).catch(() => { if (!signal.aborted) setState({ key, status: 'error' }); });
    return () => controller.abort();
  }, [owner, from, through, key, online, request]);
  return { status: !owner || !online ? 'local' : state.key === key ? state.status : 'loading',
    retry: () => setRequest(value => value + 1) } as const;
}

type CachedProjection = { revision: number; evidence: string; project: GymProjection | null };
export function useStrengthProjections(history: readonly LocalWorkout[], from: string, through: string) {
  const cache = useRef(new Map<string, CachedProjection>());
  return useMemo(() => {
    const current = new Map<string, CachedProjection>();
    for (const { draft, revision } of history) {
      const date = strengthWorkoutDay(draft);
      if (date < from || date > through) continue;
      const key = strengthAnalyticsVersion + '/' + draft.id;
      const previous = cache.current.get(key);
      // A conflicting local correction can share a revision with a different confirmed snapshot.
      const evidence = JSON.stringify([draft.gymWorkout, draft.gymSets, draft.gymAdjustments?.added, draft.finishedAt]);
      current.set(key, previous?.revision === revision && previous.evidence === evidence
        ? previous : { revision, evidence, project: projectGymWorkout(draft) });
    }
    cache.current = current;
    return [...current.values()].flatMap(entry => entry.project ? [entry.project] : [])
      .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  }, [history, from, through]);
}
