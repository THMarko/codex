import { ApiError, uuid } from './http';

export type Bindings = {
  SUPABASE_URL?: string;
  SUPABASE_PUBLISHABLE_KEY?: string;
  SUPABASE_SERVER_KEY?: string;
  FORTH_OWNER_USER_ID?: string;
  FORTH_TIME_ZONE?: string;
  INTERVALS_API_KEY?: string;
  INTERVALS_EXPORT_ENABLED?: string;
};

type Tokens = { access_token: string; refresh_token: string; expires_in: number; user?: { id?: string } };
const access = '__Host-forth-access';
const refresh = '__Host-forth-refresh';

export function cookie(request: Request, name = access) {
  for (const item of (request.headers.get('cookie') ?? '').split(';')) {
    const prefix = `${name}=`;
    const entry = item.trim();
    if (entry.startsWith(prefix)) {
      const value = entry.slice(prefix.length);
      return /^[A-Za-z0-9._~-]{1,3700}$/.test(value) ? value : null;
    }
  }
  return null;
}

function setCookie(headers: Headers, name: string, value: string, maxAge: number) {
  headers.append('Set-Cookie', `${name}=${value}; Max-Age=${maxAge}; Path=/; Secure; HttpOnly; SameSite=Strict`);
}

export function sessionCookies(tokens?: Tokens): Headers {
  const headers = new Headers();
  setCookie(headers, access, tokens?.access_token ?? '', tokens ? Math.max(1, Math.min(3600, tokens.expires_in - 15)) : 0);
  setCookie(headers, refresh, tokens?.refresh_token ?? '', tokens ? 7 * 86400 : 0);
  return headers;
}

export class Supabase {
  private readonly base: string;
  readonly owner: string;

  constructor(private readonly env: Bindings, private readonly fetcher: typeof fetch) {
    this.base = env.SUPABASE_URL?.replace(/\/$/, '') ?? '';
    this.owner = env.FORTH_OWNER_USER_ID?.toLowerCase() ?? '';
  }

  get configured() {
    return (/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(this.base) || this.base === 'http://127.0.0.1:54321')
      && !!this.env.SUPABASE_PUBLISHABLE_KEY && !!this.env.SUPABASE_SERVER_KEY && uuid.test(this.owner);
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

  private async auth(path: string, method = 'GET', payload?: object, token?: string) {
    const response = await this.send(`/auth/v1/${path}`, this.env.SUPABASE_PUBLISHABLE_KEY!, method, payload, token);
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

  private async readTokens(response: Response | null): Promise<Tokens | null> {
    if (!response) return null;
    const tokens = await response.json() as Partial<Tokens>;
    if (tokens.user?.id?.toLowerCase() !== this.owner || !tokens.access_token || !tokens.refresh_token
      || ![tokens.access_token, tokens.refresh_token].every(value => /^[A-Za-z0-9._~-]{1,3700}$/.test(value))
      || !Number.isFinite(tokens.expires_in)) return null;
    return tokens as Tokens;
  }

  async ownerToken(request: Request) {
    const token = cookie(request);
    if (!token) return null;
    const response = await this.auth('user', 'GET', undefined, token);
    if (!response) return null;
    const user = await response.json() as { id?: string };
    return user.id?.toLowerCase() === this.owner ? token : null;
  }

  async signOut(request: Request) {
    const token = cookie(request) ?? (await this.renew(request))?.access_token;
    if (token) await this.auth('logout?scope=local', 'POST', undefined, token);
  }

  async data<T>(path: string, method = 'GET', payload?: object): Promise<T> {
    const key = this.env.SUPABASE_SERVER_KEY!;
    // Legacy service_role JWTs additionally need the Bearer header. Secret keys use apikey.
    const response = await this.send(`/rest/v1/${path}`, key, method, payload, key.startsWith('sb_secret_') ? undefined : key);
    if (!response.ok) throw new ApiError(502, 'DATABASE_REQUEST_FAILED', 'FORTH could not complete the database request.');
    if (response.status === 204) return undefined as T;
    return await response.json() as T;
  }

  rpc<T>(name: string, args: object) {
    return this.data<T>(`rpc/${name}`, 'POST', { ...args, p_user_id: this.owner });
  }

  async userRpc<T>(name: string, args: object, token: string): Promise<T> {
    const response = await this.send(`/rest/v1/rpc/${name}`, this.env.SUPABASE_PUBLISHABLE_KEY!, 'POST', args, token);
    if (response.status === 401) throw new ApiError(401, 'SESSION_REQUIRED', 'Sign in to continue.');
    if (!response.ok) throw new ApiError(502, 'DATABASE_REQUEST_FAILED', 'FORTH could not complete the database request.');
    return await response.json() as T;
  }
}
