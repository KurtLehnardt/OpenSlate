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
const { backfillStoreChain, clearStore, getSavedStore, saveStore } = await import('./store')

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
  it('ignores a chain value that is not a plain word, and rewrites the saved value without it', async () => {
    await kvSet(db, KV_KEYS.krogerStore, JSON.stringify({ ...store, chain: 'https://evil.test' }))
    expect(await getSavedStore(db)).toEqual(store)
    expect(JSON.parse((await kvGet(db, KV_KEYS.krogerStore)) ?? '{}')).toEqual(store)
  })
  it('saves the chain trimmed and upper case, and drops one that is not a plain word', async () => {
    await saveStore(db, { ...store, chain: ' smiths ' })
    expect(JSON.parse((await kvGet(db, KV_KEYS.krogerStore)) ?? '{}')).toEqual({ ...store, chain: 'SMITHS' })
    await saveStore(db, { ...store, chain: 'a b' })
    expect(JSON.parse((await kvGet(db, KV_KEYS.krogerStore)) ?? '{}')).toEqual(store)
    await saveStore(db, { ...store, chain: 'A'.repeat(33) })
    expect(JSON.parse((await kvGet(db, KV_KEYS.krogerStore)) ?? '{}')).toEqual(store)
  })
  describe('backfill for a store saved before the chain was kept', () => {
    const old = { locationId: '70100123', name: "Smith's Provo" }
    it('looks the chain up once and saves it', async () => {
      await saveStore(db, old)
      const lookup = vi.fn(async () => ({ locationId: '70100123', name: "Smith's Provo", chain: 'SMITHS' }))
      expect(await backfillStoreChain(db, old, lookup)).toEqual({ ...old, chain: 'SMITHS' })
      expect(lookup).toHaveBeenCalledWith('70100123')
      expect(await getSavedStore(db)).toEqual({ ...old, chain: 'SMITHS' })
    })
    it('does not look up a store that already has a chain', async () => {
      const lookup = vi.fn(async () => null)
      const has = { ...old, chain: 'SMITHS' }
      expect(await backfillStoreChain(db, has, lookup)).toBe(has)
      expect(lookup).not.toHaveBeenCalled()
    })
    it('keeps the store as it was when the lookup fails, finds nothing, or answers for another store', async () => {
      await saveStore(db, old)
      const errors: unknown[] = []
      expect(await backfillStoreChain(db, old, async () => { throw new Error('offline') }, (_s, e) => errors.push(e))).toBe(old)
      expect(errors).toHaveLength(1)
      expect(await backfillStoreChain(db, old, async () => null)).toBe(old)
      expect(await backfillStoreChain(db, old, async () => ({ locationId: '01400376', name: 'x', chain: 'KROGER' }))).toBe(old)
      expect(await backfillStoreChain(db, old, async () => ({ locationId: '70100123', name: 'x' }))).toBe(old)
      expect(await getSavedStore(db)).toEqual(old)
    })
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
