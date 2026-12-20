/**
 * What the Tasks list and the wall display show (issues #245, #246; spec
 * docs/specs/routines-and-chore-scheduling.md, R3). Pure logic, no
 * react-native import, so it stays unit-testable under plain node.
 *
 * "Now" (the default) shows the tasks due today (lib/task-schedule.ts
 * taskDay) whose block is the current one: chores always, routines only in
 * their block. "All" shows every task, with its next day when it is not due
 * today, so nothing is ever out of reach (to edit it, or to do it early).
 * The member, category and "My Tasks" filters apply to the result
 * (lib/tasks-segment.ts filterTasks), and the progress bars and the wall
 * count only what is shown.
 */
import type { TimeBlock } from './db/rows'
import { completionState } from './tasks-segment'
import { householdDayWindow, type DayWindow } from './taskDay'
import { isSkippedFor, todayState, type DayCompletion } from './task-progress'
import { isOverdue, taskDay, taskStreak, type ScheduleTask, type Streak, type TaskDayInfo } from './task-schedule'
import { TIME_BLOCK_LABELS } from './time-blocks'

export type BoardScope = 'now' | 'all'

export const DEFAULT_BOARD_SCOPE: BoardScope = 'now'

export type BoardableTask = ScheduleTask & {
  id: string
  assigned_member_id: string | null
  memberIds?: readonly string[] | null
  /** Completions loaded for the board (today's, and the streak lookback). */
  completions: readonly DayCompletion[]
  /** Newest 'done' completion over the whole history (tasks.listWithCompletions). */
  lastDoneAt: string | null
}

export interface BoardInfo {
  /** The household day this info is for. */
  today: string
  day: TaskDayInfo
  /** The current block holds this task: a chore, or a routine of the current block. */
  inBlock: boolean
  /** Shown in "Now": due today and in the current block. */
  now: boolean
  /** Not handled by the viewer and past its due time (or carried over). */
  overdue: boolean
  /** Handled today by a skip only, as the viewer sees it. */
  skipped: boolean
  streak: Streak | null
}

export type BoardEntry<T> = T & { board: BoardInfo }

export interface BoardInput {
  scope: BoardScope
  /** The current block (lib/time-blocks.ts currentTimeBlock). */
  block: TimeBlock
  /** Household today, 'YYYY-MM-DD'. */
  today: string
  tz: string
  now: Date
  /** The device's current member, or null. */
  viewerId: string | null | undefined
  activeMemberIds: readonly string[]
  /** The household day; pass it when it is already computed. */
  window?: DayWindow
}

/** The board info of one task (both scopes). */
export function boardInfo(task: BoardableTask, input: BoardInput, window: DayWindow): BoardInfo {
  const day = taskDay(task, { today: input.today, tz: input.tz, lastDoneAt: task.lastDoneAt })
  const today = todayState(task, input.tz, input.now, window)
  const withToday = { ...task, ...today }
  const state = completionState({ ...withToday, category: null }, input.viewerId, input.activeMemberIds)
  const inBlock = !task.time_block || task.time_block === input.block
  // A shared task's streak is the viewer's own; a viewer outside it has none to show.
  const subject = state.shared ? (state.canComplete && input.viewerId ? input.viewerId : undefined) : null
  return {
    today: input.today,
    day,
    inBlock,
    now: day.dueToday && inBlock,
    overdue: isOverdue(day, state.done, input.today, input.now),
    skipped: isSkippedFor(withToday, input.viewerId, input.activeMemberIds),
    streak: subject === undefined ? null : taskStreak(task, task.completions, subject, input.today, input.tz),
  }
}

/**
 * The tasks a scope shows, in input order (so a tap never moves a card), each
 * with its board info.
 */
export function buildBoard<T extends BoardableTask>(tasks: readonly T[], input: BoardInput): Array<BoardEntry<T>> {
  const window = input.window ?? householdDayWindow(input.tz, input.now)
  const out: Array<BoardEntry<T>> = []
  for (const task of tasks) {
    const board = boardInfo(task, input, window)
    if (input.scope === 'now' && !board.now) continue
    out.push({ ...task, board })
  }
  return out
}

/**
 * The due times still ahead today of the tasks shown and not yet handled
 * (epoch ms, ascending): the instants a card turns overdue, for the screen's
 * one clock timer.
 */
export function upcomingDueTimes(entries: ReadonlyArray<BoardEntry<BoardableTask>>, now: Date): number[] {
  const out = new Set<number>()
  for (const e of entries) {
    const at = e.board.day.dueAt?.getTime()
    if (at !== undefined && at > now.getTime() && !e.board.overdue) out.add(at)
  }
  return [...out].sort((a, b) => a - b)
}

/** The scope chips' text: "Now: Morning" and "Show all". */
export function scopeLabel(scope: BoardScope, block: TimeBlock): string {
  return scope === 'now' ? `Now: ${TIME_BLOCK_LABELS[block]}` : 'Show all'
}

/** VoiceOver label of the scope choice. */
export function scopeA11yLabel(scope: BoardScope, block: TimeBlock): string {
  return scope === 'now'
    ? `Showing what is due now, ${TIME_BLOCK_LABELS[block].toLowerCase()}`
    : 'Showing all tasks'
}

/** Copy for an empty list in "Now" when tasks exist but none is due in this block. */
export function emptyNowCopy(block: TimeBlock): { title: string; subtitle: string } {
  return { title: `Nothing due this ${TIME_BLOCK_LABELS[block].toLowerCase()}`, subtitle: 'Tap Show all to see every task' }
}
