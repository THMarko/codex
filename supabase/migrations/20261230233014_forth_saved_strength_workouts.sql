-- A saved workout can use the active Strength UI while keeping its template provenance.
do $migration$
declare
  definition text := pg_get_functiondef('public.forth_apply_gym_exercise_completion(uuid,uuid,uuid,integer,uuid,timestamptz,text,text,timestamptz,text,text,jsonb,jsonb,jsonb)'::regprocedure);
  original constant text := $guard$p_gym_workout - 'mode' - 'templateId' - 'templateRevision' - 'templateName' - 'day' - 'gym' - 'checkIn' <> '{}'::jsonb$guard$;
  updated constant text := $guard$p_gym_workout - 'mode' - 'templateId' - 'templateRevision' - 'templateName' - 'day' - 'gym' - 'checkIn' - 'training' <> '{}'::jsonb
      or (training is not null and training->>'mode' is distinct from 'Manual')$guard$;
begin
  if strpos(definition, original) = 0 then
    raise exception 'Unexpected saved workout validation';
  end if;
  execute replace(definition, original, updated);
end
$migration$;
