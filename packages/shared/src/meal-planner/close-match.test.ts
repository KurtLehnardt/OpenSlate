import { describe, expect, it } from 'vitest'
import { createCloseMatch, isCloseMatch } from './close-match'
import { suggestMeals } from './suggest'

describe('close matches (docs/specs/recipe-ideas.md 5.2)', () => {
  it.each([
    ['chicken', 'chicken thighs'],
    ['Chicken', 'boneless skinless chicken breasts'],
    ['cheese', 'cheddar cheese'],
    ['tomatoes', 'diced tomatoes'],
    ['coconut milk', 'light coconut milk'],
    ['peanut butter', 'crunchy peanut butter'],
    ['soy sauce', 'dark soy sauce'],
    ['chicken broth', 'low-sodium chicken broth'],
    ['cream', 'heavy cream'],
  ])('"%s" is close to "%s"', (chosen, ingredient) => {
    expect(isCloseMatch(chosen, ingredient)).toBe(true)
  })

  it.each([
    ['chicken', 'chicken broth'],
    ['chicken', 'chicken stock'],
    ['tomato', 'tomato paste'],
    ['soy', 'soy sauce'],
    ['garlic', 'garlic powder'],
    ['rice', 'rice vinegar'],
    ['maple', 'maple syrup'],
    ['potato', 'potato starch'],
    ['corn', 'corn flour'],
    ['olive', 'olive oil'],
    ['lemon', 'lemon juice'],
    ['vanilla', 'vanilla extract'],
    ['sesame', 'sesame seeds'],
    ['milk', 'coconut milk'],
    ['milk', 'unsweetened almond milk'],
    ['coconut', 'coconut milk'],
    ['butter', 'peanut butter'],
    ['butter', 'apple butter'],
    ['cream', 'coconut cream'],
    ['cream', 'cream of coconut'],
    ['almond milk', 'coconut almond milk'], // the coconut was not said
    ['chicken thighs', 'chicken'],
    ['egg', 'eggplant'],
    ['', 'salt'],
    ['salt', ''],
  ])('"%s" is not close to "%s"', (chosen, ingredient) => {
    expect(isCloseMatch(chosen, ingredient)).toBe(false)
    expect(createCloseMatch()(chosen, ingredient)).toBe(false)
  })

  it('answers the same from kept words', () => {
    const match = createCloseMatch()
    for (let i = 0; i < 2; i++) {
      expect(match('chicken', 'chicken thighs')).toBe(true)
      expect(match('milk', 'coconut milk')).toBe(false)
      expect(match('coconut milk', 'coconut milk')).toBe(true)
    }
  })

  it('counts half in the suggestions and never as on hand', () => {
    const result = suggestMeals({
      recipes: [{ id: 'a', title: 'Skillet', ingredients: ['2 chicken thighs', '1 cup rice'], tags: [] }],
      pantry: [],
      today: '2026-10-14',
      constraints: {},
      chosen: ['chicken'],
      closeMatch: createCloseMatch(),
    })
    const [idea] = result.ideas
    expect(idea.parts.chosen).toBe(1)
    expect(idea.closeMatches).toEqual([{ chosen: 'chicken', ingredient: 'chicken thighs' }])
    expect(idea.stock).toEqual({ have: 0, total: 2 })
    expect(idea.missing).toContain('chicken thighs')
  })

  it('never decides an allergy', () => {
    const result = suggestMeals({
      recipes: [{ id: 'a', title: 'Curry', ingredients: ['1 cup coconut milk', '2 tbsp peanut butter'], tags: [] }],
      pantry: [],
      today: '2026-10-14',
      constraints: { excludeIngredients: ['peanut'] },
      chosen: ['coconut milk'],
      closeMatch: createCloseMatch(),
    })
    expect(result.ideas).toEqual([])
    expect(result.empty).toBe('food_settings')
  })
})

describe('any meal', () => {
  const input = {
    recipes: [
      { id: 'a', title: 'Pancakes', ingredients: ['2 eggs'], tags: ['breakfast'] },
      { id: 'b', title: 'Custard', ingredients: ['4 eggs'], tags: ['dessert'] },
      { id: 'c', title: 'Aioli', ingredients: ['1 egg'], tags: ['dairy-free'] },
    ],
    pantry: [],
    today: '2026-10-14',
    constraints: { excludeIngredients: [] },
    chosen: ['eggs'],
  }

  it('keeps breakfasts and desserts that the dinner list leaves out', () => {
    expect(suggestMeals(input).ideas.map((i) => i.recipeId)).toEqual(['c'])
    expect(suggestMeals({ ...input, anyMeal: true }).ideas.map((i) => i.recipeId).sort()).toEqual(['a', 'b', 'c'])
  })

  it('still leaves out what the family may not eat', () => {
    const result = suggestMeals({ ...input, anyMeal: true, constraints: { excludeIngredients: ['egg'] } })
    expect(result.ideas).toEqual([])
  })
})
