import { engineVersion, gymPolicies, gymPolicy, schemaVersion } from '../../../packages/engine-core/src/gym/config';
import { gymGoals, type GymActual, type GymExercise, type GymInput, type GymPlan, type GymProfile, type GymGoal, type TrainingExercise } from '../../../packages/engine-core/src/gym/contracts';
import { generateGymSession, reduceUpcomingRotation } from '../../../packages/engine-core/src/gym/planner';
import { exerciseGroups } from '../../../packages/engine-core/src/strengthSession';
import { gymSessionDay } from '../../../packages/user-sync/src/gymAdjustment';
import { gymSetKey, gymSetType } from '../../../packages/user-sync/src/gymSet';
import { gymEquipmentType, gymMachines, type GymEquipment, type GymMachineScale } from '../../../packages/user-sync/src/gymProfile';
import { gymModeSettingsKey } from '../../../packages/user-sync/src/contract';
import type { ProgramDay, StrengthGoal } from '../../../packages/user-sync/src/strengthProgram';
import { applyGymVolumeAdjustment, type GymEngineStamp, type MuscleGroup, type TrainingMode } from '../../../packages/user-sync/src/strengthSession';
import type { WorkoutGym } from '../../../packages/user-sync/src/workoutSession';
import { userStorage } from '../../sync/storage';
import type { Exercise } from '../exercises/catalog';
import { exerciseMeasurement } from '../exercises/catalog';
import type { LocalWorkout } from './GymWorkout';

export const gymEngineEnabled = import.meta.env.VITE_FORTH_GYM_ENGINE !== 'false';
const configuredPolicy=import.meta.env.VITE_FORTH_GYM_POLICY;
const defaultPolicy=gymPolicies.includes(configuredPolicy) ? configuredPolicy : gymPolicy().version;
const freeWeights = new Set(['Barbell','Dumbbell','Kettlebell','EZ Curl Bar','Trap Bar','Weight Plate']);
const machines = new Set<string>(gymMachines);
const legacyGoals: Record<StrengthGoal,GymGoal> = {
  'Build muscle':'HYPERTROPHY','Build strength':'STRENGTH','Muscular endurance':'ENDURANCE',
  'Athletic performance':'ATHLETICISM','Personal record':'STRENGTH',
};

export function saveGymEnginePreference(update:(profile:GymProfile)=>GymProfile) {
  const stored=JSON.parse(userStorage.getItem(gymModeSettingsKey) ?? '{}') ?? {};
  userStorage.setItem(gymModeSettingsKey,JSON.stringify({...stored,engine:update(gymEngineProfile())}));
}

export function gymEngineProfile(goal?: StrengthGoal): GymProfile {
  let saved: Partial<GymProfile> = {};
  try { saved = JSON.parse(userStorage.getItem(gymModeSettingsKey) ?? '{}')?.engine ?? {}; } catch { /* An unreadable preference is unset. */ }
  const strings = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string=>typeof item==='string').slice(0,100) : [];
  return {
    experience: saved.experience==='INTERMEDIATE' || saved.experience==='ADVANCED' ? saved.experience : 'BEGINNER',
    goals: Array.isArray(saved.goals) ? gymGoals.filter(item=>saved.goals!.includes(item)) : goal ? [legacyGoals[goal]] : [],
    absMode: saved.absMode==='SELF_AT_END' ? 'SELF_AT_END' : 'ENGINE_WEEKLY',
    priorityMuscles:strings(saved.priorityMuscles), favorite:strings(saved.favorite), avoid:strings(saved.avoid),
    ...(saved.routineReplacements && typeof saved.routineReplacements==='object' ? {routineReplacements:Object.fromEntries(
      Object.entries(saved.routineReplacements).filter(([key,value])=>key.length<=150 && typeof value==='string' && value.length<=150).slice(-50))} : {}),
    ...(Array.isArray(saved.swapDeclines) ? {swapDeclines:saved.swapDeclines.filter(event=>event?.kind==='SWAP_DECLINED' &&
      typeof event.day==='string' && /^\d{4}-\d{2}-\d{2}$/.test(event.day)).slice(-30)} : {}),
    ...(Number.isInteger(saved.durationMinutes) && saved.durationMinutes!>0 && saved.durationMinutes!<=1440 ? {durationMinutes:saved.durationMinutes} : {}),
  };
}

function patternOf(name: string) {
  const label = name.toLowerCase();
  const tags = [
    [/bench press|chest press|push-up/, 'push/horizontal'], [/shoulder press|overhead press/, 'push/vertical'],
    [/pulldown|pull-up|chin-up/, 'pull/vertical'], [/row/, 'pull/horizontal'], [/squat|leg press|lunge|split squat/, 'legs/knee'],
    [/deadlift|hip thrust|glute bridge|good morning/, 'legs/hinge'], [/leg extension/, 'legs/extension'],
    [/leg curl/, 'legs/flexion'], [/calf raise/, 'legs/calf'], [/lateral raise|front raise/, 'push/raise'],
    [/curl/, 'arms/curl'], [/triceps extension|pushdown/, 'arms/extension'], [/crunch|sit-up/, 'core/flexion'],
    [/fly|pec deck/, 'push/fly'],
  ] as const;
  return tags.find(([test])=>test.test(label))?.[1];
}

function matchingMachine(exercise:{equipment:string;requiredEquipment?:readonly string[]}, scales:readonly GymMachineScale[]) {
  const direct=scales.find(item=>item.equipment===exercise.equipment);
  if (direct) return direct;
  const matched=scales.filter(item=>exercise.requiredEquipment?.includes(item.equipment));
  return matched.length===1 ? matched[0] : undefined;
}

export function engineCatalog(exercises: readonly Exercise[], equipmentWeights:readonly GymEquipment[]=[], scales:readonly GymMachineScale[]=[]): GymExercise[] {
  return exercises.flatMap(exercise=>{
    const measurement = exerciseMeasurement(exercise);
    if (exercise.type!=='Strength' || (measurement!=='Reps' && measurement!=='Weight + reps') || !exercise.primaryMuscles.length) return [];
    const category = [exercise.equipment,...(exercise.requiredEquipment ?? [])].some(equipment=>machines.has(equipment)||equipment==='Machine') ? 'MACHINE' :
      freeWeights.has(exercise.equipment) ? 'FREE_WEIGHT' : exercise.equipment==='Bodyweight' ? 'BODYWEIGHT' : 'OTHER';
    const pattern = patternOf(exercise.name);
    const isolation = !!pattern && ['arms/curl','arms/extension','legs/extension','legs/flexion','legs/calf','push/fly','push/raise','core/flexion'].includes(pattern);
    const machine=category==='MACHINE' ? matchingMachine(exercise,scales) : undefined;
    const matched=equipmentWeights.filter(item=>gymEquipmentType(item)===exercise.equipment);
    const entry=machine ?? (category==='FREE_WEIGHT' && matched.length===1 ? matched[0] : undefined);
    const rangeKg=entry && entry.minKg!==undefined && entry.maxKg!==undefined && entry.stepKg!==undefined
      ? {minimum:entry.minKg,maximum:entry.maxKg,step:entry.stepKg} : undefined;
    const scheme=category==='FREE_WEIGHT' ? 'legacy-kg-entry/'+exercise.id : machine ? 'machine/'+machine.equipment+'/'+machine.key : null;
    const resistance=scheme && measurement==='Weight + reps' ? {scheme,...(rangeKg?{rangeKg}:{})} : undefined;
    return [{ id:exercise.id,name:exercise.name,equipment:exercise.equipment,requiredEquipment:exercise.requiredEquipment,
      category,measurement,primary:exercise.primaryMuscles,secondary:exercise.secondaryMuscles,aliases:exercise.legacyIds,pattern,isolation,resistance }];
  });
}

function localDay(instant:string, timeZone:string) {
  const parts = new Intl.DateTimeFormat('en', { timeZone, year:'numeric', month:'2-digit', day:'2-digit' }).formatToParts(new Date(instant));
  return ['year','month','day'].map(part=>parts.find(piece=>piece.type===part)!.value).join('-');
}

export function engineActuals(history:readonly LocalWorkout[], catalog:readonly GymExercise[]): GymActual[] {
  const mapped=new Map(catalog.flatMap(exercise=>[exercise.id,...(exercise.aliases ?? [])].map(id=>[id,exercise] as const)));
  return history.flatMap(({draft,revision})=>{
    const snapshot=draft.gymWorkout;
    if (!snapshot || draft.status!=='completed' || !draft.finishedAt ||
      snapshot.mode==='scheduled' && snapshot.schedule.sport!=='Strength training') return [];
    const day=gymSessionDay(applyGymVolumeAdjustment(snapshot.day,snapshot.training?.engine?.adaptation) ?? snapshot.day,draft.gymAdjustments?.added);
    const slots = new Map(day.exercises.map(exercise=>[exercise.id,exercise]));
    const mode=snapshot.training?.mode ?? (snapshot.mode==='freestyle'?'Free':'Guided');
    const sets=(draft.gymSets ?? []).flatMap(set=>{
      const slot=slots.get(set.exerciseId);
      const group=slot?.sets.find(item=>item.id===set.groupId);
      const exercise=slot && mapped.get(set.replacement?.exerciseId ?? slot.exerciseId);
      if (!slot || !group || !exercise) return [];
      const measurement=set.replacement?.measurement ?? slot.measurement;
      const reps = ['Weight + reps','Reps'].includes(measurement) && set.value!==null && Number.isSafeInteger(set.value) && set.value>0 && !set.parts?.length ? set.value : null;
      const machine=exercise.category==='MACHINE' ? matchingMachine(exercise,snapshot.gym?.machineScales ?? []) : undefined;
      const scheme=exercise.category==='MACHINE' ? (machine ? 'machine/'+machine.equipment+'/'+machine.key : null) : exercise.resistance?.scheme ?? null;
      return [{id:gymSetKey(set),exerciseId:exercise.id,working:gymSetType(group,set)!=='Warm-up',completed:true,
        reps,load:reps!==null && typeof set.loadKg==='number' ? set.loadKg : null,unit:'KG' as const,scheme}];
    });
    const planned=mode==='Free' ? [] : day.exercises.flatMap(exercise=>{
      const original=mapped.get(exercise.exerciseId);
      const working=exercise.sets.filter(group=>group.type==='Working');
      if (!original || working.length!==1 || working[0].minimum===undefined) return [];
      const [set]=working;
      return [{exerciseId:original.id,sets:set.count,reps:[set.minimum!,set.maximum ?? set.minimum!] as const,
        loadKg:set.loadKg ?? null,progression:'HOLD' as const}];
    });
    return [{id:draft.id, revision, day:localDay(draft.startedAt,draft.timeZone), knownAt:draft.finishedAt,
      completed:true, mode, sets, planned, gymId:snapshot.gym?.id,
      planId:snapshot.mode==='scheduled'?snapshot.schedule.entryId:undefined,
      voluntary:mode==='Free' ? day.exercises.map(exercise=>mapped.get(exercise.exerciseId)?.id ?? exercise.exerciseId) : []}];
  });
}

type BridgeInput = {
  id:string; owner:string; date:string; cutoff:string; gym:NonNullable<WorkoutGym>; exercises:readonly Exercise[];
  catalogVersion:string; configVersion?:string; mode:TrainingMode; groups:readonly MuscleGroup[]; intent:GymInput['intent'];
  history:readonly LocalWorkout[]; goal?:StrengthGoal; equipmentWeights?:readonly GymEquipment[];
};

export function gymInput(source:BridgeInput):GymInput {
  const catalog=engineCatalog(source.exercises,source.equipmentWeights,source.gym.machineScales);
  const saved=gymEngineProfile(source.goal);
  function resolve(groups:readonly string[]) {
    return [...new Set(catalog.flatMap(exercise=>[...exercise.primary,...exercise.secondary]).filter(muscle=>
      groups.includes(muscle)||exerciseGroups({primaryMuscles:[muscle],secondaryMuscles:[]}).some(group=>groups.includes(group))))];
  }
  const targets=resolve(source.groups);
  const preferences=[...(saved.swapDeclines ?? []),...source.history.flatMap(({draft})=>Object.entries(draft.gymAdjustments?.swaps ?? {}).flatMap(([slot,replacement])=>{
    const original=draft.gymWorkout?.day.exercises.find(item=>item.id===slot)?.exerciseId;
    return draft.status==='completed' && draft.finishedAt && original ? [{
      id:draft.id+'/'+slot,workoutId:draft.id,day:localDay(draft.startedAt,draft.timeZone),exerciseId:replacement.exerciseId,kind:'SWAP' as const,originalId:original,
    }] : [];
  }))];
  const actuals=engineActuals(source.history,catalog);
  const routineHistory=source.history.filter(({draft})=>draft.status==='completed' && !!draft.finishedAt && draft.finishedAt<=source.cutoff &&
    draft.gymWorkout?.training?.mode==='AI Assisted' && !!draft.gymWorkout.training.engine &&
    draft.gymWorkout.training.muscles.length===source.groups.length && source.groups.every(group=>draft.gymWorkout!.training!.muscles.includes(group)))
    .sort((a,b)=>b.draft.startedAt.localeCompare(a.draft.startedAt) || a.draft.id.localeCompare(b.draft.id));
  const prior=routineHistory[0];
  const profile={...saved,priorityMuscles:resolve(saved.priorityMuscles)};
  const input:GymInput={id:source.id,userId:source.owner,date:source.date,cutoff:source.cutoff,seed:0,catalogVersion:source.catalogVersion,
    configVersion:source.configVersion ?? defaultPolicy,mode:source.mode,intent:source.intent,profile,target:targets,equipment:source.gym.equipment ?? [],catalog,
    actuals,preferences};
  if (prior && source.mode==='AI Assisted') {
    const draft=prior.draft;
    const snapshot=draft.gymWorkout!;
    const routine=planFromDay(snapshot.day,localDay(draft.startedAt,draft.timeZone),source.mode,source.intent,targets);
    const signature=(day:ProgramDay)=>day.exercises.map(item=>item.exerciseId).sort().join('|');
    const identity=signature(snapshot.day);
    for (const {draft:logged} of routineHistory) {
      if (signature(logged.gymWorkout!.day)!==identity) break;
      routine.routineSince=localDay(logged.startedAt,logged.timeZone);
    }
    const options=new Map(catalog.map(item=>[item.id,item]));
    const wanted=saved.routineReplacements ?? {};
    const selected=new Set(routine.items.map(item=>item.exerciseId));
    routine.items=routine.items.map(item=>{
      const replacement=Object.hasOwn(wanted,item.exerciseId)?options.get(wanted[item.exerciseId]):undefined;
      if (!replacement || selected.has(replacement.id) || saved.avoid?.includes(replacement.id)) return item;
      selected.add(replacement.id);
      return {...item,exerciseId:replacement.id,loadKg:null,progression:'BASELINE'};
    });
    input.routine=routine;
  }
  return input;
}

export function planFromDay(day:ProgramDay,date:string,mode:TrainingMode,intent:GymPlan['intent'],target:readonly string[]):GymPlan {
  const items=day.exercises.flatMap(exercise=>{
    const sets=exercise.sets.find(item=>item.type==='Working');
    if (!sets?.minimum || !sets.count) return [];
    return [{exerciseId:exercise.exerciseId,sets:sets.count,reps:[sets.minimum,sets.maximum ?? sets.minimum] as const,
      loadKg:sets.loadKg ?? null,progression:'HOLD' as const} satisfies TrainingExercise];
  });
  return {id:day.id,date,mode,intent,state:'PLANNED',target,items,generated:true};
}

export function futureVolumeAdjustment(input:GymInput,day:ProgramDay,history:readonly LocalWorkout[]):GymEngineStamp | undefined {
  const used=new Set(history.flatMap(({draft})=>{
    const item=draft.gymWorkout?.training?.engine?.adaptation;
    return item ? [item.workoutId] : [];
  }));
  const latestFree=[...(input.actuals ?? [])].filter(actual=>actual.mode==='Free' && actual.completed && actual.revision>0 &&
    actual.knownAt<=input.cutoff && actual.day<=input.date && !used.has(actual.id)).sort((a,b)=>b.knownAt.localeCompare(a.knownAt) || a.id.localeCompare(b.id))[0];
  if (!latestFree || day.exercises.some(exercise=>exercise.sets.length!==1 || exercise.sets[0].type!=='Working')) return undefined;
  const next=planFromDay(day,input.date,'AI Assisted','PLAN_DAY',input.target);
  if (next.items.length!==day.exercises.length) return undefined;
  const result=reduceUpcomingRotation(input,latestFree.id,next);
  if (!result) return undefined;
  const groups=result.changes.flatMap(change=>{
    const exercise=day.exercises.find(item=>item.exerciseId===change.exerciseId);
    return exercise ? [{id:exercise.sets[0].id,count:change.count}] : [];
  });
  if (!groups.length) return undefined;
  return {version:engineVersion,schemaVersion,configVersion:gymPolicy(input.configVersion).version,
    catalogVersion:input.catalogVersion,seed:input.seed,cutoff:input.cutoff,selfManagedAbs:input.profile.absMode==='SELF_AT_END',
    adaptation:{workoutId:result.evidenceId,revision:result.evidenceRevision,groups}};
}

export function generateGymDay(input:GymInput,name:string,newId:()=>string) {
  const result=generateGymSession(input);
  const exercises=new Map(input.catalog.map(item=>[item.id,item]));
  const day:ProgramDay={id:input.id,name,exercises:(result.plan?.items ?? []).map(item=>{
    const source=exercises.get(item.exerciseId)!;
    return {id:newId(),exerciseId:item.exerciseId,name:source.name,equipment:source.equipment,
      measurement:source.measurement ?? 'Reps',priority:source.isolation?'Accessory':'Primary',
      sets:[{id:newId(),type:'Working',count:item.sets,minimum:item.reps[0],maximum:item.reps[1],restSeconds:0,...(item.loadKg!==null?{loadKg:item.loadKg}:{})}]};
  })};
  return {day,plan:result.plan,status:result.status,engine:{version:engineVersion,schemaVersion,configVersion:result.configVersion,
    catalogVersion:result.catalogVersion,seed:result.seed,cutoff:input.cutoff,selfManagedAbs:!!result.plan?.selfManagedAbs} satisfies GymEngineStamp};
}
