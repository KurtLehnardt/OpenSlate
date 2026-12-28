import React, { useCallback } from 'react';
import { getRepos } from '../../lib/db/client';
import { useHousehold } from '../../contexts/HouseholdContext';
import { householdTodayKey } from '../../lib/dates';
import { loadRecipeGroceries } from '../../lib/meal-plan/recipe-stock';
import type { WeekAdded } from '../../lib/meal-plan/week-groceries';
import { AddToListSheet } from '../lists/AddToListSheet';

interface Props {
  visible: boolean;
  onClose: () => void;
  recipeId: string;
  /** Ingredients somebody said they have ("What can I make?"): not missing. */
  chosen?: readonly string[];
  /** Ingredients somebody said they don't have: missing, whatever the pantry says. */
  saidMissing?: readonly string[];
  /** Called after the write commits: the toast text and what was written, for Undo. */
  onAdded: (summary: string, done: WeekAdded) => void;
}

/** Add only the missing ingredients of one recipe to a shopping list (issue #70). */
export function AddMissingToListSheet({ visible, onClose, recipeId, chosen, saidMissing, onAdded }: Props) {
  const { timezone } = useHousehold();
  const load = useCallback(
    async (listId: string) => loadRecipeGroceries({ repos: await getRepos(), recipeId, listId, chosen, saidMissing, date: householdTodayKey(timezone) }),
    [recipeId, chosen, saidMissing, timezone]
  );
  return (
    <AddToListSheet
      visible={visible}
      onClose={onClose}
      title="Add missing to list"
      subject="the recipe"
      // `chosen` is not in the key: the preview is read afresh each time the sheet opens.
      queryKey={['recipe-groceries', recipeId]}
      load={load}
      emptyMessage={(data) =>
        data.stock.lines.size === 0
          ? 'This recipe has no ingredients, so there is nothing to add.'
          : `Nothing to add. Everything is ${data.chosenSkipped > 0 ? 'on hand' : 'in the pantry'}, covered by staples, or already on the list.`
      }
      onAdded={onAdded}
    />
  );
}
