import { useMutation, useQueryClient } from '@tanstack/react-query';
import { queueMutation } from '../../lib/offline-queue';
import { useHousehold } from '../../contexts/HouseholdContext';
import { generateId } from '../../lib/utils';
import type { MealType } from '@skylite/shared';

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
      await queueMutation({
        table: 'meals',
        operation: 'upsert',
        // No client-side `id`: the conflict target is the
        // (household_id, date, meal_type) unique constraint, so sending an id
        // would rewrite the primary key every time a slot is re-planned.
        data: {
          household_id: household.id,
          date,
          meal_type: mealType,
          title,
          recipe_id: recipeId ?? null,
        },
        onConflict: 'household_id,date,meal_type',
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
      await queueMutation({
        table: 'meals',
        operation: 'delete',
        data: {},
        match: { id: mealId },
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['meals', household?.id] });
    },
  });
}

export function useCreateRecipe() {
  const queryClient = useQueryClient();
  const { household } = useHousehold();

  return useMutation({
    mutationFn: async ({
      title,
      description,
      ingredients,
      instructions,
      tags,
      source,
    }: {
      title: string;
      description?: string;
      ingredients: unknown[];
      instructions: unknown[];
      tags?: string[];
      source?: string;
    }) => {
      if (!household?.id) throw new Error('No household');
      await queueMutation({
        table: 'recipes',
        operation: 'insert',
        data: {
          id: generateId(),
          household_id: household.id,
          title,
          description: description ?? null,
          // `ingredients`/`instructions` are jsonb columns. JSON.stringify-ing
          // them stored a JSON *string* rather than an array, so every reader
          // (recipe detail, meal cell) rendered nothing.
          ingredients,
          instructions,
          tags: tags ?? [],
          source: source ?? 'manual',
        },
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['recipes', household?.id] });
    },
  });
}

export function useDeleteRecipe() {
  const queryClient = useQueryClient();
  const { household } = useHousehold();

  return useMutation({
    mutationFn: async (recipeId: string) => {
      await queueMutation({
        table: 'recipes',
        operation: 'delete',
        data: {},
        match: { id: recipeId },
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['recipes', household?.id] });
    },
  });
}
