import { useCallback } from 'react'
import { Alert } from 'react-native'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getDb } from '../lib/db/client'
import { logError } from '../lib/logger'
import { loadKeepScreenOn, saveKeepScreenOn } from '../lib/wall-display/store'

/** Query key; the db bus invalidates it when kv changes (hooks/useLocalInvalidation.ts). */
export const KEEP_SCREEN_ON_KEY = ['keep-screen-on'] as const

/** "Keep the screen on" (#180; kv, this device only); off until the first read finishes. */
export function useKeepScreenOn(): { on: boolean; setOn: (on: boolean) => Promise<void> } {
  const queryClient = useQueryClient()
  const { data } = useQuery({
    queryKey: KEEP_SCREEN_ON_KEY,
    queryFn: async () => loadKeepScreenOn(await getDb()),
  })
  const setOn = useCallback(
    async (on: boolean) => {
      // Show it (and act on it) at once; the write follows and the bus confirms it.
      queryClient.setQueryData(KEEP_SCREEN_ON_KEY, on)
      try {
        await saveKeepScreenOn(await getDb(), on)
      } catch (err) {
        logError('wall-display', err, { op: 'save' })
        await queryClient.invalidateQueries({ queryKey: KEEP_SCREEN_ON_KEY })
        // As the Screensaver and Sleep mode screens say it.
        Alert.alert('Could not save', err instanceof Error ? err.message : 'Please try again.')
      }
    },
    [queryClient]
  )
  return { on: data ?? false, setOn }
}
