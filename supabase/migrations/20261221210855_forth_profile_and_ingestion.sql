-- Canonical source records and private owner data.
create type public.forth_sport as enum (
  'RUN_OUTDOOR', 'RUN_INDOOR', 'BIKE_INDOOR', 'HIKE', 'WALK',
  'POOL_SWIM', 'STRENGTH', 'MOBILITY', 'FOLK_DANCE', 'OTHER'
);

create domain public.forth_nonnegative as double precision
  check (value >= 0 and value < 'Infinity'::double precision);

create domain public.forth_positive as double precision
  check (value > 0 and value < 'Infinity'::double precision);

create table public.athlete_settings (
  user_id uuid not null references auth.users (id) on delete cascade,
  version integer not null check (version > 0),
  mode text not null check (mode in ('AUTOMATIC', 'GUIDED', 'MANUAL')),
  time_zone text not null default 'Europe/Belgrade' check (length(time_zone) between 1 and 100),
  settings jsonb not null check (jsonb_typeof(settings) = 'object'),
  known_at timestamptz not null default now(),
  primary key (user_id, version)
);

create table public.athlete_policies (
  user_id uuid not null references auth.users (id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  profile_version integer not null,
  policy jsonb not null check (jsonb_typeof(policy) = 'object'),
  approved_at timestamptz not null,
  primary key (user_id, id),
  foreign key (user_id, profile_version) references public.athlete_settings (user_id, version)
);

create table public.training_goals (
  user_id uuid not null references auth.users (id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  version integer not null default 1 check (version > 0),
  name text not null check (length(trim(name)) between 1 and 200),
  sport public.forth_sport not null,
  kind text not null check (kind in ('RACE', 'DEVELOPMENT', 'MAINTENANCE')),
  priority integer not null check (priority between 1 and 5),
  status text not null default 'ACTIVE' check (status in ('ACTIVE', 'PAUSED', 'ARCHIVED')),
  focus_weights jsonb not null default '{}' check (jsonb_typeof(focus_weights) = 'object'),
  event_date date,
  event_distance_m public.forth_positive,
  target_time_s public.forth_positive,
  effective_from date not null,
  created_at timestamptz not null default now(),
  primary key (user_id, id, version),
  check (kind <> 'RACE' or (event_date is not null and event_distance_m is not null))
);

create table public.routine_refs (
  user_id uuid not null references auth.users (id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  profile_version integer not null,
  sport public.forth_sport not null,
  duration_s public.forth_positive,
  distance_m public.forth_positive,
  evidence jsonb not null default '[]' check (jsonb_typeof(evidence) = 'array'),
  approved_at timestamptz,
  primary key (user_id, id),
  foreign key (user_id, profile_version) references public.athlete_settings (user_id, version)
);

create table public.integration_accounts (
  user_id uuid not null references auth.users (id) on delete cascade,
  provider text not null check (provider = 'intervals_icu'),
  athlete_external_id text,
  state text not null default 'enabled' check (state in ('enabled', 'disabled')),
  export_enabled boolean not null default false,
  last_sync_at timestamptz,
  retry_after timestamptz,
  primary key (user_id, provider)
);

create table public.source_capabilities (
  user_id uuid not null,
  provider text not null,
  metric_code text not null check (length(metric_code) between 1 and 80),
  status text not null check (status in ('SUPPORTED', 'UNSUPPORTED', 'RESTRICTED', 'UNKNOWN', 'STALE', 'FAILED')),
  checked_at timestamptz not null,
  observed_count integer check (observed_count >= 0),
  primary key (user_id, provider, metric_code),
  foreign key (user_id, provider) references public.integration_accounts (user_id, provider) on delete cascade
);

create table public.sync_runs (
  user_id uuid not null,
  id uuid not null default gen_random_uuid(),
  provider text not null,
  oldest date not null,
  newest_exclusive date not null,
  status text not null default 'running' check (status in ('running', 'completed', 'failed', 'expired')),
  started_at timestamptz not null,
  lease_until timestamptz not null,
  finished_at timestamptz,
  error_code text check (error_code ~ '^[A-Z][A-Z0-9_]{0,63}$'),
  primary key (user_id, id),
  unique (user_id, provider, id),
  foreign key (user_id, provider) references public.integration_accounts (user_id, provider) on delete cascade,
  check (newest_exclusive - oldest between 1 and 90),
  check (lease_until > started_at),
  check ((status = 'running') = (finished_at is null))
);
create unique index sync_runs_active_idx on public.sync_runs (user_id, provider) where status = 'running';
create index sync_runs_recent_idx on public.sync_runs (user_id, provider, started_at desc);

create table public.coverage_manifest (
  user_id uuid not null,
  provider text not null,
  oldest date not null,
  newest_exclusive date not null,
  run_id uuid not null,
  fetch_status text not null check (fetch_status in ('COMPLETE_FETCH', 'PARTIAL_FETCH')),
  activity_count integer not null check (activity_count >= 0),
  wellness_count integer not null check (wellness_count >= 0),
  quality_counts jsonb not null default '{}' check (jsonb_typeof(quality_counts) = 'object'),
  restricted_days date[] not null default '{}',
  known_at timestamptz not null,
  primary key (user_id, provider, oldest, newest_exclusive),
  foreign key (user_id, provider, run_id) references public.sync_runs (user_id, provider, id) on delete cascade,
  check (newest_exclusive - oldest between 1 and 90)
);

create table public.activities (
  user_id uuid not null references auth.users (id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  sport public.forth_sport not null,
  local_date date not null,
  started_at timestamptz,
  distance_m public.forth_nonnegative,
  moving_s public.forth_nonnegative,
  elapsed_s public.forth_nonnegative,
  avg_hr_bpm public.forth_positive,
  ascent_m public.forth_nonnegative,
  version integer not null default 1 check (version > 0),
  known_at timestamptz not null,
  dedupe_status text not null default 'distinct' check (dedupe_status in ('distinct', 'review', 'merged')),
  primary key (user_id, id)
);
create index activities_local_date_idx on public.activities (user_id, local_date desc, id);

create table public.activity_sources (
  user_id uuid not null,
  provider text not null check (provider in ('intervals_icu', 'manual', 'file_import')),
  source_id text not null check (length(source_id) between 1 and 256),
  activity_id uuid not null,
  upstream_source text check (length(upstream_source) between 1 and 128),
  observed_at timestamptz not null,
  primary key (user_id, provider, source_id),
  foreign key (user_id, activity_id) references public.activities (user_id, id) on delete cascade
);
create index activity_sources_activity_idx on public.activity_sources (user_id, activity_id);

create table public.daily_wellness (
  user_id uuid not null references auth.users (id) on delete cascade,
  provider text not null check (provider in ('intervals_icu', 'manual', 'file_import')),
  local_date date not null,
  sleep_seconds public.forth_nonnegative check (sleep_seconds <= 86400),
  resting_hr_bpm public.forth_positive,
  hrv_ms public.forth_nonnegative,
  weight_kg public.forth_positive,
  steps integer check (steps >= 0),
  body_fat_percent public.forth_nonnegative check (body_fat_percent <= 100),
  calories_consumed_kcal public.forth_nonnegative,
  known_at timestamptz not null,
  primary key (user_id, provider, local_date)
);
create index daily_wellness_local_date_idx on public.daily_wellness (user_id, local_date desc);

create table public.activity_stream_refs (
  user_id uuid not null,
  activity_id uuid not null,
  stream_type text not null,
  protocol_version text not null,
  storage_key text not null,
  data_hash text not null,
  coverage real check (coverage between 0 and 1),
  expires_at timestamptz not null,
  primary key (user_id, activity_id, stream_type, protocol_version),
  foreign key (user_id, activity_id) references public.activities (user_id, id) on delete cascade
);
create index activity_stream_refs_expiry_idx on public.activity_stream_refs (expires_at);

create table public.activity_features (
  user_id uuid not null,
  activity_id uuid not null,
  feature_key text not null,
  input_version integer not null check (input_version > 0),
  protocol_version text not null,
  context_hash text not null,
  value double precision check (value > '-Infinity'::double precision and value < 'Infinity'::double precision),
  unit text not null,
  quality text not null check (quality in ('HIGH', 'MEDIUM', 'LOW', 'UNKNOWN')),
  known_at timestamptz not null,
  primary key (user_id, activity_id, feature_key, input_version, protocol_version, context_hash),
  foreign key (user_id, activity_id) references public.activities (user_id, id) on delete cascade
);

create table public.workout_feedback (
  user_id uuid not null,
  activity_id uuid not null,
  version integer not null check (version > 0),
  effort_cr10 numeric check (effort_cr10 between 0 and 10),
  difficulty text,
  talk_test text,
  conditions text,
  concern_flag boolean,
  note text check (length(note) <= 4000),
  known_at timestamptz not null default now(),
  primary key (user_id, activity_id, version),
  foreign key (user_id, activity_id) references public.activities (user_id, id) on delete cascade
);

do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'athlete_settings', 'athlete_policies', 'training_goals', 'routine_refs',
    'integration_accounts', 'source_capabilities', 'sync_runs', 'coverage_manifest',
    'activities', 'activity_sources', 'daily_wellness', 'activity_stream_refs',
    'activity_features', 'workout_feedback'
  ] loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('revoke all on table public.%I from public, anon, authenticated, service_role', table_name);
    execute format('grant select, insert, update, delete on table public.%I to service_role', table_name);
    if table_name <> 'activity_stream_refs' then
      execute format('grant select on table public.%I to authenticated', table_name);
      execute format(
        'create policy owner_read on public.%I for select to authenticated using ((select auth.uid()) = user_id)',
        table_name
      );
    end if;
  end loop;
end
$$;
