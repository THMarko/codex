begin;
create extension if not exists pgtap with schema extensions;
set local search_path = extensions, public;
select no_plan();

insert into auth.users(id,email) values
 ('00000000-0000-4000-8000-000000000001','pair-owner@test.invalid'),
 ('00000000-0000-4000-8000-000000000002','pair-other@test.invalid');
select set_config('forth.pair_owner','00000000-0000-4000-8000-000000000001',true);
select set_config('forth.pair_other','00000000-0000-4000-8000-000000000002',true);
select set_config('forth.pair_workout','00000000-0000-4000-8000-000000000003',true);
select set_config('forth.pair_activity','00000000-0000-4000-8000-000000000004',true);
select set_config('forth.pair_rival','00000000-0000-4000-8000-000000000005',true);

insert into public.workout_sessions(user_id,id,revision,status,started_at,finished_at,local_date,time_zone,title,notes,gym_workout,gym_sets)
values (current_setting('forth.pair_owner')::uuid,current_setting('forth.pair_workout')::uuid,2,'completed',
 '2026-12-21 12:00Z','2026-12-21 12:45Z','2026-12-21','UTC','Owner workout','','{}'::jsonb,'[{}]'::jsonb);
insert into public.activities(user_id,id,sport,local_date,started_at,elapsed_s,known_at) values
 (current_setting('forth.pair_owner')::uuid,current_setting('forth.pair_activity')::uuid,'STRENGTH','2026-12-21','2026-12-21 12:01Z',2580,now()),
 (current_setting('forth.pair_owner')::uuid,current_setting('forth.pair_rival')::uuid,'STRENGTH','2026-12-21','2026-12-21 12:09Z',2500,now());
insert into public.activity_sources(user_id,provider,source_id,activity_id,observed_at)
values (current_setting('forth.pair_owner')::uuid,'intervals_icu','pair-test-source',current_setting('forth.pair_activity')::uuid,now());

select ok(not has_table_privilege('authenticated','public.intervals_oauth_grants','SELECT'), 'Credentials are private');
select ok(not has_table_privilege('anon','public.intervals_oauth_attempts','SELECT'), 'OAuth attempts are private');
select ok(not has_function_privilege('authenticated','public.forth_save_intervals_grant(uuid,text,text,text,text[])','EXECUTE'), 'Grant mutation is backend only');
select ok(not has_function_privilege('authenticated','public.forth_change_gym_activity_pair(uuid,uuid,uuid,integer,integer,text)','EXECUTE'), 'Pair mutation is backend only');

set local role service_role;
select forth_begin_intervals_oauth(current_setting('forth.pair_owner')::uuid,repeat('a',64),repeat('x',43),array['ACTIVITY:READ']);
select is(forth_claim_intervals_oauth(current_setting('forth.pair_other')::uuid,repeat('a',64)),null::jsonb,'Another owner cannot claim state');
select is(forth_claim_intervals_oauth(current_setting('forth.pair_owner')::uuid,repeat('a',64))->>'verifier',repeat('x',43),'Owner claims a state once');
select is(forth_claim_intervals_oauth(current_setting('forth.pair_owner')::uuid,repeat('a',64)),null::jsonb,'Replay cannot reclaim state');
select is(forth_save_intervals_grant(current_setting('forth.pair_owner')::uuid,repeat('a',64),'i123',repeat('z',50),array['ACTIVITY:READ']),
 true,'Authorized state saves a grant');
select is(forth_read_intervals_grant(current_setting('forth.pair_other')::uuid),null::jsonb,'Another account has no bearer grant');

select is(forth_change_gym_activity_pair(current_setting('forth.pair_other')::uuid,current_setting('forth.pair_workout')::uuid,
 current_setting('forth.pair_activity')::uuid,2,1,'manual'),'conflict','Cross-account IDs cannot be linked');
select is(forth_change_gym_activity_pair(current_setting('forth.pair_owner')::uuid,current_setting('forth.pair_workout')::uuid,
 current_setting('forth.pair_activity')::uuid,1,1,'manual'),'conflict','Workout revision is checked');
select is(forth_change_gym_activity_pair(current_setting('forth.pair_owner')::uuid,current_setting('forth.pair_workout')::uuid,
 current_setting('forth.pair_activity')::uuid,2,2,'manual'),'conflict','Wearable version is checked');
select is(forth_change_gym_activity_pair(current_setting('forth.pair_owner')::uuid,current_setting('forth.pair_workout')::uuid,
 current_setting('forth.pair_rival')::uuid,2,1,'manual'),'conflict','A wearable source is required');
select is(forth_change_gym_activity_pair(current_setting('forth.pair_owner')::uuid,current_setting('forth.pair_workout')::uuid,
 current_setting('forth.pair_activity')::uuid,2,1,'automatic'),'saved','Clear, unique overlap links automatically');
select is(forth_change_gym_activity_pair(current_setting('forth.pair_owner')::uuid,current_setting('forth.pair_workout')::uuid,
 current_setting('forth.pair_activity')::uuid,2,1,'automatic'),'saved','Retry is idempotent');
select is(forth_change_gym_activity_pair(current_setting('forth.pair_owner')::uuid,current_setting('forth.pair_workout')::uuid,
 current_setting('forth.pair_activity')::uuid,0,0,'unlink'),'saved','Owner can unlink');
select is(forth_change_gym_activity_pair(current_setting('forth.pair_owner')::uuid,current_setting('forth.pair_workout')::uuid,
 current_setting('forth.pair_activity')::uuid,2,1,'automatic'),'conflict','Manual unlink prevents automatic recreation');
reset role;

insert into public.activity_sources(user_id,provider,source_id,activity_id,observed_at)
values (current_setting('forth.pair_owner')::uuid,'intervals_icu','pair-test-rival',current_setting('forth.pair_rival')::uuid,now());
set local role service_role;
select is(forth_change_gym_activity_pair(current_setting('forth.pair_owner')::uuid,current_setting('forth.pair_workout')::uuid,
 current_setting('forth.pair_rival')::uuid,2,1,'automatic'),'unavailable','Weaker overlap requires confirmation');
select is(forth_change_gym_activity_pair(current_setting('forth.pair_owner')::uuid,current_setting('forth.pair_workout')::uuid,
 current_setting('forth.pair_rival')::uuid,2,1,'manual'),'saved','Owner can choose a plausible recording');
select is(forth_change_gym_activity_pair(current_setting('forth.pair_owner')::uuid,current_setting('forth.pair_workout')::uuid,
 current_setting('forth.pair_activity')::uuid,2,1,'manual'),'conflict','Only one active link per workout');
select is(forth_pause_intervals(current_setting('forth.pair_owner')::uuid,false)->>'athlete','i123','Pause removes and returns owner grant for revocation');
select is(forth_read_intervals_grant(current_setting('forth.pair_owner')::uuid),null::jsonb,'Paused account has no stored grant');
select forth_begin_intervals_oauth(current_setting('forth.pair_other')::uuid,repeat('b',64),repeat('x',43),array['ACTIVITY:READ']);
select forth_claim_intervals_oauth(current_setting('forth.pair_other')::uuid,repeat('b',64));
select is(forth_save_intervals_grant(current_setting('forth.pair_other')::uuid,repeat('b',64),'i123',repeat('y',50),array['ACTIVITY:READ']),
 false,'Athlete identity stays attached to its original FORTH account after pause');
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub',current_setting('forth.pair_other'),true);
select is((select count(*)::integer from gym_activity_pairs),0,'Another account cannot see pair metadata');
select set_config('request.jwt.claim.sub',current_setting('forth.pair_owner'),true);
select is((select count(*)::integer from gym_activity_pairs where active),1,'Pair and history survive disconnection');
select is((select count(*)::integer from activities),2,'Imported records survive disconnection');
select is((select count(*)::integer from workout_sessions),1,'Manual workout survives disconnection');
reset role;
select * from finish();
rollback;
