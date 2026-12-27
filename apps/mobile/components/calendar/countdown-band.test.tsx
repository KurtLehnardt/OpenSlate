// @vitest-environment jsdom
/**
 * The countdown band (#248), rendered: nothing at all without countdowns, one
 * button for each with what VoiceOver hears, and as many as fit. Which events
 * are counted is covered by lib/countdowns.test.ts, the clock and the filters
 * by integration/journeys/countdowns.test.tsx.
 */
import { createElement, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Countdown } from '../../lib/countdowns'
import { byTestId, mount } from '../testing/mount'

const state = vi.hoisted(() => ({ window: { width: 1024, fontScale: 1 }, countdowns: [] as unknown[], always: false }))
vi.mock('react-native', async () => {
  const { reactNativeMock } = await import('../testing/rn-dom-mock')
  const { createElement: h } = await import('react')
  // The shared mock drops whether a ScrollView bounces when its content fits; a test here reads it.
  const ScrollView = (p: { children?: ReactNode; style?: unknown; alwaysBounceVertical?: boolean }) =>
    h('div', { 'data-style': JSON.stringify(p.style), 'data-bounce': String(p.alwaysBounceVertical) }, p.children)
  return { ...reactNativeMock, ScrollView, useWindowDimensions: () => ({ height: 768, ...state.window }) }
})
vi.mock('../../theme', async () => ({
  ...(await import('../../theme/spacing')),
  useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }), accent: 'accent' }),
}))
vi.mock('../../hooks/useCountdowns', () => ({
  useCountdowns: ({ limit }: { limit: number }) => state.countdowns.slice(0, limit),
  useCountdownsAlways: () => ({ always: state.always }),
}))
const { AlwaysCountdownBand, CountdownBand } = await import('./CountdownBand')

const countdown = (title: string, days: number, over: object = {}): Countdown =>
  ({ id: `id-${title}`, title, days, onNow: false, event: { color_override: null, member: null, ...over } }) as unknown as Countdown

beforeEach(() => {
  state.window = { width: 1024, fontScale: 1 }
  state.always = false
  state.countdowns = [countdown('Trip to the lake', 12), countdown('Birthday', 30, { member: { color: '#112233' } }), countdown('Holiday', 40), countdown('Play', 50)]
})
const render = (el: typeof CountdownBand = CountdownBand) => {
  const onOpen = vi.fn()
  const m = mount(createElement(el, { onOpen }))
  return { m, onOpen, buttons: () => Array.from(m.host.querySelectorAll<HTMLElement>('[role="button"]')) }
}
const styleOf = (el: Element) => JSON.parse(el.getAttribute('data-style') ?? '{}') as Record<string, unknown>

describe('the band', () => {
  it('draws nothing when there is nothing to count: the layout is as before', () => {
    state.countdowns = []
    expect(render().m.host.innerHTML).toBe('')
  })

  it('has one button for each, at least 44 points high, that says the event and the days and opens it', () => {
    const { buttons, onOpen } = render()
    expect(buttons().map((b) => b.getAttribute('aria-label'))).toEqual([
      'Countdown: Trip to the lake, in 12 days',
      'Countdown: Birthday, in 30 days',
      'Countdown: Holiday, in 40 days',
    ])
    for (const b of buttons()) expect(styleOf(b).minHeight).toBeGreaterThanOrEqual(44)
    buttons()[1].click()
    expect(onOpen).toHaveBeenCalledWith('id-Birthday')
  })

  it("carries the event's colour, its member's, or the accent", () => {
    const { buttons } = render()
    expect(buttons().map((b) => styleOf(b.firstElementChild!).backgroundColor)).toEqual(['accent', '#112233', 'accent'])
  })

  it('shows only the next one on a phone, and with very large text', () => {
    state.window = { width: 393, fontScale: 1 }
    expect(render().buttons()).toHaveLength(1)
    state.window = { width: 1024, fontScale: 3 }
    expect(render().buttons()).toHaveLength(1)
  })
})

describe('on the chore wall', () => {
  it('never takes more than about a third of the window, so the wall under it keeps its Exit button (#487)', () => {
    state.always = true
    const band = byTestId(render(AlwaysCountdownBand).m.host, 'countdown-band')!
    const frame = band.parentElement!.closest('[data-style]')!
    expect(styleOf(frame)).toMatchObject({ flexGrow: 0, maxHeight: 768 * 0.35 })
  })

  it('cannot be dragged when it fits (an iPad)', () => {
    state.always = true
    const band = byTestId(render(AlwaysCountdownBand).m.host, 'countdown-band')!
    expect(band.parentElement!.closest('[data-bounce]')!.getAttribute('data-bounce')).toBe('false')
  })

  it('shows only with "Always show countdowns" on', () => {
    expect(byTestId(render(AlwaysCountdownBand).m.host, 'countdown-band')).toBeNull()
    state.always = true
    expect(render(AlwaysCountdownBand).buttons()).toHaveLength(3)
  })
})
