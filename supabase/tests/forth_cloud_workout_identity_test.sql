begin;
create extension if not exists pgtap with schema extensions;
set local search_path to public, extensions;
select no_plan();

insert into auth.users (id) values ('24400000-0000-4000-8000-000000000001'), ('24400000-0000-4000-8000-000000000009');
insert into public.plan_revisions(user_id,id,engine_version,input_fingerprint,starts_on,ends_before,status,is_active,approved_at)
values ('24400000-0000-4000-8000-000000000001','24400000-0000-4000-8000-000000000002',
  'test',repeat('a',64),current_date,current_date+7,'published',true,now());
insert into public.plan_session_versions(user_id,revision_id,logical_session_id,local_date,start_time_local,sport,title,workout)
values ('24400000-0000-4000-8000-000000000001','24400000-0000-4000-8000-000000000002',
  '24400000-0000-4000-8000-000000000003',current_date,'09:00','RUN_OUTDOOR','Cloud run','{"durationRangeS":[600,1200]}'),
  ('24400000-0000-4000-8000-000000000001','24400000-0000-4000-8000-000000000002',
  '24400000-0000-4000-8000-000000000004',current_date+1,null,'WALK','Cloud walk','{}');

create function pg_temp.run_cloud(owner uuid, op int, workout_no int, revision uuid, base int, state text, day date)
returns jsonb language sql as $$
  with ids as (select
    ('24400000-0000-4000-8000-' || lpad(workout_no::text,12,'0'))::uuid as workout_id,
    ('24400000-0000-4000-8001-' || lpad(op::text,12,'0'))::uuid as operation_id)
  select forth_apply_gym_workout(owner, operation_id, '24400000-0000-4000-8000-000000000005', base, workout_id,
    current_date::timestamp at time zone 'UTC', 'UTC', state,
    case when state = 'completed' then current_date::timestamp at time zone 'UTC' + interval '4 minutes' end, 'Cloud run', '',
    jsonb_build_object('mode','scheduled','schedule',jsonb_build_object('entryId','cloud-plan/24400000-0000-4000-8000-000000000003',
      'date',day,'sport','Run','planRevision',revision,'minimumDurationS',600),'gym',null,
      'day',jsonb_build_object('id',workout_id,'name','Cloud run','exercises','[]'::jsonb)))
  from ids
$$;
select is(pg_temp.run_cloud('24400000-0000-4000-8000-000000000009',1,10,'24400000-0000-4000-8000-000000000002',0,'active',current_date)->>'status',
  'invalid','Another owner cannot use the prescription identity');
select is(pg_temp.run_cloud('24400000-0000-4000-8000-000000000001',2,10,'24400000-0000-4000-8000-000000000002',0,'active',current_date+1)->>'status',
  'invalid','A different date cannot borrow the prescription');
select is(forth_change_plan_session('24400000-0000-4000-8000-000000000001','24400000-0000-4000-8000-000000000002',
  '24400000-0000-4000-8000-000000000004','24400000-0000-4000-8000-000000000006',null,true,'skip'),
  'changed','Skipping another plan makes a new revision without replacing the logical ID');
select is(pg_temp.run_cloud('24400000-0000-4000-8000-000000000001',3,10,'24400000-0000-4000-8000-000000000002',0,'active',current_date)->>'status',
  'applied','An offline start can sync against the original approved prescription');
select is(forth_change_plan_session('24400000-0000-4000-8000-000000000001','24400000-0000-4000-8000-000000000006',
  '24400000-0000-4000-8000-000000000003','24400000-0000-4000-8000-000000000007',null,true,'skip'),
  'conflict','An active workout is protected from plan edits');
select is(pg_temp.run_cloud('24400000-0000-4000-8000-000000000001',4,10,'24400000-0000-4000-8000-000000000002',1,'completed',current_date)#>>'{session,gym_finish}',
  'unlinked','Finishing the exact dose records the session without changing a rotation');
select is(pg_temp.run_cloud('24400000-0000-4000-8000-000000000001',5,11,'24400000-0000-4000-8000-000000000006',0,'active',current_date)->>'reason',
  'immutable','The same logical workout cannot complete twice across revisions');
select is(forth_change_plan_session('24400000-0000-4000-8000-000000000001','24400000-0000-4000-8000-000000000006',
  '24400000-0000-4000-8000-000000000004','24400000-0000-4000-8000-000000000008',current_date+2,false,'Cloud walk'),
  'changed','A skipped workout can be restored on an available date');

select * from finish();
rollback;
