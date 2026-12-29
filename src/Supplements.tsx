import { useEffect, useState, type FormEvent } from 'react';
import { GlassCheck } from './ui/Glass';
import { completionFeedback } from './ui/motion';
import { userStorage, userStorageChanged } from './sync/storage';

const products = 'forth.supplement.product.';
const intakes = 'forth.supplement.intake.';
const reminders = 'forth.supplement.reminder.';
const timeFormat = /^([01]\d|2[0-3]):[0-5]\d$/;
type Timing = { effectiveOn: string; time: string };
type StoredProduct = { name: string; dosage: string; reminder: string; createdOn?: string; archivedOn?: string; timing?: Timing[] };
type Product = { key: string; name: string; taken: boolean; reminder: string; raw: string; stored?: StoredProduct };

function readDefinition(raw: string): StoredProduct | undefined {
  if (!raw.startsWith('{')) return;
  try {
    const row = JSON.parse(raw);
    if (typeof row?.name !== 'string' || typeof row.dosage !== 'string' || typeof row.reminder !== 'string') return;
    const timing: Timing[] | undefined = Array.isArray(row.timing) ? row.timing.filter((entry: Partial<Timing> | null): entry is Timing =>
      typeof entry?.effectiveOn === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(entry.effectiveOn)
      && typeof entry.time === 'string' && (entry.time === '' || timeFormat.test(entry.time))) : undefined;
    return { ...row, timing: timing?.sort((a, b) => a.effectiveOn.localeCompare(b.effectiveOn)) };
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
    if (stored?.archivedOn && (includeArchivedHistory ? day >= stored.archivedOn && !taken : !taken)) continue;
    if (stored?.createdOn && day < stored.createdOn && !taken) continue;
    const previous = stored?.timing?.filter(entry => entry.effectiveOn <= day).at(-1);
    const reminder = stored?.archivedOn && day >= stored.archivedOn ? ''
      : previous?.time ?? stored?.reminder ?? userStorage.getItem(reminders + id) ?? '';
    list.push({ key: id, name: stored?.name ?? raw, taken, raw, stored,
      reminder: timeFormat.test(reminder) ? reminder : '' });
  }
  return list.sort((a, b) => Number(a.taken) - Number(b.taken) || a.name.localeCompare(b.name));
}

export function setSupplementTaken(day: string, id: string, taken: boolean) {
  const key = intakes + day + '.' + id;
  if (taken) userStorage.setItem(key, '1');
  else userStorage.removeItem(key);
}

export default function Supplements({ day, today, manage = false, calendar = false, timeZone }: {
  day: string; today: string; manage?: boolean; calendar?: boolean; timeZone?: string;
}) {
  const [items, setItems] = useState<Product[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [localTime, setLocalTime] = useState('');
  const canManage = manage && !calendar && day === today;

  function refresh() {
    try {
      setItems(readSupplements(day, calendar));
      setError('');
    } catch { setError('Could not read supplements.'); }
  }

  useEffect(() => {
    refresh();
    window.addEventListener(userStorageChanged, refresh);
    return () => window.removeEventListener(userStorageChanged, refresh);
  }, [calendar, day]);

  useEffect(() => {
    if (day !== today) return;
    const format = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone });
    let timer: number;
    function syncTime() {
      const now = new Date();
      setLocalTime(format.format(now));
      window.clearTimeout(timer);
      timer = window.setTimeout(syncTime, 60_000 - (now.getTime() % 60_000));
    }
    syncTime();
    document.addEventListener('visibilitychange', syncTime);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', syncTime);
    };
  }, [day, today, timeZone]);

  function definition(item: Product): StoredProduct {
    return item.stored ?? { name: item.name, dosage: '', reminder: item.reminder };
  }

  function update(item: Product, change: (product: StoredProduct) => StoredProduct, message: string) {
    if (!canManage) return false;
    try {
      if (userStorage.getItem(products + item.key) !== item.raw) {
        setError('This supplement changed elsewhere. Review the list and try again.');
        return false;
      }
      userStorage.setItem(products + item.key, JSON.stringify(change(definition(item))));
      refresh();
      setNotice(message);
      return true;
    } catch {
      setNotice('');
      setError('Could not save the supplement change.');
      return false;
    }
  }

  function saveReminder(event: FormEvent<HTMLFormElement>, item: Product) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const turnOff = submitter instanceof HTMLButtonElement && submitter.value === 'off';
    const time = turnOff ? '' : String(fields.get('time') ?? '');
    if (!turnOff && !timeFormat.test(time)) {
      setNotice('');
      setError('Choose a reminder time.');
      return;
    }
    update(item, product => {
      const previous = product.timing ?? [{ effectiveOn: product.createdOn ?? '0001-01-01', time: product.reminder }];
      return { ...product, reminder: time, timing: [...previous.filter(entry => entry.effectiveOn !== today), { effectiveOn: today, time }] };
    }, turnOff ? 'Reminder turned off.' : 'Reminder saved.');
  }

  function fieldsFor(form: HTMLFormElement) {
    const fields = new FormData(form);
    const clean = (key: string) => String(fields.get(key) ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ');
    return { name: clean('name'), dosage: clean('dose') };
  }

  function validName(name: string, id?: string) {
    if (!name || name.length > 150) {
      setError('Enter a supplement name of up to 150 characters.');
      return false;
    }
    if (readSupplements(today).some(item => item.key !== id && !item.stored?.archivedOn && item.name.toLowerCase() === name.toLowerCase())) {
      setError('This supplement is already on your list.');
      return false;
    }
    return true;
  }

  function edit(event: FormEvent<HTMLFormElement>, item: Product) {
    event.preventDefault();
    try {
      const { name, dosage } = fieldsFor(event.currentTarget);
      if (validName(name, item.key) && update(item, product => ({ ...product, name, dosage }), 'Supplement updated.')) setEditing(null);
    } catch { setError('Could not save this supplement.'); }
  }

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canManage) return;
    const form = event.currentTarget;
    try {
      const { name, dosage } = fieldsFor(form);
      if (!validName(name)) return;
      userStorage.setItem(products + crypto.randomUUID(), JSON.stringify({ name, dosage, reminder: '', createdOn: today }));
      form.reset();
      refresh();
      setNotice('Supplement added.');
    } catch { setError('Could not add this supplement.'); }
  }

  function mark(key: string, taken: boolean) {
    if (day > today) return;
    try {
      setSupplementTaken(day, key, taken);
      refresh();
      if (taken) completionFeedback();
    } catch { setError('Could not save this check-in.'); }
  }

  if (calendar && !items.length && !error) return null;
  const Heading = calendar ? 'h3' : 'h2';
  return <section className={calendar ? 'supplements embedded' : 'card supplements'} aria-labelledby="supplements-title">
    <div className="tile-heading"><Heading id="supplements-title">Vitamins &amp; supplements</Heading>
      {items.length > 0 && day <= today && !error && <span className="date-range">{items.filter(item => item.taken).length} / {items.length} taken</span>}
    </div>
    {day > today ? <p className="empty">Record intake on or after this date.</p>
      : !items.length && !error && <p className="empty">No supplements scheduled.</p>}
    <div className="habit-list">{items.map(item => {
      const due = day === today && !item.taken && item.reminder && localTime >= item.reminder;
      return <div className="supplement-row" key={item.key} data-complete={item.taken}>
        <label>
          <GlassCheck aria-label={item.name} checked={item.taken} disabled={day > today} onChange={event => mark(item.key, event.target.checked)} />
          <span>{item.name}{item.stored?.dosage && <small>{item.stored.dosage}</small>}{item.reminder && !item.taken &&
            <small className={due ? 'supplement-due' : undefined}>{due ? 'Due since ' : 'Reminder at '}{item.reminder}</small>}</span>
        </label>
        {canManage && !item.stored?.archivedOn && (editing === item.key ?
          <form className="habit-form" key={item.raw} onSubmit={event => edit(event, item)}>
            <label>Name<input name="name" required maxLength={150} defaultValue={item.name} /></label>
            <label>Dose (optional)<input name="dose" maxLength={100} defaultValue={item.stored?.dosage} /></label>
            <div className="habit-actions"><button className="primary" type="submit">Save supplement</button>
              <button type="button" onClick={() => setEditing(null)}>Cancel</button></div>
          </form> : <button type="button" className="goal-add" aria-label={'Edit ' + item.name}
            onClick={() => setEditing(item.key)}>Edit</button>)}
        {canManage && !item.stored?.archivedOn && <details className="supplement-reminder">
          <summary>{item.reminder ? 'Edit reminder' : 'Set reminder'}</summary>
          <form key={item.reminder} className="habit-form" onSubmit={event => saveReminder(event, item)}>
            <p>Reminders appear on Today at the selected time.</p>
            <label>Daily reminder time
              <input type="time" step={60} name="time" defaultValue={item.reminder} aria-label={'Daily reminder time for ' + item.name} />
            </label>
            <div className="habit-actions">
              {item.reminder && <button type="submit" name="action" value="off">Turn off</button>}
              <button type="submit" className="primary">Save reminder</button>
              <button type="button" onClick={() => {
                if (window.confirm('Archive “' + item.name + '”? Earlier check-ins will stay in your calendar.')) {
                  update(item, product => ({ ...product, archivedOn: today }), 'Supplement archived.');
                }
              }}>Archive supplement</button>
            </div>
          </form>
        </details>}
      </div>;
    })}</div>
    {canManage && <form className="habit-form" onSubmit={add}>
      <label>Supplement name<input name="name" maxLength={150} required /></label>
      <label>Dose (optional)<input name="dose" maxLength={100} /></label>
      <div className="habit-actions"><button className="primary">Add supplement</button></div>
    </form>}
    {error && <p role="alert">{error}</p>}
    {notice && <p className="status" role="status">{notice}</p>}
  </section>;
}
