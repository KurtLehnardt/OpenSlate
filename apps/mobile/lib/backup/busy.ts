/**
 * One backup, restore or erase at a time, for the whole app (not per screen):
 * the Backup & Restore screen can be left and opened again, and onboarding
 * has its own Restore button, while a long restore of a backup with photos is
 * still running. Every flow in lib/backup/flows takes this lock first, the
 * screens read it to disable their buttons, and the launch file sweep
 * (lib/backup/orphan-files) leaves the cache and staging folders alone while
 * it is held.
 *
 * 'join' is joining a household through the sync engine (lib/sync/engine.ts
 * join, docs/specs/household-sync.md 12.4). It holds this lock from its
 * pre-flight to its commit, so a backup, a restore or Erase all data cannot
 * start meanwhile (they say "Please wait"), and no sync cycle starts.
 */
export type BackupJob = 'backup' | 'restore' | 'erase' | 'join'

let current: BackupJob | null = null
const listeners = new Set<() => void>()
/** Callers set `current` first, so a listener that throws can never leave the lock in the wrong state. */
const notify = () => {
  for (const l of [...listeners]) {
    try {
      l()
    } catch {
      // a broken subscriber must not affect the lock or the other subscribers
    }
  }
}

/** Take the lock; false when another job holds it. */
export function tryStartBackupJob(job: BackupJob): boolean {
  if (current !== null) return false
  current = job
  notify()
  return true
}

/** Release the lock taken by `job` (no-op for another job's lock). */
export function endBackupJob(job: BackupJob): void {
  if (current !== job) return
  current = null
  notify()
}

/** The job holding the lock, or null. */
export function currentBackupJob(): BackupJob | null {
  return current
}

/** For useSyncExternalStore. */
export function subscribeBackupJob(listener: () => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

export const BACKUP_BUSY_TITLE = 'Please wait'

export function backupBusyMessage(job: BackupJob): string {
  const what =
    job === 'backup' ? 'A backup' : job === 'restore' ? 'A restore' : job === 'join' ? 'Joining a household' : 'Erase all data'
  return `${what} is still running. Try again when it has finished.`
}
