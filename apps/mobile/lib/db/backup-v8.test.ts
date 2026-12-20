/**
 * Schema v8 backups: calendar subscriptions (ics_subscriptions). A backup
 * carries the subscriptions (their addresses included, which is why the
 * privacy text says so) and never the cached feed text, which is derived data
 * that is downloaded again.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Driver } from './driver'
import { runMigrations } from './migrations'
import { openNodeDriver } from './testing/node-driver'
import { buildShippedV1, buildShippedV2, buildShippedV3, buildShippedV4, buildShippedV5, buildShippedV6, buildShippedV7 } from './testing/v1-fixture'

vi.mock('react-native-get-random-values', () => ({}))
vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => undefined,
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
}))

const { BACKUP_FORMAT, BACKUP_TABLES, BACKUP_UPGRADES, BackupError, assertRestorable, eraseAll, exportBackup, exportJson, importBackup, validateBackup } = await import('./backup')
const { SCHEMA_VERSION } = await import('./migrations')
const { createIcsSubscriptionsRepo } = await import('./repos/ics-subscriptions')
const { isStale } = await import('../external-calendar/ics/refresh')
const { describeUpdateState } = await import('../external-calendar/ics/relative-time')

let db: ReturnType<typeof openNodeDriver>
beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
})
afterEach(() => db.close())

const URL1 = 'https://calendar.example.com/private/SECRETTOKEN-one/basic.ics'
const URL2 = 'https://school.example.org/feed.ics'

async function seed(d: Driver, prefix = ''): Promise<void> {
  const id = (s: string) => `${prefix}${s}`
  await d.run(`INSERT INTO households (id, name, timezone) VALUES (?, 'Home', 'America/Denver')`, [id('h1')])
  await d.run(`INSERT INTO members (id, household_id, name, role, color) VALUES (?, ?, 'Ann', 'admin', '#f00'), (?, ?, 'Bo', 'child', '#0f0')`, [id('m1'), id('h1'), id('m2'), id('h1')])
  await d.run(
    `INSERT INTO ics_subscriptions (id, household_id, url, name, color, member_ids, enabled, created_at, updated_at)
     VALUES (?, ?, ?, 'Family cal', '#10B981', ?, 1, '2026-12-01T00:00:00.000Z', '2026-12-02T00:00:00.000Z'),
            (?, ?, ?, 'School "quoted" é', '#EF4444', '[]', 0, '2026-12-03T00:00:00.000Z', '2026-12-03T00:00:00.000Z')`,
    [id('s1'), id('h1'), URL1, JSON.stringify([id('m1'), id('m2')]), id('s2'), id('h1'), URL2]
  )
  await d.run(
    `INSERT INTO ics_feed_cache (subscription_id, body, fetched_at, etag, last_modified, last_success_at) VALUES (?, 'BEGIN:VCALENDAR', '2026-12-10T12:00:00.000Z', '"e1"', 'Wed, 02 Dec 2026 10:00:00 GMT', '2026-12-10T12:00:00.000Z')`,
    [id('s1')]
  )
  await d.run(`INSERT INTO ics_feed_cache (subscription_id, last_error) VALUES (?, 'not found')`, [id('s2')])
}

const subs = (d: Driver) => d.all('SELECT * FROM ics_subscriptions ORDER BY id')
const cacheCount = async (d: Driver) => (await d.get<{ n: number }>('SELECT count(*) AS n FROM ics_feed_cache'))!.n

describe('R4.5 the backup format is 8 and carries subscriptions', () => {
  it('exports every subscription column, and no cached feed', async () => {
    await seed(db)
    const backup = await exportJson(db)
    // v9 (task scheduling) came after: the format carries subscriptions from 8 on.
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(8)
    expect(backup).toMatchObject({ format: BACKUP_FORMAT, schemaVersion: SCHEMA_VERSION })
    expect(BACKUP_TABLES).toContain('ics_subscriptions')
    expect(Object.keys(backup.tables)).not.toContain('ics_feed_cache')
    expect(JSON.stringify(backup)).not.toContain('BEGIN:VCALENDAR')
    const rows = backup.tables.ics_subscriptions!
    expect(rows).toHaveLength(2)
    expect(rows.find((r) => r.id === 's1')).toMatchObject({ url: URL1, name: 'Family cal', color: '#10B981', member_ids: '["m1","m2"]', enabled: 1 })
    for (const row of rows) for (const col of ['etag', 'last_modified', 'last_success_at', 'last_error']) expect(row, col).not.toHaveProperty(col)
  })

  it('round-trips exactly into a database that holds other data, and passes the pre-share check', async () => {
    await seed(db)
    const before = await subs(db)
    const exported = await exportBackup(db)
    const text = JSON.stringify(exported.backup)
    await expect(assertRestorable(db, exported, text)).resolves.toBeUndefined()

    const other = openNodeDriver()
    try {
      await runMigrations(other)
      await seed(other, 'x-')
      const { counts } = await importBackup(other, text)
      expect(counts.ics_subscriptions).toBe(2)
      expect(await subs(other)).toEqual(before)
      expect(await other.all('PRAGMA foreign_key_check')).toEqual([])
    } finally {
      other.close()
    }
  })

  it('R4.8 / R4.9 a restore leaves no cached feed behind and the restored subscriptions have none', async () => {
    await seed(db)
    const text = JSON.stringify(await exportJson(db))
    const other = openNodeDriver()
    try {
      await runMigrations(other)
      await seed(other, 'x-')
      expect(await cacheCount(other)).toBe(2)
      await importBackup(other, text)
      expect(await cacheCount(other)).toBe(0)
      expect(await other.get(`SELECT count(*) AS n FROM ics_subscriptions WHERE id LIKE 'x-%'`)).toEqual({ n: 0 })
    } finally {
      other.close()
    }
  })

  it('F4 R4.9 after a restore every subscription is stale, shows "Not updated yet" and has no validators, even if the old device had fetched it', async () => {
    await seed(db) // s1 was fetched, s2 failed, on this "old" device
    const text = JSON.stringify(await exportJson(db))
    const other = openNodeDriver()
    try {
      await runMigrations(other)
      await importBackup(other, text)
      const repo = createIcsSubscriptionsRepo(other)
      const now = new Date('2026-12-10T12:01:00.000Z') // one minute after the old device's last success
      for (const sub of await repo.list('h1')) {
        expect(sub).toMatchObject({ etag: null, last_modified: null, last_success_at: null, last_error: null, fetched_at: null })
        expect(isStale(sub.last_success_at, now)).toBe(true)
        expect(describeUpdateState(sub, now)).toEqual({ kind: 'never', text: 'Not updated yet', detail: null })
        expect(await repo.loadCache(sub.id)).toBeNull()
      }
    } finally {
      other.close()
    }
  })

  it('F4 restoring sends no change for the fetch state of the subscriptions it replaces', async () => {
    await seed(db)
    const text = JSON.stringify(await exportJson(db))
    const other = openNodeDriver()
    try {
      await runMigrations(other)
      await importBackup(other, text)
      await other.run('DELETE FROM change_log')
      const repo = createIcsSubscriptionsRepo(other)
      await repo.saveSuccess('s1', { feed: { body: 'BEGIN:VCALENDAR', etag: null, lastModified: null }, at: '2026-12-11T00:00:00.000Z' })
      await repo.saveError('s2', 'down')
      expect(await other.get('SELECT count(*) AS n FROM change_log')).toEqual({ n: 0 })
    } finally {
      other.close()
    }
  })

  it('R4.8 erase all removes subscriptions and their cached feeds', async () => {
    await seed(db)
    await eraseAll(db)
    expect(await subs(db)).toEqual([])
    expect(await cacheCount(db)).toBe(0)
  })

  it('a member id in a subscription that is not in the backup is allowed (the filter treats it as unassigned)', async () => {
    await seed(db)
    const backup = await exportJson(db)
    backup.tables.ics_subscriptions![0].member_ids = '["removed-member"]'
    await expect(importBackup(db, JSON.stringify(backup))).resolves.toBeTruthy()
  })
})

describe('R4.6 restoring older backups', () => {
  it('BACKUP_UPGRADES[8] exists and changes nothing', () => {
    expect(typeof BACKUP_UPGRADES[8]).toBe('function')
    const tables = { households: [{ id: 'h' }], members: [] }
    expect(BACKUP_UPGRADES[8](tables)).toEqual(tables)
  })

  async function oldBackup(build: (d: Driver) => Promise<void>, version: number) {
    const old = openNodeDriver()
    try {
      await build(old)
      await old.exec(`
        INSERT INTO households (id, name) VALUES ('h9', 'From the backup');
        INSERT INTO members (id, household_id, name, role, color) VALUES ('mom', 'h9', 'Mom', 'admin', '#f00');
      `)
      const tables: Record<string, unknown[]> = {}
      for (const t of ['households', 'members']) tables[t] = await old.all(`SELECT * FROM "${t}" ORDER BY rowid`)
      return { format: BACKUP_FORMAT, schemaVersion: version, appVersion: '1.0.0', exportedAt: '2026-12-01T00:00:00.000Z', tables }
    } finally {
      old.close()
    }
  }

  for (const [version, build] of [
    [7, buildShippedV7],
    [6, buildShippedV6],
    [5, buildShippedV5],
    [4, buildShippedV4],
    [3, buildShippedV3],
    [2, buildShippedV2],
    [1, buildShippedV1],
  ] as const) {
    it(`a shipped v${version} backup restores with no subscriptions, and replaces any the device had`, async () => {
      const backup = await oldBackup(build, version)
      await seed(db, 'x-')
      expect(await subs(db)).toHaveLength(2)
      const { counts } = await importBackup(db, JSON.stringify(backup))
      expect(counts.households).toBe(1)
      expect(await subs(db)).toEqual([])
      expect(await cacheCount(db)).toBe(0)
      expect(await db.all('PRAGMA foreign_key_check')).toEqual([])
    })
  }
})

describe('R4.5 validating subscription rows', () => {
  const text = async (edit: (rows: Record<string, unknown>[]) => void) => {
    await seed(db)
    const backup = await exportJson(db)
    edit(backup.tables.ics_subscriptions as unknown as Record<string, unknown>[])
    return JSON.stringify(backup)
  }
  const unchanged = async (run: () => Promise<unknown>) => {
    const before = await subs(db)
    await run()
    expect(await subs(db)).toEqual(before)
  }

  it.each([
    ['an http address', (r: Record<string, unknown>[]) => (r[0].url = 'http://example.com/c.ics'), /calendar subscription has an invalid address/],
    ['an address that is not text', (r: Record<string, unknown>[]) => (r[0].url = 5), /ics_subscriptions\.url must be text/],
    ['a NUL in the address', (r: Record<string, unknown>[]) => (r[0].url = 'https://example.com/\u0000'), /ics_subscriptions\.url contains a NUL character/],
    ['members that are not a list', (r: Record<string, unknown>[]) => (r[0].member_ids = '{"a":1}'), /calendar subscription has invalid members/],
    ['members that are not text ids', (r: Record<string, unknown>[]) => (r[0].member_ids = '[1,2]'), /calendar subscription has invalid members/],
    ['unreadable members', (r: Record<string, unknown>[]) => (r[0].member_ids = 'oops'), /calendar subscription has invalid members/],
    ['an unreadable colour', (r: Record<string, unknown>[]) => (r[0].color = 'red'), /calendar subscription has an invalid colour/],
    ['an empty name', (r: Record<string, unknown>[]) => (r[0].name = ''), /calendar subscription has an invalid name/],
  ])('refuses %s and changes nothing', async (_l, edit, message) => {
    const body = await text(edit)
    await unchanged(async () => {
      await expect(importBackup(db, body)).rejects.toThrow(message)
    })
  })

  it('strips a NUL from the name instead of refusing the backup', async () => {
    const body = await text((r) => (r[0].name = 'Fam\u0000ily'))
    await importBackup(db, body)
    expect(await db.get(`SELECT name FROM ics_subscriptions WHERE id = 's1'`)).toEqual({ name: 'Family' })
  })

  it('refuses more than 20 subscriptions', async () => {
    const body = await text((r) => {
      for (let i = 0; i < 21; i++) r.push({ ...r[0], id: `extra-${i}`, url: `https://example.com/${i}.ics` })
    })
    await expect(validateBackup(db, body)).rejects.toThrow(/too many calendar subscriptions/)
  })

  it('refuses a subscription for a household that is not in the backup', async () => {
    const body = await text((r) => (r[0].household_id = 'nobody'))
    await unchanged(async () => {
      await expect(importBackup(db, body)).rejects.toThrow()
    })
  })

  it('restores a backup that holds no subscriptions table at all (a v8 backup from before any were added)', async () => {
    await seed(db)
    const backup = await exportJson(db)
    delete backup.tables.ics_subscriptions
    await importBackup(db, JSON.stringify(backup))
    expect(await subs(db)).toEqual([])
  })
})

describe('the error type', () => {
  it('refusals are BackupErrors', async () => {
    await seed(db)
    const backup = await exportJson(db)
    backup.tables.ics_subscriptions![0].url = 'http://example.com/c.ics'
    const err = await importBackup(db, JSON.stringify(backup)).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(BackupError)
  })
})
