// @vitest-environment jsdom
/**
 * The action cards under the Meals week, rendered: their order, short labels and full spoken names, two by two only
 * where the row is too narrow for the text, labels that may wrap, and the home indicator beside the iPad rail. What
 * each card does on the screen is in meals-screen.test.tsx.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { mount } from '../testing/mount'
import { layout } from '../testing/rn-dom-mock'

const state = vi.hoisted(() => ({
  win: { width: 1024, height: 768, scale: 2, fontScale: 1 },
  isPad: true,
  bottom: 20,
}))

vi.mock('react-native', async () => {
  const { reactNativeMock } = await import('../testing/rn-dom-mock')
  return {
    ...reactNativeMock,
    useWindowDimensions: () => state.win,
    Platform: {
      ...reactNativeMock.Platform,
      get isPad() {
        return state.isPad
      },
    },
  }
})
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 24, bottom: state.bottom, left: 0, right: 0 }) }))
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
vi.mock('../../theme', () => ({
  useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }), accent: 'accent' }),
}))

const { MealsActionBar } = await import('./MealsActionBar')
const { TextSizeContext } = await import('../ui/Text')

const NAMES = ['Plan week', 'Add to list', 'Recipes', 'Pantry']
const pressed: string[] = []
const bar = (textScale = 1) =>
  createElement(
    TextSizeContext.Provider,
    { value: { textScale, osScale: 1, spacing: 'compact' } },
    createElement(MealsActionBar, {
      onPlanWeek: () => void pressed.push('plan'),
      onAddToList: () => void pressed.push('list'),
      onAllRecipes: () => void pressed.push('recipes'),
      onPantry: () => void pressed.push('pantry'),
    })
  )
const cards = (host: HTMLElement) => Array.from(host.querySelectorAll<HTMLElement>('[role="button"]'))
/** The card names row by row. */
const rows = (host: HTMLElement) => Array.from(host.firstElementChild!.children).map((row) => Array.from(row.children).map((c) => c.getAttribute('aria-label')))
const style = (el: Element) => JSON.parse(el.getAttribute('data-style') ?? '{}') as Record<string, unknown>

beforeEach(() => {
  state.win = { width: 1024, height: 768, scale: 2, fontScale: 1 }
  state.isPad = true
  state.bottom = 20
  pressed.length = 0
})

describe('the Meals action cards', () => {
  it('are one row of four in the order of the old buttons, each named by the label it shows, the full name as its hint', () => {
    const { host } = mount(bar())
    expect(rows(host)).toEqual([NAMES])
    expect(cards(host).map((c) => c.textContent)).toEqual(NAMES)
    expect(cards(host).map((c) => c.getAttribute('data-hint'))).toEqual(['Plan my week', 'Add week to shopping list', 'All recipes', null])
  })

  it('report their height as laid out', () => {
    const heights: number[] = []
    const { host, act } = mount(
      createElement(MealsActionBar, { onPlanWeek() {}, onAddToList() {}, onAllRecipes() {}, onPantry() {}, onHeight: (h) => void heights.push(h) })
    )
    act(() => layout(host.firstElementChild as HTMLElement, 700, 84))
    expect(heights).toEqual([84])
  })

  it('each does its own action', () => {
    const { host, act } = mount(bar())
    for (const card of cards(host)) act(() => card.click())
    expect(pressed).toEqual(['plan', 'list', 'recipes', 'pantry'])
  })

  it('never limit a label to a number of lines', () => {
    const { host } = mount(bar(1.5))
    expect(host.querySelectorAll('[data-lines]')).toHaveLength(0)
  })

  it('go two by two when the measured row is too narrow, and back when it widens', () => {
    const { host, act } = mount(bar(1.5))
    const root = () => host.firstElementChild as HTMLElement
    act(() => layout(root(), 320, 130))
    expect(rows(host)).toEqual([NAMES.slice(0, 2), NAMES.slice(2)])
    act(() => layout(root(), 700, 64))
    expect(rows(host)).toEqual([NAMES])
  })

  it('count Dynamic Type too, which the text size setting does not include at its normal size', () => {
    state.win = { width: 393, height: 852, scale: 3, fontScale: 1 }
    const first = mount(bar())
    expect(rows(first.host)).toHaveLength(1)
    first.unmount()
    state.win = { ...state.win, fontScale: 1.786 }
    expect(rows(mount(bar()).host)).toHaveLength(2)
  })

  it('keep clear of the home indicator beside the iPad rail only: the bottom tab bar already does', () => {
    state.win = { width: 1180, height: 820, scale: 2, fontScale: 1 }
    const rail = mount(bar())
    expect(style(rail.host.firstElementChild!).paddingBottom).toBe(20)
    rail.unmount()
    state.win = { width: 820, height: 1180, scale: 2, fontScale: 1 }
    expect(style(mount(bar()).host.firstElementChild!).paddingBottom).toBeUndefined()
    state.isPad = false
    state.win = { width: 1000, height: 430, scale: 3, fontScale: 1 }
    expect(style(mount(bar()).host.firstElementChild!).paddingBottom).toBeUndefined()
  })
})
