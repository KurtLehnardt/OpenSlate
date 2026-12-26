// @vitest-environment jsdom
/** The countdown below the screensaver's date (#248): only with the setting on, the days never cut. */
import { createElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { byTestId, mount } from '../testing/mount'

const state = vi.hoisted(() => ({ always: true, next: [] as unknown[] }))
vi.mock('react-native', async () => (await import('../testing/rn-dom-mock')).reactNativeMock)
vi.mock('../../theme', () => ({ useAppTheme: () => ({ colors: { white: 'white' } }) }))
vi.mock('../../hooks/useCountdowns', () => ({ useCountdowns: () => state.next, useCountdownsAlways: () => ({ always: state.always }) }))
const { ScreensaverCountdown } = await import('./ScreensaverCountdown')

beforeEach(() => {
  state.always = true
  state.next = [{ id: 'a', title: 'Trip to the lake', days: 12, onNow: false }]
})
const element = (onText: (t: string | null) => void) => createElement(ScreensaverCountdown, { style: { fontSize: 32 }, align: 'center', onText })

it('shows the next one in the look of the date and reports it for VoiceOver', () => {
  const onText = vi.fn()
  const m = mount(element(onText))
  const row = byTestId(m.host, 'screensaver-countdown')!
  expect(row.textContent).toBe('Trip to the lake in 12 days')
  const [title, days] = Array.from(row.children).map((c) => JSON.parse(c.getAttribute('data-style')!))
  expect(title).toEqual({ fontSize: 32, flexShrink: 1, color: 'white' })
  expect(days).toEqual({ fontSize: 32, color: 'white' })
  expect(onText).toHaveBeenLastCalledWith('Trip to the lake in 12 days')
  // Out of the flow and as wide as the clock's box: a long title cannot widen it, which would shrink the clock.
  expect(JSON.parse(row.getAttribute('data-style')!)).toEqual({ position: 'absolute', left: 0, right: 0, top: 0, flexDirection: 'row', justifyContent: 'center' })
  // What is in the flow is an empty line of the same height.
  expect([row.previousElementSibling!.textContent, JSON.parse(row.previousElementSibling!.getAttribute('data-style')!)]).toEqual([' ', { fontSize: 32, color: 'white' }])
  expect(JSON.parse(row.parentElement!.getAttribute('data-style')!)).toEqual({ alignSelf: 'stretch' })
  m.unmount()
  expect(onText).toHaveBeenLastCalledWith(null)
})

it('draws nothing with the setting off, or with nothing to count', () => {
  const onText = vi.fn()
  state.always = false
  expect(mount(element(onText)).host.innerHTML).toBe('')
  expect(onText).not.toHaveBeenCalled()
  state.always = true
  state.next = []
  expect(mount(element(onText)).host.innerHTML).toBe('')
  expect(onText).toHaveBeenLastCalledWith(null)
})
