import { Directory, File, Paths } from 'expo-file-system'
import type { Driver } from '../db/driver'
import { KV_KEYS } from '../db/kv-keys'
import {
  deleteUnreferencedMediaFiles,
  purgeMediaTrash,
  recoverMediaFromTrash,
  sweepOrphanMediaFiles,
} from '../media-files'
import { MEDIA_DIR, isSafeMediaFileName } from '../media'
import { isImportLockHeld } from '../photo-import-lock'
import { REWARD_IMAGE_DIR, isSafeRewardImageName, rewardImageFileNameOf } from '../reward-image'
import { sweepOrphanRewardImages } from '../reward-image-files'
import { RECIPE_IMAGE_DIR, recipeImageFileNameOf } from '../recipe-image'
import { deleteUnreferencedRecipeImages, recoverRecipeImagesFromTrash, sweepOrphanRecipeImages } from '../recipe-image-files'
import { currentBackupJob } from './busy'
import { PROCESS_STARTED_AT, sweepBackupCacheFiles, sweepRestoreStaging } from './cache-files'
import { RESTORE_STAGING_DIR, STAGING_COMPLETE_MARKER } from './staging'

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
  /** Recipe pictures moved to photos-trash (no recipe names them). */
  recipeImagesRemoved: number
  /** Recipe pictures moved back from photos-trash (a recipe names them). */
  recipeImagesRecovered: number
  /** Photo files moved back from photos-trash. */
  photosRecovered: number
  /** Photo files moved to photos-trash. */
  photosRemoved: number
  /** photos-trash folders purged (older than MEDIA_TRASH_DAYS). */
  trashPurged: number
  /** Photo files from before an erase deleted at launch (finishing that erase). */
  photosErased: number
  /** Files a killed restore had staged, put in place at launch. */
  stagedPlaced: number
  /** Leftover backup, picker and Inbox copies from earlier launches deleted at launch. */
  cacheFilesSwept: number
}

/**
 * A restore of a backup with photos killed after its database commit but
 * before its files were moved into place: move every completely extracted
 * staged file that a current row names (and that is missing from its
 * folder) into place, under the name the row holds. Nothing is placed unless
 * the extraction finished (STAGING_COMPLETE_MARKER), so a half-written file
 * is never used. Throws if a file could not be moved (the staging folder is
 * then kept for the next launch). Resolves how many files were placed.
 */
export async function placeStagedRestoreFiles(d: Driver): Promise<number> {
  const staging = new Directory(Paths.cache, RESTORE_STAGING_DIR)
  if (!staging.exists || !new File(staging, STAGING_COMPLETE_MARKER).exists) return 0
  const media = new Map<string, string>()
  for (const r of await d.all<{ file_name: string }>('SELECT file_name FROM media')) {
    if (isSafeMediaFileName(r.file_name)) media.set(r.file_name.toLowerCase(), r.file_name)
  }
  const rewards = new Map<string, string>()
  for (const r of await d.all<{ image_url: string | null }>('SELECT image_url FROM rewards')) {
    const name = rewardImageFileNameOf(r.image_url)
    if (name && isSafeRewardImageName(name)) rewards.set(name.toLowerCase(), name)
  }
  const recipes = new Map<string, string>()
  for (const r of await d.all<{ image_url: string | null }>('SELECT image_url FROM recipes')) {
    const name = recipeImageFileNameOf(r.image_url)
    if (name) recipes.set(name.toLowerCase(), name)
  }
  let placed = 0
  let failed = 0
  for (const [folder, names] of [
    [MEDIA_DIR, media],
    [REWARD_IMAGE_DIR, rewards],
    [RECIPE_IMAGE_DIR, recipes],
  ] as const) {
    const from = new Directory(staging, folder)
    if (!from.exists) continue
    const to = new Directory(Paths.document, folder)
    for (const entry of from.list()) {
      if (!(entry instanceof File)) continue
      const name = names.get(entry.name.toLowerCase())
      if (!name) continue
      const dest = new File(to, name)
      if (dest.exists) continue
      try {
        if (!to.exists) to.create({ intermediates: true, idempotent: true })
        entry.move(dest)
        placed++
      } catch {
        failed++
      }
    }
  }
  if (failed > 0) throw new Error(`${failed} staged restore file(s) could not be moved into place.`)
  return placed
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

async function stagingAttempts(d: Driver): Promise<number> {
  const v = (await d.get<{ value: string | null }>('SELECT value FROM kv WHERE key = ?', [KV_KEYS.restoreStagingAttempts]))?.value
  const n = Number(v)
  return Number.isInteger(n) && n > 0 ? n : 0
}
const setStagingAttempts = (d: Driver, n: number) =>
  d.run('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', [
    KV_KEYS.restoreStagingAttempts,
    String(n),
  ])
const clearStagingAttempts = (d: Driver) => d.run('DELETE FROM kv WHERE key = ?', [KV_KEYS.restoreStagingAttempts])

/**
 * Bring the stored files in line with the rows.
 *
 *   - Reward pictures no reward names are deleted (they can be picked again).
 *   - Recipe pictures follow the photo rule (lib/recipe-image-files): the ones
 *     a recipe names come back from photos-trash, the ones no recipe names
 *     move there, and they are deleted only with the trash after 30 days.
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
  const result: OrphanSweepResult = {
    rewardImages: 0,
    recipeImagesRemoved: 0,
    recipeImagesRecovered: 0,
    photosRecovered: 0,
    photosRemoved: 0,
    trashPurged: 0,
    photosErased: 0,
    stagedPlaced: 0,
    cacheFilesSwept: 0,
  }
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

  // The launch sweep runs after the shell is ready, so a backup, restore or
  // erase (lib/backup/busy) or a photo import may already be running: then
  // the staging folder and the cached copies are left for the next launch.
  const idle = mode === 'launch' && currentBackupJob() === null && !isImportLockHeld()
  if (idle) {
    // A restore killed after its commit: put its staged files in place first
    // (before the sweeps below could count them as missing), then remove the
    // staging folder (private pictures) only if that worked.
    const placed = await attempt(async () => {
      result.stagedPlaced = await placeStagedRestoreFiles(d)
    })
    if (placed) {
      await attempt(() => sweepRestoreStaging())
      await attempt(() => clearStagingAttempts(d))
    } else {
      // Kept for the next launch, but not forever: after ERASE_FILE_ATTEMPTS
      // failed launches the private pictures are deleted anyway (PRIVACY.md).
      await attempt(async () => {
        const attempts = (await stagingAttempts(d)) + 1
        if (attempts >= ERASE_FILE_ATTEMPTS) {
          opts.log?.(failure, { step: 'restore-staging', attempts, gaveUp: true })
          sweepRestoreStaging()
          await clearStagingAttempts(d)
        } else {
          await setStagingAttempts(d, attempts)
        }
      })
    }
    // Share copies, picked files and Inbox copies older than this launch.
    await attempt(() => {
      result.cacheFilesSwept = sweepBackupCacheFiles({ before: PROCESS_STARTED_AT, staging: false })
    })
  }

  await attempt(async () => {
    result.rewardImages = await sweepOrphanRewardImages(d)
  })

  let eraseFinished = true
  if (mode === 'launch') {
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
        result.photosErased += await deleteUnreferencedRecipeImages(d, before)
      })
      // While a flow runs, its cached copies are in use: retried next launch.
      const caches = idle ? await attempt(() => sweepBackupCacheFiles()) : false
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
  // Recipe pictures follow the photo rule: recovered from the trash first,
  // then the ones no recipe names are moved there, never deleted.
  await attempt(async () => {
    result.recipeImagesRecovered = await recoverRecipeImagesFromTrash(d)
  })
  if (eraseFinished) {
    await attempt(async () => {
      result.recipeImagesRemoved = await sweepOrphanRecipeImages(d, { now })
    })
  }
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
