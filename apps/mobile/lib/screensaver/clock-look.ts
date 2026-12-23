/**
 * How the screensaver clock looks and where it sits (#333), as numbers, so
 * every rule is unit tested without React Native. The overlay
 * (components/display/Screensaver.tsx) and the live preview in the settings
 * screen (components/display/ClockOverlaySettings.tsx) both read it, so what
 * the preview shows is what the overlay draws.
 *
 * With the default settings every number here is the one the overlay used
 * before the options existed (clock-look.test.ts pins that).
 */
import { BURN_IN_MARGIN, type BurnInPosition } from './burnin'
import { CLOCK_SCRIM_PADDING, CLOCK_SCRIM_RADIUS, DATE_OPACITY_ON_PHOTO } from './legibility'
import type { ClockPosition, ClockShadow, ScreensaverSettings } from './settings'

/** The look-related slice of the settings. */
export type ClockLookSettings = Pick<
  ScreensaverSettings,
  'clockPosition' | 'clockScalePercent' | 'clockShadow' | 'clockBackgroundTransparency' | 'clockTextTransparency'
>

/** Sizes at 100 percent, in points: the clock alone on black ("big") and over a photo. */
export const CLOCK_BASE = {
  big: { time: 144, date: 32, dateMarginTop: 8, dateOpacity: 0.85 },
  photo: { time: 104, date: 30, dateMarginTop: 4, dateOpacity: DATE_OPACITY_ON_PHOTO },
} as const

/** The shadow behind the digits at 100 percent. Soft is the halo the clock always had over photos. */
export const SHADOW_BASE: Record<Exclude<ClockShadow, 'off'>, { radius: number; offsetY: number }> = {
  soft: { radius: 8, offsetY: 1 },
  strong: { radius: 16, offsetY: 2 },
}

export interface ClockLook {
  timeFontSize: number
  dateFontSize: number
  dateMarginTop: number
  timeOpacity: number
  dateOpacity: number
  /** Opacity of the black panel behind the clock over a photo (the clock alone on black has none). */
  scrimOpacity: number
  scrimPaddingHorizontal: number
  scrimPaddingVertical: number
  scrimRadius: number
  /** null for Off. Shown only over a photo: a black halo on the black screen is invisible. */
  shadow: { radius: number; offsetY: number } | null
}

const scaled = (base: number, factor: number) => Math.round(base * factor)

/** The numbers for the clock, alone on black (`onPhoto` false) or over a photo (`onPhoto` true). */
export function clockLook(s: ClockLookSettings, onPhoto: boolean): ClockLook {
  const factor = s.clockScalePercent / 100
  const base = onPhoto ? CLOCK_BASE.photo : CLOCK_BASE.big
  const textOpacity = (100 - s.clockTextTransparency) / 100
  const shadow = s.clockShadow === 'off' ? null : SHADOW_BASE[s.clockShadow]
  return {
    timeFontSize: scaled(base.time, factor),
    dateFontSize: scaled(base.date, factor),
    dateMarginTop: scaled(base.dateMarginTop, factor),
    timeOpacity: textOpacity,
    dateOpacity: base.dateOpacity * textOpacity,
    scrimOpacity: (100 - s.clockBackgroundTransparency) / 100,
    scrimPaddingHorizontal: scaled(CLOCK_SCRIM_PADDING.horizontal, factor),
    scrimPaddingVertical: scaled(CLOCK_SCRIM_PADDING.vertical, factor),
    scrimRadius: scaled(CLOCK_SCRIM_RADIUS, factor),
    shadow: shadow && { radius: scaled(shadow.radius, factor), offsetY: shadow.offsetY },
  }
}

/** The fixed place for a position, as fractions of the free space; null for 'auto' (the burn-in route). */
export function pinnedPlace(position: ClockPosition): BurnInPosition | null {
  if (position === 'auto') return null
  const [row, col] = position.split('-')
  return { x: col === 'left' ? 0 : col === 'right' ? 1 : 0.5, y: row === 'top' ? 0 : row === 'bottom' ? 1 : 0.5 }
}

export interface Insets {
  left: number
  top: number
  right: number
  bottom: number
}

export const NO_INSETS: Readonly<Insets> = Object.freeze({ left: 0, top: 0, right: 0, bottom: 0 })

/**
 * The space kept clear on each side. Never less than the burn-in margin
 * and never inside the safe area (a notch, the rounded corners, the home
 * indicator). Used for a pinned clock. The automatic, moving clock keeps the
 * plain burn-in margin on every side, as it always had, so the default look
 * does not change on any device.
 */
export function clockMargins(insets: Insets): Insets {
  return {
    left: Math.max(BURN_IN_MARGIN, insets.left),
    top: Math.max(BURN_IN_MARGIN, insets.top),
    right: Math.max(BURN_IN_MARGIN, insets.right),
    bottom: Math.max(BURN_IN_MARGIN, insets.bottom),
  }
}

/**
 * The top-left corner of a `box` placed at `pos` inside `container`, keeping
 * `margins` from each edge. A box bigger than the free space is pinned to the
 * left and top margin rather than pushed off the screen (like burnin.placeBox,
 * which this equals for equal margins).
 */
export function placeBoxWithMargins(
  pos: BurnInPosition,
  container: { width: number; height: number },
  box: { width: number; height: number },
  margins: Insets
): { left: number; top: number } {
  const freeX = Math.max(0, container.width - box.width - margins.left - margins.right)
  const freeY = Math.max(0, container.height - box.height - margins.top - margins.bottom)
  return { left: margins.left + pos.x * freeX, top: margins.top + pos.y * freeY }
}

/**
 * The next value of a stepper (the plus and minus buttons): one `step` up
 * (`direction` 1) or down (-1), landing on a multiple of `step` (a stored
 * 55 steps to 60 or 50, not 65), kept within [min, max].
 */
export function stepValue(current: number, direction: 1 | -1, step: number, min: number, max: number): number {
  const next = direction === 1 ? (Math.floor(current / step) + 1) * step : (Math.ceil(current / step) - 1) * step
  return Math.min(max, Math.max(min, next))
}
