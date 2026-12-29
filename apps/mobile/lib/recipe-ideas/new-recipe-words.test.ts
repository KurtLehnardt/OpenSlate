import { describe, expect, it, vi } from 'vitest'

vi.mock('expo-secure-store', () => ({}))
const { sourceChoices, sourceHint, sourceLabel, usesLines, writerWords } = await import('./new-recipe-words')

describe('the words for who writes', () => {
  it("name Apple's model, with no preview, no bill and nothing to stop", () => {
    const apple = writerWords('apple')
    expect(apple.writtenBy).toBe('Written by Apple Intelligence.')
    expect([apple.preview, apple.stopped, apple.cancelled(true)]).toEqual([null, null, null])
    expect(apple.leftApp(true)).not.toMatch(/billed|sent/)
    expect(sourceHint('apple')).not.toContain('bills you')
  })

  it('name the provider and who bills', () => {
    const claude = writerWords('anthropic')
    expect(claude.writtenBy).toBe('Written by Claude.')
    expect(claude.writing).toContain('Asking Claude')
    expect(sourceLabel('anthropic')).toBe('Write new recipes with Claude')
    expect(sourceHint('anthropic')).toContain('Anthropic bills you')
  })

  // What is sent and stored stands in PRIVACY.md and on the consent sheet, not in the panel or the settings.
  it('say nothing about what is sent', () => {
    const claude = writerWords('anthropic')
    const apple = writerWords('apple')
    const panel = [claude.writtenBy, claude.writing, claude.leftApp(false), apple.writtenBy, apple.writing]
    const settings = [sourceHint('apple'), sourceHint('anthropic'), ...sourceChoices(['apple', 'anthropic']).map((c) => c.hint ?? '')]
    for (const text of [...panel, ...settings]) expect(text).not.toMatch(/\bsent\b|stored|leaves? (?:the|this) device/i)
  })

  it('speak of a bill only when the request had left the device', () => {
    const claude = writerWords('anthropic')
    expect(claude.leftApp(true)).toContain('may still be billed')
    expect(claude.leftApp(false)).toBe('OpenSlate was not open, so the recipe was not finished.')
    expect(claude.cancelled(true)).toContain('may still be billed')
    expect(claude.cancelled(false)).toBeNull()
  })

  it('offer four choices when both can write', () => {
    expect(sourceChoices(['apple', 'anthropic']).map((c) => [c.source, c.label])).toEqual([
      ['auto', 'Automatic'],
      ['apple', 'Apple Intelligence'],
      ['provider', 'Claude'],
      ['off', 'Off'],
    ])
  })
})

it('names what is used, what is not there, and the food settings', () => {
  expect(usesLines({ use: ['eggs'], leftOut: [] }, ['milk'], { leaveOut: ['peanut'], diets: ['vegetarian'] })).toEqual(['Uses: eggs', 'Without: milk', 'Leaves out: peanut', 'Has to be: vegetarian'])
})

it('says which chosen foods are not used', () => {
  expect(usesLines({ use: ['spinach'], leftOut: ['eggs', 'milk'] }, [], { leaveOut: [], diets: [] })).toEqual(['Uses: spinach', 'Not used, because of your food settings: eggs, milk'])
  expect(usesLines({ use: [], leftOut: ['eggs'] }, [], { leaveOut: [], diets: [] })).toEqual(['Not used, because of your food settings: eggs'])
})
