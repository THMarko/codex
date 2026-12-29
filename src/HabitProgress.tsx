import { useEffect, useState } from 'react';
import { readSupplements } from './Supplements';
import { readHabitWeek } from './habits';
import { addLocalDays, dateKey, weekdays } from './journal';
import { userStorageChanged } from './sync/storage';

const rangeLabel = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

type Props = { week: Date[]; day: string; today: string; onChoose: (day: string) => void; onInspect?: () => void };

export default function HabitProgress({ week, day, today, onChoose, onInspect }: Props) {
  const monday = dateKey(week[0]);
  const [rows, setRows] = useState<ReturnType<typeof readHabitWeek> | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    function refresh() {
      try {
        const start = new Date(monday + 'T12:00:00');
        const hasProducts = Array.from({ length: 7 }, (_, index) => dateKey(addLocalDays(start, index)))
          .some(date => date <= today && readSupplements(date, true).length > 0);
        setRows(readHabitWeek(start).filter(row => row.id !== 'Supplements' || !hasProducts || row.checks.some(Boolean)));
        setError(false);
      } catch { setError(true); }
    }
    refresh();
    window.addEventListener(userStorageChanged, refresh);
    return () => window.removeEventListener(userStorageChanged, refresh);
  }, [monday, today]);

  const selected = new Date(day + 'T12:00:00');
  const previous = addLocalDays(selected, -7);
  const next = addLocalDays(selected, 7);
  if (onInspect) {
    const count = rows?.reduce((sum, row) => sum + row.checks.filter((checked, i) => checked && dateKey(week[i]) <= today).length, 0);
    return <section className="card habit-progress-card" aria-labelledby="habit-progress-title">
      <h2 id="habit-progress-title">Habit consistency</h2>
      {error ? <p role="alert">Could not read habits.</p> : rows === null ? <p role="status">Loading check-ins…</p>
        : <p>{count ? count + (count === 1 ? ' check-in' : ' check-ins') : 'No check-ins'} in the selected week.</p>}
      <button type="button" className="feature-shortcut" onClick={onInspect}>View habit history</button>
    </section>;
  }
  return <div className="habit-history-detail">
    <div className="schedule-week">
      <button aria-label="Previous habit week" disabled={previous.getFullYear() < 1} onClick={() => onChoose(dateKey(previous))}>‹</button>
      <strong aria-live="polite">{rangeLabel.formatRange(week[0], week[6])}</strong>
      <button aria-label="Next habit week" disabled={next.getFullYear() > 9999} onClick={() => onChoose(dateKey(next))}>›</button>
    </div>
    {error ? <p role="alert">Could not read habits.</p> : rows === null ? <p role="status">Loading check-ins…</p> : <>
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
  </div>;
}
