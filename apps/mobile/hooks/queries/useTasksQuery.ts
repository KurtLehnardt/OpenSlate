import { useQuery } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';
import { useHousehold } from '../../contexts/HouseholdContext';
import type { Task, TaskCompletion } from '../../../../src/types/database';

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

export function useTasksQuery() {
  const { household } = useHousehold();

  return useQuery({
    queryKey: ['tasks', household?.id],
    queryFn: async (): Promise<TaskWithCompletions[]> => {
      if (!household?.id) return [];

      const { data: tasks, error: tasksError } = await supabase
        .from('tasks')
        .select('*')
        .eq('household_id', household.id)
        .order('created_at', { ascending: false });

      if (tasksError) throw tasksError;
      if (!tasks || tasks.length === 0) return [];

      const taskIds = tasks.map((t) => t.id);
      const { data: completions, error: compError } = await supabase
        .from('task_completions')
        .select('*')
        .in('task_id', taskIds);

      if (compError) throw compError;

      const today = new Date().toISOString().split('T')[0];

      return tasks.map((task) => {
        const taskCompletions = (completions ?? []).filter((c) => c.task_id === task.id);
        const isCompletedToday = taskCompletions.some(
          (c) => c.completed_at.split('T')[0] === today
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

      const { data: completions, error: compError } = await supabase
        .from('task_completions')
        .select('member_id, stars_earned')
        .in(
          'task_id',
          (await supabase.from('tasks').select('id').eq('household_id', household.id)).data?.map((t) => t.id) ?? []
        );

      if (compError) throw compError;

      const { data: redemptions, error: redError } = await supabase
        .from('reward_redemptions')
        .select('member_id, stars_spent')
        .in('member_id', members.map((m) => m.id))
        .eq('status', 'approved');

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
