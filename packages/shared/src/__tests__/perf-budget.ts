/**
 * Helpers for wall-clock assertions in tests.
 *
 * Timing budgets written on a fast laptop are flaky on shared CI runners, so every
 * timed assertion goes through these two helpers:
 *
 * - `perfBudget(ms)` multiplies a budget by the `PERF_BUDGET_SCALE` environment
 *   variable (default 1). CI sets it to 4. Exponential blow-ups (the thing the
 *   adversarial and ReDoS shape tests exist to catch) are orders of magnitude
 *   over budget, so they still fail at 4x.
 * - `timeMedian(fn, runs)` runs `fn` several times and returns the median duration
 *   in milliseconds, so one scheduling hiccup cannot decide the result.
 */

/** The scale factor from `PERF_BUDGET_SCALE`, or 1 when unset, non-numeric or not positive. */
function budgetScale(): number {
  const raw = process.env.PERF_BUDGET_SCALE
  if (raw === undefined || raw.trim() === '') return 1
  const scale = Number(raw)
  return Number.isFinite(scale) && scale > 0 ? scale : 1
}

/** Scale a millisecond budget by `PERF_BUDGET_SCALE` (default 1). */
export function perfBudget(ms: number): number {
  return ms * budgetScale()
}

/** Median wall-clock time of `fn` over `runs` runs (at least 1), in milliseconds. */
export function timeMedian(fn: () => void, runs = 5): number {
  const n = Math.max(1, Math.floor(runs))
  const samples: number[] = []
  for (let i = 0; i < n; i++) {
    const t = performance.now()
    fn()
    samples.push(performance.now() - t)
  }
  samples.sort((a, b) => a - b)
  const mid = n >> 1
  return n % 2 === 1 ? samples[mid] : (samples[mid - 1] + samples[mid]) / 2
}
