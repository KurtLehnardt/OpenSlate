import { readFileSync } from 'node:fs'
import { join } from 'node:path'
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
const { backfillStoreChain, clearStore, createChainBackfill, getSavedStore, saveStore } = await import('./store')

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
  it('ignores a chain value with no letters or digits, and rewrites the saved value without it', async () => {
    await kvSet(db, KV_KEYS.krogerStore, JSON.stringify({ ...store, chain: '://' }))
    expect(await getSavedStore(db)).toEqual(store)
    expect(JSON.parse((await kvGet(db, KV_KEYS.krogerStore)) ?? '{}')).toEqual(store)
  })
  it('saves the chain trimmed and upper case, and drops one with no letters or digits', async () => {
    await saveStore(db, { ...store, chain: ' smiths ' })
    expect(JSON.parse((await kvGet(db, KV_KEYS.krogerStore)) ?? '{}')).toEqual({ ...store, chain: 'SMITHS' })
    await saveStore(db, { ...store, chain: 'a b' })
    expect(JSON.parse((await kvGet(db, KV_KEYS.krogerStore)) ?? '{}')).toEqual({ ...store, chain: 'AB' })
    await saveStore(db, { ...store, chain: '!!!' })
    expect(JSON.parse((await kvGet(db, KV_KEYS.krogerStore)) ?? '{}')).toEqual(store)
    await saveStore(db, { ...store, chain: 'A'.repeat(33) })
    expect(JSON.parse((await kvGet(db, KV_KEYS.krogerStore)) ?? '{}')).toEqual(store)
  })
  describe('backfill for a store saved before the chain was kept', () => {
    const old = { locationId: '70100123', name: "Smith's Provo" }
    const answer = { locationId: '70100123', name: "Smith's Provo", chain: 'SMITHS' }
    const saved = async () => JSON.parse((await kvGet(db, KV_KEYS.krogerStore)) ?? 'null')
    it('looks the chain up once and saves it, marked as checked', async () => {
      await saveStore(db, old)
      const lookup = vi.fn(async () => answer)
      expect(await backfillStoreChain(db, old, lookup)).toEqual({ ...old, chain: 'SMITHS', chainChecked: true })
      expect(lookup).toHaveBeenCalledWith('70100123', undefined)
      expect(await saved()).toEqual({ ...old, chain: 'SMITHS', chainChecked: true })
    })
    it('does not look up a store that already has a chain, or was already checked', async () => {
      const lookup = vi.fn(async () => null)
      const has = { ...old, chain: 'SMITHS' }
      expect(await backfillStoreChain(db, has, lookup)).toBe(has)
      const checked = { ...old, chainChecked: true }
      expect(await backfillStoreChain(db, checked, lookup)).toBe(checked)
      expect(lookup).not.toHaveBeenCalled()
    })
    it('records that the lookup was done when the answer has no chain, so it is not repeated and the hint clears', async () => {
      await saveStore(db, old)
      const lookup = vi.fn(async () => ({ locationId: '70100123', name: 'x' }))
      const next = await backfillStoreChain(db, old, lookup)
      expect(next).toEqual({ ...old, chainChecked: true })
      expect(await getSavedStore(db)).toEqual({ ...old, chainChecked: true })
      expect(await backfillStoreChain(db, next, lookup)).toBe(next)
      expect(lookup).toHaveBeenCalledTimes(1)
    })
    it('keeps the store as it was, and records nothing, when the lookup fails or answers for another store', async () => {
      await saveStore(db, old)
      const errors: unknown[] = []
      expect(await backfillStoreChain(db, old, async () => { throw new Error('offline') }, { logError: (_s, e) => errors.push(e) })).toBe(old)
      expect(errors).toHaveLength(1)
      expect(await backfillStoreChain(db, old, async () => null)).toBe(old)
      expect(await backfillStoreChain(db, old, async () => ({ locationId: '01400376', name: 'x', chain: 'KROGER' }))).toBe(old)
      expect(await saved()).toEqual(old)
    })
    it('leaves the store cleared when it is cleared during the lookup', async () => {
      await saveStore(db, old)
      const next = await backfillStoreChain(db, old, async () => {
        await clearStore(db)
        return answer
      })
      expect(next).toBe(old)
      expect(await getSavedStore(db)).toBeNull()
    })
    it('keeps another store chosen during the lookup', async () => {
      await saveStore(db, old)
      const other = { locationId: '01400376', name: 'Kroger Landen', chain: 'KROGER', chainChecked: true }
      await backfillStoreChain(db, old, async () => {
        await saveStore(db, other)
        return answer
      })
      expect(await getSavedStore(db)).toEqual(other)
    })
    it('passes the signal on and writes nothing once it is aborted', async () => {
      await saveStore(db, old)
      const ac = new AbortController()
      const lookup = vi.fn(async (_id: string, signal?: AbortSignal) => {
        expect(signal).toBe(ac.signal)
        ac.abort()
        return answer
      })
      expect(await backfillStoreChain(db, old, lookup, { signal: ac.signal })).toBe(old)
      expect(await saved()).toEqual(old)
    })
    it('still reads a value an older build wrote, and an older build ignores the flag', async () => {
      await kvSet(db, KV_KEYS.krogerStore, JSON.stringify({ ...old, chainChecked: true }))
      expect(await getSavedStore(db)).toEqual({ ...old, chainChecked: true })
      // Only the known keys are kept, so an older reader (which reads locationId, name and chain) is unaffected.
      expect(Object.keys(await saved()).sort()).toEqual(['chainChecked', 'locationId', 'name'])
    })
  })
  describe('backfill when the user taps Search', () => {
    const old = { locationId: '70100123', name: "Smith's Provo" }
    const answer = { locationId: '70100123', name: "Smith's Provo", chain: 'SMITHS' }
    it('runs at most once per store', async () => {
      await saveStore(db, old)
      const lookup = vi.fn(async () => { throw new Error('offline') })
      const b = createChainBackfill(db, lookup)
      await b.run(old)
      await b.run(old)
      expect(lookup).toHaveBeenCalledTimes(1)
    })
    it('is skipped when a chain exists or the lookup was already checked', async () => {
      const lookup = vi.fn(async () => answer)
      const b = createChainBackfill(db, lookup)
      await b.run({ ...old, chain: 'SMITHS' })
      await b.run({ ...old, chainChecked: true })
      expect(lookup).not.toHaveBeenCalled()
    })
    it('saves the chain and returns the new store', async () => {
      await saveStore(db, old)
      const b = createChainBackfill(db, async () => answer)
      expect(await b.run(old)).toEqual({ ...old, chain: 'SMITHS', chainChecked: true })
    })
    it('may try again after an aborted attempt', async () => {
      await saveStore(db, old)
      const lookup = vi.fn(async () => answer)
      const b = createChainBackfill(db, lookup)
      const ac = new AbortController()
      ac.abort()
      await b.run(old, ac.signal)
      expect(await b.run(old)).toEqual({ ...old, chain: 'SMITHS', chainChecked: true })
      expect(lookup).toHaveBeenCalledTimes(2)
    })
  })
  it('makes no Kroger request when the send screen opens (the lookup is behind the Search tap)', () => {
    const src = readFileSync(join(__dirname, '../../../app/grocery/kroger-send.tsx'), 'utf8')
    expect(src.match(/getStore\(/g)).toHaveLength(1)
    const lookup = src.slice(src.indexOf('const fillBanner = useCallback'), src.indexOf('const search = useCallback'))
    expect(lookup).toContain('getStore(')
    // Called for the Search tap and for words submitted under "Change search", nowhere else.
    expect(src.match(/fillBanner\(store\)|fillBanner\(ready\.store\)/g)).toHaveLength(2)
    expect(src).not.toContain('chainLookedUp')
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
