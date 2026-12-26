import { useMutation, useQueryClient } from '@tanstack/react-query';
import { getRepos } from '../../lib/db/client';
import { useHousehold } from '../../contexts/HouseholdContext';
import { listPatch, newListRecord, type NewListInput } from './listInput';
import type { ListType } from '../../lib/list-types';
import { movedItem, movedSection, type Direction } from '../../lib/list-sections';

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

/**
 * `items` is the FULL ordered list of the list's items: the repo renumbers
 * 0..n-1 in the order given by `sort_order` (the values only order the
 * entries; ids not listed are appended after, ids deleted meanwhile are
 * skipped). On failure the list is refetched so the UI shows the stored order.
 */
export function useReorderItems() {
  const queryClient = useQueryClient();
  const { household } = useHousehold();

  return useMutation({
    mutationFn: async ({ items, listId }: { items: { id: string; sort_order: number }[]; listId: string }) => {
      // One atomic renumbering; the repo keeps sort_order contiguous.
      const orderedIds = [...items].sort((a, b) => a.sort_order - b.sort_order).map((i) => i.id);
      const repos = await getRepos();
      await repos.listItems.reorder(listId, orderedIds);
      return { listId };
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['lists', household?.id] });
      queryClient.invalidateQueries({ queryKey: ['list-detail', variables.listId] });
    },
    onError: (_err, variables) => {
      queryClient.invalidateQueries({ queryKey: ['lists', household?.id] });
      queryClient.invalidateQueries({ queryKey: ['list-detail', variables.listId] });
    },
  });
}

/** One change of a list's sections (#250). A section or an item that is gone meanwhile is left alone. */
export type SectionChange =
  | { type: 'add'; name: string }
  | { type: 'rename'; id: string; name: string }
  | { type: 'remove'; id: string }
  | { type: 'shift'; id: string; direction: Direction }
  /** One place up or down within the item's own section. */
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
        // Worked out from the stored order, not from the screen's, so that quick taps add up.
        case 'shift':
          return repos.tx(async (r) => {
            const ids = movedSection(await r.listSections.list(listId), change.id, change.direction);
            if (ids) await r.listSections.reorder(listId, ids);
          });
        case 'shiftItem':
          return repos.tx(async (r) => {
            const ids = movedItem(await r.listSections.list(listId), await r.listItems.list(listId), change.itemId, change.direction);
            if (ids) await r.listItems.reorder(listId, ids);
          });
        case 'moveItem':
          return repos.listItems.moveToSection(change.itemId, change.sectionId);
      }
    },
    // The list cards show no sections: only the open list changes. Returned, so that a caller that waits sees the new list.
    onSettled: (_data, _err, variables) => queryClient.invalidateQueries({ queryKey: ['list-detail', variables.listId] }),
  });
}
