import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// Static checks over lib/db source. They run in vitest (not only lint) so the
// ten parallel repo branches cannot merge a violation even with lint skipped.
const DB_DIR = new URL('./', import.meta.url)
const MOBILE_DIR = new URL('../../', import.meta.url)

function sources(subdir = ''): { file: string; text: string }[] {
  const dir = new URL(subdir, DB_DIR)
  return readdirSync(dir, { recursive: true })
    .filter((f) => /\.tsx?$/.test(f))
    .map((f) => ({ file: `${subdir}${f}`, text: readFileSync(new URL(f, dir), 'utf8') }))
}

// Built from parts so this file does not match itself.
const OR_REPLACE = new RegExp(['INSERT\\s+OR\\s+', 'REPLACE|', 'REPLACE\\s+INTO'].join(''), 'i')

describe('lib/db static rules', () => {
  it('never uses the OR-REPLACE conflict resolution (ghost records, cascades)', () => {
    const offenders = sources().filter((s) => OR_REPLACE.test(s.text)).map((s) => s.file)
    expect(offenders).toEqual([])
  })

  it('the OR-REPLACE pattern really matches the forms it bans', () => {
    const R = 'replace'
    for (const sql of [`insert or ${R} into kv`, `INSERT  OR\n${R.toUpperCase()} INTO x`, `${R} into kv values (1)`]) {
      expect(OR_REPLACE.test(sql)).toBe(true)
    }
    expect(OR_REPLACE.test('INSERT INTO kv VALUES (1) ON CONFLICT (key) DO UPDATE SET value = excluded.value')).toBe(false)
  })

  it('repositories never import the db client or getDb', () => {
    const files = sources('repos/')
    expect(files.length).toBeGreaterThan(0)
    const offenders = files
      .filter((s) =>
        s.text
          .split('\n')
          .some(
            (line) =>
              /^\s*import\b.*\bgetDb\b/.test(line) ||
              /from\s+['"][^'"]*\/client['"]/.test(line) ||
              /require\(\s*['"][^'"]*\/client['"]\s*\)/.test(line)
          )
      )
      .map((s) => s.file)
    expect(offenders).toEqual([])
  })

  it('ESLint rejects a client import under lib/db/repos/', async () => {
    const { ESLint } = await import('eslint')
    const eslint = new ESLint({ cwd: decodeURIComponent(MOBILE_DIR.pathname) })
    const lint = async (code: string, filePath: string) =>
      (await eslint.lintText(code, { filePath })).flatMap((r) => r.messages.map((m) => m.ruleId))

    const bad = `import { getDb } from '../client'\nexport const x = getDb\n`
    expect(await lint(bad, 'lib/db/repos/members.ts')).toContain('no-restricted-imports')
    expect(await lint(`import { getDb } from '@/lib/db/client'\nexport const x = getDb\n`, 'lib/db/repos/x.ts')).toContain(
      'no-restricted-imports'
    )
    // Outside repos/ the same import is fine.
    expect(await lint(bad, 'lib/db/other.ts')).not.toContain('no-restricted-imports')
  }, 30_000)
})
