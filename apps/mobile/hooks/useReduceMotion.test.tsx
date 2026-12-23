// @vitest-environment jsdom
/**
 * useReduceMotionState: not ready until the first read finishes, an unreadable setting counts as off and
 * stops the wait, a read that never answers leaves it not ready, and a change event is never overwritten
 * by the (older) first read.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { mount } from '../components/testing/mount'

const a11y = vi.hoisted(() => ({
  read: null as null | { resolve: (v: boolean) => void; reject: (e: unknown) => void },
  listener: null as null | ((v: boolean) => void),
  removed: 0,
}))

vi.mock('react-native', () => ({
  AccessibilityInfo: {
    isReduceMotionEnabled: () =>
      new Promise<boolean>((resolve, reject) => {
        a11y.read = { resolve, reject }
      }),
    addEventListener: (_name: string, fn: (v: boolean) => void) => {
      a11y.listener = fn
      return { remove: () => void (a11y.removed += 1) }
    },
  },
}))

const { useReduceMotion, useReduceMotionState } = await import('./useReduceMotion')

let seen: { reduceMotion: boolean; ready: boolean }
function Probe() {
  seen = useReduceMotionState()
  return null
}
const settle = () => act(async () => {})

beforeEach(() => {
  a11y.read = null
  a11y.listener = null
  a11y.removed = 0
})
afterEach(() => {
  document.body.innerHTML = ''
})

describe('useReduceMotionState', () => {
  it('is off and not ready until the first read finishes, then reports it', async () => {
    const m = mount(createElement(Probe))
    expect(seen).toEqual({ reduceMotion: false, ready: false })
    await act(async () => a11y.read!.resolve(true))
    expect(seen).toEqual({ reduceMotion: true, ready: true })
    m.unmount()
  })

  it('an unreadable setting counts as off and stops the wait', async () => {
    const m = mount(createElement(Probe))
    await act(async () => a11y.read!.reject(new Error('no')))
    expect(seen).toEqual({ reduceMotion: false, ready: true })
    m.unmount()
  })

  it('a read that never answers leaves it not ready (motion keeps waiting)', async () => {
    const m = mount(createElement(Probe))
    await settle()
    await settle()
    expect(seen.ready).toBe(false)
    m.unmount()
  })

  it('a change event is live, and makes it ready', async () => {
    const m = mount(createElement(Probe))
    await act(async () => a11y.listener!(true))
    expect(seen).toEqual({ reduceMotion: true, ready: true })
    await act(async () => a11y.listener!(false))
    expect(seen).toEqual({ reduceMotion: false, ready: true })
    m.unmount()
  })

  it('the first read never overwrites a newer change event', async () => {
    const m = mount(createElement(Probe))
    await act(async () => a11y.listener!(true)) // turned on while the first read was still pending
    await act(async () => a11y.read!.resolve(false)) // the read was started before it, so it is stale
    expect(seen).toEqual({ reduceMotion: true, ready: true })
    m.unmount()
  })

  it('a failed first read does not undo a change event either', async () => {
    const m = mount(createElement(Probe))
    await act(async () => a11y.listener!(true))
    await act(async () => a11y.read!.reject(new Error('late')))
    expect(seen).toEqual({ reduceMotion: true, ready: true })
    m.unmount()
  })

  it('a result after unmount is dropped, and the listener is removed', async () => {
    const m = mount(createElement(Probe))
    m.unmount()
    expect(a11y.removed).toBe(1)
    await act(async () => a11y.read!.resolve(true))
    expect(seen.reduceMotion).toBe(false)
  })

  it('useReduceMotion is the plain boolean', async () => {
    let plain = true
    const P = () => {
      plain = useReduceMotion()
      return null
    }
    const m = mount(createElement(P))
    expect(plain).toBe(false)
    await act(async () => a11y.read!.resolve(true))
    expect(plain).toBe(true)
    m.unmount()
  })
})
