-- A committed change invalidates authorized views even when the writer
-- closes the app immediately. No row, actor, company ID or user input is
-- included in the public hint. All data is read again under the viewer's RLS.
set local lock_timeout = '3s';

create or replace function tnc_private.notify_company_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  companies_to_notify uuid[];
  company uuid;
  previous_topic text := current_setting('realtime.topic', true);
  sent text := coalesce(current_setting('tnc.company_signals', true), '');
begin
  if tg_op = 'UPDATE' and old is not distinct from new then
    return null;
  end if;

  -- Include both companies if a row ever moves between them. The parent
  -- also signals its own deletion when a cascade removes its children.
  case tg_argv[0]
    when 'company' then
      companies_to_notify := array[old.id, new.id];
    when 'branch' then
      companies_to_notify := array(
        select distinct b.company_id from public.branches b
        where b.id in (old.branch_id, new.branch_id)
      );
    when 'alias' then
      companies_to_notify := array(
        select distinct m.company_id from public.company_members m
        where m.user_id in (old.user_id, new.user_id)
      );
    when 'direct' then
      companies_to_notify := array[old.company_id, new.company_id];
    else
      raise exception 'Unknown company notification source';
  end case;

  foreach company in array companies_to_notify loop
    -- Transaction-local only. A multi-row save produces one hint per
    -- company, and a rollback also rolls back the queued broadcast.
    if company is null or strpos(sent, ':' || company::text || ':') > 0 then
      continue;
    end if;
    perform realtime.send(
      '{}'::jsonb,
      'refresh',
      encode(sha256(convert_to('tnc-reading-changes:' || company::text, 'UTF8')), 'hex'),
      false
    );
    perform set_config('realtime.topic', coalesce(previous_topic, ''), true);
    sent := sent || ':' || company::text || ':';
    perform set_config('tnc.company_signals', sent, true);
  end loop;
  return null;
exception when others then
  -- A transient Realtime failure must never reject a customer save.
  raise warning 'TNC refresh unavailable (%)', sqlstate;
  return null;
end;
$$;

revoke all on function tnc_private.notify_company_change() from public, anon, authenticated;

create trigger tnc_refresh_company after insert or update or delete on public.companies
  for each row execute function tnc_private.notify_company_change('company');
create trigger tnc_refresh_company after insert or update or delete on public.company_setup
  for each row execute function tnc_private.notify_company_change('direct');
create trigger tnc_refresh_company after insert or update or delete on public.branches
  for each row execute function tnc_private.notify_company_change('direct');
create trigger tnc_refresh_company after insert or update or delete on public.materials
  for each row execute function tnc_private.notify_company_change('direct');
create trigger tnc_refresh_company after insert or update or delete on public.company_members
  for each row execute function tnc_private.notify_company_change('direct');
create trigger tnc_refresh_company after insert or update or delete on public.purchases
  for each row execute function tnc_private.notify_company_change('direct');
create trigger tnc_refresh_company after insert or update or delete on public.order_plans
  for each row execute function tnc_private.notify_company_change('direct');
create trigger tnc_refresh_company after insert or update or delete on public.supplier_shipping_quotes
  for each row execute function tnc_private.notify_company_change('direct');
create trigger tnc_refresh_company after insert or update or delete on public.closure_periods
  for each row execute function tnc_private.notify_company_change('direct');
create trigger tnc_refresh_company after insert or update or delete on public.readings
  for each row execute function tnc_private.notify_company_change('branch');
create trigger tnc_refresh_company after insert or update or delete on public.branch_members
  for each row execute function tnc_private.notify_company_change('branch');
create trigger tnc_refresh_company after insert or update or delete on tnc_private.login_aliases
  for each row execute function tnc_private.notify_company_change('alias');
