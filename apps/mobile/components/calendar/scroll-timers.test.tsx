// @vitest-environment jsdom
/**
 * The day and week views scroll to the current hour 100 ms after they mount, and tick the clock line every minute.
 * Neither timer may outlive the view: a `setTimeout(…, 100)` that fired after its test ended reached a `ScrollView`
 * stand-in with no `scrollTo` and crashed `main` ("scrollRef.current?.scrollTo is not a function") with every test
 * green. The mock's ScrollView now has `scrollTo`, and the views clear both timers when they unmount.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { mount } from '../testing/mount'
import { THEMES } from '../../theme/themes'

vi.mock('react-native', async () => (await import('../testing/rn-dom-mock')).reactNativeMock)
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
vi.mock('../../theme', () => ({
  useAppTheme: () => ({ accent: THEMES.light.palette.accent, colors: THEMES.light.palette }),
  readableOnLoose: (c: string) => c,
  withAlpha: (c: string) => c,
}))
vi.mock('../../hooks/useBreakpoint', () => ({ useBreakpoint: () => ({ width: 1000, breakpoint: 'regular' }) }))
vi.mock('../../hooks/useLayoutWidth', () => ({ useLayoutWidth: () => [600, () => {}] }))
vi.mock('../../hooks/usePeriodSwipe', () => ({ usePeriodSwipe: () => ({ panHandlers: {}, accessibilityAction: () => {} }) }))
vi.mock('../../hooks/useTimeFormat', () => ({
  useTimeFormat: () => ({ formatTimeRange: () => '', formatHour: (h: number) => `${h}:00` }),
}))

const { default: DayView } = await import('./DayView')
const { default: WeekView } = await import('./WeekView')

const noop = () => {}
const day = () => createElement(DayView, { events: [], selectedDate: new Date(2027, 0, 4), onSelectEvent: noop, onCreateAtTime: noop, onDayChange: noop })
const week = () => createElement(WeekView, { events: [], currentWeekStart: new Date(2027, 0, 3), onSelectEvent: noop, onCreateAtTime: noop, onWeekChange: noop, selectedDate: new Date(2027, 0, 3), onSelectSlot: noop, onSelectDay: noop, onOpenDay: noop })

afterEach(() => {
  vi.useRealTimers()
})

describe.each([
  ['DayView', day],
  ['WeekView', week],
])('%s timers', (_name, view) => {
  it('leaves no timer pending after it unmounts, and the scroll never fires into a gone view', () => {
    vi.useFakeTimers()
    const m = mount(view())
    // The scroll-to-now timeout and the minute tick are both pending while it is on screen.
    expect(vi.getTimerCount()).toBe(2)
    m.unmount()
    expect(vi.getTimerCount()).toBe(0)
    expect(() => vi.advanceTimersByTime(120_000)).not.toThrow()
  })

  it('scrolls to the current hour once, 100 ms after it mounts', () => {
    vi.useFakeTimers()
    const m = mount(view())
    const scroller = Array.from(m.host.querySelectorAll<HTMLElement & { scrollCalls?: unknown[] }>('div')).find((el) => el.scrollCalls)
    expect(scroller).toBeTruthy()
    expect(scroller!.scrollCalls).toEqual([])
    vi.advanceTimersByTime(100)
    expect(scroller!.scrollCalls).toHaveLength(1)
    expect(scroller!.scrollCalls![0]).toMatchObject({ animated: false })
    m.unmount()
  })
})
