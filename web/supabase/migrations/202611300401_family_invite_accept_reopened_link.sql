-- U2-B2: a family member who reopens the invite link they already accepted gets
-- the group back from accept_family_invite instead of 'invitation already used'.
--
-- Why: preview_family_invite (202609180101) shows the confirmation screen for an
-- accepted link when the caller is already an active member of that group, and
-- its comment says accept succeeds idempotently in that case. accept_family_invite
-- (202608040105) still raised for every non-invited row, so pressing "join" on that
-- screen always ended in the error screen. This adds the same condition to accept.
--
-- Unchanged: the sign-in and anonymous checks, the invalid / expired errors, the
-- 'invited' path (join, or drop the spare invite row when already a member), and
-- the signature. The new branch writes nothing: it only returns the group id when
-- the caller is already an active member. Anyone else with an accepted link still
-- gets 'invitation already used', so a link cannot be reused to join.
-- ACL: CREATE OR REPLACE keeps the existing grants; the two statements from
-- 202608040105 are restated below and change nothing.
--
-- Idempotent: CREATE OR REPLACE + REVOKE/GRANT.
-- Rollback: re-run the accept_family_invite body from 202608040105 as CREATE OR REPLACE
-- (drop the active-member branch inside "if v_status <> 'invited'").
BEGIN;
SET LOCAL ROLE postgres;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE OR REPLACE FUNCTION public.accept_family_invite(p_token uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
declare
  v_uid uuid := auth.uid();
  v_group_id uuid;
  v_status text;
  v_expires_at timestamptz;
begin
  if v_uid is null then
    raise exception 'authentication required';
  end if;
  if coalesce((select u.is_anonymous from auth.users u where u.id = v_uid), true) then
    raise exception 'anonymous users cannot use family sharing';
  end if;

  select group_id, status, expires_at
    into v_group_id, v_status, v_expires_at
  from public.family_members
  where invite_token = p_token
  for update;

  if v_group_id is null then
    raise exception 'invalid invitation';
  end if;
  if v_status <> 'invited' then
    -- Same rule as preview_family_invite: an accepted link opened again by an
    -- active member of that group is already done. Nothing is written.
    if exists (
      select 1 from public.family_members
      where group_id = v_group_id and user_id = v_uid and status = 'active'
    ) then
      return v_group_id;
    end if;
    raise exception 'invitation already used';
  end if;
  if v_expires_at is null or v_expires_at <= now() then
    raise exception 'invitation expired';
  end if;

  if exists (
    select 1 from public.family_members
    where group_id = v_group_id and user_id = v_uid
  ) then
    delete from public.family_members
    where invite_token = p_token and status = 'invited' and user_id is null;
    return v_group_id;
  end if;

  update public.family_members
  set user_id = v_uid,
      status = 'active',
      accepted_at = now(),
      expires_at = null
  where invite_token = p_token;

  return v_group_id;
end;
$$;

REVOKE ALL ON FUNCTION public.accept_family_invite(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.accept_family_invite(uuid) TO authenticated;
COMMIT;
