create table public.together_assets (
  group_id uuid not null references public.together_groups(id) on delete cascade,
  id uuid not null, author_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('program','template')), revoked_at timestamptz,
  primary key (group_id,id)
);

create table public.together_asset_versions (
  group_id uuid not null, asset_id uuid not null, revision integer not null check (revision > 0),
  draft jsonb not null check (jsonb_typeof(draft) = 'object' and octet_length(draft::text) <= 320000),
  published_at timestamptz not null default now(),
  primary key (group_id,asset_id,revision),
  foreign key (group_id,asset_id) references public.together_assets(group_id,id) on delete cascade
);

create table public.together_program_adoptions (
  group_id uuid not null, asset_id uuid not null, revision integer not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  private_program_id uuid not null, adopted_at timestamptz not null default now(),
  primary key (group_id,asset_id,revision,user_id),
  foreign key (group_id,asset_id,revision) references public.together_asset_versions(group_id,asset_id,revision) on delete cascade
);

create table public.together_league_members (
  group_id uuid not null, user_id uuid not null, epoch uuid not null,
  enabled boolean not null,
  primary key (group_id,user_id),
  foreign key (group_id,user_id) references public.together_memberships(group_id,user_id) on delete cascade
);

create table public.together_league_commitments (
  group_id uuid not null, user_id uuid not null, epoch uuid not null, revision integer not null,
  display_name text not null check (length(btrim(display_name)) between 1 and 40),
  weekly integer not null check (weekly between 1 and 5),
  goal integer not null check (goal between 1 and 20),
  saved_at timestamptz not null default clock_timestamp(),
  primary key (group_id,user_id,epoch,revision),
  foreign key (group_id,user_id) references public.together_memberships(group_id,user_id) on delete cascade
);

create table public.together_league_scores (
  group_id uuid not null, user_id uuid not null, epoch uuid not null, period text not null check (period in ('week','month')),
  starts date not null, formula text not null, revision integer not null,
  evaluated_at timestamptz not null, fingerprint text not null,
  result jsonb not null check (jsonb_typeof(result) = 'object' and octet_length(result::text) <= 512),
  primary key (group_id,user_id,epoch,period,starts,formula,revision),
  foreign key (group_id,user_id) references public.together_memberships(group_id,user_id) on delete cascade
);

do $$
declare
  relation text;
begin
  foreach relation in array array['together_assets','together_asset_versions','together_program_adoptions',
      'together_league_members','together_league_commitments','together_league_scores'] loop
    execute format('alter table public.%I enable row level security',relation);
    execute format('revoke all on table public.%I from public,anon,authenticated,service_role',relation);
    execute format('grant select,insert on table public.%I to service_role',relation);
  end loop;
end;
$$;
grant update on public.together_assets, public.together_league_members to service_role;
grant update (evaluated_at) on public.together_league_scores to service_role;
create index forth_league_workout_window on public.workout_sessions(user_id,started_at,id)
  where status='completed' and gym_workout is not null;

create function public.forth_read_group_assets(p_user_id uuid,p_group_id uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',asset.id,'kind',asset.kind,'mine',asset.author_id = p_user_id,
    'revision',version.revision,'draft',version.draft,'publishedAt',version.published_at,
    'acceptedRevision',adoption.revision,'privateProgramId',adoption.private_program_id)
    order by version.published_at desc,asset.id),'[]'::jsonb)
  from public.together_assets asset
  join public.together_memberships member on member.group_id = asset.group_id and member.user_id = asset.author_id and member.left_at is null
  cross join lateral (
    select * from public.together_asset_versions v where v.group_id = asset.group_id and v.asset_id = asset.id
    order by v.revision desc limit 1
  ) version
  left join lateral (
    select * from public.together_program_adoptions accepted where accepted.group_id = asset.group_id and accepted.asset_id = asset.id
      and accepted.user_id = p_user_id order by accepted.revision desc limit 1
  ) adoption on true
  where asset.group_id = p_group_id and asset.revoked_at is null and exists (
    select from public.together_memberships viewer where viewer.group_id = p_group_id and viewer.user_id = p_user_id and viewer.left_at is null
  );
$$;

create function public.forth_change_group_asset(
  p_user_id uuid,p_group_id uuid,p_asset uuid,p_revision integer,p_action text,p_kind text,p_draft jsonb,p_base_selection integer
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  asset public.together_assets%rowtype;
  latest public.together_asset_versions%rowtype;
  adopter public.together_program_adoptions%rowtype;
  private_id uuid;
  saved jsonb;
  selection_result text;
  current_revision integer;
begin
  perform 1 from public.together_groups where id = p_group_id for update;
  if not found then return '{"status":"unavailable"}'; end if;
  perform 1 from public.together_memberships where group_id = p_group_id and user_id = p_user_id and left_at is null for update;
  if not found then return '{"status":"unavailable"}'; end if;
  select * into asset from public.together_assets where group_id = p_group_id and id = p_asset;
  if p_action = 'publish' then
    if p_kind not in ('program','template') or jsonb_typeof(p_draft) is distinct from 'object'
      or jsonb_path_exists(p_draft,'$.days[*].exercises[*].sets[*].loadKg')
      or jsonb_path_exists(p_draft,'$.days[*].exercises[*].exerciseId ? (@ starts with "custom:")') then return '{"status":"invalid"}'; end if;
    if asset.id is null then
      if p_revision <> 0 then return '{"status":"conflict"}'; end if;
      if (select count(*) from public.together_assets where group_id = p_group_id and revoked_at is null) >= 30 then return '{"status":"limit"}'; end if;
      insert into public.together_assets(group_id,id,author_id,kind) values (p_group_id,p_asset,p_user_id,p_kind);
    elsif asset.author_id <> p_user_id or asset.revoked_at is not null or asset.kind <> p_kind then
      return '{"status":"unavailable"}';
    end if;
    select * into latest from public.together_asset_versions where group_id=p_group_id and asset_id=p_asset order by revision desc limit 1;
    if latest.revision = p_revision + 1 and latest.draft = p_draft then return '{"status":"saved"}'; end if;
    if coalesce(latest.revision,0) <> p_revision then return '{"status":"conflict"}'; end if;
    if latest.revision >= 100 then return '{"status":"limit"}'; end if;
    insert into public.together_asset_versions(group_id,asset_id,revision,draft) values (p_group_id,p_asset,p_revision + 1,p_draft);
    return '{"status":"saved"}';
  end if;
  if asset.id is null then return '{"status":"unavailable"}'; end if;
  if p_action = 'revoke' then
    if not (asset.author_id = p_user_id or exists (select from public.together_groups where id=p_group_id and owner_id=p_user_id))
      then return '{"status":"unavailable"}'; end if;
    update public.together_assets set revoked_at = clock_timestamp() where group_id=p_group_id and id=p_asset and revoked_at is null;
    return '{"status":"saved"}';
  end if;
  if asset.revoked_at is not null or not exists (
    select 1 from public.together_memberships where group_id=p_group_id and user_id=asset.author_id and left_at is null
  ) then return '{"status":"unavailable"}'; end if;
  select * into latest from public.together_asset_versions where group_id=p_group_id and asset_id=p_asset order by revision desc limit 1;
  if p_action = 'copy' and asset.kind = 'template' and latest.revision = p_revision then
    return jsonb_build_object('status','saved','draft',latest.draft);
  end if;
  if asset.kind <> 'program' then return '{"status":"unavailable"}'; end if;
  select * into adopter from public.together_program_adoptions where group_id=p_group_id and asset_id=p_asset and revision=p_revision and user_id=p_user_id;
  if p_action = 'accept' then
    if adopter.private_program_id is not null then return '{"status":"saved"}'; end if;
    if latest.revision is distinct from p_revision then return '{"status":"conflict"}'; end if;
    private_id := gen_random_uuid();
    saved := public.forth_save_strength_program(p_user_id,private_id,gen_random_uuid(),0,latest.draft);
    if saved->>'status' <> 'saved' then return saved; end if;
    insert into public.together_program_adoptions(group_id,asset_id,revision,user_id,private_program_id)
      values(p_group_id,p_asset,p_revision,p_user_id,private_id);
    return '{"status":"saved"}';
  end if;
  if p_action = 'activate' and adopter.private_program_id is not null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text,2026122602));
    if exists (select from public.workout_sessions where user_id=p_user_id and status='active' and gym_workout is not null)
      then return '{"status":"active"}'; end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text,2026122713));
    select max(revision) into current_revision from public.strength_program_versions
      where user_id=p_user_id and program_id=adopter.private_program_id;
    selection_result := public.forth_select_strength_rotation(p_user_id,adopter.private_program_id,current_revision,p_base_selection);
    return jsonb_build_object('status',case when selection_result = 'selected' then 'saved' else selection_result end);
  end if;
  return '{"status":"conflict"}';
end;
$$;

create function public.forth_change_league_membership(
  p_user_id uuid,p_group_id uuid,p_enabled boolean,p_name text,p_weekly integer,p_goal integer
) returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  config public.together_league_members%rowtype;
  previous public.together_league_commitments%rowtype;
begin
  perform 1 from public.together_groups where id=p_group_id for update;
  perform 1 from public.together_memberships where group_id=p_group_id and user_id=p_user_id and left_at is null for update;
  if not found then return false; end if;
  if not p_enabled then
    update public.together_league_members set enabled=false where group_id=p_group_id and user_id=p_user_id;
    return true;
  end if;
  if p_name is null or length(btrim(p_name)) not between 1 and 40 or p_weekly not between 1 and 5 or p_goal not between 1 and 20 then return false; end if;
  select * into config from public.together_league_members where group_id=p_group_id and user_id=p_user_id;
  if config.enabled is distinct from true then
    if (select count(*) from public.together_league_members where group_id=p_group_id and enabled) >= 30 then return false; end if;
    insert into public.together_league_members(group_id,user_id,epoch,enabled)
      values(p_group_id,p_user_id,gen_random_uuid(),true)
      on conflict(group_id,user_id) do update set epoch=excluded.epoch,enabled=true returning * into config;
  end if;
  select * into previous from public.together_league_commitments where group_id=p_group_id and user_id=p_user_id and epoch=config.epoch
    order by revision desc limit 1;
  if (previous.display_name,previous.weekly,previous.goal) is not distinct from (btrim(p_name),p_weekly,p_goal) then return true; end if;
  insert into public.together_league_commitments(group_id,user_id,epoch,revision,display_name,weekly,goal)
    values(p_group_id,p_user_id,config.epoch,coalesce(previous.revision,0)+1,btrim(p_name),p_weekly,p_goal);
  return true;
end;
$$;

create function public.forth_league_workouts(p_owner uuid,p_from date,p_until date,p_baseline boolean)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(body order by started_at,id),'[]'::jsonb) from (
    select distinct on ((w.started_at at time zone 'UTC')::date) w.id,w.started_at,
      jsonb_build_object('id',w.id,'revision',chosen.body->'revision','status',chosen.body->'status',
        'started_at',chosen.body->'started_at','finished_at',chosen.body->'finished_at','time_zone',chosen.body->'time_zone',
        'gym_workout',chosen.body->'gym_workout','gym_sets',chosen.body->'gym_sets',
        'gym_finish',chosen.body->'gym_finish','gym_adjustments',chosen.body->'gym_adjustments') as body
    from public.workout_sessions w
    cross join lateral (
      select to_jsonb(w) as body where not p_baseline
      union all
      select snapshot from (
        select r.snapshot from public.workout_session_revisions r
        where p_baseline and r.user_id=w.user_id and r.session_id=w.id and r.recorded_at < p_until::timestamp at time zone 'UTC'
        order by r.revision desc limit 1
      ) frozen
    ) chosen
    where w.user_id=p_owner and w.status='completed' and w.gym_workout is not null
      and w.started_at >= p_from::timestamp at time zone 'UTC'
      and w.started_at < p_until::timestamp at time zone 'UTC'
      and chosen.body->>'status' = 'completed' and chosen.body->>'gym_workout' is not null
      and jsonb_typeof(chosen.body->'gym_sets')='array' and jsonb_array_length(chosen.body->'gym_sets') between 1 and 120
      and (chosen.body->>'finished_at')::timestamptz <= statement_timestamp()
      and (not p_baseline or (chosen.body->>'finished_at')::timestamptz < p_until::timestamp at time zone 'UTC')
      and (p_baseline or chosen.body->>'gym_finish'='advanced')
    order by (w.started_at at time zone 'UTC')::date,w.started_at,w.id limit 31
  ) eligible;
$$;

create function public.forth_read_league_evidence(p_user_id uuid,p_group_id uuid,p_from date,p_start date,p_end date)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('asOf',statement_timestamp(),'members',coalesce(jsonb_agg(jsonb_build_object(
    'userId',active.user_id,'epoch',active.epoch,'name',newest.display_name,'commitment',eligible.config,
    'preferences',case when active.user_id=p_user_id then jsonb_build_object('name',newest.display_name,'weekly',newest.weekly,'goal',newest.goal) end,
    'baseline',case when eligible.config is not null then public.forth_league_workouts(active.user_id,p_from,p_start,true) else '[]'::jsonb end,
    'work',case when eligible.config is not null then public.forth_league_workouts(active.user_id,p_start,p_end,false) else '[]'::jsonb end
  ) order by active.user_id),'[]'::jsonb))
  from public.together_league_members active
  join public.together_memberships membership on membership.group_id=active.group_id and membership.user_id=active.user_id and membership.left_at is null
  cross join lateral (
    select * from public.together_league_commitments where group_id=active.group_id and user_id=active.user_id and epoch=active.epoch
    order by revision desc limit 1
  ) newest
  left join lateral (
    select jsonb_build_object('weekly',weekly,'goal',goal,'revision',revision) as config from public.together_league_commitments
    where group_id=active.group_id and user_id=active.user_id and epoch=active.epoch and saved_at < p_start::timestamp at time zone 'UTC'
      and membership.joined_at < p_start::timestamp at time zone 'UTC'
    order by revision desc limit 1
  ) eligible on true
  where p_start-p_from between 7 and 28 and p_end-p_start between 7 and 31
    and active.group_id=p_group_id and active.enabled and exists (
      select from public.together_memberships viewer where viewer.group_id=p_group_id and viewer.user_id=p_user_id and viewer.left_at is null
    );
$$;

create function public.forth_publish_league_board(
  p_user_id uuid,p_group_id uuid,p_period text,p_start date,p_formula text,p_evaluated timestamptz,p_scores jsonb
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  candidate jsonb;
  member public.together_league_members%rowtype;
  previous public.together_league_scores%rowtype;
begin
  perform 1 from public.together_groups where id=p_group_id for update;
  if not exists (select from public.together_memberships where group_id=p_group_id and user_id=p_user_id and left_at is null) then return '[]'; end if;
  for candidate in select value from jsonb_array_elements(p_scores) loop
    select * into member from public.together_league_members league where league.group_id=p_group_id
      and league.user_id=(candidate->>'userId')::uuid and league.epoch=(candidate->>'epoch')::uuid and league.enabled
      and exists (select from public.together_memberships where group_id=p_group_id and user_id=league.user_id and left_at is null);
    if not found then continue; end if;
    select * into previous from public.together_league_scores score where score.group_id=p_group_id
      and score.user_id=member.user_id and score.epoch=member.epoch and score.period=p_period
      and score.starts=p_start and score.formula=p_formula order by revision desc limit 1;
    if previous.evaluated_at > p_evaluated then continue; end if;
    if previous.fingerprint = candidate->>'fingerprint' then
      update public.together_league_scores set evaluated_at=p_evaluated where
        (group_id,user_id,epoch,period,starts,formula,revision) =
        (previous.group_id,previous.user_id,previous.epoch,previous.period,previous.starts,previous.formula,previous.revision);
      continue;
    end if;
    insert into public.together_league_scores(group_id,user_id,epoch,period,starts,formula,revision,evaluated_at,fingerprint,result)
      values(p_group_id,member.user_id,member.epoch,p_period,p_start,p_formula,coalesce(previous.revision,0)+1,
        p_evaluated,candidate->>'fingerprint',candidate->'result');
  end loop;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id',league.epoch,'name',config.display_name,'mine',league.user_id=p_user_id)
      || coalesce(score.result,'{"status":"Calibrating"}'::jsonb) order by league.epoch)
    from public.together_league_members league
    join public.together_memberships m on m.group_id=league.group_id and m.user_id=league.user_id and m.left_at is null
    cross join lateral (
      select display_name from public.together_league_commitments
      where group_id=league.group_id and user_id=league.user_id and epoch=league.epoch order by revision desc limit 1
    ) config
    left join lateral (
      select result from public.together_league_scores where group_id=league.group_id and user_id=league.user_id
        and epoch=league.epoch and period=p_period and starts=p_start and formula=p_formula order by revision desc limit 1
    ) score on true
    where league.group_id=p_group_id and league.enabled
  ),'[]'::jsonb);
end;
$$;

create function public.forth_revoke_departing_together_access()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  update public.together_assets set revoked_at=clock_timestamp() where group_id=new.group_id and author_id=new.user_id and revoked_at is null;
  update public.together_league_members set enabled=false where group_id=new.group_id and user_id=new.user_id;
  return new;
end;
$$;
create trigger forth_revoke_departing_together_access after update of left_at on public.together_memberships
for each row when (old.left_at is null and new.left_at is not null) execute function public.forth_revoke_departing_together_access();

revoke all on function public.forth_read_group_assets(uuid,uuid),
  public.forth_change_group_asset(uuid,uuid,uuid,integer,text,text,jsonb,integer),
  public.forth_change_league_membership(uuid,uuid,boolean,text,integer,integer),
  public.forth_league_workouts(uuid,date,date,boolean),
  public.forth_read_league_evidence(uuid,uuid,date,date,date),
  public.forth_publish_league_board(uuid,uuid,text,date,text,timestamptz,jsonb),
  public.forth_revoke_departing_together_access() from public,anon,authenticated,service_role;
grant execute on function public.forth_read_group_assets(uuid,uuid),
  public.forth_change_group_asset(uuid,uuid,uuid,integer,text,text,jsonb,integer),
  public.forth_change_league_membership(uuid,uuid,boolean,text,integer,integer),
  public.forth_league_workouts(uuid,date,date,boolean),
  public.forth_read_league_evidence(uuid,uuid,date,date,date),
  public.forth_publish_league_board(uuid,uuid,text,date,text,timestamptz,jsonb) to service_role;
