/**
 * What the Starter recipes screen shows for each recipe and what is selected (issue #531). Pure.
 *
 * It fails closed: when the family's food settings cannot be read or understood, nothing is selected at first, and a
 * recipe that could not be checked is not selected either.
 */
import { createSuggestCache, type FoodConstraints } from '@skylite/shared'
import { checkRecipe, dietProblems, storedFoodRules } from '../recipe-ideas/food-check'
import type { StarterRecipe } from './types'

/** Two titles are one recipe when they differ only in case and in space around them. */
export const titleKey = (title: string): string => title.trim().toLowerCase()

export const UNREADABLE_SETTINGS = "The family's food settings could not be read."
export const UNCHECKED = 'Could not be checked against your food settings.'

export interface Food {
  rules: FoodConstraints
  /** Why the recipes cannot be trusted to have been checked, or null. */
  problem: string | null
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const isTextList = (v: unknown) => Array.isArray(v) && v.every((x) => typeof x === 'string')

/** Whether something is stored where the food rules are read that they would silently skip. */
function unreadable(settings: unknown): boolean {
  if (!isObject(settings)) return true
  const { meal_plan: plan, meal_preferences: preferences } = settings
  if ([plan, preferences].some((v) => v != null && !isObject(v))) return true
  return isObject(plan) && ['diet', 'exclude_ingredients', 'exclude_tags'].some((key) => plan[key] != null && !isTextList(plan[key]))
}

/** `settings` is `households.settings`; pass undefined when the household could not be read. */
export function readFood(settings: unknown): Food {
  try {
    if (unreadable(settings)) return { rules: {}, problem: UNREADABLE_SETTINGS }
    const rules = storedFoodRules(settings)
    const problems = dietProblems(rules.dietaryRestrictions)
    return { rules, problem: problems.length > 0 ? problems.join(' ') : null }
  } catch {
    return { rules: {}, problem: UNREADABLE_SETTINGS }
  }
}

export interface StarterItem {
  recipe: StarterRecipe
  /** A recipe with this title is there already: it cannot be selected. */
  added: boolean
  /** Why the recipe goes against the food settings, or could not be checked. */
  warning: string | null
  /** Selected before the person has touched it. */
  preselected: boolean
  /** What was said about the recipe: a person's choice holds only as long as this stays the same. */
  seen: string
}

export function starterItems(recipes: readonly StarterRecipe[], existingTitles: readonly string[], food: Food): StarterItem[] {
  const have = new Set(existingTitles.map(titleKey))
  const cache = createSuggestCache()
  return recipes.map((recipe) => {
    const added = have.has(titleKey(recipe.title))
    // The meal and the day play no part: only the food rules are asked, and 'other_meal' means they allow it.
    const planner = { id: recipe.title, title: recipe.title, ingredients: [...recipe.ingredients], tags: [...recipe.tags] }
    const { refused, reason } = checkRecipe(planner, 'dinner', '2000-01-01', food.rules, cache)
    const warning = refused === 'unsuitable' ? `Against your food settings: ${reason}` : refused === 'unchecked' ? UNCHECKED : null
    return {
      recipe,
      added,
      warning,
      preselected: !added && warning === null && food.problem === null,
      seen: JSON.stringify([warning, food.problem]),
    }
  })
}

/** What a person ticked or unticked, by title. */
export type Choices = Readonly<Record<string, { checked: boolean; seen: string }>>

/** A recipe that has become unsuitable since it was ticked (a setting arrived by sync) is not selected any more. */
export function isSelected(item: StarterItem, choices: Choices): boolean {
  if (item.added) return false
  const choice = choices[item.recipe.title]
  return choice && choice.seen === item.seen ? choice.checked : item.preselected
}

export const toggle = (item: StarterItem, choices: Choices): Choices =>
  item.added ? choices : { ...choices, [item.recipe.title]: { checked: !isSelected(item, choices), seen: item.seen } }

export const selectedRecipes = (items: readonly StarterItem[], choices: Choices): StarterRecipe[] =>
  items.filter((item) => isSelected(item, choices)).map((item) => item.recipe)

export const countText = (n: number): string => `${n} ${n === 1 ? 'recipe' : 'recipes'}`
export const addLabel = (n: number): string => (n === 0 ? 'Add recipes' : `Add ${countText(n)}`)
