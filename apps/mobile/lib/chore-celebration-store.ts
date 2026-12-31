/**
 * The celebration setting and the days of the large ones, in kv (issue #525). This device's own and never synced. The
 * setting is in BACKUP_KV_KEYS; the days are not.
 */
import { parseCelebrationLevel, parseShownDays, type CelebrationLevel, type ShownDays } from './chore-celebration'
import type { Driver } from './db/driver'
import { KV_KEYS, kvGet, kvSet, kvSetQuietly } from './db/kv'

export async function loadCelebrationLevel(d: Driver): Promise<CelebrationLevel> {
  return parseCelebrationLevel(await kvGet(d, KV_KEYS.celebrationLevel))
}

export async function saveCelebrationLevel(d: Driver, level: CelebrationLevel): Promise<void> {
  await kvSet(d, KV_KEYS.celebrationLevel, level)
}

export async function loadShownDays(d: Driver): Promise<ShownDays> {
  return parseShownDays(await kvGet(d, KV_KEYS.celebrationShown))
}

/** Remembers that `memberId` had the large celebration of `day`, so a restart does not bring it back. */
export async function saveShownDay(d: Driver, memberId: string, day: string): Promise<void> {
  const shown = await loadShownDays(d)
  // Quietly: no screen shows it, and the others have nothing to read again.
  await kvSetQuietly(d, KV_KEYS.celebrationShown, JSON.stringify({ ...shown, [memberId]: day }))
}

/** Takes that back: the celebration's tick was undone while it showed. */
export async function forgetShownDay(d: Driver, memberId: string, day: string): Promise<void> {
  const { [memberId]: stored, ...others } = await loadShownDays(d)
  if (stored === day) await kvSetQuietly(d, KV_KEYS.celebrationShown, JSON.stringify(others))
}
