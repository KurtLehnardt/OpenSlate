/**
 * The token vocabulary of the Skylite mobile app (`Palette`) and the original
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
  success: '#047857',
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

  /** Meal category colors (design 10.7): graphics only (dot, stripe, calendar item), never text. Tints are fills behind `textPrimary`. */
  mealSaffron: '#B45309',
  mealSaffronTint: '#F1E8E2',
  mealBasil: '#15803D',
  mealBasilTint: '#E1EDE7',
  mealRaspberry: '#BE185D',
  mealRaspberryTint: '#F2E3EA',
  mealBlueberry: '#4338CA',
  mealBlueberryTint: '#E6E6F5',

  /** Text colors */
  textPrimary: '#111827',
  textSecondary: '#6B7280',
  /** Hints, timestamps and icons that sit beside real text: 3:1 on page, card and muted surface in every theme. */
  textTertiary: '#767D8A',
  /** Placeholder text inside inputs: 4.5:1 (WCAG AA text) on page, card, muted surface and tab bar. Use for every `placeholderTextColor`. */
  placeholder: '#656C78',
  /** Placeholder text in an input drawn over a dark scrim (photo viewer caption): white at 70%, at least 4.5:1 even where the scrim sits over a white photo. */
  placeholderOnDark: 'rgba(255,255,255,0.7)',
  textDisabled: '#D1D5DB',
  /** Text drawn on top of an accent-filled surface */
  textOnAccent: '#FFFFFF',
  /** Text on a `danger` fill (destructive buttons). Picked per theme for 4.5:1. */
  textOnDanger: '#FFFFFF',
  /** Text on a `success` fill. */
  textOnSuccess: '#FFFFFF',
  /** Text on a `warning` fill. */
  textOnWarning: '#050505',
  /** Text or icon on a `taskComplete` fill. */
  textOnTaskComplete: '#050505',
  /** Danger as TEXT (errors, destructive labels) on page, card and its tint: 4.5:1. `danger` itself is a fill/icon color. */
  dangerText: '#B91C1C',
  /** Success as TEXT on page, card and its tint: 4.5:1. */
  successText: '#047857',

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
