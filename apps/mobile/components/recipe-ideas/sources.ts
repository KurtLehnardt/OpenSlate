/**
 * The other ways to add ingredients, and a new recipe from them (docs/specs/recipe-ideas.md 5.2).
 * "What can I make?" shows one only where `ideaCapabilities` says 'show' and a component is here.
 * PR 8 adds `speak`, PR 9 `photo`, PR 11 `newRecipe`.
 */
import type { ComponentType } from 'react';

export interface IngredientSourceProps {
  /** Add ingredient names to the chosen chips. */
  onAdd: (names: readonly string[]) => void;
}

export const LATER_SOURCES: {
  speak?: ComponentType<IngredientSourceProps>;
  photo?: ComponentType<IngredientSourceProps>;
  newRecipe?: ComponentType<{ chosen: readonly string[] }>;
} = {};
