create table public.strength_program_versions (
  user_id uuid not null references auth.users(id) on delete cascade,
  program_id uuid not null,
  revision integer not null check (revision > 0),
  operation_id uuid not null,
  draft jsonb not null check (jsonb_typeof(draft) = 'object' and octet_length(draft::text) <= 320000),
  saved_at timestamptz not null default now(),
  primary key (user_id, program_id, revision),
  unique (user_id, operation_id)
);

alter table public.strength_program_versions enable row level security;
create policy strength_program_read_own on public.strength_program_versions
  for select to authenticated using ((select auth.uid()) = user_id);
revoke all on table public.strength_program_versions from public, anon, authenticated, service_role;
grant select on table public.strength_program_versions to authenticated;
grant select, insert on table public.strength_program_versions to service_role;

create function public.forth_read_strength_programs(p_program_id uuid default null)
returns table (program_id uuid, revision integer, draft jsonb, saved_at timestamptz)
language sql stable security invoker set search_path = '' as $$
  with owned as (
    select v.program_id, v.revision, v.draft, v.saved_at
    from public.strength_program_versions v
    where v.user_id = (select auth.uid()) and (p_program_id is null or v.program_id = p_program_id)
  ), listed as (
    select distinct on (o.program_id) o.* from owned o order by o.program_id, o.revision desc
  )
  select chosen.* from (
    select l.* from listed l where p_program_id is null
    union all
    select o.* from owned o where p_program_id is not null
  ) chosen order by case when p_program_id is not null then chosen.revision end desc, chosen.saved_at desc, chosen.program_id limit 50;
$$;

create function public.forth_save_strength_program(
  p_user_id uuid, p_program_id uuid, p_operation_id uuid, p_base_revision integer, p_draft jsonb
) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  saved public.strength_program_versions%rowtype;
  latest integer;
begin
  if p_user_id is null or p_program_id is null or p_operation_id is null or p_base_revision is null
    or p_base_revision not between 0 and 2147483646 or jsonb_typeof(p_draft) is distinct from 'object'
    or octet_length(p_draft::text) > 320000 then
    raise exception 'INVALID_STRENGTH_PROGRAM' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text, 2026122713));
  select v.* into saved from public.strength_program_versions v where v.user_id = p_user_id and v.operation_id = p_operation_id;
  if found then
    if saved.program_id <> p_program_id or saved.revision <> p_base_revision + 1 or saved.draft <> p_draft then
      return jsonb_build_object('status', 'invalid');
    end if;
    return jsonb_build_object('status', 'saved', 'version', to_jsonb(saved) - 'user_id' - 'operation_id');
  end if;
  select coalesce(max(v.revision), 0) into latest from public.strength_program_versions v
    where v.user_id = p_user_id and v.program_id = p_program_id;
  if latest <> p_base_revision then return jsonb_build_object('status', 'conflict'); end if;
  if latest = 0 and (select count(distinct v.program_id) from public.strength_program_versions v where v.user_id = p_user_id) >= 50 then
    return jsonb_build_object('status', 'limit');
  end if;
  insert into public.strength_program_versions(user_id, program_id, revision, operation_id, draft)
    values (p_user_id, p_program_id, latest + 1, p_operation_id, p_draft) returning * into saved;
  return jsonb_build_object('status', 'saved', 'version', to_jsonb(saved) - 'user_id' - 'operation_id');
end;
$$;

revoke all on function public.forth_read_strength_programs(uuid), public.forth_save_strength_program(uuid, uuid, uuid, integer, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.forth_read_strength_programs(uuid) to authenticated;
grant execute on function public.forth_save_strength_program(uuid, uuid, uuid, integer, jsonb) to service_role;
