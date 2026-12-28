import { describe, expect, it } from 'vitest'
import { checkForm } from './form-check'
import { foodSettings, rulesForCheck } from './food-settings'
import { GOOD_ANSWER } from './testing/fake-writer'

const form = { title: GOOD_ANSWER.title, description: GOOD_ANSWER.description, ingredients: GOOD_ANSWER.ingredients.join('\n'), instructions: GOOD_ANSWER.steps.join('\n') }
const check = (settings: unknown) => checkForm(form, { settings })

describe('foodSettings', () => {
  it('collects the diets, the tags and the foods to leave out, each once', () => {
    expect(rulesForCheck({ meal_plan: { diet: ['Vegetarian'], exclude_ingredients: ['Peanut'], exclude_tags: ['Spicy'] }, meal_preferences: { dietary_restrictions: ['kosher'] } })).toEqual({
      includeTags: ['vegetarian'],
      excludeTags: ['spicy'],
      excludeIngredients: ['peanut'],
      dietaryRestrictions: ['kosher'],
    })
  })

  it.each([[null], [undefined], [{}], [{ meal_plan: null }], [{ meal_plan: {}, meal_preferences: {} }], [{ meal_plan: { exclude_ingredients: [] } }], [{ meal_dietary_restrictions: [] }]])('no rules in %j, so a good recipe passes', (settings) => {
    expect(foodSettings(settings).damaged).toBe(false)
    expect(check(settings)).toMatchObject({ ok: true, mustConfirm: false })
  })

  it.each([
    ['settings that are a text', 'x'], ['settings that are a list', []], ['a plan that is a text', { meal_plan: 'x' }], ['a list that is a text', { meal_plan: { exclude_ingredients: 'peanut' } }],
    ['an entry that is no text', { meal_plan: { exclude_ingredients: ['peanut', 7] } }], ['an entry that is null', { meal_plan: { exclude_ingredients: [null] } }], ['a diet that is an object', { meal_preferences: { dietary_restrictions: [{}] } }],
    ['preferences that are a list', { meal_preferences: ['vegan'] }], ['a tag that is no text', { meal_plan: { diet: [1] } }], ['a tag to skip that is no text', { meal_plan: { exclude_tags: [1] } }],
    ['an older diet that is a number', { meal_dietary_restrictions: [5] }], ['older diets that are a text', { meal_dietary_restrictions: 'nut-free' }], ['older diets that are an object', { meal_dietary_restrictions: {} }],
    ['a damaged older diet beside an own list that names none', { meal_preferences: { dietary_restrictions: ['moon-free'] }, meal_dietary_restrictions: [5] }],
  ])('damaged settings let no generated recipe pass: %s', (_, settings) => {
    expect(foodSettings(settings).damaged).toBe(true)
    expect(() => rulesForCheck(settings)).toThrow()
    expect(check(settings)).toEqual({ ok: false, problem: { code: 'failed' } })
  })

  it('what can be read of a damaged list still counts for the suggestions', () => {
    expect(foodSettings({ meal_plan: { exclude_ingredients: ['peanut', 7] } }).constraints.excludeIngredients).toEqual(['peanut'])
    expect(foodSettings({ meal_plan: { exclude_ingredients: 'peanut' } }).constraints.excludeIngredients).toEqual(['peanut'])
    expect(foodSettings({ meal_dietary_restrictions: ['nut-free', 5] }).constraints.dietaryRestrictions).toEqual(['nut-free'])
  })

  it('a diet that nobody knows is handed on and shown, from both places', () => {
    for (const settings of [{ meal_dietary_restrictions: ['peanut-free'] }, { meal_preferences: { dietary_restrictions: ['peanut-free'] } }]) {
      expect(foodSettings(settings)).toMatchObject({ damaged: false, constraints: { dietaryRestrictions: ['peanut-free'] } })
      expect(check(settings)).toMatchObject({ ok: true, mustConfirm: true, unconfirmed: ['peanut-free'], rules: { diets: ['peanut-free'] } })
    }
  })

  it('the own list wins over the older one, also when it is empty', () => {
    const diets = (own: unknown, older: unknown) => foodSettings({ meal_preferences: { dietary_restrictions: own }, meal_dietary_restrictions: older }).constraints.dietaryRestrictions
    expect(diets([], ['nut-free'])).toEqual([])
    expect(diets(['vegan'], ['nut-free'])).toEqual(['vegan'])
    expect(diets(undefined, ['nut-free'])).toEqual(['nut-free'])
    expect(diets(['moon-free'], ['nut-free'])).toEqual(['nut-free', 'moon-free'])
    expect(foodSettings({ meal_preferences: { dietary_restrictions: ['vegan'] }, meal_dietary_restrictions: [5] }).damaged).toBe(false)
  })

  it('takes a name that is too long for the settings screen, and more than 100 names', () => {
    const long = `${'very '.repeat(20)}rare spinach`
    expect(foodSettings({ meal_plan: { exclude_ingredients: [long] } }).constraints.excludeIngredients).toContain(long)
    const many = [...Array.from({ length: 100 }, (_, i) => `food${i}`), 'spinach']
    expect(check({ meal_plan: { exclude_ingredients: many } })).toMatchObject({ ok: false, problem: { code: 'left_out', what: 'spinach' } })
  })
})
