import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { notificationKinds, type NotificationItem, type NotificationKind, type NotificationSettings } from '../../packages/user-sync/src/notifications';
import type { Destination } from '../navigation/routes';
import { closeGlassDialog, GlassDialog, openGlassDialog } from '../ui/Glass';
import type { NotificationsState } from './useNotifications';
import './notifications.css';

const categories: Record<NotificationKind, { label: string; hint: string; path: Destination }> = {
  workout: { label: 'After a workout', hint: 'A short note after you log a gym workout.', path: { view: 'Training' } },
  together: { label: 'Shared workouts', hint: 'When someone shares a workout with your group.', path: { view: 'Together' } },
  program: { label: 'Group programs', hint: 'When a program is shared or updated in your group.', path: { view: 'Together' } },
  reminder: { label: 'Daily check-in', hint: 'A gentle reminder to check your training or recovery.', path: { view: 'Today' } },
  supplements: { label: 'Supplement reminders', hint: 'Uses the times you set in Supplements.', path: { view: 'Today', section: 'supplements' } },
};

const encouragement = [
  'Nice work. Your workout is saved. Take some time to recover.',
  'You showed up today. Give yourself room to rest.',
  'Workout logged. A good meal and a restful night are worth making time for.',
];
function notificationText(item: NotificationItem) {
  const variant = item.id.charCodeAt(item.id.length - 1) % encouragement.length;
  return {
    workout: encouragement[variant],
    together: 'Someone shared a workout with your group.',
    program: 'A group program has a new version to explore.',
    reminder: 'Take a moment to check your plan and see how you feel today.',
    supplements: 'A scheduled supplement reminder is due. Check your list.',
  }[item.kind];
}

export function NotificationSettingsPanel({ state, scheduleLink }: { state: NotificationsState; scheduleLink: ReactNode }) {
  if (!state.owner) return <div>{scheduleLink}</div>;
  if (!state.inbox) return <div className="notification-settings">
    <p role="status">{state.problem || (!state.online ? 'Reconnect to load notification settings.' : 'Loading notification settings…')}</p>
    {state.problem && <button type="button" className="goal-add" onClick={state.refresh}>Retry</button>}
    {scheduleLink}
  </div>;
  return <>
    <NotificationForm key={state.inbox.settings.revision} state={state} initial={state.inbox.settings} />
    <div className="notification-device">
      <h3>This device</h3>
      {state.available ? <label className="notification-option">
        <input type="checkbox" checked={state.device && state.permission === 'granted'}
          onChange={event => void state.setDeviceAlerts(event.target.checked)} />
        <span>Device alerts<small>Show a private alert while FORTH is open. Sound and vibration follow your device settings.</small></span>
      </label> : <p>Device alerts are unavailable here. Your FORTH inbox is available while you’re online.</p>}
      {state.deviceMessage && <p role="status">{state.deviceMessage}</p>}
      {state.permission === 'denied' && !state.deviceMessage && <p>Browser permission is off. You can change it in site settings.</p>}
      {scheduleLink}
    </div>
  </>;
}

function NotificationForm({ state, initial }: { state: NotificationsState; initial: NotificationSettings }) {
  const [draft, setDraft] = useState(initial);
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  const inactive = !state.online || state.saving;
  const zone = state.inbox?.zone.replaceAll('_', ' ');
  function submit(event: FormEvent) {
    event.preventDefault();
    if (dirty) void state.save(draft);
  }
  return <form className="notification-settings" onSubmit={submit}>
    <fieldset disabled={inactive}>
      <legend>Notify me about</legend>
      {notificationKinds.map(kind => <label className="notification-option" key={kind}>
        <input type="checkbox" checked={draft.enabled.includes(kind)} onChange={event => {
          const enabled = event.target.checked;
          setDraft(current => ({ ...current, enabled: notificationKinds.filter(value => value === kind ? enabled : current.enabled.includes(value)) }));
        }} />
        <span>{categories[kind].label}<small>{categories[kind].hint}</small></span>
      </label>)}
      {draft.enabled.includes('reminder') && <label className="notification-time">Daily check-in time
        <input type="time" step={60} required value={draft.reminderTime}
          onChange={event => setDraft(current => ({ ...current, reminderTime: event.target.value }))} />
      </label>}
    </fieldset>
    <fieldset disabled={inactive}>
      <legend>Quiet hours</legend>
      <div className="notification-hours">
        <label className="notification-time">From<input type="time" step={60} required value={draft.quietStart}
          onChange={event => setDraft(current => ({ ...current, quietStart: event.target.value }))} /></label>
        <label className="notification-time">Until<input type="time" step={60} required value={draft.quietEnd}
          onChange={event => setDraft(current => ({ ...current, quietEnd: event.target.value }))} /></label>
      </div>
      <small>{zone} · Set the same time to turn quiet hours off.</small>
    </fieldset>
    <button type="submit" className="goal-add" disabled={inactive || !dirty}>{state.saving ? 'Saving…' : 'Save preferences'}</button>
    {state.problem && <p role="status">{state.problem}</p>}
  </form>;
}

export function NotificationCenter({ state, navigate }: { state: NotificationsState; navigate: (destination: Destination) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const origin = useRef<HTMLButtonElement>(null);
  const unread = state.inbox?.items.filter(item => !item.read) ?? [];
  function open() {
    openGlassDialog(dialog.current, origin.current ?? undefined);
    state.dismiss();
    state.refresh();
  }

  useEffect(() => {
    function show(event: MessageEvent) {
      if (event.data?.type === 'forth:open-notifications') {
        openGlassDialog(dialog.current, origin.current ?? undefined);
      }
    }
    navigator.serviceWorker?.addEventListener('message', show);
    return () => navigator.serviceWorker?.removeEventListener('message', show);
  }, []);

  if (!state.owner) return null;
  return <>
    <button ref={origin} type="button" className="profile-trigger notification-trigger" aria-haspopup="dialog"
      aria-label={unread.length ? 'Notifications, ' + unread.length + ' unread' : 'Notifications'} onClick={open}>
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
        <path d="M18 9a6 6 0 0 0-12 0c0 6-2 6-2 8h16c0-2-2-2-2-8ZM10 20a2 2 0 0 0 4 0" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {unread.length > 0 && <span className="notification-dot" />}
    </button>
    {state.alert && state.online && <aside className="card notification-toast" aria-label="New notification">
      <p role="status">{notificationText(state.alert)}</p>
      <button type="button" className="goal-add" onClick={open}>View inbox</button>
      <button type="button" className="notification-dismiss" aria-label="Dismiss alert" onClick={state.dismiss}>×</button>
    </aside>}
    <GlassDialog ref={dialog} aria-labelledby="notification-inbox-title" className="notification-inbox">
      <header className="notification-inbox-heading">
        <h2 id="notification-inbox-title">Notifications</h2>
        <button className="goal-add" type="button" onClick={() => void closeGlassDialog(dialog.current)}>Close</button>
      </header>
      {state.inbox?.quiet && <p className="notification-muted">Quiet hours are active.</p>}
      {state.problem && <p role="status">{state.problem}</p>}
      {!state.online ? <p role="status">Reconnect to see your latest notifications.</p> :
        state.inbox?.items.length ? <ul className="notification-items">{state.inbox.items.map(item => <li key={item.id}>
          <button type="button" className="notification-item" onClick={async () => {
            if (!item.read) await state.markRead([item.id]);
            await closeGlassDialog(dialog.current);
            navigate(categories[item.kind].path);
          }}>
            <span className="notification-item-category">{categories[item.kind].label}{!item.read && <span className="notification-item-new">Unread</span>}</span>
            <span>{notificationText(item)}</span>
            <time dateTime={item.at}>{new Date(item.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</time>
          </button>
        </li>)}</ul> : <p className="notification-muted">{state.inbox ? 'You’re all caught up.' : 'Loading notifications…'}</p>}
      <footer className="notification-inbox-actions">
        <button className="goal-add" type="button" onClick={async () => {
          await closeGlassDialog(dialog.current);
          navigate({ view: 'Settings', section: 'notifications' });
        }}>Notification settings</button>
        {unread.length > 0 && <button className="goal-add" type="button" disabled={!state.online || state.saving}
          onClick={() => void state.markRead(unread.map(item => item.id))}>Mark all as read</button>}
      </footer>
    </GlassDialog>
  </>;
}
