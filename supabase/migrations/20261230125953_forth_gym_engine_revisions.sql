-- Existing workouts remain the source of actuals and the authoritative start transaction.
create schema if not exists forth_internal;
revoke all on schema forth_internal from public, anon, authenticated;

create table public.forth_gym_engine_revisions (
  user_id uuid not null references auth.users(id) on delete cascade,
  workout_id uuid not null,
  workout_revision integer not null check (workout_revision >= 1),
  engine_version text not null,
  config_version text not null,
  catalog_version text not null,
  snapshot_fingerprint text not null check (length(snapshot_fingerprint)=64),
  snapshot jsonb not null check (jsonb_typeof(snapshot)='object' and octet_length(snapshot::text)<=256000),
  recorded_at timestamptz not null default transaction_timestamp(),
  primary key (user_id,workout_id,workout_revision)
);

alter table public.forth_gym_engine_revisions enable row level security;
revoke all on public.forth_gym_engine_revisions from public, anon, authenticated;
grant select on public.forth_gym_engine_revisions to authenticated;
create policy forth_gym_engine_revision_owner on public.forth_gym_engine_revisions
  for select to authenticated using ((select auth.uid())=user_id);

create function forth_internal.record_gym_engine_revision()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  stamp jsonb := new.gym_workout#>'{training,engine}';
  snap jsonb;
begin
  if stamp is null or new.status<>'active' then return new; end if;
  if tg_op='UPDATE' and old.gym_workout is not distinct from new.gym_workout then return new; end if;
  if jsonb_typeof(stamp) is distinct from 'object' or stamp->>'version' is distinct from 'gym-1.0.0'
    or stamp->>'schemaVersion' is distinct from '1'
    or coalesce(stamp->>'configVersion','') !~ '^gym-policy-1(-compact)?$'
    or length(coalesce(stamp->>'catalogVersion','')) not between 1 and 100
    or jsonb_typeof(stamp->'seed') is distinct from 'number'
    or coalesce(stamp->>'seed','') !~ '^-?[0-9]{1,16}$'
    or jsonb_typeof(stamp->'selfManagedAbs') is distinct from 'boolean'
    or coalesce(stamp->>'cutoff','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$'
    or new.gym_workout#>>'{training,mode}' not in ('Guided','AI Assisted')
    or (stamp->>'cutoff')::timestamptz > new.started_at
    or stamp - array['version','schemaVersion','configVersion','catalogVersion','seed','cutoff','selfManagedAbs'] <> '{}'::jsonb
    then raise exception 'invalid gym engine metadata' using errcode='22023';
  end if;
  snap := jsonb_build_object('plan',new.gym_workout->'day','training',new.gym_workout->'training',
    'gym',new.gym_workout->'gym','schedule',new.gym_workout->'schedule','date',new.local_date);
  insert into public.forth_gym_engine_revisions(user_id,workout_id,workout_revision,engine_version,config_version,
    catalog_version,snapshot_fingerprint,snapshot)
  values(new.user_id,new.id,new.revision,stamp->>'version',stamp->>'configVersion',
    stamp->>'catalogVersion',encode(sha256(convert_to(snap::text,'UTF8')),'hex'),snap)
  on conflict (user_id,workout_id,workout_revision) do nothing;
  return new;
end;
$$;
revoke all on function forth_internal.record_gym_engine_revision() from public, anon, authenticated;

create trigger forth_record_gym_engine_revision
after insert or update on public.workout_sessions
for each row execute function forth_internal.record_gym_engine_revision();

-- Extend the already-audited session mutation's allowlist, without changing its lock, owner or receipt handling.
do $migration$
declare
  definition text := pg_get_functiondef('public.forth_apply_gym_exercise_completion(uuid,uuid,uuid,integer,uuid,timestamptz,text,text,timestamptz,text,text,jsonb,jsonb,jsonb)'::regprocedure);
  updated text := replace(definition, 'training - ''mode'' - ''muscles'' - ''sharedGroup'' <>',
    'training - ''mode'' - ''muscles'' - ''sharedGroup'' - ''engine'' <>');
begin
  if updated=definition then raise exception 'Expected FORTH strength mutation guard was not found'; end if;
  definition := replace(updated,
    'or replacement - ''exerciseId'' - ''name'' - ''equipment'' - ''measurement'' <> ''{}''::jsonb',
    $sql$or replacement - 'exerciseId' - 'name' - 'equipment' - 'measurement' - 'dose' <> '{}'::jsonb
          or (replacement ? 'dose' and (
            jsonb_typeof(replacement->'dose') is distinct from 'object'
            or replacement->'dose' - 'count' - 'minimum' - 'maximum' - 'loadKg' <> '{}'::jsonb
            or replacement->>'measurement' not in ('Reps','Weight + reps')
            or coalesce(replacement#>>'{dose,count}','') !~ '^[2-4]$'
            or coalesce(replacement#>>'{dose,minimum}','') !~ '^([5-9]|1[0-9]|20)$'
            or coalesce(replacement#>>'{dose,maximum}','') !~ '^([5-9]|1[0-9]|20)$'
            or (replacement#>>'{dose,minimum}')::integer > (replacement#>>'{dose,maximum}')::integer
            or (replacement->'dose' ? 'loadKg' and (replacement->>'measurement'<>'Weight + reps'
              or jsonb_typeof(replacement#>'{dose,loadKg}') is distinct from 'number'
              or (replacement#>>'{dose,loadKg}')::numeric not between 0.000001 and 2000))
          ))$sql$);
  if updated=definition then raise exception 'Expected FORTH gym swap guard was not found'; end if;
  execute definition;
end;
$migration$;
