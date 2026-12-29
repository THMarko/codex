alter table public.workout_sessions add column gym_completed jsonb
  check (gym_completed is null or (gym_workout is not null and jsonb_typeof(gym_completed) = 'array'
    and jsonb_array_length(gym_completed) <= 24 and octet_length(gym_completed::text) <= 1200));

create function public.forth_apply_gym_exercise_completion(
  p_user_id uuid, p_operation_id uuid, p_device_id uuid, p_base_revision integer,
  p_session_id uuid, p_started_at timestamptz, p_time_zone text, p_status text,
  p_finished_at timestamptz, p_title text, p_notes text, p_gym_workout jsonb, p_actual_set jsonb, p_exercise_completion jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
set timezone = 'UTC'
as $$
declare
  saved public.workout_sessions%rowtype;
  active_session public.workout_sessions%rowtype;
  received public.mutation_receipts%rowtype;
  stored_snapshot jsonb;
  operation_hash text;
  operation_input jsonb;
begin
  if p_user_id is null or p_operation_id is null or p_device_id is null or p_session_id is null
    or p_base_revision is null or p_base_revision < 0 or p_started_at is null or not isfinite(p_started_at)
    or p_status is null or p_status not in ('active', 'completed', 'abandoned')
    or (p_status = 'active') <> (p_finished_at is null)
    or (p_finished_at is not null and (not isfinite(p_finished_at) or p_finished_at < p_started_at))
    or p_title is null or length(btrim(p_title)) not between 1 and 100
    or (p_gym_workout is not null and (jsonb_typeof(p_gym_workout) <> 'object' or octet_length(p_gym_workout::text) > 320000))
    or (p_actual_set is not null and (jsonb_typeof(p_actual_set) <> 'object' or p_gym_workout is null
      or p_base_revision = 0 or p_status <> 'active' or octet_length(p_actual_set::text) > 1024))
    or (p_exercise_completion is not null and (p_actual_set is not null or p_gym_workout is null
      or p_base_revision = 0 or p_status <> 'active' or jsonb_typeof(p_exercise_completion) <> 'object'
      or jsonb_typeof(p_exercise_completion->'completed') is distinct from 'boolean'
      or jsonb_typeof(p_exercise_completion->'exerciseId') is distinct from 'string'))
    or p_notes is null or length(p_notes) > 2000
    or not exists (select 1 from pg_catalog.pg_timezone_names where name = p_time_zone) then
    raise exception 'INVALID_WORKOUT_SESSION' using errcode = '22023';
  end if;

  operation_input := jsonb_build_array(
    p_device_id, p_base_revision, p_session_id, p_started_at, p_time_zone, p_status, p_finished_at, btrim(p_title), p_notes
  );
  if p_gym_workout is not null then operation_input := operation_input || jsonb_build_array(p_gym_workout); end if;
  if p_actual_set is not null then operation_input := operation_input || jsonb_build_array(p_actual_set); end if;
  if p_exercise_completion is not null then operation_input := operation_input || jsonb_build_array(p_exercise_completion); end if;
  operation_hash := encode(sha256(convert_to(operation_input::text, 'UTF8')), 'hex');

  -- Serializing per owner makes a lost acknowledgement, a duplicate Done, and concurrent starts safe.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text, 2026122602));
  select * into received from public.mutation_receipts
    where user_id = p_user_id and mutation_id = p_operation_id;
  if found then
    if received.kind <> 'workout_session' or received.result->>'hash' is distinct from operation_hash then
      return jsonb_build_object('status', 'invalid');
    end if;
    select snapshot into strict stored_snapshot from public.workout_session_revisions
      where user_id = p_user_id and operation_id = p_operation_id;
    return jsonb_build_object('status', 'applied', 'session', stored_snapshot);
  end if;

  select * into saved from public.workout_sessions where user_id = p_user_id and id = p_session_id;
  if coalesce(saved.revision, 0) <> p_base_revision then
    return jsonb_build_object('status', 'review', 'reason', 'revision', 'session', to_jsonb(saved));
  end if;
  if saved.id is not null and (saved.started_at <> p_started_at or saved.time_zone <> p_time_zone
    or saved.gym_workout is distinct from p_gym_workout
    or (saved.status <> 'active' and p_status <> saved.status)) then
    return jsonb_build_object('status', 'review', 'reason', 'immutable', 'session', to_jsonb(saved));
  end if;
  if saved.id is null and p_gym_workout is not null and not exists (
    select 1 from public.strength_program_versions p
    cross join lateral jsonb_array_elements(p.draft->'days') as day(value)
    where p.user_id = p_user_id and p.program_id = (p_gym_workout->>'programId')::uuid
      and p.revision = (p_gym_workout->>'programRevision')::integer
      and p.draft->>'name' = p_gym_workout->>'programName' and day.value = p_gym_workout->'day'
  ) then
    return jsonb_build_object('status', 'invalid');
  end if;
  if p_exercise_completion is not null and not exists (
    select 1 from jsonb_array_elements(saved.gym_workout#>'{day,exercises}') as exercise(value)
    where exercise.value->>'id' = p_exercise_completion->>'exerciseId'
  ) then return jsonb_build_object('status', 'invalid'); end if;
  if p_actual_set is not null and coalesce(saved.gym_completed, '[]'::jsonb) ? (p_actual_set->>'exerciseId') then
    return jsonb_build_object('status', 'review', 'reason', 'immutable', 'session', to_jsonb(saved));
  end if;
  if p_actual_set is not null and coalesce(saved.gym_sets, '[]'::jsonb) @> jsonb_build_array(jsonb_build_object(
    'exerciseId', p_actual_set->'exerciseId', 'groupId', p_actual_set->'groupId', 'number', p_actual_set->'number'
  )) then
    return jsonb_build_object('status', 'review', 'reason', 'immutable', 'session', to_jsonb(saved));
  end if;
  if p_status = 'active' then
    select * into active_session from public.workout_sessions
      where user_id = p_user_id and status = 'active' and id <> p_session_id;
    if found then
      return jsonb_build_object('status', 'review', 'reason', 'active_session', 'session', to_jsonb(active_session));
    end if;
  end if;

  insert into public.workout_sessions as current_session(
    user_id, id, revision, status, started_at, finished_at, local_date, time_zone, title, notes, gym_workout
  ) values (
    p_user_id, p_session_id, 1, p_status, p_started_at, p_finished_at,
    (p_started_at at time zone p_time_zone)::date, p_time_zone, btrim(p_title), p_notes, p_gym_workout
  )
  on conflict (user_id, id) do update
    set revision = current_session.revision + 1, status = excluded.status, finished_at = excluded.finished_at,
        title = excluded.title, notes = excluded.notes,
        gym_sets = case when p_actual_set is null then current_session.gym_sets
          else coalesce(current_session.gym_sets, '[]'::jsonb) || jsonb_build_array(p_actual_set) end,
        gym_completed = case when p_exercise_completion is null then current_session.gym_completed
          when (p_exercise_completion->>'completed')::boolean then
            (coalesce(current_session.gym_completed, '[]'::jsonb) - (p_exercise_completion->>'exerciseId'))
              || jsonb_build_array(p_exercise_completion->>'exerciseId')
          else coalesce(current_session.gym_completed, '[]'::jsonb) - (p_exercise_completion->>'exerciseId') end,
        updated_at = clock_timestamp()
  returning * into saved;

  stored_snapshot := to_jsonb(saved);
  insert into public.workout_session_revisions(user_id, session_id, revision, operation_id, device_id, snapshot)
    values (p_user_id, p_session_id, saved.revision, p_operation_id, p_device_id, stored_snapshot);
  insert into public.mutation_receipts(user_id, mutation_id, kind, result)
    values (p_user_id, p_operation_id, 'workout_session',
      jsonb_build_object('hash', operation_hash, 'sessionId', p_session_id, 'revision', saved.revision));
  return jsonb_build_object('status', 'applied', 'session', stored_snapshot);
end;
$$;

-- Keep previously queued set operations and their receipt hashes valid.
create or replace function public.forth_apply_gym_set(
  p_user_id uuid, p_operation_id uuid, p_device_id uuid, p_base_revision integer,
  p_session_id uuid, p_started_at timestamptz, p_time_zone text, p_status text,
  p_finished_at timestamptz, p_title text, p_notes text, p_gym_workout jsonb, p_actual_set jsonb
)
returns jsonb language sql security invoker set search_path = '' as $$
  select public.forth_apply_gym_exercise_completion(p_user_id, p_operation_id, p_device_id, p_base_revision,
    p_session_id, p_started_at, p_time_zone, p_status, p_finished_at, p_title, p_notes, p_gym_workout, p_actual_set, null);
$$;

revoke all on function public.forth_apply_gym_exercise_completion(uuid, uuid, uuid, integer, uuid, timestamptz, text, text, timestamptz, text, text, jsonb, jsonb, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.forth_apply_gym_exercise_completion(uuid, uuid, uuid, integer, uuid, timestamptz, text, text, timestamptz, text, text, jsonb, jsonb, jsonb)
  to service_role;
