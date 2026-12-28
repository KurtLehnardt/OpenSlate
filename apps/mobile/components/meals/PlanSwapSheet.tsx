import React, { useEffect, useMemo, useState } from 'react';
import { FlatList, Modal, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { createSuggestCache, type SuggestCache } from '@skylite/shared';
import { Text, TextInput } from '../ui/Text';
import { usePresented } from '../../hooks/usePresented';
import { useBreakpoint } from '../../hooks/useBreakpoint';
import { useAnnounce } from '../../hooks/useAnnounce';
import { hasFoodRules } from '../../lib/recipe-ideas/food-check';
import { FoodSettingsWarning } from './FoodSettingsWarning';
import { useIdeasInPieces } from '../../hooks/useIdeasInPieces';
import { useAppTheme, spacing, MIN_TAP_TARGET, type Palette } from '../../theme';
import { constraintsOf, notKnownNote, slotName, type ReviewData, type ReviewState, type SlotKey } from '../../lib/meal-plan/review';
import { chooserInput, choicesOf, noIdeasText, otherIdeasInput, swapIdeas, swapTarget, weekdayName } from '../../lib/meal-plan/swap';
import { ALLERGY_DISCLAIMER } from '../../lib/meal-plan/settings';

const LOOKING = 'Looking for recipes...';
const NONE_FITS = 'No other recipe fits.';

interface Props {
  slot: SlotKey;
  /** The household's time when Swap was pressed, in minutes since midnight. */
  minuteOfDay: number;
  state: ReviewState;
  data: ReviewData;
  onChoose: (slot: SlotKey, recipeId: string) => void;
  onClose: () => void;
}

/**
 * "Swap" in Plan my week (docs/specs/recipe-ideas.md 5.1): the three best other recipes for
 * that day with their reasons, and "Choose a recipe". A tap on a dish puts it in the plan;
 * nothing is saved before Apply. It is drawn inside the Plan my week Modal, so it opens above it.
 */
export function PlanSwapSheet({ slot, minuteOfDay, state, data, onChoose, onClose }: Props) {
  const modalVisible = usePresented(true);
  const { accent, colors } = useAppTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { breakpoint } = useBreakpoint();
  // Buttons are at least 48 pt on the wall and 44 pt on the iPhone (section 5).
  const tall = breakpoint === 'compact' ? null : styles.tall;
  const wideButton = breakpoint === 'compact' ? null : styles.wideButton;
  const [choosing, setChoosing] = useState(false);
  const [search, setSearch] = useState('');

  const cache: SuggestCache = useMemo(() => data.ideaCache?.list ?? createSuggestCache(), [data.ideaCache]);
  const ideasInput = useMemo(() => otherIdeasInput(state, slot, data, minuteOfDay), [state, slot, data, minuteOfDay]);
  const listInput = useMemo(() => (choosing ? chooserInput(state, slot, data) : null), [choosing, state, slot, data]);
  const ideas = useIdeasInPieces(choosing ? null : ideasInput, cache);
  const list = useIdeasInPieces(listInput, cache);

  const entry = swapTarget(state, slot);
  const where = entry ? slotName(entry.date, entry.slot, data.categoryNames) : '';
  const choices = useMemo(() => (list ? choicesOf(list) : null), [list]);
  const none = ideas && ideas.ideas.length === 0 ? noIdeasText(ideas, where) : null;
  const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}.`;
  const status = choosing
    ? choices
      ? choices.recipes.length === 0
        ? NONE_FITS
        : count(choices.recipes.length, 'recipe', 'recipes')
      : LOOKING
    : (none ?? (ideas ? count(ideas.ideas.length, 'other idea', 'other ideas') : LOOKING));
  useAnnounce(entry ? status : null);
  // The slot stopped being a proposal (a meal arrived, or it was left empty): there is nothing to choose for.
  useEffect(() => {
    if (!entry) onClose();
  }, [entry, onClose]);
  if (!entry || !ideasInput) return null;

  const day = weekdayName(entry.date);
  const current = data.recipes.find((r) => r.id === entry.recipeId)?.title;
  const pick = (recipeId: string) => {
    onChoose(slot, recipeId);
    onClose();
  };

  const wanted = search.trim().toLowerCase();
  const found = choices?.recipes.filter((r) => r.title.toLowerCase().includes(wanted)) ?? [];

  const wait = (
    <Text style={styles.text} accessibilityLiveRegion="polite">
      {LOOKING}
    </Text>
  );
  const footnote = hasFoodRules(constraintsOf(state, data)) ? <Text style={styles.note}>{ALLERGY_DISCLAIMER}</Text> : null;

  return (
    <Modal visible={modalVisible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
        <View style={styles.header}>
          <Text style={styles.heading} accessibilityRole="header">
            {choosing ? 'Choose a recipe' : `Other ideas for ${day}`}
          </Text>
          <TouchableOpacity
            style={[styles.headerButton, tall, wideButton]}
            onPress={choosing ? () => setChoosing(false) : onClose}
            accessibilityRole="button"
            accessibilityLabel={choosing ? 'Back to the ideas' : 'Close the ideas'}
          >
            <Text style={[styles.headerButtonText, { color: accent }]}>{choosing ? 'Back' : 'Close'}</Text>
          </TouchableOpacity>
        </View>

        {choosing ? (
          <FlatList
            data={found}
            keyExtractor={(r) => r.recipeId}
            keyboardShouldPersistTaps="handled"
            automaticallyAdjustKeyboardInsets
            contentContainerStyle={styles.content}
            ListHeaderComponent={
              <View style={styles.listHeader}>
                <FoodSettingsWarning dietaryRestrictions={data.dietaryRestrictions} />
                <TextInput
                  style={[styles.search, tall]}
                  value={search}
                  onChangeText={setSearch}
                  placeholder="Search recipes"
                  placeholderTextColor={colors.placeholder}
                  accessibilityLabel="Search recipes"
                  autoCorrect={false}
                />
              </View>
            }
            renderItem={({ item }) => {
              const notKnown = notKnownNote(state, data, item.recipeId);
              return (
                <TouchableOpacity
                  style={[styles.choice, tall]}
                  onPress={() => pick(item.recipeId)}
                  accessibilityRole="button"
                  accessibilityLabel={notKnown ? `Choose ${item.title}. ${notKnown}` : `Choose ${item.title}`}
                >
                  <Text style={styles.choiceText}>{item.title}</Text>
                  {notKnown ? <Text style={styles.note}>{notKnown}</Text> : null}
                </TouchableOpacity>
              );
            }}
            ListEmptyComponent={choices ? <Text style={styles.text}>{wanted ? 'No recipe has that name.' : NONE_FITS}</Text> : wait}
            ListFooterComponent={
              choices ? (
                <View style={styles.footer}>
                  <Text style={styles.note}>Dishes that are in this week already are not listed.</Text>
                  {choices.leftOut > 0 ? (
                    <Text style={styles.note}>
                      {choices.leftOut === 1
                        ? '1 recipe is not listed because of your food settings.'
                        : `${choices.leftOut} recipes are not listed because of your food settings.`}
                    </Text>
                  ) : null}
                  {footnote}
                </View>
              ) : null
            }
          />
        ) : (
          <ScrollView contentContainerStyle={styles.content}>
            <FoodSettingsWarning dietaryRestrictions={data.dietaryRestrictions} />
            <Text style={styles.note}>
              {where}
              {current ? `, now ${current}` : ''}
            </Text>
            {!ideas ? (
              wait
            ) : none ? (
              <Text style={styles.text} accessibilityLiveRegion="polite">
                {none}
              </Text>
            ) : (
              swapIdeas(ideas, ideasInput, state, data).map((idea) => (
                <TouchableOpacity
                  key={idea.recipeId}
                  style={[styles.idea, tall]}
                  onPress={() => pick(idea.recipeId)}
                  accessibilityRole="button"
                  accessibilityLabel={`Use ${idea.label}`}
                  accessibilityHint={`Puts it in the plan for ${day}`}
                >
                  <View style={styles.words}>
                    <Text style={styles.title}>{idea.title}</Text>
                    {idea.notKnown ? <Text style={styles.text}>{idea.notKnown}</Text> : null}
                    {idea.reason ? <Text style={styles.text}>{idea.reason}</Text> : null}
                    {idea.toBuy ? <Text style={styles.note}>{idea.toBuy}</Text> : null}
                  </View>
                  <Text style={[styles.use, { color: accent }]}>Use</Text>
                </TouchableOpacity>
              ))
            )}
            <TouchableOpacity
              style={[styles.button, tall]}
              onPress={() => {
                setSearch('');
                setChoosing(true);
              }}
              accessibilityRole="button"
              accessibilityLabel="Choose a recipe"
            >
              <Text style={[styles.buttonText, { color: accent }]}>Choose a recipe</Text>
            </TouchableOpacity>
            {footnote}
          </ScrollView>
        )}
      </SafeAreaView>
    </Modal>
  );
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: spacing.md,
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.sm,
      backgroundColor: colors.surface,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    heading: { flex: 1, fontSize: 18, fontWeight: '700', color: colors.textPrimary },
    headerButton: { minHeight: MIN_TAP_TARGET, minWidth: MIN_TAP_TARGET, alignItems: 'flex-end', justifyContent: 'center' },
    headerButtonText: { fontSize: 16, fontWeight: '600' },
    content: { padding: spacing.lg, gap: spacing.sm },
    idea: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      minHeight: MIN_TAP_TARGET,
      padding: spacing.md,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
    },
    words: { flex: 1, gap: 2 },
    title: { fontSize: 17, fontWeight: '700', color: colors.textPrimary },
    text: { fontSize: 15, color: colors.textPrimary },
    note: { fontSize: 13, color: colors.textSecondary },
    use: { fontSize: 15, fontWeight: '600' },
    button: {
      alignSelf: 'flex-start',
      minHeight: MIN_TAP_TARGET,
      paddingHorizontal: spacing.md,
      justifyContent: 'center',
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
    },
    buttonText: { fontSize: 15, fontWeight: '600' },
    tall: { minHeight: 48 },
    wideButton: { minWidth: 48 },
    listHeader: { gap: spacing.sm },
    search: {
      minHeight: MIN_TAP_TARGET,
      paddingHorizontal: spacing.md,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
      color: colors.textPrimary,
      fontSize: 16,
    },
    choice: { minHeight: MIN_TAP_TARGET, justifyContent: 'center', borderBottomWidth: 1, borderBottomColor: colors.border },
    choiceText: { fontSize: 16, color: colors.textPrimary },
    footer: { gap: spacing.sm, paddingTop: spacing.sm },
  });
