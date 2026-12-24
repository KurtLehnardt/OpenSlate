/**
 * Every wall-clock bound in a test goes through `perfBudget` (apps/mobile/lib/testing/perf-budget.ts, or the shared
 * package's copy in packages/shared/src/__tests__/perf-budget.ts), so a slow CI runner scales it. A raw bound such as
 * `expect(Date.now() - started).toBeLessThan(500)` flaked on main (#328, the ICS parse 100 ms bound), and this test
 * fails on the next one.
 *
 * It reads each test file with the TypeScript parser (so a bound split over lines, with a trailing semicolon or in
 * any call chain is still seen) and looks at two shapes:
 *
 * - `expect(subject).toBeLessThan(limit)` and `.toBeLessThanOrEqual(limit)` (also after `.not` or `.resolves`);
 * - `expect(subject < limit).toBe(true)` (and `<=`).
 *
 * The subject is a measured time when it mentions `performance.now()` or `Date.now()`, a name such as `ms`, `x.ms`,
 * `dt`, `elapsed`, `took`, `duration`, a call to one of the timing helpers, or a variable the file declares from one
 * of those (`const t = timeMedian(…)`, `const { ms } = timeBest(…)`, `const [, boardMs] = time(…)`). A ratio
 * (`a / b`) compares two timings of one run, so it is not scaled; such a test has to be noise-proof some other way.
 *
 * The limit must be scaled: it contains `perfBudget(`, or it is a name the file declares from `perfBudget(`. A bare
 * number is not, and neither is `Math.max(30, perfBudget(…))`, whose raw floor defeats the scale. A line that only
 * looks like a bound says so with `// timing-guard: ok <why>` on a line of the statement.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const HERE = dirname(fileURLToPath(import.meta.url))
const MOBILE = join(HERE, '..')
const REPO = join(MOBILE, '..', '..')

/** Calls that return a duration, or an object or tuple holding one. */
const TIMING_CALL = /performance\.now\(\)|Date\.now\(\)|\b(?:timeMedian|timeBest|timeFastest|timed|timedOnce|best|bestPair|time)\s*\(/
/** A subject that is a measurement by its spelling alone. */
const MEASURED_TEXT = new RegExp(`${TIMING_CALL.source}|(?:^|[^\\w.])(?:ms|dt|duration|elapsed\\w*|took)\\b|\\.(?:ms|dt|duration|elapsed\\w*|took)\\b`)
/** Names a destructuring may pick a duration out of. */
const DURATION_NAME = /^(?:ms|dt|duration|elapsed\w*|took)$|[a-z]Ms$/
const OK = /timing-guard: ok/

function names(pattern: ts.BindingName, onlyDurations: boolean, out: Set<string>): void {
  if (ts.isIdentifier(pattern)) {
    if (!onlyDurations || DURATION_NAME.test(pattern.text)) out.add(pattern.text)
    return
  }
  for (const el of pattern.elements) if (ts.isBindingElement(el)) names(el.name, true, out)
}

function identifiers(node: ts.Node, out: Set<string> = new Set()): Set<string> {
  if (ts.isIdentifier(node)) out.add(node.text)
  node.forEachChild((c) => identifiers(c, out))
  return out
}

/** The lines of `source` that compare a measured time with a limit that `perfBudget` did not scale. */
export function rawTimingBounds(source: string, fileName = 'x.test.ts'): Array<{ line: number; text: string }> {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, fileName.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const lines = source.split('\n')
  const measured = new Set<string>()
  const scaled = new Set<string>()
  const visitDeclarations = (n: ts.Node): void => {
    if (ts.isVariableDeclaration(n) && n.initializer) {
      const text = n.initializer.getText(sf)
      if (TIMING_CALL.test(text)) names(n.name, !ts.isIdentifier(n.name), measured)
      if (/\bperfBudget\(/.test(text)) names(n.name, false, scaled)
    }
    n.forEachChild(visitDeclarations)
  }
  visitDeclarations(sf)

  const isMeasured = (e: ts.Expression): boolean => {
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.SlashToken) return false
    if (MEASURED_TEXT.test(e.getText(sf))) return true
    for (const id of identifiers(e)) if (measured.has(id)) return true
    return false
  }

  const isScaled = (e: ts.Expression): boolean => {
    if (!/\bperfBudget\(/.test(e.getText(sf)) && ![...identifiers(e)].some((id) => scaled.has(id))) return false
    // Math.max(30, perfBudget(30)) keeps a raw floor that the scale cannot raise.
    let rawFloor = false
    const walk = (n: ts.Node): void => {
      if (ts.isCallExpression(n) && n.expression.getText(sf) === 'Math.max' && n.arguments.some((a) => ts.isNumericLiteral(a))) rawFloor = true
      n.forEachChild(walk)
    }
    walk(e)
    return !rawFloor
  }

  /** The arguments of the `expect(…)` at the bottom of a matcher chain such as `expect(x).not.toBeLessThan(…)`. */
  const expectArgs = (callee: ts.Expression): readonly ts.Expression[] | null => {
    let e: ts.Expression = callee
    while (ts.isPropertyAccessExpression(e)) e = e.expression
    return ts.isCallExpression(e) && ts.isIdentifier(e.expression) && e.expression.text === 'expect' ? e.arguments : null
  }

  const found: Array<{ line: number; text: string }> = []
  const flag = (node: ts.Node): void => {
    const first = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line
    const last = sf.getLineAndCharacterOfPosition(node.getEnd()).line
    if (lines.slice(first, last + 1).some((l) => OK.test(l))) return
    found.push({ line: first + 1, text: lines[first].trim() })
  }
  const visit = (n: ts.Node): void => {
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
      const matcher = n.expression.name.text
      const args = expectArgs(n.expression.expression)
      if (args && args.length > 0) {
        const subject = args[0]
        if ((matcher === 'toBeLessThan' || matcher === 'toBeLessThanOrEqual') && n.arguments.length === 1) {
          if (isMeasured(subject) && !isScaled(n.arguments[0])) flag(n)
        } else if (matcher === 'toBe' && n.arguments[0]?.kind === ts.SyntaxKind.TrueKeyword) {
          let s: ts.Expression = subject
          while (ts.isParenthesizedExpression(s)) s = s.expression
          if (ts.isBinaryExpression(s) && (s.operatorToken.kind === ts.SyntaxKind.LessThanToken || s.operatorToken.kind === ts.SyntaxKind.LessThanEqualsToken)) {
            if (isMeasured(s.left) && !isScaled(s.right)) flag(n)
          }
        }
      }
    }
    n.forEachChild(visit)
  }
  visit(sf)
  return found
}

function testFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true })
    .map((p) => String(p))
    .filter((p) => /\.test\.tsx?$/.test(p) && !p.split('/').includes('node_modules'))
    .map((p) => join(dir, p))
}

const raw = (source: string) => rawTimingBounds(source).length

describe('rawTimingBounds (the detector)', () => {
  it('flags a raw bound on a measured time', () => {
    expect(raw('expect(Date.now() - started).toBeLessThan(500)')).toBe(1)
    expect(raw('expect(Date.now() - started).toBeLessThan(500);')).toBe(1)
    expect(raw('    expect(ms).toBeLessThan(300)')).toBe(1)
    expect(raw('expect(first.ms).toBeLessThanOrEqual(250)')).toBe(1)
    expect(raw('expect(r.ms, r.name).toBeLessThan(1500)')).toBe(1)
    expect(raw('expect(performance.now() - t).toBeLessThan(200)')).toBe(1)
    expect(raw('expect(dt).toBeLessThan(10)')).toBe(1)
    expect(raw('expect(duration).toBeLessThan(10)')).toBe(1)
    expect(raw('expect(elapsed).toBeLessThan(10)')).toBe(1)
    expect(raw('expect(timeMedian(() => f())).toBeLessThan(10)')).toBe(1)
    expect(raw('expect(timeBest(() => f()).ms).toBeLessThan(10)')).toBe(1)
    expect(raw('expect(best(() => f())).toBeLessThan(10)')).toBe(1)
    expect(raw('expect(ms).not.toBeLessThan(1)')).toBe(1)
  })

  it('flags a bound split over lines, in a chain, or written as a boolean', () => {
    expect(raw("expect(\n  Date.now() - started,\n  'slow',\n).toBeLessThan(\n  500,\n)")).toBe(1)
    expect(raw('expect(ms < 100).toBe(true)')).toBe(1)
    expect(raw('expect(performance.now() - t <= 100).toBe(true);')).toBe(1)
    expect(raw('expect(ms < perfBudget(100)).toBe(true)')).toBe(0)
  })

  it('follows a variable that was declared from a timing', () => {
    expect(raw('const t = timeMedian(() => f())\nexpect(t).toBeLessThan(5)')).toBe(1)
    expect(raw('const { ms } = timeBest(() => f())\nexpect(ms).toBeLessThan(5)')).toBe(1)
    expect(raw('const [, boardMs] = time(() => f())\nexpect(boardMs).toBeLessThan(5)')).toBe(1)
    expect(raw('const run = best(f)\nexpect(run).toBeLessThan(perfBudget(5))')).toBe(0)
    // Only the duration is a timing: the result next to it is not.
    expect(raw('const { result, ms } = timeBest(() => f())\nexpect(result.length).toBeLessThan(5)')).toBe(0)
  })

  it('flags a raw floor next to a scaled budget, and a limit that is a bare name', () => {
    expect(raw('expect(ms).toBeLessThan(Math.max(30, perfBudget(30)))')).toBe(1)
    expect(raw('const BUDGET_MS = 200\nexpect(ms).toBeLessThan(BUDGET_MS)')).toBe(1)
  })

  it('accepts a scaled bound, a scaled constant, an opt-out and things that are not timings', () => {
    expect(raw('expect(ms).toBeLessThan(perfBudget(300))')).toBe(0)
    expect(raw('expect(b.ms).toBeLessThan(Math.max(perfBudget(30), a.ms * 20))')).toBe(0)
    expect(raw('const BUDGET_MS = perfBudget(200)\nexpect(ms).toBeLessThan(BUDGET_MS)')).toBe(0)
    expect(raw('expect(ms).toBeLessThanOrEqual(DAY) // timing-guard: ok a computed span')).toBe(0)
    expect(raw('expect(ms).toBeLessThanOrEqual(\n  DAY, // timing-guard: ok a computed span\n)')).toBe(0)
    expect(raw('expect(clock).toBeLessThan(50)')).toBe(0)
    expect(raw('expect(events.length).toBeLessThan(40 * 7)')).toBe(0)
    expect(raw('expect(CROSSFADE_MS).toBeLessThan(1000)')).toBe(0)
    expect(raw('expect(plan.durationMs).toBeLessThan(2500)')).toBe(0)
    expect(raw('expect(t8 / t1).toBeLessThan(40)')).toBe(0)
  })
})

describe('no test file compares a measured time with a raw number', () => {
  const roots = ['lib', 'hooks', 'components', 'theme', 'modules']
    .map((d) => join(MOBILE, d))
    .concat([join(REPO, 'packages', 'shared', 'src'), join(REPO, 'apps', 'web', 'src')])
  const files = roots.flatMap(testFiles).filter((f) => f !== fileURLToPath(import.meta.url))

  it('finds the test files it is meant to read', () => {
    expect(files.length).toBeGreaterThan(300)
  })

  it('has no raw wall-clock bound', () => {
    const bad = files.flatMap((f) => rawTimingBounds(readFileSync(f, 'utf8'), f).map((b) => `${relative(REPO, f)}:${b.line}  ${b.text}`))
    expect(bad, 'Wrap the limit in perfBudget(…) from lib/testing/perf-budget (or the shared helper), or add "// timing-guard: ok <why>".').toEqual([])
  })
})
