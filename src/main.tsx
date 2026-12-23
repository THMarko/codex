import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import WeightTile from './WeightTile';
import TodayDashboard from './ui/TodayDashboard';
import TodayFocus from './ui/TodayFocus';
import WeightHistory from './WeightHistory';
import Navigation, { views, type View } from './Navigation';
import MonthCalendar from './MonthCalendar';
import PersonalEvents, { readPersonalEvents, usePersonalEvents } from './PersonalEvents';
import WorkoutCommitments, { workoutCommitments } from './WorkoutCommitments';
import { addLocalDays, dancePrefix, dateKey, hasScheduledDance, nextWorkout, readDancePlan, sports, weekdays, workoutStatus, type DancePlan, type TrainingEntry } from './journal';
import TrainingGoals from './TrainingGoals';
import EngineReview from './training/EngineReview';
import TrainingProfile from './TrainingProfile';
import TrainingPlan from './TrainingPlan';
import WorkoutLogForm from './training/WorkoutLogForm';
import LatestWorkout from './training/LatestWorkoutTile';
import { enteredWorkoutStart, workoutClock } from './training/latestWorkout';
import TrainingVolume from './training/TrainingVolume';
import { readEntries, readEntry, removeEntry, writeEntry } from './trainingJournal';
import DailyHabits from './DailyHabits';
import Supplements from './Supplements';
import HabitProgress from './HabitProgress';
import DanceSchedule from './DanceSchedule';
import AccountGate from './account/AccountGate';
import type { Session } from './account/api';
import { registerOfflineShell } from './pwa/register';
import { planSportLabels, useActivePlan } from './training/activePlan';
import { useIntervalsHistory } from './training/intervalsHistory';
import { ConnectedPlanSession, ImportedActivityData } from './training/ConnectedWorkout';
import { historyStart, workoutCountdown } from '../packages/intervals/src/historyRange';
import type { ImportedWorkout } from '../apps/backend/src/intervals';
import { userStorage, userStorageChanged } from './sync/storage';
import { useSyncStatus } from './sync/useSyncStatus';
import { AnimatedValue, GlassDialog, GlassTile, closeGlassDialog, openGlassDialog, useRevealOnChange } from './ui/Glass';
import { ActivityBars } from './ui/Charts';
import { animateElement, completionFeedback, reducedMotion, spring } from './ui/motion';
import './style.css';
import './ui/glass.css';

const workoutDate = new Intl.DateTimeFormat('en-GB', { dateStyle: 'full', timeZone: 'UTC' });

const importedSports: Readonly<Record<string, string>> = {
  ...planSportLabels, RUN_INDOOR: 'Run', FOLK_DANCE: 'Folk dance', OTHER: 'Other',
};
const workoutNumber = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 2 });

function ImportedWorkoutDetails({ workout }: { workout: ImportedWorkout }) {
  const metrics = [
    ['Distance', workout.distance_m, 1000, 'km'],
    ['Moving time', workout.moving_s, 60, 'min'],
    ['Elapsed time', workout.elapsed_s, 60, 'min'],
    ['Average heart rate', workout.avg_hr_bpm, 1, 'bpm'],
    ['Elevation gain', workout.ascent_m, 1, 'm'],
  ] as const;
  return <>
    <div><dt>Source</dt><dd>Intervals.icu</dd></div>
    {workout.providerLoad != null && <div><dt>Intervals.icu training load</dt><dd>{workoutNumber.format(workout.providerLoad)}</dd></div>}
    {metrics.map(([label, value, divisor, unit]) => value === null ? null
      : <div key={label}><dt>{label}</dt><dd>{workoutNumber.format(value / divisor)} {unit}</dd></div>)}
  </>;
}

function App({ accountControls, session }: { accountControls: ReactNode; session: Session }) {
  const syncStatus = useSyncStatus();
  const [today, setToday] = useState(() => dateKey(new Date()));
  const [view, setView] = useState<View>('Today');
  const personalEvents = usePersonalEvents(view === 'Calendar' || view === 'Training' || view === 'Today');
  const [calendarDay, setCalendarDay] = useState<string | null>(null);
  const [progressDay, setProgressDay] = useState<string | null>(null);
  const [lifestyleDay, setLifestyleDay] = useState<string | null>(null);
  const [habitHistoryOpen, setHabitHistoryOpen] = useState(false);
  const day = (view === 'Calendar' ? calendarDay : view === 'Progress' ? progressDay
    : view === 'Lifestyle' ? lifestyleDay : null) ?? today;
  const [journalEntries, setEntries] = useState<TrainingEntry[]>([]);
  const activePlan = useActivePlan(session.userId);
  const imported = useIntervalsHistory(session.userId, today);
  const entries = useMemo<TrainingEntry[]>(() => {
    const sessions = activePlan.plan?.sessions ?? [];
    const complete = new Set(imported.workouts.map(workout => workout.id));
    const plannedByActivity = new Map(sessions.flatMap(entry => entry.linkedActivityId && complete.has(entry.linkedActivityId)
      ? [[entry.linkedActivityId, entry.id] as const] : []));
    return [...journalEntries, ...imported.workouts.map(workout => ({
      id: 'intervals/' + workout.id, day: workout.local_date, sport: importedSports[workout.sport] ?? 'Other', imported: workout,
      cloudSessionId: plannedByActivity.get(workout.id),
    })), ...sessions.filter(entry => !entry.linkedActivityId || !complete.has(entry.linkedActivityId)).map(entry => ({
      id: 'cloud-plan/' + entry.id, day: entry.day, sport: planSportLabels[entry.sport], cloudTitle: entry.title,
      planned: entry.status !== 'skipped', skipped: entry.status === 'skipped', cloud: true as const, cloudSessionId: entry.id,
    }))];
  }, [journalEntries, imported.workouts, activePlan.plan]);
  const [sport, setSport] = useState(sports[0]);
  const [message, setMessage] = useState('');
  const [logError, setLogError] = useState('');
  const logDialog = useRef<HTMLDialogElement>(null);
  const openWeight = useRef<((origin: HTMLElement) => void) | null>(null);
  const [dancePlan, setDancePlan] = useState<DancePlan>({ defaults: [], dates: new Map() });
  const [scheduleError, setScheduleError] = useState('');
  const pageIntro = useRef<HTMLElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const calendarDetail = useRef<HTMLElement>(null);
  const dayHeading = useRef<HTMLHeadingElement>(null);
  const moveDialog = useRef<HTMLDialogElement>(null);
  const [moving, setMoving] = useState<TrainingEntry | null>(null);
  const [newDay, setNewDay] = useState('');
  const [moveError, setMoveError] = useState('');
  const scheduleDialog = useRef<HTMLDialogElement>(null);
  const [scheduling, setScheduling] = useState<{ day: string; sport: string } | null>(null);
  const [scheduleWorkoutError, setScheduleWorkoutError] = useState('');
  const editDialog = useRef<HTMLDialogElement>(null);
  const [editing, setEditing] = useState<TrainingEntry | null>(null);
  const [editError, setEditError] = useState('');
  const detailsDialog = useRef<HTMLDialogElement>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const details = entries.find(entry => entry.id === detailsId);
  const linkedPlan = activePlan.plan?.sessions.find(entry => entry.id === details?.cloudSessionId);
  useEffect(() => {
    if (moving) openGlassDialog(moveDialog.current);
  }, [moving]);
  useEffect(() => {
    if (scheduling) openGlassDialog(scheduleDialog.current);
  }, [scheduling]);
  useEffect(() => {
    if (editing) openGlassDialog(editDialog.current);
  }, [editing]);
  useEffect(() => {
    if (detailsId) openGlassDialog(detailsDialog.current);
  }, [detailsId]);
  useEffect(() => {
    let timer: number;
    function syncDate() {
      const now = new Date();
      setToday(dateKey(now));
      const midnight = new Date(now);
      midnight.setHours(24, 0, 0, 0);
      window.clearTimeout(timer);
      timer = window.setTimeout(syncDate, midnight.getTime() - now.getTime());
    }
    syncDate();
    document.addEventListener('visibilitychange', syncDate);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', syncDate);
    };
  }, []);
  function refreshSchedule() {
    try {
      setDancePlan(readDancePlan());
      setScheduleError('');
    } catch { setScheduleError('Could not read your weekly schedule.'); }
  }
  function setDanceDay(nameOrDate: string, enabled: boolean) {
    try {
      const key = dancePrefix + nameOrDate;
      if (weekdays.includes(nameOrDate) && !enabled) userStorage.removeItem(key);
      else userStorage.setItem(key, enabled ? '1' : '0');
      refreshSchedule();
    } catch { setScheduleError('Could not save your weekly schedule.'); }
  }
  function refresh() {
    try { setEntries(readEntries()); }
    catch { setMessage('Your saved training log could not be read.'); }
  }
  useEffect(() => {
    refresh();
    refreshSchedule();
    window.addEventListener(userStorageChanged, refreshSchedule);
    window.addEventListener(userStorageChanged, refresh);
    return () => {
      window.removeEventListener(userStorageChanged, refresh);
      window.removeEventListener(userStorageChanged, refreshSchedule);
    };
  }, []);

  useEffect(() => {
    history.replaceState({ forthView: 'Today' }, '');
    function onBack(event: PopStateEvent) {
      const restored = event.state?.forthView;
      setView(views.includes(restored) ? restored : 'Today');
      setMessage('');
    }
    window.addEventListener('popstate', onBack);
    return () => window.removeEventListener('popstate', onBack);
  }, []);

  useLayoutEffect(() => {
    document.title = view + ' · FORTH';
    window.scrollTo(0, 0);
  }, [view]);
  useRevealOnChange(pageIntro, view, 'page');
  useRevealOnChange(page, view, 'page');
  useRevealOnChange(calendarDetail, view === 'Calendar' ? day : '', 'detail');

  function navigate(next: View) {
    if (next === view) return;
    history.pushState({ forthView: next }, '');
    setView(next);
    setMessage('');
  }

  const selected = new Date(day + 'T12:00:00');
  const monday = addLocalDays(selected, -((selected.getDay() + 6) % 7));
  const week = weekdays.map((_, index) => addLocalDays(monday, index));
  const oldestWorkout = historyStart(today);
  const visibleEntries = view === 'Calendar' ? entries.filter(entry => entry.day >= oldestWorkout) : entries;
  const daily = visibleEntries.filter(entry => entry.day === day);
  const plannedDance = hasScheduledDance(day, today, weekdays[(selected.getDay() + 6) % 7], dancePlan);
  const weekKeys = week.map(dateKey);
  const weekly = entries.filter(entry => weekKeys.includes(entry.day));
  function choose(value: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '0001-01-01') return;
    if (view === 'Calendar') setCalendarDay(value);
    if (view === 'Progress') setProgressDay(value);
    if (view === 'Lifestyle') setLifestyleDay(value);
    setMessage('');
  }
  function showCalendar(value: string) {
    setCalendarDay(value);
    navigate('Calendar');
  }

  function showLifestyle(value: string, history = false) {
    setLifestyleDay(value);
    setHabitHistoryOpen(history);
    navigate('Lifestyle');
  }

  function openDay(value: string) {
    choose(value);
    if (window.matchMedia('(max-width: 920px)').matches) {
      requestAnimationFrame(() => {
        dayHeading.current?.focus({ preventScroll: true });
        dayHeading.current?.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
      });
    }
  }

  function backToCalendar() {
    const selectedButton = document.querySelector<HTMLButtonElement>('.month-calendar button[aria-pressed="true"]');
    selectedButton?.focus({ preventScroll: true });
    selectedButton?.closest('.month-calendar')?.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
  }
  function saveWorkout(date: string, type: string, planned: boolean, startTime = '') {
    const startedAt = planned ? undefined : enteredWorkoutStart(date, startTime);
    writeEntry({ day: date, sport: type, planned, startedAt });
    refresh();
    setMessage(type + (planned ? ' scheduled.' : ' saved.'));
    if (!planned) completionFeedback();
  }

  function logToday(startTime: string) {
    try {
      saveWorkout(today, sport, false, startTime);
      void closeGlassDialog(logDialog.current);
    } catch (error) { setLogError(error instanceof RangeError ? error.message : 'Could not save this workout. Try again.'); }
  }

  function currentCommitments(date: string) {
    return workoutCommitments(date, today, readPersonalEvents(), readDancePlan());
  }

  function confirmCommitments(date: string, displayed: ReturnType<typeof workoutCommitments>) {
    const latest = currentCommitments(date);
    if (latest.every((item, index) => displayed[index]?.id === item.id && displayed[index]?.name === item.name)
      && latest.length === displayed.length) return true;
    personalEvents.refresh();
    refreshSchedule();
    return false;
  }

  function save(startTime: string) {
    const planned = day > today;
    if (planned && view !== 'Calendar') return;
    try {
      if (planned && currentCommitments(day).length) {
        personalEvents.refresh();
        refreshSchedule();
        setScheduleWorkoutError('');
        setScheduling({ day, sport });
        return;
      }
      saveWorkout(day, sport, planned, startTime);
    } catch (error) { setMessage(error instanceof RangeError ? error.message : 'Could not save this workout. Try again.'); }
  }

  function confirmSchedule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!scheduling) return;
    if (scheduling.day <= today) {
      setScheduleWorkoutError('Choose a future date to schedule this workout.');
      return;
    }
    try {
      if (!confirmCommitments(scheduling.day, scheduleCommitments)) {
        setScheduleWorkoutError('The programs for this date changed. Review them before confirming.');
        return;
      }
      saveWorkout(scheduling.day, scheduling.sport, true);
      void closeGlassDialog(scheduleDialog.current);
    } catch { setScheduleWorkoutError('Could not save this workout.'); }
  }
  function remove(entry: TrainingEntry) {
    try {
      removeEntry(entry.id);
      refresh();
      setMessage(entry.sport + ' removed.');
    } catch { setMessage('Could not remove this session.'); }
  }

  function updateWorkout(entry: TrainingEntry, changes: Partial<Omit<TrainingEntry, 'id'>>) {
    const stored = readEntry(entry.id);
    if (!stored || workoutStatus(stored) !== workoutStatus(entry) || stored.day !== entry.day
      || stored.sport !== entry.sport || stored.note !== entry.note || stored.startedAt !== entry.startedAt) {
      refresh();
      return false;
    }
    const { id, ...data } = stored;
    writeEntry({ ...data, ...changes }, id);
    refresh();
    return true;
  }

  function completeWorkout(entry: TrainingEntry, row: Element | null) {
    if (entry.day > today) return;
    try {
      if (!updateWorkout(entry, { planned: false })) {
        setMessage('This workout changed elsewhere. Review the updated list.');
        return;
      }
      setMessage(entry.sport + ' marked as completed.');
      animateElement(row, [{ transform: 'scale(.986)' }, { transform: 'none' }], { duration: 260, easing: spring });
      completionFeedback();
    } catch { setMessage('Could not update this workout.'); }
  }

  function skipWorkout(entry: TrainingEntry) {
    if (!window.confirm('Skip ' + entry.sport + ' on ' + workoutDate.format(Date.parse(entry.day)) + '?')) return;
    try {
      setMessage(updateWorkout(entry, { planned: false, skipped: true, startedAt: undefined })
        ? entry.sport + ' marked as skipped.' : 'This workout changed elsewhere. Review the updated list.');
    } catch { setMessage('Could not update this workout.'); }
  }

  function restoreWorkout(entry: TrainingEntry) {
    if (!window.confirm('Set ' + entry.sport + ' on ' + workoutDate.format(Date.parse(entry.day)) + ' back to scheduled?')) return;
    try {
      setMessage(updateWorkout(entry, { planned: true, skipped: false, startedAt: undefined })
        ? entry.sport + ' set to scheduled.' : 'This workout changed elsewhere. Review the updated list.');
    } catch { setMessage('Could not update this workout.'); }
  }

  function saveWorkoutDetails(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing) return;
    const fields = new FormData(event.currentTarget);
    const sport = String(fields.get('sport') ?? '');
    const note = String(fields.get('note') ?? '').trim();
    if (!sports.includes(sport) || note.length > 500) return;
    try {
      const startInput = fields.get('start');
      const time = editing.startedAt && workoutClock(new Date(editing.startedAt));
      const startedAt = startInput === null || startInput === time ? editing.startedAt : enteredWorkoutStart(editing.day, String(startInput));
      if (!updateWorkout(editing, { sport, note, startedAt })) {
        setEditError('This workout changed elsewhere. Close this window to review the updated list.');
        return;
      }
      void closeGlassDialog(editDialog.current);
      setMessage('Workout updated.');
    } catch (error) { setEditError(error instanceof RangeError ? error.message : 'Could not save these changes.'); }
  }

  function confirmMove(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const target = Date.parse(newDay);
    if (!moving || !/^\d{4}-\d{2}-\d{2}$/.test(newDay) || !Number.isFinite(target)
      || new Date(target).toISOString().slice(0, 10) !== newDay || newDay < today || newDay === moving.day) return;
    try {
      if (!confirmCommitments(newDay, moveCommitments)) {
        setMoveError('The programs for this date changed. Review them before confirming.');
        return;
      }
      if (!updateWorkout(moving, { day: newDay })) {
        setMoveError('This workout changed elsewhere. Close this window to review the updated list.');
        return;
      }
      void closeGlassDialog(moveDialog.current).then(() => dayHeading.current?.focus({ preventScroll: true }));
      setMessage(moving.sport + ' moved to ' + workoutDate.format(target) + '.');
    } catch { setMoveError('Could not move this workout.'); }
  }

  const dayCommitments = day > today ? workoutCommitments(day, today, personalEvents.events, dancePlan) : [];
  const moveCommitments = newDay ? workoutCommitments(newDay, today, personalEvents.events, dancePlan) : [];
  const scheduleCommitments = scheduling ? workoutCommitments(scheduling.day, today, personalEvents.events, dancePlan) : [];
  const isToday = view === 'Today';
  const upcoming = isToday ? nextWorkout(today, entries, dancePlan) : undefined;
  const completed = weekly.filter(entry => workoutStatus(entry) === 'Completed');
  const historyNotice = session.intervalsConfigured && !imported.loaded
    ? syncStatus === 'Offline' ? 'Imported workouts are unavailable offline.'
      : imported.failed ? 'Imported workouts could not be refreshed.' : 'Loading imported workouts…'
    : '';
  const counts = weekKeys.map(key => completed.filter(entry => entry.day === key).length);
  const shortDate = new Intl.DateTimeFormat('en-GB', { month: 'short', day: 'numeric' });

  return <main className="app-shell">
    <header className="masthead">
      <div className="masthead-title">
        <button className="brand" aria-label="FORTH home, go to Today" onClick={() => navigate('Today')}>for<span>th</span></button>
      </div>
      <Navigation active={view} onNavigate={navigate} />
      <div className="masthead-controls">
        {accountControls}
      </div>
    </header>

    <section ref={pageIntro} className="overview" aria-labelledby="greeting">
      <div>
        {isToday && <time className="dateline" dateTime={day}>
          {selected.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
        </time>}
        <h1 id="greeting">{view}</h1>
      </div>
      {view === 'Calendar' && <label className="date-control">
        <span>Go to date</span>
        <input type="date" min="0001-01-01" max="9999-12-31" value={day} onChange={e => choose(e.target.value)} />
      </label>}
      {view === 'Lifestyle' && <nav className="week-strip" aria-label="Days of selected week">{week.map(date => {
        const key = dateKey(date);
        return <button key={key} aria-pressed={key === day} aria-current={key === today ? 'date' : undefined}
          aria-label={date.toLocaleDateString('en-GB', { dateStyle: 'full' })} onClick={() => choose(key)}>
          <small>{date.toLocaleDateString('en-GB', { weekday: 'short' })}</small><b>{date.getDate()}</b>
        </button>;
      })}</nav>}
    </section>

    <div ref={page} className={'dashboard view-' + view.toLowerCase()}>
      {view === 'Calendar' && <MonthCalendar day={day} today={today} entries={visibleEntries} dancePlan={dancePlan} personalEvents={personalEvents.events}
        onChoose={choose} onOpenDay={openDay} />}
      {isToday && <TodayDashboard log={origin => {
        setLogError('');
        openGlassDialog(logDialog.current, origin);
      }} weigh={origin => openWeight.current?.(origin)} panels={{
        focus: <TodayFocus today={today} workout={daily.find(entry => entry.planned && !entry.skipped)}
          dance={plannedDance} completed={daily.find(entry => workoutStatus(entry) === 'Completed')}
          details={setDetailsId} calendar={() => showCalendar(today)} lifestyle={() => showLifestyle(today)} />,
        habits: <DailyHabits key={today} day={today} today={today} view="today" onOpenLifestyle={() => showLifestyle(today)} />,
        activity: <><section className="card activity" aria-labelledby="activity-title">
        <div className="tile-heading">
          <h2 id="activity-title">Weekly activity</h2>
          <span className="date-range">{shortDate.formatRange(week[0], week[6])}</span>
        </div>
        {completed.length > 0 ? <div className="activity-body">
          <div className="activity-total">
            <strong><AnimatedValue value={completed.length} /></strong>
            <span>Completed</span>
          </div>
          <ActivityBars counts={counts} labels={weekdays} />
        </div> : <p className="empty">{historyNotice || 'No workouts logged this week.'}</p>}
        {message && <p className="status" role="status">{message}</p>}
      </section>
      <WeightTile today={today} imported={imported.weights} openRef={openWeight} bodyFat={imported.bodyFat}
        onHistory={() => navigate('Progress')}
        importStatus={historyNotice ? imported.failed ? 'unavailable' : syncStatus === 'Offline' ? 'offline' : 'loading' : 'ready'} />
      <GlassTile className="next-workout" onClick={() => showCalendar(upcoming?.day ?? today)}>
        <strong className="weight-tile-title">Next workout</strong>
        {upcoming ? <time className="next-workout-count" dateTime={upcoming.day}><AnimatedValue value={workoutCountdown(today, upcoming.day)} /></time>
          : <span className="next-workout-count">{activePlan.loading ? 'Checking schedule…'
            : activePlan.error ? 'Schedule unavailable' : 'None scheduled'}</span>}
      </GlassTile></>,
      }} />}
      {view === 'Progress' && <TrainingVolume week={week} day={day} today={today} entries={weekly}
        dancePlan={dancePlan} onChoose={choose} onOpenCalendar={showCalendar} emptyMessage={historyNotice} />}
      {view === 'Progress' && <HabitProgress week={week} day={day} today={today} onChoose={choose}
        onInspect={() => showLifestyle(day, true)} />}
      {view === 'Progress' && <WeightHistory week={week} imported={imported.weights} bodyFat={imported.bodyFat} />}
      {view === 'Training' && <LatestWorkout entries={entries} today={today} notice={historyNotice} />}
      {view === 'Training' && <TrainingPlan onApproved={() => { refresh(); void activePlan.refresh(); }}
        activePlan={activePlan.plan} activePlanError={activePlan.error}
        cloudAuthenticated={session.authenticated} onOpenCalendar={showCalendar} />}
      {view === 'Training' && <TrainingGoals counts={entries.reduce<Record<string, number>>((counts, entry) => {
        if (entry.day >= dateKey(addLocalDays(new Date(today + 'T12:00:00'), -27)) && entry.day <= today
          && workoutStatus(entry) === 'Completed') counts[entry.sport] = (counts[entry.sport] ?? 0) + 1;
        return counts;
      }, {})} />}
      {view === 'Training' && session.authenticated && <EngineReview revision={activePlan.plan?.revisionId} changed={activePlan.refresh} />}
      {view === 'Training' && <TrainingProfile />}
      {view === 'Calendar' && <section ref={calendarDetail} className="card training" id="calendar-day-detail" aria-labelledby="training-title">
        <div className="tile-heading">
          <h2 id="training-title" ref={dayHeading} tabIndex={-1}>
            {selected.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
          </h2>
        </div>
        {plannedDance && <div className="planned"><strong>Folk dance</strong><span>Scheduled</span></div>}
        {daily.length ? <ul className="session-list">{daily.map(entry =>
          <li key={entry.id} data-status={workoutStatus(entry)}><div className="session-copy"><strong>{entry.cloudTitle || entry.sport}</strong>
            <small className="session-state">{entry.cloud && !entry.skipped ? 'Approved plan' : entry.skipped ? 'Skipped' : entry.cloudSessionId ? 'Completed · matched' : workoutStatus(entry)}</small>
            {entry.note && <p className="session-note">{entry.note}</p>}</div>
            <div className="session-actions">
              <button type="button" aria-haspopup="dialog" onClick={() => setDetailsId(entry.id)}>Details</button>
              {!entry.cloud && !entry.imported && <>
              {entry.planned && entry.day <= today && <button type="button"
                onClick={event => completeWorkout(entry, event.currentTarget.closest('li'))}>Mark as done</button>}
              {entry.planned && <button type="button" aria-haspopup="dialog" onClick={() => {
                setNewDay('');
                setMoveError('');
                setMoving(entry);
              }}>Move</button>}
              {entry.planned && <button type="button" onClick={() => skipWorkout(entry)}>Skip</button>}
              {!entry.planned && <button type="button" onClick={() => restoreWorkout(entry)}>Set to scheduled</button>}
              <button type="button" aria-haspopup="dialog" onClick={() => { setEditError(''); setEditing(entry); }}>Edit workout</button>
              <button aria-label={'Remove ' + entry.sport + (entry.planned ? ' from schedule' : '')} onClick={() => remove(entry)}>Remove</button>
              </>}
            </div>
          </li>)}</ul> :
          day < oldestWorkout ? <p className="empty">Workout history covers the past year.</p> :
          day <= today ? <p className="empty">{historyNotice || 'No sessions logged for this day.'}</p> :
          !plannedDance && <p className="empty">No sessions scheduled for this day.</p>}
        {day >= oldestWorkout && <>
          {dayCommitments.length > 0 && <div className="schedule-conflict"><WorkoutCommitments commitments={dayCommitments} /></div>}
          <WorkoutLogForm sport={sport} onSportChange={setSport} onSubmit={save} planned={day > today} />
        </>}
        <p className="status" role="status">{message || activePlan.error || (imported.failed && 'Imported workouts could not be refreshed.')}</p>
        <PersonalEvents day={day} {...personalEvents} onChoose={choose} />
        <DailyHabits key={day} day={day} today={today} view="calendar" onOpenLifestyle={() => showLifestyle(day)} />
        <button type="button" className="back-to-month" onClick={backToCalendar}>Back to Calendar</button>
      </section>}

      {view === 'Lifestyle' && <DailyHabits key={day} day={day} today={today} />}
      {view === 'Lifestyle' && <details className="card lifestyle-history disclosure"
        open={habitHistoryOpen} onToggle={event => setHabitHistoryOpen(event.currentTarget.open)}>
        <summary>Habit history</summary>
        {habitHistoryOpen && <HabitProgress week={week} day={day} today={today} onChoose={choose} />}
      </details>}
      {view === 'Lifestyle' && <Supplements key={'supplements-' + day} day={day} today={today} />}
      {view === 'Calendar' && <DanceSchedule key={day}
        monday={monday} today={today} plan={dancePlan} error={scheduleError} onChange={setDanceDay} />}
    </div>
    <GlassDialog ref={detailsDialog} className="weight-dialog workout-details" expanded={!!details?.imported} aria-labelledby="workout-details-title"
      onClose={() => setDetailsId(null)}>
      <h2 id="workout-details-title">Workout details</h2>
      {details ? <>
        <dl>
          {details.cloudTitle && <div><dt>Workout</dt><dd>{details.cloudTitle}</dd></div>}
          <div><dt>Sport</dt><dd>{details.sport}</dd></div>
          <div><dt>Date</dt><dd><time dateTime={details.day}>{workoutDate.format(Date.parse(details.day))}</time></dd></div>
          <div><dt>Status</dt><dd>{workoutStatus(details)}</dd></div>
          {details.cloud && <div><dt>Source</dt><dd>Approved FORTH plan</dd></div>}
          {details.imported && <ImportedWorkoutDetails workout={details.imported} />}
          {details.note && <div><dt>Note</dt><dd className="session-note">{details.note}</dd></div>}
        </dl>
        {details.imported && <ImportedActivityData key={details.imported.id} activity={details.imported} history={imported.workouts} planned={linkedPlan?.workout} />}
        {linkedPlan && activePlan.plan?.revisionId && <ConnectedPlanSession
          key={activePlan.plan.revisionId + linkedPlan.id} revisionId={activePlan.plan.revisionId}
          session={linkedPlan} today={today} blocked={target => currentCommitments(target).length > 0
            || (linkedPlan.sport === 'RUN_OUTDOOR' && (() => {
              const next = addLocalDays(new Date(target + 'T12:00:00'), 1);
              return hasScheduledDance(dateKey(next), today, weekdays[(next.getDay() + 6) % 7], readDancePlan());
            })())}
          changed={() => { void closeGlassDialog(detailsDialog.current); void activePlan.refresh(); }} />}
      </> : <p className="empty">This workout is no longer available.</p>}
      <div className="weight-actions"><button type="button" onClick={() => void closeGlassDialog(detailsDialog.current)}>Close</button></div>
    </GlassDialog>
    <GlassDialog ref={scheduleDialog} className="weight-dialog move-workout" aria-labelledby="schedule-workout-title" onClose={() => setScheduling(null)}>
      <h2 id="schedule-workout-title">Confirm scheduled workout</h2>
      {scheduling && <form onSubmit={confirmSchedule}>
        <p><strong>{scheduling.sport}</strong><br />{workoutDate.format(Date.parse(scheduling.day))}</p>
        <WorkoutCommitments commitments={scheduleCommitments} />
        {scheduleWorkoutError && <p role="alert">{scheduleWorkoutError}</p>}
        <div className="weight-actions">
          <button type="button" autoFocus onClick={() => void closeGlassDialog(scheduleDialog.current)}>Cancel</button>
          <button type="submit" className="primary">{scheduleCommitments.length ? 'Schedule anyway' : 'Confirm schedule'}</button>
        </div>
      </form>}
    </GlassDialog>
    <GlassDialog ref={moveDialog} className="weight-dialog move-workout" aria-labelledby="move-workout-title" onClose={() => setMoving(null)}>
      <h2 id="move-workout-title">Move workout</h2>
      {moving && <form onSubmit={confirmMove}>
        <p><strong>{moving.sport}</strong><br />Currently scheduled for {workoutDate.format(Date.parse(moving.day))}</p>
        <label>New workout date
          <input type="date" autoFocus required min={today} max="9999-12-31" value={newDay}
            onChange={event => { setNewDay(event.target.value); setMoveError(''); }} />
        </label>
        <div aria-live="polite"><WorkoutCommitments commitments={moveCommitments} /></div>
        {moveError && <p role="alert">{moveError}</p>}
        <div className="weight-actions">
          <button type="button" onClick={() => void closeGlassDialog(moveDialog.current)}>Cancel</button>
          <button type="submit" className="primary" disabled={!newDay || newDay === moving.day}>
            {moveCommitments.length ? 'Move anyway' : 'Confirm move'}
          </button>
        </div>
      </form>}
    </GlassDialog>
    <GlassDialog ref={editDialog} className="weight-dialog move-workout" aria-labelledby="edit-workout-title" onClose={() => setEditing(null)}>
      <h2 id="edit-workout-title">Edit workout</h2>
      {editing && <form key={editing.id} onSubmit={saveWorkoutDetails}>
        <label>Sport type<select name="sport" defaultValue={editing.sport} autoFocus>
          {sports.map(name => <option key={name}>{name}</option>)}
        </select></label>
        {!editing.planned && !editing.skipped && <label>Start time (optional)<input type="time" step={60} name="start"
          defaultValue={editing.startedAt ? workoutClock(new Date(editing.startedAt)) : undefined} /></label>}
        <label>Workout note<textarea name="note" rows={4} maxLength={500} defaultValue={editing.note} /></label>
        {editError && <p role="alert">{editError}</p>}
        <div className="weight-actions">
          <button type="button" onClick={() => void closeGlassDialog(editDialog.current)}>Cancel</button>
          <button type="submit" className="primary">Save changes</button>
        </div>
      </form>}
    </GlassDialog>
    <GlassDialog ref={logDialog} className="weight-dialog" aria-labelledby="log-workout-title">
      <h2 id="log-workout-title">Log workout</h2>
      <WorkoutLogForm sport={sport} onSportChange={setSport} onSubmit={logToday}
        onCancel={() => void closeGlassDialog(logDialog.current)} />
      {logError && <p role="alert">{logError}</p>}
    </GlassDialog>
    {(view === 'Calendar' || syncStatus === 'Sync failed') && <footer role="status">{syncStatus}</footer>}
  </main>;
}

createRoot(document.getElementById('root')!).render(
  <AccountGate>{(accountControls, session) => <App accountControls={accountControls} session={session} />}</AccountGate>,
);
registerOfflineShell();
