import 'server-only'

import { cache } from 'react'

import { createAdminClient } from '@/lib/supabase/admin'
import {
  entitlementFromRow,
  type Entitlement,
  type SubscriptionRow,
} from '@/lib/billing/entitlement'
import { classifyMeteringError, logMeteringError } from '@/lib/billing/metering-errors'
import type { Tier } from '@/lib/billing/tiers'

/**
 * "Can this household do X?" — the single entry point for that question.
 *
 * Reads `subscriptions`, which PRD FR-8 makes authoritative, and falls back to
 * the `households.is_premium` cache only when no subscription row exists at all
 * (a household created before migration 00033). Where the two disagree,
 * subscriptions wins.
 *
 * PERFORMANCE — PRD NFR-1 asks for p95 <= 50ms on gate checks.
 *
 * `getEntitlement` is wrapped in React's `cache()`, so N gate checks inside one
 * request cost ONE query against a unique index. This is the first use of
 * `cache()` in this codebase, and it was worth introducing here precisely
 * because some pages already pay up to three serial round trips to
 * `auth.getUser()`; a gate that added a query per check would have made a known
 * problem materially worse.
 *
 * `cache()` only memoises within a request scope. Callers outside one — the
 * Stripe webhook, cron jobs, tests — must use `getEntitlementUncached`. They
 * are two exports rather than one function with a flag, so the wrong one cannot
 * be selected by passing the wrong argument.
 *
 * Everything pure (the gate boundaries, the error shapes, the row mapping)
 * lives in lib/billing/entitlement.ts and is re-exported below, so callers have
 * one import to remember and tests can reach the logic without `server-only`.
 */

export * from '@/lib/billing/entitlement'
export {
  TIER_LIMITS,
  TIER_PRICING,
  TIERS,
  DEFAULT_TRIAL_DAYS,
  REFERRAL_TRIAL_DAYS,
  effectiveTier,
  limitsFor,
  maxUploadBytes,
  type BillingInterval,
  type SubscriptionStatus,
  type Tier,
  type TierLimits,
  type UsageCategory,
  type UsageEventType,
} from '@/lib/billing/tiers'

const SUBSCRIPTION_COLUMNS =
  'tier, status, trial_end, current_period_end, cancel_at_period_end, stripe_customer_id'

/**
 * Uncached read. Use from webhooks, cron and tests; server components and
 * server actions should use `getEntitlement`.
 */
export async function getEntitlementUncached(householdId: string): Promise<Entitlement> {
  if (!householdId) return entitlementFromRow('', null, false)

  const admin = createAdminClient()

  const { data: row, error } = await admin
    .from('subscriptions')
    .select(SUBSCRIPTION_COLUMNS)
    .eq('household_id', householdId)
    .maybeSingle()

  if (error) {
    // Fail closed. A database blip must not hand out paid features, and it must
    // not take the app down either.
    //
    // A setup-class cause (missing table, bad key) gets its stable `[usage]`
    // line so the real reason is in the log. The entitlement is unchanged.
    const cls = classifyMeteringError(error)
    if (cls && cls !== 'other') {
      logMeteringError('look up subscription', error)
    } else {
      console.error(
        `[entitlements] subscription lookup failed for ${householdId}:`,
        error.message
      )
    }
    return entitlementFromRow(householdId, null, false)
  }

  if (row) {
    return entitlementFromRow(householdId, row as unknown as SubscriptionRow, false)
  }

  // No subscription row: fall back to the legacy is_premium cache.
  const { data: household } = await admin
    .from('households')
    .select('is_premium')
    .eq('id', householdId)
    .maybeSingle()

  return entitlementFromRow(
    householdId,
    null,
    Boolean((household as { is_premium?: boolean } | null)?.is_premium)
  )
}

/**
 * Per-request memoised read. Call this from server components and server
 * actions: every gate check in a request shares one query.
 */
export const getEntitlement = cache(getEntitlementUncached)

/** Convenience: just the tier the household may use right now. */
export async function getTier(householdId: string): Promise<Tier> {
  return (await getEntitlement(householdId)).effectiveTier
}
