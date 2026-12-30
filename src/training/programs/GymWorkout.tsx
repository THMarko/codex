import { useEffect, useMemo, useRef, useState } from 'react';
import { completedGymExercises, extraGymSetTargets, gymSetKey, gymSetMetric, nextGymSet, updateGymSets,
  type GymExerciseCompletion, type GymSet, type GymSetTarget } from '../../../packages/user-sync/src/gymSet';
import { applyGymAdjustment, gymSessionDay, maxAddedGymExercises, orderedGymExercises, type GymAdjustment, type GymReplacement } from '../../../packages/user-sync/src/gymAdjustment';
import { programMeasurements, type PlannedExercise, type ProgramMeasurement, type StrengthRotation } from '../../../packages/user-sync/src/strengthProgram';
import { freestyleWorkoutTitle, timeZoneName, type GymWorkout, type WorkoutGym, type GymWorkoutSource, type GymWorkoutChange, type WorkoutDraft } from '../../../packages/user-sync/src/workoutSession';
import { WorkoutStore, workoutQueueChanged, type QueuedWorkout } from '../../sync/workoutStore';
import { exerciseMeasurement, indexExercises, searchExercises, type Exercise } from '../exercises/catalog';
import { ExerciseHashtags, MuscleHashtagFilters } from '../exercises/ExerciseHashtags';
import ExerciseMuscleMap from '../exercises/ExerciseMuscleMap';
import { useExerciseCatalog } from '../exercises/useExerciseCatalog';
import { readStrengthWorkspace, useStrengthWorkspace } from '../exercises/strengthWorkspace';
import { useGymModeSettings } from './GymModeSettings';
import { SetInput, targetKey } from './GymSetForm';
import { comparableStrengthSets, strengthRestSeconds } from '../../../packages/engine-core/src/strengthWorkout';
import type { GymStartSelection } from './GymStart';
import { GymRestTimer, useGymRestTimer } from './GymRestTimer';
import './gym-workout.css';

export type LocalWorkout = { draft: WorkoutDraft; revision: number };

export function useGymWorkout(owner: string | null, timeZone?: string) {
  const store = useRef<WorkoutStore | null>(null);
  const busy = useRef(false);
  const [saving, setSaving] = useState(false);
  const [active, setActive] = useState<LocalWorkout[]>([]);
  const [lastFinished, setLastFinished] = useState<LocalWorkout | null>(null);
  const [history, setHistory] = useState<LocalWorkout[]>([]);
  const [finishReview, setFinishReview] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [review, setReview] = useState(false);
  const [conflicts, setConflicts] = useState<QueuedWorkout[]>([]);
  const [pendingByWorkout, setPendingByWorkout] = useState<Record<string, 'pending' | 'review'>>({});

  useEffect(() => {
    if (!owner) return;
    const lifetime = new AbortController();
    let generation = 0;
    async function refresh(workspace: WorkoutStore) {
      const request = ++generation;
      try {
        const [drafts, pending, finished] = await Promise.all([workspace.active(), workspace.pending(), workspace.gymCompletions()]);
        if (lifetime.signal.aborted || request !== generation) return;
        setActive(drafts);
        setLastFinished(finished.latest);
        setHistory(finished.history);
        const pendingStates: Record<string, 'pending' | 'review'> = {};
        for (const item of pending) {
          if (item.conflict || !pendingStates[item.draft.id]) pendingStates[item.draft.id] = item.conflict ? 'review' : 'pending';
        }
        setPendingByWorkout(pendingStates);
        setConflicts(pending.filter(item => item.conflict));
        setFinishReview(!!finished.latest && pending.some(item => item.draft.id === finished.latest?.id && item.conflict));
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
      if (draft.status === 'completed') {
        setLastFinished(current => !current || (draft.finishedAt ?? '') >= (current.draft.finishedAt ?? '') ? saved : current);
      }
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

  function startSession(id: string, source: GymWorkoutSource, open: () => void, options?: GymStartSelection['options']) {
    if (active.length) { open(); return; }
    const { settings, currentGym } = readStrengthWorkspace();
    const gym: GymWorkout['gym'] = options ? options.gym : settings.enabled && currentGym ? {
      id: currentGym.id, name: currentGym.name, equipment: [...new Set(currentGym.equipment.map(item => item.type))],
      complete: currentGym.complete,
    } : null;
    void save({ id, status: 'active', title: source.day.name, notes: '', startedAt: new Date().toISOString(),
      finishedAt: null, timeZone: timeZoneName(timeZone) ?? timeZoneName(Intl.DateTimeFormat().resolvedOptions().timeZone) ?? 'UTC',
      gymWorkout: { ...source, gym, ...(options?.checkIn ? { checkIn: options.checkIn } : {}) } }, 0, open);
  }

  function start(rotation: StrengthRotation, open: () => void, options?: GymStartSelection['options']) {
    const { program, nextDayId } = rotation;
    const day = program.draft.days.find(item => item.id.toLowerCase() === nextDayId);
    if (!day) return;
    startSession(crypto.randomUUID(), { programId: program.programId, programRevision: program.revision,
      programName: program.draft.name, rotationRevision: rotation.selectionRevision, day }, open, options);
  }

  function startFreestyle(open: () => void, options?: GymStartSelection['options']) {
    const id = crypto.randomUUID();
    startSession(id, { mode: 'freestyle', day: { id, name: freestyleWorkoutTitle, exercises: [] } }, open, options);
  }

  function startSelected(selection: GymStartSelection, open: () => void) {
    if (selection.planned) start(selection.planned, open, selection.options);
    else if (selection.source) startSession(crypto.randomUUID(), selection.source, open, selection.options);
    else startFreestyle(open, selection.options);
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
    const gymCompleted = completedGymExercises(gymSessionDay(draft.gymWorkout.day, draft.gymAdjustments?.added), draft.gymCompleted ?? [], exerciseCompletion);
    void save({ ...draft, gymCompleted }, revision, onSaved, { exerciseCompletion });
  }

  function adjust(workout: LocalWorkout, adjustment: GymAdjustment, onSaved?: () => void) {
    const { draft, revision } = workout;
    if (!draft.gymWorkout) return;
    const gymAdjustments = applyGymAdjustment(draft.gymWorkout.day, draft.gymAdjustments, adjustment,
      draft.gymSets ?? [], draft.gymCompleted ?? []);
    if (!gymAdjustments) { setError('This workout changed. Reopen it before saving.'); return; }
    void save({ ...draft, gymAdjustments }, revision, onSaved, { adjustment });
  }

  async function retryActiveStart(sessionId: string) {
    try { await store.current?.retryActiveStart(sessionId); }
    catch { setError('The pending workout could not be retried.'); }
  }

  return { active, lastFinished, conflicts, retryActiveStart, history, pendingByWorkout, finishReview, ready, saving, error, review, start, startFreestyle, startSelected, discard, finish, record, correct, completeExercise, adjust };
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

function ExtraSetInput({ choices, preferredExercise, planned, session, workout, close, onLogged }: {
  choices: GymSetTarget[]; preferredExercise?: string; planned: GymSetTarget | null | undefined; session: LocalWorkout;
  workout: ReturnType<typeof useGymWorkout>; close: () => void; onLogged: (target: GymSetTarget, set: GymSet) => void;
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
        {item.replacement?.name ?? item.exercise.name} · {item.group.type}{item.exercise.sets.length > 1 ? ` · Group ${item.exercise.sets.indexOf(item.group) + 1}` : ''}
      </option>)}
    </select></label>}
    <SetInput key={targetKey(choice) + '/' + JSON.stringify(choice.replacement ?? null)} target={choice} session={session} saving={workout.saving}
      record={(item, actual) => workout.record(item, actual, () => { onLogged(choice, actual); close(); })} />
    <button type="button" className="goal-add" disabled={workout.saving} onClick={close}>Cancel extra set</button>
  </div>;
}

function WorkoutExercisePicker({ exercise, replacement, gym, saving, close, save }: {
  exercise?: PlannedExercise; replacement?: GymReplacement; gym?: WorkoutGym | null; saving: boolean;
  close: () => void; save: (replacement: GymReplacement | null) => void;
}) {
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<Exercise | null>(null);
  const [measurement, setMeasurement] = useState<ProgramMeasurement>('Reps');
  const [limit, setLimit] = useState(8);
  const [gymOnly, setGymOnly] = useState(false);
  const { catalog, failed, retry } = useExerciseCatalog(true);
  const { exercises } = useStrengthWorkspace();
  const index = useMemo(() => indexExercises([...(catalog?.exercises ?? []), ...exercises.filter(item => !item.archived)]),
    [catalog, exercises]);
  const available = (item: Exercise) => item.equipment === 'Bodyweight' || !!gym?.equipment?.includes(item.equipment);
  const hits = query.trim() ? searchExercises(index, { query, muscle: '', equipment: '', type: '' })
    .filter(item => item.id !== exercise?.exerciseId && item.id !== replacement?.exerciseId && (!gymOnly || available(item)))
    .sort((left, right) => Number(available(right)) - Number(available(left))) : [];

  const title = exercise ? 'Swap exercise' : 'Add exercise';
  function search(value: string) {
    setQuery(value);
    setChosen(null);
    setLimit(8);
  }
  return <section className="card gym-swap" aria-label={title}>
    <h2>{title}</h2>
    <label>{exercise ? 'Find a replacement' : 'Find an exercise'}<input type="search" value={query}
      placeholder="Fekvenyomás, #vádli, push-up" onChange={event => search(event.currentTarget.value)} /></label>
    {!chosen && <MuscleHashtagFilters query={query} onChange={search} />}
    {gym?.complete && <label className="gym-exercise-complete"><input type="checkbox" checked={gymOnly}
      onChange={event => { setGymOnly(event.currentTarget.checked); setChosen(null); setLimit(8); }} />Equipment at {gym.name}</label>}
    {!catalog && !failed && <p role="status">Loading exercise library…</p>}
    {failed && <p>Exercise library unavailable. <button className="goal-add" type="button" onClick={retry}>Retry</button></p>}
    {query.trim() && !chosen && <>
      {hits.length ? <ul>{hits.slice(0, limit).map(item => <li key={item.id}>
        <button className="goal-add exercise-search-result" type="button" onClick={() => { setChosen(item); setMeasurement(exerciseMeasurement(item)); }}>
          {item.name} · {item.equipment}{gym?.equipment?.length && available(item) ? ' · Available here' : ''}
          <ExerciseHashtags exercise={item} />
        </button>
      </li>)}</ul> : (catalog || failed) && <p>No matching exercises.</p>}
      {hits.length > limit && <button className="goal-add" type="button" onClick={() => setLimit(limit + 8)}>Show more</button>}
    </>}
    {chosen && <>
      <p>{chosen.name} · {chosen.equipment}</p>
      <ExerciseHashtags exercise={chosen} />
      <ExerciseMuscleMap primary={chosen.primaryMuscles} secondary={chosen.secondaryMuscles} />
      <label>Measurement<select value={measurement} onChange={event => setMeasurement(event.currentTarget.value as ProgramMeasurement)}>
        {programMeasurements.map(option => <option key={option}>{option}</option>)}
      </select></label>
    </>}
    <div className="strength-actions">
      {chosen && <button className="goal-add" type="button" disabled={saving}
        onClick={() => save({ exerciseId: chosen.id, name: chosen.name, equipment: chosen.equipment, measurement })}>{exercise ? 'Use this exercise' : 'Add and log'}</button>}
      {replacement && <button className="goal-add" type="button" disabled={saving} onClick={() => save(null)}>Use original exercise</button>}
      <button className="goal-add" type="button" disabled={saving} onClick={close}>{exercise ? 'Cancel swap' : 'Cancel'}</button>
    </div>
  </section>;
}

export function GymWorkoutView({ workout, owner, leave, syncStatus }: {
  workout: ReturnType<typeof useGymWorkout>; owner: string | null; leave: () => void; syncStatus: string;
}) {
  const [chosen, setChosen] = useState('');
  const [confirm, setConfirm] = useState<'finish' | 'discard' | null>(null);
  const [extraSession, setExtraSession] = useState<string | null>(null);
  const [editingSet, setEditingSet] = useState<string | null>(null);
  const [swapping, setSwapping] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const session = workout.active.find(item => item.draft.id === chosen) ?? workout.active[0];
  const restTimer = useGymRestTimer(owner, session?.draft.id);
  const preferences = useGymModeSettings();
  const [now, setNow] = useState(Date.now);
  const sessionId = session?.draft.id;
  const startConflict = workout.conflicts.find(item => item.draft.id === sessionId && item.conflict?.reason === 'active_session');
  const otherWorkout = startConflict?.conflict?.session;
  const otherActive = otherWorkout && workout.active.some(item => item.draft.id === otherWorkout.id);
  useEffect(() => {
    if (!sessionId) return;
    const tick = () => setNow(Date.now());
    tick();
    const timer = window.setInterval(tick, 1000);
    document.addEventListener('visibilitychange', tick);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', tick); };
  }, [sessionId]);
  useEffect(() => {
    if (!sessionId || !preferences.keepAwake || !navigator.wakeLock) return;
    let stopped = false;
    let requesting = false;
    let lock: WakeLockSentinel | null = null;
    async function wake() {
      if (stopped || requesting || lock && !lock.released || document.visibilityState !== 'visible') return;
      requesting = true;
      try {
        const granted = await navigator.wakeLock.request('screen');
        if (stopped) await granted.release();
        else lock = granted;
      } catch { /* The browser may disallow a screen lock. */ }
      finally { requesting = false; }
    }
    void wake();
    document.addEventListener('visibilitychange', wake);
    return () => {
      stopped = true;
      document.removeEventListener('visibilitychange', wake);
      void lock?.release().catch(() => undefined);
    };
  }, [sessionId, preferences.keepAwake]);
  const snapshot = session?.draft.gymWorkout;
  const actual = session?.draft.gymSets ?? [];
  const completed = new Set(session?.draft.gymCompleted ?? []);
  const adjustments = session?.draft.gymAdjustments;
  const sessionDay = snapshot && gymSessionDay(snapshot.day, adjustments?.added);
  const exercises = sessionDay ? orderedGymExercises(sessionDay, adjustments?.order) : [];
  const excluded = new Set(adjustments?.skippedExercises ?? []);
  const currentPosition = exercises.findIndex(exercise => !completed.has(exercise.id) && !excluded.has(exercise.id));
  const current = exercises[currentPosition];
  const skipped = adjustments?.skipped ?? [];
  const replacement = current ? adjustments?.swaps[current.id] : undefined;
  const plannedTarget = sessionDay && current && nextGymSet({ ...sessionDay, exercises: [current] }, actual, skipped);
  const swapKey = session && current ? session.draft.id + '/' + current.id : null;
  const showSwap = swapKey !== null && swapping === swapKey;
  const showAdd = session !== undefined && adding === session.draft.id;
  const canAdd = (adjustments?.added?.length ?? 0) < maxAddedGymExercises;
  const lastActual = actual[actual.length - 1];
  const confirmedHistory = useMemo(() => workout.history.filter(item => !workout.pendingByWorkout[item.draft.id]),
    [workout.history, workout.pendingByWorkout]);
  const elapsedSeconds = session ? Math.max(0, Math.floor((now - Date.parse(session.draft.startedAt)) / 1000)) : 0;
  const elapsed = Math.floor(elapsedSeconds / 60) + ':' + String(elapsedSeconds % 60).padStart(2, '0');
  function restForSet(draft: WorkoutDraft, target: GymSetTarget, set: GymSet) {
    const smart = restTimer.enabled && restTimer.smart;
    const evidence = smart ? comparableStrengthSets(draft, target, confirmedHistory.map(item => item.draft)) : [];
    return strengthRestSeconds(draft, target, set, smart, evidence, set.recordedAt);
  }
  const onLogged = (target: GymSetTarget, set: GymSet) => {
    if (preferences.haptics) navigator.vibrate?.(25);
    if (session && restTimer.enabled && restTimer.automatic) restTimer.afterSet(restForSet(session.draft, target, set));
  };
  const previousExercise = sessionDay?.exercises.find(exercise => exercise.id === lastActual?.exerciseId);
  const previousGroup = previousExercise?.sets.find(group => group.id === lastActual?.groupId);
  const smartSeconds = useMemo(() => {
    if (!restTimer.enabled || !restTimer.smart || !session || !lastActual || !previousExercise || !previousGroup) return undefined;
    return restForSet(session.draft, { exercise: previousExercise, group: previousGroup, number: lastActual.number,
      replacement: lastActual.replacement, extra: lastActual.extra }, lastActual) || undefined;
  }, [restTimer.enabled, restTimer.smart, session, lastActual, previousExercise, previousGroup, confirmedHistory]);
  const extras = sessionDay ? extraGymSetTargets({ ...sessionDay, exercises }, actual).filter(item => !completed.has(item.exercise.id) && !excluded.has(item.exercise.id))
    .map(item => ({ ...item, replacement: adjustments?.swaps[item.exercise.id] })) : [];
  const target = plannedTarget ? { ...plannedTarget, replacement }
    : extras.find(item => item.exercise.id === current?.id && item.group.count === 0);
  const addingExtra = session !== undefined && extraSession === session.draft.id && extras.length > 0;
  function reorder(from: number, to: number) {
    if (!session || from === to || to < 0 || to >= exercises.length) return;
    const order = exercises.map(exercise => exercise.id);
    const [moved] = order.splice(from, 1);
    order.splice(to, 0, moved);
    workout.adjust(session, { kind: 'reorder', order });
  }

  function completionControl(exercise: { id: string; name: string }) {
    return <label className="gym-exercise-complete">
      <input type="checkbox" checked={completed.has(exercise.id)} disabled={workout.saving}
        aria-label={`Exercise complete · ${exercise.name}`}
        onChange={event => {
          if (session) workout.completeExercise(session, { exerciseId: exercise.id, completed: event.currentTarget.checked }, () => {
            setExtraSession(null);
            setSwapping(null);
            setAdding(null);
          });
        }} />
      Exercise complete
    </label>;
  }
  return <main className="app-shell gym-workout">
    <button className="route-back" type="button" onClick={leave}><span aria-hidden="true">‹</span> Training</button>
    <h1>{session?.draft.title ?? 'Gym workout'}</h1>
    {session && <p className="gym-elapsed"><time aria-label="Elapsed workout time">{elapsed}</time>
      {' · '}{workout.pendingByWorkout[session.draft.id] === 'review' ? 'Sync review'
        : workout.pendingByWorkout[session.draft.id] && syncStatus === 'Synced' ? 'Saved on this device' : syncStatus}</p>}
    {workout.error && <p role="alert">{workout.error}</p>}
    {!workout.ready && !workout.error && <p role="status">Opening the workout on this device…</p>}
    {workout.ready && !session && <p>No active workout. Open Training to start a workout.</p>}
    {workout.active.length > 1 && <label>Active workout<select value={session?.draft.id} onChange={event => {
      setChosen(event.target.value); setConfirm(null); setExtraSession(null); setEditingSet(null); setSwapping(null); setAdding(null);
    }}>{workout.active.map(item => <option key={item.draft.id} value={item.draft.id}>
      {item.draft.title} · {new Date(item.draft.startedAt).toLocaleString()}
    </option>)}</select></label>}
    {startConflict && <section className="card" aria-label="Workout start conflict">
      <h2>Another workout is active</h2>
      <p>This draft and its sets are saved on this device. Finish the other workout before retrying this start.</p>
      <div className="strength-actions">
        {otherActive && <button className="goal-add" type="button" onClick={() => {
          setChosen(otherWorkout.id); setConfirm(null); setExtraSession(null); setEditingSet(null); setSwapping(null); setAdding(null);
        }}>Open synced workout</button>}
        <button className="goal-add" type="button" disabled={!!otherActive || workout.saving}
          onClick={() => void workout.retryActiveStart(startConflict.draft.id)}>Retry this workout sync</button>
      </div>
    </section>}
    {workout.review && !startConflict && <p role="status">These workouts need sync review. Your local drafts are still available.</p>}
    {snapshot && <>
      {snapshot.mode === 'freestyle'
        ? snapshot.gym && <p>{snapshot.gym.name}</p>
        : snapshot.mode === 'template' ? <p>{snapshot.templateName} · Template{snapshot.gym ? ' · ' + snapshot.gym.name : ''}</p>
        : <p>{snapshot.programName} · Version {snapshot.programRevision}{snapshot.gym ? ` · ${snapshot.gym.name}` : ''}</p>}
      {session && target && <div hidden={addingExtra || showSwap || showAdd}>
        <SetInput key={session.draft.id + '/' + targetKey(target) + '/' + JSON.stringify(replacement ?? null)} target={target} session={session}
          saving={workout.saving} history={confirmedHistory} preferences={preferences}
          record={(item, set) => workout.record(item, set, () => onLogged(target, set))} />
      </div>}
      {!target && current && <p role="status">No {current.sets[0].count > 0 ? 'planned ' : ''}sets left for {replacement?.name ?? current.name}.</p>}
      {!current && <p role="status">{exercises.length ? 'No exercises left to log.' : 'Add an exercise to start logging sets.'}</p>}
      {session && current && <div className="gym-set-actions">
        {completionControl(replacement ? { id: current.id, name: replacement.name } : current)}
        {plannedTarget && !addingExtra && !showSwap && !showAdd && <button className="goal-add" type="button" disabled={workout.saving}
          onClick={() => workout.adjust(session, { kind: 'skip', slot: { exerciseId: plannedTarget.exercise.id,
            groupId: plannedTarget.group.id, number: plannedTarget.number } })}>Skip set</button>}
        {!addingExtra && !showSwap && !showAdd && <button className="goal-add" type="button" disabled={workout.saving}
          onClick={() => { setSwapping(swapKey); setEditingSet(null); }}>Swap exercise</button>}
        {!addingExtra && !showSwap && !showAdd && <button className="goal-add" type="button" disabled={workout.saving}
          onClick={() => workout.adjust(session, { kind: 'skip-exercise', exerciseId: current.id })}>Skip exercise</button>}
        {extras.length > 0 && target?.group.count !== 0 && !addingExtra && !showSwap && !showAdd && <button className="goal-add" type="button" disabled={workout.saving}
          onClick={() => setExtraSession(session.draft.id)}>Add extra set</button>}
      </div>}
      {session && !addingExtra && !showSwap && !showAdd && <button className="goal-add" type="button" disabled={workout.saving || !canAdd}
        onClick={() => { setAdding(session.draft.id); setEditingSet(null); }}>Add exercise</button>}
      {session && showAdd && <WorkoutExercisePicker key={'add/' + session.draft.id} gym={snapshot.gym} saving={workout.saving}
        close={() => setAdding(null)} save={exercise => {
          if (exercise) workout.adjust(session, { kind: 'add', exercise: { id: crypto.randomUUID(), ...exercise } }, () => setAdding(null));
        }} />}
      {session && current && showSwap && <WorkoutExercisePicker key={swapKey} exercise={current} replacement={replacement} gym={snapshot.gym}
        saving={workout.saving} close={() => setSwapping(null)}
        save={next => workout.adjust(session, { kind: 'swap', exerciseId: current.id, replacement: next }, () => setSwapping(null))} />}
      {session && addingExtra && <ExtraSetInput choices={extras} preferredExercise={current?.id}
        planned={target} session={session} workout={workout} close={() => setExtraSession(null)} onLogged={onLogged} />}
      {session && exercises.length > 1 && !addingExtra && !showSwap && !showAdd && <details className="gym-recorded gym-order" key={'order/' + session.draft.id}>
        <summary>Workout order</summary>
        <ol>
          {exercises.map((exercise, index) => {
            const name = adjustments?.swaps[exercise.id]?.name ?? exercise.name;
            const active = index === currentPosition;
            const done = completed.has(exercise.id);
            const wasSkipped = excluded.has(exercise.id);
            return <li className="gym-order-item" key={exercise.id} aria-current={active ? 'step' : undefined}>
              <div><strong>{name}</strong>{active && <small>Current exercise</small>}{done && <small>Complete</small>}{wasSkipped && <small>Skipped</small>}</div>
              <div className="strength-actions">
                {!active && !done && !wasSkipped && <button className="goal-add" type="button" disabled={workout.saving}
                  aria-label={'Train now · ' + name} onClick={() => reorder(index, currentPosition)}>Train now</button>}
                <button className="goal-add" type="button" disabled={workout.saving || index === 0}
                  aria-label={'Move up · ' + name} onClick={() => reorder(index, index - 1)}>Move up</button>
                <button className="goal-add" type="button" disabled={workout.saving || index === exercises.length - 1}
                  aria-label={'Move down · ' + name} onClick={() => reorder(index, index + 1)}>Move down</button>
              </div>
            </li>;
          })}
        </ol>
        {adjustments?.order && <button className="goal-add" type="button" disabled={workout.saving}
          onClick={() => workout.adjust(session, { kind: 'reorder', order: (sessionDay?.exercises ?? []).map(exercise => exercise.id) })}>
          {adjustments.added?.length ? 'Restore default order' : 'Restore program order'}
        </button>}
      </details>}
      {session && <GymRestTimer key={session.draft.id} clock={restTimer}
        prescribedSeconds={previousGroup?.restSeconds ?? target?.group.restSeconds ?? 60} suggestedSeconds={smartSeconds} />}
      {session && skipped.length > 0 && <details className="gym-recorded">
        <summary>Skipped sets ({skipped.length})</summary>
        <ol>{skipped.map(slot => {
          const exercise = exercises.find(item => item.id === slot.exerciseId)!;
          const group = exercise.sets.find(item => item.id === slot.groupId)!;
          const label = exercise.name + ' · ' + group.type + ' · Set ' + slot.number;
          return <li key={gymSetKey(slot)} className="gym-recorded-row">
            <span>{label}</span>
            {!completed.has(exercise.id) && <button type="button" className="goal-add" disabled={workout.saving}
              aria-label={'Restore ' + label} onClick={() => workout.adjust(session, { kind: 'restore', slot })}>Restore</button>}
          </li>;
        })}</ol>
      </details>}
      {session && actual.length > 0 && <details className="gym-recorded">
        <summary>Recorded sets ({actual.length})</summary>
        <ol>{actual.map(set => {
          const exercise = exercises.find(entry => entry.id === set.exerciseId)!;
          const group = exercise.sets.find(entry => entry.id === set.groupId)!;
          const key = session.draft.id + '/' + gymSetKey(set);
          const name = set.replacement?.name ?? exercise.name;
          const measurement = set.replacement?.measurement ?? exercise.measurement;
          const label = set.extra && group.count > 0 ? `Extra set ${set.number - group.count}` : `Set ${set.number}`;
          return <li key={key}>
            <div className="gym-recorded-row">
              <span>{name} · {group.type} · {label}{' · '}{set.value} {gymSetMetric(measurement).unit}
                {set.loadKg === undefined ? '' : ` · ${set.loadKg} kg${measurement === 'Assistance + reps' ? ' assistance'
                  : measurement === 'Reps' ? ' added' : ''}`}</span>
              {editingSet !== key && <button type="button" className="goal-add" disabled={workout.saving}
                aria-label={`Edit ${name} · ${group.type} · ${label}`} onClick={() => { setExtraSession(null); setEditingSet(key); }}>Edit</button>}
            </div>
            {editingSet === key && <SetInput target={{ exercise, group, number: set.number, extra: set.extra, replacement: set.replacement }}
              session={session} original={set} saving={workout.saving} cancel={() => setEditingSet(null)}
              record={(item, corrected) => workout.correct(item, corrected, () => setEditingSet(null))} />}
          </li>;
        })}</ol>
      </details>}
      <ol className="gym-prescriptions">
        {exercises.map(exercise => <li className="card" key={exercise.id}>
          <h2>{exercise.name}</h2>
          <p>{exercise.equipment} · {exercise.sets[0].count === 0 ? 'Added this workout' : exercise.priority}</p>
          {adjustments?.swaps[exercise.id] && <p>Swapped for {adjustments.swaps[exercise.id].name}</p>}
          {excluded.has(exercise.id)
            ? <button className="goal-add" type="button" disabled={workout.saving} onClick={() => {
              if (session) workout.adjust(session, { kind: 'restore-exercise', exerciseId: exercise.id });
            }}>Restore skipped exercise</button>
            : exercise.id !== current?.id && completionControl(exercise)}
          {exercise.sets[0].count > 0 && <ul>{exercise.sets.map(group => <li key={group.id}>
            {group.type} · {group.count} × {group.minimum}{group.maximum && group.maximum !== group.minimum ? `–${group.maximum}` : ''}
            {' '}{exercise.measurement === 'Duration' ? 'sec' : exercise.measurement === 'Distance' ? 'm' : 'reps'}
            {group.loadKg === undefined ? '' : ` · ${group.loadKg} kg${exercise.measurement === 'Assistance + reps' ? ' assistance' : ''}`}
            {' · '}{group.restSeconds} sec rest
          </li>)}</ul>}
        </li>)}
      </ol>
    </>}
    {session && <div className="strength-actions">
      {!confirm && <>
        {actual.length > 0 && <button type="button" className="goal-add" disabled={workout.saving}
          onClick={() => setConfirm('finish')}>Finish workout</button>}
        <button type="button" className="goal-add" disabled={workout.saving || workout.pendingByWorkout[session.draft.id] === 'review'}
          onClick={() => setConfirm('discard')}>Discard workout</button>
      </>}
      {confirm === 'finish' && <>
        <p>Save {actual.length} recorded {actual.length === 1 ? 'set' : 'sets'} and finish?</p>
        <button type="button" className="goal-add" disabled={workout.saving}
          onClick={() => workout.finish(session, () => { restTimer.update(null); leave(); })}>Confirm finish</button>
        <button type="button" className="goal-add" onClick={() => setConfirm(null)}>Keep workout open</button>
      </>}
      {confirm === 'discard' && <>
        <button type="button" className="goal-add" disabled={workout.saving || workout.pendingByWorkout[session.draft.id] === 'review'}
          onClick={() => workout.discard(session, () => { restTimer.update(null); leave(); })}>Confirm discard</button>
        <button type="button" className="goal-add" onClick={() => setConfirm(null)}>Keep workout</button>
      </>}
    </div>}
  </main>;
}
