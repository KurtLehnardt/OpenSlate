/**
 * What an Anthropic call actually costs.
 *
 * The monetization PRD budgets "~$0.01-$0.05 per AI call". That is wrong by
 * roughly an order of magnitude for the calls this app makes, and every tier
 * limit in the PRD is derived from it, so the number matters:
 *
 *   generateMealPlan runs at max_tokens: 14336. Against Sonnet's $15/MTok
 *   output price that single call can bill $0.215 of output plus input, i.e.
 *   about $0.22 — four to twenty times the PRD's assumption.
 *
 * So cost is metered on tokens consumed, never on calls made. `max_tokens` is
 * only a ceiling; a typical meal plan comes back well under it, and charging a
 * household as though every call hit the ceiling would be as wrong in the other
 * direction. This module turns a real `usage` block from the API into dollars.
 *
 * No network, no environment, no I/O — it is a pure lookup so it can be unit
 * tested and so the same arithmetic runs in the meter and in any future
 * reconciliation job.
 */

/** Dollars per million tokens, by model id. */
interface ModelPrice {
  readonly inputPerMTok: number
  readonly outputPerMTok: number
}

/**
 * Prices are per million tokens, in USD.
 *
 * Keep this table in sync with the models lib/ai.ts and lib/grocery.ts actually
 * request. An unknown model does not throw — see `costUsd` — because a meter
 * that crashes the feature it meters is worse than a meter that is briefly
 * approximate. It does log loudly.
 */
export const MODEL_PRICES: Readonly<Record<string, ModelPrice>> = {
  'claude-sonnet-4-20250514': { inputPerMTok: 3, outputPerMTok: 15 },
  'claude-sonnet-4-5': { inputPerMTok: 3, outputPerMTok: 15 },
  'claude-sonnet-5': { inputPerMTok: 3, outputPerMTok: 15 },
  'claude-opus-4-1': { inputPerMTok: 15, outputPerMTok: 75 },
  'claude-haiku-4-5': { inputPerMTok: 1, outputPerMTok: 5 },
}

/**
 * Used when a model id is not in the table. Deliberately the Sonnet price
 * rather than zero: under-metering an unknown model is how a cost control
 * silently stops controlling costs.
 */
export const FALLBACK_PRICE: ModelPrice = { inputPerMTok: 3, outputPerMTok: 15 }

/**
 * Marks a model served by hardware the operator runs themselves — Ollama,
 * llama.cpp, LM Studio, vLLM — reached via `AI_PROVIDER=openai-compatible`.
 * Applied by lib/ai-provider.ts, which records `local/<model>` rather than the
 * bare model id.
 *
 * The prefix exists because local model ids are unbounded: `gemma4:e4b`,
 * `qwen3.5:14b-q8_0`, a path to a GGUF file. They cannot be enumerated in
 * MODEL_PRICES, so without a marker every one of them would miss the table and
 * fall through to FALLBACK_PRICE — charging a household the Sonnet rate for
 * tokens produced on its own GPU, and eventually refusing service when that
 * imaginary spend exhausted a cost budget.
 */
export const LOCAL_MODEL_PREFIX = 'local/'

/** Whether `model` names a locally-hosted model, and therefore costs nothing. */
export function isLocallyHostedModel(model: string | null | undefined): boolean {
  return typeof model === 'string' && model.startsWith(LOCAL_MODEL_PREFIX)
}

export interface TokenUsage {
  readonly inputTokens: number
  readonly outputTokens: number
}

/**
 * USD cost of one call.
 *
 * Rounded to 6 decimal places, matching `usage_events.cost_usd numeric(12,6)`.
 * Rounding here rather than at the database boundary means the value the gate
 * compares against is the value that was stored.
 */
export function costUsd(model: string | null | undefined, usage: TokenUsage): number {
  // Locally-hosted inference has no per-token price. The household already paid
  // for the compute; metering it at any positive rate would consume a cost
  // budget twice over. Checked BEFORE the table lookup so it never warns —
  // `local/...` missing from MODEL_PRICES is the design, not a gap.
  //
  // Note what this does NOT do: `reserveUsage` still increments `call_count`
  // before the call, so per-call quotas apply to local inference exactly as
  // they do to Anthropic. Only the dollar budget is exempt.
  if (isLocallyHostedModel(model)) return 0

  const price = (model && MODEL_PRICES[model]) || FALLBACK_PRICE
  if (model && !MODEL_PRICES[model]) {
    console.warn(
      `[billing] no price for model "${model}"; metering at the Sonnet rate. ` +
        `Add it to MODEL_PRICES.`
    )
  }

  const input = Math.max(0, usage.inputTokens)
  const output = Math.max(0, usage.outputTokens)

  const raw = (input * price.inputPerMTok + output * price.outputPerMTok) / 1_000_000
  return Math.round(raw * 1e6) / 1e6
}

/**
 * Worst-case cost of a call that runs to its `max_tokens` ceiling, given a
 * rough input size. Used by the docs and tests to state the exposure of a
 * limit; not used at runtime, because runtime meters what was really billed.
 */
export function worstCaseCostUsd(
  model: string,
  maxOutputTokens: number,
  estimatedInputTokens = 0
): number {
  return costUsd(model, {
    inputTokens: estimatedInputTokens,
    outputTokens: maxOutputTokens,
  })
}
