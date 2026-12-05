/**
 * Pure master/detail selection helpers. No react-native import so they stay
 * unit-testable under plain node.
 */

/**
 * The id the detail pane should show, given the ids currently in the master
 * list and the id the user last selected.
 * - Keeps the selection while that id is still in the list.
 * - Falls back to the first id when nothing is selected yet or the selected
 *   item is gone (deleted here, or removed by a sync).
 * - Returns null when the list is empty.
 */
export function resolveSelection(ids: readonly string[], selectedId: string | null): string | null {
  if (ids.length === 0) return null
  if (selectedId !== null && ids.includes(selectedId)) return selectedId
  return ids[0]
}

/**
 * The id to select right after `deletedId` is deleted, before the list query
 * has refetched and dropped it: the first remaining id, or null when none.
 */
export function selectionAfterDelete(ids: readonly string[], deletedId: string): string | null {
  return resolveSelection(
    ids.filter((id) => id !== deletedId),
    null,
  )
}
