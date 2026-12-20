/**
 * The Kroger store the user picked, kept on the device so prices can be asked for. It holds only
 * the store's id and name. The address (city, state, ZIP) and the ZIP code typed to find it are
 * never saved (Kroger's terms forbid storing data about a customer's location). The address is
 * shown only in the list of results while the user chooses.
 */
import { KV_KEYS, kvGet, kvRemove, kvSet } from '../../db/kv'
import type { Driver } from '../../db/driver'
import type { KrogerStore } from './client'

export async function getSavedStore(d: Driver): Promise<KrogerStore | null> {
  const raw = await kvGet(d, KV_KEYS.krogerStore)
  if (!raw) return null
  try {
    const v = JSON.parse(raw) as Record<string, unknown>
    if (typeof v.locationId === 'string' && /^[0-9A-Za-z]{8}$/.test(v.locationId) && typeof v.name === 'string' && v.name !== '') {
      const store = { locationId: v.locationId, name: v.name }
      // A value saved by an earlier build may carry an address; keep only the two fields.
      if (Object.keys(v).length !== 2) await saveStore(d, store)
      return store
    }
  } catch {
    // Unreadable value: treat as no store.
  }
  return null
}

export async function saveStore(d: Driver, store: KrogerStore): Promise<void> {
  const { locationId, name } = store
  await kvSet(d, KV_KEYS.krogerStore, JSON.stringify({ locationId, name }))
}

export async function clearStore(d: Driver): Promise<void> {
  await kvRemove(d, KV_KEYS.krogerStore)
}
