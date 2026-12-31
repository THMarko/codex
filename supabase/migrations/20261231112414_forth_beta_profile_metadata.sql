-- Supabase Auth can apply admin-provided user metadata again after INSERT.
-- Keep admission capabilities and private registration fields out of the final Auth metadata.
create function forth_beta.clean_registration_metadata() returns trigger
language plpgsql security definer set search_path='' as $$
declare registered forth_beta.profiles;
begin
  if not (coalesce(new.raw_user_meta_data,'{}'::jsonb) ? 'forth_admission') then return new; end if;
  select * into registered from forth_beta.profiles where user_id=new.id;
  if found then
    new.raw_user_meta_data:=new.raw_user_meta_data-'forth_admission'-'first_name'-'last_name'-'gender' ||
      jsonb_build_object('full_name',left(registered.first_name || ' ' || registered.last_name,120),'forth_onboard',true);
  else
    new.raw_user_meta_data:=new.raw_user_meta_data-'forth_admission';
  end if;
  return new;
end
$$;
revoke execute on function forth_beta.clean_registration_metadata() from public, anon, authenticated;
create trigger forth_beta_clean_registration_metadata before update of raw_user_meta_data on auth.users
  for each row execute function forth_beta.clean_registration_metadata();

update auth.users u set raw_user_meta_data=u.raw_user_meta_data
  where u.raw_user_meta_data ? 'forth_admission'
    and exists(select 1 from forth_beta.profiles where user_id=u.id);
