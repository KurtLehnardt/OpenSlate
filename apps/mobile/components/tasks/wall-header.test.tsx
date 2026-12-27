// @vitest-environment jsdom
/**
 * The header of the Tasks wall (#487): Exit is never pushed off the screen. jsdom lays nothing out, so
 * these pin the flexbox rules that do it: the header and its buttons are reversed rows that wrap, with
 * Exit first, so Exit is at the right of the first line at every width and text size.
 */
import { createElement, type ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '../testing/mount'

const state = vi.hoisted(() => ({ insets: { top: 0, bottom: 0, left: 0, right: 0 } }))

vi.mock('react-native', async () => {
  const { reactNativeMock } = await import('../testing/rn-dom-mock')
  const { createElement: h } = await import('react')
  // The shared mock drops the Dynamic Type limit of a text; it is what these tests read.
  const Text = (p: { children?: ReactNode; style?: unknown; maxFontSizeMultiplier?: number }) =>
    h('span', { 'data-max-font': p.maxFontSizeMultiplier, 'data-style': JSON.stringify(Object.assign({}, ...[p.style].flat(3).filter(Boolean))) }, p.children)
  return { ...reactNativeMock, Text }
})
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => state.insets }))
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
vi.mock('expo-haptics', () => ({ notificationAsync: async () => undefined, NotificationFeedbackType: { Success: 'success' } }))
vi.mock('../../theme', () => ({ useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }), accent: 'accent' }) }))
vi.mock('../../contexts/HouseholdContext', () => ({
  useHousehold: () => ({ members: [], currentMember: null, currentMemberStored: false, timezone: 'UTC' }),
}))
vi.mock('../../hooks/useLayoutWidth', () => ({ useLayoutWidth: () => [320, () => undefined] }))
vi.mock('../../hooks/useHouseholdToday', () => ({ useHouseholdToday: () => '2026-12-27' }))
vi.mock('../../hooks/useReduceMotion', () => ({ useReduceMotion: () => true }))
vi.mock('../../hooks/useTimeFormat', () => ({ useTimeFormat: () => ({ formatHHmm: (v: string) => v }) }))
vi.mock('../../hooks/useDeviceMode', () => ({ useDeviceMode: () => ({ mode: 'personal', shared: false }) }))
vi.mock('../../hooks/mutations/useTaskMutations', () => ({ useCompleteTaskFor: () => ({ mutateAsync: async () => null }) }))
vi.mock('./MemberProgress', () => ({ ProgressBar: () => null }))

const { TasksWallView } = await import('./TasksWallView')

const unmounts: (() => void)[] = []
afterEach(() => {
  unmounts.splice(0).forEach((u) => u())
  state.insets = { top: 0, bottom: 0, left: 0, right: 0 }
})

const style = (el: Element) => JSON.parse(el.getAttribute('data-style') ?? '{}') as Record<string, unknown>

function render() {
  const onExit = vi.fn()
  const m = mount(
    createElement(TasksWallView, {
      tasks: [],
      clock: { block: 'morning', today: '2026-12-27', now: new Date('2026-12-27T08:00:00Z') },
      onExit,
      onMarkDoneFor: () => undefined,
      scope: 'now',
      block: 'morning',
      onScopeChange: () => undefined,
    } as never)
  )
  unmounts.push(m.unmount)
  const exit = m.host.querySelector<HTMLElement>('[aria-label="Exit wall display"]')!
  const scope = m.host.querySelector<HTMLElement>('[aria-label="Show all chores"]')!
  const buttons = exit.parentElement!
  const header = buttons.parentElement!
  const title = Array.from(m.host.querySelectorAll('span')).find((s) => s.textContent === 'Morning chores')!
  return { onExit, exit, scope, buttons, header, title }
}

describe('the wall header (#487)', () => {
  it('wraps at the normal text size, with the buttons on the first line', () => {
    const { header, buttons, title } = render()
    expect(style(header)).toMatchObject({ flexDirection: 'row-reverse', flexWrap: 'wrap' })
    expect(header.firstElementChild).toBe(buttons)
    expect(header.lastElementChild).toBe(title)
    // Alone on its line, or beside the buttons, the title starts at the left and may shrink.
    expect(style(title)).toMatchObject({ flexGrow: 1, flexShrink: 1 })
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

  it('keeps Exit clear of the sensor housing and the rounded corner in landscape', () => {
    state.insets = { top: 0, bottom: 21, left: 47, right: 47 }
    const { header } = render()
    expect(style(header)).toMatchObject({ paddingLeft: 16, paddingRight: 63 })
  })

  it('has the same padding as before where there is no side inset (iPad)', () => {
    const { header } = render()
    expect(style(header)).toMatchObject({ paddingLeft: 16, paddingRight: 16, paddingVertical: 12 })
  })

  it('limits how far Dynamic Type enlarges the header, so it leaves room for the chores', () => {
    const { exit, scope, title } = render()
    expect(title.getAttribute('data-max-font')).toBe('1.5')
    expect(exit.querySelector('span')!.getAttribute('data-max-font')).toBe('2')
    expect(scope.querySelector('span')!.getAttribute('data-max-font')).toBe('2')
  })
})
