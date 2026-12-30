-- The server-only, security-invoker workout RPC calls these read-only validators.
grant usage on schema forth_internal to service_role;
grant execute on function forth_internal.valid_gym_swap_dose(jsonb),
  forth_internal.gym_adjusted_count(jsonb,jsonb) to service_role;
