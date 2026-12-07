import React from 'react';
import { TouchableOpacity, Text, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { useBreakpoint } from '../../hooks/useBreakpoint';
import type { MealWithRecipe } from '../../hooks/queries/useMealsQuery';
import type { MealType } from '@openslate/shared';

interface MealCellProps {
  meal?: MealWithRecipe;
  date: string;
  mealType: MealType;
  onAddMeal: (date: string, mealType: MealType) => void;
}

function MealCellComponent({ meal, date, mealType, onAddMeal }: MealCellProps) {
  const router = useRouter();
  const { breakpoint } = useBreakpoint();
  const roomy = breakpoint !== 'compact';

  const handlePress = () => {
    if (meal?.recipe_id) {
      router.push(`/recipe/${meal.recipe_id}`);
    } else if (!meal) {
      onAddMeal(date, mealType);
    }
  };

  if (!meal) {
    return (
      <TouchableOpacity
        style={[styles.cell, roomy && styles.cellRoomy, styles.emptyCell]}
        onPress={handlePress}
        accessibilityRole="button"
        accessibilityLabel={`Add ${mealType} for ${date}`}
      >
        <Text style={[styles.addText, roomy && styles.textRoomy]}>+ Add</Text>
      </TouchableOpacity>
    );
  }

  return (
    <TouchableOpacity
      style={[styles.cell, roomy && styles.cellRoomy, styles.filledCell]}
      onPress={handlePress}
      accessibilityRole="button"
      accessibilityLabel={`${mealType}: ${meal.title}`}
    >
      <Text style={[styles.mealTitle, roomy && styles.textRoomy]} numberOfLines={2}>
        {meal.title}
      </Text>
    </TouchableOpacity>
  );
}

/** Memoised — the meal grid renders 28 cells and the parent re-renders on every
 *  week change, picker toggle and keystroke in the custom-meal field. */
export const MealCell = React.memo(MealCellComponent);

const styles = StyleSheet.create({
  cell: {
    flex: 1,
    minHeight: 56,
    borderRadius: 8,
    padding: 8,
    marginHorizontal: 4,
    justifyContent: 'center',
    alignItems: 'center',
  },
  cellRoomy: {
    minHeight: 72,
  },
  textRoomy: {
    fontSize: 15,
  },
  emptyCell: {
    backgroundColor: '#F0F0F0',
    borderWidth: 1,
    borderColor: '#E0E0E0',
    borderStyle: 'dashed',
  },
  filledCell: {
    backgroundColor: '#E8F5E9',
    borderWidth: 1,
    borderColor: '#A5D6A7',
  },
  addText: {
    fontSize: 14,
    color: '#999',
  },
  mealTitle: {
    fontSize: 13,
    fontWeight: '500',
    color: '#2E7D32',
    textAlign: 'center',
  },
});
