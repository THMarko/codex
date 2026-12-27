import { useEffect, useRef, useState } from 'react';
import { gymSet, gymSetKey, gymSetLoad, gymSetMetric, nextGymSet, type GymSet, type GymSetTarget } from '../../../packages/user-sync/src/gymSet';
import type { StrengthRotation } from '../../../packages/user-sync/src/strengthProgram';
import { timeZoneName, type WorkoutDraft } from '../../../packages/user-sync/src/workoutSession';
import { WorkoutStore, workoutQueueChanged } from '../../sync/workoutStore';
import { readStrengthWorkspace } from '../exercises/strengthWorkspace';
import './gym-workout.css';

type LocalWorkout = { draft: WorkoutDraft; revision: number };

export function useGymWorkout(owner: string | null, timeZone?: string) {
  const store = useRef<WorkoutStore | null>(null);
  const busy = useRef(false);
  const [saving, setSaving] = useState(false);
  const [active, setActive] = useState<LocalWorkout[]>([]);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [review, setReview] = useState(false);

  useEffect(() => {
    if (!owner) return;
    const lifetime = new AbortController();
    let generation = 0;
    async function refresh(workspace: WorkoutStore) {
      const request = ++generation;
      try {
        const [drafts, pending] = await Promise.all([workspace.active(), workspace.pending()]);
        if (lifetime.signal.aborted || request !== generation) return;
        setActive(drafts);
        setReview(pending.some(item => item.conflict && drafts.some(session => session.draft.id === item.draft.id)));
        setReady(true);
      } catch {
        if (!lifetime.signal.aborted) setError('FORTH could not read the active workout on this device.');
      }
    }
    void WorkoutStore.open(owner).then(workspace => {
      if (lifetime.signal.aborted) { workspace.close(); return; }
      store.current = workspace;
      window.addEventListener(workoutQueueChanged, event => {
        if ((event as CustomEvent<string>).detail === owner) void refresh(workspace);
      }, { signal: lifetime.signal });
      // Returning to a workout also discovers a start saved in another tab.
      window.addEventListener('focus', () => void refresh(workspace), { signal: lifetime.signal });
      return refresh(workspace);
    }).catch(() => {
      if (!lifetime.signal.aborted) setError('FORTH could not open workout storage on this device.');
    });
    return () => { lifetime.abort(); store.current?.close(); store.current = null; };
  }, [owner]);

  async function save(draft: WorkoutDraft, revision: number, navigate?: () => void, actualSet?: GymSet) {
    const workspace = store.current;
    if (!workspace || !ready || busy.current) return;
    busy.current = true;
    setSaving(true);
    setError('');
    try {
      const saved = await workspace.save(draft, revision, actualSet);
      if (store.current !== workspace) return;
      setActive(current => draft.status === 'active' ? [saved, ...current.filter(item => item.draft.id !== draft.id)]
        : current.filter(item => item.draft.id !== draft.id));
      navigate?.();
    } catch (problem) {
      if (store.current === workspace) {
        setError(problem instanceof Error ? problem.message : 'FORTH could not save this workout.');
        window.dispatchEvent(new CustomEvent(workoutQueueChanged, { detail: workspace.owner }));
      }
    } finally {
      busy.current = false;
      if (store.current === workspace) setSaving(false);
    }
  }

  function start(rotation: StrengthRotation, open: () => void) {
    if (active.length) { open(); return; }
    const { program, nextDayId } = rotation;
    const day = program.draft.days.find(item => item.id.toLowerCase() === nextDayId);
    if (!day) return;
    const { settings, currentGym } = readStrengthWorkspace();
    const gym = settings.enabled && currentGym ? { id: currentGym.id, name: currentGym.name } : null;
    void save({ id: crypto.randomUUID(), status: 'active', title: day.name, notes: '', startedAt: new Date().toISOString(),
      finishedAt: null, timeZone: timeZoneName(timeZone) ?? timeZoneName(Intl.DateTimeFormat().resolvedOptions().timeZone) ?? 'UTC',
      gymWorkout: { programId: program.programId, programRevision: program.revision, programName: program.draft.name, day, gym } }, 0, open);
  }

  function discard(workout: LocalWorkout, leave: () => void) {
    const { draft, revision } = workout;
    void save({ ...draft, status: 'abandoned', finishedAt: new Date(Math.max(Date.now(), Date.parse(draft.startedAt))).toISOString() }, revision, leave);
  }

  function record(workout: LocalWorkout, actualSet: GymSet) {
    const { draft, revision } = workout;
    void save({ ...draft, gymSets: [...(draft.gymSets ?? []), actualSet] }, revision, undefined, actualSet);
  }

  return { active, ready, saving, error, review, start, discard, record };
}

function SetInput({ target, session, saving, record }: {
  target: GymSetTarget; session: LocalWorkout; saving: boolean; record: (workout: LocalWorkout, actual: GymSet) => void;
}) {
  const [value, setValue] = useState('');
  const [load, setLoad] = useState('');
  const [invalid, setInvalid] = useState(false);
  const { exercise, group, number } = target;
  const metric = gymSetMetric(exercise.measurement);
  const loadLabel = gymSetLoad(exercise.measurement);
  return <form className="card gym-set-input" aria-label="Record set" onSubmit={event => {
    event.preventDefault();
    if (saving || !session.draft.gymWorkout) return;
    const actual = gymSet(session.draft.gymWorkout.day, { exerciseId: exercise.id, groupId: group.id, number,
      value: value.trim() ? Number(value) : NaN, loadKg: load.trim() ? Number(load) : undefined,
      recordedAt: new Date(Math.max(Date.now(), Date.parse(session.draft.startedAt))).toISOString() }, session.draft.startedAt);
    if (actual) { setInvalid(false); record(session, actual); }
    else setInvalid(true);
  }}>
    <h2>{exercise.name}</h2>
    <p>{group.type} · Set {number} of {group.count}</p>
    <p>Target · {group.minimum}{group.maximum && group.maximum !== group.minimum ? `–${group.maximum}` : ''} {metric.unit}
      {group.loadKg === undefined ? '' : ` · ${group.loadKg} kg${exercise.measurement === 'Assistance + reps' ? ' assistance' : ''}`}</p>
    <div className="gym-set-fields">
      <label>{metric.label}<input type="number" inputMode="numeric" required min="1" max={metric.max} value={value}
        disabled={saving} onChange={event => setValue(event.target.value)} /></label>
      {loadLabel && <label>{loadLabel} <small>(optional)</small><input type="number" inputMode="decimal" min="0" max="2000" step="any"
        value={load} disabled={saving} onChange={event => setLoad(event.target.value)} /></label>}
    </div>
    {invalid && <p role="alert">Check the recorded values before saving this set.</p>}
    <button className="goal-add" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Done / Next'}</button>
  </form>;
}

export function GymWorkoutView({ workout, leave }: { workout: ReturnType<typeof useGymWorkout>; leave: () => void }) {
  const [chosen, setChosen] = useState('');
  const [confirm, setConfirm] = useState(false);
  const session = workout.active.find(item => item.draft.id === chosen) ?? workout.active[0];
  const snapshot = session?.draft.gymWorkout;
  const actual = session?.draft.gymSets ?? [];
  const target = snapshot && nextGymSet(snapshot.day, actual);
  return <main className="app-shell gym-workout">
    <button className="route-back" type="button" onClick={leave}><span aria-hidden="true">‹</span> Training</button>
    <h1>{session?.draft.title ?? 'Gym workout'}</h1>
    {workout.error && <p role="alert">{workout.error}</p>}
    {!workout.ready && !workout.error && <p role="status">Opening the workout on this device…</p>}
    {workout.ready && !session && <p>No active workout. Open a strength program in Training to start.</p>}
    {workout.active.length > 1 && <label>Active workout<select value={session?.draft.id} onChange={event => {
      setChosen(event.target.value); setConfirm(false);
    }}>{workout.active.map(item => <option key={item.draft.id} value={item.draft.id}>
      {item.draft.title} · {new Date(item.draft.startedAt).toLocaleString()}
    </option>)}</select></label>}
    {workout.review && <p role="status">These workouts need sync review. The local workout is still available on this device.</p>}
    {snapshot && <>
      <p>{snapshot.programName} · Version {snapshot.programRevision}{snapshot.gym ? ` · ${snapshot.gym.name}` : ''}</p>
      {session && target && <SetInput key={session.draft.id + '/' + gymSetKey({
        exerciseId: target.exercise.id, groupId: target.group.id, number: target.number,
      })} target={target} session={session} saving={workout.saving} record={workout.record} />}
      {!target && <p role="status">All planned sets recorded.</p>}
      {actual.length > 0 && <details className="gym-recorded">
        <summary>Recorded sets ({actual.length})</summary>
        <ol>{actual.map(set => {
          const exercise = snapshot.day.exercises.find(entry => entry.id === set.exerciseId)!;
          const group = exercise.sets.find(entry => entry.id === set.groupId)!;
          return <li key={gymSetKey(set)}>{exercise.name} · {group.type} · Set {set.number} · {set.value} {gymSetMetric(exercise.measurement).unit}
            {set.loadKg === undefined ? '' : ` · ${set.loadKg} kg${exercise.measurement === 'Assistance + reps' ? ' assistance' : ''}`}</li>;
        })}</ol>
      </details>}
      <ol className="gym-prescriptions">
        {snapshot.day.exercises.map(exercise => <li className="card" key={exercise.id}>
          <h2>{exercise.name}</h2>
          <p>{exercise.equipment} · {exercise.priority}</p>
          <ul>{exercise.sets.map(group => <li key={group.id}>
            {group.type} · {group.count} × {group.minimum}{group.maximum && group.maximum !== group.minimum ? `–${group.maximum}` : ''}
            {' '}{exercise.measurement === 'Duration' ? 'sec' : exercise.measurement === 'Distance' ? 'm' : 'reps'}
            {group.loadKg === undefined ? '' : ` · ${group.loadKg} kg${exercise.measurement === 'Assistance + reps' ? ' assistance' : ''}`}
            {' · '}{group.restSeconds} sec rest
          </li>)}</ul>
        </li>)}
      </ol>
    </>}
    {session && <div className="strength-actions">
      {!confirm && <button type="button" className="goal-add" disabled={workout.saving || workout.review} onClick={() => setConfirm(true)}>Discard workout</button>}
      {confirm && <>
        <button type="button" className="goal-add" disabled={workout.saving || workout.review} onClick={() => workout.discard(session, leave)}>Confirm discard</button>
        <button type="button" className="goal-add" onClick={() => setConfirm(false)}>Keep workout</button>
      </>}
    </div>}
  </main>;
}
