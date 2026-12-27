// @vitest-environment jsdom
/**
 * The circle that stands for a member (#257): their emoji when they chose one, their initial otherwise.
 */
import { createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '../testing/mount'

const texts = vi.hoisted(() => [] as Record<string, unknown>[])

vi.mock('react-native', async () => (await import('../testing/rn-dom-mock')).reactNativeMock)
// The app's Text, recording what each use asks of it: the DOM stand-in drops the scaling props.
vi.mock('../ui/Text', async () => {
  const { createElement: el } = await import('react')
  const { reactNativeMock } = await import('../testing/rn-dom-mock')
  return {
    Text: (props: Record<string, unknown>) => {
      texts.push(props)
      return el(reactNativeMock.Text, props as never)
    },
  }
})
vi.mock('../../theme', () => ({
  useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }), accent: 'accent' }),
  readableOnLoose: (c: string) => `on-${c}`,
}))
vi.mock('../../theme/dim', () => ({ dimmedColors: (c: string) => ({ fill: `dim-${c}`, text: 'dim-text' }) }))

const { MemberAvatar, MemberMark } = await import('./MemberAvatar')
const { MemberAvatarStack } = await import('./MemberAvatarStack')

afterEach(() => {
  document.body.innerHTML = ''
  texts.length = 0
})

const styleOf = (el: Element) => JSON.parse(el.getAttribute('data-style') ?? '{}') as Record<string, unknown>
const circle = (avatar: string | null, size = 40) =>
  mount(createElement(MemberAvatar, { avatar, initial: 'B', size, fill: 'red', textColor: 'white', textStyle: { fontSize: 18 } }))

describe('MemberAvatar', () => {
  it('without a picture: the initial in the coloured circle, scaled like any text', () => {
    const m = circle(null)
    const box = m.host.firstElementChild
    expect(box!.textContent).toBe('B')
    expect(styleOf(box!)).toMatchObject({ width: 40, height: 40, borderRadius: 20, backgroundColor: 'red' })
    expect(styleOf(box!.firstElementChild!)).toEqual({ fontSize: 18, color: 'white' })
    expect(texts[0]).not.toHaveProperty('allowFontScaling', false)
    m.unmount()
  })

  it.each([18, 20, 22, 28, 40, 56, 88])('with a picture at %i points: the emoji on the colour, its line inside the circle at every text size', (size) => {
    const m = circle('emoji:🦊', size)
    const box = m.host.firstElementChild
    expect(box!.textContent).toBe('🦊')
    expect(styleOf(box!)).toMatchObject({ width: size, backgroundColor: 'red' })
    const emoji = styleOf(box!.firstElementChild!) as { fontSize: number; lineHeight: number }
    expect(emoji.fontSize).toBeLessThanOrEqual(size * 0.7)
    expect(emoji.lineHeight).toBeGreaterThan(emoji.fontSize)
    expect(emoji.lineHeight).toBeLessThanOrEqual(size)
    // It is a picture sized to its circle: neither Dynamic Type nor the app's text size grows it out of it.
    expect(texts[0]).toMatchObject({ allowFontScaling: false, maxTextScale: 1 })
    // VoiceOver hears the name from the row around it, never the emoji as well.
    expect(texts[0]).toMatchObject({ accessible: false, accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' })
    m.unmount()
  })

  it.each(['https://example.invalid/a.png', 'emoji:Robert', 'emoji:🦊🐼', 'later:thing', ''])('%j is never shown: the initial is', (stored) => {
    const m = circle(stored)
    expect(m.host.textContent).toBe('B')
    expect(m.host.innerHTML).not.toContain('example.invalid')
    m.unmount()
  })
})

describe('MemberMark: a colour dot, or the picture in its place', () => {
  const mark = (avatar_url: string | null) =>
    mount(createElement(MemberMark, { avatar: avatar_url, color: 'red', size: 24, dotStyle: { width: 12, height: 12, borderRadius: 6 } }))

  it('without a picture: the dot as before', () => {
    const m = mark(null)
    expect(m.host.textContent).toBe('')
    expect(styleOf(m.host.firstElementChild!)).toEqual({ width: 12, height: 12, borderRadius: 6, backgroundColor: 'red' })
    m.unmount()
  })

  it('with one: the emoji on a circle of the colour', () => {
    const m = mark('emoji:🐼')
    expect(m.host.textContent).toBe('🐼')
    expect(styleOf(m.host.firstElementChild!)).toMatchObject({ width: 24, height: 24, backgroundColor: 'red' })
    m.unmount()
  })
})

describe('MemberAvatarStack', () => {
  const members = [
    { id: 'bo', name: 'Bo', color: 'red', avatar_url: 'emoji:🦊' },
    { id: 'cy', name: 'Cy', color: 'blue' },
  ]

  it('shows each member as picture or initial, and is read by the names alone', () => {
    const m = mount(createElement(MemberAvatarStack, { members }))
    expect(m.host.textContent).toBe('🦊C')
    expect(m.host.firstElementChild!.getAttribute('aria-label')).toBe('Assigned to Bo and Cy')
    m.unmount()
  })

  it('a past event dims the circle behind the picture as behind an initial', () => {
    const m = mount(createElement(MemberAvatarStack, { members, dim: true }))
    const circles = Array.from(m.host.firstElementChild!.children)
    expect(circles.map((c) => styleOf(c).backgroundColor)).toEqual(['dim-red', 'dim-blue'])
    m.unmount()
  })
})
