// @vitest-environment jsdom
/**
 * The month grid on a phone ends above the floating Today and + buttons, which used to cover the last week of a
 * six-row month. The weeks get shorter where they must, and the grid scrolls where even that is not enough.
 */
import { createElement as h } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { mount } from '../testing/mount'
import { FLOATING_BUTTON_CLEARANCE } from '../../lib/calendar-layout'

vi.mock('react-native', async () => {
  const base = (await import('../testing/rn-dom-mock')).reactNativeMock
  const { createElement } = await import('react')
  return {
    ...base,
    // Marked, with the room its content keeps at the end and whether it scrolls.
    ScrollView: (p: { children?: unknown; contentContainerStyle?: unknown; scrollEnabled?: boolean }) =>
      createElement(
        'div',
        { 'data-scroll': JSON.stringify(p.contentContainerStyle ?? {}), 'data-scrolls': String(p.scrollEnabled ?? true) },
        p.children as never
      ),
    PanResponder: { create: () => ({ panHandlers: {} }) },
    useWindowDimensions: () => ({ width: 402, height: 874, scale: 3, fontScale: 1 }),
  }
})
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
vi.mock('../../theme', () => ({
  useAppTheme: () => ({ accent: '#336699', colors: new Proxy({}, { get: (_t, k) => String(k) }) }),
  readableOnLoose: () => '#ffffff',
}))
vi.mock('../../hooks/useReduceMotion', () => ({ useReduceMotion: () => true }))

const { default: MonthView } = await import('./MonthView')
const { layout } = await import('../testing/rn-dom-mock')

/** One bar across the 8th and 9th, as a visit of two days. */
const VISIT = { id: 'v', title: 'Visit', start_time: '2027-01-08T00:00:00', end_time: '2027-01-09T23:59:59', all_day: true }

/** The month in a grid `height` points tall. January 2027 has six rows from Sunday, April five. */
function month(height: number, monthIndex = 0, events = [VISIT]) {
  const view = (shown: (typeof VISIT)[]) =>
    h(MonthView, {
      events: shown,
      selectedDate: new Date(2027, monthIndex, 1),
      onSelectDate: () => {},
      onQuickCreate: () => {},
      currentMonth: new Date(2027, monthIndex, 1),
      onMonthChange: () => {},
    })
  const m = mount(view(events))
  const views = Array.from(m.host.querySelectorAll<HTMLElement>('div')).filter((e) => '__onLayout' in e)
  m.act(() => views.forEach((v) => layout(v, 402, height)))
  const cell = m.host.querySelector<HTMLElement>('[aria-label*=" 15,"]')!
  const rowHeight = JSON.parse(cell.getAttribute('data-style')!).minHeight as number
  const rows = cell.parentElement!.parentElement!.children.length
  const scroll = m.host.querySelector<HTMLElement>('[data-scroll]')
  const clearance = JSON.parse(scroll?.getAttribute('data-scroll') ?? '{}').paddingBottom === FLOATING_BUTTON_CLEARANCE
  const scrolls = () => m.host.querySelector('[data-scrolls]')?.getAttribute('data-scrolls') === 'true'
  const arrive = (shown: (typeof VISIT)[]) => m.rerender(view(shown))
  return { host: m.host, cell, rowHeight, rows, scroll, scrolls, clearance, arrive }
}

/** The usual row: 56pt and one bar lane. */
const USUAL = month(900).rowHeight

describe('the month grid on a phone', () => {
  it('keeps its usual rows and does not scroll where six weeks fit above the buttons', () => {
    const grid = month(6 * USUAL + FLOATING_BUTTON_CLEARANCE)
    expect(grid.rows).toBe(6)
    expect(grid.rowHeight).toBe(USUAL)
    expect(grid.scrolls()).toBe(false)
    expect(grid.clearance).toBe(true)
  })

  it('is not drawn anew when events arrive that make it scroll, so a swipe under way is not lost', () => {
    // January without bars fits these six rows; the bar of the visit makes every row taller than the room.
    const bare = month(900, 0, []).rowHeight
    const grid = month(6 * bare + FLOATING_BUTTON_CLEARANCE, 0, [])
    expect(grid.scrolls()).toBe(false)
    grid.arrive([VISIT])
    expect(grid.scrolls()).toBe(true)
    expect(grid.host.textContent).toContain('Visit')
    expect(grid.cell.isConnected).toBe(true)
    expect(grid.scroll?.isConnected).toBe(true)
  })

  it('makes the weeks shorter where six would reach under the buttons', () => {
    // An iPhone of 402pt with a countdown above the month.
    const grid = month(447)
    expect(grid.rowHeight).toBeLessThan(USUAL)
    expect(grid.rows * grid.rowHeight).toBeLessThanOrEqual(447 - FLOATING_BUTTON_CLEARANCE)
    expect(grid.host.textContent).toContain('Visit')
  })

  it('leaves a month of five weeks without bars as it was', () => {
    // April's rows reserve no bar lane, so they are lower than January's.
    const usual = month(900, 3).rowHeight
    const grid = month(5 * usual + FLOATING_BUTTON_CLEARANCE, 3)
    expect(grid.rows).toBe(5)
    expect(grid.rowHeight).toBe(usual)
    expect(usual).toBeLessThan(USUAL)
    expect(grid.scrolls()).toBe(false)
  })

  it('scrolls, clear of the buttons, where even the shortest weeks do not fit', () => {
    const grid = month(300)
    expect(grid.rows * grid.rowHeight).toBeGreaterThan(300 - FLOATING_BUTTON_CLEARANCE)
    expect(grid.scrolls()).toBe(true)
    expect(grid.clearance).toBe(true)
    expect(grid.host.textContent).toContain('Visit')
  })
})
