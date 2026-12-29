-- Link execution to an immutable, owner-scoped prescription version. A logical
-- plan ID survives moves, skips and revisions of other rows in the same block.
do $migration$
declare
  definition text := pg_get_functiondef('public.forth_apply_gym_exercise_completion(uuid,uuid,uuid,integer,uuid,timestamptz,text,text,timestamptz,text,text,jsonb,jsonb,jsonb)'::regprocedure);
  allowed constant text := $$- 'entryId' - 'date' - 'sport' - 'planRevision' <> '{}'::jsonb$$;
  old_identity constant text := $$and gym_workout#>>'{schedule,planRevision}' is not distinct from p_gym_workout#>>'{schedule,planRevision}'$$;
  completion_lookup constant text := $$    select * into active_session from public.workout_sessions
      where user_id = p_user_id and status = 'completed' and gym_workout->'schedule'->>'entryId'$$;
begin
  if strpos(definition, allowed) = 0 or strpos(definition, old_identity) = 0 or strpos(definition, completion_lookup) = 0 then
    raise exception 'Unexpected scheduled session mutation definition';
  end if;
  definition := replace(definition, allowed, $$- 'entryId' - 'date' - 'sport' - 'planRevision' - 'minimumDurationS' <> '{}'::jsonb$$);
  definition := replace(definition, old_identity, '');
  definition := replace(definition, completion_lookup, $guard$
    if p_gym_workout->'schedule' ? 'minimumDurationS' and (
      jsonb_typeof(p_gym_workout#>'{schedule,minimumDurationS}') is distinct from 'number'
      or (p_gym_workout#>>'{schedule,minimumDurationS}') !~ '^[0-9]{1,5}$'
      or (p_gym_workout#>>'{schedule,minimumDurationS}')::numeric not between 1 and 86400
      or p_gym_workout#>>'{schedule,sport}' = 'Strength training'
    ) then return jsonb_build_object('status', 'invalid'); end if;

    if (p_gym_workout#>>'{schedule,entryId}') like 'cloud-plan/%' and not exists (
      select 1 from public.plan_session_versions plan
      join public.plan_revisions version on version.id = plan.revision_id and version.user_id = plan.user_id
      where plan.user_id = p_user_id and version.status in ('published','superseded')
        and plan.revision_id::text = p_gym_workout#>>'{schedule,planRevision}'
        and 'cloud-plan/' || plan.logical_session_id::text = p_gym_workout#>>'{schedule,entryId}'
        and plan.local_date::text = p_gym_workout#>>'{schedule,date}' and plan.status = 'scheduled'
        and (case plan.sport::text when 'STRENGTH' then 'Strength training' when 'RUN_OUTDOOR' then 'Run'
          when 'WALK' then 'Walk' when 'HIKE' then 'Hike' when 'BIKE_INDOOR' then 'Indoor cycling'
          when 'POOL_SWIM' then 'Indoor swimming' when 'MOBILITY' then 'Mobility' end) = p_gym_workout#>>'{schedule,sport}'
        and (not (p_gym_workout->'schedule' ? 'minimumDurationS')
          or plan.workout#>'{durationRangeS,0}' = p_gym_workout#>'{schedule,minimumDurationS}')
    ) then return jsonb_build_object('status', 'invalid'); end if;

    select * into active_session from public.workout_sessions
      where user_id = p_user_id and status = 'completed' and gym_workout->'schedule'->>'entryId'$guard$);
  execute definition;
end;
$migration$;

create index if not exists workout_sessions_completed_plan_idx on public.workout_sessions
  (user_id, ((gym_workout->'schedule')->>'entryId'))
  where status = 'completed' and gym_workout->>'mode' = 'scheduled';

do $migration$
declare
  definition text := pg_get_functiondef('public.forth_change_plan_session(uuid,uuid,uuid,uuid,date,boolean,text)'::regprocedure);
  lock_call constant text := $$  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 204379));$$;
  matched_guard constant text := $$    or exists (select 1 from public.activity_matches where user_id = p_user_id and logical_session_id = p_session_id and is_current)$$;
begin
  if strpos(definition, lock_call) = 0 or strpos(definition, matched_guard) = 0 then
    raise exception 'Unexpected plan mutation definition';
  end if;
  definition := replace(definition, lock_call, $lock$
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 2026122602));
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 204379));$lock$);
  execute replace(definition, matched_guard, matched_guard || $guard$
    or exists (select 1 from public.workout_sessions
      where user_id = p_user_id and status in ('active','completed')
        and gym_workout#>>'{schedule,entryId}' = 'cloud-plan/' || p_session_id::text)$guard$);
end;
$migration$;
