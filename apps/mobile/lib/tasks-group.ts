/**
 * Pure logic for the Tasks screen's category sections: grouping, per-group
 * progress, the collapsed-section set and the flat row list the grid renders.
 * No react-native import, so it stays unit-testable under plain node.
 *
 * Completion is NOT recomputed here: every task's done state comes from
 * completionState in ./tasks-segment, the same function the task card uses
 * (it already reads "completed today" in the household's day, so a recurring
 * task starts each day undone).
 */
import { DEFAULT_TASK_CATEGORIES } from './chips'
import { categoryKey, cleanCategory, completionState } from './tasks-segment'

export { categoryKey }

type CompletableTask = Parameters<typeof completionState>[0]

export interface GroupableTask extends CompletableTask {
  id: string
}

export interface TaskGroup<T extends GroupableTask> {
  /** Stable key for collapsed state and list keys: category-derived, or UNCATEGORISED_KEY. */
  key: string
  /** Section title. */
  label: string
  /** The category the tasks share, or null for the Uncategorised group. */
  category: string | null
  tasks: T[]
  /** Tasks counted done under the progress rule below. */
  done: number
  total: number
}

/** Key of the Uncategorised group (what categoryKey gives for no category). */
export const UNCATEGORISED_KEY = categoryKey(null)
export const UNCATEGORISED_LABEL = 'Uncategorised'

/**
 * Group tasks by category and count each group's done tasks.
 *
 * Order (issue #165): the default categories in their listed order
 * (DEFAULT_TASK_CATEGORIES), then custom categories alphabetically
 * (case-insensitive), then Uncategorised. Tasks keep their input order inside
 * a group. Categories compare case-insensitively ("chores" joins "Chores"); a
 * default category shows with its default spelling, a custom one with the
 * spelling of its first task. A group exists only when it has a task, so there
 * are no empty sections, and no tasks gives no groups.
 *
 * Progress rule: ONE rule for cards and headers. A task counts as done when
 * completionState(task, viewerId, activeMemberIds) says it is done, with the
 * viewer being the device's current member (never the member filter), so the
 * header's done count always equals the number of cards shown done.
 * - Unassigned or single-member task: done when anyone completed it today.
 * - Shared task: done for a member viewer when they completed it; for a viewer
 *   who is not one of its active members, done when every active member is.
 * A shared task counts once toward done and total (not once per member); the
 * card's "1 of 3 done" is its own, finer count.
 */
export function groupTasksByCategory<T extends GroupableTask & { category: string | null }>(
  tasks: readonly T[],
  viewerId: string | null | undefined,
  activeMemberIds?: readonly string[] | null,
): TaskGroup<T>[] {
  const defaultRank = new Map<string, number>(DEFAULT_TASK_CATEGORIES.map((c, i) => [c.toLowerCase(), i]))
  const byKey = new Map<string, TaskGroup<T>>()
  for (const task of tasks) {
    const category = cleanCategory(task.category)
    const key = categoryKey(category)
    let group = byKey.get(key)
    if (!group) {
      const rank = category === null ? undefined : defaultRank.get(category.toLowerCase())
      const label = category === null ? UNCATEGORISED_LABEL : rank === undefined ? category : DEFAULT_TASK_CATEGORIES[rank]
      group = { key, label, category: category === null ? null : label, tasks: [], done: 0, total: 0 }
      byKey.set(key, group)
    }
    group.tasks.push(task)
    group.total += 1
    if (completionState(task, viewerId, activeMemberIds).done) group.done += 1
  }

  const rank = (g: TaskGroup<T>): number => {
    if (g.category === null) return Number.MAX_SAFE_INTEGER
    return defaultRank.get(g.category.toLowerCase()) ?? DEFAULT_TASK_CATEGORIES.length
  }
  return [...byKey.values()].sort((a, b) => {
    const ra = rank(a)
    const rb = rank(b)
    if (ra !== rb) return ra - rb
    return a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }) || a.key.localeCompare(b.key)
  })
}

/** "2 of 5 done" for a section header. */
export function groupProgressLabel(group: Pick<TaskGroup<GroupableTask>, 'done' | 'total'>): string {
  return `${group.done} of ${group.total} done`
}

/** 0 to 1 for the progress bar; 0 for an empty group. */
export function groupProgressFraction(group: Pick<TaskGroup<GroupableTask>, 'done' | 'total'>): number {
  return group.total === 0 ? 0 : Math.min(1, Math.max(0, group.done / group.total))
}

/** Accessibility label of a section header: title, progress, and "collapsed" when it is. */
export function groupHeaderA11yLabel(
  group: Pick<TaskGroup<GroupableTask>, 'label' | 'done' | 'total'>,
  collapsed: boolean,
): string {
  // "expanded" is left out: the header's accessibilityState.expanded makes the
  // screen reader announce it, so the label only names the collapsed state.
  return `${group.label}, ${groupProgressLabel(group)}${collapsed ? ', collapsed' : ''}`
}

/**
 * The categories for the filter bar, built from the same grouping as the
 * sections (so chips and sections always agree on spelling, case and order):
 * default categories, then custom A to Z. Uncategorised has no chip.
 */
export function categoryFilterOptions<T extends GroupableTask & { category: string | null }>(
  tasks: readonly T[],
): string[] {
  return groupTasksByCategory(tasks, null)
    .filter((g) => g.category !== null)
    .map((g) => g.label)
}

// --- collapsed sections -----------------------------------------------------

/**
 * Upper bound on remembered keys, so a corrupt or hostile value cannot grow
 * without limit. Over the cap the OLDEST keys go (the stored order is oldest
 * first), so a section collapsed just now is never the one dropped.
 */
export const MAX_COLLAPSED_KEYS = 200

/**
 * The stored form of a group key: prefixed with the household id, so a
 * database holding several households keeps their collapsed sections apart.
 */
export function collapsedStorageKey(householdId: string, groupKey: string): string {
  return `${householdId}:${groupKey}`
}

/** The group keys collapsed for one household (prefix removed). */
export function collapsedForHousehold(stored: ReadonlySet<string>, householdId: string): Set<string> {
  const prefix = `${householdId}:`
  const out = new Set<string>()
  for (const key of stored) if (key.startsWith(prefix)) out.add(key.slice(prefix.length))
  return out
}

/**
 * Whether a stored key is kept when the household's tasks use `currentGroupKeys`:
 * another household's keys always stay; this household's stay only while its
 * group still exists (a deleted category does not leave a key behind).
 */
export function keepCollapsedKey(key: string, householdId: string, currentGroupKeys: ReadonlySet<string>): boolean {
  const prefix = `${householdId}:`
  return !key.startsWith(prefix) || currentGroupKeys.has(key.slice(prefix.length))
}

/** The stored keys, oldest first; empty for anything that is not a JSON array of strings. */
export function parseCollapsed(raw: string | null | undefined): Set<string> {
  if (!raw) return new Set()
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return new Set()
    const keys = parsed.filter((k): k is string => typeof k === 'string' && k.length > 0)
    return new Set(keys.slice(-MAX_COLLAPSED_KEYS))
  } catch {
    return new Set()
  }
}

/** Stored form of the collapsed keys: insertion order (oldest first), the newest MAX_COLLAPSED_KEYS. */
export function serializeCollapsed(collapsed: ReadonlySet<string>): string {
  return JSON.stringify([...collapsed].slice(-MAX_COLLAPSED_KEYS))
}

/** A new set with `key` collapsed when it was open, open when it was collapsed (a re-collapsed key becomes the newest). */
export function toggleCollapsed(collapsed: ReadonlySet<string>, key: string): Set<string> {
  const next = new Set(collapsed)
  if (!next.delete(key)) next.add(key)
  return next
}

// --- list rows --------------------------------------------------------------

export type TaskListRow<T extends GroupableTask> =
  | { type: 'header'; key: string; group: TaskGroup<T>; collapsed: boolean }
  | { type: 'row'; key: string; tasks: T[] }

/**
 * The flat list the Tasks grid renders: a header per group, then (unless the
 * group is collapsed) its tasks chunked into rows of `cols` cards. A collapsed
 * group still shows its header, so its progress stays visible.
 */
export function buildTaskListRows<T extends GroupableTask>(
  groups: readonly TaskGroup<T>[],
  collapsed: ReadonlySet<string>,
  cols: number,
): TaskListRow<T>[] {
  const perRow = Math.max(1, Math.floor(cols))
  const rows: TaskListRow<T>[] = []
  for (const group of groups) {
    const isCollapsed = collapsed.has(group.key)
    rows.push({ type: 'header', key: `h:${group.key}`, group, collapsed: isCollapsed })
    if (isCollapsed) continue
    for (let i = 0; i < group.tasks.length; i += perRow) {
      const chunk = group.tasks.slice(i, i + perRow)
      rows.push({ type: 'row', key: `r:${group.key}:${chunk[0].id}`, tasks: chunk })
    }
  }
  return rows
}
