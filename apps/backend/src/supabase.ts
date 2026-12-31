import { ApiError, uuid } from './http';

export type Bindings = {
  SUPABASE_URL?: string;
  SUPABASE_PUBLISHABLE_KEY?: string;
  SUPABASE_SERVER_KEY?: string;
  FORTH_OWNER_USER_ID?: string;
  FORTH_MULTI_USER_ENABLED?: string;
  FORTH_INVITE_ONLY_ENABLED?: string;
  FORTH_ACCOUNT_ORIGIN?: string;
  FORTH_BETA_ORIGIN?: string;
  FORTH_TIME_ZONE?: string;
  FORTH_STRENGTH_SYNC_ENABLED?: string;
  FORTH_ENGINE_LAB_ENABLED?: string;
  FORTH_INTERVALS_PAUSED?: string;
  INTERVALS_API_KEY?: string;
  INTERVALS_EXPORT_ENABLED?: string;
};

type AuthUser = { id?: string; email?: string; email_confirmed_at?: string; invited_at?: string; is_anonymous?: boolean; user_metadata?: { full_name?: unknown; name?: unknown; forth_onboard?: unknown } };
type AuthTokens = { access_token: string; refresh_token: string; expires_in: number; user: AuthUser };
type Identity = { userId: string; token: string; displayName?: string; onboarding?: boolean; mayInvite: boolean; admin?: boolean; sessionId?: string };
const inviteOwner = "horvathmarkbence2006@gmail.com";
type Grant = Identity & { tokens: AuthTokens };
type Send = (path: string, key: string, method: string, payload?: object, token?: string) => Promise<Response>;
type InternalTable = 'intervals_activity_details' | 'intervals_match_exclusions' | 'outbox_jobs';
export type PasswordLinkType = 'invite' | 'recovery';
const access = '__Host-forth-access';
const refresh = '__Host-forth-refresh';
const authToken = /^[A-Za-z0-9._~-]{1,3700}$/;

export function cookie(request: Request, name = access) {
  for (const item of (request.headers.get('cookie') ?? '').split(';')) {
    const prefix = `${name}=`;
    const entry = item.trim();
    if (entry.startsWith(prefix)) {
      const value = entry.slice(prefix.length);
      return authToken.test(value) ? value : null;
    }
  }
  return null;
}

function setCookie(headers: Headers, name: string, value: string, maxAge: number) {
  headers.append('Set-Cookie', `${name}=${value}; Max-Age=${maxAge}; Path=/; Secure; HttpOnly; SameSite=Strict`);
}

export function sessionCookies(tokens?: AuthTokens): Headers {
  const headers = new Headers();
  setCookie(headers, access, tokens?.access_token ?? '', tokens ? Math.max(1, Math.min(3600, tokens.expires_in - 15)) : 0);
  setCookie(headers, refresh, tokens?.refresh_token ?? '', tokens ? 7 * 86400 : 0);
  return headers;
}

export class SupabaseAuth {
  private readonly base: string;
  readonly legacyOwner: string | null;

  constructor(private readonly env: Bindings, private readonly fetcher: typeof fetch) {
    this.base = env.SUPABASE_URL?.replace(/\/$/, '') ?? '';
    const owner = env.FORTH_OWNER_USER_ID?.toLowerCase() ?? '';
    this.legacyOwner = uuid.test(owner) ? owner : null;
  }

  get configured() {
    return (/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(this.base) || this.base === 'http://127.0.0.1:54321')
      && !!this.env.SUPABASE_PUBLISHABLE_KEY && !!this.env.SUPABASE_SERVER_KEY
      && (this.env.FORTH_MULTI_USER_ENABLED === 'true' || this.legacyOwner !== null);
  }

  get betaOrigin() { return this.env.FORTH_BETA_ORIGIN; }

  async betaRpc<T>(name: string, params: object): Promise<T> {
    const key = this.env.SUPABASE_SERVER_KEY!;
    const response = await this.send('/rest/v1/rpc/forth_beta_' + name, key, 'POST', params,
      key.startsWith('sb_secret_') ? undefined : key);
    if (!response.ok) throw new ApiError(503, 'BETA_UNAVAILABLE', 'The account service is temporarily unavailable.');
    return response.json();
  }

  private async identityFor(user: AuthUser | undefined, token: string): Promise<Identity | null> {
    const id = this.userId(user);
    if (!id) return null;
    const profile = this.profile(id, user);
    if (!this.betaOrigin) return { userId: id, token, ...profile };
    let sessionId: unknown;
    try {
      const encoded = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      sessionId = JSON.parse(atob(encoded)).session_id;
    } catch { return null; }
    if (typeof sessionId !== 'string' || !uuid.test(sessionId)) return null;
    const access = await this.betaRpc<{ allowed: boolean; admin: boolean }>('access', { p_user_id: id, p_session: sessionId });
    return access.allowed ? { userId: id, token, ...profile, sessionId, admin: access.admin, mayInvite: false } : null;
  }

  passwordSetupUrl(origin: string) {
    if (origin !== this.env.FORTH_ACCOUNT_ORIGIN) return null;
    const url = new URL(origin);
    if (url.protocol !== 'https:' && !['127.0.0.1', 'localhost'].includes(url.hostname)) return null;
    return new URL('/account/setup', url).href;
  }

  private userId(user: AuthUser | undefined) {
    const id = typeof user?.id === 'string' ? user.id.toLowerCase() : '';
    if (user?.is_anonymous || !uuid.test(id)) return null;
    if (this.betaOrigin) return user?.email_confirmed_at ? id : null;
    if (id === this.legacyOwner) return id;
    if (this.env.FORTH_INVITE_ONLY_ENABLED === 'true') {
      return user?.invited_at && user.email_confirmed_at ? id : null;
    }
    return this.env.FORTH_MULTI_USER_ENABLED === 'true' ? id : null;
  }

  private displayName(user?: AuthUser) {
    const raw = user?.user_metadata?.full_name ?? user?.user_metadata?.name;
    if (typeof raw !== 'string') return undefined;
    const name = raw.trim().replace(/\s+/g, ' ').slice(0, 60);
    return name || undefined;
  }

  private profile(userId: string, user?: AuthUser) {
    const invitationsEnabled = this.env.FORTH_INVITE_ONLY_ENABLED === 'true' || this.env.FORTH_MULTI_USER_ENABLED === 'true';
    return {
      displayName: this.displayName(user), onboarding: userId !== this.legacyOwner && user?.user_metadata?.forth_onboard === true,
      mayInvite: invitationsEnabled && userId === this.legacyOwner && !!user?.email_confirmed_at
        && user.email?.trim().toLowerCase() === inviteOwner,
    };
  }

  private async send(path: string, key: string, method: string, payload?: object, token?: string) {
    const headers = new Headers({ apikey: key, Accept: 'application/json' });
    if (payload) headers.set('Content-Type', 'application/json');
    if (token) headers.set('Authorization', `Bearer ${token}`);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8_000);
    try {
      return await this.fetcher(`${this.base}${path}`, {
        method, headers, body: payload && JSON.stringify(payload), redirect: 'manual', signal: controller.signal,
      });
    } catch {
      const category = controller.signal.aborted ? 'DATABASE_TIMEOUT' : 'DATABASE_UNAVAILABLE';
      throw new ApiError(503, category, 'FORTH could not reach Supabase. Try again shortly.');
    } finally {
      clearTimeout(timer);
    }
  }

  private async auth(path: string, method = 'GET', payload?: object, token?: string, admin = false) {
    const key = admin ? this.env.SUPABASE_SERVER_KEY! : this.env.SUPABASE_PUBLISHABLE_KEY!;
    const response = await this.send(`/auth/v1/${path}`, key, method, payload, admin && !key.startsWith('sb_secret_') ? key : token);
    if (response.status === 429) throw new ApiError(429, 'AUTH_RATE_LIMITED', 'Too many sign-in attempts. Try again later.');
    if ([400, 401, 403, 422].includes(response.status)) return null;
    if (!response.ok) throw new ApiError(503, 'AUTH_UNAVAILABLE', 'Sign-in is temporarily unavailable.');
    return response;
  }

  async login(email: string, password: string) {
    return this.readTokens(await this.auth('token?grant_type=password', 'POST', { email, password }));
  }

  async renew(request: Request) {
    const token = cookie(request, refresh);
    return token ? this.readTokens(await this.auth('token?grant_type=refresh_token', 'POST', { refresh_token: token })) : null;
  }

  private async readTokens(response: Response | null): Promise<Grant | null> {
    if (!response) return null;
    const tokens = await response.json() as Partial<AuthTokens>;
    if (typeof tokens.access_token !== 'string' || !authToken.test(tokens.access_token)
      || typeof tokens.refresh_token !== 'string' || !authToken.test(tokens.refresh_token)
      || !Number.isFinite(tokens.expires_in)) return null;
    const identity = await this.identityFor(tokens.user, tokens.access_token);
    return identity ? { ...identity, tokens: tokens as AuthTokens } : null;
  }

  async identity(request: Request): Promise<Identity | null> {
    const token = cookie(request);
    if (!token) return null;
    const response = await this.auth('user', 'GET', undefined, token);
    if (!response) return null;
    const user = await response.json() as AuthUser;
    return this.identityFor(user, token);
  }

  async signOut(request: Request, maySignOut: (userId: string) => boolean) {
    const verified = await this.identity(request);
    const renewed = verified ? null : await this.renew(request);
    const identity = verified ?? renewed;
    if (!identity) return null;
    if (!maySignOut(identity.userId)) {
      return { refreshed: renewed?.tokens };
    }
    await this.auth('logout?scope=local', 'POST', undefined, identity.token);
    return null;
  }

  async recover(email: string, setupUrl: string) {
    await this.auth('recover?redirect_to=' + encodeURIComponent(setupUrl), 'POST', { email });
  }

  async invite(email: string, setupUrl: string) {
    return !!await this.auth('invite?redirect_to=' + encodeURIComponent(setupUrl), 'POST',
      { email, data: { forth_onboard: true } }, undefined, true);
  }

  async registerInvited(email: string, password: string, hash: string, verifyEmail: boolean,
    fields: { first_name: string; last_name: string; gender: 'male' | 'female' }) {
    try {
      return !!await this.auth('admin/users', 'POST', {
        email, password, email_confirm: !verifyEmail, app_metadata: { forth_registration: hash }, user_metadata: fields,
      }, undefined, true);
    } catch (error) {
      if (error instanceof ApiError && error.status === 429) throw error;
      // Auth may return a server error if another request already redeemed this invitation.
      return false;
    }
  }

  async sendVerification(email: string) {
    return !!await this.auth('resend?redirect_to=' + encodeURIComponent(this.betaOrigin! + '/account/confirm'),
      'POST', { email, type: 'signup' });
  }

  verifyRegistration(tokenHash: string) {
    return this.auth('verify', 'POST', { token_hash: tokenHash, type: 'email' }).then(response => this.readTokens(response));
  }

  async setPassword(tokenHash: string, type: PasswordLinkType, password: string) {
    const grant = await this.readTokens(await this.auth('verify', 'POST', { token_hash: tokenHash, type }));
    if (!grant) return null;
    if (!await this.auth('user', 'PUT', { password }, grant.token)) {
      throw new ApiError(422, 'PASSWORD_REJECTED', 'Supabase rejected the password. Request a fresh link and choose a different password.');
    }
    return grant;
  }

  database(identity: Identity) {
    return new Supabase(this.env, identity, this.send.bind(this));
  }
}

export class Supabase {
  readonly owner: string;

  constructor(private readonly env: Bindings, private readonly identity: Identity, private readonly send: Send) {
    this.owner = identity.userId;
  }

  private ownerPath(path: string) {
    const [table, query] = path.split('?', 2);
    const params = new URLSearchParams(query);
    params.set('user_id', 'eq.' + this.owner);
    return table + '?' + params;
  }

  async data<T>(path: string): Promise<T> {
    const response = await this.send('/rest/v1/' + this.ownerPath(path), this.env.SUPABASE_PUBLISHABLE_KEY!,
      'GET', undefined, this.identity.token);
    return this.readData(response);
  }

  internalData<T>(table: InternalTable, query: URLSearchParams) {
    return this.serverData<T>(this.ownerPath(table + '?' + query), 'GET');
  }

  private async serverData<T>(path: string, method: string, payload?: object): Promise<T> {
    const key = this.env.SUPABASE_SERVER_KEY!;
    // Legacy service_role JWTs additionally need the Bearer header. Secret keys use apikey.
    const response = await this.send(`/rest/v1/${path}`, key, method, payload, key.startsWith('sb_secret_') ? undefined : key);
    return this.readData(response);
  }

  rpc<T>(name: string, args: object) {
    return this.serverData<T>(`rpc/${name}`, 'POST', { ...args, p_user_id: this.owner });
  }

  async userRpc<T>(name: string, args: object): Promise<T> {
    const response = await this.send(`/rest/v1/rpc/${name}`, this.env.SUPABASE_PUBLISHABLE_KEY!, 'POST', args, this.identity.token);
    return this.readData(response);
  }

  private async readData<T>(response: Response): Promise<T> {
    if (response.status === 401) throw new ApiError(401, 'SESSION_REQUIRED', 'Sign in to continue.');
    if (!response.ok) throw new ApiError(502, 'DATABASE_REQUEST_FAILED', 'FORTH could not complete the database request.');
    if (response.status === 204) return undefined as T;
    return await response.json() as T;
  }
}
