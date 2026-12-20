/**
 * Time-of-day blocks for routines (issue #245; spec
 * docs/specs/routines-and-chore-scheduling.md, section 5). Pure logic, no
 * react-native import, so it stays unit-testable under plain node.
 *
 * Morning runs from midnight until the afternoon boundary, afternoon until the
 * evening boundary, evening until midnight. The boundaries are a household
 * setting (kv tasks.timeBlocks, in BACKUP_KV_KEYS). The current block reads
 * the device clock in the HOUSEHOLD timezone, the same clock as the household
 * day (lib/taskDay.ts) and display sleep mode.
 *
 * Sleep mode: while display sleep mode has the screen dark, the block is
 * 'evening' when the wall clock is at or after 12:00 and 'morning' before it,
 * whatever the boundaries say, so a child who wakes the screen early sees the
 * morning routine, also when the bedtime is at or after midnight.
 */
import type { TimeBlock } from './db/rows'
import { parseHHmm, sleepWindowAt, nextSleepBoundary, type SleepSettings } from './screensaver/sleep-window'
import { deviceTimeZone, parseWallClock, toWallClock } from './wallclock'

export type { TimeBlock }

export const TIME_BLOCKS: readonly TimeBlock[] = ['morning', 'afternoon', 'evening']

export const TIME_BLOCK_LABELS: Readonly<Record<TimeBlock, string>> = {
  morning: 'Morning',
  afternoon: 'Afternoon',
  evening: 'Evening',
}

export function isTimeBlock(value: unknown): value is TimeBlock {
  return value === 'morning' || value === 'afternoon' || value === 'evening'
}

/** Where the afternoon and the evening start, 'HH:mm' in the household timezone. */
export interface TimeBlockBounds {
  afternoon: string
  evening: string
}

export const DEFAULT_TIME_BLOCK_BOUNDS: Readonly<TimeBlockBounds> = Object.freeze({ afternoon: '12:00', evening: '17:00' })

/**
 * Why `bounds` cannot be saved, or null. Both are times of day, the afternoon
 * starts after midnight (a morning block of zero length would never show) and
 * before the evening.
 */
export function timeBlockBoundsProblem(bounds: TimeBlockBounds): string | null {
  const a = parseHHmm(bounds.afternoon)
  const e = parseHHmm(bounds.evening)
  if (a === null || e === null) return 'Pick a time for each block.'
  if (a === 0) return 'The morning needs some time: start the afternoon after midnight.'
  if (a >= e) return 'The afternoon must start before the evening.'
  return null
}

/**
 * Stored or typed boundaries as usable ones. Never throws and never trusts
 * the input: each field falls back to its default on its own, and a pair that
 * still does not make sense falls back to the defaults as a whole.
 */
export function normalizeTimeBlockBounds(raw: unknown): TimeBlockBounds {
  const o = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const pick = (key: keyof TimeBlockBounds) => {
    const v = o[key]
    return typeof v === 'string' && parseHHmm(v) !== null ? v : DEFAULT_TIME_BLOCK_BOUNDS[key]
  }
  const bounds = { afternoon: pick('afternoon'), evening: pick('evening') }
  return timeBlockBoundsProblem(bounds) === null ? bounds : { ...DEFAULT_TIME_BLOCK_BOUNDS }
}

/** The kv text as boundaries (the defaults when absent or unreadable). */
export function parseTimeBlockBounds(stored: string | null | undefined): TimeBlockBounds {
  if (typeof stored !== 'string') return { ...DEFAULT_TIME_BLOCK_BOUNDS }
  try {
    return normalizeTimeBlockBounds(JSON.parse(stored))
  } catch {
    return { ...DEFAULT_TIME_BLOCK_BOUNDS }
  }
}

export function serializeTimeBlockBounds(bounds: TimeBlockBounds): string {
  const b = normalizeTimeBlockBounds(bounds)
  return JSON.stringify({ afternoon: b.afternoon, evening: b.evening })
}

/** The block a time of day (minutes after midnight) falls in. */
export function blockAtMinutes(minutes: number, bounds: TimeBlockBounds): TimeBlock {
  const b = normalizeTimeBlockBounds(bounds)
  if (minutes < parseHHmm(b.afternoon)!) return 'morning'
  if (minutes < parseHHmm(b.evening)!) return 'afternoon'
  return 'evening'
}

/** `tz` when it is a usable IANA zone, else the device zone (never throws). */
function usableZone(at: Date, tz: string): string {
  try {
    toWallClock(at, tz)
    return tz
  } catch {
    return deviceTimeZone()
  }
}

/** While the screen sleeps, the wall clock from this time of day (12:00) is the evening, before it the morning. */
export const SLEEP_EVENING_FROM_MINUTES = 12 * 60

/**
 * The block that is current at `now` (epoch ms) for a household in `tz`.
 * `sleep`: the display sleep settings; while their window has the screen dark
 * the block is 'evening' on the night's first calendar day and 'morning'
 * after midnight.
 */
export function currentTimeBlock(now: number, tz: string, bounds: TimeBlockBounds, sleep?: SleepSettings | null): TimeBlock {
  const at = new Date(now)
  const zone = usableZone(at, tz)
  const wall = toWallClock(at, zone)
  if (sleep) {
    if (sleepWindowAt(now, sleep, zone)) {
      return Number(wall.slice(11, 13)) * 60 + Number(wall.slice(14, 16)) >= SLEEP_EVENING_FROM_MINUTES ? 'evening' : 'morning'
    }
  }
  return blockAtMinutes(Number(wall.slice(11, 13)) * 60 + Number(wall.slice(14, 16)), bounds)
}

/** Added to a boundary so a timer set for it fires safely after it. */
export const BLOCK_CHANGE_MARGIN_MS = 500

const addDayKey = (day: string, n: number): string => {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}

/**
 * The next instant (epoch ms, after `now`) at which currentTimeBlock can give
 * another answer: a block boundary, a sleep-mode boundary or the household
 * midnight, whichever comes first, plus BLOCK_CHANGE_MARGIN_MS. One timer to
 * it is all a screen needs. Follows DST, because every boundary is a wall
 * time turned into an instant in the household zone.
 */
export function nextTimeBlockChange(now: number, tz: string, bounds: TimeBlockBounds, sleep?: SleepSettings | null): number {
  const zone = usableZone(new Date(now), tz)
  const b = normalizeTimeBlockBounds(bounds)
  const today = toWallClock(new Date(now), zone).slice(0, 10)
  const candidates: number[] = []
  for (const day of [today, addDayKey(today, 1)]) {
    for (const time of sleep ? ['00:00', '12:00', b.afternoon, b.evening] : ['00:00', b.afternoon, b.evening]) {
      candidates.push(parseWallClock(`${day}T${time}:00`, zone).getTime())
    }
  }
  if (sleep) {
    const s = nextSleepBoundary(now, sleep, zone)
    if (s !== null) candidates.push(s)
  }
  const next = Math.min(...candidates.filter((t) => t > now))
  return next + BLOCK_CHANGE_MARGIN_MS
}

/** "Morning", or "Morning (until 12:00 PM)" with a formatter for the boundary. */
export function timeBlockRangeLabel(block: TimeBlock, bounds: TimeBlockBounds, formatHHmm: (hhmm: string) => string): string {
  const b = normalizeTimeBlockBounds(bounds)
  if (block === 'morning') return `Morning, until ${formatHHmm(b.afternoon)}`
  if (block === 'afternoon') return `Afternoon, ${formatHHmm(b.afternoon)} to ${formatHHmm(b.evening)}`
  return `Evening, from ${formatHHmm(b.evening)}`
}
