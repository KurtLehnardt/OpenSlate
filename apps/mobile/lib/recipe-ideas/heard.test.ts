import { describe, expect, it } from 'vitest'
import { hear, heardText, NOTHING, type Heard } from './heard'
import { splitSpoken } from './spoken'

const all = (...said: Array<[string, boolean?]>): string =>
  heardText(said.reduce<Heard>((heard, [text, ended]) => hear(heard, text, ended ?? false), NOTHING))

describe('the words heard so far', () => {
  it('each text replaces the one before while a part grows, also when a word is heard differently', () => {
    expect(all(['Egg'], ['Eggs no'], ['Eggs, no milk'])).toBe('Eggs, no milk')
    expect(all(['Legs'], ['Eggs and spinach'])).toBe('Eggs and spinach')
  })

  it('a part that ended is kept when the text starts again after a pause', () => {
    expect(all(['Eggs'], ['Eggs no milk', true], ['Spinach'], ['Spinach and rice'])).toBe('Eggs no milk, Spinach and rice')
    expect(all(['No milk.', true], ['Eggs'])).toBe('No milk. Eggs')
  })

  it('text that holds everything since the start is not doubled', () => {
    expect(all(['Eggs, no milk', true], ['Eggs no milk spinach'])).toBe('Eggs no milk spinach')
    expect(all(['Eggs', true], ['No milk', true], ['Eggs, no milk, rice', true])).toBe('Eggs, no milk, rice')
  })

  it('a new start is noticed without the sign for it', () => {
    expect(all(["We don't have any milk"], ['Eggs'], ['Eggs and rice'])).toBe("We don't have any milk, Eggs and rice")
  })

  it('an empty text changes nothing, and an empty end closes the part', () => {
    expect(all(['Eggs'], [''], ['Eggs and rice'])).toBe('Eggs and rice')
    expect(all(['Eggs'], ['', true], ['Rice'])).toBe('Eggs, Rice')
    expect(all(['', true])).toBe('')
  })

  it('a "no" before a pause still counts for what comes after it', () => {
    expect(splitSpoken(all(['Eggs. No', true], ['Milk'])).have.map((h) => h.name)).not.toContain('milk')
  })
})
