import { useMutation, useQueryClient } from '@tanstack/react-query';
import { getDb, getRepos } from '../../lib/db/client';
import { useHousehold } from '../../contexts/HouseholdContext';
import { trashRecipeImageValueIfUnused } from '../../lib/recipe-image-files';
import type { Json, MealType } from '@skylite/shared';

export function usePlanMeal() {
  const queryClient = useQueryClient();
  const { household } = useHousehold();

  return useMutation({
    mutationFn: async ({
      date,
      mealType,
      title,
      recipeId,
    }: {
      date: string;
      mealType: MealType;
      title: string;
      recipeId?: string;
    }) => {
      if (!household?.id) throw new Error('No household');
      const repos = await getRepos();
      // Upsert into the (household, date, meal_type) slot: re-planning a slot
      // replaces its meal and keeps the row id.
      await repos.meals.upsertSlot({
        household_id: household.id,
        date,
        meal_type: mealType,
        title,
        recipe_id: recipeId ?? null,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['meals', household?.id] });
    },
  });
}

export function useRemoveMeal() {
  const queryClient = useQueryClient();
  const { household } = useHousehold();

  return useMutation({
    mutationFn: async (mealId: string) => {
      const repos = await getRepos();
      await repos.meals.remove(mealId);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['meals', household?.id] });
    },
  });
}

/** One change to a planned meal's dishes, from the meal sheet (docs/specs/meal-planner-depth.md 10.2). */
export type MealDishChange =
  | { kind: 'add'; mealId: string; title: string; recipeId?: string | null }
  | { kind: 'rename'; mealId: string; dishId: string; title: string }
  | { kind: 'reorder'; mealId: string; orderedIds: readonly string[] }
  | { kind: 'remove'; mealId: string; dishId: string }

/**
 * The meal sheet's dish operations, through the meals repository (P2): each
 * runs in one transaction, keeps dish ids, refuses a limit with a message fit
 * to show, retitles an existing linked event when the dish titles change and
 * never creates one. Removing the last dish removes the meal. Resolves the
 * meal, or null when it was removed.
 */
export function useEditMealDishes() {
  const queryClient = useQueryClient();
  const { household } = useHousehold();

  return useMutation({
    mutationFn: async (change: MealDishChange) => {
      const repos = await getRepos();
      switch (change.kind) {
        case 'add':
          return repos.meals.addDish(change.mealId, { title: change.title, recipe_id: change.recipeId ?? null });
        case 'rename':
          return repos.meals.renameDish(change.mealId, change.dishId, change.title);
        case 'reorder':
          return repos.meals.reorderDishes(change.mealId, change.orderedIds);
        case 'remove':
          return repos.meals.removeDish(change.mealId, change.dishId);
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['meals', household?.id] });
    },
  });
}

export interface RecipeInput {
  title: string;
  description?: string;
  ingredients: unknown[];
  instructions: unknown[];
  tags?: string[];
  source?: string;
  /** recipes.source_url (v6): an http(s) link, or null to clear it. Undefined leaves it alone. */
  source_url?: string | null;
  /** recipes.image_url ('file:<name>' for a stored picture, null to clear it). Undefined leaves it alone. */
  image_url?: string | null;
}

export function useCreateRecipe() {
  const queryClient = useQueryClient();
  const { household } = useHousehold();

  return useMutation({
    mutationFn: async ({ title, description, ingredients, instructions, tags, source, source_url, image_url }: RecipeInput) => {
      if (!household?.id) throw new Error('No household');
      const repos = await getRepos();
      await repos.recipes.create({
        household_id: household.id,
        title,
        description: description ?? null,
        // Real arrays: the repo stores them as JSON text and reads them back
        // as arrays (never a JSON string inside a JSON column).
        ingredients: ingredients as Json,
        instructions: instructions as Json,
        tags: tags ?? [],
        source: source ?? 'manual',
        source_url: source_url ?? null,
        image_url: image_url ?? null,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['recipes', household?.id] });
    },
  });
}

export function useUpdateRecipe() {
  const queryClient = useQueryClient();
  const { household } = useHousehold();

  return useMutation({
    mutationFn: async ({ id, title, description, ingredients, instructions, tags, source_url, image_url }: RecipeInput & { id: string }) => {
      const repos = await getRepos();
      const updated = await repos.recipes.update(id, {
        title,
        description: description ?? null,
        ingredients: ingredients as Json,
        instructions: instructions as Json,
        tags: tags ?? [],
        source_url,
        image_url,
      });
      if (!updated) throw new Error('Recipe not found');
    },
    onSuccess: (_data, vars) => {
      queryClient.invalidateQueries({ queryKey: ['recipes', household?.id] });
      queryClient.invalidateQueries({ queryKey: ['recipe', vars.id] });
      queryClient.invalidateQueries({ queryKey: ['meals', household?.id] });
    },
  });
}

export function useDeleteRecipe() {
  const queryClient = useQueryClient();
  const { household } = useHousehold();

  return useMutation({
    mutationFn: async (recipeId: string) => {
      const repos = await getRepos();
      const picture = (await repos.recipes.get(recipeId))?.image_url;
      const removed = await repos.recipes.remove(recipeId);
      // Once the delete is committed the picture goes to the photos trash
      // (kept 30 days, then purged); a failure here only leaves a file the
      // launch sweep moves later.
      if (removed) await trashRecipeImageValueIfUnused(await getDb(), picture);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['recipes', household?.id] });
      // Meals linked to the recipe lose their link (ON DELETE SET NULL).
      queryClient.invalidateQueries({ queryKey: ['meals', household?.id] });
    },
  });
}
