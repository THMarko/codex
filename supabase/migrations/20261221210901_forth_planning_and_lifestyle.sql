-- Calendar, approved plan history and export bookkeeping share owner-scoped keys.
create table public.schedule_rules (
  user_id uuid not null references auth.users (id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  version integer not null check (version > 0),
  rule_type text not null check (rule_type in ('availability', 'folk_dance', 'personal')),
  recurrence jsonb not null check (jsonb_typeof(recurrence) = 'object'),
  effective_from date not null,
  effective_until date,
  primary key (user_id, id, version),
  check (effective_until is null or effective_until >= effective_from)
);

create table public.schedule_exceptions (
  user_id uuid not null,
  rule_id uuid not null,
  rule_version integer not null,
  local_date date not null,
  action text not null check (action in ('skip', 'replace')),
  replacement jsonb check (jsonb_typeof(replacement) = 'object'),
  primary key (user_id, rule_id, rule_version, local_date),
  foreign key (user_id, rule_id, rule_version) references public.schedule_rules (user_id, id, version) on delete cascade,
  check ((action = 'replace') = (replacement is not null))
);

create table public.personal_events (
  user_id uuid not null references auth.users (id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  title text not null check (length(trim(title)) between 1 and 200),
  event_type text not null check (event_type in ('folk_dance', 'personal')),
  local_date date not null,
  end_date date,
  start_time_local time,
  end_time_local time,
  cancelled_at timestamptz,
  primary key (user_id, id),
  check (end_date is null or end_date >= local_date),
  check (end_date > local_date or start_time_local is null or end_time_local is null or end_time_local > start_time_local)
);
create index personal_events_date_idx on public.personal_events (user_id, local_date);

create table public.macrocycles (
  user_id uuid not null references auth.users (id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  forecast_version text not null,
  starts_on date not null,
  ends_before date not null,
  strategy jsonb not null check (jsonb_typeof(strategy) = 'object'),
  known_at timestamptz not null,
  primary key (user_id, id),
  check (ends_before > starts_on)
);

create table public.mesocycles (
  user_id uuid not null,
  macrocycle_id uuid not null,
  ordinal integer not null check (ordinal > 0),
  phase text not null,
  starts_on date not null,
  ends_before date not null,
  budget jsonb not null check (jsonb_typeof(budget) = 'object'),
  primary key (user_id, macrocycle_id, ordinal),
  foreign key (user_id, macrocycle_id) references public.macrocycles (user_id, id) on delete cascade,
  check (ends_before > starts_on)
);

create table public.workout_templates (
  template_id text not null,
  version text not null,
  definition jsonb not null check (jsonb_typeof(definition) = 'object'),
  status text not null check (status in ('draft', 'approved', 'retired')),
  primary key (template_id, version)
);
alter table public.workout_templates enable row level security;
revoke all on table public.workout_templates from public, anon, authenticated, service_role;
grant select, insert, update, delete on table public.workout_templates to service_role;

create table public.plan_revisions (
  user_id uuid not null references auth.users (id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  base_revision_id uuid,
  policy_id uuid,
  engine_version text not null check (length(engine_version) between 1 and 100),
  config_version text,
  input_fingerprint text not null check (input_fingerprint ~ '^[0-9a-f]{64}$'),
  starts_on date not null,
  ends_before date not null,
  status text not null check (status in ('draft', 'published', 'rejected', 'superseded')),
  is_active boolean not null default false,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (user_id, id),
  foreign key (user_id, base_revision_id) references public.plan_revisions (user_id, id),
  foreign key (user_id, policy_id) references public.athlete_policies (user_id, id),
  check (ends_before - starts_on between 1 and 28),
  check (base_revision_id is distinct from id),
  check ((status in ('published', 'superseded')) = (approved_at is not null)),
  check (not is_active or status = 'published')
);
create unique index plan_revisions_active_idx on public.plan_revisions (user_id) where is_active;

create table public.plan_session_versions (
  user_id uuid not null,
  revision_id uuid not null,
  logical_session_id uuid not null,
  local_date date not null,
  start_time_local time,
  sport public.forth_sport not null,
  title text not null check (length(trim(title)) between 1 and 200),
  workout jsonb not null check (jsonb_typeof(workout) = 'object'),
  status text not null default 'scheduled' check (status in ('scheduled', 'skipped', 'cancelled')),
  primary key (user_id, revision_id, logical_session_id),
  foreign key (user_id, revision_id) references public.plan_revisions (user_id, id) on delete cascade
);
create index plan_sessions_date_idx on public.plan_session_versions (user_id, revision_id, local_date);

create table public.external_session_links (
  user_id uuid not null,
  provider text not null check (provider = 'intervals_icu'),
  logical_session_id uuid not null,
  external_id text not null,
  remote_id text check (length(remote_id) between 1 and 256),
  last_pushed_revision_id uuid not null,
  state text not null check (state in ('pending', 'exported', 'failed', 'local_only')),
  updated_at timestamptz not null default now(),
  primary key (user_id, provider, logical_session_id),
  unique (user_id, provider, external_id),
  foreign key (user_id, provider) references public.integration_accounts (user_id, provider) on delete cascade,
  foreign key (user_id, last_pushed_revision_id, logical_session_id)
    references public.plan_session_versions (user_id, revision_id, logical_session_id) on delete cascade,
  check (external_id = 'FORTH:' || logical_session_id::text),
  check (state <> 'exported' or remote_id is not null)
);

create table public.activity_matches (
  user_id uuid not null,
  activity_id uuid not null,
  revision_id uuid not null,
  logical_session_id uuid not null,
  version integer not null check (version > 0),
  source text not null check (source in ('automatic', 'manual')),
  confidence real not null check (confidence between 0 and 1),
  is_current boolean not null,
  known_at timestamptz not null,
  primary key (user_id, activity_id, version),
  foreign key (user_id, activity_id) references public.activities (user_id, id) on delete cascade,
  foreign key (user_id, revision_id, logical_session_id)
    references public.plan_session_versions (user_id, revision_id, logical_session_id) on delete cascade
);
create unique index activity_matches_current_activity_idx on public.activity_matches (user_id, activity_id) where is_current;
create unique index activity_matches_current_session_idx on public.activity_matches (user_id, logical_session_id) where is_current;

create table public.workout_analysis (
  user_id uuid not null,
  activity_id uuid not null,
  activity_version integer not null check (activity_version > 0),
  match_version integer,
  algorithm_version text not null,
  fingerprint text not null check (fingerprint ~ '^[0-9a-f]{64}$'),
  analysis jsonb not null check (jsonb_typeof(analysis) = 'object'),
  known_at timestamptz not null,
  primary key (user_id, activity_id, algorithm_version, fingerprint),
  foreign key (user_id, activity_id) references public.activities (user_id, id) on delete cascade,
  foreign key (user_id, activity_id, match_version) references public.activity_matches (user_id, activity_id, version) on delete cascade
);

create table public.habits (
  user_id uuid not null references auth.users (id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 150),
  weekly_goal_days integer check (weekly_goal_days between 1 and 7),
  reminder_time time,
  archived_at timestamptz,
  primary key (user_id, id)
);

create table public.habit_checkins (
  user_id uuid not null,
  habit_id uuid not null,
  local_date date not null,
  completed boolean not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, habit_id, local_date),
  foreign key (user_id, habit_id) references public.habits (user_id, id) on delete cascade
);
create index habit_checkins_date_idx on public.habit_checkins (user_id, local_date);

create table public.supplements (
  user_id uuid not null references auth.users (id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 150),
  reminder_time time,
  archived_at timestamptz,
  primary key (user_id, id)
);

create table public.supplement_checkins (
  user_id uuid not null,
  supplement_id uuid not null,
  local_date date not null,
  taken boolean not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, supplement_id, local_date),
  foreign key (user_id, supplement_id) references public.supplements (user_id, id) on delete cascade
);
create index supplement_checkins_date_idx on public.supplement_checkins (user_id, local_date);

do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'schedule_rules', 'schedule_exceptions', 'personal_events', 'macrocycles', 'mesocycles',
    'plan_revisions', 'plan_session_versions', 'external_session_links', 'activity_matches',
    'workout_analysis', 'habits', 'habit_checkins', 'supplements', 'supplement_checkins'
  ] loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('revoke all on table public.%I from public, anon, authenticated, service_role', table_name);
    execute format('grant select, insert, update, delete on table public.%I to service_role', table_name);
    execute format('grant select on table public.%I to authenticated', table_name);
    execute format(
      'create policy owner_read on public.%I for select to authenticated using ((select auth.uid()) = user_id)',
      table_name
    );
  end loop;
end
$$;
