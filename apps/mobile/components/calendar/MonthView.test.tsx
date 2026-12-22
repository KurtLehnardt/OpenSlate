// @vitest-environment jsdom
/**
 * The month grid after a month change (the wall iPad, December to January): the
 * new month must be drawn on screen, not one width to the side.
 *
 * React Native's native-driven Animated.timing is modelled in
 * components/testing/native-driver-animated.tsx, in the order React Native 0.81
 * ends one: the start() callback, then the copy of the native end value into the
 * JS value, then a re-render of the Animated.View. The old code reset the slide
 * with setValue(0) inside the callback, the copy undid it, and the January grid
 * rendered at translateX -1024: blank until a view switch remounted it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement, useState } from 'react'
import { mount } from '../testing/mount'
import { finishNativeAnimations } from '../testing/native-driver-animated'

const motion = vi.hoisted(() => ({ reduce: false }))

vi.mock('react-native', async () => {
  const base = (await import('../testing/rn-dom-mock')).reactNativeMock
  const { nativeDrivenAnimated } = await import('../testing/native-driver-animated')
  return {
    ...base,
    Animated: nativeDrivenAnimated,
    PanResponder: { create: () => ({ panHandlers: {} }) },
    useWindowDimensions: () => ({ width: 1024, height: 768, scale: 2, fontScale: 1 }),
  }
})
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
vi.mock('../../theme', () => ({
  useAppTheme: () => ({ accent: '#336699', colors: new Proxy({}, { get: (_t, k) => String(k) }) }),
  readableOnLoose: () => '#ffffff',
}))
vi.mock('../../hooks/useReduceMotion', () => ({ useReduceMotion: () => motion.reduce }))

const { default: MonthView } = await import('./MonthView')
const { calendarTraceLines, resetCalendarTraceForTests } = await import('../../lib/calendar-trace')

const EVENTS = [
  { id: 'e1', title: 'Dentist for Ann', start_time: '2027-01-05T09:00:00', end_time: '2027-01-05T10:00:00' },
  { id: 'e2', title: 'Ski trip', start_time: '2027-01-08T00:00:00', end_time: '2027-01-10T23:59:59', all_day: true },
]

/** The screen's part: it holds the month and hands MonthView a new one when asked. */
function Harness({ onChange }: { onChange?: (d: Date) => void }) {
  const [month, setMonth] = useState(new Date(2026, 11, 1))
  return createElement(MonthView, {
    events: EVENTS,
    selectedDate: new Date(2026, 11, 22),
    onSelectDate: () => {},
    onQuickCreate: () => {},
    currentMonth: month,
    onMonthChange: (d: Date) => {
      onChange?.(d)
      setMonth(d)
    },
  })
}

const grid = (host: HTMLElement) => host.querySelector<HTMLElement>('[data-translate-x]')!
const title = (host: HTMLElement) => host.querySelector('[role="header"]')!.textContent
const tap = (host: HTMLElement, label: string) => host.querySelector<HTMLElement>(`[aria-label="${label}"]`)!.click()

beforeEach(() => {
  motion.reduce = false
  resetCalendarTraceForTests()
})

afterEach(() => {
  resetCalendarTraceForTests()
  document.body.innerHTML = ''
})

describe('MonthView month change', () => {
  it('draws January on screen after the slide from December ends (not one width off screen)', async () => {
    const m = mount(createElement(Harness))
    expect(title(m.host)).toBe('December 2026')
    expect(grid(m.host).dataset.translateX).toBe('0')

    m.act(() => tap(m.host, 'Next month'))
    // The slide runs natively; December is still the month until it ends.
    expect(title(m.host)).toBe('December 2026')
    await m.act(async () => finishNativeAnimations())

    expect(title(m.host)).toBe('January 2027')
    // Before the fix: '-1024', the width the grid slid out by, so January was drawn off screen.
    expect(grid(m.host).dataset.translateX).toBe('0')
    // And it stays there when the grid renders again (events arriving, a re-render of the screen).
    m.rerender(createElement(Harness))
    expect(grid(m.host).dataset.translateX).toBe('0')
    m.unmount()
  })

  it('goes back a month the same way, and asks for the month once per tap', async () => {
    const onChange = vi.fn()
    const m = mount(createElement(Harness, { onChange }))
    m.act(() => tap(m.host, 'Previous month'))
    await m.act(async () => finishNativeAnimations())
    expect(title(m.host)).toBe('November 2026')
    expect(grid(m.host).dataset.translateX).toBe('0')
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange.mock.calls[0][0]).toEqual(new Date(2026, 10, 1))

    m.act(() => tap(m.host, 'Next month'))
    await m.act(async () => finishNativeAnimations())
    expect(title(m.host)).toBe('December 2026')
    expect(grid(m.host).dataset.translateX).toBe('0')
    m.unmount()
  })

  it('with Reduce Motion changes the month at once, with no slide', () => {
    motion.reduce = true
    const m = mount(createElement(Harness))
    m.act(() => tap(m.host, 'Next month'))
    expect(title(m.host)).toBe('January 2027')
    expect(grid(m.host).dataset.translateX).toBe('0')
    m.unmount()
  })

  it('records the tap, the end of the slide and the commit in the calendar trace, with counts but no titles', async () => {
    const m = mount(createElement(Harness))
    m.act(() => tap(m.host, 'Next month'))
    await m.act(async () => finishNativeAnimations())
    const text = calendarTraceLines().join('\n')
    expect(text).toMatch(/ month\.tap from=2026-12 delta=1 slide=true/)
    expect(text).toMatch(/ month\.slide-end finished=true sinceTapMs=\d+/)
    expect(text).toMatch(/ month\.commit month=2027-01 events=2 layoutMs=\d+ sinceTapMs=\d+/)
    expect(text).not.toMatch(/Dentist|Ann|Ski/)
    m.unmount()
  })
})
