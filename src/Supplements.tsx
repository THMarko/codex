import { useEffect, useState, type FormEvent } from 'react';
import { GlassCheck } from './ui/Glass';
import { completionFeedback } from './ui/motion';
import { userStorage, userStorageChanged } from './sync/storage';
import { archiveSupplement, intakePrefix, readSupplements, saveSupplement, type Product } from './supplementsData';

export { readSupplements } from './supplementsData';

function Fields({ item }: { item?: Product }) {
  return <>
    <label>Supplement name<input name="name" defaultValue={item?.name} required maxLength={150} /></label>
    <label>Dosage<input name="dosage" defaultValue={item?.dosage} maxLength={150} /></label>
    <label>Daily reminder time<input type="time" name="time" step={60} defaultValue={item?.reminder} /></label>
  </>;
}

export default function Supplements({ day, today, checklistOnly = false }: {
  day: string; today: string; checklistOnly?: boolean;
}) {
  const [items, setItems] = useState<Product[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => {
    const refresh = () => {
      try { setItems(readSupplements(day).filter(item => !checklistOnly || !item.archivedOn)); }
      catch { setError('Could not read supplements.'); }
    };
    refresh();
    window.addEventListener(userStorageChanged, refresh);
    return () => window.removeEventListener(userStorageChanged, refresh);
  }, [day, checklistOnly]);
  function save(event: FormEvent<HTMLFormElement>, item?: Product) {
    event.preventDefault();
    setError('');
    setNotice('');
    const form = event.currentTarget;
    try {
      saveSupplement(new FormData(form), today, item);
      if (!item) form.reset();
      else form.closest('details')?.removeAttribute('open');
      setNotice(item ? 'Supplement updated.' : 'Supplement added.');
    } catch (problem) { setError(problem instanceof Error ? problem.message : 'Could not save the supplement.'); }
  }
  function mark(item: Product, taken: boolean) {
    if (day > today || (item.archivedOn && day >= item.archivedOn && !item.taken)) return;
    setError('');
    try {
      const key = intakePrefix + day + '.' + item.key;
      if (taken) userStorage.setItem(key, '1');
      else userStorage.removeItem(key);
      if (taken) completionFeedback();
    } catch { setError('Could not save this check-in.'); }
  }
  if (checklistOnly && !items.length && !error) return null;
  const Heading = checklistOnly ? 'h3' : 'h2';
  return <section className={checklistOnly ? 'supplements weekly-habits-title' : 'card supplements'} aria-labelledby="supplements-title">
    <div className="tile-heading"><Heading id="supplements-title">Vitamins &amp; supplements</Heading>
      {items.length > 0 && day <= today && <span className="date-range">{items.filter(item => item.taken).length} / {items.length} taken</span>}
    </div>
    <div className="habit-list">{items.map(item => <div className="supplement-row" key={item.key}>
      <label>
        <GlassCheck aria-label={item.name} checked={item.taken} disabled={day > today} onChange={event => mark(item, event.target.checked)} />
        <span>{item.name}{item.dosage && <small>{item.dosage}</small>}{item.archivedOn && <small>Archived</small>}</span>
      </label>
      {!checklistOnly && !item.archivedOn && <details className="supplement-reminder">
        <summary>{item.reminder ? 'Edit · ' + item.reminder : 'Edit supplement'}</summary>
        <form key={item.raw} className="habit-form" onSubmit={event => save(event, item)}>
          <Fields item={item} />
          <div className="habit-actions">
            <button type="button" onClick={() => {
              if (!window.confirm('Delete ' + item.name + ' from future schedules? Past intake stays in your history.')) return;
              try { archiveSupplement(item, today); setError(''); setNotice('Supplement archived.'); }
              catch (problem) { setError(problem instanceof Error ? problem.message : 'Could not delete the supplement.'); }
            }}>Delete</button>
            <button type="submit" className="primary">Save changes</button>
          </div>
        </form>
      </details>}
    </div>)}</div>
    {!checklistOnly && <form className="habit-form" onSubmit={save}>
      <Fields />
      <div className="habit-actions"><button type="submit" className="primary">Add supplement</button></div>
    </form>}
    {error && <p role="alert">{error}</p>}
    {notice && <p className="status" role="status">{notice}</p>}
  </section>;
}