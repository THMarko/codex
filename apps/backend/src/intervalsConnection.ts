import { IntervalsClient } from '../../../packages/intervals/src/index';
import { ApiError } from './http';
import { readIntervalsStatus } from './intervals';
import type { Bindings, Supabase } from './supabase';

const activity = 'ACTIVITY:READ';
const wellness = 'WELLNESS:READ';
const calendar = 'CALENDAR:WRITE';
const provider = 'https://intervals.icu';
export const callbackPath = '/api/intervals/connect/callback';
const encoder = new TextEncoder();

const encode = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const decode = (value: string) => Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const digest = async (value: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value)));
const stateDigest = async (value: string) => Array.from(await digest(value), byte => byte.toString(16).padStart(2, '0')).join('');
const random = () => encode(crypto.getRandomValues(new Uint8Array(32)));
const athleteId = (id: unknown) => typeof id === 'string' ? /^i?([1-9]\d{0,19})$/.exec(id)?.[1] : undefined;
type Grant = { athlete: string; sealed: string; scopes: string[] };

function settings(env: Bindings) {
  const { INTERVALS_OAUTH_CLIENT_ID: id, INTERVALS_OAUTH_CLIENT_SECRET: secret,
    INTERVALS_OAUTH_REDIRECT_URI: redirect, INTERVALS_OAUTH_TOKEN_KEY: key } = env;
  if (!id || !secret || !redirect || !key || !/^[\w-]{43}$/.test(key)) return null;
  try {
    const url = new URL(redirect);
    if (url.href !== url.origin + callbackPath || url.protocol !== 'https:') return null;
    return { id, secret, redirect, key: decode(key) };
  } catch {
    return null;
  }
}

function context(db: Supabase, athlete: string) {
  return encoder.encode(JSON.stringify(['forth-intervals-v1', db.owner, athlete]));
}
async function seal(keyBytes: Uint8Array<ArrayBuffer>, db: Supabase, athlete: string, token: string) {
  const key = await crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: context(db, athlete) }, key,
    encoder.encode(token));
  return encode(iv) + '.' + encode(new Uint8Array(ciphertext));
}
async function unseal(keyBytes: Uint8Array<ArrayBuffer>, db: Supabase, grant: Pick<Grant, 'athlete' | 'sealed'>) {
  const [iv, token] = grant.sealed.split('.');
  if (!iv || !token) throw new Error('Invalid saved connection');
  const key = await crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['decrypt']);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: decode(iv), additionalData: context(db, grant.athlete) }, key, decode(token));
  return new TextDecoder().decode(plain);
}

export async function intervalsConnection(db: Supabase, env: Bindings, origin: string, legacyAvailable: boolean, fetcher: typeof fetch) {
  const oauth = settings(env);
  const [account, grant] = await Promise.all([readIntervalsStatus(db),
    oauth ? db.rpc<Grant | null>('forth_read_intervals_grant', {}) : null]);
  const active = account?.state !== 'disabled' && env.FORTH_INTERVALS_PAUSED !== 'true';
  const mode = active && grant ? 'oauth' : active && legacyAvailable ? 'legacy' : null;
  const canExport = mode !== null && env.INTERVALS_EXPORT_ENABLED === 'true'
    && (mode === 'legacy' || !!grant?.scopes.includes(calendar));
  return {
    account, mode, canExport, legacyAvailable,
    oauthAvailable: oauth?.redirect === origin + callbackPath && env.FORTH_INTERVALS_PAUSED !== 'true',
    async client() {
      if (mode === 'legacy') return new IntervalsClient({ apiKey: env.INTERVALS_API_KEY, fetch: fetcher });
      if (mode === 'oauth' && oauth && grant) {
        const accessToken = await unseal(oauth.key, db, grant).catch(() => null);
        if (accessToken) return new IntervalsClient({ accessToken, wellness: grant.scopes.includes(wellness), fetch: fetcher });
      }
      throw new ApiError(503, 'INTERVALS_NOT_CONFIGURED', 'Intervals.icu is unavailable for this account.');
    },
  };
}

export async function changeIntervalsConnection(db: Supabase, env: Bindings, origin: string, legacyAvailable: boolean,
  fetcher: typeof fetch, input: Record<string, unknown>) {
  const oauth = settings(env);
  if (input.action === 'pause' || (input.action === 'resume' && legacyAvailable)) {
    const result = await db.rpc<{ blocked?: boolean; athlete?: string; sealed?: string }>('forth_pause_intervals',
      { p_resume_legacy: input.action === 'resume' });
    if (result.blocked) throw new ApiError(409, 'CONNECTION_ACTIVE', 'Disconnect the OAuth connection first.');
    if (!result.sealed || !result.athlete) return { saved: true };
    const token = oauth && await unseal(oauth.key, db, { athlete: result.athlete, sealed: result.sealed }).catch(() => null);
    const response = token && await fetcher(provider + '/api/v1/disconnect-app', {
      method: 'DELETE', headers: { Authorization: 'Bearer ' + token }, redirect: 'error', signal: AbortSignal.timeout(8000),
    }).catch(() => null);
    return { saved: true, revoked: !!response && (response.ok || response.status === 401 || response.status === 404) };
  }
  if (input.action !== 'connect') throw new ApiError(400, 'INVALID_CONNECTION_ACTION', 'Choose a valid connection action.');
  if (!oauth || oauth.redirect !== origin + callbackPath || env.FORTH_INTERVALS_PAUSED === 'true') {
    throw new ApiError(503, 'OAUTH_UNAVAILABLE', 'Intervals.icu authorization is unavailable on this address.');
  }
  const state = random();
  const verifier = random();
  const scopes = [activity];
  if (input.wellness === true) scopes.push(wellness);
  if (input.calendar === true && env.INTERVALS_EXPORT_ENABLED === 'true') scopes.push(calendar);
  await db.rpc('forth_begin_intervals_oauth', { p_state: await stateDigest(state), p_verifier: verifier, p_scopes: scopes });
  const params = new URLSearchParams({ client_id: oauth.id, redirect_uri: oauth.redirect, scope: scopes.join(','),
    response_type: 'code', state, code_challenge: encode(await digest(verifier)), code_challenge_method: 'S256' });
  return { authorizeUrl: provider + '/oauth/authorize?' + params };
}

export async function finishIntervalsConnection(db: Supabase, env: Bindings, origin: string, legacyAvailable: boolean,
  fetcher: typeof fetch, input: Record<string, unknown>) {
  const oauth = settings(env);
  if (!oauth || oauth.redirect !== origin + callbackPath || env.FORTH_INTERVALS_PAUSED === 'true'
    || typeof input.state !== 'string' || !/^[\w-]{43}$/.test(input.state)) return 'unavailable';
  const state = await stateDigest(input.state);
  const attempt = await db.rpc<{ verifier: string; scopes: string[] } | null>('forth_claim_intervals_oauth', { p_state: state });
  if (!attempt) return 'unavailable';
  if (input.denied === true) return 'declined';
  if (typeof input.code !== 'string' || input.code.length < 1 || input.code.length > 1024) return 'unavailable';
  const response = await fetcher(provider + '/api/oauth/token', {
    method: 'POST', body: new URLSearchParams({ client_id: oauth.id, client_secret: oauth.secret, code: input.code,
      redirect_uri: oauth.redirect, code_verifier: attempt.verifier }),
    redirect: 'error', signal: AbortSignal.timeout(8000),
  }).catch(() => null);
  if (!response?.ok) return 'unavailable';
  const token = await response.json().catch(() => null);
  const athlete = athleteId(token?.athlete?.id);
  if (!athlete || typeof token.access_token !== 'string'
    || !/^[\x21-\x7e]{1,512}$/.test(token.access_token) || typeof token.token_type !== 'string'
    || token.token_type.toLowerCase() !== 'bearer' || typeof token.scope !== 'string') return 'unavailable';
  const returnedScopes = token.scope.split(/[\s,]+/);
  const scopes = attempt.scopes.filter(scope => returnedScopes.includes(scope));
  if (!scopes.includes(activity)) return 'unavailable';
  if (legacyAvailable) {
    const legacy = new IntervalsClient({ apiKey: env.INTERVALS_API_KEY, fetch: fetcher });
    if (athleteId(await legacy.ownAthleteId().catch(() => null)) !== athlete) return 'unavailable';
  }
  const saved = await db.rpc<boolean>('forth_save_intervals_grant', {
    p_state: state, p_athlete: athlete, p_sealed: await seal(oauth.key, db, athlete, token.access_token), p_scopes: scopes,
  });
  return saved ? 'connected' : 'unavailable';
}

export function intervalsCallbackPage() {
  return new Response('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="referrer" content="no-referrer"><title>FORTH · Intervals.icu</title><main><p>Finishing the Intervals.icu connection…</p><p><a href="/settings?section=integrations">Back to FORTH settings</a></p></main><script src="/intervals-callback.js" defer></script></html>', {
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store',
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'",
      'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' },
  });
}
