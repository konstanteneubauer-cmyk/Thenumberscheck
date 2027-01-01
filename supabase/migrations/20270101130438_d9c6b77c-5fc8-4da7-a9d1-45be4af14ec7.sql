create or replace function tnc_private.check_first_setup()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  site record;
  site_count integer := 0;
  company_name text;
  capacity text;
  dimension text;
  raw_count text;
  postal text;
  choices jsonb;
  groups jsonb := new.metric_config->'groups';
  item jsonb;
begin
  if new.setup_completed is not true or (tg_op='UPDATE' and old.setup_completed) then
    return new;
  end if;
  -- Registration locks the company before the setup row. Fail fast rather
  -- than waiting on that lock in reverse order. Protect the sites as read.
  select c.name into company_name from public.companies c
    where c.id=new.company_id for share nowait;
  capacity := case new.industry
    when 'Fitnessstudio' then 'members'
    when 'Restaurant / Gastronomie' then 'seats'
    when 'Bäckerei / Café' then 'seats'
    when 'Kindergarten / Kita' then 'children'
    when 'Pflege / Altenheim' then 'residents'
    when 'Hotel / Pension' then 'rooms'
    when 'Physiotherapie / Reha' then 'places'
    when 'Reinigung / Gebäudereinigung' then 'cleaningObjects'
    when 'Sonstige Branche' then 'other' end;
  if capacity is null or new.planned_branch_count is null or new.planned_branch_count not between 1 and 10000
     or coalesce(length(btrim(regexp_replace(company_name,'[[:space:]]',' ','g'))),0) not between 2 and 120
     or (capacity='other' and coalesce(length(btrim(regexp_replace(new.other_capacity_label,'[[:space:]]',' ','g'))),0)<2) then
    raise exception 'Unternehmensangaben oder Vergleichsgröße unvollständig.' using errcode='23514';
  end if;
  for site in
    select b.id,b.name,b.city,b.postal_code,b.area_sqm,b.capacity_counts
    from public.branches b where b.company_id=new.company_id order by b.id for share nowait
  loop
    site_count := site_count+1;
    postal := nullif(btrim(site.postal_code),'');
    choices := tnc_private.setup_postcodes(site.city);
    if coalesce(length(btrim(regexp_replace(site.name,'[[:space:]]',' ','g'))),0)<2
       or coalesce(length(btrim(regexp_replace(site.city,'[[:space:]]',' ','g'))),0)<2
       or site.area_sqm is null or site.area_sqm<=0 or site.area_sqm>1.7976931348623157e308::numeric
       or (postal is not null and postal !~ '^[0-9]{5}$')
       or (choices is not null and not coalesce(choices ? postal,false)) then
      raise exception 'Standortdaten oder Postleitzahl unvollständig.' using errcode='23514';
    end if;
    foreach dimension in array array[capacity,'staff','beds'] loop
      if dimension='beds' and capacity<>'rooms' then continue; end if;
      raw_count := nullif(btrim(site.capacity_counts->>dimension),'');
      if raw_count is null and (dimension in ('beds','cleaningObjects') or
          (dimension='staff' and capacity not in ('children','residents'))) then continue; end if;
      if raw_count is null or raw_count !~ '^[0-9]{1,16}([.]0+)?$' then
        raise exception 'Vergleichsgrößen fehlen oder sind ungültig.' using errcode='23514';
      end if;
      if raw_count::numeric>9007199254740991 or
         (dimension in ('rooms','places') and raw_count::numeric<1) then
        raise exception 'Vergleichsgröße außerhalb des erlaubten Bereichs.' using errcode='23514';
      end if;
    end loop;
  end loop;
  if site_count<>new.planned_branch_count then
    raise exception 'Bitte zuerst alle geplanten Standorte speichern.' using errcode='23514';
  end if;
  if jsonb_typeof(new.metric_config->'items') is distinct from 'array'
     or jsonb_typeof(groups) is distinct from 'object'
     or not exists(select from unnest(array['strom','wasser','betriebsmittel','zusatz']) k
                   where groups->k='true'::jsonb) then
    raise exception 'Bitte zuerst die Kennzahlen einrichten.' using errcode='23514';
  end if;
  for item in select value from jsonb_array_elements(new.metric_config->'items') loop
    if item->'active'='true'::jsonb and groups->(item->>'group')='true'::jsonb and
       (jsonb_typeof(item->'unit') is distinct from 'string' or
        length(btrim(regexp_replace(item->>'unit','[[:space:]]',' ','g')))=0 or length(item->>'unit')>35) then
      raise exception 'Erfassungseinheit fehlt oder ist ungültig.' using errcode='23514';
    end if;
  end loop;
  return new;
exception when lock_not_available then
  raise exception 'Standorte werden gerade bearbeitet. Bitte neu laden.' using errcode='40001';
end
$$;