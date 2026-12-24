-- user_school_deviations.value keeps one decimal place (58.7), as mock exam results do.
-- The column was integer, so the screen had to cut 58.7 down to 58.
--
-- Existing rows: integer -> numeric keeps every value as it is (58 stays 58, not 58.0).
-- The column has no fixed scale on purpose: numeric(4,1) would print 58 as 58.0 and
-- change school_submission_fingerprint for requests that are already in the queue.
-- The one-decimal limit is a CHECK instead. The 20-80 / sentinel 0 range check
-- (202611300302) stays; ALTER TYPE rebuilds it for the new type.
--
-- get_school_deviation_submissions returned min/max as integer. A return type cannot be
-- changed by CREATE OR REPLACE, so the function is dropped and created again with
-- numeric min/max. Body, admin check, threshold, ordering and ACL are those of 202611300301.
--
-- Apply this before serving the screen that sends decimals: the old column rejects them.
-- Idempotent: re-running keeps the same type, constraint and function.
-- Rollback: only while no decimal is stored (integer would round it):
--   DROP the constraint below, ALTER COLUMN value TYPE integer, then drop the function and
--   re-run 202611300301.
BEGIN;
SET LOCAL ROLE postgres;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

ALTER TABLE public.user_school_deviations
  DROP CONSTRAINT IF EXISTS user_school_deviations_value_one_decimal_check;
ALTER TABLE public.user_school_deviations
  ALTER COLUMN value TYPE numeric;
ALTER TABLE public.user_school_deviations
  ADD CONSTRAINT user_school_deviations_value_one_decimal_check
  CHECK (value = round(value, 1));

DROP FUNCTION IF EXISTS public.get_school_deviation_submissions(uuid,integer);
CREATE FUNCTION public.get_school_deviation_submissions(p_school_id uuid DEFAULT NULL,p_threshold integer DEFAULT 5)
RETURNS TABLE(school_id uuid,department_id uuid,submission_count integer,avg_value numeric,median_value numeric,
  min_value numeric,max_value numeric,latest_submission_at timestamptz,submission_fingerprint text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' AS $$
BEGIN
  PERFORM public.require_school_change_admin();
  RETURN QUERY SELECT d.school_id,d.id,count(DISTINCT u.user_id)::integer,round(avg(u.value)::numeric,1),
    percentile_cont(0.5) WITHIN GROUP(ORDER BY u.value)::numeric,min(u.value),max(u.value),max(u.updated_at),
    public.school_submission_fingerprint(d.id)
    FROM public.user_school_deviations u JOIN public.department_id_registry d
      ON d.id=u.department_id AND d.school_id=u.school_id
    WHERE u.visibility='submit_to_manabi' AND u.value BETWEEN 20 AND 80
      AND (p_school_id IS NULL OR d.school_id=p_school_id)
    GROUP BY d.school_id,d.id HAVING count(DISTINCT u.user_id)>=greatest(coalesce(p_threshold,5),1)
    ORDER BY count(DISTINCT u.user_id) DESC,max(u.updated_at) DESC;
END;
$$;

REVOKE ALL ON FUNCTION public.get_school_deviation_submissions(uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.get_school_deviation_submissions(uuid,integer) TO authenticated;
COMMIT;
