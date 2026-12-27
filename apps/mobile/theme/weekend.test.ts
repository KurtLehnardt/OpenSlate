/** The hour line on a weekend column shows as well as the line on a weekday, in every theme. */
import { describe, expect, it } from 'vitest'
import { colors as classic, type Palette } from './colors'
import { contrastRatio } from './color-math'
import { THEME_LIST } from './themes'
import { shadedLine } from './weekend'

const PALETTES: [string, Palette][] = [...THEME_LIST.map((t) => [t.name, t.palette] as [string, Palette]), ['classic', classic as Palette]]

describe.each(PALETTES)('%s', (_name, p) => {
  const on = (color: string) => contrastRatio(color, p.surfaceSecondary)
  const usual = Math.min(contrastRatio(p.border, p.surface), 1.5)

  it('is at least as clear on the shade as the border is on a weekday', () => {
    expect(on(shadedLine(p))).toBeGreaterThanOrEqual(usual)
  })

  it('stays a quiet line: the theme border, or no stronger than it needs to be', () => {
    const line = shadedLine(p)
    if (line !== p.border) expect(on(line)).toBeLessThan(usual + 0.25)
  })
})
