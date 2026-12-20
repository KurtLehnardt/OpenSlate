/**
 * The pure half of the entitlement system: types, the row-to-entitlement
 * mapping, and every gate boundary.
 *
 * Nothing here touches the database, the environment, or the network, and
 * nothing here is `server-only` — which is the point. The gate boundaries are
 * exactly the logic worth testing, and a test that has to stand up a Supabase
 * client to ask "is 31 photos over the free limit of 30" ends up asserting
 * against a mock instead of against the rule.
 *
 * The I/O half lives in lib/entitlements.ts, which re-exports all of this, so
 * application code has one import to remember.
 */

import { METERING_NOT_CONFIGURED, type MeteringSetupError } from './metering-errors'
import {
  ENTITLING_STATUSES,
  TIER_LIMITS,
  effectiveTier,
  isSubscriptionStatus,
  isTier,
  maxUploadBytes,
  type SubscriptionStatus,
  type Tier,
  type TierLimits,
  type UsageCategory,
} from './tiers'

export interface Entitlement {
  readonly householdId: string
  /** Tier as recorded on the subscription row, before status is considered. */
  readonly tier: Tier
  readonly status: SubscriptionStatus
  /** What the household may actually use right now. */
  readonly effectiveTier: Tier
  readonly limits: TierLimits
  readonly isPaid: boolean
  readonly trialEnd: string | null
  readonly currentPeriodEnd: string | null
  readonly cancelAtPeriodEnd: boolean
  readonly stripeCustomerId: string | null
  /**
   * True when no `subscriptions` row was found and the answer came from the
   * legacy `households.is_premium` cache. Surfaced so a caller can tell
   * "definitely free" from "we could not find a subscription".
   */
  readonly fromLegacyCache: boolean
}

/** PRD FR-6's error shape: the household's plan does not include this at all. */
export interface TierLimitError {
  readonly code: 'TIER_LIMIT'
  readonly feature: string
  readonly currentTier: Tier
  readonly requiredTier: Tier
  readonly message: string
}

/** PRD FR-10's error shape: the plan includes it, but the meter is spent. */
export interface UsageLimitError {
  readonly code: 'USAGE_LIMIT'
  readonly feature: UsageCategory
  readonly used: number
  readonly limit: number
  readonly message: string
}

export type { MeteringSetupError }

export type GateError = TierLimitError | UsageLimitError | MeteringSetupError

export function isGateError(value: unknown): value is GateError {
  if (typeof value !== 'object' || value === null) return false
  const code = (value as { code?: unknown }).code
  return code === 'TIER_LIMIT' || code === 'USAGE_LIMIT' || code === METERING_NOT_CONFIGURED
}

export interface SubscriptionRow {
  tier: string | null
  status: string | null
  trial_end: string | null
  current_period_end: string | null
  cancel_at_period_end: boolean | null
  stripe_customer_id: string | null
}

function freeEntitlement(householdId: string, fromLegacyCache: boolean): Entitlement {
  return {
    householdId,
    tier: 'free',
    status: 'active',
    effectiveTier: 'free',
    limits: TIER_LIMITS.free,
    isPaid: false,
    trialEnd: null,
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
    stripeCustomerId: null,
    fromLegacyCache,
  }
}

/**
 * Turn a raw `subscriptions` row into an Entitlement.
 *
 * An unrecognised tier or status degrades to free rather than throwing: a row
 * written by a Stripe product the app has not been taught about must not take
 * the whole feature down, and failing closed is the safe direction.
 *
 * `legacyIsPremium` is consulted ONLY when `row` is null. PRD FR-8 makes
 * `subscriptions` authoritative, so once a row exists, `households.is_premium`
 * has no vote — it is a cache the webhook writes, not an input.
 */
export function entitlementFromRow(
  householdId: string,
  row: SubscriptionRow | null,
  legacyIsPremium: boolean
): Entitlement {
  if (!row) {
    // Household predates migration 00033, or its row went missing. Honour the
    // legacy cache so a paying household does not silently lose access.
    if (legacyIsPremium) {
      return {
        ...freeEntitlement(householdId, true),
        tier: 'plus',
        effectiveTier: 'plus',
        limits: TIER_LIMITS.plus,
        isPaid: true,
      }
    }
    return freeEntitlement(householdId, true)
  }

  if (row.tier && !isTier(row.tier)) {
    console.warn(
      `[entitlements] unknown tier "${row.tier}" for household ${householdId}; treating as free`
    )
  }
  if (row.status && !isSubscriptionStatus(row.status)) {
    console.warn(
      `[entitlements] unknown status "${row.status}" for household ${householdId}; treating as canceled`
    )
  }

  const tier: Tier = isTier(row.tier) ? row.tier : 'free'
  const status: SubscriptionStatus = isSubscriptionStatus(row.status) ? row.status : 'canceled'
  const active = effectiveTier(tier, status)

  return {
    householdId,
    tier,
    status,
    effectiveTier: active,
    limits: TIER_LIMITS[active],
    isPaid: active !== 'free' && ENTITLING_STATUSES.includes(status),
    trialEnd: row.trial_end,
    currentPeriodEnd: row.current_period_end,
    cancelAtPeriodEnd: row.cancel_at_period_end ?? false,
    stripeCustomerId: row.stripe_customer_id,
    fromLegacyCache: false,
  }
}

// ---------------------------------------------------------------------------
// Gate boundaries
// ---------------------------------------------------------------------------

/** The cheapest tier whose value for a numeric limit satisfies `needed`. */
export function requiredTierFor(
  pick: (limits: TierLimits) => number,
  needed: number
): Tier {
  for (const tier of ['free', 'plus', 'pro'] as const) {
    if (pick(TIER_LIMITS[tier]) >= needed) return tier
  }
  return 'pro'
}

export interface PhotoQuota {
  readonly maxPhotos: number
  readonly maxBytes: number
  readonly unlimited: boolean
}

/** Photo quota for a tier. Replaces lib/photo-limits.ts's getTier(). */
export function photoQuota(tier: Tier, isVideo = false): PhotoQuota {
  const limits = TIER_LIMITS[tier]
  return {
    maxPhotos: limits.maxPhotos,
    maxBytes: maxUploadBytes(tier, isVideo),
    unlimited: !Number.isFinite(limits.maxPhotos),
  }
}

/**
 * May this household add `count` more photos when it already has `existing`?
 *
 * Reports `remaining` on the allowed path so a bulk importer can take a partial
 * win rather than failing the whole batch — which is what the Google Photos
 * import already did by hand, with its own copy of the arithmetic.
 */
export function checkPhotoCount(
  tier: Tier,
  existing: number,
  count: number
): { allowed: true; remaining: number } | { allowed: false; remaining: number; error: TierLimitError } {
  const max = TIER_LIMITS[tier].maxPhotos
  if (!Number.isFinite(max)) {
    return { allowed: true, remaining: Number.POSITIVE_INFINITY }
  }

  const remaining = Math.max(0, max - existing)
  if (remaining >= count) return { allowed: true, remaining }

  return {
    allowed: false,
    remaining,
    error: {
      code: 'TIER_LIMIT',
      feature: 'photos',
      currentTier: tier,
      requiredTier: requiredTierFor((l) => l.maxPhotos, existing + count),
      message:
        remaining === 0
          ? `${TIER_LIMITS[tier].label} plan limit: ${max} photos. Upgrade for unlimited uploads, subject to fair use.`
          : `Only ${remaining} photo slot${remaining === 1 ? '' : 's'} remaining on the ${TIER_LIMITS[tier].label} plan. Select fewer photos or upgrade.`,
    },
  }
}

/** Is this upload within the tier's per-file size ceiling? */
export function checkUploadSize(
  tier: Tier,
  bytes: number,
  isVideo: boolean
): { allowed: true } | { allowed: false; error: TierLimitError } {
  const maxBytes = maxUploadBytes(tier, isVideo)
  if (bytes <= maxBytes) return { allowed: true }

  const kind = isVideo ? 'video' : 'photo'
  return {
    allowed: false,
    error: {
      code: 'TIER_LIMIT',
      feature: isVideo ? 'video_size' : 'photo_size',
      currentTier: tier,
      requiredTier: requiredTierFor(
        (l) => (isVideo ? l.maxVideoSizeMb : l.maxPhotoSizeMb) * 1024 * 1024,
        bytes
      ),
      message: `File too large. Maximum ${kind} size is ${Math.round(
        maxBytes / (1024 * 1024)
      )}MB on the ${TIER_LIMITS[tier].label} plan.`,
    },
  }
}

/** Is a grocery provider included in this tier? (PRD FR-6.) */
export function checkGroceryProvider(
  tier: Tier,
  provider: string
): { allowed: true } | { allowed: false; error: TierLimitError } {
  if (TIER_LIMITS[tier].groceryProviders.includes(provider)) return { allowed: true }

  const required =
    (['free', 'plus', 'pro'] as const).find((t) =>
      TIER_LIMITS[t].groceryProviders.includes(provider)
    ) ?? 'pro'

  return {
    allowed: false,
    error: {
      code: 'TIER_LIMIT',
      feature: `grocery:${provider}`,
      currentTier: tier,
      requiredTier: required,
      message: `${provider} integration requires the ${TIER_LIMITS[required].label} plan.`,
    },
  }
}
