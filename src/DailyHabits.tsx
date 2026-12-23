import { useEffect, useRef, useState, type FormEvent } from 'react';
import { completionPrefix, readHabits, saveHabit, type Habit } from './habits';
import Supplements, { readSupplements } from './Supplements';
import { userStorage, userStorageChanged } from './sync/storage';
import { AnimatedValue, GlassCheck, GlassDialog, GlassTile, closeGlassDialog, openGlassDialog } from './ui/Glass';
import { completionFeedback } from './ui/motion';

type HabitView = 'lifestyle' | 'calendar' | 'today';

export default function DailyHabits({ day, today, view = 'lifestyle', onOpenLifestyle }: {
  day: string; today: string; view?: HabitView; onOpenLifestyle?: () => void;
}) {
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
      const habits = readHabits(day);
      const hasProducts = day >= today && readSupplements(day).length > 0;
      setHabits(hasProducts ? habits.filter(habit => habit.id !== 'Supplements') : habits);
      setError('');
    } catch { setError('Could not read habits.'); }
  }
  useEffect(() => {
    refresh();
    window.addEventListener(userStorageChanged, refresh);
    return () => window.removeEventListener(userStorageChanged, refresh);
  }, [day, today]);

  function mark(id: string, checked: boolean) {
    if (day > today) return;
    try {
      const key = completionPrefix + day + '.' + id;
      if (checked) userStorage.setItem(key, '1');
      else userStorage.removeItem(key);
      refresh();
      if (checked) completionFeedback();
      if (view === 'today' && detail.current?.contains(document.activeElement)) {
        requestAnimationFrame(() => {
          if (!detail.current?.open || detail.current.contains(document.activeElement)) return;
          const next = detail.current.querySelector<HTMLElement>('.habit-list input:not(:checked)')
            ?? detail.current.querySelector<HTMLElement>('.completed-habits > summary')
            ?? detail.current.querySelector<HTMLElement>('.habit-close');
          next?.focus();
        });
      }
    } catch { setError('Could not save this habit.'); }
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
    } catch { setError('Could not open this habit.'); }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    try {
      saveHabit(String(fields.get('name') ?? ''), goal === 'weekly' ? Number(fields.get('days')) : null, today, editing ?? undefined);
    } catch (err) {
      setFormError(err instanceof Error && !(err instanceof DOMException) ? err.message : 'Could not save this habit.');
      return;
    }
    refresh();
    closeForm();
  }
  const daily = habits.filter(habit => habit.weeklyTarget === null);
  const weekly = habits.filter(habit => habit.weeklyTarget !== null);
  const completed = habits.filter(habit => habit.checked);
  if (view === 'calendar') {
    if (day > today || (!habits.length && !error)) return null;
    return <section className="habits embedded" aria-labelledby="habits-title">
      <h3 id="habits-title">Habits</h3>
      {error ? <p role="alert">{error}</p> : <p>{completed.length} of {habits.length} checked in</p>}
      {onOpenLifestyle && <button type="button" className="feature-shortcut" onClick={onOpenLifestyle}>View habits in Lifestyle</button>}
    </section>;
  }
  function checklist(items: typeof habits) {
    if (!items.length) return null;
    return <div className="habit-list">{items.map(habit =>
      <div className="habit-row" key={habit.id}>
        <label>
          <GlassCheck disabled={day > today} checked={habit.checked} aria-label={habit.name}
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
      <h2 id="habits-title">Daily habits</h2>
      {day <= today && !error && daily.length > 0 && <span className="date-range">
        <AnimatedValue value={daily.filter(habit => habit.checked).length} /> / {daily.length}
      </span>}
    </div>
    {day > today && <p className="empty">Check off habits on or after this date.</p>}
    {checklist(view === 'today' ? daily.filter(habit => !habit.checked) : daily)}
    {weekly.some(habit => view !== 'today' || !habit.checked) && <>
      <h3 className="weekly-habits-title">Weekly goals</h3>
      {checklist(view === 'today' ? weekly.filter(habit => !habit.checked) : weekly)}
    </>}
    {view === 'today' && completed.length > 0 && <details className="completed-habits disclosure">
      <summary>Checked in ({completed.length})</summary>
      {checklist(completed)}
    </details>}
    {view === 'lifestyle' && (adding || editing ? <form key={editing?.id ?? 'new'} className="habit-form" onSubmit={save}>
      {editing && <><h3>Edit habit</h3><p className="measurement-note">Goal changes apply from this week.</p></>}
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
    return <>
      <GlassTile className="habits habit-tile" aria-haspopup="dialog" onClick={event => openGlassDialog(detail.current, event.currentTarget)}>
        <strong className="weight-tile-title">Daily habits</strong>
        {error ? <span role="alert">{error}</span> : daily.length > 0 &&
          <span className="habit-progress"><AnimatedValue value={remaining.length ? remaining.length + ' left today' : 'All done today'} /></span>}
        <span aria-live="polite" className="supplement-due">{supplementsDue > 0
          ? supplementsDue + (supplementsDue === 1 ? ' supplement due' : ' supplements due') : ''}</span>
      </GlassTile>
      <GlassDialog ref={detail} className="habits habit-dialog" aria-labelledby="habits-title" expanded>
        <button type="button" className="habit-close" onClick={() => void closeGlassDialog(detail.current)}>Close</button>
        {panel}
        <Supplements day={today} today={today} checklistOnly onDueCount={setSupplementsDue} />
        {onOpenLifestyle && <button type="button" className="feature-shortcut" onClick={() => {
          void closeGlassDialog(detail.current).then(onOpenLifestyle);
        }}>Manage habits and vitamins</button>}
      </GlassDialog>
    </>;
  }
  return <section className="card habits" aria-labelledby="habits-title">{panel}</section>;
}
