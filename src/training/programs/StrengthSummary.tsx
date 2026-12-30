import { useState } from 'react';
import { compareStrengthSession, strengthFocusGroups, strengthRecoveryConflict, strengthSessionStats } from '../../../packages/engine-core/src/strengthSession';
import { gymSetMetric } from '../../../packages/user-sync/src/gymSet';
import { dateKeyInTimeZone } from '../../journal';
import type { ActivePlan } from '../activePlan';
import type { LocalWorkout, useGymWorkout } from './GymWorkout';
import { GymWorkoutHistory } from './GymWorkoutHistory';
import { ShareGymWorkout } from './GymWorkoutSharing';
import { clearStrengthRun, readStrengthRun, writeStrengthRun } from './strengthRun';
import { formatStrengthTime, StrengthShell } from './strengthUi';

const difficultyLabels = ['Very easy', 'Easy', 'Moderate', 'Hard', 'Very hard'];
const number = new Intl.NumberFormat('en', { maximumFractionDigits: 1 });

function Metric({ name, value }: { name: string; value: string | number }) {
  return <div><dt>{name}</dt><dd>{value}</dd></div>;
}

export function StrengthSummary({ session, workout, owner, resume, saved, plan, today, historical = false }: {
  session: LocalWorkout; workout: ReturnType<typeof useGymWorkout>; owner: string;
  resume: () => void; saved: () => void; plan: ActivePlan | null; today: string; historical?: boolean;
}) {
  const { draft } = session;
  const training = draft.gymWorkout!.training!;
  const [run, setRun] = useState(() => readStrengthRun(owner, draft));
  const pending = run.pending;
  const stats = strengthSessionStats(draft);
  const duration = draft.strengthResult?.durationMs ?? pending?.elapsed;
  const difficulty = draft.strengthResult?.difficulty ?? pending?.difficulty;
  const syncState = workout.pendingByWorkout[draft.id];
  const history = workout.history.map(item => item.draft);
  const comparison = compareStrengthSession(draft, history);
  const schedule = draft.gymWorkout?.mode === 'scheduled' ? draft.gymWorkout.schedule : undefined;
  const performedDay = dateKeyInTimeZone(new Date(draft.startedAt), draft.timeZone);
  const early = schedule?.planRevision && schedule.date > performedDay;
  const conflicting = early && stats.logged > 0 && plan?.sessions.find(row => 'cloud-plan/' + row.id !== schedule.entryId &&
    !row.status && !row.linkedActivityId && row.day >= today && strengthRecoveryConflict({
      day: row.day, sport: row.sport, muscles: strengthFocusGroups(row.workout?.role === 'SUPPORT' ? row.workout.strengthFocus : undefined),
      demanding: row.workout?.demanding === true,
    }, { day: performedDay, muscles: training.muscles, hard: (difficulty ?? 0) >= 4 }));

  function goBack() {
    if (pending && !historical) writeStrengthRun(owner, draft.id, {
      ...run, pending: undefined, elapsed: pending.elapsed, running: pending.resume ? Date.now() : null,
    });
    resume();
  }

  return <StrengthShell step="summary" back={goBack} footer={!historical && pending && <button type="button"
    className="strength-next strength-save" disabled={workout.saving} onClick={() => void workout.finishStrength(session, pending.at,
      { durationMs: pending.elapsed, ...(difficulty ? { difficulty } : {}) }, () => { clearStrengthRun(owner, draft.id); saved(); })}>
    {workout.saving ? 'Saving…' : 'Save Workout'}</button>}>
    <h1>Session complete.</h1>
    <h2>{draft.title}</h2><p>{[...training.muscles, training.mode].join(' · ')}</p>
    <dl className="strength-metrics">
      <Metric name="Duration" value={duration === undefined ? '—' : formatStrengthTime(duration)} />
      <Metric name="Total volume" value={stats.volume === null ? '—' : number.format(stats.volume) + ' kg'} />
      <Metric name="Completed sets" value={stats.planned ? stats.plannedDone + '/' + stats.planned : stats.logged} />
      <Metric name="Exercises" value={stats.exercises.length ? stats.done + '/' + stats.exercises.length : 0} />
    </dl>
    {stats.planned > 0 && stats.logged > stats.plannedDone && <p>{stats.logged - stats.plannedDone} optional sets also logged.</p>}
    {stats.incomplete > 0 && <p>{stats.incomplete} {stats.incomplete === 1 ? 'exercise was' : 'exercises were'} unfinished.</p>}
    {comparison && <section className="strength-summary-section"><h2>Previous equivalent session</h2>
      <p>Training volume {comparison.percent > 0 ? '+' : ''}{comparison.percent}%</p>
      {([['Previous', comparison.previous], ['Current', comparison.current]] as const).map(([label, value]) => <label key={label}>
        {label} · {number.format(value)} kg
        <meter value={value} max={Math.max(comparison.current, comparison.previous)} /></label>)}
    </section>}
    {(stats.incomplete > 0 || comparison || difficulty || early || draft.gymAdjustments?.swaps && Object.keys(draft.gymAdjustments.swaps).length > 0) &&
      <section className="strength-summary-section"><h2>FORTH Engine</h2>
        <p>{stats.incomplete ? 'Use your recorded sets as the baseline for this routine.'
          : comparison ? 'Use both equivalent sessions to assess the next load target.' : 'FORTH uses the recorded workload to inform future strength sessions.'}</p>
        {difficulty && difficulty >= 4 && <p>You rated this session hard. Keep the next load conservative until you have comparable sessions.</p>}
        {early && <p>{conflicting ? 'Review ' + (conflicting.title ?? 'the next scheduled workout') + ' on ' + conflicting.day +
          ' before changing the plan.' : 'The scheduled session is linked to this early workout. Review any future plan changes in Training.'}</p>}
      </section>}
    {!historical && pending && <section className="strength-summary-section">
      <h2>How did it feel?</h2>
      <div className="strength-difficulty">{difficultyLabels.map((label, index) => <button key={label} type="button"
        className="strength-choice" aria-pressed={difficulty === index + 1} onClick={() => {
          const next = { ...run, pending: { ...pending, difficulty: difficulty === index + 1 ? undefined : index + 1 } };
          setRun(next); writeStrengthRun(owner, draft.id, next);
        }}><strong>{index + 1}</strong><small>{label}</small></button>)}</div>
    </section>}
    {historical && difficulty && <p>Difficulty · {difficultyLabels[difficulty - 1]}</p>}
    <details className="strength-queue"><summary>Exercise Breakdown</summary>
      {!stats.exercises.length && <p>No exercises logged.</p>}
      <ol>{stats.exercises.map(row => <li className="strength-breakdown-row" key={row.exercise.id}>
        <strong>{row.exercise.name}</strong><small>{row.skipped ? 'Skipped' : row.completed ? 'Completed' : 'Unfinished'} · {row.sets.length} recorded
          {row.planned > 0 ? ' · ' + row.done + '/' + row.planned + ' planned sets' : ''}
          {row.volume === null ? '' : ' · ' + number.format(row.volume) + ' kg volume'}</small>
        {row.sets.length > 0 && <ul>{row.sets.map(set => <li key={set.groupId + '/' + set.number}>
          {set.replacement?.name && set.replacement.name + ' · '}{set.value === null ? 'Result unrecorded' : set.value + ' ' + gymSetMetric(set.replacement?.measurement ?? row.exercise.measurement).unit}
          {set.loadKg === undefined ? '' : ' · ' + set.loadKg + ' kg'}</li>)}</ul>}
        {row.planned > row.done && <p>{row.planned - row.done} planned {row.planned - row.done === 1 ? 'set' : 'sets'} unfinished</p>}
      </li>)}</ol>
    </details>
    {historical && <details className="strength-queue"><summary>Manage saved workout</summary>
      <GymWorkoutHistory session={session} workout={workout} showMetrics={false} />
      {draft.gymFinish && !syncState && <ShareGymWorkout owner={owner} sessionId={draft.id} />}
    </details>}
    {workout.error && <p role="alert">{workout.error}</p>}
  </StrengthShell>;
}
