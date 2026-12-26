import { useEffect, useRef, useState, type FormEvent } from 'react';
import { completionPrefix, readHabits, saveHabit, type Habit } from './habits';
import { readSupplements } from './Supplements';
import { userStorage, userStorageChanged } from './sync/storage';
import { AnimatedValue, GlassCheck } from './ui/Glass';
import { completionFeedback } from './ui/motion';

export default function DailyHabits({ day, today, calendar = false }: {
  day: string; today: string; calendar?: boolean;
}) {
  const [habits, setHabits] = useState<ReturnType<typeof readHabits>>([]);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Habit | null>(null);
  const [goal, setGoal] = useState('daily');
  const [formError, setFormError] = useState('');
  const addButton = useRef<HTMLButtonElement>(null);

  function refresh() {
    try {
      const hasProducts = readSupplements(day, calendar).length > 0;
      const rows = readHabits(day).filter(habit => !hasProducts || habit.id !== 'Supplements' || habit.checked);
      setHabits(rows.sort((a, b) => Number(a.checked) - Number(b.checked)));
      setError('');
    } catch { setError('Could not read habits.'); }
  }

  useEffect(() => {
    refresh();
    window.addEventListener(userStorageChanged, refresh);
    return () => window.removeEventListener(userStorageChanged, refresh);
  }, [calendar, day]);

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

  function edit(habit: Habit) {
    setFormError('');
    setEditing(habit);
    setGoal(habit.weeklyTarget === null ? 'daily' : 'weekly');
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    try {
      saveHabit(String(fields.get('name') ?? ''), goal === 'weekly' ? Number(fields.get('days')) : null, today, editing ?? undefined);
      refresh();
      closeForm();
    } catch (err) {
      setFormError(err instanceof Error && !(err instanceof DOMException) ? err.message : 'Could not save this habit.');
    }
  }

  if (day > today && calendar) return null;
  const daily = habits.filter(habit => habit.weeklyTarget === null);
  const dailyDone = daily.filter(habit => habit.checked).length;
  const Heading = calendar ? 'h3' : 'h2';
  return <section className={calendar ? 'habits embedded' : 'card habits'} aria-labelledby="habits-title">
    <div className="tile-heading">
      <Heading id="habits-title">Daily habits</Heading>
      {day <= today && !error && daily.length > 0 &&
        <span className="date-range"><AnimatedValue value={dailyDone} /> / {daily.length}</span>}
    </div>
    {!calendar && daily.length > 0 && !error &&
      <progress aria-label="Daily habit progress" max={daily.length} value={dailyDone} />}
    <div className="habit-list">{habits.map(habit =>
      <div className="habit-row" key={habit.id} data-complete={habit.checked}>
        <label>
          <GlassCheck disabled={day > today} checked={habit.checked} aria-label={habit.name}
            onChange={event => mark(habit.id, event.target.checked)} />
          <span>{habit.name}{habit.weeklyTarget !== null &&
            <small>{habit.weekCount} / {habit.weeklyTarget} days this week</small>}</span>
        </label>
        {!calendar && !habit.archivedOn && habit.id.startsWith('custom:') &&
          <button type="button" onClick={() => edit(habit)} aria-label={'Edit ' + habit.name}>Edit</button>}
      </div>)}</div>
    {!calendar && (adding || editing ? <form key={editing?.id ?? 'new'} className="habit-form" onSubmit={save}>
      <label>Habit name<input name="name" autoFocus required maxLength={150} defaultValue={editing?.name} /></label>
      <label>Goal<select value={goal} onChange={event => setGoal(event.target.value)}>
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
  </section>;
}
