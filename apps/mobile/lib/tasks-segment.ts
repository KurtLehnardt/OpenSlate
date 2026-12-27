/**
 * Pure logic for the Tasks screen's Tasks | Rewards segmented control, the
 * per-segment primary action and the member star chips. No react-native
 * import, so it stays unit-testable under plain node.
 */
import { assignedIds, avatarOf } from './member-assign'

export type TasksSegment = 'tasks' | 'rewards'

export const DEFAULT_SEGMENT: TasksSegment = 'tasks'

export const SEGMENTS: ReadonlyArray<{ key: TasksSegment; label: string; a11yLabel: string }> = [
  { key: 'tasks', label: 'Tasks', a11yLabel: 'Tasks' },
  { key: 'rewards', label: 'Rewards', a11yLabel: 'Rewards' },
]

/** A segment from an untrusted value (route param, stored value); the default when it is not one. */
export function parseSegment(value: unknown): TasksSegment {
  const v = Array.isArray(value) ? value[0] : value
  return v === 'rewards' || v === 'tasks' ? v : DEFAULT_SEGMENT
}

export type PrimaryAction = 'add-task' | 'new-reward'

/**
 * The one floating/primary create action for a segment.
 * - tasks: always "add-task".
 * - rewards: "new-reward" only when admin controls are shown (the PIN check
 *   still runs when it is tapped: requireAdminAccess); otherwise none, so
 *   the Tasks FAB never floats over the Rewards list.
 */
export function primaryAction(segment: TasksSegment, showAdminControls: boolean): PrimaryAction | null {
  if (segment === 'tasks') return 'add-task'
  return showAdminControls ? 'new-reward' : null
}

export interface StarChip {
  /** members.avatar_url as stored (#257), absent without one. */
  avatar_url?: string | null
  memberId: string
  name: string
  color: string
  stars: number
  isCurrent: boolean
}

interface ChipMember {
  /** members.avatar_url as stored (#257), absent without one. */
  avatar_url?: string | null
  id: string
  name: string
  color: string
}

interface ChipBalance {
  memberId: string
  balance: number
}

/** One chip per member, in the members' order; a member without a balance row has 0 stars. */
export function buildStarChips(
  members: readonly ChipMember[],
  balances: readonly ChipBalance[] | undefined,
  currentMemberId: string | null | undefined,
): StarChip[] {
  const byMember = new Map<string, number>()
  for (const b of balances ?? []) byMember.set(b.memberId, b.balance)
  return members.map((m) => ({
    memberId: m.id,
    name: m.name,
    color: m.color,
    ...avatarOf(m),
    stars: byMember.get(m.id) ?? 0,
    isCurrent: m.id === currentMemberId,
  }))
}

/** A category as the user typed it, trimmed; null when it is empty or blank. */
export function cleanCategory(category: string | null | undefined): string | null {
  const c = category?.trim()
  return c ? c : null
}

/** Category identity: trimmed and case-insensitive, so "Chores" and "chores " are one category. */
export function categoryKey(category: string | null | undefined): string {
  const c = cleanCategory(category)
  return c === null ? 'none' : `c:${c.toLowerCase()}`
}

/** Filter bar selection: 'mine', 'all' or a category name. */
export type TaskFilter = 'mine' | 'all' | string

export interface FilterState {
  filter: TaskFilter
  /** Member picked through a star chip, or null. */
  memberId: string | null
}

/**
 * Tapping the active member chip clears the member; any other chip selects
 * that member. Selecting a member also leaves 'mine' (My Tasks plus another
 * member is always empty); categories keep combining with the member.
 */
export function toggleMemberChip(state: FilterState, memberId: string): FilterState {
  const next = state.memberId === memberId ? null : memberId
  return { filter: next !== null && state.filter === 'mine' ? 'all' : state.filter, memberId: next }
}

/** Picking a filter bar entry. 'mine' replaces any member chip choice for the same reason. */
export function selectFilter(state: FilterState, filter: TaskFilter): FilterState {
  return { filter, memberId: filter === 'mine' ? null : state.memberId }
}

/** The member filter to keep once the member list changes: cleared when that member is gone. */
export function resolveMemberFilter(current: string | null, memberIds: readonly string[]): string | null {
  return current !== null && memberIds.includes(current) ? current : null
}

interface FilterableTask {
  assigned_member_id: string | null
  /** Every member of the task (schema v4); falls back to assigned_member_id when absent. */
  memberIds?: readonly string[] | null
  category: string | null
}

/**
 * True when the task shows under a member filter for `memberId`: the member
 * is one of its ACTIVE members (any of them, not only the first), or the task
 * has no active member at all, so anyone may do it (as on the web, issue #161).
 * `activeMemberIds` is the household's active member list: a task whose only
 * members were removed (soft-deleted) counts as unassigned here, as it does in
 * completionState (issue #202). Omit it to count every assigned member.
 */
function hasMember(t: FilterableTask, memberId: string, active: ReadonlySet<string> | null): boolean {
  const all = assignedIds(t, t.assigned_member_id)
  const ids = active ? all.filter((id) => active.has(id)) : all
  return ids.length === 0 || ids.includes(memberId)
}

export interface CompletionState {
  /** True when the card should read as done for the viewer and offer no "Mark Done". */
  done: boolean
  /** True for a task with several (active) members: each completes it separately. */
  shared: boolean
  /** Shared tasks: how many of its active members are done today, and of how many. */
  doneCount: number
  total: number
  /**
   * False for a shared task when the viewer is not one of its active members:
   * they may not complete it (see completionState). True for every other task.
   */
  canComplete: boolean
}

/**
 * Today's completion state of a task as the viewer (the device's current
 * member) sees it. The task cards, the Tasks section headers and the task
 * detail screen all use this one function, so they always agree.
 *
 * Members: only ACTIVE members count (issue #198). `activeMemberIds` is the
 * household's active member list (soft-deleted members are not in it); a task
 * member outside it is ignored. Omit it to count every listed member. A task
 * whose members were all removed behaves like an unassigned task.
 *
 * - No member or one member: done when anyone completed it today. Anyone may
 *   complete it (unchanged behaviour). A skip (schema v9) of an unassigned
 *   task handles it only for the member who skipped it.
 * - Several members (schema v4): each member completes it separately and earns
 *   its stars once per household day (tasks.complete onceSinceIso).
 *   - Viewer is one of the members: done when the viewer completed it, so one
 *     child's tick never blocks the others.
 *   - Viewer is NOT a member (for example a parent's profile, or no viewer):
 *     the task is done only when every active member is done, and the viewer
 *     may not complete it (canComplete is false; the card hides Mark Done and
 *     says who it is assigned to). A non-member completion would earn stars
 *     without changing the count, so it is not allowed. Completions already
 *     recorded by non-members are ignored in the count.
 *
 * `completedTodayBy` lists the members with a completion in the current
 * household day.
 */
export function completionState(
  task: FilterableTask & {
    isCompletedToday: boolean
    completedTodayBy?: readonly string[] | null
    /** Members whose only row today is a skip (schema v9); a subset of completedTodayBy. */
    skippedTodayBy?: readonly string[] | null
  },
  viewerId: string | null | undefined,
  activeMemberIds?: readonly string[] | null,
): CompletionState {
  const all = assignedIds(task, task.assigned_member_id)
  const active = activeMemberIds ? new Set(activeMemberIds) : null
  const ids = active ? all.filter((id) => active.has(id)) : all
  if (ids.length <= 1) {
    // An unassigned task ("Anyone") is done when anyone did it, but a SKIP
    // handles it only for the member who skipped (schema v9): it must not
    // lock the chore for the rest of the household. A single-member task has
    // nobody else, so any row handles it.
    let handled = task.isCompletedToday
    if (ids.length === 0 && task.completedTodayBy) {
      const skipped = new Set(task.skippedTodayBy ?? [])
      handled = task.completedTodayBy.some((m) => !skipped.has(m)) || (!!viewerId && skipped.has(viewerId))
    }
    return {
      done: handled,
      shared: false,
      doneCount: handled ? 1 : 0,
      total: ids.length,
      canComplete: true,
    }
  }
  const by = new Set(task.completedTodayBy ?? [])
  const doneCount = ids.filter((id) => by.has(id)).length
  const viewerIsMember = !!viewerId && ids.includes(viewerId)
  const done = viewerIsMember ? by.has(viewerId) : doneCount === ids.length
  return { done, shared: true, doneCount, total: ids.length, canComplete: viewerIsMember }
}

/** "Assigned to Ann and Ben": hint for a viewer who may not complete a shared task. */
export function assignedToHint(names: readonly string[]): string {
  if (names.length === 0) return ''
  const joined = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
  return `Assigned to ${joined}`
}

/** "1 of 3 done" for a shared task's card and its accessibility label. */
export function sharedProgressLabel(state: CompletionState): string {
  return `${state.doneCount} of ${state.total} done`
}

/**
 * Tasks matching the filter bar entry and the member chip together.
 * `activeMemberIds`: the household's active members (see hasMember); pass it
 * so a task assigned only to removed members is treated as unassigned.
 */
export function filterTasks<T extends FilterableTask>(
  tasks: readonly T[],
  state: FilterState,
  currentMemberId: string | null | undefined,
  activeMemberIds?: readonly string[] | null,
): T[] {
  const active = activeMemberIds ? new Set(activeMemberIds) : null
  let out = tasks.slice()
  if (state.filter === 'mine') out = out.filter((t) => !!currentMemberId && hasMember(t, currentMemberId, active))
  else if (state.filter !== 'all') {
    const key = categoryKey(state.filter)
    out = out.filter((t) => categoryKey(t.category) === key)
  }
  const memberId = state.memberId
  if (memberId) out = out.filter((t) => hasMember(t, memberId, active))
  return out
}

export function hasActiveFilter(state: FilterState): boolean {
  return state.filter !== 'all' || state.memberId !== null
}

/** Empty-list copy: "No tasks yet" only when nothing filters the list. */
export function emptyTasksCopy(state: FilterState): { title: string; subtitle: string } {
  return hasActiveFilter(state)
    ? { title: 'No tasks match these filters', subtitle: 'Try another filter or tap All' }
    : { title: 'No tasks yet', subtitle: 'Tap + to create your first task' }
}

/** Accessibility label for a chip that is display-only (Rewards segment). */
export function chipBalanceLabel(chip: StarChip): string {
  const stars = `${chip.stars} ${chip.stars === 1 ? 'star' : 'stars'}`
  return `${chip.isCurrent ? `${chip.name} (you)` : chip.name}, ${stars}`
}

export function chipA11yLabel(chip: StarChip, selected: boolean): string {
  return `${chipBalanceLabel(chip)}. ${selected ? 'Showing their tasks. Tap to show all' : 'Tap to show their tasks'}`
}
