import { describe, expect, it } from 'vitest'
import { checkGeneratedRecipe, planMeals, type FoodConstraints } from '../meal-planner'
import { createAnalyzer } from '../meal-planner/analyze'
import { foodRules, whyLeftOut } from '../meal-planner/eligibility'
import { readFoodEntry } from '../meal-planner/food-entries'
import { PLAIN } from './fixtures/generated-recipe-traps'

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
