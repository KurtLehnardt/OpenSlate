// @vitest-environment jsdom
/** Plan my week and the Swap sheet inside it: which slot and which minute Swap opens for, and that it is gone when the sheet opens again. */
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '../testing/mount'

const state = vi.hoisted(() => ({ swap: null as { slot: string; minuteOfDay: number } | null, review: {} as Record<string, unknown>, said: [] as string[], notice: null as string | null, rowsPending: false }))
vi.mock('react-native', async () => {
  const { reactNativeMock } = await import('../testing/rn-dom-mock')
  return { ...reactNativeMock, ActivityIndicator: () => null, AccessibilityInfo: { ...reactNativeMock.AccessibilityInfo, announceForAccessibility: (t: string) => void state.said.push(t) } }
})
vi.mock('react-native-safe-area-context', async () => ({ SafeAreaView: (await import('../testing/rn-dom-mock')).reactNativeMock.View }))
vi.mock('../../theme', () => ({
  useAppTheme: () => ({ accent: 'accent', colors: new Proxy({}, { get: (_t, k) => String(k) }) }),
  spacing: { xs: 4, sm: 8, md: 12, lg: 16 },
  MIN_TAP_TARGET: 44,
}))
vi.mock('../ui/Text', async () => ({ Text: (await import('../testing/rn-dom-mock')).reactNativeMock.Text }))
vi.mock('../../hooks/usePresented', () => ({ usePresented: (visible: boolean) => visible }))
vi.mock('../../hooks/useBreakpoint', () => ({ useBreakpoint: () => ({ width: 1024, breakpoint: 'expanded' }) }))
vi.mock('../../contexts/HouseholdContext', () => ({ useHousehold: () => ({ timezone: 'America/New_York' }) }))
vi.mock('../../hooks/mutations/useMealPlan', () => ({ useApplyMealPlan: () => ({ isPending: false }) }))
vi.mock('./PlanOptionsPanel', () => ({ PlanOptionsPanel: () => null }))
vi.mock('./PlanShoppingSummary', () => ({ PlanShoppingSummary: () => null }))
const AI_OFF = { available: false, provider: 'anthropic', aside: false, onDismiss: () => {}, asking: false, message: null, canUndo: false }
vi.mock('../../hooks/useAiPlan', () => ({ useAiPlan: () => AI_OFF }))
vi.mock('./PlanAiPanel', () => ({ PlanAiPanel: () => null }))
vi.mock('./PlanResultView', () => ({ PlanResultView: () => null }))
vi.mock('./PlanSwapSheet', () => ({
  PlanSwapSheet: (props: { slot: string; minuteOfDay: number }) => {
    state.swap = { slot: props.slot, minuteOfDay: props.minuteOfDay }
    return createElement('div', { 'data-testid': 'swap' })
  },
}))
vi.mock('./PlanSlotRow', () => ({
  PlanSlotRow: ({ row, busy, onAction }: { row: { key: string }; busy: boolean; onAction: (key: string, action: string) => void }) =>
    createElement('button', { 'data-testid': row.key, 'data-busy': String(busy), onClick: () => onAction(row.key, 'swap') }),
}))
const { initialOptions, initialState } = await import('../../lib/meal-plan/review')
vi.mock('../../hooks/useMealPlanReview', () => ({
  useMealPlanReview: () => {
    const slots = [{ date: '2026-12-07', slot: 'dinner', recipeId: 'a', source: 'planned', reasons: [] }]
    const plan = { slots, shoppingList: [], warnings: [], excluded: [], seed: 1, plannerVersion: 1 }
    return {
      state: { ...initialState(initialOptions('2026-12-07')), busy: false, plan, notice: state.notice },
      dispatch: () => {}, choose: () => {}, rowsPending: state.rowsPending, preview: null, shoppingLists: [], targetList: null, assembled: plan, applyOptions: {}, loaded: true,
      rows: [{ key: '2026-12-07|dinner', date: '2026-12-07', day: 'Mon 7' }],
      data: { recipes: [{ id: 'a', title: 'A', ingredients: [] }], existing: new Map() },
    }
  },
}))
const { PlanWeekSheet } = await import('./PlanWeekSheet')

const sheet = (visible: boolean) => createElement(PlanWeekSheet, { visible, onClose: () => {}, startDate: '2026-12-07' })
const find = (host: HTMLElement, id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`)

beforeEach(() => {
  Object.assign(state, { swap: null, said: [], notice: null, rowsPending: false })
  vi.useFakeTimers({ now: new Date('2026-12-07T19:30:00Z') })
})
afterEach(() => void vi.useRealTimers())

describe('PlanWeekSheet', () => {
  it("opens Swap for the row, with the time on the household's clock", () => {
    const { host, act } = mount(sheet(true))
    act(() => find(host, '2026-12-07|dinner')!.click())
    expect(state.swap).toEqual({ slot: '2026-12-07|dinner', minuteOfDay: 14 * 60 + 30 })
  })

  it('has no Swap open when it opens again', () => {
    const { host, act, rerender } = mount(sheet(true))
    act(() => find(host, '2026-12-07|dinner')!.click())
    expect(find(host, 'swap')).not.toBeNull()
    rerender(sheet(false))
    rerender(sheet(true))
    expect(find(host, 'swap')).toBeNull()
  })

  it('tells VoiceOver what the plan lost', () => {
    const { rerender } = mount(sheet(true))
    expect(state.said).toEqual([])
    state.notice = 'Satay does not fit your food settings any more.'
    rerender(sheet(true))
    rerender(sheet(true))
    expect(state.said).toEqual(['Satay does not fit your food settings any more.'])
  })

  it('holds Apply and the row buttons back while the rows are older than the plan', () => {
    const { host, rerender } = mount(sheet(true))
    const apply = () => host.querySelector('[aria-label^="Apply plan"]')!.getAttribute('aria-disabled')
    expect(apply()).toBeNull()
    state.rowsPending = true
    rerender(sheet(true))
    expect(apply()).toBe('true')
    expect(find(host, '2026-12-07|dinner')!.dataset.busy).toBe('true')
  })
})
