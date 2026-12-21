import { useState } from 'react';
import { addLocalDays, dateKey, hasScheduledDance, weekdays, type DancePlan } from './journal';

const rangeLabel = new Intl.DateTimeFormat('en-GB', { month: 'short', day: 'numeric', year: 'numeric' });
const fullDate = new Intl.DateTimeFormat('en-GB', { dateStyle: 'full' });

type Props = {
  monday: Date;
  today: string;
  plan: DancePlan;
  error: string;
  onChange: (key: string, enabled: boolean) => void;
};

export default function DanceSchedule({ monday, today, plan, error, onChange }: Props) {
  const [start, setStart] = useState(monday);
  const end = addLocalDays(start, 6);
  return <section className="card schedule" aria-labelledby="schedule-title">
    <h2 id="schedule-title">Folk dance schedule</h2>
    <p>Select your dance dates for this week.</p>
    <div className="schedule-week">
      <button aria-label="Previous dance week" disabled={addLocalDays(start, -7).getFullYear() < 1}
        onClick={() => setStart(addLocalDays(start, -7))}>‹</button>
      <strong aria-live="polite">{rangeLabel.formatRange(start, end)}</strong>
      <button aria-label="Next dance week" disabled={addLocalDays(start, 7).getFullYear() > 9999}
        onClick={() => setStart(addLocalDays(start, 7))}>›</button>
    </div>
    <div className="weekdays dance-dates">{weekdays.map((name, i) => {
      const date = addLocalDays(start, i);
      const key = dateKey(date);
      const enabled = hasScheduledDance(key, today, name, plan);
      return <button key={key} aria-label={fullDate.format(date)} aria-pressed={enabled}
        disabled={date.getFullYear() > 9999} onClick={() => onChange(key, !enabled)}>
        <span>{name.slice(0, 3)}</span><b>{date.getDate()}</b>
      </button>;
    })}</div>
    <details className="dance-defaults">
      <summary>Weekly defaults</summary>
      <p>Repeat on these weekdays unless you choose differently for a date.</p>
      <div className="weekdays">{weekdays.map(name =>
        <button key={name} aria-label={name} aria-pressed={plan.defaults.includes(name)}
          onClick={() => onChange(name, !plan.defaults.includes(name))}>{name.slice(0, 3)}</button>)}</div>
    </details>
    {error && <p role="alert">{error}</p>}
  </section>;
}
