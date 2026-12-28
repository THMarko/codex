import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { dateKey, dateKeyInTimeZone } from '../journal';
import { historyStart, maxHistoryDays } from '../../packages/intervals/src/historyRange';
import type { TrainingPreferences } from '../../packages/user-sync/src/trainingPreferences';
import type { AccountPreferences } from '../../packages/user-sync/src/workoutSession';
import { intervalsHistoryChanged } from '../training/intervalsHistory';
import { hasPendingUserEdits, startStandaloneStorage, startUserStorage } from '../sync/storage';
import { useSyncStatus } from '../sync/useSyncStatus';
import { usePullToRefresh } from '../sync/usePullToRefresh';
import { useWorkoutSync } from '../sync/useWorkoutSync';
import { useIntervalsRefresh } from './useIntervalsRefresh';
import {
  AccountError, accountPreferences, bindAccountRequests, fetchAccountPreferences, fetchSession, fetchIntervalsStatus,
  finishPasswordSetup, inviteAccount, localSession, readSession, requestPasswordReset, saveAccountPreferences,
  workoutRequest, signIn, signOut, syncIntervals, syncTransport,
  type ImportCounts, type IntervalsStatus, type PasswordLink, type Session, type SyncResult,
} from './api';
import './account.css';

type Pending = 'sign-in' | 'sign-out' | 'sync' | 'calendar' | 'connection' | 'recovery' | 'password' | 'invite' | 'preferences';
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
  return current && { ...localSession, configured: current.configured, passwordRecovery: current.passwordRecovery };
}

function readPasswordLink(): PasswordLink | null {
  if (location.pathname !== '/account/setup') return null;
  const params = new URLSearchParams(location.hash.slice(1));
  const tokenHash = params.get('token_hash');
  const type = params.get('type');
  return tokenHash && (type === 'invite' || type === 'recovery') ? { tokenHash, type } : null;
}

const preferencesKey = (owner: string) => 'forth.cache.account-preferences.' + owner;

function readCachedPreferences(owner: string) {
  try { return accountPreferences(JSON.parse(localStorage.getItem(preferencesKey(owner)) ?? 'null')); }
  catch { return null; }
}

function cachePreferences(owner: string, value: AccountPreferences) {
  try { localStorage.setItem(preferencesKey(owner), JSON.stringify(value)); }
  catch { /* The active account can still use its current preferences. */ }
}

export function ProfileIcon() {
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

export type AccountArea = {
  online: boolean;
  workoutSyncStatus: ReturnType<typeof useWorkoutSync>['status'];
  status: ReactNode;
  integrations: ReactNode;
  profile: ReactNode;
  refreshIntegrations: () => void;
  trainingPreferences: TrainingPreferences | null | undefined;
  updateTrainingPreferences: (value: TrainingPreferences) => Promise<boolean>;
  canSavePreferences: boolean;
};

export default function AccountGate({ children }: { children: (account: AccountArea, session: Session) => ReactNode }) {
  const [session, setSession] = useState<Session | null>(readOfflineSession);
  const [validated, setValidated] = useState(false);
  const [integration, setIntegration] = useState<{ owner: string; status: IntervalsStatus } | null>(null);
  const integrationStatus = integration && integration.owner === session?.userId ? integration.status : null;
  const intervalsEnabled = integrationStatus?.enabled ?? !!session?.intervalsConfigured;
  const [permissionWellness, setPermissionWellness] = useState(false);
  const [permissionCalendar, setPermissionCalendar] = useState(false);
  const [connectionNotice, setConnectionNotice] = useState('');
  const personalSync = useSyncStatus();
  const [online, setOnline] = useState(navigator.onLine);
  const [checking, setChecking] = useState(true);
  const [pending, setPending] = useState<Pending | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [showRecovery, setShowRecovery] = useState(false);
  const [showSetup, setShowSetup] = useState(() => location.pathname === '/account/setup');
  const [passwordLink, setPasswordLink] = useState(readPasswordLink);
  const [preferenceSnapshot, setPreferenceSnapshot] = useState<{ owner: string; value: AccountPreferences } | null>(null);
  const [synced, setSynced] = useState<SyncResult | null>(null);
  const [range, setRange] = useState(defaultRange);
  const [readyWorkspace, setReadyWorkspace] = useState<string | null>(null);
  const sessionRequest = useRef<AbortController | null>(null);
  const operation = useRef<Pending | null>(null);
  const channel = useRef<BroadcastChannel | null>(null);
  const statusRequest = useRef<AbortController | null>(null);
  const provider = useIntervalsRefresh(validated && !showSetup && intervalsEnabled, session?.userId ?? null);
  const lastProviderSync = [provider.lastSyncAt, integrationStatus?.lastSyncAt].reduce<string | null>((latest, candidate) =>
    candidate && (!latest || Date.parse(candidate) > Date.parse(latest)) ? candidate : latest, null);
  usePullToRefresh(!!session?.authenticated);
  useEffect(() => () => statusRequest.current?.abort(), [session?.userId]);
  useEffect(() => {
    if (showSetup && (location.hash || location.search)) history.replaceState(null, '', '/account/setup');
  }, [showSetup]);

  const checkSession = useCallback(async () => {
    if (operation.current || (sessionRequest.current && !sessionRequest.current.signal.aborted)) return;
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
      if (!controller.signal.aborted) {
        setValidated(false);
        setSession(current => current?.authenticated ? current : readOfflineSession());
      }
    } finally {
      if (sessionRequest.current === controller) sessionRequest.current = null;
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
      setIntegration(null);
      setSynced(null);
      setChecking(false);
      setNotice('');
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

  useEffect(() => {
    if (validated || !session?.authenticated || showSetup) return;
    // A restored offline shell can miss the session request during the online event.
    function retryCachedSession() {
      if (document.visibilityState !== 'visible' || !navigator.onLine) return;
      setOnline(true);
      void checkSession();
    }
    const timer = window.setInterval(retryCachedSession, 5_000);
    return () => window.clearInterval(timer);
  }, [checkSession, session?.authenticated, showSetup, validated]);

  const standalone = import.meta.env.DEV && session?.configured === false;
  const workspace = showSetup ? null : session?.userId ?? (standalone ? 'development' : null);
  const mayImportLegacy = session?.legacyBrowserImport === true;
  useEffect(() => {
    if (!workspace) {
      setReadyWorkspace(null);
      return;
    }
    const closeRequests = workspace === 'development' ? undefined : bindAccountRequests(workspace);
    const stop = workspace === 'development' ? startStandaloneStorage() : startUserStorage(workspace, syncTransport(workspace), syncTransport(workspace, true), mayImportLegacy, error => {
      if (error instanceof AccountError && (error.status === 401 || error.code === 'ACCOUNT_CHANGED')) void checkSession();
    });
    setReadyWorkspace(workspace);
    return () => {
      stop();
      closeRequests?.();
    };
  }, [checkSession, mayImportLegacy, workspace]);

  const verifiedOwner = readyWorkspace === workspace && workspace !== 'development' ? workspace : null;
  const prefs = preferenceSnapshot?.owner === verifiedOwner ? preferenceSnapshot?.value : undefined;
  const strengthSync = useWorkoutSync(verifiedOwner, validated && session?.strengthSync === true, checkSession);

  useEffect(() => {
    if (!verifiedOwner) return;
    const cached = readCachedPreferences(verifiedOwner);
    setPreferenceSnapshot(cached ? { owner: verifiedOwner, value: cached } : null);
    if (!online || !validated) return;
    const controller = new AbortController();
    void fetchAccountPreferences(verifiedOwner, controller.signal).then(value => {
      if (controller.signal.aborted) return;
      cachePreferences(verifiedOwner, value);
      setPreferenceSnapshot(current => current?.owner === verifiedOwner && current.value.revision > value.revision
        ? current : { owner: verifiedOwner, value });
    }).catch(() => {});
    return () => controller.abort();
  }, [online, validated, verifiedOwner]);

  async function perform(action: Pending, run: () => Promise<void>) {
    if (operation.current) return;
    operation.current = action;
    sessionRequest.current?.abort();
    setChecking(false);
    setPending(action);
    setError('');
    setNotice('');
    let revalidate = false;
    try {
      await run();
    } catch (problem) {
      if (problem instanceof AccountError) {
        if (problem.code === 'ACCOUNT_CHANGED' || ((action === 'sync' || action === 'preferences') && problem.status === 401)) {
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
      openAccount(next);
    });
  }

  function openAccount(next: Session) {
    rememberSession(next);
    setSession(next);
    setValidated(next.authenticated);
    setIntegration(null);
    setSynced(null);
    if (next.authenticated) channel.current?.postMessage('signed-in');
  }

  function closePasswordSetup() {
    history.replaceState(null, '', '/');
    setPasswordLink(null);
    setShowSetup(false);
    setError('');
  }

  function submitPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!passwordLink) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const password = String(fields.get('password') ?? '');
    if (password !== fields.get('confirm')) {
      setError('Enter the same password in both fields.');
      return;
    }
    void perform('password', async () => {
      const next = await finishPasswordSetup(passwordLink, password);
      form.reset();
      closePasswordSetup();
      openAccount(next);
    });
  }

  function submitRecovery(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const email = String(new FormData(form).get('email') ?? '');
    void perform('recovery', async () => {
      await requestPasswordReset(email);
      form.reset();
      setNotice('If that address has a FORTH account, check its inbox for a reset link.');
    });
  }

  function submitInvitation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const email = String(new FormData(form).get('email') ?? '');
    void perform('invite', async () => {
      await inviteAccount(email);
      form.reset();
      setNotice('Account invitation sent.');
    });
  }

  function submitTimeZone(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!verifiedOwner || !prefs) return;
    const timeZone = String(new FormData(event.currentTarget).get('timeZone') ?? '').trim();
    void perform('preferences', async () => {
      const result = await saveAccountPreferences(verifiedOwner, { timeZone, revision: prefs.revision });
      cachePreferences(verifiedOwner, result.preferences);
      setPreferenceSnapshot({ owner: verifiedOwner, value: result.preferences });
      if (result.review) setError('Your preferences changed on another device. Review the current time zone before saving.');
      else setNotice('Time zone saved.');
    });
  }

  async function updateTrainingPreferences(training: TrainingPreferences) {
    if (!verifiedOwner || !prefs || !online) return false;
    let saved = false;
    await perform('preferences', async () => {
      const result = await saveAccountPreferences(verifiedOwner, { training, revision: prefs.revision });
      cachePreferences(verifiedOwner, result.preferences);
      setPreferenceSnapshot({ owner: verifiedOwner, value: result.preferences });
      if (result.review) setError('Your preferences changed on another device. Review them before saving again.');
      else {
        setNotice('Training preferences saved.');
        saved = true;
      }
    });
    return saved;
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
    if ((hasPendingUserEdits() || strengthSync.pending > 0)
      && !window.confirm('Some changes are still on this device. Sign in to this account again to sync them. Sign out now?')) return;
    void perform('sign-out', async () => {
      let warning = '';
      try {
        await signOut();
      } catch (problem) {
        if (!(problem instanceof AccountError) || problem.code !== 'REMOTE_SIGN_OUT_FAILED') throw problem;
        warning = problem.message;
      }
      rememberSession(null);
      setSession(signedOutSession);
      setValidated(false);
      setIntegration(null);
      setSynced(null);
      setError(warning);
      channel.current?.postMessage('signed-out');
    });
  }

  function changeCalendarSync() {
    const enabled = !integrationStatus?.exportEnabled;
    void perform('calendar', async () => {
      await workoutRequest('intervals/calendar', { enabled });
      setIntegration(current => current ? { ...current, status: { ...current.status, exportEnabled: enabled } } : current);
      loadIntegrationStatus();
    });
  }

  const loadIntegrationStatus = useCallback(() => {
    const owner = session?.userId;
    if (!navigator.onLine || !validated || !owner) return;
    statusRequest.current?.abort();
    const check = new AbortController();
    statusRequest.current = check;
    void fetchIntervalsStatus(check.signal).then(value => {
      if (!check.signal.aborted) setIntegration({ owner, status: value });
    }).catch(() => {});
  }, [session?.userId, validated]);
  useEffect(() => {
    if (online) loadIntegrationStatus();
  }, [online, loadIntegrationStatus]);
  useEffect(() => {
    const current = new URL(location.href);
    if (!current.searchParams.has('intervals')) return;
    const result = current.searchParams.get('intervals');
    setConnectionNotice(result === 'connected' ? 'Intervals.icu connected.'
      : result === 'declined' ? 'Connection cancelled.' : 'Intervals.icu could not be connected. Try again from FORTH.');
    current.searchParams.delete('intervals');
    history.replaceState(history.state, '', current);
  }, []);

  function changeConnection(action: 'connect' | 'pause' | 'resume') {
    setConnectionNotice('');
    void perform('connection', async () => {
      const result = await workoutRequest<{ authorizeUrl?: string; revoked?: boolean }>('intervals/connection', {
        action, wellness: permissionWellness, calendar: permissionCalendar,
      });
      if (result.authorizeUrl) {
        const authorize = new URL(result.authorizeUrl);
        if (authorize.origin !== 'https://intervals.icu' || authorize.pathname !== '/oauth/authorize') {
          throw new Error('Invalid Intervals.icu authorization address.');
        }
        location.assign(authorize);
        return;
      }
      setIntegration(current => current ? { ...current, status: { ...current.status, enabled: action === 'resume',
        mode: action === 'resume' ? 'legacy' : null, canExport: false, exportEnabled: false, calendar: null } } : current);
      setConnectionNotice(result.revoked === false
        ? 'FORTH stopped syncing. You can also revoke access under Apps in Intervals.icu.'
        : action === 'resume' ? 'Intervals.icu sync resumed.' : 'Intervals.icu sync stopped. Imported records are still available.');
      loadIntegrationStatus();
    });
  }

  if (showSetup) {
    return <main className="account-entry">
      <div className="brand account-wordmark" aria-label="FORTH">for<span>th</span></div>
      <section className="card account-card" aria-labelledby="account-title">
        <h1 id="account-title">{passwordLink?.type === 'invite' ? 'Set your FORTH password' : 'Reset your FORTH password'}</h1>
        {!online && <p role="status">Reconnect to set your password.</p>}
        {passwordLink ? <form className="account-form" onSubmit={submitPassword}>
          <label>New password<input name="password" type="password" autoComplete="new-password" minLength={12} maxLength={256} required disabled={!online || !!pending} /></label>
          <label>Confirm password<input name="confirm" type="password" autoComplete="new-password" minLength={12} maxLength={256} required disabled={!online || !!pending} /></label>
          <button type="submit" disabled={!online || !!pending}>{pending === 'password' ? 'Saving…' : 'Save password'}</button>
        </form> : <p>Open the password link from your FORTH email.</p>}
        <button className="account-action" type="button" disabled={!!pending} onClick={closePasswordSetup}>Back to sign in</button>
        {error && <p role="alert">{error}</p>}
      </section>
    </main>;
  }

  if (!session?.authenticated && !standalone) {
    return <main className="account-entry">
      <div className="brand account-wordmark" aria-label="FORTH">for<span>th</span></div>
      <section className="card account-card" aria-labelledby="account-title">
        <h1 id="account-title">{showRecovery ? 'Reset your password' : session?.configured ? 'Sign in to FORTH' : 'FORTH account'}</h1>
        {!online && <p role="status">You’re offline. Reconnect to open your dashboard.</p>}
        {online && !session && checking && <p role="status">Checking your session…</p>}
        {online && !session && !checking && <p role="status">The account service could not be reached.</p>}
        {online && session?.configured === false && <p role="status">The FORTH account service needs to be configured.</p>}
        {session?.configured && showRecovery
          ? <form className="account-form" onSubmit={submitRecovery}>
              <label>Email<input name="email" type="email" autoComplete="email" maxLength={254} required disabled={!online || !!pending} /></label>
              <button type="submit" disabled={!online || !!pending}>{pending === 'recovery' ? 'Requesting…' : 'Send reset link'}</button>
            </form>
          : session?.configured
          ? <form className="account-form" onSubmit={submitCredentials}>
              <label>Email<input name="email" type="email" autoComplete="username" maxLength={254} required disabled={!online || !!pending} /></label>
              <label>Password<input name="password" type="password" autoComplete="current-password" maxLength={256} required disabled={!online || !!pending} /></label>
              <button type="submit" disabled={!online || !!pending}>{pending === 'sign-in' ? 'Signing in…' : 'Sign in'}</button>
            </form>
          : online && !checking && <button className="account-action" type="button" onClick={() => void checkSession()}>Try again</button>}
        {session?.passwordRecovery && <button className="account-action" type="button" disabled={!!pending} onClick={() => {
          setShowRecovery(current => !current);
          setError('');
          setNotice('');
        }}>{showRecovery ? 'Back to sign in' : 'Forgot password?'}</button>}
        {notice && <p role="status">{notice}</p>}
        {error && <p role="alert">{error}</p>}
      </section>
    </main>;
  }

  if (!session || readyWorkspace !== workspace) return null;

  return children({
    online, workoutSyncStatus: strengthSync.status,
    refreshIntegrations: loadIntegrationStatus,
    trainingPreferences: prefs?.training,
    updateTrainingPreferences,
    canSavePreferences: online && !!prefs && !pending,
    status: <>
      {!online && <p role="status">You’re offline. Sync and sign-out require a connection.</p>}
      {standalone && <p role="status">Local workspace. Account and sync are available through Pages Functions.</p>}
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
    </>,
    integrations: <>
      <section aria-labelledby="sync-state-title">
        <h3 id="sync-state-title">Synchronization</h3>
        <p role="status">{personalSync}</p>
        {(session.strengthSync || strengthSync.pending > 0) && <p role="status">
          Workout sync · {strengthSync.status}{strengthSync.pending > 0 ? ' · ' + strengthSync.pending + ' pending' : ''}
        </p>}
        {(intervalsEnabled || integrationStatus?.legacyAvailable) && <p>
          {provider.refreshing ? 'Refreshing Intervals.icu…' :
            integrationStatus?.enabled === false ? 'Intervals.icu is paused.' :
            lastProviderSync ? 'Intervals.icu updated ' + new Date(lastProviderSync).toLocaleString()
              : 'Intervals.icu has no confirmed refresh yet.'}
        </p>}
        {provider.failure && <p role="alert">{provider.failure}</p>}
        {integrationStatus?.canExport && <label className="cloud-plan-check">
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
                <p>Optional. Connect an Intervals.icu account to import wearable workouts. You can use FORTH without a connection.</p>
        {connectionNotice && <p role="status">{connectionNotice}</p>}
        {(!intervalsEnabled || integrationStatus?.mode === 'oauth') && integrationStatus?.oauthAvailable &&
          <details><summary>{intervalsEnabled ? 'Reconnect or change permissions' : 'Set up connection'}</summary><div className="account-form">
          <label className="cloud-plan-check"><input type="checkbox" checked={permissionWellness}
            disabled={!online || !!pending} onChange={event => setPermissionWellness(event.target.checked)} /> Import wellness records</label>
          {integrationStatus.calendarPermissionAvailable && <label className="cloud-plan-check"><input type="checkbox" checked={permissionCalendar}
            disabled={!online || !!pending} onChange={event => setPermissionCalendar(event.target.checked)} /> Allow planned workout export</label>}
          <button type="button" className="account-action" disabled={!online || !!pending} onClick={() => changeConnection('connect')}>
            {intervalsEnabled ? 'Reauthorize Intervals.icu' : 'Connect Intervals.icu'}
          </button>
        </div></details>}
        {!intervalsEnabled && integrationStatus?.legacyAvailable && <button type="button" className="account-action"
          disabled={!online || !!pending} onClick={() => changeConnection('resume')}>Resume Intervals.icu sync</button>}
        {intervalsEnabled && integrationStatus?.mode && <button type="button" className="account-action"
          disabled={!online || !!pending} onClick={() => changeConnection('pause')}>
          {integrationStatus.mode === 'legacy' ? 'Pause Intervals.icu sync' : 'Disconnect Intervals.icu'}
        </button>}
        {intervalsEnabled && <>
          <button className="account-action" type="button" disabled={!online || provider.refreshing || !!pending}
            onClick={() => void provider.refresh(true).then(loadIntegrationStatus)}>Refresh now</button>
          <details>
          <summary>Import a date range</summary>
          <form className="account-form" onSubmit={submitSync}>
          <div className="sync-range">
            <label>From<input type="date" min="1900-01-01" max={range.to} value={range.from} required
              onChange={event => setRange(current => ({ ...current, from: event.target.value }))} disabled={!!pending} /></label>
              <label>Through<input type="date" min={range.from} max={dateKeyInTimeZone(new Date(), prefs?.timeZone)} value={range.to} required
              onChange={event => setRange(current => ({ ...current, to: event.target.value }))} disabled={!!pending} /></label>
          </div>
          <button type="submit" disabled={!online || !!pending}>{pending === 'sync' ? 'Syncing…' : 'Sync now'}</button>
        </form></details></>}
        {synced && <dl className="sync-result" aria-live="polite">
          <ImportSummary label="Workouts" counts={synced.activities} />
          <ImportSummary label="Wellness" counts={synced.wellness} />
        </dl>}
      </section>
    </>,
    profile: <>
      {verifiedOwner && <section aria-labelledby="account-time-zone-title">
        <h3 id="account-time-zone-title">Time zone</h3>
        {prefs ? <form key={verifiedOwner + ':' + prefs.revision} className="account-form" onSubmit={submitTimeZone}>
          <label>Account time zone
            <input name="timeZone" list="account-time-zones" defaultValue={prefs.timeZone} required maxLength={100} disabled={!online || !!pending} />
          </label>
          <datalist id="account-time-zones">
            {[...new Set([prefs.timeZone, Intl.DateTimeFormat().resolvedOptions().timeZone, 'UTC'])].map(zone => <option key={zone} value={zone} />)}
          </datalist>
          <button type="submit" disabled={!online || !!pending}>{pending === 'preferences' ? 'Saving…' : 'Save time zone'}</button>
        </form> : <p>Time zone settings are currently unavailable.</p>}
      </section>}
      {session.canInviteAccounts && <section aria-labelledby="account-invite-title">
        <h3 id="account-invite-title">Account invitations</h3>
        <form className="account-form" onSubmit={submitInvitation}>
          <label>Email address<input name="email" type="email" maxLength={254} required disabled={!online || !!pending} /></label>
          <button type="submit" disabled={!online || !!pending}>{pending === 'invite' ? 'Sending…' : 'Send account invitation'}</button>
        </form>
      </section>}
      {session?.authenticated && <button className="account-action" type="button" disabled={!online || !!pending}
        onClick={logOut}>{pending === 'sign-out' ? 'Signing out…' : 'Sign out'}</button>}
    </>,
  }, { ...session, intervalsConfigured: intervalsEnabled, exportConfigured: integrationStatus?.canExport ?? session.exportConfigured, timeZone: prefs?.timeZone });
}
