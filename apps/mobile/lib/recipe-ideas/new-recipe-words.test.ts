import { describe, expect, it, vi } from 'vitest'

vi.mock('expo-secure-store', () => ({}))
const { sourceChoices, sourceHint, sourceLabel, usesLines, writerWords } = await import('./new-recipe-words')

describe('the words for who writes', () => {
  it("say that nothing is sent only for Apple's model", () => {
    const apple = writerWords('apple')
    expect(apple.writtenBy).toBe('Written by Apple Intelligence on this device. Nothing is sent.')
    expect([apple.preview, apple.stopped, apple.cancelled(true)]).toEqual([null, null, null])
    expect(apple.leftApp(true)).not.toMatch(/billed|sent/)
    expect(sourceHint('apple')).toContain('nothing is sent')
  })

  it('name the provider, what is sent and who bills', () => {
    const claude = writerWords('anthropic')
    expect(claude.writtenBy).toBe('Written by Claude. The ingredients, your food settings and your wish are sent to Anthropic, which bills your account.')
    expect(claude.writing).toContain('Asking Claude')
    expect(sourceLabel('anthropic')).toBe('Write new recipes with Claude')
    expect(sourceHint('anthropic')).toContain('are sent to Anthropic')
    expect(`${claude.writtenBy}${sourceHint('anthropic')}`).not.toMatch(/nothing is sent/i)
  })

  it('speak of a bill only when the request had left the device', () => {
    const claude = writerWords('anthropic')
    expect(claude.leftApp(true)).toContain('may still be billed')
    expect(claude.leftApp(false)).toBe('OpenSlate was not open, so nothing was sent.')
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
  expect(usesLines(['eggs'], ['milk'], { leaveOut: ['peanut'], diets: ['vegetarian'] })).toEqual(['Uses: eggs', 'Without: milk', 'Leaves out: peanut', 'Has to be: vegetarian'])
})
