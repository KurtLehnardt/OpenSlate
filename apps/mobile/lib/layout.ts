/**
 * Pure responsive-layout helpers. No react-native import so they stay
 * unit-testable under plain node.
 */

export type Breakpoint = 'compact' | 'medium' | 'expanded'
export type ContentVariant = 'form' | 'reading' | 'list' | 'wide'

/** compact < 600, medium 600-899, expanded >= 900. */
export function breakpoint(w: number): Breakpoint {
  if (w >= 900) return 'expanded'
  if (w >= 600) return 'medium'
  return 'compact'
}

/** Number of grid columns that fit at `minCol` px each, clamped to [1, max]. */
export function getColumns(w: number, minCol: number, max = 4): number {
  const n = Math.floor(w / minCol)
  return Math.min(Math.max(Number.isFinite(n) ? n : 1, 1), max)
}

const MAX_CONTENT_WIDTH: Record<ContentVariant, number> = {
  form: 560,
  reading: 720,
  list: 840,
  wide: 1200,
}

export function maxContentWidth(variant: ContentVariant): number {
  return MAX_CONTENT_WIDTH[variant]
}

/** Horizontal screen padding per breakpoint. */
export function sidePadding(bp: Breakpoint): number {
  return bp === 'expanded' ? 32 : bp === 'medium' ? 24 : 16
}

/** Minimum master pane (360) plus minimum detail pane (480). */
export const SPLIT_MIN_WIDTH = 360 + 480

export function isSplit(w: number): boolean {
  return w >= SPLIT_MIN_WIDTH
}
