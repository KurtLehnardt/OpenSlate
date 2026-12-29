import { describe, expect, it } from 'vitest'
import { createSuggestCache, type PlannerRecipe } from '@skylite/shared'
import { checkRecipe, chosenFoods, dietProblems, hasFoodRules, rulesForCheck, storedFoodRules } from './food-check'
import { checkForm } from './form-check'
import { GOOD_ANSWER } from './testing/fake-writer'

const recipe = (more: Partial<PlannerRecipe> = {}): PlannerRecipe => ({ id: 'r', title: 'Noodles', ingredients: ['8 oz noodles', '1 tbsp peanut butter'], tags: [], ...more })
const DAY = '2026-12-01'
const nutFree = storedFoodRules({ meal_preferences: { dietary_restrictions: ['nut-free'] } })

describe('checkRecipe', () => {
  it('allows what the food settings and the meal allow', () => {
    expect(checkRecipe(recipe(), 'dinner', DAY, {})).toEqual({ refused: null })
    expect(checkRecipe(recipe({ ingredients: [] }), 'dinner', DAY, nutFree)).toEqual({ refused: null })
  })

  it('tells a recipe for another meal from one that the family may not eat, which comes first', () => {
    expect(checkRecipe(recipe({ tags: ['Breakfast'] }), 'dinner', DAY, {}).refused).toBe('other_meal')
    expect(checkRecipe(recipe(), 'dinner', DAY, nutFree).refused).toBe('unsuitable')
    expect(checkRecipe(recipe({ tags: ['Breakfast'] }), 'dinner', DAY, nutFree).refused).toBe('unsuitable')
  })

  it('refuses when the engine fails, and when the recipe cannot be read', () => {
    expect(checkRecipe(recipe(), 'dinner', 'no day', {})).toEqual({ refused: 'unchecked', error: expect.stringContaining('real YYYY-MM-DD') })
    expect(checkRecipe(recipe(), 'dinner', DAY, { get excludeIngredients(): never { throw new Error('unreadable') } })).toEqual({ refused: 'unchecked', error: expect.stringContaining('unreadable') })
    expect(checkRecipe(recipe({ id: '' }), 'dinner', DAY, {})).toEqual({ refused: 'unchecked', error: 'no result' })
  })

  it('does not keep a yes for other ingredients or other settings', () => {
    const cache = createSuggestCache()
    expect(checkRecipe(recipe({ ingredients: ['8 oz noodles'] }), 'dinner', DAY, nutFree, cache).refused).toBeNull()
    expect(checkRecipe(recipe(), 'dinner', DAY, nutFree, cache).refused).toBe('unsuitable')
    expect(checkRecipe(recipe(), 'dinner', DAY, {}, cache).refused).toBeNull()
    expect(checkRecipe(recipe(), 'dinner', DAY, { excludeIngredients: ['noodles'] }, cache).refused).toBe('unsuitable')
  })
})

describe('dietProblems', () => {
  const of = (dietary_restrictions: unknown) => dietProblems(storedFoodRules({ meal_preferences: { dietary_restrictions } }).dietaryRestrictions)

  it('names each stored diet for which nothing is enforced', () => {
    expect(of(['nut-free', 'vegan'])).toEqual([])
    expect(of(undefined)).toEqual([])
    expect(of(['nut-free', 'low-fodmap'])).toEqual(['Unknown dietary restriction "low-fodmap" ignored.'])
    expect(of({ nuts: true })).toEqual([expect.stringContaining('is not a list')])
  })

  it('names each food to leave out that the app does not know', () => {
    const foods = (exclude_ingredients: unknown) => dietProblems([], storedFoodRules({ meal_plan: { exclude_ingredients } }).excludeIngredients)
    expect(foods(['peanut', 'red onions', 'nuts'])).toEqual([])
    expect(foods(['peanut', 'blorf'])).toEqual(['"blorf" is not a food this app knows. Only recipes with exactly this name are left out.'])
    expect(foods(['peanut', 7])).toEqual([expect.stringContaining('"7" is not a food')])
    expect(foods({ nuts: true })).toEqual([expect.stringContaining('is not a food')])
  })

  it('says so when the diets cannot be read at all', () => {
    const list = new Proxy([], { get: () => { throw new Error('unreadable') } })
    expect(dietProblems(list)).toEqual(['The food settings could not be read.'])
  })
})

describe('hasFoodRules', () => {
  it('is true for any of the four lists, and for something that is no list', () => {
    expect(hasFoodRules(storedFoodRules({}))).toBe(false)
    expect(hasFoodRules({})).toBe(false)
    for (const key of ['includeTags', 'excludeTags', 'excludeIngredients', 'dietaryRestrictions']) expect(hasFoodRules({ [key]: ['x'] })).toBe(true)
    expect(hasFoodRules({ dietaryRestrictions: { nuts: true } as never })).toBe(true)
  })
})

describe('storedFoodRules: an entry that the settings screens pass over still counts', () => {
  it('collects the diets, the tags and the foods to leave out, each once', () => {
    expect(storedFoodRules({ meal_plan: { diet: ['Vegetarian'], exclude_ingredients: ['Peanut', 'peanut '], exclude_tags: ['Spicy'] }, meal_preferences: { dietary_restrictions: ['kosher'] } })).toEqual({
      includeTags: ['vegetarian'],
      excludeTags: ['spicy'],
      excludeIngredients: ['peanut'],
      dietaryRestrictions: ['kosher'],
    })
    expect(storedFoodRules(null)).toEqual({ includeTags: [], excludeTags: [], excludeIngredients: [], dietaryRestrictions: [] })
  })

  it('a name that is too long for the screen, more than 100 names, and a bare text', () => {
    const long = `${'very '.repeat(20)}rare spinach`
    expect(storedFoodRules({ meal_plan: { exclude_ingredients: [long] } }).excludeIngredients).toEqual([long])
    const many = [...Array.from({ length: 100 }, (_, i) => `food${i}`), 'spinach']
    expect(storedFoodRules({ meal_plan: { exclude_ingredients: many } }).excludeIngredients).toEqual(many)
    expect(storedFoodRules({ meal_plan: { exclude_ingredients: 'peanut' } }).excludeIngredients).toEqual(['peanut'])
    expect(storedFoodRules({ meal_plan: { exclude_ingredients: ['peanut', 7, null, ' '] } }).excludeIngredients).toEqual(['peanut', '7', 'null'])
  })

  it('a tag that is no text is not asked of every recipe', () => {
    expect(storedFoodRules({ meal_plan: { diet: [1, 'vegan'], exclude_tags: [{}] } })).toMatchObject({ includeTags: ['vegan'], excludeTags: [] })
  })

  it('the own diets win over the older ones of the web app, also when the list is empty', () => {
    const diets = (own: unknown, older: unknown) => storedFoodRules({ meal_preferences: { dietary_restrictions: own }, meal_dietary_restrictions: older }).dietaryRestrictions
    expect(diets([], ['nut-free'])).toEqual([])
    expect(diets(['vegan'], ['nut-free'])).toEqual(['vegan'])
    expect(diets(undefined, ['nut-free'])).toEqual(['nut-free'])
    expect(diets(['moon-free'], ['nut-free'])).toEqual(['nut-free', 'moon-free'])
    expect(diets(undefined, ['peanut-free'])).toEqual(['peanut-free'])
    expect(diets(undefined, [5])).toEqual(['5'])
    expect(storedFoodRules({ meal_preferences: ['vegan'] }).dietaryRestrictions).toEqual(['vegan'])
  })
})

describe('rulesForCheck', () => {
  const form = { title: GOOD_ANSWER.title, description: GOOD_ANSWER.description, ingredients: GOOD_ANSWER.ingredients.join('\n'), instructions: GOOD_ANSWER.steps.join('\n') }
  const check = (settings: unknown) => checkForm(form, { settings })

  it.each([[null], [undefined], [{}], [{ meal_plan: null }], [{ meal_plan: {}, meal_preferences: {} }], [{ meal_plan: { exclude_ingredients: [] } }], [{ meal_dietary_restrictions: [] }]])('no rules in %j, so a good recipe passes', (settings) => {
    expect(check(settings)).toMatchObject({ ok: true, mustConfirm: false })
  })

  it.each([
    ['settings that are a text', 'x'], ['settings that are a list', []], ['a plan that is a text', { meal_plan: 'x' }], ['a list that is a text', { meal_plan: { exclude_ingredients: 'peanut' } }],
    ['an entry that is no text', { meal_plan: { exclude_ingredients: ['peanut', 7] } }], ['an entry that is null', { meal_plan: { exclude_ingredients: [null] } }], ['a diet that is an object', { meal_preferences: { dietary_restrictions: [{}] } }],
    ['preferences that are a list', { meal_preferences: ['vegan'] }], ['a tag that is no text', { meal_plan: { diet: [1] } }], ['a tag to skip that is no text', { meal_plan: { exclude_tags: [1] } }],
    ['an older diet that is a number', { meal_dietary_restrictions: [5] }], ['older diets that are a text', { meal_dietary_restrictions: 'nut-free' }], ['older diets that are an object', { meal_dietary_restrictions: {} }],
    ['a damaged older diet beside an own list that names none', { meal_preferences: { dietary_restrictions: ['moon-free'] }, meal_dietary_restrictions: [5] }],
  ])('damaged settings let no generated recipe pass: %s', (_, settings) => {
    expect(() => rulesForCheck(settings)).toThrow()
    expect(check(settings)).toEqual({ ok: false, problem: { code: 'failed' } })
  })

  it('a damaged older list does not matter once the app has its own', () => {
    expect(check({ meal_preferences: { dietary_restrictions: ['vegetarian'] }, meal_dietary_restrictions: [5] })).toMatchObject({ rules: { diets: ['vegetarian'] } })
  })

  it('a diet that nobody knows is shown, from both places', () => {
    for (const settings of [{ meal_dietary_restrictions: ['peanut-free'] }, { meal_preferences: { dietary_restrictions: ['peanut-free'] } }]) {
      expect(check(settings)).toMatchObject({ ok: true, mustConfirm: true, unconfirmed: ['peanut-free'], rules: { diets: ['peanut-free'] } })
    }
  })
})

describe('chosenFoods', () => {
  it.each([
    [['eggs', 'spinach'], {}, []],
    [['eggs', 'spinach'], { excludeIngredients: ['egg'] }, ['eggs']],
    [['chicken thighs', 'rice', 'cheddar cheese'], { dietaryRestrictions: ['vegan'] }, ['chicken thighs', 'cheddar cheese']],
    // "Only recipes with this tag" is the diet too, as in the check of the recipe.
    [['shrimp', 'rice'], { includeTags: ['vegetarian'] }, ['shrimp']],
    // A tag says nothing about a food, and a name that the check cannot read is the writer's to judge.
    [['eggs', 'rice'], { excludeTags: ['eggs'] }, []],
    [['pan*cake', 'x2y mix'], { excludeIngredients: ['egg'] }, []],
  ])('%j with %j leaves out %j', (chosen, rules, leftOut: string[]) => {
    expect(chosenFoods(chosen, rules)).toEqual({ use: chosen.filter((n) => !leftOut.includes(n)), leftOut })
  })
})
