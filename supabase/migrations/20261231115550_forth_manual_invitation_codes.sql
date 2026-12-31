create function public.forth_beta_complete_reserved(p_origin text,p_hash text,p_email text) returns boolean
language plpgsql security definer set search_path='' as $$
declare reserved forth_beta.invitations;
begin
  if not exists(select 1 from forth_beta.config where origin=p_origin and not verify_email) then return false; end if;
  select * into reserved from forth_beta.invitations where token_hash=p_hash and reserved_email=p_email
    and redeemed_user is not null and redeemed_at is null and revoked_at is null and expires_at>now() for update;
  if not found then return false; end if;
  update auth.users set email_confirmed_at=now()
    where id=reserved.redeemed_user and lower(email)=p_email and email_confirmed_at is null;
  return found;
end $$;
revoke execute on function public.forth_beta_complete_reserved(text,text,text) from public, anon, authenticated;
grant execute on function public.forth_beta_complete_reserved(text,text,text) to service_role;
