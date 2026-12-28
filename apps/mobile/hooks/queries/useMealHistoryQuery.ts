import { useQuery } from '@tanstack/react-query';
import { getRepos } from '../../lib/db/client';
import { useHousehold } from '../../contexts/HouseholdContext';
import { historyRange, readHistoryRows, sameHistoryRows, type MealHistoryRows } from '../../lib/recipe-ideas/history';

/**
 * The meals and repeating meals of the meal history (lib/recipe-ideas/history.ts),
 * read once when `enabled` turns on. Keyed under 'meals', so a meal or
 * meal_series write refreshes it (hooks/useLocalInvalidation.ts). Not kept
 * after the sheet closes (gcTime 0): a reopened sheet must not plan from the
 * history it had before.
 */
export function useMealHistoryQuery(today: string, through: string, enabled: boolean) {
  const { household } = useHousehold();
  const { to } = historyRange(today, through);

  return useQuery({
    queryKey: ['meals', household?.id, 'history', today, to],
    queryFn: async (): Promise<MealHistoryRows> => {
      if (!household?.id) return { meals: [], series: [] };
      return readHistoryRows(await getRepos(), household.id, today, to);
    },
    enabled: enabled && !!household?.id,
    gcTime: 0,
    // The library's own comparison goes through every field of a year of meals.
    structuralSharing: (before, now) => (before && sameHistoryRows(before as MealHistoryRows, now as MealHistoryRows) ? before : now),
  });
}
