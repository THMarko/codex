import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { canPerformExercise } from '../../../packages/user-sync/src/gymProfile';
import { gymSet, gymSetKey, gymSetLoad, gymSetMetric, gymTargetRecommendation, type GymSet, type GymSetTarget } from '../../../packages/user-sync/src/gymSet';
import { exerciseGroups, sessionAlternatives, strengthRecommendation, strengthSessionStats } from '../../../packages/engine-core/src/strengthSession';
import { catalogExercise, exerciseMeasurement } from '../exercises/catalog';
import { ActiveExerciseDemo } from '../exercises/ExerciseDemo';
import ExerciseMuscleMap from '../exercises/ExerciseMuscleMap';
import { useStrengthWorkspace } from '../exercises/strengthWorkspace';
import { useExerciseCatalog } from '../exercises/useExerciseCatalog';
import { WorkoutExercisePicker, type LocalWorkout, type useGymWorkout } from './GymWorkout';
import { FinishDialog, formatStrengthTime, HoldAction, HoldFinish, StrengthDialog, StrengthShell } from './strengthUi';
import { readStrengthRun, strengthElapsed, writeStrengthRun, type StrengthRun } from './strengthRun';
import { gymEngineEnabled, gymEngineProfile, gymInput, planFromDay, saveGymEnginePreference } from './gymEngineBridge';
import { permanentSwapSuggestion, rankSwapCandidates } from '../../../packages/engine-core/src/gym/planner';

type Row = ReturnType<typeof strengthSessionStats>['exercises'][number];

function ExerciseActionIcon({ icon }: { icon: 'add' | 'next' | 'delete' }) {
  return <svg className={'strength-action-icon strength-action-icon-' + icon} width="19" height="19" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {icon === 'add' && <path d="M12 5v14M5 12h14" />}
    {icon === 'next' && <path d="M12 4v15m-5-5 5 5 5-5" />}
    {icon === 'delete' && <path d="M3 6h18M9 6V4h6v2m4 0-1 14H6L5 6m5 4v6m4-6v6" />}
  </svg>;
}

function ExerciseQueue({ rows, current, select, reorder, disabled, exerciseName }: {
  rows: Row[]; current?: string; select: (id: string) => void; reorder: (order: string[]) => void; disabled: boolean;
  exerciseName: (row: Row) => string;
}) {
  const [highlight, setHighlight] = useState<{ source: number; destination: number } | null>(null);
  const list = useRef<HTMLOListElement>(null);
  const drag = useRef<{ pointer: number; source: number; destination: number; origin: number; y: number; moved: boolean; frame: number } | null>(null);
  const positions = useRef(new Map<string, number>());
  const orderKey = rows.map(row => row.exercise.id).join('/');
  useLayoutEffect(() => {
    const next = new Map<string, number>();
    const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    for (const row of Array.from(list.current?.querySelectorAll<HTMLElement>('[data-exercise]') ?? [])) {
      const id = row.dataset.exercise!;
      const top = row.offsetTop;
      next.set(id, top);
      const previous = positions.current.get(id);
      if (!reduceMotion && previous !== undefined && top !== previous) {
        row.animate([{ transform: 'translateY(' + (previous - top) + 'px)' }, { transform: 'translateY(0)' }],
          { duration: 180, easing: 'ease-out' });
      }
    }
    positions.current = next;
  }, [orderKey]);
  useEffect(() => () => { if (drag.current) cancelAnimationFrame(drag.current.frame); }, []);

  function move(from: number, to: number) {
    if (from === to || to < 0 || to >= rows.length) return;
    const order = rows.map(row => row.exercise.id);
    order.splice(to, 0, order.splice(from, 1)[0]);
    reorder(order);
  }

  function start(event: ReactPointerEvent<HTMLButtonElement>, index: number) {
    if (!event.isPrimary || event.button !== 0 || disabled) return;
    const element = event.currentTarget;
    element.setPointerCapture(event.pointerId);
    drag.current = { pointer: event.pointerId, source: index, destination: index, origin: event.clientY, y: event.clientY, moved: false, frame: 0 };
    setHighlight({ source: index, destination: index });
    function tick() {
      const state = drag.current;
      if (!state) return;
      if (!state.moved) { state.frame = requestAnimationFrame(tick); return; }
      const edge = 76;
      if (state.y < edge) window.scrollBy(0, -Math.min(16, (edge - state.y) / 3));
      else if (state.y > window.innerHeight - edge - 72) window.scrollBy(0, Math.min(16, (state.y - window.innerHeight + edge + 72) / 3));
      const items = Array.from(list.current?.querySelectorAll<HTMLLIElement>(':scope > li') ?? []);
      const next = items.findIndex(item => {
        const box = item.getBoundingClientRect();
        return state.y < box.top + box.height / 2;
      });
      const to = next === -1 ? rows.length - 1 : Math.max(0, next > state.source ? next - 1 : next);
      if (state.destination !== to) {
        state.destination = to;
        setHighlight({ source: state.source, destination: to });
      }
      state.frame = requestAnimationFrame(tick);
    }
    drag.current.frame = requestAnimationFrame(tick);
  }

  function end(event: ReactPointerEvent<HTMLButtonElement>, commit: boolean) {
    const state = drag.current;
    if (!state || event.pointerId !== state.pointer) return;
    cancelAnimationFrame(state.frame);
    drag.current = null;
    setHighlight(null);
    if (commit && state.moved) move(state.source, state.destination);
  }

  return <details className="strength-queue"><summary>Exercise List</summary>
    <ol ref={list}>{rows.map((row, index) => <li key={row.exercise.id} data-exercise={row.exercise.id}
      data-insertion={highlight?.destination === index && highlight.source !== index ? highlight.source < index ? 'after' : 'before' : undefined}
      data-dragging={highlight?.source === index} aria-current={row.exercise.id === current ? 'step' : undefined}>
      <button type="button" className="strength-queue-item" onClick={() => select(row.exercise.id)}>
        <strong>{exerciseName(row)}</strong>
        <small>{row.exercise.id === current && 'Current · '}{row.skipped ? 'Skipped · ' : row.completed ? 'Completed · ' : ''}
          {row.sets.length}{row.planned ? '/' + row.planned : ''} sets</small>
      </button>
      {rows.length > 1 && <button type="button" className="strength-grip" aria-label={'Reorder ' + exerciseName(row) + ' with arrow keys'}
        disabled={disabled} onPointerDown={event => start(event, index)}
        onPointerMove={event => {
          const active = drag.current;
          if (!active || active.pointer !== event.pointerId) return;
          active.y = event.clientY;
          active.moved ||= Math.abs(active.origin - active.y) >= 6;
        }}
        onPointerUp={event => end(event, true)} onPointerCancel={event => end(event, false)}
        onLostPointerCapture={event => end(event, false)}
        onKeyDown={event => {
          if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
          event.preventDefault();
          move(index, index + (event.key === 'ArrowUp' ? -1 : 1));
        }}><span aria-hidden="true">⠿</span></button>}
      {rows.length > 1 && <div className="strength-queue-moves">
        <button type="button" aria-label={'Move ' + exerciseName(row) + ' up'} disabled={disabled || index === 0} onClick={() => move(index, index - 1)}>↑</button>
        <button type="button" aria-label={'Move ' + exerciseName(row) + ' down'} disabled={disabled || index === rows.length - 1} onClick={() => move(index, index + 1)}>↓</button>
      </div>}
    </li>)}</ol>
  </details>;
}

export function StrengthActive({ session, workout, owner, back, review }: {
  session: LocalWorkout; workout: ReturnType<typeof useGymWorkout>; owner: string; back: () => void; review: (id: string) => void;
}) {
  const { draft } = session;
  const training = draft.gymWorkout!.training!;
  const [run, setRun] = useState(() => readStrengthRun(owner, draft));
  const [now, setNow] = useState(Date.now);
  const [picker, setPicker] = useState<'add' | 'swap' | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const dialogOrigin = useRef<DOMRect | undefined>(undefined);
  const [error, setError] = useState('');
  const [settledPreference, setSettledPreference] = useState('');
  const library = useExerciseCatalog(true);
  const workspace = useStrengthWorkspace();
  const stats = strengthSessionStats(draft);
  const rows = stats.exercises.filter(row => !row.skipped);
  const current = rows.find(row => row.exercise.id === run.current) ?? rows.find(row => !row.completed) ?? rows[0];
  const exercise = current?.exercise;
  const replacement = exercise && draft.gymAdjustments?.swaps[exercise.id];
  const item = replacement ?? exercise;
  const reference = item && (catalogExercise(library.catalog, item.exerciseId) ?? workspace.exercises.find(entry => entry.id === item.exerciseId));
  const index = current ? rows.indexOf(current) : -1;
  const next = rows[index + 1];
  const history = workout.history.map(entry => entry.draft);
  const gym = draft.gymWorkout?.gym;
  const modernSwap = picker==='swap' && !!training.engine && !!gym && !!library.catalog && !!exercise;
  const swapInput = modernSwap ? (() => {
    const date = new Intl.DateTimeFormat('sv-SE',{timeZone:draft.timeZone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(draft.startedAt));
    const input=gymInput({id:draft.id,owner,date,cutoff:training.engine!.cutoff,gym:gym!,
      exercises:[...library.catalog!.exercises,...workspace.exercises.filter(item=>!item.archived)],
      catalogVersion:training.engine!.catalogVersion,configVersion:training.engine!.configVersion,mode:training.mode,groups:training.muscles,intent:'CUSTOM',history:workout.history,
      equipmentWeights:workspace.gyms.find(item=>item.id===gym!.id)?.equipment});
    const plan=planFromDay(draft.gymWorkout!.day,date,training.mode,'CUSTOM',input.target);
    return {input,plan};
  })() : null;
  const ranked=swapInput && exercise ? rankSwapCandidates(swapInput.input,swapInput.plan,exercise.exerciseId) : [];
  const repeated=swapInput && exercise ? permanentSwapSuggestion(swapInput.input,exercise.exerciseId) : null;
  const knownPreference=gymEngineProfile().routineReplacements;
  const offer=repeated && exercise && repeated!==knownPreference?.[exercise.exerciseId] && repeated!==settledPreference && ranked.some(item=>item.exerciseId===repeated)
    ? (catalogExercise(library.catalog,repeated) ?? workspace.exercises.find(item=>item.id===repeated)) : undefined;
  function rememberSwap(accept:boolean) {
    if (!exercise || !offer || !swapInput) return;
    try {
      saveGymEnginePreference(profile=>accept ? {...profile,routineReplacements:{...profile.routineReplacements,[exercise.exerciseId]:offer.id}} :
        {...profile,swapDeclines:[...(profile.swapDeclines ?? []),{id:crypto.randomUUID(),workoutId:draft.id,day:swapInput.input.date,
          exerciseId:offer.id,originalId:exercise.exerciseId,kind:'SWAP_DECLINED' as const}].slice(-30)});
      setSettledPreference(offer.id);
    } catch {setError('Exercise preference could not be saved.');}
  }
  const mayChangeExercise = exercise && !draft.gymCompleted?.includes(exercise.id) && !workout.saving;
  const availableExercises = picker === 'swap' ? [...(library.catalog?.exercises ?? []), ...workspace.exercises.filter(entry => !entry.archived)] : [];
  const candidates = new Map(availableExercises.map(entry => [entry.id, entry]));
  const excluded = new Set(rows.map(row => (draft.gymAdjustments?.swaps[row.exercise.id] ?? row.exercise).exerciseId)
    .map(id => catalogExercise(library.catalog, id)?.id ?? id));
  if (reference) excluded.add(reference.id);
  const alternatives = modernSwap ? ranked.flatMap(({ exerciseId }) => {
    const entry = candidates.get(exerciseId);
    return entry ? [entry] : [];
  }) : picker === 'swap' && reference ? sessionAlternatives(availableExercises.map(entry => ({ ...entry, measurement: exerciseMeasurement(entry) })),
    exerciseGroups(reference, true), new Set(gym?.equipment ?? availableExercises.flatMap(entry => entry.requiredEquipment ?? [entry.equipment])),
    { ...reference, measurement: exerciseMeasurement(reference) }) : [];
  const topAlternatives = alternatives.filter(entry => !excluded.has(entry.id)).slice(0, 5);
  const suggestion = !gymEngineEnabled && training.mode === 'AI Assisted' && item && gym
    ? strengthRecommendation(history, gym.id, item.exerciseId, item.measurement) : undefined;

  useEffect(() => {
    const update = () => setNow(Date.now());
    const timer = window.setInterval(update, 500);
    document.addEventListener('visibilitychange', update);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', update); };
  }, []);

  function change(edit: (current: StrengthRun) => StrengthRun) {
    const next = edit(readStrengthRun(owner, draft));
    setRun(next);
    const stored = writeStrengthRun(owner, draft.id, next);
    if (!stored) setError('This device could not keep the current workout controls.');
    return stored;
  }
  function clearEdit(key: string) {
    change(current => { const edits = { ...current.edits }; delete edits[key]; return { ...current, edits }; });
  }
  function select(id: string) { setPicker(null); change(current => ({ ...current, current: id })); }
  function deleteExercise() {
    if (!mayChangeExercise || exercise.id !== deleteTarget) return;
    const nextId = next?.exercise.id ?? rows[index - 1]?.exercise.id;
    workout.adjust(session, { kind: 'skip-exercise', exerciseId: exercise.id }, () => {
      setDeleteTarget(null);
      if (nextId) select(nextId);
    });
  }
  function swapExercise(id: string) {
    const choice = candidates.get(id);
    if (!mayChangeExercise || !choice) return;
    const measurement = exerciseMeasurement(choice);
    const rankedChoice = ranked.find(entry => entry.exerciseId === choice.id);
    const dose = rankedChoice ? { count: rankedChoice.sets, minimum: rankedChoice.reps[0], maximum: rankedChoice.reps[1],
      ...(measurement === 'Weight + reps' && rankedChoice.loadKg !== null ? { loadKg: rankedChoice.loadKg } : {}) } : undefined;
    workout.adjust(session, { kind: 'swap', exerciseId: exercise.id, replacement: {
      exerciseId: choice.id, name: choice.name, equipment: choice.equipment, measurement, ...(dose ? { dose } : {}),
    } }, () => setPicker(null));
  }
  function togglePause() {
    const time = Date.now();
    change(current => ({ ...current, elapsed: strengthElapsed(current, time), running: current.running === null ? time : null }));
    setNow(time);
  }
  function finish() {
    const time = Math.max(Date.now(), Date.parse(draft.startedAt), ...(draft.gymSets ?? []).map(set => Date.parse(set.recordedAt)));
    if (!change(current => ({ ...current, running: null, pending: {
      at: new Date(time).toISOString(), elapsed: strengthElapsed(current, time), resume: current.running !== null,
    } }))) { setConfirm(false); return; }
    review(draft.id);
  }

  const actual = new Map(current?.sets.map(set => [gymSetKey(set), set]));
  const skippedSlots = new Set(draft.gymAdjustments?.skipped.map(gymSetKey));
  function targets() {
    if (!exercise) return [];
    return exercise.sets.flatMap(base => {
      const dose=replacement?.dose;
      const group=replacement ? {...base,loadKg:dose?.loadKg,minimum:dose?.minimum ?? base.minimum,maximum:dose?.maximum ?? base.maximum} : base;
      const planned=training.mode==='Free'?0:dose?.count ?? group.count;
      const required = Array.from({ length: planned || 1 }, (_, index) => index + 1);
      const optional = [...run.extras, ...(current?.sets ?? [])].filter(slot =>
        slot.exerciseId === exercise.id && slot.groupId === group.id && slot.number > planned).map(slot => slot.number);
      const numbers = [...new Set([...required, ...optional])].sort((a, b) => a - b);
      if (!numbers.length) numbers.push(1);
      const originalCount=draft.gymWorkout?.day.exercises.find(item=>item.id===exercise.id)?.sets.find(item=>item.id===group.id)?.count ?? group.count;
      return numbers.map(number => ({ exercise, group, number, extra: number > originalCount ? true as const : undefined, replacement }));
    });
  }

  function addSet() {
    if (!exercise) return;
    const group = exercise.sets.at(-1)!;
    const number = Math.max(group.count, ...targets().filter(target => target.group.id === group.id).map(target => target.number)) + 1;
    if (number > group.count + 30) return;
    change(current => ({ ...current, extras: [...current.extras, { exerciseId: exercise.id, groupId: group.id, number }] }));
  }

  function submit(target: GymSetTarget, existing: GymSet | undefined, value: string, load: string) {
    setError('');
    const measurement = replacement?.measurement ?? target.exercise.measurement;
    const loadKg = load.trim() && gymSetLoad(measurement) ? Number(load) : undefined;
    const recordedAt = existing?.recordedAt ?? new Date(Math.max(Date.now(), Date.parse(draft.startedAt))).toISOString();
    const original=draft.gymWorkout!.day.exercises.find(item=>item.id===target.exercise.id) ?? target.exercise;
    const performed = gymSet({ ...draft.gymWorkout!.day, exercises: [original] }, {
      ...existing, exerciseId: target.exercise.id, groupId: target.group.id, number: target.number,
      recordedAt, value: value.trim() ? Number(value) : gymEngineEnabled ? null : NaN, loadKg, extra: target.extra, replacement: existing ? existing.replacement : target.replacement,
      recommendation: existing?.recommendation ?? (training.mode !== 'Free' && training.mode !== 'Manual'
        ? gymTargetRecommendation(target, recordedAt) : undefined),
    }, draft.startedAt);
    if (!performed) { setError('Enter a valid weight and set result.'); return; }
    const saved = () => clearEdit(gymSetKey(performed));
    if (existing) void workout.correct(session, performed, saved);
    else void workout.record(session, performed, saved);
  }
  const targetsForExercise = targets();
  const lastGroup = exercise?.sets.at(-1);
  const canAddSet = lastGroup && (!targetsForExercise.length ||
    Math.max(...targetsForExercise.filter(target => target.group.id === lastGroup.id).map(target => target.number)) < lastGroup.count + 30);

  return <StrengthShell back={back} footer={<div className="strength-persistent">
    <button type="button" className="strength-neutral" onClick={togglePause}>{run.running === null ? 'Resume' : 'Pause'}</button>
    <HoldFinish key={String(confirm)} disabled={workout.saving} finish={trigger => {
      dialogOrigin.current = trigger.getBoundingClientRect(); setConfirm(true);
    }} />
  </div>}>
    <header className="strength-header">
      {workout.pendingByWorkout[draft.id] === 'review' && <p role="alert">Sync needs attention. Check the active workout on your other device.</p>}
      <h1>{draft.title}</h1>
      <p className={training.mode === 'AI Assisted' ? 'strength-ai' : undefined}>{training.mode}{run.running === null ? ' · Paused' : ''}</p>
      <span className="strength-timer" aria-label="Active duration">{formatStrengthTime(strengthElapsed(run, now))}</span>
      <p>{rows.length ? 'Exercise ' + (index + 1) + ' / ' + rows.length + ' · ' : ''}
        {stats.logged} completed {stats.logged === 1 ? 'set' : 'sets'}</p>
      {training.engine?.selfManagedAbs && <p>Core training is self-managed.</p>}
      {rows.length > 0 && <progress aria-label="Completed exercises" max={rows.length} value={rows.filter(row => row.completed).length} />}
    </header>
    {item && <section className="strength-current">
      <ActiveExerciseDemo key={item.exerciseId} exerciseId={reference?.id ?? item.exerciseId} name={item.name}
        shares={reference?.muscleShares} fallback={reference
          ? <ExerciseMuscleMap primary={reference.primaryMuscles} secondary={reference.secondaryMuscles} />
          : <p>{item.name} · {item.equipment}</p>} />
      <div className="strength-exercise-heading">
        <h2>{item.name}</h2>
        <button type="button" className="strength-delete-exercise" aria-label={'Delete ' + item.name}
          aria-haspopup="dialog" disabled={!mayChangeExercise} onClick={event => {
            if (exercise) { dialogOrigin.current = event.currentTarget.getBoundingClientRect(); setDeleteTarget(exercise.id); }
          }}>
          <ExerciseActionIcon icon="delete" />
        </button>
      </div>
      <p>{reference ? exerciseGroups(reference).join(' · ') : item.equipment}</p>
      {reference?.instructions?.length ? <details><summary>Exercise instructions</summary><ol>{reference.instructions.map((line, i) => <li key={i}>{line}</li>)}</ol></details> : null}
      {gym && !canPerformExercise(reference ?? item, new Set(gym.equipment)) &&
        <p className="strength-info">Equipment is unconfirmed at {gym.name}. Choose an alternative if needed.</p>}
      {suggestion && <p className="strength-ai">Comparable sets suggest {suggestion.kg} kg × {suggestion.reps} reps.</p>}
      <div className="strength-set-wrap"><table className="strength-set-table">
        <thead><tr><th scope="col">SET</th><th scope="col">KG</th>
          <th scope="col">{item.measurement === 'Duration' ? 'SEC' : item.measurement === 'Distance' ? 'M' : 'REPS'}</th><th scope="col">DONE</th></tr></thead>
        <tbody>{targetsForExercise.map((target, index) => {
          const key = gymSetKey({ exerciseId: target.exercise.id, groupId: target.group.id, number: target.number });
          const set = actual.get(key);
          const edited = run.edits[key];
          const useTemplateTargets = draft.gymWorkout?.mode === 'template' && !target.extra && !target.replacement && !set;
          const weight = edited?.load ?? set?.loadKg?.toString() ?? (useTemplateTargets ? target.group.loadKg?.toString() : undefined) ?? '';
          const value = edited?.value ?? set?.value?.toString() ?? (useTemplateTargets ? target.group.minimum?.toString() : undefined) ?? '';
          const recommend = training.mode === 'Guided' || training.mode === 'AI Assisted';
          const skip = skippedSlots.has(key);
          const slot = { exerciseId: target.exercise.id, groupId: target.group.id, number: target.number };
          const field = (keyName: 'value' | 'load', text: string) =>
            change(previous => ({ ...previous, edits: { ...previous.edits, [key]: { ...previous.edits[key], [keyName]: text } } }));
          return <tr key={key} data-done={!!set}><th scope="row">{index + 1}</th>
            <td>{gymSetLoad(item.measurement) ? <input type="number" inputMode="decimal" min={0} max={2000} step="any"
              aria-label={gymSetLoad(item.measurement) + ' set ' + (index + 1)} value={weight}
              placeholder={recommend && (suggestion?.kg ?? target.group.loadKg) !== undefined ? String(suggestion?.kg ?? target.group.loadKg) : '—'}
              onChange={event => field('load', event.target.value)} disabled={skip || workout.saving} /> : '—'}</td>
            <td><input type="number" inputMode="numeric" min={1} max={gymSetMetric(item.measurement).max}
              aria-label={gymSetMetric(item.measurement).label + ' set ' + (index + 1)} value={value}
              placeholder={recommend ? String(suggestion?.reps ?? target.group.minimum ?? '—') : '—'}
              onChange={event => field('value', event.target.value)} disabled={skip || workout.saving} /></td>
            <td>{skip ? <button type="button" className="strength-set-tick" disabled={workout.saving}
              onClick={() => workout.adjust(session, { kind: 'restore', slot })}>Restore</button>
              : <button type="button" className="strength-set-tick" aria-label={(set && !edited ? 'Undo' : set ? 'Save changes to' : 'Complete') + ' set ' + (index + 1)}
                disabled={workout.saving} onClick={() => set && !edited ? void workout.undoStrengthSet(session, set)
                  : submit(target, set, value || (recommend && !gymEngineEnabled ? String(suggestion?.reps ?? target.group.minimum ?? '') : ''),
                    edited?.load ?? (weight || (recommend && !gymEngineEnabled ? String(suggestion?.kg ?? target.group.loadKg ?? '') : '')))}>
                {set && !edited ? <span aria-hidden="true">✓</span> : set ? 'Save' : 'Done'}</button>}</td>
          </tr>;
        })}</tbody>
      </table></div>
      <div className="strength-exercise-actions">
        <button className="strength-neutral" type="button" disabled={!canAddSet || workout.saving} onClick={addSet}>
          <ExerciseActionIcon icon="add" />Add set
        </button>
        <button type="button" className="strength-neutral" disabled={!next || workout.saving} onClick={() => next && select(next.exercise.id)}>
          <ExerciseActionIcon icon="next" />Next exercise
        </button>
        <button type="button" className="strength-neutral" aria-haspopup="dialog" disabled={!mayChangeExercise}
          onClick={event => { dialogOrigin.current = event.currentTarget.getBoundingClientRect(); setPicker('swap'); }}>Swap exercise</button>
      </div>
    </section>}
    {next && <section className="strength-up-next"><h2>Up Next</h2><p>{draft.gymAdjustments?.swaps[next.exercise.id]?.name ?? next.exercise.name}</p></section>}
    {rows.length > 0 && <ExerciseQueue rows={rows} current={exercise?.id} select={select}
      disabled={workout.saving} exerciseName={row => draft.gymAdjustments?.swaps[row.exercise.id]?.name ?? row.exercise.name} reorder={order => {
        let position = 0;
        workout.adjust(session, { kind: 'reorder', order: stats.exercises.map(row => row.skipped ? row.exercise.id : order[position++]) });
      }} />}
    {!item && <p>Log an exercise when you are ready.</p>}
    {!picker && <button type="button" className="strength-neutral" onClick={() => setPicker('add')}>Add exercise</button>}
    {picker === 'add' && <WorkoutExercisePicker gym={gym} saving={workout.saving} library={library}
      close={() => setPicker(null)} save={replacement => {
        if (replacement) {
          const id = crypto.randomUUID();
          workout.adjust(session, { kind: 'add', exercise: { id, ...replacement } }, () => select(id));
        }
      }} />}
    {picker === 'swap' && item && <StrengthDialog title="Swap exercise" origin={dialogOrigin.current}
      description="Choose a replacement for the remaining sets. Recorded sets stay in your workout." close={() => setPicker(null)}>
      {!library.catalog && !library.failed && <p role="status">Loading alternatives…</p>}
      {library.failed && <button type="button" className="strength-neutral" onClick={library.retry}>Retry exercise library</button>}
      {topAlternatives.length > 0 ? <ol className="strength-swap-list">
        {topAlternatives.map(entry => <li key={entry.id}>
          <button type="button" className="strength-neutral" disabled={!mayChangeExercise} onClick={() => swapExercise(entry.id)}>
            <strong>{entry.name}</strong><small>{entry.equipment}</small>
          </button>
        </li>)}
      </ol> : library.catalog && <p role="status">No suitable alternatives found.</p>}
      {offer && <div className="strength-swap-preference"><p>Use {offer.name} in future generated workouts?</p>
        <button type="button" className="strength-neutral" onClick={() => rememberSwap(true)}>Use in future</button>
        <button type="button" className="strength-neutral" onClick={() => rememberSwap(false)}>Keep current routine</button>
      </div>}
      <button type="button" className="strength-neutral" autoFocus onClick={() => setPicker(null)}>Cancel</button>
    </StrengthDialog>}
    {deleteTarget && exercise?.id === deleteTarget && item && <StrengthDialog title="Delete exercise?" origin={dialogOrigin.current}
      description={`Remove ${item.name} from this workout? Recorded sets will stay in your workout history. Hold Delete for 3 seconds to confirm.`}
      close={() => setDeleteTarget(null)}>
      <button type="button" className="strength-neutral" autoFocus disabled={workout.saving} onClick={() => setDeleteTarget(null)}>Cancel</button>
      <HoldAction label="Delete" disabled={!mayChangeExercise} onHold={deleteExercise} />
    </StrengthDialog>}
    {(error || workout.error) && <p role="alert">{error || workout.error}</p>}
    {confirm && <FinishDialog origin={dialogOrigin.current} incomplete={rows.filter(row => row.planned > 0 && !row.completed).length}
      confirm={finish} resume={() => setConfirm(false)} />}
  </StrengthShell>;
}
