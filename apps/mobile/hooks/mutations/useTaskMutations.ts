import { useMutation, useQueryClient } from '@tanstack/react-query';
import { queueMutation } from '../../lib/offline-queue';
import { useHousehold } from '../../contexts/HouseholdContext';
import { generateId } from '../../lib/utils';
import type { Task } from '@skylite/shared';

type CreateTaskInput = {
  title: string;
  description?: string;
  category?: string;
  assigned_member_id?: string;
  star_value?: number;
  recurrence?: string;
};

type UpdateTaskInput = {
  id: string;
} & Partial<CreateTaskInput>;

export function useCreateTask() {
  const queryClient = useQueryClient();
  const { household } = useHousehold();

  return useMutation({
    mutationFn: async (input: CreateTaskInput) => {
      if (!household?.id) throw new Error('No household');
      await queueMutation({
        table: 'tasks',
        operation: 'insert',
        data: {
          id: generateId(),
          household_id: household.id,
          title: input.title,
          description: input.description ?? null,
          category: input.category ?? null,
          assigned_member_id: input.assigned_member_id ?? null,
          star_value: input.star_value ?? 1,
          recurrence: input.recurrence ?? null,
        },
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tasks', household?.id] });
    },
  });
}

export function useUpdateTask() {
  const queryClient = useQueryClient();
  const { household } = useHousehold();

  return useMutation({
    mutationFn: async (input: UpdateTaskInput) => {
      const { id, ...updates } = input;
      await queueMutation({
        table: 'tasks',
        operation: 'update',
        data: updates as Record<string, unknown>,
        match: { id },
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tasks', household?.id] });
    },
  });
}

export function useDeleteTask() {
  const queryClient = useQueryClient();
  const { household } = useHousehold();

  return useMutation({
    mutationFn: async (taskId: string) => {
      await queueMutation({
        table: 'tasks',
        operation: 'delete',
        data: {},
        match: { id: taskId },
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tasks', household?.id] });
    },
  });
}

export function useCompleteTask() {
  const queryClient = useQueryClient();
  const { household, currentMember } = useHousehold();

  return useMutation({
    mutationFn: async (task: Task) => {
      if (!currentMember) throw new Error('No current member');
      await queueMutation({
        table: 'task_completions',
        operation: 'insert',
        data: {
          id: generateId(),
          task_id: task.id,
          member_id: currentMember.id,
          stars_earned: task.star_value,
        },
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tasks', household?.id] });
      queryClient.invalidateQueries({ queryKey: ['star-balances', household?.id] });
    },
  });
}
