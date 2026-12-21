-- Versioned Engine 2.0 evidence, outcomes and server-owned jobs.
create table public.anchor_versions (
  user_id uuid not null references auth.users (id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  feature_group text not null,
  protocol_version text not null,
  lower_speed_mps public.forth_positive,
  upper_speed_mps public.forth_positive,
  confidence real not null check (confidence between 0 and 1),
  evidence jsonb not null check (jsonb_typeof(evidence) = 'array'),
  is_active boolean not null default false,
  approved_at timestamptz,
  known_at timestamptz not null,
  primary key (user_id, id),
  check ((lower_speed_mps is null) = (upper_speed_mps is null)),
  check (upper_speed_mps >= lower_speed_mps),
  check (not is_active or (approved_at is not null and lower_speed_mps is not null))
);
create unique index anchor_versions_active_idx on public.anchor_versions (user_id, feature_group, protocol_version) where is_active;

create table public.trend_evaluations (
  user_id uuid not null references auth.users (id) on delete cascade,
  feature_key text not null,
  protocol_version text not null,
  fingerprint text not null check (fingerprint ~ '^[0-9a-f]{64}$'),
  cutoff timestamptz not null,
  sample_count integer not null check (sample_count >= 0),
  metrics jsonb not null check (jsonb_typeof(metrics) = 'object'),
  primary key (user_id, feature_key, protocol_version, fingerprint)
);

create table public.day_loads (
  user_id uuid not null references auth.users (id) on delete cascade,
  local_date date not null,
  protocol_version text not null,
  actual jsonb check (jsonb_typeof(actual) = 'object'),
  planned jsonb check (jsonb_typeof(planned) = 'object'),
  coverage text not null check (coverage in ('KNOWN_ACTIVITY', 'CONFIRMED_REST', 'UNKNOWN', 'PARTIAL', 'PROVIDER_RESTRICTED')),
  known_at timestamptz not null,
  primary key (user_id, local_date, protocol_version)
);

create table public.recovery_snapshots (
  user_id uuid not null references auth.users (id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  local_date date not null,
  protocol_version text not null,
  recovery jsonb not null check (jsonb_typeof(recovery) = 'object'),
  known_at timestamptz not null,
  primary key (user_id, id),
  unique (user_id, local_date, protocol_version, known_at)
);

create table public.active_restrictions (
  user_id uuid not null references auth.users (id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  reason_code text not null,
  effective_at timestamptz not null,
  review_at timestamptz,
  released_at timestamptz,
  primary key (user_id, id),
  check (review_at is null or review_at >= effective_at),
  check (released_at is null or released_at >= effective_at)
);
create index active_restrictions_open_idx on public.active_restrictions (user_id, effective_at) where released_at is null;

create table public.engine_runs (
  user_id uuid not null references auth.users (id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  base_revision_id uuid,
  engine_version text not null,
  config_version text not null,
  trigger_code text not null,
  cutoff timestamptz not null,
  known_at timestamptz not null,
  input_fingerprint text not null check (input_fingerprint ~ '^[0-9a-f]{64}$'),
  status text not null check (status in ('running', 'completed', 'failed')),
  primary key (user_id, id),
  unique (user_id, engine_version, config_version, trigger_code, input_fingerprint),
  foreign key (user_id, base_revision_id) references public.plan_revisions (user_id, id),
  check (cutoff <= known_at)
);

create table public.decisions (
  user_id uuid not null,
  id uuid not null default gen_random_uuid(),
  engine_run_id uuid not null,
  revision_id uuid,
  classification text not null check (classification in ('AUTO', 'REVIEW', 'BLOCK')),
  status text not null check (status in ('pending', 'approved', 'rejected', 'superseded', 'blocked')),
  effective_date date not null,
  known_at timestamptz not null,
  diff jsonb not null check (jsonb_typeof(diff) = 'object'),
  primary key (user_id, id),
  foreign key (user_id, engine_run_id) references public.engine_runs (user_id, id) on delete cascade,
  foreign key (user_id, revision_id) references public.plan_revisions (user_id, id)
);

create table public.insight_records (
  user_id uuid not null,
  id uuid not null default gen_random_uuid(),
  engine_run_id uuid not null,
  feature_key text not null,
  reason_codes text[] not null,
  insight jsonb not null check (jsonb_typeof(insight) = 'object'),
  cutoff timestamptz not null,
  primary key (user_id, id),
  foreign key (user_id, engine_run_id) references public.engine_runs (user_id, id) on delete cascade
);
create index insight_records_recent_idx on public.insight_records (user_id, cutoff desc);

create table public.score_snapshots (
  user_id uuid not null,
  engine_run_id uuid not null,
  local_date date not null,
  protocol_version text not null,
  value real check (value between 0 and 100),
  components jsonb not null check (jsonb_typeof(components) = 'object'),
  cutoff timestamptz not null,
  primary key (user_id, local_date, protocol_version, cutoff),
  foreign key (user_id, engine_run_id) references public.engine_runs (user_id, id) on delete cascade
);

create table public.outbox_jobs (
  user_id uuid not null references auth.users (id) on delete cascade,
  job_key text not null,
  kind text not null,
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  due_at timestamptz not null,
  lease_until timestamptz,
  attempts integer not null default 0 check (attempts >= 0),
  status text not null check (status in ('pending', 'running', 'completed', 'failed', 'cancelled')),
  error_code text check (error_code ~ '^[A-Z][A-Z0-9_]{0,63}$'),
  primary key (user_id, job_key)
);
create index outbox_jobs_due_idx on public.outbox_jobs (due_at) where status = 'pending';

create table public.mutation_receipts (
  user_id uuid not null references auth.users (id) on delete cascade,
  mutation_id uuid not null,
  kind text not null,
  result jsonb not null check (jsonb_typeof(result) = 'object'),
  created_at timestamptz not null default now(),
  primary key (user_id, mutation_id)
);

do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'anchor_versions', 'trend_evaluations', 'day_loads', 'recovery_snapshots',
    'active_restrictions', 'engine_runs', 'decisions', 'insight_records',
    'score_snapshots', 'outbox_jobs', 'mutation_receipts'
  ] loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('revoke all on table public.%I from public, anon, authenticated, service_role', table_name);
    execute format('grant select, insert, update, delete on table public.%I to service_role', table_name);
    if table_name <> 'outbox_jobs' then
      execute format('grant select on table public.%I to authenticated', table_name);
      execute format(
        'create policy owner_read on public.%I for select to authenticated using ((select auth.uid()) = user_id)',
        table_name
      );
    end if;
  end loop;
end
$$;
