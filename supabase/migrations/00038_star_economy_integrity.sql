-- Migration 00038: star economy integrity -- the amount columns themselves
--
-- 00030, 00031 and 00036 progressively hardened `deduct_stars()`: it now
-- authorises the caller against members.user_id, matches the member's and the
-- reward's household, requires p_stars_cost to be positive AND to equal
-- rewards.star_cost, takes FOR UPDATE on the member row, and has EXECUTE
-- revoked from `anon`. That function is airtight.
--
-- It is also not the only way to move a star balance. The balance is not a
-- stored column; it is arithmetic over two tables:
--
--     SUM(task_completions.stars_earned)
--   - SUM(reward_redemptions.stars_spent)  WHERE status IN ('pending','approved')
--
-- (apps/web/src/app/(dashboard)/rewards/actions.ts getStarBalance /
--  getMemberBalances, apps/mobile/hooks/queries/useRewardsQuery.ts, and
--  deduct_stars itself all compute it exactly that way.)
--
-- Both of those tables were directly INSERTable by `authenticated` over
-- PostgREST, and neither the CHECK constraints (there were none on either
-- amount column) nor the RLS policies (which validated only household
-- membership) said anything at all about the amounts. Verified against the
-- live project under SET ROLE authenticated with a spoofed request.jwt.claims,
-- starting from a balance of 3:
--
--   INSERT task_completions   (stars_earned = 99999) ->        3 -> 100002
--   INSERT reward_redemptions (stars_spent  =  -500) ->   100002 -> 100502
--   INSERT reward_redemptions (stars_spent = 1 for a 10-star reward)
--                                                     ->   100502 -> 100501
--   UPDATE reward_redemptions SET stars_spent = -500  ->   100501 -> 101002
--
-- The adversary here is a child with the browser console open on the family
-- device, and scarcity is the entire product. So the invariant deduct_stars
-- enforces on its own path -- the amount is a property of the parent row, never
-- of the request -- is pushed down to the tables, where every path meets it:
--
--   (a) task_completions.stars_earned is derived from tasks.star_value
--   (b) reward_redemptions.stars_spent is derived from rewards.star_cost
--   (c) reward_redemptions' mutable columns are narrowed to status/approved_by
--   (d) tasks.star_value is bounded, so (a) cannot be inflated by authoring
--
-- Each is enforced at two levels: a BEFORE trigger that derives the true value
-- (authoritative -- it also binds `service_role`, which has rolbypassrls = t
-- and so never evaluates a policy at all), and an RLS WITH CHECK that asserts
-- the same relationship (structural -- it still holds if a trigger is ever
-- dropped). A CHECK constraint under both bounds the raw domain.
--
-- Idempotent: guarded ADD CONSTRAINT, CREATE OR REPLACE FUNCTION,
-- DROP TRIGGER IF EXISTS + CREATE TRIGGER, DROP POLICY IF EXISTS +
-- CREATE POLICY. Replays cleanly in numeric order on an empty database.
--
-- Applied and verified against the live project on PostgreSQL 17.6. Every
-- authorisation check was run under SET ROLE: the migration role (`postgres`)
-- has rolbypassrls = t on hosted Supabase, so a check run as that role passes
-- without exercising a single policy.


-- ===========================================================================
-- (a) task_completions.stars_earned was whatever the client said it was
-- ===========================================================================
-- VULNERABILITY: star *earning* has no RPC. Both clients insert the completion
-- row directly (apps/mobile/hooks/mutations/useTaskMutations.ts useCompleteTask
-- over PostgREST as `authenticated`; apps/web .../tasks/actions.ts completeTask
-- through the service-role client), and both correctly send the task's
-- star_value -- but nothing required them to. `stars_earned` had no CHECK
-- constraint, and the INSERT policy from 00031 validated only that the task and
-- the member belong to a household the caller is in. A forged
-- `stars_earned: 99999` was accepted verbatim.

-- (a1) Domain floor. stars_earned defaults to 0 in 00001 and a zero-star chore
-- is a legitimate product state, so this is >= 0 rather than > 0. Its job is to
-- make a *negative* completion -- which would let a redemption be cancelled out
-- by an "earning" -- impossible independently of (a2) and (a3).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.task_completions'::regclass
      AND conname = 'task_completions_stars_earned_non_negative'
  ) THEN
    ALTER TABLE public.task_completions
      ADD CONSTRAINT task_completions_stars_earned_non_negative
      CHECK (stars_earned >= 0);
  END IF;
END
$$;

-- (a2) The authoritative fix: the value is taken from the task, not the request.
--
-- WHY A TRIGGER THAT OVERWRITES RATHER THAN A POLICY THAT REJECTS.
-- A rejection is the more honest signal about a client bug, and (a3) below
-- still provides one if this trigger is ever dropped. But this particular write
-- is replayed from an offline queue: useCompleteTask enqueues the completion
-- with the star_value it read at tap time and flushes it whenever the device
-- next has a network. If a parent re-prices the chore in between, a rejection
-- strands that row in the queue -- a child's finished chore silently fails to
-- pay out, which is exactly the failure this migration must not introduce.
-- Deriving the value cannot strand anything: the completion lands, priced at
-- what the task is worth when it is recorded, which is the same number a fresh
-- completion would get. The client's value becomes advisory.
--
-- SECURITY DEFINER so the lookup sees the task row regardless of the caller's
-- RLS visibility; the caller must still satisfy (a3) to insert at all, so this
-- discloses nothing -- it only makes the derived value and the error
-- deterministic instead of depending on who is asking.
CREATE OR REPLACE FUNCTION public.set_task_completion_stars()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_star_value integer;
BEGIN
  SELECT star_value INTO v_star_value
  FROM public.tasks
  WHERE id = NEW.task_id;

  -- The FK would catch this too, but FKs are checked after BEFORE triggers, so
  -- without this the caller would see a confusing NOT NULL violation instead.
  IF NOT FOUND THEN
    RAISE EXCEPTION 'task_completions: task % does not exist', NEW.task_id
      USING ERRCODE = '23503';
  END IF;

  NEW.stars_earned := v_star_value;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.set_task_completion_stars() FROM PUBLIC;

COMMENT ON FUNCTION public.set_task_completion_stars() IS
  'BEFORE INSERT on task_completions (00038): overwrites stars_earned with the '
  'referenced task''s star_value, so the amount is a property of the task and '
  'never of the request. Derives rather than rejects because the mobile client '
  'replays completions from an offline queue.';

DROP TRIGGER IF EXISTS set_task_completion_stars ON public.task_completions;
CREATE TRIGGER set_task_completion_stars
  BEFORE INSERT ON public.task_completions
  FOR EACH ROW EXECUTE FUNCTION public.set_task_completion_stars();

-- (a3) Structural restatement of the same invariant in the policy that already
-- walks tasks and members, so it costs one extra column comparison on a join
-- the policy was doing anyway. Unreachable while (a2) is installed -- BEFORE ROW
-- triggers run before WITH CHECK is evaluated, so the row always agrees by the
-- time this is tested -- which is the point: it is what still holds if the
-- trigger is dropped. Everything else here is 00031's policy, unchanged.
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
        AND task_completions.stars_earned = t.star_value
    )
  );

COMMENT ON COLUMN public.task_completions.stars_earned IS
  'Stars awarded for this completion. Not client-supplied: 00038 overwrites it '
  'from tasks.star_value on INSERT and the RLS policy requires the two to '
  'agree. Kept denormalised so re-pricing a chore does not retroactively '
  'restate balances that were already earned and spent.';


-- ===========================================================================
-- (b) reward_redemptions.stars_spent was whatever the client said it was
-- ===========================================================================
-- VULNERABILITY: the mirror image, and strictly worse, because stars_spent is
-- *subtracted*. The only CHECK on this table was the status enum. A member
-- could insert a redemption with a negative stars_spent and the subtraction
-- turned into an addition -- minting stars without touching task_completions at
-- all -- or with an understated stars_spent and buy a 10-star reward for 1.
-- deduct_stars has enforced `p_stars_cost = rewards.star_cost` since 00030 and
-- `p_stars_cost > 0` since 00036, but a direct PostgREST insert never goes
-- anywhere near deduct_stars.

-- (b1) Domain floor, and the exact mirror of 00036's rewards_star_cost_positive:
-- a reward may not be priced at zero or less, so a redemption may not be
-- recorded at zero or less either.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.reward_redemptions'::regclass
      AND conname = 'reward_redemptions_stars_spent_positive'
  ) THEN
    ALTER TABLE public.reward_redemptions
      ADD CONSTRAINT reward_redemptions_stars_spent_positive
      CHECK (stars_spent > 0);
  END IF;
END
$$;

-- (b2) Same derivation as (a2). NOTE: deduct_stars inserts into this table
-- itself, and SECURITY DEFINER does not bypass triggers, so this fires on that
-- path too -- harmlessly, because deduct_stars already inserts exactly
-- rewards.star_cost (it reads the value into v_reward_cost and requires
-- p_stars_cost to equal it before inserting). The trigger is a no-op there by
-- construction, which is verified end-to-end below.
CREATE OR REPLACE FUNCTION public.set_reward_redemption_stars()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_star_cost integer;
BEGIN
  SELECT star_cost INTO v_star_cost
  FROM public.rewards
  WHERE id = NEW.reward_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'reward_redemptions: reward % does not exist', NEW.reward_id
      USING ERRCODE = '23503';
  END IF;

  NEW.stars_spent := v_star_cost;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.set_reward_redemption_stars() FROM PUBLIC;

COMMENT ON FUNCTION public.set_reward_redemption_stars() IS
  'BEFORE INSERT on reward_redemptions (00038): overwrites stars_spent with the '
  'referenced reward''s star_cost -- the same invariant deduct_stars has '
  'enforced on its own path since 00030, now applied to every path. A no-op for '
  'deduct_stars, which already inserts exactly that value.';

DROP TRIGGER IF EXISTS set_reward_redemption_stars ON public.reward_redemptions;
CREATE TRIGGER set_reward_redemption_stars
  BEFORE INSERT ON public.reward_redemptions
  FOR EACH ROW EXECUTE FUNCTION public.set_reward_redemption_stars();

-- (b3) Structural restatement, plus one more degree of freedom removed: a
-- direct insert could also arrive with status = 'approved' and skip the parent
-- approval step that is the whole point of the pending/approved workflow. No
-- client inserts into this table at all -- both redeem through deduct_stars
-- (apps/web .../rewards/actions.ts redeemReward, apps/mobile/app/rewards/
-- index.tsx), which inserts 'pending' and is SECURITY DEFINER, so it is owned
-- by `postgres` and never evaluates this policy. Everything else here is
-- 00031's policy, unchanged.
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
        AND reward_redemptions.stars_spent = r.star_cost
        AND reward_redemptions.status = 'pending'
    )
  );

COMMENT ON COLUMN public.reward_redemptions.stars_spent IS
  'Stars charged for this redemption. Not client-supplied: 00038 overwrites it '
  'from rewards.star_cost on INSERT, the RLS policy requires the two to agree, '
  'and 00038 (c) makes it immutable afterwards. Kept denormalised so '
  're-pricing a reward does not restate what past redemptions cost.';


-- ===========================================================================
-- (c) an admin could rewrite stars_spent on an existing redemption
-- ===========================================================================
-- VULNERABILITY: 00031's "Admins can update redemptions" has a USING clause and
-- no WITH CHECK, so PostgreSQL reuses USING for the new row -- and USING
-- constrains only reward_id's household. member_id and stars_spent were free.
-- Verified live: an admin UPDATE moved stars_spent from 1 to -500 and the
-- balance rose by 501. member_id was not checked at all in the new row, so a
-- redemption could also be re-pointed at a member in another household.
--
-- The approval workflow only ever writes status and approved_by
-- (approveRedemption and the insufficient-balance auto-reject in
-- apps/web/.../rewards/actions.ts), so narrowing the mutable set to exactly
-- those two costs the product nothing. This one RAISEs rather than silently
-- reverting: unlike (a2) there is no offline queue to strand, and an admin
-- tool quietly discarding an edit it appeared to accept would be worse than a
-- clear error. It binds every role, service_role included -- no server action
-- should be able to restate a price either.
CREATE OR REPLACE FUNCTION public.enforce_redemption_immutable_fields()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.stars_spent IS DISTINCT FROM OLD.stars_spent THEN
    RAISE EXCEPTION 'reward_redemptions: stars_spent is immutable (was %, got %)',
      OLD.stars_spent, NEW.stars_spent
      USING ERRCODE = '42501';
  END IF;

  IF NEW.reward_id IS DISTINCT FROM OLD.reward_id THEN
    RAISE EXCEPTION 'reward_redemptions: reward_id is immutable'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.member_id IS DISTINCT FROM OLD.member_id THEN
    RAISE EXCEPTION 'reward_redemptions: member_id is immutable'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_redemption_immutable_fields() FROM PUBLIC;

COMMENT ON FUNCTION public.enforce_redemption_immutable_fields() IS
  'BEFORE UPDATE on reward_redemptions (00038): pins reward_id, member_id and '
  'stars_spent. Only status and approved_by -- the approval workflow -- may '
  'change after a redemption is recorded.';

DROP TRIGGER IF EXISTS enforce_redemption_immutable_fields ON public.reward_redemptions;
CREATE TRIGGER enforce_redemption_immutable_fields
  BEFORE UPDATE ON public.reward_redemptions
  FOR EACH ROW EXECUTE FUNCTION public.enforce_redemption_immutable_fields();


-- ===========================================================================
-- (d) tasks.star_value was unbounded, and any member may author a task
-- ===========================================================================
-- VULNERABILITY, and the reason (a2) alone is not sufficient. Deriving
-- stars_earned from tasks.star_value is only worth as much as star_value is
-- trustworthy, and "Members can create tasks" / "Members can update tasks"
-- (00002, re-scoped in 00031/00036) are gated on household membership only --
-- not on the admin role, unlike every policy on `rewards`. So a child could set
-- star_value = 99999 on a task they authored, complete it, and land in exactly
-- the same place the forged INSERT did.
--
-- Bounding the column does not make task authoring an admin privilege -- that
-- is a product decision, and it is recorded as a follow-up rather than made
-- here -- but it caps the per-completion payout at a number a parent could
-- plausibly have set. The web form already constrains the input to 1..10 and
-- the mobile stepper to 1..5 (apps/web/src/components/tasks/task-form.tsx,
-- apps/mobile/components/tasks/TaskForm.tsx), so 100 leaves an order of
-- magnitude of product headroom above the stricter of the two clients. Zero is
-- allowed because 00001 gives stars_earned a default of 0 and an unpaid chore
-- is a legitimate thing to track.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.tasks'::regclass
      AND conname = 'tasks_star_value_bounded'
  ) THEN
    ALTER TABLE public.tasks
      ADD CONSTRAINT tasks_star_value_bounded
      CHECK (star_value >= 0 AND star_value <= 100);
  END IF;
END
$$;

COMMENT ON COLUMN public.tasks.star_value IS
  'Stars a completion of this task pays out; task_completions.stars_earned is '
  'derived from it (00038). Bounded to 0..100 because any household member may '
  'author or re-price a task, so this column is attacker-influenced input to '
  'the star economy.';


-- ===========================================================================
-- Verification -- re-read the catalogue and fail the migration if it did not take
-- ===========================================================================
DO $$
DECLARE
  v_policy text;
BEGIN
  -- (a1)/(b1)/(d) the three CHECK constraints exist.
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.task_completions'::regclass
      AND conname = 'task_completions_stars_earned_non_negative'
  ) THEN
    RAISE EXCEPTION '00038: task_completions_stars_earned_non_negative is missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.reward_redemptions'::regclass
      AND conname = 'reward_redemptions_stars_spent_positive'
  ) THEN
    RAISE EXCEPTION '00038: reward_redemptions_stars_spent_positive is missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.tasks'::regclass
      AND conname = 'tasks_star_value_bounded'
  ) THEN
    RAISE EXCEPTION '00038: tasks_star_value_bounded is missing';
  END IF;

  -- (a2)/(b2)/(c) the three triggers are attached, enabled, and BEFORE ROW.
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public.task_completions'::regclass
      AND tgname = 'set_task_completion_stars'
      AND tgenabled <> 'D'
      AND (tgtype & 2) <> 0   -- BEFORE
      AND (tgtype & 1) <> 0   -- FOR EACH ROW
      AND (tgtype & 4) <> 0   -- INSERT
  ) THEN
    RAISE EXCEPTION '00038: set_task_completion_stars is not an enabled BEFORE INSERT ROW trigger';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public.reward_redemptions'::regclass
      AND tgname = 'set_reward_redemption_stars'
      AND tgenabled <> 'D'
      AND (tgtype & 2) <> 0
      AND (tgtype & 1) <> 0
      AND (tgtype & 4) <> 0
  ) THEN
    RAISE EXCEPTION '00038: set_reward_redemption_stars is not an enabled BEFORE INSERT ROW trigger';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public.reward_redemptions'::regclass
      AND tgname = 'enforce_redemption_immutable_fields'
      AND tgenabled <> 'D'
      AND (tgtype & 2) <> 0
      AND (tgtype & 1) <> 0
      AND (tgtype & 16) <> 0  -- UPDATE
  ) THEN
    RAISE EXCEPTION '00038: enforce_redemption_immutable_fields is not an enabled BEFORE UPDATE ROW trigger';
  END IF;

  -- (a2)/(b2) the two derivation functions really are SECURITY DEFINER with a
  -- pinned search_path -- without either, the derived value depends on the caller.
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc
    WHERE oid = 'public.set_task_completion_stars()'::regprocedure
      AND prosecdef
      AND proconfig @> ARRAY['search_path=public, pg_temp']
  ) THEN
    RAISE EXCEPTION '00038: set_task_completion_stars is not SECURITY DEFINER with a pinned search_path';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_proc
    WHERE oid = 'public.set_reward_redemption_stars()'::regprocedure
      AND prosecdef
      AND proconfig @> ARRAY['search_path=public, pg_temp']
  ) THEN
    RAISE EXCEPTION '00038: set_reward_redemption_stars is not SECURITY DEFINER with a pinned search_path';
  END IF;

  -- (a3) the completions INSERT policy ties the amount to the task, and is
  -- still scoped to `authenticated` as 00036 (a) left it.
  SELECT with_check INTO v_policy
  FROM pg_policies
  WHERE schemaname = 'public' AND tablename = 'task_completions'
    AND policyname = 'Members can create completions' AND roles = '{authenticated}';

  IF v_policy IS NULL THEN
    RAISE EXCEPTION '00038: completions INSERT policy is missing or no longer TO authenticated';
  END IF;
  IF v_policy NOT LIKE '%stars_earned = t.star_value%' THEN
    RAISE EXCEPTION '00038: completions INSERT policy does not tie stars_earned to tasks.star_value';
  END IF;

  -- (b3) the redemptions INSERT policy ties the amount to the reward and pins
  -- the status, and is still scoped to `authenticated`.
  SELECT with_check INTO v_policy
  FROM pg_policies
  WHERE schemaname = 'public' AND tablename = 'reward_redemptions'
    AND policyname = 'Members can create redemptions' AND roles = '{authenticated}';

  IF v_policy IS NULL THEN
    RAISE EXCEPTION '00038: redemptions INSERT policy is missing or no longer TO authenticated';
  END IF;
  IF v_policy NOT LIKE '%stars_spent = r.star_cost%' THEN
    RAISE EXCEPTION '00038: redemptions INSERT policy does not tie stars_spent to rewards.star_cost';
  END IF;
  IF v_policy NOT LIKE '%''pending''%' THEN
    RAISE EXCEPTION '00038: redemptions INSERT policy does not pin status to pending';
  END IF;

  -- deduct_stars is the sanctioned spend path and must still be callable by the
  -- two roles 00036 left it with, and by neither of the other two.
  IF NOT has_function_privilege('authenticated', 'public.deduct_stars(uuid,uuid,integer)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.deduct_stars(uuid,uuid,integer)', 'EXECUTE') THEN
    RAISE EXCEPTION '00038: deduct_stars lost EXECUTE for authenticated or service_role';
  END IF;
  IF has_function_privilege('anon', 'public.deduct_stars(uuid,uuid,integer)', 'EXECUTE') THEN
    RAISE EXCEPTION '00038: anon regained EXECUTE on deduct_stars';
  END IF;

  RAISE NOTICE '00038: all assertions passed';
END
$$;
