// @vitest-environment jsdom
/**
 * Where the day and week time grids stand, and their two timers (the clock line, every minute, and the midnight).
 *
 * The grids scroll to the current hour when the ScrollView has reported its own height and its content's, and again
 * when the Today button is pressed. Nothing else moves them. The first scroll used to be sent 100 ms after mounting,
 * with no second try, so a grid that was not laid out by then stayed at 12 AM. No timer may outlive the view.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { mount } from '../testing/mount'
import { layout } from '../testing/rn-dom-mock'
import { THEMES } from '../../theme/themes'

vi.mock('react-native', async () => (await import('../testing/rn-dom-mock')).reactNativeMock)
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
vi.mock('../../theme', () => ({
  useAppTheme: () => ({ accent: THEMES.light.palette.accent, colors: THEMES.light.palette }),
  readableOnLoose: (c: string) => c,
  withAlpha: (c: string) => c,
}))
vi.mock('../../hooks/useBreakpoint', () => ({ useBreakpoint: () => ({ width: 1000, breakpoint: 'expanded' }) }))
vi.mock('../../hooks/useLayoutWidth', () => ({ useLayoutWidth: () => [600, () => {}] }))
vi.mock('../../hooks/usePeriodSwipe', () => ({ usePeriodSwipe: () => ({ panHandlers: {}, accessibilityAction: () => {} }) }))
vi.mock('../../hooks/useTimeFormat', () => ({
  useTimeFormat: () => ({ formatTime: () => '', formatTimeRange: () => '', formatHour: (h: number) => `${h}:00` }),
}))

const { default: DayView } = await import('./DayView')
const { default: WeekView } = await import('./WeekView')

const noop = () => {}
const EVENT = { id: 'e', title: 'Vet', start_time: '2027-01-04T11:00:00', end_time: '2027-01-04T12:00:00' }
type Props = { events?: (typeof EVENT)[]; todayRequest?: number; date?: Date; householdTimezone?: string }
const day = ({ events = [], todayRequest, date = new Date(2027, 0, 4), householdTimezone }: Props = {}) =>
  createElement(DayView, { events, todayRequest, householdTimezone, selectedDate: date, onSelectEvent: noop, onCreateAtTime: noop, onDayChange: noop })
const week = ({ events = [], todayRequest, date = new Date(2027, 0, 3), householdTimezone }: Props = {}) =>
  createElement(WeekView, { events, todayRequest, householdTimezone, currentWeekStart: date, selectedDate: date, onSelectEvent: noop, onCreateAtTime: noop, onWeekChange: noop, onSelectSlot: noop, onSelectDay: noop, onOpenDay: noop })

type Scroller = HTMLElement & {
  scrollCalls?: { y: number; animated: boolean }[]
  __onContentSizeChange?: (width: number, height: number) => void
  __onScrollBeginDrag?: () => void
}
const scroller = (host: HTMLElement) =>
  Array.from(host.querySelectorAll<Scroller>('div')).find((el) => el.scrollCalls)!
const frame = (el: Scroller) => act(() => layout(el, 600, 700))
const content = (el: Scroller, height = 1440) => act(() => el.__onContentSizeChange?.(600, height))

/** 9:41 in the morning: the grid stands 100 points above 9 AM. */
const AT_NINE = { y: 440, animated: false }

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2027, 0, 4, 9, 41))
})
afterEach(() => {
  vi.useRealTimers()
})

describe.each([
  ['DayView', day],
  ['WeekView', week],
])('%s', (_name, view) => {
  it('has two timers, the clock line and the midnight, and none after it unmounts', () => {
    const m = mount(view())
    expect(vi.getTimerCount()).toBe(2)
    m.unmount()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('scrolls to the current hour once it is laid out, however late that is', () => {
    const m = mount(view())
    const el = scroller(m.host)
    act(() => void vi.advanceTimersByTime(5_000))
    expect(el.scrollCalls).toEqual([])
    frame(el)
    expect(el.scrollCalls).toEqual([])
    content(el)
    expect(el.scrollCalls).toEqual([AT_NINE])
  })

  it('also when the content reports its size first', () => {
    const m = mount(view())
    const el = scroller(m.host)
    content(el)
    expect(el.scrollCalls).toEqual([])
    frame(el)
    expect(el.scrollCalls).toEqual([AT_NINE])
  })

  it('stays put when events arrive, the sizes are reported again, midnight passes or another week or day shows', () => {
    const m = mount(view())
    const el = scroller(m.host)
    frame(el)
    content(el)
    m.rerender(view({ events: [EVENT] }))
    content(el, 1500)
    frame(el)
    act(() => void vi.advanceTimersByTime(24 * 60 * 60_000))
    m.rerender(view({ events: [EVENT], date: new Date(2027, 0, 10) }))
    content(el)
    expect(el.scrollCalls).toEqual([AT_NINE])
  })

  it('scrolls to the current hour again at each press of Today, also after a scroll by hand', () => {
    const m = mount(view({ todayRequest: 0 }))
    const el = scroller(m.host)
    frame(el)
    content(el)
    act(() => el.__onScrollBeginDrag?.())
    m.rerender(view({ todayRequest: 0 }))
    expect(el.scrollCalls).toEqual([AT_NINE])
    vi.setSystemTime(new Date(2027, 0, 4, 15, 0))
    m.rerender(view({ todayRequest: 1 }))
    expect(el.scrollCalls).toEqual([AT_NINE, { y: 800, animated: false }])
    m.rerender(view({ todayRequest: 2 }))
    expect(el.scrollCalls).toHaveLength(3)
  })

  it.each([
    ['America/Denver', 5],
    ['America/New_York', 7],
    ['Asia/Karachi', 17],
    // 17:30, and 2:00 of the next day.
    ['Asia/Kolkata', 17],
    ['Pacific/Kiritimati', 2],
  ])('scrolls to the hour of a household in %s, at first and at a press of Today', (householdTimezone, hour) => {
    vi.setSystemTime(new Date('2027-01-04T12:00:00Z'))
    const m = mount(view({ householdTimezone, todayRequest: 0 }))
    const el = scroller(m.host)
    frame(el)
    content(el)
    m.rerender(view({ householdTimezone, todayRequest: 1 }))
    const there = { y: Math.max(0, hour * 60 - 100), animated: false }
    expect(el.scrollCalls).toEqual([there, there])
  })

  it('does not move a person who scrolled before the grid reported its size', () => {
    const m = mount(view())
    const el = scroller(m.host)
    act(() => el.__onScrollBeginDrag?.())
    frame(el)
    content(el)
    expect(el.scrollCalls).toEqual([])
  })

  it('does not scroll for a Today pressed before it was shown', () => {
    const m = mount(view({ todayRequest: 3 }))
    expect(scroller(m.host).scrollCalls).toEqual([])
  })
})
