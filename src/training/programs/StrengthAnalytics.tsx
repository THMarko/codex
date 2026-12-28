import { useMemo, useState, type CSSProperties } from 'react';
import { combinedStrengthTotals, compareStrengthExercise, groupStrengthWorkouts, strengthMetrics, strengthMuscleDistribution,
  strengthPeriods, type ExercisePoint, type StrengthMetric, type StrengthTotals } from '../../../packages/engine-core/src/strengthAnalytics';
import { gymRecordedSetTypes, gymSetMetric } from '../../../packages/user-sync/src/gymSet';
import { muscleGroup } from '../exercises/catalog';
import { useExerciseCatalog } from '../exercises/useExerciseCatalog';
import { useStrengthWorkspace } from '../exercises/strengthWorkspace';
import type { useGymWorkout } from './GymWorkout';
import { useGymHistoryRange, useStrengthProjections } from './useStrengthAnalytics';
import './strength-analytics.css';

const metricLabel: Record<StrengthMetric, string> = {
  kgReps: 'Barbell volume (kg × reps)', bodyweightReps: 'Bodyweight reps', addedWeightReps: 'Added-weight reps',
  weightedReps: 'Weighted reps', assistedReps: 'Assisted reps', otherReps: 'Other reps', seconds: 'Duration (sec)', meters: 'Distance (m)',
};
const displayNumber = (value: number) => value.toLocaleString(undefined, { maximumFractionDigits: 1 });
const labelDate = (date: string) => new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', timeZone: 'UTC' })
  .format(new Date(date + 'T12:00:00Z'));

function MetricValues({ totals }: { totals: StrengthTotals }) {
  return <dl className="analytics-values">
    <div><dt>Sets</dt><dd>{totals.sets}</dd></div>
    {strengthMetrics.map(metric => {
      const value = totals.metrics[metric];
      return value === undefined ? null : <div key={metric}><dt>{metricLabel[metric]}</dt><dd>{displayNumber(value)}</dd></div>;
    })}
  </dl>;
}

function PeriodBars({ rows, kind }: { rows: ReturnType<typeof groupStrengthWorkouts>; kind: 'week' | 'month' }) {
  const choices = strengthMetrics.filter(metric => rows.some(row => row.totals.metrics[metric] !== undefined));
  const [metric, setMetric] = useState<StrengthMetric | 'sets'>('sets');
  const selected = metric === 'sets' || choices.includes(metric) ? metric : 'sets';
  const points = rows.map(row => ({ label: row.label,
    value: selected === 'sets' ? row.totals.sets : row.totals.metrics[selected] }));
  const maximum = Math.max(1, ...points.map(item => item.value ?? 0));
  return <section aria-label="Volume and sets by period">
    <label>Chart metric
      <select value={selected} onChange={event => setMetric(event.currentTarget.value as StrengthMetric | 'sets')}>
        <option value="sets">Sets</option>{choices.map(item => <option key={item} value={item}>{metricLabel[item]}</option>)}
      </select>
    </label>
    <ul className="strength-period-bars">
      {points.map(({ label, value }) => <li key={label}>
        <span>{kind === 'month' ? label : 'Week of ' + labelDate(label)}</span>
        <div className="strength-track" aria-hidden="true"><span style={{ width: `${100 * (value ?? 0) / maximum}%` }} /></div>
        <strong>{value === undefined ? '—' : displayNumber(value)}</strong>
      </li>)}
    </ul>
  </section>;
}

function ExerciseChart({ points, inspect }: { points: readonly ExercisePoint[]; inspect: (id: string) => void }) {
  const sample = points[0];
  const weighted = sample.method === 'barbell';
  const bodyweight = sample.method === 'bodyweight';
  const activity = sample.measurement === 'Duration' ? 'seconds' : sample.measurement === 'Distance' ? 'meters'
    : sample.measurement === 'Assistance + reps' ? 'assistedReps' : sample.measurement === 'Weight + reps' ? 'weightedReps'
    : sample.equipment === 'Bodyweight' ? 'addedWeightReps' : 'otherReps';
  const series = points.flatMap(point => {
    const actual = weighted ? point.best?.loadKg : bodyweight ? point.best?.value : point.totals.metrics[activity];
    return actual === undefined ? [] : [{ point, actual }];
  }).slice(-16);
  if (!series.length) return null;
  const unit = weighted ? 'kg' : gymSetMetric(sample.measurement).unit;
  const maximum = Math.max(1, ...series.map(({ point, actual }) => Math.max(actual, point.peakEstimate?.estimate ?? 0)));
  return <figure className="exercise-performance">
    <figcaption>{weighted ? 'Best working load and estimated 1RM (kg)' : bodyweight ? 'Best working set (reps)' : metricLabel[activity] + ' per workout'}</figcaption>
    <div className="strength-series-scroll"><ol className="strength-series">
      {series.map(({ point, actual }) => {
        const estimate = point.peakEstimate?.estimate;
        const tooltip = `${point.date}, logged ${displayNumber(actual)} ${unit}${estimate === undefined ? '' : ', estimated 1RM ' + displayNumber(estimate) + ' kg'}`;
        return <li key={point.workoutId}>
          <button className="strength-series-point" type="button" title={tooltip} aria-label={tooltip} onClick={() => inspect(point.workoutId)}>
            <span className="strength-series-height" aria-hidden="true">
              <span className="strength-column" style={{ '--strength-scale': actual / maximum } as CSSProperties} />
              {estimate !== undefined && <span className="strength-column estimated" style={{ '--strength-scale': estimate / maximum } as CSSProperties} />}
            </span>
            <small aria-hidden="true">{labelDate(point.date)}</small>
          </button>
        </li>;
      })}
    </ol></div>
    {weighted && <p className="strength-legend"><span>Logged working load</span><span>Estimated 1RM</span></p>}
  </figure>;
}

function ExerciseDetails({ points, inspect, pending }: {
  points: readonly ExercisePoint[]; inspect: (id: string) => void; pending: Record<string, 'pending' | 'review'>;
}) {
  const [rows, setRows] = useState(12);
  const { records, trend, qualifiedDays } = compareStrengthExercise(points);
  const latestSet = [...points].reverse().find(point => point.peakEstimate);
  const latestEstimate = latestSet?.peakEstimate;
  const sample = points[0];
  const repsUnit = gymSetMetric(sample.measurement).unit;
  const period = [...points].reverse();
  const formatSet = (point: ExercisePoint) => point.best
    ? `${point.best.loadKg === undefined ? '' : displayNumber(point.best.loadKg) + ' kg × '}${point.best.value} ${repsUnit}` : '—';
  return <section className="strength-exercise-history" aria-label="Exercise history">
    <dl className="analytics-values">
      <div><dt>Trend</dt><dd>{trend}</dd></div>
      <div><dt>Estimated 1RM</dt><dd>{latestEstimate?.estimate === undefined ? 'Not available' : displayNumber(latestEstimate.estimate) + ' kg'}</dd></div>
      {qualifiedDays > 0 && <div><dt>Comparable dates</dt><dd>{qualifiedDays}</dd></div>}
    </dl>
    {latestEstimate?.estimate !== undefined && <p className="strength-help">
      {qualifiedDays >= 3 ? 'Repeated observations' : 'Limited evidence'} · Estimated from {latestEstimate.loadKg} kg × {latestEstimate.value} reps on {latestSet?.date}. Epley uses kg × (1 + reps ÷ 30) for 2–10 reps and logged kg for one rep.
    </p>}
    {sample.method === 'reported' && <p className="strength-help">Sets stay visible here. This setup has no verified basis for load records or estimated 1RM.</p>}
    <ExerciseChart points={points} inspect={inspect} />
    <div className="strength-table-wrap">
      <table className="strength-table">
        <caption>Logged sets by workout</caption>
        <thead><tr><th scope="col">Workout</th><th scope="col">Sets</th><th scope="col">Logged work</th><th scope="col">Best working set</th><th scope="col">Est. 1RM</th></tr></thead>
        <tbody>{period.slice(0, rows).map(point => {
          const value = point.peakEstimate?.estimate;
          const work = Object.entries(point.totals.metrics).filter(([metric]) => metric !== 'kgReps')
            .map(([metric, number]) => displayNumber(number) + ' ' + (metricLabel[metric as StrengthMetric]?.toLowerCase() ?? metric));
          return <tr key={point.workoutId}>
            <th scope="row"><button className="strength-date-link" type="button" onClick={() => inspect(point.workoutId)}
              aria-label={`Open workout on ${point.date}`}>{point.date}</button>
              {pending[point.workoutId] && <small>{pending[point.workoutId] === 'review' ? 'Needs sync review' : 'Saved on device'}</small>}</th>
            <td data-label="Sets">{point.totals.sets}</td>
            <td data-label="Logged work">{work.join(' · ') || '—'}
              {point.method === 'reported' && point.recordedLoad !== undefined &&
                <small>{displayNumber(point.recordedLoad)} kg{point.measurement === 'Assistance + reps' ? ' assistance' : ' recorded'}</small>}
              {point.totals.metrics.kgReps !== undefined && <small>{displayNumber(point.totals.metrics.kgReps)} kg × reps</small>}</td>
            <td data-label="Best working set">{formatSet(point)}</td><td data-label="Estimated 1RM">{value === undefined ? '—' : displayNumber(value) + ' kg'}</td>
          </tr>;
        })}</tbody>
      </table>
    </div>
    {rows < points.length && <button className="goal-add" type="button" onClick={() => setRows(value => value + 12)}>Show older workouts</button>}
    {records.length > 0 && <details className="strength-report">
      <summary>Record history in this period</summary>
      <ul className="session-list">{records.map((record, index) => <li key={record.workoutId + '/' + record.kind}>
        <div className="session-copy"><strong>{record.kind} · {displayNumber(record.value)} {record.kind === 'Reps' ? 'reps' : 'kg'}</strong>
          <small>{record.date}{record.set.loadKg === undefined ? '' : ' · ' + record.set.loadKg + ' kg × ' + record.set.value}</small></div>
        <button type="button" className="goal-add" onClick={() => inspect(record.workoutId)}
          aria-label={`Open record ${index + 1} from ${record.date}`}>Details</button>
      </li>)}</ul>
    </details>}
  </section>;
}

export default function StrengthAnalytics({ owner, online, today, workout, inspect }: {
  owner: string | null; online: boolean; today: string; workout: ReturnType<typeof useGymWorkout>; inspect: (id: string) => void;
}) {
  const [months, setMonths] = useState<1 | 3 | 6>(3);
  const [interval, setInterval] = useState<'week' | 'month'>('week');
  const [exercise, setExercise] = useState('');
  const [compare, setCompare] = useState(false);
  const [musclesOpen, setMusclesOpen] = useState(false);
  const range = strengthPeriods(today, months);
  const history = useGymHistoryRange(owner, online, range.previous, range.through);
  const projects = useStrengthProjections(workout.history, range.previous, range.through);
  const { catalog } = useExerciseCatalog(musclesOpen);
  const workspace = useStrengthWorkspace();
  const model = useMemo(() => {
    const current = projects.filter(item => item.date >= range.from);
    const previous = projects.filter(item => item.date < range.from);
    const profiles = new Map<string, ExercisePoint[]>();
    for (const row of current) for (const point of row.exercises) {
      const group = profiles.get(point.id) ?? [];
      group.push(point);
      profiles.set(point.id, group);
    }
    return { current, previous, totals: combinedStrengthTotals(current.map(row => row.totals)),
      choices: [...profiles.values()].sort((a, b) => a[0].name.localeCompare(b[0].name)) };
  }, [projects, range.from]);
  const selected = model.choices.find(items => items[0].id === exercise) ?? model.choices[0];
  const previousExercise = compare && selected ? model.previous.flatMap(project =>
    project.exercises.filter(point => point.id === selected[0].id)) : [];
  const previousEstimate = previousExercise.length ? Math.max(0, ...previousExercise.map(point => point.peakEstimate?.estimate ?? 0)) : 0;
  const currentEstimate = compare && selected ? Math.max(0, ...selected.map(point => point.peakEstimate?.estimate ?? 0)) : 0;
  const provisional = model.current.some(project => workout.pendingByWorkout[project.id]);
  const periodRows = useMemo(() => groupStrengthWorkouts(model.current, interval), [model.current, interval]);
  const muscles = useMemo(() => musclesOpen && catalog ? strengthMuscleDistribution(model.current, new Map(
    [...catalog.exercises, ...workspace.exercises].map(item => [item.id,
      { primary: item.primaryMuscles.map(muscleGroup), secondary: item.secondaryMuscles.map(muscleGroup) }],
    ),
  )) : [], [musclesOpen, catalog, workspace.exercises, model.current]);
  return <section className="card strength-analytics" aria-labelledby="strength-analytics-title">
    <h2 id="strength-analytics-title">Strength analytics</h2>
    <div className="strength-analytics-filters">
      <label>Strength period<select value={months} onChange={event => setMonths(Number(event.currentTarget.value) as 1 | 3 | 6)}>
        <option value={1}>1 month</option><option value={3}>3 months</option><option value={6}>6 months</option>
      </select></label>
      <label>Group totals by<select value={interval} onChange={event => setInterval(event.currentTarget.value as 'week' | 'month')}>
        <option value="week">Week</option><option value="month">Month</option>
      </select></label>
    </div>
    <p className="strength-help">{range.from} – {range.through}</p>
    {history.status === 'loading' && <p role="status">Checking your saved workout history…</p>}
    {history.status === 'local' && <p className="strength-help">Showing workout history saved on this device.</p>}
    {(history.status === 'error' || history.status === 'limited') && <p role="status">Showing available records. Some workout history may be missing.{' '}
      {history.status === 'error' && <button type="button" className="goal-add" onClick={history.retry}>Retry history</button>}</p>}
    {!model.current.length && history.status !== 'loading' && <p>No logged gym workouts in this period.</p>}
    {model.current.length > 0 && <>
      {provisional && <p className="strength-help">Totals include workouts saved on this device that are awaiting sync or review.</p>}
      <MetricValues totals={model.totals} />
      <PeriodBars rows={periodRows} kind={interval} />
      <details className="strength-report">
        <summary>Set types and volume</summary>
        <ul className="strength-metric-lines">{gymRecordedSetTypes.map(type => {
          const volume = model.totals.barbellVolumeByType[type];
          return model.totals.types[type] ? <li key={type}>{type}<strong>{model.totals.types[type]} sets
            {volume === undefined ? '' : ' · ' + displayNumber(volume) + ' kg × reps'}</strong></li> : null;
        })}</ul>
        <p className="strength-help">{model.totals.parts} additional recorded parts. Drop and rest-pause parts add work to their parent set. Each superset exercise has its own set count.</p>
      </details>
      <label className="gym-exercise-complete"><input type="checkbox" checked={compare} onChange={event => setCompare(event.currentTarget.checked)} />Compare previous period</label>
      {compare && (model.previous.length ? <section aria-label="Previous period comparison">
        <h3>Previous period</h3><p>{model.previous.length} workouts · Since {range.previous}</p>
        <MetricValues totals={combinedStrengthTotals(model.previous.map(item => item.totals))} />
      </section> : <p>No available records in the previous period.</p>)}
      <details className="strength-report" onToggle={event => setMusclesOpen(event.currentTarget.open)}>
        <summary>Muscle group distribution</summary>
        {musclesOpen && (!catalog ? <p>Muscle definitions are unavailable until the exercise library loads.</p> : <>
          <p className="strength-help">Working and special sets are split evenly across listed primary muscles. Secondary involvement is shown separately. Volume uses logged barbell load.</p>
          <ul className="strength-muscles">{muscles.map(item => <li key={item.name}><strong>{item.name}</strong>
            <span>{displayNumber(item.primarySets)} primary / {displayNumber(item.secondarySets)} secondary sets</span>
            {(item.primaryVolume > 0 || item.secondaryVolume > 0) &&
              <small>{displayNumber(item.primaryVolume)} primary / {displayNumber(item.secondaryVolume)} secondary kg × reps</small>}</li>)}</ul>
        </>)}
      </details>
      {selected && <>
        <label>Exercise and setup<select value={selected[0].id} onChange={event => setExercise(event.currentTarget.value)}>
          {model.choices.map(([item]) => <option key={item.id} value={item.id}>{item.name} · {item.gym ?? item.equipment}
            {' · '}{item.method === 'bodyweight' ? 'Bodyweight only' : item.measurement === 'Reps' && item.equipment === 'Bodyweight' ? 'Added weight' : item.measurement}
          </option>)}
        </select></label>
        {compare && previousExercise.length > 0 && <p className="strength-help">
          Same setup · {previousExercise.length} previous workouts / {selected.length} current workouts.
          {previousEstimate > 0 && currentEstimate > 0 &&
            ` Best estimated 1RM was ${displayNumber(previousEstimate)} kg in the previous period and ${displayNumber(currentEstimate)} kg in this period.`}
        </p>}
        <ExerciseDetails key={selected[0].id} points={selected} inspect={inspect} pending={workout.pendingByWorkout} />
      </>}
    </>}
  </section>;
}
