import { IntervalsClient } from '../../../packages/intervals/src/index';
import { isDataKey, isRevision, syncBatchSize, syncBodyLimit, type SyncRecord } from '../../../packages/user-sync/src/contract';
import { ApiError, body, json, record, sameOrigin, uuid } from './http';
import { exportIntervals, importIntervals, integrationError, readIntervalsHistory } from './intervals';
import { buildPlan, publishPlan, readPublishedPlan } from './plans';
import { sessionCookies, Supabase, type Bindings } from './supabase';

export async function handleApi(request: Request, env: Bindings, fetcher: typeof fetch = globalThis.fetch.bind(globalThis)): Promise<Response> {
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
    if (path === '/api/intervals/history' && request.method === 'GET') {
      return json(await readIntervalsHistory(db, url.searchParams.get('through')));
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

    if (path === '/api/plans/active' && request.method === 'GET') return json({ ...await readPublishedPlan(db), userId: db.owner });
    if (path === '/api/plans/preview' && request.method === 'POST') return json(await buildPlan(db, env, (await body(request)).inputs));
    if (path === '/api/plans/approve' && request.method === 'POST') return json(await publishPlan(db, env, await body(request)));
    if (request.method === 'POST' && (path === '/api/intervals/sync' || path === '/api/intervals/export')) {
      if (!env.INTERVALS_API_KEY) throw new ApiError(503, 'INTERVALS_NOT_CONFIGURED', 'Connect Intervals.icu on the server first.');
      const client = new IntervalsClient({ apiKey: env.INTERVALS_API_KEY, fetch: fetcher });
      if (path === '/api/intervals/sync') return json(await importIntervals(db, client, await body(request)));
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
