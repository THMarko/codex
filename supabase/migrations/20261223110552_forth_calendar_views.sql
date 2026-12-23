-- Accept Today layout preferences in the existing owner-scoped sync ledger.
create or replace function public.forth_apply_sync(p_operations jsonb)
returns table (key text, value text, revision bigint)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  owner_id uuid := auth.uid();
  op jsonb;
  op_id uuid;
  stored_op jsonb;
  op_key text;
  op_hash bytea;
  op_value text;
  op_base text;
  op_base_revision bigint;
  op_previous_id uuid;
  applied_revision bigint;
  is_legacy boolean;
  current_entry forth_sync.entries%rowtype;
  next_value text;
  next_revision bigint;
begin
  if owner_id is null then raise insufficient_privilege; end if;
  if jsonb_typeof(p_operations) is distinct from 'array' then
    raise sqlstate '22023' using message = 'INVALID_SYNC_OPERATIONS';
  end if;
  if jsonb_array_length(p_operations) > 20 then
    raise sqlstate '22023' using message = 'INVALID_SYNC_OPERATIONS';
  end if;

  -- Serialize the feed for this account so an acknowledged cursor can never skip a late commit.
  perform pg_advisory_xact_lock(hashtextextended(owner_id::text, 204377));
  select coalesce(max(src.revision), 0) into next_revision from forth_sync.entries as src where src.user_id = owner_id;

  for op in select jsonb_array_elements(p_operations)
  loop
    if jsonb_typeof(op) <> 'object'
      or coalesce(op->>'id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or jsonb_typeof(op->'key') is distinct from 'string'
      or not coalesce(jsonb_typeof(op->'value') in ('string', 'null'), false)
      or not coalesce(jsonb_typeof(op->'base') in ('string', 'null'), false)
      or jsonb_typeof(op->'legacy') is distinct from 'boolean'
      or jsonb_typeof(op->'baseRevision') is distinct from 'number'
      or coalesce(op->>'baseRevision', '') !~ '^[0-9]{1,16}$'
      or (op->>'previousId' is not null
        and ((jsonb_typeof(op->'previousId') is distinct from 'string')
          or (op->>'previousId') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')) then
      raise sqlstate '22023' using message = 'INVALID_SYNC_OPERATION';
    end if;

    op_id := (op->>'id')::uuid;
    op_key := op->>'key';
    op_hash := sha256(convert_to(op_key, 'UTF8'));
    op_value := op->>'value';
    op_base := op->>'base';
    op_base_revision := (op->>'baseRevision')::bigint;
    op_previous_id := (op->>'previousId')::uuid;
    is_legacy := (op->>'legacy')::boolean;
    if op_key not in ('forth.training-profile', 'forth.today-layout.mobile', 'forth.today-layout.desktop', 'forth.calendar.view')
      and op_key !~ '^forth\.(session|approved-plan|folk-dance|personal-event|training-goal|habit-definition|habit|supplement\.(product|reminder|intake)|weight)\..+$' then
      raise sqlstate '22023' using message = 'INVALID_SYNC_KEY';
    end if;

    select receipt.operation into stored_op from forth_sync.receipts as receipt
      where receipt.user_id = owner_id and receipt.id = op_id;
    if found and stored_op is distinct from op then
      raise sqlstate '22023' using message = 'REUSED_SYNC_OPERATION_ID';
    end if;
    select src.* into current_entry from forth_sync.entries as src
      where src.user_id = owner_id and src.key_hash = op_hash;
    if current_entry.key is not null and current_entry.key <> op_key then
      raise sqlstate '22023' using message = 'SYNC_KEY_COLLISION';
    end if;
    if stored_op is null then
      applied_revision := null;
      next_value := op_value;
      if current_entry.key is not null then
        if is_legacy or (current_entry.value is null and (op_base is not null or (
          op_base_revision < current_entry.revision and not exists (
            select 1 from forth_sync.receipts as prev
            where prev.user_id = owner_id and prev.id = op_previous_id
              and prev.applied_revision = current_entry.revision and prev.operation->>'key' = op_key
              and prev.operation->'value' = 'null'::jsonb and prev.operation->'legacy' = 'false'::jsonb
          )
        ))) then
          next_value := current_entry.value;
        elsif op_value is not null and current_entry.value is not null and current_entry.value is distinct from op_base then
          begin
            if jsonb_typeof(op_value::jsonb) = 'object' and jsonb_typeof(current_entry.value::jsonb) = 'object' then
              next_value := forth_sync.merge_json(op_base::jsonb, current_entry.value::jsonb, op_value::jsonb)::text;
              if next_value::jsonb = current_entry.value::jsonb then next_value := current_entry.value; end if;
            end if;
          exception when data_exception then
            next_value := op_value;
          end;
        end if;
      end if;

      if current_entry.key is null or next_value is distinct from current_entry.value then
        next_revision := next_revision + 1;
        insert into forth_sync.entries as target (user_id, key_hash, key, value, revision)
          values (owner_id, op_hash, op_key, next_value, next_revision)
          on conflict (user_id, key_hash) do update
          set value = excluded.value, revision = excluded.revision
          returning target.* into current_entry;
        perform forth_sync.project_entry(op_key);
        applied_revision := next_revision;
      end if;
      insert into forth_sync.receipts (user_id, id, operation, applied_revision)
        values (owner_id, op_id, op, applied_revision);
    end if;

    return query select current_entry.key, current_entry.value, current_entry.revision;
  end loop;
end;
$$;

create or replace function public.forth_change_plan_session(
  p_user_id uuid, p_revision_id uuid, p_session_id uuid, p_mutation_id uuid, p_day date, p_cancel boolean,
  p_title text
)
returns text
language plpgsql
set search_path = ''
as $$
declare
  current_plan public.plan_revisions%rowtype;
  previous public.plan_session_versions%rowtype;
  receipt jsonb;
  intent jsonb := jsonb_build_object('revisionId', p_revision_id, 'sessionId', p_session_id,
    'day', p_day, 'cancel', p_cancel, 'title', p_title);
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 204379));
  select result into receipt from public.mutation_receipts
    where user_id = p_user_id and mutation_id = p_mutation_id and kind = 'intervals_plan_session';
  if found then
    if receipt = intent then return 'replayed'; end if;
    return 'conflict';
  end if;

  select * into current_plan from public.plan_revisions
    where user_id = p_user_id and id = p_revision_id and is_active and status = 'published' for update;
  if not found then return 'conflict'; end if;
  select * into previous from public.plan_session_versions
    where user_id = p_user_id and revision_id = p_revision_id and logical_session_id = p_session_id and status = 'scheduled';
  if not found or previous.local_date < (clock_timestamp() at time zone 'UTC')::date - 1
    or exists (select 1 from public.activity_matches where user_id = p_user_id and logical_session_id = p_session_id and is_current)
    then return 'conflict'; end if;
  if not p_cancel and (
    p_day is null or p_day < (clock_timestamp() at time zone 'UTC')::date - 1
      or p_day < current_plan.starts_on or p_day >= current_plan.ends_before
      or p_title is null or length(trim(p_title)) not between 1 and 200
      or exists (
        select 1 from public.plan_session_versions where user_id = p_user_id and revision_id = p_revision_id
          and status = 'scheduled' and local_date = p_day and logical_session_id <> p_session_id
      )
    ) then return 'invalid'; end if;

  if not p_cancel and p_day is distinct from previous.local_date and (
    exists (select 1 from public.personal_events e where e.user_id = p_user_id and e.cancelled_at is null
      and e.local_date <= p_day and coalesce(e.end_date,e.local_date) >= p_day)
    or exists (
      select 1 from (values (p_day), (case when previous.sport = 'RUN_OUTDOOR' then p_day + 1 end)) as candidate(day)
      where candidate.day is not null and (
        exists (select 1 from public.personal_events e where e.user_id = p_user_id and e.event_type = 'folk_dance'
          and e.local_date = candidate.day and e.cancelled_at is null)
        or (
          not exists (select 1 from public.personal_events e where e.user_id = p_user_id
            and e.event_type = 'folk_dance' and e.local_date = candidate.day)
          and exists (select 1 from public.schedule_rules r where r.user_id = p_user_id and r.rule_type = 'folk_dance'
            and r.effective_from <= candidate.day and (r.effective_until is null or r.effective_until >= candidate.day)
            and r.recurrence->>'weekday' = extract(isodow from candidate.day)::integer::text)
        )
      )
    )
    or (previous.workout->>'role' in ('TEMPO', 'INTERVAL', 'LONG') and exists (
      select 1 from public.plan_session_versions s where s.user_id = p_user_id and s.revision_id = p_revision_id
        and s.logical_session_id <> p_session_id and s.status = 'scheduled' and abs(s.local_date - p_day) <= 1
        and s.workout->>'role' in ('TEMPO', 'INTERVAL', 'LONG')
    ))
  ) then return 'invalid'; end if;

  update public.plan_revisions set is_active = false, status = 'superseded'
    where user_id = p_user_id and id = p_revision_id;
  insert into public.plan_revisions (user_id, id, base_revision_id, policy_id, engine_version, config_version,
    input_fingerprint, starts_on, ends_before, status, is_active, approved_at)
  values (p_user_id, p_mutation_id, p_revision_id, current_plan.policy_id,
    current_plan.engine_version, current_plan.config_version,
    encode(sha256(convert_to(current_plan.input_fingerprint || intent::text, 'UTF8')), 'hex'),
    current_plan.starts_on, current_plan.ends_before, 'published', true, clock_timestamp());

  insert into public.plan_session_versions (user_id, revision_id, logical_session_id, local_date,
    start_time_local, sport, title, workout, status)
  select user_id, p_mutation_id, logical_session_id,
    case when logical_session_id = p_session_id and not p_cancel then p_day else local_date end,
    start_time_local, sport,
    case when logical_session_id = p_session_id and not p_cancel then trim(p_title) else title end,
    workout, case when logical_session_id = p_session_id and p_cancel
      then case when p_title = 'skip' then 'skipped' else 'cancelled' end else status end
  from public.plan_session_versions where user_id = p_user_id and revision_id = p_revision_id;

  insert into public.mutation_receipts (user_id, mutation_id, kind, result)
    values (p_user_id, p_mutation_id, 'intervals_plan_session', intent);
  return 'changed';
end;
$$;
