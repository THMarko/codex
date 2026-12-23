import { useEffect, useState, type FormEvent } from 'react';
import { workoutRequest } from '../account/api';
import type { Feedback } from '../../apps/backend/src/workoutFeedback';

export default function WorkoutFeedback({ id }: { id: string }) {
  const [feedback,setFeedback]=useState<Feedback|null>(null);
  const [pending,setPending]=useState(false);
  const [status,setStatus]=useState('');
  useEffect(()=>{
    const controller=new AbortController();
    if(navigator.onLine) void workoutRequest<{feedback:Feedback}>('workouts/feedback?activity='+encodeURIComponent(id),undefined,controller.signal)
      .then(data=>{if(!controller.signal.aborted)setFeedback(data.feedback);})
      .catch(()=>{if(!controller.signal.aborted)setStatus('Feedback could not be loaded.');});
    else setStatus('Reconnect to edit workout feedback.');
    return ()=>controller.abort();
  },[id]);
  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!feedback||pending)return;
    const fields=new FormData(event.currentTarget);
    const effort=String(fields.get('effort')??'');
    setPending(true);
    setStatus('');
    try {
      const result=await workoutRequest<{feedback:Feedback}>('workouts/feedback',{
        id,version:feedback.version,effort:effort===''?null:Number(effort),
        feeling:String(fields.get('feeling')??'')||null,note:String(fields.get('note')??''),
      });
      setFeedback(result.feedback);
      setStatus('Feedback saved.');
    } catch(error) {setStatus(error instanceof Error?error.message:'Could not save feedback.');}
    finally {setPending(false);}
  }
  return <details className="disclosure">
    <summary>Workout feedback</summary>
    {feedback&&<form key={feedback.version} className="habit-form" onSubmit={save}>
      <label>Perceived exertion (0–10)<input name="effort" type="number" min="0" max="10" step=".5" defaultValue={feedback.effort_cr10??''}/></label>
      <label>How it felt<select name="feeling" defaultValue={feedback.difficulty??''}>
        <option value="">Choose if relevant</option><option value="good">Good</option><option value="usual">Usual</option>
        <option value="tired">Tired</option><option value="very_fatigued">Very fatigued</option></select></label>
      <label>Notes<textarea name="note" maxLength={4000} rows={3} defaultValue={feedback.note??''}/></label>
      <button type="submit" className="primary" disabled={pending}>Save feedback</button>
    </form>}
    {status&&<p role="status">{status}</p>}
  </details>;
}

