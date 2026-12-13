import { useCallback } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getDb } from '../lib/db/client'
import { loadSleepSettings, patchSleepSettings } from '../lib/screensaver/sleep-persist'
import { SLEEP_DEFAULTS, type SleepSettings } from '../lib/screensaver/sleep-window'

/** Query key; the db bus invalidates it when kv changes (hooks/useLocalInvalidation.ts). */
export const SLEEP_SETTINGS_KEY = ['sleep-settings'] as const

/**
 * The sleep mode settings (kv, this device only). `settings` is the defaults
 * (off) until the first read finishes, so the screen never goes dark at
 * launch before the stored choice is known.
 */
export function useSleepSettings(): {
  settings: SleepSettings
  loading: boolean
  update: (patch: Partial<SleepSettings>) => Promise<SleepSettings>
} {
  const queryClient = useQueryClient()
  const { data, isLoading } = useQuery({
    queryKey: SLEEP_SETTINGS_KEY,
    queryFn: async () => loadSleepSettings(await getDb()),
  })
  const update = useCallback(
    async (patch: Partial<SleepSettings>) => {
      const saved = await patchSleepSettings(await getDb(), patch)
      queryClient.setQueryData(SLEEP_SETTINGS_KEY, saved)
      return saved
    },
    [queryClient]
  )
  return { settings: data ?? SLEEP_DEFAULTS, loading: isLoading, update }
}
