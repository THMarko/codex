begin;
create extension if not exists pgtap with schema extensions;
set local search_path to public, extensions;
select plan(10);
create temp table gym_test_results(line text) on commit drop;
grant insert on gym_test_results to authenticated, service_role;

insert into auth.users(id) values ('14700000-0000-4000-8000-000000000001'), ('14700000-0000-4000-8000-000000000002');

create function pg_temp.gym_op(operation int, revision int, payload jsonb default null)
returns jsonb language sql as $$
  select forth_apply_gym_set(
    '14700000-0000-4000-8000-000000000001',
    ('14700000-0000-4000-8010-'||lpad(operation::text,12,'0'))::uuid,
    '14700000-0000-4000-8000-000000000003',revision,'14700000-0000-4000-8000-000000000004',
    '2026-12-30 08:00Z','Europe/Budapest','active',null,'Synthetic gym workout','',
    '{
      "mode":"custom",
      "training":{"mode":"AI Assisted","muscles":["Chest"],"engine":{"version":"gym-1.0.0","schemaVersion":1,"configVersion":"gym-policy-1","catalogVersion":"synthetic","seed":2,"cutoff":"2026-12-30T07:59:00.000Z","selfManagedAbs":false}},
      "gym":{"id":"14700000-0000-4000-8000-000000000005","name":"Home","equipment":["Dumbbell"]},
      "day":{"id":"14700000-0000-4000-8000-000000000004","name":"Synthetic gym workout","exercises":[
        {"id":"14700000-0000-4000-8000-000000000006","exerciseId":"smoke-press","name":"Press","equipment":"Dumbbell","measurement":"Weight + reps","priority":"Primary","sets":[
          {"id":"14700000-0000-4000-8000-000000000007","type":"Working","count":3,"minimum":8,"maximum":12}
        ]}
      ]}
    }'::jsonb,payload)
$$;

insert into gym_test_results select is(pg_temp.gym_op(1,0)->>'status','applied','Stamped workout starts through normal RPC');
insert into gym_test_results select is(pg_temp.gym_op(1,0)#>>'{session,revision}','1','Repeating a receipt returns its original revision');
insert into gym_test_results select is((select count(*) from forth_gym_engine_revisions where user_id='14700000-0000-4000-8000-000000000001'),1::bigint,'Plan persisted once');
insert into gym_test_results select is((select length(snapshot_fingerprint) from forth_gym_engine_revisions where user_id='14700000-0000-4000-8000-000000000001'),64,'Version has a snapshot fingerprint');
insert into gym_test_results select is(pg_temp.gym_op(2,0)->>'status','review','Stale workout revision is rejected');
set local role service_role;
insert into gym_test_results select is(pg_temp.gym_op(3,1,'{"adjustment":{"kind":"swap","exerciseId":"14700000-0000-4000-8000-000000000006","replacement":{"exerciseId":"smoke-fly","name":"Fly","equipment":"Dumbbell","measurement":"Weight + reps","dose":{"count":2,"minimum":10,"maximum":15}}}}')->>'status',
  'applied','The API service role can persist an explicit swap with a new target');
reset role;
insert into gym_test_results select is((select count(*) from forth_gym_engine_revisions where user_id='14700000-0000-4000-8000-000000000001'),1::bigint,'A swap preserves the originally generated plan snapshot');
insert into gym_test_results select ok(not has_table_privilege('authenticated','public.forth_gym_engine_revisions','UPDATE'),'Authenticated role cannot rewrite an engine revision');
set local role authenticated;
select set_config('request.jwt.claim.sub','14700000-0000-4000-8000-000000000001',true);
insert into gym_test_results select is((select count(*) from forth_gym_engine_revisions),1::bigint,'Owner can read the revision');
select set_config('request.jwt.claim.sub','14700000-0000-4000-8000-000000000002',true);
insert into gym_test_results select is((select count(*) from forth_gym_engine_revisions),0::bigint,'Other account sees no revision');
reset role;
insert into gym_test_results select * from finish();
select count(*) as checks, bool_and(line like 'ok %') as all_passed, array_agg(line order by line) as report from gym_test_results;
rollback;
