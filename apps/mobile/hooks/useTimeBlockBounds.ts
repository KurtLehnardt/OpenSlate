import { useCallback } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getDb } from '../lib/db/client'
import { logError } from '../lib/logger'
import { loadTimeBlockBounds, saveTimeBlockBounds } from '../lib/time-block-store'
import { DEFAULT_TIME_BLOCK_BOUNDS, type TimeBlockBounds } from '../lib/time-blocks'

/** Query key; the db bus invalidates it when kv changes (hooks/useLocalInvalidation.ts). */
export const TIME_BLOCK_BOUNDS_KEY = ['task-time-blocks'] as const

/**
 * Where the routine blocks start (kv tasks.timeBlocks, a household setting
 * that travels with backups). The defaults until the first read finishes.
 */
export function useTimeBlockBounds(): { bounds: TimeBlockBounds; setBounds: (next: TimeBlockBounds) => Promise<void> } {
  const queryClient = useQueryClient()
  const { data } = useQuery({
    queryKey: TIME_BLOCK_BOUNDS_KEY,
    queryFn: async () => loadTimeBlockBounds(await getDb()),
  })
  const setBounds = useCallback(
    async (next: TimeBlockBounds) => {
      queryClient.setQueryData(TIME_BLOCK_BOUNDS_KEY, next)
      try {
        queryClient.setQueryData(TIME_BLOCK_BOUNDS_KEY, await saveTimeBlockBounds(await getDb(), next))
      } catch (err) {
        logError('time-blocks', err, { op: 'save' })
        await queryClient.invalidateQueries({ queryKey: TIME_BLOCK_BOUNDS_KEY })
        throw err
      }
    },
    [queryClient]
  )
  return { bounds: data ?? DEFAULT_TIME_BLOCK_BOUNDS, setBounds }
}
