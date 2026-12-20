/**
 * Loading and saving the screensaver settings in kv (device-level, never
 * synced, not in BACKUP_KV_KEYS). Parsing and validation live in ./settings.
 */
import type { Driver } from '../db/driver'
import { KV_KEYS, kvGet, kvSet } from '../db/kv'
import { applyPatch, parseSettings, serializeSettings, type ScreensaverSettings } from './settings'

export async function loadScreensaverSettings(d: Driver): Promise<ScreensaverSettings> {
  return parseSettings(await kvGet(d, KV_KEYS.screensaverSettings))
}

/**
 * Apply `patch` to what is stored and save. Reads the stored value inside a
 * transaction, so two quick changes (a switch and a chip) cannot overwrite each other
 * with a stale copy. Resolves the saved settings.
 */
export async function patchScreensaverSettings(d: Driver, patch: Partial<ScreensaverSettings>): Promise<ScreensaverSettings> {
  // One transaction: the read and the write cannot interleave with another patch.
  return d.tx(async (t) => {
    const next = applyPatch(await loadScreensaverSettings(t), patch)
    await kvSet(t, KV_KEYS.screensaverSettings, serializeSettings(next))
    return next
  })
}
