import { useCallback } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { DEFAULT_TEXT_DISPLAY, type TextDisplay } from '../lib/text-size'
import { loadTextDisplay, saveTextDisplay } from '../lib/text-size-store'
import { getDb } from '../lib/db/client'
import { logError } from '../lib/logger'

/** Query key; the db bus invalidates it when kv changes (hooks/useLocalInvalidation.ts). */
export const TEXT_DISPLAY_KEY = ['text-display'] as const

/** The text size and spacing of this device (lib/text-size.ts): normal and compact until the first read finishes. */
export function useTextDisplay(): TextDisplay {
  const { data } = useQuery({
    queryKey: TEXT_DISPLAY_KEY,
    queryFn: async () => loadTextDisplay(await getDb()),
  })
  return data ?? DEFAULT_TEXT_DISPLAY
}

/** Change one of the settings; the whole app follows at once. */
export function useSetTextDisplay(): (change: Partial<TextDisplay>) => Promise<void> {
  const queryClient = useQueryClient()
  return useCallback(
    async (change: Partial<TextDisplay>) => {
      try {
        // A read still on its way (an earlier tap's) would land on top of this choice.
        await queryClient.cancelQueries({ queryKey: TEXT_DISPLAY_KEY })
        // Never a change on top of the defaults: a tap before the first read would lose what is stored.
        const current = queryClient.getQueryData<TextDisplay>(TEXT_DISPLAY_KEY) ?? (await loadTextDisplay(await getDb()))
        const next = { ...current, ...change }
        // Show it at once; the write follows and the bus confirms it.
        queryClient.setQueryData(TEXT_DISPLAY_KEY, next)
        await saveTextDisplay(await getDb(), next)
      } catch (err) {
        logError('text-display', err, { op: 'save' })
        await queryClient.invalidateQueries({ queryKey: TEXT_DISPLAY_KEY })
      }
    },
    [queryClient]
  )
}
