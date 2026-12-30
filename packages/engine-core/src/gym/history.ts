import { compareText, dayNumber, isoWeekday, localDate, utcTime } from '../dates';
import type { Exposure, GymActual, GymExercise, GymInput, GymSetEvidence, Level, TrainingExercise } from './contracts';
import type { GymPolicy } from './config';

const levels = ['BEGINNER','INTERMEDIATE','ADVANCED'] as const;
export function mean(values: readonly number[], fallback = 0) {
  return values.length ? values.reduce((total, value) => total + value, 0) / values.length : fallback;
}
export function median(values: readonly number[]) {
  if (!values.length) return null;
  const ordered = [...values].sort((a,b) => a-b);
  return (ordered[Math.floor((ordered.length-1)/2)] + ordered[Math.floor(ordered.length/2)]) / 2;
}
export function clip(value: number) { return Math.max(0, Math.min(1,value)); }

export function muscleVector(exercise: GymExercise, policy: GymPolicy): Exposure {
  const vector: Exposure = Object.create(null);
  [exercise.primary, exercise.secondary, exercise.tertiary ?? []].forEach((muscles, index) => {
    for (const muscle of muscles) if (!(muscle in vector)) vector[muscle] = policy.roleWeights[index];
  });
  return vector;
}

export function addDose(base: Exposure, vector: Exposure, sets: number) {
  const combined: Exposure = Object.assign(Object.create(null), base);
  for (const [muscle, factor] of Object.entries(vector)) combined[muscle] = (combined[muscle] ?? 0) + sets * factor;
  return combined;
}

export function weeklyMonday(day: number) { return day - isoWeekday(day) + 1; }

export function knownActuals(input: GymInput) {
  const date = dayNumber(input.date);
  const cutoff = utcTime(input.cutoff);
  const revisions = new Map<string,GymActual>();
  for (const item of input.actuals ?? []) {
    if (!item.id || !Number.isSafeInteger(item.revision) || item.revision < 0 || dayNumber(item.day) > date || utcTime(item.knownAt) > cutoff) continue;
    const old = revisions.get(item.id);
    if (!old || item.revision > old.revision) revisions.set(item.id,item);
    else if (item.revision === old.revision && JSON.stringify(item) !== JSON.stringify(old)) throw new RangeError('Conflicting gym actual revision.');
  }
  return [...revisions.values()].filter(actual => actual.completed).sort((a,b) => compareText(a.day,b.day) || compareText(a.knownAt,b.knownAt) || compareText(a.id,b.id));
}

export function workingSets(actual: GymActual) {
  const ids = new Map<string,GymSetEvidence>();
  for (const set of actual.sets) {
    if (!set.id || !set.working || !set.completed) continue;
    const previous = ids.get(set.id);
    if (previous && JSON.stringify(previous) !== JSON.stringify(set)) throw new RangeError('Conflicting working set.');
    ids.set(set.id, set);
  }
  return [...ids.values()].sort((a,b)=>compareText(a.id,b.id));
}

export function workoutsByDay(input: GymInput, actuals: readonly GymActual[], vectors: ReadonlyMap<string,Exposure>) {
  const days = new Map<number,Exposure>();
  const consumed = new Set(actuals.flatMap(actual=>actual.planId ? [actual.planId] : []));
  const accumulate = (day: number, code: string, sets: number) => {
    const vector = vectors.get(code);
    if (vector) days.set(day, addDose(days.get(day) ?? {}, vector, sets));
  };
  for (const actual of actuals) for (const set of workingSets(actual)) accumulate(dayNumber(actual.day),set.exerciseId,1);
  const planIds = new Set<string>();
  for (const plan of input.future ?? []) {
    if (!plan.id || planIds.has(plan.id)) throw new RangeError('Duplicate planned workout.');
    planIds.add(plan.id);
    if (plan.id === input.id || consumed.has(plan.id) || !['PLANNED','STARTED'].includes(plan.state)) continue;
    for (const item of plan.items) {
      if (!Number.isInteger(item.sets) || item.sets < 1) throw new RangeError('Invalid planned sets.');
      accumulate(dayNumber(plan.date),item.exerciseId,item.sets);
    }
  }
  return days;
}

export function sumWindow(days: ReadonlyMap<number, Exposure>, start: number, end: number): Exposure {
  let exposure: Exposure = {};
  for (let day=start; day<=end; day++) {
    const value = days.get(day);
    if (value) exposure = addDose(exposure,value,1);
  }
  return exposure;
}

function positiveReps(reps: number | null): reps is number { return reps !== null && Number.isSafeInteger(reps) && reps > 0; }
export function setKg(set: GymSetEvidence): number | null {
  if (!set.scheme || set.load === null || !Number.isFinite(set.load) || set.load < 0) return null;
  return set.unit === 'KG' ? set.load : set.unit === 'LB' ? set.load * 0.45359237 : null;
}

type Sample = { id:string; date:string; reps:number; weight:number; performance:number|null; sets:number; full:boolean; observedComplete:boolean; eligible:boolean; range:string; prescription?:TrainingExercise };
function samples(exercise: GymExercise, actuals: readonly GymActual[], policy: GymPolicy): Sample[] {
  const scope = exercise.resistance?.scheme;
  if (!scope) return [];
  return actuals.flatMap(actual => {
    const sets = workingSets(actual).filter(set => set.exerciseId === exercise.id);
    const measured = sets.flatMap(set => {
      const weight = setKg(set);
      return set.scheme === scope && weight !== null && weight > 0 && positiveReps(set.reps) ? [{weight, reps:set.reps}] : [];
    });
    if (!sets.length || measured.length < policy.adaptation.minimumSets || measured.length / sets.length < policy.adaptation.minQuality) return [];
    const weights = measured.map(set=>set.weight);
    const prescription = actual.planned?.find(item=>item.exerciseId === exercise.id);
    const epley = measured.map(({weight,reps}) => reps >= policy.adaptation.loadReps[0] &&
      reps <= policy.adaptation.loadReps[1] ? weight * (1 + reps / policy.adaptation.epley) : null);
    const full = !!prescription && measured.length === sets.length && measured.length === prescription.sets;
    return [{id:actual.id,date:actual.day, reps:median(measured.map(set=>set.reps))!,weight:median(weights)!,
      performance:epley.every(value=>value!==null) ? median(epley) : null, sets:measured.length, full, observedComplete:measured.length===sets.length,
      eligible:full && measured.every(set=>set.reps >= prescription!.reps[0]) && weights.every(weight=>weight===weights[0]),
      range:prescription ? prescription.reps.join('-') : '',prescription}];
  });
}

export function getProgression(exercise: GymExercise, actuals: readonly GymActual[], policy: GymPolicy, lighter = false): Pick<TrainingExercise,'loadKg'|'progression'> {
  const all = samples(exercise,actuals,policy);
  const latest = all.at(-1);
  if (!latest) return {loadKg:null,progression:'BASELINE'};
  const result = {loadKg:latest.weight,progression: lighter ? 'LIGHTER' as const : 'HOLD' as const};
  const latestLogged = actuals.filter(actual=>workingSets(actual).some(set=>set.exerciseId===exercise.id)).at(-1);
  if (lighter || !latest.eligible || latestLogged?.id !== latest.id) return result;
  const previous = all.slice(0,-1).filter(sample=>sample.observedComplete && sample.sets===latest.sets && (sample.range===latest.range || !sample.range &&
    sample.reps>=Number(latest.range.split('-')[0]) && sample.reps<=Number(latest.range.split('-')[1]))).slice(-policy.adaptation.baselineSize);
  if (!previous.length) return result;
  const prior = previous.at(-1)!;
  const base = median(previous.flatMap(sample=>sample.performance===null ? []:[sample.performance]));
  const delta = base && latest.performance!==null ? (latest.performance-base)/base : null;
  const improved = delta !== null && delta >= policy.adaptation.improvement ||
    latest.weight === prior.weight && latest.reps >= prior.reps + 1 ||
    latest.reps === prior.reps && latest.weight > prior.weight;
  const listed = (exercise.resistance?.availableKg ?? []).filter(weight=>Number.isFinite(weight) && weight>latest.weight).sort((a,b)=>a-b)[0];
  const range = exercise.resistance?.rangeKg;
  const position = range ? (latest.weight-range.minimum)/range.step : NaN;
  const onGrid = Number.isFinite(position) && position>=0 && Math.abs(position-Math.round(position))<1e-6;
  const stepped = range && onGrid ? Number((range.minimum+(Math.round(position)+1)*range.step).toFixed(4)) : undefined;
  const next = listed ?? (range && stepped!==undefined && stepped<=range.maximum+1e-6 ? stepped : undefined);
  if (!improved || next === undefined || (next-latest.weight)/latest.weight > policy.adaptation.maxJump) return result;
  return {loadKg:next,progression:'INCREASE'};
}

function measureTrend(data: Sample[], policy: GymPolicy) {
  const latest = data.at(-1);
  const group = latest ? data.filter(item=>item.range===latest.range && item.sets===latest.sets && (latest.performance!==null ?
    item.performance!==null : item.weight===latest.weight)).slice(-policy.adaptation.trendSessions) : [];
  if (group.length!==policy.adaptation.trendSessions) return {state:'UNKNOWN' as const, delta:null, latestDay:null, group};
  const values = group.map(item=>item.performance ?? item.reps);
  const early = median(values.slice(0,2))!;
  const recent = median(values.slice(2))!;
  const delta = (recent-early)/early;
  const repGain = group.slice(2).some(item=>group.slice(0,2).every(prior=>
    item.weight===prior.weight && item.reps>prior.reps || item.reps===prior.reps && item.weight>prior.weight));
  const state = delta <= -policy.adaptation.decline && values.slice(2).every(value=>value<early) ? 'DECLINING' :
    Math.abs(delta)<=policy.adaptation.plateau && !repGain ? 'PLATEAU' : 'HOLD';
  return {state,delta,latestDay:latest!.date,group} as const;
}

export function performanceTrend(exercise: GymExercise, actuals: readonly GymActual[], policy: GymPolicy) {
  const {state,delta,latestDay}=measureTrend(samples(exercise,actuals,policy),policy);
  return {state,delta,latestDay};
}

export function plateauSetCap(exercise: GymExercise, actuals: readonly GymActual[], day: number, range: readonly [number,number], policy: GymPolicy) {
  const window=policy.adaptation.plateauWindow;
  if (!window || !exercise.resistance) return null;
  const recent=actuals.filter(actual=>day-dayNumber(actual.day)<window &&
    (actual.planned?.some(item=>item.exerciseId===exercise.id) || workingSets(actual).some(set=>set.exerciseId===exercise.id)))
    .slice(-policy.adaptation.trendSessions);
  const {state,group}=measureTrend(samples(exercise,recent,policy),policy);
  if (state!=='PLATEAU' || new Set(group.map(sample=>weeklyMonday(dayNumber(sample.date)))).size<2) return null;
  const prescribed=group[0].prescription;
  if (!prescribed || prescribed.sets<=policy.workingSets[0] || !group.every(sample=>sample.observedComplete &&
    sample.prescription?.sets===prescribed.sets && sample.range===range.join('-') && !sample.eligible &&
    (sample.sets<prescribed.sets || sample.reps<range[0]))) return null;
  return prescribed.sets-1;
}

export function lighterMuscles(exercises: readonly GymExercise[], actuals: readonly GymActual[], day: number, policy: GymPolicy) {
  const triggers = new Map<string,string[]>();
  const confirmed = new Set<string>();
  const inPreviousWeek = actuals.filter(actual=>dayNumber(actual.day)<weeklyMonday(day));
  for (const exercise of exercises) {
    const trend = performanceTrend(exercise, actuals, policy);
    if (trend.state!=='DECLINING' || !trend.latestDay || day-dayNumber(trend.latestDay) >= policy.adaptation.blockDays) continue;
    if (dayNumber(trend.latestDay)>=weeklyMonday(day)) {
      const previous=performanceTrend(exercise,inPreviousWeek,policy);
      if (previous.state==='DECLINING' && previous.latestDay!==trend.latestDay) for (const muscle of exercise.primary) confirmed.add(muscle);
    }
    for (const muscle of exercise.primary) triggers.set(muscle,[...(triggers.get(muscle) ?? []),exercise.id]);
  }
  return [...triggers].filter(([muscle, ids])=>ids.length>=2 || confirmed.has(muscle)).map(([muscle])=>muscle).sort(compareText);
}

export function muscleLevels(experience: Level, actuals: readonly GymActual[], vectors: ReadonlyMap<string,Exposure>, policy: GymPolicy, date: number) {
  const summaries = actuals.map(actual=>{
    const sets = workingSets(actual);
    let exposure:Exposure = {};
    const comparable = new Set<string>();
    for (const set of sets) {
      const vector = vectors.get(set.exerciseId);
      if (!vector) continue;
      exposure = addDose(exposure,vector,1);
      if (positiveReps(set.reps)) for (const muscle of Object.keys(vector)) comparable.add(muscle);
    }
    return { day:dayNumber(actual.day), exposure, comparable };
  });
  const result: Record<string,{level:Level; confidence:number; sessions:number; weeks:number; comparable:number}> = {};
  const initial = levels.indexOf(experience);
  for (const muscle of new Set([...vectors.values()].flatMap(vector=>Object.keys(vector)))) {
    function evaluate(before:number, level:number) {
      const histories = summaries.filter(item=>item.day<before && (item.exposure[muscle] ?? 0)>0);
      const sessions = histories.filter(item=>item.exposure[muscle]>=policy.skill.minimumExposure).length;
      const weeks = new Set(histories.map(item=>weeklyMonday(item.day))).size;
      const comparable = histories.filter(item=>item.comparable.has(muscle)).length;
      const confidence = clip(sessions/policy.skill.confidenceScale[0]) * clip(comparable/policy.skill.confidenceScale[1]);
      const evidence = [sessions,weeks,comparable].reduce((sum,value,index)=>
        sum + policy.skill.weights[index]*clip(value/policy.skill.evidenceScale[index]),0);
      const [n,w,k,score] = level===0 ? policy.skill.intermediate : policy.skill.advanced;
      return { sessions,weeks,comparable,confidence, eligible:level<2 && sessions>=n && weeks>=w &&
        comparable>=k && confidence>=policy.skill.confidence && (1-confidence)*initial + confidence*2*evidence>=score };
    }
    const current = evaluate(date+1,initial);
    const week = weeklyMonday(date);
    const previous = evaluate(week,initial);
    const promoted = current.eligible && previous.eligible;
    const confirmedIntermediate = initial===0 && evaluate(week-14,0).eligible && evaluate(week-7,0).eligible;
    const advancedFromHistory = confirmedIntermediate && evaluate(week,1).eligible && evaluate(date+1,1).eligible;
    const effective = advancedFromHistory ? 2 : initial+Number(promoted);
    result[muscle] = {level:levels[effective],confidence:current.confidence,sessions:current.sessions,weeks:current.weeks,comparable:current.comparable};
  }
  return result;
}

export function dateSeries(start: string, count: number) {
  const base = dayNumber(start);
  return Array.from({length:count},(_,index)=>localDate(base+index));
}
