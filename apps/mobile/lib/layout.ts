/**
 * Pure responsive-layout helpers. No react-native import so they stay
 * unit-testable under plain node.
 *
 * Note for FlatList callers: numColumns cannot change on the fly, so set
 * key={cols} on the list whenever the column count can change.
 */

export type Breakpoint = 'compact' | 'medium' | 'expanded'
export type ContentVariant = 'form' | 'reading' | 'list' | 'wide'

/** compact < 600, medium 600-899, expanded >= 900. */
export function breakpoint(w: number): Breakpoint {
  if (w >= 900) return 'expanded'
  if (w >= 600) return 'medium'
  return 'compact'
}

/**
 * Number of grid columns that fit at `minCol` px each with `gap` px between
 * columns, clamped to [1, max]. n columns need n*minCol + (n-1)*gap, so
 * n = floor((w + gap) / (minCol + gap)).
 */
export function getColumns(w: number, minCol: number, max = 4, gap = 0): number {
  const cap = max < 1 ? 1 : max
  const n = Math.floor((w + gap) / (minCol + gap))
  return Math.min(Math.max(Number.isFinite(n) ? n : 1, 1), cap)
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

/** Minimum detail pane width. */
export const DETAIL_MIN_WIDTH = 480

/** Default master pane width. */
export const DEFAULT_MASTER_WIDTH = 340

/** True when `width` fits the master pane plus the minimum detail pane. */
export function isSplit(width: number, masterWidth = DEFAULT_MASTER_WIDTH): boolean {
  return width >= masterWidth + DETAIL_MIN_WIDTH
}
