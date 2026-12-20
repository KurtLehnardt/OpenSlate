/**
 * Which day is "today" at the forecast's own place. The forecast's days are dates in the place's time
 * zone (the request asks for `timezone=auto`), so comparing them with the household's today is wrong
 * when the place is in another zone (a place that is a day ahead or behind the household for some
 * hours of the day). The answer's own zone name, or failing that its UTC offset, tells the place's date.
 */
import { toHouseholdTime } from '@skylite/shared'
import { householdDateKey } from '../dates'
import { isDateKey, type PlaceZone } from './parse'

/**
 * The place's date (YYYY-MM-DD) at `now`, or null when the zone is unknown or unusable. The zone name is
 * preferred because it follows daylight saving time; the offset is the one that held when the forecast
 * was fetched, so it is only used when the name is missing, and can be an hour off for a cache saved
 * across a clock change.
 */
export function zoneToday(zone: PlaceZone | null | undefined, now: number): string | null {
  if (!zone || !Number.isFinite(now)) return null
  if (zone.name) {
    try {
      const key = householdDateKey(new Date(now), zone.name)
      // householdDateKey falls back to the device zone for a name it cannot use, so check the name first.
      toHouseholdTime(new Date(now), zone.name)
      if (isDateKey(key)) return key
    } catch {
      // an unknown zone name: use the offset
    }
  }
  if (zone.offsetSeconds !== null) {
    const key = new Date(now + zone.offsetSeconds * 1000).toISOString().slice(0, 10)
    if (isDateKey(key)) return key
  }
  return null
}
