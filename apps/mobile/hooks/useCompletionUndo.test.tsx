// @vitest-environment jsdom
/**
 * The Undo toast after a completion on a shared family display (issue #366),
 * rendered with the app's undo toast (PantryToast): it says whose chore it
 * was and is announced to VoiceOver; Undo takes back exactly that completion,
 * once, with no PIN, unless its stars are already spent; it goes after 8
 * seconds, longer with VoiceOver on.
 */
import { act, createElement, useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '../components/testing/mount'

const state = vi.hoisted(() => ({
  announced: [] as string[],
  undos: [] as unknown[],
  result: 'removed' as 'removed' | 'gone' | 'spent' | 'fail',
  screenReader: false,
}))

vi.mock('react-native', async () => {
  const { reactNativeMock } = await import('../components/testing/rn-dom-mock')
  return {
    ...reactNativeMock,
    AccessibilityInfo: {
      ...reactNativeMock.AccessibilityInfo,
      announceForAccessibility: (m: string) => void state.announced.push(m),
      isScreenReaderEnabled: async () => state.screenReader,
    },
  }
})
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }))
vi.mock('../theme', () => ({
  useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }) }),
  spacing: { sm: 8, md: 12, lg: 16 },
  MIN_TAP_TARGET: 44,
}))
// One mutation object, as useMutation's mutateAsync is stable across renders.
const UNDO = vi.hoisted(() => ({
  mutateAsync: async (input: unknown) => {
    state.undos.push(input)
    if (state.result === 'fail') throw new Error('db')
    return state.result
  },
}))
vi.mock('./mutations/useTaskMutations', () => ({ useUndoCompletion: () => UNDO }))

const { useCompletionUndo } = await import('./useCompletionUndo')
const { PantryToast } = await import('../components/pantry/PantryToast')

const COMPLETION = { id: 'c1', member_id: 'ann', completed_at: '2026-12-23T08:00:00.000Z', status: 'done' as const }

/** The Tasks screen's wiring: the hook plus the toast; completes once on mount. */
function Harness() {
  const { toast, dismiss, onCompleted } = useCompletionUndo()
  useEffect(() => {
    // After the screen reader check has had its turn.
    const t = setTimeout(() => onCompleted({ id: 'feed', title: 'Feed the dog' }, 'Ann', COMPLETION), 0)
    return () => clearTimeout(t)
  }, [onCompleted])
  return createElement(PantryToast, { toast, onDismiss: dismiss })
}

const button = (host: HTMLElement, label: string) =>
  Array.from(host.querySelectorAll<HTMLElement>('[role="button"]')).find((b) => b.getAttribute('aria-label') === label) ?? null
const tick = async (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))

beforeEach(() => {
  vi.useFakeTimers()
  state.announced = []
  state.undos = []
  state.result = 'removed'
  state.screenReader = false
})
afterEach(() => {
  vi.useRealTimers()
  document.body.innerHTML = ''
})

describe('the completion Undo toast', () => {
  it('says whose chore it was, is announced, and Undo takes back exactly that completion', async () => {
    const m = mount(createElement(Harness))
    await tick(1)
    expect(m.host.textContent).toContain('Ann: Feed the dog done')
    expect(state.announced).toEqual(['Ann: Feed the dog done'])
    expect(m.host.querySelector('[role="alert"]')).not.toBeNull()

    const undo = button(m.host, 'Undo')!
    await act(async () => undo.click())
    await tick(1)
    expect(state.undos).toEqual([{ task: { id: 'feed', title: 'Feed the dog' }, completion: COMPLETION }])
    expect(m.host.textContent).toContain('Feed the dog is not done for Ann')
    expect(button(m.host, 'Undo')).toBeNull()
    expect(state.announced.at(-1)).toBe('Feed the dog is not done for Ann')
    m.unmount()
  })

  it('a second tap on Undo does nothing more', async () => {
    const m = mount(createElement(Harness))
    await tick(1)
    const undo = button(m.host, 'Undo')!
    await act(async () => {
      undo.click()
      undo.click()
    })
    await tick(1)
    expect(state.undos).toHaveLength(1)
    m.unmount()
  })

  it('goes after 8 seconds, and then there is nothing to tap', async () => {
    const m = mount(createElement(Harness))
    await tick(1)
    await tick(7_900)
    expect(button(m.host, 'Undo')).not.toBeNull()
    await tick(200)
    expect(button(m.host, 'Undo')).toBeNull()
    expect(m.host.textContent).toBe('')
    m.unmount()
  })

  it('stays longer while VoiceOver is on', async () => {
    state.screenReader = true
    const m = mount(createElement(Harness))
    await tick(1)
    await tick(10_000)
    expect(button(m.host, 'Undo')).not.toBeNull()
    await tick(6_000)
    expect(button(m.host, 'Undo')).toBeNull()
    m.unmount()
  })

  it('says so when the stars are already spent (nothing changed)', async () => {
    state.result = 'spent'
    const m = mount(createElement(Harness))
    await tick(1)
    await act(async () => button(m.host, 'Undo')!.click())
    await tick(1)
    expect(m.host.textContent).toContain('Ann already spent these stars.')
    expect(state.announced.at(-1)).toBe('Ann already spent these stars.')
    m.unmount()
  })

  it('says so when there was nothing left to undo, or the undo failed', async () => {
    state.result = 'gone'
    const m = mount(createElement(Harness))
    await tick(1)
    await act(async () => button(m.host, 'Undo')!.click())
    await tick(1)
    expect(m.host.textContent).toContain('Nothing to undo')
    m.unmount()

    state.result = 'fail'
    const m2 = mount(createElement(Harness))
    await tick(1)
    await act(async () => button(m2.host, 'Undo')!.click())
    await tick(1)
    expect(m2.host.textContent).toContain('Could not undo. Please try again.')
    m2.unmount()
  })
})
