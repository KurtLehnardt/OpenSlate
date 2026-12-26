/**
 * A v14 backup restored on an app that only knows v13. v14 (list sections)
 * added list_items.is_section and section_id, which a v13 app could not hold, so
 * an older app refuses a format 14 backup with the update message, as it refuses
 * every newer backup. SCHEMA_VERSION and MIGRATIONS are cut back to v13 and the
 * database is the shipped v13 schema: an iPad not updated yet.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openNodeDriver } from './testing/node-driver'
import { buildShippedV13 } from './testing/v1-fixture'

vi.mock('react-native-get-random-values', () => ({}))
vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => undefined,
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
}))
vi.mock('./migrations', async (importOriginal) => {
  const real = await importOriginal<typeof import('./migrations')>()
  return { ...real, MIGRATIONS: real.MIGRATIONS.filter((m) => m.v <= 13), SCHEMA_VERSION: 13 }
})

const { importBackup } = await import('./backup')

let db: ReturnType<typeof openNodeDriver>
beforeEach(async () => {
  db = openNodeDriver()
  await buildShippedV13(db)
  await db.exec(`
    INSERT INTO households (id, name) VALUES ('h1', 'On this iPad');
    INSERT INTO lists (id, household_id, name) VALUES ('l1', 'h1', 'Food');
    INSERT INTO list_items (id, list_id, text) VALUES ('li1', 'l1', 'Milk');
  `)
})
afterEach(() => db.close())

const V14_BACKUP = {
  format: 'openslate-backup',
  schemaVersion: 14,
  appVersion: '1.13.0',
  exportedAt: '2026-12-26T00:00:00.000Z',
  tables: {
    households: [{ id: 'h9', name: 'From the backup' }],
    lists: [{ id: 'l9', household_id: 'h9', name: 'Groceries' }],
    list_items: [{ id: 's9', list_id: 'l9', text: 'Dairy', is_section: 1, section_id: null }],
  },
}

describe('a v14 backup on a v13 app', () => {
  it('is refused with the update message; relabelled 13 it is refused as damaged; nothing changes', async () => {
    const dump = async () => ({ items: await db.all('SELECT * FROM list_items'), log: await db.all('SELECT * FROM change_log') })
    const before = await dump()
    await expect(importBackup(db, JSON.stringify(V14_BACKUP))).rejects.toThrow(
      'This backup was made by a newer version of OpenSlate (data version 14; this app supports up to 13). Update the app, then restore again.'
    )
    await expect(importBackup(db, JSON.stringify({ ...V14_BACKUP, schemaVersion: 13 }))).rejects.toThrow(/This backup is damaged: unknown column "is_section" in list_items/)
    expect(await dump()).toEqual(before)
  })
})
