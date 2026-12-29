import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, StyleSheet, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import { namedRules } from '@skylite/shared';
import { AiConsentSheet } from '../ai/AiConsentSheet';
import { Text, TextInput, useTextSize } from '../ui/Text';
import { useHousehold } from '../../contexts/HouseholdContext';
import { useAnnounce } from '../../hooks/useAnnounce';
import { useNewRecipe } from '../../hooks/useNewRecipe';
import type { RequestPreview } from '../../lib/ai/consent';
import { recipePreview, recipeRequest, rulesForProvider } from '../../lib/ai/recipe-ai';
import type { ProviderId } from '../../lib/ai/types';
import { chosenFoods, rulesForCheck } from '../../lib/recipe-ideas/food-check';
import { MAX_WISH, NEW_RECIPE, NO_REQUEST, NOTHING_LEFT, RULES_UNREADABLE, SEE_REQUEST, usesLines, WISH_EXAMPLE, WISH_LABEL, writerWords } from '../../lib/recipe-ideas/new-recipe-words';
import { spacing, useAppTheme, type Palette } from '../../theme';
import { CHIP_HEIGHT } from './IngredientChips';
import type { NewRecipeProps } from './sources';

/**
 * "New recipe from these" on "What can I make?" (docs/specs/recipe-ideas.md 5.5): what will be used, one wish, and the
 * button. The recipe opens in the review form. One that the check threw away is never shown here, only why.
 * It says who writes. For a provider it also shows the whole request, and asks for the consent when there is none.
 */
export function NewRecipe({ chosen, missing, by }: NewRecipeProps) {
  const router = useRouter();
  const { household } = useHousehold();
  const { accent, colors, isDark } = useAppTheme();
  const { roomy } = useTextSize();
  const styles = useMemo(() => roomy(makeStyles(colors), ['button', 'panel', 'row', 'field']), [colors, roomy]);
  const { state, write, cancel, answerConsent, hideConsent } = useNewRecipe();
  const words = writerWords(by);
  const [open, setOpen] = useState(false);
  const [wish, setWish] = useState('');
  const [previewOpen, setPreviewOpen] = useState(false);
  // Null when the food settings cannot be read. The rules are named as the writer gets them.
  const kitchen = useMemo(() => {
    try {
      const rules = rulesForCheck(household?.settings);
      const foods = chosenFoods(chosen, rules);
      return { rules, foods, lines: usesLines(foods, missing, by === 'apple' ? namedRules(rules) : rulesForProvider(rules)) };
    } catch {
      return null;
    }
  }, [household?.settings, chosen, missing, by]);
  const nothingLeft = kitchen !== null && kitchen.foods.use.length === 0;
  const canWrite = kitchen !== null && !nothingLeft;
  // Made by the code that makes the request, from what the panel shows.
  const preview = useMemo(
    () => (previewOpen && kitchen && by !== 'apple' ? recipePreview(recipeRequest({ chosen, missing, rules: kitchen.rules, wish })) : null),
    [previewOpen, kitchen, by, chosen, missing, wish],
  );
  // The sheet keeps its text while it slides away.
  const [consent, setConsent] = useState<{ provider: ProviderId; previews: RequestPreview[] } | null>(null);
  useEffect(() => {
    if (state.at === 'consent') setConsent({ provider: state.provider, previews: [state.preview] });
  }, [state]);
  useAnnounce(state.at === 'writing' ? words.writing : null);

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

  const start = () => void write({ chosen, missing, wish, by });
  const waiting = state.at === 'asking' || state.at === 'consent';
  return (
    <View style={styles.panel}>
      <Text style={styles.heading} accessibilityRole="header">
        New recipe
      </Text>
      {kitchen === null ? <Text style={styles.message}>{RULES_UNREADABLE}</Text> : null}
      {kitchen?.lines.map((line) => (
        <Text key={line} style={styles.message}>
          {line}
        </Text>
      ))}
      {nothingLeft ? <Text style={styles.message}>{NOTHING_LEFT}</Text> : null}
      {state.at === 'writing' ? (
        <>
          <View style={styles.row}>
            <ActivityIndicator color={accent} />
            <Text style={styles.message} accessibilityLiveRegion="polite">
              {words.writing}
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
          <Text style={styles.label}>{words.writtenBy}</Text>
          {words.preview !== null && canWrite ? (
            <TouchableOpacity
              style={styles.link}
              onPress={() => setPreviewOpen(!previewOpen)}
              accessibilityRole="button"
              accessibilityLabel={SEE_REQUEST}
              accessibilityState={{ expanded: previewOpen }}
            >
              <Text style={[styles.buttonText, { color: accent }]}>{SEE_REQUEST}</Text>
            </TouchableOpacity>
          ) : null}
          {words.preview !== null && canWrite && previewOpen ? (
            <View style={styles.preview}>
              <Text style={styles.label}>{preview ? words.preview : NO_REQUEST}</Text>
              {preview ? (
                <Text selectable style={styles.previewText}>
                  {preview.text}
                </Text>
              ) : null}
            </View>
          ) : null}
          {state.at === 'over' ? (
            <Text style={styles.message} accessibilityLiveRegion="polite">
              {state.text}
            </Text>
          ) : null}
          <View style={styles.row}>
            {button(state.at === 'over' ? 'Try again' : 'Write a recipe', start, true, !canWrite || waiting)}
            {state.at === 'over' ? button('Show my own recipes', () => router.push('/recipe')) : null}
          </View>
        </>
      )}
      {consent ? (
        <AiConsentSheet
          visible={state.at === 'consent'}
          provider={consent.provider}
          previews={consent.previews}
          agreeLabel="Agree and send"
          onAgree={() => answerConsent(true)}
          onRefuse={() => answerConsent(false)}
          onClose={hideConsent}
        />
      ) : null}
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
    link: { minHeight: CHIP_HEIGHT, justifyContent: 'center', alignSelf: 'flex-start' },
    preview: { gap: spacing.sm, padding: spacing.md, borderRadius: 10, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
    previewText: { fontSize: 13, color: colors.textSecondary },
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
