/**
 * The token vocabulary of the OpenSlate mobile app (`Palette`) and the original
 * classic-blue light palette, kept for the two places that cannot call a hook
 * (ErrorBoundary is a class component) and as the shape reference.
 *
 * Every theme in ./themes has exactly these keys. Read the active palette
 * through `useAppTheme()` (see ./useAppTheme); do not import `colors` in
 * components that can use the hook.
 */

/** Classic palette: the mobile app's colors before the web themes were ported. */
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

  /** Tab bar / side rail (web --sidebar*) */
  tabBar: '#FFFFFF',
  tabBarForeground: '#111827',
  tabBarActive: '#3B82F6',
  tabBarBorder: '#E5E7EB',

  /** Focus ring (web --ring) */
  ring: '#93C5FD',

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
