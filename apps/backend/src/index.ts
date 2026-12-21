import { IntervalsClient } from '../../../packages/intervals/src/index';
import { ApiError, body, json, sameOrigin } from './http';
import { exportIntervals, importIntervals, integrationError } from './intervals';
import { buildPlan, publishPlan, readPublishedPlan } from './plans';
import { sessionCookies, Supabase, type Bindings } from './supabase';

export async function handleApi(request: Request, env: Bindings, fetcher: typeof fetch = globalThis.fetch.bind(globalThis)): Promise<Response> {
  try {
    const path = new URL(request.url).pathname;
    const db = new Supabase(env, fetcher);
    const status = (authenticated: boolean) => ({
      configured: db.configured, authenticated,
      intervalsConfigured: authenticated && !!env.INTERVALS_API_KEY,
      exportConfigured: authenticated && !!env.INTERVALS_API_KEY && env.INTERVALS_EXPORT_ENABLED === 'true',
    });
    sameOrigin(request);
    if (path === '/api/session' && request.method === 'GET') {
      if (!db.configured) return json(status(false));
      if (await db.isOwner(request)) return json(status(true));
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
    if (!await db.isOwner(request)) throw new ApiError(401, 'SESSION_REQUIRED', 'Sign in to continue.');

    if (path === '/api/plans/active' && request.method === 'GET') return json(await readPublishedPlan(db));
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
