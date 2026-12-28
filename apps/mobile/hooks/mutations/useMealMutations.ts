import { useMutation, useQueryClient } from '@tanstack/react-query';
import { getDb, getRepos } from '../../lib/db/client';
import { toggleFavorite } from '../../lib/recipe-ideas/favorite';
import { useHousehold } from '../../contexts/HouseholdContext';
import { trashRecipeImageValueIfUnused } from '../../lib/recipe-image-files';
import type { Json, MealType, Recipe } from '@skylite/shared';
import { runDishChange, type MealDishChange } from '../../lib/meal-dish-change';
import { runSeriesAction, type MealSeriesAction } from '../../lib/meal-series-action';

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

export type { MealDishChange } from '../../lib/meal-dish-change';

/**
 * The meal sheet's dish operations, through the meals repository (P2): each
 * runs in one transaction, keeps dish ids, refuses a limit with a message fit
 * to show, retitles an existing linked event when the dish titles change and
 * never creates one. Removing the last dish removes the meal, and is refused
 * unless the family confirmed it (lib/meal-dish-change.ts). Resolves the
 * meal, or null when it was removed.
 *
 * onSettled returns the refetch, so isPending lasts until the sheet shows the
 * new dishes: a second tap never acts on the list from before the change.
 */
export function useEditMealDishes() {
  const queryClient = useQueryClient();
  const { household } = useHousehold();

  return useMutation({
    mutationFn: async (change: MealDishChange) => runDishChange((await getRepos()).meals, change),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['meals', household?.id] }),
  });
}

/**
 * Who a planned meal is for, from the meal sheet's "For" chips (meal planner
 * depth P5, issue #309): meals.setMembers, which stores the ids (empty means
 * the whole family) and, in the same transaction, sets the linked event's
 * members to the ones that name a member row of the household (spec 8). The
 * repository emits 'meals' and 'event_members', so the calendar refreshes too.
 *
 * onSettled returns the refetch, as for the dish operations, so the chips wait
 * until they show the saved members.
 */
export function useSetMealMembers() {
  const queryClient = useQueryClient();
  const { household } = useHousehold();

  return useMutation({
    mutationFn: async ({ mealId, memberIds }: { mealId: string; memberIds: readonly string[] }) => {
      const meal = await (await getRepos()).meals.setMembers(mealId, memberIds);
      if (!meal) throw new Error('This meal is no longer planned.');
      return meal;
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['meals', household?.id] }),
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

/** The heart of a recipe (lib/recipe-ideas/favorite.ts). */
export function useToggleFavorite() {
  const queryClient = useQueryClient();
  const { household } = useHousehold();

  return useMutation({
    mutationFn: async (id: string) => {
      const updated = await toggleFavorite(await getRepos(), id);
      if (!updated) throw new Error('Recipe not found');
      return updated;
    },
    onSuccess: (updated) => {
      // Written into the cache at once: the edit form fills itself from it once, so a stale copy would save the old tags.
      queryClient.setQueryData(['recipe', updated.id], updated);
      // Into the list too. No invalidation here: the write itself has the list read again (useLocalInvalidation).
      queryClient.setQueryData<Recipe[]>(['recipes', household?.id], (list) =>
        list?.map((r) => (r.id === updated.id ? updated : r))
      );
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

export type { MealSeriesAction } from '../../lib/meal-series-action';

/**
 * The meal sheet's repeating-meal operations (meal planner depth P6, issue
 * #310), through the meal_series repository (P2): make a meal repeat, change a
 * repeat in place, "This and future days", "This day only", skip a day and
 * stop repeating (lib/meal-series-action.ts). Each action runs in one
 * transaction (repos.tx), including make-repeat with the end it sets, and
 * refuses with a message fit to show. "This day only" can create a meal and
 * its linked event, so the events refresh too.
 *
 * onSettled returns the refetch, as for the dish operations, so the sheet
 * waits until it shows the saved repeat.
 */
export function useMealSeriesAction() {
  const queryClient = useQueryClient();
  const { household } = useHousehold();

  return useMutation({
    // One transaction for the whole action: makeRepeat and the end it sets commit together, or not at all.
    mutationFn: async (action: MealSeriesAction) => (await getRepos()).tx((r) => runSeriesAction(r.mealSeries, action)),
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ['meals', household?.id] }),
        queryClient.invalidateQueries({ queryKey: ['events', household?.id] }),
      ]),
  });
}
