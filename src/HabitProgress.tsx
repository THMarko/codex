import { useEffect, useState } from 'react';
import { completionPrefix, definitionPrefix, readHabitWeek } from './habits';
import { addLocalDays, dateKey, weekdays } from './journal';

const rangeLabel = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

type Props = { week: Date[]; day: string; today: string; onChoose: (day: string) => void };

export default function HabitProgress({ week, day, today, onChoose }: Props) {
  const monday = dateKey(week[0]);
  const [rows, setRows] = useState<ReturnType<typeof readHabitWeek>>([]);
  const [error, setError] = useState(false);
  useEffect(() => {
    function refresh() {
      try {
        setRows(readHabitWeek(new Date(monday + 'T12:00:00')));
        setError(false);
      } catch { setError(true); }
    }
    refresh();
    function onStorage(event: StorageEvent) {
      if (event.key === null || event.key.startsWith(definitionPrefix) || event.key.startsWith(completionPrefix)) refresh();
    }
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [monday]);

  const selected = new Date(day + 'T12:00:00');
  const previous = addLocalDays(selected, -7);
  const next = addLocalDays(selected, 7);
  return <section className="card habit-progress-card" aria-labelledby="habit-progress-title">
    <h2 id="habit-progress-title">Habit consistency</h2>
    <div className="schedule-week">
      <button aria-label="Previous habit week" disabled={previous.getFullYear() < 1} onClick={() => onChoose(dateKey(previous))}>‹</button>
      <strong aria-live="polite">{rangeLabel.formatRange(week[0], week[6])}</strong>
      <button aria-label="Next habit week" disabled={next.getFullYear() > 9999} onClick={() => onChoose(dateKey(next))}>›</button>
    </div>
    {error ? <p role="alert">Could not read habits on this device.</p> : <>
      <table className="habit-matrix" aria-label="Habit check-ins for the selected week">
        <thead><tr><th scope="col">Habit</th>{week.map((date, i) =>
          <th key={i} scope="col" aria-label={weekdays[i] + ' ' + rangeLabel.format(date)}>
            {weekdays[i][0]}<small>{date.getDate()}</small>
          </th>)}</tr></thead>
        <tbody>{rows.map(habit => {
          const count = habit.checks.filter((checked, i) => checked && dateKey(week[i]) <= today).length;
          return <tr key={habit.id}><th scope="row">{habit.name}
            <small>{habit.weeklyTarget === null ? 'Daily' : count + ' / ' + habit.weeklyTarget + ' days'}
              {habit.weeklyTarget !== null && count >= habit.weeklyTarget && ' · Goal met'}</small>
          </th>{habit.checks.map((checked, i) => {
            const future = dateKey(week[i]) > today;
            const label = future ? 'Upcoming' : checked ? 'Checked in' : 'No check-in';
            return <td key={i}><span className={'habit-cell' + (checked && !future ? ' done' : '')}
              role="img" aria-label={label} title={label}>{future ? '·' : checked ? '✓' : '–'}</span></td>;
          })}</tr>;
        })}</tbody>
      </table>
      <p className="habit-key">✓ Checked in <span>– No check-in</span> <span>· Upcoming</span></p>
    </>}
  </section>;
}
