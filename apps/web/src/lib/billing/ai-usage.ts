/**
 * Carries the token counts an Anthropic call actually billed from lib/ai.ts,
 * where they are known, out to the metering layer, where they are needed.
 *
 * WHY THIS SHAPE. lib/ai.ts's exported functions return recipes and meal plans,
 * not API envelopes, and changing seven signatures to return `{ result, usage }`
 * would have rippled through every call site — and collided head-on with
 * PR #23, which rewrites that file. An AsyncLocalStorage side channel needs one
 * added line per call site instead, and no signature changes at all.
 *
 * `AsyncLocalStorage` is the right primitive rather than a module-level
 * variable: server actions run concurrently in one Node process, and a shared
 * mutable accumulator would attribute one household's tokens to another's bill.
 * The store is keyed to the async context of a single `withAiUsage` call.
 *
 * If no capture scope is active, `recordAiTokenUsage` is a no-op beyond
 * logging. That keeps lib/ai.ts callable from scripts and tests that do not
 * care about metering.
 */

import { AsyncLocalStorage } from 'node:async_hooks'

import { costUsd } from './model-pricing'

export interface AiCallUsage {
  readonly fn: string
  readonly model: string
  readonly inputTokens: number
  readonly outputTokens: number
  readonly costUsd: number
}

export interface AiUsageTotals {
  readonly calls: readonly AiCallUsage[]
  readonly inputTokens: number
  readonly outputTokens: number
  readonly costUsd: number
  /** Model of the last call, for the usage_events row. */
  readonly model: string | null
}

interface Collector {
  calls: AiCallUsage[]
}

const storage = new AsyncLocalStorage<Collector>()

/** Shape of the Anthropic SDK's `usage` block, without importing the SDK. */
export interface RawUsage {
  input_tokens?: number | null
  output_tokens?: number | null
  cache_creation_input_tokens?: number | null
  cache_read_input_tokens?: number | null
}

/**
 * Called from lib/ai.ts immediately after every `messages.create`.
 *
 * Cache-write and cache-read tokens are folded into the input count. They bill
 * at different multipliers (1.25x and 0.1x of the input rate), so this is an
 * approximation — but lib/ai.ts sends no `cache_control` today, so both are
 * always zero and folding them in is strictly better than dropping them if
 * caching is ever switched on.
 */
export function recordAiTokenUsage(
  fn: string,
  model: string,
  usage: RawUsage | null | undefined
): void {
  if (!usage) return

  const inputTokens =
    (usage.input_tokens ?? 0) +
    (usage.cache_creation_input_tokens ?? 0) +
    (usage.cache_read_input_tokens ?? 0)
  const outputTokens = usage.output_tokens ?? 0

  const call: AiCallUsage = {
    fn,
    model,
    inputTokens,
    outputTokens,
    costUsd: costUsd(model, { inputTokens, outputTokens }),
  }

  // Structured log, so spend is observable even on paths that are not metered
  // (scripts, cron) and so the DB numbers can be reconciled against logs.
  console.info(`[ai-usage] ${JSON.stringify(call)}`)

  storage.getStore()?.calls.push(call)
}

/**
 * Run `fn` with a capture scope active and return both its result and whatever
 * token usage happened inside it.
 *
 * Usage is returned even when `fn` throws — the failure is re-thrown after the
 * totals have been handed back through `onUsage`, because a call that billed
 * tokens and then failed to parse has still cost real money and must still be
 * recorded.
 */
export async function withAiUsage<T>(
  fn: () => Promise<T>,
  onUsage?: (totals: AiUsageTotals) => void | Promise<void>
): Promise<{ result: T; usage: AiUsageTotals }> {
  const collector: Collector = { calls: [] }

  try {
    const result = await storage.run(collector, fn)
    const usage = totalsOf(collector.calls)
    if (onUsage) await onUsage(usage)
    return { result, usage }
  } catch (err) {
    const usage = totalsOf(collector.calls)
    if (usage.calls.length > 0 && onUsage) await onUsage(usage)
    throw err
  }
}

export function totalsOf(calls: readonly AiCallUsage[]): AiUsageTotals {
  return {
    calls,
    inputTokens: calls.reduce((n, c) => n + c.inputTokens, 0),
    outputTokens: calls.reduce((n, c) => n + c.outputTokens, 0),
    costUsd: Math.round(calls.reduce((n, c) => n + c.costUsd, 0) * 1e6) / 1e6,
    model: calls.length > 0 ? calls[calls.length - 1].model : null,
  }
}
