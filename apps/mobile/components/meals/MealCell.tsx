import React, { useMemo } from 'react';
import { TouchableOpacity, Text, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { useAppTheme, withAlpha, type Palette } from '../../theme';
import { useBreakpoint } from '../../hooks/useBreakpoint';
import type { MealWithRecipe } from '../../hooks/queries/useMealsQuery';
import type { MealType } from '@skylite/shared';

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
  const { colors } = useAppTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);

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

const makeStyles = (colors: Palette) => StyleSheet.create({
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
    backgroundColor: colors.surfaceSecondary,
    borderWidth: 1,
    borderColor: colors.border,
    borderStyle: 'dashed',
  },
  filledCell: {
    backgroundColor: colors.successLight,
    borderWidth: 1,
    borderColor: withAlpha(colors.success, 0.4),
  },
  addText: {
    fontSize: 14,
    color: colors.textTertiary,
  },
  mealTitle: {
    fontSize: 13,
    fontWeight: '500',
    color: colors.successText,
    textAlign: 'center',
  },
});
