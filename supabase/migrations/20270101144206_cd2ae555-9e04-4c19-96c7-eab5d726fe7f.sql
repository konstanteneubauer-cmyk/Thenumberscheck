-- Location kinds for 'Reinigung / Gebäudereinigung'. Stored readings, closed
-- months and existing branches are not rewritten. A missing or invalid
-- setting is read as a customer site without meters.
create function tnc_private.cleaning_site(industry text, counts jsonb)
returns jsonb language sql immutable set search_path='' as $$
  select case when industry='Reinigung / Gebäudereinigung' then
    case when counts#>'{cleaningSite,kind}'='"warehouse"'::jsonb then jsonb_build_object(
      'kind','warehouse',
      'strom',coalesce(counts#>'{cleaningSite,strom}'='true'::jsonb,false),
      'wasser',coalesce(counts#>'{cleaningSite,wasser}'='true'::jsonb,false))
    else '{"kind":"customer","strom":false,"wasser":false}'::jsonb end
  end
$$;
revoke all on function tnc_private.cleaning_site(text,jsonb) from public, anon, authenticated, service_role;

-- Store only the canonical object and keep every other capacity. An absent
-- key stays absent; other industries keep their previous behavior.
create function tnc_private.normalize_cleaning_site()
returns trigger language plpgsql security definer set search_path='' as $$
declare site jsonb;
begin
  select tnc_private.cleaning_site(s.industry,new.capacity_counts) into site
    from public.company_setup s where s.company_id=new.company_id;
  if site is not null then
    new.capacity_counts := jsonb_set(new.capacity_counts,'{cleaningSite}',site);
  end if;
  return new;
end
$$;
revoke all on function tnc_private.normalize_cleaning_site() from public, anon, authenticated, service_role;
create trigger tnc_normalize_cleaning_site before insert or update of capacity_counts on public.branches
  for each row when (jsonb_typeof(new.capacity_counts)='object' and new.capacity_counts ? 'cleaningSite')
  execute function tnc_private.normalize_cleaning_site();

-- AFTER the row-level access check, so a foreign branch never reveals its
-- configuration. Corrections and deletions of existing readings stay possible.
create function tnc_private.check_cleaning_meter()
returns trigger language plpgsql security definer set search_path='' as $$
declare site jsonb;
begin
  if tg_op='UPDATE' and new.reading_type=old.reading_type and new.branch_id=old.branch_id then
    return null;
  end if;
  select tnc_private.cleaning_site(s.industry,b.capacity_counts) into site
    from public.branches b join public.company_setup s on s.company_id=b.company_id
    where b.id=new.branch_id;
  if site is not null and site->new.reading_type is distinct from 'true'::jsonb then
    raise exception 'Für diesen Standort ist kein % aktiviert.',
      case new.reading_type when 'strom' then 'Stromzähler' else 'Wasserzähler' end using errcode='23514';
  end if;
  return null;
end
$$;
revoke all on function tnc_private.check_cleaning_meter() from public, anon, authenticated, service_role;
create trigger tnc_02_cleaning_meter after insert or update of reading_type, branch_id on public.readings
  for each row when (new.reading_type in ('strom','wasser'))
  execute function tnc_private.check_cleaning_meter();

-- Customer sites may complete setup without an area. A given area must still be valid.
CREATE OR REPLACE FUNCTION tnc_private.check_first_setup()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  cleaning jsonb;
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
    cleaning := tnc_private.cleaning_site(new.industry,site.capacity_counts);
    if coalesce(length(btrim(regexp_replace(site.name,'[[:space:]]',' ','g'))),0)<2
       or coalesce(length(btrim(regexp_replace(site.city,'[[:space:]]',' ','g'))),0)<2
       or (site.area_sqm is null and cleaning->>'kind' is distinct from 'customer')
       or site.area_sqm<=0 or site.area_sqm>1.7976931348623157e308::numeric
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
$function$;

-- Same access and password rules; only branch.cleaningSite is added.
CREATE OR REPLACE FUNCTION tnc_private.tnc_reader_workspace()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_count integer;
  v_company_id uuid;
  v_company_name text;
  v_branch_id uuid;
  v_branch_name text;
  v_branch_city text;
  v_must_change boolean;
  v_alias text;
  v_cleaning_site jsonb;
BEGIN
  SELECT count(*) INTO v_count
  FROM public.branch_members bm
  JOIN public.company_members cm ON cm.user_id = bm.user_id AND cm.role = 'filialleiter'
  JOIN public.branches b ON b.id = bm.branch_id AND b.company_id = cm.company_id
  WHERE bm.user_id = auth.uid() AND bm.active = true;

  IF v_count = 0 THEN
    RAISE EXCEPTION 'reader access revoked' USING ERRCODE = '42501';
  ELSIF v_count > 1 THEN
    RAISE EXCEPTION 'reader assignment ambiguous';
  END IF;

  SELECT cm.company_id, c.name, b.id, b.name, b.city, bm.must_change_password, a.alias,
    tnc_private.cleaning_site(s.industry, b.capacity_counts)
  INTO v_company_id, v_company_name, v_branch_id, v_branch_name, v_branch_city, v_must_change, v_alias, v_cleaning_site
  FROM public.branch_members bm
  JOIN public.company_members cm ON cm.user_id = bm.user_id AND cm.role = 'filialleiter'
  JOIN public.branches b ON b.id = bm.branch_id AND b.company_id = cm.company_id
  JOIN public.companies c ON c.id = cm.company_id
  LEFT JOIN tnc_private.login_aliases a ON a.user_id = bm.user_id
  LEFT JOIN public.company_setup s ON s.company_id = cm.company_id
  WHERE bm.user_id = auth.uid() AND bm.active = true
  LIMIT 1;

  IF v_must_change THEN
    RETURN jsonb_build_object(
      'company', jsonb_build_object('id', v_company_id, 'name', v_company_name),
      'branch', jsonb_build_object('id', v_branch_id, 'name', v_branch_name, 'city', v_branch_city, 'cleaningSite', v_cleaning_site),
      'alias', v_alias, 'display_name', tnc_private.reader_display_name(v_company_id, auth.uid()),
      'must_change_password', true, 'materials', '[]'::jsonb, 'readings', '[]'::jsonb
    );
  END IF;

  RETURN jsonb_build_object(
    'company', jsonb_build_object('id', v_company_id, 'name', v_company_name),
    'branch', jsonb_build_object('id', v_branch_id, 'name', v_branch_name, 'city', v_branch_city, 'cleaningSite', v_cleaning_site),
    'alias', v_alias,
    'display_name', tnc_private.reader_display_name(v_company_id, auth.uid()),
    'must_change_password', false,
    'materials', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name, 'unit', m.unit) ORDER BY m.name, m.id), '[]'::jsonb)
      FROM public.materials m WHERE m.company_id = v_company_id AND m.active = true
    ),
    'readings', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', r.id, 'reading_type', r.reading_type, 'value', r.value, 'unit', r.unit,
        'recorded_at', r.recorded_at, 'note', r.note, 'photo_path', r.photo_path, 'material_name', m.name
      ) ORDER BY r.recorded_at DESC, r.id), '[]'::jsonb)
      FROM (SELECT * FROM public.readings WHERE branch_id = v_branch_id ORDER BY recorded_at DESC, id LIMIT 200) r
      LEFT JOIN public.materials m ON m.id = r.material_id
    )
  );
END;
$function$;

-- Same regions and working days; only sites[].cleaningSite is added.
CREATE OR REPLACE FUNCTION tnc_private.payroll_calendar(cid uuid, y integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 with locations as materialized (
   select b.id,b.name,b.city,
    tnc_private.cleaning_site((select s.industry from public.company_setup s where s.company_id=cid),b.capacity_counts) cleaning,
    coalesce(
      (select region from tnc_private.payroll_postal_regions p where p.codes @>
         (case when b.postal_code ~ '^[0-9]{5}$' then b.postal_code::int end)),
      (select region from tnc_private.payroll_places p where p.place=lower(trim(b.city)) and p.postal=coalesce(trim(b.postal_code),''))
    ) region
   from public.branches b where b.company_id=cid
 ), calendars as materialized (
   select code,tnc_private.payroll_days(y,code) cal from
   (select distinct coalesce(region,'DE') code from locations union select 'DE') regions
 )
 select jsonb_build_object('year',y,'paid',cal->'paid','national',cal->'days','sites',coalesce((
   select jsonb_agg(jsonb_build_object('id',id,'name',name,'city',coalesce(city,''),'region',coalesce(region,'DE'),
     'days',c.cal->'days','cleaningSite',cleaning) order by name,id) from locations join calendars c on c.code=coalesce(region,'DE')
 ),'[]'::jsonb)) from calendars where code='DE';
$function$;