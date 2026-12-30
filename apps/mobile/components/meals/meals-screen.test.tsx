// @vitest-environment jsdom
/**
 * The Meals tab with several dishes per meal (#308), rendered: a filled cell opens the meal sheet, "Add dish" opens
 * the picker in add mode, which appends (never replaces) and still asks "Check this recipe" before a recipe that
 * breaks a restriction; an empty cell still plans with the picker; a linked dish opens its recipe; "Remove meal"
 * removes it. The repository calls behind each are covered in lib/meal-plan/several-dishes.test.ts.
 * Meals for some members (#309): the member filter row, avatars in cells and the sheet's "For" chips; the
 * repository side (the linked event following, backup and restore) is in lib/meal-members.test.ts.
 * Repeating meals (#310): occurrences on the grid with the repeat glyph and the diet badge, the occurrence's Skip,
 * Edit and Stop with their confirmations, "This day only" / "This and future days", making a meal repeat and
 * changing that repeat (the same series, its effective end). The rows each change writes are in
 * lib/meal-repeat-flows.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement, type ContextType, type ReactNode } from 'react'
import { mount } from '../testing/mount'
import { layout } from '../testing/rn-dom-mock'
import { weekDateKeys, weekRangeLabel } from '../../lib/meal-week'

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
  series: [] as unknown[],
  sheets: [] as { opts: { options: string[]; title?: string; cancelButtonIndex?: number; anchor?: number }; cb: (i: number) => void }[],
  os: 'ios' as string,
  isPad: false,
  lineagePlaceholder: false,
  params: {} as { week?: string },
  setParams: [] as unknown[],
  weekStart: null as 0 | 1 | 6 | null,
  displayLoaded: true,
}))

vi.mock('react-native', async () => {
  const { createElement: h } = await import('react')
  const { reactNativeMock } = await import('../testing/rn-dom-mock')
  return {
    ...reactNativeMock,
    // The content style too, so a test can see that the week's rows are given the whole height.
    ScrollView: ({ contentContainerStyle, ...props }: { contentContainerStyle?: unknown; children?: ReactNode }) =>
      contentContainerStyle
        ? h('div', { 'data-content-style': JSON.stringify(reactNativeMock.StyleSheet.flatten(contentContainerStyle)) }, h(reactNativeMock.ScrollView, props))
        : h(reactNativeMock.ScrollView, props),
    ActivityIndicator: () => null,
    RefreshControl: () => null,
    FlatList: ({ data, renderItem, ListEmptyComponent }: { data: unknown[]; renderItem: (x: { item: unknown }) => ReactNode; ListEmptyComponent?: ReactNode }) =>
      h('div', null, data.length === 0 ? ListEmptyComponent : data.map((item, i) => h('div', { key: i }, renderItem({ item })))),
    Alert: {
      alert: (title: string, message?: string, buttons?: { text: string; onPress?: () => void }[]) => state.alerts.push({ title, message, buttons }),
    },
    AccessibilityInfo: { ...reactNativeMock.AccessibilityInfo, announceForAccessibility: (m: string) => void state.announced.push(m) },
    ActionSheetIOS: {
      showActionSheetWithOptions: (opts: { options: string[] }, cb: (i: number) => void) => void state.sheets.push({ opts, cb }),
    },
    Platform: {
      ...reactNativeMock.Platform,
      get OS() {
        return state.os
      },
      get isPad() {
        return state.isPad
      },
    },
    findNodeHandle: (ref: unknown) => (ref ? 7 : null),
    useWindowDimensions: () => ({ width: 1000, height: 700, scale: 2, fontScale: 1 }),
  }
})
vi.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}))
vi.mock('expo-router', () => ({
  useRouter: () => ROUTER,
  useLocalSearchParams: () => state.params,
}))
// One router object, as expo-router gives, so an effect that depends on it does not run on every render.
const ROUTER = vi.hoisted(() => ({
  push: (r: string) => void state.push.push(r),
  setParams: (p: { week?: string }) => {
    state.setParams.push(p)
    // expo-router clears the param.
    if ('week' in p) state.params = {}
  },
}))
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
vi.mock('../../hooks/useAddedToast', () => ({ useAddedToast: () => ({ toast: null, dismiss: () => {}, showToast: () => {}, onAdded: () => {} }) }))
// The suggestion above the week has its own tests (components/recipe-ideas).
vi.mock('../recipe-ideas/MealIdeas', () => ({ MealIdeas: ({ active }: { active: boolean }) => (active ? createElement('div', { 'data-testid': 'ideas' }) : null) }))
vi.mock('../../lib/db/client', () => ({ getRepos: async () => ({}) }))
vi.mock('../../hooks/queries/useMealsQuery', () => ({
  useMealsQuery: () => ({ data: state.meals, isLoading: false, refetch: () => {} }),
}))
vi.mock('../../hooks/queries/useRecipesQuery', () => ({ useRecipesQuery: () => ({ data: RECIPES }) }))
vi.mock('../../hooks/queries/useMealSeriesQuery', () => ({
  useMealSeriesQuery: () => ({ data: state.series }),
  // Every series the test holds: lineageOf picks each lineage out of them.
  useSeriesLineagesQuery: () => ({ data: state.series, isPlaceholderData: state.lineagePlaceholder }),
}))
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
    useMealSeriesAction: mutation('series'),
  }
})
vi.mock('./RecipeCard', () => ({
  RecipeCard: ({ recipe, onSelect }: { recipe: { title: string }; onSelect: (r: unknown) => void }) =>
    createElement('div', { role: 'button', 'aria-label': `Recipe ${recipe.title}`, onClick: () => onSelect(recipe) }),
}))
vi.mock('./PlanWeekSheet', () => ({ PlanWeekSheet: () => createElement('div', { 'data-testid': 'plan-week' }) }))
vi.mock('../../hooks/useCalendarDisplay', () => ({
  useCalendarDisplay: () => ({ weekStart: state.weekStart, dimPast: false, shadeWeekends: false, loaded: state.displayLoaded }),
}))
vi.mock('./AddWeekToListSheet', () => ({ AddWeekToListSheet: () => createElement('div', { 'data-testid': 'week-to-list' }) }))
vi.mock('../pantry/PantryToast', () => ({
  PantryToast: ({ bottomOffset }: { bottomOffset?: number }) => createElement('div', { 'data-testid': 'toast', 'data-offset': String(bottomOffset) }),
}))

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
  state.series = []
  state.sheets = []
  state.os = 'ios'
  state.isPad = false
  state.lineagePlaceholder = false
  state.params = {}
  state.setParams = []
  state.weekStart = null
  state.displayLoaded = true
})
afterEach(() => {
  document.body.innerHTML = ''
})

describe('the action cards under the week', () => {
  const sheets = (host: HTMLElement) => Array.from(host.querySelectorAll('[data-testid="plan-week"], [data-testid="week-to-list"]')).map((e) => e.getAttribute('data-testid'))

  it.each([
    { card: 'Plan week', opens: ['plan-week'], push: [] },
    { card: 'Add to list', opens: ['week-to-list'], push: [] },
    { card: 'Recipes', opens: [], push: ['/recipe'] },
    { card: 'Pantry', opens: [], push: ['/pantry'] },
  ])('"$card" does what its button did', ({ card, opens, push }) => {
    const { host, act } = mount(createElement(MealsScreen))
    expect(sheets(host)).toEqual([])
    act(() => byLabel(host, card).click())
    expect(sheets(host)).toEqual(opens)
    expect(state.push).toEqual(push)
  })

  it('keeps the toast above the cards, by their height as laid out', () => {
    const { host, act } = mount(createElement(MealsScreen))
    const toast = () => host.querySelector('[data-testid="toast"]')!.getAttribute('data-offset')
    expect(toast()).toBe('0')
    act(() => layout(byLabel(host, 'Pantry').parentElement!.parentElement!, 856, 64))
    expect(toast()).toBe('64')
  })
})

describe('the whole week on the wall iPad', () => {
  const style = (el: Element, name = 'data-style') => JSON.parse(el.getAttribute(name) ?? '{}') as Record<string, number>
  const emptyCell = (host: HTMLElement) => byLabel(host, `Add Lunch for ${DAY}`)

  it('seven rows at their lowest fit what a 1024x768 iPad leaves them, with the suggestion above them', () => {
    const { host } = mount(createElement(MealsScreen))
    const row = style(emptyCell(host).parentElement!)
    const lowest = style(emptyCell(host)).minHeight + 2 * row.paddingVertical + row.borderBottomWidth
    // 748 under the status bar, less the week arrows (53), the member chips (61), the column names (32), the cards (64) and the
    // suggested dinner (53, components/recipe-ideas/recipe-ideas.test.tsx).
    expect(7 * lowest).toBeLessThanOrEqual(748 - 53 - 61 - 32 - 64 - 53)
  })

  it('roomy spacing pads a cell and leaves its least height, so that six whole days fit below the suggestion', async () => {
    const { TextSizeContext } = await import('../ui/Text')
    const value = { textScale: 1, osScale: 1, spacing: 'roomy' } as ContextType<typeof TextSizeContext>
    const normal = style(emptyCell(mount(createElement(MealsScreen)).host))
    const roomy = style(emptyCell(mount(createElement(TextSizeContext.Provider, { value }, createElement(MealsScreen))).host))
    expect(roomy.padding).toBeGreaterThan(normal.padding)
    expect([normal.minHeight, roomy.minHeight]).toEqual([60, 60])
  })

  it('the rows share the height that is left over', () => {
    const { host } = mount(createElement(MealsScreen))
    expect(style(host.querySelector('[data-content-style]')!, 'data-content-style').flexGrow).toBe(1)
    expect(style(emptyCell(host).parentElement!).flexGrow).toBe(1)
  })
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

// --- Repeating meals (#310) ------------------------------------------------------------------------------------------

const { repeatSeriesId, splitSeriesId } = await import('../../lib/meal-series')
const { addDays } = await import('../../lib/task-schedule')
const { formatChipDate } = await import('../../lib/date-chips')

const MONDAY = WEEK[0]
/** A repeating dinner: every day from Monday unless `over` says otherwise. */
const series = (over: Record<string, unknown> = {}) => ({
  id: 's1',
  household_id: 'h1',
  meal_type: 'dinner',
  title: 'Taco night',
  recipe_id: null,
  first_dish_id: null,
  extra_dishes: [],
  member_ids: [],
  recurrence: 'RRULE:FREQ=DAILY',
  start_date: MONDAY,
  end_date: null,
  skip_dates: [],
  split_from: null,
  created_at: '2026-12-01T00:00:00.000Z',
  updated_at: '2026-12-01T00:00:00.000Z',
  ...over,
})
const seriesCalls = () => state.calls.filter((c) => c.hook === 'series').map((c) => c.input)
const labels = (host: HTMLElement) => Array.from(host.querySelectorAll('[aria-label]')).map((e) => e.getAttribute('aria-label'))
type Act = (fn: () => unknown) => unknown
const pressAlert = async (act: Act, text: string) => {
  const alert = state.alerts[state.alerts.length - 1]
  await act(async () => {
    alert.buttons!.find((b) => b.text === text)!.onPress?.()
    await flush()
  })
}
const pressSheet = async (act: Act, text: string) => {
  const sheet = state.sheets[state.sheets.length - 1]
  await act(async () => {
    sheet.cb(sheet.opts.options.indexOf(text))
    await flush()
  })
}
const typeInto = (act: Act, input: HTMLInputElement, text: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
const settle = (act: Act) =>
  act(async () => {
    await flush()
  })
/** The headings inside the page sheet (the week's label is a heading too). */
const sheetHeaders = (host: HTMLElement) => Array.from(host.querySelectorAll('[data-modal] [role="header"]')).map((h) => h.textContent)
const OCCURRENCE = `Dinner, ${DAY}: Taco night. Taco night repeats every day.`

describe('the Meals tab with repeating meals', () => {
  beforeEach(() => {
    state.meals = []
  })

  it('shows each occurrence on the grid with its sentence, and leaves a skipped day empty', () => {
    state.series = [series({ skip_dates: [WEEK[2]] })]
    const { host } = mount(createElement(MealsScreen))
    for (const day of WEEK) {
      if (day === WEEK[2]) expect(byLabel(host, `Add Dinner for ${dayKeyLabel(day)}`)).toBeTruthy()
      else expect(byLabel(host, `Dinner, ${dayKeyLabel(day)}: Taco night. Taco night repeats every day.`)).toBeTruthy()
    }
  })

  it("lists the day's meal first, then every repeat that falls on it", () => {
    state.meals = [meal()]
    state.series = [series()]
    const { host } = mount(createElement(MealsScreen))
    expect(byLabel(host, `Dinner, ${DAY}: Tacos, Rice and Taco night. Taco night repeats every day.`)).toBeTruthy()
  })

  it('an occurrence whose recipe breaks a restriction shows the badge and the warning in its sentence', () => {
    state.series = [series({ title: 'Satay sauce', recipe_id: 'satay' })]
    const { host } = mount(createElement(MealsScreen))
    const cell = host.querySelector<HTMLElement>(`[aria-label^="Dinner, ${DAY}: Satay sauce. Satay sauce repeats every day. Warning: Satay sauce: "]`)!
    expect(cell.getAttribute('aria-label')).toMatch(/peanut.*\.$/i)
    expect(cell.textContent).toContain('Check diet')
  })

  it('an occurrence-only slot opens the sheet with the repeat, Skip this day, Edit and Stop repeating, and offers to plan a meal', () => {
    state.series = [series()]
    const { host, act } = mount(createElement(MealsScreen))
    act(() => byLabel(host, OCCURRENCE).click())
    expect(sheetHeaders(host)).toEqual([`Dinner · ${DAY}`, 'Taco night: Repeats every day'])
    expect(labels(host)).toEqual(
      expect.arrayContaining([`Plan a meal for Dinner on ${DAY}`, `Skip Taco night on ${DAY}`, `Edit Taco night on ${DAY}`, `Stop repeating Taco night from ${DAY}`])
    )
    expect(labels(host)).not.toContain('Remove meal')
    expect(labels(host)).not.toContain('Make this meal repeat')
    // VoiceOver order: the plan button, then the repeat's heading, its buttons in reading order.
    const order = labels(host).filter((l) => /Skip|Edit Taco|Stop repeating|Plan a meal/.test(l ?? ''))
    expect(order).toEqual([`Plan a meal for Dinner on ${DAY}`, `Skip Taco night on ${DAY}`, `Edit Taco night on ${DAY}`, `Stop repeating Taco night from ${DAY}`])
  })

  it('Skip this day and Stop repeating ask first, then go to the repository for that day', async () => {
    state.series = [series()]
    const { host, act } = mount(createElement(MealsScreen))
    act(() => byLabel(host, OCCURRENCE).click())

    act(() => byLabel(host, `Skip Taco night on ${DAY}`).click())
    expect(state.alerts.at(-1)).toMatchObject({ title: 'Skip this day?', message: `Taco night will not be planned on ${DAY}. Its other days stay.` })
    await pressAlert(act, 'Cancel')
    expect(seriesCalls()).toEqual([])
    act(() => byLabel(host, `Skip Taco night on ${DAY}`).click())
    await pressAlert(act, 'Skip this day')
    expect(seriesCalls()).toEqual([{ kind: 'skipDay', seriesId: 's1', day: TUESDAY }])

    act(() => byLabel(host, `Stop repeating Taco night from ${DAY}`).click())
    expect(state.alerts.at(-1)).toMatchObject({ title: 'Stop repeating?', message: `Taco night will not be planned from ${DAY} on. The days before it stay.` })
    await pressAlert(act, 'Stop repeating')
    expect(seriesCalls().at(-1)).toEqual({ kind: 'stopFrom', seriesId: 's1', day: TUESDAY })
  })

  it("stopping on the repeat's first day says nothing of it is left", () => {
    state.series = [series({ start_date: TUESDAY })]
    const { host, act } = mount(createElement(MealsScreen))
    act(() => byLabel(host, OCCURRENCE).click())
    act(() => byLabel(host, `Stop repeating Taco night from ${DAY}`).click())
    expect(state.alerts.at(-1)!.message).toBe(`Taco night will not be planned on ${DAY} or any day after it.`)
  })

  it('Edit opens a draft; a dish change asks "This day only" or "This and future days" and sends the dishes with their ids', async () => {
    state.series = [series({ extra_dishes: [{ id: 'x2', title: 'Rice', recipe_id: null }] })]
    const { host, act } = mount(createElement(MealsScreen))
    act(() => byLabel(host, `Dinner, ${DAY}: Taco night and Rice. Taco night repeats every day.`).click())
    act(() => byLabel(host, `Edit Taco night on ${DAY}`).click())
    expect(sheetHeaders(host)[0]).toBe(`Edit Taco night · ${DAY}`)
    // The editor offers Daily and Weekly only, and no count end.
    expect(labels(host)).toEqual(expect.arrayContaining(['Repeat daily', 'Repeat weekly', 'Never ends', 'Ends on a date']))
    expect(labels(host)).not.toContain('Repeat monthly')
    expect(labels(host)).not.toContain('Repeat yearly')
    expect(labels(host)).not.toContain('Ends after a number of times')

    act(() => byLabel(host, 'Move Rice up').click())
    expect(seriesCalls()).toEqual([])
    act(() => byLabel(host, 'Save').click())
    expect(state.sheets.at(-1)!.opts.options).toEqual(['This day only', 'This and future days', 'Cancel'])
    await pressSheet(act, 'This day only')
    expect(seriesCalls()).toEqual([
      {
        kind: 'editDay',
        seriesId: 's1',
        day: TUESDAY,
        dishes: [
          { id: 'x2', title: 'Rice', recipe_id: null },
          { id: 's1', title: 'Taco night', recipe_id: null },
        ],
      },
    ])
    // Back on the sheet once saved.
    expect(sheetHeaders(host)[0]).toBe(`Dinner · ${DAY}`)
  })

  it('"This and future days" sends the change; Cancel sends nothing', async () => {
    state.series = [series()]
    const { host, act } = mount(createElement(MealsScreen))
    act(() => byLabel(host, OCCURRENCE).click())
    act(() => byLabel(host, `Edit Taco night on ${DAY}`).click())
    act(() => byLabel(host, 'Rename Taco night').click())
    typeInto(act, byLabel(host, 'New name for Taco night') as HTMLInputElement, 'Fish tacos')
    act(() => byLabel(host, 'Save the new name for Taco night').click())
    await settle(act)
    act(() => byLabel(host, 'Save').click())
    await pressSheet(act, 'Cancel')
    expect(seriesCalls()).toEqual([])
    act(() => byLabel(host, 'Save').click())
    await pressSheet(act, 'This and future days')
    expect(seriesCalls()).toEqual([
      { kind: 'editFrom', seriesId: 's1', day: TUESDAY, change: { dishes: [{ id: 's1', title: 'Fish tacos', recipe_id: null }] } },
    ])
  })

  it('a change to the repeat itself only applies from the day on, and on its first day it is "All days"', async () => {
    state.series = [series({ start_date: TUESDAY })]
    const { host, act } = mount(createElement(MealsScreen))
    act(() => byLabel(host, OCCURRENCE).click())
    act(() => byLabel(host, `Edit Taco night on ${DAY}`).click())
    act(() => byLabel(host, 'Repeat weekly').click())
    act(() => byLabel(host, 'Save').click())
    expect(state.sheets.at(-1)!.opts.options).toEqual(['All days', 'Cancel'])
    await pressSheet(act, 'All days')
    expect(seriesCalls()).toEqual([{ kind: 'editFrom', seriesId: 's1', day: TUESDAY, change: { recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=TU' } }])
  })

  it('the start weekday stays selected and locked, and weekly stops at 4 weeks', () => {
    state.series = [series({ recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=MO,TU' })]
    const { host, act } = mount(createElement(MealsScreen))
    act(() => byLabel(host, `Dinner, ${DAY}: Taco night. Taco night repeats every week on Mon, Tue.`).click())
    act(() => byLabel(host, `Edit Taco night on ${DAY}`).click())
    const tuesday = byLabel(host, 'Tuesday')
    expect(tuesday.getAttribute('aria-checked')).toBe('true')
    expect(tuesday.getAttribute('aria-disabled')).toBe('true')
    expect(tuesday.getAttribute('data-hint')).toBe('The first day always stays')
    act(() => tuesday.click())
    expect(byLabel(host, 'Tuesday').getAttribute('aria-checked')).toBe('true')
    for (let i = 0; i < 5; i++) {
      const more = host.querySelector<HTMLElement>('[aria-label="Increase Repeat interval in weeks"]')!
      act(() => more.click())
    }
    expect(host.querySelector('[data-testid="meal-repeat-summary"]')!.textContent).toBe('Every 4 weeks on Mon, Tue')
    expect(byLabel(host, 'Increase Repeat interval in weeks').getAttribute('aria-disabled')).toBe('true')
    // Daily has no interval at all.
    act(() => byLabel(host, 'Repeat daily').click())
    expect(host.querySelector('[aria-label="Increase Repeat interval in days"]')).toBeNull()
  })

  it('adding a recipe to a repeat asks first when it breaks a restriction, and writes nothing until the edit is saved', async () => {
    state.series = [series()]
    const { host, act } = mount(createElement(MealsScreen))
    act(() => byLabel(host, OCCURRENCE).click())
    act(() => byLabel(host, `Edit Taco night on ${DAY}`).click())
    act(() => byLabel(host, 'Add dish').click())
    act(() => byLabel(host, 'Recipe Satay sauce').click())
    expect(state.alerts.at(-1)!.title).toBe('Check this recipe')
    await pressAlert(act, 'Add anyway')
    expect(state.calls).toEqual([])
    expect(sheetHeaders(host)[0]).toBe(`Edit Taco night · ${DAY}`)
    expect(labels(host).some((l) => /^Warning: Satay sauce: .*peanut/i.test(l ?? ''))).toBe(true)
    act(() => byLabel(host, 'Save').click())
    await pressSheet(act, 'This and future days')
    expect(seriesCalls()).toEqual([
      {
        kind: 'editFrom',
        seriesId: 's1',
        day: TUESDAY,
        change: {
          dishes: [
            { id: 's1', title: 'Taco night', recipe_id: null },
            { title: 'Satay sauce', recipe_id: 'satay' },
          ],
        },
      },
    ])
  })

  it('a repeat keeps one dish in the draft; removing it from the day asks which days', async () => {
    state.series = [series()]
    const { host, act } = mount(createElement(MealsScreen))
    act(() => byLabel(host, OCCURRENCE).click())
    act(() => byLabel(host, `Edit Taco night on ${DAY}`).click())
    expect(byLabel(host, 'Remove Taco night').getAttribute('aria-disabled')).toBe('true')
    act(() => byLabel(host, 'Remove this repeating meal').click())
    expect(state.alerts).toEqual([])
    expect(state.sheets.at(-1)!.opts).toMatchObject({ title: 'Remove a repeating meal', options: ['This day only', 'This and future days', 'Cancel'] })
    await pressSheet(act, 'This day only')
    act(() => byLabel(host, `Edit Taco night on ${DAY}`).click())
    act(() => byLabel(host, 'Remove this repeating meal').click())
    await pressSheet(act, 'This and future days')
    expect(seriesCalls()).toEqual([
      { kind: 'skipDay', seriesId: 's1', day: TUESDAY },
      { kind: 'stopFrom', seriesId: 's1', day: TUESDAY },
    ])
  })

  it('on Android the prompt is an alert with the same choices', async () => {
    state.os = 'android'
    state.series = [series()]
    const { host, act } = mount(createElement(MealsScreen))
    act(() => byLabel(host, OCCURRENCE).click())
    act(() => byLabel(host, `Edit Taco night on ${DAY}`).click())
    act(() => byLabel(host, 'Remove this repeating meal').click())
    expect(state.sheets).toEqual([])
    expect(state.alerts.at(-1)!.buttons!.map((b) => b.text)).toEqual(['This day only', 'This and future days', 'Cancel'])
    await pressAlert(act, 'This and future days')
    expect(seriesCalls()).toEqual([{ kind: 'stopFrom', seriesId: 's1', day: TUESDAY }])
  })

  it('a refused repeat change is shown, and announced on iOS only (TalkBack reads the live region itself)', async () => {
    state.series = [series()]
    state.fail = 'This repeat no longer exists.'
    for (const os of ['ios', 'android']) {
      state.os = os
      state.announced = []
      const { host, act } = mount(createElement(MealsScreen))
      act(() => byLabel(host, OCCURRENCE).click())
      act(() => byLabel(host, `Skip Taco night on ${DAY}`).click())
      await pressAlert(act, 'Skip this day')
      expect(host.textContent).toContain('This repeat no longer exists.')
      expect(state.announced.filter((m) => m === 'This repeat no longer exists.'), os).toEqual(os === 'ios' ? ['This repeat no longer exists.'] : [])
      document.body.innerHTML = ''
    }
  })

  it('"Make this meal repeat" builds the rule with the meal\'s weekday and sends it with its end', async () => {
    state.meals = [meal()]
    const { host, act } = mount(createElement(MealsScreen))
    act(() => byLabel(host, `Dinner, ${DAY}: Tacos and Rice.`).click())
    act(() => byLabel(host, 'Make this meal repeat').click())
    expect(sheetHeaders(host)[0]).toBe('Make Tacos repeat')
    act(() => byLabel(host, 'Ends on a date').click())
    act(() => byLabel(host, formatChipDate(addDays(TUESDAY, 28))).click())
    act(() => byLabel(host, 'Save').click())
    await settle(act)
    expect(seriesCalls()).toEqual([{ kind: 'makeRepeat', mealId: 'm1', rule: 'RRULE:FREQ=WEEKLY;BYDAY=TU', endDate: addDays(TUESDAY, 28) }])
    expect(sheetHeaders(host)[0]).toBe(`Dinner · ${DAY}`)
  })

  it('a meal that repeats shows its day once and "Repeats …" in its sheet; changing it updates that series in place (N1)', async () => {
    const R = repeatSeriesId('m1')
    state.meals = [meal()]
    state.series = [series({ id: R, title: 'Tacos', recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=TU', start_date: TUESDAY, skip_dates: [TUESDAY] })]
    const { host, act } = mount(createElement(MealsScreen))
    // Its own day shows the meal once: the series skips it.
    act(() => byLabel(host, `Dinner, ${DAY}: Tacos and Rice.`).click())
    expect(host.querySelector('[data-testid="meal-repeat"]')!.textContent).toContain('Repeats every week on Tue')
    expect(labels(host)).not.toContain('Make this meal repeat')
    act(() => byLabel(host, 'Change how Tacos repeats').click())
    expect(sheetHeaders(host)[0]).toBe('Change how Tacos repeats')
    // Saving with nothing changed writes nothing.
    act(() => byLabel(host, 'Save').click())
    await settle(act)
    expect(seriesCalls()).toEqual([])
    act(() => byLabel(host, 'Change how Tacos repeats').click())
    // "On a date" starts on the first day the repeat shows, never the meal's own (skipped) day (#329 review, F3).
    act(() => byLabel(host, 'Ends on a date').click())
    act(() => byLabel(host, 'Save').click())
    await settle(act)
    expect(seriesCalls()).toEqual([{ kind: 'update', seriesId: R, change: { end_date: addDays(TUESDAY, 7) } }])
  })

  it('the repeat shows its effective end, not end_date, after a later member was emptied (N2)', () => {
    const R = repeatSeriesId('m1')
    const cut = addDays(TUESDAY, 14)
    state.meals = [meal()]
    state.series = [
      series({ id: R, title: 'Tacos', recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=TU', start_date: TUESDAY, skip_dates: [TUESDAY] }),
      series({ id: splitSeriesId(R, cut), split_from: R, title: 'Tacos', recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=TU', start_date: cut, end_date: cut, skip_dates: [cut] }),
    ]
    const { host, act } = mount(createElement(MealsScreen))
    act(() => byLabel(host, `Dinner, ${DAY}: Tacos and Rice.`).click())
    const last = dayKeyLabel(addDays(cut, -1))
    expect(host.querySelector('[data-testid="meal-repeat"]')!.textContent).toContain(`Repeats every week on Tue, until ${last}`)
    act(() => byLabel(host, 'Change how Tacos repeats').click())
    expect(byLabel(host, 'Ends on a date').getAttribute('aria-selected')).toBe('true')
    expect(host.querySelector('[data-testid="meal-repeat-summary"]')!.textContent).toBe(`Every week on Tue, until ${last}`)
  })

  it("Stop repeating in a meal's sheet asks first, keeps the meal and stops the series from the next day, or from today for an older meal", async () => {
    const R = repeatSeriesId('m1')
    state.meals = [meal()]
    state.series = [series({ id: R, title: 'Tacos', recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=TU', start_date: TUESDAY, skip_dates: [TUESDAY] })]
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      // On the meal's own day: from the day after it.
      vi.setSystemTime(new Date(`${TUESDAY}T12:00:00Z`))
      let m = mount(createElement(MealsScreen))
      m.act(() => byLabel(m.host, `Dinner, ${DAY}: Tacos and Rice.`).click())
      m.act(() => byLabel(m.host, 'Stop repeating Tacos').click())
      expect(state.alerts.at(-1)!.message).toBe(`Tacos will not repeat after ${DAY}. The meal on ${DAY} stays.`)
      await pressAlert(m.act, 'Stop repeating')
      expect(seriesCalls()).toEqual([{ kind: 'stopFrom', seriesId: R, day: addDays(TUESDAY, 1) }])
      document.body.innerHTML = ''
      state.calls = []

      // Three days later, the same week: from today (#329 review, F5).
      const today = addDays(TUESDAY, 3)
      vi.setSystemTime(new Date(`${today}T12:00:00Z`))
      m = mount(createElement(MealsScreen))
      m.act(() => byLabel(m.host, `Dinner, ${DAY}: Tacos and Rice.`).click())
      m.act(() => byLabel(m.host, 'Stop repeating Tacos').click())
      expect(state.alerts.at(-1)!.message).toBe(`Tacos will not repeat from ${dayKeyLabel(today)} on. The days before it, and the meal on ${DAY}, stay.`)
      await pressAlert(m.act, 'Stop repeating')
      expect(seriesCalls()).toEqual([{ kind: 'stopFrom', seriesId: R, day: today }])
    } finally {
      vi.useRealTimers()
    }
  })

  it("an old meal whose repeat ended before today has nothing to stop (round 2, N3)", () => {
    const R = repeatSeriesId('m1')
    state.meals = [meal()]
    state.series = [series({ id: R, title: 'Tacos', recurrence: 'RRULE:FREQ=DAILY', start_date: TUESDAY, end_date: addDays(TUESDAY, 1), skip_dates: [TUESDAY] })]
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date(`${addDays(TUESDAY, 4)}T12:00:00Z`))
      const { host, act } = mount(createElement(MealsScreen))
      act(() => byLabel(host, `Dinner, ${DAY}: Tacos and Rice.`).click())
      expect(host.querySelector('[data-testid="meal-repeat"]')!.textContent).toContain('Repeats every day')
      expect(host.querySelector('[aria-label="Stop repeating Tacos"]')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('under the member filter each row shows by its own members', () => {
    state.members = [
      { id: 'ann', name: 'Ann', color: 'memberRed' },
      { id: 'bo', name: 'Bo', color: 'memberGreen' },
    ]
    state.meals = [meal({ member_ids: ['ann'] })]
    state.series = [series({ member_ids: ['bo'] })]
    const { host, act } = mount(createElement(MealsScreen))
    expect(byLabel(host, `Dinner, ${DAY}: Tacos, Rice and Taco night. For Ann and Bo. Taco night repeats every day.`)).toBeTruthy()
    act(() => byLabel(host, 'Bo').click())
    expect(byLabel(host, `Dinner, ${DAY}: Taco night. For Bo. Taco night repeats every day.`)).toBeTruthy()
  })

  it('an end before the first day the repeat shows is refused with a message, and nothing is saved (F3)', async () => {
    state.meals = [meal()]
    const { host, act } = mount(createElement(MealsScreen))
    act(() => byLabel(host, `Dinner, ${DAY}: Tacos and Rice.`).click())
    act(() => byLabel(host, 'Make this meal repeat').click())
    act(() => byLabel(host, 'Ends on a date').click())
    expect(byLabel(host, formatChipDate(addDays(TUESDAY, 7))).getAttribute('aria-selected')).toBe('true')
    act(() => byLabel(host, formatChipDate(TUESDAY)).click())
    const message = `End on ${dayKeyLabel(addDays(TUESDAY, 7))} or later, so the meal repeats at least once.`
    expect(host.textContent).toContain(message)
    act(() => byLabel(host, 'Save').click())
    await settle(act)
    expect(seriesCalls()).toEqual([])
    expect(sheetHeaders(host)[0]).toBe('Make Tacos repeat')
  })

  it('an end raised past a later change is refused with a message (F6)', async () => {
    const R = repeatSeriesId('m1')
    const cut = addDays(TUESDAY, 14)
    state.meals = [meal()]
    state.series = [
      series({ id: R, title: 'Tacos', recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=TU', start_date: TUESDAY, skip_dates: [TUESDAY] }),
      series({ id: splitSeriesId(R, cut), split_from: R, title: 'Tacos', recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=TU', start_date: cut, end_date: cut, skip_dates: [cut] }),
    ]
    const { host, act } = mount(createElement(MealsScreen))
    act(() => byLabel(host, `Dinner, ${DAY}: Tacos and Rice.`).click())
    act(() => byLabel(host, 'Change how Tacos repeats').click())
    act(() => byLabel(host, 'Never ends').click())
    act(() => byLabel(host, 'Save').click())
    await settle(act)
    expect(seriesCalls()).toEqual([])
    expect(host.textContent).toContain(`This repeat was stopped from ${dayKeyLabel(cut)}, so it cannot end later than ${dayKeyLabel(addDays(cut, -1))}.`)
  })

  it('the repeat buttons wait until the whole lineage has loaded (F7)', () => {
    state.lineagePlaceholder = true
    state.meals = [meal()]
    state.series = [series()]
    const { host, act } = mount(createElement(MealsScreen))
    act(() => byLabel(host, `Dinner, ${DAY}: Tacos, Rice and Taco night. Taco night repeats every day.`).click())
    for (const label of ['Make this meal repeat', `Skip Taco night on ${DAY}`, `Edit Taco night on ${DAY}`, `Stop repeating Taco night from ${DAY}`]) {
      expect(byLabel(host, label).getAttribute('aria-disabled'), label).toBe('true')
    }
    // The meal's own dishes do not wait.
    expect(byLabel(host, 'Add dish').getAttribute('aria-disabled')).toBeNull()
  })

  it('on a regular-width screen the action sheet points at the button that asked (F9)', async () => {
    state.isPad = true
    state.series = [series()]
    const { host, act } = mount(createElement(MealsScreen))
    act(() => byLabel(host, OCCURRENCE).click())
    act(() => byLabel(host, `Edit Taco night on ${DAY}`).click())
    act(() => byLabel(host, 'Remove this repeating meal').click())
    expect(state.sheets.at(-1)!.opts.anchor).toBe(7)
    state.isPad = false
    await pressSheet(act, 'Cancel')
    act(() => byLabel(host, 'Remove this repeating meal').click())
    expect(state.sheets.at(-1)!.opts.anchor).toBeUndefined()
  })
})

describe('opening the Meals tab at a week (a repeating meal tapped on the calendar, P7)', () => {
  // A Wednesday: on a Sunday a week start that is not passed on still finds the right week, and the tests pass.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-16T12:00:00Z'))
  })
  afterEach(() => vi.useRealTimers())

  it('a ?week= param shows the week holding that day, then is cleared so the same link works again', () => {
    const later = weekDateKeys(new Date(), 'UTC', 3)
    state.params = { week: later[4] }
    const { host } = mount(createElement(MealsScreen))
    expect(headers(host)).toContain(weekRangeLabel(later))
    expect(state.setParams).toEqual([{ week: undefined }])
  })

  it('an earlier week works too, and a param that is not a day leaves the current week', () => {
    const earlier = weekDateKeys(new Date(), 'UTC', -2)
    state.params = { week: earlier[0] }
    expect(headers(mount(createElement(MealsScreen)).host)).toContain(weekRangeLabel(earlier))
    document.body.innerHTML = ''
    state.params = { week: 'soon' }
    state.setParams = []
    expect(headers(mount(createElement(MealsScreen)).host)).toContain(weekRangeLabel(weekDateKeys(new Date(), 'UTC')))
    expect(state.setParams).toEqual([{ week: undefined }])
  })
})

describe('the week starts on (Settings > Appearance > Calendar, #254)', () => {
  // A Wednesday, see above: what a ?week= test catches would otherwise depend on the day it runs.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-16T12:00:00Z'))
  })
  afterEach(() => vi.useRealTimers())

  /** The day column of the grid, top to bottom: 'Mon', 'Tue', ... */
  const dayNames = (host: HTMLElement) =>
    Array.from(host.querySelectorAll('span'))
      .map((s) => s.textContent)
      .filter((t) => /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)$/.test(t ?? ''))

  it('is Monday until a day is chosen', () => {
    expect(dayNames(mount(createElement(MealsScreen)).host)).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'])
  })

  it.each([
    [0, ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']],
    [6, ['Sat', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri']],
  ] as const)('starting on %i, this week, its days and its title follow', (weekStart, names) => {
    state.weekStart = weekStart
    const { host } = mount(createElement(MealsScreen))
    expect(dayNames(host)).toEqual(names)
    expect(headers(host)).toContain(weekRangeLabel(weekDateKeys(new Date(), 'UTC', 0, weekStart)))
  })

  it('a ?week= day is found in the chosen week, also one that the usual Monday week would not hold', () => {
    state.weekStart = 0
    // The Sunday that begins the week after this one.
    const sunday = weekDateKeys(new Date(), 'UTC', 1, 0)[0]
    state.params = { week: sunday }
    const { host } = mount(createElement(MealsScreen))
    expect(headers(host)).toContain(weekRangeLabel(weekDateKeys(new Date(), 'UTC', 1, 0)))
  })

  it('a day chosen while the meal plan is open moves its week at once', () => {
    const m = mount(createElement(MealsScreen))
    state.weekStart = 6
    m.rerender(createElement(MealsScreen))
    expect(dayNames(m.host)[0]).toBe('Sat')
    expect(headers(m.host)).toContain(weekRangeLabel(weekDateKeys(new Date(), 'UTC', 0, 6)))
  })

  it('a week paged to keeps its days when the chosen day changes, and this week stays this week', () => {
    // A Sunday: the one day of the week that a Sunday and a Monday start put in different weeks.
    vi.setSystemTime(new Date('2026-12-20T12:00:00Z'))
    state.weekStart = 0
    const m = mount(createElement(MealsScreen))
    const shown = () => headers(m.host)
    const choose = (weekStart: 0 | 1 | 6) => {
      state.weekStart = weekStart
      m.rerender(createElement(MealsScreen))
    }
    const press = (label: string, times: number) => {
      for (let i = 0; i < times; i++) m.act(() => byLabel(m.host, label).click())
    }
    expect(shown()).toContain('Dec 20 - Dec 26')
    choose(1)
    expect(shown()).toContain('Dec 14 - Dec 20')
    choose(0)
    press('Next week', 2)
    expect(shown()).toContain('Jan 3 - Jan 9')
    choose(1)
    expect(shown()).toContain('Jan 4 - Jan 10')
    choose(6)
    expect(shown()).toContain('Jan 2 - Jan 8')
    press('Previous week', 4)
    expect(shown()).toContain('Dec 5 - Dec 11')
    choose(0)
    expect(shown()).toContain('Dec 6 - Dec 12')
  })

  it('a ?week= link waits until the week start is read', () => {
    state.displayLoaded = false
    const later = weekDateKeys(new Date(), 'UTC', 3, 0)
    state.params = { week: later[0] }
    const m = mount(createElement(MealsScreen))
    expect(state.setParams).toEqual([])
    state.displayLoaded = true
    state.weekStart = 0
    m.rerender(createElement(MealsScreen))
    expect(headers(m.host)).toContain(weekRangeLabel(later))
    expect(state.setParams).toEqual([{ week: undefined }])
  })
})
