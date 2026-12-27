import { isDataKey, isStrengthDataKey } from '../../packages/user-sync/src/contract';
import { Workspace, type SyncStatus, type SyncTransport } from './workspace';

export const userStorageChanged = 'forth-user-storage-changed';
export const userRefreshRequested = 'forth-refresh-requested';
const statusChanged = 'forth-sync-status-changed';
const changes = () => window.dispatchEvent(new Event(userStorageChanged));
let status: SyncStatus = 'Offline';
let access: { workspace: Workspace; strength: Workspace; schedule: () => void } | null = null;
let standalone = false;

function setStatus(next: SyncStatus) {
  if (status === next) return;
  status = next;
  window.dispatchEvent(new Event(statusChanged));
}

export const getSyncStatus = () => status;
export const hasPendingUserEdits = () => !!(access?.workspace.hasPending || access?.strength.hasPending);
export function subscribeSyncStatus(listener: () => void) {
  window.addEventListener(statusChanged, listener);
  return () => window.removeEventListener(statusChanged, listener);
}

function writable() {
  if (!access) throw new Error('No user workspace is open');
  return access;
}

function write(key: string, value: string | null) {
  const current = writable();
  try {
    (isStrengthDataKey(key) ? current.strength : current.workspace).write(key, value);
    current.schedule();
  } catch (error) {
    setStatus(navigator.onLine ? 'Sync failed' : 'Offline');
    throw error;
  }
}

export const userStorage = {
  keys: () => standalone ? Object.keys(localStorage).filter(isDataKey) : access ? [...access.workspace.keys(), ...access.strength.keys()] : [],
  getItem: (key: string) => standalone ? localStorage.getItem(key)
    : (isStrengthDataKey(key) ? access?.strength : access?.workspace)?.getItem(key) ?? null,
  setItem(key: string, value: string) {
    if (standalone) {
      localStorage.setItem(key, value);
      changes();
      return;
    }
    write(key, value);
  },
  removeItem(key: string) {
    if (standalone) {
      localStorage.removeItem(key);
      changes();
      return;
    }
    write(key, null);
  },
};

export function startStandaloneStorage() {
  standalone = true;
  setStatus('Offline');
  function storageChanged(event: StorageEvent) {
    if (event.key === null || isDataKey(event.key)) changes();
  }
  window.addEventListener('storage', storageChanged);
  return () => {
    standalone = false;
    window.removeEventListener('storage', storageChanged);
  };
}

export function startUserStorage(
  owner: string,
  transport: SyncTransport,
  strengthTransport: SyncTransport,
  mayImportLegacy: boolean,
  onError: (error: unknown) => void,
) {
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const workspace = new Workspace(localStorage, owner, () => crypto.randomUUID(), changes, mayImportLegacy);
  const strength = new Workspace(localStorage, owner, () => crypto.randomUUID(), changes, false, true);
  const listeners = { signal };
  let timer: number | undefined;
  let running = false;
  let again = false;
  let storageRefresh = false;

  function schedule(delay = 200) {
    if (signal.aborted) return;
    if (!navigator.onLine) {
      setStatus('Offline');
      return;
    }
    if (workspace.hasPending || strength.hasPending) setStatus('Syncing');
    if (running) {
      again = true;
      return;
    }
    window.clearTimeout(timer);
    timer = window.setTimeout(() => void sync(), delay);
  }

  async function sync() {
    if (signal.aborted || !navigator.onLine) return;
    running = true;
    try {
      const syncWorkspace = async () => {
        const results = await Promise.allSettled([workspace.synchronize(transport, signal), strength.synchronize(strengthTransport, signal)]);
        for (const result of results) if (result.status === 'rejected') throw result.reason;
      };
      if (navigator.locks) await navigator.locks.request('forth-sync:' + owner, { signal }, syncWorkspace);
      else await syncWorkspace();
      if (!signal.aborted) setStatus(navigator.onLine ? (workspace.hasPending || strength.hasPending ? 'Syncing' : 'Synced') : 'Offline');
    } catch (error) {
      if (!signal.aborted) {
        setStatus(navigator.onLine ? 'Sync failed' : 'Offline');
        onError(error);
      }
    } finally {
      running = false;
      if (again) {
        again = false;
        schedule();
      }
    }
  }

  access = { workspace, strength, schedule };
  setStatus(navigator.onLine ? 'Syncing' : 'Offline');
  try {
    workspace.prepareLegacy();
    workspace.refresh();
    strength.refresh();
  } catch (error) {
    setStatus(navigator.onLine ? 'Sync failed' : 'Offline');
    onError(error);
  }

  window.addEventListener('storage', event => {
    if ((event.key !== null && !event.key.startsWith(workspace.prefix) && !event.key.startsWith(strength.prefix)) || storageRefresh) return;
    storageRefresh = true;
    queueMicrotask(() => {
      storageRefresh = false;
      if (signal.aborted) return;
      try {
        workspace.refresh();
        strength.refresh();
        if (workspace.hasPending || strength.hasPending) schedule();
      } catch (error) {
        setStatus(navigator.onLine ? 'Sync failed' : 'Offline');
        onError(error);
      }
    });
  }, listeners);
  window.addEventListener(userRefreshRequested, () => schedule(0), listeners);
  window.addEventListener('online', () => { setStatus('Syncing'); schedule(0); }, listeners);
  window.addEventListener('offline', () => setStatus('Offline'), listeners);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') schedule(0);
  }, listeners);
  const poll = window.setInterval(() => {
    if (document.visibilityState === 'visible' || workspace.hasPending || strength.hasPending) schedule(0);
  }, 15_000);
  schedule(0);

  return () => {
    lifetime.abort();
    window.clearInterval(poll);
    window.clearTimeout(timer);
    if (access?.workspace === workspace) {
      access = null;
      setStatus('Offline');
    }
  };
}
