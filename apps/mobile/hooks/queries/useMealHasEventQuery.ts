import { useQuery } from '@tanstack/react-query';
import { getRepos } from '../../lib/db/client';
import { useHousehold } from '../../contexts/HouseholdContext';

/**
 * Whether the meal has a linked calendar event (events.meal_id), for the meal
 * sheet's note that the event's members follow the "For" chips (spec 8). Keyed
 * under 'events', so a change to events or meals refreshes it
 * (hooks/useLocalInvalidation.ts).
 */
export function useMealHasEventQuery(mealId: string | null | undefined) {
  const { household } = useHousehold();

  return useQuery({
    queryKey: ['events', household?.id, 'meal-link', mealId],
    queryFn: async (): Promise<boolean> => {
      const repos = await getRepos();
      return (await repos.events.listForMeals([mealId!])).length > 0;
    },
    enabled: !!household?.id && !!mealId,
  });
}
