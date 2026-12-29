import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import WeightTile from './WeightTile';
import Dayline from './ui/Dayline';
import TodayDashboard from './ui/TodayDashboard';
import TodayHealth from './ui/TodayHealth';
import WeightHistory from './WeightHistory';
import Navigation from './Navigation';
import { destinationHref, primaryViews, type Destination, type PrimaryView, type View } from './navigation/routes';
import { useForthNavigation } from './navigation/useForthNavigation';
import { useCompactLayout } from './navigation/useDeviceMode';
import Settings from './Settings';
import Together from './Together';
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
import { completedWorkoutHistory, enteredWorkoutStart, workoutClock } from './training/latestWorkout';
import { calendarWorkoutStatus, completionPercent } from './training/calendarWorkout';
import TrainingVolume from './training/TrainingVolume';
import ExerciseLibrary from './training/exercises/ExerciseLibrary';
import StrengthPrograms from './training/programs/StrengthPrograms';
import { StrengthSetup, type SetupStep } from './training/programs/StrengthSetup';
import { StrengthActive } from './training/programs/StrengthActive';
import { StrengthSummary } from './training/programs/StrengthSummary';
import { StrengthDemo, StrengthShell } from './training/programs/strengthUi';
import { readStrengthRun } from './training/programs/strengthRun';
import { GymTemplateManager } from './training/programs/GymTemplateManager';
import { RecordedWorkoutDetails, WorkoutSummary } from './training/WorkoutSummary';
import { cloudEntryId, gymHistoryId, mergeMatchedWorkouts, plannedSource, projectWorkouts } from './training/sessionHistory';
import { GymWorkoutView, useGymWorkout } from './training/programs/GymWorkout';
import { readEntries, readEntry, removeEntry, writeEntry } from './trainingJournal';
import DailyHabits from './DailyHabits';
import Supplements from './Supplements';
import HabitProgress from './HabitProgress';
import DanceSchedule from './DanceSchedule';
import AccountGate, { ProfileIcon, type AccountArea } from './account/AccountGate';
import type { Session } from './account/api';
import GymProfiles from './training/exercises/GymProfiles';
import StrengthProgress from './training/StrengthProgress';
import { FirstRun } from './account/TrainingPreferences';
import { registerOfflineShell } from './pwa/register';
import { planSportLabels, useActivePlan } from './training/activePlan';
import { useOlderWorkoutHistory } from './training/olderWorkoutHistory';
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
  const { view, section } = routes.destination;
  const trainingHome = view === 'Training' && !section;
  const progressHome = view === 'Progress' && !section;
  const strength = view === 'Training' && section === 'strength';
  const endurance = view === 'Training' && section === 'endurance';
  function shortcut(label: string, destination: Destination) {
    return <a className="feature-shortcut" href={destinationHref(destination)} onClick={event => {
      if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      routes.navigate(destination);
    }}>{label}</a>;
  }
  const gymWorkout = useGymWorkout(session.userId, session.timeZone);
  const canStartStrength = gymWorkout.ready && gymWorkout.active.length === 0;
  const [archiveCursor, setArchiveCursor] = useState<string | null | undefined>();
  const [historyNoticeText, setHistoryNoticeText] = useState('');
  const [summaryLoading, setSummaryLoading] = useState(false);
  const archiveRequest = useRef<AbortController | null>(null);
  const detailsOrigin = useRef<HTMLElement | undefined>(undefined);
  const [historyLimit, setHistoryLimit] = useState(8);
  const [settingsQuery, setSettingsQuery] = useState('');
  const primary = primaryViews.includes(view as PrimaryView);
  const personalEvents = usePersonalEvents(view === 'Calendar' || view === 'Training' || view === 'Today');
  const day = routes.destination.day ?? today;
  const [journalEntries, setEntries] = useState<TrainingEntry[]>([]);
  const activePlan = useActivePlan(session.userId);
  const imported = useIntervalsHistory(session.userId, today);
  const olderImports = useOlderWorkoutHistory(session.userId, today);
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
  const [scheduling, setScheduling] = useState<{ day: string; sport: string; startTime: string } | null>(null);
  const [scheduleWorkoutError, setScheduleWorkoutError] = useState('');
  const editDialog = useRef<HTMLDialogElement>(null);
  const [editing, setEditing] = useState<TrainingEntry | null>(null);
  const [editError, setEditError] = useState('');
  const detailsDialog = useRef<HTMLDialogElement>(null);
  const detailsId = routes.destination.workout;
  const { entries, gym: gymEntries, duplicate, completedPlans: recordedPlans } = useMemo(() =>
    projectWorkouts(journalEntries, imported.workouts, activePlan.plan, gymWorkout.history.map(item => item.draft)),
    [journalEntries, imported.workouts, activePlan.plan, gymWorkout.history]);
  const activeSession = gymWorkout.active[0];
  const activeSource = activeSession && plannedSource(activeSession.draft);
  const details = entries.find(entry => entry.id === detailsId) ?? olderImports.page.entries.find(entry => entry.id === detailsId);
  const summarySession = gymWorkout.history.find(item => item.draft.id === routes.destination.sessionId);
  const activeSummary = gymWorkout.active.find(item => item.draft.id === routes.destination.sessionId && item.draft.gymWorkout?.training);
  const summaryEntry = summarySession && entries.find(entry => entry.id === gymHistoryId(summarySession.draft.id));
  useEffect(() => {
    const id = routes.destination.sessionId;
    if (!id || summarySession || activeSummary || !gymWorkout.ready || !session.strengthSync || !account.online) {
      setSummaryLoading(false);
      return;
    }
    const request = new AbortController();
    setSummaryLoading(true);
    void gymWorkout.loadRecord(id, request.signal).catch(() => {}).finally(() => {
      if (!request.signal.aborted) setSummaryLoading(false);
    });
    return () => request.abort();
  }, [account.online, gymWorkout.loadRecord, gymWorkout.ready, routes.destination.sessionId, session.strengthSync, summarySession?.draft.id, activeSummary?.draft.id]);

  useEffect(() => () => archiveRequest.current?.abort(), []);

  async function earlierWorkouts(strengthOnly = false) {
    if (archiveRequest.current) return;
    if (!strengthOnly && historyLimit < completedHistory.length) { setHistoryLimit(limit => limit + 8); return; }
    if ((!session.strengthSync || archiveCursor === null) && (strengthOnly || !olderImports.hasMore)) return;
    const request = new AbortController();
    archiveRequest.current = request;
    setHistoryNoticeText('Loading earlier workouts…');
    try {
      const known = new Set(gymWorkout.history.map(item => item.draft.id));
      let cursor = archiveCursor ?? null;
      if (session.strengthSync && archiveCursor !== null) {
        do {
          const next = await gymWorkout.loadArchive(cursor, request.signal);
          cursor = next.nextCursor;
          if (next.sessions.some(record => !known.has(record.id))) break;
        } while (cursor !== null);
        setArchiveCursor(cursor);
      }
      if (!strengthOnly && cursor === null && olderImports.hasMore) await olderImports.nextPage();
      if (!request.signal.aborted) {
        if (!strengthOnly) setHistoryLimit(limit => limit + 8);
        setHistoryNoticeText('');
      }
    } catch {
      if (!request.signal.aborted) setHistoryNoticeText(account.online ? 'Earlier workouts could not be loaded. Try again.' : 'Connect to load earlier workouts.');
    } finally {
      archiveRequest.current = null;
    }
  }

  function openDetails(id: string) {
    detailsOrigin.current = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    if (id.startsWith('gym/')) routes.navigate({ view: 'Workout summary', sessionId: id.slice(4) });
    else routes.navigate({ ...routes.destination, workout: id });
  }
  function isActiveEntry(entry: TrainingEntry) {
    return !!activeSource && (activeSource.entryId === entry.id || (!!entry.cloudSessionId && activeSource.entryId === cloudEntryId(entry.cloudSessionId)));
  }
  function startStrengthSetup(workout?: string) {
    routes.navigate({ view: 'Workout setup', section: 'gym', workout });
  }
  function startFromRow(entry?: TrainingEntry) {
    const open = () => navigate('Gym');
    if (activeSession) { if (!entry || isActiveEntry(entry)) open(); return; }
    if (!entry) { startStrengthSetup(); return; }
    if (!entry.planned || entry.skipped || entry.day !== today) return;
    const cloud = activePlan.plan?.sessions.find(item => item.id === entry.cloudSessionId);
    if (entry.sport === 'Strength training') { startStrengthSetup(entry.id); return; }
    const target = cloud?.workout?.durationRangeS?.[0];
    gymWorkout.startScheduled({
      entryId: entry.id, date: entry.day, sport: entry.sport,
      ...(cloud && activePlan.plan?.revisionId ? { planRevision: activePlan.plan.revisionId } : {}),
      ...(typeof target === 'number' && Number.isSafeInteger(target) && target > 0 && target <= 86_400
        ? { minimumDurationS: target } : {}),
    }, entry.cloudTitle || entry.sport, open);
  }
  function connectedPlan(entry: TrainingEntry, locked: boolean, onChanged: () => void) {
    const plan = activePlan.plan;
    const row = plan?.sessions.find(item => item.id === entry.cloudSessionId);
    if (!row || !plan?.revisionId) return null;
    return <ConnectedPlanSession key={plan.revisionId + row.id} revisionId={plan.revisionId}
      session={row} today={today} compact={compact} locked={locked} online={account.online} provider={session.intervalsConfigured || !!entry.imported}
      blocked={target => currentCommitments(target).length > 0 || (row.sport === 'RUN_OUTDOOR' && (() => {
        const next = addLocalDays(new Date(target + 'T12:00:00'), 1);
        return hasScheduledDance(dateKey(next), today, weekdays[(next.getDay() + 6) % 7], readDancePlan());
      })())} changed={() => { onChanged(); void activePlan.refresh(); }} />;
  }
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
    if (detailsId) openGlassDialog(detailsDialog.current, detailsOrigin.current);
    else if (detailsDialog.current?.open) void closeGlassDialog(detailsDialog.current);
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
      if (editing?.planned) void closeGlassDialog(editDialog.current);
    }
  }, [compact, editing?.planned]);
  useRevealOnChange(pageIntro, view, 'page');
  useRevealOnChange(page, view, 'page');
  useRevealOnChange(calendarDetail, view === 'Calendar' ? day : '', 'detail');

  function navigate(next: View) {
    routes.navigate({ view: next, day: next === 'Calendar' || next === 'Progress' ? routes.previousDate(next) : undefined });
  }

  const selected = new Date(day + 'T12:00:00');
  const monday = addLocalDays(selected, -((selected.getDay() + 6) % 7));
  const week = weekdays.map((_, index) => addLocalDays(monday, index));
  const oldestWorkout = historyStart(today);
  const visibleEntries = view === 'Calendar' ? entries.filter(entry => entry.day >= oldestWorkout || entry.gym || !entry.imported) : entries;
  const daily = visibleEntries.filter(entry => entry.day === day);
  const plannedDance = !recordedPlans.has('dance/' + day) && !daily.some(entry => entry.sport === 'Folk dance')
    && hasScheduledDance(day, today, weekdays[(selected.getDay() + 6) % 7], dancePlan);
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
    const selectedButton = document.querySelector<HTMLButtonElement>('.month-calendar .calendar-day[aria-pressed="true"]');
    selectedButton?.focus({ preventScroll: true });
    selectedButton?.closest('.month-calendar')?.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
  }
  function saveWorkout(date: string, type: string, planned: boolean, startTime = '') {
    const startedAt = planned ? undefined : enteredWorkoutStart(date, startTime);
    writeEntry({ day: date, sport: type, planned, startedAt, ...(planned && startTime ? { scheduledTime: startTime } : {}) });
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

  function save(startTime: string, planned = day > today) {
    if (view !== 'Calendar' || (planned && day < today)) return;
    try {
      if (planned && currentCommitments(day).length) {
        personalEvents.refresh();
        refreshSchedule();
        setScheduleWorkoutError('');
        setScheduling({ day, sport, startTime });
        return;
      }
      saveWorkout(day, sport, planned, startTime);
    } catch (error) { setMessage(error instanceof RangeError ? error.message : 'Could not save this workout. Try again.'); }
  }

  function confirmSchedule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!scheduling) return;
    if (scheduling.day < today) {
      setScheduleWorkoutError('Choose today or a future date to schedule this workout.');
      return;
    }
    try {
      if (!confirmCommitments(scheduling.day, scheduleCommitments)) {
        setScheduleWorkoutError('The programs for this date changed. Review them before confirming.');
        return;
      }
      saveWorkout(scheduling.day, scheduling.sport, true, scheduling.startTime);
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
      || stored.sport !== entry.sport || stored.note !== entry.note || stored.startedAt !== entry.startedAt || stored.scheduledTime !== entry.scheduledTime) {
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

  function plannedClock(entry: TrainingEntry) {
    if (entry.scheduledTime || !entry.startedAt) return entry.scheduledTime;
    return new Intl.DateTimeFormat('en-GB', { timeZone: session.timeZone, hourCycle: 'h23',
      hour: '2-digit', minute: '2-digit' }).format(new Date(entry.startedAt));
  }

  function skipWorkout(entry: TrainingEntry) {
    if (!window.confirm('Skip ' + entry.sport + ' on ' + workoutDate.format(Date.parse(entry.day)) + '?')) return;
    try {
      setMessage(updateWorkout(entry, { planned: false, skipped: true, startedAt: undefined, scheduledTime: plannedClock(entry) })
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
    if (!moving || !/^\d{4}-\d{2}-\d{2}$/.test(newDay) || !Number.isFinite(target)
      || new Date(target).toISOString().slice(0, 10) !== newDay || newDay < today || newDay === moving.day) return;
    try {
      if (!confirmCommitments(newDay, moveCommitments)) {
        setMoveError('The programs for this date changed. Review them before confirming.');
        return;
      }
      if (!updateWorkout(moving, { day: newDay, startedAt: undefined, scheduledTime: plannedClock(moving) })) {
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
  const completedHistory = useMemo(() => completedWorkoutHistory(mergeMatchedWorkouts([
    ...new Map([...olderImports.page.entries, ...entries].map(entry => [entry.id, entry])).values(),
  ]), today), [entries, olderImports.page.entries, today]);
  const completed = weekly.filter(entry => workoutStatus(entry) === 'Completed');
  const historyNotice = session.intervalsConfigured && !imported.loaded
    ? syncStatus === 'Offline' ? 'Imported workouts are unavailable offline.'
      : imported.failed ? 'Imported workouts could not be refreshed.' : 'Loading imported workouts…'
    : '';
  const counts = weekKeys.map(key => completed.filter(entry => entry.day === key).length);
  const shortDate = new Intl.DateTimeFormat('en-GB', { month: 'short', day: 'numeric' });

  const activeReadings = daily.flatMap(entry => entry.imported?.moving_s == null ? [] : [entry.imported.moving_s]);
  const owner = session.userId;
  const training = () => routes.navigate({ view: 'Training' }, true);
  const activeRoute = () => routes.navigate({ view: 'Gym' }, true);
  const strengthSummary = (item: NonNullable<typeof activeSession>, historical = false) => owner && <StrengthSummary key={item.draft.id}
    session={item} workout={gymWorkout} owner={owner} resume={historical ? routes.back : activeRoute}
    saved={() => { void activePlan.refresh(); training(); }} plan={activePlan.plan} today={today} historical={historical} />;

  if (view === 'Workout testing') return <StrengthDemo back={training} />;
  if (view === 'Workout setup' && owner) {
    if (activeSession) return <main className="app-shell"><h1>Workout in progress</h1>
      <button className="goal-add" onClick={activeRoute}>Resume workout</button></main>;
    const step = (section ?? 'gym') as SetupStep;
    return <StrengthSetup key={owner} owner={owner} day={today} step={step} backwards={routes.backwards}
      go={(next, backwards) => routes.navigate({ ...routes.destination, section: next }, true, backwards)} leave={training} open={activeRoute}
      plan={activePlan.plan} personalSchedule={journalEntries} completed={recordedPlans} requested={routes.destination.workout} online={account.online} workout={gymWorkout}
      goal={account.trainingPreferences?.focus === 'Build muscle' ? 'Build muscle' : account.trainingPreferences?.focus === 'Improve endurance'
        ? 'Muscular endurance' : 'Build strength'} />;
  }
  if (view === 'Gym' && owner && activeSession?.draft.gymWorkout?.training) {
    if (readStrengthRun(owner, activeSession.draft).pending) return strengthSummary(activeSession);
    return <StrengthActive key={activeSession.draft.id} owner={owner} workout={gymWorkout} session={activeSession}
      back={training} review={sessionId => routes.navigate({ view: 'Workout summary', sessionId }, true)} />;
  }
  if (view === 'Workout summary' && activeSummary && owner) {
    if (readStrengthRun(owner, activeSummary.draft).pending) return strengthSummary(activeSummary);
    return <StrengthShell back={training} step="summary">
      <h1>Workout in progress</h1>
      <button type="button" className="strength-next" onClick={activeRoute}>Resume workout</button>
    </StrengthShell>;
  }
  if (view === 'Workout summary' && summarySession?.draft.gymWorkout?.training) return strengthSummary(summarySession, true);
  if (view === 'Gym' && owner && !activeSession && gymWorkout.ready) return <StrengthShell back={training}>
    <h1>Strength training</h1>
    <button type="button" className="strength-next" onClick={() => startStrengthSetup()}>Start Workout</button>
    {gymWorkout.error && <p role="alert">{gymWorkout.error}</p>}
  </StrengthShell>;
  if (view === 'Gym') return <GymWorkoutView workout={gymWorkout} owner={session.userId} syncStatus={account.workoutSyncStatus}
    leave={routes.back} onFinished={sessionId => routes.navigate({ view: 'Workout summary', sessionId }, true)} />;
  if (view === 'Workout summary') return <WorkoutSummary workout={gymWorkout} session={summarySession} owner={session.userId}
    back={routes.back} loading={summaryLoading} history={() => routes.navigate({ view: 'Progress', day: summaryEntry?.day, section: 'workout-history' })}>
    {summaryEntry?.imported && <ImportedActivityData activity={summaryEntry.imported} history={imported.workouts} />}
    {summaryEntry && connectedPlan(summaryEntry, true, () => {})}
  </WorkoutSummary>;

  return <main className="app-shell" data-layout={compact ? 'compact' : 'desktop'} data-primary={primary ? '' : undefined}>
    <header className="masthead">
      <div className="masthead-title">
        <button className="brand" aria-label="FORTH home, go to Today" onClick={() => navigate('Today')}>for<span>th</span></button>
      </div>
      <div className="masthead-controls">
        {!account.online && <span className="account-offline" role="status">Offline</span>}
        <button className="profile-trigger" type="button" aria-label="Profile and settings"
          aria-current={view === 'Settings' ? 'page' : undefined} onClick={() => navigate('Settings')}>
          <ProfileIcon />
        </button>
      </div>
    </header>
    {primary && <Navigation active={view as PrimaryView} compact={compact} atRoot={!section && !routes.destination.workout} onNavigate={navigate} />}

    <section ref={pageIntro} className="overview" aria-labelledby="greeting">
      <div>
        {(view === 'Together' || view === 'Settings' || !!section) &&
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

    <div ref={page} data-section={section} className={'dashboard view-' + view.toLowerCase()}>
      {(trainingHome || strength) && (gymWorkout.active.length > 0 || gymWorkout.error) && <section className="card strength-programs">
        {gymWorkout.active.length > 0 && <button type="button" className="goal-add" onClick={() => navigate('Gym')}>Resume workout</button>}
        {gymWorkout.error && <p role="alert">{gymWorkout.error}</p>}
      </section>}
      {(trainingHome || strength) && canStartStrength && owner && <section className="card strength-programs">
        <button type="button" className="strength-entry" disabled={gymWorkout.saving} onClick={() => startStrengthSetup()}>Start Workout</button>
      </section>}
      {strength && (import.meta.env.DEV || ['localhost', '127.0.0.1'].includes(location.hostname) ||
        location.hostname.endsWith('.forth-9bt.pages.dev')) &&
        shortcut('Workout testing preview', { view: 'Workout testing' })}
      {trainingHome && <nav className="card" aria-label="Training areas"><ul className="workspace-links">
        <li>{shortcut('Strength', { view: 'Training', section: 'strength' })}</li>
        <li>{shortcut('Endurance', { view: 'Training', section: 'endurance' })}</li>
        <li>{shortcut('Exercise library', { view: 'Training', section: 'library' })}</li>
        <li>{shortcut('Sport goals', { view: 'Training', section: 'training-goals' })}</li>
        <li>{shortcut('Calendar', { view: 'Calendar', day: today })}</li>
        <li>{shortcut('Together', { view: 'Together' })}</li>
      </ul></nav>}
      {isToday && !section && session.onboarding && session.userId && <FirstRun key={session.userId} owner={session.userId} />}
      {view === 'Calendar' && <MonthCalendar day={day} today={today} entries={visibleEntries} dancePlan={dancePlan} personalEvents={personalEvents.events}
        onChoose={choose} onOpenDay={openDay} />}
      {isToday && <TodayDashboard compact={compact} section={routes.destination.section}
        dayline={(tiles, defaultLayout) => <Dayline owner={session.userId} rotationRevision={gymWorkout.lastFinished?.draft.gymFinish === 'advanced' ? gymWorkout.lastFinished.draft.id : undefined}
          startProgram={() => startStrengthSetup()} tiles={tiles} showWeek={defaultLayout} today={today} timeZone={session.timeZone}
          entries={plannedDance
            ? [...entries, { id: 'dance/' + today, sport: 'Folk dance', planned: true, day: today }] : entries}
          events={personalEvents.events} active={activeSession} ready={gymWorkout.ready && !gymWorkout.saving}
          scheduleKnown={!!activePlan.plan || !session.authenticated} error={gymWorkout.error}
          upcoming={entries.filter(entry => entry.planned && entry.day > today && entry.id !== activeSource?.entryId).sort((a, b) => a.day.localeCompare(b.day))[0]}
          weeklyCount={completed.length} weeklySets={gymEntries.filter(entry => weekKeys.includes(entry.day)).reduce((sum, entry) => sum + (entry.gym?.setCount ?? 0), 0)}
          start={startFromRow} resume={() => navigate('Gym')} details={openDetails} calendar={showCalendar}
          log={origin => { setLogError(''); openGlassDialog(logDialog.current, origin); }}
          manage={() => routes.navigate({ view: 'Today', section: 'supplements' })} />}
        openSettings={() => { setSettingsQuery(''); routes.navigate({ view: 'Settings', section: 'appearance' }); }} log={origin => {
        setLogError('');
        openGlassDialog(logDialog.current, origin);
      }} weigh={origin => openWeight.current?.(origin)} panels={{
        greeting: <p className="today-greeting">{session.displayName ? 'Hello, ' + session.displayName + '.' : 'Good to see you.'}</p>,
        calendar: null, workout: null,
        health: <TodayHealth today={today} evidence={imported.today}
          movingSeconds={activeReadings.length ? activeReadings.reduce((a, b) => a + b, 0) : null}
          weight={<WeightTile today={today} imported={imported.weights} openRef={openWeight} bodyFat={imported.bodyFat}
            onHistory={() => navigate('Progress')} />} />,
        habits: <DailyHabits key={today} day={today} today={today} />,
        supplements: <Supplements key={today} day={today} today={today} manage timeZone={session.timeZone} />,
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
      {progressHome && <nav className="card" aria-label="Progress details"><ul className="workspace-links">
        <li>{shortcut('Strength trends & records', { view: 'Progress', day, section: 'strength' })}</li>
        <li>{shortcut('Workout history', { view: 'Progress', day, section: 'workout-history' })}</li>
        <li>{shortcut('Habit consistency', { view: 'Progress', day, section: 'habit-consistency' })}</li>
        <li>{shortcut('Weight history', { view: 'Progress', day, section: 'weight' })}</li>
        <li>{shortcut('Sport goals', { view: 'Training', section: 'training-goals' })}</li>
      </ul></nav>}
      {view === 'Progress' && section === 'strength' && <StrengthProgress today={today} timeZone={session.timeZone}
        workouts={gymWorkout.history.filter(item => !duplicate.some(entry => entry.id === gymHistoryId(item.draft.id))).map(item => item.draft)}
        notice={historyNoticeText} loadEarlier={session.strengthSync && archiveCursor !== null ? () => earlierWorkouts(true) : undefined}
        openRecord={sessionId => routes.navigate({ view: 'Workout summary', sessionId })} />}
      {progressHome && <TrainingVolume week={week} day={day} entries={weekly}
        onChoose={choose} onOpenCalendar={showCalendar} emptyMessage={historyNotice} />}
      {view === 'Progress' && section === 'habit-consistency' && <section id="habit-consistency" tabIndex={-1} className="card habit-progress-card">
        <h2>Habit consistency</h2>
        <HabitProgress week={week} day={day} today={today} onChoose={choose} />
      </section>}
      {view === 'Progress' && section === 'workout-history' && <section id="workout-history" tabIndex={-1} className="card" aria-labelledby="workout-history-title">
        <h2 id="workout-history-title">Workout history</h2>
        {completedHistory.length ? <ul className="session-list">{completedHistory.slice(0, historyLimit).map(entry =>
          <li key={entry.id}><div className="session-copy"><strong>{entry.cloudTitle || entry.sport}</strong>
            <small>{entry.day} · {calendarWorkoutStatus(entry, today)}{entry.gym?.setCount ? ' · ' + entry.gym.setCount + ' sets' : ''}</small></div>
            <button className="goal-add" type="button" onClick={() => openDetails(entry.id)}>Details</button></li>)}</ul>
          : <p className="empty">No completed workouts yet.</p>}
        {(historyLimit < completedHistory.length || session.strengthSync && archiveCursor !== null || olderImports.hasMore) &&
          <button type="button" className="goal-add" onClick={() => void earlierWorkouts()}>Show earlier workouts</button>}
        {historyNoticeText && <p role="status">{historyNoticeText}</p>}
        {duplicate.length > 0 && <details><summary>Workouts needing review</summary><ul className="session-list">{duplicate.map(entry =>
          <li key={entry.id}>{entry.cloudTitle}<button type="button" className="goal-add" onClick={() => openDetails(entry.id)}>Details</button></li>)}</ul></details>}
      </section>}
      {view === 'Progress' && section === 'weight' && <WeightHistory week={week} imported={imported.weights} bodyFat={imported.bodyFat} />}
      {trainingHome && <LatestWorkout entries={entries} today={today} archive={olderImports} owner={session.userId} historyReady={imported.loaded || !session.intervalsConfigured} notice={historyNotice}
        renderRecord={entry => {
          const item = gymWorkout.history.find(row => gymHistoryId(row.draft.id) === entry.id);
          return item && <RecordedWorkoutDetails session={item} workout={gymWorkout} owner={session.userId} />;
        }} />}
      {endurance && <TrainingPlan onApproved={() => { refresh(); void activePlan.refresh(); }}
        activePlan={activePlan.plan} activePlanError={activePlan.error} completedPlans={recordedPlans} today={today}
        cloudAuthenticated={session.authenticated} onOpenCalendar={showCalendar} readOnly={compact} />}
      {(strength || endurance) && <nav className="card" aria-label="Training setup"><ul className="workspace-links">
        <li>{shortcut('Training setup', { view: 'Training', section: 'training-profile' })}</li>
        {strength && <li>{shortcut('Gym profiles', { view: 'Training', section: 'gym-profiles' })}</li>}
        {strength && <li>{shortcut('Exercise library', { view: 'Training', section: 'library' })}</li>}
      </ul></nav>}
      {strength && !compact && <GymTemplateManager />}
      {view === 'Training' && section === 'gym-profiles' && <div className="card"><GymProfiles /></div>}
      {strength && <StrengthPrograms owner={session.userId} online={account.online} readOnly={false}
        plannerContext={{ today, preferences: account.trainingPreferences, history: gymWorkout.history.map(item => item.draft),
          imported: imported.workouts, wellness: imported.today, approved: activePlan.plan?.sessions ?? [], journal: journalEntries }} starting={gymWorkout.saving}
        recentRotationAdvance={gymWorkout.lastFinished?.draft.gymFinish === 'advanced' ? gymWorkout.lastFinished.draft.id : undefined}
        startWorkout={gymWorkout.ready && !gymWorkout.active.length ? () => startStrengthSetup() : undefined} />}
      {view === 'Training' && section === 'library' && <ExerciseLibrary owner={session.userId ?? 'local'} recent={gymWorkout.history.map(item => item.draft)}
        selected={routes.destination.exercise} navigate={routes.navigate} />}
      {view === 'Training' && section === 'training-goals' && <TrainingGoals counts={entries.reduce<Record<string, number>>((counts, entry) => {
        if (entry.day >= dateKey(addLocalDays(new Date(today + 'T12:00:00'), -27)) && entry.day <= today
          && workoutStatus(entry) === 'Completed') counts[entry.sport] = (counts[entry.sport] ?? 0) + 1;
        return counts;
      }, {})} />}
      {(endurance || strength) && session.authenticated && <EngineReview online={account.online} revision={activePlan.plan?.revisionId}
        strengthRevision={gymWorkout.lastFinished?.draft.id + '/' + (gymWorkout.lastFinished?.draft.gymFinish ?? '')}
        changed={activePlan.refresh} readOnly={endurance && compact} />}
      {view === 'Training' && section === 'training-profile' && <TrainingProfile readOnly={compact} />}
      {view === 'Settings' && <Settings account={account} compact={compact} navigate={routes.navigate}
        section={section} query={settingsQuery} setQuery={setSettingsQuery} />}
      {view === 'Together' && <Together authenticated={session.authenticated} owner={session.userId} />}
      {view === 'Calendar' && <section ref={calendarDetail} className="card training" id="calendar-day-detail" aria-labelledby="training-title">
        <div className="tile-heading">
          <h2 id="training-title" ref={dayHeading} tabIndex={-1}>
            {selected.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
          </h2>
        </div>
        {plannedDance && <div className="planned">
          <strong>Folk dance</strong><span>{day < today ? 'Unconfirmed' : 'Planned'}</span>
          {day === today && <button type="button" className="goal-add"
            disabled={!gymWorkout.ready || gymWorkout.saving || (!!activeSession && activeSource?.entryId !== 'dance/' + day)}
            onClick={() => startFromRow({ id: 'dance/' + day, day, sport: 'Folk dance', planned: true })}>
            {activeSource?.entryId === 'dance/' + day ? 'Resume' : 'Start'}</button>}
        </div>}
        {daily.length ? <ul className="session-list">{daily.map(entry =>
          <li key={entry.id} data-status={workoutStatus(entry)}><div className="session-copy"><strong>{entry.cloudTitle || entry.sport}</strong>
            <small className="session-state">{isActiveEntry(entry) ? 'In progress' : calendarWorkoutStatus(entry, today)}
              {entry.completionRatio !== undefined ? ' · ' + completionPercent(entry.completionRatio) + '% of planned time'
                : entry.cloud && !entry.skipped ? ' · approved plan' : entry.cloudSessionId && !entry.skipped ? ' · matched' : ''}
            </small>
            {entry.planned && entry.scheduledTime && <time>{entry.scheduledTime}</time>}
            {entry.note && <p className="session-note">{entry.note}</p>}</div>
            <div className="session-actions">
              <button type="button" aria-haspopup={entry.gym ? undefined : 'dialog'} onClick={() => openDetails(entry.id)}>Details</button>
              {(isActiveEntry(entry) || entry.planned && entry.day === today) && <button type="button"
                disabled={!gymWorkout.ready || gymWorkout.saving || (!!activeSession && !isActiveEntry(entry))}
                onClick={() => startFromRow(entry)}>{isActiveEntry(entry) ? 'Resume' : 'Start'}</button>}
              {!entry.cloud && !entry.imported && !entry.gym && !isActiveEntry(entry) && <>
              {entry.planned && entry.day <= today && <button type="button"
                onClick={event => completeWorkout(entry, event.currentTarget.closest('li'))}>Mark as done</button>}
              {entry.planned && <button type="button" aria-haspopup="dialog" onClick={() => {
                setNewDay('');
                setMoveError('');
                setMoving(entry);
              }}>Move</button>}
              {entry.planned && <button type="button" onClick={() => skipWorkout(entry)}>Skip</button>}
              {(!compact || entry.skipped) && !entry.planned && <button type="button" onClick={() => restoreWorkout(entry)}>Set to scheduled</button>}
              {(!compact || (!entry.planned && !entry.skipped)) &&
                <button type="button" aria-haspopup="dialog" onClick={() => { setEditError(''); setEditing(entry); }}>Edit workout</button>}
              {!compact && <button aria-label={'Remove ' + entry.sport + (entry.planned ? ' from schedule' : '')} onClick={() => remove(entry)}>Remove</button>}
              </>}
            </div>
          </li>)}</ul> :
          day < oldestWorkout ? <p className="empty">No saved workouts for this date.</p> :
          day <= today ? <p className="empty">{historyNotice || 'No sessions logged for this day.'}</p> :
          !plannedDance && <p className="empty">No sessions scheduled for this day.</p>}
        {compact && day >= today && <details className="dayline-schedule"><summary>Plan a workout</summary>
          <WorkoutLogForm key={day} sport={sport} onSportChange={setSport} onSubmit={time => save(time, true)} planned />
        </details>}
        {!compact && day >= oldestWorkout && <>
          {dayCommitments.length > 0 && <div className="schedule-conflict"><WorkoutCommitments commitments={dayCommitments} /></div>}
          <WorkoutLogForm sport={sport} onSportChange={setSport} onSubmit={save} planned={day > today} />
        </>}
        <p className="status" role="status">{message || activePlan.error || (session.intervalsConfigured && imported.failed && 'Imported workouts could not be refreshed.')}</p>
        <PersonalEvents day={day} {...personalEvents} onChoose={choose} readOnly={compact} />
        <DailyHabits key={day} day={day} today={today} calendar />
        <Supplements key={day} day={day} today={today} calendar timeZone={session.timeZone} />
        <button type="button" className="back-to-month" onClick={backToCalendar}>Back to calendar dates</button>
      </section>}

      {view === 'Calendar' && !compact && <DanceSchedule key={day}
        monday={monday} today={today} plan={dancePlan} error={scheduleError} onChange={setDanceDay} />}
    </div>
    <GlassDialog ref={detailsDialog} className="weight-dialog workout-details" expanded={!!details?.imported} aria-labelledby="workout-details-title"
      onClose={() => { if (detailsId) routes.back(); }}>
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
        {connectedPlan(details, isActiveEntry(details), () => { void closeGlassDialog(detailsDialog.current); })}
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
  <AccountGate>{(account, session) => <App key={session.userId ?? 'local'} account={account} session={session} />}</AccountGate>,
);
registerOfflineShell();
