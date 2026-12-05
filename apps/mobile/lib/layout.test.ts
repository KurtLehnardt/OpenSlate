import { describe, expect, it } from 'vitest'
import { breakpoint, getColumns, isSplit, maxContentWidth, sidePadding } from './layout'

describe('breakpoint', () => {
  it.each([
    [320, 'compact'],
    [375, 'compact'],
    [507, 'compact'],
    [599, 'compact'],
    [600, 'medium'],
    [694, 'medium'],
    [744, 'medium'],
    [768, 'medium'],
    [834, 'medium'],
    [899, 'medium'],
    [900, 'expanded'],
    [1024, 'expanded'],
    [1112, 'expanded'],
    [1194, 'expanded'],
    [1366, 'expanded'],
  ] as const)('%i -> %s', (w, expected) => {
    expect(breakpoint(w)).toBe(expected)
  })
})

describe('getColumns', () => {
  it.each([
    [0, 160, 4, 1],
    [100, 160, 4, 1],
    [159, 160, 4, 1],
    [160, 160, 4, 1],
    [320, 160, 4, 2],
    [479, 160, 4, 2],
    [480, 160, 4, 3],
    [1024, 160, 4, 4],
    [5000, 160, 4, 4],
    [1024, 160, 2, 2],
    [1024, 160, undefined, 4],
  ])('w=%i min=%i max=%s -> %i', (w, min, max, expected) => {
    expect(max === undefined ? getColumns(w, min) : getColumns(w, min, max)).toBe(expected)
  })
})

describe('getColumns gap and max guard', () => {
  it.each([
    // gap=16, minCol=160: n cols need 176n - 16
    [159, 160, 4, 16, 1],
    [335, 160, 4, 16, 1],
    [336, 160, 4, 16, 2],
    [511, 160, 4, 16, 2],
    [512, 160, 4, 16, 3],
    [5000, 160, 4, 16, 4],
    [1024, 160, 0, 0, 1],
    [1024, 160, -3, 0, 1],
    [1024, 160, 4, 0, 4],
  ])('w=%i min=%i max=%i gap=%i -> %i', (w, min, max, gap, expected) => {
    expect(getColumns(w, min, max, gap)).toBe(expected)
  })
})

describe('maxContentWidth', () => {
  it('maps each variant', () => {
    expect(maxContentWidth('form')).toBe(560)
    expect(maxContentWidth('reading')).toBe(720)
    expect(maxContentWidth('list')).toBe(840)
    expect(maxContentWidth('wide')).toBe(1200)
  })
})

describe('sidePadding', () => {
  it('maps each breakpoint', () => {
    expect(sidePadding('compact')).toBe(16)
    expect(sidePadding('medium')).toBe(24)
    expect(sidePadding('expanded')).toBe(32)
  })
})

describe('isSplit', () => {
  it.each([
    [320, 340, false],
    [819, 340, false],
    [820, 340, true],
    [834, 340, true],
    [1024, 340, true],
    [1366, 340, true],
    [839, 360, false],
    [840, 360, true],
    [899, 420, false],
    [900, 420, true],
  ])('w=%i master=%i -> %s', (w, master, expected) => {
    expect(isSplit(w, master)).toBe(expected)
  })

  it('defaults masterWidth to 340', () => {
    expect(isSplit(819)).toBe(false)
    expect(isSplit(820)).toBe(true)
    expect(isSplit(1024)).toBe(true)
    expect(isSplit(834)).toBe(true)
  })
})
