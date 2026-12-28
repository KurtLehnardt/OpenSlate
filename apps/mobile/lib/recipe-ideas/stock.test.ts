import { describe, expect, it } from 'vitest'
import { ideaStock } from './stock'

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
