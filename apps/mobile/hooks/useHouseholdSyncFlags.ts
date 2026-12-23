import { useSyncExternalStore } from 'react'
import { householdSyncFlags, type HouseholdSyncFlags } from '../components/sync/syncStore'

/**
 * Whether this build has household sync, and whether this device syncs now. Both are
 * false in a build without household sync, so a screen that reads them behaves as
 * before. Reads the plain flags only: it loads neither the engine nor the native module.
 */
export function useHouseholdSyncFlags(): HouseholdSyncFlags {
  return useSyncExternalStore(householdSyncFlags.subscribe, householdSyncFlags.get)
}
