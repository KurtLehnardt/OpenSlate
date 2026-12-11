/**
 * The restore staging folder's names (pure, no file system import), shared by
 * the archive code, the cache sweep and the launch sweep.
 */

/** Caches folder a restore of a backup with photos extracts into (lib/backup/archive.ts). */
export const RESTORE_STAGING_DIR = 'openslate-restore-staging'

/**
 * Written into the staging folder once every wanted file is extracted. A
 * launch after a killed restore places staged files only when it is there,
 * so a half-written file is never put in place (lib/backup/orphan-files.ts).
 */
export const STAGING_COMPLETE_MARKER = '.complete'
