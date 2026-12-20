import { useCallback } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getDb } from '../lib/db/client'
import { loadScreensaverSettings, patchScreensaverSettings } from '../lib/screensaver/persist'
import { SCREENSAVER_DEFAULTS, type ScreensaverSettings } from '../lib/screensaver/settings'

/** Query key; the db bus invalidates it when kv changes (hooks/useLocalInvalidation.ts). */
export const SCREENSAVER_SETTINGS_KEY = ['screensaver-settings'] as const

/**
 * The screensaver settings (kv, this device only). `settings` is the defaults
 * until the first read finishes, so the screensaver stays off at launch until
 * the stored choice is known. `update` saves a patch (validated again in
 * lib/screensaver/settings) and resolves the saved settings.
 */
export function useScreensaverSettings(): {
  settings: ScreensaverSettings
  loading: boolean
  update: (patch: Partial<ScreensaverSettings>) => Promise<ScreensaverSettings>
} {
  const queryClient = useQueryClient()
  const { data, isLoading } = useQuery({
    queryKey: SCREENSAVER_SETTINGS_KEY,
    queryFn: async () => loadScreensaverSettings(await getDb()),
  })
  const update = useCallback(
    async (patch: Partial<ScreensaverSettings>) => {
      const saved = await patchScreensaverSettings(await getDb(), patch)
      queryClient.setQueryData(SCREENSAVER_SETTINGS_KEY, saved)
      return saved
    },
    [queryClient]
  )
  return { settings: data ?? SCREENSAVER_DEFAULTS, loading: isLoading, update }
}
