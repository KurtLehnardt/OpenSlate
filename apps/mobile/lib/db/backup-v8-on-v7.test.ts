/**
 * A v8 backup (task scheduling columns and task_completions.status) restored
 * on an app that only knows v7. The guard in validateBackup (schemaVersion >
 * SCHEMA_VERSION) is the same code v7 shipped with; here SCHEMA_VERSION and
 * MIGRATIONS are cut back to v7 and the database is the shipped v7 schema, so
 * this is the situation on an iPad that has not updated yet.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openNodeDriver } from './testing/node-driver'
import { buildShippedV7 } from './testing/v1-fixture'

vi.mock('react-native-get-random-values', () => ({}))
vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => undefined,
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
}))
vi.mock('./migrations', async (importOriginal) => {
  const real = await importOriginal<typeof import('./migrations')>()
  return { ...real, MIGRATIONS: real.MIGRATIONS.filter((m) => m.v <= 7), SCHEMA_VERSION: 7 }
})

const { BackupError, importBackup, validateBackup } = await import('./backup')
const { SCHEMA_VERSION } = await import('./migrations')

let db: ReturnType<typeof openNodeDriver>
beforeEach(async () => {
  db = openNodeDriver()
  await buildShippedV7(db)
  await db.exec(`
    INSERT INTO households (id, name) VALUES ('h1', 'On this iPad');
    INSERT INTO members (id, household_id, name, role, color) VALUES ('m1', 'h1', 'Ann', 'admin', '#f00');
    INSERT INTO tasks (id, household_id, title) VALUES ('t1', 'h1', 'Dishes');
    INSERT INTO task_completions (id, task_id, member_id, stars_earned) VALUES ('c0', 't1', 'm1', 1);
  `)
})
afterEach(() => db.close())

/** What a v8 app writes: the scheduling columns on every task and a status on every completion. */
const V8_BACKUP = {
  format: 'openslate-backup',
  schemaVersion: 8,
  appVersion: '1.8.0',
  exportedAt: '2026-12-19T00:00:00.000Z',
  tables: {
    households: [{ id: 'h9', name: 'From the backup' }],
    members: [{ id: 'bo', household_id: 'h9', name: 'Bo', role: 'child', color: '#0f0' }],
    tasks: [
      {
        id: 't9',
        household_id: 'h9',
        title: 'Brush teeth',
        star_value: 1,
        time_block: 'morning',
        due_date: '2026-12-01',
        due_time: null,
        end_date: null,
        repeat_mode: 'schedule',
        repeat_every_days: null,
        schedule_from: null,
      },
    ],
    task_completions: [{ id: 'c9', task_id: 't9', member_id: 'bo', stars_earned: 0, completed_by: 'bo', status: 'skipped' }],
  },
}

describe('a v8 backup on a v7 app', () => {
  it('is refused with the update message before anything is read into the database', async () => {
    expect(SCHEMA_VERSION).toBe(7)
    const dump = async () => ({
      tasks: await db.all('SELECT * FROM tasks'),
      completions: await db.all('SELECT * FROM task_completions'),
      log: await db.all('SELECT * FROM change_log'),
    })
    const before = await dump()
    for (const run of [() => validateBackup(db, JSON.stringify(V8_BACKUP)), () => importBackup(db, JSON.stringify(V8_BACKUP))]) {
      const err = await run().catch((e: unknown) => e)
      expect(err).toBeInstanceOf(BackupError)
      expect((err as Error).message).toBe(
        'This backup was made by a newer version of OpenSlate (data version 8; this app supports up to 7). ' +
          'Update the app, then restore again.'
      )
    }
    expect(await dump()).toEqual(before)
  })

  it('a v7 app would otherwise refuse the unknown columns too (second line of defence)', async () => {
    const relabelled = { ...V8_BACKUP, schemaVersion: 7 }
    await expect(validateBackup(db, relabelled)).rejects.toThrow(/unknown column "(time_block|status)"/)
  })
})
