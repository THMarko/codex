import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ActivityDetail } from '../../packages/intervals/src/detail';
import { workoutRequest } from '../account/api';
import type { TrainingEntry } from '../journal';
import { readTrainingProfile } from '../planningProfile';
import { GlassDialog, GlassTile, closeGlassDialog, openGlassDialog } from '../ui/Glass';
import { analyzeHeartRate } from './heartRate';
import { completedWorkoutHistory, workoutStart, workoutWhen } from './latestWorkout';
import { WorkoutHeartRate, WorkoutElevation, WorkoutRoute, WorkoutTrend, workoutSeconds } from './LatestWorkoutCharts';
import { parseActivity } from './workoutAnalytics';
import { configuredHeartRate } from './profileHeartRate';
import { animateElement, easeOut, spring } from '../ui/motion';
import { useOlderWorkoutHistory } from './olderWorkoutHistory';
import { useWorkoutSwipe, type WorkoutDirection } from './workoutSwipe';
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
  const route = useMemo(() => detail?.streams.find(stream => stream.type === 'latlng')?.samples
    .map(sample => Array.isArray(sample) ? sample : null) ?? [], [detail]);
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
    <MetricSummary workout={workout} detail={detail} average={average} />
    {activity && !state?.detail && (state?.error
      ? <div className="latest-workout-panel"><p role="status">{state.error}</p><button type="button" onClick={reload}>Retry details</button></div>
      : <p className="empty" role="status">Loading workout details…</p>)}
    {parsed.run || swim ? <WorkoutTrend title="Pace" values={parsed.run ? parsed.metrics.pace : swimPace} distance={parsed.distance}
      time={parsed.time} unit={parsed.run ? '/km' : '/100m'} formatValue={workoutSeconds} lowerIsHigher />
      : <WorkoutTrend title="Speed" values={parsed.metrics.speed} distance={parsed.distance} time={parsed.time} unit="km/h" />}
    {detail && <WorkoutElevation detail={detail} />}
    {activity && (detail || state?.error) && <WorkoutHeartRate analysis={heartRate} average={average} maximum={maximum} />}
    {!activity && <p className="empty">No sensor data for this manually logged workout.</p>}
    {workout.note && <section className="latest-workout-panel"><h3>Notes</h3><p className="latest-workout-note">{workout.note}</p></section>}
  </>;
}

export default function LatestWorkout({ entries, today, owner, historyReady, notice, openGym }: {
  entries: TrainingEntry[]; today: string; owner: string | null; historyReady: boolean; notice: string; openGym: (id: string) => void;
}) {
  const archive = useOlderWorkoutHistory(owner, today);
  const workouts = useMemo(() => {
    const records = new Map([...archive.page.entries, ...entries].map(entry => [entry.id, entry]));
    return completedWorkoutHistory([...records.values()], today);
  }, [entries, archive.page.entries, today]);
  const latest = workouts[0];
  const [selected, setSelected] = useState<TrainingEntry | null>(null);
  const [state, setState] = useState<RequestState>();
  const [attempt, setAttempt] = useState(0);
  const [pagingNotice, setPagingNotice] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const origin = useRef<HTMLButtonElement>(null);
  const page = useRef<HTMLElement>(null);
  const previousScroll = useRef(0);
  const paging = useRef<symbol | null>(null);
  const arrival = useRef<WorkoutDirection | null>(null);
  const browserEntry = useRef<string | null>(null);
  const restoringEntry = useRef(false);
  const lastEdgeCommit = useRef(-Infinity);
  const detailCache = useRef(new Map<string, ActivityDetail>());
  const id = (selected ?? latest)?.imported?.id;
  function reload() {
    if (id) detailCache.current.delete(id);
    setState(undefined);
    setAttempt(value => value + 1);
  }

  useEffect(() => {
    if (!owner || !historyReady || (latest && latest.day >= archive.page.throughDay) || archive.page.cursor !== undefined) return;
    if (navigator.onLine) void archive.nextPage().catch(() => {});
  }, [owner, historyReady, latest?.day, archive.page.throughDay, archive.page.cursor, archive.nextPage]);

  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    const cached = detailCache.current.get(id);
    if (cached) return;

    async function load() {
      if (!id || controller.signal.aborted) return;
      if (!navigator.onLine) {
        setState({ id, error: 'Workout streams are unavailable offline.' });
        return;
      }
      try {
        const result = await workoutRequest<{ activityId?: string; detail: ActivityDetail }>('intervals/detail', { id }, controller.signal);
        if (result.activityId && result.activityId !== id) throw new Error('Unexpected workout');
        if (!controller.signal.aborted) {
          const cache = detailCache.current;
          if (cache.size >= 6) {
            const oldest = cache.keys().next().value;
            if (oldest !== undefined) cache.delete(oldest);
          }
          cache.set(id, result.detail);
          setState({ id, detail: result.detail });
        }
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
    if (!selected) return;
    if (!dialog.current?.open) {
      openGlassDialog(dialog.current, origin.current ?? undefined);
      return;
    }
    const direction = arrival.current;
    arrival.current = null;
    if (direction === null) return;
    const scroll = page.current?.closest('.glass-dialog-content');
    if (scroll) scroll.scrollTop = 0;
    animateElement(page.current, [
      { transform: 'translate3d(' + (-direction * 42) + 'px,0,0)', opacity: .45 },
      { transform: 'none', opacity: 1 },
    ], { duration: 230, easing: spring });
  }, [selected]);

  const position = selected ? workouts.findIndex(workout => workout.id === selected.id) : -1;
  const canMove = (direction: WorkoutDirection) => !paging.current && position >= 0
    && (!!workouts[position + direction] || (direction === 1 && archive.hasMore));

  async function move(direction: WorkoutDirection, offset = 0) {
    if (!selected || paging.current || !dialog.current?.open || 'closing' in dialog.current.dataset) return;
    const token = Symbol();
    paging.current = token;
    setPagingNotice('');
    let current = position >= 0 ? workouts : completedWorkoutHistory([...entries, ...archive.page.entries, selected], today);
    const nextWorkout = () => current[current.findIndex(workout => workout.id === selected.id) + direction];
    let next = nextWorkout();
    let archivePage = archive.page;
    let error = '';
    try {
      // Load the missing date range before opening a manual workout that may have imported neighbours.
      if (direction === 1 && archive.hasMore && navigator.onLine) {
        while (archivePage.cursor !== null && (!next || next.day <= archivePage.throughDay)) {
          setPagingNotice('Loading earlier workouts…');
          archivePage = await archive.nextPage();
          if (paging.current !== token || !dialog.current?.open || 'closing' in dialog.current.dataset) return;
          const merged = new Map([...archivePage.entries, ...entries, selected].map(workout => [workout.id, workout]));
          current = completedWorkoutHistory([...merged.values()], today);
          next = nextWorkout();
        }
      }
    } catch {
      error = 'Earlier workouts could not be loaded. Swipe again to retry.';
    } finally {
      if (paging.current === token) {
        if (dialog.current?.open && !('closing' in dialog.current.dataset)) {
          setPagingNotice(error || (next ? '' : direction === -1 ? 'Newest workout' :
            archive.hasMore && !navigator.onLine ? 'Connect to load earlier workouts.' : 'Oldest workout'));
        }
      }
    }
    if (paging.current !== token || !dialog.current?.open || 'closing' in dialog.current.dataset) return;
    if (!next || error) {
      animateElement(page.current, [{ transform: 'translate3d(' + offset + 'px,0,0)' }, { transform: 'none' }], { duration: 170, easing: easeOut });
      paging.current = null;
      return;
    }
    const exit = animateElement(page.current, [
      { transform: 'translate3d(' + offset + 'px,0,0)', opacity: 1 },
      { transform: 'translate3d(' + (direction * Math.max(Math.abs(offset) + 18, 55)) + 'px,0,0)', opacity: 0 },
    ], { duration: 130, easing: easeOut, fill: 'forwards' });
    if (exit) await exit.finished.catch(() => {});
    if (paging.current !== token || !dialog.current?.open || 'closing' in dialog.current.dataset) {
      exit?.cancel();
      return;
    }
    arrival.current = direction;
    setSelected(next);
    paging.current = null;
  }

  useWorkoutSwipe(dialog, page, selected !== null, canMove, (direction, offset) => {
    lastEdgeCommit.current = performance.now();
    void move(direction, offset);
  });

  const browserMove = useRef(move);
  useLayoutEffect(() => { browserMove.current = move; });
  useEffect(() => {
    function handleBrowserBack(event: PopStateEvent) {
      if (!browserEntry.current || !dialog.current?.open || 'closing' in dialog.current.dataset) return;
      // The Training entry created by the opening tap absorbs a native browser-back swipe.
      if (event.state?.forthWorkoutViewer === browserEntry.current) {
        restoringEntry.current = false;
        return;
      }
      event.stopImmediatePropagation();
      window.history.forward();
      if (!restoringEntry.current && performance.now() - lastEdgeCommit.current > 400) void browserMove.current(1);
      restoringEntry.current = true;
    }
    window.addEventListener('popstate', handleBrowserBack, true);
    return () => window.removeEventListener('popstate', handleBrowserBack, true);
  }, []);
  const tileDetail = latest?.imported ? detailCache.current.get(latest.imported.id) : undefined;
  const openState = id ? state?.id === id ? state : { id, detail: detailCache.current.get(id) } : undefined;
  return <>
    {latest ? <GlassTile ref={origin} className="latest-workout-tile" aria-haspopup="dialog" onClick={() => {
      if (latest.gym) {
        openGym(latest.id);
        return;
      }
      previousScroll.current = window.scrollY;
      if (navigator.maxTouchPoints > 0) {
        const key = crypto.randomUUID();
        window.history.pushState({ forthView: 'Training', forthWorkoutViewer: key }, '');
        browserEntry.current = key;
        restoringEntry.current = false;
        lastEdgeCommit.current = -Infinity;
      }
      setSelected(latest);
    }}>
      <span>Latest workout</span><strong>{workoutName(latest, tileDetail)}</strong>
      <time dateTime={workoutStart(latest) ?? latest.day}>{workoutWhen(latest, tileDetail?.summary?.startLocal)}</time>
      <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m9 5 7 7-7 7" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
    </GlassTile> : <section className="card latest-workout-tile" aria-labelledby="latest-workout-empty">
      <h2 id="latest-workout-empty">Latest workout</h2><p className="empty">{notice || 'No completed workouts yet.'}</p>
    </section>}
    <GlassDialog ref={dialog} className="latest-workout-dialog" expanded aria-labelledby="latest-workout-title"
      onKeyDown={event => {
        if (event.defaultPrevented || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
        if (event.target instanceof Element && event.target.closest('input, textarea, select, [role="slider"]')) return;
        event.preventDefault();
        void move(event.key === 'ArrowLeft' ? 1 : -1);
      }}
      onClose={() => {
        const key = browserEntry.current;
        browserEntry.current = null;
        restoringEntry.current = false;
        if (key && window.history.state?.forthWorkoutViewer === key) window.history.back();
        paging.current = null;
        setPagingNotice('');
        setSelected(null);
        window.scrollTo({ top: previousScroll.current, behavior: 'instant' });
      }}>
      {selected && <>
        <div className="latest-workout-controls">
          <button type="button" autoFocus className="latest-workout-back" aria-label="Back to Training"
            onClick={() => void closeGlassDialog(dialog.current)}>
            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M20 12H4m6-6-6 6 6 6" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          <p className="latest-workout-paging" role="status">{pagingNotice ||
            (workouts.length > 1 || archive.hasMore ? 'Swipe from either edge' : '')}</p>
        </div>
        <article className="latest-workout-page" key={selected.id} ref={page}>
          <WorkoutDetail workout={selected} state={openState} reload={reload} />
        </article>
      </>}
    </GlassDialog>
  </>;
}
