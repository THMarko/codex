import { useState, type FormEvent } from 'react';
import { dateKey } from './journal';
import { useWeightMeasurements, weightDateLabel, type Measurement, type StoredMeasurement } from './weight';
import { userStorage } from './sync/storage';
import type { ImportedWeight } from '../apps/backend/src/intervals';

function WeightPlot({ days, start, end }: { days: Measurement[]; start: string; end: string }) {
  let low = days[0].kg;
  let high = low;
  for (const { kg } of days) {
    low = Math.min(low, kg);
    high = Math.max(high, kg);
  }
  const first = Date.parse(start);
  const span = Date.parse(end) - first;
  const points = days.map(({ day, kg }) => ({
    day, kg,
    x: span > 0 ? (Date.parse(day) - first) / span * 96 + 2 : 50,
    y: high > low ? 94 - (kg - low) / (high - low) * 88 : 50,
  }));
  return <figure className="weight-plot" aria-label="Body weight by measurement date">
    <div className="weight-scale" aria-hidden="true">
      {high === low ? <span>{low} kg</span> : <><span>{high} kg</span><span>{low} kg</span></>}
    </div>
    <svg width="100%" height="150" role="img" aria-label={'Weight in kilograms from ' + start + ' to ' + end + '. Exact values are in Measurements.'}>
      {(high === low ? [50] : [6, 94]).map(y =>
        <line key={y} x1="0" x2="100%" y1={y + '%'} y2={y + '%'} stroke="#444" strokeDasharray="3 4" />)}
      <svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none">
        <polyline points={points.map(p => p.x + ',' + p.y).join(' ')} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" />
      </svg>
      {points.map(p => <circle key={p.day} cx={p.x + '%'} cy={p.y + '%'} r="3.5" fill="currentColor">
        <title>{weightDateLabel.format(Date.parse(p.day))} · {p.kg} kg</title>
      </circle>)}
    </svg>
    <figcaption className={start === end ? 'single-date' : ''}>
      <time dateTime={start}>{weightDateLabel.format(first)}</time>
      {end !== start && <time dateTime={end}>{weightDateLabel.format(Date.parse(end))}</time>}
    </figcaption>
  </figure>;
}

export default function WeightHistory({ week, imported }: { week: Date[]; imported: ImportedWeight[] }) {
  const { rows, readError } = useWeightMeasurements(imported);
  const [inWeek, setInWeek] = useState(false);
  const [editing, setEditing] = useState<StoredMeasurement | null>(null);
  const [notice, setNotice] = useState('');
  function removeMeasurement(row: StoredMeasurement) {
    const date = weightDateLabel.format(Date.parse(row.day));
    if (!window.confirm('Delete the ' + row.kg + ' kg measurement from ' + date + '?')) return;
    try {
      const stored = JSON.parse(userStorage.getItem(row.id) ?? 'null');
      if (!stored || stored.day !== row.day || stored.kg !== row.kg || stored.savedAt !== row.savedAt) {
        setNotice('This measurement changed elsewhere. Review the list before deleting it.');
        return;
      }
      userStorage.removeItem(row.id);
      if (editing?.id === row.id) setEditing(null);
      setNotice('Measurement deleted.');
    } catch { setNotice('Could not delete this measurement.'); }
  }
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing) return;
    const fields = new FormData(event.currentTarget);
    const day = String(fields.get('day'));
    const kg = Number(fields.get('kg'));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day > dateKey(new Date()) || !Number.isFinite(kg) || kg <= 0) {
      setNotice('Enter a positive weight and a measurement date up to today.');
      return;
    }
    try {
      const stored = JSON.parse(userStorage.getItem(editing.id) ?? 'null');
      if (!stored || stored.kg !== editing.kg || stored.day !== editing.day || stored.savedAt !== editing.savedAt) {
        setEditing(null);
        setNotice('This measurement changed elsewhere. Reopen it to edit the latest value.');
        return;
      }
      userStorage.setItem(editing.id, JSON.stringify({ ...stored, kg, day }));
      setEditing(null);
      setNotice('Measurement updated.');
    } catch { setNotice('Could not save this correction.'); }
  }
  const start = dateKey(week[0]);
  const end = week[6].getFullYear() > 9999 ? '9999-12-31' : dateKey(week[6]);
  const measurements = (rows ?? []).filter(row => !inWeek || (row.day >= start && row.day <= end));
  const daily = new Map(measurements.map(row => [row.day, row]));
  const days = Array.from(daily.values());
  return <section className="card weight-history" aria-labelledby="weight-history-title">
    <div className="tile-heading">
      <h2 id="weight-history-title">Weight history</h2>
      <div className="weight-period" role="group" aria-label="Weight history period">
        <button aria-pressed={!inWeek} onClick={() => setInWeek(false)}>All time</button>
        <button aria-pressed={inWeek} onClick={() => setInWeek(true)}>Selected week</button>
      </div>
    </div>
    {readError ? <p role="alert">{readError}</p> : rows !== null && (days.length ? <>
      <WeightPlot days={days} start={inWeek ? start : days[0].day} end={inWeek ? end : days[days.length - 1].day} />
      {daily.size < measurements.length && <p className="measurement-note">The chart uses the latest manual entry when several readings share a date.</p>}
      <details><summary>Measurements ({measurements.length})</summary>
        <table><thead><tr><th scope="col">Measurement date</th><th scope="col">Weight (kg)</th><th scope="col" aria-label="Actions" /></tr></thead>
          <tbody>{measurements.slice().reverse().map(row => <tr key={row.id}>
            <td><time dateTime={row.day}>{weightDateLabel.format(Date.parse(row.day))}</time></td><td>{row.kg}</td>
            <td>{row.imported ? <small>Intervals.icu</small> : <>
              <button className="weight-edit" onClick={() => { setNotice(''); setEditing(row); }}>Edit</button>
              <button className="weight-edit" onClick={() => removeMeasurement(row)}>Delete</button>
            </>}</td>
          </tr>)}</tbody>
        </table>
      </details>
    </> : <p className="empty">{rows.length ? 'No measurements for the selected week.' : 'Add your first measurement on the Today screen.'}</p>)}
    {editing && <form key={editing.id} className="habit-form" onSubmit={save}>
      <h3>Edit measurement</h3>
      <label>Weight (kg)<input name="kg" type="number" inputMode="decimal" autoFocus min="0.01" step="0.01" required defaultValue={editing.kg} /></label>
      <label>Measurement date<input name="day" type="date" required max={dateKey(new Date())} defaultValue={editing.day} /></label>
      <div className="habit-actions"><button type="button" onClick={() => { setEditing(null); setNotice(''); }}>Cancel</button>
        <button className="primary" type="submit">Save changes</button></div>
    </form>}
    <p className="status" role="status">{notice}</p>
  </section>;
}
