/** Pure input builders for the list mutations (kept free of React Native for tests). */
import { DEFAULT_LIST_TYPE, type ListType } from '../../lib/list-types';

/** What the new-list form submits. A bare name (older callers) makes a shopping list. */
export type NewListInput = string | { name: string; list_type?: ListType; color?: string | null };

/** The repo create input for a new list; list_type defaults to shopping, no color leaves the column NULL. */
export function newListRecord(householdId: string, input: NewListInput) {
  const { name, list_type, color } = typeof input === 'string' ? { name: input, list_type: undefined, color: undefined } : input;
  return { household_id: householdId, name, list_type: list_type ?? DEFAULT_LIST_TYPE, ...(color ? { color } : {}) };
}

/** The repo patch for a list edit; omitted fields stay as they are, a null color removes it. */
export function listPatch({ name, list_type, color }: { name?: string; list_type?: ListType; color?: string | null }) {
  const patch: { name?: string; list_type?: ListType; color?: string | null } = {};
  if (name !== undefined) patch.name = name;
  if (list_type !== undefined) patch.list_type = list_type;
  if (color !== undefined) patch.color = color;
  return patch;
}

/**
 * What the Edit list dialog has to save: only the fields that differ from what
 * it opened with, so that a change another device made meanwhile is not undone.
 * null when there is nothing to write. A blank name is never written.
 */
export function listChanges(
  opened: { name: string; color: string | null },
  draft: { name: string; color: string | null }
): { name?: string; color?: string | null } | null {
  const name = draft.name.trim();
  if (!name) return null;
  const changes: { name?: string; color?: string | null } = {};
  // Compared trimmed on both sides: a stored name with outer spaces is not rewritten by a Save that did not touch it.
  if (name !== opened.name.trim()) changes.name = name;
  if (draft.color !== opened.color) changes.color = draft.color;
  return Object.keys(changes).length > 0 ? changes : null;
}
