import { useQuery } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';
import { useHousehold } from '../../contexts/HouseholdContext';
import type { Recipe } from '../../../../src/types/database';

export function useRecipesQuery() {
  const { household } = useHousehold();

  return useQuery({
    queryKey: ['recipes', household?.id],
    queryFn: async (): Promise<Recipe[]> => {
      if (!household?.id) return [];

      const { data, error } = await supabase
        .from('recipes')
        .select('*')
        .eq('household_id', household.id)
        .order('title', { ascending: true });

      if (error) throw error;
      return data ?? [];
    },
    enabled: !!household?.id,
  });
}
