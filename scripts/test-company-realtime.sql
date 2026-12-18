-- Run as database owner after tnc_company_realtime. All writes are
-- temporary or rolled back, so no broadcast reaches customer devices.
begin;

create temporary table tnc_signal_fixture (company_id uuid, test_value text) on commit drop;
create trigger tnc_refresh_fixture after insert or update or delete on tnc_signal_fixture
  for each row execute function tnc_private.notify_company_change('direct');

do $test$
declare
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  c uuid := gen_random_uuid();
  topics text[];
  signals integer;
begin
  if (select count(*) from pg_trigger where tgfoid = 'tnc_private.notify_company_change'::regproc
      and tgname = 'tnc_refresh_company' and tgenabled = 'O') <> 12 then
    raise exception 'Missing company refresh trigger';
  end if;
  if has_function_privilege('authenticated', 'tnc_private.notify_company_change()', 'execute')
      or has_function_privilege('anon', 'tnc_private.notify_company_change()', 'execute') then
    raise exception 'Trigger function must not be callable as an RPC';
  end if;

  topics := array(
    select encode(sha256(convert_to('tnc-reading-changes:' || id::text, 'UTF8')), 'hex')
    from unnest(array[a, b, c]) id
  );
  perform set_config('realtime.topic', 'unrelated', true);
  insert into tnc_signal_fixture values (a, 'one'), (a, 'two');
  update tnc_signal_fixture set company_id = b;
  delete from tnc_signal_fixture;
  insert into tnc_signal_fixture values (c, 'delete');
  -- Simulate a fresh transaction for DELETE and isolate its message.
  perform set_config('tnc.company_signals', '', true);
  update tnc_signal_fixture set test_value = test_value;
  if (select count(*) from realtime.messages where topic = any(topics)) <> 3 then
    raise exception 'Unexpected broadcast after a no-op';
  end if;
  delete from tnc_signal_fixture;

  select count(*) into signals from realtime.messages where topic = any(topics);
  if signals <> 4 or (
      select count(distinct topic) from realtime.messages where topic = any(topics)
      and extension = 'broadcast' and event = 'refresh' and not private
      and payload - 'id' = '{}'::jsonb
    ) <> 3 or current_setting('realtime.topic') <> 'unrelated' then
    raise exception 'Invalid company signals, content, scope or transaction grouping';
  end if;
end $test$;
rollback;
