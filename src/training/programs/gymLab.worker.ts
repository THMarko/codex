import { simulateGymScenario } from '../../../packages/engine-core/src/gym/lab';

self.addEventListener('message',(event:MessageEvent<unknown>)=>{
  const start=performance.now();
  try {
    const report=simulateGymScenario(event.data);
    self.postMessage({report:{...report,runtimeMs:Math.round(performance.now()-start)}});
  } catch (error) {
    self.postMessage({error:error instanceof Error ? error.message : 'Simulation failed.'});
  }
});
