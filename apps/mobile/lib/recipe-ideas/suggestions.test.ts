import { createSuggestCache } from '@skylite/shared'
import { describe, expect, it } from 'vitest'
import type { MealRecord, MealSeriesRecord } from '../db/rows'
import {
  foodSettings,
  historyThrough,
  ideaDay,
  ideaSteps,
  ideaTime,
  ingredientsKnown,
  ingredientsKnownIn,
  nextIdeaTime,
  sameSources,
  suitableIdeas,
  type IdeaRecipe,
  type IdeaSources,
} from './suggestions'

const TODAY = '2026-12-01'

const recipe = (id: string, item: string, more: Partial<IdeaRecipe> = {}): IdeaRecipe => ({
  id,
  title: `Dish ${id}`,
  ingredients: [{ item, quantity: '1', unit: 'cup' }],
  tags: [],
  image_url: null,
  updated_at: '2026-01-01T00:00:00.000Z',
  ...more,
})

const RECIPES = [recipe('a', 'rice'), recipe('b', 'peanut butter'), recipe('c', 'beef'), recipe('d', 'salmon')]

const sources = (more: Partial<IdeaSources> = {}): IdeaSources => ({
  today: TODAY,
  minute: 0,
  date: TODAY,
  recipes: RECIPES,
  pantry: [],
  history: { meals: [], series: [] },
  food: foodSettings({}),
  never: [],
  dismissed: [],
  ...more,
})

function calculate(from: IdeaSources) {
  const steps = ideaSteps(from, createSuggestCache())
  for (;;) {
    const step = steps.next()
    if (step.done) return { sources: from, result: step.value }
  }
}
const idsOf = (from: IdeaSources) => calculate(from).result.ideas.map((i) => i.recipeId).sort()

const planned = (date: string, recipe_id: string) => ({ id: date, date, meal_type: 'dinner', title: 'x', recipe_id, extra_dishes: [] }) as unknown as MealRecord

describe('the food settings', () => {
  it('leave out what the family does not eat, from both places the settings are kept in', () => {
    expect(idsOf(sources({ food: foodSettings({ meal_preferences: { dietary_restrictions: ['nut-free'] } }) }))).toEqual(['a', 'c', 'd'])
    expect(idsOf(sources({ food: foodSettings({ meal_dietary_restrictions: ['nut-free'] }) }))).toEqual(['a', 'c', 'd'])
    expect(idsOf(sources({ food: foodSettings({ meal_plan: { exclude_ingredients: ['beef', 'salmon'] } }) }))).toEqual(['a', 'b'])
  })

  it('leave out an excluded tag, and a recipe without a required one', () => {
    const recipes = [recipe('a', 'rice', { tags: ['Spicy', 'Vegetarian'] }), recipe('b', 'corn', { tags: ['Vegetarian'] }), recipe('c', 'beef')]
    expect(idsOf(sources({ recipes, food: foodSettings({ meal_plan: { exclude_tags: ['spicy'] } }) }))).toEqual(['b', 'c'])
    expect(idsOf(sources({ recipes, food: foodSettings({ meal_plan: { diet: ['vegetarian'] } }) }))).toEqual(['a', 'b'])
  })

  it('a diet that nobody knows is said, not dropped', () => {
    const { result } = calculate(sources({ food: foodSettings({ meal_preferences: { dietary_restrictions: ['nut-free', 'moon-free'] } }) }))
    expect(result.warnings.map((w) => w.message).join()).toContain('moon-free')
    expect(result.ideas.map((i) => i.recipeId)).not.toContain('b')
    expect(calculate(sources({ food: foodSettings({ meal_preferences: { dietary_restrictions: ['nut-free'] } }) })).result.warnings).toEqual([])
  })

  it('have the same key only when the same recipes fit', () => {
    const key = (settings: unknown) => foodSettings(settings).rulesKey
    expect(key({ meal_plan: { staples: ['salt'] } })).toBe(key({ meal_plan: { no_repeat_days: 30 } }))
    expect(key({ meal_dietary_restrictions: ['nut-free'] })).not.toBe(key({}))
    expect(key({ meal_plan: { exclude_ingredients: ['beef'] } })).not.toBe(key({}))
    expect(key({ meal_plan: { exclude_tags: ['spicy'] } })).not.toBe(key({}))
    expect(key({ meal_plan: { diet: ['vegetarian'] } })).not.toBe(key({}))
  })
})

describe('the time', () => {
  it('is one of three parts of the day', () => {
    const at = (clock: string) => ideaTime(`${TODAY}T${clock}:59`).minute
    expect([at('00:00'), at('13:59'), at('14:00'), at('19:59'), at('20:00'), at('23:59')]).toEqual([0, 0, 840, 840, 1200, 1200])
    expect([0, 840, 1200].map((minute) => nextIdeaTime({ today: '2026-12-31', minute }))).toEqual([
      '2026-12-31T14:00:00',
      '2026-12-31T20:00:00',
      '2027-01-01T00:00:00',
    ])
  })

  it('the missing dinner is the one of today, then tomorrow, and a repeating dinner counts as planned', () => {
    const day = (minute: number, dates: string[], repeats: string[] = [], hidden = false) =>
      ideaDay({ today: TODAY, minute }, hidden, {
        meals: dates.map((date) => ({ date, meal_type: 'dinner' as const })),
        repeats: new Map(repeats.map((d) => [`${d}|dinner`, [{} as MealSeriesRecord]])),
      })
    expect(day(0, [])).toEqual({ date: TODAY, when: 'today' })
    expect(day(1200, [])).toEqual({ date: '2026-12-02', when: 'tomorrow' })
    expect(day(0, [TODAY])).toEqual({ date: '2026-12-02', when: 'tomorrow' })
    expect(day(0, [], [TODAY])).toEqual({ date: '2026-12-02', when: 'tomorrow' })
    expect(day(0, [TODAY], ['2026-12-02'])).toBeNull()
    expect(day(0, [], [], true)).toBeNull()
    expect(ideaDay({ today: TODAY, minute: 0 }, false, { meals: [{ date: TODAY, meal_type: 'lunch' }], repeats: new Map() })?.when).toBe('today')
  })
})

describe('the calculation', () => {
  it('knows a dinner planned later than a week ahead, when the family does not repeat for a month', () => {
    const food = foodSettings({ meal_plan: { no_repeat_days: 30 } })
    expect(historyThrough(TODAY, 30)).toBe('2026-12-30')
    expect(historyThrough(TODAY, 3)).toBe('2026-12-08')
    const history = { meals: [planned('2026-12-21', 'a')], series: [] }
    expect(idsOf(sources({ food, history }))).toEqual(['b', 'c', 'd'])
  })

  it('leaves out what was put aside or is never suggested', () => {
    expect(idsOf(sources({ never: ['a'], dismissed: ['c'] }))).toEqual(['b', 'd'])
  })

  it('is made again when any source is another one', () => {
    const one = sources()
    expect(sameSources(one, { ...one })).toBe(true)
    const others: Partial<IdeaSources> = { today: 'x', minute: 840, date: 'x', recipes: [], pantry: [], history: { meals: [], series: [] }, food: foodSettings({}), never: [], dismissed: [] }
    for (const [key, value] of Object.entries(others)) expect(sameSources(one, { ...one, [key]: value }), key).toBe(false)
    expect(Object.keys(others).sort()).toEqual(Object.keys(one).sort())
  })
})

describe('suitableIdeas: what is still true of a result', () => {
  const three = RECIPES.filter((r) => r.id !== 'd')
  const made = calculate(sources({ recipes: three }))
  const left = (more: Partial<IdeaSources>) => suitableIdeas(made, { ...made.sources, ...more }).map((i) => i.recipeId).sort()

  it('keeps the ideas through a change that alters no food', () => {
    expect(left({})).toEqual(['a', 'b', 'c'])
    expect(left({ recipes: three.map((r) => ({ ...r, image_url: 'x', updated_at: 'later' })) })).toEqual(['a', 'b', 'c'])
    expect(left({ food: foodSettings({ meal_plan: { staples: ['salt'] } }) })).toEqual(['a', 'b', 'c'])
  })

  it('has none for other food settings or another day', () => {
    expect(left({ food: foodSettings({ meal_dietary_restrictions: ['nut-free'] }) })).toEqual([])
    expect(left({ date: '2026-12-02' })).toEqual([])
    expect(suitableIdeas(null, made.sources)).toEqual([])
  })

  it('drops the idea whose recipe changed, was deleted or was put aside, and keeps the others', () => {
    const change = (more: Partial<IdeaRecipe>) => left({ recipes: three.map((r) => (r.id === 'a' ? { ...r, ...more } : r)) })
    expect(change({ ingredients: [{ item: 'peanuts', quantity: '', unit: '' }] })).toEqual(['b', 'c'])
    expect(change({ title: 'Peanut rice' })).toEqual(['b', 'c'])
    expect(change({ tags: ['Dessert'] })).toEqual(['b', 'c'])
    expect(left({ recipes: three.slice(1) })).toEqual(['b', 'c'])
    expect(left({ never: ['b'] })).toEqual(['a', 'c'])
    expect(left({ dismissed: ['c'] })).toEqual(['a', 'b'])
  })
})

describe('ingredientsKnownIn', () => {
  it('answers by id, looks at a recipe once, and does not vouch for one that is not there', () => {
    let reads = 0
    const good = { ...recipe('a', 'x', { ingredients: [{ item: 'rice', quantity: '1', unit: 'cup' }] }) }
    const lines = good.ingredients
    Object.defineProperty(good, 'ingredients', { get: () => (reads++, lines) })
    const known = ingredientsKnownIn([good, recipe('b', 'y', { ingredients: [] })])
    expect(reads).toBe(0)
    expect(known('a')).toBe(true)
    const once = reads
    expect(known('a')).toBe(true)
    expect(reads).toBe(once)
    expect(known('b')).toBe(false)
    expect(known('gone')).toBe(false)
  })
})

describe('ingredientsKnown', () => {
  const known = (ingredients: unknown) => ingredientsKnown(recipe('a', 'x', { ingredients: ingredients as IdeaRecipe['ingredients'] }))

  it('is true with an ingredient that can be read, also beside a heading or a line without a food', () => {
    expect(known([{ item: 'peanuts', quantity: '', unit: '' }])).toBe(true)
    expect(known(['For the sauce:', '2 cups', '1 cup rice'])).toBe(true)
  })

  it.each([
    ['none', []],
    ['only a heading', [{ item: 'For the sauce:', quantity: '', unit: '' }]],
    ['only an amount', [{ item: '', quantity: '2', unit: 'cups' }]],
    ['text in place of a list', 'peanuts'],
    ['nothing at all', null],
    ['an entry in another form, which the food rules never see', [{ item: 'rice', quantity: '', unit: '' }, { name: 'peanuts' }]],
    ['an empty entry', [{ item: 'rice', quantity: '', unit: '' }, null]],
  ])('is false with %s', (_what, ingredients) => {
    expect(known(ingredients)).toBe(false)
  })

  it('comes with each idea, for the recipe as it is now', () => {
    const recipes = [recipe('a', 'rice'), recipe('b', 'x', { ingredients: [] })]
    const made = calculate(sources({ recipes }))
    expect(suitableIdeas(made, made.sources).map((i) => [i.recipeId, i.ingredientsKnown]).sort()).toEqual([['a', true], ['b', false]])
  })
})
