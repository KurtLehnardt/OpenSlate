import { describe, expect, it } from 'vitest'
import { colors, type Palette } from './colors'
import { compositeOver, contrastRatio, ensureContrast, hexToRgba, mixHex, readableOn, readableOnLoose, rgbaToHex, withAlpha, type Rgba } from './color-math'
import { THEME_LIST, THEMES } from './themes'

const AA_TEXT = 4.5
const AA_NON_TEXT = 3

type Key = keyof Palette

/** Parse `rgba(r,g,b,a)` as the palette writes it. */
function parseRgba(input: string): Rgba {
  const m = /^rgba\((\d+),(\d+),(\d+),([\d.]+)\)$/.exec(input)
  if (!m) throw new Error(`Expected rgba(r,g,b,a), got ${input}`)
  return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: Number(m[4]) }
}

/**
 * Every foreground/background pair the converted screens draw. All of them must
 * reach WCAG AA (4.5:1) in every theme. Pairs the web values leave below 4.5 are
 * not listed here; themes.test.ts records those as known-low.
 */
const TEXT_PAIRS: ReadonlyArray<readonly [Key, Key]> = [
  // Body text on every surface a screen paints.
  ['textPrimary', 'background'],
  ['textPrimary', 'surface'],
  ['textPrimary', 'surfaceSecondary'],
  ['textPrimary', 'primaryLight'],
  ['textPrimary', 'primarySelected'],
  ['textPrimary', 'accentLight'],
  ['textPrimary', 'dangerLight'],
  ['textPrimary', 'successLight'],
  ['textPrimary', 'warningLight'],
  ['textPrimary', 'purpleLight'],
  ['textPrimary', 'tabBar'],
  ['textSecondary', 'background'],
  ['textSecondary', 'surface'],
  ['textSecondary', 'surfaceSecondary'],
  ['textSecondary', 'tabBar'],
  // Placeholders sit in inputs painted on the page, card or muted surface.
  ['placeholder', 'background'],
  ['placeholder', 'surface'],
  ['placeholder', 'surfaceSecondary'],
  ['placeholder', 'tabBar'],
  // Text on filled controls.
  ['textOnAccent', 'primary'],
  ['textOnAccent', 'purple'],
  ['textOnDanger', 'danger'],
  ['textOnSuccess', 'success'],
  ['textOnWarning', 'warning'],
  ['textOnTaskComplete', 'taskComplete'],
  // Status text on the page, cards and the muted surface.
  ['dangerText', 'background'],
  ['dangerText', 'surface'],
  ['dangerText', 'surfaceSecondary'],
  ['dangerText', 'dangerLight'],
  ['successText', 'background'],
  ['successText', 'surface'],
  ['successText', 'surfaceSecondary'],
  ['successText', 'successLight'],
  // Warning banner, purple chips, selected rows.
  ['goldText', 'warningLight'],
  ['goldText', 'surface'],
  ['purple', 'purpleLight'],
  ['purple', 'surface'],
  ['primaryDark', 'primaryLight'],
  ['primaryDark', 'primarySelected'],
]

describe('theme contrast: every token pair, every theme', () => {
  const cases = THEME_LIST.flatMap((t) => TEXT_PAIRS.map(([fg, bg]) => [t.name, fg, bg] as const))

  it.each(cases)('%s: %s on %s is at least 4.5:1', (theme, fg, bg) => {
    const p = THEMES[theme].palette
    expect(contrastRatio(p[fg], p[bg])).toBeGreaterThanOrEqual(AA_TEXT)
  })

  it.each(THEME_LIST.map((t) => t.name))('%s: icon-sized status colors reach 3:1 on the card where they are used', (theme) => {
    const p = THEMES[theme].palette
    // danger/success are fills and icons; warning and gold are star/indicator fills that stay
    // decorative (they always sit next to text), so they are not asserted here.
    expect(contrastRatio(p.success, p.surface)).toBeGreaterThanOrEqual(AA_NON_TEXT)
    expect(contrastRatio(p.dangerText, p.surface)).toBeGreaterThanOrEqual(AA_NON_TEXT)
  })

  const INPUT_SURFACES: readonly Key[] = ['background', 'surface', 'surfaceSecondary', 'tabBar']

  it.each(THEME_LIST.map((t) => t.name))('%s: textTertiary reaches 3:1 on every input surface', (theme) => {
    const p = THEMES[theme].palette
    for (const bg of INPUT_SURFACES) expect(contrastRatio(p.textTertiary, p[bg]), bg).toBeGreaterThanOrEqual(AA_NON_TEXT)
  })

  it.each(THEME_LIST.map((t) => t.name))('%s: placeholder is never lighter than textTertiary and never darker than textPrimary', (theme) => {
    const p = THEMES[theme].palette
    for (const bg of INPUT_SURFACES) {
      expect(contrastRatio(p.placeholder, p[bg]), bg).toBeGreaterThanOrEqual(contrastRatio(p.textTertiary, p[bg]))
      expect(contrastRatio(p.placeholder, p[bg]), bg).toBeLessThan(contrastRatio(p.textPrimary, p[bg]))
    }
  })

  it.each(THEME_LIST.map((t) => t.name))('%s: placeholderOnDark reaches 4.5:1 on overlayDark over black and over a white photo', (theme) => {
    const p = THEMES[theme].palette
    const over = (fg: string, bg: string) => rgbaToHex(compositeOver(parseRgba(fg), hexToRgba(bg)))
    for (const photo of ['#000000', '#FFFFFF']) {
      const scrim = over(p.overlayDark, photo)
      expect(contrastRatio(over(p.placeholderOnDark, scrim), scrim), `over ${photo}`).toBeGreaterThanOrEqual(AA_TEXT)
    }
    // The classic constant is drawn over the same scrim.
    const classicScrim = over(colors.overlayDark, '#FFFFFF')
    expect(contrastRatio(over(colors.placeholderOnDark, classicScrim), classicScrim)).toBeGreaterThanOrEqual(AA_TEXT)
  })

  it('the classic palette constant meets the same placeholder and tertiary floors', () => {
    for (const bg of [colors.background, colors.surface, colors.surfaceSecondary]) {
      expect(contrastRatio(colors.placeholder, bg)).toBeGreaterThanOrEqual(AA_TEXT)
      expect(contrastRatio(colors.textTertiary, bg)).toBeGreaterThanOrEqual(AA_NON_TEXT)
    }
  })

  it('the classic palette constant has the same keys as every theme', () => {
    for (const t of THEME_LIST) expect(Object.keys(t.palette).sort()).toEqual(Object.keys(colors).sort())
  })
})

/**
 * Meal category swatches (design 10.7). The swatch is graphics only (3:1, WCAG 1.4.11) on the page, card and muted
 * surface; only `textPrimary` is drawn on a tint (4.5:1). Checked in every theme of THEME_LIST and in the classic
 * `colors` palette, which THEME_LIST does not include.
 */
const SWATCHES = [
  ['mealSaffron', 'mealSaffronTint'],
  ['mealBasil', 'mealBasilTint'],
  ['mealRaspberry', 'mealRaspberryTint'],
  ['mealBlueberry', 'mealBlueberryTint'],
] as const
const SWATCH_SURFACES: readonly Key[] = ['background', 'surface', 'surfaceSecondary']
const palettes: ReadonlyArray<readonly [string, Palette, boolean]> = [
  ...THEME_LIST.map((t) => [t.name, t.palette, t.isDark] as const),
  ['classic', colors as Palette, false],
]

describe('meal category swatches: every theme and the classic palette', () => {
  const cases = palettes.flatMap(([name, p]) => SWATCHES.map(([swatch, tint]) => [name, p, swatch, tint] as const))

  it.each(cases.map(([name, p, swatch, tint]) => ({ name, p, swatch, tint })))('$name: $swatch reaches 3:1 on the page, card and muted surface', ({ p, swatch }) => {
    for (const bg of SWATCH_SURFACES) expect(contrastRatio(p[swatch], p[bg]), bg).toBeGreaterThanOrEqual(AA_NON_TEXT)
  })

  it.each(cases.map(([name, p, swatch, tint]) => ({ name, p, swatch, tint })))('$name: textPrimary reaches 4.5:1 on $tint', ({ p, tint }) => {
    expect(contrastRatio(p.textPrimary, p[tint])).toBeGreaterThanOrEqual(AA_TEXT)
  })

  it.each(palettes.map(([name, p, dark]) => [name, p, dark] as const))('%s: each tint is the swatch mixed 90 percent (82 in dark) into the page', (_name, p, dark) => {
    for (const [swatch, tint] of SWATCHES) expect(p[tint], tint).toBe(mixHex(p[swatch], p.background, dark ? 0.82 : 0.9))
  })

  it('uses the design colors: light family and classic, and dark', () => {
    const light = ['#B45309', '#15803D', '#BE185D', '#4338CA']
    const dark = ['#FBBF24', '#4ADE80', '#F472B6', '#A5B4FC']
    for (const [name, p, isDark] of palettes) expect(SWATCHES.map(([s]) => p[s]), name).toEqual(isDark ? dark : light)
  })
})

describe('readableOn', () => {
  it('picks white on dark fills and near-black on light fills', () => {
    expect(readableOn('#000000')).toBe('#FFFFFF')
    expect(readableOn('#1D4ED8')).toBe('#FFFFFF')
    expect(readableOn('#FFFFFF')).toBe('#050505')
    expect(readableOn('#FCD34D')).toBe('#050505')
  })

  it('reaches at least 4.5:1 on every member and reward color the app ships', async () => {
    const { MEMBER_COLORS } = await import('../lib/member-colors')
    const { REWARD_ICONS } = await import('../lib/reward-image')
    const all = [...MEMBER_COLORS, ...REWARD_ICONS.map((r) => r.color)]
    expect(all.length).toBeGreaterThan(20)
    for (const c of all) {
      expect(contrastRatio(readableOn(c), c), c).toBeGreaterThanOrEqual(AA_TEXT)
    }
  })

  it('reaches at least 4.5:1 for any color at all (sampled over the RGB cube)', () => {
    const steps = [0, 51, 102, 153, 204, 255]
    const h = (n: number) => n.toString(16).padStart(2, '0')
    for (const r of steps) for (const g of steps) for (const b of steps) {
      const c = `#${h(r)}${h(g)}${h(b)}`
      expect(contrastRatio(readableOn(c), c), c).toBeGreaterThanOrEqual(AA_TEXT)
    }
  })

  it('readableOnLoose falls back for a missing or malformed color', () => {
    expect(readableOnLoose(undefined)).toBe('#FFFFFF')
    expect(readableOnLoose('')).toBe('#FFFFFF')
    expect(readableOnLoose('red')).toBe('#FFFFFF')
    expect(readableOnLoose('#FFFF00')).toBe('#050505')
  })
})

describe('withAlpha and ensureContrast', () => {
  it('formats rgba', () => {
    expect(withAlpha('#FFFFFF', 0.85)).toBe('rgba(255,255,255,0.85)')
    expect(withAlpha('#000000', 2)).toBe('rgba(0,0,0,1)')
  })

  it('leaves a passing color alone and nudges a failing one', () => {
    expect(ensureContrast('#000000', ['#FFFFFF'], 4.5, 'darken')).toBe('#000000')
    const nudged = ensureContrast('#E85A48', ['#FFFFFF'], 4.5, 'darken')
    expect(nudged).not.toBe('#E85A48')
    expect(contrastRatio(nudged, '#FFFFFF')).toBeGreaterThanOrEqual(4.5)
  })
})
