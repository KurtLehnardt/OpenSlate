import { describe, expect, it } from 'vitest'
import { anyoneCanAfford, bestBalance, redeemerOptions } from './reward-redeemers'

const members = [
  { id: 'mom', name: 'Mom', color: '#111', role: 'admin' },
  { id: 'ann', name: ' Ann ', color: '#222', role: 'child' },
  { id: 'bo', name: 'Bo', role: 'child' },
  { id: 'gran', name: 'Gran', role: 'member' },
  { id: 'ex', name: 'Ex', role: 'child', deleted_at: '2026-01-01T00:00:00.000Z' },
]
const balances = { mom: { balance: 50 }, ann: { balance: 12 }, bo: { balance: 9 }, gran: { balance: 40 }, ex: { balance: 99 } }

describe('"Who is redeeming?" (issue #366)', () => {
  it('lists the active children only: who can afford it, and how many stars the others still need', () => {
    expect(redeemerOptions(members, balances, 10).map((o) => [o.id, o.canAfford, o.short, o.status, o.a11yLabel])).toEqual([
      ['ann', true, 0, '12 stars', 'Ann, 12 stars, redeem'],
      ['bo', false, 1, 'Needs 1 more star', 'Bo, needs 1 more star'],
    ])
  })

  it('a child with no balance yet has none; a bad cost counts as free', () => {
    expect(redeemerOptions([{ id: 'new', name: 'New', role: 'child' }], {}, 1)[0]).toMatchObject({ balance: 0, canAfford: false, short: 1 })
    expect(redeemerOptions([{ id: 'new', name: 'New', role: 'child' }], {}, Number.NaN)[0]).toMatchObject({ canAfford: true, status: '0 stars' })
  })

  it('no children: the active members who are not admins are offered, and the card is judged by their best balance', () => {
    const adults = [...members.filter((m) => m.role !== 'child'), { id: 'uncle', name: 'Uncle', role: 'member', deleted_at: '2026-01-01T00:00:00.000Z' }]
    const stars = { ...balances, uncle: { balance: 99 } }
    expect(redeemerOptions(adults, stars, 10).map((o) => [o.id, o.canAfford])).toEqual([['gran', true]])
    expect(bestBalance(adults, stars)).toBe(40) // not Mom's 50 or the removed member's 99
    expect(anyoneCanAfford(adults, stars, 41)).toBe(false)
  })

  it('a removed child does not count as a child of the household', () => {
    expect(redeemerOptions(members.filter((m) => m.id !== 'ann' && m.id !== 'bo'), balances, 10).map((o) => o.id)).toEqual(['gran'])
  })

  it('only admins: nobody to pick', () => {
    expect(redeemerOptions(members.filter((m) => m.role === 'admin'), balances, 1)).toEqual([])
    expect(bestBalance(members.filter((m) => m.role === 'admin'), balances)).toBe(0)
  })

  it("a reward card on a shared display is judged by the best active child's balance", () => {
    expect(bestBalance(members, balances)).toBe(12) // not Mom's 50, Gran's 40 or the removed child's 99
    expect(anyoneCanAfford(members, balances, 12)).toBe(true)
    expect(anyoneCanAfford(members, balances, 13)).toBe(false)
  })
})
