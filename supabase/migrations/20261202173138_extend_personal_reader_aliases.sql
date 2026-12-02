do $migration$
declare fn regprocedure; def text; begin
 foreach fn in array array['tnc_private.tnc_team_prepare_create(uuid,text)'::regprocedure,'tnc_private.tnc_team_finalize_create(uuid,uuid,uuid,text)'::regprocedure,'public.tnc_resolve_login_alias(text,text)'::regprocedure] loop
 def:=pg_get_functiondef(fn); execute replace(replace(def,'{3,30}','{3,128}'),'length(k)>30','length(k)>128');
 end loop;
end $migration$;
