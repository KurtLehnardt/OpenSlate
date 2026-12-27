/**
 * "Who is redeeming?" on a shared family display (issue #366). On a shared
 * device there is no "you", so the Rewards segment cannot show one balance
 * and gate every Redeem button on it: a reward can be redeemed when any
 * child can afford it, and tapping it asks which child is redeeming. Only
 * members with the Child role are offered: a child must not reserve a
 * parent's stars, and parents and admins redeem from their own profile on
 * their own device, as before. A household with no children (everyone was
 * added with the Member role, or only adults live there) offers its members
 * who are not admins instead, so their stars can be spent on the wall.
 * Pure logic, no react-native import.
 *
 * No PIN is asked to redeem (there never was one: redeeming has always gone
 * to "pending", and approving or rejecting it is the admin action, behind
 * the PIN). The household has no separate redemption PIN rule, so none is
 * added here.
 */
import { avatarOf } from './member-assign'


export interface RedeemerMember {
  /** members.avatar_url as stored (#257), absent without one. */
  avatar_url?: string | null
  id: string
  name: string
  color?: string | null
  deleted_at?: string | null
  /** 'child' members redeem on a shared display; with none, those who are not 'admin'. */
  role?: string | null
}

/** The members who redeem on a shared display: active children, or with none the active members who are not admins. */
function redeemers(members: readonly RedeemerMember[]): RedeemerMember[] {
  const active = members.filter((m) => !m.deleted_at)
  const children = active.filter((m) => m.role === 'child')
  return children.length > 0 ? children : active.filter((m) => m.role !== 'admin')
}

export type Balances = Readonly<Record<string, { balance: number } | undefined>>

export interface RedeemerOption {
  /** members.avatar_url as stored (#257), absent without one. */
  avatar_url?: string | null
  id: string
  name: string
  color: string | null
  balance: number
  canAfford: boolean
  /** Stars still missing; 0 when they can afford it. */
  short: number
  /** The row's status line: "12 stars" or "Needs 3 more stars". */
  status: string
  /** VoiceOver: "Ann, 12 stars, redeem" or "Bo, needs 3 more stars". */
  a11yLabel: string
}

const starsWord = (n: number) => `${n} ${n === 1 ? 'star' : 'stars'}`
const balanceOf = (balances: Balances, id: string) => Math.max(0, Math.floor(balances[id]?.balance ?? 0))

/**
 * One row per redeemer (`redeemers`), in household order: who can afford `cost`, and
 * how many stars the others still need (shown, disabled, so a child sees how
 * close they are instead of an "Insufficient Stars" alert).
 */
export function redeemerOptions(members: readonly RedeemerMember[], balances: Balances, cost: number): RedeemerOption[] {
  const price = Math.max(0, Math.floor(cost || 0))
  return redeemers(members)
    .map((m) => {
      const balance = balanceOf(balances, m.id)
      const canAfford = balance >= price
      const short = canAfford ? 0 : price - balance
      const name = m.name.trim() || 'Someone'
      const status = canAfford ? starsWord(balance) : `Needs ${short} more ${short === 1 ? 'star' : 'stars'}`
      return {
        id: m.id,
        name,
        color: m.color ?? null,
        ...avatarOf(m),
        balance,
        canAfford,
        short,
        status,
        a11yLabel: canAfford ? `${name}, ${starsWord(balance)}, redeem` : `${name}, ${status.toLowerCase()}`,
      }
    })
}

/** The best balance among the redeemers: what a reward card is judged against on a shared display. */
export function bestBalance(members: readonly RedeemerMember[], balances: Balances): number {
  return redeemers(members).reduce((best, m) => Math.max(best, balanceOf(balances, m.id)), 0)
}

/** Whether anyone can redeem a reward costing `cost` (a shared display's Redeem button). */
export function anyoneCanAfford(members: readonly RedeemerMember[], balances: Balances, cost: number): boolean {
  return redeemerOptions(members, balances, cost).some((o) => o.canAfford)
}
