import { useEffect, useRef, useState, type FormEvent } from 'react';
import { GlassCheck, GlassDialog, closeGlassDialog, openGlassDialog } from '../ui/Glass';
import type { PlanRequest, buildPlan } from '../../apps/backend/src/plans';
import type { Step } from '../../packages/engine-core/src/workouts';
import { addLocalDays, dateKey, readDancePlan, weekdays } from '../journal';
import { readPersonalEvents } from '../PersonalEvents';
import { readTrainingProfile } from '../planningProfile';
import { readGoals } from '../trainingGoalsData';
import { readEntries } from '../trainingJournal';
import { cloudEntryId } from './sessionHistory';
import { planSportLabels as sports, type ActivePlan } from './activePlan';
import { userStorageChanged } from '../sync/storage';
import { request } from '../account/api';

type PlanSport = PlanRequest['goals'][number]['sport'];
type Preview = Awaited<ReturnType<typeof buildPlan>>;
const priorities = { High: 5, Medium: 3, Low: 1 };

async function api<T>(path: string, data: object): Promise<T> {
  const response = await request(`/api/${path}`, {
    credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(45_000),
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload?.error?.message ?? 'FORTH could not complete the request.');
  return payload as T;
}

function planningContext() {
  const profile = readTrainingProfile();
  const today = new Date();
  const start = dateKey(today);
  const end = dateKey(addLocalDays(today, 15));
  const inRange = (day: string) => day >= start && day <= end;
  const dance = readDancePlan();
  const goals = readGoals().flatMap(goal => {
    const sport = (Object.keys(sports) as PlanSport[]).find(key => sports[key] === goal.sport);
    if (sport === 'POOL_SWIM' && !profile?.equipment.includes('pool')) return [];
    if (sport === 'BIKE_INDOOR' && !profile?.equipment.includes('stationary-bike')) return [];
    return sport ? [{ id: goal.id, sport, priority: priorities[goal.priority], eventDate: goal.eventDate, focus: goal.focus }] : [];
  });
  return {
    goals, availability: profile?.availability.map(({ weekday }) => ({ weekday })) ?? [],
    recurringDanceWeekdays: dance.defaults.map(day => weekdays.indexOf(day) + 1),
    danceOverrides: [...dance.dates].filter(([day]) => inRange(day)).map(([date, scheduled]) => ({ date, scheduled })),
    blockedDates: [...new Set([
      ...readPersonalEvents().map(event => event.day),
      ...readEntries().filter(entry => entry.planned && !entry.skipped).map(entry => entry.day),
    ].filter(inRange))].sort(),
  };
}

function printableError(error: unknown) {
  return error instanceof Error ? error.message : 'FORTH could not complete the request.';
}

export function SegmentList({ steps }: { steps: readonly Step[] }) {
  return <ul>{steps.map(step => <li key={step.id}>{step.kind === 'REPEAT'
    ? <>{step.count} repeats<SegmentList steps={step.children} /></>
    : <>{step.role.toLowerCase()} · {step.end.by === 'DISTANCE' ? `${step.end.meters} m`
      : step.end.by === 'TIME' ? `${step.end.seconds / 60} min` : 'Open duration'}</>}</li>)}</ul>;
}

export default function CloudTrainingPlan({ onApproved, published, readError, completedPlans, today, onOpenCalendar, readOnly = false }: {
  onApproved: () => void; published: ActivePlan | null; readError: string; completedPlans: ReadonlySet<string>; today: string; onOpenCalendar: (day: string) => void; readOnly?: boolean;
}) {
  const [preview, setPreview] = useState<{ plan: Preview; inputs: PlanRequest; revisionId: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [context, setContext] = useState<ReturnType<typeof planningContext> | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const running = useRef(false);

  useEffect(() => {
    const refresh = () => {
      try { setContext(planningContext()); }
      catch { setMessage('Check the goals and availability saved in Training setup.'); }
    };
    refresh();
    window.addEventListener(userStorageChanged, refresh);
    return () => window.removeEventListener(userStorageChanged, refresh);
  }, []);

  useEffect(() => { if (preview) openGlassDialog(dialog.current); }, [preview]);

  async function perform(operation: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setMessage('');
    try { await operation(); }
    catch (error) { setMessage(printableError(error)); }
    finally { setBusy(false); running.current = false; }
  }

  function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void perform(async () => {
      const setup = planningContext();
      const routine = [...new Set(setup.goals.map(goal => goal.sport))].flatMap(sport => {
        const count = Number(form.get(`${sport}-count`));
        if (!count) return [];
        const minutes = Number(form.get(`${sport}-minutes`));
        return [{ sport, count, minutes, ...(sport === 'RUN_OUTDOOR' ? {
          warmup: Number(form.get('run-warmup')), cooldown: Number(form.get('run-cooldown')), maxMeters: Number(form.get('run-distance')),
        } : {}) }];
      });
      const inputs = { ...setup, routine, weeklyMinutes: Number(form.get('cap')),
        confirmed: form.has('confirmed'), restriction: form.has('restriction') };
      if (!routine.length) throw new Error('Enter at least one familiar session and its weekly frequency.');
      if (!setup.availability.length) throw new Error('Add available days in Training setup.');
      const plan = await api<Preview>('plans/preview', { inputs });
      setPreview({ plan, inputs, revisionId: crypto.randomUUID() });
    });
  }

  function approvePlan() {
    const review = preview;
    if (!review?.plan.canApprove) return;
    void perform(async () => {
      const original = Object.fromEntries(Object.keys(planningContext()).map(key => [key, review.inputs[key as keyof PlanRequest]]));
      if (JSON.stringify(planningContext()) !== JSON.stringify(original)) throw new Error('Training setup changed. Close this preview and generate a new one.');
      await api('plans/approve', { revisionId: review.revisionId, fingerprint: review.plan.fingerprint, inputs: review.inputs });
      void closeGlassDialog(dialog.current);
      onApproved();
      setMessage('Plan approved and saved.');
    });
  }

  const activeSports = [...new Set(context?.goals.map(goal => goal.sport))];
  const sessions = published?.sessions.filter(item => item.status !== 'skipped') ?? [];
  const next = sessions.find(item => item.day >= today && !item.linkedActivityId && !completedPlans.has(cloudEntryId(item.id)));
  const durations = sessions.flatMap(item => item.workout?.durationRangeS ? [item.workout.durationRangeS] : []);
  const plannedMinutes = durations.length === sessions.length && durations.length
    ? [0, 1].map(index => Math.round(durations.reduce((sum, duration) => sum + duration[index], 0) / 60)) : null;
  return <section className="card training-plan" aria-labelledby="cloud-plan-title">
    <h2 id="cloud-plan-title">Two-week training plan</h2>
    {readError && <p role="status">{readError}</p>}
    {!preview && message && <p role="status">{message}</p>}
    {!published && !readError && <p role="status">{navigator.onLine ? 'Loading training plan…' : 'No training plan saved on this device.'}</p>}
    {published?.revisionId && (sessions.length > 0 ? <>
      <p>{sessions.length} {sessions.length === 1 ? 'workout' : 'workouts'} in the approved plan
        {plannedMinutes && <> · {plannedMinutes[0] === plannedMinutes[1] ? plannedMinutes[0] : plannedMinutes.join('–')} min planned</>}</p>
      <button type="button" className="feature-shortcut"
        onClick={() => onOpenCalendar((next ?? sessions[sessions.length - 1]).day)}>Open plan in Calendar</button>
    </> : <p>No scheduled workouts in the approved plan.</p>)}
    {readOnly && published && !published.revisionId && <p>No approved training plan yet.</p>}
    {!readOnly && published && !published.revisionId && context && (activeSports.length ? <details className="disclosure">
      <summary>Set up a plan</summary>
      <form className="cloud-plan-form" onSubmit={generate}>
      <p>Enter only workouts you already do comfortably. The plan uses your saved goals and available days.</p>
      {activeSports.map(sport => <fieldset key={sport}>
        <legend>{sport === 'STRENGTH' ? 'Familiar core routine' : sports[sport]}</legend>
        <label>Sessions per week<input name={`${sport}-count`} type="number" min="0" max="7" /></label>
        <label>Minutes per session<input name={`${sport}-minutes`} type="number" min="1" max="720" /></label>
        {sport === 'RUN_OUTDOOR' && <>
          <label>Warm-up minutes<input name="run-warmup" type="number" min="1" /></label>
          <label>Cool-down minutes<input name="run-cooldown" type="number" min="1" /></label>
          <label>Maximum familiar session distance (m)<input name="run-distance" type="number" min="1" max="100000" /></label>
        </>}
      </fieldset>)}
      <label>Maximum familiar training minutes per week<input name="cap" type="number" min="1" max="3600" required /></label>
      <label className="cloud-plan-check"><GlassCheck name="restriction" /> I have a current restriction affecting training</label>
      <label className="cloud-plan-check"><GlassCheck name="confirmed" required /> I confirm these are my current routine and limits</label>
      <button type="submit" className="primary" disabled={busy}>Generate plan</button>
      </form>
    </details> : <p>Add a sport goal and the required equipment access to generate a plan.</p>)}
    {!readOnly && <GlassDialog ref={dialog} className="history-dialog plan-preview" aria-labelledby="cloud-plan-preview" onClose={() => setPreview(null)}
      onCancel={event => { if (busy) event.preventDefault(); }}>
      <h2 id="cloud-plan-preview">Training plan preview</h2>
      {preview && <>
        <p>{preview.plan.startDate} to {preview.plan.endDate}</p>
        {preview.plan.recoveryGuard.state === 'LIMITED_DATA' && <p>Recovery data is limited. The proposal uses your familiar routine.</p>}
        {preview.plan.recoveryGuard.state === 'STOP_REVIEW' && <p>Review your current restriction before approving a plan.</p>}
        {preview.plan.status === 'BUDGET_EXHAUSTED' && <p>The search reached its limit. The sessions shown passed the calendar and training checks.</p>}
        {message && <p role="status">{message}</p>}
        {!preview.plan.sessions.length && <p>No sessions fit the current routine, history and calendar.</p>}
        <ul className="plan-workouts">{preview.plan.sessions.map(session => <li key={session.candidateId}>
          <strong>{sports[session.workout.sport]}</strong> <time dateTime={session.date}>{session.date}</time>
          <SegmentList steps={session.workout.steps} />
        </li>)}</ul>
        <div className="weight-actions">
          <button type="button" disabled={busy} onClick={() => void closeGlassDialog(dialog.current)}>Close</button>
          {preview.plan.canApprove && <button type="button" className="primary" disabled={busy} onClick={approvePlan}>Approve plan</button>}
        </div>
      </>}
    </GlassDialog>}
  </section>;
}
