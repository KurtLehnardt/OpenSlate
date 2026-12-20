/** The Labs switch for the Kroger cart (Settings > Labs). A device preference: off by default, not in backups. */
import { KV_KEYS, kvGet, kvRemove, kvSet } from '../../db/kv'
import type { Driver } from '../../db/driver'

export async function isKrogerLabsOn(d: Driver): Promise<boolean> {
  return (await kvGet(d, KV_KEYS.krogerLabs)) === '1'
}

export async function setKrogerLabs(d: Driver, on: boolean): Promise<void> {
  if (on) await kvSet(d, KV_KEYS.krogerLabs, '1')
  else await kvRemove(d, KV_KEYS.krogerLabs)
}
