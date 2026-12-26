/** A list's colour (#249): which stored values are drawn, and what VoiceOver calls them. */
import { describe, expect, it } from 'vitest'
import { EVENT_COLOR_OPTIONS } from './event-colors'
import { listColorName, listColorOf } from './list-colors'

describe('listColorOf', () => {
  it('draws every palette colour', () => {
    for (const { value } of EVENT_COLOR_OPTIONS) expect(listColorOf({ color: value })).toBe(value)
  })

  it('draws a colour from outside the palette (a newer app, a restore)', () => {
    expect(listColorOf({ color: '#336699' })).toBe('#336699')
  })

  it('is the default look for no colour and for anything that is not #RRGGBB', () => {
    for (const color of [null, undefined, '', 'red', '#FFF', '#12345678', 'var(--x)']) {
      expect(listColorOf({ color }), String(color)).toBeNull()
    }
  })
})

describe('listColorName', () => {
  it('names a palette colour in any case, and calls any other one custom', () => {
    expect(listColorName(EVENT_COLOR_OPTIONS[0].value)).toBe('Indigo color')
    expect(listColorName(EVENT_COLOR_OPTIONS[9].value.toLowerCase())).toBe('Teal color')
    expect(listColorName('#336699')).toBe('Custom color')
  })
})
