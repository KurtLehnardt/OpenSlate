/**
 * The colour of a list (#249, lists.color): the same palette as events
 * (lib/event-colors.ts); null is the default look. Restore and sync accept any
 * #RRGGBB, so a colour from outside the palette (a newer app) is drawn too.
 */
import { eventColorOption, isEventColor } from './event-colors'

/** The colour to draw a list in, or null for the default look (also for a stored value that is no colour). */
export function listColorOf(list: { color?: string | null }): string | null {
  return isEventColor(list.color) ? list.color.trim() : null
}

/** What VoiceOver says for a list's colour: "Teal color", or "Custom color" outside the palette. */
export function listColorName(color: string): string {
  const option = eventColorOption(color)
  return option ? `${option.name} color` : 'Custom color'
}
