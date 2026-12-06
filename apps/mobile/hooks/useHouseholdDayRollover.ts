import { useEffect } from 'react'
import { AppState, type AppStateStatus } from 'react-native'
import { useQueryClient } from '@tanstack/react-query'
import { useHousehold } from '../contexts/HouseholdContext'
import { DAY_DEPENDENT_QUERY_KEYS, householdDayWindow, msUntilHouseholdMidnight } from '../lib/taskDay'

/**
 * Queries use staleTime Infinity and refetch only on db bus events, but
 * "done today" is computed at fetch time. On an always-on iPad nothing
 * changes at midnight, so yesterday's chores would stay ticked. This
 * invalidates DAY_DEPENDENT_QUERY_KEYS at each household midnight, and when
 * the app returns to the foreground on a different household day (timers do
 * not run while suspended). Mount once, inside QueryClientProvider and
 * HouseholdProvider; it is idle until onboarding is complete.
 */
export function useHouseholdDayRollover(): void {
  const queryClient = useQueryClient()
  const { household, onboardingComplete } = useHousehold()
  const tz = household?.timezone ?? null
  const ready = !!household && onboardingComplete

  useEffect(() => {
    if (!ready || !tz) return
    let timer: ReturnType<typeof setTimeout> | null = null
    let dayStart = householdDayWindow(tz).startIso

    const invalidate = () => {
      for (const key of DAY_DEPENDENT_QUERY_KEYS) void queryClient.invalidateQueries({ queryKey: [key] })
    }
    const schedule = () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        dayStart = householdDayWindow(tz).startIso
        invalidate()
        schedule()
      }, msUntilHouseholdMidnight(new Date(), tz))
    }
    const sub = AppState.addEventListener('change', (state: AppStateStatus) => {
      if (state !== 'active') return
      const now = householdDayWindow(tz).startIso
      if (now !== dayStart) {
        dayStart = now
        invalidate()
      }
      schedule()
    })

    schedule()
    return () => {
      if (timer) clearTimeout(timer)
      sub.remove()
    }
  }, [ready, tz, queryClient])
}
