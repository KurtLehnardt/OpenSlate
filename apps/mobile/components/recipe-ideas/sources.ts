/**
 * The other ways to add ingredients, and a new recipe from them (docs/specs/recipe-ideas.md 5.2).
 * "What can I make?" shows one only where `ideaCapabilities` says 'show' and a component is here.
 * `photo` has nobody to read a photo yet (lib/recipe-ideas/photo-reader.ts), so it is shown nowhere.
 */
import type { ComponentType } from 'react';
import type { NamedWriter } from '../../lib/recipe-ideas/capabilities';
import type { KnownNames } from '../../lib/recipe-ideas/chosen';
import { NewRecipe } from './NewRecipe';
import { PhotoSource } from './PhotoSource';
import { SpeakSource } from './SpeakSource';

export interface IngredientSourceProps {
  /** Add ingredient names to the chosen chips. */
  onAdd: (names: readonly string[]) => void;
}

export interface SpeakSourceProps extends IngredientSourceProps {
  /** Names somebody said they don't have. They count for this search only. */
  onMissing: (names: readonly string[]) => void;
  /** The family's own ingredient names. */
  known: KnownNames;
  /** Whether this is the source in use. When another one is chosen, the microphone goes off. */
  selected: boolean;
  onSelect: () => void;
}

export interface PhotoSourceProps extends IngredientSourceProps {
  known: KnownNames;
  chosen: readonly string[];
  /** Names somebody said they don't have. A photo does not overrule them. */
  missing: readonly string[];
  /** Whether this is the source in use. When another one is chosen, the photos are deleted. */
  selected: boolean;
  onSelect: () => void;
}

export interface NewRecipeProps {
  chosen: readonly string[];
  /** Names somebody said they don't have. The recipe should do without them. */
  missing: readonly string[];
  /** Who writes: Apple's model on this device, the provider with the family's own key, or its own address. */
  by: NamedWriter;
}

export const LATER_SOURCES: {
  speak?: ComponentType<SpeakSourceProps>;
  photo?: ComponentType<PhotoSourceProps>;
  newRecipe?: ComponentType<NewRecipeProps>;
} = { speak: SpeakSource, photo: PhotoSource, newRecipe: NewRecipe };
