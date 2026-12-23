import { describe, expect, it } from 'vitest'
import {
  MAX_DISHES,
  activeMealMembers,
  cutUtf16,
  dishColumns,
  dishDietProblems,
  dishTitleProblem,
  dishesOf,
  linkedRecipe,
  mealMatchesFilter,
  normaliseDishTitle,
  normaliseMealMembers,
  slotDishes,
  withUniqueIds,
} from './meal-dishes'
import { mealEventTitle } from './meal-event-time'
import { checkSemantics, MAX_DISH_TITLE_CHARS } from './db/row-validator'
import { encodeRow, type MealRecord } from './db/rows'

const meal = (over: Partial<MealRecord> = {}): MealRecord => ({
  id: 'm',
  household_id: 'h1',
  date: '2027-01-05',
  meal_type: 'dinner',
  title: 'Tacos',
  recipe_id: null,
  extra_dishes: [],
  first_dish_id: null,
  member_ids: [],
  created_at: '2026-12-01T00:00:00.000Z',
  updated_at: '2026-12-01T00:00:00.000Z',
  ...over,
})

/** The row validator's verdict on a meal row (restore and sync use it). */
const validatorAccepts = (row: MealRecord) => {
  try {
    checkSemantics('meals', encodeRow('meals', row) as never)
    return true
  } catch {
    return false
  }
}

describe('legacy first-dish titles moving into extra_dishes (5.6)', () => {
  const LONG = `Grandma's lasagne ${'with ragù '.repeat(40)}`
  const cases: Record<string, string> = {
    blank: '',
    spaces: '   ',
    long: LONG,
    padded: '  Tacos  ',
    newline: 'Tacos\nand rice',
    tab: 'Rice\tbeans',
    nel: 'Soup\u0085bread ',
    emojiAtCut: `${'a'.repeat(199)}👩‍👧`,
  }

  it('normalises each so the validator accepts the reordered row', () => {
    for (const [name, title] of Object.entries(cases)) {
      const row = meal({ title })
      const reordered = { ...row, ...dishColumns(row.id, [{ id: 'd2', title: 'Rice', recipe_id: null }, ...dishesOf(row)], 'Supper') }
      expect(validatorAccepts(reordered), name).toBe(true)
      const moved = reordered.extra_dishes[0]
      expect(moved.id, name).toBe('m')
      expect(moved.title.length, name).toBeLessThanOrEqual(MAX_DISH_TITLE_CHARS)
    }
  })

  it('turns tabs and line breaks into a space, removes other control characters and collapses spaces', () => {
    expect(normaliseDishTitle('Tacos\r\n\n rice', 'X')).toBe('Tacos rice')
    expect(normaliseDishTitle('A\u0000B\u0007C', 'X')).toBe('ABC')
    expect(normaliseDishTitle('a  \t  b', 'X')).toBe('a b')
    expect(dishTitleProblem('\t\n\u0085')).toMatch(/needs a name/)
  })

  it('trims, removes control characters, falls back to the category name and cuts at 200 UTF-16 units', () => {
    expect(normaliseDishTitle('', 'Supper')).toBe('Supper')
    expect(normaliseDishTitle(' \n\t ', 'Supper')).toBe('Supper')
    expect(normaliseDishTitle('  Tacos  ', 'Supper')).toBe('Tacos')
    expect(normaliseDishTitle('Tacos\nand rice', 'Supper')).toBe('Tacos and rice')
    expect(normaliseDishTitle('Rice\tbeans', 'Supper')).toBe('Rice beans')
    expect(normaliseDishTitle('Soup\u0085bread ', 'Supper')).toBe('Soup bread')
    expect(normaliseDishTitle(LONG, 'Supper')).toBe(LONG.slice(0, 200).trim())
    // An emoji counts 2 and is never cut in half.
    expect(normaliseDishTitle(`${'a'.repeat(199)}😀`, 'X')).toBe('a'.repeat(199))
    expect(normaliseDishTitle(`${'a'.repeat(198)}😀`, 'X')).toBe(`${'a'.repeat(198)}😀`)
    expect(cutUtf16('ab😀', 3)).toBe('ab')
    expect(normaliseDishTitle('', '')).toBe('Meal')
  })

  it('refuses a typed title that is blank or too long, and accepts one at the limit', () => {
    expect(dishTitleProblem('  ')).toMatch(/needs a name/)
    expect(dishTitleProblem('\n')).toMatch(/needs a name/)
    expect(dishTitleProblem('a'.repeat(201))).toMatch(/at most 200/)
    expect(dishTitleProblem('a'.repeat(200))).toBeNull()
    expect(dishTitleProblem('😀'.repeat(100))).toBeNull()
    expect(dishTitleProblem('😀'.repeat(101))).toMatch(/at most 200/)
  })
})

describe('dish ids', () => {
  it('reads the first dish id as COALESCE(first_dish_id, id)', () => {
    expect(dishesOf(meal()).map((d) => d.id)).toEqual(['m'])
    expect(dishesOf(meal({ first_dish_id: 'd1', extra_dishes: [{ id: 'm', title: 'Rice', recipe_id: null }] })).map((d) => d.id)).toEqual([
      'd1',
      'm',
    ])
  })

  it('keeps every id through a reorder: the first dish id moves through first_dish_id', () => {
    const row = meal({ extra_dishes: [{ id: 'd2', title: 'Rice', recipe_id: null }, { id: 'd3', title: 'Beans', recipe_id: 'r3' }] })
    const [a, b, c] = dishesOf(row)
    const cols = dishColumns(row.id, [c, a, b], 'Dinner')
    expect(cols).toEqual({
      title: 'Beans',
      recipe_id: 'r3',
      first_dish_id: 'd3',
      extra_dishes: [
        { id: 'm', title: 'Tacos', recipe_id: null },
        { id: 'd2', title: 'Rice', recipe_id: null },
      ],
    })
    // And back: the row's own id as the first dish is stored as NULL again.
    expect(dishColumns(row.id, dishesOf({ ...row, ...cols }).sort((x, y) => (x.id === 'm' ? -1 : y.id === 'm' ? 1 : 0)), 'Dinner').first_dish_id).toBeNull()
  })

  it('replaces missing, taken and repeated ids', () => {
    let n = 0
    const out = withUniqueIds([{ id: 'a' }, { id: 'a' }, {}, { id: 'taken' }, { id: '' }], ['taken'], () => `new${++n}`)
    expect(out.map((d) => d.id)).toEqual(['a', 'new1', 'new2', 'new3', 'new4'])
  })

  it('refuses more than 8 dishes', () => {
    const dishes = Array.from({ length: MAX_DISHES + 1 }, (_, i) => ({ id: `d${i}`, title: `D${i}`, recipe_id: null }))
    expect(() => dishColumns('m', dishes, 'Dinner')).toThrow(/at most 8 dishes/)
    expect(() => dishColumns('m', dishes.slice(0, 8), 'Dinner')).not.toThrow()
  })

  it('the validator refuses an extra dish that reuses COALESCE(first_dish_id, id)', () => {
    expect(validatorAccepts(meal({ extra_dishes: [{ id: 'm', title: 'Rice', recipe_id: null }] }))).toBe(false)
    expect(validatorAccepts(meal({ first_dish_id: 'd1', extra_dishes: [{ id: 'd1', title: 'Rice', recipe_id: null }] }))).toBe(false)
    expect(validatorAccepts(meal({ first_dish_id: 'd1', extra_dishes: [{ id: 'm', title: 'Rice', recipe_id: null }] }))).toBe(true)
  })
})

describe('members', () => {
  const members = [
    { id: 'ann', deleted_at: null },
    { id: 'bo', deleted_at: null },
    { id: 'gone', deleted_at: '2026-01-01T00:00:00.000Z' },
  ]
  const active = ['ann', 'bo']

  it('active members only; empty means the whole family', () => {
    expect(activeMealMembers(['gone', 'ann', 'unknown', 'ann'], members)).toEqual(['ann'])
    expect(activeMealMembers(['gone'], members)).toEqual([])
  })

  it('the member filter shows meals for a selected member or the whole family', () => {
    expect(mealMatchesFilter(['ann'], [], active)).toBe(true)
    expect(mealMatchesFilter(['ann'], ['ann'], active)).toBe(true)
    expect(mealMatchesFilter(['ann'], ['bo'], active)).toBe(false)
    expect(mealMatchesFilter([], ['bo'], active)).toBe(true)
    // A meal whose members were all removed is for everyone again.
    expect(mealMatchesFilter(['gone'], ['bo'], active)).toBe(true)
    // A stale selection never hides everything.
    expect(mealMatchesFilter(['ann'], ['gone'], active)).toBe(true)
  })

  it('normalises member ids and refuses more than 100', () => {
    expect(normaliseMealMembers(['a', 'b', 'a'])).toEqual(['a', 'b'])
    expect(() => normaliseMealMembers(Array.from({ length: 101 }, (_, i) => `m${i}`))).toThrow(/at most 100/)
    expect(() => normaliseMealMembers([''])).toThrow()
  })
})

describe('a slot', () => {
  it('lists the meal first, then each series oldest first', () => {
    const m = meal({ extra_dishes: [{ id: 'd2', title: 'Rice', recipe_id: null }] })
    const old = { id: 'z', title: 'Salad', recipe_id: null, first_dish_id: null, extra_dishes: [], member_ids: [], created_at: '2026-01-01T00:00:00.000Z' }
    const young = { ...old, id: 'a', title: 'Fruit', created_at: '2026-06-01T00:00:00.000Z' }
    expect(slotDishes(m, [young, old]).map((s) => `${s.source}:${s.dish.title}`)).toEqual(['meal:Tacos', 'meal:Rice', 'series:Salad', 'series:Fruit'])
    expect(slotDishes(null, [old]).map((s) => s.dish.id)).toEqual(['z'])
  })

  it('reads an unknown recipe id as no link and checks the diet per linked dish', () => {
    const peanut = { id: 'r-peanut', title: 'Toast', ingredients: ['2 tbsp butter'], tags: [] } as never
    const recipes = new Map([['r-peanut', peanut]])
    const dishes = [
      { id: 'a', title: 'Tacos', recipe_id: 'r-missing' },
      { id: 'b', title: 'Satay', recipe_id: 'r-peanut' },
      { id: 'c', title: 'Rice', recipe_id: null },
    ]
    expect(linkedRecipe(dishes[0], recipes)).toBeNull()
    expect(linkedRecipe(dishes[1], recipes)).toBe(peanut)
    const settings = { meal_preferences: { dietary_restrictions: ['dairy-free'] } }
    const problems = dishDietProblems(dishes, recipes, settings)
    expect([...problems.keys()]).toEqual(['b'])
    expect(dishDietProblems(dishes, recipes, {}).size).toBe(0)
  })
})

describe('mealEventTitle from dishes (spec 8)', () => {
  /** The rule before several dishes existed (phase 1), kept here to prove a one-dish meal's title never changes. */
  const legacyTitle = (title: string, type: string) => title.trim() || type.charAt(0).toUpperCase() + type.slice(1)
  const FIXTURE = [
    ['Chili', 'dinner'],
    ['Overnight oats', 'breakfast'],
    ['Leftover chili', 'lunch'],
    ['Phở bò 🍜 "special"', 'dinner'],
    ['Äpfel & Käse, 日本茶, شاي, 👩‍👧‍👦 é', 'snack'],
    [`Grandma's "famous" lasagne ${'with extra cheese, basil and a slow-cooked ragù '.repeat(40)}`.trim(), 'dinner'],
    ['', 'lunch'],
    ['Soon deleted', 'dinner'],
    ['Pancakes', 'breakfast'],
    ['  Tacos  ', 'dinner'],
    ['Tacos\nand rice', 'lunch'],
    ['Rice\tbeans', 'breakfast'],
    ['Soup\u0085bread ', 'snack'],
  ] as const

  it('a one-dish meal keeps exactly its phase 1 title (the v11 migration fixture)', () => {
    for (const [title, type] of FIXTURE) {
      expect(mealEventTitle({ title, meal_type: type, extra_dishes: [] })).toBe(legacyTitle(title, type))
      expect(mealEventTitle({ title, meal_type: type })).toBe(legacyTitle(title, type))
    }
  })

  it('joins the dishes, uses the category name for a blank first title, and adds +N past 60 characters', () => {
    const d = (title: string) => ({ title })
    expect(mealEventTitle({ title: 'Tacos', meal_type: 'dinner', extra_dishes: [d('rice'), d('beans')] })).toBe('Tacos, rice, beans')
    expect(mealEventTitle({ title: ' ', meal_type: 'dinner', extra_dishes: [d('rice')] }, 'Supper')).toBe('Supper, rice')
    const long = mealEventTitle({
      title: 'Slow-cooked beef ragù',
      meal_type: 'dinner',
      extra_dishes: [d('garlic bread'), d('green salad with vinaigrette'), d('tiramisu')],
    })
    expect(long).toBe('Slow-cooked beef ragù, garlic bread +2')
    expect(long.length).toBeLessThanOrEqual(60)
    const huge = 'x'.repeat(80)
    expect(mealEventTitle({ title: huge, meal_type: 'dinner', extra_dishes: [d('rice')] })).toBe(`${huge} +1`)
  })
})
