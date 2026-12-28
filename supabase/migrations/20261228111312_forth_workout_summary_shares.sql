-- Share an opt-in workout summary by reference. Raw sets remain in the owner's workout tables.
create table public.together_workout_shares (
  group_id uuid not null references public.together_groups(id) on delete cascade,
  user_id uuid not null,
  session_id uuid not null,
  shared_at timestamptz not null default now(),
  primary key (group_id, user_id, session_id),
  foreign key (user_id, session_id) references public.workout_sessions(user_id, id) on delete cascade
);
create index together_workout_shares_recent on public.together_workout_shares(group_id, shared_at desc);
alter table public.together_workout_shares enable row level security;
revoke all on public.together_workout_shares from public, anon, authenticated, service_role;
grant select, insert, delete on public.together_workout_shares to service_role;

create function public.forth_change_workout_share(p_user_id uuid, p_group_id uuid, p_session_id uuid, p_share boolean)
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  if not exists (select 1 from public.together_memberships where group_id = p_group_id and user_id = p_user_id and left_at is null) then
    return false;
  end if;
  if p_share then
    insert into public.together_workout_shares(group_id,user_id,session_id)
      select p_group_id, session.user_id, session.id from public.workout_sessions session
      where session.user_id = p_user_id and session.id = p_session_id and session.status = 'completed'
        and session.gym_workout is not null and jsonb_array_length(session.gym_sets) > 0
      on conflict do nothing;
    return exists (select 1 from public.together_workout_shares
      where group_id = p_group_id and user_id = p_user_id and session_id = p_session_id);
  end if;
  delete from public.together_workout_shares
    where group_id = p_group_id and user_id = p_user_id and session_id = p_session_id;
  return true;
end;
$$;

create function public.forth_read_workout_shares(p_user_id uuid, p_group_id uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(summary.row order by summary.shared_at desc, summary.session_id), '[]'::jsonb)
  from (
    select share.shared_at, share.session_id,
      jsonb_build_object('day', session.local_date, 'sets', jsonb_array_length(session.gym_sets),
        'minutes', least(1440, floor(extract(epoch from session.finished_at - session.started_at) / 60))::integer,
        'mine', share.user_id = p_user_id,
        'sessionId', case when share.user_id = p_user_id then share.session_id end) as row
    from public.together_workout_shares share
    join public.together_memberships member on member.group_id = share.group_id and member.user_id = share.user_id
      and member.left_at is null
    join public.workout_sessions session on session.user_id = share.user_id and session.id = share.session_id
      and session.status = 'completed'
    where share.group_id = p_group_id and exists (
      select from public.together_memberships viewer where viewer.group_id = p_group_id
        and viewer.user_id = p_user_id and viewer.left_at is null
    )
    order by share.shared_at desc, share.session_id limit 30
  ) summary;
$$;

revoke all on function public.forth_change_workout_share(uuid,uuid,uuid,boolean), public.forth_read_workout_shares(uuid,uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.forth_change_workout_share(uuid,uuid,uuid,boolean), public.forth_read_workout_shares(uuid,uuid)
  to service_role;

create function public.forth_revoke_departing_workout_shares()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  delete from public.together_workout_shares where group_id = new.group_id and user_id = new.user_id;
  return new;
end;
$$;
revoke all on function public.forth_revoke_departing_workout_shares() from public, anon, authenticated;
create trigger forth_revoke_departing_workout_shares
after update of left_at on public.together_memberships
for each row when (old.left_at is null and new.left_at is not null)
execute function public.forth_revoke_departing_workout_shares();
