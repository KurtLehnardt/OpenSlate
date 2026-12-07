import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

import {
  FALLBACK_PRICE,
  MODEL_PRICES,
  costUsd,
  worstCaseCostUsd,
} from '@/lib/billing/model-pricing'
import {
  buildUsageSummary,
  categoryForEventType,
  decideQuota,
  periodEnd,
  periodStart,
} from '@/lib/billing/quota'
import {
  EVENT_TYPE_CATEGORY,
  TIER_LIMITS,
  TIER_PRICING,
  USAGE_EVENT_TYPES,
  type UsageEventType,
} from '@/lib/billing/tiers'
import { recordAiTokenUsage, totalsOf, withAiUsage } from '@/lib/billing/ai-usage'
import { MAX_OUTPUT_TOKENS, MODEL } from '@/lib/ai'

/**
 * Sourced from production, never re-declared here.
 *
 * Both of these used to be literals in this file: the model was pinned to
 * `claude-sonnet-4-20250514` after production had moved to Sonnet 5, and the
 * meal-plan ceiling was still 16_384 after it was lowered to 14336. Neither
 * drift could fail a test, because the test was asserting against its own copy
 * -- the same defect that took the weather suite offline.
 */
const SONNET = MODEL
const MEAL_PLAN_MAX_TOKENS = MAX_OUTPUT_TOKENS.mealPlan
const RECIPE_MAX_TOKENS = MAX_OUTPUT_TOKENS.recipe

/** 2,000 input + a ceiling-length meal plan, at $3/$15 per MTok. */
const MEAL_PLAN_CEILING_COST = (2_000 * 3 + MEAL_PLAN_MAX_TOKENS * 15) / 1_000_000

// ===========================================================================
// Cost computation
// ===========================================================================

describe('costUsd', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(() => {
    // vi.spyOn returns the EXISTING spy when a method is already spied, so
    // without this the call counts leak between tests in this block.
    vi.restoreAllMocks()
  })

  it('prices input and output separately at the model rate', () => {
    // 1M input at $3 + 1M output at $15.
    expect(costUsd(SONNET, { inputTokens: 1_000_000, outputTokens: 0 })).toBe(3)
    expect(costUsd(SONNET, { inputTokens: 0, outputTokens: 1_000_000 })).toBe(15)
    expect(costUsd(SONNET, { inputTokens: 1_000_000, outputTokens: 1_000_000 })).toBe(18)
  })

  it('computes a realistic meal-plan call', () => {
    expect(
      costUsd(SONNET, { inputTokens: 2_000, outputTokens: MEAL_PLAN_MAX_TOKENS })
    ).toBeCloseTo(MEAL_PLAN_CEILING_COST, 5)
  })

  it('is zero for a call that billed nothing', () => {
    expect(costUsd(SONNET, { inputTokens: 0, outputTokens: 0 })).toBe(0)
  })

  it('rounds to six decimals, matching usage_events.cost_usd numeric(12,6)', () => {
    const value = costUsd(SONNET, { inputTokens: 1, outputTokens: 1 })
    expect(value).toBe(0.000018)
    expect(String(value).split('.')[1]?.length ?? 0).toBeLessThanOrEqual(6)
  })

  it('prices an unknown model at the Sonnet fallback rather than at zero', () => {
    // Metering an unrecognised model at zero is how a cost control silently
    // stops controlling costs.
    const unknown = costUsd('claude-model-from-the-future', {
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
    })
    expect(unknown).toBe(FALLBACK_PRICE.inputPerMTok + FALLBACK_PRICE.outputPerMTok)
    expect(unknown).toBeGreaterThan(0)
  })

  it('warns when it has to fall back', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    costUsd('nope', { inputTokens: 1, outputTokens: 1 })
    expect(warn).toHaveBeenCalled()
  })

  it('does not warn for a known model', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    costUsd(SONNET, { inputTokens: 1, outputTokens: 1 })
    expect(warn).not.toHaveBeenCalled()
  })

  it('treats a null model as unknown without throwing', () => {
    expect(costUsd(null, { inputTokens: 1_000_000, outputTokens: 0 })).toBe(3)
  })

  it('clamps negative token counts instead of crediting the household', () => {
    expect(costUsd(SONNET, { inputTokens: -1_000_000, outputTokens: 1_000_000 })).toBe(15)
  })

  it('prices Opus above Sonnet above Haiku', () => {
    const usage = { inputTokens: 1_000_000, outputTokens: 1_000_000 }
    expect(costUsd('claude-opus-4-1', usage)).toBeGreaterThan(costUsd(SONNET, usage))
    expect(costUsd(SONNET, usage)).toBeGreaterThan(costUsd('claude-haiku-4-5', usage))
  })

  it('prices every model in the table at a positive rate', () => {
    for (const [model, price] of Object.entries(MODEL_PRICES)) {
      expect(price.inputPerMTok).toBeGreaterThan(0)
      expect(price.outputPerMTok).toBeGreaterThan(0)
      expect(costUsd(model, { inputTokens: 1000, outputTokens: 1000 })).toBeGreaterThan(0)
    }
  })
})

// ===========================================================================
// The unit economics the PRD got wrong
// ===========================================================================

describe('unit economics', () => {
  /**
   * The PRD states "~$0.01-$0.05 per call" and sizes every tier limit from it.
   * These assert the real numbers, so if anyone re-derives the limits from the
   * PRD's figure the suite objects.
   */

  it('a max-length meal plan costs far more than the PRD assumed', () => {
    const worstCase = worstCaseCostUsd(SONNET, MEAL_PLAN_MAX_TOKENS, 2_000)
    expect(worstCase).toBeGreaterThan(0.05)
    expect(worstCase).toBeGreaterThan(0.2)
  })

  it("the PRD's OpenSlate+ allowance costs more than OpenSlate+ earns", () => {
    // The PRD's allowance -- 30 meal plans + 30 recipes + 50 imports -- each at
    // its max_tokens ceiling. TIER_LIMITS now advertises 15 meal plans rather
    // than the PRD's 30, and the allowance is still underwater at that.
    const mealPlan = worstCaseCostUsd(SONNET, MEAL_PLAN_MAX_TOKENS, 2_000)
    const recipe = worstCaseCostUsd(SONNET, RECIPE_MAX_TOKENS, 500)
    const magicImport = worstCaseCostUsd(SONNET, MAX_OUTPUT_TOKENS.extraction, 1_500)

    const allowanceCost =
      TIER_LIMITS.plus.monthlyCalls.ai_meal_plans * mealPlan +
      TIER_LIMITS.plus.monthlyCalls.ai_recipes * recipe +
      TIER_LIMITS.plus.monthlyCalls.magic_imports * magicImport

    const revenue = TIER_PRICING.plus.month / 100
    expect(allowanceCost).toBeGreaterThan(revenue)
  })

  it('the cost budget, not the call allowance, is what keeps OpenSlate+ profitable', () => {
    const revenue = TIER_PRICING.plus.month / 100
    // Leave room for Stripe's 2.9% + $0.30 and for everything else.
    expect(TIER_LIMITS.plus.monthlyAiCostBudgetUsd).toBeLessThan(revenue * 0.5)
  })

  it('a free household cannot cost more than a dollar of AI a month', () => {
    expect(TIER_LIMITS.free.monthlyAiCostBudgetUsd).toBeLessThanOrEqual(1)
  })
})

// ===========================================================================
// Quota decisions
// ===========================================================================

describe('decideQuota', () => {
  const free = TIER_LIMITS.free

  it('allows the call that exactly reaches the limit', () => {
    const limit = free.monthlyCalls.ai_recipes
    const decision = decideQuota(free, 'ai_recipes', {
      categoryCalls: limit - 1,
      totalCostUsd: 0,
    })
    expect(decision.allowed).toBe(true)
    if (decision.allowed) {
      expect(decision.used).toBe(limit - 1)
      expect(decision.limit).toBe(limit)
    }
  })

  it('denies the call one past the limit with a USAGE_LIMIT error', () => {
    const limit = free.monthlyCalls.ai_recipes
    const decision = decideQuota(free, 'ai_recipes', { categoryCalls: limit, totalCostUsd: 0 })
    expect(decision.allowed).toBe(false)
    if (!decision.allowed) {
      expect(decision.error.code).toBe('USAGE_LIMIT')
      expect(decision.error.feature).toBe('ai_recipes')
      expect(decision.error.used).toBe(limit)
      expect(decision.error.limit).toBe(limit)
      expect(decision.error.message).toContain('AI recipes')
    }
  })

  it('counts each category separately', () => {
    // Exhausting recipes must not block meal plans.
    const state = { categoryCalls: 0, totalCostUsd: 0 }
    expect(decideQuota(free, 'ai_meal_plans', state).allowed).toBe(true)
  })

  it('denies on the cost budget even when calls remain', () => {
    const decision = decideQuota(free, 'ai_recipes', {
      categoryCalls: 0,
      totalCostUsd: free.monthlyAiCostBudgetUsd,
    })
    expect(decision.allowed).toBe(false)
    if (!decision.allowed) {
      expect(decision.error.code).toBe('USAGE_LIMIT')
      expect(decision.error.message).toContain('resets')
    }
  })

  it('allows the call that brings spend to one cent under budget', () => {
    const decision = decideQuota(free, 'ai_recipes', {
      categoryCalls: 0,
      totalCostUsd: free.monthlyAiCostBudgetUsd - 0.01,
    })
    expect(decision.allowed).toBe(true)
  })

  it('checks the call limit before the budget, so the message names the real cause', () => {
    const decision = decideQuota(free, 'ai_recipes', {
      categoryCalls: free.monthlyCalls.ai_recipes,
      totalCostUsd: free.monthlyAiCostBudgetUsd,
    })
    expect(decision.allowed).toBe(false)
    if (!decision.allowed) expect(decision.error.message).toContain('AI recipes')
  })

  it('gives paid tiers strictly more headroom at the same usage', () => {
    const atFreeLimit = {
      categoryCalls: TIER_LIMITS.free.monthlyCalls.ai_meal_plans,
      totalCostUsd: 0,
    }
    expect(decideQuota(TIER_LIMITS.free, 'ai_meal_plans', atFreeLimit).allowed).toBe(false)
    expect(decideQuota(TIER_LIMITS.plus, 'ai_meal_plans', atFreeLimit).allowed).toBe(true)
    expect(decideQuota(TIER_LIMITS.pro, 'ai_meal_plans', atFreeLimit).allowed).toBe(true)
  })

  it('stops even Family Pro at its fair-use ceiling', () => {
    const decision = decideQuota(TIER_LIMITS.pro, 'ai_meal_plans', {
      categoryCalls: TIER_LIMITS.pro.monthlyCalls.ai_meal_plans,
      totalCostUsd: 0,
    })
    expect(decision.allowed).toBe(false)
  })
})

// ===========================================================================
// Period arithmetic
// ===========================================================================

describe('periodStart / periodEnd', () => {
  it('returns the first of the month in UTC', () => {
    expect(periodStart(new Date('2026-03-17T12:00:00Z'))).toBe('2026-03-01')
    expect(periodStart(new Date('2026-03-01T00:00:00Z'))).toBe('2026-03-01')
    expect(periodStart(new Date('2026-03-31T23:59:59Z'))).toBe('2026-03-01')
  })

  it('zero-pads single-digit months', () => {
    expect(periodStart(new Date('2026-01-05T00:00:00Z'))).toBe('2026-01-01')
    expect(periodStart(new Date('2026-09-05T00:00:00Z'))).toBe('2026-09-01')
  })

  it('rolls over the year at the December boundary', () => {
    expect(periodEnd(new Date('2026-12-15T00:00:00Z'))).toBe('2027-01-01')
  })

  it('uses UTC, not the host timezone, so a reset boundary cannot be shifted', () => {
    // 2026-03-01T00:30Z is still 2026-02-28 in US/Pacific. The window must not
    // depend on where the server or the household happens to be.
    expect(periodStart(new Date('2026-03-01T00:30:00Z'))).toBe('2026-03-01')
    // ...and the last instant of February is still February.
    expect(periodStart(new Date('2026-02-28T23:59:59Z'))).toBe('2026-02-01')
  })

  it('reports the next period as the end of this one', () => {
    expect(periodEnd(new Date('2026-03-17T12:00:00Z'))).toBe('2026-04-01')
  })
})

// ===========================================================================
// Event type mapping (PRD FR-9)
// ===========================================================================

describe('categoryForEventType', () => {
  it('maps every event type to a category', () => {
    for (const eventType of USAGE_EVENT_TYPES) {
      const category = categoryForEventType(eventType)
      expect(TIER_LIMITS.free.monthlyCalls[category]).toBeTypeOf('number')
    }
  })

  it("follows the PRD's function-to-category table", () => {
    expect(categoryForEventType('ai_recipe')).toBe('ai_recipes')
    expect(categoryForEventType('ai_recipe_image')).toBe('ai_recipes')
    expect(categoryForEventType('ai_meal_plan')).toBe('ai_meal_plans')
    expect(categoryForEventType('magic_import_image')).toBe('magic_imports')
    expect(categoryForEventType('magic_import_pdf')).toBe('magic_imports')
    expect(categoryForEventType('magic_import_text')).toBe('magic_imports')
    expect(categoryForEventType('grocery_normalize')).toBe('grocery')
  })

  it('leaves no event type unmapped', () => {
    const mapped = Object.keys(EVENT_TYPE_CATEGORY) as UsageEventType[]
    expect(new Set(mapped)).toEqual(new Set(USAGE_EVENT_TYPES))
  })
})

// ===========================================================================
// Usage summary (PRD FR-11)
// ===========================================================================

describe('buildUsageSummary', () => {
  const at = new Date('2026-03-17T00:00:00Z')

  it('reports used, limit and remaining per category', () => {
    const summary = buildUsageSummary(
      'free',
      [
        { category: 'ai_recipes', call_count: 2, cost_usd: 0.12 },
        { category: 'ai_meal_plans', call_count: 1, cost_usd: 0.2 },
      ],
      at
    )

    expect(summary.ai_recipes).toEqual({
      used: 2,
      limit: TIER_LIMITS.free.monthlyCalls.ai_recipes,
      remaining: TIER_LIMITS.free.monthlyCalls.ai_recipes - 2,
    })
    expect(summary.magic_imports.used).toBe(0)
    expect(summary.magic_imports.remaining).toBe(TIER_LIMITS.free.monthlyCalls.magic_imports)
  })

  it('sums spend across every category and reports the budget', () => {
    const summary = buildUsageSummary(
      'plus',
      [
        { category: 'ai_recipes', call_count: 2, cost_usd: 0.12 },
        { category: 'ai_meal_plans', call_count: 1, cost_usd: 0.2 },
      ],
      at
    )
    expect(summary.costUsd).toBeCloseTo(0.32, 6)
    expect(summary.costBudgetUsd).toBe(TIER_LIMITS.plus.monthlyAiCostBudgetUsd)
  })

  it('accepts numeric(12,6) values arriving as strings from PostgREST', () => {
    const summary = buildUsageSummary(
      'free',
      [{ category: 'ai_recipes', call_count: 1, cost_usd: '0.123456' }],
      at
    )
    expect(summary.costUsd).toBeCloseTo(0.123456, 6)
  })

  it('never reports negative remaining after a downgrade', () => {
    // 40 calls made on OpenSlate+, then downgraded to free.
    const summary = buildUsageSummary('free', [{ category: 'ai_recipes', call_count: 40, cost_usd: 2 }], at)
    expect(summary.ai_recipes.remaining).toBe(0)
    expect(summary.ai_recipes.used).toBe(40)
  })

  it('reports the period window', () => {
    const summary = buildUsageSummary('free', [], at)
    expect(summary.periodStart).toBe('2026-03-01')
    expect(summary.periodEnd).toBe('2026-04-01')
  })

  it('reports an empty meter for a household with no usage', () => {
    const summary = buildUsageSummary('free', [], at)
    expect(summary.costUsd).toBe(0)
    for (const c of ['ai_recipes', 'ai_meal_plans', 'magic_imports', 'grocery'] as const) {
      expect(summary[c].used).toBe(0)
    }
  })
})

// ===========================================================================
// Token capture
// ===========================================================================

describe('withAiUsage / recordAiTokenUsage', () => {
  beforeEach(() => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('captures the tokens an inner call reports, and its cost', async () => {
    const { result, usage } = await withAiUsage(async () => {
      recordAiTokenUsage('generateMealPlan', SONNET, {
        input_tokens: 2_000,
        output_tokens: MEAL_PLAN_MAX_TOKENS,
      })
      return 'the plan'
    })

    expect(result).toBe('the plan')
    expect(usage.inputTokens).toBe(2_000)
    expect(usage.outputTokens).toBe(MEAL_PLAN_MAX_TOKENS)
    expect(usage.costUsd).toBeCloseTo(MEAL_PLAN_CEILING_COST, 5)
    expect(usage.model).toBe(SONNET)
    expect(usage.calls).toHaveLength(1)
  })

  it('sums several calls made inside one scope', async () => {
    const { usage } = await withAiUsage(async () => {
      recordAiTokenUsage('a', SONNET, { input_tokens: 100, output_tokens: 200 })
      recordAiTokenUsage('b', SONNET, { input_tokens: 300, output_tokens: 400 })
    })
    expect(usage.calls).toHaveLength(2)
    expect(usage.inputTokens).toBe(400)
    expect(usage.outputTokens).toBe(600)
  })

  it('folds cache tokens into the input count', async () => {
    const { usage } = await withAiUsage(async () => {
      recordAiTokenUsage('a', SONNET, {
        input_tokens: 100,
        output_tokens: 0,
        cache_creation_input_tokens: 50,
        cache_read_input_tokens: 25,
      })
    })
    expect(usage.inputTokens).toBe(175)
  })

  it('does not leak usage between concurrent scopes', async () => {
    // Two server actions running in one Node process must not bill each other.
    const [a, b] = await Promise.all([
      withAiUsage(async () => {
        await new Promise((r) => setTimeout(r, 5))
        recordAiTokenUsage('household-a', SONNET, { input_tokens: 10, output_tokens: 10 })
      }),
      withAiUsage(async () => {
        recordAiTokenUsage('household-b', SONNET, { input_tokens: 999, output_tokens: 999 })
      }),
    ])

    expect(a.usage.calls.map((c) => c.fn)).toEqual(['household-a'])
    expect(b.usage.calls.map((c) => c.fn)).toEqual(['household-b'])
  })

  it('reports usage even when the inner call throws after billing', async () => {
    // A response truncated at max_tokens, or one that fails to parse, has
    // already cost real money.
    const seen: number[] = []

    await expect(
      withAiUsage(
        async () => {
          recordAiTokenUsage('generateMealPlan', SONNET, {
            input_tokens: 2_000,
            output_tokens: MEAL_PLAN_MAX_TOKENS,
          })
          throw new Error('failed to parse AI response as JSON')
        },
        (usage) => {
          seen.push(usage.costUsd)
        }
      )
    ).rejects.toThrow(/failed to parse/)

    expect(seen).toHaveLength(1)
    expect(seen[0]).toBeGreaterThan(0.2)
  })

  it('does not invoke the sink when a failure billed nothing', async () => {
    const onUsage = vi.fn()
    await expect(
      withAiUsage(async () => {
        throw new Error('network unreachable')
      }, onUsage)
    ).rejects.toThrow('network unreachable')
    expect(onUsage).not.toHaveBeenCalled()
  })

  it('is a harmless no-op outside a capture scope', () => {
    expect(() =>
      recordAiTokenUsage('orphan', SONNET, { input_tokens: 1, output_tokens: 1 })
    ).not.toThrow()
  })

  it('ignores a missing usage block', async () => {
    const { usage } = await withAiUsage(async () => {
      recordAiTokenUsage('a', SONNET, undefined)
      recordAiTokenUsage('b', SONNET, null)
    })
    expect(usage.calls).toHaveLength(0)
    expect(usage.costUsd).toBe(0)
  })

  it('reports zeros for an empty call list', () => {
    const totals = totalsOf([])
    expect(totals).toMatchObject({ inputTokens: 0, outputTokens: 0, costUsd: 0, model: null })
  })
})
