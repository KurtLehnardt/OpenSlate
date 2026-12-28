import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, ScrollView, TouchableOpacity, StyleSheet, Alert, ActivityIndicator, AccessibilityInfo } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Stack, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '../../components/ui/Text';
import { useContentStyle } from '../../components/layout/ScreenContainer';
import { useAppTheme, spacing, MIN_TAP_TARGET, type Palette } from '../../theme';
import { useHousehold } from '../../contexts/HouseholdContext';
import { useRecipesQuery } from '../../hooks/queries/useRecipesQuery';
import { useCreateRecipe } from '../../hooks/mutations/useMealMutations';
import { getRepos } from '../../lib/db/client';
import { DEFAULT_RECIPE_TAGS, mergeOptions } from '../../lib/chips';
import { logError } from '../../lib/logger';
import { ALLERGY_DISCLAIMER } from '../../lib/meal-plan/settings';
import { hasFoodRules } from '../../lib/recipe-ideas/food-check';
import { addStarterRecipes, starterInput } from '../../lib/starter-recipes/add';
import { STARTER_RECIPES } from '../../lib/starter-recipes/data';
import {
  addLabel,
  countText,
  isSelected,
  readFood,
  selectedRecipes,
  starterItems,
  toggle,
  type Choices,
  type StarterItem,
} from '../../lib/starter-recipes/selection';

/** What VoiceOver says for a row: the title, then why it cannot or should not be added, then what it is. */
function rowLabel({ recipe, added, warning }: StarterItem): string {
  return [recipe.title, added ? 'Already added' : warning, recipe.description, recipe.tags.join(', ')]
    .filter((part): part is string => !!part)
    .map((part) => part.replace(/\.$/, ''))
    .join('. ');
}

/**
 * Starter recipes (issue #531), opened from All recipes: tick some of a set of basic recipes and add them. They are
 * saved the way the recipe form saves, and from then on they are ordinary recipes. Nothing is added without a tap.
 */
export default function StarterRecipesScreen() {
  const router = useRouter();
  const { accent, colors } = useAppTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const contentStyle = useContentStyle('list');
  const { household, loading } = useHousehold();
  const { data: recipes, isError } = useRecipesQuery();
  const { mutateAsync: createRecipe } = useCreateRecipe();
  const [choices, setChoices] = useState<Choices>({});
  const [busy, setBusy] = useState(false);
  // Taken by the first tap, before anything is drawn again. It stays taken once everything chosen is in, so that a
  // tap that lands while the screen is closing does nothing.
  const locked = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const food = useMemo(() => readFood(household?.settings), [household?.settings]);
  const items = useMemo(
    () => starterItems(STARTER_RECIPES, (recipes ?? []).map((r) => r.title), food),
    [recipes, food]
  );
  const selected = selectedRecipes(items, choices);
  const allAdded = items.every((item) => item.added);

  const add = async () => {
    if (locked.current || !household || selected.length === 0) return;
    locked.current = true;
    const tagOptions = mergeOptions(DEFAULT_RECIPE_TAGS, (recipes ?? []).flatMap((r) => r.tags ?? []));
    setBusy(true);
    const result = await addStarterRecipes(
      selected,
      async () => (await (await getRepos()).recipes.list(household.id)).map((r) => r.title),
      (recipe) => createRecipe(starterInput(recipe, tagOptions))
    );
    // Another add is running, started from an earlier visit to this screen: it reports for itself.
    if (result === null) {
      locked.current = false;
      setBusy(false);
      return;
    }
    if (result.error !== null) {
      logError('starter-recipes', result.error);
      locked.current = false;
      setBusy(false);
      Alert.alert(
        'Could not add all the recipes',
        `Added ${result.added} of ${countText(result.total)}. Tap Add again to add the rest.`
      );
      return;
    }
    if (mounted.current) {
      if (router.canGoBack()) router.back();
      else router.replace('/recipe');
    }
    // Queued, so that the screen change does not cut it off.
    AccessibilityInfo.announceForAccessibilityWithOptions(`Added ${countText(result.added)}.`, { queue: true });
  };

  // While it saves, the screen stays: the person hears how it ended.
  const header = <Stack.Screen options={{ gestureEnabled: !busy, headerBackVisible: !busy }} />;

  // Without the family's own titles a recipe could be offered twice, so the list waits for them.
  if (!recipes) {
    const failed = isError || (!loading && !household);
    return (
      <View style={[styles.flex, styles.center]}>
        {header}
        {failed ? (
          <Text style={styles.intro} accessibilityRole="alert">
            Your recipes could not be read. Go back and try again.
          </Text>
        ) : (
          <ActivityIndicator size="large" color={accent} />
        )}
      </View>
    );
  }

  const canAdd = selected.length > 0 && !busy;
  return (
    <SafeAreaView style={styles.flex} edges={['bottom']}>
      {header}
      <ScrollView style={styles.flex} contentContainerStyle={[contentStyle, styles.content]}>
        <Text style={styles.intro}>
          Basic recipes for four, in our own words. Once added you can change or delete them like any recipe.
        </Text>
        {food.problem !== null ? (
          <View style={styles.notice}>
            <Text style={styles.problem} accessibilityRole="alert">
              {food.problem} Nothing is selected, so check each recipe before you add it.
            </Text>
          </View>
        ) : null}
        {hasFoodRules(food.rules) ? <Text style={styles.small}>{ALLERGY_DISCLAIMER}</Text> : null}
        {allAdded ? <Text style={styles.intro}>You already have all of these.</Text> : null}
        {items.map((item) => {
          const checked = isSelected(item, choices);
          const disabled = item.added || busy;
          const { recipe } = item;
          return (
            <TouchableOpacity
              key={recipe.title}
              style={[styles.row, item.added && styles.dimmed]}
              onPress={() => setChoices((now) => toggle(item, now))}
              disabled={disabled}
              accessibilityRole="checkbox"
              accessibilityLabel={rowLabel(item)}
              accessibilityState={{ checked, disabled }}
            >
              <Ionicons
                name={item.added ? 'checkmark-done' : checked ? 'checkbox' : 'square-outline'}
                size={26}
                color={checked ? accent : colors.textSecondary}
              />
              <View style={styles.text}>
                <Text style={styles.title}>{recipe.title}</Text>
                {item.added ? (
                  <Text style={styles.added}>Already added</Text>
                ) : item.warning ? (
                  <Text style={styles.problem}>{item.warning}</Text>
                ) : null}
                <Text style={styles.small}>{recipe.description}</Text>
                <Text style={[styles.tags, { color: accent }]}>{recipe.tags.join(', ')}</Text>
              </View>
            </TouchableOpacity>
          );
        })}
      </ScrollView>
      <View style={styles.footer}>
        <TouchableOpacity
          style={[styles.addButton, { backgroundColor: accent }, !canAdd && styles.dimmed]}
          onPress={() => void add()}
          disabled={!canAdd}
          accessibilityRole="button"
          accessibilityLabel={addLabel(selected.length)}
          accessibilityState={{ disabled: !canAdd, busy }}
        >
          {busy ? (
            <ActivityIndicator color={colors.textOnAccent} />
          ) : (
            <Text style={styles.addText}>{addLabel(selected.length)}</Text>
          )}
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    flex: { flex: 1, backgroundColor: colors.background },
    center: { alignItems: 'center', justifyContent: 'center', padding: spacing.xxl },
    content: { paddingVertical: spacing.lg, gap: spacing.sm },
    intro: { fontSize: 15, color: colors.textSecondary },
    notice: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: 10,
      padding: spacing.md,
    },
    row: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: spacing.md,
      minHeight: MIN_TAP_TARGET,
      padding: spacing.md,
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: 12,
    },
    dimmed: { opacity: 0.55 },
    text: { flex: 1, gap: 2 },
    title: { fontSize: 16, fontWeight: '600', color: colors.textPrimary },
    added: { fontSize: 13, fontWeight: '600', color: colors.textSecondary },
    problem: { fontSize: 13, fontWeight: '600', color: colors.dangerText },
    small: { fontSize: 13, color: colors.textSecondary },
    tags: { fontSize: 12 },
    footer: {
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.md,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.border,
      alignItems: 'center',
    },
    addButton: {
      width: '100%',
      maxWidth: 420,
      minHeight: 48,
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.md,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
    },
    addText: { fontSize: 16, fontWeight: '600', color: colors.textOnAccent, textAlign: 'center' },
  });
