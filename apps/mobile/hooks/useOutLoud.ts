import { useCallback } from 'react'
import { Alert } from 'react-native'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { loadOutLoud, saveOutLoud } from '../lib/commands/settings'
import { getDb } from '../lib/db/client'
import { logError } from '../lib/logger'
import { requireAdminAccess } from '../lib/pin-guard'

export const OUT_LOUD_KEY = ['commands-out-loud'] as const

/**
 * "Say calendar and meals out loud" of this device (lib/commands/settings.ts). `on` is undefined until it was read. Each
 * change asks for the PIN when one is set, in both directions.
 */
export function useOutLoud(): { on: boolean | undefined; change: (on: boolean) => Promise<void> } {
  const queryClient = useQueryClient()
  const { data } = useQuery({ queryKey: OUT_LOUD_KEY, queryFn: async () => (await loadOutLoud(await getDb())) === 'locked' })
  const change = useCallback(
    async (on: boolean) => {
      if (!(await requireAdminAccess('Change what Siri may say'))) return
      try {
        await saveOutLoud(await getDb(), on ? 'locked' : 'unlocked')
        queryClient.setQueryData(OUT_LOUD_KEY, on)
      } catch (err) {
        logError('siri', err, { op: 'save-out-loud' })
        Alert.alert('Could not save', 'Please try again.')
      }
    },
    [queryClient]
  )
  return { on: data, change }
}
