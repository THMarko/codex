import { useEffect, useId, useState, type FormEvent } from 'react';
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

export default function Supplements({ day, today, manage = false, calendar = false, profile = false, timeZone }: {
  day: string; today: string; manage?: boolean; calendar?: boolean; profile?: boolean; timeZone?: string;
}) {
  const [items, setItems] = useState<Product[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState<Product | null>(null);
  const sectionId = useId();
  const [localTime, setLocalTime] = useState('');
  const canManage = manage && !calendar && day === today;

  function refresh() {
    try {
      setItems(readSupplements(day, calendar).filter(item => !profile || !item.stored?.archivedOn));
      setError('');
    } catch { setError('Could not read supplements.'); }
  }

  useEffect(() => {
    refresh();
    window.addEventListener(userStorageChanged, refresh);
    return () => window.removeEventListener(userStorageChanged, refresh);
  }, [calendar, day, profile]);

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
      const time = String(new FormData(event.currentTarget).get('time') ?? '');
      if (time && !timeFormat.test(time)) {
        setError('Choose a valid reminder time.');
        return;
      }
      if (!validName(name, item.key)) return;
      if (update(item, product => {
        const updated = { ...product, name, dosage };
        if (time === item.reminder) return updated;
        const history = product.timing ?? [{ effectiveOn: product.createdOn ?? '0001-01-01', time: product.reminder }];
        return { ...updated, reminder: time, timing: [...history.filter(entry => entry.effectiveOn !== today), { effectiveOn: today, time }] };
      }, 'Supplement updated.')) setEditing(null);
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
  return <section className={calendar ? 'supplements embedded' : 'card supplements'} aria-labelledby={sectionId}>
    <div className="tile-heading"><Heading id={sectionId}>Vitamins &amp; supplements</Heading>
      {!profile && items.length > 0 && day <= today && !error && <span className="date-range">{items.filter(item => item.taken).length} / {items.length} taken</span>}
    </div>
    {day > today ? <p className="empty">Record intake on or after this date.</p>
      : !items.length && !error && <p className="empty">No supplements scheduled.</p>}
    <div className="habit-list">{items.map(item => {
      const due = day === today && !item.taken && item.reminder && localTime >= item.reminder;
      const selected = editing?.key === item.key ? editing : null;
      const formId = sectionId + '-edit-' + item.key;
      const description = <span className="supplement-name">{item.name}
        {item.stored?.dosage && <small>{item.stored.dosage}</small>}
        {item.reminder && (profile || !item.taken) &&
          <small className={!profile && due ? 'supplement-due' : undefined}>{!profile && due ? 'Due since ' : 'Reminder at '}{item.reminder}</small>}
      </span>;
      return <div className="supplement-row" key={item.key} data-complete={!profile && item.taken}>
        <div className="supplement-row-heading">
          {profile ? description : <label>
            <GlassCheck aria-label={item.name} checked={item.taken} disabled={day > today} onChange={event => mark(item.key, event.target.checked)} />
            {description}
          </label>}
          {canManage && !item.stored?.archivedOn && <button type="button" className="supplement-icon supplement-edit"
            aria-label={'Edit ' + item.name} aria-expanded={!!selected} aria-controls={selected ? formId : undefined}
            onClick={() => setEditing(selected ? null : item)}>
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="m14.5 5.5 4 4M4 20l4.8-.9L20 7.9a1.7 1.7 0 0 0 0-2.4L18.5 4a1.7 1.7 0 0 0-2.4 0L4.9 15.2 4 20Z" />
            </svg>
          </button>}
        </div>
        {canManage && !item.stored?.archivedOn && selected &&
          <form className="habit-form supplement-editor" id={formId} onSubmit={event => edit(event, selected)}>
            <label>Name<input name="name" required maxLength={150} defaultValue={selected.name} /></label>
            <div className="supplement-time">
              <label>Daily reminder time (optional)<input type="time" step={60} name="time" defaultValue={selected.reminder} /></label>
              {selected.reminder && <button type="button" onClick={event => {
                const input = event.currentTarget.form?.elements.namedItem('time');
                if (input instanceof HTMLInputElement) input.value = '';
              }}>Clear time</button>}
            </div>
            <label>Dose (optional)<input name="dose" maxLength={100} defaultValue={selected.stored?.dosage} /></label>
            <div className="habit-actions">
              <button type="button" className="supplement-icon supplement-delete" aria-label={'Delete ' + item.name} onClick={() => {
                if (window.confirm('Remove “' + selected.name + '” from your supplements? Earlier check-ins will stay in your calendar.') &&
                  update(selected, product => ({ ...product, archivedOn: today }), 'Supplement removed.')) setEditing(null);
              }}>
                <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5" />
                </svg>
              </button>
              <button type="button" onClick={() => setEditing(null)}>Cancel</button>
              <button className="primary" type="submit">Save supplement</button>
            </div>
          </form>}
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
