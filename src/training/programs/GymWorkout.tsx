import { useEffect, useRef, useState } from 'react';
import { completedGymExercises, extraGymSetTargets, gymSet, gymSetKey, gymSetLoad, gymSetMetric, nextGymSet, previousGymSet, updateGymSets,
  type GymExerciseCompletion, type GymSet, type GymSetTarget } from '../../../packages/user-sync/src/gymSet';
import type { StrengthRotation } from '../../../packages/user-sync/src/strengthProgram';
import { timeZoneName, type GymWorkoutChange, type WorkoutDraft } from '../../../packages/user-sync/src/workoutSession';
import { WorkoutStore, workoutQueueChanged } from '../../sync/workoutStore';
import { readStrengthWorkspace } from '../exercises/strengthWorkspace';
import { GymRestTimer, useGymRestTimer } from './GymRestTimer';
import './gym-workout.css';

type LocalWorkout = { draft: WorkoutDraft; revision: number };

export function useGymWorkout(owner: string | null, timeZone?: string) {
  const store = useRef<WorkoutStore | null>(null);
  const busy = useRef(false);
  const [saving, setSaving] = useState(false);
  const [active, setActive] = useState<LocalWorkout[]>([]);
  const [lastFinished, setLastFinished] = useState<LocalWorkout | null>(null);
  const [finishReview, setFinishReview] = useState(false);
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
        const [drafts, pending, finished] = await Promise.all([workspace.active(), workspace.pending(), workspace.latestGymCompletion()]);
        if (lifetime.signal.aborted || request !== generation) return;
        setActive(drafts);
        setLastFinished(finished);
        setFinishReview(!!finished && pending.some(item => item.draft.id === finished.id && item.conflict));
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

  async function save(draft: WorkoutDraft, revision: number, navigate?: () => void,
    change?: GymWorkoutChange) {
    const workspace = store.current;
    if (!workspace || !ready || busy.current) return;
    busy.current = true;
    setSaving(true);
    setError('');
    try {
      const saved = await workspace.save(draft, revision, change);
      if (store.current !== workspace) return;
      setActive(current => draft.status === 'active' ? [saved, ...current.filter(item => item.draft.id !== draft.id)]
        : current.filter(item => item.draft.id !== draft.id));
      if (draft.status === 'completed') { setLastFinished(saved); setFinishReview(false); }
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
      gymWorkout: { programId: program.programId, programRevision: program.revision, programName: program.draft.name,
        rotationRevision: rotation.selectionRevision, day, gym } }, 0, open);
  }

  function discard(workout: LocalWorkout, leave: () => void) {
    const { draft, revision } = workout;
    void save({ ...draft, status: 'abandoned', finishedAt: new Date(Math.max(Date.now(), Date.parse(draft.startedAt))).toISOString() }, revision, leave);
  }

  function finish(workout: LocalWorkout, leave: () => void) {
    const { draft, revision } = workout;
    if (!draft.gymSets?.length) return;
    const completedAt = Math.max(Date.now(), Date.parse(draft.startedAt), ...draft.gymSets.map(set => Date.parse(set.recordedAt)));
    void save({ ...draft, status: 'completed', finishedAt: new Date(completedAt).toISOString() }, revision, leave);
  }

  function record(workout: LocalWorkout, actualSet: GymSet, onSaved?: () => void) {
    const { draft, revision } = workout;
    void save({ ...draft, gymSets: [...(draft.gymSets ?? []), actualSet] }, revision, onSaved, { actualSet });
  }

  function correct(workout: LocalWorkout, actualSet: GymSet, onSaved: () => void) {
    const { draft, revision } = workout;
    const gymSets = updateGymSets(draft.gymSets ?? [], actualSet, true);
    if (!gymSets) { setError('This set changed. Reopen the workout before saving.'); return; }
    void save({ ...draft, gymSets }, revision, onSaved, { actualSet, correctSet: true });
  }

  function completeExercise(workout: LocalWorkout, exerciseCompletion: GymExerciseCompletion, onSaved?: () => void) {
    const { draft, revision } = workout;
    if (!draft.gymWorkout) return;
    const gymCompleted = completedGymExercises(draft.gymWorkout.day, draft.gymCompleted ?? [], exerciseCompletion);
    void save({ ...draft, gymCompleted }, revision, onSaved, { exerciseCompletion });
  }

  return { active, lastFinished, finishReview, ready, saving, error, review, start, discard, finish, record, correct, completeExercise };
}

export function gymFinishMessage(draft: WorkoutDraft, review: boolean) {
  if (review) return 'Saved on this device. This workout needs sync review.';
  switch (draft.gymFinish) {
    case 'advanced': return 'Workout synced. Rotation advanced.';
    case 'partial': return 'Workout synced. This rotation day is still next.';
    case 'rotation_changed': return 'Workout synced. The active rotation had already changed.';
    case 'unlinked': return 'Workout synced. No rotation change was linked to this workout.';
    default: return 'Saved on this device. Rotation is checked when the workout syncs.';
  }
}

function SetInput({ target, session, saving, record, original, cancel }: {
  target: GymSetTarget; session: LocalWorkout; saving: boolean; record: (workout: LocalWorkout, actual: GymSet) => void;
  original?: GymSet; cancel?: () => void;
}) {
  const [value, setValue] = useState(() => original ? String(original.value) : '');
  const [load, setLoad] = useState(() => original?.loadKg?.toString() ?? '');
  const [showAddedWeight, setShowAddedWeight] = useState(original?.loadKg !== undefined);
  const [invalid, setInvalid] = useState(false);
  const { exercise, group, number } = target;
  const metric = gymSetMetric(exercise.measurement);
  const loadLabel = gymSetLoad(exercise.measurement);
  const optionalAddedWeight = exercise.measurement === 'Reps';
  const previous = original ? undefined : previousGymSet(session.draft.gymSets ?? [], exercise.id);
  return <form className="card gym-set-input" aria-label={original ? 'Edit recorded set' : 'Record set'} onSubmit={event => {
    event.preventDefault();
    if (saving || !session.draft.gymWorkout) return;
    const actual = gymSet(session.draft.gymWorkout.day, { exerciseId: exercise.id, groupId: group.id, number, extra: target.extra,
      value: value.trim() ? Number(value) : NaN, loadKg: load.trim() ? Number(load) : undefined,
      recordedAt: original?.recordedAt ?? new Date(Math.max(Date.now(), Date.parse(session.draft.startedAt))).toISOString() }, session.draft.startedAt);
    if (actual) { setInvalid(false); record(session, actual); }
    else setInvalid(true);
  }}>
    <h2>{exercise.name}</h2>
    <p>{group.type} · {target.extra ? `Extra set ${number - group.count}` : `Set ${number} of ${group.count}`}</p>
    {!target.extra && <p>Target · {group.minimum}{group.maximum && group.maximum !== group.minimum ? `–${group.maximum}` : ''} {metric.unit}
      {group.loadKg === undefined ? '' : ` · ${group.loadKg} kg${exercise.measurement === 'Assistance + reps' ? ' assistance' : ''}`}</p>}
    <div className="gym-set-fields">
      <label>{metric.label}<input type="number" inputMode="numeric" required min="1" max={metric.max} value={value}
        disabled={saving} onChange={event => setValue(event.target.value)} /></label>
      {loadLabel && (!optionalAddedWeight || showAddedWeight) && <label>{loadLabel} <small>(optional)</small><input type="number" inputMode="decimal" min="0" max="2000" step="any"
        value={load} disabled={saving} onChange={event => setLoad(event.target.value)} /></label>}
    </div>
    {invalid && <p role="alert">Check the recorded values before saving this set.</p>}
    <div className="strength-actions">
      {optionalAddedWeight && !showAddedWeight && <button className="goal-add" type="button" disabled={saving}
        onClick={() => setShowAddedWeight(true)}>Add weight</button>}
      {previous && <button className="goal-add" type="button" disabled={saving} onClick={() => {
        setValue(String(previous.value)); setLoad(previous.loadKg?.toString() ?? ''); setInvalid(false);
        if (previous.loadKg !== undefined) setShowAddedWeight(true);
      }}>Copy previous set</button>}
      <button className="goal-add" type="submit" disabled={saving}>
        {saving ? 'Saving…' : original ? 'Save correction' : target.extra ? 'Save extra set' : 'Done / Next'}
      </button>
      {cancel && <button className="goal-add" type="button" disabled={saving} onClick={cancel}>Cancel edit</button>}
    </div>
  </form>;
}

const targetKey = (target: GymSetTarget) => gymSetKey({
  exerciseId: target.exercise.id, groupId: target.group.id, number: target.number,
});

function ExtraSetInput({ choices, preferredExercise, planned, session, workout, close, afterSet }: {
  choices: GymSetTarget[]; preferredExercise?: string; planned: GymSetTarget | null | undefined; session: LocalWorkout;
  workout: ReturnType<typeof useGymWorkout>; close: () => void; afterSet: (seconds: number) => void;
}) {
  const [selected, setSelected] = useState(() => {
    const current = choices.find(item => item.exercise.id === planned?.exercise.id && item.group.id === planned.group.id);
    return targetKey(current ?? choices.find(item => item.exercise.id === preferredExercise) ?? choices[0]);
  });
  const choice = choices.find(item => targetKey(item) === selected) ?? choices[0];
  return <div className="gym-extra-set">
    {choices.length > 1 && <label>Exercise and set group<select aria-label="Exercise and set group" value={targetKey(choice)}
      disabled={workout.saving} onChange={event => setSelected(event.target.value)}>
      {choices.map(item => <option value={targetKey(item)} key={targetKey(item)}>
        {item.exercise.name} · {item.group.type}{item.exercise.sets.length > 1 ? ` · Group ${item.exercise.sets.indexOf(item.group) + 1}` : ''}
      </option>)}
    </select></label>}
    <SetInput key={targetKey(choice)} target={choice} session={session} saving={workout.saving}
      record={(item, actual) => workout.record(item, actual, () => { afterSet(choice.group.restSeconds ?? 0); close(); })} />
    <button type="button" className="goal-add" disabled={workout.saving} onClick={close}>Cancel extra set</button>
  </div>;
}

export function GymWorkoutView({ workout, owner, leave }: {
  workout: ReturnType<typeof useGymWorkout>; owner: string | null; leave: () => void;
}) {
  const [chosen, setChosen] = useState('');
  const [confirm, setConfirm] = useState<'finish' | 'discard' | null>(null);
  const [extraSession, setExtraSession] = useState<string | null>(null);
  const [editingSet, setEditingSet] = useState<string | null>(null);
  const session = workout.active.find(item => item.draft.id === chosen) ?? workout.active[0];
  const restTimer = useGymRestTimer(owner, session?.draft.id);
  const snapshot = session?.draft.gymWorkout;
  const actual = session?.draft.gymSets ?? [];
  const completed = new Set(session?.draft.gymCompleted ?? []);
  const current = snapshot?.day.exercises.find(exercise => !completed.has(exercise.id));
  const target = snapshot && current && nextGymSet({ ...snapshot.day, exercises: [current] }, actual);
  const lastActual = actual[actual.length - 1];
  const previousGroup = snapshot?.day.exercises.find(exercise => exercise.id === lastActual?.exerciseId)
    ?.sets.find(group => group.id === lastActual?.groupId);
  const extras = snapshot ? extraGymSetTargets(snapshot.day, actual).filter(item => !completed.has(item.exercise.id)) : [];
  const addingExtra = session !== undefined && extraSession === session.draft.id && extras.length > 0;
  function completionControl(exercise: { id: string; name: string }) {
    return <label className="gym-exercise-complete">
      <input type="checkbox" checked={completed.has(exercise.id)} disabled={workout.saving}
        aria-label={`Exercise complete · ${exercise.name}`}
        onChange={event => {
          if (session) workout.completeExercise(session, { exerciseId: exercise.id, completed: event.currentTarget.checked }, () => setExtraSession(null));
        }} />
      Exercise complete
    </label>;
  }
  return <main className="app-shell gym-workout">
    <button className="route-back" type="button" onClick={leave}><span aria-hidden="true">‹</span> Training</button>
    <h1>{session?.draft.title ?? 'Gym workout'}</h1>
    {workout.error && <p role="alert">{workout.error}</p>}
    {!workout.ready && !workout.error && <p role="status">Opening the workout on this device…</p>}
    {workout.ready && !session && <p>No active workout. Open a strength program in Training to start.</p>}
    {workout.active.length > 1 && <label>Active workout<select value={session?.draft.id} onChange={event => {
      setChosen(event.target.value); setConfirm(null); setExtraSession(null); setEditingSet(null);
    }}>{workout.active.map(item => <option key={item.draft.id} value={item.draft.id}>
      {item.draft.title} · {new Date(item.draft.startedAt).toLocaleString()}
    </option>)}</select></label>}
    {workout.review && <p role="status">These workouts need sync review. The local workout is still available on this device.</p>}
    {snapshot && <>
      <p>{snapshot.programName} · Version {snapshot.programRevision}{snapshot.gym ? ` · ${snapshot.gym.name}` : ''}</p>
      {session && target && <div hidden={addingExtra}>
        <SetInput key={session.draft.id + '/' + targetKey(target)} target={target} session={session}
          saving={workout.saving} record={(item, set) => workout.record(item, set, () => restTimer.afterSet(target.group.restSeconds ?? 0))} />
      </div>}
      {!target && current && <p role="status">Planned sets recorded for {current.name}.</p>}
      {!current && <p role="status">All exercises marked complete.</p>}
      {session && current && <div className="gym-set-actions">
        {completionControl(current)}
        {extras.length > 0 && !addingExtra && <button className="goal-add" type="button" disabled={workout.saving}
          onClick={() => setExtraSession(session.draft.id)}>Add extra set</button>}
      </div>}
      {session && addingExtra && <ExtraSetInput choices={extras} preferredExercise={current?.id}
        planned={target} session={session} workout={workout} close={() => setExtraSession(null)} afterSet={restTimer.afterSet} />}
      {session && <GymRestTimer key={session.draft.id} clock={restTimer}
        prescribedSeconds={previousGroup?.restSeconds ?? target?.group.restSeconds ?? 60} />}
      {session && actual.length > 0 && <details className="gym-recorded">
        <summary>Recorded sets ({actual.length})</summary>
        <ol>{actual.map(set => {
          const exercise = snapshot.day.exercises.find(entry => entry.id === set.exerciseId)!;
          const group = exercise.sets.find(entry => entry.id === set.groupId)!;
          const key = session.draft.id + '/' + gymSetKey(set);
          const label = set.extra ? `Extra set ${set.number - group.count}` : `Set ${set.number}`;
          return <li key={key}>
            <div className="gym-recorded-row">
              <span>{exercise.name} · {group.type} · {label}{' · '}{set.value} {gymSetMetric(exercise.measurement).unit}
                {set.loadKg === undefined ? '' : ` · ${set.loadKg} kg${exercise.measurement === 'Assistance + reps' ? ' assistance'
                  : exercise.measurement === 'Reps' ? ' added' : ''}`}</span>
              {editingSet !== key && <button type="button" className="goal-add" disabled={workout.saving}
                aria-label={`Edit ${exercise.name} · ${group.type} · ${label}`} onClick={() => { setExtraSession(null); setEditingSet(key); }}>Edit</button>}
            </div>
            {editingSet === key && <SetInput target={{ exercise, group, number: set.number, extra: set.extra }}
              session={session} original={set} saving={workout.saving} cancel={() => setEditingSet(null)}
              record={(item, corrected) => workout.correct(item, corrected, () => setEditingSet(null))} />}
          </li>;
        })}</ol>
      </details>}
      <ol className="gym-prescriptions">
        {snapshot.day.exercises.map(exercise => <li className="card" key={exercise.id}>
          <h2>{exercise.name}</h2>
          <p>{exercise.equipment} · {exercise.priority}</p>
          {exercise.id !== current?.id && completionControl(exercise)}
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
      {!confirm && <>
        {actual.length > 0 && <button type="button" className="goal-add" disabled={workout.saving}
          onClick={() => setConfirm('finish')}>Finish workout</button>}
        <button type="button" className="goal-add" disabled={workout.saving || workout.review}
          onClick={() => setConfirm('discard')}>Discard workout</button>
      </>}
      {confirm === 'finish' && <>
        <p>Save {actual.length} recorded {actual.length === 1 ? 'set' : 'sets'} and finish?</p>
        <button type="button" className="goal-add" disabled={workout.saving}
          onClick={() => workout.finish(session, () => { restTimer.update(null); leave(); })}>Confirm finish</button>
        <button type="button" className="goal-add" onClick={() => setConfirm(null)}>Keep workout open</button>
      </>}
      {confirm === 'discard' && <>
        <button type="button" className="goal-add" disabled={workout.saving || workout.review}
          onClick={() => workout.discard(session, () => { restTimer.update(null); leave(); })}>Confirm discard</button>
        <button type="button" className="goal-add" onClick={() => setConfirm(null)}>Keep workout</button>
      </>}
    </div>}
  </main>;
}
