// @vitest-environment jsdom
/**
 * Redeeming a reward on a shared family display (issue #366), rendered: there
 * is no "you", so a reward any child can afford is redeemable, Redeem asks
 * "Who is redeeming?" with each child (those who cannot afford it shown,
 * disabled, with how many stars they still need; parents are not offered; a
 * household with no children offers its members who are not admins),
 * and the pick redeems for that child with no PIN; the redemption still goes
 * to pending, approved behind the PIN. The /rewards screen shows every
 * member's balance instead of "Your Star Balance". A personal device keeps the profile's balance and the
 * confirmation alert.
 */
import { act, createElement, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '../testing/mount'

const state = vi.hoisted(() => ({
  mode: 'shared' as 'shared' | 'personal',
  alerts: [] as { title: string; message?: string; buttons?: { text: string; onPress?: () => void }[] }[],
  redeemed: [] as { rewardId: string; memberId: string }[],
  adminAsks: [] as string[],
  redemptions: [] as unknown[],
  currentId: 'mom',
  momStars: 0,
  // Ann's and Bo's role: a household whose children were added as plain members has no child.
  kidRole: 'child' as 'child' | 'member',
}))

vi.mock('react-native', async () => {
  const { reactNativeMock } = await import('../testing/rn-dom-mock')
  const { createElement: h } = await import('react')
  return {
    ...reactNativeMock,
    ActivityIndicator: () => null,
    RefreshControl: () => null,
    FlatList: (p: { data: unknown[]; renderItem: (x: { item: unknown }) => ReactNode; ListFooterComponent?: ReactNode; ListHeaderComponent?: ReactNode }) =>
      h('div', null, p.ListHeaderComponent ?? null, p.data.map((item, i) => h('div', { key: i }, p.renderItem({ item }))), p.ListFooterComponent ?? null),
    Alert: { alert: (title: string, message?: string, buttons?: { text: string; onPress?: () => void }[]) => void state.alerts.push({ title, message, buttons }) },
  }
})
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }))
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
// Reached through lib/household/current-member (the reward's approver); never used by the picker.
vi.mock('expo-secure-store', () => ({}))
vi.mock('../../theme', () => ({
  useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }), accent: 'accent' }),
  withAlpha: (c: string) => c,
  readableOnLoose: (c: string) => c,
  MIN_TAP_TARGET: 44,
}))
vi.mock('../../contexts/HouseholdContext', () => ({
  useHousehold: () => ({
    // The wall profile is a parent with no stars.
    currentMember: { id: state.currentId, name: state.currentId, role: 'admin' },
    members: [
      { id: 'mom', name: 'Mom', color: '#111', role: 'admin' },
      { id: 'ann', name: 'Ann', color: '#222', role: state.kidRole },
      { id: 'bo', name: 'Bo', color: '#333', role: state.kidRole },
    ],
  }),
}))
vi.mock('../../hooks/queries/useRewardsQuery', () => ({
  useRewardsQuery: () => ({
    rewards: [{ id: 'ice', household_id: 'h1', title: 'Ice cream', description: null, star_cost: 10, image_url: null, is_active: true, created_at: '' }],
    redemptions: state.redemptions,
    starBalances: { mom: { earned: 0, spent: 0, balance: state.momStars }, ann: { earned: 12, spent: 0, balance: 12 }, bo: { earned: 3, spent: 0, balance: 3 } },
    loading: false,
    refresh: async () => undefined,
  }),
}))
vi.mock('../../hooks/useDeviceMode', () => ({ useDeviceMode: () => ({ mode: state.mode, shared: state.mode === 'shared' }) }))
vi.mock('../../hooks/useAdminGate', () => ({ usePinSet: () => true }))
vi.mock('../../hooks/useLayoutWidth', () => ({ useLayoutWidth: () => [800, () => undefined] }))
vi.mock('../../hooks/useReduceMotion', () => ({ useReduceMotion: () => true }))
vi.mock('../../hooks/usePresented', () => ({ usePresented: (v: boolean) => v }))
vi.mock('../layout/ScreenContainer', () => ({ useContentStyle: () => ({}) }))
vi.mock('../../lib/pin-guard', () => ({
  requireAdminAccess: async (reason: string) => {
    state.adminAsks.push(reason)
    return true
  },
  showAdminControls: () => true,
}))
vi.mock('../../lib/db/client', () => ({
  getRepos: async () => ({
    rewards: {
      redeem: async (rewardId: string, memberId: string) => {
        state.redeemed.push({ rewardId, memberId })
        return { ok: true, redemption: { id: `r-${memberId}`, status: 'pending' } }
      },
    },
  }),
}))
vi.mock('./RewardImage', () => ({ RewardImage: () => null }))
vi.mock('./RewardForm', () => ({ RewardForm: () => null }))
vi.mock('./TreasureAnimation', () => ({
  TreasureAnimation: ({ rewardTitle }: { rewardTitle: string }) => createElement('div', { 'data-testid': 'treasure' }, rewardTitle),
}))

const { RewardsView } = await import('./RewardsView')

const buttons = (host: HTMLElement) => Array.from(host.querySelectorAll<HTMLElement>('[role="button"]'))
const byLabel = (host: HTMLElement, label: string | RegExp) =>
  buttons(host).find((b) => (typeof label === 'string' ? b.getAttribute('aria-label') === label : label.test(b.getAttribute('aria-label') ?? ''))) ?? null
const settle = async (ms = 0) => act(async () => new Promise((r) => setTimeout(r, ms)))

beforeEach(() => {
  state.mode = 'shared'
  state.alerts = []
  state.redeemed = []
  state.adminAsks = []
  state.redemptions = []
  state.currentId = 'mom'
  state.momStars = 0
  state.kidRole = 'child'
})
afterEach(() => {
  document.body.innerHTML = ''
})

describe('Rewards on a shared display', () => {
  it('Redeem is open when any member can afford it, even though the wall profile has no stars', () => {
    const m = mount(createElement(RewardsView, { embedded: true }))
    const redeem = byLabel(m.host, 'Redeem Ice cream for 10 stars')!
    expect(redeem.getAttribute('aria-disabled')).toBeNull()
    m.unmount()
  })

  it('asks "Who is redeeming?" with each child, and the pick redeems for that child with no PIN and no alert', async () => {
    state.momStars = 50
    const m = mount(createElement(RewardsView, { embedded: true }))
    await act(async () => byLabel(m.host, 'Redeem Ice cream for 10 stars')!.click())
    expect(m.host.textContent).toContain('Who is redeeming?')
    expect(m.host.textContent).toContain('Spend 10 stars on "Ice cream". A parent approves it.')

    const ann = byLabel(m.host, 'Ann, 12 stars, redeem')!
    const bo = byLabel(m.host, 'Bo, needs 7 more stars')!
    expect(ann.getAttribute('aria-disabled')).toBeNull()
    expect(bo.getAttribute('aria-disabled')).toBe('true')
    // A parent is not offered, even with enough stars: parents redeem from their own profile.
    expect(byLabel(m.host, /^Mom/)).toBeNull()
    expect(bo.textContent).toContain('Needs 7 more stars')

    await act(async () => ann.click())
    // The sheet closes first; the redemption runs once it is gone (the dismissal fallback here).
    expect(m.host.textContent).not.toContain('Who is redeeming?')
    await settle(800)
    expect(state.redeemed).toEqual([{ rewardId: 'ice', memberId: 'ann' }])
    expect(state.adminAsks).toEqual([])
    expect(state.alerts).toEqual([])
    expect(m.host.querySelector('[data-testid="treasure"]')?.textContent).toBe('Ice cream')
    m.unmount()
  })

  it('a household with no children offers its members who are not admins, never an admin', async () => {
    state.kidRole = 'member'
    state.momStars = 50
    const m = mount(createElement(RewardsView, { embedded: true }))
    const redeem = byLabel(m.host, 'Redeem Ice cream for 10 stars')!
    expect(redeem.getAttribute('aria-disabled')).toBeNull()
    await act(async () => redeem.click())
    expect(m.host.textContent).not.toContain('No children in this household yet')
    expect(byLabel(m.host, 'Bo, needs 7 more stars')!.getAttribute('aria-disabled')).toBe('true')
    expect(byLabel(m.host, /^Mom/)).toBeNull()
    await act(async () => byLabel(m.host, 'Ann, 12 stars, redeem')!.click())
    await settle(800)
    expect(state.redeemed).toEqual([{ rewardId: 'ice', memberId: 'ann' }])
    m.unmount()
  })

  it('Cancel redeems nothing', async () => {
    const m = mount(createElement(RewardsView, { embedded: true }))
    await act(async () => byLabel(m.host, 'Redeem Ice cream for 10 stars')!.click())
    await act(async () => byLabel(m.host, 'Cancel')!.click())
    await settle(800)
    expect(state.redeemed).toEqual([])
    expect(m.host.textContent).not.toContain('Who is redeeming?')
    m.unmount()
  })

  it("the history lists everyone's redemptions with their names", () => {
    state.redemptions = [
      { id: 'r1', reward_id: 'ice', member_id: 'ann', stars_spent: 10, status: 'pending', approved_by: null, created_at: '2026-12-23T08:00:00.000Z' },
      { id: 'r2', reward_id: 'ice', member_id: 'bo', stars_spent: 10, status: 'approved', approved_by: 'mom', created_at: '2026-12-20T08:00:00.000Z' },
    ]
    const m = mount(createElement(RewardsView, { embedded: true }))
    const labels = Array.from(m.host.querySelectorAll('[aria-label]')).map((e) => e.getAttribute('aria-label'))
    expect(labels).toContain('Ice cream, Ann, 10 stars, Pending')
    expect(labels).toContain('Ice cream, Bo, 10 stars, Approved')
    m.unmount()
  })
})

describe('the /rewards screen on a shared display', () => {
  it('shows every member\'s balance instead of "Your Star Balance"', () => {
    const m = mount(createElement(RewardsView))
    expect(m.host.textContent).not.toContain('Your Star Balance')
    const labels = Array.from(m.host.querySelectorAll('[aria-label]')).map((e) => e.getAttribute('aria-label'))
    expect(labels).toEqual(expect.arrayContaining(['Mom, 0 stars', 'Ann, 12 stars', 'Bo, 3 stars']))
    m.unmount()
  })

  it('a personal device keeps "Your Star Balance"', () => {
    state.mode = 'personal'
    const m = mount(createElement(RewardsView))
    expect(m.host.textContent).toContain('Your Star Balance')
    m.unmount()
  })
})

describe('Rewards on a personal device (unchanged)', () => {
  it("judges by the profile's balance, and confirms with an alert before redeeming for the profile", async () => {
    state.mode = 'personal'
    const m = mount(createElement(RewardsView, { embedded: true }))
    // Mom has no stars: Redeem is disabled, as before.
    expect(byLabel(m.host, 'Redeem Ice cream for 10 stars')!.getAttribute('aria-disabled')).toBe('true')
    expect(m.host.textContent).not.toContain('Who is redeeming?')
    m.unmount()
  })

  it('a profile that can afford it confirms with the alert and redeems for itself', async () => {
    state.mode = 'personal'
    state.currentId = 'ann'
    const m = mount(createElement(RewardsView, { embedded: true }))
    await act(async () => byLabel(m.host, 'Redeem Ice cream for 10 stars')!.click())
    expect(m.host.textContent).not.toContain('Who is redeeming?')
    expect(state.alerts.map((a) => a.title)).toEqual(['Redeem Reward'])
    await act(async () => state.alerts[0].buttons!.find((b) => b.text === 'Redeem')!.onPress!())
    await settle()
    expect(state.redeemed).toEqual([{ rewardId: 'ice', memberId: 'ann' }])
    expect(state.adminAsks).toEqual([])
    m.unmount()
  })
})
