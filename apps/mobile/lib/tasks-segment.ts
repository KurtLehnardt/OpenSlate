/**
 * Pure logic for the Tasks screen's Tasks | Rewards segmented control, the
 * per-segment primary action and the member star chips. No react-native
 * import, so it stays unit-testable under plain node.
 */
import { assignedIds } from './member-assign'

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
  memberId: string
  name: string
  color: string
  stars: number
  isCurrent: boolean
}

interface ChipMember {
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
    stars: byMember.get(m.id) ?? 0,
    isCurrent: m.id === currentMemberId,
  }))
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

/** True when `memberId` is one of the task's members (any of them, not only the first). */
function hasMember(t: FilterableTask, memberId: string): boolean {
  return assignedIds(t, t.assigned_member_id).includes(memberId)
}

/** Tasks matching the filter bar entry and the member chip together. */
export function filterTasks<T extends FilterableTask>(
  tasks: readonly T[],
  state: FilterState,
  currentMemberId: string | null | undefined,
): T[] {
  let out = tasks.slice()
  if (state.filter === 'mine') out = out.filter((t) => !!currentMemberId && hasMember(t, currentMemberId))
  else if (state.filter !== 'all') out = out.filter((t) => t.category === state.filter)
  const memberId = state.memberId
  if (memberId) out = out.filter((t) => hasMember(t, memberId))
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
