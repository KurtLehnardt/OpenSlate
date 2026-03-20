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
  Platform,
} from 'react-native';
import { useRouter, Stack } from 'expo-router';
import { supabase } from '../../lib/supabase';
import { useCreateRecipe } from '../../hooks/mutations/useMealMutations';
import type { GeneratedRecipe, RecipeIngredient } from '../../../../src/types/database';

export default function GenerateRecipeScreen() {
  const router = useRouter();
  const createRecipe = useCreateRecipe();

  const [cuisine, setCuisine] = useState('');
  const [dietary, setDietary] = useState('');
  const [ingredients, setIngredients] = useState('');
  const [servings, setServings] = useState('4');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<GeneratedRecipe | null>(null);

  const handleGenerate = async () => {
    setLoading(true);
    setResult(null);
    try {
      const { data, error } = await supabase.functions.invoke('ai-recipe', {
        body: {
          cuisine_preference: cuisine.trim() || undefined,
          dietary_restrictions: dietary
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          available_ingredients: ingredients
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          servings: parseInt(servings, 10) || 4,
        },
      });

      if (error) throw error;
      setResult(data as GeneratedRecipe);
    } catch (err) {
      Alert.alert('Error', err instanceof Error ? err.message : 'Failed to generate recipe');
    } finally {
      setLoading(false);
    }
  };

  const handleSave = async () => {
    if (!result) return;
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
      Alert.alert('Error', 'Failed to save recipe.');
    }
  };

  return (
    <View style={styles.container}>
      <Stack.Screen options={{ title: 'Generate Recipe' }} />

      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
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
              placeholder="e.g. vegetarian, gluten-free (comma-separated)"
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
              style={[styles.generateButton, loading && styles.generateButtonDisabled]}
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
                {result.tags.map((tag) => (
                  <View key={tag} style={styles.tag}>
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
                style={styles.saveButton}
                onPress={handleSave}
                accessibilityRole="button"
                accessibilityLabel="Save recipe"
              >
                <Text style={styles.saveButtonText}>Save Recipe</Text>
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
    padding: 16,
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
    backgroundColor: '#7B1FA2',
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
    color: '#7B1FA2',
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
    backgroundColor: '#007AFF',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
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
