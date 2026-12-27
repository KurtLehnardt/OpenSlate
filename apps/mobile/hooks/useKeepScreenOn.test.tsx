// @vitest-environment jsdom
/** "Keep the screen on" (#180): the switch moves at the tap, and a save that fails is undone and said out loud. */
import { act, createElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '../components/testing/mount'

const state = vi.hoisted(() => ({
  stored: false,
  cached: undefined as boolean | undefined,
  listeners: new Set<() => void>(),
  alerts: [] as [string, string | undefined][],
  save: null as null | { resolve: () => void; reject: (err: unknown) => void },
}))

vi.mock('react-native', async () => {
  const { reactNativeMock } = await import('../components/testing/rn-dom-mock')
  return { ...reactNativeMock, Alert: { alert: (title: string, message?: string) => void state.alerts.push([title, message]) } }
})
// The query cache as the hook uses it: a value written by hand is shown at once, and invalidating reads the store again.
vi.mock('@tanstack/react-query', async () => {
  const { useSyncExternalStore } = await import('react')
  const set = (value: boolean) => {
    state.cached = value
    state.listeners.forEach((fn) => fn())
  }
  const subscribe = (fn: () => void) => {
    state.listeners.add(fn)
    return () => void state.listeners.delete(fn)
  }
  const client = { setQueryData: (_key: unknown, value: boolean) => set(value), invalidateQueries: async () => set(state.stored) }
  return { useQueryClient: () => client, useQuery: () => ({ data: useSyncExternalStore(subscribe, () => state.cached) }) }
})
vi.mock('../lib/db/client', () => ({ getDb: async () => ({}) }))
vi.mock('../lib/logger', () => ({ logError: () => {} }))
vi.mock('../lib/wall-display/store', () => ({
  loadKeepScreenOn: async () => state.stored,
  // Stays unfinished until the test settles it.
  saveKeepScreenOn: (_db: unknown, on: boolean) =>
    new Promise<void>((resolve, reject) => {
      state.save = {
        resolve: () => {
          state.stored = on
          resolve()
        },
        reject,
      }
    }),
}))

const { useKeepScreenOn } = await import('./useKeepScreenOn')

let hook: ReturnType<typeof useKeepScreenOn>
function Probe() {
  hook = useKeepScreenOn()
  return null
}

const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))))

beforeEach(() => {
  state.stored = false
  state.cached = undefined
  state.alerts = []
  state.save = null
  // mount() unmounts it after the test.
  mount(createElement(Probe))
})

describe('useKeepScreenOn', () => {
  it('shows the new value at the tap, before the write has finished', async () => {
    await act(async () => void hook.setOn(true))
    await settle()
    expect(state.stored).toBe(false)
    expect(hook.on).toBe(true)
    await act(async () => state.save!.resolve())
    expect(state.alerts).toEqual([])
  })

  it('a write that fails is undone, and says so like the other display settings', async () => {
    await act(async () => void hook.setOn(true))
    await act(async () => state.save!.reject(new Error('disk full')))
    await settle()
    expect(hook.on).toBe(false)
    expect(state.alerts).toEqual([['Could not save', 'disk full']])
  })

  it('a failure with nothing to say still says to try again', async () => {
    await act(async () => void hook.setOn(true))
    await act(async () => state.save!.reject('nope'))
    await settle()
    expect(state.alerts).toEqual([['Could not save', 'Please try again.']])
  })
})
