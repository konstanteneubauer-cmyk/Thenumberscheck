-- Preserve comparison eligibility when the oldest report expires.
-- Never rebuild existing snapshots. Replace opening metadata at the next rollover.
-- Compare the same aliases as src/lib/material-unit.ts; keep the original spelling in the seed.
create or replace function tnc_private.archive_unit(u text) returns text
language sql immutable strict parallel safe set search_path = '' as $$
  select case u
    when 'Rollen' then 'Rolle' when 'Großrollen' then 'Großrolle'
    when 'Pakete' then 'Paket' when 'Packungen' then 'Packung'
    when 'Kartons' then 'Karton' when 'Flaschen' then 'Flasche'
    when 'Kisten' then 'Kiste' when 'Boxen' then 'Box'
    when 'Säcke' then 'Sack' else u end
$$;
revoke all on function tnc_private.archive_unit(text) from public, anon, authenticated, service_role;

-- Preserve PostgreSQL microseconds and match elapsed-time arithmetic in readingMillis.

CREATE OR REPLACE FUNCTION tnc_private.advance_rates(seed jsonb, points jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
 SET extra_float_digits TO '3'
AS $function$
declare
  result jsonb[] := '{}';
  series record;
  obs jsonb;
  stock boolean;
  rates float8[];
  drops jsonb;
  opening jsonb;
  rollback_month text;
  at_time timestamptz;
  prior_time timestamptz;
  d date;
  prior_d date;
  delta numeric;
  daily float8;
  peak float8;
begin
  for series in
    with data as (
      select p->>'branch_id' as branch, p->>'reading_type' as kind,
        coalesce(p->>'material_id','') as article,
        (p->>'recorded_at')::timestamptz as instant, p
      from jsonb_array_elements(points) p
    ), batches as (
      select branch, kind, article, instant,
        case when count(distinct (p->'value',tnc_private.archive_unit(p->>'unit'))) = 1
          then (array_agg(p))[1] else '{"conflict":true}'::jsonb end as point
      from data group by branch, kind, article, instant
    ), grouped as (
      select branch, kind, article, jsonb_agg(point order by instant) as observations
      from batches group by branch, kind, article
    ), carried as (
      select s->>'branch_id' as branch, s->>'reading_type' as kind,
        coalesce(s->>'material_id','') as article, s as state
      from jsonb_array_elements(seed) s
    )
    select * from grouped full join carried using(branch,kind,article)
    order by branch,kind,article
  loop
    if series.observations is null then
      result := array_append(result,series.state);
      continue;
    end if;
    stock := series.kind='betriebsmittel';
    opening := series.state->'last';
    rollback_month := series.state->>'monthBeforeDrop';
    rates := array(select n::float8 from jsonb_array_elements_text(series.state->'rates') n);
    drops := coalesce(series.state->'stockRates','[]'::jsonb);
    for obs in select value from jsonb_array_elements(series.observations) loop
      -- A conflicting timestamp breaks the interval. Keep the meter's
      -- normal rates but reset any stock sequence, including on repackaging.
      if obs ? 'conflict' or (obs->>'value')::numeric < 0
         or (stock and (obs->>'unit'='' or obs->'valid_unit'='false'::jsonb))
         or (not stock and obs->>'unit' <> case when series.kind='strom' then 'kWh' else 'm³' end)
      then
        opening := null;
        rollback_month := null;
        drops := '[]';
        continue;
      end if;
      at_time := (obs->>'recorded_at')::timestamptz;
      d := (at_time at time zone 'Europe/Berlin')::date;
      if stock and tnc_private.archive_unit(opening->>'unit') <> tnc_private.archive_unit(obs->>'unit') then
        opening := null;
        drops := '[]';
      end if;
      if opening is not null then
        prior_time := (opening->>'recorded_at')::timestamptz;
        prior_d := (prior_time at time zone 'Europe/Berlin')::date;
        delta := (obs->>'value')::numeric - (opening->>'value')::numeric;
        if stock then
          if d-prior_d between 4 and 28 and delta < 0 and (obs->>'value')::numeric > 0 then
            select coalesce(jsonb_agg(r order by idx),'[]'), max((r->>'daily')::float8)
              into drops, peak
              from jsonb_array_elements(drops) with ordinality as x(r,idx)
              where d-(r->>'endDay')::date <= 90;
            daily := -delta::float8 / (((extract(epoch from at_time)*1000)::float8 - (extract(epoch from prior_time)*1000)::float8) / 86400000);
            if not (jsonb_array_length(drops)>=3 and peak>0 and -delta>=2 and daily>peak*1.35+1e-10) then
              drops := drops || jsonb_build_object('endDay',to_char(d,'YYYY-MM-DD'),'daily',daily);
              if jsonb_array_length(drops)>6 then drops := drops - 0; end if;
            end if;
          end if;
        else
          if delta>=0 and d<>prior_d and (rollback_month is null or rollback_month=to_char(d,'YYYY-MM')) then
            daily := delta::float8 / (((extract(epoch from at_time)*1000)::float8 - (extract(epoch from prior_time)*1000)::float8) / 86400000);
            select max(r) into peak from unnest(rates) r;
            if not (cardinality(rates)>=3 and peak>0 and daily>peak*1.35+1e-10) then
              rates := array_append(rates,daily);
              if cardinality(rates)>6 then rates := rates[2:7]; end if;
            end if;
          end if;
          rollback_month := case when delta<0 then to_char(prior_d,'YYYY-MM') end;
        end if;
      end if;
      opening := jsonb_build_object('recorded_at',obs->>'recorded_at','unit',obs->>'unit','value',obs->'value');
    end loop;
    result := array_append(result,
      jsonb_build_object('branch_id',series.branch,'reading_type',series.kind,
                         'material_id',nullif(series.article,''))
      || case when stock then jsonb_build_object('stockRates',drops)
              else jsonb_build_object('rates',rates) end
      || jsonb_strip_nulls(jsonb_build_object('last',opening,'monthBeforeDrop',rollback_month)));
  end loop;
  return to_jsonb(result);
end
$function$;

CREATE OR REPLACE FUNCTION tnc_private.opening_checks(points jsonb)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  with observations as (
    select p, p->>'branch_id' b, coalesce(p->>'material_id',p->>'reading_type') k,
      (p->>'recorded_at')::timestamptz t,
      ((p->>'recorded_at')::timestamptz at time zone 'Europe/Berlin')::date d
    from jsonb_array_elements(points) p
  ), series as (
    select *, max(t) over w final_at, min(d) over w first_day, max(d) over w last_day,
      lag(p) over seq prior, lead(p) over seq following,
      max(t) over (partition by b,k order by t groups between 1 following and 1 following) next_t,
      count(*) over (partition by b,k order by t groups between 1 preceding and 1 preceding) prior_count
    from observations
    window w as (partition by b,k), seq as (partition by b,k order by t,p->>'id')
  ), eligible as (
    select *, max(t) over w - min(t) over w <= interval '1 hour' as aligned
    from series where d<>first_day or d=last_day
    window w as (partition by k,d)
  ), pairs as (
    select x.k,x.b,x.t,x.d,
      max(x.d) filter (where x.aligned) over (partition by x.k,x.b,y.b) as newest
    from eligible x join eligible y
    on x.k=y.k and x.d=y.d and x.b<>y.b and y.t between x.t-interval '1 hour' and x.t+interval '1 hour'
  ), possible as (
    select distinct k,b,t from pairs where newest is null or d>=newest
  ), needed as (
    select s.*, c.t is not null candidate,
      min(c.t) over (partition by s.b,s.k) as first_possible
    from series s left join possible c using(k,b,t)
  )
  select coalesce(jsonb_agg((p-'id') || jsonb_build_object('openingCandidate',candidate)
    order by t,p->>'id'),'[]') from needed n
  where
    -- Last balances are already in the seed except for invalid or conflicting batches.
    (t=final_at and ((p->>'value')::numeric<0 or
      (p->>'reading_type'='strom' and p->>'unit'<>'kWh') or
      (p->>'reading_type'='wasser' and p->>'unit'<>'m³') or
      exists (select from series z where z.b=n.b and z.k=n.k and z.t=n.t
        and (z.p->'value',tnc_private.archive_unit(z.p->>'unit')) is distinct from (n.p->'value',tnc_private.archive_unit(n.p->>'unit')))))
    or (t<final_at and (candidate or
      -- A reversal, unit change or conflict can invalidate a proposed
      -- opening. Do not retain earlier routine intermediate observations.
      (t>=coalesce(first_possible,final_at) or next_t>=coalesce(first_possible,final_at))
      and (prior_count>1 or (prior->>'value')::numeric<0 or tnc_private.archive_unit(p->>'unit')<>tnc_private.archive_unit(following->>'unit')
        or tnc_private.archive_unit(p->>'unit')<>tnc_private.archive_unit(prior->>'unit')
        or t=(following->>'recorded_at')::timestamptz
        or t=(prior->>'recorded_at')::timestamptz
        or case when p->>'reading_type'='betriebsmittel'
           then (p->>'value')::numeric<(following->>'value')::numeric or (p->>'value')::numeric>(prior->>'value')::numeric
           else (p->>'value')::numeric>(following->>'value')::numeric or (p->>'value')::numeric<(prior->>'value')::numeric end)))
$function$;

-- A sparse series may have no reading for a whole month. Keep only the
-- last unresolved meter conflict or the predecessor needed to validate a
-- single reading day. Never carry old stock observations, IDs or notes.
create or replace function tnc_private.opening_predecessors(edge jsonb, points jsonb, checks jsonb default '[]'::jsonb)
returns jsonb language sql set search_path = '' as $function$
  with meters as (
    select s->>'branch_id' b, s->>'reading_type' k, s->'last' balance
    from jsonb_array_elements(edge->'seed') s
    where s->>'reading_type' in ('strom','wasser')
  ), readings as (
    select p->>'branch_id' b,p->>'reading_type' k,
      (p->>'recorded_at')::timestamptz t,(p->>'value')::numeric v
    from jsonb_array_elements(points) p where p->>'reading_type' in ('strom','wasser')
  ), spans as (
    select b,k,min(t) first_t,max(t) last_t,(array_agg(v order by t,v))[1] first_v
    from readings group by b,k
  ), first_candidates as (
    select p->>'branch_id' b, p->>'reading_type' k, (p->>'recorded_at')::timestamptz first_t
    from jsonb_array_elements(checks) p where p->'openingCandidate'='true'::jsonb
  ), previous as (
    select p->>'branch_id' b,p->>'reading_type' k,p,
      rank() over (partition by p->>'branch_id',p->>'reading_type'
                   order by (p->>'recorded_at')::timestamptz desc) ord
    from jsonb_array_elements(edge->'checks') p
    where p->>'reading_type' in ('strom','wasser')
  ), needed as (
    select b,k,coalesce(m.balance,c.p) p
    from meters m left join spans using (b,k)
    left join previous c using (b,k)
    -- Two readings on a single day can already validate each other. Only
    -- use the earlier predecessor if the first can itself open the period.
    where (first_t is null or first_t=last_t or (b,k,first_t) in (select * from first_candidates))
    and ((m.balance is null and c.ord=1)
      or ((m.balance->>'value')::numeric>first_v and (c.ord=1 or c.ord is null)))
  )
  select coalesce(jsonb_agg(distinct jsonb_build_object(
    'branch_id',b,'reading_type',k,'material_id',null,'openingCandidate',false,
    'recorded_at',p->'recorded_at','unit',p->'unit','value',p->'value')),'[]')
  from needed
$function$;
revoke all on function tnc_private.opening_predecessors(jsonb,jsonb,jsonb) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION tnc_private.roll_archive(co uuid, m date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  cutoff date := (m-interval '13 months')::date;
  expired record;
  points jsonb;
  next_period date;
  info jsonb;
  witnesses jsonb;
begin
  if not exists (select from tnc_private.month_archives where company_id=co and period<cutoff)
    then return; end if;
  perform pg_advisory_xact_lock(164203,hashtext(co::text));
  for expired in select period,payload from tnc_private.month_archives
    where company_id=co and period<cutoff order by period
  loop
    next_period := (expired.period+interval '1 month')::date;
    select coalesce(jsonb_agg(p order by n),'[]') into points
      from jsonb_array_elements(expired.payload->'readings') with ordinality as x(p,n)
      where (p->>'recorded_at')::timestamptz < next_period::timestamp at time zone 'Europe/Berlin';
    select opening into info from tnc_private.month_archives
      where company_id=co and period=expired.period;
    witnesses := tnc_private.opening_checks(points);
    update tnc_private.month_archives set opening=jsonb_build_object(
      'seed',(select coalesce(jsonb_agg(case when s ? 'stockRates' then
        jsonb_set(s,'{stockRates}',(select coalesce(jsonb_agg(r order by idx),'[]')
          from jsonb_array_elements(s->'stockRates') with ordinality as x(r,idx)
          where (r->>'endDay')::date >= next_period-90)) else s end),'[]')
        from jsonb_array_elements(tnc_private.advance_rates(coalesce(info->'seed','[]'),points)) s),
      'checks',witnesses || tnc_private.opening_predecessors(info,points,witnesses),
      -- The opening date may have depended on a site outside any region.
      -- Keep only the prior comparison dimensions for one boundary, never the prior report.
      'openingSites',coalesce((
        select jsonb_agg(jsonb_build_object('id',b->'id','area_sqm',b->'area_sqm',
          'capacity_counts',b->'capacity_counts') order by b->>'id')
        from jsonb_array_elements(expired.payload->'branches') b),'[]'),
      'regional',coalesce((
        select jsonb_agg(jsonb_build_object('id',b->'id','area_sqm',b->'area_sqm','capacity_counts',b->'capacity_counts'))
          from jsonb_array_elements(expired.payload->'branches') b
          where exists (select from jsonb_array_elements(expired.payload#>'{setup,branch_drafts,regions}') r
            where r->'branchIds' ? (b->>'id'))),'[]'),
      'industry',expired.payload#>>'{setup,industry}'
    ) where company_id=co and period=next_period;
    delete from tnc_private.month_archives where company_id=co and period=expired.period;
  end loop;
end
$function$;

-- Only an initial completion must match the complete site plan. A configured
-- business may add draft branches and save other settings in the meantime.
-- Multi-postcode subset derived from src/lib/german-postcodes.tsv
-- (GeoNames DE.zip, CC BY 4.0, https://download.geonames.org/export/zip/
-- https://creativecommons.org/licenses/by/4.0/). An unlisted place is allowed.
create or replace function tnc_private.setup_postcodes(place_name text)
returns jsonb language sql immutable strict set search_path = '' as $$
  select $codes${"aach":["54298","78267"],
"aachen":["52062","52064","52066","52068","52070","52072","52074","52076","52078","52080"],
"aachenmünchener lebensversicherung ag":["50414","76246"],
"aachenmünchener versicherung ag":["20081","50411","50661","90313"],
"aalen":["73430","73431","73432","73433","73434"],
"achim":["28832","38312"],
"active billing gmbh & co. kg":["64307","90321"],
"adelshofen":["82276","91587"],
"aderstedt":["06408","38838"],
"advocard rechtschutzversicherung aktiengesellschaft":["20066","50423"],
"agentur für arbeit aalen":["73425","73428"],
"agentur für arbeit annaberg-buchholz":["09453","09454"],
"agentur für arbeit ansbach":["91511","91520"],
"agentur für arbeit aschaffenburg":["63715","63736"],
"agentur für arbeit augsburg":["86135","86218"],
"agentur für arbeit bad kreuznach":["55538","55541"],
"agentur für arbeit balingen":["72332","72334"],
"agentur für arbeit bergisch gladbach":["51462","51463"],
"agentur für arbeit berlin mitte":["10859","10958"],
"agentur für arbeit bielefeld":["33591","33595"],
"agentur für arbeit bochum":["44771","44782"],
"agentur für arbeit bremen":["28189","28363"],
"agentur für arbeit brühl":["50318","50319"],
"agentur für arbeit chemnitz":["09091","09100"],
"agentur für arbeit coesfeld":["48649","48651"],
"agentur für arbeit darmstadt":["64272","64304"],
"agentur für arbeit detmold":["32753","32754"],
"agentur für arbeit donauwörth":["86606","86607"],
"agentur für arbeit dortmund":["44116","44127"],
"agentur für arbeit elmshorn":["25320","25333"],
"agentur für arbeit essen":["45098","45116"],
"agentur für arbeit frankfurt (oder)":["15220","15229"],
"agentur für arbeit frankfurt am main":["60259","60270"],
"agentur für arbeit freiburg":["79078","79138"],
"agentur für arbeit gelsenkirchen":["45801","45835"],
"agentur für arbeit gießen":["35384","35387"],
"agentur für arbeit göttingen":["37070","37097"],
"agentur für arbeit hameln":["31780","31783"],
"agentur für arbeit hamm":["59056","59061"],
"agentur für arbeit hannover":["30147","30689"],
"agentur für arbeit heilbronn":["74064","74068"],
"agentur für arbeit herford":["32042","32044"],
"agentur für arbeit iserlohn":["58603","58634"],
"agentur für arbeit kaiserslautern":["67650","67653"],
"agentur für arbeit karlsruhe":["76089","76125"],
"agentur für arbeit kempten":["87428","87432"],
"agentur für arbeit koblenz":["56063","56066"],
"agentur für arbeit konstanz":["78454","78459"],
"agentur für arbeit korbach":["34494","34495"],
"agentur für arbeit köln":["50575","50606"],
"agentur für arbeit landau in der pfalz":["76825","76828"],
"agentur für arbeit landshut":["84018","84023"],
"agentur für arbeit leer":["26786","26787"],
"agentur für arbeit limburg an der lahn":["65546","65547"],
"agentur für arbeit ludwigsburg":["71629","71631"],
"agentur für arbeit lörrach":["79533","79537"],
"agentur für arbeit lüneburg":["21332","21333"],
"agentur für arbeit mannheim":["68150","68156"],
"agentur für arbeit montabaur":["56407","56409"],
"agentur für arbeit münster":["48135","48138"],
"agentur für arbeit neuwied":["56560","56562"],
"agentur für arbeit nordhorn":["48522","48525"],
"agentur für arbeit nürnberg":["90300","90327"],
"agentur für arbeit offenbach":["63057","63063"],
"agentur für arbeit paderborn":["33095","33096"],
"agentur für arbeit passau":["94028","94030"],
"agentur für arbeit recklinghausen":["45630","45655"],
"agentur für arbeit regensburg":["93012","93041"],
"agentur für arbeit reutlingen":["72757","72758"],
"agentur für arbeit rheine":["48416","48427"],
"agentur für arbeit saarbrücken":["66088","66104"],
"agentur für arbeit sachsen-anhalt ost":["06838","06839"],
"agentur für arbeit sachsen-anhalt süd":["06089","06090"],
"agentur für arbeit schwandorf":["92419","92422"],
"agentur für arbeit schweinfurt":["97418","97419"],
"agentur für arbeit soest":["59490","59491"],
"agentur für arbeit stade":["21676","21677"],
"agentur für arbeit thüringen ost":["07541","07543"],
"agentur für arbeit thüringen südwest":["98496","98497"],
"agentur für arbeit traunstein":["83274","83276"],
"agentur für arbeit ulm":["89065","89070"],
"agentur für arbeit vechta":["49374","49375"],
"agentur für arbeit verden":["27279","27281"],
"agentur für arbeit waiblingen":["71327","71328"],
"agentur für arbeit weiden i. d. opf.":["92620","92633"],
"agentur für arbeit weilheim i. ob":["82360","82363"],
"agentur für arbeit wiesbaden":["65166","65173"],
"agentur für arbeit wuppertal":["42268","42271"],
"agentur für arbeit würzburg":["97024","97064"],
"ahlbeck":["17375","17419"],
"ahlen":["59227","59229"],
"ahorn":["74744","96482"],
"aktivbank ag zentralregulierung":["30157","31131"],
"albaching":["83539","83544"],
"albersdorf":["07646","25767"],
"albstadt":["72458","72459","72461"],
"aldi gmbh & co. kg":["45466","45697"],
"alk - abello arzneimittel gmbh":["22758","22876"],
"allendorf":["07426","56370"],
"allgemeine ortskrankenkasse":["26869","37601"],
"allianz beratungs- und vertriebs ag":["79095","93043"],
"allianz lebensversicherungs-ag":["10850","30146","70151","76128"],
"allianz private krankenversicherungs-ag":["56064","80291"],
"alphabet fuhrparkmanagement gmbh":["80786","80788"],
"alsdorf":["52477","54668","57518"],
"alt krüssow":["16921","16928"],
"altdorf":["67482","71155","72655","84032","90518"],
"altendorf":["92540","96146"],
"altenhagen":["17091","18236"],
"altenhof":["16244","17209","24340"],
"altenkirchen":["18556","57610","66903"],
"altenstadt":["63674","86972","89281"],
"altheim":["88499","89605"],
"am großen bruch":["39387","39393"],
"amazon":["90290","90291","90292","90293"],
"amazon logistik gmbh":["36242","36248","36249","56476"],
"amb generali schadenmanagement gmbh":["20076","52084","81725"],
"amberg":["86854","92224"],
"amn data solutions gmbh":["11516","96035"],
"amtsgericht":["06095","14767","23792","25333","26653","26869","27709","27747","28855","29523","32420","32543","32655","33326","33372","34495","34558","36084","36247","36339","37070","37601","37669","38299","38516","39083","42097","44115","44530","44573","45466","45523","45655","45765","46322","46393","48427","48563","48596","48681","49375","49475","49659","50319","51425","52348","53357","53877","54469","55409","55541","56409","56456","56562","56624","56724","57517","57609","58449","59061","59172","59225","59267","59553","59818","61116","61167","61343","63222","63569","63652","64623","65424","65580","67545","68619","73726","75363","76643","78221","79537","85046","86896","91051","91299","91511","92419","97615"],
"amtsgericht münchen":["80315","80325"],
"amtsgericht schöneberg":["10861","10863"],
"amtsgericht tempelhof-kreuzberg -familiengericht-":["10860","10959"],
"aok":["49375","56063","63736","88041","90330","94030"],
"aok - die gesundheitskasse":["09099","57517","71058","73428","76825","79077","89070"],
"aok - die gesundheitskasse in hessen":["63060","64623"],
"aok die gesundheitskasse":["26787","74819"],
"aok die gesundheitskasse in hessen":["34495","64520"],
"aok nordost die gesundheitskasse":["14322","14456"],
"aok nordwest":["23547","48135","58079"],
"aok plus - die gesundheitskasse für sachsen und thüringen":["04087","98523"],
"arbeitsgericht":["32420","33595","44126","45801"],
"arnis":["24376","24399"],
"arnsberg":["59755","59757","59759","59821","59823"],
"arzberg":["04886","95659"],
"asbach":["53567","55758"],
"aschaffenburg":["63739","63741","63743"],
"ascheberg":["24326","59387"],
"asendorf":["21271","27330"],
"aspach":["71546","99880"],
"auerbach":["09392","94530"],
"augsburg":["86150","86152","86153","86154","86156","86157","86159","86161","86163","86165","86167","86169","86179","86199"],
"aurich":["26603","26605","26607"],
"avena gmbh":["42649","55540"],
"axa versicherung ag":["51059","68141"],
"axa versicherung ag (colonia)":["51171","65164"],
"axel springer se":["10867","10888","20350","45116"],
"baar":["56729","86674"],
"babenhausen":["64832","87727"],
"bad homburg vor der höhe":["61348","61350","61352"],
"bad kreuznach":["55543","55545"],
"bad oeynhausen":["32545","32547","32549"],
"bad salzuflen":["32105","32107","32108"],
"baden-baden":["76530","76532","76534"],
"baden-württembergische bank ag":["76125","79537"],
"badingen":["16775","39579"],
"bamberg":["96047","96049","96050","96052"],
"bargstedt":["21698","24793"],
"barleben":["39179","39326"],
"barmer":["23547","26119","38439","40252","42266","44782","48135","50966","58085","73520","73521","73524","80632","86226"],
"barmer ersatzkasse":["22842","65717","65810"],
"barum":["21357","29576"],
"basdorf":["16352","16818"],
"basedow":["17139","21483"],
"bauler":["53534","54673"],
"bayer ag":["41538","42096"],
"bayerbach":["84092","94137"],
"bayreuth":["95444","95445","95447","95448"],
"bechhofen":["66894","91572"],
"beelitz":["14547","39596"],
"behrendorf":["25850","39606"],
"beilstein":["56814","71543","71717"],
"bell":["56288","56745"],
"bellingen":["39579","56459"],
"bendorf":["25557","56170"],
"benz":["17429","23970"],
"berg":["53505","56357","82335","88276","95180"],
"berge":["14641","19348","39638","49626"],
"bergen":["08239","29303","55608","83344","83346","91790"],
"bergheim":["50126","50127","50129","86673"],
"bergisch gladbach":["51427","51429","51465","51467","51469"],
"berlin":["10115","10117","10119","10178","10179","10315","10317","10318","10319","10365","10367","10369","10405","10407","10409","10435","10437","10439","10551","10553","10555","10557","10559","10585","10587","10589","10623","10625","10627","10629","10707","10709","10711","10713","10715","10717","10719","10777","10779","10781","10783","10785","10787","10789","10823","10825","10827","10829","11011","12043","12045","12047","12049","12051","12053","12055","12057","12059","12099","12101","12103","12105","12107","12109","12157","12159","12161","12163","12165","12167","12169","12203","12205","12207","12209","12247","12249","12277","12279","12305","12307","12309","12347","12349","12351","12353","12355","12357","12359","12435","12437","12439","12459","12487","12489","12524","12526","12527","12555","12557","12559","12587","12589","12619","12621","12623","12627","12629","12679","12681","12683","12685","12687","12689","13051","13053","13055","13057","13059","13086","13088","13089","13125","13127","13129","13156","13158","13159","13187","13189","13347","13349","13351","13353","13355","13357","13359","13403","13405","13407","13409","13435","13437","13439","13465","13467","13469","13503","13505","13507","13509","13581","13583","13585","13587","13589","13591","13593","13595","13597","13599","13627","13629","14050","14052","14053","14055","14057","14059","14089","14109","14129","14131","14163","14165","14167","14169","14193","14195","14197","14199"],
"berlin friedrichshain":["10243","10245","10247","10249"],
"berlin kreuzberg":["10961","10963","10965","10967","10969","10997","10999"],
"bernau":["16321","79872"],
"bernried":["82347","94505"],
"bernsdorf":["02994","09337"],
"berschweiler":["55608","55777"],
"berufsgenossenschaft handel und warenlogistik (bghw)":["53102","68145"],
"berufsgenossenschaft holz und metall bezirksverwaltung":["20139","44261","81236"],
"berufsgenossenschaft nahrungsmittel und gastgewerbe":["44126","68136"],
"berufsgenossenschaft rohstoffe und chemische industrie":["44782","69111"],
"betriebs-center für banken ag":["22277","80310"],
"beuren":["56825","72660"],
"bevern":["25355","37639"],
"bg energie textil elektro medienerzeugnisse ( bg etem)":["50960","50962"],
"bhw bausparkasse ag":["31781","60609"],
"bibra":["07768","98631"],
"bickenbach":["56291","64404"],
"bielefeld":["33519","33602","33604","33605","33607","33609","33611","33613","33615","33617","33619","33647","33649","33659","33689","33699","33719","33729","33739"],
"biendorf":["06408","18230"],
"birkenfeld":["55765","75217","97834"],
"bischöfliches generalvikariat":["45116","48135"],
"bischöfliches ordinariat":["65547","67343","85071","86147"],
"bkk für heilberufe":["06091","40541"],
"blankenberg":["07366","19412"],
"blankenburg":["38889","99955"],
"blankenheim":["06528","53945"],
"blankensee":["17237","17322"],
"blomberg":["26487","32825"],
"blumberg":["16306","16356","78176"],
"bmw financial service":["80787","80788"],
"bnp paribas s.a. niederlassung deutschland":["90317","90318"],
"bocholt":["46395","46397","46399"],
"bochum":["44787","44789","44791","44793","44795","44797","44799","44801","44803","44805","44807","44809","44866","44867","44869","44879","44892","44894"],
"bockhorn":["26345","85461"],
"boddin":["17179","19243"],
"boesche staatliche lotterieeinnahme":["22035","80263"],
"bokel":["24802","25364","27616"],
"bonn":["53111","53113","53115","53117","53119","53121","53123","53125","53127","53129","53173","53175","53177","53179","53225","53227","53229"],
"boock":["17322","39606"],
"boos":["55595","56729","87737"],
"borken":["34582","46325"],
"bornheim":["53332","55237","76879"],
"bornstedt":["06295","39343"],
"borstel":["24616","27246"],
"bosch rexroth ag":["97419","97813","97814"],
"bottrop":["46236","46238","46240","46242","46244"],
"boxberg":["54552","97944"],
"brandenburg an der havel":["14770","14772","14774","14776"],
"brandscheid":["54608","56459"],
"braunschweig":["38023","38100","38102","38104","38106","38108","38110","38112","38114","38116","38118","38120","38122","38124","38126"],
"breesen":["17091","18334"],
"breitenau":["03249","56237"],
"breitenbach":["06528","06712","37327","66916"],
"breitenberg":["25597","94139"],
"breitenbrunn":["87739","92363"],
"breitenfeld":["04158","39638"],
"breitenthal":["55758","86488"],
"breitscheid":["35767","53547","55422"],
"breitungen":["06536","98597"],
"bremen":["28195","28197","28199","28201","28203","28205","28207","28209","28211","28213","28215","28217","28219","28237","28239","28259","28277","28279","28307","28309","28325","28327","28329","28335","28355","28357","28359","28717","28719","28755","28757","28759","28777","28779"],
"bremerhaven":["27568","27570","27572","27574","27576","27578","27580"],
"bresegard":["19230","19294"],
"briesen":["03096","15757"],
"brodersby":["24398","24864"],
"bruckberg":["84079","91590"],
"brunn":["17039","93164"],
"brücken":["06528","55767","66904"],
"brüggen":["31033","41379"],
"brühl":["50321","68782"],
"bubenheim":["55270","67308"],
"buch":["39517","56290","56357","89290"],
"bucha":["06642","07389","07751"],
"buchholz":["16928","17209","23911","25712","31710","39579","99762"],
"bundesamt für wirtschaft und ausfuhrkontrolle (bafa)":["65754","65756"],
"bundesanstalt für landwirtschaft und ernährung":["53168","60631"],
"bundesarchiv":["10702","13400","56064"],
"bundesdruckerei gmbh":["10917","10918","10958"],
"bundesknappschaft":["09108","35779","45116","57069","59061"],
"bundeskriminalamt":["53338","65173"],
"bundesministerium für gesundheit":["11055","53107"],
"bundesverwaltungsamt":["11055","15227","50728","61300"],
"bundeswehr":["49803","53754"],
"bundeswehrkrankenhaus":["22039","59061"],
"bundeszentrale für gesundheitliche aufklärung":["50819","51101"],
"burbach":["54597","57299"],
"burg":["39288","54646"],
"burgdorf":["31303","38272"],
"burgen":["54472","56332"],
"burghausen":["04178","84489"],
"burscheid":["51399","54673"],
"buxheim":["85114","87740"],
"bärenbach":["55483","55758"],
"bärenstein":["01768","09471"],
"böblingen":["71032","71034"],
"böhlen":["04564","98701"],
"börnicke":["14641","16321"],
"bösdorf":["24306","39359"],
"büchel":["56823","99638"],
"bülow":["17166","18276","19089","19217"],
"cammin":["17094","18195"],
"cashcontrol consulting gmbh":["81340","81531"],
"castrop-rauxel":["44575","44577","44579","44581"],
"celle":["29221","29223","29225","29227","29229"],
"ceramtec gmbh":["91205","95614"],
"chemnitz":["09111","09112","09113","09114","09116","09117","09119","09120","09122","09123","09125","09126","09127","09130","09131"],
"chemnitz, sachsen":["09028","09030","09128"],
"chüden":["29410","29416"],
"commerzbank ag":["01053","10877","10891","23547","30126","40300","45116","59057","59059","60261","60278","60279","60280","60281","60282","60287","69111","70140","76125","80273"],
"commerzbank ag dresdner corporate card service":["60301","60613"],
"commerzbank ag group banking operations credit":["60626","60637"],
"conrad electronic se":["92240","92241","92530"],
"continentale krankenversicherung a.g.":["65173","76182"],
"coswig":["01640","06869"],
"cottbus":["03042","03044","03046","03048","03050","03051","03052","03053","03054","03055"],
"csg gmbh":["80324","99115"],
"cuxhaven":["27472","27474","27476","27478"],
"dahlem":["21368","53949","54636"],
"dahlen":["04774","39579"],
"daimler ag":["40467","50819","70322","70546","76432","76568","76725"],
"dak - deutsche angestellten krankenkasse bayern und nrw":["22776","22777"],
"dak deutsche angestellten krankenkasse":["10702","42648"],
"dak-deutsche angestellten-krankenkasse hauptgeschäftsstelle":["22788","22789"],
"dak-gesundheit":["22778","22779","23547","35574","55409","60379","67429","76125"],
"damm":["18196","19374"],
"darmstadt":["64283","64285","64287","64289","64291","64293","64295","64297"],
"daubach":["55566","56412"],
"davaso gmbh":["04310","04311","04312"],
"db fernverkehr ag bahn card":["60643","60644","60645"],
"debeka versicherungen und bausparkasse":["48136","58085","80308"],
"deetz":["14550","39264"],
"delmenhorst":["27749","27751","27753","27755"],
"denkendorf":["73770","85095"],
"dernbach":["56307","76857"],
"dessau":["06842","06844","06846","06847","06849"],
"detmold":["32756","32758","32760"],
"deutsche angestellten krankenkasse":["26119","35573","44126","50664","65717","67653","91299"],
"deutsche bahn ag":["50606","90327"],
"deutsche bank ag":["10890","40189","50587","60262","63441","65755","80271"],
"deutsche edelstahlwerke specialty steel gmbh & co. kg":["57069","58449"],
"deutsche funkturm gmbh":["24100","90321"],
"deutsche post ag bewerberservice":["53251","63064"],
"deutsche post ag direkt marketing center":["34198","44111","50919","56080","68130","70637","79139","80217","84022","88226","97101"],
"deutsche post ag filialbezirksleitung":["97419","99815"],
"deutsche post ag hr service germany":["01063","01070","18060"],
"deutsche post ag niederlassung briefpost":["26090","45365"],
"deutsche post ag nl philatelie versandzentrum":["92624","92628","92631","92632"],
"deutsche post ag nl rentenservice berlin":["13496","13497"],
"deutsche post ag service niederlassung immobilien":["66104","99115"],
"deutsche post ag, abt. 1u1":["45195","45196","60651","60652"],
"deutsche post e-post solutions gmbh":["04056","37568","37571"],
"deutsche postbank ag niederlassung essen":["45116","45125"],
"deutsche postbank ag niederlassung hamburg (giro)":["22279","22280","22783"],
"deutsche postbank ag niederlassung karlsruhe":["76118","76127"],
"deutsche postbank ag niederlassung münchen":["80314","80317","80318"],
"deutsche rentenversicherung baden-württemberg":["70429","76122"],
"deutsche rentenversicherung bund":["07497","10704","10898","18431"],
"deutsche rentenversicherung knappschaft-bahn-see":["44781","45091","45102","45115","66104"],
"deutsche rentenversicherung mitteldeutschland":["04151","06092"],
"deutsche rentenversicherung nord":["22037","23544"],
"deutsche rentenversicherung nordbayern":["95440","97064"],
"deutsche rentenversicherung rheinland":["40187","40194"],
"deutsche rentenversicherung rheinland-pfalz":["67340","67342"],
"deutsche telekom ag":["25333","44782","48136","48427","49475","49523","53262","64307","81665"],
"deutsche telekom ag kundenniederlassung":["87432","93066","94030"],
"deutscher gewerkschaftsbund":["34111","56065"],
"deutsches institut für wirtschaftsforschung":["10108","14191"],
"deutschlandcard gmbh":["26060","80248"],
"devk versicherungen":["50729","76125"],
"diedorf":["36452","86420"],
"dillenburg":["35683","35684","35685","35686","35687","35688","35689","35690"],
"dinslaken":["46535","46537","46539"],
"dkb ag - dkb service gmbh":["10908","10909"],
"dkv ag":["10903","50594"],
"doberschau-gaußig":["01877","02633","02692"],
"dohren":["21255","49770"],
"dormagen":["41539","41540","41541","41542"],
"dornburg":["07778","39264","65599"],
"dorsten":["46282","46284","46286"],
"dortmund":["44135","44137","44139","44141","44143","44145","44147","44149","44225","44227","44229","44263","44265","44267","44269","44287","44289","44309","44319","44328","44329","44339","44357","44359","44369","44379","44388"],
"drage":["21423","25582","25878"],
"dreetz":["16845","18249"],
"dresden":["01067","01069","01097","01099","01108","01109","01127","01129","01139","01156","01157","01159","01169","01187","01189","01217","01219","01237","01239","01257","01259","01277","01279","01307","01309","01324","01326","01328","01465"],
"dresden tolkewitz":["01277","01279"],
"drewitz":["03197","39291"],
"du pont de nemours (deutschland) gmbh":["61343","63257"],
"duisburg":["47051","47053","47055","47057","47058","47059","47119","47137","47138","47139","47166","47167","47169","47178","47179","47198","47199","47226","47228","47229","47239","47249","47259","47269","47279"],
"dz bank ag":["60265","60274"],
"düren":["52349","52351","52353","52355"],
"dürnau":["73105","88422"],
"düsseldorf":["40210","40211","40212","40213","40215","40217","40219","40221","40223","40225","40227","40229","40231","40233","40235","40237","40239","40468","40470","40472","40474","40476","40477","40479","40489","40545","40547","40549","40589","40591","40593","40595","40597","40599","40625","40627","40629"],
"e.on real estate gmbh":["30686","45116","45117","52348","56647","57069","59818"],
"ebersbach":["01561","04720"],
"ebersdorf":["27432","96237"],
"eberswalde":["16225","16227"],
"eching":["84174","85386"],
"ehingen":["86678","91725"],
"ehrenberg":["36115","98660"],
"eichenberg":["07768","98553"],
"eickendorf":["39221","39359"],
"einhausen":["64683","98617"],
"eisenach":["54298","99817"],
"eisenberg":["07607","67304","87637"],
"eisingen":["75239","97249"],
"elbe-parey":["39307","39317"],
"elbingerode":["37412","38875"],
"eleven teamsports gmbh":["74587","74588"],
"ellenberg":["29413","55765","73488"],
"elmenhorst":["18510","21493","23869","23948"],
"elmshorn":["25335","25336","25337"],
"elsdorf":["27404","50189"],
"elsterheide":["02979","02991"],
"eltville am rhein":["65343","65344","65345","65346","65347"],
"elxleben":["99189","99334"],
"emden":["26721","26723","26725","39343"],
"emmering":["82275","83550"],
"enbw service gmbh":["70167","76180"],
"ensdorf":["66806","92266"],
"eos ksi inkasso deutschland gmbh":["68051","74903"],
"erbach":["55494","64711","89155"],
"erfurt":["99084","99085","99086","99087","99089","99091","99092","99094","99095","99096","99097","99098","99099"],
"ergo versicherung ag":["40198","81733"],
"erlabrunn":["08349","97250"],
"erlangen":["91052","91054","91056","91058"],
"erlbach":["08265","84567"],
"erlenbach":["74235","76872","76891"],
"erxleben":["39343","39606"],
"esch":["54518","54585"],
"eschbach":["56357","76831","79427"],
"esperstedt":["06279","06567"],
"essen":["45127","45128","45130","45131","45133","45134","45136","45138","45139","45141","45143","45144","45145","45147","45149","45219","45239","45257","45259","45276","45277","45279","45289","45307","45309","45326","45327","45329","45355","45356","45357","45359"],
"essingen":["73457","76879"],
"esslingen am neckar":["73728","73730","73732","73733","73734"],
"estorf":["21727","31629"],
"ettringen":["56729","86833"],
"eurasburg":["82547","86495"],
"euskirchen":["53879","53881"],
"ewe netz gmbh":["26102","26108"],
"ewe vertrieb gmbh":["26107","26114"],
"falkenberg":["15518","16259","39615","84326","95685"],
"falkenhagen":["15306","16928"],
"falkenstein":["67808","93167"],
"familienkasse nordrhein-westfalen-nord":["44785","50574"],
"feldberger seenlandschaft":["17258","17259"],
"feldkirchen":["85622","94351"],
"fellbach":["70734","70736"],
"feuersozietät berlin brandenburg versicherung ag":["10912","10913"],
"fichtenhöhe":["15306","15326"],
"finanzamt":["15515","23792","25333","26787","27281","32255","32310","32421","35034","35779","37669","38516","45466","45765","48563","49475","49659","49803","52348","55541","56409","56562","57609","57626","58330","59553","59870","61167","61343","63222","63736","67343","71029","71520","73428","73522","74064","74611","75363","76520","76643","76825","77931","78221","79537","82317","82360","87432","88041","88237","91124","91299","91511","91709","92419","93411","96045","97420","97615"],
"finanzamt leverkusen":["51367","51370"],
"fischbach":["55743","67693"],
"flensburg":["24937","24939","24941","24943","24944"],
"forchheim":["79362","91301"],
"forst":["57537","76694"],
"frankenhain":["04936","99330"],
"frankenstein":["09569","67468"],
"frankfurt (oder)":["15230","15232","15234","15236"],
"frankfurt am main":["60306","60308","60310","60311","60313","60314","60316","60318","60320","60322","60323","60325","60326","60327","60329","60385","60386","60388","60389","60431","60433","60435","60437","60438","60439","60486","60487","60488","60489","60528","60529","60549","60594","60596","60598","60599","65929","65931","65933","65934","65936"],
"frauendorf":["01990","03058"],
"freiburg im breisgau":["79098","79100","79102","79104","79106","79108","79110","79111","79112","79114","79115","79117"],
"freienhagen":["16515","37318"],
"freimersheim":["55234","67482"],
"freising":["85354","85356"],
"freudenberg":["57258","92272","97896"],
"friedberg":["61169","86316"],
"friedeburg":["06347","26446"],
"friedersdorf":["02742","03253","06749","15754","98701"],
"friedewald":["36289","57520"],
"friedland":["15848","15868","17098","37133"],
"friedrich-ebert-stiftung e.v.":["10874","53170"],
"friedrichshafen":["88045","88046","88048"],
"friedrichsthal":["16306","16515","66299","99735"],
"friesenheim":["55278","77944","77948"],
"fuhlendorf":["18356","24649"],
"fulda":["36037","36039","36041","36043"],
"fürth":["64658","90762","90763","90765","90766","90768"],
"gablenz":["02953","03058"],
"galeria karstadt kaufhof gmbh":["12154","56063","68151","80323","90331"],
"garbsen":["30823","30826","30827"],
"garz":["17419","18574","39524"],
"gefa bank gmbh":["42097","42347"],
"gefell":["07926","54552"],
"gehrden":["30989","39264"],
"gelsenkirchen":["45879","45881","45883","45884","45886","45888","45889","45891","45892","45894","45896","45897","45899"],
"gemeindeverwaltung":["33756","64738"],
"gemünden":["55490","56459"],
"generali deutschland versicherung ag":["50412","70134"],
"generali schadenbüro":["60377","70556"],
"generali versicherung":["20074","50579","76098","81723"],
"gera":["07545","07546","07548","07549","07551","07552"],
"gerach":["55743","96161"],
"gernrode":["06507","37339"],
"geroda":["07819","97779"],
"gersdorf":["04703","09355"],
"gießen":["35390","35392","35394","35396","35398"],
"gladbeck":["45964","45966","45968"],
"glashütte":["01768","17321"],
"glashütten":["61479","95496"],
"glinde":["21509","39249"],
"goldbach":["63773","99869"],
"gollenberg":["14728","55767"],
"golzow":["14778","15328"],
"goodyear germany gmbh":["36035","50726","63446"],
"goslar":["38640","38642","38644"],
"goslar goslar":["38640","38642"],
"grabau":["21493","23845"],
"grabow":["19300","39291"],
"grafenau":["71120","94481"],
"grambow":["17322","19071"],
"grassau":["39579","83224"],
"greenpeace e.v.":["20450","22745"],
"greifswald":["17489","17491","17493"],
"greimerath":["54298","54533"],
"greven":["19258","48268"],
"grevenbroich":["41515","41516","41517"],
"grieben":["23936","39517"],
"groß niendorf":["19374","23816"],
"großensee":["22946","99837"],
"gröbitz":["03238","06667"],
"grünheide (mark)":["15518","15528","15537"],
"grünow":["17237","17291"],
"gummersbach":["51643","51645","51647"],
"gundelsheim":["74831","96163"],
"gutenberg":["06193","55595"],
"göhren":["04603","18586","19089"],
"göllnitz":["03238","04626"],
"gönnersdorf":["53498","54584"],
"göppingen":["73033","73035","73037"],
"görlitz":["02826","02827","02828"],
"görlsdorf":["15926","16278"],
"göttingen":["37073","37075","37077","37079","37081","37083","37085"],
"gülzow":["17153","18276","21483"],
"gütersloh":["33311","33330","33332","33334","33335"],
"hagen":["24576","58089","58091","58093","58095","58097","58099","58119","58135"],
"haibach":["63808","94353"],
"hainichen":["07778","09661"],
"hainrode":["06528","99735"],
"haldenwang":["87490","89356"],
"halle":["06108","06110","06112","06114","06116","06118","06120","06122","06124","06126","06128","06130","06132","33790","37620","49843"],
"hamburg":["20038","20095","20097","20099","20144","20146","20148","20149","20249","20251","20253","20255","20257","20259","20354","20355","20357","20359","20457","20459","20535","20537","20539","21029","21031","21033","21035","21037","21039","21073","21075","21077","21079","21107","21109","21129","21147","21149","22041","22043","22045","22047","22049","22081","22083","22085","22087","22089","22111","22113","22115","22117","22119","22143","22145","22147","22149","22159","22175","22177","22179","22297","22299","22301","22303","22305","22307","22309","22335","22337","22339","22359","22391","22393","22395","22397","22399","22415","22417","22419","22453","22455","22457","22459","22523","22525","22527","22529","22547","22549","22559","22587","22589","22605","22607","22609","22761","22763","22765","22767","22769"],
"hamburg allermöhe":["21035","21037","22113"],
"hamburg alsterdorf":["20251","22297","22335","22337"],
"hamburg altengamme":["21029","21039"],
"hamburg altona-altstadt":["20357","20359","22765","22767","22769"],
"hamburg altona-nord":["20257","20357","22765","22769"],
"hamburg bahrenfeld":["22525","22547","22549","22605","22607","22761","22769"],
"hamburg barmbek-nord":["22297","22303","22305","22307","22309"],
"hamburg barmbek-süd":["22081","22083","22085","22305"],
"hamburg bergedorf":["21029","21031","21033","21035","21039"],
"hamburg bergstedt":["22359","22395"],
"hamburg billbrook":["22111","22113"],
"hamburg billstedt":["22111","22113","22115","22117","22119"],
"hamburg billwerder":["21033","21035","22113"],
"hamburg blankenese":["22587","22589"],
"hamburg borgfelde":["20535","20537"],
"hamburg bramfeld":["22047","22159","22175","22177","22179","22309","22391","22393"],
"hamburg curslack":["21029","21037","21039"],
"hamburg eidelstedt":["22457","22523","22525","22527","22547"],
"hamburg eilbek":["22087","22089"],
"hamburg eimsbüttel":["20144","20253","20255","20257","20259","20357","22525","22527","22769"],
"hamburg eißendorf":["21073","21075","21077"],
"hamburg eppendorf":["20249","20251","22529"],
"hamburg farmsen-berne":["22145","22159"],
"hamburg fuhlsbüttel":["22335","22339","22415","22453"],
"hamburg groß borstel":["22297","22335","22453","22529"],
"hamburg groß flottbek":["22605","22607","22609"],
"hamburg hamburg-altstadt":["20099","20457","20459"],
"hamburg hamm-nord":["20535","22087","22089"],
"hamburg hammerbrook":["20097","20537"],
"hamburg harburg":["21073","21075","21079"],
"hamburg harvestehude":["20144","20146","20148","20149","20249","20253"],
"hamburg hausbruch":["21075","21079","21147","21149"],
"hamburg heimfeld":["21073","21075","21079"],
"hamburg hoheluft-ost":["20144","20249","20251","20253"],
"hamburg hoheluft-west":["20253","20255","22529"],
"hamburg hohenfelde":["22087","22089"],
"hamburg horn":["22111","22113","22119"],
"hamburg hummelsbüttel":["22339","22391","22399","22415","22417"],
"hamburg jenfeld":["22043","22045"],
"hamburg kleiner grasbrook":["20457","20539"],
"hamburg klostertor":["20095","20097","20457"],
"hamburg langenbek":["21077","21079"],
"hamburg langenhorn":["22415","22417","22419"],
"hamburg lemsahl-mellingstedt":["22397","22399"],
"hamburg lohbrügge":["21031","21033","22113","22115"],
"hamburg lokstedt":["20253","20255","22527","22529"],
"hamburg lurup":["22525","22547","22549"],
"hamburg marienthal":["22041","22043","22089"],
"hamburg moorburg":["21079","21129"],
"hamburg neuengamme":["21037","21039"],
"hamburg neugraben-fischbek":["21147","21149"],
"hamburg neustadt":["20354","20355","20359","20457","20459"],
"hamburg niendorf":["22453","22455","22457","22459","22529"],
"hamburg nienstedten":["22587","22607","22609"],
"hamburg ohlsdorf":["22309","22335","22337","22391"],
"hamburg osdorf":["22547","22549","22587","22589","22609"],
"hamburg othmarschen":["22605","22607","22609","22763"],
"hamburg ottensen":["22763","22765","22767"],
"hamburg poppenbüttel":["22391","22393","22395","22399"],
"hamburg rahlstedt":["22143","22145","22147","22149","22359"],
"hamburg rissen":["22559","22587"],
"hamburg rotherbaum":["20144","20146","20148","20149","20354","20357"],
"hamburg rönneburg":["21077","21079"],
"hamburg sankt georg":["20095","20097","20099"],
"hamburg sankt pauli":["20354","20355","20357","20359","20459","22767","22769"],
"hamburg sasel":["22159","22391","22393","22395"],
"hamburg schnelsen":["22455","22457","22459"],
"hamburg sinstorf":["21077","21079"],
"hamburg steilshoop":["22177","22309"],
"hamburg steinwerder":["20457","21107"],
"hamburg stellingen":["20255","22525","22527","22529","22769"],
"hamburg sülldorf":["22587","22589"],
"hamburg tonndorf":["22041","22043","22045","22047","22149","22159"],
"hamburg uhlenhorst":["22081","22085","22087"],
"hamburg veddel":["20539","21109"],
"hamburg wandsbek":["22041","22047","22049","22089"],
"hamburg wellingsbüttel":["22391","22393"],
"hamburg wilhelmsburg":["20539","21107","21109"],
"hamburg wilstorf":["21073","21077","21079"],
"hamburg winterhude":["20249","22297","22299","22301","22303","22305"],
"hamburg wohldorf-ohlstedt":["22395","22397"],
"hameln":["31785","31787","31789"],
"hamm":["54636","57577","59063","59065","59067","59069","59071","59073","59075","59077","67580"],
"hammer":["16559","17358"],
"hanau":["63405","63450","63452","63454","63456","63457"],
"handewitt":["24976","24983"],
"hannover":["30159","30161","30163","30165","30167","30169","30171","30173","30175","30177","30179","30419","30449","30451","30453","30455","30457","30459","30519","30521","30539","30559","30625","30627","30629","30655","30657","30659","30669"],
"hanshagen":["17509","23936"],
"hapag-lloyd ag":["20079","28189"],
"hardt":["56472","78739"],
"haribo gmbh & co. kg":["53105","53455"],
"harmsdorf":["23738","23911"],
"hartenstein":["08118","91235"],
"harth-pöllnitz":["07557","07570","07589"],
"hartmannsdorf":["07586","07613","09232"],
"haselbach":["04617","94354"],
"haselbachtal":["01920","01936"],
"hasselbach":["56288","57635"],
"hattenhofen":["73110","82285"],
"hattingen":["45525","45527","45529"],
"hauptzollamt":["33594","50664"],
"hausen":["37327","55608","63840","91353","93345","97647"],
"havelaue":["14715","14728"],
"havelsee":["14778","14798"],
"hdi ag":["30647","50580","66104"],
"hedersleben":["06295","06458"],
"heede":["25355","26892"],
"heidelberg":["69115","69117","69118","69120","69121","69123","69124","69126"],
"heidenau":["01809","21258"],
"heidenheim an der brenz":["89518","89520","89522"],
"heilbronn":["74072","74074","74076","74078","74080","74081"],
"heiligenthal":["06347","21394"],
"heimbach":["52396","55779"],
"heiningen":["38312","73092"],
"hemmingen":["30966","71282"],
"hennstedt":["25581","25779"],
"herborn":["35745","55758"],
"herford":["32049","32051","32052"],
"heringsdorf":["17424","23777"],
"hermsdorf":["01945","07629","39326"],
"herne":["44623","44625","44627","44628","44629","44649","44651","44652","44653"],
"herten":["45699","45701"],
"hertie gmbh":["13578","45877","67429"],
"herzberg":["16835","19374"],
"herzfeld":["19372","54619"],
"herzfelde":["15378","17268"],
"hilbersdorf":["07580","09627"],
"hilden":["40721","40723","40724"],
"hildesheim":["31134","31135","31137","31139","31141"],
"hillesheim":["54576","67586"],
"hinrichshagen":["17194","17498"],
"hirschberg":["07927","65558"],
"hirschfeld":["04932","07554","08107","08144","55483"],
"hirschfelde":["02788","16356"],
"hirschhorn":["67732","69434"],
"hochdorf":["73269","88454"],
"hof":["56472","95028","95030","95032"],
"hoffeld":["24582","53534"],
"hofstetten":["77716","86928"],
"hohenfelde":["18184","22946","24257","25358"],
"hohenfels":["78355","92366"],
"hohenstein":["65329","72531","99735","99755"],
"holdorf":["19217","49451"],
"hollingstedt":["24876","25788"],
"holm":["25488","25923"],
"holzdorf":["06926","24364"],
"holzheim":["65558","86684","89291","89438"],
"holzkirchen":["83607","97292"],
"homberg":["56479","67744"],
"hoppenrade":["16928","18292"],
"horbach":["55606","56412","66851"],
"horhausen":["56379","56593"],
"hornburg":["06295","38315"],
"horst":["18519","23883"],
"horstedt":["25860","27367"],
"huk - coburg":["20090","90312"],
"huk coburg":["09094","66109"],
"huk-coburg":["01057","04097","06146","10914","18052","24088","28366","30691","33583","34197","35388","39082","40202","44133","45113","47303","48122","50421","52045","53249","55097","56053","59062","65182","68122","70137","79073","86121","93038","96435","96444","96447","96448","99112"],
"husum":["25813","31632"],
"hörselberg":["99819","99848"],
"hütten":["24358","54673"],
"ibbenbüren":["49477","49479"],
"ibm deutschland gmbh":["12274","71137"],
"ihlow":["14913","15377","26632"],
"ikk classic":["22521","31735","32045","32310","33326","37669","44402","45655","45801","46322","46393","48427","48651","50855","52348","53105","53719","57069","58085","58634","59225","59553","76520","86147","91124"],
"ikk classic hauptverwaltung":["04063","04064"],
"illingen":["66557","75428"],
"immenstaad am bodensee":["88086","88090"],
"ingolstadt":["85049","85051","85053","85055","85057"],
"interserv gmbh interscan zustellurkunden":["90324","90351","90359"],
"investitionsbank schleswig-holstein":["24091","24100"],
"iserlohn":["58636","58638","58640","58642","58644"],
"itzehoer versicherung":["25520","25521"],
"jena":["07743","07745","07747","07749"],
"jerchel":["14715","39517","39638"],
"jettenbach":["66887","84555"],
"justizbehörden":["63736","65174","83276","89070","96045"],
"justizvollzugsanstalt":["29523","32045","67225","74064"],
"kahla":["04928","07768"],
"kaiserslautern":["67653","67655","67657","67659","67661","67663"],
"kalenborn":["53505","56759"],
"kammerforst":["56206","99986"],
"kantar deutschland gmbh":["35508","80682"],
"kappeln":["24376","67744"],
"karbach":["56281","97842"],
"karlsruhe":["76006","76131","76133","76135","76137","76139","76149","76185","76187","76189","76199","76227","76228","76229"],
"karow":["19395","39307"],
"karstadt ag":["13344","13500","23547","28189","36035","37070","44782","58634","65547","67653","71226","78221","85385"],
"karstadt warenhaus gmbh":["45466","76126","79537","86136"],
"karstädt":["19294","19357"],
"kassel":["34117","34119","34121","34123","34125","34127","34128","34130","34131","34132","34134"],
"kastl":["84556","92280","95506"],
"katzwinkel":["54552","57581"],
"kaufhof warenhaus ag":["22389","68517"],
"kaufhof warenhaus ag zal/dl porz":["51140","51141"],
"keba gesellschaft für interne services mbh":["04024","04082"],
"kemberg":["06773","06901"],
"kemnitz":["16928","17509"],
"kempten":["87435","87437","87439"],
"kerpen":["50169","50170","50171","54578"],
"kevelaer":["47623","47624","47625","47626","47627"],
"khs gmbh":["44127","55541"],
"kiekebusch":["03058","15749"],
"kiel":["24103","24105","24106","24107","24109","24111","24113","24114","24116","24118","24143","24145","24146","24147","24148","24149","24159"],
"kienberg":["14641","83361"],
"kirchberg":["08107","55481","84434"],
"kirchdorf":["18519","27245","83527","93348"],
"kirchheim":["36275","97268","99334"],
"kittlitz":["02708","03222","23911"],
"kkh kaufmännische krankenkasse hauptverwaltung":["30125","30144"],
"klausdorf":["15838","18445","24147"],
"kleve":["25554","25779","47533"],
"kloster lehnin":["14542","14778","14797"],
"kläden":["39579","39619"],
"koblenz":["56068","56070","56072","56073","56075","56076","56077"],
"kogel":["17213","19246"],
"kohlberg":["72664","92702"],
"konrad-adenauer-stiftung":["10907","53754"],
"konstanz":["78462","78464","78465","78467"],
"kranenburg":["21726","47559"],
"krankenversorgung der bundesbahnbeamten":["42098","42099"],
"krauschwitz":["02957","06682"],
"krautheim":["74238","99439"],
"kreditorische abrechnung":["80787","80788"],
"krefeld":["47798","47799","47800","47802","47803","47804","47805","47807","47809","47829","47839"],
"kreiskrankenhaus":["38516","83276","88129","91709"],
"kreissparkasse":["28855","88209"],
"kreissparkasse halle-wiedenbrück":["33373","33788"],
"kreisverwaltung":["23792","33324","37669","45655","48651","52348","53719","56562"],
"kreiswehrersatzamt":["53222","80632"],
"krombach":["37308","63829"],
"krukow":["17217","21483"],
"kummerow":["17139","18442"],
"köln":["50667","50668","50670","50672","50674","50676","50677","50678","50679","50733","50735","50737","50739","50765","50767","50769","50823","50825","50827","50829","50858","50859","50931","50933","50935","50937","50939","50968","50969","50996","50997","50999","51061","51063","51065","51067","51069","51103","51105","51107","51109","51143","51145","51147","51149"],
"königsfeld":["09306","53426","96167"],
"körber-stiftung":["20446","21027"],
"laasow":["03205","15913"],
"lage":["32791","49828"],
"lahr":["54675","56288"],
"landesamt für besoldung und versorgung nrw":["40192","40302","40340"],
"landesbank baden-württemberg":["70144","76245"],
"landgericht":["21332","31673","42097","45117","53105","55541","59818","67225","73477","91511"],
"landratsamt":["63736","65547","75363","76126","78045","78459","79537","82317","88396","89229","93411","95440","96045","97685"],
"landshut":["84028","84030","84032","84034","84036"],
"landwirtschaftskammer westfalen-lippe institutszentrum":["48108","48135"],
"langeln":["25485","38871"],
"langen":["27607","49838","63225"],
"langenbach":["66909","85416"],
"langendorf":["06667","06729","29484"],
"langenfeld":["40764","56729","91474"],
"langenhagen":["19399","30851","30853","30855"],
"langwedel":["24631","27299"],
"langweiler":["55758","67746"],
"lanxess ag":["50569","51369"],
"laubach":["35321","56288","56759"],
"lauben":["87493","87761"],
"laucha":["06636","99880"],
"laudenbach":["63925","69514"],
"lauterbach":["36341","78730","99826"],
"lautertal":["36369","64686","96486"],
"leezen":["19067","23816"],
"lehe":["25774","26892"],
"lehesten":["07349","07778"],
"leimbach":["06268","36433","53518","54673"],
"leimen":["66978","69181"],
"leipzig":["04103","04105","04107","04109","04129","04155","04157","04159","04177","04179","04205","04207","04209","04229","04249","04275","04277","04279","04288","04289","04299","04315","04316","04317","04318","04319","04329","04347","04349","04356","04357"],
"lekker energie gmbh":["13498","52523"],
"lengefeld":["06528","09514"],
"lengerich":["49525","49838"],
"leonberg":["71229","95666"],
"leubsdorf":["09573","53547"],
"leutenbach":["71397","91359"],
"leutersdorf":["02794","98617"],
"leverkusen":["51371","51373","51375","51377","51379","51381"],
"lichtenau":["09244","33165","77839","91586"],
"lichtenberg":["01896","95192"],
"lichtenfels":["35104","96215"],
"liebenau":["31618","34396"],
"liepe":["14715","16248"],
"lieskau":["03130","03238","06120"],
"lietzow":["14641","18528"],
"limbach":["08491","55606","57629","74838"],
"limburg an der lahn":["65549","65550","65551","65552","65553","65554","65555","65556"],
"lind":["53506","56729"],
"lindau":["24214","39264"],
"linden":["25791","35440","57629","66851"],
"lindenberg":["16321","16928","17111","67473"],
"lindetal":["17094","17348","17349"],
"lingen":["49808","49809","49811"],
"lippstadt":["59555","59556","59557","59558"],
"lohmen":["01847","18276"],
"lorch":["65391","73547"],
"luckaitztal":["03205","03229"],
"luckau":["15926","29487"],
"luckow-petershagen":["03202","16306"],
"ludwigsburg":["71634","71636","71638","71640","71642"],
"ludwigshafen am rhein":["67059","67061","67063","67065","67067","67069","67071"],
"lufthansa group taste & more gmbh":["60546","60638"],
"lug":["03205","76848"],
"lutherstadt wittenberg":["06886","06889"],
"löbnitz":["04509","18314","39443"],
"lörrach":["79539","79540","79541"],
"löwitz":["17398","19217"],
"lübeck":["23539","23552","23554","23556","23558","23560","23562","23564","23566","23568","23569","23570"],
"lübs":["17379","39264"],
"lüchow":["23898","29439"],
"lüdenscheid":["58507","58509","58511","58513","58515"],
"lüdersdorf":["14943","23923"],
"lüneburg":["21335","21337","21339"],
"lünen":["44532","44534","44536"],
"lüssow":["17506","18276","18442"],
"magdeburg":["39014","39104","39106","39108","39110","39112","39114","39116","39118","39120","39122","39124","39126","39128","39130"],
"mainz":["55116","55118","55120","55122","55124","55126","55127","55128","55129","55130","55131"],
"malberg":["54655","57629"],
"malsch":["69254","76316"],
"manderscheid":["54531","54649"],
"mannebach":["54441","56769"],
"mannheim":["68159","68161","68163","68165","68167","68169","68199","68219","68229","68239","68259","68305","68307","68309"],
"marburg":["35037","35039","35041","35043"],
"marien-hospital":["45765","58449"],
"marienthal":["16775","17309","67806"],
"marl":["45768","45770","45772","49448"],
"mars gmbh":["27281","32419"],
"martinroda":["36404","98693"],
"mdm münzhandelsgesellschaft mbh deutsche münze":["38097","38098"],
"meckenbach":["55606","55767"],
"meckenheim":["53340","67149"],
"meerbusch":["40667","40668","40670"],
"mehren":["54552","57635"],
"mehring":["54346","84561"],
"melle":["49324","49326","49328"],
"menden":["58706","58708","58710"],
"mercedes-benz ag":["12274","76742"],
"merkendorf":["07950","91732"],
"mertendorf":["06618","07619"],
"meseberg":["39326","39606"],
"metro deutschland gmbh":["45466","45655","56064","60380","68197","76182"],
"mettenheim":["67582","84562"],
"michelbach":["56288","57610"],
"midlum":["25938","27639"],
"milow":["14715","19300"],
"minden":["32423","32425","32427","32429","54310"],
"mittenwalde":["15749","17268"],
"mobil krankenkasse":["20091","29218","63259"],
"mochau":["04720","06888"],
"mockrehna":["04838","04862"],
"moers":["47441","47443","47445","47447"],
"moos":["78345","94554"],
"moosburg":["85368","88422"],
"mustin":["19406","23911"],
"märkisch linden":["16818","16845"],
"möckern":["07646","39291"],
"möllenbeck":["17237","19300"],
"mölln":["17091","23879"],
"mönchengladbach":["41061","41063","41065","41066","41068","41069","41169","41179","41189","41199","41236","41238","41239"],
"mörsdorf":["07646","56290"],
"mühlenberge":["14641","14662"],
"mühlenfließ":["14822","14823"],
"mühlhausen":["69242","92360","96172","99974"],
"mülheim an der ruhr":["45403","45468","45470","45472","45473","45475","45476","45478","45479","45481"],
"müllenbach":["53520","56761"],
"müncheberg":["15372","15374"],
"münchehofe":["15366","15748"],
"münchen":["80331","80333","80335","80336","80337","80339","80469","80538","80539","80634","80636","80637","80638","80639","80686","80687","80689","80796","80797","80798","80799","80801","80802","80803","80804","80805","80807","80809","80933","80935","80937","80939","80992","80993","80995","80997","80999","81241","81243","81245","81247","81248","81249","81369","81371","81373","81375","81377","81379","81475","81476","81477","81479","81539","81541","81543","81545","81547","81549","81667","81669","81671","81673","81675","81677","81679","81735","81737","81739","81825","81827","81829","81925","81927","81929"],
"münchhausen":["03238","35117"],
"münster":["48079","48143","48145","48147","48149","48151","48153","48155","48157","48159","48161","48163","48165","48167","64839","86692"],
"nassauische sparkasse":["57626","65580"],
"nauendorf":["06193","99448"],
"naumburg":["06618","34311"],
"naundorf":["04617","04769","04936"],
"nedlitz":["39264","39291"],
"nehren":["56820","72147"],
"neißeaue":["02829","02923"],
"nentershausen":["36214","56412"],
"neu-seeland":["01983","03103"],
"neu-ulm":["89231","89233"],
"neubrandenburg":["17033","17034","17036"],
"neubrunn":["97277","98617"],
"neubukow":["18231","18233"],
"neuendorf":["18246","38486","54597","97788"],
"neuenkirchen":["17039","17392","17498","18569","21640","21763","25792","27251","29643","48485","49586"],
"neuenstein":["36286","74632"],
"neuhausen":["03058","75242"],
"neuhof":["19246","31195","36119"],
"neuhütten":["54422","97843"],
"neukirch":["01936","88099"],
"neukirchen":["23779","25927","34626","94362"],
"neulingen":["39615","75245"],
"neumark":["08496","99439"],
"neumünster":["24534","24536","24537","24539"],
"neunkirchen":["54426","56479","57290","63930","74867"],
"neunkirchen/saar":["66538","66539","66540"],
"neuried":["77743","82061"],
"neuss":["41460","41462","41464","41466","41468","41469","41470","41472"],
"neustadt an der weinstraße":["67433","67434","67435"],
"neuwied":["56564","56566","56567"],
"niedersächsisches landesamt für soziales jugend und familie":["31120","31129"],
"niederweiler":["54636","55491"],
"niendorf":["23919","23923"],
"nienhagen":["18211","29336","39397"],
"nindorf":["24594","25704"],
"nohra":["99428","99735"],
"nord-ostsee automobile se & co. kg":["21175","22790","25742"],
"norderstedt":["22844","22846","22848","22850","22851"],
"nordheim":["74226","98631"],
"nordhorn":["48527","48529","48531"],
"norisbank gmbh":["04089","10910"],
"nortorf":["24589","25554"],
"nouryon chemicals gmbh":["50726","52348"],
"novitas bkk":["25522","45124","47050"],
"nrw.bank":["40188","48134"],
"nuthe-urstromtal":["14913","14947"],
"nürnberg":["90402","90403","90408","90409","90411","90419","90425","90427","90429","90431","90439","90441","90443","90449","90451","90453","90455","90459","90461","90469","90471","90473","90475","90478","90480","90482","90489","90491"],
"nürnberger lebensversicherung ag":["10703","90334"],
"oberbarnim":["15345","15377"],
"obererbach":["56414","57612"],
"oberhaid":["56237","96173"],
"oberhausen":["46045","46047","46049","46117","46119","46145","46147","46149","55606","76887","82386","86697"],
"oberkrämer":["16727","16766"],
"oberlandesgericht":["56065","59061","90360"],
"oberndorf":["21787","67821"],
"oberreichenbach":["75394","91097"],
"obrigheim":["67283","74847"],
"offenbach":["63065","63067","63069","63071","63073","63075"],
"offenburg":["77652","77654","77656"],
"oldenburg":["26121","26122","26123","26125","26127","26129","26131","26133","26135"],
"oldendorf":["21726","25588"],
"ortenberg":["63683","77799"],
"osnabrück":["49074","49076","49078","49080","49082","49084","49086","49088","49090"],
"osram gmbh":["13625","80920","85747"],
"ostenfeld":["24790","25872"],
"osterby":["24367","24994"],
"ostrau":["04749","06193"],
"ottendorf":["07646","24107"],
"ottersheim":["67308","76879"],
"paderborn":["33098","33100","33102","33104","33106"],
"pampow":["17322","19075"],
"papendorf":["17309","18059"],
"passau":["94032","94034","94036"],
"passow":["16306","19386"],
"peine":["31224","31226","31228"],
"peißen":["06188","06408"],
"petersberg":["06193","07616","36100","66989"],
"petersdorf":["17348","86574","99735"],
"petershagen-eggersdorf":["15345","15370"],
"pforzheim":["75172","75173","75175","75177","75179","75180","75181"],
"philipp holzmann ag":["50664","63256"],
"pinneberg":["25404","25421"],
"pinnow":["16278","19065"],
"pirmasens":["66953","66954","66955"],
"planebruch":["14778","14822"],
"planetal":["14778","14806"],
"plauen":["08523","08525","08527","08529"],
"plötz":["06193","17129"],
"polizeipräsidium":["33596","45877"],
"polling":["82398","84570"],
"poppenhausen":["36163","97490"],
"postbank eine niederlassung der deutsche bank ag":["31774","53105","53241","53243","53245"],
"postbeamtenkrankenkasse":["70467","70644"],
"potsdam":["14461","14467","14469","14471","14473","14478","14480","14482"],
"poxdorf":["07616","91099"],
"preetz":["18445","24211"],
"pvs rhein-ruhr gmbh":["45466","50927"],
"pölitz":["18299","23847"],
"quickborn":["25451","25712"],
"quirnbach":["56242","66909"],
"qvc edistribution inc. & co.kg":["41452","41833"],
"r+v versicherung":["10617","30152","65181"],
"rabenau":["01734","35466"],
"radegast":["06369","18239"],
"radio bremen":["28100","28323"],
"ragow":["03222","15749"],
"rain":["86641","94369"],
"rammingen":["86871","89192"],
"rathmannsdorf":["01814","39439"],
"ratingen":["40832","40878","40880","40882","40883","40885"],
"rattelsdorf":["07646","96179"],
"rausdorf":["07646","22929"],
"ravensburg":["88212","88213","88214"],
"recklinghausen":["45657","45659","45661","45663","45665"],
"reesdorf":["24241","39291"],
"regensburg":["93047","93049","93051","93053","93055","93057","93059"],
"reichelsheim":["61203","64385"],
"reichenbach":["07629","55776","93189","96358"],
"reichenberg":["56357","97234"],
"reinsdorf":["06556","06642","08141"],
"remlingen":["38319","97280"],
"remscheid":["42853","42855","42857","42859","42897","42899"],
"rethwisch":["23847","25566"],
"rettenbach":["89364","93191"],
"retzow":["14641","19395"],
"reuden":["06725","39264"],
"reuth":["08538","54597"],
"reutlingen":["72760","72762","72764","72766","72768","72770"],
"rhede":["26899","46414"],
"rheine":["48429","48431","48432"],
"rieden":["56745","87668","92286"],
"riesa":["01587","01589","01591"],
"riethnordhausen":["06528","99195"],
"rietz-neuendorf":["15526","15848","15864"],
"rimbach":["64668","84326","93485"],
"ringleben":["06556","99189"],
"rittersdorf":["54636","99448"],
"robert bosch gmbh":["31132","70464","72757","76225"],
"rodenbach":["57639","63517","67688"],
"roggentin":["17252","18184"],
"rohr":["91189","98530"],
"rohrbach":["07429","55490","55776","76865","85296","99439"],
"rohrberg":["37318","38489"],
"rohrdorf":["72229","83101"],
"ronneburg":["07580","63549"],
"rosdorf":["25548","37124"],
"rosenberg":["73494","74749"],
"rosengarten":["21224","74538"],
"rosenheim":["57520","83022","83024","83026"],
"rossau":["09661","39606"],
"rostock":["18055","18057","18059","18069","18106","18107","18109","18119","18146","18147"],
"roth":["54597","55442","56288","56368","57539","91154"],
"rott":["57632","86935"],
"roßbach":["06242","53547","56271","94439"],
"roßdorf":["39307","64380","98590"],
"ruppertshofen":["56357","73577"],
"rätzlingen":["29590","39359"],
"röttenbach":["91187","91341"],
"rückersdorf":["03238","07580","90607"],
"saalburg-ebersdorf":["07368","07929"],
"saara":["04603","07589"],
"saarbrücken":["66111","66113","66115","66117","66119","66121","66123","66125","66126","66127","66128","66129","66130","66131","66132","66133"],
"salem":["23911","88682"],
"salz":["56414","97616"],
"salzgitter":["38226","38228","38229","38239","38259"],
"salzgitter lebenstedt":["38226","38228","38229"],
"sandersdorf":["06780","06792","06794"],
"sankt johann":["55578","56727","72813"],
"sankt katharinen":["53562","55595"],
"sankt oswald-riedlhütte":["94566","94568"],
"sanofi-aventis deutschland gmbh":["10898","65927"],
"sassen":["17121","56767"],
"satow":["17209","18239"],
"schaeffler technologies ag & co.kg":["42097","91072"],
"scharbeutz":["23683","23684"],
"schauren":["55758","56865"],
"schenefeld":["22869","25560"],
"schenkenberg":["14778","17291"],
"schipkau":["01968","01993","01994","01998"],
"schipkau meuro":["01994","01998"],
"schkopau":["06179","06184","06258"],
"schlegel":["02788","07366"],
"schleid":["36419","54636"],
"schmiedeberg":["01762","16278"],
"schneeberg":["08289","63936"],
"schneider electric gmbh":["63499","68151"],
"schopfloch":["72296","91626"],
"schorndorf":["73614","93489"],
"schulzendorf":["15732","16775"],
"schwabhausen":["85247","99869"],
"schwalmtal":["36318","41366"],
"schwanebeck":["14806","16341","39397"],
"schwarzach":["74869","94374"],
"schwarzbach":["01945","07589"],
"schwarzenborn":["34639","54533"],
"schweinfurt":["97412","97421","97422","97424"],
"schwenningen":["72477","89443"],
"schwenninger bkk":["36036","78044","91511"],
"schwerin":["15755","19053","19055","19057","19059","19061","19063"],
"schwerstedt":["99439","99634"],
"schwielowsee":["14542","14548"],
"schwäbisch gmünd":["73525","73527","73529"],
"schömberg":["07570","72355","75328"],
"schönau":["66996","69250","84337"],
"schönbach":["02708","54552"],
"schönberg":["08393","22929","23923","39615","54426","84573","94513"],
"schönborn":["03253","55469","56370","67808"],
"schönbrunn":["69436","96185"],
"schöndorf":["07924","54316"],
"schönebeck (elbe)":["39217","39218"],
"schöneberg":["16278","55444","57638"],
"schönfeld":["01561","16307","16356","17111","17291","39524"],
"schönhagen":["14959","16866","37318"],
"schönow":["16306","16321"],
"schönwald":["15910","95173"],
"schönwalde":["14621","16352","17309"],
"seebach":["77889","99846"],
"seeburg":["06317","14476","37136"],
"seedorf":["23823","23883","27404"],
"seefeld":["16356","25557","82229"],
"seehausen":["39365","39615"],
"seelbach":["56377","57577","57632","77960"],
"seeon-seebruck":["83358","83370"],
"seevetal":["21217","21218","21220"],
"sehlem":["31196","54518"],
"selbitz":["06773","95152"],
"senden":["48308","89250"],
"serviceplan gruppe se & co. kg":["80250","81655"],
"siegen":["57072","57074","57076","57078","57080"],
"siemens ag":["13622","13623","33094","34112","71252","79094","80200","81664","91050","97615"],
"siemens nixdorf informationssysteme ag":["13624","22292","80791"],
"signal iduna gruppe":["20351","44121"],
"silz":["17214","76857"],
"simmern":["55469","56337"],
"sindelfingen":["71063","71065","71067","71069"],
"solingen":["42651","42653","42655","42657","42659","42697","42699","42719"],
"sommersdorf":["17111","39365"],
"sozialgericht":["44126","45801"],
"sparkasse":["44782","45801","48563"],
"sparkasse an volme und ruhr":["58085","58505"],
"sparkasse westerwald-sieg":["56469","57626"],
"sps germany gmbh document logistic services":["33094","91050"],
"staatsanwaltschaft":["31673","48135","53222","59818","67653","68149","69112","73477","91511"],
"staatsbibliothek zu berlin preußischer kulturbesitz":["10102","10772"],
"stade":["21680","21682","21683","21684"],
"stadland":["26935","26936","26937"],
"stadt":["27709","49609","49659"],
"stadt paderborn":["33093","33095"],
"stadtsparkasse":["48596","67653"],
"stadtverwaltung":["09106","22923","25333","26787","26869","27747","32421","32455","33375","35035","35779","36339","38299","44122","45121","45875","46322","48681","49475","49562","49803","50351","50387","51462","52058","52220","53103","53330","53357","53637","53719","55409","57069","58237","59172","59267","59299","59366","59870","61343","63061","63106","63126","63257","63299","63446","63499","66951","67225","67343","67429","67653","68619","68721","69112","70731","70803","70822","70836","71029","71060","71252","71261","71328","71361","71520","72757","74611","75158","75363","76520","76825","78459","79537","79574","80313","82317","82360","83276","86607","88129","88237","88315","88396","89070","91511","91780","97420","97615"],
"stammham":["84533","85134"],
"statistisches landesamt":["56128","70158","70732"],
"staufenberg":["34355","35460"],
"steffenshagen":["16928","18209"],
"steinach":["77790","94377","96523"],
"steinbach":["36448","37308","56291"],
"steinberg":["08237","24972","92449"],
"steinburg":["06647","22964"],
"steinen":["56244","79578","79585"],
"steinfeld":["18184","24888","76889","97854"],
"steinhagen":["18246","18442","33803"],
"steinhorst":["23847","29367"],
"steinhöfel":["15518","16278"],
"steinkirchen":["21720","84439"],
"steinreich":["15936","15938"],
"stetten":["67294","87778","88719"],
"stockheim":["96342","97640"],
"stolberg (rheinland)":["52222","52223","52224"],
"stolpe":["16540","17391","19372","24601"],
"strabag property and facility services gmbh":["34111","36035","55541","65756","86135"],
"stralendorf":["19073","19372"],
"stralsund":["18435","18437","18439"],
"straßberg":["06493","72479"],
"stubben":["23847","27616"],
"stubbendorf":["17159","18195"],
"stuttgart":["70173","70174","70176","70178","70180","70182","70184","70186","70188","70190","70191","70192","70193","70195","70197","70199","70327","70329","70372","70374","70376","70378","70435","70437","70439","70469","70499","70563","70565","70567","70569","70597","70599","70619","70629"],
"stuttgart bad cannstatt":["70191","70372","70374","70376"],
"stuttgart degerloch":["70567","70597"],
"stuttgart feuerbach":["70192","70469"],
"stuttgart kaltental":["70569","70597"],
"stuttgart möhringen":["70563","70565","70567","70597"],
"stuttgart stuttgart-mitte":["70173","70174","70176","70178","70180","70182","70184","70188","70190"],
"stuttgart stuttgart-nord":["70174","70191","70192","70193"],
"stuttgart stuttgart-ost":["70184","70186","70188","70190","70327"],
"stuttgart stuttgart-süd":["70178","70180","70184","70199"],
"stuttgart stuttgart-west":["70176","70178","70193","70197","70199"],
"stuttgart vaihingen":["70563","70565","70569"],
"stuttgart zuffenhausen":["70435","70437","70439","70469","70499"],
"suhl":["98527","98528","98529"],
"sulzbach":["55758","56379","65843"],
"sulzfeld":["75056","97633"],
"sulzheim":["55286","97529"],
"sächsische aufbaubank":["01054","04022"],
"südwestrundfunk":["55146","68148"],
"talheim":["74388","78607"],
"tangstedt":["22889","25499"],
"tann":["36142","84367"],
"taucha":["04425","06679"],
"taufkirchen":["82024","84574"],
"taunusstein":["65219","65220","65221","65222","65223","65224","65232"],
"teambank ag":["72105","90310"],
"techniker krankenkasse":["20901","20903","20912","20913","20914","20915","22291","45801","53105","56063","58085","58634","59491","60525","68151","78045","85821","88041","97420"],
"tettau":["01945","96355"],
"thyssenkrupp steel europe ag":["44782","47161"],
"tiefenbach":["09661","55471","84184","88422","93464","94113"],
"tiefenthal":["55546","67311"],
"tornau":["06774","06779"],
"tornesch":["25436","25437"],
"tramm":["19089","21516"],
"trier":["54290","54292","54293","54294","54295","54296"],
"triumph international gmbh":["73538","80323"],
"troisdorf":["53840","53842","53844"],
"tübingen":["72070","72072","72074","72076"],
"uebigau-wahrenbrück":["04924","04938"],
"uetersen":["25429","25436"],
"ulla popken junge mode ab größe 42 gmbh":["26177","26178"],
"ulm":["89040","89073","89075","89077","89079","89081"],
"ummendorf":["39365","88444"],
"unfallversicherung bund und bahn":["26380","26392"],
"unicredit bank ag":["10896","22796","60622","70136","80278","86222","86226","93037","95442"],
"unicredit bank gmbh":["80311","90325"],
"universität":["57068","68131","93040"],
"universitätsbibliothek":["35386","44222","69112","85071","91051","93042"],
"unna":["59423","59425","59427"],
"urbach":["56317","73660","99765"],
"urbar":["55430","56182"],
"velbert":["42549","42551","42553","42555"],
"velden":["84149","91235"],
"veltheim":["38173","38835"],
"verbandsgemeindeverwaltung":["56456","56469"],
"vereinigte informationssysteme tierhaltung (vit)":["27280","27281"],
"verlagsgruppe milchstraße":["20242","22750"],
"versicherungskammer bayern":["67429","80530","81550"],
"versorgungsamt":["44125","69111"],
"versorgungsanstalt des bundes und der länder":["76128","76240"],
"verwaltungsgericht":["10863","32420","45801","56065","59818"],
"vhv vereinigte hannoversche versicherung a.g.":["10546","10548","80264"],
"viactiv krankenkasse":["44775","45064"],
"vierkirchen":["02894","85256"],
"viersen":["41747","41748","41749","41751"],
"villingen-schwenningen":["78048","78050","78052","78054","78056"],
"vogtländisches oberland":["07937","07952","07985"],
"volksfürsorge schadenzentrum":["10768","60309","70552"],
"vöhringen":["72189","89269"],
"wahlstorf":["19386","24211"],
"waiblingen":["71332","71334","71336"],
"walbeck":["06333","39356"],
"wald":["87616","88639","93192"],
"waldbrunn":["69429","97295"],
"waldeck":["07646","34513"],
"waldenburg":["08396","74638"],
"waldstetten":["73550","89367"],
"walldorf":["69190","98639"],
"wallendorf":["06254","54675"],
"wallhausen":["06528","55595","74599"],
"wallwitz":["06193","39291"],
"walsdorf":["54578","96194"],
"walsleben":["16818","39606"],
"waltersdorf":["02799","07646","15732"],
"wangen":["06642","73117"],
"warnau":["24250","39524"],
"warnow":["18249","23936"],
"warsow":["14662","19075"],
"wartenberg":["36367","85456"],
"wawern":["54441","54612"],
"wehr":["56653","79664"],
"weiden":["55758","92637"],
"weidenbach":["54570","56355","91746"],
"weiding":["92557","93495"],
"weiler":["55413","56729","56825"],
"weimar":["35096","99423","99425","99427"],
"weingarten":["67366","76356","88250","99869"],
"weinsheim":["54595","55595"],
"weitendorf":["18299","19412"],
"weitenhagen":["17498","18461"],
"weißbach":["07646","74679"],
"weißenborn":["06724","07639","37299"],
"wellen":["39167","54441"],
"wendorf":["18442","19412"],
"werder":["15345","17089","19386"],
"wertheim":["12154","97877"],
"werther":["33824","99735"],
"wesel":["46483","46485","46487"],
"wesenberg":["17255","23858"],
"wesendorf":["16792","29392"],
"westendorf":["86707","87679"],
"westerheim":["72589","87784"],
"westhausen":["73463","98663","99869"],
"westheim":["67368","91747"],
"wettringen":["48493","91631"],
"wetzlar":["35576","35578","35579","35580","35581","35582","35583","35584","35585","35586"],
"wiendorf":["06420","18258"],
"wiesbaden":["65183","65185","65187","65189","65191","65193","65195","65197","65199","65201","65203","65205","65207"],
"wiesenbach":["69257","86519"],
"wiesengrund":["03149","03159"],
"wildberg":["04916","17091","72218"],
"wilhelmsdorf":["07389","88271","91489"],
"wilhelmshaven":["26382","26384","26386","26388","26389"],
"wilmersdorf":["16278","16356","16928"],
"winden":["56379","76872"],
"winkel":["06542","54558"],
"winterbach":["55595","66484","73650","89368"],
"wisch":["24217","25876"],
"wismar":["23966","23968","23970"],
"witten":["58452","58453","58454","58455","58456"],
"wittgendorf":["06712","07318"],
"wittingen":["29378","29379"],
"witzenhausen":["37213","37214","37215","37216","37217","37218"],
"wolfenbüttel":["38281","38300","38302","38304"],
"wolfsberg":["06536","98704"],
"wolfsburg":["38440","38442","38444","38446","38448"],
"wollin":["14778","17328"],
"woltersdorf":["15569","16306","21516","29497","39175"],
"wonneberg":["83329","83379"],
"worms":["67547","67549","67550","67551"],
"wuppertal":["42103","42105","42107","42109","42111","42113","42115","42117","42119","42275","42277","42279","42281","42283","42285","42287","42289","42327","42329","42349","42369","42389","42399"],
"wust":["14778","39524"],
"wustrow":["17255","18347","29462"],
"wülknitz":["01609","06369"],
"würzburg":["97070","97072","97074","97076","97078","97080","97082","97084"],
"wüstenrot bausparkasse ag":["22756","61116"],
"zalando logistics se & co. kg":["77926","99060"],
"zalando lounge":["14464","14980"],
"zalando se":["11501","17240"],
"zbi gmbh":["01303","10705","26066","91048"],
"zell":["56856","93199","95239"],
"zf friedrichshafen ag":["88038","97419"],
"ziethen":["16247","17390","23911"],
"zurich service gmbh":["50427","53285","53286","53287","53288"],
"zwickau":["08056","08058","08060","08062","08064","08066"],
"zwingenberg":["64673","69439"],
"ärztliche verrechnungsstelle büdingen":["35387","63652"]}$codes$::jsonb ->
    lower(translate(btrim(regexp_replace(normalize(place_name, NFC), '[[:space:]]+', ' ', 'g')),
                    'ÄÖÜẞ','äöüß'))
$$;
revoke all on function tnc_private.setup_postcodes(text) from public, anon, authenticated, service_role;

create or replace function tnc_private.check_first_setup()
returns trigger language plpgsql security definer set search_path = '' as $$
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
      if raw_count is null and (dimension='beds' or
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
revoke all on function tnc_private.check_first_setup() from public, anon, authenticated, service_role;

-- Validate before tnc_00_close can wait on a concurrent editor.
create trigger tnc_00_check_first_setup
before insert or update of setup_completed on public.company_setup
for each row when (new.setup_completed) execute function tnc_private.check_first_setup();
