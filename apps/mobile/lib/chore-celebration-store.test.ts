/**
 * The celebration setting (issue #525) and the days of the large ones: of this device, never synced. A backup carries
 * the setting and not the days.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from './db/migrations'
import { openNodeDriver } from './db/testing/node-driver'

const secure = vi.hoisted(() => ({ store: new Map<string, string>() }))
vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async (k: string) => void secure.store.delete(k),
  getItemAsync: async (k: string) => secure.store.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => void secure.store.set(k, v),
}))

const { BACKUP_KV_KEYS, eraseAll } = await import('./db/backup')
const { KV_KEYS } = await import('./db/kv')
const { forgetShownDay, loadCelebrationLevel, loadShownDays, saveCelebrationLevel, saveShownDay } = await import('./chore-celebration-store')

let db: ReturnType<typeof openNodeDriver>
beforeEach(async () => {
  secure.store.clear()
  db = openNodeDriver()
  await runMigrations(db)
})
afterEach(() => db.close())

describe('the store', () => {
  it('keeps the setting, and each person’s newest day', async () => {
    expect([await loadCelebrationLevel(db), await loadShownDays(db)]).toEqual(['all', {}])
    await saveCelebrationLevel(db, 'small')
    await saveShownDay(db, 'mia', '2026-12-01')
    await saveShownDay(db, 'ann', '2026-12-01')
    await saveShownDay(db, 'mia', '2026-12-02')
    expect(await loadCelebrationLevel(db)).toBe('small')
    expect(await loadShownDays(db)).toEqual({ mia: '2026-12-02', ann: '2026-12-01' })
    // Nothing for household sync to send.
    expect(await db.all(`SELECT * FROM change_log WHERE table_name = 'kv'`)).toEqual([])
  })

  it('forgets a day that was not used up after all, and no other', async () => {
    await saveShownDay(db, 'mia', '2026-12-02')
    await saveShownDay(db, 'ann', '2026-12-02')
    await forgetShownDay(db, 'mia', '2026-12-01')
    expect(Object.keys(await loadShownDays(db))).toEqual(['mia', 'ann'])
    await forgetShownDay(db, 'mia', '2026-12-02')
    expect(await loadShownDays(db)).toEqual({ ann: '2026-12-02' })
  })

  it('a backup carries the setting only, and Erase all data removes both', async () => {
    expect([...BACKUP_KV_KEYS]).toContain(KV_KEYS.celebrationLevel)
    expect([...BACKUP_KV_KEYS]).not.toContain(KV_KEYS.celebrationShown)
    await saveCelebrationLevel(db, 'off')
    await saveShownDay(db, 'mia', '2026-12-01')
    await eraseAll(db)
    expect([await loadCelebrationLevel(db), await loadShownDays(db)]).toEqual(['all', {}])
  })
})
