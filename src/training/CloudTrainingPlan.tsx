import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { PlanRequest, buildPlan } from '../../apps/backend/src/plans';
import type { Step } from '../../packages/engine-core/src/workouts';
import { addLocalDays, dateKey, readDancePlan, weekdays } from '../journal';
import { readPersonalEvents } from '../PersonalEvents';
import { readTrainingProfile } from '../planningProfile';
import { readGoals } from '../trainingGoalsData';
import { readEntries } from '../trainingJournal';
import { planSportLabels as sports, type ActivePlan } from './activePlan';

type PlanSport = PlanRequest['goals'][number]['sport'];
type Preview = Awaited<ReturnType<typeof buildPlan>>;
const priorities = { High: 5, Medium: 3, Low: 1 };

async function api<T>(path: string, data: object): Promise<T> {
  const response = await fetch(`/api/${path}`, {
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
    return sport ? [{ id: goal.id, sport, priority: priorities[goal.priority] }] : [];
  });
  return {
    goals, availability: profile?.availability ?? [],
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

function SegmentList({ steps }: { steps: readonly Step[] }) {
  return <ul>{steps.map(step => <li key={step.id}>{step.kind === 'REPEAT'
    ? <>{step.count} repeats<SegmentList steps={step.children} /></>
    : <>{step.role.toLowerCase()} · {step.end.by === 'DISTANCE' ? `${step.end.meters} m`
      : step.end.by === 'TIME' ? `${step.end.seconds / 60} min` : 'Open duration'}</>}</li>)}</ul>;
}

export default function CloudTrainingPlan({ onApproved, exportConfigured, published, readError }: {
  onApproved: () => void; exportConfigured: boolean; published: ActivePlan | null; readError: string;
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
    window.addEventListener('storage', refresh);
    window.addEventListener('forth-training-setup-changed', refresh);
    window.addEventListener('forth-training-goals-changed', refresh);
    return () => {
      window.removeEventListener('storage', refresh);
      window.removeEventListener('forth-training-setup-changed', refresh);
      window.removeEventListener('forth-training-goals-changed', refresh);
    };
  }, []);

  useEffect(() => { if (preview && !dialog.current?.open) dialog.current?.showModal(); }, [preview]);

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
      dialog.current?.close();
      onApproved();
      setMessage('Plan approved and saved.');
    });
  }

  const activeSports = [...new Set(context?.goals.map(goal => goal.sport))];
  return <section className="card training-plan" aria-labelledby="cloud-plan-title">
    <h2 id="cloud-plan-title">Two-week training plan</h2>
    {readError && <p role="status">{readError}</p>}
    {!preview && message && <p role="status">{message}</p>}
    {published?.revisionId && <>
      <ul className="plan-workouts">{published.sessions.map(session => <li key={session.id}>
        <strong>{sports[session.sport]}</strong> <time dateTime={session.day}>{session.day}</time>
      </li>)}</ul>
      {exportConfigured && <button className="cloud-plan-export" disabled={busy} onClick={() => void perform(async () => {
        const result = await api<{ count?: number }>('intervals/export', { revisionId: published.revisionId });
        setMessage(result.count === undefined ? 'This revision has already been exported.' : `${result.count} workouts sent to the Intervals.icu calendar.`);
      })}>Send approved runs to Intervals.icu</button>}
    </>}
    {published && !published.revisionId && (activeSports.length ? <form className="cloud-plan-form" onSubmit={generate}>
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
      <label className="cloud-plan-check"><input name="restriction" type="checkbox" /> I have a current restriction affecting training</label>
      <label className="cloud-plan-check"><input name="confirmed" type="checkbox" required /> I confirm these are my current routine and limits</label>
      <button type="submit" className="primary" disabled={busy}>Generate plan</button>
    </form> : <p>Add a supported goal and any required equipment access in Training setup.</p>)}
    <dialog ref={dialog} className="history-dialog plan-preview" aria-labelledby="cloud-plan-preview" onClose={() => setPreview(null)}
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
          <button type="button" disabled={busy} onClick={() => dialog.current?.close()}>Close</button>
          {preview.plan.canApprove && <button type="button" className="primary" disabled={busy} onClick={approvePlan}>Approve plan</button>}
        </div>
      </>}
    </dialog>
  </section>;
}
