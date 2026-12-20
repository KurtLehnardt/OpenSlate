/**
 * The Kroger store the user picked, kept on the device so prices can be asked for. It holds only
 * what Kroger returned for that store (id, name, address line). The ZIP code typed to find it is
 * never saved (Kroger's terms forbid storing data about a customer's location).
 */
import { KV_KEYS, kvGet, kvRemove, kvSet } from '../../db/kv'
import type { Driver } from '../../db/driver'
import type { KrogerStore } from './client'

export async function getSavedStore(d: Driver): Promise<KrogerStore | null> {
  const raw = await kvGet(d, KV_KEYS.krogerStore)
  if (!raw) return null
  try {
    const v = JSON.parse(raw) as Partial<KrogerStore>
    if (typeof v.locationId === 'string' && /^[0-9A-Za-z]{8}$/.test(v.locationId) && typeof v.name === 'string' && typeof v.addressLine === 'string') {
      return { locationId: v.locationId, name: v.name, chain: typeof v.chain === 'string' ? v.chain : null, addressLine: v.addressLine }
    }
  } catch {
    // Unreadable value: treat as no store.
  }
  return null
}

export async function saveStore(d: Driver, store: KrogerStore): Promise<void> {
  const { locationId, name, chain, addressLine } = store
  await kvSet(d, KV_KEYS.krogerStore, JSON.stringify({ locationId, name, chain, addressLine }))
}

export async function clearStore(d: Driver): Promise<void> {
  await kvRemove(d, KV_KEYS.krogerStore)
}
