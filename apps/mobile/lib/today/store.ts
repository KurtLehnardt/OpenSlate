/**
 * The Today screen's settings in kv: this device's own, never synced, not in BACKUP_KV_KEYS, so a backup does not carry
 * them and a restore keeps this device's answer (docs/specs/today-screen.md 6).
 */
import type { Driver } from '../db/driver'
import { KV_KEYS, kvGet, kvSet } from '../db/kv'
import { parseTodaySettings, type TodayDeviceSettings } from './settings'

export async function loadTodaySettings(d: Driver): Promise<TodayDeviceSettings> {
  return parseTodaySettings(await kvGet(d, KV_KEYS.todayDevice))
}

export async function saveTodaySettings(d: Driver, settings: TodayDeviceSettings): Promise<void> {
  await kvSet(d, KV_KEYS.todayDevice, JSON.stringify(settings))
}
