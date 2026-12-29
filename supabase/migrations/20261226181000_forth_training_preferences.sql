alter table public.user_preferences add column training jsonb;
alter table public.user_preferences add constraint user_preferences_training_object
  check (training is null or (jsonb_typeof(training) = 'object' and octet_length(training::text) <= 1024));

create function public.forth_set_training_preferences(
  p_user_id uuid, p_expected_revision integer, p_time_zone text, p_training jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  saved public.user_preferences%rowtype;
begin
  if p_user_id is null or p_expected_revision is null or p_expected_revision not between 0 and 2147483646
    or not exists (select 1 from pg_catalog.pg_timezone_names where name = p_time_zone)
    or pg_catalog.jsonb_typeof(p_training) is distinct from 'object' or octet_length(p_training::text) > 1024
    or not (p_training ?& array['sports', 'focus', 'experience', 'preset'])
    or p_training - array['sports', 'focus', 'experience', 'preset'] <> '{}'::jsonb
    or pg_catalog.jsonb_typeof(p_training->'sports') is distinct from 'array'
    or not (p_training->'focus' = 'null'::jsonb or p_training->>'focus' in ('Build strength', 'Build muscle', 'Improve endurance', 'Stay active'))
    or not (p_training->'experience' = 'null'::jsonb or p_training->>'experience' in ('New to the gym', 'Some experience', 'Experienced'))
    or not (p_training->'preset' = 'null'::jsonb or p_training->>'preset' in ('Manual', 'Assisted', 'Adaptive')) then
    raise exception 'INVALID_TRAINING_PREFERENCES' using errcode = '22023';
  end if;
  if jsonb_array_length(p_training->'sports') > 6 or exists (
    select 1 from pg_catalog.jsonb_array_elements(p_training->'sports') sport
    group by sport.value
    having count(*) > 1 or sport.value not in ('"Strength"', '"Running"', '"Walking & hiking"', '"Cycling"', '"Swimming"', '"Mobility"')
  ) then
    raise exception 'INVALID_TRAINING_PREFERENCES' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text, 2026122601));
  select * into saved from public.user_preferences where user_id = p_user_id;
  if saved.training = p_training then
    return jsonb_build_object('status', 'applied', 'row', to_jsonb(saved));
  end if;
  if coalesce(saved.revision, 0) <> p_expected_revision then
    return jsonb_build_object('status', 'review', 'row', to_jsonb(saved));
  end if;
  insert into public.user_preferences as preferences(user_id, time_zone, training, revision)
    values (p_user_id, p_time_zone, p_training, 1)
    on conflict (user_id) do update
      set training = excluded.training, revision = preferences.revision + 1, updated_at = clock_timestamp()
    returning * into saved;
  return jsonb_build_object('status', 'applied', 'row', to_jsonb(saved));
end;
$$;

revoke all on function public.forth_set_training_preferences(uuid,integer,text,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.forth_set_training_preferences(uuid,integer,text,jsonb) to service_role;
