import { describe, expect, it } from 'vitest'
import { anyoneCanAfford, bestBalance, redeemerOptions } from './reward-redeemers'

const members = [
  { id: 'mom', name: 'Mom', color: '#111' },
  { id: 'ann', name: ' Ann ', color: '#222' },
  { id: 'bo', name: 'Bo' },
  { id: 'ex', name: 'Ex', deleted_at: '2026-01-01T00:00:00.000Z' },
]
const balances = { mom: { balance: 0 }, ann: { balance: 12 }, bo: { balance: 9 }, ex: { balance: 99 } }

describe('"Who is redeeming?" (issue #366)', () => {
  it('lists every active member: who can afford it, and how many stars the others still need', () => {
    expect(redeemerOptions(members, balances, 10).map((o) => [o.id, o.canAfford, o.short, o.status, o.a11yLabel])).toEqual([
      ['mom', false, 10, 'Needs 10 more stars', 'Mom, needs 10 more stars'],
      ['ann', true, 0, '12 stars', 'Ann, 12 stars, redeem'],
      ['bo', false, 1, 'Needs 1 more star', 'Bo, needs 1 more star'],
    ])
  })

  it('a member with no balance yet has none; a bad cost counts as free', () => {
    expect(redeemerOptions([{ id: 'new', name: 'New' }], {}, 1)[0]).toMatchObject({ balance: 0, canAfford: false, short: 1 })
    expect(redeemerOptions([{ id: 'new', name: 'New' }], {}, Number.NaN)[0]).toMatchObject({ canAfford: true, status: '0 stars' })
  })

  it('a reward card on a shared display is judged by the best active balance', () => {
    expect(bestBalance(members, balances)).toBe(12)
    expect(anyoneCanAfford(members, balances, 12)).toBe(true)
    expect(anyoneCanAfford(members, balances, 13)).toBe(false) // the removed member's 99 does not count
  })
})
