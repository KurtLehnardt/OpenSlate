import { useHousehold } from '../contexts/HouseholdContext'
import { useTodayKey } from './useTodayKey'

/**
 * Today's 'YYYY-MM-DD' in the household's timezone, kept current (useTodayKey).
 * Screens that compare dates against "today" (the pantry's Expiring soon) use
 * it so an always-on iPad rolls over without a data change. Use it instead of
 * calling householdTodayKey during render, which only updates when something
 * else re-renders the screen.
 */
export function useHouseholdToday(): string {
  const { timezone } = useHousehold()
  return useTodayKey(timezone)
}
