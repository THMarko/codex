import { useEffect, useState, type FormEvent } from 'react';
import { readHabits } from './habits';
import { readSupplements, timeFormat } from './supplementsData';
import { userRefreshRequested, userStorage, userStorageChanged } from './sync/storage';
import { defaultReminders, localTime, quietTime, reminderPreferencesKey, workoutReminders, type Reminder, type ReminderSettings } from './reminders';
import { GlassCheck } from './ui/Glass';
import type { TrainingEntry } from './journal';
import type { ActivePlan } from './training/activePlan';

function settings(): ReminderSettings {
  try {
    const value = JSON.parse(userStorage.getItem(reminderPreferencesKey) ?? 'null');
    return {
      workouts: typeof value?.workouts === 'boolean' ? value.workouts : defaultReminders.workouts,
      vitamins: typeof value?.vitamins === 'boolean' ? value.vitamins : defaultReminders.vitamins,
      habits: typeof value?.habits === 'boolean' ? value.habits : defaultReminders.habits,
      habitTime: timeFormat.test(value?.habitTime) ? value.habitTime : defaultReminders.habitTime,
      quietStart: timeFormat.test(value?.quietStart) ? value.quietStart : defaultReminders.quietStart,
      quietEnd: timeFormat.test(value?.quietEnd) ? value.quietEnd : defaultReminders.quietEnd,
    };
  } catch { return defaultReminders; }
}

function deviceSupported() {
  return 'Notification' in window && 'serviceWorker' in navigator && window.isSecureContext;
}

export function ReminderSettingsPanel() {
  const [value, setValue] = useState(settings);
  const [permission, setPermission] = useState(() => deviceSupported() ? Notification.permission : 'unsupported');
  const [status, setStatus] = useState('');
  useEffect(() => {
    const refresh = () => setValue(settings());
    window.addEventListener(userStorageChanged, refresh);
    return () => window.removeEventListener(userStorageChanged, refresh);
  }, []);
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const payload = { workouts: fields.has('workouts'), vitamins: fields.has('vitamins'), habits: fields.has('habits'),
      habitTime: fields.get('habitTime'), quietStart: fields.get('quietStart'), quietEnd: fields.get('quietEnd') };
    try { userStorage.setItem(reminderPreferencesKey, JSON.stringify(payload)); setStatus('Reminder preferences saved.'); }
    catch { setStatus('Could not save reminder preferences.'); }
  }
  async function enable() {
    try { setPermission(await Notification.requestPermission()); }
    catch { setStatus('Your browser could not enable device notifications.'); }
  }
  return <details className="card disclosure">
    <summary>Reminders</summary>
    <form key={JSON.stringify(value)} className="habit-form" onSubmit={save}>
      <label><GlassCheck name="workouts" defaultChecked={value.workouts} /> Scheduled workouts</label>
      <label><GlassCheck name="vitamins" defaultChecked={value.vitamins} /> Vitamins and supplements</label>
      <label><GlassCheck name="habits" defaultChecked={value.habits} /> Daily habits</label>
      <label>Daily habit reminder<input type="time" name="habitTime" required step={60} defaultValue={value.habitTime} /></label>
      <label>Quiet time begins<input type="time" name="quietStart" required step={60} defaultValue={value.quietStart} /></label>
      <label>Quiet time ends<input type="time" name="quietEnd" required step={60} defaultValue={value.quietEnd} /></label>
      <button type="submit" className="primary">Save reminders</button>
    </form>
    <p className="empty">Reminders use this device’s local time while FORTH is open. Equal quiet-time values turn quiet time off.</p>
    {permission === 'default' && <button type="button" onClick={() => void enable()}>Allow device notifications</button>}
    {permission === 'granted' && <p>Device notifications are allowed.</p>}
    {permission === 'denied' && <p>Enable notifications in your browser settings to receive device alerts.</p>}
    {permission === 'unsupported' && <p>Device notifications are unavailable in this browser.</p>}
    {status && <p role="status">{status}</p>}
  </details>;
}

export default function Reminders({ day, entries, plan, owner, visible, failed, onOpen }: {
  day: string; entries: TrainingEntry[]; plan: ActivePlan | null; owner: string | null; visible: boolean; failed: boolean;
  onOpen: (destination: Reminder['destination'], day: string) => void;
}) {
  const [time, setTime] = useState(() => localTime(new Date()));
  const [, refresh] = useState(0);
  const [dismissed, setDismissed] = useState<string[]>([]);
  useEffect(() => {
    const tick = () => { setTime(localTime(new Date())); refresh(value => value + 1); };
    const timer = window.setInterval(tick, 20_000);
    window.addEventListener(userStorageChanged, tick);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener(userStorageChanged, tick);
      document.removeEventListener('visibilitychange', tick);
    };
  }, []);
  const prefs = settings();
  const vitamins: Reminder[] = prefs.vitamins ? readSupplements(day).flatMap(item => !item.taken && !item.archivedOn && item.reminder ? [{
    id: day + ':vitamin:' + item.key, at: item.reminder, text: item.name + (item.dosage ? ' · ' + item.dosage : ''),
    destination: 'Lifestyle', day,
  }] : []) : [];
  const habits = prefs.habits ? readHabits(day).filter(habit => !habit.checked && !habit.archivedOn
    && habit.weeklyTarget === null && !(habit.id === 'Supplements' && readSupplements(day).some(item => !item.archivedOn))) : [];
  const due = [...(prefs.workouts ? workoutReminders(day, entries, plan) : []), ...vitamins, ...habits.map(habit => ({
    id: day + ':habit:' + habit.id, at: prefs.habitTime, text: habit.name, destination: 'Lifestyle' as const, day,
  }))].filter(item => item.at <= time && !dismissed.includes(item.id));
  const signature = JSON.stringify(due.map(item => item.id));
  useEffect(() => {
    if (!owner || !due.length || !deviceSupported() || Notification.permission !== 'granted'
      || document.visibilityState !== 'visible' || quietTime(time, prefs.quietStart, prefs.quietEnd)) return;
    const ledger = 'forth.device.reminders.' + owner;
    let active = true;
    async function deliver() {
      try {
        const existing = JSON.parse(localStorage.getItem(ledger) ?? 'null');
        const seen: string[] = existing?.day === day && Array.isArray(existing.ids) ? existing.ids : [];
        if (!due.some(item => !seen.includes(item.id))) return;
        const registration = await navigator.serviceWorker.getRegistration();
        if (!registration?.active || !active) return;
        const ids = [...new Set([...seen, ...due.map(item => item.id)])];
        await registration.showNotification('FORTH', { body: 'You have reminders in Today.', tag: 'forth-reminders', icon: '/icons/forth-192.png' });
        localStorage.setItem(ledger, JSON.stringify({ day, ids }));
      } catch { /* Reminders remain available in Today. */ }
    }
    if (navigator.locks) void navigator.locks.request(ledger, deliver).catch(() => {});
    else void deliver();
    return () => { active = false; };
  }, [owner, day, signature, time, prefs.quietStart, prefs.quietEnd]);
  if (!visible || (!due.length && !failed)) return null;
  return <section className="card reminders" aria-labelledby="today-reminders">
    <h2 id="today-reminders">Reminders</h2>
    {due.length > 0 && <><ul className="session-list">{due.map(item => <li key={item.id}>
      <button type="button" onClick={() => onOpen(item.destination, item.day)}>{item.text}</button>
    </li>)}</ul><button type="button" onClick={() => setDismissed(previous => [...previous, ...due.map(item => item.id)])}>Dismiss reminders</button></>}
    {failed && <p role="status">Sync needs attention. <button type="button" onClick={() => window.dispatchEvent(new Event(userRefreshRequested))}>Retry sync</button></p>}
  </section>;
}