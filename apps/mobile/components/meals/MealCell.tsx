import React, { useMemo } from 'react';
import { TouchableOpacity, Text, View, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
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
  /** Why this meal breaks the household's dietary restrictions (lib/meal-plan/diet-check.ts), if it does. Shows a badge. */
  dietProblem?: string;
  /** The household's name for the category (lib/meal-plan/categories.ts), for the label. */
  categoryName: string;
  /** The category's theme colour, drawn as an edge stripe (graphics only; the name is always spoken). */
  stripeColor: string;
}

function MealCellComponent({ meal, date, mealType, onAddMeal, dietProblem, categoryName, stripeColor }: MealCellProps) {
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
        accessibilityLabel={`Add ${categoryName} for ${date}`}
      >
        <Text style={[styles.addText, roomy && styles.textRoomy]}>+ Add</Text>
      </TouchableOpacity>
    );
  }

  return (
    <TouchableOpacity
      style={[styles.cell, roomy && styles.cellRoomy, styles.filledCell, styles.stripe, { borderLeftColor: stripeColor }]}
      onPress={handlePress}
      accessibilityRole="button"
      accessibilityLabel={dietProblem ? `${categoryName}: ${meal.title}. Warning: ${dietProblem}` : `${categoryName}: ${meal.title}`}
    >
      <Text style={[styles.mealTitle, roomy && styles.textRoomy]} numberOfLines={2}>
        {meal.title}
      </Text>
      {dietProblem ? (
        <View style={styles.badge} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
          <Ionicons name="warning" size={12} color={colors.textPrimary} />
          <Text style={styles.badgeText} numberOfLines={1}>
            Check diet
          </Text>
        </View>
      ) : null}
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
  stripe: { borderLeftWidth: 4 },
  addText: {
    fontSize: 14,
    color: colors.textTertiary,
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 8,
    backgroundColor: colors.warningLight,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  mealTitle: {
    fontSize: 13,
    fontWeight: '500',
    color: colors.successText,
    textAlign: 'center',
  },
});
