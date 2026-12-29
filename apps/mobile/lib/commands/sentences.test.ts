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
    [['Milk', 'Eggs'], 'Added milk and eggs to Groceries.'],
    [['Milk', 'Eggs', 'Bread'], 'Added milk, eggs and bread to Groceries.'],
    [['Macaroni and cheese'], 'Added macaroni and cheese to Groceries.'],
    [['Macaroni and cheese', 'Milk'], 'Added macaroni and cheese, and milk to Groceries.'],
    [['Milk', 'Half and half', 'Tea'], 'Added milk, half and half, and tea to Groceries.'],
  ])('%j', (items, sentence) => {
    expect(addedSentence(items, 'Groceries')).toBe(sentence)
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
