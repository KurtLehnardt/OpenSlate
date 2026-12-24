# Shared package tests

## Timing budgets: `PERF_BUDGET_SCALE`

Some tests assert wall-clock time (the meal planner budget, the recipe-import and ingredient-parser ReDoS and adversarial-shape tests, the Hermes timing tests). Budgets are written for a fast laptop, and shared CI runners are slower and noisier.

- Every timed assertion goes through `perf-budget.ts`: `perfBudget(ms)` multiplies a budget by the `PERF_BUDGET_SCALE` environment variable, `timeMedian(fn, runs)` returns the median of several runs so one slow run cannot decide the result, and `timeFastest(fn, runs)` returns the fastest run (the right statistic for a "never slower than" bound).
- `PERF_BUDGET_SCALE` defaults to 4 when the `CI` variable is set and to 1 otherwise. The `Unit tests` job in `.github/workflows/ci.yml` sets it to 4.
- Run locally with a looser budget when the machine is busy: `PERF_BUDGET_SCALE=4 pnpm --filter @skylite/shared exec vitest run`.
- The scale is a multiplier, not a switch. An exponential blow-up is orders of magnitude over budget, so the adversarial tests still fail at 4x. Do not raise the scale past what a slow runner needs, and do not loosen a budget in a test instead of scaling it.
- New timing tests must use `perfBudget` with `timeMedian` or `timeFastest` instead of a bare `performance.now()` comparison. `apps/mobile` and `apps/web` have wall-clock budget tests too: mobile has its own copy of the helper in `apps/mobile/lib/testing/perf-budget.ts` (same `PERF_BUDGET_SCALE` rule), web imports this one, and `apps/mobile/lib/test-timing-guard.test.ts` fails on a raw wall-clock bound in any of the three packages.
