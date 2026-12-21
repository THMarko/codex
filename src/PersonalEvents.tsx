import { useEffect, useRef, useState, type FormEvent } from 'react';

const prefix = 'forth.personal-event.';
const fullDate = new Intl.DateTimeFormat('en-GB', { dateStyle: 'full', timeZone: 'UTC' });
export type PersonalEvent = { id: string; name: string; day: string };

function isDate(day: string) {
  const time = Date.parse(day);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && day >= '0001-01-01' && Number.isFinite(time)
    && new Date(time).toISOString().slice(0, 10) === day;
}

function readEvent(id: string): PersonalEvent | null {
  const raw = localStorage.getItem(id);
  if (!raw) return null;
  let item;
  try { item = JSON.parse(raw); } catch { return null; }
  return typeof item?.name === 'string' && item.name.trim() && typeof item.day === 'string' && isDate(item.day)
    ? { id, name: item.name, day: item.day } : null;
}

function unchanged(event: PersonalEvent) {
  const stored = readEvent(event.id);
  return stored?.name === event.name && stored.day === event.day;
}

export function readPersonalEvents() {
  return Object.keys(localStorage).filter(key => key.startsWith(prefix)).map(readEvent)
    .filter(event => event !== null).sort((a, b) => a.name.localeCompare(b.name));
}

export function usePersonalEvents(active: boolean) {
  const [events, setEvents] = useState<PersonalEvent[]>([]);
  const [readError, setReadError] = useState('');
  function refresh() {
    try {
      setEvents(readPersonalEvents());
      setReadError('');
    } catch { setReadError('Could not read your personal events.'); }
  }
  useEffect(() => {
    if (!active) return;
    refresh();
    function onStorage(event: StorageEvent) {
      if (event.key === null || event.key.startsWith(prefix)) refresh();
    }
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [active]);
  return { events, readError, refresh };
}

export default function PersonalEvents({ day, events, readError, refresh, onChoose }: {
  day: string; events: PersonalEvent[]; readError: string; refresh: () => void; onChoose: (day: string) => void;
}) {
  const [draft, setDraft] = useState<PersonalEvent | null>(null);
  const [formError, setFormError] = useState('');
  const [notice, setNotice] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (draft && !dialog.current?.open) dialog.current?.showModal();
  }, [draft]);

  function open(event: PersonalEvent) {
    setFormError('');
    setNotice('');
    setDraft(event);
  }
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft) return;
    const fields = new FormData(event.currentTarget);
    const name = String(fields.get('name') ?? '').trim();
    const date = String(fields.get('day') ?? '');
    if (!name || name.length > 100 || !isDate(date)) {
      setFormError('Enter a name of up to 100 characters and a valid date.');
      return;
    }
    try {
      if (draft.id && !unchanged(draft)) {
        refresh();
        setFormError('This event changed elsewhere. Reopen it to edit the latest version.');
        return;
      }
      localStorage.setItem(draft.id || prefix + crypto.randomUUID(), JSON.stringify({ name, day: date }));
      refresh();
      dialog.current?.close();
      if (date !== day) {
        onChoose(date);
        addButton.current?.focus({ preventScroll: true });
      }
      setNotice(draft.id ? 'Personal event updated.' : 'Personal event added.');
    } catch { setFormError('Could not save this event on this device.'); }
  }
  function remove(event: PersonalEvent) {
    if (!window.confirm('Delete “' + event.name + '” on ' + fullDate.format(Date.parse(event.day)) + '?')) return;
    try {
      if (!unchanged(event)) {
        refresh();
        setNotice('This event changed elsewhere. Review the updated list.');
        return;
      }
      localStorage.removeItem(event.id);
      refresh();
      addButton.current?.focus({ preventScroll: true });
      setNotice('Personal event deleted.');
    } catch { setNotice('Could not delete this event on this device.'); }
  }

  const daily = events.filter(event => event.day === day);
  return <section className="personal-events" aria-labelledby="personal-events-title">
    <h3 id="personal-events-title">Personal events</h3>
    {readError && <p role="alert">{readError}</p>}
    {daily.length > 0 && <ul className="session-list">{daily.map(event =>
      <li key={event.id}>
        <strong className="session-copy">{event.name}</strong>
        <div className="session-actions">
          <button type="button" aria-haspopup="dialog" aria-label={'Edit ' + event.name} onClick={() => open(event)}>Edit</button>
          <button type="button" aria-label={'Delete ' + event.name} onClick={() => remove(event)}>Delete</button>
        </div>
      </li>)}</ul>}
    <button type="button" ref={addButton} className="add-habit" aria-haspopup="dialog"
      onClick={() => open({ id: '', name: '', day })}>+ Add personal event</button>
    <p className="status" role="status">{notice}</p>
    <dialog ref={dialog} className="weight-dialog" aria-labelledby="personal-event-editor-title" onClose={() => setDraft(null)}>
      <h2 id="personal-event-editor-title">{draft?.id ? 'Edit personal event' : 'Add personal event'}</h2>
      {draft && <form className="habit-form" onSubmit={save}>
        <label>Event name<input name="name" autoFocus required maxLength={100} defaultValue={draft.name} /></label>
        <label>Event date<input name="day" type="date" required min="0001-01-01" max="9999-12-31" defaultValue={draft.day} /></label>
        {formError && <p role="alert">{formError}</p>}
        <div className="weight-actions">
          <button type="button" onClick={() => dialog.current?.close()}>Cancel</button>
          <button type="submit" className="primary">Save event</button>
        </div>
      </form>}
    </dialog>
  </section>;
}
