-- Recheck the actor after taking the lock, so simultaneous suspensions cannot lock out all admins.
do $$
declare d text:=pg_get_functiondef('public.forth_beta_admin(uuid,uuid,text,jsonb)'::regprocedure);
begin
 d:=replace(d,'perform pg_advisory_xact_lock(443702);',$new$perform pg_advisory_xact_lock(443702);
    if not forth_beta.session_allowed(p_user_id,p_session) then return jsonb_build_object('state','forbidden'); end if;$new$);
 d:=replace(d,$old$banned_until='infinity'::timestamptz$old$,$new$banned_until=now()+interval '100 years'$new$);
 execute d;
end $$;
