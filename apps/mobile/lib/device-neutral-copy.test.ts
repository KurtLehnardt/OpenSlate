import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

/**
 * The app runs on iPhone and iPad, so user-facing text must not name one of them as "the" device.
 * This scans string literals, template text and JSX text (never comments) for the word iPad.
 */
const ROOT = join(__dirname, '..')
const DIRS = ['app', 'components', 'lib']
const WORD = /\biPad\b/
// Strings that really are the device name: the bug-report label for an iPad (shown only when Platform.isPad).
// Strings that name both devices (the iOS-only notices shown on Android and web) are accurate and allowed.
const BOTH = /\biPad (and|or) iPhone\b/
const ALLOWED = new Set(['app/settings/report-issue.tsx'])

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
      if (WORD.test(node.text) && !BOTH.test(node.text)) {
        const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf))
        found.push(`${relative(ROOT, file)}:${line + 1}: ${node.text.trim().slice(0, 80)}`)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return found
}

describe('device-neutral copy', () => {
  it('has no string literal that names iPad outside the allow-list', () => {
    const files = DIRS.flatMap((d) => sourceFiles(join(ROOT, d))).filter((f) => !ALLOWED.has(relative(ROOT, f)))
    expect(files.length).toBeGreaterThan(100)
    expect(files.flatMap(offenders)).toEqual([])
  })
})
