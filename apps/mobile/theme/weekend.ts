/** The hour line on a shaded weekend column (Shade weekends, issue #254): derived from theme tokens only. */
import { contrastRatio, mixHex } from './color-math'
import type { Palette } from './colors'

/**
 * At least as clear on the shade as the line is on an unshaded day (up to 1.5:1). The theme's own border where it
 * reaches that; else its tertiary text colour, as soft as still does.
 */
export function shadedLine(palette: Palette, shade: string = palette.surfaceSecondary): string {
  const want = Math.min(contrastRatio(palette.border, palette.surface), 1.5)
  if (contrastRatio(palette.border, shade) >= want) return palette.border
  for (let soften = 0.95; soften > 0; soften -= 0.05) {
    const line = mixHex(palette.textTertiary, shade, soften)
    if (contrastRatio(line, shade) >= want) return line
  }
  return palette.textTertiary
}
