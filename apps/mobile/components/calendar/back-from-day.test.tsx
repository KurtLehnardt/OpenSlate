// @vitest-environment jsdom
/** The back button of a day opened from the month (issue #480) or the week (issue #546). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { mount } from '../testing/mount'

const focused = vi.hoisted(() => [] as unknown[])

vi.mock('react-native', async () => {
  const base = (await import('../testing/rn-dom-mock')).reactNativeMock
  return {
    ...base,
    findNodeHandle: (el: unknown) => el,
    AccessibilityInfo: { setAccessibilityFocus: (node: unknown) => void focused.push(node) },
  }
})
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
vi.mock('../../theme', () => ({ useAppTheme: () => ({ accent: '#336699' }) }))

const { BackFromDayButton } = await import('./BackFromDayButton')

beforeEach(() => {
  focused.length = 0
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
  document.body.innerHTML = ''
})

const button = (host: HTMLElement) => host.querySelector<HTMLElement>('[role="button"]')!

describe('BackFromDayButton', () => {
  it('names the month, is at least 44 pt, and goes back', () => {
    const onPress = vi.fn()
    const m = mount(createElement(BackFromDayButton, { to: 'month', date: new Date(2027, 0, 1), onPress }))
    expect(button(m.host).getAttribute('aria-label')).toBe('Back to January')
    expect(button(m.host).textContent).toBe('January')
    const style = JSON.parse(button(m.host).dataset.style!)
    expect(style.minHeight).toBeGreaterThanOrEqual(44)
    expect(style.minWidth).toBeGreaterThanOrEqual(44)
    m.act(() => button(m.host).click())
    expect(onPress).toHaveBeenCalledTimes(1)
    m.unmount()
  })

  it('says "Week" and goes back to the week', () => {
    const m = mount(createElement(BackFromDayButton, { to: 'week', date: new Date(2027, 0, 1), onPress: () => {} }))
    expect(button(m.host).getAttribute('aria-label')).toBe('Back to week')
    expect(button(m.host).textContent).toBe('Week')
    m.unmount()
  })

  it('takes VoiceOver focus once it is up, and not again when the month named changes', () => {
    const onPress = () => {}
    const m = mount(createElement(BackFromDayButton, { to: 'month', date: new Date(2026, 11, 31), onPress }))
    m.act(() => void vi.advanceTimersByTime(200))
    expect(focused).toEqual([button(m.host)])
    m.rerender(createElement(BackFromDayButton, { to: 'month', date: new Date(2027, 0, 1), onPress }))
    m.act(() => void vi.advanceTimersByTime(200))
    expect(focused).toHaveLength(1)
    m.unmount()
  })

  it('moves no focus when it is gone before the focus was due', () => {
    const m = mount(createElement(BackFromDayButton, { to: 'month', date: new Date(2026, 11, 1), onPress: () => {} }))
    m.unmount()
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(200)
    expect(focused).toEqual([])
  })
})
