import { useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent } from 'react';
import { folkDance, hasScheduledDance, sports, weekdays, type DancePlan, type TrainingEntry } from './journal';
import { calendarWorkoutStatus, completionPercent } from './training/calendarWorkout';
import type { PersonalEvent } from './PersonalEvents';
import MonthSlide from './ui/MonthSlide';
import { userStorage, userStorageChanged } from './sync/storage';
import './month-calendar.css';

export type MonthCalendarProps = {
  day: string;
  today: string;
  entries: readonly TrainingEntry[];
  dancePlan: DancePlan;
  personalEvents: readonly PersonalEvent[];
  onChoose: (day: string, origin?: HTMLElement) => void;
  onOpenDay?: (day: string, origin?: HTMLElement) => void;
};

// The inputs are local calendar dates. UTC arithmetic keeps their day numbers
// independent of daylight-saving changes and the browser's time zone.
const monthLabel = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const weekLabel = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const viewKey = 'forth.calendar.view';
function viewPreference() {
  try {
    const saved = userStorage.getItem(viewKey);
    return saved === 'agenda' || saved === 'week' || saved === 'month' ? saved : null;
  } catch { return null; }
}
function subscribeView(listener: () => void) {
  window.addEventListener(userStorageChanged, listener);
  return () => window.removeEventListener(userStorageChanged, listener);
}
const shortWeekday = new Intl.DateTimeFormat('en-GB', { weekday: 'short', timeZone: 'UTC' });
const agendaWidth = 448;
const monthGridWidth = 322;
const fullDate = new Intl.DateTimeFormat('en-GB', { dateStyle: 'full', timeZone: 'UTC' });
const statusStyle = {
  'Completed': 'completed', 'Planned': 'planned', 'Skipped': 'skipped',
  'Partially completed': 'partial', 'Unconfirmed': 'unconfirmed',
} as const;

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
  const preference = useSyncExternalStore(subscribeView, viewPreference);
  const [width, setWidth] = useState(Infinity);
  const view = preference ?? (width < agendaWidth ? 'agenda' : 'month');
  const [error, setError] = useState('');
  const selected = new Date(day + 'T00:00:00Z');
  const weekly = view !== 'month';
  const first = new Date(selected);
  first.setUTCDate(1);
  const last = new Date(first);
  last.setUTCMonth(first.getUTCMonth() + 1, 0);
  const offset = (first.getUTCDay() + 6) % 7;
  const start = weekly ? addDays(selected, -((selected.getUTCDay() + 6) % 7)) : addDays(first, -offset);
  const weekCount = weekly ? 1 : Math.ceil((offset + last.getUTCDate()) / 7);
  const previous = weekly ? addDays(selected, -7) : changeMonth(selected, -1);
  const next = weekly ? addDays(selected, 7) : changeMonth(selected, 1);
  const weekEnd = addDays(start, 6);
  const title = weekly ? weekLabel.formatRange(start, supported(weekEnd) ? weekEnd : new Date('9999-12-31T00:00:00Z'))
    : monthLabel.format(selected);
  const visibleSports = new Set<string>();
  let showsPersonal = false;
  const calendar = useRef<HTMLDivElement>(null);
  const agenda = view === 'agenda';
  const weekList = view === 'week' && width < monthGridWidth;
  const wrappedMonth = !weekly && width < monthGridWidth;
  const focusSelection = useRef(false);

  useLayoutEffect(() => {
    const element = calendar.current;
    if (!element) return;
    let measured = Infinity;
    const measure = () => {
      const next = element.clientWidth;
      if (next === measured) return;
      measured = next;
      focusSelection.current ||= element.contains(document.activeElement);
      setWidth(next);
    };
    const observer = new ResizeObserver(measure);
    measure();
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (focusSelection.current) {
      calendar.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
      focusSelection.current = false;
    }
  }, [day, width, view, weekList, wrappedMonth]);

  // Index only the dates on screen, even if the journal contains years of data.
  const firstKey = dateKey(start);
  const end = addDays(start, 7 * weekCount - 1);
  const lastKey = supported(end) ? dateKey(end) : '9999-12-31';
  const entriesByDate = new Map<string, TrainingEntry[]>();
  const personalCounts = new Map<string, number>();
  for (const event of personalEvents) {
    if (event.day >= firstKey && event.day <= lastKey) personalCounts.set(event.day, (personalCounts.get(event.day) ?? 0) + 1);
  }
  for (const entry of entries) {
    if (entry.day < firstKey || entry.day > lastKey) continue;
    const stored = entriesByDate.get(entry.day);
    if (stored) stored.push(entry);
    else entriesByDate.set(entry.day, [entry]);
  }

  function onDayKey(event: KeyboardEvent<HTMLButtonElement>, date: Date, weekday: number) {
    const offsets: Record<string, number> = {
      ArrowLeft: -1, ArrowRight: 1, ArrowUp: weekList ? -1 : -7, ArrowDown: weekList ? 1 : 7, Home: -weekday, End: 6 - weekday,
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

  function dayButton(date: Date, weekday: string, column: number) {
    if (!supported(date)) return null;
    const key = dateKey(date);
    const dance = hasScheduledDance(key, today, weekday, dancePlan);
    const description = [fullDate.format(date)];
    const items = entriesByDate.get(key) ?? [];
    const segments = items.filter(entry => entry.sport !== folkDance).map(entry => {
      const sport = sports.includes(entry.sport) ? entry.sport : 'Other';
      visibleSports.add(sport);
      const status = calendarWorkoutStatus(entry, today);
      const measured = 'completionRatio' in entry && entry.completionRatio !== undefined
        ? completionPercent(entry.completionRatio) + '%' : undefined;
      description.push(sport + ' ' + status.toLowerCase() + (measured ? ' (' + measured + ' of planned time)' : ''));
      return <span key={entry.id} className="event-segment" data-sport={sport} data-workout-state={statusStyle[status]}
        style={measured ? { '--event-completion': measured } as CSSProperties : undefined} />;
    });
    if (dance || items.some(entry => entry.sport === folkDance && !entry.skipped)) {
      visibleSports.add(folkDance);
      description.push(folkDance + ' calendar event');
      segments.push(<span key="folk-dance" className="event-segment" data-sport={folkDance} />);
    }
    const personalCount = personalCounts.get(key);
    if (personalCount) {
      showsPersonal = true;
      description.push(personalCount + (personalCount === 1 ? ' personal event' : ' personal events'));
      segments.push(<span key="personal" className="event-segment personal-event-marker" style={{ flexGrow: personalCount }} />);
    }
    if (!segments.length) description.push('no workouts or events');
    const label = description.join(', ');
    return <button type="button" className="calendar-day"
      data-outside={(!weekly && date.getUTCMonth() !== selected.getUTCMonth()) || undefined}
      aria-current={key === today ? 'date' : undefined} aria-pressed={key === day}
      aria-controls="calendar-day-detail" tabIndex={key === day ? 0 : -1}
      aria-label={label} title={label} onKeyDown={event => onDayKey(event, date, column)}
      onClick={event => {
        focusSelection.current = key !== day;
        (onOpenDay ?? onChoose)(key, event.currentTarget);
      }}>
      {(weekList || wrappedMonth || agenda) && <span className="calendar-weekday">{weekList ? weekday : shortWeekday.format(date)}</span>}
      <span className="day-number">{date.getUTCDate()}</span>
      <span className="event-band" aria-hidden="true">{segments}</span>
    </button>;
  }

  const weeks = Array.from({ length: weekCount }, (_, row) => {
    const monday = addDays(start, row * 7);
    return { key: dateKey(monday), number: isoWeek(monday),
      dates: weekdays.map((weekday, column) => ({ weekday, button: dayButton(addDays(monday, column), weekday, column) })) };
  });

  const legend = <>
    {(visibleSports.size > 0 || showsPersonal) && <ul className="calendar-legend" aria-label="Event types">
      {sports.filter(sport => visibleSports.has(sport)).map(sport =>
        <li key={sport}><span aria-hidden="true" className="legend-swatch" data-sport={sport} />{sport}</li>)}
      {showsPersonal && <li><span aria-hidden="true" className="legend-swatch personal-event-marker" />Personal event</li>}
    </ul>}
    <ul className="calendar-legend" aria-label="Workout statuses">
      {Object.entries(statusStyle).map(([status, style]) => <li key={status}>
        <span aria-hidden="true" className="legend-swatch" data-sport="Other" data-workout-state={style} />{status}
      </li>)}
    </ul>
  </>;

  return <section className="card month-calendar" data-calendar-view={view} aria-labelledby="month-title">
    <div className="calendar-views" role="group" aria-label="Calendar view">
      {(['agenda', 'week', 'month'] as const).map(mode => <button type="button" key={mode} aria-pressed={view === mode}
        onClick={() => {
          try { userStorage.setItem(viewKey, mode); setError(''); }
          catch { setError('Could not save the Calendar view.'); }
        }}>{mode[0].toUpperCase() + mode.slice(1)}</button>)}
    </div>
    {error && <p role="alert">{error}</p>}
    <div className="month-toolbar">
      <h2 id="month-title" aria-live="polite">{title}</h2>
      <div className="month-controls">
        <button type="button" aria-label={weekly ? 'Previous week' : 'Previous month'} disabled={!supported(previous)} onClick={() => onChoose(dateKey(previous))}>
          <svg aria-hidden="true" viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="m12.5 4.5-5.5 5.5 5.5 5.5"/></svg>
        </button>
        <button type="button" onClick={() => onChoose(today)}>Today</button>
        <button type="button" aria-label={weekly ? 'Next week' : 'Next month'} disabled={!supported(next)} onClick={() => onChoose(dateKey(next))}>
          <svg aria-hidden="true" viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="m7.5 4.5 5.5 5.5-5.5 5.5"/></svg>
        </button>
      </div>
    </div>
    <div className="calendar-dates" ref={calendar}>
      <MonthSlide key={view} month={weekly ? dateKey(start) : day.slice(0, 7)}>
        {agenda ? <ul className="calendar-agenda-dates" aria-label={title}>
          {weeks[0].dates.map(({ weekday, button }) => <li key={weekday}>{button}</li>)}
        </ul> : weekList ? <ul className="calendar-week-list" aria-label={title}>
          {weeks[0].dates.filter(item => item.button).map(({ weekday, button }) => <li key={weekday}>{button}</li>)}
        </ul> : wrappedMonth ? <div className="calendar-wrapped-month" aria-labelledby="month-title">
          {weeks.map(week => <ul key={week.key} aria-label={'Week of ' + fullDate.format(new Date(week.key + 'T00:00:00Z'))}>
            {week.dates.map(({ weekday, button }) => <li key={weekday}>{button}</li>)}
          </ul>)}
        </div> : <table className="month-grid" aria-labelledby="month-title">
          <thead><tr>
            <th scope="col" className="week-number" aria-label="ISO week">Wk</th>
            {weekdays.map(name => <th scope="col" key={name} aria-label={name}>{name[0]}</th>)}
          </tr></thead>
          <tbody>{weeks.map(week => <tr key={week.key}>
            <th scope="row" className="week-number" aria-label={'ISO week ' + week.number}>{week.number}</th>
            {week.dates.map(({ weekday, button }) => <td key={weekday}>{button}</td>)}
          </tr>)}</tbody>
        </table>}
      </MonthSlide>
    </div>
    {agenda ? <details className="calendar-key"><summary>Calendar key</summary>{legend}</details> : legend}
  </section>;
}
