-- Auth inserts the row before applying admin app_metadata. Use a server-issued one-time
-- admission capability that is stripped by the insert trigger before it reaches storage.
create table forth_beta.admission_proofs (
  proof_hash text primary key check (proof_hash ~ '^[0-9a-f]{64}$'),
  invitation_id uuid not null references forth_beta.invitations(id) on delete cascade,
  email text not null,
  expires_at timestamptz not null default now()+interval '2 minutes'
);
create index forth_beta_proof_expiration on forth_beta.admission_proofs(expires_at);
create index forth_beta_proof_invite on forth_beta.admission_proofs(invitation_id);
alter table forth_beta.admission_proofs enable row level security;
revoke all on forth_beta.admission_proofs from public, anon, authenticated;

create function public.forth_beta_issue_proof(p_origin text,p_hash text,p_email text,p_proof_hash text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if not exists(select 1 from forth_beta.config where origin=p_origin) then return false; end if;
  delete from forth_beta.admission_proofs where expires_at<=now();
  insert into forth_beta.admission_proofs(proof_hash,invitation_id,email)
    select p_proof_hash,i.id,p_email from forth_beta.invitations i
    where i.token_hash=p_hash and forth_beta.status(i)='pending' and i.reserved_email is null
      and coalesce(i.email,p_email)=p_email;
  return found;
end
$$;
revoke execute on function public.forth_beta_issue_proof(text,text,text,text) from public, anon, authenticated;
grant execute on function public.forth_beta_issue_proof(text,text,text,text) to service_role;

do $$
declare
 d text:=pg_get_functiondef('forth_beta.admit()'::regprocedure);
 revised text;
begin
 revised:=replace(d,$old$where token_hash = new.raw_app_meta_data->>'forth_registration' for update;$old$,$new$where id = (
    select invitation_id from forth_beta.admission_proofs
    where proof_hash=encode(sha256(convert_to(new.raw_user_meta_data->>'forth_admission','UTF8')),'hex')
      and expires_at>now() and email=lower(new.email)
  ) for update;$new$);
 if revised=d then raise exception 'Unexpected beta admission trigger'; end if;
 revised:=replace(revised,$old$new.raw_app_meta_data := new.raw_app_meta_data - 'forth_registration';$old$,$new$delete from forth_beta.admission_proofs where invitation_id=i.id;
  new.raw_app_meta_data := coalesce(new.raw_app_meta_data,'{}'::jsonb) - 'forth_registration';$new$);
 execute revised;
end $$;
