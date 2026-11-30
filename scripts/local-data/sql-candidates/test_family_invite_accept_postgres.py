"""Owned loopback PG regression: reopening an accepted family invite link (U2-B2).

The confirmation RPC (preview_family_invite) already answers for a member who
reopens the link they accepted. This checks that accept_family_invite returns
the same group for that member instead of failing, and that every other caller
is still rejected. The current accept_family_invite body is copied verbatim
from 202608040105 before the migration under test is applied.

Synthetic auth/users and ids only. No real Supabase connection.
Run: python -B test_family_invite_accept_postgres.py --postgres-bin <bin> --scratch <NEW dir>
"""
import argparse
from pathlib import Path
import re
import unittest

import test_registry_postgres as harness
from test_live_registry_postgres import LiveRegistryTests

MIGRATIONS = harness.ROOT / "web/supabase/migrations"
CURRENT = MIGRATIONS / "202608040105_v0.5_audit_c2_family_authz.sql"
MIGRATION = MIGRATIONS / "202611300401_family_invite_accept_reopened_link.sql"
GROUP, U1, U2, U3, UA = harness.GROUP, harness.U1, harness.U2, harness.U3, harness.UA
OTHER_GROUP = "40000000-0000-4000-8000-000000000002"
FRESH = "50000000-0000-4000-8000-000000000001"
EXPIRED = "50000000-0000-4000-8000-000000000002"


def current_accept_function():
    text = CURRENT.read_text(encoding="utf-8")
    # Line-anchored: the file also quotes the function in its rollback comment.
    match = re.search(r"^create or replace function public\.accept_family_invite\(p_token uuid\)\n.*?\n\$\$;", text, re.S | re.M)
    if not match:
        raise RuntimeError("missing current accept_family_invite")
    return match.group() + "\nrevoke all on function public.accept_family_invite(uuid) from public, anon, authenticated;" \
                           "\ngrant execute on function public.accept_family_invite(uuid) to authenticated;"


class FamilyInviteAcceptTests(unittest.TestCase):
    cluster = None
    sql = LiveRegistryTests.sql

    def setUp(self):
        harness.SyntheticPostgresTests.setUp(self)
        self.sql(current_accept_function())

    def apply(self):
        self.sql(MIGRATION.read_text(encoding="utf-8"))

    def token_of(self, user):
        return self.sql(f"SELECT invite_token FROM public.family_members WHERE user_id='{user}';")

    def accept(self, token, *, user, role="authenticated", fails=None):
        return self.sql(f"SELECT public.accept_family_invite('{token}');", role=role, user=user, fails=fails)

    def members(self):
        return self.sql("SELECT coalesce(string_agg(concat_ws('|',group_id,user_id,status,invite_token,accepted_at,expires_at),"
                        "',' ORDER BY invite_token),'') FROM public.family_members;")

    def test_reopened_link_fails_before_and_returns_the_group_after_without_changes(self):
        token = self.token_of(U2)
        self.accept(token, user=U2, fails="invitation already used")
        self.apply()
        before = self.members()
        self.assertEqual(self.accept(token, user=U2), GROUP)
        self.assertEqual(self.members(), before)

    def test_other_callers_are_still_rejected(self):
        self.apply()
        token = self.token_of(U2)
        # A member of a different group with someone else's accepted link.
        self.sql(f"INSERT INTO public.family_members (group_id,user_id,status) VALUES ('{OTHER_GROUP}','{U3}','active');")
        before = self.members()
        self.accept(token, user=U3, fails="invitation already used")
        self.accept(token, user=UA, fails="anonymous users")
        self.accept(token, user=None, fails="authentication required")
        self.accept(token, user=U2, role="anon", fails="permission denied")
        self.accept(FRESH, user=U2, fails="invalid invitation")
        self.assertEqual(self.members(), before)
        # A removed member (remove_family_member deletes the row) is not let back in by an old link.
        self.sql(f"DELETE FROM public.family_members WHERE user_id='{U1}';")
        before = self.members()
        self.accept(token, user=U1, fails="invitation already used")
        self.assertEqual(self.members(), before)

    def test_fresh_invite_still_joins_once_and_expired_invite_is_rejected(self):
        self.apply()
        self.sql(f"INSERT INTO public.family_members (group_id,status,invite_token,expires_at) VALUES "
                 f"('{GROUP}','invited','{FRESH}',now()+interval '7 days'),"
                 f"('{GROUP}','invited','{EXPIRED}',now()-interval '1 second');")
        self.assertEqual(self.accept(FRESH, user=U3), GROUP)
        self.assertEqual(self.sql(f"SELECT user_id||'|'||status||'|'||(expires_at IS NULL) FROM public.family_members "
                                  f"WHERE invite_token='{FRESH}';"), f"{U3}|active|true")
        before = self.members()
        self.assertEqual(self.accept(FRESH, user=U3), GROUP)
        self.assertEqual(self.members(), before)
        self.accept(EXPIRED, user=U3, fails="invitation expired")
        # U2 is an active member of GROUP, so U3's accepted link resolves to the same group for U2 as well
        # (the same rule as the confirmation RPC); it changes no row.
        self.assertEqual(self.accept(FRESH, user=U2), GROUP)
        self.assertEqual(self.members(), before)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--postgres-bin", type=Path, required=True)
    parser.add_argument("--scratch", type=Path, required=True)
    args = parser.parse_args()
    cluster = harness.Cluster(args.postgres_bin, args.scratch)
    FamilyInviteAcceptTests.cluster = cluster
    try:
        cluster.start()
        result = cluster.psql("CREATE ROLE postgres NOLOGIN NOSUPERUSER CREATEDB CREATEROLE BYPASSRLS;", "postgres")
        if result.returncode: raise RuntimeError("synthetic owner setup failed")
        result = unittest.TextTestRunner(verbosity=2).run(
            unittest.defaultTestLoader.loadTestsFromTestCase(FamilyInviteAcceptTests))
        return 0 if result.wasSuccessful() else 1
    finally:
        cluster.stop()


if __name__ == "__main__":
    raise SystemExit(main())
