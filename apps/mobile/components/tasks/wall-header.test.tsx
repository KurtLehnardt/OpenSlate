// @vitest-environment jsdom
/**
 * The header of the Tasks wall (#487): Exit is never pushed off the screen. jsdom lays nothing out, so
 * these pin the flexbox rules that do it: the header and its buttons are reversed rows that wrap, with
 * Exit first, so Exit is at the right of the first line at every width and text size.
 */
import { createElement, type ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '../testing/mount'

const state = vi.hoisted(() => ({
  insets: { top: 0, bottom: 0, left: 0, right: 0 },
  height: 768,
  members: [] as { id: string; name: string; color: string }[],
}))

vi.mock('react-native', async () => {
  const { reactNativeMock } = await import('../testing/rn-dom-mock')
  const { createElement: h } = await import('react')
  // The shared mock drops the Dynamic Type limit of a text; it is what these tests read.
  const Text = (p: { children?: ReactNode; style?: unknown; maxFontSizeMultiplier?: number }) =>
    h('span', { 'data-max-font': p.maxFontSizeMultiplier, 'data-style': JSON.stringify(Object.assign({}, ...[p.style].flat(3).filter(Boolean))) }, p.children)
  // And the style of a ScrollView's content, where the board has its padding.
  const ScrollView = (p: { children?: ReactNode; contentContainerStyle?: unknown }) =>
    h('div', { 'data-content-style': JSON.stringify(Object.assign({}, ...[p.contentContainerStyle].flat(3).filter(Boolean))) }, p.children)
  return { ...reactNativeMock, Text, ScrollView, useWindowDimensions: () => ({ width: 700, height: state.height, fontScale: 1 }) }
})
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => state.insets }))
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
vi.mock('expo-haptics', () => ({ notificationAsync: async () => undefined, NotificationFeedbackType: { Success: 'success' } }))
vi.mock('../../theme', () => ({ useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }), accent: 'accent' }) }))
vi.mock('../../contexts/HouseholdContext', () => ({
  useHousehold: () => ({ members: state.members, currentMember: null, currentMemberStored: false, timezone: 'UTC' }),
}))
vi.mock('../../hooks/useLayoutWidth', () => ({ useLayoutWidth: () => [700, () => undefined] }))
vi.mock('../../hooks/useHouseholdToday', () => ({ useHouseholdToday: () => '2026-12-27' }))
vi.mock('../../hooks/useReduceMotion', () => ({ useReduceMotion: () => true }))
vi.mock('../../hooks/useTimeFormat', () => ({ useTimeFormat: () => ({ formatHHmm: (v: string) => v }) }))
vi.mock('../../hooks/useDeviceMode', () => ({ useDeviceMode: () => ({ mode: 'personal', shared: false }) }))
vi.mock('../../hooks/mutations/useTaskMutations', () => ({ useCompleteTaskFor: () => ({ mutateAsync: async () => null }) }))
vi.mock('./MemberProgress', () => ({ ProgressBar: () => null }))

const { TasksWallView } = await import('./TasksWallView')
const { TextSizeContext } = await import('../ui/Text')

const unmounts: (() => void)[] = []
afterEach(() => {
  unmounts.splice(0).forEach((u) => u())
  state.insets = { top: 0, bottom: 0, left: 0, right: 0 }
  state.height = 768
  state.members = []
})

const style = (el: Element) => JSON.parse(el.getAttribute('data-style') ?? '{}') as Record<string, unknown>

const TWO_MEMBERS = [
  { id: 'ann', name: 'Ann', color: '#112233' },
  { id: 'ben', name: 'Ben', color: '#445566' },
]

/** The wall, at the app's own text size `textScale`. */
function render(textScale = 1) {
  const onExit = vi.fn()
  const wall = createElement(TasksWallView, {
      tasks: [],
      clock: { block: 'morning', today: '2026-12-27', now: new Date('2026-12-27T08:00:00Z') },
      onExit,
      onMarkDoneFor: () => undefined,
      scope: 'now',
      block: 'morning',
      onScopeChange: () => undefined,
  } as never)
  const m = mount(createElement(TextSizeContext.Provider, { value: { textScale, osScale: 1, spacing: 'compact' } }, wall))
  unmounts.push(m.unmount)
  const exit = m.host.querySelector<HTMLElement>('[aria-label="Exit wall display"]')!
  const scope = m.host.querySelector<HTMLElement>('[aria-label="Show all chores"]')!
  const buttons = exit.parentElement!
  const header = buttons.parentElement!
  const title = Array.from(m.host.querySelectorAll('span')).find((s) => s.textContent === 'Morning chores')!
  const board = m.host.querySelector<HTMLElement>('[data-content-style]')
  const boardStyle = () => JSON.parse(board!.getAttribute('data-content-style')!) as Record<string, unknown>
  const columnWidths = () => Array.from(board!.children).map((column) => style(column).width)
  return { onExit, exit, scope, buttons, header, title, boardStyle, columnWidths }
}

describe('the wall header (#487)', () => {
  it('wraps at the normal text size, with the buttons on the first line', () => {
    const { header, buttons, title } = render()
    expect(style(header)).toMatchObject({ flexDirection: 'row-reverse', flexWrap: 'wrap' })
    expect(header.firstElementChild).toBe(buttons)
    expect(header.lastElementChild).toBe(title)
  })

  it('lets the title go below the buttons when they do not both fit on one line', () => {
    const { title } = render()
    // It takes the rest of its line, so it starts at the left, and is never wider than the header.
    expect(style(title)).toMatchObject({ flexGrow: 1, maxWidth: '100%' })
    // Never both of flexGrow and flexShrink. As the only child of the header that has them, React
    // Native's layout (Yoga) then gives it a basis of 0: it never wraps below the buttons, is crushed to
    // a column of single letters, and on a small phone the chores get no height at all. A browser does
    // not do this, so no browser preview shows it.
    expect(Boolean(style(title).flexGrow) && Boolean(style(title).flexShrink)).toBe(false)
  })

  it('keeps a gap between the title and the buttons, between their two lines, and between the buttons', () => {
    const { header, buttons } = render()
    expect(style(header)).toMatchObject({ columnGap: 12, rowGap: 8 })
    expect(style(buttons)).toMatchObject({ gap: 12 })
  })

  it('puts Exit at the right of the first line, also when the two buttons do not fit side by side', () => {
    const { buttons, exit, scope, onExit } = render()
    expect(style(buttons)).toMatchObject({ flexDirection: 'row-reverse', flexWrap: 'wrap', maxWidth: '100%' })
    expect(buttons.firstElementChild).toBe(exit)
    expect(buttons.lastElementChild).toBe(scope)
    // And it is a touch target of at least 44 points that leaves the wall.
    expect(style(exit).minHeight).toBeGreaterThanOrEqual(44)
    expect(style(exit).minWidth).toBeGreaterThanOrEqual(44)
    exit.click()
    expect(onExit).toHaveBeenCalledTimes(1)
  })

  it('keeps Exit, the title and the columns clear of the sensor housing and the rounded corners in landscape', () => {
    state.insets = { top: 0, bottom: 21, left: 47, right: 47 }
    state.members = TWO_MEMBERS
    const { header, boardStyle, columnWidths } = render()
    expect(style(header)).toMatchObject({ paddingLeft: 63, paddingRight: 63 })
    expect(boardStyle()).toMatchObject({ paddingLeft: 63, paddingRight: 63 })
    // The columns share what is left: 700 - 2 x 47 (insets) - 2 x 16 (padding) - 16 (gap).
    expect(columnWidths()).toEqual([279, 279])
  })

  it('has the same padding as before where there is no side inset (iPad)', () => {
    state.members = TWO_MEMBERS
    const { header, boardStyle, columnWidths } = render()
    expect(style(header)).toMatchObject({ paddingLeft: 16, paddingRight: 16, paddingVertical: 12 })
    expect(boardStyle()).toMatchObject({ paddingLeft: 16, paddingRight: 16 })
    expect(columnWidths()).toEqual([326, 326])
  })

  it("holds the title at the normal app text size in a short window (a phone held sideways), so there is room for the chores", () => {
    state.height = 375
    expect(style(render(1.5).title).fontSize).toBe(32)
    state.height = 768
    // A tall window (every iPad) keeps the size the person chose.
    expect(style(render(1.5).title).fontSize).toBe(48)
  })

  it('limits how far Dynamic Type enlarges the header, so it leaves room for the chores', () => {
    const { exit, scope, title } = render()
    expect(title.getAttribute('data-max-font')).toBe('1.5')
    expect(exit.querySelector('span')!.getAttribute('data-max-font')).toBe('2')
    expect(scope.querySelector('span')!.getAttribute('data-max-font')).toBe('2')
  })
})
