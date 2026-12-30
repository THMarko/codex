import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { performance } from 'node:perf_hooks';
import { createServer } from 'vite';

const server=await createServer({configFile:false,appType:'custom',optimizeDeps:{noDiscovery:true,include:[]},server:{middlewareMode:true,ws:false,hmr:false,watch:null}});
after(()=>server.close());
const {generateGymSession,generateGymWeek,validatePlan,rankSwapCandidates,machineRatio,permanentSwapSuggestion,evaluateCompletedWorkout} =
  await server.ssrLoadModule('/packages/engine-core/src/gym/planner.ts');
const {gymPolicy,parameterCounts,PARAMETER_REGISTRY}=await server.ssrLoadModule('/packages/engine-core/src/gym/config.ts');
const {muscleVector,getProgression,knownActuals,workingSets,performanceTrend}=await server.ssrLoadModule('/packages/engine-core/src/gym/history.ts');
const {syntheticCatalog,simulateGymScenario,replayEngineRevision}=await server.ssrLoadModule('/packages/engine-core/src/gym/lab.ts');
const {handleApi}=await server.ssrLoadModule('/apps/backend/src/index.ts');
const {generateGymDay}=await server.ssrLoadModule('/src/training/programs/gymEngineBridge.ts');
const {workoutDraft}=await server.ssrLoadModule('/packages/user-sync/src/workoutSession.ts');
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
  assert.equal(new Set(PARAMETER_REGISTRY.map(item=>item.group+'/'+item.id)).size,parameterCounts().N_total);
  console.log('Gym synthetic runs (workouts, nodes):', [once,month,long].map(report=>[report.primary.actuals.length,report.primary.totalNodes]),
    'elapsed ms:', Math.round(performance.now()-begin), 'registry:', JSON.stringify(parameterCounts()));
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
