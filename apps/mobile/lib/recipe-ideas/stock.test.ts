import { describe, expect, it } from 'vitest'
import { ideaStock, stillOnHand } from './stock'

const item = (name: string, expires_on: string | null = null, is_staple = false) => ({ name, expires_on, is_staple })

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

  it('what is chosen counts, and without a "no" everything does', () => {
    expect(['whole milk', 'milk'].map(stillOnHand(['milk'], ['Whole milk']))).toEqual([true, false])
    expect(stillOnHand([])('milk')).toBe(true)
  })
})
