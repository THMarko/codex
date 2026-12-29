create table public.together_gym_profile_shares (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null,
  user_id uuid not null,
  profile_id uuid not null,
  profile jsonb not null check (jsonb_typeof(profile) = 'object'),
  shared_at timestamptz not null default now(),
  unique (group_id, user_id, profile_id),
  foreign key (group_id, user_id) references public.together_memberships(group_id, user_id) on delete cascade
);

alter table public.together_gym_profile_shares enable row level security;
revoke all on public.together_gym_profile_shares from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.together_gym_profile_shares to service_role;

create function public.forth_read_gym_profile_shares(p_user_id uuid, p_group_id uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select case when exists (
    select 1 from public.together_memberships
    where group_id = p_group_id and user_id = p_user_id and left_at is null
  ) then coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', share.id, 'profileId', case when share.user_id = p_user_id then share.profile_id end,
      'profile', share.profile
    ) order by share.shared_at desc, share.id)
    from public.together_gym_profile_shares share
    join public.together_memberships member on member.group_id = share.group_id and member.user_id = share.user_id
      and member.left_at is null
    where share.group_id = p_group_id
  ), '[]'::jsonb) end;
$$;

create function public.forth_change_gym_profile_share(p_user_id uuid, p_group_id uuid, p_profile_id uuid, p_profile jsonb)
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  -- Serialize sharing with leave and rejoin on the publisher's membership row.
  perform 1 from public.together_memberships
    where group_id = p_group_id and user_id = p_user_id and left_at is null for share;
  if not found then return false; end if;

  if p_profile is null then
    delete from public.together_gym_profile_shares
      where group_id = p_group_id and user_id = p_user_id and profile_id = p_profile_id;
  else
    if p_profile_id is null or jsonb_typeof(p_profile) <> 'object'
      or p_profile - 'name' - 'complete' - 'equipment' <> '{}'::jsonb
      or jsonb_typeof(p_profile->'name') is distinct from 'string'
      or length(btrim(p_profile->>'name')) not between 1 and 80
      or jsonb_typeof(p_profile->'complete') is distinct from 'boolean'
      or jsonb_typeof(p_profile->'equipment') is distinct from 'array'
      or octet_length(p_profile::text) > 24000 then return false; end if;

    insert into public.together_gym_profile_shares as existing(group_id, user_id, profile_id, profile)
      values (p_group_id, p_user_id, p_profile_id, p_profile)
      on conflict (group_id, user_id, profile_id) do update
      set profile = excluded.profile, shared_at = excluded.shared_at
      where existing.profile is distinct from excluded.profile;
  end if;
  return true;
end;
$$;

revoke all on function public.forth_read_gym_profile_shares(uuid,uuid),
  public.forth_change_gym_profile_share(uuid,uuid,uuid,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.forth_read_gym_profile_shares(uuid,uuid),
  public.forth_change_gym_profile_share(uuid,uuid,uuid,jsonb) to service_role;

create function public.forth_revoke_departing_gym_shares()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  delete from public.together_gym_profile_shares where group_id = new.group_id and user_id = new.user_id;
  return new;
end;
$$;

revoke all on function public.forth_revoke_departing_gym_shares() from public, anon, authenticated;
create trigger forth_revoke_departing_gym_shares
after update of left_at on public.together_memberships
for each row when (old.left_at is null and new.left_at is not null)
execute function public.forth_revoke_departing_gym_shares();

create or replace function public.forth_change_group(
  p_user_id uuid, p_action text, p_group_id uuid, p_name text, p_invitation_id uuid, p_verifier text
)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  group_id_value uuid;
  invitation public.together_invitations%rowtype;
  responded timestamptz;
  next_owner uuid;
begin
  if p_user_id is null then
    return 'unavailable';
  end if;

  -- Resolve and lock the group before touching its invitations or memberships.
  if p_action <> 'create' then
    perform 1 from public.together_groups g
      where g.id = case when p_action in ('accept', 'decline') then (
        select i.group_id from public.together_invitations i where i.verifier = p_verifier
      ) else p_group_id end for update;
    if not found then return 'unavailable'; end if;
  end if;
  responded := clock_timestamp();

  case p_action
    when 'create' then
      if p_group_id is null or p_name is null or length(btrim(p_name)) not between 1 and 80 then return 'unavailable'; end if;
      insert into public.together_groups(id, owner_id, name) values (p_group_id, p_user_id, btrim(p_name))
        on conflict (id) do nothing returning id into group_id_value;
      if not found then
        if exists (select 1 from public.together_groups where id = p_group_id and owner_id = p_user_id and name = btrim(p_name))
          then return 'unchanged'; end if;
        return 'unavailable';
      end if;
      insert into public.together_memberships(group_id, user_id) values (group_id_value, p_user_id);
    when 'invite' then
      if p_verifier is null or p_verifier !~ '^[0-9a-f]{64}$' then return 'unavailable'; end if;
      perform 1 from public.together_groups g
        join public.together_memberships m on m.group_id = g.id and m.user_id = p_user_id and m.left_at is null
        where g.id = p_group_id and g.owner_id = p_user_id;
      if not found then return 'unavailable'; end if;
      if (select count(*) from public.together_invitations where group_id = p_group_id
        and status = 'pending' and expires_at > responded) >= 20 then return 'limit'; end if;
      insert into public.together_invitations(id, group_id, verifier, created_at, expires_at)
        values (p_invitation_id, p_group_id, p_verifier, responded, responded + interval '7 days');
    when 'revoke' then
      update public.together_invitations i set status = 'revoked', responded_by = p_user_id, responded_at = responded
        where i.id = p_invitation_id and i.group_id = p_group_id and i.status = 'pending'
        and exists (select 1 from public.together_groups where id = p_group_id and owner_id = p_user_id);
      if not found then return 'unavailable'; end if;
    when 'accept', 'decline' then
      select i.* into invitation from public.together_invitations i where i.verifier = p_verifier for update;
      if not found or invitation.expires_at <= responded then return 'unavailable'; end if;
      if invitation.status = 'accepted' and invitation.responded_by = p_user_id and p_action = 'accept' and exists (
        select 1 from public.together_memberships where group_id = invitation.group_id and user_id = p_user_id and left_at is null
      ) then return 'unchanged'; end if;
      if invitation.status <> 'pending' then return 'unavailable'; end if;
      if exists (select 1 from public.together_memberships where group_id = invitation.group_id and user_id = p_user_id and left_at is null)
        then return 'unchanged'; end if;
      if p_action = 'accept' then
        insert into public.together_memberships(group_id, user_id) values (invitation.group_id, p_user_id)
          on conflict (group_id, user_id) do update set left_at = null, joined_at = excluded.joined_at;
      end if;
      update public.together_invitations set status = case when p_action = 'accept' then 'accepted' else 'declined' end,
        responded_by = p_user_id, responded_at = responded where id = invitation.id;
    when 'leave' then
      update public.together_memberships m set left_at = responded
        where m.group_id = p_group_id and m.user_id = p_user_id and m.left_at is null;
      if not found then
        if exists (select 1 from public.together_memberships where group_id = p_group_id and user_id = p_user_id)
          then return 'unchanged'; end if;
        return 'unavailable';
      end if;

      if exists (select 1 from public.together_groups where id = p_group_id and owner_id = p_user_id) then
        select m.user_id into next_owner from public.together_memberships m
          where m.group_id = p_group_id and m.left_at is null
          order by m.joined_at, m.user_id limit 1;
        if next_owner is null then
          update public.together_invitations set status = 'revoked', responded_by = p_user_id, responded_at = responded
            where group_id = p_group_id and status = 'pending';
        else
          update public.together_groups set owner_id = next_owner where id = p_group_id;
        end if;
      end if;
    else return 'unavailable';
  end case;
  return 'changed';
end;
$$;

create or replace function public.forth_change_workout_share(p_user_id uuid, p_group_id uuid, p_session_id uuid, p_share boolean)
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  if not exists (select 1 from public.together_memberships where group_id = p_group_id and user_id = p_user_id and left_at is null for share) then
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

