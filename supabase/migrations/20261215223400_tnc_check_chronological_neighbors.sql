-- Keep the existing RPC, grants, RLS and per-series lock. Backdated submissions
-- must agree with both surrounding readings, even if an edit races the request.
CREATE OR REPLACE FUNCTION public.tnc_insert_checked_reading(p_reading jsonb, p_previous jsonb)
 RETURNS uuid
 LANGUAGE plpgsql SECURITY INVOKER
 SET search_path TO ''
AS $function$
declare
  r public.readings%rowtype;
  prior public.readings%rowtype;
  later public.readings%rowtype;
  expected_next jsonb := p_reading->'expected_next';
  cutoff timestamptz := (date_trunc('month', now() at time zone 'Europe/Berlin')
                          - interval '13 months') at time zone 'Europe/Berlin';
begin
  if auth.uid() is null then raise exception 'Kein Zugriff' using errcode = '42501'; end if;
  r.id := (p_reading->>'id')::uuid;
  r.branch_id := (p_reading->>'branch_id')::uuid;
  r.reading_type := p_reading->>'reading_type';
  r.material_id := (p_reading->>'material_id')::uuid;
  r.value := (p_reading->>'value')::numeric;
  r.unit := p_reading->>'unit';
  r.recorded_at := (p_reading->>'recorded_at')::timestamptz;
  r.note := p_reading->>'note';
  if r.id is null or r.branch_id is null or r.reading_type is null or r.unit is null
     or r.value is null or r.value not between 0 and 1000000000
     or r.recorded_at is null or r.recorded_at < cutoff
     or r.recorded_at > now() + interval '5 minutes' or length(r.note) > 2000 then
    raise exception 'Ablesung prüfen' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(164201, hashtext(
    r.branch_id::text || '/' || r.reading_type || '/' || coalesce(r.material_id::text, '')
  ) & 1023);
  select * into prior from public.readings x
    where x.branch_id = r.branch_id and x.reading_type = r.reading_type
      and x.material_id is not distinct from r.material_id and x.recorded_at <= r.recorded_at
    order by x.recorded_at desc, x.id desc limit 1;
  if prior.recorded_at = r.recorded_at then
    raise exception 'readings_unique_series_time' using errcode = '23505';
  end if;
  select * into later from public.readings x
    where x.branch_id = r.branch_id and x.reading_type = r.reading_type
      and x.material_id is not distinct from r.material_id and x.recorded_at > r.recorded_at
    order by x.recorded_at, x.id limit 1;

  -- Missing neighbors are assertions too. An older client can still append
  -- when its prior matches, but cannot silently insert before an unseen row.
  if (prior.id is not null) is distinct from (p_previous is not null and p_previous <> 'null'::jsonb)
    or (prior.id is not null and (
      prior.id is distinct from (p_previous->>'id')::uuid or
      prior.value is distinct from (p_previous->>'value')::numeric or
      prior.unit is distinct from (p_previous->>'unit') or
      prior.recorded_at is distinct from (p_previous->>'recorded_at')::timestamptz
    ))
    or (later.id is not null) is distinct from (expected_next is not null and expected_next <> 'null'::jsonb)
    or (later.id is not null and (
      later.id is distinct from (expected_next->>'id')::uuid or
      later.value is distinct from (expected_next->>'value')::numeric or
      later.unit is distinct from (expected_next->>'unit') or
      later.recorded_at is distinct from (expected_next->>'recorded_at')::timestamptz
    )) then
    raise exception 'Angrenzender Stand geändert' using errcode = '40001';
  end if;
  if r.reading_type in ('strom', 'wasser')
     and (prior.value > r.value or r.value > later.value)
     and (p_reading->'confirm_reset') is distinct from 'true'::jsonb then
    raise exception 'Zählerwechsel prüfen' using errcode = '22003';
  end if;

  insert into public.readings (id,branch_id,reading_type,material_id,value,unit,recorded_at,note)
    values (r.id,r.branch_id,r.reading_type,r.material_id,r.value,r.unit,r.recorded_at,r.note);
  return r.id;
end;
$function$
;
revoke all on function public.tnc_insert_checked_reading(jsonb,jsonb) from public, anon;
grant execute on function public.tnc_insert_checked_reading(jsonb,jsonb) to authenticated;
notify pgrst, 'reload schema';
