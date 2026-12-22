/**
 * A v11 backup restored on an app that only knows v10. v11 (meal planner
 * depth) added meal columns and meal_series, which a v10 app could not hold,
 * and every migration bumps the backup format: an older app refuses a format
 * 11 backup with the update message, as it refuses every newer backup. The
 * guard in validateBackup (schemaVersion > SCHEMA_VERSION) is the same code v10
 * shipped with; here SCHEMA_VERSION, MIGRATIONS and the synced tables are cut
 * back to v10 and the database is the shipped v10 schema, so this is the
 * situation on an iPad that has not updated yet.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openNodeDriver } from './testing/node-driver'
import { buildShippedV10 } from './testing/v1-fixture'

vi.mock('react-native-get-random-values', () => ({}))
vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => undefined,
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
}))
vi.mock('./migrations', async (importOriginal) => {
  const real = await importOriginal<typeof import('./migrations')>()
  return {
    ...real,
    MIGRATIONS: real.MIGRATIONS.filter((m) => m.v <= 10),
    SCHEMA_VERSION: 10,
    SYNCED_TABLES: real.SYNCED_TABLES.filter((t) => t !== 'meal_series'),
  }
})

const { BACKUP_TABLES, BackupError, importBackup, validateBackup } = await import('./backup')
const { SCHEMA_VERSION } = await import('./migrations')

let db: ReturnType<typeof openNodeDriver>
beforeEach(async () => {
  db = openNodeDriver()
  await buildShippedV10(db)
  await db.exec(`
    INSERT INTO households (id, name) VALUES ('h1', 'On this iPad');
    INSERT INTO members (id, household_id, name, role, color) VALUES ('m1', 'h1', 'Ann', 'admin', '#f00');
    INSERT INTO meals (id, household_id, date, meal_type, title) VALUES ('ml1', 'h1', '2026-12-01', 'dinner', 'Chili');
  `)
})
afterEach(() => db.close())

/** What a v11 app writes: meals with dishes and members, and repeating meals. */
const V11_BACKUP = {
  format: 'openslate-backup',
  schemaVersion: 11,
  appVersion: '1.10.0',
  exportedAt: '2026-12-22T00:00:00.000Z',
  tables: {
    households: [{ id: 'h9', name: 'From the backup' }],
    members: [{ id: 'bo', household_id: 'h9', name: 'Bo', role: 'child', color: '#0f0' }],
    meals: [
      {
        id: 'ml9',
        household_id: 'h9',
        date: '2026-12-08',
        meal_type: 'dinner',
        title: 'Tacos',
        recipe_id: null,
        extra_dishes: '[{"id":"d2","title":"Rice","recipe_id":null}]',
        first_dish_id: null,
        member_ids: '["bo"]',
      },
    ],
    meal_series: [
      { id: 'ms9', household_id: 'h9', meal_type: 'dinner', title: 'Taco night', recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=TU', start_date: '2026-12-08' },
    ],
  },
}

describe('a v11 backup on a v10 app', () => {
  it('is refused with the update message before anything is read into the database', async () => {
    expect(SCHEMA_VERSION).toBe(10)
    expect(BACKUP_TABLES).not.toContain('meal_series')
    const dump = async () => ({
      meals: await db.all('SELECT * FROM meals'),
      members: await db.all('SELECT * FROM members'),
      log: await db.all('SELECT * FROM change_log'),
    })
    const before = await dump()
    for (const run of [() => validateBackup(db, JSON.stringify(V11_BACKUP)), () => importBackup(db, JSON.stringify(V11_BACKUP))]) {
      const err = await run().catch((e: unknown) => e)
      expect(err).toBeInstanceOf(BackupError)
      expect((err as Error).message).toBe(
        'This backup was made by a newer version of OpenSlate (data version 11; this app supports up to 10). ' +
          'Update the app, then restore again.'
      )
    }
    expect(await dump()).toEqual(before)
  })

  it('relabelled 10, its v11 content is refused as damaged, never half restored', async () => {
    const before = await db.all('SELECT * FROM meals')
    const err = await importBackup(db, JSON.stringify({ ...V11_BACKUP, schemaVersion: 10 })).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(BackupError)
    expect((err as Error).message).toMatch(/This backup is damaged: (unknown table "meal_series"|unknown column "extra_dishes" in meals)/)
    expect(await db.all('SELECT * FROM meals')).toEqual(before)
  })
})
