/** Tonight's dinner as the Today screen has it, for its tile and for the screensaver's band (docs/specs/today-screen.md 3.3, 8). */
import { useMemo } from 'react'
import { useTileRead } from '../components/today/TileCard'
import type { ShownTile } from '../components/today/tile'
import { useHousehold } from '../contexts/HouseholdContext'
import { mealSlotTime } from '../lib/meal-event-time'
import { dinnerEvents, dinnerOf, dinnerSlot } from '../lib/today/dinner'
import { useMealSeriesQuery } from './queries/useMealSeriesQuery'
import { useMealsQuery } from './queries/useMealsQuery'

/** Null while the dinner category is hidden, or not wanted (`on`); else the events that dinner stands for, which the agenda leaves out. */
export function useDinnerShown(on: boolean): ShownTile | null {
  const { household, timezone } = useHousehold()
  const { name, hidden } = dinnerOf(household?.settings)
  const time = mealSlotTime(household?.settings, 'dinner')
  const shown = on && !hidden
  return useMemo(() => (shown ? { leftOut: dinnerEvents({ name, time, timezone }) } : null), [shown, name, time, timezone])
}

/** What is planned for dinner on the day `today`; `slot` is null when nothing is, or until it is read. Without a day ('') it reads nothing. */
export function usePlannedDinner(today: string) {
  const { household, members } = useHousehold()
  const meals = useMealsQuery(today, today)
  const series = useMealSeriesQuery(today, today)
  const read = useTileRead([meals, series])
  const settings = household?.settings
  const slot = useMemo(() => {
    if (!meals.data || !series.data) return null
    return dinnerSlot({ today, meals: meals.data, series: series.data, settings, members })
  }, [meals.data, series.data, today, settings, members])
  return { category: dinnerOf(settings), slot, read }
}
