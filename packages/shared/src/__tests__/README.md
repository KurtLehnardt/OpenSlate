# Shared package tests

## Timing budgets: `PERF_BUDGET_SCALE`

Some tests assert wall-clock time (the meal planner budget, the recipe-import and ingredient-parser ReDoS and adversarial-shape tests, the Hermes timing tests). Budgets are written for a fast laptop, and shared CI runners are slower and noisier.

- Every timed assertion goes through `perf-budget.ts`: `perfBudget(ms)` multiplies a budget by the `PERF_BUDGET_SCALE` environment variable, and `timeMedian(fn, runs)` returns the median of several runs so one slow run cannot decide the result.
- `PERF_BUDGET_SCALE` defaults to 4 when the `CI` variable is set and to 1 otherwise. The `Unit tests` job in `.github/workflows/ci.yml` sets it to 4.
- Run locally with a looser budget when the machine is busy: `PERF_BUDGET_SCALE=4 pnpm --filter @skylite/shared exec vitest run`.
- The scale is a multiplier, not a switch. An exponential blow-up is orders of magnitude over budget, so the adversarial tests still fail at 4x. Do not raise the scale past what a slow runner needs, and do not loosen a budget in a test instead of scaling it.
- New timing tests must use `perfBudget` and `timeMedian` instead of a bare `performance.now()` comparison. `apps/mobile` has no wall-clock budget tests today (its PIN KDF benchmark is opt-in and compares ratios), so it has no copy of the helper.
