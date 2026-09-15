-- Migration 00030: RLS / privilege hardening (CRITICAL findings)
--
-- Closes four critical defects found in the security audit:
--   (a) google_drive_connections OAuth tokens are world-readable over PostgREST
--   (b) storage buckets `media` / `imports` are not household-scoped
--   (c) public.deduct_stars() is an unauthenticated privilege-escalation RPC
--   (d) households.is_premium is self-grantable by any household admin
--
-- Plus hardening of every other SECURITY DEFINER function in the schema.
--
-- This migration is idempotent: it uses DROP POLICY IF EXISTS before every
-- CREATE POLICY and CREATE OR REPLACE for functions.
--
-- IMPORTANT: this file has NOT been executed against a live database. The
-- Supabase project it was written for (pqkexysbpkwziigarvul) has been deleted.
-- Verify against a staging project before applying to production.

-- ===========================================================================
-- (a) CRITICAL — google_drive_connections: world-readable OAuth tokens
-- ===========================================================================
-- VULNERABILITY: 00025 created
--     CREATE POLICY "Service role manages google_drive_connections"
--       ON google_drive_connections FOR ALL USING (true) WITH CHECK (true);
-- with no TO clause, so the policy applies to PUBLIC — i.e. to the `anon` and
-- `authenticated` PostgREST roles. Any caller holding the (publishable) anon key
-- could SELECT every household's `oauth_token`, `oauth_refresh_token` and
-- `photos_oauth_token` (added in 00027), and could INSERT/UPDATE/DELETE rows.
-- The migration's own comment claimed "Only service role can read tokens"; the
-- policy did the opposite.
--
-- FIX: mirror the pattern used for synced_calendar_tokens in 00011 — RLS enabled
-- with NO policies at all, so only the service role (which bypasses RLS) can reach
-- the table. Table privileges are revoked as defence in depth.
--
-- VERIFIED SAFE: every code path that touches this table uses the service-role
-- admin client (createAdminClient()), so no client-side access is lost:
--   apps/web/src/lib/google-drive.ts:9,46
--   apps/web/src/lib/google-photos.ts:9,41
--   apps/web/src/app/api/import/google-docs/callback/route.ts:184
--   apps/web/src/app/api/import/google-docs/disconnect/route.ts:37,60
--   apps/web/src/app/api/photos/google-photos/callback/route.ts:186,196,207
--   apps/web/src/app/api/photos/google-photos/disconnect/route.ts:43
--   apps/web/src/app/(dashboard)/photos/page.tsx:49  (uses `admin`, not `supabase`)
-- No mobile code references the table at all.

DROP POLICY IF EXISTS "Service role manages google_drive_connections"
  ON public.google_drive_connections;

ALTER TABLE public.google_drive_connections ENABLE ROW LEVEL SECURITY;

-- Defence in depth: even if a permissive policy is added by mistake later, the
-- PostgREST roles have no table privileges to exercise it.
REVOKE ALL ON TABLE public.google_drive_connections FROM anon, authenticated;

COMMENT ON TABLE public.google_drive_connections IS
  'Holds Google OAuth access/refresh tokens for Drive and Photos. RLS is enabled '
  'with NO policies and table privileges are revoked from anon/authenticated: only '
  'the service role may read or write. Do not add a policy here — use the admin '
  'client from a server action instead.';

-- ===========================================================================
-- (b) CRITICAL — storage buckets are not household-scoped
-- ===========================================================================
-- VULNERABILITY: 00015/00016 created storage.objects policies that check only
-- `bucket_id` with `TO authenticated`. Objects live at `<prefix>/<householdId>/...`,
-- so any authenticated user could list(), download() and remove() any other
-- household's photos, videos, recipe images and imported documents (PDFs, scanned
-- letters, forwarded emails) given only a household UUID — which is handed to the
-- browser on every dashboard page.
--
-- OBJECT KEY LAYOUT — verified against the actual upload call sites:
--   bucket `media`:
--     media/<householdId>/<uuid>.<ext>            photos/actions.ts:301,577,677
--     media/<householdId>/thumbs/<uuid>.webp      photos/actions.ts:302
--     recipes/<householdId>/<recipeId>.<ext>      meals/actions.ts:828
--   bucket `imports`:
--     imports/<householdId>/<uuid>.<ext>          import/actions.ts:286
--     imports/<householdId>/<importId>.txt        api/import/email/route.ts:112
--
-- storage.foldername(name) splits on '/' and drops the final (file name) element,
-- so for `media/<hh>/<uuid>.webp` it returns {'media','<hh>'}.
-- ==> The household UUID is at index [2], NOT [1]. Index [1] is the literal
--     prefix ('media' / 'recipes' / 'imports') because the app redundantly repeats
--     a prefix segment inside the bucket. Using [1] here would deny every request.
--
-- The comparison is done as text against household_id::text rather than casting the
-- path segment to uuid, so a malformed object key returns NULL (deny) instead of
-- raising 22P02 and breaking the whole listing.
--
-- VERIFIED SAFE: all storage reads and writes in the repo go through the
-- service-role admin client, which bypasses RLS entirely (upload, createSignedUrl,
-- createSignedUrls, remove). No browser or React Native code calls supabase.storage
-- directly, so tightening these policies cannot break an existing flow.

DROP POLICY IF EXISTS "Anyone can read media" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users can read media" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users can upload media" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users can delete media" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users can upload imports" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users can read imports" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users can delete imports" ON storage.objects;

DROP POLICY IF EXISTS "Household members can read media objects" ON storage.objects;
CREATE POLICY "Household members can read media objects" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'media'
    AND (storage.foldername(name))[2] IN (
      SELECT h::text FROM public.get_user_household_ids() AS h
    )
  );

DROP POLICY IF EXISTS "Household members can upload media objects" ON storage.objects;
CREATE POLICY "Household members can upload media objects" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'media'
    AND (storage.foldername(name))[2] IN (
      SELECT h::text FROM public.get_user_household_ids() AS h
    )
  );

DROP POLICY IF EXISTS "Household members can update media objects" ON storage.objects;
CREATE POLICY "Household members can update media objects" ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'media'
    AND (storage.foldername(name))[2] IN (
      SELECT h::text FROM public.get_user_household_ids() AS h
    )
  )
  WITH CHECK (
    bucket_id = 'media'
    AND (storage.foldername(name))[2] IN (
      SELECT h::text FROM public.get_user_household_ids() AS h
    )
  );

DROP POLICY IF EXISTS "Household members can delete media objects" ON storage.objects;
CREATE POLICY "Household members can delete media objects" ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'media'
    AND (storage.foldername(name))[2] IN (
      SELECT h::text FROM public.get_user_household_ids() AS h
    )
  );

DROP POLICY IF EXISTS "Household members can read import objects" ON storage.objects;
CREATE POLICY "Household members can read import objects" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'imports'
    AND (storage.foldername(name))[2] IN (
      SELECT h::text FROM public.get_user_household_ids() AS h
    )
  );

DROP POLICY IF EXISTS "Household members can upload import objects" ON storage.objects;
CREATE POLICY "Household members can upload import objects" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'imports'
    AND (storage.foldername(name))[2] IN (
      SELECT h::text FROM public.get_user_household_ids() AS h
    )
  );

DROP POLICY IF EXISTS "Household members can update import objects" ON storage.objects;
CREATE POLICY "Household members can update import objects" ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'imports'
    AND (storage.foldername(name))[2] IN (
      SELECT h::text FROM public.get_user_household_ids() AS h
    )
  )
  WITH CHECK (
    bucket_id = 'imports'
    AND (storage.foldername(name))[2] IN (
      SELECT h::text FROM public.get_user_household_ids() AS h
    )
  );

DROP POLICY IF EXISTS "Household members can delete import objects" ON storage.objects;
CREATE POLICY "Household members can delete import objects" ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'imports'
    AND (storage.foldername(name))[2] IN (
      SELECT h::text FROM public.get_user_household_ids() AS h
    )
  );

-- Both buckets must stay private; 00016 already flipped `media`. Re-assert so a
-- fresh project cannot end up with a public media bucket.
UPDATE storage.buckets SET public = false WHERE id IN ('media', 'imports');

-- ===========================================================================
-- SECURITY DEFINER hardening — helper functions
-- ===========================================================================
-- VULNERABILITY (both functions): defined SECURITY DEFINER with a mutable
-- search_path. A caller able to set `search_path` (PostgREST exposes no such
-- control today, but a future trigger/extension path could) could shadow
-- `public.members` with a temp table and make these functions return arbitrary
-- household IDs — which would defeat every RLS policy in the schema, since they
-- all funnel through these two functions.
--
-- FIX: pin `search_path` to `public, pg_temp`. Semantics are otherwise unchanged.
-- EXECUTE grants are deliberately NOT revoked: both functions are called from
-- inside RLS policies that are evaluated as `anon` as well as `authenticated`
-- (e.g. the sync_conflict_log and device_links policies), and revoking would turn
-- those evaluations into errors instead of empty results. Neither function leaks
-- anything: each derives its answer solely from auth.uid().

CREATE OR REPLACE FUNCTION public.get_user_household_ids()
RETURNS setof uuid
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT household_id
  FROM public.members
  WHERE user_id = auth.uid()
    AND deleted_at IS NULL
$$;

-- VULNERABILITY: is_household_admin() never excluded soft-deleted members, so a
-- member soft-deleted by 00022's account-deletion flow kept full admin rights over
-- the household for the entire 30-day grace period. get_user_household_ids() was
-- updated by 00022 to filter `deleted_at IS NULL`; this one was missed.
CREATE OR REPLACE FUNCTION public.is_household_admin(h_id uuid)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.members
    WHERE user_id = auth.uid()
      AND household_id = h_id
      AND role = 'admin'
      AND deleted_at IS NULL
  );
$$;

-- Not SECURITY DEFINER, but pinned for the same reason (and to silence the
-- Supabase `function_search_path_mutable` lint).
CREATE OR REPLACE FUNCTION public.handle_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  new.updated_at = now();
  RETURN new;
END;
$$;

-- ===========================================================================
-- (c) CRITICAL — deduct_stars() unauthenticated privilege escalation
-- ===========================================================================
-- VULNERABILITY: 00011 defined deduct_stars(p_member_id, p_reward_id, p_stars_cost)
-- as SECURITY DEFINER with:
--   * no auth.uid() check — any caller could redeem on behalf of any member;
--   * no check that the reward and the member belong to the same household —
--     any member UUID could be paired with any reward UUID cross-tenant;
--   * no check that p_stars_cost matched the reward's real star_cost — a caller
--     could pass 0 (or a negative value, inflating the balance);
--   * no check that the reward was still active;
--   * no EXECUTE revoke, so PostgREST exposed it to `anon` as
--     POST /rest/v1/rpc/deduct_stars.
-- Being SECURITY DEFINER (owner = postgres, the table owner) the INSERT into
-- reward_redemptions bypassed RLS entirely. This completely bypassed the
-- app-layer ownership check in rewards/actions.ts:342-379.
--
-- FIX: enforce ownership and household match inside the function, validate the
-- cost against the reward row, lock the member row so concurrent redemptions
-- cannot both pass the balance check, and revoke EXECUTE from PUBLIC and anon.
--
-- GRANT NOTE — DELIBERATE DEVIATION: EXECUTE is retained for `authenticated`.
-- apps/mobile/app/rewards/index.tsx:51 calls this RPC with the end user's own
-- (anon-key + user JWT) client, so a blanket revoke from `authenticated` would
-- break reward redemption in the shipped mobile app. The in-function ownership
-- guard below — not the grant — is the security boundary, and it is strictly
-- stronger than what the app layer enforced. The web app calls this RPC with the
-- service-role client (rewards/actions.ts:386), which is why service_role is
-- re-granted explicitly after the REVOKE FROM PUBLIC.

CREATE OR REPLACE FUNCTION public.deduct_stars(
  p_member_id uuid,
  p_reward_id uuid,
  p_stars_cost integer
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller            uuid := auth.uid();
  v_caller_role       text := coalesce(auth.role(), '');
  v_member_household  uuid;
  v_reward_household  uuid;
  v_reward_cost       integer;
  v_reward_active     boolean;
  v_earned            integer;
  v_spent             integer;
  v_balance           integer;
BEGIN
  -- Lock the member row for the duration of the transaction so two concurrent
  -- redemptions cannot both read the same pre-spend balance and overdraw.
  SELECT household_id
    INTO v_member_household
  FROM public.members
  WHERE id = p_member_id
    AND deleted_at IS NULL
  FOR UPDATE;

  IF v_member_household IS NULL THEN
    RAISE EXCEPTION 'deduct_stars: member % not found', p_member_id
      USING ERRCODE = '42501';
  END IF;

  -- Authorization guard. auth.uid() is NULL for the service role (trusted server
  -- actions, which do their own membership check) and for `anon`; `anon` has had
  -- EXECUTE revoked below, and the role check keeps an unauthenticated caller out
  -- even if that grant is ever restored by accident.
  IF v_caller IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.members
      WHERE id = p_member_id
        AND user_id = v_caller
        AND deleted_at IS NULL
    ) THEN
      RAISE EXCEPTION 'deduct_stars: caller does not own member %', p_member_id
        USING ERRCODE = '42501';
    END IF;
  ELSIF v_caller_role <> 'service_role' THEN
    RAISE EXCEPTION 'deduct_stars: unauthenticated callers may not redeem rewards'
      USING ERRCODE = '42501';
  END IF;

  SELECT household_id, star_cost, is_active
    INTO v_reward_household, v_reward_cost, v_reward_active
  FROM public.rewards
  WHERE id = p_reward_id;

  IF v_reward_household IS NULL THEN
    RAISE EXCEPTION 'deduct_stars: reward % not found', p_reward_id
      USING ERRCODE = '42501';
  END IF;

  IF v_reward_household <> v_member_household THEN
    RAISE EXCEPTION 'deduct_stars: reward and member belong to different households'
      USING ERRCODE = '42501';
  END IF;

  IF NOT v_reward_active THEN
    RAISE EXCEPTION 'deduct_stars: reward % is not active', p_reward_id
      USING ERRCODE = '42501';
  END IF;

  IF v_reward_cost < 0 THEN
    RAISE EXCEPTION 'deduct_stars: reward % has a negative star cost', p_reward_id
      USING ERRCODE = '42501';
  END IF;

  -- The caller-supplied cost is never trusted; it must agree with the reward row.
  IF p_stars_cost IS DISTINCT FROM v_reward_cost THEN
    RAISE EXCEPTION 'deduct_stars: supplied star cost does not match reward'
      USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(SUM(stars_earned), 0)
    INTO v_earned
  FROM public.task_completions
  WHERE member_id = p_member_id;

  SELECT COALESCE(SUM(stars_spent), 0)
    INTO v_spent
  FROM public.reward_redemptions
  WHERE member_id = p_member_id
    AND status IN ('pending', 'approved');

  v_balance := v_earned - v_spent;

  IF v_balance < v_reward_cost THEN
    RETURN false;
  END IF;

  INSERT INTO public.reward_redemptions (reward_id, member_id, stars_spent, status)
  VALUES (p_reward_id, p_member_id, v_reward_cost, 'pending');

  RETURN true;
END;
$$;

-- Close the PostgREST RPC surface for unauthenticated callers.
REVOKE ALL ON FUNCTION public.deduct_stars(uuid, uuid, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.deduct_stars(uuid, uuid, integer) FROM anon;
GRANT EXECUTE ON FUNCTION public.deduct_stars(uuid, uuid, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.deduct_stars(uuid, uuid, integer) TO service_role;

COMMENT ON FUNCTION public.deduct_stars(uuid, uuid, integer) IS
  'Atomically redeems a reward for a member. Callable by the owning authenticated '
  'user or by the service role only; anon has no EXECUTE. Validates member/reward '
  'household match, reward activity, and that the supplied cost equals the reward''s '
  'star_cost. Locks the member row so concurrent redemptions cannot overdraw.';

-- ===========================================================================
-- (d) CRITICAL — households.is_premium is self-grantable
-- ===========================================================================
-- VULNERABILITY: 00002's "Admins can update their households" policy has no
-- column restriction, and `authenticated` holds table-wide UPDATE from Supabase's
-- default grants. Any household admin could run, straight from the browser:
--     supabase.from('households').update({ is_premium: true }).eq('id', myHouseholdId)
-- and unlock every premium feature for free. RLS cannot express column-level
-- restrictions, so this must be fixed with column-level privileges — which are
-- checked before RLS and cannot be policy-bypassed.
--
-- `is_premium` (00029) is the billing-authoritative column and is documented in
-- docs/monetization-plan.md as a read-through cache of subscription state; only
-- the service role (webhook / admin panel) may write it.
--
-- `id` and `created_at` are also withheld: no code path updates them and allowing
-- a PK rewrite from the client is a needless footgun. Every other column stays
-- writable so the existing settings / parental-lock / location flows are unaffected.
--
-- Column list verified against 00001 (name, timezone, location_zip, location_name,
-- sleep_start, sleep_end, parental_lock_pin_hash, settings, created_at, updated_at,
-- id), 00011 (parental_lock_pin_salt) and 00029 (is_premium).
--
-- NOTE: every households write in apps/web today uses the service-role admin
-- client, and apps/mobile only SELECTs and INSERTs households, so this revoke does
-- not affect any current flow.

REVOKE UPDATE ON TABLE public.households FROM PUBLIC;
REVOKE UPDATE ON TABLE public.households FROM anon;
REVOKE UPDATE ON TABLE public.households FROM authenticated;

GRANT UPDATE (
  name,
  timezone,
  location_zip,
  location_name,
  sleep_start,
  sleep_end,
  parental_lock_pin_hash,
  parental_lock_pin_salt,
  settings,
  updated_at
) ON TABLE public.households TO authenticated;

COMMENT ON COLUMN public.households.is_premium IS
  'Billing-authoritative. Service-role writes only — UPDATE is revoked from anon '
  'and authenticated at the column level (00030). Treat as a read-through cache of '
  'the subscription provider''s state.';

-- ---------------------------------------------------------------------------
-- (d) continued — the INSERT half of the same defect (found in review)
-- ---------------------------------------------------------------------------
-- The REVOKE above closes UPDATE only. Column-level INSERT was left untouched,
-- and the 00002 INSERT policy is merely `auth.uid() IS NOT NULL`, so any signed-in
-- user could still mint a premium household outright rather than upgrading one:
--     INSERT INTO households (id, name, is_premium) VALUES (gen_random_uuid(), 'x', true)
-- and then self-insert as admin through 00031's household-bootstrap branch — a
-- free premium household in two statements, straight from the browser. Confirmed
-- by replaying 00001..00031 into a throwaway Postgres 15 container with the
-- Supabase role/grant shims: the INSERT succeeded and the resulting row read back
-- `role = admin, is_premium = true`. photos/actions.ts:523,627 read the raw column,
-- so the premium gate really was bypassed.
--
-- Same remedy as UPDATE: column-level privileges, which are checked before RLS and
-- cannot be policy-bypassed.
--
-- COLUMN LIST — re-verified against the live post-chain catalogue, not just the
-- migration text. households has exactly 13 columns (00001: id, name, timezone,
-- location_zip, location_name, sleep_start, sleep_end, parental_lock_pin_hash,
-- settings, created_at, updated_at; 00011: parental_lock_pin_salt; 00029:
-- is_premium). Four are deliberately withheld and every one of them has a DEFAULT,
-- so omitting a column from the grant cannot break an INSERT that does not name it:
--   id          DEFAULT gen_random_uuid()  — no code path supplies it
--   created_at  DEFAULT now()              — no code path supplies it
--   updated_at  DEFAULT now()              — set by handle_updated_at() on UPDATE
--   is_premium  DEFAULT false              — billing-authoritative, service role only
--
-- Every column the app actually inserts is granted. Verified call sites:
--   apps/web/src/app/(dashboard)/household/actions.ts:32   name, timezone, location_name
--   apps/web/src/app/onboarding/actions.ts:32              name, timezone, location_name
--   apps/mobile/app/onboarding/index.tsx:28                name
-- All three continue to work under the grant below.

REVOKE INSERT ON TABLE public.households FROM PUBLIC, anon, authenticated;

GRANT INSERT (
  name,
  timezone,
  location_zip,
  location_name,
  sleep_start,
  sleep_end,
  parental_lock_pin_hash,
  parental_lock_pin_salt,
  settings
) ON TABLE public.households TO authenticated;

-- NOTE — the companion `REVOKE EXECUTE ON FUNCTION public.household_has_members`
-- that review asked for lives at the END OF 00031, not here. That function is
-- CREATEd by 00031, which runs after this file, so a REVOKE in 00030 aborts the
-- whole chain on any fresh database with
--     ERROR: function public.household_has_members(uuid) does not exist
-- (reproduced in a throwaway Postgres 15 container by replaying 00001..00030 into
-- an empty database). It is applied immediately after the function's definition
-- instead, which is also the only place it survives 00031's CREATE OR REPLACE.

COMMENT ON TABLE public.households IS
  'Household root record. is_premium is billing-authoritative: both INSERT and '
  'UPDATE on that column are revoked from anon/authenticated at the column level '
  '(00030), so it can only ever be written by the service role. Client INSERTs may '
  'name only the profile/settings columns explicitly granted above.';
