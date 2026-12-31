// @vitest-environment jsdom
/**
 * The drawing of a celebration (issue #525): it takes no touch and no VoiceOver focus, speaks once, moves on the native
 * driver or not at all, and ends by a timer that goes with it.
 */
import { act, createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '../testing/mount'

const seen = vi.hoisted(() => ({
  announced: [] as [string, unknown][],
  timings: [] as { useNativeDriver?: boolean; duration?: number }[],
  stopped: 0,
}))

vi.mock('react-native', async () => {
  const { reactNativeMock } = await import('../testing/rn-dom-mock')
  return {
    ...reactNativeMock,
    AccessibilityInfo: { announceForAccessibilityWithOptions: (text: string, options: unknown) => void seen.announced.push([text, options]) },
    Animated: {
      ...reactNativeMock.Animated,
      timing: (_value: unknown, config: { useNativeDriver?: boolean; duration?: number }) => ({
        start: () => void seen.timings.push(config),
        stop: () => void seen.stopped++,
      }),
    },
  }
})
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 24, bottom: 0, left: 0, right: 0 }) }))
vi.mock('../../theme', () => ({
  readableOnLoose: () => 'ink',
  withAlpha: (color: string, alpha: number) => `${color} at ${alpha}`,
  useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }) }),
}))
vi.mock('../ui/Text', async () => {
  const { createElement: h } = await import('react')
  return {
    Text: ({ children, maxFontSizeMultiplier }: { children?: React.ReactNode; maxFontSizeMultiplier?: number }) => h('span', { 'data-max-font': maxFontSizeMultiplier }, children),
  }
})

const { ChoreCelebration } = await import('./ChoreCelebration')

beforeEach(() => {
  vi.useFakeTimers()
  seen.announced = []
  seen.timings = []
  seen.stopped = 0
})
afterEach(() => vi.useRealTimers())

const draw = (more: { kind?: 'small' | 'large'; still?: boolean; avatar?: string; onDone?: () => void } = {}) =>
  mount(createElement(ChoreCelebration, { kind: 'large', name: 'Mia', color: '#222222', avatar: null, still: false, onDone: () => {}, ...more }))

const root = (view: { host: HTMLElement }) => view.host.firstElementChild as HTMLElement

describe('ChoreCelebration', () => {
  it('takes no touch, hides from VoiceOver and speaks once, queued', () => {
    const view = draw({ avatar: 'emoji:🐼' })
    expect([root(view).getAttribute('data-pointer-events'), root(view).getAttribute('data-important')]).toEqual(['none', 'no-hide-descendants'])
    expect(view.host.textContent).toBe('🐼All done!Mia')
    expect(seen.announced).toEqual([['Mia finished all chores for today', { queue: true }]])
  })

  it('the large one lies at the top, one translucent row, with words that stop growing', () => {
    const view = draw({})
    expect(JSON.parse(root(view).getAttribute('data-style')!)).toMatchObject({ justifyContent: 'flex-start', paddingTop: 32 })
    expect(JSON.parse((root(view).firstElementChild as HTMLElement).getAttribute('data-style')!)).toMatchObject({ flexDirection: 'row', backgroundColor: 'surface at 0.6' })
    expect(Array.from(view.host.querySelectorAll('[data-max-font]'), (e) => e.textContent)).toEqual(['All done!', 'Mia'])
  })

  it('the small one has no words; without an emoji, the initial', () => {
    expect(draw({ kind: 'small' }).host.textContent).toBe('M')
    expect(seen.announced).toEqual([['Well done, Mia', { queue: true }]])
  })

  it('moves on the native driver, and ends once when its time is up', () => {
    const onDone = vi.fn()
    draw({ kind: 'small', onDone })
    expect(seen.timings).toMatchObject([{ useNativeDriver: true, duration: 1100 }])
    act(() => void vi.advanceTimersByTime(1099))
    expect(onDone).not.toHaveBeenCalled()
    act(() => void vi.advanceTimersByTime(5_000))
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it('still (Reduce Motion): no animation, and it goes away by itself all the same', () => {
    const onDone = vi.fn()
    const view = draw({ still: true, onDone })
    expect(seen.timings).toEqual([])
    expect(view.host.textContent).toBe('MAll done!Mia')
    act(() => void vi.advanceTimersByTime(2400))
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it('leaves no timer and no animation behind when it is taken away', () => {
    const onDone = vi.fn()
    const view = draw({ onDone })
    view.unmount()
    expect([vi.getTimerCount(), seen.stopped]).toEqual([0, 1])
    act(() => void vi.advanceTimersByTime(5_000))
    expect(onDone).not.toHaveBeenCalled()
  })
})
