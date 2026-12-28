import React from 'react';
import { View, TouchableOpacity, StyleSheet } from 'react-native';
import { Text } from '../ui/Text';
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme, spacing, MIN_TAP_TARGET } from '../../theme';
import type { Recipe } from '@skylite/shared';
import { RecipeImage } from '../recipes/RecipeImage';
import { FavoriteButton } from '../recipes/FavoriteButton';
import { isFavorite } from '../../lib/recipe-ideas/favorite';
import { AiMark, isAiRecipe } from '../recipe-ideas/AiMark';
import { AI_MARK } from '../../lib/recipe-ideas/check-text';

interface RecipeManagerRowProps {
  recipe: Recipe;
  onOpen: (recipe: Recipe) => void;
  onToggleFavorite: (recipe: Recipe) => void;
  onEdit: (recipe: Recipe) => void;
  onDelete: (recipe: Recipe) => void;
}

/**
 * One row of the All recipes manager: tap the body to open the recipe, with the
 * heart and explicit Edit and Delete buttons (44pt). Not used by the meal picker,
 * which only chooses a recipe (RecipeCard).
 */
function RecipeManagerRowComponent({ recipe, onOpen, onToggleFavorite, onEdit, onDelete }: RecipeManagerRowProps) {
  const { accent, colors } = useAppTheme();
  const tags = recipe.tags ?? [];

  return (
    <View style={[styles.row, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <TouchableOpacity
        style={styles.body}
        onPress={() => onOpen(recipe)}
        accessibilityRole="button"
        accessibilityLabel={isAiRecipe(recipe) ? `Open recipe: ${recipe.title}. ${AI_MARK}` : `Open recipe: ${recipe.title}`}
        activeOpacity={0.7}
      >
        <RecipeImage
          value={recipe.image_url}
          style={[styles.thumb, { backgroundColor: colors.surfaceSecondary }]}
          label={`Photo of ${recipe.title}`}
        />
        <View style={styles.text}>
        <Text style={[styles.title, { color: colors.textPrimary }]} numberOfLines={2}>
          {recipe.title}
        </Text>
        <AiMark recipe={recipe} />
        {recipe.description ? (
          <Text style={[styles.description, { color: colors.textSecondary }]} numberOfLines={2}>
            {recipe.description}
          </Text>
        ) : null}
        {tags.length > 0 ? (
          <Text style={[styles.tags, { color: accent }]} numberOfLines={1}>
            {tags.join(', ')}
          </Text>
        ) : null}
        </View>
      </TouchableOpacity>
      <FavoriteButton
        favorite={isFavorite(recipe.tags)}
        onPress={() => onToggleFavorite(recipe)}
        label={`Favorite: ${recipe.title}`}
      />
      <TouchableOpacity
        style={styles.action}
        onPress={() => onEdit(recipe)}
        accessibilityRole="button"
        accessibilityLabel={`Edit recipe: ${recipe.title}`}
      >
        <Ionicons name="create-outline" size={22} color={accent} />
      </TouchableOpacity>
      <TouchableOpacity
        style={styles.action}
        onPress={() => onDelete(recipe)}
        accessibilityRole="button"
        accessibilityLabel={`Delete recipe: ${recipe.title}`}
      >
        <Ionicons name="trash-outline" size={22} color={colors.danger} />
      </TouchableOpacity>
    </View>
  );
}

export const RecipeManagerRow = React.memo(RecipeManagerRowComponent);

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 12,
    marginVertical: spacing.xs + 2,
    paddingRight: spacing.xs,
    minHeight: 64,
  },
  body: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: MIN_TAP_TARGET,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
  },
  text: {
    flex: 1,
    justifyContent: 'center',
  },
  thumb: {
    width: 56,
    height: 56,
    borderRadius: 8,
  },
  title: {
    fontSize: 16,
    fontWeight: '600',
  },
  description: {
    fontSize: 14,
    marginTop: 4,
  },
  tags: {
    fontSize: 12,
    marginTop: 6,
  },
  action: {
    width: MIN_TAP_TARGET,
    height: MIN_TAP_TARGET,
    justifyContent: 'center',
    alignItems: 'center',
  },
});
