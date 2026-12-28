import React, { useMemo } from 'react';
import { View, TouchableOpacity, StyleSheet } from 'react-native';
import { Text } from '../ui/Text';
import { useRouter } from 'expo-router';
import { useAppTheme, type Palette } from '../../theme';
import type { Recipe } from '@skylite/shared';
import { RecipeImage } from '../recipes/RecipeImage';
import { AiMark, isAiRecipe } from '../recipe-ideas/AiMark';
import { AI_MARK } from '../../lib/recipe-ideas/check-text';

interface RecipeCardProps {
  recipe: Recipe;
  /**
   * Selection mode (the meal picker): a tap calls this instead of opening the
   * recipe screen. Omit it to keep the default navigation to /recipe/:id.
   */
  onSelect?: (recipe: Recipe) => void;
}

function RecipeCardComponent({ recipe, onSelect }: RecipeCardProps) {
  const router = useRouter();
  const { colors } = useAppTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);

  const handlePress = () => {
    if (onSelect) {
      onSelect(recipe);
      return;
    }
    router.push(`/recipe/${recipe.id}`);
  };

  return (
    <TouchableOpacity
      style={styles.card}
      onPress={handlePress}
      accessibilityRole="button"
      accessibilityLabel={`${onSelect ? 'Select recipe' : 'Recipe'}: ${recipe.title}${isAiRecipe(recipe) ? `. ${AI_MARK}` : ''}`}
      activeOpacity={0.7}
    >
      <RecipeImage value={recipe.image_url} style={styles.thumb} label={`Photo of ${recipe.title}`} />
      <View style={styles.body}>
        <Text style={styles.title} numberOfLines={1}>
          {recipe.title}
        </Text>
        <AiMark recipe={recipe} />
        {recipe.description && (
          <Text style={styles.description} numberOfLines={2}>
            {recipe.description}
          </Text>
        )}
        {recipe.tags && recipe.tags.length > 0 && (
          <View style={styles.tagsRow}>
            {recipe.tags.slice(0, 3).map((tag) => (
              <View key={tag} style={styles.tag}>
                <Text style={styles.tagText}>{tag}</Text>
              </View>
            ))}
          </View>
        )}
      </View>
    </TouchableOpacity>
  );
}

/** Memoised — rendered inside the recipe picker list. */
export const RecipeCard = React.memo(RecipeCardComponent);

const makeStyles = (colors: Palette) => StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: 12,
    padding: 16,
    marginHorizontal: 16,
    marginVertical: 6,
    shadowColor: colors.black,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 3,
    elevation: 2,
    minHeight: 56,
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  body: {
    flex: 1,
  },
  thumb: {
    width: 64,
    height: 64,
    borderRadius: 8,
    backgroundColor: colors.surfaceSecondary,
  },
  title: {
    fontSize: 16,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  description: {
    fontSize: 14,
    color: colors.textSecondary,
    marginTop: 4,
  },
  tagsRow: {
    flexDirection: 'row',
    marginTop: 8,
    gap: 6,
  },
  tag: {
    backgroundColor: colors.purpleLight,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  tagText: {
    fontSize: 12,
    color: colors.purple,
  },
});
