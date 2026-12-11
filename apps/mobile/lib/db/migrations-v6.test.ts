/**
 * Schema v6 (recipes.source_url): above all, the upgrade of existing
 * databases. Real iPads hold v5 data (and possibly v1-v4 data, on a device
 * that skipped updates), so each upgrade starts from the SHIPPED schema of that
 * version (testing/vN-schema.json), not from the current code's steps.
 * Everything runs real SQL on node:sqlite with the device's pragmas.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Driver } from './driver'
import { MIGRATIONS, SCHEMA_VERSION, runMigrations, v6SourceFromDescription, type Migration } from './migrations'
import { openNodeDriver } from './testing/node-driver'
import { isValidSourceUrl } from '../recipe-source-url'
import {
  V5_SCHEMA,
  V6_SCHEMA,
  buildShippedV1,
  buildShippedV2,
  buildShippedV3,
  buildShippedV4,
  buildShippedV5,
  schemaObjects,
  sha256,
} from './testing/v1-fixture'

// lib/utils imports the React Native polyfill (Flow source); Node has crypto already.
vi.mock('react-native-get-random-values', () => ({}))

const UP_TO_V5 = MIGRATIONS.filter((m) => m.v <= 5)
// Pinned to the steps this file tests: later steps have their own files.
const UP_TO_V6 = MIGRATIONS.filter((m) => m.v <= 6)
const V6_STEP = MIGRATIONS.find((m) => m.v === 6)!

/** Every table that existed at v5. */
const V5_TABLES = [
  'households',
  'members',
  'tasks',
  'task_completions',
  'lists',
  'list_items',
  'recipes',
  'meals',
  'events',
  'rewards',
  'reward_redemptions',
  'pantry_items',
  'event_members',
  'task_members',
  'albums',
  'media',
  'notification_prefs',
] as const

const OLD = '2000-01-01T00:00:00.000Z'

type TestDb = ReturnType<typeof openNodeDriver>
const open: TestDb[] = []
function track(d: TestDb): TestDb {
  open.push(d)
  return d
}
function untrack(d: TestDb): void {
  d.close()
  open.splice(open.indexOf(d), 1)
}
afterEach(() => {
  for (const d of open.splice(0)) d.close()
})

const userVersion = async (d: Driver) => (await d.get<{ user_version: number }>('PRAGMA user_version'))!.user_version
const changeLog = (d: Driver) => d.all<Record<string, unknown>>('SELECT * FROM change_log ORDER BY seq')
const columns = async (d: Driver, table: string) =>
  (await d.all<{ name: string }>(`PRAGMA table_info("${table}")`)).map((c) => c.name)
const tableExists = async (d: Driver, name: string) =>
  !!(await d.get(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`, [name]))
async function tablesOf(d: Driver): Promise<string[]> {
  const out: string[] = []
  for (const t of V5_TABLES) if (await tableExists(d, t)) out.push(t)
  return out
}

async function snapshot(d: Driver, tables: readonly string[]): Promise<Record<string, Record<string, unknown>[]>> {
  const out: Record<string, Record<string, unknown>[]> = {}
  for (const t of tables) out[t] = await d.all(`SELECT * FROM "${t}" ORDER BY id`)
  out.kv = await d.all('SELECT key, value FROM kv ORDER BY key')
  return out
}

async function schemaByName(d: Driver) {
  return d.all<{ type: string; name: string; tbl_name: string; sql: string | null }>(
    `SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name`
  )
}

/** Recipe descriptions as the web-link importer (#204) and families wrote them. */
const RECIPES: { id: string; description: string | null; source?: string; expected: string | null }[] = [
  // #204 output: description, meta line, Source line.
  {
    id: 'r1',
    description: 'Smoky & hearty.\nServings: 6 · Prep: 15 min\nSource: https://chili.example.com/vegan-chili',
    source: 'imported',
    expected: 'https://chili.example.com/vegan-chili',
  },
  // #204 output when the page had no description.
  { id: 'r2', description: 'Source: https://a.example.com/toast?x=1#y', source: 'imported', expected: 'https://a.example.com/toast?x=1#y' },
  // Trailing newline and CRLF from a later hand edit.
  { id: 'r3', description: 'Nice.\r\nSource: http://old.example.com/p\r\n', expected: 'http://old.example.com/p' },
  // Not the last line: the family wrote more after it. Left alone.
  { id: 'r4', description: 'Source: https://a.example.com/x\nMy notes', expected: null },
  // Not a web address.
  { id: 'r5', description: 'Source: Grandma', expected: null },
  { id: 'r6', description: 'Source: javascript:alert(1)', expected: null },
  { id: 'r7', description: 'Source: ftp://files.example.com/r', expected: null },
  { id: 'r8', description: 'Source: https://user:pw@example.com/r', expected: null },
  { id: 'r9', description: 'Source: https://example.com/a b', expected: null },
  // Too long for the column.
  { id: 'r10', description: `Source: https://example.com/${'a'.repeat(2048)}`, expected: null },
  // C1 control characters (NEL, APC): never back-filled, the app would refuse them on Save.
  { id: 'r16', description: 'Source: https://example.com/a\u0085b', expected: null },
  { id: 'r17', description: 'Source: https://example.com/a\u009f', expected: null },
  // Different spelling of the prefix: not what #204 wrote.
  { id: 'r11', description: 'source: https://example.com/r', expected: null },
  // No description at all, an empty one, and a plain one.
  { id: 'r12', description: null, expected: null },
  { id: 'r13', description: '', expected: null },
  { id: 'r14', description: 'Family favourite', expected: null },
  // Exactly 2048 characters is kept.
  {
    id: 'r15',
    description: `Source: https://example.com/${'b'.repeat(2048 - 'https://example.com/'.length)}`,
    expected: `https://example.com/${'b'.repeat(2048 - 'https://example.com/'.length)}`,
  },
]

/** A realistic household in plain SQL every version since v1 accepts, with the recipes above. */
async function seedCommon(d: Driver): Promise<void> {
  await d.exec(`
    INSERT INTO households (id, name, timezone, settings) VALUES ('h1', 'Home "quoted" é', 'Pacific/Auckland', '{"week_start":1}');
    INSERT INTO members (id, household_id, name, role, color, sort_order) VALUES
      ('m1', 'h1', 'Ann', 'admin', '#f00', 0), ('m2', 'h1', 'Bo', 'child', '#0f0', 1);
    INSERT INTO events (id, household_id, member_id, title, start_time) VALUES ('e1', 'h1', 'm2', 'Soccer', '2026-12-01T17:00:00');
    INSERT INTO tasks (id, household_id, assigned_member_id, title, star_value) VALUES ('t1', 'h1', 'm2', 'Dishes', 3);
    INSERT INTO lists (id, household_id, name, is_default) VALUES ('l1', 'h1', 'Groceries', 1);
    INSERT INTO list_items (id, list_id, text, checked) VALUES ('li1', 'l1', 'Milk', 1);
    INSERT INTO rewards (id, household_id, title, star_cost) VALUES ('rw1', 'h1', 'Ice cream', 5);
    INSERT INTO notification_prefs (id, event_reminder_minutes) VALUES ('device', 30);
    INSERT INTO kv (key, value) VALUES ('onboarding_complete', '1'), ('current_member_id', 'm1');
  `)
  for (const r of RECIPES) {
    await d.run(`INSERT INTO recipes (id, household_id, title, description, source, tags) VALUES (?, 'h1', ?, ?, ?, '["dinner"]')`, [
      r.id,
      `Recipe ${r.id}`,
      r.description,
      r.source ?? 'manual',
    ])
  }
  await d.exec(`INSERT INTO meals (id, household_id, date, meal_type, title, recipe_id) VALUES ('ml1', 'h1', '2026-12-06', 'dinner', 'Chili', 'r1')`)
}

/** A database at exactly the shipped v5 schema, populated like a real device. */
async function v5Database(location?: string): Promise<TestDb> {
  const d = track(openNodeDriver(location))
  await buildShippedV5(d)
  expect(await userVersion(d)).toBe(5)
  expect(await columns(d, 'recipes')).not.toContain('source_url')
  await seedCommon(d)
  await d.exec(`
    INSERT INTO pantry_items (id, household_id, name, name_key) VALUES ('p1', 'h1', 'Rice', 'rice');
    INSERT INTO event_members (id, event_id, member_id) VALUES ('j1', 'e1', 'm2');
    INSERT INTO albums (id, household_id, title) VALUES ('a1', 'h1', 'Summer');
    INSERT INTO media (id, household_id, album_id, file_name, caption) VALUES ('x1', 'h1', 'a1', 'x1.jpg', 'Beach');
  `)
  for (const t of V5_TABLES) await d.run(`UPDATE "${t}" SET updated_at = ?`, [OLD])
  await d.run(`DELETE FROM change_log WHERE seq % 3 = 0`)
  return d
}

const freshV6 = async () => {
  const d = track(openNodeDriver())
  await runMigrations(d, UP_TO_V6)
  return d
}

/** Rows without the new column, to compare with the pre-upgrade snapshot. */
const withoutSourceUrl = (rows: Record<string, unknown>[]) =>
  rows.map((r) => {
    const { source_url: _s, ...rest } = r
    return rest
  })

async function expectHealthyV6(d: Driver): Promise<void> {
  expect(await userVersion(d)).toBe(6)
  expect(await d.all('PRAGMA foreign_key_check')).toEqual([])
  expect(await d.get('PRAGMA integrity_check')).toEqual({ integrity_check: 'ok' })
  expect(await d.get('PRAGMA foreign_keys')).toEqual({ foreign_keys: 1 })
}

async function expectBackfilled(d: Driver): Promise<void> {
  const got = await d.all<{ id: string; source_url: string | null }>(`SELECT id, source_url FROM recipes`)
  const byId = new Map(got.map((r) => [r.id, r.source_url]))
  for (const r of RECIPES) expect(byId.get(r.id), r.id).toBe(r.expected)
}

// ---------------------------------------------------------------------------
// golden schemas
// ---------------------------------------------------------------------------

describe('v6 golden schema', () => {
  const strip = (objs: { type: string; name: string; tbl_name: string; sha256: string | null }[]) =>
    objs.map(({ type, name, tbl_name, sha256: h }) => ({ type, name, tbl_name, sha256: h }))

  it('the fixture is self-consistent (each sha256 matches its SQL)', () => {
    expect(V6_SCHEMA.userVersion).toBe(6)
    for (const o of V6_SCHEMA.objects) expect(o.sha256, o.name).toBe(o.sql === null ? null : sha256(o.sql))
  })

  it("the current code's steps up to v5 still produce exactly the shipped v5 sqlite_master", async () => {
    const d = track(openNodeDriver())
    expect(await runMigrations(d, UP_TO_V5)).toBe(5)
    expect(strip(await schemaObjects(d))).toEqual(strip(V5_SCHEMA.objects))
  })

  it('a fresh install produces exactly the v6 golden sqlite_master', async () => {
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(6)
    expect(V6_STEP.name).toBe('recipe_source_url')
    expect(V6_STEP.fkOff).toBeUndefined()
    const d = await freshV6()
    expect(strip(await schemaObjects(d))).toEqual(strip(V6_SCHEMA.objects))
  })

  it('v6 changes only the recipes table and its update trigger; nothing is added or removed', () => {
    const byName = (f: typeof V5_SCHEMA) => new Map(f.objects.map((o) => [`${o.type}:${o.name}`, o.sha256]))
    const v5 = byName(V5_SCHEMA)
    const v6 = byName(V6_SCHEMA)
    expect([...v6.keys()].sort()).toEqual([...v5.keys()].sort())
    const changed = [...v6.keys()].filter((k) => v6.get(k) !== v5.get(k)).sort()
    expect(changed).toEqual(['table:recipes', 'trigger:recipes_au'])
  })

  it('appends a nullable source_url with its CHECK', async () => {
    const d = await freshV6()
    expect(await columns(d, 'recipes')).toEqual([
      'id', 'household_id', 'title', 'description', 'ingredients', 'instructions', 'image_url', 'source', 'tags',
      'created_at', 'updated_at', 'source_url',
    ])
    const col = (await d.all<{ name: string; notnull: number; dflt_value: unknown }>(`PRAGMA table_info(recipes)`)).find(
      (c) => c.name === 'source_url'
    )!
    expect(col).toMatchObject({ notnull: 0, dflt_value: null })
  })
})

// ---------------------------------------------------------------------------
// upgrades from every shipped version
// ---------------------------------------------------------------------------

describe('upgrading a populated v5 database to v6', () => {
  it('keeps every row, back-fills source_url, logs nothing and touches no timestamp', async () => {
    const db = await v5Database()
    const before = await snapshot(db, V5_TABLES)
    const logBefore = await changeLog(db)
    expect(logBefore.length).toBeGreaterThan(5)

    expect(await runMigrations(db, UP_TO_V6)).toBe(6)
    await expectHealthyV6(db)

    const after = await snapshot(db, V5_TABLES)
    for (const t of [...V5_TABLES, 'kv'] as const) {
      expect(t === 'recipes' ? withoutSourceUrl(after[t]) : after[t], t).toEqual(before[t])
    }
    // The description is kept exactly as it was (see migrations.ts V6).
    for (const r of RECIPES) {
      expect((after.recipes.find((x) => x.id === r.id) as { description: unknown }).description, r.id).toBe(r.description)
    }
    for (const t of V5_TABLES) for (const r of after[t]) expect(r.updated_at, t).toBe(OLD)
    await expectBackfilled(db)
    expect(await changeLog(db)).toEqual(logBefore)
  })

  it('ends with exactly the schema of a fresh v6 install (every name and SQL, triggers included)', async () => {
    const db = await v5Database()
    await runMigrations(db, UP_TO_V6)
    expect(await schemaByName(db)).toEqual(await schemaByName(await freshV6()))
  })

  it('upgrades an on-disk v5 file across a close and reopen (as on the device)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'openslate-v6-'))
    try {
      const file = join(dir, 'openslate.db')
      const v5 = await v5Database(file)
      const before = await snapshot(v5, V5_TABLES)
      const logBefore = await changeLog(v5)
      untrack(v5)

      const reopened = track(openNodeDriver(file))
      expect(await userVersion(reopened)).toBe(5)
      expect(await runMigrations(reopened, UP_TO_V6)).toBe(6)
      untrack(reopened)

      const again = track(openNodeDriver(file))
      expect(await runMigrations(again, UP_TO_V6)).toBe(6) // idempotent
      await expectHealthyV6(again)
      const after = await snapshot(again, V5_TABLES)
      expect(withoutSourceUrl(after.recipes)).toEqual(before.recipes)
      await expectBackfilled(again)
      expect(await changeLog(again)).toEqual(logBefore)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('upgrading older shipped databases straight to v6', () => {
  for (const [label, build] of [
    ['v1', buildShippedV1],
    ['v2', buildShippedV2],
    ['v3', buildShippedV3],
    ['v4', buildShippedV4],
  ] as const) {
    it(`a populated shipped ${label} database reaches v6 with every row kept and the links back-filled`, async () => {
      const d = track(openNodeDriver())
      await build(d)
      await seedCommon(d)
      const tables = await tablesOf(d)
      const before = await snapshot(d, tables)
      const logBefore = await changeLog(d)

      expect(await runMigrations(d, UP_TO_V6)).toBe(6)
      await expectHealthyV6(d)
      // Later steps only add columns with defaults (meal_id v2, list_type v3, source_url v6).
      const strip = (rows: Record<string, unknown>[]) =>
        rows.map((r) => {
          const { meal_id: _m, list_type: _l, source_url: _s, ...rest } = r
          return rest
        })
      const after = await snapshot(d, tables)
      for (const t of [...tables, 'kv']) expect(strip(after[t]), t).toEqual(strip(before[t]))
      expect(await changeLog(d)).toEqual(logBefore)
      await expectBackfilled(d)
      expect(await schemaByName(d)).toEqual(await schemaByName(await freshV6()))
    })
  }

  it('an empty v5 database (onboarding not finished) upgrades cleanly', async () => {
    const d = track(openNodeDriver())
    await buildShippedV5(d)
    expect(await runMigrations(d, UP_TO_V6)).toBe(6)
    await expectHealthyV6(d)
  })
})

// ---------------------------------------------------------------------------
// interrupted migration
// ---------------------------------------------------------------------------

describe('an interrupted v6 migration', () => {
  async function expectStillV5(db: Driver, before: unknown, logBefore: unknown[], schema: unknown) {
    expect(await userVersion(db)).toBe(5)
    expect(await columns(db, 'recipes')).not.toContain('source_url')
    expect(await schemaByName(db)).toEqual(schema)
    expect(await snapshot(db, V5_TABLES)).toEqual(before)
    expect(await changeLog(db)).toEqual(logBefore)
    expect(await db.get('PRAGMA foreign_keys')).toEqual({ foreign_keys: 1 })
  }

  it('rolls back a crash after the back-fill and triggers, then succeeds on the next launch', async () => {
    const db = await v5Database()
    const before = await snapshot(db, V5_TABLES)
    const logBefore = await changeLog(db)
    const schema = await schemaByName(db)
    const failing: Migration = {
      ...V6_STEP,
      run: async (t) => {
        await V6_STEP.run!(t)
        // Writes that would be logged, then the app dies.
        await t.run(`UPDATE recipes SET title = 'changed', source_url = 'https://x.example.com/' WHERE id = 'r14'`)
        await t.run(`DELETE FROM recipes WHERE id = 'r13'`)
        throw new Error('power cut')
      },
    }
    await expect(runMigrations(db, [...UP_TO_V5, failing])).rejects.toThrow('Migration v6 (recipe_source_url) failed: power cut')
    await expectStillV5(db, before, logBefore, schema)

    expect(await runMigrations(db, UP_TO_V6)).toBe(6)
    await expectHealthyV6(db)
    expect(withoutSourceUrl((await snapshot(db, ['recipes'])).recipes)).toEqual(before.recipes)
    await expectBackfilled(db)
    expect(await changeLog(db)).toEqual(logBefore)
  })

  it('rolls back a failure in the SQL after the ALTER TABLE', async () => {
    const db = await v5Database()
    const before = await snapshot(db, V5_TABLES)
    const logBefore = await changeLog(db)
    const schema = await schemaByName(db)
    const failing: Migration = { ...V6_STEP, sql: `${V6_STEP.sql}\nSELECT * FROM no_such_table;` }
    await expect(runMigrations(db, [...UP_TO_V5, failing])).rejects.toThrow(/no_such_table/)
    await expectStillV5(db, before, logBefore, schema)
  })

  it('rolls back when the back-fill UPDATE fails part way', async () => {
    const db = await v5Database()
    const before = await snapshot(db, V5_TABLES)
    const logBefore = await changeLog(db)
    const schema = await schemaByName(db)
    let updates = 0
    const failing: Migration = {
      ...V6_STEP,
      run: async (t) => {
        const wrapped: Driver = {
          ...t,
          run: async (sql, params) => {
            if (sql.startsWith('UPDATE recipes SET source_url') && ++updates === 2) throw new Error('disk full')
            return t.run(sql, params)
          },
        }
        await V6_STEP.run!(wrapped)
      },
    }
    await expect(runMigrations(db, [...UP_TO_V5, failing])).rejects.toThrow('disk full')
    expect(updates).toBe(2)
    await expectStillV5(db, before, logBefore, schema)
  })
})

// ---------------------------------------------------------------------------
// behaviour of the new column
// ---------------------------------------------------------------------------

describe('recipes.source_url at v6', () => {
  it('the update trigger guards source_url: a change is logged and bumps updated_at, a no-op is not', async () => {
    const db = await v5Database()
    await runMigrations(db, UP_TO_V6)
    const sql = (await db.get<{ sql: string }>(`SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = 'recipes_au'`))!.sql
    for (const col of await columns(db, 'recipes')) {
      expect(sql).toContain(`OLD."${col}"`)
      expect(sql).toContain(`NEW."${col}"`)
    }
    await db.run('DELETE FROM change_log')
    await db.run(`UPDATE recipes SET source_url = source_url WHERE id = 'r1'`)
    expect(await changeLog(db)).toEqual([])
    await db.run(`UPDATE recipes SET source_url = 'https://new.example.com/' WHERE id = 'r14'`)
    expect((await db.get<{ updated_at: string }>(`SELECT updated_at FROM recipes WHERE id = 'r14'`))!.updated_at).not.toBe(OLD)
    expect(await db.all('SELECT table_name, row_id, op FROM change_log ORDER BY seq')).toEqual([
      { table_name: 'recipes', row_id: 'r14', op: 'U' },
    ])
  })

  it('the CHECK refuses a non-http(s) or over-long link and admits NULL and the boundaries', async () => {
    const db = await freshV6()
    await db.exec(`INSERT INTO households (id, name) VALUES ('h1', 'Home')`)
    const insert = (id: string, url: string | null) =>
      db.run(`INSERT INTO recipes (id, household_id, title, source_url) VALUES (?, 'h1', 'X', ?)`, [id, url])
    for (const [i, bad] of ['', 'ftp://a.example.com', 'javascript:alert(1)', 'example.com', `https://${'a'.repeat(2041)}`].entries()) {
      await expect(insert(`bad${i}`, bad), bad.slice(0, 30)).rejects.toThrow(/CHECK/)
    }
    await insert('ok1', null)
    await insert('ok2', 'HTTPS://A.EXAMPLE.COM/')
    await insert('ok3', 'http://a.example.com')
    await insert('ok4', `https://${'a'.repeat(2040)}`)
  })
})

describe('v6SourceFromDescription (the frozen back-fill rule)', () => {
  it.each(RECIPES.map((r) => [r.id, r.description, r.expected] as const))('%s', (_id, description, expected) => {
    expect(v6SourceFromDescription(description)).toBe(expected)
  })

  it('ignores values that are not text', () => {
    for (const v of [undefined, 1, {}, ['Source: https://a.example.com']]) expect(v6SourceFromDescription(v)).toBeNull()
  })

  it('refuses C0 and C1 control characters, NUL included', () => {
    for (const c of ['\u0000', '\u0007', '\u001f', '\u007f', '\u0080', '\u0085', '\u009f']) {
      expect(v6SourceFromDescription(`Source: https://a.example.com/x${c}y`), JSON.stringify(c)).toBeNull()
    }
    // U+00A0 is whitespace to the rule; U+00A1 is an ordinary character.
    expect(v6SourceFromDescription('Source: https://a.example.com/x\u00a0y')).toBeNull()
    expect(v6SourceFromDescription('Source: https://a.example.com/x\u00a1y')).toBe('https://a.example.com/x\u00a1y')
  })

  it('every value it back-fills passes the app rule, so a back-filled recipe always saves again', () => {
    // Deterministic fuzz: random characters around a valid prefix, with every
    // code unit class that either rule treats specially.
    const alphabet = [
      'a', 'Z', '0', '/', '?', '#', '@', '\\', ':', '%', '.', '-', ' ', '\t', '\n', '\r', '\u0000', '\u0007', '\u007f',
      '\u0080', '\u0085', '\u009f', '\u00a0', '\u00a1', '\u2028', '\u2029', '\u3000', '\ufeff', '\u200b', 'é', '😀', '\ud800',
    ]
    let seed = 148
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed % n
    }
    let admitted = 0
    for (let i = 0; i < 20000; i++) {
      let tail = ''
      for (let k = rand(12); k > 0; k--) tail += alphabet[rand(alphabet.length)]
      const scheme = ['https://', 'http://', 'HTTPS://', 'ftp://', ''][rand(5)]
      const host = ['a.example.com', '', 'user@a.example.com', 'a b'][rand(4)]
      const url = v6SourceFromDescription(`Notes\nSource: ${scheme}${host}${tail}`)
      if (url === null) continue
      admitted++
      expect(isValidSourceUrl(url), JSON.stringify(url)).toBe(true)
    }
    expect(admitted).toBeGreaterThan(1000)
  })
})
