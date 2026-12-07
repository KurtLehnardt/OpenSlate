/**
 * The single source of truth for what each tier may do.
 *
 * Nothing else in the codebase may hard-code a limit. Before this existed,
 * photo limits lived in lib/photo-limits.ts and were re-derived by three
 * separate dynamic imports inside photos/actions.ts, each with its own locally
 * named copy of `getTier` — the classic shape of a limit that drifts. Those
 * call sites now read from here.
 *
 * Pure data and pure functions: no database, no environment, no I/O, so the
 * gate boundaries are directly unit testable.
 */

export const TIERS = ['free', 'plus', 'pro'] as const
export type Tier = (typeof TIERS)[number]

/** Stripe subscription statuses we persist. */
export const SUBSCRIPTION_STATUSES = [
  'active',
  'trialing',
  'past_due',
  'canceled',
  'incomplete',
  'unpaid',
] as const
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number]

/**
 * Statuses that actually entitle a household to its paid tier.
 *
 * `past_due` is deliberately included: Stripe is still retrying the card, and
 * cutting a paying family off mid-dunning is how you turn a failed payment into
 * a cancellation. Entitlement ends when Stripe gives up and fires
 * `customer.subscription.deleted`, which is also what PRD FR-5 specifies.
 */
export const ENTITLING_STATUSES: readonly SubscriptionStatus[] = [
  'active',
  'trialing',
  'past_due',
]

export type BillingInterval = 'month' | 'year'

/** Metered usage buckets. Several event types can share one bucket. */
export const USAGE_CATEGORIES = [
  'ai_recipes',
  'ai_meal_plans',
  'magic_imports',
  'grocery',
] as const
export type UsageCategory = (typeof USAGE_CATEGORIES)[number]

/** Individual metered operations (mirrors usage_events.event_type). */
export const USAGE_EVENT_TYPES = [
  'ai_recipe',
  'ai_recipe_image',
  'ai_meal_plan',
  'magic_import_image',
  'magic_import_pdf',
  'magic_import_text',
  'grocery_normalize',
] as const
export type UsageEventType = (typeof USAGE_EVENT_TYPES)[number]

/** PRD FR-9's function-to-event-type-to-category mapping, made executable. */
export const EVENT_TYPE_CATEGORY: Readonly<Record<UsageEventType, UsageCategory>> = {
  ai_recipe: 'ai_recipes',
  ai_recipe_image: 'ai_recipes',
  ai_meal_plan: 'ai_meal_plans',
  magic_import_image: 'magic_imports',
  magic_import_pdf: 'magic_imports',
  magic_import_text: 'magic_imports',
  grocery_normalize: 'grocery',
}

export interface TierLimits {
  /** Monthly call allowance per metered bucket. */
  readonly monthlyCalls: Readonly<Record<UsageCategory, number>>
  /**
   * Monthly ceiling on real provider spend, in USD, across every bucket
   * combined. This is the limit that actually protects the business; the call
   * allowances above are the product promise. Whichever binds first wins.
   */
  readonly monthlyAiCostBudgetUsd: number

  /** Photo/video limits, absorbed from the old lib/photo-limits.ts. */
  readonly maxPhotos: number
  readonly maxPhotoSizeMb: number
  readonly maxVideoSizeMb: number

  /**
   * Declared in the PRD but NOT YET ENFORCED anywhere. They are here so the
   * pricing page and the eventual enforcement read one table, and so nobody
   * invents a second copy. Do not assume a call site checks these — grep first.
   */
  readonly maxMembers: number
  readonly maxCalendarSyncs: number
  readonly maxRecurringTasks: number
  readonly groceryProviders: readonly string[]

  readonly label: string
}

/**
 * UNIT ECONOMICS — why the cost budgets are what they are.
 *
 * At Sonnet's $3/$15 per MTok, and metering real tokens rather than ceilings:
 *
 *   meal plan     max_tokens 14336   ~$0.12 typical   ~$0.22 at the ceiling
 *   recipe        max_tokens  4096   ~$0.06 typical   ~$0.07 at the ceiling
 *   magic import  max_tokens  4096   ~$0.05 typical   ~$0.07 at the ceiling
 *
 * The PRD's OpenSlate+ allowance of 30 meal plans + 30 recipes + 50 imports is
 * therefore about $7.90 of provider spend per month against $7.99 of revenue —
 * $7.46 after Stripe's 2.9% + $0.30 — i.e. gross-margin negative BEFORE
 * Supabase, Vercel and support. At the ceiling it is $12.70. The PRD's
 * "unlimited" Family Pro is unbounded by construction.
 *
 * Meal planning is the single line that does this, at roughly 2x the cost of
 * every other call combined, so the OpenSlate+ meal-plan allowance is advertised
 * at 15 rather than the PRD's 30 — the number a household can actually reach
 * inside the $2.50 budget instead of one the budget revokes two thirds of the
 * way through. Advertising a number the budget will not honour is the thing
 * that generates the support ticket.
 *
 * So the advertised call allowances are kept, and a cost budget is layered
 * under them as the real guard:
 *
 *   free  $1.00 budget   a free household can cost at most a dollar a month
 *   plus  $2.50 budget   ~31% of revenue, ~66% gross margin after Stripe
 *   pro   $6.00 budget   ~40% of revenue, ~57% gross margin after Stripe
 *
 * A Plus household that only ever generates meal plans now reaches its
 * advertised 15 inside the $2.50 budget at typical cost, which is the point of
 * advertising 15. Family Pro still advertises 100 against a $6.00 budget that
 * binds nearer 40, so the same gap remains open one tier up; it is surfaced
 * honestly through getUsageSummary() rather than hidden.
 *
 * Note also: `pro` is a high fair-use cap, not Infinity. Shipping a literal
 * unlimited allowance against a per-token vendor bill has exactly one outcome.
 */
export const TIER_LIMITS: Readonly<Record<Tier, TierLimits>> = {
  free: {
    monthlyCalls: {
      ai_recipes: 3,
      ai_meal_plans: 3,
      magic_imports: 5,
      grocery: 10,
    },
    monthlyAiCostBudgetUsd: 1.0,

    maxPhotos: 30,
    maxPhotoSizeMb: 10,
    maxVideoSizeMb: 50,

    maxMembers: 5,
    maxCalendarSyncs: 1,
    maxRecurringTasks: 10,
    groceryProviders: ['kroger'],

    label: 'Free',
  },

  plus: {
    monthlyCalls: {
      ai_recipes: 30,
      // 15, not the PRD's 30: at ~$0.145 of typical provider spend per plan,
      // 30 plans is $4.35 against a $2.50 budget that would cut the household
      // off at roughly 17. 15 is what the budget actually honours.
      ai_meal_plans: 15,
      magic_imports: 50,
      grocery: 200,
    },
    monthlyAiCostBudgetUsd: 2.5,

    maxPhotos: Number.POSITIVE_INFINITY,
    maxPhotoSizeMb: 50,
    maxVideoSizeMb: 200,

    maxMembers: 10,
    maxCalendarSyncs: Number.POSITIVE_INFINITY,
    maxRecurringTasks: Number.POSITIVE_INFINITY,
    groceryProviders: ['kroger', 'instacart', 'walmart'],

    label: 'OpenSlate+',
  },

  pro: {
    monthlyCalls: {
      ai_recipes: 100,
      ai_meal_plans: 100,
      magic_imports: 200,
      grocery: 500,
    },
    monthlyAiCostBudgetUsd: 6.0,

    maxPhotos: Number.POSITIVE_INFINITY,
    maxPhotoSizeMb: 50,
    maxVideoSizeMb: 200,

    maxMembers: 20,
    maxCalendarSyncs: Number.POSITIVE_INFINITY,
    maxRecurringTasks: Number.POSITIVE_INFINITY,
    groceryProviders: ['kroger', 'instacart', 'walmart', 'amazon_fresh'],

    label: 'Family Pro',
  },
}

/** Advertised prices, in cents, for display and for sanity-checking Stripe. */
export const TIER_PRICING: Readonly<
  Record<Exclude<Tier, 'free'>, Record<BillingInterval, number>>
> = {
  plus: { month: 799, year: 6999 },
  pro: { month: 1499, year: 12999 },
}

export const DEFAULT_TRIAL_DAYS = 14
/** PRD FR-18: a referred household gets a longer trial. */
export const REFERRAL_TRIAL_DAYS = 30

export function isTier(value: unknown): value is Tier {
  return typeof value === 'string' && (TIERS as readonly string[]).includes(value)
}

export function isSubscriptionStatus(value: unknown): value is SubscriptionStatus {
  return (
    typeof value === 'string' &&
    (SUBSCRIPTION_STATUSES as readonly string[]).includes(value)
  )
}

export function isUsageEventType(value: unknown): value is UsageEventType {
  return (
    typeof value === 'string' && (USAGE_EVENT_TYPES as readonly string[]).includes(value)
  )
}

export function limitsFor(tier: Tier): TierLimits {
  return TIER_LIMITS[tier]
}

/**
 * The tier a household is actually entitled to right now.
 *
 * A `canceled` OpenSlate+ row still says tier 'plus' — Stripe keeps the tier on
 * the subscription object — so reading `tier` alone would keep a cancelled
 * household on a paid plan forever. Entitlement is (tier, status) together.
 */
export function effectiveTier(tier: Tier, status: SubscriptionStatus): Tier {
  return ENTITLING_STATUSES.includes(status) ? tier : 'free'
}

/** Byte ceiling for one upload, replacing photo-limits.ts's getMaxFileSize. */
export function maxUploadBytes(tier: Tier, isVideo: boolean): number {
  const limits = TIER_LIMITS[tier]
  const mb = isVideo ? limits.maxVideoSizeMb : limits.maxPhotoSizeMb
  return mb * 1024 * 1024
}
