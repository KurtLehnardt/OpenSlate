import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '../ui/Text';
import { useAppTheme } from '../../theme';
import { AI_MARK } from '../../lib/recipe-ideas/check-text';

/** True for a recipe that an AI wrote. The mark stays when somebody edits the recipe. */
export const isAiRecipe = (recipe: { source?: string | null }): boolean => recipe.source === 'ai_generated';

/** "Written by AI", on the page of a recipe and in the lists. Nothing for every other recipe. */
export function AiMark({ recipe }: { recipe: { source?: string | null } }) {
  const { colors } = useAppTheme();
  if (!isAiRecipe(recipe)) return null;
  return (
    <View style={styles.row} accessible accessibilityLabel={AI_MARK}>
      <Ionicons name="sparkles-outline" size={14} color={colors.textSecondary} />
      <Text style={[styles.text, { color: colors.textSecondary }]}>{AI_MARK}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4 },
  text: { fontSize: 14, fontWeight: '600' },
});
