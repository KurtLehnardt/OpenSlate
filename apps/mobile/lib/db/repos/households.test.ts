import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ALL_TABLES, subscribe } from '../bus'
import { runMigrations } from '../migrations'
import { openNodeDriver } from '../testing/node-driver'


// kv.ts imports expo-secure-store (native); only KV_KEYS / kvGet / kvSet are used here.
vi.mock('expo-secure-store', () => ({ deleteItemAsync: async () => undefined }))

const { createRepos } = await import('./index')
const { HOUSEHOLD_KV_KEYS } = await import('./households')
const { KV_KEYS, kvGet, kvSet } = await import('../kv')
const { deviceTimeZone } = await import('../../wallclock')

let db: ReturnType<typeof openNodeDriver>
let repos: ReturnType<typeof createRepos>
let emitted: string[]
let unsubscribe: () => void

const flush = () => new Promise<void>((r) => setTimeout(r, 0))

beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
  repos = createRepos(db)
  await flush()
  emitted = []
  unsubscribe = subscribe((t) => emitted.push(t))
})
afterEach(() => {
  unsubscribe()
  db.close()
})

describe('households repo', () => {
  it('get is null before onboarding; create stores and returns the row', async () => {
    expect(await repos.households.get()).toBeNull()
    const h = await repos.households.create({ name: 'Home', timezone: 'Europe/Paris' })
    expect(h).toMatchObject({ name: 'Home', timezone: 'Europe/Paris', settings: {} })
    expect(h.id).toMatch(/^[0-9a-f-]{36}$/)
    expect(await repos.households.get()).toEqual(h)
    await flush()
    expect(emitted).toEqual(['households'])
  })

  it('create defaults timezone to the device zone, not the schema placeholder', async () => {
    const h = await repos.households.create({ name: 'Home' })
    expect(h.timezone).toBe(deviceTimeZone())
  })

  it('the singleton constraint rejects a second household', async () => {
    await repos.households.create({ name: 'Home' })
    await expect(repos.households.create({ name: 'Second' })).rejects.toThrow(/UNIQUE constraint failed: households.singleton/)
    expect(await db.get('SELECT count(*) AS n FROM households')).toEqual({ n: 1 })
  })

  it('update overwrites plain columns and returns the new record', async () => {
    await repos.households.create({ name: 'Home', timezone: 'UTC' })
    const h = await repos.households.update({ name: 'Cabin', timezone: 'America/Denver' })
    expect(h).toMatchObject({ name: 'Cabin', timezone: 'America/Denver' })
    expect(await repos.households.get()).toMatchObject({ name: 'Cabin', timezone: 'America/Denver' })
  })

  it('update and patchSettings resolve null when there is no household', async () => {
    expect(await repos.households.update({ name: 'X' })).toBeNull()
    expect(await repos.households.patchSettings({ a: 1 })).toBeNull()
  })

  it('patchSettings merges (nested too), keeps unmentioned keys, and null deletes a key', async () => {
    await repos.households.create({
      name: 'Home',
      settings: { default_event_duration: 60, theme: 'dark', week: { start: 'mon', show: true } },
    })
    const h = await repos.households.patchSettings({
      default_event_duration: 30,
      theme: null,
      week: { show: false },
      added: 'x',
    })
    expect(h?.settings).toEqual({ default_event_duration: 30, week: { start: 'mon', show: false }, added: 'x' })
    expect((await repos.households.get())?.settings).toEqual(h?.settings)
  })

  it('update({ settings }) merges instead of replacing, alongside plain columns', async () => {
    await repos.households.create({ name: 'Home', settings: { a: 1, b: 2 } })
    const h = await repos.households.update({ name: 'New', settings: { b: 3 } })
    expect(h).toMatchObject({ name: 'New', settings: { a: 1, b: 3 } })
  })

  it('update rejects a non-object settings value', async () => {
    await repos.households.create({ name: 'Home', settings: { a: 1 } })
    await expect(repos.households.update({ settings: [1, 2] })).rejects.toThrow(/settings must be an object/)
    expect((await repos.households.get())?.settings).toEqual({ a: 1 })
  })

  it('a no-op update writes nothing: no change_log row, no emit', async () => {
    await repos.households.create({ name: 'Home' })
    await flush()
    emitted.length = 0
    const before = await db.get<{ n: number }>('SELECT count(*) AS n FROM change_log')
    expect(await repos.households.update({})).toMatchObject({ name: 'Home' })
    await flush()
    expect(emitted).toEqual([])
    expect(await db.get('SELECT count(*) AS n FROM change_log')).toEqual(before)
  })

  it('remove wipes the household and its members by cascade and emits everything', async () => {
    const h = await repos.households.create({ name: 'Home' })
    await repos.members.create({ household_id: h.id, name: 'A', color: '#000000' })
    await flush()
    emitted.length = 0
    expect(await repos.households.remove()).toBe(true)
    expect(await repos.households.get()).toBeNull()
    expect(await db.get('SELECT count(*) AS n FROM members')).toEqual({ n: 0 })
    await flush()
    expect(emitted).toEqual([ALL_TABLES])
    expect(await repos.households.remove()).toBe(false)
  })

  it('create and update reject an invalid timezone with a clear error, writing nothing', async () => {
    await expect(repos.households.create({ name: 'Home', timezone: 'Mars/Olympus' })).rejects.toThrow(
      /IANA timezone .*"Mars\/Olympus"/
    )
    expect(await repos.households.get()).toBeNull()
    await repos.households.create({ name: 'Home', timezone: 'Asia/Tokyo' })
    await expect(repos.households.update({ timezone: '' })).rejects.toThrow(/IANA timezone/)
    await expect(repos.households.update({ name: 'X', timezone: 'not a zone' })).rejects.toThrow(/IANA timezone/)
    expect(await repos.households.get()).toMatchObject({ name: 'Home', timezone: 'Asia/Tokyo' })
  })

  it('remove also deletes the household kv keys, and keeps device-level ones', async () => {
    expect([...HOUSEHOLD_KV_KEYS].sort()).toEqual([KV_KEYS.currentMemberId, KV_KEYS.tappedMemberId, KV_KEYS.onboardingComplete].sort())
    await repos.households.create({ name: 'Home' })
    await kvSet(db, KV_KEYS.currentMemberId, 'm1')
    await kvSet(db, KV_KEYS.onboardingComplete, '1')
    await kvSet(db, KV_KEYS.tappedMemberId, 'm1')
    expect(await repos.households.remove()).toBe(true)
    expect(await kvGet(db, KV_KEYS.currentMemberId)).toBeNull()
    expect(await kvGet(db, KV_KEYS.tappedMemberId)).toBeNull()
    expect(await kvGet(db, KV_KEYS.onboardingComplete)).toBeNull()
    expect(await kvGet(db, KV_KEYS.deviceId)).not.toBeNull()
  })

  it('remove is one transaction: when the kv delete fails, the household survives', async () => {
    await repos.households.create({ name: 'Home' })
    await kvSet(db, KV_KEYS.currentMemberId, 'm1')
    await db.exec(`CREATE TEMP TRIGGER fail_kv BEFORE DELETE ON kv BEGIN SELECT RAISE(ABORT, 'kv boom'); END;`)
    await expect(repos.households.remove()).rejects.toThrow(/kv boom/)
    expect(await repos.households.get()).toMatchObject({ name: 'Home' })
    expect(await kvGet(db, KV_KEYS.currentMemberId)).toBe('m1')
  })

  it('works through repos.tx and rolls back with it', async () => {
    await expect(
      repos.tx(async (r) => {
        await r.households.create({ name: 'Home' })
        await r.households.patchSettings({ a: 1 })
        throw new Error('abort')
      })
    ).rejects.toThrow('abort')
    expect(await repos.households.get()).toBeNull()
  })
})
