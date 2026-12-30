import { dayNumber, isoWeekday } from '../dates';
import { engineVersion, gymPolicies, gymPolicy, parameterCounts } from './config';
import { gymGoals, type GymActual, type GymExercise, type GymInput, type GymPlan, type GymProfile, type GymResult } from './contracts';
import { addDose, dateSeries, muscleVector, performanceTrend, workingSets } from './history';
import { generateGymSession, rankSwapCandidates } from './planner';

const pattern = ['PROGRESS','STEADY','PLATEAU','DECLINE','INCOMPLETE','FREE_OVERLAP','FREE_DISJOINT','SWAPS','REORDER','GYM_CHANGE','SKIP'] as const;
export type LabScenario = {
  date:string; days:number; seed:number; gym:'HOME'|'JUNGLE'|'CUSTOM'; behavior:typeof pattern[number];
  profile:GymProfile; mode:GymInput['mode']; intent:GymInput['intent']; target?:readonly string[];
  equipment?:readonly string[]; weekdays?:readonly number[]; configVersion?:string; compareVersion?:string;
};

const rows = [
  ['db-press','Dumbbell press','Dumbbell','chest','triceps','push/horizontal'],
  ['chest-press','Machine chest press','Chest Press','chest','triceps','push/horizontal'],
  ['smith-press','Smith press','Smith Machine','chest','triceps','push/horizontal'],
  ['cable-fly','Cable fly','Cable','chest','','push/fly'],
  ['cable-row','Cable row','Cable','lats','biceps','pull/horizontal'],
  ['db-row','Dumbbell row','Dumbbell','lats','biceps','pull/horizontal'],
  ['pulldown','Pulldown','Lat Pulldown','lats','biceps','pull/vertical'],
  ['db-shoulder','Dumbbell shoulder press','Dumbbell','shoulders','triceps','push/vertical'],
  ['cable-shoulder','Cable lateral raise','Cable','shoulders','','push/raise'],
  ['db-curl','Dumbbell curl','Dumbbell','biceps','','arms/curl'],
  ['cable-curl','Cable curl','Cable','biceps','','arms/curl'],
  ['cable-pushdown','Cable pushdown','Cable','triceps','','arms/extension'],
  ['db-extension','Dumbbell extension','Dumbbell','triceps','','arms/extension'],
  ['goblet','Goblet squat','Dumbbell','quadriceps','glutes','legs/knee'],
  ['leg-press','Leg press','Leg Press','quadriceps','glutes','legs/knee'],
  ['leg-curl','Leg curl','Seated Leg Curl','hamstrings','','legs/flexion'],
  ['db-rdl','Dumbbell deadlift','Dumbbell','hamstrings','glutes','legs/hinge'],
  ['hip-thrust','Hip thrust','Hip Thrust Machine','glutes','hamstrings','legs/hinge'],
  ['db-calf','Dumbbell calf raise','Dumbbell','calves','','legs/calf'],
  ['cable-crunch','Cable crunch','Cable','abdominals','','core/flexion'],
  ['crunch','Crunch','Bodyweight','abdominals','','core/flexion'],
] as const;
export const syntheticCatalog: readonly GymExercise[] = rows.map(([id,name,equipment,muscle,secondary,pattern]) => ({
  id,name,equipment,primary:[muscle],secondary:secondary?[secondary]:[],pattern,
  isolation: ['arms/curl','arms/extension','push/fly','push/raise','legs/flexion','legs/calf','core/flexion'].includes(pattern),
  category: equipment==='Dumbbell'?'FREE_WEIGHT':equipment==='Bodyweight'?'BODYWEIGHT':'MACHINE',
  resistance: equipment==='Bodyweight'?undefined:{scheme:'synthetic/'+id,availableKg:[40,42,44,46,48,50,52.5,55,57.5,60,62.5,65,67.5,70]},
}));
const sampleEquipment=[...new Set(syntheticCatalog.map(item=>item.equipment))];

export function labScenario(raw:unknown):LabScenario {
  if (!raw || typeof raw!=='object') throw new RangeError('Invalid simulation.');
  const item=raw as LabScenario;
  const start=dayNumber(item.date);
  const month=new Date(start*86400000);
  const calendarDay=month.getUTCDate();
  month.setUTCDate(1);
  month.setUTCMonth(month.getUTCMonth()+3);
  const endOfMonth=new Date(month);
  endOfMonth.setUTCMonth(endOfMonth.getUTCMonth()+1,0);
  month.setUTCDate(Math.min(calendarDay,endOfMonth.getUTCDate()));
  if (!Number.isInteger(item.days) || item.days<1 || item.days>90 || start+item.days>month.getTime()/86400000 ||
    !Number.isSafeInteger(item.seed) || !pattern.includes(item.behavior) || !['HOME','JUNGLE','CUSTOM'].includes(item.gym) ||
    !['AI Assisted','Guided','Manual','Free'].includes(item.mode) || !['PLAN_DAY','CUSTOM'].includes(item.intent)) throw new RangeError('Invalid simulation parameters or horizon.');
  const profile=item.profile;
  if (!profile || !['BEGINNER','INTERMEDIATE','ADVANCED'].includes(profile.experience) || !Array.isArray(profile.goals) ||
    profile.goals.some(goal=>!gymGoals.includes(goal)) || !['SELF_AT_END','ENGINE_WEEKLY'].includes(profile.absMode))
    throw new RangeError('Invalid synthetic profile.');
  const checkMuscles=(value:readonly string[])=>Array.isArray(value) && value.length<=30 && value.every(muscle=>
    syntheticCatalog.some(exercise=>exercise.primary.includes(muscle)||exercise.secondary.includes(muscle)));
  if (!checkMuscles(profile.priorityMuscles) || item.target!==undefined && !checkMuscles(item.target)) throw new RangeError('Unrecognized synthetic muscle.');
  for (const list of [profile.favorite,profile.avoid]) if (list!==undefined && (!Array.isArray(list)||list.length>rows.length||
    list.some(id=>!syntheticCatalog.some(exercise=>exercise.id===id)))) throw new RangeError('Unrecognized synthetic exercise.');
  if (item.equipment!==undefined && (!Array.isArray(item.equipment)||item.equipment.length>sampleEquipment.length||
    item.equipment.some(key=>!sampleEquipment.includes(key)))) throw new RangeError('Unrecognized synthetic equipment.');
  if (item.weekdays!==undefined && (!Array.isArray(item.weekdays)||!item.weekdays.length||item.weekdays.length>7||
    item.weekdays.some(day=>!Number.isInteger(day)||day<1||day>7))) throw new RangeError('Invalid synthetic schedule.');
  gymPolicy(item.configVersion);
  if (item.compareVersion!==undefined) gymPolicy(item.compareVersion);
  return {date:item.date,days:item.days,seed:item.seed,gym:item.gym,behavior:item.behavior,mode:item.mode,intent:item.intent,
    equipment:item.equipment,weekdays:item.weekdays,target:item.target,configVersion:item.configVersion,compareVersion:item.compareVersion,
    profile:{experience:profile.experience,goals:profile.goals,priorityMuscles:profile.priorityMuscles,absMode:profile.absMode,
      favorite:profile.favorite,avoid:profile.avoid,durationMinutes:profile.durationMinutes}};
}

function simulate(scenario:LabScenario,configVersion?:string) {
  const known=new Map(syntheticCatalog.map(item=>[item.id,item]));
  const venueCatalog=syntheticCatalog.map(exercise=>exercise.category==='MACHINE' && exercise.resistance
    ? {...exercise,resistance:{...exercise.resistance,scheme:exercise.resistance.scheme+'/second-gym'}} : exercise);
  const actuals:GymActual[]=[];
  const evaluations:GymResult[]=[];
  const swaps:ReturnType<typeof rankSwapCandidates>[]=[];
  const dates=dateSeries(scenario.date,scenario.days);
  const equipment=scenario.gym==='HOME'?['Dumbbell']: scenario.gym==='JUNGLE'?sampleEquipment:scenario.equipment ?? [];
  const target=scenario.target ?? [...new Set(syntheticCatalog.flatMap(exercise=>exercise.primary))];
  const trainDates=dates.filter(date=>scenario.days===1 || (scenario.weekdays ?? [1,3,5]).includes(isoWeekday(dayNumber(date))));
  let prior:GymPlan|undefined;
  const preferences:NonNullable<GymInput['preferences']>[number][]=[];
  for (const [index,date] of trainDates.entries()) {
    const changedGym=scenario.behavior==='GYM_CHANGE' && index>=Math.max(1,Math.floor(trainDates.length/2));
    const catalog=changedGym ? venueCatalog : syntheticCatalog;
    const atGym=changedGym ? scenario.gym+'/second' : scenario.gym;
    const input:GymInput={id:'synthetic/'+date,date,cutoff:date+'T12:00:00.000Z',userId:'synthetic',catalogVersion:'gym-lab-catalog-1',
      seed:scenario.seed,configVersion,mode:scenario.mode,intent:scenario.intent,profile:scenario.profile,equipment,catalog,
      target,actuals,preferences,routine:scenario.mode==='AI Assisted'?prior:undefined,openDates:trainDates.slice(index)};
    const outcome=generateGymSession(input);
    evaluations.push(outcome);
    const scripted=outcome.status==='USER_CONTROLLED' && (scenario.mode==='Free' || scenario.mode==='Manual')
      ? syntheticCatalog.find(item=>equipment.includes(item.equipment) && item.primary.some(muscle=>target.includes(muscle))) : undefined;
    const plan=outcome.plan ?? (scripted ? {id:'manual/'+date,date,items:[{
      exerciseId:scripted.id,sets:2,reps:[8,12] as const,loadKg:null,progression:'BASELINE' as const,
    }]} : null);
    if (!plan || !plan.items.length || scenario.behavior==='SKIP' && index%3===2) continue;
    if (outcome.plan) {
      const sameRoutine=outcome.plan.items.map(item=>item.exerciseId).sort().join()===
        prior?.items.map(item=>item.exerciseId).sort().join();
      prior=outcome.configVersion==='gym-policy-2'
        ? {...outcome.plan,routineSince:sameRoutine ? prior?.routineSince ?? prior?.date : date}
        : outcome.plan;
    }
    const shouldSwap=scenario.behavior==='SWAPS' && outcome.plan && plan.items.length>0;
    const alternatives=shouldSwap ? rankSwapCandidates(input,outcome.plan!,plan.items[0].exerciseId) : [];
    if (shouldSwap) swaps.push(alternatives);
    const replacement=alternatives[0];
    if (replacement) preferences.push({id:plan.id+'/swap',workoutId:plan.id,day:date,
      exerciseId:replacement.exerciseId,originalId:plan.items[0].exerciseId,kind:'SWAP'});
    const prescription=replacement ? [{...plan.items[0],exerciseId:replacement.exerciseId,sets:replacement.sets,reps:replacement.reps,loadKg:replacement.loadKg},...plan.items.slice(1)] : plan.items;
    const nowOffset=Number(scenario.behavior==='PROGRESS')*(index%3)-
      Number(scenario.behavior==='DECLINE')*Math.min(4,Math.floor(index/2));
    const id='actual/'+date;
    const outside=scenario.behavior==='FREE_DISJOINT' && index%3===1 ? catalog.find(exercise=>
      equipment.includes(exercise.equipment) && [...exercise.primary,...exercise.secondary].every(muscle=>!target.includes(muscle))) : undefined;
    const free=scenario.mode==='Free' || scenario.behavior==='FREE_OVERLAP' && index%3===1 || !!outside;
    const items=outside ? [{exerciseId:outside.id,sets:2,reps:[8,12] as const,loadKg:null}] :
      scenario.behavior==='REORDER' ? [...prescription].reverse() : prescription;
    const sessionCatalog=new Map(catalog.map(exercise=>[exercise.id,exercise]));
    actuals.push({id,revision:1,day:date,knownAt:date+'T18:00:00.000Z',completed:true,mode:free?'Free':scenario.mode,
      planId:free?undefined:plan.id,planned:free?undefined:prescription,gymId:atGym,
      sets:items.flatMap(item=>Array.from({length:item.sets},(_,number)=>{
        const exercise=sessionCatalog.get(item.exerciseId)!;
        const incomplete=scenario.behavior==='INCOMPLETE' && number%2===1;
        return {id:id+'/'+item.exerciseId+'/'+number,exerciseId:item.exerciseId,working:true,completed:true,
          reps:incomplete?null:Math.max(1,item.reps[0]+nowOffset),load:incomplete||!exercise.resistance?null:item.loadKg ?? 50,
          scheme:exercise.resistance?.scheme ?? null,unit:'KG' as const};
      }))});
  }
  const policy=gymPolicy(configVersion);
  const counts=evaluations.reduce((total,result)=>({...total,[result.status]:(total[result.status] ?? 0)+1}),{} as Record<string,number>);
  const trends=(scenario.behavior==='GYM_CHANGE' && trainDates.length>1 ? venueCatalog : syntheticCatalog).map(exercise=>({exerciseId:exercise.id,...performanceTrend(exercise,actuals,policy)})).filter(item=>item.state!=='UNKNOWN');
  const weekly = new Map<string,Record<string,number>>();
  for (const activity of actuals) {
    const day=dayNumber(activity.day);
    const mondayDate=new Date((day-isoWeekday(day)+1)*86400000).toISOString().slice(0,10);
    let volume=weekly.get(mondayDate) ?? {};
    for (const set of workingSets(activity)) {
      const exercise=known.get(set.exerciseId);
      if (exercise) volume=addDose(volume,muscleVector(exercise,policy),1);
    }
    weekly.set(mondayDate,volume);
  }
  return {engineVersion,configVersion:policy.version,counts,evaluations,actuals,swaps,trends,
    weeklyVolume:[...weekly].map(([week,volume])=>({week,volume})),totalNodes:evaluations.reduce((total,result)=>total+result.diagnostics.nodes,0)};
}

export function simulateGymScenario(input:unknown) {
  const scenario=labScenario(input);
  const primary=simulate(scenario,scenario.configVersion);
  const comparison=scenario.compareVersion ? simulate(scenario,scenario.compareVersion) : null;
  const differences=comparison ? primary.evaluations.flatMap((result,index)=>{
    const alternate=comparison.evaluations[index];
    const first={status:result.status,items:result.plan?.items ?? [],volume:result.diagnostics.volume};
    const second={status:alternate.status,items:alternate.plan?.items ?? [],volume:alternate.diagnostics.volume};
    return JSON.stringify(first)===JSON.stringify(second) ? [] :
      [{date:result.plan?.date ?? alternate.plan?.date,primary:first,comparison:second}];
  }):[];
  return {scenario,parameters:parameterCounts(),policies:gymPolicies,primary,comparison,differences};
}

export function runGymLabFixture(input:unknown) {
  const fixture=input && typeof input==='object' && 'scenario' in input ? input as Partial<ReturnType<typeof simulateGymScenario>> : null;
  const report=simulateGymScenario(fixture ? fixture.scenario : input);
  const replayMatches=fixture ? JSON.stringify([fixture.primary,fixture.comparison])===
    JSON.stringify([report.primary,report.comparison]) : null;
  return {...report,replayMatches};
}

export function replayEngineRevision(input:GymInput, expected:GymResult) {
  if (expected.engineVersion!==engineVersion || expected.schemaVersion!==1 || expected.configVersion!==(input.configVersion ?? gymPolicies[0]) ||
    expected.catalogVersion!==input.catalogVersion || expected.seed!==input.seed) throw new RangeError('Revision inputs do not match the recorded engine.');
  const actual=generateGymSession(input);
  return { matches: JSON.stringify(actual)===JSON.stringify(expected), result:actual };
}
