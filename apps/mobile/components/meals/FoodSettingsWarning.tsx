import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from '../ui/Text';
import { useAppTheme, spacing, type Palette } from '../../theme';
import { dietProblems } from '../../lib/recipe-ideas/food-check';
import { CHECK_SETTINGS } from '../../lib/recipe-ideas/words';
import type { ReviewData } from '../../lib/meal-plan/review';

/**
 * Plan my week and Swap: a stored diet that the app does not know enforces nothing, so the family must hear it before it
 * trusts the plan (docs/specs/recipe-ideas.md 5.1). Nothing is drawn while all diets are understood.
 */
export function FoodSettingsWarning({ dietaryRestrictions }: Pick<ReviewData, 'dietaryRestrictions'>) {
  const { colors } = useAppTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const problems = useMemo(() => dietProblems(dietaryRestrictions), [dietaryRestrictions]);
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
