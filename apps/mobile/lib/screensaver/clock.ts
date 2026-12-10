/**
 * The overlay's clock and date text, in the household timezone. Pure and
 * locale-injectable so tests do not depend on the machine's locale.
 */
export interface ClockText {
  time: string
  date: string
}

export function formatClock(ms: number, tz: string, locale?: string): ClockText {
  const d = new Date(ms)
  const time = { hour: 'numeric', minute: '2-digit' } as const
  const date = { weekday: 'long', month: 'long', day: 'numeric' } as const
  try {
    return {
      time: new Intl.DateTimeFormat(locale, { ...time, timeZone: tz }).format(d),
      date: new Intl.DateTimeFormat(locale, { ...date, timeZone: tz }).format(d),
    }
  } catch {
    // An unknown zone: show the device's time rather than nothing.
    return {
      time: new Intl.DateTimeFormat(locale, time).format(d),
      date: new Intl.DateTimeFormat(locale, date).format(d),
    }
  }
}

/** Milliseconds until the next minute boundary (so the clock redraws on the minute, not every second). */
export function msToNextMinute(ms: number): number {
  return 60_000 - (ms % 60_000)
}
