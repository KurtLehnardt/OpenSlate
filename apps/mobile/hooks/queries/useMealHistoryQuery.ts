import { useQuery } from '@tanstack/react-query';
import { calTrace } from '../../lib/calendar-trace';
import { getRepos } from '../../lib/db/client';
import { useHousehold } from '../../contexts/HouseholdContext';
import { historyRange, readHistoryRows, sameHistoryRows, type MealHistoryRows } from '../../lib/recipe-ideas/history';

/**
 * The meals and repeating meals of the meal history (lib/recipe-ideas/history.ts),
 * read once when `enabled` turns on. Keyed under 'meals', so a meal or
 * meal_series write refreshes it (hooks/useLocalInvalidation.ts). Not kept
 * after the sheet closes (gcTime 0): a reopened sheet must not plan from the
 * history it had before. For the same reason each `reader` has rows of its own:
 * the suggestions stay on the screen under the sheet, and would keep the old rows.
 */
export function useMealHistoryQuery(reader: 'plan' | 'ideas' | 'chosen', today: string, through: string, enabled: boolean) {
  const { household } = useHousehold();
  const { to } = historyRange(today, through);

  return useQuery({
    queryKey: ['meals', household?.id, 'history', reader, today, to],
    queryFn: async (): Promise<MealHistoryRows> => {
      const id = household?.id;
      if (!id) return { meals: [], series: [] };
      // One transaction, because the history is read in parts. The write of a meal between two of them would be missed
      // for good: a first read that is still running is not started again when its query is invalidated.
      return (await getRepos()).tx(async (r) => {
        const began = Date.now();
        const rows = await readHistoryRows(r, id, today, to);
        // Every other read and write waits this long.
        calTrace('history', { forPlan: reader === 'plan', meals: rows.meals.length, series: rows.series.length, ms: Date.now() - began });
        return rows;
      });
    },
    enabled: enabled && !!household?.id,
    gcTime: 0,
    // The library's own comparison goes through every field of a year of meals.
    structuralSharing: (before, now) => (before && sameHistoryRows(before as MealHistoryRows, now as MealHistoryRows) ? before : now),
  });
}
