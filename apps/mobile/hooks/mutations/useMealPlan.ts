import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { MealPlan } from '@skylite/shared';
import { getRepos } from '../../lib/db/client';
import { useHousehold } from '../../contexts/HouseholdContext';
import { applyMealPlan, type ApplyOptions, type ApplyResult } from '../../lib/meal-plan/apply';

export interface ApplyMealPlanInput {
  plan: MealPlan;
  /** Everything of ApplyOptions except `repos`, which the hook supplies. */
  options?: Omit<ApplyOptions, 'repos'>;
}

/**
 * Apply a plan from planMeals in one transaction (lib/meal-plan/apply.ts).
 *
 * An expected problem (no household, a list that is not a shopping list, an
 * invalid plan) comes back as `{ ok: false, error }` and writes nothing; the
 * caller shows `error.message`. An unexpected failure rolls everything back
 * and rejects, so `mutation.isError` is set.
 *
 * applyMealPlan emits each changed table on the db bus after the commit, and
 * useLocalInvalidation refetches the meals, events and lists queries from
 * that. The invalidations below only cover a screen mounted without the bus
 * and are otherwise a cheap no-op duplicate.
 */
export function useApplyMealPlan() {
  const queryClient = useQueryClient();
  const { household } = useHousehold();

  return useMutation({
    mutationFn: async ({ plan, options }: ApplyMealPlanInput): Promise<ApplyResult> => {
      if (!household?.id) throw new Error('No household');
      const repos = await getRepos();
      return applyMealPlan(plan, { ...options, repos });
    },
    onSuccess: (result) => {
      if (!result.ok) return;
      queryClient.invalidateQueries({ queryKey: ['meals', household?.id] });
      queryClient.invalidateQueries({ queryKey: ['events'] });
      if (result.summary.groceries) {
        queryClient.invalidateQueries({ queryKey: ['lists', household?.id] });
        queryClient.invalidateQueries({ queryKey: ['list-detail', result.summary.groceries.listId] });
      }
    },
  });
}
