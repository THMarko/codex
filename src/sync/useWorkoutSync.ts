import { useEffect, useState } from 'react';
import { AccountError, workoutTransport } from '../account/api';
import { syncWorkoutQueue } from './workoutQueue';
import { WorkoutStore, workoutQueueChanged } from './workoutStore';

type WorkoutSyncState = {
  owner: string | null;
  status: 'Local only' | 'Syncing' | 'Synced' | 'Review' | 'Failed';
  pending: number;
};

const initial: WorkoutSyncState = { owner: null, status: 'Local only', pending: 0 };

export function useWorkoutSync(owner: string | null, enabled: boolean, onSessionChanged: () => void) {
  const [state, setState] = useState(initial);

  useEffect(() => {
    if (!owner) return;
    const lifetime = new AbortController();
    const { signal } = lifetime;
    const transport = workoutTransport(owner);
    let store: WorkoutStore | undefined;
    let running = false;
    let synced = false;
    let failed = false;

    async function reflect() {
      if (!store || signal.aborted) return;
      const pending = await store.pending();
      if (signal.aborted) return;
      const status = pending.some(operation => operation.conflict) ? 'Review'
        : running ? 'Syncing'
        : failed || pending.some(operation => operation.attempts > 0) ? 'Failed'
        : pending.length || !navigator.onLine || !synced ? 'Local only' : 'Synced';
      setState({ owner, status, pending: pending.length });
    }

    async function refresh() {
      if (signal.aborted || !store || running) return;
      const workspace = store;
      if (!enabled || !navigator.onLine) {
        await reflect();
        return;
      }

      running = true;
      try {
        await reflect();
        const sync = async () => {
          await syncWorkoutQueue(workspace, transport, signal);
          synced = true;
        };
        if (navigator.locks) await navigator.locks.request('forth-workouts:' + owner, { signal }, sync);
        else await sync();
        failed = false;
      } catch (error) {
        if (!signal.aborted) {
          failed = true;
          if (error instanceof AccountError && (error.status === 401 || error.code === 'ACCOUNT_CHANGED')) onSessionChanged();
        }
      } finally {
        running = false;
        await reflect();
      }
    }

    function reportFailure() {
      if (!signal.aborted) setState(current => ({ owner, status: 'Failed', pending: current.owner === owner ? current.pending : 0 }));
    }

    function schedule() {
      void refresh().catch(reportFailure);
    }

    const changed = (event: Event) => {
      if ((event as CustomEvent<string>).detail === owner && !running) schedule();
    };
    window.addEventListener(workoutQueueChanged, changed, { signal });
    window.addEventListener('online', schedule, { signal });
    window.addEventListener('offline', schedule, { signal });
    document.addEventListener('visibilitychange', schedule, { signal });
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') schedule();
    }, 15_000);
    void WorkoutStore.open(owner).then(opened => {
      if (signal.aborted) opened.close();
      else {
        store = opened;
        schedule();
      }
    }).catch(reportFailure);

    return () => {
      lifetime.abort();
      window.clearInterval(timer);
      store?.close();
    };
  }, [enabled, onSessionChanged, owner]);

  return owner && state.owner === owner ? state : initial;
}
