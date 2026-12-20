/**
 * Ingredient parsing, normalisation and unit conversion for meal planning,
 * pantry matching and grocery lists. Pure TypeScript: no React Native, DOM
 * or Node imports, so the web app and the Expo app share it.
 */
export type {
  CanonicalUnit,
  CountUnit,
  Measure,
  ParsedIngredient,
  ParseOptions,
  UnitFamily,
  VolumeUnit,
  WeightUnit,
} from './types'
export {
  parseIngredientLine,
  parseRecipeIngredient,
  isSectionHeader,
  ingredientMatchKey,
  ingredientKey,
  pantryCoversIngredient,
  formatIngredient,
  MAX_LINE_LENGTH,
  type IngredientInput,
} from './parse'
export {
  ingredientStorageKey,
  normalizeIngredientName,
  singularizeWord,
  INGREDIENT_KEY_VERSION,
  MAX_NAME_LENGTH,
} from './normalize'
export {
  canonicalUnit,
  unitFamily,
  convertQuantity,
  mergeQuantities,
  addMeasure,
  formatQuantity,
  formatUnit,
} from './units'
