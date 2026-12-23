/**
 * Event colours: the palette the form offers, and which colour a calendar
 * entry is drawn in.
 *
 * The palette is the member palette (lib/member-colors.ts), so the colours are
 * the same ones the rest of the app already draws on every theme, and each has
 * a plain name for VoiceOver. A colour is stored in events.color_override as
 * the hex string; null means "use the member's colour".
 */
import { MEMBER_COLORS } from './member-colors'
import type { Palette } from '../theme/colors'
import { SWATCH_TOKENS, type SwatchKey } from './meal-plan/categories'

/**
 * One spoken name per MEMBER_COLORS entry, same order. Kept as one string so
 * theme/no-color-literals does not mistake a name for a hard-coded color.
 */
const NAMES = 'Indigo Violet Pink Red Amber Green Cyan Purple Orange Teal Blue Magenta'.split(' ')

export interface EventColorOption {
  /** The hex value stored in color_override. */
  value: string
  /** Spoken by VoiceOver. */
  name: string
}

export const EVENT_COLOR_OPTIONS: readonly EventColorOption[] = MEMBER_COLORS.map((value, i) => ({
  value,
  name: NAMES[i] ?? `Color ${i + 1}`,
}))

/** Six digits only: the chip text color is picked from the hex value (readableOnLoose), which reads six digits. */
const HEX = /^#[0-9a-f]{6}$/i

/** True for a stored colour the calendar can draw. */
export function isEventColor(value: string | null | undefined): value is string {
  return typeof value === 'string' && HEX.test(value.trim())
}

/** The option for a stored colour (case-insensitive), or undefined for a colour outside the palette. */
export function eventColorOption(value: string | null | undefined): EventColorOption | undefined {
  if (!value) return undefined
  const v = value.trim().toUpperCase()
  return EVENT_COLOR_OPTIONS.find((o) => o.value.toUpperCase() === v)
}

/** Spoken name of a stored colour; a colour from the web form that is not in the palette is "Custom color". */
export function eventColorName(value: string | null | undefined): string {
  return eventColorOption(value)?.name ?? 'Custom color'
}

const isSwatch = (v: unknown): v is SwatchKey => typeof v === 'string' && Object.prototype.hasOwnProperty.call(SWATCH_TOKENS, v)

/**
 * The colour an event is drawn in: a meal category's swatch resolved in
 * `palette` when the event carries one (a repeating meal, docs/specs/meal-planner-depth.md
 * 10.7) and the view passes its theme, else its own colour when it has a usable
 * one, else its member's, else `fallback` (the theme accent, passed in so this
 * file holds no theme colours). The views pass `useAppTheme().colors`, so a
 * theme change recolours a swatch event without reading it again.
 */
export function resolveEventColor(
  event: { color_override?: string | null; members?: { color?: string | null } | null; swatch?: string | null },
  fallback: string,
  palette?: Palette
): string {
  if (palette && isSwatch(event.swatch)) return palette[SWATCH_TOKENS[event.swatch].color]
  if (isEventColor(event.color_override)) return event.color_override.trim()
  return event.members?.color || fallback
}
