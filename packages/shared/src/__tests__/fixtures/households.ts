import { ALLERGEN_ALIASES, DIETARY_RESTRICTIONS, dayNumber, dayToDate, type PlanInput, type PlannerRecipe } from '../../meal-planner'
import { generatePantry, generateRecipes, RECIPES } from './meal-planner-fixtures'

/** A small deterministic generator, for tests that want many different households. */
export function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}

export function shuffled<T>(list: readonly T[], rnd: () => number): T[] {
  const out = list.slice()
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

const EXTRA_LINES = [
  'For the peanut sauce:', '2 tbsp butter or margarine', '1 cup gluten-free flour', '1/2 cup almond milk', 'mayonnaise, optional', '1 lb shrimp, peeled',
  '2 tbsp fish sauce', 'salt and pepper to taste', '!!!', '', '1 cup water', '2 tbsp olive oil', '1 tbsp tahini (sesame)', 'parsley, for garnish, optional',
  '1/2 cup white wine', '4 slices bacon', '1 cup rice', `1 cup ${'very '.repeat(230)}long line`,
]
const TAGS = ['Halal', 'Kosher', 'keto', 'low-carb', 'Paleo', 'vegan', 'Quick', 'Slow cooker', 'spicy', 'Mexican', 'Italian', 'Favorite']
const GROUPS = Object.keys(ALLERGEN_ALIASES)
const DAY = '2026-12-09'

export interface Household {
  /** Everything the planner needs. */
  plan: PlanInput
  /** The day the household is looked at. */
  today: string
  staples: string[]
}

/** Household number `n`: always the same one. Diets, tags to leave out, allergens, odd lines and duplicates included. */
export function household(n: number): Household {
  const rnd = lcg(n * 7919 + 17)
  const some = <T,>(list: readonly T[], chance: number): T[] => list.filter(() => rnd() < chance)
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(rnd() * list.length)]
  const own = shuffled([...some(RECIPES, 0.4), ...generateRecipes(Math.floor(rnd() * 25), n + 1)], rnd)
  const recipes: PlannerRecipe[] = own.map((r) => ({
    ...r,
    ingredients: [...r.ingredients, ...some(EXTRA_LINES, 0.08)],
    tags: [...(r.tags ?? []), ...some(TAGS, 0.12)],
  }))
  if (recipes.length > 0 && rnd() < 0.1) recipes.push({ ...pick(recipes), title: 'The same id twice' })
  const today = dayNumber(DAY)!
  const day = (from: number, to: number) => dayToDate(today + from + Math.floor(rnd() * (to - from + 1)))
  return {
    today: DAY,
    staples: some(['salt', 'black pepper', 'olive oil', 'butter', 'flour', 'sugar', 'garlic', 'rice'], 0.5),
    plan: {
      recipes,
      pantry: generatePantry(Math.floor(rnd() * 40), n + 3),
      startDate: DAY,
      endDate: dayToDate(today + Math.floor(rnd() * 9)),
      slots: rnd() < 0.7 ? ['dinner'] : ['breakfast', 'lunch', 'dinner', 'snack'],
      householdSize: 4,
      seed: n,
      preferredCuisines: some(['italian', 'Mexican', 'asian'], 0.2),
      constraints: {
        includeTags: some(['vegetarian', 'dinner'], 0.05),
        excludeTags: some(['spicy', 'Slow cooker', 'beef'], 0.15),
        dietaryRestrictions: rnd() < 0.6 ? some(DIETARY_RESTRICTIONS, 0.08) : [pick(DIETARY_RESTRICTIONS)],
        excludeIngredients: [...some(GROUPS, 0.07), ...some(['cilantro', 'mushroom', 'beef', 'pine nuts'], 0.12)],
        excludeRecipeIds: some(recipes, 0.04).map((r) => r.id),
        noRepeatDays: pick([0, 3, 7, 7, 7, 14]),
        maxWeekdayPrepMinutes: rnd() < 0.2 ? 45 : null,
        recentlyEaten: some(recipes, 0.4).map((r) => ({ recipeId: r.id, date: day(-20, -1) })),
        alreadyPlanned: some(recipes, 0.1).map((r) => ({ recipeId: r.id, date: day(0, 7), slot: 'dinner' as const })),
      },
    },
  }
}
