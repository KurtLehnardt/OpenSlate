/**
 * Screensaver settings parsing.
 *
 * Household `settings` arrives from the database as untyped JSON, so every
 * field has to be narrowed before use. That narrowing lived as a module-private
 * function inside `lib/hooks/use-screensaver.tsx`, which made it untestable
 * without pulling React and a server action into the test process.
 *
 * NOTE (handoff): `lib/hooks/use-screensaver.tsx` still carries its own private
 * copy of `parseSettings`/`DEFAULTS`. It should import from here and delete the
 * local definitions -- that file is owned by another change in flight.
 */

export type TransitionStyle = 'fade' | 'slide' | 'ken-burns'
export type PhotoOrder = 'shuffle' | 'newest' | 'oldest'

export interface ScreensaverSettings {
  screensaver_idle_timeout: number
  screensaver_cycle_interval: number
  screensaver_transition: TransitionStyle
  screensaver_photo_order: PhotoOrder
}

export const SCREENSAVER_DEFAULTS: ScreensaverSettings = {
  screensaver_idle_timeout: 300000, // 5 min
  screensaver_cycle_interval: 10000, // 10 sec
  screensaver_transition: 'fade',
  screensaver_photo_order: 'shuffle',
}

const TRANSITION_STYLES: TransitionStyle[] = ['fade', 'slide', 'ken-burns']
const PHOTO_ORDERS: PhotoOrder[] = ['shuffle', 'newest', 'oldest']

/**
 * Narrow an untyped household `settings` blob to screensaver settings,
 * substituting the default for any field that is missing or malformed.
 *
 * Each field falls back independently: one bad value does not discard the
 * others.
 */
export function parseSettings(settings: unknown): ScreensaverSettings {
  if (!settings || typeof settings !== 'object') return SCREENSAVER_DEFAULTS
  const s = settings as Record<string, unknown>

  return {
    screensaver_idle_timeout:
      typeof s.screensaver_idle_timeout === 'number' &&
      Number.isFinite(s.screensaver_idle_timeout)
        ? s.screensaver_idle_timeout
        : SCREENSAVER_DEFAULTS.screensaver_idle_timeout,
    screensaver_cycle_interval:
      typeof s.screensaver_cycle_interval === 'number' &&
      Number.isFinite(s.screensaver_cycle_interval)
        ? s.screensaver_cycle_interval
        : SCREENSAVER_DEFAULTS.screensaver_cycle_interval,
    screensaver_transition: TRANSITION_STYLES.includes(
      s.screensaver_transition as TransitionStyle
    )
      ? (s.screensaver_transition as TransitionStyle)
      : SCREENSAVER_DEFAULTS.screensaver_transition,
    screensaver_photo_order: PHOTO_ORDERS.includes(
      s.screensaver_photo_order as PhotoOrder
    )
      ? (s.screensaver_photo_order as PhotoOrder)
      : SCREENSAVER_DEFAULTS.screensaver_photo_order,
  }
}
