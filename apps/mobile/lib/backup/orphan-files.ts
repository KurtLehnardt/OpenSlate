import type { Driver } from '../db/driver'
import { KV_KEYS } from '../db/kv-keys'
import {
  deleteUnreferencedMediaFiles,
  purgeMediaTrash,
  recoverMediaFromTrash,
  sweepOrphanMediaFiles,
} from '../media-files'
import { sweepOrphanRewardImages } from '../reward-image-files'
import { sweepBackupCacheFiles, sweepRestoreStaging } from './cache-files'

/** Launch attempts at finishing an erase's file deletion before giving up. */
export const ERASE_FILE_ATTEMPTS = 3

/**
 * The kv file_erase_pending value: when Erase all data ran (ISO-8601 UTC)
 * and how many launches have failed to finish its file deletion.
 */
export interface FileErasePending {
  at: string
  attempts: number
}

export function encodeFileErasePending(v: FileErasePending): string {
  return JSON.stringify(v)
}

/** The stored value, or null when it is missing or unreadable. */
export function parseFileErasePending(value: string | null | undefined): FileErasePending | null {
  if (typeof value !== 'string') return null
  try {
    const v = JSON.parse(value) as Partial<FileErasePending>
    if (typeof v?.at !== 'string' || Number.isNaN(Date.parse(v.at))) return null
    const attempts = typeof v.attempts === 'number' && Number.isInteger(v.attempts) && v.attempts >= 0 ? v.attempts : 0
    return { at: v.at, attempts }
  } catch {
    return null
  }
}

export interface OrphanSweepResult {
  /** Reward pictures deleted. */
  rewardImages: number
  /** Photo files moved back from photos-trash. */
  photosRecovered: number
  /** Photo files moved to photos-trash. */
  photosRemoved: number
  /** photos-trash folders purged (older than MEDIA_TRASH_DAYS). */
  trashPurged: number
  /** Photo files from before an erase deleted at launch (finishing that erase). */
  photosErased: number
}

/**
 * 'restore': after a restore. 'launch': once per launch, the only mode that
 * may finish a pending erase.
 */
export type SweepMode = 'launch' | 'restore'

export interface SweepOptions {
  now?: Date
  /** Defaults to 'restore', which never deletes a photo. */
  mode?: SweepMode
  /** Told when a pending erase is given up after ERASE_FILE_ATTEMPTS launches. */
  log?: (err: unknown, context: Record<string, unknown>) => void
}

const setFlag = (d: Driver, v: FileErasePending) =>
  d.run('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', [
    KV_KEYS.fileErasePending,
    encodeFileErasePending(v),
  ])
const clearFlag = (d: Driver) => d.run('DELETE FROM kv WHERE key = ?', [KV_KEYS.fileErasePending])

/**
 * Bring the stored files in line with the rows.
 *
 *   - Reward pictures no reward names are deleted (they can be picked again).
 *   - Photos are never deleted by a restore: first every file a media row
 *     names is moved back from photos-trash (a newer backup restored after an
 *     older one), then every file no row names is moved to photos-trash, and
 *     trash older than 30 days is purged (lib/media-files).
 *   - Only at LAUNCH, while kv file_erase_pending is set (Erase all data could
 *     not delete its files), the files from before that erase are deleted
 *     outright: photos no row names whose modification time is before the
 *     erase, trash folders stamped before it, and the cached backup copies.
 *     Anything newer is left to the normal steps above, so photos added or
 *     restored since the erase are never deleted. A failure counts an
 *     attempt; after ERASE_FILE_ATTEMPTS the flag is cleared and logged (the
 *     leftovers stay hidden in app storage and are not shown anywhere).
 *
 * Every step is attempted even if another fails; the first failure is
 * rethrown.
 */
export async function sweepOrphanFiles(d: Driver, opts: SweepOptions = {}): Promise<OrphanSweepResult> {
  const now = opts.now ?? new Date()
  const mode = opts.mode ?? 'restore'
  const result: OrphanSweepResult = { rewardImages: 0, photosRecovered: 0, photosRemoved: 0, trashPurged: 0, photosErased: 0 }
  let failure: unknown = null
  const attempt = async (step: () => Promise<unknown> | unknown): Promise<boolean> => {
    try {
      await step()
      return true
    } catch (err) {
      failure ??= err
      return false
    }
  }

  await attempt(async () => {
    result.rewardImages = await sweepOrphanRewardImages(d)
  })

  let eraseFinished = true
  if (mode === 'launch') {
    // A restore of a backup with photos that was killed mid-way leaves its
    // staging folder (private pictures) in Caches; nothing is restoring yet.
    await attempt(() => sweepRestoreStaging())
    let raw: string | null = null
    await attempt(async () => {
      raw = (await d.get<{ value: string | null }>('SELECT value FROM kv WHERE key = ?', [KV_KEYS.fileErasePending]))?.value ?? null
    })
    const pending = parseFileErasePending(raw)
    if (raw !== null && !pending) {
      // Unreadable: never guess an erase time. Drop it; the normal steps run.
      opts.log?.(new Error('Unreadable file_erase_pending value dropped'), { value: String(raw).slice(0, 80) })
      await attempt(() => clearFlag(d))
    }
    if (pending) {
      const before = Date.parse(pending.at)
      const photos = await attempt(async () => {
        result.photosErased = await deleteUnreferencedMediaFiles(d, before)
      })
      const caches = await attempt(() => sweepBackupCacheFiles())
      if (photos && caches) {
        await attempt(() => clearFlag(d))
      } else {
        eraseFinished = false
        const attempts = pending.attempts + 1
        if (attempts >= ERASE_FILE_ATTEMPTS) {
          opts.log?.(failure, { step: 'erase-files', attempts, erasedAt: pending.at, gaveUp: true })
          await attempt(() => clearFlag(d))
        } else {
          await attempt(() => setFlag(d, { at: pending.at, attempts }))
        }
      }
    }
  }

  await attempt(async () => {
    result.photosRecovered = await recoverMediaFromTrash(d)
  })
  // While a pending erase is unfinished, its leftovers stay where they are for
  // the next launch instead of moving to a newer trash folder.
  if (eraseFinished) {
    await attempt(async () => {
      result.photosRemoved = await sweepOrphanMediaFiles(d, { now })
    })
  }
  await attempt(() => {
    result.trashPurged = purgeMediaTrash(now)
  })

  if (failure) throw failure
  return result
}
