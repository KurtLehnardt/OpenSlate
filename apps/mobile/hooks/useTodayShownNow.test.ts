/** Whether a handler may lead back to Today: as the device was last read, without a read of its own. */
import { describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ cached: undefined as unknown }))
vi.mock('react', () => ({ useCallback: (fn: unknown) => fn }))
vi.mock('react-native', () => ({ Alert: { alert: () => {} } }))
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({}),
  useQueryClient: () => ({ getQueryData: () => state.cached }),
}))
vi.mock('../lib/db/client', () => ({ getDb: async () => ({}) }))
vi.mock('../lib/today/store', () => ({}))
vi.mock('./useDeviceMode', () => ({ isPadDevice: () => true }))
const { useTodayShownNow } = await import('./useTodaySettings')

describe('useTodayShownNow', () => {
  it.each([
    ['an iPad', { offered: true, isPad: true, mode: 'personal', settings: {}, noticeSeen: true }, true],
    ['an iPad with Today off', { offered: true, isPad: true, mode: 'shared', settings: { show: false }, noticeSeen: true }, false],
    ['an iPhone with Today on', { offered: true, isPad: false, mode: 'personal', settings: { show: true }, noticeSeen: true }, true],
    ['an iPhone that never chose', { offered: true, isPad: false, mode: 'personal', settings: {}, noticeSeen: true }, false],
    ['a shared Android tablet', { offered: false, isPad: false, mode: 'shared', settings: { show: true }, noticeSeen: true }, false],
    ['a device that was not read yet', undefined, false],
  ])('%s', (_, cached, shows) => {
    state.cached = cached
    expect(useTodayShownNow()()).toBe(shows)
  })
})
