import { useLayoutEffect, useRef, type KeyboardEvent } from 'react';
import { hasScheduledDance, sports, weekdays, workoutStatus, type DancePlan, type TrainingEntry } from './journal';
import type { PersonalEvent } from './PersonalEvents';
import MonthSlide from './ui/MonthSlide';
import './month-calendar.css';

export type MonthCalendarProps = {
  day: string;
  today: string;
  entries: readonly TrainingEntry[];
  dancePlan: DancePlan;
  personalEvents: readonly PersonalEvent[];
  onChoose: (day: string) => void;
  onOpenDay?: (day: string) => void;
};

// The inputs are local calendar dates. UTC arithmetic keeps their day numbers
// independent of daylight-saving changes and the browser's time zone.
const monthLabel = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const fullDate = new Intl.DateTimeFormat('en-GB', { dateStyle: 'full', timeZone: 'UTC' });

function dateKey(date: Date) {
  return date.toISOString().split('T')[0];
}

function supported(date: Date) {
  return date.getUTCFullYear() >= 1 && date.getUTCFullYear() <= 9999;
}

function addDays(date: Date, offset: number) {
  const result = new Date(date);
  result.setUTCDate(result.getUTCDate() + offset);
  return result;
}

function changeMonth(date: Date, offset: number) {
  const result = new Date(date);
  result.setUTCMonth(date.getUTCMonth() + offset + 1, 0);
  result.setUTCDate(Math.min(date.getUTCDate(), result.getUTCDate()));
  return result;
}

function isoWeek(monday: Date) {
  const thursday = addDays(monday, 3);
  const yearStart = new Date(thursday);
  yearStart.setUTCMonth(0, 1);
  return 1 + Math.floor((thursday.getTime() - yearStart.getTime()) / (7 * 86400000));
}

export default function MonthCalendar({ day, today, entries, dancePlan, personalEvents, onChoose, onOpenDay }: MonthCalendarProps) {
  const selected = new Date(day + 'T00:00:00Z');
  const first = new Date(selected);
  first.setUTCDate(1);
  const last = new Date(first);
  last.setUTCMonth(first.getUTCMonth() + 1, 0);
  const offset = (first.getUTCDay() + 6) % 7;
  const start = addDays(first, -offset);
  const weekCount = Math.ceil((offset + last.getUTCDate()) / 7);
  const previous = changeMonth(selected, -1);
  const next = changeMonth(selected, 1);
  const visibleSports = new Set<string>();
  let showsSkipped = false;
  let showsPersonal = false;
  let showsScheduled = false;
  let showsCompleted = false;
  const table = useRef<HTMLTableElement>(null);
  const focusSelection = useRef(false);

  useLayoutEffect(() => {
    if (focusSelection.current) {
      table.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
      focusSelection.current = false;
    }
  }, [day]);

  // Index only the dates on screen, even if the journal contains years of data.
  const firstKey = dateKey(start);
  const end = addDays(start, 7 * weekCount - 1);
  const lastKey = supported(end) ? dateKey(end) : '9999-12-31';
  const countsByStatus = {
    Completed: new Map<string, Map<string, number>>(),
    Scheduled: new Map<string, Map<string, number>>(),
    Skipped: new Map<string, Map<string, number>>(),
  };
  const personalCounts = new Map<string, number>();
  for (const event of personalEvents) {
    if (event.day >= firstKey && event.day <= lastKey) personalCounts.set(event.day, (personalCounts.get(event.day) ?? 0) + 1);
  }
  for (const entry of entries) {
    if (entry.day < firstKey || entry.day > lastKey) continue;
    const byDate = countsByStatus[workoutStatus(entry)];
    const counts = byDate.get(entry.day) ?? new Map<string, number>();
    const sport = sports.includes(entry.sport) ? entry.sport : 'Other';
    counts.set(sport, (counts.get(sport) ?? 0) + 1);
    byDate.set(entry.day, counts);
  }

  function onDayKey(event: KeyboardEvent<HTMLButtonElement>, date: Date, weekday: number) {
    const offsets: Record<string, number> = {
      ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: -weekday, End: 6 - weekday,
    };
    const distance = offsets[event.key];
    if (distance === undefined || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    const target = addDays(date, distance);
    if (supported(target) && dateKey(target) !== day) {
      focusSelection.current = true;
      onChoose(dateKey(target));
    }
  }

  const rows = Array.from({ length: weekCount }, (_, row) => {
    const monday = addDays(start, row * 7);
    const number = isoWeek(monday);
    return <tr key={dateKey(monday)}>
      <th scope="row" className="week-number" aria-label={'ISO week ' + number}>{number}</th>
      {weekdays.map((weekday, column) => {
        const date = addDays(monday, column);
        if (!supported(date)) return <td key={weekday} />;
        const key = dateKey(date);
        const dance = hasScheduledDance(key, today, weekday, dancePlan);
        const segments = [];
        const description = [fullDate.format(date)];
        for (const sport of sports) {
          const completed = countsByStatus.Completed.get(key)?.get(sport) ?? 0;
          const scheduled = (countsByStatus.Scheduled.get(key)?.get(sport) ?? 0) + Number(dance && sport === 'Folk dance');
          const skipped = countsByStatus.Skipped.get(key)?.get(sport) ?? 0;
          const count = completed + scheduled + skipped;
          if (!count) continue;
          visibleSports.add(sport);
          if (completed) description.push(sport + ' logged × ' + completed);
          if (scheduled) description.push(sport + ' scheduled' + (scheduled > 1 ? ' × ' + scheduled : ''));
          if (skipped) {
            showsSkipped = true;
            description.push(sport + ' skipped' + (skipped > 1 ? ' × ' + skipped : ''));
          }
          if (completed) {
            showsCompleted = true;
            segments.push(<span key={sport} className="event-segment" data-sport={sport} style={{ flexGrow: completed }} />);
          }
          if (scheduled) {
            showsScheduled = true;
            segments.push(<span key={sport + '-scheduled'} className="event-segment scheduled-event" data-sport={sport}
              style={{ flexGrow: scheduled }} />);
          }
          if (skipped) segments.push(<span key={sport + '-skipped'} className="event-segment skipped-event"
            data-sport={sport} style={{ flexGrow: skipped }} />);
        }
        const personalCount = personalCounts.get(key);
        if (personalCount) {
          showsPersonal = true;
          description.push(personalCount + (personalCount === 1 ? ' personal event' : ' personal events'));
          segments.push(<span key="personal" className="event-segment personal-event-marker" style={{ flexGrow: personalCount }} />);
        }
        const label = description.join(', ');
        return <td key={weekday}><button type="button" className="calendar-day"
          data-outside={date.getUTCMonth() !== selected.getUTCMonth() || undefined}
          aria-current={key === today ? 'date' : undefined} aria-pressed={key === day}
          aria-controls="calendar-day-detail" tabIndex={key === day ? 0 : -1}
          aria-label={label} title={label} onKeyDown={event => onDayKey(event, date, column)}
          onClick={() => {
            focusSelection.current = key !== day;
            (onOpenDay ?? onChoose)(key);
          }}>
          <span className="day-number">{date.getUTCDate()}</span>
          <span className="event-band" aria-hidden="true">{segments}</span>
        </button></td>;
      })}
    </tr>;
  });

  return <section className="card month-calendar" aria-labelledby="month-title">
    <div className="month-toolbar">
      <h2 id="month-title" aria-live="polite">{monthLabel.format(selected)}</h2>
      <div className="month-controls">
        <button type="button" aria-label="Previous month" disabled={!supported(previous)} onClick={() => onChoose(dateKey(previous))}>
          <svg aria-hidden="true" viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="m12.5 4.5-5.5 5.5 5.5 5.5"/></svg>
        </button>
        <button type="button" onClick={() => onChoose(today)}>Today</button>
        <button type="button" aria-label="Next month" disabled={!supported(next)} onClick={() => onChoose(dateKey(next))}>
          <svg aria-hidden="true" viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="m7.5 4.5 5.5 5.5-5.5 5.5"/></svg>
        </button>
      </div>
    </div>
    <MonthSlide month={day.slice(0, 7)}>
      <table ref={table} className="month-grid" aria-labelledby="month-title">
        <thead><tr>
          <th scope="col" className="week-number" aria-label="ISO week">Wk</th>
          {weekdays.map(name => <th scope="col" key={name} aria-label={name}>{name[0]}</th>)}
        </tr></thead>
        <tbody>{rows}</tbody>
      </table>
    </MonthSlide>
    {(visibleSports.size > 0 || showsPersonal) && <ul className="calendar-legend" aria-label="Event types">
      {sports.filter(sport => visibleSports.has(sport)).map(sport =>
        <li key={sport}><span aria-hidden="true" className="legend-swatch" data-sport={sport} />{sport}</li>)}
      {showsCompleted && <li><span aria-hidden="true" className="legend-swatch" data-sport="Completed" />Completed</li>}
      {showsScheduled && <li><span aria-hidden="true" className="legend-swatch scheduled-event" data-sport="Scheduled" />Scheduled</li>}
      {showsSkipped && <li><span aria-hidden="true" className="legend-swatch skipped-event" data-sport="Skipped" />Skipped</li>}
      {showsPersonal && <li><span aria-hidden="true" className="legend-swatch personal-event-marker" />Personal event</li>}
    </ul>}
  </section>;
}
