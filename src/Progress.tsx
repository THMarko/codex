import { useEffect, useRef, useState } from 'react';
import type { ImportedBodyFat, ImportedWeight } from '../apps/backend/src/intervals';
import { type TrainingEntry } from './journal';
import { completionPrefix } from './habits';
import { userStorage, userStorageChanged } from './sync/storage';
import { type Point, type Period, type RecoveryDay, periodKey, periods, periodStart, progressWorkouts, recordedCheckins, bucketTotals } from './progressData';
import { GlassDialog, closeGlassDialog, openGlassDialog } from './ui/Glass';
import WeightHistory from './WeightHistory';
import { useWeightMeasurements } from './weight';
import { WeightTrace } from './ui/Charts';
import './progress.css';

const dateLabel = new Intl.DateTimeFormat('en-GB', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const formatDay = (day: string) => dateLabel.format(Date.parse(day));
const number = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 1 });
const paceLabel = (value: number) => Math.floor(Math.round(value) / 60) + ':' + String(Math.round(value) % 60).padStart(2, '0');
const titles = ['Consistency', 'Running Performance', 'Body Composition', 'Training Volume', 'Recovery', 'Personal Records'] as const;
type Topic = typeof titles[number];

function Plot({ title, points, from, to, unit, format = (value: number) => number.format(value) }: {
  title: string; points: Point[]; from: string; to: string; unit: string; format?: (value: number) => string;
}) {
  const [index, setIndex] = useState<number | null>(null);
  const sorted = points.slice().sort((a, b) => a.day.localeCompare(b.day));
  if (!sorted.length) return <p className="empty">No {title.toLowerCase()} data in this period.</p>;
  const values = sorted.map(point => point.value);
  const min = Math.min(...values), max = Math.max(...values);
  const begin = Date.parse(from), span = Math.max(1, Date.parse(to) - begin);
  const coords = sorted.map(point => ({
    x: 2 + 96 * (Date.parse(point.day) - begin) / span,
    y: max === min ? 50 : 92 - (point.value - min) / (max - min) * 84,
  }));
  const i = Math.min(index ?? sorted.length - 1, sorted.length - 1);
  const current = sorted[i], point = coords[i];
  return <section className="progress-plot">
    <h3>{title}</h3>
    <div className="progress-plot-values"><span>{format(min)}–{format(max)} {unit}</span><strong>{formatDay(current.day)} · {format(current.value)} {unit}</strong></div>
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label={title + ' by date'}>
      <WeightTrace points={coords} />
      <line x1={point.x} x2={point.x} y1="0" y2="100" stroke="#888" vectorEffect="non-scaling-stroke" />
      <line x1={point.x} x2={point.x} y1={point.y - 1} y2={point.y + 1} stroke="white" strokeWidth="4" vectorEffect="non-scaling-stroke" />
    </svg>
    {sorted.length > 1 && <input type="range" min="0" max={sorted.length - 1} value={i}
      aria-label={'Inspect ' + title.toLowerCase()} aria-valuetext={formatDay(current.day) + ', ' + format(current.value) + ' ' + unit}
      onChange={event => setIndex(Number(event.target.value))} />}
  </section>;
}

export default function Progress({ today, entries, weights, bodyFat, recovery, onDay, onWorkout, notice }: {
  today: string; entries: TrainingEntry[]; weights: ImportedWeight[]; bodyFat: ImportedBodyFat[]; recovery: RecoveryDay[];
  onDay: (day: string) => void; onWorkout: (id: string) => void; notice: string;
}) {
  const [period, setPeriod] = useState<Period>(3);
  const [, setRevision] = useState(0);
  const [topic, setTopic] = useState<Topic | null>(null);
  const [month, setMonth] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    function refresh() {
      const next = Number(userStorage.getItem(periodKey)) as Period;
      setPeriod(periods.includes(next) ? next : 3);
      setRevision(value => value + 1);
    }
    refresh();
    window.addEventListener(userStorageChanged, refresh);
    return () => window.removeEventListener(userStorageChanged, refresh);
  }, []);
  const [periodError, setPeriodError] = useState('');
  const start = periodStart(today, period);
  const { rows } = useWeightMeasurements(weights);
  const within = (day: string) => day >= start && day <= today;
  const lastWeight = rows?.filter(row => within(row.day)).at(-1);
  const { completed, volume, load, pace, efficiency, runs } = progressWorkouts(entries, start, today);
  const activeDays = new Set(completed.map(entry => entry.day));
  const keys = userStorage.keys();
  const habits = recordedCheckins(keys, completionPrefix, userStorage.getItem, start, today);
  const intake = recordedCheckins(keys, 'forth.supplement.intake.', userStorage.getItem, start, today);
  const dates = Array.from({ length: Math.round((Date.parse(today) - Date.parse(start)) / 86400000) + 1 }, (_, offset) =>
    new Date(Date.parse(start) + offset * 86400000).toISOString().slice(0, 10));
  const months = [...new Set(dates.map(day => day.slice(0, 7)))];
  const selectedMonth = months.includes(month) ? month : months.at(-1)!;
  const monthDays = dates.filter(day => day.startsWith(selectedMonth));
  const sleep = recovery.filter(row => within(row.local_date) && row.sleep_seconds != null);
  const longest = runs.slice().sort((a, b) => b.distance - a.distance)[0];
  const fastest = runs.filter(row => row.pace !== null && row.entry.imported?.sport === 'RUN_OUTDOOR').sort((a, b) => a.pace! - b.pace!)[0];
  const summaries = [
    [activeDays.size + ' active days', (habits.size + ' days with habit check-ins')],
    [pace.length + ' measured outdoor runs', 'Pace and heart-rate context'],
    [lastWeight ? number.format(lastWeight.kg) + ' kg' : 'No weight recorded', lastWeight ? formatDay(lastWeight.day) : 'Weight and body fat'],
    [completed.length + ' completed sessions', volume.length ? Math.round(volume.reduce((sum, row) => sum + row.value, 0)) + ' measured minutes' : 'No recorded durations'],
    [sleep.length ? sleep.length + ' nights recorded' : 'No sleep recorded', 'Sleep, resting heart rate and HRV'],
    [longest ? number.format(longest.distance / 1000) + ' km' : 'No qualifying runs', 'Best recorded runs in this period'],
  ];
  function inspect(day: string) {
    void closeGlassDialog(dialog.current).then(() => onDay(day));
  }
  function workout(id: string) {
    void closeGlassDialog(dialog.current).then(() => onWorkout(id));
  }
  return <section className="progress-dashboard">
    <div className="progress-period" role="group" aria-label="Progress period">
      {periods.map(value => <button key={value} aria-pressed={period === value} onClick={() => {
        try { userStorage.setItem(periodKey, String(value)); setPeriod(value); setPeriodError(''); }
        catch { setPeriodError('Could not save the selected period.'); }
      }}>{value === 12 ? '1 year' : value + (value === 1 ? ' month' : ' months')}</button>)}
    </div>
    {periodError && <p role="alert">{periodError}</p>}
    {notice && <p role="status">{notice}</p>}
    <div className="progress-tiles">{titles.map((title, index) => <button type="button" key={title} className="card progress-tile"
      aria-haspopup="dialog" onClick={event => { setTopic(title); openGlassDialog(dialog.current, event.currentTarget); }}>
      <span>{title}</span><strong>{summaries[index][0]}</strong><small>{summaries[index][1]}</small>
    </button>)}</div>
    <GlassDialog ref={dialog} className="weight-dialog progress-detail" expanded aria-labelledby="progress-topic" onClose={() => setTopic(null)}>
      <h2 id="progress-topic">{topic}</h2><p className="date-range">{formatDay(start)} – {formatDay(today)}</p>
      {topic === 'Consistency' && <>
        <label className="progress-month">Month<select value={selectedMonth} onChange={event => setMonth(event.target.value)}>
          {months.map(value => <option key={value} value={value}>{new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(Date.parse(value + '-01'))}</option>)}
        </select></label>
        <div className="progress-days">
          {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((label, index) => <small key={index} aria-hidden="true">{label}</small>)}
          {Array.from({ length: (new Date(monthDays[0] + 'T00:00:00Z').getUTCDay() + 6) % 7 }, (_, index) => <span key={index} />)}
          {monthDays.map(day => <button key={day} type="button" onClick={() => inspect(day)}
            aria-label={formatDay(day) + (activeDays.has(day) ? ', workout completed' : '') + ', ' + (habits.get(day) ?? 0) + ' habit and ' + (intake.get(day) ?? 0) + ' vitamin check-ins'}>
            {Number(day.slice(-2))}<span aria-hidden="true">{activeDays.has(day) ? '●' : ''}{habits.has(day) || intake.has(day) ? '○' : ''}</span>
          </button>)}
        </div>
        <p>● Workout completed · ○ Habit or vitamin check-in</p>
        <p className="empty">Each active day counts once. Rest days carry no penalty. Check-ins remain visible after a habit or vitamin is archived.</p>
      </>}
      {topic === 'Running Performance' && <>
        <Plot title="Outdoor run pace" from={start} to={today} points={pace} unit="/km" format={paceLabel} />
        <Plot title="Speed per heartbeat" from={start} to={today} points={efficiency} unit="m/beat" />
        {!!efficiency.length && <p className="empty">Uses outdoor runs with measured distance, moving time and average heart rate. Compare similar routes and conditions.</p>}
      </>}
      {topic === 'Body Composition' && <WeightHistory range={{ start, end: today }} imported={weights} bodyFat={bodyFat} />}
      {topic === 'Training Volume' && <>
        <Plot title="Measured moving time" from={start} to={today} points={bucketTotals(volume, start, today)} unit="min" />
        <Plot title="Intervals.icu training load" from={start} to={today} points={bucketTotals(load, start, today)} unit="load" />
        <p className="empty">Totals use {period <= 3 ? '7' : '28'}-day blocks. Sessions without measurements count toward completed sessions.</p>
      </>}
      {topic === 'Recovery' && <>
        <Plot title="Sleep" from={start} to={today} points={sleep.map(row => ({ day: row.local_date, value: row.sleep_seconds! / 3600 }))} unit="h" />
        <Plot title="Resting heart rate" from={start} to={today} points={recovery.flatMap(row => within(row.local_date) && row.resting_hr_bpm != null ? [{ day: row.local_date, value: row.resting_hr_bpm }] : [])} unit="bpm" />
        <Plot title="HRV" from={start} to={today} points={recovery.flatMap(row => within(row.local_date) && row.hrv_ms != null ? [{ day: row.local_date, value: row.hrv_ms }] : [])} unit="ms" />
      </>}
      {topic === 'Personal Records' && <>
        {longest ? <div className="habit-actions"><button onClick={() => workout(longest.entry.id)}>Longest run · {number.format(longest.distance / 1000)} km</button>
          {fastest && <button onClick={() => workout(fastest.entry.id)}>Fastest outdoor average · {paceLabel(fastest.pace!)} /km</button>}</div>
          : <p className="empty">Recorded runs of at least 1 km qualify for this view.</p>}
      </>}
      <div className="weight-actions"><button type="button" onClick={() => void closeGlassDialog(dialog.current)}>Close</button></div>
    </GlassDialog>
  </section>;
}