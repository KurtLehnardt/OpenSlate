// @vitest-environment jsdom
/**
 * The settings menu in categories: the More tab lists a few categories, each opens a screen with its rows.
 * Every row the flat More list used to show must still be reachable, at the same route, through some category;
 * the Labs Kroger row keeps its condition; the split layout still fills the detail pane with Profile, Household
 * and Notifications; and the admin screens keep their own PIN gate.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement, type ReactNode } from 'react'
import { mount } from '../testing/mount'

const state = vi.hoisted(() => ({
  split: false,
  kroger: false,
  params: {} as { category?: string },
  title: undefined as string | undefined,
  push: [] as string[],
  replace: [] as string[],
  focus: 0,
}))

vi.mock('react-native', async () => {
  const { reactNativeMock } = await import('../testing/rn-dom-mock')
  return {
    ...reactNativeMock,
    ScrollView: reactNativeMock.View,
    Keyboard: { dismiss: () => {} },
    findNodeHandle: () => 1,
    AccessibilityInfo: {
      ...reactNativeMock.AccessibilityInfo,
      setAccessibilityFocus: () => {
        state.focus += 1
      },
    },
  }
})
vi.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}))
vi.mock('expo-router', () => {
  const router = { push: (r: string) => state.push.push(r), replace: (r: string) => state.replace.push(r) }
  return {
    useRouter: () => router,
    useLocalSearchParams: () => state.params,
    Stack: {
      Screen: ({ options }: { options?: { title?: string } }) => {
        state.title = options?.title
        return null
      },
    },
  }
})
vi.mock('expo-constants', () => ({ default: { expoConfig: { version: '4.5.6' } } }))
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
vi.mock('../../theme', () => ({
  useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }) }),
}))
vi.mock('../../contexts/HouseholdContext', () => ({
  useHousehold: () => ({ currentMember: { name: 'Sam' }, household: { name: 'Lee family' } }),
}))
vi.mock('../../hooks/useKrogerLabs', () => ({ useKrogerGroceryRow: () => state.kroger }))
vi.mock('../layout/ScreenContainer', () => ({
  ScreenContainer: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}))
vi.mock('../layout/TwoPane', () => ({
  useTwoPane: () => ({ isSplit: state.split }),
  TwoPane: ({ master, detail }: { master: ReactNode; detail: ReactNode }) =>
    createElement(
      'div',
      null,
      createElement('div', { 'data-testid': 'master' }, master),
      state.split ? createElement('div', { 'data-testid': 'detail' }, detail) : null
    ),
}))
vi.mock('../household/MemberPickerSheet', () => ({ MemberPickerSheet: () => null }))
vi.mock('../PinNoticeBanner', () => ({ PinNoticeBanner: () => null }))
vi.mock('../../app/settings/profile', () => ({ default: () => createElement('div', { 'data-testid': 'pane-profile' }) }))
vi.mock('../../app/settings/notifications', () => ({
  default: () => createElement('div', { 'data-testid': 'pane-notifications' }),
}))
vi.mock('../../app/settings/household', () => ({
  default: ({ embedded }: { embedded?: { active: boolean } }) =>
    createElement('div', { 'data-testid': 'pane-household', 'data-active': String(embedded?.active) }),
}))

const more = await import('../../app/(tabs)/more/index')
const { default: SettingsCategoryScreen } = await import('../../app/settings/menu/[category]')
const MoreScreen = more.default

const MOBILE = join(import.meta.dirname, '..', '..')
const src = (rel: string) => readFileSync(join(MOBILE, rel), 'utf8')

/** Every row of the flat More list before the categories (origin/main at 9a636d1), and where it went. */
const BEFORE: { label: string; route: string; labs?: true }[] = [
  { label: 'Profile', route: '/settings/profile' },
  { label: 'Household', route: '/settings/household' },
  { label: 'Calendar subscriptions', route: '/settings/calendar-subscriptions' },
  { label: 'Meal planning', route: '/settings/meal-planning' },
  { label: 'Grocery store', route: '/settings/grocery', labs: true },
  { label: 'Notifications', route: '/settings/notifications' },
  { label: 'Calendars', route: '/settings/calendars' },
  { label: 'Photos', route: '/photos' },
  { label: 'Appearance', route: '/settings/appearance' },
  { label: 'Screensaver', route: '/settings/screensaver' },
  { label: 'Sleep mode', route: '/settings/sleep' },
  { label: 'Weather', route: '/settings/weather' },
  { label: 'Labs', route: '/settings/labs' },
  { label: 'Routines', route: '/settings/routines' },
  { label: 'Security PIN', route: '/settings/security' },
  { label: 'Backup & Restore', route: '/settings/data' },
  { label: 'About', route: '/settings/about' },
]

const buttons = (host: HTMLElement) => Array.from(host.querySelectorAll<HTMLElement>('[role="button"]'))
const button = (host: HTMLElement, label: string) => {
  const b = buttons(host).find((el) => el.getAttribute('aria-label') === label)
  if (!b) throw new Error(`no button "${label}"; have: ${buttons(host).map((el) => el.getAttribute('aria-label'))}`)
  return b
}
const labels = (host: HTMLElement) => buttons(host).map((b) => b.getAttribute('aria-label'))

/** Opens each category from the compact More screen, then taps every row of its screen. */
function reachableRows(): Map<string, { route: string; category: string }> {
  const found = new Map<string, { route: string; category: string }>()
  const m = mount(createElement(MoreScreen))
  for (const c of more.SETTINGS_CATEGORIES) {
    state.push = []
    m.act(() => button(m.host, c.title).click())
    expect(state.push).toEqual([`/settings/menu/${c.id}`])

    state.params = { category: c.id }
    const screen = mount(createElement(SettingsCategoryScreen))
    expect(state.title).toBe(c.title)
    for (const b of buttons(screen.host)) {
      state.push = []
      screen.act(() => b.click())
      expect(state.push).toHaveLength(1)
      found.set(b.getAttribute('aria-label')!, { route: state.push[0], category: c.title })
    }
    screen.unmount()
  }
  m.unmount()
  return found
}

beforeEach(() => {
  state.split = false
  state.kroger = false
  state.params = {}
  state.title = undefined
  state.push = []
  state.replace = []
  state.focus = 0
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('More: categories', () => {
  it('lists Switch profile and 5 to 7 categories, nothing else', () => {
    const m = mount(createElement(MoreScreen))
    const cats = more.SETTINGS_CATEGORIES.map((c) => c.title)
    expect(cats.length).toBeGreaterThanOrEqual(5)
    expect(cats.length).toBeLessThanOrEqual(7)
    expect(labels(m.host)).toEqual(['Switch profile', ...cats])
    m.unmount()
  })

  it('each category row says what is inside it, for VoiceOver too', () => {
    const m = mount(createElement(MoreScreen))
    for (const c of more.SETTINGS_CATEGORIES) {
      expect(button(m.host, c.title).getAttribute('data-hint')).toBe(c.summary)
      expect(c.summary.length).toBeGreaterThan(0)
    }
    m.unmount()
  })

  it('every row the flat list had is reachable through a category, at the same route', () => {
    state.kroger = true
    const found = reachableRows()
    for (const row of BEFORE) {
      expect(found.get(row.label)?.route, row.label).toBe(row.route)
    }
    // Switch profile stays one tap away on More itself.
    const m = mount(createElement(MoreScreen))
    expect(labels(m.host)).toContain('Switch profile')
    m.unmount()
  })

  it('each row is listed in exactly one category', () => {
    const routes = more.SETTINGS_CATEGORIES.flatMap((c) => c.items.map((i) => i.route))
    expect(new Set(routes).size).toBe(routes.length)
  })

  it('the Labs Kroger row keeps its condition (useKrogerGroceryRow) and is the only conditional row', () => {
    state.kroger = false
    const hidden = reachableRows()
    expect(hidden.has('Grocery store')).toBe(false)
    for (const row of BEFORE.filter((r) => !r.labs)) expect(hidden.has(row.label), row.label).toBe(true)

    state.kroger = true
    expect(reachableRows().get('Grocery store')).toEqual({ route: '/settings/grocery', category: 'Tasks & meals' })

    const conditional = more.SETTINGS_CATEGORIES.flatMap((c) => c.items).filter((i) => i.krogerLabs)
    expect(conditional.map((i) => i.route)).toEqual(['/settings/grocery'])
  })

  it('rows keep their subtitles as VoiceOver hints, live ones filled in', () => {
    state.params = { category: 'family' }
    const family = mount(createElement(SettingsCategoryScreen))
    expect(button(family.host, 'Profile').getAttribute('data-hint')).toBe('Sam')
    expect(button(family.host, 'Household').getAttribute('data-hint')).toBe('Lee family')
    expect(button(family.host, 'Notifications').getAttribute('data-hint')).toBe('Reminders, digest, quiet hours')
    family.unmount()

    state.params = { category: 'help' }
    const help = mount(createElement(SettingsCategoryScreen))
    expect(button(help.host, 'About').getAttribute('data-hint')).toBe('Version 4.5.6')
    help.unmount()
  })

  it('an unknown category goes back to More', () => {
    state.params = { category: 'nope' }
    const m = mount(createElement(SettingsCategoryScreen))
    expect(m.host.textContent).toBe('')
    expect(state.replace).toEqual(['/(tabs)/more'])
    m.unmount()
  })
})

describe('More: split layout', () => {
  it('opens a category in the master pane; Profile, Household and Notifications fill the detail pane', () => {
    state.split = true
    const m = mount(createElement(MoreScreen))
    const master = m.host.querySelector<HTMLElement>('[data-testid="master"]')!
    expect(m.host.querySelector('[data-testid="pane-profile"]')).not.toBeNull()

    m.act(() => button(master, 'Family & members').click())
    expect(state.push).toEqual([])
    expect(state.focus).toBe(1) // VoiceOver moves to the category heading
    expect(labels(master)).toEqual(['Back to More', 'Profile', 'Household', 'Notifications'])

    m.act(() => button(master, 'Household').click())
    m.act(() => button(master, 'Notifications').click())
    expect(state.push).toEqual([])
    expect(m.host.querySelector('[data-testid="pane-household"]')!.getAttribute('data-active')).toBe('false')
    expect(m.host.querySelector('[data-testid="pane-notifications"]')).not.toBeNull()

    m.act(() => button(master, 'Back to More').click())
    expect(labels(master)).toContain('Display')
    m.act(() => button(master, 'Display').click())
    m.act(() => button(master, 'Photos').click())
    expect(state.push).toEqual(['/photos'])
    m.unmount()
  })

  it('the embedded Household pane is PIN-gated only while shown', () => {
    state.split = true
    const m = mount(createElement(MoreScreen))
    const master = m.host.querySelector<HTMLElement>('[data-testid="master"]')!
    m.act(() => button(master, 'Family & members').click())
    m.act(() => button(master, 'Household').click())
    expect(m.host.querySelector('[data-testid="pane-household"]')!.getAttribute('data-active')).toBe('true')
    m.unmount()
  })
})

describe('More: routes and gates', () => {
  const routeFile = (route: string) =>
    [`app${route}.tsx`, `app${route}/index.tsx`].find((rel) => existsSync(join(MOBILE, rel)))

  it('every row and the category screen open a route that exists and is registered', () => {
    const layout = src('app/_layout.tsx')
    for (const item of more.SETTINGS_CATEGORIES.flatMap((c) => c.items)) {
      const file = routeFile(item.route)
      expect(file, item.route).toBeDefined()
      const name = file!.replace(/^app\//, '').replace(/\.tsx$/, '')
      expect(layout, name).toContain(`name="${name}"`)
    }
    expect(existsSync(join(MOBILE, 'app/settings/menu/[category].tsx'))).toBe(true)
    expect(layout).toContain('name="settings/menu/[category]"')
    for (const c of more.SETTINGS_CATEGORIES) expect(c.id).toMatch(/^[a-z-]+$/)
  })

  it('admin screens keep their own PIN gate, so they are locked from any category', () => {
    for (const screen of [
      'calendars',
      'calendar-subscriptions',
      'weather',
      'screensaver',
      'sleep',
      'routines',
      'meal-planning',
      'grocery',
      'labs',
      'security',
      'household',
    ]) {
      expect(src(`app/settings/${screen}.tsx`), screen).toMatch(/useAdminGate\(/)
    }
  })
})
