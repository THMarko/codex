begin;
create extension if not exists pgtap with schema extensions;
set local search_path = extensions, public;
select no_plan();

insert into auth.users (id, email) values
  ('b5100000-0000-4000-8000-000000000001', 'forth-workspace-owner@example.test'),
  ('b5100000-0000-4000-8000-000000000002', 'forth-workspace-member@example.test'),
  ('b5100000-0000-4000-8000-000000000003', 'forth-workspace-outsider@example.test');

select ok(not has_table_privilege('authenticated','public.together_groups','select'), 'Group dashboards require a verified API request');
select ok(not has_table_privilege('authenticated','public.together_memberships','select,insert,update'), 'Group membership has no direct client access');
select ok(not has_table_privilege('anon','public.together_invitations','select'), 'Invite verifiers are private');
select ok(not has_function_privilege('authenticated','public.forth_change_group(uuid,text,uuid,text,uuid,text)','execute'), 'A direct client cannot supply another group actor');
select ok(not has_function_privilege('authenticated','public.forth_set_training_preferences(uuid,integer,text,jsonb)','execute'), 'A direct client cannot supply another preferences owner');

set local role service_role;
select is(forth_change_group('b5100000-0000-4000-8000-000000000001','create','b5200000-0000-4000-8000-000000000001','Strength Club',null,null),
  'changed', 'Group creation adds its first member');
select is(forth_change_group('b5100000-0000-4000-8000-000000000001','create','b5200000-0000-4000-8000-000000000001','Strength Club',null,null),
  'unchanged', 'The same creation request can be replayed');
select is(forth_change_group('b5100000-0000-4000-8000-000000000002','create','b5200000-0000-4000-8000-000000000001','Strength Club',null,null),
  'unavailable', 'A duplicate identifier does not grant another account membership');
select is(forth_read_groups('b5100000-0000-4000-8000-000000000003'), '[]'::jsonb, 'An unrelated account sees no groups');

select is(forth_change_group('b5100000-0000-4000-8000-000000000002','invite','b5200000-0000-4000-8000-000000000001',null,'b5300000-0000-4000-8000-000000000001',repeat('b',64)),
  'unavailable', 'Group invitation creation is owner-only');
select is(forth_change_group('b5100000-0000-4000-8000-000000000001','invite','b5200000-0000-4000-8000-000000000001',null,'b5300000-0000-4000-8000-000000000001',repeat('b',64)),
  'changed', 'The owner can create an invitation');
select ok(forth_read_groups('b5100000-0000-4000-8000-000000000001')->0->'invitations'->0 ? 'expiresAt'
  and not (forth_read_groups('b5100000-0000-4000-8000-000000000001')->0->'invitations'->0 ? 'verifier'), 'Invite summaries expose expiry with public identifiers only');
select is(forth_change_group('b5100000-0000-4000-8000-000000000002','accept',null,null,null,repeat('b',64)),
  'changed', 'A signed-in user can accept a valid invitation');
select is(forth_change_group('b5100000-0000-4000-8000-000000000002','accept',null,null,null,repeat('b',64)),
  'unchanged', 'Replaying a successful acceptance keeps one membership');
select is(forth_change_group('b5100000-0000-4000-8000-000000000003','accept',null,null,null,repeat('b',64)),
  'unavailable', 'The same invitation cannot be used by a second account');
select is(forth_read_groups('b5100000-0000-4000-8000-000000000002')->0,
  '{"name":"Strength Club","id":"b5200000-0000-4000-8000-000000000001","role":"member","invitations":[],"memberCount":2}'::jsonb,
  'A membership only discloses the minimal group summary');

select is(forth_change_group('b5100000-0000-4000-8000-000000000001','leave','b5200000-0000-4000-8000-000000000001',null,null,null),
  'unavailable', 'The owner cannot leave an owner-managed group');
select is(forth_change_group('b5100000-0000-4000-8000-000000000002','leave','b5200000-0000-4000-8000-000000000001',null,null,null),
  'changed', 'Leaving removes membership');
select is(forth_read_groups('b5100000-0000-4000-8000-000000000002'), '[]'::jsonb, 'A former member immediately loses visibility');

select forth_change_group('b5100000-0000-4000-8000-000000000001','invite','b5200000-0000-4000-8000-000000000001',null,'b5300000-0000-4000-8000-000000000002',repeat('c',64));
select is(forth_change_group('b5100000-0000-4000-8000-000000000003','decline',null,null,null,repeat('c',64)),
  'changed', 'The recipient can decline an invitation');
select is(forth_change_group('b5100000-0000-4000-8000-000000000002','accept',null,null,null,repeat('c',64)),
  'unavailable', 'A declined link cannot be used again');
select forth_change_group('b5100000-0000-4000-8000-000000000001','invite','b5200000-0000-4000-8000-000000000001',null,'b5300000-0000-4000-8000-000000000003',repeat('d',64));
select is(forth_change_group('b5100000-0000-4000-8000-000000000001','revoke','b5200000-0000-4000-8000-000000000001',null,'b5300000-0000-4000-8000-000000000003',null),
  'changed', 'The group owner can revoke a pending link');
select is(forth_change_group('b5100000-0000-4000-8000-000000000002','accept',null,null,null,repeat('d',64)),
  'unavailable', 'A revoked link cannot be used again');
insert into together_invitations (group_id, verifier, created_at, expires_at)
  values ('b5200000-0000-4000-8000-000000000001',repeat('e',64),now() - interval '8 days',now() - interval '1 day');
select is(forth_change_group('b5100000-0000-4000-8000-000000000002','accept',null,null,null,repeat('e',64)),
  'unavailable', 'An expired link does not grant membership');

select forth_set_time_zone('b5100000-0000-4000-8000-000000000001',0,'Europe/Budapest');
select is(forth_set_training_preferences('b5100000-0000-4000-8000-000000000001',1,'UTC',
  '{"sports":["Strength"],"focus":"Build strength","experience":null,"preset":"Assisted"}')->'row'->>'time_zone',
  'Europe/Budapest', 'Onboarding preserves the existing time zone');
select is(forth_set_training_preferences('b5100000-0000-4000-8000-000000000001',1,'UTC',
  '{"sports":["Strength"],"focus":"Build strength","experience":null,"preset":"Assisted"}')->'row'->>'revision',
  '2', 'A retry of saved training preferences creates no extra revision');
select is(forth_set_training_preferences('b5100000-0000-4000-8000-000000000001',1,'UTC',
  '{"sports":[],"focus":null,"experience":null,"preset":null}')->>'status', 'review', 'An outdated update leaves training preferences intact');
select throws_ok($$select forth_set_training_preferences('b5100000-0000-4000-8000-000000000001',2,'UTC',
  '{"sports":["Running","Running"],"focus":null,"experience":null,"preset":null}')$$,
  '22023', 'INVALID_TRAINING_PREFERENCES', 'Unsupported or duplicate choices are rejected before writing');
select is(forth_set_time_zone('b5100000-0000-4000-8000-000000000001',2,'UTC')->'row'->'training'->>'focus',
  'Build strength', 'A later time zone edit preserves onboarding choices');

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','b5100000-0000-4000-8000-000000000002',true);
select is((select count(*) from public.user_preferences),0::bigint,'The second account cannot read the first account’s training preferences');

select * from finish();
rollback;
