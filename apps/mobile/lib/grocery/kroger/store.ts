/**
 * The Kroger store the user picked, kept on the device so prices can be asked for. It holds only
 * the store's id, name and banner chain (such as SMITHS, used to open that banner's cart page).
 * The address (city, state, ZIP) and the ZIP code typed to find it are never saved (Kroger's terms forbid storing data about a customer's location). The address is
 * shown only in the list of results while the user chooses.
 */
import { KV_KEYS, kvGet, kvRemove, kvSet } from '../../db/kv'
import type { Driver } from '../../db/driver'
import type { KrogerStore } from './client'
import { normalizeChain } from './links'

export async function getSavedStore(d: Driver): Promise<KrogerStore | null> {
  const raw = await kvGet(d, KV_KEYS.krogerStore)
  if (!raw) return null
  try {
    const v = JSON.parse(raw) as Record<string, unknown>
    if (typeof v.locationId === 'string' && /^[0-9A-Za-z]{8}$/.test(v.locationId) && typeof v.name === 'string' && v.name !== '') {
      const chain = normalizeChain(v.chain)
      const store: KrogerStore = chain ? { locationId: v.locationId, name: v.name, chain } : { locationId: v.locationId, name: v.name }
      // A value saved by an earlier build may carry an address; keep only the known fields.
      if (Object.keys(v).length !== Object.keys(store).length) await saveStore(d, store)
      return store
    }
  } catch {
    // Unreadable value: treat as no store.
  }
  return null
}

export async function saveStore(d: Driver, store: KrogerStore): Promise<void> {
  const { locationId, name } = store
  const chain = normalizeChain(store.chain)
  await kvSet(d, KV_KEYS.krogerStore, JSON.stringify(chain ? { locationId, name, chain } : { locationId, name }))
}

/**
 * A store saved before the banner was kept has no chain. Look it up once and save it. Returns the
 * store to use; any failure (offline, not signed in, no chain in the answer) leaves it as it was.
 */
export async function backfillStoreChain(
  d: Driver,
  store: KrogerStore,
  lookup: (locationId: string) => Promise<KrogerStore | null>,
  logError?: (scope: string, err: unknown) => void
): Promise<KrogerStore> {
  if (normalizeChain(store.chain)) return store
  try {
    const found = await lookup(store.locationId)
    const chain = normalizeChain(found?.chain)
    if (!found || found.locationId !== store.locationId || !chain) return store
    const next: KrogerStore = { locationId: store.locationId, name: store.name, chain }
    await saveStore(d, next)
    return next
  } catch (err) {
    logError?.('kroger-store-backfill', err)
    return store
  }
}

export async function clearStore(d: Driver): Promise<void> {
  await kvRemove(d, KV_KEYS.krogerStore)
}
