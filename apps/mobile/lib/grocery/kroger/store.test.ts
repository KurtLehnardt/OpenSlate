import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
  deleteItemAsync: async () => undefined,
}))

const { KV_KEYS, kvGet, kvSet } = await import('../../db/kv')
const { runMigrations } = await import('../../db/migrations')
const { openNodeDriver } = await import('../../db/testing/node-driver')
const { isKrogerLabsOn, setKrogerLabs } = await import('./labs')
const { clearStore, getSavedStore, saveStore } = await import('./store')

let db: ReturnType<typeof openNodeDriver>
beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
})
afterEach(() => db.close())

describe('Labs switch', () => {
  it('is off by default and can be turned on and off', async () => {
    expect(await isKrogerLabsOn(db)).toBe(false)
    await setKrogerLabs(db, true)
    expect(await isKrogerLabsOn(db)).toBe(true)
    await setKrogerLabs(db, false)
    expect(await isKrogerLabsOn(db)).toBe(false)
  })
  it('treats any value but 1 as off', async () => {
    await kvSet(db, KV_KEYS.krogerLabs, 'true')
    expect(await isKrogerLabsOn(db)).toBe(false)
  })
})

describe('saved store', () => {
  const store = { locationId: '01400376', name: 'Kroger Landen', chain: 'KROGER', addressLine: '2900 W. St. Rt. 22 & 3, Maineville, OH 45039' }
  it('saves and reads the store exactly as Kroger returned it', async () => {
    await saveStore(db, store)
    expect(await getSavedStore(db)).toEqual(store)
  })
  it('saves nothing but the four store fields (no ZIP, no coordinates)', async () => {
    await saveStore(db, { ...store, zip: '45039', latitude: 1 } as never)
    expect(Object.keys(JSON.parse((await kvGet(db, KV_KEYS.krogerStore)) ?? '{}')).sort()).toEqual(['addressLine', 'chain', 'locationId', 'name'])
  })
  it('clears, and reads damaged values as no store', async () => {
    await saveStore(db, store)
    await clearStore(db)
    expect(await getSavedStore(db)).toBeNull()
    await kvSet(db, KV_KEYS.krogerStore, '{nope')
    expect(await getSavedStore(db)).toBeNull()
    await kvSet(db, KV_KEYS.krogerStore, JSON.stringify({ locationId: '1', name: 'x', addressLine: '' }))
    expect(await getSavedStore(db)).toBeNull()
  })
})
