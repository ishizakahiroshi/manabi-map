"""Owned loopback PG regression for the personal deviation value range (U2-B3).

Builds the same synthetic fixture as the school change queue test (actual
baseline tables/RLS, registry and queue migrations), then applies the two
migrations under test (and, in one test, the later one that lets the value keep
one decimal). auth.uid()/auth.users are synthetic shims. No real Supabase
connection. Synthetic ids only.

Run: python -B test_user_deviation_value_range_postgres.py --postgres-bin <bin> --scratch <NEW dir>
"""
import argparse
from pathlib import Path
import unittest

import test_registry_postgres as harness
from test_live_school_queue_postgres import LiveSchoolQueueTests

S1, D1, U1, U2, U3 = harness.S1, harness.D1, harness.U1, harness.U2, harness.U3
MIGRATIONS = harness.ROOT / "web/supabase/migrations"
GUARD = MIGRATIONS / "202611300301_deviation_submissions_value_range.sql"
CHECK = MIGRATIONS / "202611300302_user_deviation_value_check.sql"
CONSTRAINT = "user_school_deviations_value_range_check"
DECIMAL = MIGRATIONS / "202612250101_user_deviation_one_decimal.sql"
DECIMAL_CONSTRAINT = "user_school_deviations_value_one_decimal_check"


class DeviationValueRangeTests(unittest.TestCase):
    cluster = None
    sql = LiveSchoolQueueTests.sql
    setUp = LiveSchoolQueueTests.setUp

    def insert(self, user, department, value, *, fails=None):
        dept = "NULL" if department is None else f"'{department}'"
        return self.sql("INSERT INTO public.user_school_deviations (user_id,school_id,department_id,value) "
                        f"VALUES ('{user}','{S1}',{dept},{value});", role="authenticated", user=user, fails=fails)

    def submissions(self):
        return self.sql(f"SELECT submission_count||'/'||min_value||'/'||max_value "
                        f"FROM public.get_school_deviation_submissions('{S1}',1);", role="authenticated", user=U3)

    def constraint_state(self):
        return self.sql("SELECT coalesce((SELECT convalidated::text FROM pg_constraint "
                        "WHERE conrelid='public.user_school_deviations'::regclass "
                        f"AND conname='{CONSTRAINT}'),'missing');")

    def test_admin_aggregate_ignores_out_of_range_submissions(self):
        # Rows written before the table constraint (direct PostgREST insert) still exist.
        self.insert(U2, D1, 2147483647)
        for user in (U1, U2):
            self.sql(f"SELECT public.save_mine_consent('{S1}',true);", role="authenticated", user=user)
        self.assertEqual(self.submissions(), "2/50/2147483647")
        self.sql(GUARD.read_text(encoding="utf-8"))
        self.assertEqual(self.submissions(), "1/50/50")
        # Still admin-only after the replacement.
        self.sql(f"SELECT * FROM public.get_school_deviation_submissions('{S1}',1);",
                 role="authenticated", user=U1, fails="admin")
        self.sql(f"SELECT * FROM public.get_school_deviation_submissions('{S1}',1);",
                 role="anon", fails="permission denied")

    def test_table_rejects_out_of_range_and_keeps_sentinel_and_consent(self):
        self.sql(GUARD.read_text(encoding="utf-8"))
        self.sql(CHECK.read_text(encoding="utf-8"))
        self.assertEqual(self.constraint_state(), "true")
        for department, value in ((D1, 2147483647), (D1, 81), (D1, 19), (D1, 0), (None, 5), (None, 50)):
            with self.subTest(department=department, value=value):
                self.insert(U2, department, value, fails=CONSTRAINT)
        for value in (20, 80):
            with self.subTest(value=value):
                self.insert(U2, D1, value)
                self.sql(f"DELETE FROM public.user_school_deviations WHERE user_id='{U2}' AND department_id='{D1}';",
                         role="authenticated", user=U2)
        # The school-level sentinel row (department NULL, value 0) keeps working.
        self.insert(U2, None, 0)
        self.sql(f"UPDATE public.user_school_deviations SET value=81 WHERE user_id='{U1}' AND department_id='{D1}';",
                 role="authenticated", user=U1, fails=CONSTRAINT)
        self.sql(f"SELECT public.save_mine_consent('{S1}',true);", role="authenticated", user=U1)
        self.sql(f"SELECT public.save_mine_consent('{S1}',false);", role="authenticated", user=U1)
        self.assertEqual(self.sql(f"SELECT department_id IS NULL, value, visibility FROM public.user_school_deviations "
                                  f"WHERE user_id='{U1}' ORDER BY department_id NULLS FIRST;"),
                         "t|0|private\nf|50|private")

    def test_check_migration_stops_without_change_when_existing_rows_are_out_of_range(self):
        self.insert(U2, D1, 2147483647)
        self.sql(CHECK.read_text(encoding="utf-8"), fails=CONSTRAINT)
        self.assertEqual(self.constraint_state(), "missing")
        self.assertEqual(self.sql(f"SELECT value FROM public.user_school_deviations WHERE user_id='{U2}';"), "2147483647")

    def test_one_decimal_is_kept_and_existing_integers_read_back_unchanged(self):
        self.sql(GUARD.read_text(encoding="utf-8"))
        self.sql(CHECK.read_text(encoding="utf-8"))
        self.sql(f"SELECT public.save_mine_consent('{S1}',true);", role="authenticated", user=U1)
        rows = f"SELECT department_id IS NULL, value, note FROM public.user_school_deviations WHERE user_id='{U1}' ORDER BY 1;"
        fingerprint = f"SELECT public.school_submission_fingerprint('{D1}');"
        # The consent call above touched updated_at; the migration must not change anything after it.
        before = (self.sql(rows), self.sql(fingerprint))
        # Before: the integer column cannot hold what the screen sends (PostgREST casts the JSON text).
        self.sql("SELECT '58.7'::integer;", fails="invalid input syntax for type integer")
        for _ in range(2):  # idempotent
            self.sql(DECIMAL.read_text(encoding="utf-8"))
            self.assertEqual((self.sql(rows), self.sql(fingerprint)), before)
        self.assertEqual(self.constraint_state(), "true")

        self.insert(U2, D1, "58.7")
        self.sql(f"SELECT public.save_mine_consent('{S1}',true);", role="authenticated", user=U2)
        self.assertEqual(self.sql(f"SELECT to_json(value) FROM public.user_school_deviations "
                                  f"WHERE user_id='{U2}' AND department_id='{D1}';", role="authenticated", user=U2), "58.7")
        self.assertEqual(self.submissions(), "2/50/58.7")
        for value, constraint in (("58.75", DECIMAL_CONSTRAINT), ("80.1", CONSTRAINT), ("19.9", CONSTRAINT)):
            with self.subTest(value=value):
                self.insert(U3, D1, value, fails=constraint)
        # Still admin-only after the function was created again.
        self.sql(f"SELECT * FROM public.get_school_deviation_submissions('{S1}',1);",
                 role="authenticated", user=U1, fails="admin")
        self.sql(f"SELECT * FROM public.get_school_deviation_submissions('{S1}',1);",
                 role="anon", fails="permission denied")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--postgres-bin", type=Path, required=True)
    parser.add_argument("--scratch", type=Path, required=True)
    args = parser.parse_args()
    cluster = harness.Cluster(args.postgres_bin, args.scratch)
    DeviationValueRangeTests.cluster = cluster
    try:
        cluster.start()
        result = cluster.psql("CREATE ROLE postgres NOLOGIN NOSUPERUSER CREATEDB CREATEROLE BYPASSRLS;", "postgres")
        if result.returncode: raise RuntimeError("synthetic migration owner setup failed")
        result = unittest.TextTestRunner(verbosity=2).run(
            unittest.defaultTestLoader.loadTestsFromTestCase(DeviationValueRangeTests))
        return 0 if result.wasSuccessful() else 1
    finally:
        cluster.stop()


if __name__ == "__main__":
    raise SystemExit(main())
