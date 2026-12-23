import { useQuery } from '@tanstack/react-query';
import { getRepos } from '../../lib/db/client';
import { useHousehold } from '../../contexts/HouseholdContext';
import type { MealRecord, RecipeRecord } from '../../lib/db/rows';

/**
 * A meal as the meal planner reads it: the mobile meal row (lib/db/rows.ts,
 * with its extra dishes and members; spec 11, not the shared web `Meal`) and
 * the recipe of its first dish, or null (no link, or an id that names no recipe).
 */
export type MealWithRecipe = MealRecord & {
  recipe: RecipeRecord | null;
};

export function useMealsQuery(startDate: string, endDate: string) {
  const { household } = useHousehold();

  return useQuery({
    queryKey: ['meals', household?.id, startDate, endDate],
    queryFn: async (): Promise<MealWithRecipe[]> => {
      if (!household?.id) return [];

      const repos = await getRepos();
      const meals = await repos.meals.listRange(household.id, startDate, endDate);
      if (meals.length === 0) return [];

      const recipeIds = meals.map((m) => m.recipe_id).filter((id): id is string => !!id);
      const recipes = await repos.recipes.getMany(recipeIds);
      const byId = new Map(recipes.map((r) => [r.id, r]));

      return meals.map((meal) => ({
        ...meal,
        recipe: (meal.recipe_id && byId.get(meal.recipe_id)) || null,
      }));
    },
    enabled: !!household?.id && !!startDate && !!endDate,
  });
}
