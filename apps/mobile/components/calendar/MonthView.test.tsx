// @vitest-environment jsdom
/**
 * The month grid after a month change (the wall iPad, December to January): the
 * new month must be drawn on screen, not one width (or part of one) to the side,
 * also when a second tap or swipe stops the slide part-way.
 *
 * React Native's native-driven Animated.timing is modelled in
 * components/testing/native-driver-animated.tsx: a stop calls the start()
 * callback at once with { finished: false }, and every value the native side
 * sends back (an end, or where a stopped slide stood) reaches JS as a later
 * task that runs the callback if it has not run, copies the value into the JS
 * value and re-renders the Animated.View. The old code reset one value with
 * setValue(0) in the callback; those copies undid it, and the grid rendered
 * off screen: blank until a view switch remounted it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement, useState } from 'react'
import { mount } from '../testing/mount'
import {
  endNativeAnimation,
  mountedAnimatedViews,
  pendingNativeTasks,
  resetNativeDriverForTests,
  runNativeTask,
  runningNativeAnimations,
} from '../testing/native-driver-animated'

const motion = vi.hoisted(() => ({ reduce: false }))
const pan = vi.hoisted(() => ({ release: null as null | ((e: unknown, gs: { dx: number; dy: number }) => void) }))

vi.mock('react-native', async () => {
  const base = (await import('../testing/rn-dom-mock')).reactNativeMock
  const { nativeDrivenAnimated } = await import('../testing/native-driver-animated')
  return {
    ...base,
    Animated: nativeDrivenAnimated,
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
vi.mock('../../hooks/useReduceMotion', () => ({ useReduceMotion: () => motion.reduce }))

const { default: MonthView } = await import('./MonthView')
const { calendarTraceLines, resetCalendarTraceForTests } = await import('../../lib/calendar-trace')

const EVENTS = [
  { id: 'e1', title: 'Dentist', start_time: '2027-01-05T09:00:00', end_time: '2027-01-05T10:00:00' },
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

type Mounted = ReturnType<typeof mount>
const grid = (host: HTMLElement) => host.querySelector<HTMLElement>('[data-translate-x]')!
const title = (host: HTMLElement) => host.querySelector('[role="header"]')!.textContent
const tap = (m: Mounted, label: string) => m.act(() => m.host.querySelector<HTMLElement>(`[aria-label="${label}"]`)!.click())
const swipe = (m: Mounted, dx: number) => m.act(() => pan.release!({}, { dx, dy: 0 }))

/** Delivers one native task to JS, then lets microtasks and React's render run, as one task on the device. */
async function deliverOne(m: Mounted) {
  await m.act(async () => {
    runNativeTask()
  })
}

/** Lets the native side finish everything: each running slide ends, and every task is delivered one at a time. */
async function settle(m: Mounted) {
  for (let i = 0; i < 50; i++) {
    if (pendingNativeTasks() > 0) await deliverOne(m)
    else if (runningNativeAnimations() > 0) endNativeAnimation()
    else return
  }
  throw new Error('native side did not settle')
}

beforeEach(() => {
  motion.reduce = false
  resetNativeDriverForTests()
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
    const before = grid(m.host).dataset.slideView

    tap(m, 'Next month')
    // The slide runs natively; December is still the month until it ends.
    expect(title(m.host)).toBe('December 2026')
    endNativeAnimation()
    await deliverOne(m)

    expect(title(m.host)).toBe('January 2027')
    // On main this was '-1024', the width the grid slid out by: January drawn off screen.
    expect(grid(m.host).dataset.translateX).toBe('0')
    // A new grid view, which no animation has touched.
    expect(grid(m.host).dataset.slideView).not.toBe(before)
    expect(mountedAnimatedViews()).toBe(1)
    // And it stays there when the grid renders again (events arriving, a re-render of the screen).
    m.rerender(createElement(Harness))
    expect(grid(m.host).dataset.translateX).toBe('0')
    m.unmount()
  })

  it('goes back a month the same way', async () => {
    const onChange = vi.fn()
    const m = mount(createElement(Harness, { onChange }))
    tap(m, 'Previous month')
    await settle(m)
    expect(grid(m.host).dataset.translateX).toBe('0')
    expect(title(m.host)).toBe('November 2026')
    expect(onChange.mock.calls).toEqual([[new Date(2026, 10, 1)]])
    m.unmount()
  })

  it('a second tap during the slide moves two months, and the grid ends on screen', async () => {
    const onChange = vi.fn()
    const m = mount(createElement(Harness, { onChange }))
    tap(m, 'Next month')
    tap(m, 'Next month') // stops the first slide part-way
    await settle(m)
    // Before (8c67149 too): January, with the grid at -768, where the second slide stood when the reset stopped it.
    expect(grid(m.host).dataset.translateX).toBe('0')
    expect(title(m.host)).toBe('February 2027')
    expect(onChange.mock.calls).toEqual([[new Date(2027, 1, 1)]])
    m.unmount()
  })

  it('a second swipe during the slide does the same', async () => {
    const m = mount(createElement(Harness))
    swipe(m, -300)
    swipe(m, -300)
    await settle(m)
    expect(grid(m.host).dataset.translateX).toBe('0')
    expect(title(m.host)).toBe('February 2027')
    m.unmount()
  })

  it('with a busy JS thread: the first slide ended natively, but the second tap reaches JS before that end does', async () => {
    const m = mount(createElement(Harness))
    tap(m, 'Next month')
    endNativeAnimation() // its end waits in the queue behind the tap
    tap(m, 'Next month')
    await settle(m)
    // Before (8c67149 too): January, with the grid at -1024, the late copy of the first slide's end.
    expect(grid(m.host).dataset.translateX).toBe('0')
    expect(title(m.host)).toBe('February 2027')
    m.unmount()
  })

  it('a tap that reaches JS after a slide finished but before its month is drawn changes the month at once', async () => {
    const m = mount(createElement(Harness))
    tap(m, 'Next month')
    endNativeAnimation()
    // The end and the tap in one task, before React renders January.
    await m.act(async () => {
      runNativeTask()
      m.host.querySelector<HTMLElement>('[aria-label="Next month"]')!.click()
    })
    await settle(m)
    expect(grid(m.host).dataset.translateX).toBe('0')
    expect(title(m.host)).toBe('February 2027')
    expect(runningNativeAnimations()).toBe(0)
    m.unmount()
  })

  it('next then previous during the slide stays on December, on screen', async () => {
    const m = mount(createElement(Harness))
    tap(m, 'Next month')
    tap(m, 'Previous month')
    await settle(m)
    expect(grid(m.host).dataset.translateX).toBe('0')
    expect(title(m.host)).toBe('December 2026')
    m.unmount()
  })

  it('leaving the month view during a slide changes no month afterwards', async () => {
    const onChange = vi.fn()
    const m = mount(createElement(Harness, { onChange }))
    tap(m, 'Next month')
    m.unmount()
    // The detach stops the slide in a microtask; then the native side reports where it stood.
    await m.act(async () => {})
    while (pendingNativeTasks() > 0) runNativeTask()
    await m.act(async () => {})
    expect(onChange).not.toHaveBeenCalled()
    expect(runningNativeAnimations()).toBe(0)
  })

  it('with Reduce Motion changes the month at once, and two taps move two months', () => {
    motion.reduce = true
    const m = mount(createElement(Harness))
    tap(m, 'Next month')
    expect(title(m.host)).toBe('January 2027')
    expect(grid(m.host).dataset.translateX).toBe('0')
    m.act(() => {
      const next = m.host.querySelector<HTMLElement>('[aria-label="Next month"]')!
      next.click()
      next.click()
    })
    expect(title(m.host)).toBe('March 2027')
    expect(runningNativeAnimations()).toBe(0)
    m.unmount()
  })

  it('records the tap, the end of the slide and the commit in the calendar trace, with counts but no titles', async () => {
    const m = mount(createElement(Harness))
    tap(m, 'Next month')
    await settle(m)
    const text = calendarTraceLines().join('\n')
    expect(text).toMatch(/ month\.tap from=2026-12 delta=1 slide=true/)
    expect(text).toMatch(/ month\.slide-end finished=true sinceTapMs=\d+/)
    expect(text).toMatch(/ month\.commit month=2027-01 events=2 layoutMs=\d+ sinceTapMs=\d+/)
    expect(text).not.toMatch(/Dentist|Ski/)
    m.unmount()
  })
})
