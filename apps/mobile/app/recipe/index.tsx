import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View,
  TouchableOpacity,
  FlatList,
  StyleSheet,
  Alert,
  ActivityIndicator,
} from 'react-native';
import { Text, TextInput } from '../../components/ui/Text';
import { useRouter } from 'expo-router';
import { useAppTheme, spacing, MIN_TAP_TARGET } from '../../theme';
import { useContentStyle } from '../../components/layout/ScreenContainer';
import { ChipSelect } from '../../components/ui/ChipSelect';
import { ImportButton } from '../../components/recipes/ImportButton';
import { RecipeManagerRow } from '../../components/meals/RecipeManagerRow';
import { useRecipesQuery } from '../../hooks/queries/useRecipesQuery';
import { useDeleteRecipe, useToggleFavorite } from '../../hooks/mutations/useMealMutations';
import { confirmDelete } from '../../lib/delete-guard';
import { activeTagSelection, filterRecipes, recipeTagOptions } from '../../lib/recipe-filter';
import type { Recipe } from '@skylite/shared';

/**
 * All recipes manager (opened from the Meals tab and from Settings, Tasks &
 * meals). Search + tag filter, open, edit and delete (with confirmation). The
 * meal picker never offers these.
 * No PIN gate: deleting a recipe is ungated everywhere else too.
 */
export default function AllRecipesScreen() {
  const router = useRouter();
  const { accent, colors } = useAppTheme();
  const contentStyle = useContentStyle('list');
  const { data: recipes, isLoading } = useRecipesQuery();
  // mutateAsync is stable; the mutation object is not, which would defeat React.memo on the rows.
  const { mutateAsync: deleteRecipeAsync } = useDeleteRecipe();
  const { mutateAsync: toggleFavoriteAsync } = useToggleFavorite();
  const [search, setSearch] = useState('');
  const [tags, setTags] = useState<string[]>([]);

  const all = useMemo(() => recipes ?? [], [recipes]);
  const tagOptions = useMemo(() => recipeTagOptions(all), [all]);
  // A tag whose last recipe is gone must stop filtering (its chip is gone too).
  const activeTags = useMemo(() => activeTagSelection(tags, tagOptions), [tags, tagOptions]);
  useEffect(() => {
    if (activeTags !== tags) setTags([...activeTags]);
  }, [activeTags, tags]);
  const visible = useMemo(() => filterRecipes(all, search, activeTags), [all, search, activeTags]);
  const filtering = search.trim() !== '' || activeTags.length > 0;

  const handleOpen = useCallback((r: Recipe) => router.push(`/recipe/${r.id}`), [router]);
  const handleEdit = useCallback(
    (r: Recipe) => router.push({ pathname: '/recipe/new', params: { edit: r.id } }),
    [router]
  );
  const handleToggleFavorite = useCallback(
    (r: Recipe) => {
      toggleFavoriteAsync(r.id).catch((err: unknown) =>
        Alert.alert('Could not change the favorite', err instanceof Error ? err.message : 'Please try again.')
      );
    },
    [toggleFavoriteAsync]
  );
  // The PIN first when one is set, on every device (issue #366, lib/delete-guard.ts), then the question.
  const handleDelete = useCallback(
    (r: Recipe) => {
      void confirmDelete(
        'recipe',
        { title: 'Delete Recipe', message: `Delete "${r.title}"? Meals using it keep their title.` },
        () => {
          deleteRecipeAsync(r.id).catch((err: unknown) =>
            Alert.alert('Could not delete recipe', err instanceof Error ? err.message : 'Please try again.')
          );
        },
        { alert: Alert.alert }
      );
    },
    [deleteRecipeAsync]
  );

  // An element (not a component function) so the search field is not remounted
  // on every keystroke, which would drop focus and the keyboard.
  const header = (
    <View style={styles.header}>
      <View style={styles.searchRow}>
        <TextInput
          style={[
            styles.search,
            { backgroundColor: colors.surface, borderColor: colors.borderInput, color: colors.textPrimary },
          ]}
          value={search}
          onChangeText={setSearch}
          placeholder="Search recipes"
          placeholderTextColor={colors.placeholder}
          accessibilityLabel="Search recipes"
          returnKeyType="search"
          clearButtonMode="while-editing"
          autoCorrect={false}
        />
        <TouchableOpacity
          style={[styles.newButton, { backgroundColor: accent }]}
          onPress={() => router.push('/recipe/new')}
          accessibilityRole="button"
          accessibilityLabel="Create a new recipe"
        >
          <Text style={[styles.newButtonText, { color: colors.textOnAccent }]}>+ New recipe</Text>
        </TouchableOpacity>
        <ImportButton host="manager" />
      </View>
      <View style={styles.links}>
        <TouchableOpacity
          style={styles.ideasLink}
          onPress={() => router.push('/recipe/ideas')}
          accessibilityRole="button"
          accessibilityLabel="What can I make?"
        >
          <Text style={[styles.ideasText, { color: accent }]}>What can I make?</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.ideasLink}
          onPress={() => router.push('/recipe/starter')}
          accessibilityRole="button"
          accessibilityLabel="Starter recipes"
        >
          <Text style={[styles.ideasText, { color: accent }]}>Starter recipes</Text>
        </TouchableOpacity>
      </View>
      {tagOptions.length > 0 ? (
        <ChipSelect
          options={tagOptions}
          selected={activeTags}
          multi
          onChange={setTags}
          allowAdd={false}
          addLabel="Add tag"
          groupLabel="Filter by tag"
        />
      ) : null}
    </View>
  );

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      {isLoading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={accent} />
        </View>
      ) : (
        <FlatList
          data={visible}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => (
            <RecipeManagerRow
              recipe={item}
              onOpen={handleOpen}
              onToggleFavorite={handleToggleFavorite}
              onEdit={handleEdit}
              onDelete={handleDelete}
            />
          )}
          ListHeaderComponent={header}
          ListEmptyComponent={
            <View style={styles.center}>
              <Text style={[styles.emptyText, { color: colors.textSecondary }]}>
                {filtering ? 'No recipes match' : 'No recipes yet'}
              </Text>
              {all.length === 0 ? (
                <TouchableOpacity
                  style={[styles.emptyButton, { borderColor: accent }]}
                  onPress={() => router.push('/recipe/starter')}
                  accessibilityRole="button"
                  accessibilityLabel="Add some starter recipes"
                >
                  <Text style={[styles.ideasText, { color: accent }]}>Add some starter recipes</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          }
          contentContainerStyle={[contentStyle, styles.listContent]}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          automaticallyAdjustKeyboardInsets
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center', padding: spacing.xxl },
  listContent: { paddingBottom: spacing.xxl },
  header: { paddingTop: spacing.lg, paddingBottom: spacing.sm, gap: spacing.md },
  searchRow: { flexDirection: 'row', gap: spacing.sm, alignItems: 'center' },
  search: {
    flex: 1,
    minHeight: MIN_TAP_TARGET,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 14,
    fontSize: 16,
  },
  newButton: {
    minHeight: MIN_TAP_TARGET,
    paddingHorizontal: spacing.lg,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  newButtonText: { fontSize: 15, fontWeight: '600' },
  emptyText: { fontSize: 16 },
  emptyButton: {
    marginTop: spacing.md,
    minHeight: MIN_TAP_TARGET,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: 10,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  // Small and quiet: a line of text with a full-size target.
  links: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.xxl },
  ideasLink: { alignSelf: 'flex-start', minHeight: 48, justifyContent: 'center' },
  ideasText: { fontSize: 15, fontWeight: '600' },
});
