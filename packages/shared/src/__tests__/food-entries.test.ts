import { describe, expect, it } from 'vitest'
import { checkGeneratedRecipe, planMeals, suggestMeals, unknownFoods, type FoodConstraints } from '../meal-planner'
import { createAnalyzer } from '../meal-planner/analyze'
import { foodRules, whyLeftOut } from '../meal-planner/eligibility'
import { readFoodEntry } from '../meal-planner/food-entries'
import { DISHES, FOODS, MIXED_PRODUCTS, QUALIFIERS } from '../meal-planner/foods'
import { KINDS_OF } from '../meal-planner/more-names'
import { PLAIN } from './fixtures/generated-recipe-traps'
import { LEFT_OUT, TOLD } from './fixtures/typed-food-entries'
import { perfBudget } from './perf-budget'

const analyzer = createAnalyzer([])
const plannerLeavesOut = (rules: FoodConstraints, line: string) => {
  const recipe = { id: 'r', title: 'Supper', ingredients: ['1 lb carrots', line] }
  return whyLeftOut('r', recipe, analyzer.analyzeRecipe(recipe), foodRules(rules), analyzer) !== null
}
const checkRejects = (rules: FoodConstraints, line: string) => {
  const got = checkGeneratedRecipe({ ...PLAIN, ingredients: [...PLAIN.ingredients, line] }, rules)
  return !got.ok && got.problem.code === 'left_out'
}

describe('what a family means with a food to leave out', () => {
  it.each<[string, string[], string[]]>([
    ['nuts', ['1 cup peanut butter', '1 cup peanuts', '1 cup almonds', '1 cup walnuts'], ['1/2 tsp nutmeg', '1 cup sunflower seeds']],
    ['Nuts', ['1 cup peanuts', '1 cup pecans'], ['1 cup rice']],
    ['tree nuts', ['1 cup almonds'], ['1 cup peanuts']],
    ['peanut allergy', ['1 cup peanuts'], ['1 cup almonds']],
    ['allergic to peanuts', ['1 cup peanuts'], ['1 cup almonds']],
    ['milk products', ['1 cup butter', '1 cup cheddar'], ['1 cup coconut milk']],
    ['no dairy please', ['1 cup butter'], ['1 cup rice']],
    ['peanuts, eggs', ['1 cup peanuts', '2 eggs'], ['1 cup rice']],
    ['peanuts and eggs', ['1 cup peanuts', '2 eggs'], ['1 cup rice']],
    ['eggs/milk', ['2 eggs', '1 cup butter'], ['1 cup rice']],
    ['seafood', ['1 lb salmon', '1 lb shrimp'], ['1 cup rice']],
    ['Erdnüsse', ['1 cup peanuts'], ['1 cup almonds']],
    ['lactose', ['1 cup milk'], ['1 cup lactose-free milk']],
    ['mushrooms', ['1 cup mushrooms'], ['1 cup rice']],
    ['fish and chips', ['1 lb fish and chips'], ['1 lb salmon']],
  ])('%s', (entry, out, kept) => {
    const rules = { excludeIngredients: [entry] }
    for (const line of out) expect([line, plannerLeavesOut(rules, line), checkRejects(rules, line)]).toEqual([line, true, true])
    for (const line of kept) expect([line, plannerLeavesOut(rules, line), checkRejects(rules, line)]).toEqual([line, false, false])
  })

  it('keeps the family’s own word for the message', () => {
    expect(readFoodEntry('Nuts').terms).toEqual([{ name: 'Nuts', shown: 'Nuts' }, { name: 'tree nut', shown: 'Nuts' }, { name: 'peanut', shown: 'Nuts' }])
    expect(readFoodEntry('peanuts, eggs').terms.slice(1)).toEqual([{ name: 'peanut', shown: 'peanut' }, { name: 'egg', shown: 'egg' }])
  })

  it('finds the parts that no list knows', () => {
    expect(readFoodEntry('peanuts, blorf').unknown).toEqual(['blorf'])
    expect(readFoodEntry('meat').unknown).toEqual(['meat'])
    expect(readFoodEntry('E numbers').unknown).toEqual(['E numbers'])
    for (const known of ['peanuts', 'red onions', 'nuts', 'peanut allergy', 'Eggs and milk', 'cilantro', 'soy sauce']) expect([known, readFoodEntry(known).unknown]).toEqual([known, []])
  })
})

/** A real plan with one recipe for each line: the lines that are planned, and whether the family is told anything. */
function plan(entry: string, lines: readonly string[]): { planned: string[]; told: boolean } {
  const ask = (line: string) => suggestMeals({ recipes: [{ id: 'r', title: 'Supper', ingredients: ['1 lb carrots', line], tags: [] }], pantry: [], today: '2027-01-04', slot: 'dinner', constraints: { excludeIngredients: [entry] } } as unknown as Parameters<typeof suggestMeals>[0])
  return { planned: lines.filter((l) => ask(l).ideas.length > 0), told: ask('1 zucchini').warnings.length > 0 }
}

describe('an entry is left out, or the family is told', () => {
  it.each(LEFT_OUT)('%j is left out', (entry, out, kept) => {
    expect(plan(entry, out)).toEqual({ planned: [], told: false })
    expect(plan(entry, kept).planned).toEqual(kept)
  })

  it.each(TOLD)('%j is told', (entry, kept) => {
    expect(plan(entry, kept)).toEqual({ planned: kept, told: true })
  })

  it('leaves out every food that the lists know, when it is typed as it is', () => {
    const quiet = [...FOODS, ...MIXED_PRODUCTS, ...DISHES].filter((name) => unknownFoods([name]).length === 0 && !plannerLeavesOut({ excludeIngredients: [name] }, `1 cup ${name}`))
    expect(quiet).toEqual([])
  })

  it('says nothing about a word in front of an allergen only when the allergen is left out, or when it is another product', () => {
    const lines: Array<[string, string]> = [['eggs', '2 eggs'], ['milk', '1 cup milk'], ['peanuts', '1 cup peanuts'], ['fish', '1 lb cod'], ['shrimp', '1 lb shrimp'], ['walnuts', '1 cup walnuts'], ['nuts', '1 cup pecans'], ['wheat', '1 cup flour'], ['cheese', '1 cup cheddar']]
    const words = [...QUALIFIERS, 'aged', 'blorf', 'imported', 'oily', 'processed', 'spicy', 'favorite', 'cheap', 'leftover']
    const quiet = lines.flatMap(([food, line]) => words.map((w) => `${w} ${food}`).filter((e) => unknownFoods([e]).length === 0 && !plannerLeavesOut({ excludeIngredients: [e] }, line)))
    expect(quiet.sort()).toEqual(['american cheese', 'blue cheese', 'shredded wheat', 'smoked shrimp', 'smoked walnuts', 'soy cheese', 'soy milk', 'swiss cheese', 'vegan cheese', 'vegan milk', 'whole wheat'])
  })

  it('tells about a food behind a word that is a kind only', () => {
    for (const entry of ['blue cheese, hard cheese', 'milk, processed meat', 'eggs (or blorf)']) expect([entry, unknownFoods([entry]).length]).toEqual([entry, 1])
  })

  it('looks for the words of an entry that it does not know without the words around them', () => {
    expect(plannerLeavesOut({ excludeIngredients: ['no blorf please'] }, '1 cup blorf')).toBe(true)
    // "Cooked" alone is no food: a cooked rice is not what this family means.
    expect(plannerLeavesOut({ excludeIngredients: ['eggs, raw or cooked'] }, '1 cup cooked rice')).toBe(false)
  })

  it('says nothing about an entry without a sign in it', () => {
    expect(unknownFoods(['', '  '])).toEqual([])
    expect(unknownFoods(['?!', 'no food please'])).toEqual(['?!', 'no food please'])
  })

  it('knows no food from the names that every object has', () => {
    for (const entry of ['constructor', '__proto__', 'hot constructor', 'toString nuts']) expect([entry, unknownFoods([entry])]).toEqual([entry, [entry]])
  })

  it('stays quick with a long entry', () => {
    const start = performance.now()
    for (const word of ['nut ', 'milk eggs ', '1. ', 'raw ', '( ', 'not ']) readFoodEntry(word.repeat(5000))
    expect(performance.now() - start).toBeLessThan(perfBudget(5000))
  })
})

describe('a food that recipes name by its kinds', () => {
  const lost = (food: string, lines: readonly string[]) => lines.filter((l) => plannerLeavesOut({ excludeIngredients: [food] }, l))

  it.each(Object.entries(KINDS_OF))('%s: leaves out each kind, in the planner and in the check', (food, { names }) => {
    expect(names.filter((n) => !plannerLeavesOut({ excludeIngredients: [food] }, `1 cup ${n}`))).toEqual([])
    expect(names.filter((n) => !checkRejects({ excludeIngredients: [food] }, `1 cup ${n}`))).toEqual([])
  })

  it.each(Object.entries(KINDS_OF))('%s: an exception allows nothing that holds the name of the food', (food, { except, notAfter }) => {
    const lines = [...except, ...[...(notAfter ?? [])].map((w) => `${w} ${food}`)].map((n) => `1 cup ${n}`)
    expect(lost(food, lines)).toEqual(lines.filter((l) => l.split(' ').includes(food)))
    expect(lost(food, except.map((e) => `1 cup ${e} and ${food}`))).toHaveLength(except.length)
  })

  it.each<[string, string[]]>([
    ['pork', ['6 slices turkey bacon', '1 lb chicken sausage', '1 lb chicken apple sausage', '1 lb turkey Italian sausage', '4 oz beef salami', '1 cup vegan ham', '8 hot dog buns', '1 lb ground beef', '1 lb hamburger', '1 packet gelatin']],
    ['beef', ['1 lb tuna steaks', '1 cauliflower steak', '2 pork steaks', '2 tbsp steak sauce', '4 hamburger buns', '1 lb turkey pastrami']],
    ['corn', ['1 lb corned beef', '1 tsp peppercorns', '1 lb popcorn shrimp', '1 Cornish hen', '1 cup cauliflower grits', '8 flour tortillas']],
    ['celery', ['1 carrot', '1 celebration cake']],
    ['cheese', ['1 cup vegan mozzarella', '1 lb romano beans', '1 cup edamame', '1 bunch swiss chard']],
    ['pasta', ['1 spaghetti squash', '1 cup spaghetti sauce', '1 cup rice', '1 cup rice noodles']],
  ])('%s: a good recipe stays', (food, lines) => {
    expect(lost(food, lines)).toEqual([])
  })

  it('a stand-in hides nothing beside it', () => {
    expect(lost('pork', ['6 slices turkey bacon or bacon', '1 lb turkey, 6 slices bacon', '1 lb chicken breast with bacon', '1 cup vegan ham and ham'])).toHaveLength(4)
    expect(lost('cheese', ['1 cup vegan cheese', '1 cup vegan mozzarella and feta'])).toHaveLength(2)
  })
})

describe('lactose-free with a choice', () => {
  it('is left out for lactose, and what is lactose-free without a choice is not', () => {
    const lactose = { excludeIngredients: ['lactose'] }
    for (const line of ['2 tbsp butter, lactose-free or regular', '2 tbsp butter (lactose-free or regular)', '2 tbsp butter, lactose-free/regular', '1 cup regular or lactose-free milk', '1 cup lactose-free or whole milk']) expect([line, plannerLeavesOut(lactose, line), checkRejects(lactose, line)]).toEqual([line, true, true])
    for (const line of ['1 cup lactose-free milk', '1 cup milk, lactose-free', '1 cup milk (lactose-free)']) expect([line, plannerLeavesOut(lactose, line)]).toEqual([line, false])
    // The groups of the first rules read a choice as they always did.
    expect(plannerLeavesOut({ excludeIngredients: ['gluten'] }, '1 cup pasta, gluten-free or regular')).toBe(false)
  })
})

describe('an entry that names no food the app knows', () => {
  const rules = { excludeIngredients: ['blorf', 'peanut'], dietaryRestrictions: ['pescatarian'] }

  it('is said by the check of a generated recipe', () => {
    expect(checkGeneratedRecipe(PLAIN, rules)).toMatchObject({ ok: true, mustConfirm: true, notEnforced: ['blorf'], unconfirmed: ['pescatarian'], rules: { leaveOut: ['blorf', 'peanut'], diets: ['pescatarian'] } })
    expect(checkGeneratedRecipe(PLAIN, { excludeIngredients: ['peanut'] })).toMatchObject({ notEnforced: [] })
  })

  it('is warned about by the planner, as an unknown diet is', () => {
    const { warnings } = planMeals({ recipes: [{ id: 'a', title: 'Carrots', ingredients: ['1 lb carrots'] }], pantry: [], householdSize: 4, startDate: '2026-01-05', endDate: '2026-01-05', slots: ['dinner'], constraints: rules, seed: 1 } as unknown as Parameters<typeof planMeals>[0])
    expect(warnings.filter((w) => w.code === 'invalid_input').map((w) => w.message)).toEqual([
      'Unknown dietary restriction "pescatarian" ignored.',
      '"blorf" is not a food this app knows. Only recipes with exactly this name are left out.',
    ])
  })

  it('still leaves out a recipe that has exactly this name', () => {
    expect(plannerLeavesOut(rules, '1 cup blorf')).toBe(true)
    expect(checkRejects(rules, '1 cup blorf')).toBe(true)
  })
})
