begin;
create extension if not exists pgtap with schema extensions;
set local search_path to public, extensions;
select plan(12);
create temp table gym_replan_results(line text) on commit drop;

insert into auth.users(id) values ('14900000-0000-4000-8000-000000000001');
insert into public.workout_sessions(user_id,id,revision,status,started_at,finished_at,local_date,time_zone,title,notes,gym_workout,gym_sets)
select '14900000-0000-4000-8000-000000000001','14900000-0000-4000-8000-000000000002',2,'completed',
  '2026-12-29 07:00Z','2026-12-29 07:40Z','2026-12-29','Europe/Budapest','Synthetic Free','',
  '{"mode":"custom","training":{"mode":"Free","muscles":["Chest"]}}',
  jsonb_agg(jsonb_build_object('exerciseId','14900000-0000-4000-8000-000000000005',
    'groupId','14900000-0000-4000-8000-000000000006','number',number,'value',10,'recordedAt','2026-12-29T07:30:00.000Z'))
from generate_series(1,7) number;

create function pg_temp.engine_program() returns jsonb language sql immutable as $$
select '{
  "name":"FORTH Synthetic program","generation":{"version":"strength-plan-3","goals":["Build muscle"],"split":"Full body","generatedAt":"2026-12-28T08:00:00.000Z"},
  "days":[{"id":"14900000-0000-4000-8000-000000000004","name":"Day A","exercises":[
    {"id":"14900000-0000-4000-8000-000000000005","exerciseId":"synthetic-press","name":"Press","equipment":"Dumbbell",
      "measurement":"Weight + reps","priority":"Primary","sets":[{"id":"14900000-0000-4000-8000-000000000006","type":"Working","count":3,"minimum":8,"maximum":12,"restSeconds":0}]}
  ]}]
}'::jsonb
$$;

insert into gym_replan_results select is(
  forth_save_strength_program('14900000-0000-4000-8000-000000000001','14900000-0000-4000-8000-000000000003',
    '14900000-0000-4000-8000-000000000010',0,pg_temp.engine_program())->>'status','saved','Versioned generated program saved');
insert into gym_replan_results select is(
  forth_select_strength_rotation('14900000-0000-4000-8000-000000000001','14900000-0000-4000-8000-000000000003',1,0),
  'selected','The original program is selected');

create function pg_temp.gym_replan_op(op integer, ver integer, lifecycle text default 'active', payload jsonb default null,
  evidence integer default 2, count integer default 2, rotation integer default 1, workout uuid default '14900000-0000-4000-8000-000000000011')
returns jsonb language sql as $$
select forth_apply_gym_set(
 '14900000-0000-4000-8000-000000000001',
 ('14900000-0000-4000-8010-'||lpad(op::text,12,'0'))::uuid,
 '14900000-0000-4000-8000-000000000012',ver,workout,'2026-12-30 08:00Z','Europe/Budapest',lifecycle,
 case when lifecycle='completed' then '2026-12-30 08:30Z'::timestamptz end,'Day A','',
 jsonb_build_object('programId','14900000-0000-4000-8000-000000000003','programRevision',1,'programName','FORTH Synthetic program',
  'rotationRevision',rotation,'day',pg_temp.engine_program()#>'{days,0}',
  'gym',jsonb_build_object('id','14900000-0000-4000-8000-000000000015','name','Home','equipment',jsonb_build_array('Dumbbell')),
  'training',jsonb_build_object('mode','AI Assisted','muscles',jsonb_build_array('Chest'),'engine',
    jsonb_build_object('version','gym-1.0.0','schemaVersion',1,'configVersion','gym-policy-2','catalogVersion','synthetic','seed',1,
      'cutoff','2026-12-30T07:59:00.000Z','selfManagedAbs',false,'adaptation',jsonb_build_object(
        'workoutId','14900000-0000-4000-8000-000000000002','revision',evidence,
        'groups',jsonb_build_array(jsonb_build_object('id','14900000-0000-4000-8000-000000000006','count',count)))))),
 payload)
$$;

insert into gym_replan_results select throws_ok(
  $$select pg_temp.gym_replan_op(1,0,'active',null,1)$$,'22023','gym adjustment evidence is stale','Stale Free revision blocks new adjustment');
insert into gym_replan_results select throws_ok(
  $$select pg_temp.gym_replan_op(2,0,'active',null,2,3)$$,'22023','gym adjustment can only reduce existing targets','The database rejects a plan without a valid reduction');
insert into gym_replan_results select is(pg_temp.gym_replan_op(3,0)->>'status','applied','A genuine reduction starts through the original workout RPC');
insert into gym_replan_results select is(
  (select snapshot#>>'{plan,exercises,0,sets,0,count}' from forth_gym_engine_revisions where workout_id='14900000-0000-4000-8000-000000000011'),
  '3','Saved revision still refers to the original immutable program day');
insert into gym_replan_results select is(pg_temp.gym_replan_op(4,1,'active',
  '{"exerciseId":"14900000-0000-4000-8000-000000000005","groupId":"14900000-0000-4000-8000-000000000006","number":1,"value":10,"recordedAt":"2026-12-30T08:10:00.000Z"}')->>'status',
  'applied','First adjusted working set saves');
insert into gym_replan_results select is(pg_temp.gym_replan_op(5,2,'active',
  '{"exerciseId":"14900000-0000-4000-8000-000000000005","groupId":"14900000-0000-4000-8000-000000000006","number":2,"value":null,"recordedAt":"2026-12-30T08:20:00.000Z"}')->>'status',
  'applied','Second adjusted working set saves without a measured result');
insert into gym_replan_results select is(
  (select gym_sets#>'{1,value}' from workout_sessions where id='14900000-0000-4000-8000-000000000011'),
  'null'::jsonb,'Unknown results stay null in the workout log');
insert into gym_replan_results select is(pg_temp.gym_replan_op(6,3,'completed','{"strengthResult":{"durationMs":1700000}}')#>>'{session,gym_finish}',
  'advanced','Finishing the adjusted target advances the original rotation');
insert into gym_replan_results select throws_ok(
  $$select pg_temp.gym_replan_op(7,0,'active',null,2,2,2,'14900000-0000-4000-8000-000000000016')$$,'23505',null,
  'Free evidence cannot be claimed twice for another occurrence');
insert into gym_replan_results select is(
  (select jsonb_array_length(gym_sets) from workout_sessions where id='14900000-0000-4000-8000-000000000002'),7,
  'Historical Free actual is preserved');
insert into gym_replan_results select * from finish();
select count(*) as checks,bool_and(line like 'ok %') as all_passed,array_agg(line) as report from gym_replan_results;
rollback;
