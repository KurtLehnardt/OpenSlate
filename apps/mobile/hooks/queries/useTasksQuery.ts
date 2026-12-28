import { useQuery } from '@tanstack/react-query';
import { getRepos } from '../../lib/db/client';
import { useHousehold } from '../../contexts/HouseholdContext';
import { householdDayWindow } from '../../lib/taskDay';
import { withTodayState } from '../../lib/task-progress';
import { STREAK_LOOKBACK_DAYS, addDays } from '../../lib/task-schedule';
import { householdTodayKey } from '../../lib/dates';
import { parseWallClock } from '../../lib/wallclock';
import type { TaskCompletionRecord } from '../../lib/db/rows';
import type { StarBalance, TaskWithMembers } from '../../lib/db/repos/types';

export type { StarBalance };

/** A task with every member (memberIds, schema v4) and its recent completions. */
export interface TaskWithCompletions extends TaskWithMembers {
  /**
   * Completions and skips (schema v9) of the last STREAK_LOOKBACK_DAYS
   * household days and today, newest first: today's decide "done today", the
   * rest the streaks (lib/task-schedule.ts).
   */
  completions: TaskCompletionRecord[];
  /** Newest 'done' completion since the schedule started (repeat after completion, one-off chores). */
  lastDoneAt: string | null;
  /** The same per member (a shared one-off or after-completion chore is done per member). */
  lastDoneBy: Record<string, string>;
  /** Handled today: completed or skipped. */
  isCompletedToday: boolean;
  /** Members with a completion or a skip in the household's current day (per-member completion of shared tasks). */
  completedTodayBy: string[];
  /** Members whose only rows today are skips. */
  skippedTodayBy: string[];
}

/** Start of the household day STREAK_LOOKBACK_DAYS before today (UTC ISO). */
export function streakWindowStartIso(timezone: string, now: Date = new Date()): string {
  const today = householdTodayKey(timezone);
  try {
    return parseWallClock(`${addDays(today, -STREAK_LOOKBACK_DAYS)}T00:00:00`, timezone).toISOString();
  } catch {
    return householdDayWindow(timezone, now).startIso;
  }
}

interface TasksQueryOptions<T> {
  /** False reads nothing. */
  enabled?: boolean;
  /** While the chores are read again for another time zone, the ones read before stay. */
  keepPrevious?: boolean;
  /** The caller is drawn again only when this changes. */
  select?: (tasks: TaskWithCompletions[]) => T;
}

export function useTasksQuery<T = TaskWithCompletions[]>({ enabled = true, keepPrevious = false, select }: TasksQueryOptions<T> = {}) {
  const { household, timezone: householdTimezone } = useHousehold();

  return useQuery({
    queryKey: ['tasks', household?.id, householdTimezone],
    queryFn: async (): Promise<TaskWithCompletions[]> => {
      if (!household?.id) return [];

      // Household-local days, not UTC (lib/taskDay.ts). Only the streak
      // lookback is loaded (lib/task-schedule.ts STREAK_LOOKBACK_DAYS): the
      // full history of a long-lived chore would be wasted work on every
      // refetch, and the one older fact the board needs, the last 'done'
      // completion, comes with each task (lastDoneAt).
      const repos = await getRepos();
      const tasks = await repos.tasks.listWithCompletions(household.id, {
        completionsSinceIso: streakWindowStartIso(householdTimezone),
      });

      // The household day is computed once for every task.
      return withTodayState(tasks, householdTimezone);
    },
    enabled: enabled && !!household?.id,
    placeholderData: keepPrevious
      ? (previous, query) => (query?.queryKey[1] === household?.id ? previous : undefined)
      : undefined,
    select,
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
