-- Validate the optional target as explicit JSON, before casting any value.
create function forth_internal.valid_gym_swap_dose(replacement jsonb)
returns boolean language plpgsql immutable set search_path='' as $$
declare target jsonb := replacement->'dose';
begin
  if target is null then return true; end if;
  if jsonb_typeof(target) is distinct from 'object'
    or target - array['count','minimum','maximum','loadKg'] <> '{}'::jsonb
    or replacement->>'measurement' not in ('Reps','Weight + reps')
    or jsonb_typeof(target->'count') is distinct from 'number'
    or jsonb_typeof(target->'minimum') is distinct from 'number'
    or jsonb_typeof(target->'maximum') is distinct from 'number'
    or coalesce(target->>'count','') !~ '^[2-4]$'
    or coalesce(target->>'minimum','') !~ '^([5-9]|1[0-9]|20)$'
    or coalesce(target->>'maximum','') !~ '^([5-9]|1[0-9]|20)$'
    then return false; end if;
  if (target->>'minimum')::integer > (target->>'maximum')::integer then return false; end if;
  if not (target ? 'loadKg') then return true; end if;
  if replacement->>'measurement' <> 'Weight + reps' or jsonb_typeof(target->'loadKg') is distinct from 'number'
    then return false; end if;
  return (target->>'loadKg')::numeric between 0.000001 and 2000;
end;
$$;
revoke all on function forth_internal.valid_gym_swap_dose(jsonb) from public, anon, authenticated;

do $migration$
declare
  definition text := pg_get_functiondef('public.forth_apply_gym_exercise_completion(uuid,uuid,uuid,integer,uuid,timestamptz,text,text,timestamptz,text,text,jsonb,jsonb,jsonb)'::regprocedure);
  first_char integer := strpos(definition, 'or (replacement ? ''dose'' and (');
  last_char integer;
begin
  if first_char=0 then raise exception 'Expected FORTH gym swap dose guard was not found'; end if;
  last_char := strpos(substr(definition,first_char), 'or jsonb_typeof(replacement->''exerciseId'')');
  if last_char=0 then raise exception 'Expected FORTH gym swap guard terminator was not found'; end if;
  execute overlay(definition placing 'or not forth_internal.valid_gym_swap_dose(replacement)' || chr(10) || '          ' from first_char for last_char-1);
end;
$migration$;
