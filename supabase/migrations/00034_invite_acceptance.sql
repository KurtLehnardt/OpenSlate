-- 00034_invite_acceptance.sql
--
-- Make household invite acceptance possible from a client that only has the
-- end user's own anon-key session — i.e. the mobile app.
--
-- NOTE: not applied anywhere yet — the Supabase project was deleted.
--
-- ---------------------------------------------------------------------------
-- Why this migration exists
-- ---------------------------------------------------------------------------
--
-- 00002 shipped `Anyone can read invite by token` (`USING (true)`), which let
-- the whole `household_invites` table be read by anyone. 00011 line 25 dropped
-- it, correctly, with the comment "the invite acceptance flow already uses
-- admin client, so no replacement needed". That is true of the web app
-- (apps/web/src/app/(auth)/invite/accept/actions.ts uses `createAdminClient()`
-- in a server action) and false of the mobile app, which has no service-role
-- key and must not have one.
--
-- The result is that `apps/mobile/app/(auth)/join/[token].tsx` is dead on
-- arrival, and in two separate places:
--
--   1. The SELECT on `household_invites` returns zero rows. The remaining
--      SELECT policy is `USING (public.is_household_admin(household_id))`, and
--      an invitee is by definition not yet a member — let alone an admin — of
--      the household they are being invited to.
--
--   2. Even if the read succeeded, the INSERT into `members` is refused. The
--      `Admins can insert members` policy (00002:50-59) permits the insert only
--      for an existing admin of that household, or for the very first member of
--      an empty household. An invitee is neither.
--
-- Invite *creation* is unaffected and already works: it is admin-only and the
-- `Admins can create invites` policy permits it.
--
-- ---------------------------------------------------------------------------
-- What the client-side flow got wrong beyond RLS
-- ---------------------------------------------------------------------------
--
-- The mobile accept path was `insert into members` followed by an unchecked
-- `update household_invites set accepted_at = now()`. That is:
--
--   * Not atomic. Two taps, or a retry after a dropped response, could insert
--     the member twice or leave a member inserted against an invite that was
--     never marked consumed.
--   * Not guarded against an invite being consumed twice — the UPDATE had no
--     `accepted_at IS NULL` predicate, so a second acceptance simply re-stamped
--     the row.
--   * Not guarded against duplicate membership — there is a partial unique
--     index `members_household_user_idx (household_id, user_id) WHERE user_id
--     IS NOT NULL` (00001:46), so the second insert would have raised 23505 and
--     surfaced a raw Postgres error to the user.
--   * Missing an expiry re-check at accept time: expiry was only checked when
--     the screen loaded, so an invite that lapsed while the screen was open was
--     still accepted.
--
-- Both functions below are SECURITY DEFINER so they can see past RLS, and both
-- do their own authorisation. The security boundary is the invite token (which
-- is `unique` and unguessable) plus, for acceptance, an authenticated session.
--
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- (a) Preview an invite before accepting it
-- ---------------------------------------------------------------------------
--
-- Returns only what the join screen renders: the household it is for, its name,
-- and the role being offered. Deliberately does NOT return the invite's `email`
-- or `token`, so this is strictly narrower than the `USING (true)` policy 00011
-- removed — it exposes one row, addressed by an unguessable token, with the
-- sensitive columns projected away.
--
-- Returns zero rows (not an error) for an unknown, expired, or already-consumed
-- token, so the caller can render one "invalid or expired" state.
CREATE OR REPLACE FUNCTION public.get_household_invite(p_token text)
RETURNS TABLE (
  household_id uuid,
  household_name text,
  role text,
  expires_at timestamptz
)
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT
    i.household_id,
    h.name,
    i.role,
    i.expires_at
  FROM public.household_invites i
  JOIN public.households h ON h.id = i.household_id
  WHERE i.token = p_token
    AND i.accepted_at IS NULL
    AND i.expires_at > now()
  LIMIT 1;
$$;

-- ---------------------------------------------------------------------------
-- (b) Accept an invite, atomically
-- ---------------------------------------------------------------------------
--
-- One transaction: claim the invite row, then create the membership. Either
-- both happen or neither does.
--
-- `p_color` exists because `members.color` is `NOT NULL` (00001:40) and the
-- mobile insert omitted it entirely — that insert could never have succeeded
-- even with permissive RLS. The mobile client passes its current accent; web
-- hardcodes '#3B82F6', which is the fallback here.
--
-- The invited email is intentionally NOT required to match the accepting user's
-- email. Neither does the web flow, and invite links are routinely forwarded
-- ("join us on Skylite") or opened from a different address than the one the
-- parent typed. The token is the credential. If that is ever tightened, tighten
-- it in both apps at once.
CREATE OR REPLACE FUNCTION public.accept_household_invite(
  p_token text,
  p_name text DEFAULT NULL,
  p_color text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_invite public.household_invites%ROWTYPE;
  v_household_name text;
  v_email text;
  v_meta_name text;
  v_name text;
  v_color text;
  v_member_id uuid;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'You must be signed in to accept an invite'
      USING ERRCODE = '42501';
  END IF;

  IF p_token IS NULL OR length(btrim(p_token)) = 0 THEN
    RAISE EXCEPTION 'This invite link is not valid'
      USING ERRCODE = '22023';
  END IF;

  -- Claim the invite. FOR UPDATE serialises two devices racing on the same
  -- link; the `accepted_at IS NULL` re-check after the lock is what makes the
  -- second one lose.
  SELECT * INTO v_invite
  FROM public.household_invites
  WHERE token = p_token
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'This invite is invalid or has expired'
      USING ERRCODE = '22023';
  END IF;

  IF v_invite.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'This invite has already been used'
      USING ERRCODE = '22023';
  END IF;

  -- Re-checked here, not just at page load: an invite can lapse while the join
  -- screen sits open.
  IF v_invite.expires_at <= now() THEN
    RAISE EXCEPTION 'This invite is invalid or has expired'
      USING ERRCODE = '22023';
  END IF;

  SELECT name INTO v_household_name
  FROM public.households
  WHERE id = v_invite.household_id;

  -- Already a member: consume the invite and report success rather than
  -- tripping the unique index. Re-opening the link after a successful join —
  -- or tapping Accept twice — should land the user in the household, not on an
  -- error.
  SELECT id INTO v_member_id
  FROM public.members
  WHERE household_id = v_invite.household_id
    AND user_id = v_user_id;

  IF FOUND THEN
    UPDATE public.household_invites
    SET accepted_at = now()
    WHERE id = v_invite.id;

    RETURN jsonb_build_object(
      'household_id', v_invite.household_id,
      'household_name', v_household_name,
      'member_id', v_member_id,
      'role', v_invite.role,
      'already_member', true
    );
  END IF;

  -- Display name: caller's choice, else the signup metadata, else the local
  -- part of the email — the same ladder the web action walks.
  SELECT u.email, u.raw_user_meta_data ->> 'name'
  INTO v_email, v_meta_name
  FROM auth.users u
  WHERE u.id = v_user_id;

  v_name := NULLIF(btrim(COALESCE(p_name, '')), '');
  IF v_name IS NULL THEN
    v_name := NULLIF(btrim(COALESCE(v_meta_name, '')), '');
  END IF;
  IF v_name IS NULL AND v_email IS NOT NULL THEN
    v_name := NULLIF(split_part(v_email, '@', 1), '');
  END IF;
  v_name := COALESCE(v_name, 'New Member');

  -- `members.color` is NOT NULL. Only accept a plain hex colour so a client
  -- cannot write arbitrary text into a column the UI renders as a style value.
  v_color := btrim(COALESCE(p_color, ''));
  IF v_color !~ '^#[0-9A-Fa-f]{6}$' THEN
    v_color := '#3B82F6';
  END IF;

  INSERT INTO public.members (household_id, user_id, name, email, role, color)
  VALUES (
    v_invite.household_id,
    v_user_id,
    v_name,
    v_email,
    v_invite.role,
    v_color
  )
  RETURNING id INTO v_member_id;

  UPDATE public.household_invites
  SET accepted_at = now()
  WHERE id = v_invite.id;

  RETURN jsonb_build_object(
    'household_id', v_invite.household_id,
    'household_name', v_household_name,
    'member_id', v_member_id,
    'role', v_invite.role,
    'already_member', false
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
--
-- Same shape as 00030/00031/00032: revoke the implicit PUBLIC execute grant,
-- keep `authenticated` because the mobile app calls these with the end user's
-- own client, and never grant `anon`.
--
-- `get_household_invite` is `authenticated`-only on purpose. The join screen
-- already routes a signed-out visitor to login and back (`goToLogin` preserves
-- the token), so a preview never needs to run anonymously — and keeping `anon`
-- out means an unauthenticated scraper cannot brute-force tokens against it.
REVOKE ALL ON FUNCTION public.get_household_invite(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.accept_household_invite(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_household_invite(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.accept_household_invite(text, text, text) TO authenticated;

COMMENT ON FUNCTION public.get_household_invite(text) IS
  'Look up a pending, unexpired household invite by its token. Returns the '
  'household id/name and offered role only — never the invite email or token. '
  'Zero rows means invalid, expired, or already accepted.';
COMMENT ON FUNCTION public.accept_household_invite(text, text, text) IS
  'Atomically consume a household invite and create the caller''s membership. '
  'Idempotent for a user who is already a member. Supplies members.color, '
  'which is NOT NULL. Raises a user-safe message on an invalid, expired, or '
  'already-used token.';
