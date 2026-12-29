import { describe, it, expect } from 'vitest'
import {
  ALLERGEN_ALIASES,
  ALLERGEN_SAFE_FORMS,
  allergenGroup,
  createSuggestCache,
  EXCLUSION_SYNONYMS,
  NON_MEAL_TAGS,
  TAG_IMPLICATIONS,
  normalizeTag,
  planMeals,
  suggestMeals,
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

describe('text from entries that could not be read', () => {
  const dish: PlannerRecipe = { ...one(['1 cup rice']), unreadText: ['peanut butter', '1 lb chicken'] }
  const plan = (constraints: PlanInput['constraints']) => planMeals(input([dish], { constraints: { noRepeatDays: 0, ...constraints } }))

  it('is held against the foods to leave out and the diets', () => {
    expect(plan({ excludeIngredients: ['peanut'] }).excluded).toEqual([{ recipeId: 'r', code: 'ingredient_excluded', reason: 'Possibly contains peanut ("peanut butter")' }])
    expect(plan({ dietaryRestrictions: ['vegetarian'] }).excluded).toMatchObject([{ code: 'dietary_restriction', reason: 'Not vegetarian' }])
    expect(plan({ dietaryRestrictions: ['halal'], excludeIngredients: ['egg'] }).excluded).toMatchObject([{ code: 'include_tags' }])
    expect(plan({ excludeIngredients: ['egg'] }).excluded).toEqual([])
  })

  it('is no ingredient: it is not missing and not on the shopping list', () => {
    const made = plan({})
    expect(made.shoppingList.map((i) => i.key)).toEqual(['rice'])
    expect(made).toEqual(planMeals(input([one(['1 cup rice'])], { constraints: { noRepeatDays: 0 } })))
  })

  it('makes a kept result new when only this text changed', () => {
    const cache = createSuggestCache()
    const ideas = (recipe: PlannerRecipe) =>
      suggestMeals({ recipes: [recipe], pantry: [], today: '2026-12-07', slot: 'dinner', constraints: { excludeIngredients: ['peanut'] } }, cache).ideas.length
    expect(ideas(one(['1 cup rice']))).toBe(1)
    expect(ideas(dish)).toBe(0)
    expect(ideas(one(['1 cup rice']))).toBe(1)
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

  it.each([['Dessert'], ['dessert'], ['DESSERTS'], ['Side'], ['sides'], ['Side Dish'], ['side_dish'], ['Drink'], ['drinks'], ['Beverage'], ['Appetizer'], ['Sauce'], ['Dip'], ['Condiment'], ['Smoothie'], ['Cocktail'], ['Starter'], ['appetizers'], ['dips'], ['Smoothies']])(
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

  it.each([['Smoothie', 'Breakfast'], ['Starter', 'Dinner'], ['Dip', 'Snack'], ['Cocktail', 'Lunch'], ['sauce', 'dinner']])(
    'an explicit slot tag wins: %s plus %s',
    (nonMeal, slotTag) => {
      const slot = slotTag.toLowerCase() as PlanSlot
      const p = planFor([dish('x', [nonMeal, slotTag])], [slot])
      expect(p.slots.every((s) => s.recipeId === 'x')).toBe(true)
      const other = (['breakfast', 'lunch', 'dinner', 'snack'] as PlanSlot[]).find((o) => o !== slot)!
      expect(planFor([dish('x', [nonMeal, slotTag])], [other]).slots.every((s) => s.source === 'empty')).toBe(true)
    },
  )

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

// ---------------------------------------------------------------------------
// Held-out allergen lines. Every pair is a literal string written by hand; none is derived
// from ALLERGEN_ALIASES, so a gap in the table shows up here.

const MUST_EXCLUDE: Array<[string, string]> = [
  // peanut
  ['peanut', '1/4 cup dry roasted peanuts'],
  ['peanut', '2 tbsp natural peanut butter'],
  ['peanut', '1 tsp groundnut oil'],
  ['peanut', '1 tbsp arachis oil'],
  ['peanut', '1 cup chopped salted peanuts, for garnish'],
  ['peanut', '2 tbsp oil (peanut or sesame)'],
  // sesame
  ['sesame', '1/2 cup hummus'],
  ['sesame', "1 tbsp za'atar"],
  ['sesame', '1 tbsp zaatar seasoning'],
  ['sesame', '4 oz halva'],
  ['sesame', '1 tsp gomasio'],
  ['sesame', '1 tbsp toasted sesame oil'],
  ['sesame', '2 tbsp tahini paste'],
  ['sesame', '1 tbsp sesame seeds'],
  // dairy
  ['dairy', '1 cup half-and-half'],
  ['dairy', '1/2 cup crème fraîche'],
  ['dairy', '1/2 cup creme fraiche'],
  ['dairy', '8 oz mascarpone'],
  ['dairy', '1/4 cup grated pecorino'],
  ['dairy', '1 cup whole milk ricotta'],
  ['dairy', '8 oz fresh mozzarella'],
  ['dairy', '1 cup shredded sharp cheddar'],
  ['dairy', '4 oz crumbled feta'],
  ['dairy', '4 oz brie'],
  ['dairy', '1 cup sour cream'],
  ['dairy', '1 cup vanilla custard'],
  ['dairy', '2 scoops ice cream'],
  ['dairy', '1 cup plain kefir'],
  ['dairy', '8 oz paneer, cubed'],
  ['dairy', '1 scoop casein protein powder'],
  ['dairy', '1 tsp lactose'],
  ['dairy', '2 tbsp butter or margarine'],
  ['dairy', '1 cup almond milk or regular milk'],
  ['dairy', '1 cup milk'],
  ['dairy', '1 tbsp ghee'],
  ['dairy', '1 cup greek yoghurt'],
  // gluten
  ['gluten', '12 oz penne'],
  ['gluten', '1/2 cup panko'],
  ['gluten', '1 lb pizza dough'],
  ['gluten', '1 cup croutons'],
  ['gluten', '2 pieces naan'],
  ['gluten', '4 pita breads'],
  ['gluten', '4 flour tortillas'],
  ['gluten', '1 cup couscous'],
  ['gluten', '1 cup bulgur'],
  ['gluten', '1/2 cup semolina'],
  ['gluten', '8 oz seitan'],
  ['gluten', '1 cup farro'],
  ['gluten', '2 cups spelt'],
  ['gluten', '1 cup fresh breadcrumbs'],
  ['gluten', '1 cup crushed crackers'],
  ['gluten', '4 buttermilk biscuits'],
  ['gluten', '1 box cake mix'],
  ['gluten', '1 sheet puff pastry'],
  ['gluten', '6 sheets phyllo'],
  ['gluten', '6 sheets filo pastry'],
  ['gluten', '8 oz wheat noodles'],
  ['gluten', '2 packs ramen'],
  ['gluten', '8 oz udon'],
  ['gluten', '1 cup orzo'],
  ['gluten', '9 lasagna sheets'],
  ['gluten', '2 cups elbow macaroni'],
  ['gluten', '8 oz fettuccine'],
  ['gluten', '8 oz linguine'],
  ['gluten', '12 oz rigatoni'],
  ['gluten', '1 lb cheese ravioli'],
  ['gluten', '1 lb potato gnocchi'],
  ['gluten', '2 tbsp malt vinegar'],
  ['gluten', '1 cup beer'],
  ['gluten', '3 tbsp soy sauce'],
  ['gluten', '1 cup gluten-free pasta or regular pasta'],
  // egg
  ['egg', '2 tbsp mayo'],
  ['egg', '1/2 cup garlic aioli'],
  ['egg', '3 egg whites, for meringue'],
  ['egg', '1/2 cup hollandaise sauce'],
  ['egg', '1 cup custard'],
  ['egg', '2 tbsp mayonnaise'],
  ['egg', '2 large eggs'],
  // shellfish
  ['shellfish', '1 lb crayfish tails'],
  ['shellfish', '4 langoustines'],
  ['shellfish', '1 lb scampi'],
  ['shellfish', '1 lb crawfish'],
  ['shellfish', '2 lb mussels'],
  ['shellfish', '1 dozen clams'],
  ['shellfish', '12 oysters'],
  ['shellfish', '1 lb squid rings'],
  ['shellfish', '1 lb calamari'],
  ['shellfish', '1 octopus tentacle'],
  ['shellfish', '1 lb king prawns'],
  ['shellfish', '8 sea scallops'],
  // tree nut
  ['tree nut', '1/2 cup sliced almonds'],
  ['tree nut', '1/2 cup cashews'],
  ['tree nut', '1 cup chopped walnuts'],
  ['tree nut', '1/2 cup pecans'],
  ['tree nut', '1/4 cup pistachios'],
  ['tree nut', '1/4 cup toasted hazelnuts'],
  ['tree nut', '1/2 cup macadamia nuts'],
  ['tree nut', '1/4 cup brazil nuts'],
  ['tree nut', '2 tbsp pine nuts'],
  ['tree nut', '1/4 cup praline'],
  ['tree nut', '4 oz marzipan'],
  ['tree nut', '2 tbsp nutella'],
  ['tree nut', '1/2 cup frangipane'],
  ['tree nut', '1/4 cup basil pesto'],
  ['tree nut', '1 cup mixed nuts'],
  ['tree nuts', '1/2 cup walnut pieces'],
  ['nuts', '1/2 cup pecan halves'],
  // fish
  ['fish', '2 salmon fillets'],
  ['fish', '1 can tuna'],
  ['fish', '1 lb cod'],
  ['fish', '4 anchovy fillets'],
  ['fish', '1 can sardines'],
  ['fish', '2 tilapia fillets'],
  ['fish', '2 halibut steaks'],
  ['fish', '2 trout'],
  ['fish', '2 mackerel fillets'],
  ['fish', '1 lb haddock'],
  ['fish', '1 tbsp fish sauce'],
  ['fish', '1 tsp worcestershire sauce'],
  // soy
  ['soy', '3 tbsp soy sauce'],
  ['soy', '14 oz firm tofu'],
  ['soy', '1 cup shelled edamame'],
  ['soy', '2 tbsp white miso paste'],
  ['soy', '8 oz tempeh'],
  ['soy', '2 tbsp tamari'],
  ['soy', '1 cup cooked soybeans'],
  ['soy', '3 tbsp gluten-free soy sauce'],
  ['soy', '1 cup soy milk'],
  ['soya', '1 block tofu'],
  ['lactose', '1 cup whole milk'],
  ['lactose', '2 tbsp unsalted butter'],
  // other names for a group
  ['milk', '1/2 cup whipping cream'],
  ['wheat', '2 cups pastry flour'],
]

const MUST_STAY: Array<[string, string]> = [
  ['dairy', '1 cup oat milk'],
  ['dairy', '1 cup unsweetened almond milk'],
  ['dairy', '1 can coconut milk'],
  ['dairy', '1 cup soy milk'],
  ['dairy', '1 cup rice milk'],
  ['dairy', '1 cup dairy-free cheese shreds'],
  ['dairy', '2 tbsp dairy free butter'],
  ['dairy', '1/2 cup coconut cream'],
  ['dairy', '2 tbsp almond butter'],
  ['dairy', '2 tbsp peanut butter'],
  ['dairy', '1/2 tsp cream of tartar'],
  ['dairy', '1 cup milk-free chocolate chips'],
  ['gluten', '8 oz gluten-free pasta'],
  ['gluten', '8 oz rice noodles'],
  ['gluten', '1 cup gluten free all-purpose flour'],
  ['gluten', '8 corn tortillas'],
  ['gluten', '1 cup almond flour'],
  ['gluten', '1 lb gluten-free spaghetti'],
  ['gluten', '8 oz pasta, gluten-free'],
  ['gluten', '2 cups chickpea flour'],
  ['peanut', '1/2 cup peanut-free granola'],
  ['egg', '2 tbsp egg-free mayo'],
  ['tree nut', '1 cup nut-free granola'],
  ['sesame', '1 tsp sesame-free seasoning'],
  ['soy', '1 cup oat milk'],
  ['soy', '1 tbsp coconut aminos'],
  ['soy', '2 tbsp soy-free sauce'],
  ['fish', '1 tsp fish-free seasoning'],
  ['shellfish', '2 cups vegetable broth'],
  ['milk', '1 cup oat milk'],
  ['lactose', '1 cup lactose-free milk'],
  ['lactose', '1 cup dairy-free yogurt'],
]

describe('held-out allergen lines (hand-written, not derived from the table)', () => {
  it('has the sizes the review asked for', () => {
    expect(MUST_EXCLUDE.length).toBeGreaterThanOrEqual(60)
    expect(MUST_STAY.length).toBeGreaterThanOrEqual(20)
    const groups = new Set(MUST_EXCLUDE.map(([term]) => term))
    for (const g of ['peanut', 'sesame', 'dairy', 'gluten', 'egg', 'shellfish', 'tree nut', 'fish', 'soy']) expect(groups.has(g)).toBe(true)
  })

  it.each(MUST_EXCLUDE)('excluding "%s" removes a recipe with "%s"', (term, line) => {
    expect(isExcluded([term], [line])).toBe(true)
  })

  it.each(MUST_STAY)('excluding "%s" keeps a recipe with "%s"', (term, line) => {
    expect(isExcluded([term], [line])).toBe(false)
  })

  it('every group in the table is covered by the held-out lines', () => {
    const covered = new Set(MUST_EXCLUDE.map(([term]) => allergenGroup(term)))
    for (const name of Object.keys(ALLERGEN_ALIASES)) expect(covered.has(allergenGroup(name))).toBe(true)
  })

  it('every alias in the table is excluded when written as a plain line', () => {
    for (const [group, aliases] of Object.entries(ALLERGEN_ALIASES)) {
      for (const alias of aliases) {
        expect(isExcluded([group], [`1 cup ${alias}`]), `${group}: ${alias}`).toBe(true)
      }
    }
  })

  it('an explicit alternative that names the allergen is still excluded, whatever else is safe', () => {
    expect(isExcluded(['dairy'], ['2 tbsp dairy-free butter or butter'])).toBe(true)
    expect(isExcluded(['gluten'], ['8 oz gluten-free pasta and 1 cup flour'])).toBe(true)
    expect(isExcluded(['gluten'], ['8 oz gluten-free pasta and 1 cup rice'])).toBe(false)
    expect(isExcluded(['dairy'], ['1 cup oat milk, 2 tbsp butter'])).toBe(true)
    expect(isExcluded(['gluten'], ['1 cup flour (gluten free)'])).toBe(false)
    expect(isExcluded(['soy'], ['3 tbsp gluten-free soy sauce'])).toBe(true)
    expect(isExcluded(['gluten'], ['3 tbsp gluten-free soy sauce'])).toBe(false)
  })

  it('titles are read with the same safe forms', () => {
    expect(isExcluded(['gluten'], ['1 cup rice'], 'Gluten-free pasta bake')).toBe(false)
    expect(isExcluded(['gluten'], ['1 cup rice'], 'Pasta bake')).toBe(true)
    expect(isExcluded(['dairy'], ['1 cup rice'], 'Oat milk porridge')).toBe(false)
  })

  it('group names that are not group names expand nothing', () => {
    expect(isExcluded(['hummus'], ['1 tbsp tahini'])).toBe(false)
    expect(isExcluded(['cake'], ['1 cup flour'])).toBe(false)
  })

  it('exports the safe forms', () => {
    expect(Object.keys(ALLERGEN_SAFE_FORMS)).toEqual(expect.arrayContaining(['dairy', 'gluten', 'peanut', 'egg']))
    expect(allergenGroup('milk')).toBe('dairy')
    expect(allergenGroup('Tree Nuts')).toBe('tree nut')
    expect(allergenGroup('flour')).toBeUndefined()
  })
})
