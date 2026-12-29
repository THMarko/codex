import { useEffect, useRef, useState } from 'react';
import { GlassDialog, closeGlassDialog, openGlassDialog } from './ui/Glass';
import { generateWorkoutPlan } from './forthEngine';
import { addLocalDays, dateKey, readDancePlan } from './journal';
import { readPersonalEvents } from './PersonalEvents';
import { readTrainingProfile } from './planningProfile';
import { readGoals } from './trainingGoalsData';
import { isPlanApproved, readEntries, saveApprovedPlan } from './trainingJournal';
import CloudTrainingPlan from './training/CloudTrainingPlan';
import type { ActivePlan } from './training/activePlan';

const dateLabel = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' });
const fullDate = new Intl.DateTimeFormat('en-GB', { dateStyle: 'full', timeZone: 'UTC' });
const explanations = {
  'pool-required': 'Add swimming pool access in Training setup.',
  'stationary-bike-required': 'Add a stationary bike in Training setup.',
  'no-dance-booked': 'No folk dance dates are booked in this period.',
  'no-availability': 'Choose available days in Training setup.',
  'calendar-full': 'Your available days are already booked.',
  'allocated-to-other-goals': 'The available slots went to other goals.',
};

function readPlanInputs() {
  const now = new Date();
  const today = dateKey(now);
  const lastRelevantDay = dateKey(addLocalDays(now, 15));
  const inRange = ({ day }: { day: string }) => day >= today && day <= lastRelevantDay;
  const savedProfile = readTrainingProfile();
  const profile = savedProfile && {
    ...savedProfile, availability: savedProfile.availability.map(({ weekday }) => ({ weekday })),
  };
  const goals = readGoals();
  const entries = readEntries().filter(inRange);
  const personalEvents = readPersonalEvents().filter(inRange);
  const dance = readDancePlan();
  const danceDates = Array.from(dance.dates).filter(([day]) => inRange({ day })).sort(([a], [b]) => a.localeCompare(b));
  const dancePlan = { defaults: dance.defaults, dates: new Map(danceDates) };
  const data = { today, profile, goals, entries, personalEvents, dancePlan };
  const signature = JSON.stringify({ ...data, dancePlan: { defaults: dance.defaults, dates: danceDates } });
  return { data, signature };
}

function createDraft(inputs: ReturnType<typeof readPlanInputs>) {
  return {
    id: crypto.randomUUID(), signature: inputs.signature,
    goals: inputs.data.goals, plan: generateWorkoutPlan(inputs.data),
  };
}

export default function TrainingPlan({ onApproved, cloudAuthenticated, activePlan, activePlanError, completedPlans, today, onOpenCalendar, readOnly = false }: {
  onApproved: () => void; cloudAuthenticated: boolean;
  activePlan: ActivePlan | null; activePlanError: string; completedPlans: ReadonlySet<string>; today: string; onOpenCalendar: (day: string) => void; readOnly?: boolean;
}) {
  return cloudAuthenticated ? <CloudTrainingPlan onApproved={onApproved}
    published={activePlan} readError={activePlanError} completedPlans={completedPlans} today={today} onOpenCalendar={onOpenCalendar} readOnly={readOnly} />
    : readOnly ? null : <LocalTrainingPlan onApproved={onApproved} />;
}

function LocalTrainingPlan({ onApproved }: { onApproved: () => void }) {
  const [draft, setDraft] = useState<ReturnType<typeof createDraft> | null>(null);
  const [pageMessage, setPageMessage] = useState('');
  const [dialogMessage, setDialogMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const approvalInProgress = useRef(false);

  useEffect(() => {
    if (draft) openGlassDialog(dialog.current);
  }, [draft]);

  function generate() {
    setPageMessage('');
    setDialogMessage('');
    try { setDraft(createDraft(readPlanInputs())); }
    catch { setPageMessage('Could not read your planning data. Check your Training setup and try again.'); }
  }

  async function approve() {
    if (!draft?.plan.workouts.length || approvalInProgress.current) return;
    const reviewed = draft;
    approvalInProgress.current = true;
    setBusy(true);
    function commit() {
      if (isPlanApproved(reviewed.id)) return true;
      const inputs = readPlanInputs();
      if (inputs.signature !== reviewed.signature) {
        setDraft(createDraft(inputs));
        setDialogMessage('Your planning data changed. Review the updated proposal before approving.');
        return false;
      }
      saveApprovedPlan(reviewed.id, reviewed.plan.workouts);
      return true;
    }
    try {
      const saved = navigator.locks ? await navigator.locks.request('forth-approve-plan', commit) : commit();
      if (!saved) return;
      onApproved();
      setPageMessage(reviewed.plan.workouts.length + (reviewed.plan.workouts.length === 1
        ? ' workout added to Calendar.' : ' workouts added to Calendar.'));
      void closeGlassDialog(dialog.current);
    } catch { setDialogMessage('Could not save the plan. Try approving it again.'); }
    finally {
      approvalInProgress.current = false;
      setBusy(false);
    }
  }

  const plan = draft?.plan;
  const goalNames = new Map(draft?.goals.map(goal => [goal.id, goal.name]));
  return <section className="card training-plan" aria-labelledby="training-plan-title">
    <div className="tile-heading">
      <h2 id="training-plan-title">Local training plan (Engine 1)</h2>
      <button type="button" className="primary" aria-haspopup="dialog" onClick={generate}>Generate plan</button>
    </div>
    <p className="status" role="status">{pageMessage}</p>
    <GlassDialog ref={dialog} className="history-dialog plan-preview" aria-labelledby="plan-preview-title"
      onCancel={event => { if (approvalInProgress.current) event.preventDefault(); }} onClose={() => setDraft(null)}>
      <h2 id="plan-preview-title">Training plan preview</h2>
      {plan && <>
        <p className="plan-period">{dateLabel.formatRange(Date.parse(plan.start), Date.parse(plan.end))}</p>
        {dialogMessage && <p className="plan-warning" role="status">{dialogMessage}</p>}
        {plan.missing.length > 0 && <ul className="plan-issues">
          {plan.missing.includes('training-profile') && <li>Complete Training setup to add your availability.</li>}
          {plan.missing.includes('sport-goals') && <li>Add at least one sport goal.</li>}
        </ul>}
        {plan.planningNotes && <section className="plan-note">
          <h3>Planning notes to review</h3><p>{plan.planningNotes}</p>
        </section>}
        {plan.workouts.length > 0 && <ul className="plan-workouts">
          {plan.workouts.map(workout => <li key={workout.day}>
            <div className="tile-heading">
              <strong>{workout.sport}</strong>
              <time dateTime={workout.day}>{fullDate.format(Date.parse(workout.day))}</time>
            </div>
            <p>{workout.goalIds.map(id => goalNames.get(id)).filter(Boolean).join(' · ')}</p>
            <small>{workout.reason.priority} priority · {workout.reason.existingWorkouts} existing and {workout.reason.previouslyProposed} earlier proposed for this sport</small>
            {workout.reason.nearbyDance.length > 0 && <small>Nearby folk dance: {workout.reason.nearbyDance.map(day => dateLabel.format(Date.parse(day))).join(', ')}</small>}
            {workout.reason.nearbyWorkouts.length > 0 && <small>Nearby workout: {workout.reason.nearbyWorkouts.map(day => dateLabel.format(Date.parse(day))).join(', ')}</small>}
          </li>)}
        </ul>}
        {!plan.missing.length && !plan.workouts.length && <p className="empty">No new workouts proposed for these dates.</p>}
        {!plan.missing.length && plan.goalSummary.length > 0 && <section className="plan-goal-summary">
          <h3>Goal coverage</h3>
          <ul>{plan.goalSummary.map(group => <li key={group.sport}>
            <strong>{group.sport}</strong>
            <span>{group.existing} existing · {group.proposed} proposed</span>
            {group.limitation && <small>{explanations[group.limitation]}</small>}
          </li>)}</ul>
        </section>}
        <div className="weight-actions">
          <button type="button" autoFocus disabled={busy} onClick={() => void closeGlassDialog(dialog.current)}>
            {plan.workouts.length ? 'Cancel' : 'Close'}
          </button>
          {plan.workouts.length > 0 && <button type="button" className="primary" disabled={busy} onClick={approve}>Approve plan</button>}
        </div>
      </>}
    </GlassDialog>
  </section>;
}
