import React, { useState } from 'react';
import {
  View,
  Text,
  TextInput,
  ScrollView,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { useRouter } from 'expo-router';
import { supabase } from '../../lib/supabase';
import { useCreateRecipe } from '../../hooks/mutations/useMealMutations';
import { useAppTheme, colors as palette } from '../../theme';
import { useContentStyle } from '../../components/layout/ScreenContainer';
import type { GeneratedRecipe, RecipeIngredient } from '@skylite/shared';

/**
 * Validate and normalise whatever the edge function returned.
 *
 * `setResult(data as GeneratedRecipe)` was a lie in two ways: the function
 * responds with `{ recipe: {...} }`, not a bare recipe, and an error response
 * is `{ error: "..." }` — so `result.ingredients.map(...)` threw a TypeError
 * and took the screen down on a completely ordinary network path.
 *
 * The function also emits ingredients as `{item, amount, unit}` while the
 * shared RecipeIngredient type calls that field `quantity`, so amounts were
 * silently dropped from the rendered list.
 */
function parseGeneratedRecipe(payload: unknown): GeneratedRecipe | null {
  if (!payload || typeof payload !== 'object') return null;
  const raw = (payload as { recipe?: unknown }).recipe ?? payload;
  if (!raw || typeof raw !== 'object') return null;

  const r = raw as Record<string, unknown>;
  if (typeof r.title !== 'string' || !r.title.trim()) return null;
  if (!Array.isArray(r.ingredients) || !Array.isArray(r.instructions)) return null;

  const ingredients: RecipeIngredient[] = r.ingredients
    .filter((i): i is Record<string, unknown> => !!i && typeof i === 'object')
    .map((i) => ({
      item: typeof i.item === 'string' ? i.item : '',
      quantity:
        typeof i.quantity === 'string'
          ? i.quantity
          : typeof i.amount === 'string'
          ? i.amount
          : '',
      unit: typeof i.unit === 'string' ? i.unit : '',
    }))
    .filter((i) => i.item.trim().length > 0);

  const instructions = r.instructions.filter(
    (step): step is string => typeof step === 'string' && step.trim().length > 0
  );

  if (ingredients.length === 0 || instructions.length === 0) return null;

  return {
    title: r.title.trim(),
    description: typeof r.description === 'string' ? r.description : '',
    ingredients,
    instructions,
    tags: Array.isArray(r.tags) ? r.tags.filter((t): t is string => typeof t === 'string') : [],
  };
}

export default function GenerateRecipeScreen() {
  const router = useRouter();
  const { accent, colors } = useAppTheme();
  const contentStyle = useContentStyle('form');
  const createRecipe = useCreateRecipe();

  const [cuisine, setCuisine] = useState('');
  const [dietary, setDietary] = useState('');
  const [ingredients, setIngredients] = useState('');
  const [servings, setServings] = useState('4');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<GeneratedRecipe | null>(null);

  const handleGenerate = async () => {
    if (loading) return;
    setLoading(true);
    setResult(null);
    try {
      // Key names must match supabase/functions/ai-recipe/index.ts, which
      // destructures { dietaryRestrictions, cuisine, ingredients, servings }.
      // The old snake_case keys meant every user constraint arrived undefined
      // and the AI was asked for an unconstrained recipe.
      const { data, error } = await supabase.functions.invoke('ai-recipe', {
        body: {
          cuisine: cuisine.trim() || undefined,
          dietaryRestrictions: dietary.trim() || undefined,
          ingredients: ingredients
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          servings: parseInt(servings, 10) || 4,
        },
      });

      if (error) throw error;

      const parsed = parseGeneratedRecipe(data);
      if (!parsed) {
        const message =
          data && typeof data === 'object' && typeof (data as { error?: unknown }).error === 'string'
            ? (data as { error: string }).error
            : 'The recipe service returned an unexpected response. Please try again.';
        throw new Error(message);
      }
      setResult(parsed);
    } catch (err) {
      Alert.alert('Error', err instanceof Error ? err.message : 'Failed to generate recipe');
    } finally {
      setLoading(false);
    }
  };

  const handleSave = async () => {
    if (!result || saving) return;
    setSaving(true);
    try {
      await createRecipe.mutateAsync({
        title: result.title,
        description: result.description,
        ingredients: result.ingredients,
        instructions: result.instructions,
        tags: result.tags,
        source: 'ai_generated',
      });
      Alert.alert('Saved', 'Recipe saved to your collection.');
      router.back();
    } catch (err) {
      Alert.alert('Error', err instanceof Error ? err.message : 'Failed to save recipe.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={styles.container}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[contentStyle, styles.scrollContent]}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
      >
        {!result ? (
          <>
            <Text style={styles.heading} accessibilityRole="header">
              AI Recipe Generator
            </Text>
            <Text style={styles.subheading}>
              Tell us what you are in the mood for and we will create a recipe.
            </Text>

            <Text style={styles.label}>Cuisine Preference</Text>
            <TextInput
              style={styles.input}
              value={cuisine}
              onChangeText={setCuisine}
              placeholder="e.g. Italian, Mexican, Thai"
              accessibilityLabel="Cuisine preference"
            />

            <Text style={styles.label}>Dietary Restrictions</Text>
            <TextInput
              style={styles.input}
              value={dietary}
              onChangeText={setDietary}
              placeholder="e.g. vegetarian, gluten-free"
              accessibilityLabel="Dietary restrictions"
            />

            <Text style={styles.label}>Available Ingredients</Text>
            <TextInput
              style={[styles.input, styles.textArea]}
              value={ingredients}
              onChangeText={setIngredients}
              placeholder="e.g. chicken, rice, bell peppers (comma-separated)"
              accessibilityLabel="Available ingredients"
              multiline
              numberOfLines={3}
            />

            <Text style={styles.label}>Servings</Text>
            <TextInput
              style={styles.input}
              value={servings}
              onChangeText={setServings}
              placeholder="4"
              keyboardType="number-pad"
              accessibilityLabel="Number of servings"
            />

            <TouchableOpacity
              style={[
                styles.generateButton,
                { backgroundColor: colors.purple },
                loading && styles.generateButtonDisabled,
              ]}
              onPress={handleGenerate}
              accessibilityRole="button"
              accessibilityLabel="Generate recipe"
              disabled={loading}
            >
              {loading ? (
                <ActivityIndicator color="#FFF" />
              ) : (
                <Text style={styles.generateButtonText}>Generate</Text>
              )}
            </TouchableOpacity>
          </>
        ) : (
          <>
            <Text style={styles.resultTitle} accessibilityRole="header">
              {result.title}
            </Text>
            <Text style={styles.resultDescription}>{result.description}</Text>

            {result.tags && result.tags.length > 0 && (
              <View style={styles.tagsRow}>
                {result.tags.map((tag, idx) => (
                  <View key={`${tag}-${idx}`} style={styles.tag}>
                    <Text style={styles.tagText}>{tag}</Text>
                  </View>
                ))}
              </View>
            )}

            <Text style={styles.sectionTitle}>Ingredients</Text>
            {result.ingredients.map((ing: RecipeIngredient, idx: number) => (
              <Text key={idx} style={styles.listItem}>
                - {[ing.quantity, ing.unit, ing.item].filter(Boolean).join(' ')}
              </Text>
            ))}

            <Text style={styles.sectionTitle}>Instructions</Text>
            {result.instructions.map((step: string, idx: number) => (
              <Text key={idx} style={styles.listItem}>
                {idx + 1}. {step}
              </Text>
            ))}

            <View style={styles.resultActions}>
              <TouchableOpacity
                style={[styles.saveButton, { backgroundColor: accent }, saving && styles.generateButtonDisabled]}
                onPress={handleSave}
                disabled={saving}
                accessibilityRole="button"
                accessibilityLabel="Save recipe"
                accessibilityState={{ disabled: saving, busy: saving }}
              >
                {saving ? (
                  <ActivityIndicator color="#FFF" />
                ) : (
                  <Text style={styles.saveButtonText}>Save Recipe</Text>
                )}
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.retryButton}
                onPress={() => setResult(null)}
                accessibilityRole="button"
                accessibilityLabel="Generate another recipe"
              >
                <Text style={styles.retryButtonText}>Try Again</Text>
              </TouchableOpacity>
            </View>
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8F9FA',
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingVertical: 16,
    paddingBottom: 40,
  },
  heading: {
    fontSize: 22,
    fontWeight: '700',
    color: '#1A1A1A',
    marginBottom: 4,
  },
  subheading: {
    fontSize: 15,
    color: '#666',
    marginBottom: 20,
    lineHeight: 20,
  },
  label: {
    fontSize: 14,
    fontWeight: '600',
    color: '#333',
    marginBottom: 6,
    marginTop: 14,
  },
  input: {
    backgroundColor: '#FFF',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    borderWidth: 1,
    borderColor: '#E0E0E0',
    minHeight: 44,
  },
  textArea: {
    height: 80,
    textAlignVertical: 'top',
  },
  generateButton: {
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 24,
    minHeight: 48,
  },
  generateButtonDisabled: {
    opacity: 0.7,
  },
  generateButtonText: {
    color: '#FFF',
    fontSize: 16,
    fontWeight: '600',
  },
  resultTitle: {
    fontSize: 24,
    fontWeight: '700',
    color: '#1A1A1A',
    marginBottom: 8,
  },
  resultDescription: {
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
    marginBottom: 8,
  },
  listItem: {
    fontSize: 15,
    color: '#333',
    lineHeight: 22,
    paddingVertical: 2,
  },
  resultActions: {
    marginTop: 24,
    gap: 12,
  },
  saveButton: {
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
  },
  saveButtonText: {
    color: '#FFF',
    fontSize: 16,
    fontWeight: '600',
  },
  retryButton: {
    backgroundColor: '#FFF',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E0E0E0',
    minHeight: 48,
  },
  retryButtonText: {
    color: '#666',
    fontSize: 16,
    fontWeight: '600',
  },
});
