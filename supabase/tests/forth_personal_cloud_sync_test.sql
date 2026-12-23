begin;
create extension if not exists pgtap with schema extensions;
set search_path to public, extensions;
select no_plan();

insert into auth.users (id, email) values
  ('00000000-0000-4000-8200-000000000001', 'sync-first@example.test'),
  ('00000000-0000-4000-8200-000000000002', 'sync-second@example.test');

create function pg_temp.sync_op(
  op_id integer, key text, value text, base text default null, base_revision bigint default 0,
  legacy boolean default false, previous_id integer default null
)
returns jsonb
language sql
as $$
  select jsonb_build_object(
    'id', '00000000-0000-4000-8300-' || lpad(op_id::text, 12, '0'),
    'key', key, 'value', value, 'base', base, 'baseRevision', base_revision, 'legacy', legacy,
    'previousId', case when previous_id is not null
      then '00000000-0000-4000-8300-' || lpad(previous_id::text, 12, '0') end
  )
$$;

select ok(not has_function_privilege('anon', 'public.forth_read_sync(bigint)', 'execute'), 'Anonymous clients cannot read the sync feed');
select ok(not has_function_privilege('anon', 'public.forth_apply_sync(jsonb)', 'execute'), 'Anonymous clients cannot write the sync feed');
select ok(not has_table_privilege('authenticated', 'public.activities', 'insert'), 'Canonical activity writes are restricted');
select ok(not has_table_privilege('authenticated', 'forth_sync.receipts', 'update'), 'Operation receipts are append-only');

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8200-000000000001', true);

select is((select revision from forth_apply_sync(jsonb_build_array(
  pg_temp.sync_op(1, 'forth.approved-plan.fixture', '{"sessions":{"one":{"note":"base","day":"2026-07-01"}}}', null, 0, true)
))), 1::bigint, 'First legacy import creates one revision');

select is((select revision from forth_apply_sync(jsonb_build_array(
  pg_temp.sync_op(1, 'forth.approved-plan.fixture', '{"sessions":{"one":{"note":"base","day":"2026-07-01"}}}', null, 0, true)
))), 1::bigint, 'Retrying a lost response keeps the existing revision');

select is((select revision from forth_apply_sync(jsonb_build_array(
  pg_temp.sync_op(2, 'forth.approved-plan.fixture', '{"sessions":{"one":{"note":"base","day":"2026-07-01"}}}', null, 0, true)
))), 1::bigint, 'Importing the same legacy item on another device does not duplicate it');

select is((select revision from forth_apply_sync(jsonb_build_array(
  pg_temp.sync_op(3, 'forth.approved-plan.fixture', '{"sessions":{"one":{"note":"different legacy","day":"2026-07-01"}}}', null, 0, true)
))), 1::bigint, 'Legacy collision keeps the current value');
select is((select operation->>'value' from forth_sync.receipts where id = '00000000-0000-4000-8300-000000000003'),
  '{"sessions":{"one":{"note":"different legacy","day":"2026-07-01"}}}', 'Original losing legacy value is retained');

select is((select revision from forth_apply_sync(jsonb_build_array(
  pg_temp.sync_op(4, 'forth.approved-plan.fixture', '{"sessions":{"one":{"note":"phone","day":"2026-07-01"}}}',
    '{"sessions":{"one":{"note":"base","day":"2026-07-01"}}}', 1)
))), 2::bigint, 'First device edit advances the feed');
select is((select value::jsonb from forth_apply_sync(jsonb_build_array(
  pg_temp.sync_op(5, 'forth.approved-plan.fixture', '{"sessions":{"one":{"note":"base","day":"2026-07-02"}}}',
    '{"sessions":{"one":{"note":"base","day":"2026-07-01"}}}', 1)
))), '{"sessions":{"one":{"note":"phone","day":"2026-07-02"}}}'::jsonb, 'Concurrent edits to different nested fields merge');
select is((select revision from forth_apply_sync(jsonb_build_array(
  pg_temp.sync_op(4, 'forth.approved-plan.fixture', '{"sessions":{"one":{"note":"phone","day":"2026-07-01"}}}',
    '{"sessions":{"one":{"note":"base","day":"2026-07-01"}}}', 1)
))), 3::bigint, 'An older retry returns the latest committed row');

select is((select value from forth_apply_sync(jsonb_build_array(
  pg_temp.sync_op(6, 'forth.approved-plan.fixture', null, '{"sessions":{"one":{"note":"phone","day":"2026-07-01"}}}', 2)
))), null::text, 'Deletion records a tombstone even after a concurrent update');
select is((select value from forth_apply_sync(jsonb_build_array(
  pg_temp.sync_op(7, 'forth.approved-plan.fixture', '{"sessions":{"one":{"note":"offline","day":"2026-07-02"}}}',
    '{"sessions":{"one":{"note":"phone","day":"2026-07-02"}}}', 3)
))), null::text, 'Offline edit cannot resurrect a deletion');
select is((select value from forth_apply_sync(jsonb_build_array(
  pg_temp.sync_op(8, 'forth.approved-plan.fixture', 'legacy', null, 0, true)
))), null::text, 'Legacy import cannot resurrect a deletion');
select is((select value from forth_apply_sync(jsonb_build_array(
  pg_temp.sync_op(9, 'forth.approved-plan.fixture', 'stale create')
))), null::text, 'Unaware creation cannot resurrect a deletion');
select is((select revision from forth_apply_sync(jsonb_build_array(
  pg_temp.sync_op(10, 'forth.approved-plan.fixture', 'recreated offline', null, 3, false, 6)
))), 5::bigint, 'Offline recreation following its accepted queued deletion is retained');

select results_eq(
  $$select revision from forth_apply_sync(jsonb_build_array(
    pg_temp.sync_op(11, 'forth.approved-plan.fixture', null, 'recreated offline', 5),
    pg_temp.sync_op(12, 'forth.approved-plan.fixture', 'explicit restore', null, 6),
    pg_temp.sync_op(13, 'forth.approved-plan.fixture', null, 'explicit restore', 7),
    pg_temp.sync_op(14, 'forth.approved-plan.fixture', 'wrong predecessor', null, 5, false, 11)
  ))$$, $$values (6::bigint), (7::bigint), (8::bigint), (8::bigint)$$,
  'A known tombstone can be restored but an obsolete deletion receipt cannot restore it again'
);

select throws_ok(
  $$select * from forth_apply_sync(jsonb_build_array(
     pg_temp.sync_op(15, 'forth.session.rolled-back', 'unused'),
     pg_temp.sync_op(16, 'forth.greeting.last', 'device-only')
  ))$$,
  '22023', 'INVALID_SYNC_KEY', 'Keys outside the migration allowlist are rejected'
);
select is((select count(*) from forth_read_sync(8)), 0::bigint, 'Invalid later operation rolls back the entire batch');
select throws_ok(
  $$select * from forth_apply_sync(jsonb_build_array(pg_temp.sync_op(13, 'forth.session.reused', 'different')))$$,
  '22023', 'REUSED_SYNC_OPERATION_ID', 'Reusing an operation identifier for new data is rejected'
);

select is((select count(*) from forth_apply_sync(jsonb_build_array(
  pg_temp.sync_op(21, 'forth.session.fixture', '{"day":"2026-07-03","sport":"Run","note":"Session note"}', null, 0, true),
  pg_temp.sync_op(22, 'forth.habit.2026-07-03.custom:stretch', '1', null, 0, true),
  pg_temp.sync_op(23, 'forth.habit-definition.stretch', '{"name":"Stretch","weeklyTarget":3}', null, 0, true),
  pg_temp.sync_op(24, 'forth.supplement.reminder.mg', '08:15', null, 0, true),
  pg_temp.sync_op(25, 'forth.supplement.intake.2026-07-03.mg', '1', null, 0, true),
  pg_temp.sync_op(26, 'forth.supplement.product.mg', 'Magnesium', null, 0, true),
  pg_temp.sync_op(27, 'forth.folk-dance.Friday', '1', null, 0, true),
  pg_temp.sync_op(28, 'forth.folk-dance.2026-07-03', '0', null, 0, true),
  pg_temp.sync_op(29, 'forth.personal-event.fixture', '{"day":"2026-07-03","name":"Birthday"}', null, 0, true),
  pg_temp.sync_op(30, 'forth.training-goal.fixture', '{"name":"Move","sport":"Walk","priority":"Low"}', null, 0, true),
  pg_temp.sync_op(31, 'forth.training-profile', '{"version":1,"availability":[],"equipment":[],"constraints":"note"}', null, 0, true),
  pg_temp.sync_op(32, 'forth.weight.first', '{"day":"2026-07-03","kg":67,"savedAt":1782993600000}', null, 0, true),
  pg_temp.sync_op(33, 'forth.weight.second', '{"day":"2026-07-03","kg":68,"savedAt":1782993900000}', null, 0, true),
  pg_temp.sync_op(34, 'forth.weight.malformed', 'historical invalid JSON', null, 0, true),
  pg_temp.sync_op(35, 'forth.supplement.product.' || repeat('x', 5000), repeat('m', 5000), null, 0, true)
))), 15::bigint, 'Browser values are preserved, including long keys and malformed typed data');

select is((select sport::text from activities), 'RUN_OUTDOOR', 'Manual workout maps to canonical activity');
select is((select provider from activity_sources), 'manual', 'Manual workout preserves its source');
select is((select note from workout_feedback), 'Session note', 'Completed workout note maps to feedback');
select is((select count(*) from habit_checkins where completed), 1::bigint, 'Out-of-order custom habit check-in is projected');
select is((select reminder_time from supplements), '08:15'::time, 'Out-of-order supplement reminder is projected');
select is((select count(*) from supplement_checkins where taken), 1::bigint, 'Out-of-order supplement intake is projected');
select is((select recurrence->>'weekday' from schedule_rules), '5', 'Recurring dance preference reuses schedule rules');
select is((select count(*) from personal_events where event_type = 'folk_dance' and cancelled_at is not null),
  1::bigint, 'Explicit no-dance override is preserved');
select is((select title from personal_events where event_type = 'personal'), 'Birthday', 'Personal events reuse the calendar table');
select is((select name from training_goals), 'Move', 'Training goals reuse the canonical table');
select is((select settings->>'constraints' from athlete_settings), 'note', 'Profile and availability reuse athlete settings');
select is((select count(*) from weight_measurements where local_date = '2026-07-03'), 2::bigint, 'Distinct measurements on the same day are retained');
select is((select value from forth_read_sync(8) where key = 'forth.weight.malformed'), 'historical invalid JSON', 'Typed projection errors leave the browser value intact');

select set_config('request.jwt.claim.sub', '00000000-0000-4000-8200-000000000002', true);
select is((select count(*) from forth_read_sync(0)), 0::bigint, 'Another account sees no journal rows');
select is((select count(*) from forth_sync.receipts), 0::bigint, 'Another account sees no operation history');
select is((select count(*) from weight_measurements), 0::bigint, 'Another account sees no measurements');
select is((select count(*) from activities), 0::bigint, 'Another account sees no manual workouts');
select throws_ok(
  $$insert into forth_sync.entries (user_id, key_hash, key, revision)
    select '00000000-0000-4000-8200-000000000001', sha256(convert_to('forth.session.foreign', 'UTF8')),
      'forth.session.foreign', 100$$,
  '42501', null, 'RLS rejects assigning a pending write to another user'
);
select is((select revision from forth_apply_sync(jsonb_build_array(
  pg_temp.sync_op(1, 'forth.approved-plan.fixture', 'second account')
))), 1::bigint, 'Identifiers and feed revisions are independent per account');
select is((select value from forth_read_sync(0)), 'second account', 'Second account retrieves only its own value');

select set_config('request.jwt.claim.sub', '00000000-0000-4000-8200-000000000001', true);
select is((select count(*) from forth_apply_sync(jsonb_build_array(
  pg_temp.sync_op(470, 'forth.today-layout.mobile', '{"order":["activity","habits","focus"],"hidden":[]}'),
  pg_temp.sync_op(472, 'forth.calendar.view', 'week'),
  pg_temp.sync_op(471, 'forth.today-layout.desktop', '{"order":["focus","activity","habits"],"hidden":["habits"]}')
))), 3::bigint, 'Calendar view and Today layouts are independently writable for the same owner');
select is((select value from forth_read_sync(0) where key = 'forth.calendar.view'), 'week', 'Calendar view is returned through sync');
select is((select count(*) from forth_read_sync(0) where key like 'forth.today-layout.%'), 2::bigint,
  'Today layouts are returned on the sync feed');
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8200-000000000002', true);
select is((select count(*) from forth_read_sync(0) where key like 'forth.today-layout.%'), 0::bigint,
  'Another account cannot see Today layouts');

reset role;
select * from finish();
rollback;
