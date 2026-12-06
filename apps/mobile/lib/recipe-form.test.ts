import { describe, expect, it } from 'vitest'
import { ingredientsFromText, ingredientsToText, parseTags, splitLines } from './recipe-form'

describe('recipe form helpers', () => {
  it('splitLines trims and drops blank lines (CRLF too)', () => {
    expect(splitLines('  a \r\n\r\n b\n   \nc')).toEqual(['a', 'b', 'c'])
    expect(splitLines('')).toEqual([])
  })

  it('parseTags splits on commas/newlines and dedupes case-insensitively', () => {
    expect(parseTags('Quick, vegan,, quick \nDinner')).toEqual(['Quick', 'vegan', 'Dinner'])
  })

  it('ingredients survive an edit round trip as display text', () => {
    const stored = ingredientsFromText('2 cups flour\n\n1 tsp salt')
    expect(stored).toEqual([
      { item: '2 cups flour', quantity: '', unit: '' },
      { item: '1 tsp salt', quantity: '', unit: '' },
    ])
    expect(ingredientsToText([{ item: 'flour', quantity: '2', unit: 'cups' }, { item: 'eggs', quantity: '', unit: '' }])).toBe(
      '2 cups flour\neggs'
    )
  })
})
