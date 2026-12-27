import { useEffect, useMemo } from 'react'
import { useLocalSearchParams, useNavigation } from 'expo-router'
import { useHousehold } from '../contexts/HouseholdContext'
import { dayKeyDate, parseDayParam } from '../lib/calendar-day-link'
import { householdTodayKey } from '../lib/dates'

/**
 * The day a link /calendar?day= asks the calendar to open, or null. A value that names no day asks for today, the
 * household's. The parameter is cleared once read, so the same link works again and nothing repeats it later.
 * A valid day is there on the first render, so a cold start draws that day at once.
 */
export function useCalendarDayLink(): Date | null {
  const { day: param } = useLocalSearchParams<{ day?: string | string[] }>()
  const { household } = useHousehold()
  const timezone = household?.timezone
  // The screen's own setParams: router.setParams would act on whatever screen is focused by then.
  const navigation = useNavigation()
  // '' names no day. A string, so that a value given twice (a new array on every render) is read once.
  const asked = param === undefined ? null : parseDayParam(param) ?? ''
  const linked = useMemo(() => {
    if (asked === null) return null
    // Today needs the household's zone: a broken value waits until the household has loaded.
    const key = asked || (timezone ? householdTodayKey(timezone) : null)
    return key ? dayKeyDate(key) : null
  }, [asked, timezone])
  useEffect(() => {
    if (linked) navigation.setParams({ day: undefined } as never)
  }, [linked, navigation])
  return linked
}
