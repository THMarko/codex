create schema forth_beta;
revoke all on schema forth_beta from public, anon, authenticated;
grant usage on schema forth_beta to authenticated;

create table forth_beta.config (
  origin text primary key check (origin ~ '^https://[a-z0-9.-]+$' or origin ~ '^http://(localhost|127\.0\.0\.1):[0-9]+$'),
  verify_email boolean not null default true,
  singleton boolean not null unique default true check(singleton)
);
create table forth_beta.admins (user_id uuid primary key references auth.users(id) on delete cascade);
create table forth_beta.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  first_name text not null check (length(trim(first_name)) between 1 and 60),
  last_name text not null check (length(trim(last_name)) between 1 and 60),
  gender text not null check (gender in ('male','female'))
);
create table forth_beta.invitations (
  id uuid primary key default gen_random_uuid(),
  token_hash text unique not null check (token_hash ~ '^[0-9a-f]{64}$'),
  creator uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  email text check (email = lower(trim(email)) and length(email) <= 254),
  revoked_at timestamptz,
  redeemed_at timestamptz,
  redeemed_user uuid references auth.users(id) on delete set null,
  reserved_email text,
  check (expires_at > created_at),
  check (revoked_at is null or redeemed_at is null)
);
create index forth_beta_invite_expiry on forth_beta.invitations(expires_at);
create unique index forth_beta_invite_user on forth_beta.invitations(redeemed_user) where redeemed_user is not null;
create table forth_beta.audit (
  id bigint generated always as identity primary key,
  actor uuid,
  action text not null,
  subject uuid,
  created_at timestamptz not null default now()
);
create table forth_beta.rate_limits (
  scope text not null, subject text not null, bucket timestamptz not null, attempts integer not null,
  primary key(scope,subject,bucket)
);
create index forth_beta_rate_expiration on forth_beta.rate_limits(bucket);
create table forth_beta.friendships (
  sender uuid not null references auth.users(id) on delete cascade,
  recipient uuid not null references auth.users(id) on delete cascade,
  accepted_at timestamptz,
  created_at timestamptz not null default now(),
  id uuid primary key default gen_random_uuid(),
  check (sender <> recipient)
);
create unique index forth_beta_friend_pair on forth_beta.friendships(least(sender,recipient), greatest(sender,recipient));
create index forth_beta_friend_sender on forth_beta.friendships(sender);
create index forth_beta_friend_recipient on forth_beta.friendships(recipient);

alter table forth_beta.config enable row level security;
alter table forth_beta.admins enable row level security;
alter table forth_beta.profiles enable row level security;
alter table forth_beta.invitations enable row level security;
alter table forth_beta.audit enable row level security;
alter table forth_beta.rate_limits enable row level security;
alter table forth_beta.friendships enable row level security;
revoke all on all tables in schema forth_beta from public, anon, authenticated;

create function forth_beta.status(i forth_beta.invitations) returns text
language sql stable set search_path = '' as $$
  select case when i.revoked_at is not null then 'revoked' when i.redeemed_at is not null then 'accepted'
    when i.expires_at <= now() and i.reserved_email is null then 'expired' else 'pending' end
$$;

create function forth_beta.admit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  i forth_beta.invitations;
  first_name text;
  last_name text;
  requested_gender text;
  config forth_beta.config;
begin
  select * into config from forth_beta.config;
  if not found then return new; end if;
  select * into i from forth_beta.invitations
    where token_hash = new.raw_app_meta_data->>'forth_registration' for update;
  if not found or forth_beta.status(i) <> 'pending' or i.reserved_email is not null
    or new.email is null or coalesce(i.email,lower(new.email)) <> lower(new.email)
    or (config.verify_email and new.email_confirmed_at is not null) then
    raise exception 'A valid FORTH invitation is required' using errcode='23514';
  end if;
  first_name := trim(new.raw_user_meta_data->>'first_name');
  last_name := trim(new.raw_user_meta_data->>'last_name');
  requested_gender := new.raw_user_meta_data->>'gender';
  -- The token digest is consumed on the server and never becomes JWT metadata.
  new.raw_app_meta_data := new.raw_app_meta_data - 'forth_registration';
  new.raw_user_meta_data := jsonb_build_object('full_name', left(first_name || ' ' || last_name, 120), 'forth_onboard', true);
  -- References to the new user are installed by the after-insert trigger.
  update forth_beta.invitations set reserved_email = lower(new.email), redeemed_user = null
    where id=i.id;
  new.raw_app_meta_data := new.raw_app_meta_data || jsonb_build_object('forth_registration_id',i.id);
  new.raw_user_meta_data := new.raw_user_meta_data || jsonb_build_object('first_name',first_name,'last_name',last_name,'gender',requested_gender);
  return new;
end
$$;

create function forth_beta.initialize_account() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  invitation_id uuid;
begin
  if not (coalesce(new.raw_app_meta_data, '{}'::jsonb) ? 'forth_registration_id') then return new; end if;
  invitation_id := (new.raw_app_meta_data->>'forth_registration_id')::uuid;
  insert into forth_beta.profiles(user_id,first_name,last_name,gender)
    values(new.id,new.raw_user_meta_data->>'first_name',new.raw_user_meta_data->>'last_name',new.raw_user_meta_data->>'gender');
  insert into public.user_preferences(user_id,time_zone,revision) values(new.id,'UTC',1) on conflict do nothing;
  update forth_beta.invitations set redeemed_user=new.id, redeemed_at=case when new.email_confirmed_at is not null then now() end
    where id=invitation_id and reserved_email=lower(new.email);
  update auth.users set raw_app_meta_data=raw_app_meta_data-'forth_registration_id',
    raw_user_meta_data=raw_user_meta_data-'first_name'-'last_name'-'gender' where id=new.id;
  return new;
end
$$;

create function forth_beta.confirm_account() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update forth_beta.invitations set redeemed_at=now()
    where redeemed_user=new.id and redeemed_at is null and reserved_email=lower(new.email) and revoked_at is null;
  return new;
end
$$;

create trigger forth_beta_admit before insert on auth.users for each row execute function forth_beta.admit();
create trigger forth_beta_initialize after insert on auth.users for each row execute function forth_beta.initialize_account();
create trigger forth_beta_confirm after update of email_confirmed_at on auth.users for each row
  when (old.email_confirmed_at is null and new.email_confirmed_at is not null) execute function forth_beta.confirm_account();

create function forth_beta.session_allowed(p_user uuid, p_session uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select not exists(select 1 from forth_beta.config) or exists (
    select 1 from auth.users u join auth.sessions s on s.user_id=u.id
    where u.id=p_user and s.id=p_session and u.email_confirmed_at is not null
      and (u.banned_until is null or u.banned_until <= now())
      and not exists(select 1 from forth_beta.invitations i where i.redeemed_user=u.id and i.redeemed_at is null)
  )
$$;
create function forth_beta.authenticated_session() returns boolean
language sql stable security definer set search_path = '' as $$
  select forth_beta.session_allowed(auth.uid(), nullif(auth.jwt()->>'session_id','')::uuid)
$$;
revoke execute on all functions in schema forth_beta from public, anon, authenticated;
grant execute on function forth_beta.authenticated_session() to authenticated;

-- Protect direct Data API calls as well as requests routed through Pages.
do $$
declare target record;
begin
  for target in select schemaname,tablename from pg_catalog.pg_tables
    where schemaname in ('public','forth_sync') and rowsecurity
  loop
    execute format('create policy forth_active_session on %I.%I as restrictive for all to authenticated using ((select forth_beta.authenticated_session())) with check ((select forth_beta.authenticated_session()))',
      target.schemaname,target.tablename);
  end loop;
end
$$;

create function public.forth_beta_access(p_user_id uuid,p_session uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'allowed',forth_beta.session_allowed(p_user_id,p_session),
    'admin',exists(select 1 from forth_beta.admins where user_id=p_user_id)
  )
$$;

create function public.forth_beta_registration(p_origin text,p_hash text,p_email text,p_client text,p_action text) returns jsonb
language plpgsql set search_path = '' as $$
declare
  cfg forth_beta.config;
  i forth_beta.invitations;
  attempts integer;
  current_status text;
begin
  select * into cfg from forth_beta.config where origin=p_origin;
  if not found then return jsonb_build_object('state','invalid'); end if;
  delete from forth_beta.rate_limits where bucket < now()-interval '1 day';
  insert into forth_beta.rate_limits values(p_action,p_client,date_trunc('minute',now()),1)
    on conflict(scope,subject,bucket) do update set attempts=forth_beta.rate_limits.attempts+1 returning rate_limits.attempts into attempts;
  if attempts > (case when p_action='inspect' then 30 else 6 end) then
    return jsonb_build_object('state','limited');
  end if;
  select * into i from forth_beta.invitations where token_hash=p_hash;
  if not found then return jsonb_build_object('state','invalid'); end if;
  current_status:=forth_beta.status(i);
  if current_status <> 'pending' then return jsonb_build_object('state',current_status); end if;
  if p_email is not null and coalesce(i.reserved_email,i.email,p_email) <> p_email then
    return jsonb_build_object('state','mismatch');
  end if;
  return jsonb_build_object('state',case when i.reserved_email is null then 'pending' else 'verification' end,
    'verifyEmail',cfg.verify_email,'restricted',i.email is not null);
end
$$;

create function public.forth_beta_admin(p_user_id uuid,p_session uuid,p_action text,p_input jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  target uuid;
  created uuid;
  invitation forth_beta.invitations;
  query text := lower(coalesce(p_input->>'query',''));
  page_number integer := coalesce((p_input->>'page')::integer,0);
begin
  if not forth_beta.session_allowed(p_user_id,p_session) or
    not exists(select 1 from forth_beta.admins where user_id=p_user_id) then return jsonb_build_object('state','forbidden'); end if;
  if p_action='list' then
    return jsonb_build_object('state','ok','counts',jsonb_build_object(
      'users',(select count(*) from auth.users where not is_anonymous),
      'suspended',(select count(*) from auth.users where banned_until>now()),
      'pending',(select count(*) from forth_beta.invitations i where forth_beta.status(i)='pending'),
      'accepted',(select count(*) from forth_beta.invitations i where forth_beta.status(i)='accepted'),
      'expired',(select count(*) from forth_beta.invitations i where forth_beta.status(i)='expired')),
      'invites',coalesce((select jsonb_agg(to_jsonb(i)) from (
        select id,email,created_at "createdAt",expires_at "expiresAt",redeemed_at "redeemedAt",
          forth_beta.status(i) status,(reserved_email is not null and redeemed_at is null and revoked_at is null) verifying
        from forth_beta.invitations i order by created_at desc,id desc limit 51 offset page_number*50
      ) i),'[]'::jsonb),
      'users',coalesce((select jsonb_agg(to_jsonb(u)) from (
        select u.id,u.email,coalesce(nullif(concat_ws(' ',p.first_name,p.last_name),''),left(u.raw_user_meta_data->>'full_name',120),'') as name,
          u.created_at "createdAt",
          case when u.banned_until>now() then 'Suspended' when u.email_confirmed_at is null then 'Unverified' else 'Active' end status,
          exists(select 1 from forth_beta.admins a where a.user_id=u.id) admin
        from auth.users u left join forth_beta.profiles p on p.user_id=u.id
        where not u.is_anonymous and (query='' or strpos(lower(coalesce(u.email,'') || ' ' ||
          coalesce(p.first_name || ' ' || p.last_name,u.raw_user_meta_data->>'full_name','')),query)>0)
        order by u.created_at desc,u.id desc limit 51 offset page_number*50
      ) u),'[]'::jsonb));
  end if;
  if p_action='create' then
    perform pg_advisory_xact_lock(443701);
    if (select count(*) from forth_beta.invitations where creator=p_user_id and created_at>now()-interval '1 hour')>=30 then
      return jsonb_build_object('state','limited');
    end if;
    insert into forth_beta.invitations(token_hash,creator,expires_at,email)
      values(p_input->>'hash',p_user_id,now()+make_interval(days=>(p_input->>'days')::integer),p_input->>'email') returning id into created;
    insert into forth_beta.audit(actor,action,subject) values(p_user_id,p_action,created);
    return jsonb_build_object('state','ok');
  end if;
  target := (p_input->>'id')::uuid;
  if p_action='revoke' then
    update forth_beta.invitations set revoked_at=now() where id=target and forth_beta.status(invitations)='pending'
      returning * into invitation;
    if not found then return jsonb_build_object('state','conflict'); end if;
  elsif p_action in ('suspend','reactivate','sessions') then
    perform pg_advisory_xact_lock(443702);
    -- Keep the current administrator signed in and guarantee an active administrator remains.
    if target=p_user_id and p_action='suspend' then return jsonb_build_object('state','protected'); end if;
    if not exists(select 1 from auth.users where id=target) then return jsonb_build_object('state','conflict'); end if;
    if p_action='suspend' then
      update auth.users set banned_until='infinity'::timestamptz where id=target;
    elsif p_action='reactivate' then
      update auth.users set banned_until=null where id=target;
    end if;
    if p_action <> 'reactivate' then
      delete from auth.refresh_tokens where user_id=target::text;
      delete from auth.sessions where user_id=target;
    end if;
  else return jsonb_build_object('state','invalid');
  end if;
  insert into forth_beta.audit(actor,action,subject) values(p_user_id,p_action,target);
  return jsonb_build_object('state','ok');
end
$$;

create function public.forth_beta_friends(p_user_id uuid,p_session uuid,p_action text,p_input jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare target uuid; affected uuid;
begin
  if not forth_beta.session_allowed(p_user_id,p_session) then return jsonb_build_object('state','forbidden'); end if;
  if p_action='list' then
    return jsonb_build_object('state','ok','friends',coalesce((select jsonb_agg(jsonb_build_object(
      'id',f.id,'name',coalesce(nullif(concat_ws(' ',p.first_name,p.last_name),''),
        left(u.raw_user_meta_data->>'full_name',120),'FORTH member'),
      'direction',case when f.accepted_at is not null then 'friend' when f.sender=p_user_id then 'sent' else 'received' end
    ) order by f.created_at desc)
    from forth_beta.friendships f join auth.users u on u.id=case when f.sender=p_user_id then f.recipient else f.sender end
    left join forth_beta.profiles p on p.user_id=u.id where p_user_id in (f.sender,f.recipient)),'[]'::jsonb));
  elsif p_action='invite' then
    perform pg_advisory_xact_lock(hashtext(p_user_id::text),443703);
    if (select count(*) from forth_beta.audit where actor=p_user_id and action='friend_invite' and created_at>now()-interval '1 hour')>=10 then
      return jsonb_build_object('state','limited');
    end if;
    insert into forth_beta.audit(actor,action) values(p_user_id,'friend_invite');
    select id into target from auth.users where lower(email) = p_input->>'email' and email_confirmed_at is not null
      and (banned_until is null or banned_until<=now()) and not is_anonymous;
    if target is not null and target<>p_user_id then
      insert into forth_beta.friendships(sender,recipient) values(p_user_id,target) on conflict do nothing;
    end if;
    return jsonb_build_object('state','ok');
  end if;
  target:=(p_input->>'id')::uuid;
  if p_action='accept' then
    update forth_beta.friendships set accepted_at=now()
      where id=target and recipient=p_user_id and accepted_at is null returning id into affected;
  else
    delete from forth_beta.friendships where id=target and (
      (p_action='decline' and recipient=p_user_id and accepted_at is null) or
      (p_action='cancel' and sender=p_user_id and accepted_at is null) or
      (p_action='remove' and p_user_id in (sender,recipient) and accepted_at is not null)
    ) returning id into affected;
  end if;
  return jsonb_build_object('state',case when affected is null then 'conflict' else 'ok' end);
end
$$;

-- These functions are reachable only by the Pages server key. PERFORM checks inside administrative
-- and friendship RPCs bind the verified actor and session to every operation.
alter function public.forth_beta_access(uuid,uuid) security definer;
alter function public.forth_beta_registration(text,text,text,text,text) security definer;
alter function public.forth_beta_admin(uuid,uuid,text,jsonb) security definer;
alter function public.forth_beta_friends(uuid,uuid,text,jsonb) security definer;
revoke execute on function public.forth_beta_access(uuid,uuid), public.forth_beta_registration(text,text,text,text,text),
  public.forth_beta_admin(uuid,uuid,text,jsonb), public.forth_beta_friends(uuid,uuid,text,jsonb) from public, anon, authenticated;
grant execute on function public.forth_beta_access(uuid,uuid), public.forth_beta_registration(text,text,text,text,text),
  public.forth_beta_admin(uuid,uuid,text,jsonb), public.forth_beta_friends(uuid,uuid,text,jsonb) to service_role;
