import { useMutation, useQueryClient } from '@tanstack/react-query';
import { getRepos } from '../../lib/db/client';
import { useHousehold } from '../../contexts/HouseholdContext';
import { householdDayWindow } from '../../lib/taskDay';
import { completionState } from '../../lib/tasks-segment';
import { buildTaskPatch } from './taskPatch';
import type { Task } from '@skylite/shared';

type CreateTaskInput = {
  title: string;
  description?: string;
  category?: string;
  assigned_member_id?: string;
  /** Every member (schema v4), primary first. */
  memberIds?: string[];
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
      const repos = await getRepos();
      return repos.tasks.create({
        household_id: household.id,
        title: input.title,
        description: input.description ?? null,
        category: input.category ?? null,
        assigned_member_id: input.assigned_member_id ?? null,
        memberIds: input.memberIds,
        star_value: input.star_value ?? 1,
        recurrence: input.recurrence ?? null,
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
      const patch = buildTaskPatch(updates);
      const repos = await getRepos();
      const updated = await repos.tasks.update(id, patch);
      if (!updated) throw new Error('Task not found');
      return updated;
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
      const repos = await getRepos();
      // Completions are kept (task_id becomes null), so earned stars stay.
      await repos.tasks.remove(taskId);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tasks', household?.id] });
    },
  });
}

export function useCompleteTask() {
  const queryClient = useQueryClient();
  const { household, currentMember, members, timezone } = useHousehold();

  return useMutation({
    mutationFn: async (task: Task & { memberIds?: readonly string[] | null }) => {
      if (!currentMember) throw new Error('No current member');
      // A shared task is completed by its own members only (lib/tasks-segment
      // completionState); the UI hides Mark Done, this is the backstop.
      const { canComplete } = completionState(
        { ...task, isCompletedToday: false },
        currentMember.id,
        members.map((m) => m.id)
      );
      if (!canComplete) throw new Error('Only the members assigned to this task can complete it');
      const repos = await getRepos();
      // stars_earned is the task's current star_value, read inside the insert.
      // onceSinceIso: at most one completion per member and household day, so a
      // double tap (or a second device) cannot award the stars twice.
      return repos.tasks.complete(task.id, currentMember.id, {
        onceSinceIso: householdDayWindow(timezone).startIso,
      });
    },
    // Returned (awaited) on purpose: the mutation stays pending until the
    // refetches land, so screens' in-flight guards cover the stale window in
    // which the list still says "not done".
    onSuccess: (_completion, task) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ['tasks', household?.id] }),
        queryClient.invalidateQueries({ queryKey: ['star-balances', household?.id] }),
        queryClient.invalidateQueries({ queryKey: ['task-completions', task.id] }),
      ]),
  });
}
