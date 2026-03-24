/**
 * Shared time formatting utilities that respect 12h/24h household setting.
 * All calendar views and event forms should use these instead of hardcoded formats.
 */

export type TimeFormat = '12h' | '24h'

/**
 * Read time_format from household settings, default to 12h.
 */
export function getTimeFormat(settings: unknown): TimeFormat {
  if (!settings || typeof settings !== 'object') return '12h'
  const s = settings as Record<string, unknown>
  return s.time_format === '24h' ? '24h' : '12h'
}

/**
 * Format an hour number (0-23) as a label string.
 * 12h: "12 AM", "1 PM", "6 PM"
 * 24h: "00:00", "13:00", "18:00"
 */
export function formatHourLabel(hour: number, format: TimeFormat): string {
  if (format === '24h') {
    return `${String(hour).padStart(2, '0')}:00`
  }
  if (hour === 0) return '12 AM'
  if (hour < 12) return `${hour} AM`
  if (hour === 12) return '12 PM'
  return `${hour - 12} PM`
}

/**
 * Short hour label for compact displays.
 * 12h: "12a", "1p", "6p"
 * 24h: "00", "13", "18"
 */
export function formatHourLabelShort(hour: number, format: TimeFormat): string {
  if (format === '24h') {
    return String(hour).padStart(2, '0')
  }
  if (hour === 0) return '12a'
  if (hour < 12) return `${hour}a`
  if (hour === 12) return '12p'
  return `${hour - 12}p`
}

/**
 * Format a Date object as a time string.
 * 12h: "3:30 PM"
 * 24h: "15:30"
 */
export function formatTime(date: Date, format: TimeFormat, tz?: string): string {
  return new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: format === '12h',
    ...(tz ? { timeZone: tz } : {}),
  }).format(date)
}

/**
 * Format a time string "HH:MM" as a display label.
 * 12h: "3:30 PM"
 * 24h: "15:30"
 */
export function formatTimeString(time: string, format: TimeFormat): string {
  const [h, m] = time.split(':').map(Number)
  if (format === '24h') {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
  }
  const hour12 = h === 0 ? 12 : h > 12 ? h - 12 : h
  const ampm = h < 12 ? 'AM' : 'PM'
  return `${hour12}:${String(m).padStart(2, '0')} ${ampm}`
}

/**
 * Generate 5-minute time intervals for pickers.
 * Values are always HH:MM (24h), labels respect the format setting.
 */
export function generate5MinIntervals(format: TimeFormat): { value: string; label: string }[] {
  const intervals: { value: string; label: string }[] = []
  for (let h = 0; h < 24; h++) {
    for (let m = 0; m < 60; m += 5) {
      const value = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
      const label = formatTimeString(value, format)
      intervals.push({ value, label })
    }
  }
  return intervals
}
