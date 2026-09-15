-- 00032_mobile_push_and_parental_pin.sql
--
-- (a) Make push_subscriptions usable from mobile.
-- (b) Add the parental-lock PIN RPCs the mobile app has always called but that
--     no migration ever created.
--
-- NOTE: not applied anywhere yet — the Supabase project was deleted.

-- ---------------------------------------------------------------------------
-- (a) push_subscriptions
-- ---------------------------------------------------------------------------

-- 00008 created p256dh/auth as NOT NULL for the Web Push contract. Mobile
-- subscriptions carry an Expo token instead and have no key pair, so a mobile
-- insert failed with 23502 even before the missing unique constraint bit.
ALTER TABLE public.push_subscriptions ALTER COLUMN p256dh DROP NOT NULL;
ALTER TABLE public.push_subscriptions ALTER COLUMN auth DROP NOT NULL;

-- A device must have at most one subscription per member+platform.
--
-- This is a PARTIAL index on purpose: web push legitimately stores one row per
-- browser endpoint (see apps/web/.../notifications/actions.ts, which upserts
-- with onConflict: 'endpoint'), so a full UNIQUE (member_id, platform) would
-- cap every member at a single browser.
--
-- PostgREST cannot emit `ON CONFLICT (...) WHERE ...`, so it cannot infer a
-- partial index; `hooks/usePushRegistration.ts` therefore performs an explicit
-- update-then-insert rather than `.upsert({ onConflict: 'member_id,platform' })`,
-- which was raising 42P10. The index is the backstop against two devices racing.
CREATE UNIQUE INDEX IF NOT EXISTS push_subscriptions_member_platform_key
  ON public.push_subscriptions (member_id, platform)
  WHERE platform IN ('ios', 'android');

-- Members may remove their own device registrations (sign-out / device list).
DROP POLICY IF EXISTS "Members can delete push subscriptions in their households"
  ON public.push_subscriptions;
CREATE POLICY "Members can delete push subscriptions in their households"
  ON public.push_subscriptions FOR DELETE
  USING (household_id IN (SELECT public.get_user_household_ids()));

-- ---------------------------------------------------------------------------
-- (b) Parental lock PIN — server-side verification
-- ---------------------------------------------------------------------------
--
-- `components/ParentalLock.tsx` has always called `verify_parental_pin`, which
-- existed in no migration: the RPC errored every time, the component reported
-- "Incorrect PIN", and every admin-gated action was permanently blocked.
--
-- The web app (apps/web/src/lib/pin.ts) verifies client-side with PBKDF2,
-- which means the hash *and* the salt are shipped to the browser. That was
-- flagged by a security audit and is not replicated here: the PIN is compared
-- inside the database and neither hash nor salt ever leaves it.
--
-- Storage format changes from PBKDF2(hex hash + separate hex salt) to a
-- pgcrypto bcrypt digest, which is self-salting, so `parental_lock_pin_salt`
-- is no longer used by these functions. PINs stored in the old format cannot
-- be verified server-side (pgcrypto exposes no PBKDF2) and must be re-set via
-- `set_parental_pin`.

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- Verify a PIN for a household the caller belongs to.
--
-- Returns true when the household has no PIN configured, matching the web
-- app's "lock is enabled only when a hash exists" semantics
-- (parental-lock-provider.tsx: `const isEnabled = !!household.parental_lock_pin_hash`).
CREATE OR REPLACE FUNCTION public.verify_parental_pin(
  p_household_id uuid,
  p_pin text
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_hash text;
BEGIN
  IF p_household_id IS NULL OR p_pin IS NULL OR length(p_pin) = 0 THEN
    RETURN false;
  END IF;

  -- The caller must be a member of the household they are unlocking.
  -- SECURITY DEFINER bypasses RLS, so this check is what scopes the function.
  IF NOT EXISTS (
    SELECT 1 FROM public.members
    WHERE household_id = p_household_id
      AND user_id = auth.uid()
  ) THEN
    RETURN false;
  END IF;

  SELECT parental_lock_pin_hash INTO v_hash
  FROM public.households
  WHERE id = p_household_id;

  -- No PIN configured: the lock is off.
  IF v_hash IS NULL OR length(v_hash) = 0 THEN
    RETURN true;
  END IF;

  -- Only bcrypt digests can be verified in-database.
  IF left(v_hash, 4) NOT IN ('$2a$', '$2b$', '$2y$') THEN
    RAISE EXCEPTION
      'Parental PIN is stored in a legacy format and must be re-set'
      USING ERRCODE = '22023';
  END IF;

  RETURN extensions.crypt(p_pin, v_hash) = v_hash;
END;
$$;

-- Set (or clear, with a NULL pin) the household PIN. Admin-only.
CREATE OR REPLACE FUNCTION public.set_parental_pin(
  p_household_id uuid,
  p_pin text
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT public.is_household_admin(p_household_id) THEN
    RETURN false;
  END IF;

  IF p_pin IS NULL OR length(p_pin) = 0 THEN
    UPDATE public.households
    SET parental_lock_pin_hash = NULL,
        parental_lock_pin_salt = NULL
    WHERE id = p_household_id;
    RETURN true;
  END IF;

  IF length(p_pin) < 4 THEN
    RAISE EXCEPTION 'PIN must be at least 4 characters' USING ERRCODE = '22023';
  END IF;

  UPDATE public.households
  SET parental_lock_pin_hash = extensions.crypt(p_pin, extensions.gen_salt('bf', 10)),
      parental_lock_pin_salt = NULL
  WHERE id = p_household_id;

  RETURN true;
END;
$$;

-- Neither function may be reachable without a session.
--
-- `authenticated` keeps EXECUTE on purpose: both are called from the mobile
-- app with the end user's own anon-key client (components/ParentalLock.tsx),
-- so a blanket revoke would break the feature exactly the way it is broken
-- today. The security boundary is the in-function ownership guard — membership
-- for verify, `is_household_admin` for set — evaluated against `auth.uid()`,
-- not the grant. Neither function returns the hash, and neither is callable by
-- `anon`.
REVOKE ALL ON FUNCTION public.verify_parental_pin(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_parental_pin(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.verify_parental_pin(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_parental_pin(uuid, text) TO authenticated;

COMMENT ON FUNCTION public.verify_parental_pin(uuid, text) IS
  'Server-side parental PIN check. The hash never leaves the database. '
  'Caller must be a member of p_household_id. Returns true when no PIN is set.';
COMMENT ON FUNCTION public.set_parental_pin(uuid, text) IS
  'Stores a bcrypt digest of the household parental PIN. Admin-only. '
  'Pass NULL to disable the lock.';
