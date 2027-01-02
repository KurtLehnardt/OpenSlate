import { useEffect, useState } from 'react'
import { minuteOfDayNow } from '../lib/dates'
import { useTodayKey } from './useTodayKey'

/**
 * Where the line for the current time stands in the day and week grids: today's 'YYYY-MM-DD' and the minute of the day
 * in `timezone`, the household's (the device's when there is none). The view that uses it is drawn again every minute,
 * at the household's midnight and when a new day has begun while the app was away.
 */
export function useHouseholdNow(timezone?: string): { today: string; minute: number } {
  const today = useTodayKey(timezone)
  const [, setTick] = useState(0)
  useEffect(() => {
    const interval = setInterval(() => setTick((n) => n + 1), 60_000)
    return () => clearInterval(interval)
  }, [])
  return { today, minute: minuteOfDayNow(timezone) }
}
