/**
 * What the chore tile of the Today screen shows (docs/specs/today-screen.md 3.3, 3.5, 4). The rows are the chore wall's
 * own columns (lib/task-wall.ts) in the scope "all", which is the scope of the wall that the tile opens: which chores
 * count today, skips, repeats, routines and people are decided there and nowhere else. Pure.
 */
import { textWidth } from './text-width'
import type { TodayMetrics } from './layout'
import { TILE_EDGE } from './layout'
import { buildWallColumns, type WallColumn } from '../task-wall'
import type { ProgressMember, ProgressTask } from '../task-progress'

/** More rows than this: one fewer is shown, and a line says how many are left. */
export const MAX_CHORE_ROWS = 8
/** From this many rows on they stand in two columns, without bars. */
export const PAIRS_FROM = 5
/** Between the avatar, the words and the count of a row. */
export const CHORE_GAP = 8

/** What the tile says when nobody has one. */
export const NO_CHORES_TODAY = 'No chores today'

/** Everybody with a chore that counts today, then "Anyone" for the chores of nobody in particular. */
export function choreColumns<T extends ProgressTask>(
  tasks: readonly T[],
  members: readonly ProgressMember[],
  tz: string,
  today: string,
  now: Date,
): WallColumn<T>[] {
  // In the scope "all" the routine block decides nothing that is counted; the board asks for one all the same.
  return buildWallColumns(tasks, members, tz, now, undefined, { scope: 'all', block: 'morning', today }).filter((c) => c.total > 0)
}

/** The rows drawn, and those that the "+2 more" line stands for. */
export function choreRows<T>(rows: readonly T[]): { shown: readonly T[]; hidden: readonly T[] } {
  if (rows.length <= MAX_CHORE_ROWS) return { shown: rows, hidden: [] }
  return { shown: rows.slice(0, MAX_CHORE_ROWS - 1), hidden: rows.slice(MAX_CHORE_ROWS - 1) }
}

/** A count as a row shows it: "3/5", or the number alone, with a check mark beside it, when all are done. */
export const choreCount = ({ done, total }: { done: number; total: number }): { all: boolean; text: string } =>
  done === total ? { all: true, text: String(total) } : { all: false, text: `${done}/${total}` }

/**
 * Whether the rows stand in two columns in a tile `width` wide: when there are many, and every count shows whole beside
 * its avatar. The name below it may be cut.
 */
export function inPairs(
  { factor, size, avatar, tile, tileGap }: TodayMetrics,
  width: number,
  rows: readonly { done: number; total: number }[],
): boolean {
  if (rows.length < PAIRS_FROM) return false
  const column = (width - 2 * (tile.paddingHorizontal + TILE_EDGE.border) - tileGap) / 2
  const count = (row: { done: number; total: number }) => {
    const { all, text } = choreCount(row)
    return (textWidth(text, size.chorePairCount) + (all ? size.chorePairCount + TILE_EDGE.iconGap : 0)) * factor
  }
  return column - avatar - CHORE_GAP >= Math.max(...rows.map(count))
}

/** The chore wall with that column in view; its Exit leads back to Today (app/(tabs)/tasks/index.tsx). */
export function choreWallHref(columnId?: string): string {
  const member = columnId ? `&member=${encodeURIComponent(columnId)}` : ''
  return `/(tabs)/tasks?wall=1${member}&from=today`
}
