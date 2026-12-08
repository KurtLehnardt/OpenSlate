import { useQuery } from '@tanstack/react-query';
import { getRepos } from '../../lib/db/client';
import { useHousehold } from '../../contexts/HouseholdContext';
import { householdDayWindow, isCompletedToday } from '../../lib/taskDay';
import type { TaskCompletionRecord } from '../../lib/db/rows';
import type { StarBalance, TaskWithMembers } from '../../lib/db/repos/types';

export type { StarBalance };

/** A task with every member (memberIds, schema v4) and today's completions. */
export interface TaskWithCompletions extends TaskWithMembers {
  /** Completions since the start of the household's current day (newest first). */
  completions: TaskCompletionRecord[];
  isCompletedToday: boolean;
}

export function useTasksQuery() {
  const { household, timezone: householdTimezone } = useHousehold();

  return useQuery({
    queryKey: ['tasks', household?.id, householdTimezone],
    queryFn: async (): Promise<TaskWithCompletions[]> => {
      if (!household?.id) return [];

      // Household-local day, not UTC (lib/taskDay.ts). Only today's completions
      // are loaded: the board only needs "done today", and the full history of
      // a long-lived chore would be wasted work on every refetch.
      const { startIso } = householdDayWindow(householdTimezone);
      const repos = await getRepos();
      const tasks = await repos.tasks.listWithCompletions(household.id, { completionsSinceIso: startIso });

      return tasks.map((task) => ({
        ...task,
        isCompletedToday: isCompletedToday(
          task.completions.map((c) => c.completed_at),
          householdTimezone
        ),
      }));
    },
    enabled: !!household?.id,
  });
}

export function useStarBalances() {
  const { household, members } = useHousehold();

  return useQuery({
    queryKey: ['star-balances', household?.id],
    queryFn: async (): Promise<StarBalance[]> => {
      if (!household?.id) return [];
      const repos = await getRepos();
      // One SQL aggregate: earned minus pending/approved redemptions.
      return repos.balances.forHousehold(household.id);
    },
    enabled: !!household?.id && members.length > 0,
  });
}
