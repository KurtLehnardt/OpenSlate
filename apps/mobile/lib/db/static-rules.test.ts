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

// Built from parts so this file does not match itself. Covers the INSERT and
// UPDATE forms of the OR-REPLACE resolution, the REPLACE-INTO alias, and the
// table/column-level ON-CONFLICT-REPLACE clause (which makes every plain
// INSERT behave like one).
const OR_REPLACE = new RegExp(
  ['\\bOR\\s+', 'REPLACE\\b|\\b', 'REPLACE\\s+INTO\\b|ON\\s+CONFLICT\\s+', 'REPLACE'].join(''),
  'i'
)

// Only expo-driver.ts may open the app database: it opens with
// useNewConnection so no other opener can share (and bypass the JS queue of)
// its native connection.
const OPEN_APP_DB = new RegExp(
  ['openDatabase', '(?:Async|Sync)?\\(\\s*', `(?:['"\`]openslate\\.db['"\`]|(?:\\w+\\.)?DB_NAME\\b)`].join('')
)
const OPEN_ALLOWED = 'lib/db/expo-driver.ts'

function mobileSources(): { file: string; text: string }[] {
  const out: { file: string; text: string }[] = []
  for (const top of ['app', 'components', 'contexts', 'hooks', 'lib', 'store']) {
    const dir = new URL(`${top}/`, MOBILE_DIR)
    let files: string[]
    try {
      files = readdirSync(dir, { recursive: true }) as string[]
    } catch {
      continue
    }
    for (const f of files) {
      if (!/\.tsx?$/.test(f) || f.includes('node_modules')) continue
      out.push({ file: `${top}/${f}`, text: readFileSync(new URL(f, dir), 'utf8') })
    }
  }
  return out
}

describe('lib/db static rules', () => {
  it('never uses the OR-REPLACE conflict resolution (ghost records, cascades)', () => {
    const offenders = sources().filter((s) => OR_REPLACE.test(s.text)).map((s) => s.file)
    expect(offenders).toEqual([])
  })

  it('the OR-REPLACE pattern really matches the forms it bans', () => {
    const R = 'replace'
    for (const sql of [
      `insert or ${R} into kv`,
      `INSERT  OR\n${R.toUpperCase()} INTO x`,
      `${R} into kv values (1)`,
      `UPDATE OR ${R} members SET id = 'x'`,
      `update  or\t${R} kv set value = 1`,
      `CREATE TABLE x (id TEXT PRIMARY KEY ON CONFLICT ${R})`,
      `CREATE TABLE x (a, b, UNIQUE (a, b) on  conflict\n${R})`,
    ]) {
      expect(OR_REPLACE.test(sql), sql).toBe(true)
    }
    for (const ok of [
      'INSERT INTO kv VALUES (1) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
      'UPDATE OR ABORT kv SET value = 1',
      'CREATE TABLE x (id TEXT PRIMARY KEY ON CONFLICT ABORT)',
      `SELECT ${R}(name, 'a', 'b') FROM members`,
    ]) {
      expect(OR_REPLACE.test(ok), ok).toBe(false)
    }
  })

  it('only expo-driver.ts opens openslate.db', () => {
    const offenders = mobileSources()
      .filter((s) => s.file !== OPEN_ALLOWED && OPEN_APP_DB.test(s.text))
      .map((s) => s.file)
    expect(offenders).toEqual([])
    const allowed = mobileSources().find((s) => s.file === OPEN_ALLOWED)
    expect(allowed?.text).toMatch(/useNewConnection:\s*true/)
  })

  it('the openslate.db open pattern matches the forms it bans', () => {
    const name = ['openslate', 'db'].join('.')
    expect(OPEN_APP_DB.test(`SQLite.openDatabaseAsync('${name}')`)).toBe(true)
    expect(OPEN_APP_DB.test(`openDatabaseSync("${name}", {})`)).toBe(true)
    expect(OPEN_APP_DB.test(`openDatabaseAsync(expoDriver.${'DB'}_NAME)`)).toBe(true)
    expect(OPEN_APP_DB.test(`openDatabaseAsync('skylite.db')`)).toBe(false)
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
