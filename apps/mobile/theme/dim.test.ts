/** The colours of a past event: fainter than the event's own, and text on them still 4.5:1 in every theme. */
import { describe, expect, it } from 'vitest'
import { MEMBER_COLORS } from '../lib/member-colors'
import { colors as classic, type Palette } from './colors'
import { contrastRatio, readableOn } from './color-math'
import { dimmedColors } from './dim'
import { THEME_LIST } from './themes'

const PALETTES: [string, Palette][] = [...THEME_LIST.map((t) => [t.name, t.palette] as [string, Palette]), ['classic', classic as Palette]]

/** Every colour an event can be drawn in: members, the accent, meal categories, and a sample of the whole cube. */
function eventColors(p: Palette): string[] {
  const steps = ['00', '40', '80', 'C0', 'FF']
  const cube = steps.flatMap((r) => steps.flatMap((g) => steps.map((b) => `#${r}${g}${b}`)))
  return [...MEMBER_COLORS, p.primary, p.mealSaffron, p.mealBasil, p.mealRaspberry, p.mealBlueberry, ...cube]
}

describe.each(PALETTES)('%s', (_name, p) => {
  it('text on a dimmed event reaches 4.5:1 for any colour', () => {
    for (const c of eventColors(p)) {
      const d = dimmedColors(c, p)
      expect(contrastRatio(d.text, d.fill), `${c} on ${d.fill}`).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('the fill moves towards the surface, and the text towards the fill', () => {
    for (const c of MEMBER_COLORS) {
      const d = dimmedColors(c, p)
      expect(contrastRatio(d.fill, p.surface), c).toBeLessThan(contrastRatio(c, p.surface))
      expect(contrastRatio(d.text, d.fill), c).toBeLessThanOrEqual(contrastRatio(readableOn(d.fill), d.fill))
    }
  })
})

describe('a colour that cannot be read', () => {
  it('is dimmed as the accent is', () => {
    const p = THEME_LIST[0].palette
    expect(dimmedColors('', p)).toEqual(dimmedColors(p.primary, p))
    expect(dimmedColors('teal', p)).toEqual(dimmedColors(p.primary, p))
  })
})
