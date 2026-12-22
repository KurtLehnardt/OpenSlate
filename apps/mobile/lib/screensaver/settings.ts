/**
 * Screensaver settings: what is stored in kv, and how a stored value is read
 * back. Pure (no React, no database), so every rule here is unit tested.
 *
 * One JSON object lives under KV_KEYS.screensaverSettings. It is a device
 * preference: each wall iPad decides for itself, and it is not in backups.
 *
 * Reading never throws and never trusts the stored text: each field is
 * checked on its own and falls back to its own default, so one bad field does
 * not discard the others (the same rule the web parseSettings follows).
 */

import { parseHHmm, toHHmm } from './sleep-window'

/** Idle timeout choices, in minutes (the same list as the web form, without "Never": use Enable). */
export const IDLE_MINUTES_OPTIONS = [1, 2, 5, 10, 15, 30] as const

/** What the screensaver shows: the clock alone, or the photo slideshow (#178) with the clock over it. */
export const SCREENSAVER_SOURCES = ['clock', 'photos'] as const
export type ScreensaverSource = (typeof SCREENSAVER_SOURCES)[number]

/** Seconds each photo stays on screen. */
export const INTERVAL_SECONDS_OPTIONS = [10, 20, 30, 60] as const

/**
 * Which albums feed the slideshow: every album marked "Use for screensaver"
 * ('marked'), or exactly the albums in `albumIds` ('chosen').
 */
export const ALBUM_MODES = ['marked', 'chosen'] as const
export type AlbumMode = (typeof ALBUM_MODES)[number]

/** Most chosen albums kept in settings (a household has a handful; this bounds a corrupt value). */
export const MAX_CHOSEN_ALBUMS = 200

/** When the screensaver may start: any time, the night preset, or a chosen window. */
export const HOURS_MODES = ['always', 'night', 'custom'] as const
export type HoursMode = (typeof HOURS_MODES)[number]

export interface ScreensaverSettings {
  enabled: boolean
  /** One of IDLE_MINUTES_OPTIONS. */
  idleMinutes: number
  hoursMode: HoursMode
  /** First allowed hour (0-23) for hoursMode 'custom'. The window may cross midnight. */
  fromHour: number
  /** First hour (0-23) that is NOT allowed any more, for hoursMode 'custom'. */
  toHour: number
  source: ScreensaverSource
  /** Photos source: which albums. */
  albumMode: AlbumMode
  /** Photos source, albumMode 'chosen': album ids. */
  albumIds: string[]
  /** Photos source: one of INTERVAL_SECONDS_OPTIONS. */
  intervalSeconds: number
  /** Photos source: random order (a new order each time the overlay appears) instead of album order. */
  shuffle: boolean
  /** Photos source: show each photo's caption. */
  showCaption: boolean
}

/** An hour (0-23) as the 'HH:mm' value the time picker uses. Stored settings stay whole hours. */
export function hourToHHmm(hour: number): string {
  return toHHmm(hour * 60)
}

/** The hour (0-23) of an 'HH:mm' picker value (minutes dropped: the picker offers whole hours), or null when it is not a time. */
export function hhmmToHour(value: string): number | null {
  const total = parseHHmm(value)
  return total === null ? null : Math.floor(total / 60)
}

/** The 'night' preset: from 21:00 to 06:00. */
export const NIGHT_WINDOW = { fromHour: 21, toHour: 6 } as const

export const SCREENSAVER_DEFAULTS: Readonly<ScreensaverSettings> = Object.freeze({
  // Off until a household turns it on: a wall iPad starting to dim by surprise is worse than a missing feature.
  enabled: false,
  idleMinutes: 5,
  hoursMode: 'always',
  fromHour: NIGHT_WINDOW.fromHour,
  toHour: NIGHT_WINDOW.toHour,
  source: 'clock',
  albumMode: 'marked',
  albumIds: [],
  intervalSeconds: 20,
  shuffle: true,
  showCaption: false,
})

function isHour(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 23
}

function oneOf<T extends string>(list: readonly T[], v: unknown): v is T {
  return typeof v === 'string' && (list as readonly string[]).includes(v)
}

/** A list of distinct non-empty ids; anything else is dropped (and a non-array is an empty list). */
function idList(v: unknown): string[] {
  if (!Array.isArray(v)) return []
  const out = new Set<string>()
  for (const x of v) {
    if (typeof x === 'string' && x !== '' && x.length <= 100) out.add(x)
    if (out.size >= MAX_CHOSEN_ALBUMS) break
  }
  return [...out]
}

/**
 * Narrow an untyped object to settings, with a default for every field that
 * is missing or malformed. A custom window whose two hours are equal is
 * ambiguous (nothing? all day?), so BOTH hours fall back to the defaults.
 */
export function normalizeSettings(raw: unknown): ScreensaverSettings {
  const d = SCREENSAVER_DEFAULTS
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ...d }
  const s = raw as Record<string, unknown>
  let fromHour = isHour(s.fromHour) ? s.fromHour : d.fromHour
  let toHour = isHour(s.toHour) ? s.toHour : d.toHour
  if (fromHour === toHour) {
    fromHour = d.fromHour
    toHour = d.toHour
  }
  return {
    enabled: typeof s.enabled === 'boolean' ? s.enabled : d.enabled,
    idleMinutes: (IDLE_MINUTES_OPTIONS as readonly unknown[]).includes(s.idleMinutes) ? (s.idleMinutes as number) : d.idleMinutes,
    hoursMode: oneOf(HOURS_MODES, s.hoursMode) ? s.hoursMode : d.hoursMode,
    fromHour,
    toHour,
    source: oneOf(SCREENSAVER_SOURCES, s.source) ? s.source : d.source,
    albumMode: oneOf(ALBUM_MODES, s.albumMode) ? s.albumMode : d.albumMode,
    albumIds: idList(s.albumIds),
    intervalSeconds: (INTERVAL_SECONDS_OPTIONS as readonly unknown[]).includes(s.intervalSeconds) ? (s.intervalSeconds as number) : d.intervalSeconds,
    shuffle: typeof s.shuffle === 'boolean' ? s.shuffle : d.shuffle,
    showCaption: typeof s.showCaption === 'boolean' ? s.showCaption : d.showCaption,
  }
}

/** The stored text (or null for "never saved") as settings. Never throws. */
export function parseSettings(stored: string | null): ScreensaverSettings {
  if (stored === null) return { ...SCREENSAVER_DEFAULTS }
  try {
    return normalizeSettings(JSON.parse(stored))
  } catch {
    return { ...SCREENSAVER_DEFAULTS }
  }
}

/** The text to store: always a normalized object, so a bad patch cannot be saved. */
export function serializeSettings(settings: unknown): string {
  return JSON.stringify(normalizeSettings(settings))
}

/** `current` with `patch` applied and every field checked again. */
export function applyPatch(current: ScreensaverSettings, patch: Partial<ScreensaverSettings>): ScreensaverSettings {
  return normalizeSettings({ ...current, ...patch })
}

/** The idle timeout in ms, or null when the screensaver is off (no idle detection at all). */
export function idleTimeoutMs(settings: ScreensaverSettings): number | null {
  return settings.enabled ? settings.idleMinutes * 60_000 : null
}

/** Shown under the Enable switch: the screen is held on, and Guided Access has its own Auto-Lock. */
export const KEEP_AWAKE_HINT =
  'Keeps the screen on while OpenSlate is open and the screensaver is on. If you use Guided Access, set its Display Auto-Lock to Never.'
