begin;
create extension if not exists pgtap with schema extensions;
set local search_path to public, extensions;
select no_plan();

insert into auth.users (id) values ('14400000-0000-4000-8000-000000000001');

create function pg_temp.scheduled(op int, session_no int, rev int, state text, sport text)
returns jsonb language sql as $$
  with ids as (select
    ('14400000-0000-4000-8000-' || lpad(session_no::text,12,'0'))::uuid as session_id,
    ('14400000-0000-4000-8001-' || lpad(op::text,12,'0'))::uuid as operation_id)
  select forth_apply_gym_workout(
    '14400000-0000-4000-8000-000000000001', operation_id, '14400000-0000-4000-8000-000000000002',
    rev, session_id, '2026-12-29 08:00Z', 'Europe/Budapest', state,
    case when state <> 'active' then '2026-12-29 08:30Z'::timestamptz end, sport, '',
    jsonb_build_object('mode','scheduled','schedule',jsonb_build_object('entryId','forth.session.' || sport,
      'date','2026-12-29','sport',sport),'gym',null,
      'day',jsonb_build_object('id',session_id,'name',sport,'exercises','[]'::jsonb)))
  from ids
$$;
select is(pg_temp.scheduled(1,10,0,'active','Run')->>'status','applied','A dated run starts without a program');
select is(pg_temp.scheduled(2,11,0,'active','Strength training')->>'reason','active_session','Concurrent starts keep the existing session');
select is(pg_temp.scheduled(3,10,1,'completed','Run')#>>'{session,gym_finish}','unlinked','Finishing elapsed time does not advance a rotation');
select is(pg_temp.scheduled(3,10,1,'completed','Run')#>>'{session,revision}','2','Replaying finish returns its original revision');
select is(pg_temp.scheduled(4,12,0,'active','Run')->>'reason','immutable','A stale calendar cannot start a completed plan twice');
select is(pg_temp.scheduled(5,11,0,'active','Strength training')->>'status','applied','A different plan can start');
select is(pg_temp.scheduled(6,11,1,'completed','Strength training')->>'status','invalid','Scheduled strength still requires a recorded set');
select is(pg_temp.scheduled(7,11,1,'abandoned','Strength training')->>'status','applied','Discard frees the active session');
select is(pg_temp.scheduled(8,13,0,'active','Strength training')->>'status','applied','A discarded calendar workout can be restarted');

select * from finish();
rollback;
