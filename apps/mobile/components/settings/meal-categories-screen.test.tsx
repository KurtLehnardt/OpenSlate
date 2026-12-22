// @vitest-environment jsdom
/**
 * Settings > Meal categories (#307), rendered: a typed name survives another save, Done and leaving the screen save
 * it, the hide confirmation, the disabled last switch and the read-only state for a non-admin.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement, useSyncExternalStore } from 'react'
import { mount } from '../testing/mount'
import { hideConfirmMessage } from '../../lib/meal-plan/categories'

const state = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  listeners: new Set<() => void>(),
  admin: true,
  upcoming: 3,
  listFails: false,
  alerts: [] as { title: string; message?: string; buttons?: { text: string; onPress?: () => void }[] }[],
  back: 0,
  beforeRemove: [] as (() => void)[],
  patches: [] as unknown[],
}))

const merge = (base: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> => {
  const out = { ...base }
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete out[k]
    else if (typeof v === 'object' && !Array.isArray(v)) out[k] = merge((out[k] as Record<string, unknown>) ?? {}, v as Record<string, unknown>)
    else out[k] = v
  }
  return out
}

vi.mock('react-native', async () => {
  const { reactNativeMock } = await import('../testing/rn-dom-mock')
  return {
    ...reactNativeMock,
    ScrollView: reactNativeMock.View,
    ActivityIndicator: () => null,
    Alert: { alert: (title: string, message?: string, buttons?: { text: string; onPress?: () => void }[]) => state.alerts.push({ title, message, buttons }) },
  }
})
vi.mock('expo-router', () => ({
  useRouter: () => ({ back: () => void state.back++ }),
  useNavigation: () => ({
    addListener: (_e: string, h: () => void) => {
      state.beforeRemove.push(h)
      return () => void (state.beforeRemove = state.beforeRemove.filter((x) => x !== h))
    },
  }),
}))
vi.mock('@expo/vector-icons', () => ({ Ionicons: ({ name }: { name: string }) => createElement('i', { 'data-icon': name }) }))
vi.mock('../../theme', () => ({
  useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => (k === 'mealSaffron' ? '#B45309' : String(k)) }), accent: '#000000' }),
  readableOn: () => '#FFFFFF',
  spacing: { xs: 4, sm: 8, md: 12, lg: 16 },
  MIN_TAP_TARGET: 44,
}))
vi.mock('../../contexts/HouseholdContext', () => ({
  useHousehold: () => {
    const settings = useSyncExternalStore(
      (cb) => {
        state.listeners.add(cb)
        return () => void state.listeners.delete(cb)
      },
      () => state.settings
    )
    return { household: { id: 'h1', settings }, currentMember: { id: 'm1', role: state.admin ? 'admin' : 'child' }, timezone: 'UTC' }
  },
}))
vi.mock('../../hooks/useAdminGate', () => ({ useAdminGate: () => ({ allowed: true, pinSet: true }), usePinSet: () => true }))
vi.mock('../../lib/pin-guard', () => ({ requireAdminAccess: async () => true, showAdminControls: () => state.admin }))
vi.mock('../layout/ScreenContainer', () => ({ useContentStyle: () => ({}) }))
vi.mock('../PinNoticeBanner', () => ({ PinNoticeBanner: () => null }))
vi.mock('../../lib/logger', () => ({ logError: () => {} }))
vi.mock('../../lib/db/client', () => ({
  getRepos: async () => ({
    households: {
      get: async () => ({ settings: state.settings }),
      patchSettings: async (patch: Record<string, unknown>) => {
        state.patches.push(patch)
        state.settings = merge(state.settings, patch)
        for (const l of [...state.listeners]) l()
        return { settings: state.settings }
      },
    },
    meals: {
      listRange: async () => {
        if (state.listFails) throw new Error('read failed')
        return Array.from({ length: state.upcoming }, () => ({ meal_type: 'snack' }))
      },
    },
  }),
}))

const { default: Screen } = await import('../../app/settings/meal-categories')

const flush = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))))
const field = (host: HTMLElement, label: string) => host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!
const control = (host: HTMLElement, label: string) => host.querySelector<HTMLElement>(`[aria-label="${label}"]`)!
const swatchesOf = (host: HTMLElement, category: string) =>
  Array.from(host.querySelectorAll<HTMLElement>('[role="radiogroup"]')).find((g) => g.getAttribute('aria-label') === `Colour for ${category}`)!
const type = (el: HTMLInputElement, text: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, text)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
const categoriesStored = () => ((state.settings.meal_plan ?? {}) as { categories?: Record<string, Record<string, unknown>> }).categories

let m: ReturnType<typeof mount>
beforeEach(() => {
  state.settings = { meal_plan: { staples: ['salt'] } }
  state.admin = true
  state.upcoming = 3
  state.listFails = false
  state.alerts = []
  state.back = 0
  state.beforeRemove = []
  state.patches = []
  m = mount(createElement(Screen))
})
afterEach(() => m.unmount())

describe('a typed name', () => {
  it('survives another control saving, and is saved with it (F1)', async () => {
    type(field(m.host, 'Name for Dinner'), 'Supper')
    // The keyboard is still up: no blur. Tap a swatch of another category.
    act(() => void control(swatchesOf(m.host, 'Breakfast'), 'Basil').click())
    await flush()
    expect(categoriesStored()).toEqual({ breakfast: { color: 'basil' }, dinner: { name: 'Supper' } })
    expect(field(m.host, 'Name for Dinner').value).toBe('Supper')
    expect((state.settings.meal_plan as { staples: string[] }).staples).toEqual(['salt'])
  })

  it('is kept when a save elsewhere lands while it is still being typed', async () => {
    act(() => void control(swatchesOf(m.host, 'Breakfast'), 'Basil').click())
    type(field(m.host, 'Name for Dinner'), 'Sup')
    await flush()
    expect(field(m.host, 'Name for Dinner').value).toBe('Sup')
  })

  it('saves on blur and on Enter', async () => {
    const input = field(m.host, 'Name for Lunch')
    type(input, 'Midday')
    act(() => void input.dispatchEvent(new FocusEvent('focusout', { bubbles: true })))
    await flush()
    expect(categoriesStored()?.lunch).toEqual({ name: 'Midday' })
    type(field(m.host, 'Name for Snack'), 'Treat')
    act(() => void field(m.host, 'Name for Snack').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
    await flush()
    expect(categoriesStored()?.snack).toEqual({ name: 'Treat' })
  })

  it('is saved by Done, before going back (F1)', async () => {
    type(field(m.host, 'Name for Dinner'), 'Supper')
    act(() => void control(m.host, 'Done').click())
    await flush()
    expect(categoriesStored()?.dinner).toEqual({ name: 'Supper' })
    expect(state.back).toBe(1)
  })

  it('is saved when the screen is left some other way (beforeRemove)', async () => {
    type(field(m.host, 'Name for Dinner'), 'Supper')
    expect(state.beforeRemove).toHaveLength(1)
    act(() => state.beforeRemove[0]())
    await flush()
    expect(categoriesStored()?.dinner).toEqual({ name: 'Supper' })
  })

  it('a clashing name keeps its text and shows a plain message, and the other change still saves', async () => {
    type(field(m.host, 'Name for Snack'), 'dinner')
    act(() => void control(swatchesOf(m.host, 'Breakfast'), 'Basil').click())
    await flush()
    expect(field(m.host, 'Name for Snack').value).toBe('dinner')
    expect(m.host.textContent).toContain('"dinner" is already used by Dinner')
    expect(m.host.textContent).not.toContain('categories.')
    expect(categoriesStored()).toEqual({ breakfast: { color: 'basil' } })
  })

  it('typing a default name stores nothing', async () => {
    const input = field(m.host, 'Name for Dinner')
    type(input, 'Dinner')
    act(() => void input.dispatchEvent(new FocusEvent('focusout', { bubbles: true })))
    await flush()
    expect(state.patches).toEqual([])
    expect(input.value).toBe('')
  })
})

describe('hiding a category', () => {
  it('asks first when it has upcoming meals, and hides only on Hide', async () => {
    act(() => void control(m.host, 'Show Snack on the meal planner').click())
    await flush()
    expect(state.alerts).toHaveLength(1)
    expect(state.alerts[0].title).toBe('Hide Snack?')
    expect(state.alerts[0].message).toBe(hideConfirmMessage('Snack', 3))
    expect(state.alerts[0].message).toContain('not shown on the meal planner')
    expect(categoriesStored()).toBeUndefined()
    await act(async () => state.alerts[0].buttons!.find((b) => b.text === 'Hide')!.onPress!())
    await flush()
    expect(categoriesStored()).toEqual({ snack: { hidden: true } })
  })

  it('does not ask when nothing is planned', async () => {
    state.upcoming = 0
    act(() => void control(m.host, 'Show Snack on the meal planner').click())
    await flush()
    expect(state.alerts).toEqual([])
    expect(categoriesStored()).toEqual({ snack: { hidden: true } })
  })

  it('asks when the meals cannot be counted, rather than hiding silently', async () => {
    state.listFails = true
    act(() => void control(m.host, 'Show Snack on the meal planner').click())
    await flush()
    expect(state.alerts[0].title).toBe('Hide Snack?')
    expect(categoriesStored()).toBeUndefined()
  })

  it('disables the switch of the last shown category, with its hint', async () => {
    state.upcoming = 0
    for (const label of ['Breakfast', 'Lunch', 'Dinner']) {
      act(() => void control(m.host, `Show ${label} on the meal planner`).click())
      await flush()
    }
    const last = control(m.host, 'Show Snack on the meal planner')
    expect(last.getAttribute('aria-disabled')).toBe('true')
    expect(last.getAttribute('role')).toBe('switch')
    expect(last.getAttribute('aria-checked')).toBe('true')
    expect(last.getAttribute('data-hint')).toBe('At least one meal stays shown.')
    expect(m.host.textContent).toContain('At least one meal stays shown.')
    expect(control(m.host, 'Show Dinner on the meal planner').getAttribute('aria-disabled')).toBeNull()
  })
})

describe('swatches', () => {
  it('are radio buttons named by their colour, with selected and checked state and the category as hint', () => {
    const radios = Array.from(swatchesOf(m.host, 'Breakfast').querySelectorAll('[role="radio"]'))
    expect(radios.map((r) => r.getAttribute('aria-label'))).toEqual(['Saffron', 'Basil', 'Raspberry', 'Blueberry'])
    expect(radios.map((r) => r.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false', 'false'])
    expect(radios.map((r) => r.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false', 'false'])
    expect(radios.every((r) => r.getAttribute('data-hint') === 'Colour for Breakfast')).toBe(true)
    expect(swatchesOf(m.host, 'Breakfast').querySelectorAll('[data-icon="checkmark"]')).toHaveLength(1)
  })
})

describe('a profile that is not an admin', () => {
  it('sees the values but every control is read-only', () => {
    m.unmount()
    state.admin = false
    m = mount(createElement(Screen))
    expect(m.host.textContent).toContain('Only an admin can change meal categories.')
    expect(field(m.host, 'Name for Dinner').disabled).toBe(true)
    for (const radio of Array.from(m.host.querySelectorAll('[role="radio"]'))) expect(radio.getAttribute('aria-disabled')).toBe('true')
    for (const label of ['Breakfast', 'Lunch', 'Dinner', 'Snack']) {
      expect(control(m.host, `Show ${label} on the meal planner`).getAttribute('aria-disabled')).toBe('true')
    }
    act(() => void control(swatchesOf(m.host, 'Breakfast'), 'Basil').click())
    expect(state.patches).toEqual([])
  })
})

describe('Reset', () => {
  it('shows only when something is custom, and restores names and colours', async () => {
    expect(m.host.querySelector('[aria-label="Reset names and colours"]')).toBeNull()
    act(() => void control(swatchesOf(m.host, 'Snack'), 'Basil').click())
    await flush()
    act(() => void control(m.host, 'Reset names and colours').click())
    await flush()
    expect(categoriesStored()?.snack).toEqual({})
    expect(m.host.querySelector('[aria-label="Reset names and colours"]')).toBeNull()
  })
})
