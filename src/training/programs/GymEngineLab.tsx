import { useEffect, useState } from 'react';
import { workoutRequest } from '../../account/api';

const starter = {
  date:'2026-12-28', days:30, seed:42, gym:'JUNGLE', behavior:'PROGRESS',
  mode:'AI Assisted', intent:'CUSTOM', weekdays:[1,3,5],
  profile:{experience:'INTERMEDIATE',goals:['HYPERTROPHY','STRENGTH'],priorityMuscles:['chest'],absMode:'ENGINE_WEEKLY'},
  configVersion:'gym-policy-2', compareVersion:'gym-policy-1',
};
type Report = { runtimeMs:number; primary:{counts:Record<string,number>;totalNodes:number;actuals:unknown[]};differences:unknown[];replayMatches:boolean|null };

export default function GymEngineLab() {
  const [authorized,setAuthorized]=useState<boolean|null>(null);
  const [scenario,setScenario]=useState(JSON.stringify(starter,null,2));
  const [report,setReport]=useState<Report|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  useEffect(()=>{
    const controller=new AbortController();
    void workoutRequest<{enabled:boolean}>('internal/gym-engine',undefined,controller.signal)
      .then(value=>setAuthorized(value.enabled)).catch(()=>{if(!controller.signal.aborted)setAuthorized(false);});
    return ()=>controller.abort();
  },[]);
  async function run() {
    setBusy(true);setError('');setReport(null);
    try {
      const input=JSON.parse(scenario) as object;
      await workoutRequest('internal/gym-engine');
      const worker = new Worker(new URL('./gymLab.worker.ts',import.meta.url),{type:'module'});
      try {
        const output=await new Promise<Report>((resolve,reject)=>{
          worker.onmessage=(event:MessageEvent<{report?:Report;error?:string}>)=>event.data.report
            ? resolve(event.data.report) : reject(new Error(event.data.error ?? 'Simulation failed.'));
          worker.onerror=()=>reject(new Error('Simulation could not run.'));
          worker.postMessage(input);
        });
        setReport(output);
      } finally { worker.terminate(); }
    } catch (failure) {setError(failure instanceof Error?failure.message:'Could not run the scenario.');}
    finally {setBusy(false);}
  }
  function download() {
    const url=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));
    const anchor=document.createElement('a');
    anchor.href=url;anchor.download='forth-gym-engine-lab.json';anchor.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  return <main className="app-shell"><section className="card">
    {authorized===null ? <p role="status">Checking access…</p> : !authorized ? <p>This page is unavailable.</p> : <>
      <h1>Engine Lab</h1>
      <label>Scenario or exported fixture JSON<textarea rows={18} value={scenario} onChange={event=>setScenario(event.currentTarget.value)} /></label>
      <div className="strength-actions">
        {[1,7,14,30,60,90].map(days=><button type="button" className="goal-add" key={days} disabled={busy}
          onClick={()=>{ try {setScenario(JSON.stringify({...JSON.parse(scenario),days},null,2));}catch{setError('Enter valid JSON first.');} }}>
          {days===1?'One workout':days+' days'}
        </button>)}
      </div>
      <button type="button" className="primary" disabled={busy} onClick={()=>void run()}>{busy?'Running…':'Run simulation'}</button>
      {error && <p role="alert">{error}</p>}
      {report && <>
        <p role="status">{report.primary.actuals.length} synthetic workouts · {report.primary.totalNodes} solver nodes · {report.runtimeMs} ms</p>
        <p>{report.differences.length} plan differences across policies</p>
        {report.replayMatches!==null && <p>{report.replayMatches ? 'Fixture replay matched.' : 'Fixture replay differs from the saved output.'}</p>}
        <button type="button" className="goal-add" onClick={download}>Export JSON</button>
        <details><summary>Simulation output</summary><pre tabIndex={0} style={{maxHeight:'50vh',overflow:'auto'}}>{JSON.stringify(report,null,2)}</pre></details>
      </>}
    </>}
  </section></main>;
}
