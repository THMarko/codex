import { useState } from 'react';
import { sports, workoutStatus, type TrainingEntry } from './journal';

const filters = ['All', 'Scheduled', 'Completed', 'Skipped'] as const;
const dateLabel = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

export default function TrainingOverview({ entries, onOpen, onDetails }: {
  entries: TrainingEntry[]; onOpen: (day: string) => void; onDetails: (id: string) => void;
}) {
  const [filter, setFilter] = useState<typeof filters[number]>('All');
  const [sportFilter, setSportFilter] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const reversed = !!from && !!to && from > to;
  const visible = entries.filter(entry =>
    (!sportFilter || entry.sport === sportFilter) && (filter === 'All' || workoutStatus(entry) === filter)
    && (!from || entry.day >= from) && (!to || entry.day <= to));
  visible.sort((a, b) => filter === 'Scheduled' ? a.day.localeCompare(b.day) : b.day.localeCompare(a.day));
  return <section className="card training-overview" aria-labelledby="training-overview-title">
    <h2 id="training-overview-title">Workout history</h2>
    <div className="weight-period training-filters" role="group" aria-label="Workout status">
      {filters.map(status => <button key={status} type="button" aria-pressed={filter === status}
        onClick={() => setFilter(status)}>{status}</button>)}
    </div>
    <label className="training-sport-filter">Filter by sport
      <select value={sportFilter} onChange={event => setSportFilter(event.target.value)}>
        <option value="">All sports</option>
        {sports.map(sport => <option key={sport}>{sport}</option>)}
      </select>
    </label>
    <fieldset className="training-date-filter">
      <legend>Workout dates</legend>
      <label>From<input type="date" min="0001-01-01" max="9999-12-31" value={from} onChange={event => setFrom(event.target.value)} /></label>
      <label>To<input type="date" min="0001-01-01" max="9999-12-31" value={to} onChange={event => setTo(event.target.value)} /></label>
      {(from || to) && <button type="button" onClick={() => { setFrom(''); setTo(''); }}>Clear dates</button>}
    </fieldset>
    {reversed ? <p role="alert" className="empty">Choose an end date on or after the start date.</p> : visible.length ? <ul className="session-list">
      {visible.map(entry => <li key={entry.id}>
        <div className="session-copy"><button type="button" className="workout-details-link" aria-haspopup="dialog"
          aria-label={'View details for ' + entry.sport + ' on ' + entry.day} onClick={() => onDetails(entry.id)}>{entry.sport}</button>
          <span className="session-state">{entry.cloud ? 'Approved plan' : workoutStatus(entry)}</span>
          {entry.note && <p className="session-note">{entry.note}</p>}</div>
        <button type="button" onClick={() => onOpen(entry.day)} aria-label={'Open ' + entry.sport + ' on ' + entry.day + ' in Calendar'}>
          <time dateTime={entry.day}>{dateLabel.format(Date.parse(entry.day))}</time>
        </button>
      </li>)}
    </ul> : <p className="empty">{entries.length ? 'No workouts match these filters.' : 'No workouts recorded yet.'}</p>}
  </section>;
}
