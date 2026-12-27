// @vitest-environment jsdom
/**
 * The month grid at the larger text sizes (#255): each cell keeps its share of the screen, so fewer events fit,
 * the "+N" counts every one left out, and the bars start under the day number.
 */
import { describe, expect, it, vi } from 'vitest'
import { createElement as h } from 'react'
import { mount } from '../testing/mount'
import type { TextSizeValue } from '../ui/Text'

vi.mock('react-native', async () => {
  const base = (await import('../testing/rn-dom-mock')).reactNativeMock
  const { createElement } = await import('react')
  return {
    ...base,
    // Marked, with the room its content keeps at the end, so a test can tell whether the grid scrolls.
    ScrollView: (p: { children?: unknown; contentContainerStyle?: unknown }) =>
      createElement('div', { 'data-scroll': JSON.stringify(p.contentContainerStyle ?? {}) }, p.children as never),
    PanResponder: { create: () => ({ panHandlers: {} }) },
    useWindowDimensions: () => ({ width: 768, height: 1024, scale: 2, fontScale: 1 }),
  }
})
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
vi.mock('../../theme', () => ({
  useAppTheme: () => ({ accent: '#336699', colors: new Proxy({}, { get: (_t, k) => String(k) }) }),
  readableOnLoose: () => '#ffffff',
}))
vi.mock('../../hooks/useReduceMotion', () => ({ useReduceMotion: () => true }))

const { default: MonthView } = await import('./MonthView')
const { TextSizeContext } = await import('../ui/Text')
const { layout } = await import('../testing/rn-dom-mock')

const at = (textScale: number): TextSizeValue => ({ textScale, osScale: 1, spacing: 'compact' })
const style = (el: Element) => JSON.parse(el.getAttribute('data-style') ?? '{}') as Record<string, number | string>

const single = (n: number, day: string) => ({
  id: `${day}-${n}`,
  title: `Event ${n}`,
  start_time: `2026-12-${day}T1${n}:00:00`,
  end_time: `2026-12-${day}T1${n}:30:00`,
})
/** Four events on the 17th, and on the 9th two events under a bar from the 8th to the 11th. */
const EVENTS = [
  ...[1, 2, 3, 4].map((n) => single(n, '17')),
  ...[1, 2].map((n) => single(n, '09')),
  { id: 'trip', title: 'Trip', start_time: '2026-12-08T00:00:00', end_time: '2026-12-11T23:59:59', all_day: true },
]

/** The grid, laid out `height` points tall. */
function month(textScale: number, height = 700, events: typeof EVENTS = EVENTS) {
  const m = mount(
    h(
      TextSizeContext.Provider,
      { value: at(textScale) },
      h(MonthView, {
        events,
        selectedDate: new Date(2026, 11, 1),
        onSelectDate: () => {},
        onQuickCreate: () => {},
        currentMonth: new Date(2026, 11, 1),
        onMonthChange: () => {},
      })
    )
  )
  const views = Array.from(m.host.querySelectorAll<HTMLElement>('div')).filter((e) => '__onLayout' in e)
  m.act(() => views.forEach((v) => layout(v, 900, height)))
  const cell = (day: number) => m.host.querySelector<HTMLElement>(`[aria-label^="December ${day},"]`)!
  const chips = (day: number) =>
    Array.from(cell(day).querySelectorAll('div[data-style]')).filter((e) => style(e).backgroundColor !== undefined && e.textContent!.startsWith('Event'))
  const more = (day: number) => Array.from(cell(day).querySelectorAll('span')).find((s) => /^\+\d+$/.test(s.textContent!))?.textContent
  const bar = () => Array.from(m.host.querySelectorAll('span')).find((s) => s.textContent === 'Trip')
  return { host: m.host, cell, chips, more, bar }
}

/** The view that holds the bars of one week. */
const barTop = (bar: Element) => {
  let el: Element | null = bar
  while (el && style(el).top === undefined) el = el.parentElement
  let holder = el!.parentElement!
  while (style(holder).top === undefined) holder = holder.parentElement!
  return style(holder).top
}

describe('the month grid and the text size', () => {
  it('is as it was at the normal size', () => {
    const grid = month(1)
    expect(grid.host.querySelector('[data-scroll]')).toBeNull()
    expect(grid.chips(17).map((c) => style(c).height)).toEqual([16, 16, 16])
    expect(grid.more(17)).toBe('+1')
    expect(barTop(grid.bar()!)).toBe(22)
  })

  it('shows fewer and taller events with larger text, and counts the rest', () => {
    const grid = month(1.5)
    const shown = grid.chips(17)
    expect(shown.length).toBeGreaterThan(0)
    expect(shown.length).toBeLessThan(3)
    expect(shown.map((c) => style(c).height)).toEqual(shown.map(() => 24))
    expect(grid.more(17)).toBe(`+${4 - shown.length}`)
  })

  it('keeps no room for bars in a week that has none', () => {
    const noBars = EVENTS.filter((e) => e.id !== 'trip')
    for (const height of [500, 560, 620]) {
      const withBarElsewhere = month(1.5, height)
      const alone = month(1.5, height, noBars)
      expect(withBarElsewhere.chips(17).length).toBe(alone.chips(17).length)
      expect(withBarElsewhere.more(17)).toBe(alone.more(17))
    }
  })

  it('counts the events under a bar by themselves', () => {
    const grid = month(1.5)
    const shown = grid.chips(9).length
    expect(grid.more(9)).toBe(shown === 2 ? undefined : `+${2 - shown}`)
    expect(grid.bar()).toBeDefined()
  })

  it('starts the bars under the taller day number, and gives that number its line', () => {
    const grid = month(1.5)
    // 17 points of day number, half as large again, and the gap under it.
    expect(barTop(grid.bar()!)).toBe(31)
    const number = Array.from(grid.cell(17).querySelectorAll('span')).find((s) => s.textContent === '17')!
    expect(style(number)).toMatchObject({ fontSize: 21, lineHeight: 25.5 })
  })

  it('scrolls a month that is taller than the screen, clear of the floating buttons, rather than cutting it', () => {
    const grid = month(1.5, 200)
    const scroll = grid.host.querySelector('[data-scroll]')!
    expect(scroll.contains(grid.cell(31))).toBe(true)
    expect(JSON.parse(scroll.getAttribute('data-scroll')!).paddingBottom).toBeGreaterThan(0)
    // The rows keep the height their day number and one line need, not a fifth of 200 points.
    expect(Number(style(grid.cell(17)).minHeight)).toBeGreaterThan(40)
    expect(grid.more(17)).toBeDefined()
  })
})
