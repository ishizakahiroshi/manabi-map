-- U2-B3 (2/2): user_school_deviations.value only takes the values the app writes.
--   department row (department_id NOT NULL): 20-80 (the input range on the detail sheet)
--   school-level sentinel row (department_id NULL): 0 (save_mine_consent / saveMineNote
--   always write 0; the row only carries consent and the school memo)
--
-- Order: ADD ... NOT VALID (new writes are checked at once), then VALIDATE in the same
-- transaction. If any existing row is outside the range, VALIDATE fails and the whole
-- migration rolls back: no constraint is left half-applied and no row is changed or
-- deleted. Count first (read only) and decide what to do with such rows before applying:
--   SELECT department_id IS NULL AS sentinel, count(*)
--   FROM public.user_school_deviations
--   WHERE NOT ((department_id IS NULL AND value = 0)
--              OR (department_id IS NOT NULL AND value BETWEEN 20 AND 80))
--   GROUP BY 1;
--
-- Idempotent: DROP CONSTRAINT IF EXISTS before ADD.
-- Rollback:
--   ALTER TABLE public.user_school_deviations DROP CONSTRAINT IF EXISTS user_school_deviations_value_range_check;
BEGIN;
SET LOCAL ROLE postgres;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

ALTER TABLE public.user_school_deviations
  DROP CONSTRAINT IF EXISTS user_school_deviations_value_range_check;
ALTER TABLE public.user_school_deviations
  ADD CONSTRAINT user_school_deviations_value_range_check
  CHECK ((department_id IS NULL AND value = 0)
         OR (department_id IS NOT NULL AND value BETWEEN 20 AND 80)) NOT VALID;
ALTER TABLE public.user_school_deviations
  VALIDATE CONSTRAINT user_school_deviations_value_range_check;
COMMIT;
