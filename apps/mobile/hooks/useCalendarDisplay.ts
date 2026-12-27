import { useCallback } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { DEFAULT_CALENDAR_DISPLAY, type CalendarDisplay } from '../lib/calendar-display'
import { loadCalendarDisplay, saveCalendarDisplay } from '../lib/calendar-display-store'
import { getDb } from '../lib/db/client'
import { logError } from '../lib/logger'

/** Query key; the db bus invalidates it when kv changes (hooks/useLocalInvalidation.ts). */
export const CALENDAR_DISPLAY_KEY = ['calendar-display'] as const

/**
 * The calendar display settings of this device (lib/calendar-display.ts): all off until the first read finishes,
 * which `loaded` says.
 */
export function useCalendarDisplay(): CalendarDisplay & { loaded: boolean } {
  const { data } = useQuery({
    queryKey: CALENDAR_DISPLAY_KEY,
    queryFn: async () => loadCalendarDisplay(await getDb()),
  })
  return { ...(data ?? DEFAULT_CALENDAR_DISPLAY), loaded: data !== undefined }
}

/** Change some of the settings; every screen that reads them follows at once. */
export function useSetCalendarDisplay(): (change: Partial<CalendarDisplay>) => Promise<void> {
  const queryClient = useQueryClient()
  return useCallback(
    async (change: Partial<CalendarDisplay>) => {
      try {
        // Never a change on top of the defaults: a tap before the first read would lose what is stored.
        const current =
          queryClient.getQueryData<CalendarDisplay>(CALENDAR_DISPLAY_KEY) ?? (await loadCalendarDisplay(await getDb()))
        const next = { ...current, ...change }
        // Show it at once; the write follows and the bus confirms it.
        queryClient.setQueryData(CALENDAR_DISPLAY_KEY, next)
        await saveCalendarDisplay(await getDb(), next)
      } catch (err) {
        logError('calendar-display', err, { op: 'save' })
        await queryClient.invalidateQueries({ queryKey: CALENDAR_DISPLAY_KEY })
      }
    },
    [queryClient]
  )
}
