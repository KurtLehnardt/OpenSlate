/**
 * State of the "review before saving" screen for an imported recipe.
 *
 * Pure reducer plus selectors, so the behaviour (nothing is saved until the user
 * saves, re-parse replaces the fields, tags are toggled and added) is unit
 * tested without React. The screen only dispatches actions.
 */
import {
  COMMON_RECIPE_TAGS,
  isDietaryTag,
  parseRecipeText,
  splitIngredientLine,
  suggestTags,
  type SplitIngredient,
} from '@skylite/shared'

export const MAX_TAG_LENGTH = 30

/**
 * Stored in recipes.source. The recipes.source check constraint (migration
 * 00006) allows only 'manual', 'ai_generated' and 'imported'.
 */
export const IMPORT_SOURCE = 'imported' as const

export interface ReviewState {
  /** Recognized text, editable. */
  rawText: string
  title: string
  ingredients: string[]
  steps: string[]
  servings: string
  prepTime: string
  cookTime: string
  /** Tags currently selected (display spelling). */
  selectedTags: string[]
  /** Tags added by the user that are not in the common list. */
  addedTags: string[]
  /**
   * Dietary tags (Vegetarian, Vegan, Gluten-free) the parser suggests. They are
   * shown but never pre-selected: the user must check and turn them on.
   */
  dietSuggestions: string[]
  warnings: string[]
  /** The user changed parsed fields by hand since the last parse. */
  edited: boolean
}

export type ReviewAction =
  | { type: 'rawTextChanged'; text: string }
  | { type: 'reparse' }
  | { type: 'setTitle'; value: string }
  | { type: 'setIngredient'; index: number; value: string }
  | { type: 'addIngredient' }
  | { type: 'removeIngredient'; index: number }
  | { type: 'setStep'; index: number; value: string }
  | { type: 'addStep' }
  | { type: 'removeStep'; index: number }
  | { type: 'setMeta'; field: 'servings' | 'prepTime' | 'cookTime'; value: string }
  | { type: 'toggleTag'; tag: string }
  | { type: 'addTag'; tag: string }

function sameTag(a: string, b: string) {
  return a.trim().toLowerCase() === b.trim().toLowerCase()
}

function cleanTag(tag: string) {
  return tag.replace(/[,]+/g, ' ').replace(/\s+/g, ' ').trim()
}

/** Build a fresh review state by parsing recognized text. */
export function initReviewState(rawText: string): ReviewState {
  const parsed = parseRecipeText(rawText)
  const suggested = suggestTags({
    title: parsed.title,
    ingredients: parsed.ingredients,
    steps: parsed.steps,
    prepTime: parsed.prepTime,
    cookTime: parsed.cookTime,
    totalTime: parsed.totalTime,
    truncated: parsed.truncated,
  })
  return {
    rawText,
    title: parsed.title,
    ingredients: parsed.ingredients.length > 0 ? parsed.ingredients : [''],
    steps: parsed.steps.length > 0 ? parsed.steps : [''],
    servings: parsed.servings ?? '',
    prepTime: parsed.prepTime ?? '',
    cookTime: parsed.cookTime ?? '',
    selectedTags: suggested.filter((t) => !isDietaryTag(t)),
    addedTags: [],
    dietSuggestions: suggested.filter(isDietaryTag),
    warnings: parsed.warnings,
    edited: false,
  }
}

export function reviewReducer(state: ReviewState, action: ReviewAction): ReviewState {
  switch (action.type) {
    case 'rawTextChanged':
      return { ...state, rawText: action.text }
    case 'reparse':
      return initReviewState(state.rawText)
    case 'setTitle':
      return { ...state, title: action.value, edited: true }
    case 'setIngredient':
      return {
        ...state,
        ingredients: state.ingredients.map((v, i) => (i === action.index ? action.value : v)),
        edited: true,
      }
    case 'addIngredient':
      return { ...state, ingredients: [...state.ingredients, ''], edited: true }
    case 'removeIngredient': {
      const next = state.ingredients.filter((_, i) => i !== action.index)
      return { ...state, ingredients: next.length > 0 ? next : [''], edited: true }
    }
    case 'setStep':
      return {
        ...state,
        steps: state.steps.map((v, i) => (i === action.index ? action.value : v)),
        edited: true,
      }
    case 'addStep':
      return { ...state, steps: [...state.steps, ''], edited: true }
    case 'removeStep': {
      const next = state.steps.filter((_, i) => i !== action.index)
      return { ...state, steps: next.length > 0 ? next : [''], edited: true }
    }
    case 'setMeta':
      return { ...state, [action.field]: action.value, edited: true }
    case 'toggleTag': {
      const isSelected = state.selectedTags.some((t) => sameTag(t, action.tag))
      return {
        ...state,
        selectedTags: isSelected
          ? state.selectedTags.filter((t) => !sameTag(t, action.tag))
          : [...state.selectedTags, action.tag],
      }
    }
    case 'addTag': {
      const tag = cleanTag(action.tag).slice(0, MAX_TAG_LENGTH)
      if (!tag) return state
      const existingChip = availableTags(state).find((t) => sameTag(t, tag))
      const display = existingChip ?? tag
      const alreadySelected = state.selectedTags.some((t) => sameTag(t, display))
      return {
        ...state,
        selectedTags: alreadySelected ? state.selectedTags : [...state.selectedTags, display],
        addedTags: existingChip ? state.addedTags : [...state.addedTags, tag],
      }
    }
    default:
      return state
  }
}

/** Chips to show: the common tags, then user-added ones, then any other selected tag. */
export function availableTags(state: Pick<ReviewState, 'selectedTags' | 'addedTags'>): string[] {
  const out: string[] = [...COMMON_RECIPE_TAGS]
  for (const t of [...state.addedTags, ...state.selectedTags]) {
    if (!out.some((o) => sameTag(o, t))) out.push(t)
  }
  return out
}

/** A dietary tag the parser suggested but that is still off. */
export function isDietSuggestion(state: Pick<ReviewState, 'dietSuggestions'>, tag: string): boolean {
  return state.dietSuggestions.some((t) => sameTag(t, tag))
}

export function isTagSelected(state: Pick<ReviewState, 'selectedTags'>, tag: string): boolean {
  return state.selectedTags.some((t) => sameTag(t, tag))
}

export function canSave(state: ReviewState): boolean {
  return state.title.trim().length > 0 && state.ingredients.some((i) => i.trim().length > 0)
}

export interface RecipeSaveFields {
  title: string
  description: string
  ingredients: SplitIngredient[]
  instructions: string[]
  tags: string[]
}

/** The multipart body the existing createRecipe server action takes. */
export function buildCreateRecipeFormData(householdId: string, fields: RecipeSaveFields): FormData {
  const fd = new FormData()
  fd.set('householdId', householdId)
  fd.set('title', fields.title)
  fd.set('description', fields.description)
  fd.set('ingredients', JSON.stringify(fields.ingredients))
  fd.set('instructions', JSON.stringify(fields.instructions))
  fd.set('tags', fields.tags.join(','))
  fd.set('source', IMPORT_SOURCE)
  return fd
}

/** The fields the existing create-recipe action takes. */
export function buildSaveFields(state: ReviewState): RecipeSaveFields {
  const facts = [
    state.servings.trim() && `Serves ${state.servings.trim()}`,
    state.prepTime.trim() && `Prep ${state.prepTime.trim()}`,
    state.cookTime.trim() && `Cook ${state.cookTime.trim()}`,
  ].filter(Boolean) as string[]
  return {
    title: state.title.trim(),
    description: facts.join(' · '),
    ingredients: state.ingredients.map((l) => l.trim()).filter(Boolean).map(splitIngredientLine),
    instructions: state.steps.map((s) => s.trim()).filter(Boolean),
    tags: state.selectedTags,
  }
}
