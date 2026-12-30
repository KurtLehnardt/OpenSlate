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

import { normalizeAlbumRefs, type LibraryAlbumRef } from '../photos-library/albums'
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

/**
 * Where the clock sits (#333): 'auto' keeps today's behaviour (it moves to a
 * new place every few minutes, lib/screensaver/burnin.ts); the other nine pin
 * it in one place of a three by three grid, row first.
 */
export const CLOCK_POSITIONS = [
  'auto',
  'top-left',
  'top-center',
  'top-right',
  'middle-left',
  'middle-center',
  'middle-right',
  'bottom-left',
  'bottom-center',
  'bottom-right',
] as const
export type ClockPosition = (typeof CLOCK_POSITIONS)[number]

/** The clock text shadow: Off, Soft (today's look over photos) or Strong. */
export const CLOCK_SHADOWS = ['off', 'soft', 'strong'] as const
export type ClockShadow = (typeof CLOCK_SHADOWS)[number]

/** Clock size, in percent of today's size. */
export const CLOCK_SCALE_MIN = 50
export const CLOCK_SCALE_MAX = 200
export const CLOCK_SCALE_STEP = 10

/** The panel behind the clock over photos: how see-through it is, in percent (today's panel is 60 percent opaque). */
export const CLOCK_BACKGROUND_TRANSPARENCY_MIN = 0
export const CLOCK_BACKGROUND_TRANSPARENCY_MAX = 100
export const CLOCK_BACKGROUND_TRANSPARENCY_STEP = 10

/** The clock text may be at most 80 percent see-through: it is never less than 20 percent opaque, so it cannot vanish. */
export const CLOCK_TEXT_MIN_OPACITY_PERCENT = 20
export const CLOCK_TEXT_TRANSPARENCY_MIN = 0
export const CLOCK_TEXT_TRANSPARENCY_MAX = 100 - CLOCK_TEXT_MIN_OPACITY_PERCENT
export const CLOCK_TEXT_TRANSPARENCY_STEP = 10

/**
 * How a photo moves while it is on screen: not at all (today), a slow zoom in,
 * or Ken Burns (a slow pan with a zoom, a different direction for each photo).
 */
export const PHOTO_MOTIONS = ['none', 'slow-zoom', 'ken-burns'] as const
export type PhotoMotion = (typeof PHOTO_MOTIONS)[number]

/** How one photo gives way to the next: a fade of about a second (today), or a cut in one frame. */
export const PHOTO_TRANSITIONS = ['crossfade', 'cut'] as const
export type PhotoTransition = (typeof PHOTO_TRANSITIONS)[number]

/**
 * Today on the screensaver (docs/specs/today-screen.md 8): a band with the next event and tonight's dinner, without the
 * event's title ('times') or with it ('titles').
 */
export const TODAY_BANDS = ['off', 'times', 'titles'] as const
export type TodayBand = (typeof TODAY_BANDS)[number]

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
  /**
   * Photos source: albums of this device's Photos library (iCloud Photos included), read in place, never
   * imported (docs/specs/photos-library-albums.md). Played together with the imported albums above.
   * Device only like every field here: each device chooses from its own library, and only the choice is kept.
   */
  libraryAlbums: LibraryAlbumRef[]
  /** Photos source: one of INTERVAL_SECONDS_OPTIONS. */
  intervalSeconds: number
  /** Photos source: random order (a new order each time the overlay appears) instead of album order. */
  shuffle: boolean
  /** Photos source: show each photo's caption. */
  showCaption: boolean
  /** The clock's place: 'auto' (it moves every few minutes) or one of nine fixed places. */
  clockPosition: ClockPosition
  /** The clock's size in percent of today's size, a whole number from CLOCK_SCALE_MIN to CLOCK_SCALE_MAX. */
  clockScalePercent: number
  clockShadow: ClockShadow
  /** How see-through the panel behind the clock is over photos, whole percent 0 to 100. */
  clockBackgroundTransparency: number
  /** How see-through the clock text is, whole percent 0 to CLOCK_TEXT_TRANSPARENCY_MAX. */
  clockTextTransparency: number
  /** Photos source: how a photo moves while it shows. Never applies with Reduce Motion, and videos never move. */
  photoMotion: PhotoMotion
  /** Photos source: the change from one photo to the next. A cut is instant; with Reduce Motion every change is a cut. */
  photoTransition: PhotoTransition
  /** Photos source: videos start without sound each time the screensaver appears. The speaker button on a video turns sound on for that showing only. */
  videosMuted: boolean
  /** The band with the next event and dinner. Missing: not chosen, so it follows the device (today-band.ts bandChoice). */
  today?: TodayBand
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
  // None: until the person adds library albums, nothing reads the photo library.
  libraryAlbums: [],
  intervalSeconds: 20,
  shuffle: true,
  showCaption: false,
  // These five reproduce the overlay as it was before they existed (#333).
  clockPosition: 'auto',
  clockScalePercent: 100,
  clockShadow: 'soft',
  clockBackgroundTransparency: 40,
  clockTextTransparency: 0,
  // These two reproduce the slideshow as it was before they existed: photos stand still and fade into each other.
  photoMotion: 'none',
  photoTransition: 'crossfade',
  // As before: every video starts muted.
  videosMuted: true,
})

function isHour(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 23
}

function oneOf<T extends string>(list: readonly T[], v: unknown): v is T {
  return typeof v === 'string' && (list as readonly string[]).includes(v)
}

/** A whole number clamped into [min, max]; a missing or non-numeric value is the default (a number that is not whole is rounded). */
function clampedInt(v: unknown, min: number, max: number, fallback: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback
  return Math.min(max, Math.max(min, Math.round(v)))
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
    libraryAlbums: normalizeAlbumRefs(s.libraryAlbums),
    intervalSeconds: (INTERVAL_SECONDS_OPTIONS as readonly unknown[]).includes(s.intervalSeconds) ? (s.intervalSeconds as number) : d.intervalSeconds,
    shuffle: typeof s.shuffle === 'boolean' ? s.shuffle : d.shuffle,
    showCaption: typeof s.showCaption === 'boolean' ? s.showCaption : d.showCaption,
    clockPosition: oneOf(CLOCK_POSITIONS, s.clockPosition) ? s.clockPosition : d.clockPosition,
    clockScalePercent: clampedInt(s.clockScalePercent, CLOCK_SCALE_MIN, CLOCK_SCALE_MAX, d.clockScalePercent),
    clockShadow: oneOf(CLOCK_SHADOWS, s.clockShadow) ? s.clockShadow : d.clockShadow,
    clockBackgroundTransparency: clampedInt(
      s.clockBackgroundTransparency,
      CLOCK_BACKGROUND_TRANSPARENCY_MIN,
      CLOCK_BACKGROUND_TRANSPARENCY_MAX,
      d.clockBackgroundTransparency
    ),
    clockTextTransparency: clampedInt(s.clockTextTransparency, CLOCK_TEXT_TRANSPARENCY_MIN, CLOCK_TEXT_TRANSPARENCY_MAX, d.clockTextTransparency),
    photoMotion: oneOf(PHOTO_MOTIONS, s.photoMotion) ? s.photoMotion : d.photoMotion,
    photoTransition: oneOf(PHOTO_TRANSITIONS, s.photoTransition) ? s.photoTransition : d.photoTransition,
    videosMuted: typeof s.videosMuted === 'boolean' ? s.videosMuted : d.videosMuted,
    ...(oneOf(TODAY_BANDS, s.today) ? { today: s.today } : null),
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
  'Keeps the screen on while OpenSlate is open and the screensaver is on. If you use Guided Access, set its Display Auto-Lock to Never, or to a time if you use Sleep mode.'
