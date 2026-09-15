-- Migration 00033: monetization foundation
--
-- Adds the billing / metering schema described in docs/prd-monetization-layer.md:
--
--   subscriptions            authoritative tier state (households.is_premium is a cache)
--   usage_events             append-only AI + import meter, with REAL token counts
--   usage_counters           atomic check-and-increment gate for those meters
--   stripe_webhook_events    webhook idempotency ledger
--   referrals                FR-16..18
--   grocery_affiliate_events FR-21..22
--
-- DELIBERATE DEVIATIONS FROM THE PRD's §7 DATA MODEL — see the PR body:
--
--   1. The PRD numbers these 00030..00034. Those slots are taken by other
--      in-flight PRs, so everything lands in a single 00033 instead.
--   2. The PRD's usage_events stores only (household_id, event_type, metadata).
--      That cannot support cost-based limiting: the PRD assumed $0.01-$0.05 per
--      AI call, but generateMealPlan runs at max_tokens 16384 against Sonnet's
--      $3/$15-per-MTok pricing, i.e. up to ~$0.25 for one call. Counting calls
--      therefore does not bound spend. usage_events here carries model,
--      input_tokens, output_tokens and a computed cost_usd so the limit can be a
--      budget. The token columns are the source of truth; cost_usd is derived and
--      can be recomputed if the pricing table changes.
--   3. usage_counters is added because "count the rows then decide" is not
--      atomic (PRD R5 flags this exact race). The counter is the gate;
--      usage_events remains the append-only audit trail.
--
-- DEPENDS ON 00030 (PR #21): that migration revoked column-level UPDATE on
-- households.is_premium from anon/authenticated, making it service-role-only.
-- Before 00030, any household admin could self-grant premium from the browser
-- console. This migration deliberately does NOT re-grant or re-revoke that
-- column — it only adds the writer (the Stripe webhook, which uses the service
-- role and so bypasses both RLS and column grants).
--
-- NOT EXECUTED AGAINST A LIVE DATABASE. The Supabase project this was written
-- for (pqkexysbpkwziigarvul) has been deleted. Validated by replaying the whole
-- 00001..00033 chain against a throwaway Postgres 15 container with shims for
-- auth.uid(), auth.role(), the storage schema and the PostgREST roles, exactly
-- as 00030/00031 were. Verify against staging before applying to production.
--
-- Idempotent throughout: IF NOT EXISTS / DROP POLICY IF EXISTS / CREATE OR
-- REPLACE, per supabase/migrations/README.md conventions.

-- ===========================================================================
-- subscriptions — authoritative tier state
-- ===========================================================================
-- FR-8: this table wins over households.is_premium if the two ever disagree.
-- All feature gating reads this; is_premium survives only as a denormalised
-- cache for the handful of call sites that have not migrated yet.

CREATE TABLE IF NOT EXISTS public.subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,

  stripe_customer_id text,
  stripe_subscription_id text,
  stripe_price_id text,

  tier text NOT NULL DEFAULT 'free'
    CHECK (tier IN ('free', 'plus', 'pro')),
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'trialing', 'past_due', 'canceled', 'incomplete', 'unpaid')),

  billing_interval text CHECK (billing_interval IN ('month', 'year')),
  current_period_start timestamptz,
  current_period_end timestamptz,
  trial_end timestamptz,
  cancel_at_period_end boolean NOT NULL DEFAULT false,

  -- Stripe does not guarantee webhook ordering. The handler refuses to apply an
  -- event whose Stripe-side creation time is older than the one already applied,
  -- so a delayed `customer.subscription.updated` cannot resurrect a cancelled
  -- plan. NULL means "nothing applied yet", which never blocks.
  last_stripe_event_at timestamptz,

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- One subscription per household. A unique INDEX, not a unique CONSTRAINT: an
-- earlier revision of this comment claimed a constraint was required and then
-- created an index anyway. Both are fine here -- ON CONFLICT (household_id)
-- infers its arbiter from any unique index on that column, constraint-backed or
-- not -- so the index stands and only the comment was wrong.
CREATE UNIQUE INDEX IF NOT EXISTS idx_subscriptions_household
  ON public.subscriptions (household_id);

-- The webhook resolves household from customer/subscription id on every event.
CREATE UNIQUE INDEX IF NOT EXISTS idx_subscriptions_stripe_sub
  ON public.subscriptions (stripe_subscription_id)
  WHERE stripe_subscription_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_subscriptions_stripe_customer
  ON public.subscriptions (stripe_customer_id)
  WHERE stripe_customer_id IS NOT NULL;

-- Trial-reminder job (FR-13) scans trialing rows by trial_end.
CREATE INDEX IF NOT EXISTS idx_subscriptions_trial_end
  ON public.subscriptions (trial_end)
  WHERE status = 'trialing';

DROP TRIGGER IF EXISTS set_subscriptions_updated_at ON public.subscriptions;
CREATE TRIGGER set_subscriptions_updated_at
  BEFORE UPDATE ON public.subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;

-- Members of the household may read their own subscription; nobody may read
-- anyone else's. The subquery goes through the SECURITY DEFINER helper rather
-- than an inline `SELECT ... FROM members`, because an inline subquery inside a
-- policy is itself filtered by members' RLS (see README, "Conventions").
DROP POLICY IF EXISTS "Members can view own household subscription"
  ON public.subscriptions;
CREATE POLICY "Members can view own household subscription"
  ON public.subscriptions FOR SELECT TO authenticated
  USING (household_id IN (SELECT public.get_user_household_ids()));

-- No INSERT / UPDATE / DELETE policy exists, so only the service role (which
-- bypasses RLS) can write. Privileges are revoked as well: RLS is not consulted
-- at all if the role lacks the table privilege, so this holds even if a
-- permissive policy is added here by mistake later.
--
-- REVOKE ALL then GRANT SELECT, rather than naming the write privileges. Two
-- reasons, both found by replaying this file against a local Postgres seeded
-- with Supabase's default grants:
--   * TRUNCATE is included in Supabase's `GRANT ALL ON TABLES` default, and
--     TRUNCATE IS NOT SUBJECT TO RLS. A policy set that perfectly isolates
--     households still lets any authenticated user empty the whole table.
--   * TRIGGER would let a client attach its own trigger to a billing table.
-- `anon` gets nothing back: the SELECT policy is `TO authenticated`, so a grant
-- to anon would be dead weight that only invites a future policy mistake.
REVOKE ALL ON TABLE public.subscriptions FROM anon, authenticated;
GRANT SELECT ON TABLE public.subscriptions TO authenticated;

COMMENT ON TABLE public.subscriptions IS
  'Authoritative subscription tier state (PRD FR-8). Written ONLY by the Stripe '
  'webhook at /api/webhooks/stripe using the service-role client. Household '
  'members may SELECT their own row; INSERT/UPDATE/DELETE are revoked from anon '
  'and authenticated. households.is_premium is a denormalised cache of this '
  'table and loses any disagreement.';

COMMENT ON COLUMN public.subscriptions.last_stripe_event_at IS
  'Stripe-side created timestamp of the most recently applied event. Guards '
  'against out-of-order webhook delivery; the handler drops any event older '
  'than this.';

-- ---------------------------------------------------------------------------
-- Every household needs a row. Two halves: backfill for households that already
-- exist, and a trigger so new ones (including those the mobile app inserts with
-- the end user's own client) get one without the app having to remember.
-- ---------------------------------------------------------------------------

INSERT INTO public.subscriptions (household_id, tier, status)
SELECT h.id,
       CASE WHEN COALESCE(h.is_premium, false) THEN 'plus' ELSE 'free' END,
       'active'
FROM public.households h
ON CONFLICT (household_id) DO NOTHING;

-- SECURITY DEFINER because the inserting session is `authenticated`, which has
-- no INSERT privilege on subscriptions (by design, above). search_path is
-- pinned per README conventions. It derives nothing from auth.uid() and can
-- only ever insert a free row keyed to the household being created, so there is
-- no escalation surface.
CREATE OR REPLACE FUNCTION public.ensure_household_subscription()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  INSERT INTO public.subscriptions (household_id, tier, status)
  VALUES (new.id, 'free', 'active')
  ON CONFLICT (household_id) DO NOTHING;
  RETURN new;
END;
$$;

-- Revoking from PUBLIC alone is a NO-OP here (found in review): Supabase's
-- default privileges GRANT EXECUTE directly to `anon` and `authenticated`, and a
-- direct grant is not removed by revoking the PUBLIC pseudo-role. Both must be
-- named explicitly. This function is a trigger body and is never called
-- directly; the trigger fires as the table owner regardless of the caller's
-- EXECUTE privilege, so household creation is unaffected.
REVOKE ALL ON FUNCTION public.ensure_household_subscription() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ensure_household_subscription() FROM anon, authenticated;

DROP TRIGGER IF EXISTS create_subscription_for_household ON public.households;
CREATE TRIGGER create_subscription_for_household
  AFTER INSERT ON public.households
  FOR EACH ROW EXECUTE FUNCTION public.ensure_household_subscription();

-- ===========================================================================
-- usage_events — append-only meter with real token counts
-- ===========================================================================
-- FR-9, amended: the PRD's call-count-only shape cannot bound spend. See the
-- header note. input_tokens/output_tokens are what the Anthropic API actually
-- billed; cost_usd is computed from them by lib/billing/model-pricing.ts at
-- insert time and stored so a month's spend is one SUM() rather than a
-- re-pricing pass over every row.

CREATE TABLE IF NOT EXISTS public.usage_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
  member_id uuid REFERENCES public.members(id) ON DELETE SET NULL,

  event_type text NOT NULL CHECK (event_type IN (
    'ai_recipe',
    'ai_recipe_image',
    'ai_meal_plan',
    'magic_import_image',
    'magic_import_pdf',
    'magic_import_text',
    'grocery_normalize'
  )),

  -- Limit bucket the event counts against. Several event_types share one
  -- bucket (PRD FR-9's "Limit category" column), so it is stored rather than
  -- re-derived at query time.
  category text NOT NULL CHECK (category IN (
    'ai_recipes', 'ai_meal_plans', 'magic_imports', 'grocery'
  )),

  model text,
  input_tokens integer NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  output_tokens integer NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  -- Wide enough for a fraction of a cent; a single call is ~0.25 at worst.
  cost_usd numeric(12, 6) NOT NULL DEFAULT 0 CHECK (cost_usd >= 0),

  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- PRD-specified index: per-category counting for a period.
CREATE INDEX IF NOT EXISTS idx_usage_events_lookup
  ON public.usage_events (household_id, event_type, created_at);

-- The cost budget sums ALL event types for a household over a period, which the
-- index above can only serve by scanning every event_type branch. Worth a
-- second index on an append-only table: it is read on every gated AI call.
CREATE INDEX IF NOT EXISTS idx_usage_events_household_created
  ON public.usage_events (household_id, created_at DESC);

ALTER TABLE public.usage_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Members can view own household usage" ON public.usage_events;
CREATE POLICY "Members can view own household usage"
  ON public.usage_events FOR SELECT TO authenticated
  USING (household_id IN (SELECT public.get_user_household_ids()));

-- Append-only, service-role-written. TRUNCATE in particular must go: it is not
-- subject to RLS, so leaving Supabase's default grant in place would let any
-- authenticated user wipe every household's meter and reset all quotas.
REVOKE ALL ON TABLE public.usage_events FROM anon, authenticated;
GRANT SELECT ON TABLE public.usage_events TO authenticated;

COMMENT ON TABLE public.usage_events IS
  'Append-only AI/import meter. One row per billed provider call, carrying the '
  'real input/output token counts and the USD cost derived from them. Written '
  'only by the service-role client from server actions. Never UPDATEd.';

-- ===========================================================================
-- usage_counters — the atomic gate
-- ===========================================================================
-- PRD R5: "usage metering race condition (concurrent AI calls bypass limit)".
-- Counting usage_events rows and then deciding is read-then-write and races.
-- This table is the check-and-increment surface; `version` is the optimistic
-- lock, generalising the households.settings compare-and-swap loop in
-- meals/actions.ts (checkAndIncrementAILimit) to arbitrary periods and buckets.

CREATE TABLE IF NOT EXISTS public.usage_counters (
  household_id uuid NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
  -- First day of the billing period, UTC. Monthly today; a date rather than a
  -- text label so a future weekly/period-aligned window is a value change.
  period_start date NOT NULL,
  category text NOT NULL CHECK (category IN (
    'ai_recipes', 'ai_meal_plans', 'magic_imports', 'grocery'
  )),

  call_count integer NOT NULL DEFAULT 0 CHECK (call_count >= 0),
  cost_usd numeric(12, 6) NOT NULL DEFAULT 0 CHECK (cost_usd >= 0),

  -- Bumped on every successful write. A conditional UPDATE ... WHERE version = N
  -- that matches zero rows means someone else got there first; the caller
  -- re-reads and retries.
  version bigint NOT NULL DEFAULT 0,

  updated_at timestamptz NOT NULL DEFAULT now(),

  PRIMARY KEY (household_id, period_start, category)
);

ALTER TABLE public.usage_counters ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Members can view own household usage counters"
  ON public.usage_counters;
CREATE POLICY "Members can view own household usage counters"
  ON public.usage_counters FOR SELECT TO authenticated
  USING (household_id IN (SELECT public.get_user_household_ids()));

-- Same reasoning as usage_events: TRUNCATE bypasses RLS and would reset every
-- household's quota at once, which is the single most valuable write in the
-- whole schema to an attacker.
REVOKE ALL ON TABLE public.usage_counters FROM anon, authenticated;
GRANT SELECT ON TABLE public.usage_counters TO authenticated;

COMMENT ON TABLE public.usage_counters IS
  'Atomic quota counters, one row per (household, period, limit category). '
  '`version` is an optimistic lock: writers conditionally UPDATE on the version '
  'they read and retry on a zero-row result. Service-role writes only.';

-- ===========================================================================
-- stripe_webhook_events — idempotency ledger
-- ===========================================================================
-- PRD FR-3 / NFR-9. Stripe retries delivery, and it can deliver the same event
-- to two instances concurrently. The ledger is CLAIMED before any side effect
-- and only marked completed afterwards, so:
--
--   * a duplicate delivery of an already-completed event does no work;
--   * a delivery racing an in-flight one does no work;
--   * an event whose handler crashed is left `failed` and may be re-claimed,
--     so a transient DB error does not silently drop a subscription change;
--   * an event whose WORKER died outright -- crash, timeout, SIGTERM mid-deploy --
--     never reaches markEventFailed() and is stranded in `processing`. Such a row
--     becomes re-claimable after 15 minutes (see the reaper in the ON CONFLICT
--     clause below), so a dead process cannot permanently swallow a billing event.
--
-- Claiming is done by claim_stripe_webhook_event() below, in ONE statement, so
-- there is no window between the check and the claim.

CREATE TABLE IF NOT EXISTS public.stripe_webhook_events (
  id text PRIMARY KEY,                       -- Stripe event id, evt_xxx
  event_type text NOT NULL,
  status text NOT NULL DEFAULT 'processing'
    CHECK (status IN ('processing', 'completed', 'failed')),
  attempts integer NOT NULL DEFAULT 1 CHECK (attempts >= 0),
  last_error text,
  stripe_created_at timestamptz,
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);

-- Supports the 90-day purge the PRD calls for.
CREATE INDEX IF NOT EXISTS idx_stripe_webhook_events_received
  ON public.stripe_webhook_events (received_at);

-- RLS on with ZERO policies, matching synced_calendar_tokens (00011) and
-- google_drive_connections (00030). This table is billing infrastructure and no
-- end user has any business reading it; privileges are revoked as well.
ALTER TABLE public.stripe_webhook_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.stripe_webhook_events FROM anon, authenticated;

COMMENT ON TABLE public.stripe_webhook_events IS
  'Idempotency ledger for Stripe webhooks. RLS enabled with NO policies and all '
  'privileges revoked from anon/authenticated: service role only. Do not add a '
  'policy here.';

-- Atomically claim an event for processing.
--
-- Returns true -> caller owns this event and must process it.
-- Returns NULL -> already completed, or another worker is processing it now.
--
-- NOTE THE RETURN TYPE HONESTLY: when the ON CONFLICT ... WHERE clause matches
-- no row, the statement returns ZERO ROWS, and a zero-row SQL function declared
-- RETURNS boolean yields NULL -- not false. Callers must therefore test
-- `= true` / `IS TRUE` (or, over PostgREST, `data === true`, which is what
-- lib/billing/webhook-store.ts does). A `=== false` / `= false` test would be
-- NULL, i.e. never true, and would silently process every duplicate.
-- COALESCE-ing to false here would change the PostgREST payload the shipped
-- caller already handles correctly, so the contract is documented rather than
-- changed.
--
-- The single INSERT ... ON CONFLICT DO UPDATE takes a row lock on conflict, so
-- two concurrent deliveries of the same event id serialise and exactly one sees
-- a returned row.
--
-- STALE-CLAIM REAPER (found in review): the DO UPDATE branch used to be gated on
-- status = 'failed' alone. But 'failed' is written by markEventFailed(), which
-- runs in the very process that may die -- so a crash, a function timeout, or a
-- mid-deploy SIGTERM between the claim and the completion strands the row in
-- 'processing' FOREVER. Every subsequent Stripe retry then gets `duplicate` plus
-- a 200, and the subscription change is lost silently. For a billing system that
-- is a paid plan that never activates. A 'processing' row older than 15 minutes
-- is therefore re-claimable: far longer than any real handler run (the Vercel
-- function ceiling is minutes, not tens of minutes), and well inside Stripe's
-- 3-day retry schedule, so a genuinely in-flight event is never stolen.
--
-- NOT SECURITY DEFINER: the only caller is the webhook route's service-role
-- client, which already bypasses RLS. EXECUTE is revoked from the PostgREST
-- roles so this is not reachable as an RPC.
CREATE OR REPLACE FUNCTION public.claim_stripe_webhook_event(
  p_event_id text,
  p_event_type text,
  p_stripe_created_at timestamptz DEFAULT NULL
) RETURNS boolean
LANGUAGE sql
VOLATILE
SET search_path = public, pg_temp
AS $$
  INSERT INTO public.stripe_webhook_events (id, event_type, status, stripe_created_at)
  VALUES (p_event_id, p_event_type, 'processing', p_stripe_created_at)
  ON CONFLICT (id) DO UPDATE
    SET status = 'processing',
        attempts = public.stripe_webhook_events.attempts + 1,
        last_error = NULL,
        received_at = now()
    WHERE public.stripe_webhook_events.status = 'failed'
       OR (public.stripe_webhook_events.status = 'processing'
           AND public.stripe_webhook_events.received_at < now() - interval '15 minutes')
  RETURNING true;
$$;

REVOKE ALL ON FUNCTION public.claim_stripe_webhook_event(text, text, timestamptz)
  FROM PUBLIC;
REVOKE ALL ON FUNCTION public.claim_stripe_webhook_event(text, text, timestamptz)
  FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_stripe_webhook_event(text, text, timestamptz)
  TO service_role;

COMMENT ON FUNCTION public.claim_stripe_webhook_event(text, text, timestamptz) IS
  'Atomically claims a Stripe event for processing. Returns true ONLY to the one '
  'caller that owns it, and NULL (not false -- a zero-row SQL function yields '
  'NULL) if it is already completed or in flight. Callers must test `= true`. A '
  'failed event, or one stranded in `processing` for more than 15 minutes by a '
  'crashed or killed worker, may be re-claimed so Stripe''s retry is not wasted.';

-- ===========================================================================
-- referrals — FR-16..18
-- ===========================================================================

CREATE TABLE IF NOT EXISTS public.referrals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  referrer_household_id uuid NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
  referral_code text NOT NULL UNIQUE,
  referred_household_id uuid REFERENCES public.households(id) ON DELETE SET NULL,
  referred_at timestamptz,
  converted_at timestamptz,
  credit_applied boolean NOT NULL DEFAULT false,
  credit_applied_at timestamptz,
  stripe_credit_note_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_referrals_code ON public.referrals (referral_code);
CREATE INDEX IF NOT EXISTS idx_referrals_referrer
  ON public.referrals (referrer_household_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_referrals_referred
  ON public.referrals (referred_household_id)
  WHERE referred_household_id IS NOT NULL;

-- A household cannot refer itself.
ALTER TABLE public.referrals DROP CONSTRAINT IF EXISTS referrals_no_self_referral;
ALTER TABLE public.referrals ADD CONSTRAINT referrals_no_self_referral
  CHECK (referred_household_id IS NULL
         OR referred_household_id <> referrer_household_id);

ALTER TABLE public.referrals ENABLE ROW LEVEL SECURITY;

-- Only the referrer sees the row. The referred household must NOT: the row
-- names another household, and leaking it would tell a new user which existing
-- household recruited them.
DROP POLICY IF EXISTS "Members can view own household referrals" ON public.referrals;
CREATE POLICY "Members can view own household referrals"
  ON public.referrals FOR SELECT TO authenticated
  USING (referrer_household_id IN (SELECT public.get_user_household_ids()));

REVOKE ALL ON TABLE public.referrals FROM anon, authenticated;
GRANT SELECT ON TABLE public.referrals TO authenticated;

COMMENT ON TABLE public.referrals IS
  'Referral codes and their redemption state (PRD FR-16..18). Service-role '
  'writes only — a client-writable referral row is a free-months exploit.';

-- ===========================================================================
-- grocery_affiliate_events — FR-21..22
-- ===========================================================================

CREATE TABLE IF NOT EXISTS public.grocery_affiliate_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
  member_id uuid REFERENCES public.members(id) ON DELETE SET NULL,
  provider text NOT NULL CHECK (provider IN ('kroger', 'instacart', 'walmart', 'amazon_fresh')),
  action text NOT NULL CHECK (action IN ('add_to_cart', 'checkout_redirect', 'product_search')),
  product_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_grocery_affiliate_household
  ON public.grocery_affiliate_events (household_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_grocery_affiliate_provider
  ON public.grocery_affiliate_events (provider, created_at DESC);

ALTER TABLE public.grocery_affiliate_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Members can view own household affiliate events"
  ON public.grocery_affiliate_events;
CREATE POLICY "Members can view own household affiliate events"
  ON public.grocery_affiliate_events FOR SELECT TO authenticated
  USING (household_id IN (SELECT public.get_user_household_ids()));

REVOKE ALL ON TABLE public.grocery_affiliate_events FROM anon, authenticated;
GRANT SELECT ON TABLE public.grocery_affiliate_events TO authenticated;

COMMENT ON TABLE public.grocery_affiliate_events IS
  'Outbound grocery-partner actions for affiliate attribution (PRD FR-21/22). '
  'Service-role writes only: these rows back revenue-share claims, so a '
  'client-writable table would be a fabrication surface.';
