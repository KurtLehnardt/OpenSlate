import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { getRepos } from '../../lib/db/client';
import { useHousehold } from '../../contexts/HouseholdContext';
import type { MealSeriesRecord } from '../../lib/db/rows';

/**
 * The repeating meals a week reads (meal planner depth P6, issue #310):
 * meal_series.listRange, every series starting on or before `endDate` (ended
 * ones too, since a member can still end the one before it). Feed the rows to
 * seriesOccurrences / occurrencesBySlot (lib/meal-repeat.ts). Keyed under
 * 'meals', so a meal_series write refreshes it (hooks/useLocalInvalidation.ts).
 */
export function useMealSeriesQuery(startDate: string, endDate: string) {
  const { household } = useHousehold();

  return useQuery({
    queryKey: ['meals', household?.id, 'series', startDate, endDate],
    queryFn: async (): Promise<MealSeriesRecord[]> => {
      if (!household?.id) return [];
      return (await getRepos()).mealSeries.listRange(household.id, startDate, endDate);
    },
    enabled: !!household?.id && !!startDate && !!endDate,
  });
}

/**
 * Every live member of the lineages of `rootIds` (meal_series.lineage), for
 * the meal sheet and the repeat editor: a member's effective end and a meal's
 * own repeat need the whole lineage, also the members that start after the
 * week shown.
 */
export function useSeriesLineagesQuery(rootIds: readonly string[]) {
  const { household } = useHousehold();
  const ids = [...new Set(rootIds)].sort();

  return useQuery({
    queryKey: ['meals', household?.id, 'lineages', ids.join(',')],
    queryFn: async (): Promise<MealSeriesRecord[]> => {
      const repo = (await getRepos()).mealSeries;
      return (await Promise.all(ids.map((id) => repo.lineage(id)))).flat();
    },
    enabled: !!household?.id && ids.length > 0,
    // The previous lineages stay while the next ones load; callers wait on isPlaceholderData before acting on them.
    placeholderData: keepPreviousData,
  });
}
