import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from '../ui/Text';
import { useAppTheme, spacing, type Palette } from '../../theme';
import { dietProblems } from '../../lib/recipe-ideas/food-check';
import { CHECK_SETTINGS } from '../../lib/recipe-ideas/words';
import type { FoodConstraints } from '@skylite/shared';

/**
 * Plan my week and Swap: a diet or a food to leave out that the app does not know enforces nothing or nearly nothing, so
 * the family must hear it before it trusts the plan (docs/specs/recipe-ideas.md 5.1). Nothing is drawn while all are understood.
 */
export function FoodSettingsWarning({ rules }: { rules: Pick<FoodConstraints, 'dietaryRestrictions' | 'excludeIngredients'> }) {
  const { colors } = useAppTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { dietaryRestrictions, excludeIngredients } = rules;
  // The lists are made again at every drawing, so their text decides.
  const key = JSON.stringify([dietaryRestrictions, excludeIngredients]);
  const problems = useMemo(() => dietProblems(dietaryRestrictions, excludeIngredients), [key]);
  if (problems.length === 0) return null;
  return (
    <View style={styles.box} accessible accessibilityRole="alert" accessibilityLabel={[CHECK_SETTINGS, ...problems].join(' ')}>
      <Text style={styles.title}>{CHECK_SETTINGS}</Text>
      {problems.map((text) => (
        <Text key={text} style={styles.text}>
          {text}
        </Text>
      ))}
    </View>
  );
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    box: { gap: 4, padding: spacing.md, borderRadius: 12, borderWidth: 2, borderColor: colors.warning, backgroundColor: colors.surface },
    title: { fontSize: 15, fontWeight: '700', color: colors.textPrimary },
    text: { fontSize: 15, color: colors.textPrimary },
  });
