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
  ingredientKey,
  formatIngredient,
  type IngredientInput,
} from './parse'
export { normalizeIngredientName, singularizeWord } from './normalize'
export {
  canonicalUnit,
  unitFamily,
  convertQuantity,
  mergeQuantities,
  addMeasure,
  formatQuantity,
  formatUnit,
} from './units'
