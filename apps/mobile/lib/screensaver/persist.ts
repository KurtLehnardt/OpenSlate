/**
 * Loading and saving the screensaver settings in kv (device-level, never
 * synced, not in BACKUP_KV_KEYS). Parsing and validation live in ./settings.
 */
import type { Driver } from '../db/driver'
import { KV_KEYS, kvGet, kvSet } from '../db/kv'
import { withTitles } from '../photos-library/albums'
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

/**
 * Refresh the stored titles of the chosen Photos library albums (id -> current title, from a read
 * of the library: the albums were renamed in Photos). Matched by id against what is stored now,
 * inside one transaction, so a choice made meanwhile is never overwritten. Writes nothing (and
 * resolves false) when no stored title changes.
 */
export async function refreshLibraryAlbumTitles(d: Driver, titles: Readonly<Record<string, string>>): Promise<boolean> {
  return d.tx(async (t) => {
    const current = await loadScreensaverSettings(t)
    const next = withTitles(current.libraryAlbums, titles)
    if (next === current.libraryAlbums) return false
    await kvSet(t, KV_KEYS.screensaverSettings, serializeSettings(applyPatch(current, { libraryAlbums: [...next] })))
    return true
  })
}
