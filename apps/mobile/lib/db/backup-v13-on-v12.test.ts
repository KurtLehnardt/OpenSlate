/**
 * A v13 backup restored on an app that only knows v12. v13 (task pictures)
 * added tasks.icon, events.countdown and lists.color, which a v12 app could not
 * hold, so an older app refuses a format 13 backup with the update message, as
 * it refuses every newer backup. SCHEMA_VERSION and MIGRATIONS are cut back to
 * v12 and the database is the shipped v12 schema: an iPad not updated yet.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openNodeDriver } from './testing/node-driver'
import { buildShippedV12 } from './testing/v1-fixture'

vi.mock('react-native-get-random-values', () => ({}))
vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => undefined,
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
}))
vi.mock('./migrations', async (importOriginal) => {
  const real = await importOriginal<typeof import('./migrations')>()
  return { ...real, MIGRATIONS: real.MIGRATIONS.filter((m) => m.v <= 12), SCHEMA_VERSION: 12 }
})

const { BackupError, importBackup, validateBackup } = await import('./backup')

let db: ReturnType<typeof openNodeDriver>
beforeEach(async () => {
  db = openNodeDriver()
  await buildShippedV12(db)
  await db.exec(`
    INSERT INTO households (id, name) VALUES ('h1', 'On this iPad');
    INSERT INTO members (id, household_id, name, role, color) VALUES ('m1', 'h1', 'Ann', 'admin', '#f00');
    INSERT INTO tasks (id, household_id, title) VALUES ('t1', 'h1', 'Dishes');
  `)
})
afterEach(() => db.close())

const V13_BACKUP = {
  format: 'openslate-backup',
  schemaVersion: 13,
  appVersion: '1.12.0',
  exportedAt: '2026-12-26T00:00:00.000Z',
  tables: {
    households: [{ id: 'h9', name: 'From the backup' }],
    tasks: [{ id: 't9', household_id: 'h9', title: 'Brush teeth', icon: '🦷' }],
  },
}

describe('a v13 backup on a v12 app', () => {
  it('is refused with the update message, and nothing changes', async () => {
    const dump = async () => ({ tasks: await db.all('SELECT * FROM tasks'), log: await db.all('SELECT * FROM change_log') })
    const before = await dump()
    for (const run of [() => validateBackup(db, JSON.stringify(V13_BACKUP)), () => importBackup(db, JSON.stringify(V13_BACKUP))]) {
      const err = await run().catch((e: unknown) => e)
      expect(err).toBeInstanceOf(BackupError)
      expect((err as Error).message).toBe(
        'This backup was made by a newer version of OpenSlate (data version 13; this app supports up to 12). ' +
          'Update the app, then restore again.'
      )
    }
    expect(await dump()).toEqual(before)
  })

  it('relabelled 12, its picture is refused as damaged, never half restored', async () => {
    const before = await db.all('SELECT * FROM tasks')
    await expect(importBackup(db, JSON.stringify({ ...V13_BACKUP, schemaVersion: 12 }))).rejects.toThrow(/This backup is damaged: unknown column "icon" in tasks/)
    expect(await db.all('SELECT * FROM tasks')).toEqual(before)
  })
})
