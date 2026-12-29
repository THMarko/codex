begin;
create extension if not exists pgtap with schema extensions;
set local search_path = extensions, public;
select no_plan();

insert into auth.users (id, email) values
  ('b1000000-0000-4000-8000-000000000001', 'v2-owner-a@example.test'),
  ('b1000000-0000-4000-8000-000000000002', 'v2-owner-b@example.test');

select ok(not has_table_privilege('anon', 'public.workout_sessions', 'select'), 'An anonymous caller cannot read workout sessions');
select ok(not has_table_privilege('authenticated', 'public.workout_sessions', 'insert,update,delete'), 'Clients cannot write past the workout revision gate');
select ok(not has_function_privilege('authenticated', 'public.forth_apply_workout_session(uuid,uuid,uuid,integer,uuid,timestamptz,text,text,timestamptz,text,text)', 'execute'), 'Direct clients cannot bypass the API rollout gate');
select ok(not has_function_privilege('authenticated', 'public.forth_set_time_zone(uuid,integer,text)', 'execute'), 'Direct clients cannot rewrite account preferences');
select ok(not has_table_privilege('anon', 'public.user_preferences', 'select'), 'An anonymous caller cannot read preferences');

set local role service_role;
select is((forth_set_time_zone('b1000000-0000-4000-8000-000000000001',0,'Europe/Budapest')->'row'->>'revision')::int, 1, 'The first time zone update has a stable revision');
select is(forth_set_time_zone('b1000000-0000-4000-8000-000000000001',0,'UTC')->>'status', 'review', 'An outdated settings edit needs review');
select is(forth_set_time_zone('b1000000-0000-4000-8000-000000000002',0,'UTC')->'row'->>'time_zone', 'UTC', 'The second owner saves a distinct zone');
select throws_ok(
  $$select forth_set_time_zone('b1000000-0000-4000-8000-000000000001',1,'Not/A-Timezone')$$,
  '22023', 'INVALID_ACCOUNT_PREFERENCES', 'Invalid time zone names are declined'
);

select is(
  forth_apply_workout_session(
    'b1000000-0000-4000-8000-000000000001','b2000000-0000-4000-8000-000000000001','b3000000-0000-4000-8000-000000000001',0,
    'b4000000-0000-4000-8000-000000000001','2026-12-27 01:30Z','America/Toronto','active',null,'Evening workout',''
  )->'session'->>'local_date', '2026-12-26', 'The session records the civil date in its start time zone'
);
select is(
  forth_apply_workout_session(
    'b1000000-0000-4000-8000-000000000001','b2000000-0000-4000-8000-000000000002','b3000000-0000-4000-8000-000000000002',0,
    'b4000000-0000-4000-8000-000000000002','2026-12-27 01:45Z','America/Toronto','active',null,'Other device',''
  )->>'reason','active_session','A second active session for the same owner stays in review'
);
select is(
  forth_apply_workout_session(
    'b1000000-0000-4000-8000-000000000001','b2000000-0000-4000-8000-000000000003','b3000000-0000-4000-8000-000000000001',1,
    'b4000000-0000-4000-8000-000000000001','2026-12-27 01:30Z','America/Toronto','completed','2026-12-27 02:20Z','Evening workout','Initial completion'
  )->'session'->>'revision','2','Finishing the session adds its second revision'
);
select is(
  forth_apply_workout_session(
    'b1000000-0000-4000-8000-000000000001','b2000000-0000-4000-8000-000000000004','b3000000-0000-4000-8000-000000000001',2,
    'b4000000-0000-4000-8000-000000000001','2026-12-27 01:30Z','America/Toronto','completed','2026-12-27 02:21Z','Evening workout','Duration corrected'
  )->'session'->>'revision','3','A correction retains the previous completed revision'
);
select is(
  forth_apply_workout_session(
    'b1000000-0000-4000-8000-000000000001','b2000000-0000-4000-8000-000000000003','b3000000-0000-4000-8000-000000000001',1,
    'b4000000-0000-4000-8000-000000000001','2026-12-27 01:30Z','America/Toronto','completed','2026-12-27 02:20Z','Evening workout','Initial completion'
  )->'session'->>'revision','2','A replay returns the original acknowledgement even after a later correction'
);
select is(
  forth_apply_workout_session(
    'b1000000-0000-4000-8000-000000000001','b2000000-0000-4000-8000-000000000003','b3000000-0000-4000-8000-000000000001',1,
    'b4000000-0000-4000-8000-000000000001','2026-12-27 01:30Z','America/Toronto','completed','2026-12-27 02:20Z','Evening workout','Different payload'
  )->>'status','invalid','Reusing an operation identifier with changed values is declined'
);
select is(
  forth_apply_workout_session(
    'b1000000-0000-4000-8000-000000000001','b2000000-0000-4000-8000-000000000005','b3000000-0000-4000-8000-000000000002',2,
    'b4000000-0000-4000-8000-000000000001','2026-12-27 01:30Z','America/Toronto','completed','2026-12-27 03:20Z','Evening workout','Outdated correction'
  )->>'reason','revision','A stale completed session edit cannot overwrite the current revision'
);
select is(
  forth_apply_workout_session(
    'b1000000-0000-4000-8000-000000000001','b2000000-0000-4000-8000-000000000006','b3000000-0000-4000-8000-000000000001',3,
    'b4000000-0000-4000-8000-000000000001','2026-12-27 01:30Z','America/Toronto','active',null,'Evening workout',''
  )->>'reason','immutable','A completed workout cannot reopen as a draft'
);
select is(
  forth_apply_workout_session(
    'b1000000-0000-4000-8000-000000000002','b2000000-0000-4000-8000-000000000001','b3000000-0000-4000-8000-000000000002',0,
    'b4000000-0000-4000-8000-000000000001','2026-12-27 01:30Z','UTC','active',null,'Separate account',''
  )->'session'->>'revision','1','Session and operation identifiers are scoped by owner'
);
select is((select count(*) from public.workout_session_revisions where user_id = 'b1000000-0000-4000-8000-000000000001'),
  3::bigint,'Only three accepted changes produce a revision for the first owner');
select is((select count(*) from public.mutation_receipts where user_id = 'b1000000-0000-4000-8000-000000000001' and kind = 'workout_session'),
  3::bigint,'Only written changes receive a replay receipt');

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','b1000000-0000-4000-8000-000000000002',true);
select is((select time_zone from public.user_preferences),'UTC','The second owner reads only their own preference');
select is((select notes from public.workout_sessions),'','The other owner cannot read the corrected note');
select is((select count(*) from public.workout_session_revisions),1::bigint,'The other owner cannot read the first owner’s revisions');
select is((select count(*) from public.mutation_receipts where kind = 'workout_session'),1::bigint,'The other owner cannot read the first owner’s receipts');
select set_config('request.jwt.claim.sub','b1000000-0000-4000-8000-000000000001',true);
select is((select notes from public.workout_sessions),'Duration corrected','The first owner retains the accepted correction');
select is((select time_zone from public.user_preferences),'Europe/Budapest','The stale settings write left the previous value intact');

select * from finish();
rollback;
