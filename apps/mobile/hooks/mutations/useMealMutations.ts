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
        data: {
          id: generateId(),
          household_id: household.id,
          date,
          meal_type: mealType,
          title,
          recipe_id: recipeId ?? null,
        },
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
          ingredients: JSON.stringify(ingredients),
          instructions: JSON.stringify(instructions),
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
