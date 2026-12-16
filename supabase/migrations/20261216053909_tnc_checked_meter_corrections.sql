-- Serialize corrections with checked inserts before looking at their neighbors.
-- The existing private routine retains the company/role, original-row, inventory
-- and closure checks. All reads performed here remain subject to the caller's RLS.
create or replace function public.tnc_manage_checked_reading(
  p_id uuid, p_branch uuid, p_old_value numeric, p_old_recorded_at timestamptz,
  p_old_note text, p_delete boolean, p_value numeric, p_recorded_at timestamptz,
  p_note text, p_neighbors jsonb
) returns boolean language plpgsql security invoker set search_path = ''
as $function$
declare
  r public.readings%rowtype;
  neighbor public.readings%rowtype;
  expected jsonb;
  side text;
  needs_reset boolean := false;
  cutoff timestamptz := (date_trunc('month', now() at time zone 'Europe/Berlin')
                            - interval '13 months') at time zone 'Europe/Berlin';
begin
  if auth.uid() is null then raise exception 'Anmeldung erforderlich' using errcode = '42501'; end if;
  select * into r from public.readings where id = p_id and branch_id = p_branch;
  if not found then return false; end if;
  perform pg_advisory_xact_lock(164201, hashtext(
    r.branch_id::text || '/' || r.reading_type || '/' || coalesce(r.material_id::text, '')
  ) & 1023);
  -- Re-read after the lock. A concurrent change can have completed while waiting.
  select * into r from public.readings where id = p_id and branch_id = p_branch;
  if not found or r.value is distinct from p_old_value
    or r.recorded_at is distinct from p_old_recorded_at
    or coalesce(r.note,'') is distinct from coalesce(p_old_note,'') then
    return false;
  end if;
  if r.recorded_at < cutoff or (not p_delete and p_recorded_at < cutoff) then
    raise exception 'Die Ablesung liegt außerhalb der letzten 14 Kalendermonate.' using errcode = '22023';
  end if;
  if not p_delete and r.reading_type in ('strom', 'wasser') and
     (p_value is distinct from r.value or p_recorded_at is distinct from r.recorded_at) then
    foreach side in array array['previous','next'] loop
      -- Exclude the original record when its time is moved across another reading.
      if side = 'previous' then
        select * into neighbor from public.readings
          where branch_id = r.branch_id and reading_type = r.reading_type
            and material_id is null and id <> p_id and recorded_at <= p_recorded_at
          order by recorded_at desc, id desc limit 1;
        if neighbor.recorded_at = p_recorded_at then
          raise exception 'readings_unique_series_time' using errcode = '23505';
        end if;
        if neighbor.value > p_value then needs_reset := true; end if;
      else
        select * into neighbor from public.readings
          where branch_id = r.branch_id and reading_type = r.reading_type
            and material_id is null and id <> p_id and recorded_at > p_recorded_at
          order by recorded_at, id limit 1;
        if neighbor.value < p_value then needs_reset := true; end if;
      end if;
      -- Existing clients do not send a snapshot and cannot confirm a reset.
      -- New clients must assert both sides, including explicitly missing rows.
      if p_neighbors is not null then
        expected := p_neighbors->side;
        if expected is null or (neighbor.id is null and expected <> 'null'::jsonb)
          or (neighbor.id is not null and (
            neighbor.id is distinct from (expected->>'id')::uuid or
            neighbor.value is distinct from (expected->>'value')::numeric or
            neighbor.recorded_at is distinct from (expected->>'recorded_at')::timestamptz or
            neighbor.unit is distinct from (expected->>'unit')
          )) then
          raise exception 'Angrenzender Stand geändert' using errcode = '40001';
        end if;
      end if;
    end loop;
    if needs_reset and (p_neighbors->'confirm_reset') is distinct from 'true'::jsonb then
      raise exception 'Zählerwechsel prüfen' using errcode = '22003';
    end if;
  end if;

  return tnc_private.tnc_manage_reading(
    p_id, p_branch, p_old_value, p_old_recorded_at, p_old_note, p_delete, p_value, p_recorded_at, p_note
  );
end;
$function$;

revoke all on function public.tnc_manage_checked_reading(uuid, uuid, numeric, timestamptz, text, boolean, numeric, timestamptz, text, jsonb) from public, anon;
grant execute on function public.tnc_manage_checked_reading(uuid, uuid, numeric, timestamptz, text, boolean, numeric, timestamptz, text, jsonb) to authenticated, service_role;

-- Preserve the prior API and its privileges for previously loaded tabs.
create or replace function public.tnc_manage_reading(
  p_id uuid, p_branch uuid, p_old_value numeric, p_old_recorded_at timestamptz,
  p_old_note text, p_delete boolean, p_value numeric, p_recorded_at timestamptz, p_note text
) returns boolean language plpgsql security invoker set search_path = ''
as $function$
begin
  return public.tnc_manage_checked_reading(
    p_id, p_branch, p_old_value, p_old_recorded_at, p_old_note, p_delete, p_value, p_recorded_at, p_note, null
  );
end;
$function$;
notify pgrst, 'reload schema';
