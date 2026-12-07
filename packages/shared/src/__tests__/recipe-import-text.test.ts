import { describe, it, expect } from 'vitest'
import { parseRecipeText, durationToMinutes, splitIngredientLine } from '../recipe-import'
import { RECIPE_FIXTURES, DEGENERATE_INPUTS } from './fixtures/recipe-text'

describe('parseRecipeText fixtures', () => {
  it('has at least 15 fixtures', () => {
    expect(RECIPE_FIXTURES.length).toBeGreaterThanOrEqual(15)
  })

  for (const fx of RECIPE_FIXTURES) {
    describe(fx.name, () => {
      const parsed = parseRecipeText(fx.text)

      it('finds the title', () => {
        expect(parsed.title).toBe(fx.expect.title)
      })
      it('finds the ingredients', () => {
        expect(parsed.ingredients).toEqual(fx.expect.ingredients)
      })
      it('finds the steps', () => {
        expect(parsed.steps).toEqual(fx.expect.steps)
      })
      it('finds servings and times', () => {
        expect(parsed.servings).toBe(fx.expect.servings)
        expect(parsed.prepTime).toBe(fx.expect.prepTime)
        expect(parsed.cookTime).toBe(fx.expect.cookTime)
        expect(parsed.totalTime).toBe(fx.expect.totalTime)
      })
      it('reports warnings only when expected', () => {
        if (fx.expect.noWarnings) expect(parsed.warnings).toEqual([])
        for (const w of fx.expect.warnings ?? []) {
          expect(parsed.warnings.join(' | ')).toContain(w)
        }
      })
    })
  }
})

describe('parseRecipeText robustness', () => {
  for (const d of DEGENERATE_INPUTS) {
    it(`does not throw on ${d.name}`, () => {
      const parsed = parseRecipeText(d.text)
      expect(Array.isArray(parsed.ingredients)).toBe(true)
      expect(Array.isArray(parsed.steps)).toBe(true)
      expect(Array.isArray(parsed.warnings)).toBe(true)
      expect(typeof parsed.title).toBe('string')
    })
  }

  it('warns on empty text', () => {
    const parsed = parseRecipeText('')
    expect(parsed.warnings.length).toBeGreaterThan(0)
    expect(parsed.title).toBe('')
  })

  it('warns when there is no title, ingredients or steps', () => {
    const parsed = parseRecipeText('1 cup flour')
    expect(parsed.warnings.join(' ')).toContain('title')
    expect(parsed.warnings.join(' ')).toContain('instructions')
  })

  it('does not treat "Cook for 20 minutes." in a step as cook time metadata', () => {
    const parsed = parseRecipeText(
      'Rice\nIngredients\n1 cup rice\nDirections\nCook for 20 minutes, then fluff.'
    )
    expect(parsed.cookTime).toBeUndefined()
    expect(parsed.steps).toEqual(['Cook for 20 minutes, then fluff.'])
  })

  it('does not treat a numbered step as a quantity', () => {
    const parsed = parseRecipeText('Toast\n1. Toast the bread until golden and crisp.\n2. Butter it generously.')
    expect(parsed.ingredients).toEqual([])
    expect(parsed.steps).toHaveLength(2)
  })

  it('keeps an ingredient line like "2 eggs" with the ingredients when headings are missing', () => {
    const parsed = parseRecipeText('Omelet\n2 eggs\n1 tbsp butter\nWhisk the eggs and cook them in the butter.')
    expect(parsed.ingredients).toEqual(['2 eggs', '1 tbsp butter'])
    expect(parsed.steps).toEqual(['Whisk the eggs and cook them in the butter.'])
  })

  it('handles Windows line endings', () => {
    const parsed = parseRecipeText('Toast\r\nIngredients\r\n2 slices bread\r\nDirections\r\nToast the bread.\r\n')
    expect(parsed.title).toBe('Toast')
    expect(parsed.ingredients).toEqual(['2 slices bread'])
    expect(parsed.steps).toEqual(['Toast the bread.'])
  })

  it('handles directions before ingredients', () => {
    const parsed = parseRecipeText(
      'Iced Tea\nDirections\nSteep the tea bags in hot water for five minutes.\nIngredients\n4 tea bags\n4 cups water'
    )
    expect(parsed.ingredients).toEqual(['4 tea bags', '4 cups water'])
    expect(parsed.steps).toEqual(['Steep the tea bags in hot water for five minutes.'])
  })
})

describe('durationToMinutes', () => {
  it.each([
    ['15 minutes', 15],
    ['1 hour', 60],
    ['1 hour 15 minutes', 75],
    ['1 hr 30 mins', 90],
    ['15-20 minutes', 20],
    ['1½ hours', 90],
    ['2 hrs and 10 min', 130],
  ])('%s -> %i', (input, minutes) => {
    expect(durationToMinutes(input)).toBe(minutes)
  })

  it('passes numbers through and rejects junk', () => {
    expect(durationToMinutes(25)).toBe(25)
    expect(durationToMinutes('soon')).toBeUndefined()
    expect(durationToMinutes(undefined)).toBeUndefined()
  })
})

describe('splitIngredientLine', () => {
  it.each([
    ['2 cups flour', { quantity: '2', unit: 'cups', item: 'flour' }],
    ['1 1/2 tbsp olive oil', { quantity: '1 1/2', unit: 'tbsp', item: 'olive oil' }],
    ['3 cloves garlic, minced', { quantity: '3', unit: 'cloves', item: 'garlic, minced' }],
    ['½ tsp salt', { quantity: '1/2', unit: 'tsp', item: 'salt' }],
    ['1-2 tablespoons milk', { quantity: '1-2', unit: 'tbsp', item: 'milk' }],
    ['2 eggs', { quantity: '2', unit: '', item: 'eggs' }],
    ['1 can (15 oz) kidney beans, drained', { quantity: '1', unit: 'cans', item: '(15 oz) kidney beans, drained' }],
    ['salt and pepper to taste', { quantity: '', unit: '', item: 'salt and pepper to taste' }],
    ['1 pound ground beef', { quantity: '1', unit: 'lbs', item: 'ground beef' }],
    ['1 bunch cilantro', { quantity: '1', unit: 'bunch', item: 'cilantro' }],
  ])('%s', (line, expected) => {
    expect(splitIngredientLine(line)).toEqual(expected)
  })

  it('never drops text', () => {
    const lone = splitIngredientLine('2 cups')
    expect(`${lone.quantity} ${lone.unit} ${lone.item}`.replace(/\s+/g, ' ').trim()).toBe('2 cups')
    expect(splitIngredientLine('').item).toBe('')
  })
})
