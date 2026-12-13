import { useCallback, useMemo } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useHousehold } from '../contexts/HouseholdContext'
import { getDb } from '../lib/db/client'
import { loadSleepExtras, patchSleepSettings, type SleepPatch } from '../lib/screensaver/sleep-persist'
import { SLEEP_EXTRAS_DEFAULTS, sleepSettingsFrom, type SleepSettings } from '../lib/screensaver/sleep-window'

/** Query key; the db bus invalidates it when kv changes (hooks/useLocalInvalidation.ts). */
export const SLEEP_SETTINGS_KEY = ['sleep-settings'] as const

/**
 * The sleep mode settings. Bedtime and wake time come from the household
 * (households.sleep_start / sleep_end, which HouseholdContext keeps current);
 * the weekdays and the dim clock come from kv. Sleep mode is off until both
 * are known, so the screen never goes dark at launch before the stored choice
 * is read. `update` takes a patch or a function of the stored settings.
 */
export function useSleepSettings(): {
  settings: SleepSettings
  loading: boolean
  update: (patch: SleepPatch) => Promise<SleepSettings>
} {
  const queryClient = useQueryClient()
  const { household, loading: householdLoading } = useHousehold()
  const { data, isLoading } = useQuery({
    queryKey: SLEEP_SETTINGS_KEY,
    queryFn: async () => loadSleepExtras(await getDb()),
  })
  const update = useCallback(
    async (patch: SleepPatch) => {
      const saved = await patchSleepSettings(await getDb(), patch)
      queryClient.setQueryData(SLEEP_SETTINGS_KEY, { days: saved.days, showClock: saved.showClock })
      return saved
    },
    [queryClient]
  )
  const settings = useMemo(
    () => sleepSettingsFrom(household, data ?? SLEEP_EXTRAS_DEFAULTS),
    [household, data]
  )
  return { settings, loading: isLoading || householdLoading, update }
}
