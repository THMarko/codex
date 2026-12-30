import type { StrengthResult, StrengthSetup } from '../../../packages/user-sync/src/strengthSession';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { completedGymExercises, extraGymSetTargets, gymRestAfterSet, gymSetKey, gymSetMetric, nextGymSet, updateGymSets,
  type GymExerciseCompletion, type GymSet, type GymSetTarget } from '../../../packages/user-sync/src/gymSet';
import { applyGymAdjustment, gymSessionDay, maxAddedGymExercises, orderedGymExercises, type GymAdjustment, type GymReplacement } from '../../../packages/user-sync/src/gymAdjustment';
import { canPerformExercise } from '../../../packages/user-sync/src/gymProfile';
import { programMeasurements, type PlannedExercise, type ProgramMeasurement, type StrengthRotation } from '../../../packages/user-sync/src/strengthProgram';
import { freestyleWorkoutTitle, timeZoneName, timedWorkout, type ScheduledWorkout, type GymWorkout, type WorkoutGym, type GymWorkoutSource, type GymWorkoutChange, type WorkoutDraft } from '../../../packages/user-sync/src/workoutSession';
import { workoutTransport } from '../../account/api';
import { workoutSyncLabel, type WorkoutSyncStatus } from '../../sync/useWorkoutSync';
import { WorkoutStore, workoutQueueChanged, type QueuedWorkout } from '../../sync/workoutStore';
import { catalogExercise, exerciseMeasurement, indexExercises, searchExercises, type Exercise } from '../exercises/catalog';
import { ExerciseHashtags, MuscleHashtagFilters } from '../exercises/ExerciseHashtags';
import { ExerciseDemo } from '../exercises/ExerciseDemo';
import ExerciseMuscleMap from '../exercises/ExerciseMuscleMap';
import CustomExerciseEditor from '../exercises/CustomExerciseEditor';
import { useExerciseCatalog } from '../exercises/useExerciseCatalog';
import { readStrengthWorkspace, useStrengthWorkspace, workoutGymSnapshot } from '../exercises/strengthWorkspace';
import { useGymModeSettings } from './GymModeSettings';
import { clearWorkoutSetDrafts } from './setDraft';
import { SetInput, targetKey } from './GymSetForm';
import { previousComparableSet, recentGymExercises } from './gymPerformance';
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

  const loadRecord = useCallback(async (id: string, signal: AbortSignal) => {
    const workspace = store.current;
    if (!owner || !workspace || !navigator.onLine) return;
    const record = await workoutTransport(owner).byId(id, signal);
    if (record && !signal.aborted && store.current === workspace) await workspace.receive([record]);
  }, [owner]);

  const loadArchive = useCallback(async (cursor: string | null, signal: AbortSignal) => {
    const workspace = store.current;
    if (!owner || !workspace || !navigator.onLine) throw new Error('Connect to load earlier workouts.');
    const page = await workoutTransport(owner).archive(cursor, signal);
    signal.throwIfAborted();
    if (store.current !== workspace) throw new Error('Open this account again to continue.');
    await workspace.receive(page.sessions);
    return page;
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
      if (draft.status !== 'active' && !change) clearWorkoutSetDrafts(workspace.owner, draft.id);
      if (draft.status === 'completed') {
        setHistory(current => [saved, ...current.filter(item => item.draft.id !== draft.id)]);
        setLastFinished(current => !current || (draft.finishedAt ?? '') >= (current.draft.finishedAt ?? '') ? saved : current);
      }
      navigate?.();
      return true;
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

  function startSession(id: string, source: GymWorkoutSource, open: () => void, options?: GymStartSelection['options'] & { training?: StrengthSetup }) {
    if (active.length) { open(); return; }
    const { currentGym } = readStrengthWorkspace();
    const gym = options ? options.gym : workoutGymSnapshot(currentGym);
    void save({ id, status: 'active', title: source.day.name, notes: '', startedAt: new Date().toISOString(),
      finishedAt: null, timeZone: timeZoneName(timeZone) ?? timeZoneName(Intl.DateTimeFormat().resolvedOptions().timeZone) ?? 'UTC',
      gymWorkout: { ...source, gym, ...(options?.checkIn ? { checkIn: options.checkIn } : {}), ...(options?.training ? { training: options.training } : {}) } }, 0, open);
  }

  function start(rotation: StrengthRotation, open: () => void, options?: GymStartSelection['options']) {
    const { program, nextDayId } = rotation;
    const day = program.draft.days.find(item => item.id.toLowerCase() === nextDayId);
    if (!day) return;
    startSession(crypto.randomUUID(), { programId: program.programId, programRevision: program.revision,
      programName: program.draft.name, rotationRevision: rotation.selectionRevision, day }, open, options);
  }

  function startScheduled(schedule: ScheduledWorkout, title: string, open: () => void) {
    const id = crypto.randomUUID();
    const name = title.trim().slice(0, 100).trimEnd() || schedule.sport;
    startSession(id, { mode: 'scheduled', schedule, day: { id, name, exercises: [] } }, open);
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

  function startStrength(source: GymWorkoutSource, id: string, gym: WorkoutGym, training: StrengthSetup, open: () => void) {
    startSession(id, source, open, { gym, training });
  }

  function finishStrength(workout: LocalWorkout, finishedAt: string, result: StrengthResult, leave: () => void) {
    return save({ ...workout.draft, status: 'completed', finishedAt, strengthResult: result }, workout.revision, leave);
  }

  function undoStrengthSet(workout: LocalWorkout, set: GymSet) {
    const { exerciseId, groupId, number } = set;
    const gymSets = workout.draft.gymSets?.filter(item => gymSetKey(item) !== gymSetKey(set));
    const gymCompleted = workout.draft.gymCompleted?.filter(id => id !== exerciseId);
    return save({ ...workout.draft, gymSets, gymCompleted }, workout.revision, undefined, { undoSet: { exerciseId, groupId, number } });
  }

  function discard(workout: LocalWorkout, leave: () => void) {
    const { draft, revision } = workout;
    void save({ ...draft, status: 'abandoned', finishedAt: new Date(Math.max(Date.now(), Date.parse(draft.startedAt))).toISOString() }, revision, leave);
  }

  function finish(workout: LocalWorkout, leave: () => void) {
    const { draft, revision } = workout;
    if (!draft.gymSets?.length && !timedWorkout(draft)) return;
    const completedAt = Math.max(Date.now(), Date.parse(draft.startedAt), ...(draft.gymSets ?? []).map(set => Date.parse(set.recordedAt)));
    void save({ ...draft, status: 'completed', finishedAt: new Date(completedAt).toISOString() }, revision, leave);
  }

  function record(workout: LocalWorkout, actualSet: GymSet, onSaved?: () => void) {
    const { draft, revision } = workout;
    return save({ ...draft, gymSets: [...(draft.gymSets ?? []), actualSet] }, revision, onSaved, { actualSet });
  }

  function correct(workout: LocalWorkout, actualSet: GymSet, onSaved: () => void) {
    const { draft, revision } = workout;
    const gymSets = updateGymSets(draft.gymSets ?? [], actualSet, true);
    if (!gymSets) { setError('This set changed. Reopen the workout before saving.'); return Promise.resolve(undefined); }
    return save({ ...draft, gymSets }, revision, onSaved, { actualSet, correctSet: true });
  }

  function completeExercise(workout: LocalWorkout, exerciseCompletion: GymExerciseCompletion, onSaved?: () => void) {
    const { draft, revision } = workout;
    if (!draft.gymWorkout || exerciseCompletion.completed && !draft.gymSets?.some(set => set.exerciseId === exerciseCompletion.exerciseId)) return;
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

  return { owner, active, loadRecord, loadArchive, lastFinished, conflicts, retryActiveStart, startStrength, finishStrength, undoStrengthSet, history, pendingByWorkout, finishReview, ready, saving, error, review, start, startScheduled, startFreestyle, startSelected, discard, finish, record, correct, completeExercise, adjust };
}

export function gymFinishMessage(draft: WorkoutDraft, review: boolean) {
  if (review) return 'Saved on this device. This workout needs sync review.';
  if (draft.gymWorkout?.mode === 'scheduled' || draft.gymWorkout?.mode === 'freestyle' || draft.gymWorkout?.mode === 'custom') {
    return draft.gymFinish ? 'Workout synced.' : 'Saved on this device.';
  }
  switch (draft.gymFinish) {
    case 'advanced': return 'Workout synced. Rotation advanced.';
    case 'partial': return 'Workout synced. This rotation day is still next.';
    case 'rotation_changed': return 'Workout synced. The active rotation had already changed.';
    case 'unlinked': return 'Workout synced. No rotation change was linked to this workout.';
    default: return 'Saved on this device. Rotation is checked when the workout syncs.';
  }
}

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
        {item.replacement?.name ?? item.exercise.name} · {item.group.type}{item.exercise.sets.length > 1 ? ` · Group ${item.exercise.sets.indexOf(item.group) + 1}` : ''}
      </option>)}
    </select></label>}
    <SetInput owner={workout.owner} key={targetKey(choice) + '/' + JSON.stringify(choice.replacement ?? null)} target={choice} session={session} saving={workout.saving}
      record={(item, actual) => workout.record(item, actual, () => { afterSet(gymRestAfterSet(choice.group, actual)); close(); })} />
    <button type="button" className="goal-add" disabled={workout.saving} onClick={close}>Cancel extra set</button>
  </div>;
}

export function WorkoutExercisePicker({ exercise, replacement, gym, saving, close, save, library, recent = [], alternatives = [], recommended, restrictAlternatives }: {
  exercise?: PlannedExercise; replacement?: GymReplacement; gym?: WorkoutGym | null; saving: boolean;
  library: ReturnType<typeof useExerciseCatalog>;
  close?: () => void; recent?: GymReplacement[]; alternatives?: readonly string[]; recommended?: string; restrictAlternatives?: boolean; save: (replacement: GymReplacement | null) => void;
}) {
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<Exercise | null>(null);
  const [measurement, setMeasurement] = useState<ProgramMeasurement>('Reps');
  const [limit, setLimit] = useState(8);
  const [gymOnly, setGymOnly] = useState(gym?.complete === true);
  const [equipment, setEquipment] = useState('');
  const [creating, setCreating] = useState(false);
  const { catalog, failed, retry } = library;
  const { exercises } = useStrengthWorkspace();
  const index = useMemo(() => indexExercises([...(catalog?.exercises ?? []), ...exercises.filter(item => !item.archived)]),
    [catalog, exercises]);
  const confirmed = new Set(gym?.equipment);
  const available = (item: Pick<Exercise, 'equipment' | 'requiredEquipment'>) => canPerformExercise(item, confirmed);
  const alternativeRank = new Map(alternatives.map((id, index) => [id, index]));
  const matchingRecents = recent.filter(item => !gymOnly || available(catalogExercise(catalog, item.exerciseId) ?? item));
  const hits = searchExercises(index, { query, muscle: '', equipment, type: '' })
    .filter(item => item.id !== exercise?.exerciseId && item.id !== replacement?.exerciseId && (!gymOnly || available(item)) &&
      (!restrictAlternatives || alternativeRank.has(item.id)))
    .sort((left, right) => Number(available(right)) - Number(available(left)) ||
      (alternativeRank.get(left.id) ?? alternatives.length) - (alternativeRank.get(right.id) ?? alternatives.length));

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
    {!chosen && !creating && <MuscleHashtagFilters query={query} onChange={search} />}
    {!query && !exercise && matchingRecents.length > 0 && <div className="gym-recent"><h3>Recent exercises</h3>
      {matchingRecents.map(item => <button key={item.exerciseId} type="button" className="goal-add" disabled={saving}
        onClick={() => save(item)}>{item.name}</button>)}</div>}
    <details className="gym-recorded"><summary>Exercise filters</summary>
      <label>Equipment<select value={equipment} onChange={event => { setEquipment(event.currentTarget.value); setChosen(null); setLimit(8); }}>
        <option value="">All equipment</option>
        {[...new Set((catalog?.exercises ?? []).map(item => item.equipment))].sort().map(item => <option key={item}>{item}</option>)}
      </select></label>
    {gym && !restrictAlternatives && <label className="gym-exercise-complete"><input type="checkbox" checked={gymOnly}
      onChange={event => { setGymOnly(event.currentTarget.checked); setChosen(null); setLimit(8); }} />Confirmed equipment at {gym.name}</label>}
    </details>
    {!catalog && !failed && <p role="status">Loading exercise library…</p>}
    {failed && <p>Exercise library unavailable. <button className="goal-add" type="button" onClick={retry}>Retry</button></p>}
    {!creating && !chosen && <>
      {hits.length ? <ul>{hits.slice(0, limit).map(item => <li key={item.id}>
        <button className="goal-add exercise-search-result" type="button" onClick={() => { setChosen(item); setMeasurement(exerciseMeasurement(item)); }}>
          {item.name} · {item.equipment}{gym && available(item) ? ' · Available here' : ''}
          {recommended===item.id && <small className="gym-recommended">Recommended</small>}
          <ExerciseHashtags exercise={item} />
        </button>
      </li>)}</ul> : (catalog || failed) && <p>No matching exercises.</p>}
      {hits.length > limit && <button className="goal-add" type="button" onClick={() => setLimit(limit + 8)}>Show more</button>}
    </>}
    {creating && <CustomExerciseEditor onClose={() => setCreating(false)} onSave={item => {
      setCreating(false); setChosen(item); setMeasurement(item.measurement);
    }} />}
    {!restrictAlternatives && !creating && !chosen && <button type="button" className="goal-add" onClick={() => setCreating(true)}>Add custom exercise</button>}
    {!creating && chosen && <>
      <p>{chosen.name} · {chosen.requiredEquipment?.join(' · ') || chosen.equipment}</p>
      <ExerciseHashtags exercise={chosen} />
      {gym && !available(chosen) && <p>Required equipment is unconfirmed at {gym.name}.</p>}
      <button type="button" className="goal-add" onClick={() => setChosen(null)}>Back to results</button>
      <ExerciseDemo key={chosen.id} exerciseId={chosen.id} name={chosen.name} shares={chosen.muscleShares} />
      <ExerciseMuscleMap primary={chosen.primaryMuscles} secondary={chosen.secondaryMuscles} />
      {!restrictAlternatives && <label>Measurement<select value={measurement} onChange={event => setMeasurement(event.currentTarget.value as ProgramMeasurement)}>
        {programMeasurements.map(option => <option key={option}>{option}</option>)}
      </select></label>}
    </>}
    <div className="strength-actions">
      {chosen && <button className="goal-add" type="button" disabled={saving}
        onClick={() => save({ exerciseId: chosen.id, name: chosen.name, equipment: chosen.equipment, measurement })}>{exercise ? 'Use this exercise' : 'Add and log'}</button>}
      {replacement && <button className="goal-add" type="button" disabled={saving} onClick={() => save(null)}>Use original exercise</button>}
      {close && <button className="goal-add" type="button" disabled={saving} onClick={close}>{exercise ? 'Cancel swap' : 'Cancel'}</button>}
    </div>
  </section>;
}

export function GymWorkoutView({ workout, owner, leave, onFinished, syncStatus }: {
  workout: ReturnType<typeof useGymWorkout>; owner: string | null; leave: () => void; onFinished: (id: string) => void; syncStatus: WorkoutSyncStatus;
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
  const recentExercises = useMemo(() => recentGymExercises(workout.history.map(item => item.draft)), [workout.history]);
  const snapshot = session?.draft.gymWorkout;
  const library = useExerciseCatalog(!!session && !timedWorkout(session.draft));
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
  const currentExercise = replacement ?? current;
  const reference = currentExercise && catalogExercise(library.catalog, currentExercise.exerciseId);
  const unavailableAtGym = currentExercise && snapshot?.gym && library.catalog &&
    !canPerformExercise(reference ?? currentExercise, new Set(snapshot.gym.equipment));
  const plannedTarget = sessionDay && current && nextGymSet({ ...sessionDay, exercises: [current] }, actual, skipped);
  const incompletePlan = sessionDay && (skipped.length > 0 || excluded.size > 0 || !!nextGymSet(sessionDay, actual));
  const swapKey = session && current ? session.draft.id + '/' + current.id : null;
  const showSwap = swapKey !== null && swapping === swapKey;
  const emptyWorkout = !!snapshot && exercises.length === 0 && !!session && !timedWorkout(session.draft);
  const showAdd = session !== undefined && (adding === session.draft.id || emptyWorkout);
  const canAdd = (adjustments?.added?.length ?? 0) < maxAddedGymExercises;
  const lastActual = actual[actual.length - 1];
  const elapsedSeconds = session ? Math.max(0, Math.floor((now - Date.parse(session.draft.startedAt)) / 1000)) : 0;
  const elapsed = Math.floor(elapsedSeconds / 60) + ':' + String(elapsedSeconds % 60).padStart(2, '0');
  const onLogged = (group: GymSetTarget['group'], set: GymSet) => {
    if (preferences.haptics) navigator.vibrate?.(25);
    restTimer.afterSet(gymRestAfterSet(group, set, restTimer.smart));
  };
  const previousGroup = sessionDay?.exercises.find(exercise => exercise.id === lastActual?.exerciseId)
    ?.sets.find(group => group.id === lastActual?.groupId);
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

  function advanceExercise(exerciseId: string, done = true) {
    if (!session) return;
    if (done && plannedTarget && !window.confirm('Move to the next exercise with planned sets remaining?')) return;
    workout.completeExercise(session, { exerciseId, completed: done }, () => {
      setExtraSession(null);
      setSwapping(null);
      setAdding(null);
    });
  }
  return <main className="app-shell gym-workout">
    <button className="route-back" type="button" onClick={leave}><span aria-hidden="true">‹</span> Back</button>
    <h1>{session?.draft.title ?? 'Gym workout'}</h1>
    {session && <p className="gym-elapsed"><time aria-label="Elapsed workout time">{elapsed}</time>
      {' · '}<span role="status">{workoutSyncLabel(syncStatus, workout.pendingByWorkout[session.draft.id])}</span></p>}
    {snapshot?.mode === 'scheduled' && snapshot.schedule.minimumDurationS &&
      <p>Planned minimum · {Math.ceil(snapshot.schedule.minimumDurationS / 60)} min</p>}
    {workout.error && <p role="alert">{workout.error}</p>}
    {!workout.ready && !workout.error && <p role="status">Opening the workout on this device…</p>}
    {workout.ready && !session && <button className="goal-add" type="button" disabled={workout.saving} onClick={() => workout.startFreestyle(() => {})}>Start workout</button>}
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
    {snapshot && session && !timedWorkout(session.draft) && <>
      {(snapshot.mode === 'freestyle' || snapshot.mode === 'scheduled' || snapshot.mode === 'custom')
        ? snapshot.gym && <p>{snapshot.gym.name}</p>
        : snapshot.mode === 'template' ? <p>{snapshot.templateName} · Template{snapshot.gym ? ' · ' + snapshot.gym.name : ''}</p>
        : <p>{snapshot.programName} · Version {snapshot.programRevision}{snapshot.gym ? ` · ${snapshot.gym.name}` : ''}</p>}
      {session && target && <div hidden={addingExtra || showSwap || showAdd}>
        <SetInput owner={workout.owner} key={session.draft.id + '/' + targetKey(target) + '/' + JSON.stringify(replacement ?? null)} target={target} session={session}
          saving={workout.saving} historical={previousComparableSet(workout.history.map(item => item.draft),
            target.exercise, target.replacement, session.draft.startedAt)}
          record={(item, set) => workout.record(item, set, () => onLogged(target.group, set))} />
      </div>}
      {currentExercise && !addingExtra && !showSwap && !showAdd && <>
        {unavailableAtGym && <p>Required equipment is unconfirmed at {snapshot.gym?.name}.</p>}
        <ExerciseDemo key={currentExercise.exerciseId} exerciseId={reference?.id ?? currentExercise.exerciseId}
          name={currentExercise.name} shares={reference?.muscleShares} />
      </>}
      {!target && current && <p role="status">No {current.sets[0].count > 0 ? 'planned ' : ''}sets left for {replacement?.name ?? current.name}.</p>}
      {!current && <p role="status">{exercises.length ? 'No exercises left to log.' : 'Add an exercise to start logging sets.'}</p>}
      {current && actual.some(set => set.exerciseId === current.id) && !addingExtra && !showSwap && !showAdd &&
        <button type="button" className="goal-add" disabled={workout.saving} onClick={() => advanceExercise(current.id)}>Next exercise</button>}
      {session && current && !addingExtra && !showSwap && !showAdd && <details className="gym-recorded">
        <summary>Exercise options</summary><div className="gym-set-actions">
        {plannedTarget && !addingExtra && !showSwap && !showAdd && <button className="goal-add" type="button" disabled={workout.saving}
          onClick={() => workout.adjust(session, { kind: 'skip', slot: { exerciseId: plannedTarget.exercise.id,
            groupId: plannedTarget.group.id, number: plannedTarget.number } })}>Skip set</button>}
        {!addingExtra && !showSwap && !showAdd && <button className="goal-add" type="button" disabled={workout.saving}
          onClick={() => { setSwapping(swapKey); setEditingSet(null); }}>Swap exercise</button>}
        {!addingExtra && !showSwap && !showAdd && <button className="goal-add" type="button" disabled={workout.saving}
          onClick={() => workout.adjust(session, { kind: 'skip-exercise', exerciseId: current.id })}>Skip exercise</button>}
        {extras.length > 0 && target?.group.count !== 0 && !addingExtra && !showSwap && !showAdd && <button className="goal-add" type="button" disabled={workout.saving}
          onClick={() => setExtraSession(session.draft.id)}>Add extra set</button>}
      </div></details>}
      {session && !addingExtra && !showSwap && !showAdd && <button className="goal-add" type="button" disabled={workout.saving || !canAdd}
        onClick={() => { setAdding(session.draft.id); setEditingSet(null); }}>Add exercise</button>}
      {session && showAdd && <WorkoutExercisePicker key={'add/' + session.draft.id} gym={snapshot.gym} library={library} saving={workout.saving}
        recent={recentExercises} close={emptyWorkout ? undefined : () => setAdding(null)} save={exercise => {
          if (exercise) workout.adjust(session, { kind: 'add', exercise: { id: crypto.randomUUID(), ...exercise } }, () => setAdding(null));
        }} />}
      {session && current && showSwap && <WorkoutExercisePicker key={swapKey} exercise={current} replacement={replacement} gym={snapshot.gym} library={library}
        saving={workout.saving} close={() => setSwapping(null)}
        save={next => workout.adjust(session, { kind: 'swap', exerciseId: current.id, replacement: next }, () => setSwapping(null))} />}
      {session && addingExtra && <ExtraSetInput choices={extras} preferredExercise={current?.id}
        planned={target} session={session} workout={workout} close={() => setExtraSession(null)} afterSet={restTimer.afterSet} />}
      {session && exercises.length > 0 && !addingExtra && !showSwap && !showAdd && <details className="gym-recorded gym-order" key={'order/' + session.draft.id}>
        <summary>Workout queue ({exercises.length})</summary>
        <ol>
          {exercises.map((exercise, index) => {
            const name = adjustments?.swaps[exercise.id]?.name ?? exercise.name;
            const active = index === currentPosition;
            const recorded = actual.filter(set => set.exerciseId === exercise.id).length;
            const done = completed.has(exercise.id);
            const wasSkipped = excluded.has(exercise.id);
            return <li className="gym-order-item" key={exercise.id} aria-current={active ? 'step' : undefined}>
              <div><strong>{name}</strong>{active && <small>Current exercise</small>}{done && recorded > 0 && <small>Complete</small>}{wasSkipped && <small>{recorded ? 'Remaining sets skipped' : 'Skipped'}</small>}
                <small>{recorded} {recorded === 1 ? 'set' : 'sets'} logged</small></div>
              {exercise.sets[0].count > 0 && <details><summary>Planned sets</summary><ul>
                {exercise.sets.map(group => <li key={group.id}>{group.type} · {group.count} × {group.minimum}
                  {group.maximum && group.maximum !== group.minimum ? '–' + group.maximum : ''}
                  {' '}{gymSetMetric(exercise.measurement).unit}
                  {group.loadKg === undefined ? '' : ' · ' + group.loadKg + ' kg'} · {group.restSeconds} sec rest</li>)}
              </ul></details>}
              <div className="strength-actions">
                {wasSkipped && <button className="goal-add" type="button" disabled={workout.saving}
                  onClick={() => workout.adjust(session, { kind: 'restore-exercise', exerciseId: exercise.id })}>Restore skipped exercise</button>}
                {done && <button className="goal-add" type="button" disabled={workout.saving}
                  onClick={() => advanceExercise(exercise.id, false)}>Reopen exercise</button>}
                {currentPosition >= 0 && !active && !done && !wasSkipped && <button className="goal-add" type="button" disabled={workout.saving}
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
        prescribedSeconds={previousGroup?.restSeconds ?? target?.group.restSeconds ?? 60} />}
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
              <span>{name} · {group.type} · {label}{' · '}{set.value === null ? 'Result unrecorded' : set.value + ' ' + gymSetMetric(measurement).unit}
                {set.loadKg === undefined ? '' : ` · ${set.loadKg} kg${measurement === 'Assistance + reps' ? ' assistance'
                  : measurement === 'Reps' ? ' added' : ''}`}</span>
              {editingSet !== key && <button type="button" className="goal-add" disabled={workout.saving}
                aria-label={`Edit ${name} · ${group.type} · ${label}`} onClick={() => { setExtraSession(null); setEditingSet(key); }}>Edit</button>}
            </div>
            {editingSet === key && <SetInput owner={workout.owner} target={{ exercise, group, number: set.number, extra: set.extra, replacement: set.replacement }}
              session={session} original={set} saving={workout.saving} cancel={() => setEditingSet(null)}
              record={(item, corrected) => workout.correct(item, corrected, () => setEditingSet(null))} />}
          </li>;
        })}</ol>
      </details>}
    </>}
    {session && <div className="strength-actions">
      {!confirm && <>
        {(actual.length > 0 || timedWorkout(session.draft)) && <button type="button" className="goal-add" disabled={workout.saving}
          onClick={() => setConfirm('finish')}>Finish workout</button>}
        <button type="button" className="goal-add" disabled={workout.saving || workout.pendingByWorkout[session.draft.id] === 'review'}
          onClick={() => setConfirm('discard')}>Discard workout</button>
      </>}
      {confirm === 'finish' && <>
        <p>{timedWorkout(session.draft) ? 'Save the elapsed time and finish?' : `Save ${actual.length} recorded ${actual.length === 1 ? 'set' : 'sets'} and finish?`}</p>
        {!timedWorkout(session.draft) && incompletePlan && <p>Some planned sets were skipped or remain unfinished.</p>}
        <button type="button" className="goal-add" disabled={workout.saving}
          onClick={() => workout.finish(session, () => { restTimer.update(null); onFinished(session.draft.id); })}>Confirm finish</button>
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
