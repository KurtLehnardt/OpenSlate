import { describe, expect, it } from 'vitest'
import { dietWarningText, recipeDietProblem } from './diet-check'

const recipe = (title: string, ingredients: unknown, tags: string[] = []) => ({ id: 'r', title, ingredients: ingredients as never, tags })
const prefs = (dietary_restrictions: unknown, extra: Record<string, unknown> = {}) => ({ meal_preferences: { dietary_restrictions }, ...extra })

describe('recipeDietProblem (a recipe put in the plan by hand)', () => {
  it('names the problem for a restriction in meal_preferences', () => {
    expect(recipeDietProblem(recipe('Toast', ['2 tbsp butter']), prefs(['dairy-free']))).toContain('dairy')
    expect(recipeDietProblem(recipe('Roast', ['1 lb chicken']), prefs(['vegetarian']))).toBe('Not vegetarian')
    expect(recipeDietProblem(recipe('Bake', [{ item: 'almond flour', quantity: '1', unit: 'cup' }]), prefs(['nut-free']))).toContain('almond')
  })

  it('is null when nothing is restricted or the recipe fits', () => {
    expect(recipeDietProblem(recipe('Toast', ['2 tbsp butter']), {})).toBeNull()
    expect(recipeDietProblem(recipe('Toast', ['2 tbsp butter']), null)).toBeNull()
    expect(recipeDietProblem(recipe('Rice', ['1 cup rice']), prefs(['vegan', 'dairy-free']))).toBeNull()
  })

  it('also checks the household leave-out list', () => {
    const settings = { meal_plan: { exclude_ingredients: ['peanut'] } }
    expect(recipeDietProblem(recipe('Noodles', ['1 tbsp peanut butter']), settings)).toContain('peanut')
  })

  it('reads the web app keys, and never throws on malformed settings or recipes', () => {
    expect(recipeDietProblem(recipe('Toast', ['2 tbsp butter']), { meal_dietary_restrictions: ['dairy-free'] })).toContain('dairy')
    for (const bad of ['nope', 7, [], { meal_preferences: 'x' }, prefs('dairy-free'), prefs([null, 5, {}])]) {
      expect(() => recipeDietProblem(recipe('Toast', ['2 tbsp butter']), bad)).not.toThrow()
    }
    expect(() => recipeDietProblem(recipe('Odd', null), prefs(['vegan']))).not.toThrow()
    expect(() => recipeDietProblem({ id: 'x', title: null as never, ingredients: [] as never, tags: null as never }, prefs(['vegan']))).not.toThrow()
  })

  it('the confirmation names the recipe and the problem and says to check labels', () => {
    const text = dietWarningText('Toast', 'Possibly contains dairy ("2 tbsp butter")')
    expect(text).toContain('Toast: Possibly contains dairy')
    expect(text).toContain('check labels')
    expect(text.endsWith('Add it anyway?')).toBe(true)
  })
})
