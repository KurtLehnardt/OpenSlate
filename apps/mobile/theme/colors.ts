/**
 * Centralized color constants for the Skylite mobile app.
 * All screens should reference these instead of inline hex values.
 *
 * Two complete palettes are defined with identical keys. Pick one at runtime
 * through `useAppTheme()` (see ./useAppTheme) rather than importing `darkColors`
 * directly — that hook owns the light/dark decision for the whole app.
 */

/** Light palette — the app's current default. */
export const colors = {
  /** Primary brand blue — buttons, links, FABs, active tabs.
   *  Runtime accent is provided by ThemeContext; this constant is the default. */
  primary: '#3B82F6',
  /** Darker primary for pressed / header text */
  primaryDark: '#1D4ED8',
  /** Light primary for backgrounds, highlights */
  primaryLight: '#EFF6FF',
  /** Selected / hover background */
  primarySelected: '#DBEAFE',

  /** Indigo accent — settings, rewards, devices */
  accent: '#4F46E5',
  accentLight: '#EEF2FF',

  /** Success green */
  success: '#059669',
  successLight: '#ECFDF5',

  /** Warning amber */
  warning: '#F59E0B',
  warningLight: '#FEF3C7',

  /** Danger red */
  danger: '#DC2626',
  dangerLight: '#FEE2E2',

  /** Meals / recipe purple */
  purple: '#7B1FA2',
  purpleLight: '#F3E5F5',

  /** Text colors */
  textPrimary: '#111827',
  textSecondary: '#6B7280',
  textTertiary: '#9CA3AF',
  textDisabled: '#D1D5DB',
  /** Text drawn on top of an accent-filled surface */
  textOnAccent: '#FFFFFF',

  /** Background colors */
  background: '#F8F9FA',
  surface: '#FFFFFF',
  surfaceSecondary: '#F3F4F6',

  /** Border colors */
  border: '#E5E7EB',
  borderLight: '#F3F4F6',
  borderInput: '#D1D5DB',

  /** Overlay */
  overlay: 'rgba(0,0,0,0.4)',
  overlayDark: 'rgba(0,0,0,0.7)',

  /** Task complete swipe */
  taskComplete: '#34C759',

  /** Star / reward gold */
  gold: '#FCD34D',
  goldText: '#92400E',

  /** Current time indicator */
  currentTime: '#EF4444',

  /** White */
  white: '#FFFFFF',
  /** Black */
  black: '#000000',
} as const

export type ColorKey = keyof typeof colors
export type Palette = { [K in ColorKey]: string }

/**
 * Dark palette. Every key in `colors` has a counterpart here so a component can
 * swap palettes wholesale without branching on individual colors.
 *
 * NOT yet wired up app-wide — see `useAppTheme()` for why.
 */
export const darkColors: Palette = {
  primary: '#60A5FA',
  primaryDark: '#93C5FD',
  primaryLight: '#1E3A5F',
  primarySelected: '#1E40AF',

  accent: '#818CF8',
  accentLight: '#312E81',

  success: '#34D399',
  successLight: '#064E3B',

  warning: '#FBBF24',
  warningLight: '#451A03',

  danger: '#F87171',
  dangerLight: '#450A0A',

  purple: '#C084FC',
  purpleLight: '#3B0764',

  textPrimary: '#F9FAFB',
  textSecondary: '#9CA3AF',
  textTertiary: '#6B7280',
  textDisabled: '#4B5563',
  textOnAccent: '#0B0F19',

  background: '#0B0F19',
  surface: '#151A24',
  surfaceSecondary: '#1F2532',

  border: '#2A3040',
  borderLight: '#1F2532',
  borderInput: '#3A4150',

  overlay: 'rgba(0,0,0,0.6)',
  overlayDark: 'rgba(0,0,0,0.85)',

  taskComplete: '#30D158',

  gold: '#FCD34D',
  goldText: '#FDE68A',

  currentTime: '#F87171',

  white: '#FFFFFF',
  black: '#000000',
}

export const lightColors: Palette = colors
