alter table public.activity_sources
  add column provider_deleted_at timestamptz,
  add column paired_event_id bigint check (paired_event_id > 0),
  add column provider_training_load public.forth_nonnegative,
  add column stream_types text[] not null default '{}';

create table public.intervals_activity_details (
  user_id uuid not null,
  activity_id uuid not null,
  activity_version integer not null check (activity_version > 0),
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  fetched_at timestamptz not null default now(),
  primary key (user_id, activity_id),
  foreign key (user_id, activity_id) references public.activities (user_id, id) on delete cascade
);
alter table public.intervals_activity_details enable row level security;
revoke all on public.intervals_activity_details from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.intervals_activity_details to service_role;

create table public.intervals_match_exclusions (
  user_id uuid not null,
  activity_id uuid not null,
  logical_session_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (user_id, activity_id, logical_session_id),
  foreign key (user_id, activity_id) references public.activities (user_id, id) on delete cascade
);
alter table public.intervals_match_exclusions enable row level security;
revoke all on public.intervals_match_exclusions from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.intervals_match_exclusions to service_role;

create function public.forth_finish_intervals_refresh(
  p_user_id uuid, p_run_id uuid, p_activities jsonb, p_wellness jsonb, p_quality jsonb, p_deleted text[]
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  result jsonb;
  run public.sync_runs%rowtype;
begin
  if coalesce(cardinality(p_deleted), 0) > 8 then
    raise exception 'INVALID_ACTIVITY_TOMBSTONES' using errcode = '22023';
  end if;
  select coalesce(jsonb_agg(item || jsonb_strip_nulls(jsonb_build_object(
    'weightKg', coalesce(nullif(item->'weightKg', 'null'::jsonb), to_jsonb(previous.weight_kg)),
    'bodyFatPercent', coalesce(nullif(item->'bodyFatPercent', 'null'::jsonb), to_jsonb(previous.body_fat_percent)),
    'steps', coalesce(nullif(item->'steps', 'null'::jsonb), to_jsonb(previous.steps))
  ))), '[]'::jsonb) into p_wellness
  from jsonb_array_elements(p_wellness) as measurement(item)
  left join public.daily_wellness previous on previous.user_id = p_user_id and previous.provider = 'intervals_icu'
    and previous.local_date = (item->>'localDate')::date;
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 204379));
  result := public.complete_intervals_sync(p_user_id, p_run_id, p_activities, p_wellness, p_quality);
  select * into strict run from public.sync_runs
    where user_id = p_user_id and id = p_run_id and provider = 'intervals_icu';

  update public.activity_sources as source
    set provider_deleted_at = null, paired_event_id = item."pairedEventId",
      provider_training_load = item."trainingLoad", stream_types = coalesce(item."streamTypes", '{}')
    from jsonb_to_recordset(p_activities) as item(
      "sourceId" text, "pairedEventId" bigint, "trainingLoad" public.forth_nonnegative, "streamTypes" text[]
    )
    where source.user_id = p_user_id and source.provider = 'intervals_icu' and source.source_id = item."sourceId"
      and (source.provider_deleted_at is not null or
        (source.paired_event_id, source.provider_training_load, source.stream_types) is distinct from
        (item."pairedEventId", item."trainingLoad", coalesce(item."streamTypes", '{}')));

  if exists (select 1 from public.coverage_manifest where user_id = p_user_id and run_id = p_run_id
      and fetch_status = 'COMPLETE_FETCH') and cardinality(p_deleted) > 0 then
    with retired as (
      update public.activity_sources as source set provider_deleted_at = clock_timestamp()
      from public.activities as activity
      where source.user_id = p_user_id and source.provider = 'intervals_icu'
        and source.source_id = any(p_deleted) and source.provider_deleted_at is null
        and source.observed_at < run.started_at
        and activity.user_id = p_user_id and activity.id = source.activity_id
        and activity.local_date >= run.oldest and activity.local_date < run.newest_exclusive
      returning source.activity_id
    )
    update public.activity_matches match set is_current = false
    where match.user_id = p_user_id and match.is_current and match.activity_id in (select activity_id from retired);
  end if;
  return result;
end;
$$;

create function public.forth_apply_intervals_matches(p_user_id uuid, p_revision_id uuid, p_matches jsonb)
returns integer
language plpgsql
set search_path = ''
as $$
declare inserted integer;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 204379));
  perform 1 from public.plan_revisions
    where user_id = p_user_id and id = p_revision_id and is_active for share;
  if not found then return 0; end if;
  insert into public.activity_matches (
    user_id, activity_id, revision_id, logical_session_id, version, source, confidence, is_current, known_at
  )
  select p_user_id, item.activity_id, p_revision_id, item.session_id,
    coalesce((select max(m.version) from public.activity_matches m
      where m.user_id = p_user_id and m.activity_id = item.activity_id), 0) + 1,
    'automatic', item.confidence, true, clock_timestamp()
  from jsonb_to_recordset(p_matches) as item(activity_id uuid, session_id uuid, confidence real)
  join public.plan_session_versions as session on session.user_id = p_user_id and session.revision_id = p_revision_id
    and session.logical_session_id = item.session_id and session.status = 'scheduled'
  join public.activities as activity on activity.user_id = p_user_id and activity.id = item.activity_id
    and activity.sport = session.sport and abs(activity.local_date - session.local_date) <= 3
  where exists (select 1 from public.activity_sources s where s.user_id = p_user_id and s.activity_id = activity.id
      and s.provider = 'intervals_icu' and s.provider_deleted_at is null)
    and not exists (select 1 from public.intervals_match_exclusions e where e.user_id = p_user_id
      and e.activity_id = item.activity_id and e.logical_session_id = item.session_id)
  on conflict do nothing;
  get diagnostics inserted = row_count;
  return inserted;
end;
$$;

create function public.forth_change_intervals_match(
  p_user_id uuid, p_revision_id uuid, p_session_id uuid, p_activity_id uuid, p_current_activity_id uuid
)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  current_activity uuid;
  scheduled public.plan_session_versions%rowtype;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 204379));
  perform 1 from public.plan_revisions
    where user_id = p_user_id and id = p_revision_id and is_active for share;
  if not found then return false; end if;
  select * into scheduled from public.plan_session_versions
    where user_id = p_user_id and revision_id = p_revision_id and logical_session_id = p_session_id and status = 'scheduled';
  if not found then return false; end if;
  select activity_id into current_activity from public.activity_matches
    where user_id = p_user_id and logical_session_id = p_session_id and is_current;

  if current_activity is distinct from p_current_activity_id then return false; end if;
  if p_activity_id is not null then
    if not exists (
      select 1 from public.activities a join public.activity_sources s
        on s.user_id = a.user_id and s.activity_id = a.id
      where a.user_id = p_user_id and a.id = p_activity_id and a.sport = scheduled.sport
        and abs(a.local_date - scheduled.local_date) <= 3 and a.dedupe_status = 'distinct'
        and s.provider = 'intervals_icu' and s.provider_deleted_at is null
    ) or exists (select 1 from public.activity_matches
      where user_id = p_user_id and activity_id = p_activity_id and is_current and logical_session_id <> p_session_id
    ) then return false; end if;
  end if;

  if current_activity is not null and current_activity is distinct from p_activity_id then
    insert into public.intervals_match_exclusions (user_id, activity_id, logical_session_id)
      values (p_user_id, current_activity, p_session_id) on conflict do nothing;
  end if;
  update public.activity_matches set is_current = false
    where user_id = p_user_id and logical_session_id = p_session_id and is_current;
  if p_activity_id is not null then
    delete from public.intervals_match_exclusions
      where user_id = p_user_id and activity_id = p_activity_id and logical_session_id = p_session_id;
    insert into public.activity_matches (
      user_id, activity_id, revision_id, logical_session_id, version, source, confidence, is_current, known_at
    )
    select p_user_id, p_activity_id, p_revision_id, p_session_id, coalesce(max(version), 0) + 1,
      'manual', 1, true, clock_timestamp()
    from public.activity_matches where user_id = p_user_id and activity_id = p_activity_id;
  end if;
  return true;
end;
$$;

revoke all on function public.forth_finish_intervals_refresh(uuid, uuid, jsonb, jsonb, jsonb, text[]),
  public.forth_apply_intervals_matches(uuid, uuid, jsonb),
  public.forth_change_intervals_match(uuid, uuid, uuid, uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.forth_finish_intervals_refresh(uuid, uuid, jsonb, jsonb, jsonb, text[]),
  public.forth_apply_intervals_matches(uuid, uuid, jsonb),
  public.forth_change_intervals_match(uuid, uuid, uuid, uuid, uuid) to service_role;

create function public.forth_queue_intervals_plan_session()
returns trigger
language plpgsql
set search_path = ''
as $$
declare previous public.plan_session_versions%rowtype;
begin
  if new.sport not in ('RUN_OUTDOOR','WALK','HIKE','BIKE_INDOOR','POOL_SWIM','STRENGTH') then return new; end if;
  select s.* into previous
    from public.plan_revisions r join public.plan_session_versions s
      on s.user_id = r.user_id and s.revision_id = r.base_revision_id
    where r.user_id = new.user_id and r.id = new.revision_id and s.logical_session_id = new.logical_session_id;
  if found and (previous.local_date, previous.start_time_local, previous.title, previous.workout, previous.status)
      is not distinct from (new.local_date, new.start_time_local, new.title, new.workout, new.status) then
    return new;
  end if;

  insert into public.outbox_jobs as job (user_id, job_key, kind, payload, due_at, status)
  values (new.user_id, 'intervals:' || new.logical_session_id::text, 'intervals_plan',
    jsonb_build_object('revisionId', new.revision_id, 'sessionId', new.logical_session_id,
      'previousDate', coalesce(previous.local_date, new.local_date)),
    clock_timestamp(), 'pending')
  on conflict (user_id, job_key) do update
    set payload = excluded.payload, due_at = excluded.due_at, attempts = 0, error_code = null,
        status = case when job.status = 'running' then 'running' else 'pending' end;
  return new;
end;
$$;

create trigger forth_queue_intervals_plan_session after insert on public.plan_session_versions
for each row execute function public.forth_queue_intervals_plan_session();

create function public.forth_change_plan_session(
  p_user_id uuid, p_revision_id uuid, p_session_id uuid, p_mutation_id uuid, p_day date, p_cancel boolean,
  p_title text
)
returns text
language plpgsql
set search_path = ''
as $$
declare
  current_plan public.plan_revisions%rowtype;
  previous public.plan_session_versions%rowtype;
  receipt jsonb;
  intent jsonb := jsonb_build_object('revisionId', p_revision_id, 'sessionId', p_session_id,
    'day', p_day, 'cancel', p_cancel, 'title', p_title);
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 204379));
  select result into receipt from public.mutation_receipts
    where user_id = p_user_id and mutation_id = p_mutation_id and kind = 'intervals_plan_session';
  if found then
    if receipt = intent then return 'replayed'; end if;
    return 'conflict';
  end if;

  select * into current_plan from public.plan_revisions
    where user_id = p_user_id and id = p_revision_id and is_active and status = 'published' for update;
  if not found then return 'conflict'; end if;
  select * into previous from public.plan_session_versions
    where user_id = p_user_id and revision_id = p_revision_id and logical_session_id = p_session_id and status = 'scheduled';
  if not found or previous.local_date < (clock_timestamp() at time zone 'UTC')::date - 1
    or exists (select 1 from public.activity_matches where user_id = p_user_id and logical_session_id = p_session_id and is_current)
    then return 'conflict'; end if;
  if not p_cancel and (
    p_day is null or p_day < (clock_timestamp() at time zone 'UTC')::date - 1
      or p_day < current_plan.starts_on or p_day >= current_plan.ends_before
      or p_title is null or length(trim(p_title)) not between 1 and 200
      or exists (
        select 1 from public.plan_session_versions where user_id = p_user_id and revision_id = p_revision_id
          and status = 'scheduled' and local_date = p_day and logical_session_id <> p_session_id
      )
    ) then return 'invalid'; end if;

  if not p_cancel and p_day is distinct from previous.local_date and (
    exists (select 1 from public.personal_events e where e.user_id = p_user_id and e.cancelled_at is null
      and e.local_date <= p_day and coalesce(e.end_date,e.local_date) >= p_day)
    or ((previous.sport = 'RUN_OUTDOOR') and exists (
      select 1 from public.personal_events e where e.user_id = p_user_id and e.cancelled_at is null
        and e.event_type = 'folk_dance' and e.local_date = p_day + 1
    ))
  ) then return 'invalid'; end if;

  update public.plan_revisions set is_active = false, status = 'superseded'
    where user_id = p_user_id and id = p_revision_id;
  insert into public.plan_revisions (user_id, id, base_revision_id, policy_id, engine_version, config_version,
    input_fingerprint, starts_on, ends_before, status, is_active, approved_at)
  values (p_user_id, p_mutation_id, p_revision_id, current_plan.policy_id,
    current_plan.engine_version, current_plan.config_version,
    encode(sha256(convert_to(current_plan.input_fingerprint || intent::text, 'UTF8')), 'hex'),
    current_plan.starts_on, current_plan.ends_before, 'published', true, clock_timestamp());

  insert into public.plan_session_versions (user_id, revision_id, logical_session_id, local_date,
    start_time_local, sport, title, workout, status)
  select user_id, p_mutation_id, logical_session_id,
    case when logical_session_id = p_session_id and not p_cancel then p_day else local_date end,
    start_time_local, sport,
    case when logical_session_id = p_session_id and not p_cancel then trim(p_title) else title end,
    workout, case when logical_session_id = p_session_id and p_cancel then 'cancelled' else status end
  from public.plan_session_versions where user_id = p_user_id and revision_id = p_revision_id;

  insert into public.mutation_receipts (user_id, mutation_id, kind, result)
    values (p_user_id, p_mutation_id, 'intervals_plan_session', intent);
  return 'changed';
end;
$$;

create function public.forth_claim_intervals_plan_job(p_user_id uuid)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  account public.integration_accounts%rowtype;
  job public.outbox_jobs%rowtype;
  session public.plan_session_versions%rowtype;
  link public.external_session_links%rowtype;
  now_at timestamptz := clock_timestamp();
begin
  select * into account from public.integration_accounts
    where user_id = p_user_id and provider = 'intervals_icu' for update;
  if not found or account.state <> 'enabled' or not account.export_enabled or account.retry_after > now_at then
    return null;
  end if;

  if exists (
    select 1 from public.outbox_jobs
      where user_id = p_user_id and kind = 'intervals_plan' and status = 'running' and lease_until > now_at
  ) then return null; end if;

  select * into job from public.outbox_jobs
    where user_id = p_user_id and kind = 'intervals_plan'
      and ((status = 'pending' and due_at <= now_at) or (status = 'running' and lease_until <= now_at))
    order by due_at, job_key limit 1 for update skip locked;
  if not found then return null; end if;
  select s.* into session from public.plan_session_versions s join public.plan_revisions r
    on r.user_id = s.user_id and r.id = s.revision_id and r.is_active
    where s.user_id = p_user_id and s.logical_session_id = (job.payload->>'sessionId')::uuid;
  if not found then
    update public.outbox_jobs set status = 'cancelled', lease_until = null
      where user_id = p_user_id and job_key = job.job_key;
    return null;
  end if;
  select * into link from public.external_session_links
    where user_id = p_user_id and provider = 'intervals_icu' and logical_session_id = session.logical_session_id;

  update public.outbox_jobs set status = 'running', lease_until = now_at + interval '90 seconds', attempts = attempts + 1
    where user_id = p_user_id and job_key = job.job_key;
  return jsonb_build_object('key', job.job_key, 'desiredRevisionId', job.payload->>'revisionId',
    'revisionId', session.revision_id, 'logicalSessionId', session.logical_session_id,
    'previousDate', job.payload->>'previousDate', 'date', session.local_date, 'title', session.title,
    'status', session.status, 'workout', session.workout, 'remoteId', link.remote_id,
    'lease', now_at + interval '90 seconds', 'attempt', job.attempts + 1);
end;
$$;

create function public.forth_finish_intervals_plan_job(
  p_user_id uuid, p_key text, p_lease timestamptz, p_desired_revision_id uuid, p_revision_id uuid, p_session_id uuid,
  p_remote_id text, p_status text, p_error_code text, p_retry_after integer default null
)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  job public.outbox_jobs%rowtype;
  now_at timestamptz := clock_timestamp();
begin
  if p_status not in ('exported','cancelled','local_only','pending','failed') then
    raise exception 'INVALID_EXPORT_STATUS' using errcode = '22023';
  end if;
  perform 1 from public.integration_accounts where user_id = p_user_id and provider = 'intervals_icu' for update;
  select * into job from public.outbox_jobs
    where user_id = p_user_id and job_key = p_key and kind = 'intervals_plan'
      and status = 'running' and lease_until = p_lease for update;
  if not found or job.payload->>'sessionId' <> p_session_id::text then return false; end if;

  if p_status = 'exported' then
    insert into public.external_session_links
      (user_id, provider, logical_session_id, external_id, remote_id, last_pushed_revision_id, state, updated_at)
    values (p_user_id, 'intervals_icu', p_session_id, 'FORTH:' || p_session_id::text,
      p_remote_id, p_revision_id, 'exported', now_at)
    on conflict (user_id, provider, logical_session_id) do update
      set remote_id = excluded.remote_id, last_pushed_revision_id = excluded.last_pushed_revision_id,
        state = 'exported', updated_at = excluded.updated_at;
  elsif p_status = 'cancelled' then
    update public.external_session_links set state = 'local_only', remote_id = null,
      last_pushed_revision_id = p_revision_id, updated_at = now_at
      where user_id = p_user_id and provider = 'intervals_icu' and logical_session_id = p_session_id;
  end if;
  update public.outbox_jobs set
    status = case when payload->>'revisionId' <> p_desired_revision_id::text then 'pending'
      when p_status in ('exported','cancelled','local_only') then 'completed' else p_status end,
    lease_until = null,
    due_at = case when p_retry_after is not null then now_at + make_interval(secs => least(86400, greatest(15, p_retry_after)))
      else now_at end,
    error_code = p_error_code
    where user_id = p_user_id and job_key = p_key;
  if p_status = 'pending' and p_retry_after is not null then
    update public.integration_accounts set retry_after = greatest(retry_after,
      now_at + make_interval(secs => least(86400, greatest(15, p_retry_after))))
      where user_id = p_user_id and provider = 'intervals_icu';
  end if;
  return true;
end;
$$;

revoke all on function public.forth_queue_intervals_plan_session(),
  public.forth_change_plan_session(uuid, uuid, uuid, uuid, date, boolean, text),
  public.forth_claim_intervals_plan_job(uuid),
  public.forth_finish_intervals_plan_job(uuid, text, timestamptz, uuid, uuid, uuid, text, text, text, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.forth_queue_intervals_plan_session(),
  public.forth_change_plan_session(uuid, uuid, uuid, uuid, date, boolean, text),
  public.forth_claim_intervals_plan_job(uuid),
  public.forth_finish_intervals_plan_job(uuid, text, timestamptz, uuid, uuid, uuid, text, text, text, integer)
  to service_role;

create function public.forth_cache_intervals_detail(p_user_id uuid, p_activity_id uuid, p_version integer, p_payload jsonb)
returns void
language sql
set search_path = ''
as $$
  insert into public.intervals_activity_details as cache (user_id, activity_id, activity_version, payload)
  select p_user_id, activity.id, p_version, p_payload
  from public.activities as activity
  where activity.user_id = p_user_id and activity.id = p_activity_id and activity.version = p_version
    and exists (select 1 from public.activity_sources s where s.user_id = p_user_id and s.activity_id = activity.id
      and s.provider = 'intervals_icu' and s.provider_deleted_at is null)
  on conflict (user_id, activity_id) do update set
    activity_version = excluded.activity_version, fetched_at = clock_timestamp(), payload = excluded.payload
    where cache.activity_version <= excluded.activity_version;
$$;
revoke all on function public.forth_cache_intervals_detail(uuid, uuid, integer, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.forth_cache_intervals_detail(uuid, uuid, integer, jsonb) to service_role;

insert into public.outbox_jobs (user_id, job_key, kind, payload, due_at, status)
select s.user_id, 'intervals:' || s.logical_session_id::text, 'intervals_plan',
  jsonb_build_object('revisionId', s.revision_id, 'sessionId', s.logical_session_id, 'previousDate', s.local_date),
  clock_timestamp(), 'pending'
from public.plan_session_versions s
join public.plan_revisions r on r.user_id = s.user_id and r.id = s.revision_id and r.is_active
where s.status = 'scheduled' and s.sport in ('RUN_OUTDOOR','WALK','HIKE','BIKE_INDOOR','POOL_SWIM','STRENGTH')
  and s.local_date >= (clock_timestamp() at time zone 'UTC')::date - 1
  and not exists (select 1 from public.external_session_links l where l.user_id = s.user_id and l.provider = 'intervals_icu'
    and l.logical_session_id = s.logical_session_id and l.last_pushed_revision_id = s.revision_id and l.state = 'exported')
on conflict do nothing;

create function public.forth_set_intervals_export(p_user_id uuid, p_enabled boolean)
returns boolean
language sql
set search_path = ''
as $$
  insert into public.integration_accounts (user_id, provider, export_enabled)
  values (p_user_id, 'intervals_icu', p_enabled)
  on conflict (user_id, provider) do update set export_enabled = excluded.export_enabled
  returning export_enabled;
$$;
revoke all on function public.forth_set_intervals_export(uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function public.forth_set_intervals_export(uuid, boolean) to service_role;
