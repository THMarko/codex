import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite=await createServer({configFile:false,appType:'custom',optimizeDeps:{noDiscovery:true},
  server:{middlewareMode:true,ws:false,hmr:false,watch:null}});
after(()=>vite.close());
const {parseActivity,kilometerSplits,elevationChange,routePoints}=await vite.ssrLoadModule('/src/training/workoutAnalytics.ts');

test('aligns streams and preserves missing samples without showing running pace for swimming',()=>{
  const detail={streams:[{type:'time',samples:[0,5,10]},
    {type:'heartrate',samples:[140,null,145]},{type:'velocity_smooth',samples:[3,0,4]},
    {type:'distance',samples:[0,5]}],intervals:[{startIndex:0,endIndex:2},{startIndex:0,endIndex:3}]};
  const run=parseActivity(detail,'RUN_OUTDOOR');
  assert.deepEqual(run.metrics.heartrate,[140,null,145]);
  assert.equal(run.metrics.pace[1],null);
  assert.equal(run.distance,null);
  assert.equal(run.intervals.length,1);
  assert.equal(parseActivity(detail,'POOL_SWIM').metrics.pace,undefined);
});

test('interpolates complete splits and omits splits spanning a recording break',()=>{
  const distance=Array.from({length:101},(_,i)=>i*20);
  const time=distance.map((_,i)=>i*5);
  assert.deepEqual(kilometerSplits(time,distance).map(s=>s.seconds),[250,250]);
  assert.deepEqual(kilometerSplits(time.map((n,i)=>i>25?n+60:n),distance).map(s=>s.km),[2]);
});

test('does not bridge missing altitude samples or expand routes across the antimeridian',()=>{
  assert.deepEqual(elevationChange([1,5,null,100,97],0,4),{gain:4,loss:3});
  const route=routePoints([[45,179.99],null,[45,-179.99]]);
  assert.deepEqual(route.map(p=>p.index),[0,2]);
  assert.ok(route.every(p=>p.x>=0&&p.x<=300));
});

