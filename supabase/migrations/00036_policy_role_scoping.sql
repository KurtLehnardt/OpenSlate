-- Migration 00036: policy role scoping, deduct_stars cost sign, households anon grant
--
-- Three defence-in-depth gaps surfaced by the first application of the
-- 00001..00035 chain to a live Supabase project (PostgreSQL 17.6; 38 tables,
-- 104 policies, RLS on every table). None of the three is exploitable as the
-- schema stands today; all three are load-bearing protections that currently
-- rest on something other than themselves.
--
--   (a) 65 of the 104 policies in `public` carry no TO clause, so they apply to
--       PUBLIC -- which includes `anon`.
--   (b) `deduct_stars` never validates the sign of its `p_stars_cost` argument.
--   (c) `anon` holds SELECT + DELETE on `households` and needs neither.
--
-- Idempotent: (a) uses ALTER POLICY, which is a no-op when the roles already
-- match; (b) uses CREATE OR REPLACE FUNCTION and a guarded ADD CONSTRAINT;
-- (c) uses REVOKE, which is a no-op when the privilege is already absent.
-- Replays cleanly in numeric order on an empty database.
--
-- Applied and verified against the live project on PostgreSQL 17.6. Every
-- isolation check below was run under SET ROLE: the migration role (`postgres`)
-- has rolbypassrls = t on hosted Supabase, so a check run as that role passes
-- without exercising a single policy.


-- ===========================================================================
-- (a) 65 policies apply to PUBLIC, and PUBLIC includes `anon`
-- ===========================================================================
-- DEFECT: `CREATE POLICY ... FOR SELECT USING (...)` with no TO clause defaults
-- to `TO PUBLIC`. PostgREST resolves an unauthenticated request to the `anon`
-- role, which is a member of PUBLIC, so every one of these policies is
-- evaluated for anonymous callers.
--
-- This is the exact shape of the google_drive_connections leak that 00030 (a)
-- had to fix: a policy whose comment claimed service-role-only while its
-- missing TO clause opened it to anyone holding the publishable anon key.
--
-- WHY IT IS NOT EXPLOITABLE TODAY -- and why that is not good enough.
-- Verified against the live database: `anon` sees zero rows on every one of
-- these tables. That is not because of role scoping. It is because every
-- predicate funnels through one of two equivalent expressions:
--
--     household_id IN (SELECT public.get_user_household_ids())
--     household_id IN (SELECT m.household_id FROM members m WHERE m.user_id = auth.uid())
--
-- and `get_user_household_ids()` is
--
--     SELECT household_id FROM public.members
--     WHERE user_id = auth.uid() AND deleted_at IS NULL
--
-- which returns the empty set when `auth.uid()` is NULL, as it is for `anon`.
-- (households' INSERT policy is the same idea spelled directly:
-- `WITH CHECK (auth.uid() IS NOT NULL)`.)
--
-- So the entire anonymous-access protection for 25 tables rests on the NULL
-- behaviour of one SECURITY DEFINER helper. Any refactor of that helper that
-- makes it return rows for a NULL uid -- a defaulted argument, a join that
-- stops filtering on user_id, a `COALESCE(auth.uid(), ...)` -- turns a silent
-- no-op into a full anonymous read of every household in the database. Role
-- scoping makes the protection structural instead of incidental.
--
-- FIX: ALTER POLICY ... TO authenticated. ALTER POLICY changes only the role
-- list; USING and WITH CHECK expressions are left byte-for-byte untouched,
-- which is why this migration does not restate a single predicate. The
-- statements below were generated from pg_policies on the live database rather
-- than hand-transcribed, and the assertion block at the end of this file
-- re-reads pg_policies to confirm the end state.
--
-- WHY THIS CANNOT BREAK A REAL USER PATH: for all 65 policies the predicate is
-- already unsatisfiable when auth.uid() IS NULL, i.e. for exactly the role
-- being removed. Removing PUBLIC therefore removes only access that already
-- evaluated to "no rows" / "check failed". For `authenticated` nothing changes:
-- that role stays in the list. Note that Supabase anonymous sign-ins are NOT
-- affected either -- they issue a JWT with role `authenticated` and a real
-- `sub`, so they are `authenticated`, not `anon`.
--
-- THE ONE PLACE `anon` REALLY DOES HIT THESE TABLES, and why it still holds:
-- three mobile deep-link screens issue their query on `enabled: !!id` with no
-- session gate, so a push-notification tap on a cold start can fire the request
-- as `anon` in the moment before useAuthRedirect navigates to /login --
--   apps/mobile/app/event/[id].tsx:63    events (+ embedded members)
--   apps/mobile/app/task/[id].tsx:42,53  tasks, task_completions
--   apps/mobile/app/recipe/[id].tsx:31   recipes
-- Those requests return zero rows today because the predicate is empty for
-- `anon`, and they return zero rows after this migration because no policy
-- applies to `anon`. Both are the same observable outcome: PostgREST reports an
-- empty result, not an error, since RLS with no applicable policy filters rows
-- rather than raising -- and `anon` keeps its table-level SELECT privilege on
-- all four tables, which is what would turn this into a 42501 instead. Verified
-- empirically as `anon` under SET ROLE, before and after.
--
-- DELIBERATELY NOT SCOPED (see the two blocks after this one).

ALTER POLICY "Members can create albums in their households" ON public.albums TO authenticated;
ALTER POLICY "Users can view albums in their households" ON public.albums TO authenticated;
ALTER POLICY "Members can update albums in their households" ON public.albums TO authenticated;

ALTER POLICY "Members can view household devices" ON public.device_links TO authenticated;

ALTER POLICY "Members can delete email forwarding in their households" ON public.email_forwarding TO authenticated;
ALTER POLICY "Members can create email forwarding in their households" ON public.email_forwarding TO authenticated;
ALTER POLICY "Users can view email forwarding in their households" ON public.email_forwarding TO authenticated;
ALTER POLICY "Members can update email forwarding in their households" ON public.email_forwarding TO authenticated;

ALTER POLICY "Members can create events in their households" ON public.events TO authenticated;
ALTER POLICY "Users can view events in their households" ON public.events TO authenticated;
ALTER POLICY "Members can update events in their households" ON public.events TO authenticated;

ALTER POLICY "Authenticated users can create households" ON public.households TO authenticated;
ALTER POLICY "Users can view their households" ON public.households TO authenticated;

ALTER POLICY "Members can create import items in their households" ON public.import_items TO authenticated;
ALTER POLICY "Users can view import items in their households" ON public.import_items TO authenticated;
ALTER POLICY "Members can update import items in their households" ON public.import_items TO authenticated;

ALTER POLICY "Members can delete imports in their households" ON public.imports TO authenticated;
ALTER POLICY "Members can create imports in their households" ON public.imports TO authenticated;
ALTER POLICY "Users can view imports in their households" ON public.imports TO authenticated;
ALTER POLICY "Members can update imports in their households" ON public.imports TO authenticated;

ALTER POLICY "Members can delete list items" ON public.list_items TO authenticated;
ALTER POLICY "Members can manage list items" ON public.list_items TO authenticated;
ALTER POLICY "Users can view list items" ON public.list_items TO authenticated;
ALTER POLICY "Members can update list items" ON public.list_items TO authenticated;

ALTER POLICY "Members can create lists" ON public.lists TO authenticated;
ALTER POLICY "Users can view lists in their households" ON public.lists TO authenticated;
ALTER POLICY "Members can update lists" ON public.lists TO authenticated;

ALTER POLICY "Members can create meals in their households" ON public.meals TO authenticated;
ALTER POLICY "Users can view meals in their households" ON public.meals TO authenticated;
ALTER POLICY "Members can update meals in their households" ON public.meals TO authenticated;

ALTER POLICY "Members can create media in their households" ON public.media TO authenticated;
ALTER POLICY "Users can view media in their households" ON public.media TO authenticated;
ALTER POLICY "Members can update media in their households" ON public.media TO authenticated;

ALTER POLICY "Users can view members in their households" ON public.members TO authenticated;

ALTER POLICY "Members can create their own notification preferences" ON public.notification_preferences TO authenticated;
ALTER POLICY "Users can view notification preferences in their households" ON public.notification_preferences TO authenticated;
ALTER POLICY "Members can update their own notification preferences" ON public.notification_preferences TO authenticated;

ALTER POLICY "Members can delete push subscriptions in their households" ON public.push_subscriptions TO authenticated;
ALTER POLICY "Members can delete their own push subscriptions" ON public.push_subscriptions TO authenticated;
ALTER POLICY "Members can create push subscriptions in their households" ON public.push_subscriptions TO authenticated;
ALTER POLICY "Users can view push subscriptions in their households" ON public.push_subscriptions TO authenticated;
ALTER POLICY "Members can update push subscriptions in their households" ON public.push_subscriptions TO authenticated;

ALTER POLICY "Members can create recipes in their households" ON public.recipes TO authenticated;
ALTER POLICY "Users can view recipes in their households" ON public.recipes TO authenticated;
ALTER POLICY "Members can update recipes in their households" ON public.recipes TO authenticated;

ALTER POLICY "Users can view redemptions in their households" ON public.reward_redemptions TO authenticated;

ALTER POLICY "Users can view rewards in their households" ON public.rewards TO authenticated;

-- "Service can insert sent notifications" is named for the service role but its
-- predicate is the ordinary member-household check, and the service role
-- bypasses RLS entirely (service_role has rolbypassrls = t), so this policy has
-- only ever governed `authenticated` and `anon`. The only writers are the two
-- cron routes, both of which use the service-role admin client:
--   apps/web/src/app/api/cron/notifications/route.ts:237
--   apps/web/src/app/api/cron/task-digest/route.ts:246
ALTER POLICY "Service can insert sent notifications" ON public.sent_notifications TO authenticated;
ALTER POLICY "Users can view sent notifications in their households" ON public.sent_notifications TO authenticated;

ALTER POLICY "Members can view sync conflicts" ON public.sync_conflict_log TO authenticated;

ALTER POLICY "Users can delete synced calendars in their household" ON public.synced_calendars TO authenticated;
ALTER POLICY "Users can insert synced calendars in their household" ON public.synced_calendars TO authenticated;
ALTER POLICY "Users can view synced calendars in their household" ON public.synced_calendars TO authenticated;
ALTER POLICY "Users can update synced calendars in their household" ON public.synced_calendars TO authenticated;

ALTER POLICY "Users can delete synced events in their household" ON public.synced_events TO authenticated;
ALTER POLICY "Users can insert synced events in their household" ON public.synced_events TO authenticated;
ALTER POLICY "Users can view synced events in their household" ON public.synced_events TO authenticated;
ALTER POLICY "Users can update synced events in their household" ON public.synced_events TO authenticated;

ALTER POLICY "Users can view completions in their households" ON public.task_completions TO authenticated;

ALTER POLICY "Members can create tasks" ON public.tasks TO authenticated;
ALTER POLICY "Users can view tasks in their households" ON public.tasks TO authenticated;
ALTER POLICY "Members can update tasks" ON public.tasks TO authenticated;

-- walmart_connections / walmart_exports already scope INSERT and UPDATE to
-- `authenticated` (00014); only SELECT and DELETE were left on PUBLIC. These
-- two statements make the tables internally consistent.
ALTER POLICY "Members can delete own walmart connection" ON public.walmart_connections TO authenticated;
ALTER POLICY "Members can view own household walmart connections" ON public.walmart_connections TO authenticated;

ALTER POLICY "Members can view own household walmart exports" ON public.walmart_exports TO authenticated;


-- ---------------------------------------------------------------------------
-- (a1) The two policies that MUST stay reachable by `anon`
-- ---------------------------------------------------------------------------
-- Left on PUBLIC deliberately. Recorded here so a future audit that flags
-- "policies without a TO clause" does not scope them by reflex.
--
--   device_links."Anyone can read by pairing code"        (00005:42)
--     USING (pairing_code IS NOT NULL AND pairing_code_expires_at > now())
--     The unauthenticated wall-display pairing read. Scoping it to
--     `authenticated` would break device pairing, so it stays on PUBLIC.
--
--     HONEST CAVEAT, recorded rather than acted on: an exhaustive sweep of the
--     repo for this change found no anon-client call site that actually
--     exercises it. Today's web pairing flow is entirely service-role --
--     /pair -> pair-form.tsx:53 -> api/devices/pair/route.ts:16 ->
--     devices/actions.ts:78 `createAdminClient()` -- and the mobile app has no
--     pairing surface. So the policy is presently a latent read of live pairing
--     rows (including household_id) by any holder of the publishable anon key,
--     narrowed only to unexpired codes; the code is short-lived (10 minutes,
--     devices/actions.ts) and nulled on successful pairing.
--
--     It is left untouched here on purpose. Deciding whether the display is
--     meant to move onto this policy or the policy is meant to be dropped is a
--     product question, not a role-scoping one, and getting it wrong breaks
--     pairing. Flagged for a follow-up rather than guessed at.
--
--   app_config."Anyone can read app_config"               (00023:20)
--     USING (true)
--     Intentionally world-readable, and genuinely exercised without a session:
--     apps/mobile/components/ForceUpdateModal.tsx:37 reads `min_app_version`
--     from an unconditional useEffect mounted in the root layout
--     (apps/mobile/app/_layout.tsx:160), so it runs as `anon` on every
--     logged-out cold start. 00023:19 documents the intent.
--
-- No statement is issued for either policy.


-- ---------------------------------------------------------------------------
-- (a2) The two service-role policies: scoped TO service_role, not authenticated
-- ---------------------------------------------------------------------------
-- DEFECT: same missing TO clause, different correct destination.
--
--   synced_calendars."Service role full access to synced_calendars"  FOR ALL
--   synced_events."Service role full access to synced_events"        FOR ALL
--     USING (auth.role() = 'service_role')
--
-- These are FOR ALL / USING(...) policies that apply to PUBLIC while their
-- predicate admits only the service role. They grant nothing to anyone else
-- today, and the service role bypasses RLS entirely (rolbypassrls = t), so the
-- policies are already inert -- but a PUBLIC-scoped FOR ALL policy sitting on a
-- table is precisely the object that becomes dangerous if its predicate is ever
-- loosened. Scoping to the role the name already claims removes that.
--
-- SAFE IN BOTH DIRECTIONS: PostgREST derives the database role from the signed
-- JWT's `role` claim, the same claim `auth.role()` reads, so the DB role and
-- the predicate can never disagree. If service_role ever loses rolbypassrls,
-- the policy still matches. `authenticated` loses nothing: the per-user CRUD
-- policies on both tables (scoped above) are what actually serve end users.

ALTER POLICY "Service role full access to synced_calendars" ON public.synced_calendars TO service_role;
ALTER POLICY "Service role full access to synced_events" ON public.synced_events TO service_role;


-- ===========================================================================
-- (b) deduct_stars accepts a zero or negative cost, indirectly
-- ===========================================================================
-- DEFECT: the function validates the sign of the *stored* price
-- (`IF v_reward_cost < 0 THEN RAISE`) but never the sign of the *argument*.
-- `p_stars_cost` is rejected only as a side effect of
--
--     IF p_stars_cost IS DISTINCT FROM v_reward_cost THEN RAISE
--
-- i.e. a zero cost is refused only because no reward is priced at zero, and a
-- negative cost only because no reward is priced negative. The protection is a
-- comparison against another value, not a validation of the input. If the
-- reward row ever carries 0 -- and nothing in the schema stops it -- the guard
-- waves 0 straight through.
--
-- IS A FREE REWARD A REAL PRODUCT CASE? No. Both clients express a floor of 1:
--   apps/web/src/components/rewards/reward-form.tsx:35,118   default 5, min="1",
--     and `parseInt(e.target.value) || 1` coerces a typed 0 back to 1
--   apps/web/src/app/(dashboard)/rewards/actions.ts:61,119   `parseInt(...) || 1`
--     on both create and update -- the only server-side validation there is
--   apps/mobile/components/rewards/RewardForm.tsx              MIN_STAR_COST = 1,
--     clampCost() floors at 1, stepper disabled at 1
-- and the column default is 1 (00004). Neither UI can produce a zero-cost
-- reward, so `> 0` takes nothing away from a real user path. 00030's own
-- vulnerability note (line 270) already treats 0 as an abuse value rather than
-- a price. Hence `> 0`, not `>= 0`.
--
-- FIX, two halves, so the function and the table cannot disagree:
--   (b1) an explicit `p_stars_cost > 0` check in the function, placed BEFORE
--        the must-equal guard, which is kept exactly as it was -- belt and
--        braces, not a replacement;
--   (b2) CHECK (star_cost > 0) on rewards, so a zero- or negative-cost reward
--        cannot be created in the first place.
--
-- (b2) matters because of a gap the UI clamps do not cover: the mobile reward
-- form writes straight to PostgREST with the anon key
-- (apps/mobile/components/rewards/RewardForm.tsx:90), so any household admin
-- can POST an arbitrary star_cost past the client-side clamp, and the web
-- action's `parseInt(...) || 1` coerces "0" to 1 but passes "-5" through
-- unchanged. Without (b2), `> 0` in the function would turn such a row into a
-- reward that renders with an enabled Redeem button and fails on click; with
-- it, the bad row is refused at creation with a constraint error instead.
--
-- The rest of the body below is byte-identical to 00030's definition.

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
  -- 00036 (b1): validate the caller-supplied cost directly, before it is
  -- compared to anything. Previously a zero or negative p_stars_cost was
  -- rejected only because it failed the must-equal check below -- a property of
  -- the reward row, not of the input. NULL is caught here too: the must-equal
  -- check uses IS DISTINCT FROM, which is NULL-safe, but a NULL reaching the
  -- balance arithmetic below would be a silent surprise either way.
  IF p_stars_cost IS NULL OR p_stars_cost <= 0 THEN
    RAISE EXCEPTION 'deduct_stars: star cost must be a positive integer, got %', p_stars_cost
      USING ERRCODE = '22023';
  END IF;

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

-- CREATE OR REPLACE FUNCTION resets neither the ACL nor the comment, but both
-- are re-stated so this block is self-contained if it is ever replayed alone.
REVOKE ALL ON FUNCTION public.deduct_stars(uuid, uuid, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.deduct_stars(uuid, uuid, integer) FROM anon;
GRANT EXECUTE ON FUNCTION public.deduct_stars(uuid, uuid, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.deduct_stars(uuid, uuid, integer) TO service_role;

COMMENT ON FUNCTION public.deduct_stars(uuid, uuid, integer) IS
  'Redeems a reward for a member. Authorises the caller against members.user_id, '
  'confirms the reward is active and in the same household, requires a positive '
  'p_stars_cost (00036) that also equals the reward''s star_cost (00030), and '
  'locks the member row so concurrent redemptions cannot overdraw.';

-- (b2) rewards.star_cost may not be zero or negative.
-- Guarded so a replay is a no-op. NOT VALID is deliberately not used: the
-- constraint must apply to existing rows too, and a zero/negative row would be
-- a bug worth surfacing at migration time rather than carrying forward.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.rewards'::regclass
      AND conname = 'rewards_star_cost_positive'
  ) THEN
    ALTER TABLE public.rewards
      ADD CONSTRAINT rewards_star_cost_positive CHECK (star_cost > 0);
  END IF;
END
$$;

COMMENT ON COLUMN public.rewards.star_cost IS
  'Price of the reward in stars. Must be positive (00036): both client forms '
  'floor at 1 and deduct_stars rejects a non-positive p_stars_cost, so a zero- '
  'or negative-cost reward is not a supported product state.';


-- ===========================================================================
-- (c) `anon` holds SELECT + DELETE on households and needs neither
-- ===========================================================================
-- DEFECT: households' ACL reads `anon=rd/postgres` -- SELECT and DELETE -- from
-- Supabase's bootstrap default privileges. 00030 revoked INSERT and UPDATE from
-- `anon` (and re-granted them column-wise to `authenticated` only) and 00035
-- revoked TRUNCATE/REFERENCES/TRIGGER/MAINTAIN schema-wide, but `r` and `d`
-- were never addressed on this table.
--
-- The DELETE is already inert -- households' only DELETE policy, "Admins can
-- delete their households", is TO authenticated (00031) -- so `anon` holds a
-- privilege with no policy that can ever admit it. The SELECT is live but
-- returns nothing, for the same get_user_household_ids() reason as (a). Both
-- are unnecessary, and a table privilege that exists only because nothing
-- currently exercises it is the kind of thing (a) is about.
--
-- VERIFIED NOTHING READS households ANONYMOUSLY. The pairing flow is the one
-- path that could plausibly need it, and it does not: every device-pairing
-- statement runs through the service-role admin client, not the anon client --
--   apps/web/src/app/(dashboard)/devices/actions.ts  generatePairingCode,
--     pairDevice, getDevices, unlinkDevice, updateDeviceHeartbeat,
--     getDeviceByToken -- all createAdminClient()
--   apps/web/src/app/api/devices/pair/route.ts, .../heartbeat/route.ts
-- and none of them touches households at all; pairDevice returns
-- deviceLink.household_id straight off the device_links row. The two remaining
-- pre-session surfaces do not read households either: invite preview and
-- acceptance go through get_household_invite / accept_household_invite, which
-- are SECURITY DEFINER and already granted TO authenticated only (00034:259-262),
-- and onboarding runs after sign-in.
--
-- `authenticated` keeps both privileges. This statement names `anon` only.

REVOKE SELECT, DELETE ON TABLE public.households FROM anon;


-- ===========================================================================
-- Assertions -- the end state, re-read from the catalogue
-- ===========================================================================
-- These run as the migration role, so they assert catalogue contents only; the
-- behavioural isolation checks were run separately under SET ROLE (see the PR
-- body). A catalogue assertion run as `postgres` is meaningful precisely
-- because it does not depend on RLS being enforced for the reading role.

DO $$
DECLARE
  v_public_policies integer;
  v_unexpected      text;
  v_anon_households text;
BEGIN
  -- (a) Exactly two policies may remain on PUBLIC, and they must be the two
  -- named in (a1). Anything else means a policy was added without a TO clause.
  SELECT count(*), string_agg(tablename || '.' || policyname, ', ' ORDER BY tablename, policyname)
    INTO v_public_policies, v_unexpected
  FROM pg_policies
  WHERE schemaname = 'public'
    AND roles = '{public}'
    AND NOT (tablename = 'app_config'   AND policyname = 'Anyone can read app_config')
    AND NOT (tablename = 'device_links' AND policyname = 'Anyone can read by pairing code');

  IF v_public_policies <> 0 THEN
    RAISE EXCEPTION '00036: % policies still apply to PUBLIC: %', v_public_policies, v_unexpected;
  END IF;

  -- (a1) ... and those two must still be there. Scoping either one breaks
  -- device pairing or the pre-session config read.
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'device_links'
      AND policyname = 'Anyone can read by pairing code' AND roles = '{public}'
  ) THEN
    RAISE EXCEPTION '00036: device_links pairing-code policy is no longer reachable by anon';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'app_config'
      AND policyname = 'Anyone can read app_config' AND roles = '{public}'
  ) THEN
    RAISE EXCEPTION '00036: app_config read policy is no longer reachable by anon';
  END IF;

  -- (a2) the two service-role policies landed on service_role.
  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND policyname LIKE 'Service role full access%'
      AND roles <> '{service_role}'
  ) THEN
    RAISE EXCEPTION '00036: a "Service role full access" policy is not scoped TO service_role';
  END IF;

  -- (b1) the function rejects a non-positive cost.
  IF pg_get_functiondef('public.deduct_stars(uuid,uuid,integer)'::regprocedure)
       NOT LIKE '%p_stars_cost <= 0%' THEN
    RAISE EXCEPTION '00036: deduct_stars has no direct p_stars_cost sign check';
  END IF;

  -- (b2) the table cannot hold a non-positive price.
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.rewards'::regclass
      AND conname = 'rewards_star_cost_positive'
  ) THEN
    RAISE EXCEPTION '00036: rewards_star_cost_positive constraint is missing';
  END IF;

  -- (c) anon holds nothing on households; authenticated still holds SELECT.
  SELECT string_agg(privilege_type, ',' ORDER BY privilege_type)
    INTO v_anon_households
  FROM information_schema.role_table_grants
  WHERE table_schema = 'public' AND table_name = 'households' AND grantee = 'anon';

  IF v_anon_households IS NOT NULL THEN
    RAISE EXCEPTION '00036: anon still holds % on households', v_anon_households;
  END IF;

  IF NOT has_table_privilege('authenticated', 'public.households', 'SELECT') THEN
    RAISE EXCEPTION '00036: authenticated lost SELECT on households';
  END IF;

  RAISE NOTICE '00036: all assertions passed';
END
$$;
