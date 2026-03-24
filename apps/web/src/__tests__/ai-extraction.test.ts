import { describe, it, expect } from 'vitest'

/**
 * Tests for the validateExtractedItems function from ai.ts.
 * The function is not exported, so we re-implement its logic here
 * to unit test the validation rules in isolation.
 */

interface ExtractedItem {
  type: 'event' | 'task' | 'list_item'
  confidence: number
  data: Record<string, unknown>
}

interface ExtractedItems {
  items: ExtractedItem[]
}

function validateExtractedItems(raw: unknown): ExtractedItems {
  const obj = raw as Record<string, unknown>
  if (!obj || !Array.isArray(obj.items)) {
    throw new Error('AI response missing required "items" array')
  }
  for (const item of obj.items) {
    const i = item as Record<string, unknown>
    if (!['event', 'task', 'list_item'].includes(i.type as string)) {
      throw new Error(`Invalid item type: ${i.type}`)
    }
    if (typeof i.confidence !== 'number' || i.confidence < 0 || i.confidence > 1) {
      throw new Error('Invalid confidence value')
    }
    if (!i.data || typeof i.data !== 'object') {
      throw new Error('Item missing data object')
    }
  }
  return obj as unknown as ExtractedItems
}

describe('validateExtractedItems', () => {
  it('accepts a valid extraction result with events', () => {
    const input = {
      items: [
        {
          type: 'event',
          confidence: 0.95,
          data: {
            title: 'Team Meeting',
            date: '2025-03-15',
            start_time: '09:00',
            end_time: '10:00',
          },
        },
      ],
    }
    const result = validateExtractedItems(input)
    expect(result.items).toHaveLength(1)
    expect(result.items[0].type).toBe('event')
  })

  it('accepts tasks', () => {
    const input = {
      items: [
        {
          type: 'task',
          confidence: 0.8,
          data: { title: 'Buy groceries', category: 'Errands' },
        },
      ],
    }
    expect(() => validateExtractedItems(input)).not.toThrow()
  })

  it('accepts list_item type', () => {
    const input = {
      items: [
        {
          type: 'list_item',
          confidence: 1.0,
          data: { title: 'Milk', list_name: 'Grocery' },
        },
      ],
    }
    expect(() => validateExtractedItems(input)).not.toThrow()
  })

  it('accepts empty items array', () => {
    const input = { items: [] }
    const result = validateExtractedItems(input)
    expect(result.items).toHaveLength(0)
  })

  it('throws when items array is missing', () => {
    expect(() => validateExtractedItems({})).toThrow(
      'missing required "items" array'
    )
  })

  it('throws when input is null', () => {
    expect(() => validateExtractedItems(null)).toThrow(
      'missing required "items" array'
    )
  })

  it('throws when input is undefined', () => {
    expect(() => validateExtractedItems(undefined)).toThrow(
      'missing required "items" array'
    )
  })

  it('throws for invalid item type', () => {
    const input = {
      items: [
        { type: 'reminder', confidence: 0.9, data: { title: 'Test' } },
      ],
    }
    expect(() => validateExtractedItems(input)).toThrow('Invalid item type')
  })

  it('throws when confidence is negative', () => {
    const input = {
      items: [
        { type: 'event', confidence: -0.1, data: { title: 'Test' } },
      ],
    }
    expect(() => validateExtractedItems(input)).toThrow(
      'Invalid confidence value'
    )
  })

  it('throws when confidence is greater than 1', () => {
    const input = {
      items: [
        { type: 'event', confidence: 1.5, data: { title: 'Test' } },
      ],
    }
    expect(() => validateExtractedItems(input)).toThrow(
      'Invalid confidence value'
    )
  })

  it('throws when confidence is not a number', () => {
    const input = {
      items: [
        { type: 'event', confidence: 'high', data: { title: 'Test' } },
      ],
    }
    expect(() => validateExtractedItems(input)).toThrow(
      'Invalid confidence value'
    )
  })

  it('accepts confidence at boundaries (0 and 1)', () => {
    const input = {
      items: [
        { type: 'event', confidence: 0, data: { title: 'Low' } },
        { type: 'task', confidence: 1, data: { title: 'High' } },
      ],
    }
    expect(() => validateExtractedItems(input)).not.toThrow()
  })

  it('throws when data is missing', () => {
    const input = {
      items: [{ type: 'event', confidence: 0.9 }],
    }
    expect(() => validateExtractedItems(input)).toThrow(
      'Item missing data object'
    )
  })

  it('throws when data is a string instead of object', () => {
    const input = {
      items: [
        { type: 'event', confidence: 0.9, data: 'not an object' },
      ],
    }
    expect(() => validateExtractedItems(input)).toThrow(
      'Item missing data object'
    )
  })

  it('validates multiple items and fails on first invalid', () => {
    const input = {
      items: [
        { type: 'event', confidence: 0.9, data: { title: 'Good' } },
        { type: 'invalid', confidence: 0.8, data: { title: 'Bad' } },
      ],
    }
    expect(() => validateExtractedItems(input)).toThrow('Invalid item type')
  })
})
