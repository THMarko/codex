import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';
const vite = await createServer({ configFile: false, appType: 'custom', optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, ws: false, hmr: false, watch: null } });
after(() => vite.close());
const { growthScore, leagueWindow, rankGrowthLeague } = await vite.ssrLoadModule('/packages/engine-core/src/growthLeague.ts');
const { sharedProgramDraft } = await vite.ssrLoadModule('/packages/user-sync/src/togetherPrograms.ts');

const uid = index => '88000000-0000-4000-8000-' + String(index).padStart(12,'0');
const workoutDay = { id: uid(1), name: 'Upper', exercises: [{
  id: uid(2), exerciseId: 'free-exercise-db:Bench', name: 'Bench press', equipment: 'Barbell',
  measurement: 'Weight + reps', priority: 'Primary', sets: [{ id: uid(3), type: 'Working', count: 1, minimum: 6, maximum: 8, restSeconds: 120, loadKg: 50 }],
}] };
function workout(day, loadKg, value, changes = {}) {
  const date = '2026-12-' + String(day).padStart(2,'0');
  return { id: uid(day + 10), status: 'completed', timeZone: 'UTC', startedAt: date + 'T08:00:00.000Z',
    finishedAt: date + 'T09:00:00.000Z', gymFinish: 'advanced',
    gymWorkout: { day: workoutDay, gym: { id: uid(31), name: 'Gym' } },
    gymSets: [{ exerciseId: uid(2), groupId: uid(3), number: 1, value, loadKg,
      recordedAt: date + 'T08:30:00.000Z' }], ...changes };
}
const baseline = kg => [8, 12, 16].map(day => workout(day,kg,6));
const current = (kg, reps) => [21, 23, 24].map(day => workout(day,kg,reps));
const window = { starts: '2026-12-21', endsBefore: '2026-12-28' };
const commitment = { weekly: 3, goal: 5 };

test('relative improvement is independent of absolute loads, capped, and favors genuine improvement', () => {
  const small = growthScore(baseline(50),current(50,8),commitment,window);
  const large = growthScore(baseline(100),current(100,8),commitment,window);
  const stable = growthScore(baseline(100),current(100,6),commitment,window);
  assert.equal(small.status,'Scored');
  assert.deepEqual(small,large);
  assert.ok(small.score > stable.score);
  assert.equal(small.components.consistency,100);
  const extra = workout(26,50,10);
  assert.deepEqual(growthScore(baseline(50),[...current(50,8),extra],commitment,window),small);
  assert.deepEqual(growthScore(baseline(50),[...current(50,8),workout(22,50,10,{gymFinish:'unlinked'})],commitment,window),small);
  assert.equal(growthScore(baseline(50),[workout(21,50,10),workout(23,50,6)],commitment,window).components.strength,0);
});

test('unstable, missing or incomparable measurements stay unranked and corrections recalculate credit', () => {
  assert.deepEqual(growthScore(baseline(50).slice(1),current(50,8),commitment,window),{status:'Calibrating'});
  assert.deepEqual(growthScore([workout(8,1,6),...baseline(50).slice(1)],current(50,8),commitment,window),{status:'Calibrating'});
  assert.deepEqual(growthScore(baseline(50),[workout(21,50,8)],commitment,window),{status:'Insufficient data'});
  assert.deepEqual(growthScore(baseline(50),current(95,1),commitment,window),{status:'Insufficient data'});
  assert.deepEqual(growthScore(baseline(50),current(55,8),commitment,window),{status:'Insufficient data'});
  const changed=current(50,8);
  changed[2]=workout(24,50,6);
  changed[1]=workout(23,50,6);
  assert.ok(growthScore(baseline(50),changed,commitment,window).score < growthScore(baseline(50),current(50,8),commitment,window).score);
});

test('weekly and monthly calculations use independent UTC calendar boundaries and deterministic ties', () => {
  const now='2027-01-01T02:00:00.000Z';
  assert.equal(leagueWindow(now,'week',false).starts,'2026-12-28');
  assert.equal(leagueWindow(now,'month',false).starts,'2027-01-01');
  assert.equal(leagueWindow(now,'month',true).endsBefore,'2027-01-01');
  const ranked=rankGrowthLeague([{id:'z',name:'Amy',score:50,status:'Scored'},{id:'a',name:'Zoe',score:50,status:'Scored'},
    {id:'b',name:'Beta',status:'Calibrating'},{id:'c',name:'Chris',score:40,status:'Scored'}]);
  assert.deepEqual(ranked.map(item=>[item.name,item.rank]),[['Amy',1],['Zoe',1],['Chris',3],['Beta',null]]);
});

test('a shared version strips private IDs, generated goals and every load while preserving the prescribed structure', () => {
  const custom = { ...workoutDay.exercises[0], id: uid(80), exerciseId: 'custom:private-identifier', name: 'Personal movement' };
  const raw = { name: 'Common workout', days: [{ ...workoutDay, exercises: [...workoutDay.exercises,custom] }],
    generation: { version:'strength-plan-1',generatedAt:'2026-12-26T12:00:00.000Z',goals:['Build strength'],split:'Full body' } };
  const clean=sharedProgramDraft(raw,'template',uid(81),new Set(['free-exercise-db:Bench']));
  assert.equal(clean.days[0].exercises[0].sets[0].minimum,6);
  assert.equal(clean.days[0].exercises[0].exerciseId,'free-exercise-db:Bench');
  assert.equal(clean.days[0].exercises[1].name,'Personal movement');
  assert.ok(clean.days[0].exercises[1].exerciseId.startsWith('shared:' + uid(81)));
  const safe=JSON.stringify(clean);
  for(const key of ['loadKg','generation','private-identifier'])assert.ok(!safe.includes(key));
  assert.throws(()=>sharedProgramDraft({...raw, days:[...raw.days,{...raw.days[0], id:uid(82)}]},'template',uid(81),new Set()));
});
