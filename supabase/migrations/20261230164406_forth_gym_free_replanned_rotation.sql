-- A confirmed Free workout may change one unstarted, generated rotation occurrence.
-- The existing immutable program day and its logical rotation identity are preserved.
create unique index forth_gym_one_adjustment_per_free_revision
on public.forth_gym_engine_revisions (
  user_id,
  (snapshot#>>'{training,engine,adaptation,workoutId}'),
  (snapshot#>>'{training,engine,adaptation,revision}')
)
where (snapshot#>'{training,engine,adaptation}') is not null;

create function forth_internal.gym_adjusted_count(adaptation jsonb, original jsonb)
returns integer language sql immutable set search_path='' as $$
  select coalesce(
    (select (target.value->>'count')::integer
      from jsonb_array_elements(adaptation->'groups') target(value)
      where target.value->>'id'=original->>'id' limit 1),
    (original->>'count')::integer
  )
$$;
revoke all on function forth_internal.gym_adjusted_count(jsonb,jsonb) from public, anon, authenticated;

create function forth_internal.check_gym_volume_adjustment()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  stamp jsonb := new.gym_workout#>'{training,engine}';
  adaptation jsonb := stamp->'adaptation';
  entry jsonb;
  base_group jsonb;
  logged public.workout_sessions%rowtype;
  generation jsonb;
begin
  if adaptation is null then return new; end if;
  if new.status<>'active' or new.revision<>1 or new.gym_workout#>>'{training,mode}' is distinct from 'AI Assisted'
    or new.gym_workout ? 'mode' or jsonb_typeof(adaptation) is distinct from 'object'
    or adaptation - array['workoutId','revision','groups'] <> '{}'::jsonb
    or coalesce(adaptation->>'workoutId','') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    or jsonb_typeof(adaptation->'revision') is distinct from 'number'
    or coalesce(adaptation->>'revision','') !~ '^[1-9][0-9]{0,9}$'
    or jsonb_typeof(adaptation->'groups') is distinct from 'array'
    then raise exception 'invalid gym volume adjustment' using errcode='22023';
  end if;
  if jsonb_array_length(adaptation->'groups') not between 1 and 8 or
    jsonb_array_length(adaptation->'groups') <> (select count(distinct value->>'id') from jsonb_array_elements(adaptation->'groups') target(value))
    then raise exception 'invalid gym adjustment target list' using errcode='22023';
  end if;
  select sessions.* into logged from public.workout_sessions sessions
    where sessions.user_id=new.user_id and sessions.id=(adaptation->>'workoutId')::uuid
      and sessions.revision::text=adaptation->>'revision' and sessions.status='completed'
      and (sessions.gym_workout#>>'{training,mode}'='Free' or sessions.gym_workout->>'mode'='freestyle')
    for share;
  if not found or logged.finished_at>(stamp->>'cutoff')::timestamptz or not coalesce(new.local_date-logged.local_date between 0 and 6,false)
    or coalesce(jsonb_array_length(logged.gym_sets),0)=0
    then raise exception 'gym adjustment evidence is stale' using errcode='22023';
  end if;
  select version.draft->'generation' into generation
    from public.strength_rotation rotation join public.strength_program_versions version
      on version.user_id=rotation.user_id and version.program_id=rotation.program_id and version.revision=rotation.program_revision
    where rotation.user_id=new.user_id and rotation.program_id::text=new.gym_workout->>'programId'
      and rotation.program_revision::text=new.gym_workout->>'programRevision'
      and rotation.selection_revision::text=new.gym_workout->>'rotationRevision'
      and rotation.next_day_id::text=new.gym_workout#>>'{day,id}'
    for share of rotation;
  if not found or generation->>'version' is distinct from 'strength-plan-3' or generation ? 'edited'
    then raise exception 'gym rotation changed or is protected' using errcode='22023';
  end if;
  for entry in select value from jsonb_array_elements(adaptation->'groups') target(value) loop
    if jsonb_typeof(entry) is distinct from 'object' or entry - array['id','count'] <> '{}'::jsonb
      or jsonb_typeof(entry->'count') is distinct from 'number' or coalesce(entry->>'count','') !~ '^[23]$'
      or coalesce(entry->>'id','') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      then raise exception 'invalid gym adjustment set count' using errcode='22023';
    end if;
    select prescription.value into base_group from jsonb_array_elements(new.gym_workout#>'{day,exercises}') exercise(value)
      cross join lateral jsonb_array_elements(exercise.value->'sets') prescription(value)
      where prescription.value->>'id'=entry->>'id';
    if not found or base_group->>'type' is distinct from 'Working' or coalesce(base_group->>'count','') !~ '^[34]$'
      or (entry->>'count')::integer >= (base_group->>'count')::integer
      then raise exception 'gym adjustment can only reduce existing targets' using errcode='22023';
    end if;
  end loop;
  return new;
end;
$$;
revoke all on function forth_internal.check_gym_volume_adjustment() from public, anon, authenticated;
create trigger forth_check_gym_volume_adjustment after insert on public.workout_sessions
for each row execute function forth_internal.check_gym_volume_adjustment();

do $migration$
declare
  definition text := pg_get_functiondef('forth_internal.record_gym_engine_revision()'::regprocedure);
  updated text := replace(definition, '''cutoff'',''selfManagedAbs'']','''cutoff'',''selfManagedAbs'',''adaptation'']');
begin
  if updated=definition then raise exception 'Expected FORTH gym version allowlist was not found'; end if;
  execute updated;

  definition := pg_get_functiondef('public.forth_apply_gym_exercise_completion(uuid,uuid,uuid,integer,uuid,timestamptz,text,text,timestamptz,text,text,jsonb,jsonb,jsonb)'::regprocedure);
  updated := replace(definition, 'generate_series(1,(required.value->>''count'')::integer) as number',
    'generate_series(1,forth_internal.gym_adjusted_count(training#>''{engine,adaptation}'',required.value)) as number');
  if updated=definition then raise exception 'Expected FORTH rotation completion check was not found'; end if;
  execute updated;
end;
$migration$;
