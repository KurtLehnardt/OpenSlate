// @vitest-environment jsdom
/**
 * What the hook of Plan my week adds to lib/meal-plan/review.ts: the last look before a choice, how far the history is
 * read, the food settings that arrive while the sheet is open, and rows that wait for their words. The whole way is in
 * integration/journeys/plan-week-swap.test.tsx.
 */
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '../components/testing/mount'

interface Row { id: string; title: string; ingredients: { item: string; quantity: string; unit: string }[]; tags: string[] }
const dish = (i: number): Row => ({ id: `d${i}`, title: `Dish ${i}`, ingredients: [{ item: `thing${i}`, quantity: '1', unit: 'cup' }], tags: [] })

const state = vi.hoisted(() => ({ settings: {} as object, recipes: [] as object[], household: null as object | null, history: [] as unknown[][], ideas: undefined as object | undefined }))
const read = (data: unknown) => ({ data, isError: false })
const nothing = vi.hoisted(() => ({ rows: [] as object[], history: { meals: [], series: [] } }))
vi.mock('react-native', () => ({}))
vi.mock('expo-secure-store', () => ({}))
vi.mock('../lib/logger', () => ({ logError: () => {} }))
vi.mock('../contexts/HouseholdContext', () => ({ useHousehold: () => state.household }))
vi.mock('./queries/useMealsQuery', () => ({ useMealsQuery: () => read(nothing.rows) }))
vi.mock('./queries/useMealSeriesQuery', () => ({ useMealSeriesQuery: () => read(nothing.rows) }))
vi.mock('./queries/useRecipesQuery', () => ({ useRecipesQuery: () => read(state.recipes) }))
vi.mock('./queries/usePantryQuery', () => ({ usePantryQuery: () => read(nothing.rows) }))
vi.mock('./queries/useListsQuery', () => ({ useListsQuery: () => read(nothing.rows) }))
vi.mock('./useIdeaSettings', () => ({ useIdeaSettings: () => state.ideas }))
vi.mock('./queries/useMealHistoryQuery', () => ({
  useMealHistoryQuery: (...args: unknown[]) => {
    state.history.push(args)
    return read(nothing.history)
  },
}))

const { useMealPlanReview } = await import('./useMealPlanReview')

const START = '2026-12-07'
const THU = '2026-12-10|dinner'
let review: ReturnType<typeof useMealPlanReview>
function Sheet({ active = true }: { active?: boolean }) {
  review = useMealPlanReview(START, active)
  return null
}
const set = (settings: object) => {
  state.settings = settings
  state.household = { household: { id: 'h', settings }, timezone: 'UTC', members: [] }
}
const open = async () => {
  const mounted = mount(createElement(Sheet))
  // The history, the plan and the words under the rows: each starts its timer in an effect of the drawing before.
  const settle = async () => {
    for (let i = 0; i < 4; i++) await mounted.act(async () => void (await vi.advanceTimersByTimeAsync(1000)))
  }
  await settle()
  return { ...mounted, settle }
}
const ids = () => review.state.plan!.slots.map((s) => s.recipeId!)
const free = () => state.recipes.map((r) => (r as Row).id).filter((id) => !ids().includes(id))

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-07T09:00:00Z') })
  state.recipes = Array.from({ length: 12 }, (_, i) => dish(i))
  state.history = []
  state.ideas = undefined
  set({})
})
afterEach(() => void vi.useRealTimers())

describe('choose', () => {
  it('takes a recipe that may be planned', async () => {
    const { act, unmount } = await open()
    const [wanted] = free()
    act(() => review.choose(THU, wanted))
    expect(ids()[3]).toBe(wanted)
    expect(review.state.notice).toBeNull()
    unmount()
  })

  it.each([
    ['a dish of the week', () => ids()[0]],
    ['a deleted recipe', () => 'gone'],
    ['a dish that the family does not eat', () => 'nuts'],
  ])('refuses %s and says so', async (_what, pick) => {
    state.recipes = [...state.recipes, { ...dish(99), id: 'nuts', ingredients: [{ item: 'peanuts', quantity: '1', unit: 'cup' }] }]
    set({ meal_plan: { exclude_ingredients: ['peanut'] } })
    const { act, unmount } = await open()
    const before = ids()
    act(() => review.choose(THU, pick()))
    expect(ids()).toEqual(before)
    expect(review.state.chosen).toEqual({})
    expect(review.state.notice).toBe('That recipe cannot be planned any more.')
    unmount()
  })
})

describe('what was put aside', () => {
  it('goes to Swap: "Never suggest", and "Not tonight" until its day is over', async () => {
    const { rerender, unmount } = await open()
    expect(review.data.putAside).toEqual([])
    state.ideas = { enabled: true, never: ['d1'], dismissed: { d2: '2026-12-07', d3: '2026-12-06' } }
    rerender(createElement(Sheet))
    expect(review.data.putAside).toEqual(['d1', 'd2'])
    unmount()
  })
})

describe('the history', () => {
  it.each([
    [undefined, '2026-12-20'],
    [14, '2026-12-26'],
  ])('is read until the no-repeat window of %s days after the week ends', async (no_repeat_days, through) => {
    set({ meal_plan: { no_repeat_days } })
    const { unmount } = await open()
    expect(state.history.at(-1)).toEqual(['plan', '2026-12-07', through, true])
    unmount()
  })
})

describe('food settings that arrive while the sheet is open', () => {
  it('count at once, end the choice they forbid, and say so', async () => {
    const { act, rerender, settle, unmount } = await open()
    const [wanted] = free()
    act(() => review.choose(THU, wanted))
    set({ meal_plan: { exclude_ingredients: [`thing${wanted.slice(1)}`] } })
    rerender(createElement(Sheet))
    await settle()
    expect(ids()).not.toContain(wanted)
    expect(review.state.chosen).toEqual({})
    expect(review.state.notice).toBe(`Dish ${wanted.slice(1)} does not fit your food settings any more. Thu 10 Dinner was planned again.`)
    unmount()
  })

  it('a diet is added to the ones of this visit, and one that was turned off here stays off', async () => {
    set({ meal_plan: { diet: ['vegetarian'] } })
    const { act, rerender, unmount } = await open()
    act(() => review.dispatch({ type: 'options', patch: { diet: [] } }))
    set({ meal_plan: { diet: ['vegetarian', 'gluten-free'] } })
    rerender(createElement(Sheet))
    expect(review.state.options.diet).toEqual(['gluten-free'])
    unmount()
  })
})

describe('the rows', () => {
  it('stay as they are until the words of a chosen dish are there', async () => {
    const { act, settle, unmount } = await open()
    const before = review.rows
    expect(review.rowsPending).toBe(false)
    const [wanted] = free()
    act(() => review.choose(THU, wanted))
    expect(review.rows).toBe(before)
    expect(review.rowsPending).toBe(true)
    await settle()
    expect(review.rowsPending).toBe(false)
    expect(review.rows[3]).toMatchObject({ title: `Dish ${wanted.slice(1)}`, reasons: ['Not planned in the last year.'] })
    unmount()
  })

  it('keep what they say while a new plan is made', async () => {
    const { act, settle, unmount } = await open()
    const lines = review.rows.map((r) => r.reasons)
    act(() => review.dispatch({ type: 'options', patch: { excludeIngredients: ['thing11'] } }))
    expect(review.state.busy).toBe(true)
    expect(review.rows.map((r) => r.reasons)).toEqual(lines)
    await settle()
    expect(review.state.busy).toBe(false)
    expect(review.rowsPending).toBe(false)
    unmount()
  })
})
