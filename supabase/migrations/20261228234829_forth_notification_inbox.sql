create table public.forth_notification_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  revision integer not null check (revision > 0),
  enabled_since jsonb not null default '{}',
  quiet_start time not null default '22:00',
  quiet_end time not null default '07:00',
  reminder_time time not null default '18:00'
);

create table public.forth_notification_inbox (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  event_key text not null,
  kind text not null check (kind in ('workout','together','program','reminder','supplements')),
  occurred_at timestamptz not null,
  group_id uuid,
  actor_id uuid,
  source_id uuid,
  event_day date,
  notified_at timestamptz,
  read_at timestamptz,
  primary key (user_id,id),
  unique (user_id,event_key)
);
create index forth_notification_recent on public.forth_notification_inbox(user_id,occurred_at desc);
create index forth_notification_delivery on public.forth_notification_inbox(user_id,notified_at desc)
  where notified_at is not null;
create index forth_completed_workout_notice on public.workout_sessions(user_id,finished_at desc)
  where status='completed' and gym_workout is not null;

alter table public.forth_notification_preferences enable row level security;
alter table public.forth_notification_inbox enable row level security;
revoke all on public.forth_notification_preferences, public.forth_notification_inbox from public,anon,authenticated,service_role;
grant select,insert,update on public.forth_notification_preferences to service_role;
grant select,insert,update,delete on public.forth_notification_inbox to service_role;

create function public.forth_notification_settings(p_user_id uuid,p_revision integer,p_enabled text[],
  p_quiet_start time,p_quiet_end time,p_reminder_time time)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  current public.forth_notification_preferences%rowtype;
  enabled jsonb;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text,2026122823));
  select * into current from public.forth_notification_preferences where user_id=p_user_id;
  if coalesce(current.revision,0) is distinct from p_revision then return false; end if;
  if p_enabled is null or not p_enabled <@ array['workout','together','program','reminder','supplements']::text[]
    or p_quiet_start is null or p_quiet_end is null or p_reminder_time is null then return false; end if;
  select coalesce(jsonb_object_agg(kind,coalesce(current.enabled_since->kind,to_jsonb(clock_timestamp()))),'{}'::jsonb)
    into enabled from unnest(p_enabled) as kind;
  insert into public.forth_notification_preferences(user_id,revision,enabled_since,quiet_start,quiet_end,reminder_time)
    values(p_user_id,p_revision+1,enabled,p_quiet_start,p_quiet_end,p_reminder_time)
    on conflict(user_id) do update set revision=excluded.revision,enabled_since=excluded.enabled_since,
      quiet_start=excluded.quiet_start,quiet_end=excluded.quiet_end,reminder_time=excluded.reminder_time;
  return true;
end;
$$;

create function public.forth_notification_inbox(p_user_id uuid,p_zone text,p_action text,p_ids uuid[] default '{}')
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  prefs public.forth_notification_preferences%rowtype;
  stamp timestamptz;
  local_now timestamp;
  local_day date;
  quiet boolean;
  offered uuid;
  feed jsonb;
  recent timestamptz;
begin
  if p_action in ('poll','read') then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text,2026122823));
  end if;
  stamp := clock_timestamp();
  local_now := stamp at time zone p_zone;
  local_day := local_now::date;
  select * into prefs from public.forth_notification_preferences where user_id=p_user_id;
  prefs.enabled_since := coalesce(prefs.enabled_since,'{}'::jsonb);
  prefs.quiet_start := coalesce(prefs.quiet_start,'22:00'::time);
  prefs.quiet_end := coalesce(prefs.quiet_end,'07:00'::time);
  prefs.reminder_time := coalesce(prefs.reminder_time,'18:00'::time);
  quiet := case when prefs.quiet_start<prefs.quiet_end then local_now::time>=prefs.quiet_start and local_now::time<prefs.quiet_end
    when prefs.quiet_start>prefs.quiet_end then local_now::time>=prefs.quiet_start or local_now::time<prefs.quiet_end
    else false end;

  if p_action='read' then
    update public.forth_notification_inbox set read_at=stamp
      where user_id=p_user_id and id=any(p_ids) and read_at is null;
  elsif p_action='poll' then
    if prefs.revision is not null then
      delete from public.forth_notification_inbox where user_id=p_user_id and occurred_at<stamp-interval '30 days';
    end if;

    if prefs.enabled_since ? 'workout' then
      insert into public.forth_notification_inbox(user_id,event_key,kind,occurred_at)
      select p_user_id,'workout/'||w.id,'workout',w.finished_at
      from public.workout_sessions w
      where w.user_id=p_user_id and w.status='completed' and w.gym_workout is not null and jsonb_array_length(w.gym_sets)>0
        and w.finished_at between greatest(stamp-interval '48 hours',(prefs.enabled_since->>'workout')::timestamptz) and stamp
      order by w.finished_at desc limit 20 on conflict(user_id,event_key) do nothing;
    end if;

    if prefs.enabled_since ? 'together' then
      insert into public.forth_notification_inbox(user_id,event_key,kind,occurred_at,group_id,actor_id,source_id)
      select p_user_id,'together/'||s.user_id||'/'||s.session_id,'together',s.shared_at,s.group_id,s.user_id,s.session_id
      from public.together_memberships member
      join public.together_workout_shares s on s.group_id=member.group_id and s.user_id<>p_user_id
      join public.together_memberships author on author.group_id=s.group_id and author.user_id=s.user_id and author.left_at is null
      where member.user_id=p_user_id and member.left_at is null
        and s.shared_at between greatest(member.joined_at,stamp-interval '48 hours',(prefs.enabled_since->>'together')::timestamptz) and stamp
      order by s.shared_at desc,s.group_id limit 30 on conflict(user_id,event_key) do nothing;
    end if;

    if prefs.enabled_since ? 'program' then
      insert into public.forth_notification_inbox(user_id,event_key,kind,occurred_at,group_id,actor_id,source_id)
      select p_user_id,'program/'||asset.group_id||'/'||asset.id||'/'||last.revision,
        'program',last.published_at,asset.group_id,asset.author_id,asset.id
      from public.together_memberships member
      join public.together_assets asset on asset.group_id=member.group_id
        and asset.kind='program' and asset.revoked_at is null and asset.author_id<>p_user_id
      join public.together_memberships author on author.group_id=asset.group_id and author.user_id=asset.author_id and author.left_at is null
      join lateral (select v.revision,v.published_at from public.together_asset_versions v
        where v.group_id=asset.group_id and v.asset_id=asset.id order by v.revision desc limit 1) last on true
      where member.user_id=p_user_id and member.left_at is null
        and last.published_at between greatest(member.joined_at,stamp-interval '48 hours',(prefs.enabled_since->>'program')::timestamptz) and stamp
      order by last.published_at desc,asset.id limit 20 on conflict(user_id,event_key) do nothing;
    end if;

    if prefs.enabled_since ? 'reminder' and local_now::time>=prefs.reminder_time then
      recent := (local_day+prefs.reminder_time) at time zone p_zone;
      if recent >= (prefs.enabled_since->>'reminder')::timestamptz and recent<=stamp then
        insert into public.forth_notification_inbox(user_id,event_key,kind,occurred_at,event_day)
          values(p_user_id,'reminder/'||local_day,'reminder',recent,local_day)
          on conflict(user_id,event_key) do update set occurred_at=excluded.occurred_at
          where forth_notification_inbox.read_at is null and forth_notification_inbox.notified_at is null
            and forth_notification_inbox.occurred_at<>excluded.occurred_at;
      end if;
    end if;

    if prefs.enabled_since ? 'supplements' then
      insert into public.forth_notification_inbox(user_id,event_key,kind,occurred_at,source_id,event_day)
      select p_user_id,'supplements/'||local_day||'/'||s.id,'supplements',
        (local_day+s.reminder_time) at time zone p_zone,s.id,local_day
      from public.supplements s where s.user_id=p_user_id and s.archived_at is null
        and s.reminder_time<=local_now::time
        and ((local_day+s.reminder_time) at time zone p_zone)
          between (prefs.enabled_since->>'supplements')::timestamptz and stamp
        and not exists(select from public.supplement_checkins c where c.user_id=p_user_id
          and c.supplement_id=s.id and c.local_date=local_day and c.taken)
      order by s.reminder_time,s.id limit 20 on conflict(user_id,event_key) do update set occurred_at=excluded.occurred_at
      where forth_notification_inbox.read_at is null and forth_notification_inbox.notified_at is null
        and forth_notification_inbox.occurred_at<>excluded.occurred_at;
    end if;
  end if;

  with visible as materialized (
    select n.id,n.kind,n.occurred_at,n.read_at,n.notified_at
    from public.forth_notification_inbox n
    where n.user_id=p_user_id and prefs.enabled_since ? n.kind
      and n.occurred_at >= greatest(stamp-interval '14 days',(prefs.enabled_since->>n.kind)::timestamptz)
      and (n.event_day is null or n.event_day=local_day)
      and (n.kind<>'together' or exists(
        select from public.together_workout_shares s
        join public.together_memberships author on author.group_id=s.group_id and author.user_id=s.user_id and author.left_at is null
        join public.together_memberships viewer on viewer.group_id=s.group_id and viewer.user_id=p_user_id and viewer.left_at is null
        join public.workout_sessions workout on workout.user_id=s.user_id and workout.id=s.session_id and workout.status='completed'
        where s.group_id=n.group_id and s.user_id=n.actor_id and s.session_id=n.source_id
          and s.shared_at<=n.occurred_at and viewer.joined_at<=n.occurred_at))
      and (n.kind<>'program' or exists(
        select from public.together_assets a
        join public.together_memberships author on author.group_id=a.group_id and author.user_id=a.author_id and author.left_at is null
        join public.together_memberships viewer on viewer.group_id=a.group_id and viewer.user_id=p_user_id and viewer.left_at is null
        where a.group_id=n.group_id and a.id=n.source_id and a.author_id=n.actor_id and a.revoked_at is null
          and viewer.joined_at<=n.occurred_at))
      and (n.kind<>'supplements' or exists(
        select from public.supplements s where s.user_id=p_user_id and s.id=n.source_id and s.archived_at is null
          and (local_day+s.reminder_time) at time zone p_zone=n.occurred_at
          and not exists(select from public.supplement_checkins c where c.user_id=p_user_id
            and c.supplement_id=s.id and c.local_date=local_day and c.taken)))
      and (n.kind<>'reminder' or (local_day+prefs.reminder_time) at time zone p_zone=n.occurred_at)
    order by n.occurred_at desc,n.id limit 30
  ),
  delivery as (
    update public.forth_notification_inbox n set notified_at=stamp where n.user_id=p_user_id and n.id=(
      select v.id from visible v where p_action='poll' and not quiet and v.read_at is null and v.notified_at is null
        and v.occurred_at>=stamp-interval '4 hours'
        and (select count(*) from public.forth_notification_inbox recent_alert
          where recent_alert.user_id=p_user_id and recent_alert.notified_at>stamp-interval '24 hours')<3
        and not exists(select from public.forth_notification_inbox recent_alert
          where recent_alert.user_id=p_user_id and recent_alert.notified_at>stamp-interval '30 minutes')
      order by v.occurred_at desc,v.id limit 1
    ) returning n.id
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',v.id,'kind',v.kind,'at',v.occurred_at,'read',v.read_at is not null)
    order by v.occurred_at desc,v.id),'[]'::jsonb), (select id from delivery) into feed,offered
  from visible v;

  return jsonb_build_object('settings',jsonb_build_object('revision',coalesce(prefs.revision,0),
    'enabled',coalesce((select jsonb_agg(kind order by kind) from jsonb_object_keys(prefs.enabled_since) as kind),'[]'::jsonb),
    'quietStart',to_char(prefs.quiet_start,'HH24:MI'),'quietEnd',to_char(prefs.quiet_end,'HH24:MI'),
    'reminderTime',to_char(prefs.reminder_time,'HH24:MI')),
    'zone',p_zone,'quiet',quiet,'items',feed,'alertId',offered);
end;
$$;
revoke all on function public.forth_notification_settings(uuid,integer,text[],time,time,time),
  public.forth_notification_inbox(uuid,text,text,uuid[]) from public,anon,authenticated,service_role;
grant execute on function public.forth_notification_settings(uuid,integer,text[],time,time,time),
  public.forth_notification_inbox(uuid,text,text,uuid[]) to service_role;
