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

  it('a "no" is never lost when the text starts again without the sign for it', () => {
    expect(all(['No milk'], ['Eggs'], ['Eggs and rice'])).toBe('No milk, Eggs and rice')
    expect(all(['No milk'], ['Eggs and spinach'])).toBe('No milk, Eggs and spinach')
    expect(all(['No milk, no cheese'], ['No butter'])).toBe('No milk, no cheese, No butter')
    expect(all(['Eggs, no milk'], ['Eggs and rice'])).toBe('Eggs, no milk, Eggs and rice')
    expect(all(["We don't have"], ['Milk'])).toBe("We don't have, Milk")
    expect(all(["We don't have"], ['Milk and eggs and rice'])).toBe("We don't have, Milk and eggs and rice")
    expect(all(['Eggs and rice'], ['Milk'])).toBe('Eggs and rice, Milk')
    expect(all(['Eggs rice'], ['Milk'])).toBe('Eggs rice, Milk')
    // "Gone" is no word that denies what comes after it.
    expect(all(['Milk is gone'], ['Eggs and rice'])).toBe('Milk is gone, Eggs and rice')
    expect(all(['Eggs, no milk'], ['Eggs and milk'])).toBe('Eggs, no milk, Eggs and milk')
    for (const said of [['No milk', 'Eggs'], ['No milk', 'Milk'], ['Eggs no milk', 'Eggs milk'], ["We don't have", 'Milk'], ['Without milk or cheese', 'Rice and eggs']]) {
      const { have } = splitSpoken(all(...said.map((s): [string] => [s])))
      expect(have.map((h) => h.name.toLowerCase()), said.join(' / ')).not.toContain('milk')
    }
  })

  it('a second thought about the same words is no new start', () => {
    expect(all(['No'], ['Noodles'], ['Noodles and rice'])).toBe('Noodles and rice')
    expect(all(['Know milk'], ['No milk'])).toBe('No milk')
    expect(all(['No mill'], ['No milk'])).toBe('No milk')
    expect(all(['No bread'], ['No breadcrumbs'])).toBe('No breadcrumbs')
    expect(all(['Eggs no milk'], ['Eggs, no milk, rice'])).toBe('Eggs, no milk, rice')
    // Three or four words, half of them left, and the same first word.
    expect(all(['Eggs and spin itch'], ['Eggs spinach'])).toBe('Eggs spinach')
    // Three words are long enough for a new start with another first word.
    expect(all(['Rice and beans'], ['Beans'])).toBe('Rice and beans, Beans')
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
