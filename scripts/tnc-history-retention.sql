-- TNC operational task, run as the database owner with pg_cron enabled (GMT).
-- The named job is updated in place. 22:00 and 23:00 UTC cover both Berlin
-- midnights. The same cutoff on repeat runs also catches late backdated imports.
SELECT cron.schedule('tnc-history-14-months', '0 22,23 * * *', $job$
DO $retention$
DECLARE
  cutoff_date constant date := (date_trunc('month', transaction_timestamp() AT TIME ZONE 'Europe/Berlin') - interval '13 months')::date;
  cutoff constant timestamptz := cutoff_date::timestamp AT TIME ZONE 'Europe/Berlin';
BEGIN
  PERFORM set_config('lock_timeout', '5s', true);

  -- One atomic sweep. Exclude concurrent edits while choosing the opening balances.
  LOCK TABLE public.readings, public.closure_periods IN SHARE ROW EXCLUSIVE MODE;

  PERFORM tnc_private.close_and_expire_months();

  DELETE FROM public.closure_periods c
  USING public.readings a, public.readings b
  WHERE c.closed_reading_id = a.id AND c.reopened_reading_id = b.id
    AND a.recorded_at < cutoff AND b.recorded_at < cutoff;

  -- Retain the latest pre-cutoff sample per branch and meter or article.
  -- If two different values share its timestamp, keep the conflict visible to validation.
  WITH expired AS (
    SELECT r.id,
      max(r.recorded_at) OVER w AS latest, r.recorded_at,
      row_number() OVER (PARTITION BY r.branch_id, r.reading_type, r.material_id,
          r.recorded_at, r.value, r.unit ORDER BY r.created_at DESC NULLS LAST, r.id DESC) AS duplicate_no
    FROM public.readings r
    WHERE r.recorded_at < cutoff
    WINDOW w AS (PARTITION BY r.branch_id, r.reading_type, r.material_id)
  ), endpoints AS (
    SELECT closed_reading_id AS id FROM public.closure_periods
    UNION SELECT reopened_reading_id FROM public.closure_periods
  )
  DELETE FROM public.readings r USING expired e
   WHERE r.id = e.id AND (e.recorded_at < e.latest OR e.duplicate_no > 1)
     AND NOT EXISTS (SELECT 1 FROM endpoints p WHERE p.id = r.id);

  -- Carry only the measurements, not historical notes or photo links.
  UPDATE public.readings SET note = NULL, photo_path = NULL
   WHERE recorded_at < cutoff AND (note IS NOT NULL OR photo_path IS NOT NULL);

  DELETE FROM public.purchases WHERE purchased_on < cutoff_date;
  DELETE FROM public.order_plans WHERE status = 'erledigt' AND window_end < cutoff_date;
END
$retention$;
$job$);
