// @vitest-environment jsdom
/**
 * The picker of emoji avatars (#257): a fixed grid and "No picture".
 */
import { act, createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '../testing/mount'
import { AVATAR_CHOICES } from '../../lib/member-avatar'

vi.mock('react-native', async () => (await import('../testing/rn-dom-mock')).reactNativeMock)
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
vi.mock('../../hooks/usePresented', () => ({ usePresented: (v: boolean) => v }))
vi.mock('../../theme', () => ({
  useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }), accent: 'accent' }),
  MIN_TAP_TARGET: 44,
}))

const { AvatarPickerSheet } = await import('./AvatarPicker')

afterEach(() => {
  document.body.innerHTML = ''
})

function open(value: string | null, visible = true) {
  const picked: (string | null)[] = []
  const closed = vi.fn()
  const m = mount(createElement(AvatarPickerSheet, { visible, value, onPick: (e: string | null) => picked.push(e), onClose: closed }))
  const radios = Array.from(m.host.querySelectorAll<HTMLElement>('[role="radio"]'))
  const radio = (label: string) => radios.find((r) => r.getAttribute('aria-label') === label)!
  const marked = () => radios.filter((r) => r.getAttribute('aria-checked') === 'true').map((r) => r.getAttribute('aria-label'))
  return { m, picked, closed, radios, radio, marked }
}

const styleOf = (el: Element) => JSON.parse(el.getAttribute('data-style') ?? '{}') as Record<string, number>

describe('AvatarPickerSheet', () => {
  it('offers "No picture" and every choice by name, each at least 44 by 44 points', () => {
    const p = open(null)
    expect(p.radios.map((r) => r.getAttribute('aria-label'))).toEqual(['No picture', ...AVATAR_CHOICES.map((c) => c.name)])
    for (const r of p.radios) {
      const s = styleOf(r)
      expect(Math.max(s.width ?? 0, s.minWidth ?? 0), r.getAttribute('aria-label')!).toBeGreaterThanOrEqual(44)
      expect(Math.max(s.height ?? 0, s.minHeight ?? 0), r.getAttribute('aria-label')!).toBeGreaterThanOrEqual(44)
      // Cells of the wrapping grid have a size of their own: no flexGrow with flexShrink (Yoga gives width 0).
      expect(s.flexGrow && s.flexShrink).toBeFalsy()
    }
    p.m.unmount()
  })

  it.each([
    [null, ['No picture']],
    ['🦊', ['Fox']],
    // One chosen elsewhere that this grid does not have: nothing is marked, and it is not called "No picture".
    ['🚀', []],
  ])('marks the current choice: %s', (value, expected) => {
    const p = open(value)
    expect(p.marked()).toEqual(expected)
    p.m.unmount()
  })

  it('a tap gives the emoji and closes; "No picture" gives none; Cancel changes nothing', () => {
    const p = open('🦊')
    act(() => p.radio('Panda').click())
    act(() => p.radio('No picture').click())
    expect(p.picked).toEqual(['🐼', null])
    expect(p.closed).toHaveBeenCalledTimes(2)
    act(() => p.m.host.querySelector<HTMLElement>('[aria-label="Cancel"]')!.click())
    expect(p.picked).toHaveLength(2)
    expect(p.closed).toHaveBeenCalledTimes(3)
    p.m.unmount()
  })

  it('shows nothing until it is opened', () => {
    const p = open(null, false)
    expect(p.radios).toEqual([])
    p.m.unmount()
  })
})
