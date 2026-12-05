import React, { useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  StyleSheet,
  Alert,
  ActivityIndicator,
} from 'react-native';
import { useLocalSearchParams, useRouter, Stack } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';
import { useDeleteRecipe } from '../../hooks/mutations/useMealMutations';
import { useListsQuery } from '../../hooks/queries/useListsQuery';
import { useHousehold } from '../../contexts/HouseholdContext';
import { generateId } from '../../lib/utils';
import { useAppTheme, colors as palette } from '../../theme';
import { useContentStyle } from '../../components/layout/ScreenContainer';
import { useBreakpoint } from '../../hooks/useBreakpoint';
import { sidePadding } from '../../lib/layout';
import type { Recipe, RecipeIngredient } from '@skylite/shared';

export default function RecipeDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { household } = useHousehold();
  const { accent } = useAppTheme();
  const { breakpoint } = useBreakpoint();
  const sideBySide = breakpoint === 'expanded';
  const contentStyle = useContentStyle('reading');
  const deleteRecipe = useDeleteRecipe();
  const { data: lists } = useListsQuery();
  const [addingToList, setAddingToList] = useState(false);

  const { data: recipe, isLoading } = useQuery({
    queryKey: ['recipe', id],
    queryFn: async (): Promise<Recipe | null> => {
      if (!id) return null;
      const { data, error } = await supabase
        .from('recipes')
        .select('*')
        .eq('id', id)
        .single();
      if (error) throw error;
      return data;
    },
    enabled: !!id,
  });

  const handleDelete = () => {
    Alert.alert('Delete Recipe', `Delete "${recipe?.title}"?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          if (!id) return;
          try {
            await deleteRecipe.mutateAsync(id);
            router.back();
          } catch (err) {
            Alert.alert(
              'Could not delete recipe',
              err instanceof Error ? err.message : 'Please try again.'
            );
          }
        },
      },
    ]);
  };

  const handleAddIngredientsToList = () => {
    const defaultList = lists?.find((l) => l.is_default) ?? lists?.[0];
    if (!defaultList) {
      Alert.alert('No Lists', 'Create a list first to add ingredients.');
      return;
    }

    const ingredients = parseIngredients(recipe?.ingredients);
    if (ingredients.length === 0) {
      Alert.alert('No Ingredients', 'This recipe has no ingredients to add.');
      return;
    }

    Alert.alert(
      'Add to List',
      `Add ${ingredients.length} ingredients to "${defaultList.name}"?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Add',
          onPress: async () => {
            if (addingToList) return;
            setAddingToList(true);
            try {
              // One statement instead of N sequential mutations. The old loop
              // awaited each insert in turn, so a failure part-way through left
              // the list half-populated and the callback never returned to the
              // caller with any indication of what happened.
              const rows = ingredients.map((ingredient, index) => ({
                id: generateId(),
                list_id: defaultList.id,
                text: [ingredient.quantity, ingredient.unit, ingredient.item]
                  .filter(Boolean)
                  .join(' '),
                sort_order: (defaultList.items?.length ?? 0) + index,
              }));

              const { error } = await supabase.from('list_items').insert(rows);
              if (error) throw error;

              queryClient.invalidateQueries({ queryKey: ['lists', household?.id] });
              queryClient.invalidateQueries({ queryKey: ['list-detail', defaultList.id] });
              Alert.alert('Added', `${rows.length} ingredients added to "${defaultList.name}".`);
            } catch (err) {
              Alert.alert(
                'Could not add ingredients',
                err instanceof Error ? err.message : 'Please try again.'
              );
            } finally {
              setAddingToList(false);
            }
          },
        },
      ]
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

  const ingredients = parseIngredients(recipe.ingredients);
  const instructions = parseInstructions(recipe.instructions);

  return (
    <View style={styles.container}>
      <Stack.Screen
        options={{
          title: recipe.title,
          headerRight: () => (
            <TouchableOpacity
              onPress={handleDelete}
              style={styles.deleteButton}
              accessibilityRole="button"
              accessibilityLabel="Delete recipe"
            >
              <Text style={styles.deleteButtonText}>Delete</Text>
            </TouchableOpacity>
          ),
        }}
      />

      <ScrollView style={styles.scroll} contentContainerStyle={[contentStyle, styles.scrollContent]}>
        {recipe.description && <Text style={styles.description}>{recipe.description}</Text>}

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
            {ingredients.map((ingredient, idx) => (
              <View key={idx} style={styles.ingredientRow}>
                <Text style={styles.bullet}>-</Text>
                <Text style={styles.ingredientText}>
                  {[ingredient.quantity, ingredient.unit, ingredient.item].filter(Boolean).join(' ')}
                </Text>
              </View>
            ))}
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

      {/* Bottom action */}
      <View style={[styles.addToListWrapper, { paddingHorizontal: sidePadding(breakpoint) }]}>
      <TouchableOpacity
        style={[styles.addToListButton, { backgroundColor: accent }, addingToList && styles.addToListDisabled]}
        onPress={handleAddIngredientsToList}
        disabled={addingToList}
        accessibilityRole="button"
        accessibilityLabel="Add ingredients to shopping list"
        accessibilityState={{ disabled: addingToList, busy: addingToList }}
      >
        {addingToList ? (
          <ActivityIndicator size="small" color="#FFF" />
        ) : (
          <Text style={styles.addToListText}>Add Ingredients to List</Text>
        )}
      </TouchableOpacity>
      </View>
    </View>
  );
}

function parseIngredients(raw: unknown): RecipeIngredient[] {
  if (!raw) return [];
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (Array.isArray(parsed)) return parsed;
    return [];
  } catch {
    return [];
  }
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

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8F9FA',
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
    color: '#999',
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
    color: '#666',
    lineHeight: 22,
    marginBottom: 12,
  },
  tagsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 16,
  },
  tag: {
    backgroundColor: '#F3E5F5',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  tagText: {
    fontSize: 12,
    color: palette.purple,
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#1A1A1A',
    marginTop: 20,
    marginBottom: 10,
  },
  ingredientRow: {
    flexDirection: 'row',
    paddingVertical: 4,
  },
  bullet: {
    fontSize: 16,
    color: '#666',
    marginRight: 8,
    width: 16,
  },
  ingredientText: {
    fontSize: 16,
    color: '#333',
    flex: 1,
  },
  stepRow: {
    flexDirection: 'row',
    paddingVertical: 6,
  },
  stepNumber: {
    fontSize: 16,
    fontWeight: '600',
    color: '#6B7280',
    marginRight: 8,
    width: 24,
  },
  stepText: {
    fontSize: 16,
    color: '#333',
    flex: 1,
    lineHeight: 22,
  },
  deleteButton: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    minHeight: 44,
    justifyContent: 'center',
  },
  deleteButtonText: {
    fontSize: 15,
    color: '#FF3B30',
    fontWeight: '500',
  },
  addToListButton: {
    width: '100%',
    maxWidth: 480,
    marginBottom: 24,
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
    color: '#FFF',
    fontSize: 16,
    fontWeight: '600',
  },
});
