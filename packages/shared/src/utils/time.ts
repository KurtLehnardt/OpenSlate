import type { TimeInterval } from '../types/events'

/**
 * Generate 5-minute time intervals for the entire day (00:00 - 23:55)
 * Returns 288 intervals
 */
export function generate5MinIntervals(): TimeInterval[] {
  const intervals: TimeInterval[] = []
  for (let h = 0; h < 24; h++) {
    for (let m = 0; m < 60; m += 5) {
      const hour24 = `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}`
      const hour12 = h === 0 ? 12 : h > 12 ? h - 12 : h
      const ampm = h < 12 ? 'AM' : 'PM'
      const label = `${hour12}:${m.toString().padStart(2, '0')} ${ampm}`
      intervals.push({ value: hour24, label })
    }
  }
  return intervals
}

/**
 * Round a time string to the nearest 5 minutes
 */
export function roundTo5Min(time: string): string {
  const [h, m] = time.split(':').map(Number)
  const rounded = Math.round(m / 5) * 5
  const newM = rounded === 60 ? 0 : rounded
  const newH = rounded === 60 ? (h + 1) % 24 : h
  return `${newH.toString().padStart(2, '0')}:${newM.toString().padStart(2, '0')}`
}

/**
 * Add minutes to a time string. Returns new time and whether it crossed midnight.
 */
export function addMinutesToTime(
  time: string,
  minutes: number
): { time: string; crossesMidnight: boolean } {
  const [h, m] = time.split(':').map(Number)
  const totalMinutes = h * 60 + m + minutes
  const crossesMidnight = totalMinutes >= 24 * 60
  const newTotal = totalMinutes % (24 * 60)
  const newH = Math.floor(newTotal / 60)
  const newM = newTotal % 60
  return {
    time: `${newH.toString().padStart(2, '0')}:${newM.toString().padStart(2, '0')}`,
    crossesMidnight,
  }
}

/**
 * Format a Date to YYYY-MM-DD string
 */
export function formatDateForInput(date: Date): string {
  const y = date.getFullYear()
  const m = (date.getMonth() + 1).toString().padStart(2, '0')
  const d = date.getDate().toString().padStart(2, '0')
  return `${y}-${m}-${d}`
}

/**
 * Format a Date to HH:MM string (24-hour)
 */
export function formatTimeForInput(date: Date): string {
  const h = date.getHours().toString().padStart(2, '0')
  const m = date.getMinutes().toString().padStart(2, '0')
  return `${h}:${m}`
}
