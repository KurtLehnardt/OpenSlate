/**
 * One photo import at a time in the whole app. Two Photos panes can exist at
 * once (the albums list and a pushed album screen), and two imports would
 * shrink two big photos at the same moment. Module state on purpose, not
 * per component instance.
 */
let held = false

/** True when the lock was free and is now held by the caller, who must release it. */
export function tryAcquireImportLock(): boolean {
  if (held) return false
  held = true
  return true
}

export function releaseImportLock(): void {
  held = false
}

export function isImportLockHeld(): boolean {
  return held
}
