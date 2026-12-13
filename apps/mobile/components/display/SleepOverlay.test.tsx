// @vitest-environment jsdom
/**
 * Sleep mode overlay wiring (#174): a tap wakes it, VoiceOver finds one button that says what it is and when it
 * wakes, the dim clock is optional and hidden from VoiceOver, and nothing is mounted while it is not shown.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { SLEEP_DEFAULTS, type SleepSettings } from '../../lib/screensaver/sleep-window'
import { byTestId, mount } from '../testing/mount'

vi.mock('react-native', async () => (await import('../testing/rn-dom-mock')).reactNativeMock)
vi.mock('expo-status-bar', () => ({ setStatusBarHidden: () => {} }))
vi.mock('../../theme', () => ({
  MIN_TAP_TARGET: 44,
  useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }) }),
}))
vi.mock('../../hooks/useReduceMotion', () => ({ useReduceMotion: () => false }))

const { SleepOverlay } = await import('./SleepOverlay')

const settings: SleepSettings = { ...SLEEP_DEFAULTS, days: [...SLEEP_DEFAULTS.days], enabled: true, wakeTime: '06:30' }

function overlay(over: { visible?: boolean; settings?: SleepSettings; onWake?: () => void } = {}) {
  const onWake = over.onWake ?? vi.fn()
  const m = mount(
    createElement(SleepOverlay, {
      visible: over.visible ?? true,
      tz: 'UTC',
      timeFormat: '24h',
      settings: over.settings ?? settings,
      onWake,
      onDismissed: () => {},
    })
  )
  return { m, onWake }
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('SleepOverlay', () => {
  it('is one button naming the dark screen and the wake time, with a hint to wake it', () => {
    const { m } = overlay()
    const b = byTestId(m.host, 'sleep-overlay')!
    expect(b.getAttribute('role')).toBe('button')
    expect(b.getAttribute('aria-label')).toBe('Sleep mode. The screen is dark until 06:30.')
    expect(b.getAttribute('data-hint')).toBe('Double tap to wake the screen for one minute.')
    m.unmount()
  })

  it('a tap, and a touch ending, wake it', () => {
    const { m, onWake } = overlay()
    m.act(() => byTestId(m.host, 'sleep-overlay')!.click())
    expect(onWake).toHaveBeenCalledOnce()
    m.act(() => byTestId(m.host, 'sleep-overlay')!.dispatchEvent(new Event('touchend', { bubbles: true })))
    expect(onWake).toHaveBeenCalledTimes(2)
    m.unmount()
  })

  it('mounts nothing while it is not shown (no clock timer, no status bar change)', () => {
    const { m } = overlay({ visible: false })
    expect(byTestId(m.host, 'sleep-overlay')).toBeNull()
    expect(m.host.textContent).toBe('')
    m.unmount()
  })

  it('shows the clock in the chosen time format', () => {
    const { m } = overlay()
    const clock = m.host.querySelector('span')!
    expect(clock.textContent).toMatch(/^\d{2}:\d{2}$/)
    m.unmount()
  })

  it('has no clock at all when the dim clock is off', () => {
    const { m } = overlay({ settings: { ...settings, showClock: false } })
    expect(m.host.querySelector('span')).toBeNull()
    expect(byTestId(m.host, 'sleep-overlay')).not.toBeNull()
    m.unmount()
  })
})
