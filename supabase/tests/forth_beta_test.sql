begin;

do $$
declare
  environment text := 'https://forth-beta-sql.test';
  new_user uuid := gen_random_uuid();
  auth_address text := 'synthetic-'||gen_random_uuid()::text||'@example.test';
  expired_token text := encode(sha256(convert_to(gen_random_uuid()::text,'UTF8')),'hex');
  invite_token text := encode(sha256(convert_to(gen_random_uuid()::text,'UTF8')),'hex');
  proof text := gen_random_uuid()::text;
  expected_proof_hash text := encode(sha256(convert_to(proof,'UTF8')),'hex');
  passed integer := 0;
begin
  insert into forth_beta.config(origin,verify_email) values(environment,true)
    on conflict (singleton) do update set origin=excluded.origin,verify_email=true;
  begin
    insert into auth.users(id,email,raw_user_meta_data) values(gen_random_uuid(),auth_address,'{"role":"admin"}'::jsonb);
    raise exception 'Uninvited signup unexpectedly succeeded';
  exception when check_violation then passed:=passed+1;
  end;

  insert into forth_beta.invitations(token_hash,email,created_at,expires_at)
    values(expired_token,auth_address,now()-interval '2 days',now()-interval '1 day');
  if (public.forth_beta_registration(environment,expired_token,null,'sql-test','inspect')->>'state') <> 'expired' then
    raise exception 'Expired invitations must be rejected';
  end if;
  passed:=passed+1;

  insert into forth_beta.invitations(token_hash,email,expires_at) values(invite_token,auth_address,now()+interval '7 days');
  if not public.forth_beta_issue_proof(environment,invite_token,auth_address,expected_proof_hash) then
    raise exception 'A valid invite could not issue a proof';
  end if;
  insert into auth.users(id,email,raw_user_meta_data,raw_app_meta_data,role,aud)
    values(new_user,auth_address,jsonb_build_object('first_name','FORTH','last_name','Synthetic','gender','female','forth_admission',proof),
      '{}'::jsonb,'authenticated','authenticated');
  if not exists(select 1 from forth_beta.profiles where user_id=new_user and gender='female')
    or exists(select 1 from auth.users where id=new_user and raw_user_meta_data ? 'forth_admission')
    or exists(select 1 from forth_beta.admission_proofs where proof_hash=expected_proof_hash)
    or (select redeemed_at is not null from forth_beta.invitations where token_hash=invite_token) then
    raise exception 'Registration must reserve the invitation privately until verified';
  end if;
  passed:=passed+1;
  update auth.users set email_confirmed_at=now() where id=new_user;
  if not exists(select 1 from forth_beta.invitations where token_hash=invite_token and redeemed_user=new_user and redeemed_at is not null)
    or public.forth_beta_issue_proof(environment,invite_token,auth_address,expected_proof_hash) then
    raise exception 'Verification must complete redemption exactly once';
  end if;
  passed:=passed+1;
  if has_function_privilege('authenticated','public.forth_beta_admin(uuid,uuid,text,jsonb)','execute')
    or has_table_privilege('authenticated','forth_beta.admins','insert')
    or has_function_privilege('anon','public.forth_beta_issue_proof(text,text,text,text)','execute') then
    raise exception 'An unprivileged account can access privileged registration operations';
  end if;
  passed:=passed+1;
  raise notice 'FORTH beta database checks passed: %',passed;
end $$;
rollback;
