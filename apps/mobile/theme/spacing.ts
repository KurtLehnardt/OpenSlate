/**
 * Spacing scale for consistent layout across the app.
 * Based on a 4px grid.
 */
export const spacing = {
  /** 4px — fine adjustments */
  xs: 4,
  /** 8px — tight gaps, small padding */
  sm: 8,
  /** 12px — compact padding, chip gaps */
  md: 12,
  /** 16px — standard padding, card insets */
  lg: 16,
  /** 24px — section spacing, generous padding */
  xl: 24,
  /** 32px — large section gaps */
  xxl: 32,
} as const

/**
 * Minimum tap target size per WCAG / Apple HIG.
 */
export const MIN_TAP_TARGET = 44

export type SpacingKey = keyof typeof spacing
