import React, { useEffect, useMemo, useRef, useState } from 'react';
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
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { getRepos } from '../../lib/db/client';
import { useCreateRecipe, useUpdateRecipe } from '../../hooks/mutations/useMealMutations';
import { useAppTheme, type Palette } from '../../theme';
import { useContentStyle } from '../../components/layout/ScreenContainer';
import { ChipSelect } from '../../components/ui/ChipSelect';
import { useRecipesQuery } from '../../hooks/queries/useRecipesQuery';
import {
  DEFAULT_RECIPE_TAGS,
  canonicalizeSelection,
  commitNewOptions,
  distinctOptions,
  mergeOptions,
} from '../../lib/chips';
import { ingredientsFromText, ingredientsToText, splitLines } from '../../lib/recipe-form';
import type { RecipeIngredient } from '@skylite/shared';

/**
 * Manual recipe form. `/recipe/new` creates; `/recipe/new?edit=<id>` edits an
 * existing recipe (reached from the Edit button on the recipe screen).
 */
export default function RecipeFormScreen() {
  const { edit } = useLocalSearchParams<{ edit?: string }>();
  const router = useRouter();
  const { accent, colors } = useAppTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const contentStyle = useContentStyle('form');
  const createRecipe = useCreateRecipe();
  const updateRecipe = useUpdateRecipe();

  const { data: existing, isLoading } = useQuery({
    queryKey: ['recipe', edit],
    queryFn: async () => (edit ? (await (await getRepos()).recipes.get(edit)) : null),
    enabled: !!edit,
  });

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [ingredients, setIngredients] = useState('');
  const [instructions, setInstructions] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  // Text still sitting in the tag '+' input; committed on Save.
  const tagDraft = useRef('');
  const { data: allRecipes } = useRecipesQuery();
  const [saving, setSaving] = useState(false);
  const [loaded, setLoaded] = useState(false);

  // Prefill once when editing.
  useEffect(() => {
    if (!existing || loaded) return;
    setTitle(existing.title);
    setDescription(existing.description ?? '');
    setIngredients(ingredientsToText((existing.ingredients as unknown as RecipeIngredient[]) ?? []));
    setInstructions(((existing.instructions as unknown as string[]) ?? []).map(String).join('\n'));
    setTags(distinctOptions(existing.tags ?? []));
    setLoaded(true);
  }, [existing, loaded]);

  // Defaults, then every tag in use on any recipe, then this recipe's own tags.
  const tagOptions = useMemo(
    () => mergeOptions(DEFAULT_RECIPE_TAGS, (allRecipes ?? []).flatMap((r) => r.tags ?? []), tags),
    [allRecipes, tags]
  );

  const canSave = title.trim().length > 0 && !saving;

  const handleSave = async () => {
    if (!canSave) return;
    // Tags typed into the '+' input but not added yet still count.
    let finalTags = tags;
    if (tagDraft.current.trim()) {
      const commit = commitNewOptions(tagDraft.current, tagOptions, tags, true);
      if (commit.error === 'too-long') {
        Alert.alert('Tag too long', 'Shorten the new tag or clear it, then save again.');
        return;
      }
      finalTags = commit.selected;
    }

    setSaving(true);
    try {
      const input = {
        title: title.trim(),
        description: description.trim() || undefined,
        ingredients: ingredientsFromText(ingredients),
        instructions: splitLines(instructions),
        // Chip spelling, so 'dinner' and 'Dinner' never become two tags.
        tags: canonicalizeSelection(finalTags, tagOptions),
      };
      if (edit) {
        await updateRecipe.mutateAsync({ id: edit, ...input });
      } else {
        await createRecipe.mutateAsync({ ...input, source: 'manual' });
      }
      router.back();
    } catch (err) {
      Alert.alert('Could not save recipe', err instanceof Error ? err.message : 'Please try again.');
    } finally {
      setSaving(false);
    }
  };

  if (edit && isLoading) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator size="large" color={accent} />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <Stack.Screen options={{ title: edit ? 'Edit Recipe' : 'New Recipe' }} />
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[contentStyle, styles.scrollContent]}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
      >
        <Text style={styles.label}>Title</Text>
        <TextInput
          style={styles.input}
          value={title}
          onChangeText={setTitle}
          placeholder="e.g. Grandma's lasagna"
          placeholderTextColor={colors.textTertiary}
          accessibilityLabel="Recipe title"
          maxLength={200}
        />

        <Text style={styles.label}>Description (optional)</Text>
        <TextInput
          style={[styles.input, styles.textArea]}
          value={description}
          onChangeText={setDescription}
          placeholder="A line or two about the dish"
          placeholderTextColor={colors.textTertiary}
          accessibilityLabel="Recipe description"
          multiline
        />

        <Text style={styles.label}>Ingredients (one per line)</Text>
        <TextInput
          style={[styles.input, styles.tallArea]}
          value={ingredients}
          onChangeText={setIngredients}
          placeholder={'2 cups flour\n1 tsp salt'}
          placeholderTextColor={colors.textTertiary}
          accessibilityLabel="Ingredients, one per line"
          multiline
        />

        <Text style={styles.label}>Instructions (one step per line)</Text>
        <TextInput
          style={[styles.input, styles.tallArea]}
          value={instructions}
          onChangeText={setInstructions}
          placeholder={'Mix the dry ingredients\nBake for 30 minutes'}
          placeholderTextColor={colors.textTertiary}
          accessibilityLabel="Instructions, one step per line"
          multiline
        />

        <Text style={styles.label}>Tags (optional)</Text>
        <ChipSelect
          options={tagOptions}
          selected={tags}
          multi
          onChange={setTags}
          onDraftChange={(draft) => {
            tagDraft.current = draft;
          }}
          addLabel="Add tag"
          groupLabel="Tag"
        />

        <TouchableOpacity
          style={[styles.saveButton, { backgroundColor: accent }, !canSave && styles.saveButtonDisabled]}
          onPress={handleSave}
          disabled={!canSave}
          accessibilityRole="button"
          accessibilityLabel="Save recipe"
          accessibilityState={{ disabled: !canSave, busy: saving }}
        >
          {saving ? <ActivityIndicator color={colors.textOnAccent} /> : <Text style={styles.saveButtonText}>Save Recipe</Text>}
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  loading: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  scroll: { flex: 1 },
  scrollContent: { paddingVertical: 16, paddingBottom: 40 },
  label: { fontSize: 14, fontWeight: '600', color: colors.textPrimary, marginBottom: 6, marginTop: 14 },
  input: {
    backgroundColor: colors.surface,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    borderWidth: 1,
    borderColor: colors.border,
    color: colors.textPrimary,
    minHeight: 44,
  },
  textArea: { minHeight: 80, textAlignVertical: 'top' },
  tallArea: { minHeight: 140, textAlignVertical: 'top' },
  saveButton: {
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 24,
    minHeight: 48,
  },
  saveButtonDisabled: { opacity: 0.5 },
  saveButtonText: { color: colors.textOnAccent, fontSize: 16, fontWeight: '600' },
});
