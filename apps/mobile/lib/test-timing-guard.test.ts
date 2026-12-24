/**
 * Every wall-clock bound in a test goes through `perfBudget` (apps/mobile/lib/testing/perf-budget.ts, or the shared
 * package's copy in packages/shared/src/__tests__/perf-budget.ts), so a slow CI runner scales it. A raw bound such as
 * `expect(Date.now() - started).toBeLessThan(500)` flaked on main (#328, the ICS parse 100 ms bound), and this test
 * fails on the next one.
 *
 * A line is a wall-clock bound when it expects a measured time (a `performance.now()` or `Date.now()` difference, or
 * a value named `ms`, `x.ms`, `elapsed…` or `took`) to be less than something. A configured length such as
 * `plan.durationMs` is not a measurement. Its limit must
 * contain `perfBudget(` or be a `BUDGET_MS` that the file itself builds from `perfBudget(`. A line that only looks
 * like one (a computed span, a fake clock) says so with `// timing-guard: ok <why>` on the same line.
 *
 * Ratios (`a / b`) compare two timings from one run, so they are not scaled; a ratio test still has to be noise-proof
 * (best of several, alternating, a loose bound).
 */
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const HERE = dirname(fileURLToPath(import.meta.url))
const MOBILE = join(HERE, '..')
const REPO = join(MOBILE, '..', '..')

const BOUND = /expect\((.*)\)\.toBeLessThan(?:OrEqual)?\((.*)\)\s*(?:\/\/.*)?$/
const MEASURED = /performance\.now\(\)|Date\.now\(\)|(?:^|[^\w.])ms\b|\.ms\b|elapsed|\btook\b/
const OK = /timing-guard: ok/

/** The lines of `source` that compare a measured time with a limit that `perfBudget` did not scale. */
export function rawTimingBounds(source: string): Array<{ line: number; text: string }> {
  const scaledConstant = /\bconst\s+BUDGET_MS\s*=\s*perfBudget\(/.test(source)
  const found: Array<{ line: number; text: string }> = []
  source.split('\n').forEach((text, i) => {
    if (OK.test(text)) return
    const m = BOUND.exec(text)
    if (!m) return
    const [, subject, limit] = m
    if (!MEASURED.test(subject)) return
    if (/\bperfBudget\(/.test(limit)) return
    if (/\bBUDGET_MS\b/.test(limit) && scaledConstant) return
    found.push({ line: i + 1, text: text.trim() })
  })
  return found
}

function testFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true })
    .map((p) => String(p))
    .filter((p) => /\.test\.tsx?$/.test(p) && !p.split('/').includes('node_modules'))
    .map((p) => join(dir, p))
}

describe('rawTimingBounds (the detector)', () => {
  it('flags a raw bound on a measured time', () => {
    expect(rawTimingBounds('expect(Date.now() - started).toBeLessThan(500)')).toHaveLength(1)
    expect(rawTimingBounds('    expect(ms).toBeLessThan(300)')).toHaveLength(1)
    expect(rawTimingBounds('expect(first.ms).toBeLessThanOrEqual(250)')).toHaveLength(1)
    expect(rawTimingBounds("expect(r.ms, r.name).toBeLessThan(1500)")).toHaveLength(1)
    expect(rawTimingBounds('expect(performance.now() - t).toBeLessThan(200)')).toHaveLength(1)
    expect(rawTimingBounds('expect(elapsedMs).toBeLessThan(10)')).toHaveLength(1)
  })

  it('accepts a scaled bound, a scaled constant, an opt-out and things that are not timings', () => {
    expect(rawTimingBounds('expect(ms).toBeLessThan(perfBudget(300))')).toEqual([])
    expect(rawTimingBounds('expect(b.ms).toBeLessThan(Math.max(perfBudget(30), a.ms * 20))')).toEqual([])
    expect(rawTimingBounds('const BUDGET_MS = perfBudget(200)\nexpect(ms).toBeLessThan(BUDGET_MS)')).toEqual([])
    expect(rawTimingBounds('const BUDGET_MS = 200\nexpect(ms).toBeLessThan(BUDGET_MS)')).toHaveLength(1)
    expect(rawTimingBounds('expect(ms).toBeLessThanOrEqual(DAY) // timing-guard: ok a computed span')).toEqual([])
    expect(rawTimingBounds('expect(clock).toBeLessThan(50)')).toEqual([])
    expect(rawTimingBounds('expect(events.length).toBeLessThan(40 * 7)')).toEqual([])
    expect(rawTimingBounds('expect(CROSSFADE_MS).toBeLessThan(1000)')).toEqual([])
    expect(rawTimingBounds('expect(plan.durationMs).toBeLessThan(2500)')).toEqual([])
    expect(rawTimingBounds('expect(t8 / t1).toBeLessThan(40)')).toEqual([])
  })
})

describe('no test file compares a measured time with a raw number', () => {
  const roots = ['lib', 'hooks', 'components', 'theme', 'modules'].map((d) => join(MOBILE, d)).concat([join(REPO, 'packages', 'shared', 'src'), join(REPO, 'apps', 'web', 'src')])
  const files = roots.flatMap(testFiles).filter((f) => f !== fileURLToPath(import.meta.url))

  it('finds the test files it is meant to read', () => {
    expect(files.length).toBeGreaterThan(300)
  })

  it('has no raw wall-clock bound', () => {
    const raw = files.flatMap((f) => rawTimingBounds(readFileSync(f, 'utf8')).map((b) => `${relative(REPO, f)}:${b.line}  ${b.text}`))
    expect(raw, 'Wrap the limit in perfBudget(…) from lib/testing/perf-budget (or the shared helper), or add "// timing-guard: ok <why>".').toEqual([])
  })
})
