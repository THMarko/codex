import { useEffect, useState, type FormEvent } from 'react';
import { GlassCheck } from './ui/Glass';
import { completionFeedback } from './ui/motion';
import { userStorage, userStorageChanged } from './sync/storage';

const products = 'forth.supplement.product.';
const intakes = 'forth.supplement.intake.';
const reminders = 'forth.supplement.reminder.';
const timeFormat = /^([01]\d|2[0-3]):[0-5]\d$/;
type StoredProduct = { name: string; dosage: string; reminder: string; createdOn?: string; archivedOn?: string };
type Product = { key: string; name: string; taken: boolean; reminder: string; raw: string; stored?: StoredProduct };

function readDefinition(raw: string): StoredProduct | undefined {
  if (!raw.startsWith('{')) return;
  try {
    const row = JSON.parse(raw);
    if (typeof row?.name === 'string' && typeof row.dosage === 'string' && typeof row.reminder === 'string') return row;
  } catch { /* Plain-text names also remain valid. */ }
}

export function readSupplements(day: string, includeArchivedHistory = false) {
  const list: Product[] = [];
  for (const key of userStorage.keys().filter(key => key.startsWith(products)).sort()) {
    const raw = userStorage.getItem(key);
    if (!raw) continue;
    const id = key.slice(products.length);
    const stored = readDefinition(raw);
    const taken = userStorage.getItem(intakes + day + '.' + id) === '1';
    if (stored?.archivedOn && (includeArchivedHistory ? day >= stored.archivedOn && !taken : true)) continue;
    if (stored?.createdOn && day < stored.createdOn && !taken) continue;
    const reminder = stored?.archivedOn ? '' : stored?.reminder ?? userStorage.getItem(reminders + id) ?? '';
    list.push({ key: id, name: stored?.name ?? raw, taken, raw, stored,
      reminder: timeFormat.test(reminder) ? reminder : '' });
  }
  return list;
}

export default function Supplements({ day, today, checklistOnly = false, onDueCount }: {
  day: string; today: string; checklistOnly?: boolean; onDueCount?: (count: number) => void;
}) {
  const [items, setItems] = useState<Product[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [localTime, setLocalTime] = useState('');
  const intakeKey = intakes + day + '.';

  function refresh() {
    try {
      setItems(readSupplements(day, !checklistOnly));
      setError('');
    } catch { setError('Could not read supplements.'); }
  }

  useEffect(() => {
    refresh();
    window.addEventListener(userStorageChanged, refresh);
    return () => window.removeEventListener(userStorageChanged, refresh);
  }, [intakeKey, checklistOnly]);

  useEffect(() => {
    if (!checklistOnly) return;
    let timer: number;
    function syncTime() {
      const now = new Date();
      setLocalTime(String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0'));
      window.clearTimeout(timer);
      timer = window.setTimeout(syncTime, 60000 - (now.getTime() % 60000));
    }
    syncTime();
    document.addEventListener('visibilitychange', syncTime);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', syncTime);
    };
  }, [checklistOnly]);

  function isDue(item: Product) {
    return checklistOnly && day === today && !item.taken && !!item.reminder && item.reminder <= localTime;
  }
  const due = error ? 0 : items.filter(isDue).length;
  useEffect(() => { onDueCount?.(due); }, [due, onDueCount]);

  function saveReminder(event: FormEvent<HTMLFormElement>, item: Product) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget, event.nativeEvent instanceof SubmitEvent ? event.nativeEvent.submitter : null);
    const time = String(fields.get('time') ?? '');
    const turnOff = fields.get('action') === 'off';
    if (!turnOff && !timeFormat.test(time)) {
      setNotice('');
      setError('Choose a reminder time.');
      return;
    }
    try {
      if (userStorage.getItem(products + item.key) !== item.raw) {
        setError('This supplement changed elsewhere. Review the list and try again.');
        return;
      }
      if (item.stored) userStorage.setItem(products + item.key, JSON.stringify({ ...item.stored, reminder: turnOff ? '' : time }));
      else if (turnOff) userStorage.removeItem(reminders + item.key);
      else userStorage.setItem(reminders + item.key, time);
      refresh();
      setNotice(turnOff ? 'Reminder turned off for ' + item.name + '.' : 'Reminder saved for ' + item.name + '.');
    } catch {
      setNotice('');
      setError('Could not save the reminder.');
    }
  }

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const name = String(new FormData(form).get('name') ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ');
    if (!name) { setError('Enter a supplement name.'); return; }
    try {
      const key = products + name.toLowerCase();
      if (userStorage.getItem(key) !== null) { setError('This supplement is already on your list.'); return; }
      userStorage.setItem(key, name);
      form.reset();
      refresh();
    } catch { setError('Could not add this supplement.'); }
  }

  function mark(key: string, taken: boolean) {
    if (day > today) return;
    try {
      if (taken) userStorage.setItem(intakeKey + key, '1');
      else userStorage.removeItem(intakeKey + key);
      refresh();
      if (taken) completionFeedback();
    } catch { setError('Could not save this check-in.'); }
  }

  if (checklistOnly && !items.length && !error) return null;
  const Heading = checklistOnly ? 'h3' : 'h2';
  return <section className={checklistOnly ? 'supplements weekly-habits-title' : 'card supplements'} aria-labelledby="supplements-title">
    <div className="tile-heading"><Heading id="supplements-title">Vitamins &amp; supplements</Heading>
      {items.length > 0 && day <= today && !error && <span className="date-range">{items.filter(item => item.taken).length} / {items.length} taken</span>}
    </div>
    {day > today && <p className="empty">Record intake on or after this date.</p>}
    <div className="habit-list">{items.map(item => <div className="supplement-row" key={item.key}>
      <label>
        <GlassCheck aria-label={item.name} checked={item.taken} disabled={day > today} onChange={e => mark(item.key, e.target.checked)} />
        <span>{item.name}{checklistOnly && item.reminder && !item.taken &&
          <small className={isDue(item) ? 'supplement-due' : undefined}>{isDue(item) ? 'Due since ' : 'Reminder at '}{item.reminder}</small>}</span>
      </label>
      {!checklistOnly && !item.stored?.archivedOn && <details className="supplement-reminder">
        <summary>{item.reminder ? 'Reminder at ' + item.reminder : 'Set reminder'}</summary>
        <form key={item.reminder} className="habit-form" onSubmit={event => saveReminder(event, item)}>
          <label>Daily reminder time
            <input type="time" name="time" defaultValue={item.reminder} aria-label={'Daily reminder time for ' + item.name} />
          </label>
          <div className="habit-actions">
            {item.reminder && <button type="submit" name="action" value="off">Turn off</button>}
            <button type="submit" className="primary">Save reminder</button>
          </div>
        </form>
      </details>}
    </div>)}</div>
    {!checklistOnly && items.length > 0 && <p className="empty">Reminders use your local time and appear on Today.</p>}
    {!checklistOnly && <form className="habit-form" onSubmit={add}>
      <label>Supplement name<input name="name" required /></label>
      <div className="habit-actions"><button className="primary">Add supplement</button></div>
    </form>}
    {error && <p role="alert">{error}</p>}
    <p className="status" role="status">{notice}</p>
  </section>;
}
