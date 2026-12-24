/**
 * The one place a test gets a wall-clock budget from.
 *
 * A bound written on a fast laptop flakes on a shared CI runner, so every timed assertion goes through here:
 *
 * - `perfBudget(ms)` multiplies a budget by the scale: `PERF_BUDGET_SCALE` when it is set, else 4 on CI (the `CI`
 *   variable is set) and 1 on a laptop. An exponential blow-up, which is what the adversarial-shape tests exist to
 *   catch, is orders of magnitude over budget, so it still fails at 4x.
 * - `timeBest(fn, runs)` runs `fn` several times and keeps the fastest run, so one scheduling hiccup or a GC pause
 *   cannot decide a test. Use it when the work can be repeated; use `timed(fn)` for a first-call measurement.
 * - `timeMedian(fn, runs)` is the median of several runs.
 *
 * `lib/test-timing-guard.test.ts` fails a test file that compares a measured time against a raw number.
 * The shared package has its own copy of this logic in `packages/shared/src/__tests__/perf-budget.ts`.
 */

/** The CI default: shared runners are about 4x slower and noisier than a laptop. */
export const CI_PERF_BUDGET_SCALE = 4

/** The scale: `PERF_BUDGET_SCALE` if it is a positive number, else 4 on CI, else 1. */
export function budgetScale(env: Record<string, string | undefined> = process.env): number {
  const raw = env.PERF_BUDGET_SCALE
  if (raw !== undefined && raw.trim() !== '') {
    const scale = Number(raw)
    if (Number.isFinite(scale) && scale > 0) return scale
  }
  const ci = env.CI
  return ci !== undefined && ci !== '' && ci !== 'false' && ci !== '0' ? CI_PERF_BUDGET_SCALE : 1
}

/** A millisecond budget scaled for the machine running the tests. */
export function perfBudget(ms: number): number {
  return ms * budgetScale()
}

/** One run of `fn`: its result and how long it took, in milliseconds. */
export function timed<T>(fn: () => T): { result: T; ms: number } {
  const t = performance.now()
  const result = fn()
  return { result, ms: performance.now() - t }
}

/** The fastest of `runs` runs (at least 1), with the result of that run. */
export function timeBest<T>(fn: () => T, runs = 3): { result: T; ms: number } {
  let best = timed(fn)
  for (let i = 1; i < Math.max(1, Math.floor(runs)); i++) {
    const next = timed(fn)
    if (next.ms < best.ms) best = next
  }
  return best
}

/** The median duration of `runs` runs of `fn` (at least 1), in milliseconds. */
export function timeMedian(fn: () => void, runs = 5): number {
  const n = Math.max(1, Math.floor(runs))
  const samples: number[] = []
  for (let i = 0; i < n; i++) samples.push(timed(fn).ms)
  samples.sort((a, b) => a - b)
  const mid = n >> 1
  return n % 2 === 1 ? samples[mid] : (samples[mid - 1] + samples[mid]) / 2
}
