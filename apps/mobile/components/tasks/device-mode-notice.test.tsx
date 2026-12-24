// @vitest-environment jsdom
/**
 * The one-time notice for an install from before the shared display setting
 * (issue #366): it says what this device is now, is announced to VoiceOver
 * when it appears (so whoever is at the screen hears the completion rule
 * changed), and offers Change and OK.
 */
import { act, createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '../testing/mount'

const state = vi.hoisted(() => ({ announced: [] as string[] }))
vi.mock('react-native', async () => {
  const { reactNativeMock } = await import('../testing/rn-dom-mock')
  return {
    ...reactNativeMock,
    AccessibilityInfo: { ...reactNativeMock.AccessibilityInfo, announceForAccessibility: (m: string) => void state.announced.push(m) },
  }
})
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
vi.mock('../../theme', () => ({ useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }), accent: 'accent' }), MIN_TAP_TARGET: 44 }))

const { DeviceModeNotice } = await import('./DeviceModeNotice')

beforeEach(() => {
  state.announced = []
})
afterEach(() => {
  document.body.innerHTML = ''
})

describe('DeviceModeNotice', () => {
  it('an iPad made a shared display: says so, is announced once, and Change and OK call back', async () => {
    const onChange = vi.fn()
    const onAcknowledge = vi.fn()
    const m = mount(createElement(DeviceModeNotice, { mode: 'shared', isPad: true, onChange, onAcknowledge }))
    expect(m.host.textContent).toContain('This iPad is now set up as a shared family display.')
    expect(state.announced).toEqual([expect.stringMatching(/^This iPad is now set up as a shared family display\./)])
    const button = (label: string) => m.host.querySelector<HTMLElement>(`[aria-label="${label}"]`)!
    await act(async () => button('Change shared display setting').click())
    await act(async () => button('OK, keep this setting').click())
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onAcknowledge).toHaveBeenCalledTimes(1)
    m.unmount()
  })

  it('an iPhone left personal: says so and offers to make it a shared display', () => {
    const m = mount(createElement(DeviceModeNotice, { mode: 'personal', isPad: false, onChange: vi.fn(), onAcknowledge: vi.fn() }))
    expect(state.announced[0]).toMatch(/^This iPhone is set up as a personal device\./)
    m.unmount()
  })
})
