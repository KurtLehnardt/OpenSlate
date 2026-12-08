/**
 * Guard: no hard-coded colors outside theme/.
 *
 * Screens and components read colors from useAppTheme() (the Palette in
 * theme/colors.ts) so that Dark, Auto and the other themes work. This test scans
 * app/, components/, lib/ (and hooks/, contexts/, store/) for hex, rgb()/rgba()/
 * hsl()/hsla() and named-color string literals and fails when it finds one that
 * is not on the allowlist below.
 *
 * Not flagged: `transparent` (a keyword, the same in every theme), comments,
 * and test files.
 *
 * To add a color the right way: add a token to theme/colors.ts + theme/themes.ts
 * (every theme must define it, with enough contrast; see contrast.test.ts) and
 * read it through useAppTheme(). Add an allowlist entry only for colors that are
 * DATA (a palette the user picks from, stored colors), never for chrome.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(import.meta.dirname, '..')
const SCAN_DIRS = ['app', 'components', 'lib', 'hooks', 'contexts', 'store']

/** file (posix, relative to apps/mobile) -> exact number of literals allowed, and why. */
const ALLOWLIST: Record<string, { count: number; reason: string }> = {
  'lib/member-colors.ts': {
    count: 12,
    reason: 'the member color palette the user picks from (data, stored per member)',
  },
  'lib/reward-image.ts': {
    count: 17,
    reason: 'reward icon colors, one per icon (data, stored with the reward); text on them uses readableOn()',
  },
}

const HEX = /#[0-9a-fA-F]{3,8}\b/g
const FUNC = /\b(?:rgba?|hsla?)\(/g
const NAMED =
  /(['"`])(?:white|black|red|green|blue|gray|grey|yellow|orange|purple|pink|brown|silver|gold|navy|teal|cyan|magenta|lime|maroon|olive|aqua|fuchsia)\1/gi

function walk(dir: string): string[] {
  // node:fs is typed minimally here (no @types/node, see lib/db/testing/node-fs.d.ts).
  return readdirSync(dir, { recursive: true })
    .filter((rel) => !rel.split(sep).some((part) => part === 'node_modules' || part.startsWith('.')))
    .filter((rel) => /\.(ts|tsx|js|jsx)$/.test(rel) && !/\.(test|spec)\.[jt]sx?$/.test(rel))
    .map((rel) => join(dir, rel))
    .filter((full) => statSync(full).isFile())
}

/** Drop // and block comments, leaving strings alone (so '/*' inside 'image/*' is not a comment). */
export function stripComments(src: string): string {
  let out = ''
  let i = 0
  while (i < src.length) {
    const c = src[i]
    if (c === '"' || c === "'" || c === '`') {
      let j = i + 1
      while (j < src.length && src[j] !== c) j += src[j] === '\\' ? 2 : 1
      out += src.slice(i, j + 1)
      i = j + 1
    } else if (c === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') i++
    } else if (c === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2)
      i = end < 0 ? src.length : end + 2
    } else {
      out += c
      i++
    }
  }
  return out
}

export function findColorLiterals(src: string): string[] {
  const code = stripComments(src)
  return [...(code.match(HEX) ?? []), ...(code.match(FUNC) ?? []), ...(code.match(NAMED) ?? [])]
}

function scan(): Map<string, string[]> {
  const found = new Map<string, string[]>()
  for (const dir of SCAN_DIRS) {
    let files: string[] = []
    try {
      files = walk(join(ROOT, dir))
    } catch {
      continue
    }
    for (const file of files) {
      const hits = findColorLiterals(readFileSync(file, 'utf8'))
      if (hits.length) found.set(relative(ROOT, file).split(sep).join('/'), hits)
    }
  }
  return found
}

describe('no hard-coded colors outside theme/', () => {
  const found = scan()

  it('every color literal is on the allowlist, with the exact count', () => {
    const violations: string[] = []
    for (const [file, hits] of found) {
      const allowed = ALLOWLIST[file]?.count ?? 0
      if (hits.length !== allowed) {
        violations.push(`${file}: ${hits.length} literal(s), allowed ${allowed}: ${hits.slice(0, 6).join(' ')}`)
      }
    }
    expect(violations, 'use a token from useAppTheme() instead').toEqual([])
  })

  it('the allowlist has no stale entries', () => {
    for (const [file, { count, reason }] of Object.entries(ALLOWLIST)) {
      expect(found.get(file)?.length ?? 0, file).toBe(count)
      expect(reason.length).toBeGreaterThan(10)
    }
  })

  it('scans a real number of files (the scan itself works)', () => {
    let n = 0
    for (const dir of SCAN_DIRS) n += walk(join(ROOT, dir)).length
    expect(n).toBeGreaterThan(100)
  })

  it('detects each literal form', () => {
    expect(findColorLiterals(`const a = '#fff'; const b = "#1A2B3C4D"`)).toEqual(['#fff', '#1A2B3C4D'])
    expect(findColorLiterals(`x: 'rgba(0,0,0,0.4)', y: 'rgb(1,2,3)', z: hsl(0 0% 0%)`)).toHaveLength(3)
    expect(findColorLiterals(`c: 'white', d: "Black"`)).toHaveLength(2)
  })

  it('does not mistake /* inside a string for a comment', () => {
    expect(findColorLiterals(`const a = 'image/*'; const b = '#fff'`)).toEqual(['#fff'])
    expect(stripComments(`x = 'image/*' // note\ny = 1`)).toBe(`x = 'image/*' \ny = 1`)
  })

  it('ignores comments, transparent, tokens and plain words', () => {
    expect(findColorLiterals(`// #fff\n/* rgba(0,0,0,1) '#000' */\nx: 'transparent', y: colors.white, z: 'whitespace', n: '#1'`)).toEqual([])
    expect(findColorLiterals(`fetch('https://x.test/#abc')`)).toEqual(['#abc'])
  })
})

describe('no static palette imports', () => {
  // `colors` from theme/colors.ts is the light palette constant: reading it in a component ignores the
  // active theme. Components read the palette from useAppTheme(); only theme/ imports it.
  const STATIC_PALETTE = /import\s*\{[^}]*\bcolors\b[^}]*\}\s*from\s*['"][^'"]*theme(?:\/colors)?['"]/

  it('no file outside theme/ imports the static colors constant', () => {
    const offenders: string[] = []
    for (const dir of SCAN_DIRS) {
      for (const file of walk(join(ROOT, dir))) {
        if (STATIC_PALETTE.test(stripComments(readFileSync(file, 'utf8')))) offenders.push(relative(ROOT, file))
      }
    }
    expect(offenders, 'use `const { colors } = useAppTheme()`').toEqual([])
  })

  it('the pattern matches what it is meant to', () => {
    expect(STATIC_PALETTE.test(`import { colors } from '../theme'`)).toBe(true)
    expect(STATIC_PALETTE.test(`import { useAppTheme, colors as palette } from '../../theme'`)).toBe(true)
    expect(STATIC_PALETTE.test(`import { colors } from '../../theme/colors'`)).toBe(true)
    expect(STATIC_PALETTE.test(`import { useAppTheme, type Palette } from '../../theme'`)).toBe(false)
  })
})
