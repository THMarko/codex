import { isSyncRecord, type SyncOperation, type SyncRecord } from '../../packages/user-sync/src/contract';

export type Session = {
  configured: boolean; authenticated: boolean; userId: string | null; intervalsConfigured: boolean; exportConfigured: boolean;
};
export type ImportCounts = {
  saved: number;
  quality: { received: number; rejected: number; duplicates: number; conflicts: number; invalidMetrics: number; restricted: number; empty: number };
};
export type SyncResult = { activities: ImportCounts; wellness: ImportCounts };

export const localSession: Session = {
  configured: false, authenticated: false, userId: null, intervalsConfigured: false, exportConfigured: false,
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

async function request(path: string, init: RequestInit, timeout = 15_000) {
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  if (init.body) headers.set('Content-Type', 'application/json');
  return fetch(path, {
    ...init,
    headers,
    credentials: 'same-origin',
    cache: 'no-store',
    signal: init.signal ?? AbortSignal.timeout(timeout),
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

export function syncTransport(owner: string) {
  async function sync(path: string, signal: AbortSignal, operations?: SyncOperation[]): Promise<SyncRecord[]> {
    const response = await request(path, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
      headers: { 'X-Forth-User': owner },
      method: operations ? 'POST' : 'GET',
      body: operations ? JSON.stringify({ operations }) : undefined,
    });
    const result = await readResult(response);
    if (!Array.isArray(result?.rows) || !result.rows.every(isSyncRecord)) throw new Error('Invalid sync result');
    return result.rows;
  }
  return {
    pull: (after: number, signal: AbortSignal) => sync('/api/data-sync?after=' + after, signal),
    push: (operations: SyncOperation[], signal: AbortSignal) => sync('/api/data-sync', signal, operations),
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
