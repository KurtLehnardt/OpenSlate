/**
 * The pure half of usage metering: period arithmetic and the quota decision.
 *
 * Kept free of I/O (and of `server-only`) so the boundaries can be tested for
 * what they are — arithmetic — rather than against a mocked database.
 */

import {
  EVENT_TYPE_CATEGORY,
  TIER_LIMITS,
  type Tier,
  type TierLimits,
  type UsageCategory,
  type UsageEventType,
} from './tiers'
import type { UsageLimitError } from './entitlement'

/**
 * First day of the billing period containing `at`, as `YYYY-MM-DD` in UTC.
 *
 * UTC, not the household's timezone. A household that moves timezone, or a
 * server that runs in a different one, must not be able to shift its own reset
 * boundary — the existing daily counter in meals/actions.ts already formats its
 * key with `timeZone: 'UTC'` for exactly this reason, and the two must agree.
 *
 * Calendar-month windows, matching the PRD ("current calendar month"). Aligning
 * the window to the Stripe billing anchor instead is a follow-up: it needs
 * `current_period_start` to be reliably populated, which it is not until real
 * subscriptions exist.
 */
export function periodStart(at: Date = new Date()): string {
  const y = at.getUTCFullYear()
  const m = String(at.getUTCMonth() + 1).padStart(2, '0')
  return `${y}-${m}-01`
}

/** First day of the period after the one containing `at`. Used for "resets on". */
export function periodEnd(at: Date = new Date()): string {
  const y = at.getUTCFullYear()
  const m = at.getUTCMonth()
  const next = new Date(Date.UTC(m === 11 ? y + 1 : y, (m + 1) % 12, 1))
  return periodStart(next)
}

export function categoryForEventType(eventType: UsageEventType): UsageCategory {
  return EVENT_TYPE_CATEGORY[eventType]
}

export interface QuotaState {
  /** Calls already made in this period for the category being checked. */
  readonly categoryCalls: number
  /** Real provider spend already recorded this period, across ALL categories. */
  readonly totalCostUsd: number
}

export type QuotaDecision =
  | { readonly allowed: true; readonly used: number; readonly limit: number }
  | { readonly allowed: false; readonly error: UsageLimitError }

/**
 * Two ceilings, and either one can stop a call.
 *
 * `monthlyCalls` is the product promise — the number on the pricing page.
 * `monthlyAiCostBudgetUsd` is the business guard, and it is the one that
 * matters: the PRD sized its call allowances against an assumed $0.01-$0.05 per
 * call, but a 16k-token meal plan bills up to ~$0.25, so the advertised
 * OpenSlate+ allowance alone is worth more provider spend than the plan's
 * revenue. See the commentary on TIER_LIMITS.
 *
 * The cost budget is checked against spend ALREADY recorded, because the cost
 * of the call being authorised is unknowable until it returns. That means a
 * household can overshoot its budget by at most one call. Reserving a
 * worst-case estimate up front and refunding the difference would close that
 * gap, at the price of denying calls the household could have afforded;
 * one call of slack is the cheaper error.
 */
export function decideQuota(
  limits: TierLimits,
  category: UsageCategory,
  state: QuotaState
): QuotaDecision {
  const callLimit = limits.monthlyCalls[category]

  if (state.categoryCalls >= callLimit) {
    return {
      allowed: false,
      error: {
        code: 'USAGE_LIMIT',
        feature: category,
        used: state.categoryCalls,
        limit: callLimit,
        message: `You've used all ${callLimit} ${describeCategory(category)} this month on the ${limits.label} plan.`,
      },
    }
  }

  if (state.totalCostUsd >= limits.monthlyAiCostBudgetUsd) {
    return {
      allowed: false,
      error: {
        code: 'USAGE_LIMIT',
        feature: category,
        used: state.categoryCalls,
        limit: callLimit,
        message: `This month's AI allowance for the ${limits.label} plan is used up. It resets at the start of next month.`,
      },
    }
  }

  return { allowed: true, used: state.categoryCalls, limit: callLimit }
}

function describeCategory(category: UsageCategory): string {
  switch (category) {
    case 'ai_recipes':
      return 'AI recipes'
    case 'ai_meal_plans':
      return 'AI meal plans'
    case 'magic_imports':
      return 'Magic Imports'
    case 'grocery':
      return 'grocery AI lookups'
  }
}

export interface CategoryUsage {
  readonly used: number
  readonly limit: number
  readonly remaining: number
}

export interface UsageSummary {
  readonly tier: Tier
  readonly periodStart: string
  readonly periodEnd: string
  readonly ai_recipes: CategoryUsage
  readonly ai_meal_plans: CategoryUsage
  readonly magic_imports: CategoryUsage
  readonly grocery: CategoryUsage
  /** Real provider spend this period, and the tier's ceiling on it. */
  readonly costUsd: number
  readonly costBudgetUsd: number
}

/** PRD FR-11's payload, built from counter rows. Pure, so it is testable. */
export function buildUsageSummary(
  tier: Tier,
  counters: ReadonlyArray<{ category: string; call_count: number; cost_usd: number | string }>,
  at: Date = new Date()
): UsageSummary {
  const limits = TIER_LIMITS[tier]

  const byCategory = (category: UsageCategory): CategoryUsage => {
    const used = counters.find((c) => c.category === category)?.call_count ?? 0
    const limit = limits.monthlyCalls[category]
    return { used, limit, remaining: Math.max(0, limit - used) }
  }

  const costUsd = counters.reduce((sum, c) => sum + Number(c.cost_usd ?? 0), 0)

  return {
    tier,
    periodStart: periodStart(at),
    periodEnd: periodEnd(at),
    ai_recipes: byCategory('ai_recipes'),
    ai_meal_plans: byCategory('ai_meal_plans'),
    magic_imports: byCategory('magic_imports'),
    grocery: byCategory('grocery'),
    costUsd: Math.round(costUsd * 1e6) / 1e6,
    costBudgetUsd: limits.monthlyAiCostBudgetUsd,
  }
}
