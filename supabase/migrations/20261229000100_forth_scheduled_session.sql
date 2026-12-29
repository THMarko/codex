-- Extend the locked, receipt-backed workout mutation. Dated calendar entries
-- have their own identity and never advance a strength program rotation.
do $migration$
declare
  definition text := pg_get_functiondef('public.forth_apply_gym_exercise_completion(uuid,uuid,uuid,integer,uuid,timestamptz,text,text,timestamptz,text,text,jsonb,jsonb,jsonb)'::regprocedure);
  start_guard constant text := 'if saved.id is null and freestyle then';
  finish_guard constant text := 'if coalesce(jsonb_array_length(saved.gym_sets), 0) = 0 then';
  rotation_guard constant text := 'if freestyle or template_start or alternative then';
begin
  if strpos(definition, start_guard) = 0 or strpos(definition, finish_guard) = 0 or strpos(definition, rotation_guard) = 0 then
    raise exception 'Unexpected workout mutation definition';
  end if;
  definition := replace(definition, start_guard, $guard$
  if saved.id is null and p_gym_workout->>'mode' = 'scheduled' then
    if p_status <> 'active' or p_gym_workout - 'mode' - 'schedule' - 'day' - 'gym' <> '{}'::jsonb
      or jsonb_typeof(p_gym_workout->'schedule') is distinct from 'object'
      or (p_gym_workout->'schedule') - 'entryId' - 'date' - 'sport' - 'planRevision' <> '{}'::jsonb
      or jsonb_typeof(p_gym_workout#>'{schedule,entryId}') is distinct from 'string'
      or length(btrim(p_gym_workout#>>'{schedule,entryId}')) not between 1 and 300
      or jsonb_typeof(p_gym_workout#>'{schedule,sport}') is distinct from 'string'
      or length(btrim(p_gym_workout#>>'{schedule,sport}')) not between 1 and 80
      or jsonb_typeof(p_gym_workout#>'{schedule,date}') is distinct from 'string'
      or (p_gym_workout#>>'{schedule,date}') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      or p_gym_workout->'day' is distinct from jsonb_build_object('id', p_session_id, 'name', p_title, 'exercises', '[]'::jsonb)
      or not (p_gym_workout ? 'gym') or jsonb_typeof(p_gym_workout->'gym') not in ('object','null') then
      return jsonb_build_object('status', 'invalid');
    end if;
    select * into active_session from public.workout_sessions
      where user_id = p_user_id and status = 'completed' and gym_workout->'schedule'->>'entryId' = p_gym_workout#>>'{schedule,entryId}'
        and gym_workout#>>'{schedule,planRevision}' is not distinct from p_gym_workout#>>'{schedule,planRevision}'
      limit 1;
    if found then return jsonb_build_object('status', 'review', 'reason', 'immutable', 'session', to_jsonb(active_session)); end if;
  elsif saved.id is null and freestyle then$guard$);
  definition := replace(definition, finish_guard, $guard$if coalesce(jsonb_array_length(saved.gym_sets), 0) = 0
    and not (coalesce(p_gym_workout->>'mode' = 'scheduled', false) and p_gym_workout#>>'{schedule,sport}' <> 'Strength training') then$guard$);
  execute replace(definition, rotation_guard, $guard$if freestyle or template_start or alternative or p_gym_workout->>'mode' = 'scheduled' then$guard$);
end;
$migration$;
