import { IntervalsClient } from '../../../packages/intervals/src/index';
import { accountProtocol, isDataKey, isRevision, isStrengthDataKey, syncBatchSize, syncBodyLimit, type SyncRecord } from '../../../packages/user-sync/src/contract';
import { timeZoneName, type AccountPreferences } from '../../../packages/user-sync/src/workoutSession';
import { readAccountPreferences, saveAccountPreferences } from './accountPreferences';
import { ApiError, body, json, record, sameOrigin, uuid } from './http';
import { gymLabAvailable, handleGymLab } from './gymLab';
import { exportIntervals, importIntervals, integrationError, readIntervalsDetail, readIntervalsHistory, readIntervalsStatus, readOlderIntervalsWorkouts, refreshIntervals, warmRecentIntervalsDetail } from './intervals';
import { calendarSyncStatus, changePlanSession, syncPlannedWorkouts } from './intervalsPlan';
import { matchImportedWorkouts, readMatchReview, updateWorkoutMatch } from './intervalsMatches';
import { readWorkoutFeedback, saveWorkoutFeedback } from './workoutFeedback';
import { readWorkoutArchive, readWorkoutById, readWorkoutSessions, syncWorkoutSession } from './workoutSessions';
import { readStrengthPrograms, readStrengthRotation, saveStrengthProgram, selectStrengthRotation } from './strengthPrograms';
import { programLimits } from '../../../packages/user-sync/src/strengthProgram';
import { changeGymProfileShare, changeTogether, changeWorkoutShare, readGymProfileShares, readTogether, readWorkoutShares } from './together';
import { applyEngineMove, readEngineReview, undoEngineMove } from './engineReview';
import { buildPlan, publishPlan, readPublishedPlan } from './plans';
import { sessionCookies, SupabaseAuth, type Bindings } from './supabase';
import { accountAdministration, invitationRegistration, togetherFriends } from './beta';

function accountEmail(value: unknown) {
  const email = typeof value === 'string' ? value.trim() : '';
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+$/.test(email)) {
    throw new ApiError(400, 'INVALID_EMAIL', 'Enter a valid email address.');
  }
  return email;
}

export async function handleApi(request: Request, env: Bindings, fetcher: typeof fetch = globalThis.fetch.bind(globalThis),
  waitUntil?: (promise: Promise<unknown>) => void): Promise<Response> {
  try {
    const url = new URL(request.url);
    const path = url.pathname;
    const gymLab = path === '/api/internal/gym-engine';
    if (gymLab && !gymLabAvailable(env,url.origin)) throw new ApiError(404,'NOT_FOUND','This page is unavailable.');
    const auth = new SupabaseAuth(env, fetcher);
    const setupUrl = auth.passwordSetupUrl(url.origin);
    const legacyOwner = (userId: string | null) => userId !== null && userId === auth.legacyOwner;
    const supportedClient = (userId: string) => legacyOwner(userId)
      || request.headers.get(accountProtocol.header) === accountProtocol.version;
    const intervalsConfigured = (userId: string | null) =>
      legacyOwner(userId) && !!env.INTERVALS_API_KEY && env.FORTH_INTERVALS_PAUSED !== 'true';
    const exportConfigured = (userId: string | null) =>
      intervalsConfigured(userId) && env.INTERVALS_EXPORT_ENABLED === 'true';
    const status = (userId: string | null, profile?: { displayName?: string; onboarding?: boolean; mayInvite: boolean; admin?: boolean } | null) => ({
      configured: auth.configured, authenticated: userId !== null, userId,
      intervalsConfigured: intervalsConfigured(userId), exportConfigured: exportConfigured(userId),
      legacyBrowserImport: legacyOwner(userId),
      passwordRecovery: auth.configured && setupUrl !== null,
      canInviteAccounts: setupUrl !== null && userId !== null && profile?.mayInvite === true,
      ...(auth.betaOrigin ? { betaEnabled: true, admin: profile?.admin === true && userId !== null && url.origin === auth.betaOrigin } : {}),
      strengthSync: userId !== null && env.FORTH_STRENGTH_SYNC_ENABLED === 'true',
      ...(userId && profile?.displayName ? { displayName: profile.displayName } : {}),
      ...(userId && profile?.onboarding ? { onboarding: true } : {}),
    });
    sameOrigin(request);
    if (path === '/api/session' && request.method === 'GET') {
      if (!auth.configured) return json(status(null));
      const identity = await auth.identity(request);
      if (identity) return json(status(supportedClient(identity.userId) ? identity.userId : null, identity));
      const grant = await auth.renew(request);
      return json(status(grant && supportedClient(grant.userId) ? grant.userId : null, grant), 200, sessionCookies(grant?.tokens));
    }
    if (!auth.configured) throw new ApiError(503, 'NOT_CONFIGURED', 'Connect the FORTH backend first.');
    if (path.startsWith('/api/registration/') && request.method === 'POST') {
      return await invitationRegistration(request, auth, grant => status(grant.userId, grant));
    }
    if (path === '/api/session' && request.method === 'POST') {
      const { email, password } = await body(request);
      if (typeof password !== 'string' || !password.length || password.length > 256) {
        throw new ApiError(400, 'INVALID_CREDENTIALS', 'Enter your email and password.');
      }
      const grant = await auth.login(accountEmail(email), password);
      if (!grant) throw new ApiError(401, 'SIGN_IN_FAILED', 'Sign-in failed. Check your credentials.');
      if (!supportedClient(grant.userId)) throw new ApiError(409, 'UPDATE_REQUIRED', 'Reload FORTH to open this account.');
      return json(status(grant.userId, grant), 200, sessionCookies(grant.tokens));
    }
    if (path === '/api/session' && request.method === 'DELETE') {
      const current = request.headers.get('x-forth-user');
      try {
        const changed = await auth.signOut(request, userId => supportedClient(userId) && (current === null || userId === current));
        if (changed) {
          const headers = changed.refreshed ? sessionCookies(changed.refreshed) : undefined;
          return json({ error: { code: 'ACCOUNT_CHANGED', message: 'The active account changed. Open your account again.' } }, 409, headers);
        }
      } catch {
        return json({ error: { code: 'REMOTE_SIGN_OUT_FAILED', message: 'Local session cleared. Supabase could not confirm sign-out.' } }, 503, sessionCookies());
      }
      return json(null, 204, sessionCookies());
    }
    if (path === '/api/account/recovery' && request.method === 'POST') {
      if (!setupUrl) throw new ApiError(503, 'RECOVERY_UNAVAILABLE', 'Password reset is unavailable on this address.');
      const { email } = await body(request);
      await auth.recover(accountEmail(email), setupUrl);
      return json({ requested: true }, 202);
    }
    if (path === '/api/account/password' && request.method === 'POST') {
      if (!setupUrl) throw new ApiError(503, 'RECOVERY_UNAVAILABLE', 'Password setup is unavailable on this address.');
      if (request.headers.get(accountProtocol.header) !== accountProtocol.version) {
        throw new ApiError(409, 'UPDATE_REQUIRED', 'Reload FORTH before setting your password.');
      }
      const { tokenHash, type, password } = await body(request);
      if (typeof tokenHash !== 'string' || !/^[a-zA-Z0-9_-]{32,256}$/.test(tokenHash)
        || (type !== 'invite' && type !== 'recovery')) {
        throw new ApiError(400, 'INVALID_PASSWORD_LINK', 'This password link is invalid. Request a fresh link.');
      }
      if (typeof password !== 'string' || password.length < 12 || password.length > 256) {
        throw new ApiError(400, 'INVALID_PASSWORD', 'Choose a password with 12 to 256 characters.');
      }
      const grant = await auth.setPassword(tokenHash, type, password);
      if (!grant) throw new ApiError(400, 'INVALID_PASSWORD_LINK', 'This password link has expired or was already used.');
      return json(status(grant.userId, grant), 200, sessionCookies(grant.tokens));
    }
    const identity = await auth.identity(request);
    if (!identity) throw new ApiError(401, 'SESSION_REQUIRED', 'Sign in to continue.');
    if (!supportedClient(identity.userId)) throw new ApiError(409, 'UPDATE_REQUIRED', 'Reload FORTH to open this account.');
    const expectedOwner = request.headers.get('x-forth-user');
    if (expectedOwner !== null && expectedOwner !== identity.userId) {
      throw new ApiError(409, 'ACCOUNT_CHANGED', 'The active account changed. Open your account again.');
    }
    if (gymLab) return await handleGymLab(request,env,url.origin,identity.userId,auth.legacyOwner);
    const db = auth.database(identity);
    if (path === '/api/administration' || path === '/api/together/friends') {
      if (!auth.betaOrigin || !identity.sessionId) throw new ApiError(404, 'NOT_FOUND', 'This page is unavailable.');
      if (expectedOwner !== db.owner) throw new ApiError(409, 'ACCOUNT_CHANGED', 'Open this account again to continue.');
      const actor = { p_user_id: db.owner, p_session: identity.sessionId };
      return path === '/api/administration' ? await accountAdministration(request, auth, actor, identity.admin === true)
        : await togetherFriends(request,auth,actor);
    }
    if (path === '/api/strength/rotation') {
      if (expectedOwner !== db.owner) throw new ApiError(409, 'ACCOUNT_CHANGED', 'Open this account again to continue.');
      if (request.method === 'GET') return json({ rotation: await readStrengthRotation(db) });
      if (request.method === 'POST') return json({ rotation: await selectStrengthRotation(db, await body(request)) });
    }
    if (path === '/api/strength/programs') {
      if (expectedOwner !== db.owner) throw new ApiError(409, 'ACCOUNT_CHANGED', 'Open this account again to continue.');
      if (request.method === 'GET') {
        const id = url.searchParams.get('program');
        if (id !== null && !uuid.test(id)) throw new ApiError(400, 'INVALID_PROGRAM_ID', 'Invalid program ID.');
        return json({ versions: await readStrengthPrograms(db, id) });
      }
      if (request.method === 'POST') return json({ version: await saveStrengthProgram(db, await body(request, programLimits.bytes)) });
    }
    if (path === '/api/together/gyms') {
      if (expectedOwner !== db.owner) throw new ApiError(409, 'ACCOUNT_CHANGED', 'Open this account again to continue.');
      if (request.method === 'GET') return json(await readGymProfileShares(db, url.searchParams.get('group')));
      if (request.method === 'POST') return json(await changeGymProfileShare(db, await body(request)));
    }
    if (path === '/api/together/workouts') {
      if (expectedOwner !== db.owner) throw new ApiError(409, 'ACCOUNT_CHANGED', 'Open this account again to continue.');
      if (request.method === 'GET') return json(await readWorkoutShares(db, url.searchParams.get('group')));
      if (request.method === 'POST') return json(await changeWorkoutShare(db, await body(request)));
    }
    if (path === '/api/together') {
      if (expectedOwner !== db.owner) throw new ApiError(409, 'ACCOUNT_CHANGED', 'Open this account again to continue.');
      if (request.method === 'GET') return json(await readTogether(db));
      if (request.method === 'POST') return json(await changeTogether(db, await body(request), url.origin));
    }
    const defaultTimeZone = legacyOwner(db.owner) ? timeZoneName(env.FORTH_TIME_ZONE) ?? 'Europe/Belgrade' : 'UTC';
    let preferencesRequest: Promise<AccountPreferences> | undefined;
    const preferences = () => preferencesRequest ??= readAccountPreferences(db, defaultTimeZone);
    if (path === '/api/account/preferences' || path === '/api/strength/sessions') {
      if (expectedOwner !== db.owner) throw new ApiError(409, 'ACCOUNT_CHANGED', 'Open this account again to continue.');
      if (path === '/api/account/preferences') {
        if (request.method === 'GET') return json(await preferences());
        if (request.method === 'PUT') {
          const saved = await saveAccountPreferences(db, defaultTimeZone, await body(request));
          return json(saved, saved.status === 'applied' ? 200 : 409);
        }
      } else {
        if (env.FORTH_STRENGTH_SYNC_ENABLED !== 'true') {
          throw new ApiError(503, 'WORKOUT_SYNC_DISABLED', 'Workout sync is currently paused.');
        }
        if (request.method === 'GET') {
          const id = url.searchParams.get('session');
          if (id !== null) return json({ session: await readWorkoutById(db, id) });
          if (url.searchParams.get('archive') === '1') return json(await readWorkoutArchive(db, url.searchParams.get('cursor')));
          return json({ sessions: await readWorkoutSessions(db) });
        }
        if (request.method === 'POST') {
          const result = await syncWorkoutSession(db, await body(request, programLimits.bytes));
          return json(result, result.status === 'applied' ? 200 : 409);
        }
      }
    }
    if (path === '/api/account/invitations' && request.method === 'POST') {
      if (!setupUrl || !identity.mayInvite || expectedOwner !== db.owner) {
        throw new ApiError(403, 'INVITATION_FORBIDDEN', 'Account invitations are unavailable for this session.');
      }
      const { email } = await body(request);
      if (!await auth.invite(accountEmail(email), setupUrl)) {
        throw new ApiError(422, 'INVITATION_REJECTED', 'The invitation could not be sent. Check the address and account status.');
      }
      return json({ sent: true }, 202);
    }

    const today = async () => new Intl.DateTimeFormat('sv-SE', { timeZone: (await preferences()).timeZone,
      year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const intervals = () => {
      if (!intervalsConfigured(db.owner)) throw new ApiError(503, 'INTERVALS_NOT_CONFIGURED', 'Intervals.icu is unavailable for this account.');
      return new IntervalsClient({ apiKey: env.INTERVALS_API_KEY, fetch: fetcher });
    };
    const afterResponse = (task: () => Promise<void>) => {
      if (waitUntil) waitUntil(task().catch(() => {}));
    };
    const refreshCalendar = async () => {
      const localDay = await today();
      await matchImportedWorkouts(db, localDay);
      if (exportConfigured(db.owner)) {
        await syncPlannedWorkouts(db, intervals(), localDay);
      }
    };
    if (path === '/api/intervals/history' && request.method === 'GET') {
      return json(await readIntervalsHistory(db, url.searchParams.get('through'), url.searchParams.get('include') === 'today'));
    }


    if (path === '/api/intervals/history/older' && request.method === 'GET') {
      return json(await readOlderIntervalsWorkouts(db, url.searchParams.get('before'), url.searchParams.get('cursor')));
    }

    if (path === '/api/intervals/status' && request.method === 'GET') {
      const account = await readIntervalsStatus(db);
      return json({ lastSyncAt: account?.last_sync_at ?? null,
        enabled: intervalsConfigured(db.owner) && account?.state !== 'disabled',
        exportEnabled: exportConfigured(db.owner) && account?.export_enabled === true,
        calendar: account?.export_enabled && exportConfigured(db.owner)
          ? await calendarSyncStatus(db) : null });
    }
    if (path === '/api/intervals/calendar' && request.method === 'POST') {
      if (env.INTERVALS_EXPORT_ENABLED !== 'true') throw new ApiError(403, 'EXPORT_DISABLED', 'Calendar sync is paused on the server.');
      intervals();
      const { enabled } = await body(request);
      if (typeof enabled !== 'boolean') throw new ApiError(400, 'INVALID_EXPORT_SETTING', 'Choose whether to sync approved workouts.');
      const exportEnabled = await db.rpc<boolean>('forth_set_intervals_export', { p_enabled: enabled });
      if (exportEnabled) afterResponse(async () => syncPlannedWorkouts(db, intervals(), await today()));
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
      const localDay = await today();
      const result = await refreshIntervals(db, client, localDay, input.force === true);
      if (result.state === 'refreshed') {
        afterResponse(async () => {
          await matchImportedWorkouts(db, localDay);
          await warmRecentIntervalsDetail(db, client, localDay);
        });
      }
      if (exportConfigured(db.owner)) afterResponse(() => syncPlannedWorkouts(db, client, localDay));
      return json(result);
    }
    if (path === '/api/plans/session' && request.method === 'POST') {
      const result = await changePlanSession(db, await today(), await body(request));
      afterResponse(refreshCalendar);
      return json(result);
    }
    if (path === '/api/intervals/matches' && request.method === 'GET') {
      return json(await readMatchReview(db, await today(), url.searchParams.get('revision'), url.searchParams.get('session')));
    }
    if (path === '/api/intervals/matches' && request.method === 'POST') {
      return json(await updateWorkoutMatch(db, await body(request)));
    }
    if (path === '/api/data-sync' || path === '/api/strength-data-sync') {
      const strength = path === '/api/strength-data-sync';
      if (expectedOwner !== db.owner) {
        throw new ApiError(409, 'ACCOUNT_CHANGED', 'The active account changed. Open your account again to sync.');
      }
      if (request.method === 'GET') {
        const after = url.searchParams.get('after');
        if (after === null || !/^\d+$/.test(after) || !isRevision(Number(after))) {
          throw new ApiError(400, 'INVALID_CURSOR', 'Invalid sync cursor.');
        }
        const rows = await db.userRpc<SyncRecord[]>(strength ? 'forth_read_strength_sync' : 'forth_read_sync', { p_after: Number(after) });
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
            || isStrengthDataKey(key) !== strength || (strength && legacy !== false)
            || (value !== null && typeof value !== 'string') || (base !== null && typeof base !== 'string')
            || !isRevision(baseRevision) || typeof legacy !== 'boolean'
            || (previousId !== undefined && (typeof previousId !== 'string' || !uuid.test(previousId)))
            || (legacy && (value === null || base !== null || baseRevision !== 0 || previousId !== undefined))) {
            throw new ApiError(400, 'INVALID_MUTATION', 'Invalid sync operation.');
          }
          ids.add(id.toLowerCase());
          if (legacy && !legacyOwner(db.owner)) {
            throw new ApiError(403, 'LEGACY_IMPORT_FORBIDDEN', 'Only the original account can import this browser’s legacy records.');
          }
          return { id, key, value, base, baseRevision, legacy, previousId };
        });
        const rows = await db.userRpc<SyncRecord[]>('forth_apply_sync', { p_operations: intents });
        return json({ rows });
      }
    }

    if (path === '/api/plans/review' && request.method === 'GET') return json(await readEngineReview(db, await today()));
    if (request.method === 'POST' && (path === '/api/plans/review' || path === '/api/plans/reverse')) {
      const result = await (path.endsWith('/reverse') ? undoEngineMove : applyEngineMove)(db, await today(), await body(request));
      afterResponse(refreshCalendar);
      return json(result);
    }
    if (path === '/api/plans/active' && request.method === 'GET') return json({ ...await readPublishedPlan(db), userId: db.owner });
    if (path === '/api/plans/preview' && request.method === 'POST') {
      return json(await buildPlan(db, (await preferences()).timeZone, (await body(request)).inputs));
    }
    if (path === '/api/plans/approve' && request.method === 'POST') {
      const approved = await publishPlan(db, (await preferences()).timeZone, await body(request));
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
