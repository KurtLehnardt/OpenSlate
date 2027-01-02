import { describe, expect, it } from 'vitest'
import { dayKeyLabel } from './dates'
import {
  cellLines,
  cellSentence,
  dishActionLabels,
  dishViews,
  emptyCellLabel,
  mealSheetTitle,
  movedDishIds,
  removeDishPrompt,
  removeMealPrompt,
  shrinksToOneLine,
} from './meal-sheet'

describe('shrinksToOneLine', () => {
  it('takes one word of at most 14 characters', () => {
    expect(shrinksToOneLine('Quesadillas')).toBe(true)
    expect(shrinksToOneLine(' Jambalaya ')).toBe(true)
    expect(shrinksToOneLine('Pfannkuchenauf')).toBe(true)
    expect(shrinksToOneLine('Pfannkuchenaufl')).toBe(false)
  })

  it('leaves a name that can wrap by itself', () => {
    expect(shrinksToOneLine('Overnight oats')).toBe(false)
    expect(shrinksToOneLine('Stir-fry')).toBe(false)
    expect(shrinksToOneLine('Mac/cheese')).toBe(false)
  })

  it('leaves Chinese, Japanese, Korean and Thai, which break between characters', () => {
    for (const title of ['宫保鸡丁', 'カレーライス', 'おにぎり', '비빔밥', 'ผัดไทย', '𠮷野家']) {
      expect(shrinksToOneLine(title)).toBe(false)
    }
  })
})

const recipe = (id: string, title: string, ingredients: string[]) => ({ id, title, ingredients, tags: [] as string[] })
const RECIPES = new Map([
  ['tacos', recipe('tacos', 'Tacos', ['8 tortillas', '1 lb beef'])],
  ['satay', recipe('satay', 'Satay sauce', ['2 tbsp peanut butter', '1 lime'])],
])
const NUT_FREE = { meal_preferences: { dietary_restrictions: ['nut-free'] } }

/** A meals row: Tacos (linked), Rice (typed), Satay sauce (linked, breaks nut-free), Beans (a link to a deleted recipe). */
const meal = {
  id: 'm1',
  title: 'Tacos',
  recipe_id: 'tacos',
  first_dish_id: null,
  extra_dishes: [
    { id: 'd2', title: 'Rice', recipe_id: null },
    { id: 'd3', title: 'Satay sauce', recipe_id: 'satay' },
    { id: 'd4', title: 'Beans', recipe_id: 'gone' },
  ],
}

describe('dayKeyLabel (lib/dates.ts)', () => {
  it('names a household day key in full, with no clock or time zone', () => {
    expect(dayKeyLabel('2026-12-22')).toBe('Tuesday 22 December')
    expect(dayKeyLabel('2027-01-05')).toBe('Tuesday 5 January')
    expect(dayKeyLabel('2024-02-29')).toBe('Thursday 29 February')
  })

  it('leaves a key that is not a real date as it is', () => {
    expect(dayKeyLabel('2026-02-30')).toBe('2026-02-30')
    expect(dayKeyLabel('nonsense')).toBe('nonsense')
    expect(dayKeyLabel('')).toBe('')
  })
})

describe('dishViews', () => {
  it('lists every dish in order with its link and the diet problem of every linked dish, not only the first', () => {
    const views = dishViews(meal, RECIPES, NUT_FREE)
    expect(views.map((v) => [v.id, v.title, v.recipeId])).toEqual([
      ['m1', 'Tacos', 'tacos'],
      ['d2', 'Rice', null],
      ['d3', 'Satay sauce', 'satay'],
      // An id that names no recipe reads as a dish without a link (spec 5.6).
      ['d4', 'Beans', null],
    ])
    expect(views[0].problem).toBeNull()
    expect(views[2].problem).toMatch(/peanut/i)
  })

  it('flags nothing when nothing is restricted', () => {
    expect(dishViews(meal, RECIPES, {}).every((v) => v.problem === null)).toBe(true)
  })

  it('reads a moved first dish through first_dish_id', () => {
    const moved = { ...meal, title: 'Rice', recipe_id: null, first_dish_id: 'd2', extra_dishes: [{ id: 'm1', title: 'Tacos', recipe_id: 'tacos' }] }
    expect(dishViews(moved, RECIPES, {}).map((v) => v.id)).toEqual(['d2', 'm1'])
  })
})

describe('cellLines', () => {
  const titles = ['Tacos', 'Rice', 'Beans', 'Salsa', 'Guacamole']

  it('regular width: up to three dish lines, then "+N more"', () => {
    expect(cellLines(titles, true)).toEqual({ lines: ['Tacos', 'Rice', 'Beans'], more: 2, moreText: '+2 more' })
    expect(cellLines(titles.slice(0, 3), true)).toEqual({ lines: ['Tacos', 'Rice', 'Beans'], more: 0, moreText: null })
  })

  it('compact: the first dish and a "+N" count', () => {
    expect(cellLines(titles, false)).toEqual({ lines: ['Tacos'], more: 4, moreText: '+4' })
    expect(cellLines(['Tacos'], false)).toEqual({ lines: ['Tacos'], more: 0, moreText: null })
  })
})

describe('what VoiceOver reads', () => {
  it('a cell is one sentence that ends with a warning per flagged dish', () => {
    const views = dishViews(meal, RECIPES, NUT_FREE)
    const sentence = cellSentence('Dinner', 'Tuesday 22 December', views)
    expect(sentence.startsWith('Dinner, Tuesday 22 December: Tacos, Rice, Satay sauce and Beans.')).toBe(true)
    expect(sentence).toContain(` Warning: Satay sauce: ${views[2].problem}.`)
    expect(sentence.match(/Warning:/g)).toHaveLength(1)
  })

  it('a one-dish cell, an empty cell and the sheet heading', () => {
    expect(cellSentence('Supper', 'Monday 21 December', [{ title: 'Soup', problem: null }])).toBe('Supper, Monday 21 December: Soup.')
    expect(emptyCellLabel('Supper', 'Monday 21 December')).toBe('Add Supper for Monday 21 December')
    expect(mealSheetTitle('Supper', 'Monday 21 December')).toBe('Supper · Monday 21 December')
  })

  it('names each dish button after its dish', () => {
    expect(dishActionLabels('rice')).toEqual({
      open: 'Open the recipe for rice',
      rename: 'Rename rice',
      up: 'Move rice up',
      down: 'Move rice down',
      remove: 'Remove rice',
    })
  })
})

describe('movedDishIds', () => {
  it('swaps a dish with its neighbour', () => {
    expect(movedDishIds(['a', 'b', 'c'], 'b', -1)).toEqual(['b', 'a', 'c'])
    expect(movedDishIds(['a', 'b', 'c'], 'b', 1)).toEqual(['a', 'c', 'b'])
  })

  it('is null at the ends and for an unknown dish', () => {
    expect(movedDishIds(['a', 'b'], 'a', -1)).toBeNull()
    expect(movedDishIds(['a', 'b'], 'b', 1)).toBeNull()
    expect(movedDishIds(['a', 'b'], 'x', 1)).toBeNull()
  })
})

describe('confirmations', () => {
  it('removing a dish asks only when it is the last one, because that removes the meal (spec 5.6)', () => {
    expect(removeDishPrompt(2, 'Rice', 'Dinner', 'Tuesday 22 December')).toBeNull()
    const prompt = removeDishPrompt(1, 'Rice', 'Dinner', 'Tuesday 22 December')
    expect(prompt?.title).toBe('Remove this meal?')
    expect(prompt?.message).toContain('Rice is the only dish')
    expect(prompt?.message).toContain('Dinner on Tuesday 22 December')
    expect(prompt?.confirm).toBe('Remove meal')
  })

  it('removing a meal always asks, and counts its dishes', () => {
    expect(removeMealPrompt(1, 'Dinner', 'Tuesday 22 December').message).toContain('its dish')
    expect(removeMealPrompt(3, 'Dinner', 'Tuesday 22 December').message).toContain('all 3 dishes')
  })
})
