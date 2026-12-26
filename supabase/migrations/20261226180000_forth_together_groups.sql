create table public.together_groups (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 80),
  created_at timestamptz not null default now()
);
create index together_groups_owner on public.together_groups (owner_id);

create table public.together_memberships (
  group_id uuid not null references public.together_groups (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  joined_at timestamptz not null default now(),
  left_at timestamptz,
  primary key (group_id, user_id)
);
create index together_membership_user on public.together_memberships (user_id, group_id) where left_at is null;

create table public.together_invitations (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.together_groups (id) on delete cascade,
  verifier text not null unique check (verifier ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'revoked')),
  responded_by uuid references auth.users (id) on delete set null,
  responded_at timestamptz,
  check (expires_at > created_at),
  check ((status = 'pending') = (responded_at is null))
);
create index together_invitations_group on public.together_invitations (group_id, expires_at);

do $$
declare
  table_name text;
begin
  foreach table_name in array array['together_groups', 'together_memberships', 'together_invitations'] loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('revoke all on table public.%I from public, anon, authenticated, service_role', table_name);
    execute format('grant select, insert, update on table public.%I to service_role', table_name);
  end loop;
end;
$$;

create function public.forth_read_groups(p_user_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', g.id,
    'name', g.name,
    'role', case when g.owner_id = p_user_id then 'owner' else 'member' end,
    'memberCount', (select count(*) from public.together_memberships members where members.group_id = g.id and members.left_at is null),
    'invitations', case when g.owner_id = p_user_id then coalesce((
      select jsonb_agg(jsonb_build_object('id', i.id, 'expiresAt', i.expires_at) order by i.created_at desc, i.id)
      from public.together_invitations i
      where i.group_id = g.id and i.status = 'pending' and i.expires_at > statement_timestamp()
    ), '[]'::jsonb) else '[]'::jsonb end
  ) order by g.created_at, g.id), '[]'::jsonb)
  from public.together_groups g
  join public.together_memberships own on own.group_id = g.id
  where own.user_id = p_user_id and own.left_at is null;
$$;

create function public.forth_change_group(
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
  responded timestamptz := clock_timestamp();
begin
  if p_user_id is null then
    return 'unavailable';
  end if;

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
      perform 1 from public.together_groups where id = p_group_id and owner_id = p_user_id for update;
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
        where m.group_id = p_group_id and m.user_id = p_user_id and m.left_at is null
        and exists (select 1 from public.together_groups where id = p_group_id and owner_id <> p_user_id);
      if not found then return 'unavailable'; end if;
    else return 'unavailable';
  end case;
  return 'changed';
end;
$$;

revoke all on function public.forth_read_groups(uuid), public.forth_change_group(uuid,text,uuid,text,uuid,text)
  from public, anon, authenticated, service_role;
grant execute on function public.forth_read_groups(uuid), public.forth_change_group(uuid,text,uuid,text,uuid,text) to service_role;
