import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import type { ActivityDetail } from '../../packages/intervals/src/detail';
import type { ImportedWorkout } from '../../apps/backend/src/intervals';
import type { Workout } from '../../packages/engine-core/src/workouts';
import { elevationChange, kilometerSplits, parseActivity, routePoints, valueRange, type Metric } from './workoutAnalytics';

const units: Record<Metric, [string,string]> = {
  heartrate:['Heart rate','bpm'], pace:['Pace','/km'], speed:['Speed','km/h'],
  altitude:['Elevation','m'], cadence:['Cadence','rpm / spm'], distance:['Distance','km'],
};
const readable = new Intl.NumberFormat('en-GB',{maximumFractionDigits:1});
function clock(seconds: number) {
  const n=Math.round(seconds);
  return Math.floor(n/60)+':'+String(n%60).padStart(2,'0');
}
const label = (metric: Metric, value: number) => metric === 'pace' ? clock(value) : readable.format(value);

export default function WorkoutAnalysis({ detail, activity, history, planned }: {
  detail: ActivityDetail; activity: ImportedWorkout; history: readonly ImportedWorkout[]; planned?: Workout;
}) {
  const parsed=useMemo(()=>parseActivity(detail,activity.sport),[detail,activity.sport]);
  const {length,time,distance,run,metrics,intervals}=parsed;
  const [axis,setAxis]=useState<'time'|'distance'>(time ? 'time' : 'distance');
  const domain=axis==='time' ? time : distance;
  const available=(Object.keys(units) as Metric[]).filter(k=>metrics[k]?.some(value=>value!==null));
  const [chosen,setChosen]=useState<Metric[]>(()=>available.slice(0,2));
  const [cursor,setCursor]=useState(0);
  const [selection,setSelection]=useState<[number,number]>([0,Math.max(0,length-1)]);
  const [window,setWindow]=useState<[number,number]>(selection);
  const [full,setFull]=useState(false);
  const view=useRef<HTMLElement>(null);
  const route=useMemo(()=>routePoints(parsed.coordinates),[parsed]);
  const splits=useMemo(()=>run&&time&&distance?kilometerSplits(time,distance):[],[run,time,distance]);
  const comparable = useMemo(() => history.filter(row => row.sport === activity.sport && row.local_date < activity.local_date
      && row.distance_m != null && row.distance_m > 0
      && Date.parse(activity.local_date) - Date.parse(row.local_date) <= 90 * 86_400_000)
    .sort((a,b)=>b.local_date.localeCompare(a.local_date)).slice(0,5).map(row=>row.distance_m!).sort((a,b)=>a-b), [activity,history]);
  const typicalDistance = comparable.length >= 3
    ? (comparable[Math.floor((comparable.length - 1) / 2)] + comparable[Math.floor(comparable.length / 2)]) / 2 : null;
  const [first,last]=selection;
  const [left,right]=window;
  const timeSpan=time?time[last]-time[first]:null;
  const selectedDistance=distance?distance[last]-distance[first]:null;
  const altitude=metrics.altitude ? elevationChange(metrics.altitude,first,last):null;
  const selectedHr = metrics.heartrate ? valueRange(metrics.heartrate, first, last) : null;
  const distanceMatches=planned?.distanceRangeM && activity.distance_m != null
    && activity.distance_m>=planned.distanceRangeM[0] && activity.distance_m<=planned.distanceRangeM[1];

  useEffect(()=>{
    const exit=()=>{ if (!document.fullscreenElement) setFull(false); };
    document.addEventListener('fullscreenchange',exit);
    return ()=>document.removeEventListener('fullscreenchange',exit);
  },[]);
  function toggleFull(){
    if(full){setFull(false);if(document.fullscreenElement===view.current) void document.exitFullscreen().catch(()=>{});}
    else {
      setFull(true);
      const node=view.current;
      if(node?.requestFullscreen && document.fullscreenEnabled) void node.requestFullscreen().catch(()=>{});
    }
  }
  function seek(index:number) {
    setCursor(index);
    if(index<left || index>right) setWindow([0,length-1]);
  }
  function selectSection(a:number,b:number) {
    setSelection([a,b]);
    setWindow([a,b]);
    setCursor(a);
  }
  function slide(direction:number){
    const span=right-left;
    const start=Math.max(0,Math.min(length-1-span,left+direction*Math.max(1,Math.round(span/2))));
    setWindow([start,start+span]); setCursor(start);
  }
  function point(event: MouseEvent<SVGSVGElement>) {
    if(!domain)return;
    const rect=event.currentTarget.getBoundingClientRect();
    const target=domain[left]+Math.max(0,Math.min(1,(event.clientX-rect.left)/rect.width))*(domain[right]-domain[left]);
    let low=left, high=right;
    while(low<high){const mid=Math.floor((low+high)/2);if(domain[mid]<target)low=mid+1;else high=mid;}
    seek(low);
  }
  function selectRoute(event: MouseEvent<SVGSVGElement>){
    const rect=event.currentTarget.getBoundingClientRect();
    const x=(event.clientX-rect.left)/rect.width*300,y=(event.clientY-rect.top)/rect.height*160;
    let closest=route[0],best=Infinity;
    for(const p of route){const gap=(p.x-x)**2+(p.y-y)**2;if(gap<best){best=gap;closest=p;}}
    seek(closest.index);
  }
  const marked=route.reduce<(typeof route)[number] | undefined>((best,p)=>
    !best || Math.abs(p.index-cursor)<Math.abs(best.index-cursor) ? p : best,undefined);
  const routePath=useMemo(()=>route.map((p,i)=>(i===0 || (i>0&&p.index-route[i-1].index>1)?'M':'L')
    +p.x.toFixed(1)+' '+p.y.toFixed(1)).join(' '),[route]);
  function lane(metric: Metric){
    const series=metrics[metric]!;
    const range=valueRange(series,left,right);
    if(!range||!domain)return null;
    const span=domain[right]-domain[left]||1;
    const ySpan=range.max-range.min||1;
    const x=(i:number)=>((domain[i]-domain[left])/span)*600;
    const y=(n:number)=>metric==='pace'? 8+(n-range.min)/ySpan*72 : 80-(n-range.min)/ySpan*72;
    let path='', continued=false;
    const step=Math.max(1, Math.floor((right-left)/700));
    for(let i=left;i<=right;i++){
      const n=series[i];
      if(n==null){continued=false;continue;}
      if((i-left)%step && i!==right)continue;
      path+=(continued?'L':'M')+x(i).toFixed(1)+' '+y(n).toFixed(1);
      continued=true;
    }
    const from=Math.max(left,first), to=Math.min(right,last);
    return <figure className="workout-lane" key={metric}>
      <figcaption><strong>{units[metric][0]}</strong> · {units[metric][1]}
        <span>{series[cursor]==null ? 'No sample' : label(metric,series[cursor]!)}</span></figcaption>
      <div className="chart-scale" aria-hidden="true"><span>{label(metric,metric==='pace'?range.min:range.max)}</span>
        <span>{label(metric,metric==='pace'?range.max:range.min)}</span></div>
      <svg viewBox="0 0 600 88" preserveAspectRatio="none" role="img" aria-label={units[metric][0]+' by '+axis} onClick={point}>
        {first!==0||last!==length-1 ? to>from && <rect x={x(from)} width={Math.max(0,x(to)-x(from))} height="88" fill="#333"/> : null}
        <path d={path} fill="none" stroke="#eee" strokeWidth="1.6" vectorEffect="non-scaling-stroke"/>
        {cursor>=left&&cursor<=right && <line x1={x(cursor)} x2={x(cursor)} y1="0" y2="88" stroke="#aaa" vectorEffect="non-scaling-stroke"/>}
      </svg>
    </figure>;
  }
  return <>
    {domain && available.length>0 && <section ref={view} className="workout-chart" data-full={full || undefined}
      aria-label="Interactive workout chart" onKeyDown={event=>{if(event.key==='Escape'&&full){event.preventDefault();event.stopPropagation();toggleFull();}}}>
      <div className="tile-heading"><h3>Workout chart</h3>
        <button type="button" className="feature-shortcut" onClick={toggleFull}>{full?'Close full screen':'Full-screen chart'}</button></div>
      <div className="chart-controls">
        {time&&distance && <label>Horizontal axis<select value={axis} onChange={e=>setAxis(e.target.value as typeof axis)}>
          <option value="time">Time</option><option value="distance">Distance</option></select></label>}
        <fieldset><legend>Metrics</legend>{available.map(metric=><label key={metric}>
          <input type="checkbox" checked={chosen.includes(metric)}
            onChange={e=>setChosen(selected=>e.target.checked?[...selected,metric]:selected.filter(key=>key!==metric))} />{units[metric][0]}</label>)}</fieldset>
      </div>
      {chosen.map(lane)}
      <input type="range" aria-label="Inspect workout samples" min={left} max={right} value={Math.max(left,Math.min(cursor,right))}
        onChange={e=>seek(Number(e.target.value))}/>
      <p>{axis==='time'?clock(domain[cursor]-domain[0]) : readable.format((domain[cursor]-domain[0])/1000)+' km'}</p>
      <details className="disclosure"><summary>Select section and zoom</summary>
        <label>Section start<input type="range" min="0" max={Math.max(0,last-1)} value={first}
          onChange={e=>setSelection([Number(e.target.value),last])}/></label>
        <label>Section end<input type="range" min={Math.min(length-1,first+1)} max={length-1} value={last}
          onChange={e=>setSelection([first,Number(e.target.value)])}/></label>
        <div className="chart-actions">
          <button type="button" onClick={()=>selectSection(first,last)}>Zoom to section</button>
          <button type="button" disabled={left===0} onClick={()=>slide(-1)}>Pan back</button>
          <button type="button" disabled={right===length-1} onClick={()=>slide(1)}>Pan forward</button>
          <button type="button" onClick={()=>selectSection(0,length-1)}>Reset</button>
        </div>
      </details>
      {(timeSpan!=null || selectedDistance!=null) && <dl>
        {timeSpan!=null && <div><dt>Selected elapsed time</dt><dd>{clock(timeSpan)}</dd></div>}
        {selectedDistance!=null && <div><dt>Selected distance</dt><dd>{readable.format(selectedDistance/1000)} km</dd></div>}
        {selectedHr && <div><dt>Mean recorded heart rate</dt><dd>{Math.round(selectedHr.mean)} bpm ({selectedHr.count} samples)</dd></div>}
        {run && timeSpan && selectedDistance && selectedDistance >= 100 ? <div><dt>Elapsed pace</dt><dd>{clock(timeSpan * 1000 / selectedDistance)} /km</dd></div> : null}
        {altitude && <div><dt>Estimated elevation change</dt><dd>+{Math.round(altitude.gain)} m / −{Math.round(altitude.loss)} m</dd></div>}
      </dl>}
    </section>}
    {route.length>0 && <figure className="workout-route">
      <figcaption>GPS route</figcaption>
      <svg viewBox="0 0 300 160" preserveAspectRatio="none" role="img" aria-label="Recorded GPS route" onClick={selectRoute}>
        <path d={routePath} fill="none" stroke="#aaa" strokeWidth="2" vectorEffect="non-scaling-stroke"/>
        {marked && <circle cx={marked.x} cy={marked.y} r="4" fill="white"/>}
      </svg>
      {!domain && <input type="range" aria-label="Inspect route samples" min="0" max={length-1}
        value={cursor} onChange={e=>seek(Number(e.target.value))}/>}
    </figure>}
    {splits.length>0 && <details className="disclosure"><summary>Kilometer splits</summary>
      <table className="workout-breakdown"><thead><tr><th scope="col">Kilometer</th><th scope="col">Time</th></tr></thead>
        <tbody>{splits.map(split=><tr key={split.km}><th scope="row">
          <button type="button" onClick={()=>seek(split.index)}>{split.km}</button>
        </th><td>{clock(split.seconds)}</td></tr>)}</tbody></table>
    </details>}
    {intervals.length>0 && <details className="disclosure"><summary>Recorded intervals ({intervals.length})</summary>
      <ul>{intervals.map((range,index)=><li key={index}><button type="button" className="feature-shortcut"
        onClick={()=>selectSection(range.startIndex,range.endIndex)}>
        {index+1}. {range.type??'Interval'}{time?' · '+clock(time[range.endIndex]-time[range.startIndex]):''}
      </button></li>)}</ul>
    </details>}
    {typicalDistance !== null && activity.distance_m != null && <details className="disclosure">
      <summary>Recent workout context</summary>
      <p>{readable.format(activity.distance_m / 1000)} km recorded. Median distance for your last {comparable.length} workouts of this sport
        in the preceding 90 days was {readable.format(typicalDistance / 1000)} km.</p>
    </details>}
    {planned && <details className="disclosure"><summary>Planned vs actual</summary>
      <dl>
        {planned.distanceRangeM && <div><dt>Distance</dt><dd>
          Planned {planned.distanceRangeM.map(n=>readable.format(n/1000)).join('–')} km
          {activity.distance_m!=null?' · Recorded '+readable.format(activity.distance_m/1000)+' km':''}
        </dd></div>}
        {planned.durationRangeS && <div><dt>Duration</dt><dd>
          Planned {planned.durationRangeS.map(clock).join('–')}
          {activity.elapsed_s!=null?' · Recorded elapsed '+clock(activity.elapsed_s):''}
          {activity.moving_s!=null?' · Recorded moving '+clock(activity.moving_s):''}
        </dd></div>}
      </dl>
      {distanceMatches===true && <p>Recorded distance is within the approved range.</p>}
      {planned.distanceRangeM && activity.distance_m != null && distanceMatches===false &&
        <p>Recorded distance differs from the target. Review the recorded sections and how the session felt.</p>}
    </details>}
  </>;
}

