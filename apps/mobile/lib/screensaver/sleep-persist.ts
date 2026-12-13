/**
 * Loading and saving the sleep mode settings in kv (device-level, never
 * synced, not in BACKUP_KV_KEYS). Parsing and validation live in ./sleep-window.
 */
import type { Driver } from '../db/driver'
import { KV_KEYS, kvGet, kvSet } from '../db/kv'
import { applySleepPatch, parseSleepSettings, serializeSleepSettings, type SleepSettings } from './sleep-window'

export async function loadSleepSettings(d: Driver): Promise<SleepSettings> {
  return parseSleepSettings(await kvGet(d, KV_KEYS.sleepSettings))
}

/** Apply `patch` to what is stored and save, in one transaction so two quick changes cannot overwrite each other. */
export async function patchSleepSettings(d: Driver, patch: Partial<SleepSettings>): Promise<SleepSettings> {
  return d.tx(async (t) => {
    const next = applySleepPatch(await loadSleepSettings(t), patch)
    await kvSet(t, KV_KEYS.sleepSettings, serializeSleepSettings(next))
    return next
  })
}
