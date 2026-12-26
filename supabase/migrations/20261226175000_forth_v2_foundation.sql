-- Account preferences and server-validated workout session envelopes.
-- Existing dashboard entries, revision ledgers, policies, and accounts are retained.
do $$
begin
  if pg_catalog.to_regprocedure('public.rls_auto_enable()') is not null then
    execute 'revoke execute on function public.rls_auto_enable() from public, anon, authenticated';
  end if;
end;
$$;

create table public.user_preferences (
  user_id uuid primary key references auth.users (id) on delete cascade,
  time_zone text not null check (length(time_zone) between 1 and 100),
  revision integer not null check (revision > 0),
  updated_at timestamptz not null default now()
);

create table public.workout_sessions (
  user_id uuid not null references auth.users (id) on delete cascade,
  id uuid not null,
  revision integer not null check (revision > 0),
  status text not null check (status in ('active', 'completed', 'abandoned')),
  started_at timestamptz not null check (isfinite(started_at)),
  finished_at timestamptz check (isfinite(finished_at) and finished_at >= started_at),
  local_date date not null,
  time_zone text not null check (length(time_zone) between 1 and 100),
  title text not null check (length(btrim(title)) between 1 and 100),
  notes text not null check (length(notes) <= 2000),
  updated_at timestamptz not null default now(),
  primary key (user_id, id),
  check ((status = 'active') = (finished_at is null))
);

create unique index workout_sessions_one_active_per_owner
  on public.workout_sessions (user_id) where status = 'active';
create index workout_sessions_owner_recent
  on public.workout_sessions (user_id, updated_at desc, id);

create table public.workout_session_revisions (
  user_id uuid not null,
  session_id uuid not null,
  revision integer not null check (revision > 0),
  operation_id uuid not null,
  device_id uuid not null,
  snapshot jsonb not null check (jsonb_typeof(snapshot) = 'object'),
  recorded_at timestamptz not null default now(),
  primary key (user_id, session_id, revision),
  unique (user_id, operation_id),
  foreign key (user_id, session_id) references public.workout_sessions (user_id, id) on delete cascade
);

do $$
declare
  table_name text;
begin
  foreach table_name in array array['user_preferences', 'workout_sessions', 'workout_session_revisions'] loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('revoke all on table public.%I from public, anon, authenticated, service_role', table_name);
    execute format('grant select on table public.%I to authenticated, service_role', table_name);
    execute format(
      'create policy owner_read on public.%I for select to authenticated using ((select auth.uid()) = user_id)',
      table_name
    );
  end loop;
end;
$$;

grant insert, update on table public.user_preferences, public.workout_sessions to service_role;
grant insert on table public.workout_session_revisions to service_role;

create function public.forth_set_time_zone(p_user_id uuid, p_expected_revision integer, p_time_zone text)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  saved public.user_preferences%rowtype;
begin
  if p_user_id is null or p_expected_revision is null or p_expected_revision < 0
    or not exists (select 1 from pg_catalog.pg_timezone_names where name = p_time_zone) then
    raise exception 'INVALID_ACCOUNT_PREFERENCES' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text, 2026122601));
  select * into saved from public.user_preferences where user_id = p_user_id;
  if coalesce(saved.revision, 0) <> p_expected_revision then
    return jsonb_build_object('status', 'review', 'row', to_jsonb(saved));
  end if;
  if saved.time_zone is distinct from p_time_zone then
    insert into public.user_preferences as preferences(user_id, time_zone, revision)
    values (p_user_id, p_time_zone, 1)
    on conflict (user_id) do update
      set time_zone = excluded.time_zone, revision = preferences.revision + 1, updated_at = clock_timestamp()
    returning * into saved;
  end if;
  return jsonb_build_object('status', 'applied', 'row', to_jsonb(saved));
end;
$$;

create function public.forth_apply_workout_session(
  p_user_id uuid, p_operation_id uuid, p_device_id uuid, p_base_revision integer,
  p_session_id uuid, p_started_at timestamptz, p_time_zone text, p_status text,
  p_finished_at timestamptz, p_title text, p_notes text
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
begin
  if p_user_id is null or p_operation_id is null or p_device_id is null or p_session_id is null
    or p_base_revision is null or p_base_revision < 0 or p_started_at is null or not isfinite(p_started_at)
    or p_status is null or p_status not in ('active', 'completed', 'abandoned')
    or (p_status = 'active') <> (p_finished_at is null)
    or (p_finished_at is not null and (not isfinite(p_finished_at) or p_finished_at < p_started_at))
    or p_title is null or length(btrim(p_title)) not between 1 and 100
    or p_notes is null or length(p_notes) > 2000
    or not exists (select 1 from pg_catalog.pg_timezone_names where name = p_time_zone) then
    raise exception 'INVALID_WORKOUT_SESSION' using errcode = '22023';
  end if;

  operation_hash := encode(sha256(convert_to(jsonb_build_array(
    p_device_id, p_base_revision, p_session_id, p_started_at, p_time_zone, p_status, p_finished_at, btrim(p_title), p_notes
  )::text, 'UTF8')), 'hex');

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
    or (saved.status <> 'active' and p_status <> saved.status)) then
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
    user_id, id, revision, status, started_at, finished_at, local_date, time_zone, title, notes
  ) values (
    p_user_id, p_session_id, 1, p_status, p_started_at, p_finished_at,
    (p_started_at at time zone p_time_zone)::date, p_time_zone, btrim(p_title), p_notes
  )
  on conflict (user_id, id) do update
    set revision = current_session.revision + 1, status = excluded.status, finished_at = excluded.finished_at,
        title = excluded.title, notes = excluded.notes, updated_at = clock_timestamp()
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

revoke all on function public.forth_set_time_zone(uuid, integer, text) from public, anon, authenticated, service_role;
revoke all on function public.forth_apply_workout_session(uuid, uuid, uuid, integer, uuid, timestamptz, text, text, timestamptz, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.forth_set_time_zone(uuid, integer, text) to service_role;
grant execute on function public.forth_apply_workout_session(uuid, uuid, uuid, integer, uuid, timestamptz, text, text, timestamptz, text, text)
  to service_role;
