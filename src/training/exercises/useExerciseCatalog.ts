import { useEffect, useState } from 'react';
import catalogUrl from './exercise-catalog.json?url';
import type { ExerciseCatalog } from './catalog';

export function useExerciseCatalog(active: boolean) {
  const [catalog, setCatalog] = useState<ExerciseCatalog | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    void fetch(catalogUrl, { signal: controller.signal }).then(response => {
      if (!response.ok) throw new Error('Could not load exercise data.');
      return response.json() as Promise<ExerciseCatalog>;
    }).then(result => {
      if (!controller.signal.aborted) setCatalog(result);
    }).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, [active, attempt]);
  return { catalog, failed, retry: () => { setFailed(false); setAttempt(value => value + 1); } };
}
