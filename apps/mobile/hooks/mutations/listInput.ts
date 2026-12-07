/** Pure input builders for the list mutations (kept free of React Native for tests). */
import { DEFAULT_LIST_TYPE, type ListType } from '../../lib/list-types';

/** What the new-list form submits. A bare name (older callers) makes a shopping list. */
export type NewListInput = string | { name: string; list_type?: ListType };

/** The repo create input for a new list; list_type defaults to shopping. */
export function newListRecord(householdId: string, input: NewListInput) {
  const { name, list_type } = typeof input === 'string' ? { name: input, list_type: undefined } : input;
  return { household_id: householdId, name, list_type: list_type ?? DEFAULT_LIST_TYPE };
}

/** The repo patch for a list rename and/or type change; omitted fields stay as they are. */
export function listPatch({ name, list_type }: { name?: string; list_type?: ListType }) {
  const patch: { name?: string; list_type?: ListType } = {};
  if (name !== undefined) patch.name = name;
  if (list_type !== undefined) patch.list_type = list_type;
  return patch;
}
