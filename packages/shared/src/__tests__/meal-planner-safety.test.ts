import { describe, it, expect } from 'vitest'
import {
  ALLERGEN_ALIASES,
  EXCLUSION_SYNONYMS,
  NON_MEAL_TAGS,
  TAG_IMPLICATIONS,
  normalizeTag,
  planMeals,
  type PlanInput,
  type PlanSlot,
  type PlannerRecipe,
} from '../meal-planner'

const WEEK = { startDate: '2026-12-07', endDate: '2026-12-13' }

function input(recipes: PlannerRecipe[], over: Partial<PlanInput> = {}): PlanInput {
  return { recipes, pantry: [], ...WEEK, slots: ['dinner'], householdSize: 4, seed: 's', constraints: { noRepeatDays: 0 }, ...over }
}

const one = (lines: string[], title = 'Test dish'): PlannerRecipe => ({ id: 'r', title, ingredients: lines, tags: ['dinner'] })

/** True when the recipe is removed by excluding the given terms. */
function isExcluded(terms: string[], lines: string[], title?: string): boolean {
  const plan = planMeals(input([one(lines, title)], { constraints: { noRepeatDays: 0, excludeIngredients: terms } }))
  const out = plan.excluded.some((e) => e.recipeId === 'r' && e.code === 'ingredient_excluded')
  if (out) expect(plan.slots.every((s) => s.source === 'empty')).toBe(true)
  else expect(plan.slots.every((s) => s.recipeId === 'r')).toBe(true)
  return out
}

describe('excluded ingredients: the reviewed bypasses', () => {
  it.each([
    [['peanut'], '2 tbsp vegetable oil or peanut oil'],
    [['peanut'], '1 tbsp oil (peanut or canola)'],
    [['peanut'], '1 tbsp oil, peanut or canola'],
    [['margarine'], '2 tbsp butter or margarine'],
    [['cilantro'], '1/4 cup coriander leaves'],
    [['coriander'], '1/4 cup chopped fresh cilantro'],
    [['garbanzo'], '1 can chickpeas, drained'],
    [['chickpea'], '1 can garbanzo beans'],
    [['green onion'], '2 scallions, sliced'],
    [['scallion'], '2 green onions'],
    [['prawn'], '8 oz shrimp'],
    [['eggplant'], '1 aubergine'],
  ])('%j is caught in "%s"', (terms, line) => {
    expect(isExcluded(terms, [line])).toBe(true)
  })

  it('gives a reason the UI can show, and lists the recipe', () => {
    const plan = planMeals(input([one(['1 tbsp oil (peanut or canola)'])], { constraints: { excludeIngredients: ['peanut'] } }))
    expect(plan.excluded).toEqual([{ recipeId: 'r', code: 'ingredient_excluded', reason: 'Possibly contains peanut ("1 tbsp oil (peanut or canola)")' }])
    expect(plan.slots[0].reasons[0].text).toMatch(/possibly containing an excluded ingredient/)
  })
})

describe('excluded ingredients: allergen table', () => {
  it.each<[string, string[], string, boolean]>([
    // peanut
    ['peanut', ['peanut'], '1/4 cup roasted peanuts', true],
    ['peanut', ['peanut'], '2 tbsp creamy peanut butter', true],
    ['peanut', ['peanut'], '1 tsp groundnut oil', true],
    ['peanut', ['peanut'], '1 tsp arachis oil', true],
    ['peanut', ['peanut'], '1 cup granola (may contain peanuts)', true],
    ['peanut', ['peanut'], '1 tbsp sunflower oil', false],
    // other nuts
    ['nut', ['nut'], '1/2 cup mixed nuts', true],
    ['nut', ['nut'], '1/2 tsp ground nutmeg', false],
    ['almond', ['almonds'], '1/2 cup sliced almonds', true],
    ['almond', ['almond'], '1 cup almond milk', true],
    // sesame
    ['sesame', ['sesame'], '2 tbsp tahini', true],
    ['sesame', ['sesame'], '1 tbsp toasted sesame seeds', true],
    ['sesame', ['sesame'], '1 tsp sesame oil', true],
    ['sesame', ['sesame'], '1 tsp olive oil', false],
    // dairy
    ['dairy', ['dairy'], '1 cup whole milk', true],
    ['dairy', ['dairy'], '2 tbsp ghee', true],
    ['dairy', ['dairy'], '1/2 cup grated parmesan', true],
    ['dairy', ['dairy'], '1 cup buttermilk', true],
    ['dairy', ['dairy'], '1 scoop whey protein', true],
    ['dairy', ['dairy'], '1 cup yoghurt', true],
    ['dairy', ['dairy'], '1 tsp ground cumin', false],
    ['dairy', ['dairy'], '2 tbsp coconut oil', false],
    // gluten
    ['gluten', ['gluten'], '2 cups all-purpose flour', true],
    ['gluten', ['gluten'], '8 oz spaghetti', true],
    ['gluten', ['gluten'], '3 tbsp soy sauce', true],
    ['gluten', ['gluten'], '1/2 cup pearl barley', true],
    ['gluten', ['gluten'], '4 slices sourdough bread', true],
    ['gluten', ['gluten'], '1 cup white rice', false],
    // egg
    ['egg', ['egg'], '3 large eggs', true],
    ['egg', ['egg'], '2 tbsp mayonnaise', true],
    ['egg', ['egg'], '1 eggplant', false],
    ['egg', ['eggs'], '1 egg yolk', true],
    // shellfish
    ['shellfish', ['shellfish'], '1 lb shrimp, peeled', true],
    ['shellfish', ['shellfish'], '8 oz lump crab meat', true],
    ['shellfish', ['shellfish'], '12 sea scallops', true],
    ['shellfish', ['shellfish'], '1 lobster tail', true],
    ['shellfish', ['shellfish'], '1 lb cod fillets', false],
  ])('%s: "%s" in "%s" excluded = %s', (_name, terms, line, expected) => {
    expect(isExcluded(terms, [line])).toBe(expected)
  })

  it('exports an explicit alias map, and nothing else expands terms', () => {
    expect(ALLERGEN_ALIASES.peanut).toEqual(expect.arrayContaining(['groundnut', 'arachis']))
    expect(ALLERGEN_ALIASES.sesame).toContain('tahini')
    expect(ALLERGEN_ALIASES.dairy).toEqual(expect.arrayContaining(['milk', 'butter', 'cream', 'cheese', 'yogurt', 'ghee', 'whey']))
    expect(ALLERGEN_ALIASES.gluten).toEqual(expect.arrayContaining(['wheat', 'flour', 'barley', 'rye', 'bread', 'pasta', 'soy sauce']))
    expect(ALLERGEN_ALIASES.egg).toContain('mayonnaise')
    expect(ALLERGEN_ALIASES.shellfish).toEqual(expect.arrayContaining(['shrimp', 'prawn', 'crab', 'lobster', 'scallop']))
    expect(EXCLUSION_SYNONYMS.coriander).toContain('cilantro')
    // "tahini" excludes only through sesame, never by itself being treated as sesame the other way round.
    expect(isExcluded(['tahini'], ['1 tbsp sesame seeds'])).toBe(false)
  })

  it('"peanut" never excludes a recipe without it, and "egg" never excludes eggplant', () => {
    expect(isExcluded(['peanut'], ['1 lb chicken thighs', '2 cups rice', '1 tbsp soy sauce'])).toBe(false)
    expect(isExcluded(['egg'], ['2 eggplants, sliced'])).toBe(false)
  })

  it('scans the title, optional lines and notes', () => {
    expect(isExcluded(['peanut'], ['1 cup noodles'], 'Peanut noodles')).toBe(true)
    expect(isExcluded(['peanut'], ['1 cup noodles', 'chopped peanuts, optional'])).toBe(true)
    expect(isExcluded(['peanut'], ['1 cup noodles, topped with crushed peanuts'])).toBe(true)
  })

  it('treats a very long line as a possible hit rather than skipping it', () => {
    expect(isExcluded(['peanut'], [`1 cup rice ${'x '.repeat(2000)}peanut`])).toBe(true)
  })

  it('terms named like object keys do not break anything', () => {
    expect(() => isExcluded(['constructor', '__proto__', 'toString'], ['1 cup rice'])).not.toThrow()
  })

  it('blank terms are ignored', () => {
    expect(isExcluded(['', '   '], ['1 cup rice'])).toBe(false)
  })
})

describe('non-meal recipes', () => {
  const dish = (id: string, tags: string[]): PlannerRecipe => ({ id, title: id, ingredients: ['1 cup flour'], tags })
  const planFor = (recipes: PlannerRecipe[], slots: PlanSlot[]) => planMeals(input(recipes, { slots }))

  it.each([['Dessert'], ['dessert'], ['DESSERTS'], ['Side'], ['sides'], ['Side Dish'], ['side_dish'], ['Drink'], ['drinks'], ['Beverage']])(
    'a recipe tagged only %s is never planned for lunch or dinner',
    (tag) => {
      const p = planFor([dish('x', [tag])], ['lunch', 'dinner'])
      expect(p.slots.every((s) => s.source === 'empty')).toBe(true)
      expect(p.slots[0].reasons[0].text).toMatch(/not for (lunch|dinner)/)
    },
  )

  it('other tags beside a non-meal tag do not make it a meal', () => {
    const p = planFor([dish('x', ['Dessert', 'vegetarian', 'quick'])], ['lunch', 'dinner'])
    expect(p.slots.every((s) => s.source === 'empty')).toBe(true)
  })

  it('is not planned for a snack either, unless tagged snack', () => {
    expect(planFor([dish('x', ['dessert'])], ['snack']).slots.every((s) => s.source === 'empty')).toBe(true)
    expect(planFor([dish('x', ['dessert', 'snack'])], ['snack']).slots.every((s) => s.recipeId === 'x')).toBe(true)
  })

  it('an explicit meal tag wins: dessert plus dinner fits dinner, breakfast plus dessert fits breakfast', () => {
    expect(planFor([dish('x', ['Dessert', 'Dinner'])], ['dinner']).slots.every((s) => s.recipeId === 'x')).toBe(true)
    const b = planFor([dish('x', ['breakfast', 'dessert'])], ['breakfast', 'dinner'])
    expect(b.slots.filter((s) => s.slot === 'breakfast').every((s) => s.recipeId === 'x')).toBe(true)
    expect(b.slots.filter((s) => s.slot === 'dinner').every((s) => s.source === 'empty')).toBe(true)
  })

  it('real meals are still chosen over them', () => {
    const p = planFor([dish('cake', ['dessert']), dish('stew', ['dinner']), dish('plain', [])], ['dinner'])
    expect(new Set(p.slots.map((s) => s.recipeId))).toEqual(new Set(['stew', 'plain']))
  })

  it('enforceSlotFit false lets them in', () => {
    const p = planMeals(input([dish('x', ['dessert'])], { options: { enforceSlotFit: false } }))
    expect(p.slots.every((s) => s.recipeId === 'x')).toBe(true)
  })

  it('exports the tag list', () => {
    expect([...NON_MEAL_TAGS]).toEqual(expect.arrayContaining(['dessert', 'side', 'drink']))
  })
})

describe('tags', () => {
  it.each([
    ['Gluten Free', 'gluten-free'],
    ['gluten_free', 'gluten-free'],
    ['  GLUTEN--free ', 'gluten-free'],
    ['Comfort   food', 'comfort-food'],
    ['-_ x _-', 'x'],
    ['', ''],
  ])('normalizeTag(%j) = %j', (tag, expected) => {
    expect(normalizeTag(tag)).toBe(expected)
  })

  it('folds separators when matching include and exclude tags', () => {
    const r = (id: string, tags: string[]): PlannerRecipe => ({ id, title: id, ingredients: ['1 egg'], tags: ['dinner', ...tags] })
    const recipes = [r('a', ['Gluten Free']), r('b', ['gluten_free']), r('c', ['dairy'])]
    const inc = planMeals(input(recipes, { constraints: { noRepeatDays: 0, includeTags: ['gluten-free'] } }))
    expect(new Set(inc.slots.map((s) => s.recipeId))).toEqual(new Set(['a', 'b']))
    const exc = planMeals(input(recipes, { constraints: { noRepeatDays: 0, excludeTags: ['GLUTEN FREE'] } }))
    expect(new Set(exc.slots.map((s) => s.recipeId))).toEqual(new Set(['c']))
  })

  it('vegan implies vegetarian and dairy-free', () => {
    expect(TAG_IMPLICATIONS.vegan).toEqual(['vegetarian', 'dairy-free'])
    const recipes: PlannerRecipe[] = [
      { id: 'v', title: 'v', ingredients: ['1 egg'], tags: ['dinner', 'vegan'] },
      { id: 'w', title: 'w', ingredients: ['1 egg'], tags: ['dinner', 'vegetarian'] },
    ]
    const veg = planMeals(input(recipes, { constraints: { noRepeatDays: 0, includeTags: ['vegetarian'] } }))
    expect(new Set(veg.slots.map((s) => s.recipeId))).toEqual(new Set(['v', 'w']))
    const dairyFree = planMeals(input(recipes, { constraints: { noRepeatDays: 0, includeTags: ['dairy-free'] } }))
    expect(new Set(dairyFree.slots.map((s) => s.recipeId))).toEqual(new Set(['v']))
    const noVeg = planMeals(input(recipes, { constraints: { noRepeatDays: 0, excludeTags: ['vegetarian'] } }))
    expect(noVeg.slots.every((s) => s.source === 'empty')).toBe(true)
    // It does not run the other way.
    const vegan = planMeals(input(recipes, { constraints: { noRepeatDays: 0, includeTags: ['vegan'] } }))
    expect(new Set(vegan.slots.map((s) => s.recipeId))).toEqual(new Set(['v']))
  })
})
