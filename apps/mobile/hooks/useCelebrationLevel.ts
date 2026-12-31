import { useCallback } from 'react'
import { Alert } from 'react-native'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { DEFAULT_CELEBRATION_LEVEL, type CelebrationLevel } from '../lib/chore-celebration'
import { loadCelebrationLevel, saveCelebrationLevel } from '../lib/chore-celebration-store'
import { getDb } from '../lib/db/client'
import { logError } from '../lib/logger'

/** Query key; the db bus invalidates it when kv changes (hooks/useLocalInvalidation.ts). */
export const CELEBRATION_LEVEL_KEY = ['celebration-level'] as const

/** Settings > Appearance > Celebrations (issue #525; kv, this device, carried by backups). */
export function useCelebrationLevel(): { level: CelebrationLevel; setLevel: (level: CelebrationLevel) => Promise<void> } {
  const queryClient = useQueryClient()
  const { data } = useQuery({
    queryKey: CELEBRATION_LEVEL_KEY,
    queryFn: async () => loadCelebrationLevel(await getDb()),
  })
  const setLevel = useCallback(
    async (level: CelebrationLevel) => {
      // Show it at once; the write follows and the bus confirms it.
      queryClient.setQueryData(CELEBRATION_LEVEL_KEY, level)
      try {
        await saveCelebrationLevel(await getDb(), level)
      } catch (err) {
        logError('celebrations', err, { op: 'save' })
        await queryClient.invalidateQueries({ queryKey: CELEBRATION_LEVEL_KEY })
        Alert.alert('Could not save', err instanceof Error ? err.message : 'Please try again.')
      }
    },
    [queryClient]
  )
  return { level: data ?? DEFAULT_CELEBRATION_LEVEL, setLevel }
}
