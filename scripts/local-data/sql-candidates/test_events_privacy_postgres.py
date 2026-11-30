"""Owned loopback PG regression for the events privacy migration (U3-S1, U3-B1, U2-S2).

Applies the real events migrations in order on a new isolated cluster, then the
migration under test. auth.uid()/auth.users are synthetic shims; pg_cron is not
installed here, so the schedule migration is not applied (only its SQL is read).
No real Supabase connection. Synthetic ids only.

Run: python -B test_events_privacy_postgres.py --postgres-bin <bin> --scratch <NEW dir>
"""
import argparse
from pathlib import Path
import unittest
import uuid

import test_registry_postgres as harness

MIGRATIONS = harness.ROOT / "web/supabase/migrations"
CHAIN = (
    "202607070302_v0.2.0_kpi_events.sql",
    "202608040102_events_allowlist_and_rate_limit.sql",
    "202609180103_v0.9_events_rate_limit_namespace.sql",
)
UNDER_TEST = MIGRATIONS / "202611300201_events_no_cross_day_tracking.sql"
SCHEDULE = MIGRATIONS / "202611300202_events_retention_schedule.sql"

U1 = "30000000-0000-4000-8000-000000000001"
U2 = "30000000-0000-4000-8000-000000000002"
UA = "30000000-0000-4000-8000-000000000004"
ADMIN = "30000000-0000-4000-8000-000000000009"
S1 = "10000000-0000-4000-8000-000000000001"

SHIMS = """
CREATE SCHEMA auth;
CREATE TABLE auth.users (id uuid PRIMARY KEY, is_anonymous boolean NOT NULL DEFAULT false);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth TO postgres, anon, authenticated, service_role;
GRANT ALL ON auth.users TO postgres;
GRANT EXECUTE ON FUNCTION auth.uid() TO postgres, anon, authenticated, service_role;
ALTER SCHEMA public OWNER TO postgres;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
"""

# 202608040106 narrowed the INSERT grant to these columns; replayed here without its other tables.
COLUMN_GRANTS = """
REVOKE INSERT ON public.events FROM anon, authenticated;
GRANT INSERT (event_type, user_id, school_id, props, session_id) ON public.events TO anon, authenticated;
"""


class EventsPrivacyTests(unittest.TestCase):
    cluster = None

    def setUp(self):
        self.dbname = "events_privacy_synthetic_" + uuid.uuid4().hex
        self.cluster.psql(f'CREATE DATABASE "{self.dbname}";', "postgres")
        result = self.cluster.psql(SHIMS, self.dbname)
        self.assertEqual(result.returncode, 0, result.stderr)
        for name in CHAIN:
            self.sql((MIGRATIONS / name).read_text(encoding="utf-8"))
        self.sql(COLUMN_GRANTS)
        self.sql(f"INSERT INTO auth.users VALUES ('{U1}', false), ('{U2}', false), ('{UA}', true), ('{ADMIN}', false);"
                 f"INSERT INTO public.admin_users (user_id) VALUES ('{ADMIN}');")

    def sql(self, statement, *, role=None, user=None, fails=None):
        prefix = "SET ROLE postgres;\n"
        if user is not None:
            prefix += f"SET request.jwt.claim.sub = '{user}';\n"
        if role:
            prefix += f"SET ROLE {role};\n"
        result = self.cluster.psql(prefix + statement, self.dbname)
        if fails is None:
            self.assertEqual(result.returncode, 0, result.stderr)
        else:
            self.assertNotEqual(result.returncode, 0, result.stdout)
            self.assertIn(fails, result.stderr)
        return result.stdout.strip()

    def apply(self):
        self.sql(UNDER_TEST.read_text(encoding="utf-8"))

    def backdate(self, days, where="true"):
        # Owner-only maintenance path: the trigger pins created_at to now() on insert.
        self.sql(f"UPDATE public.events SET created_at = now() - interval '{days} days' WHERE {where};")

    def insert(self, event_type="search", props="{}", session="s-1", user_id=None, *, role="anon", user=None, rows=1, fails=None):
        uid = "NULL" if user_id is None else f"'{user_id}'"
        return self.sql(
            "INSERT INTO public.events (event_type, user_id, school_id, props, session_id) "
            f"SELECT '{event_type}', {uid}, '{S1}', '{props}'::jsonb, '{session}' FROM generate_series(1, {rows});",
            role=role, user=user, fails=fails)

    # --- U3-B1 / U3-S1: no account link in the raw rows --------------------------------

    def test_signed_in_rows_are_stored_without_the_account_id(self):
        self.apply()
        self.insert(user_id=U1, role="authenticated", user=U1)
        self.insert(role="authenticated", user=U2)
        self.assertEqual(self.sql("SELECT count(*) FROM public.events WHERE user_id IS NOT NULL;"), "0")
        self.assertEqual(self.sql("SELECT count(*) FROM public.events;"), "2")

    def test_a_claimed_user_id_is_never_stored(self):
        self.apply()
        self.insert(user_id=U2, role="authenticated", user=U1)
        self.insert(user_id=U2, role="anon")
        self.assertEqual(self.sql("SELECT count(*) FROM public.events WHERE user_id IS NOT NULL;"), "0")

    def test_existing_rows_lose_account_link_and_session_ids_differ_across_days(self):
        self.insert(role="authenticated", user=U1, session="persistent-1")
        self.backdate(1)
        self.insert(role="authenticated", user=U1, session="persistent-1")
        self.insert(role="anon", session="persistent-2")
        self.assertEqual(self.sql("SELECT count(*) FROM public.events WHERE user_id IS NOT NULL;"), "2")
        self.apply()
        self.assertEqual(self.sql("SELECT count(*) FROM public.events WHERE user_id IS NOT NULL;"), "0")
        self.assertEqual(self.sql("SELECT count(*) FROM public.events WHERE session_id LIKE 'persistent-%';"), "0")
        self.assertEqual(self.sql("SELECT count(DISTINCT session_id) FROM public.events;"), "3")
        # Same-day distinct counts are preserved.
        self.assertEqual(self.sql("SELECT count(DISTINCT session_id) FROM public.events WHERE created_at > now() - interval '1 hour';"), "2")

    # --- rate limits keep working without the user_id column ---------------------------

    def test_per_user_limit_still_applies_and_is_per_user(self):
        self.apply()
        self.insert(role="authenticated", user=U1, rows=30)
        self.insert(role="authenticated", user=U1, fails="events rate limit exceeded")
        self.insert(role="authenticated", user=U2)

    def test_anonymous_global_ceiling_still_applies(self):
        self.apply()
        self.insert(role="anon", rows=1999)
        self.insert(role="authenticated", user=UA)
        self.insert(role="anon", fails="anonymous events global rate limit exceeded")
        self.insert(role="authenticated", user=UA, fails="anonymous events global rate limit exceeded")
        # Signed-in (non-anonymous) accounts are only limited per user.
        self.insert(role="authenticated", user=U1)

    def test_rate_counters_are_short_lived_and_closed_to_clients(self):
        self.apply()
        self.insert(role="authenticated", user=U1)
        self.sql("UPDATE public.events_rate_counters SET window_start = window_start - interval '5 minutes';")
        self.insert(role="anon")
        self.assertEqual(self.sql("SELECT count(*) FROM public.events_rate_counters WHERE window_start < date_trunc('minute', now()) - interval '1 minute';"), "0")
        for role in ("anon", "authenticated"):
            self.sql("SELECT * FROM public.events_rate_counters;", role=role, user=U1, fails="permission denied")
            self.sql("SELECT * FROM public.events_daily_counts;", role=role, user=U1, fails="permission denied")
        self.assertEqual(self.sql("SELECT count(*) FROM information_schema.columns WHERE table_name = 'events_rate_counters' AND data_type = 'uuid';"), "0")

    # --- U2-S2: props allowlist and size, retention -------------------------------------

    def test_props_only_accept_the_app_keys_and_small_scalar_values(self):
        self.apply()
        self.insert("search", '{"prefecture": "tokyo", "result_count": 3, "source": "postal", "via": "google-ads"}')
        self.insert("ad_click", '{"ad_slot": "a", "placement": "b", "prefecture": "tokyo"}')
        self.insert("compare_view", '{"count": 2}')
        self.insert("detail_open", '{}')
        self.insert("search", '{"unknown": "x"}', fails="events_props_allowlist")
        self.insert("compare_view", '{"prefecture": "tokyo"}', fails="events_props_allowlist")
        self.insert("search", '{"source": {"nested": 1}}', fails="events_props_allowlist")
        # Arrays are not scalars, even when they hold only scalars or nothing.
        self.insert("search", '{"source": ["x"]}', fails="events_props_allowlist")
        self.insert("search", '{"source": []}', fails="events_props_allowlist")
        self.insert("search", '{"source": [["x"]]}', fails="events_props_allowlist")
        self.insert("search", '{"result_count": 3, "via": [1, 2]}', fails="events_props_allowlist")
        self.insert("search", '{"source": "' + "x" * 600 + '"}', fails="events_props_small")

    def test_purge_rolls_finished_days_into_counts_and_drops_old_raw_rows(self):
        self.apply()
        self.insert(session="old-a", rows=2)
        self.insert(session="old-b")
        self.backdate(10)
        self.insert(session="recent-a")
        self.backdate(2, "created_at > now() - interval '1 hour'")
        self.insert(session="today-a")
        self.sql("SELECT public.purge_expired_events();")
        self.assertEqual(self.sql("SELECT count(*) FROM public.events WHERE created_at < now() - interval '9 days';"), "0")
        self.assertEqual(self.sql("SELECT count(*) FROM public.events;"), "2")
        self.assertEqual(self.sql("SELECT string_agg(event_count || '/' || unique_sessions, ',' ORDER BY day) FROM public.events_daily_counts;"), "3/2,1/1")
        # The admin view keeps old days from the counts and live days from raw, without double counting.
        self.assertEqual(self.sql("SELECT string_agg(event_count || '/' || unique_sessions || '/' || coalesce(unique_users::text, '-'), ',' ORDER BY day) FROM public.events_summary_daily;",
                                  role="authenticated", user=ADMIN), "3/2/-,1/1/-,1/1/-")
        self.assertEqual(self.sql("SELECT count(*) FROM public.events_summary_daily;", role="authenticated", user=U1), "0")
        # Idempotent.
        self.sql("SELECT public.purge_expired_events();")
        self.assertEqual(self.sql("SELECT sum(event_count) FROM public.events_daily_counts;"), "4")

    def test_purge_is_not_callable_by_clients(self):
        self.apply()
        for role in ("anon", "authenticated"):
            self.sql("SELECT public.purge_expired_events();", role=role, user=U1, fails="permission denied")

    def test_schedule_migration_calls_the_purge_daily(self):
        text = SCHEDULE.read_text(encoding="utf-8")
        self.assertIn("pg_cron", text)
        self.assertIn("public.purge_expired_events()", text)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--postgres-bin", type=Path, required=True)
    parser.add_argument("--scratch", type=Path, required=True)
    args = parser.parse_args()
    cluster = harness.Cluster(args.postgres_bin, args.scratch)
    EventsPrivacyTests.cluster = cluster
    try:
        cluster.start()
        setup = ("CREATE ROLE postgres NOLOGIN NOSUPERUSER CREATEDB CREATEROLE BYPASSRLS;"
                 "CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;"
                 "GRANT anon, authenticated, service_role TO postgres;")
        result = cluster.psql(setup, "postgres")
        if result.returncode:
            raise RuntimeError("synthetic role setup failed")
        result = unittest.TextTestRunner(verbosity=2).run(
            unittest.defaultTestLoader.loadTestsFromTestCase(EventsPrivacyTests))
        return 0 if result.wasSuccessful() else 1
    finally:
        cluster.stop()


if __name__ == "__main__":
    raise SystemExit(main())
