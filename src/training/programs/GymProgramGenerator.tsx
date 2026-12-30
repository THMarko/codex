import { useState, type FormEvent } from 'react';
import { dayNumber, isoWeekday, localDate } from '../../../packages/engine-core/src/dates';
import { gymGoals, type GymGoal, type GymPlan } from '../../../packages/engine-core/src/gym/contracts';
import { strengthSplits, type ProgramDraft, type StrengthSplit } from '../../../packages/user-sync/src/strengthProgram';
import type { MuscleGroup } from '../../../packages/user-sync/src/strengthSession';
import { gymEquipmentByType } from '../../../packages/user-sync/src/gymProfile';
import { useExerciseCatalog } from '../exercises/useExerciseCatalog';
import { useStrengthWorkspace } from '../exercises/strengthWorkspace';
import { ProgramSummary } from './ProgramSummary';
import { generateGymDay, gymEngineProfile, gymInput } from './gymEngineBridge';
import type { StrengthPlannerContext } from './StrengthPlanGenerator';

const labels = { HYPERTROPHY:'Build muscle',STRENGTH:'Build strength',WEIGHT_MANAGEMENT:'Weight management',
  ENDURANCE:'Muscular endurance',ATHLETICISM:'Athletic performance',GENERAL_FITNESS:'General fitness' } as const;
const focus: Record<StrengthSplit, readonly { name:string; muscles:readonly MuscleGroup[] }[]> = {
  'Full body':[{name:'Full body A',muscles:['Chest','Back','Shoulders','Legs','Abs']},{name:'Full body B',muscles:['Chest','Back','Shoulders','Legs','Abs']}],
  'Upper / Lower':[{name:'Upper body',muscles:['Chest','Back','Shoulders','Biceps','Triceps','Forearms']},{name:'Lower body',muscles:['Legs','Abs']}],
  'Push / Pull / Legs':[{name:'Push',muscles:['Chest','Shoulders','Triceps']},{name:'Pull',muscles:['Back','Biceps','Forearms']},
    {name:'Legs',muscles:['Legs','Abs']}],
};
const weekdayLabels=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];

export default function GymProgramGenerator({owner,context,close,reviewDraft}:{
  owner:string|null; context:Pick<StrengthPlannerContext,'today'|'history'>; close:()=>void; reviewDraft:(draft:ProgramDraft)=>void;
}) {
  const {catalog,failed,retry}=useExerciseCatalog(true);
  const {gyms,currentGym,exercises}=useStrengthWorkspace();
  const [name,setName]=useState('FORTH Strength');
  const [split,setSplit]=useState<StrengthSplit>('Full body');
  const [goals,setGoals]=useState<readonly GymGoal[]>(()=>gymEngineProfile().goals);
  const [weekdays,setWeekdays]=useState<number[]>([]);
  const [gymId,setGymId]=useState(currentGym?.id ?? '');
  const [review,setReview]=useState<ProgramDraft|null>(null);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const gym=gyms.find(item=>item.id===gymId && !item.archived);
  function generate(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!catalog || !owner) return;
    setError('');setReview(null);setBusy(true);
    setTimeout(()=>{
      try {
        const cutoff=new Date().toISOString();
        const start=dayNumber(context.today);
        const monday=start-isoWeekday(start)+1+7;
        const days=(weekdays.length ? [...weekdays].sort((a,b)=>a-b) : [1,3,5]).slice(0,focus[split].length);
        const projected=days.map(day=>localDate(monday+day-1));
        const future:GymPlan[]=[];
        const history=context.history.map(draft=>({draft,revision:0}));
        const program:ProgramDraft={name:name.trim(),days:[],generation:{version:'strength-plan-3',generatedAt:cutoff,
          goals:(goals.length?goals:['GENERAL_FITNESS'] as const).map(goal=>labels[goal]),split}};
        for (const [index,day] of projected.entries()) {
          const event=focus[split][index];
          const id=crypto.randomUUID();
          const input=gymInput({id,owner,date:day,cutoff,gym:{id:gym?.id ?? 'bodyweight',name:gym?.name ?? 'Bodyweight',
            equipment:gym?[...gymEquipmentByType(gym.equipment)]:[]},equipmentWeights:gym?.equipment,
            exercises:[...catalog.exercises,...exercises.filter(entry=>!entry.archived)],catalogVersion:catalog.metadata.version,
            mode:'AI Assisted',groups:event.muscles,intent:'PLAN_DAY',history});
          const generated=generateGymDay({...input,future,openDates:projected.slice(index),profile:{...input.profile,goals}},event.name,()=>crypto.randomUUID());
          if (generated.plan && generated.day.exercises.length) {
            future.push(generated.plan); program.days.push(generated.day);
          }
        }
        if (!program.days.length) setError('No compatible workout fits these settings.');
        else setReview(program);
      } catch { setError('FORTH could not generate this program. Check the selected gym and training preferences.'); }
      finally {setBusy(false);}
    },0);
  }
  return <section className="strength-generator" aria-labelledby="gym-program-generator">
    <h3 id="gym-program-generator">Gym program</h3>
    <form onSubmit={generate} onChange={()=>setReview(null)}>
      <label>Program name<input required maxLength={100} value={name} onChange={event=>setName(event.currentTarget.value)} /></label>
      <label>Training split<select value={split} onChange={event=>setSplit(event.currentTarget.value as StrengthSplit)}>
        {strengthSplits.map(item=><option key={item}>{item}</option>)}
      </select></label>
      <fieldset><legend>Training goals</legend>{gymGoals.map(goal=><label className="strength-goal-choice" key={goal}>
        <input type="checkbox" checked={goals.includes(goal)} onChange={event=>setGoals(event.currentTarget.checked?[...goals,goal]:goals.filter(item=>item!==goal))} />
        {labels[goal]}
      </label>)}</fieldset>
      <label>Gym<select value={gymId} onChange={event=>setGymId(event.currentTarget.value)}>
        <option value="">Bodyweight only</option>{gyms.filter(item=>!item.archived).map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
      <fieldset><legend>Preferred training days (optional)</legend>{weekdayLabels.map((label,index)=>{
        const day=index+1;
        return <label className="strength-goal-choice" key={label}><input type="checkbox" checked={weekdays.includes(day)}
          onChange={event=>setWeekdays(event.currentTarget.checked?[...weekdays,day]:weekdays.filter(item=>item!==day))} />{label}</label>;
      })}</fieldset>
      {failed && <button type="button" className="goal-add" onClick={retry}>Retry exercise library</button>}
      <div className="strength-actions">
        <button type="submit" className="goal-add" disabled={!catalog || !owner || busy}>{busy?'Generating…':'Generate draft'}</button>
        <button type="button" className="goal-add" onClick={close}>Close generator</button>
      </div>
    </form>
    {error && <p role="alert">{error}</p>}
    {review && <div className="strength-plan-review" aria-label="Generated program review">
      <ProgramSummary draft={review} />
      <button type="button" className="goal-add" onClick={()=>reviewDraft(review)}>Review and edit draft</button>
    </div>}
  </section>;
}
