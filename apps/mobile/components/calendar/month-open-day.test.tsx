// @vitest-environment jsdom
/**
 * Month view, issue #480: one tap selects a day at once, a second tap on the same day opens it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { mount } from '../testing/mount'
import { accessibilityAction } from '../testing/rn-dom-mock'

const pan = vi.hoisted(() => ({ release: null as null | ((e: unknown, gs: { dx: number; dy: number }) => void) }))

vi.mock('react-native', async () => {
  const base = (await import('../testing/rn-dom-mock')).reactNativeMock
  return {
    ...base,
    // The shared mock drops long presses: a wrapper hears them as a contextmenu event.
    TouchableOpacity: (props: { onLongPress?: () => void }) =>
      createElement('div', { onContextMenu: props.onLongPress }, createElement(base.TouchableOpacity, props)),
    PanResponder: {
      create: (config: { onPanResponderRelease: (e: unknown, gs: { dx: number; dy: number }) => void }) => {
        pan.release = config.onPanResponderRelease
        return { panHandlers: {} }
      },
    },
    useWindowDimensions: () => ({ width: 1024, height: 768, scale: 2, fontScale: 1 }),
  }
})
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
vi.mock('../../theme', () => ({
  useAppTheme: () => ({ accent: '#336699', colors: new Proxy({}, { get: (_t, k) => String(k) }) }),
  readableOnLoose: () => '#ffffff',
}))
vi.mock('../../hooks/useReduceMotion', () => ({ useReduceMotion: () => true }))

const { default: MonthView } = await import('./MonthView')
const { resetCalendarTraceForTests } = await import('../../lib/calendar-trace')

const SKI = { id: 'e2', title: 'Ski trip', start_time: '2026-12-08T00:00:00', end_time: '2026-12-10T23:59:59', all_day: true }

let now = 0

beforeEach(() => {
  now = 10_000
  vi.spyOn(performance, 'now').mockImplementation(() => now)
})

afterEach(() => {
  resetCalendarTraceForTests()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

function setup() {
  const calls = { select: vi.fn(), open: vi.fn(), create: vi.fn(), event: vi.fn(), month: vi.fn() }
  const element = (month: Date) =>
    createElement(MonthView, {
      events: [SKI],
      selectedDate: new Date(2026, 11, 1),
      onSelectDate: calls.select,
      onOpenDay: calls.open,
      onQuickCreate: calls.create,
      onSelectEvent: calls.event,
      currentMonth: month,
      onMonthChange: (d: Date) => {
        calls.month(d)
        m.rerender(element(d))
      },
    })
  const m = mount(element(new Date(2026, 11, 1)))
  const day = (n: number) => m.host.querySelector<HTMLElement>(`[aria-label^="December ${n}, "]`)!
  const press = (el: HTMLElement) => m.act(() => el.click())
  /** A tap as the device reports it, with the time of the touch. */
  const touchAt = (el: HTMLElement, timestamp: number) =>
    m.act(() => {
      const click = new MouseEvent('click', { bubbles: true })
      Object.defineProperty(click, 'timestamp', { value: timestamp })
      el.dispatchEvent(click)
    })
  const tap = (n: number, after = 0) => {
    now += after
    press(day(n))
  }
  return { m, calls, day, tap, press, touchAt }
}

const DEC = (n: number) => new Date(2026, 11, n)

describe('MonthView: a day tapped twice', () => {
  it('one tap selects at once and opens nothing', () => {
    const { calls, tap } = setup()
    tap(10)
    expect(calls.select.mock.calls).toEqual([[DEC(10)]])
    expect(calls.open).not.toHaveBeenCalled()
  })

  it('a second tap on the same day within 350 ms opens it', () => {
    const { calls, tap } = setup()
    tap(10)
    tap(10, 350)
    expect(calls.open.mock.calls).toEqual([[DEC(10)]])
    expect(calls.select.mock.calls).toEqual([[DEC(10)], [DEC(10)]])
  })

  it('a second tap that is too slow only selects, and counts as a first tap', () => {
    const { calls, tap } = setup()
    tap(10)
    tap(10, 351)
    expect(calls.open).not.toHaveBeenCalled()
    tap(10, 200)
    expect(calls.open).toHaveBeenCalledTimes(1)
  })

  it('two quick taps on two different days only select', () => {
    const { calls, tap } = setup()
    tap(10)
    tap(11, 100)
    expect(calls.open).not.toHaveBeenCalled()
    expect(calls.select.mock.calls).toEqual([[DEC(10)], [DEC(11)]])
  })

  it('a third quick tap does not open the day again', () => {
    const { calls, tap } = setup()
    tap(10)
    tap(10, 100)
    tap(10, 100)
    expect(calls.open).toHaveBeenCalledTimes(1)
  })

  it('goes by the time of the touches, not by when a busy app gets to them', () => {
    const { calls, day, touchAt } = setup()
    touchAt(day(10), 1000)
    now += 2000 // the app drew for two seconds before the second tap reached it
    touchAt(day(10), 1200)
    expect(calls.open).toHaveBeenCalledTimes(1)
    // And two taps far apart, handled together, are not a double tap.
    touchAt(day(11), 5000)
    touchAt(day(11), 6000)
    expect(calls.open).toHaveBeenCalledTimes(1)
  })

  it('a tap after swipes to another month and back is a first tap', () => {
    const { m, calls, tap } = setup()
    tap(10)
    m.act(() => pan.release!({}, { dx: -300, dy: 0 }))
    m.act(() => pan.release!({}, { dx: 300, dy: 0 }))
    expect(calls.month).toHaveBeenCalledTimes(2)
    tap(10, 100)
    expect(calls.open).not.toHaveBeenCalled()
  })

  it('a tap on an event bar opens the event, and the tap after it is a first tap', () => {
    const { m, calls, tap, press } = setup()
    tap(8)
    press(m.host.querySelector<HTMLElement>('[aria-label^="Ski trip"]')!)
    expect(calls.event.mock.calls).toEqual([[SKI]])
    tap(8, 100)
    expect(calls.open).not.toHaveBeenCalled()
  })

  it('a long press makes a new event, and the tap after it is a first tap', () => {
    const { m, calls, day, tap } = setup()
    tap(10)
    m.act(() => void day(10).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true })))
    expect(calls.create.mock.calls).toEqual([[DEC(10)]])
    tap(10, 100)
    expect(calls.open).not.toHaveBeenCalled()
  })

  it('offers VoiceOver the action "Open day", which opens the day at once', () => {
    const { m, calls, day } = setup()
    expect(JSON.parse(day(10).dataset.actions!)).toEqual([{ name: 'openDay', label: 'Open day' }])
    m.act(() => accessibilityAction(day(10), 'somethingElse'))
    expect(calls.open).not.toHaveBeenCalled()
    m.act(() => accessibilityAction(day(10), 'openDay'))
    expect(calls.open.mock.calls).toEqual([[DEC(10)]])
  })
})
