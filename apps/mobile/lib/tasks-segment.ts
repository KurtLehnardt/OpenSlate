/**
 * Pure logic for the Tasks screen's Tasks | Rewards segmented control, the
 * per-segment primary action and the member star chips. No react-native
 * import, so it stays unit-testable under plain node.
 */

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

/** Tapping the active member chip clears the filter; any other chip selects that member. */
export function toggleMemberFilter(current: string | null, memberId: string): string | null {
  return current === memberId ? null : memberId
}

/** The filter to keep once the member list changes: cleared when that member is gone. */
export function resolveMemberFilter(current: string | null, memberIds: readonly string[]): string | null {
  return current !== null && memberIds.includes(current) ? current : null
}

export function chipA11yLabel(chip: StarChip, selected: boolean): string {
  const stars = `${chip.stars} ${chip.stars === 1 ? 'star' : 'stars'}`
  const who = chip.isCurrent ? `${chip.name} (you)` : chip.name
  return `${who}, ${stars}. ${selected ? 'Showing their tasks. Tap to show all' : 'Tap to show their tasks'}`
}
