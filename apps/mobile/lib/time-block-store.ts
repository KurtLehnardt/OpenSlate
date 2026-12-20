/**
 * Loading and saving the routine block boundaries in kv (KV_KEYS.taskTimeBlocks,
 * in BACKUP_KV_KEYS). Parsing and validation live in lib/time-blocks.ts.
 */
import type { Driver } from './db/driver'
import { KV_KEYS, kvGet, kvSet } from './db/kv'
import { normalizeTimeBlockBounds, parseTimeBlockBounds, serializeTimeBlockBounds, type TimeBlockBounds } from './time-blocks'

/** The stored boundaries; the defaults when nothing usable is stored. */
export async function loadTimeBlockBounds(d: Driver): Promise<TimeBlockBounds> {
  return parseTimeBlockBounds(await kvGet(d, KV_KEYS.taskTimeBlocks))
}

/** Save boundaries. Unusable ones are stored as the defaults, never as junk. Resolves what was stored. */
export async function saveTimeBlockBounds(d: Driver, bounds: TimeBlockBounds): Promise<TimeBlockBounds> {
  const valid = normalizeTimeBlockBounds(bounds)
  await kvSet(d, KV_KEYS.taskTimeBlocks, serializeTimeBlockBounds(valid))
  return valid
}
