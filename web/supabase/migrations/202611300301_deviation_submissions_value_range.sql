-- U2-B3 (1/2): the admin aggregate of personal deviation submissions only counts
-- values in the range the app accepts (20-80, the same range as admin corrections).
--
-- Why: get_school_deviation_submissions averaged every submitted row. The app only
-- writes 20-80 for department rows, but a row written outside the app could carry any
-- integer and skew avg/min/max. This keeps the aggregate correct even for rows that
-- already exist, without touching them. The table constraint is the next migration
-- (202611300302), kept separate so this guard still lands if that one has to wait.
--
-- Unchanged: signature, return columns, admin check, threshold, ordering, ACL
-- (CREATE OR REPLACE keeps the grants; they are restated below). The consent
-- fingerprint (school_submission_fingerprint) is not changed.
--
-- Idempotent: CREATE OR REPLACE + REVOKE/GRANT.
-- Rollback: re-run the CREATE FUNCTION body from 202609280102 as CREATE OR REPLACE
-- (drop the "u.value BETWEEN 20 AND 80" condition).
BEGIN;
SET LOCAL ROLE postgres;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE OR REPLACE FUNCTION public.get_school_deviation_submissions(p_school_id uuid DEFAULT NULL,p_threshold integer DEFAULT 5)
RETURNS TABLE(school_id uuid,department_id uuid,submission_count integer,avg_value numeric,median_value numeric,
  min_value integer,max_value integer,latest_submission_at timestamptz,submission_fingerprint text)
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
