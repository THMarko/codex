import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ActivityDetail } from '../../packages/intervals/src/detail';
import { workoutRequest } from '../account/api';
import type { TrainingEntry } from '../journal';
import { readTrainingProfile } from '../planningProfile';
import { GlassDialog, GlassTile, closeGlassDialog, openGlassDialog } from '../ui/Glass';
import { analyzeHeartRate } from './heartRate';
import { latestCompletedWorkout, workoutStart, workoutWhen } from './latestWorkout';
import { WorkoutHeartRate, WorkoutRoute, WorkoutTrend, workoutSeconds } from './LatestWorkoutCharts';
import { parseActivity } from './workoutAnalytics';
import { configuredHeartRate } from './profileHeartRate';
import './latestWorkout.css';

const number = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 1 });
const distance = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 2 });
const emptyDetail: ActivityDetail = { streams: [], intervals: [] };
type RequestState = { id: string; detail?: ActivityDetail; error?: string };

function workoutName(workout: TrainingEntry, detail?: ActivityDetail) {
  return detail?.summary?.name || workout.sport;
}

function MetricSummary({ workout, detail, average }: { workout: TrainingEntry; detail?: ActivityDetail; average?: number | null }) {
  const activity = workout.imported;
  if (!activity) return null;
  const { distance_m: metres, moving_s: moving, elapsed_s: elapsed, ascent_m: ascent } = activity;
  const summary = detail?.summary;
  const run = activity.sport === 'RUN_OUTDOOR' || activity.sport === 'RUN_INDOOR';
  const type = summary?.activityType ?? '';
  const cycling = activity.sport === 'BIKE_INDOOR' || /(?:ride|cycling|bike)/i.test(type);
  const swim = activity.sport === 'POOL_SWIM' || /swim/i.test(type);
  const rows: { name: string; value: string }[] = [];
  const add = (name: string, value: number | null | undefined, format: (n: number) => string) => {
    if (value != null && Number.isFinite(value)) rows.push({ name, value: format(value) });
  };
  if (metres != null && metres > 0) add('Distance', metres, n => swim ? number.format(n) + ' m' : distance.format(n / 1000) + ' km');
  if (moving != null && moving > 0) add('Moving time', moving, workoutSeconds);
  else if (elapsed != null && elapsed > 0) add('Elapsed time', elapsed, workoutSeconds);
  if (moving && metres && (run || swim)) {
    add('Avg pace', moving * (run ? 1000 : 100) / metres, n => workoutSeconds(n) + (run ? ' /km' : ' /100m'));
  }
  if (cycling) add('Avg speed', summary?.avgSpeedMps ?? (metres && moving ? metres / moving : null), n => number.format(n * 3.6) + ' km/h');
  add('Avg HR', average, n => Math.round(n) + ' bpm');
  if (!swim && (ascent !== 0 || run || cycling || activity.sport === 'HIKE' || activity.sport === 'WALK')) {
    add('Elevation gain', ascent, n => Math.round(n) + ' m');
  }
  if (run || cycling || swim) add('Cadence', summary?.avgCadence, n => Math.round(n) + (run ? ' spm' : cycling ? ' rpm' : ' strokes/min'));
  if (cycling) add('Avg power', summary?.avgPowerW, n => Math.round(n) + ' W');
  if (swim) {
    add('Pool length', summary?.poolLengthM, n => number.format(n) + ' m');
    add('Lengths', summary?.poolLengths, n => number.format(n));
  }
  if (activity.sport === 'STRENGTH') add('Volume', summary?.liftedKg, n => number.format(n) + ' kg');
  if (!run) add('Energy', summary?.calories, n => Math.round(n) + ' kcal');
  return rows.length > 0 ? <dl className="latest-workout-panel latest-workout-stats">
    {rows.map(({ name, value }) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
  </dl> : null;
}

function WorkoutDetail({ workout, state, reload }: { workout: TrainingEntry; state?: RequestState; reload: () => void }) {
  const activity = workout.imported;
  const detail = state?.detail;
  const sport = activity?.sport ?? workout.sport;
  const parsed = useMemo(() => parseActivity(detail ?? emptyDetail, sport), [detail, sport]);
  const heartRate = useMemo(() => {
    if (!detail) return null;
    let profile;
    try { profile = readTrainingProfile()?.heartRate; }
    catch { /* The provider's configured zones can still be used. */ }
    return analyzeHeartRate(detail, configuredHeartRate(profile, sport, detail.summary?.activityType, detail.heartRateZones));
  }, [detail, sport]);
  const average = activity?.avg_hr_bpm ?? detail?.summary?.avgHrBpm ?? heartRate?.averageBpm;
  const maximum = detail?.summary?.maxHrBpm ?? heartRate?.maxBpm;
  const route = detail?.streams.find(stream => stream.type === 'latlng')?.samples.map(sample => Array.isArray(sample) ? sample : null) ?? [];
  const type = detail?.summary?.activityType ?? '';
  const swim = activity?.sport === 'POOL_SWIM' || /swim/i.test(type);
  const swimPace = swim ? parsed.metrics.speed?.map(value => value != null && value > 0 ? 360 / value : null) : undefined;
  return <>
    <header className="latest-workout-heading">
      <time dateTime={workoutStart(workout) ?? workout.day}>{workoutWhen(workout, detail?.summary?.startLocal)}</time>
      <h2 id="latest-workout-title">{workoutName(workout, detail)}</h2>
      {!workoutStart(workout) && !detail?.summary?.startLocal && <p className="empty">Start time unavailable.</p>}
    </header>
    <WorkoutRoute coordinates={route} />
    {activity && detail && parsed.run && !route.some(point => point !== null) &&
      <section className="latest-workout-panel"><h3>Route</h3><p className="empty">No GPS route recorded.</p></section>}
    <MetricSummary workout={workout} detail={detail} average={average} />
    {activity && !state?.detail && (state?.error
      ? <div className="latest-workout-panel"><p role="status">{state.error}</p><button type="button" onClick={reload}>Retry details</button></div>
      : <p className="empty" role="status">Loading workout details…</p>)}
    {parsed.run || swim ? <WorkoutTrend title="Pace" values={parsed.run ? parsed.metrics.pace : swimPace} distance={parsed.distance}
      time={parsed.time} unit={parsed.run ? '/km' : '/100m'} formatValue={workoutSeconds} lowerIsHigher />
      : <WorkoutTrend title="Speed" values={parsed.metrics.speed} distance={parsed.distance} time={parsed.time} unit="km/h" />}
    <WorkoutTrend title="Elevation" values={parsed.metrics.altitude} distance={parsed.distance} time={parsed.time} unit="m" fill />
    {activity && (detail || state?.error) && <WorkoutHeartRate analysis={heartRate} average={average} maximum={maximum} />}
    {!activity && <p className="empty">No sensor data for this manually logged workout.</p>}
    {workout.note && <section className="latest-workout-panel"><h3>Notes</h3><p className="latest-workout-note">{workout.note}</p></section>}
  </>;
}

export default function LatestWorkout({ entries, today, notice }: { entries: TrainingEntry[]; today: string; notice: string }) {
  const latest = latestCompletedWorkout(entries, today);
  const [selected, setSelected] = useState<TrainingEntry | null>(null);
  const [state, setState] = useState<RequestState>();
  const [attempt, setAttempt] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const origin = useRef<HTMLButtonElement>(null);
  const previousScroll = useRef(0);
  const selection = selected ?? latest;
  const id = selection?.imported?.id;
  const reload = () => { setState(undefined); setAttempt(value => value + 1); };

  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    async function load() {
      if (!id || controller.signal.aborted) return;
      if (!navigator.onLine) {
        setState({ id, error: 'Workout streams are unavailable offline.' });
        return;
      }
      try {
        const result = await workoutRequest<{ activityId?: string; detail: ActivityDetail }>('intervals/detail', { id }, controller.signal);
        if (result.activityId && result.activityId !== id) throw new Error('Unexpected workout');
        if (!controller.signal.aborted) setState({ id, detail: result.detail });
      } catch {
        if (!controller.signal.aborted) setState({ id, error: 'Workout details could not be loaded.' });
      }
    }
    void load();
    window.addEventListener('online', load);
    return () => {
      controller.abort();
      window.removeEventListener('online', load);
    };
  }, [id, attempt]);

  useLayoutEffect(() => {
    if (selected) openGlassDialog(dialog.current, origin.current ?? undefined);
  }, [selected]);

  const tileDetail = state?.id && state.id === latest?.imported?.id ? state.detail : undefined;
  return <>
    {latest ? <GlassTile ref={origin} className="latest-workout-tile" aria-haspopup="dialog" onClick={() => {
      previousScroll.current = window.scrollY;
      setSelected(latest);
    }}>
      <span>Latest workout</span><strong>{workoutName(latest, tileDetail)}</strong>
      <time dateTime={workoutStart(latest) ?? latest.day}>{workoutWhen(latest, tileDetail?.summary?.startLocal)}</time>
      <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m9 5 7 7-7 7" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
    </GlassTile> : <section className="card latest-workout-tile" aria-labelledby="latest-workout-empty">
      <h2 id="latest-workout-empty">Latest workout</h2><p className="empty">{notice || 'No completed workouts yet.'}</p>
    </section>}
    <GlassDialog ref={dialog} className="latest-workout-dialog" expanded aria-labelledby="latest-workout-title"
      onClose={() => {
        setSelected(null);
        window.scrollTo({ top: previousScroll.current, behavior: 'instant' });
      }}>
      {selected && <>
        <button type="button" autoFocus className="latest-workout-back" aria-label="Back to Training"
          onClick={() => void closeGlassDialog(dialog.current)}>
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M20 12H4m6-6-6 6 6 6" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        <WorkoutDetail key={selected.id} workout={selected} state={state?.id === id ? state : undefined} reload={reload} />
      </>}
    </GlassDialog>
  </>;
}
