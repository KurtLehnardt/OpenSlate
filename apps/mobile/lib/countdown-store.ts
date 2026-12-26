/** Loading and saving "Always show countdowns" in kv (KV_KEYS.countdownsAlways, in BACKUP_KV_KEYS). */
import type { Driver } from './db/driver'
import { KV_KEYS, kvGet, kvSet } from './db/kv'

export async function loadCountdownsAlways(d: Driver): Promise<boolean> {
  return (await kvGet(d, KV_KEYS.countdownsAlways)) === '1'
}

export async function saveCountdownsAlways(d: Driver, on: boolean): Promise<void> {
  await kvSet(d, KV_KEYS.countdownsAlways, on ? '1' : '0')
}
