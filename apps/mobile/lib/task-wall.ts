/**
 * Pure logic for the Tasks wall display (issue #166): the columns (one per
 * active member, plus one for chores anyone may do) and what a tap on a chore
 * does. No react-native import, so it stays unit-testable under plain node.
 *
 * Counting is lib/task-progress.ts, so a column header, a progress bar and a
 * task card always agree.
 */
import type { DeviceMode } from './device-mode'
import { markDoneRoute } from './mark-done-for'
import { avatarOf } from './member-assign'
import { completionState } from './tasks-segment'
import { boardInfo, countsInProgress, type BoardInfo, type BoardInput, type BoardableTask } from './task-board'
import { householdDayWindow, type DayWindow } from './taskDay'
import {
  activeAssignees,
  activeMembers,
  isDoneForMember,
  memberProgress,
  progressLabel,
  isSkippedFor,
  todayState,
  type ProgressMember,
  type ProgressTask,
} from './task-progress'

export interface WallItem<T> {
  task: T
  /** Done (or skipped) today for the column's member (anyone, for the Anyone column). */
  done: boolean
  /** Handled today by a skip only (schema v9): shown with a skip mark instead of a tick. */
  skipped: boolean
  /** The task's board info as the column's member sees it (with `board` given to buildWallColumns). */
  board?: BoardInfo
}

export interface WallColumn<T> {
  /** members.avatar_url as stored (#257), absent without one. */
  avatar_url?: string | null
  /** Member id, or ANYONE_COLUMN_ID. */
  id: string
  /** The member, or null for the Anyone column. */
  memberId: string | null
  name: string
  color: string | null
  done: number
  total: number
  percent: number
  a11yLabel: string
  items: WallItem<T>[]
}

/** Id of the column for chores nobody (active) is assigned to. */
export const ANYONE_COLUMN_ID = 'anyone'
export const ANYONE_COLUMN_NAME = 'Anyone'

/**
 * The wall's columns: one per ACTIVE member with their chores (alone or
 * shared, input order kept so a tap never moves a chore), then an "Anyone"
 * column for unassigned chores (or chores whose members were all removed),
 * only when there are some. Members with no chores keep their column.
 */
export function buildWallColumns<T extends ProgressTask>(
  tasks: readonly T[],
  members: readonly ProgressMember[],
  tz: string,
  now: Date = new Date(),
  /** The household day, computed once for every chore (and the progress counts) below. */
  window: DayWindow = householdDayWindow(tz, now),
  /**
   * The board (lib/task-board.ts) to show: with it every column is the board
   * as ITS member sees it (a one-off or after-completion chore is done per
   * member; overdue is per member), "Now" keeps what is due now for that
   * member, and the counts are of what is due today. Without it every chore
   * of the member is listed and counted by the day's completions alone.
   */
  board?: Omit<BoardInput, 'viewerId' | 'activeMemberIds' | 'window' | 'tz' | 'now'>,
): Array<WallColumn<T>> {
  const active = activeMembers(members)
  const activeIds = active.map((m) => m.id)
  const activeSet = new Set(activeIds)
  const states = tasks.map((task) => ({ task, assignees: activeAssignees(task, activeSet), today: todayState(task, tz, now, window) }))
  const progress = new Map(memberProgress(tasks, members, tz, now, window).map((p) => [p.memberId, p]))

  /** The items of one column: the board as `viewerId` sees it, or the plain day state. */
  const itemsFor = (list: typeof states, viewerId: string | null): { items: Array<WallItem<T>>; done: number; total: number } => {
    const items: Array<WallItem<T>> = []
    let done = 0
    let total = 0
    for (const s of list) {
      if (board) {
        const info = boardInfo(
          s.task as unknown as BoardableTask,
          { ...board, tz, now, viewerId, activeMemberIds: activeIds, window },
          window,
          { today: s.today, streak: false },
        )
        if (board.scope === 'now' && !info.now) continue
        items.push({ task: s.task, done: info.done, skipped: info.skipped, board: info })
        if (countsInProgress(info, board.scope)) {
          total++
          if (info.done) done++
        }
      } else {
        const item = viewerId
          ? { task: s.task, done: isDoneForMember({ ...s.task, ...s.today }, viewerId, activeIds), skipped: isSkippedFor({ ...s.task, ...s.today }, viewerId, activeIds) }
          : { task: s.task, done: completionState({ ...s.task, ...s.today, category: null }, null, activeIds).done, skipped: isSkippedFor({ ...s.task, ...s.today }, null, activeIds) }
        items.push(item)
        total++
        if (item.done) done++
      }
    }
    return { items, done, total }
  }

  const columns: Array<WallColumn<T>> = active.map((m) => {
    const p = progress.get(m.id)!
    const col = itemsFor(states.filter((s) => s.assignees.includes(m.id)), m.id)
    const percent = col.total > 0 ? Math.round((col.done / col.total) * 100) : 0
    return {
      id: m.id,
      memberId: m.id,
      name: p.name,
      color: p.color,
      ...avatarOf(p),
      done: col.done,
      total: col.total,
      percent,
      a11yLabel: progressLabel(p.name, col.done, col.total),
      items: col.items,
    }
  })

  const anyone = states.filter((s) => s.assignees.length === 0)
  const anyoneCol = itemsFor(anyone, null)
  if (anyoneCol.items.length > 0) {
    const items = anyoneCol.items
    const done = anyoneCol.done
    columns.push({
      id: ANYONE_COLUMN_ID,
      memberId: null,
      name: ANYONE_COLUMN_NAME,
      color: null,
      done,
      total: anyoneCol.total,
      percent: anyoneCol.total > 0 ? Math.round((done / anyoneCol.total) * 100) : 0,
      a11yLabel: progressLabel(ANYONE_COLUMN_NAME, done, anyoneCol.total),
      items,
    })
  }
  return columns
}

export type WallTap =
  /** Nothing to do: already done today, or the column's member is not in the household any more. */
  | { kind: 'ignore'; reason: 'done' | 'unavailable' | 'not-due' }
  /** The viewer's own column, or any member's column on a shared display: complete it for them (free, no PIN). */
  | { kind: 'complete'; memberId: string }
  /** Crediting someone else, or anyone: open "Mark done for…", which asks for admin access. */
  | { kind: 'sheet'; preselectId: string | null }

export interface WallTapInput {
  task: Pick<ProgressTask, 'assigned_member_id' | 'memberIds'>
  /** The tapped column's member, or null for the Anyone column. */
  columnMemberId: string | null
  /** Already done today in that column (WallItem.done). */
  done: boolean
  /**
   * Whether the chore is due today for the column (BoardInfo day.dueToday;
   * default true). One that is not due (shown under Show all) cannot be done
   * early from the wall: it would not count for its schedule.
   */
  dueToday?: boolean
  /** The device's current member, or null. */
  viewerId: string | null | undefined
  activeMemberIds: readonly string[]
  /** This device's mode (issue #366); default 'personal'. */
  deviceMode?: DeviceMode
}

/**
 * What a tap on a chore in the wall does. The tap names who the chore is for
 * (the column), so the rules of "Mark done for…" (lib/mark-done-for.ts, issue
 * #202 and #218) apply to that member, not to whoever the device's profile is:
 * - done already: ignored (a completion cannot be undone from here);
 * - the viewer's own column: completes for the viewer, no PIN (markDoneRoute
 *   'self', which holds for every task the viewer is an assignee of);
 * - another member's column: opens the sheet with that member preselected;
 *   completeTaskFor then asks for admin access to credit them (PIN rules,
 *   issue #96). The sheet also stops a stray touch from crediting a child;
 * - the Anyone column: opens the sheet (nobody preselected) so whoever did it
 *   is credited, never silently the profile on the wall.
 * On a SHARED display (issue #366) the column names who the chore is for, so
 * a tap in any member's column completes it for that member at once, with no
 * sheet and no PIN (an Undo toast follows); the Anyone column still asks
 * "Who did it?", with no PIN.
 */
export function wallTapRoute(input: WallTapInput): WallTap {
  const { task, columnMemberId, done, viewerId, activeMemberIds } = input
  if (done) return { kind: 'ignore', reason: 'done' }
  if (input.dueToday === false) return { kind: 'ignore', reason: 'not-due' }
  if (columnMemberId === null) return { kind: 'sheet', preselectId: null }
  if (!activeMemberIds.includes(columnMemberId)) return { kind: 'ignore', reason: 'unavailable' }
  if (input.deviceMode === 'shared') return { kind: 'complete', memberId: columnMemberId }
  if (viewerId && viewerId === columnMemberId && markDoneRoute(task, viewerId, activeMemberIds).kind === 'self') {
    return { kind: 'complete', memberId: columnMemberId }
  }
  return { kind: 'sheet', preselectId: columnMemberId }
}

/**
 * VoiceOver label of a chore on the wall, saying whose chore it is:
 * "Take out bins, Ann's chore, 2 stars, not done" ("anyone's chore" in the
 * Anyone column).
 */
export function wallItemLabel(title: string, starValue: number, done: boolean, columnName: string, skipped = false): string {
  const stars = Math.max(0, Math.floor(starValue || 0))
  const state = skipped ? 'skipped today' : done ? 'done today' : 'not done'
  return `${title}, ${choreOwnerPhrase(columnName)}, ${stars} ${stars === 1 ? 'star' : 'stars'}, ${state}`
}

/** "Ann's chore"; "anyone's chore" for the Anyone column; "James' chore" for a name ending in s. */
export function choreOwnerPhrase(columnName: string): string {
  const name = columnName.trim() || 'Someone'
  if (name === ANYONE_COLUMN_NAME) return "anyone's chore"
  return `${name}${/s$/i.test(name) ? "'" : "'s"} chore`
}

/**
 * VoiceOver hint of a chore on the wall: what a double tap does, which depends
 * on the route (and, for the sheet, whether a PIN can follow: never on a
 * shared display).
 */
export function wallTapHint(route: WallTap, opts: { memberName?: string; deviceMode?: DeviceMode } = {}): string | undefined {
  if (route.kind === 'complete') return opts.memberName ? `Double tap to mark done for ${opts.memberName}` : 'Double tap to mark done'
  if (route.kind === 'sheet') {
    return opts.deviceMode === 'shared' ? 'Double tap to choose who did it' : 'Double tap to choose who did it. A security PIN may be needed'
  }
  return undefined
}

/**
 * One completion per key at a time. A second tap on a chore whose completion is
 * still running is dropped; taps on other chores are not (so one slow
 * completion never blocks the rest of the wall).
 */
export function createInFlight(): {
  /** Runs `run` unless `key` is running; returns false when it was dropped. The key is freed when `run` settles. */
  start(key: string, run: () => Promise<unknown>, onError: (error: unknown) => void): boolean
  has(key: string): boolean
} {
  const keys = new Set<string>()
  return {
    has: (key) => keys.has(key),
    start(key, run, onError) {
      if (keys.has(key)) return false
      keys.add(key)
      let p: Promise<unknown>
      try {
        p = run()
      } catch (error) {
        keys.delete(key)
        onError(error)
        return true
      }
      p.catch(onError).finally(() => keys.delete(key))
      return true
    },
  }
}

/** Narrowest and widest a wall column gets: wide enough for a chore title and a big checkbox, never a banner. */
export const WALL_COLUMN_MIN_WIDTH = 240
export const WALL_COLUMN_MAX_WIDTH = 460

/**
 * Width of each wall column. The columns share the container's width when
 * they all fit at the minimum (iPad landscape or portrait with a few
 * members), and keep the minimum and scroll sideways when they do not.
 * `gap` is the space between columns; `padding` the space at both ends.
 */
export function wallColumnWidth(containerWidth: number, count: number, gap: number, padding: number): number {
  if (count <= 0 || !Number.isFinite(containerWidth)) return WALL_COLUMN_MIN_WIDTH
  const shared = (containerWidth - padding * 2 - gap * (count - 1)) / count
  return Math.min(Math.max(Math.floor(shared), WALL_COLUMN_MIN_WIDTH), WALL_COLUMN_MAX_WIDTH)
}
