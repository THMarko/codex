import { lazy, Suspense, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import WeightTile from './WeightTile';
import TodayDashboard from './ui/TodayDashboard';
import TodayHealth from './ui/TodayHealth';
import WeightHistory from './WeightHistory';
import Navigation from './Navigation';
import { primaryViews, type PrimaryView, type View } from './navigation/routes';
import { useForthNavigation } from './navigation/useForthNavigation';
import { useCompactLayout } from './navigation/useDeviceMode';
import type { ProgramDraft } from '../packages/user-sync/src/strengthProgram';
import { readStrengthWorkspace } from './training/exercises/strengthWorkspace';
import Settings from './Settings';
import { NotificationCenter } from './notifications/Notifications';
import { useNotifications } from './notifications/useNotifications';
import MonthCalendar from './MonthCalendar';
import PersonalEvents, { readPersonalEvents, usePersonalEvents } from './PersonalEvents';
import WorkoutCommitments, { workoutCommitments } from './WorkoutCommitments';
import { addLocalDays, dancePrefix, dateKey, dateKeyInTimeZone, hasScheduledDance, readDancePlan, sports, weekdays, workoutStatus, type DancePlan, type TrainingEntry } from './journal';
import TrainingGoals from './TrainingGoals';
import EngineReview from './training/EngineReview';
import TrainingProfile from './TrainingProfile';
import TrainingPlan from './TrainingPlan';
import WorkoutLogForm from './training/WorkoutLogForm';
import LatestWorkout from './training/LatestWorkoutTile';
import { enteredWorkoutStart, importedWorkoutEntry, workoutClock } from './training/latestWorkout';
import { calendarWorkoutStatus, completionPercent, measuredCompletion } from './training/calendarWorkout';
import TrainingVolume from './training/TrainingVolume';
import ExerciseLibrary from './training/exercises/ExerciseLibrary';
import StrengthPrograms from './training/programs/StrengthPrograms';
import { GymStart } from './training/programs/GymStart';
import { GymTemplateManager } from './training/programs/GymTemplateManager';
import { ShareGymWorkout } from './training/programs/GymWorkoutSharing';
import { GymWorkoutHistory } from './training/programs/GymWorkoutHistory';
import { GymPairReview } from './training/programs/GymPairReview';
import { StrengthTrendReviews } from './training/programs/StrengthTrendReviews';
import { GymWorkoutView, gymFinishMessage, useGymWorkout } from './training/programs/GymWorkout';
import { readEntries, readEntry, removeEntry, writeEntry } from './trainingJournal';
import DailyHabits from './DailyHabits';
import Supplements from './Supplements';
import HabitProgress from './HabitProgress';
import DanceSchedule from './DanceSchedule';
import AccountGate, { ProfileIcon, type AccountArea } from './account/AccountGate';
import type { Session } from './account/api';
import { FirstRun } from './account/TrainingPreferences';
import { registerOfflineShell } from './pwa/register';
import { planSportLabels, useActivePlan } from './training/activePlan';
import { useIntervalsHistory } from './training/intervalsHistory';
import { ConnectedPlanSession, ImportedActivityData } from './training/ConnectedWorkout';
import { historyStart } from '../packages/intervals/src/historyRange';
import type { ImportedWorkout } from '../apps/backend/src/intervals';
import { userStorage, userStorageChanged } from './sync/storage';
import { useSyncStatus } from './sync/useSyncStatus';
import { AnimatedValue, GlassDialog, closeGlassDialog, openGlassDialog, useRevealOnChange } from './ui/Glass';
import { ActivityBars } from './ui/Charts';
import { animateElement, completionFeedback, reducedMotion, spring } from './ui/motion';
import './style.css';
import './ui/glass.css';
import './ui/workspace.css';

const workoutDate = new Intl.DateTimeFormat('en-GB', { dateStyle: 'full', timeZone: 'UTC' });
const StrengthAnalytics = lazy(() => import('./training/programs/StrengthAnalytics'));
const Together = lazy(() => import('./Together'));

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

function App({ account, session }: { account: AccountArea; session: Session }) {
  const syncStatus = useSyncStatus();
  const [today, setToday] = useState(() => dateKeyInTimeZone(new Date(), session.timeZone));
  const routes = useForthNavigation(session.userId ?? 'local');
  const compact = useCompactLayout();
  const view = routes.destination.view;
  const notifications = useNotifications(session.userId, account.online && view !== 'Gym');
  const gymWorkout = useGymWorkout(session.userId, session.timeZone);
  const canStartFreestyle = compact && gymWorkout.ready && gymWorkout.active.length === 0;
  const completedGymSets = gymWorkout.lastFinished?.draft.gymSets?.length ?? 0;
  const [settingsQuery, setSettingsQuery] = useState('');
  const [offeredTemplate, setOfferedTemplate] = useState<ProgramDraft>();
  const primary = primaryViews.includes(view as PrimaryView);
  const personalEvents = usePersonalEvents(view === 'Calendar' || view === 'Training' || view === 'Today');
  const day = routes.destination.day ?? today;
  const [journalEntries, setEntries] = useState<TrainingEntry[]>([]);
  const activePlan = useActivePlan(session.userId);
  const imported = useIntervalsHistory(session.userId, today);
  const gymEntries = useMemo<TrainingEntry[]>(() => gymWorkout.history.map(({ draft }) => ({
    id: 'gym/' + draft.id, day: dateKeyInTimeZone(new Date(draft.startedAt), draft.timeZone),
    sport: 'Strength training', cloudTitle: draft.title, startedAt: draft.startedAt,
    gym: { setCount: draft.gymSets?.length ?? 0, synced: !!draft.gymFinish },
  })), [gymWorkout.history]);
  const entries = useMemo<TrainingEntry[]>(() => {
    const sessions = activePlan.plan?.sessions ?? [];
    const complete = new Set(imported.workouts.map(workout => workout.id));
    const plannedByActivity = new Map(sessions.flatMap(entry => entry.linkedActivityId
      ? [[entry.linkedActivityId, entry] as const] : []));
    const paired = new Set(imported.workouts.flatMap(workout => workout.pairedGymSessionId ? ['gym/' + workout.pairedGymSessionId] : []));
    const linkedGym = gymEntries.filter(entry => paired.has(entry.id));
    const linkedIds = new Set(linkedGym.map(entry => entry.id));
    return [...journalEntries, ...linkedGym, ...imported.workouts.filter(workout =>
      !workout.pairedGymSessionId || !linkedIds.has('gym/' + workout.pairedGymSessionId)).map(workout => {
      const matched = plannedByActivity.get(workout.id);
      return { ...importedWorkoutEntry(workout), cloudSessionId: matched?.id,
        completionRatio: measuredCompletion(matched?.workout, workout) };
    }), ...sessions.filter(entry => !entry.linkedActivityId || !complete.has(entry.linkedActivityId)).map(entry => ({
      id: 'cloud-plan/' + entry.id, day: entry.day, sport: planSportLabels[entry.sport], cloudTitle: entry.title,
      planned: entry.status !== 'skipped', skipped: entry.status === 'skipped', cloud: true as const, cloudSessionId: entry.id,
    }))];
  }, [journalEntries, imported.workouts, activePlan.plan, gymEntries]);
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
  const gymDetails = detailsId?.startsWith('gym/') ? gymWorkout.history.find(item => 'gym/' + item.draft.id === detailsId) : undefined;
  const pairedImport = gymDetails && imported.workouts.find(item => item.pairedGymSessionId === gymDetails.draft.id);
  const details = entries.find(entry => entry.id === detailsId) ?? gymEntries.find(entry => entry.id === detailsId);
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
      setToday(dateKeyInTimeZone(now, session.timeZone));
      const midnight = new Date(now);
      midnight.setHours(24, 0, 0, 0);
      window.clearTimeout(timer);
      timer = window.setTimeout(syncDate, session.timeZone ? 60_000 - (now.getTime() % 60_000) : midnight.getTime() - now.getTime());
    }
    syncDate();
    document.addEventListener('visibilitychange', syncDate);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', syncDate);
    };
  }, [session.timeZone]);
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
    setMessage('');
  }, [view]);
  useEffect(() => {
    if (view === 'Settings') account.refreshIntegrations();
  }, [view, account.refreshIntegrations]);
  useEffect(() => {
    if (compact) {
      void closeGlassDialog(scheduleDialog.current);
      void closeGlassDialog(moveDialog.current);
      if (editing?.planned) void closeGlassDialog(editDialog.current);
    }
  }, [compact, editing?.planned]);
  useRevealOnChange(pageIntro, view, 'page');
  useRevealOnChange(page, view, 'page');
  useRevealOnChange(calendarDetail, view === 'Calendar' ? day : '', 'detail');

  function navigate(next: View) {
    routes.navigate({ view: next });
  }

  const selected = new Date(day + 'T12:00:00');
  const monday = addLocalDays(selected, -((selected.getDay() + 6) % 7));
  const week = weekdays.map((_, index) => addLocalDays(monday, index));
  const oldestWorkout = historyStart(today);
  const visibleEntries = view === 'Calendar' ? [...new Map([...entries, ...gymEntries].map(entry => [entry.id, entry])).values()].filter(entry => entry.day >= oldestWorkout) : entries;
  const daily = visibleEntries.filter(entry => entry.day === day);
  const plannedDance = hasScheduledDance(day, today, weekdays[(selected.getDay() + 6) % 7], dancePlan);
  const weekKeys = week.map(dateKey);
  const weekly = entries.filter(entry => weekKeys.includes(entry.day));
  function choose(value: string) {
    routes.selectDate(value);
    setMessage('');
  }
  function showCalendar(value: string) {
    routes.navigate({ view: 'Calendar', day: value });
  }

  function openDay(value: string) {
    choose(value);
    if (compact || window.matchMedia('(max-width: 920px)').matches) {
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
    if (view !== 'Calendar' || compact) return;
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
    if (!scheduling || compact) return;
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
    if (!editing || (compact && editing.planned)) return;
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
    if (compact || !moving || !/^\d{4}-\d{2}-\d{2}$/.test(newDay) || !Number.isFinite(target)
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
  const upcoming = isToday ? entries.filter(entry => entry.planned && !entry.skipped && entry.day >= today && entry.sport !== 'Folk dance')
    .sort((a, b) => a.day.localeCompare(b.day))[0] : undefined;
  const completed = weekly.filter(entry => workoutStatus(entry) === 'Completed');
  const historyNotice = session.intervalsConfigured && !imported.loaded
    ? syncStatus === 'Offline' ? 'Imported workouts are unavailable offline.'
      : imported.failed ? 'Imported workouts could not be refreshed.' : 'Loading imported workouts…'
    : '';
  const counts = weekKeys.map(key => completed.filter(entry => entry.day === key).length);
  const shortDate = new Intl.DateTimeFormat('en-GB', { month: 'short', day: 'numeric' });

  const activeReadings = daily.flatMap(entry => entry.imported?.moving_s == null ? [] : [entry.imported.moving_s]);
  const fullDate = new Intl.DateTimeFormat('en-GB', { dateStyle: 'full' });
  if (view === 'Gym') return <GymWorkoutView workout={gymWorkout} owner={session.userId} syncStatus={account.workoutSyncStatus} leave={() => navigate('Training')} />;

  return <main className="app-shell" data-layout={compact ? 'compact' : 'desktop'} data-primary={primary ? '' : undefined}>
    <header className="masthead">
      <div className="masthead-title">
        <button className="brand" aria-label="FORTH home, go to Today" onClick={() => navigate('Today')}>for<span>th</span></button>
      </div>
      <div className="masthead-controls">
        {!account.online && <span className="account-offline" role="status">Offline</span>}
        <NotificationCenter state={notifications} navigate={routes.navigate} />
        <button className="profile-trigger" type="button" aria-label="Profile and settings"
          aria-current={view === 'Settings' ? 'page' : undefined} onClick={() => navigate('Settings')}>
          <ProfileIcon />
        </button>
      </div>
    </header>
    {primary && <Navigation active={view as PrimaryView} compact={compact} onNavigate={navigate} />}

    <section ref={pageIntro} className="overview" aria-labelledby="greeting">
      <div>
        {(view === 'Calendar' || view === 'Settings') &&
          <button type="button" className="route-back" onClick={routes.back}><span aria-hidden="true">‹</span> Back</button>}
        {isToday && <time className="dateline" dateTime={day}>
          {selected.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
        </time>}
        <h1 id="greeting">{view}</h1>
      </div>
      {view === 'Calendar' && <label className="date-control">
        <span>Go to date</span>
        <input type="date" min="0001-01-01" max="9999-12-31" value={day} onChange={e => choose(e.target.value)} />
      </label>}
    </section>

    <div ref={page} className={'dashboard view-' + view.toLowerCase()}>
      {(isToday || view === 'Training') && (gymWorkout.active.length > 0 || gymWorkout.error) && <section className="card strength-programs">
        {gymWorkout.active.length > 0 && <button type="button" className="goal-add" onClick={() => navigate('Gym')}>Resume workout</button>}
        {gymWorkout.error && <p role="alert">{gymWorkout.error}</p>}
      </section>}
      {view === 'Training' && canStartFreestyle && session.userId && <section className="card strength-programs">
        <button type="button" className="goal-add" disabled={gymWorkout.saving}
          onClick={() => gymWorkout.startFreestyle(() => navigate('Gym'))}>Start freestyle workout</button>
        <GymStart owner={session.userId} busy={gymWorkout.saving} onStart={choice => gymWorkout.startSelected(choice, () => navigate('Gym'))} />
      </section>}
      {view === 'Training' && !gymWorkout.active.length && gymWorkout.lastFinished && <section className="card strength-programs">
        <h2>Last gym workout</h2>
        <p>{gymWorkout.lastFinished.draft.title} · {completedGymSets} recorded {completedGymSets === 1 ? 'set' : 'sets'}</p>
        <p role="status">{gymFinishMessage(gymWorkout.lastFinished.draft, gymWorkout.finishReview)}</p>
      </section>}
      {view === 'Calendar' && <MonthCalendar day={day} today={today} entries={visibleEntries} dancePlan={dancePlan} personalEvents={personalEvents.events}
        onChoose={choose} onOpenDay={openDay} />}
      {isToday && <TodayDashboard compact={compact} section={routes.destination.section}
        openSettings={() => { setSettingsQuery(''); routes.navigate({ view: 'Settings', section: 'appearance' }); }} log={origin => {
        setLogError('');
        openGlassDialog(logDialog.current, origin);
      }} weigh={origin => openWeight.current?.(origin)} panels={{
        greeting: <p className="today-greeting">{session.displayName ? 'Hello, ' + session.displayName + '.' : 'Good to see you.'}</p>,
        calendar: <section className="card today-calendar" aria-labelledby="today-calendar-title">
          <div className="tile-heading"><h2 id="today-calendar-title">Calendar</h2>
            <button type="button" className="feature-shortcut" onClick={() => showCalendar(today)}>Open Calendar</button>
          </div>
          <div className="week-strip" role="group" aria-label="This week">
            {week.map((date, i) => {
              const key = weekKeys[i];
              const count = entries.filter(entry => entry.day === key && !entry.skipped && entry.sport !== 'Folk dance').length;
              return <button type="button" key={key} aria-current={key === today ? 'date' : undefined}
                aria-label={fullDate.format(date) + (count ? ' · ' + count + (count === 1 ? ' workout' : ' workouts') : '')}
                onClick={() => showCalendar(key)}>
                <small>{weekdays[i].slice(0, 1)}</small><b>{date.getDate()}</b>{count > 0 && <i aria-hidden="true" />}
              </button>;
            })}
          </div>
        </section>,
        workout: <section className="card today-workout" aria-labelledby="next-workout-title">
          <h2 id="next-workout-title">Next workout</h2>
          {upcoming ? <>
            <p>{upcoming.cloudTitle || upcoming.sport}</p>
            <time dateTime={upcoming.day}>{upcoming.day === today ? 'Today' : fullDate.format(new Date(upcoming.day + 'T12:00:00'))}</time>
            <button type="button" className="feature-shortcut" onClick={() => setDetailsId(upcoming.id)}>View workout</button>
          </> : <p className="empty">{activePlan.loading ? 'Checking schedule…' : activePlan.error ? 'Schedule unavailable' : 'No workout scheduled.'}</p>}
          {canStartFreestyle && session.userId && <GymStart owner={session.userId} busy={gymWorkout.saving}
            onStart={choice => gymWorkout.startSelected(choice, () => navigate('Gym'))} />}
          {canStartFreestyle && <button type="button" className="goal-add" disabled={gymWorkout.saving}
            onClick={() => gymWorkout.startFreestyle(() => navigate('Gym'))}>Start freestyle workout</button>}
        </section>,
        health: <TodayHealth today={today} evidence={imported.today} available={!!imported.today || !session.intervalsConfigured}
          movingSeconds={activeReadings.length ? activeReadings.reduce((a, b) => a + b, 0) : null}
          weight={<WeightTile today={today} imported={imported.weights} openRef={openWeight} bodyFat={imported.bodyFat}
            onHistory={() => navigate('Progress')}
            importStatus={historyNotice ? imported.failed ? 'unavailable' : syncStatus === 'Offline' ? 'offline' : 'loading' : 'ready'} />} />,
        habits: <DailyHabits key={today} day={today} today={today} />,
        supplements: <Supplements key={today} day={today} today={today} manage={!compact} timeZone={session.timeZone} />,
        activity: <section className="card activity" aria-labelledby="activity-title">
          <div className="tile-heading"><h2 id="activity-title">Weekly activity</h2>
            <span className="date-range">{shortDate.formatRange(week[0], week[6])}</span>
          </div>
          {completed.length > 0 ? <div className="activity-body">
            <div className="activity-total"><strong><AnimatedValue value={completed.length} /></strong><span>Completed</span></div>
            <ActivityBars counts={counts} labels={weekdays} />
          </div> : <p className="empty">{historyNotice || 'No workouts logged this week.'}</p>}
          {message && <p className="status" role="status">{message}</p>}
        </section>,
        consistency: <HabitProgress week={week} day={today} today={today} onChoose={choose}
          onInspect={() => routes.navigate({ view: 'Progress', day: today, section: 'habit-consistency' })} />,
      }} />}
      {view === 'Progress' && <TrainingVolume week={week} day={day} entries={weekly}
        onChoose={choose} onOpenCalendar={showCalendar} emptyMessage={historyNotice} />}
      {view === 'Progress' && <Suspense fallback={<section className="card" role="status">Loading strength analytics…</section>}>
        <StrengthAnalytics owner={session.userId} online={account.online && session.strengthSync} today={today}
          workout={gymWorkout} inspect={id => setDetailsId('gym/' + id)} />
      </Suspense>}
      {view === 'Progress' && <StrengthTrendReviews workout={gymWorkout} timeZone={session.timeZone ?? 'UTC'}
        onInspect={id => setDetailsId('gym/' + id)} />}
      {view === 'Progress' && <section id="habit-consistency" tabIndex={-1} className="card habit-progress-card">
        <h2>Habit consistency</h2>
        <HabitProgress week={week} day={day} today={today} onChoose={choose} />
      </section>}
      {view === 'Progress' && gymEntries.length > 0 && <section className="card" aria-label="Recent gym workouts">
        <h2>Recent gym workouts</h2>
        <ul className="session-list">{[...gymEntries].sort((first, second) => (second.startedAt ?? '').localeCompare(first.startedAt ?? '')).slice(0, 6)
          .map(entry => <li key={entry.id}><div className="session-copy"><strong>{entry.cloudTitle}</strong><small>{entry.day}</small></div>
            <button className="goal-add" type="button" onClick={() => setDetailsId(entry.id)}>Details</button></li>)}</ul>
      </section>}
      {view === 'Progress' && <WeightHistory week={week} imported={imported.weights} bodyFat={imported.bodyFat} />}
      {view === 'Training' && <LatestWorkout entries={entries} today={today} owner={session.userId}
        historyReady={imported.loaded} notice={historyNotice} openGym={setDetailsId} />}
      {view === 'Training' && <TrainingPlan onApproved={() => { refresh(); void activePlan.refresh(); }}
        activePlan={activePlan.plan} activePlanError={activePlan.error}
        cloudAuthenticated={session.authenticated} onOpenCalendar={showCalendar} readOnly={compact} />}
      {view === 'Training' && <button className="feature-shortcut training-calendar" type="button" onClick={() => showCalendar(today)}>Open Calendar</button>}
      {view === 'Training' && !compact && <GymTemplateManager />}
      {view === 'Training' && <StrengthPrograms owner={session.userId} readOnly={compact}
        offeredTemplate={offeredTemplate} dismissTemplate={() => setOfferedTemplate(undefined)}
        plannerContext={{ today, preferences: account.trainingPreferences, history: gymWorkout.history.map(item => item.draft),
          imported: imported.workouts, wellness: imported.today, approved: activePlan.plan?.sessions ?? [], journal: journalEntries }} starting={gymWorkout.saving}
        recentRotationAdvance={gymWorkout.lastFinished ? gymWorkout.lastFinished.draft.id + '/' + gymWorkout.lastFinished.revision : undefined}
        startWorkout={gymWorkout.ready && !gymWorkout.active.length ? rotation => gymWorkout.start(rotation, () => navigate('Gym')) : undefined} />}
      {view === 'Training' && <ExerciseLibrary />}
      {view === 'Training' && <TrainingGoals readOnly={compact} counts={entries.reduce<Record<string, number>>((counts, entry) => {
        if (entry.day >= dateKey(addLocalDays(new Date(today + 'T12:00:00'), -27)) && entry.day <= today
          && workoutStatus(entry) === 'Completed') counts[entry.sport] = (counts[entry.sport] ?? 0) + 1;
        return counts;
      }, {})} />}
      {view === 'Training' && session.authenticated && <EngineReview revision={activePlan.plan?.revisionId} changed={activePlan.refresh} readOnly={compact} />}
      {view === 'Training' && <TrainingProfile readOnly={compact} />}
      {view === 'Settings' && <Settings account={account} compact={compact} navigate={routes.navigate} notifications={notifications}
        query={settingsQuery} setQuery={setSettingsQuery} />}
      {view === 'Together' && <Suspense fallback={<section className="card" role="status">Loading Together…</section>}>
      <Together authenticated={session.authenticated} owner={session.userId} compact={compact}
        strengthEnabled={session.strengthSync} canStart={canStartFreestyle && !gymWorkout.saving} useTemplate={draft => {
          if (!compact) {
            setOfferedTemplate(draft);
            navigate('Training');
          } else if (canStartFreestyle) {
            const { settings, currentGym } = readStrengthWorkspace();
            const gym = settings.enabled && currentGym ? { id: currentGym.id, name: currentGym.name,
              equipment: [...new Set(currentGym.equipment.map(item => item.type))], complete: currentGym.complete } : null;
            gymWorkout.startSelected({ source: { mode: 'template', day: draft.days[0], templateName: draft.name,
              templateId: crypto.randomUUID(), templateRevision: crypto.randomUUID() }, options: { gym } }, () => navigate('Gym'));
          }
        }} />
      </Suspense>}
      {view === 'Calendar' && <section ref={calendarDetail} className="card training" id="calendar-day-detail" aria-labelledby="training-title">
        <div className="tile-heading">
          <h2 id="training-title" ref={dayHeading} tabIndex={-1}>
            {selected.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
          </h2>
        </div>
        {plannedDance && <div className="planned"><strong>Folk dance</strong><span>{day < today ? 'Unconfirmed' : 'Planned'}</span></div>}
        {daily.length ? <ul className="session-list">{daily.map(entry =>
          <li key={entry.id} data-status={workoutStatus(entry)}><div className="session-copy"><strong>{entry.cloudTitle || entry.sport}</strong>
            <small className="session-state">{calendarWorkoutStatus(entry, today)}
              {entry.completionRatio !== undefined ? ' · ' + completionPercent(entry.completionRatio) + '% of planned time'
                : entry.cloud && !entry.skipped ? ' · approved plan' : entry.cloudSessionId && !entry.skipped ? ' · matched' : ''}
            </small>
            {entry.note && <p className="session-note">{entry.note}</p>}</div>
            <div className="session-actions">
              <button type="button" aria-haspopup="dialog" onClick={() => setDetailsId(entry.id)}>Details</button>
              {!entry.cloud && !entry.imported && !entry.gym && <>
              {entry.planned && entry.day <= today && <button type="button"
                onClick={event => completeWorkout(entry, event.currentTarget.closest('li'))}>Mark as done</button>}
              {entry.planned && !compact && <button type="button" aria-haspopup="dialog" onClick={() => {
                setNewDay('');
                setMoveError('');
                setMoving(entry);
              }}>Move</button>}
              {entry.planned && <button type="button" onClick={() => skipWorkout(entry)}>Skip</button>}
              {!compact && !entry.planned && <button type="button" onClick={() => restoreWorkout(entry)}>Set to scheduled</button>}
              {(!compact || (!entry.planned && !entry.skipped)) &&
                <button type="button" aria-haspopup="dialog" onClick={() => { setEditError(''); setEditing(entry); }}>Edit workout</button>}
              {!compact && <button aria-label={'Remove ' + entry.sport + (entry.planned ? ' from schedule' : '')} onClick={() => remove(entry)}>Remove</button>}
              </>}
            </div>
          </li>)}</ul> :
          day < oldestWorkout ? <p className="empty">Workout history covers the past year.</p> :
          day <= today ? <p className="empty">{historyNotice || 'No sessions logged for this day.'}</p> :
          !plannedDance && <p className="empty">No sessions scheduled for this day.</p>}
        {!compact && day >= oldestWorkout && <>
          {dayCommitments.length > 0 && <div className="schedule-conflict"><WorkoutCommitments commitments={dayCommitments} /></div>}
          <WorkoutLogForm sport={sport} onSportChange={setSport} onSubmit={save} planned={day > today} />
        </>}
        <p className="status" role="status">{message || activePlan.error || (imported.failed && 'Imported workouts could not be refreshed.')}</p>
        <PersonalEvents day={day} {...personalEvents} onChoose={choose} readOnly={compact} />
        <DailyHabits key={day} day={day} today={today} calendar />
        <Supplements key={day} day={day} today={today} calendar timeZone={session.timeZone} />
        <button type="button" className="back-to-month" onClick={backToCalendar}>Back to calendar grid</button>
      </section>}

      {view === 'Calendar' && !compact && <DanceSchedule key={day}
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
        {gymDetails && <GymWorkoutHistory key={gymDetails.draft.id} session={gymDetails} workout={gymWorkout}
          pending={gymWorkout.pendingByWorkout[gymDetails.draft.id]} />}
        {gymDetails && session.userId && session.strengthSync && !gymWorkout.pendingByWorkout[gymDetails.draft.id] &&
          <GymPairReview key={'wearable/' + gymDetails.draft.id} sessionId={gymDetails.draft.id}
            online={account.online} showUnlinked={session.intervalsConfigured} />}
        {gymDetails?.draft.gymFinish && session.userId && !gymWorkout.pendingByWorkout[gymDetails.draft.id] &&
          <ShareGymWorkout key={gymDetails.draft.id} owner={session.userId} sessionId={gymDetails.draft.id} />}
        {pairedImport && <ImportedActivityData key={pairedImport.id} activity={pairedImport} history={imported.workouts} />}
        {details.imported && <ImportedActivityData key={details.imported.id} activity={details.imported} history={imported.workouts} planned={linkedPlan?.workout} />}
        {linkedPlan && activePlan.plan?.revisionId && <ConnectedPlanSession
          key={activePlan.plan.revisionId + linkedPlan.id} revisionId={activePlan.plan.revisionId}
          session={linkedPlan} today={today} compact={compact} blocked={target => currentCommitments(target).length > 0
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
    {session.onboarding && <FirstRun account={account} active={isToday} compact={compact} />}
    {(view === 'Calendar' || syncStatus === 'Sync failed') && <footer role="status">{syncStatus}</footer>}
  </main>;
}

createRoot(document.getElementById('root')!).render(
  <AccountGate>{(account, session) => <App key={session.userId ?? 'local'} account={account} session={session} />}</AccountGate>,
);
registerOfflineShell();
