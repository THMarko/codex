import { accountProtocol, isRevision, isStrengthDataKey, isSyncRecord, type SyncOperation, type SyncRecord } from '../../packages/user-sync/src/contract';
import { readTrainingPreferences, type TrainingPreferences } from '../../packages/user-sync/src/trainingPreferences';
import {
  timeZoneName, workoutDraft, type AccountPreferences, type WorkoutOperation, type WorkoutSession, type WorkoutSyncResult,
} from '../../packages/user-sync/src/workoutSession';

export type Session = {
  configured: boolean; authenticated: boolean; userId: string | null; intervalsConfigured: boolean; exportConfigured: boolean;
  legacyBrowserImport: boolean; passwordRecovery: boolean; canInviteAccounts: boolean; strengthSync: boolean;
  timeZone?: string;
  displayName?: string;
  onboarding?: boolean;
  betaEnabled?: boolean;
  admin?: boolean;
};
export type ImportCounts = {
  saved: number;
  quality: { received: number; rejected: number; duplicates: number; conflicts: number; invalidMetrics: number; restricted: number; empty: number };
};
export type SyncResult = { activities: ImportCounts; wellness: ImportCounts };

export const localSession: Session = {
  configured: false, authenticated: false, userId: null, intervalsConfigured: false, exportConfigured: false,
  legacyBrowserImport: false, passwordRecovery: false, canInviteAccounts: false, strengthSync: false,
};

export class AccountError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryAfter: string | null,
    readonly code: string | null,
  ) {
    super(message);
  }
}

let accountScope: { owner: string; lifetime: AbortController } | null = null;

export function bindAccountRequests(owner: string) {
  accountScope?.lifetime.abort();
  const scope = { owner, lifetime: new AbortController() };
  accountScope = scope;
  return () => {
    scope.lifetime.abort();
    if (accountScope === scope) accountScope = null;
  };
}

export async function request(path: string, init: RequestInit, timeout = 15_000) {
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  headers.set(accountProtocol.header, accountProtocol.version);
  if (init.body) headers.set('Content-Type', 'application/json');
  const scope = accountScope;
  if (scope && !headers.has('X-Forth-User')) headers.set('X-Forth-User', scope.owner);
  const signal = init.signal ?? AbortSignal.timeout(timeout);
  return fetch(path, {
    ...init,
    headers,
    credentials: 'same-origin',
    cache: 'no-store',
    signal: scope ? AbortSignal.any([scope.lifetime.signal, signal]) : signal,
  });
}

async function readResult(response: Response) {
  if (response.status === 204) return null;
  const value = response.headers.get('content-type')?.includes('application/json')
    ? await response.json().catch(() => null)
    : null;
  if (!response.ok || !value) {
    const message = typeof value?.error?.message === 'string' ? value.error.message : 'FORTH could not reach its account service.';
    const code = typeof value?.error?.code === 'string' ? value.error.code : null;
    throw new AccountError(message, response.status, response.headers.get('retry-after'), code);
  }
  return value;
}

export function readSession(value: unknown): Session {
  if (typeof value === 'object' && value !== null
    && 'configured' in value && typeof value.configured === 'boolean'
    && 'authenticated' in value && typeof value.authenticated === 'boolean'
    && (!value.authenticated || ('userId' in value && typeof value.userId === 'string'
      && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/.test(value.userId)))
    && 'intervalsConfigured' in value && typeof value.intervalsConfigured === 'boolean') {
    return {
      configured: value.configured,
      authenticated: value.authenticated,
      userId: value.authenticated && 'userId' in value ? value.userId as string : null,
      intervalsConfigured: value.intervalsConfigured,
      exportConfigured: 'exportConfigured' in value && value.exportConfigured === true,
      legacyBrowserImport: 'legacyBrowserImport' in value && value.legacyBrowserImport === true,
      passwordRecovery: 'passwordRecovery' in value && value.passwordRecovery === true,
      canInviteAccounts: 'canInviteAccounts' in value && value.canInviteAccounts === true,
      strengthSync: 'strengthSync' in value && value.strengthSync === true,
      betaEnabled: 'betaEnabled' in value && value.betaEnabled === true,
      admin: value.authenticated && 'admin' in value && value.admin === true,
      ...('displayName' in value && typeof value.displayName === 'string' ? { displayName: value.displayName.slice(0, 60) } : {}),
      ...('onboarding' in value && value.onboarding === true ? { onboarding: true } : {}),
    };
  }
  throw new Error('The account service returned an invalid session.');
}

export async function fetchSession(signal: AbortSignal): Promise<Session> {
  const response = await request('/api/session', { signal });
  // Vite's standalone dev server may return the SPA document for an unknown route.
  if (import.meta.env.DEV && (response.status === 404 || (response.ok && response.headers.get('content-type')?.includes('text/html')))) {
    return localSession;
  }
  return readSession(await readResult(response));
}

export async function signIn(email: string, password: string): Promise<Session> {
  const response = await request('/api/session', { method: 'POST', body: JSON.stringify({ email, password }) });
  return readSession(await readResult(response));
}

export async function signOut() {
  await readResult(await request('/api/session', { method: 'DELETE' }));
}

export async function requestPasswordReset(email: string) {
  await readResult(await request('/api/account/recovery', { method: 'POST', body: JSON.stringify({ email }) }));
}

export type PasswordLink = { tokenHash: string; type: 'invite' | 'recovery' };

export async function finishPasswordSetup(link: PasswordLink, password: string) {
  const response = await request('/api/account/password', { method: 'POST', body: JSON.stringify({ ...link, password }) });
  return readSession(await readResult(response));
}

export async function inviteAccount(email: string) {
  await readResult(await request('/api/account/invitations', { method: 'POST', body: JSON.stringify({ email }) }));
}

export function accountPreferences(value: unknown): AccountPreferences {
  const input = value as Partial<AccountPreferences> | null;
  const timeZone = timeZoneName(input?.timeZone);
  if (!timeZone || !isRevision(input?.revision)) throw new Error('The account service returned invalid preferences.');
  return { timeZone, revision: input.revision,
    ...(input.training !== undefined ? { training: readTrainingPreferences(input.training) } : {}) };
}

export async function fetchAccountPreferences(owner: string, signal: AbortSignal) {
  const response = await request('/api/account/preferences', {
    signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]), headers: { 'X-Forth-User': owner },
  });
  return accountPreferences(await readResult(response));
}

export async function saveAccountPreferences(owner: string, preferences: { revision: number } &
  ({ timeZone: string } | { training: TrainingPreferences })) {
  const response = await request('/api/account/preferences', {
    method: 'PUT', headers: { 'X-Forth-User': owner }, body: JSON.stringify(preferences),
  });
  const conflict = await reviewResult(response);
  const result = conflict ?? await readResult(response);
  return { review: !!conflict, preferences: accountPreferences(result?.preferences) };
}

async function reviewResult(response: Response) {
  if (response.status !== 409) return null;
  const value = await response.clone().json().catch(() => null);
  return value?.status === 'review' ? value : null;
}

function syncedWorkout(value: unknown): WorkoutSession {
  const snapshot = value as Partial<WorkoutSession> | null;
  const draft = workoutDraft(snapshot);
  if (!draft || !snapshot || !isRevision(snapshot.revision) || snapshot.revision === 0
    || typeof snapshot.localDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(snapshot.localDate)) {
    throw new Error('The workout service returned an invalid session.');
  }
  return { ...draft, revision: snapshot.revision, localDate: snapshot.localDate };
}

export function workoutTransport(owner: string) {
  const headers = { 'X-Forth-User': owner };
  const scopedSignal = (signal: AbortSignal) => AbortSignal.any([signal, AbortSignal.timeout(20_000)]);
  return {
    async pull(signal: AbortSignal) {
      const data = await readResult(await request('/api/strength/sessions', { headers, signal: scopedSignal(signal) }));
      if (!Array.isArray(data?.sessions)) throw new Error('The workout list could not be read.');
      return data.sessions.map(syncedWorkout);
    },
    async byId(id: string, signal: AbortSignal) {
      const params = new URLSearchParams({ session: id });
      const data = await readResult(await request('/api/strength/sessions?' + params, { headers, signal: scopedSignal(signal) }));
      return data?.session === null ? null : syncedWorkout(data?.session);
    },
    async archive(cursor: string | null, signal: AbortSignal) {
      const params = new URLSearchParams({ archive: '1' });
      if (cursor) params.set('cursor', cursor);
      const data = await readResult(await request('/api/strength/sessions?' + params, { headers, signal: scopedSignal(signal) }));
      if (!Array.isArray(data?.sessions) || (data.nextCursor !== null &&
        (typeof data.nextCursor !== 'string' || !data.nextCursor || data.nextCursor === cursor))) {
        throw new Error('The workout history could not be read.');
      }
      return { sessions: data.sessions.map(syncedWorkout) as WorkoutSession[], nextCursor: data.nextCursor as string | null };
    },
    async push(operation: WorkoutOperation, signal: AbortSignal): Promise<WorkoutSyncResult> {
      const response = await request('/api/strength/sessions', {
        headers, signal: scopedSignal(signal), method: 'POST', body: JSON.stringify(operation),
      });
      const conflict = await reviewResult(response);
      if (conflict && ['revision', 'active_session', 'immutable'].includes(conflict.reason)) {
        return { status: 'review', reason: conflict.reason, session: conflict.session ? syncedWorkout(conflict.session) : null };
      }
      const result = await readResult(response);
      if (result?.status !== 'applied') throw new Error('FORTH could not verify the workout acknowledgement.');
      return { status: 'applied', session: syncedWorkout(result.session) };
    },
  };
}

export function syncTransport(owner: string, strength = false) {
  const endpoint = strength ? '/api/strength-data-sync' : '/api/data-sync';
  async function sync(path: string, signal: AbortSignal, operations?: SyncOperation[]): Promise<SyncRecord[]> {
    const response = await request(path, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
      headers: { 'X-Forth-User': owner },
      method: operations ? 'POST' : 'GET',
      body: operations ? JSON.stringify({ operations }) : undefined,
    });
    const result = await readResult(response);
    if (!Array.isArray(result?.rows) || !result.rows.every((row: unknown) => isSyncRecord(row) && isStrengthDataKey(row.key) === strength)) {
      throw new Error('Invalid sync result');
    }
    return result.rows;
  }
  return {
    pull: (after: number, signal: AbortSignal) => sync(endpoint + '?after=' + after, signal),
    push: (operations: SyncOperation[], signal: AbortSignal) => sync(endpoint, signal, operations),
  };
}

export async function syncIntervals(from: string, toExclusive: string): Promise<SyncResult> {
  const response = await request('/api/intervals/sync', { method: 'POST', body: JSON.stringify({ from, toExclusive }) }, 45_000);
  const result = await readResult(response);
  if (!validCounts(result?.activities) || !validCounts(result?.wellness)) throw new Error('Invalid import result.');
  return result;
}

function validCounts(value: ImportCounts | undefined): value is ImportCounts {
  if (!value?.quality) return false;
  const { received, rejected, duplicates, conflicts, invalidMetrics, restricted, empty } = value.quality;
  return [value.saved, received, rejected, duplicates, conflicts, invalidMetrics, restricted, empty]
    .every(count => Number.isSafeInteger(count) && count >= 0);
}

export type IntervalsStatus = {
  lastSyncAt: string | null; enabled: boolean; exportEnabled: boolean;
  calendar: { pending: number; failed: number } | null;
};

export async function fetchIntervalsStatus(signal: AbortSignal): Promise<IntervalsStatus> {
  return readResult(await request('/api/intervals/status', { signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]) }));
}

export async function requestIntervalsRefresh(force: boolean, signal: AbortSignal): Promise<{
  state: 'current' | 'refreshed' | 'deferred' | 'disabled'; lastSyncAt: string | null;
}> {
  return readResult(await request('/api/intervals/refresh', {
    method: 'POST', body: JSON.stringify({ force }), signal: AbortSignal.any([signal, AbortSignal.timeout(50_000)]),
  }));
}

export async function workoutRequest<T>(path: string, data?: object, signal?: AbortSignal): Promise<T> {
  return readResult(await request('/api/' + path, {
    method: data ? 'POST' : 'GET', body: data ? JSON.stringify(data) : undefined,
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000),
  }));
}
