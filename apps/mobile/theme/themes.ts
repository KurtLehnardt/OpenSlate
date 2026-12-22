/**
 * Theme registry: the web app's color themes as mobile palettes.
 *
 * TOKEN MAPPING (web CSS variable -> mobile Palette key). The web values live
 * untouched in ./web-themes.ts (oklch); they are converted to sRGB hex here.
 * Colors with alpha (dark `--border: oklch(1 0 0 / 10%)`) are composited over
 * the theme's `--background`, so every palette entry is an opaque #RRGGBB.
 *
 *   --background               background
 *   --card                     surface            (cards, sheets, rows)
 *   --muted                    surfaceSecondary
 *   --foreground               textPrimary
 *   --muted-foreground         textSecondary      (nudged to 4.5:1 on background, card, muted and sidebar)
 *   --primary                  primary            (also the app-wide `accent`)
 *   --primary-foreground       textOnAccent
 *   --secondary                primaryLight       (tinted fill behind primary things)
 *   --accent                   accent
 *   --destructive              danger
 *   --border                   border
 *   --input                    borderInput
 *   --ring                     ring
 *   --sidebar                  tabBar
 *   --sidebar-foreground       tabBarForeground
 *   --primary                  tabBarActive       (NOT --sidebar-primary: the web paints that as a
 *                                                  fill behind white text, while mobile tints the icon and
 *                                                  label; dark's blue fill is only 2.6:1 on its sidebar)
 *   --sidebar-border           tabBarBorder
 *
 * DERIVED (the web has no such token; same rule for every theme):
 *   primaryDark      mix(primary, foreground, 35%), nudged to 4.5:1 on primaryLight and primarySelected (pressed state / header text)
 *   primarySelected  mix(secondary, primary, 15%)         selected row
 *   accentLight      mix(accent, background, 90% | 82%)   light themes | dark theme
 *   dangerLight      mix(danger, background, 90% | 82%)
 *   borderLight      mix(border, background, 50%)
 *   textTertiary     mix(textSecondary, background, 40%), nudged to 3:1 on page, card, muted and tab bar
 *   placeholder      same mix, nudged to 4.5:1 on the same surfaces (every TextInput placeholderTextColor)
 *   placeholderOnDark  constant white at 70% for inputs over overlayDark
 *   placeholderOnDark  white at 70% (rgba), for inputs over overlayDark; contrast.test.ts checks it over any photo
 *   textDisabled     mix(textSecondary, background, 65%)
 *   success, warning, purple, taskComplete, gold, currentTime and their *Light
 *   tints: the web has no status colors, so these keep the mobile app's own
 *   hues (SEMANTIC_*), tinted into the theme the same way as accentLight.
 *   high-contrast uses the darker SEMANTIC_HIGH_CONTRAST hues.
 *   overlay / overlayDark: black scrims, heavier on the dark theme.
 *   textOnDanger / textOnSuccess / textOnWarning / textOnTaskComplete: white or
 *   near-black, whichever reads better on that fill (readableOn).
 *   meal* (saffron, basil, raspberry, blueberry): the category swatches (design 10.7), graphics only, in the semantic
 *   groups; meal*Tint = mix(swatch, background, 90% | 82%) like accentLight, a fill behind textPrimary only.
 *   dangerText / successText: the fill color nudged to 4.5:1 for use as text.
 *   white / black: constants.
 *
 * Not ported (no mobile use): --popover*, --secondary-foreground,
 * --accent-foreground, --chart-1..5, --sidebar-primary*, --sidebar-accent*,
 * --sidebar-ring, --radius.
 *
 * Modes: like the web, a stored choice is a theme name or 'auto'. 'auto'
 * follows the device appearance (light or dark); the web's 'auto' follows the
 * household sleep schedule first and the device second, and the mobile app has
 * no such schedule.
 */
import { mixHex, oklchToRgba, compositeOver, rgbaToHex, hexToRgba, ensureContrast, readableOn } from './color-math'
import type { Palette } from './colors'
import {
  WEB_THEME_NAMES,
  WEB_THEME_TOKENS,
  type ThemeName,
  type WebTokenName,
  type WebTokens,
} from './web-themes'

export { WEB_THEME_NAMES, type ThemeName }

export type ThemeMode = ThemeName | 'auto'

export const THEME_MODES: readonly ThemeMode[] = [...WEB_THEME_NAMES, 'auto']

/** The web's default theme (ThemeProvider initialMode ?? 'pastel'). */
export const DEFAULT_THEME_MODE: ThemeMode = 'pastel'

/** Web labels (settings-form.tsx THEME_OPTIONS). */
const LABELS: Record<ThemeName, string> = {
  light: 'Light',
  dark: 'Dark',
  'high-contrast': 'High Contrast',
  sepia: 'Sepia',
  pastel: 'Pastel (Skylight)',
}

type Semantic = Pick<
  Palette,
  'success' | 'warning' | 'purple' | 'taskComplete' | 'gold' | 'goldText' | 'currentTime' | 'mealSaffron' | 'mealBasil' | 'mealRaspberry' | 'mealBlueberry'
>

const SEMANTIC_LIGHT: Semantic = {
  success: '#047857',
  warning: '#F59E0B',
  purple: '#7B1FA2',
  taskComplete: '#34C759',
  gold: '#FCD34D',
  goldText: '#92400E',
  currentTime: '#EF4444',
  mealSaffron: '#B45309',
  mealBasil: '#15803D',
  mealRaspberry: '#BE185D',
  mealBlueberry: '#4338CA',
}

const SEMANTIC_DARK: Semantic = {
  success: '#34D399',
  warning: '#FBBF24',
  purple: '#C084FC',
  taskComplete: '#30D158',
  gold: '#FCD34D',
  goldText: '#FDE68A',
  currentTime: '#F87171',
  mealSaffron: '#FBBF24',
  mealBasil: '#4ADE80',
  mealRaspberry: '#F472B6',
  mealBlueberry: '#A5B4FC',
}

const SEMANTIC_HIGH_CONTRAST: Semantic = {
  success: '#047857',
  warning: '#B45309',
  purple: '#6B21A8',
  taskComplete: '#15803D',
  gold: '#FCD34D',
  goldText: '#78350F',
  currentTime: '#B91C1C',
  mealSaffron: '#B45309',
  mealBasil: '#15803D',
  mealRaspberry: '#BE185D',
  mealBlueberry: '#4338CA',
}

const SEMANTIC: Record<ThemeName, Semantic> = {
  light: SEMANTIC_LIGHT,
  dark: SEMANTIC_DARK,
  'high-contrast': SEMANTIC_HIGH_CONTRAST,
  sepia: SEMANTIC_LIGHT,
  pastel: SEMANTIC_LIGHT,
}

const IS_DARK: Record<ThemeName, boolean> = {
  light: false,
  dark: true,
  'high-contrast': false,
  sepia: false,
  pastel: false,
}

/** Build a palette from one web theme. Pure; exported for tests. */
export function buildPalette(name: ThemeName, tokens: WebTokens = WEB_THEME_TOKENS[name]): Palette {
  const isDark = IS_DARK[name]
  const background = rgbaToHex(compositeOver(oklchToRgba(tokens.background), { r: 255, g: 255, b: 255, a: 1 }))
  const bgRgba = hexToRgba(background)
  const hex = (token: WebTokenName) => rgbaToHex(compositeOver(oklchToRgba(tokens[token]), bgRgba))

  const foreground = hex('foreground')
  const primary = hex('primary')
  const secondary = hex('secondary')
  const accent = hex('accent')
  const danger = hex('destructive')
  const border = hex('border')
  const rawMutedForeground = hex('muted-foreground')
  const tint = (color: string) => mixHex(color, background, isDark ? 0.82 : 0.9)
  const sem = SEMANTIC[name]
  const primarySelected = mixHex(secondary, primary, 0.15)
  const surface = hex('card')
  const surfaceSecondary = hex('muted')
  // Text-grade variants: the fill colors above stay as the web / semantic tables
  // have them; these are nudged only as far as needed for 4.5:1 on the page, the
  // card, the muted surface and the color's own tint.
  // Secondary text sits on the page, cards, the muted surface (chips, segments) and the
  // tab bar. The web value is 3.87:1 on Pastel's muted surface and 4.35:1 on Light's, so it is
  // nudged only as far as needed (Dark and High Contrast already pass and are untouched).
  const mutedForeground = ensureContrast(
    rawMutedForeground,
    [background, surface, surfaceSecondary, hex('sidebar')],
    4.5,
    isDark ? 'lighten' : 'darken',
  )
  // Tertiary text and placeholders: start from the softer mix, then nudge only as far as
  // needed. Tertiary (hints, icons) needs 3:1; placeholders are text a person must read
  // (a wall-mounted iPad, older eyes), so they get 4.5:1.
  const softText = mixHex(mutedForeground, background, 0.4)
  const inputSurfaces = [background, surface, surfaceSecondary, hex('sidebar')]
  const textTertiary = ensureContrast(softText, inputSurfaces, 3, isDark ? 'lighten' : 'darken')
  const placeholder = ensureContrast(softText, inputSurfaces, 4.5, isDark ? 'lighten' : 'darken')
  const textGrade = (color: string) =>
    ensureContrast(color, [background, surface, surfaceSecondary, tint(color)], 4.5, isDark ? 'lighten' : 'darken')
  const dangerText = textGrade(danger)
  const successText = textGrade(sem.success)

  return {
    primary,
    primaryDark: ensureContrast(mixHex(primary, foreground, 0.35), [secondary, primarySelected], 4.5, isDark ? 'lighten' : 'darken'),
    primaryLight: secondary,
    primarySelected,

    accent,
    accentLight: tint(accent),

    success: sem.success,
    successLight: tint(sem.success),

    warning: sem.warning,
    warningLight: tint(sem.warning),

    danger,
    dangerLight: tint(danger),

    purple: sem.purple,
    purpleLight: tint(sem.purple),

    textPrimary: foreground,
    textSecondary: mutedForeground,
    textTertiary,
    placeholder,
    placeholderOnDark: 'rgba(255,255,255,0.7)',
    textDisabled: mixHex(mutedForeground, background, 0.65),
    textOnAccent: hex('primary-foreground'),
    textOnDanger: readableOn(danger),
    textOnSuccess: readableOn(sem.success),
    textOnWarning: readableOn(sem.warning),
    textOnTaskComplete: readableOn(sem.taskComplete),
    dangerText,
    successText,

    background,
    surface,
    surfaceSecondary,

    border,
    borderLight: mixHex(border, background, 0.5),
    borderInput: hex('input'),

    tabBar: hex('sidebar'),
    tabBarForeground: hex('sidebar-foreground'),
    tabBarActive: primary,
    tabBarBorder: hex('sidebar-border'),

    ring: hex('ring'),

    overlay: isDark ? 'rgba(0,0,0,0.6)' : 'rgba(0,0,0,0.4)',
    overlayDark: isDark ? 'rgba(0,0,0,0.85)' : 'rgba(0,0,0,0.7)',

    taskComplete: sem.taskComplete,

    gold: sem.gold,
    goldText: sem.goldText,

    currentTime: sem.currentTime,

    mealSaffron: sem.mealSaffron,
    mealSaffronTint: tint(sem.mealSaffron),
    mealBasil: sem.mealBasil,
    mealBasilTint: tint(sem.mealBasil),
    mealRaspberry: sem.mealRaspberry,
    mealRaspberryTint: tint(sem.mealRaspberry),
    mealBlueberry: sem.mealBlueberry,
    mealBlueberryTint: tint(sem.mealBlueberry),

    white: '#FFFFFF',
    black: '#000000',
  }
}

export interface ThemeDefinition {
  name: ThemeName
  /** The web's label for this theme. */
  label: string
  isDark: boolean
  palette: Palette
}

export const THEMES: Record<ThemeName, ThemeDefinition> = Object.fromEntries(
  WEB_THEME_NAMES.map((name) => [name, { name, label: LABELS[name], isDark: IS_DARK[name], palette: buildPalette(name) }]),
) as Record<ThemeName, ThemeDefinition>

/** Themes in the web picker's order. */
export const THEME_LIST: readonly ThemeDefinition[] = WEB_THEME_NAMES.map((n) => THEMES[n])

export type SystemScheme = 'light' | 'dark' | null | undefined

/** The theme to render for a stored mode. 'auto' follows the device; unknown scheme means light. */
export function resolveThemeName(mode: ThemeMode, systemScheme: SystemScheme): ThemeName {
  if (mode === 'auto') return systemScheme === 'dark' ? 'dark' : 'light'
  return mode
}

/**
 * What to tell the OS (Appearance.setColorScheme) so native chrome (keyboard,
 * alerts, pickers, status bar) matches the theme. `null` hands control back to
 * the device for 'auto'.
 */
export function nativeSchemeFor(mode: ThemeMode): 'light' | 'dark' | null {
  if (mode === 'auto') return null
  return IS_DARK[mode] ? 'dark' : 'light'
}

export function isThemeMode(value: unknown): value is ThemeMode {
  return typeof value === 'string' && (THEME_MODES as readonly string[]).includes(value)
}
