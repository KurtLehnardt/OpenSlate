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
  const store = { locationId: '01400376', name: 'Kroger Landen' }
  it('saves and reads the store id and name', async () => {
    await saveStore(db, store)
    expect(await getSavedStore(db)).toEqual(store)
  })
  it('saves nothing but the id and the name (no address, city, ZIP or coordinates)', async () => {
    await saveStore(db, { ...store, addressLine: '2900 W. St. Rt. 22 & 3, Maineville, OH 45039', zip: '45039', latitude: 1 } as never)
    const raw = (await kvGet(db, KV_KEYS.krogerStore)) ?? '{}'
    expect(Object.keys(JSON.parse(raw)).sort()).toEqual(['locationId', 'name'])
    expect(raw).not.toMatch(/Maineville|45039|OH/)
  })
  it('drops an address that an earlier build saved, the first time the store is read', async () => {
    await kvSet(db, KV_KEYS.krogerStore, JSON.stringify({ ...store, chain: 'KROGER', addressLine: '2900 W. St. Rt. 22 & 3, Maineville, OH 45039' }))
    expect(await getSavedStore(db)).toEqual({ ...store, chain: 'KROGER' })
    expect(JSON.parse((await kvGet(db, KV_KEYS.krogerStore)) ?? '{}')).toEqual({ ...store, chain: 'KROGER' })
  })
  it('saves and reads the chain with the store', async () => {
    await saveStore(db, { locationId: '70100123', name: "Smith's Provo", chain: 'SMITHS' })
    expect(await getSavedStore(db)).toEqual({ locationId: '70100123', name: "Smith's Provo", chain: 'SMITHS' })
  })
  it('reads a store saved without a chain as a store with no chain', async () => {
    await kvSet(db, KV_KEYS.krogerStore, JSON.stringify(store))
    const got = await getSavedStore(db)
    expect(got).toEqual(store)
    expect(got?.chain).toBeUndefined()
  })
  it('ignores a chain value that is not a plain word', async () => {
    await kvSet(db, KV_KEYS.krogerStore, JSON.stringify({ ...store, chain: 'https://evil.test' }))
    expect(await getSavedStore(db)).toEqual(store)
  })
  it('clears, and reads damaged values as no store', async () => {
    await saveStore(db, store)
    await clearStore(db)
    expect(await getSavedStore(db)).toBeNull()
    await kvSet(db, KV_KEYS.krogerStore, '{nope')
    expect(await getSavedStore(db)).toBeNull()
    await kvSet(db, KV_KEYS.krogerStore, JSON.stringify({ locationId: '1', name: 'x' }))
    expect(await getSavedStore(db)).toBeNull()
  })
})
