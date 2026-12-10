import { useEffect, useState } from 'react'
import { AppState, type AppStateStatus } from 'react-native'
import { useHousehold } from '../contexts/HouseholdContext'
import { householdTodayKey } from '../lib/dates'
import { msUntilHouseholdMidnight } from '../lib/taskDay'

/**
 * Today's 'YYYY-MM-DD' in the household's timezone, kept current: it ticks at
 * each household midnight (timer, DST aware) and is re-read when the app comes
 * back to the foreground (timers do not run while suspended). Screens that
 * compare dates against "today" (the pantry's Expiring soon) use it so an
 * always-on iPad rolls over without a data change. Use it instead of calling
 * householdTodayKey during render, which only updates when something else
 * re-renders the screen.
 */
export function useHouseholdToday(): string {
  const { timezone } = useHousehold()
  const [today, setToday] = useState(() => householdTodayKey(timezone))

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const refresh = () => setToday(householdTodayKey(timezone))
    const schedule = () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        refresh()
        schedule()
      }, msUntilHouseholdMidnight(new Date(), timezone))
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
