-- Route gym settings and templates through the existing owner-scoped strength feed.
do $migration$
declare
  definition text := pg_get_functiondef('public.forth_apply_sync(jsonb)'::regprocedure);
  prior constant text := $guard$and op_key <> 'forth.gym-settings'
      and op_key !~ '^forth\.(custom-exercise|gym-profile)\.[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$' then$guard$;
  extended constant text := $guard$and op_key not in ('forth.gym-settings', 'forth.gym-mode-settings')
      and op_key !~ '^forth\.(custom-exercise|gym-profile|gym-template)\.[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$' then$guard$;
begin
  if strpos(definition, prior) = 0 then
    if strpos(definition, extended) > 0 then return; end if;
    raise exception 'Unexpected FORTH strength data write policy';
  end if;
  execute replace(definition, prior, extended);
end;
$migration$;

create or replace function forth_sync.is_strength_key(p_key text)
returns boolean language sql immutable strict security invoker set search_path = '' as $$
  select p_key in ('forth.gym-settings', 'forth.gym-mode-settings')
    or p_key ~ '^forth\.(custom-exercise|gym-profile|gym-template)\.[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$';
$$;

-- Preserve completed set corrections, multipart records, superset links and recommendation snapshots.
create or replace function public.forth_apply_gym_exercise_completion(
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
  active_rotation public.strength_rotation%rowtype;
  working_exercises text[];
  following_day uuid;
  finish_result text;
  freestyle boolean := coalesce(p_gym_workout->>'mode' = 'freestyle', false);
  template_start boolean := coalesce(p_gym_workout->>'mode' = 'template', false);
  alternative boolean := coalesce(p_gym_workout->>'mode' = 'alternative', false);
  correcting boolean := coalesce(p_actual_set->'correction' = 'true'::jsonb, false);
  adjustment jsonb := p_actual_set->'adjustment';
  replacement jsonb;
  slot jsonb;
  adjustment_exercise text;
  adjustment_kind text;
  next_adjustments jsonb;
  skipped jsonb;
  planned_order jsonb;
  requested_order jsonb;
  effective_exercises jsonb;
  added_exercise jsonb;
  original_set jsonb;
  set_index integer;
  set_slot jsonb;
  paired_slot jsonb;
begin
  if p_user_id is null or p_operation_id is null or p_device_id is null or p_session_id is null
    or p_base_revision is null or p_base_revision < 0 or p_started_at is null or not isfinite(p_started_at)
    or p_status is null or p_status not in ('active', 'completed', 'abandoned')
    or (p_status = 'active') <> (p_finished_at is null)
    or (p_finished_at is not null and (not isfinite(p_finished_at) or p_finished_at < p_started_at))
    or p_title is null or length(btrim(p_title)) not between 1 and 100
    or (p_gym_workout is not null and (jsonb_typeof(p_gym_workout) <> 'object' or octet_length(p_gym_workout::text) > 320000))
    or (p_actual_set is not null and (jsonb_typeof(p_actual_set) <> 'object' or p_gym_workout is null
      or p_base_revision = 0 or p_status = 'abandoned' or octet_length(p_actual_set::text) > 6000))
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
  if p_actual_set is not null and p_status = 'completed' and (
    saved.status is distinct from 'completed' or p_finished_at is distinct from saved.finished_at
    or p_actual_set ? 'adjustment' or saved.title is distinct from btrim(p_title) or saved.notes is distinct from p_notes
  ) then return jsonb_build_object('status', 'review', 'reason', 'immutable', 'session', to_jsonb(saved)); end if;
  if saved.id is not null and (saved.started_at <> p_started_at or saved.time_zone <> p_time_zone
    or saved.gym_workout is distinct from p_gym_workout
    or (saved.status <> 'active' and p_status <> saved.status)) then
    return jsonb_build_object('status', 'review', 'reason', 'immutable', 'session', to_jsonb(saved));
  end if;
  if saved.id is null and freestyle then
    if p_status <> 'active' or p_gym_workout - 'mode' - 'day' - 'gym' - 'checkIn' <> '{}'::jsonb
      or p_gym_workout->'day' is distinct from jsonb_build_object(
        'id', p_session_id, 'name', 'Freestyle workout', 'exercises', '[]'::jsonb)
      or jsonb_typeof(p_gym_workout->'gym') is null
      or jsonb_typeof(p_gym_workout->'gym') not in ('null','object') then
      return jsonb_build_object('status', 'invalid');
    end if;
  elsif saved.id is null and template_start then
    if p_status <> 'active' or p_gym_workout - 'mode' - 'templateId' - 'templateRevision' - 'templateName' - 'day' - 'gym' - 'checkIn' <> '{}'::jsonb
      or jsonb_typeof(p_gym_workout->'templateId') is distinct from 'string'
      or jsonb_typeof(p_gym_workout->'templateRevision') is distinct from 'string'
      or jsonb_typeof(p_gym_workout->'templateName') is distinct from 'string'
      or jsonb_typeof(p_gym_workout#>'{day,exercises}') is distinct from 'array' then
      return jsonb_build_object('status', 'invalid');
    end if;
  elsif saved.id is null and alternative and p_gym_workout ? 'rotationRevision' then
    return jsonb_build_object('status', 'invalid');
  elsif saved.id is null and p_gym_workout is not null and not exists (
    select 1 from public.strength_program_versions p
    cross join lateral jsonb_array_elements(p.draft->'days') as day(value)
    where p.user_id = p_user_id and p.program_id = (p_gym_workout->>'programId')::uuid
      and p.revision = (p_gym_workout->>'programRevision')::integer
      and p.draft->>'name' = p_gym_workout->>'programName' and day.value = p_gym_workout->'day'
  ) then
    return jsonb_build_object('status', 'invalid');
  end if;
  next_adjustments := coalesce(saved.gym_adjustments, '{"skipped":[],"swaps":{}}'::jsonb);
  effective_exercises := coalesce(saved.gym_workout#>'{day,exercises}', '[]'::jsonb)
    || coalesce(next_adjustments->'added', '[]'::jsonb);
  if p_exercise_completion is not null and not exists (
    select 1 from jsonb_array_elements(effective_exercises) as exercise(value)
    where exercise.value->>'id' = p_exercise_completion->>'exerciseId'
      and not (coalesce(next_adjustments->'skippedExercises', '[]'::jsonb) ? (p_exercise_completion->>'exerciseId'))
  ) then return jsonb_build_object('status', 'invalid'); end if;
  if adjustment is not null then
    adjustment_kind := adjustment->>'kind';
    if jsonb_typeof(adjustment) is distinct from 'object' or p_actual_set - 'adjustment' <> '{}'::jsonb
      or adjustment_kind is null or adjustment_kind not in ('skip', 'restore', 'swap', 'reorder', 'add', 'skip-exercise', 'restore-exercise') then
      return jsonb_build_object('status', 'invalid');
    end if;
    if adjustment_kind = 'add' then
      added_exercise := adjustment->'exercise';
      if jsonb_typeof(added_exercise) is distinct from 'object'
        or added_exercise - 'id' - 'exerciseId' - 'name' - 'equipment' - 'measurement' <> '{}'::jsonb
        or jsonb_typeof(added_exercise->'id') is distinct from 'string'
        or (added_exercise->>'id') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        or jsonb_typeof(added_exercise->'exerciseId') is distinct from 'string'
        or jsonb_typeof(added_exercise->'name') is distinct from 'string'
        or jsonb_typeof(added_exercise->'equipment') is distinct from 'string'
        or jsonb_typeof(added_exercise->'measurement') is distinct from 'string'
        or length(btrim(added_exercise->>'exerciseId')) not between 1 and 200
        or length(btrim(added_exercise->>'name')) not between 1 and 160
        or length(btrim(added_exercise->>'equipment')) not between 1 and 80
        or added_exercise->>'measurement' not in ('Reps', 'Weight + reps', 'Assistance + reps', 'Duration', 'Distance')
        or coalesce(jsonb_array_length(next_adjustments->'added'), 0) >= 24
        or exists (
          select 1 from jsonb_array_elements(effective_exercises) as exercise(value)
          where lower(exercise.value->>'id') = added_exercise->>'id'
        ) then return jsonb_build_object('status', 'invalid'); end if;
      select jsonb_agg(exercise.value->'id' order by exercise.position) into planned_order
        from jsonb_array_elements(effective_exercises) with ordinality as exercise(value, position);
      next_adjustments := jsonb_set(next_adjustments, '{added}',
        coalesce(next_adjustments->'added', '[]'::jsonb) || jsonb_build_array(added_exercise));
      next_adjustments := jsonb_set(next_adjustments, '{order}',
        jsonb_build_array(added_exercise->'id') || coalesce(next_adjustments->'order', planned_order, '[]'::jsonb));
    elsif adjustment_kind in ('skip-exercise', 'restore-exercise') then
      adjustment_exercise := adjustment->>'exerciseId';
      if not exists (
        select 1 from jsonb_array_elements(effective_exercises) as exercise(value)
        where exercise.value->>'id' = adjustment_exercise
      ) then return jsonb_build_object('status', 'invalid'); end if;
      if coalesce(saved.gym_completed, '[]'::jsonb) ? adjustment_exercise then
        return jsonb_build_object('status', 'review', 'reason', 'immutable', 'session', to_jsonb(saved));
      end if;
      skipped := coalesce(next_adjustments->'skippedExercises', '[]'::jsonb) - adjustment_exercise;
      if adjustment_kind = 'skip-exercise' then skipped := skipped || jsonb_build_array(adjustment_exercise); end if;
      next_adjustments := case when skipped = '[]'::jsonb then next_adjustments - 'skippedExercises'
        else jsonb_set(next_adjustments, '{skippedExercises}', skipped) end;
    elsif adjustment_kind = 'reorder' then
      requested_order := adjustment->'order';
      if jsonb_typeof(requested_order) is distinct from 'array' then return jsonb_build_object('status', 'invalid'); end if;
      select jsonb_agg(exercise.value->'id' order by exercise.position) into planned_order
        from jsonb_array_elements(effective_exercises) with ordinality as exercise(value, position);
      if planned_order is null or jsonb_array_length(requested_order) <> jsonb_array_length(planned_order)
        or not (requested_order @> planned_order) then return jsonb_build_object('status', 'invalid'); end if;
      if requested_order = planned_order then
        next_adjustments := next_adjustments - 'order';
      else
        next_adjustments := jsonb_set(next_adjustments, '{order}', requested_order);
      end if;
    else
      slot := adjustment->'slot';
      replacement := adjustment->'replacement';
      adjustment_exercise := case when adjustment_kind = 'swap' then adjustment->>'exerciseId' else slot->>'exerciseId' end;
      if not exists (
          select 1 from jsonb_array_elements(effective_exercises) as exercise(value)
          where exercise.value->>'id' = adjustment_exercise
        ) then return jsonb_build_object('status', 'invalid'); end if;

      if (coalesce(saved.gym_completed, '[]'::jsonb) ? adjustment_exercise)
        or (coalesce(next_adjustments->'skippedExercises', '[]'::jsonb) ? adjustment_exercise) then
        return jsonb_build_object('status', 'review', 'reason', 'immutable', 'session', to_jsonb(saved));
      end if;
      if adjustment_kind = 'swap' then
        if replacement is null or (replacement <> 'null'::jsonb and (
          jsonb_typeof(replacement) is distinct from 'object'
          or replacement - 'exerciseId' - 'name' - 'equipment' - 'measurement' <> '{}'::jsonb
          or jsonb_typeof(replacement->'exerciseId') is distinct from 'string'
          or jsonb_typeof(replacement->'name') is distinct from 'string'
          or jsonb_typeof(replacement->'equipment') is distinct from 'string'
          or jsonb_typeof(replacement->'measurement') is distinct from 'string'
          or length(btrim(replacement->>'exerciseId')) not between 1 and 200
          or length(btrim(replacement->>'name')) not between 1 and 160
          or length(btrim(replacement->>'equipment')) not between 1 and 80
          or replacement->>'measurement' not in ('Reps', 'Weight + reps', 'Assistance + reps', 'Duration', 'Distance')
          or exists (
            select 1 from jsonb_array_elements(effective_exercises) as exercise(value)
            where exercise.value->>'id' = adjustment_exercise and exercise.value->'exerciseId' = replacement->'exerciseId'
          )
        )) then return jsonb_build_object('status', 'invalid'); end if;
        if replacement = 'null'::jsonb then
          next_adjustments := next_adjustments #- array['swaps', adjustment_exercise];
        else
          next_adjustments := jsonb_set(next_adjustments, array['swaps', adjustment_exercise], replacement);
        end if;
      else
        if jsonb_typeof(slot) is distinct from 'object' or slot - 'exerciseId' - 'groupId' - 'number' <> '{}'::jsonb
          or jsonb_typeof(slot->'number') is distinct from 'number' or (slot->>'number') !~ '^([1-9]|[12][0-9]|30)$'
          or not exists (
            select 1 from jsonb_array_elements(saved.gym_workout#>'{day,exercises}') as exercise(value)
            cross join lateral jsonb_array_elements(exercise.value->'sets') as prescription(value)
            where exercise.value->'id' = slot->'exerciseId' and prescription.value->'id' = slot->'groupId'
              and (slot->'number')::numeric <= (prescription.value->'count')::numeric
          ) then return jsonb_build_object('status', 'invalid'); end if;
        if coalesce(saved.gym_sets, '[]'::jsonb) @> jsonb_build_array(slot) then
          return jsonb_build_object('status', 'review', 'reason', 'immutable', 'session', to_jsonb(saved));
        end if;
        select coalesce(jsonb_agg(entry.value order by entry.position), '[]'::jsonb) into skipped
          from jsonb_array_elements(next_adjustments->'skipped') with ordinality as entry(value, position)
          where entry.value <> slot;
        if adjustment_kind = 'skip' then skipped := skipped || jsonb_build_array(slot); end if;
        next_adjustments := jsonb_set(next_adjustments, '{skipped}', skipped);
      end if;
    end if;
    p_actual_set := null;
  end if;
  if p_actual_set is not null and not exists (
    select 1 from jsonb_array_elements(effective_exercises) as exercise(value)
    where exercise.value->'id' = p_actual_set->'exerciseId'
      and (exercise.value ? 'sets' or (
        p_actual_set->'groupId' = exercise.value->'id' and p_actual_set->'extra' = 'true'::jsonb
        and jsonb_typeof(p_actual_set->'number') = 'number'
        and (p_actual_set->>'number') ~ '^([1-9]|[12][0-9]|30)$'
      ))
  ) then return jsonb_build_object('status', 'invalid'); end if;
  if p_actual_set is not null and not correcting and (
    p_actual_set->'replacement' is distinct from (next_adjustments#>array['swaps', p_actual_set->>'exerciseId'])
    or next_adjustments->'skipped' @> jsonb_build_array(jsonb_build_object(
      'exerciseId', p_actual_set->'exerciseId', 'groupId', p_actual_set->'groupId', 'number', p_actual_set->'number'
    ))
  ) then return jsonb_build_object('status', 'review', 'reason', 'immutable', 'session', to_jsonb(saved)); end if;
  if p_actual_set is not null and p_status = 'active' and not correcting and (
    coalesce(saved.gym_completed, '[]'::jsonb) ? (p_actual_set->>'exerciseId')
    or coalesce(next_adjustments->'skippedExercises', '[]'::jsonb) ? (p_actual_set->>'exerciseId')
  ) then
    return jsonb_build_object('status', 'review', 'reason', 'immutable', 'session', to_jsonb(saved));
  end if;
  if p_actual_set is not null then
    set_slot := jsonb_build_object('exerciseId', p_actual_set->'exerciseId', 'groupId', p_actual_set->'groupId', 'number', p_actual_set->'number');
    paired_slot := p_actual_set->'supersetWith';
    if paired_slot is not null and (
      paired_slot->'exerciseId' = set_slot->'exerciseId'
      or not exists (
        select 1 from jsonb_array_elements(saved.gym_sets) as partner(value)
        where partner.value @> paired_slot and partner.value->'supersetWith' is null
      )
      or exists (
        select 1 from jsonb_array_elements(saved.gym_sets) as existing(value)
        where not (existing.value @> set_slot) and existing.value->'supersetWith' = paired_slot
      )
      or exists (
        select 1 from jsonb_array_elements(saved.gym_sets) as existing(value)
        where existing.value->'supersetWith' = set_slot
      )
    ) then
      return jsonb_build_object('status', 'review', 'reason', 'immutable', 'session', to_jsonb(saved));
    end if;
  end if;
  if correcting then
    select entry.value, (entry.position - 1)::integer into original_set, set_index
      from jsonb_array_elements(saved.gym_sets) with ordinality as entry(value, position)
      where entry.value->>'exerciseId' = p_actual_set->>'exerciseId'
        and entry.value->>'groupId' = p_actual_set->>'groupId'
        and entry.value->'number' = p_actual_set->'number';
    if not found or original_set->'recordedAt' is distinct from p_actual_set->'recordedAt'
      or original_set->'extra' is distinct from p_actual_set->'extra'
      or original_set->'replacement' is distinct from p_actual_set->'replacement'
      or original_set->'recommendation' is distinct from p_actual_set->'recommendation' then
      return jsonb_build_object('status', 'review', 'reason', 'immutable', 'session', to_jsonb(saved));
    end if;
  elsif p_actual_set is not null and coalesce(saved.gym_sets, '[]'::jsonb) @> jsonb_build_array(jsonb_build_object(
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

  if p_gym_workout is not null and p_status = 'completed' and saved.id is null then
    return jsonb_build_object('status', 'invalid');
  end if;
  if p_gym_workout is not null and p_status = 'completed' and saved.status = 'active' then
    if coalesce(jsonb_array_length(saved.gym_sets), 0) = 0 then return jsonb_build_object('status', 'invalid'); end if;
    select array_agg(distinct exercise.value->>'id') into working_exercises
      from jsonb_array_elements(p_gym_workout#>'{day,exercises}') as exercise(value)
      cross join lateral jsonb_array_elements(exercise.value->'sets') as prescription(value)
      join lateral jsonb_array_elements(saved.gym_sets) as actual(value)
        on actual.value->>'exerciseId' = exercise.value->>'id'
        and actual.value->>'groupId' = prescription.value->>'id'
      where prescription.value->>'type' <> 'Warm-up' and actual.value->'replacement' is null
        and coalesce(actual.value->>'type', prescription.value->>'type') <> 'Warm-up';
    if freestyle or template_start or alternative then
      finish_result := 'unlinked';
    elsif working_exercises is null or exists (
      select from jsonb_array_elements(p_gym_workout#>'{day,exercises}') as exercise(value)
      where not (coalesce(saved.gym_completed, '[]'::jsonb) ? (exercise.value->>'id'))
        or (exercise.value->>'priority' = 'Primary' and not (exercise.value->>'id' = any(working_exercises)))
    ) then
      finish_result := 'partial';
    elsif p_gym_workout->>'rotationRevision' is null then
      finish_result := 'unlinked';
    else
      -- Lock the same per-owner rotation as program adoption. The generation prevents a stale finish
      -- from advancing even when the rotation later returns to the identical program and day.
      perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text, 2026122713));
      select * into active_rotation from public.strength_rotation where user_id = p_user_id;
      if active_rotation.program_id = (p_gym_workout->>'programId')::uuid
        and active_rotation.program_revision::text = p_gym_workout->>'programRevision'
        and active_rotation.next_day_id = (p_gym_workout#>>'{day,id}')::uuid
        and active_rotation.selection_revision::text = p_gym_workout->>'rotationRevision'
        and active_rotation.selection_revision < 2147483647 then
        with days as (
          select (entry.value->>'id')::uuid as id, entry.position
          from public.strength_program_versions p
          cross join lateral jsonb_array_elements(p.draft->'days') with ordinality as entry(value, position)
          where p.user_id = p_user_id and p.program_id = active_rotation.program_id and p.revision = active_rotation.program_revision
        )
        select id into following_day from days
          order by case when position > (select position from days where id = active_rotation.next_day_id) then 0 else 1 end,
            position limit 1;
        if following_day is not null then
          update public.strength_rotation set next_day_id = following_day, selection_revision = selection_revision + 1
            where user_id = p_user_id;
          finish_result := 'advanced';
        end if;
      end if;
      finish_result := coalesce(finish_result, 'rotation_changed');
    end if;
  end if;

  insert into public.workout_sessions as current_session(
    user_id, id, revision, status, started_at, finished_at, local_date, time_zone, title, notes, gym_workout, gym_finish
  ) values (
    p_user_id, p_session_id, 1, p_status, p_started_at, p_finished_at,
    (p_started_at at time zone p_time_zone)::date, p_time_zone, btrim(p_title), p_notes, p_gym_workout, finish_result
  )
  on conflict (user_id, id) do update
    set revision = current_session.revision + 1, status = excluded.status, finished_at = excluded.finished_at,
        title = excluded.title, notes = excluded.notes,
        gym_sets = case when p_actual_set is null then current_session.gym_sets
          when correcting then jsonb_set(current_session.gym_sets, array[set_index::text], p_actual_set - 'correction', false)
          else coalesce(current_session.gym_sets, '[]'::jsonb) || jsonb_build_array(p_actual_set) end,
        gym_completed = case when p_exercise_completion is null then current_session.gym_completed
          when (p_exercise_completion->>'completed')::boolean then
            (coalesce(current_session.gym_completed, '[]'::jsonb) - (p_exercise_completion->>'exerciseId'))
              || jsonb_build_array(p_exercise_completion->>'exerciseId')
          else coalesce(current_session.gym_completed, '[]'::jsonb) - (p_exercise_completion->>'exerciseId') end,
        gym_adjustments = case when adjustment is null then current_session.gym_adjustments
          else nullif(next_adjustments, '{"skipped":[],"swaps":{}}'::jsonb) end,
        gym_finish = coalesce(excluded.gym_finish, current_session.gym_finish),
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
