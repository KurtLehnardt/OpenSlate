/**
 * "Keep the screen on" (#180) in kv: this device's own, never synced, not in BACKUP_KV_KEYS, so a backup does not
 * carry it and a restore keeps this device's answer. Only '1' is on.
 */
import type { Driver } from '../db/driver'
import { KV_KEYS, kvGet, kvSet } from '../db/kv'

export async function loadKeepScreenOn(d: Driver): Promise<boolean> {
  return (await kvGet(d, KV_KEYS.keepScreenOn)) === '1'
}

export async function saveKeepScreenOn(d: Driver, on: boolean): Promise<void> {
  await kvSet(d, KV_KEYS.keepScreenOn, on ? '1' : '0')
}
