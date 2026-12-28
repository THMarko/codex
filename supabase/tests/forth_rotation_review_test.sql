begin;
create extension if not exists pgtap with schema extensions;
set local search_path = extensions, public;
select plan(10);

insert into auth.users (id, email) values
  ('61228000-0000-4000-8000-000000000001', 'forth-rotation-qa@example.test'),
  ('61228000-0000-4000-8000-000000000002', 'forth-rotation-qa-other@example.test');
insert into public.strength_program_versions (user_id, program_id, revision, operation_id, draft)
values ('61228000-0000-4000-8000-000000000001', '61228000-0000-4000-8000-000000000003', 1,
  '61228000-0000-4000-8000-000000000004',
  '{"days":[{"id":"61228000-0000-4000-8000-000000000005"},{"id":"61228000-0000-4000-8000-000000000006"},{"id":"61228000-0000-4000-8000-000000000007"}]}');
insert into public.strength_rotation (user_id, program_id, program_revision, next_day_id, selection_revision, changed_at)
values ('61228000-0000-4000-8000-000000000001','61228000-0000-4000-8000-000000000003',1,'61228000-0000-4000-8000-000000000005',1,now()-interval '4 hours');
insert into public.workout_sessions (user_id,id,revision,status,started_at,finished_at,local_date,time_zone,title,notes,gym_workout,gym_finish)
values ('61228000-0000-4000-8000-000000000001','61228000-0000-4000-8000-000000000008',3,'completed',
  now()-interval '2 hours',now()-interval '1 hour',current_date,'UTC','QA workout','','{}','unlinked');
insert into forth_sync.entries (user_id,key_hash,key,value,revision)
values ('61228000-0000-4000-8000-000000000001',sha256(convert_to('forth.gym-mode-settings','UTF8')),
  'forth.gym-mode-settings','{"enginePreset":"Adaptive","policyVersion":1,"autoRotation":true,"flexibleRotation":true}',1);

select ok(not has_function_privilege('authenticated','public.forth_apply_rotation_review(uuid,integer,uuid,text,uuid,integer,bigint)','execute'),
  'A client cannot choose a foreign mutation owner');
set local role service_role;
select is(forth_apply_rotation_review('61228000-0000-4000-8000-000000000001',1,'61228000-0000-4000-8000-000000000006','auto',
  '61228000-0000-4000-8000-000000000008',2,1),'conflict','An edited actual invalidates the prior revision');
select is(forth_apply_rotation_review('61228000-0000-4000-8000-000000000001',1,'61228000-0000-4000-8000-000000000006','auto',
  '61228000-0000-4000-8000-000000000008',3,2),'conflict','Changed preferences invalidate the review');
select is(forth_apply_rotation_review('61228000-0000-4000-8000-000000000001',1,'61228000-0000-4000-8000-000000000006','auto',
  '61228000-0000-4000-8000-000000000008',3,1),'applied','A confirmed review advances one rotation revision');
select is(forth_apply_rotation_review('61228000-0000-4000-8000-000000000001',1,'61228000-0000-4000-8000-000000000006','auto',
  '61228000-0000-4000-8000-000000000008',3,1),'applied','A database retry reuses the previous decision');
select is(forth_apply_rotation_review('61228000-0000-4000-8000-000000000001',2,'61228000-0000-4000-8000-000000000007','review',
  '61228000-0000-4000-8000-000000000008',3,1),'conflict','A workout cannot be credited twice');
select is(forth_apply_rotation_review('61228000-0000-4000-8000-000000000001',2,'61228000-0000-4000-8000-000000000005','manual',
  null,null,null),'applied','An approved manual choice can return to an earlier day');
select is((select selection_revision from public.strength_rotation where user_id='61228000-0000-4000-8000-000000000001'),
  3,'Only two accepted operations advanced the revision');

set local role authenticated;
select set_config('request.jwt.claim.sub','61228000-0000-4000-8000-000000000002',true);
select is((select count(*) from public.strength_rotation_decisions where user_id='61228000-0000-4000-8000-000000000001'),
  0::bigint,'Another account cannot read rotation decisions');
select is((select count(*) from forth_read_rotation_review()),0::bigint,'Another account cannot read rotation preferences');
select * from finish();
rollback;
