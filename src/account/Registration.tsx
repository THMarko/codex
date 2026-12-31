import { useEffect, useState, type FormEvent } from 'react';
import { readSession, workoutRequest, type Session } from './api';

export function readRegistrationRoute() {
  if (!['/invite','/account/confirm'].includes(location.pathname)) return null;
  const confirm = location.pathname === '/account/confirm';
  const fragment = new URLSearchParams(location.hash.slice(1));
  return { confirm, token: fragment.get(confirm ? 'token_hash' : 'token') ?? new URLSearchParams(location.search).get('token') ?? '' };
}

export default function Registration({ route, online, done, close }: {
  route: NonNullable<ReturnType<typeof readRegistrationRoute>>; online: boolean; done: (session: Session) => void; close: () => void;
}) {
  const [state, setState] = useState<'loading'|'form'|'resend'|'sent'|'invalid'|'retry'|'sign-in'>(route.confirm ? 'form' : 'loading');
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const [attempt,setAttempt] = useState(0);
  const [email,setEmail] = useState('');
  const [restricted,setRestricted] = useState(false);
  useEffect(() => {
    history.replaceState(null,'',location.pathname);
  },[]);
  useEffect(() => {
    if (route.confirm || !online) return;
    const controller = new AbortController();
    setState('loading');
    setError('');
    void workoutRequest<{ verification:boolean; restricted:boolean }>('registration/inspect',{ token:route.token },controller.signal)
      .then(result => { setRestricted(result.restricted); setState(result.verification ? 'resend' : 'form'); })
      .catch(problem => {
        if (controller.signal.aborted) return;
        setError(problem.message);
        setState([404,409,410].includes(problem.status) ? 'invalid' : 'retry');
      });
    return () => controller.abort();
  },[attempt,online,route]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (route.confirm) {
        done(readSession(await workoutRequest('registration/confirm',{ token:route.token })));
        return;
      }
      const fields = new FormData(event.currentTarget);
      const result = await workoutRequest<{ session?:unknown; signIn?:boolean; verification?:boolean; delivered?:boolean }>(
        'registration/register',{ ...Object.fromEntries(fields), token:route.token, email });
      if (result.session) done(readSession(result.session));
      else if (result.signIn) setState('sign-in');
      else if (result.delivered) setState('sent');
      else {
        setState('resend');
        setError('Your account is reserved. FORTH could not send the verification email. Try again shortly.');
      }
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Check your connection and try again.');
    } finally { setBusy(false); }
  }

  return <main className="account-entry">
    <div className="brand account-wordmark" aria-label="FORTH">for<span>th</span></div>
    <section className="card account-card" aria-labelledby="registration-title">
      <h1 id="registration-title">{route.confirm ? 'Verify your email' : state === 'invalid' ? 'Invitation unavailable' : state === 'sent' ? 'Check your email' : 'You’ve been invited to FORTH.'}</h1>
      {!online && <p role="status">Connect to the internet to continue.</p>}
      {online && state === 'loading' && <p role="status">Checking your invitation…</p>}
      {state === 'invalid' && <p>Contact the person who invited you to request a new invitation.</p>}
      {state === 'sent' && <p>Open the link in your inbox to verify your email and set up FORTH.</p>}
      {state === 'sign-in' && <p>Your account is ready. Sign in with the email and password you chose.</p>}
      {state === 'retry' && <button className="account-action" disabled={!online} onClick={() => setAttempt(n => n + 1)}>Try again</button>}
      {(state === 'form' || state === 'resend') && <form className="account-form" onSubmit={submit}>
        {!route.confirm && <fieldset className="beta-fields" disabled={busy || !online}>
          {state === 'form' && <>
            <div className="sync-range">
              <label>First name<input name="firstName" autoComplete="given-name" required maxLength={60} /></label>
              <label>Last name<input name="lastName" autoComplete="family-name" required maxLength={60} /></label>
            </div>
            <fieldset className="beta-gender"><legend>Gender</legend>
              <label><input type="radio" name="gender" value="male" required />Male</label>
              <label><input type="radio" name="gender" value="female" required />Female</label>
            </fieldset>
          </>}
          <label>Email<input name="email" type="email" autoComplete="email" required maxLength={254}
            value={email} onChange={event => setEmail(event.target.value)} /></label>
          {restricted && <p>Use the email address this invitation was issued for.</p>}
          {state === 'form' && <>
            <label>Password<input name="password" type="password" autoComplete="new-password" required minLength={12} maxLength={256} /></label>
            <label>Confirm password<input name="confirm" type="password" autoComplete="new-password" required minLength={12} maxLength={256} /></label>
          </>}
        </fieldset>}
        <button disabled={!online || busy}>{busy ? 'Working…' : route.confirm ? 'Verify email' : state === 'resend' ? 'Resend verification email' : 'Create account'}</button>
      </form>}
      {error && <p role="alert">{error}</p>}
      <button className="account-action" disabled={busy} onClick={close}>Back to sign in</button>
    </section>
  </main>;
}
