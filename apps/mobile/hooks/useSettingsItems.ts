import { useCallback } from 'react'
import Constants from 'expo-constants'
import { useHouseholdSyncFlags } from './useHouseholdSyncFlags'
import { useHousehold } from '../contexts/HouseholdContext'
import { visibleItems, type SettingsCategory, type SettingsItem } from '../lib/settings/menu'
import { isPadDevice } from './useDeviceMode'
import { useKrogerGroceryRow } from './useKrogerLabs'

/**
 * A category's rows as this device shows them: live subtitles (profile,
 * household, version), the Labs Kroger row only while useKrogerGroceryRow()
 * allows it, Household sharing only in a build that has household sync, and
 * Today screen only on an iPad.
 */
export function useSettingsItems(): (category: SettingsCategory) => SettingsItem[] {
  const { currentMember, household } = useHousehold()
  const krogerGroceryRow = useKrogerGroceryRow()
  const householdSyncRow = useHouseholdSyncFlags().available
  const appVersion =
    Constants.expoConfig?.version ?? Constants.manifest2?.extra?.expoClient?.version ?? '1.0.0'
  const memberName = currentMember?.name ?? ''
  const householdName = household?.name ?? ''

  return useCallback(
    (category: SettingsCategory) => visibleItems(category, { memberName, householdName, appVersion, krogerGroceryRow, householdSyncRow, isPad: isPadDevice() }),
    [memberName, householdName, appVersion, krogerGroceryRow, householdSyncRow]
  )
}
