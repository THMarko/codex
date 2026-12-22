import { useEffect, useRef, useState, type FormEvent } from 'react';
import { completionPrefix, readHabits, saveHabit, type Habit } from './habits';
import Supplements from './Supplements';
import { userStorage, userStorageChanged } from './sync/storage';
import { AnimatedValue, GlassCheck, GlassDialog, GlassTile, closeGlassDialog, openGlassDialog } from './ui/Glass';
import { completionFeedback } from './ui/motion';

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
    } catch { setError('Could not read habits.'); }
  }
  useEffect(() => {
    refresh();
    window.addEventListener(userStorageChanged, refresh);
    return () => window.removeEventListener(userStorageChanged, refresh);
  }, [day]);

  function mark(id: string, checked: boolean) {
    if (day > today) return;
    try {
      const key = completionPrefix + day + '.' + id;
      if (checked) userStorage.setItem(key, '1');
      else userStorage.removeItem(key);
      refresh();
      if (checked) completionFeedback();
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
  const embedded = view === 'calendar';
  const Heading = embedded ? 'h3' : 'h2';
  function checklist(items: typeof habits) {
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
      <Heading id="habits-title">Daily habits</Heading>
      {day <= today && !error && daily.length > 0 && <span className="date-range">
        <AnimatedValue value={daily.filter(habit => habit.checked).length} /> / {daily.length}
      </span>}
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
      </GlassDialog>
    </>;
  }
  return <section className={embedded ? 'habits embedded' : 'card habits'} aria-labelledby="habits-title">{panel}</section>;
}
