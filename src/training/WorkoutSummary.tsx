import { useEffect, useRef, type ReactNode } from 'react';
import { timedWorkout } from '../../packages/user-sync/src/workoutSession';
import { gymFinishMessage, type LocalWorkout, type useGymWorkout } from './programs/GymWorkout';
import { GymWorkoutHistory } from './programs/GymWorkoutHistory';
import { ShareGymWorkout } from './programs/GymWorkoutSharing';
import { plannedSource, recordedWorkout } from './sessionHistory';

const dateLabel = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' });

export function RecordedWorkoutDetails({ session, workout, owner }: {
  session: LocalWorkout; owner: string | null; workout: ReturnType<typeof useGymWorkout>;
}) {
  const { draft } = session;
  const entry = recordedWorkout(draft);
  const source = plannedSource(draft);
  const pending = workout.pendingByWorkout[draft.id];
  const elapsed = entry.gym?.elapsedS ?? 0;
  const status = entry.completionRatio !== undefined || entry.gym?.partial ? 'Partially completed' : 'Completed';
  return <>
    <p>{entry.sport} · <time dateTime={entry.day}>{dateLabel.format(Date.parse(entry.day))}</time> · {status}</p>
    {source && <p>{source.planRevision ? 'Approved FORTH plan' : 'Calendar workout'} · <time dateTime={source.date}>{dateLabel.format(Date.parse(source.date))}</time></p>}
    <p role="status">{pending === 'pending' ? 'Saved on this device · Queued' : gymFinishMessage(draft, pending === 'review')}</p>
    {timedWorkout(draft) ? <dl className="workout-totals">
      <div><dt>Elapsed time</dt><dd>{Math.floor(elapsed / 60)} min {Math.floor(elapsed % 60)} sec</dd></div>
      {source?.minimumDurationS && <div><dt>Planned minimum</dt><dd>{Math.ceil(source.minimumDurationS / 60)} min</dd></div>}
    </dl> : <GymWorkoutHistory key={draft.id} session={session} workout={workout} />}
    {draft.gymFinish && !pending && !timedWorkout(draft) && owner &&
      <ShareGymWorkout key={draft.id} owner={owner} sessionId={draft.id} />}
  </>;
}

export function WorkoutSummary({ session, workout, owner, back, history, children, loading }: {
  session?: LocalWorkout; owner: string | null; workout: ReturnType<typeof useGymWorkout>;
  back: () => void; history: () => void; children?: ReactNode; loading?: boolean;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, [session?.draft.id]);
  return <main className="app-shell gym-workout">
    <button type="button" className="route-back" onClick={back} aria-label="Back to previous screen"><span aria-hidden="true">‹</span> Back</button>
    <h1 ref={heading} tabIndex={-1}>Workout summary</h1>
    {session ? <section className="card workout-summary">
      <h2>{session.draft.title}</h2>
      <RecordedWorkoutDetails session={session} workout={workout} owner={owner} />
      {children}
    </section> : <p role="status">{loading || !workout.ready && !workout.error
      ? 'Opening the workout…' : workout.error || 'This workout is unavailable on this device.'}</p>}
    <button type="button" className="goal-add" onClick={history}>Workout history</button>
  </main>;
}
