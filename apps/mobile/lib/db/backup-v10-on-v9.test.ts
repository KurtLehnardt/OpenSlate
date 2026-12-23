/**
 * A v10 backup restored on an app that only knows v9. v10 (household sync)
 * changed no backed-up table, but every migration bumps the backup format, so
 * an older app refuses a v10 backup with the update message, as it refuses
 * every newer backup. The guard in validateBackup (schemaVersion >
 * SCHEMA_VERSION) is the same code v9 shipped with; here SCHEMA_VERSION and
 * MIGRATIONS are cut back to v9 and the database is the v9 schema, so this is
 * the situation on an iPad that has not updated yet.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openNodeDriver } from './testing/node-driver'
import { buildShippedV9 } from './testing/v1-fixture'

vi.mock('react-native-get-random-values', () => ({}))
vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => undefined,
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
}))
vi.mock('./migrations', async (importOriginal) => {
  const real = await importOriginal<typeof import('./migrations')>()
  // A v9 app: no v10 or later step, and none of the synced tables later steps added (meal_series, v11).
  return {
    ...real,
    MIGRATIONS: real.MIGRATIONS.filter((m) => m.v <= 9),
    SCHEMA_VERSION: 9,
    SYNCED_TABLES: real.SYNCED_TABLES.filter((t) => t !== 'meal_series'),
  }
})

const { BackupError, importBackup, validateBackup } = await import('./backup')
const { SCHEMA_VERSION } = await import('./migrations')

let db: ReturnType<typeof openNodeDriver>
beforeEach(async () => {
  db = openNodeDriver()
  await buildShippedV9(db)
  await db.exec(`
    INSERT INTO households (id, name) VALUES ('h1', 'On this iPad');
    INSERT INTO members (id, household_id, name, role, color) VALUES ('m1', 'h1', 'Ann', 'admin', '#f00');
    INSERT INTO lists (id, household_id, name) VALUES ('l1', 'h1', 'Groceries');
  `)
})
afterEach(() => db.close())

/** What a v10 app writes: the same tables as v9 (the sync tables never travel), labelled 10. */
const V10_BACKUP = {
  format: 'openslate-backup',
  schemaVersion: 10,
  appVersion: '1.9.0',
  exportedAt: '2026-12-21T00:00:00.000Z',
  tables: {
    households: [{ id: 'h9', name: 'From the backup' }],
    members: [{ id: 'bo', household_id: 'h9', name: 'Bo', role: 'child', color: '#0f0' }],
    lists: [{ id: 'l9', household_id: 'h9', name: 'Hardware', list_type: 'shopping' }],
  },
}

describe('a v10 backup on a v9 app', () => {
  it('is refused with the update message before anything is read into the database', async () => {
    expect(SCHEMA_VERSION).toBe(9)
    const dump = async () => ({
      lists: await db.all('SELECT * FROM lists'),
      members: await db.all('SELECT * FROM members'),
      log: await db.all('SELECT * FROM change_log'),
    })
    const before = await dump()
    for (const run of [() => validateBackup(db, JSON.stringify(V10_BACKUP)), () => importBackup(db, JSON.stringify(V10_BACKUP))]) {
      const err = await run().catch((e: unknown) => e)
      expect(err).toBeInstanceOf(BackupError)
      expect((err as Error).message).toBe(
        'This backup was made by a newer version of OpenSlate (data version 10; this app supports up to 9). ' +
          'Update the app, then restore again.'
      )
    }
    expect(await dump()).toEqual(before)
  })

  it('relabelled 9, the same content restores (v10 changed no backed-up table)', async () => {
    const relabelled = { ...V10_BACKUP, schemaVersion: 9 }
    await importBackup(db, relabelled)
    expect(await db.all('SELECT id, name FROM lists')).toEqual([{ id: 'l9', name: 'Hardware' }])
  })
})
