// @vitest-environment jsdom
/**
 * The setting and iOS Dynamic Type together (#255): the provider hands on the
 * device's font scale, so the two multiply and stop at twice the size.
 */
import { describe, expect, it, vi } from 'vitest'
import { createElement as h, useContext } from 'react'
import { mount } from '../testing/mount'
import type { TextSize } from '../../lib/text-size'

const device = vi.hoisted(() => ({ fontScale: 1, textSize: 'normal' as TextSize }))

vi.mock('react-native', async () => {
  const base = (await import('../testing/rn-dom-mock')).reactNativeMock
  return { ...base, useWindowDimensions: () => ({ width: 768, height: 1024, scale: 2, fontScale: device.fontScale }) }
})
vi.mock('../../hooks/useTextDisplay', () => ({ useTextDisplay: () => ({ textSize: device.textSize, spacing: 'compact' }) }))

const { TextSizeProvider } = await import('./TextSizeProvider')
const { Text, TextSizeContext, useTextSize } = await import('./Text')

function at(textSize: TextSize, fontScale: number) {
  Object.assign(device, { textSize, fontScale })
  let box = 0
  let osScale = 0
  const Probe = () => {
    box = useTextSize().box(100)
    osScale = useContext(TextSizeContext).osScale
    return h(Text, { style: { fontSize: 20 } }, 'words')
  }
  const { host } = mount(h(TextSizeProvider, null, h(Probe)))
  const style = JSON.parse(host.querySelector('span')!.getAttribute('data-style') ?? '{}') as { fontSize: number }
  return { fontSize: style.fontSize, box, osScale }
}

describe('the text size setting with Dynamic Type', () => {
  it('leaves Dynamic Type to iOS at the normal size', () => {
    // Nothing here depends on the device's scale, so nothing redraws with it.
    expect(at('normal', 1.35)).toEqual({ fontSize: 20, box: 100, osScale: 1 })
    expect(at('normal', 2)).toEqual({ fontSize: 20, box: 100, osScale: 1 })
    expect(at('normal', 3.1)).toEqual({ fontSize: 20, box: 100, osScale: 1 })
  })

  it('multiplies with it at Extra large, up to twice the size in all', () => {
    // iOS draws the returned size times 1.35: 40 points, twice the text's own 20.
    expect(at('xlarge', 1.35).fontSize * 1.35).toBeCloseTo(40)
    expect(at('xlarge', 1.35).box).toBe(200)
    // Dynamic Type alone is at or past the limit: the text gets no larger, the boxes still make room for it.
    expect(at('xlarge', 2)).toEqual({ fontSize: 20, box: 200, osScale: 2 })
    expect(at('xlarge', 3.1)).toEqual({ fontSize: 20, box: 200, osScale: 3.1 })
  })
})
