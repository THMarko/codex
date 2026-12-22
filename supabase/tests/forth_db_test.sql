begin;
create extension if not exists pgtap with schema extensions;
set search_path to public, extensions;
select no_plan();

insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-000000000001', 'alice@example.test'),
  ('00000000-0000-4000-8000-000000000002', 'bob@example.test');

select ok(not exists (
  select 1
  from pg_class as relation
  join pg_namespace as namespace on namespace.oid = relation.relnamespace
  where namespace.nspname = 'public' and relation.relkind = 'r'
    and not relation.relrowsecurity
), 'RLS is on for every FORTH table');
select ok(not has_table_privilege('anon', 'public.daily_wellness', 'SELECT'), 'Anon has no wellness read grant');
select ok(not has_table_privilege('authenticated', 'public.activity_stream_refs', 'SELECT'), 'Raw stream references are server-private');
select ok(not has_function_privilege('authenticated', 'public.publish_initial_plan(uuid,uuid,text,date,date,text,jsonb,timestamptz)', 'EXECUTE'), 'Client cannot publish a plan directly');
select ok(not has_function_privilege('anon', 'public.begin_intervals_sync(uuid,date,date)', 'EXECUTE'), 'Anon cannot acquire sync lease');
select ok(not has_function_privilege('authenticated', 'public.claim_intervals_export(uuid,uuid)', 'EXECUTE'), 'Client cannot acquire export lease');

set local role service_role;

select throws_ok(
  $$select begin_intervals_sync('00000000-0000-4000-8000-000000000001','2025-07-02','2026-07-04')$$,
  '22023', 'INVALID_SYNC_RANGE', 'Sync bounds prohibit over 366 days'
);
select ok(set_config('forth.sync_run', begin_intervals_sync(
  '00000000-0000-4000-8000-000000000001', '2026-07-01', '2026-07-04'
)::text, true) <> '', 'Owner sync lease acquired');
select is(begin_intervals_sync(
  '00000000-0000-4000-8000-000000000001', '2026-07-01', '2026-07-04'
), null::uuid, 'Concurrent sync fails to acquire lease');

select throws_ok(
  $$select complete_intervals_sync(
    '00000000-0000-4000-8000-000000000002', current_setting('forth.sync_run')::uuid, '[]', '[]'
  )$$,
  '55000', 'SYNC_LEASE_LOST', 'Second owner cannot complete first owner sync'
);

select throws_ok(
  $$select complete_intervals_sync(
    '00000000-0000-4000-8000-000000000001', current_setting('forth.sync_run')::uuid,
    '[{"sourceId":"fixture-A","source":"intervals_icu","localDate":"2026-07-01","sport":"RUN_OUTDOOR","distanceM":5500}]',
    '[{"localDate":"2026-07-04","restingHrBpm":72}]'
  )$$,
  '22023', 'INVALID_WELLNESS_DATE', 'Records outside the half-open interval fail'
);
select is((select count(*) from activities), 0::bigint, 'Failed batch rolls back already processed activity');

select is(complete_intervals_sync(
  '00000000-0000-4000-8000-000000000001',
  current_setting('forth.sync_run')::uuid,
  '[{"sourceId":"fixture-A","source":"intervals_icu","upstreamSource":"GARMIN","localDate":"2026-07-01","sport":"RUN_OUTDOOR","distanceM":5500,"movingS":1650}]',
  '[{"localDate":"2026-07-01","restingHrBpm":72,"caloriesConsumedKcal":2100}]',
  '{"received":3,"restricted":1,"restrictedDays":["2026-07-02"]}'
), '{"activities":1,"wellness":1}'::jsonb, 'Canonical activity and wellness are accepted');
select is((select fetch_status from coverage_manifest), 'PARTIAL_FETCH', 'Restricted history remains partial');
select is((select restricted_days from coverage_manifest), array[date '2026-07-02'], 'Restricted date remains traceable');
select is((select resting_hr_bpm::double precision from daily_wellness), 72::double precision, 'Measured wellness is retained');
select is((select calories_consumed_kcal::double precision from daily_wellness), 2100::double precision, 'Food energy has explicit semantics');
select is((select sleep_seconds::double precision from daily_wellness), null::double precision, 'Missing measurement stays null');
select is(begin_intervals_sync(
  '00000000-0000-4000-8000-000000000001', '2026-07-01', '2026-07-04'
), null::uuid, 'Recently finished sync is throttled');
select ok(set_config('forth.activity_id', (select id::text from activities), true) <> '', 'Activity has canonical key');

update integration_accounts set last_sync_at = clock_timestamp() - interval '1 minute';
select ok(set_config('forth.sync_run', begin_intervals_sync(
  '00000000-0000-4000-8000-000000000001', '2026-07-01', '2026-07-04'
)::text, true) <> '', 'Second batch can start after cooldown');
select is(complete_intervals_sync(
  '00000000-0000-4000-8000-000000000001',
  current_setting('forth.sync_run')::uuid,
  '[{"sourceId":"fixture-A","source":"intervals_icu","upstreamSource":"GARMIN","localDate":"2026-07-01","sport":"RUN_OUTDOOR","distanceM":5600,"movingS":1650}]',
  '[]'
), '{"activities":1,"wellness":0}'::jsonb, 'Correction updates existing record');
select is((select count(*) from activities), 1::bigint, 'Correction creates no duplicate');
select is((select id::text from activities), current_setting('forth.activity_id'), 'Correction keeps canonical ID');
select is((select version from activities), 2, 'Only changed activity gets next version');
select is((select count(*) from daily_wellness), 1::bigint, 'Omission does not delete earlier wellness');
select is((select count(*) from coverage_manifest), 1::bigint, 'Same range refreshes coverage row');
select throws_ok(
  $$insert into activity_sources (user_id,provider,source_id,activity_id,observed_at)
    values ('00000000-0000-4000-8000-000000000002','intervals_icu','fixture-A',current_setting('forth.activity_id')::uuid,now())$$,
  '23503', null, 'Another owner cannot link to canonical activity ID'
);

select is(claim_intervals_export(
  '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000009'
)->>'status', 'disabled', 'Provider writes disabled by default');

select ok(set_config('forth.sessions', jsonb_build_array(
  jsonb_build_object('logicalSessionId', '00000000-0000-4000-8000-000000000011', 'localDate', current_date + 2,
    'sport', 'RUN_OUTDOOR', 'title', 'Test run', 'workout', '{"kind":"test_only"}'::jsonb)
)::text, true) <> '', 'Plan session fixture available');
select is(publish_initial_plan(
  '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000009',
  '2.0.0', current_date, current_date + 14, repeat('a', 64), current_setting('forth.sessions')::jsonb
)->>'status', 'stale', 'Preview without a matching sync watermark cannot publish');
select is((select count(*) from plan_revisions), 0::bigint, 'Stale preview creates no revision');
select is(publish_initial_plan(
  '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000009',
  '2.0.0', current_date, current_date + 14, repeat('a', 64), current_setting('forth.sessions')::jsonb,
  (select last_sync_at from integration_accounts where user_id = '00000000-0000-4000-8000-000000000001')
)->>'status', 'published', 'First plan publishes');
select is(publish_initial_plan(
  '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000009',
  '2.0.0', current_date, current_date + 14, repeat('a', 64), current_setting('forth.sessions')::jsonb,
  (select last_sync_at from integration_accounts where user_id = '00000000-0000-4000-8000-000000000001')
)->>'status', 'replayed', 'Retry of same preview is idempotent');
select is(publish_initial_plan(
  '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000010',
  '2.0.0', current_date, current_date + 14, repeat('b', 64), current_setting('forth.sessions')::jsonb,
  (select last_sync_at from integration_accounts where user_id = '00000000-0000-4000-8000-000000000001')
)->>'status', 'conflict', 'Different preview preserves earlier active revision');
select is((select count(*) from plan_session_versions), 1::bigint, 'Replay creates one stored session');

update integration_accounts set export_enabled = true
  where user_id = '00000000-0000-4000-8000-000000000001' and provider = 'intervals_icu';

select ok(set_config('forth.export_claim', claim_intervals_export(
  '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000009'
)::text, true) <> '', 'Export claim executed');
select is(current_setting('forth.export_claim')::jsonb->>'status', 'claimed', 'Approved future session claimed');
select is(jsonb_array_length(current_setting('forth.export_claim')::jsonb->'sessions'), 1, 'Only one session in claimed plan');
select is(claim_intervals_export(
  '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000009'
)->>'status', 'busy', 'Concurrent export blocked');

select throws_ok(
  $$select complete_intervals_export(
    '00000000-0000-4000-8000-000000000001', (current_setting('forth.export_claim')::jsonb->>'runId')::uuid,
    '[{"logicalSessionId":"00000000-0000-4000-8000-000000000012","externalId":"FORTH:00000000-0000-4000-8000-000000000012","eventId":"12"}]'
  )$$,
  '22023', 'INVALID_EXPORT_RECEIPTS', 'Cannot complete with different session ID'
);
select is(complete_intervals_export(
  '00000000-0000-4000-8000-000000000001', (current_setting('forth.export_claim')::jsonb->>'runId')::uuid,
  '[{"logicalSessionId":"00000000-0000-4000-8000-000000000011","externalId":"FORTH:00000000-0000-4000-8000-000000000011","eventId":"11"}]'
), '{"exported":1}'::jsonb, 'Valid provider receipt persisted');
select is(claim_intervals_export(
  '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000009'
)->>'status', 'complete', 'Already exported revision does not claim again');

set local role authenticated;
set local "request.jwt.claim.sub" = '00000000-0000-4000-8000-000000000001';
select is((select count(*) from activities), 1::bigint, 'Owner can read own activities');
select is((select count(*) from external_session_links), 1::bigint, 'Owner can read own exports');
select throws_ok(
  $$update activities set sport = 'WALK'$$,
  '42501', 'permission denied for table activities', 'Owner cannot modify imported activity directly'
);

set local "request.jwt.claim.sub" = '00000000-0000-4000-8000-000000000002';
select is((select count(*) from activities), 0::bigint, 'Other owner cannot read activities');
select is((select count(*) from daily_wellness), 0::bigint, 'Other owner cannot read wellness');
select is((select count(*) from plan_revisions), 0::bigint, 'Other owner cannot read revisions');
select is((select count(*) from external_session_links), 0::bigint, 'Other owner cannot read export mapping');

set local role anon;
select throws_ok(
  $$select * from daily_wellness$$,
  '42501', 'permission denied for table daily_wellness', 'Anon cannot read sensitive data'
);
reset role;

update integration_accounts set last_sync_at = clock_timestamp() - interval '1 minute';
insert into daily_wellness (user_id, provider, local_date, weight_kg, known_at)
values ('00000000-0000-4000-8000-000000000001', 'manual', '2026-07-01', 73.5, now());
set local role service_role;
select ok(set_config('forth.yearly_sync', begin_intervals_sync(
  '00000000-0000-4000-8000-000000000001', '2025-07-03', '2026-07-04'
)::text, true) <> '', 'Full 366-day import acquires a lease');
select is(complete_intervals_sync(
  '00000000-0000-4000-8000-000000000001', current_setting('forth.yearly_sync')::uuid,
  '[{"sourceId":"fixture-A","source":"intervals_icu","localDate":"2026-07-01","sport":"RUN_OUTDOOR","distanceM":5600}]',
  (select jsonb_agg(jsonb_build_object('localDate', date '2025-07-03' + day, 'weightKg', 70))
   from generate_series(0, 365) as day)
), '{"activities":1,"wellness":366}'::jsonb, '366 wellness rows and the same provider activity are accepted');
select is((select count(*) from activities), 1::bigint, 'Annual reimport keeps one canonical activity');
select is((select weight_kg::double precision from daily_wellness where provider = 'manual'), 73.5::double precision,
  'Imported weights leave the manual measurement untouched');
reset role;

select * from finish();
rollback;
