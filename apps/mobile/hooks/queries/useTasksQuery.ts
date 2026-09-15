import { useQuery } from '@tanstack/react-query';
import { db } from '../../lib/supabase';
import { useHousehold } from '../../contexts/HouseholdContext';
import { isCompletedOnHouseholdToday } from '../../lib/dates';
import type { Task, TaskCompletion } from '@skylite/shared';

export interface TaskWithCompletions extends Task {
  completions: TaskCompletion[];
  isCompletedToday: boolean;
}

export interface StarBalance {
  memberId: string;
  earned: number;
  spent: number;
  balance: number;
}

/**
 * Redemption states that count against a member's balance.
 *
 * This must match the rest of the product. `pending` counts as spent because a
 * redemption reserves the stars the moment it is requested — otherwise a child
 * could request three 50-star rewards on a 50-star balance and all three would
 * pass the affordability check while sitting in the approval queue.
 *
 * Canonical sources, all of which use pending + approved:
 *   - `public.deduct_stars` (supabase/migrations/00011_security_fixes.sql) —
 *     the server-side spend gate.
 *   - `getStarBalance` / `getMemberBalances`
 *     (apps/web/src/app/(dashboard)/rewards/actions.ts) — the web balance the
 *     rewards view refreshes to.
 *   - `useRewardsQuery` (apps/mobile/hooks/queries/useRewardsQuery.ts).
 *
 * (The web rewards *page* still computes an approved-only balance for its very
 * first server render before `getMemberBalances` replaces it; that is a web-side
 * inconsistency, not the convention, and is out of scope here.)
 */
const SPENT_STATUSES: string[] = ['pending', 'approved'];

export function useTasksQuery() {
  const { household } = useHousehold();
  const householdTimezone = household?.timezone;

  return useQuery({
    queryKey: ['tasks', household?.id, householdTimezone],
    queryFn: async (): Promise<TaskWithCompletions[]> => {
      if (!household?.id) return [];

      const { data: tasks, error: tasksError } = await db
        .from('tasks')
        .select('*')
        .eq('household_id', household.id)
        .order('created_at', { ascending: false });

      if (tasksError) throw tasksError;
      if (!tasks || tasks.length === 0) return [];

      const taskIds = tasks.map((t) => t.id);
      const { data: completions, error: compError } = await db
        .from('task_completions')
        .select('*')
        .in('task_id', taskIds);

      if (compError) throw compError;

      return tasks.map((task) => {
        const taskCompletions = (completions ?? []).filter((c) => c.task_id === task.id);
        // Household-local day, not UTC: `completed_at.split('T')[0]` rolled the
        // day over at UTC midnight, so between 5 PM and midnight Pacific this
        // list disagreed with the task detail screen about what was done today.
        const isCompletedToday = isCompletedOnHouseholdToday(
          taskCompletions.map((c) => c.completed_at),
          householdTimezone
        );
        return { ...task, completions: taskCompletions, isCompletedToday };
      });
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

      const { data: completions, error: compError } = await db
        .from('task_completions')
        .select('member_id, stars_earned')
        .in(
          'task_id',
          (await db.from('tasks').select('id').eq('household_id', household.id)).data?.map((t) => t.id) ?? []
        );

      if (compError) throw compError;

      const { data: redemptions, error: redError } = await db
        .from('reward_redemptions')
        .select('member_id, stars_spent')
        .in('member_id', members.map((m) => m.id))
        // Was `.eq('status', 'approved')`, which made this hook report a higher
        // balance than the rewards screen for anyone with a redemption awaiting
        // approval — and let them spend stars already reserved by that request.
        .in('status', SPENT_STATUSES);

      if (redError) throw redError;

      return members.map((member) => {
        const earned = (completions ?? [])
          .filter((c) => c.member_id === member.id)
          .reduce((sum, c) => sum + c.stars_earned, 0);
        const spent = (redemptions ?? [])
          .filter((r) => r.member_id === member.id)
          .reduce((sum, r) => sum + r.stars_spent, 0);
        return { memberId: member.id, earned, spent, balance: earned - spent };
      });
    },
    enabled: !!household?.id && members.length > 0,
  });
}
