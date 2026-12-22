/**
 * The Kroger store the user picked, kept on the device so prices can be asked for. It holds only
 * the store's id, name and banner chain (such as SMITHS, used to open that banner's cart page),
 * plus a flag that the banner was already asked for. The address (city, state, ZIP) and the ZIP
 * code typed to find it are never saved (Kroger's terms forbid storing data about a customer's
 * location). The address is shown only in the list of results while the user chooses.
 */
import { KV_KEYS, kvGet, kvRemove, kvSet } from '../../db/kv'
import type { Driver } from '../../db/driver'
import type { KrogerStore } from './client'
import { normalizeChain } from './links'

function shape(locationId: string, name: string, chain: string | undefined, chainChecked: boolean): KrogerStore {
  return { locationId, name, ...(chain ? { chain } : {}), ...(chainChecked ? { chainChecked: true } : {}) }
}

export async function getSavedStore(d: Driver): Promise<KrogerStore | null> {
  const raw = await kvGet(d, KV_KEYS.krogerStore)
  if (!raw) return null
  try {
    const v = JSON.parse(raw) as Record<string, unknown>
    if (typeof v.locationId === 'string' && /^[0-9A-Za-z]{8}$/.test(v.locationId) && typeof v.name === 'string' && v.name !== '') {
      const store = shape(v.locationId, v.name, normalizeChain(v.chain), v.chainChecked === true)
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
  await kvSet(d, KV_KEYS.krogerStore, JSON.stringify(shape(locationId, name, normalizeChain(store.chain), store.chainChecked === true)))
}

type ChainLookup = (locationId: string, signal?: AbortSignal) => Promise<KrogerStore | null>

/**
 * A store saved before the banner was kept has no chain. Ask Kroger for it (the caller does this
 * when the user taps Search) and save it, with `chainChecked` so Kroger is not asked again even if
 * the answer has no usable banner. Returns the store to use; a failure (offline, not signed in,
 * aborted) leaves it as it was and nothing is recorded.
 *
 * The store is saved only if it is still the same store with no banner: Disconnect, Erase all data
 * or choosing another store while the lookup ran must not be undone by a late answer.
 */
export async function backfillStoreChain(
  d: Driver,
  store: KrogerStore,
  lookup: ChainLookup,
  opts: { signal?: AbortSignal; logError?: (scope: string, err: unknown) => void } = {}
): Promise<KrogerStore> {
  if (normalizeChain(store.chain) || store.chainChecked) return store
  try {
    const found = await lookup(store.locationId, opts.signal)
    if (opts.signal?.aborted || !found || found.locationId !== store.locationId) return store
    const current = await getSavedStore(d)
    if (opts.signal?.aborted || !current || current.locationId !== store.locationId || current.chain || current.chainChecked) return store
    const next = shape(store.locationId, store.name, normalizeChain(found.chain), true)
    await saveStore(d, next)
    return next
  } catch (err) {
    if (!opts.signal?.aborted) opts.logError?.('kroger-store-backfill', err)
    return store
  }
}

/**
 * The backfill as the send screen uses it: at most one attempt per store for the life of the
 * screen (an aborted attempt may be tried again). `run` never throws.
 */
export function createChainBackfill(d: Driver, lookup: ChainLookup, logError?: (scope: string, err: unknown) => void) {
  const tried = new Set<string>()
  return {
    async run(store: KrogerStore, signal?: AbortSignal): Promise<KrogerStore> {
      if (store.chain || store.chainChecked || tried.has(store.locationId)) return store
      tried.add(store.locationId)
      const next = await backfillStoreChain(d, store, lookup, { signal, logError })
      if (signal?.aborted) tried.delete(store.locationId)
      return next
    },
  }
}

export async function clearStore(d: Driver): Promise<void> {
  await kvRemove(d, KV_KEYS.krogerStore)
}
