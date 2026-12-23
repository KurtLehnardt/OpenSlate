// @vitest-environment jsdom
/**
 * The Meals tab with several dishes per meal (#308), rendered: a filled cell opens the meal sheet, "Add dish" opens
 * the picker in add mode, which appends (never replaces) and still asks "Check this recipe" before a recipe that
 * breaks a restriction; an empty cell still plans with the picker; a linked dish opens its recipe; "Remove meal"
 * removes it. The repository calls behind each are covered in lib/meal-plan/several-dishes.test.ts.
 * Meals for some members (#309): the member filter row, avatars in cells and the sheet's "For" chips; the
 * repository side (the linked event following, backup and restore) is in lib/meal-members.test.ts.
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
  pending: false,
  fail: null as string | null,
  members: [] as { id: string; name: string; color: string }[],
  announced: [] as string[],
  hasEvent: false,
  eventQueries: [] as unknown[],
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
    AccessibilityInfo: { ...reactNativeMock.AccessibilityInfo, announceForAccessibility: (m: string) => void state.announced.push(m) },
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
  readableOnLoose: (_c: string, fallback: string) => fallback,
  MIN_TAP_TARGET: 44,
}))
vi.mock('../../contexts/HouseholdContext', () => ({
  useHousehold: () => ({
    household: { id: 'h1', settings: { meal_preferences: { dietary_restrictions: ['nut-free'] } } },
    isLoading: false,
    timezone: 'UTC',
    members: state.members,
    currentMember: null,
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
vi.mock('../../hooks/queries/useMealHasEventQuery', () => ({
  useMealHasEventQuery: (mealId: string | null | undefined) => {
    state.eventQueries.push(mealId)
    return { data: mealId ? state.hasEvent : undefined }
  },
}))
vi.mock('../../hooks/mutations/useMealMutations', () => {
  const mutation = (hook: string) => () => ({
    isPending: state.pending,
    mutateAsync: async (input: unknown) => {
      state.calls.push({ hook, input })
      if (state.fail) throw new Error(state.fail)
      return null
    },
  })
  return {
    usePlanMeal: mutation('plan'),
    useEditMealDishes: mutation('dishes'),
    useRemoveMeal: mutation('remove'),
    useSetMealMembers: mutation('members'),
  }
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
  { id: 'long', household_id: 'h1', title: 'Long '.repeat(50), ingredients: ['1 egg'], tags: [] },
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
  state.pending = false
  state.fail = null
  state.members = []
  state.announced = []
  state.hasEvent = false
  state.eventQueries = []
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

  it('a linked dish with a warning reads its link, then its warning, then its buttons', () => {
    state.meals = [meal({ extra_dishes: [{ id: 'd2', title: 'Satay sauce', recipe_id: 'satay' }] })]
    const { host, act } = mount(createElement(MealsScreen))
    act(() => host.querySelector<HTMLElement>(`[aria-label^="Dinner, ${DAY}: Tacos and Satay sauce."]`)!.click())
    const row = host.querySelector<HTMLElement>('[data-testid="dish-d2"]')!
    const labels = Array.from(row.querySelectorAll('[aria-label]')).map((e) => e.getAttribute('aria-label')!)
    expect(labels[0]).toBe('Open the recipe for Satay sauce')
    expect(labels[1]).toMatch(/^Warning: Satay sauce: .*peanut/i)
    expect(labels.slice(2)).toEqual(['Rename Satay sauce', 'Move Satay sauce up', 'Move Satay sauce down', 'Remove Satay sauce'])
  })

  it('removing the last dish through the screen asks first, then sends the confirmation with the removal', async () => {
    state.meals = [meal({ extra_dishes: [] })]
    const { host, act } = mount(createElement(MealsScreen))
    act(() => byLabel(host, `Dinner, ${DAY}: Tacos.`).click())
    act(() => byLabel(host, 'Remove Tacos').click())
    expect(state.calls).toEqual([])
    expect(state.alerts.map((a) => a.title)).toEqual(['Remove this meal?'])
    await act(async () => {
      state.alerts[0].buttons!.find((b) => b.text === 'Remove meal')!.onPress!()
      await flush()
    })
    expect(state.calls).toEqual([{ hook: 'dishes', input: { kind: 'remove', mealId: 'm1', dishId: 'm1', confirmedLast: true } }])
  })

  it('removing one of several dishes goes at once, unconfirmed, so a stale last dish is still refused', async () => {
    const { host, act } = mount(createElement(MealsScreen))
    act(() => byLabel(host, `Dinner, ${DAY}: Tacos and Rice.`).click())
    await act(async () => {
      byLabel(host, 'Remove Rice').click()
      await flush()
    })
    expect(state.alerts).toEqual([])
    expect(state.calls).toEqual([{ hook: 'dishes', input: { kind: 'remove', mealId: 'm1', dishId: 'd2', confirmedLast: false } }])
  })

  it('every sheet control waits while a change is saved (until the refetch lands)', () => {
    state.pending = true
    const { host, act } = mount(createElement(MealsScreen))
    act(() => byLabel(host, `Dinner, ${DAY}: Tacos and Rice.`).click())
    for (const label of ['Remove Rice', 'Move Rice up', 'Rename Tacos', 'Add dish', 'Remove meal']) {
      expect(byLabel(host, label).getAttribute('aria-disabled')).toBe('true')
    }
  })

  it('a refused change is shown in the sheet, which stays open', async () => {
    state.fail = "That is now this meal's only dish. Remove it again to remove the meal."
    const { host, act } = mount(createElement(MealsScreen))
    act(() => byLabel(host, `Dinner, ${DAY}: Tacos and Rice.`).click())
    await act(async () => {
      byLabel(host, 'Remove Rice').click()
      await flush()
    })
    expect(host.textContent).toContain("That is now this meal's only dish.")
    expect(headers(host)).toContain(`Dinner · ${DAY}`)
  })

  it('the sheet closes when its meal is gone (its last dish removed, or removed on another device)', () => {
    const m = mount(createElement(MealsScreen))
    m.act(() => byLabel(m.host, `Dinner, ${DAY}: Tacos and Rice.`).click())
    expect(headers(m.host)).toContain(`Dinner · ${DAY}`)
    state.meals = []
    m.rerender(createElement(MealsScreen))
    expect(headers(m.host)).not.toContain(`Dinner · ${DAY}`)
    expect(byLabel(m.host, `Add Dinner for ${DAY}`)).toBeTruthy()
  })

  it('the sheet closes rather than going blank when the week is not loaded (a failed query, a week rollover)', () => {
    const m = mount(createElement(MealsScreen))
    m.act(() => byLabel(m.host, `Dinner, ${DAY}: Tacos and Rice.`).click())
    state.meals = undefined as never
    m.rerender(createElement(MealsScreen))
    expect(headers(m.host)).not.toContain(`Dinner · ${DAY}`)
    expect(m.host.querySelector('[data-modal]')).toBeNull()
  })

  it('a recipe title longer than a dish name allows is cut to 200 characters in add mode', async () => {
    const { host, act } = mount(createElement(MealsScreen))
    act(() => byLabel(host, `Dinner, ${DAY}: Tacos and Rice.`).click())
    act(() => byLabel(host, 'Add dish').click())
    await act(async () => {
      byLabel(host, `Recipe ${'Long '.repeat(50)}`).click()
      await flush()
    })
    const input = state.calls[0].input as { title: string; recipeId: string }
    expect(input.recipeId).toBe('long')
    expect(input.title).toBe('Long '.repeat(40).trim())
  })
})

describe('the Meals tab with meals for some members', () => {
  const FAMILY = [
    { id: 'ann', name: 'Ann', color: 'memberRed' },
    { id: 'bo', name: 'Bo', color: 'memberGreen' },
    { id: 'cy', name: 'Cy', color: 'memberBlue' },
  ]
  const WEDNESDAY = WEEK[2]
  const WED = dayKeyLabel(WEDNESDAY)
  const cellLabels = (host: HTMLElement) =>
    Array.from(host.querySelectorAll<HTMLElement>('[aria-label]'))
      .map((e) => e.getAttribute('aria-label')!)
      .filter((l) => l.startsWith('Dinner, '))

  beforeEach(() => {
    state.members = FAMILY
    state.meals = [
      meal({ extra_dishes: [], title: 'Fish fingers', recipe_id: null, recipe: null, member_ids: ['bo', 'cy'] }),
      meal({ id: 'm2', date: WEDNESDAY, title: 'Soup', recipe_id: null, recipe: null, extra_dishes: [], member_ids: [] }),
    ]
  })

  it('a cell names the members in its sentence and shows their avatars', () => {
    const { host } = mount(createElement(MealsScreen))
    expect(cellLabels(host)).toEqual([`Dinner, ${DAY}: Fish fingers. For Bo and Cy.`, `Dinner, ${WED}: Soup.`])
    expect(host.querySelectorAll('[data-testid="meal-cell-avatars"]')).toHaveLength(1)
  })

  it('the filter row has an "All" chip and one per member, each at least 44 points, read as meal filters', () => {
    const { host } = mount(createElement(MealsScreen))
    const bar = byLabel(host, 'Show meals for')
    const chips = Array.from(bar.querySelectorAll<HTMLElement>('[role="button"]'))
    expect(chips.map((c) => c.getAttribute('aria-label'))).toEqual(['All members', 'Ann', 'Bo', 'Cy'])
    expect(chips[0].getAttribute('aria-selected')).toBe('true')
    expect(chips[0].getAttribute('data-hint')).toBe('Tap to show meals for every member')
    expect(chips[1].getAttribute('data-hint')).toBe('Tap to show only meals for this member and the whole family')
  })

  it('a meal for some members shows only for them when filtered, and for everyone when no member is selected', () => {
    const { host, act } = mount(createElement(MealsScreen))
    const bar = byLabel(host, 'Show meals for')
    act(() => bar.querySelector<HTMLElement>('[aria-label="Ann"]')!.click())
    expect(state.announced).toEqual(['Showing meals for Ann'])
    // Ann is not one of the meal's members: its dishes are hidden, the whole family's soup still shows.
    expect(cellLabels(host)).toEqual([`Dinner, ${DAY}: planned for other members.`, `Dinner, ${WED}: Soup.`])
    expect(host.querySelector(`[aria-label="Add Dinner for ${DAY}"]`)).toBeNull()

    act(() => bar.querySelector<HTMLElement>('[aria-label="Bo"]')!.click())
    expect(cellLabels(host)).toEqual([`Dinner, ${DAY}: Fish fingers. For Bo and Cy.`, `Dinner, ${WED}: Soup.`])

    act(() => byLabel(host, 'All members').click())
    expect(state.announced.at(-1)).toBe('Showing meals for everyone')
    expect(cellLabels(host)).toEqual([`Dinner, ${DAY}: Fish fingers. For Bo and Cy.`, `Dinner, ${WED}: Soup.`])
  })

  it('a meal whose members have all been removed shows for everyone, under any filter', () => {
    state.members = FAMILY.filter((m) => m.id === 'ann')
    const { host, act } = mount(createElement(MealsScreen))
    act(() => byLabel(host, 'Show meals for').querySelector<HTMLElement>('[aria-label="Ann"]')!.click())
    expect(cellLabels(host)).toEqual([`Dinner, ${DAY}: Fish fingers.`, `Dinner, ${WED}: Soup.`])
    expect(host.querySelectorAll('[data-testid="meal-cell-avatars"]')).toHaveLength(0)
  })

  it('a slot the filter leaves out opens its meal sheet, never the picker', () => {
    const { host, act } = mount(createElement(MealsScreen))
    act(() => byLabel(host, 'Show meals for').querySelector<HTMLElement>('[aria-label="Ann"]')!.click())
    act(() => byLabel(host, `Dinner, ${DAY}: planned for other members.`).click())
    expect(headers(host)).toContain(`Dinner · ${DAY}`)
    expect(byLabel(host, 'For Bo').getAttribute('aria-selected')).toBe('true')
  })

  it('the sheet\'s "For" chips save who the meal is for through the members mutation', async () => {
    const { host, act } = mount(createElement(MealsScreen))
    act(() => byLabel(host, `Dinner, ${DAY}: Fish fingers. For Bo and Cy.`).click())
    expect(byLabel(host, 'For everyone').getAttribute('aria-selected')).toBe('false')
    await act(async () => {
      byLabel(host, 'For Ann').click()
      await flush()
    })
    await act(async () => {
      byLabel(host, 'For everyone').click()
      await flush()
    })
    expect(state.calls).toEqual([
      { hook: 'members', input: { mealId: 'm1', memberIds: ['bo', 'cy', 'ann'] } },
      { hook: 'members', input: { mealId: 'm1', memberIds: [] } },
    ])
  })

  it('a refused member change is shown in the sheet, which stays open', async () => {
    state.fail = 'A meal can only be for members of the household.'
    const { host, act } = mount(createElement(MealsScreen))
    act(() => byLabel(host, `Dinner, ${WED}: Soup.`).click())
    await act(async () => {
      byLabel(host, 'For Ann').click()
      await flush()
    })
    expect(host.textContent).toContain('A meal can only be for members of the household.')
    expect(state.announced).toContain('A meal can only be for members of the household.')
    expect(headers(host)).toContain(`Dinner · ${WED}`)
  })

  it('the sheet says the calendar event follows "For" when the open meal has one', () => {
    state.hasEvent = true
    const { host, act } = mount(createElement(MealsScreen))
    expect(host.textContent).not.toContain('This meal has a calendar event.')
    act(() => byLabel(host, `Dinner, ${WED}: Soup.`).click())
    expect(state.eventQueries.at(-1)).toBe('m2')
    expect(host.querySelector('[data-testid="meal-for"]')!.textContent).toContain('This meal has a calendar event.')
  })

  it('every sheet chip waits while a change is saved', () => {
    state.pending = true
    const { host, act } = mount(createElement(MealsScreen))
    act(() => byLabel(host, `Dinner, ${WED}: Soup.`).click())
    for (const label of ['For everyone', 'For Ann', 'For Bo', 'For Cy']) expect(byLabel(host, label).getAttribute('aria-disabled')).toBe('true')
  })

  it('a household without members shows no filter row and no "For" chips', () => {
    state.members = []
    const { host, act } = mount(createElement(MealsScreen))
    expect(host.querySelector('[aria-label="Show meals for"]')).toBeNull()
    act(() => byLabel(host, `Dinner, ${WED}: Soup.`).click())
    expect(host.querySelector('[data-testid="meal-for"]')).toBeNull()
  })
})
