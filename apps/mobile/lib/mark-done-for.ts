/**
 * "Mark done for…" (issue #202): a parent completes a chore for a family
 * member and that member earns the stars. Pure logic, no react-native import,
 * so it stays unit-testable under plain node.
 *
 * Access (PIN rules, issue #96): completing a task for yourself is free;
 * crediting anyone else changes their rewards, so it is an admin action and
 * goes through requireAdminAccess (a PIN, or the open unlock window; with no
 * PIN set it is open, like every other admin action).
 *
 * On a shared family display (issue #366, lib/device-mode.ts) there is no
 * "yourself": the tap names the member, so completing for any member is free.
 * Skipping for someone else stays an admin action on every device.
 */
import { completionAccess, needsAdmin, type DeviceMode } from './device-mode'
import { assignedIds, avatarOf } from './member-assign'
import { dueLabel, lastDoneFor, taskDay, type LastDoneBy, type ScheduleTask } from './task-schedule'
import { completionState } from './tasks-segment'

export type CreditAccess = 'self' | 'admin'

/**
 * Who may credit `targetId`: the current member crediting themselves needs
 * nothing; any other member needs admin access. With no current member
 * (nobody picked on this device) every credit needs admin access.
 */
export function decideCreditAccess(actorId: string | null | undefined, targetId: string): CreditAccess {
  return actorId && actorId === targetId ? 'self' : 'admin'
}

interface MarkDoneTask {
  id: string
  assigned_member_id: string | null
  /** Every member of the task (schema v4); falls back to assigned_member_id when absent. */
  memberIds?: readonly string[] | null
  /** Only so the task fits completionState's input; not used here. */
  category: string | null
  /**
   * The schedule columns and each member's newest 'done' (schema v9), so a
   * member the task is not due for today can be told apart (targetDay). Absent
   * or without lastDoneBy, every target counts as due.
   */
  lastDoneBy?: LastDoneBy | null
  recurrence?: string | null
  created_at?: string
}

/** The household's today and zone: what "due" is judged against. */
export interface DueContext {
  today: string
  tz: string
}

/**
 * When `task` is due for `targetId` on `ctx.today`, as that member sees it
 * (lastDoneFor): a shared one-off Ann finished yesterday is over for her even
 * while Bo still owes it. Null when it cannot be told (no schedule columns or
 * no lastDoneBy yet), which callers read as "due".
 */
export function targetDay(
  task: MarkDoneTask & Partial<ScheduleTask>,
  targetId: string,
  activeMemberIds: readonly string[],
  ctx: DueContext,
) {
  if (!task.lastDoneBy || typeof task.created_at !== 'string' || task.recurrence === undefined) return null
  const lastDoneAt = lastDoneFor(task, task.lastDoneBy, targetId, activeMemberIds)
  return taskDay(task as ScheduleTask, { today: ctx.today, tz: ctx.tz, lastDoneAt })
}

export interface MarkDoneMember {
  /** members.avatar_url as stored (#257), absent without one. */
  avatar_url?: string | null
  id: string
  name: string
  color?: string | null
  deleted_at?: string | null
}

export interface TodayCompletions {
  isCompletedToday: boolean
  completedTodayBy?: readonly string[] | null
  /** Members whose only row today is a skip (schema v9). */
  skippedTodayBy?: readonly string[] | null
}

export interface MarkDoneTarget {
  /** members.avatar_url as stored (#257), absent without one. */
  avatar_url?: string | null
  id: string
  name: string
  color: string | null
  /** The current member: crediting them needs no admin access. */
  isSelf: boolean
  /** Already handled today for this member (one completion or skip per member and household day). */
  done: boolean
  /** Handled by a skip, not a completion: the sheet says "Skipped today", not "Done today". */
  skipped: boolean
  /** The task is due for this member today; false rows cannot be credited (a finished one-off, an after-done chore not due yet). */
  due: boolean
  /** Why a not-due row is closed: "Done", "Next: Dec 22", "Ended"; null when due. */
  notDueText: string | null
}

/**
 * The members "Mark done for…" lists: the task's ACTIVE assigned members (in
 * the order they are assigned), or every active member when the task has no
 * active assigned member (unassigned, or all of them removed). Soft-deleted
 * members are never listed.
 */
export function markDoneTargets(
  task: MarkDoneTask & TodayCompletions,
  members: readonly MarkDoneMember[],
  viewerId: string | null | undefined,
  ctx?: DueContext,
): MarkDoneTarget[] {
  const active = members.filter((m) => !m.deleted_at)
  const activeIds = active.map((m) => m.id)
  const byId = new Map(active.map((m) => [m.id, m]))
  const assigned = (task.memberIds && task.memberIds.length > 0 ? [...task.memberIds] : task.assigned_member_id ? [task.assigned_member_id] : [])
    .filter((id) => byId.has(id))
  const candidates = assigned.length > 0 ? assigned : activeIds
  return [...new Set(candidates)].map((id) => {
    const m = byId.get(id)!
    const day = ctx ? targetDay(task, id, activeIds, ctx) : null
    const due = day === null || day.dueToday
    return {
      id,
      name: m.name.trim() || 'Someone',
      color: m.color ?? null,
      ...avatarOf(m),
      isSelf: id === viewerId,
      done: completionState(task, id, activeIds).done,
      skipped: completionState(task, id, activeIds).done && (task.skippedTodayBy ?? []).includes(id),
      due,
      notDueText: due || !day || !ctx ? null : (dueLabel(task as ScheduleTask, day, ctx.today, (t) => t) ?? 'Not due today'),
    }
  })
}

export type MarkDoneRoute =
  | { kind: 'self' }
  | { kind: 'sheet'; /** The sole active assignee, highlighted in the sheet; null when there are several. */ preselectId: string | null }

/**
 * What plain Mark Done (tap or swipe) does. A task with active assignees that
 * the viewer is not one of must not credit the viewer: that is the parent
 * completing a child's chore, so it opens "Mark done for…" instead, with the
 * sole assignee preselected. The viewer being an assignee, or the task having
 * no active assignee (unassigned, or all removed), completes for the viewer as
 * before.
 */
export function markDoneRoute(
  task: Pick<MarkDoneTask, 'assigned_member_id' | 'memberIds'>,
  viewerId: string | null | undefined,
  activeMemberIds: readonly string[],
  /**
   * 'shared' (issue #366): the device's profile is not the person at the
   * screen, so Mark Done never credits it silently: it always asks who did it
   * (the sole assignee preselected), and that pick needs no PIN.
   */
  mode: DeviceMode = 'personal',
): MarkDoneRoute {
  const active = new Set(activeMemberIds)
  const ids = assignedIds(task, task.assigned_member_id).filter((id) => active.has(id))
  if (mode === 'shared') return { kind: 'sheet', preselectId: ids.length === 1 ? ids[0] : null }
  if (ids.length === 0 || (viewerId && ids.includes(viewerId))) return { kind: 'self' }
  return { kind: 'sheet', preselectId: ids.length === 1 ? ids[0] : null }
}

/** Whether the "Mark done for…" action is worth offering: someone can still be credited. */
export function canMarkDoneForAnyone(targets: readonly MarkDoneTarget[]): boolean {
  return targets.some((t) => !t.done && t.due)
}

/** Accessibility label of a picker row, for example "Mark done for Ann". */
export function markDoneForLabel(target: Pick<MarkDoneTarget, 'name' | 'isSelf' | 'done'> & { skipped?: boolean; due?: boolean }): string {
  if (target.done && target.skipped) return `${target.name}, skipped today`
  if (target.done) return `${target.name}, already done today`
  if (target.due === false) return `${target.name}, not due today`
  return `Mark done for ${target.name}${target.isSelf ? ' (you)' : ''}`
}

/** Thrown when the PIN prompt was cancelled or denied: nothing was changed. */
export class AdminAccessDeniedError extends Error {
  constructor() {
    super('Security PIN needed. Nothing was changed.')
    this.name = 'AdminAccessDeniedError'
  }
}

export interface CompleteForDeps<C> {
  /** The device's current member, or null. */
  actorId: string | null | undefined
  /**
   * actorId is the profile stored on this device (HouseholdContext
   * currentMemberStored), not the first-member fallback used when the stored
   * profile did not resolve. Only a stored profile is recorded as
   * completed_by; a fallback is not known to be the person at the iPad.
   */
  actorIsStored: boolean
  /** The household's active member ids. */
  activeMemberIds: readonly string[]
  /** Start of the household's current day (UTC ISO): one completion per member and day. */
  dayStartIso: string
  /** requireAdminAccess (or a stand-in): true when the PIN was accepted or is not needed. */
  requireAdmin: (reason: string) => Promise<boolean>
  /**
   * Whether `memberId` already completed the task since `sinceIso`. Checked
   * before the PIN is asked, so nobody enters a PIN for a completion that
   * cannot happen.
   */
  alreadyDone: (taskId: string, memberId: string, sinceIso: string) => Promise<boolean>
  /**
   * Whether the task is due for `memberId` today (targetDay). Omitted, every
   * member counts as due. Checked after alreadyDone and before the PIN, so
   * nobody is credited, or asked for a PIN, for a chore that is not theirs to
   * do today (a shared one-off they finished yesterday).
   */
  dueFor?: (taskId: string, memberId: string) => Promise<boolean>
  /**
   * repos.tasks.complete; resolves null when the member already completed it
   * this day. completedBy is who marked it done (schema v7): the actor.
   */
  complete: (taskId: string, memberId: string, opts: { onceSinceIso: string; completedBy: string | null }) => Promise<C | null>
  /** Name for the PIN prompt ("Mark done for Ann"). */
  targetName?: string
  /**
   * This device's mode (issue #366), read when the action runs. 'shared'
   * makes a completion for any member free (completionAccess) and records no
   * completed_by: the stored profile is not known to be the person who
   * tapped. Omitted: 'personal', the PIN rules of issue #96.
   */
  deviceMode?: DeviceMode
}

/**
 * The backstops shared by completeTaskFor and skipTaskFor, in order:
 * 1. the target must be an active member (a removed member earns nothing);
 * 2. the target must be allowed to complete it: a member of a shared task
 *    (completionState canComplete), so a non-member is refused even by an
 *    admin; unassigned and single-member tasks stay open to any member;
 * 3. a member who already completed (or skipped) it today resolves false at
 *    once, before any PIN prompt;
 * 4. a member the task is not due for today (dueFor) is refused;
 * 5. acting for anyone other than the actor needs admin access
 *    (AdminAccessDeniedError when it is refused; the PIN is only asked once
 *    the action is known to be valid). A completion on a shared display
 *    (deviceMode 'shared') is free for every member (completionAccess);
 *    a skip is not.
 * Resolves true when the action may go ahead.
 */
async function mayActFor(
  task: MarkDoneTask,
  targetId: string,
  deps: Pick<CompleteForDeps<unknown>, 'actorId' | 'activeMemberIds' | 'dayStartIso' | 'requireAdmin' | 'alreadyDone' | 'dueFor' | 'targetName' | 'deviceMode'>,
  verb: 'Mark done for' | 'Skip for today for',
): Promise<boolean> {
  const mode: DeviceMode = verb === 'Mark done for' ? (deps.deviceMode ?? 'personal') : 'personal'
  const self = !needsAdmin(completionAccess(mode, deps.actorId, targetId))
  if (!deps.activeMemberIds.includes(targetId)) throw new Error('That member is not in this household')
  const { canComplete } = completionState({ ...task, isCompletedToday: false }, targetId, deps.activeMemberIds)
  if (!canComplete) throw new Error('Only the members assigned to this task can complete it')
  if (await deps.alreadyDone(task.id, targetId, deps.dayStartIso)) return false
  if (deps.dueFor && !(await deps.dueFor(task.id, targetId))) throw new Error('This task is not due for that member today')
  if (!self && !(await deps.requireAdmin(`${verb} ${deps.targetName ?? 'a family member'}`))) {
    throw new AdminAccessDeniedError()
  }
  return true
}

/**
 * completed_by (schema v7) records the actor, and only a real one: the
 * stored profile of this device (the target themselves for a
 * self-completion, the parent for "Mark done for…"). NULL when nobody is
 * picked, when the current member is only the first-member fallback
 * because the stored profile did not resolve, and on a shared display
 * (whoever tapped is not known): never a guess.
 */
const recordedActor = (deps: Pick<CompleteForDeps<unknown>, 'actorId' | 'actorIsStored' | 'deviceMode'>): string | null =>
  deps.deviceMode !== 'shared' && deps.actorIsStored && deps.actorId ? deps.actorId : null

/**
 * Completes `task` for `targetId`, who earns the stars (the completion row's
 * member_id is the target, never the actor; completed_by is the actor when
 * it is the device's stored profile, otherwise NULL). The backstops are
 * mayActFor's. Resolves null when the target already completed (or skipped)
 * it today.
 */
export async function completeTaskFor<C>(
  task: MarkDoneTask,
  targetId: string,
  deps: CompleteForDeps<C>,
): Promise<C | null> {
  if (!(await mayActFor(task, targetId, deps, 'Mark done for'))) return null
  return deps.complete(task.id, targetId, { onceSinceIso: deps.dayStartIso, completedBy: recordedActor(deps) })
}

export interface SkipForDeps<C> extends Omit<CompleteForDeps<C>, 'complete'> {
  /** repos.tasks.skip; resolves null when the member already completed or skipped it this day. */
  skip: (taskId: string, memberId: string, opts: { onceSinceIso: string; completedBy: string | null }) => Promise<C | null>
}

/**
 * Skip for today (schema v9): records that `targetId` skips `task` on the
 * household day, earning no stars. The same backstops as completeTaskFor
 * (mayActFor): skipping for yourself is free, skipping for anyone else is an
 * admin action. Resolves null when the target already completed or skipped
 * it today.
 */
export async function skipTaskFor<C>(task: MarkDoneTask, targetId: string, deps: SkipForDeps<C>): Promise<C | null> {
  if (!(await mayActFor(task, targetId, deps, 'Skip for today for'))) return null
  return deps.skip(task.id, targetId, { onceSinceIso: deps.dayStartIso, completedBy: recordedActor(deps) })
}

/**
 * Who "Skip for today" on a card is for, or null when it is not offered: the
 * viewer when they may complete it themselves (markDoneRoute 'self'), or the
 * sole active assignee of a chore the viewer is not assigned to (an admin
 * action). A shared task the viewer is not a member of has no single target,
 * so it is not offered there.
 */
export function skipTarget(
  task: Pick<MarkDoneTask, 'assigned_member_id' | 'memberIds'>,
  viewerId: string | null | undefined,
  activeMemberIds: readonly string[],
): string | null {
  const route = markDoneRoute(task, viewerId, activeMemberIds)
  if (route.kind === 'self') return viewerId ?? null
  return route.preselectId
}

/**
 * The members whose skip today `viewerId` may undo: every active member with
 * a skip, the viewer's own first. Undoing your own skip is free; undoing
 * anyone else's is an admin action (undoSkipFor asks for the PIN), so a skip
 * made on an unassigned chore can be undone by an admin, not only by the
 * member who made it.
 */
export function undoSkipTargets(
  task: { skippedTodayBy?: readonly string[] | null },
  viewerId: string | null | undefined,
  activeMemberIds: readonly string[],
): string[] {
  const active = new Set(activeMemberIds)
  const ids = [...new Set(task.skippedTodayBy ?? [])].filter((id) => active.has(id))
  return [...ids.filter((id) => id === viewerId), ...ids.filter((id) => id !== viewerId)]
}

/** "Undo skip" for your own skip, "Undo skip for Ann" for someone else's. */
export function undoSkipLabel(targetId: string, viewerId: string | null | undefined, name: string | undefined): string {
  return targetId === viewerId ? 'Undo skip' : `Undo skip for ${name?.trim() || 'a family member'}`
}

export interface UndoSkipDeps {
  /** The device's current member, or null. */
  actorId: string | null | undefined
  requireAdmin: (reason: string) => Promise<boolean>
  /** repos.tasks.unskip for the household's current day; true when a skip was removed. */
  unskip: (taskId: string, memberId: string) => Promise<boolean>
  targetName?: string
}

/**
 * Undo `targetId`'s skip of the task for today. Undoing your own skip needs
 * nothing; undoing someone else's needs admin access (AdminAccessDeniedError
 * when the PIN is cancelled or wrong, and nothing is changed). It removes the
 * skip only, never a completion.
 */
export async function undoSkipFor(taskId: string, targetId: string, deps: UndoSkipDeps): Promise<boolean> {
  if (decideCreditAccess(deps.actorId, targetId) === 'admin' && !(await deps.requireAdmin(`Undo skip for ${deps.targetName ?? 'a family member'}`))) {
    throw new AdminAccessDeniedError()
  }
  return deps.unskip(taskId, targetId)
}

/**
 * Whether the task is due for `memberId` today, read fresh from the database
 * (the task row and each member's last 'done'), not from a list on screen: a
 * stale card must not credit a chore the member finished yesterday or on
 * another device. True when it cannot be told (no such task).
 */
export async function memberDueToday(
  repos: { tasks: { get(id: string): Promise<(MarkDoneTask & Partial<ScheduleTask>) | null>; lastDoneBy(id: string): Promise<LastDoneBy> } },
  taskId: string,
  memberId: string,
  activeMemberIds: readonly string[],
  ctx: DueContext,
): Promise<boolean> {
  const current = await repos.tasks.get(taskId)
  if (!current) return true
  const day = targetDay({ ...current, lastDoneBy: await repos.tasks.lastDoneBy(taskId) }, memberId, activeMemberIds, ctx)
  return day === null || day.dueToday
}
