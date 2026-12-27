/**
 * Loading and saving the text size and spacing in kv (this device's own,
 * never synced; in BACKUP_KV_KEYS, so backups carry them). One JSON object.
 */
import { parseTextDisplay, type TextDisplay } from './text-size'
import type { Driver } from './db/driver'
import { KV_KEYS, kvGet, kvSet } from './db/kv'

export async function loadTextDisplay(d: Driver): Promise<TextDisplay> {
  return parseTextDisplay(await kvGet(d, KV_KEYS.textDisplay))
}

/** Save the settings. An unknown value is stored as its default, never as junk. */
export async function saveTextDisplay(d: Driver, display: TextDisplay): Promise<void> {
  await kvSet(d, KV_KEYS.textDisplay, JSON.stringify(parseTextDisplay(JSON.stringify(display))))
}
