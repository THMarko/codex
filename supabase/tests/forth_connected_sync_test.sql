begin;
create extension if not exists pgtap with schema extensions;
set local search_path = extensions, public;
select no_plan();

insert into auth.users (id, email) values
 ('00000000-0000-4000-8000-000000000001', 'connected@test.invalid'),
 ('00000000-0000-4000-8000-000000000002', 'other@test.invalid');

select ok(not has_table_privilege('authenticated','public.intervals_activity_details','SELECT'),
  'Raw streams are server private');
select ok(not has_function_privilege('anon','public.forth_claim_intervals_plan_job(uuid)','EXECUTE'),
  'Anonymous role cannot claim exports');
select ok(not has_function_privilege('authenticated','public.forth_change_intervals_match(uuid,uuid,uuid,uuid,uuid)','EXECUTE'),
  'Match mutations must come from the authorized backend');

select set_config('forth.connected_owner', '00000000-0000-4000-8000-000000000001', true);
select set_config('forth.connected_day', ((clock_timestamp() at time zone 'UTC')::date + 1)::text, true);
select set_config('forth.connected_past', ((clock_timestamp() at time zone 'UTC')::date - 1)::text, true);
select set_config('forth.connected_end', ((clock_timestamp() at time zone 'UTC')::date + 1)::text, true);

set local role service_role;
select set_config('forth.connected_run', begin_intervals_sync(current_setting('forth.connected_owner')::uuid,
  current_setting('forth.connected_past')::date, current_setting('forth.connected_end')::date)::text, true);

select is(forth_finish_intervals_refresh(current_setting('forth.connected_owner')::uuid,
  current_setting('forth.connected_run')::uuid,
  jsonb_build_array(
    jsonb_build_object('sourceId','active','source','intervals_icu','sport','RUN_OUTDOOR',
      'localDate',current_setting('forth.connected_past'),'distanceM',5000,'pairedEventId',77),
    jsonb_build_object('sourceId','deleted','source','intervals_icu','sport','RUN_OUTDOOR',
      'localDate',current_setting('forth.connected_past'),'distanceM',5200)
  ), jsonb_build_array(jsonb_build_object('localDate', current_setting('forth.connected_past'),'weightKg',72,'bodyFatPercent',19)),
  '{}','{}'), '{"activities":2,"wellness":1}'::jsonb, 'Initial import saves source summaries and composition');
select set_config('forth.connected_activity', (select activity_id::text from activity_sources where source_id='active'), true);
select is((select paired_event_id from activity_sources where source_id='active'), 77::bigint,
  'Stores the provider pairing identifier');
select lives_ok($$select forth_cache_intervals_detail(current_setting('forth.connected_owner')::uuid,
  current_setting('forth.connected_activity')::uuid,1,'{"streams":[],"intervals":[]}')$$,
  'Stores cached details for the matching owner and version');
select lives_ok($$select forth_cache_intervals_detail('00000000-0000-4000-8000-000000000002',
  current_setting('forth.connected_activity')::uuid,1,'{"streams":[]}')$$,
  'A different owner cannot create a cache for the activity');
select is((select count(*) from intervals_activity_details), 1::bigint, 'Only the owned cache exists');

update integration_accounts set last_sync_at = clock_timestamp() - interval '1 minute';
select set_config('forth.connected_run', begin_intervals_sync(current_setting('forth.connected_owner')::uuid,
  current_setting('forth.connected_past')::date, current_setting('forth.connected_end')::date)::text, true);
select is(forth_finish_intervals_refresh(current_setting('forth.connected_owner')::uuid,
  current_setting('forth.connected_run')::uuid,
  jsonb_build_array(jsonb_build_object('sourceId','active','source','intervals_icu','sport','RUN_OUTDOOR',
    'localDate', current_setting('forth.connected_past'),'distanceM',5000)),
  jsonb_build_array(jsonb_build_object('localDate', current_setting('forth.connected_past'),'restingHrBpm',53)),
  '{}',array['active','deleted']), '{"activities":1,"wellness":1}'::jsonb,
  'Only an absent provider identifier can be tombstoned');
select is((select count(*) from activity_sources where provider_deleted_at is not null), 1::bigint, 'Marks one provider source deleted');
select is((select count(*) from activities), 2::bigint, 'Retains the underlying canonical record');
select is((select body_fat_percent::double precision from daily_wellness), 19::double precision, 'Preserves observed composition on partial wellness rows');
select is((select weight_kg::double precision from daily_wellness), 72::double precision, 'Preserves observed weight on partial wellness rows');

insert into plan_revisions (user_id,id,engine_version,input_fingerprint,starts_on,ends_before,status,is_active,approved_at)
values (current_setting('forth.connected_owner')::uuid,'00000000-0000-4000-8000-000000000011','test',repeat('a',64),
  current_setting('forth.connected_past')::date,current_setting('forth.connected_day')::date+7,'published',true,clock_timestamp());
insert into plan_session_versions (user_id,revision_id,logical_session_id,local_date,sport,title,workout)
values (current_setting('forth.connected_owner')::uuid,'00000000-0000-4000-8000-000000000011',
  '00000000-0000-4000-8000-000000000013',current_setting('forth.connected_day')::date,'RUN_OUTDOOR','Initial','{}');
select is((select count(*) from outbox_jobs where status='pending'), 1::bigint, 'Approving a supported workout queues export');
select is(forth_claim_intervals_plan_job(current_setting('forth.connected_owner')::uuid), null::jsonb, 'No remote export before opt-in');
update integration_accounts set export_enabled=true;
select set_config('forth.connected_job', forth_claim_intervals_plan_job(current_setting('forth.connected_owner')::uuid)::text, true);
select is(forth_claim_intervals_plan_job(current_setting('forth.connected_owner')::uuid), null::jsonb, 'A running job excludes a concurrent claim');
select is(forth_change_plan_session(current_setting('forth.connected_owner')::uuid,
  '00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000013','00000000-0000-4000-8000-000000000012',
  current_setting('forth.connected_day')::date+1,false,'Moved'), 'changed','Rescheduling creates an approved revision');
select is(forth_change_plan_session(current_setting('forth.connected_owner')::uuid,
  '00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000013','00000000-0000-4000-8000-000000000012',
  current_setting('forth.connected_day')::date+1,false,'Moved'), 'replayed','Retried approval is idempotent');
select ok(forth_finish_intervals_plan_job(current_setting('forth.connected_owner')::uuid,
  'intervals:00000000-0000-4000-8000-000000000013', (current_setting('forth.connected_job')::jsonb->>'lease')::timestamptz,
  '00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000013',
  '77','exported',null), 'A worker records the remote ID even when its job was superseded during export');
select set_config('forth.connected_job', forth_claim_intervals_plan_job(current_setting('forth.connected_owner')::uuid)::text, true);
select is(current_setting('forth.connected_job')::jsonb->>'title','Moved','The latest desired revision is queued after the earlier worker finishes');
select is(current_setting('forth.connected_job')::jsonb->>'remoteId','77','Reschedule reuses the previous remote mapping');

select is(forth_apply_intervals_matches(current_setting('forth.connected_owner')::uuid,'00000000-0000-4000-8000-000000000012',
  jsonb_build_array(jsonb_build_object('activity_id',current_setting('forth.connected_activity'),
    'session_id','00000000-0000-4000-8000-000000000013','confidence',0.95))), 1, 'Persists a high-confidence match');
select ok(forth_change_intervals_match(current_setting('forth.connected_owner')::uuid,
  '00000000-0000-4000-8000-000000000012','00000000-0000-4000-8000-000000000013',null,
  current_setting('forth.connected_activity')::uuid), 'Owner can undo the match');
select is(forth_apply_intervals_matches(current_setting('forth.connected_owner')::uuid,'00000000-0000-4000-8000-000000000012',
  jsonb_build_array(jsonb_build_object('activity_id',current_setting('forth.connected_activity'),
    'session_id','00000000-0000-4000-8000-000000000013','confidence',0.95))), 0, 'A deliberate unlink survives a retry');
insert into public.schedule_rules(user_id, version, rule_type, recurrence, effective_from)
values (current_setting('forth.connected_owner')::uuid, 1, 'folk_dance',
  jsonb_build_object('weekday', extract(isodow from current_setting('forth.connected_day')::date + 3)::integer),
  current_setting('forth.connected_past')::date);

select is(forth_change_plan_session(current_setting('forth.connected_owner')::uuid,
  '00000000-0000-4000-8000-000000000012','00000000-0000-4000-8000-000000000013','00000000-0000-4000-8000-000000000014',
  current_setting('forth.connected_day')::date+2,false,'Before dance'), 'invalid',
  'A run cannot move to the day before recurring folk dance');

select is(forth_change_plan_session(current_setting('forth.connected_owner')::uuid,
  '00000000-0000-4000-8000-000000000012','00000000-0000-4000-8000-000000000013','00000000-0000-4000-8000-000000000014',
  null,true,'skip'), 'changed','Skipping an approved workout publishes a new revision');
select is((select status from plan_session_versions
  where revision_id='00000000-0000-4000-8000-000000000014'), 'skipped','A skipped workout remains in Calendar history');
select is((select diff->>'reason' from decisions where revision_id='00000000-0000-4000-8000-000000000014'),
  'Workout skipped','Engine History records the approved change');
select is(forth_change_plan_session(current_setting('forth.connected_owner')::uuid,
  '00000000-0000-4000-8000-000000000014','00000000-0000-4000-8000-000000000013','00000000-0000-4000-8000-000000000015',
  current_setting('forth.connected_day')::date+1,false,'Moved'), 'changed','Reverse a skip through a validated new revision');
select is((select status from plan_session_versions where revision_id='00000000-0000-4000-8000-000000000015'),
  'scheduled','The new revision restores the skipped session');
select is((forth_save_workout_feedback(current_setting('forth.connected_owner')::uuid,
  current_setting('forth.connected_activity')::uuid,0,7.5,'tired','Kept easy') ->> 'effort_cr10')::numeric,
  7.5::numeric, 'Saves measured perceived exertion and optional feedback');
select is(forth_save_workout_feedback(current_setting('forth.connected_owner')::uuid,
  current_setting('forth.connected_activity')::uuid,0,8,'usual','Stale write'), null::jsonb,
  'A stale device cannot overwrite newer feedback');
select is(forth_save_workout_feedback('00000000-0000-4000-8000-000000000002',
  current_setting('forth.connected_activity')::uuid,0,8,'usual','Other account'), null::jsonb,
  'Another owner cannot write feedback on the workout');
reset role;
select * from finish();
rollback;
