import { IntervalsClient } from '../../../packages/intervals/src/index';
import { isDataKey, isRevision, syncBatchSize, syncBodyLimit, type SyncRecord } from '../../../packages/user-sync/src/contract';
import { ApiError, body, json, record, sameOrigin, uuid } from './http';
import { exportIntervals, importIntervals, integrationError, readIntervalsDetail, readIntervalsHistory, readIntervalsStatus, readOlderIntervalsWorkouts, refreshIntervals, warmRecentIntervalsDetail } from './intervals';
import { calendarSyncStatus, changePlanSession, syncPlannedWorkouts } from './intervalsPlan';
import { matchImportedWorkouts, readMatchReview, updateWorkoutMatch } from './intervalsMatches';
import { readWorkoutFeedback, saveWorkoutFeedback } from './workoutFeedback';
import { applyEngineMove, readEngineReview, undoEngineMove } from './engineReview';
import { buildPlan, publishPlan, readPublishedPlan } from './plans';
import { sessionCookies, Supabase, type Bindings } from './supabase';

export async function handleApi(request: Request, env: Bindings, fetcher: typeof fetch = globalThis.fetch.bind(globalThis),
  waitUntil?: (promise: Promise<unknown>) => void): Promise<Response> {
  try {
    const url = new URL(request.url);
    const path = url.pathname;
    const db = new Supabase(env, fetcher);
    const status = (authenticated: boolean) => ({
      configured: db.configured, authenticated,
      userId: authenticated ? db.owner : null,
      intervalsConfigured: authenticated && !!env.INTERVALS_API_KEY,
      exportConfigured: authenticated && !!env.INTERVALS_API_KEY && env.INTERVALS_EXPORT_ENABLED === 'true',
    });
    sameOrigin(request);
    if (path === '/api/session' && request.method === 'GET') {
      if (!db.configured) return json(status(false));
      if (await db.ownerToken(request)) return json(status(true));
      const tokens = await db.renew(request);
      return json(status(!!tokens), 200, sessionCookies(tokens ?? undefined));
    }
    if (!db.configured) throw new ApiError(503, 'NOT_CONFIGURED', 'Connect the FORTH backend first.');
    if (path === '/api/session' && request.method === 'POST') {
      const { email, password } = await body(request);
      if (typeof email !== 'string' || email.length > 254 || !email.includes('@') || typeof password !== 'string'
        || !password.length || password.length > 256) throw new ApiError(400, 'INVALID_CREDENTIALS', 'Enter your email and password.');
      const tokens = await db.login(email.trim(), password);
      if (!tokens) throw new ApiError(401, 'SIGN_IN_FAILED', 'Sign-in failed. Check your credentials.');
      return json(status(true), 200, sessionCookies(tokens));
    }
    if (path === '/api/session' && request.method === 'DELETE') {
      try { await db.signOut(request); }
      catch { return json({ error: { code: 'REMOTE_SIGN_OUT_FAILED', message: 'Local session cleared. Supabase could not confirm sign-out.' } }, 503, sessionCookies()); }
      return json(null, 204, sessionCookies());
    }
    const token = await db.ownerToken(request);
    if (!token) throw new ApiError(401, 'SESSION_REQUIRED', 'Sign in to continue.');

    const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: env.FORTH_TIME_ZONE || 'Europe/Belgrade',
      year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const intervals = () => {
      if (!env.INTERVALS_API_KEY) throw new ApiError(503, 'INTERVALS_NOT_CONFIGURED', 'Connect Intervals.icu on the server first.');
      return new IntervalsClient({ apiKey: env.INTERVALS_API_KEY, fetch: fetcher });
    };
    const afterResponse = (task: () => Promise<void>) => {
      if (waitUntil) waitUntil(task().catch(() => {}));
    };
    const refreshCalendar = async () => {
      const localDay = today();
      await matchImportedWorkouts(db, localDay);
      if (env.INTERVALS_EXPORT_ENABLED === 'true' && env.INTERVALS_API_KEY) {
        await syncPlannedWorkouts(db, intervals(), localDay);
      }
    };
    if (path === '/api/intervals/history' && request.method === 'GET') {
      return json(await readIntervalsHistory(db, url.searchParams.get('through')));
    }


    if (path === '/api/intervals/history/older' && request.method === 'GET') {
      return json(await readOlderIntervalsWorkouts(db, url.searchParams.get('before'), url.searchParams.get('cursor')));
    }

    if (path === '/api/intervals/status' && request.method === 'GET') {
      const account = await readIntervalsStatus(db);
      return json({ lastSyncAt: account?.last_sync_at ?? null,
        enabled: !!env.INTERVALS_API_KEY && account?.state !== 'disabled',
        exportEnabled: env.INTERVALS_EXPORT_ENABLED === 'true' && account?.export_enabled === true,
        calendar: account?.export_enabled && env.INTERVALS_EXPORT_ENABLED === 'true'
          ? await calendarSyncStatus(db) : null });
    }
    if (path === '/api/intervals/calendar' && request.method === 'POST') {
      if (env.INTERVALS_EXPORT_ENABLED !== 'true') throw new ApiError(403, 'EXPORT_DISABLED', 'Calendar sync is paused on the server.');
      intervals();
      const { enabled } = await body(request);
      if (typeof enabled !== 'boolean') throw new ApiError(400, 'INVALID_EXPORT_SETTING', 'Choose whether to sync approved workouts.');
      const exportEnabled = await db.rpc<boolean>('forth_set_intervals_export', { p_enabled: enabled });
      if (exportEnabled) afterResponse(() => syncPlannedWorkouts(db, intervals(), today()));
      return json({ exportEnabled });
    }
    if (path === '/api/workouts/feedback' && request.method === 'GET') {
      return json(await readWorkoutFeedback(db,url.searchParams.get('activity')));
    }
    if (path === '/api/workouts/feedback' && request.method === 'POST') {
      return json(await saveWorkoutFeedback(db,await body(request)));
    }
    if (path === '/api/intervals/detail' && request.method === 'POST') {
      return json(await readIntervalsDetail(db, intervals(), (await body(request)).id));
    }
    if (path === '/api/intervals/refresh' && request.method === 'POST') {
      const client = intervals();
      const input = await body(request);
      const localDay = today();
      const result = await refreshIntervals(db, client, localDay, input.force === true);
      if (result.state === 'refreshed') {
        afterResponse(async () => {
          await matchImportedWorkouts(db, localDay);
          await warmRecentIntervalsDetail(db, client, localDay);
        });
      }
      if (env.INTERVALS_EXPORT_ENABLED === 'true') afterResponse(() => syncPlannedWorkouts(db, client, localDay));
      return json(result);
    }
    if (path === '/api/plans/session' && request.method === 'POST') {
      const result = await changePlanSession(db, today(), await body(request));
      afterResponse(refreshCalendar);
      return json(result);
    }
    if (path === '/api/intervals/matches' && request.method === 'GET') {
      return json(await readMatchReview(db, today(), url.searchParams.get('revision'), url.searchParams.get('session')));
    }
    if (path === '/api/intervals/matches' && request.method === 'POST') {
      return json(await updateWorkoutMatch(db, await body(request)));
    }
    if (path === '/api/data-sync') {
      if (request.headers.get('x-forth-user') !== db.owner) {
        throw new ApiError(409, 'ACCOUNT_CHANGED', 'The active account changed. Open your account again to sync.');
      }
      if (request.method === 'GET') {
        const after = url.searchParams.get('after');
        if (after === null || !/^\d+$/.test(after) || !isRevision(Number(after))) {
          throw new ApiError(400, 'INVALID_CURSOR', 'Invalid sync cursor.');
        }
        const rows = await db.userRpc<SyncRecord[]>('forth_read_sync', { p_after: Number(after) }, token);
        return json({ rows });
      }
      if (request.method === 'POST') {
        const { operations } = await body(request, syncBodyLimit);
        if (!Array.isArray(operations) || !operations.length || operations.length > syncBatchSize) {
          throw new ApiError(400, 'INVALID_MUTATIONS', 'Invalid sync operation batch.');
        }
        const ids = new Set<string>();
        const intents = operations.map(operation => {
          const { id, key, value, base, baseRevision, legacy, previousId } = record(operation);
          if (typeof id !== 'string' || !uuid.test(id) || ids.has(id.toLowerCase()) || !isDataKey(key)
            || (value !== null && typeof value !== 'string') || (base !== null && typeof base !== 'string')
            || !isRevision(baseRevision) || typeof legacy !== 'boolean'
            || (previousId !== undefined && (typeof previousId !== 'string' || !uuid.test(previousId)))
            || (legacy && (value === null || base !== null || baseRevision !== 0 || previousId !== undefined))) {
            throw new ApiError(400, 'INVALID_MUTATION', 'Invalid sync operation.');
          }
          ids.add(id.toLowerCase());
          return { id, key, value, base, baseRevision, legacy, previousId };
        });
        const rows = await db.userRpc<SyncRecord[]>('forth_apply_sync', { p_operations: intents }, token);
        return json({ rows });
      }
    }

    if (path === '/api/plans/review' && request.method === 'GET') return json(await readEngineReview(db, today()));
    if (request.method === 'POST' && (path === '/api/plans/review' || path === '/api/plans/reverse')) {
      const result = await (path.endsWith('/reverse') ? undoEngineMove : applyEngineMove)(db, today(), await body(request));
      afterResponse(refreshCalendar);
      return json(result);
    }
    if (path === '/api/plans/active' && request.method === 'GET') return json({ ...await readPublishedPlan(db), userId: db.owner });
    if (path === '/api/plans/preview' && request.method === 'POST') return json(await buildPlan(db, env, (await body(request)).inputs));
    if (path === '/api/plans/approve' && request.method === 'POST') {
      const approved = await publishPlan(db, env, await body(request));
      afterResponse(refreshCalendar);
      return json(approved);
    }
    if (request.method === 'POST' && (path === '/api/intervals/sync' || path === '/api/intervals/export')) {
      const client = intervals();
      if (path === '/api/intervals/sync') {
        const result = await importIntervals(db, client, await body(request));
        afterResponse(refreshCalendar);
        return json(result);
      }
      if (env.INTERVALS_EXPORT_ENABLED !== 'true') throw new ApiError(403, 'EXPORT_DISABLED', 'Intervals.icu export is disabled.');
      return json(await exportIntervals(db, client, (await body(request)).revisionId));
    }
    throw new ApiError(404, 'NOT_FOUND', 'This FORTH endpoint does not exist.');
  } catch (error) {
    const failure = integrationError(error);
    return json({ error: { code: failure.code, message: failure.message } }, failure.status,
      failure.retryAfter === undefined ? undefined : { 'Retry-After': String(failure.retryAfter) });
  }
}
