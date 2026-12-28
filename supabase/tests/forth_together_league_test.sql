begin;
create extension if not exists pgtap with schema extensions;
set local search_path=extensions,public;
select no_plan();

insert into auth.users(id,email) values ('90600000-0000-4000-8000-000000000001','author@example.test'),
  ('90600000-0000-4000-8000-000000000002','member@example.test'),('90600000-0000-4000-8000-000000000003','other@example.test');
insert into public.together_groups(id,owner_id,name)
values('90600000-0000-4000-8000-000000000004','90600000-0000-4000-8000-000000000001','QA group');
insert into public.together_memberships(group_id,user_id,joined_at) values
 ('90600000-0000-4000-8000-000000000004','90600000-0000-4000-8000-000000000001','2026-11-01'),
 ('90600000-0000-4000-8000-000000000004','90600000-0000-4000-8000-000000000002','2026-11-01');
insert into public.workout_sessions(user_id,id,revision,status,started_at,finished_at,local_date,time_zone,title,notes,gym_workout,gym_sets,gym_finish)
values('90600000-0000-4000-8000-000000000002','90600000-0000-4000-8000-000000000007',2,'completed',
  '2026-12-14T08:00:00Z','2026-12-14T09:00:00Z','2026-12-14','UTC','Private title','Private notes','{}','[{"loadKg":60}]','advanced');
insert into public.workout_session_revisions(user_id,session_id,revision,operation_id,device_id,snapshot,recorded_at)
select user_id,id,1,'90600000-0000-4000-8000-000000000008','90600000-0000-4000-8000-000000000009',
  to_jsonb(w) || '{"revision":1,"gym_sets":[{"loadKg":50}]}','2026-12-14T09:00:00Z' from public.workout_sessions w
where w.id='90600000-0000-4000-8000-000000000007';
insert into public.workout_session_revisions(user_id,session_id,revision,operation_id,device_id,snapshot,recorded_at)
select user_id,id,revision,'90600000-0000-4000-8000-000000000010','90600000-0000-4000-8000-000000000009',
  to_jsonb(w),'2026-12-23T09:00:00Z' from public.workout_sessions w
where w.id='90600000-0000-4000-8000-000000000007';

select ok(not has_table_privilege('authenticated','public.together_asset_versions','select'),'Raw asset tables stay API-only');
select ok(not has_table_privilege('authenticated','public.together_league_scores','select'),'Raw league rows stay API-only');
select ok(not has_function_privilege('authenticated','public.forth_read_league_evidence(uuid,uuid,date,date,date)','execute'),
  'A client cannot query raw league evidence');
set local role service_role;
select is(forth_change_group_asset('90600000-0000-4000-8000-000000000001','90600000-0000-4000-8000-000000000004',
  '90600000-0000-4000-8000-000000000005',0,'publish','program',
  '{"name":"Unsafe","days":[{"exercises":[{"exerciseId":"custom:private","sets":[{"loadKg":50}]}]}]}',null)->>'status',
  'invalid','The publication boundary rejects both raw private IDs and prescribed loads');
select is(forth_change_group_asset('90600000-0000-4000-8000-000000000001','90600000-0000-4000-8000-000000000004',
  '90600000-0000-4000-8000-000000000005',0,'publish','program',
  '{"name":"Group Plan","days":[{"id":"90600000-0000-4000-8000-000000000006","exercises":[]}]}',null)->>'status','saved','Owner publishes version one');
select is(forth_read_group_assets('90600000-0000-4000-8000-000000000003','90600000-0000-4000-8000-000000000004'),'[]'::jsonb,'Outsider cannot read asset metadata');
select is(forth_change_group_asset('90600000-0000-4000-8000-000000000002','90600000-0000-4000-8000-000000000004',
  '90600000-0000-4000-8000-000000000005',1,'accept',null,null,null)->>'status','saved','Member accepts a private copy');
select is(forth_change_group_asset('90600000-0000-4000-8000-000000000002','90600000-0000-4000-8000-000000000004',
  '90600000-0000-4000-8000-000000000005',1,'accept',null,null,null)->>'status','saved','Adoption replay is idempotent');
select is((select count(*)::integer from public.strength_program_versions where user_id='90600000-0000-4000-8000-000000000002'),
  1,'Only one private version is copied on retry');
select is(forth_change_group_asset('90600000-0000-4000-8000-000000000002','90600000-0000-4000-8000-000000000004',
  '90600000-0000-4000-8000-000000000005',1,'activate',null,null,0)->>'status','saved','Member independently activates their private program');
select is(forth_change_group_asset('90600000-0000-4000-8000-000000000001','90600000-0000-4000-8000-000000000004',
  '90600000-0000-4000-8000-000000000005',1,'publish','program',
  '{"name":"Group Plan revised","days":[{"id":"90600000-0000-4000-8000-000000000006","exercises":[]}]}',null)->>'status','saved','Owner publishes an immutable second revision');
select is(forth_read_group_assets('90600000-0000-4000-8000-000000000002','90600000-0000-4000-8000-000000000004')
  ->0->>'acceptedRevision','1','A new shared version does not replace the accepted copy');
select is(forth_read_group_assets('90600000-0000-4000-8000-000000000002','90600000-0000-4000-8000-000000000004')
  ->0->>'revision','2','The member can review the new version');
select is(forth_change_league_membership('90600000-0000-4000-8000-000000000003','90600000-0000-4000-8000-000000000004',
  true,'Other',3,5),false,'A nonmember cannot opt into the group league');
select is(forth_change_league_membership('90600000-0000-4000-8000-000000000002','90600000-0000-4000-8000-000000000004',
  true,'Lifter',3,5),true,'League participation requires a separate write');
reset role;
update public.together_league_commitments set saved_at='2026-12-19' where group_id='90600000-0000-4000-8000-000000000004';
set local role service_role;
select is(forth_read_league_evidence('90600000-0000-4000-8000-000000000003','90600000-0000-4000-8000-000000000004',
  '2026-11-30','2026-12-21','2026-12-28')->'members','[]'::jsonb,'An outsider receives no league evidence');
select is(forth_read_league_evidence('90600000-0000-4000-8000-000000000001','90600000-0000-4000-8000-000000000004',
  '2026-11-30','2026-12-21','2026-12-28')->'members'->0->'baseline'->0->'gym_sets'->0->>'loadKg','50',
  'The pre-period revision remains frozen across a later correction');
select is(forth_league_workouts('90600000-0000-4000-8000-000000000002','2026-12-14','2026-12-21',false)
  ->0->'gym_sets'->0->>'loadKg','60','The workout period reads the corrected actual');
select is(forth_change_league_membership('90600000-0000-4000-8000-000000000002','90600000-0000-4000-8000-000000000004',
  true,'Lifter',2,3),true,'A member can update their next commitment');
select is(forth_read_league_evidence('90600000-0000-4000-8000-000000000001','90600000-0000-4000-8000-000000000004',
  '2026-11-30','2026-12-21','2026-12-28')->'members'->0->'commitment'->>'goal','5','A later commitment cannot lower an old target');
select is(forth_publish_league_board('90600000-0000-4000-8000-000000000001','90600000-0000-4000-8000-000000000004',
  'week','2026-12-21','growth-1',now(),(select jsonb_build_array(jsonb_build_object('userId',user_id,'epoch',epoch,
    'fingerprint','test-a','result','{"status":"Scored","score":71}'::jsonb)) from public.together_league_members
    where group_id='90600000-0000-4000-8000-000000000004'))->0->>'score','71','A member reads the shared aggregate');
select is(forth_publish_league_board('90600000-0000-4000-8000-000000000001','90600000-0000-4000-8000-000000000004',
  'week','2026-12-21','growth-1',now()+interval '10 seconds',(select jsonb_build_array(jsonb_build_object('userId',user_id,'epoch',epoch,
    'fingerprint','test-b','result','{"status":"Scored","score":69}'::jsonb)) from public.together_league_members
    where group_id='90600000-0000-4000-8000-000000000004'))->0->>'score','69','A correction publishes a new period revision');
select is(forth_publish_league_board('90600000-0000-4000-8000-000000000001','90600000-0000-4000-8000-000000000004',
  'week','2026-12-21','growth-1',now()+interval '5 seconds',(select jsonb_build_array(jsonb_build_object('userId',user_id,'epoch',epoch,
    'fingerprint','test-a','result','{"status":"Scored","score":71}'::jsonb)) from public.together_league_members
    where group_id='90600000-0000-4000-8000-000000000004'))->0->>'score','69','An older evaluation cannot overwrite the correction');
select is(forth_change_league_membership('90600000-0000-4000-8000-000000000002','90600000-0000-4000-8000-000000000004',
  false,null,null,null),true,'The member can withdraw');
select is(forth_publish_league_board('90600000-0000-4000-8000-000000000001','90600000-0000-4000-8000-000000000004',
  'week','2026-12-21','growth-1',now(),'[]'),'[]'::jsonb,'Scores disappear immediately after withdrawal');
select is(forth_change_group_asset('90600000-0000-4000-8000-000000000001','90600000-0000-4000-8000-000000000004',
  '90600000-0000-4000-8000-000000000005',2,'revoke',null,null,null)->>'status','saved','The author can revoke a share');
select is(forth_read_group_assets('90600000-0000-4000-8000-000000000002','90600000-0000-4000-8000-000000000004'),
  '[]'::jsonb,'Revoked asset disappears for the member');
select is((select count(*)::integer from public.strength_program_versions where user_id='90600000-0000-4000-8000-000000000002'),
  1,'A previously accepted independent copy survives revocation');
select is(forth_change_league_membership('90600000-0000-4000-8000-000000000002','90600000-0000-4000-8000-000000000004',
  true,'Lifter',3,5),true,'Re-enrollment creates a new opt-in epoch');
select is(forth_publish_league_board('90600000-0000-4000-8000-000000000001','90600000-0000-4000-8000-000000000004',
  'week','2026-12-21','growth-1',now(),'[]')->0->>'status','Calibrating','A new epoch does not republish withdrawn scores');
select is(forth_change_group('90600000-0000-4000-8000-000000000002','leave',
  '90600000-0000-4000-8000-000000000004',null,null,null),'changed','A member can leave with league sharing enabled');
select is(forth_publish_league_board('90600000-0000-4000-8000-000000000001','90600000-0000-4000-8000-000000000004',
  'week','2026-12-21','growth-1',now(),'[]'),'[]'::jsonb,'Leaving revokes league visibility in the same transaction');
select * from finish();
rollback;
