/**
 * Every query the app defines, read from its source: the `queryKey` of each query options object under app/,
 * components/, hooks/ and lib/. D2 (read-coverage.test.tsx) requires each of them to run, so a new query cannot
 * skip the contract by not being on a screen the test visits.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript'

/** A key's shape: a string is itself, null is a value known only when the query runs. */
export type KeyPattern = (string | null)[]

export interface QueryDefinition {
  /** File and key as written, for messages. */
  where: string
  /** Null when the key cannot be read from the source. */
  pattern: KeyPattern | null
}

/** Calls that take a queryKey to act on queries that exist. They define none. */
const FILTER_CALLS = /^(?:invalidateQueries|refetchQueries|cancelQueries|removeQueries|resetQueries)$/

function sources(root: string): string[] {
  return ['app', 'components', 'hooks', 'lib'].flatMap((dir) =>
    readdirSync(join(root, dir), { recursive: true })
      .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) && !/(^|\/)testing\//.test(f))
      .map((f) => join(root, dir, f))
  )
}

const unwrap = (n: ts.Expression): ts.Expression => (ts.isAsExpression(n) || ts.isParenthesizedExpression(n) ? unwrap(n.expression) : n)

export function queryDefinitions(root: string): QueryDefinition[] {
  const files = sources(root).map((path) => ({
    path: relative(root, path),
    sf: ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true, path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS),
  }))

  // Keys and key parts kept in constants: `const X_KEY = ['x'] as const`, `const X_KEY = 'x'`.
  const constants = new Map<string, ts.Expression>()
  for (const { sf } of files) {
    for (const st of sf.statements) {
      if (!ts.isVariableStatement(st)) continue
      for (const d of st.declarationList.declarations) {
        if (ts.isIdentifier(d.name) && /_KEY$/.test(d.name.text) && d.initializer) constants.set(d.name.text, unwrap(d.initializer))
      }
    }
  }
  const resolve = (n: ts.Expression): ts.Expression => {
    const e = unwrap(n)
    return ts.isIdentifier(e) ? (constants.get(e.text) ?? e) : e
  }
  const patternOf = (n: ts.Expression): KeyPattern | null => {
    const key = resolve(n)
    if (!ts.isArrayLiteralExpression(key) || key.elements.some(ts.isSpreadElement)) return null
    return key.elements.map((el) => {
      const part = resolve(el)
      return ts.isStringLiteralLike(part) ? part.text : null
    })
  }

  const out: QueryDefinition[] = []
  for (const { path, sf } of files) {
    const visit = (n: ts.Node): void => {
      if (ts.isCallExpression(n)) {
        const callee = ts.isPropertyAccessExpression(n.expression) ? n.expression.name.text : n.expression.getText(sf)
        if (FILTER_CALLS.test(callee)) return
      }
      if (ts.isObjectLiteralExpression(n)) {
        for (const p of n.properties) {
          // An options object: it says how to read as well as the key (a filter has the key alone).
          const isOptions = n.properties.some((x) => x.name?.getText(sf) === 'queryFn')
          if (isOptions && ts.isPropertyAssignment(p) && p.name.getText(sf) === 'queryKey') {
            out.push({ where: `${path}: ${p.initializer.getText(sf)}`, pattern: patternOf(p.initializer) })
          }
        }
      }
      n.forEachChild(visit)
    }
    visit(sf)
  }
  return out
}

export const matches = (pattern: KeyPattern, key: readonly unknown[]): boolean =>
  pattern.length === key.length && pattern.every((p, i) => p === null || p === key[i])
