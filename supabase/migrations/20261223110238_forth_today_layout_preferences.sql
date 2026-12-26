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
    if op_key not in ('forth.training-profile', 'forth.today-layout.mobile', 'forth.today-layout.desktop')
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
