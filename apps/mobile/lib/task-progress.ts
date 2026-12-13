/**
 * Per-member chore progress for today (issue #166): the strip above the task
 * list and the wall display's column headers. Pure logic, no react-native
 * import, so it stays unit-testable under plain node.
 *
 * ONE counting rule, shared with the task cards and section headers: a chore
 * is done for a member when completionState(task, memberId, activeMemberIds)
 * says so (lib/tasks-segment.ts).
 * - Only ACTIVE members get a bar, and only active members count as assignees
 *   (a soft-deleted member's chores are ignored; a chore whose members were
 *   all removed counts as unassigned).
 * - A member's chores are the ones they are assigned to, alone or shared. A
 *   shared chore counts once for each of its active members, and is done for
 *   a member when THEY completed it (one child's tick never ticks another's).
 * - Unassigned chores (anyone may do them) belong to no member, so they are
 *   in nobody's bar; the wall shows them in their own "Anyone" column.
 * - "Today" is the household's calendar day (lib/taskDay.ts), recomputed here
 *   from the completion timestamps so a bar is right the moment the day rolls
 *   over, before the next refetch.
 */
import { assignedIds } from './member-assign'
import { householdDayWindow, type DayWindow } from './taskDay'
import { completionState } from './tasks-segment'

export interface DayCompletion {
  member_id: string
  /** UTC ISO instant. */
  completed_at: string
}

export interface ProgressTask {
  id: string
  assigned_member_id: string | null
  /** Every member of the task (schema v4); falls back to assigned_member_id when absent. */
  memberIds?: readonly string[] | null
  /** Completions; ones outside the household's current day are ignored. */
  completions: readonly DayCompletion[]
}

export interface ProgressMember {
  id: string
  name: string
  color?: string | null
  /** Set when the member was removed (soft-deleted). */
  deleted_at?: string | null
}

export interface MemberProgress {
  memberId: string
  name: string
  color: string | null
  done: number
  total: number
  /** 0 to 100, rounded; 0 when the member has no chores. */
  percent: number
  /** VoiceOver label, for example "Ann: 3 of 5 chores done". */
  a11yLabel: string
}

export interface TodayState {
  isCompletedToday: boolean
  /** Members with a completion in the household's current day. */
  completedTodayBy: string[]
}

/** The completions of `task` inside the household day containing `now`, as completionState expects them. */
export function todayState(
  task: Pick<ProgressTask, 'completions'>,
  tz: string,
  now: Date = new Date(),
  /** The household day; pass it when counting many tasks so it is computed once, not per task. */
  window: DayWindow = householdDayWindow(tz, now),
): TodayState {
  const { startIso, endIso } = window
  const by = new Set<string>()
  let any = false
  for (const c of task.completions) {
    const t = new Date(c.completed_at)
    if (Number.isNaN(t.getTime())) continue
    const at = t.toISOString()
    if (at >= startIso && at < endIso) {
      any = true
      by.add(c.member_id)
    }
  }
  return { isCompletedToday: any, completedTodayBy: [...by] }
}

export function activeMembers<M extends ProgressMember>(members: readonly M[]): M[] {
  return members.filter((m) => !m.deleted_at)
}

/** A member's display name; a blank name reads "Someone". */
export function displayName(member: Pick<ProgressMember, 'name'>): string {
  return member.name.trim() || 'Someone'
}

/** The task's ACTIVE assigned member ids; empty for an unassigned task (or one whose members were all removed). */
export function activeAssignees(task: Pick<ProgressTask, 'assigned_member_id' | 'memberIds'>, activeIds: ReadonlySet<string>): string[] {
  return assignedIds(task, task.assigned_member_id).filter((id) => activeIds.has(id))
}

/** Whether `task` is done today for `memberId`, by the same rule as the task cards. */
export function isDoneForMember(
  task: Pick<ProgressTask, 'assigned_member_id' | 'memberIds'> & TodayState,
  memberId: string,
  activeMemberIds: readonly string[],
): boolean {
  return completionState({ ...task, category: null }, memberId, activeMemberIds).done
}

/** "Ann: 3 of 5 chores done"; "Ann: no chores today" when there are none. */
export function progressLabel(name: string, done: number, total: number): string {
  if (total === 0) return `${name}: no chores today`
  return `${name}: ${done} of ${total} ${total === 1 ? 'chore' : 'chores'} done`
}

/**
 * One entry per ACTIVE member, in the members' order: today's chores done out
 * of assigned (see the rule above).
 */
export function memberProgress(
  tasks: readonly ProgressTask[],
  members: readonly ProgressMember[],
  tz: string,
  now: Date = new Date(),
  window: DayWindow = householdDayWindow(tz, now),
): MemberProgress[] {
  const active = activeMembers(members)
  const activeIds = active.map((m) => m.id)
  const activeSet = new Set(activeIds)
  const states = tasks.map((t) => ({ task: t, assignees: activeAssignees(t, activeSet), today: todayState(t, tz, now, window) }))
  return active.map((m) => {
    let done = 0
    let total = 0
    for (const { task, assignees, today } of states) {
      if (!assignees.includes(m.id)) continue
      total++
      if (isDoneForMember({ ...task, ...today }, m.id, activeIds)) done++
    }
    const name = displayName(m)
    return {
      memberId: m.id,
      name,
      color: m.color ?? null,
      done,
      total,
      percent: total > 0 ? Math.round((done / total) * 100) : 0,
      a11yLabel: progressLabel(name, done, total),
    }
  })
}
