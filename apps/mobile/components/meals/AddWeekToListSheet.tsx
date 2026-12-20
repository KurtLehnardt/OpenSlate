import React, { useCallback } from 'react';
import { getRepos } from '../../lib/db/client';
import { useHousehold } from '../../contexts/HouseholdContext';
import { getMealPreferences, planningHouseholdSize } from '../../lib/meal-prefs';
import { loadWeekGroceries, type WeekAdded } from '../../lib/meal-plan/week-groceries';
import { AddToListSheet } from '../lists/AddToListSheet';

interface Props {
  visible: boolean;
  onClose: () => void;
  /** First and last day of the week the Meals tab shows, `YYYY-MM-DD`. */
  startDate: string;
  endDate: string;
  /** Called after the write commits: the toast text and what was written, for Undo. */
  onAdded: (summary: string, done: WeekAdded) => void;
}

/** Add the week's ingredients to a shopping list (issue #172). The sheet itself is shared with the recipe screen. */
export function AddWeekToListSheet({ visible, onClose, startDate, endDate, onAdded }: Props) {
  const { household, members } = useHousehold();
  // The saved family size (Settings > Meal planning), else the number of members.
  const householdSize = planningHouseholdSize(getMealPreferences(household?.settings), members.length);
  const load = useCallback(
    async (listId: string) => loadWeekGroceries({ repos: await getRepos(), startDate, endDate, listId, householdSize }),
    [startDate, endDate, householdSize]
  );
  return (
    <AddToListSheet
      visible={visible}
      onClose={onClose}
      title="Add week to shopping list"
      subject="the week"
      queryKey={['week-groceries', startDate, endDate, householdSize]}
      load={load}
      emptyMessage={(data) =>
        data.mealCount === 0
          ? 'No meals with a recipe are planned this week, so there is nothing to add.'
          : 'Nothing to add. Everything is in the pantry, covered by staples, or already on the list.'
      }
      footnote={(data) =>
        data.unparseable.length + data.headings.length > 0
          ? `${data.unparseable.length + data.headings.length} recipe lines were not read as ingredients and are not added.`
          : null
      }
      onAdded={onAdded}
    />
  );
}
