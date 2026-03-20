import { useQuery } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';
import { useHousehold } from '../../contexts/HouseholdContext';
import type { Meal, Recipe } from '../../../../src/types/database';

export interface MealWithRecipe extends Meal {
  recipe: Recipe | null;
}

export function useMealsQuery(startDate: string, endDate: string) {
  const { household } = useHousehold();

  return useQuery({
    queryKey: ['meals', household?.id, startDate, endDate],
    queryFn: async (): Promise<MealWithRecipe[]> => {
      if (!household?.id) return [];

      const { data: meals, error: mealsError } = await supabase
        .from('meals')
        .select('*')
        .eq('household_id', household.id)
        .gte('date', startDate)
        .lte('date', endDate)
        .order('date', { ascending: true });

      if (mealsError) throw mealsError;
      if (!meals || meals.length === 0) return [];

      // Fetch associated recipes
      const recipeIds = meals.map((m) => m.recipe_id).filter(Boolean) as string[];
      let recipes: Recipe[] = [];
      if (recipeIds.length > 0) {
        const { data, error } = await supabase
          .from('recipes')
          .select('*')
          .in('id', recipeIds);
        if (error) throw error;
        recipes = data ?? [];
      }

      return meals.map((meal) => ({
        ...meal,
        recipe: recipes.find((r) => r.id === meal.recipe_id) ?? null,
      }));
    },
    enabled: !!household?.id && !!startDate && !!endDate,
  });
}
