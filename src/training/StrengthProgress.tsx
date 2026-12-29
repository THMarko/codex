import { useMemo, useState } from 'react';
import type { WorkoutDraft } from '../../packages/user-sync/src/workoutSession';
import { bestStrengthPoint, strengthSeries } from './programs/gymPerformance';
import { addLocalDays, dateKey } from '../journal';

export default function StrengthProgress({ workouts, today, timeZone, openRecord, loadEarlier, notice }: {
  workouts: WorkoutDraft[];
  today: string;
  timeZone?: string;
  openRecord: (id: string) => void;
  loadEarlier?: () => Promise<void>;
  notice?: string;
}) {
  const [exercise, setExercise] = useState('');
  const [metric, setMetric] = useState('');
  const [range, setRange] = useState('all');
  const [warmups, setWarmups] = useState(false);
  const [loading, setLoading] = useState(false);
  const series = useMemo(() => strengthSeries(workouts, warmups), [workouts, warmups]);
  const exercises = new Map(series.map(entry => [entry.exercise, entry.name + ' · ' + entry.equipment]));
  const selected = exercises.has(exercise) ? exercise : exercises.keys().next().value;
  const metrics = series.filter(entry => entry.exercise === selected);
  const active = metrics.find(entry => entry.id === metric) ?? metrics[0];
  const filter = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  function localDay(value: string) {
    const parts = new Map(filter.formatToParts(new Date(value)).map(part => [part.type, part.value]));
    return [parts.get('year'), parts.get('month'), parts.get('day')].join('-');
  }
  const first = range === 'all' ? '' : dateKey(addLocalDays(new Date(today + 'T12:00:00'), 1 - Number(range)));
  const points = active?.points.filter(point => localDay(point.recordedAt) >= first) ?? [];
  const byDate = new Map<string, typeof points>();
  for (const point of points) {
    const day = localDay(point.recordedAt);
    const daily = byDate.get(day);
    if (daily) daily.push(point);
    else byDate.set(day, [point]);
  }
  const best = active && bestStrengthPoint(points, active.lowerIsBetter);
  const recent = [...byDate.keys()].sort().reverse().slice(0, 8).flatMap(day => {
    const point = active && bestStrengthPoint(byDate.get(day) ?? [], active.lowerIsBetter);
    return point ? [{ ...point, day }] : [];
  });

  return <section className="card strength-progress" aria-labelledby="strength-progress-title">
    <h2 id="strength-progress-title">Strength trends & records</h2>
    {active ? <div className="strength-editor-grid">
      <label>Exercise<select value={selected} onChange={event => { setExercise(event.target.value); setMetric(''); }}>
        {[...exercises].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select></label>
      <label>Compare<select value={active.id} onChange={event => setMetric(event.target.value)}>
        {metrics.map(entry => <option key={entry.id} value={entry.id}>{entry.metric}</option>)}
      </select></label>
      <label>Time range<select value={range} onChange={event => setRange(event.target.value)}>
        <option value="all">Loaded history</option><option value="28">Last 4 weeks</option><option value="84">Last 12 weeks</option>
      </select></label>
    </div> : <p className="empty">No comparable strength sets in your completed workouts.</p>}
    <label className="strength-check"><input type="checkbox" checked={warmups} onChange={event => setWarmups(event.target.checked)} />Include warm-up sets</label>
    {active && (best ? <>
      <div className="strength-record"><div><small>{range === 'all' ? 'Best recorded set' : 'Best in range'}</small>
        <strong>{best.value} {active.unit}</strong><time dateTime={localDay(best.recordedAt)}>{localDay(best.recordedAt)}</time></div>
        <button type="button" className="goal-add" onClick={() => openRecord(best.sessionId)}>Open record</button>
      </div>
      <h3>Recent training days</h3>
      <ul className="session-list">{recent.map(point => <li key={point.day}>
        <div className="session-copy"><strong>{point.value} {active.unit}</strong><time dateTime={point.day}>{point.day}</time></div>
        <button type="button" className="goal-add" onClick={() => openRecord(point.sessionId)} aria-label={'Open workout on ' + point.day}>Workout</button>
      </li>)}</ul>
    </> : <p className="empty">No comparable sets in this range.</p>)}
    {notice && <p role="status">{notice}</p>}
    {loadEarlier && <button type="button" className="goal-add" disabled={loading} onClick={() => {
      setLoading(true);
      void loadEarlier().finally(() => setLoading(false));
    }}>{loading ? 'Loading…' : 'Load earlier workouts'}</button>}
  </section>;
}
