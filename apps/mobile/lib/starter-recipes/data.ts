/** The set of starter recipes (issue #531), in the order the screen lists them: breakfast and baking first. */
import { BEEF_AND_POULTRY } from './beef-and-poultry'
import { BREAKFAST_AND_BAKING } from './breakfast-and-baking'
import { FISH_AND_VEGETABLES } from './fish-and-vegetables'
import type { StarterRecipe } from './types'

export type { StarterRecipe }

export const STARTER_RECIPES: readonly StarterRecipe[] = [...BREAKFAST_AND_BAKING, ...BEEF_AND_POULTRY, ...FISH_AND_VEGETABLES]
