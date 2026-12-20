import { describe, expect, it } from 'vitest'
import { THEME_LIST } from '../../theme/themes'
import { compositeOver, contrastRatio, hexToRgba, rgbaToHex } from '../../theme/color-math'
import { CLOCK_SCRIM_OPACITY, CLOCK_SCRIM_PADDING, DATE_OPACITY_ON_PHOTO, PHOTO_SCRIM_OPACITY } from './legibility'
import { BURN_IN_MARGIN } from './burnin'

const AA_TEXT = 4.5

/** The color a text pixel sits on: `scrim` at `alpha` over a photo pixel. */
const under = (scrim: string, alpha: number, photo: string) => rgbaToHex(compositeOver({ ...hexToRgba(scrim), a: alpha }, hexToRgba(photo)))

describe.each(THEME_LIST.map((t) => [t.name, t.palette] as const))('clock legibility, %s theme', (_name, palette) => {
  it('the time reaches 4.5:1 on a pure white photo', () => {
    const bg = under(palette.black, CLOCK_SCRIM_OPACITY, '#FFFFFF')
    expect(contrastRatio(palette.white, bg)).toBeGreaterThanOrEqual(AA_TEXT)
  })

  it('the date reaches 4.5:1 on a pure white photo (its opacity blends the white toward the scrim)', () => {
    const bg = under(palette.black, CLOCK_SCRIM_OPACITY, '#FFFFFF')
    const date = rgbaToHex(compositeOver({ ...hexToRgba(palette.white), a: DATE_OPACITY_ON_PHOTO }, hexToRgba(bg)))
    expect(contrastRatio(date, bg)).toBeGreaterThanOrEqual(AA_TEXT)
  })

  it('and on every grey photo, which is easier than white', () => {
    for (const v of [0, 64, 128, 192, 255]) {
      const photo = rgbaToHex({ r: v, g: v, b: v, a: 1 })
      expect(contrastRatio(palette.white, under(palette.black, CLOCK_SCRIM_OPACITY, photo))).toBeGreaterThanOrEqual(AA_TEXT)
    }
  })
})

describe('legibility rules', () => {
  it('the old whole-photo scrim alone was not enough (the reason for the clock scrim)', () => {
    expect(contrastRatio('#FFFFFF', under('#000000', 0.38, '#FFFFFF'))).toBeLessThan(AA_TEXT)
  })

  it('the photo scrim is lighter than the clock scrim', () => {
    expect(PHOTO_SCRIM_OPACITY).toBeLessThan(CLOCK_SCRIM_OPACITY)
  })

  it('the clock scrim stays on screen at every burn-in place', () => {
    expect(BURN_IN_MARGIN).toBeGreaterThanOrEqual(Math.max(CLOCK_SCRIM_PADDING.horizontal, CLOCK_SCRIM_PADDING.vertical))
  })
})
