import { useCallback, useEffect, useRef, useState } from 'react';
import { requestIntervalsRefresh } from './api';
import { intervalsHistoryChanged } from '../training/intervalsHistory';
import { userRefreshRequested } from '../sync/storage';

export function useIntervalsRefresh(enabled: boolean, userId: string | null) {
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [failure, setFailure] = useState('');
  const request = useRef<AbortController | null>(null);
  const lastAttempt = useRef(0);

  const refresh = useCallback(async (force = false) => {
    if (!enabled || !userId || !navigator.onLine || request.current) return;
    if (!force && Date.now() - lastAttempt.current < 60_000) return;
    const controller = new AbortController();
    request.current = controller;
    lastAttempt.current = Date.now();
    setRefreshing(true);
    try {
      const result = await requestIntervalsRefresh(force, controller.signal);
      if (!controller.signal.aborted) {
        setLastSyncAt(result.lastSyncAt);
        setFailure('');
        if (result.state === 'refreshed') window.dispatchEvent(new Event(intervalsHistoryChanged));
      }
    } catch {
      if (!controller.signal.aborted) setFailure('Intervals.icu could not be refreshed. Your saved records are available.');
    } finally {
      if (request.current === controller) {
        request.current = null;
        setRefreshing(false);
      }
    }
  }, [enabled, userId]);

  useEffect(() => {
    lastAttempt.current = 0;
    setLastSyncAt(null);
    setRefreshing(false);
    setFailure('');
    if (!enabled || !userId) return;
    const initial = window.setTimeout(() => void refresh(), 750);
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void refresh(); }, 15 * 60_000);
    const visible = () => { if (document.visibilityState === 'visible') void refresh(); };
    const online = () => void refresh();
    const pull = () => void refresh(true);
    window.addEventListener('online', online);
    window.addEventListener(userRefreshRequested, pull);
    document.addEventListener('visibilitychange', visible);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(timer);
      window.removeEventListener('online', online);
      window.removeEventListener(userRefreshRequested, pull);
      document.removeEventListener('visibilitychange', visible);
      request.current?.abort();
      request.current = null;
    };
  }, [enabled, refresh, userId]);

  return { refresh, refreshing, lastSyncAt, failure };
}
