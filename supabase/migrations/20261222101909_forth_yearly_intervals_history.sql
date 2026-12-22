-- Widen the import window and its coverage record. Keep the existing lease and grants.
alter table public.sync_runs
  drop constraint sync_runs_check,
  add constraint sync_runs_range_check check (newest_exclusive - oldest between 1 and 366);
alter table public.coverage_manifest
  drop constraint coverage_manifest_check,
  add constraint coverage_manifest_range_check check (newest_exclusive - oldest between 1 and 366);

create or replace function public.begin_intervals_sync(p_user_id uuid, p_oldest date, p_newest date)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  run_id uuid;
  account public.integration_accounts%rowtype;
  observed_at timestamptz := clock_timestamp();
begin
  if p_oldest is null or p_newest is null
     or p_oldest < date '1900-01-01'
     or p_newest > (observed_at at time zone 'UTC')::date + 2
     or p_newest - p_oldest not between 1 and 366 then
    raise exception 'INVALID_SYNC_RANGE' using errcode = '22023';
  end if;

  insert into public.integration_accounts (user_id, provider)
    values (p_user_id, 'intervals_icu') on conflict do nothing;

  select * into strict account from public.integration_accounts
    where user_id = p_user_id and provider = 'intervals_icu' for update;

  if account.state <> 'enabled'
     or account.retry_after > observed_at
     or account.last_sync_at > observed_at - interval '30 seconds' then
    return null;
  end if;

  update public.sync_runs set status = 'expired', finished_at = observed_at
    where user_id = p_user_id and provider = 'intervals_icu' and status = 'running' and lease_until <= observed_at;

  insert into public.sync_runs (user_id, provider, oldest, newest_exclusive, started_at, lease_until)
    values (p_user_id, 'intervals_icu', p_oldest, p_newest, observed_at, observed_at + interval '90 seconds')
    on conflict (user_id, provider) where status = 'running' do nothing
    returning id into run_id;

  return run_id;
end;
$$;

create or replace function public.complete_intervals_sync(
  p_user_id uuid,
  p_run_id uuid,
  p_activities jsonb,
  p_wellness jsonb,
  p_quality jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  run public.sync_runs%rowtype;
  record_item record;
  activity_key uuid;
  activity_count integer;
  wellness_count integer;
  quality_item record;
  restricted_dates date[] := '{}';
  fetch_status text := 'COMPLETE_FETCH';
  observed_time timestamptz;
begin
  if jsonb_typeof(p_activities) is distinct from 'array'
     or jsonb_typeof(p_wellness) is distinct from 'array'
     or jsonb_typeof(p_quality) is distinct from 'object' then
    raise exception 'INVALID_SYNC_PAYLOAD' using errcode = '22023';
  end if;

  activity_count := jsonb_array_length(p_activities);
  wellness_count := jsonb_array_length(p_wellness);
  if activity_count > 10000 or wellness_count > 366 then
    raise exception 'SYNC_PAYLOAD_TOO_LARGE' using errcode = '22023';
  end if;

  for quality_item in select key, value from jsonb_each(p_quality - 'restrictedDays') loop
    if jsonb_typeof(quality_item.value) <> 'number'
       or quality_item.key !~ '^(received|rejected|duplicates|conflicts|invalidMetrics|restricted|empty|(activities|wellness)(Received|Rejected|Duplicates|Conflicts|InvalidMetrics|Restricted|Empty))$'
       or quality_item.value::text !~ '^[0-9]{1,7}$' then
      raise exception 'INVALID_SYNC_QUALITY_COUNTS' using errcode = '22023';
    end if;
    if quality_item.value::text::integer > 0
       and quality_item.key ~* '(reject|conflict|invalid|restrict)' then
      fetch_status := 'PARTIAL_FETCH';
    end if;
  end loop;

  perform 1 from public.integration_accounts
    where user_id = p_user_id and provider = 'intervals_icu' and state = 'enabled' for update;
  if not found then
    raise exception 'SYNC_LEASE_LOST' using errcode = '55000';
  end if;

  observed_time := clock_timestamp();
  select * into run from public.sync_runs
    where user_id = p_user_id and id = p_run_id and provider = 'intervals_icu'
      and status = 'running' and lease_until > observed_time for update;
  if not found then
    raise exception 'SYNC_LEASE_LOST' using errcode = '55000';
  end if;

  if p_quality ? 'restrictedDays' then
    if jsonb_typeof(p_quality->'restrictedDays') is distinct from 'array' then
      raise exception 'INVALID_RESTRICTED_DATES' using errcode = '22023';
    end if;
    if jsonb_array_length(p_quality->'restrictedDays') > 366 or exists (
      select 1 from jsonb_array_elements_text(p_quality->'restrictedDays') as restricted(day)
      where day is null or day !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    ) then
      raise exception 'INVALID_RESTRICTED_DATES' using errcode = '22023';
    end if;

    select coalesce(array_agg(distinct day::date order by day::date), '{}') into restricted_dates
      from jsonb_array_elements_text(p_quality->'restrictedDays') as restricted(day);
    if exists (select 1 from unnest(restricted_dates) as restricted(day) where day < run.oldest or day >= run.newest_exclusive) then
      raise exception 'INVALID_RESTRICTED_DATES' using errcode = '22023';
    end if;
    if cardinality(restricted_dates) > 0 then
      fetch_status := 'PARTIAL_FETCH';
    end if;
  end if;

  if activity_count <> (select count(distinct item->>'sourceId') from jsonb_array_elements(p_activities) as activity(item))
     or wellness_count <> (select count(distinct item->>'localDate') from jsonb_array_elements(p_wellness) as day(item)) then
    raise exception 'DUPLICATE_OR_MISSING_SYNC_KEY' using errcode = '22023';
  end if;

  for record_item in
    select * from jsonb_to_recordset(p_activities) as activity(
      "sourceId" text, "source" text, "upstreamSource" text, "localDate" date,
      "startedAt" timestamptz, sport public.forth_sport, "distanceM" public.forth_nonnegative,
      "movingS" public.forth_nonnegative, "elapsedS" public.forth_nonnegative,
      "avgHrBpm" public.forth_positive, "ascentM" public.forth_nonnegative
    )
  loop
    if record_item.source is distinct from 'intervals_icu'
       or record_item."localDate" is null
       or record_item."localDate" < run.oldest
       or record_item."localDate" >= run.newest_exclusive then
      raise exception 'INVALID_ACTIVITY_SOURCE_OR_DATE' using errcode = '22023';
    end if;

    select activity_id into activity_key from public.activity_sources
      where user_id = p_user_id and provider = 'intervals_icu' and source_id = record_item."sourceId";

    if activity_key is null then
      insert into public.activities (
        user_id, sport, local_date, started_at, distance_m, moving_s, elapsed_s, avg_hr_bpm, ascent_m, known_at
      ) values (
        p_user_id, record_item.sport, record_item."localDate", record_item."startedAt", record_item."distanceM",
        record_item."movingS", record_item."elapsedS", record_item."avgHrBpm", record_item."ascentM", observed_time
      ) returning id into activity_key;

      insert into public.activity_sources (user_id, provider, source_id, activity_id, upstream_source, observed_at)
        values (p_user_id, 'intervals_icu', record_item."sourceId", activity_key, record_item."upstreamSource", observed_time);
    else
      update public.activities set
        sport = record_item.sport,
        local_date = record_item."localDate",
        started_at = record_item."startedAt",
        distance_m = record_item."distanceM",
        moving_s = record_item."movingS",
        elapsed_s = record_item."elapsedS",
        avg_hr_bpm = record_item."avgHrBpm",
        ascent_m = record_item."ascentM",
        known_at = observed_time,
        version = version + 1
      where user_id = p_user_id and id = activity_key
        and (sport, local_date, started_at, distance_m, moving_s, elapsed_s, avg_hr_bpm, ascent_m)
          is distinct from
            (record_item.sport, record_item."localDate", record_item."startedAt", record_item."distanceM",
             record_item."movingS", record_item."elapsedS", record_item."avgHrBpm", record_item."ascentM");

      update public.activity_sources set upstream_source = record_item."upstreamSource", observed_at = observed_time
        where user_id = p_user_id and provider = 'intervals_icu' and source_id = record_item."sourceId";
    end if;
  end loop;

  for record_item in
    select * from jsonb_to_recordset(p_wellness) as day(
      "localDate" date, "sleepSeconds" public.forth_nonnegative, "restingHrBpm" public.forth_positive,
      "hrvMs" public.forth_nonnegative, "weightKg" public.forth_positive, steps integer,
      "bodyFatPercent" public.forth_nonnegative, "caloriesConsumedKcal" public.forth_nonnegative
    )
  loop
    if record_item."localDate" is null or record_item."localDate" < run.oldest or record_item."localDate" >= run.newest_exclusive then
      raise exception 'INVALID_WELLNESS_DATE' using errcode = '22023';
    end if;

    insert into public.daily_wellness (
      user_id, provider, local_date, sleep_seconds, resting_hr_bpm, hrv_ms, weight_kg,
      steps, body_fat_percent, calories_consumed_kcal, known_at
    ) values (
      p_user_id, 'intervals_icu', record_item."localDate", record_item."sleepSeconds",
      record_item."restingHrBpm", record_item."hrvMs", record_item."weightKg", record_item.steps,
      record_item."bodyFatPercent", record_item."caloriesConsumedKcal", observed_time
    ) on conflict (user_id, provider, local_date) do update set
      sleep_seconds = excluded.sleep_seconds,
      resting_hr_bpm = excluded.resting_hr_bpm,
      hrv_ms = excluded.hrv_ms,
      weight_kg = coalesce(excluded.weight_kg, public.daily_wellness.weight_kg),
      steps = excluded.steps,
      body_fat_percent = excluded.body_fat_percent,
      calories_consumed_kcal = excluded.calories_consumed_kcal,
      known_at = excluded.known_at;
  end loop;

  insert into public.coverage_manifest (
    user_id, provider, oldest, newest_exclusive, run_id, fetch_status, activity_count, wellness_count,
    quality_counts, restricted_days, known_at
  ) values (
    p_user_id, 'intervals_icu', run.oldest, run.newest_exclusive, p_run_id,
    fetch_status, activity_count, wellness_count, p_quality - 'restrictedDays', restricted_dates, observed_time
  ) on conflict (user_id, provider, oldest, newest_exclusive) do update set
    run_id = excluded.run_id,
    fetch_status = excluded.fetch_status,
    activity_count = excluded.activity_count,
    wellness_count = excluded.wellness_count,
    quality_counts = excluded.quality_counts,
    restricted_days = excluded.restricted_days,
    known_at = excluded.known_at;

  insert into public.source_capabilities (user_id, provider, metric_code, status, checked_at, observed_count)
    select p_user_id, 'intervals_icu', metric_code, 'SUPPORTED', observed_time, observed_count
    from (values
      ('activity_summary', activity_count),
      ('wellness', wellness_count),
      ('avg_hr_bpm', (select count(*)::integer from jsonb_array_elements(p_activities) as item where jsonb_typeof(item->'avgHrBpm') = 'number')),
      ('resting_hr_bpm', (select count(*)::integer from jsonb_array_elements(p_wellness) as item where jsonb_typeof(item->'restingHrBpm') = 'number')),
      ('hrv_ms', (select count(*)::integer from jsonb_array_elements(p_wellness) as item where jsonb_typeof(item->'hrvMs') = 'number')),
      ('sleep_seconds', (select count(*)::integer from jsonb_array_elements(p_wellness) as item where jsonb_typeof(item->'sleepSeconds') = 'number'))
    ) as observed(metric_code, observed_count)
    where observed_count > 0
    on conflict (user_id, provider, metric_code) do update set
      status = excluded.status, checked_at = excluded.checked_at, observed_count = excluded.observed_count;

  update public.sync_runs set status = 'completed', finished_at = clock_timestamp()
    where user_id = p_user_id and id = p_run_id;
  update public.integration_accounts set last_sync_at = clock_timestamp()
    where user_id = p_user_id and provider = 'intervals_icu';

  return jsonb_build_object('activities', activity_count, 'wellness', wellness_count);
end;
$$;
