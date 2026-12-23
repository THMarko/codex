import { useCallback, useEffect, useMemo, useState } from 'react';
import type { OlderWorkoutPage } from '../../apps/backend/src/intervals';
import { historyStart } from '../../packages/intervals/src/historyRange';
import { workoutRequest } from '../account/api';
import type { TrainingEntry } from '../journal';
import { importedWorkoutEntry } from './latestWorkout';

type OlderPage = { entries: TrainingEntry[]; cursor?: string | null; throughDay: string };
type Scope = {
  owner: string | null; before: string; page: OlderPage;
  task?: { abort: AbortController; result: Promise<OlderPage> };
};

export function useOlderWorkoutHistory(owner: string | null, today: string) {
  const before = historyStart(today);
  const scope = useMemo<Scope>(() => ({ owner, before, page: { entries: [], throughDay: before } }), [owner, before]);
  const [loaded, setLoaded] = useState<{ scope: Scope; page: OlderPage }>();
  useEffect(() => () => scope.task?.abort.abort(), [scope]);

  const nextPage = useCallback(() => {
    if (!scope.owner || scope.page.cursor === null) return Promise.resolve(scope.page);
    if (scope.task) return scope.task.result;
    const abort = new AbortController();
    const params = new URLSearchParams({ before: scope.before });
    if (scope.page.cursor) params.set('cursor', scope.page.cursor);
    const result = workoutRequest<OlderWorkoutPage>(
      'intervals/history/older?' + params, undefined, abort.signal,
    ).then(response => {
      if (abort.signal.aborted || response.userId !== scope.owner || !Array.isArray(response.workouts)
        || !(typeof response.nextCursor === 'string' || response.nextCursor === null)
        || (response.nextCursor !== null && (!response.workouts.length || response.nextCursor === scope.page.cursor))) {
        throw new Error('Older workout history returned an unexpected page.');
      }
      const merged = new Map(scope.page.entries.map(entry => [entry.id, entry]));
      let throughDay = scope.page.throughDay;
      for (const workout of response.workouts) {
        const entry = importedWorkoutEntry(workout);
        merged.set(entry.id, entry);
        if (entry.day < throughDay) throughDay = entry.day;
      }
      const page = { entries: [...merged.values()], cursor: response.nextCursor, throughDay };
      scope.page = page;
      setLoaded({ scope, page });
      return page;
    }).finally(() => { scope.task = undefined; });
    scope.task = { abort, result };
    return result;
  }, [scope]);

  const page = loaded?.scope === scope ? loaded.page : { entries: [], cursor: undefined, throughDay: before };
  return { page, hasMore: !!owner && page.cursor !== null, nextPage };
}
