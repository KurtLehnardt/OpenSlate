import { useMutation, useQueryClient } from '@tanstack/react-query';
import { queueMutation } from '../../lib/offline-queue';
import { useHousehold } from '../../contexts/HouseholdContext';
import { generateId } from '../../lib/utils';

export function useCreateList() {
  const queryClient = useQueryClient();
  const { household } = useHousehold();

  return useMutation({
    mutationFn: async (name: string) => {
      if (!household?.id) throw new Error('No household');
      await queueMutation({
        table: 'lists',
        operation: 'insert',
        data: { id: generateId(), household_id: household.id, name },
      });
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
    mutationFn: async ({ id, name }: { id: string; name: string }) => {
      await queueMutation({
        table: 'lists',
        operation: 'update',
        data: { name },
        match: { id },
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['lists', household?.id] });
    },
  });
}

export function useDeleteList() {
  const queryClient = useQueryClient();
  const { household } = useHousehold();

  return useMutation({
    mutationFn: async (listId: string) => {
      await queueMutation({
        table: 'lists',
        operation: 'delete',
        data: {},
        match: { id: listId },
      });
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
    mutationFn: async ({ listId, text, sortOrder }: { listId: string; text: string; sortOrder?: number }) => {
      await queueMutation({
        table: 'list_items',
        operation: 'insert',
        data: {
          id: generateId(),
          list_id: listId,
          text,
          sort_order: sortOrder ?? 0,
        },
      });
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
      await queueMutation({
        table: 'list_items',
        operation: 'update',
        data: { checked },
        match: { id: itemId },
      });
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
      await queueMutation({
        table: 'list_items',
        operation: 'delete',
        data: {},
        match: { id: itemId },
      });
      return { listId };
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['lists', household?.id] });
      queryClient.invalidateQueries({ queryKey: ['list-detail', variables.listId] });
    },
  });
}

export function useReorderItems() {
  const queryClient = useQueryClient();
  const { household } = useHousehold();

  return useMutation({
    mutationFn: async ({ items, listId }: { items: { id: string; sort_order: number }[]; listId: string }) => {
      for (const item of items) {
        await queueMutation({
          table: 'list_items',
          operation: 'update',
          data: { sort_order: item.sort_order },
          match: { id: item.id },
        });
      }
      return { listId };
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['lists', household?.id] });
      queryClient.invalidateQueries({ queryKey: ['list-detail', variables.listId] });
    },
  });
}
