import { describe, it, expect, vi, beforeEach } from 'vitest'

/**
 * Exercises the real extraction pipeline in `@/lib/ai` -- `parseJsonResponse`
 * and `validateExtractedItems` -- by mocking only the Anthropic SDK at the
 * module boundary, the same way grocery-matching.test.ts mocks Kroger. The
 * validator itself is module-private by design; driving it through the three
 * exported `extractFrom*` entry points covers it without widening the API.
 */

const create = vi.fn()

vi.mock('@anthropic-ai/sdk', () => ({
  default: class MockAnthropic {
    messages = { create }
  },
}))

import { extractFromText, extractFromImage, extractFromPdf } from '@/lib/ai'

/** Queue the text block the SDK will return for the next call. */
function respondWith(text: string) {
  create.mockResolvedValueOnce({
    content: [{ type: 'text', text }],
  })
}

function respondWithJson(value: unknown) {
  respondWith(JSON.stringify(value))
}

beforeEach(() => {
  vi.stubEnv('ANTHROPIC_API_KEY', 'test-key')
  create.mockReset()
})

describe('extractFromText -- accepted payloads', () => {
  it('accepts a valid extraction result with events', async () => {
    respondWithJson({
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
    })

    const result = await extractFromText('Team meeting on the 15th')
    expect(result.items).toHaveLength(1)
    expect(result.items[0].type).toBe('event')
    expect(result.items[0].data).toMatchObject({ title: 'Team Meeting' })
  })

  it('accepts tasks', async () => {
    respondWithJson({
      items: [
        {
          type: 'task',
          confidence: 0.8,
          data: { title: 'Buy groceries', category: 'Errands' },
        },
      ],
    })
    await expect(extractFromText('buy groceries')).resolves.toMatchObject({
      items: [{ type: 'task' }],
    })
  })

  it('accepts list_item type', async () => {
    respondWithJson({
      items: [
        {
          type: 'list_item',
          confidence: 1.0,
          data: { title: 'Milk', list_name: 'Grocery' },
        },
      ],
    })
    await expect(extractFromText('milk')).resolves.toMatchObject({
      items: [{ type: 'list_item' }],
    })
  })

  it('accepts an empty items array', async () => {
    respondWithJson({ items: [] })
    const result = await extractFromText('nothing actionable here')
    expect(result.items).toHaveLength(0)
  })

  it('accepts confidence at both boundaries (0 and 1)', async () => {
    respondWithJson({
      items: [
        { type: 'event', confidence: 0, data: { title: 'Low' } },
        { type: 'task', confidence: 1, data: { title: 'High' } },
      ],
    })
    const result = await extractFromText('two items')
    expect(result.items).toHaveLength(2)
  })

  it('strips markdown code fences before parsing', async () => {
    respondWith(
      '```json\n{"items":[{"type":"task","confidence":0.5,"data":{"title":"Fenced"}}]}\n```'
    )
    const result = await extractFromText('fenced response')
    expect(result.items[0].data).toMatchObject({ title: 'Fenced' })
  })

  it('passes the subject through as extra system context', async () => {
    respondWithJson({ items: [] })
    await extractFromText('body text', 'Soccer practice')

    const systemPrompt = create.mock.calls[0][0].system as string
    expect(systemPrompt).toContain('Soccer practice')
  })
})

describe('extractFromText -- rejected payloads', () => {
  it('throws when the items array is missing', async () => {
    respondWithJson({})
    await expect(extractFromText('x')).rejects.toThrow(
      'missing required "items" array'
    )
  })

  it('throws when the response is a bare null', async () => {
    respondWith('null')
    await expect(extractFromText('x')).rejects.toThrow(
      'missing required "items" array'
    )
  })

  it('throws when items is not an array', async () => {
    respondWithJson({ items: 'nope' })
    await expect(extractFromText('x')).rejects.toThrow(
      'missing required "items" array'
    )
  })

  it('throws for an unrecognised item type', async () => {
    respondWithJson({
      items: [{ type: 'reminder', confidence: 0.9, data: { title: 'Test' } }],
    })
    await expect(extractFromText('x')).rejects.toThrow('Invalid item type')
  })

  it('throws when confidence is negative', async () => {
    respondWithJson({
      items: [{ type: 'event', confidence: -0.1, data: { title: 'Test' } }],
    })
    await expect(extractFromText('x')).rejects.toThrow('Invalid confidence value')
  })

  it('throws when confidence is greater than 1', async () => {
    respondWithJson({
      items: [{ type: 'event', confidence: 1.5, data: { title: 'Test' } }],
    })
    await expect(extractFromText('x')).rejects.toThrow('Invalid confidence value')
  })

  it('throws when confidence is not a number', async () => {
    respondWithJson({
      items: [{ type: 'event', confidence: 'high', data: { title: 'Test' } }],
    })
    await expect(extractFromText('x')).rejects.toThrow('Invalid confidence value')
  })

  it('throws when data is missing', async () => {
    respondWithJson({ items: [{ type: 'event', confidence: 0.9 }] })
    await expect(extractFromText('x')).rejects.toThrow('Item missing data object')
  })

  it('throws when data is a string instead of an object', async () => {
    respondWithJson({
      items: [{ type: 'event', confidence: 0.9, data: 'not an object' }],
    })
    await expect(extractFromText('x')).rejects.toThrow('Item missing data object')
  })

  it('fails on the first invalid item in a mixed batch', async () => {
    respondWithJson({
      items: [
        { type: 'event', confidence: 0.9, data: { title: 'Good' } },
        { type: 'invalid', confidence: 0.8, data: { title: 'Bad' } },
      ],
    })
    await expect(extractFromText('x')).rejects.toThrow('Invalid item type')
  })

  it('throws a parse error when the model returns non-JSON', async () => {
    respondWith('I could not find anything to extract.')
    await expect(extractFromText('x')).rejects.toThrow(
      /Failed to parse AI response as JSON/
    )
  })

  it('throws when the model returns a non-text content block', async () => {
    create.mockResolvedValueOnce({ content: [{ type: 'tool_use' }] })
    await expect(extractFromText('x')).rejects.toThrow(
      'Unexpected response type from AI'
    )
  })
})

describe('extraction entry points share the validator', () => {
  it('extractFromImage validates its response', async () => {
    respondWithJson({
      items: [{ type: 'event', confidence: 2, data: { title: 'Test' } }],
    })
    await expect(extractFromImage('base64data', 'image/png')).rejects.toThrow(
      'Invalid confidence value'
    )
  })

  it('extractFromPdf validates its response', async () => {
    respondWithJson({ items: [{ type: 'nope', confidence: 0.5, data: {} }] })
    await expect(extractFromPdf('base64data')).rejects.toThrow(
      'Invalid item type'
    )
  })

  it('extractFromImage forwards the supplied mime type to the model', async () => {
    respondWithJson({ items: [] })
    await extractFromImage('base64data', 'image/webp')

    const content = create.mock.calls[0][0].messages[0].content
    expect(content[0].source).toMatchObject({
      type: 'base64',
      media_type: 'image/webp',
      data: 'base64data',
    })
  })
})

describe('client configuration', () => {
  it('refuses to run without an API key', async () => {
    vi.resetModules()
    vi.stubEnv('ANTHROPIC_API_KEY', '')

    const { extractFromText: fresh } = await import('@/lib/ai')
    await expect(fresh('x')).rejects.toThrow('ANTHROPIC_API_KEY not configured')
  })
})
