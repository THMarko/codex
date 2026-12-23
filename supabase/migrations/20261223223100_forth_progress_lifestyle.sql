alter table public.supplements add column dosage text check (length(dosage) <= 150);

create or replace function forth_sync.project_entry(p_key text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner_id uuid := auth.uid();
  item_id uuid := forth_sync.projected_id(p_key);
  raw text;
  item jsonb;
  suffix text;
  local_day date;
  parsed_sport public.forth_sport;
  lookup_name text;
  time_value time;
  weekday_no integer;
  dosage_text text;
  archive_time timestamptz;
  observed_at timestamptz := clock_timestamp();
begin
  if owner_id is null then
    raise insufficient_privilege;
  end if;
  select src.value into raw from forth_sync.entries as src
    where src.user_id = owner_id and src.key_hash = sha256(convert_to(p_key, 'UTF8')) and src.key = p_key;
  if not found then return; end if;

  if p_key like 'forth.habit.%' or p_key like 'forth.supplement.intake.%' then
    suffix := substring(p_key from '^forth\.(?:habit|supplement\.intake)\.([0-9]{4}-[0-9]{2}-[0-9]{2})\.');
    if suffix is null then return; end if;
    local_day := suffix::date;

    if p_key like 'forth.habit.%' then
      suffix := substr(p_key, length('forth.habit.') + 12);
      if starts_with(suffix, 'custom:') then
        item_id := forth_sync.projected_id('forth.habit-definition.' || substr(suffix, 8));
      elsif suffix in ('Meditation', 'Reading', 'Supplements', 'Mobility') then
        item_id := forth_sync.projected_id('built-in-habit:' || suffix);
        insert into public.habits(user_id, id, name) values (owner_id, item_id, suffix)
          on conflict (user_id, id) do nothing;
      else
        return;
      end if;
      insert into public.habit_checkins(user_id, habit_id, local_date, completed, updated_at)
        select owner_id, item_id, local_day, coalesce(raw = '1', false), observed_at
        where exists (select 1 from public.habits where user_id = owner_id and id = item_id)
        on conflict (user_id, habit_id, local_date) do update
        set completed = excluded.completed, updated_at = excluded.updated_at;
    else
      item_id := forth_sync.projected_id('forth.supplement.product.'
        || substr(p_key, length('forth.supplement.intake.') + 12));
      insert into public.supplement_checkins(user_id, supplement_id, local_date, taken, updated_at)
        select owner_id, item_id, local_day, coalesce(raw = '1', false), observed_at
        where exists (select 1 from public.supplements where user_id = owner_id and id = item_id)
        on conflict (user_id, supplement_id, local_date) do update
        set taken = excluded.taken, updated_at = excluded.updated_at;
    end if;

  elsif p_key like 'forth.supplement.reminder.%' then
    suffix := substr(p_key, length('forth.supplement.reminder.') + 1);
    if raw is not null and raw !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then return; end if;
    update public.supplements set reminder_time = raw::time
      where user_id = owner_id and id = forth_sync.projected_id('forth.supplement.product.' || suffix)
        and archived_at is null
        and not exists (select 1 from forth_sync.entries as definition where definition.user_id = owner_id
          and definition.key = 'forth.supplement.product.' || suffix and left(definition.value, 1) = '{');

  elsif p_key like 'forth.supplement.product.%' then
    suffix := substr(p_key, length('forth.supplement.product.') + 1);
    if raw is null then
      update public.supplements set archived_at = observed_at where user_id = owner_id and id = item_id;
    else
      if left(raw, 1) = '{' then
        begin
          item := raw::jsonb;
        exception when invalid_text_representation then
          item := null;
        end;
      end if;
      if jsonb_typeof(item) = 'object' and jsonb_typeof(item->'name') = 'string'
        and jsonb_typeof(item->'dosage') = 'string' and jsonb_typeof(item->'reminder') = 'string' then
        raw := item->>'name';
        dosage_text := nullif(left(item->>'dosage', 150), '');
        if item->>'reminder' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
          time_value := (item->>'reminder')::time;
        end if;
        if item->>'archivedOn' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
          archive_time := observed_at;
          time_value := null;
        end if;
      else
        select case when src.value ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then src.value::time end
          into time_value from forth_sync.entries as src where src.user_id = owner_id
          and src.key_hash = sha256(convert_to('forth.supplement.reminder.' || suffix, 'UTF8'));
      end if;
      if length(trim(raw)) not between 1 and 150 then return; end if;
      insert into public.supplements(user_id, id, name, reminder_time, dosage, archived_at)
        values (owner_id, item_id, raw, time_value, dosage_text, archive_time)
        on conflict (user_id, id) do update set name = excluded.name,
          reminder_time = excluded.reminder_time, dosage = excluded.dosage,
          archived_at = coalesce(case when excluded.archived_at is not null then public.supplements.archived_at end, excluded.archived_at);
      perform forth_sync.project_entry(src.key) from forth_sync.entries as src
        where src.user_id = owner_id and src.key like 'forth.supplement.intake.%'
          and substr(src.key, length('forth.supplement.intake.') + 12) = suffix;
    end if;

  elsif p_key like 'forth.folk-dance.%' then
    suffix := substr(p_key, length('forth.folk-dance.') + 1);
    weekday_no := array_position(array['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'], suffix);
    if weekday_no is not null then
      if raw = '1' then
        insert into public.schedule_rules(user_id, id, version, rule_type, recurrence, effective_from)
          values (owner_id, item_id, 1, 'folk_dance', jsonb_build_object('weekday', weekday_no), date '0001-01-01')
          on conflict (user_id, id, version) do update set effective_until = null;
      elsif raw is null or raw = '0' then
        update public.schedule_rules set effective_until = date '0001-01-01'
          where user_id = owner_id and id = item_id and version = 1;
      end if;
    elsif suffix ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      if raw in ('1', '0') then
        insert into public.personal_events(user_id, id, title, event_type, local_date, cancelled_at)
          values (owner_id, item_id, 'Folk dance', 'folk_dance', suffix::date,
            case when raw = '0' then observed_at end)
          on conflict (user_id, id) do update set cancelled_at = excluded.cancelled_at;
      elsif raw is null then
        update public.personal_events set cancelled_at = observed_at where user_id = owner_id and id = item_id;
      end if;
    end if;

  elsif raw is null then
    if p_key like 'forth.session.%' then
      update public.activities set dedupe_status = 'merged' where user_id = owner_id and id = item_id;
    elsif p_key like 'forth.personal-event.%' then
      update public.personal_events set cancelled_at = observed_at where user_id = owner_id and id = item_id;
    elsif p_key like 'forth.habit-definition.%' then
      update public.habits set archived_at = observed_at where user_id = owner_id and id = item_id;
    elsif p_key like 'forth.training-goal.%' then
      update public.training_goals set status = 'ARCHIVED'
        where user_id = owner_id and id = item_id and version = 1;
    elsif p_key like 'forth.weight.%' then
      update public.weight_measurements set deleted_at = observed_at where user_id = owner_id and id = item_id;
    end if;

  elsif p_key like 'forth.session.%' or p_key like 'forth.personal-event.%'
    or p_key like 'forth.habit-definition.%' or p_key like 'forth.training-goal.%'
    or p_key like 'forth.weight.%' or p_key = 'forth.training-profile' then

    item := raw::jsonb;
    if jsonb_typeof(item) <> 'object' then return; end if;

    parsed_sport := (case item->>'sport'
      when 'Run' then 'RUN_OUTDOOR' when 'Walk' then 'WALK' when 'Hike' then 'HIKE'
      when 'Strength training' then 'STRENGTH' when 'Folk dance' then 'FOLK_DANCE'
      when 'Indoor cycling' then 'BIKE_INDOOR' when 'Indoor swimming' then 'POOL_SWIM'
      when 'Mobility' then 'MOBILITY' when 'Other' then 'OTHER' end)::public.forth_sport;

    if p_key like 'forth.session.%' then
      if parsed_sport is null or coalesce(item->>'day', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        or length(p_key) > 256 then return; end if;
      if item->'planned' = 'true'::jsonb or item->'skipped' = 'true'::jsonb then
        update public.activities set dedupe_status = 'merged' where user_id = owner_id and id = item_id;
        return;
      end if;
      insert into public.activities(user_id, id, sport, local_date, known_at)
        values (owner_id, item_id, parsed_sport, (item->>'day')::date, observed_at)
        on conflict (user_id, id) do update
        set sport = excluded.sport, local_date = excluded.local_date, known_at = excluded.known_at,
          version = public.activities.version + 1, dedupe_status = 'distinct';
      insert into public.activity_sources(user_id, provider, source_id, activity_id, observed_at)
        values (owner_id, 'manual', p_key, item_id, observed_at)
        on conflict (user_id, provider, source_id) do nothing;
      if jsonb_typeof(item->'note') = 'string' and length(item->>'note') <= 4000 then
        insert into public.workout_feedback(user_id, activity_id, version, note, known_at)
          select owner_id, item_id, version, item->>'note', observed_at from public.activities
            where user_id = owner_id and id = item_id;
      end if;

    elsif p_key like 'forth.personal-event.%' then
      if coalesce(item->>'day', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then return; end if;
      insert into public.personal_events(user_id, id, title, event_type, local_date)
        values (owner_id, item_id, item->>'name', 'personal', (item->>'day')::date)
        on conflict (user_id, id) do update set title = excluded.title,
          local_date = excluded.local_date, cancelled_at = null;

    elsif p_key like 'forth.habit-definition.%' then
      insert into public.habits(user_id, id, name, weekly_goal_days, archived_at)
        values (owner_id, item_id, item->>'name', (item->>'weeklyTarget')::integer,
          case when item->>'archivedOn' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then observed_at end)
        on conflict (user_id, id) do update set name = excluded.name,
          weekly_goal_days = excluded.weekly_goal_days,
          archived_at = coalesce(case when excluded.archived_at is not null then public.habits.archived_at end, excluded.archived_at);
      lookup_name := 'custom:' || substr(p_key, length('forth.habit-definition.') + 1);
      perform forth_sync.project_entry(src.key) from forth_sync.entries as src
        where src.user_id = owner_id and src.key like 'forth.habit.%'
          and substr(src.key, length('forth.habit.') + 12) = lookup_name;

    elsif p_key like 'forth.training-goal.%' then
      insert into public.training_goals(user_id, id, name, sport, kind, priority, effective_from)
        values (owner_id, item_id, item->>'name', parsed_sport, 'DEVELOPMENT',
          case item->>'priority' when 'High' then 1 when 'Medium' then 3 when 'Low' then 5 end, current_date)
        on conflict (user_id, id, version) do update
        set name = excluded.name, sport = excluded.sport, priority = excluded.priority, status = 'ACTIVE';

    elsif p_key like 'forth.weight.%' then
      if coalesce(item->>'day', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        or jsonb_typeof(item->'kg') <> 'number' or jsonb_typeof(item->'savedAt') <> 'number' then return; end if;
      insert into public.weight_measurements(user_id, id, local_date, weight_kg, measured_at)
        values (owner_id, item_id, (item->>'day')::date, (item->>'kg')::double precision,
          to_timestamp((item->>'savedAt')::double precision / 1000))
        on conflict (user_id, id) do update set local_date = excluded.local_date,
          weight_kg = excluded.weight_kg, measured_at = excluded.measured_at, deleted_at = null;

    elsif p_key = 'forth.training-profile' and item->'version' = '1'::jsonb
      and jsonb_typeof(item->'availability') = 'array' and jsonb_typeof(item->'equipment') = 'array'
      and jsonb_typeof(item->'constraints') = 'string' then
      insert into public.athlete_settings(user_id, version, mode, settings, known_at)
        select owner_id, coalesce(max(version), 0) + 1, 'GUIDED', item, observed_at
          from public.athlete_settings where user_id = owner_id;
    end if;
  end if;
exception
  when data_exception or check_violation or not_null_violation then
    -- Retain raw browser data even when legacy data is outside a typed column's domain.
    return;
end;
$$;

-- Accept Progress and reminder preferences in the existing owner-scoped sync ledger.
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
    if op_key not in ('forth.training-profile', 'forth.today-layout.mobile', 'forth.today-layout.desktop', 'forth.calendar.view', 'forth.progress.range', 'forth.notifications.preferences')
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
