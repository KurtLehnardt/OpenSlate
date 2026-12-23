/**
 * What the rest of the app may know about household sync without loading it:
 * whether this build can sync at all, and whether this device syncs now. Plain
 * state with no import, so a picture tile or the settings menu can read it
 * without pulling in the engine or the native module.
 *
 * components/sync/syncRuntime.ts is the only writer. In a build made without
 * OPENSLATE_ICLOUD_SYNC=1 it never writes, so both stay false and every screen
 * behaves as it did before household sync existed.
 */
export interface HouseholdSyncFlags {
  /** This build has household sync (the native module, built with the flag). */
  available: boolean
  /** Sync is on on this device (kv sync.enabled). */
  enabled: boolean
}

const OFF: HouseholdSyncFlags = { available: false, enabled: false }

let flags: HouseholdSyncFlags = OFF
const listeners = new Set<() => void>()

export const householdSyncFlags = {
  get(): HouseholdSyncFlags {
    return flags
  },
  set(next: HouseholdSyncFlags): void {
    if (next.available === flags.available && next.enabled === flags.enabled) return
    flags = { available: next.available, enabled: next.available && next.enabled }
    for (const fn of [...listeners]) fn()
  },
  subscribe(fn: () => void): () => void {
    listeners.add(fn)
    return () => {
      listeners.delete(fn)
    }
  },
  /** Back to "this build has no sync" (tests). */
  reset(): void {
    householdSyncFlags.set(OFF)
  },
}
