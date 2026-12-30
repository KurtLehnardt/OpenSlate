/** The answers, as they are spoken. */
import { describe, expect, it } from 'vitest'
import { addedSentence, listSentence, SPOKEN_NAMES, spokenName } from './sentences'

describe('spokenName', () => {
  it.each([
    ['Milk', 'milk'],
    ['Oat milk', 'oat milk'],
    ['2 lb Apples', '2 lb Apples'],
    ['Diet Coke', 'Diet Coke'],
    ['iPhone cable', 'iPhone cable'],
    ['BBQ sauce', 'BBQ sauce'],
    ['Äpfel', 'äpfel'],
    ['  milk \n 2 % . ', 'milk 2 %'],
  ])('%j is said as %j', (text, said) => {
    expect(spokenName(text)).toBe(said)
  })

  it('cuts a very long name at a word', () => {
    const said = spokenName('very '.repeat(60))
    expect(said.length).toBeLessThanOrEqual(80)
    expect(said).toMatch(/very…$/)
  })

  it('cuts no character in half', () => {
    expect(spokenName('🥛'.repeat(100))).toMatch(/^(?:🥛)+…$/u)
  })
})

describe('addedSentence', () => {
  it.each([
    [['Milk'], 'Added milk to Groceries.'],
    [['Milk', 'Eggs'], 'Added 2 things to Groceries: milk and eggs.'],
    [['Milk', 'Eggs', 'Bread'], 'Added 3 things to Groceries: milk, eggs and bread.'],
    [['Macaroni and cheese'], 'Added one thing to Groceries: macaroni and cheese.'],
    // It is heard as "and".
    [['Milk & eggs'], 'Added one thing to Groceries: milk & eggs.'],
    [['Macaroni and cheese', 'Milk'], 'Added 2 things to Groceries: macaroni and cheese, and milk.'],
    [['Milk', 'Half and half', 'Tea'], 'Added 3 things to Groceries: milk, half and half, and tea.'],
    [['Hand soap'], 'Added hand soap to Groceries.'],
  ])('%j', (items, sentence) => {
    expect(addedSentence(items, 'Groceries')).toBe(sentence)
  })

  it.each([
    'milk and eggs', 'macaroni and cheese', 'fish and chips', 'milk & eggs', 'peanut butter and jelly', 'ham and cheese hot pockets',
    'orange and red peppers', 'milk and honey soap', 'a and w root beer', "M&M's and milk", 'salt & vinegar chips and milk',
  ])('"%s" sounds different as one thing and as two', (said) => {
    const sound = (items: string[]) => addedSentence(items, 'Groceries').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ')
    for (let at = said.indexOf(' and '); at >= 0; at = said.indexOf(' and ', at + 1)) {
      expect(sound([said.slice(0, at), said.slice(at + 5)])).not.toBe(sound([said]))
    }
    expect(sound(['Milk & eggs'])).not.toBe(sound(['Milk', 'Eggs']))
  })

  it('names every item, however many there are', () => {
    const items = Array.from({ length: 30 }, (_, i) => `Thing ${i}`)
    for (const item of items) expect(addedSentence(items, 'Groceries')).toContain(spokenName(item))
  })

  it('names a list that has no name', () => {
    expect(addedSentence(['Milk'], ' ')).toBe('Added milk to Groceries.')
  })
})

describe('listSentence', () => {
  it.each([
    [[], 'There is nothing to buy on Groceries.'],
    [['Milk'], 'There is one thing on Groceries: milk.'],
    [['Milk', 'Eggs'], 'There are 2 things on Groceries: milk and eggs.'],
    [['Milk', 'Eggs', 'Tea', 'Jam', 'Rice'], 'There are 5 things on Groceries: milk, eggs, tea, jam and rice.'],
    [
      ['Milk', 'Eggs', 'Tea', 'Jam', 'Rice', 'Salt'],
      'There are 6 things on Groceries. The first five are milk, eggs, tea, jam and rice.',
    ],
  ])('%j', (items, sentence) => {
    expect(listSentence(items, 'Groceries')).toBe(sentence)
  })

  it('says the number of names that it gives', () => {
    expect(SPOKEN_NAMES).toBe(5)
  })
})
