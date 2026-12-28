begin;
create extension if not exists pgtap with schema extensions;
set local search_path = extensions, public;
select no_plan();

insert into auth.users(id,email) values
 ('00000000-0000-4000-8000-000000000001','notice-owner@test.invalid'),
 ('00000000-0000-4000-8000-000000000002','notice-friend@test.invalid'),
 ('00000000-0000-4000-8000-000000000003','notice-other@test.invalid');
select set_config('forth.notice_owner','00000000-0000-4000-8000-000000000001',true);
select set_config('forth.notice_friend','00000000-0000-4000-8000-000000000002',true);
select set_config('forth.notice_other','00000000-0000-4000-8000-000000000003',true);
select set_config('forth.notice_group','00000000-0000-4000-8000-000000000004',true);
select set_config('forth.notice_zone','Pacific/Honolulu',true);

insert into public.together_groups(id,owner_id,name)
values(current_setting('forth.notice_group')::uuid,current_setting('forth.notice_friend')::uuid,'Synthetic friends');
insert into public.together_memberships(group_id,user_id,joined_at)
values (current_setting('forth.notice_group')::uuid,current_setting('forth.notice_owner')::uuid,now()-interval '1 day'),
 (current_setting('forth.notice_group')::uuid,current_setting('forth.notice_friend')::uuid,now()-interval '1 day');
insert into public.workout_sessions(user_id,id,revision,status,started_at,finished_at,local_date,time_zone,title,notes,gym_workout,gym_sets)
select member.id,w.id,1,'completed',now()-interval '70 minutes',now()-interval '2 minutes',current_date,'UTC','Private training title','','{}','[{}]'
from (values (current_setting('forth.notice_owner')::uuid),(current_setting('forth.notice_friend')::uuid)) member(id)
cross join (values ('00000000-0000-4000-8000-000000000005'::uuid),('00000000-0000-4000-8000-000000000006'::uuid)) w(id)
where member.id=current_setting('forth.notice_friend')::uuid or w.id='00000000-0000-4000-8000-000000000005';
insert into public.together_workout_shares(group_id,user_id,session_id,shared_at)
values(current_setting('forth.notice_group')::uuid,current_setting('forth.notice_friend')::uuid,
 '00000000-0000-4000-8000-000000000005',now()-interval '90 seconds');
insert into public.together_assets(group_id,id,author_id,kind)
values(current_setting('forth.notice_group')::uuid,'00000000-0000-4000-8000-000000000007',current_setting('forth.notice_friend')::uuid,'program');
insert into public.together_asset_versions(group_id,asset_id,revision,draft,published_at)
values(current_setting('forth.notice_group')::uuid,'00000000-0000-4000-8000-000000000007',1,'{}',now()-interval '3 minutes');
insert into public.supplements(user_id,id,name,reminder_time)
values (current_setting('forth.notice_owner')::uuid,'00000000-0000-4000-8000-000000000008','Private supplement name',
 date_trunc('minute',(now() at time zone current_setting('forth.notice_zone')) - interval '5 minutes')::time);

select ok(not has_table_privilege('authenticated','public.forth_notification_inbox','SELECT'),'Inbox rows are backend private');
select ok(not has_function_privilege('authenticated','public.forth_notification_inbox(uuid,text,text,uuid[])','EXECUTE'),'Authenticated users cannot choose another owner');
select ok(not has_function_privilege('anon','public.forth_notification_settings(uuid,integer,text[],time,time,time)','EXECUTE'),'Anonymous updates are denied');

set local role service_role;
select is(forth_notification_inbox(current_setting('forth.notice_owner')::uuid,current_setting('forth.notice_zone'),'poll')->'items','[]'::jsonb,
 'Notifications start off');
select ok(forth_notification_settings(current_setting('forth.notice_owner')::uuid,0,array['workout','together','program','reminder','supplements'],
 ((now() at time zone current_setting('forth.notice_zone'))-interval '1 hour')::time,
 ((now() at time zone current_setting('forth.notice_zone'))+interval '1 hour')::time,
 date_trunc('minute',(now() at time zone current_setting('forth.notice_zone'))-interval '10 minutes')::time),'Opt in and quiet hours save');
select is(forth_notification_inbox(current_setting('forth.notice_owner')::uuid,current_setting('forth.notice_zone'),'poll')->'items','[]'::jsonb,
 'Historical events are not replayed at opt-in');
select ok(not forth_notification_settings(current_setting('forth.notice_owner')::uuid,0,array['workout'],'00:00','00:00','14:00'),
 'Stale cross-device preference edits are rejected');

update public.forth_notification_preferences set enabled_since=(
 select jsonb_object_agg(k,to_jsonb(now()-interval '2 hours'))
 from jsonb_object_keys(enabled_since) k
) where user_id=current_setting('forth.notice_owner')::uuid;
select set_config('forth.notice_response',
 forth_notification_inbox(current_setting('forth.notice_owner')::uuid,current_setting('forth.notice_zone'),'poll')::text,true);
select is((current_setting('forth.notice_response')::jsonb->>'quiet')::boolean,true,'Quiet hours apply in the account time zone');
select is(current_setting('forth.notice_response')::jsonb->>'alertId',null::text,'Quiet hours suppress alerts');
select is(jsonb_array_length(current_setting('forth.notice_response')::jsonb->'items'),5,'Only opted-in, valid events reach the inbox');
select ok(not current_setting('forth.notice_response') like '%Private%', 'Private source titles are absent');
select is((select count(*)::integer from public.forth_notification_inbox where user_id=current_setting('forth.notice_owner')::uuid and kind='together'),
 1,'Unshared workout creates no friend notification');
select is((select occurred_at from public.forth_notification_inbox where user_id=current_setting('forth.notice_owner')::uuid and kind='supplements'),
 (date_trunc('minute',(now() at time zone current_setting('forth.notice_zone'))-interval '5 minutes') at time zone current_setting('forth.notice_zone')),
 'Supplement notification respects the exact saved minute');
select is(forth_notification_inbox(current_setting('forth.notice_other')::uuid,'UTC','poll')->'items','[]'::jsonb,'Another owner sees none of these events');

update public.forth_notification_preferences set quiet_start='00:00',quiet_end='00:00'
where user_id=current_setting('forth.notice_owner')::uuid;
select set_config('forth.notice_delivered',
 forth_notification_inbox(current_setting('forth.notice_owner')::uuid,current_setting('forth.notice_zone'),'poll')->>'alertId',true);
select ok(length(current_setting('forth.notice_delivered'))=36,'One event is claimed after quiet hours');
select is(forth_notification_inbox(current_setting('forth.notice_owner')::uuid,current_setting('forth.notice_zone'),'poll')->>'alertId',null::text,
 'Another device cannot claim or repeat an immediate alert');
select is((select count(*)::integer from public.forth_notification_inbox where user_id=current_setting('forth.notice_owner')::uuid),5,
 'Polling never duplicates rows');
select set_config('forth.notice_read_result',
 forth_notification_inbox(current_setting('forth.notice_owner')::uuid,current_setting('forth.notice_zone'),'read',
 array[current_setting('forth.notice_delivered')::uuid])::text,true);
select is((select (item->>'read')::boolean from jsonb_array_elements(current_setting('forth.notice_read_result')::jsonb->'items') item
 where item->>'id'=current_setting('forth.notice_delivered')),true,'Read status persists for the same account');

update public.forth_notification_inbox set notified_at=now()-interval '2 hours'
where user_id=current_setting('forth.notice_owner')::uuid and kind in ('together','program','workout');
select is(forth_notification_inbox(current_setting('forth.notice_owner')::uuid,current_setting('forth.notice_zone'),'poll')->>'alertId',null::text,
 'The rolling daily cap suppresses excess alerts');

delete from public.together_workout_shares where group_id=current_setting('forth.notice_group')::uuid;
update public.together_assets set revoked_at=now() where group_id=current_setting('forth.notice_group')::uuid;
insert into public.supplement_checkins(user_id,supplement_id,local_date,taken)
values(current_setting('forth.notice_owner')::uuid,'00000000-0000-4000-8000-000000000008',
 (now() at time zone current_setting('forth.notice_zone'))::date,true);
select is(jsonb_array_length(forth_notification_inbox(current_setting('forth.notice_owner')::uuid,
 current_setting('forth.notice_zone'),'get')->'items'),2,'Revoked shares and completed supplement reminders disappear');

select ok(forth_notification_settings(current_setting('forth.notice_owner')::uuid,1,array[]::text[],'00:00','00:00','14:00'),
 'All categories can be switched off');
select is(forth_notification_inbox(current_setting('forth.notice_owner')::uuid,current_setting('forth.notice_zone'),'get')->'items',
 '[]'::jsonb,'Turning off notifications hides old items');
reset role;
select * from finish();
rollback;
