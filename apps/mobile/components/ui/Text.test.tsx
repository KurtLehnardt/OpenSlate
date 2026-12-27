// @vitest-environment jsdom
/**
 * The app's Text and TextInput (#255): what they do to a style at each text size, and what the hook beside them
 * gives a screen for its fixed boxes and rows.
 */
import { describe, expect, it, vi } from 'vitest'
import { createElement as h } from 'react'
import { mount } from '../testing/mount'
import type { TextSizeValue } from './Text'

vi.mock('react-native', async () => {
  const base = (await import('../testing/rn-dom-mock')).reactNativeMock
  const { createElement } = await import('react')
  // The mock's text field drops its style; this one keeps it, as the other elements do.
  const TextInput = (p: { style?: unknown }) => createElement('input', { 'data-style': JSON.stringify(base.StyleSheet.flatten(p.style as never) ?? {}) })
  return { ...base, TextInput }
})

const { Text, TextInput, TextSizeContext, useTextSize } = await import('./Text')

const NORMAL: TextSizeValue = { textScale: 1, osScale: 1, spacing: 'compact' }
const at = (textScale: number, extra: Partial<TextSizeValue> = {}): TextSizeValue => ({ ...NORMAL, textScale, ...extra })
const style = (el: Element) => JSON.parse(el.getAttribute('data-style') ?? '{}') as Record<string, unknown>

function render(value: TextSizeValue, element: ReturnType<typeof h>) {
  return mount(h(TextSizeContext.Provider, { value }, element)).host
}
const span = (value: TextSizeValue, props: object) => style(render(value, h(Text, props, 'words')).querySelector('span')!)

describe('Text', () => {
  const own = { fontSize: 20, lineHeight: 24, color: 'ink' }

  it('hands the style through untouched at the normal size', () => {
    expect(span(NORMAL, { style: own })).toEqual(own)
    expect(span(NORMAL, {})).toEqual({})
    // Also under Dynamic Type, which iOS applies by itself.
    expect(span(at(1, { osScale: 1.6 }), { style: own })).toEqual(own)
  })

  it('multiplies the font size and the line height', () => {
    expect(span(at(1.25), { style: own })).toEqual({ fontSize: 25, lineHeight: 30, color: 'ink' })
    expect(span(at(1.5), { style: own })).toEqual({ fontSize: 30, lineHeight: 36, color: 'ink' })
    // React Native's default size is 14.
    expect(span(at(1.5), {}).fontSize).toBe(21)
  })

  it('holds the two scales together to twice the size', () => {
    expect(span(at(1.5, { osScale: 1.6 }), { style: own }).fontSize).toBe(25)
    // A text that does not follow Dynamic Type, or follows only part of it, gets more of the app's setting.
    expect(span(at(1.5, { osScale: 1.6 }), { style: own, allowFontScaling: false }).fontSize).toBe(30)
    expect(span(at(1.5, { osScale: 1.6 }), { style: own, maxFontSizeMultiplier: 1.3 }).fontSize).toBe(30)
  })

  it('takes no more than maxTextScale where there is no room', () => {
    expect(span(at(1.5), { style: own, maxTextScale: 1.25 }).fontSize).toBe(25)
    expect(span(at(1.5), { style: own, maxTextScale: 1 })).toEqual(own)
  })

  it('scales a nested text once, by its parent’s factor', () => {
    const host = render(
      at(1.5),
      h(Text, { style: { fontSize: 20 }, maxTextScale: 1.25 }, h(Text, { style: { fontWeight: '700' } }, 'same'), h(Text, { style: { fontSize: 10 } }, 'small'))
    )
    const [outer, same, small] = Array.from(host.querySelectorAll('span'), style)
    expect(outer.fontSize).toBe(25)
    // No size of its own: it inherits the parent's, which is already scaled.
    expect(same.fontSize).toBeUndefined()
    expect(small.fontSize).toBe(12.5)
  })

  it('scales a text field too', () => {
    const field = (value: TextSizeValue) => style(render(value, h(TextInput, { style: { fontSize: 16 } })).querySelector('input')!)
    expect(field(NORMAL)).toEqual({ fontSize: 16 })
    expect(field(at(1.5))).toEqual({ fontSize: 24 })
  })
})

describe('useTextSize', () => {
  const sheet = { row: { minHeight: 50, paddingVertical: 8, paddingHorizontal: 16 }, other: { padding: 8 } }

  function tools(value: TextSizeValue) {
    let seen!: ReturnType<typeof useTextSize>
    const Probe = () => {
      seen = useTextSize()
      return null
    }
    render(value, h(Probe))
    return seen
  }

  it('changes nothing at the normal size with compact spacing', () => {
    const t = tools(NORMAL)
    expect([t.factor, t.boxScale, t.box(17)]).toEqual([1, 1, 17])
    expect(t.roomy(sheet, ['row'])).toBe(sheet)
  })

  it('grows fixed boxes with both scales, and gives rows air when roomy', () => {
    const t = tools(at(1.25, { osScale: 1.2, spacing: 'roomy' }))
    expect([t.factor, t.boxScale, t.box(20)]).toEqual([1.25, 1.5, 30])
    const roomy = t.roomy(sheet, ['row'])
    expect(roomy.row).toEqual({ minHeight: 60, paddingVertical: 12, paddingHorizontal: 16 })
    expect(roomy.other).toBe(sheet.other)
  })
})
