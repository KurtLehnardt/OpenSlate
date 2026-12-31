// @vitest-environment jsdom
/**
 * The settings menu in categories: the More tab lists a few categories, each opens a screen with its rows.
 * Every row the flat More list used to show must still be reachable, at the same route, through some category;
 * the Labs Kroger row keeps its condition; the split layout still fills the detail pane with Profile, Household
 * and Notifications; and the admin screens keep their own PIN gate.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement, type ReactNode } from 'react'
import { mount } from '../testing/mount'

const state = vi.hoisted(() => ({
  split: false,
  kroger: false,
  ai: false,
  os: 'ios',
  version: '17.5',
  params: {} as { category?: string },
  canGoBack: false,
  push: [] as string[],
  replace: [] as string[],
  focused: null as unknown,
  backHandlers: [] as (() => boolean)[],
}))

vi.mock('react-native', async () => {
  const { reactNativeMock } = await import('../testing/rn-dom-mock')
  return {
    ...reactNativeMock,
    Platform: {
      get OS() {
        return state.os
      },
      get Version() {
        return state.version
      },
    },
    ScrollView: reactNativeMock.View,
    Keyboard: { dismiss: () => {} },
    // The DOM element stands in for the native node, so a test can see which element got VoiceOver focus.
    findNodeHandle: (el: unknown) => el ?? null,
    AccessibilityInfo: {
      ...reactNativeMock.AccessibilityInfo,
      setAccessibilityFocus: (node: unknown) => {
        state.focused = node
      },
    },
    BackHandler: {
      addEventListener: (_event: string, handler: () => boolean) => {
        state.backHandlers.push(handler)
        return { remove: () => void (state.backHandlers = state.backHandlers.filter((h) => h !== handler)) }
      },
    },
  }
})
vi.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}))
vi.mock('expo-router', async () => {
  const { useEffect } = await import('react')
  const router = {
    push: (r: string) => state.push.push(r),
    replace: (r: string) => state.replace.push(r),
    back: () => state.push.push('<back>'),
    canGoBack: () => state.canGoBack,
  }
  return {
    useRouter: () => router,
    useLocalSearchParams: () => state.params,
    // The screen is always focused here: run the effect like useEffect.
    useFocusEffect: (effect: () => void | (() => void)) => useEffect(effect, [effect]),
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
vi.mock('../../hooks/useAiSettingsRow', () => ({ useAiSettingsRow: () => state.ai }))
vi.mock('../../hooks/useTodaySettings', () => ({ useTodaySettings: () => ({ moreOnToday: false }) }))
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
// The Wall display section has its own tests (wall-display-section.test.tsx); here only where it shows.
vi.mock('./WallDisplaySection', () => ({ WallDisplaySection: () => createElement('div', { 'data-testid': 'wall-display' }) }))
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

const { householdSyncFlags } = await import('../sync/syncStore')
const { default: MoreScreen } = await import('../../app/(tabs)/more/index')
const { default: SettingsCategoryScreen } = await import('../../app/settings/menu/[category]')
const menu = await import('../../lib/settings/menu')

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
  for (const c of menu.SETTINGS_CATEGORIES) {
    state.push = []
    m.act(() => button(m.host, c.title).click())
    expect(state.push).toEqual([`/settings/menu/${c.id}`])

    state.params = { category: c.id }
    const screen = mount(createElement(SettingsCategoryScreen))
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
  state.os = 'ios'
  state.version = '17.5'
  state.params = {}
  state.canGoBack = false
  state.push = []
  state.replace = []
  state.focused = null
  state.backHandlers = []
})

afterEach(() => {
  vi.useRealTimers()
  householdSyncFlags.reset()
  document.body.innerHTML = ''
})

describe('More: categories', () => {
  it('the Wall display section (#180) is under Display, on its screen and in the split pane, and nowhere else', () => {
    for (const c of menu.SETTINGS_CATEGORIES) {
      state.params = { category: c.id }
      const screen = mount(createElement(SettingsCategoryScreen))
      expect(screen.host.querySelector('[data-testid="wall-display"]') !== null, c.id).toBe(c.id === 'display')
      screen.unmount()
    }
    state.split = true
    const more = mount(createElement(MoreScreen))
    expect(more.host.querySelector('[data-testid="wall-display"]')).toBeNull()
    more.act(() => button(more.host, 'Display').click())
    expect(more.host.querySelector('[data-testid="wall-display"]')).not.toBeNull()
    more.unmount()
  })

  it('lists Switch profile and 5 to 7 categories, nothing else, under section headings', () => {
    const m = mount(createElement(MoreScreen))
    const cats = menu.SETTINGS_CATEGORIES.map((c) => c.title)
    expect(cats.length).toBeGreaterThanOrEqual(5)
    expect(cats.length).toBeLessThanOrEqual(7)
    expect(labels(m.host)).toEqual(['Switch profile', ...cats])
    const headers = Array.from(m.host.querySelectorAll('[role="header"]')).map((h) => h.textContent)
    expect(headers).toEqual(['More', 'Profile', 'Settings'])
    m.unmount()
  })

  it('each category row says what is inside it, for VoiceOver too', () => {
    const m = mount(createElement(MoreScreen))
    for (const c of menu.SETTINGS_CATEGORIES) {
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
    const routes = menu.SETTINGS_CATEGORIES.flatMap((c) => c.items.map((i) => i.route))
    expect(new Set(routes).size).toBe(routes.length)
  })

  it('Household sharing is listed only in a build that has household sync (OPENSLATE_ICLOUD_SYNC=1)', () => {
    state.kroger = true
    expect(reachableRows().has('Household sharing')).toBe(false)
    householdSyncFlags.set({ available: true, enabled: false })
    expect(reachableRows().get('Household sharing')).toEqual({ route: '/settings/sharing', category: 'Security & data' })
    const conditional = menu.SETTINGS_CATEGORIES.flatMap((c) => c.items).filter((i) => i.householdSync)
    expect(conditional.map((i) => i.route)).toEqual(['/settings/sharing'])
  })

  it('the Labs Kroger row keeps its condition (useKrogerGroceryRow), and it, the AI row, Household sharing and Today screen and Siri are the only conditional rows', () => {
    state.kroger = false
    const hidden = reachableRows()
    expect(hidden.has('Grocery store')).toBe(false)
    for (const row of BEFORE.filter((r) => !r.labs)) expect(hidden.has(row.label), row.label).toBe(true)

    state.kroger = true
    expect(reachableRows().get('Grocery store')).toEqual({ route: '/settings/grocery', category: 'Tasks & meals' })

    const conditional = menu.SETTINGS_CATEGORIES.flatMap((c) => c.items).filter((i) => i.krogerLabs)
    expect(conditional.map((i) => i.route)).toEqual(['/settings/grocery'])
    // Every other row is shown whatever the device: only the Kroger, AI, sharing, Siri and Today rows have a condition.
    const keys = new Set(menu.SETTINGS_CATEGORIES.flatMap((c) => c.items).flatMap((i) => Object.keys(i)))
    expect([...keys].filter((k) => !['label', 'subtitle', 'route', 'detail', 'live'].includes(k)).sort()).toEqual(['aiLabs', 'householdSync', 'krogerLabs', 'siri', 'today'])
  })

  it('the Labs row "AI with your own key" is listed only while useAiSettingsRow() allows it', () => {
    state.ai = false
    expect(reachableRows().has('AI with your own key')).toBe(false)
    state.ai = true
    expect(reachableRows().get('AI with your own key')).toEqual({ route: '/settings/ai', category: 'Tasks & meals' })
    state.ai = false
    const conditional = menu.SETTINGS_CATEGORIES.flatMap((c) => c.items).filter((i) => i.aiLabs)
    expect(conditional.map((i) => i.route)).toEqual(['/settings/ai'])
  })

  it('Today screen is listed under Display, and not on Android', () => {
    expect(reachableRows().get('Today screen')).toEqual({ route: '/settings/today', category: 'Display' })
    state.os = 'android'
    expect(reachableRows().has('Today screen')).toBe(false)
    const conditional = menu.SETTINGS_CATEGORIES.flatMap((c) => c.items).filter((i) => i.today)
    expect(conditional.map((i) => i.route)).toEqual(['/settings/today'])
  })

  it('Siri is listed under Tasks & meals from iOS 17 on, and not before it or on Android', () => {
    expect(reachableRows().get('Siri')).toEqual({ route: '/settings/siri', category: 'Tasks & meals' })
    state.version = '16.7'
    expect(reachableRows().has('Siri')).toBe(false)
    state.os = 'android'
    state.version = '35'
    expect(reachableRows().has('Siri')).toBe(false)
    const conditional = menu.SETTINGS_CATEGORIES.flatMap((c) => c.items).filter((i) => i.siri)
    expect(conditional.map((i) => i.route)).toEqual(['/settings/siri'])
  })

  it('Alexa is listed under Calendars & weather', () => {
    expect(reachableRows().get('Alexa')).toEqual({ route: '/settings/alexa', category: 'Calendars & weather' })
  })

  it('rows keep their subtitles as VoiceOver hints, live ones filled in', () => {
    state.params = { category: 'family' }
    const family = mount(createElement(SettingsCategoryScreen))
    expect(button(family.host, 'Profile').getAttribute('data-hint')).toBe('Sam')
    expect(button(family.host, 'Household').getAttribute('data-hint')).toBe('Lee family')
    family.unmount()

    state.params = { category: 'calendars' }
    const calendars = mount(createElement(SettingsCategoryScreen))
    expect(button(calendars.host, 'Notifications').getAttribute('data-hint')).toBe('Reminders, digest, quiet hours')
    calendars.unmount()

    state.params = { category: 'help' }
    const help = mount(createElement(SettingsCategoryScreen))
    expect(button(help.host, 'About').getAttribute('data-hint')).toBe('Version 4.5.6')
    help.unmount()
  })

  it('an unknown category goes back, or to More when there is nothing to go back to', () => {
    state.params = { category: 'nope' }
    state.canGoBack = true
    const a = mount(createElement(SettingsCategoryScreen))
    expect(a.host.textContent).toBe('')
    expect(state.push).toEqual(['<back>'])
    expect(state.replace).toEqual([])
    a.unmount()

    state.push = []
    state.canGoBack = false
    const b = mount(createElement(SettingsCategoryScreen))
    expect(state.push).toEqual([])
    expect(state.replace).toEqual(['/(tabs)/more'])
    b.unmount()
  })

  it('the category screen header is named from its route params on the first frame', () => {
    for (const c of menu.SETTINGS_CATEGORIES) expect(menu.categoryScreenTitle({ category: c.id })).toBe(c.title)
    expect(menu.categoryScreenTitle({ category: 'nope' })).toBe('Settings')
    expect(menu.categoryScreenTitle(undefined)).toBe('Settings')
    expect(src('app/_layout.tsx')).toMatch(
      /name="settings\/menu\/\[category\]"\s*options=\{\(\{ route \}\) => \(\{ title: categoryScreenTitle\(route\.params\) \}\)\}/
    )
  })
})

describe('More: split layout', () => {
  const masterOf = (host: HTMLElement) => host.querySelector<HTMLElement>('[data-testid="master"]')!
  const selectedOf = (host: HTMLElement, label: string) => button(host, label).getAttribute('aria-selected')

  it('opens a category in the master pane; Profile, Household and Notifications fill the detail pane', () => {
    state.split = true
    const m = mount(createElement(MoreScreen))
    const master = masterOf(m.host)
    expect(m.host.querySelector('[data-testid="pane-profile"]')).not.toBeNull()

    m.act(() => button(master, 'Family & members').click())
    expect(state.push).toEqual([])
    expect(labels(master)).toEqual(['Back to More', 'Profile', 'Household'])
    m.act(() => button(master, 'Household').click())
    expect(state.push).toEqual([])
    expect(selectedOf(master, 'Household')).toBe('true')
    expect(selectedOf(master, 'Profile')).toBe('false')

    m.act(() => button(master, 'Back to More').click())
    m.act(() => button(master, 'Calendars & weather').click())
    m.act(() => button(master, 'Notifications').click())
    expect(state.push).toEqual([])
    expect(m.host.querySelector('[data-testid="pane-notifications"]')).not.toBeNull()
    m.act(() => button(master, 'Calendars').click())
    expect(state.push).toEqual(['/settings/calendars'])

    m.act(() => button(master, 'Back to More').click())
    m.act(() => button(master, 'Display').click())
    m.act(() => button(master, 'Photos').click())
    expect(state.push).toEqual(['/settings/calendars', '/photos'])
    m.unmount()
  })

  it('marks the category whose pane the detail view shows', () => {
    state.split = true
    const m = mount(createElement(MoreScreen))
    const master = masterOf(m.host)
    // Profile is shown at first.
    expect(selectedOf(master, 'Family & members')).toBe('true')
    for (const c of menu.SETTINGS_CATEGORIES.filter((c) => c.id !== 'family')) expect(selectedOf(master, c.title)).toBe('false')

    m.act(() => button(master, 'Calendars & weather').click())
    m.act(() => button(master, 'Notifications').click())
    m.act(() => button(master, 'Back to More').click())
    expect(selectedOf(master, 'Calendars & weather')).toBe('true')
    expect(selectedOf(master, 'Family & members')).toBe('false')
    m.unmount()

    // Compact rows are plain buttons, with no selected state.
    state.split = false
    const c = mount(createElement(MoreScreen))
    expect(button(c.host, 'Family & members').getAttribute('aria-selected')).toBeNull()
    c.unmount()
  })

  it('moves VoiceOver to the category heading once the pane settles, and back to the category row on close', () => {
    vi.useFakeTimers()
    state.split = true
    const m = mount(createElement(MoreScreen))
    const master = masterOf(m.host)

    m.act(() => button(master, 'Display').click())
    expect(state.focused).toBeNull() // not while the tapped row is still going away
    m.act(() => void vi.advanceTimersByTime(150))
    const heading = state.focused as HTMLElement
    expect(heading.getAttribute('role')).toBe('header')
    expect(heading.textContent).toBe('Display')

    m.act(() => button(master, 'Back to More').click())
    m.act(() => void vi.advanceTimersByTime(150))
    expect(state.focused).toBe(button(master, 'Display'))
    m.unmount()
  })

  it('the embedded Household pane is PIN-gated only while shown', () => {
    state.split = true
    const m = mount(createElement(MoreScreen))
    const master = masterOf(m.host)
    m.act(() => button(master, 'Family & members').click())
    expect(m.host.querySelector('[data-testid="pane-household"]')).toBeNull()
    m.act(() => button(master, 'Household').click())
    expect(m.host.querySelector('[data-testid="pane-household"]')!.getAttribute('data-active')).toBe('true')
    m.act(() => button(master, 'Profile').click())
    expect(m.host.querySelector('[data-testid="pane-household"]')!.getAttribute('data-active')).toBe('false')
    m.unmount()
  })

  it('going narrower closes an open category; categories then open as their own screen', () => {
    state.split = true
    const m = mount(createElement(MoreScreen))
    m.act(() => button(masterOf(m.host), 'Display').click())
    expect(labels(masterOf(m.host))).toContain('Back to More')

    state.split = false
    m.rerender(createElement(MoreScreen))
    const master = masterOf(m.host)
    expect(labels(master)).toEqual(['Switch profile', ...menu.SETTINGS_CATEGORIES.map((c) => c.title)])
    m.act(() => button(master, 'Display').click())
    expect(state.push).toEqual(['/settings/menu/display'])
    m.unmount()
  })

  it('shows the Labs Kroger row in the master pane only while it is allowed', () => {
    state.split = true
    state.kroger = false
    const off = mount(createElement(MoreScreen))
    off.act(() => button(masterOf(off.host), 'Tasks & meals').click())
    expect(labels(masterOf(off.host))).toEqual(['Back to More', 'Routines', 'Meal planning', 'Meal categories', 'Recipe ideas', 'All recipes', 'Siri'])
    off.unmount()

    state.kroger = true
    const on = mount(createElement(MoreScreen))
    on.act(() => button(masterOf(on.host), 'Tasks & meals').click())
    on.act(() => button(masterOf(on.host), 'Grocery store').click())
    expect(state.push).toEqual(['/settings/grocery'])
    on.unmount()
  })

  it('Android back closes an open category before it leaves the tab', () => {
    state.split = true
    const m = mount(createElement(MoreScreen))
    expect(state.backHandlers).toHaveLength(0)
    m.act(() => button(masterOf(m.host), 'Display').click())
    expect(state.backHandlers).toHaveLength(1)
    let handled = false
    m.act(() => void (handled = state.backHandlers[0]()))
    expect(handled).toBe(true)
    expect(labels(masterOf(m.host))).toContain('Switch profile')
    expect(state.backHandlers).toHaveLength(0)
    m.unmount()
  })
})

describe('More: routes, gates and copy', () => {
  const routeFile = (route: string) =>
    [`app${route}.tsx`, `app${route}/index.tsx`].find((rel) => existsSync(join(MOBILE, rel)))

  it('every row and the category screen open a route that exists and is registered', () => {
    const layout = src('app/_layout.tsx')
    for (const item of menu.SETTINGS_CATEGORIES.flatMap((c) => c.items)) {
      const file = routeFile(item.route)
      expect(file, item.route).toBeDefined()
      const name = file!.replace(/^app\//, '').replace(/\.tsx$/, '')
      expect(layout, name).toContain(`name="${name}"`)
    }
    expect(existsSync(join(MOBILE, 'app/settings/menu/[category].tsx'))).toBe(true)
    expect(layout).toContain('name="settings/menu/[category]"')
    for (const c of menu.SETTINGS_CATEGORIES) expect(c.id).toMatch(/^[a-z-]+$/)
  })

  it('admin screens keep their own PIN gate, so they are locked from any category', () => {
    for (const screen of [
      'alexa',
      'calendars',
      'calendar-subscriptions',
      'weather',
      'screensaver',
      'sleep',
      'routines',
      'meal-planning',
      'meal-categories',
      'grocery',
      'labs',
      'security',
      'household',
      'sharing',
    ]) {
      expect(src(`app/settings/${screen}.tsx`), screen).toMatch(/useAdminGate\(/)
    }
  })

  it('Backup & Restore keeps its own gate: restore and erase locked for non-admins, and checked again in the flows', () => {
    const data = src('app/settings/data.tsx')
    expect(data).toMatch(/const isAdmin = showAdminControls\(currentMember, pinSet === true\)/)
    expect(data).toMatch(/const adminLocked = requireAdmin && !isAdmin/)
    expect(data.match(/disabled=\{disabled \|\| adminLocked\}/g)?.length).toBeGreaterThanOrEqual(2)
    expect(data).toMatch(/runRestoreFlow\(currentMemberNow, \{ requireAdmin, pin: true \}\)/)
    expect(src('lib/backup/flows.ts')).toMatch(/if \(!gate\.requireAdmin \|\| isAdminMember\(deps\.currentMember\(\)\)\) return true/)
  })

  it('in-app text that names a menu path ("More > Category > Row") names a real category and row', () => {
    const dirs = ['app', 'components', 'lib', 'hooks', 'contexts']
    const files = dirs.flatMap((d) =>
      (readdirSync(join(MOBILE, d), { recursive: true }) as string[])
        .map((rel) => join(d, rel))
        .filter((rel) => /\.tsx?$/.test(rel) && !/\.test\.tsx?$/.test(rel))
    )
    const paths: { rel: string; cat: string; row?: string }[] = []
    for (const rel of files) {
      const text = src(rel).replace(/&gt;/g, '>').replace(/&amp;/g, '&')
      // Comments are skipped; only text a user can see counts.
      const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
      for (const m of code.matchAll(/\bMore > ([^>\n]+?)(?: > ([^>\n]+?))?(?=[.,)'"`]|$)/gm)) paths.push({ rel, cat: m[1], row: m[2] })
      for (const m of code.matchAll(/\bMore, ([A-Z][^,\n]*?), ([A-Z][A-Za-z&' ]*?)(?=[.,)'"`]|$)/gm)) paths.push({ rel, cat: m[1], row: m[2] })
    }
    expect(paths.length).toBeGreaterThanOrEqual(10)
    for (const { rel, cat, row } of paths) {
      const where = `${rel}: More > ${cat}${row ? ` > ${row}` : ''}`
      const category = menu.SETTINGS_CATEGORIES.find((c) => c.title === cat)
      expect(category, where).toBeDefined()
      if (row) expect(category!.items.map((i) => i.label), where).toContain(row)
    }
  })
})
