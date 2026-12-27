import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { perfBudget } from './testing/perf-budget'

/**
 * The app runs on iPhone and iPad, so user-facing text must not name one of them as "the" device.
 * This scans string literals, template text and JSX text (never comments) for the word iPad.
 */
const ROOT = join(__dirname, '..')
const DIRS = ['app', 'components', 'lib', 'hooks', 'contexts', 'modules']
const FILES = ['app.config.ts']
const WORD = /\biPad(OS)?\b/
// Text that names both devices (the iOS-only notices shown on Android and web) is accurate; it is removed before the check.
const BOTH = /\biPad (and|or) iPhone\b/g
// The only literals that really are a device or OS name, matched exactly.
const ALLOWED: Record<string, readonly string[]> = {
  'app/settings/report-issue.tsx': ['iPad'], // bug-report label, shown only when Platform.isPad
  'lib/report-issue.ts': ['iOS/iPadOS'], // diagnostics OS label
  'lib/picture-elsewhere.ts': ['iPad'], // the photo delete question names the device it is shown on (Platform.isPad)
  'lib/wall-display/guide.ts': ['iPad', 'iPadOS'], // the Guided Access steps name the device they are shown on (Platform.isPad)
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true })
    .map((rel) => join(dir, rel))
    .filter((path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path) && !path.endsWith('.d.ts'))
    .filter((path) => !/(^|\/)(node_modules|__tests__)\//.test(path) && !statSync(path).isDirectory())
}

function offenders(file: string): string[] {
  const text = readFileSync(file, 'utf8')
  const kind = file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind)
  const found: string[] = []
  const visit = (node: ts.Node) => {
    if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node) ||
      ts.isJsxText(node)
    ) {
      const rel = relative(ROOT, file)
      if (WORD.test(node.text.replace(BOTH, '')) && !ALLOWED[rel]?.includes(node.text)) {
        const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf))
        found.push(`${rel}:${line + 1}: ${node.text.trim().slice(0, 80)}`)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return found
}

describe('device-neutral copy', () => {
  it('has no string literal that names iPad outside the allow-list', () => {
    const files = [...DIRS.flatMap((d) => sourceFiles(join(ROOT, d))), ...FILES.map((f) => join(ROOT, f))]
    expect(files.length).toBeGreaterThan(100)
    expect(files.flatMap(offenders)).toEqual([])
  }, perfBudget(30_000))
})
