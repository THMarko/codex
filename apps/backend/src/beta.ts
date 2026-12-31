import { ApiError, body, json, uuid } from './http';
import { sessionCookies, SupabaseAuth } from './supabase';

type Actor = { p_user_id: string; p_session: string };
type Registration = { state: string; verifyEmail?: boolean; restricted?: boolean };
type Grant = NonNullable<Awaited<ReturnType<SupabaseAuth['login']>>>;
const registrationMessages: Record<string, [number, string]> = {
  invalid: [404, 'This invitation is invalid.'],
  expired: [410, 'This invitation has expired.'],
  revoked: [410, 'This invitation was revoked.'],
  accepted: [409, 'This invitation has already been redeemed.'],
  mismatch: [422, 'Enter the email address the invitation was sent to.'],
  limited: [429, 'Too many requests. Try again shortly.'],
  protected: [409, 'You cannot suspend your own administrator account.'],
  forbidden: [403, 'You do not have permission to perform this action.'],
  conflict: [409, 'This item has changed. Refresh and try again.'],
};
function reject(state: string): never {
  const [status,message] = registrationMessages[state] ?? [503,'The account service could not complete the request. Try again.'];
  throw new ApiError(status, 'BETA_' + state.toUpperCase(), message, status === 429 ? 60 : undefined);
}
function email(value: unknown) {
  const normalized = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (normalized.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
    throw new ApiError(422,'INVALID_EMAIL','Enter a valid email address.');
  }
  return normalized;
}
function name(value: unknown) {
  const normalized = typeof value === 'string' ? value.trim().replace(/\s+/g,' ') : '';
  if (!normalized || normalized.length > 60) throw new ApiError(422,'INVALID_NAME','Enter your first and last names.');
  return normalized;
}
const hex = (bytes: Uint8Array) => Array.from(bytes, byte => byte.toString(16).padStart(2,'0')).join('');
const hash = async (input: string) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(input))));

export async function invitationRegistration(request: Request, auth: SupabaseAuth, status: (grant: Grant) => object) {
  const url = new URL(request.url);
  if (url.origin !== auth.betaOrigin) reject('invalid');
  const input = await body(request, 4096);
  const action = url.pathname.split('/').at(-1);
  const client = await hash(url.origin + '|' + (request.headers.get('CF-Connecting-IP') ?? 'local'));
  if (action === 'confirm') {
    if (typeof input.token !== 'string' || !/^[A-Za-z0-9_-]{32,256}$/.test(input.token)) reject('invalid');
    const throttle = await auth.betaRpc<Registration>('registration', {
      p_origin: url.origin,p_hash:'',p_email:null,p_client:client,p_action:'confirm',
    });
    if (throttle.state === 'limited') reject('limited');
    const grant = await auth.verifyRegistration(input.token);
    if (!grant) throw new ApiError(410,'VERIFICATION_EXPIRED','This verification link is expired or already used. Sign in or reopen your invitation to request a new email.');
    return json(status(grant),200,sessionCookies(grant.tokens));
  }
  if (action !== 'inspect' && action !== 'register') reject('invalid');
  if (typeof input.token !== 'string' || !/^[0-9a-f]{64}$/.test(input.token)) reject('invalid');
  const digest = await hash(input.token);
  const address = action === 'register' ? email(input.email) : null;
  const lookup = (kind: string) => auth.betaRpc<Registration>('registration',{
    p_origin:url.origin,p_hash:digest,p_email:address,p_client:client,p_action:kind,
  });
  let result = await lookup(action);
  if (result.state !== 'pending' && result.state !== 'verification') reject(result.state);
  if (action === 'inspect') return json({ verification:result.state === 'verification', restricted:result.restricted });
  if (!address) reject('invalid');
  const { password, confirm, gender } = input;
  if (result.state === 'pending') {
    if (typeof password !== 'string' || password.length < 12 || password.length > 256 || password !== confirm) {
      throw new ApiError(422,'INVALID_PASSWORD','Use at least 12 characters and enter the same password twice.');
    }
    if (gender !== 'male' && gender !== 'female') throw new ApiError(422,'INVALID_GENDER','Choose Male or Female.');
    const fields = { first_name:name(input.firstName),last_name:name(input.lastName),gender } as const;
    const proof = hex(crypto.getRandomValues(new Uint8Array(32)));
    const authorized = await auth.betaRpc<boolean>('issue_proof',{
      p_origin:url.origin,p_hash:digest,p_email:address,p_proof_hash:await hash(proof),
    });
    const created = authorized && await auth.registerInvited(address,password,proof,result.verifyEmail === true,fields);
    if (!created) {
      result = await lookup('inspect');
      if (result.state !== 'verification') {
        if (result.state !== 'pending') reject(result.state);
        throw new ApiError(409,'REGISTRATION_INCOMPLETE','The account could not be created. If you already have an account, sign in or reset your password.');
      }
    }
    if (!result.verifyEmail) {
      const grant = await auth.login(address,password);
      return grant ? json({ session:status(grant) },201,sessionCookies(grant.tokens)) : json({ signIn:true },201);
    }
  }
  let delivered = false;
  try { delivered = await auth.sendVerification(address); } catch { /* The reserved account can retry delivery. */ }
  return json({ verification:true, delivered },202);
}

type RpcResult = { state: string; [key: string]: unknown };
const actions = new Set(['create','revoke','suspend','reactivate','sessions']);
export async function accountAdministration(request: Request, auth: SupabaseAuth, actor: Actor, administrator: boolean) {
  if (!administrator || new URL(request.url).origin !== auth.betaOrigin) reject('forbidden');
  const run = async (p_action: string, p_input: object) => {
    const result = await auth.betaRpc<RpcResult>('admin',{ ...actor,p_action,p_input });
    if (result.state !== 'ok') reject(result.state);
    return result;
  };
  if (request.method === 'GET') {
    const params = new URL(request.url).searchParams;
    const page = Number(params.get('page') ?? 0);
    if (!Number.isInteger(page) || page < 0 || page > 10000) throw new ApiError(400,'INVALID_PAGE','Invalid page.');
    return json(await run('list',{ query:params.get('q')?.trim().slice(0,120),page }));
  }
  if (request.method !== 'POST') throw new ApiError(405,'METHOD','Unsupported method.');
  const input = await body(request,4096);
  if (typeof input.action !== 'string' || !actions.has(input.action)) throw new ApiError(400,'INVALID_ACTION','Choose an administrative action.');
  if (input.action === 'create') {
    const days = input.days ?? 7;
    if (typeof days !== 'number' || !Number.isInteger(days) || days < 1 || days > 30) throw new ApiError(422,'INVALID_EXPIRATION','Choose an expiration of 1 to 30 days.');
    const token = hex(crypto.getRandomValues(new Uint8Array(32)));
    await run('create',{ email:input.email ? email(input.email) : null,days,hash:await hash(token) });
    // A fragment is never sent in the HTTP URL or Referer.
    return json({ link:auth.betaOrigin + '/invite#token=' + token },201);
  }
  if (typeof input.id !== 'string' || !uuid.test(input.id)) throw new ApiError(400,'INVALID_ID','Select an item.');
  return json(await run(input.action,{ id:input.id }));
}

export async function togetherFriends(request: Request, auth: SupabaseAuth, actor: Actor) {
  let action = 'list';
  let params: object = {};
  if (request.method === 'POST') {
    const input = await body(request,4096);
    if (input.action === 'invite') {
      action='invite';
      params={ email:email(input.email) };
    } else {
      if (typeof input.action !== 'string' || !['accept','decline','cancel','remove'].includes(input.action) ||
        typeof input.id !== 'string' || !uuid.test(input.id)) throw new ApiError(400,'INVALID_ACTION','Choose a friendship action.');
      action=input.action;
      params={ id:input.id };
    }
  } else if (request.method !== 'GET') throw new ApiError(405,'METHOD','Unsupported method.');
  const result = await auth.betaRpc<RpcResult>('friends',{ ...actor,p_action:action,p_input:params });
  if (result.state !== 'ok') reject(result.state);
  return json(result);
}
