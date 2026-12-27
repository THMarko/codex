-- Extend the existing owner-scoped sync feed without changing receipts, revisions, or grants.
do $migration$
declare
  definition text := pg_get_functiondef('public.forth_apply_sync(jsonb)'::regprocedure);
  existing_guard constant text := $guard$and op_key !~ '^forth\.(session|approved-plan|folk-dance|personal-event|training-goal|habit-definition|habit|supplement\.(product|reminder|intake)|weight)\..+$' then$guard$;
  expanded_guard constant text := $guard$and op_key !~ '^forth\.(session|approved-plan|folk-dance|personal-event|training-goal|habit-definition|habit|supplement\.(product|reminder|intake)|weight)\..+$'
      and op_key <> 'forth.gym-settings'
      and op_key !~ '^forth\.(custom-exercise|gym-profile)\.[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$' then$guard$;
begin
  if strpos(definition, existing_guard) = 0 then
    if strpos(definition, expanded_guard) > 0 then return; end if;
    raise exception 'Unexpected FORTH sync write policy. Review the strength workspace migration against the current function.';
  end if;
  execute replace(definition, existing_guard, expanded_guard);
end;
$migration$;

create function forth_sync.is_strength_key(p_key text)
returns boolean language sql immutable strict security invoker set search_path = '' as $$
  select p_key = 'forth.gym-settings'
    or p_key ~ '^forth\.(custom-exercise|gym-profile)\.[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$';
$$;

create or replace function public.forth_read_sync(p_after bigint)
returns table (key text, value text, revision bigint)
language sql stable security invoker set search_path = '' as $$
  select src.key, src.value, src.revision
  from forth_sync.entries as src
  where src.user_id = (select auth.uid()) and src.revision > p_after and not forth_sync.is_strength_key(src.key)
  order by src.revision
  limit 100;
$$;

create function public.forth_read_strength_sync(p_after bigint)
returns table (key text, value text, revision bigint)
language sql stable security invoker set search_path = '' as $$
  select src.key, src.value, src.revision
  from forth_sync.entries as src
  where src.user_id = (select auth.uid()) and src.revision > p_after and forth_sync.is_strength_key(src.key)
  order by src.revision
  limit 100;
$$;

revoke all on function forth_sync.is_strength_key(text), public.forth_read_strength_sync(bigint) from public, anon;
grant execute on function forth_sync.is_strength_key(text), public.forth_read_strength_sync(bigint) to authenticated;
