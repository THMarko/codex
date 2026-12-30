import { canPerformExercise } from '../../../user-sync/src/gymProfile';
import { compareText, dayNumber, localDate } from '../dates';
import { engineVersion, gymPolicy, schemaVersion, type GymPolicy } from './config';
import { gymGoals, type Exposure, type GymExercise, type GymGoal, type GymInput, type GymPlan, type GymResult, type RepRange, type TrainingExercise } from './contracts';
import { addDose, clip, getProgression, knownActuals, lighterMuscles, mean, muscleLevels, muscleVector, plateauSetCap, sumWindow, weeklyMonday, workingSets, workoutsByDay } from './history';

const abs = new Set(['abs','abdominals','obliques']);
const validMuscle = (value: string) => /^[a-z][a-z -]{0,49}$/i.test(value) && !Object.hasOwn(Object.prototype,value);
const includesAbs = (exercise: GymExercise) => exercise.primary.some(muscle=>abs.has(muscle.toLowerCase()));
const sum = (items: readonly number[]) => items.reduce((total,value)=>total+value,0);
const goalsFor = (input: GymInput): GymGoal[] => {
  const goals = gymGoals.filter(goal=>input.profile.goals.includes(goal));
  return goals.length ? goals : ['GENERAL_FITNESS'];
};
function eligibleRange(range: RepRange, policy: GymPolicy) {
  return range.length===2 && range.every(Number.isInteger) && range[0]>=policy.defaultReps[0] &&
    range[0]<=range[1] && range[1]<=policy.defaultReps[1];
}
function goalFit(exercise: GymExercise, goals: readonly GymGoal[]) {
  return mean(goals.map(goal=>exercise.goals?.[goal] ?? 0.5),0.5);
}
export function chooseRepRange(exercise: GymExercise, goals: readonly GymGoal[], policy: GymPolicy, prior?: RepRange): RepRange {
  const allowed = exercise.reps ?? policy.defaultReps;
  const options = goals.map(goal=>policy.repGoals[goal][Number(!!exercise.isolation)]);
  const candidates = options.map(([min,max])=>[Math.max(min,allowed[0]),Math.min(max,allowed[1])] as const)
    .filter(range=>eligibleRange(range,policy));
  function score(range: RepRange) {
    return mean(options.map(([a,b], index)=>{
      const overlap = Math.max(0,Math.min(b,range[1])-Math.max(a,range[0])+1);
      const union = (b-a+1)+(range[1]-range[0]+1)-overlap;
      return policy.repScore[0]*overlap/union + policy.repScore[1]*(exercise.goals?.[goals[index]] ?? 0.5);
    }));
  }
  return candidates.sort((a,b)=>score(b)-score(a) || Number(b.join()===prior?.join())-Number(a.join()===prior?.join()) || a[0]-b[0] || a[1]-b[1])[0] ?? allowed;
}

export function estimatedMinutes(items: readonly TrainingExercise[], policy: GymPolicy) {
  const [work,rest,transition]=policy.time;
  return Math.ceil((sum(items.map(item=>item.sets*work+(item.sets-1)*rest))+Math.max(0,items.length-1)*transition)/60);
}
export function machineRatio(items: readonly GymExercise[]) {
  const machine = items.filter(item=>item.category==='MACHINE').length;
  const free = items.filter(item=>item.category==='FREE_WEIGHT').length;
  return machine+free ? machine/(machine+free) : null;
}
export function weightedJaccard(a: Exposure,b: Exposure) {
  const keys = [...new Set([...Object.keys(a),...Object.keys(b)])];
  const denominator = sum(keys.map(key=>Math.max(a[key] ?? 0,b[key] ?? 0)));
  return denominator ? sum(keys.map(key=>Math.min(a[key] ?? 0,b[key] ?? 0)))/denominator : 0;
}
function rollingWindows(date: number) {
  const starts=new Set([weeklyMonday(date)]);
  for (let offset=0;offset<7;offset++) starts.add(date-offset);
  return [...starts];
}

function prepare(input: GymInput) {
  const policy=gymPolicy(input.configVersion);
  const date=dayNumber(input.date);
  const duration=input.profile.durationMinutes;
  if (!input.id || !input.userId || !input.catalogVersion || !Number.isSafeInteger(input.seed) ||
    !Object.hasOwn(policy.volume,input.profile.experience) ||
    !['AI Assisted','Guided','Manual','Free'].includes(input.mode) || !['PLAN_DAY','CUSTOM'].includes(input.intent) ||
    !['SELF_AT_END','ENGINE_WEEKLY'].includes(input.profile.absMode) ||
    (duration!==undefined && (!Number.isInteger(duration) || duration<=0 || duration>1440))) throw new RangeError('Invalid gym input.');
  const known=new Map<string,GymExercise>();
  for (const exercise of input.catalog) {
    if (!exercise.id || !exercise.name || known.has(exercise.id) || !exercise.primary.length ||
      [...exercise.primary,...exercise.secondary,...(exercise.tertiary ?? [])].some(muscle=>!validMuscle(muscle)) ||
      !['MACHINE','FREE_WEIGHT','BODYWEIGHT','FUNCTIONAL','OTHER'].includes(exercise.category) ||
      exercise.reps && !eligibleRange(exercise.reps,policy) ||
      Object.values(exercise.goals ?? {}).some(fit=>fit!==0 && fit!==0.5 && fit!==1))
      throw new RangeError('Invalid gym exercise catalog.');
    known.set(exercise.id,exercise);
  }
  const target=[...new Set(input.target)].sort(compareText);
  if (target.some(muscle=>!validMuscle(muscle))) throw new RangeError('Invalid target muscle.');
  const vectors=new Map([...known].map(([id,exercise])=>[id,muscleVector(exercise,policy)]));
  const actuals=knownActuals(input);
  const days=workoutsByDay(input,actuals,vectors);
  const windows=rollingWindows(date).map(start=>sumWindow(days,start,start+6));
  const weekly=sumWindow(days,weeklyMonday(date),weeklyMonday(date)+6);
  const levels=muscleLevels(input.profile.experience,actuals,vectors,policy,date);
  const selectedMuscles=new Set(input.profile.priorityMuscles);
  const allMuscles=Object.keys(levels);
  const somePriority=allMuscles.some(muscle=>selectedMuscles.has(muscle)) && allMuscles.some(muscle=>!selectedMuscles.has(muscle));
  const goals=goalsFor(input);
  const multiplier=mean(goals.map(goal=>policy.goalMultiplier[goal]),1);
  const open=[...new Set(input.openDates ?? [input.date])].filter(day=>weeklyMonday(dayNumber(day))===weeklyMonday(date) && day>=input.date).length;
  const targets:Exposure={};
  const caps:Exposure={};
  for (const muscle of allMuscles) {
    const [base,minimum,cap]=policy.volume[levels[muscle].level];
    caps[muscle]=cap;
    const desired=base*multiplier*(1+Number(somePriority && selectedMuscles.has(muscle))*policy.priorityBonus);
    targets[muscle]=Math.max(0,Math.min(cap,Math.max(minimum,Math.floor(desired+0.5)))-(weekly[muscle] ?? 0))/Math.max(1,open);
  }
  const favorite=new Set(input.profile.favorite);
  const avoid=new Set(input.profile.avoid);
  const availability=new Set(input.equipment);
  const lighter=lighterMuscles([...known.values()],actuals,date,policy);
  const events=new Map<string,'CHOSEN'|'DECLINED'>();
  for (const event of input.preferences ?? []) {
    if (dayNumber(event.day)>date || !known.has(event.exerciseId)) continue;
    const kind=event.kind==='SWAP' ? 'CHOSEN' : event.kind;
    if (kind==='CHOSEN' || kind==='DECLINED') events.set(JSON.stringify([event.exerciseId,event.workoutId,kind]),kind);
  }
  const recorded=new Set<string>();
  for (const actual of actuals) {
    for (const set of actual.sets) if (set.completed && set.working) recorded.add(set.exerciseId);
    for (const choice of actual.voluntary ?? []) events.set(JSON.stringify([choice,actual.id,'CHOSEN']),'CHOSEN');
  }
  const tally=new Map<string, [number,number]>();
  for (const [key,kind] of events) {
    const [id]=JSON.parse(key) as [string];
    const counts=tally.get(id) ?? [0,0];
    counts[Number(kind==='DECLINED')]++;
    tally.set(id,counts);
  }
  function preference(id:string) {
    if (favorite.has(id)) return 1;
    const [chosen,declined]=tally.get(id) ?? [0,0];
    return (policy.preferencePrior[0]+chosen)/(policy.preferencePrior[1]+chosen+declined);
  }
  const permitted=(exercise:GymExercise)=> !avoid.has(exercise.id) && canPerformExercise(exercise,availability) &&
    (input.profile.absMode==='ENGINE_WEEKLY' || !includesAbs(exercise));
  return {policy,date,known,vectors,goals,target,actuals,weekly,windows,targets,caps,favorite,lighter,recorded,preference,permitted};
}
type Context=ReturnType<typeof prepare>;

function capCompatible(context:Context, volume:Exposure) {
  return Object.entries(volume).every(([muscle,sets])=>context.windows.every(base=>
    sets+(base[muscle] ?? 0) <= context.caps[muscle]+Number.EPSILON));
}

function validate(input:GymInput, plan:GymPlan, context:Context) {
  const issues=new Set<string>();
  const policy=context.policy;
  const seen=new Set<string>();
  let volume:Exposure={};
  if (plan.id!==input.id || plan.date!==input.date || plan.mode!==input.mode || plan.intent!==input.intent ||
    !plan.generated || plan.state!=='PLANNED' || JSON.stringify([...plan.target].sort(compareText))!==JSON.stringify(context.target)) issues.add('INVALID_SNAPSHOT');
  if (!plan.items.length || plan.items.length>policy.exerciseCount[2]) issues.add('EXERCISE_COUNT');
  for (const item of plan.items) {
    const exercise=context.known.get(item.exerciseId);
    if (!exercise || !context.permitted(exercise)) { issues.add('INELIGIBLE_EXERCISE'); continue; }
    if (seen.has(item.exerciseId)) issues.add('DUPLICATE_EXERCISE');
    seen.add(item.exerciseId);
    const vector=context.vectors.get(exercise.id)!;
    if (!context.target.some(muscle=>(vector[muscle] ?? 0)>=policy.roleWeights[1])) issues.add('IRRELEVANT_EXERCISE');
    if (!Number.isInteger(item.sets) || item.sets<policy.workingSets[0] || item.sets>policy.workingSets[2] ||
      !eligibleRange(item.reps,policy) || exercise.reps && (item.reps[0]<exercise.reps[0] || item.reps[1]>exercise.reps[1])) issues.add('DOSE_RANGE');
    const plateauCap=plateauSetCap(exercise,context.actuals,context.date,item.reps,policy);
    if (plateauCap!==null && item.sets>plateauCap) issues.add('PLATEAU_TARGET');
    const expected=getProgression(exercise,context.actuals,policy,exercise.primary.some(muscle=>context.lighter.includes(muscle)));
    if (item.loadKg!==expected.loadKg || item.progression!==expected.progression) issues.add('UNSUPPORTED_LOAD');
    volume=addDose(volume,vector,item.sets);
  }
  if (!capCompatible(context,volume)) issues.add('VOLUME_CAP');
  if (input.profile.durationMinutes!==undefined && estimatedMinutes(plan.items,policy)>input.profile.durationMinutes) issues.add('TIME_CAP');
  if (!!plan.selfManagedAbs!==(input.profile.absMode==='SELF_AT_END')) issues.add('ABS_POLICY');
  return [...issues];
}
function planQuality(plan:GymPlan|null,context:Context) {
  const exercises=(plan?.items ?? []).flatMap(item=>{
    const exercise=context.known.get(item.exerciseId);
    return exercise?[exercise]:[];
  });
  const counts:Record<string,number>=Object.create(null);
  let maximumRedundancy:number|null=null;
  for (const [index,exercise] of exercises.entries()) {
    const movement=exercise.pattern ?? 'UNKNOWN';
    counts[movement]=(counts[movement] ?? 0)+1;
    for (const prior of exercises.slice(0,index)) {
      const similarity=weightedJaccard(context.vectors.get(exercise.id)!,context.vectors.get(prior.id)!);
      const samePattern=Number(!!exercise.pattern && exercise.pattern===prior.pattern);
      const redundancy=context.policy.redundant[0]*similarity+context.policy.redundant[1]*samePattern;
      maximumRedundancy=Math.max(maximumRedundancy ?? 0,redundancy);
    }
  }
  return {movementCounts:Object.fromEntries(Object.entries(counts).sort(([a],[b])=>compareText(a,b))),maximumRedundancy};
}
export function validatePlan(plan:GymPlan,input:GymInput) { return validate(input,plan,prepare(input)); }

type Option={ exercise:GymExercise; vector:Exposure; reps:RepRange; goal:number; pref:number; continuity:number; fit:number; plateauCap:number|null; lighter:boolean };
type State={ options:Option[]; items:TrainingExercise[]; volume:Exposure; rank:number; tie:string; novelty:number };
const empty:State={options:[],items:[],volume:{},rank:0,tie:'',novelty:0};
function ratioFit(context:Context,options:readonly Option[]) {
  const ratio=machineRatio(options.map(option=>option.exercise));
  return ratio===null ? 0.5 : 1-Math.abs(ratio-context.policy.machineTarget);
}
function redundancy(context:Context,a:Option,b:Option) {
  return context.policy.redundant[0]*weightedJaccard(a.vector,b.vector)+context.policy.redundant[1]*
    Number(!!a.exercise.pattern && a.exercise.pattern===b.exercise.pattern);
}
function scorePlan(context:Context,state:State) {
  const active=context.target.filter(muscle=>context.targets[muscle]>0);
  const coverage=mean(active.map(muscle=>clip((state.volume[muscle] ?? 0)/Math.max(1,context.targets[muscle]))),0.5);
  const red=state.options.flatMap((option,index)=>state.options.slice(0,index).map(other=>redundancy(context,option,other)));
  const ideal=context.policy.exerciseCount[1];
  const count=1-clip(Math.abs(state.items.length-ideal)/ideal);
  const terms=[coverage,mean(state.options.map(item=>item.goal),0.5),mean(state.options.map(item=>item.pref),0.5),
    mean(state.options.map(item=>item.continuity),0.5),ratioFit(context,state.options),1,count,-mean(red)];
  return sum(terms.map((term,index)=>term*context.policy.objective[index]));
}

export function generateGymSession(input:GymInput):GymResult {
  const context=prepare(input);
  const {policy,vectors}=context;
  const versions={engineVersion,schemaVersion,configVersion:policy.version,catalogVersion:input.catalogVersion,seed:input.seed};
  const pack=(status:GymResult['status'],plan:GymPlan|null,issues:string[],nodes=0,volume:Exposure={}):GymResult=>({
    ...versions,status,plan,diagnostics:{issues,nodes,volume,minutes:estimatedMinutes(plan?.items ?? [],policy),
      machineRatio:machineRatio((plan?.items ?? []).map(item=>context.known.get(item.exerciseId)!).filter(Boolean)),lighter:context.lighter,
      ...planQuality(plan,context)}
  });
  if (input.routine && (input.routine.state==='STARTED' || input.routine.pinned || input.mode==='Guided'))
    return pack('USER_CONTROLLED',input.routine,['PRESERVED_ROUTINE']);
  if (input.mode==='Manual' || input.mode==='Free') return pack('USER_CONTROLLED',null,[]);
  const previous=new Map(input.routine?.items.map(item=>[item.exerciseId,item]));
  const previousDay=input.routine ? dayNumber(input.routine.routineSince ?? input.routine.date) : null;
  const routineStable=previousDay!==null && context.date-previousDay<policy.novelty.days;
  const targetSet=new Set(context.target);
  const pool:Option[]=[];
  for (const exercise of context.known.values()) {
    if (!context.permitted(exercise)) continue;
    const vector=vectors.get(exercise.id)!;
    if (!context.target.some(muscle=>(vector[muscle] ?? 0)>=policy.roleWeights[1])) continue;
    const relevant=Object.entries(vector).filter(([muscle])=>targetSet.has(muscle));
    const fit=sum(relevant.map(([,value])=>value))/sum(Object.values(vector));
    const reps=chooseRepRange(exercise,context.goals,policy,previous.get(exercise.id)?.reps);
    pool.push({exercise,vector,reps,plateauCap:plateauSetCap(exercise,context.actuals,context.date,reps,policy),
      goal:goalFit(exercise,context.goals),pref:context.preference(exercise.id),
      continuity:previous.has(exercise.id) ? policy.continuity[0] : context.recorded.has(exercise.id) ? policy.continuity[1] : policy.continuity[2],
      fit,lighter:exercise.primary.some(muscle=>context.lighter.includes(muscle))});
  }
  const validPreviously=new Set(pool.filter(option=>previous.has(option.exercise.id)).map(option=>option.exercise.id));
  const replacements=Math.max(0,previous.size-validPreviously.size);
  const deliberate=previous.size && !routineStable ? Math.min(policy.novelty.maximum,Math.floor(previous.size*policy.novelty.fraction)) : 0;
  const newLimit=previous.size ? replacements+deliberate : policy.exerciseCount[2];
  const stableFirst=pool.filter(option=>validPreviously.has(option.exercise.id) && !context.favorite.has(option.exercise.id));
  const threshold=stableFirst.length ? Math.min(...stableFirst.map(option=>option.fit))-policy.novelty.maxFitLoss : 0;
  function preservesRoutine(state:State) {
    if (policy.version!=='gym-policy-2' || !state.novelty || replacements>0 || !previous.size) return true;
    const selected=new Set(state.items.map(item=>item.exerciseId));
    const removed=pool.filter(option=>validPreviously.has(option.exercise.id) && !selected.has(option.exercise.id));
    if (removed.length>state.novelty || removed.some(option=>context.favorite.has(option.exercise.id))) return false;
    const inserted=state.options.filter(option=>!validPreviously.has(option.exercise.id)).map(option=>option.fit).sort((a,b)=>b-a);
    return removed.map(option=>option.fit).sort((a,b)=>b-a)
      .every((fit,index)=>fit-inserted[index]<=policy.novelty.maxFitLoss);
  }
  const time=input.profile.durationMinutes;
  let beam=[empty];
  let best=empty;
  let bestSized=empty;
  let nodes=0;
  const rank=(a:State,b:State)=>b.rank-a.rank || compareText(a.tie,b.tie);
  const seen=new Set<string>();
  for (let depth=0;depth<policy.exerciseCount[2] && nodes<policy.nodeBudget;depth++) {
    const branch:State[]=[];
    for (const state of beam) {
      if (nodes>=policy.nodeBudget) break;
      const selected=new Set(state.items.map(item=>item.exerciseId));
      const newOptions=pool.flatMap(option=>{
        const fresh=!validPreviously.has(option.exercise.id);
        if (selected.has(option.exercise.id) || fresh && (state.novelty>=newLimit || previous.size>0 && replacements===0 && option.fit<threshold)) return [];
        const weights=Object.entries(option.vector).filter(([muscle])=>targetSet.has(muscle));
        const deficit=sum(weights.map(([muscle,value])=>value*clip((context.targets[muscle]-(state.volume[muscle] ?? 0))/Math.max(1,context.targets[muscle]))))/sum(weights.map(([,value])=>value));
        if (!weights.some(([muscle])=>context.targets[muscle]>0) || !capCompatible(context,addDose(state.volume,option.vector,policy.workingSets[0]))) return [];
        const muscle=policy.muscleScore[0]*option.fit+policy.muscleScore[1]*deficit;
        const red=Math.max(0,...state.options.map(other=>redundancy(context,option,other)));
        const terms=[muscle,option.goal,option.pref,option.continuity,ratioFit(context,[...state.options,option]),fresh&&previous.size?1:0.5,-red];
        return [{option,fresh,score:sum(terms.map((value,index)=>value*policy.marginal[index])),tie:seedTie(option.exercise.id,input.seed)}];
      }).sort((a,b)=>b.score-a.score || compareText(a.tie,b.tie)).slice(0,policy.shortlist);
      for (const {option,fresh} of newOptions) {
        if (nodes>=policy.nodeBudget) break;
        const [minimum,defaultSets,maximum]=policy.workingSets;
        const sets=option.lighter ? [Math.max(minimum,Math.round(defaultSets*policy.adaptation.lighterFactor))] : [defaultSets,minimum,maximum];
        for (const count of sets) {
          if (option.plateauCap!==null && count>option.plateauCap) continue;
          if (nodes++>=policy.nodeBudget) { nodes=policy.nodeBudget; break; }
          const volume=addDose(state.volume,option.vector,count);
          if (!capCompatible(context,volume)) continue;
          const item:TrainingExercise={exerciseId:option.exercise.id,sets:count,reps:option.reps,loadKg:null,progression:'BASELINE'};
          const items=[...state.items,item];
          if (time!==undefined && estimatedMinutes(items,policy)>time) continue;
          const tie=items.map(value=>seedTie(value.exerciseId,input.seed)+'/'+value.sets).sort(compareText).join('|');
          if (seen.has(tie)) continue;
          seen.add(tie);
          const child:State={options:[...state.options,option],items,volume,rank:0,tie,novelty:state.novelty+Number(fresh)};
          child.rank=scorePlan(context,child);
          branch.push(child);
        }
      }
    }
    beam=branch.sort(rank).slice(0,policy.beam);
    if (!beam.length) break;
    for (const child of beam) {
      if (!preservesRoutine(child)) continue;
      if (!best.items.length || rank(child,best)<0) best=child;
      if (child.items.length>=policy.exerciseCount[0] && (!bestSized.items.length || rank(child,bestSized)<0)) bestSized=child;
    }
  }
  if (bestSized.items.length) best=bestSized;
  if (!best.items.length) return pack('NO_FEASIBLE_PLAN',null,['NO_VALID_CANDIDATES'],nodes);
  const items=best.items.map(item=>{
    const option=best.options.find(row=>row.exercise.id===item.exerciseId)!;
    return {...item,...getProgression(option.exercise,context.actuals,policy,option.lighter)};
  }).sort((a,b)=>Number(!!context.known.get(a.exerciseId)?.isolation)-Number(!!context.known.get(b.exerciseId)?.isolation) ||
    compareText(a.exerciseId,b.exerciseId));
  const plan:GymPlan={id:input.id,date:input.date,mode:input.mode,intent:input.intent,state:'PLANNED',target:context.target,items,
    selfManagedAbs:input.profile.absMode==='SELF_AT_END',generated:true};
  const issues=validate(input,plan,context);
  if (issues.length) return pack('INVALID',null,issues,nodes);
  const partial=items.length<policy.exerciseCount[0] || context.target.some(muscle=>context.targets[muscle]>0 && !(best.volume[muscle]>0));
  return pack(partial ? 'PARTIAL_VALIDATED' : 'VALID',plan,partial?['LIMITED_COVERAGE']:[],nodes,best.volume);
}

function seedTie(id:string,seed:number) {
  let hash=seed | 0;
  for (const char of id) hash=Math.imul(hash ^ char.charCodeAt(0),16777619);
  return (hash>>>0).toString(16).padStart(8,'0')+'/'+id;
}

export function generateGymWeek(input:GymInput, dates:readonly string[]) {
  const existing=[...(input.future ?? [])];
  const ordered=[...new Set(dates)].sort(compareText);
  if (ordered.length>7 || ordered.some(date=>weeklyMonday(dayNumber(date))!==weeklyMonday(dayNumber(input.date)) || date<input.date))
    throw new RangeError('Expected an ordered date range in one ISO week.');
  return ordered.map((date,index)=>{
    const result=generateGymSession({...input,id:input.id+'/'+date,date,future:existing,openDates:ordered.slice(index)});
    if (result.plan?.generated && result.status!=='USER_CONTROLLED') existing.push(result.plan);
    return result;
  });
}

export function rankSwapCandidates(input:GymInput,plan:GymPlan,originalId:string) {
  const context=prepare(input);
  const original=context.known.get(originalId);
  const current=plan.items.find(item=>item.exerciseId===originalId);
  if (!original || !current) return [];
  const policy=context.policy;
  const oldVector=context.vectors.get(originalId)!;
  const rest=plan.items.filter(item=>item.exerciseId!==originalId);
  const replacedVolume=rest.reduce((total,item)=>addDose(total,context.vectors.get(item.exerciseId) ?? {},item.sets),{} as Exposure);
  const ranked=[...context.known.values()].flatMap(exercise=>{
    if (!context.permitted(exercise) || exercise.id===originalId || rest.some(item=>item.exerciseId===exercise.id)) return [];
    const vector=context.vectors.get(exercise.id)!;
    const similarity=weightedJaccard(oldVector,vector);
    const samePrimary=exercise.primary.some(muscle=>original.primary.includes(muscle));
    const pattern=original.pattern && exercise.pattern===original.pattern ? 1 :
      original.pattern && exercise.pattern && samePrimary && original.pattern.split('/')[0]===exercise.pattern.split('/')[0] ? policy.swap.relatedPattern : 0;
    if (!samePrimary || similarity<=0) return [];
    const proposed=[current.sets,policy.workingSets[0],policy.workingSets[2]].find(count=>count>=policy.workingSets[0] && count<=policy.workingSets[2] &&
      capCompatible(context,addDose(replacedVolume,vector,count)) && (input.profile.durationMinutes===undefined ||
      estimatedMinutes([...rest,{...current,sets:count}],policy)<=input.profile.durationMinutes));
    if (proposed===undefined) return [];
    const valid=realExerciseCount(context,exercise.id);
    const strength=getProgression(exercise,context.actuals,policy,true);
    const equipment=exercise.category===original.category ? 1 : policy.swap.alternateEquipment;
    const terms=[similarity,pattern,goalFit(exercise,context.goals),equipment,valid>=policy.swap.reliableTimes&&strength.loadKg!==null?1:valid?0.6:0.3,context.preference(exercise.id)];
    return [{exerciseId:exercise.id,score:sum(terms.map((value,index)=>value*policy.swap.weights[index])),similarity,pattern,
      sets:proposed,reps:chooseRepRange(exercise,context.goals,policy),loadKg:strength.loadKg}];
  }).sort((a,b)=>b.score-a.score || compareText(a.exerciseId,b.exerciseId));
  return ranked.map((item,index)=>({...item,recommended:index===0 && item.similarity>=policy.swap.recommendation[0] && item.pattern>=policy.swap.recommendation[1]}));
}
function realExerciseCount(context:Context,id:string) {
  return context.actuals.filter(actual=>actual.sets.some(set=>set.exerciseId===id && set.working && set.completed)).length;
}

export function permanentSwapSuggestion(input:GymInput,originalId:string) {
  const policy=gymPolicy(input.configVersion);
  const relevant=[...new Map((input.preferences ?? []).filter(event=>event.originalId===originalId && event.day<=input.date)
    .sort((a,b)=>compareText(a.day,b.day)||compareText(a.id,b.id))
    .map(event=>[event.workoutId+'/'+event.kind,event])).values()];
  const decline=relevant.filter(event=>event.kind==='SWAP_DECLINED').at(-1);
  const recent=relevant.filter(event=>event.kind==='SWAP' && (!decline || event.day>decline.day || event.day===decline.day && event.id>decline.id))
    .slice(-policy.swap.repeat[1]);
  const tally=new Map<string,number>();
  for (const event of recent) tally.set(event.exerciseId,(tally.get(event.exerciseId) ?? 0)+1);
  return [...tally].filter(([,count])=>count>=policy.swap.repeat[0]).sort(([a,x],[b,y])=>y-x||compareText(a,b))[0]?.[0] ?? null;
}

export function evaluateCompletedWorkout(input:GymInput, id:string, next:GymPlan) {
  const context=prepare(input);
  const evidence=context.actuals.find(actual=>actual.id===id);
  if (!evidence || evidence.mode!=='Free' || next.state!=='PLANNED' || !next.generated || next.pinned ||
    next.date<input.date || evidence.day>next.date || dayNumber(next.date)-dayNumber(evidence.day)>=7) return null;
  let free:Exposure={};
  for (const set of new Map(evidence.sets.filter(set=>set.completed && set.working).map(set=>[set.id,set])).values())
    free=addDose(free,context.vectors.get(set.exerciseId) ?? {},1);
  const nextVolume=next.items.reduce((dose,item)=>addDose(dose,context.vectors.get(item.exerciseId) ?? {},item.sets),{} as Exposure);
  const axes=Object.keys(nextVolume).filter(muscle=>(free[muscle] ?? 0)>0);
  const planned=sum(Object.values(nextVolume));
  const overlap=planned ? sum(axes.map(muscle=>Math.min(nextVolume[muscle],free[muscle])))/planned : 0;
  if (overlap<context.policy.adaptation.overlap && !axes.some(muscle=>free[muscle]>=context.policy.adaptation.sharedSets)) return null;
  const current={...input,id:next.id,date:next.date,mode:next.mode,intent:next.intent,target:next.target,routine:next};
  const revised=prepare(current);
  const excess=axes.some(muscle=>nextVolume[muscle]>revised.targets[muscle] || !capCompatible(revised,{[muscle]:nextVolume[muscle]}));
  if (!excess) return null;
  const result=generateGymSession(current);
  return result.status==='VALID' || result.status==='PARTIAL_VALIDATED' ? result : null;
}

// Versioned rotation days keep their exercise IDs, ordering, rep ranges and suggested
// weights. Only the volatile count for an unstarted occurrence can be reduced.
export function reduceUpcomingRotation(input:GymInput, evidenceId:string, next:GymPlan) {
  if (next.state!=='PLANNED' || !next.generated || next.pinned || next.mode!=='AI Assisted' ||
    next.date<input.date || !next.items.length) return null;
  const scoped={...input,id:next.id,date:next.date,target:next.target,mode:next.mode,intent:next.intent};
  const context=prepare(scoped);
  const evidence=context.actuals.find(actual=>actual.id===evidenceId);
  if (!evidence || evidence.mode!=='Free' || dayNumber(next.date)-dayNumber(evidence.day)>=7) return null;

  const exposure=(items:readonly TrainingExercise[])=>items.reduce((dose,item)=>
    addDose(dose,context.vectors.get(item.exerciseId) ?? {},item.sets),{} as Exposure);
  const before=exposure(next.items);
  const free=workingSets(evidence).reduce((dose,set)=>addDose(dose,context.vectors.get(set.exerciseId) ?? {},1),{} as Exposure);
  const overlapAxes=Object.keys(before).filter(muscle=>(free[muscle] ?? 0)>0);
  const planned=sum(Object.values(before));
  const overlap=planned ? sum(overlapAxes.map(muscle=>Math.min(before[muscle],free[muscle])))/planned : 0;
  const policy=context.policy;
  if (overlap<policy.adaptation.overlap && !overlapAxes.some(muscle=>free[muscle]>=policy.adaptation.sharedSets)) return null;
  const overage=(volume:Exposure,muscle:string)=>{
    const left=context.targets[muscle] ?? 0;
    const total=volume[muscle] ?? 0;
    const hard=Math.max(0,...context.windows.map(base=>total+(base[muscle] ?? 0)-context.caps[muscle]));
    return Math.max(total-left,hard,0);
  };
  if (!overlapAxes.some(muscle=>overage(before,muscle)>0)) return null;
  if (next.items.some(item=>{
    const exercise=context.known.get(item.exerciseId);
    return !exercise || !context.permitted(exercise) || !Number.isInteger(item.sets) ||
      item.sets<policy.workingSets[0] || item.sets>policy.workingSets[2] || !eligibleRange(item.reps,policy);
  })) return null;

  const items=next.items.map(item=>({...item}));
  let remaining=before;
  while (overlapAxes.some(muscle=>overage(remaining,muscle)>0)) {
    const candidates=items.flatMap((item,index)=>{
      if (item.sets<=policy.workingSets[0]) return [];
      const vector=context.vectors.get(item.exerciseId)!;
      const gain=sum(overlapAxes.map(muscle=>Math.min(vector[muscle] ?? 0,overage(remaining,muscle))));
      return gain>0 ? [{item,index,gain}] : [];
    }).sort((a,b)=>b.gain-a.gain || Number(context.favorite.has(a.item.exerciseId))-Number(context.favorite.has(b.item.exerciseId))
      || compareText(a.item.exerciseId,b.item.exerciseId));
    const best=candidates[0];
    if (!best) break;
    items[best.index].sets--;
    remaining=exposure(items);
  }
  const changes=items.flatMap((item,index)=>item.sets<next.items[index].sets?[{exerciseId:item.exerciseId,count:item.sets}]:[]);
  if (!changes.length || !capCompatible(context,remaining) ||
    scoped.profile.durationMinutes!==undefined && estimatedMinutes(items,policy)>scoped.profile.durationMinutes) return null;
  return {evidenceId:evidence.id,evidenceRevision:evidence.revision,overlap,changes,plan:{...next,items},volume:remaining};
}

export function engineWeekLabel(date:string) { return localDate(weeklyMonday(dayNumber(date))); }
