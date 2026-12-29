begin;
create extension if not exists pgtap with schema extensions;
set local search_path = extensions, public;
select no_plan();

create function pg_temp.person(n integer) returns uuid
language sql immutable as $$ select ('25400000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.group_id() returns uuid
language sql immutable as $$ select '25500000-0000-4000-8000-000000000001'::uuid $$;
create function pg_temp.gym(label text) returns jsonb language sql immutable as $$
  select jsonb_build_object('name',label,'complete',true,
    'equipment',jsonb_build_array(jsonb_build_object('type','Dumbbell','label','Rack','maxKg',40)))
$$;

insert into auth.users(id) select pg_temp.person(n) from generate_series(1,4) n;
select ok(not has_table_privilege('authenticated', 'public.together_gym_profile_shares', 'select'), 'Shares require the verified API');
select ok(not has_function_privilege('authenticated', 'public.forth_read_gym_profile_shares(uuid,uuid)', 'execute'), 'Users cannot supply another viewer');
select ok(not has_function_privilege('anon', 'public.forth_change_gym_profile_share(uuid,uuid,uuid,jsonb)', 'execute'), 'Anonymous requests cannot share a profile');

set local role service_role;
select is(forth_change_group(pg_temp.person(1),'create',pg_temp.group_id(),'Strength Club',null,null),'changed','Create the group');
select is(forth_change_group(pg_temp.person(1),'invite',pg_temp.group_id(),null,pg_temp.person(10),repeat('a',64)),'changed','Invite the first member');
select is(forth_change_group(pg_temp.person(2),'accept',null,null,null,repeat('a',64)),'changed','Join with an invitation');
select is(forth_change_group(pg_temp.person(1),'invite',pg_temp.group_id(),null,pg_temp.person(11),repeat('b',64)),'changed','Invite the second member');
select is(forth_change_group(pg_temp.person(3),'accept',null,null,null,repeat('b',64)),'changed','The second member joins');
update public.together_memberships set joined_at = statement_timestamp() - interval '1 hour'
  where group_id = pg_temp.group_id() and user_id = pg_temp.person(2);

select is(forth_read_gym_profile_shares(pg_temp.person(4),pg_temp.group_id()),null::jsonb,'Non-members cannot read the list');
select is(forth_change_gym_profile_share(pg_temp.person(4),pg_temp.group_id(),pg_temp.person(21),pg_temp.gym('Outsider')),false,'Non-members cannot publish');
select is(forth_change_gym_profile_share(pg_temp.person(1),pg_temp.group_id(),pg_temp.person(20),pg_temp.gym('Gym One')),true,'Publish the selected gym');
select is(forth_read_gym_profile_shares(pg_temp.person(2),pg_temp.group_id())#>>'{0,profile,equipment,0,maxKg}','40','Members see the gym equipment');
select is(forth_read_gym_profile_shares(pg_temp.person(2),pg_temp.group_id())#>>'{0,profileId}',null::text,'The personal profile ID stays private');
select is(forth_change_gym_profile_share(pg_temp.person(2),pg_temp.group_id(),pg_temp.person(20),null),true,'A member can only remove their own shares');
select is(jsonb_array_length(forth_read_gym_profile_shares(pg_temp.person(2),pg_temp.group_id())),1,'The other member cannot remove the original');
select is(forth_change_gym_profile_share(pg_temp.person(1),pg_temp.group_id(),pg_temp.person(20),pg_temp.gym('Gym One Revised')),true,'Republishing updates the existing share');
select is(jsonb_array_length(forth_read_gym_profile_shares(pg_temp.person(1),pg_temp.group_id())),1,'Republishing does not duplicate the share');
select is(forth_read_gym_profile_shares(pg_temp.person(2),pg_temp.group_id())#>>'{0,profile,name}','Gym One Revised','Members see the updated gym');

select is(forth_change_gym_profile_share(pg_temp.person(3),pg_temp.group_id(),pg_temp.person(23),pg_temp.gym('Another gym')),true,'Members can also share');
select is(forth_change_group(pg_temp.person(3),'leave',pg_temp.group_id(),null,null,null),'changed','A member leaves');
select is(forth_read_gym_profile_shares(pg_temp.person(3),pg_temp.group_id()),null::jsonb,'A former member immediately loses access');
select is(jsonb_array_length(forth_read_gym_profile_shares(pg_temp.person(2),pg_temp.group_id())),1,'Departing member shares are removed');
select is(forth_change_group(pg_temp.person(3),'leave',pg_temp.group_id(),null,null,null),'unchanged','Retrying a leave does not change remaining memberships');
select is(forth_change_group(pg_temp.person(1),'invite',pg_temp.group_id(),null,pg_temp.person(12),repeat('c',64)),'changed','Invite the former member again');
select is(forth_change_group(pg_temp.person(3),'accept',null,null,null,repeat('c',64)),'changed','The former member rejoins');
select is(jsonb_array_length(forth_read_gym_profile_shares(pg_temp.person(2),pg_temp.group_id())),1,'A fresh membership does not restore revoked shares');
select is(forth_change_group(pg_temp.person(1),'leave',pg_temp.group_id(),null,null,null),'changed','The owner can also leave');
select is(forth_read_groups(pg_temp.person(2))#>>'{0,role}','owner','Ownership transfers to the longest-standing active member');
select is(forth_read_gym_profile_shares(pg_temp.person(2),pg_temp.group_id()),'[]'::jsonb,'The former owner no longer shares the old profiles');
select is(forth_change_group(pg_temp.person(1),'invite',pg_temp.group_id(),null,pg_temp.person(13),repeat('d',64)),'unavailable','Former owners cannot generate links');
select is(forth_change_group(pg_temp.person(2),'invite',pg_temp.group_id(),null,pg_temp.person(13),repeat('d',64)),'changed','The new owner can invite');
select is(forth_change_group(pg_temp.person(3),'leave',pg_temp.group_id(),null,null,null),'changed','Only the owner is left');
select is(forth_change_group(pg_temp.person(2),'leave',pg_temp.group_id(),null,null,null),'changed','The last owner can leave');
select is(forth_change_group(pg_temp.person(4),'accept',null,null,null,repeat('d',64)),'unavailable','Unused links cannot reopen a closed group');
select is(forth_read_groups(pg_temp.person(2)),'[]'::jsonb,'The closed group disappears from the dashboard');

select * from finish();
rollback;
