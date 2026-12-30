import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { performance } from 'node:perf_hooks';
import { createServer } from 'vite';

const server=await createServer({configFile:false,appType:'custom',optimizeDeps:{noDiscovery:true,include:[]},server:{middlewareMode:true,ws:false,hmr:false,watch:null}});
after(()=>server.close());
const {generateGymSession,generateGymWeek,validatePlan,rankSwapCandidates,machineRatio,permanentSwapSuggestion,evaluateCompletedWorkout,reduceUpcomingRotation} =
  await server.ssrLoadModule('/packages/engine-core/src/gym/planner.ts');
const {gymPolicy,parameterCounts,PARAMETER_REGISTRY}=await server.ssrLoadModule('/packages/engine-core/src/gym/config.ts');
const {muscleVector,getProgression,knownActuals,workingSets,performanceTrend,plateauSetCap}=await server.ssrLoadModule('/packages/engine-core/src/gym/history.ts');
const {syntheticCatalog,simulateGymScenario,replayEngineRevision,runGymLabFixture}=await server.ssrLoadModule('/packages/engine-core/src/gym/lab.ts');
const {handleApi}=await server.ssrLoadModule('/apps/backend/src/index.ts');
const {engineActuals,engineCatalog,generateGymDay}=await server.ssrLoadModule('/src/training/programs/gymEngineBridge.ts');
const {gymSet,gymLoggedVolume}=await server.ssrLoadModule('/packages/user-sync/src/gymSet.ts');
const {workoutDraft}=await server.ssrLoadModule('/packages/user-sync/src/workoutSession.ts');
const {applyGymVolumeAdjustment}=await server.ssrLoadModule('/packages/user-sync/src/strengthSession.ts');
const {prepareProgramRestore}=await server.ssrLoadModule('/packages/user-sync/src/strengthProgram.ts');
const {gymLabAvailable,handleGymLab}=await server.ssrLoadModule('/apps/backend/src/gymLab.ts');

const date='2026-12-28';
const profile={experience:'INTERMEDIATE',goals:['STRENGTH','HYPERTROPHY'],absMode:'ENGINE_WEEKLY',priorityMuscles:[]};
const target=[...new Set(syntheticCatalog.flatMap(item=>item.primary))];
const equipment=[...new Set(syntheticCatalog.map(item=>item.equipment))];
const base={id:'synthetic-plan',userId:'synthetic',seed:10,date,cutoff:date+'T12:00:00.000Z',catalogVersion:'lab-1',
  profile,target,equipment,catalog:syntheticCatalog,mode:'AI Assisted',intent:'CUSTOM'};
const lab={date,days:30,seed:10,mode:'AI Assisted',intent:'CUSTOM',gym:'JUNGLE',behavior:'PROGRESS',profile};

test('Q01–Q02 Q06–Q15 Q46 Q49: deterministic goals, independent doses, equipment and optional time',()=>{
  const actual=generateGymSession(base);
  const reversed=generateGymSession({...base,catalog:[...base.catalog].reverse(),target:[...target].reverse(),
    profile:{...profile,goals:[...profile.goals].reverse()}});
  assert.deepEqual(actual,reversed);
  assert.ok(['VALID','PARTIAL_VALIDATED'].includes(actual.status));
  assert.equal(actual.plan.items.length>=6,true);
  assert.deepEqual(validatePlan(actual.plan,base),[]);
  assert.ok(actual.plan.items.every(item=>item.sets>=2 && item.sets<=4 && item.reps[0]>=5 && item.reps[1]<=20));
  assert.ok(actual.diagnostics.nodes<=10_000);
  assert.equal(Object.values(actual.diagnostics.movementCounts).reduce((a,b)=>a+b,0),actual.plan.items.length);
  assert.ok(actual.diagnostics.maximumRedundancy>=0 && actual.diagnostics.maximumRedundancy<=1);
  assert.ok(validatePlan({...actual.plan,target:['chest']},base).includes('INVALID_SNAPSHOT'));
  const home=generateGymSession({...base,equipment:['Dumbbell'],profile:{...profile,absMode:'SELF_AT_END'}});
  assert.ok(home.plan);
  assert.equal(home.diagnostics.machineRatio,0);
  assert.equal(home.plan.selfManagedAbs,true);
  assert.ok(home.plan.items.every(item=>!['crunch','cable-crunch'].includes(item.exerciseId)));
  assert.equal(generateGymSession({...base,profile:{...profile,durationMinutes:1}}).status,'NO_FEASIBLE_PLAN');
  assert.equal(generateGymSession({...base,catalog:[]}).plan,null);
  assert.ok(validatePlan({...actual.plan,items:[...actual.plan.items,actual.plan.items[0]]},base).includes('DUPLICATE_EXERCISE'));
  assert.ok(validatePlan({...actual.plan,items:[{...actual.plan.items[0],sets:-1}]},base).includes('DOSE_RANGE'));
  assert.ok(validatePlan({...actual.plan,items:[{...actual.plan.items[0],loadKg:60}]},base).includes('UNSUPPORTED_LOAD'));
});

test('generated prescriptions round-trip through the actual workout storage contract',()=>{
  let next=0;
  const id='08000000-0000-4000-8000-000000000000';
  const generated=generateGymDay({...base,id},'Generated workout',()=>id.slice(0,-4)+String(++next).padStart(4,'0'));
  const draft=workoutDraft({id,status:'active',startedAt:'2026-12-28T12:01:00.000Z',finishedAt:null,timeZone:'Europe/Budapest',title:generated.day.name,notes:'',
    gymWorkout:{mode:'custom',day:generated.day,gym:{id,name:'Gym',equipment},training:{mode:'AI Assisted',muscles:['Chest','Legs'],engine:generated.engine}}});
  assert.equal(draft?.gymWorkout?.training?.engine?.version,'gym-1.0.0');
  assert.ok(draft.gymWorkout.day.exercises.every(exercise=>exercise.sets.every(set=>set.type==='Working' && set.restSeconds===0)));
});

test('Q09 Q11 Q25 Q28: direct and indirect exposure, confirmed working sets and as-of corrections',()=>{
  const press=syntheticCatalog.find(item=>item.id==='db-press');
  assert.deepEqual({...muscleVector(press,gymPolicy())},{chest:1,triceps:0.5});
  const actual={id:'workout',day:'2026-12-27',knownAt:'2026-12-27T12:00:00.000Z',revision:1,completed:true,mode:'Free',
    sets:[{id:'work',exerciseId:press.id,working:true,completed:true,reps:null,unit:null,load:null,scheme:null},
      {id:'warmup',exerciseId:press.id,working:false,completed:true,reps:5,unit:null,load:null,scheme:null}]};
  const latest=knownActuals({...base,actuals:[actual,actual,{...actual,revision:2,knownAt:'2026-12-30T12:00:00.000Z'}]});
  assert.equal(latest.length,1);
  assert.deepEqual(workingSets(latest[0]).map(item=>item.id),['work']);
  const data={...base,target:['chest'],actuals:[actual]};
  const guided={...actual,mode:'Guided'};
  assert.deepEqual(generateGymSession(data).diagnostics.volume,generateGymSession({...data,actuals:[guided]}).diagnostics.volume);
});

test('Q16 Q20–Q24 Q28: compatible progression requires complete new evidence and an available small increase',()=>{
  const exercise=syntheticCatalog.find(item=>item.id==='db-press');
  const workout=(day,reps,load=60,partial=false,scheme=exercise.resistance.scheme)=>({
    id:day,day,knownAt:day+'T18:00:00.000Z',revision:1,completed:true,mode:'Guided',gymId:day,
    planned:[{exerciseId:exercise.id,sets:3,reps:[8,12],loadKg:load,progression:'HOLD'}],
    sets:Array.from({length:partial?2:3},(_,index)=>({id:String(index),exerciseId:exercise.id,working:true,completed:true,
      reps,load,unit:'KG',scheme})),
  });
  const first=workout('2026-12-11',10);
  const second=workout('2026-12-13',11);
  assert.deepEqual(getProgression(exercise,[],gymPolicy()),{loadKg:null,progression:'BASELINE'});
  assert.deepEqual(getProgression(exercise,[first],gymPolicy()),{loadKg:60,progression:'HOLD'});
  assert.deepEqual(getProgression(exercise,[first,second],gymPolicy()),{loadKg:62.5,progression:'INCREASE'});
  assert.equal(getProgression(exercise,[first,workout('2026-12-13',11,60,true)],gymPolicy()).progression,'HOLD');
  assert.equal(getProgression(exercise,[first,workout('2026-12-13',11,60,false,'incompatible')],gymPolicy()).progression,'HOLD');
  assert.equal(getProgression({...exercise,resistance:{...exercise.resistance,availableKg:[70]}},[first,second],gymPolicy()).progression,'HOLD');
  const decline=[12,12,8,8].map((reps,index)=>workout('2026-12-'+(11+index),reps));
  assert.equal(performanceTrend(exercise,decline,gymPolicy()).state,'DECLINING');
  assert.equal(performanceTrend(exercise,decline.slice(0,3),gymPolicy()).state,'UNKNOWN');
});

test('Q23: a recent verified plateau below target can reduce working sets in the new policy',()=>{
  const press=syntheticCatalog.find(item=>item.id==='db-press');
  const prescription={exerciseId:press.id,sets:3,reps:[8,12],loadKg:60,progression:'HOLD'};
  const logs=['2026-12-15','2026-12-17','2026-12-21','2026-12-23'].map(day=>({id:day,day,knownAt:day+'T18:00:00.000Z',
    revision:1,mode:'Guided',completed:true,planned:[prescription],
    sets:Array.from({length:3},(_,index)=>({id:String(index),exerciseId:press.id,working:true,completed:true,
      reps:7,load:60,unit:'KG',scheme:press.resistance.scheme}))}));
  const today=Math.floor(Date.parse('2026-12-28')/86_400_000);
  assert.equal(plateauSetCap(press,logs,today,[8,12],gymPolicy()),2);
  assert.equal(plateauSetCap(press,logs,today,[8,12],gymPolicy('gym-policy-1')),null);
  assert.equal(plateauSetCap(press,logs,today+14,[8,12],gymPolicy()),null);
  assert.equal(plateauSetCap(press,logs,today,[10,15],gymPolicy()),null);
  const incomplete={...logs[3],sets:logs[3].sets.map(set=>({...set,reps:null}))};
  assert.equal(plateauSetCap(press,[...logs.slice(0,3),incomplete],today,[8,12],gymPolicy()),null);
  const source={...base,profile:{...profile,goals:['HYPERTROPHY']},catalog:[press],target:['chest'],actuals:logs};
  const outcome=generateGymSession(source);
  assert.equal(outcome.plan.items[0].sets,2);
  assert.equal(outcome.plan.items[0].progression,'HOLD');
  assert.ok(validatePlan({...outcome.plan,items:[prescription]},source).includes('PLATEAU_TARGET'));
});

test('Q28: a confirmed result with no measurement round-trips as exposure without performance',()=>{
  const id='08000000-0000-4000-8000-000000000021';
  const group='08000000-0000-4000-8000-000000000022';
  const press='08000000-0000-4000-8000-000000000023';
  const day={id,name:'Partial log',exercises:[{id:press,exerciseId:'db-press',name:'Press',measurement:'Weight + reps',equipment:'Dumbbell',
    priority:'Primary',sets:[{id:group,type:'Working',count:2,minimum:8,maximum:12,restSeconds:0}]}]};
  const startedAt='2026-12-20T10:00:00.000Z';
  const performed={exerciseId:press,groupId:group,number:1,value:null,loadKg:40,recordedAt:'2026-12-20T10:10:00.000Z'};
  assert.equal(gymSet(day,{...performed,value:undefined},startedAt),null);
  assert.deepEqual(gymSet(day,performed,startedAt),performed);
  assert.equal(gymLoggedVolume(performed,'Weight + reps'),0);
  const draft=workoutDraft({id,status:'completed',startedAt,finishedAt:'2026-12-20T10:20:00.000Z',timeZone:'UTC',title:day.name,
    notes:'',gymWorkout:{mode:'custom',day,gym:{id,name:'Gym',equipment},training:{mode:'Manual',muscles:[]}},gymSets:[performed]});
  const [actual]=engineActuals([{revision:1,draft}],syntheticCatalog);
  assert.equal(workingSets(actual).length,1);
  assert.equal(actual.sets[0].reps,null);
  assert.equal(getProgression(syntheticCatalog.find(item=>item.id==='db-press'),[actual],gymPolicy()).progression,'BASELINE');
});

test('Q16: compares the same machine scale across gyms and keeps incompatible logs in history',()=>{
  const raw={id:'standard-press',name:'Chest Press',type:'Strength',primaryMuscles:['chest'],secondaryMuscles:['triceps'],equipment:'Machine',
    requiredEquipment:['Chest Press'],aliases:[],measurement:'Weight + reps'};
  const scale={equipment:'Chest Press',key:'stack-a',minKg:40,maxKg:80,stepKg:2.5};
  const catalog=engineCatalog([raw],[],[scale]);
  const [exercise]=catalog;
  const expected=exercise.resistance.scheme;
  const slot={id:'same-slot',exerciseId:exercise.id,measurement:'Weight + reps',sets:[{id:'group',type:'Working',count:2,minimum:8,maximum:12}]};
  function sample(day,weight,reps,key,gymId) {
    return {revision:1,draft:{id:day,status:'completed',startedAt:day+'T08:00:00.000Z',finishedAt:day+'T08:30:00.000Z',timeZone:'UTC',
      gymWorkout:{training:{mode:'Guided'},day:{exercises:[slot]},gym:{id:gymId,machineScales:key?[{...scale,key}]:[]}},
      gymSets:Array.from({length:2},(_,index)=>({exerciseId:slot.id,groupId:'group',number:index+1,value:reps,loadKg:weight}))}};
  }
  const first=sample('2026-12-15',60,10,scale.key,'gym-a');
  const later=sample('2026-12-19',60,11,scale.key,'gym-b');
  assert.deepEqual(engineActuals([first,later],catalog).map(actual=>actual.sets[0].scheme),[expected,expected]);
  assert.deepEqual(getProgression(exercise,engineActuals([first,later],catalog),gymPolicy()),{loadKg:62.5,progression:'INCREASE'});
  const different=sample('2026-12-21',60,11,'stack-b','gym-c');
  const mixed=engineActuals([first,different],catalog);
  assert.equal(mixed.length,2);
  assert.notEqual(mixed[1].sets[0].scheme,expected);
  assert.equal(getProgression(exercise,mixed,gymPolicy()).progression,'HOLD');
});

test('Q17–Q19 Q29–Q32 Q38–Q40: swap ranking and user-controlled modes preserve snapshots',()=>{
  const outcome=generateGymSession(base);
  assert.equal(generateGymSession({...base,mode:'Free'}).status,'USER_CONTROLLED');
  assert.equal(generateGymSession({...base,mode:'Manual'}).plan,null);
  const started={...outcome.plan,state:'STARTED'};
  assert.deepEqual(generateGymSession({...base,routine:started}).plan,started);
  const current={...outcome.plan,items:[{exerciseId:'db-press',sets:3,reps:[8,12],loadKg:60,progression:'HOLD'}]};
  const swap=rankSwapCandidates(base,current,'db-press');
  assert.ok(swap.some(choice=>choice.recommended));
  assert.equal(swap.filter(choice=>choice.recommended).length,1);
  assert.ok(swap.every(item=>item.exerciseId!=='db-press' && item.loadKg===null));
  assert.ok(!rankSwapCandidates({...base,profile:{...profile,avoid:['smith-press']}},current,'db-press').some(item=>item.exerciseId==='smith-press'));
  const preferences=[1,2,3].map(index=>({id:String(index),workoutId:String(index),exerciseId:'smith-press',originalId:'db-press',day:'2026-12-2'+index,kind:'SWAP'}));
  assert.equal(permanentSwapSuggestion({...base,preferences},'db-press'),'smith-press');
  assert.equal(permanentSwapSuggestion({...base,preferences:[...preferences,{...preferences[2],id:'4',day:'2026-12-26',kind:'SWAP_DECLINED'}]},'db-press'),null);
});

test('Q19: routine changes respect the stable period, novel share and favorite exercises',()=>{
  const original=generateGymSession(base).plan;
  const oldIds=new Set(original.items.map(item=>item.exerciseId));
  const fresh=plan=>plan.items.filter(item=>!oldIds.has(item.exerciseId));
  const recent=generateGymSession({...base,routine:{...original,routineSince:'2026-12-15'}}).plan;
  assert.equal(fresh(recent).length,0);
  const locked={...base,profile:{...profile,favorite:[...oldIds]},routine:{...original,routineSince:'2026-11-15'}};
  const later=generateGymSession(locked).plan;
  assert.ok(fresh(later).length<=Math.min(1,Math.floor(oldIds.size*.2)));
  if(fresh(later).length) assert.ok([...oldIds].every(id=>later.items.some(item=>item.exerciseId===id)));
  assert.deepEqual(generateGymSession(locked).plan,later);
});

test('Q26 Q33–Q37 Q41–Q44 Q46: fixed weekly bounds and out-of-scope inputs',()=>{
  const plan=generateGymSession(base);
  const noisy={...base,recovery:{score:0},pain:true,intervals:[{}],RIR:0,together:[{}],dance:['2026-12-29']};
  assert.deepEqual(generateGymSession(noisy),plan);
  const week=generateGymWeek(base,[date,'2026-12-30','2027-01-01']);
  assert.equal(week.length,3);
  assert.ok(week.every(outcome=>outcome.status!=='INVALID'));
  assert.equal(evaluateCompletedWorkout({...base,actuals:[]},'unknown',{...plan.plan,state:'STARTED'}),null);
  assert.equal(machineRatio(syntheticCatalog.filter(item=>['smith-press','cable-row','db-press'].includes(item.id))),2/3);
});

test('Q26: an overlapping Free workout can reduce only the next unstarted generated rotation',()=>{
  const next={id:'program-day',date:'2026-12-30',state:'PLANNED',mode:'AI Assisted',intent:'PLAN_DAY',generated:true,target:['chest','hamstrings'],
    items:[{exerciseId:'db-press',sets:3,reps:[8,12],loadKg:40,progression:'HOLD'},
      {exerciseId:'db-rdl',sets:3,reps:[8,12],loadKg:60,progression:'HOLD'}]};
  const actual=(exerciseId,count)=>({id:'confirmed-free',revision:2,mode:'Free',day:'2026-12-29',knownAt:'2026-12-29T18:00:00.000Z',
    completed:true,sets:Array.from({length:count},(_,index)=>({id:String(index),exerciseId,working:true,completed:true,reps:null,
      load:null,unit:null,scheme:null}))});
  const input={...base,date:'2026-12-29',cutoff:'2026-12-30T12:00:00.000Z'};
  const call=(evidence, plan=next)=>reduceUpcomingRotation({...input,actuals:[evidence]},evidence.id,plan);
  const result=call(actual('db-press',7));
  assert.deepEqual(result.changes,[{exerciseId:'db-press',count:2}]);
  assert.equal(result.evidenceRevision,2);
  assert.deepEqual(result.plan.items[1],next.items[1]);
  assert.equal(result.plan.items[0].loadKg,next.items[0].loadKg);
  assert.equal(next.items[0].sets,3);
  assert.equal(call(actual('db-press',2)),null);
  assert.equal(call(actual('db-curl',7)),null);
  assert.equal(call(actual('db-press',7),{...next,state:'STARTED'}),null);
  assert.equal(call(actual('db-press',7),{...next,mode:'Guided'}),null);
  assert.equal(call(actual('db-press',7),{...next,pinned:true}),null);
});

test('Q26 Q48: apply a versioned en-route reduction and restore a program as a reviewed new revision',()=>{
  const id='08000000-0000-4000-8000-000000000010';
  const group='08000000-0000-4000-8000-000000000011';
  const day={id,name:'Day A',exercises:[{id:'08000000-0000-4000-8000-000000000012',exerciseId:'db-press',
    name:'Press',equipment:'Dumbbell',measurement:'Weight + reps',priority:'Primary',sets:[{id:group,type:'Working',count:3,minimum:8,maximum:12,restSeconds:0}]}]};
  const adjustment={workoutId:'08000000-0000-4000-8000-000000000013',revision:1,groups:[{id:group,count:2}]};
  assert.equal(applyGymVolumeAdjustment(day,adjustment).exercises[0].sets[0].count,2);
  assert.equal(applyGymVolumeAdjustment(day,{...adjustment,groups:[{id:group,count:4}]}),null);
  assert.equal(day.exercises[0].sets[0].count,3);
  const old={programId:id,revision:1,savedAt:'2026-12-01T00:00:00.000Z',draft:{name:'Previous',days:[day]}};
  const current={...old,revision:3,draft:{name:'Current',days:[day]}};
  const restored=prepareProgramRestore(old,current,group);
  assert.equal(restored.baseRevision,3);
  assert.equal(restored.draft.name,'Previous');
  assert.equal(current.draft.name,'Current');
  assert.throws(()=>prepareProgramRestore(current,old,group),RangeError);
});

test('Q47–Q50: bounded, isolated scenarios, replay, versions and registry',()=>{
  const begin=performance.now();
  const once=simulateGymScenario({...lab,days:1,compareVersion:'gym-policy-1-compact'});
  const month=simulateGymScenario(lab);
  const long=simulateGymScenario({...lab,days:90});
  assert.equal(once.primary.evaluations.length,1);
  assert.ok(month.primary.evaluations.length>1 && long.primary.evaluations.length>month.primary.evaluations.length);
  assert.ok([once,month,long].every(report=>report.primary.evaluations.every(item=>item.diagnostics.nodes<=10_000)));
  assert.deepEqual(simulateGymScenario({...lab,days:1,compareVersion:'gym-policy-1-compact'}),once);
  assert.throws(()=>simulateGymScenario({...lab,days:91}),RangeError);
  assert.throws(()=>simulateGymScenario({...lab,date:'2027-01-31',days:90}),RangeError);
  assert.equal(replayEngineRevision(base,generateGymSession(base)).matches,true);
  assert.equal(runGymLabFixture(once).replayMatches,true);
  assert.equal(runGymLabFixture({...once,primary:{...once.primary,totalNodes:0}}).replayMatches,false);
  assert.equal(new Set(PARAMETER_REGISTRY.map(item=>item.group+'/'+item.id)).size,parameterCounts().N_total);
  console.log('Gym synthetic runs (workouts, nodes):', [once,month,long].map(report=>[report.primary.actuals.length,report.primary.totalNodes]),
    'elapsed ms:', Math.round(performance.now()-begin), 'registry:', JSON.stringify(parameterCounts()));
});

test('Q47: Lab scripts reordered actuals, divergent machine scales and non-overlapping Free work',()=>{
  const reordered=simulateGymScenario({...lab,days:1,behavior:'REORDER'}).primary.actuals[0];
  assert.equal(reordered.sets[0].exerciseId,reordered.planned.at(-1).exerciseId);
  const gyms=simulateGymScenario({...lab,days:7,behavior:'GYM_CHANGE'}).primary.actuals;
  assert.equal(new Set(gyms.map(item=>item.gymId)).size,2);
  assert.ok(gyms.some(item=>item.sets.some(set=>set.scheme?.endsWith('/second-gym'))));
  const free=simulateGymScenario({...lab,days:7,target:['chest'],behavior:'FREE_DISJOINT'}).primary.actuals.find(item=>item.mode==='Free');
  assert.ok(free);
  assert.ok(free.sets.every(set=>!syntheticCatalog.find(exercise=>exercise.id===set.exerciseId).primary.includes('chest')));
});

test('Q47 Q49: denies production and non-owner Lab before any simulation',async()=>{
  const key={FORTH_ENGINE_LAB_ENABLED:'true',SUPABASE_URL:'https://oumzezjlnxtsmsdwidwf.supabase.co'};
  const staging='https://forth-gym-engine-staging.forth-9bt.pages.dev';
  const production='https://forth-9bt.pages.dev';
  assert.equal(gymLabAvailable(key,staging),true);
  assert.equal(gymLabAvailable(key,production),false);
  assert.equal(gymLabAvailable({...key,SUPABASE_URL:'https://jfzwgzkoglyvztslkcht.supabase.co'},staging),false);
  const off=await handleApi(new Request(production+'/api/internal/gym-engine'),key,async()=>assert.fail('network call on blocked route'));
  assert.equal(off.status,404);
  await assert.rejects(handleGymLab(new Request(staging+'/api/internal/gym-engine'),key,staging,'someone','owner'),error=>error.status===404);
  const report=await handleGymLab(new Request(staging+'/api/internal/gym-engine',{method:'POST',
    headers:{'Content-Type':'application/json'},body:JSON.stringify({...lab,days:1})}),key,staging,'owner','owner');
  assert.equal(report.status,200);
  assert.equal((await report.json()).primary.evaluations.length,1);
});
