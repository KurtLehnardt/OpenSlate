/**
 * The text size and spacing settings (#255), so the app can be read from across
 * the room. Settings of one device, like the calendar display ones: kv
 * 'display.textSize', in backups, not synced. Pure: no React, no database.
 *
 * With 'normal' and 'compact' every function here gives back what it was given,
 * so the app looks exactly as it did without the settings.
 */

export type TextSize = 'normal' | 'large' | 'xlarge'
export type Spacing = 'compact' | 'roomy'

export interface TextDisplay {
  textSize: TextSize
  spacing: Spacing
}

export const DEFAULT_TEXT_DISPLAY: TextDisplay = { textSize: 'normal', spacing: 'compact' }

/** How much each step multiplies the app's own font sizes. */
export const TEXT_SCALE: Record<TextSize, number> = { normal: 1, large: 1.25, xlarge: 1.5 }

/**
 * The setting multiplies iOS Dynamic Type, but never takes the two together
 * past this. Dynamic Type alone may go further (the accessibility sizes); the
 * setting then adds nothing.
 */
export const MAX_TOTAL_TEXT_SCALE = 2

/** React Native's own size for text that names none. */
const DEFAULT_FONT_SIZE = 14

export const TEXT_SIZE_CHOICES: readonly { value: TextSize; label: string; detail: string }[] = [
  { value: 'normal', label: 'Normal', detail: 'For reading up close' },
  { value: 'large', label: 'Large', detail: 'A quarter larger' },
  { value: 'xlarge', label: 'Extra large', detail: 'Half as large again, to read from across the room' },
]

export const SPACING_CHOICES: readonly { value: Spacing; label: string; detail: string }[] = [
  { value: 'compact', label: 'Compact', detail: 'More fits on the screen' },
  { value: 'roomy', label: 'Roomy', detail: 'More space around rows and cards' },
]

/** The stored JSON, each field read on its own; anything unknown is its default. */
export function parseTextDisplay(raw: string | null | undefined): TextDisplay {
  let stored: unknown = null
  try {
    stored = JSON.parse(raw ?? 'null')
  } catch {
    stored = null
  }
  const v = (stored ?? {}) as Partial<Record<keyof TextDisplay, unknown>>
  return {
    textSize: v.textSize === 'large' || v.textSize === 'xlarge' ? v.textSize : DEFAULT_TEXT_DISPLAY.textSize,
    spacing: v.spacing === 'roomy' ? 'roomy' : DEFAULT_TEXT_DISPLAY.spacing,
  }
}

/** The Dynamic Type scale a text really gets: capped by its maxFontSizeMultiplier (0 and null mean no cap). */
function followedScale(osScale: number, maxFontSizeMultiplier?: number | null): number {
  return maxFontSizeMultiplier && maxFontSizeMultiplier >= 1 ? Math.min(osScale, maxFontSizeMultiplier) : osScale
}

/**
 * What the app multiplies a font size by, before iOS applies Dynamic Type on
 * top: the chosen scale, held back so the two together stay within
 * MAX_TOTAL_TEXT_SCALE, and never below 1 (a larger setting never gives
 * smaller text than the normal one).
 */
export function textFactor(scale: number, osScale: number, maxFontSizeMultiplier?: number | null): number {
  const os = followedScale(osScale, maxFontSizeMultiplier)
  return Math.max(1, Math.min(scale, MAX_TOTAL_TEXT_SCALE / os))
}

/**
 * What a fixed box that holds text (a month chip, an hour row) grows by: both
 * scales together, up to the limit, also where Dynamic Type alone is past it.
 * At the normal setting TextSizeProvider hands over osScale 1, so those boxes
 * stay as they were.
 */
export function boxScale(factor: number, osScale: number): number {
  return Math.max(1, Math.min(MAX_TOTAL_TEXT_SCALE, factor * osScale))
}

export interface FontStyle {
  fontSize?: number
  lineHeight?: number
}

/**
 * The style to lay over a text's own, or null for nothing to change. `nested`:
 * a Text inside a Text, which inherits its parent's size unless it names one.
 */
export function scaledFont(style: FontStyle, factor: number, nested: boolean): FontStyle | null {
  if (factor === 1) return null
  const size = style.fontSize ?? (nested ? undefined : DEFAULT_FONT_SIZE)
  const scaled: FontStyle = {}
  if (size !== undefined) scaled.fontSize = size * factor
  if (style.lineHeight !== undefined) scaled.lineHeight = style.lineHeight * factor
  return size === undefined && style.lineHeight === undefined ? null : scaled
}

/** How much more air 'roomy' gives paddings, margins and gaps, and how much taller a row's minimum gets. */
const ROOMY_GAP = 1.5
const ROOMY_HEIGHT = 1.2

const GAP_KEYS = ['padding', 'paddingVertical', 'paddingTop', 'paddingBottom', 'marginVertical', 'marginTop', 'marginBottom', 'gap', 'rowGap']

/**
 * A stylesheet with more air in the named styles (rows, cards and the lists
 * that hold them). The 'gap' of a row that does not wrap stays: it is room
 * between things side by side, and widening it would cut their words.
 * 'compact' gives back the same object.
 */
export function roomySheet<T extends object>(sheet: T, spacing: Spacing, keys: readonly (keyof T)[]): T {
  if (spacing === 'compact') return sheet
  const out = { ...sheet }
  for (const key of keys) {
    const style: Record<string, unknown> = { ...(sheet[key] as Record<string, unknown>) }
    for (const [prop, value] of Object.entries(style)) {
      if (typeof value !== 'number' || value <= 0) continue
      if (prop === 'gap' && style.flexDirection === 'row' && !style.flexWrap) continue
      if (GAP_KEYS.includes(prop)) style[prop] = Math.round(value * ROOMY_GAP)
      else if (prop === 'minHeight') style[prop] = Math.round(value * ROOMY_HEIGHT)
    }
    out[key] = style as T[keyof T]
  }
  return out
}
