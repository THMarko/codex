import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { GlassDialog, closeGlassDialog, openGlassDialog } from '../ui/Glass';
import { dateKey } from '../journal';
import { historyStart, maxHistoryDays } from '../../packages/intervals/src/historyRange';
import { intervalsHistoryChanged } from '../training/intervalsHistory';
import { startStandaloneStorage, startUserStorage } from '../sync/storage';
import { useSyncStatus } from '../sync/useSyncStatus';
import { usePullToRefresh } from '../sync/usePullToRefresh';
import { useIntervalsRefresh } from './useIntervalsRefresh';
import { AccountError, fetchSession, fetchIntervalsStatus, readSession, workoutRequest, signIn, signOut, syncIntervals, syncTransport, type ImportCounts, type IntervalsStatus, type Session, type SyncResult } from './api';
import './account.css';

type Pending = 'sign-in' | 'sign-out' | 'sync' | 'calendar';
const offlineSessionKey = 'forth.sync.v1.account';
const offlineSessionLifetime = 7 * 86_400_000;

function readOfflineSession(): Session | null {
  try {
    const cached = JSON.parse(localStorage.getItem(offlineSessionKey) ?? 'null');
    if (!cached || !Number.isFinite(cached.until) || cached.until <= Date.now()) return null;
    const session = readSession(cached.session);
    return session.authenticated ? session : null;
  } catch { return null; }
}

function rememberSession(session: Session | null) {
  try {
    if (session?.authenticated) {
      localStorage.setItem(offlineSessionKey, JSON.stringify({ session, until: Date.now() + offlineSessionLifetime }));
    } else {
      localStorage.removeItem(offlineSessionKey);
    }
  } catch { /* Online access still works when offline session storage is unavailable. */ }
}

function signedOutSession(current: Session | null): Session | null {
  return current && { ...current, authenticated: false, userId: null, intervalsConfigured: false, exportConfigured: false };
}

function ProfileIcon() {
  return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
    <circle cx="12" cy="8" r="3.2" />
    <path d="M5 20v-1.3c0-2.4 3.1-4.5 7-4.5s7 2.1 7 4.5V20" strokeLinecap="round" />
  </svg>;
}

function defaultRange() {
  const to = dateKey(new Date());
  return { from: historyStart(to), to };
}

function ImportSummary({ label, counts }: { label: string; counts: ImportCounts }) {
  const { received, rejected, duplicates, conflicts, invalidMetrics, restricted, empty } = counts.quality;
  return <div>
    <dt>{label}</dt>
    <dd>{counts.saved} saved from {received} received</dd>
    {duplicates > 0 && <dd>{duplicates} {duplicates === 1 ? 'duplicate' : 'duplicates'}</dd>}
    {conflicts > 0 && <dd>{conflicts} {conflicts === 1 ? 'conflict' : 'conflicts'}</dd>}
    {rejected > 0 && <dd>{rejected} rejected</dd>}
    {invalidMetrics > 0 && <dd>{invalidMetrics} invalid {invalidMetrics === 1 ? 'metric' : 'metrics'}</dd>}
    {restricted > 0 && <dd>{restricted} records limited by the source</dd>}
    {empty > 0 && <dd>{empty} records without supported measurements</dd>}
  </div>;
}

export default function AccountGate({ children }: { children: (accountControls: ReactNode, session: Session) => ReactNode }) {
  const [session, setSession] = useState<Session | null>(readOfflineSession);
  const [validated, setValidated] = useState(false);
  const [integrationStatus, setIntegrationStatus] = useState<IntervalsStatus | null>(null);
  const personalSync = useSyncStatus();
  const [online, setOnline] = useState(navigator.onLine);
  const [checking, setChecking] = useState(true);
  const [pending, setPending] = useState<Pending | null>(null);
  const [error, setError] = useState('');
  const [synced, setSynced] = useState<SyncResult | null>(null);
  const [range, setRange] = useState(defaultRange);
  const [readyWorkspace, setReadyWorkspace] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const sessionRequest = useRef<AbortController | null>(null);
  const operation = useRef<Pending | null>(null);
  const channel = useRef<BroadcastChannel | null>(null);
  const statusRequest = useRef<AbortController | null>(null);
  const provider = useIntervalsRefresh(validated && !!session?.intervalsConfigured, session?.userId ?? null);
  const lastProviderSync = [provider.lastSyncAt, integrationStatus?.lastSyncAt].reduce<string | null>((latest, candidate) =>
    candidate && (!latest || Date.parse(candidate) > Date.parse(latest)) ? candidate : latest, null);
  usePullToRefresh(!!session?.authenticated);
  useEffect(() => () => statusRequest.current?.abort(), [session?.userId]);

  const checkSession = useCallback(async () => {
    if (operation.current) return;
    sessionRequest.current?.abort();
    if (!navigator.onLine) {
      setChecking(false);
      return;
    }
    const controller = new AbortController();
    sessionRequest.current = controller;
    setChecking(true);
    try {
      const next = await fetchSession(AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]));
      if (!controller.signal.aborted) {
        rememberSession(next);
        setSession(next);
        setValidated(next.authenticated);
        if (!next.authenticated) setSynced(null);
        setError('');
      }
    } catch {
      if (!controller.signal.aborted) setSession(current => current?.authenticated ? current : readOfflineSession());
    } finally {
      if (!controller.signal.aborted) setChecking(false);
    }
  }, []);

  useEffect(() => {
    void checkSession();
    function onlineAgain() {
      setOnline(true);
      void checkSession();
    }
    function offline() { setOnline(false); }
    function visible() {
      if (document.visibilityState === 'visible') void checkSession();
    }
    function clearSession() {
      sessionRequest.current?.abort();
      setSession(signedOutSession);
      setValidated(false);
      setIntegrationStatus(null);
      setSynced(null);
      setChecking(false);
    }
    function accountChanged(event: StorageEvent) {
      if (event.key !== offlineSessionKey && event.key !== null) return;
      const saved = readOfflineSession();
      if (!saved) return clearSession();
      let previousId: unknown;
      try { previousId = JSON.parse(event.oldValue ?? 'null')?.session?.userId; } catch { /* Revalidate. */ }
      if (previousId === saved.userId) return;
      clearSession();
      if (navigator.onLine) void checkSession();
    }
    if ('BroadcastChannel' in window) {
      channel.current = new BroadcastChannel('forth-account-session');
      channel.current.onmessage = event => {
        if (event.data === 'signed-out') {
          clearSession();
        } else if (event.data === 'signed-in') {
          void checkSession();
        }
      };
    }
    window.addEventListener('online', onlineAgain);
    window.addEventListener('offline', offline);
    window.addEventListener('storage', accountChanged);
    document.addEventListener('visibilitychange', visible);
    return () => {
      window.removeEventListener('online', onlineAgain);
      window.removeEventListener('offline', offline);
      window.removeEventListener('storage', accountChanged);
      document.removeEventListener('visibilitychange', visible);
      sessionRequest.current?.abort();
      channel.current?.close();
    };
  }, [checkSession]);

  const standalone = import.meta.env.DEV && session?.configured === false;
  const workspace = session?.userId ?? (standalone ? 'development' : null);
  useEffect(() => {
    if (!workspace) {
      setReadyWorkspace(null);
      return;
    }
    const stop = workspace === 'development' ? startStandaloneStorage() : startUserStorage(workspace, syncTransport(workspace), error => {
      if (error instanceof AccountError && (error.status === 401 || error.code === 'ACCOUNT_CHANGED')) void checkSession();
    });
    setReadyWorkspace(workspace);
    return stop;
  }, [checkSession, workspace]);

  async function perform(action: Pending, run: () => Promise<void>) {
    if (operation.current) return;
    operation.current = action;
    sessionRequest.current?.abort();
    setChecking(false);
    setPending(action);
    setError('');
    let revalidate = false;
    try {
      await run();
    } catch (problem) {
      if (problem instanceof AccountError) {
        if (action === 'sync' && problem.status === 401) {
          revalidate = true;
          setSynced(null);
          setError('Your session expired. Try again after your account reconnects.');
        } else {
          const wait = problem.retryAfter && /^\d+$/.test(problem.retryAfter)
            ? ` Try again in ${problem.retryAfter} seconds.`
            : '';
          setError(problem.message + wait);
        }
      } else {
        setError('The request could not be completed. Check your connection and try again.');
      }
    } finally {
      operation.current = null;
      setPending(null);
      if (revalidate) void checkSession();
    }
  }

  function submitCredentials(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    void perform('sign-in', async () => {
      const next = await signIn(String(fields.get('email') ?? '').trim(), String(fields.get('password') ?? ''));
      form.reset();
      rememberSession(next);
      setSession(next);
      setValidated(next.authenticated);
      if (next.authenticated) channel.current?.postMessage('signed-in');
    });
  }

  function submitSync(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const start = Date.parse(range.from);
    const end = Date.parse(range.to);
    const dayMs = 86_400_000;
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start || end - start >= maxHistoryDays * dayMs) {
      setError('Choose a date range of up to one year.');
      return;
    }
    void perform('sync', async () => {
      setSynced(null);
      setSynced(await syncIntervals(range.from, new Date(end + dayMs).toISOString().slice(0, 10)));
      window.dispatchEvent(new Event(intervalsHistoryChanged));
      loadIntegrationStatus();
    });
  }

  function logOut() {
    void perform('sign-out', async () => {
      let warning = '';
      try {
        await signOut();
      } catch (problem) {
        if (!(problem instanceof AccountError) || problem.code !== 'REMOTE_SIGN_OUT_FAILED') throw problem;
        warning = problem.message;
      }
      void closeGlassDialog(dialog.current);
      rememberSession(null);
      setSession(signedOutSession);
      setValidated(false);
      setIntegrationStatus(null);
      setSynced(null);
      setError(warning);
      channel.current?.postMessage('signed-out');
    });
  }

  function changeCalendarSync() {
    const enabled = !integrationStatus?.exportEnabled;
    void perform('calendar', async () => {
      await workoutRequest('intervals/calendar', { enabled });
      setIntegrationStatus(current => current ? { ...current, exportEnabled: enabled } : current);
      loadIntegrationStatus();
    });
  }

  function loadIntegrationStatus() {
    if (!navigator.onLine || !session?.intervalsConfigured) return;
    statusRequest.current?.abort();
    const check = new AbortController();
    statusRequest.current = check;
    void fetchIntervalsStatus(check.signal).then(value => {
      if (!check.signal.aborted) setIntegrationStatus(value);
    }).catch(() => {});
  }

  if (!session?.authenticated && !standalone) {
    return <main className="account-entry">
      <div className="brand account-wordmark" aria-label="FORTH">for<span>th</span></div>
      <section className="card account-card" aria-labelledby="account-title">
        <h1 id="account-title">{session?.configured ? 'Sign in to FORTH' : 'FORTH account'}</h1>
        {!online && <p role="status">You’re offline. Reconnect to open your dashboard.</p>}
        {online && !session && checking && <p role="status">Checking your session…</p>}
        {online && !session && !checking && <p role="status">The account service could not be reached.</p>}
        {online && session?.configured === false && <p role="status">The FORTH account service needs to be configured.</p>}
        {session?.configured
          ? <form className="account-form" onSubmit={submitCredentials}>
              <label>Email<input name="email" type="email" autoComplete="username" maxLength={254} required disabled={!online || !!pending} /></label>
              <label>Password<input name="password" type="password" autoComplete="current-password" maxLength={256} required disabled={!online || !!pending} /></label>
              <button type="submit" disabled={!online || !!pending}>{pending === 'sign-in' ? 'Signing in…' : 'Sign in'}</button>
            </form>
          : online && !checking && <button className="account-action" type="button" onClick={() => void checkSession()}>Try again</button>}
        {error && <p role="alert">{error}</p>}
      </section>
    </main>;
  }

  if (!session || readyWorkspace !== workspace) return null;

  return children(<>
    {!online && <span className="account-offline" role="status">Offline</span>}
    <button className="profile-trigger" type="button" onClick={() => {
      setError('');
      openGlassDialog(dialog.current);
      loadIntegrationStatus();
    }} aria-label="Profile and settings" aria-haspopup="dialog">
      <ProfileIcon />
    </button>
    <GlassDialog className="weight-dialog account-dialog" ref={dialog} aria-labelledby="profile-title">
      <div className="tile-heading">
        <h2 id="profile-title">Profile &amp; settings</h2>
        <button type="button" className="account-close" onClick={() => void closeGlassDialog(dialog.current)}>Close</button>
      </div>
      {!online && <p role="status">You’re offline. Sync and sign-out require a connection.</p>}
      {standalone && <p>Local workspace. Account and sync are available through Pages Functions.</p>}
      <section aria-labelledby="sync-state-title">
        <h3 id="sync-state-title">Synchronization</h3>
        <p role="status">{personalSync}</p>
        {session.intervalsConfigured && <p>
          {provider.refreshing ? 'Refreshing Intervals.icu…' :
            integrationStatus?.enabled === false ? 'Intervals.icu is paused.' :
            lastProviderSync ? 'Intervals.icu updated ' + new Date(lastProviderSync).toLocaleString()
              : 'Intervals.icu has no confirmed refresh yet.'}
        </p>}
        {provider.failure && <p role="alert">{provider.failure}</p>}
        {session.exportConfigured && integrationStatus && <label className="cloud-plan-check">
          <input type="checkbox" checked={integrationStatus.exportEnabled} disabled={!online || !!pending}
            onChange={changeCalendarSync} /> Sync approved workouts to Intervals.icu
        </label>}
        {integrationStatus?.calendar && <>
          <p>Calendar · {integrationStatus.calendar.pending} pending · {integrationStatus.calendar.failed} failed</p>
          {integrationStatus.calendar.failed > 0 && <p>Check the connection or review the affected training plan.</p>}
        </>}
      </section>
      <section aria-labelledby="intervals-title">
        <h3 id="intervals-title">Intervals.icu</h3>
        <p>Import workout history and wellness records.</p>
        {session?.intervalsConfigured ? <>
          <button className="account-action" type="button" disabled={!online || provider.refreshing || !!pending}
            onClick={() => void provider.refresh(true).then(loadIntegrationStatus)}>Refresh now</button>
          <details>
          <summary>Import a date range</summary>
          <form className="account-form" onSubmit={submitSync}>
          <div className="sync-range">
            <label>From<input type="date" min="1900-01-01" max={range.to} value={range.from} required
              onChange={event => setRange(current => ({ ...current, from: event.target.value }))} disabled={!!pending} /></label>
            <label>Through<input type="date" min={range.from} max={dateKey(new Date())} value={range.to} required
              onChange={event => setRange(current => ({ ...current, to: event.target.value }))} disabled={!!pending} /></label>
          </div>
          <button type="submit" disabled={!online || !!pending}>{pending === 'sync' ? 'Syncing…' : 'Sync now'}</button>
        </form></details></> : <p>Connection pending server setup.</p>}
        {synced && <dl className="sync-result" aria-live="polite">
          <ImportSummary label="Workouts" counts={synced.activities} />
          <ImportSummary label="Wellness" counts={synced.wellness} />
        </dl>}
      </section>
      {error && <p role="alert">{error}</p>}
      {session?.authenticated && <button className="account-action" type="button" disabled={!online || !!pending}
        onClick={logOut}>{pending === 'sign-out' ? 'Signing out…' : 'Sign out'}</button>}
    </GlassDialog>
  </>, session);
}
