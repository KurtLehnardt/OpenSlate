import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from '../db/migrations'
import { openNodeDriver } from '../db/testing/node-driver'

vi.mock('expo-secure-store', () => ({ deleteItemAsync: async () => {}, getItemAsync: async () => null, setItemAsync: async () => {} }))

const { KV_KEYS, kvSet } = await import('../db/kv')
const { exportJson, importBackup } = await import('../db/backup')
const { createRepos } = await import('../db/repos')
const { completeOnboarding } = await import('../onboarding/setup')
const { clearDismissed, dismissedOn, loadIdeaSettings, saveDismissed, saveIdeasEnabled, saveNeverSuggest } = await import('./store')

let db: ReturnType<typeof openNodeDriver>
beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
})
afterEach(() => db.close())

describe('the settings of the recipe ideas', () => {
  it('suggest meals unless somebody turned it off', async () => {
    expect(await loadIdeaSettings(db)).toEqual({ enabled: true, never: [], dismissed: {} })
    await saveIdeasEnabled(db, false)
    expect((await loadIdeaSettings(db)).enabled).toBe(false)
    await saveIdeasEnabled(db, true)
    expect((await loadIdeaSettings(db)).enabled).toBe(true)
  })

  it('read a broken value as the default, and what is usable of a damaged one', async () => {
    for (const raw of ['', '{', 'null', '7', '"x"', '[1,null]']) {
      await kvSet(db, KV_KEYS.ideasNever, raw)
      await kvSet(db, KV_KEYS.ideasDismissed, raw)
      expect(await loadIdeaSettings(db), raw).toEqual({ enabled: true, never: [], dismissed: {} })
    }
    await kvSet(db, KV_KEYS.ideasNever, '["a",3,"b","a",""]')
    await kvSet(db, KV_KEYS.ideasDismissed, '{"a":"2026-12-01","b":true,"c":"soon"}')
    expect(await loadIdeaSettings(db)).toMatchObject({ never: ['a', 'b'], dismissed: { a: '2026-12-01' } })
  })

  it('keep both of two recipes that are put aside at once', async () => {
    await Promise.all([saveNeverSuggest(db, 'a', true), saveNeverSuggest(db, 'b', true)])
    await Promise.all([saveDismissed(db, 'c', '2026-12-01', '2026-12-01'), saveDismissed(db, 'd', '2026-12-02', '2026-12-01')])
    expect(await loadIdeaSettings(db)).toMatchObject({ never: ['a', 'b'], dismissed: { c: '2026-12-01', d: '2026-12-02' } })
    await saveNeverSuggest(db, 'a', false)
    expect((await loadIdeaSettings(db)).never).toEqual(['b'])
  })

  it('"Not tonight" ends with the day of the meal, and is then forgotten', async () => {
    await saveDismissed(db, 'a', '2026-12-01', '2026-12-01')
    await saveDismissed(db, 'b', '2026-12-02', '2026-12-01')
    const { dismissed } = await loadIdeaSettings(db)
    expect(dismissedOn(dismissed, '2026-12-01')).toEqual(['a', 'b'])
    expect(dismissedOn(dismissed, '2026-12-02')).toEqual(['b'])
    await saveDismissed(db, 'c', '2026-12-02', '2026-12-02')
    expect(Object.keys((await loadIdeaSettings(db)).dismissed)).toEqual(['b', 'c'])
    await clearDismissed(db)
    expect((await loadIdeaSettings(db)).dismissed).toEqual({})
  })

  it('a backup has the switch and the list, not what was put aside, and nothing is logged for sync', async () => {
    const input = { householdName: 'Home', timezone: 'UTC', members: [{ name: 'Admin', color: '#4F46E5', role: 'admin' as const }] }
    await completeOnboarding(createRepos(db), db, input, 'shared')
    await db.run('DELETE FROM change_log')
    await saveIdeasEnabled(db, false)
    await saveNeverSuggest(db, 'a', true)
    await saveDismissed(db, 'b', '2026-12-01', '2026-12-01')
    expect(await db.all('SELECT * FROM change_log')).toEqual([])
    const backup = JSON.parse(JSON.stringify(await exportJson(db, { appVersion: '1.0.0' })))
    expect(JSON.stringify(backup)).not.toContain(KV_KEYS.ideasDismissed)

    await saveIdeasEnabled(db, true)
    await saveNeverSuggest(db, 'a', false)
    await importBackup(db, backup)
    expect(await loadIdeaSettings(db)).toMatchObject({ enabled: false, never: ['a'] })
  })
})
