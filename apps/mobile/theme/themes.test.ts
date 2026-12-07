import { describe, expect, it } from 'vitest'
import { colors } from './colors'
import { contrastRatio, hexToRgba, mixHex, oklchToRgba, rgbaToHex } from './color-math'
import {
  DEFAULT_THEME_MODE,
  THEME_LIST,
  THEME_MODES,
  THEMES,
  buildPalette,
  isThemeMode,
  nativeSchemeFor,
  resolveThemeName,
} from './themes'
import { WEB_THEME_NAMES, WEB_THEME_TOKENS, WEB_TOKEN_NAMES } from './web-themes'

// Fixture, deliberately not read from apps/web: when the web adds, renames or
// drops a theme this list (and web-themes.ts) must be updated on purpose.
// Source: Theme type in apps/web/src/components/providers/theme-provider.tsx
// and THEME_OPTIONS in .../household/settings/settings-form.tsx.
const WEB_THEMES_FIXTURE = [
  { name: 'light', label: 'Light', dark: false },
  { name: 'dark', label: 'Dark', dark: true },
  { name: 'high-contrast', label: 'High Contrast', dark: false },
  { name: 'sepia', label: 'Sepia', dark: false },
  { name: 'pastel', label: 'Pastel (Skylight)', dark: false },
] as const

const PALETTE_KEYS = Object.keys(colors).sort()

describe('theme registry', () => {
  it('lists every web theme, in the web order, with the web labels', () => {
    expect([...WEB_THEME_NAMES]).toEqual(WEB_THEMES_FIXTURE.map((t) => t.name))
    expect(THEME_LIST.map((t) => [t.name, t.label, t.isDark])).toEqual(
      WEB_THEMES_FIXTURE.map((t) => [t.name, t.label, t.dark]),
    )
    expect(Object.keys(THEMES).sort()).toEqual(WEB_THEMES_FIXTURE.map((t) => t.name).sort())
  })

  it('offers every theme plus auto as a mode, and defaults to the web default', () => {
    expect([...THEME_MODES]).toEqual([...WEB_THEMES_FIXTURE.map((t) => t.name), 'auto'])
    expect(DEFAULT_THEME_MODE).toBe('pastel')
  })

  it.each(WEB_THEMES_FIXTURE.map((t) => t.name))('%s has every web token', (name) => {
    expect(Object.keys(WEB_THEME_TOKENS[name]).sort()).toEqual([...WEB_TOKEN_NAMES].sort())
    for (const token of WEB_TOKEN_NAMES) {
      expect(() => oklchToRgba(WEB_THEME_TOKENS[name][token]), `${name} ${token}`).not.toThrow()
    }
  })

  it.each(WEB_THEMES_FIXTURE.map((t) => t.name))('%s palette has every mobile token with a valid color', (name) => {
    const palette = THEMES[name].palette
    expect(Object.keys(palette).sort()).toEqual(PALETTE_KEYS)
    for (const [key, value] of Object.entries(palette)) {
      expect(value, `${name}.${key}`).toMatch(/^(#[0-9A-F]{6}|rgba\(0,0,0,0\.\d+\))$/)
    }
  })

  it('maps the web tokens onto the palette', () => {
    // Spot values: Tailwind's neutral scale is what the web light/dark themes use.
    const light = THEMES.light.palette
    expect([light.background, light.textPrimary, light.primary, light.textOnAccent, light.border]).toEqual([
      '#FFFFFF',
      '#0A0A0A',
      '#171717',
      '#FAFAFA',
      '#E5E5E5',
    ])
    const dark = THEMES.dark.palette
    expect([dark.background, dark.surface, dark.textPrimary, dark.primary, dark.textSecondary]).toEqual([
      '#0A0A0A',
      '#171717',
      '#FAFAFA',
      '#E5E5E5',
      '#A1A1A1',
    ])
    // Dark's translucent border is composited over its background: white at 10% over #0A0A0A.
    expect(dark.border).toBe(mixHex('#0A0A0A', '#FFFFFF', 0.1))
    // Pastel is teal on warm off-white (the web CSS comments say rgb(45,128,134) / rgb(255,254,249), approximately).
    const pastel = THEMES.pastel.palette
    expect(pastel.background).toBe('#FEFDF9')
    const teal = hexToRgba(pastel.primary)
    expect(Math.abs(teal.r - 45)).toBeLessThan(10)
    expect(Math.abs(teal.g - 128)).toBeLessThan(10)
    expect(Math.abs(teal.b - 134)).toBeLessThan(10)
  })

  it('builds the same palette twice (pure)', () => {
    expect(buildPalette('sepia')).toEqual(THEMES.sepia.palette)
  })
})

describe('mode resolution', () => {
  it('uses the chosen theme regardless of the device', () => {
    expect(resolveThemeName('pastel', 'dark')).toBe('pastel')
    expect(resolveThemeName('dark', 'light')).toBe('dark')
  })

  it('auto follows the device, defaulting to light', () => {
    expect(resolveThemeName('auto', 'dark')).toBe('dark')
    expect(resolveThemeName('auto', 'light')).toBe('light')
    expect(resolveThemeName('auto', null)).toBe('light')
    expect(resolveThemeName('auto', undefined)).toBe('light')
  })

  it('tells the OS the scheme of the theme, or hands back control for auto', () => {
    expect(nativeSchemeFor('dark')).toBe('dark')
    for (const name of ['light', 'high-contrast', 'sepia', 'pastel'] as const) {
      expect(nativeSchemeFor(name)).toBe('light')
    }
    expect(nativeSchemeFor('auto')).toBeNull()
  })

  it('recognises only real modes', () => {
    for (const m of THEME_MODES) expect(isThemeMode(m)).toBe(true)
    for (const bad of ['', 'Dark', 'blue', 'system', null, undefined, 3]) expect(isThemeMode(bad)).toBe(false)
  })
})

describe('color math', () => {
  it('converts oklch to hex', () => {
    expect(rgbaToHex(oklchToRgba('oklch(1 0 0)'))).toBe('#FFFFFF')
    expect(rgbaToHex(oklchToRgba('oklch(0 0 0)'))).toBe('#000000')
    expect(rgbaToHex(oklchToRgba('oklch(0.145 0 0)'))).toBe('#0A0A0A')
    expect(oklchToRgba('oklch(1 0 0 / 10%)').a).toBeCloseTo(0.1)
    expect(() => oklchToRgba('rgb(0,0,0)')).toThrow()
  })

  it('computes WCAG contrast', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5)
    expect(contrastRatio('#FFFFFF', '#FFFFFF')).toBeCloseTo(1, 5)
    expect(contrastRatio('#777777', '#FFFFFF')).toBeCloseTo(4.48, 2)
  })
})

// ---------------------------------------------------------------------------
// Contrast (WCAG 2.x AA, 4.5:1 for body text)
// ---------------------------------------------------------------------------

const MIN_BODY_CONTRAST = 4.5

const BODY_PAIRS = [
  ['textPrimary', 'background'],
  ['textPrimary', 'surface'],
  ['textSecondary', 'background'],
  ['textSecondary', 'surface'],
  ['textOnAccent', 'primary'],
  // What the tab bar and rail actually render (app/(tabs)/_layout.tsx, RailTabBar):
  // inactive label, active label, and the bar's own text.
  ['textSecondary', 'tabBar'],
  ['tabBarActive', 'tabBar'],
  ['tabBarForeground', 'tabBar'],
  // Primary-colored text (links, "+ Add") on the page and on cards.
  ['primary', 'background'],
  ['primary', 'surface'],
] as const

/**
 * Pairs that come out of the WEB theme values below 4.5:1. They are kept as the
 * web has them (same values on both platforms) and recorded here instead of
 * silently changed. Fix them on the web first, then in web-themes.ts, then
 * delete the entry: the test below fails if an entry stops being low, so the
 * list cannot go stale.
 */
const KNOWN_LOW_CONTRAST: ReadonlyArray<{ theme: string; fg: string; bg: string; note: string }> = [
  {
    theme: 'pastel',
    fg: 'textSecondary',
    bg: 'surface',
    note: 'web --muted-foreground oklch(0.55 0 0) on --card oklch(0.97 0.008 90) is 4.48:1; passes on --background (4.80:1)',
  },
  {
    theme: 'pastel',
    fg: 'textSecondary',
    bg: 'tabBar',
    note: 'inactive tab label: web --muted-foreground on --sidebar (light teal) is 4.14:1; the best inactive token available (textTertiary is 2.0:1)',
  },
  {
    theme: 'pastel',
    fg: 'tabBarActive',
    bg: 'tabBar',
    note: 'active tab label: web --primary teal on --sidebar light teal is 3.96:1 (passes the 3:1 icon check below)',
  },
  {
    theme: 'pastel',
    fg: 'primary',
    bg: 'surface',
    note: 'primary-colored text on cards: web --primary on --card is 4.28:1; passes on --background (4.59:1)',
  },
]

const isKnown = (theme: string, fg: string, bg: string) =>
  KNOWN_LOW_CONTRAST.some((k) => k.theme === theme && k.fg === fg && k.bg === bg)

describe('contrast', () => {
  const cases = THEME_LIST.flatMap((t) => BODY_PAIRS.map(([fg, bg]) => [t.name, fg, bg] as const))

  it.each(cases)('%s: %s on %s is at least 4.5:1 (or listed as known low)', (theme, fg, bg) => {
    const palette = THEMES[theme].palette
    const ratio = contrastRatio(palette[fg], palette[bg])
    if (isKnown(theme, fg, bg)) {
      expect(ratio).toBeLessThan(MIN_BODY_CONTRAST)
    } else {
      expect(ratio).toBeGreaterThanOrEqual(MIN_BODY_CONTRAST)
    }
  })

  it('every known-low entry names a real theme and tokens', () => {
    for (const k of KNOWN_LOW_CONTRAST) {
      expect(THEMES[k.theme as keyof typeof THEMES], k.theme).toBeDefined()
      expect(PALETTE_KEYS).toContain(k.fg)
      expect(PALETTE_KEYS).toContain(k.bg)
      expect(k.note.length).toBeGreaterThan(0)
    }
  })

  it('the active tab tint is legible on the tab bar (3:1, icon-sized)', () => {
    for (const t of THEME_LIST) {
      expect(contrastRatio(t.palette.tabBarActive, t.palette.tabBar), t.name).toBeGreaterThanOrEqual(3)
    }
  })
})
