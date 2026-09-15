import { describe, it, expect, vi, beforeEach } from 'vitest'

import {
  checkGroceryProvider,
  checkPhotoCount,
  checkUploadSize,
  entitlementFromRow,
  isGateError,
  photoQuota,
  requiredTierFor,
  type SubscriptionRow,
} from '@/lib/billing/entitlement'
import {
  ENTITLING_STATUSES,
  TIER_LIMITS,
  TIER_PRICING,
  effectiveTier,
  maxUploadBytes,
  type SubscriptionStatus,
  type Tier,
} from '@/lib/billing/tiers'

/**
 * Gate boundaries, tested at the boundary.
 *
 * Every assertion calls the real exported function. Nothing here re-derives
 * "30 photos" or "10MB" from a local copy of the rule — the numbers come from
 * TIER_LIMITS, so a change to the config that breaks a call site shows up here
 * rather than being mirrored into the test.
 */

function row(overrides: Partial<SubscriptionRow> = {}): SubscriptionRow {
  return {
    tier: 'plus',
    status: 'active',
    trial_end: null,
    current_period_end: null,
    cancel_at_period_end: false,
    stripe_customer_id: 'cus_1',
    ...overrides,
  }
}

describe('entitlementFromRow', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  it('grants the paid tier for an active subscription', () => {
    const e = entitlementFromRow('hh', row(), false)
    expect(e.effectiveTier).toBe('plus')
    expect(e.isPaid).toBe(true)
    expect(e.limits).toBe(TIER_LIMITS.plus)
    expect(e.fromLegacyCache).toBe(false)
  })

  it.each(ENTITLING_STATUSES)('treats status %s as entitling', (status) => {
    expect(entitlementFromRow('hh', row({ status }), false).effectiveTier).toBe('plus')
  })

  it.each(['canceled', 'incomplete', 'unpaid'] as SubscriptionStatus[])(
    'drops to free for status %s',
    (status) => {
      const e = entitlementFromRow('hh', row({ status }), false)
      expect(e.effectiveTier).toBe('free')
      expect(e.isPaid).toBe(false)
      expect(e.limits).toBe(TIER_LIMITS.free)
      // The recorded tier is preserved so billing history stays readable.
      expect(e.tier).toBe('plus')
    }
  )

  it('keeps access during dunning — past_due is still entitling', () => {
    // Cutting a family off while Stripe is still retrying the card converts a
    // failed payment into a cancellation.
    expect(entitlementFromRow('hh', row({ status: 'past_due' }), false).effectiveTier).toBe('plus')
  })

  it('keeps access when a cancellation is scheduled but the period has not ended', () => {
    const e = entitlementFromRow('hh', row({ cancel_at_period_end: true }), false)
    expect(e.effectiveTier).toBe('plus')
    expect(e.cancelAtPeriodEnd).toBe(true)
  })

  it('falls back to free when there is no subscription row and no legacy flag', () => {
    const e = entitlementFromRow('hh', null, false)
    expect(e.effectiveTier).toBe('free')
    expect(e.fromLegacyCache).toBe(true)
  })

  it('honours the legacy is_premium cache when no subscription row exists', () => {
    // Households created before migration 00033 must not silently lose access.
    const e = entitlementFromRow('hh', null, true)
    expect(e.effectiveTier).toBe('plus')
    expect(e.isPaid).toBe(true)
    expect(e.fromLegacyCache).toBe(true)
  })

  it('ignores the legacy cache once a subscription row exists (FR-8)', () => {
    // subscriptions is authoritative; is_premium is a cache that loses.
    const e = entitlementFromRow('hh', row({ tier: 'free', status: 'active' }), true)
    expect(e.effectiveTier).toBe('free')
  })

  it('fails closed on an unknown tier', () => {
    expect(entitlementFromRow('hh', row({ tier: 'enterprise' }), false).effectiveTier).toBe('free')
  })

  it('fails closed on an unknown status', () => {
    expect(entitlementFromRow('hh', row({ status: 'dreaming' }), false).effectiveTier).toBe('free')
  })

  it('carries the trial and period timestamps through unchanged', () => {
    const e = entitlementFromRow(
      'hh',
      row({ trial_end: '2026-02-01T00:00:00.000Z', current_period_end: '2026-03-01T00:00:00.000Z' }),
      false
    )
    expect(e.trialEnd).toBe('2026-02-01T00:00:00.000Z')
    expect(e.currentPeriodEnd).toBe('2026-03-01T00:00:00.000Z')
  })
})

describe('effectiveTier', () => {
  it('never promotes free', () => {
    for (const status of ['active', 'trialing', 'past_due'] as SubscriptionStatus[]) {
      expect(effectiveTier('free', status)).toBe('free')
    }
  })

  it('demotes pro to free once the subscription is gone', () => {
    expect(effectiveTier('pro', 'canceled')).toBe('free')
  })
})

// ===========================================================================
// Photo count boundary
// ===========================================================================

describe('checkPhotoCount', () => {
  const freeMax = TIER_LIMITS.free.maxPhotos

  it('allows the upload that exactly reaches the limit', () => {
    const result = checkPhotoCount('free', freeMax - 1, 1)
    expect(result.allowed).toBe(true)
    if (result.allowed) expect(result.remaining).toBe(1)
  })

  it('blocks the upload that would exceed the limit by one', () => {
    const result = checkPhotoCount('free', freeMax, 1)
    expect(result.allowed).toBe(false)
    if (!result.allowed) {
      expect(result.error.code).toBe('TIER_LIMIT')
      expect(result.error.feature).toBe('photos')
      expect(result.error.currentTier).toBe('free')
      expect(result.error.requiredTier).toBe('plus')
      expect(result.error.message).toContain(String(freeMax))
    }
  })

  it('blocks a batch that overshoots even though the first few would fit', () => {
    const result = checkPhotoCount('free', freeMax - 2, 5)
    expect(result.allowed).toBe(false)
    if (!result.allowed) {
      // The partial win the Google Photos importer relies on.
      expect(result.remaining).toBe(2)
      expect(result.error.message).toContain('2 photo slots remaining')
    }
  })

  it('says "slot" rather than "slots" when exactly one is left', () => {
    const result = checkPhotoCount('free', freeMax - 1, 5)
    expect(result.allowed).toBe(false)
    if (!result.allowed) expect(result.error.message).toContain('1 photo slot remaining')
  })

  it('allows any batch on an unlimited tier', () => {
    for (const tier of ['plus', 'pro'] as Tier[]) {
      const result = checkPhotoCount(tier, 10_000, 500)
      expect(result.allowed).toBe(true)
      if (result.allowed) expect(result.remaining).toBe(Number.POSITIVE_INFINITY)
    }
  })

  it('leaves existing over-limit data readable after a downgrade (FR-6)', () => {
    // A household downgraded with 80 photos keeps them; it just cannot add more.
    const result = checkPhotoCount('free', 80, 1)
    expect(result.allowed).toBe(false)
    if (!result.allowed) expect(result.remaining).toBe(0)
  })
})

// ===========================================================================
// Upload size boundary
// ===========================================================================

describe('checkUploadSize', () => {
  it('allows a file exactly at the tier ceiling', () => {
    expect(checkUploadSize('free', maxUploadBytes('free', false), false).allowed).toBe(true)
  })

  it('blocks a file one byte over', () => {
    const result = checkUploadSize('free', maxUploadBytes('free', false) + 1, false)
    expect(result.allowed).toBe(false)
    if (!result.allowed) {
      expect(result.error.feature).toBe('photo_size')
      expect(result.error.requiredTier).toBe('plus')
      expect(result.error.message).toContain(`${TIER_LIMITS.free.maxPhotoSizeMb}MB`)
    }
  })

  it('applies the video ceiling to videos, not the photo ceiling', () => {
    const justOverPhoto = maxUploadBytes('free', false) + 1
    expect(checkUploadSize('free', justOverPhoto, true).allowed).toBe(true)

    const result = checkUploadSize('free', maxUploadBytes('free', true) + 1, true)
    expect(result.allowed).toBe(false)
    if (!result.allowed) expect(result.error.feature).toBe('video_size')
  })

  it('lets a paid tier through a file the free tier rejects', () => {
    const size = maxUploadBytes('free', false) + 1
    expect(checkUploadSize('free', size, false).allowed).toBe(false)
    expect(checkUploadSize('plus', size, false).allowed).toBe(true)
  })

  it('blocks a file over even the highest tier ceiling', () => {
    const result = checkUploadSize('pro', maxUploadBytes('pro', true) + 1, true)
    expect(result.allowed).toBe(false)
    if (!result.allowed) expect(result.error.requiredTier).toBe('pro')
  })
})

// ===========================================================================
// Grocery providers
// ===========================================================================

describe('checkGroceryProvider', () => {
  it('allows Kroger on every tier', () => {
    for (const tier of ['free', 'plus', 'pro'] as Tier[]) {
      expect(checkGroceryProvider(tier, 'kroger').allowed).toBe(true)
    }
  })

  it('blocks Instacart on free and names the tier that unlocks it', () => {
    const result = checkGroceryProvider('free', 'instacart')
    expect(result.allowed).toBe(false)
    if (!result.allowed) {
      expect(result.error.feature).toBe('grocery:instacart')
      expect(result.error.requiredTier).toBe('plus')
    }
  })

  it('blocks Amazon Fresh on plus but allows it on pro', () => {
    expect(checkGroceryProvider('plus', 'amazon_fresh').allowed).toBe(false)
    expect(checkGroceryProvider('pro', 'amazon_fresh').allowed).toBe(true)
  })

  it('blocks an unknown provider on every tier', () => {
    const result = checkGroceryProvider('pro', 'definitely_not_a_grocer')
    expect(result.allowed).toBe(false)
    if (!result.allowed) expect(result.error.requiredTier).toBe('pro')
  })
})

// ===========================================================================
// Helpers
// ===========================================================================

describe('requiredTierFor', () => {
  it('returns the cheapest tier that satisfies the need', () => {
    expect(requiredTierFor((l) => l.maxPhotos, 10)).toBe('free')
    expect(requiredTierFor((l) => l.maxPhotos, TIER_LIMITS.free.maxPhotos + 1)).toBe('plus')
    expect(requiredTierFor((l) => l.maxMembers, 8)).toBe('plus')
    expect(requiredTierFor((l) => l.maxMembers, 15)).toBe('pro')
  })

  it('returns pro when nothing satisfies the need', () => {
    expect(requiredTierFor((l) => l.maxMembers, 1000)).toBe('pro')
  })
})

describe('photoQuota', () => {
  it('reports free as limited and paid tiers as unlimited', () => {
    expect(photoQuota('free').unlimited).toBe(false)
    expect(photoQuota('plus').unlimited).toBe(true)
    expect(photoQuota('pro').unlimited).toBe(true)
  })

  it('reports the byte ceiling for the media kind', () => {
    expect(photoQuota('free', false).maxBytes).toBe(TIER_LIMITS.free.maxPhotoSizeMb * 1024 * 1024)
    expect(photoQuota('free', true).maxBytes).toBe(TIER_LIMITS.free.maxVideoSizeMb * 1024 * 1024)
  })
})

describe('isGateError', () => {
  it('recognises both error shapes and rejects everything else', () => {
    expect(isGateError({ code: 'TIER_LIMIT' })).toBe(true)
    expect(isGateError({ code: 'USAGE_LIMIT' })).toBe(true)
    expect(isGateError({ code: 'SOMETHING_ELSE' })).toBe(false)
    expect(isGateError(null)).toBe(false)
    expect(isGateError('TIER_LIMIT')).toBe(false)
    expect(isGateError(undefined)).toBe(false)
  })
})

// ===========================================================================
// Config invariants
// ===========================================================================

describe('TIER_LIMITS shape', () => {
  it('is monotonic — a higher tier never gets less', () => {
    const keys = ['maxPhotos', 'maxPhotoSizeMb', 'maxVideoSizeMb', 'maxMembers'] as const
    for (const key of keys) {
      expect(TIER_LIMITS.plus[key]).toBeGreaterThanOrEqual(TIER_LIMITS.free[key])
      expect(TIER_LIMITS.pro[key]).toBeGreaterThanOrEqual(TIER_LIMITS.plus[key])
    }

    for (const category of ['ai_recipes', 'ai_meal_plans', 'magic_imports', 'grocery'] as const) {
      expect(TIER_LIMITS.plus.monthlyCalls[category]).toBeGreaterThanOrEqual(
        TIER_LIMITS.free.monthlyCalls[category]
      )
      expect(TIER_LIMITS.pro.monthlyCalls[category]).toBeGreaterThanOrEqual(
        TIER_LIMITS.plus.monthlyCalls[category]
      )
    }

    expect(TIER_LIMITS.plus.monthlyAiCostBudgetUsd).toBeGreaterThan(
      TIER_LIMITS.free.monthlyAiCostBudgetUsd
    )
    expect(TIER_LIMITS.pro.monthlyAiCostBudgetUsd).toBeGreaterThan(
      TIER_LIMITS.plus.monthlyAiCostBudgetUsd
    )
  })

  it('never states a literal unlimited AI allowance', () => {
    // "Unlimited" against a per-token vendor bill is an unbounded liability.
    // The PRD asks for it on Family Pro; this is where that is refused.
    for (const tier of ['free', 'plus', 'pro'] as Tier[]) {
      for (const category of ['ai_recipes', 'ai_meal_plans', 'magic_imports', 'grocery'] as const) {
        expect(Number.isFinite(TIER_LIMITS[tier].monthlyCalls[category])).toBe(true)
      }
      expect(Number.isFinite(TIER_LIMITS[tier].monthlyAiCostBudgetUsd)).toBe(true)
      expect(TIER_LIMITS[tier].monthlyAiCostBudgetUsd).toBeGreaterThan(0)
    }
  })

  it('matches the prices the PRD advertises', () => {
    expect(TIER_PRICING.plus.month).toBe(799)
    expect(TIER_PRICING.plus.year).toBe(6999)
    expect(TIER_PRICING.pro.month).toBe(1499)
    expect(TIER_PRICING.pro.year).toBe(12999)
  })

  it('prices the annual plan below twelve months of the monthly plan', () => {
    expect(TIER_PRICING.plus.year).toBeLessThan(TIER_PRICING.plus.month * 12)
    expect(TIER_PRICING.pro.year).toBeLessThan(TIER_PRICING.pro.month * 12)
  })
})
