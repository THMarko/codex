begin;
create extension if not exists pgtap with schema extensions;
set local search_path to public, extensions;
select no_plan();

insert into auth.users (id) values ('14500000-0000-4000-8000-000000000001');

create function pg_temp.strength_mutation(op int, rev int, state text, payload jsonb, shared boolean default false)
returns jsonb language sql as $$
  select forth_apply_gym_set(
    '14500000-0000-4000-8000-000000000001',
    ('14500000-0000-4000-8001-' || lpad(op::text,12,'0'))::uuid,
    '14500000-0000-4000-8000-000000000002', rev, '14500000-0000-4000-8000-000000000003',
    '2026-12-29 08:00Z', 'Europe/Budapest', state,
    case when state = 'completed' then '2026-12-29 08:01Z'::timestamptz end, 'Home strength', '',
    '{
      "mode":"custom","day":{"id":"14500000-0000-4000-8000-000000000003","name":"Home strength","exercises":[]},
      "gym":{"id":"14500000-0000-4000-8000-000000000004","name":"Home","equipment":[],"complete":false}
    }'::jsonb || jsonb_build_object('training', jsonb_build_object('mode','Free','muscles',jsonb_build_array('Legs')) ||
      case when shared then jsonb_build_object('sharedGroup','14500000-0000-4000-8000-000000000005') else '{}'::jsonb end), payload)
$$;

select is(pg_temp.strength_mutation(1,0,'active',null,true)->>'status','invalid','An unshared gym cannot be presented as a Together location');
select is(pg_temp.strength_mutation(2,0,'active',null)->>'status','applied','An empty Free strength session can start');
select is(pg_temp.strength_mutation(3,1,'completed',null)->>'status','invalid','A new strength finish requires active duration');
select is(pg_temp.strength_mutation(4,1,'completed','{"strengthResult":{"durationMs":60001}}')->>'status','invalid','Active duration cannot exceed elapsed time');
select is(pg_temp.strength_mutation(5,1,'completed','{"strengthResult":{"durationMs":42000,"difficulty":6}}')->>'status','invalid','Invalid difficulty is rejected');
select is(pg_temp.strength_mutation(6,1,'active','{"undoSet":{"exerciseId":"14500000-0000-4000-8000-000000000006","groupId":"14500000-0000-4000-8000-000000000007","number":1}}')->>'status','invalid','Undo cannot remove a nonexistent set');
select is(pg_temp.strength_mutation(7,1,'completed','{"strengthResult":{"durationMs":42000}}')#>'{session,strength_result}',
  '{"durationMs":42000}'::jsonb,'A Free session without sets or difficulty saves its actual duration');
select is(pg_temp.strength_mutation(7,1,'completed','{"strengthResult":{"durationMs":42000}}')#>>'{session,revision}','2','Retry returns the original saved session');
select is((select count(*) from workout_sessions where user_id='14500000-0000-4000-8000-000000000001'), 1::bigint,'Retry does not duplicate the session');

select * from finish();
rollback;
