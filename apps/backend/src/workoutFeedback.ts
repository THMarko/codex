import { ApiError, uuid } from './http';
import type { Supabase } from './supabase';

export type Feedback = { version: number; effort_cr10: number | null; difficulty: string | null; note: string | null };
function activityId(value: unknown) {
  if (typeof value !== 'string' || !uuid.test(value)) throw new ApiError(400,'INVALID_ACTIVITY','Choose a workout.');
  return value;
}

export async function readWorkoutFeedback(db: Supabase, id: unknown) {
  const query=new URLSearchParams({user_id:'eq.'+db.owner,activity_id:'eq.'+activityId(id),
    select:'version,effort_cr10,difficulty,note',order:'version.desc',limit:'1'});
  const [feedback]=await db.data<Feedback[]>('workout_feedback?'+query);
  return {feedback: feedback ?? {version:0,effort_cr10:null,difficulty:null,note:null}};
}

export async function saveWorkoutFeedback(db: Supabase, input: Record<string,unknown>) {
  const {id,version,effort,feeling,note}=input;
  if(typeof version!=='number'||!Number.isSafeInteger(version)||version<0||version>=2147483647
    || (effort!==null&&(typeof effort!=='number'||!Number.isFinite(effort)||effort<0||effort>10))
    || (feeling!==null&&(typeof feeling!=='string'||!['good','usual','tired','very_fatigued'].includes(feeling)))
    || typeof note!=='string'||note.length>4000) throw new ApiError(400,'INVALID_FEEDBACK','Check the effort and note.');
  const feedback=await db.rpc<Feedback|null>('forth_save_workout_feedback',{
    p_activity_id:activityId(id),p_expected_version:version,p_effort:effort,p_feeling:feeling,p_note:note.trim()||null,
  });
  if (!feedback) throw new ApiError(409,'FEEDBACK_CHANGED','The workout changed. Reopen the details to review it.');
  return {feedback};
}

