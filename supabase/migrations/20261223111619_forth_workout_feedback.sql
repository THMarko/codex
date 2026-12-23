create function public.forth_save_workout_feedback(
  p_user_id uuid, p_activity_id uuid, p_expected_version integer, p_effort numeric, p_feeling text, p_note text
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  version_now integer;
  saved public.workout_feedback%rowtype;
begin
  if p_expected_version is null or p_expected_version < 0
    or (p_effort is not null and (p_effort < 0 or p_effort > 10))
    or (p_feeling is not null and p_feeling not in ('good','usual','tired','very_fatigued'))
    or length(p_note) > 4000 then
    raise exception 'INVALID_FEEDBACK' using errcode='22023';
  end if;
  perform 1 from public.activities where user_id=p_user_id and id=p_activity_id for update;
  if not found then return null; end if;
  select coalesce(max(version),0) into version_now from public.workout_feedback
    where user_id=p_user_id and activity_id=p_activity_id;
  if version_now <> p_expected_version then return null; end if;
  insert into public.workout_feedback (user_id,activity_id,version,effort_cr10,difficulty,note)
    values(p_user_id,p_activity_id,version_now+1,p_effort,p_feeling,p_note) returning * into saved;
  return jsonb_build_object('version',saved.version,'effort_cr10',saved.effort_cr10,'difficulty',saved.difficulty,'note',saved.note);
end;
$$;
revoke all on function public.forth_save_workout_feedback(uuid, uuid, integer, numeric, text, text) from public, anon, authenticated, service_role;
grant execute on function public.forth_save_workout_feedback(uuid, uuid, integer, numeric, text, text) to service_role;

