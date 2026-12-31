import { useState, type FormEvent } from 'react';
import { readSession, workoutRequest, type Session } from './api';

export default function Registration({ online, done, close }: {
  online: boolean; done: (session: Session) => void; close: () => void;
}) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      const result = await workoutRequest<{ session?: unknown }>('registration/register', Object.fromEntries(fields));
      if (result.session) done(readSession(result.session));
      else close();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Check your connection and try again.');
    } finally { setBusy(false); }
  }
  return <main className="account-entry">
    <div className="brand account-wordmark" aria-label="FORTH">for<span>th</span></div>
    <section className="card account-card" aria-labelledby="registration-title">
      <h1 id="registration-title">Create your FORTH account</h1>
      {!online && <p role="status">Connect to the internet to continue.</p>}
      <form className="account-form" onSubmit={submit}>
        <fieldset className="beta-fields" disabled={busy || !online}>
          <label>Invitation code<input name="token" autoComplete="off" spellCheck={false} required maxLength={80} /></label>
          <div className="sync-range">
            <label>First name<input name="firstName" autoComplete="given-name" required maxLength={60} /></label>
            <label>Last name<input name="lastName" autoComplete="family-name" required maxLength={60} /></label>
          </div>
          <fieldset className="beta-gender"><legend>Gender</legend>
            <label><input type="radio" name="gender" value="male" required />Male</label>
            <label><input type="radio" name="gender" value="female" required />Female</label>
          </fieldset>
          <label>Email<input name="email" type="email" autoComplete="email" required maxLength={254} /></label>
          <label>Password<input name="password" type="password" autoComplete="new-password" required minLength={12} maxLength={256} /></label>
          <label>Confirm password<input name="confirm" type="password" autoComplete="new-password" required minLength={12} maxLength={256} /></label>
        </fieldset>
        <button disabled={!online || busy}>{busy ? 'Creating account…' : 'Create account'}</button>
      </form>
      {error && <p role="alert">{error}</p>}
      <button className="account-action" disabled={busy} onClick={close}>Back to sign in</button>
    </section>
  </main>;
}
