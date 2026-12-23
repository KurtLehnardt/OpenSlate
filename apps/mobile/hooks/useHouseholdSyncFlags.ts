import { useSyncExternalStore } from 'react'
import { householdJoin, householdSyncFlags, type HouseholdJoinPrompt, type HouseholdSyncFlags } from '../components/sync/syncStore'

/**
 * Whether this build has household sync, and whether this device syncs now. Both are
 * false in a build without household sync, so a screen that reads them behaves as
 * before. Reads the plain flags only: it loads neither the engine nor the native module.
 */
export function useHouseholdSyncFlags(): HouseholdSyncFlags {
  return useSyncExternalStore(householdSyncFlags.subscribe, householdSyncFlags.get)
}

/** The household join sheet's state (an invitation waiting, the sheet open). Plain state: loads nothing. */
export function useHouseholdJoinPrompt(): HouseholdJoinPrompt {
  return useSyncExternalStore(householdJoin.subscribe, householdJoin.get)
}
