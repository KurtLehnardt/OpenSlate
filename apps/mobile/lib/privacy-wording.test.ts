/**
 * The screens do not explain what is stored, sent, uploaded or kept: the privacy policy does (issue #545).
 * This scans string literals, template text and JSX text (never comments) for the usual ways of saying it.
 * It catches phrasings, not meaning, so a review still has to look at new text.
 *
 * What stays in the app: the AI consent sheet, one short line before something first goes to another company,
 * the iOS permission texts (app.config.ts, not scanned), warnings before something is deleted, cost notes,
 * errors that say what to do, and who will see what is shared.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { perfBudget } from './testing/perf-budget'

const ROOT = join(__dirname, '..')
const DIRS = ['app', 'components', 'lib', 'hooks', 'contexts', 'modules']

const PRIVACY_SENTENCES: readonly RegExp[] = [
  /\bnothing (?:is|gets) (?:ever )?(?:sent|uploaded|stored|kept|collected|shared)\b/i,
  /\bsends? nothing\b/i,
  /\bnothing goes through\b/i,
  /\b(?:is|are) (?:not|never) (?:sent|uploaded|stored|kept|collected|recorded)\b/i,
  /\bnever (?:sent|uploaded|stored|recorded|collected)\b/i,
  /\bnot uploaded\b/i,
  /\b(?:is|are) sent (?:to|from)\b/i,
  /\b(?:stays?|stored|saved|kept) (?:only )?(?:on (?:this|your|the) (?:device|iPad|iPhone)|in the (?:iOS )?Keychain)\b/i,
  // "This applies to this device only" says what a person has to do on another device, and is fine.
  /\bon this device only\b|\bonly on this device\b/i,
  /\bnot shared with other devices\b/i,
  /\bkept in backups\b/i,
  /\bdeleted afterwards\b/i,
  /\bheld in memory\b/i,
  /\bencrypted\b/i,
  /\bIP address\b|\brequest logs?\b|\btoken server\b/i,
  /\bnever sees\b/i,
  /\bno (?:OpenSlate account|tracking|analytics)\b/i,
]

/** The places that may say one of these, each with the only words it may use. */
const ALLOWED: Record<string, readonly RegExp[]> = {
  // The consent sheet before data goes to an AI provider says all of it.
  'lib/ai/consent.ts': [/[\s\S]*/],
  // The start failed: a person who thinks the data is gone may delete the app, and lose it.
  'app/index.tsx': [/Your household data is stored on this device/g],
  'components/StartupErrorScreen.tsx': [/Your data is stored on this device/g],
  // What has not reached the other devices: changes while sync is paused, and a file that is too large.
  'lib/sync/sharing-copy.ts': [/Changes stay on this device|They stay on this device, but if you later choose|it stays on the device that has it|they stay on the devices that have them/g],
  // How the cart is filled when it cannot be done in one go, in the question before it is done.
  'lib/grocery/kroger/send-state.ts': [/Each item is sent to …\s*separately/g],
  // A comment inside the SQL of the schema, which no screen shows.
  'lib/db/migrations.ts': [/The parental PIN hash and salt are NOT stored here/g],
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true })
    .map((rel) => join(dir, String(rel)))
    .filter((path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path) && !path.endsWith('.d.ts'))
    .filter((path) => !/(^|\/)(node_modules|__tests__|testing)\//.test(path) && !statSync(path).isDirectory())
}

/** The text of a literal, a template or literals joined with +, so that a sentence broken over lines is read whole. */
function whole(node: ts.Node): string | null {
  if (ts.isStringLiteralLike(node)) return node.text
  if (ts.isTemplateExpression(node)) return node.head.text + node.templateSpans.map((s) => `…${s.literal.text}`).join('')
  if (ts.isParenthesizedExpression(node)) return whole(node.expression)
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = whole(node.left)
    const right = whole(node.right)
    return left === null && right === null ? null : `${left ?? '…'}${right ?? '…'}`
  }
  return null
}

/** Every text a file can put on a screen. The text of one JSX element is one, whatever stands in braces inside it. */
export function texts(file: string, source: string): string[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const found: string[] = []
  const visit = (node: ts.Node) => {
    if ((ts.isJsxElement(node) || ts.isJsxFragment(node)) && node.children.some((c) => ts.isJsxText(c) && c.text.trim() !== '')) {
      found.push(node.children.map((c) => (ts.isJsxText(c) ? c.text : ts.isJsxExpression(c) && c.expression ? (whole(c.expression) ?? '…') : ' ')).join(''))
    }
    const text = whole(node)
    if (text !== null) found.push(text)
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return found.map((t) => t.replace(/\s+/g, ' ').trim()).filter((t) => t !== '')
}

/** The texts of a file that explain what happens to data. */
export function offenders(file: string, source: string): string[] {
  const allowed = ALLOWED[file] ?? []
  return texts(file, source).filter((text) => {
    const rest = allowed.reduce((t, words) => t.replace(words, ''), text)
    return PRIVACY_SENTENCES.some((sentence) => sentence.test(rest))
  })
}

const read = (file: string) => readFileSync(join(ROOT, file), 'utf8')

describe('privacy wording stays in the privacy policy (#545)', () => {
  const files = DIRS.flatMap((d) => sourceFiles(join(ROOT, d))).map((f) => relative(ROOT, f))

  it('no screen text explains what is stored, sent, uploaded or kept', () => {
    expect(files.length).toBeGreaterThan(100)
    expect(files.flatMap((f) => offenders(f, read(f)).map((t) => `${f}: ${t}`))).toEqual([])
  }, perfBudget(30_000))

  it('has no allowance that nothing uses', () => {
    for (const [file, allowances] of Object.entries(ALLOWED)) {
      const all = texts(file, read(file)).join('\n')
      for (const words of allowances) expect(all.match(words), `${file}: ${words.source}`).not.toBeNull()
    }
  })

  it.each([
    ['text in an element', "const a = <Text>OpenSlate reads it on this device: nothing is\n  uploaded.</Text>"],
    ['a hint', '<View accessibilityHint="Reads the text. The photos are deleted afterwards." />'],
    ['literals joined over lines', "const a = 'They are read on this ' +\n  'device only.'"],
    ['a sentence around a value', 'const a = <Text>Your words and your store are sent to {STORE_NAME}.</Text>'],
    ['a status', "const a = saved ? 'The key is kept in the iOS Keychain.' : ''"],
  ])('finds %s', (_name, source) => {
    expect(offenders('app/x.tsx', source)).not.toEqual([])
  })

  it('leaves the words that a person acts on', () => {
    const fine = [
      "const a = 'This applies to this device only.'",
      "const b = 'Search sends these item names and your store to Kroger.'",
      "const c = 'See exactly what is sent'",
      "const d = 'No parent agreed, so nothing was sent.'",
      "const e = 'Nothing is saved until you tap Save Recipe.'",
      '// nothing is sent: a comment',
    ].join('\n')
    expect(offenders('app/x.ts', fine)).toEqual([])
  })

  // One short line before something first goes to another company: taking it out too is a decision, not a tidy-up.
  it.each([
    ['app/grocery/kroger-send.tsx', /Search sends these item names and your store to \{STORE_NAME\}\./],
    ['app/settings/weather.tsx', /Search sends it to Open-Meteo, a weather service\./],
    ['app/settings/grocery.tsx', /The sign-in passes through OpenSlate's server\./],
  ])('%s still says where the data goes', (file, line) => {
    expect(read(file)).toMatch(line)
  })
})
