// @vitest-environment jsdom
/**
 * The Meals tab with several dishes per meal (#308), rendered: a filled cell opens the meal sheet, "Add dish" opens
 * the picker in add mode, which appends (never replaces) and still asks "Check this recipe" before a recipe that
 * breaks a restriction; an empty cell still plans with the picker; a linked dish opens its recipe; "Remove meal"
 * removes it. The repository calls behind each are covered in lib/meal-plan/several-dishes.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement, type ReactNode } from 'react'
import { mount } from '../testing/mount'
import { weekDateKeys } from '../../lib/meal-week'

const state = vi.hoisted(() => ({
  alerts: [] as { title: string; message?: string; buttons?: { text: string; onPress?: () => void }[] }[],
  meals: [] as unknown[],
  push: [] as string[],
  calls: [] as { hook: string; input: unknown }[],
}))

vi.mock('react-native', async () => {
  const { createElement: h } = await import('react')
  const { reactNativeMock } = await import('../testing/rn-dom-mock')
  return {
    ...reactNativeMock,
    ActivityIndicator: () => null,
    RefreshControl: () => null,
    FlatList: ({ data, renderItem, ListEmptyComponent }: { data: unknown[]; renderItem: (x: { item: unknown }) => ReactNode; ListEmptyComponent?: ReactNode }) =>
      h('div', null, data.length === 0 ? ListEmptyComponent : data.map((item, i) => h('div', { key: i }, renderItem({ item })))),
    Alert: {
      alert: (title: string, message?: string, buttons?: { text: string; onPress?: () => void }[]) => state.alerts.push({ title, message, buttons }),
    },
  }
})
vi.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}))
vi.mock('expo-router', () => ({ useRouter: () => ({ push: (r: string) => state.push.push(r) }) }))
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
vi.mock('../../theme', () => ({
  useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }), accent: 'accent' }),
  withAlpha: (c: string) => c,
  MIN_TAP_TARGET: 44,
}))
vi.mock('../../contexts/HouseholdContext', () => ({
  useHousehold: () => ({
    household: { id: 'h1', settings: { meal_preferences: { dietary_restrictions: ['nut-free'] } } },
    isLoading: false,
    timezone: 'UTC',
  }),
}))
vi.mock('../layout/ScreenContainer', () => ({
  ScreenContainer: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}))
vi.mock('../../hooks/useBreakpoint', () => ({ useBreakpoint: () => ({ width: 1000, breakpoint: 'regular' }) }))
vi.mock('../../hooks/useLayoutWidth', () => ({ useLayoutWidth: () => [0, () => {}] }))
vi.mock('../../hooks/usePresented', () => ({ usePresented: (v: boolean) => v }))
vi.mock('../../hooks/useAddedToast', () => ({ useAddedToast: () => ({ toast: null, dismiss: () => {}, onAdded: () => {} }) }))
vi.mock('../../hooks/queries/useMealsQuery', () => ({
  useMealsQuery: () => ({ data: state.meals, isLoading: false, refetch: () => {} }),
}))
vi.mock('../../hooks/queries/useRecipesQuery', () => ({ useRecipesQuery: () => ({ data: RECIPES }) }))
vi.mock('../../hooks/mutations/useMealMutations', () => {
  const mutation = (hook: string) => () => ({
    isPending: false,
    mutateAsync: async (input: unknown) => {
      state.calls.push({ hook, input })
      return null
    },
  })
  return { usePlanMeal: mutation('plan'), useEditMealDishes: mutation('dishes'), useRemoveMeal: mutation('remove') }
})
vi.mock('./RecipeCard', () => ({
  RecipeCard: ({ recipe, onSelect }: { recipe: { title: string }; onSelect: (r: unknown) => void }) =>
    createElement('div', { role: 'button', 'aria-label': `Recipe ${recipe.title}`, onClick: () => onSelect(recipe) }),
}))
vi.mock('./PlanWeekSheet', () => ({ PlanWeekSheet: () => null }))
vi.mock('./AddWeekToListSheet', () => ({ AddWeekToListSheet: () => null }))
vi.mock('../pantry/PantryToast', () => ({ PantryToast: () => null }))

const RECIPES = vi.hoisted(() => [
  { id: 'tacos', household_id: 'h1', title: 'Tacos', ingredients: ['8 tortillas'], tags: [] },
  { id: 'satay', household_id: 'h1', title: 'Satay sauce', ingredients: ['2 tbsp peanut butter'], tags: [] },
])

const { default: MealsScreen } = await import('../../app/(tabs)/meals/index')
const { dayKeyLabel } = await import('../../lib/dates')

const WEEK = weekDateKeys(new Date(), 'UTC')
const TUESDAY = WEEK[1]
const DAY = dayKeyLabel(TUESDAY)
const meal = (over: Record<string, unknown> = {}) => ({
  id: 'm1',
  household_id: 'h1',
  date: TUESDAY,
  meal_type: 'dinner',
  title: 'Tacos',
  recipe_id: 'tacos',
  first_dish_id: null,
  extra_dishes: [{ id: 'd2', title: 'Rice', recipe_id: null }],
  member_ids: [],
  created_at: '2026-12-01T00:00:00.000Z',
  updated_at: '2026-12-01T00:00:00.000Z',
  recipe: RECIPES[0],
  ...over,
})

const byLabel = (host: HTMLElement, label: string) => {
  const el = host.querySelector<HTMLElement>(`[aria-label="${label}"]`)
  if (!el) throw new Error(`nothing labelled "${label}"`)
  return el
}
const headers = (host: HTMLElement) => Array.from(host.querySelectorAll('[role="header"]')).map((h) => h.textContent)
const flush = () => new Promise((r) => setTimeout(r, 0))

beforeEach(() => {
  state.alerts = []
  state.push = []
  state.calls = []
  state.meals = [meal()]
})
afterEach(() => {
  document.body.innerHTML = ''
})

describe('the Meals tab with several dishes per meal', () => {
  it('a filled cell reads its dishes and opens the meal sheet', () => {
    const { host, act } = mount(createElement(MealsScreen))
    const cell = byLabel(host, `Dinner, ${DAY}: Tacos and Rice.`)
    act(() => cell.click())
    expect(headers(host)).toContain(`Dinner · ${DAY}`)
    expect(byLabel(host, 'Move Rice up')).toBeTruthy()
    expect(state.push).toEqual([])
  })

  it('"Add dish" opens the picker in add mode, which asks before a flagged recipe and appends instead of replacing', async () => {
    const { host, act } = mount(createElement(MealsScreen))
    act(() => byLabel(host, `Dinner, ${DAY}: Tacos and Rice.`).click())
    act(() => byLabel(host, 'Add dish').click())
    expect(headers(host)).toContain(`Add a dish: Dinner · ${DAY}`)

    act(() => byLabel(host, 'Recipe Satay sauce').click())
    expect(state.alerts.map((a) => a.title)).toEqual(['Check this recipe'])
    expect(state.alerts[0].message).toContain('Satay sauce')
    expect(state.calls).toEqual([])

    await act(async () => {
      state.alerts[0].buttons!.find((b) => b.text === 'Add anyway')!.onPress!()
      await flush()
    })
    expect(state.calls).toEqual([{ hook: 'dishes', input: { kind: 'add', mealId: 'm1', title: 'Satay sauce', recipeId: 'satay' } }])
    // Back on the meal sheet, not closed.
    expect(headers(host)).toContain(`Dinner · ${DAY}`)
  })

  it('a typed dish in add mode is appended to the meal', async () => {
    const { host, act } = mount(createElement(MealsScreen))
    act(() => byLabel(host, `Dinner, ${DAY}: Tacos and Rice.`).click())
    act(() => byLabel(host, 'Add dish').click())
    const input = byLabel(host, 'Custom dish name') as HTMLInputElement
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Beans')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      byLabel(host, 'Add custom dish').click()
      await flush()
    })
    expect(state.calls).toEqual([{ hook: 'dishes', input: { kind: 'add', mealId: 'm1', title: 'Beans', recipeId: null } }])
  })

  it('Back in add mode returns to the meal sheet without adding', () => {
    const { host, act } = mount(createElement(MealsScreen))
    act(() => byLabel(host, `Dinner, ${DAY}: Tacos and Rice.`).click())
    act(() => byLabel(host, 'Add dish').click())
    act(() => byLabel(host, 'Back to the meal').click())
    expect(headers(host)).toContain(`Dinner · ${DAY}`)
    expect(state.calls).toEqual([])
  })

  it('an empty cell still plans the slot with the picker', async () => {
    const { host, act } = mount(createElement(MealsScreen))
    act(() => byLabel(host, `Add Lunch for ${DAY}`).click())
    expect(headers(host)).toContain(`Lunch · ${DAY}`)
    await act(async () => {
      byLabel(host, 'Recipe Tacos').click()
      await flush()
    })
    expect(state.calls).toEqual([{ hook: 'plan', input: { date: TUESDAY, mealType: 'lunch', title: 'Tacos', recipeId: 'tacos' } }])
  })

  it('a linked dish opens its recipe, closing the sheet first', () => {
    const { host, act } = mount(createElement(MealsScreen))
    act(() => byLabel(host, `Dinner, ${DAY}: Tacos and Rice.`).click())
    act(() => byLabel(host, 'Open the recipe for Tacos').click())
    expect(state.push).toEqual(['/recipe/tacos'])
    expect(headers(host)).not.toContain(`Dinner · ${DAY}`)
  })

  it('sheet changes go through the dish operations; "Remove meal" removes it after the confirmation', async () => {
    const { host, act } = mount(createElement(MealsScreen))
    act(() => byLabel(host, `Dinner, ${DAY}: Tacos and Rice.`).click())
    await act(async () => {
      byLabel(host, 'Move Rice up').click()
      await flush()
    })
    expect(state.calls).toEqual([{ hook: 'dishes', input: { kind: 'reorder', mealId: 'm1', orderedIds: ['d2', 'm1'] } }])
    act(() => byLabel(host, 'Remove meal').click())
    await act(async () => {
      state.alerts[0].buttons!.find((b) => b.text === 'Remove meal')!.onPress!()
      await flush()
    })
    expect(state.calls[1]).toEqual({ hook: 'remove', input: 'm1' })
    expect(headers(host)).not.toContain(`Dinner · ${DAY}`)
  })

  it('a flagged extra dish puts the badge on the cell and its warning in the cell sentence', () => {
    state.meals = [meal({ extra_dishes: [{ id: 'd2', title: 'Satay sauce', recipe_id: 'satay' }] })]
    const { host } = mount(createElement(MealsScreen))
    const cell = host.querySelector<HTMLElement>(`[aria-label^="Dinner, ${DAY}: Tacos and Satay sauce."]`)!
    expect(cell.getAttribute('aria-label')).toMatch(/ Warning: Satay sauce: .*peanut.*\.$/i)
    expect(cell.textContent).toContain('Check diet')
  })
})
