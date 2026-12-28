import { describe, expect, it } from 'vitest'
import { createSuggestCache, type PlannerRecipe } from '@skylite/shared'
import { checkRecipe, dietProblems, hasFoodRules, storedFoodRules } from './food-check'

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

  it('says so when the diets cannot be read at all', () => {
    const list = new Proxy([], { get: () => { throw new Error('unreadable') } })
    expect(dietProblems(list)).toEqual(['The diets could not be read.'])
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
