/**
 * Display sleep mode (#174): the settings and the schedule maths. Pure (no
 * React, no timers, no database), so every rule here is unit tested.
 *
 * Sleep mode darkens the wall iPad between a bedtime and a wake time, in the
 * HOUSEHOLD timezone (the device may report another one), and lets iOS
 * Auto-Lock turn the screen off. The window may cross midnight (22:00 to
 * 06:00). Optionally only some weekdays sleep.
 *
 * HOW A WINDOW IS PLACED. A window belongs to the calendar day its bedtime
 * falls on: with Monday selected, Monday 22:00 to Tuesday 06:00 sleeps, and
 * Tuesday 00:30 is part of Monday's night. Each window is turned into two
 * real instants with parseWallClock (lib/wallclock.ts), and everything else
 * compares instants. That keeps DST honest without special cases:
 *   - spring forward: a bedtime or wake time inside the skipped hour lands
 *     on the first instant after the jump;
 *   - fall back: an ambiguous time means its first occurrence, so the wake
 *     time never flickers awake and asleep again across the repeated hour.
 * A window is therefore always a plain [start, end) in epoch milliseconds.
 *
 * WHERE THE SETTINGS LIVE. Bedtime and wake time are the household's
 * sleep_start and sleep_end columns (household-wide, in backups, written
 * through the households repository so change_log sees them). Sleep mode is
 * ON when both are set; switching it off clears both. The weekdays and the dim
 * clock have no column, so they are a small JSON object in kv (SleepExtras,
 * in BACKUP_KV_KEYS). That object also remembers the last bedtime and wake
 * time, so switching sleep mode back on starts from the times it had. The notification planner also reads sleep_start and
 * sleep_end, as the quiet hours when the notification settings have none.
 *
 * Reading stored settings never throws and never trusts the stored text:
 * each field is checked on its own and falls back to its own default.
 */
import { deviceTimeZone, parseWallClock, toWallClock } from '../wallclock'

/** Weekdays as Date#getUTCDay numbers: 0 is Sunday, 6 is Saturday. */
export const ALL_WEEKDAYS: readonly number[] = [0, 1, 2, 3, 4, 5, 6]

export interface SleepSettings {
  enabled: boolean
  /** When the screen goes dark, 'HH:mm' (24-hour, the household timezone). */
  bedtime: string
  /** When it comes back, 'HH:mm'. Earlier than bedtime means the window crosses midnight. */
  wakeTime: string
  /** The weekdays a night STARTS on (0 Sunday to 6 Saturday), sorted and distinct. Never empty. */
  days: number[]
  /** Show a small dim clock on the dark screen. */
  showClock: boolean
}

export const SLEEP_DEFAULTS: Readonly<SleepSettings> = Object.freeze({
  // Off until a household turns it on: a wall iPad going dark by surprise is worse than a missing feature.
  enabled: false,
  bedtime: '21:00',
  wakeTime: '06:00',
  days: [...ALL_WEEKDAYS],
  showClock: true,
})

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/

/** 'HH:mm' as minutes after midnight, or null when it is not a valid time of day. */
export function parseHHmm(value: unknown): number | null {
  if (typeof value !== 'string') return null
  const m = HHMM.exec(value)
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
}

/** Minutes after midnight (0-1439) as 'HH:mm'. */
export function toHHmm(minutes: number): string {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}

/** A distinct, sorted list of weekdays 0-6; anything else is dropped. An empty result means "every day". */
function weekdayList(v: unknown): number[] {
  if (!Array.isArray(v)) return [...ALL_WEEKDAYS]
  const out = new Set<number>()
  for (const x of v) if (typeof x === 'number' && Number.isInteger(x) && x >= 0 && x <= 6) out.add(x)
  return out.size === 0 ? [...ALL_WEEKDAYS] : [...out].sort((a, b) => a - b)
}

/** 'H:mm', 'HH:mm' or 'HH:mm:ss' (what the columns may hold) as 'HH:mm', or null when it is not a time of day. */
export function lenientHHmm(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(value.trim())
  if (!m) return null
  const h = Number(m[1])
  const mi = Number(m[2])
  return h > 23 || mi > 59 ? null : toHHmm(h * 60 + mi)
}

/** Narrow an untyped object to settings, with a default for every field that is missing or malformed. */
export function normalizeSleepSettings(raw: unknown): SleepSettings {
  const d = SLEEP_DEFAULTS
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ...d, days: [...d.days] }
  const s = raw as Record<string, unknown>
  return {
    enabled: typeof s.enabled === 'boolean' ? s.enabled : d.enabled,
    bedtime: parseHHmm(s.bedtime) !== null ? (s.bedtime as string) : d.bedtime,
    wakeTime: parseHHmm(s.wakeTime) !== null ? (s.wakeTime as string) : d.wakeTime,
    days: weekdayList(s.days),
    showClock: typeof s.showClock === 'boolean' ? s.showClock : d.showClock,
  }
}

// ---------------------------------------------------------------------------
// Storage: households.sleep_start / sleep_end plus the kv extras.
// ---------------------------------------------------------------------------

/**
 * The parts of sleep mode that have no households column; stored as JSON in kv. `bedtime` and `wakeTime` are the
 * LAST times chosen: while sleep mode is on the columns are what counts, and these follow them; while it is off
 * they are what the screen shows and what switching it back on writes.
 */
export interface SleepExtras {
  days: number[]
  showClock: boolean
  bedtime: string
  wakeTime: string
}

export const SLEEP_EXTRAS_DEFAULTS: Readonly<SleepExtras> = Object.freeze({
  days: [...ALL_WEEKDAYS],
  showClock: true,
  bedtime: SLEEP_DEFAULTS.bedtime,
  wakeTime: SLEEP_DEFAULTS.wakeTime,
})

export function normalizeSleepExtras(raw: unknown): SleepExtras {
  const d = SLEEP_EXTRAS_DEFAULTS
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ...d, days: [...d.days] }
  const s = raw as Record<string, unknown>
  return {
    days: weekdayList(s.days),
    showClock: typeof s.showClock === 'boolean' ? s.showClock : d.showClock,
    bedtime: parseHHmm(s.bedtime) !== null ? (s.bedtime as string) : d.bedtime,
    wakeTime: parseHHmm(s.wakeTime) !== null ? (s.wakeTime as string) : d.wakeTime,
  }
}

/** The stored text (or null for "never saved") as extras. Never throws. */
export function parseSleepExtras(stored: string | null): SleepExtras {
  if (stored === null) return normalizeSleepExtras(null)
  try {
    return normalizeSleepExtras(JSON.parse(stored))
  } catch {
    return normalizeSleepExtras(null)
  }
}

/** The text to store: always normalized extras, so a bad patch cannot be saved. */
export function serializeSleepExtras(extras: unknown): string {
  return JSON.stringify(normalizeSleepExtras(extras))
}

/** The household columns sleep mode uses. */
export interface SleepColumns {
  sleep_start: string | null
  sleep_end: string | null
}

/**
 * The settings for a household row and the kv extras. On when both columns
 * hold a time; a missing household or either column empty is off, and the
 * times then show the remembered ones (the extras').
 */
export function sleepSettingsFrom(household: Partial<SleepColumns> | null | undefined, extras: SleepExtras): SleepSettings {
  const bedtime = lenientHHmm(household?.sleep_start)
  const wakeTime = lenientHHmm(household?.sleep_end)
  return {
    enabled: bedtime !== null && wakeTime !== null,
    bedtime: bedtime ?? extras.bedtime,
    wakeTime: wakeTime ?? extras.wakeTime,
    days: [...extras.days],
    showClock: extras.showClock,
  }
}

export interface SleepStoragePatch {
  /** Set when the household columns change: both times, or both null for off. */
  columns?: SleepColumns
  /** Set when the stored extras (weekdays, clock, remembered times) change. */
  extras?: SleepExtras
}

/** The extras that match `settings`: the weekdays, the clock and the times to remember. */
export function extrasOf(settings: SleepSettings): SleepExtras {
  return { days: [...settings.days], showClock: settings.showClock, bedtime: settings.bedtime, wakeTime: settings.wakeTime }
}

export const sameExtras = (a: SleepExtras, b: SleepExtras) =>
  a.showClock === b.showClock && a.bedtime === b.bedtime && a.wakeTime === b.wakeTime && a.days.join() === b.days.join()

/**
 * What to write for `patch` on top of `current`. Turning it off clears both
 * columns; turning it on, or changing a time while it is on, writes both
 * (the current value for the one not in the patch). The times are also
 * remembered in the extras whenever they change, on or off, so a time chosen
 * while sleep mode is off is what switching it on writes, and the times it had
 * survive being switched off. `stored` is what the extras hold now. Nothing in the result means nothing to write.
 */
export function planSleepWrite(current: SleepSettings, patch: Partial<SleepSettings>, stored: SleepExtras = extrasOf(current)): SleepStoragePatch {
  const next = normalizeSleepSettings({ ...current, ...patch })
  const out: SleepStoragePatch = {}
  if (next.enabled) {
    if (!current.enabled || next.bedtime !== current.bedtime || next.wakeTime !== current.wakeTime) {
      out.columns = { sleep_start: next.bedtime, sleep_end: next.wakeTime }
    }
  } else if (current.enabled) {
    out.columns = { sleep_start: null, sleep_end: null }
  }
  // Compared with what is stored: an unchanged value writes nothing.
  const nextExtras = extrasOf(next)
  if (!sameExtras(nextExtras, stored)) out.extras = nextExtras
  return out
}

/** Equal bedtime and wake time is a zero-length window: sleep mode does nothing (the Settings screen says so). */
export function hasSleepWindow(settings: Pick<SleepSettings, 'bedtime' | 'wakeTime'>): boolean {
  const a = parseHHmm(settings.bedtime)
  const b = parseHHmm(settings.wakeTime)
  return a !== null && b !== null && a !== b
}

/** Whether the window crosses midnight (bedtime later in the day than the wake time). */
export function crossesMidnight(settings: Pick<SleepSettings, 'bedtime' | 'wakeTime'>): boolean {
  const a = parseHHmm(settings.bedtime)
  const b = parseHHmm(settings.wakeTime)
  return a !== null && b !== null && a > b
}

// ---------------------------------------------------------------------------
// Calendar dates in the household zone, without ever touching the device zone.
// ---------------------------------------------------------------------------

const DAY_MS = 86_400_000

/** A calendar date, as the UTC midnight of that date (so adding days never meets DST). */
function dateToUtc(date: string): number {
  return Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)))
}

function utcToDate(utc: number): string {
  return new Date(utc).toISOString().slice(0, 10)
}

/** A zone name the engine knows; an unusable one (a corrupt household row) falls back to the device zone, then UTC. */
function usableZone(ms: number, tz: string): string {
  for (const zone of [tz, deviceTimeZone()]) {
    try {
      toWallClock(new Date(ms), zone)
      return zone
    } catch {
      // Try the next one.
    }
  }
  return 'UTC'
}

export interface SleepWindow {
  /** Bedtime: the first instant asleep (epoch ms). */
  start: number
  /** Wake time: the first instant awake again (epoch ms). */
  end: number
}

/** How many days ahead to look for the next night: a window on one weekday only is at most 7 days away. */
const LOOKAHEAD_DAYS = 8

/**
 * Every window that starts on the calendar day before `now`'s date up to
 * LOOKAHEAD_DAYS after it, in order. Empty when sleep mode is off or has no window.
 */
function windowsAround(now: number, settings: SleepSettings, tz: string): SleepWindow[] {
  if (!settings.enabled || !hasSleepWindow(settings)) return []
  const zone = usableZone(now, tz)
  const today = dateToUtc(toWallClock(new Date(now), zone).slice(0, 10))
  const overnight = crossesMidnight(settings)
  const out: SleepWindow[] = []
  for (let i = -1; i <= LOOKAHEAD_DAYS; i++) {
    const startDay = today + i * DAY_MS
    if (!settings.days.includes(new Date(startDay).getUTCDay())) continue
    const endDay = overnight ? startDay + DAY_MS : startDay
    const start = parseWallClock(`${utcToDate(startDay)}T${settings.bedtime}:00`, zone).getTime()
    const end = parseWallClock(`${utcToDate(endDay)}T${settings.wakeTime}:00`, zone).getTime()
    // A DST jump can fold a very short window onto nothing; such a night does not sleep.
    if (end > start) out.push({ start, end })
  }
  return out
}

/** The window that contains `now`, or null. */
export function sleepWindowAt(now: number, settings: SleepSettings, tz: string): SleepWindow | null {
  return windowsAround(now, settings, tz).find((w) => w.start <= now && now < w.end) ?? null
}

/** Is the screen supposed to be asleep at instant `now` (epoch ms) for a household in `tz`? */
export function isInSleepWindow(now: number, settings: SleepSettings, tz: string): boolean {
  return sleepWindowAt(now, settings, tz) !== null
}

/**
 * The next instant after `now` at which isInSleepWindow changes: the wake
 * time while asleep, the next bedtime while awake. null when it never
 * changes (sleep mode off, or no window). One timer to this instant is all
 * the schedule needs.
 */
export function nextSleepBoundary(now: number, settings: SleepSettings, tz: string): number | null {
  const windows = windowsAround(now, settings, tz)
  const current = windows.find((w) => w.start <= now && now < w.end)
  if (current) return current.end
  const next = windows.find((w) => w.start > now)
  return next ? next.start : null
}
