create function public.forth_record_plan_decision()
returns trigger
language plpgsql
set search_path = ''
as $$
declare plan public.plan_revisions%rowtype;
  previous public.plan_session_versions%rowtype;
  run_key uuid;
begin
  select * into plan from public.plan_revisions
    where user_id=new.user_id and id=new.revision_id and status='published';
  if not found then return new; end if;
  if plan.base_revision_id is not null then
    select * into previous from public.plan_session_versions
      where user_id=new.user_id and revision_id=plan.base_revision_id and logical_session_id=new.logical_session_id;
    if previous.logical_session_id is not null and
      (previous.local_date,previous.title,previous.status,previous.workout) is not distinct from
      (new.local_date,new.title,new.status,new.workout) then return new; end if;
  end if;
  insert into public.engine_runs (user_id,base_revision_id,engine_version,config_version,trigger_code,cutoff,known_at,input_fingerprint,status)
    values(new.user_id,plan.base_revision_id,plan.engine_version,coalesce(plan.config_version,'calendar'),
      'OWNER_APPROVAL',plan.approved_at,plan.approved_at,plan.input_fingerprint,'completed')
    on conflict (user_id,engine_version,config_version,trigger_code,input_fingerprint)
    do update set status='completed' returning id into run_key;
  insert into public.decisions(user_id,engine_run_id,revision_id,classification,status,effective_date,known_at,diff)
    values(new.user_id,run_key,new.revision_id,'REVIEW','approved',new.local_date,plan.approved_at,
      jsonb_build_object('sessionId',new.logical_session_id,
        'before',case when previous.logical_session_id is not null then
          jsonb_build_object('day',previous.local_date,'status',previous.status,'title',previous.title) end,
        'after',jsonb_build_object('day',new.local_date,'status',new.status,'title',new.title),
        'reason',case when previous.logical_session_id is null then 'Initial plan approved'
          when new.status='skipped' then 'Workout skipped' when new.status='cancelled' then 'Workout cancelled'
          when previous.local_date<>new.local_date then 'Calendar move approved' else 'Workout edit approved' end));
  return new;
end;
$$;
revoke all on function public.forth_record_plan_decision() from public, anon, authenticated, service_role;
grant execute on function public.forth_record_plan_decision() to service_role;
create trigger forth_record_plan_decision after insert on public.plan_session_versions
for each row execute function public.forth_record_plan_decision();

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
    where user_id = p_user_id and revision_id = p_revision_id and logical_session_id = p_session_id and status in ('scheduled','skipped','cancelled');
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

  if not p_cancel and (p_day is distinct from previous.local_date or previous.status <> 'scheduled') and (
    exists (select 1 from public.active_restrictions r where r.user_id=p_user_id
      and r.effective_at <= clock_timestamp() and (r.released_at is null or r.released_at > clock_timestamp()))
    or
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
      then case when p_title = 'skip' then 'skipped' else 'cancelled' end
      when logical_session_id = p_session_id then 'scheduled' else status end
  from public.plan_session_versions where user_id = p_user_id and revision_id = p_revision_id;

  insert into public.mutation_receipts (user_id, mutation_id, kind, result)
    values (p_user_id, p_mutation_id, 'intervals_plan_session', intent);
  return 'changed';
end;
$$;
