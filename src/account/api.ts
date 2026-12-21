export type Session = { configured: boolean; authenticated: boolean; intervalsConfigured: boolean; exportConfigured: boolean };
export type ImportCounts = {
  saved: number;
  quality: { received: number; rejected: number; duplicates: number; conflicts: number; invalidMetrics: number; restricted: number; empty: number };
};
export type SyncResult = { activities: ImportCounts; wellness: ImportCounts };

export const localSession: Session = {
  configured: false, authenticated: false, intervalsConfigured: false, exportConfigured: false,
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
  return fetch(path, {
    ...init,
    headers: { accept: 'application/json', ...(init.body ? { 'content-type': 'application/json' } : {}) },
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

function readSession(value: unknown): Session {
  if (typeof value === 'object' && value !== null
    && 'configured' in value && typeof value.configured === 'boolean'
    && 'authenticated' in value && typeof value.authenticated === 'boolean'
    && 'intervalsConfigured' in value && typeof value.intervalsConfigured === 'boolean') {
    return {
      configured: value.configured,
      authenticated: value.authenticated,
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
