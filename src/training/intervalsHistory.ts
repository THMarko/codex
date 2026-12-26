import { useEffect, useMemo, useState } from 'react';
import type { ImportedBodyFat, ImportedWeight, ImportedWorkout, TodayEvidence } from '../../apps/backend/src/intervals';
import { historyStart } from '../../packages/intervals/src/historyRange';
import { request } from '../account/api';

export const intervalsHistoryChanged = 'forth-intervals-history-changed';
const empty = { workouts: [], weights: [], bodyFat: [], today: undefined };
type History = { userId: string; workouts: ImportedWorkout[]; weights: ImportedWeight[]; bodyFat?: ImportedBodyFat[]; today?: TodayEvidence };

function readCache(key: string): History | null {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') as History | null; }
  catch { return null; }
}

export function useIntervalsHistory(userId: string | null, today: string) {
  const cacheKey = 'forth.cache.intervals-history.' + userId;
  const [history, setHistory] = useState(() => userId ? readCache(cacheKey) : null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!userId) return;
    const owner: string = userId;
    setHistory(readCache(cacheKey));
    let pending: AbortController | undefined;
    async function refresh() {
      if (!navigator.onLine) return;
      pending?.abort();
      const controller = new AbortController();
      pending = controller;
      try {
        const response = await request('/api/intervals/history?through=' + today + '&include=today', {
          headers: { 'X-Forth-User': owner },
          cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]),
        });
        if (!response.ok) throw new Error('History unavailable');
        const value: History = await response.json();
        if (value.userId !== userId || !Array.isArray(value.workouts) || !Array.isArray(value.weights)) {
          throw new Error('Unexpected history');
        }
        if (controller.signal.aborted) return;
        setHistory(previous => JSON.stringify(previous) === JSON.stringify(value) ? previous : value);
        setFailed(false);
        try { localStorage.setItem(cacheKey, JSON.stringify(value)); } catch { /* The live response is still usable. */ }
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    }
    function onVisible() {
      if (document.visibilityState === 'visible') void refresh();
    }
    void refresh();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener(intervalsHistoryChanged, refresh);
    window.addEventListener('online', refresh);
    return () => {
      pending?.abort();
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener(intervalsHistoryChanged, refresh);
      window.removeEventListener('online', refresh);
    };
  }, [cacheKey, userId, today]);
  const data = useMemo(() => {
    if (!history || history.userId !== userId) return empty;
    const oldest = historyStart(today);
    const withinWindow = (row: { local_date: string }) => row.local_date >= oldest && row.local_date <= today;
    return { workouts: history.workouts.filter(withinWindow), weights: history.weights.filter(withinWindow),
      bodyFat: (history.bodyFat ?? []).filter(withinWindow), today: history.today };
  }, [history, today, userId]);
  return { ...data, failed, loaded: history?.userId === userId && history !== null };
}
