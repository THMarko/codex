import { useEffect, useRef, useState, type FormEvent } from 'react';
import { completionPrefix, definitionPrefix, readHabits, saveHabit, type Habit } from './habits';
import Supplements from './Supplements';

type HabitView = 'lifestyle' | 'calendar' | 'today';

export default function DailyHabits({ day, today, view = 'lifestyle' }: { day: string; today: string; view?: HabitView }) {
  const [habits, setHabits] = useState<ReturnType<typeof readHabits>>([]);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Habit | null>(null);
  const [goal, setGoal] = useState('daily');
  const [formError, setFormError] = useState('');
  const [supplementsDue, setSupplementsDue] = useState(0);
  const addButton = useRef<HTMLButtonElement>(null);
  const detail = useRef<HTMLDialogElement>(null);

  function refresh() {
    try {
      setHabits(readHabits(day));
      setError('');
    } catch { setError('Could not read habits on this device.'); }
  }
  useEffect(() => {
    refresh();
    function sync(event: StorageEvent) {
      if (event.key === null || event.key.startsWith(completionPrefix) || event.key.startsWith(definitionPrefix)) refresh();
    }
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [day]);

  function mark(id: string, checked: boolean) {
    if (day > today) return;
    try {
      const key = completionPrefix + day + '.' + id;
      if (checked) localStorage.setItem(key, '1');
      else localStorage.removeItem(key);
      refresh();
    } catch { setError('Could not save this habit on this device.'); }
  }
  function closeForm() {
    setAdding(false);
    setEditing(null);
    setFormError('');
    setGoal('daily');
    requestAnimationFrame(() => addButton.current?.focus());
  }
  function edit(id: string) {
    try {
      const current = readHabits(today).find(habit => habit.id === id);
      if (!current) { refresh(); return; }
      setAdding(false);
      setEditing(current);
      setFormError('');
      setGoal(current.weeklyTarget === null ? 'daily' : 'weekly');
    } catch { setError('Could not open this habit on this device.'); }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    try {
      saveHabit(String(fields.get('name') ?? ''), goal === 'weekly' ? Number(fields.get('days')) : null, today, editing ?? undefined);
    } catch (err) {
      setFormError(err instanceof Error && !(err instanceof DOMException) ? err.message : 'Could not save this habit on this device.');
      return;
    }
    refresh();
    closeForm();
  }
  const daily = habits.filter(habit => habit.weeklyTarget === null);
  const weekly = habits.filter(habit => habit.weeklyTarget !== null);
  const embedded = view === 'calendar';
  const Heading = embedded ? 'h3' : 'h2';
  function checklist(items: typeof habits) {
    return <div className="habit-list">{items.map(habit =>
      <div className="habit-row" key={habit.id}>
        <label>
          <input type="checkbox" disabled={day > today} checked={habit.checked} aria-label={habit.name}
            onChange={event => mark(habit.id, event.target.checked)} />
          <span>{habit.name}{habit.weeklyTarget !== null &&
            <small>{habit.weekCount} {habit.weekCount === 1 ? 'day' : 'days'} this week · Goal {habit.weeklyTarget}</small>}</span>
        </label>
        {view === 'lifestyle' && habit.id.startsWith('custom:') &&
          <button type="button" onClick={() => edit(habit.id)} aria-label={'Edit ' + habit.name}>Edit</button>}
      </div>)}</div>;
  }
  const panel = <>
    <div className="tile-heading">
      <Heading id="habits-title">Daily habits</Heading>
      {day <= today && !error && daily.length > 0 && <span className="date-range">{daily.filter(habit => habit.checked).length} / {daily.length}</span>}
    </div>
    {day > today && <p className="empty">Check off habits on or after this date.</p>}
    {checklist(daily)}
    {weekly.length > 0 && <><Heading className="weekly-habits-title">Weekly goals</Heading>{checklist(weekly)}</>}
    {view === 'lifestyle' && (adding || editing ? <form key={editing?.id ?? 'new'} className="habit-form" onSubmit={save}>
      {editing && <><Heading>Edit habit</Heading><p className="measurement-note">Goal changes apply from this week.</p></>}
      <label>Habit name<input name="name" autoFocus required defaultValue={editing?.name} /></label>
      <label>Goal<select value={goal} onChange={e => setGoal(e.target.value)}>
        <option value="daily">Every day</option><option value="weekly">Days per week</option>
      </select></label>
      {goal === 'weekly' && <label>Days per week<select name="days" defaultValue={editing?.weeklyTarget ?? 3}>
        {[1, 2, 3, 4, 5, 6, 7].map(n => <option key={n}>{n}</option>)}
      </select></label>}
      {formError && <p role="alert">{formError}</p>}
      <div className="habit-actions"><button type="button" onClick={closeForm}>Cancel</button>
        <button type="submit" className="primary">{editing ? 'Save changes' : 'Save habit'}</button></div>
    </form> : <button type="button" ref={addButton} className="add-habit" onClick={() => setAdding(true)}>+ Add habit</button>)}
    {error && <p role="alert">{error}</p>}
  </>;
  if (view === 'today') {
    const remaining = daily.filter(habit => !habit.checked);
    const weeklyMet = weekly.filter(habit => habit.weekCount >= habit.weeklyTarget!).length;
    return <>
      <button type="button" className="card habits habit-tile" aria-haspopup="dialog" onClick={() => detail.current?.showModal()}>
        <span className="tile-heading"><strong className="weight-tile-title">Daily habits</strong>
          <span aria-hidden="true" className="habit-open">↗</span></span>
        {error ? <span role="alert">{error}</span> : daily.length > 0 && <>
          <span className="habit-progress">{remaining.length ? remaining.length + ' left today' : 'All done today'}</span>
          {remaining.length > 0 && <span className="habit-preview">{remaining.slice(0, 4).map(habit => habit.name).join(' · ')}
            {remaining.length > 4 && ' · +' + (remaining.length - 4) + ' more'}</span>}
          {weekly.length > 0 && <span className="habit-week-summary">Weekly goals met · {weeklyMet} / {weekly.length}</span>}
        </>}
        <span aria-live="polite" className="supplement-due">{supplementsDue > 0
          ? supplementsDue + (supplementsDue === 1 ? ' supplement due' : ' supplements due') : ''}</span>
      </button>
      <dialog ref={detail} className="habits habit-dialog" aria-labelledby="habits-title">
        <button type="button" className="habit-close" onClick={() => detail.current?.close()}>Close</button>
        {panel}
        <Supplements day={today} today={today} checklistOnly onDueCount={setSupplementsDue} />
      </dialog>
    </>;
  }
  return <section className={embedded ? 'habits embedded' : 'card habits'} aria-labelledby="habits-title">{panel}</section>;
}
