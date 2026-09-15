-- Migration 00031: RLS tenancy integrity + index hygiene (HIGH / MEDIUM findings)
--
-- Part 1  Cross-household injection via unvalidated foreign keys in WITH CHECK
-- Part 2  Missing indexes on RLS and RPC hot paths; one redundant index dropped
-- Part 3  Mechanical `(select public.is_household_admin(...))` rewrite + TO authenticated
--
-- Idempotent: DROP POLICY IF EXISTS before every CREATE POLICY,
-- CREATE INDEX IF NOT EXISTS / DROP INDEX IF EXISTS throughout.
--
-- IMPORTANT: not executed against a live database — see the header of 00030.

-- ###########################################################################
-- PART 1 — cross-household injection
-- ###########################################################################

-- ---------------------------------------------------------------------------
-- Helper used by the members bootstrap policy below.
-- ---------------------------------------------------------------------------
-- Must be SECURITY DEFINER: a subquery written inline in an RLS policy is itself
-- subject to RLS on the table it reads, so `SELECT ... FROM public.members` inside
-- a policy only sees the caller's own households. A naive inline rewrite of the
-- bootstrap check would therefore evaluate to "this household has no members" for
-- every household the caller cannot see — i.e. it would let any authenticated user
-- insert themselves into any household. This helper bypasses members RLS so the
-- check means what it says.
CREATE OR REPLACE FUNCTION public.household_has_members(h_id uuid)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (SELECT 1 FROM public.members WHERE household_id = h_id);
$$;

COMMENT ON FUNCTION public.household_has_members(uuid) IS
  'True when the household already has at least one member row. Used only by the '
  'members INSERT policy to gate the household-bootstrap branch.';

-- ---------------------------------------------------------------------------
-- members INSERT — broken bootstrap branch
-- ---------------------------------------------------------------------------
-- VULNERABILITY / BUG: 00002's "Admins can insert members" policy reads
--     not exists(select 1 from public.members where household_id = members.household_id)
-- Inside that subquery `members` binds to the subquery's own FROM clause, not to the
-- row being inserted, so the predicate degenerates to `household_id = household_id`
-- and the whole branch means "the members table is globally empty". Consequences:
--   * correctness — only the very first household ever created can be bootstrapped;
--     every later self-insert is denied (apps/mobile/app/onboarding/index.tsx:39
--     inserts members with the end user's own client and hits exactly this path);
--   * security — on an empty table the branch is wide open.
-- FIX: compare against the target household only, via a SECURITY DEFINER helper so
-- the check is not itself filtered by members RLS.
DROP POLICY IF EXISTS "Admins can insert members" ON public.members;
CREATE POLICY "Admins can insert members"
  ON public.members FOR INSERT TO authenticated
  WITH CHECK (
    (select public.is_household_admin(household_id))
    OR (
      -- Bootstrap: allow self-insert only while the target household has no members.
      user_id = (select auth.uid())
      AND NOT (select public.household_has_members(household_id))
    )
  );

-- ---------------------------------------------------------------------------
-- walmart_connections — household_id was never validated against member_id
-- ---------------------------------------------------------------------------
-- VULNERABILITY: 00013/00014 validate only that `member_id` is one of the caller's
-- own member rows. `household_id` is accepted verbatim, so an authenticated user
-- could insert a connection row carrying another household's UUID — polluting that
-- household's connection list, and (because `service_type`/`is_active` are attacker
-- controlled) hijacking which credentials the grocery flows pick up for it. The
-- UPDATE policy had no WITH CHECK at all, so a row could also be moved into another
-- household after the fact.
-- FIX: require that the referenced member belongs to the supplied household, and
-- give UPDATE an explicit WITH CHECK so rows cannot be relocated.
DROP POLICY IF EXISTS "Members can insert own walmart connection" ON public.walmart_connections;
CREATE POLICY "Members can insert own walmart connection"
  ON public.walmart_connections FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.members m
      WHERE m.id = walmart_connections.member_id
        AND m.user_id = (select auth.uid())
        AND m.deleted_at IS NULL
        AND m.household_id = walmart_connections.household_id
    )
  );

DROP POLICY IF EXISTS "Members can update own walmart connection" ON public.walmart_connections;
CREATE POLICY "Members can update own walmart connection"
  ON public.walmart_connections FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.members m
      WHERE m.id = walmart_connections.member_id
        AND m.user_id = (select auth.uid())
        AND m.deleted_at IS NULL
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.members m
      WHERE m.id = walmart_connections.member_id
        AND m.user_id = (select auth.uid())
        AND m.deleted_at IS NULL
        AND m.household_id = walmart_connections.household_id
    )
  );

-- ---------------------------------------------------------------------------
-- walmart_exports — household_id and list_id were never validated
-- ---------------------------------------------------------------------------
-- VULNERABILITY: same shape as above. `exported_by` was checked, but `household_id`
-- and `list_id` were not, so an export row could be planted in another household and
-- could point at another household's list.
DROP POLICY IF EXISTS "Members can insert walmart exports for own household" ON public.walmart_exports;
CREATE POLICY "Members can insert walmart exports for own household"
  ON public.walmart_exports FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.members m
      WHERE m.id = walmart_exports.exported_by
        AND m.user_id = (select auth.uid())
        AND m.deleted_at IS NULL
        AND m.household_id = walmart_exports.household_id
    )
    AND (
      walmart_exports.list_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.lists l
        WHERE l.id = walmart_exports.list_id
          AND l.household_id = walmart_exports.household_id
      )
    )
  );

DROP POLICY IF EXISTS "Members can update own walmart exports" ON public.walmart_exports;
CREATE POLICY "Members can update own walmart exports"
  ON public.walmart_exports FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.members m
      WHERE m.id = walmart_exports.exported_by
        AND m.user_id = (select auth.uid())
        AND m.deleted_at IS NULL
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.members m
      WHERE m.id = walmart_exports.exported_by
        AND m.user_id = (select auth.uid())
        AND m.deleted_at IS NULL
        AND m.household_id = walmart_exports.household_id
    )
    AND (
      walmart_exports.list_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.lists l
        WHERE l.id = walmart_exports.list_id
          AND l.household_id = walmart_exports.household_id
      )
    )
  );

-- ---------------------------------------------------------------------------
-- event_members / task_members — member_id was never bound to the household
-- ---------------------------------------------------------------------------
-- VULNERABILITY: 00026's policies are `FOR ALL USING (<event/task is in my
-- household>)` with no WITH CHECK, so PostgreSQL reuses the USING expression for
-- INSERT. `member_id` is completely unconstrained: an authenticated user who knows
-- any member UUID could attach that foreign member to one of their own events. The
-- name and colour of the foreign member then leak into the victim-free direction —
-- and, more importantly, into the joined read at
-- apps/web/src/app/(dashboard)/calendar/actions.ts:330, which selects
-- `event_members(member_id, member:members!member_id(id, name, color))` through the
-- service-role admin client and therefore renders whatever the junction row points
-- at, bypassing members RLS entirely.
-- FIX: require the member to belong to the same household as the event/task.
DROP POLICY IF EXISTS "Household members can manage event_members" ON public.event_members;
CREATE POLICY "Household members can manage event_members"
  ON public.event_members FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.events e
      JOIN public.members m ON m.id = event_members.member_id
      WHERE e.id = event_members.event_id
        AND e.household_id IN (SELECT public.get_user_household_ids())
        AND m.household_id = e.household_id
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.events e
      JOIN public.members m ON m.id = event_members.member_id
      WHERE e.id = event_members.event_id
        AND e.household_id IN (SELECT public.get_user_household_ids())
        AND m.household_id = e.household_id
    )
  );

DROP POLICY IF EXISTS "Household members can manage task_members" ON public.task_members;
CREATE POLICY "Household members can manage task_members"
  ON public.task_members FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.tasks t
      JOIN public.members m ON m.id = task_members.member_id
      WHERE t.id = task_members.task_id
        AND t.household_id IN (SELECT public.get_user_household_ids())
        AND m.household_id = t.household_id
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.tasks t
      JOIN public.members m ON m.id = task_members.member_id
      WHERE t.id = task_members.task_id
        AND t.household_id IN (SELECT public.get_user_household_ids())
        AND m.household_id = t.household_id
    )
  );

-- ---------------------------------------------------------------------------
-- task_completions / reward_redemptions — same unvalidated member_id pattern
-- ---------------------------------------------------------------------------
-- VULNERABILITY: 00002's "Members can create completions" and 00004's "Members can
-- create redemptions" validate only the task/reward side. `member_id` is free-form,
-- so a caller could credit stars to — or burn stars from — a member in another
-- household. Both tables feed the SUM() balance arithmetic inside deduct_stars(),
-- so this is also an integrity hole in the star economy, not just a tenancy leak.
DROP POLICY IF EXISTS "Members can create completions" ON public.task_completions;
CREATE POLICY "Members can create completions"
  ON public.task_completions FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.tasks t
      JOIN public.members m ON m.id = task_completions.member_id
      WHERE t.id = task_completions.task_id
        AND t.household_id IN (SELECT public.get_user_household_ids())
        AND m.household_id = t.household_id
    )
  );

DROP POLICY IF EXISTS "Members can create redemptions" ON public.reward_redemptions;
CREATE POLICY "Members can create redemptions"
  ON public.reward_redemptions FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.rewards r
      JOIN public.members m ON m.id = reward_redemptions.member_id
      WHERE r.id = reward_redemptions.reward_id
        AND r.household_id IN (SELECT public.get_user_household_ids())
        AND m.household_id = r.household_id
    )
  );

-- ###########################################################################
-- PART 2 — indexes
-- ###########################################################################

-- HOT PATH: deduct_stars() aggregates task_completions and reward_redemptions by
-- member_id on every redemption; neither column was indexed, so both SUM()s were
-- sequential scans over the whole table.
CREATE INDEX IF NOT EXISTS idx_task_completions_member_id
  ON public.task_completions(member_id);
CREATE INDEX IF NOT EXISTS idx_reward_redemptions_member_id
  ON public.reward_redemptions(member_id);

-- HOT PATH: get_user_household_ids() is called by essentially every RLS policy in
-- the schema and filters on exactly (user_id, deleted_at IS NULL). 00024's
-- idx_members_user_id covers the equality but not the soft-delete predicate; this
-- partial index matches the function's WHERE clause exactly and is much smaller.
CREATE INDEX IF NOT EXISTS idx_members_user_id_active
  ON public.members(user_id) WHERE deleted_at IS NULL;

-- Unindexed foreign keys: every one of these makes the parent-row DELETE do a
-- sequential scan of the child table to enforce ON DELETE CASCADE / SET NULL, and
-- several are also read paths (invite lookup, reward list, device list).
CREATE INDEX IF NOT EXISTS idx_household_invites_household_id
  ON public.household_invites(household_id);
CREATE INDEX IF NOT EXISTS idx_tasks_assigned_member_id
  ON public.tasks(assigned_member_id);
CREATE INDEX IF NOT EXISTS idx_rewards_household_id
  ON public.rewards(household_id);
CREATE INDEX IF NOT EXISTS idx_device_links_household_id
  ON public.device_links(household_id);
CREATE INDEX IF NOT EXISTS idx_sent_notifications_event_id
  ON public.sent_notifications(event_id);
CREATE INDEX IF NOT EXISTS idx_sent_notifications_member_id
  ON public.sent_notifications(member_id);

-- REDUNDANT: 00024 added idx_recipes_household_id on recipes(household_id), which
-- 00006 had already created as idx_recipes_household. Identical definition, so the
-- second one is pure write amplification.
DROP INDEX IF EXISTS public.idx_recipes_household_id;

-- ###########################################################################
-- PART 3 — mechanical policy rewrite: (select public.is_household_admin(...))
-- ###########################################################################
-- Per Supabase's RLS performance guidance, function calls in policy expressions are
-- wrapped in a scalar subquery so the planner can hoist them out of the per-row
-- path. NOTE, honestly: the hoist to an InitPlan only happens when the call has no
-- correlated argument. is_household_admin() takes the row's household_id, so for
-- multi-row statements this stays a per-row SubPlan; the win is confined to the
-- (very common) statements that are already filtered to a single household. The
-- rewrite is applied uniformly for consistency and because it is semantics-neutral.
--
-- Each policy below is also pinned to `TO authenticated`. Previously they applied to
-- PUBLIC, which made PostgreSQL evaluate is_household_admin() for `anon` requests as
-- well; the predicate could never be true for anon (auth.uid() is NULL), so this is
-- a pure narrowing with no behaviour change.
--
-- Every predicate below is reproduced verbatim from its defining migration apart
-- from the wrapping and the TO clause.

-- --- 00002: households -------------------------------------------------------
DROP POLICY IF EXISTS "Admins can update their households" ON public.households;
CREATE POLICY "Admins can update their households"
  ON public.households FOR UPDATE TO authenticated
  USING ((select public.is_household_admin(id)));

DROP POLICY IF EXISTS "Admins can delete their households" ON public.households;
CREATE POLICY "Admins can delete their households"
  ON public.households FOR DELETE TO authenticated
  USING ((select public.is_household_admin(id)));

-- --- 00002: members ----------------------------------------------------------
-- (the INSERT policy is rewritten in Part 1)
DROP POLICY IF EXISTS "Admins can update members" ON public.members;
CREATE POLICY "Admins can update members"
  ON public.members FOR UPDATE TO authenticated
  USING ((select public.is_household_admin(household_id)));

DROP POLICY IF EXISTS "Admins can delete members" ON public.members;
CREATE POLICY "Admins can delete members"
  ON public.members FOR DELETE TO authenticated
  USING ((select public.is_household_admin(household_id)));

-- --- 00002: events / tasks / lists -------------------------------------------
DROP POLICY IF EXISTS "Admins can delete events" ON public.events;
CREATE POLICY "Admins can delete events"
  ON public.events FOR DELETE TO authenticated
  USING ((select public.is_household_admin(household_id)));

DROP POLICY IF EXISTS "Admins can delete tasks" ON public.tasks;
CREATE POLICY "Admins can delete tasks"
  ON public.tasks FOR DELETE TO authenticated
  USING ((select public.is_household_admin(household_id)));

DROP POLICY IF EXISTS "Admins can delete lists" ON public.lists;
CREATE POLICY "Admins can delete lists"
  ON public.lists FOR DELETE TO authenticated
  USING ((select public.is_household_admin(household_id)));

-- --- 00002: household_invites ------------------------------------------------
DROP POLICY IF EXISTS "Admins can view invites for their households" ON public.household_invites;
CREATE POLICY "Admins can view invites for their households"
  ON public.household_invites FOR SELECT TO authenticated
  USING ((select public.is_household_admin(household_id)));

DROP POLICY IF EXISTS "Admins can create invites" ON public.household_invites;
CREATE POLICY "Admins can create invites"
  ON public.household_invites FOR INSERT TO authenticated
  WITH CHECK ((select public.is_household_admin(household_id)));

DROP POLICY IF EXISTS "Admins can update invites" ON public.household_invites;
CREATE POLICY "Admins can update invites"
  ON public.household_invites FOR UPDATE TO authenticated
  USING ((select public.is_household_admin(household_id)));

-- --- 00004: rewards ----------------------------------------------------------
DROP POLICY IF EXISTS "Admins can manage rewards" ON public.rewards;
CREATE POLICY "Admins can manage rewards"
  ON public.rewards FOR INSERT TO authenticated
  WITH CHECK ((select public.is_household_admin(household_id)));

DROP POLICY IF EXISTS "Admins can update rewards" ON public.rewards;
CREATE POLICY "Admins can update rewards"
  ON public.rewards FOR UPDATE TO authenticated
  USING ((select public.is_household_admin(household_id)));

DROP POLICY IF EXISTS "Admins can delete rewards" ON public.rewards;
CREATE POLICY "Admins can delete rewards"
  ON public.rewards FOR DELETE TO authenticated
  USING ((select public.is_household_admin(household_id)));

-- --- 00004: reward_redemptions ----------------------------------------------
DROP POLICY IF EXISTS "Admins can update redemptions" ON public.reward_redemptions;
CREATE POLICY "Admins can update redemptions"
  ON public.reward_redemptions FOR UPDATE TO authenticated
  USING (
    reward_id IN (
      SELECT r.id FROM public.rewards r
      WHERE r.household_id IN (SELECT public.get_user_household_ids())
        AND (select public.is_household_admin(r.household_id))
    )
  );

-- --- 00005: device_links -----------------------------------------------------
DROP POLICY IF EXISTS "Admins can manage devices" ON public.device_links;
CREATE POLICY "Admins can manage devices"
  ON public.device_links FOR INSERT TO authenticated
  WITH CHECK ((select public.is_household_admin(household_id)));

DROP POLICY IF EXISTS "Admins can update devices" ON public.device_links;
CREATE POLICY "Admins can update devices"
  ON public.device_links FOR UPDATE TO authenticated
  USING ((select public.is_household_admin(household_id)));

DROP POLICY IF EXISTS "Admins can delete devices" ON public.device_links;
CREATE POLICY "Admins can delete devices"
  ON public.device_links FOR DELETE TO authenticated
  USING ((select public.is_household_admin(household_id)));

-- --- 00006: recipes / meals --------------------------------------------------
DROP POLICY IF EXISTS "Admins can delete recipes" ON public.recipes;
CREATE POLICY "Admins can delete recipes"
  ON public.recipes FOR DELETE TO authenticated
  USING ((select public.is_household_admin(household_id)));

DROP POLICY IF EXISTS "Admins can delete meals" ON public.meals;
CREATE POLICY "Admins can delete meals"
  ON public.meals FOR DELETE TO authenticated
  USING ((select public.is_household_admin(household_id)));

-- --- 00007: albums / media ---------------------------------------------------
DROP POLICY IF EXISTS "Admins can delete albums" ON public.albums;
CREATE POLICY "Admins can delete albums"
  ON public.albums FOR DELETE TO authenticated
  USING ((select public.is_household_admin(household_id)));

DROP POLICY IF EXISTS "Admins can delete media" ON public.media;
CREATE POLICY "Admins can delete media"
  ON public.media FOR DELETE TO authenticated
  USING ((select public.is_household_admin(household_id)));

-- ---------------------------------------------------------------------------
-- household_has_members() — close the anon existence oracle (found in review)
-- ---------------------------------------------------------------------------
-- The function above is SECURITY DEFINER and reads public.members with RLS
-- bypassed, and Supabase's default grants hand EXECUTE to `anon` the moment it is
-- created. That turns it into a free existence oracle over arbitrary household
-- UUIDs for an unauthenticated caller holding only the publishable anon key:
--     POST /rest/v1/rpc/household_has_members {"h_id": "<any uuid>"}
-- Its sole legitimate caller is the members INSERT bootstrap policy above, which
-- is `TO authenticated`, so `anon` never needs it. PUBLIC is revoked as well so a
-- future role cannot inherit it.
--
-- This must live here rather than in 00030: 00030 runs first, when the function
-- does not exist yet, and a REVOKE on a missing function aborts the migration.
-- It must also come after the CREATE OR REPLACE above, because a re-run of this
-- file would otherwise restore the default grant.
REVOKE EXECUTE ON FUNCTION public.household_has_members(uuid) FROM PUBLIC, anon;
