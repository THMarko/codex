create table public.intervals_export_runs (
  user_id uuid not null,
  id uuid not null default gen_random_uuid(),
  revision_id uuid not null,
  session_ids uuid[] not null check (cardinality(session_ids) between 1 and 28),
  status text not null check (status in ('running', 'completed', 'failed', 'expired')),
  started_at timestamptz not null,
  lease_until timestamptz not null,
  finished_at timestamptz,
  error_code text check (error_code ~ '^[A-Z][A-Z0-9_]{0,63}$'),
  primary key (user_id, id),
  foreign key (user_id, revision_id) references public.plan_revisions (user_id, id) on delete cascade,
  check ((status = 'running') = (finished_at is null)),
  check (lease_until > started_at)
);
create unique index intervals_export_runs_active_idx on public.intervals_export_runs (user_id) where status = 'running';
alter table public.intervals_export_runs enable row level security;
revoke all on table public.intervals_export_runs from public, anon, authenticated, service_role;
grant select, insert, update, delete on table public.intervals_export_runs to service_role;
grant select on table public.intervals_export_runs to authenticated;
create policy owner_read on public.intervals_export_runs for select to authenticated using ((select auth.uid()) = user_id);

create function public.claim_intervals_export(p_user_id uuid, p_revision_id uuid)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  account public.integration_accounts%rowtype;
  observed_at timestamptz;
  local_now timestamp;
  local_zone text;
  selected_sessions jsonb;
  session_keys uuid[];
  run_id uuid;
begin
  select * into account from public.integration_accounts
    where user_id = p_user_id and provider = 'intervals_icu' for update;
  if not found or account.state <> 'enabled' or not account.export_enabled then
    return jsonb_build_object('status', 'disabled');
  end if;

  observed_at := clock_timestamp();
  if account.retry_after > observed_at then
    return jsonb_build_object('status', 'busy');
  end if;

  perform 1 from public.plan_revisions
    where user_id = p_user_id and id = p_revision_id and status = 'published' and is_active;
  if not found then
    return jsonb_build_object('status', 'conflict');
  end if;

  select time_zone into local_zone from public.athlete_settings where user_id = p_user_id order by version desc limit 1;
  local_now := observed_at at time zone coalesce(local_zone, 'Europe/Belgrade');

  update public.intervals_export_runs set status = 'expired', finished_at = observed_at
    where user_id = p_user_id and status = 'running' and lease_until <= observed_at;
  if exists (select 1 from public.intervals_export_runs where user_id = p_user_id and status = 'running') then
    return jsonb_build_object('status', 'busy');
  end if;

  select
    array_agg(session.logical_session_id order by session.local_date, session.logical_session_id),
    jsonb_agg(jsonb_build_object(
      'logicalSessionId', session.logical_session_id,
      'date', session.local_date,
      'startTimeLocal', session.start_time_local,
      'sport', session.sport,
      'title', session.title,
      'workout', session.workout
    ) order by session.local_date, session.logical_session_id)
    into session_keys, selected_sessions
    from public.plan_session_versions as session
    where session.user_id = p_user_id and session.revision_id = p_revision_id
      and session.status = 'scheduled' and session.sport = 'RUN_OUTDOOR'
      and (session.local_date > local_now::date
        or (session.local_date = local_now::date and session.start_time_local > local_now::time))
      and not exists (
        select 1 from public.external_session_links as link
        where link.user_id = session.user_id and link.provider = 'intervals_icu'
          and link.logical_session_id = session.logical_session_id
          and link.last_pushed_revision_id = session.revision_id and link.state = 'exported'
      );

  if session_keys is null then
    if exists (
      select 1 from public.external_session_links
      where user_id = p_user_id and provider = 'intervals_icu' and last_pushed_revision_id = p_revision_id and state = 'exported'
    ) then
      return jsonb_build_object('status', 'complete');
    end if;
    return jsonb_build_object('status', 'empty');
  end if;

  insert into public.intervals_export_runs (user_id, revision_id, session_ids, status, started_at, lease_until)
    values (p_user_id, p_revision_id, session_keys, 'running', observed_at, observed_at + interval '90 seconds')
    returning id into run_id;
  return jsonb_build_object('status', 'claimed', 'runId', run_id, 'sessions', selected_sessions);
end;
$$;

create function public.complete_intervals_export(p_user_id uuid, p_run_id uuid, p_results jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  run public.intervals_export_runs%rowtype;
  result_keys uuid[];
  observed_at timestamptz;
begin
  if jsonb_typeof(p_results) is distinct from 'array' then
    raise exception 'INVALID_EXPORT_RECEIPTS' using errcode = '22023';
  end if;
  if jsonb_array_length(p_results) not between 1 and 28 then
    raise exception 'INVALID_EXPORT_RECEIPTS' using errcode = '22023';
  end if;
  perform 1 from public.integration_accounts
    where user_id = p_user_id and provider = 'intervals_icu' and state = 'enabled' and export_enabled for update;
  if not found then
    raise exception 'EXPORT_LEASE_LOST' using errcode = '55000';
  end if;
  observed_at := clock_timestamp();
  select * into run from public.intervals_export_runs
    where user_id = p_user_id and id = p_run_id and status = 'running' and lease_until > observed_at for update;
  if not found then
    raise exception 'EXPORT_LEASE_LOST' using errcode = '55000';
  end if;
  perform 1 from public.plan_revisions
    where user_id = p_user_id and id = run.revision_id and is_active and status = 'published' for update;
  if not found then
    raise exception 'EXPORT_PLAN_CONFLICT' using errcode = '55000';
  end if;

  select array_agg("logicalSessionId") into result_keys
    from jsonb_to_recordset(p_results) as item("logicalSessionId" uuid);
  if cardinality(result_keys) <> cardinality(run.session_ids)
     or not (result_keys <@ run.session_ids and result_keys @> run.session_ids) then
    raise exception 'INVALID_EXPORT_RECEIPTS' using errcode = '22023';
  end if;

  insert into public.external_session_links (
    user_id, provider, logical_session_id, external_id, remote_id, last_pushed_revision_id, state, updated_at
  )
    select p_user_id, 'intervals_icu', "logicalSessionId", "externalId", "eventId", run.revision_id, 'exported', observed_at
    from jsonb_to_recordset(p_results) as item("logicalSessionId" uuid, "externalId" text, "eventId" text)
    on conflict (user_id, provider, logical_session_id) do update set
      external_id = excluded.external_id,
      remote_id = excluded.remote_id,
      last_pushed_revision_id = excluded.last_pushed_revision_id,
      state = excluded.state,
      updated_at = excluded.updated_at;

  update public.intervals_export_runs set status = 'completed', finished_at = clock_timestamp()
    where user_id = p_user_id and id = p_run_id;
  return jsonb_build_object('exported', cardinality(result_keys));
end;
$$;

create function public.fail_intervals_export(
  p_user_id uuid, p_run_id uuid, p_error_code text, p_retry_after_seconds integer default null
)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  observed_at timestamptz := clock_timestamp();
begin
  if p_error_code is null or p_error_code !~ '^[A-Z][A-Z0-9_]{0,63}$' then
    raise exception 'INVALID_EXPORT_ERROR_CODE' using errcode = '22023';
  end if;
  perform 1 from public.integration_accounts where user_id = p_user_id and provider = 'intervals_icu' for update;
  update public.intervals_export_runs set status = 'failed', finished_at = observed_at, error_code = p_error_code
    where user_id = p_user_id and id = p_run_id and status = 'running';
  if not found then
    return false;
  end if;
  update public.integration_accounts set retry_after = greatest(retry_after, observed_at + make_interval(
    secs => least(86400, greatest(15, coalesce(p_retry_after_seconds, 15)))
  )) where user_id = p_user_id and provider = 'intervals_icu';
  return true;
end;
$$;

revoke all on function public.claim_intervals_export(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.complete_intervals_export(uuid, uuid, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.fail_intervals_export(uuid, uuid, text, integer) from public, anon, authenticated, service_role;
grant execute on function public.claim_intervals_export(uuid, uuid) to service_role;
grant execute on function public.complete_intervals_export(uuid, uuid, jsonb) to service_role;
grant execute on function public.fail_intervals_export(uuid, uuid, text, integer) to service_role;
