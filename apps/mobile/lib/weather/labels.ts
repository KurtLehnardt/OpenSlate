/** The words the weather screens show and VoiceOver reads. Pure, so they are tested on Node. */
import { describeCode } from './codes'
import { isDateKey, type ForecastDay } from './parse'

const MINUS = '−'

const spokenNumber = (n: number) => (n < 0 ? `minus ${Math.abs(n)}` : String(n))
const shownNumber = (n: number) => (n < 0 ? `${MINUS}${Math.abs(n)}` : String(n))

/** The weekday of a YYYY-MM-DD key, independent of the device time zone. Empty for a bad key. */
export function weekdayName(date: string): string {
  if (!isDateKey(date)) return ''
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' })
}

/** The condition text with its first letter capitalised, for a line of its own. */
export function conditionText(code: number): string {
  const label = describeCode(code).label
  return label.charAt(0).toUpperCase() + label.slice(1)
}

/** "sunny, high 54, low 38" */
export const spokenDay = (day: ForecastDay) => `${describeCode(day.code).label}, high ${spokenNumber(day.high)}, low ${spokenNumber(day.low)}`

/** "Today, sunny, high 54, low 38" */
export function chipLabel(day: ForecastDay): string {
  return `Today, ${spokenDay(day)}`
}

/** A row of the sheet: "Today, ...", "Tomorrow, ..." or "Tuesday, ..." followed by the conditions. */
export function dayRowLabel(day: ForecastDay, todayKey: string): string {
  return `${dayName(day.date, todayKey)}, ${spokenDay(day)}`
}

/** "Today", "Tomorrow" or the weekday. */
export function dayName(date: string, todayKey: string): string {
  if (date === todayKey) return 'Today'
  if (isDateKey(todayKey) && isDateKey(date)) {
    const [y, m, d] = todayKey.split('-').map(Number)
    const next = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10)
    if (date === next) return 'Tomorrow'
  }
  return weekdayName(date)
}

/** "54°/38°" with a real minus sign. */
export function chipText(day: ForecastDay): string {
  return `${shownNumber(day.high)}°/${shownNumber(day.low)}°`
}

/** "Updated 3:30 PM", the time written by the caller's formatter so the 12 or 24 hour setting applies. */
export function updatedLabel(fetchedAt: number, formatDateTime: (d: Date) => string): string {
  return `Updated ${formatDateTime(new Date(fetchedAt))}`
}

/** The entry for today, or null when the forecast does not cover it (an old cache). */
export function todayEntry(days: readonly ForecastDay[], todayKey: string): ForecastDay | null {
  return days.find((d) => d.date === todayKey) ?? null
}

/** Today and the days after it. */
export function daysFrom(days: readonly ForecastDay[], todayKey: string): ForecastDay[] {
  return days.filter((d) => d.date >= todayKey)
}
