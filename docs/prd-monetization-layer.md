# PRD: OpenSlate Monetization Layer

**Author:** Product
**Status:** Approved
**Date:** 2026-03-31
**Target:** Q2-Q3 2026 (v1 launch)

---

## 1. Problem Statement

OpenSlate is a functioning family hub (calendar, meals, tasks, grocery, photos, AI) with zero revenue infrastructure. Households use the product daily but there is no mechanism to capture value, gate premium features, or meter costly AI usage. Without monetization, the product cannot fund ongoing AI costs (~$0.01-$0.05 per call), infrastructure scaling, or growth.

**Target user:** The household billing admin — typically a parent (age 30-45) who manages the family's OpenSlate account and makes purchase decisions. Secondary: all household members who interact with gated features.

---

## 2. Success Criteria

| Metric | Target | Timeframe |
|--------|--------|-----------|
| Free-to-trial conversion rate | >= 15% of free users who hit a usage limit start a trial | Within 90 days of launch |
| Trial-to-paid conversion rate | >= 15% of trial starts convert to paid | Within 90 days of launch |
| Monthly churn (paid subscribers) | <= 5% | First 6 months |
| Stripe webhook processing reliability | >= 99.9% successful processing | Ongoing |
| p95 latency for feature-gate checks | <= 50ms | Ongoing |
| AI usage metering accuracy | 100% of AI calls recorded (zero undercounting) | Ongoing |
| Pricing page to checkout conversion | >= 8% | Within 90 days of launch |
| MRR | >= $3,000 | End of month 6 |
| Referral-sourced signups | >= 10% of new signups | End of month 6 |

---

## 3. Functional Requirements

### Stripe Subscription Integration

**FR-1:** The system MUST integrate Stripe Checkout to create subscriptions for OpenSlate+ ($7.99/mo, $69.99/yr) and Family Pro ($14.99/mo, $129.99/yr).
*Acceptance: A free-tier household admin can complete checkout and see their plan reflected in the app within 10 seconds of payment.*

**FR-2:** The system MUST expose a Stripe Customer Portal link from the household settings page, allowing the billing admin to update payment method, view invoices, and cancel.
*Acceptance: Clicking "Manage Billing" opens the Stripe portal pre-authenticated for the correct customer.*

**FR-3:** The system MUST handle these Stripe webhook events: `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.payment_failed`, `invoice.paid`.
*Acceptance: Each event type has a dedicated handler with idempotency (re-processing the same event ID produces no duplicate side effects). Unhandled event types are logged and return 200.*

**FR-4:** The system MUST verify Stripe webhook signatures using the endpoint secret before processing any event.
*Acceptance: Requests with invalid or missing signatures return 400 and are not processed.*

**FR-5:** The system MUST support a 14-day free trial for OpenSlate+ and Family Pro. Trial starts when the user provides a payment method via Stripe Checkout.
*Acceptance: During trial, household has full tier access. After 14 days, Stripe charges automatically. If payment fails, Stripe retries per its configured dunning schedule (default: 3 attempts over ~3 weeks). After Stripe exhausts retries and fires `customer.subscription.deleted`, the household reverts to free tier within 60 seconds of webhook receipt.*

### Tier-Based Feature Gating

**FR-6:** Every server action that accesses a gated feature MUST check the household's current subscription tier before executing. Gated features include: AI calls beyond free limits, member count beyond 5, calendar syncs beyond 1, photo uploads beyond 500MB, recurring tasks beyond 10, and grocery integrations beyond Kroger.
*Acceptance: A free-tier household calling a gated server action receives a structured error `{ code: 'TIER_LIMIT', feature: string, currentTier: string, requiredTier: string }` and no mutation occurs. For resources that exceed free-tier limits after a downgrade (e.g., household has 8 members but free allows 5), existing data MUST remain readable but new additions MUST be blocked.*

**FR-7:** Client components MUST render upgrade prompts (not error states) when a user encounters a tier limit. The prompt MUST link to the pricing page.
*Acceptance: When a free user tries to add a 6th member, they see an inline upgrade card with the OpenSlate+ price, not a generic error.*

**FR-8:** The system MUST support a `subscriptions` table in Supabase that is the authoritative source of truth for tier state, queryable via RLS by any authenticated household member. The existing `households.is_premium` column MUST be maintained as a denormalized read-through cache (updated by the same webhook handler that updates `subscriptions`). If the two disagree, `subscriptions.tier` wins. All feature-gating logic MUST read from `subscriptions`, not `is_premium`.
*Acceptance: `SELECT tier FROM subscriptions WHERE household_id = X` returns the current tier for any household member's session. Existing `is_premium` checks in photos/actions.ts are migrated to use subscriptions.*

### Usage Metering

**FR-9:** The system MUST record every AI function call in a `usage_events` table with: household_id, event_type, created_at, and metadata (model used, token count). The function-to-event-type mapping is:

| Function | event_type | Limit category |
|----------|-----------|----------------|
| `generateRecipe` | `ai_recipe` | ai_recipes |
| `generateMealPlan` | `ai_meal_plan` | ai_meal_plans |
| `parseRecipeFromText` | `ai_recipe` | ai_recipes |
| `extractFromImage` | `magic_import_image` | magic_imports |
| `extractFromPdf` | `magic_import_pdf` | magic_imports |
| `extractFromText` | `magic_import_text` | magic_imports |
| `extractRecipeFromImage` | `ai_recipe_image` | ai_recipes |

*Acceptance: After calling generateRecipe, a row exists in usage_events with event_type='ai_recipe' within the same transaction boundary. Count query for the limit category matches actual calls 1:1.*

**FR-10:** The system MUST enforce monthly usage limits per tier: Free (3 AI meal plans + 3 AI recipes + 5 Magic Imports), OpenSlate+ (30+30+50), Family Pro (unlimited).
*Acceptance: A free-tier household's 4th generateRecipe call in a calendar month returns `{ code: 'USAGE_LIMIT', feature: 'ai_recipe', used: 3, limit: 3 }` and does not call the Anthropic API.*

**FR-11:** The system MUST expose current usage counts to the client via a `getUsageSummary(householdId)` function that returns used/limit for each metered feature for the current billing period.
*Acceptance: Response includes `{ ai_recipes: { used: 2, limit: 3 }, ai_meal_plans: { used: 1, limit: 3 }, magic_imports: { used: 0, limit: 5 } }` for a free-tier household.*

### Free-to-Trial-to-Paid Conversion Flow

**FR-12:** When a free user hits any usage limit, the system MUST display a contextual upgrade modal showing: (a) which limit they hit, (b) what the next tier offers, (c) a "Start 14-day free trial" CTA that routes to Stripe Checkout.
*Acceptance: Modal appears within 500ms of the limit being hit. CTA leads to Stripe Checkout with the correct price pre-selected.*

**FR-13:** The system MUST send an email to the billing admin 3 days before trial expiration with current usage stats and a link to manage their subscription. Dependency: requires Resend integration (see Service Manifest). Email is triggered by a scheduled Supabase Edge Function that runs daily and queries `subscriptions WHERE status = 'trialing' AND trial_end BETWEEN now() + interval '71 hours' AND now() + interval '73 hours'`.
*Acceptance: Email is delivered 72 +/- 4 hours before trial_end. Email contains actual usage numbers and a working portal link.*

### Pricing Page

**FR-14:** The system MUST render a public pricing page at `/pricing` comparing Free, OpenSlate+, and Family Pro with feature matrix, toggle for monthly/annual pricing, and CTA buttons.
*Acceptance: Page loads in < 2s (LCP), is accessible (WCAG 2.1 AA), and works without JavaScript for the content (JS required for checkout CTA).*

**FR-15:** The pricing page MUST show the annual price with the per-month equivalent and a "Save 27%" badge.
*Acceptance: Annual OpenSlate+ shows "$69.99/year ($5.83/mo)" with a savings badge.*

### Referral Program

**FR-16:** The system MUST generate a unique referral code per household, accessible from Settings.
*Acceptance: Code is a URL-safe string, 8-12 characters. Visiting `skylite.app/r/{code}` sets a 30-day cookie and redirects to signup.*

**FR-17:** When a referred user subscribes to a paid plan, the referrer MUST receive 1 free month credited to their next invoice (max 6 credits per rolling 12-month period).
*Acceptance: Stripe invoice for the referrer's next billing cycle shows a line-item credit of $7.99 or $14.99. 7th referral in 12 months does not generate a credit but is still tracked.*

**FR-18:** The referred user MUST receive a 30-day trial (instead of the standard 14-day trial).
*Acceptance: Stripe subscription created via referral link has `trial_period_days: 30`.*

### Analytics Integration

**FR-19:** The system MUST integrate PostHog (self-hosted or cloud) for event tracking. The following events MUST be tracked: `page_view`, `signup_completed`, `trial_started`, `subscription_created`, `subscription_cancelled`, `upgrade_modal_shown`, `upgrade_modal_clicked`, `usage_limit_hit`, `referral_link_shared`, `referral_converted`.
*Acceptance: Each event appears in PostHog within 60 seconds of occurrence with correct properties (household_id, tier, feature).*

**FR-20:** The system MUST NOT send PostHog events for child-role members (COPPA compliance).
*Acceptance: No PostHog `identify` or `capture` calls fire when the active member role is 'child'.*

### Affiliate Tracking

**FR-21:** The system MUST append affiliate tracking parameters to all outbound Kroger URLs (product links, cart links, OAuth redirects to Kroger).
*Acceptance: Every Kroger URL leaving the app contains the affiliate/partner ID query parameter. Parameter name and value are configurable via environment variable.*

**FR-22:** The system MUST log each grocery "add to cart" or "checkout redirect" action in a `grocery_affiliate_events` table with: household_id, provider (kroger/instacart/walmart), action, product_ids, timestamp.
*Acceptance: After a user performs one "add to cart" action containing 3 items, 1 row exists in grocery_affiliate_events with product_ids containing all 3 product IDs. After a checkout redirect, 1 additional row exists with action='checkout_redirect'.*

### Admin Billing Dashboard

**FR-23:** The system MUST provide an admin-only page at `/admin/billing` protected by an `ADMIN_USER_IDS` environment variable (comma-separated list of Supabase `auth.users` UUIDs). The page MUST show: total subscribers by tier, MRR, trial conversion rate, churn rate, and top-10 usage households.
*Acceptance: Page loads current data from subscriptions + usage_events tables. A user whose auth UID is NOT in `ADMIN_USER_IDS` receives a 403 response. A user whose auth UID IS in the list sees the dashboard.*

---

## 4. Non-Functional Requirements

**NFR-1 (Performance):** Feature-gate checks MUST complete in <= 50ms p95. The subscription tier MUST be cached in-memory (per-request via React `cache()`) and revalidated on webhook receipt.

**NFR-2 (Security):** Stripe secret keys and webhook signing secrets MUST be stored as environment variables, never committed to source. All Stripe API calls MUST occur server-side only.

**NFR-3 (Security):** The webhook endpoint MUST be rate-limited to 100 requests/second and MUST validate the `Stripe-Signature` header before any processing.

**NFR-4 (PCI Compliance):** The system MUST NOT store, process, or transmit raw credit card numbers. All payment data MUST be handled by Stripe Checkout/Elements (PCI SAQ-A).

**NFR-5 (COPPA):** Child-role members MUST NOT have their personal data sent to any third-party analytics or advertising service. The system MUST NOT collect email addresses for child accounts. All child accounts MUST be created and managed by a parent/admin member.

**NFR-6 (GDPR):** The system MUST support data export (all household data as JSON) and account deletion (cascade delete within 30 days of request) for EU users. The existing `account_deletion` migration (00022) flow MUST be extended to include subscription cancellation.

**NFR-7 (Accessibility):** Pricing page and upgrade modals MUST meet WCAG 2.1 Level AA. All interactive elements MUST be keyboard-navigable with visible focus indicators.

**NFR-8 (Availability):** Webhook endpoint MUST return 200 within 5 seconds. If processing takes longer, acknowledge immediately and process asynchronously via a Supabase queue or background function.

**NFR-9 (Data Integrity):** Webhook handlers MUST be idempotent. Processing the same Stripe event ID twice MUST produce identical database state.

---

## 5. Technical Requirements

### Feature Gating Architecture

```
Client Component
  -> Server Action (e.g., generateRecipeAction)
    -> getTier(householdId)  [reads from `subscriptions` table, cached per-request]
    -> checkUsage(householdId, 'ai_recipe')  [reads from `usage_events`, counts current period]
    -> if allowed: execute + recordUsage()
    -> if denied: return TIER_LIMIT or USAGE_LIMIT error
```

- `getTier()` uses React 19 `cache()` for per-request deduplication. On webhook receipt, call `revalidateTag('subscription:' + householdId)` to bust Next.js cache.
- Server actions are the enforcement boundary. Client-side checks are cosmetic only (hide buttons, show upgrade prompts) and MUST NOT be relied upon for security.
- Supabase RLS policy on `subscriptions`: any authenticated member of the household can SELECT. Only the service role can INSERT/UPDATE/DELETE (webhook handler uses service role client).

### Usage Metering Storage

- `usage_events` table stores individual events (append-only, no updates).
- Usage checks query: `SELECT COUNT(*) FROM usage_events WHERE household_id = $1 AND event_type = $2 AND created_at >= date_trunc('month', now())`.
- Index: `CREATE INDEX idx_usage_events_lookup ON usage_events(household_id, event_type, created_at)`.
- For unlimited tiers, skip the count query entirely.

### Webhook Handling

- Route: `POST /api/webhooks/stripe` (Next.js Route Handler, NOT a server action).
- Uses `stripe.webhooks.constructEvent()` for signature verification.
- Stores processed event IDs in a `stripe_webhook_events` table to ensure idempotency.
- On `checkout.session.completed`: creates/updates `subscriptions` row, updates `households.is_premium`.
- On `customer.subscription.deleted`: sets tier to 'free', sets `households.is_premium = false`.
- On `invoice.payment_failed`: sets `subscription_status` to 'past_due'. After 3 failures (tracked by Stripe), cancels.

### Subscription State Propagation to Wall Displays

- Wall displays poll `/api/household/[id]/state` every 60 seconds (existing pattern).
- Add `tier` and `usage_summary` to the state response payload.
- Display shows a subtle upgrade badge on free tier (non-intrusive, as display may be in a common area).
- No checkout flow on displays — upgrade prompt says "Upgrade at skylite.app/pricing".

### Stack Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Payment processor | Stripe | Industry standard, supports subscriptions, trials, webhooks, customer portal. No alternatives evaluated — Stripe is the clear choice for a small team. |
| Analytics | PostHog Cloud | Free tier covers 1M events/mo. Self-hostable later. Supports feature flags for future A/B testing of pricing. |
| Email (trial reminders) | Supabase Edge Functions + Resend | Resend has a generous free tier (100 emails/day). Edge Functions keep logic close to DB. |
| Background processing | Supabase Edge Functions | Webhook processing that exceeds 5s timeout. No need for a separate queue service in v1. |

---

## 6. Service Manifest

| Service | Purpose | Estimated Monthly Cost (at 500 subscribers) |
|---------|---------|---------------------------------------------|
| **Stripe** | Payment processing, subscriptions, customer portal | 2.9% + $0.30 per transaction (~$130/mo at 500 subs) |
| **PostHog Cloud** | Product analytics, conversion funnels | $0 (free tier: 1M events/mo) |
| **Resend** | Transactional email (trial reminders, receipts) | $0 (free tier: 100 emails/day, 3000/mo) |
| **Supabase** (existing) | Database, auth, RLS, edge functions, storage | Existing plan; usage_events adds ~2GB/yr at scale |
| **Vercel** (existing) | Hosting, serverless functions (webhook endpoint) | Existing plan; webhook endpoint adds negligible cost |
| **Anthropic API** (existing) | AI features (metered) | ~$750/mo at 500 paying households (blended cost) |

**Total incremental cost for monetization infrastructure: ~$130/mo** (Stripe fees only; all other services are free-tier or existing).

---

## 7. Data Model

### New Tables

```sql
-- 00030_subscriptions.sql

CREATE TABLE public.subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
  stripe_customer_id text,  -- NULL for free-tier-only users; created on first checkout
  stripe_subscription_id text UNIQUE,
  tier text NOT NULL DEFAULT 'free' CHECK (tier IN ('free', 'plus', 'pro')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'trialing', 'past_due', 'canceled', 'incomplete')),
  current_period_start timestamptz,
  current_period_end timestamptz,
  trial_end timestamptz,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  billing_interval text CHECK (billing_interval IN ('month', 'year')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX idx_subscriptions_household ON subscriptions(household_id);
CREATE INDEX idx_subscriptions_stripe_customer ON subscriptions(stripe_customer_id);
CREATE INDEX idx_subscriptions_stripe_sub ON subscriptions(stripe_subscription_id);

CREATE TRIGGER handle_subscriptions_updated_at
  BEFORE UPDATE ON public.subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- RLS: household members can read their own subscription
ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Members can view own household subscription"
  ON public.subscriptions FOR SELECT
  USING (household_id IN (
    SELECT m.household_id FROM public.members m WHERE m.user_id = auth.uid()
  ));
```

```sql
-- 00031_usage_events.sql

CREATE TABLE public.usage_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
  event_type text NOT NULL CHECK (event_type IN (
    'ai_recipe', 'ai_meal_plan', 'magic_import_image', 'magic_import_pdf',
    'magic_import_text', 'ai_recipe_image', 'grocery_search'
  )),
  metadata jsonb DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_usage_events_lookup
  ON usage_events(household_id, event_type, created_at);

ALTER TABLE public.usage_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Members can view own household usage"
  ON public.usage_events FOR SELECT
  USING (household_id IN (
    SELECT m.household_id FROM public.members m WHERE m.user_id = auth.uid()
  ));

-- Insert-only via service role (server actions use admin client)
```

```sql
-- 00032_referrals.sql

CREATE TABLE public.referrals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  referrer_household_id uuid NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
  referral_code text NOT NULL UNIQUE,
  referred_household_id uuid REFERENCES public.households(id) ON DELETE SET NULL,
  referred_at timestamptz,
  credit_applied boolean NOT NULL DEFAULT false,
  credit_applied_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_referrals_code ON referrals(referral_code);
CREATE INDEX idx_referrals_referrer ON referrals(referrer_household_id);

ALTER TABLE public.referrals ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Members can view own household referrals"
  ON public.referrals FOR SELECT
  USING (referrer_household_id IN (
    SELECT m.household_id FROM public.members m WHERE m.user_id = auth.uid()
  ));
```

```sql
-- 00033_stripe_webhook_events.sql

CREATE TABLE public.stripe_webhook_events (
  id text PRIMARY KEY,  -- Stripe event ID (evt_xxx)
  event_type text NOT NULL,
  processed_at timestamptz NOT NULL DEFAULT now()
);

-- Auto-purge events older than 90 days (via scheduled Edge Function or cron)
```

```sql
-- 00034_grocery_affiliate_events.sql

CREATE TABLE public.grocery_affiliate_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('kroger', 'instacart', 'walmart')),
  action text NOT NULL CHECK (action IN ('add_to_cart', 'checkout_redirect', 'product_search')),
  product_ids jsonb DEFAULT '[]',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_grocery_affiliate_household ON grocery_affiliate_events(household_id, created_at);
```

### Modifications to Existing Tables

```sql
-- Part of 00030_subscriptions.sql

-- Keep is_premium as a denormalized cache for fast RLS checks.
-- It will be updated by webhook handlers to match subscription tier.
-- No schema change needed (already exists from 00029).
```

### Tier Limits Configuration (Application Code, Not DB)

```typescript
export const TIER_LIMITS = {
  free: {
    members: 5,
    calendar_syncs: 1,
    ai_recipes: 3,
    ai_meal_plans: 3,
    magic_imports: 5,
    photo_storage_mb: 500,
    recurring_tasks: 10,
    grocery_providers: ['kroger'],
  },
  plus: {
    members: 10,
    calendar_syncs: Infinity,
    ai_recipes: 30,
    ai_meal_plans: 30,
    magic_imports: 50,
    photo_storage_mb: 10240,
    recurring_tasks: Infinity,
    grocery_providers: ['kroger', 'instacart', 'walmart'],
  },
  pro: {
    members: 20,
    calendar_syncs: Infinity,
    ai_recipes: Infinity,
    ai_meal_plans: Infinity,
    magic_imports: Infinity,
    photo_storage_mb: 51200,
    recurring_tasks: Infinity,
    grocery_providers: ['kroger', 'instacart', 'walmart', 'amazon_fresh'],
  },
} as const;
```

---

## 8. User Flows

### Flow 1: Free Signup to Trial to Paid

1. User signs up (existing flow) -> household created -> subscription row auto-created with `tier: 'free'`, `stripe_customer_id: NULL` (Stripe Customer is created lazily at first checkout, not at signup).
2. User uses product normally. Usage recorded in `usage_events`.
3. User hits a limit (e.g., 4th AI recipe in a month).
4. Server action returns `USAGE_LIMIT` error. Client renders upgrade modal with "Start 14-day free trial of OpenSlate+" CTA.
5. User clicks CTA -> redirected to Stripe Checkout (trial mode, payment method required).
6. User completes checkout -> Stripe sends `checkout.session.completed` webhook.
7. Webhook handler updates `subscriptions` row: `tier: 'plus', status: 'trialing', trial_end: now()+14d`.
8. User returns to app. `getTier()` returns 'plus'. Feature unlocked. Usage limit increased.
9. Day 11: Resend email sent: "Your trial ends in 3 days. You've used 12 AI recipes this month..."
10. Day 14: Stripe charges card. Webhook `invoice.paid` -> status changes to 'active'.
11. If payment fails: Stripe retries per its schedule. After final failure, `customer.subscription.deleted` -> tier reverts to 'free'.

### Flow 2: Upgrade from OpenSlate+ to Family Pro

1. Billing admin visits Settings > Billing > "Upgrade to Family Pro" button.
2. Button links to Stripe Customer Portal (or a custom upgrade page that calls `stripe.subscriptions.update()` via server action).
3. Stripe prorates the charge. Webhook `customer.subscription.updated` fires.
4. Webhook handler updates `subscriptions` row: `tier: 'pro'`.
5. All household members immediately have Pro-tier access.

### Flow 3: Downgrade / Cancellation

1. Billing admin visits Settings > Billing > "Manage Billing" -> Stripe Customer Portal.
2. User cancels. Stripe sets `cancel_at_period_end: true`.
3. Webhook `customer.subscription.updated` fires. Handler sets `cancel_at_period_end: true` in DB.
4. App shows: "Your OpenSlate+ plan is active until [date]. After that, you'll be on the free plan."
5. At period end, Stripe fires `customer.subscription.deleted`. Handler sets `tier: 'free'`.
6. If user exceeds free limits (e.g., has 8 members), existing data is preserved but no new members can be added. A banner shows "Upgrade to manage all 8 members."

### Flow 4: Hitting a Usage Limit

1. Free user has used 3/3 AI recipes this month.
2. User clicks "Generate Recipe."
3. Server action calls `checkUsage('ai_recipe')` -> returns `{ allowed: false, used: 3, limit: 3 }`.
4. Server action returns error without calling Anthropic API.
5. Client renders contextual modal: "You've used all 3 AI recipes this month. Upgrade to OpenSlate+ for 30/month. [Start free trial]"
6. User can also see usage dashboard in Settings > Usage showing all meter states.

### Flow 5: Referral

1. Existing user visits Settings > Referrals. Sees their unique link: `skylite.app/r/abc123`.
2. User shares link via text/email/social.
3. New user visits link. `referral_code` cookie set for 30 days. Redirected to `/signup`.
4. New user signs up. `referrals` row updated with `referred_household_id`.
5. New user starts trial -> gets 30-day trial (instead of 14).
6. New user converts to paid. `referrals` row updated: `credit_applied: true`.
7. Referrer's next invoice gets a line-item credit via Stripe API (`stripe.invoiceItems.create` with negative amount).
8. Referrer sees "1 of 6 referral credits used this year" in Settings > Referrals.

---

## 9. Risks & Open Questions

| # | Risk | Likelihood | Impact | Mitigation |
|---|------|-----------|--------|------------|
| R1 | Stripe webhook delivery failures cause subscription state drift | Low | High | Idempotent handlers + nightly reconciliation job that compares Stripe subscription states to local DB via `stripe.subscriptions.list()`. |
| R2 | Free tier too generous — no conversion pressure | Medium | High | Start with stated limits. Instrument usage analytics. A/B test limits in month 2-3 via PostHog feature flags. |
| R3 | Free tier too restrictive — users churn before converting | Medium | High | Monitor free-user retention weekly. If 30-day retention drops below 40%, relax limits. |
| R4 | COPPA violation from child analytics data | Low | Critical | FR-20 blocks child events. Code review + automated test that verifies no analytics fire for child role. Legal review before launch. |
| R5 | Usage metering race condition (concurrent AI calls bypass limit) | Medium | Low | Use `SELECT ... FOR UPDATE` or a DB-level counter with `UPDATE ... RETURNING` to atomically check-and-increment. |
| R6 | Supabase Edge Function cold starts delay webhook processing | Medium | Low | NFR-8 requires 5s response. If Edge Functions are too slow, fall back to Vercel serverless (already deployed). |
| R7 | Price sensitivity — $7.99/mo too high for family market | Medium | Medium | Annual plan ($5.83/mo effective) is competitive. PostHog tracks pricing page drop-off. Prepared to test $5.99/mo in Q4. |

**Open Questions:**

1. **Multi-household billing for Family Pro:** Does one subscription cover 3 households, or does each household need its own? Recommendation: one subscription, one billing admin, linked to up to 3 household_ids in the subscriptions table.
2. **Grace period after payment failure:** How long before reverting to free tier? Recommendation: follow Stripe's default retry schedule (3 attempts over ~3 weeks), then revert.
3. **Existing `is_premium` usage in photos:** The current boolean check in photos/actions.ts needs to be migrated to read from the `subscriptions` table. Should we keep `is_premium` as a denormalized cache or remove it? Recommendation: keep as cache, update via webhook alongside subscriptions table.
4. **Kroger affiliate program status:** Is there an active affiliate agreement, or just API access? This determines whether FR-21 is actionable at launch or deferred.

---

## 10. Scope Boundaries

The following are explicitly **NOT** included in v1:

1. **Pay-per-use AI overages** — No ability to buy additional AI calls beyond tier limits. Users must upgrade to a higher tier. (Deferred to v2 based on demand signals.)
2. **Price localization / multi-currency** — v1 is USD-only. International pricing deferred to international expansion phase.
3. **Mobile app in-app purchases** — The mobile app (React Native) will deep-link to the web pricing page. No Apple/Google IAP integration in v1 to avoid 15-30% commission.
4. **B2B / enterprise billing** — No bulk licensing, custom contracts, or multi-tenant admin. Deferred to Y2+.
5. **Hardware bundles or display-specific subscription tiers** — v1 is software-only subscription.
6. **Sponsored product placement in grocery lists** — Requires CPG partnerships not yet established.
7. **SMS notifications for paid tiers** — Push notifications only. SMS fallback deferred.
8. **Custom screensaver themes for Pro tier** — Theme gating deferred. All themes available to all tiers in v1.
9. **A/B testing of pricing** — PostHog is instrumented but no pricing experiments in v1. Manual price changes only.
10. **Dunning email sequences** — v1 relies on Stripe's built-in dunning. Custom dunning emails deferred.

---

*End of PRD*
