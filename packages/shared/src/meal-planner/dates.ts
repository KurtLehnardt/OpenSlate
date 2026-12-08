import type { DateString } from './types'

/** Most days one plan covers. Longer ranges are cut and a warning is returned. */
export const MAX_PLAN_DAYS = 366

const MS_PER_DAY = 86_400_000

/** Whole days since 1970-01-01 for a valid `YYYY-MM-DD` date, or null. Calendar maths only: no timezone, no DST. */
export function dayNumber(date: unknown): number | null {
  if (typeof date !== 'string' || date.length !== 10 || date[4] !== '-' || date[7] !== '-') return null
  const y = Number(date.slice(0, 4))
  const m = Number(date.slice(5, 7))
  const d = Number(date.slice(8, 10))
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return null
  const ms = Date.UTC(y, m - 1, d)
  const back = new Date(ms)
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== m - 1 || back.getUTCDate() !== d) return null
  return ms / MS_PER_DAY
}

export function dayToDate(day: number): DateString {
  return new Date(day * MS_PER_DAY).toISOString().slice(0, 10)
}

/** True for Monday to Friday. */
export function isWeekday(day: number): boolean {
  const dow = (((day + 4) % 7) + 7) % 7 // 0 = Sunday; 1970-01-01 was a Thursday
  return dow >= 1 && dow <= 5
}

/** Every date from start to end inclusive. Empty when either is invalid or end is before start. Cut at MAX_PLAN_DAYS. */
export function dateRange(start: DateString, end: DateString): DateString[] {
  const s = dayNumber(start)
  const e = dayNumber(end)
  if (s === null || e === null || e < s) return []
  const out: DateString[] = []
  for (let d = s; d <= e && out.length < MAX_PLAN_DAYS; d++) out.push(dayToDate(d))
  return out
}
