/**
 * Deterministic meal planner (meal planning P2). Pure TypeScript: no React
 * Native, DOM, Node, database, network or AI. See README.md.
 */
export { planMeals, DEFAULT_WEIGHTS, DEFAULT_NO_REPEAT_DAYS, NON_VARIETY_TAGS, PLANNER_VERSION } from './planner'
export {
  createSuggestCache,
  startSuggestMeals,
  suggestionDay,
  suggestMeals,
  MAX_KEPT_LINES,
  MAX_KEPT_NAMES,
  MIN_IDEAS,
  MIN_PANTRY_ITEMS,
  SUGGEST_POINTS,
  TOMORROW_MINUTE,
  TOO_LATE_MINUTE,
  type EmptyReason,
  type LeftOutRecipe,
  type RecipeUse,
  type SuggestCache,
  type SuggestInput,
  type SuggestJob,
  type SuggestParts,
  type SuggestResult,
  type Suggestion,
} from './suggest'
export { createCloseMatch, isCloseMatch } from './close-match'
export { ideaSentences, toBuyText, type ReasonFacts, type Sentence, type SentenceCode } from './reasons'
export { type FoodConstraints, type VersionedRecipe } from './eligibility'
export { unknownFoodText, unknownFoods } from './food-entries'
export { DIETARY_RESTRICTIONS, dietaryRules, dietBreaker, ketoBreaker, isDietaryRestriction, type DietaryRestriction, type DietaryRules } from './dietary'
export { dietaryProblem } from './check'
export {
  checkGeneratedRecipe,
  MAX_GENERATED_INGREDIENTS,
  MAX_GENERATED_LINE,
  MAX_GENERATED_STEPS,
  MAX_GENERATED_TITLE,
  MIN_GENERATED_INGREDIENTS,
  type AiRecipe,
  namedRules,
  type NamedRules,
  type RecipeCheck,
  type RecipeCheckOptions,
  type RecipeProblem,
  type ReviewItem,
} from './recipe-check'
export { type RemovedAdvice } from './recipe-advice'
export { buildShoppingList, type ShoppingSource } from './shopping'
export { shoppingSources, type CoverageRequest } from './coverage'
export { createRng, hashString, keyedRandom, seedToInt } from './rng'
export { dateRange, dayNumber, dayToDate, isWeekday, MAX_PLAN_DAYS } from './dates'
export {
  ALLERGEN_ALIASES,
  ALLERGEN_SAFE_FORMS,
  allergenGroup,
  EXCLUSION_SYNONYMS,
  NON_MAIN_INGREDIENTS,
  NON_MEAL_TAGS,
  PASTA_SHAPES,
  NOT_FRESH_WORDS,
  PERISHABLE_CATEGORIES,
  TAG_IMPLICATIONS,
  createAnalyzer,
  createParseCache,
  normalizeTag,
  type ParseCache,
} from './analyze'
export { PLAN_SLOTS } from './types'
export type {
  CoverageLine,
  CoveredLine,
  DateString,
  EatenMeal,
  ExcludedRecipe,
  MealPlan,
  PlanInput,
  PlanOptions,
  PlanReason,
  PlannedMeal,
  PlannedSlot,
  PlannerConstraints,
  PlannerPantryItem,
  PlannerRecipe,
  PlanSlot,
  PlanWarning,
  RecipeCoverage,
  ScoreBreakdown,
  ScoreWeights,
  ShoppingItem,
  WarningCode,
} from './types'
