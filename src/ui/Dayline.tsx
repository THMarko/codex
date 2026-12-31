import { useEffect, useState, type ReactNode } from 'react';
import { readHabits, setHabitChecked } from '../habits';
import { readSupplements, setSupplementTaken } from '../Supplements';
import type { TrainingEntry } from '../journal';
import type { PersonalEvent } from '../PersonalEvents';
import type { LocalWorkout } from '../training/programs/GymWorkout';
import { workoutStart } from '../training/latestWorkout';
import { userStorageChanged } from '../sync/storage';
import { completionFeedback } from './motion';
import type { Tile } from './TodayDashboard';
import { dateKeyInTimeZone, folkDance } from '../journal';
import type { StrengthRotation } from '../../packages/user-sync/src/strengthProgram';
import { cachedGymPrograms, cacheGymPrograms, readRotation } from '../training/programs/programApi';
import './dayline.css';

type Row = { id: string; title: string; detail: string; time?: string; done?: boolean; action?: ReactNode; active?: boolean };
type Props = {
  owner: string | null; startProgram: (rotation: StrengthRotation) => void; rotationRevision?: string;
  tiles: readonly Tile[]; showWeek: boolean; today: string; timeZone?: string; entries: TrainingEntry[]; events: PersonalEvent[]; active?: LocalWorkout;
  upcoming?: TrainingEntry; ready: boolean; scheduleKnown: boolean; error: string; weeklyCount: number; weeklySets: number;
  start: (entry?: TrainingEntry) => void; resume: () => void; details: (id: string, origin?: HTMLElement) => void;
  calendar: (date: string) => void;
};

export default function Dayline({ owner, startProgram, rotationRevision, tiles, showWeek, today, timeZone, entries, events, active, upcoming, ready, scheduleKnown, error,
  weeklyCount, weeklySets, start, resume, details, calendar }: Props) {
  const [checklist, setChecklist] = useState<{ habits: ReturnType<typeof readHabits>; products: ReturnType<typeof readSupplements> }>({ habits: [], products: [] });
  const showWorkouts = tiles.includes('workout');
  const hasChecklist = tiles.includes('habits') || tiles.includes('supplements');
  const visibleActive = showWorkouts ? active : undefined;
  const [rotation, setRotation] = useState(() => owner ? cachedGymPrograms(owner).rotation : null);
  useEffect(() => {
    if (!owner || !showWorkouts) return;
    const currentOwner = owner;
    const lifetime = new AbortController();
    let generation = 0;
    async function refresh() {
      const request = ++generation;
      if (!navigator.onLine) return;
      try {
        const value = await readRotation(currentOwner, AbortSignal.any([lifetime.signal, AbortSignal.timeout(15000)]));
        if (lifetime.signal.aborted || request !== generation) return;
        cacheGymPrograms(currentOwner, value);
        setRotation(value);
      } catch { /* The last saved program remains available offline. */ }
    }
    setRotation(cachedGymPrograms(owner).rotation);
    void refresh();
    window.addEventListener('online', refresh, { signal: lifetime.signal });
    return () => lifetime.abort();
  }, [owner, rotationRevision, showWorkouts]);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    if (!hasChecklist) return;
    function refresh() {
      try { setChecklist({ habits: readHabits(today), products: readSupplements(today) }); setNotice(''); }
      catch { setNotice('Could not read your checklist.'); }
    }
    refresh();
    window.addEventListener(userStorageChanged, refresh);
    return () => window.removeEventListener(userStorageChanged, refresh);
  }, [today, hasChecklist]);
  const clock = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const rows: Row[] = [];
  const dateFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const activeSource = visibleActive?.draft.gymWorkout;
  const scheduledId = activeSource?.mode === 'scheduled' ? activeSource.schedule.entryId : undefined;
  const activeRow = entries.find(entry => entry.id === scheduledId);
  const workouts = (tiles.includes('workout') ? entries : []).filter(entry => !entry.skipped && entry.day === today && entry.id !== scheduledId && !(scheduledId && entry.cloudSessionId && scheduledId === 'cloud-plan/' + entry.cloudSessionId));
  const carried = visibleActive && dateKeyInTimeZone(new Date(visibleActive.draft.startedAt), timeZone) < today;
  if (visibleActive) rows.push({ id: 'active', title: visibleActive.draft.title, detail: carried ? 'In progress · Started ' + dateFormat.format(Date.parse(dateKeyInTimeZone(new Date(visibleActive.draft.startedAt), timeZone))) : 'In progress', active: true,
    time: carried ? undefined : activeRow?.scheduledTime ?? clock.format(new Date(visibleActive.draft.startedAt)), action: <button onClick={resume}>Resume</button> });
  for (const entry of workouts) {
    const timestamp = workoutStart(entry);
    rows.push({ id: entry.id, title: entry.cloudTitle || entry.sport, detail: entry.planned ? 'Planned workout' : (entry.completionRatio !== undefined || entry.gym?.partial) ? 'Partially completed workout' : 'Completed workout',
      time: entry.planned && entry.scheduledTime ? entry.scheduledTime : timestamp ? clock.format(new Date(timestamp)) : undefined, done: !entry.planned,
      action: entry.planned ? <button disabled={!ready || !!active} onClick={() => start(entry)}>Start</button>
        : <button onClick={event => details(entry.id, event.currentTarget)}>Details</button> });
  }
  const programDay = rotation?.program.draft.days.find(day => day.id.toLowerCase() === rotation.nextDayId);
  if (rotation && programDay && !active && tiles.includes('workout')) rows.push({
    id: 'rotation/' + rotation.program.programId, title: programDay.name, detail: 'Next in ' + rotation.program.draft.name,
    action: <button disabled={!ready} onClick={() => startProgram(rotation)}>Start</button>,
  });
  function check(id: string, title: string, checked: boolean, product: boolean, time?: string, dose?: string) {
    rows.push({ id: (product ? 'product/' : 'habit/') + id, title, detail: product ? dose || 'Supplement' : 'Habit', time, done: checked,
      action: <button role="checkbox" aria-label={title} aria-checked={checked} onClick={() => {
        try {
          if (product) setSupplementTaken(today, id, !checked); else setHabitChecked(today, id, !checked);
          if (!checked) completionFeedback();
        } catch { setNotice('Could not save this check-in.'); }
      }}><span aria-hidden="true">{checked ? '✓' : '○'}</span></button> });
  }
  for (const item of tiles.includes('supplements') ? checklist.products : []) check(item.key, item.name, item.taken, true, item.reminder || undefined, item.stored?.dosage);
  for (const habit of tiles.includes('habits') ? checklist.habits : []) {
    if (habit.id !== 'Supplements' || !checklist.products.length || habit.checked) check(habit.id, habit.name, habit.checked, false);
  }
  for (const event of events.filter(item => tiles.includes('calendar') && item.day === today && item.name.trim().toLowerCase() !== folkDance.toLowerCase())) rows.push({ id: event.id, title: event.name, detail: 'Calendar event' });

  const timed = rows.filter(row => row.time).sort((a, b) => a.time!.localeCompare(b.time!) || a.id.localeCompare(b.id));
  const anytime = rows.filter(row => !row.time && !row.active);
  const next = rows.find(row => row.active) ?? [...timed, ...anytime].find(row => !row.done && row.action);
  function list(items: Row[]) {
    return <ol className="dayline-list">{items.map(row => <li key={row.id} data-next={row === next || undefined} data-done={row.done || undefined}>
      {row.time && <time>{row.time}</time>}
      <div className="dayline-item"><div><small>{row === next && !row.active ? 'Up next · ' : ''}{row.detail}</small><strong>{row.title}</strong></div>{row.action}</div>
    </li>)}</ol>;
  }
  const title = tiles.length === 1
    ? { calendar: 'Calendar', workout: 'Workouts', habits: 'Daily habits', supplements: 'Supplements' }[tiles[0] as 'calendar' | 'workout' | 'habits' | 'supplements']
    : 'Dayline';
  return <section className="dayline" aria-label={title}>
    <header><h2>{title}</h2>{tiles.includes('calendar') && <button onClick={() => calendar(today)}>Open Calendar <span aria-hidden="true">↗</span></button>}</header>
    {tiles.includes('workout') && !active && !programDay && !workouts.some(entry => entry.planned) && <div className="dayline-start">
      <div><small>{workouts.length ? 'Training' : scheduleKnown ? 'Rest day' : 'Training schedule unavailable'}</small>
        <strong>{workouts.length ? 'Another workout' : 'Freestyle workout'}</strong></div>
      <button disabled={!ready} onClick={() => start()}>Start workout</button>
    </div>}
    {showWorkouts && error && <p role="alert">{error}</p>}
    {carried && list(rows.filter(row => row.active))}
    {timed.length > 0 && list(timed)}
    {anytime.length > 0 && <section aria-label="Anytime today"><h3>Anytime today</h3>{list(anytime)}</section>}
    {notice && <p role="alert">{notice}</p>}
    {upcoming && tiles.includes('workout') && <button className="dayline-upcoming" onClick={() => calendar(upcoming.day)}>
      Next workout · {dateFormat.format(Date.parse(upcoming.day))} · {upcoming.cloudTitle || upcoming.sport} ↗</button>}
    {showWeek && <div className="dayline-week"><h3>This week</h3><p>{weeklyCount} {weeklyCount === 1 ? 'workout' : 'workouts'} · {weeklySets} recorded {weeklySets === 1 ? 'set' : 'sets'}</p></div>}
  </section>;
}
