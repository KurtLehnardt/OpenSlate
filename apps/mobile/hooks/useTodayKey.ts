import { useEffect, useState } from 'react'
import { AppState, type AppStateStatus } from 'react-native'
import { householdTodayKey } from '../lib/dates'
import { msUntilHouseholdMidnight } from '../lib/taskDay'
import { deviceTimeZone } from '../lib/wallclock'

/**
 * Today's 'YYYY-MM-DD' in `timezone` (the device's when there is none), kept current: it ticks at each midnight
 * there (timer, DST aware) and is re-read when the app comes back to the foreground (timers do not run while
 * suspended). No context, so a view can use it with the zone it was given; screens use useHouseholdToday.
 */
export function useTodayKey(timezone?: string): string {
  const [today, setToday] = useState(() => householdTodayKey(timezone))

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const refresh = () => setToday(householdTodayKey(timezone))
    const schedule = () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        refresh()
        schedule()
      }, msUntilHouseholdMidnight(new Date(), timezone || deviceTimeZone()))
    }
    const sub = AppState.addEventListener('change', (state: AppStateStatus) => {
      if (state !== 'active') return
      refresh()
      schedule()
    })
    refresh() // the zone may have changed since the first render
    schedule()
    return () => {
      if (timer) clearTimeout(timer)
      sub.remove()
    }
  }, [timezone])

  return today
}
