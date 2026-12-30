/** An iPhone never leads back to Today, whatever its cache holds. */
import { describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ isPad: true }))
vi.mock('react', () => ({ useCallback: (fn: unknown) => fn }))
vi.mock('react-native', () => ({ Alert: { alert: () => {} } }))
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({}),
  useQueryClient: () => ({ getQueryData: () => ({ isPad: true, mode: 'shared', settings: { show: true }, noticeSeen: true }) }),
}))
vi.mock('../lib/db/client', () => ({ getDb: async () => ({}) }))
vi.mock('../lib/today/store', () => ({}))
vi.mock('./useDeviceMode', () => ({ isPadDevice: () => state.isPad }))
const { useTodayShownNow } = await import('./useTodaySettings')

describe('useTodayShownNow', () => {
  it('says yes on an iPad that shows Today, no on an iPhone', () => {
    state.isPad = true
    expect(useTodayShownNow()()).toBe(true)
    state.isPad = false
    expect(useTodayShownNow()()).toBe(false)
  })
})
