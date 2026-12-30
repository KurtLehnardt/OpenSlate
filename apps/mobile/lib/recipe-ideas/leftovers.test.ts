import { pantryCoversIngredient } from '@skylite/shared'
import { describe, expect, it } from 'vitest'
import type { PantryItemRecord } from '../db/rows'
import { buildMealHistory } from './history'
import { pantryInUse, pantryOffer } from './chosen'
import { leftoverLabel, leftoverProblem, leftoversFor, type LeftoverRecipe } from './leftover-food'
import {
  dishOf,
  isLeftover,
  isLeftoverTitle,
  keptUseBy,
  LEFTOVERS_ADVICE,
  leftoverInput,
  leftoverName,
  longDate,
  offeredLeftovers,
  titleKey,
  useByFrom,
  useByText,
  withoutLeftovers,
} from './leftovers'
import { ideaStock } from './stock'

const item = (name: string, expires_on: string | null, category: string | null = 'Leftovers', id = name) =>
  ({ id, household_id: 'h', name, name_key: name, quantity: null, unit: null, category, expires_on, is_staple: false, created_at: '', updated_at: '' }) as PantryItemRecord

const recipe = (title: string, lines: string[]): LeftoverRecipe => ({ id: title, title, ingredients: lines.map((i) => ({ item: i, quantity: '', unit: '' })), tags: [] })
const NO_PEANUTS = { meal_plan: { exclude_ingredients: ['peanuts'] } }

describe('the names', () => {
  it('adds the suffix once, and takes it off for the dish', () => {
    expect(leftoverName('  Beef   stew ')).toBe('Beef stew (leftovers)')
    expect(leftoverName('Beef stew (Leftovers)')).toBe('Beef stew (leftovers)')
    expect(dishOf('Beef stew (leftovers)')).toBe('Beef stew')
    expect(dishOf('(leftovers)')).toBe('(leftovers)')
    expect(isLeftoverTitle('Chili (leftovers)')).toBe(true)
    expect(isLeftoverTitle('Leftovers night')).toBe(false)
    expect(leftoverName('x'.repeat(500))).toHaveLength(200)
    expect(leftoverName('x'.repeat(500)).endsWith(' (leftovers)')).toBe(true)
  })

  it('does not say "leftovers" twice when a person typed it', () => {
    expect(leftoverName('Beef stew leftovers')).toBe('Beef stew (leftovers)')
    expect(leftoverName('Beef stew Leftovers (leftovers)')).toBe('Beef stew (leftovers)')
    expect(dishOf('Turkey leftovers')).toBe('Turkey')
    expect(dishOf('Leftovers')).toBe('Leftovers')
    expect(dishOf('Leftover chicken')).toBe('Leftover chicken')
  })

  it('knows leftovers by the category, however it is typed', () => {
    expect([' leftovers ', 'LEFTOVERS', 'Leftovers'].every((category) => isLeftover({ category }))).toBe(true)
    expect([null, '', 'Dairy', 'Left overs'].some((category) => isLeftover({ category }))).toBe(false)
  })

  it('a dinner of leftovers does not count as the recipe made again', () => {
    const meals = [{ date: '2026-10-13', meal_type: 'dinner', title: 'Beef stew (leftovers)', recipe_id: null, id: 'm', first_dish_id: null, extra_dishes: [] }]
    const history = buildMealHistory({ meals: meals as never, series: [], today: '2026-10-14', through: '2026-10-22', recipes: [{ id: 'r', title: 'Beef stew' }] as never })
    expect(history.get('r')).toBeUndefined()
  })

  it('saves in mode set, and states no amount and no staple', () => {
    expect(leftoverInput('h', 'Beef stew', '2026-10-17')).toEqual({
      household_id: 'h', name: 'Beef stew (leftovers)', category: 'Leftovers', expires_on: '2026-10-17', mode: 'set',
    })
  })

  it('starts with the date of an older portion only while that one is good and ends sooner', () => {
    const today = '2026-10-14'
    const kept = (expires_on: string | null) => keptUseBy({ expires_on }, '2026-10-17', today)
    expect([kept('2026-10-14'), kept('2026-10-16'), kept('2026-10-13'), kept('2026-10-20'), kept(null)]).toEqual([
      '2026-10-14', '2026-10-16', '2026-10-17', '2026-10-17', '2026-10-17',
    ])
    expect(keptUseBy(undefined, '2026-10-17', today)).toBe('2026-10-17')
  })
})

describe('the dates', () => {
  it('fills in the day of the meal plus 3 days', () => {
    expect(useByFrom('2026-10-14')).toBe('2026-10-17')
    expect(useByFrom('2026-12-30')).toBe('2027-01-02')
  })

  it('says the day in words', () => {
    const today = '2026-10-14' // a Wednesday
    expect(['2026-10-14', '2026-10-15', '2026-10-17', '2026-10-20', '2026-10-21'].map((d) => useByText(d, today))).toEqual([
      'Use by today.', 'Use by tomorrow.', 'Use by Saturday.', 'Use by Tuesday.', 'Use by October 21.',
    ])
    expect(longDate('2026-10-17')).toBe('Saturday, October 17')
  })

  it('has one fixed text about keeping, with the source of the specification', () => {
    expect(LEFTOVERS_ADVICE).toBe('FDA advice: use leftovers from the refrigerator within 3 to 4 days.')
  })
})

describe('what is offered', () => {
  const pantry = [
    item('Soup (leftovers)', '2026-10-16'),
    item('Chili (leftovers)', '2026-10-15'),
    item('Old pie (leftovers)', '2026-10-13'),
    item('Undated (leftovers)', null),
    item('milk', '2026-10-15', 'Dairy'),
  ]

  it('the leftovers that are still good on the day, the first to go first', () => {
    expect(offeredLeftovers(pantry, '2026-10-14').map((i) => i.name)).toEqual(['Chili (leftovers)', 'Soup (leftovers)'])
    // The use-by day itself still counts; the day after does not.
    expect(offeredLeftovers(pantry, '2026-10-16').map((i) => i.name)).toEqual(['Soup (leftovers)'])
    expect(offeredLeftovers(pantry, '2026-10-17')).toEqual([])
  })

  it('not what is planned already', () => {
    const planned = new Set([titleKey('chili (Leftovers)')])
    expect(offeredLeftovers(pantry, '2026-10-14', planned).map((i) => i.name)).toEqual(['Soup (leftovers)'])
  })
})

describe('never an ingredient', () => {
  const rows = [item('Rice (leftovers)', '2026-10-16'), { ...item('Stew (leftovers)', '2026-10-15'), is_staple: true }, item('eggs', null, null)]

  it('the stock of the planner, the recipe screen and the shopping lists does not have them, not as a staple either', () => {
    expect(withoutLeftovers(rows).map((i) => i.name)).toEqual(['eggs'])
    expect(ideaStock(rows, [])).toEqual({ pantry: [{ name: 'eggs', expiresOn: null }], staples: [] })
  })

  it('"What can I make?" does not offer them, and does not count them', () => {
    expect(pantryOffer(rows, [], '2026-10-14')).toEqual({ soon: [], all: ['eggs'] })
    const many = ['a', 'b', 'c', 'd', 'e'].map((n) => item(`${n} (leftovers)`, '2026-10-16'))
    expect(pantryInUse(many, [], '2026-10-14')).toBe(false)
  })

  // A device with an older version keeps leftovers in its pantry as an ingredient. They still cover nothing.
  it.each([
    ['Rice (leftovers)', '1 cup rice'],
    ['Beef stew (leftovers)', '1 lb beef'],
    ['Chicken (leftovers)', '2 chicken thighs'],
    ['Pasta (leftovers)', '200 g pasta'],
    ['Soup (leftovers)', '1 can soup'],
    ['Eggs (leftovers)', '2 eggs'],
  ])('%s does not cover "%s"', (name, line) => {
    expect(pantryCoversIngredient(name, line)).toBe(false)
  })
})

describe('the food rules', () => {
  const sauce = recipe('Peanut noodles', ['noodles', 'peanut butter'])

  it('warns as the recipe of the same name does', () => {
    expect(leftoverProblem('Peanut noodles (leftovers)', [sauce], NO_PEANUTS)).toBe('Possibly contains peanuts ("Peanut noodles")')
    expect(leftoverProblem('peanut  NOODLES (leftovers)', [sauce], NO_PEANUTS)).toBe('Possibly contains peanuts ("Peanut noodles")')
    // Two recipes with the name: the one with a problem counts.
    expect(leftoverProblem('Peanut noodles (leftovers)', [recipe('Peanut noodles', ['noodles']), sauce], NO_PEANUTS)).toBe('Possibly contains peanuts ("Peanut noodles")')
  })

  it('says "not known" without a recipe, or with one whose ingredients cannot be read', () => {
    expect(leftoverProblem('Grandma surprise (leftovers)', [sauce], NO_PEANUTS)).toBe('Ingredients not known')
    expect(leftoverProblem('Toast (leftovers)', [recipe('Toast', [])], NO_PEANUTS)).toBe('Ingredients not known')
  })

  // Takeout of the same name, or a recipe changed after the dinner: a title never says that the food is fine.
  it('a recipe that passes does not clear them', () => {
    expect(leftoverProblem('Toast (leftovers)', [recipe('Toast', ['bread'])], NO_PEANUTS)).toBe('Ingredients not known')
  })

  it('says nothing to a family without food rules', () => {
    expect(leftoverProblem('Toast (leftovers)', [recipe('Toast', ['bread'])], {})).toBeNull()
    expect(leftoverProblem('Grandma surprise (leftovers)', [], {})).toBeNull()
  })

  it('puts the warning into the line and into what VoiceOver reads', () => {
    const [leftover] = leftoversFor({ pantry: [item('Peanut noodles (leftovers)', '2026-10-17')], recipes: [sauce], settings: NO_PEANUTS, today: '2026-10-14', date: '2026-10-14' })
    expect(leftover).toMatchObject({ dish: 'Peanut noodles', mealTitle: 'Peanut noodles (leftovers)', title: 'Leftovers: Peanut noodles', useBy: 'Use by Saturday.', problem: 'Possibly contains peanuts ("Peanut noodles").' })
    expect(leftoverLabel(leftover!, 'Check your food settings.')).toBe('Leftovers: Peanut noodles. Use by Saturday. Possibly contains peanuts ("Peanut noodles"). Check your food settings.')
  })
})
