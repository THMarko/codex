import { useCallback, useEffect, useRef, useState } from 'react';
import type { NotificationInbox, NotificationItem, NotificationSettings } from '../../packages/user-sync/src/notifications';
import { AccountError, workoutRequest } from '../account/api';

function devicePreference(owner: string | null) {
  try { return !!owner && localStorage.getItem('forth.device.notifications.' + owner) === 'on'; }
  catch { return false; }
}

function deviceAvailable() {
  return isSecureContext && 'Notification' in window && 'serviceWorker' in navigator
    && typeof ServiceWorkerRegistration !== 'undefined' && 'showNotification' in ServiceWorkerRegistration.prototype;
}

export function useNotifications(owner: string | null, online: boolean) {
  const [inbox, setInbox] = useState<NotificationInbox>();
  const [alert, setAlert] = useState<NotificationItem>();
  const [device, setDevice] = useState(() => devicePreference(owner));
  const [deviceMessage, setDeviceMessage] = useState('');
  const [problem, setProblem] = useState('');
  const [saving, setSaving] = useState(false);
  const enabled = !!inbox?.settings.enabled.length;
  const deviceAllowed = useRef(device);
  const pending = useRef<AbortController | null>(null);
  const busy = useRef(false);
  const lastRequest = useRef(0);
  const mounted = useRef(false);
  const available = deviceAvailable();
  const permission = available ? Notification.permission : null;

  const load = useCallback(async (force = false, poll = false) => {
    if (!owner || !navigator.onLine || document.visibilityState !== 'visible' || busy.current || pending.current) return;
    if (!force && Date.now() - lastRequest.current < 8_000) return;
    const controller = new AbortController();
    pending.current = controller;
    lastRequest.current = Date.now();
    try {
      const result = await workoutRequest<NotificationInbox>('notifications', poll ? { action: 'poll' } : undefined, controller.signal);
      if (controller.signal.aborted) return;
      setInbox(result);
      setProblem('');
      const item = result.items.find(entry => entry.id === result.alertId);
      if (!item || document.visibilityState !== 'visible') return;
      setAlert(item);
      if (deviceAllowed.current && deviceAvailable() && Notification.permission === 'granted') {
        void navigator.serviceWorker.getRegistration('/').then(registration => {
          if (!mounted.current || !deviceAllowed.current || controller.signal.aborted || Notification.permission !== 'granted') return;
          if (!registration?.active) throw new Error('Notification service worker unavailable');
          return registration.showNotification('FORTH', {
            body: 'You have a new notification.', tag: 'forth-inbox-' + item.id, icon: '/icons/forth-192.png',
            data: { source: 'forth-inbox' },
          });
        }).catch(() => {
          if (mounted.current) setDeviceMessage('The browser could not show the last device alert. It is still in your FORTH inbox.');
        });
      }
    } catch {
      if (!controller.signal.aborted) setProblem('Notifications could not be refreshed.');
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }, [owner]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      pending.current?.abort();
      pending.current = null;
    };
  }, [owner]);

  useEffect(() => {
    if (!owner || !online) return;
    const refresh = () => void load(false, enabled);
    const tick = () => {
      if (Date.now() >= lastRequest.current + 55_000) refresh();
    };
    refresh();
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    const minute = enabled ? window.setInterval(tick, 15_000) : undefined;
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
      window.clearInterval(minute);
    };
  }, [enabled, load, online, owner]);

  useEffect(() => {
    if (!alert) return;
    const timeout = window.setTimeout(() => setAlert(undefined), 12_000);
    return () => window.clearTimeout(timeout);
  }, [alert]);

  async function change(input: object) {
    if (!owner || !navigator.onLine || busy.current) return false;
    busy.current = true;
    pending.current?.abort();
    pending.current = null;
    setProblem('');
    setSaving(true);
    let refresh = false;
    try {
      const result = await workoutRequest<NotificationInbox>('notifications', input);
      if (!mounted.current) return false;
      setInbox(result);
      setAlert(current => current && result.items.some(item => item.id === current.id && !item.read) ? current : undefined);
      return true;
    } catch (error) {
      if (!mounted.current) return false;
      refresh = error instanceof AccountError && error.status === 409;
      setProblem(refresh ? 'Settings changed on another device. Review the updated preferences.' : 'Your change could not be saved.');
      return false;
    } finally {
      busy.current = false;
      if (mounted.current) {
        setSaving(false);
        if (refresh) void load(true);
      }
    }
  }

  async function setDeviceAlerts(on: boolean) {
    if (!owner || !available) return;
    setDeviceMessage('');
    if (on) {
      try {
        const granted = Notification.permission === 'granted' || await Notification.requestPermission() === 'granted';
        if (!mounted.current) return;
        if (!granted) {
          setDeviceMessage('Device alerts are off. You can change permission in your browser’s site settings.');
          return;
        }
      } catch {
        setDeviceMessage('Device alerts are unavailable in this browser. Your FORTH inbox still works.');
        return;
      }
    }
    try { localStorage.setItem('forth.device.notifications.' + owner, on ? 'on' : 'off'); }
    catch { setDeviceMessage('This browser could not remember the device setting.'); }
    deviceAllowed.current = on;
    setDevice(on);
  }

  return { inbox, alert, dismiss: () => setAlert(undefined), online, owner, available, permission, device,
    setDeviceAlerts, deviceMessage, saving, problem, refresh: () => void load(true, enabled),
    markRead: (ids: string[]) => change({ action: 'read', ids }),
    save: (settings: NotificationSettings) => change({ action: 'settings', ...settings }) };
}

export type NotificationsState = ReturnType<typeof useNotifications>;
