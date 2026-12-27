/**
 * The tile switches (docs/specs/today-screen.md 6): kv 'today.tiles'. A missing field means on. They go into backups,
 * unlike 'today.device', and are never synced.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from '../db/migrations'
import { openNodeDriver } from '../db/testing/node-driver'
import { parseTodayTiles, tileOn } from './settings'

vi.mock('expo-secure-store', () => ({ deleteItemAsync: async () => {}, getItemAsync: async () => null, setItemAsync: async () => {} }))

const { KV_KEYS, kvGet, kvSet } = await import('../db/kv')
const { BACKUP_KV_KEYS, exportJson, importBackup } = await import('../db/backup')
const { createRepos } = await import('../db/repos')
const { completeOnboarding } = await import('../onboarding/setup')
const { loadTodayTiles, saveTodaySettings, saveTodayTile } = await import('./store')

let db: ReturnType<typeof openNodeDriver>
beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
  await completeOnboarding(createRepos(db), db, { householdName: 'Home', timezone: 'America/New_York', members: [{ name: 'Ann', role: 'admin', color: '#EC4899' }] })
})
afterEach(() => db.close())

const OFF = '{"dinner":false,"groceries":false}'

describe('today.tiles', () => {
  it('a household that never chose has every tile on, and reading stores nothing', async () => {
    const tiles = await loadTodayTiles(db)
    expect(tiles).toEqual({})
    for (const name of ['dinner', 'chores', 'groceries', 'countdowns'] as const) expect(tileOn(tiles, name)).toBe(true)
    expect(await kvGet(db, KV_KEYS.todayTiles)).toBeNull()
  })

  it('each switch is stored beside the others', async () => {
    await saveTodayTile(db, 'dinner', false)
    await saveTodayTile(db, 'groceries', false)
    expect(await kvGet(db, 'today.tiles')).toBe(OFF)
    await saveTodayTile(db, 'dinner', true)
    const tiles = await loadTodayTiles(db)
    expect([tileOn(tiles, 'dinner'), tileOn(tiles, 'groceries'), tileOn(tiles, 'chores')]).toEqual([true, false, true])
  })

  it('two switches tapped at once both stay', async () => {
    await Promise.all([saveTodayTile(db, 'dinner', false), saveTodayTile(db, 'groceries', false)])
    expect(await kvGet(db, 'today.tiles')).toBe(OFF)
  })

  it('a damaged value, or a damaged field, counts as on; an unknown tile name is ignored', () => {
    for (const raw of [null, undefined, '', 'yes', '{', 'null', 'true', '0', '[]', '[false]', '"dinner"', '{}', '{"dinner":"false"}', '{"dinner":0}', '{"dinner":null}']) {
      expect(parseTodayTiles(raw), String(raw)).toEqual({})
    }
    expect(parseTodayTiles('{"dinner":1,"groceries":false,"photos":false,"__proto__":false,"constructor":false}')).toEqual({ groceries: false })
  })

  it('goes into a backup and comes back with a restore', async () => {
    expect(BACKUP_KV_KEYS).toContain('today.tiles')
    await kvSet(db, KV_KEYS.todayTiles, OFF)
    const backup = await exportJson(db)
    expect(backup.tables.kv).toContainEqual({ key: 'today.tiles', value: OFF })
    await kvSet(db, KV_KEYS.todayTiles, '{"countdowns":false}')
    await importBackup(db, JSON.stringify(backup))
    expect(await kvGet(db, KV_KEYS.todayTiles)).toBe(OFF)
  })

  it("an older backup without it restores to every tile on, and this device's Today switch stays", async () => {
    const old = await exportJson(db)
    expect(old.tables.kv!.map((r) => r.key)).not.toContain('today.tiles')
    await kvSet(db, KV_KEYS.todayTiles, OFF)
    await saveTodaySettings(db, { show: true })
    await importBackup(db, JSON.stringify(old))
    expect(await loadTodayTiles(db)).toEqual({})
    expect(await kvGet(db, KV_KEYS.todayDevice)).toBe('{"show":true}')
  })

  it('a damaged value in a backup restores without an error and reads as on', async () => {
    const backup = await exportJson(db)
    for (const value of ['not json', '[1]', null]) {
      backup.tables.kv = [...backup.tables.kv!.filter((r) => r.key !== 'today.tiles'), { key: 'today.tiles', value }]
      await importBackup(db, JSON.stringify(backup))
      expect(await loadTodayTiles(db), String(value)).toEqual({})
    }
  })

  it('"Show Today" is not in a backup, and no switch is logged for sync', async () => {
    const changes = () => db.all('SELECT * FROM change_log')
    const before = await changes()
    await saveTodaySettings(db, { show: true })
    await saveTodayTile(db, 'dinner', false)
    expect(await changes()).toEqual(before)
    const backup = await exportJson(db)
    expect(backup.tables.kv!.map((r) => r.key)).not.toContain('today.device')
  })
})
