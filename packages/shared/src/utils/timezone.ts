/**
 * Convert a UTC date to the household's timezone for display
 */
export function toHouseholdTime(utcDate: Date, householdTz: string): Date {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: householdTz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
  const parts = formatter.formatToParts(utcDate)
  const get = (type: string) => parts.find(p => p.type === type)?.value || '0'
  return new Date(
    parseInt(get('year')),
    parseInt(get('month')) - 1,
    parseInt(get('day')),
    parseInt(get('hour')),
    parseInt(get('minute')),
    parseInt(get('second'))
  )
}

/**
 * Convert a local date (in household timezone) to UTC for storage
 */
export function toUTC(localDate: Date, householdTz: string): Date {
  // Create an ISO string treating localDate as if it's in householdTz
  const localStr = localDate.toISOString().replace('Z', '')
  // Use Intl to find the offset
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: householdTz,
    timeZoneName: 'shortOffset',
  })
  const parts = formatter.formatToParts(localDate)
  const tzName = parts.find(p => p.type === 'timeZoneName')?.value || ''
  // Parse offset like "GMT-7" or "GMT+5:30"
  const match = tzName.match(/GMT([+-]\d{1,2}(?::\d{2})?)/)
  if (!match) return localDate

  const offsetStr = match[1]
  const [offsetH, offsetM = '0'] = offsetStr.split(':')
  const offsetMs = (parseInt(offsetH) * 60 + parseInt(offsetM)) * 60 * 1000
  return new Date(localDate.getTime() - offsetMs)
}

/**
 * Format an event time for display in the household timezone
 */
export function formatEventTime(
  isoString: string,
  householdTz: string,
  options?: Intl.DateTimeFormatOptions
): string {
  const date = new Date(isoString)
  return date.toLocaleTimeString('en-US', {
    timeZone: householdTz,
    hour: 'numeric',
    minute: '2-digit',
    ...options,
  })
}

/**
 * Check if a date falls on a DST transition day
 */
export function isDSTTransition(date: Date, tz: string): boolean {
  const dayBefore = new Date(date)
  dayBefore.setDate(dayBefore.getDate() - 1)

  const getOffset = (d: Date) => {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      timeZoneName: 'shortOffset',
    })
    const parts = formatter.formatToParts(d)
    return parts.find(p => p.type === 'timeZoneName')?.value || ''
  }

  return getOffset(date) !== getOffset(dayBefore)
}
