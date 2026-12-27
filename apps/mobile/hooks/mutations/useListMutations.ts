import { useMutation, useQueryClient } from '@tanstack/react-query';
import { getRepos } from '../../lib/db/client';
import { useHousehold } from '../../contexts/HouseholdContext';
import { listPatch, newListRecord, type NewListInput } from './listInput';
import type { ListType } from '../../lib/list-types';
import type { Direction } from '../../lib/list-sections';
import { stepItem, stepSection } from '../../lib/list-steps';
import { organizeList, previewOrganize, type OrganizePlan } from '../../lib/list-organize';

export function useCreateList() {
  const queryClient = useQueryClient();
  const { household } = useHousehold();

  return useMutation({
    mutationFn: async (input: NewListInput) => {
      if (!household?.id) throw new Error('No household');
      const repos = await getRepos();
      return repos.lists.create(newListRecord(household.id, input));
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['lists', household?.id] });
    },
  });
}

export function useUpdateList() {
  const queryClient = useQueryClient();
  const { household } = useHousehold();

  return useMutation({
    mutationFn: async ({ id, ...changes }: { id: string; name?: string; list_type?: ListType; color?: string | null }) => {
      const repos = await getRepos();
      // null: there is no such list any more.
      return repos.lists.update(id, listPatch(changes));
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['lists', household?.id] });
      queryClient.invalidateQueries({ queryKey: ['list-detail', variables.id] });
    },
  });
}

export function useDeleteList() {
  const queryClient = useQueryClient();
  const { household } = useHousehold();

  return useMutation({
    mutationFn: async (listId: string) => {
      const repos = await getRepos();
      await repos.lists.remove(listId);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['lists', household?.id] });
    },
  });
}

export function useAddItem() {
  const queryClient = useQueryClient();
  const { household } = useHousehold();

  return useMutation({
    /** sectionId: the section the item goes into (#250); none by default. */
    mutationFn: async ({ listId, text, sectionId }: { listId: string; text: string; sectionId?: string | null }) => {
      const repos = await getRepos();
      // No sort_order: the repo appends the item after the highest existing one.
      await repos.listItems.create({ list_id: listId, text, section_id: sectionId ?? null });
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['lists', household?.id] });
      queryClient.invalidateQueries({ queryKey: ['list-detail', variables.listId] });
    },
  });
}

export function useToggleItem() {
  const queryClient = useQueryClient();
  const { household } = useHousehold();

  return useMutation({
    mutationFn: async ({ itemId, checked, listId }: { itemId: string; checked: boolean; listId: string }) => {
      const repos = await getRepos();
      await repos.listItems.toggle(itemId, checked);
      return { listId };
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['lists', household?.id] });
      queryClient.invalidateQueries({ queryKey: ['list-detail', variables.listId] });
    },
  });
}

export function useDeleteItem() {
  const queryClient = useQueryClient();
  const { household } = useHousehold();

  return useMutation({
    mutationFn: async ({ itemId, listId }: { itemId: string; listId: string }) => {
      const repos = await getRepos();
      await repos.listItems.remove(itemId);
      return { listId };
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['lists', household?.id] });
      queryClient.invalidateQueries({ queryKey: ['list-detail', variables.listId] });
    },
  });
}

/** Removes every checked item of one list in a single statement; resolves to how many were removed. */
export function useClearChecked() {
  const queryClient = useQueryClient();
  const { household } = useHousehold();

  return useMutation({
    mutationFn: async ({ listId }: { listId: string }) => {
      const repos = await getRepos();
      return repos.listItems.clearChecked(listId);
    },
    onSuccess: (_removed, variables) => {
      queryClient.invalidateQueries({ queryKey: ['lists', household?.id] });
      queryClient.invalidateQueries({ queryKey: ['list-detail', variables.listId] });
    },
  });
}

/** What "Organize" would do to a list now (#251); writes nothing. */
export function useOrganizePreview() {
  return useMutation({
    mutationFn: async (listId: string) => previewOrganize(await getRepos(), listId),
  });
}

/** Merges and sorts a shopping list, when that is still what `asked` said (lib/list-organize.ts). */
export function useOrganizeList() {
  const queryClient = useQueryClient();
  const { household } = useHousehold();

  return useMutation({
    mutationFn: async ({ listId, asked }: { listId: string; asked: OrganizePlan }) => organizeList(await getRepos(), listId, asked),
    // Returned, so that a caller that waits sees the new list.
    onSettled: (_data, _err, variables) => {
      queryClient.invalidateQueries({ queryKey: ['lists', household?.id] });
      return queryClient.invalidateQueries({ queryKey: ['list-detail', variables.listId] });
    },
  });
}

/** One change of a list's sections (#250), or of the order of its items. A section or an item that is gone meanwhile is left alone. */
export type SectionChange =
  | { type: 'add'; name: string }
  | { type: 'rename'; id: string; name: string }
  | { type: 'remove'; id: string }
  | { type: 'shift'; id: string; direction: Direction }
  /** One place up or down within the item's own section, or in a list without sections. */
  | { type: 'shiftItem'; itemId: string; direction: Direction }
  /** Puts an item at the end of a section, or of the items without one (null). */
  | { type: 'moveItem'; itemId: string; sectionId: string | null };

export function useChangeSections() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ listId, change }: { listId: string; change: SectionChange }): Promise<unknown> => {
      const repos = await getRepos();
      switch (change.type) {
        case 'add':
          return repos.listSections.create({ list_id: listId, name: change.name });
        case 'rename':
          return repos.listSections.rename(change.id, change.name);
        case 'remove':
          return repos.listSections.remove(change.id);
        case 'shift':
          return stepSection(repos, listId, change.id, change.direction);
        case 'shiftItem':
          return stepItem(repos, listId, change.itemId, change.direction);
        case 'moveItem':
          return repos.listItems.moveToSection(change.itemId, change.sectionId);
      }
    },
    // The list cards show no sections: only the open list changes. Returned, so that a caller that waits sees the new list.
    onSettled: (_data, _err, variables) => queryClient.invalidateQueries({ queryKey: ['list-detail', variables.listId] }),
  });
}
