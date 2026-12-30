do $migration$
declare
  definition text := pg_get_functiondef('forth_internal.record_gym_engine_revision()'::regprocedure);
  updated text := replace(definition, '^gym-policy-1(-compact)?$', '^gym-policy-(1(-compact)?|2)$');
begin
  if updated=definition then raise exception 'Expected FORTH gym policy allowlist was not found'; end if;
  execute updated;
end;
$migration$;
