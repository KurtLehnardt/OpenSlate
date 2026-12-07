import 'server-only'

import { createAdminClient } from '@/lib/supabase/admin'
import { getEntitlement } from '@/lib/entitlements'
import type { MeteringSetupError, UsageLimitError } from '@/lib/billing/entitlement'
import {
  METERING_TRANSIENT_MESSAGE,
  logMeteringError,
  meteringSetupError,
  type MeteringDbError,
  type MeteringErrorClass,
} from '@/lib/billing/metering-errors'
import {
  buildUsageSummary,
  categoryForEventType,
  decideQuota,
  periodStart,
  type UsageSummary,
} from '@/lib/billing/quota'
import { withAiUsage, type AiUsageTotals } from '@/lib/billing/ai-usage'
import type { Tier, UsageCategory, UsageEventType } from '@/lib/billing/tiers'

/**
 * Usage metering: reserve a slot, make the call, record what it really cost.
 *
 * THE RESERVATION IS A COMPARE-AND-SWAP, generalised from the daily AI counter
 * in meals/actions.ts (`checkAndIncrementAILimit`). That code reads
 * households.settings, then UPDATEs with the value it read pinned in the WHERE
 * clause, and retries when the update matches zero rows — so two concurrent
 * requests cannot both pass the same limit check. It is the right pattern; it
 * was just welded to one JSONB blob, one feature and one day-long window.
 *
 * Here the same loop runs against `usage_counters`, with an explicit `version`
 * column instead of matching on the counted value. Matching on the value is
 * subtly wrong once a row carries two counters: two writers that increment
 * *different* columns both see their own column unchanged and both succeed,
 * losing one update. A monotonic version has no such blind spot.
 *
 * `usage_events` stays append-only and is never consulted for a limit decision.
 * It is the audit trail and the cost-reconciliation source; the counter is the
 * gate. Counting rows to decide would be read-then-write, which is exactly the
 * race PRD R5 flags.
 */

const MAX_CAS_RETRIES = 4

export interface UsageReservation {
  readonly householdId: string
  readonly memberId: string | null
  readonly category: UsageCategory
  readonly periodStart: string
  readonly tier: Tier
  /** Calls left in this category after this one. Surfaced to the UI. */
  readonly remaining: number
}

export type ReserveResult =
  | { readonly ok: true; readonly reservation: UsageReservation }
  | { readonly ok: false; readonly error: UsageLimitError | MeteringSetupError }

interface CounterRow {
  category: string
  call_count: number
  cost_usd: number | string
  version: number
}

type Admin = ReturnType<typeof createAdminClient>

async function readCounters(
  admin: Admin,
  householdId: string,
  period: string
): Promise<{ rows: CounterRow[]; error: MeteringDbError | null }> {
  const { data, error } = await admin
    .from('usage_counters')
    .select('category, call_count, cost_usd, version')
    .eq('household_id', householdId)
    .eq('period_start', period)

  return {
    rows: (data ?? []) as unknown as CounterRow[],
    error: (error as MeteringDbError | null) ?? null,
  }
}

/**
 * Atomically claim one call against the household's quota.
 *
 * Returns a structured USAGE_LIMIT error (PRD FR-10) without making any
 * mutation when the household is out of allowance — and, critically, before the
 * Anthropic API is called, so a denied request costs nothing.
 *
 * NOTE ON FAILED CALLS: a reservation is never released. If the provider call
 * then fails, the household has still burned a slot. That matches the behaviour
 * of the counter this replaces, and the alternative is worse: we cannot tell a
 * network error (nothing billed) from a post-response parse failure (fully
 * billed), so a refund path would be a free-retry exploit on the second.
 */
export async function reserveUsage(
  householdId: string,
  category: UsageCategory,
  memberId: string | null = null
): Promise<ReserveResult> {
  const entitlement = await getEntitlement(householdId)
  const limits = entitlement.limits
  const period = periodStart()
  const admin = createAdminClient()

  for (let attempt = 0; attempt < MAX_CAS_RETRIES; attempt++) {
    const { rows: counters, error: readError } = await readCounters(admin, householdId, period)
    if (readError) {
      // A read error still yields no rows, as before, and the write below fails
      // the call closed. The one change: a setup-class cause (tables missing,
      // key rejected) is logged and reported here instead of being swallowed.
      const setup = meteringSetupError(logMeteringError('read usage counters', readError), category)
      if (setup) return { ok: false, error: setup }
    }
    const current = counters.find((c) => c.category === category)

    const decision = decideQuota(limits, category, {
      categoryCalls: current?.call_count ?? 0,
      totalCostUsd: counters.reduce((sum, c) => sum + Number(c.cost_usd ?? 0), 0),
    })

    if (!decision.allowed) return { ok: false, error: decision.error }

    if (!current) {
      // First call of the period for this bucket. A concurrent request may be
      // inserting the same row; the primary key turns that into 23505 and we
      // go round again, this time taking the UPDATE branch.
      const { error } = await admin.from('usage_counters').insert({
        household_id: householdId,
        period_start: period,
        category,
        call_count: 1,
        cost_usd: 0,
        version: 1,
      })

      if (!error) {
        return {
          ok: true,
          reservation: reservation(householdId, memberId, category, period, entitlement.effectiveTier, decision.limit - 1),
        }
      }
      if (error.code !== '23505') {
        return { ok: false, error: failureFor('create usage counter', error, category) }
      }
      continue
    }

    // Conditional update: only lands if nobody else has written this row since
    // it was read. A zero-row result means someone did; re-read and retry.
    const { data: updated, error } = await admin
      .from('usage_counters')
      .update({
        call_count: current.call_count + 1,
        version: current.version + 1,
        updated_at: new Date().toISOString(),
      })
      .eq('household_id', householdId)
      .eq('period_start', period)
      .eq('category', category)
      .eq('version', current.version)
      .select('version')

    if (error) {
      return { ok: false, error: failureFor('increment usage counter', error, category) }
    }

    if (updated && updated.length > 0) {
      return {
        ok: true,
        reservation: reservation(
          householdId,
          memberId,
          category,
          period,
          entitlement.effectiveTier,
          Math.max(0, decision.limit - (current.call_count + 1))
        ),
      }
    }
    // Contended — loop.
  }

  return { ok: false, error: unavailable(category) }
}

function reservation(
  householdId: string,
  memberId: string | null,
  category: UsageCategory,
  period: string,
  tier: Tier,
  remaining: number
): UsageReservation {
  return { householdId, memberId, category, periodStart: period, tier, remaining }
}

function unavailable(category: UsageCategory): UsageLimitError {
  return {
    code: 'USAGE_LIMIT',
    feature: category,
    used: 0,
    limit: 0,
    message: METERING_TRANSIENT_MESSAGE,
  }
}

/**
 * Log the real cause of a failed metering write and pick the error to return.
 * Always an error, never a reservation: the call stays failed closed. Only the
 * wording differs, so an administrator can tell "not set up" from "try again".
 */
function failureFor(
  context: string,
  error: MeteringDbError,
  category: UsageCategory
): UsageLimitError | MeteringSetupError {
  const cls: MeteringErrorClass | null = logMeteringError(context, error)
  return meteringSetupError(cls, category) ?? unavailable(category)
}

/**
 * Write what the call actually cost: one append-only `usage_events` row, plus a
 * compare-and-swap that folds the spend into the period counter.
 *
 * Never throws. A metering failure must not turn a successful, already-billed
 * AI response into a user-visible error — it is logged loudly instead, and the
 * `usage_events` row (written first) is enough to reconcile the counter later.
 */
export async function recordUsage(
  reservationOrHousehold: UsageReservation | string,
  eventType: UsageEventType,
  usage: AiUsageTotals,
  metadata: Record<string, unknown> = {}
): Promise<void> {
  const admin = createAdminClient()

  const householdId =
    typeof reservationOrHousehold === 'string'
      ? reservationOrHousehold
      : reservationOrHousehold.householdId
  const memberId =
    typeof reservationOrHousehold === 'string' ? null : reservationOrHousehold.memberId
  const period =
    typeof reservationOrHousehold === 'string'
      ? periodStart()
      : reservationOrHousehold.periodStart

  const category = categoryForEventType(eventType)

  const { error: insertError } = await admin.from('usage_events').insert({
    household_id: householdId,
    member_id: memberId,
    event_type: eventType,
    category,
    model: usage.model,
    input_tokens: usage.inputTokens,
    output_tokens: usage.outputTokens,
    cost_usd: usage.costUsd,
    metadata: metadata as never,
  })

  if (insertError) {
    logMeteringError('record usage event', insertError)
  }

  if (usage.costUsd <= 0) return

  for (let attempt = 0; attempt < MAX_CAS_RETRIES; attempt++) {
    const { rows: counters } = await readCounters(admin, householdId, period)
    const current = counters.find((c) => c.category === category)

    if (!current) {
      const { error } = await admin.from('usage_counters').insert({
        household_id: householdId,
        period_start: period,
        category,
        call_count: 1,
        cost_usd: usage.costUsd,
        version: 1,
      })
      if (!error) return
      if (error.code !== '23505') {
        logMeteringError('create counter while settling cost', error)
        return
      }
      continue
    }

    const { data: updated, error } = await admin
      .from('usage_counters')
      .update({
        cost_usd: Number(current.cost_usd ?? 0) + usage.costUsd,
        version: current.version + 1,
        updated_at: new Date().toISOString(),
      })
      .eq('household_id', householdId)
      .eq('period_start', period)
      .eq('category', category)
      .eq('version', current.version)
      .select('version')

    if (error) {
      logMeteringError('settle cost', error)
      return
    }
    if (updated && updated.length > 0) return
  }

  console.error(
    `[usage] gave up settling $${usage.costUsd} of ${category} spend for household ${householdId} after ${MAX_CAS_RETRIES} attempts; usage_events row is authoritative`
  )
}

/**
 * The whole gated-AI-call shape in one call: reserve, run, meter.
 *
 * ```ts
 * const result = await meteredAiCall(householdId, 'ai_meal_plan', memberId, () =>
 *   generateMealPlan(preferences, recipes, weekStart)
 * )
 * if ('error' in result) return { error: result.error.message }
 * ```
 */
export async function meteredAiCall<T>(
  householdId: string,
  eventType: UsageEventType,
  memberId: string | null,
  fn: () => Promise<T>,
  metadata: Record<string, unknown> = {}
): Promise<{ value: T; remaining: number } | { error: UsageLimitError | MeteringSetupError }> {
  const category = categoryForEventType(eventType)
  const reserved = await reserveUsage(householdId, category, memberId)
  if (!reserved.ok) return { error: reserved.error }

  const { result } = await withAiUsage(fn, async (usage) => {
    await recordUsage(reserved.reservation, eventType, usage, metadata)
  })

  return { value: result, remaining: reserved.reservation.remaining }
}

/** PRD FR-11. */
export async function getUsageSummary(householdId: string): Promise<UsageSummary> {
  const entitlement = await getEntitlement(householdId)
  const admin = createAdminClient()
  const { rows: counters } = await readCounters(admin, householdId, periodStart())
  return buildUsageSummary(entitlement.effectiveTier, counters)
}

export { periodStart, periodEnd, categoryForEventType } from '@/lib/billing/quota'
export type { UsageSummary } from '@/lib/billing/quota'
