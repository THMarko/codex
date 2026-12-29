alter table public.workout_sessions add column strength_result jsonb
  check (strength_result is null or (status = 'completed' and gym_workout ? 'training'
    and jsonb_typeof(strength_result) = 'object' and octet_length(strength_result::text) <= 200));

-- Extend the same locked mutation and receipt path used by legacy Gym Mode.
do $migration$
declare
  definition text := pg_get_functiondef('public.forth_apply_gym_exercise_completion(uuid,uuid,uuid,integer,uuid,timestamptz,text,text,timestamptz,text,text,jsonb,jsonb,jsonb)'::regprocedure);
  results text;
  sources text[] := array[
    '  finish_result text;',
    '  if p_actual_set is not null and p_status = ''completed'' and (',
    '  elsif saved.id is null and freestyle then',
    '  if saved.id is null and p_gym_workout->>''mode'' = ''scheduled'' then',
    'p_gym_workout - ''mode'' - ''schedule'' - ''day'' - ''gym'' <>',
    'p_gym_workout->''day'' is distinct from jsonb_build_object(''id'', p_session_id, ''name'', p_title, ''exercises'', ''[]''::jsonb)',
    'if coalesce(jsonb_array_length(saved.gym_sets), 0) = 0',
    'if freestyle or template_start or alternative or p_gym_workout->>''mode'' = ''scheduled'' then',
    'where not (coalesce(saved.gym_completed, ''[]''::jsonb) ? (exercise.value->>''id''))',
    'gym_sets = case when p_actual_set is null then current_session.gym_sets',
    'gym_completed = case when p_exercise_completion is null then current_session.gym_completed',
    'gym_finish = coalesce(excluded.gym_finish, current_session.gym_finish),'
  ];
  replacements text[] := array[
    $sql$  finish_result text;
  final_strength jsonb := p_actual_set->'strengthResult';
  undo_slot jsonb := p_actual_set->'undoSet';
  removed_index integer;
  training jsonb := p_gym_workout->'training';$sql$,
    $sql$  if final_strength is not null then
    if p_actual_set - 'strengthResult' <> '{}'::jsonb or training is null or saved.status is distinct from 'active'
      or p_status <> 'completed' or saved.title is distinct from btrim(p_title)
      or jsonb_typeof(final_strength) is distinct from 'object' or final_strength - 'durationMs' - 'difficulty' <> '{}'::jsonb
      or jsonb_typeof(final_strength->'durationMs') is distinct from 'number'
      or (final_strength->>'durationMs') !~ '^[0-9]{1,10}$'
      or (final_strength->>'durationMs')::numeric > least(2592000000, extract(epoch from (p_finished_at - p_started_at)) * 1000)
      or (final_strength ? 'difficulty' and (jsonb_typeof(final_strength->'difficulty') <> 'number'
        or (final_strength->>'difficulty') !~ '^[1-5]$')) then
      return jsonb_build_object('status', 'invalid');
    end if;
    p_actual_set := null;
  end if;
  if training is not null and saved.status = 'active' and p_status = 'completed' and final_strength is null then
    return jsonb_build_object('status', 'invalid');
  end if;
  if undo_slot is not null then
    if p_actual_set - 'undoSet' <> '{}'::jsonb or training is null or saved.status is distinct from 'active'
      or p_status <> 'active' or jsonb_typeof(undo_slot) is distinct from 'object'
      or undo_slot - 'exerciseId' - 'groupId' - 'number' <> '{}'::jsonb
      or exists (select 1 from jsonb_array_elements(saved.gym_sets) entry where entry->'supersetWith' = undo_slot) then
      return jsonb_build_object('status', 'invalid');
    end if;
    select (entry.position - 1)::integer into removed_index
      from jsonb_array_elements(saved.gym_sets) with ordinality entry(value, position)
      where entry.value @> undo_slot;
    if not found or not (undo_slot ?& array['exerciseId','groupId','number']) then
      return jsonb_build_object('status', 'invalid');
    end if;
    p_actual_set := null;
  end if;
  if p_actual_set is not null and p_status = 'completed' and ($sql$,
    $sql$  elsif saved.id is null and p_gym_workout->>'mode' = 'custom' then
    if p_status <> 'active' or training is null or p_gym_workout - 'mode' - 'training' - 'day' - 'gym' <> '{}'::jsonb
      or p_gym_workout#>>'{day,id}' is distinct from p_session_id::text
      or p_gym_workout#>>'{day,name}' is distinct from btrim(p_title)
      or jsonb_typeof(p_gym_workout#>'{day,exercises}') is distinct from 'array' then
      return jsonb_build_object('status', 'invalid');
    end if;
  elsif saved.id is null and freestyle then$sql$,
    $sql$  if saved.id is null and training is not null then
    if jsonb_typeof(training) is distinct from 'object' or training - 'mode' - 'muscles' - 'sharedGroup' <> '{}'::jsonb
      or coalesce(training->>'mode', '') not in ('Free','Manual','Guided','AI Assisted')
      or jsonb_typeof(training->'muscles') is distinct from 'array'
      or jsonb_typeof(p_gym_workout->'gym') is distinct from 'object' then return jsonb_build_object('status','invalid'); end if;
    if training ? 'sharedGroup' then
      perform 1 from public.together_gym_profile_shares share
      join public.together_memberships member on member.group_id = share.group_id
      where share.id::text = p_gym_workout#>>'{gym,id}' and share.group_id::text = training->>'sharedGroup'
        and member.user_id = p_user_id and member.left_at is null
        and share.profile->>'name' = p_gym_workout#>>'{gym,name}' for share of share, member;
      if not found then return jsonb_build_object('status','invalid'); end if;
    end if;
  end if;
  if saved.id is null and p_gym_workout->>'mode' = 'scheduled' then$sql$,
    $sql$p_gym_workout - 'mode' - 'schedule' - 'day' - 'gym' - 'training' <>$sql$,
    $sql$(training is null and p_gym_workout->'day' is distinct from jsonb_build_object('id', p_session_id, 'name', p_title, 'exercises', '[]'::jsonb)
        or training is not null and (p_gym_workout#>>'{schedule,sport}' <> 'Strength training'
          or p_gym_workout#>>'{day,id}' is distinct from p_session_id::text or p_gym_workout#>>'{day,name}' is distinct from p_title
          or jsonb_typeof(p_gym_workout#>'{day,exercises}') is distinct from 'array'))$sql$,
    $sql$if coalesce(jsonb_array_length(saved.gym_sets), 0) = 0 and final_strength is null$sql$,
    $sql$if freestyle or template_start or alternative or p_gym_workout->>'mode' in ('scheduled','custom') then$sql$,
    $sql$where (training is null and not (coalesce(saved.gym_completed, '[]'::jsonb) ? (exercise.value->>'id')))
        or (training is not null and exists (
          select 1 from jsonb_array_elements(exercise.value->'sets') as required(value)
          cross join lateral generate_series(1,(required.value->>'count')::integer) as number
          where not exists (select 1 from jsonb_array_elements(saved.gym_sets) actual
            where actual->'exerciseId' = exercise.value->'id' and actual->'groupId' = required.value->'id'
              and (actual->>'number')::integer = number and actual->'replacement' is null)))$sql$,
    $sql$gym_sets = case when removed_index is not null then current_session.gym_sets - removed_index
          when p_actual_set is null then current_session.gym_sets$sql$,
    $sql$gym_completed = case when undo_slot is not null then coalesce(current_session.gym_completed, '[]'::jsonb) - (undo_slot->>'exerciseId')
          when p_exercise_completion is null then current_session.gym_completed$sql$,
    $sql$gym_finish = coalesce(excluded.gym_finish, current_session.gym_finish),
        strength_result = coalesce(final_strength, current_session.strength_result),$sql$
  ];
begin
  for idx in 1..array_length(sources, 1) loop
    results := replace(definition, sources[idx], replacements[idx]);
    if results = definition then raise exception 'Unexpected strength mutation definition at %', idx; end if;
    definition := results;
  end loop;
  execute definition;
end;
$migration$;
