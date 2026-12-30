import { describe, expect, it } from 'vitest'
import { missingText } from './check-text'
import { ideaStock, missingInLines, stillOnHand } from './stock'

const item = (name: string, expires_on: string | null = null, is_staple = false, category: string | null = null) => ({ name, expires_on, is_staple, category })

describe('ideaStock', () => {
  it('gives every item with its date, staples and expired items too', () => {
    expect(ideaStock([item('Eggs', '2026-10-28'), item('Butter', null, true), item('Milk', '2020-01-01')], []).pantry).toEqual([
      { name: 'Eggs', expiresOn: '2026-10-28' },
      { name: 'Butter', expiresOn: null },
      { name: 'Milk', expiresOn: '2020-01-01' },
    ])
  })

  it('joins the staples of the settings and of the pantry, each once', () => {
    expect(ideaStock([item('Butter', null, true), item(' SALT ', null, true), item('Eggs')], ['salt', 'olive oil']).staples).toEqual(['salt', 'olive oil', 'Butter'])
  })
})

describe('"You said you don\'t have"', () => {
  it('takes the food out of the pantry and the staples, for this search', () => {
    const rows = [item('Whole milk'), item('MILK'), item('Almond milk'), item('Eggs'), item('Butter', null, true)]
    const stock = ideaStock(rows, ['salt', 'olive oil', 'milk'], stillOnHand(['milk', 'butter', 'salt']))
    expect(stock.pantry.map((p) => p.name)).toEqual(['Almond milk', 'Eggs'])
    expect(stock.staples).toEqual(['olive oil'])
  })

  it('does not take away another food', () => {
    const there = stillOnHand(['eggs', 'chicken', 'milk'])
    for (const name of ['egg noodles', 'chicken broth', 'coconut milk', 'buttermilk']) expect([name, there(name)]).toEqual([name, true])
    for (const name of ['Egg', 'large eggs', 'Milk', 'chicken thighs', 'boneless chicken breasts']) expect([name, there(name)]).toEqual([name, false])
  })

  it('is found in the lines of a recipe, by the same rule', () => {
    const uses = (line: string) => missingInLines(['milk', 'chicken'], [line])
    for (const line of ['1 cup milk', '1/2 cup whole milk, warmed', '1 cup milk or oat milk', '2 tbsp milk/cream']) expect([line, uses(line)]).toEqual([line, ['milk']])
    for (const line of ['2 boneless chicken breasts']) expect([line, uses(line)]).toEqual([line, ['chicken']])
    for (const line of ['1 cup coconut milk', '2 cups chicken broth', 'For the milk:', '4 eggs', '']) expect([line, uses(line)]).toEqual([line, []])
    expect(missingInLines(['milk', 'butter', 'rice'], ['1 cup milk', '2 tbsp butter'])).toEqual(['milk', 'butter'])
    expect(missingInLines([], ['1 cup milk'])).toEqual([])
  })

  it('is one sentence', () => {
    expect([[], ['Milk'], ['milk', 'butter'], ['milk', 'butter', 'rice']].map(missingText)).toEqual([
      null,
      'This recipe uses milk. You said you don’t have it.',
      'This recipe uses milk and butter. You said you don’t have them.',
      'This recipe uses milk, butter and rice. You said you don’t have them.',
    ])
  })

  it('what is chosen counts, and without a "no" everything does', () => {
    expect(['whole milk', 'milk'].map(stillOnHand(['milk'], ['Whole milk']))).toEqual([true, false])
    expect(stillOnHand([])('milk')).toBe(true)
  })
})
