// @vitest-environment jsdom
/**
 * The member filter bar keeps the Calendar's wording by default; the Meals tab
 * (#309) passes its own.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { mount } from '../testing/mount'

vi.mock('react-native', async () => (await import('../testing/rn-dom-mock')).reactNativeMock)
vi.mock('../../theme', () => ({
  useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }), accent: 'accent' }),
  MIN_TAP_TARGET: 44,
}))

const { default: MemberFilterBar } = await import('./MemberFilterBar')

const MEMBERS = [
  { id: 'ann', name: 'Ann', color: 'memberRed' },
  { id: 'bo', name: 'Bo', color: 'memberGreen' },
]
const bar = (over: Record<string, unknown> = {}) =>
  mount(createElement(MemberFilterBar, { members: MEMBERS, selected: ['bo'], onToggle: () => {}, onClear: () => {}, ...over }))
const hints = (host: HTMLElement) =>
  Array.from(host.querySelectorAll('[role="button"]')).map((b) => [b.getAttribute('aria-label'), b.getAttribute('data-hint')])

afterEach(() => {
  document.body.innerHTML = ''
})

describe('MemberFilterBar', () => {
  it("keeps the Calendar's wording by default", () => {
    const { host } = bar()
    expect(host.querySelector('[aria-label="Filter events by member"]')).toBeTruthy()
    expect(hints(host)).toEqual([
      ['All members', 'Tap to show events for every member'],
      ['Ann', 'Tap to show only events with this member'],
      ['Bo', 'Tap to stop filtering by this member'],
    ])
  })

  it('takes other wording', () => {
    const { host } = bar({ label: 'Show meals for', allHint: 'All hint', memberHint: (on: boolean) => (on ? 'on' : 'off') })
    expect(host.querySelector('[aria-label="Show meals for"]')).toBeTruthy()
    expect(hints(host).map((h) => h[1])).toEqual(['All hint', 'off', 'on'])
  })
})
