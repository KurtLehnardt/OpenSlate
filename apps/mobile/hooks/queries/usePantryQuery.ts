import { useQuery } from '@tanstack/react-query';
import { getRepos } from '../../lib/db/client';
import { useHousehold } from '../../contexts/HouseholdContext';
import type { PantryItemRecord } from '../../lib/db/rows';

/**
 * The household's pantry, name ascending. The key starts with 'pantry', which
 * the db bus invalidates when pantry_items changes (hooks/useLocalInvalidation.ts),
 * so a write from any screen refetches this list.
 */
export function usePantryQuery(wanted = true) {
  const { household } = useHousehold();

  return useQuery({
    queryKey: ['pantry', household?.id],
    queryFn: async (): Promise<PantryItemRecord[]> => {
      if (!household?.id) return [];
      const repos = await getRepos();
      return repos.pantry.list(household.id);
    },
    enabled: wanted && !!household?.id,
  });
}
