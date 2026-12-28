import React, { useMemo, useState } from 'react';
import { ActivityIndicator, StyleSheet, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import { namedRules } from '@skylite/shared';
import { Text, TextInput, useTextSize } from '../ui/Text';
import { useHousehold } from '../../contexts/HouseholdContext';
import { useAnnounce } from '../../hooks/useAnnounce';
import { useNewRecipe } from '../../hooks/useNewRecipe';
import { rulesForCheck } from '../../lib/recipe-ideas/food-check';
import { MAX_WISH, NEW_RECIPE, RULES_UNREADABLE, usesLines, WISH_EXAMPLE, WISH_LABEL, WRITING_TEXT, WRITTEN_BY } from '../../lib/recipe-ideas/new-recipe-words';
import { spacing, useAppTheme, type Palette } from '../../theme';
import { CHIP_HEIGHT } from './IngredientChips';
import type { NewRecipeProps } from './sources';

/**
 * "New recipe from these" on "What can I make?" (docs/specs/recipe-ideas.md 5.5): what will be used, one wish, and the
 * button. The recipe opens in the review form. One that the check threw away is never shown here, only why.
 */
export function NewRecipe({ chosen, missing }: NewRecipeProps) {
  const router = useRouter();
  const { household } = useHousehold();
  const { accent, colors, isDark } = useAppTheme();
  const { roomy } = useTextSize();
  const styles = useMemo(() => roomy(makeStyles(colors), ['button', 'panel', 'row', 'field']), [colors, roomy]);
  const { state, write, cancel } = useNewRecipe();
  const [open, setOpen] = useState(false);
  const [wish, setWish] = useState('');
  const lines = useMemo(() => {
    try {
      return usesLines(chosen, missing, namedRules(rulesForCheck(household?.settings)));
    } catch {
      return null;
    }
  }, [chosen, missing, household?.settings]);
  useAnnounce(state.at === 'writing' ? WRITING_TEXT : null);

  const button = (label: string, onPress: () => void, filled = false, disabled = false) => (
    <TouchableOpacity
      style={[styles.button, filled && { backgroundColor: accent, borderColor: accent }, disabled && styles.disabled]}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
    >
      <Text style={[styles.buttonText, filled && { color: colors.textOnAccent }]}>{label}</Text>
    </TouchableOpacity>
  );
  if (!open) return button(NEW_RECIPE, () => setOpen(true));

  const start = () => void write({ chosen, missing, wish });
  return (
    <View style={styles.panel}>
      <Text style={styles.heading} accessibilityRole="header">
        New recipe
      </Text>
      {lines === null ? <Text style={styles.message}>{RULES_UNREADABLE}</Text> : null}
      {lines?.map((line) => (
        <Text key={line} style={styles.message}>
          {line}
        </Text>
      ))}
      {state.at === 'writing' ? (
        <>
          <View style={styles.row}>
            <ActivityIndicator color={accent} />
            <Text style={styles.message} accessibilityLiveRegion="polite">
              {WRITING_TEXT}
            </Text>
          </View>
          <View style={styles.row}>{button('Cancel', cancel)}</View>
        </>
      ) : (
        <>
          <Text style={styles.label}>{WISH_LABEL}</Text>
          <TextInput
            style={styles.field}
            value={wish}
            onChangeText={setWish}
            maxLength={MAX_WISH}
            placeholder={WISH_EXAMPLE}
            placeholderTextColor={colors.placeholder}
            keyboardAppearance={isDark ? 'dark' : 'light'}
            returnKeyType="done"
            accessibilityLabel={WISH_LABEL}
            accessibilityHint={WISH_EXAMPLE}
          />
          <Text style={styles.label}>{WRITTEN_BY}</Text>
          {state.at === 'over' ? (
            <Text style={styles.message} accessibilityLiveRegion="polite">
              {state.text}
            </Text>
          ) : null}
          <View style={styles.row}>
            {button(state.at === 'over' ? 'Try again' : 'Write a recipe', start, true, lines === null || state.at === 'asking')}
            {state.at === 'over' ? button('Show my own recipes', () => router.push('/recipe')) : null}
          </View>
        </>
      )}
    </View>
  );
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    panel: { gap: spacing.sm },
    row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
    button: {
      alignSelf: 'flex-start',
      minHeight: CHIP_HEIGHT,
      minWidth: CHIP_HEIGHT,
      paddingHorizontal: spacing.lg,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
      justifyContent: 'center',
      alignItems: 'center',
    },
    buttonText: { fontSize: 16, fontWeight: '600', color: colors.textPrimary },
    disabled: { opacity: 0.5 },
    heading: { fontSize: 17, fontWeight: '700', color: colors.textPrimary },
    label: { fontSize: 14, color: colors.textSecondary },
    message: { flexShrink: 1, fontSize: 16, color: colors.textSecondary },
    field: {
      minHeight: CHIP_HEIGHT,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.borderInput,
      backgroundColor: colors.surface,
      color: colors.textPrimary,
      paddingHorizontal: 14,
      fontSize: 16,
    },
  });
