import { useEffect, useMemo, useState } from 'react';
import { muscleGroups, trainingModes, type MuscleGroup, type TrainingMode } from '../../../packages/user-sync/src/strengthSession';
import { canPerformExercise } from '../../../packages/user-sync/src/gymProfile';
import type { GroupDashboard, SharedGymProfile } from '../../../packages/user-sync/src/together';
import type { GymWorkoutSource, WorkoutGym } from '../../../packages/user-sync/src/workoutSession';
import type { ProgramDay, StrengthGoal, StrengthRotation } from '../../../packages/user-sync/src/strengthProgram';
import { exerciseGroups, generateSession, sessionAlternatives, strengthFocusGroups, type SessionExercise } from '../../../packages/engine-core/src/strengthSession';
import { workoutRequest } from '../../account/api';
import { GymEditor } from '../exercises/GymProfiles';
import { exerciseMeasurement } from '../exercises/catalog';
import { readStrengthWorkspace, useStrengthWorkspace, workoutGymSnapshot } from '../exercises/strengthWorkspace';
import { useExerciseCatalog } from '../exercises/useExerciseCatalog';
import type { TrainingEntry } from '../../journal';
import type { ActivePlan } from '../activePlan';
import { cachedGymPrograms, readRotation } from './programApi';
import type { useGymWorkout } from './GymWorkout';
import { useGymTemplates, type GymTemplate } from './gymTemplates';
import { StrengthShell, readLocal, writeLocal } from './strengthUi';
import { futureVolumeAdjustment, generateGymDay, gymEngineEnabled, gymInput } from './gymEngineBridge';
import type { GymEngineStamp } from '../../../packages/user-sync/src/strengthSession';

export const setupSteps = ['gym', 'focus', 'saved', 'muscles', 'mode'] as const;
export type SetupStep = typeof setupSteps[number];
type Shared = SharedGymProfile & { group: string; groupName: string };
type Selection = { gym?: string; focus?: 'planned' | 'custom'; muscles: MuscleGroup[]; mode?: TrainingMode; template?: string };
const empty: Selection = { muscles: [] };
const descriptions: Record<TrainingMode, string> = {
  'AI Assisted': 'Adapt targets using your recent workouts, training goal and equipment.',
  Guided: 'Follow a structured routine with set targets and demonstrations.',
  Manual: 'Choose exercises and control sets, weights and repetitions.',
  Free: 'Track your active time. Log exercises and sets if you want.',
};
const newGym = { id: '', name: '', complete: false, archived: false, equipment: [] };
type PlanRow = ActivePlan['sessions'][number];
type ScheduledOption = { entryId: string; day: string; title?: string; revisionId?: string; definition?: PlanRow };

function plannedMuscles(row?: PlanRow): MuscleGroup[] {
  const definition = row?.workout;
  const focus = definition && 'strengthFocus' in definition ? definition.strengthFocus : undefined;
  return strengthFocusGroups(focus);
}

export function StrengthSetup({ owner, day, step, backwards, go, leave, open, plan, personalSchedule, completed, workout, goal, requested, online }: {
  owner: string; day: string; step: SetupStep; backwards?: boolean; go: (step: SetupStep, backwards?: boolean) => void; leave: () => void; open: () => void;
  plan: ActivePlan | null; personalSchedule: readonly TrainingEntry[]; completed: Set<string>; workout: ReturnType<typeof useGymWorkout>;
  goal: StrengthGoal; requested?: string; online: boolean;
}) {
  const key = 'forth.strength.setup.' + owner;
  const lastKey = 'forth.strength.gym.' + owner;
  const [selection, setSelection] = useState<Selection>(() => readLocal(key, empty));
  const [shared, setShared] = useState<Shared[]>([]);
  const [sharedState, setSharedState] = useState('Loading shared gyms…');
  const [attempt, setAttempt] = useState(0);
  const [adding, setAdding] = useState(false);
  const [approved, setApproved] = useState(false);
  const [rotation, setRotation] = useState<StrengthRotation | null>(() => cachedGymPrograms(owner).rotation);
  const workspace = useStrengthWorkspace();
  const library = useExerciseCatalog(true);
  const templates = useGymTemplates();
  const selectedTemplate = templates.find(item => item.id === selection.template);

  useEffect(() => {
    if (!online) { setShared([]); setSharedState('Connect to verify shared gyms.'); return; }
    const request = new AbortController();
    setSharedState('Loading shared gyms…');
    void workoutRequest<GroupDashboard>('together', undefined, request.signal).then(async ({ groups }) => {
      const results = await Promise.allSettled(groups.map(async group => {
        const { profiles } = await workoutRequest<{ profiles: SharedGymProfile[] }>('together/gyms?' +
          new URLSearchParams({ group: group.id }), undefined, request.signal);
        return profiles.filter(profile => !profile.profileId).map(profile => ({ ...profile, group: group.id, groupName: group.name }));
      }));
      if (request.signal.aborted) return;
      setShared(results.flatMap(result => result.status === 'fulfilled' ? result.value : []));
      setSharedState(results.some(result => result.status === 'rejected') ? 'Some shared gyms could not be verified.' : '');
    }).catch(() => { if (!request.signal.aborted) { setShared([]); setSharedState('Shared gyms could not be loaded.'); } });
    void readRotation(owner, request.signal).then(value => { if (!request.signal.aborted) setRotation(value); }).catch(() => {});
    return () => request.abort();
  }, [owner, online, attempt]);

  function change(next: Selection) {
    setSelection(next); writeLocal(key, next); setApproved(false);
  }
  function clear() { writeLocal(key, empty); }
  const personal = workspace.gyms.filter(gym => !gym.archived);
  const last = readLocal(lastKey, '');
  personal.sort((a, b) => Number(b.id === last) - Number(a.id === last));
  const sharedOptions = [...shared].sort((a, b) => Number(b.id === last) - Number(a.id === last));
  const personalGym = personal.find(gym => gym.id === selection.gym);
  const sharedGym = shared.find(gym => gym.id === selection.gym);
  const gym = workoutGymSnapshot(personalGym ?? (sharedGym && { ...sharedGym.profile, id: sharedGym.id, archived: false }));
  const available = new Set(gym?.equipment);
  const candidates: (ScheduledOption & { time?: string })[] = [];
  if (plan?.revisionId) for (const row of plan.sessions) {
    const entryId = 'cloud-plan/' + row.id;
    if (row.sport === 'STRENGTH' && !row.status && !row.linkedActivityId && !completed.has(entryId) && row.day >= day) {
      candidates.push({ entryId, day: row.day, title: row.title, time: row.scheduledTime, revisionId: plan.revisionId, definition: row });
    }
  }
  for (const row of personalSchedule) {
    if (row.sport === 'Strength training' && row.planned && !row.skipped && !completed.has(row.id) && row.day >= day) {
      candidates.push({ entryId: row.id, day: row.day, title: row.cloudTitle || row.sport, time: row.scheduledTime });
    }
  }
  candidates.sort((a, b) => a.day.localeCompare(b.day) || (a.time ?? '').localeCompare(b.time ?? ''));
  const scheduled = candidates.find(row => row.entryId === requested) ?? candidates[0];
  const legacyRotationDay = !scheduled && !plan?.sessions.some(row => row.sport === 'STRENGTH')
    ? rotation?.program.draft.days.find(item => item.id === rotation.nextDayId) : undefined;
  const planName = scheduled?.title || legacyRotationDay?.name || 'Strength training';
  const catalog = useMemo(() => [
    ...(library.catalog?.exercises.map(item => ({ ...item, measurement: exerciseMeasurement(item) })) ?? []),
    ...workspace.exercises.filter(item => !item.archived),
  ], [library.catalog, workspace.exercises]);
  const catalogMap = new Map<string, SessionExercise>();
  for (const item of catalog) {
    catalogMap.set(item.id, item);
    for (const id of item.legacyIds ?? []) catalogMap.set(id, item);
  }
  const plannedTarget = legacyRotationDay && catalog.length
    ? [...new Set(legacyRotationDay.exercises.flatMap(item => {
      const match = catalogMap.get(item.exerciseId);
      return match ? exerciseGroups(match, true) : [];
    }))] : plannedMuscles(scheduled?.definition);
  const target = selection.focus === 'custom' ? selection.muscles : plannedTarget;
  const ready = !!gym && !!selection.mode && workout.ready && !workout.saving && (selection.focus === 'custom' ? target.length > 0 : !!(scheduled || legacyRotationDay));
  const rotationRoutine = selection.focus === 'planned' ? legacyRotationDay : undefined;
  const unavailable = rotationRoutine?.exercises.filter(item =>
    !canPerformExercise(catalogMap.get(item.exerciseId) ?? item, available)) ?? [];
  const mode = selection.mode;
  const history = workout.history;
  const modern = gymEngineEnabled && !rotationRoutine && (mode === 'Guided' || mode === 'AI Assisted');
  const focus = selection.focus;
  const version = library.catalog?.metadata.version;
  const targetKey = target.join('/');
  const equipmentWeights = personalGym?.equipment ?? sharedGym?.profile.equipment;
  const equipmentKey = JSON.stringify([equipmentWeights ?? [], gym?.machineScales ?? []]);
  const generatedRotation = rotation?.program.draft.generation;
  const rotationStamp = useMemo(() => {
    if (!gymEngineEnabled || mode!=='AI Assisted' || !rotationRoutine || unavailable.length || !gym || !version ||
      generatedRotation?.version!=='strength-plan-3' || generatedRotation.edited || step!=='mode') return undefined;
    const input=gymInput({id:rotationRoutine.id,owner,date:day,cutoff:new Date().toISOString(),gym,exercises:catalog,
      catalogVersion:version,mode,groups:target,intent:'PLAN_DAY',history,goal,equipmentWeights});
    return futureVolumeAdjustment(input,rotationRoutine,history);
  },[mode,rotationRoutine,unavailable.length,gym?.id,version,generatedRotation,step,owner,day,catalog,targetKey,history,goal,equipmentKey]);
  const preview = useMemo(() => {
    if (!modern || !mode || !gym || !version || !targetKey || step !== 'mode') return undefined;
    return generateGymDay(gymInput({ id:'preview', owner, date:day, cutoff:new Date().toISOString(), gym,
      exercises:catalog, catalogVersion:version, mode, groups:target, intent:focus==='planned'?'PLAN_DAY':'CUSTOM',
      history, goal, equipmentWeights }), planName, ()=>'preview');
  }, [modern,mode,gym?.id,equipmentKey,version,step,owner,day,catalog,targetKey,focus,history,goal,planName]);
  const generated = !modern && mode && catalog.length && gym && (mode === 'Guided' || mode === 'AI Assisted') && !rotationRoutine
    ? generateSession({ id: 'preview', name: 'Strength training', muscles: target, mode, goal, gymId: gym.id,
      available, catalog, history: workout.history.map(item => item.draft) }, () => 'preview') : undefined;
  const requiresApproval = !!mode && mode !== 'Free' && mode !== 'Manual' &&
    (!!unavailable.length || !!(generated && generated.unavailable.length));
  const canStart = ready && (!requiresApproval || approved) &&
    (mode === 'Free' || mode === 'Manual' || !!library.catalog && (!modern || !!preview?.day.exercises.length));

  function start(mode: TrainingMode, gym: WorkoutGym) {
    const id = crypto.randomUUID();
    const name = selection.focus === 'planned' ? planName.trim().slice(0, 80) : target.length === 1 ? target[0] + ' workout' : 'Custom strength workout';
    const history = workout.history.map(item => item.draft);
    let source: GymWorkoutSource;
    let engine: GymEngineStamp | undefined;
    if (rotation && rotationRoutine && !unavailable.length && (mode === 'Guided' || mode === 'AI Assisted')) {
      if (mode==='AI Assisted') engine=rotationStamp;
      source = { day: rotationRoutine, programId: rotation.program.programId, programRevision: rotation.program.revision,
        programName: rotation.program.draft.name, rotationRevision: rotation.selectionRevision };
    } else {
      let routine: ProgramDay;
      if (modern && preview?.day.exercises.length) {
        engine = preview.engine;
        routine = { id, name, exercises: preview.day.exercises.map(item => ({ ...item, id:crypto.randomUUID(),
          sets:item.sets.map(group=>({...group,id:crypto.randomUUID()})) })) };
      } else {
        routine = generateSession({ id, name, muscles: target, mode, goal, gymId: gym.id, available, catalog, history },
          () => crypto.randomUUID()).day;
      }
      if (rotationRoutine && (mode === 'Guided' || mode === 'AI Assisted')) {
        routine = { id, name, exercises: rotationRoutine.exercises.flatMap(item => {
          const match = catalogMap.get(item.exerciseId);
          if (canPerformExercise(match ?? item, available)) return [item];
          const alternative = match && sessionAlternatives(catalog, exerciseGroups(match, true), available, match).find(candidate => candidate.measurement === item.measurement);
          return alternative ? [{ ...item, exerciseId: alternative.id, name: alternative.name, equipment: alternative.equipment,
            sets: item.sets.map(set => ({ ...set, loadKg: undefined })) }] : [];
        }) };
      }
      source = selection.focus === 'planned' && scheduled
        ? { mode: 'scheduled', day: routine, schedule: { entryId: scheduled.entryId, date: scheduled.day,
          sport: 'Strength training', ...(scheduled.revisionId ? { planRevision: scheduled.revisionId } : {}) } }
        : { mode: 'custom', day: routine };
    }
    workout.startStrength(source, id, gym, { mode, muscles: target, ...(engine ? { engine } : {}), ...(sharedGym ? { sharedGroup: sharedGym.group } : {}) }, () => {
      clear(); writeLocal(lastKey, gym.id); open();
    });
  }

  function startTemplate(template: GymTemplate, gym: WorkoutGym) {
    const routine = template.draft.days[0];
    const muscles = [...new Set(routine.exercises.flatMap(exercise => {
      const match = catalogMap.get(exercise.exerciseId);
      return match ? exerciseGroups(match, true) : [];
    }))];
    workout.startStrength({
      mode: 'template', templateId: template.id, templateRevision: template.revision, templateName: template.draft.name,
      day: { ...routine, name: template.draft.name.slice(0, 80).trimEnd() },
    }, crypto.randomUUID(), gym, { mode: 'Manual', muscles, ...(sharedGym ? { sharedGroup: sharedGym.group } : {}) }, () => {
      clear(); writeLocal(lastKey, gym.id); open();
    });
  }

  const back = () => {
    if (step === 'gym') leave();
    else if (step === 'mode') go(selection.focus === 'custom' ? 'muscles' : 'focus', true);
    else go(step === 'muscles' || step === 'saved' ? 'focus' : 'gym', true);
  };
  function locationCard(id: string, name: string, equipment: string[] = [], subtitle?: string) {
    const gymName = name.trim().toLowerCase();
    const home = !subtitle && gymName === 'home';
    const jungle = !subtitle && (gymName === 'jungle gym' || gymName === 'jungle');
    return <button key={id} className="strength-choice" type="button" aria-pressed={selection.gym === id}
      onClick={() => change({ ...selection, gym: id })}><strong className="strength-gym-name">
        {(home || jungle) && <svg className={home ? 'strength-home-icon' : 'strength-jungle-icon'} aria-hidden="true"
          viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          {home ? <path d="m3 10 9-7 9 7M5 9v11h5v-6h4v6h5V9" />
            : <path d="M2 10v4m3-7v10m3-10v10m0-5h8m0-5v10m3-10v10m3-7v4" />}
        </svg>}
        {name}
      </strong>
      {subtitle && <small>{subtitle} · {equipment.length ? equipment.join(' · ') : 'Equipment unconfirmed'}</small>}</button>;
  }

  return <StrengthShell back={back} step={step} backwards={backwards} footer={step === 'gym' ? <button className="strength-next" disabled={!gym || adding}
    onClick={() => go('focus')}>Continue</button> : step === 'muscles' ? <button className="strength-next" disabled={!selection.muscles.length}
    onClick={() => go('mode')}>Continue</button> : step === 'mode' ? <button className="strength-next" disabled={!canStart}
    onClick={() => { if (mode && gym && canStart) start(mode, gym); }}>{workout.saving ? 'Starting…' : 'Start Training'}</button>
    : step === 'saved' && selectedTemplate && <button className="strength-next" disabled={!gym || !workout.ready || workout.saving}
      onClick={() => { if (gym) startTemplate(selectedTemplate, gym); }}>{workout.saving ? 'Starting…' : 'Start Workout'}</button>}>
    {step === 'gym' && <>
      <h1>Where are you training?</h1><p>Select your training location.</p>
      <h2>My Gyms</h2><div className="strength-options">{personal.map(item =>
        locationCard(item.id, item.name))}</div>
      {adding ? <GymEditor gym={newGym} close={() => setAdding(false)} done={() => {
        const before = new Set(personal.map(item => item.id));
        const added = readStrengthWorkspace().gyms.find(item => !before.has(item.id));
        if (added) change({ ...selection, gym: added.id });
        setAdding(false);
      }} /> : <button type="button" className="strength-neutral" onClick={() => setAdding(true)}>Add a new gym</button>}
      <h2>Shared via Together</h2>
      {sharedOptions.length > 0 ? <div className="strength-options">{sharedOptions.map(item =>
        locationCard(item.id, item.profile.name, workoutGymSnapshot({ ...item.profile, id: item.id, archived: false })?.equipment ?? [], item.groupName))}</div>
        : <p role="status">{sharedState || 'No gyms have been shared with you.'}</p>}
      {online && sharedState.includes('could not') && <button className="strength-neutral" type="button" onClick={() => setAttempt(value => value + 1)}>Retry shared gyms</button>}
    </>}
    {step === 'focus' && <>
      <h1>What are we training today?</h1>
      {scheduled && scheduled.day > day && <p>Today is a rest day for strength training.</p>}
      {scheduled || legacyRotationDay ? <button className="strength-choice" onClick={() => { change({ ...selection, focus: 'planned' }); go('mode'); }}>
        <strong>{scheduled && scheduled.day > day ? 'Start next workout now' : 'Follow my plan'}</strong>
        <small>{planName}{scheduled ? ' · ' + scheduled.day : ' · Next in your rotation'}</small>
        {plannedTarget.length > 0 && <small>{plannedTarget.join(' · ')}</small>}
      </button> : <p>No strength workout is scheduled.</p>}
      <button className="strength-choice" onClick={() => { change({ ...selection, focus: 'custom' }); go('muscles'); }}>
        <strong>Custom Workout</strong><small>Choose the muscle groups you want to train.</small>
      </button>
      <button className="strength-choice" type="button" onClick={() => go('saved')}>
        <strong>Saved workouts</strong><small>Start from a workout template.</small>
      </button>
    </>}
    {step === 'saved' && <>
      <h1>Saved workouts</h1>
      {!gym && <button type="button" className="strength-neutral" onClick={() => go('gym', true)}>Choose a training location</button>}
      {templates.length ? <div className="strength-options">{templates.map(template => {
        const exercises = template.draft.days[0].exercises;
        const count = exercises.reduce((total, exercise) => total + exercise.sets.reduce((sum, set) => sum + set.count, 0), 0);
        return <button className="strength-choice" type="button" key={template.id} aria-pressed={selectedTemplate?.id === template.id}
          onClick={() => change({ ...selection, template: template.id })}>
          <strong>{template.draft.name}</strong>
          <small>{count} {count === 1 ? 'set' : 'sets'} · {[...new Set(exercises.map(exercise => exercise.name))].join(', ')}</small>
        </button>;
      })}</div> : <p>Save a template from a workout summary to see it here.</p>}
      {workout.error && <p role="alert">{workout.error}</p>}
    </>}
    {step === 'muscles' && <>
      <h1>Choose your focus.</h1><p>Select one or more muscle groups.</p>
      <div className="strength-muscles">{muscleGroups.map(muscle => <button className="strength-choice" type="button" key={muscle}
        aria-pressed={selection.muscles.includes(muscle)} onClick={() => change({ ...selection, muscles: selection.muscles.includes(muscle)
          ? selection.muscles.filter(item => item !== muscle) : [...selection.muscles, muscle] })}>{muscle}
        {selection.muscles.includes(muscle) && <span aria-hidden="true">✓</span>}</button>)}</div>
    </>}
    {step === 'mode' && <>
      <h1>Train your way.</h1>
      <p>{selection.focus === 'planned' && planName + ' · '}{target.join(' · ') || 'Strength training'}</p>
      <div className="strength-options">{trainingModes.map(item => <button type="button" key={item}
        className={'strength-choice' + (item === 'AI Assisted' ? ' strength-ai' : '')} aria-pressed={mode === item}
        onClick={() => change({ ...selection, mode: item })}><strong>{item}</strong><small>{descriptions[item]}</small></button>)}</div>
      {requiresApproval && <section className="strength-approval">
        <h2>Review equipment changes</h2>
        {unavailable.length > 0 && <p>Equipment is unconfirmed for {unavailable.map(item => item.name).join(', ')}.
          The Engine will use compatible alternatives where available.</p>}
        {!!generated?.unavailable.length && <p>No confirmed exercise for {generated.unavailable.join(', ')} at this gym.</p>}
        <label><input type="checkbox" checked={approved} onChange={event => setApproved(event.target.checked)} />Use this adjusted workout</label>
      </section>}
      {mode && mode !== 'Manual' && mode !== 'Free' && !library.catalog && <p role="status">{library.failed
        ? <button type="button" className="strength-neutral" onClick={library.retry}>Retry exercise catalog</button> : 'Opening the exercise catalog…'}</p>}
      {modern && preview && !preview.day.exercises.length && <p role="status">No compatible workout fits this selection. Choose another gym or edit the training focus.</p>}
      {workout.error && <p role="alert">{workout.error}</p>}
    </>}
  </StrengthShell>;
}
