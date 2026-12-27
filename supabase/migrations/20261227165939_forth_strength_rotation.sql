create table public.strength_rotation (
  user_id uuid primary key,
  program_id uuid not null,
  program_revision integer not null,
  next_day_id uuid not null,
  selection_revision integer not null check (selection_revision > 0),
  foreign key (user_id, program_id, program_revision)
    references public.strength_program_versions (user_id, program_id, revision) on delete cascade
);

alter table public.strength_rotation enable row level security;
create policy strength_rotation_read_own on public.strength_rotation
  for select to authenticated using ((select auth.uid()) = user_id);
revoke all on table public.strength_rotation from public, anon, authenticated, service_role;
grant select on table public.strength_rotation to authenticated;
grant select, insert, update on table public.strength_rotation to service_role;

create function public.forth_read_strength_rotation()
returns table (program_id uuid, revision integer, saved_at timestamptz, draft jsonb, selection_revision integer, next_day_id uuid)
language sql stable security invoker set search_path = '' as $$
  select p.program_id, p.revision, p.saved_at, p.draft, r.selection_revision, r.next_day_id
  from public.strength_rotation r
  join public.strength_program_versions p
    on (p.user_id, p.program_id, p.revision) = (r.user_id, r.program_id, r.program_revision)
  where r.user_id = (select auth.uid());
$$;

create function public.forth_select_strength_rotation(
  p_user_id uuid, p_program_id uuid, p_program_revision integer, p_base_selection integer
) returns text
language plpgsql security invoker set search_path = '' as $$
declare
  current_selection public.strength_rotation%rowtype;
  selected_days jsonb;
  next_day uuid;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text, 2026122713));
  select * into current_selection from public.strength_rotation where user_id = p_user_id;
  if current_selection.program_id = p_program_id and current_selection.program_revision = p_program_revision then
    return 'selected';
  end if;
  if coalesce(current_selection.selection_revision, 0) is distinct from p_base_selection then return 'conflict'; end if;
  select draft->'days' into selected_days from public.strength_program_versions
    where user_id = p_user_id and program_id = p_program_id and revision = p_program_revision;
  next_day := (selected_days->0->>'id')::uuid;
  if next_day is null then return 'missing'; end if;
  if current_selection.program_id = p_program_id and exists (
    select 1 from jsonb_array_elements(selected_days) as day(value) where (day.value->>'id')::uuid = current_selection.next_day_id
  ) then
    next_day := current_selection.next_day_id;
  end if;
  insert into public.strength_rotation (user_id, program_id, program_revision, next_day_id, selection_revision)
    values (p_user_id, p_program_id, p_program_revision, next_day, p_base_selection + 1)
  on conflict (user_id) do update set program_id = excluded.program_id, program_revision = excluded.program_revision,
    next_day_id = excluded.next_day_id, selection_revision = excluded.selection_revision;
  return 'selected';
end;
$$;

revoke all on function public.forth_read_strength_rotation(), public.forth_select_strength_rotation(uuid, uuid, integer, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.forth_read_strength_rotation() to authenticated;
grant execute on function public.forth_select_strength_rotation(uuid, uuid, integer, integer) to service_role;
