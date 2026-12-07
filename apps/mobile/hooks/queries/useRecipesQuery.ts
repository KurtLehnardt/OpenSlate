import { useQuery } from '@tanstack/react-query';
import { getRepos } from '../../lib/db/client';
import { useHousehold } from '../../contexts/HouseholdContext';
import type { Recipe } from '@openslate/shared';

export function useRecipesQuery() {
  const { household } = useHousehold();

  return useQuery({
    queryKey: ['recipes', household?.id],
    queryFn: async (): Promise<Recipe[]> => {
      if (!household?.id) return [];
      const repos = await getRepos();
      return repos.recipes.list(household.id);
    },
    enabled: !!household?.id,
  });
}
