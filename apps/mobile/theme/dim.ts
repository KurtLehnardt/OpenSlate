/**
 * The colours of a past event (Dim past events, issue #254). Not an opacity:
 * the fill is mixed towards the surface and the text is chosen on the result,
 * so text stays at 4.5:1 for every member colour in every theme.
 */
import { contrastRatio, mixHex, readableOn } from './color-math'
import type { Palette } from './colors'

/** How far a past event's fill moves towards the surface. */
export const DIM_MIX = 0.65

const HEX = /^#[0-9a-f]{6}$/i

export function dimmedColors(color: string, palette: Palette): { fill: string; text: string } {
  const own = HEX.test(color.trim()) ? color.trim() : palette.primary
  const fill = mixHex(own, palette.surface, DIM_MIX)
  const ink = readableOn(fill)
  // The softest ink that still reads: less strong than on the other events where the fill allows it.
  for (const soften of [0.4, 0.3, 0.2, 0.1]) {
    const text = mixHex(ink, fill, soften)
    if (contrastRatio(text, fill) >= 4.5) return { fill, text }
  }
  return { fill, text: ink }
}
