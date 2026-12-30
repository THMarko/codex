import { simulateGymScenario } from '../../../packages/engine-core/src/gym/lab';
import { gymPolicies, parameterCounts } from '../../../packages/engine-core/src/gym/config';
import { ApiError, body, json } from './http';
import type { Bindings } from './supabase';

const stagingDatabase = 'https://oumzezjlnxtsmsdwidwf.supabase.co';
const stagingOrigins = new Set(['https://forth-gym-engine-staging.forth-9bt.pages.dev','https://forth-phase-1.forth-9bt.pages.dev']);

export function gymLabAvailable(env: Bindings, origin:string) {
  return env.FORTH_ENGINE_LAB_ENABLED==='true' && env.SUPABASE_URL?.replace(/\/$/,'')===stagingDatabase && stagingOrigins.has(origin);
}

export async function handleGymLab(request:Request,env:Bindings,origin:string,user:string,owner:string|null) {
  if (!gymLabAvailable(env,origin) || !owner || user!==owner) throw new ApiError(404,'NOT_FOUND','This page is unavailable.');
  if (request.method==='GET') return json({ enabled:true, policies:gymPolicies, parameters:parameterCounts() });
  if (request.method!=='POST') throw new ApiError(405,'METHOD','Use GET or POST.');
  try {
    const scenario=await body(request,12288);
    const start=performance.now();
    const report=simulateGymScenario(scenario);
    return json({ ...report,runtimeMs:Math.round(performance.now()-start) });
  } catch (error) {
    if (error instanceof RangeError) throw new ApiError(400,'INVALID_SCENARIO',error.message);
    throw error;
  }
}
