create unique index integration_accounts_unique_verified_athlete
  on public.integration_accounts(provider,athlete_external_id) where athlete_external_id is not null;
create index gym_sessions_pair_start on public.workout_sessions(user_id,started_at)
  where status='completed' and gym_workout is not null;
create index gym_activities_pair_start on public.activities(user_id,started_at)
  where sport='STRENGTH' and dedupe_status='distinct';

create table public.intervals_oauth_attempts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  state_digest text not null unique check (state_digest ~ '^[0-9a-f]{64}$'),
  verifier text not null check (length(verifier) between 43 and 128),
  scopes text[] not null, expires_at timestamptz not null, claimed boolean not null default false
);
create table public.intervals_oauth_grants (
  user_id uuid primary key references auth.users(id) on delete cascade,
  athlete_id text not null unique, scopes text[] not null,
  sealed_token text not null check (length(sealed_token) between 32 and 2048),
  connected_at timestamptz not null default now()
);
alter table public.intervals_oauth_attempts enable row level security;
alter table public.intervals_oauth_grants enable row level security;
revoke all on public.intervals_oauth_attempts,public.intervals_oauth_grants from public,anon,authenticated,service_role;
grant select,insert,update,delete on public.intervals_oauth_attempts,public.intervals_oauth_grants to service_role;

create function public.forth_begin_intervals_oauth(p_user_id uuid,p_state text,p_verifier text,p_scopes text[])
returns void language sql security invoker set search_path = '' as $$
  insert into public.intervals_oauth_attempts(user_id,state_digest,verifier,scopes,expires_at)
  values(p_user_id,p_state,p_verifier,p_scopes,now()+interval '10 minutes')
  on conflict(user_id) do update set state_digest=excluded.state_digest,verifier=excluded.verifier,
    scopes=excluded.scopes,expires_at=excluded.expires_at,claimed=false;
$$;

create function public.forth_claim_intervals_oauth(p_user_id uuid,p_state text)
returns jsonb language sql security invoker set search_path = '' as $$
  update public.intervals_oauth_attempts set claimed=true
  where user_id=p_user_id and state_digest=p_state and not claimed and expires_at>now()
  returning jsonb_build_object('verifier',verifier,'scopes',scopes);
$$;

create function public.forth_read_intervals_grant(p_user_id uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('athlete',athlete_id,'sealed',sealed_token,'scopes',scopes)
  from public.intervals_oauth_grants where user_id=p_user_id;
$$;

create function public.forth_save_intervals_grant(p_user_id uuid,p_state text,p_athlete text,p_sealed text,p_scopes text[])
returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  bound text;
  saved uuid;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text,2026122816));
  delete from public.intervals_oauth_attempts where user_id=p_user_id and state_digest=p_state and claimed
    and expires_at>now() and scopes @> p_scopes returning user_id into saved;
  if saved is null or not ('ACTIVITY:READ'=any(p_scopes)) then return false; end if;
  select athlete_external_id into bound from public.integration_accounts where user_id=p_user_id and provider='intervals_icu';
  if bound is not null and bound <> p_athlete then return false; end if;
  begin
    insert into public.intervals_oauth_grants(user_id,athlete_id,sealed_token,scopes) values(p_user_id,p_athlete,p_sealed,p_scopes)
    on conflict(user_id) do update set sealed_token=excluded.sealed_token,scopes=excluded.scopes,connected_at=now()
      where intervals_oauth_grants.athlete_id=excluded.athlete_id
    returning user_id into saved;
    if saved is null then return false; end if;
    insert into public.integration_accounts(user_id,provider,athlete_external_id,state)
    values(p_user_id,'intervals_icu',p_athlete,'enabled')
    on conflict(user_id,provider) do update set athlete_external_id=excluded.athlete_external_id,state='enabled',
      export_enabled=false,retry_after=null;
  exception when unique_violation then
    return false;
  end;
  return true;
end;
$$;

create function public.forth_pause_intervals(p_user_id uuid,p_resume_legacy boolean)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  removed public.intervals_oauth_grants%rowtype;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text,2026122816));
  if p_resume_legacy and exists(select from public.intervals_oauth_grants where user_id=p_user_id) then return '{"blocked":true}'; end if;
  if not p_resume_legacy then
    delete from public.intervals_oauth_attempts where user_id=p_user_id;
    delete from public.intervals_oauth_grants where user_id=p_user_id returning * into removed;
  end if;
  insert into public.integration_accounts(user_id,provider,state)
  values(p_user_id,'intervals_icu',case when p_resume_legacy then 'enabled' else 'disabled' end)
  on conflict(user_id,provider) do update set state=excluded.state,export_enabled=false;
  if not p_resume_legacy then
    update public.sync_runs set status='expired',finished_at=now(),error_code='INTERVALS_DISCONNECTED'
      where user_id=p_user_id and provider='intervals_icu' and status='running';
  end if;
  return jsonb_build_object('athlete',removed.athlete_id,'sealed',removed.sealed_token);
end;
$$;

create table public.gym_activity_pairs (
  user_id uuid not null, session_id uuid not null, activity_id uuid not null,
  workout_revision integer not null, activity_version integer not null,
  origin text not null check (origin in ('automatic','manual')),
  active boolean not null, decided_at timestamptz not null default now(),
  primary key (user_id,session_id,activity_id),
  foreign key (user_id,session_id) references public.workout_sessions(user_id,id) on delete cascade,
  foreign key (user_id,activity_id) references public.activities(user_id,id) on delete cascade
);
create unique index gym_active_pair_session on public.gym_activity_pairs(user_id,session_id) where active;
create unique index gym_active_pair_activity on public.gym_activity_pairs(user_id,activity_id) where active;
alter table public.gym_activity_pairs enable row level security;
revoke all on public.gym_activity_pairs from public,anon,authenticated,service_role;
grant select on public.gym_activity_pairs to authenticated;
grant select,insert,update on public.gym_activity_pairs to service_role;
create policy gym_pairs_own on public.gym_activity_pairs for select to authenticated using ((select auth.uid())=user_id);

create function public.forth_change_gym_activity_pair(
  p_user_id uuid,p_session uuid,p_activity uuid,p_workout_revision integer,p_activity_version integer,p_action text
) returns text language plpgsql security invoker set search_path = '' as $$
declare
  recorded public.workout_sessions%rowtype;
  wearable public.activities%rowtype;
  linked public.gym_activity_pairs%rowtype;
  gym_seconds double precision;
  overlap_seconds double precision;
  clock_difference double precision;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text,2026122817));
  select * into linked from public.gym_activity_pairs where user_id=p_user_id and session_id=p_session and activity_id=p_activity;
  if p_action='unlink' then
    if linked.session_id is null then return 'unavailable'; end if;
    update public.gym_activity_pairs set active=false,origin='manual',decided_at=now()
      where user_id=p_user_id and session_id=p_session and activity_id=p_activity and active;
    return 'saved';
  end if;
  if p_action not in ('manual','automatic') then return 'unavailable'; end if;
  if linked.active then return 'saved'; end if;
  if linked.session_id is not null and p_action='automatic' then return 'conflict'; end if;
  select * into recorded from public.workout_sessions where user_id=p_user_id and id=p_session and status='completed'
    and gym_workout is not null and jsonb_array_length(gym_sets)>0 for share;
  if not found or recorded.revision is distinct from p_workout_revision then return 'conflict'; end if;
  select * into wearable from public.activities where user_id=p_user_id and id=p_activity and sport='STRENGTH'
    and dedupe_status='distinct' and started_at is not null and elapsed_s between 120 and 21600 for share;
  if not found or wearable.version is distinct from p_activity_version or not exists(
    select from public.activity_sources where user_id=p_user_id and activity_id=p_activity and provider='intervals_icu'
      and provider_deleted_at is null
  ) then return 'conflict'; end if;
  gym_seconds:=extract(epoch from recorded.finished_at-recorded.started_at);
  clock_difference:=abs(extract(epoch from recorded.started_at-wearable.started_at));
  overlap_seconds:=extract(epoch from least(recorded.finished_at,wearable.started_at+wearable.elapsed_s*interval '1 second')
    - greatest(recorded.started_at,wearable.started_at));
  if gym_seconds not between 120 and 21600 or clock_difference>1800 or overlap_seconds<greatest(gym_seconds,wearable.elapsed_s)*0.45
    then return 'unavailable'; end if;
  if p_action='automatic' and (clock_difference>480 or abs(gym_seconds-wearable.elapsed_s)>greatest(180,gym_seconds*0.22)
    or overlap_seconds<greatest(gym_seconds,wearable.elapsed_s)*0.78) then return 'unavailable'; end if;
  if p_action='automatic' and (
    exists (
      select from public.activities rival
      where rival.user_id=p_user_id and rival.id<>p_activity and rival.sport='STRENGTH' and rival.dedupe_status='distinct'
        and rival.started_at between recorded.started_at-interval '30 minutes' and recorded.started_at+interval '30 minutes'
        and rival.elapsed_s between 120 and 21600
        and extract(epoch from least(recorded.finished_at,rival.started_at+rival.elapsed_s*interval '1 second')
            - greatest(recorded.started_at,rival.started_at))>=greatest(gym_seconds,rival.elapsed_s)*0.45
        and exists (select from public.activity_sources s where s.user_id=p_user_id and s.activity_id=rival.id
          and s.provider='intervals_icu' and s.provider_deleted_at is null)
        and not exists (select from public.gym_activity_pairs p where p.user_id=p_user_id and p.active and p.activity_id=rival.id)
    ) or exists (
      select from public.workout_sessions rival
      where rival.user_id=p_user_id and rival.id<>p_session and rival.status='completed' and rival.gym_workout is not null
        and jsonb_array_length(rival.gym_sets)>0
        and rival.started_at between wearable.started_at-interval '30 minutes' and wearable.started_at+interval '30 minutes'
        and extract(epoch from rival.finished_at-rival.started_at) between 120 and 21600
        and extract(epoch from least(rival.finished_at,wearable.started_at+wearable.elapsed_s*interval '1 second')
            - greatest(rival.started_at,wearable.started_at))
          >= greatest(extract(epoch from rival.finished_at-rival.started_at),wearable.elapsed_s)*0.45
        and not exists (select from public.gym_activity_pairs p where p.user_id=p_user_id and p.active and p.session_id=rival.id)
    )
  ) then return 'conflict'; end if;
  if exists(select from public.gym_activity_pairs where user_id=p_user_id and active and (session_id=p_session or activity_id=p_activity))
    then return 'conflict'; end if;
  insert into public.gym_activity_pairs(user_id,session_id,activity_id,workout_revision,activity_version,origin,active)
    values(p_user_id,p_session,p_activity,p_workout_revision,p_activity_version,p_action,true)
  on conflict(user_id,session_id,activity_id) do update set active=true,workout_revision=excluded.workout_revision,
    activity_version=excluded.activity_version,origin=excluded.origin,decided_at=now();
  return 'saved';
end;
$$;

revoke all on function public.forth_begin_intervals_oauth(uuid,text,text,text[]),public.forth_claim_intervals_oauth(uuid,text),
  public.forth_read_intervals_grant(uuid),public.forth_save_intervals_grant(uuid,text,text,text,text[]),
  public.forth_pause_intervals(uuid,boolean),public.forth_change_gym_activity_pair(uuid,uuid,uuid,integer,integer,text)
  from public,anon,authenticated,service_role;
grant execute on function public.forth_begin_intervals_oauth(uuid,text,text,text[]),public.forth_claim_intervals_oauth(uuid,text),
  public.forth_read_intervals_grant(uuid),public.forth_save_intervals_grant(uuid,text,text,text,text[]),
  public.forth_pause_intervals(uuid,boolean),public.forth_change_gym_activity_pair(uuid,uuid,uuid,integer,integer,text)
  to service_role;
