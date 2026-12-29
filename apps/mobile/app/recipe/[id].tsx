import React, { useMemo, useState } from 'react';
import {
  View,
  ScrollView,
  TouchableOpacity,
  StyleSheet,
  Alert,
  ActivityIndicator,
} from 'react-native';
import { Text } from '../../components/ui/Text';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter, Stack } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getRepos } from '../../lib/db/client';
import { useDeleteRecipe, useToggleFavorite } from '../../hooks/mutations/useMealMutations';
import { confirmDelete } from '../../lib/delete-guard';
import { useListsQuery } from '../../hooks/queries/useListsQuery';
import { useHousehold } from '../../contexts/HouseholdContext';
import { useAppTheme, MIN_TAP_TARGET, type Palette } from '../../theme';
import { useContentStyle } from '../../components/layout/ScreenContainer';
import { useBreakpoint } from '../../hooks/useBreakpoint';
import { sidePadding } from '../../lib/layout';
import { GROCERIES_LIST_NAME, groceriesTarget } from '../../lib/list-types';
import type { RecipeRecord } from '../../lib/db/rows';
import { isValidSourceUrl, sourceUrlHost } from '../../lib/recipe-source-url';
import { openSourceUrl } from '../../lib/open-source-url';
import { RecipeImage } from '../../components/recipes/RecipeImage';
import { FavoriteButton } from '../../components/recipes/FavoriteButton';
import { isFavorite } from '../../lib/recipe-ideas/favorite';
import { hasItem, isWhole, readIngredients, shownIngredient, type StoredIngredient } from '../../lib/recipe-form';
import { AiMark } from '../../components/recipe-ideas/AiMark';
import { keptChosen, keptMissing } from '../../lib/recipe-ideas/chosen';
import { ideaStock, stillOnHand } from '../../lib/recipe-ideas/stock';
import { AddMissingToListSheet } from '../../components/recipes/AddMissingToListSheet';
import { PantryToast } from '../../components/pantry/PantryToast';
import { usePantryQuery } from '../../hooks/queries/usePantryQuery';
import { useAddedToast } from '../../hooks/useAddedToast';
import { householdTodayKey } from '../../lib/dates';
import { markRecipeStock, stockLabel, stockOfIngredient } from '../../lib/meal-plan/recipe-stock';
import { resolveMealPlanSettings } from '../../lib/meal-plan/settings';

export default function RecipeDetailScreen() {
  const { id, from } = useLocalSearchParams<{ id: string; from?: string }>();
  // Opened from "What can I make?": what was chosen there counts as on hand, so both screens show the same numbers.
  const [chosen] = useState(() => (from === 'ideas' ? keptChosen() : undefined));
  const [saidMissing] = useState(() => (from === 'ideas' ? keptMissing() : undefined));
  const router = useRouter();
  const queryClient = useQueryClient();
  const { household, timezone } = useHousehold();
  const { accent, colors } = useAppTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { breakpoint } = useBreakpoint();
  const sideBySide = breakpoint === 'expanded';
  const contentStyle = useContentStyle('reading');
  const deleteRecipe = useDeleteRecipe();
  const favoriteToggle = useToggleFavorite();
  const { data: lists } = useListsQuery();
  const [addingToList, setAddingToList] = useState(false);
  const { data: pantry } = usePantryQuery();
  const [showMissing, setShowMissing] = useState(false);
  const { toast, dismiss: dismissToast, onAdded: handleMissingAdded } = useAddedToast();

  const { data: recipe, isLoading } = useQuery({
    queryKey: ['recipe', id],
    queryFn: async (): Promise<RecipeRecord | null> => {
      if (!id) return null;
      const repos = await getRepos();
      return repos.recipes.get(id);
    },
    enabled: !!id,
  });

  // In stock or missing for each ingredient: the same pantry and staples rule the week-to-list sheet uses.
  const todayKey = householdTodayKey(timezone);
  const stock = useMemo(() => {
    if (!recipe || pantry === undefined) return null;
    return markRecipeStock({
      recipe,
      ...ideaStock(pantry, resolveMealPlanSettings(household?.settings).staples, stillOnHand(saidMissing ?? [], chosen)),
      chosen,
      date: todayKey,
    });
  }, [recipe, pantry, household?.settings, chosen, saidMissing, todayKey]);

  // The PIN first when one is set, on every device (issue #366, lib/delete-guard.ts), then the question.
  const handleDelete = () => {
    void confirmDelete(
      'recipe',
      { title: 'Delete Recipe', message: `Delete "${recipe?.title}"?` },
      () => {
        if (!id) return;
        deleteRecipe
          .mutateAsync(id)
          .then(() => router.back())
          .catch((err: unknown) =>
            Alert.alert('Could not delete recipe', err instanceof Error ? err.message : 'Please try again.')
          );
      },
      { alert: Alert.alert }
    );
  };

  /**
   * Adds the ingredients to `target`, or (null) to a new Groceries shopping
   * list created in the same transaction. Either every ingredient lands on
   * the list or none does (and no list is created).
   */
  const addIngredients = async (
    target: { id: string; name: string } | null,
    ingredients: StoredIngredient[]
  ) => {
    if (addingToList || !household?.id) return;
    setAddingToList(true);
    try {
      // Inside tx only the tx-bound repos are used.
      const repos = await getRepos();
      const { listId, listName, added } = await repos.tx(async (r) => {
        const list =
          target ??
          (await r.lists.create({
            household_id: household.id,
            name: GROCERIES_LIST_NAME,
            list_type: 'shopping',
          }));
        const existing = await r.listItems.list(list.id);
        const start = existing.reduce((max, it) => Math.max(max, it.sort_order), -1) + 1;
        let count = 0;
        for (const ingredient of ingredients) {
          await r.listItems.create({ list_id: list.id, text: ingredient.lines.join('\n'), sort_order: start + count });
          count++;
        }
        return { listId: list.id, listName: list.name, added: count };
      });

      queryClient.invalidateQueries({ queryKey: ['lists', household?.id] });
      queryClient.invalidateQueries({ queryKey: ['list-detail', listId] });
      Alert.alert('Added', `${added} ingredients added to "${listName}".`);
    } catch (err) {
      Alert.alert(
        'Could not add ingredients',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setAddingToList(false);
    }
  };

  const handleAddIngredientsToList = () => {
    // An entry without an item is nothing to buy. The screen shows it with its warning.
    const ingredients = readIngredients(recipe?.ingredients).filter(hasItem);
    if (ingredients.length === 0) {
      Alert.alert('No Ingredients', 'This recipe has no ingredients to add.');
      return;
    }

    // Lists not loaded (still loading, or the query failed): never offer to
    // create a Groceries list, which could duplicate one that already exists.
    if (lists === undefined) return;

    // Only shopping lists ever receive ingredients: never a to-do or other list.
    const target = groceriesTarget(lists);
    if (!target) {
      Alert.alert(
        'No Shopping List',
        `Ingredients only go to shopping lists. Create a "${GROCERIES_LIST_NAME}" shopping list and add ${ingredients.length} ingredients to it?`,
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Create', onPress: () => addIngredients(null, ingredients) },
        ]
      );
      return;
    }

    Alert.alert(
      'Add to List',
      `Add ${ingredients.length} ingredients to "${target.name}"?`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Add', onPress: () => addIngredients(target, ingredients) },
      ]
    );
  };

  const toggleFavorite = () => {
    if (!recipe) return;
    favoriteToggle
      .mutateAsync(recipe.id)
      .catch((err: unknown) =>
        Alert.alert('Could not change the favorite', err instanceof Error ? err.message : 'Please try again.')
      );
  };

  if (isLoading) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator size="large" color={accent} />
      </View>
    );
  }

  if (!recipe) {
    return (
      <View style={styles.loading}>
        <Text style={styles.errorText}>Recipe not found</Text>
      </View>
    );
  }

  const ingredients = readIngredients(recipe.ingredients);
  // Disabled while adding and until the lists have loaded.
  const addDisabled = addingToList || lists === undefined;
  const instructions = parseInstructions(recipe.instructions);

  return (
    <View style={styles.container}>
      <Stack.Screen
        options={{
          title: recipe.title,
          headerRight: () => (
            <View style={styles.headerActions}>
              <FavoriteButton favorite={isFavorite(recipe.tags)} onPress={toggleFavorite} label="Favorite" />
              <TouchableOpacity
                onPress={() => router.push({ pathname: '/recipe/new', params: { edit: recipe.id } })}
                style={styles.deleteButton}
                accessibilityRole="button"
                accessibilityLabel="Edit recipe"
              >
                <Text style={[styles.editButtonText, { color: accent }]}>Edit</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={handleDelete}
                style={styles.deleteButton}
                accessibilityRole="button"
                accessibilityLabel="Delete recipe"
              >
                <Text style={styles.deleteButtonText}>Delete</Text>
              </TouchableOpacity>
            </View>
          ),
        }}
      />

      <ScrollView style={styles.scroll} contentContainerStyle={[contentStyle, styles.scrollContent]}>
        <RecipeImage
          value={recipe.image_url}
          style={styles.photo}
          label={`Photo of ${recipe.title}`}
        />

        <AiMark recipe={recipe} />
        {recipe.description && <Text style={styles.description}>{recipe.description}</Text>}

        {recipe.source_url ? (
          isValidSourceUrl(recipe.source_url) ? (
            <TouchableOpacity
              style={styles.sourceRow}
              onPress={async () => {
                if ((await openSourceUrl(recipe.source_url)) !== 'opened') {
                  Alert.alert('Could not open the link', 'Copy the address from Edit and open it in your browser.');
                }
              }}
              accessibilityRole="link"
              accessibilityLabel={`Source: ${sourceUrlHost(recipe.source_url)}`}
              accessibilityHint="Opens the recipe's web page in the browser"
            >
              <Text style={styles.sourceLabel}>Source: </Text>
              <Text style={[styles.sourceLink, { color: accent }]} numberOfLines={1}>
                {sourceUrlHost(recipe.source_url)}
              </Text>
            </TouchableOpacity>
          ) : (
            // A stored link the app no longer opens (only possible through a
            // restored backup): shown as text, never handed to a browser.
            <Text style={styles.sourceLabel} selectable numberOfLines={2}>
              Source: {recipe.source_url}
            </Text>
          )
        ) : null}

        {recipe.tags && recipe.tags.length > 0 && (
          <View style={styles.tagsRow}>
            {recipe.tags.map((tag) => (
              <View key={tag} style={styles.tag}>
                <Text style={styles.tagText}>{tag}</Text>
              </View>
            ))}
          </View>
        )}

        <View style={sideBySide ? styles.columns : undefined}>
          {/* Ingredients */}
          <View style={sideBySide ? styles.ingredientsColumn : undefined}>
            <Text style={styles.sectionTitle} accessibilityRole="header">
              Ingredients
            </Text>
            {stock ? (
              <View style={styles.stockSummaryRow}>
                <Text style={styles.stockSummary} accessibilityLiveRegion="polite">
                  {stock.lines.size === 0
                    ? 'No ingredients to check.'
                    : `${stock.inPantry} ${chosen?.length ? 'on hand' : 'in pantry'}, ${stock.missing} missing`}
                </Text>
                <TouchableOpacity
                  style={styles.linkButton}
                  onPress={() => router.push('/pantry')}
                  accessibilityRole="button"
                  accessibilityLabel="See what I have in stock"
                >
                  <Text style={[styles.linkText, { color: accent }]}>See what I have in stock</Text>
                </TouchableOpacity>
              </View>
            ) : null}
            {ingredients.map((ingredient, idx) => {
              const text = shownIngredient(ingredient);
              const mark = stock ? stockOfIngredient(stock, ingredient.entry) : null;
              const whole = isWhole(ingredient);
              // Without it VoiceOver reads "[?]" as a question. An entry that cannot be read says so in its text.
              const spoken = ingredient.readable && !whole ? `${text}, not every word could be read` : text;
              return (
                <View
                  key={idx}
                  style={styles.ingredientRow}
                  accessible={!!mark || spoken !== text}
                  accessibilityLabel={mark ? `${spoken}, ${stockLabel(mark)}` : spoken === text ? undefined : spoken}
                >
                  {!whole ? (
                    <View style={styles.stockMark}>
                      <Ionicons name="warning" size={20} color={colors.textPrimary} />
                    </View>
                  ) : mark ? (
                    // An icon and a word, so the state never rests on colour alone.
                    <View style={styles.stockMark}>
                      <Ionicons
                        name={mark.status === 'in_pantry' ? 'checkmark-circle' : 'close-circle-outline'}
                        size={20}
                        color={mark.status === 'in_pantry' ? colors.successText : colors.dangerText}
                      />
                    </View>
                  ) : (
                    <Text style={styles.bullet}>-</Text>
                  )}
                  <Text style={styles.ingredientText}>{text}</Text>
                  {mark ? (
                    <Text
                      style={[styles.stockWord, { color: mark.status === 'in_pantry' ? colors.successText : colors.dangerText }]}
                    >
                      {stockLabel(mark).replace(/^./, (c) => c.toUpperCase())}
                    </Text>
                  ) : null}
                </View>
              );
            })}
          </View>

          {/* Instructions */}
          <View style={sideBySide ? styles.stepsColumn : undefined}>
            <Text style={styles.sectionTitle} accessibilityRole="header">
              Instructions
            </Text>
            {instructions.map((step, idx) => (
              <View key={idx} style={styles.stepRow}>
                <Text style={styles.stepNumber}>{idx + 1}.</Text>
                <Text style={styles.stepText}>{step}</Text>
              </View>
            ))}
          </View>
        </View>
      </ScrollView>

      {/* Bottom actions */}
      <View style={[styles.addToListWrapper, { paddingHorizontal: sidePadding(breakpoint) }]}>
        <TouchableOpacity
          style={[styles.addToListButton, { backgroundColor: accent }, !stock && styles.addToListDisabled]}
          onPress={() => setShowMissing(true)}
          disabled={!stock}
          accessibilityRole="button"
          accessibilityLabel="Add missing ingredients to list"
          accessibilityState={{ disabled: !stock }}
        >
          <Text style={styles.addToListText}>Add missing to list</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.addAllButton, { borderColor: accent }, addDisabled && styles.addToListDisabled]}
          onPress={handleAddIngredientsToList}
          disabled={addDisabled}
          accessibilityRole="button"
          accessibilityLabel="Add ingredients to shopping list"
          accessibilityState={{ disabled: addDisabled, busy: addingToList }}
        >
          {addingToList ? (
            <ActivityIndicator size="small" color={accent} />
          ) : (
            <Text style={[styles.addAllText, { color: accent }]}>Add all ingredients to list</Text>
          )}
        </TouchableOpacity>
      </View>

      <AddMissingToListSheet
        visible={showMissing}
        onClose={() => setShowMissing(false)}
        recipeId={recipe.id}
        chosen={chosen}
        saidMissing={saidMissing}
        onAdded={handleMissingAdded}
      />
      <PantryToast toast={toast} onDismiss={dismissToast} />
    </View>
  );
}

function parseInstructions(raw: unknown): string[] {
  if (!raw) return [];
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (Array.isArray(parsed)) return parsed.map(String);
    return [];
  } catch {
    return [];
  }
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  photo: {
    width: '100%',
    height: 240,
    borderRadius: 12,
    marginBottom: 16,
    backgroundColor: colors.surfaceSecondary,
  },
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  addToListWrapper: {
    alignItems: 'center',
  },
  loading: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  errorText: {
    fontSize: 16,
    color: colors.textTertiary,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingVertical: 16,
    paddingBottom: 32,
  },
  columns: {
    flexDirection: 'row',
    gap: 24,
  },
  ingredientsColumn: {
    flex: 2,
  },
  stepsColumn: {
    flex: 3,
  },
  description: {
    fontSize: 16,
    color: colors.textSecondary,
    lineHeight: 22,
    marginBottom: 12,
  },
  sourceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: MIN_TAP_TARGET,
    marginBottom: 8,
  },
  sourceLabel: {
    fontSize: 15,
    color: colors.textSecondary,
  },
  sourceLink: {
    fontSize: 15,
    fontWeight: '600',
    textDecorationLine: 'underline',
    flexShrink: 1,
  },
  tagsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 16,
  },
  tag: {
    backgroundColor: colors.purpleLight,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  tagText: {
    fontSize: 12,
    color: colors.purple,
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.textPrimary,
    marginTop: 20,
    marginBottom: 10,
  },
  ingredientRow: {
    flexDirection: 'row',
    paddingVertical: 4,
  },
  bullet: {
    fontSize: 16,
    color: colors.textSecondary,
    marginRight: 8,
    width: 16,
  },
  ingredientText: {
    fontSize: 16,
    color: colors.textPrimary,
    flex: 1,
  },
  stepRow: {
    flexDirection: 'row',
    paddingVertical: 6,
  },
  stepNumber: {
    fontSize: 16,
    fontWeight: '600',
    color: colors.textSecondary,
    marginRight: 8,
    width: 24,
  },
  stepText: {
    fontSize: 16,
    color: colors.textPrimary,
    flex: 1,
    lineHeight: 22,
  },
  deleteButton: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    minHeight: MIN_TAP_TARGET,
    justifyContent: 'center',
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  editButtonText: {
    fontSize: 15,
    fontWeight: '500',
  },
  deleteButtonText: {
    fontSize: 15,
    color: colors.dangerText,
    fontWeight: '500',
  },
  stockSummaryRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 12,
    marginBottom: 6,
  },
  stockSummary: {
    fontSize: 14,
    color: colors.textSecondary,
  },
  linkButton: {
    minHeight: MIN_TAP_TARGET,
    minWidth: MIN_TAP_TARGET,
    justifyContent: 'center',
  },
  linkText: {
    fontSize: 15,
    fontWeight: '600',
  },
  stockMark: {
    width: 24,
    marginRight: 8,
    minHeight: 24,
    justifyContent: 'center',
  },
  stockWord: {
    fontSize: 13,
    fontWeight: '600',
    marginLeft: 8,
    alignSelf: 'center',
  },
  addAllButton: {
    width: '100%',
    maxWidth: 480,
    marginBottom: 24,
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
    backgroundColor: colors.surface,
  },
  addAllText: {
    fontSize: 16,
    fontWeight: '600',
  },
  addToListButton: {
    width: '100%',
    maxWidth: 480,
    marginBottom: 8,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
  },
  addToListDisabled: {
    opacity: 0.6,
  },
  addToListText: {
    color: colors.textOnAccent,
    fontSize: 16,
    fontWeight: '600',
  },
});
