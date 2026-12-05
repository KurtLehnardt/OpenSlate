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
    [320, false],
    [834, false],
    [839, false],
    [840, true],
    [1024, true],
    [1366, true],
  ])('%i -> %s', (w, expected) => {
    expect(isSplit(w)).toBe(expected)
  })
})
