import { useCallback } from 'react'
import { Platform } from 'react-native'
import Constants from 'expo-constants'
import { useHouseholdSyncFlags } from './useHouseholdSyncFlags'
import { useHousehold } from '../contexts/HouseholdContext'
import { visibleItems, type SettingsCategory, type SettingsItem } from '../lib/settings/menu'
import { siriAvailable } from '../lib/settings/siri'
import { todayOffered } from '../lib/today/settings'
import { useAiSettingsRow } from './useAiSettingsRow'
import { useKrogerGroceryRow } from './useKrogerLabs'

/**
 * A category's rows as this device shows them: live subtitles (profile,
 * household, version), the two Labs rows only while useKrogerGroceryRow() and
 * useAiSettingsRow() allow them, Household sharing only in a build that has household sync,
 * Siri only from iOS 17 on, and the Today screen not on Android.
 */
export function useSettingsItems(): (category: SettingsCategory) => SettingsItem[] {
  const { currentMember, household } = useHousehold()
  const krogerGroceryRow = useKrogerGroceryRow()
  const aiRow = useAiSettingsRow()
  const householdSyncRow = useHouseholdSyncFlags().available
  const appVersion =
    Constants.expoConfig?.version ?? Constants.manifest2?.extra?.expoClient?.version ?? '1.0.0'
  const memberName = currentMember?.name ?? ''
  const householdName = household?.name ?? ''

  return useCallback(
    (category: SettingsCategory) => visibleItems(category, { memberName, householdName, appVersion, krogerGroceryRow, aiRow, householdSyncRow, siriRow: siriAvailable(Platform.OS, Platform.Version), todayRow: todayOffered(Platform.OS) }),
    [memberName, householdName, appVersion, krogerGroceryRow, aiRow, householdSyncRow]
  )
}
