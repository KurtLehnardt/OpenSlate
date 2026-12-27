import { describe, expect, it } from 'vitest'
import {
  boxScale,
  DEFAULT_TEXT_DISPLAY,
  MAX_TOTAL_TEXT_SCALE,
  parseTextDisplay,
  roomySheet,
  scaledFont,
  TEXT_SCALE,
  textFactor,
} from './text-size'

describe('parseTextDisplay', () => {
  it('nothing stored means normal and compact', () => {
    expect(DEFAULT_TEXT_DISPLAY).toEqual({ textSize: 'normal', spacing: 'compact' })
    expect(parseTextDisplay(null)).toEqual(DEFAULT_TEXT_DISPLAY)
    expect(parseTextDisplay(undefined)).toEqual(DEFAULT_TEXT_DISPLAY)
  })

  it('reads what was stored', () => {
    expect(parseTextDisplay('{"textSize":"xlarge","spacing":"roomy"}')).toEqual({ textSize: 'xlarge', spacing: 'roomy' })
  })

  it('each field falls back on its own, and junk is the default', () => {
    expect(parseTextDisplay('{"textSize":"huge","spacing":"roomy"}')).toEqual({ textSize: 'normal', spacing: 'roomy' })
    expect(parseTextDisplay('{"textSize":"large","spacing":4}')).toEqual({ textSize: 'large', spacing: 'compact' })
    for (const junk of ['', 'nonsense', '3', 'null', '"large"', '[]']) expect(parseTextDisplay(junk)).toEqual(DEFAULT_TEXT_DISPLAY)
  })
})

describe('textFactor', () => {
  it('the three sizes, without Dynamic Type', () => {
    expect([textFactor(TEXT_SCALE.normal, 1), textFactor(TEXT_SCALE.large, 1), textFactor(TEXT_SCALE.xlarge, 1)]).toEqual([1, 1.25, 1.5])
  })

  it('multiplies Dynamic Type up to the upper limit', () => {
    // 1.25 of the app on 1.35 of iOS: 1.69 in all, under the limit.
    expect(textFactor(1.25, 1.35)).toBe(1.25)
    // 1.5 on 1.6 would be 2.4: only so much that the two together are 2.
    expect(textFactor(1.5, 1.6) * 1.6).toBeCloseTo(MAX_TOTAL_TEXT_SCALE)
  })

  it('never makes text smaller than the normal setting does', () => {
    // An accessibility size past the limit keeps the size iOS gives it.
    expect(textFactor(1.5, 3.1)).toBe(1)
    expect(textFactor(1, 3.1)).toBe(1)
  })

  it('normal is always 1, whatever Dynamic Type says', () => {
    for (const os of [0.82, 1, 1.35, 3.1]) expect(textFactor(1, os)).toBe(1)
  })

  it('small Dynamic Type still gets the whole step', () => {
    expect(textFactor(1.5, 0.82)).toBe(1.5)
  })

  it('counts an element cap on Dynamic Type', () => {
    // The text follows iOS only up to 1.3, so there is more room under the limit.
    expect(textFactor(1.5, 3.1, 1.3)).toBe(1.5)
    expect(textFactor(1.5, 1.8, 1.4) * 1.4).toBeCloseTo(MAX_TOTAL_TEXT_SCALE)
    // React Native's "no cap" values.
    expect(textFactor(1.5, 3.1, 0)).toBe(1)
    expect(textFactor(1.5, 3.1, null)).toBe(1)
  })
})

describe('boxScale (fixed cells and rows that hold text)', () => {
  it('is 1 at the normal setting, where the provider hands over no Dynamic Type', () => {
    expect(boxScale(1, 1)).toBe(1)
  })

  it('covers both scales once a larger size is chosen', () => {
    expect(boxScale(1.5, 1)).toBe(1.5)
    expect(boxScale(1.25, 1.35)).toBeCloseTo(1.6875)
  })

  it('still grows where Dynamic Type alone is past the limit, up to the limit', () => {
    expect(boxScale(1, 2)).toBe(2)
    expect(boxScale(1, 3.1)).toBe(MAX_TOTAL_TEXT_SCALE)
  })

  it('never shrinks a box', () => {
    expect(boxScale(1.25, 0.6)).toBe(1)
  })
})

describe('scaledFont', () => {
  it('nothing to add at 1', () => {
    expect(scaledFont({ fontSize: 16, lineHeight: 22 }, 1, false)).toBeNull()
  })

  it('scales the font and the line height', () => {
    expect(scaledFont({ fontSize: 16, lineHeight: 22 }, 1.5, false)).toEqual({ fontSize: 24, lineHeight: 33 })
    expect(scaledFont({ fontSize: 9 }, 1.25, false)).toEqual({ fontSize: 11.25 })
  })

  it('text without a size gets the default 14, scaled; a nested one inherits its parent', () => {
    expect(scaledFont({}, 1.5, false)).toEqual({ fontSize: 21 })
    expect(scaledFont({}, 1.5, true)).toBeNull()
    expect(scaledFont({ fontSize: 10 }, 1.5, true)).toEqual({ fontSize: 15 })
  })
})

describe('roomySheet', () => {
  const sheet = {
    row: { paddingVertical: 8, paddingHorizontal: 16, minHeight: 48, fontSize: 14 },
    card: { padding: 16, marginVertical: 6, gap: 4, rowGap: 2, paddingTop: 0 },
    other: { paddingVertical: 8 },
  }

  it('compact is the very same object, so today is unchanged', () => {
    expect(roomySheet(sheet, 'compact', ['row', 'card'])).toBe(sheet)
  })

  it('a row that does not wrap keeps the gap between its items, so their words are not squeezed', () => {
    const rows = {
      line: { flexDirection: 'row', gap: 14, paddingVertical: 10 },
      wrapped: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    }
    const roomy = roomySheet(rows, 'roomy', ['line', 'wrapped'])
    expect(roomy.line).toEqual({ flexDirection: 'row', gap: 14, paddingVertical: 15 })
    expect(roomy.wrapped.gap).toBe(12)
  })

  it('roomy gives the named rows and cards more air, and nothing else', () => {
    const roomy = roomySheet(sheet, 'roomy', ['row', 'card'])
    expect(roomy.row).toEqual({ paddingVertical: 12, paddingHorizontal: 16, minHeight: 58, fontSize: 14 })
    expect(roomy.card).toEqual({ padding: 24, marginVertical: 9, gap: 6, rowGap: 3, paddingTop: 0 })
    expect(roomy.other).toBe(sheet.other)
    expect(sheet.row.paddingVertical).toBe(8)
  })

  it('leaves negative margins and words like percentages alone', () => {
    const s = { a: { marginTop: -6, minHeight: '50%' } }
    expect(roomySheet(s, 'roomy', ['a']).a).toEqual({ marginTop: -6, minHeight: '50%' })
  })
})
