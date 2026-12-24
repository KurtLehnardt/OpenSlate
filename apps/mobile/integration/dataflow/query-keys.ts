/**
 * Every query the app defines, read from its source: the `queryKey` of each query options object under app/,
 * components/, contexts/, hooks/, lib/ and store/. D2 (read-coverage.test.tsx) requires each of them to run, so a new
 * query cannot skip the contract by not being on a screen the test visits.
 *
 * A call that reads (useQuery, prefetchQuery, ...) and whose query cannot be found is reported, never passed over:
 * its query has to be written in the call, or in a function the call names.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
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

export interface Scan {
  definitions: QueryDefinition[]
  /** Calls that read a query the scan did not find, as "file: call". */
  unreadable: string[]
}

export interface SourceText {
  path: string
  text: string
}

const FOLDERS = ['app', 'components', 'contexts', 'hooks', 'lib', 'store']
/** Calls that take a queryKey to act on queries that exist. They define none. */
const FILTER_CALLS = /^(?:invalidateQueries|refetchQueries|cancelQueries|removeQueries|resetQueries)$/
/** Calls that read a query. */
const READ_CALLS = /^(?:use(?:Suspense|Infinite|SuspenseInfinite)?Query|use(?:Suspense)?Queries|(?:pre)?fetch(?:Infinite)?Query|ensure(?:Infinite)?QueryData)$/

const unwrap = (n: ts.Expression): ts.Expression => (ts.isAsExpression(n) || ts.isParenthesizedExpression(n) ? unwrap(n.expression) : n)

const calleeName = (n: ts.CallExpression): string =>
  ts.isPropertyAccessExpression(n.expression) ? n.expression.name.text : ts.isIdentifier(n.expression) ? n.expression.text : ''

/** The value of a property, also when it is written short (`{ queryKey }`). */
function valueOf(o: ts.ObjectLiteralExpression, name: string): ts.Expression | null {
  for (const p of o.properties) {
    if (!p.name || p.name.getText() !== name) continue
    if (ts.isPropertyAssignment(p)) return p.initializer
    if (ts.isShorthandPropertyAssignment(p)) return p.name
  }
  return null
}
const has = (o: ts.ObjectLiteralExpression, name: string) => o.properties.some((p) => p.name?.getText() === name)

/** True when `test` holds for `n` or anything inside it. */
const contains = (n: ts.Node, test: (n: ts.Node) => boolean): boolean => test(n) || !!ts.forEachChild(n, (c) => contains(c, test) || undefined)

export function scanSources(files: readonly SourceText[]): Scan {
  const parsed = files.map(({ path, text }) => ({
    path,
    sf: ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS),
  }))

  // Keys and key parts kept in constants: `const X_KEY = ['x'] as const`, `const X_KEY = 'x'`.
  const constants = new Map<string, ts.Expression>()
  for (const { sf } of parsed) {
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

  // An options object says how to read as well as the key. A filter has the key alone.
  const isOptions = (n: ts.Node): n is ts.ObjectLiteralExpression => ts.isObjectLiteralExpression(n) && has(n, 'queryKey') && has(n, 'queryFn')
  // Inside a call that reads, the key alone is enough: the rest can come through a spread.
  const isKeyed = (n: ts.Node): n is ts.ObjectLiteralExpression => ts.isObjectLiteralExpression(n) && has(n, 'queryKey')

  // Functions that build a query's options: `useQuery(eventsQueryOptions(...))`.
  const builders = new Set<string>()
  for (const { sf } of parsed) {
    contains(sf, (n) => {
      if (ts.isFunctionDeclaration(n) && n.name && n.body && contains(n.body, isOptions)) builders.add(n.name.text)
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer)) && contains(n.initializer.body, isOptions))
        builders.add(n.name.text)
      return false
    })
  }

  const definitions: QueryDefinition[] = []
  const unreadable: string[] = []
  for (const { path, sf } of parsed) {
    const visit = (n: ts.Node, reading: boolean): void => {
      if (ts.isCallExpression(n)) {
        const callee = calleeName(n)
        if (FILTER_CALLS.test(callee)) return
        if (READ_CALLS.test(callee)) {
          const found = n.arguments.some((a) => contains(a, (x) => isKeyed(x) || (ts.isCallExpression(x) && builders.has(calleeName(x)))))
          if (!found) unreadable.push(`${path}: ${n.getText(sf).replace(/\s+/g, ' ').slice(0, 100)}`)
          n.arguments.forEach((a) => visit(a, true))
          return
        }
      }
      if (isOptions(n) || (reading && isKeyed(n))) {
        const key = valueOf(n, 'queryKey')
        definitions.push({ where: `${path}: ${key ? key.getText(sf) : 'queryKey'}`, pattern: key ? patternOf(key) : null })
      }
      // A function given to the call (queryFn, select) is not its options.
      n.forEachChild((c) => visit(c, reading && !ts.isFunctionLike(c)))
    }
    visit(sf, false)
  }
  return { definitions, unreadable }
}

export function scanApp(root: string): Scan {
  const files = FOLDERS.filter((dir) => existsSync(join(root, dir))).flatMap((dir) =>
    readdirSync(join(root, dir), { recursive: true })
      .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) && !/(^|\/)testing\//.test(f))
      .map((f) => join(root, dir, f))
  )
  return scanSources(files.map((path) => ({ path: relative(root, path), text: readFileSync(path, 'utf8') })))
}

export const matches = (pattern: KeyPattern, key: readonly unknown[]): boolean =>
  pattern.length === key.length && pattern.every((p, i) => p === null || p === key[i])
