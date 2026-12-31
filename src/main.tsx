import { lazy, Suspense, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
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
import { addLocalDays, dancePrefix, dateKey, dateKeyInTimeZone, folkDance, hasScheduledDance, readDancePlan, workoutSports, weekdays, workoutStatus, type DancePlan, type TrainingEntry } from './journal';
import EngineReview from './training/EngineReview';
import TrainingProfile from './TrainingProfile';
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
  function shortcut(label: string, destination: Destination, className = 'feature-shortcut') {
    return <a className={className} href={destinationHref(destination)} onClick={event => {
      if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      if (destination.view !== view || destination.section !== section) pageOrigin.current = event.currentTarget.getBoundingClientRect();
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
  const summaryOrigin = useRef<{ id: string; rect: DOMRect } | null>(null);
  const [historyLimit, setHistoryLimit] = useState(8);
  const [settingsQuery, setSettingsQuery] = useState('');
  const primary = primaryViews.includes(view as PrimaryView);
  const personalEvents = usePersonalEvents(view === 'Calendar' || view === 'Training' || view === 'Today');
  const day = routes.destination.day ?? today;
  const [journalEntries, setEntries] = useState<TrainingEntry[]>([]);
  const activePlan = useActivePlan(session.userId);
  const imported = useIntervalsHistory(session.userId, today);
  const olderImports = useOlderWorkoutHistory(session.userId, today);
  const [sport, setSport] = useState(workoutSports[0]);
  const [message, setMessage] = useState('');
  const openWeight = useRef<((origin: HTMLElement) => void) | null>(null);
  const [dancePlan, setDancePlan] = useState<DancePlan>({ defaults: [], dates: new Map() });
  const [scheduleError, setScheduleError] = useState('');
  const pageIntro = useRef<HTMLElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const pageOrigin = useRef<DOMRect | null>(null);
  const calendarDetail = useRef<HTMLElement>(null);
  const calendarOrigin = useRef<DOMRect | null>(null);
  const editOrigin = useRef<HTMLElement | undefined>(undefined);
  const dayHeading = useRef<HTMLHeadingElement>(null);
  const moveDialog = useRef<HTMLDialogElement>(null);
  const [moving, setMoving] = useState<TrainingEntry | null>(null);
  const [newDay, setNewDay] = useState('');
  const [moveError, setMoveError] = useState('');
  const editDialog = useRef<HTMLDialogElement>(null);
  const [editing, setEditing] = useState<TrainingEntry | null>(null);
  const [editError, setEditError] = useState('');
  const detailsDialog = useRef<HTMLDialogElement>(null);
  const detailsId = routes.destination.workout;
  const { entries: calendarEntries, gym: recordedGym, duplicate, completedPlans: recordedPlans } = useMemo(() =>
    projectWorkouts(journalEntries, imported.workouts, activePlan.plan, gymWorkout.history.map(item => item.draft)),
    [journalEntries, imported.workouts, activePlan.plan, gymWorkout.history]);
  const entries = useMemo(() => calendarEntries.filter(entry => entry.sport !== folkDance), [calendarEntries]);
  const gymEntries = recordedGym.filter(entry => entry.sport !== folkDance);
  const activeDraft = gymWorkout.active[0];
  const activeDance = activeDraft && plannedSource(activeDraft.draft)?.sport === folkDance ? activeDraft : undefined;
  const activeSession = activeDance ? undefined : activeDraft;
  const activeSource = activeSession && plannedSource(activeSession.draft);
  const details = entries.find(entry => entry.id === detailsId) ?? olderImports.page.entries.find(entry => entry.id === detailsId && entry.sport !== folkDance);
  const summarySession = gymWorkout.history.find(item => item.draft.id === routes.destination.sessionId && plannedSource(item.draft)?.sport !== folkDance);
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

  function openDetails(id: string, origin?: HTMLElement) {
    detailsOrigin.current = origin ?? (document.activeElement instanceof HTMLElement ? document.activeElement : undefined);
    if (id.startsWith('gym/')) {
      const sessionId = id.slice(4);
      summaryOrigin.current = detailsOrigin.current ? { id: sessionId, rect: detailsOrigin.current.getBoundingClientRect() } : null;
      routes.navigate({ view: 'Workout summary', sessionId });
    }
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
    if (!entry.planned || entry.skipped || entry.day !== today || entry.sport === folkDance) return;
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
    if (moving) openGlassDialog(moveDialog.current, editOrigin.current);
  }, [moving]);
  useEffect(() => {
    if (editing) openGlassDialog(editDialog.current, editOrigin.current);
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
  useRevealOnChange(page, view + '/' + (section ?? ''), 'page', pageOrigin);
  useRevealOnChange(calendarDetail, view === 'Calendar' ? day : '', 'detail', calendarOrigin);

  function navigate(next: View) {
    routes.navigate({ view: next, day: next === 'Calendar' || next === 'Progress' ? routes.previousDate(next) : undefined });
  }

  const selected = new Date(day + 'T12:00:00');
  const monday = addLocalDays(selected, -((selected.getDay() + 6) % 7));
  const week = weekdays.map((_, index) => addLocalDays(monday, index));
  const oldestWorkout = historyStart(today);
  const visibleEntries = view === 'Calendar' ? calendarEntries.filter(entry => entry.day >= oldestWorkout || entry.gym || !entry.imported) : entries;
  const daily = visibleEntries.filter(entry => entry.day === day && entry.sport !== folkDance);
  const dayHasDance = view === 'Calendar' && (hasScheduledDance(day, today, weekdays[(selected.getDay() + 6) % 7], dancePlan)
    || visibleEntries.some(entry => entry.day === day && entry.sport === folkDance && !entry.skipped));
  const weekKeys = week.map(dateKey);
  const weekly = entries.filter(entry => weekKeys.includes(entry.day));
  function choose(value: string, origin?: HTMLElement) {
    if (value !== day) calendarOrigin.current = origin?.getBoundingClientRect() ?? null;
    routes.selectDate(value);
    setMessage('');
  }
  function showCalendar(value: string) {
    routes.navigate({ view: 'Calendar', day: value });
  }

  function openDay(value: string, origin?: HTMLElement) {
    choose(value, origin);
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
  function saveCompletedWorkout(startTime: string) {
    try {
      writeEntry({ day, sport, startedAt: enteredWorkoutStart(day, startTime) });
      refresh();
      setMessage(sport + ' saved.');
      completionFeedback();
    } catch (error) { setMessage(error instanceof RangeError ? error.message : 'Could not save this workout. Try again.'); }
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
    if (!workoutSports.includes(sport) || note.length > 500) return;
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

  const moveCommitments = newDay ? workoutCommitments(newDay, today, personalEvents.events, dancePlan) : [];
  const isToday = view === 'Today';
  const completedHistory = useMemo(() => completedWorkoutHistory(mergeMatchedWorkouts([
    ...new Map([...olderImports.page.entries.filter(entry => entry.sport !== folkDance), ...entries].map(entry => [entry.id, entry])).values(),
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
    origin={historical && summaryOrigin.current?.id === item.draft.id ? summaryOrigin.current.rect : undefined}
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
  if ((view === 'Gym' || view === 'Workout setup') && activeDance) return <StrengthShell back={training}>
    <h1>Workout unavailable</h1><button type="button" className="strength-next" onClick={() => navigate('Calendar')}>Open Calendar</button>
  </StrengthShell>;
  if (view === 'Gym' && owner && !activeSession && gymWorkout.ready) return <StrengthShell back={training}
    footer={<button type="button" className="strength-next" onClick={() => startStrengthSetup()}>Start Workout</button>}>
    <h1>Strength training</h1>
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
          aria-current={view === 'Settings' ? 'page' : undefined} onClick={event => {
            if (view !== 'Settings' || section) pageOrigin.current = event.currentTarget.getBoundingClientRect();
            navigate('Settings');
          }}>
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
    </section>

    <div ref={page} data-section={section} className={'dashboard view-' + view.toLowerCase()}>
      {(trainingHome || strength) && (activeSession || gymWorkout.error) && <section className="card strength-programs">
        {activeSession && <button type="button" className="goal-add" onClick={() => navigate('Gym')}>Resume workout</button>}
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
        <li>{shortcut('Exercise library', { view: 'Training', section: 'library' })}</li>
      </ul></nav>}
      {trainingHome && shortcut('Together', { view: 'Together' }, 'card training-together-tile')}
      {isToday && !section && session.onboarding && session.userId && <FirstRun key={session.userId} owner={session.userId} />}
      {view === 'Calendar' && <MonthCalendar day={day} today={today} entries={visibleEntries} dancePlan={dancePlan} personalEvents={personalEvents.events}
        onChoose={choose} onOpenDay={openDay} />}
      {isToday && <TodayDashboard compact={compact} section={routes.destination.section}
        dayline={(tiles, defaultLayout) => <Dayline owner={session.userId} rotationRevision={gymWorkout.lastFinished?.draft.gymFinish === 'advanced' ? gymWorkout.lastFinished.draft.id : undefined}
          startProgram={() => startStrengthSetup()} tiles={tiles} showWeek={defaultLayout} today={today} timeZone={session.timeZone}
          entries={entries}
          events={personalEvents.events} active={activeSession} ready={gymWorkout.ready && !gymWorkout.saving && !activeDance}
          scheduleKnown={!!activePlan.plan || !session.authenticated} error={gymWorkout.error}
          upcoming={entries.filter(entry => entry.planned && entry.day > today && entry.id !== activeSource?.entryId).sort((a, b) => a.day.localeCompare(b.day))[0]}
          weeklyCount={completed.length} weeklySets={gymEntries.filter(entry => weekKeys.includes(entry.day)).reduce((sum, entry) => sum + (entry.gym?.setCount ?? 0), 0)}
          start={startFromRow} resume={() => navigate('Gym')} details={openDetails} calendar={showCalendar} />}
        openSettings={() => { setSettingsQuery(''); routes.navigate({ view: 'Settings', section: 'appearance' }); }} weigh={origin => openWeight.current?.(origin)} panels={{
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
            <button className="goal-add" type="button" onClick={event => openDetails(entry.id, event.currentTarget)}>Details</button></li>)}</ul>
          : <p className="empty">No completed workouts yet.</p>}
        {(historyLimit < completedHistory.length || session.strengthSync && archiveCursor !== null || olderImports.hasMore) &&
          <button type="button" className="goal-add" onClick={() => void earlierWorkouts()}>Show earlier workouts</button>}
        {historyNoticeText && <p role="status">{historyNoticeText}</p>}
        {duplicate.some(entry => entry.sport !== folkDance) && <details><summary>Workouts needing review</summary><ul className="session-list">{duplicate.filter(entry => entry.sport !== folkDance).map(entry =>
          <li key={entry.id}>{entry.cloudTitle}<button type="button" className="goal-add" onClick={event => openDetails(entry.id, event.currentTarget)}>Details</button></li>)}</ul></details>}
      </section>}
      {view === 'Progress' && section === 'weight' && <WeightHistory week={week} imported={imported.weights} bodyFat={imported.bodyFat} />}
      {trainingHome && <LatestWorkout entries={entries} today={today} archive={olderImports} owner={session.userId} historyReady={imported.loaded || !session.intervalsConfigured} notice={historyNotice}
        renderRecord={entry => {
          const item = gymWorkout.history.find(row => gymHistoryId(row.draft.id) === entry.id);
          return item && <RecordedWorkoutDetails session={item} workout={gymWorkout} owner={session.userId} />;
        }} />}
      {strength && <nav className="card" aria-label="Training setup"><ul className="workspace-links">
        <li>{shortcut('Training setup', { view: 'Training', section: 'training-profile' })}</li>
        {strength && <li>{shortcut('Gym profiles', { view: 'Training', section: 'gym-profiles' })}</li>}
        {strength && <li>{shortcut('Exercise library', { view: 'Training', section: 'library' })}</li>}
      </ul></nav>}
      {strength && !compact && <GymTemplateManager />}
      {view === 'Training' && section === 'gym-profiles' && <div className="card"><GymProfiles /></div>}
      {strength && <StrengthPrograms owner={session.userId} online={account.online} readOnly={false}
        plannerContext={{ today, preferences: account.trainingPreferences, history: gymWorkout.history.map(item => item.draft),
          imported: imported.workouts.filter(item => item.sport !== 'FOLK_DANCE'), wellness: imported.today,
          approved: activePlan.plan?.sessions ?? [], journal: journalEntries.filter(item => item.sport !== folkDance) }} starting={gymWorkout.saving}
        recentRotationAdvance={gymWorkout.lastFinished?.draft.gymFinish === 'advanced' ? gymWorkout.lastFinished.draft.id : undefined}
        startWorkout={gymWorkout.ready && !gymWorkout.active.length ? () => startStrengthSetup() : undefined} />}
      {view === 'Training' && section === 'library' && <ExerciseLibrary owner={session.userId ?? 'local'} recent={gymWorkout.history.map(item => item.draft)}
        selected={routes.destination.exercise} navigate={routes.navigate} />}
      {strength && session.authenticated && <EngineReview online={account.online} revision={activePlan.plan?.revisionId}
        strengthRevision={gymWorkout.lastFinished?.draft.id + '/' + (gymWorkout.lastFinished?.draft.gymFinish ?? '')}
        changed={activePlan.refresh} />}
      {view === 'Training' && section === 'training-profile' && <TrainingProfile readOnly={compact} />}
      {view === 'Settings' && <Settings account={account} navigate={(destination, origin) => {
        pageOrigin.current = origin.getBoundingClientRect(); routes.navigate(destination);
      }}
        section={section} query={settingsQuery} setQuery={setSettingsQuery} today={today} timeZone={session.timeZone} />}
      {view === 'Together' && <Together authenticated={session.authenticated} owner={session.userId}
        friendships={session.betaEnabled === true} />}
      {view === 'Calendar' && <section ref={calendarDetail} className="card training" id="calendar-day-detail" aria-labelledby="training-title">
        <div className="tile-heading">
          <h2 id="training-title" ref={dayHeading} tabIndex={-1}>
            {selected.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
          </h2>
        </div>
        {dayHasDance && <ul className="session-list calendar-dance"><li>
          <div className="session-copy"><strong>{folkDance}</strong><small>Calendar event</small></div>
        </li></ul>}
        {activeDance && <p className="schedule-conflict">A previous folk dance recording is still open.{' '}
          <button type="button" className="goal-add" disabled={gymWorkout.saving}
            onClick={() => { if (window.confirm('Close the previous folk dance recording?')) gymWorkout.discard(activeDance, () => {}); }}>Close recording</button>
        </p>}
        {daily.length ? <ul className="session-list">{daily.map(entry =>
          <li key={entry.id} data-status={workoutStatus(entry)}><div className="session-copy"><strong>{entry.cloudTitle || entry.sport}</strong>
            <small className="session-state">{isActiveEntry(entry) ? 'In progress' : calendarWorkoutStatus(entry, today)}
              {entry.completionRatio !== undefined ? ' · ' + completionPercent(entry.completionRatio) + '% of planned time'
                : entry.cloud && !entry.skipped ? ' · approved plan' : entry.cloudSessionId && !entry.skipped ? ' · matched' : ''}
            </small>
            {entry.planned && entry.scheduledTime && <time>{entry.scheduledTime}</time>}
            {entry.note && <p className="session-note">{entry.note}</p>}</div>
            <div className="session-actions">
              <button type="button" aria-haspopup={entry.gym ? undefined : 'dialog'} onClick={event => openDetails(entry.id, event.currentTarget)}>Details</button>
              {(isActiveEntry(entry) || entry.planned && entry.day === today) && <button type="button"
                disabled={!gymWorkout.ready || gymWorkout.saving || !!activeDance || (!!activeSession && !isActiveEntry(entry))}
                onClick={() => startFromRow(entry)}>{isActiveEntry(entry) ? 'Resume' : 'Start'}</button>}
              {!entry.cloud && !entry.imported && !entry.gym && !isActiveEntry(entry) && <>
              {entry.planned && entry.day <= today && <button type="button"
                onClick={event => completeWorkout(entry, event.currentTarget.closest('li'))}>Mark as done</button>}
              {entry.planned && <button type="button" aria-haspopup="dialog" onClick={event => {
                editOrigin.current = event.currentTarget;
                setNewDay('');
                setMoveError('');
                setMoving(entry);
              }}>Move</button>}
              {entry.planned && <button type="button" onClick={() => skipWorkout(entry)}>Skip</button>}
              {(!compact || entry.skipped) && !entry.planned && <button type="button" onClick={() => restoreWorkout(entry)}>Set to scheduled</button>}
              {(!compact || (!entry.planned && !entry.skipped)) &&
                <button type="button" aria-haspopup="dialog" onClick={event => {
                  editOrigin.current = event.currentTarget; setEditError(''); setEditing(entry);
                }}>Edit workout</button>}
              {!compact && <button aria-label={'Remove ' + entry.sport + (entry.planned ? ' from schedule' : '')} onClick={() => remove(entry)}>Remove</button>}
              </>}
            </div>
          </li>)}</ul> :
          day < oldestWorkout ? <p className="empty">No saved workouts for this date.</p> :
          day <= today ? <p className="empty">{historyNotice || 'No sessions logged for this day.'}</p> :
          !dayHasDance && <p className="empty">No sessions scheduled for this day.</p>}
        {!compact && day >= oldestWorkout && day <= today &&
          <WorkoutLogForm sport={sport} onSportChange={setSport} onSubmit={saveCompletedWorkout} />}
        <p className="status" role="status">{message || activePlan.error || (session.intervalsConfigured && imported.failed && 'Imported workouts could not be refreshed.')}</p>
        <PersonalEvents day={day} {...personalEvents} onChoose={choose} readOnly={compact} />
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
          {workoutSports.map(name => <option key={name}>{name}</option>)}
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
    {(view === 'Calendar' || syncStatus === 'Sync failed') && <footer role="status">{syncStatus}</footer>}
  </main>;
}

const GymEngineLab = lazy(() => import('./training/programs/GymEngineLab'));
createRoot(document.getElementById('root')!).render(
  <AccountGate>{(account, session) => location.pathname === '/internal/gym-engine'
    ? <Suspense fallback={<main className="app-shell"><p>Opening Engine Lab…</p></main>}><GymEngineLab /></Suspense>
    : <App key={session.userId ?? 'local'} account={account} session={session} />}</AccountGate>,
);
registerOfflineShell();
