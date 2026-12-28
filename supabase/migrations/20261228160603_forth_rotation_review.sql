alter table public.strength_rotation add column changed_at timestamptz not null default now();

create function public.forth_stamp_rotation() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if new.selection_revision is distinct from old.selection_revision then new.changed_at := clock_timestamp(); end if;
  return new;
end;
$$;
revoke all on function public.forth_stamp_rotation() from public, anon, authenticated, service_role;
create trigger forth_stamp_rotation before update on public.strength_rotation
for each row execute function public.forth_stamp_rotation();

create table public.strength_rotation_decisions (
  user_id uuid not null references auth.users(id) on delete cascade,
  base_selection integer not null check (base_selection > 0),
  previous_day_id uuid not null,
  next_day_id uuid not null,
  workout_id uuid,
  workout_revision integer,
  authority text not null check (authority in ('manual', 'review', 'auto')),
  decided_at timestamptz not null default now(),
  primary key (user_id, base_selection),
  unique (user_id, workout_id),
  foreign key (user_id, workout_id) references public.workout_sessions(user_id, id) on delete cascade
);
alter table public.strength_rotation_decisions enable row level security;
revoke all on public.strength_rotation_decisions from public, anon, authenticated, service_role;
grant select on public.strength_rotation_decisions to authenticated;
grant select, insert on public.strength_rotation_decisions to service_role;
create policy strength_rotation_decisions_own on public.strength_rotation_decisions
  for select to authenticated using ((select auth.uid()) = user_id);

create function public.forth_read_rotation_review()
returns table (changed_at timestamptz, settings text, settings_revision bigint)
language sql stable security invoker set search_path = '' as $$
  select r.changed_at, e.value, e.revision
  from public.strength_rotation r
  left join forth_sync.entries e on e.user_id = r.user_id and e.key = 'forth.gym-mode-settings'
  where r.user_id = (select auth.uid());
$$;
revoke all on function public.forth_read_rotation_review() from public, anon, authenticated, service_role;
grant execute on function public.forth_read_rotation_review() to authenticated;
grant usage on schema forth_sync to service_role;
grant select (user_id, key, revision) on forth_sync.entries to service_role;

create function public.forth_apply_rotation_review(
  p_user_id uuid, p_base integer, p_next uuid, p_authority text,
  p_workout uuid, p_workout_revision integer, p_settings_revision bigint
) returns text
language plpgsql security invoker set search_path = '' as $$
declare
  current_rotation public.strength_rotation%rowtype;
  completed public.workout_sessions%rowtype;
  receipt public.strength_rotation_decisions%rowtype;
begin
  if p_next is null or p_authority is null or p_authority not in ('manual','review','auto')
      or (p_authority = 'manual') <> (p_workout is null) then return 'invalid'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text, 2026122602));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text, 2026122713));
  select * into receipt from public.strength_rotation_decisions where user_id = p_user_id and base_selection = p_base;
  if found then
    if receipt.next_day_id = p_next and receipt.workout_id is not distinct from p_workout
        and receipt.authority = p_authority then return 'applied'; end if;
    return 'conflict';
  end if;
  select * into current_rotation from public.strength_rotation where user_id = p_user_id;
  if not found or current_rotation.selection_revision is distinct from p_base then return 'conflict'; end if;
  if current_rotation.next_day_id = p_next then return 'invalid'; end if;
  if exists (select 1 from public.workout_sessions where user_id = p_user_id and status = 'active' and gym_workout is not null)
    then return 'active'; end if;
  if not exists (
    select 1 from public.strength_program_versions pv cross join lateral jsonb_array_elements(pv.draft->'days') day
    where pv.user_id = p_user_id and pv.program_id = current_rotation.program_id and pv.revision = current_rotation.program_revision
      and (day->>'id')::uuid = p_next
  ) then return 'invalid'; end if;
  if p_workout is not null then
    if exists (select 1 from public.active_restrictions where user_id = p_user_id and released_at is null and effective_at <= now())
      then return 'conflict'; end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text, 204377));
    if (select revision from forth_sync.entries where user_id = p_user_id and key = 'forth.gym-mode-settings')
        is distinct from p_settings_revision then return 'conflict'; end if;
    if exists (select 1 from public.strength_rotation_decisions where user_id = p_user_id and workout_id = p_workout)
      then return 'conflict'; end if;
    select * into completed from public.workout_sessions where user_id = p_user_id and id = p_workout;
    if not found or completed.revision is distinct from p_workout_revision or completed.status <> 'completed'
        or completed.gym_finish is distinct from 'unlinked' or completed.started_at < current_rotation.changed_at
        or completed.finished_at < now() - interval '48 hours' or completed.finished_at > now()
      then return 'conflict'; end if;
  end if;
  insert into public.strength_rotation_decisions
    (user_id, base_selection, previous_day_id, next_day_id, workout_id, workout_revision, authority)
  values (p_user_id, p_base, current_rotation.next_day_id, p_next, p_workout, p_workout_revision, p_authority);
  update public.strength_rotation set next_day_id = p_next, selection_revision = selection_revision + 1 where user_id = p_user_id;
  return 'applied';
end;
$$;
revoke all on function public.forth_apply_rotation_review(uuid, integer, uuid, text, uuid, integer, bigint)
  from public, anon, authenticated, service_role;
grant execute on function public.forth_apply_rotation_review(uuid, integer, uuid, text, uuid, integer, bigint) to service_role;
